import path from "node:path";

export interface ServerConfig {
  host: string;
  port: number;
  publicUrl: string;
  dataDir: string;
  databasePath: string;
  uploadMaxBytes: number;
  corsOrigins: string[];
  adminPasswordHash?: string;
  adminTotpSecret?: string;
  adminAllowedCidrs: string[];
  trustedProxyCidrs: string[];
  masterKey: Buffer;
  agentAddress: string;
  agentInsecure: boolean;
  agentCaPath?: string;
  agentCertPath?: string;
  agentKeyPath?: string;
  workerIntervalMs: number;
  telegram: TelegramConfig;
  fcmProjectId?: string;
  legal: LegalProfile;
}

export interface TelegramConfig {
  botToken?: string;
  resultChatId?: string;
  errorChatId?: string;
}

export interface LegalProfile {
  operatorName: string;
  representativeName: string;
  address: string;
  privacyOfficer: string;
  privacyContact: string;
  servicePhone: string;
  processingRole: LegalProcessingRole | "";
  locationLegalReviewed: boolean;
  kotsaTransferConfirmed: boolean;
}

export type LegalProcessingRole = "DIRECT_CONTROLLER" | "B2B_PROCESSOR";

export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  cwd = process.cwd(),
): ServerConfig {
  const dataDir = path.resolve(cwd, env.ETAS_DATA_DIR ?? "data");
  const telegramBotToken = optional(env.ETAS_TELEGRAM_BOT_TOKEN);
  const telegramChatId = optional(env.ETAS_TELEGRAM_CHAT_ID);
  const errorChatId = optional(env.ETAS_TELEGRAM_ERROR_CHAT_ID);
  const resultChatId = optional(env.ETAS_TELEGRAM_RESULT_CHAT_ID);
  const fcmProjectId = optional(env.ETAS_FCM_PROJECT_ID);
  if (resultChatId && !/^[1-9][0-9]{0,19}$/.test(resultChatId)) {
    throw new Error("ETAS_TELEGRAM_RESULT_CHAT_ID에는 운영자 개인 대화 ID를 설정해주세요");
  }
  if (fcmProjectId && !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(fcmProjectId)) {
    throw new Error("ETAS_FCM_PROJECT_ID 값이 올바르지 않습니다");
  }
  const processingRole = legalProcessingRole(env.ETAS_PROCESSING_ROLE);
  if (Boolean(telegramBotToken) !== Boolean(telegramChatId || resultChatId || errorChatId)) {
    throw new Error("Telegram 봇 토큰과 수신 대화 ID를 함께 설정해주세요");
  }
  return {
    host: env.ETAS_HOST ?? "127.0.0.1",
    port: integer(env.ETAS_PORT, 3000, "ETAS_PORT"),
    publicUrl: httpUrl(env.ETAS_PUBLIC_URL ?? "http://127.0.0.1:3000"),
    dataDir,
    databasePath: path.resolve(dataDir, env.ETAS_DATABASE_NAME ?? "etas.sqlite"),
    uploadMaxBytes: integer(
      env.ETAS_UPLOAD_MAX_BYTES,
      512 * 1024 * 1024,
      "ETAS_UPLOAD_MAX_BYTES",
    ),
    corsOrigins: csv(
      env.ETAS_CORS_ORIGINS ??
        "https://localhost,capacitor://localhost,http://localhost:5173,http://127.0.0.1:5173",
    ),
    adminPasswordHash: optional(env.ETAS_ADMIN_PASSWORD_HASH),
    adminTotpSecret: optional(env.ETAS_ADMIN_TOTP_SECRET),
    adminAllowedCidrs: csv(
      env.ETAS_ADMIN_ALLOWED_CIDRS ?? "127.0.0.1/32,::1/128",
    ),
    trustedProxyCidrs: optionalCsv(env.ETAS_TRUST_PROXY_CIDRS),
    masterKey: parseMasterKey(required(env.ETAS_MASTER_KEY, "ETAS_MASTER_KEY")),
    agentAddress: env.ETAS_AGENT_ADDRESS ?? "127.0.0.1:50051",
    agentInsecure: boolean(env.ETAS_AGENT_INSECURE, true),
    agentCaPath: env.ETAS_AGENT_CA_PATH,
    agentCertPath: env.ETAS_AGENT_CERT_PATH,
    agentKeyPath: env.ETAS_AGENT_KEY_PATH,
    workerIntervalMs: integer(
      env.ETAS_WORKER_INTERVAL_MS,
      2_000,
      "ETAS_WORKER_INTERVAL_MS",
    ),
    telegram: {
      botToken: telegramBotToken,
      errorChatId,
      resultChatId: resultChatId ?? (telegramChatId && /^[1-9][0-9]{0,19}$/.test(telegramChatId) ? telegramChatId : undefined),
    },
    fcmProjectId,
    legal: {
      operatorName: optional(env.ETAS_OPERATOR_NAME) ?? "",
      representativeName: optional(env.ETAS_REPRESENTATIVE_NAME) ?? "",
      address: optional(env.ETAS_OPERATOR_ADDRESS) ?? "",
      privacyOfficer: optional(env.ETAS_PRIVACY_OFFICER) ?? "",
      privacyContact: optional(env.ETAS_PRIVACY_CONTACT) ?? "",
      servicePhone: optional(env.ETAS_SERVICE_PHONE) ?? "",
      processingRole,
      locationLegalReviewed: boolean(env.ETAS_LOCATION_LEGAL_REVIEWED, false),
      kotsaTransferConfirmed: boolean(env.ETAS_KOTSA_TRANSFER_CONFIRMED, false),
    },
  };
}

export function missingLegalProfile(profile: LegalProfile): string[] {
  return Object.entries(profile)
    .filter(([, value]) => typeof value === "boolean" ? !value : !value.trim())
    .map(([key]) => key);
}

function optional(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized || undefined;
}

function httpUrl(value: string): string {
  const parsed = new URL(value);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("ETAS_PUBLIC_URL은 HTTP(S) 주소여야 합니다");
  }
  return value.replace(/\/+$/, "");
}

function parseMasterKey(value: string): Buffer {
  const key = /^[0-9a-f]{64}$/i.test(value)
    ? Buffer.from(value, "hex")
    : Buffer.from(value, "base64");
  if (key.length !== 32) {
    throw new Error("ETAS_MASTER_KEY는 32바이트 base64 또는 64자리 hex여야 합니다");
  }
  return key;
}

function required(value: string | undefined, name: string): string {
  if (!value) throw new Error(`${name} 환경변수가 필요합니다`);
  return value;
}

function integer(value: string | undefined, fallback: number, name: string): number {
  const parsed = value === undefined ? fallback : Number.parseInt(value, 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${name}은 1 이상의 정수여야 합니다`);
  }
  return parsed;
}

function boolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (value === "true") return true;
  if (value === "false") return false;
  throw new Error("boolean 환경변수는 true 또는 false여야 합니다");
}

function csv(value: string): string[] {
  const items = value.split(",").map((item) => item.trim()).filter(Boolean);
  if (items.length === 0) throw new Error("ETAS_CORS_ORIGINS에 하나 이상의 origin이 필요합니다");
  return items;
}

function optionalCsv(value: string | undefined): string[] {
  return value ? csv(value) : [];
}

function legalProcessingRole(value: string | undefined): LegalProcessingRole | "" {
  const role = optional(value) ?? "";
  if (!role) return "";
  if (role === "DIRECT_CONTROLLER" || role === "운전자 또는 차주와 직접 이용계약") {
    return "DIRECT_CONTROLLER";
  }
  if (role === "B2B_PROCESSOR" || role === "운수회사와 개인정보 처리위탁 계약") {
    return "B2B_PROCESSOR";
  }
  throw new Error(
    "ETAS_PROCESSING_ROLE은 DIRECT_CONTROLLER, B2B_PROCESSOR 또는 지원하는 한국어 표시값이어야 합니다",
  );
}
