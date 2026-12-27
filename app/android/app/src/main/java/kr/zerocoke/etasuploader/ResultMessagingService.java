package kr.zerocoke.etasuploader;

import android.content.Intent;
import androidx.annotation.NonNull;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

public final class ResultMessagingService extends FirebaseMessagingService {
    static final String TOKEN_CHANGED = "kr.zerocoke.etasuploader.TOKEN_CHANGED";

    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        Map<String, String> data = message.getData();
        ResultNotifications.push(this, data.get("submissionId"), data.get("outcome"));
    }

    @Override
    public void onNewToken(@NonNull String token) {
        // The foreground plugin fetches the current token itself, also on each cold start.
        sendBroadcast(new Intent(TOKEN_CHANGED).setPackage(getPackageName()));
    }
}
