package kr.zerocoke.etasuploader;

import java.io.BufferedInputStream;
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
import java.util.Collection;
import java.util.GregorianCalendar;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.function.BooleanSupplier;
import java.util.function.Function;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/** Builds Windows-compatible record archives without changing the USB. */
final class RecordZip {
    static final int MAX_FILES = 2_000;
    static final long MAX_BYTES = 512L * 1024 * 1024;
    private static final Pattern INVALID_NAME = Pattern.compile(
        "[\\x00-\\x1f<>:\"/\\\\|?*\uFFFD]|^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *\\."
    );
    private static final Pattern GNC_TEXT_NAME = Pattern.compile(
        "[0-9]{8}-[가-힣A-Za-z0-9]+-S-[0-9]{2}-[0-9]{7}\\.txt", Pattern.CASE_INSENSITIVE
    );
    private static final byte[] GNC_TEXT_HEADER = "############GNC-2000".getBytes(StandardCharsets.US_ASCII);

    // Only GNC accepts a second input format. Never treat arbitrary USB text as a record.
    static String matchingExtension(String deviceExtension, String name) {
        if (name.startsWith(".")) return null;
        if (name.toLowerCase(Locale.ROOT).endsWith(deviceExtension)) return deviceExtension;
        if (Format.GNC_2000.extension.equals(deviceExtension) && GNC_TEXT_NAME.matcher(name).matches()) return ".txt";
        return null;
    }

    static <T> String batchExtension(String deviceExtension, List<T> files, Function<T, String> name) {
        String suffix = null;
        for (T file : files) {
            String match = matchingExtension(deviceExtension, name.apply(file));
            if (match == null || (suffix != null && !suffix.equals(match))) return null;
            suffix = match;
        }
        return suffix;
    }

    static InputStream checkedGncText(InputStream source) throws IOException {
        BufferedInputStream input = new BufferedInputStream(source);
        input.mark(GNC_TEXT_HEADER.length);
        for (byte expected : GNC_TEXT_HEADER) {
            if (input.read() != expected) throw new IOException("GNC-2000 공단 TXT의 헤더가 올바르지 않습니다. 원본 파일을 확인해주세요.");
        }
        input.reset();
        return input;
    }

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
        String extension = batchExtension(format.extension, files, source -> source.name);
        if (extension == null) throw new IOException("같은 형식의 운행기록만 함께 압축할 수 있습니다.");
        return create(output, files, extension, false);
    }

    static RecordZip createBackup(File output, List<Source> files) throws IOException {
        String first = files.isEmpty() ? "" : files.get(0).name.toLowerCase(Locale.ROOT);
        String extension = first.endsWith(".dtr") ? ".dtr" : first.endsWith(".d20") ? ".d20" : ".txt";
        return create(output, files, extension, true);
    }

    private static RecordZip create(File output, List<Source> files, String extension, boolean backup) throws IOException {
        if (files.isEmpty() || files.size() > MAX_FILES) throw new IOException("압축할 운행기록 파일 개수가 올바르지 않습니다");
        Map<String, Source> unique = new LinkedHashMap<>();
        for (Source source : files) {
            String key = source.name.toLowerCase(Locale.ROOT);
            if (!key.endsWith(extension) || key.startsWith(".") || INVALID_NAME.matcher(key).find()
                || source.name.getBytes(StandardCharsets.UTF_8).length > 240) {
                throw new IOException("압축할 수 없는 운행기록 파일명입니다");
            }
            Source previous = unique.putIfAbsent(key, source);
            if (!backup && previous != null && !previous.sha256.equals(source.sha256)) {
                throw new IOException("같은 파일명의 내용이 서로 다릅니다. 폴더의 중복 파일을 확인해주세요.");
            }
        }
        // Keep every original in a backup, even when flattening would lose or overwrite a file.
        boolean indexed = backup && unique.size() != files.size();
        Collection<Source> entries = indexed ? files : unique.values();
        MessageDigest archiveHash = sha256();
        // ZIP DOS timestamps are local. Use a fixed local date for repeatable hashes across retries.
        long timestamp = new GregorianCalendar(2000, Calendar.JANUARY, 1).getTimeInMillis();
        try (
            FileOutputStream stream = new FileOutputStream(output);
            ZipOutputStream zip = new ZipOutputStream(new BufferedOutputStream(new DigestOutputStream(stream, archiveHash)))
        ) {
            long total = 0;
            byte[] buffer = new byte[64 * 1024];
            int index = 0;
            for (Source source : entries) {
                ZipEntry entry = new ZipEntry(indexed ? ++index + "/" + source.name : source.name);
                entry.setTime(timestamp);
                zip.putNextEntry(entry);
                try (InputStream input = new FileInputStream(source.file)) {
                    MessageDigest hash = sha256();
                    long expected = source.file.length();
                    long size = copy(input, zip, hash, buffer, MAX_BYTES - total);
                    if (size == 0 || size != expected || !hex(hash).equals(source.sha256)) {
                        throw new IOException("압축할 운행기록 파일이 변경되었거나 비어 있습니다");
                    }
                    total += size;
                }
                zip.closeEntry();
            }
            if (backup) {
                zip.finish();
                zip.flush();
                stream.getFD().sync();
            }
        } catch (IOException | RuntimeException error) {
            output.delete();
            throw error;
        }
        return new RecordZip(hex(archiveHash), entries.size());
    }

    static long copy(InputStream input, OutputStream output, MessageDigest hash, byte[] buffer, long limit) throws IOException {
        return copy(input, output, hash, buffer, limit, () -> true);
    }

    static long copy(InputStream input, OutputStream output, MessageDigest hash, byte[] buffer,
                     long limit, BooleanSupplier current) throws IOException {
        long size = 0;
        int count;
        while ((count = input.read(buffer)) != -1) {
            if (Thread.currentThread().isInterrupted() || !current.getAsBoolean()) {
                throw new InterruptedIOException("파일 읽기가 중단되었습니다");
            }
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
