package kr.zerocoke.etasuploader;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;
import java.io.File;
import java.io.IOException;
import java.util.Arrays;
import java.util.HashSet;

final class UpdateApk {
    private UpdateApk() {}

    @SuppressWarnings("deprecation")
    static void verify(Context context, File apk, GitHubRelease release) throws IOException {
        if (!release.matches(apk)) throw new IOException("APK checksum mismatch");
        PackageManager pm = context.getPackageManager();
        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
            ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo candidate = pm.getPackageArchiveInfo(apk.getAbsolutePath(), flags);
        try {
            PackageInfo installed = pm.getPackageInfo(context.getPackageName(), flags);
            verifyPackage(installed, candidate, release);
        } catch (PackageManager.NameNotFoundException error) {
            throw new IOException(error);
        }
    }

    static void verifyPackage(PackageInfo installed, PackageInfo candidate, GitHubRelease release) throws IOException {
        if (candidate == null || !installed.packageName.equals(candidate.packageName)
            || !release.version.equals(candidate.versionName)
            || release.versionCode != PackageInfoCompat.getLongVersionCode(candidate)
            || release.versionCode <= PackageInfoCompat.getLongVersionCode(installed)) {
            throw new IOException("Unexpected APK package or version");
        }
        Signature[] existing = signers(installed);
        Signature[] incoming = signers(candidate);
        if (existing == null || incoming == null || existing.length == 0 || existing.length != incoming.length
            || !new HashSet<>(Arrays.asList(existing)).equals(new HashSet<>(Arrays.asList(incoming)))) {
            throw new SecurityException("APK signer mismatch");
        }
    }

    @SuppressWarnings("deprecation")
    private static Signature[] signers(PackageInfo info) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return info.signingInfo == null ? null : info.signingInfo.getApkContentsSigners();
        }
        return info.signatures;
    }

    static Intent installer(Context context, File apk) {
        Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", apk);
        return new Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
    }
}
