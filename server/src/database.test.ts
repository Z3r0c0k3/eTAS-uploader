import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { AppError } from "./app-error.js";
import { AppDatabase } from "./database.js";

test("관리자가 지정한 기존 기기만 계정과 제출 내역을 이전하고 기존 토큰은 무효화", (context) => {
  const dir = mkdtempSync(join(tmpdir(), "etas-users-"));
  const file = join(dir, "legacy.sqlite");
  const legacy = new AppDatabase(file);
  const device = legacy.createDevice({ id: "legacy", name: "same-name", tokenHash: "old-token" });
  legacy.createDevice({ id: "other", name: "other", tokenHash: "other-token" });
  const account = legacy.createAccount({
    id: "account", deviceId: device.id, alias: "sample", etasUser: "demo",
    passwordCipher: "cipher", deviceType: "ECO_DTG_1000",
  });
  const job = legacy.createSubmission({
    id: "job", deviceId: device.id, accountId: account.id, originalFileName: "sample.DTR",
    remoteFileName: "job.DTR", storedPath: "source.DTR", size: 5, sha256: "hash", mode: "VALIDATE_ONLY",
  });
  legacy.saveResultLink({
    submissionId: job.id, tokenHash: "result", payloadCipher: "payload",
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
  legacy.close();

  const raw = new DatabaseSync(file);
  raw.exec(`
    DROP TABLE app_users;
    INSERT INTO device_registration_keys
      (id, vehicle_number, key_hash, device_id, created_at, updated_at)
      VALUES ('sample', '0000', 'key-hash', 'legacy', '', '');
  `);
  raw.close();
  const db = new AppDatabase(file);
  context.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  assert.equal(db.findDeviceByTokenHash("old-token"), undefined);
  const fresh = db.createAppUser({ username: device.name, passwordHash: "fresh" });
  const newDevice = db.startAppSession(fresh.id, "fresh", "fresh-session")!;
  assert.notEqual(newDevice.id, device.id);
  assert.deepEqual(db.listAccounts(newDevice.id), []);
  assert.equal(db.findResultLinkCipher("result", newDevice.id), undefined);
  assert.equal(db.deleteDeviceData("other"), true);
  assert.deepEqual(db.listUnassignedDevices(), [device]);

  const moved = db.createAppUser({ username: "Moved", passwordHash: "hash", legacyDeviceId: device.id });
  assert.deepEqual(db.listUnassignedDevices(), []);
  const movedDevice = { ...device, name: "moved" };
  assert.deepEqual(db.startAppSession(moved.id, "hash", "session"), movedDevice);
  assert.equal(db.findDeviceByTokenHash("old-token"), undefined);
  assert.deepEqual(db.findDeviceByTokenHash("session"), movedDevice);
  assert.deepEqual(db.listAccounts(device.id), [account]);
  assert.deepEqual(db.getSubmission(job.id, device.id), job);
  assert.equal(db.findResultLinkCipher("result", device.id), "payload");
  assert.equal(db.deleteDeviceData(device.id), true);
  assert.equal(db.findAppUserForLogin("moved"), undefined);
  assert.equal(db.findDeviceByTokenHash("session"), undefined);
  assert.equal(db.findResultLinkCipher("result", device.id), undefined);
  assert.deepEqual(db.findDeviceByTokenHash("fresh-session"), newDevice);
});

test("서버가 재시작돼도 새 사용자의 세션을 유지하고 미지정 계정은 연결하지 않음", (context) => {
  const dir = mkdtempSync(join(tmpdir(), "etas-session-"));
  const file = join(dir, "app.sqlite");
  const db = new AppDatabase(file);
  db.insertAdminRow("accounts", {
    id: "unassigned", device_id: null, alias: "demo", etas_user: "sample", password_cipher: "cipher",
    business_number: "", device_type: "ECO_DTG_1000", created_at: "", updated_at: "",
  });
  const { id } = db.createAppUser({ username: "demo", passwordHash: "hash" });
  const device = db.startAppSession(id, "hash", "session")!;
  db.close();

  const reopened = new AppDatabase(file);
  context.after(() => {
    reopened.close();
    rmSync(dir, { recursive: true, force: true });
  });
  assert.deepEqual(reopened.findDeviceByTokenHash("session"), device);
  assert.deepEqual(reopened.listAccounts(device.id), []);
});

test("아이디와 기기 중복을 차단하고 관리용 테이블에서 인증 정보를 제외", (context) => {
  const db = new AppDatabase(":memory:");
  context.after(() => db.close());
  const user = db.createAppUser({ username: "demo", passwordHash: "hash" });
  assert.equal(user.lastLoginAt, "");
  assert.deepEqual(db.listAppUsers(), [user]);
  assert.deepEqual(Object.keys(user).sort(), ["active", "createdAt", "id", "lastLoginAt", "username"]);
  assert.deepEqual(db.findAppUserForLogin("DEMO"), { ...user, passwordHash: "hash" });
  const linked = db.startAppSession(user.id, "hash", "session")!;
  assert.throws(
    () => db.createAppUser({ username: "Demo", passwordHash: "hash" }),
    (err) => err instanceof AppError && err.statusCode === 409 && err.code === "USERNAME_TAKEN",
  );
  for (const legacyDeviceId of [linked.id, "missing"]) {
    assert.throws(
      () => db.createAppUser({ username: "new", passwordHash: "hash", legacyDeviceId }),
      (err) => err instanceof AppError && err.statusCode === 409 && err.code === "LEGACY_DEVICE_UNAVAILABLE",
    );
  }
  assert.deepEqual(db.listUnassignedDevices(), []);
  assert.equal(db.listAppUsers().length, 1);
  for (const table of ["app_users", "device_registration_keys"]) {
    assert.ok(!db.listAdminTables().some(({ name }) => name === table));
    assert.throws(() => db.readAdminTable(table, 1, 0));
    assert.throws(() => db.insertAdminRow(table, { id: "other" }));
    assert.throws(() => db.updateAdminRow(table, user.id, { active: 0 }));
    assert.throws(() => db.deleteAdminRow(table, user.id));
  }
  db.updateAdminRow("devices", linked.id, { token_hash: "injected" });
  assert.equal(db.findDeviceByTokenHash("injected"), undefined);
  assert.deepEqual(db.findDeviceByTokenHash("session"), linked);
});

test("세션은 마지막 로그인부터 150일 후 만료되며 로그아웃과 계정 변경 시 해지", (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 0, 1) });
  const db = new AppDatabase(":memory:");
  context.after(() => db.close());
  const { id } = db.createAppUser({ username: "demo", passwordHash: "first" });
  const device = db.startAppSession(id, "first", "a")!;
  assert.ok(device);
  assert.equal(db.listAppUsers()[0].lastLoginAt, new Date().toISOString());
  assert.deepEqual(db.startAppSession(id, "first", "b"), device);
  assert.equal(db.findDeviceByTokenHash("a"), undefined);
  db.endAppSession("a");
  assert.deepEqual(db.findDeviceByTokenHash("b"), device);
  db.endAppSession("b");
  assert.equal(db.findDeviceByTokenHash("b"), undefined);

  db.startAppSession(id, "first", "c");
  assert.equal(db.updateAppUser(id, { active: false })?.active, false);
  assert.equal(db.startAppSession(id, "first", "d"), undefined);
  assert.equal(db.updateAppUser(id, { active: true })?.active, true);
  assert.equal(db.findDeviceByTokenHash("c"), undefined);
  assert.deepEqual(db.startAppSession(id, "first", "e"), device);
  db.updateAppUser(id, { passwordHash: "second" });
  assert.equal(db.findDeviceByTokenHash("e"), undefined);
  assert.deepEqual(db.startAppSession(id, "second", "f"), device);
  assert.equal(db.startAppSession(id, "first", "stale"), undefined);
  const day = 24 * 60 * 60 * 1_000;
  context.mock.timers.tick(90 * day);
  assert.deepEqual(db.findDeviceByTokenHash("f"), device);
  // Activity never extends the absolute limit.
  context.mock.timers.tick(60 * day - 1);
  assert.deepEqual(db.findDeviceByTokenHash("f"), device);
  context.mock.timers.tick(1);
  assert.equal(db.findDeviceByTokenHash("f"), undefined);
});
