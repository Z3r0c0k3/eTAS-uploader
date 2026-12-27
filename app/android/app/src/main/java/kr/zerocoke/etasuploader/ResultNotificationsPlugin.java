package kr.zerocoke.etasuploader;

import android.Manifest;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "ResultNotifications", permissions = {
    @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications")
})
public final class ResultNotificationsPlugin extends Plugin {
    private final BroadcastReceiver tokenChanged = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            notifyListeners("tokenChanged", new JSObject());
        }
    };

    @Override
    public void load() {
        ContextCompat.registerReceiver(getContext(), tokenChanged, new IntentFilter(ResultMessagingService.TOKEN_CHANGED),
            ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    @Override
    protected void handleOnDestroy() {
        getContext().unregisterReceiver(tokenChanged);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        if (ResultNotifications.captureTap(getContext(), intent)) notifyListeners("resultTapped", new JSObject());
    }

    @PluginMethod
    public void configure(PluginCall call) {
        try {
            String session = ResultNotifications.configure(getContext(), call.getString("serverUrl"));
            call.getData().put("session", session);
            if (Build.VERSION.SDK_INT >= 33 && call.getBoolean("requestPermission", false) &&
                getPermissionState("notifications") != PermissionState.GRANTED) {
                requestPermissionForAlias("notifications", call, "permissionResult");
            } else {
                permissionResult(call);
            }
        } catch (Exception error) {
            call.reject("공단 결과 알림을 설정할 수 없습니다.", "NOTIFICATION_CONFIG_FAILED");
        }
    }

    @PermissionCallback
    private void permissionResult(PluginCall call) {
        String session = call.getString("session");
        Context context = getContext().getApplicationContext();
        boolean enabled = ResultNotifications.resume(context, session);
        JSObject response = new JSObject();
        response.put("enabled", enabled);
        if (!enabled || FirebaseApp.getApps(context).isEmpty()) {
            call.resolve(response);
            return;
        }
        // Do not block receipt tracking on Google Play services availability or a slow token fetch.
        Handler main = new Handler(Looper.getMainLooper());
        AtomicBoolean resolved = new AtomicBoolean();
        Runnable fallback = () -> {
            if (resolved.compareAndSet(false, true)) call.resolve(response);
        };
        main.postDelayed(fallback, 4_000);
        try {
            FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
                if (!resolved.compareAndSet(false, true)) return;
                main.removeCallbacks(fallback);
                if (task.isSuccessful() && ResultNotifications.active(context, session) && ResultNotifications.enabled(context)) {
                    response.put("token", task.getResult());
                }
                call.resolve(response);
            });
        } catch (RuntimeException unavailable) {
            main.removeCallbacks(fallback);
            fallback.run();
        }
    }

    @PluginMethod
    public void watch(PluginCall call) {
        try {
            JSArray ids = call.getArray("ids");
            if (ids == null) throw new IllegalArgumentException("Missing ids");
            ResultNotifications.watch(getContext(), ids.toList());
            call.resolve();
        } catch (Exception error) {
            call.reject("접수 건의 알림을 예약할 수 없습니다.", "NOTIFICATION_WATCH_FAILED");
        }
    }

    @PluginMethod
    public void consume(PluginCall call) {
        JSObject response = new JSObject();
        String id = ResultNotifications.consume(getContext());
        if (id != null) response.put("submissionId", id);
        call.resolve(response);
    }

    @PluginMethod
    public void reset(PluginCall call) {
        ResultNotifications.reset(getContext());
        call.resolve();
    }
}
