package kr.zerocoke.etasuploader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.security.MessageDigest;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

@SuppressWarnings("deprecation")
@RunWith(AndroidJUnit4.class)
public class UpdateApkTest {
    private final Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();

    @Test public void packageManagerChecksActualApkAndInstalledSigners() throws Exception {
        int flags = Build.VERSION.SDK_INT >= 28
            ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageManager manager = context.getPackageManager();
        PackageInfo installed = manager.getPackageInfo(context.getPackageName(), flags);
        File apk = new File(context.getApplicationInfo().sourceDir);
        PackageInfo archive = manager.getPackageArchiveInfo(apk.getAbsolutePath(), flags);
        assertNotNull(archive);
        assertEquals("kr.zerocoke.etasuploader", installed.packageName);
        MessageDigest hash = MessageDigest.getInstance("SHA-256");
        try (FileInputStream stream = new FileInputStream(apk)) {
            byte[] buffer = new byte[8192];
            int n;
            while ((n = stream.read(buffer)) != -1) hash.update(buffer, 0, n);
        }
        GitHubRelease release = GitHubRelease.parse(new JSONObject()
            .put("version", BuildConfig.VERSION_NAME)
            .put("versionCode", BuildConfig.VERSION_CODE)
            .put("sha256", RecordZip.hex(hash)).put("size", apk.length()).toString());
        assertTrue(release.matches(apk));
        // A copy of the current installation cannot be installed as an update.
        assertThrows(IOException.class, () -> UpdateApk.verify(context, apk, release));
        if (Build.VERSION.SDK_INT >= 28) installed.setLongVersionCode(BuildConfig.VERSION_CODE - 1);
        else installed.versionCode = BuildConfig.VERSION_CODE - 1;
        UpdateApk.verifyPackage(installed, archive, release);
        archive.packageName = "other.package";
        assertThrows(IOException.class, () -> UpdateApk.verifyPackage(installed, archive, release));
        archive.packageName = installed.packageName;
        if (Build.VERSION.SDK_INT >= 28) archive.signingInfo = null;
        else archive.signatures = null;
        assertThrows(SecurityException.class, () -> UpdateApk.verifyPackage(installed, archive, release));
    }

    @Test public void installerGetsReadOnlyContentGrantOnlyForUpdates() throws Exception {
        File dir = new File(context.getCacheDir(), "updates");
        assertTrue(dir.isDirectory() || dir.mkdirs());
        File apk = File.createTempFile("test", ".apk", dir);
        try {
            try (FileOutputStream bytes = new FileOutputStream(apk)) { bytes.write(42); }
            Intent intent = UpdateApk.installer(context, apk);
            assertEquals(Intent.ACTION_VIEW, intent.getAction());
            assertEquals("content", intent.getScheme());
            assertEquals("application/vnd.android.package-archive", intent.getType());
            assertEquals(Intent.FLAG_GRANT_READ_URI_PERMISSION, intent.getFlags());
            try (java.io.InputStream stream = context.getContentResolver().openInputStream(intent.getData())) {
                assertEquals(42, stream.read());
            }
            File outside = new File(context.getCacheDir(), "itr-folder-sessions/drive.dtr");
            assertThrows(IllegalArgumentException.class, () -> UpdateApk.installer(context, outside));
        } finally {
            apk.delete();
        }
    }
}
