package kr.zerocoke.etasuploader;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.lifecycle.Lifecycle;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "AppUpdate")
public final class AppUpdatePlugin extends Plugin {
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    // The web layer can select only the release fetched by this process, never a URL or local path.
    private GitHubRelease latest;

    @PluginMethod
    public void check(PluginCall call) {
        executor.execute(() -> {
            latest = null;
            try {
                GitHubRelease release = GitHubRelease.latest(BuildConfig.RELEASE_REPOSITORY);
                boolean available = release.versionCode > BuildConfig.VERSION_CODE;
                latest = available ? release : null;
                clearOtherDownloads(available ? apkFor(release) : null);
                call.resolve(new JSObject().put("available", available)
                    .put("version", release.version).put("versionCode", release.versionCode)
                    .put("size", release.size));
            } catch (FileNotFoundException missing) {
                call.reject("공개된 앱 업데이트 정보를 찾을 수 없습니다.", "RELEASE_NOT_FOUND");
            } catch (IOException | RuntimeException failed) {
                call.reject("GitHub에서 업데이트 정보를 읽지 못했어요. 잠시 후 다시 확인해주세요.", "UPDATE_CHECK_FAILED");
            }
        });
    }

    @PluginMethod
    public void download(PluginCall call) {
        executor.execute(() -> {
            GitHubRelease release = selected(call);
            if (release == null) return;
            File apk = apkFor(release);
            try {
                File directory = apk.getParentFile();
                if (directory == null || (!directory.isDirectory() && !directory.mkdirs())) {
                    throw new IOException("Update cache unavailable");
                }
                if (!apk.isFile() || !release.matches(apk)) {
                    release.download(BuildConfig.RELEASE_REPOSITORY, apk);
                }
                UpdateApk.verify(getContext(), apk, release);
                call.resolve(new JSObject().put("canInstall", canInstall()));
            } catch (SecurityException mismatch) {
                apk.delete();
                signerError(call);
            } catch (IOException | RuntimeException failed) {
                apk.delete();
                call.reject("업데이트 파일을 받거나 확인하지 못했어요. 다시 시도해주세요.", "UPDATE_DOWNLOAD_FAILED");
            }
        });
    }

    @PluginMethod
    public void requestPermission(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || canInstall()) {
                call.resolve();
                return;
            }
            try {
                Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getContext().getPackageName()));
                startActivityForResult(call, settings, "permissionReturned");
            } catch (RuntimeException failed) {
                call.reject("Android 설정에서 이 앱의 ‘출처를 알 수 없는 앱 설치’를 허용해주세요.", "SETTINGS_UNAVAILABLE");
            }
        });
    }

    @ActivityCallback
    private void permissionReturned(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (canInstall()) call.resolve();
        else call.reject("설치 권한이 없어 업데이트를 중단했어요.", "INSTALL_NOT_ALLOWED");
    }

    @PluginMethod
    public void install(PluginCall call) {
        executor.execute(() -> {
            GitHubRelease release = selected(call);
            if (release == null) return;
            if (!canInstall()) {
                call.reject("이 앱의 업데이트 설치를 허용해주세요.", "INSTALL_NOT_ALLOWED");
                return;
            }
            File apk = apkFor(release);
            try {
                // Re-check after returning from settings. No other download can replace this file.
                UpdateApk.verify(getContext(), apk, release);
                Intent intent = UpdateApk.installer(getContext(), apk);
                getActivity().runOnUiThread(() -> {
                    try {
                        if (!getActivity().getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED)) {
                            call.reject("앱으로 돌아와 업데이트를 다시 눌러주세요.", "APP_NOT_ACTIVE");
                            return;
                        }
                        startActivityForResult(call, intent, "installerReturned");
                    } catch (RuntimeException failed) {
                        call.reject("Android 설치 화면을 열 수 없습니다.", "INSTALLER_UNAVAILABLE");
                    }
                });
            } catch (SecurityException mismatch) {
                signerError(call);
            } catch (IOException | RuntimeException failed) {
                call.reject("설치 파일을 다시 확인할 수 없습니다. 업데이트를 다시 시도해주세요.", "INVALID_APK");
            }
        });
    }

    @ActivityCallback
    private void installerReturned(PluginCall call, ActivityResult result) {
        // A successful replacement normally restarts the process. A return alone doesn't mean success.
        if (call != null) call.resolve();
    }

    private GitHubRelease selected(PluginCall call) {
        if (latest == null || latest.versionCode != call.getInt("versionCode", -1)) {
            call.reject("새 버전을 다시 확인해주세요.", "STALE_RELEASE");
            return null;
        }
        return latest;
    }

    private boolean canInstall() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O
            || getContext().getPackageManager().canRequestPackageInstalls();
    }

    private void signerError(PluginCall call) {
        call.reject("설치된 앱과 배포본의 서명이 달라 업데이트할 수 없습니다. 관리자에게 문의해주세요.", "SIGNER_MISMATCH");
    }

    private File directory() {
        return new File(getContext().getCacheDir(), "updates");
    }

    private File apkFor(GitHubRelease release) {
        return new File(directory(), release.sha256 + ".apk");
    }

    private void clearOtherDownloads(File keep) {
        File[] files = directory().listFiles();
        if (files == null) return;
        for (File file : files) {
            if (!file.equals(keep) && file.getName().matches("[a-f0-9]{64}\\.apk")) file.delete();
        }
    }

    @Override
    protected void handleOnDestroy() {
        executor.shutdownNow();
    }
}
