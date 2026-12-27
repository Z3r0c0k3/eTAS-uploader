import {
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";

const PASSWORD_PREFIX = "scrypt";
const SCRYPT_N = 16_384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const PASSWORD_BYTES = 32;
const TOTP_STEP_SECONDS = 30;

export interface AdminSession {
  csrfToken: string;
  expiresAt: number;
}

export class AdminAuthenticator {
  readonly enabled: boolean;
  private readonly passwordHash: string;
  private readonly totpSecret: string;
  private readonly sessionSigningKey: Buffer;
  private readonly usedTotpCounters = new Set<number>();

  constructor(
    passwordHash: string | undefined,
    totpSecret: string | undefined,
    sessionSecret: Buffer,
    private readonly sessionLifetimeMs = 8 * 60 * 60 * 1_000,
  ) {
    this.enabled = Boolean(passwordHash || totpSecret);
    if (this.enabled && (!passwordHash || !totpSecret)) {
      throw new Error("ETAS_ADMIN_PASSWORD_HASH와 ETAS_ADMIN_TOTP_SECRET을 함께 설정해야 합니다");
    }
    this.passwordHash = passwordHash ?? "";
    this.totpSecret = normalizeBase32(totpSecret ?? "");
    this.sessionSigningKey = createHmac("sha256", sessionSecret)
      .update("etas-admin-credentials\0", "utf8")
      .update(this.passwordHash, "utf8")
      .update("\0", "utf8")
      .update(this.totpSecret, "utf8")
      .digest();
    if (this.enabled) {
      parsePasswordHash(this.passwordHash);
      decodeBase32(this.totpSecret);
    }
  }

  verifyCredentials(password: string, code: string, now = Date.now()): boolean {
    if (!this.enabled || !verifyAdminPassword(password, this.passwordHash)) return false;
    const counter = matchingTotpCounter(this.totpSecret, code, now);
    if (counter === undefined || this.usedTotpCounters.has(counter)) return false;
    this.usedTotpCounters.add(counter);
    const currentCounter = Math.floor(now / 1_000 / TOTP_STEP_SECONDS);
    for (const used of this.usedTotpCounters) {
      if (used < currentCounter - 1) this.usedTotpCounters.delete(used);
    }
    return true;
  }

  createSession(now = Date.now()): { token: string; session: AdminSession } {
    const session: AdminSession = {
      csrfToken: randomBytes(24).toString("base64url"),
      expiresAt: now + this.sessionLifetimeMs,
    };
    const payload = Buffer.from(JSON.stringify(session), "utf8").toString("base64url");
    return { token: `${payload}.${this.sign(payload)}`, session };
  }

  verifySession(token: string | undefined, now = Date.now()): AdminSession | undefined {
    if (!this.enabled || !token) return undefined;
    const [payload, signature, extra] = token.split(".");
    if (!payload || !signature || extra || !safeEqual(signature, this.sign(payload))) {
      return undefined;
    }
    try {
      const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Partial<AdminSession>;
      if (
        typeof parsed.csrfToken !== "string" ||
        !/^[A-Za-z0-9_-]{32}$/.test(parsed.csrfToken) ||
        typeof parsed.expiresAt !== "number" ||
        !Number.isSafeInteger(parsed.expiresAt) ||
        parsed.expiresAt <= now
      ) {
        return undefined;
      }
      return { csrfToken: parsed.csrfToken, expiresAt: parsed.expiresAt };
    } catch {
      return undefined;
    }
  }

  private sign(payload: string): string {
    return createHmac("sha256", this.sessionSigningKey)
      .update("etas-admin-session\0", "utf8")
      .update(payload, "utf8")
      .digest("base64url");
  }
}

export function hashAdminPassword(password: string, salt = randomBytes(16)): string {
  if (password.length < 12) throw new Error("관리자 비밀번호는 12자 이상이어야 합니다");
  const derived = scryptSync(password, salt, PASSWORD_BYTES, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: 64 * 1024 * 1024,
  });
  return [
    PASSWORD_PREFIX,
    SCRYPT_N,
    SCRYPT_R,
    SCRYPT_P,
    salt.toString("base64url"),
    derived.toString("base64url"),
  ].join(":");
}

export function verifyAdminPassword(password: string, encoded: string): boolean {
  try {
    const parsed = parsePasswordHash(encoded);
    const derived = scryptSync(password, parsed.salt, parsed.hash.length, {
      N: parsed.n,
      r: parsed.r,
      p: parsed.p,
      maxmem: 64 * 1024 * 1024,
    });
    return derived.length === parsed.hash.length && timingSafeEqual(derived, parsed.hash);
  } catch {
    return false;
  }
}

export function generateTotpSecret(bytes = 20): string {
  return encodeBase32(randomBytes(bytes));
}

export function totpCode(secret: string, now = Date.now()): string {
  const counter = Math.floor(now / 1_000 / TOTP_STEP_SECONDS);
  return hotp(normalizeBase32(secret), counter);
}

function matchingTotpCounter(secret: string, code: string, now: number): number | undefined {
  if (!/^\d{6}$/.test(code)) return undefined;
  const current = Math.floor(now / 1_000 / TOTP_STEP_SECONDS);
  for (const offset of [-1, 0, 1]) {
    const counter = current + offset;
    if (counter >= 0 && safeEqual(code, hotp(secret, counter))) return counter;
  }
  return undefined;
}

function hotp(secret: string, counter: number): string {
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac("sha1", decodeBase32(secret)).update(counterBuffer).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary = (digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return binary.toString().padStart(6, "0");
}

function parsePasswordHash(encoded: string): {
  n: number;
  r: number;
  p: number;
  salt: Buffer;
  hash: Buffer;
} {
  const [prefix, nValue, rValue, pValue, saltValue, hashValue, extra] = encoded.split(":");
  const n = Number(nValue);
  const r = Number(rValue);
  const p = Number(pValue);
  if (
    prefix !== PASSWORD_PREFIX ||
    extra ||
    n !== SCRYPT_N ||
    r !== SCRYPT_R ||
    p !== SCRYPT_P ||
    !saltValue ||
    !hashValue
  ) {
    throw new Error("관리자 비밀번호 해시 형식이 올바르지 않습니다");
  }
  const salt = Buffer.from(saltValue, "base64url");
  const hash = Buffer.from(hashValue, "base64url");
  if (salt.length < 16 || hash.length !== PASSWORD_BYTES) {
    throw new Error("관리자 비밀번호 해시 길이가 올바르지 않습니다");
  }
  return { n, r, p, salt, hash };
}

function normalizeBase32(value: string): string {
  return value.toUpperCase().replace(/[\s=-]/g, "");
}

function decodeBase32(value: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const normalized = normalizeBase32(value);
  if (!normalized || [...normalized].some((character) => !alphabet.includes(character))) {
    throw new Error("TOTP 비밀키는 Base32 형식이어야 합니다");
  }
  let bits = "";
  for (const character of normalized) {
    bits += alphabet.indexOf(character).toString(2).padStart(5, "0");
  }
  const bytes: number[] = [];
  for (let index = 0; index + 8 <= bits.length; index += 8) {
    bytes.push(Number.parseInt(bits.slice(index, index + 8), 2));
  }
  return Buffer.from(bytes);
}

export function encodeBase32(value: Buffer): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const byte of value) bits += byte.toString(2).padStart(8, "0");
  let encoded = "";
  for (let index = 0; index < bits.length; index += 5) {
    encoded += alphabet[Number.parseInt(bits.slice(index, index + 5).padEnd(5, "0"), 2)];
  }
  return encoded;
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}
