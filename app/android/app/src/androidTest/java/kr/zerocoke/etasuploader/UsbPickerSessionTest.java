package kr.zerocoke.etasuploader;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.app.Activity;
import android.content.Context;
import android.content.ContextWrapper;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import androidx.activity.result.ActivityResult;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.io.File;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class UsbPickerSessionTest {
    private static class Call extends PluginCall {
        final CompletableFuture<JSObject> result = new CompletableFuture<>();

        Call(String method) {
            super(null, "ItrFolderPicker", method, method, new JSObject());
        }

        @Override public void resolve() { result.complete(null); }
        @Override public void resolve(JSObject data) { result.complete(data); }
        @Override public void reject(String message, String code, Exception error, JSObject data) {
            result.completeExceptionally(new AssertionError(message, error));
        }
    }

    private static void reset(ItrFolderPickerPlugin picker) throws Exception {
        Call reset = new Call("resetUsbFolders");
        picker.resetUsbFolders(reset);
        reset.result.get(5, TimeUnit.SECONDS);
    }

    @Test public void resultsAfterResetAreCancelledBeforeAnyDocumentAccess() throws Exception {
        Context isolated = new ContextWrapper(InstrumentationRegistry.getInstrumentation().getTargetContext()) {
            @Override public SharedPreferences getSharedPreferences(String name, int mode) {
                return super.getSharedPreferences("test_picker_" + name, mode);
            }
            @Override public File getCacheDir() { return new File(super.getCacheDir(), "test_picker"); }
            @Override public File getNoBackupFilesDir() { return new File(super.getNoBackupFilesDir(), "test_picker"); }
        };
        ItrFolderPickerPlugin picker = new ItrFolderPickerPlugin() {
            @Override public Context getContext() { return isolated; }
            @Override public void startActivityForResult(PluginCall call, Intent intent, String callbackName) {
                // Deliver the DocumentsUI result ourselves after logout.
            }
        };
        picker.load();
        try {
            Intent data = new Intent().setData(Uri.parse("content://example.invalid/tree/drive%3ADATA"));
            ActivityResult result = new ActivityResult(Activity.RESULT_OK, data);
            Call selection = new Call("selectFolder");
            picker.selectFolder(selection);
            reset(picker);
            // A new login cannot replace Capacitor's pending picker with its own.
            Call overlapping = new Call("selectFiles");
            picker.selectFiles(overlapping);
            assertTrue(overlapping.result.isCompletedExceptionally());
            picker.folderSelected(selection, result);
            assertTrue(selection.result.get(5, TimeUnit.SECONDS).optBoolean("cancelled"));

            Call files = new Call("selectFiles");
            files.getData().put("deviceType", "GNC_2000");
            picker.selectFiles(files);
            reset(picker);
            picker.filesSelected(files, result);
            assertTrue(files.result.get(5, TimeUnit.SECONDS).optBoolean("cancelled"));

            Call export = new Call("exportBackup");
            picker.exportBackup(export);
            reset(picker);
            picker.backupDestinationSelected(export, result);
            assertFalse(export.result.get(5, TimeUnit.SECONDS).getBoolean("saved"));
        } finally {
            picker.handleOnDestroy();
        }
    }
}
