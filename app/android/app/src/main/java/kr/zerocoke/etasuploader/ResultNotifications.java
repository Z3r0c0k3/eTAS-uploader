package kr.zerocoke.etasuploader;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.service.notification.StatusBarNotification;
import androidx.core.app.NotificationCompat;
import androidx.work.WorkManager;
import java.util.List;
import java.util.UUID;

// SecureTokenPlugin changes the stored login under this same lock. Never hold it during HTTP.
final class ResultNotifications {
    private static final String CHANNEL = "submission_results";
    private static final String SESSION = "session";
    private static final String SERVER = "server";
    private static final String PENDING = "pending.";
    private static final String DONE = "done.";
    private static final String TAP = "tap";
    private static final String ACTION_PREFIX = "kr.zerocoke.etasuploader.RESULT.";

    private ResultNotifications() {}

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("etas_result_notifications", Context.MODE_PRIVATE);
    }

    private static String bind(Context context) throws Exception {
        if (SecureTokenPlugin.readToken(context).isEmpty()) throw new IllegalStateException("No session");
        SharedPreferences store = prefs(context);
        String session = store.getString(SESSION, null);
        if (session == null) {
            session = UUID.randomUUID().toString();
            store.edit().putString(SESSION, session).commit();
        }
        return session;
    }

    static synchronized boolean active(Context context, String session) {
        return session != null && session.equals(prefs(context).getString(SESSION, null));
    }

    static synchronized String configure(Context context, String url) throws Exception {
        String server = ResultStatus.server(url);
        String session = bind(context);
        SharedPreferences store = prefs(context);
        if (!server.equals(store.getString(SERVER, server))) throw new IllegalStateException("Server changed");
        store.edit().putString(SERVER, server).commit();
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, "공단 제출 결과", NotificationManager.IMPORTANCE_HIGH);
            context.getSystemService(NotificationManager.class).createNotificationChannel(channel);
        }
        return session;
    }

    static boolean enabled(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (!manager.areNotificationsEnabled()) return false;
        if (Build.VERSION.SDK_INT < 26) return true;
        NotificationChannel channel = manager.getNotificationChannel(CHANNEL);
        return channel != null && channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
    }

    static synchronized void watch(Context context, List<String> ids) throws Exception {
        String session = bind(context);
        SharedPreferences store = prefs(context);
        SharedPreferences.Editor edit = store.edit();
        for (String id : ids) {
            if (!ResultStatus.validId(id)) throw new IllegalArgumentException("Invalid submission ID");
            if (!store.contains(DONE + id)) edit.putBoolean(PENDING + id, true);
        }
        // Also retain receipts that arrived before the permission dialog was answered.
        if (!edit.commit()) throw new IllegalStateException("Failed to save receipt");
        if (store.contains(SERVER) && enabled(context)) {
            for (String id : ids) {
                if (store.contains(PENDING + id)) ResultWorker.schedule(context, session, id, false);
            }
        }
    }

    static synchronized boolean resume(Context context, String session) {
        if (!active(context, session) || !enabled(context)) return false;
        for (String key : prefs(context).getAll().keySet()) {
            if (key.startsWith(PENDING)) ResultWorker.schedule(context, session, key.substring(PENDING.length()), false);
        }
        return true;
    }

    // An FCM message only wakes an existing receipt. The authenticated API decides the outcome.
    static synchronized void push(Context context, String id, String outcome) {
        if (!ResultStatus.validPush(id, outcome)) return;
        String session = prefs(context).getString(SESSION, null);
        if (pendingServer(context, session, id) != null) ResultWorker.schedule(context, session, id, true);
    }

    static synchronized String pendingServer(Context context, String session, String id) {
        if (!active(context, session) || !ResultStatus.validId(id) ||
            !prefs(context).contains(PENDING + id) || !enabled(context)) return null;
        return prefs(context).getString(SERVER, null);
    }

    static synchronized void finish(Context context, String session, String id, ResultStatus status) {
        if (!active(context, session)) return;
        if (status == ResultStatus.REVOKED) {
            reset(context);
            return;
        }
        if (status == ResultStatus.IGNORE) {
            prefs(context).edit().remove(PENDING + id).commit();
            return;
        }
        if (status.title == null || pendingServer(context, session, id) == null) return;

        String nonce = UUID.randomUUID().toString();
        Intent intent = new Intent(context, MainActivity.class)
            .setAction(ACTION_PREFIX + nonce)
            .putExtra("submissionId", id)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent tap = PendingIntent.getActivity(context, 0, intent,
            PendingIntent.FLAG_ONE_SHOT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_submission_result)
            .setContentTitle(status.title)
            .setContentText(status.body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(status.body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setContentIntent(tap)
            .setAutoCancel(true)
            .setOnlyAlertOnce(true);
        context.getSystemService(NotificationManager.class).notify(tag(session, id), 0, builder.build());
        prefs(context).edit().remove(PENDING + id).putString(DONE + id, nonce).commit();
    }

    // MainActivity is exported for the launcher. Accept only a one-time tap issued in this login.
    static synchronized boolean captureTap(Context context, Intent intent) {
        if (intent == null || intent.getAction() == null || !intent.getAction().startsWith(ACTION_PREFIX) ||
            (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return false;
        String id = intent.getStringExtra("submissionId");
        if (!ResultStatus.validId(id)) return false;
        SharedPreferences store = prefs(context);
        String nonce = store.getString(DONE + id, "");
        if (nonce.isEmpty() || !intent.getAction().equals(ACTION_PREFIX + nonce)) return false;
        store.edit().putString(DONE + id, "").putString(TAP, id).commit();
        return true;
    }

    static synchronized String consume(Context context) {
        SharedPreferences store = prefs(context);
        String id = store.getString(TAP, null);
        if (id != null) store.edit().remove(TAP).commit();
        return id;
    }

    private static String tag(String session, String id) {
        return "submission." + session + "." + id;
    }

    static synchronized void reset(Context context) {
        SharedPreferences store = prefs(context);
        String session = store.getString(SESSION, null);
        store.edit().clear().commit();
        if (session == null) return;
        try {
            NotificationManager manager = context.getSystemService(NotificationManager.class);
            String prefix = tag(session, "");
            for (StatusBarNotification notification : manager.getActiveNotifications()) {
                String tag = notification.getTag();
                if (tag != null && tag.startsWith(prefix)) manager.cancel(tag, notification.getId());
            }
        } catch (RuntimeException unavailable) {
            // The registry was cleared first, so even an old tap cannot reopen a record.
        }
        try {
            WorkManager.getInstance(context).cancelAllWorkByTag(session);
        } catch (IllegalStateException unavailable) {
            // A stale worker checks its session before obtaining credentials and before posting.
        }
    }
}
