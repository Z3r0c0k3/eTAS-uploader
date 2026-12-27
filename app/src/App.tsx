import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { Browser } from "@capacitor/browser";
import packageMetadata from "../package.json";

import {
  ApiError, acceptCurrentPrivacy, checkServer, createAccount, deleteDeviceData, getPrivacyConfig,
  getPrivacyStatus, listAccounts, normalizeServerUrl, registerDevice, updateAccount,
} from "./api";
import { adSlotConfig } from "./ads";
import { UpdatePanel, useAppUpdate } from "./AppUpdate";
import { candidatesFrom, candidatesFromNativeItr, takeSelectedFiles } from "./files";
import {
  isAndroid, ItrFolderPicker, releaseNativeCandidateSessions, selectNativeItrFolder, usesNativeItrFolderPicker,
} from "./native-itr-folder";
import { clearSettings, loadSettings, saveSettings } from "./storage";
import type { Account, AppSettings, FileCandidate } from "./types";
import { uploadRecords } from "./upload";
import { isVehicleNumber, sanitizeVehicleNumber } from "./vehicle";

type Tab = "submit" | "settings";

export default function App() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [booting, setBooting] = useState(true);
  const [privacyCurrent, setPrivacyCurrent] = useState<boolean | null>(null);
  const [tab, setTab] = useState<Tab>("submit");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  const pendingUsb = useRef(false);
  const [usbSignal, setUsbSignal] = useState(0);
  const update = useAppUpdate();
  const activeAccount = accounts.find(item => item.id === settings?.defaultAccountId) ?? accounts[0];
  const isItr = activeAccount?.deviceType === "ITR_100L";
  const isGnc = activeAccount?.deviceType === "GNC_2000";
  const nativeItrPicker = isItr && usesNativeItrFolderPicker();

  const refreshData = useCallback(async (current: AppSettings) => {
    const next = await listAccounts(current.serverUrl, current.token);
    setAccounts(next);
    if (!current.defaultAccountId && next[0]) {
      const updated = { ...current, defaultAccountId: next[0].id };
      await saveSettings(updated);
      setSettings(updated);
    }
  }, []);

  const connect = useCallback(async (current: AppSettings) => {
    setError("");
    try {
      const privacy = await getPrivacyStatus(current.serverUrl, current.token);
      setPrivacyCurrent(privacy.current);
      if (privacy.current) await refreshData(current);
    } catch (caught) {
      setPrivacyCurrent(null);
      setError(messageOf(caught));
    }
  }, [refreshData]);

  useEffect(() => {
    let stopped = false;
    void loadSettings().then(async saved => {
      if (stopped) return;
      setSettings(saved);
      if (saved) await connect(saved);
      setBooting(false);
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

  // A cold-start USB intent stays on the native side until consent and the account are ready.
  // A second attach while importing is drained only after the current session has been released.
  const runImport = useCallback(async (source: "usb" | "folder" | File[]) => {
    if (!settings || !activeAccount || !privacyCurrent) return;
    if (busy.current) {
      if (source === "usb") pendingUsb.current = true;
      return;
    }
    busy.current = true;
    let records: FileCandidate[] = [];
    try {
      setProgress(source === "usb" ? "USB 저장장치를 확인하고 있어요" : "운행기록을 읽고 있어요");
      if (source === "usb") {
        const selection = await ItrFolderPicker.consumeUsb({
          // The server keeps the account ID when the user changes sign-in details.
          accountId: activeAccount.id + ":" + activeAccount.updatedAt, deviceType: activeAccount.deviceType,
        });
        if (!selection.attached || selection.cancelled) return;
        records = candidatesFromNativeItr(selection, activeAccount.deviceType);
      } else if (source === "folder") {
        const selection = await selectNativeItrFolder();
        if (selection.cancelled) return;
        records = candidatesFromNativeItr(selection);
      } else {
        records = candidatesFrom(source, activeAccount.deviceType);
      }
      setTab("submit");
      setNotice("");
      setError("");
      await uploadRecords(settings, activeAccount, records, setProgress);
      setNotice(settings.transmitEnabled
        ? "서버에 접수됐어요. 이제 USB를 빼셔도 됩니다."
        : "검사 요청을 접수했어요. USB를 빼셔도 됩니다. 공단 전송은 꺼져 있어요.");
    } catch (caught) {
      setNotice("");
      setTab("submit");
      setError(messageOf(caught));
    } finally {
      await releaseNativeCandidateSessions(records);
      finishOperation();
      setProgress("");
    }
  }, [settings, activeAccount, privacyCurrent, finishOperation]);

  useEffect(() => {
    if (!isAndroid || booting || !settings || !privacyCurrent || !activeAccount) return;
    let disposed = false;
    const consume = () => { if (!disposed) void runImport("usb"); };
    const listener = ItrFolderPicker.addListener("usbAttached", consume);
    void listener.then(async () => {
      if (!disposed && (await ItrFolderPicker.pendingUsb()).pending) consume();
    }).catch(caught => { if (!disposed) setError(messageOf(caught)); });
    return () => {
      disposed = true;
      void listener.then(handle => handle.remove()).catch(() => undefined);
    };
  }, [booting, settings, privacyCurrent, activeAccount, runImport, usbSignal]);

  async function handleRegistered(next: AppSettings) {
    await saveSettings(next);
    setSettings(next);
    setPrivacyCurrent(true);
    setError("");
    setNotice("기기 등록이 끝났어요. 공단 계정을 한 번만 연결해주세요.");
    setTab("settings");
    await refreshData(next);
  }

  async function updateSettings(patch: Partial<AppSettings>) {
    if (!settings) return;
    const updated = { ...settings, ...patch };
    await saveSettings(updated);
    setSettings(updated);
  }

  async function resetDevice(erase = false) {
    if (!settings || busy.current) return;
    const prompt = erase
      ? "서버의 계정, 이력과 원본을 삭제할까요? 공단으로 전송된 자료는 남습니다. 제품 키 재발급이 필요합니다."
      : "이 휴대폰에서 로그아웃할까요? 서버의 계정과 제출 이력은 그대로 남습니다.";
    if (!window.confirm(prompt)) return;
    try {
      if (erase) await deleteDeviceData(settings.serverUrl, settings.token);
      if (isAndroid) await ItrFolderPicker.resetUsbFolders();
      await clearSettings();
      setSettings(null);
      setAccounts([]);
      setTab("submit");
      setPrivacyCurrent(null);
      setNotice("");
      setError("");
    } catch (caught) {
      setError(messageOf(caught));
    }
  }

  if (booting) return <div className="splash"><div className="spinner" /><p>앱을 준비하고 있어요</p></div>;
  const updatePanel = <UpdatePanel state={update} settings={tab === "settings"} whileIdle={whileIdle} />;
  if (!settings) return <DeviceSetup onComplete={handleRegistered}>{updatePanel}</DeviceSetup>;
  if (privacyCurrent === false) {
    return (
      <PrivacyRenewal
        settings={settings}
        onAccepted={() => connect(settings)}
        onError={caught => setError(messageOf(caught))}
        error={error}
      >{updatePanel}</PrivacyRenewal>
    );
  }

  const inputLabel = isItr ? "DATA 폴더" : isGnc ? "D20 파일" : "DTR 파일";
  const modeLabel = settings.transmitEnabled ? "공단 전송" : "검사 전용";
  return (
    <div className="app-shell">
      <header className="topbar">
        <div>
          <p className="eyebrow">eTAS 간편 제출</p>
          <h1>{tab === "submit" ? "운행기록 보내기" : "설정"}</h1>
        </div>
        <div className={`connection-dot ${error ? "warning" : ""}`} aria-label={error ? "확인 필요" : "연결됨"} />
      </header>
      <main>
        {!progress && notice && <Notice kind="success" onClose={() => setNotice("")}>{notice}</Notice>}
        {!progress && error && <Notice kind="danger" onClose={() => setError("")}>{error}</Notice>}
        {!progress && updatePanel}
        {progress ? (
          <section className="screen" role="status">
            <EmptyState icon="↑" title={progress} description="완료 안내가 나올 때까지 앱을 열어 두고 USB를 빼지 마세요." />
          </section>
        ) : tab === "submit" ? (
          <section className="screen submit-screen">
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
                </div>
                <EmptyState icon="↑"
                  title={isAndroid ? "운행기록 USB를 꽂아주세요" : (isItr ? "DATA 폴더를" : inputLabel + "을") + " 선택해주세요"}
                  description={isAndroid
                    ? `처음 연결할 때 USB의 ${isItr ? "DATA 폴더" : inputLabel + "이 있는 폴더"} 접근을 허용하세요. 이후 연결하면 자동으로 보냅니다.`
                    : "선택하면 바로 보냅니다. 완료 안내가 나올 때까지 저장장치를 연결해 두세요."}
                >
                  <button className={isAndroid ? "secondary-button" : "primary-button"} onClick={() => {
                    if (nativeItrPicker) void runImport("folder");
                    else fileInput.current?.click();
                  }}>{inputLabel} 직접 선택해 보내기</button>
                </EmptyState>
                <input ref={fileInput} className="visually-hidden" type="file" multiple
                  {...(isItr && !nativeItrPicker ? { webkitdirectory: "", directory: "" } : {})}
                  accept={isItr ? ".TXT,.txt,text/plain" : isGnc ? ".D20,.d20,application/octet-stream" : ".DTR,.dtr,application/octet-stream"}
                  onChange={event => {
                    const files = takeSelectedFiles(event.currentTarget);
                    if (files.length) void runImport(files);
                  }}
                />
              </>
            )}
            <AdSlot onError={caught => setError(messageOf(caught))} />
          </section>
        ) : (
          <SettingsScreen
            settings={settings} accounts={accounts} onSettings={updateSettings}
            onAccount={async account => {
              await updateSettings({ defaultAccountId: account.id });
              setAccounts([account]);
              setNotice("공단 계정을 저장했습니다.");
              setTab("submit");
            }}
            onError={caught => setError(messageOf(caught))}
            onReset={() => void resetDevice()} onErase={() => void resetDevice(true)}
          />
        )}
      </main>
      {!progress && <nav className="bottom-nav" aria-label="주 메뉴">
        <NavButton active={tab === "submit"} icon="↑" label="제출" onClick={() => setTab("submit")} />
        <NavButton active={tab === "settings"} icon="⚙" label="설정" onClick={() => setTab("settings")} />
        <NavButton active={false} icon="?" label="문의"
          onClick={() => void openPublicPage(settings.serverUrl, "/contact?source=app").catch(caught => setError(messageOf(caught)))}
        />
      </nav>}
    </div>
  );
}

function DeviceSetup({ onComplete, children }: { onComplete: (settings: AppSettings) => Promise<void>; children: React.ReactNode }) {
  const [serverUrl, setServerUrl] = useState("https://etas.zerocoke.kr");
  const [deviceName, setDeviceName] = useState("");
  const [productKey, setProductKey] = useState("");
  const [transmitEnabled, setTransmitEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [locationAccepted, setLocationAccepted] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (!isVehicleNumber(deviceName)) throw new Error("차량번호 뒤 4자리를 입력해주세요.");
      if (!privacyAccepted || !locationAccepted) {
        throw new Error("개인정보처리방침을 확인하고 개인위치정보 처리에 동의해주세요.");
      }
      const normalized = normalizeServerUrl(serverUrl);
      await checkServer(normalized);
      const privacy = await getPrivacyConfig(normalized);
      if (!privacy.legalReady) throw new Error("운영자 개인정보 보호 설정이 완료되지 않았습니다.");
      const registered = await registerDevice({
        serverUrl: normalized,
        productKey: productKey.trim(),
        vehicleNumber: deviceName.trim(),
        privacyVersion: privacy.privacyVersion,
        locationTermsVersion: privacy.locationTermsVersion,
      });
      await onComplete({
        serverUrl: normalized,
        token: registered.token,
        deviceName: deviceName.trim(),
        defaultAccountId: "",
        transmitEnabled,
      });
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="setup-page">
      <div className="brand-mark"><img src="/logo.png" alt="운행기록 제출" /></div>
      <p className="eyebrow">처음 한 번만 설정해요</p>
      <h1>운행기록 제출</h1>
      {children}
      <p className="setup-intro">차량별 제품 키와 차량번호 뒤 4자리를 입력해주세요.</p>
      {error && <Notice kind="danger">{error}</Notice>}
      <form className="form-card" onSubmit={(event) => void submit(event)}>
        <label>서버 주소<input type="url" value={serverUrl} onChange={(event) => setServerUrl(event.target.value)} placeholder="https://etas.example.com" required /></label>
        <label>차량번호<input inputMode="numeric" pattern="[0-9]{4}" minLength={4} maxLength={4} value={deviceName} onChange={(event) => setDeviceName(sanitizeVehicleNumber(event.target.value))} placeholder="뒤 4자리 (예: 1234)" autoComplete="off" required /></label>
        <label>제품 키<input type="password" value={productKey} onChange={(event) => setProductKey(event.target.value)} autoCapitalize="none" autoComplete="off" placeholder="ETAS-..." required /></label>
        <label className="consent-row"><input type="checkbox" checked={privacyAccepted} onChange={(event) => setPrivacyAccepted(event.target.checked)} required /><span><button type="button" onClick={() => void openPublicPage(serverUrl, "/privacy?source=app").catch((caught) => setError(messageOf(caught)))}>개인정보처리방침</button>을 확인했습니다. (필수)</span></label>
        <label className="consent-row"><input type="checkbox" checked={locationAccepted} onChange={(event) => setLocationAccepted(event.target.checked)} required /><span><button type="button" onClick={() => void openPublicPage(serverUrl, "/location-terms?source=app").catch((caught) => setError(messageOf(caught)))}>개인위치정보 처리 안내</button>에 동의합니다. (필수)</span></label>
        <label className="consent-row">
          <input type="checkbox" checked={transmitEnabled} onChange={event => setTransmitEnabled(event.target.checked)} />
          <span>검사 후 공단에 자동 제출합니다. (선택)<br />끄면 서버에 보내 검사만 진행합니다.</span>
        </label>
        <button className="primary-button" disabled={busy}>{busy ? "연결 확인 중..." : "서버 연결하기"}</button>
      </form>
      <div className="setup-help-actions">
        <button type="button" className="setup-link-button" onClick={() => void openPublicPage(serverUrl, "/product-key?source=app").catch((caught) => setError(messageOf(caught)))}>제품 키 발급 도움말 ↗</button>
        <button type="button" className="setup-link-button" onClick={() => void openPublicPage(serverUrl, "/contact?source=app").catch((caught) => setError(messageOf(caught)))}>문의하기 ↗</button>
      </div>
    </main>
  );
}

function PrivacyRenewal({ settings, onAccepted, onError, error, children }: {
  children: React.ReactNode;
  error: string;
  settings: AppSettings;
  onAccepted: () => Promise<void>;
  onError: (error: unknown) => void;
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
      </div>
    </main>
  );
}

function SettingsScreen({ settings, accounts, onSettings, onAccount, onError, onReset, onErase }: {
  settings: AppSettings;
  accounts: Account[];
  onSettings: (patch: Partial<AppSettings>) => Promise<void>;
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
        <h2>현재 연결</h2>
        <dl><div><dt>차량번호</dt><dd>{settings.deviceName}</dd></div><div><dt>서버</dt><dd>{settings.serverUrl}</dd></div></dl>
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
        <p className="privacy-copy">차량 한 대에는 공단 계정 하나만 연결되며, 필요할 때 같은 자리에서 변경할 수 있습니다.</p>
      </div>

      <div className="setting-card">
        <h2>제출 방식</h2>
        <label className="toggle-row">
          <span className="toggle-copy"><strong>공단 전송 사용</strong><small>끄면 변환과 검사까지만 진행합니다.</small></span>
          <input className="toggle-input" type="checkbox" role="switch" checked={settings.transmitEnabled} onChange={(event) => void onSettings({ transmitEnabled: event.target.checked })} />
          <span className="toggle-control" aria-hidden="true" />
        </label>
        {settings.transmitEnabled && <p className="warning-copy">운행기록을 보내면 공단 전송까지 자동으로 진행됩니다.</p>}
      </div>

      {isAndroid && <div className="setting-card">
        <h2>USB 폴더 접근</h2>
        <button className="secondary-button" onClick={() => void ItrFolderPicker.resetUsbFolders()
          .then(() => setResetFolders(true)).catch(onError)}>저장한 폴더 권한 해제</button>
        <p className="privacy-copy" role="status">{resetFolders ? "다음 USB 연결 때 폴더를 다시 선택해주세요." : "허용한 USB 폴더의 운행기록을 연결할 때마다 자동으로 보냅니다."}</p>
      </div>}

      <div className="privacy-links">
        <button onClick={() => void openPublicPage(settings.serverUrl, "/privacy?source=app").catch(onError)}>개인정보처리방침 ↗</button>
        <button onClick={() => void openPublicPage(settings.serverUrl, "/location-terms?source=app").catch(onError)}>개인위치정보 안내 ↗</button>
      </div>
      <button className="danger-button" onClick={onErase}>내 정보 및 서버 연결 삭제</button>
      <button className="secondary-button logout-button" onClick={onReset}>이 휴대폰에서 로그아웃</button>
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
        {currentAccount ? "공단 계정 변경" : "+ 계정 추가"}
      </button>
    );
  }
  return (
    <form className="inline-form" onSubmit={(event) => void submit(event)}>
      {currentAccount && <p className="form-help">보안을 위해 변경할 공단 아이디와 비밀번호를 모두 다시 입력해주세요.</p>}
      <label>표시 이름<input name="alias" defaultValue={currentAccount?.alias ?? ""} placeholder="예: 내 트럭" required /></label>
      <label>공단 아이디<input name="etasUser" autoCapitalize="none" placeholder={currentAccount?.etasUser ?? ""} required /></label>
      <label>공단 비밀번호<input name="etasPassword" type="password" autoComplete="new-password" required /></label>
      <label>운행기록장치<select name="deviceType" defaultValue={currentAccount?.deviceType ?? "ECO_DTG_1000"}><option value="ECO_DTG_1000">ECO DTG-1000 (DTR)</option><option value="ITR_100L">ITR-100L (TXT)</option><option value="GNC_2000">GNC-2000 (D20)</option></select></label>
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

function NavButton({ active, icon, label, onClick }: { active: boolean; icon: string; label: string; onClick: () => void }) {
  return <button className={active ? "active" : ""} aria-current={active ? "page" : undefined} onClick={onClick}><span>{icon}</span>{label}</button>;
}

function messageOf(error: unknown): string {
  if (error instanceof ApiError && error.code === "INVALID_TOKEN") return "기기 인증이 만료됐어요. 설정에서 로그아웃 후 다시 등록해주세요.";
  if (error instanceof ApiError && error.code === "DEVICE_DISABLED") return "이 차량의 이용이 중지됐습니다. 관리자에게 문의해주세요.";
  if (error instanceof ApiError && ["INVALID_PRODUCT_KEY", "INVALID_REGISTRATION_KEY"].includes(error.code)) return "차량번호와 제품 키가 일치하지 않습니다.";
  if (error instanceof ApiError && ["PRODUCT_KEY_DISABLED", "REGISTRATION_KEY_DISABLED"].includes(error.code)) return "사용이 중지된 차량입니다. 관리자에게 문의해주세요.";
  if (error instanceof ApiError && ["PRODUCT_KEY_CLAIMED", "REGISTRATION_KEY_CLAIMED"].includes(error.code)) return "이미 등록된 차량입니다. 휴대폰을 바꾸셨다면 관리자에게 제품 키 재발급을 요청해주세요.";
  return error instanceof Error ? error.message : "알 수 없는 문제가 발생했습니다";
}

async function openPublicPage(serverUrl: string, pagePath: string): Promise<void> {
  const base = normalizeServerUrl(serverUrl);
  const url = new URL(pagePath, `${base}/`);
  if (url.origin !== new URL(base).origin) throw new Error("외부 페이지 주소가 올바르지 않습니다");
  await Browser.open({ url: url.toString() });
}
