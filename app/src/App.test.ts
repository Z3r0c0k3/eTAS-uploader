// @vitest-environment jsdom
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "./App";
import { ApiError } from "./api";

const mock = vi.hoisted(() => ({
  pendingUsb: vi.fn(), consumeUsb: vi.fn(), releaseSession: vi.fn(), upload: vi.fn(), privacy: vi.fn(), accounts: vi.fn(),
  login: vi.fn(), logout: vi.fn(), load: vi.fn(), save: vi.fn(), clear: vi.fn(), erase: vi.fn(), resetUsb: vi.fn(),
  privacyConfig: vi.fn(), consent: vi.fn(), updateAccount: vi.fn(),
  update: { check: vi.fn(), download: vi.fn(), requestPermission: vi.fn(), install: vi.fn() },
  attached: undefined as (() => void) | undefined,
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: { getPlatform: () => "android" },
  registerPlugin: (name: string) => name === "AppUpdate" ? mock.update : {},
}));
vi.mock("./native-itr-folder", () => ({
  isAndroid: true, usesNativeItrFolderPicker: () => true,
  releaseNativeCandidateSessions: mock.releaseSession,
  ItrFolderPicker: {
    pendingUsb: mock.pendingUsb,
    consumeUsb: mock.consumeUsb,
    resetUsbFolders: mock.resetUsb,
    addListener: async (_event: string, fn: () => void) => {
      mock.attached = fn;
      return { remove: () => { if (mock.attached === fn) mock.attached = undefined; } };
    },
  },
}));
vi.mock("./storage", () => ({
  saveSettings: mock.save, loadSettings: mock.load, clearSettings: mock.clear,
}));
vi.mock("./upload", () => ({ uploadRecords: mock.upload }));
vi.mock("./api", async importOriginal => ({
  ...await importOriginal<typeof import("./api")>(),
  getPrivacyStatus: mock.privacy, listAccounts: mock.accounts,
  getPrivacyConfig: mock.privacyConfig, acceptCurrentPrivacy: mock.consent,
  login: mock.login, logout: mock.logout, deleteDeviceData: mock.erase, updateAccount: mock.updateAccount,
}));

const attached = {
  attached: true, sessionId: "session",
  files: [{ name: "trip.TXT", relativePath: "DATA/folder/trip.TXT", size: 10, fileId: "file" }],
};
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  mock.load.mockResolvedValue({
    serverUrl: "https://etas.example", token: "local", deviceName: "driver",
    defaultAccountId: "car", transmitEnabled: true,
  });
  mock.login.mockResolvedValue({ device: { name: "driver2" }, token: "fresh" });
  mock.privacyConfig.mockResolvedValue({ privacyVersion: "v1", locationTermsVersion: "v2", legalReady: true });
  vi.stubGlobal("confirm", () => true);
  mock.attached = undefined;
  mock.update.check.mockResolvedValue({ available: false });
  mock.pendingUsb.mockResolvedValue({ pending: false });
  mock.consumeUsb.mockResolvedValue({ attached: false });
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
  Array.from(document.querySelectorAll("button")).find(el => el.textContent?.includes(label))!.click();
});

it("콜드 스타트에서는 동의와 계정을 확인한 후 한 번만 자동 제출한다", async () => {
  mock.pendingUsb.mockResolvedValueOnce({ pending: true });
  mock.consumeUsb.mockResolvedValueOnce(attached);
  await mount();
  expect(mock.consumeUsb).toHaveBeenCalledWith({ accountId: "car:revision", deviceType: "ITR_100L" });
  expect(mock.upload.mock.calls[0][1].id).toBe("car");
  expect(mock.upload).toHaveBeenCalledTimes(1);
  expect(mock.upload.mock.calls[0][2][0].native.sessionId).toBe("session");
  expect(mock.releaseSession).toHaveBeenCalledTimes(1);
  expect(document.body.textContent).toContain("접수됐어요");
  expect(document.body.textContent).not.toContain("이력");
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
  expect(document.body.textContent).not.toContain("접수됐어요");
});

it("취소하거나 권한을 받지 못하면 전송하지 않는다", async () => {
  mock.pendingUsb.mockResolvedValueOnce({ pending: true });
  mock.consumeUsb.mockResolvedValueOnce({ attached: true, cancelled: true });
  await mount();
  expect(mock.consumeUsb).toHaveBeenCalledTimes(1);
  expect(mock.upload).not.toHaveBeenCalled();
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

const newer = { available: true, versionCode: 5, version: "1.2.2", size: 5_000_000 };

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
  expect(document.body.textContent).toContain("1.2.2");
  expect(mock.update.download).not.toHaveBeenCalled();
  await click("나중에");
  expect(document.body.textContent).not.toContain("1.2.2");
  await click("설정");
  await click("업데이트");
  expect(mock.update.download).toHaveBeenCalledWith({ versionCode: 5 });
  expect(mock.update.install).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("설치 거부");
  await click("업데이트");
  expect(mock.update.requestPermission).toHaveBeenCalledTimes(2);
  expect(mock.update.install).toHaveBeenCalledWith({ versionCode: 5 });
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
