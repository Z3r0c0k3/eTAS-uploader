import { Capacitor, registerPlugin } from "@capacitor/core";
import { useCallback, useEffect, useRef, useState } from "react";
import metadata from "../package.json";

interface Release {
  available: boolean;
  version: string;
  versionCode: number;
  size: number;
}

export const AppUpdate = registerPlugin<{
  check(): Promise<Release>;
  download(input: { versionCode: number }): Promise<{ canInstall: boolean }>;
  requestPermission(): Promise<void>;
  install(input: { versionCode: number }): Promise<void>;
}>("AppUpdate");

const CHECK_INTERVAL = 6 * 60 * 60 * 1000;

function message(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "업데이트를 진행하지 못했어요. 다시 시도해주세요.";
}

export function useAppUpdate() {
  const android = Capacitor.getPlatform() === "android";
  const [release, setRelease] = useState<Release>();
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [dismissed, setDismissed] = useState<number>();
  const running = useRef(false);
  const lastCheck = useRef(0);

  const check = useCallback(async (manual: boolean) => {
    if (!android || running.current || (!manual && Date.now() - lastCheck.current < CHECK_INTERVAL)) return;
    running.current = true;
    lastCheck.current = Date.now();
    setStatus("새 버전을 확인하고 있어요");
    setError("");
    if (manual) setDismissed(undefined);
    try {
      const info = await AppUpdate.check();
      setRelease(info);
    } catch (caught) {
      // A missing or private release must never block setup or an automatic USB upload.
      setRelease(undefined);
      if (manual) setError(message(caught));
    } finally {
      setStatus("");
      running.current = false;
    }
  }, [android]);

  useEffect(() => {
    if (!android) return;
    const foreground = () => { if (!document.hidden) void check(false); };
    foreground();
    document.addEventListener("visibilitychange", foreground);
    return () => document.removeEventListener("visibilitychange", foreground);
  }, [android, check]);

  // Downloads may run in parallel with an upload. Only open Android system screens while idle.
  async function update(whileIdle: (action: () => Promise<void>) => Promise<void>) {
    if (!release?.available || running.current) return;
    running.current = true;
    setError("");
    setStatus("업데이트 파일을 받고 확인하는 중이에요");
    const input = { versionCode: release.versionCode };
    try {
      const { canInstall } = await AppUpdate.download(input);
      await whileIdle(async () => {
        if (!canInstall) {
          setStatus("이 앱의 설치 권한을 허용해주세요");
          await AppUpdate.requestPermission();
        }
        setStatus("Android에서 업데이트를 승인해주세요");
        await AppUpdate.install(input);
      });
    } catch (caught) {
      setError(message(caught));
    } finally {
      running.current = false;
      setStatus("");
    }
  }

  return { android, release, status, error, dismissed, setDismissed, check, update };
}

export function UpdatePanel({ state, settings, whileIdle }: {
  state: ReturnType<typeof useAppUpdate>;
  settings: boolean;
  whileIdle: (action: () => Promise<void>) => Promise<void>;
}) {
  const { android, release, status, error, dismissed, setDismissed, check, update } = state;
  const available = release?.available;
  if (!android || (!settings && (!available || dismissed === release.versionCode))) return null;
  return (
    <aside className="update-panel" aria-label="앱 업데이트">
      <div className="update-heading">
        <strong>{available ? "새 버전 " + release.version + "을 설치할 수 있어요" : "앱 업데이트"}</strong>
        {!settings && available && !status && (
          <button type="button" className="text-button" onClick={() => setDismissed(release.versionCode)}>나중에</button>
        )}
      </div>
      <p role="status" className={error ? "warning-copy" : "privacy-copy"}>
        {error || status || (available
          ? (release.size / 1024 ** 2).toFixed(1) + " MB · 처음에는 이 앱의 설치 권한을 허용해주세요."
          : "현재 버전 " + metadata.version + (release ? " · 최신 버전입니다." : ""))}
      </p>
      {!status && <div className="update-actions">
        {available && <button type="button" className="primary-button compact" onClick={() => void update(whileIdle)}>업데이트</button>}
        {(settings || error) && <button type="button" className="text-button" onClick={() => void check(true)}>
          {available ? "다시 확인" : "업데이트 확인"}
        </button>}
      </div>}
    </aside>
  );
}
