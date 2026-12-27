// @vitest-environment jsdom
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "./App";

const mock = vi.hoisted(() => ({
  pendingUsb: vi.fn(), consumeUsb: vi.fn(), releaseSession: vi.fn(), upload: vi.fn(), privacy: vi.fn(), accounts: vi.fn(),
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
    addListener: async (_event: string, fn: () => void) => {
      mock.attached = fn;
      return { remove: () => { if (mock.attached === fn) mock.attached = undefined; } };
    },
  },
}));
vi.mock("./storage", () => ({
  saveSettings: vi.fn(),
  loadSettings: async () => ({
    serverUrl: "https://etas.example", token: "local", deviceName: "1234",
    defaultAccountId: "car", transmitEnabled: true,
  }),
}));
vi.mock("./upload", () => ({ uploadRecords: mock.upload }));
vi.mock("./api", () => ({ getPrivacyStatus: mock.privacy, listAccounts: mock.accounts, ApiError: class extends Error {} }));

const attached = {
  attached: true, sessionId: "session",
  files: [{ name: "trip.TXT", relativePath: "DATA/folder/trip.TXT", size: 10, fileId: "file" }],
};
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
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

const newer = { available: true, versionCode: 4, version: "1.2.1", size: 5_000_000 };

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
  expect(document.body.textContent).toContain("1.2.1");
  expect(mock.update.download).not.toHaveBeenCalled();
  await click("나중에");
  expect(document.body.textContent).not.toContain("1.2.1");
  await click("설정");
  await click("업데이트");
  expect(mock.update.download).toHaveBeenCalledWith({ versionCode: 4 });
  expect(mock.update.install).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("설치 거부");
  await click("업데이트");
  expect(mock.update.requestPermission).toHaveBeenCalledTimes(2);
  expect(mock.update.install).toHaveBeenCalledWith({ versionCode: 4 });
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
