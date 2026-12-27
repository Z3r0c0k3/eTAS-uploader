import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { AppError } from "./app-error.js";

// Keep memory bounded on small hosts. The work factor is fixed by the version prefix.
const PREFIX = "scrypt:32768:8:3";
const DUMMY_SALT = randomBytes(16);
const DUMMY_DIGEST = randomBytes(32);

export function appUsername(value: unknown): string {
  if (typeof value !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{2,31}$/.test(value.trim())) {
    throw new AppError(400, "INVALID_USERNAME", "아이디는 영문 또는 숫자로 시작하는 3~32자입니다. 점, 밑줄, 하이픈을 사용할 수 있습니다.");
  }
  return value.trim().toLowerCase();
}

export function appPassword(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length < 10 || value.length > 128) {
    throw new AppError(400, "INVALID_PASSWORD", "비밀번호는 10~128자로 입력해주세요.");
  }
  // Do not change the password the user chose, including leading or trailing spaces.
  return value;
}

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
      (error, result) => error ? reject(error) : resolve(result));
  });
}

export async function hashAppPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const digest = await derive(password, salt);
  return [PREFIX, salt.toString("base64url"), digest.toString("base64url")].join(":");
}

export async function verifyAppPassword(password: string, encoded?: string): Promise<boolean> {
  // Use the same work for an unknown username or unusable hash.
  const fields = /^scrypt:32768:8:3:([A-Za-z0-9_-]{22}):([A-Za-z0-9_-]{43})$/.exec(encoded ?? "");
  const salt = fields ? Buffer.from(fields[1], "base64url") : DUMMY_SALT;
  const expected = fields ? Buffer.from(fields[2], "base64url") : DUMMY_DIGEST;
  const actual = await derive(password, salt);
  return timingSafeEqual(actual, expected) && Boolean(fields);
}

interface Attempt {
  count: number;
  until: number;
}

// Reserve before awaiting scrypt so parallel requests cannot bypass the limits.
export class AppLoginLimiter {
  private attempts = new Map<string, Attempt>();
  private running = 0;
  private cleanupAt = 0;

  async verify(ip: string, username: string, check: () => Promise<boolean>): Promise<boolean> {
    const now = Date.now();
    if (this.cleanupAt <= now) {
      for (const [key, entry] of this.attempts) {
        if (entry.until <= now) this.attempts.delete(key);
      }
      this.cleanupAt = now + 60_000;
    }
    const entries = [
      { key: `ip:${ip}`, limit: 20 },
      { key: `user:${username}`, limit: 8 },
    ].map(({ key, limit }) => {
      const current = this.attempts.get(key);
      const entry = current && current.until > now ? current : { count: 0, until: now + 15 * 60_000 };
      return { key, limit, entry };
    });
    if (this.running >= 3 || this.attempts.size >= 10_000 || entries.some(({ entry, limit }) => entry.count >= limit)) {
      throw new AppError(429, "LOGIN_RATE_LIMITED", "로그인 요청이 많습니다. 잠시 후 다시 시도해주세요.");
    }
    for (const { key, entry } of entries) {
      entry.count++;
      this.attempts.set(key, entry);
    }
    this.running++;
    try {
      const accepted = await check();
      if (accepted) {
        this.attempts.delete(`user:${username}`);
        entries[0].entry.count--;
      }
      return accepted;
    } finally {
      this.running--;
    }
  }
}
