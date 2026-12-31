package kr.zerocoke.etasuploader;

import android.content.BroadcastReceiver;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.UriPermission;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Process;
import android.os.SystemClock;
import android.os.storage.StorageManager;
import android.os.storage.StorageVolume;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import androidx.core.content.ContextCompat;
import androidx.core.content.IntentCompat;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.function.BooleanSupplier;

/** A USB attach permission and a Storage Access Framework folder grant are independent. */
final class UsbFolderAccess {
    private static final int READ = Intent.FLAG_GRANT_READ_URI_PERMISSION;
    private static final int WRITE = Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
    private static final String EXTERNAL_PROVIDER = "com.android.externalstorage.documents";
    private final Context context;
    private final ContentResolver resolver;
    private final SharedPreferences folders;
    private final UsbManager usb;
    private String lastAttachment;
    private String pending;
    private volatile long detachSequence;
    private final BroadcastReceiver detached = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            UsbDevice device = IntentCompat.getParcelableExtra(intent, UsbManager.EXTRA_DEVICE, UsbDevice.class);
            if (device != null) detach(device.getDeviceName());
        }
    };

    UsbFolderAccess(Context context) {
        this.context = context;
        resolver = context.getContentResolver();
        folders = context.getSharedPreferences("etas-usb-folders", Context.MODE_PRIVATE);
        usb = context.getSystemService(UsbManager.class);
        ContextCompat.registerReceiver(context, detached, new IntentFilter(UsbManager.ACTION_USB_DEVICE_DETACHED),
            ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    void close() {
        context.unregisterReceiver(detached);
    }

    private synchronized void detach(String name) {
        // Some OTG adapters reuse the same bus address on the next connection.
        detachSequence++;
        if (name.equals(lastAttachment)) lastAttachment = null;
        if (name.equals(pending)) pending = null;
    }

    synchronized boolean attach(Intent intent) {
        if (!UsbManager.ACTION_USB_DEVICE_ATTACHED.equals(intent.getAction())
            || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0 || usb == null) return false;
        UsbDevice device = IntentCompat.getParcelableExtra(intent, UsbManager.EXTRA_DEVICE, UsbDevice.class);
        if (device == null || device.getDeviceName().equals(lastAttachment)) return false;
        // MainActivity is exported. Check the real system device and attachment grant before dispatching.
        UsbDevice connected = usb.getDeviceList().get(device.getDeviceName());
        if (connected == null || !isMassStorage(connected) || !usb.hasPermission(connected)) return false;
        pending = lastAttachment = connected.getDeviceName();
        return true;
    }

    synchronized boolean hasPending() {
        return pending != null;
    }

    synchronized String consume() {
        String name = pending;
        pending = null;
        return name;
    }

    private static boolean isMassStorage(UsbDevice device) {
        if (device.getDeviceClass() == UsbConstants.USB_CLASS_MASS_STORAGE) return true;
        for (int index = 0; index < device.getInterfaceCount(); index++) {
            if (device.getInterface(index).getInterfaceClass() == UsbConstants.USB_CLASS_MASS_STORAGE) return true;
        }
        return false;
    }

    private static boolean singleStorageDevice(Map<String, UsbDevice> devices) {
        int count = 0;
        for (UsbDevice device : devices.values()) {
            if (isMassStorage(device) && ++count > 1) return false;
        }
        return count == 1;
    }

    private UsbDevice requireDevice(String name, Map<String, UsbDevice> devices) throws IOException {
        UsbDevice device = devices.get(name);
        if (device == null || !isMassStorage(device) || !usb.hasPermission(device)) {
            throw new IOException("USB가 분리되었습니다. 다시 연결해주세요.");
        }
        return device;
    }

    private List<StorageVolume> mountedVolumes() {
        List<StorageVolume> mounted = new ArrayList<>();
        for (StorageVolume volume : context.getSystemService(StorageManager.class).getStorageVolumes()) {
            if (volume.isPrimary() || volume.isEmulated() || !volume.isRemovable() || volume.getUuid() == null) continue;
            if (Environment.MEDIA_MOUNTED.equals(volume.getState()) || Environment.MEDIA_MOUNTED_READ_ONLY.equals(volume.getState())) {
                mounted.add(volume);
            }
        }
        return mounted;
    }

    private static String key(UsbDevice device, String account, String type, String volume) {
        return account + ":" + type + ":" + device.getVendorId() + ":" + device.getProductId()
            + ":" + volume.toUpperCase(Locale.ROOT);
    }

    // Android does not expose a UsbDevice -> StorageVolume mapping. Only reuse a user-paired
    // external tree when both the USB hardware and the mounted filesystem UUID match.
    Uri awaitFolder(String name, String account, String type, BooleanSupplier current) throws IOException, InterruptedException {
        long start = SystemClock.elapsedRealtime();
        do {
            if (!current.getAsBoolean()) return null;
            Map<String, UsbDevice> devices = usb.getDeviceList();
            UsbDevice device = requireDevice(name, devices);
            // The new drive may still be mounting. An already mounted drive can have the same
            // VID/PID, so even a single matching saved UUID is ambiguous when a hub is used.
            if (!singleStorageDevice(devices)) return null;
            List<StorageVolume> volumes = mountedVolumes();
            Uri matched = null;
            for (StorageVolume volume : volumes) {
                String saved = folders.getString(key(device, account, type, volume.getUuid()), null);
                if (saved == null) continue;
                Uri tree = Uri.parse(saved);
                if (!volume.getUuid().equalsIgnoreCase(volumeId(tree)) || !canReuse(tree, volume)) continue;
                if (matched != null) return null; // Multiple paired drives require an explicit selection.
                matched = tree;
            }
            if (matched != null) return matched;
            // Allow the USB media to mount even when an SD card was already present.
            if (!volumes.isEmpty() && SystemClock.elapsedRealtime() - start >= 3_000) return null;
            Thread.sleep(350);
        } while (SystemClock.elapsedRealtime() - start < 20_000);
        throw new IOException("USB 저장장치를 읽을 수 없습니다. 연결 상태를 확인하고 폴더를 직접 선택해주세요.");
    }

    private boolean canReuse(Uri tree, StorageVolume volume) {
        for (UriPermission grant : resolver.getPersistedUriPermissions()) {
            if (!tree.equals(grant.getUri()) || !grant.isReadPermission()) continue;
            // Ask once more for a tree selected by a previous, read-only version.
            if (!grant.isWritePermission() && Environment.MEDIA_MOUNTED.equals(volume.getState())) continue;
            Uri root = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
            try (Cursor cursor = resolver.query(root, new String[]{ DocumentsContract.Document.COLUMN_DOCUMENT_ID }, null, null, null)) {
                return cursor != null && cursor.moveToFirst();
            } catch (RuntimeException inaccessible) {
                return false;
            }
        }
        return false;
    }

    Intent picker() {
        List<StorageVolume> volumes = mountedVolumes();
        Intent intent = Build.VERSION.SDK_INT >= 29 && volumes.size() == 1 && singleStorageDevice(usb.getDeviceList())
            ? volumes.get(0).createOpenDocumentTreeIntent() : new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        return intent.setFlags(READ | WRITE | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
    }

    private static String volumeId(Uri tree) throws IOException {
        if (!ContentResolver.SCHEME_CONTENT.equals(tree.getScheme()) || !EXTERNAL_PROVIDER.equals(tree.getAuthority())
            || !DocumentsContract.isTreeUri(tree)) throw new IOException("USB 저장장치의 폴더를 선택해주세요.");
        return DocumentsContract.getTreeDocumentId(tree).split(":", 2)[0];
    }

    String pairingKey(String name, String account, String type, Uri tree) throws IOException {
        Map<String, UsbDevice> devices = usb.getDeviceList();
        UsbDevice device = requireDevice(name, devices);
        String volumeId = volumeId(tree);
        for (StorageVolume volume : mountedVolumes()) {
            if (volume.getUuid().equalsIgnoreCase(volumeId)) {
                // With several drives, the picker grants this import only. Never bind the
                // selected volume to an arbitrary USB device for a future automatic upload.
                return singleStorageDevice(devices) ? key(device, account, type, volumeId) : null;
            }
        }
        throw new IOException("연결한 USB 저장장치의 폴더를 선택해주세요.");
    }

    void remember(String key, Uri tree, int grantedFlags) {
        if (key == null) return;
        try {
            resolver.takePersistableUriPermission(tree, READ | (grantedFlags & WRITE));
            String previous = folders.getString(key, null);
            folders.edit().putString(key, tree.toString()).apply();
            if (previous != null && !folders.getAll().containsValue(previous)) release(previous);
        } catch (SecurityException ignored) {
            // This mount can still be read. The next attach will prompt again.
        }
    }

    synchronized void reset() {
        // Ignore an attach queued for the previous user until this USB device is reconnected.
        pending = null;
        for (Object uri : folders.getAll().values()) release((String) uri);
        if (!folders.edit().clear().commit()) throw new IllegalStateException("USB 폴더 설정 삭제 실패");
    }

    private void release(String uri) {
        try {
            resolver.releasePersistableUriPermission(Uri.parse(uri), READ | WRITE);
        } catch (SecurityException ignored) {
            // The user may have already revoked this grant in Settings.
        }
    }

    private record Mount(String name, int vendor, int product, String volume, long sequence) {}

    // SAF trees are also used for local files, cloud storage and SD cards. Never
    // enable destructive actions if there is more than one possible device.
    private Mount writableMount(Uri tree) throws IOException {
        if (usb == null || context.checkUriPermission(tree, Process.myPid(), Process.myUid(), WRITE)
            != PackageManager.PERMISSION_GRANTED) return null;
        String id = volumeId(tree);
        long sequence = detachSequence;
        Map<String, UsbDevice> devices = usb.getDeviceList();
        if (!singleStorageDevice(devices)) return null;
        List<StorageVolume> volumes = mountedVolumes();
        if (volumes.size() != 1 || !id.equalsIgnoreCase(volumes.get(0).getUuid())
            || !Environment.MEDIA_MOUNTED.equals(volumes.get(0).getState())) return null;
        for (UsbDevice device : devices.values()) {
            if (isMassStorage(device)) {
                return new Mount(device.getDeviceName(), device.getVendorId(), device.getProductId(), id, sequence);
            }
        }
        return null;
    }

    UsbCleanup cleanupFor(Uri tree, String expectedDeviceName, BooleanSupplier current) {
        try {
            Mount mount = writableMount(tree);
            if (mount == null || (expectedDeviceName != null && !expectedDeviceName.equals(mount.name))) return null;
            // A connected USB device may not have mounted yet. getExternalFilesDirs
            // lists stable storage (including SD slots) and excludes transient USB.
            StorageManager storage = context.getSystemService(StorageManager.class);
            for (File directory : context.getExternalFilesDirs(null)) {
                if (directory == null) continue;
                StorageVolume stable = storage.getStorageVolume(directory);
                if (stable != null && mount.volume.equalsIgnoreCase(stable.getUuid())) return null;
            }
            return new UsbCleanup(new Folder(tree, mount, current));
        } catch (IOException | RuntimeException unsupported) {
            return null;
        }
    }

    private final class Folder implements UsbCleanup.Drive {
        private final Uri tree;
        private final Mount mount;
        private final BooleanSupplier current;

        Folder(Uri tree, Mount mount, BooleanSupplier current) {
            this.tree = tree;
            this.mount = mount;
            this.current = current;
        }

        private void checkMount() throws IOException {
            if (Thread.currentThread().isInterrupted() || !mount.equals(writableMount(tree)) || !current.getAsBoolean()) {
                throw new IOException("USB 연결이나 폴더 권한이 변경되었습니다.");
            }
        }

        @Override
        public InputStream open(String id) throws IOException {
            checkMount();
            return resolver.openInputStream(DocumentsContract.buildDocumentUriUsingTree(tree, id));
        }

        @Override
        public boolean delete(String id) throws IOException {
            Uri file = DocumentsContract.buildDocumentUriUsingTree(tree, id);
            String[] columns = { Document.COLUMN_DOCUMENT_ID, Document.COLUMN_MIME_TYPE, Document.COLUMN_FLAGS };
            try (Cursor row = resolver.query(file, columns, null, null, null)) {
                if (row == null || !row.moveToFirst() || !id.equals(row.getString(0))
                    || row.isNull(1) || Document.MIME_TYPE_DIR.equals(row.getString(1))
                    || (row.getInt(2) & Document.FLAG_SUPPORTS_DELETE) == 0) return false;
            }
            checkMount();
            return DocumentsContract.deleteDocument(resolver, file);
        }

        @Override
        public boolean eject() {
            if (Build.VERSION.SDK_INT < 26) return false;
            try {
                checkMount();
                // ExternalStorageProvider uses the filesystem UUID as its root ID.
                // Many builds require a separate root grant even for writable trees.
                DocumentsContract.ejectRoot(resolver, DocumentsContract.buildRootUri(EXTERNAL_PROVIDER, mount.volume));
                long deadline = SystemClock.elapsedRealtime() + 5_000;
                do {
                    Thread.sleep(200);
                    if (!current.getAsBoolean() || detachSequence != mount.sequence || !usb.getDeviceList().containsKey(mount.name)) return false;
                    boolean present = false;
                    for (StorageVolume volume : context.getSystemService(StorageManager.class).getStorageVolumes()) {
                        if (!mount.volume.equalsIgnoreCase(volume.getUuid())) continue;
                        if (Environment.MEDIA_UNMOUNTED.equals(volume.getState())) return true;
                        present = true;
                    }
                    if (!present) return true; // Some systems only expose mounted volumes.
                } while (SystemClock.elapsedRealtime() < deadline);
            } catch (InterruptedException error) {
                Thread.currentThread().interrupt();
            } catch (IOException | RuntimeException unsupported) {
                // Return a manual eject action to the user instead of claiming success.
            }
            return false;
        }
    }
}
