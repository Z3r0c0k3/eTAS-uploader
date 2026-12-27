import assert from "node:assert/strict";
import test from "node:test";

import {
  AdminAuthenticator,
  encodeBase32,
  generateTotpSecret,
  hashAdminPassword,
  totpCode,
  verifyAdminPassword,
} from "./admin-auth.js";
import { ADMIN_SCRIPT } from "./admin-ui.js";

const RFC_SECRET = encodeBase32(Buffer.from("1234567890".repeat(2), "ascii"));

test("관리자 비밀번호를 scrypt로 해시하고 검증", () => {
  const encoded = hashAdminPassword("a-secure-password", Buffer.alloc(16, 3));
  assert.equal(verifyAdminPassword("a-secure-password", encoded), true);
  assert.equal(verifyAdminPassword("wrong-password", encoded), false);
  assert.doesNotMatch(encoded, /a-secure-password/);
});

test("RFC TOTP 벡터의 마지막 6자리를 생성", () => {
  assert.equal(totpCode(RFC_SECRET, 59_000), "287082");
});

test("TOTP 재사용을 막고 만료되는 서명 세션을 발급", () => {
  const now = 1_780_000_000_000;
  const passwordHash = hashAdminPassword("a-secure-password", Buffer.alloc(16, 4));
  const auth = new AdminAuthenticator(passwordHash, RFC_SECRET, Buffer.alloc(32, 9), 60_000);
  const code = totpCode(RFC_SECRET, now);
  assert.equal(auth.verifyCredentials("a-secure-password", code, now), true);
  assert.equal(auth.verifyCredentials("a-secure-password", code, now), false);

  const { token, session } = auth.createSession(now);
  assert.deepEqual(auth.verifySession(token, now + 30_000), session);
  assert.equal(auth.verifySession(token, now + 60_001), undefined);
  assert.equal(auth.verifySession(`${token}x`, now), undefined);

  const rotated = new AdminAuthenticator(passwordHash, generateTotpSecret(), Buffer.alloc(32, 9));
  assert.equal(rotated.verifySession(token, now), undefined);
});

test("관리자 브라우저 스크립트 문법이 유효", () => {
  assert.doesNotThrow(() => new Function(ADMIN_SCRIPT));
});
