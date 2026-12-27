package kr.zerocoke.etasuploader;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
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
    private UsbFolderAccess usb;
    // A DocumentsUI result can arrive after logout or even be restored into a new activity.
    private volatile String folderSession = UUID.randomUUID().toString();

    @Override
    public void load() {
        usb = new UsbFolderAccess(getContext());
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
                    importFolder(call, tree, false);
                } else {
                    Intent intent = usb.picker();
                    getActivity().runOnUiThread(() -> {
                        try {
                            if (current(call)) startActivityForResult(call, intent, "folderSelected");
                            else cancelSelection(call);
                        } catch (RuntimeException error) {
                            call.reject("USB 폴더 선택기를 열 수 없습니다", "USB_PICKER_FAILED", error);
                        }
                    });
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
                usb.reset();
                staged.clear();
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

    @PluginMethod
    public void selectFolder(PluginCall call) {
        call.getData().put("folderSession", folderSession);
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        intent.addFlags(Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
        startActivityForResult(call, intent, "folderSelected");
    }

    private boolean current(PluginCall call) {
        return folderSession.equals(call.getString("folderSession"));
    }

    private void cancelSelection(PluginCall call) {
        JSObject cancelled = new JSObject().put("cancelled", true);
        if ("consumeUsb".equals(call.getMethodName())) cancelled.put("attached", true);
        call.resolve(cancelled);
    }

    @ActivityCallback
    void folderSelected(PluginCall call, ActivityResult activityResult) {
        if (call == null) return;
        if (!current(call) || activityResult.getResultCode() != Activity.RESULT_OK) {
            cancelSelection(call);
            return;
        }
        Intent data = activityResult.getData();
        Uri treeUri = data == null ? null : data.getData();
        if (treeUri == null) {
            call.reject("선택한 폴더를 확인할 수 없습니다", "FOLDER_NOT_SELECTED");
            return;
        }

        executor.execute(() -> importFolder(call, treeUri, true));
    }

    private void importFolder(PluginCall call, Uri tree, boolean fromPicker) {
        if (!current(call)) {
            cancelSelection(call);
            return;
        }
        boolean automatic = "consumeUsb".equals(call.getMethodName());
        try {
            String type = automatic ? call.getString("deviceType") : null;
            String key = automatic && fromPicker
                ? usb.pairingKey(call.getString("usbName"), call.getString("accountId"), type, tree) : null;
            JSObject selection = stageFolder(tree, type);
            if (!current(call)) {
                cancelSelection(call);
                return;
            }
            if (key != null) usb.remember(key, tree);
            if (automatic) selection.put("attached", true);
            call.resolve(selection);
        } catch (Exception error) {
            call.reject(error.getMessage(), automatic ? "USB_IMPORT_FAILED" : "ITR_FOLDER_IMPORT_FAILED", error);
        }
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
            if (deleteRecursively(sessionDirectory(sessionId))) {
                call.resolve();
            } else {
                call.reject("임시 파일을 정리하지 못했습니다", "SESSION_CLEANUP_FAILED");
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        usb.close();
        executor.shutdownNow();
    }

    private JSObject stageFolder(Uri treeUri, String usbType) throws Exception {
        ContentResolver resolver = getContext().getContentResolver();
        String rootId = DocumentsContract.getTreeDocumentId(treeUri);
        Uri rootUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, rootId);
        String rootName = cleanSegment(readDisplayName(resolver, rootUri));
        if (rootName.isEmpty()) rootName = "USB";

        List<SourceFile> sources = new ArrayList<>();
        String suffix = usbType == null ? ".txt" : extension(usbType);
        // A drive can also be labelled DATA. At a volume root, enter the DATA folder only.
        boolean findData = "ITR_100L".equals(usbType) && (rootId.endsWith(":") || !"DATA".equalsIgnoreCase(rootName));
        collectFiles(resolver, treeUri, rootId, rootName, "", 0, new HashSet<>(), sources, suffix, findData);
        if (sources.isEmpty()) {
            throw new IOException(".txt".equals(suffix) ? "TXT 운행기록을 찾지 못했습니다. DATA 폴더를 선택해주세요."
                : "선택한 폴더에서 " + suffix.toUpperCase(Locale.ROOT) + " 운행기록을 찾지 못했습니다");
        }
        sources.sort(Comparator.comparing(source -> source.relativePath));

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
                String fileId = UUID.randomUUID().toString();
                File destination = new File(filesDirectory, fileId + suffix);
                MessageDigest digest = RecordZip.sha256();
                long copiedBytes;
                try (InputStream input = resolver.openInputStream(source.uri); FileOutputStream output = new FileOutputStream(destination)) {
                    if (input == null) throw new IOException("운행기록 파일을 열 수 없습니다");
                    copiedBytes = RecordZip.copy(input, output, digest, buffer, RecordZip.MAX_BYTES - totalBytes);
                }
                if (source.size >= 0 && copiedBytes != source.size) throw new IOException("USB에서 파일을 끝까지 읽을 수 없습니다");
                totalBytes += copiedBytes;
                String sha256 = RecordZip.hex(digest);
                sessionFiles.put(fileId, new RecordZip.Source(destination, source.name, sha256));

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
        JSObject selection = new JSObject();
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
                } else if (!findData && name.toLowerCase(Locale.ROOT).endsWith(suffix)) {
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
