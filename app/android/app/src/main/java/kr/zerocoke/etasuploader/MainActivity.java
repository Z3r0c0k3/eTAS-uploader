package kr.zerocoke.etasuploader;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(ItrFolderPickerPlugin.class);
        registerPlugin(SecureTokenPlugin.class);
        registerPlugin(AppUpdatePlugin.class);
        registerPlugin(ResultNotificationsPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
