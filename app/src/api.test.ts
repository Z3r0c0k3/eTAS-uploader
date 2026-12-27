import { afterEach, describe, expect, it, vi } from "vitest";

import { login, logout, listAccounts, normalizeServerUrl, submitRecords } from "./api";

const credentials = {
  serverUrl: "https://etas.example/", username: " Driver ", password: " test-password ",
  privacyVersion: "v1", locationTermsVersion: "v2",
};

describe("앱 로그인", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("아이디만 정규화하고 동의 버전과 원래 비밀번호를 로그인에만 보낸다", async () => {
    const session = { device: { name: "driver", id: "d1", createdAt: "today" }, token: "new-token" };
    const request = vi.fn().mockResolvedValueOnce(Response.json(session))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", request);
    expect(await login(credentials)).toEqual(session);
    const [url, init] = request.mock.calls[0];
    expect(url).toBe("https://etas.example/v1/auth/login");
    expect(init).toMatchObject({ redirect: "error", cache: "no-store", method: "POST" });
    expect(JSON.parse(init.body)).toEqual({
      username: "driver", password: " test-password ",
      privacyAccepted: true, locationAccepted: true, privacyVersion: "v1", locationTermsVersion: "v2",
    });
    await logout(credentials.serverUrl, session.token);
    expect(request.mock.calls[1]).toEqual(["https://etas.example/v1/auth/logout", expect.objectContaining({
      method: "POST", body: "{}", headers: { authorization: "Bearer new-token", "content-type": "application/json" },
    })]);
  });

  it.each(["http://etas.example", "http://localhost.example", "http://localhost@etas.example",
    "https://user@etas.example", "https://etas.example?bad=1", "file:///tmp"])(
    "비밀번호와 저장된 토큰을 안전하지 않은 주소로 보내지 않는다 (%s)", async serverUrl => {
      const request = vi.fn();
      vi.stubGlobal("fetch", request);
      await expect(login({ ...credentials, serverUrl })).rejects.toMatchObject({ code: "INVALID_SERVER_URL" });
      await expect(listAccounts(serverUrl, "cached")).rejects.toMatchObject({ code: "INVALID_SERVER_URL" });
      expect(request).not.toHaveBeenCalled();
    },
  );

  it("개발 환경의 로컬 HTTP 주소를 허용한다", () => {
    expect(normalizeServerUrl("http://localhost:3000/")).toBe("http://localhost:3000");
  });
});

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
