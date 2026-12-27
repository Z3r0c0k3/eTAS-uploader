import { useCallback, useEffect, useRef, useState } from "react";
import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { ApiError, getPrivacyStatus, registerNotificationToken, revokeNotificationToken, validSubmissionId } from "./api";
import { isAndroid } from "./native-itr-folder";
import type { AppSettings } from "./types";

interface Plugin {
  configure(input: { serverUrl: string; requestPermission: boolean }): Promise<{ enabled: boolean; token?: string }>;
  watch(input: { ids: string[] }): Promise<void>;
  reset(): Promise<void>;
  consume(): Promise<{ submissionId?: string }>;
  addListener(event: "resultTapped" | "tokenChanged", listener: () => void): Promise<PluginListenerHandle>;
}

const native = registerPlugin<Plugin>("ResultNotifications");
const promptPreference = "etas.result-permission-asked.v1";
function shouldRequestPermission() {
  try { return !localStorage.getItem(promptPreference); }
  catch { return false; } // A manual button remains available without local storage.
}

type Status = "checking" | "disabled" | "enabled" | "delayed" | "error";

export async function resetNotifications() {
  if (isAndroid) await native.reset();
}

export function useResultNotifications(
  settings: AppSettings | null,
  open: (id: string) => void,
  sessionError: (settings: AppSettings, error: unknown) => void,
) {
  const [status, setStatus] = useState<Status>("checking");
  const current = useRef<AppSettings | null>(null);
  const request = useRef<AbortController | null>(null);
  const pending = useRef(new Set<string>());
  const asking = useRef(false);

  const watch = useCallback((id: string) => {
    const session = current.current;
    if (!session || !validSubmissionId(id)) return;
    // Start native tracking immediately. Neither permission nor FCM registration gates upload.
    void native.watch({ ids: [id] }).then(() => {
      if (session === current.current) pending.current.delete(id);
    }).catch(() => {
      if (session !== current.current) return;
      pending.current.add(id);
      setStatus("error");
    });
  }, []);

  const configure = useCallback(async (prompt = false, resumed = false) => {
    const session = current.current;
    if (!session || asking.current) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const signal = controller.signal;
    asking.current = prompt;
    if (prompt) {
      try { localStorage.setItem(promptPreference, "yes"); } catch { /* Manual retry remains available. */ }
      setStatus("checking");
    }
    let enabled = false;
    let timeout: number | undefined;
    try {
      const result = await native.configure({ serverUrl: session.serverUrl, requestPermission: prompt });
      if (signal.aborted) return;
      enabled = result.enabled;
      timeout = window.setTimeout(() => {
        if (!signal.aborted) {
          controller.abort();
          setStatus(enabled ? "delayed" : "error");
        }
      }, 15_000);
      if (!enabled) await revokeNotificationToken(session, signal);
      else if (result.token) await registerNotificationToken(session, result.token, signal);
      else if (resumed) {
        // Without an FCM token neither registration request checks the restored session.
        const privacy = await getPrivacyStatus(session.serverUrl, session.token, signal);
        if (!signal.aborted && !privacy.current) {
          throw new ApiError(428, "PRIVACY_CONSENT_REQUIRED", "변경된 개인정보 처리 안내를 확인해주세요.");
        }
      }
      if (signal.aborted) return;
      setStatus(enabled ? "enabled" : "disabled");
      if (enabled) for (const id of pending.current) watch(id);
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof ApiError && (error.status === 401 || error.code === "DEVICE_DISABLED"
          || error.code === "PRIVACY_CONSENT_REQUIRED")) {
        sessionError(session, error);
        return;
      }
      setStatus(enabled ? "delayed" : "error");
    } finally {
      window.clearTimeout(timeout);
      if (controller === request.current) asking.current = false;
    }
  }, [sessionError, watch]);

  useEffect(() => {
    if (!isAndroid || !settings) return;
    const session = settings;
    current.current = session;
    setStatus("checking");
    const consume = async () => {
      if (current.current !== session) return;
      try {
        const { submissionId } = await native.consume();
        if (current.current === session && validSubmissionId(submissionId)) open(submissionId);
      } catch {
        if (current.current === session) setStatus("error");
      }
    };
    const sync = () => { if (current.current === session) void configure(); };
    const onVisible = () => {
      if (!document.hidden && current.current === session) void configure(false, true);
    };
    document.addEventListener("visibilitychange", onVisible);
    const taps = native.addListener("resultTapped", () => void consume());
    const changes = native.addListener("tokenChanged", sync);
    void taps.then(consume, consume);
    void changes.catch(() => { if (current.current === session) setStatus("error"); });
    // Users upgrading with automatic transmission already enabled skip the settings toggle.
    void configure(session.transmitEnabled && shouldRequestPermission());
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      current.current = null;
      request.current?.abort();
      asking.current = false;
      pending.current.clear();
      for (const listener of [taps, changes]) void listener.then(handle => handle.remove()).catch(() => undefined);
    };
    // Account alias and mode changes do not replace the authenticated app session.
  }, [settings?.token, settings?.serverUrl, configure, open]);

  function firstTransmit() {
    if (!isAndroid || status === "enabled" || status === "delayed") return;
    if (shouldRequestPermission()) void configure(true);
  }
  return { status, watch, firstTransmit, retry: () => void configure(true) };
}

export function NotificationControls({ notifications }: {
  notifications: ReturnType<typeof useResultNotifications>;
}) {
  const { status, retry } = notifications;
  return (
    <div className="notification-settings">
      <strong>공단 전송 결과 알림</strong>
      <p className="privacy-copy" role="status">{{
        checking: "알림 설정을 확인하고 있어요.",
        enabled: "공단 전송 처리가 끝나면 알려드려요. 알림을 누르면 해당 기록이 열려요.",
        disabled: "알림이 꺼져 있어요. 허용 창이 열리지 않으면 Android 설정에서 앱 알림을 켜주세요.",
        delayed: "알림이 늦게 도착할 수 있어요. 업로드 내역에서 결과를 확인하세요.",
        error: "알림을 설정하지 못했어요. 업로드 내역에서 결과를 확인하세요.",
      }[status]}</p>
      {status !== "enabled" && status !== "checking" &&
        <button className="text-button" onClick={retry}>
          {status === "disabled" ? "결과 알림 허용" : "알림 설정 다시 시도"}
        </button>}
    </div>
  );
}
