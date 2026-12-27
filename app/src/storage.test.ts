import { beforeEach, expect, it, vi } from "vitest";
import { clearSettings, loadSettings, saveSettings } from "./storage";

const store = vi.hoisted(() => ({
  read: vi.fn(), save: vi.fn(), remove: vi.fn(),
  getToken: vi.fn(), setToken: vi.fn(), removeToken: vi.fn(),
}));
vi.mock("@capacitor/preferences", () => ({
  Preferences: { get: store.read, set: store.save, remove: store.remove },
}));
vi.mock("./secure-token", () => ({
  getSecureToken: store.getToken, setSecureToken: store.setToken, removeSecureToken: store.removeToken,
}));

const settings = {
  serverUrl: "https://etas.example", deviceName: "driver", token: "token",
  defaultAccountId: "account", transmitEnabled: false,
};

beforeEach(() => vi.resetAllMocks());

it("설정에는 허용한 항목만 저장하고 로그인 토큰은 별도 저장소에서 읽는다", async () => {
  const input = { ...settings, password: "ignored", etasPassword: "ignored" };
  await saveSettings(input);
  expect(store.setToken).toHaveBeenCalledWith(settings.token);
  const { value } = store.save.mock.calls[0][0];
  expect(JSON.parse(value)).toEqual({
    serverUrl: settings.serverUrl, deviceName: "driver", defaultAccountId: "account", transmitEnabled: false,
  });
  store.read.mockResolvedValueOnce({ value });
  store.getToken.mockResolvedValueOnce(settings.token);
  expect(await loadSettings()).toEqual(settings);
});

it("늦게 끝난 전송 설정 저장이 로그아웃한 토큰을 되살리지 않는다", async () => {
  let release!: () => void;
  store.setToken.mockReturnValueOnce(new Promise<void>(resolve => { release = resolve; }));
  const writing = saveSettings({ ...settings, transmitEnabled: true });
  const clearing = clearSettings();
  await Promise.resolve();
  expect(store.removeToken).not.toHaveBeenCalled();
  release();
  await Promise.all([writing, clearing]);
  expect(store.save).toHaveBeenCalledBefore(store.removeToken);
  expect(store.remove).toHaveBeenCalledTimes(1);
});

it("보안 저장소에서 토큰을 지우지 못해도 이 기기의 계정 설정을 삭제한다", async () => {
  store.removeToken.mockRejectedValueOnce(new Error("store unavailable"));
  await expect(clearSettings()).rejects.toThrow("store unavailable");
  expect(store.remove).toHaveBeenCalledTimes(1);
});
