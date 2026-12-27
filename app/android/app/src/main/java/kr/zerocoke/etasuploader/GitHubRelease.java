package kr.zerocoke.etasuploader;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.concurrent.TimeUnit;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

/** Public GitHub release metadata. Neither the manifest nor the WebView supplies an APK URL. */
final class GitHubRelease {
    private static final int MAX_MANIFEST_BYTES = 8 * 1024;
    private static final long MAX_APK_BYTES = 256L * 1024 * 1024;
    private static final int MAX_REDIRECTS = 5;

    interface Connections {
        HttpURLConnection open(URL url) throws IOException;
    }

    private static final Connections HTTPS = url -> (HttpURLConnection) url.openConnection();

    final String version;
    final int versionCode;
    final long size;
    final String sha256;

    private GitHubRelease(String version, int versionCode, long size, String sha256) {
        this.version = version;
        this.versionCode = versionCode;
        this.size = size;
        this.sha256 = sha256;
    }

    static GitHubRelease parse(String json) throws IOException {
        if (json == null || json.length() > MAX_MANIFEST_BYTES || json.getBytes(StandardCharsets.UTF_8).length > MAX_MANIFEST_BYTES) {
            throw new IOException("업데이트 정보의 크기가 올바르지 않습니다.");
        }
        try {
            JSONTokener tokens = new JSONTokener(json);
            JSONObject data = new JSONObject(tokens);
            Object name = data.opt("version");
            Object digest = data.opt("sha256");
            if (tokens.nextClean() != 0 || !(name instanceof String) || ((String) name).length() > 64
                || !((String) name).matches("[0-9]+\\.[0-9]+\\.[0-9]+")
                || !(digest instanceof String) || !((String) digest).matches("[0-9a-f]{64}")) {
                throw new IOException("업데이트 버전 또는 SHA-256 값이 올바르지 않습니다.");
            }
            return new GitHubRelease((String) name, (int) positiveInteger(data.opt("versionCode"), Integer.MAX_VALUE),
                positiveInteger(data.opt("size"), MAX_APK_BYTES), (String) digest);
        } catch (JSONException error) {
            throw new IOException("업데이트 정보를 읽을 수 없습니다.", error);
        }
    }

    private static long positiveInteger(Object value, long max) throws IOException {
        // JSONObject.getLong would also accept strings and truncate decimals.
        if (value instanceof Integer || value instanceof Long) {
            long number = ((Number) value).longValue();
            if (number > 0 && number <= max) return number;
        }
        throw new IOException("업데이트 버전 코드 또는 APK 크기가 올바르지 않습니다.");
    }

    static GitHubRelease latest(String repository) throws IOException {
        return latest(repository, HTTPS);
    }

    static GitHubRelease latest(String repository, Connections connections) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        fetch(repository, "latest/download/android-update.json", connections, bytes, null, MAX_MANIFEST_BYTES);
        return parse(new String(bytes.toByteArray(), StandardCharsets.UTF_8));
    }

    void download(String repository, File output) throws IOException {
        download(repository, output, HTTPS);
    }

    void download(String repository, File output, Connections connections) throws IOException {
        try (FileOutputStream stream = new FileOutputStream(output)) {
            MessageDigest hash = digest();
            long received = fetch(repository, "download/v" + version + "/eTAS-uploader.apk", connections, stream, hash, size);
            if (received != size || !sha256.equals(hex(hash))) {
                throw new IOException("다운로드한 APK의 크기 또는 SHA-256 값이 일치하지 않습니다.");
            }
        } catch (IOException | RuntimeException error) {
            if (output.isFile() && !output.delete()) error.addSuppressed(new IOException("임시 APK를 삭제하지 못했습니다."));
            throw error;
        }
    }

    boolean matches(File file) throws IOException {
        if (!file.isFile() || file.length() != size) return false;
        try (InputStream input = new FileInputStream(file)) {
            MessageDigest hash = digest();
            return copy(input, null, hash, size, System.nanoTime() + TimeUnit.MINUTES.toNanos(2)) == size
                && sha256.equals(hex(hash));
        }
    }

    private static long fetch(String repository, String path, Connections connections, OutputStream output,
                              MessageDigest hash, long limit) throws IOException {
        if (repository == null || !repository.matches("[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}")) {
            throw new IOException("GitHub 저장소 이름이 올바르지 않습니다.");
        }
        URI uri = URI.create("https://github.com/" + repository + "/releases/" + path);
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(hash == null ? 45 : 300);
        for (int redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
            checkDeadline(deadline);
            checkUrl(uri);
            HttpURLConnection connection = connections.open(uri.toURL());
            try {
                connection.setInstanceFollowRedirects(false);
                connection.setUseCaches(false);
                connection.setConnectTimeout(10_000);
                connection.setReadTimeout(20_000);
                connection.setRequestProperty("Accept-Encoding", "identity");
                int status = connection.getResponseCode();
                if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                    String location = connection.getHeaderField("Location");
                    if (location == null || location.isEmpty()) throw new IOException("업데이트 이동 주소가 없습니다.");
                    try {
                        uri = uri.resolve(new URI(location));
                    } catch (URISyntaxException error) {
                        throw new IOException("업데이트 이동 주소가 올바르지 않습니다.", error);
                    }
                    continue;
                }
                if (status == 404) throw new FileNotFoundException("GitHub에서 업데이트 파일을 찾을 수 없습니다.");
                if (status != 200) throw new IOException("GitHub 업데이트 요청 실패 (HTTP " + status + ")");
                if (connection.getContentLengthLong() > limit) throw new IOException("업데이트 파일 크기가 한도를 초과했습니다.");
                try (InputStream input = connection.getInputStream()) {
                    return copy(input, output, hash, limit, deadline);
                }
            } finally {
                connection.disconnect();
            }
        }
        throw new IOException("업데이트 주소가 너무 많이 변경되었습니다.");
    }

    private static void checkUrl(URI uri) throws IOException {
        String host = uri.getHost();
        boolean allowed = "github.com".equalsIgnoreCase(host)
            || "release-assets.githubusercontent.com".equalsIgnoreCase(host)
            || "objects.githubusercontent.com".equalsIgnoreCase(host)
            || "github-releases.githubusercontent.com".equalsIgnoreCase(host);
        if (!allowed || !"https".equalsIgnoreCase(uri.getScheme()) || uri.getRawUserInfo() != null
            || uri.getRawFragment() != null || (uri.getPort() != -1 && uri.getPort() != 443)) {
            throw new IOException("허용되지 않은 GitHub 업데이트 주소입니다.");
        }
    }

    private static long copy(InputStream input, OutputStream output, MessageDigest hash,
                             long limit, long deadline) throws IOException {
        byte[] buffer = new byte[(int) Math.min(limit, 64 * 1024)];
        long count = 0;
        int read;
        while ((read = input.read(buffer, 0, (int) Math.min(buffer.length, limit - count + 1))) != -1) {
            checkDeadline(deadline);
            count += read;
            if (count > limit) throw new IOException("업데이트 파일 크기가 한도를 초과했습니다.");
            if (hash != null) hash.update(buffer, 0, read);
            if (output != null) output.write(buffer, 0, read);
        }
        return count;
    }

    private static void checkDeadline(long deadline) throws IOException {
        if (Thread.currentThread().isInterrupted() || System.nanoTime() - deadline >= 0) {
            throw new InterruptedIOException("업데이트 파일을 읽는 도중 중단되었거나 시간이 초과되었습니다.");
        }
    }

    private static MessageDigest digest() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException impossible) {
            throw new AssertionError(impossible);
        }
    }

    private static String hex(MessageDigest digest) {
        StringBuilder result = new StringBuilder(64);
        for (byte value : digest.digest()) {
            result.append(Character.forDigit((value & 0xff) >>> 4, 16));
            result.append(Character.forDigit(value & 15, 16));
        }
        return result.toString();
    }
}
