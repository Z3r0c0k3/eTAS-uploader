import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { Browser } from "@capacitor/browser";
import packageMetadata from "../package.json";

import {
  ApiError, acceptCurrentPrivacy, checkServer, createAccount, deleteDeviceData, getPrivacyConfig,
  getPrivacyStatus, listAccounts, login, logout, normalizeServerUrl, sendUploadErrorReport, updateAccount,
} from "./api";
import { adSlotConfig } from "./ads";
import { UpdatePanel, useAppUpdate } from "./AppUpdate";
import { clearBackups, openBackup } from "./backup";
import { candidatesFrom, candidatesFromNativeItr, takeSelectedFiles } from "./files";
import {
  isAndroid, ItrFolderPicker, releaseNativeCandidateSessions, selectNativeItrFolder, usesNativeItrFolderPicker,
} from "./native-itr-folder";
import { clearSettings, loadSettings, saveSettings, updatePreferences } from "./storage";
import type { Account, AppSettings, FileCandidate } from "./types";
import { HistoryScreen } from "./HistoryScreen";
import { NotificationControls, resetNotifications, useResultNotifications } from "./ResultNotifications";
import { UploadFailure, uploadRecords } from "./upload";
import { BackupExport, ErrorReportAction, UsbPrompt, type UsbChoice, type UsbQuestion } from "./UploadActions";

type Tab = "submit" | "history" | "settings";

export default function App() {
  const [settings, renderSettings] = useState<AppSettings | null>(null);
  const currentSettings = useRef<AppSettings | null>(null);
  const setSettings = useCallback((next: AppSettings | null) => {
    currentSettings.current = next;
    renderSettings(next);
  }, []);
  const [booting, setBooting] = useState(true);
  const [privacyCurrent, setPrivacyCurrent] = useState<boolean | null>(null);
  const [tab, setTab] = useState<Tab>("submit");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [lastUpload, setLastUpload] = useState<{ ids: string[]; transmit: boolean } | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  const [usbQuestion, setUsbQuestion] = useState<UsbQuestion | null>(null);
  const [storageHelp, setStorageHelp] = useState(false);
  const [failedUpload, setFailedUpload] = useState<UploadFailure | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  const activeImport = useRef<AbortController | null>(null);
  const pendingUsb = useRef(false);
  const justConnected = useRef(false);
  const [usbSignal, setUsbSignal] = useState(0);
  const update = useAppUpdate();
  const activeAccount = accounts.find(item => item.id === settings?.defaultAccountId) ?? accounts[0];
  const isItr = activeAccount?.deviceType === "ITR_100L";
  const isGnc = activeAccount?.deviceType === "GNC_2000";
  const nativeFolderPicker = usesNativeItrFolderPicker();

  const clearSession = useCallback(async (reason = "", revoke?: Promise<void>) => {
    setSettings(null);
    if (activeImport.current) {
      activeImport.current.abort();
      activeImport.current = null;
      busy.current = false;
    }
    pendingUsb.current = false;
    setBooting(true);
    setAccounts([]);
    setSelectedId(null);
    setLastUpload(null);
    setUsbQuestion(null);
    setStorageHelp(false);
    setFailedUpload(null);
    setPrivacyCurrent(null);
    setTab("submit");
    setNotice("");
    setProgress("");
    // Always remove local credentials, even when the network or one native store fails.
    const [local, usb, server, notifications, backups] = await Promise.allSettled([
      clearSettings(),
      isAndroid ? ItrFolderPicker.resetUsbFolders() : undefined,
      revoke,
      resetNotifications(),
      clearBackups(),
    ]);
    const messages = [reason];
    if (backups.status === "rejected") messages.push("운행기록 백업을 지우지 못했어요. 기기 설정에서 앱 데이터를 삭제해주세요.");
    if (local.status === "rejected" || usb.status === "rejected" || notifications.status === "rejected") {
      messages.push("휴대폰의 로그인 정보, USB 권한이나 알림을 모두 지우지 못했어요. 기기 설정에서 앱 데이터를 삭제해주세요.");
    }
    if (server.status === "rejected" && !(server.reason instanceof ApiError && server.reason.status === 401)) {
      messages.push("휴대폰에서 로그아웃했지만 서버 연결에 실패했어요. 다시 로그인하면 이전 세션이 종료됩니다.");
    }
    const message = messages.filter(Boolean).join("\n");
    setError(message);
    setBooting(false);
    return message;
  }, [setSettings]);

  const handleSessionError = useCallback(async (current: AppSettings, caught: unknown) => {
    if (currentSettings.current?.token !== current.token) return;
    if (caught instanceof UploadFailure) caught = caught.cause;
    if (caught instanceof ApiError) {
      if (caught.status === 401 || caught.code === "DEVICE_DISABLED" || caught.code === "INVALID_SERVER_URL") {
        await clearSession(caught.status === 401 ? "로그인이 만료됐어요. 다시 로그인해주세요." : messageOf(caught));
        return;
      }
      if (caught.code === "PRIVACY_CONSENT_REQUIRED") {
        activeImport.current?.abort();
        setPrivacyCurrent(false);
      }
    }
    setNotice("");
    setError(messageOf(caught));
  }, [clearSession]);

  const openHistory = useCallback((id: string | null) => {
    if (!currentSettings.current?.token) return;
    setSelectedId(id);
    setNotice("");
    setLastUpload(null);
    setError("");
    setTab("history");
  }, []);
  const notifications = useResultNotifications(!booting && privacyCurrent ? settings : null, openHistory, handleSessionError);
  useEffect(() => {
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  }, [tab, selectedId, progress !== ""]);

  const connect = useCallback(async (current: AppSettings, signedIn = false) => {
    setError("");
    setPrivacyCurrent(null);
    try {
      if (!signedIn) {
        const privacy = await getPrivacyStatus(current.serverUrl, current.token);
        if (currentSettings.current?.token !== current.token) return;
        if (!privacy.current) {
          setPrivacyCurrent(false);
          return;
        }
      }
      const next = await listAccounts(current.serverUrl, current.token);
      if (currentSettings.current?.token !== current.token) return;
      const defaultAccountId = next[0]?.id ?? "";
      if (current.defaultAccountId !== defaultAccountId) {
        const updated = { ...current, defaultAccountId };
        await updatePreferences(updated);
        if (currentSettings.current?.token !== current.token) return;
        setSettings(updated);
      }
      justConnected.current = next.length > 0;
      setAccounts(next);
      setPrivacyCurrent(true);
      if (signedIn && !defaultAccountId) {
        setTab("settings");
        setNotice("로그인했어요. 공단 계정을 연결하고 운행기록장치를 선택해주세요.");
      }
    } catch (caught) {
      await handleSessionError(current, caught);
    }
  }, [handleSessionError]);

  useEffect(() => {
    let stopped = false;
    void loadSettings().then(async saved => {
      if (stopped) return;
      setSettings(saved);
      if (saved) await connect(saved);
      if (!stopped) setBooting(false);
    }).catch(caught => {
      if (stopped) return;
      setError(messageOf(caught));
      setBooting(false);
    });
    return () => { stopped = true; };
  }, [connect]);

  const finishOperation = useCallback(() => {
    busy.current = false;
    if (pendingUsb.current) {
      pendingUsb.current = false;
      setUsbSignal(value => value + 1);
    }
  }, []);

  async function whileIdle(action: () => Promise<void>) {
    if (busy.current) throw new Error("운행기록 전송이 끝나면 업데이트를 다시 눌러주세요.");
    if (document.hidden) throw new Error("앱으로 돌아와 업데이트를 다시 눌러주세요.");
    busy.current = true;
    try {
      await action();
    } finally {
      finishOperation();
    }
  }

  const finishUsb = useCallback(async (
    current: AppSettings, records: FileCandidate[], receipt: string, signal: AbortSignal,
  ) => {
    const choice = current.autoCleanUsb && currentSettings.current?.autoCleanUsb ? "once" : await new Promise<UsbChoice>(resolve => {
      const cancel = () => resolve("keep");
      signal.addEventListener("abort", cancel, { once: true });
      setUsbQuestion({ receipt, count: records.length, choose: answer => {
        signal.removeEventListener("abort", cancel);
        resolve(answer);
      } });
    });
    setUsbQuestion(null);
    if (signal.aborted) return;
    if (choice === "keep") {
      setNotice(receipt + "\nUSB 원본은 그대로 두었습니다.");
      setStorageHelp(true);
      return;
    }
    setProgress("USB 운행기록을 확인하고 안전 제거하고 있어요");
    try {
      const result = await ItrFolderPicker.finishUsb({
        sessionId: records[0].native!.sessionId,
        fileIds: records.map(record => record.native!.fileId),
      });
      if (signal.aborted) return;
      setNotice(receipt + "\nUSB에서 운행기록 " + result.deletedCount + "개를 삭제했습니다."
        + (result.ejected ? " 안전 제거가 끝나 USB를 빼셔도 됩니다." : ""));
      setStorageHelp(!result.ejected);
      if (choice === "always") {
        const updated = { ...current, autoCleanUsb: true };
        try {
          await updatePreferences(updated);
          if (!signal.aborted) setSettings(updated);
        } catch {
          if (!signal.aborted) setError("자동 초기화 설정을 저장하지 못했습니다. 다음에 다시 물어볼게요.");
        }
      }
    } catch (caught) {
      // Cleanup failure must never offer to resubmit an accepted upload.
      if (signal.aborted) return;
      setNotice(receipt);
      setError(messageOf(caught));
      setStorageHelp(true);
    }
  }, []);

  // A cold-start USB intent stays on the native side until consent and the account are ready.
  // A second attach while importing is drained only after the current session has been released.
  const runImport = useCallback(async (source: "usb" | "folder" | "files" | File[], freshlyConnected = false) => {
    if (!settings || currentSettings.current?.token !== settings.token || !activeAccount || !privacyCurrent) return;
    if (busy.current) {
      if (source === "usb") pendingUsb.current = true;
      return;
    }
    busy.current = true;
    const controller = new AbortController();
    activeImport.current = controller;
    const { signal } = controller;
    let records: FileCandidate[] = [];
    let canClean = false;
    const accepted = new Set<string>();
    try {
      setLastUpload(null);
      setProgress(source === "usb" ? "USB 저장장치를 확인하고 있어요" : "운행기록을 읽고 있어요");
      if (source === "usb") {
        // A session can expire while the app stays open. Keep the attach pending until consent is current.
        if (!freshlyConnected) {
          const privacy = await getPrivacyStatus(settings.serverUrl, settings.token, signal);
          if (signal.aborted || currentSettings.current?.token !== settings.token) return;
          if (!privacy.current) {
            setPrivacyCurrent(false);
            return;
          }
        }
        const selection = await ItrFolderPicker.consumeUsb({
          // The server keeps the account ID when the user changes sign-in details.
          accountId: activeAccount.id + ":" + activeAccount.updatedAt, deviceType: activeAccount.deviceType,
        });
        if (!selection.attached || selection.cancelled) return;
        records = candidatesFromNativeItr(selection, activeAccount.deviceType);
        canClean = selection.usbCleanupAvailable === true;
      } else if (source === "folder" || source === "files") {
        const selection = source === "folder"
          ? await selectNativeItrFolder(activeAccount.deviceType)
          : await ItrFolderPicker.selectFiles({ deviceType: activeAccount.deviceType });
        if (selection.cancelled) return;
        records = candidatesFromNativeItr(selection, activeAccount.deviceType);
        canClean = source === "folder" && selection.usbCleanupAvailable === true;
      } else {
        records = candidatesFrom(source, activeAccount.deviceType);
      }
      // A picker or cached folder read may complete after another request has revoked this login.
      if (signal.aborted || currentSettings.current?.token !== settings.token) return;
      setTab("submit");
      setNotice("");
      setError("");
      setStorageHelp(false);
      setFailedUpload(null);
      await uploadRecords(settings, activeAccount, records, setProgress, receipt => {
        if (signal.aborted || currentSettings.current?.token !== settings.token) return;
        accepted.add(receipt.id);
        if (settings.transmitEnabled) notifications.watch(receipt.id);
      }, signal);
      if (signal.aborted || currentSettings.current?.token !== settings.token) return;
      const receipt = settings.transmitEnabled
        ? "운행기록이 업로드 되었어요."
        : "검사 요청을 접수했어요. 공단 전송은 꺼져 있어요.";
      if (isAndroid && canClean && accepted.size) {
        await finishUsb(settings, records, receipt, signal);
      } else {
        const folder = isAndroid && (source === "usb" || source === "folder");
        setNotice(receipt + (folder ? "\n쓰기 가능한 USB 폴더를 확인할 수 없어 원본을 유지했습니다." : ""));
        setStorageHelp(folder);
      }
    } catch (caught) {
      if (signal.aborted || currentSettings.current?.token !== settings.token) return;
      setTab("submit");
      setFailedUpload(caught instanceof UploadFailure ? caught : null);
      await handleSessionError(settings, caught);
    } finally {
      if (accepted.size && currentSettings.current?.token === settings.token) setLastUpload({ ids: [...accepted], transmit: settings.transmitEnabled });
      await releaseNativeCandidateSessions(records);
      if (activeImport.current === controller) {
        activeImport.current = null;
        finishOperation();
        setProgress("");
      }
    }
  }, [settings, activeAccount, privacyCurrent, finishOperation, finishUsb, handleSessionError, notifications.watch]);

  async function runBackupAction(message: string, action: (signal: AbortSignal) => Promise<void>) {
    if (!settings || !privacyCurrent || busy.current || currentSettings.current?.token !== settings.token) return;
    busy.current = true;
    const controller = new AbortController();
    activeImport.current = controller;
    setProgress(message);
    setError("");
    setNotice("");
    try {
      await action(controller.signal);
    } catch (caught) {
      if (!controller.signal.aborted) await handleSessionError(settings, caught);
    } finally {
      if (activeImport.current === controller) {
        activeImport.current = null;
        finishOperation();
        setProgress("");
      }
    }
  }

  function sendReport() {
    if (!settings || !failedUpload) return;
    void runBackupAction("개발자에게 운행기록 백업과 오류를 보내고 있어요", async signal => {
      const file = await openBackup(failedUpload.backup, signal);
      if (signal.aborted) return;
      await sendUploadErrorReport(settings.serverUrl, settings.token, failedUpload.info, file, signal);
      if (signal.aborted) return;
      setFailedUpload(null);
      setNotice("개발자에게 오류를 보냈습니다. 운행기록을 다시 제출하지는 않았습니다.");
    });
  }

  function exportBackup(backupId: string) {
    void runBackupAction("백업 ZIP 사본을 저장하고 있어요", async signal => {
      const { saved } = await ItrFolderPicker.exportBackup({ backupId });
      if (!signal.aborted && saved) setNotice("선택한 위치에 백업 ZIP 사본을 저장했습니다.");
    });
  }

  useEffect(() => {
    if (!isAndroid || booting || !settings || !privacyCurrent || !activeAccount) return;
    let disposed = false;
    const freshlyConnected = justConnected.current;
    justConnected.current = false;
    const listener = ItrFolderPicker.addListener("usbAttached", () => { if (!disposed) void runImport("usb"); });
    void listener.then(async () => {
      if (disposed) return;
      const { pending } = await ItrFolderPicker.pendingUsb();
      if (!disposed && pending) void runImport("usb", freshlyConnected);
    }).catch(caught => { if (!disposed) setError(messageOf(caught)); });
    return () => {
      disposed = true;
      void listener.then(handle => handle.remove()).catch(() => undefined);
    };
  }, [booting, settings, privacyCurrent, activeAccount, runImport, usbSignal]);

  async function handleLogin(next: AppSettings) {
    try {
      // A previous logout may have lost its credentials before clearing the device archive.
      await clearBackups();
      await resetNotifications().catch(() => undefined);
      await saveSettings(next);
    } catch {
      const reason = await clearSession("로그인 정보를 안전하게 저장하지 못했어요. 다시 시도해주세요.", logout(next.serverUrl, next.token));
      throw new Error(reason);
    }
    setSettings(next);
    setTab("submit");
    setBooting(true);
    await connect(next, true);
    setBooting(false);
  }

  async function updateSettings(patch: Partial<AppSettings>) {
    const current = currentSettings.current;
    if (!current || current.token !== settings?.token || busy.current) return;
    busy.current = true;
    const updated = { ...current, ...patch };
    if (patch.autoCleanUsb === false) setSettings(updated);
    try {
      await updatePreferences(updated);
      if (currentSettings.current?.token !== settings.token) return;
      setSettings(updated);
      setNotice("");
      setLastUpload(null);
      if (patch.transmitEnabled && !current.transmitEnabled) notifications.firstTransmit();
    } catch (caught) {
      if (patch.autoCleanUsb === false) {
        throw new Error("이번 실행에서는 자동 초기화를 껐지만 설정을 저장하지 못했어요. 다음에 앱을 열 때는 USB를 연결하기 전에 설정을 다시 확인해주세요.");
      }
      throw caught;
    } finally {
      finishOperation();
    }
  }

  async function resetDevice(erase = false) {
    if (!settings || busy.current || currentSettings.current?.token !== settings.token) return;
    const prompt = erase
      ? "기기 백업과 앱 계정, 서버에 저장한 공단 계정, 제출 이력과 원본을 모두 삭제할까요? 복구할 수 없으며 이미 공단에 보낸 자료는 남습니다."
      : "이 휴대폰에서 로그아웃할까요? 기기 백업을 삭제하고 USB 폴더 권한과 전송 설정을 초기화합니다. 서버의 공단 계정과 제출 이력은 유지됩니다.";
    if (!window.confirm(prompt)) return;
    busy.current = true;
    try {
      if (erase) {
        await deleteDeviceData(settings.serverUrl, settings.token);
        await clearSession();
      } else {
        await clearSession("", logout(settings.serverUrl, settings.token));
      }
    } catch (caught) {
      await handleSessionError(settings, caught);
    } finally {
      finishOperation();
    }
  }

  if (booting) return <div className="splash"><div className="spinner" /><p>앱을 준비하고 있어요</p></div>;
  const updatePanel = <UpdatePanel state={update} settings={tab === "settings"} whileIdle={whileIdle} />;
  if (!settings) return <LoginScreen onComplete={handleLogin} reason={error}>{updatePanel}</LoginScreen>;
  if (privacyCurrent === false) {
    return (
      <PrivacyRenewal
        settings={settings}
        onAccepted={() => connect(settings)}
        onError={caught => void handleSessionError(settings, caught)}
        onLogout={() => void resetDevice()}
        error={error}
      >{updatePanel}</PrivacyRenewal>
    );
  }

  const folderLabel = isItr ? "DATA 폴더 직접 선택해 보내기" : "USB 폴더 선택해 보내기";
  const fileLabel = isGnc ? "TXT 또는 D20 파일 직접 선택해 보내기" : "DTR 파일 직접 선택해 보내기";
  const modeLabel = settings.transmitEnabled ? "공단 전송" : "검사 전용";
  function selectFiles() {
    if (isAndroid) void runImport("files");
    else fileInput.current?.click();
  }
  function selectFolder() {
    if (nativeFolderPicker) void runImport("folder");
    else folderInput.current?.click();
  }
  function importSelection(input: HTMLInputElement) {
    const files = takeSelectedFiles(input);
    if (files.length) void runImport(files);
  }
  return (
    <div className="app-shell">
      <header className="topbar">
        <div>
          <p className="eyebrow">eTAS 간편 제출</p>
          <h1>{tab === "submit" ? "운행기록 보내기" : tab === "history" ? (selectedId ? "업로드 상세" : "업로드 내역") : "설정"}</h1>
        </div>
        <div className={`connection-dot ${error ? "warning" : ""}`} aria-label={error ? "확인 필요" : "연결됨"} />
      </header>
      <main>
        {!progress && notice && <Notice kind="success" onClose={() => setNotice("")}>{notice}</Notice>}
        {!progress && error && <Notice kind="danger" onClose={() => setError("")}>{error}</Notice>}
        {!progress && tab === "submit" && lastUpload && (notice || error) && (
          <div className="receipt-links">
            <p>{error
              ? "접수 내역 " + lastUpload.ids.length + "건이 있어요. 다시 보내기 전에 처리 상태를 확인해주세요."
              : "최종 " + (lastUpload.transmit ? "공단 전송" : "검사") + " 결과는 내역에서 확인하세요."}</p>
            <button className="text-button" onClick={() => openHistory(lastUpload.ids.length === 1 ? lastUpload.ids[0] : null)}>업로드 내역 보기 ›</button>
            {isAndroid && lastUpload.transmit && notifications.status !== "enabled" &&
              <NotificationControls notifications={notifications} />}
          </div>
        )}
        {!progress && updatePanel}
        {usbQuestion ? <UsbPrompt question={usbQuestion} /> : progress ? (
          <section className="screen" role="status">
            <EmptyState icon="↑" title={progress} description="완료 안내가 나올 때까지 앱을 열어 두고 USB를 빼지 마세요." />
          </section>
        ) : tab === "submit" ? (
          <section className="screen submit-screen">
            {storageHelp && <div className="storage-help">
              <p>USB를 사용했다면 빼기 전에 Android 알림이나 저장소 설정에서 ‘마운트 해제’를 눌러주세요.</p>
              <button className="secondary-button" onClick={() => void ItrFolderPicker.openStorageSettings()
                .catch(caught => setError(messageOf(caught)))}>저장소 설정 열기</button>
            </div>}
            {failedUpload && <ErrorReportAction failure={failedUpload} onSend={sendReport}
              onCancel={() => setFailedUpload(null)} />}
            {privacyCurrent === null ? (
              <EmptyState icon="!" title="서버 연결을 확인해주세요" description="연결되면 USB에서 운행기록을 불러옵니다.">
                <button className="primary-button" onClick={() => void connect(settings)}>다시 연결</button>
              </EmptyState>
            ) : !activeAccount ? (
              <EmptyState icon="⚙" title="공단 계정 연결이 필요해요" description="설정에서 공단 계정과 운행기록장치를 등록해주세요.">
                <button className="primary-button" onClick={() => setTab("settings")}>계정 연결하기</button>
              </EmptyState>
            ) : (
              <>
                <div className={`mode-note ${settings.transmitEnabled ? "transmit" : "validate"}`}>
                  <span>{activeAccount.alias} · {modeLabel}</span>
                  {settings.transmitEnabled ? "서버 접수 후 공단에 자동 제출합니다." : "공단에 제출하려면 설정에서 ‘공단 전송 사용’을 켜세요."}
                  {isAndroid && settings.autoCleanUsb && <strong className="warning-copy">USB 자동 초기화가 켜져 있어요. 서버 접수 후 USB에서 해당 원본을 삭제합니다.</strong>}
                </div>
                <EmptyState icon="↑"
                  title={isAndroid ? "운행기록 USB를 꽂아주세요" : (isItr ? "DATA 폴더를" : isGnc ? "GNC-2000 기록을" : "DTR 파일을") + " 선택해주세요"}
                  description={isGnc
                    ? "USB 폴더를 선택하면 ‘성공’과 ‘오류’ 등 하위 폴더의 공단 TXT까지 기기에서 압축해 보냅니다. D20은 따로 선택해주세요."
                    : isAndroid
                      ? `처음 연결할 때 USB의 ${isItr ? "DATA 폴더" : "DTR 파일이 있는 폴더"} 접근을 허용하세요. 이후 연결하면 자동으로 보냅니다.`
                      : "선택한 기록을 기기에 백업한 후 바로 보냅니다. 완료 안내가 나올 때까지 저장장치를 연결해 두세요."}
                >
                  <button className={isAndroid ? "secondary-button" : "primary-button"} onClick={isItr || isGnc ? selectFolder : selectFiles}>
                    {isItr || isGnc ? folderLabel : fileLabel}
                  </button>
                  {isGnc && <button className="text-button" onClick={selectFiles}>{fileLabel}</button>}
                  {isAndroid && !isItr && !isGnc && <button className="text-button" onClick={selectFolder}>{folderLabel}</button>}
                </EmptyState>
                {!isAndroid && !isItr && <input ref={fileInput} className="visually-hidden" type="file" multiple
                  accept={isGnc ? ".TXT,.txt,.D20,.d20,text/plain,application/octet-stream" : ".DTR,.dtr,application/octet-stream"}
                  onChange={event => importSelection(event.currentTarget)}
                />}
                {!nativeFolderPicker && (isItr || isGnc) && <input ref={folderInput} className="visually-hidden" type="file" multiple
                  {...{ webkitdirectory: "", directory: "" }}
                  onChange={event => importSelection(event.currentTarget)}
                />}
              </>
            )}
            <AdSlot onError={caught => setError(messageOf(caught))} />
          </section>
        ) : tab === "history" ? (
          <HistoryScreen
            settings={settings} selectedId={selectedId} onSelect={openHistory} onSessionError={handleSessionError}
            onSubmit={() => setTab("submit")} onSettings={() => setTab("settings")}
          />
        ) : (
          <SettingsScreen notifications={notifications}
            settings={settings} accounts={accounts} onSettings={updateSettings} onExport={exportBackup}
            onAccount={async account => {
              if (currentSettings.current?.defaultAccountId !== account.id) await updateSettings({ defaultAccountId: account.id });
              if (currentSettings.current?.token !== settings.token) return;
              setAccounts([account]);
              setFailedUpload(null);
              setStorageHelp(false);
              setLastUpload(null);
              setNotice("공단 계정을 저장했습니다.");
              setTab("submit");
            }}
            onError={caught => void handleSessionError(settings, caught)}
            onReset={() => void resetDevice()} onErase={() => void resetDevice(true)}
          />
        )}
      </main>
      {!progress && <nav className="bottom-nav" aria-label="주 메뉴">
        <NavButton active={tab === "submit"} icon="submit" label="제출" onClick={() => setTab("submit")} />
        <NavButton active={tab === "history"} icon="history" label="업로드 내역" onClick={() => openHistory(null)} />
        <NavButton active={tab === "settings"} icon="settings" label="설정" onClick={() => setTab("settings")} />
      </nav>}
    </div>
  );
}

function LoginScreen({ onComplete, reason, children }: {
  onComplete: (settings: AppSettings) => Promise<void>;
  reason: string;
  children: React.ReactNode;
}) {
  const [serverUrl, setServerUrl] = useState("https://etas.zerocoke.kr");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(reason);
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [locationAccepted, setLocationAccepted] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const id = form.elements.namedItem("username") as HTMLInputElement;
    const secret = form.elements.namedItem("password") as HTMLInputElement;
    const username = id.value.trim().toLowerCase();
    const password = secret.value;
    if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) {
      setError("아이디는 영문 또는 숫자로 시작하는 3~32자입니다. 점, 밑줄, 붙임표도 사용할 수 있어요.");
      id.focus();
      return;
    }
    if (!password.trim() || password.length < 10 || password.length > 128) {
      setError("관리자가 발급한 비밀번호를 입력해주세요. 비밀번호는 10~128자입니다.");
      secret.focus();
      return;
    }
    if (!privacyAccepted || !locationAccepted) {
      setError("개인정보처리방침을 확인하고 개인위치정보 처리에 동의해주세요.");
      return;
    }
    setBusy(true);
    setError("");
    setShowPassword(false);
    try {
      const normalized = normalizeServerUrl(serverUrl);
      const privacy = await getPrivacyConfig(normalized);
      if (!privacy.legalReady) throw new Error("서버의 개인정보 보호 설정이 완료되지 않았어요. 설정이 끝나면 다시 로그인해주세요.");
      const result = await login({
        serverUrl: normalized, username, password,
        privacyVersion: privacy.privacyVersion,
        locationTermsVersion: privacy.locationTermsVersion,
      });
      await onComplete({
        serverUrl: normalized,
        token: result.token,
        deviceName: result.device.name,
        defaultAccountId: "",
        transmitEnabled: false,
      });
    } catch (caught) {
      setError(messageOf(caught));
      if (caught instanceof ApiError && caught.code === "PRIVACY_CONSENT_REQUIRED") {
        setPrivacyAccepted(false);
        setLocationAccepted(false);
      }
    } finally {
      secret.value = "";
      setBusy(false);
    }
  }

  const open = (path: string) => void openPublicPage(serverUrl, path).catch(caught => setError(messageOf(caught)));
  return (
    <main className="setup-page login-page">
      <header className="login-brand">
        <img src="/logo.png" alt="" width="56" height="56" />
        <div><p className="eyebrow">eTAS 운행기록 제출</p><h1>로그인</h1></div>
      </header>
      <p className="setup-intro">관리자가 발급한 앱 아이디와 비밀번호를 입력해주세요. 공단 계정은 로그인 후 따로 연결합니다.</p>
      {children}
      <form className="form-card" autoComplete="off" onSubmit={submit}>
        <label>아이디
          <input name="username" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false}
            placeholder="앱 아이디" enterKeyHint="next" required disabled={busy} />
        </label>
        <div className="password-field">
          <label htmlFor="login-password">비밀번호</label>
          <div>
            <input id="login-password" name="password" type={showPassword ? "text" : "password"}
              autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
              placeholder="앱 비밀번호" enterKeyHint="go" required disabled={busy} />
            <button type="button" aria-controls="login-password" aria-label="비밀번호 표시" aria-pressed={showPassword}
              disabled={busy} onClick={() => setShowPassword(value => !value)}>{showPassword ? "숨기기" : "보기"}</button>
          </div>
        </div>
        <div className="login-consents">
          <label className="consent-row">
            <input type="checkbox" checked={privacyAccepted} onChange={event => setPrivacyAccepted(event.target.checked)} disabled={busy} required />
            <span><button type="button" onClick={() => open("/privacy?source=app")}>개인정보처리방침</button>을 확인했습니다. (필수)</span>
          </label>
          <label className="consent-row">
            <input type="checkbox" checked={locationAccepted} onChange={event => setLocationAccepted(event.target.checked)} disabled={busy} required />
            <span><button type="button" onClick={() => open("/location-terms?source=app")}>개인위치정보 처리</button>에 동의합니다. (필수)</span>
          </label>
        </div>
        {error && <Notice kind="danger">{error}</Notice>}
        <div>
          <button className="primary-button" type="submit" disabled={busy}>{busy ? "로그인 중…" : "로그인"}</button>
          <p className="login-duration">이 휴대폰에서 최대 150일간 로그인이 유지됩니다.</p>
        </div>
        <details className="login-server">
          <summary>서버 설정 <span>{serverUrl}</span></summary>
          <label>서버 주소
            <input type="url" value={serverUrl} disabled={busy} autoCapitalize="none" spellCheck={false}
              placeholder="https://etas.example.com" onChange={event => {
                setServerUrl(event.target.value);
                setPrivacyAccepted(false);
                setLocationAccepted(false);
              }} />
          </label>
          <p className="privacy-copy">관리자가 안내한 주소가 있을 때만 변경해주세요.</p>
        </details>
      </form>
    </main>
  );
}

function PrivacyRenewal({ settings, onAccepted, onError, onLogout, error, children }: {
  children: React.ReactNode;
  error: string;
  settings: AppSettings;
  onAccepted: () => Promise<void>;
  onError: (error: unknown) => void;
  onLogout: () => void;
}) {
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [locationAccepted, setLocationAccepted] = useState(false);
  const [busy, setBusy] = useState(false);

  async function accept() {
    if (!privacyAccepted || !locationAccepted) return;
    setBusy(true);
    try {
      const config = await getPrivacyConfig(settings.serverUrl);
      await acceptCurrentPrivacy(settings.serverUrl, settings.token, config);
      await onAccepted();
    } catch (caught) {
      onError(caught);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="setup-page consent-page">
      <div className="brand-mark"><img src="/logo.png" alt="운행기록 제출" /></div>
      <p className="eyebrow">중요한 변경 안내</p>
      <h1>개인정보 안내 확인</h1>
      {children}
      <p className="setup-intro">운행기록에는 차량·운전자 식별정보와 과거 위치가 포함될 수 있어 최신 내용을 확인해야 계속 제출할 수 있습니다.</p>
      {isAndroid && <p className="setup-intro">USB 폴더를 허용하면 다음 연결부터 그 폴더의 기록을 자동으로 보냅니다. 공단 전송 설정은 그대로 유지됩니다.</p>}
      {error && <Notice kind="danger">{error}</Notice>}
      <div className="form-card">
        <label className="consent-row"><input type="checkbox" checked={privacyAccepted} onChange={(event) => setPrivacyAccepted(event.target.checked)} /><span><button type="button" onClick={() => void openPublicPage(settings.serverUrl, "/privacy?source=app").catch(onError)}>개인정보처리방침</button>을 확인했습니다. (필수)</span></label>
        <label className="consent-row"><input type="checkbox" checked={locationAccepted} onChange={(event) => setLocationAccepted(event.target.checked)} /><span><button type="button" onClick={() => void openPublicPage(settings.serverUrl, "/location-terms?source=app").catch(onError)}>개인위치정보 처리 안내</button>를 확인하고 동의합니다. (필수)</span></label>
        <button className="primary-button" disabled={busy || !privacyAccepted || !locationAccepted} onClick={() => void accept()}>{busy ? "저장 중..." : "동의하고 계속"}</button>
        <button className="text-button" disabled={busy} onClick={onLogout}>로그아웃</button>
      </div>
    </main>
  );
}

function SettingsScreen({ settings, accounts, onSettings, onAccount, onError, onExport, onReset, onErase, notifications }: {
  notifications: ReturnType<typeof useResultNotifications>;
  settings: AppSettings;
  accounts: Account[];
  onSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onExport: (backupId: string) => void;
  onAccount: (account: Account) => Promise<void>;
  onError: (error: unknown) => void;
  onReset: () => void;
  onErase: () => void;
}) {
  const [checking, setChecking] = useState(false);
  const [health, setHealth] = useState<string>("");
  const [resetFolders, setResetFolders] = useState(false);

  async function verify() {
    setChecking(true);
    try {
      const result = await checkServer(settings.serverUrl);
      setHealth(result.agent?.ok ? "서버와 Windows가 모두 준비됐어요." : "서버는 연결됐지만 Windows는 확인이 필요해요.");
    } catch (caught) {
      setHealth(messageOf(caught));
    } finally {
      setChecking(false);
    }
  }

  return (
    <section className="screen settings-screen">
      <div className="setting-card">
        <h2>로그인 정보</h2>
        <dl><div><dt>아이디</dt><dd>{settings.deviceName}</dd></div><div><dt>서버</dt><dd>{settings.serverUrl}</dd></div></dl>
        <button className="secondary-button" onClick={() => void verify()} disabled={checking}>{checking ? "확인 중..." : "연결 상태 확인"}</button>
        {health && <p className="health-message">{health}</p>}
      </div>

      <div className="setting-card">
        <h2>공단 계정</h2>
        {accounts.map((account) => (
          <div className="account-option" key={account.id}>
            <span className="account-indicator" aria-hidden="true" />
            <span><strong>{account.alias}</strong><small>{account.etasUser}</small></span>
          </div>
        ))}
        <AccountForm
          settings={settings}
          currentAccount={accounts[0]}
          onAccount={onAccount}
          onError={onError}
        />
        <p className="privacy-copy">앱 아이디 하나에 공단 계정 하나를 연결할 수 있어요. 다음에 로그인하면 연결한 계정을 다시 불러옵니다.</p>
      </div>

      <div className="setting-card">
        <h2>제출 방식</h2>
        <label className="toggle-row">
          <span className="toggle-copy"><strong>공단 전송 사용</strong><small>끄면 변환과 검사까지만 진행합니다.</small></span>
          <input className="toggle-input" type="checkbox" role="switch" checked={settings.transmitEnabled} onChange={(event) => void onSettings({ transmitEnabled: event.target.checked }).catch(onError)} />
          <span className="toggle-control" aria-hidden="true" />
        </label>
        {settings.transmitEnabled && <p className="warning-copy">운행기록을 보내면 공단 전송까지 자동으로 진행됩니다.</p>}
        {isAndroid && <NotificationControls notifications={notifications} />}
      </div>

      <div className="setting-card">
        <h2>운행기록 백업{isAndroid && " 및 USB"}</h2>
        <p className="privacy-copy">전송 직전에 기기에 임시 백업합니다. 이전 달의 백업은 새 백업을 만들 때 삭제하고, 로그아웃하거나 로그인이 만료되면 모두 삭제합니다.</p>
        {isAndroid && <>
          <BackupExport onExport={onExport} onError={onError} />
          <label className="toggle-row usb-toggle">
            <span className="toggle-copy"><strong>항상 초기화 및 안전 제거하기</strong><small>검사 전용을 포함해 서버에 접수된 운행기록만 USB에서 삭제하고 안전 제거를 요청합니다. 끄면 매번 물어봅니다.</small></span>
            <input className="toggle-input" type="checkbox" role="switch" checked={settings.autoCleanUsb === true}
              onChange={event => void onSettings({ autoCleanUsb: event.target.checked }).catch(onError)} />
            <span className="toggle-control" aria-hidden="true" />
          </label>
          <button className="secondary-button" onClick={() => void ItrFolderPicker.resetUsbFolders()
            .then(() => setResetFolders(true)).catch(onError)}>저장한 폴더 권한 해제</button>
          <p className="privacy-copy" role="status">{resetFolders ? "다음 USB 연결 때 폴더를 다시 선택해주세요." : "허용한 USB 폴더의 운행기록을 연결할 때마다 자동으로 보냅니다."}</p>
        </>}
      </div>

      <div className="privacy-links">
        <button onClick={() => void openPublicPage(settings.serverUrl, "/privacy?source=app").catch(onError)}>개인정보처리방침 ↗</button>
        <button onClick={() => void openPublicPage(settings.serverUrl, "/location-terms?source=app").catch(onError)}>개인위치정보 안내 ↗</button>
      </div>
      <button className="secondary-button logout-button" onClick={onReset}>이 휴대폰에서 로그아웃</button>
      <button className="danger-button" onClick={onErase}>앱 계정과 내 정보 삭제</button>
      <p className="app-version">버전 {packageMetadata.version}</p>
    </section>
  );
}

function AccountForm({ settings, currentAccount, onAccount, onError }: {
  settings: AppSettings;
  currentAccount?: Account;
  onAccount: (account: Account) => Promise<void>;
  onError: (error: unknown) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    setBusy(true);
    const form = new FormData(formElement);
    try {
      const input = {
        alias: String(form.get("alias")),
        etasUser: String(form.get("etasUser")),
        etasPassword: String(form.get("etasPassword")),
        deviceType: String(form.get("deviceType")) as Account["deviceType"],
      };
      const account = currentAccount
        ? await updateAccount(settings.serverUrl, settings.token, currentAccount.id, input)
        : await createAccount(settings.serverUrl, settings.token, input);
      await onAccount(account);
      formElement.reset();
      setOpen(false);
    } catch (caught) {
      onError(caught);
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button className="secondary-button" onClick={() => setOpen(true)}>
        {currentAccount ? "공단 계정 변경" : "+ 공단 계정 추가"}
      </button>
    );
  }
  return (
    <form className="inline-form" onSubmit={(event) => void submit(event)}>
      {currentAccount && <p className="form-help">보안을 위해 변경할 공단 아이디와 비밀번호를 모두 다시 입력해주세요.</p>}
      <label>표시 이름<input name="alias" defaultValue={currentAccount?.alias ?? ""} placeholder="예: 내 트럭" required /></label>
      <label>공단 아이디<input name="etasUser" autoCapitalize="none" placeholder={currentAccount?.etasUser ?? ""} required /></label>
      <label>공단 비밀번호<input name="etasPassword" type="password" autoComplete="new-password" required /></label>
      <label>운행기록장치<select name="deviceType" defaultValue={currentAccount?.deviceType ?? "ECO_DTG_1000"}><option value="ECO_DTG_1000">ECO DTG-1000 (DTR)</option><option value="ITR_100L">ITR-100L (TXT)</option><option value="GNC_2000">GNC-2000 (공단 TXT, D20)</option></select></label>
      <div className="form-actions"><button type="button" className="text-button" onClick={() => setOpen(false)}>취소</button><button className="primary-button compact" disabled={busy}>{busy ? "저장 중..." : currentAccount ? "변경 저장" : "계정 저장"}</button></div>
      <p className="privacy-copy">비밀번호는 서버로 바로 전송되며 이 휴대폰에는 저장하지 않습니다.</p>
    </form>
  );
}

function AdSlot({ onError }: { onError: (error: unknown) => void }) {
  const ad = adSlotConfig();

  async function openAd() {
    if (!ad) return;
    try {
      await Browser.open({ url: ad.targetUrl });
    } catch (error) {
      onError(error);
    }
  }

  if (!ad) {
    return null;
  }

  return (
    <aside className="ad-slot" aria-label="광고">
      <span className="ad-label">광고</span>
      <button type="button" onClick={() => void openAd()} aria-label={`${ad.alt} 광고 열기`}>
        {ad.imageUrl ? <img src={ad.imageUrl} alt={ad.alt} /> : <span className="ad-copy">{ad.alt}</span>}
      </button>
    </aside>
  );
}

function EmptyState({ icon, title, description, children }: { icon: string; title: string; description: string; children?: React.ReactNode }) {
  return <div className="empty-state"><div className="empty-icon">{icon}</div><h2>{title}</h2><p>{description}</p>{children}</div>;
}

function Notice({ kind, children, onClose }: { kind: "success" | "danger"; children: React.ReactNode; onClose?: () => void }) {
  return <div className={`notice ${kind}`} role="status"><span>{kind === "success" ? "✓" : "!"}</span><p>{children}</p>{onClose && <button aria-label="메시지 닫기" onClick={onClose}>×</button>}</div>;
}

const navIcons = {
  submit: <path d="M12 15V3m-5 5 5-5 5 5M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5" />,
  history: <path d="M3 11a9 9 0 1 1 2 7m-2-7 4-1m-4 1V6m9 1v5l3 2" />,
  settings: <path d="M3 7h9m6 0h3M3 17h3m6 0h9M18 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM12 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z" />,
};

function NavButton({ active, icon, label, onClick }: { active: boolean; icon: keyof typeof navIcons; label: string; onClick: () => void }) {
  return (
    <button className={active ? "active" : ""} aria-current={active ? "page" : undefined} onClick={onClick}>
      <svg aria-hidden="true" viewBox="0 0 24 24" width="23" height="23" stroke="currentColor"
        strokeWidth={active ? 2.2 : 1.8} strokeLinecap="round" strokeLinejoin="round" fill="none">{navIcons[icon]}</svg>
      {label}
    </button>
  );
}

function messageOf(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case "INVALID_CREDENTIALS": return "아이디 또는 비밀번호가 맞지 않아요. 관리자에게 받은 정보를 확인해주세요.";
      case "LOGIN_RATE_LIMITED": return "로그인 시도가 너무 많아요. 잠시 후 다시 시도해주세요.";
      case "DEVICE_DISABLED": return "계정 사용이 중지됐어요. 관리자가 계정을 다시 활성화하면 로그인할 수 있어요.";
      case "PRIVACY_CONSENT_REQUIRED": return "최신 개인정보 안내를 확인하고 다시 동의해주세요.";
      case "LEGAL_PROFILE_REQUIRED": return "서버의 개인정보 보호 설정이 완료되지 않았어요. 설정이 끝나면 다시 로그인해주세요.";
    }
  }
  return error instanceof Error ? error.message : "알 수 없는 문제가 발생했습니다";
}

async function openPublicPage(serverUrl: string, pagePath: string): Promise<void> {
  const base = normalizeServerUrl(serverUrl);
  const url = new URL(pagePath, `${base}/`);
  if (url.origin !== new URL(base).origin) throw new Error("외부 페이지 주소가 올바르지 않습니다");
  await Browser.open({ url: url.toString() });
}
