import { afterEach, describe, expect, it, vi } from "vitest";

import { submitRecords } from "./api";

describe("API 오류 처리", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("배포 전 ITR 경로의 404를 사용자가 이해할 수 있게 안내한다", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
      JSON.stringify({
        message: "Route POST:/v1/itr-archives not found",
        error: "Not Found",
        statusCode: 404,
      }),
      { status: 404, headers: { "content-type": "application/json" } },
    )));

    const request = submitRecords("https://etas.example", "token", "account", "TRANSMIT", new File(["zip"], "DATA.zip"), "key", "itr-archives");

    await expect(request).rejects.toMatchObject({
      status: 404,
      code: "ITR_API_NOT_DEPLOYED",
      message: "서버에 ITR 폴더 제출 기능이 아직 배포되지 않았습니다. 백엔드를 업데이트해주세요.",
    });
  });

  it("Fastify 최상위 오류 메시지도 보존한다", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ message: "요청 데이터가 올바르지 않습니다", statusCode: 400 }),
      { status: 400, headers: { "content-type": "application/json" } },
    )));

    const request = submitRecords("https://etas.example", "token", "account", "TRANSMIT", new File(["zip"], "DATA.zip"), "key", "itr-archives");

    await expect(request).rejects.toMatchObject({
      status: 400,
      code: "REQUEST_FAILED",
      message: "요청 데이터가 올바르지 않습니다",
    });
  });
});
