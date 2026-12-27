package kr.zerocoke.etasuploader;

import android.content.BroadcastReceiver;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.UriPermission;
import android.database.Cursor;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.SystemClock;
import android.os.storage.StorageManager;
import android.os.storage.StorageVolume;
import android.provider.DocumentsContract;
import androidx.core.content.ContextCompat;
import androidx.core.content.IntentCompat;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.function.BooleanSupplier;

/** A USB attach permission and a Storage Access Framework folder grant are independent. */
final class UsbFolderAccess {
    private static final int READ = Intent.FLAG_GRANT_READ_URI_PERMISSION;
    private static final String EXTERNAL_PROVIDER = "com.android.externalstorage.documents";
    private final Context context;
    private final ContentResolver resolver;
    private final SharedPreferences folders;
    private final UsbManager usb;
    private String lastAttachment;
    private String pending;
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
                if (!volume.getUuid().equalsIgnoreCase(volumeId(tree)) || !canRead(tree)) continue;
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

    private boolean canRead(Uri tree) {
        for (UriPermission grant : resolver.getPersistedUriPermissions()) {
            if (!tree.equals(grant.getUri()) || !grant.isReadPermission()) continue;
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
        return intent.setFlags(READ | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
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

    void remember(String key, Uri tree) {
        if (key == null) return;
        try {
            resolver.takePersistableUriPermission(tree, READ);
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
            resolver.releasePersistableUriPermission(Uri.parse(uri), READ);
        } catch (SecurityException ignored) {
            // The user may have already revoked this grant in Settings.
        }
    }
}
