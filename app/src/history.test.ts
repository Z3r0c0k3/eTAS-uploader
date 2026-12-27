import { afterEach, describe, expect, it, vi } from "vitest";
import { getOfficialResult, getSubmission, listSubmissions, registerNotificationToken, revokeNotificationToken } from "./api";
import { countsFor, guidance, officialRows, stateOf, summaryOf } from "./history";
import type { AppSettings, Submission } from "./types";

const settings: AppSettings = {
  serverUrl: "https://etas.example/", token: "session", defaultAccountId: "car", deviceName: "driver", transmitEnabled: true,
};
const success: Submission = {
  id: "job-1", mode: "TRANSMIT", state: "SUCCESS", deviceType: "ITR_100L", accountAlias: "fleet",
  originalFileName: "DATA.zip", fileCount: 11, size: 123, createdAt: "", updatedAt: "",
};

describe("서버 조회와 알림 등록", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("저장된 인증 정보는 같은 서버의 내역 및 알림 경로에만 보낸다", async () => {
    const official = { status: "available", rows: [[{ label: "운행 건수", value: "11" }]] };
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ items: [success] }))
      .mockResolvedValueOnce(Response.json(success))
      .mockResolvedValueOnce(Response.json(official))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetcher);
    expect(await listSubmissions(settings)).toEqual([success]);
    expect(await getSubmission(settings, success.id)).toEqual(success);
    expect(await getOfficialResult(settings, success.id)).toEqual(official);
    await registerNotificationToken(settings, "push-token");
    await revokeNotificationToken(settings);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      "https://etas.example/v1/submissions?limit=100",
      "https://etas.example/v1/submissions/job-1",
      "https://etas.example/v1/submissions/job-1/official-result",
      "https://etas.example/v1/notifications/device",
      "https://etas.example/v1/notifications/device",
    ]);
    for (const [, init] of fetcher.mock.calls) {
      expect(init).toMatchObject({ headers: { authorization: "Bearer session" }, redirect: "error", cache: "no-store" });
    }
    expect(fetcher.mock.calls[3][1]).toMatchObject({ method: "PUT", body: JSON.stringify({ token: "push-token" }) });
    expect(fetcher.mock.calls[4][1].method).toBe("DELETE");
  });

  it("다른 접수 건이나 잘못된 딥 링크를 표시하지 않는다", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json(success));
    vi.stubGlobal("fetch", fetcher);
    for (const id of ["", "..", "../admin", "abc?x=1", "https://example.test"]) {
      await expect(getOfficialResult(settings, id)).rejects.toThrow("접수 번호");
    }
    await expect(listSubmissions({ ...settings, serverUrl: "http://etas.example" })).rejects.toThrow("HTTPS");
    expect(fetcher).not.toHaveBeenCalled();
    await expect(getSubmission(settings, "job-2")).rejects.toThrow("일치");
  });
});

describe("제출 상태와 건수 해석", () => {
  it("검사와 전송 건수를 합치지 않고 일부 누락과 거부를 표시한다", () => {
    const item: Submission = { ...success, validation: { total: 13, transferable: 11, rejected: 2 },
      transmission: { total: 11, succeeded: 10 } };
    expect(countsFor(item).partial).toBe(true);
    expect(summaryOf(item)).toBe("성공 10건 · 실패 미확인 · 전송 불가 2건");
    expect(stateOf(item).tone).toBe("mixed");
    expect(summaryOf({ ...item, state: "READY_TO_TRANSMIT" })).toBe("전송 가능 11건 · 전송 불가 2건");
  });

  it("영으로 초기화된 전송 통계와 잘못된 값을 확인된 결과로 간주하지 않는다", () => {
    expect(countsFor({ ...success, transmission: { total: 0, succeeded: 0, failed: 0 } }).transmission).toBeNull();
    expect(summaryOf({ ...success, transmission: { total: 11, succeeded: -1, failed: NaN } })).toContain("성공 미확인");
    expect(guidance({ ...success, state: "FAILED", errorCode: "ETAS_TRANSMIT_TIMEOUT" })).toContain("공단 내역을 확인");
    expect(stateOf({ ...success, state: "STALLED" }).tone).toBe("failed");
    expect(stateOf({ ...success, state: "READY_TO_TRANSMIT" }).label).toBe("검사 완료");
  });

  it("공단 결과 행 경계를 유지하고 링크, 태그, 민감한 값과 대기 중인 데이터를 표시하지 않는다", () => {
    const rows = [
      [{ label: " 운행 ", value: "1" }, { label: "링크", value: "https://example.test" }],
      [{ label: "운행", value: "2" }, { label: "비밀번호", value: "hidden" }],
      [{ label: "<a>", value: "tag" }],
    ];
    expect(officialRows({ status: "available", rows })).toEqual([
      [{ label: "운행", value: "1" }], [{ label: "운행", value: "2" }],
    ]);
    for (const status of ["pending", "expired", "unavailable"] as const) expect(officialRows({ status, rows })).toEqual([]);
  });
});

it("공단의 수치 항목에만 천 단위 구분과 건 단위를 붙인다", () => {
  const rows = [[
    { label: "전체자료", value: "13123" }, { label: "전송제외(실패)", value: "1" },
    { label: "전송완료", value: "13,122건" }, { label: "접수일시", value: "20261220102501" },
    { label: "분석상태", value: "01" },
  ]];
  expect(officialRows({ status: "available", rows })).toEqual([[
    { label: "전체 자료", value: "13,123건" }, { label: "전송 제외(실패)", value: "1건" },
    { label: "전송 완료", value: "13,122건" }, { label: "접수 일시", value: "20261220102501" },
    { label: "분석 상태", value: "01" },
  ]]);
});
