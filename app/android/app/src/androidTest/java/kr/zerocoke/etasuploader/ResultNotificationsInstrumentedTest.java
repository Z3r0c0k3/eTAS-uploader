package kr.zerocoke.etasuploader;

import static org.junit.Assert.*;

import android.Manifest;
import android.app.Instrumentation;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.ContextWrapper;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.SystemClock;
import android.service.notification.StatusBarNotification;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.Arrays;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class ResultNotificationsInstrumentedTest {
    private static final String SERVER = "https://example.invalid";
    private final Instrumentation runner = InstrumentationRegistry.getInstrumentation();
    private final Context context = new ContextWrapper(runner.getTargetContext()) {
        @Override public SharedPreferences getSharedPreferences(String name, int mode) {
            return super.getSharedPreferences("test_" + name, mode);
        }
    };
    private final NotificationManager manager = context.getSystemService(NotificationManager.class);
    private final SharedPreferences store = context.getSharedPreferences("etas_result_notifications", Context.MODE_PRIVATE);

    @Before
    public void signIn() throws Exception {
        if (Build.VERSION.SDK_INT >= 33) {
            runner.getUiAutomation().grantRuntimePermission(context.getPackageName(), Manifest.permission.POST_NOTIFICATIONS);
        }
        SecureTokenPlugin.clearToken(context);
        SecureTokenPlugin.saveToken(context, "fake-instrumentation-A");
        // Watch before configure and skip resume, so no API request or Google services are needed.
        ResultNotifications.watch(context, Arrays.asList("first", "second", "late"));
    }

    @After
    public void cleanUp() {
        SecureTokenPlugin.clearToken(context);
    }

    private Notification find(String session, String id) {
        for (StatusBarNotification item : manager.getActiveNotifications()) {
            if (("submission." + session + "." + id).equals(item.getTag())) return item.getNotification();
        }
        return null;
    }

    private Notification await(String session, String id, boolean present) {
        long deadline = SystemClock.elapsedRealtime() + 5_000;
        Notification item;
        while (((item = find(session, id)) != null) != present && SystemClock.elapsedRealtime() < deadline) {
            SystemClock.sleep(50);
        }
        assertEquals(present, item != null);
        return item;
    }

    private Intent tap(String id) {
        return new Intent(context, MainActivity.class)
            .setAction("kr.zerocoke.etasuploader.RESULT." + store.getString("done." + id, "missing"))
            .putExtra("submissionId", id);
    }

    @Test public void systemNotificationAndOneTimeTap() throws Exception {
        String session = ResultNotifications.configure(context, SERVER);
        assertTrue(ResultNotifications.enabled(context));
        assertEquals(SERVER, ResultNotifications.pendingServer(context, session, "first"));
        SecureTokenPlugin.saveToken(context, "fake-instrumentation-A");
        assertTrue(ResultNotifications.active(context, session));
        assertThrows(IllegalStateException.class, () -> ResultNotifications.configure(context, "https://other.invalid"));
        ResultNotifications.finish(context, session, "first", ResultStatus.SUCCESS);
        Notification succeeded = await(session, "first", true);
        assertNotNull(succeeded.getSmallIcon());
        assertEquals("✅ 공단 제출 완료", succeeded.extras.getCharSequence(Notification.EXTRA_TITLE).toString());
        assertEquals("공단에 제출이 완료되었어요.\n업로드 내역을 확인해보세요.",
            succeeded.extras.getCharSequence(Notification.EXTRA_BIG_TEXT).toString());
        if (Build.VERSION.SDK_INT >= 26) {
            assertEquals(NotificationManager.IMPORTANCE_HIGH, manager.getNotificationChannel(succeeded.getChannelId()).getImportance());
        }
        Intent validTap = tap("first");
        PendingIntent actual = PendingIntent.getActivity(context, 0, validTap,
            PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_ONE_SHOT | PendingIntent.FLAG_IMMUTABLE);
        assertNotNull(actual);
        assertEquals(actual, succeeded.contentIntent);

        // Recycled receipts, an FCM wakeup and a late response must not replace this notification.
        ResultNotifications.watch(context, Arrays.asList("first", "first"));
        ResultNotifications.push(context, "first", "failure");
        ResultNotifications.finish(context, session, "first", ResultStatus.FAILURE);
        assertNull(ResultNotifications.pendingServer(context, session, "first"));
        assertFalse(ResultNotifications.captureTap(context, new Intent(validTap).putExtra("submissionId", "second")));
        assertTrue(ResultNotifications.captureTap(context, validTap));
        assertFalse(ResultNotifications.captureTap(context, validTap));
        assertEquals("first", ResultNotifications.consume(context));
        assertNull(ResultNotifications.consume(context));
    }

    @Test public void lateResponseAndTapCannotCrossLogins() throws Exception {
        String old = ResultNotifications.configure(context, SERVER);
        ResultNotifications.finish(context, old, "second", ResultStatus.FAILURE);
        Notification failed = await(old, "second", true);
        assertEquals("❌ 공단 제출 실패", failed.extras.getCharSequence(Notification.EXTRA_TITLE).toString());
        assertEquals("공단 제출에 실패했어요.\n실패 내역을 확인해주세요.",
            failed.extras.getCharSequence(Notification.EXTRA_BIG_TEXT).toString());
        Intent stale = tap("second");
        SecureTokenPlugin.saveToken(context, "fake-instrumentation-B");
        await(old, "second", false);
        ResultNotifications.watch(context, Arrays.asList("late"));
        String current = ResultNotifications.configure(context, SERVER);
        assertNotEquals(old, current);
        ResultNotifications.finish(context, old, "late", ResultStatus.SUCCESS);
        assertNull(find(old, "late"));
        assertNull(find(current, "late"));
        assertFalse(ResultNotifications.captureTap(context, stale));
        assertEquals(SERVER, ResultNotifications.pendingServer(context, current, "late"));

        ResultNotifications.finish(context, current, "late", ResultStatus.SUCCESS);
        await(current, "late", true);
        assertTrue(ResultNotifications.captureTap(context, tap("late")));
        assertTrue(SecureTokenPlugin.clearToken(context));
        await(current, "late", false);
        assertNull(ResultNotifications.consume(context));
        assertFalse(ResultNotifications.active(context, current));
        assertEquals("", SecureTokenPlugin.readToken(context));
    }
}
