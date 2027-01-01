// @vitest-environment jsdom
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "./App";
import { ApiError } from "./api";
import { UploadFailure } from "./upload";

const mock = vi.hoisted(() => ({
  platform: "android",
  pendingUsb: vi.fn(), consumeUsb: vi.fn(), releaseSession: vi.fn(), upload: vi.fn(), privacy: vi.fn(), accounts: vi.fn(),
  selectFolder: vi.fn(), selectFiles: vi.fn(), finishUsb: vi.fn(), openStorageSettings: vi.fn(),
  openBackup: vi.fn(), clearBackups: vi.fn(), listBackups: vi.fn(), exportBackup: vi.fn(), sendReport: vi.fn(),
  login: vi.fn(), logout: vi.fn(), load: vi.fn(), save: vi.fn(), clear: vi.fn(), erase: vi.fn(), resetUsb: vi.fn(),
  privacyConfig: vi.fn(), consent: vi.fn(), updateAccount: vi.fn(),
  update: { check: vi.fn(), download: vi.fn(), requestPermission: vi.fn(), install: vi.fn() },
  notifications: { configure: vi.fn(), watch: vi.fn(), consume: vi.fn(), reset: vi.fn(), addListener: vi.fn() },
  tapped: undefined as (() => void) | undefined,
  tokenChanged: undefined as (() => void) | undefined,
  registerToken: vi.fn(), revokeToken: vi.fn(), submissions: vi.fn(), detail: vi.fn(), result: vi.fn(),
  attached: undefined as (() => void) | undefined,
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: { getPlatform: () => mock.platform },
  registerPlugin: (name: string) => name === "AppUpdate" ? mock.update : name === "ResultNotifications" ? mock.notifications : {},
}));
vi.mock("./native-itr-folder", () => ({
  get isAndroid() { return mock.platform === "android"; },
  usesNativeItrFolderPicker: () => mock.platform !== "web",
  selectNativeItrFolder: mock.selectFolder,
  releaseNativeCandidateSessions: mock.releaseSession,
  ItrFolderPicker: {
    pendingUsb: mock.pendingUsb,
    consumeUsb: mock.consumeUsb,
    resetUsbFolders: mock.resetUsb,
    selectFiles: mock.selectFiles, finishUsb: mock.finishUsb, openStorageSettings: mock.openStorageSettings,
    listBackups: mock.listBackups, exportBackup: mock.exportBackup,
    addListener: async (_event: string, fn: () => void) => {
      mock.attached = fn;
      return { remove: () => { if (mock.attached === fn) mock.attached = undefined; } };
    },
  },
}));
vi.mock("./storage", () => ({
  saveSettings: mock.save, updatePreferences: mock.save, loadSettings: mock.load, clearSettings: mock.clear,
}));
vi.mock("./backup", () => ({ openBackup: mock.openBackup, clearBackups: mock.clearBackups }));
vi.mock("./upload", async importOriginal => ({
  ...await importOriginal<typeof import("./upload")>(), uploadRecords: mock.upload,
}));
vi.mock("./api", async importOriginal => ({
  ...await importOriginal<typeof import("./api")>(),
  getPrivacyStatus: mock.privacy, listAccounts: mock.accounts,
  sendUploadErrorReport: mock.sendReport,
  registerNotificationToken: mock.registerToken, revokeNotificationToken: mock.revokeToken,
  listSubmissions: mock.submissions, getSubmission: mock.detail, getOfficialResult: mock.result,
  getPrivacyConfig: mock.privacyConfig, acceptCurrentPrivacy: mock.consent,
  login: mock.login, logout: mock.logout, deleteDeviceData: mock.erase, updateAccount: mock.updateAccount,
}));

const attached = {
  attached: true, sessionId: "session",
  files: [{ name: "trip.TXT", relativePath: "DATA/folder/trip.TXT", size: 10, fileId: "file" }],
};
let root: Root;
beforeEach(() => {
  mock.platform = "android";
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  mock.load.mockResolvedValue({
    serverUrl: "https://etas.example", token: "local", deviceName: "driver",
    defaultAccountId: "car", transmitEnabled: true,
  });
  mock.login.mockResolvedValue({ device: { name: "driver2" }, token: "fresh" });
  mock.privacyConfig.mockResolvedValue({ privacyVersion: "v1", locationTermsVersion: "v2", legalReady: true });
  vi.stubGlobal("confirm", () => true);
  const flags = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => flags.get(key), setItem: (key: string, value: string) => flags.set(key, value) });
  mock.notifications.configure.mockResolvedValue({ enabled: true, token: "push" });
  mock.notifications.watch.mockResolvedValue(undefined);
  mock.notifications.consume.mockResolvedValue({});
  mock.notifications.addListener.mockImplementation(async (name, fn) => {
    const key = name === "resultTapped" ? "tapped" : "tokenChanged";
    mock[key] = fn;
    return { remove: () => { if (mock[key] === fn) mock[key] = undefined; } };
  });
  mock.attached = undefined;
  mock.update.check.mockResolvedValue({ available: false });
  mock.pendingUsb.mockResolvedValue({ pending: false });
  mock.consumeUsb.mockResolvedValue({ attached: false });
  mock.finishUsb.mockResolvedValue({ deletedCount: 1, ejected: true });
  mock.openStorageSettings.mockResolvedValue(undefined);
  mock.upload.mockImplementation(async (_, _a, _b, _c, accepted) => accepted({ id: "receipt", state: "RECEIVED" }));
  mock.privacy.mockResolvedValue({ current: true });
  mock.accounts.mockResolvedValue([{ id: "car", deviceType: "ITR_100L", alias: "trip", updatedAt: "revision" }]);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
const mount = () => act(async () => root.render(createElement(StrictMode, null, createElement(App))));
const click = (label: string) => act(async () => {
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>("button, summary"));
  (buttons.find(el => el.closest("nav") && el.textContent?.endsWith(label))
    ?? buttons.find(el => el.textContent?.includes(label)))!.click();
});

const writable = { ...attached, usbCleanupAvailable: true };

async function plugIn() {
  mock.consumeUsb.mockResolvedValueOnce(writable);
  await act(async () => mock.attached!());
}

it("USB 정리를 거절하면 원본은 유지하고 선택이 끝난 뒤 세션을 닫는다", async () => {
  await mount();
  await plugIn();
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("1개만");
  expect(mock.releaseSession).not.toHaveBeenCalled();
  expect(mock.finishUsb).not.toHaveBeenCalled();
  await click("USB 그대로 두기");
  expect(mock.releaseSession).toHaveBeenCalledOnce();
  expect(mock.finishUsb).not.toHaveBeenCalled();
  expect(mock.save).not.toHaveBeenCalled();
});

it("항상 선택을 저장하고 다음 접수부터 자동 정리하며 설정에서 끌 수 있다", async () => {
  await mount();
  await plugIn();
  await act(async () => document.querySelector<HTMLInputElement>('[role="dialog"] input')!.click());
  await click("기록 삭제 후 안전 제거");
  expect(mock.finishUsb).toHaveBeenCalledWith({ sessionId: "session", fileIds: ["file"] });
  expect(mock.upload).toHaveBeenCalledBefore(mock.finishUsb);
  expect(mock.finishUsb).toHaveBeenCalledBefore(mock.releaseSession);
  expect(mock.save).toHaveBeenCalledWith(expect.objectContaining({ autoCleanUsb: true }));
  expect(document.body.textContent).toContain("안전 제거가 끝나");
  await plugIn();
  expect(mock.finishUsb).toHaveBeenCalledTimes(2);
  await click("설정");
  const toggle = document.querySelector<HTMLInputElement>(".usb-toggle input")!;
  expect(toggle.checked).toBe(true);
  let finishSave!: () => void;
  mock.save.mockReturnValueOnce(new Promise<void>(resolve => { finishSave = resolve; }));
  await act(async () => toggle.click());
  expect(mock.save).toHaveBeenLastCalledWith(expect.objectContaining({ autoCleanUsb: false }));
  await plugIn();
  expect(mock.upload).toHaveBeenCalledTimes(2);
  mock.pendingUsb.mockResolvedValueOnce({ pending: true });
  await act(async () => finishSave());
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  await click("USB 그대로 두기");
  expect(mock.finishUsb).toHaveBeenCalledTimes(2);
});

it("설정에서 선택한 백업만 Android 문서 선택기로 내보낸다", async () => {
  mock.listBackups.mockResolvedValueOnce({ items: [
    { backupId: "newer", size: 512, savedAt: 4000 }, { backupId: "older", size: 100, savedAt: 2000 },
  ] });
  mock.exportBackup.mockResolvedValueOnce({ saved: true });
  await mount();
  await click("설정");
  await click("기기 백업 목록 보기");
  expect(mock.exportBackup).not.toHaveBeenCalled();
  const select = document.querySelector<HTMLSelectElement>(".backup-export select")!;
  await act(async () => {
    select.value = "older";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await click("백업 ZIP 사본 저장");
  expect(mock.exportBackup).toHaveBeenCalledWith({ backupId: "older" });
  expect(mock.sendReport).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("사본을 저장했습니다");
});

it("웹 GNC 폴더 선택은 하위 공단 TXT를 수집하고 개별 파일 선택도 유지한다", async () => {
  mock.platform = "web";
  mock.accounts.mockResolvedValue([{ id: "car", deviceType: "GNC_2000", alias: "trip", updatedAt: "revision" }]);
  await mount();
  const folder = document.querySelector<HTMLInputElement>("input[webkitdirectory]")!;
  const file = document.querySelector<HTMLInputElement>("input[type=file]:not([webkitdirectory])")!;
  expect(file.accept).toContain(".txt");
  expect(file.accept).toContain(".d20");
  const clicked = vi.spyOn(folder, "click");
  await click("USB 폴더 선택해 보내기");
  expect(clicked).toHaveBeenCalledOnce();
  const txt = new File(["############GNC-2000"], "20260101-테스트-S-01-0000000.txt");
  Object.defineProperty(txt, "webkitRelativePath", { value: "USB/오류/" + txt.name });
  Object.defineProperty(folder, "files", { value: [txt, new File(["sheet"], "분석결과.xlsx")] });
  await act(async () => { folder.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(mock.upload.mock.calls[0][2]).toEqual([expect.objectContaining({ valid: true, relativePath: txt.webkitRelativePath })]);
  expect(mock.finishUsb).not.toHaveBeenCalled();
});

it.each(["android", "ios"])("%s GNC 폴더 선택은 해당 장치로 공단 TXT를 접수한다", async platform => {
  mock.platform = platform;
  mock.accounts.mockResolvedValue([{ id: "car", deviceType: "GNC_2000", alias: "trip", updatedAt: "revision" }]);
  const name = "20260101-테스트-S-01-0000000.txt";
  mock.selectFolder.mockResolvedValue({ sessionId: "manual",
    files: [{ name, relativePath: "USB/성공/" + name, size: 100, fileId: "a" }] });
  await mount();
  await click("USB 폴더 선택해 보내기");
  expect(mock.selectFolder).toHaveBeenCalledWith("GNC_2000");
  expect(mock.upload.mock.calls[0][2]).toEqual([expect.objectContaining({ name, valid: true })]);
  expect(mock.releaseSession).toHaveBeenCalledOnce();
});

it("Android 개별 파일 접수는 자동 초기화를 켜도 원본을 정리하지 않는다", async () => {
  mock.accounts.mockResolvedValue([{ id: "car", deviceType: "GNC_2000", alias: "trip", updatedAt: "revision" }]);
  mock.selectFiles.mockResolvedValue({ sessionId: "manual",
    files: [{ name: "a.D20", relativePath: "a.D20", size: 32, fileId: "a" }] });
  await mount();
  await click("설정");
  await act(async () => document.querySelector<HTMLInputElement>(".usb-toggle input")!.click());
  await click("제출");
  await click("D20 파일 직접 선택");
  expect(mock.selectFiles).toHaveBeenCalledWith({ deviceType: "GNC_2000" });
  expect(mock.upload).toHaveBeenCalledOnce();
  expect(mock.finishUsb).not.toHaveBeenCalled();
});

it("마운트 해제를 확인하지 못하면 Android 설정을 안내하며 자동 정리를 저장하지 않는다", async () => {
  mock.finishUsb.mockResolvedValueOnce({ deletedCount: 1, ejected: false });
  await mount();
  await plugIn();
  await click("기록 삭제 후 안전 제거");
  expect(document.body.textContent).not.toContain("빼셔도");
  expect(document.body.textContent).toContain("마운트 해제");
  await click("저장소 설정 열기");
  expect(mock.openStorageSettings).toHaveBeenCalledOnce();
  expect(mock.save).not.toHaveBeenCalled();
});

it("이미 접수한 USB의 정리 오류는 업로드 오류와 구분한다", async () => {
  mock.finishUsb.mockRejectedValueOnce(new Error("연결 변경"));
  await mount();
  await plugIn();
  await click("기록 삭제 후 안전 제거");
  expect(document.body.textContent).toContain("운행기록이 업로드 되었어요.");
  expect(document.body.textContent).toContain("연결 변경");
  expect(document.body.textContent).not.toContain("개발자에게 오류");
  expect(mock.upload).toHaveBeenCalledOnce();
});

const failure = new UploadFailure(new Error("접수 실패"), { backupId: "backup", size: 512 }, {
  appVersion: "1.2.0", mode: "TRANSMIT", deviceType: "ITR_100L", status: 400,
  errorCode: "REQUEST_FAILED", failedAt: "2026-12-27T12:10:20.000Z",
});

it("전송 실패 후 정리하지 않고 명시적으로 동의한 경우에만 해당 백업을 다시 열어 보낸다", async () => {
  mock.upload.mockRejectedValueOnce(failure);
  const file = new Blob(["zip"]);
  mock.openBackup.mockResolvedValue(file);
  mock.sendReport.mockRejectedValueOnce(new Error("채널 미설정"));
  await mount();
  await plugIn();
  expect(mock.releaseSession).toHaveBeenCalledOnce();
  expect(mock.finishUsb).not.toHaveBeenCalled();
  await click("개발자에게 오류 보내기");
  expect(document.body.textContent).toContain("과거 위치");
  expect(mock.openBackup).not.toHaveBeenCalled();
  expect(mock.sendReport).not.toHaveBeenCalled();
  await click("동의하고 백업과 오류 보내기");
  expect(mock.openBackup).toHaveBeenCalledWith(failure.backup, expect.any(AbortSignal));
  expect(mock.sendReport).toHaveBeenCalledWith("https://etas.example", "local", failure.info, file, expect.any(AbortSignal));
  expect(document.body.textContent).toContain("채널 미설정");
  await click("개발자에게 오류 보내기");
  await click("동의하고 백업과 오류 보내기");
  expect(document.body.textContent).toContain("개발자에게 오류를 보냈습니다");
  expect(document.querySelector(".report-action")).toBeNull();
  expect(mock.upload).toHaveBeenCalledOnce();
});

it("오류 전송 거부와 로그아웃은 백업 내용을 전송하지 않는다", async () => {
  mock.upload.mockRejectedValueOnce(failure);
  vi.stubGlobal("confirm", () => true);
  await mount();
  await plugIn();
  await click("개발자에게 오류 보내기");
  await click("보내지 않기");
  expect(mock.openBackup).not.toHaveBeenCalled();
  expect(mock.sendReport).not.toHaveBeenCalled();
  await click("설정");
  await click("로그아웃");
  expect(mock.clearBackups).toHaveBeenCalledOnce();
  expect(mock.clear).toHaveBeenCalledOnce();
});

it("USB 정리 확인 중 세션이 만료되면 질문을 닫고 원본을 보존한다", async () => {
  await mount();
  await plugIn();
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  mock.registerToken.mockRejectedValueOnce(new ApiError(401, "INVALID_TOKEN", "revoked"));
  await act(async () => { mock.tokenChanged!(); });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(mock.finishUsb).not.toHaveBeenCalled();
  expect(mock.releaseSession).toHaveBeenCalledOnce();
  expect(mock.clearBackups).toHaveBeenCalledOnce();
});

it("백업 후 인증이 만료된 경우 오류 보고 대신 로그인을 요청한다", async () => {
  mock.upload.mockRejectedValueOnce(new UploadFailure(
    new ApiError(401, "INVALID_TOKEN", "revoked"), failure.backup, failure.info,
  ));
  await mount();
  await plugIn();
  expect(document.body.textContent).toContain("다시 로그인");
  expect(mock.finishUsb).not.toHaveBeenCalled();
  expect(mock.clearBackups).toHaveBeenCalledOnce();
  expect(document.querySelector(".report-action")).toBeNull();
});

it("오류 보고용 백업을 여는 중 인증이 만료되면 파일을 보내지 않는다", async () => {
  mock.upload.mockRejectedValueOnce(failure);
  let finish!: (value: Blob) => void;
  mock.openBackup.mockReturnValueOnce(new Promise<Blob>(resolve => { finish = resolve; }));
  await mount();
  await plugIn();
  await click("개발자에게 오류 보내기");
  await click("동의하고 백업과 오류 보내기");
  mock.registerToken.mockRejectedValueOnce(new ApiError(401, "INVALID_TOKEN", "revoked"));
  await act(async () => { mock.tokenChanged!(); });
  await act(async () => finish(new Blob(["zip"])));
  expect(mock.openBackup.mock.calls[0][1].aborted).toBe(true);
  expect(mock.sendReport).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("다시 로그인");
});

it("이전 백업 정리에 실패하면 새 사용자 세션을 열지 않는다", async () => {
  mock.load.mockResolvedValue(null);
  mock.clearBackups.mockRejectedValue(new Error("storage error"));
  await mount();
  await signIn();
  expect(mock.save).not.toHaveBeenCalled();
  expect(mock.logout).toHaveBeenCalledWith("https://etas.zerocoke.kr", "fresh");
  expect(document.body.textContent).toContain("백업을 지우지 못했어요");
});

it("콜드 스타트에서는 동의와 계정을 확인한 후 한 번만 자동 제출한다", async () => {
  mock.pendingUsb.mockResolvedValueOnce({ pending: true });
  mock.consumeUsb.mockResolvedValueOnce(attached);
  await mount();
  expect(mock.privacy).toHaveBeenCalledTimes(1);
  expect(mock.consumeUsb).toHaveBeenCalledWith({ accountId: "car:revision", deviceType: "ITR_100L" });
  expect(mock.upload.mock.calls[0][1].id).toBe("car");
  expect(mock.upload).toHaveBeenCalledTimes(1);
  expect(mock.upload.mock.calls[0][2][0].native.sessionId).toBe("session");
  expect(mock.releaseSession).toHaveBeenCalledTimes(1);
  expect(document.body.textContent).toContain("운행기록이 업로드 되었어요.");
  expect(document.body.textContent).toContain("업로드 내역");
});

it("실행 중 USB를 꽂으면 보내고 오류가 나도 임시 세션을 정리한다", async () => {
  await mount();
  expect(mock.upload).not.toHaveBeenCalled();
  mock.consumeUsb.mockResolvedValueOnce(attached);
  mock.upload.mockRejectedValueOnce(new Error("압축 실패"));
  await act(async () => { mock.attached!(); });
  expect(mock.upload).toHaveBeenCalledTimes(1);
  expect(mock.releaseSession).toHaveBeenLastCalledWith([expect.objectContaining({ name: "trip.TXT" })]);
  expect(document.body.textContent).toContain("압축 실패");
  expect(document.body.textContent).not.toContain("운행기록이 업로드 되었어요.");
});

it("실행 중 연결한 USB는 세션이 만료되었으면 폴더를 읽기 전에 중단한다", async () => {
  await mount();
  mock.privacy.mockRejectedValueOnce(new ApiError(401, "INVALID_TOKEN", "revoked"));
  await act(async () => { mock.attached!(); });
  expect(mock.consumeUsb).not.toHaveBeenCalled();
  expect(mock.upload).not.toHaveBeenCalled();
  expect(mock.resetUsb).toHaveBeenCalledTimes(1);
  expect(document.body.textContent).toContain("다시 로그인");
});

it("실행 중 동의가 만료된 경우 USB 연결을 보류하고 재동의한 뒤 한 번만 읽는다", async () => {
  await mount();
  mock.privacy.mockResolvedValueOnce({ current: false });
  await act(async () => { mock.attached!(); });
  expect(mock.consumeUsb).not.toHaveBeenCalled();
  expect(mock.resetUsb).not.toHaveBeenCalled();
  mock.pendingUsb.mockResolvedValueOnce({ pending: true });
  mock.consumeUsb.mockResolvedValueOnce(attached);
  await acceptTerms();
  await click("동의하고 계속");
  expect(mock.consumeUsb).toHaveBeenCalledTimes(1);
  expect(mock.upload).toHaveBeenCalledTimes(1);
});

it.each(["usb", "folder"])("로그인 만료 후 도착한 %s 선택은 임시 파일만 해제한다", async source => {
  let finish!: (selection: typeof attached) => void;
  const picker = source === "usb" ? mock.consumeUsb : mock.selectFolder;
  picker.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await mount();
  if (source === "usb") await act(async () => { mock.attached!(); });
  else await click("DATA 폴더 직접 선택");
  expect(picker).toHaveBeenCalledTimes(1);
  mock.registerToken.mockRejectedValueOnce(new ApiError(401, "INVALID_TOKEN", "revoked"));
  await act(async () => { mock.tokenChanged!(); });
  expect(mock.resetUsb).toHaveBeenCalledTimes(1);
  await signIn();
  await act(async () => finish(attached));
  expect(mock.upload).not.toHaveBeenCalled();
  expect(mock.releaseSession).toHaveBeenCalledWith([expect.objectContaining({ name: "trip.TXT" })]);
  expect(document.body.textContent).toContain("검사 전용");
});

it("다른 요청에서 세션 만료를 확인하면 전송 중인 요청도 중단한다", async () => {
  mock.consumeUsb.mockResolvedValueOnce(attached);
  let finish!: () => void;
  mock.upload.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
  await mount();
  await act(async () => { mock.attached!(); });
  const signal: AbortSignal = mock.upload.mock.calls[0][5];
  expect(signal.aborted).toBe(false);
  mock.registerToken.mockRejectedValueOnce(new ApiError(401, "INVALID_TOKEN", "revoked"));
  await act(async () => { mock.tokenChanged!(); });
  expect(signal.aborted).toBe(true);
  await act(async () => finish());
  expect(mock.releaseSession).toHaveBeenCalledTimes(1);
  expect(document.body.textContent).toContain("다시 로그인");
});

it("취소하거나 권한을 받지 못하면 전송하지 않는다", async () => {
  mock.pendingUsb.mockResolvedValueOnce({ pending: true });
  mock.consumeUsb.mockResolvedValueOnce({ attached: true, cancelled: true });
  await mount();
  expect(mock.consumeUsb).toHaveBeenCalledTimes(1);
  expect(mock.upload).not.toHaveBeenCalled();
});

it("늦게 끝난 계정 변경이 꺼둔 USB 자동 초기화를 다시 켜지 않는다", async () => {
  let done!: (account: object) => void;
  mock.updateAccount.mockReturnValueOnce(new Promise<object>(resolve => { done = resolve; }));
  await mount();
  await click("설정");
  const toggle = document.querySelector<HTMLInputElement>(".usb-toggle input")!;
  await act(async () => toggle.click());
  await click("공단 계정 변경");
  await act(async () => {
    document.querySelector("form.inline-form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(mock.updateAccount).toHaveBeenCalledOnce();
  await act(async () => toggle.click());
  await act(async () => done({ id: "car", deviceType: "ITR_100L", alias: "edited", updatedAt: "next" }));
  expect(mock.save).toHaveBeenLastCalledWith(expect.objectContaining({ autoCleanUsb: false }));
  await plugIn();
  expect(mock.finishUsb).not.toHaveBeenCalled();
  await click("USB 그대로 두기");
});

it("자동 초기화 해제를 저장하지 못하면 경고하고 다음 전송에서 다시 묻는다", async () => {
  await mount();
  await click("설정");
  const toggle = document.querySelector<HTMLInputElement>(".usb-toggle input")!;
  await act(async () => toggle.click());
  mock.save.mockRejectedValueOnce(new Error("write failed"));
  await act(async () => toggle.click());
  expect(document.body.textContent).toContain("USB를 연결하기 전에 설정을 다시 확인");
  await plugIn();
  expect(mock.finishUsb).not.toHaveBeenCalled();
  await click("USB 그대로 두기");
});

it("USB 연결 없이 전송 설정을 바꿔도 계정 편집을 유지한다", async () => {
  await mount();
  await click("설정");
  await click("공단 계정 변경");
  const alias = document.querySelector<HTMLInputElement>('[name="alias"]')!;
  alias.value = "편집 중";
  await act(async () => document.querySelector<HTMLInputElement>('[role="switch"]')!.click());
  expect(document.querySelector<HTMLInputElement>('[name="alias"]')?.value).toBe("편집 중");
  expect(mock.consumeUsb).not.toHaveBeenCalled();
});

it("최신 약관에 동의하지 않은 기기는 USB를 읽지 않는다", async () => {
  mock.privacy.mockResolvedValue({ current: false });
  await mount();
  expect(mock.consumeUsb).not.toHaveBeenCalled();
  expect(mock.accounts).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("개인정보 안내 확인");
});

const newer = { available: true, versionCode: 8, version: "1.2.5", size: 5_000_000 };

it("업데이트 확인 실패는 자동 제출을 막지 않고 설정에서 재시도할 수 있다", async () => {
  mock.update.check.mockRejectedValueOnce(new Error("릴리스 없음"));
  mock.pendingUsb.mockResolvedValueOnce({ pending: true });
  mock.consumeUsb.mockResolvedValueOnce(attached);
  await mount();
  expect(mock.update.check).toHaveBeenCalledTimes(1);
  expect(mock.upload).toHaveBeenCalledTimes(1);
  expect(document.body.textContent).not.toContain("릴리스 없음");
  await click("설정");
  await click("업데이트 확인");
  expect(mock.update.check).toHaveBeenCalledTimes(2);
  expect(document.body.textContent).toContain("최신 버전");
});

it("새 버전 설치는 사용자가 선택하고 권한을 허용한 뒤에만 시작한다", async () => {
  mock.update.check.mockResolvedValue(newer);
  mock.update.download.mockResolvedValue({ canInstall: false });
  mock.update.requestPermission.mockRejectedValueOnce(new Error("설치 거부"));
  await mount();
  expect(document.body.textContent).toContain(newer.version);
  expect(mock.update.download).not.toHaveBeenCalled();
  await click("나중에");
  expect(document.body.textContent).not.toContain(newer.version);
  await click("설정");
  await click("업데이트");
  expect(mock.update.download).toHaveBeenCalledWith({ versionCode: newer.versionCode });
  expect(mock.update.install).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("설치 거부");
  await click("업데이트");
  expect(mock.update.requestPermission).toHaveBeenCalledTimes(2);
  expect(mock.update.install).toHaveBeenCalledWith({ versionCode: newer.versionCode });
});

it("업데이트 파일을 받는 중 USB 제출이 시작되면 설치 화면을 띄우지 않는다", async () => {
  mock.update.check.mockResolvedValue(newer);
  let finishDownload!: (result: { canInstall: boolean }) => void;
  let finishSubmit!: () => void;
  mock.update.download.mockReturnValue(new Promise(resolve => { finishDownload = resolve; }));
  mock.upload.mockReturnValue(new Promise<void>(resolve => { finishSubmit = resolve; }));
  await mount();
  await click("업데이트");
  mock.consumeUsb.mockResolvedValueOnce(attached);
  await act(async () => { mock.attached!(); });
  await act(async () => finishDownload({ canInstall: true }));
  expect(mock.update.install).not.toHaveBeenCalled();
  await act(async () => finishSubmit());
  expect(document.body.textContent).toContain("업데이트를 다시 눌러주세요");
  await click("업데이트");
  expect(mock.update.requestPermission).not.toHaveBeenCalled();
  expect(mock.update.install).toHaveBeenCalledTimes(1);
});

const fill = (name: string, value: string) => {
  document.querySelector<HTMLInputElement>(`input[name="${name}"]`)!.value = value;
};
async function acceptTerms() {
  for (const box of document.querySelectorAll<HTMLInputElement>(".consent-row input")) {
    if (!box.checked) await act(async () => box.click());
  }
}
async function signIn() {
  fill("username", " Driver2 ");
  fill("password", " demo-password ");
  await acceptTerms();
  await click("로그인");
}

it("로그인하면 공단 계정을 복원하고 비밀번호 저장이나 실제 전송 없이 USB를 검사한다", async () => {
  mock.load.mockResolvedValue(null);
  mock.pendingUsb.mockResolvedValueOnce({ pending: true });
  mock.consumeUsb.mockResolvedValueOnce(attached);
  await mount();
  expect(document.body.textContent).not.toMatch(/제품 키|차량번호|회원가입/);
  expect(mock.consumeUsb).not.toHaveBeenCalled();
  await signIn();
  expect(mock.login).toHaveBeenCalledWith({
    serverUrl: "https://etas.zerocoke.kr", username: "driver2", password: " demo-password ",
    privacyVersion: "v1", locationTermsVersion: "v2",
  });
  expect(mock.accounts).toHaveBeenCalledWith("https://etas.zerocoke.kr", "fresh");
  expect(mock.clearBackups).toHaveBeenCalledBefore(mock.save);
  expect(mock.save).toHaveBeenLastCalledWith({
    serverUrl: "https://etas.zerocoke.kr", token: "fresh", deviceName: "driver2",
    defaultAccountId: "car", transmitEnabled: false,
  });
  expect(JSON.stringify(mock.save.mock.calls)).not.toContain("demo-password");
  expect(mock.upload.mock.calls[0][0].transmitEnabled).toBe(false);
  expect(document.body.textContent).toContain("검사 요청");
});

it("공단 계정이 없는 사용자는 로그인 직후 설정에서 연결을 시작한다", async () => {
  mock.load.mockResolvedValue(null);
  mock.accounts.mockResolvedValue([]);
  await mount();
  await signIn();
  expect(document.body.textContent).toContain("공단 계정 추가");
  expect(document.body.textContent).toContain("driver2");
  expect(mock.upload).not.toHaveBeenCalled();
});

it.each([
  [401, "INVALID_CREDENTIALS", "아이디 또는 비밀번호"],
  [429, "LOGIN_RATE_LIMITED", "로그인 시도가 너무 많아요"],
] as const)("로그인 실패 %i의 원인을 안내하고 비밀번호를 비운다", async (status, code, message) => {
  mock.load.mockResolvedValue(null);
  mock.login.mockRejectedValueOnce(new ApiError(status, code, "failed"));
  await mount();
  await signIn();
  expect(document.body.textContent).toContain(message);
  expect(document.querySelector<HTMLInputElement>('[name="password"]')!.value).toBe("");
  expect(mock.save).not.toHaveBeenCalled();
  expect(mock.accounts).not.toHaveBeenCalled();
});

it("구버전 인증이 만료되면 토큰과 폴더 권한을 지우고 로그인으로 돌아간다", async () => {
  mock.privacy.mockRejectedValueOnce(new ApiError(401, "INVALID_TOKEN", "revoked"));
  await mount();
  expect(mock.clear).toHaveBeenCalledTimes(1);
  expect(mock.resetUsb).toHaveBeenCalledTimes(1);
  expect(mock.accounts).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("다시 로그인");
});

it("USB 제출 중 인증 만료로 중단하면 임시 파일과 자동 제출 대기를 정리한다", async () => {
  mock.pendingUsb.mockResolvedValueOnce({ pending: true });
  mock.consumeUsb.mockResolvedValueOnce(attached);
  mock.upload.mockRejectedValueOnce(new ApiError(401, "INVALID_TOKEN", "revoked"));
  await mount();
  expect(mock.clear).toHaveBeenCalledTimes(1);
  expect(mock.resetUsb).toHaveBeenCalledTimes(1);
  expect(mock.releaseSession).toHaveBeenCalledTimes(1);
  expect(mock.attached).toBeUndefined();
  expect(document.body.textContent).toContain("다시 로그인");
});

it("약관 갱신이 필요하면 자동 제출을 멈추고 재동의 후 계정을 다시 확인한다", async () => {
  mock.pendingUsb.mockResolvedValueOnce({ pending: true });
  mock.consumeUsb.mockResolvedValueOnce(attached);
  mock.upload.mockRejectedValueOnce(new ApiError(428, "PRIVACY_CONSENT_REQUIRED", "privacy"));
  await mount();
  expect(document.body.textContent).toContain("개인정보 안내 확인");
  expect(mock.attached).toBeUndefined();
  await acceptTerms();
  await click("동의하고 계속");
  expect(mock.consent).toHaveBeenCalledTimes(1);
  expect(mock.accounts).toHaveBeenCalledTimes(2);
  expect(mock.upload).toHaveBeenCalledTimes(1);
  expect(mock.clear).not.toHaveBeenCalled();
});

it("동의 갱신에 실패한 인증 정보도 휴대폰에서 지운다", async () => {
  mock.privacy.mockResolvedValueOnce({ current: false });
  mock.consent.mockRejectedValueOnce(new ApiError(401, "INVALID_TOKEN", "revoked"));
  await mount();
  await acceptTerms();
  await click("동의하고 계속");
  expect(mock.clear).toHaveBeenCalledTimes(1);
  expect(mock.resetUsb).toHaveBeenCalledTimes(1);
  expect(document.body.textContent).toContain("다시 로그인");
});

it("서버와 연결되지 않아도 로그아웃 시 로컬 설정과 USB 권한을 지운다", async () => {
  mock.logout.mockRejectedValueOnce(new ApiError(0, "NETWORK_ERROR", "offline"));
  await mount();
  await click("설정");
  await click("로그아웃");
  expect(mock.logout).toHaveBeenCalledWith("https://etas.example", "local");
  expect(mock.erase).not.toHaveBeenCalled();
  expect(mock.clear).toHaveBeenCalledTimes(1);
  expect(mock.resetUsb).toHaveBeenCalledTimes(1);
  expect(document.body.textContent).toContain("휴대폰에서 로그아웃");
  await signIn();
  expect(document.body.textContent).toContain("검사 전용");
});

it("서버 계정 삭제는 로그아웃과 별개로 동작하고 삭제 실패 시 세션을 유지한다", async () => {
  mock.erase.mockRejectedValueOnce(new Error("삭제 실패"));
  await mount();
  await click("설정");
  await click("앱 계정과 내 정보 삭제");
  expect(mock.clear).not.toHaveBeenCalled();
  await click("앱 계정과 내 정보 삭제");
  expect(mock.erase).toHaveBeenCalledWith("https://etas.example", "local");
  expect(mock.logout).not.toHaveBeenCalled();
  expect(mock.clear).toHaveBeenCalledTimes(1);
  expect(mock.resetUsb).toHaveBeenCalledTimes(1);
});

const successful = {
  id: "r1", originalFileName: "DATA.zip", createdAt: "2026-12-20T07:22:35Z", updatedAt: "2026-12-20T07:23:35Z",
  mode: "TRANSMIT", state: "SUCCESS", accountAlias: "trip", deviceType: "ITR_100L", fileCount: 12,
  validation: { total: 12, transferable: 11, rejected: 1 }, transmission: { total: 11, succeeded: 10, failed: 1 },
};
const validation = {
  ...successful, id: "v1", state: "READY_TO_TRANSMIT", mode: "VALIDATE_ONLY", originalFileName: "test.D20",
};
const failed = {
  ...successful, id: "f1", state: "FAILED", errorCode: "ETAS_LOGIN_FAILED", errorMessage: "sensitive details",
  originalFileName: "fail.dtr", transmission: {}, validation: {},
};

it("업로드 내역은 빈 상태와 조회 실패에서 새로고침하고 실패, 검사, 부분 성공을 구분한다", async () => {
  mock.submissions.mockResolvedValue([]);
  mock.detail.mockImplementation(async (_, id) => [successful, failed, validation].find(item => item.id === id));
  mock.result.mockResolvedValue({ status: "available", rows: [
    [{ label: "차량", value: "A" }, { label: "필드", value: "<img onerror=alert(1)>" }],
    [{ label: "차량", value: "B" }],
  ] });
  await mount();
  expect(mock.submissions).not.toHaveBeenCalled();
  await click("업로드 내역");
  expect(document.body.textContent).toContain("아직 업로드한 기록이 없어요");
  mock.submissions.mockRejectedValueOnce(new Error("sensitive details")).mockResolvedValue([successful, failed, validation]);
  await click("새로고침");
  expect(document.body.textContent).toContain("다시 시도");
  await click("다시 시도");
  expect(document.body.textContent).toContain("성공 10건 · 실패 1건 · 전송 불가 1건");
  await click("fail.dtr");
  expect(document.body.textContent).toContain("공단 계정을 확인");
  expect(Array.from(document.querySelectorAll(".result-details button"), button => button.textContent))
    .toEqual(["설정 확인하기"]);
  expect(document.body.textContent).not.toContain("sensitive details");
  await click("내역 목록");
  await click("test.D20");
  expect(document.body.textContent).toContain("공단에 보내지 않았어요");
  expect(document.body.textContent).not.toContain("전송 성공");
  expect(mock.result).not.toHaveBeenCalled();
  await click("내역 목록");
  await click("DATA.zip");
  expect(mock.result).toHaveBeenCalledWith(expect.anything(), "r1", expect.anything());
  expect(document.querySelectorAll(".official-cards li")).toHaveLength(2);
  expect(document.querySelectorAll(".result-details button")).toHaveLength(0);
  expect(document.body.textContent).not.toContain("onerror");
  expect(document.querySelector(".official-cards li:first-child dd")?.textContent).toBe("A");
  expect(document.querySelector(".official-cards li:last-child dd")?.textContent).toBe("B");
});

it("알림에서 해당 접수 번호만 열고 다른 알림으로 이동하면 이전 결과를 버린다", async () => {
  mock.notifications.consume.mockResolvedValueOnce({ submissionId: "r1" });
  mock.detail.mockImplementation(async (_, id) => id === "r1" ? successful : failed);
  let finish!: (value: unknown) => void;
  mock.result.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  await mount();
  expect(document.body.textContent).toContain("업로드 상세");
  expect(mock.submissions).not.toHaveBeenCalled();
  expect(mock.detail.mock.calls[0][1]).toBe("r1");
  mock.notifications.consume.mockResolvedValueOnce({ submissionId: "f1" });
  await act(async () => mock.tapped!());
  expect(document.body.textContent).toContain("fail.dtr");
  await act(async () => finish({ status: "available", rows: [[{ label: "이전 결과", value: "A" }]] }));
  expect(document.body.textContent).not.toContain("이전 결과");
});

it("전송 접수 건별로 등록하며 뒤 파일이 실패해도 앞선 파일은 추적한다", async () => {
  mock.pendingUsb.mockResolvedValueOnce({ pending: true });
  mock.consumeUsb.mockResolvedValueOnce(attached);
  mock.upload.mockImplementationOnce(async (_, _a, _b, _c, accepted) => {
    accepted({ id: "one", state: "RECEIVED" });
    accepted({ id: "two", state: "SUCCESS" });
    throw new Error("후속 파일 오류");
  });
  await mount();
  expect(mock.notifications.watch.mock.calls).toEqual([[{ ids: ["one"] }], [{ ids: ["two"] }]]);
  expect(mock.registerToken).toHaveBeenCalledWith(expect.anything(), "push", expect.anything());
  expect(document.body.textContent).toContain("접수 내역 2건");
  expect(document.body.textContent).not.toContain("운행기록이 업로드 되었어요.");
  mock.notifications.configure.mockResolvedValueOnce({ enabled: true, token: "new" });
  await act(async () => mock.tokenChanged!());
  expect(mock.registerToken).toHaveBeenLastCalledWith(expect.anything(), "new", expect.anything());
});

it("FCM 토큰이 없어도 앱 복귀 시 만료된 로그인과 USB 권한을 정리한다", async () => {
  mock.notifications.configure.mockResolvedValue({ enabled: true });
  await mount();
  mock.privacy.mockRejectedValueOnce(new ApiError(401, "INVALID_TOKEN", "revoked"));
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(mock.clear).toHaveBeenCalledTimes(1);
  expect(mock.resetUsb).toHaveBeenCalledTimes(1);
  expect(mock.notifications.reset).toHaveBeenCalledTimes(1);
  expect(document.body.textContent).toContain("다시 로그인");
});

it("이미 전송을 켜 둔 사용자는 업데이트 후 한 번만 알림 권한을 요청한다", async () => {
  mock.notifications.configure.mockResolvedValue({ enabled: false });
  await mount();
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  const prompted = mock.notifications.configure.mock.calls.filter(([input]) => input.requestPermission);
  expect(prompted).toHaveLength(1);
  await click("설정");
  expect(document.body.textContent).toContain("결과 알림 허용");
});

it("검사 전용은 알림을 등록하지 않고 첫 전송 설정 시 권한을 한 번만 요청한다", async () => {
  mock.load.mockResolvedValue({ serverUrl: "https://etas.example", token: "local", deviceName: "driver",
    defaultAccountId: "car", transmitEnabled: false });
  mock.notifications.configure.mockResolvedValue({ enabled: false });
  mock.pendingUsb.mockResolvedValueOnce({ pending: true });
  mock.consumeUsb.mockResolvedValueOnce(attached);
  mock.upload.mockImplementationOnce(async (_, _a, _b, _c, accepted) => accepted({ id: "check", state: "RECEIVED" }));
  await mount();
  expect(mock.notifications.watch).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("검사 요청");
  expect(mock.revokeToken).toHaveBeenCalled();
  await click("설정");
  for (let i = 0; i < 3; i++) await act(async () => document.querySelector<HTMLInputElement>('[role="switch"]')!.click());
  const promptCalls = () => mock.notifications.configure.mock.calls.filter(([input]) => input.requestPermission);
  expect(promptCalls()).toHaveLength(1);
  await click("결과 알림 허용");
  expect(promptCalls()).toHaveLength(2);
});

it("내역 접근 시 인증이 만료되면 알림과 폴더 권한, 세션을 함께 초기화한다", async () => {
  mock.submissions.mockRejectedValue(new ApiError(401, "INVALID_TOKEN", "revoked"));
  await mount();
  await click("업로드 내역");
  expect(mock.notifications.reset).toHaveBeenCalled();
  expect(mock.resetUsb).toHaveBeenCalled();
  expect(mock.clear).toHaveBeenCalled();
  expect(document.body.textContent).toContain("다시 로그인");
});

it("백그라운드에서는 조회하지 않고 다시 열 때 처리 중인 내역과 알림 권한을 갱신한다", async () => {
  mock.submissions.mockResolvedValue([{ ...successful, state: "TRANSMITTING" }]);
  await mount();
  await click("업로드 내역");
  expect(document.body.textContent).toContain("공단 전송 중");
  const count = mock.submissions.mock.calls.length;
  const configured = mock.notifications.configure.mock.calls.length;
  const visibility = vi.spyOn(document, "hidden", "get");
  try {
    visibility.mockReturnValue(true);
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(mock.submissions).toHaveBeenCalledTimes(count);
    expect(mock.notifications.configure).toHaveBeenCalledTimes(configured);
    visibility.mockReturnValue(false);
    mock.submissions.mockResolvedValue([successful]);
    mock.notifications.configure.mockResolvedValueOnce({ enabled: false });
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(mock.submissions).toHaveBeenCalledTimes(count + 1);
    expect(mock.notifications.configure).toHaveBeenCalledTimes(configured + 1);
    expect(mock.revokeToken).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain("전송 성공");
  } finally {
    visibility.mockRestore();
  }
});

it("로그인과 설정의 법적 안내를 유지하고 주 메뉴를 세 항목으로 표시한다", async () => {
  mock.load.mockResolvedValue(null);
  await mount();
  expect(Array.from(document.querySelectorAll(".login-consents button"), button => button.textContent))
    .toEqual(["개인정보처리방침", "개인위치정보 처리"]);
  expect(document.querySelector(".login-page > button")).toBeNull();
  await signIn();
  expect(Array.from(document.querySelectorAll(".bottom-nav button"), button => button.textContent))
    .toEqual(["제출", "업로드 내역", "설정"]);
  await click("설정");
  expect(Array.from(document.querySelectorAll(".privacy-links button"), button => button.textContent))
    .toEqual(["개인정보처리방침 ↗", "개인위치정보 안내 ↗"]);
});
