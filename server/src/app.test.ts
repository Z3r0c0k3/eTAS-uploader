import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { gunzipSync } from "node:zlib";
import { zipSync } from "fflate";

import { generateTotpSecret, hashAdminPassword, totpCode } from "./admin-auth.js";
import { hashAppPassword } from "./app-auth.js";
import { LOCATION_TERMS_VERSION, PRIVACY_VERSION } from "./privacy-pages.js";
import { buildApp } from "./app.js";
import type { ServerConfig } from "./config.js";
import { SecretBox, hashToken } from "./crypto.js";
import { AppDatabase } from "./database.js";
import type { AgentPort, DeviceType } from "./domain.js";
import { TelegramUploadErrorNotifier, type UploadErrorNotifier } from "./telegram.js";
import { SubmissionWorker } from "./worker.js";

class FakeAgent implements AgentPort {
  uploaded: Array<{ filePath: string; remoteFileName?: string }> = [];
  uploadedItrArchives: Array<{ filePath: string; remoteFileName?: string }> = [];
  submitted: Array<Record<string, unknown>> = [];
  healthReply: Record<string, unknown> = { ok: true, version: "test" };
  healthError?: Error;

  async uploadDtr(filePath: string, remoteFileName?: string): Promise<Record<string, unknown>> {
    this.uploaded.push({ filePath, remoteFileName });
    return { file_name: remoteFileName, size: 4, sha256: "HASH" };
  }

  async uploadItrArchive(
    filePath: string,
    remoteFileName?: string,
  ): Promise<Record<string, unknown>> {
    this.uploadedItrArchives.push({ filePath, remoteFileName });
    return { file_name: remoteFileName, size: 4, sha256: "HASH" };
  }

  async submitJob(job: Record<string, unknown>): Promise<Record<string, unknown>> {
    this.submitted.push(job);
    return {
      accepted: true,
      job_id: job.jobId,
      state: "SUCCESS",
      outputs: [{ name: "result.TXT", size: 100 }],
      validation: { total: 1, transferable: 1, rejected: 0 },
      transmission: {
        total: 10,
        succeeded: 10,
        failed: 0,
        result_form_json: JSON.stringify({
          action: "https://etas.kotsa.or.kr/cs/linkapi/open.do",
          fields: {
            secure_Key: "secret-token",
            enterp_Code: "0000000000",
            enterp_Name: "가상운수",
            req_pageCode: "result",
            req_appCode: "client",
          },
        }),
      },
    };
  }

  async getJob(jobId: string): Promise<Record<string, unknown>> {
    return { accepted: true, job_id: jobId, state: "SUCCESS" };
  }

  async health(): Promise<Record<string, unknown>> {
    if (this.healthError) throw this.healthError;
    return this.healthReply;
  }

  close(): void {}
}

test("Health API가 Windows 에이전트의 실제 연결 상태를 반영", async (context) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "etas-health-"));
  const agent = new FakeAgent();
  const app = await buildApp(testConfig(dataDir), { agent, workerEnabled: false });
  context.after(async () => {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const healthy = await app.inject({ method: "GET", url: "/health" });
  assert.equal(healthy.statusCode, 200);
  assert.deepEqual(healthy.json(), {
    ok: true,
    agent: { ok: true, version: "test" },
  });

  const ready = await app.inject({ method: "GET", url: "/ready" });
  assert.equal(ready.statusCode, 200);
  assert.equal(ready.json().agent.ok, true);

  agent.healthError = new Error("Windows agent unavailable");

  const degraded = await app.inject({ method: "GET", url: "/health" });
  assert.equal(degraded.statusCode, 200);
  assert.equal(degraded.json().ok, true);
  assert.equal(degraded.json().agent.ok, false);
  assert.match(degraded.json().agent.error, /Windows agent unavailable/);

  const unavailable = await app.inject({ method: "GET", url: "/ready" });
  assert.equal(unavailable.statusCode, 503);
  assert.equal(unavailable.json().ok, false);
  assert.match(unavailable.json().error, /Windows agent unavailable/);
});

test("법정 고지 운영자 정보가 비어 있으면 준비 상태와 로그인을 차단", async (context) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "etas-legal-gate-"));
  const config = testConfig(dataDir);
  config.legal.operatorName = "";
  const app = await buildApp(config, { agent: new FakeAgent(), workerEnabled: false });
  context.after(async () => {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const ready = await app.inject({ method: "GET", url: "/ready" });
  assert.equal(ready.statusCode, 503);
  assert.deepEqual(ready.json().legal.missing, ["operatorName"]);

  const registration = await app.inject({
    method: "POST",
    url: "/v1/auth/login",
    payload: loginPayload(),
  });
  assert.equal(registration.statusCode, 503);
  assert.equal(registration.json().error.code, "LEGAL_PROFILE_REQUIRED");
});

test("Windows 전송구간이 평문 gRPC이면 출시 준비와 로그인을 차단", async (context) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "etas-mtls-gate-"));
  const config = testConfig(dataDir);
  config.agentInsecure = true;
  const app = await buildApp(config, { agent: new FakeAgent(), workerEnabled: false });
  context.after(async () => {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const ready = await app.inject({ method: "GET", url: "/ready" });
  assert.equal(ready.statusCode, 503);
  assert.deepEqual(ready.json().legal.missing, ["agentMtls"]);
  const privacy = await app.inject({ method: "GET", url: "/v1/privacy/config" });
  assert.equal(privacy.json().legalReady, false);

  const registration = await app.inject({
    method: "POST",
    url: "/v1/auth/login",
    payload: loginPayload(),
  });
  assert.equal(registration.statusCode, 503);
  assert.equal(registration.json().error.code, "LEGAL_PROFILE_REQUIRED");
});

test("가입·제품 키 발급·문의 접수를 공개하지 않고 개인정보 안내를 제공한다", async (context) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "etas-public-"));
  const app = await buildApp(testConfig(dataDir), {
    agent: new FakeAgent(),
    workerEnabled: false,
  });
  context.after(async () => {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const home = await app.inject({ method: "GET", url: "/" });
  assert.equal(home.statusCode, 200);
  assert.match(home.body, /운행기록 제출/);
  assert.doesNotMatch(home.body, /제품 키|product-key/);
  assert.match(home.body, /width=device-width/);
  assert.equal(home.body.includes('href="/admin"'), false);
  assert.match(String(home.headers["content-security-policy"]), /frame-ancestors 'none'/);

  for (const url of ["/product-key", "/product-key/help"]) {
    assert.equal((await app.inject({ method: "GET", url })).statusCode, 404);
  }
  for (const url of [
    "/v1/public/payment-orders", "/v1/auth/signup", "/v1/devices/register",
    "/v1/admin/registration-keys", "/v1/admin/product-keys", "/admin/api/product-keys",
  ]) {
    assert.equal((await app.inject({ method: "POST", url, payload: {} })).statusCode, 404);
  }

  assert.doesNotMatch(home.body, /\/contact|서비스 문의|문의하기/);
  assert.equal((await app.inject({ method: "GET", url: "/contact" })).statusCode, 404);
  assert.equal((await app.inject({ method: "POST", url: "/v1/public/inquiries",
    payload: { type: "SUPPORT", privacyConsent: "yes" } })).statusCode, 404);

  const privacy = await app.inject({ method: "GET", url: "/privacy" });
  assert.equal(privacy.statusCode, 200);
  assert.match(privacy.body, /개인정보처리방침/);
  assert.match(privacy.body, /최대 150일/);
  assert.match(privacy.body, /원본은 작업 종료 즉시 파기/);
  assert.match(privacy.body, /운전자 또는 차주와 직접 이용계약/);
  assert.equal(privacy.body.includes("DIRECT_CONTROLLER"), false);
  const location = await app.inject({ method: "GET", url: "/location-terms" });
  assert.equal(location.statusCode, 200);
  assert.match(location.body, /개인위치정보 처리 안내/);
  const privacyConfig = await app.inject({ method: "GET", url: "/v1/privacy/config" });
  assert.equal(privacyConfig.json().legalReady, true);
  assert.equal(privacyConfig.json().privacyVersion, PRIVACY_VERSION);
  assert.equal(privacyConfig.json().locationTermsVersion, LOCATION_TERMS_VERSION);

});

test("구버전 문의는 만료된 기록만 정리하고 새 설치에는 문의 테이블을 만들지 않는다", async (context) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "etas-retention-"));
  context.after(() => rm(dataDir, { recursive: true, force: true }));
  const file = path.join(dataDir, "test.sqlite");
  new AppDatabase(file).close();
  const raw = new DatabaseSync(file);
  assert.equal(raw.prepare("SELECT 1 FROM sqlite_master WHERE name='inquiries'").get(), undefined);
  raw.exec("CREATE TABLE inquiries (created_at TEXT); INSERT INTO inquiries VALUES ('2000-01-01');");
  raw.prepare("INSERT INTO inquiries VALUES (?)").run(new Date().toISOString());
  const db = new AppDatabase(file);
  try {
    assert.equal(raw.prepare("SELECT count(*) AS n FROM inquiries").get()?.n, 1);
    assert.equal(db.listAdminTables().some(t => t.name === "inquiries"), false);
  } finally {
    db.close();
    raw.close();
  }
});

test("로그인 실패가 반복되면 같은 ID의 다른 IP 시도도 제한하고 업로드는 인증을 요구한다", async (context) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "etas-login-limit-"));
  const app = await buildApp(testConfig(dataDir), { agent: new FakeAgent(), workerEnabled: false });
  context.after(async () => {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  for (const url of ["/v1/submissions", "/v1/itr-archives", "/v1/gnc-archives", "/v1/accounts"]) {
    assert.equal((await app.inject({ method: "POST", url, payload: {} })).statusCode, 401);
  }
  for (let i = 0; i < 8; i++) {
    const denied = await app.inject({ method: "POST", url: "/v1/auth/login", payload: loginPayload() });
    assert.equal(denied.statusCode, 401);
  }
  const limited = await app.inject({
    method: "POST", url: "/v1/auth/login", remoteAddress: "192.0.2.5", payload: loginPayload("DRIVER"),
  });
  assert.equal(limited.statusCode, 429);
  assert.equal(limited.json().error.code, "LOGIN_RATE_LIMITED");
  await provision(dataDir, "another");
  assert.equal((await app.inject({
    method: "POST", url: "/v1/auth/login", payload: loginPayload("another"),
  })).statusCode, 200);
});

test("관리자 경로는 허용된 내부 IP에서만 응답", async (context) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "etas-admin-network-"));
  const config = testConfig(dataDir);
  config.trustedProxyCidrs = ["192.0.2.10/32"];
  const app = await buildApp(config, { agent: new FakeAgent(), workerEnabled: false });
  context.after(async () => {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const publicClient = await app.inject({
    method: "GET",
    url: "/admin",
    remoteAddress: "203.0.113.9",
  });
  assert.equal(publicClient.statusCode, 404);

  const proxiedPublicClient = await app.inject({
    method: "GET",
    url: "/admin",
    remoteAddress: "192.0.2.10",
    headers: { "x-forwarded-for": "203.0.113.9" },
  });
  assert.equal(proxiedPublicClient.statusCode, 404);

  const proxiedInternalClient = await app.inject({
    method: "GET",
    url: "/admin",
    remoteAddress: "192.0.2.10",
    headers: { "x-forwarded-for": "192.0.2.20" },
  });
  assert.equal(proxiedInternalClient.statusCode, 503);
});

test("Caddy HTTPS 관리자 로그인에는 Secure 쿠키를 유지", async (context) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "etas-admin-https-"));
  const totpSecret = generateTotpSecret();
  const config = testConfig(dataDir);
  config.adminPasswordHash = hashAdminPassword("admin-https-password", Buffer.alloc(16, 6));
  config.adminTotpSecret = totpSecret;
  config.trustedProxyCidrs = ["192.0.2.10/32"];
  const app = await buildApp(config, { agent: new FakeAgent(), workerEnabled: false });
  context.after(async () => {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const login = await app.inject({
    method: "POST",
    url: "/admin/login",
    remoteAddress: "192.0.2.10",
    headers: {
      "x-forwarded-for": "192.0.2.20",
      "x-forwarded-proto": "https",
    },
    payload: {
      password: "admin-https-password",
      totp: totpCode(totpSecret),
    },
  });
  assert.equal(login.statusCode, 200, login.body);
  assert.match(String(login.headers["set-cookie"]), /; Secure/);
});

test("/admin 비밀번호와 TOTP 로그인 후 허가한 사용자만 발급·중지·재설정", async (context) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "etas-admin-"));
  const totpSecret = generateTotpSecret();
  const config = testConfig(dataDir);
  config.adminPasswordHash = hashAdminPassword("admin-test-password", Buffer.alloc(16, 5));
  config.adminTotpSecret = totpSecret;
  const app = await buildApp(config, { agent: new FakeAgent(), workerEnabled: false });
  context.after(async () => {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const loginPage = await app.inject({ method: "GET", url: "/admin" });
  assert.equal(loginPage.statusCode, 200);
  assert.match(loginPage.body, /관리자 로그인/);
  assert.match(String(loginPage.headers["content-security-policy"]), /frame-ancestors 'none'/);
  assert.equal(loginPage.headers["cache-control"], "no-store");

  assert.equal((await app.inject({ method: "GET", url: "/admin/api/users" })).statusCode, 401);
  assert.equal((await app.inject({
    method: "POST", url: "/admin/api/users", payload: loginPayload(),
  })).statusCode, 401);

  const code = totpCode(totpSecret);
  const wrongLogin = await app.inject({
    method: "POST",
    url: "/admin/login",
    payload: { password: "wrong-password", totp: code },
  });
  assert.equal(wrongLogin.statusCode, 401);

  const login = await app.inject({
    method: "POST",
    url: "/admin/login",
    payload: { password: "admin-test-password", totp: code },
  });
  assert.equal(login.statusCode, 200, login.body);
  const cookieHeader = String(login.headers["set-cookie"]);
  assert.match(cookieHeader, /HttpOnly/);
  assert.doesNotMatch(cookieHeader, /; Secure/);
  assert.match(cookieHeader, /SameSite=Strict/);
  const sessionCookie = cookieHeader.split(";", 1)[0]!;

  const dashboard = await app.inject({
    method: "GET",
    url: "/admin",
    headers: { cookie: sessionCookie },
  });
  assert.match(dashboard.body, /서비스 통합 관리자/);
  assert.doesNotMatch(dashboard.body, /서비스 문의|inquiries/);
  assert.match(dashboard.body, /데이터베이스 관리/);
  const csrfToken = dashboard.body.match(/name="csrf-token" content="([A-Za-z0-9_-]+)"/)?.[1];
  assert.ok(csrfToken);

  assert.equal((await app.inject({ method: "GET", url: "/admin/api/inquiries",
    headers: { cookie: sessionCookie } })).statusCode, 404);
  assert.equal((await app.inject({ method: "DELETE", url: "/admin/api/inquiries/old",
    headers: { cookie: sessionCookie, "x-csrf-token": csrfToken } })).statusCode, 404);

  assert.match(dashboard.body, /create-user-form/);
  const headers = { cookie: sessionCookie, "x-csrf-token": csrfToken };
  const usersUrl = "/admin/api/users";
  const username = "Driver_7";
  const password = "  sample test only  ";
  const createUser = (payload: Record<string, unknown>) =>
    app.inject({ method: "POST", url: usersUrl, headers, payload });
  const loginUser = (name: string, value: string) =>
    app.inject({ method: "POST", url: "/v1/auth/login", payload: loginPayload(name, value) });
  const status = (value: string) =>
    app.inject({ method: "GET", url: "/v1/accounts", headers: { authorization: `Bearer ${value}` } });

  const noCsrf = await app.inject({
    method: "POST", url: usersUrl, headers: { cookie: sessionCookie }, payload: { username, password },
  });
  assert.equal(noCsrf.statusCode, 403);
  assert.equal((await createUser({ username: "a/b", password })).statusCode, 400);
  assert.equal((await createUser({ username, password: "short" })).statusCode, 400);
  const created = await createUser({ username, password });
  assert.equal(created.statusCode, 201, created.body);
  assert.equal(created.json().username, "driver_7");
  assert.equal(created.json().active, true);
  assert.doesNotMatch(created.body, /sample test|scrypt|password|token/i);
  assert.equal((await createUser({ username: "driver_7", password })).statusCode, 409);
  const url = usersUrl + "/" + created.json().id;
  const change = (payload: Record<string, unknown>) =>
    app.inject({ method: "PATCH", url, headers, payload });
  assert.equal((await change({ active: false, password })).statusCode, 400);
  assert.equal((await change({ active: "true" })).statusCode, 400);
  assert.equal((await app.inject({
    method: "PATCH", url, headers: { cookie: sessionCookie }, payload: { active: false },
  })).statusCode, 403);
  const wrong = await loginUser(username, password.trim());
  const unknown = await loginUser("missing", password);
  assert.equal(wrong.statusCode, 401);
  assert.equal(wrong.json().error.code, "INVALID_CREDENTIALS");
  assert.equal(unknown.body, wrong.body);
  const first = await loginUser(username.toUpperCase(), password);
  assert.equal(first.statusCode, 200, first.body);
  assert.equal(first.json().device.name, "driver_7");
  assert.equal(first.headers["cache-control"], "no-store");
  assert.equal((await status(first.json().token)).statusCode, 200);

  const list = await app.inject({ method: "GET", url: usersUrl, headers });
  assert.equal(list.json().items.length, 1);
  assert.ok(list.json().items[0].lastLoginAt);
  assert.deepEqual(list.json().unassignedDevices, []);
  assert.doesNotMatch(list.body, /sample test|scrypt|password|token/i);
  assert.equal((await change({ active: false })).json().active, false);
  assert.equal((await status(first.json().token)).statusCode, 401);
  assert.equal((await loginUser(username, password)).body, wrong.body);
  assert.equal((await change({ active: true })).json().active, true);
  assert.equal((await status(first.json().token)).statusCode, 401);
  const second = await loginUser(username, password);
  assert.equal(second.statusCode, 200);
  const replacement = "new sample credentials";
  assert.equal((await change({ password: replacement })).statusCode, 200);
  assert.equal((await status(second.json().token)).statusCode, 401);
  assert.equal((await loginUser(username, password)).body, wrong.body);
  const third = await loginUser(username, replacement);
  assert.equal(third.statusCode, 200);
  const signOut = await app.inject({
    method: "POST", url: "/v1/auth/logout",
    headers: { authorization: `Bearer ${third.json().token}` },
  });
  assert.equal(signOut.statusCode, 204);
  assert.equal((await status(third.json().token)).statusCode, 401);

  const databaseTables = await app.inject({
    method: "GET",
    url: "/admin/api/database/tables",
    headers: { cookie: sessionCookie },
  });
  assert.equal(databaseTables.statusCode, 200, databaseTables.body);
  assert.ok(databaseTables.json().items.some((item: { name: string }) => item.name === "devices"));

  assert.doesNotMatch(databaseTables.body, /app_users|inquiries/);
  const protectedTable = await app.inject({ method: "GET", url: "/admin/api/database/app_users", headers });
  assert.equal(protectedTable.statusCode, 400);

  const insertedDbRow = await app.inject({
    method: "POST",
    url: "/admin/api/database/devices",
    headers: { cookie: sessionCookie, "x-csrf-token": csrfToken },
    payload: {
      values: {
        id: "crud-device",
        name: "통합 CRUD 테스트",
        token_hash: hashToken("fixture-device"),
        created_at: new Date().toISOString(),
      },
    },
  });
  assert.equal(insertedDbRow.statusCode, 201, insertedDbRow.body);

  const dbPage = await app.inject({
    method: "GET",
    url: "/admin/api/database/devices?limit=50&offset=0",
    headers: { cookie: sessionCookie },
  });
  assert.equal(dbPage.statusCode, 200, dbPage.body);
  assert.equal(dbPage.json().primaryKey, "id");
  assert.ok(dbPage.json().rows.some((item: { id: string }) => item.id === "crud-device"));

  const updatedDbRow = await app.inject({
    method: "PATCH",
    url: "/admin/api/database/devices/crud-device",
    headers: { cookie: sessionCookie, "x-csrf-token": csrfToken },
    payload: { values: { name: "수정 완료" } },
  });
  assert.equal(updatedDbRow.statusCode, 200, updatedDbRow.body);

  const invalidTable = await app.inject({
    method: "GET",
    url: "/admin/api/database/sqlite_master",
    headers: { cookie: sessionCookie },
  });
  assert.equal(invalidTable.statusCode, 400);

  const deletedDbRow = await app.inject({
    method: "DELETE",
    url: "/admin/api/database/devices/crud-device",
    headers: { cookie: sessionCookie, "x-csrf-token": csrfToken },
  });
  assert.equal(deletedDbRow.statusCode, 204, deletedDbRow.body);

  const logout = await app.inject({
    method: "POST",
    url: "/admin/logout",
    headers: { cookie: sessionCookie, "x-csrf-token": csrfToken },
  });
  assert.equal(logout.statusCode, 200);
  assert.match(String(logout.headers["set-cookie"]), /Max-Age=0/);

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const failed = await app.inject({
      method: "POST",
      url: "/admin/login",
      payload: { password: "wrong-password", totp: "000000" },
    });
    assert.equal(failed.statusCode, 401);
  }
  const rateLimited = await app.inject({
    method: "POST",
    url: "/admin/login",
    payload: { password: "wrong-password", totp: "000000" },
  });
  assert.equal(rateLimited.statusCode, 429);
});

test("앱 로그인, 공단 계정 복구와 격리, DTR 접수와 탈퇴", async (context) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "etas-api-"));
  const agent = new FakeAgent();
  const app = await buildApp(testConfig(dataDir), { agent, workerEnabled: false });
  context.after(async () => {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const preflight = await app.inject({
    method: "OPTIONS",
    url: "/v1/accounts",
    headers: {
      origin: "https://localhost",
      "access-control-request-method": "GET",
      "access-control-request-headers": "authorization",
    },
  });
  assert.equal(preflight.statusCode, 204);
  assert.equal(preflight.headers["access-control-allow-origin"], "https://localhost");

  const updatePreflight = await app.inject({
    method: "OPTIONS",
    url: "/v1/accounts/account-id",
    headers: {
      origin: "https://localhost",
      "access-control-request-method": "PUT",
      "access-control-request-headers": "authorization,content-type",
    },
  });
  assert.equal(updatePreflight.statusCode, 204);
  assert.match(String(updatePreflight.headers["access-control-allow-methods"]), /PUT/);

  const unauthorized = await app.inject({ method: "GET", url: "/v1/accounts" });
  assert.equal(unauthorized.statusCode, 401);

  await provision(dataDir, "driver");
  const login = (username: string) =>
    app.inject({ method: "POST", url: "/v1/auth/login", payload: loginPayload(username) });
  const withoutConsent = await app.inject({
    method: "POST", url: "/v1/auth/login",
    payload: { ...loginPayload(), privacyVersion: "old" },
  });
  assert.equal(withoutConsent.statusCode, 400);
  const firstLogin = await login("driver");
  assert.equal(firstLogin.statusCode, 200, firstLogin.body);
  let token = firstLogin.json().token as string;
  assert.ok(token);

  const consent = await app.inject({
    method: "GET",
    url: "/v1/privacy/status",
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(consent.statusCode, 200);
  assert.equal(consent.json().current, true);
  assert.ok(Date.parse(consent.json().privacyAcceptedAt));

  const accountReply = await app.inject({
    method: "POST",
    url: "/v1/accounts",
    headers: { authorization: `Bearer ${token}` },
    payload: {
      alias: "테스트 차량",
      etasUser: "etas-user",
      etasPassword: "secret-password",
      deviceType: "ECO_DTG_1000",
    },
  });
  assert.equal(accountReply.statusCode, 201, accountReply.body);
  const account = accountReply.json() as Record<string, unknown>;
  assert.equal(account.etasUser, "e******r");
  assert.equal("etasPassword" in account, false);

  const updatedAccountReply = await app.inject({
    method: "PUT",
    url: `/v1/accounts/${String(account.id)}`,
    headers: { authorization: `Bearer ${token}` },
    payload: {
      alias: "변경 계정",
      etasUser: "new-etas-user",
      etasPassword: "new-secret-password",
      deviceType: "ITR_100L",
    },
  });
  assert.equal(updatedAccountReply.statusCode, 200, updatedAccountReply.body);
  assert.equal(updatedAccountReply.json().alias, "변경 계정");
  assert.equal("businessNumber" in updatedAccountReply.json(), false);
  assert.equal(updatedAccountReply.json().deviceType, "ITR_100L");
  assert.equal(updatedAccountReply.json().etasUser, "n******r");

  const duplicateAccount = await app.inject({
    method: "POST",
    url: "/v1/accounts",
    headers: { authorization: `Bearer ${token}` },
    payload: {
      alias: "다른 계정",
      etasUser: "other-user",
      etasPassword: "other-password",
      deviceType: "ECO_DTG_1000",
    },
  });
  assert.equal(duplicateAccount.statusCode, 409);
  assert.equal(duplicateAccount.json().error.code, "DEVICE_ACCOUNT_EXISTS");

  const previousToken = token;
  const transferred = await login("driver");
  assert.equal(transferred.statusCode, 200);
  assert.equal(transferred.json().device.id, firstLogin.json().device.id);
  token = transferred.json().token as string;
  assert.notEqual(token, previousToken);
  const previousDevice = await app.inject({
    method: "GET",
    url: "/v1/accounts",
    headers: { authorization: `Bearer ${previousToken}` },
  });
  assert.equal(previousDevice.statusCode, 401);
  const transferredAccounts = await app.inject({
    method: "GET",
    url: "/v1/accounts",
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(transferredAccounts.statusCode, 200);
  assert.equal(transferredAccounts.json().items[0].alias, "변경 계정");

  await provision(dataDir, "another");
  const secondLogin = await login("another");
  assert.equal(secondLogin.statusCode, 200);
  const secondToken = secondLogin.json().token as string;
  assert.notEqual(secondToken, token);

  const secondAccounts = await app.inject({
    method: "GET",
    url: "/v1/accounts",
    headers: { authorization: `Bearer ${secondToken}` },
  });
  assert.deepEqual(secondAccounts.json().items, []);

  const secondAccountReply = await app.inject({
    method: "POST",
    url: "/v1/accounts",
    headers: { authorization: `Bearer ${secondToken}` },
    payload: {
      alias: "두 번째 차량",
      etasUser: "second-user",
      etasPassword: "second-password",
      deviceType: "ECO_DTG_1000",
    },
  });
  assert.equal(secondAccountReply.statusCode, 201);

  const itrBatchReply = await app.inject({
    method: "POST",
    url: "/v1/itr-batches",
    headers: { authorization: `Bearer ${token}` },
    payload: { accountId: String(account.id), mode: "TRANSMIT" },
  });
  assert.equal(itrBatchReply.statusCode, 201, itrBatchReply.body);
  const itrBatchId = itrBatchReply.json().id as string;
  for (const [index, contents] of ["first-trip", "second-trip"].entries()) {
    const fileName = `20260601-가상00가0000-X-0${index + 1}-0000000.TXT`;
    const itrBoundary = `----etas-itr-${index}`;
    const uploaded = await app.inject({
      method: "PUT",
      url: `/v1/itr-batches/${itrBatchId}/files`,
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": `multipart/form-data; boundary=${itrBoundary}`,
      },
      payload: multipart(itrBoundary, [
        { name: "relativePath", value: `DATA/2026-06-01/${fileName}` },
        { name: "file", value: Buffer.from(contents), filename: fileName },
      ]),
    });
    assert.equal(uploaded.statusCode, 201, uploaded.body);
  }
  const finalizedItr = await app.inject({
    method: "POST",
    url: `/v1/itr-batches/${itrBatchId}/finalize`,
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(finalizedItr.statusCode, 202, finalizedItr.body);
  assert.equal(finalizedItr.json().deviceType, "ITR_100L");
  assert.equal(finalizedItr.json().fileCount, 2);
  assert.match(finalizedItr.json().originalFileName, /2개 TXT/);

  const crossDeviceBoundary = "----etas-cross-device";
  const crossDeviceReply = await app.inject({
    method: "POST",
    url: "/v1/submissions",
    headers: {
      authorization: `Bearer ${secondToken}`,
      "content-type": `multipart/form-data; boundary=${crossDeviceBoundary}`,
    },
    payload: multipart(crossDeviceBoundary, [
      { name: "accountId", value: String(account.id) },
      { name: "mode", value: "VALIDATE_ONLY" },
      { name: "file", value: Buffer.from([0x44, 0x54, 0x52, 0x00]), filename: "other.DTR" },
    ]),
  });
  assert.equal(crossDeviceReply.statusCode, 404);
  assert.equal(crossDeviceReply.json().error.code, "ACCOUNT_NOT_FOUND");

  const boundary = "----etas-test-boundary";
  const multipartBody = multipart(boundary, [
    { name: "accountId", value: String(secondAccountReply.json().id) },
    { name: "mode", value: "VALIDATE_ONLY" },
    { name: "file", value: Buffer.from([0x44, 0x54, 0x52, 0x00]), filename: "sample.DTR" },
  ]);
  const submissionReply = await app.inject({
    method: "POST",
    url: "/v1/submissions",
    headers: {
      authorization: `Bearer ${secondToken}`,
      "content-type": `multipart/form-data; boundary=${boundary}`,
    },
    payload: multipartBody,
  });
  assert.equal(submissionReply.statusCode, 202, submissionReply.body);
  const submission = submissionReply.json() as Record<string, unknown>;
  assert.equal(submission.state, "RECEIVED");
  assert.equal(submission.mode, "VALIDATE_ONLY");
  assert.equal(submission.originalFileName, "sample.DTR");
  assert.equal(submission.deviceType, "ECO_DTG_1000");
  assert.equal(submission.fileCount, 1);
  assert.equal("storedPath" in submission, false);
  assert.equal("remoteFileName" in submission, false);

  const listReply = await app.inject({
    method: "GET",
    url: "/v1/submissions",
    headers: { authorization: `Bearer ${secondToken}` },
  });
  assert.equal(listReply.statusCode, 200);
  const listed = listReply.json().items[0] as Record<string, unknown>;
  assert.equal(listed.id, submission.id);
  assert.equal("storedPath" in listed, false);

  const erased = await app.inject({
    method: "DELETE",
    url: "/v1/devices/me",
    headers: { authorization: `Bearer ${secondToken}` },
  });
  assert.equal(erased.statusCode, 204, erased.body);
  const erasedToken = await app.inject({
    method: "GET",
    url: "/v1/privacy/status",
    headers: { authorization: `Bearer ${secondToken}` },
  });
  assert.equal(erasedToken.statusCode, 401);
  assert.equal((await login("another")).statusCode, 401);
  assert.equal((await login("driver")).statusCode, 200);
});

async function usbFixture(context: TestContext, deviceType: DeviceType, uploadErrorNotifier?: UploadErrorNotifier) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "etas-usb-"));
  const config = testConfig(dataDir);
  const agent = new FakeAgent();
  const app = await buildApp(config, { agent, uploadErrorNotifier, workerEnabled: false });
  context.after(async () => {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  await provision(dataDir, "driver");
  const login = await app.inject({
    method: "POST", url: "/v1/auth/login", payload: loginPayload(),
  });
  assert.equal(login.statusCode, 200, login.body);
  const authorization = `Bearer ${login.json().token}`;
  const account = await app.inject({
    method: "POST", url: "/v1/accounts", headers: { authorization },
    payload: { alias: "USB", etasUser: "user", etasPassword: "pass", deviceType },
  });
  assert.equal(account.statusCode, 201, account.body);
  function upload(
    filename: string, data: Uint8Array,
    { key = "usb:batch-01", mode = "VALIDATE_ONLY", archive = "itr", version = account.json().updatedAt }:
      { key?: string; mode?: string; archive?: "itr" | "gnc"; version?: string } = {},
  ) {
    const boundary = "----etas-usb";
    return app.inject({
      method: "POST", url: filename.endsWith(".zip") ? `/v1/${archive}-archives` : "/v1/submissions",
      headers: { authorization, "content-type": `multipart/form-data; boundary=${boundary}` },
      payload: multipart(boundary, [
        { name: "accountId", value: account.json().id },
        { name: "accountUpdatedAt", value: version },
        { name: "mode", value: mode },
        { name: "idempotencyKey", value: key },
        { name: "file", filename, value: Buffer.from(data) },
      ]),
    });
  }
  async function dispatch() {
    const database = new AppDatabase(config.databasePath);
    try {
      const worker = new SubmissionWorker(database, new SecretBox(config.masterKey), agent,
        config.publicUrl, config.dataDir, 1_000);
      await worker.runOnce();
    } finally {
      database.close();
    }
  }
  const changeLogin = (etasUser: string) => app.inject({
    method: "PUT", url: "/v1/accounts/" + account.json().id, headers: { authorization },
    payload: { alias: "USB", etasUser, etasPassword: "changed", deviceType },
  });
  function report(data: Uint8Array, fields: Record<string, string> = {}, bearer = authorization) {
    const boundary = "----etas-report";
    return app.inject({
      method: "POST", url: "/v1/upload-error-reports",
      headers: { authorization: bearer, "content-type": `multipart/form-data; boundary=${boundary}` },
      payload: multipart(boundary, [
        ...Object.entries({
          consent: "yes", deviceType, mode: "TRANSMIT", status: "503", errorCode: "SERVICE_UNAVAILABLE",
          failedAt: "2026-12-31T01:02:03.000Z", ...fields,
        }).map(([name, value]) => ({ name, value })),
        { name: "file", filename: "personal-filename.zip", value: Buffer.from(data) },
      ]),
    });
  }
  return { config, agent, upload, dispatch, changeLogin, uploads: path.join(dataDir, "uploads"),
    report, reports: path.join(dataDir, "report-tmp") };
}

test("오류 보고는 로그인 세션이 필요하며 개발자 채널 미지정 시 백업을 받지 않는다", async (context) => {
  const { report, reports } = await usbFixture(context, "ITR_100L");
  const zip = zipSync({ "a.txt": Buffer.from("record") });
  assert.equal((await report(zip, {}, "Bearer unknown")).statusCode, 401);
  const response = await report(zip);
  assert.equal(response.statusCode, 503);
  assert.equal(response.json().error.code, "REPORT_UNAVAILABLE");
  assert.deepEqual(await readdir(reports), []);
});

test("중복 파일명이 있는 백업과 오류 정보만 고정된 Telegram 채널로 전송 후 임시 파일 삭제", async (context) => {
  const zip = zipSync({ "1/운행.dtr": Buffer.from("one"), "2/운행.DTR": Buffer.from("two") });
  let caption = "";
  let delivered: Buffer | undefined;
  const notifier = new TelegramUploadErrorNotifier("test-token", "-100123", async (url, init) => {
    assert.equal(url, "https://api.telegram.org/bottest-token/sendDocument");
    assert.equal(init?.redirect, "error");
    assert.ok(init.body instanceof FormData);
    assert.equal(init.body.get("chat_id"), "-100123");
    const document = init.body.get("document");
    assert.ok(document instanceof File);
    assert.match(document.name, /^report-[0-9a-f-]{36}\.zip$/);
    delivered = Buffer.from(await document.arrayBuffer());
    caption = String(init.body.get("caption"));
    return Response.json({ ok: true });
  });
  const { report, reports, uploads, agent } = await usbFixture(context, "ECO_DTG_1000", notifier);
  const result = await report(zip, { appVersion: "1.2.3" });
  assert.equal(result.statusCode, 201, result.body);
  assert.equal(result.json().ok, true);
  assert.ok(caption.includes(result.json().id));
  assert.match(caption, /SERVICE_UNAVAILABLE \(HTTP 503\)/);
  assert.match(caption, /2026-12-31T01:02:03.000Z/);
  assert.match(caption, /ECO_DTG_1000 · TRANSMIT · 2개/);
  assert.match(caption, /1\.2\.3/);
  assert.doesNotMatch(caption, /Bearer|pass|user|personal-filename/);
  assert.deepEqual(delivered, Buffer.from(zip));
  assert.deepEqual(await readdir(reports), []);
  assert.deepEqual(await readdir(uploads), []);
  assert.equal(agent.submitted.length, 0);
});

test("동의 거부·채널 변경·민감한 오류 메시지 차단 및 기기별 전송 횟수 제한", async (context) => {
  let sent = 0;
  const { report, reports } = await usbFixture(context, "GNC_2000", { async sendReport() { sent++; } });
  const zip = zipSync({ "MASTER.D20": Buffer.from("record") });
  const rejected = await report(zip, { consent: "no" });
  assert.equal(rejected.statusCode, 400);
  assert.equal(rejected.json().error.code, "REPORT_CONSENT_REQUIRED");
  assert.equal((await report(zip, { chat_id: "other" })).statusCode, 400);
  assert.equal((await report(zip, { errorCode: "Bearer secret" })).statusCode, 400);
  assert.equal((await report(zip)).statusCode, 429);
  assert.equal(sent, 0);
  assert.deepEqual(await readdir(reports), []);
});

test("오류 백업 ZIP의 파일 유형과 경로, 압축 해제 크기 검증 후 실패 시 삭제", async (context) => {
  let sent = 0;
  const { report, reports, config } = await usbFixture(context, "ITR_100L", { async sendReport() { sent++; } });
  const data = Buffer.from("sample");
  assert.equal((await report(zipSync({ "a.dtr": data }))).statusCode, 400);
  assert.equal((await report(zipSync({ "../a.txt": data }))).statusCode, 400);
  assert.equal((await report(zipSync({ "a.txt": new Uint8Array(config.uploadMaxBytes + 1) }))).statusCode, 413);
  assert.equal(sent, 0);
  assert.deepEqual(await readdir(reports), []);
});

test("Telegram 장애 시 성공 응답이나 민감한 오류 내용 없이 백업 삭제", async (context) => {
  const { report, reports } = await usbFixture(context, "GNC_2000", {
    async sendReport() { throw new Error("test-bot-token"); },
  });
  const response = await report(zipSync({ "MASTER.D20": Buffer.from("sample") }), { status: "0" });
  assert.equal(response.statusCode, 502);
  assert.equal(response.json().error.code, "REPORT_DELIVERY_FAILED");
  assert.doesNotMatch(response.body, /test-bot-token/);
  assert.deepEqual(await readdir(reports), []);
});

test("자동 제출 전후에 계정을 변경해도 다른 공단 아이디로 전달하지 않는다", async (context) => {
  const { upload, uploads, changeLogin, agent, dispatch } = await usbFixture(context, "GNC_2000");
  const data = Buffer.from("synthetic");
  const stale = await upload("trip.d20", data, { version: "old" });
  assert.equal(stale.statusCode, 409);
  assert.equal(stale.json().error.code, "ACCOUNT_CHANGED");
  assert.deepEqual(await readdir(uploads), []);
  assert.equal((await upload("trip.d20", data)).statusCode, 202);
  const change = await changeLogin("someone-else");
  assert.equal(change.statusCode, 409);
  assert.equal(change.json().error.code, "ACCOUNT_IN_USE");
  assert.equal((await changeLogin("user")).statusCode, 200);
  await dispatch();
  assert.equal(agent.submitted[0]?.etasUser, "user");
  assert.equal((await changeLogin("someone-else")).statusCode, 200);
});

test("ITR ZIP 단일 접수는 파일 순서와 압축 방식이 달라도 한 번만 작업을 생성", async (context) => {
  const { upload, uploads } = await usbFixture(context, "ITR_100L");
  const a = Buffer.from("trip-a");
  const b = Buffer.from("trip-b");
  assert.equal((await upload("gnc.zip", zipSync({ "MASTER.D20": a }), { archive: "gnc" })).statusCode, 409);
  const attempts = await Promise.all([
    upload("DATA.zip", zipSync({ "운행2.TXT": b, "운행1.TXT": a })),
    upload("DATA.zip", zipSync({ "운행1.TXT": a, "운행2.TXT": b }, { level: 0 })),
  ]);
  assert.deepEqual(attempts.map((item) => item.statusCode).sort(), [200, 202]);
  const first = attempts[0].json();
  assert.equal(first.id, attempts[1].json().id);
  assert.equal(first.deviceType, "ITR_100L");
  assert.equal(first.fileCount, 2);
  assert.deepEqual(await readdir(uploads), [first.id]);
  const directory = path.join(uploads, first.id);
  assert.deepEqual(await readdir(directory), ["source.tar.gz"]);
  const archive = gunzipSync(await readFile(path.join(directory, "source.tar.gz")));
  const manifest = JSON.parse(archive.subarray(512, archive.indexOf(0, 512)).toString("utf8"));
  assert.deepEqual(manifest.files.map((f: {fileName: string}) => f.fileName), ["운행1.TXT", "운행2.TXT"]);
  const changed = await upload("DATA.zip", zipSync({ "운행1.TXT": b }));
  assert.equal(changed.statusCode, 409);
  assert.equal(changed.json().error.code, "IDEMPOTENCY_KEY_CONFLICT");
  assert.deepEqual(await readdir(uploads), [first.id]);
});

test("ITR ZIP에서 경로, 잘못된 파일, 중복 이름, 크기 초과와 CRC 오류를 차단하고 임시 파일 삭제", async (context) => {
  const { upload, uploads, config } = await usbFixture(context, "ITR_100L");
  const txt = Buffer.from("sample-data-for-crc");
  const badCrc = Buffer.from(zipSync({ "a.txt": txt }, { level: 0 }));
  badCrc[badCrc.indexOf(txt)] ^= 1;
  const cases: Array<[Uint8Array, number]> = [
    [Buffer.from("invalid"), 400],
    [badCrc, 400],
    [zipSync({}), 400],
    [zipSync({ "../outside.txt": txt }), 400],
    [zipSync({ "nested/a.txt": txt }), 400],
    [zipSync({ "a.exe": txt }), 400],
    [zipSync({ "NUL.txt": txt }), 400],
    [zipSync({ "a.txt": new Uint8Array() }), 400],
    [zipSync({ "A.TXT": txt, "a.txt": txt }), 409],
    [zipSync({ "large.txt": new Uint8Array(config.uploadMaxBytes), "b.txt": txt }), 413],
  ];
  for (const [data, expected] of cases) {
    const result = await upload("DATA.zip", data);
    assert.equal(result.statusCode, expected, result.body);
    assert.deepEqual(await readdir(uploads), []);
  }
});

test("GNC-2000 D20 접수, 모드별 중복 방지 및 원래 파일명 전달", async (context) => {
  const { upload, uploads, dispatch, agent } = await usbFixture(context, "GNC_2000");
  const sample = Buffer.from("D20-contents");
  assert.equal((await upload("other.DTR", sample)).statusCode, 409);
  assert.equal((await upload("other.zip", sample)).statusCode, 409);
  assert.equal((await upload("trip.D20", sample, { key: "bad key" })).statusCode, 400);
  const first = await upload("기록.D20", sample);
  assert.equal(first.statusCode, 202, first.body);
  assert.equal(first.json().deviceType, "GNC_2000");
  assert.equal(first.json().originalFileName, "기록.D20");
  assert.equal((await upload("기록.D20", sample)).statusCode, 200);
  const id = first.json().id;
  assert.deepEqual(await readdir(uploads), [id]);
  await dispatch();
  assert.equal(agent.uploaded[0].remoteFileName, `${id}.d20`);
  assert.equal(agent.submitted[0].deviceType, "GNC_2000");
  assert.equal(agent.submitted[0].originalFileName, "기록.D20");
  assert.equal(agent.submitted[0].mode, "VALIDATE_ONLY");
  assert.equal((await upload("기록.d20", sample, { mode: "TRANSMIT" })).statusCode, 202);
});

test("GNC-2000의 MASTER와 CASPOM D20은 원본 이름을 유지해 하나의 Windows 작업으로 전달", async (context) => {
  const { upload, uploads, dispatch, agent } = await usbFixture(context, "GNC_2000");
  const send = (files: Record<string, Buffer>) => upload("GNC.zip", zipSync(files), { archive: "gnc" });
  const master = Buffer.from("sample-master");
  const trip = Buffer.from("sample-trip");
  assert.equal((await send({ "MASTER.D20": master, "record.txt": trip })).statusCode, 400);
  assert.equal((await send({ "MASTER.D20": master, "nested/record.d20": trip })).statusCode, 400);
  assert.equal((await send({ "master.d20": trip, "MASTER.D20": master })).statusCode, 409);
  const files = { "MASTER.D20": master, "CASPOM01.d20": trip };
  const first = await send(files);
  assert.equal(first.statusCode, 202, first.body);
  assert.equal(first.json().deviceType, "GNC_2000");
  assert.equal(first.json().fileCount, 2);
  assert.equal((await send(files)).statusCode, 200);
  const id = first.json().id;
  assert.deepEqual(await readdir(uploads), [id]);
  const archive = gunzipSync(await readFile(path.join(uploads, id, "source.tar.gz")));
  const manifest = JSON.parse(archive.subarray(512, archive.indexOf(0, 512)).toString("utf8"));
  assert.deepEqual(manifest.files.map((f: { fileName: string }) => f.fileName), ["CASPOM01.d20", "MASTER.D20"]);
  assert.equal(manifest.files[0].archiveName, "files/000001.d20");
  await dispatch();
  assert.equal(agent.uploaded.length, 0);
  assert.equal(agent.uploadedItrArchives.length, 1);
  assert.equal(agent.uploadedItrArchives[0].remoteFileName, `${id}.tar.gz`);
  assert.equal(agent.submitted.length, 1);
  assert.equal(agent.submitted[0].deviceType, "GNC_2000");
  assert.equal(agent.submitted[0].inputFileName, `${id}.tar.gz`);
  assert.equal(agent.submitted[0].mode, "VALIDATE_ONLY");
});

const gncTxtName = "20260101-가상00가0000-S-01-0000000.txt";
const gncTxtBytes = Buffer.from("############GNC-2000\xb0\xa1\r\n", "latin1");

test("GNC 표준 TXT ZIP은 이름과 바이트를 유지해 한 건의 GNC 작업으로 전달", async (context) => {
  const { upload, uploads, dispatch, agent } = await usbFixture(context, "GNC_2000");
  const second = "20260102-가상00가0000-S-02-0123456.TXT";
  const send = (files: Record<string, Buffer>) => upload("GNC.zip", zipSync(files), { archive: "gnc" });
  const result = await send({ [second.normalize("NFD")]: gncTxtBytes, [gncTxtName]: gncTxtBytes });
  assert.equal(result.statusCode, 202, result.body);
  const { id, deviceType, originalFileName, fileCount } = result.json();
  assert.equal(deviceType, "GNC_2000");
  assert.equal(originalFileName, "GNC-2000 (2개 TXT)");
  assert.equal(fileCount, 2);
  assert.equal((await send({ [gncTxtName]: gncTxtBytes, [second]: gncTxtBytes })).statusCode, 200);
  assert.deepEqual(await readdir(uploads), [id]);
  const archive = gunzipSync(await readFile(path.join(uploads, id, "source.tar.gz")));
  const manifest = JSON.parse(archive.subarray(512, archive.indexOf(0, 512)).toString("utf8"));
  assert.deepEqual(manifest.files.map((f: { fileName: string; archiveName: string }) => [f.fileName, f.archiveName]),
    [[gncTxtName, "files/000001.txt"], [second, "files/000002.txt"]]);
  assert.ok(archive.includes(gncTxtBytes));
  await dispatch();
  assert.equal(agent.uploaded.length, 0);
  assert.equal(agent.uploadedItrArchives.length, 1);
  assert.equal(agent.uploadedItrArchives[0].remoteFileName, `${id}.tar.gz`);
  assert.equal(agent.submitted.length, 1);
  assert.equal(agent.submitted[0].deviceType, "GNC_2000");
  assert.equal(agent.submitted[0].mode, "VALIDATE_ONLY");
});

test("GNC TXT 한 개도 ZIP으로만 접수하고 비표준 파일과 혼합 압축은 거부", async (context) => {
  const { upload, uploads } = await usbFixture(context, "GNC_2000");
  const send = (files: Record<string, Buffer>) => upload("GNC.zip", zipSync(files), { archive: "gnc" });
  const valid = { [gncTxtName]: gncTxtBytes };
  assert.equal((await upload(gncTxtName, gncTxtBytes)).statusCode, 400);
  assert.equal((await upload("DATA.zip", zipSync(valid))).statusCode, 409);
  const invalidFiles: Record<string, Buffer>[] = [
    { "기타.txt": gncTxtBytes },
    { ["성공/" + gncTxtName]: gncTxtBytes },
    { [gncTxtName]: Buffer.from("############OTHER-00") },
    { [gncTxtName]: gncTxtBytes.subarray(0, 19) },
    { "MASTER.D20": gncTxtBytes, ...valid },
    { ...valid, "test.d20": gncTxtBytes },
    { ...valid, "분석.xlsx": gncTxtBytes },
  ];
  for (const invalid of invalidFiles) {
    const result = await send(invalid);
    assert.equal(result.statusCode, 400, result.body);
    assert.deepEqual(await readdir(uploads), []);
  }
  const result = await send(valid);
  assert.equal(result.statusCode, 202, result.body);
  assert.equal(result.json().fileCount, 1);
});

test("GNC 오류 보고는 숫자 폴더가 있는 표준 TXT 백업도 검사", async (context) => {
  const sent: number[] = [];
  const { report, reports } = await usbFixture(context, "GNC_2000", {
    async sendReport(info) { sent.push(info.fileCount); },
  });
  assert.equal((await report(zipSync({ [gncTxtName]: Buffer.from("not GNC") }))).statusCode, 400);
  assert.equal((await report(zipSync({ [gncTxtName]: gncTxtBytes, "other.d20": gncTxtBytes }))).statusCode, 400);
  const valid = zipSync({ ["1/" + gncTxtName]: gncTxtBytes, ["2/" + gncTxtName]: gncTxtBytes });
  assert.equal((await report(valid)).statusCode, 201);
  assert.deepEqual(sent, [2]);
  assert.deepEqual(await readdir(reports), []);
});

test("ECO DTR 재요청 시 같은 작업을 반환하고 D20 제출을 거부", async (context) => {
  const { upload } = await usbFixture(context, "ECO_DTG_1000");
  const sample = Buffer.from("DTR-contents");
  const first = await upload("sample.DTR", sample);
  assert.equal(first.statusCode, 202);
  const retry = await upload("sample.DTR", sample);
  assert.equal(retry.statusCode, 200);
  assert.equal(retry.json().id, first.json().id);
  assert.equal((await upload("sample.d20", sample)).statusCode, 409);
});

test("영속 작업 큐가 DTR을 Windows 에이전트에 전달하고 최종 결과를 저장", async (context) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "etas-worker-"));
  const database = new AppDatabase(path.join(dataDir, "test.sqlite"));
  context.after(async () => {
    database.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const key = Buffer.alloc(32, 7);
  const secrets = new SecretBox(key);
  const token = "device-token";
  const device = database.createDevice({ id: "device-1", name: "test", tokenHash: hashToken(token) });
  const account = database.createAccount({
    id: "account-1",
    deviceId: device.id,
    alias: "테스트 차량",
    etasUser: "etas-user",
    passwordCipher: secrets.encrypt("etas-password"),
    deviceType: "ECO_DTG_1000",
  });
  const dtrPath = path.join(dataDir, "source.DTR");
  await writeFile(dtrPath, Buffer.from("DTR\0"));
  database.createSubmission({
    id: "submission-1",
    deviceId: device.id,
    accountId: account.id,
    originalFileName: "sample.DTR",
    remoteFileName: "submission-1.DTR",
    storedPath: dtrPath,
    size: 4,
    sha256: "ABC",
    mode: "TRANSMIT",
  });

  const agent = new FakeAgent();
  const worker = new SubmissionWorker(database, secrets, agent, "https://etas.test", dataDir, 1_000);
  await worker.runOnce();

  const result = database.getSubmission("submission-1");
  assert.equal(result?.state, "SUCCESS");
  assert.equal(result?.transmission.total, 10);
  assert.equal(result?.transmission.succeeded, 10);
  assert.equal("result_form_json" in (result?.transmission ?? {}), false);
  const resultUrl = String(result?.transmission.result_url);
  assert.match(resultUrl, /^https:\/\/etas\.test\/v1\/results\/[A-Za-z0-9_-]{43}$/);
  const resultToken = new URL(resultUrl).pathname.split("/").at(-1)!;
  const resultCipher = database.findResultLinkCipher(hashToken(resultToken), device.id);
  assert.ok(resultCipher);
  assert.doesNotMatch(resultCipher, /secret-token/);
  assert.match(secrets.decrypt(resultCipher), /secret-token/);
  assert.equal(agent.uploaded[0].remoteFileName, "submission-1.DTR");
  assert.equal(agent.submitted[0].inputFileName, "submission-1.DTR");
  assert.equal(agent.submitted[0].deviceType, "ECO_DTG_1000");
  assert.equal(agent.submitted[0].etasPassword, "etas-password");
  assert.equal(agent.submitted[0].mode, "TRANSMIT");
  assert.ok(result?.inputDeletedAt);
  await assert.rejects(stat(dtrPath), { code: "ENOENT" });

  const archivePath = path.join(dataDir, "itr.tar.gz");
  await writeFile(archivePath, Buffer.from("archive"));
  database.createSubmission({
    id: "submission-itr",
    deviceId: device.id,
    accountId: account.id,
    originalFileName: "DATA 폴더 (2개 TXT)",
    remoteFileName: "submission-itr.tar.gz",
    storedPath: archivePath,
    size: 7,
    sha256: "DEF",
    deviceType: "ITR_100L",
    fileCount: 2,
    mode: "VALIDATE_ONLY",
  });
  await worker.runOnce();
  assert.equal(agent.uploadedItrArchives[0].remoteFileName, "submission-itr.tar.gz");
  assert.equal(agent.submitted[1].deviceType, "ITR_100L");
  assert.equal(agent.submitted[1].inputFileName, "submission-itr.tar.gz");
  await assert.rejects(stat(archivePath), { code: "ENOENT" });

  const resultApp = await buildApp(testConfig(dataDir), {
    agent, workerEnabled: false,
    resultServices: { push: { send: async () => "sent" } },
  });
  const resultPage = await (async () => {
    const url = new URL(resultUrl).pathname;
    assert.equal((await resultApp.inject({ method: "GET", url })).statusCode, 401);
    const official = "/v1/submissions/submission-1/official-result";
    const notify = "/v1/notifications/device";
    assert.equal((await resultApp.inject({ method: "GET", url: official })).statusCode, 401);
    assert.equal((await resultApp.inject({ method: "PUT", url: notify, payload: {} })).statusCode, 401);
    await provision(dataDir, "another");
    const load = async (name: string) => {
      const login = await resultApp.inject({
        method: "POST", url: "/v1/auth/login", payload: loginPayload(name),
      });
      const headers = { authorization: `Bearer ${login.json().token}` };
      const status = await resultApp.inject({ method: "GET", url: official, headers });
      if (name === "another") {
        assert.equal(status.statusCode, 404);
      } else {
        assert.equal(status.statusCode, 200);
        assert.equal(status.headers["cache-control"], "no-store");
        assert.deepEqual(status.json(), { status: "pending", rows: [] });
        const history = await resultApp.inject({ method: "GET", url: "/v1/submissions", headers });
        assert.equal(history.headers["cache-control"], "no-store");
        assert.doesNotMatch(history.body, /resultUrl|result_url|secret-token|staged_path|raw_status|result_form_json/);
        assert.equal(history.json().items.find((s: { id: string }) => s.id === "submission-1").transmission.succeeded, 10);
        const subscription = "test-installation-registration";
        assert.equal((await resultApp.inject({ method: "PUT", url: notify, headers, payload: { token: "bad" } })).statusCode, 400);
        assert.equal((await resultApp.inject({ method: "PUT", url: notify, headers, payload: { token: subscription } })).statusCode, 204);
        const getToken = () => database.results.target(device.id, hashToken(login.json().token), secrets);
        assert.equal(getToken(), subscription);
        assert.equal((await resultApp.inject({ method: "DELETE", url: notify, headers })).statusCode, 204);
        assert.equal(getToken(), undefined);
      }
      return resultApp.inject({ method: "GET", url, headers });
    };
    assert.equal((await load("another")).statusCode, 410);
    await provision(dataDir, "driver", device.id);
    return load("driver");
  })().finally(() => resultApp.close());
  assert.equal(resultPage.statusCode, 200);
  assert.equal(resultPage.headers["cache-control"], "no-store");
  assert.equal(resultPage.headers["referrer-policy"], "no-referrer");
  assert.match(resultPage.body, /method="POST"/);
  assert.match(resultPage.body, /https:\/\/etas\.kotsa\.or\.kr\/cs\/linkapi\/open\.do/);
  assert.match(resultPage.body, /value="secret-token"/);
});

test("기존 장치 제한을 변경해도 계정과 이전 제출이 유지되고 GNC-2000으로 변경 가능", async (context) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "etas-legacy-check-"));
  const dbPath = path.join(dataDir, "legacy.sqlite");
  const legacy = new AppDatabase(dbPath);
  const account = {
    id: "account", deviceId: "device", alias: "test", etasUser: "user", passwordCipher: "cipher",
  };
  legacy.createDevice({ id: "device", name: "1234", tokenHash: "hash" });
  legacy.createAccount({ ...account, deviceType: "ECO_DTG_1000" });
  legacy.createSubmission({
    id: "legacy", deviceId: "device", accountId: "account", originalFileName: "input.DTR",
    remoteFileName: "job.DTR", storedPath: "source.DTR", size: 5, sha256: "hash", mode: "VALIDATE_ONLY",
  });
  legacy.close();

  const raw = new DatabaseSync(dbPath);
  raw.exec(`
    PRAGMA foreign_keys = OFF;
    CREATE TABLE accounts_old (
      id TEXT PRIMARY KEY, device_id TEXT REFERENCES devices(id), alias TEXT NOT NULL,
      etas_user TEXT NOT NULL, password_cipher TEXT NOT NULL, business_number TEXT NOT NULL,
      device_type TEXT NOT NULL CHECK (device_type IN ('ECO_DTG_1000', 'ITR_100L')),
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    INSERT INTO accounts_old SELECT * FROM accounts;
    DROP TABLE accounts;
    ALTER TABLE accounts_old RENAME TO accounts;
    DROP INDEX idx_submission_idempotency;
    ALTER TABLE submissions DROP COLUMN idempotency_key;
  `);
  raw.close();

  const upgraded = new AppDatabase(dbPath);
  context.after(async () => {
    upgraded.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  assert.equal(upgraded.findNextDispatchable()?.passwordCipher, "cipher");
  assert.equal(upgraded.updateAccount({ ...account, deviceType: "GNC_2000" })?.deviceType, "GNC_2000");
  assert.equal(upgraded.getSubmission("legacy")?.deviceType, "ECO_DTG_1000");
  assert.equal(upgraded.getSubmission("legacy")?.accountId, "account");
  assert.throws(() => upgraded.deleteAdminRow("accounts", "account"), /FOREIGN KEY/);
});

test("기존 단일 기기 계정을 해당 기기에 자동 귀속", async (context) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "etas-migration-"));
  const databasePath = path.join(dataDir, "legacy.sqlite");
  const legacy = new DatabaseSync(databasePath);
  legacy.exec(`
    CREATE TABLE devices (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL
    );
    CREATE TABLE accounts (
      id TEXT PRIMARY KEY,
      alias TEXT NOT NULL,
      etas_user TEXT NOT NULL,
      password_cipher TEXT NOT NULL,
      business_number TEXT NOT NULL,
      device_type TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    INSERT INTO devices VALUES ('device-legacy', '1234', 'hash', '2026-07-14T00:00:00.000Z');
    INSERT INTO accounts VALUES (
      'account-legacy', '테스트 차량', 'etas-user', 'cipher', '0000000000',
      'ECO_DTG_1000', '2026-07-14T00:00:00.000Z', '2026-07-14T00:00:00.000Z'
    );
  `);
  legacy.close();

  const database = new AppDatabase(databasePath);
  context.after(async () => {
    database.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const accounts = database.listAccounts("device-legacy");
  assert.equal(accounts.length, 1);
  assert.equal(accounts[0]?.id, "account-legacy");
  assert.equal(accounts[0]?.deviceId, "device-legacy");
});

function testConfig(dataDir: string): ServerConfig {
  return {
    host: "127.0.0.1",
    port: 3000,
    publicUrl: "https://etas.test",
    dataDir,
    databasePath: path.join(dataDir, "test.sqlite"),
    uploadMaxBytes: 1024 * 1024,
    corsOrigins: ["https://localhost"],
    adminAllowedCidrs: ["127.0.0.1/32", "::1/128", "192.0.2.0/24"],
    trustedProxyCidrs: [],
    masterKey: Buffer.alloc(32, 7),
    agentAddress: "127.0.0.1:50051",
    agentInsecure: false,
    workerIntervalMs: 100,
    telegram: {},
    legal: {
      operatorName: "테스트 운영자",
      representativeName: "홍길동",
      address: "서울특별시 테스트로 1",
      privacyOfficer: "개인정보 담당자",
      privacyContact: "privacy@example.org",
      servicePhone: "02-0000-0000",
      processingRole: "DIRECT_CONTROLLER",
      locationLegalReviewed: true,
      kotsaTransferConfirmed: true,
    },
  };
}

const testPassword = "test logins only";
const fixtureHash = hashAppPassword(testPassword);

async function provision(dataDir: string, username: string, legacyDeviceId?: string): Promise<void> {
  const database = new AppDatabase(testConfig(dataDir).databasePath);
  try {
    database.createAppUser({ username, passwordHash: await fixtureHash, legacyDeviceId });
  } finally {
    database.close();
  }
}

function loginPayload(username = "driver", password = testPassword) {
  return {
    username,
    password,
    privacyAccepted: true,
    locationAccepted: true,
    privacyVersion: PRIVACY_VERSION,
    locationTermsVersion: LOCATION_TERMS_VERSION,
  };
}

function multipart(
  boundary: string,
  fields: Array<{ name: string; value: string | Buffer; filename?: string }>,
): Buffer {
  const chunks: Buffer[] = [];
  for (const field of fields) {
    chunks.push(Buffer.from(`--${boundary}\r\n`));
    const disposition = field.filename
      ? `Content-Disposition: form-data; name="${field.name}"; filename="${field.filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`
      : `Content-Disposition: form-data; name="${field.name}"\r\n\r\n`;
    chunks.push(Buffer.from(disposition));
    chunks.push(Buffer.isBuffer(field.value) ? field.value : Buffer.from(field.value));
    chunks.push(Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return Buffer.concat(chunks);
}
