import "fake-indexeddb/auto";
import { unzipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";
import { candidatesFrom } from "./files";
import { openBackup } from "./backup";
import type { Account, AppSettings } from "./types";
import { packageRecords, UploadFailure, uploadRecords } from "./upload";

const settings: AppSettings = {
  serverUrl: "https://etas.example", token: "test", deviceName: "0000",
  transmitEnabled: false, defaultAccountId: "vehicle",
};
const account: Account = {
  id: "vehicle", deviceType: "ITR_100L", alias: "A", etasUser: "test", createdAt: "", updatedAt: "",
};
function record(path: string, contents: BlobPart) {
  const file = new File([contents], path.split("/").pop()!);
  Object.defineProperty(file, "webkitRelativePath", { value: path });
  return file;
}

afterEach(() => vi.unstubAllGlobals());

describe("자동 제출", () => {
  it("DTR 일부 접수 후 실패하면 해당 요청의 모든 원본을 담은 백업과 제한된 오류 정보만 남긴다", async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(Response.json({ id: "first", state: "RECEIVED" }))
      .mockResolvedValueOnce(Response.json({ error: { code: "ACCOUNT_CHANGED", message: "sensitive" } }, { status: 409 }));
    vi.stubGlobal("fetch", request);
    const records = candidatesFrom([record("a/one.dtr", "a".repeat(70)), record("b/one.dtr", "b".repeat(70))]);
    const accepted = vi.fn();
    const error = await uploadRecords(settings, { ...account, deviceType: "ECO_DTG_1000" }, records, vi.fn(), accepted)
      .catch(caught => caught);
    expect(accepted).toHaveBeenCalledWith({ id: "first", state: "RECEIVED" });
    expect(error).toBeInstanceOf(UploadFailure);
    expect(request).toHaveBeenCalledTimes(2);
    expect(error.info).toMatchObject({ status: 409, errorCode: "ACCOUNT_CHANGED", mode: "VALIDATE_ONLY" });
    expect(JSON.stringify(error.info)).not.toContain("sensitive");
    const zip = unzipSync(new Uint8Array(await (await openBackup(error.backup)).arrayBuffer()));
    expect(new TextDecoder().decode(zip["1/one.dtr"])).toBe("a".repeat(70));
    expect(new TextDecoder().decode(zip["2/one.dtr"])).toBe("b".repeat(70));
  });

  it("기기 인증 만료 원인을 보존해서 기존 세션 해제 흐름으로 전달한다", async () => {
    const request = vi.fn().mockResolvedValueOnce(Response.json({ error: { code: "INVALID_TOKEN" } }, { status: 401 }));
    vi.stubGlobal("fetch", request);
    const records = candidatesFrom([record("trip.txt", "one")], "ITR_100L");
    await expect(uploadRecords(settings, account, records, vi.fn())).rejects.toMatchObject({
      cause: { status: 401, code: "INVALID_TOKEN" },
    });
    expect(request).toHaveBeenCalledOnce();
  });

  it("하위 폴더의 한글 TXT와 같은 이름의 동일한 사본을 한 ZIP의 루트에 모은다", async () => {
    const records = candidatesFrom([
      record("DATA/2025/가.txt", "one"), record("DATA/2026/나.TXT", "two"),
      record("DATA/backup/나.TXT", "two"), record("DATA/hidden.dat", "binary"),
      record("DATA/._가.txt", "macOS"), record("DATA/.Trash/삭제.TXT", "trash"),
    ], "ITR_100L");
    const packed = await packageRecords(records, "ITR_100L");
    const entries = unzipSync(new Uint8Array(await packed.file.arrayBuffer()));
    expect(Object.keys(entries)).toEqual(["가.txt", "나.TXT"]);
    expect(new TextDecoder().decode(entries["나.TXT"])).toBe("two");
    expect((await packageRecords(records.reverse(), "ITR_100L")).key).toBe(packed.key);
    expect(packed.key).toMatch(/^[a-f0-9]{64}$/);
  });

  it("이름이 같고 내용이 다른 파일은 덮어쓰거나 일부만 전송하지 않는다", async () => {
    const files = candidatesFrom([record("a/A.txt", "1"), record("b/a.TXT", "2")], "ITR_100L");
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    await expect(uploadRecords(settings, account, files, vi.fn())).rejects.toThrow("서로 달라요");
    expect(request).not.toHaveBeenCalled();
  });

  it("GNC 공단 TXT는 루트·성공·오류 폴더에서 모아 원본 바이트를 유지한 ZIP 한 개로 보낸다", async () => {
    const request = vi.fn().mockResolvedValue(Response.json({ id: "record", state: "RECEIVED" }));
    vi.stubGlobal("fetch", request);
    const files = ["USB/", "USB/성공/", "USB/오류/"].map((dir, i) => record(
      dir + "2026010" + (i + 1) + "-테스트-S-01-0000000." + (i === 1 ? "TXT" : "txt"),
      new Blob(["############GNC-2000", new Uint8Array([0xb0, 0xa1, i, 13, 10])]),
    ));
    const records = candidatesFrom([
      ...files, record("USB/분석결과.xlsx", "sheet"), record("USB/배차정보.xlsx", "sheet"),
      record("USB/오류/memo.txt", "private"), record("USB/.trash/" + files[0].name, "old"),
    ], "GNC_2000");
    expect(records.map(item => item.relativePath)).toEqual(files.map(file => file.webkitRelativePath));
    await uploadRecords(settings, { ...account, deviceType: "GNC_2000" }, records, vi.fn());
    expect(request).toHaveBeenCalledOnce();
    const [url, init] = request.mock.calls[0];
    expect(url).toBe(settings.serverUrl + "/v1/gnc-archives");
    const posted = init.body.get("file") as File;
    expect(posted.name).toBe("GNC.zip");
    const entries = unzipSync(new Uint8Array(await posted.arrayBuffer()));
    expect(Object.keys(entries)).toEqual(files.map(file => file.name));
    for (const file of files) expect(entries[file.name]).toEqual(new Uint8Array(await file.arrayBuffer()));
    expect((await packageRecords(records.reverse(), "GNC_2000")).key).toBe(init.body.get("idempotencyKey"));
  });

  it("GNC 공단 TXT의 헤더가 다르거나 D20이 섞이면 일부만 제출하지 않는다", async () => {
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    const gnc = { ...account, deviceType: "GNC_2000" } as const;
    const good = record("20260101-테스트-S-01-0000000.txt", "############GNC-2000\r\n");
    const bad = record("20260102-테스트-S-01-0000000.txt", "############ITR-100L");
    const send = (files: File[]) => uploadRecords(settings, gnc, candidatesFrom(files, gnc.deviceType), vi.fn());
    await expect(send([good, bad])).rejects.toThrow("헤더");
    await expect(send([good, record("MASTER.D20", "raw")])).rejects.toThrow("따로 선택");
    await expect(send([record("USB/memo.txt", "private")])).rejects.toThrow("찾지 못했어요");
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    ["ITR_100L", ["DATA/A/1.txt", "DATA/B/2.txt"], "itr-archives", "DATA.zip"],
    ["GNC_2000", ["MASTER.D20", "CASPOM01.d20"], "gnc-archives", "GNC.zip"],
    ["GNC_2000", ["원본.D20"], "submissions", "원본.D20"],
    ["ECO_DTG_1000", ["drive.dtr"], "submissions", "drive.dtr"],
  ] as const)("장치 %s의 파일을 한 요청으로 접수하고 결과를 조회하지 않는다", async (deviceType, names, route, name) => {
    const request = vi.fn().mockResolvedValue(Response.json({ id: "record", state: "RECEIVED" }, { status: 202 }));
    vi.stubGlobal("fetch", request);
    const records = candidatesFrom(names.map((path, i) => record(path, String(i).repeat(72))), deviceType);
    await uploadRecords(settings, { ...account, deviceType }, records, vi.fn());
    expect(request).toHaveBeenCalledTimes(1);
    const [url, init] = request.mock.calls[0];
    expect(url).toBe(settings.serverUrl + "/v1/" + route);
    expect(init.method).toBe("POST");
    expect(init.body.get("file").name).toBe(name);
    expect(init.body.get("idempotencyKey")).toMatch(/^[a-f0-9]{64}$/);
    expect(init.body.get("mode")).toBe("VALIDATE_ONLY");
  });

  it("이미 문제가 확인된 작업을 다시 접수했다고 표시하지 않는다", async () => {
    const request = vi.fn().mockResolvedValue(Response.json({ id: "record", state: "STALLED" }));
    vi.stubGlobal("fetch", request);
    const records = candidatesFrom([record("trip.D20", "binary")], "GNC_2000");
    await expect(uploadRecords(settings, { ...account, deviceType: "GNC_2000" }, records, vi.fn()))
      .rejects.toThrow("업로드 내역에서 처리 상태");
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("단일 D20의 이름에 따라 변환 역할이 달라질 수 있어 내용만으로 중복 처리하지 않는다", async () => {
    const request = vi.fn().mockImplementation(async () => Response.json({ id: "record", state: "RECEIVED" }));
    vi.stubGlobal("fetch", request);
    for (const name of ["MASTER.D20", "trip.d20", "Trip.D20"]) {
      await uploadRecords(settings, { ...account, deviceType: "GNC_2000" },
        candidatesFrom([record(name, "same")], "GNC_2000"), vi.fn());
    }
    const keys = request.mock.calls.map(([, init]) => init.body.get("idempotencyKey"));
    expect(keys[0]).not.toBe(keys[1]);
    expect(keys[1]).toBe(keys[2]);
  });

  it("세션 만료로 요청을 중단하면 재시도하거나 다음 파일을 보내지 않는다", async () => {
    const controller = new AbortController();
    const request = vi.fn(async (_url: string, init: RequestInit) => {
      controller.abort();
      throw init.signal?.reason;
    });
    vi.stubGlobal("fetch", request);
    const records = candidatesFrom(["a", "b"].map(name => record(name + ".dtr", name.repeat(72))), "ECO_DTG_1000");
    const accepted = vi.fn();
    await expect(uploadRecords(settings, { ...account, deviceType: "ECO_DTG_1000" }, records, vi.fn(), accepted,
      controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][1].signal).toBe(controller.signal);
    expect(accepted).not.toHaveBeenCalled();
  });

  it("전송 설정과 동일 접수 키를 재시도에서도 유지한다", async () => {
    const request = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(
      Response.json({ id: "record", state: "RECEIVED" }, { status: 202 }),
    );
    vi.stubGlobal("fetch", request);
    const records = candidatesFrom([record("trip.D20", "binary")], "GNC_2000");
    await uploadRecords({ ...settings, transmitEnabled: true }, { ...account, deviceType: "GNC_2000" }, records, vi.fn());
    expect(request).toHaveBeenCalledTimes(2);
    const payloads = request.mock.calls.map(([, init]) => init.body);
    expect(payloads[0].get("mode")).toBe("TRANSMIT");
    expect(payloads[0].get("idempotencyKey")).toEqual(payloads[1].get("idempotencyKey"));
  });
});

it("DTR 일괄 전송 도중 중단돼도 이미 접수한 항목과 즉시 완료된 결과를 순서대로 알려준다", async () => {
  const request = vi.fn().mockResolvedValueOnce(Response.json({ id: "first", state: "RECEIVED" }))
    .mockResolvedValueOnce(Response.json({ id: "second", state: "SUCCESS" }))
    .mockResolvedValueOnce(Response.json({ id: "third", state: "FAILED" }));
  vi.stubGlobal("fetch", request);
  const records = candidatesFrom(["a", "b", "c"].map(name => record(name + ".dtr", name.repeat(72))), "ECO_DTG_1000");
  const accepted = vi.fn();
  await expect(uploadRecords({ ...settings, transmitEnabled: true }, { ...account, deviceType: "ECO_DTG_1000" },
    records, vi.fn(), accepted)).rejects.toThrow("업로드 내역에서 처리 상태");
  expect(accepted.mock.calls.map(([receipt]) => receipt.id)).toEqual(["first", "second", "third"]);
});
