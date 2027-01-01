package kr.zerocoke.etasuploader;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InterruptedIOException;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Date;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.function.Supplier;
import java.util.regex.Pattern;

/** Private monthly snapshots outlive both the USB import session and Android cache eviction. */
final class RecordBackups {
    private static final Pattern ID = Pattern.compile("[0-9]{4}-(?:0[1-9]|1[0-2])-[0-9a-f]{64}");
    private static final String PENDING = ".pending.zip";
    private final File directory;
    private final Supplier<Date> now;

    static final class Snapshot {
        final String id;
        final File file;

        Snapshot(String id, File file) {
            this.id = id;
            this.file = file;
        }
    }

    RecordBackups(File noBackupFilesDir) {
        this(noBackupFilesDir, Date::new);
    }

    RecordBackups(File noBackupFilesDir, Supplier<Date> now) {
        directory = new File(noBackupFilesDir, "record-backups");
        this.now = now;
    }

    // Only a full, flat backup may double as the submission ZIP.
    static boolean canReuse(List<RecordZip.Source> sources, RecordZip.Format format) {
        if (RecordZip.batchExtension(format.extension, sources, source -> source.name) == null) return false;
        Set<String> names = new HashSet<>();
        for (RecordZip.Source source : sources) {
            String key = source.name.toLowerCase(Locale.ROOT);
            if (!names.add(key)) return false;
        }
        return true;
    }

    Snapshot save(List<RecordZip.Source> sources) throws IOException {
        // A recreated activity can briefly overlap the previous plugin's worker.
        synchronized (RecordBackups.class) {
            if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("백업 폴더를 만들 수 없습니다.");
            String month = new SimpleDateFormat("yyyy-MM", Locale.ROOT).format(now.get());
            File pending = new File(directory, PENDING);
            try {
                RecordZip archive = RecordZip.createBackup(pending, sources);
                String id = month + "-" + archive.sha256;
                // Publish on the same filesystem before deleting any previous month's backups.
                // Some filesystems refuse replacement on an identical same-month retry.
                File target = new File(directory, id + ".zip");
                if (!pending.renameTo(target) && !target.isFile()) throw new IOException("기기 백업을 저장하지 못했습니다.");
                Snapshot snapshot = new Snapshot(id, open(id));
                prune(month);
                return snapshot;
            } finally {
                if (pending.exists()) pending.delete();
            }
        }
    }

    File open(String id) throws IOException {
        if (id == null || !ID.matcher(id).matches()) throw new IOException("백업 식별자가 올바르지 않습니다.");
        File file = new File(directory, id + ".zip");
        if (!file.isFile()) throw new IOException("해당 업로드의 기기 백업을 찾지 못했습니다.");
        MessageDigest digest = RecordZip.sha256();
        byte[] buffer = new byte[64 * 1024];
        try (FileInputStream input = new FileInputStream(file)) {
            int count;
            while ((count = input.read(buffer)) != -1) {
                if (Thread.currentThread().isInterrupted()) throw new InterruptedIOException("백업 확인이 중단되었습니다.");
                digest.update(buffer, 0, count);
            }
        }
        if (!id.endsWith(RecordZip.hex(digest))) throw new IOException("기기 백업이 손상되었습니다.");
        return file;
    }

    // Enumerate just the metadata for the local export picker. Verify the selected
    // ZIP with open() before copying any bytes outside the private directory.
    List<Snapshot> list() throws IOException {
        List<Snapshot> snapshots = new ArrayList<>();
        if (!directory.exists()) return snapshots;
        File[] files = directory.listFiles();
        if (files == null) throw new IOException("백업 폴더를 확인할 수 없습니다.");
        for (File file : files) {
            String name = file.getName();
            if (!file.isFile() || !name.endsWith(".zip")) continue;
            String id = name.substring(0, name.length() - 4);
            if (ID.matcher(id).matches()) snapshots.add(new Snapshot(id, file));
        }
        snapshots.sort(Comparator.comparingLong((Snapshot s) -> s.file.lastModified()).reversed());
        return snapshots;
    }

    void clear() throws IOException {
        synchronized (RecordBackups.class) {
            if (directory.exists()) prune(null);
        }
    }

    private void prune(String beforeMonth) throws IOException {
        File[] snapshots = directory.listFiles();
        if (snapshots == null) throw new IOException("백업 폴더를 확인할 수 없습니다.");
        for (File snapshot : snapshots) {
            String name = snapshot.getName();
            if (!name.endsWith(".zip") || !snapshot.isFile()) continue;
            if (!name.equals(PENDING)) {
                if (!ID.matcher(name.substring(0, name.length() - 4)).matches()) continue;
                // Preserve later snapshots if the device clock moves back.
                if (beforeMonth != null && name.substring(0, 7).compareTo(beforeMonth) >= 0) continue;
            }
            if (!snapshot.delete()) throw new IOException("이전 운행기록 백업을 삭제하지 못했습니다.");
        }
    }
}
