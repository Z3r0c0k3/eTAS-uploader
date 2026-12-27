import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { ResultStore } from "./result-store.js";
import { APP_SESSION_DAYS } from "./domain.js";
import { AppError } from "./app-error.js";
import type {
  AccountRecord,
  AppUserRecord,
  DeviceType,
  DeviceRecord,
  InquiryRecord,
  InquiryType,
  SubmissionRecord,
  SubmissionState,
  SubmitMode,
} from "./domain.js";

type Row = Record<string, string | number | null>;

const APP_SESSION_MS = APP_SESSION_DAYS * 24 * 60 * 60 * 1_000;

const ACCOUNT_COLUMNS = `
  id TEXT PRIMARY KEY,
  device_id TEXT REFERENCES devices(id),
  alias TEXT NOT NULL,
  etas_user TEXT NOT NULL,
  password_cipher TEXT NOT NULL,
  business_number TEXT NOT NULL,
  device_type TEXT NOT NULL CHECK (device_type IN ('ECO_DTG_1000', 'ITR_100L', 'GNC_2000')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
`;

export type AdminDatabaseValue = string | number | null;

export interface AdminTableColumn {
  name: string;
  type: string;
  notNull: boolean;
  primaryKey: boolean;
  defaultValue: string | number | null;
}

export interface AdminTableSummary {
  name: string;
  rowCount: number;
}

export interface AdminTablePage {
  name: string;
  columns: AdminTableColumn[];
  primaryKey: string;
  rows: Row[];
  total: number;
  limit: number;
  offset: number;
}

const ADMIN_TABLES = [
  "devices",
  "accounts",
  "submissions",
  "result_links",
  "itr_batches",
  "itr_batch_files",
  "inquiries",
  "privacy_consents",
] as const;

export interface DispatchableSubmission extends SubmissionRecord {
  etasUser: string;
  passwordCipher: string;
}

export interface ItrBatchRecord {
  id: string;
  deviceId: string;
  accountId: string;
  mode: SubmitMode;
  state: "OPEN" | "FINALIZED";
  submissionId: string;
  createdAt: string;
  updatedAt: string;
}

export interface ItrBatchFileRecord {
  id: string;
  batchId: string;
  relativePath: string;
  fileName: string;
  nameKey: string;
  storedPath: string;
  size: number;
  sha256: string;
  createdAt: string;
}

export type ConsentDocumentType = "PRIVACY" | "LOCATION";

export interface PrivacyConsentRecord {
  documentType: ConsentDocumentType;
  version: string;
  agreedAt: string;
}

export class AppDatabase {
  private readonly db: DatabaseSync;
  readonly results: ResultStore;

  constructor(databasePath: string) {
    mkdirSync(path.dirname(databasePath), { recursive: true });
    this.db = new DatabaseSync(databasePath);
    try {
      chmodSync(databasePath, 0o600);
    } catch {
      // Windows 개발 환경 등 POSIX 권한을 지원하지 않는 파일시스템은 건너뛴다.
    }
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS devices (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS app_users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(trim(username)) > 0),
        password_hash TEXT NOT NULL CHECK (length(password_hash) > 0),
        device_id TEXT NOT NULL UNIQUE REFERENCES devices(id),
        active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
        created_at TEXT NOT NULL,
        last_login_at TEXT NOT NULL DEFAULT '',
        session_token_hash TEXT UNIQUE,
        session_expires_at TEXT,
        CHECK ((session_token_hash IS NULL) = (session_expires_at IS NULL))
      );

      CREATE TABLE IF NOT EXISTS device_registration_keys (
        id TEXT PRIMARY KEY,
        vehicle_number TEXT NOT NULL UNIQUE,
        key_hash TEXT NOT NULL UNIQUE,
        device_id TEXT UNIQUE REFERENCES devices(id),
        active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
        claimed_at TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS accounts (${ACCOUNT_COLUMNS});

      CREATE TABLE IF NOT EXISTS submissions (
        id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL REFERENCES devices(id),
        account_id TEXT NOT NULL REFERENCES accounts(id),
        original_file_name TEXT NOT NULL,
        remote_file_name TEXT NOT NULL,
        stored_path TEXT NOT NULL,
        size INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        device_type TEXT NOT NULL DEFAULT 'ECO_DTG_1000',
        file_count INTEGER NOT NULL DEFAULT 1,
        idempotency_key TEXT,
        mode TEXT NOT NULL CHECK (mode IN ('VALIDATE_ONLY', 'TRANSMIT')),
        state TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        next_attempt_at TEXT NOT NULL,
        error_code TEXT NOT NULL DEFAULT '',
        error_message TEXT NOT NULL DEFAULT '',
        outputs_json TEXT NOT NULL DEFAULT '[]',
        validation_json TEXT NOT NULL DEFAULT '{}',
        transmission_json TEXT NOT NULL DEFAULT '{}',
        agent_reply_json TEXT NOT NULL DEFAULT '{}',
        input_deleted_at TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_submissions_device_created
        ON submissions(device_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_submissions_state_next
        ON submissions(state, next_attempt_at);

      CREATE TABLE IF NOT EXISTS result_links (
        submission_id TEXT PRIMARY KEY REFERENCES submissions(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        payload_cipher TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS itr_batches (
        id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL REFERENCES devices(id),
        account_id TEXT NOT NULL REFERENCES accounts(id),
        mode TEXT NOT NULL CHECK (mode IN ('VALIDATE_ONLY', 'TRANSMIT')),
        state TEXT NOT NULL CHECK (state IN ('OPEN', 'FINALIZED')),
        submission_id TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS itr_batch_files (
        id TEXT PRIMARY KEY,
        batch_id TEXT NOT NULL REFERENCES itr_batches(id) ON DELETE CASCADE,
        relative_path TEXT NOT NULL,
        file_name TEXT NOT NULL,
        name_key TEXT NOT NULL,
        stored_path TEXT NOT NULL,
        size INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(batch_id, name_key)
      );
      CREATE INDEX IF NOT EXISTS idx_itr_batch_files_batch ON itr_batch_files(batch_id);

      CREATE TABLE IF NOT EXISTS inquiries (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL CHECK (type IN ('PURCHASE', 'SUPPORT')),
        contact TEXT NOT NULL,
        vehicle_number TEXT NOT NULL DEFAULT '',
        message TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_inquiries_created ON inquiries(created_at DESC);

      CREATE TABLE IF NOT EXISTS privacy_consents (
        id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
        document_type TEXT NOT NULL CHECK (document_type IN ('PRIVACY', 'LOCATION')),
        version TEXT NOT NULL,
        ip_hash TEXT NOT NULL,
        user_agent_hash TEXT NOT NULL,
        agreed_at TEXT NOT NULL,
        UNIQUE(device_id, document_type, version)
      );
      CREATE INDEX IF NOT EXISTS idx_privacy_consents_device
        ON privacy_consents(device_id, agreed_at DESC);
    `);
    this.migrateAccountsToDevices();
    this.migrateSubmissionInputs();
    this.results = new ResultStore(this.db);
    this.purgeExpiredInquiries(90);
  }

  close(): void {
    this.db.close();
  }

  listAdminTables(): AdminTableSummary[] {
    return ADMIN_TABLES.map((name) => ({
      name,
      rowCount: number(
        this.db.prepare(`SELECT COUNT(*) AS count FROM ${quoteIdentifier(name)}`).get() as Row,
        "count",
      ),
    }));
  }

  readAdminTable(name: string, limit: number, offset: number): AdminTablePage {
    const table = adminTable(name);
    const columns = this.adminTableColumns(table);
    const primaryKeys = columns.filter((column) => column.primaryKey);
    if (primaryKeys.length !== 1) throw new Error("단일 기본 키가 있는 테이블만 관리할 수 있습니다");
    const primaryKey = primaryKeys[0]!.name;
    const total = number(
      this.db.prepare(`SELECT COUNT(*) AS count FROM ${quoteIdentifier(table)}`).get() as Row,
      "count",
    );
    const rows = this.db
      .prepare(
        `SELECT * FROM ${quoteIdentifier(table)} ORDER BY ${quoteIdentifier(primaryKey)} LIMIT ? OFFSET ?`,
      )
      .all(limit, offset) as Row[];
    return { name: table, columns, primaryKey, rows, total, limit, offset };
  }

  insertAdminRow(name: string, values: Record<string, AdminDatabaseValue>): void {
    const table = adminTable(name);
    const columns = this.adminTableColumns(table);
    const entries = validatedAdminValues(columns, values);
    if (entries.length === 0) throw new Error("추가할 값을 하나 이상 입력하세요");
    const names = entries.map(([column]) => quoteIdentifier(column)).join(", ");
    const placeholders = entries.map(() => "?").join(", ");
    this.db
      .prepare(`INSERT INTO ${quoteIdentifier(table)} (${names}) VALUES (${placeholders})`)
      .run(...entries.map(([, value]) => value));
  }

  updateAdminRow(
    name: string,
    key: string,
    values: Record<string, AdminDatabaseValue>,
  ): boolean {
    const table = adminTable(name);
    const columns = this.adminTableColumns(table);
    const primaryKeys = columns.filter((column) => column.primaryKey);
    if (primaryKeys.length !== 1) throw new Error("단일 기본 키가 있는 테이블만 관리할 수 있습니다");
    const primaryKey = primaryKeys[0]!.name;
    const entries = validatedAdminValues(columns, values, primaryKey);
    if (entries.length === 0) throw new Error("수정할 값을 하나 이상 입력하세요");
    const assignments = entries
      .map(([column]) => `${quoteIdentifier(column)} = ?`)
      .join(", ");
    const result = this.db
      .prepare(
        `UPDATE ${quoteIdentifier(table)} SET ${assignments} WHERE ${quoteIdentifier(primaryKey)} = ?`,
      )
      .run(...entries.map(([, value]) => value), key);
    return result.changes > 0;
  }

  deleteAdminRow(name: string, key: string): boolean {
    const table = adminTable(name);
    const columns = this.adminTableColumns(table);
    const primaryKeys = columns.filter((column) => column.primaryKey);
    if (primaryKeys.length !== 1) throw new Error("단일 기본 키가 있는 테이블만 관리할 수 있습니다");
    const result = this.db
      .prepare(
        `DELETE FROM ${quoteIdentifier(table)} WHERE ${quoteIdentifier(primaryKeys[0]!.name)} = ?`,
      )
      .run(key);
    return result.changes > 0;
  }

  private adminTableColumns(name: string): AdminTableColumn[] {
    const rows = this.db.prepare(`PRAGMA table_info(${quoteIdentifier(name)})`).all() as Row[];
    return rows.map((row) => ({
      name: string(row, "name"),
      type: string(row, "type"),
      notNull: number(row, "notnull") === 1,
      primaryKey: number(row, "pk") > 0,
      defaultValue: row.dflt_value,
    }));
  }

  recoverInterrupted(): void {
    const now = timestamp();
    this.db
      .prepare(
        `UPDATE submissions
         SET state = 'RETRY_WAIT', next_attempt_at = ?, updated_at = ?,
             error_code = 'SERVER_RESTARTED',
             error_message = '서버 재시작으로 Windows 전달을 다시 시도합니다'
         WHERE state = 'FORWARDING'`,
      )
      .run(now, now);
  }

  createDevice(input: {
    id: string;
    name: string;
    tokenHash: string;
  }): DeviceRecord {
    const now = timestamp();
    this.db
      .prepare("INSERT INTO devices(id, name, token_hash, created_at) VALUES (?, ?, ?, ?)")
      .run(input.id, input.name, input.tokenHash, now);
    return { id: input.id, name: input.name, createdAt: now };
  }

  recordConsent(input: {
    id: string;
    deviceId: string;
    documentType: ConsentDocumentType;
    version: string;
    ipHash: string;
    userAgentHash: string;
  }): PrivacyConsentRecord {
    const agreedAt = timestamp();
    this.db
      .prepare(
        `INSERT INTO privacy_consents(
          id, device_id, document_type, version, ip_hash, user_agent_hash, agreed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(device_id, document_type, version) DO NOTHING`,
      )
      .run(
        input.id,
        input.deviceId,
        input.documentType,
        input.version,
        input.ipHash,
        input.userAgentHash,
        agreedAt,
      );
    return this.listConsents(input.deviceId).find(
      (item) => item.documentType === input.documentType && item.version === input.version,
    )!;
  }

  listConsents(deviceId: string): PrivacyConsentRecord[] {
    return (
      this.db
        .prepare(
          `SELECT document_type, version, agreed_at FROM privacy_consents
           WHERE device_id = ? ORDER BY agreed_at DESC`,
        )
        .all(deviceId) as Row[]
    ).map((row) => ({
      documentType: string(row, "document_type") as ConsentDocumentType,
      version: string(row, "version"),
      agreedAt: string(row, "agreed_at"),
    }));
  }

  hasConsent(deviceId: string, documentType: ConsentDocumentType, version: string): boolean {
    return this.db
      .prepare(
        `SELECT 1 FROM privacy_consents
         WHERE device_id = ? AND document_type = ? AND version = ?`,
      )
      .get(deviceId, documentType, version) !== undefined;
  }

  listAppUsers(): AppUserRecord[] {
    const users = this.db.prepare(
      `SELECT id, username, active, created_at, last_login_at
       FROM app_users ORDER BY username`,
    ).all() as Row[];
    return users.map(appUserFromRow);
  }

  listUnassignedDevices(): DeviceRecord[] {
    const devices = this.db.prepare(
      `SELECT d.id, d.name, d.created_at FROM devices d
       WHERE NOT EXISTS (SELECT 1 FROM app_users u WHERE u.device_id = d.id)
       ORDER BY d.created_at, d.id`,
    ).all() as Row[];
    return devices.map(deviceFromRow);
  }

  createAppUser(input: {
    username: string;
    passwordHash: string;
    legacyDeviceId?: string;
  }): AppUserRecord {
    const id = randomUUID();
    const username = input.username.trim().toLowerCase();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      if (this.db.prepare("SELECT 1 FROM app_users WHERE username = ?").get(username)) {
        throw new AppError(409, "USERNAME_TAKEN", "이미 사용 중인 아이디입니다");
      }
      let deviceId = input.legacyDeviceId;
      if (deviceId === undefined) {
        deviceId = randomUUID();
        // The old, non-null devices.token_hash column no longer authorizes requests.
        this.createDevice({ id: deviceId, name: username, tokenHash: `unused:${deviceId}` });
      } else {
        const available = this.db.prepare(
          `SELECT 1 FROM devices d WHERE d.id = ?
           AND NOT EXISTS (SELECT 1 FROM app_users u WHERE u.device_id = d.id)`,
        ).get(deviceId);
        if (!available) {
          throw new AppError(409, "LEGACY_DEVICE_UNAVAILABLE", "해당 기기를 찾을 수 없거나 이미 계정에 연결되어 있습니다");
        }
      }
      const user = this.db.prepare(
        `INSERT INTO app_users(id, username, password_hash, device_id, created_at)
         VALUES (?, ?, ?, ?, ?)
         RETURNING id, username, active, created_at, last_login_at`,
      ).get(id, username, input.passwordHash, deviceId, timestamp()) as Row;
      const record = appUserFromRow(user);
      this.db.exec("COMMIT");
      return record;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  findAppUserForLogin(username: string): (AppUserRecord & { passwordHash: string }) | undefined {
    const row = this.db.prepare(
      `SELECT id, username, active, created_at, last_login_at, password_hash
       FROM app_users WHERE username = ?`,
    ).get(username.trim()) as Row | undefined;
    return row ? { ...appUserFromRow(row), passwordHash: string(row, "password_hash") } : undefined;
  }

  startAppSession(id: string, expectedPasswordHash: string, tokenHash: string): DeviceRecord | undefined {
    if (!tokenHash) return undefined;
    const now = Date.now();
    // Compare again when replacing the single session: the password may have changed during verification.
    const user = this.db.prepare(
      `UPDATE app_users SET session_token_hash = ?, session_expires_at = ?, last_login_at = ?
       WHERE id = ? AND active = 1 AND password_hash = ?
       RETURNING device_id AS id, username AS name,
         (SELECT created_at FROM devices WHERE id = app_users.device_id) AS created_at`,
    ).get(
      tokenHash,
      new Date(now + APP_SESSION_MS).toISOString(),
      new Date(now).toISOString(),
      id,
      expectedPasswordHash,
    ) as Row | undefined;
    return user ? deviceFromRow(user) : undefined;
  }

  findDeviceByTokenHash(tokenHash: string): DeviceRecord | undefined {
    const row = this.db.prepare(
      `SELECT d.id, u.username AS name, d.created_at FROM devices d
       JOIN app_users u ON u.device_id = d.id
       WHERE u.session_token_hash = ? AND u.active = 1 AND u.session_expires_at > ?`,
    ).get(tokenHash, timestamp()) as Row | undefined;
    return row ? deviceFromRow(row) : undefined;
  }

  endAppSession(tokenHash: string): void {
    this.db.prepare(
      `UPDATE app_users SET session_token_hash = NULL, session_expires_at = NULL
       WHERE session_token_hash = ?`,
    ).run(tokenHash);
  }

  updateAppUser(id: string, changes: { active?: boolean; passwordHash?: string }): AppUserRecord | undefined {
    const revoke = changes.active === false || changes.passwordHash !== undefined;
    const row = this.db.prepare(
      `UPDATE app_users SET active = COALESCE(?, active), password_hash = COALESCE(?, password_hash),
         session_token_hash = CASE WHEN ? THEN NULL ELSE session_token_hash END,
         session_expires_at = CASE WHEN ? THEN NULL ELSE session_expires_at END
       WHERE id = ?
       RETURNING id, username, active, created_at, last_login_at`,
    ).get(
      changes.active === undefined ? null : Number(changes.active),
      changes.passwordHash ?? null,
      Number(revoke),
      Number(revoke),
      id,
    ) as Row | undefined;
    return row ? appUserFromRow(row) : undefined;
  }

  createInquiry(input: {
    id: string;
    type: InquiryType;
    contact: string;
    vehicleNumber: string;
    message: string;
  }): InquiryRecord {
    const createdAt = timestamp();
    this.db
      .prepare(
        `INSERT INTO inquiries(id, type, contact, vehicle_number, message, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(input.id, input.type, input.contact, input.vehicleNumber, input.message, createdAt);
    return { ...input, createdAt };
  }

  listInquiries(limit = 100): InquiryRecord[] {
    return (
      this.db
        .prepare(
          `SELECT id, type, contact, vehicle_number, message, created_at
           FROM inquiries ORDER BY created_at DESC LIMIT ?`,
        )
        .all(limit) as Row[]
    ).map(inquiryFromRow);
  }

  deleteInquiry(id: string): boolean {
    return Boolean(this.db.prepare("DELETE FROM inquiries WHERE id = ?").run(id).changes);
  }

  purgeExpiredInquiries(retentionDays: number): number {
    const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1_000).toISOString();
    return Number(this.db.prepare("DELETE FROM inquiries WHERE created_at < ?").run(cutoff).changes);
  }

  createAccount(input: {
    id: string;
    deviceId: string;
    alias: string;
    etasUser: string;
    passwordCipher: string;
    deviceType: AccountRecord["deviceType"];
  }): AccountRecord {
    const now = timestamp();
    this.db
      .prepare(
        `INSERT INTO accounts(
          id, device_id, alias, etas_user, password_cipher, business_number, device_type,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.deviceId,
        input.alias,
        input.etasUser,
        input.passwordCipher,
        "",
        input.deviceType,
        now,
        now,
      );
    return {
      id: input.id,
      deviceId: input.deviceId,
      alias: input.alias,
      etasUser: input.etasUser,
      deviceType: input.deviceType,
      createdAt: now,
      updatedAt: now,
    };
  }

  listAccounts(deviceId: string): AccountRecord[] {
    return (
      this.db
        .prepare(
          `SELECT id, device_id, alias, etas_user, device_type, created_at, updated_at
           FROM accounts WHERE device_id = ? ORDER BY created_at`,
        )
        .all(deviceId) as Row[]
    ).map(accountFromRow);
  }

  accountExistsForDevice(id: string, deviceId: string): boolean {
    return this.db
      .prepare("SELECT 1 AS found FROM accounts WHERE id = ? AND device_id = ?")
      .get(id, deviceId) !== undefined;
  }

  getAccountForDevice(id: string, deviceId: string): AccountRecord | undefined {
    return this.listAccounts(deviceId).find((account) => account.id === id);
  }

  hasUndispatchedSubmissions(accountId: string): boolean {
    return this.db.prepare(
      "SELECT 1 FROM submissions WHERE account_id = ? AND state IN ('RECEIVED', 'RETRY_WAIT', 'FORWARDING') LIMIT 1",
    ).get(accountId) !== undefined;
  }

  updateAccount(input: {
    id: string;
    deviceId: string;
    alias: string;
    etasUser: string;
    passwordCipher: string;
    deviceType: AccountRecord["deviceType"];
  }): AccountRecord | undefined {
    const result = this.db
      .prepare(
        `UPDATE accounts SET alias = ?, etas_user = ?, password_cipher = ?,
         device_type = ?, updated_at = ?
         WHERE id = ? AND device_id = ?`,
      )
      .run(
        input.alias,
        input.etasUser,
        input.passwordCipher,
        input.deviceType,
        timestamp(),
        input.id,
        input.deviceId,
      );
    if (!result.changes) return undefined;
    return this.listAccounts(input.deviceId).find((account) => account.id === input.id);
  }

  private migrateAccountsToDevices(): void {
    const columns = this.db.prepare("PRAGMA table_info(accounts)").all() as Row[];
    const legacyAccounts = !columns.some((column) => column.name === "device_id");
    if (legacyAccounts) {
      this.db.exec("ALTER TABLE accounts ADD COLUMN device_id TEXT REFERENCES devices(id)");
    }
    const schema = this.db.prepare("SELECT sql FROM sqlite_master WHERE name = 'accounts'").get();
    if (!String(schema?.sql).includes("GNC_2000")) {
      // SQLite cannot ALTER a CHECK constraint. Preserve account IDs and referencing jobs.
      this.db.exec("PRAGMA foreign_keys = OFF");
      try {
        this.db.exec(`
          BEGIN IMMEDIATE;
          CREATE TABLE accounts_new (${ACCOUNT_COLUMNS});
          INSERT INTO accounts_new SELECT id, device_id, alias, etas_user, password_cipher,
            business_number, device_type, created_at, updated_at FROM accounts;
          DROP TABLE accounts;
          ALTER TABLE accounts_new RENAME TO accounts;
        `);
        if (this.db.prepare("PRAGMA foreign_key_check").get()) {
          throw new Error("계정 이전 중 참조가 끊어진 데이터가 발견되었습니다");
        }
        this.db.exec("COMMIT");
      } catch (error) {
        this.db.exec("ROLLBACK");
        throw error;
      } finally {
        this.db.exec("PRAGMA foreign_keys = ON");
      }
    }

    const devices = this.db
      .prepare("SELECT id FROM devices ORDER BY created_at, id")
      .all() as Row[];
    const accounts = this.db
      .prepare("SELECT id, device_id FROM accounts ORDER BY created_at, id")
      .all() as Row[];
    const usedDevices = new Set(
      accounts.map((account) => account.device_id).filter((value): value is string => typeof value === "string"),
    );

    for (const account of accounts) {
      if (typeof account.device_id === "string") continue;
      const candidates = this.db
        .prepare("SELECT DISTINCT device_id FROM submissions WHERE account_id = ? ORDER BY device_id")
        .all(account.id) as Row[];
      const inferred = candidates.length === 1 ? candidates[0]?.device_id : undefined;
      // Only the original migration can infer ownership from a single device.
      // A newly provisioned user must never inherit an unassigned account on restart.
      const fallback = legacyAccounts && devices.length === 1 && accounts.length === 1
        ? devices[0]?.id
        : undefined;
      const deviceId = typeof inferred === "string" ? inferred : typeof fallback === "string" ? fallback : undefined;
      if (!deviceId || usedDevices.has(deviceId)) continue;
      this.db.prepare("UPDATE accounts SET device_id = ? WHERE id = ?").run(deviceId, account.id);
      usedDevices.add(deviceId);
    }

    this.db.exec(
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_device_unique ON accounts(device_id) WHERE device_id IS NOT NULL",
    );
  }

  private migrateSubmissionInputs(): void {
    const columns = this.db.prepare("PRAGMA table_info(submissions)").all() as Row[];
    if (!columns.some((column) => column.name === "device_type")) {
      this.db.exec(
        "ALTER TABLE submissions ADD COLUMN device_type TEXT NOT NULL DEFAULT 'ECO_DTG_1000'",
      );
    }
    if (!columns.some((column) => column.name === "file_count")) {
      this.db.exec("ALTER TABLE submissions ADD COLUMN file_count INTEGER NOT NULL DEFAULT 1");
    }
    if (!columns.some((column) => column.name === "input_deleted_at")) {
      this.db.exec("ALTER TABLE submissions ADD COLUMN input_deleted_at TEXT NOT NULL DEFAULT ''");
    }
    if (!columns.some((column) => column.name === "idempotency_key")) {
      this.db.exec("ALTER TABLE submissions ADD COLUMN idempotency_key TEXT");
    }
    // NULL keeps manual submissions and previous clients repeatable.
    this.db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_submission_idempotency
      ON submissions(device_id, account_id, device_type, mode, idempotency_key)`);
  }

  createItrBatch(input: {
    id: string;
    deviceId: string;
    accountId: string;
    mode: SubmitMode;
  }): ItrBatchRecord {
    const now = timestamp();
    this.db
      .prepare(
        `INSERT INTO itr_batches(
          id, device_id, account_id, mode, state, submission_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'OPEN', '', ?, ?)`,
      )
      .run(input.id, input.deviceId, input.accountId, input.mode, now, now);
    return this.getItrBatch(input.id, input.deviceId)!;
  }

  getItrBatch(id: string, deviceId?: string): ItrBatchRecord | undefined {
    const row = this.db
      .prepare(
        `SELECT id, device_id, account_id, mode, state, submission_id, created_at, updated_at
         FROM itr_batches WHERE id = ?${deviceId ? " AND device_id = ?" : ""}`,
      )
      .get(...(deviceId ? [id, deviceId] : [id])) as Row | undefined;
    return row ? itrBatchFromRow(row) : undefined;
  }

  findItrBatchFile(batchId: string, nameKey: string): ItrBatchFileRecord | undefined {
    const row = this.db
      .prepare("SELECT * FROM itr_batch_files WHERE batch_id = ? AND name_key = ?")
      .get(batchId, nameKey) as Row | undefined;
    return row ? itrBatchFileFromRow(row) : undefined;
  }

  listItrBatchFiles(batchId: string): ItrBatchFileRecord[] {
    return (
      this.db
        .prepare("SELECT * FROM itr_batch_files WHERE batch_id = ? ORDER BY file_name, id")
        .all(batchId) as Row[]
    ).map(itrBatchFileFromRow);
  }

  addItrBatchFile(input: {
    id: string;
    batchId: string;
    relativePath: string;
    fileName: string;
    nameKey: string;
    storedPath: string;
    size: number;
    sha256: string;
  }): ItrBatchFileRecord {
    const now = timestamp();
    this.db
      .prepare(
        `INSERT INTO itr_batch_files(
          id, batch_id, relative_path, file_name, name_key, stored_path, size, sha256, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.batchId,
        input.relativePath,
        input.fileName,
        input.nameKey,
        input.storedPath,
        input.size,
        input.sha256,
        now,
      );
    return this.findItrBatchFile(input.batchId, input.nameKey)!;
  }

  deleteItrBatch(id: string, deviceId: string): boolean {
    return Boolean(
      this.db.prepare("DELETE FROM itr_batches WHERE id = ? AND device_id = ? AND state = 'OPEN'").run(id, deviceId).changes,
    );
  }

  finalizeItrBatch(id: string, deviceId: string, submissionId: string): ItrBatchRecord | undefined {
    const result = this.db
      .prepare(
        `UPDATE itr_batches SET state = 'FINALIZED', submission_id = ?, updated_at = ?
         WHERE id = ? AND device_id = ? AND state = 'OPEN'`,
      )
      .run(submissionId, timestamp(), id, deviceId);
    return result.changes ? this.getItrBatch(id, deviceId) : undefined;
  }

  clearItrBatchFiles(batchId: string): number {
    return Number(
      this.db.prepare("DELETE FROM itr_batch_files WHERE batch_id = ?").run(batchId).changes,
    );
  }

  createSubmission(input: {
    id: string;
    deviceId: string;
    accountId: string;
    originalFileName: string;
    remoteFileName: string;
    storedPath: string;
    size: number;
    sha256: string;
    deviceType?: DeviceType;
    fileCount?: number;
    idempotencyKey?: string;
    mode: SubmitMode;
  }): SubmissionRecord {
    const now = timestamp();
    const deviceType = input.deviceType ?? "ECO_DTG_1000";
    const inserted = this.db
      .prepare(
        `INSERT INTO submissions(
          id, device_id, account_id, original_file_name, remote_file_name,
          stored_path, size, sha256, device_type, file_count, mode, state,
          next_attempt_at, created_at, updated_at, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'RECEIVED', ?, ?, ?, ?)
        ON CONFLICT(device_id, account_id, device_type, mode, idempotency_key) DO NOTHING`,
      )
      .run(
        input.id,
        input.deviceId,
        input.accountId,
        input.originalFileName,
        input.remoteFileName,
        input.storedPath,
        input.size,
        input.sha256,
        deviceType,
        input.fileCount ?? 1,
        input.mode,
        now,
        now,
        now,
        input.idempotencyKey ?? null,
      );
    if (!inserted.changes && input.idempotencyKey) {
      const existing = this.db.prepare(
        `${submissionSelect()} WHERE s.device_id = ? AND s.account_id = ?
         AND s.device_type = ? AND s.mode = ? AND s.idempotency_key = ?`,
      ).get(input.deviceId, input.accountId, deviceType, input.mode, input.idempotencyKey) as Row;
      return submissionFromRow(existing);
    }
    return this.getSubmission(input.id, input.deviceId)!;
  }

  getSubmission(id: string, deviceId?: string): SubmissionRecord | undefined {
    const where = deviceId ? "s.id = ? AND s.device_id = ?" : "s.id = ?";
    const params = deviceId ? [id, deviceId] : [id];
    const row = this.db
      .prepare(`${submissionSelect()} WHERE ${where}`)
      .get(...params) as Row | undefined;
    return row ? submissionFromRow(row) : undefined;
  }

  listSubmissions(deviceId: string, limit: number): SubmissionRecord[] {
    return (
      this.db
        .prepare(`${submissionSelect()} WHERE s.device_id = ? ORDER BY s.created_at DESC LIMIT ?`)
        .all(deviceId, limit) as Row[]
    ).map(submissionFromRow);
  }

  findNextDispatchable(): DispatchableSubmission | undefined {
    const row = this.db
      .prepare(
        `${submissionSelect(", a.etas_user, a.password_cipher")}
         WHERE s.state IN ('RECEIVED', 'RETRY_WAIT') AND s.next_attempt_at <= ?
         ORDER BY s.created_at LIMIT 1`,
      )
      .get(timestamp()) as Row | undefined;
    if (!row) return undefined;
    return {
      ...submissionFromRow(row),
      etasUser: string(row, "etas_user"),
      passwordCipher: string(row, "password_cipher"),
    };
  }

  markForwarding(id: string): void {
    this.updateState(id, "FORWARDING", {
      errorCode: "",
      errorMessage: "",
      nextAttemptAt: timestamp(),
    });
  }

  markRetry(id: string, attempts: number, errorCode: string, errorMessage: string): void {
    const delayMs = Math.min(300_000, 2_000 * 2 ** Math.min(attempts, 7));
    this.db
      .prepare(
        `UPDATE submissions
         SET state = 'RETRY_WAIT', attempts = ?, next_attempt_at = ?,
             error_code = ?, error_message = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        attempts,
        new Date(Date.now() + delayMs).toISOString(),
        errorCode,
        errorMessage,
        timestamp(),
        id,
      );
  }

  applyAgentReply(id: string, reply: Record<string, unknown>): SubmissionRecord {
    const sanitizedReply = withoutResultForm(reply);
    const state = agentState(sanitizedReply.state);
    this.db
      .prepare(
        `UPDATE submissions
         SET state = ?, error_code = ?, error_message = ?, outputs_json = ?,
             validation_json = ?, transmission_json = ?, agent_reply_json = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(
        state,
        text(sanitizedReply.error_code),
        text(sanitizedReply.error_message),
        json(sanitizedReply.outputs, []),
        json(sanitizedReply.validation, {}),
        json(sanitizedReply.transmission, {}),
        JSON.stringify(sanitizedReply),
        timestamp(),
        id,
      );
    return this.getSubmission(id)!;
  }

  listSubmissionInputsForPurge(maxRetryDays: number): SubmissionRecord[] {
    const cutoff = new Date(Date.now() - maxRetryDays * 24 * 60 * 60 * 1_000).toISOString();
    return (
      this.db
        .prepare(
          `${submissionSelect()}
           WHERE s.input_deleted_at = '' AND (
             s.state IN ('READY_TO_TRANSMIT', 'SUCCESS', 'FAILED', 'STALLED')
             OR s.created_at < ?
           )`,
        )
        .all(cutoff) as Row[]
    ).map(submissionFromRow);
  }

  markSubmissionInputDeleted(id: string, expired = false): void {
    const now = timestamp();
    if (expired) {
      this.db
        .prepare(
          `UPDATE submissions SET input_deleted_at = ?, state = 'FAILED',
           error_code = 'INPUT_RETENTION_EXPIRED',
           error_message = '개인정보 보호를 위해 7일이 지난 재시도 원본을 삭제했습니다',
           updated_at = ? WHERE id = ?`,
        )
        .run(now, now, id);
      return;
    }
    this.db
      .prepare("UPDATE submissions SET input_deleted_at = ?, updated_at = ? WHERE id = ?")
      .run(now, now, id);
  }

  purgeExpiredResultLinks(): number {
    return Number(
      this.db.prepare("DELETE FROM result_links WHERE expires_at <= ?").run(timestamp()).changes,
    );
  }

  purgeExpiredSubmissionHistory(retentionDays: number): number {
    const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1_000).toISOString();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare(
          `DELETE FROM itr_batches WHERE submission_id IN (
             SELECT id FROM submissions WHERE created_at < ? AND input_deleted_at <> ''
           )`,
        )
        .run(cutoff);
      const deleted = Number(
        this.db
          .prepare("DELETE FROM submissions WHERE created_at < ? AND input_deleted_at <> ''")
          .run(cutoff).changes,
      );
      this.db.exec("COMMIT");
      return deleted;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  listDeviceStoragePaths(deviceId: string): string[] {
    const submissions = this.db
      .prepare("SELECT stored_path FROM submissions WHERE device_id = ? AND input_deleted_at = ''")
      .all(deviceId) as Row[];
    const batches = this.db
      .prepare("SELECT id FROM itr_batches WHERE device_id = ?")
      .all(deviceId) as Row[];
    return [
      ...submissions.map((row) => string(row, "stored_path")),
      ...batches.map((row) => `itr-batch:${string(row, "id")}`),
    ];
  }

  deleteDeviceData(deviceId: string): boolean {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.prepare("DELETE FROM itr_batches WHERE device_id = ?").run(deviceId);
      this.db.prepare("DELETE FROM submissions WHERE device_id = ?").run(deviceId);
      this.db.prepare("DELETE FROM accounts WHERE device_id = ?").run(deviceId);
      this.db.prepare("DELETE FROM privacy_consents WHERE device_id = ?").run(deviceId);
      this.db.prepare("DELETE FROM app_users WHERE device_id = ?").run(deviceId);
      this.db
        .prepare(
          `UPDATE device_registration_keys
           SET device_id = NULL, active = 0, claimed_at = '', updated_at = ?
           WHERE device_id = ?`,
        )
        .run(timestamp(), deviceId);
      const deleted = Boolean(
        this.db.prepare("DELETE FROM devices WHERE id = ?").run(deviceId).changes,
      );
      this.db.exec("COMMIT");
      return deleted;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  saveResultLink(input: {
    submissionId: string;
    tokenHash: string;
    payloadCipher: string;
    expiresAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO result_links(
          submission_id, token_hash, payload_cipher, expires_at, created_at
        ) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(submission_id) DO UPDATE SET
          token_hash = excluded.token_hash,
          payload_cipher = excluded.payload_cipher,
          expires_at = excluded.expires_at,
          created_at = excluded.created_at`,
      )
      .run(
        input.submissionId,
        input.tokenHash,
        input.payloadCipher,
        input.expiresAt,
        timestamp(),
      );
  }

  findResultLinkCipher(tokenHash: string, deviceId: string): string | undefined {
    const row = this.db
      .prepare(
        `SELECT r.payload_cipher FROM result_links r
         JOIN submissions s ON s.id = r.submission_id
         WHERE r.token_hash = ? AND s.device_id = ? AND r.expires_at > ?`,
      )
      .get(tokenHash, deviceId, timestamp()) as Row | undefined;
    return row ? string(row, "payload_cipher") : undefined;
  }

  listPollable(): SubmissionRecord[] {
    return (
      this.db
        .prepare(
          `${submissionSelect()}
           WHERE s.state IN ('QUEUED', 'CONVERTING', 'VALIDATING', 'TRANSMITTING')
           ORDER BY s.updated_at LIMIT 20`,
        )
        .all() as Row[]
    ).map(submissionFromRow);
  }

  private updateState(
    id: string,
    state: SubmissionState,
    details: { errorCode: string; errorMessage: string; nextAttemptAt: string },
  ): void {
    this.db
      .prepare(
        `UPDATE submissions
         SET state = ?, error_code = ?, error_message = ?, next_attempt_at = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        state,
        details.errorCode,
        details.errorMessage,
        details.nextAttemptAt,
        timestamp(),
        id,
      );
  }
}

function submissionSelect(extraColumns = ""): string {
  return `SELECT s.*, a.alias AS account_alias${extraColumns} FROM submissions s
          JOIN accounts a ON a.id = s.account_id`;
}

function adminTable(name: string): string {
  if (!(ADMIN_TABLES as readonly string[]).includes(name)) {
    throw new Error("관리할 수 없는 테이블입니다");
  }
  return name;
}

function quoteIdentifier(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

function validatedAdminValues(
  columns: AdminTableColumn[],
  values: Record<string, AdminDatabaseValue>,
  immutableColumn?: string,
): Array<[string, AdminDatabaseValue]> {
  const allowed = new Set(columns.map((column) => column.name));
  const entries = Object.entries(values);
  for (const [name, value] of entries) {
    if (!allowed.has(name)) throw new Error(`알 수 없는 열입니다: ${name}`);
    if (name === immutableColumn) throw new Error(`기본 키는 수정할 수 없습니다: ${name}`);
    if (value !== null && typeof value !== "string" && typeof value !== "number") {
      throw new Error(`문자열, 숫자 또는 null만 입력할 수 있습니다: ${name}`);
    }
    if (typeof value === "number" && !Number.isFinite(value)) {
      throw new Error(`유효한 숫자를 입력하세요: ${name}`);
    }
  }
  return entries;
}

function deviceFromRow(row: Row): DeviceRecord {
  return {
    id: string(row, "id"),
    name: string(row, "name"),
    createdAt: string(row, "created_at"),
  };
}

function accountFromRow(row: Row): AccountRecord {
  return {
    id: string(row, "id"),
    deviceId: string(row, "device_id"),
    alias: string(row, "alias"),
    etasUser: string(row, "etas_user"),
    deviceType: string(row, "device_type") as AccountRecord["deviceType"],
    createdAt: string(row, "created_at"),
    updatedAt: string(row, "updated_at"),
  };
}

function appUserFromRow(row: Row): AppUserRecord {
  return {
    id: string(row, "id"),
    username: string(row, "username"),
    active: number(row, "active") === 1,
    createdAt: string(row, "created_at"),
    lastLoginAt: string(row, "last_login_at"),
  };
}

function inquiryFromRow(row: Row): InquiryRecord {
  return {
    id: string(row, "id"),
    type: string(row, "type") as InquiryType,
    contact: string(row, "contact"),
    vehicleNumber: string(row, "vehicle_number"),
    message: string(row, "message"),
    createdAt: string(row, "created_at"),
  };
}

function submissionFromRow(row: Row): SubmissionRecord {
  return {
    id: string(row, "id"),
    deviceId: string(row, "device_id"),
    accountId: string(row, "account_id"),
    accountAlias: string(row, "account_alias"),
    originalFileName: string(row, "original_file_name"),
    remoteFileName: string(row, "remote_file_name"),
    storedPath: string(row, "stored_path"),
    size: number(row, "size"),
    sha256: string(row, "sha256"),
    deviceType: string(row, "device_type") as DeviceType,
    fileCount: number(row, "file_count"),
    mode: string(row, "mode") as SubmitMode,
    state: string(row, "state") as SubmissionState,
    attempts: number(row, "attempts"),
    nextAttemptAt: string(row, "next_attempt_at"),
    errorCode: string(row, "error_code"),
    errorMessage: string(row, "error_message"),
    outputs: parseJson<unknown[]>(row.outputs_json, []),
    validation: parseJson<Record<string, unknown>>(row.validation_json, {}),
    transmission: parseJson<Record<string, unknown>>(row.transmission_json, {}),
    inputDeletedAt: string(row, "input_deleted_at"),
    createdAt: string(row, "created_at"),
    updatedAt: string(row, "updated_at"),
  };
}

function itrBatchFromRow(row: Row): ItrBatchRecord {
  return {
    id: string(row, "id"),
    deviceId: string(row, "device_id"),
    accountId: string(row, "account_id"),
    mode: string(row, "mode") as SubmitMode,
    state: string(row, "state") as ItrBatchRecord["state"],
    submissionId: string(row, "submission_id"),
    createdAt: string(row, "created_at"),
    updatedAt: string(row, "updated_at"),
  };
}

function itrBatchFileFromRow(row: Row): ItrBatchFileRecord {
  return {
    id: string(row, "id"),
    batchId: string(row, "batch_id"),
    relativePath: string(row, "relative_path"),
    fileName: string(row, "file_name"),
    nameKey: string(row, "name_key"),
    storedPath: string(row, "stored_path"),
    size: number(row, "size"),
    sha256: string(row, "sha256"),
    createdAt: string(row, "created_at"),
  };
}

function agentState(value: unknown): SubmissionState {
  const state = text(value);
  const allowed: SubmissionState[] = [
    "QUEUED",
    "CONVERTING",
    "VALIDATING",
    "READY_TO_TRANSMIT",
    "TRANSMITTING",
    "SUCCESS",
    "FAILED",
    "STALLED",
  ];
  if (!allowed.includes(state as SubmissionState)) {
    throw new Error(`알 수 없는 에이전트 상태: ${state}`);
  }
  return state as SubmissionState;
}

function json(value: unknown, fallback: unknown): string {
  return JSON.stringify(value ?? fallback);
}

function parseJson<T>(value: string | number | null, fallback: T): T {
  if (typeof value !== "string" || !value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function string(row: Row, name: string): string {
  return text(row[name]);
}

function number(row: Row, name: string): number {
  const value = row[name];
  if (typeof value !== "number") throw new Error(`DB 필드 ${name}이 숫자가 아닙니다`);
  return value;
}

function text(value: unknown): string {
  return value === undefined || value === null ? "" : String(value);
}

function timestamp(): string {
  return new Date().toISOString();
}

function withoutResultForm(reply: Record<string, unknown>): Record<string, unknown> {
  if (!reply.transmission || typeof reply.transmission !== "object") return reply;
  const { result_form_json: _resultForm, ...transmission } = reply.transmission as Record<
    string,
    unknown
  >;
  return { ...reply, transmission };
}
