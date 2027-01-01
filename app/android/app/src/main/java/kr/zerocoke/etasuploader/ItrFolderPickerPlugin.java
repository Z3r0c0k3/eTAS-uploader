package kr.zerocoke.etasuploader;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "ItrFolderPicker")
public class ItrFolderPickerPlugin extends Plugin {
    private static final long SESSION_MAX_AGE_MS = 24L * 60L * 60L * 1_000L;
    private static final int MAXIMUM_FOLDER_DEPTH = 40;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final Map<String, Map<String, RecordZip.Source>> staged = new HashMap<>();
    private final Map<String, UsbCleanup> usbSessions = new HashMap<>();
    private final Map<String, String> sessionBackups = new HashMap<>();
    private RecordBackups backups;
    private UsbFolderAccess usb;
    // A DocumentsUI result can arrive after logout or even be restored into a new activity.
    private volatile String folderSession = UUID.randomUUID().toString();
    private PluginCall activePicker;

    @Override
    public void load() {
        usb = new UsbFolderAccess(getContext());
        backups = new RecordBackups(getContext().getNoBackupFilesDir());
        executor.execute(this::removeExpiredSessions);
    }

    // BridgeActivity forwards both its cold-start intent and later singleTask launches here.
    @Override
    protected void handleOnNewIntent(Intent intent) {
        if (usb.attach(intent)) notifyListeners("usbAttached", new JSObject());
    }

    @PluginMethod
    public void pendingUsb(PluginCall call) {
        call.resolve(new JSObject().put("pending", usb.hasPending()));
    }

    @PluginMethod
    public void consumeUsb(PluginCall call) {
        call.getData().put("folderSession", folderSession);
        String name = usb.consume();
        if (name == null) {
            call.resolve(new JSObject().put("attached", false));
            return;
        }
        String type = call.getString("deviceType", "");
        String account = call.getString("accountId", "");
        if (extension(type) == null || account.isEmpty()) {
            call.reject("운행기록장치 및 공단 계정을 확인해주세요.", "INVALID_USB_ACCOUNT");
            return;
        }
        call.getData().put("usbName", name);
        executor.execute(() -> {
            try {
                Uri tree = usb.awaitFolder(name, account, type, () -> current(call));
                if (!current(call)) {
                    cancelSelection(call);
                    return;
                }
                if (tree != null) {
                    importFolder(call, tree, null);
                } else {
                    Intent intent = usb.picker();
                    getActivity().runOnUiThread(() -> launchPicker(call, intent, "folderSelected"));
                }
            } catch (Exception error) {
                call.reject(error.getMessage(), "USB_IMPORT_FAILED", error);
            }
        });
    }

    @PluginMethod
    public void resetUsbFolders(PluginCall call) {
        // Invalidate outstanding reads immediately. Cleanup runs after any staging already in progress.
        folderSession = UUID.randomUUID().toString();
        executor.execute(() -> {
            try {
                staged.clear();
                usbSessions.clear();
                sessionBackups.clear();
                usb.reset();
                if (!deleteRecursively(sessionsRoot())) throw new IOException("USB 임시 파일 삭제 실패");
                call.resolve();
            } catch (Exception error) {
                call.reject("USB 폴더 접근 권한과 임시 파일을 확인해주세요.", "USB_RESET_FAILED", error);
            }
        });
    }

    private static String extension(String deviceType) {
        switch (deviceType) {
            case "ITR_100L": return RecordZip.Format.ITR_100L.extension;
            case "ECO_DTG_1000": return ".dtr";
            case "GNC_2000": return RecordZip.Format.GNC_2000.extension;
            default: return null;
        }
    }

    private static String recordLabel(String suffix) {
        return RecordZip.Format.GNC_2000.extension.equals(suffix) ? "GNC-2000 공단 TXT 또는 D20" : suffix.toUpperCase(Locale.ROOT);
    }

    // Capacitor stores a single lastPluginCallId for all activity callbacks of
    // this plugin. Keep that slot reserved until the old chooser actually returns,
    // even if a logout invalidates the call and another user signs in meanwhile.
    private synchronized void launchPicker(PluginCall call, Intent intent, String callback) {
        if (!current(call)) {
            cancelSelection(call);
            return;
        }
        if (activePicker != null) {
            call.reject("먼저 열린 파일 선택 창을 닫아주세요.", "PICKER_BUSY");
            return;
        }
        activePicker = call;
        try {
            startActivityForResult(call, intent, callback);
        } catch (RuntimeException error) {
            activePicker = null;
            call.reject("파일 선택 창을 열 수 없습니다.", "PICKER_FAILED", error);
        }
    }

    private synchronized boolean returnedToCurrentSession(PluginCall call) {
        if (activePicker != call) return false;
        activePicker = null;
        return current(call);
    }

    @PluginMethod
    public void selectFolder(PluginCall call) {
        call.getData().put("folderSession", folderSession);
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        intent.addFlags(Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
        launchPicker(call, intent, "folderSelected");
    }

    @PluginMethod
    public void selectFiles(PluginCall call) {
        call.getData().put("folderSession", folderSession);
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT)
            .setType("*/*").addCategory(Intent.CATEGORY_OPENABLE)
            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        launchPicker(call, intent, "filesSelected");
    }

    @ActivityCallback
    void filesSelected(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (!returnedToCurrentSession(call) || result.getResultCode() != Activity.RESULT_OK || data == null) {
            cancelSelection(call);
            return;
        }
        executor.execute(() -> {
            try {
                if (!current(call)) {
                    cancelSelection(call);
                    return;
                }
                String suffix = extension(call.getString("deviceType", ""));
                ClipData clip = data.getClipData();
                int count = clip == null ? 1 : clip.getItemCount();
                if (suffix == null || count < 1 || count > RecordZip.MAX_FILES) {
                    throw new IOException("장치와 운행기록 파일 개수를 확인해주세요.");
                }
                List<SourceFile> files = new ArrayList<>();
                String[] columns = { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE };
                for (int i = 0; i < count; i++) {
                    if (!current(call)) {
                        cancelSelection(call);
                        return;
                    }
                    Uri uri = clip == null ? data.getData() : clip.getItemAt(i).getUri();
                    if (uri == null || !ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) {
                        throw new IOException("선택한 파일을 열 수 없습니다.");
                    }
                    try (Cursor row = getContext().getContentResolver().query(uri, columns, null, null, null)) {
                        if (row == null || !row.moveToFirst()) throw new IOException("선택한 파일을 확인할 수 없습니다.");
                        String name = cleanSegment(row.getString(row.getColumnIndexOrThrow(OpenableColumns.DISPLAY_NAME)));
                        if (RecordZip.matchingExtension(suffix, name) == null) {
                            throw new IOException(recordLabel(suffix) + " 운행기록 파일을 선택해주세요.");
                        }
                        int size = row.getColumnIndex(OpenableColumns.SIZE);
                        long bytes = size < 0 || row.isNull(size) ? -1 : row.getLong(size);
                        files.add(new SourceFile(uri, name, name, System.currentTimeMillis(), bytes));
                    }
                }
                // A file grant carries no USB folder identity or cleanup permission.
                JSObject selection = stageFiles(call, files, suffix, null);
                if (current(call)) call.resolve(selection);
                else cancelSelection(call);
            } catch (Exception error) {
                if (!current(call)) cancelSelection(call);
                else call.reject(error.getMessage(), "FILE_IMPORT_FAILED", error);
            }
        });
    }

    private boolean current(PluginCall call) {
        return folderSession.equals(call.getString("folderSession"));
    }

    private void cancelSelection(PluginCall call) {
        if ("exportBackup".equals(call.getMethodName())) {
            call.resolve(new JSObject().put("saved", false));
            return;
        }
        JSObject cancelled = new JSObject().put("cancelled", true);
        if ("consumeUsb".equals(call.getMethodName())) cancelled.put("attached", true);
        call.resolve(cancelled);
    }

    @ActivityCallback
    void folderSelected(PluginCall call, ActivityResult activityResult) {
        if (call == null) return;
        if (!returnedToCurrentSession(call) || activityResult.getResultCode() != Activity.RESULT_OK) {
            cancelSelection(call);
            return;
        }
        Intent data = activityResult.getData();
        Uri treeUri = data == null ? null : data.getData();
        if (treeUri == null) {
            call.reject("선택한 폴더를 확인할 수 없습니다", "FOLDER_NOT_SELECTED");
            return;
        }

        executor.execute(() -> importFolder(call, treeUri, data));
    }

    private void importFolder(PluginCall call, Uri tree, Intent result) {
        if (!current(call)) {
            cancelSelection(call);
            return;
        }
        boolean automatic = "consumeUsb".equals(call.getMethodName());
        try {
            String type = call.getString("deviceType", "ITR_100L");
            String key = automatic && result != null
                ? usb.pairingKey(call.getString("usbName"), call.getString("accountId"), type, tree) : null;
            JSObject selection = stageFolder(call, tree, type, automatic ? call.getString("usbName") : null);
            if (!current(call)) {
                cancelSelection(call);
                return;
            }
            if (key != null) usb.remember(key, tree, result.getFlags());
            if (automatic) selection.put("attached", true);
            call.resolve(selection);
        } catch (Exception error) {
            if (!current(call)) cancelSelection(call);
            else call.reject(error.getMessage(), automatic ? "USB_IMPORT_FAILED" : "ITR_FOLDER_IMPORT_FAILED", error);
        }
    }

    @PluginMethod
    public void finishUsb(PluginCall call) {
        String sessionId = canonicalUuid(call.getString("sessionId"));
        JSArray ids = call.getArray("fileIds");
        executor.execute(() -> {
            // A session can be consumed only once, even on partial failure.
            UsbCleanup cleanup = usbSessions.remove(sessionId);
            if (cleanup == null || ids == null || ids.length() == 0 || ids.length() > RecordZip.MAX_FILES) {
                call.reject("초기화할 USB 폴더를 확인할 수 없습니다.", "INVALID_USB_SESSION");
                return;
            }
            try {
                // The backup must still be intact and belong to this exact import.
                backups.open(sessionBackups.get(sessionId));
                boolean ejected = cleanup.finish(ids.toList());
                call.resolve(new JSObject().put("deletedCount", cleanup.deletedCount()).put("ejected", ejected));
            } catch (Exception error) {
                String reason = error instanceof IOException && error.getCause() == null
                    ? error.getMessage() : "USB 연결과 폴더 쓰기 권한을 확인해주세요.";
                call.reject("USB 초기화 중단 (" + cleanup.deletedCount() + "개 삭제). " + reason,
                    "USB_CLEANUP_FAILED", error);
            }
        });
    }

    @PluginMethod
    public void openStorageSettings(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            for (String action : new String[]{ Settings.ACTION_MEMORY_CARD_SETTINGS, Settings.ACTION_INTERNAL_STORAGE_SETTINGS }) {
                try {
                    getActivity().startActivity(new Intent(action));
                    call.resolve();
                    return;
                } catch (RuntimeException ignored) {
                    // Not every Android build exposes both settings screens.
                }
            }
            call.reject("Android 설정이나 USB 알림에서 직접 안전 제거해주세요.", "STORAGE_SETTINGS_UNAVAILABLE");
        });
    }

    @PluginMethod
    public void createZip(PluginCall call) {
        String sessionId = canonicalUuid(call.getString("sessionId"));
        RecordZip.Format format;
        try {
            format = RecordZip.Format.valueOf(call.getString("deviceType", "ITR_100L"));
        } catch (IllegalArgumentException error) {
            call.reject("압축을 지원하지 않는 운행기록장치입니다", "INVALID_DEVICE_TYPE");
            return;
        }
        JSArray ids = call.getArray("fileIds");
        if (sessionId == null || ids == null || ids.length() == 0 || ids.length() > RecordZip.MAX_FILES) {
            call.reject("압축할 파일 목록이 올바르지 않습니다", "INVALID_FILE_IDS");
            return;
        }
        executor.execute(() -> {
            try {
                Map<String, RecordZip.Source> session = staged.get(sessionId);
                Set<String> requested = new HashSet<>(ids.<String>toList());
                if (session == null || requested.size() != ids.length() || !session.keySet().containsAll(requested)) {
                    throw new IOException("선택한 파일을 찾을 수 없습니다. 운행기록 폴더를 다시 선택해주세요.");
                }
                // Preserve the scan order (relative path), independent of the caller's order.
                List<RecordZip.Source> files = new ArrayList<>();
                for (Map.Entry<String, RecordZip.Source> item : session.entrySet()) {
                    if (requested.contains(item.getKey())) files.add(item.getValue());
                }
                String backupId = sessionBackups.get(sessionId);
                if (backupId != null && files.size() == session.size() && RecordBackups.canReuse(files, format)) {
                    File backup = backups.open(backupId);
                    call.resolve(new JSObject().put("uri", Uri.fromFile(backup).toString())
                        .put("size", backup.length()).put("sha256", backupId.substring(8)).put("fileCount", files.size()));
                    return;
                }
                File output = new File(sessionDirectory(sessionId), format.archiveName);
                RecordZip zip = RecordZip.create(output, files, format);
                call.resolve(new JSObject().put("uri", Uri.fromFile(output).toString())
                    .put("size", output.length()).put("sha256", zip.sha256).put("fileCount", zip.fileCount));
            } catch (Exception error) {
                call.reject(error.getMessage(), format == RecordZip.Format.GNC_2000 ? "GNC_ZIP_FAILED" : "ITR_ZIP_FAILED", error);
            }
        });
    }

    @PluginMethod
    public void backupSession(PluginCall call) {
        String sessionId = canonicalUuid(call.getString("sessionId"));
        JSArray ids = call.getArray("fileIds");
        executor.execute(() -> {
            try {
                Map<String, RecordZip.Source> session = staged.get(sessionId);
                if (session == null || ids == null || ids.length() != session.size()
                    || !session.keySet().equals(new HashSet<>(ids.<String>toList()))) {
                    throw new IOException("백업할 운행기록을 다시 선택해주세요.");
                }
                RecordBackups.Snapshot snapshot = backups.save(new ArrayList<>(session.values()));
                sessionBackups.put(sessionId, snapshot.id);
                call.resolve(new JSObject().put("backupId", snapshot.id).put("size", snapshot.file.length()));
            } catch (Exception error) {
                call.reject("운행기록을 백업하지 못했습니다. 파일과 기기 저장 공간을 확인해주세요.", "BACKUP_FAILED", error);
            }
        });
    }

    @PluginMethod
    public void openBackup(PluginCall call) {
        executor.execute(() -> {
            try {
                File file = backups.open(call.getString("backupId", ""));
                call.resolve(new JSObject().put("uri", Uri.fromFile(file).toString()).put("size", file.length()));
            } catch (Exception error) {
                call.reject("이 전송의 백업을 확인할 수 없습니다.", "BACKUP_NOT_FOUND", error);
            }
        });
    }

    @PluginMethod
    public void listBackups(PluginCall call) {
        executor.execute(() -> {
            try {
                JSArray items = new JSArray();
                for (RecordBackups.Snapshot snapshot : backups.list()) {
                    items.put(new JSObject().put("backupId", snapshot.id)
                        .put("savedAt", snapshot.file.lastModified()).put("size", snapshot.file.length()));
                }
                call.resolve(new JSObject().put("items", items));
            } catch (IOException error) {
                call.reject("백업 목록을 확인할 수 없습니다.", "BACKUP_LIST_FAILED", error);
            }
        });
    }

    @PluginMethod
    public void exportBackup(PluginCall call) {
        call.getData().put("folderSession", folderSession);
        Intent picker = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType("application/zip").putExtra(Intent.EXTRA_TITLE, "eTAS-records.zip");
        launchPicker(call, picker, "backupDestinationSelected");
    }

    @ActivityCallback
    void backupDestinationSelected(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (!returnedToCurrentSession(call) || result.getResultCode() != Activity.RESULT_OK) {
            cancelSelection(call);
            return;
        }
        Uri target = result.getData() == null ? null : result.getData().getData();
        if (target == null || !ContentResolver.SCHEME_CONTENT.equals(target.getScheme())) {
            call.reject("저장할 문서를 확인할 수 없습니다.", "INVALID_BACKUP_DESTINATION");
            return;
        }
        executor.execute(() -> {
            try {
                if (!current(call)) {
                    cancelSelection(call);
                    return;
                }
                String id = call.getString("backupId", "");
                File file = backups.open(id);
                if (!current(call)) {
                    cancelSelection(call);
                    return;
                }
                try (InputStream input = new FileInputStream(file);
                     OutputStream output = getContext().getContentResolver().openOutputStream(target, "wt")) {
                    if (output == null) throw new IOException("저장할 문서를 열 수 없습니다.");
                    MessageDigest hash = RecordZip.sha256();
                    RecordZip.copy(input, output, hash, new byte[64 * 1024], file.length(), () -> current(call));
                    if (!id.endsWith(RecordZip.hex(hash))) throw new IOException("백업 파일이 변경되었습니다.");
                }
                call.resolve(new JSObject().put("saved", true));
            } catch (Exception error) {
                if (!current(call)) cancelSelection(call);
                else call.reject("백업 사본을 저장하지 못했습니다. 기기의 임시 백업은 유지됩니다.", "BACKUP_EXPORT_FAILED", error);
            }
        });
    }

    @PluginMethod
    public void clearBackups(PluginCall call) {
        folderSession = UUID.randomUUID().toString();
        executor.execute(() -> {
            try {
                sessionBackups.clear();
                backups.clear();
                call.resolve();
            } catch (Exception error) {
                call.reject("기기에 저장된 운행기록 백업을 삭제하지 못했습니다.", "BACKUP_CLEANUP_FAILED", error);
            }
        });
    }

    @PluginMethod
    public void readFile(PluginCall call) {
        String sessionId = canonicalUuid(call.getString("sessionId"));
        String fileId = canonicalUuid(call.getString("fileId"));
        if (sessionId == null || fileId == null) {
            call.reject("파일 식별자가 올바르지 않습니다", "INVALID_FILE_ID");
            return;
        }
        File path = new File(new File(sessionDirectory(sessionId), "files"), fileId + ".txt");
        executor.execute(() -> {
            try {
                byte[] contents = readAllBytes(path);
                JSObject result = new JSObject();
                result.put("data", Base64.encodeToString(contents, Base64.NO_WRAP));
                call.resolve(result);
            } catch (Exception error) {
                call.reject("선택한 TXT 파일을 읽을 수 없습니다", "ITR_FILE_READ_FAILED", error);
            }
        });
    }

    @PluginMethod
    public void releaseSession(PluginCall call) {
        String sessionId = canonicalUuid(call.getString("sessionId"));
        if (sessionId == null) {
            call.reject("세션 식별자가 올바르지 않습니다", "INVALID_SESSION_ID");
            return;
        }
        executor.execute(() -> {
            staged.remove(sessionId);
            usbSessions.remove(sessionId);
            sessionBackups.remove(sessionId);
            if (deleteRecursively(sessionDirectory(sessionId))) {
                call.resolve();
            } else {
                call.reject("임시 파일을 정리하지 못했습니다", "SESSION_CLEANUP_FAILED");
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        folderSession = UUID.randomUUID().toString();
        usb.close();
        executor.shutdownNow();
    }

    private JSObject stageFolder(PluginCall call, Uri treeUri, String usbType, String usbName) throws Exception {
        ContentResolver resolver = getContext().getContentResolver();
        String owner = call.getString("folderSession");
        UsbCleanup cleanup = usb.cleanupFor(treeUri, usbName, () -> folderSession.equals(owner));
        String rootId = DocumentsContract.getTreeDocumentId(treeUri);
        Uri rootUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, rootId);
        String rootName = cleanSegment(readDisplayName(resolver, rootUri));
        if (rootName.isEmpty()) rootName = "USB";

        List<SourceFile> sources = new ArrayList<>();
        String suffix = extension(usbType);
        if (suffix == null) throw new IOException("운행기록장치 설정을 확인해주세요.");
        // A drive can also be labelled DATA. At a volume root, enter the DATA folder only.
        boolean findData = "ITR_100L".equals(usbType) && (usbName != null || cleanup != null)
            && (rootId.endsWith(":") || !"DATA".equalsIgnoreCase(rootName));
        collectFiles(resolver, treeUri, rootId, rootName, "", 0, new HashSet<>(), sources, suffix, findData);
        if (sources.isEmpty()) {
            throw new IOException(".txt".equals(suffix) ? "TXT 운행기록을 찾지 못했습니다. DATA 폴더를 선택해주세요."
                : "선택한 폴더에서 " + recordLabel(suffix) + " 운행기록을 찾지 못했습니다");
        }
        sources.sort(Comparator.comparing(source -> source.relativePath));
        return stageFiles(call, sources, suffix, cleanup);
    }

    private JSObject stageFiles(PluginCall call, List<SourceFile> sources, String deviceExtension, UsbCleanup cleanup) throws Exception {
        String suffix = RecordZip.batchExtension(deviceExtension, sources, source -> source.name);
        if (suffix == null) throw new IOException("GNC-2000 공단 TXT와 D20은 따로 선택해주세요.");
        boolean gncText = RecordZip.Format.GNC_2000.extension.equals(deviceExtension) && ".txt".equals(suffix);
        ContentResolver resolver = getContext().getContentResolver();
        String sessionId = UUID.randomUUID().toString();
        File session = sessionDirectory(sessionId);
        File filesDirectory = new File(session, "files");
        if (!filesDirectory.mkdirs()) throw new IOException("임시 저장 폴더를 만들 수 없습니다");

        JSArray files = new JSArray();
        Map<String, RecordZip.Source> sessionFiles = new LinkedHashMap<>();
        long totalBytes = 0;
        byte[] buffer = new byte[64 * 1024];
        try {
            for (SourceFile source : sources) {
                if (!current(call)) throw new IOException("파일 선택이 취소되었습니다.");
                String fileId = UUID.randomUUID().toString();
                File destination = new File(filesDirectory, fileId + suffix);
                MessageDigest digest = RecordZip.sha256();
                long copiedBytes;
                try (InputStream input = resolver.openInputStream(source.uri); FileOutputStream output = new FileOutputStream(destination)) {
                    if (input == null) throw new IOException("운행기록 파일을 열 수 없습니다");
                    InputStream contents = gncText ? RecordZip.checkedGncText(input) : input;
                    copiedBytes = RecordZip.copy(contents, output, digest, buffer, RecordZip.MAX_BYTES - totalBytes, () -> current(call));
                }
                if (source.size >= 0 && copiedBytes != source.size) throw new IOException("USB에서 파일을 끝까지 읽을 수 없습니다");
                totalBytes += copiedBytes;
                String sha256 = RecordZip.hex(digest);
                sessionFiles.put(fileId, new RecordZip.Source(destination, source.name, sha256));
                if (cleanup != null) cleanup.add(fileId, DocumentsContract.getDocumentId(source.uri), copiedBytes, sha256);

                JSObject file = new JSObject();
                file.put("fileId", fileId);
                file.put("uri", Uri.fromFile(destination).toString());
                file.put("sha256", sha256);
                file.put("name", source.name);
                file.put("relativePath", source.relativePath);
                file.put("size", copiedBytes);
                file.put("lastModified", source.lastModified);
                files.put(file);
            }
        } catch (Exception error) {
            deleteRecursively(session);
            throw error;
        }

        staged.put(sessionId, sessionFiles);
        if (cleanup != null) usbSessions.put(sessionId, cleanup);
        JSObject selection = new JSObject();
        selection.put("usbCleanupAvailable", cleanup != null);
        selection.put("sessionId", sessionId);
        selection.put("files", files);
        return selection;
    }

    private void collectFiles(
        ContentResolver resolver,
        Uri treeUri,
        String documentId,
        String rootName,
        String childPath,
        int depth,
        Set<String> visitedDirectories,
        List<SourceFile> sources,
        String suffix,
        boolean findData
    ) throws IOException {
        if (depth > MAXIMUM_FOLDER_DEPTH) throw new IOException("폴더 구조가 너무 깊습니다");
        if (!visitedDirectories.add(documentId)) return;

        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, documentId);
        String[] columns = {
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED,
            DocumentsContract.Document.COLUMN_SIZE,
        };
        try (Cursor cursor = resolver.query(childrenUri, columns, null, null, null)) {
            if (cursor == null) throw new IOException("선택한 폴더를 읽을 수 없습니다");
            int idIndex = cursor.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DOCUMENT_ID);
            int nameIndex = cursor.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DISPLAY_NAME);
            int mimeIndex = cursor.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_MIME_TYPE);
            int modifiedIndex = cursor.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_LAST_MODIFIED);
            int sizeIndex = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_SIZE);
            while (cursor.moveToNext()) {
                if (Thread.currentThread().isInterrupted()) throw new IOException("폴더 탐색이 중단되었습니다");
                String childId = cursor.getString(idIndex);
                String name = cleanSegment(cursor.getString(nameIndex));
                String mimeType = cursor.getString(mimeIndex);
                long lastModified = cursor.isNull(modifiedIndex) ? System.currentTimeMillis() : cursor.getLong(modifiedIndex);
                if (name.isEmpty() || name.startsWith(".")) continue;
                String nextPath = childPath.isEmpty() ? name : childPath + "/" + name;

                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mimeType)) {
                    if (findData && !name.equalsIgnoreCase("DATA")) continue;
                    collectFiles(resolver, treeUri, childId, rootName, nextPath, depth + 1, visitedDirectories, sources, suffix, false);
                } else if (!findData && RecordZip.matchingExtension(suffix, name) != null) {
                    if (sources.size() >= RecordZip.MAX_FILES) throw new IOException("운행기록 파일이 2,000개를 초과합니다");
                    Uri documentUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, childId);
                    long size = sizeIndex < 0 || cursor.isNull(sizeIndex) ? -1 : cursor.getLong(sizeIndex);
                    sources.add(new SourceFile(documentUri, name, rootName + "/" + nextPath, lastModified, size));
                }
            }
        } catch (SecurityException error) {
            throw new IOException("선택한 폴더에 접근할 수 없습니다", error);
        }
    }

    private String readDisplayName(ContentResolver resolver, Uri uri) throws IOException {
        String[] columns = { DocumentsContract.Document.COLUMN_DISPLAY_NAME };
        try (Cursor cursor = resolver.query(uri, columns, null, null, null)) {
            if (cursor == null || !cursor.moveToFirst()) throw new IOException("선택한 폴더 이름을 읽을 수 없습니다");
            return cursor.getString(0);
        }
    }

    private byte[] readAllBytes(File path) throws IOException {
        try (FileInputStream input = new FileInputStream(path); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[64 * 1024];
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            return output.toByteArray();
        }
    }

    private File sessionsRoot() {
        return new File(getContext().getCacheDir(), "itr-folder-sessions");
    }

    private File sessionDirectory(String sessionId) {
        return new File(sessionsRoot(), sessionId);
    }

    private void removeExpiredSessions() {
        File[] sessions = sessionsRoot().listFiles(File::isDirectory);
        if (sessions == null) return;
        long expiration = System.currentTimeMillis() - SESSION_MAX_AGE_MS;
        for (File session : sessions) {
            if (session.lastModified() < expiration) deleteRecursively(session);
        }
    }

    private boolean deleteRecursively(File file) {
        if (!file.exists()) return true;
        File[] children = file.listFiles();
        if (children != null) {
            for (File child : children) {
                if (!deleteRecursively(child)) return false;
            }
        }
        return file.delete();
    }

    private static String canonicalUuid(String value) {
        if (value == null) return null;
        try {
            return UUID.fromString(value).toString();
        } catch (IllegalArgumentException ignored) {
            return null;
        }
    }

    private static String cleanSegment(String value) {
        if (value == null) return "";
        return Normalizer.normalize(value, Normalizer.Form.NFC)
            .replace('/', '_')
            .replace('\\', '_')
            .trim();
    }

    private static final class SourceFile {
        final Uri uri;
        final String name;
        final String relativePath;
        final long lastModified;
        final long size;

        SourceFile(Uri uri, String name, String relativePath, long lastModified, long size) {
            this.uri = uri;
            this.name = name;
            this.relativePath = relativePath;
            this.lastModified = lastModified;
            this.size = size;
        }
    }
}
