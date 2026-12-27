package kr.zerocoke.etasuploader;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class GitHubReleaseTest {
    @Rule public TemporaryFolder temp = new TemporaryFolder();

    private static final String REPO = "owner/eTAS-uploader";
    private static final String RELEASES = "https://github.com/" + REPO + "/releases/";
    private static final String SHA = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    private static final String MANIFEST = "{\"version\":\"1.2.0\",\"versionCode\":3,\"size\":3,\"sha256\":\""
        + SHA + "\",\"url\":\"https://example.invalid/fake.apk\"}";
    private static final byte[] APK = "abc".getBytes(StandardCharsets.UTF_8);

    private static class Response extends HttpURLConnection {
        final byte[] bytes;
        final String location;
        boolean closed;

        Response(URL url, int status, String location, byte[] bytes) {
            super(url);
            this.responseCode = status;
            this.location = location;
            this.bytes = bytes;
        }

        @Override public int getResponseCode() {
            assertFalse(getInstanceFollowRedirects());
            assertFalse(getUseCaches());
            assertTrue(getConnectTimeout() > 0 && getReadTimeout() > 0);
            return responseCode;
        }
        @Override public String getHeaderField(String name) { return "Location".equals(name) ? location : null; }
        @Override public long getContentLengthLong() { return -1; } // Simulate a chunked body.
        @Override public InputStream getInputStream() { return new ByteArrayInputStream(bytes); }
        @Override public void disconnect() { closed = true; }
        @Override public void connect() {}
        @Override public boolean usingProxy() { return false; }
    }

    @Test public void followsGitHubRedirectsAndPinsApkToManifestVersion() throws Exception {
        List<Response> requests = new ArrayList<>();
        String cdn = "https://release-assets.githubusercontent.com/path?signature=opaque%2Fvalue";
        GitHubRelease release = GitHubRelease.latest(REPO, url -> {
            Response response;
            switch (requests.size()) {
                case 0:
                    assertEquals(RELEASES + "latest/download/android-update.json", url.toString());
                    response = new Response(url, 302, "/" + REPO + "/releases/download/v1.2.0/android-update.json", null);
                    break;
                case 1:
                    assertEquals(RELEASES + "download/v1.2.0/android-update.json", url.toString());
                    response = new Response(url, 307, cdn, null);
                    break;
                default:
                    assertEquals(cdn, url.toString());
                    response = new Response(url, 200, null, MANIFEST.getBytes(StandardCharsets.UTF_8));
            }
            requests.add(response);
            return response;
        });
        assertEquals("1.2.0", release.version);
        assertEquals(3, release.versionCode);
        assertEquals(3, release.size);
        assertEquals(SHA, release.sha256);
        File file = temp.newFile();
        release.download(REPO, file, url -> {
            assertEquals(RELEASES + "download/v1.2.0/eTAS-uploader.apk", url.toString());
            Response response = new Response(url, 200, null, APK);
            requests.add(response);
            return response;
        });
        assertEquals(4, requests.size());
        for (Response request : requests) assertTrue(request.closed);
        assertArrayEquals(APK, Files.readAllBytes(file.toPath()));
        assertTrue(release.matches(file));
        Files.write(file.toPath(), new byte[]{ 1, 2, 3 });
        assertFalse(release.matches(file));
        Files.write(file.toPath(), new byte[]{ 1 });
        assertFalse(release.matches(file));
        assertFalse(release.matches(new File(temp.getRoot(), "missing.apk")));
    }

    @Test public void rejectsInvalidMetadataAndCoercibleTypes() {
        for (String value : Arrays.asList("", "{}", MANIFEST + "{}", MANIFEST.replace("1.2.0", "../other"),
                MANIFEST.replace("1.2.0", "1.2.0?query"), MANIFEST.replace(SHA, SHA.toUpperCase()),
                MANIFEST.replace(SHA, "abcdef"), MANIFEST.replace("\"1.2.0\"", "true"))) {
            assertThrows(IOException.class, () -> GitHubRelease.parse(value));
        }
        for (String key : Arrays.asList("versionCode", "size")) {
            for (String number : Arrays.asList("-1", "0", "0.5", "3.0", "null", "\"3\"", "true", "2147483648")) {
                String json = MANIFEST.replace("\"" + key + "\":3", "\"" + key + "\":" + number);
                assertThrows(IOException.class, () -> GitHubRelease.parse(json));
            }
        }
        assertThrows(IOException.class, () -> GitHubRelease.parse(MANIFEST.replace("\"size\":3", "\"size\":268435457")));
    }

    @Test public void rejectsUntrustedRepositoryBeforeOpeningConnection() {
        for (String repository : Arrays.asList("", "owner/..", "owner/name/extra", "a/b?x", "a/b#x",
                "https://github.com/owner/name", "owner/%2f", "owner@host/repo", "owner\\repo")) {
            assertThrows(IOException.class, () -> GitHubRelease.latest(repository, url -> {
                throw new AssertionError("Should not connect");
            }));
        }
    }

    @Test public void validatesEveryRedirectBeforeFollowingIt() {
        for (String location : Arrays.asList(null, "", "http://github.com/path", "file:///tmp/a.apk",
                "https://github.com.example.org/a", "//example.org/redirect", "https://github.com@evil.example/path",
                "https://user@github.com/path", "https://github.com:8080/path", "https://github.com/a#fragment",
                "https://unrelated.githubusercontent.com/file", "https://github.com\\@example.org/file")) {
            List<Response> requests = new ArrayList<>();
            assertThrows(IOException.class, () -> GitHubRelease.latest(REPO, url -> {
                if (!requests.isEmpty()) fail("Followed an invalid redirect");
                Response response = new Response(url, 302, location, null);
                requests.add(response);
                return response;
            }));
            assertTrue(requests.get(0).closed);
        }
    }

    @Test public void boundsRedirectsAndChunkedManifestSize() {
        List<Response> requests = new ArrayList<>();
        assertThrows(IOException.class, () -> GitHubRelease.latest(REPO, url -> {
            if (requests.size() >= 6) fail("Too many redirects");
            Response response = new Response(url, 308, RELEASES + "loop", null);
            requests.add(response);
            return response;
        }));
        assertEquals(6, requests.size());
        byte[] body = (MANIFEST + " ".repeat(8192)).getBytes(StandardCharsets.UTF_8);
        assertThrows(IOException.class, () -> GitHubRelease.latest(REPO, url -> new Response(url, 200, null, body)));
        assertThrows(FileNotFoundException.class, () -> GitHubRelease.latest(REPO, url -> new Response(url, 404, null, null)));
    }

    @Test public void deletesTemporaryFileOnTruncationOverflowWrongHashOrNetworkFailure() throws Exception {
        GitHubRelease release = GitHubRelease.parse(MANIFEST);
        for (byte[] body : Arrays.asList(new byte[2], new byte[3], new byte[4])) {
            File file = temp.newFile();
            assertThrows(IOException.class, () -> release.download(REPO, file, url -> new Response(url, 200, null, body)));
            assertFalse(file.exists());
        }
        File file = temp.newFile();
        assertThrows(FileNotFoundException.class, () -> release.download(REPO, file, url -> new Response(url, 404, null, null)));
        assertFalse(file.exists());
        assertThrows(IOException.class, () -> release.download(REPO, file, url -> { throw new IOException("offline"); }));
        assertFalse(file.exists());
    }
}
