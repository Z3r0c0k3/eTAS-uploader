import { afterEach, expect, it, vi } from "vitest";
import { candidatesFromNativeItr } from "./files";
import { uploadRecords } from "./upload";

const createZip = vi.hoisted(() => vi.fn());
const backupSession = vi.hoisted(() => vi.fn());
vi.mock("@capacitor/core", () => ({
  Capacitor: {
    getPlatform: () => "android",
    convertFileSrc: (uri: string) => uri.replace("file://", "https://localhost/_capacitor_file_"),
  },
  registerPlugin: () => ({ createZip, backupSession }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  createZip.mockReset();
  backupSession.mockReset();
});

it("기기 백업에 실패하면 서버나 압축 플러그인을 호출하지 않는다", async () => {
  backupSession.mockRejectedValueOnce(new Error("백업 실패"));
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  const records = candidatesFromNativeItr({
    sessionId: "usb",
    files: [{ name: "a.txt", relativePath: "DATA/a.txt", size: 23, fileId: "a", lastModified: 1 }],
  });
  await expect(uploadRecords(
    { serverUrl: "https://etas.example", deviceName: "1234", defaultAccountId: "car", token: "local", transmitEnabled: true },
    { id: "car", alias: "car", etasUser: "local", createdAt: "", updatedAt: "revision", deviceType: "ITR_100L" },
    records, vi.fn(),
  )).rejects.toThrow("백업 실패");
  expect(createZip).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
});

it("백업 중 세션이 만료되면 압축과 서버 요청을 시작하지 않는다", async () => {
  const controller = new AbortController();
  backupSession.mockImplementationOnce(async () => {
    controller.abort();
    return { backupId: "backup", size: 123 };
  });
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  const records = candidatesFromNativeItr({
    sessionId: "usb",
    files: [{ name: "a.txt", relativePath: "DATA/a.txt", size: 23, fileId: "a", lastModified: 1 }],
  });
  await expect(uploadRecords(
    { serverUrl: "https://etas.example", deviceName: "driver", defaultAccountId: "car", token: "local", transmitEnabled: true },
    { id: "car", alias: "car", etasUser: "local", createdAt: "", updatedAt: "revision", deviceType: "ITR_100L" },
    records, vi.fn(), vi.fn(), controller.signal,
  )).rejects.toMatchObject({ name: "AbortError" });
  expect(createZip).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
});

it("Android는 중복을 제외한 파일 ID로 압축하고 앱 캐시의 ZIP 한 개만 서버에 전달한다", async () => {
  const zip = new Uint8Array([80, 75, 3, 4]);
  backupSession.mockResolvedValue({ backupId: "report", size: zip.length });
  createZip.mockResolvedValue({ uri: "file:///cache/DATA.zip", size: zip.length, fileCount: 2 });
  const request = vi.fn()
    .mockResolvedValueOnce(new Response(zip))
    .mockResolvedValueOnce(Response.json({ id: "request", state: "RECEIVED" }));
  vi.stubGlobal("fetch", request);
  const records = candidatesFromNativeItr({
    sessionId: "usb",
    files: ["가.TXT", "가.TXT", "나.TXT"].map((name, index) => ({
      fileId: String(index), relativePath: "DATA/" + index + "/" + name, name, size: 1, lastModified: 0,
      sha256: (index === 2 ? "1" : "0").repeat(64),
    })),
  });
  await uploadRecords(
    { serverUrl: "https://etas.example", deviceName: "1234", defaultAccountId: "car", token: "local", transmitEnabled: true },
    { id: "car", alias: "car", etasUser: "local", createdAt: "", updatedAt: "revision", deviceType: "ITR_100L" },
    records, vi.fn(),
  );
  expect(backupSession).toHaveBeenCalledWith({ sessionId: "usb", fileIds: ["0", "1", "2"] });
  expect(backupSession).toHaveBeenCalledBefore(createZip);
  expect(createZip).toHaveBeenCalledWith({ sessionId: "usb", fileIds: ["0", "2"], deviceType: "ITR_100L" });
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[0][0]).toBe("https://localhost/_capacitor_file_/cache/DATA.zip");
  const [url, init] = request.mock.calls[1];
  expect(url).toBe("https://etas.example/v1/itr-archives");
  expect(init.body.get("mode")).toBe("TRANSMIT");
  expect(init.body.get("accountUpdatedAt")).toBe("revision");
  const posted = init.body.get("file") as File;
  expect(posted.name).toBe("DATA.zip");
  expect(new Uint8Array(await posted.arrayBuffer())).toEqual(zip);
});

it("Android에서 GNC 공단 TXT 한 개도 기기에서 압축해 GNC 묶음으로 접수한다", async () => {
  const name = "20260101-테스트-S-01-0000000.txt";
  const records = candidatesFromNativeItr({
    sessionId: "usb",
    files: [{ name, relativePath: "USB/성공/" + name, size: 100, fileId: "one", lastModified: 1, sha256: "a".repeat(64) }],
  }, "GNC_2000");
  backupSession.mockResolvedValue({ backupId: "backup", size: 4 });
  createZip.mockResolvedValue({ uri: "file:///cache/GNC.zip", size: 4, fileCount: 1 });
  const request = vi.fn()
    .mockResolvedValueOnce(new Response(new Uint8Array([80, 75, 3, 4])))
    .mockResolvedValueOnce(Response.json({ id: "request", state: "RECEIVED" }));
  vi.stubGlobal("fetch", request);
  await uploadRecords(
    { serverUrl: "https://etas.example", deviceName: "driver", defaultAccountId: "car", token: "local", transmitEnabled: false },
    { id: "car", alias: "car", etasUser: "local", createdAt: "", updatedAt: "revision", deviceType: "GNC_2000" },
    records, vi.fn(),
  );
  expect(backupSession).toHaveBeenCalledBefore(createZip);
  expect(createZip).toHaveBeenCalledWith({ sessionId: "usb", fileIds: ["one"], deviceType: "GNC_2000" });
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[0][0]).toBe("https://localhost/_capacitor_file_/cache/GNC.zip");
  const [url, init] = request.mock.calls[1];
  expect(url).toBe("https://etas.example/v1/gnc-archives");
  expect(init.body.get("file").name).toBe("GNC.zip");
  expect(init.body.get("mode")).toBe("VALIDATE_ONLY");
});
