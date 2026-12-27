package kr.zerocoke.etasuploader;

import android.content.Context;
import android.os.Build;
import android.util.JsonReader;
import android.util.JsonToken;
import androidx.annotation.NonNull;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.Data;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.OutOfQuotaPolicy;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONException;
import org.json.JSONObject;

public final class ResultWorker extends Worker {
    public ResultWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    static void schedule(Context context, String session, String id, boolean push) {
        OneTimeWorkRequest.Builder request = new OneTimeWorkRequest.Builder(ResultWorker.class)
            .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.LINEAR, 15, TimeUnit.SECONDS)
            .addTag(session)
            .setInputData(new Data.Builder().putString("session", session).putString("id", id).build());
        if (push && Build.VERSION.SDK_INT >= 31) {
            request.setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST);
        }
        WorkManager.getInstance(context).enqueueUniqueWork("result." + session + "." + id,
            push ? ExistingWorkPolicy.REPLACE : ExistingWorkPolicy.KEEP, request.build());
    }

    @NonNull
    @Override
    public Result doWork() {
        Context context = getApplicationContext();
        String session = getInputData().getString("session");
        String id = getInputData().getString("id");
        String server;
        String bearer;
        synchronized (ResultNotifications.class) {
            server = ResultNotifications.pendingServer(context, session, id);
            if (server == null) return Result.success();
            try {
                bearer = SecureTokenPlugin.readToken(context);
            } catch (Exception unavailable) {
                return Result.retry();
            }
        }
        if (bearer.isEmpty() || isStopped()) return Result.success();
        try {
            ResultStatus status = fetch(server, id, bearer);
            if (status == ResultStatus.WAIT) return Result.retry();
            // Consent and disabled notifications keep the receipt until the next configure().
            if (!isStopped()) ResultNotifications.finish(context, session, id, status);
            return Result.success();
        } catch (IOException | JSONException | SecurityException error) {
            return Result.retry();
        }
    }

    private static ResultStatus fetch(String server, String id, String bearer) throws IOException, JSONException {
        URL endpoint = new URL(ResultStatus.server(server) + "/v1/submissions/" + id);
        HttpsURLConnection request = (HttpsURLConnection) endpoint.openConnection();
        try {
            request.setConnectTimeout(10_000);
            request.setReadTimeout(15_000);
            request.setInstanceFollowRedirects(false);
            request.setUseCaches(false);
            request.setRequestProperty("Authorization", "Bearer " + bearer);
            request.setRequestProperty("Accept", "application/json");
            int code = request.getResponseCode();
            if (code != 200) return ResultStatus.response(code, id, null);

            // The full submission can contain large outputs. Skip everything except result fields.
            JSONObject item = new JSONObject();
            try (JsonReader reader = new JsonReader(new InputStreamReader(request.getInputStream(), StandardCharsets.UTF_8))) {
                reader.beginObject();
                while (reader.hasNext()) {
                    String name = reader.nextName();
                    if (("id".equals(name) || "mode".equals(name) || "state".equals(name))
                        && reader.peek() == JsonToken.STRING) item.put(name, reader.nextString());
                    else reader.skipValue();
                }
                reader.endObject();
            }
            return ResultStatus.response(code, id, item);
        } finally {
            request.disconnect();
        }
    }
}
