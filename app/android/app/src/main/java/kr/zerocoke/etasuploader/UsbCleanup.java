package kr.zerocoke.etasuploader;

import java.io.IOException;
import java.io.InputStream;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** A single staged folder. Only file IDs go over the bridge, never deletion paths. */
final class UsbCleanup {
    interface Drive {
        InputStream open(String documentId) throws IOException;
        boolean delete(String documentId) throws IOException;
        boolean eject();
    }

    private record Original(String documentId, long size, String sha256) {}
    private final Drive drive;
    private final Map<String, Original> originals = new LinkedHashMap<>();
    private int deleted;

    UsbCleanup(Drive drive) {
        this.drive = drive;
    }

    void add(String fileId, String documentId, long size, String sha256) {
        originals.put(fileId, new Original(documentId, size, sha256));
    }

    int deletedCount() {
        return deleted;
    }

    boolean finish(List<String> uploaded) throws IOException {
        if (originals.isEmpty() || uploaded.size() != originals.size()
            || !originals.keySet().equals(new HashSet<>(uploaded))) {
            throw new IOException("접수한 파일과 USB 파일 목록이 다릅니다.");
        }
        byte[] buffer = new byte[64 * 1024];
        for (Original original : originals.values()) {
            // Read the USB copy again immediately before removing it. Never rescan
            // a directory for deletion, even if new files have the same extension.
            var hash = RecordZip.sha256();
            long size = 0;
            try (InputStream stream = drive.open(original.documentId)) {
                if (stream == null) throw new IOException("USB 원본을 열 수 없습니다.");
                int count;
                while ((count = stream.read(buffer)) != -1) {
                    if (Thread.currentThread().isInterrupted()) throw new IOException("USB 읽기가 중단되었습니다.");
                    size += count;
                    if (size > original.size) break;
                    hash.update(buffer, 0, count);
                }
            }
            if (size == 0 || size != original.size || !original.sha256.equals(RecordZip.hex(hash))) {
                throw new IOException("USB 운행기록이 변경되어 초기화를 중단했습니다.");
            }
            if (!drive.delete(original.documentId)) throw new IOException("USB 원본을 삭제하지 못했습니다.");
            deleted++;
        }
        return drive.eject();
    }
}
