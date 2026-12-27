package kr.zerocoke.etasuploader;

import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.DigestOutputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.text.Normalizer;
import java.util.Calendar;
import java.util.GregorianCalendar;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/** Builds a flat Windows-compatible record archive without changing the USB. */
final class RecordZip {
    static final int MAX_FILES = 2_000;
    static final long MAX_BYTES = 512L * 1024 * 1024;
    private static final Pattern INVALID_NAME = Pattern.compile(
        "[\\x00-\\x1f<>:\"/\\\\|?*\uFFFD]|^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *\\."
    );

    enum Format {
        ITR_100L(".txt", "DATA.zip"),
        GNC_2000(".d20", "GNC.zip");

        final String extension;
        final String archiveName;

        Format(String extension, String archiveName) {
            this.extension = extension;
            this.archiveName = archiveName;
        }
    }

    static final class Source {
        final File file;
        final String name;
        final String sha256;

        Source(File file, String name, String sha256) {
            this.file = file;
            this.name = Normalizer.normalize(name, Normalizer.Form.NFC);
            this.sha256 = sha256;
        }
    }

    final String sha256;
    final int fileCount;

    private RecordZip(String sha256, int fileCount) {
        this.sha256 = sha256;
        this.fileCount = fileCount;
    }

    static RecordZip create(File output, List<Source> files, Format format) throws IOException {
        if (files.isEmpty() || files.size() > MAX_FILES) throw new IOException("압축할 운행기록 파일 개수가 올바르지 않습니다");
        Map<String, Source> unique = new LinkedHashMap<>();
        for (Source source : files) {
            String key = source.name.toLowerCase(Locale.ROOT);
            if (!key.endsWith(format.extension) || key.startsWith(".") || INVALID_NAME.matcher(key).find()
                || source.name.getBytes(StandardCharsets.UTF_8).length > 240) {
                throw new IOException("압축할 수 없는 운행기록 파일명입니다");
            }
            Source previous = unique.putIfAbsent(key, source);
            if (previous != null && !previous.sha256.equals(source.sha256)) {
                throw new IOException("같은 파일명의 내용이 서로 다릅니다. 폴더의 중복 파일을 확인해주세요.");
            }
        }
        MessageDigest archiveHash = sha256();
        // ZIP DOS timestamps are local. Use a fixed local date for repeatable hashes across retries.
        long timestamp = new GregorianCalendar(2000, Calendar.JANUARY, 1).getTimeInMillis();
        try (ZipOutputStream zip = new ZipOutputStream(new BufferedOutputStream(
            new DigestOutputStream(new FileOutputStream(output), archiveHash)
        ))) {
            long total = 0;
            byte[] buffer = new byte[64 * 1024];
            for (Source source : unique.values()) {
                ZipEntry entry = new ZipEntry(source.name);
                entry.setTime(timestamp);
                zip.putNextEntry(entry);
                try (InputStream input = new FileInputStream(source.file)) {
                    MessageDigest hash = sha256();
                    long size = copy(input, zip, hash, buffer, MAX_BYTES - total);
                    if (size == 0 || !hex(hash).equals(source.sha256)) throw new IOException("압축할 운행기록 파일이 변경되었거나 비어 있습니다");
                    total += size;
                }
                zip.closeEntry();
            }
        } catch (IOException | RuntimeException error) {
            output.delete();
            throw error;
        }
        return new RecordZip(hex(archiveHash), unique.size());
    }

    static long copy(InputStream input, OutputStream output, MessageDigest hash, byte[] buffer, long limit) throws IOException {
        long size = 0;
        int count;
        while ((count = input.read(buffer)) != -1) {
            if (Thread.currentThread().isInterrupted()) throw new InterruptedIOException("파일 읽기가 중단되었습니다");
            size += count;
            if (size > limit) throw new IOException("선택한 운행기록의 전체 크기가 512MB를 초과합니다");
            hash.update(buffer, 0, count);
            output.write(buffer, 0, count);
        }
        return size;
    }

    static MessageDigest sha256() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException impossible) {
            throw new AssertionError(impossible);
        }
    }

    static String hex(MessageDigest hash) {
        StringBuilder hex = new StringBuilder(64);
        for (byte value : hash.digest()) {
            hex.append(Character.forDigit((value & 0xff) >>> 4, 16));
            hex.append(Character.forDigit(value & 15, 16));
        }
        return hex.toString();
    }
}
