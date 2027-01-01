package kr.zerocoke.etasuploader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.app.Activity;
import android.content.ContentProvider;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.ContextWrapper;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import androidx.activity.result.ActivityResult;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.filters.SdkSuppress;
import androidx.test.platform.app.InstrumentationRegistry;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.io.File;
import java.io.FileNotFoundException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.zip.ZipFile;
import org.json.JSONArray;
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

    private static ItrFolderPickerPlugin newPicker(ContentResolver resolver) {
        Context isolated = new ContextWrapper(InstrumentationRegistry.getInstrumentation().getTargetContext()) {
            @Override public ContentResolver getContentResolver() {
                return resolver == null ? super.getContentResolver() : resolver;
            }
            @Override public SharedPreferences getSharedPreferences(String name, int mode) {
                return super.getSharedPreferences("test_picker_" + name, mode);
            }
            @Override public File getCacheDir() { return new File(super.getCacheDir(), "test_picker"); }
            @Override public File getNoBackupFilesDir() { return new File(super.getNoBackupFilesDir(), "test_picker"); }
        };
        ItrFolderPickerPlugin picker = new ItrFolderPickerPlugin() {
            @Override public Context getContext() { return isolated; }
            @Override public void startActivityForResult(PluginCall call, Intent intent, String callbackName) {
                // Deliver the DocumentsUI result ourselves.
            }
        };
        picker.load();
        return picker;
    }

    @Test public void resultsAfterResetAreCancelledBeforeAnyDocumentAccess() throws Exception {
        ItrFolderPickerPlugin picker = newPicker(null);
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

    @Test @SdkSuppress(minSdkVersion = 29)
    public void gncFolderStagesOnlyRecordsAndReusesTheFlatLocalZip() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File record = File.createTempFile("gnc", ".txt", context.getCacheDir());
        Files.write(record.toPath(), "############GNC-2000\r\nexample".getBytes(StandardCharsets.US_ASCII));
        String suffix = "-가상00가0000-S-01-0000000.txt";
        ContentProvider provider = new ContentProvider() {
            @Override public boolean onCreate() { return true; }
            @Override public String getType(Uri uri) { return null; }
            @Override public Uri insert(Uri uri, ContentValues values) { throw new AssertionError(); }
            @Override public int delete(Uri uri, String where, String[] args) { throw new AssertionError(); }
            @Override public int update(Uri uri, ContentValues values, String where, String[] args) { throw new AssertionError(); }

            @Override public Cursor query(Uri uri, String[] columns, String filter, String[] args, String order) {
                MatrixCursor rows = new MatrixCursor(columns);
                if (!"children".equals(uri.getLastPathSegment())) {
                    rows.newRow().add(Document.COLUMN_DISPLAY_NAME, "USB");
                    return rows;
                }
                String id = DocumentsContract.getDocumentId(uri);
                if ("root".equals(id)) {
                    for (String folder : new String[]{"성공", "오류"}) {
                        rows.newRow().add(Document.COLUMN_DOCUMENT_ID, folder).add(Document.COLUMN_DISPLAY_NAME, folder)
                            .add(Document.COLUMN_MIME_TYPE, Document.MIME_TYPE_DIR);
                    }
                    for (String other : new String[]{"안내.txt", "분석결과.xlsx"}) {
                        rows.newRow().add(Document.COLUMN_DOCUMENT_ID, other).add(Document.COLUMN_DISPLAY_NAME, other);
                    }
                }
                String name = ("root".equals(id) ? "20260101" : "성공".equals(id) ? "20260102" : "20260103") + suffix;
                rows.newRow().add(Document.COLUMN_DOCUMENT_ID, name).add(Document.COLUMN_DISPLAY_NAME, name)
                    .add(Document.COLUMN_SIZE, record.length());
                return rows;
            }

            @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
                if (!DocumentsContract.getDocumentId(uri).endsWith(suffix)) throw new FileNotFoundException();
                return ParcelFileDescriptor.open(record, ParcelFileDescriptor.MODE_READ_ONLY);
            }
        };
        ItrFolderPickerPlugin picker = newPicker(ContentResolver.wrap(provider));
        try {
            Call selection = new Call("selectFolder");
            selection.getData().put("deviceType", "GNC_2000");
            picker.selectFolder(selection);
            Intent data = new Intent().setData(DocumentsContract.buildTreeDocumentUri("example.invalid", "root"));
            picker.folderSelected(selection, new ActivityResult(Activity.RESULT_OK, data));
            JSObject staged = selection.result.get(5, TimeUnit.SECONDS);
            JSONArray files = staged.getJSONArray("files");
            assertEquals(3, files.length());
            JSArray ids = new JSArray();
            for (int i = 0; i < files.length(); i++) ids.put(files.getJSONObject(i).getString("fileId"));
            Call backup = new Call("backupSession");
            Call zip = new Call("createZip");
            for (Call call : new Call[]{backup, zip}) {
                call.getData().put("sessionId", staged.getString("sessionId")).put("fileIds", ids).put("deviceType", "GNC_2000");
            }
            picker.backupSession(backup);
            String backupId = backup.result.get(5, TimeUnit.SECONDS).getString("backupId");
            picker.createZip(zip);
            JSObject packed = zip.result.get(5, TimeUnit.SECONDS);
            File archive = new File(Uri.parse(packed.getString("uri")).getPath());
            assertEquals(backupId + ".zip", archive.getName());
            try (ZipFile actual = new ZipFile(archive)) {
                assertEquals(3, actual.size());
                for (int day = 1; day <= 3; day++) {
                    assertEquals(record.length(), actual.getEntry("2026010" + day + suffix).getSize());
                }
            }
        } finally {
            try {
                reset(picker);
                Call clear = new Call("clearBackups");
                picker.clearBackups(clear);
                clear.result.get(5, TimeUnit.SECONDS);
            } finally {
                picker.handleOnDestroy();
                record.delete();
            }
        }
    }
}
