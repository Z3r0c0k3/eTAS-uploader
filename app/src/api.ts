import type { Account, AppSettings, OfficialResult, Receipt, Submission, SubmitMode, UploadErrorInfo } from "./types";

interface ErrorEnvelope {
  error?: { code?: string; message?: string } | string;
  code?: string;
  message?: string;
  statusCode?: number;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function checkCancelled(signal?: AbortSignal | null) {
  if (signal?.aborted) throw new DOMException("Request cancelled", "AbortError");
}

export interface PrivacyConfig {
  privacyVersion: string;
  locationTermsVersion: string;
  privacyUrl: string;
  locationTermsUrl: string;
  legalReady: boolean;
}

export interface PrivacyStatus {
  current: boolean;
  privacyVersion: string;
  locationTermsVersion: string;
  privacyAcceptedAt: string;
  locationAcceptedAt: string;
}

export function normalizeServerUrl(value: string): string {
  const invalid = new ApiError(0, "INVALID_SERVER_URL", "서버 주소를 확인해주세요. 보안을 위해 HTTPS 주소가 필요합니다.");
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw invalid;
  }
  const localDev = import.meta.env.DEV && url.protocol === "http:"
    && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((!localDev && url.protocol !== "https:") || url.username || url.password || url.search || url.hash) throw invalid;
  return url.href.replace(/\/+$/, "");
}

export async function login(input: {
  serverUrl: string;
  username: string;
  password: string;
  privacyVersion: string;
  locationTermsVersion: string;
}) {
  const url = `${normalizeServerUrl(input.serverUrl)}/v1/auth/login`;
  const reply = await jsonRequest<{ device: { id: string; name: string; createdAt: string }; token: string }>(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      username: input.username.trim().toLowerCase(),
      password: input.password,
      privacyAccepted: true,
      locationAccepted: true,
      privacyVersion: input.privacyVersion,
      locationTermsVersion: input.locationTermsVersion,
    }),
  });
  if (!reply?.device?.name || !reply.token) throw new Error("로그인 응답을 확인할 수 없습니다.");
  return reply;
}

export async function logout(serverUrl: string, token: string): Promise<void> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  try {
    await jsonRequest(`${normalizeServerUrl(serverUrl)}/v1/auth/logout`, {
      method: "POST",
      headers: { ...authorization(token), "content-type": "application/json" },
      body: "{}",
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeout);
  }
}

export async function getPrivacyConfig(serverUrl: string): Promise<PrivacyConfig> {
  return jsonRequest(`${normalizeServerUrl(serverUrl)}/v1/privacy/config`);
}

export async function getPrivacyStatus(
  serverUrl: string,
  token: string,
  signal?: AbortSignal,
): Promise<PrivacyStatus> {
  return jsonRequest(`${normalizeServerUrl(serverUrl)}/v1/privacy/status`, {
    headers: authorization(token), signal,
  });
}

export async function acceptCurrentPrivacy(
  serverUrl: string,
  token: string,
  config: PrivacyConfig,
): Promise<PrivacyStatus> {
  return jsonRequest(`${normalizeServerUrl(serverUrl)}/v1/privacy/consents`, {
    method: "POST",
    headers: { ...authorization(token), "content-type": "application/json" },
    body: JSON.stringify({
      privacyAccepted: true,
      locationAccepted: true,
      privacyVersion: config.privacyVersion,
      locationTermsVersion: config.locationTermsVersion,
    }),
  });
}

export async function deleteDeviceData(serverUrl: string, token: string): Promise<void> {
  await jsonRequest(`${normalizeServerUrl(serverUrl)}/v1/devices/me`, {
    method: "DELETE",
    headers: authorization(token),
  });
}

export async function listAccounts(serverUrl: string, token: string): Promise<Account[]> {
  const reply = await jsonRequest<{ items: Account[] }>(`${serverUrl}/v1/accounts`, {
    headers: authorization(token),
  });
  return reply.items;
}

export async function createAccount(
  serverUrl: string,
  token: string,
  input: {
    alias: string;
    etasUser: string;
    etasPassword: string;
    deviceType: Account["deviceType"];
  },
): Promise<Account> {
  return jsonRequest(`${serverUrl}/v1/accounts`, {
    method: "POST",
    headers: { ...authorization(token), "content-type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function updateAccount(
  serverUrl: string,
  token: string,
  accountId: string,
  input: {
    alias: string;
    etasUser: string;
    etasPassword: string;
    deviceType: Account["deviceType"];
  },
): Promise<Account> {
  return jsonRequest(`${serverUrl}/v1/accounts/${encodeURIComponent(accountId)}`, {
    method: "PUT",
    headers: { ...authorization(token), "content-type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function submitRecords(
  serverUrl: string,
  token: string,
  accountId: string,
  mode: SubmitMode,
  file: File,
  idempotencyKey: string,
  route: "itr-archives" | "gnc-archives" | "submissions" = "submissions",
  accountUpdatedAt?: string,
  signal?: AbortSignal,
): Promise<Receipt & { httpStatus: number }> {
  const form = new FormData();
  form.append("accountId", accountId);
  if (accountUpdatedAt) form.append("accountUpdatedAt", accountUpdatedAt);
  form.append("mode", mode);
  form.append("idempotencyKey", idempotencyKey);
  form.append("file", file, file.name);
  const { body: receipt, status } = await requestWithStatus<Receipt & { mode?: SubmitMode; accountId?: string }>(`${serverUrl}/v1/${route}`, {
    method: "POST",
    signal,
    headers: authorization(token),
    body: form,
  });
  // These receipts can authorize USB deletion. Keep known failed IDs for history,
  // but never treat an unknown state or a different account/mode as acceptance.
  if (!validSubmissionId(receipt.id) || (receipt.mode !== undefined && receipt.mode !== mode)
      || (receipt.accountId !== undefined && receipt.accountId !== accountId) || ![
        "RECEIVED", "RETRY_WAIT", "FORWARDING", "QUEUED", "CONVERTING", "VALIDATING",
        "READY_TO_TRANSMIT", "TRANSMITTING", "SUCCESS", "FAILED", "STALLED",
      ].includes(receipt.state)) {
    throw new ApiError(status, "INVALID_RECEIPT", "접수 응답을 확인할 수 없습니다.");
  }
  return { ...receipt, httpStatus: status };
}

export async function sendUploadErrorReport(
  serverUrl: string, token: string, info: UploadErrorInfo, backup: Blob, signal?: AbortSignal,
): Promise<void> {
  checkCancelled(signal);
  const body = new FormData();
  body.append("consent", "yes");
  body.append("deviceType", info.deviceType);
  body.append("mode", info.mode);
  body.append("errorCode", info.errorCode);
  body.append("status", String(info.status));
  body.append("failedAt", info.failedAt);
  body.append("appVersion", info.appVersion);
  body.append("file", backup, "records.zip");
  const reply = await jsonRequest<{ ok: boolean; id: string }>(
    normalizeServerUrl(serverUrl) + "/v1/upload-error-reports",
    { method: "POST", headers: authorization(token), body, signal },
  );
  if (reply.ok !== true || !reply.id) throw new Error("오류 보고 전송 결과를 확인할 수 없습니다.");
}

export function validSubmissionId(id: unknown): id is string {
  return typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id);
}

function submissionUrl(settings: AppSettings, id: string): string {
  if (!validSubmissionId(id)) throw new Error("접수 번호가 올바르지 않습니다.");
  return normalizeServerUrl(settings.serverUrl) + "/v1/submissions/" + encodeURIComponent(id);
}

export async function listSubmissions(settings: AppSettings, signal?: AbortSignal): Promise<Submission[]> {
  const response = await jsonRequest<{ items: Submission[] }>(
    normalizeServerUrl(settings.serverUrl) + "/v1/submissions",
    { headers: authorization(settings.token), signal },
    { limit: "100" },
  );
  if (!Array.isArray(response.items) || response.items.some(item => !validSubmissionId(item?.id))) {
    throw new Error("업로드 내역을 읽을 수 없습니다.");
  }
  return response.items;
}

export async function getSubmission(settings: AppSettings, id: string, signal?: AbortSignal): Promise<Submission> {
  const result = await jsonRequest<Submission>(submissionUrl(settings, id), { headers: authorization(settings.token), signal });
  if (result.id !== id) throw new Error("접수 번호가 일치하지 않습니다.");
  return result;
}

export async function getOfficialResult(settings: AppSettings, id: string, signal?: AbortSignal): Promise<OfficialResult> {
  return jsonRequest(submissionUrl(settings, id) + "/official-result", { headers: authorization(settings.token), signal });
}

export async function registerNotificationToken(settings: AppSettings, token: string, signal?: AbortSignal): Promise<void> {
  await jsonRequest(normalizeServerUrl(settings.serverUrl) + "/v1/notifications/device", {
    method: "PUT", signal,
    headers: { ...authorization(settings.token), "content-type": "application/json" },
    body: JSON.stringify({ token }),
  });
}

export async function revokeNotificationToken(settings: AppSettings, signal?: AbortSignal): Promise<void> {
  await jsonRequest(normalizeServerUrl(settings.serverUrl) + "/v1/notifications/device", {
    method: "DELETE", signal, headers: authorization(settings.token),
  });
}

export async function checkServer(serverUrl: string): Promise<{ ok: boolean; agent?: { ok?: boolean } }> {
  return jsonRequest(`${normalizeServerUrl(serverUrl)}/health`);
}

async function jsonRequest<T>(url: string, init: RequestInit = {}, query?: Record<string, string>): Promise<T> {
  return (await requestWithStatus<T>(url, init, query)).body;
}

async function requestWithStatus<T>(url: string, init: RequestInit, query?: Record<string, string>): Promise<{ body: T; status: number }> {
  checkCancelled(init.signal);
  // Also validate URLs restored from earlier installations before sending any credentials or files.
  const endpoint = normalizeServerUrl(url) + (query ? "?" + new URLSearchParams(query) : "");
  let response: Response;
  try {
    response = await fetch(endpoint, { ...init, redirect: "error", cache: "no-store" });
  } catch {
    checkCancelled(init.signal);
    throw new ApiError(0, "NETWORK_ERROR", "서버에 연결할 수 없습니다. 인터넷과 서버 주소를 확인해주세요.");
  }
  const body = ((await response.json().catch(() => ({}))) ?? {}) as T & ErrorEnvelope;
  checkCancelled(init.signal);
  if (!response.ok) {
    if (response.status === 404 && url.includes("/v1/itr-archives")) {
      throw new ApiError(
        response.status,
        "ITR_API_NOT_DEPLOYED",
        "서버에 ITR 폴더 제출 기능이 아직 배포되지 않았습니다. 백엔드를 업데이트해주세요.",
      );
    }
    const nestedError = typeof body.error === "object" ? body.error : undefined;
    throw new ApiError(
      response.status,
      nestedError?.code ?? body.code ?? "REQUEST_FAILED",
      nestedError?.message
        ?? body.message
        ?? (typeof body.error === "string" ? body.error : undefined)
        ?? "요청을 처리하지 못했습니다",
    );
  }
  return { body, status: response.status };
}

function authorization(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}
