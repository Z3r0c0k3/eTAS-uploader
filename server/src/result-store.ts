import type { DatabaseSync } from "node:sqlite";
import type { SubmissionRecord } from "./domain.js";
import { hashToken, type SecretBox } from "./crypto.js";

export type Channel = "telegram" | "push" | "official";
export type OfficialRows = { label: string; value: string }[][];
export interface ResultTask {
  submissionId: string;
  channel: Channel;
  attempts: number;
  session: string | null;
}

export class ResultStore {
  constructor(private readonly db: DatabaseSync) {
    // This trigger commits with the final state, including retention timeouts.
    // Existing completed submissions never trigger notifications on an upgrade.
    db.exec(`
      CREATE TABLE IF NOT EXISTS push_devices (
        device_id TEXT PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
        session_hash TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, token_cipher TEXT NOT NULL
      );
      CREATE TRIGGER IF NOT EXISTS disconnect_push_device
      AFTER UPDATE OF session_token_hash ON app_users
      WHEN OLD.session_token_hash IS NOT NEW.session_token_hash
      BEGIN
        DELETE FROM push_devices WHERE device_id = OLD.device_id;
      END;
      CREATE TABLE IF NOT EXISTS result_tasks (
        submission_id TEXT NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
        channel TEXT NOT NULL CHECK(channel IN ('push','telegram','official')),
        session_hash TEXT, attempts INTEGER NOT NULL DEFAULT 0, due_ms INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'open',
        PRIMARY KEY (submission_id,channel)
      );
      CREATE INDEX IF NOT EXISTS result_tasks_due ON result_tasks(channel,status,due_ms);
      CREATE TABLE IF NOT EXISTS official_results (
        submission_id TEXT PRIMARY KEY REFERENCES result_links(submission_id) ON DELETE CASCADE,
        rows_cipher TEXT NOT NULL, fetched_at TEXT NOT NULL
      );
      CREATE TRIGGER IF NOT EXISTS schedule_result_notifications
      AFTER UPDATE OF state ON submissions
      WHEN NEW.state IN ('SUCCESS','FAILED','STALLED','READY_TO_TRANSMIT')
        AND OLD.state NOT IN ('SUCCESS','FAILED','STALLED','READY_TO_TRANSMIT')
      BEGIN
        INSERT OR IGNORE INTO result_tasks(submission_id,channel) VALUES(NEW.id,'telegram');
        INSERT OR IGNORE INTO result_tasks(submission_id,channel,session_hash)
          SELECT NEW.id,'push',p.session_hash FROM push_devices p
          WHERE p.device_id=NEW.device_id AND NEW.mode='TRANSMIT'
            AND NEW.state IN ('SUCCESS','FAILED','STALLED');
        INSERT OR IGNORE INTO result_tasks(submission_id,channel)
          SELECT NEW.id,'official' WHERE NEW.state='SUCCESS' AND NEW.mode='TRANSMIT'
          AND EXISTS(SELECT 1 FROM result_links WHERE submission_id=NEW.id);
      END;
    `);
  }

  register(deviceId: string, sessionHash: string, token: string, secrets: SecretBox): void {
    // Also remove a previous account's association when FCM reuses an installation token.
    this.db.prepare(`INSERT OR REPLACE INTO push_devices(device_id,session_hash,token_hash,token_cipher)
      SELECT device_id,session_token_hash,?,? FROM app_users
      WHERE device_id=? AND session_token_hash=? AND active=1 AND session_expires_at>?`)
      .run(hashToken(token), secrets.encrypt(token), deviceId, sessionHash, new Date().toISOString());
  }

  removeRegistration(deviceId: string, sessionHash: string, token?: string): void {
    this.db.prepare(`DELETE FROM push_devices WHERE device_id=? AND session_hash=?
      AND (? IS NULL OR token_hash=?)`)
      .run(deviceId, sessionHash, token ? 1 : null, token ? hashToken(token) : null);
  }

  target(deviceId: string, sessionHash: string, secrets: SecretBox): string | undefined {
    const row = this.db.prepare(`SELECT p.token_cipher FROM push_devices p
      JOIN app_users u ON u.device_id=p.device_id AND u.session_token_hash=p.session_hash
      WHERE p.device_id=? AND p.session_hash=? AND u.active=1 AND u.session_expires_at>?`)
      .get(deviceId, sessionHash, new Date().toISOString());
    return row ? secrets.decrypt(String(row.token_cipher)) : undefined;
  }

  purgeExpiredDevices(): void {
    this.db.prepare(`DELETE FROM push_devices WHERE NOT EXISTS(
      SELECT 1 FROM app_users u WHERE u.device_id=push_devices.device_id AND u.active=1
      AND u.session_token_hash=push_devices.session_hash AND u.session_expires_at>?)`)
      .run(new Date().toISOString());
  }

  claim(channel: Channel, now: number): ResultTask | undefined {
    // Lease instead of removing a task before the network call. Recover automatically after a crash.
    const row = this.db.prepare(`UPDATE result_tasks SET attempts=attempts+1,due_ms=?
      WHERE rowid=(SELECT rowid FROM result_tasks WHERE channel=? AND status='open'
      AND due_ms<=? ORDER BY due_ms,rowid LIMIT 1)
      RETURNING submission_id,attempts,session_hash`).get(now + 120_000, channel, now);
    if (!row) return undefined;
    return { submissionId: String(row.submission_id), channel, attempts: Number(row.attempts),
      session: row.session_hash === null ? null : String(row.session_hash) };
  }

  finish(task: ResultTask, status: "done" | "skipped" | "failed" | "open", dueMs = 0): void {
    this.db.prepare(`UPDATE result_tasks SET status=?,due_ms=?,
      session_hash=CASE WHEN ?='open' THEN session_hash ELSE NULL END
      WHERE submission_id=? AND channel=? AND attempts=?`)
      .run(status, dueMs, status, task.submissionId, task.channel, task.attempts);
  }

  form(id: string): string | undefined {
    const row = this.db.prepare("SELECT payload_cipher FROM result_links WHERE submission_id=? AND expires_at>?")
      .get(id, new Date().toISOString());
    return row && String(row.payload_cipher);
  }

  saveOfficial(id: string, encryptedRows: string): void {
    const now = new Date().toISOString();
    this.db.prepare(`INSERT OR REPLACE INTO official_results(submission_id,rows_cipher,fetched_at)
      SELECT submission_id,?,? FROM result_links WHERE submission_id=? AND expires_at>?`)
      .run(encryptedRows, now, id, now);
  }

  official(submission: SubmissionRecord, secrets: SecretBox): {
    status: "expired" | "available" | "pending" | "unavailable";
    rows: OfficialRows; fetchedAt?: string;
  } {
    if (submission.mode !== "TRANSMIT" || submission.state !== "SUCCESS") {
      return { status: "unavailable", rows: [] };
    }
    const row = this.db.prepare(`SELECT r.rows_cipher,r.fetched_at,t.status FROM result_links l
      LEFT JOIN official_results r ON l.submission_id=r.submission_id
      LEFT JOIN result_tasks t ON l.submission_id=t.submission_id AND t.channel='official'
      WHERE l.submission_id=? AND l.expires_at>?`).get(submission.id, new Date().toISOString());
    if (!row) return { status: submission.transmission.result_url ? "expired" : "unavailable", rows: [] };
    if (row.status === "open") return { status: "pending", rows: [] };
    if (row.rows_cipher) {
      return { status: "available", rows: JSON.parse(secrets.decrypt(String(row.rows_cipher))),
        fetchedAt: String(row.fetched_at) };
    }
    if (!row.status) {
      // A prior version may have captured a still-valid form. Queue only this user's requested report.
      this.db.prepare("INSERT OR IGNORE INTO result_tasks(submission_id,channel) VALUES(?,'official')")
        .run(submission.id);
    }
    return { status: !row.status ? "pending" : "unavailable", rows: [] };
  }
}
