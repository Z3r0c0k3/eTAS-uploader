import type { Account, SubmitMode } from "./types";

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
  const normalized = value.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(normalized)) {
    throw new Error("서버 주소는 http:// 또는 https://로 시작해야 합니다");
  }
  return normalized;
}

export async function registerDevice(input: {
  serverUrl: string;
  productKey: string;
  vehicleNumber: string;
  privacyVersion: string;
  locationTermsVersion: string;
}): Promise<{ token: string }> {
  return jsonRequest(`${normalizeServerUrl(input.serverUrl)}/v1/devices/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      productKey: input.productKey,
      // 서버를 먼저 배포하지 못한 경우에도 기존 API와 연결된다.
      registrationKey: input.productKey,
      vehicleNumber: input.vehicleNumber,
      privacyAccepted: true,
      locationAccepted: true,
      privacyVersion: input.privacyVersion,
      locationTermsVersion: input.locationTermsVersion,
    }),
  });
}

export async function getPrivacyConfig(serverUrl: string): Promise<PrivacyConfig> {
  return jsonRequest(`${normalizeServerUrl(serverUrl)}/v1/privacy/config`);
}

export async function getPrivacyStatus(
  serverUrl: string,
  token: string,
): Promise<PrivacyStatus> {
  return jsonRequest(`${normalizeServerUrl(serverUrl)}/v1/privacy/status`, {
    headers: authorization(token),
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
    // 구버전 서버와의 배포 순서 호환용 값이다. 최신 서버에서는 무시된다.
    body: JSON.stringify({ ...input, businessNumber: "0000000000" }),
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
    // 구버전 서버와의 배포 순서 호환용 값이다. 최신 서버에서는 무시된다.
    body: JSON.stringify({ ...input, businessNumber: "0000000000" }),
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
): Promise<void> {
  const form = new FormData();
  form.append("accountId", accountId);
  if (accountUpdatedAt) form.append("accountUpdatedAt", accountUpdatedAt);
  form.append("mode", mode);
  form.append("idempotencyKey", idempotencyKey);
  form.append("file", file, file.name);
  const receipt = await jsonRequest<{ id: string; state: string }>(`${serverUrl}/v1/${route}`, {
    method: "POST",
    headers: authorization(token),
    body: form,
  });
  if (!receipt.id || !receipt.state) throw new Error("접수 응답을 확인할 수 없습니다.");
  if (receipt.state === "FAILED" || receipt.state === "STALLED") {
    throw new Error("이전에 접수한 기록 처리에 문제가 있어요. 중복 전송을 막기 위해 관리자 확인이 필요합니다.");
  }
}

export async function checkServer(serverUrl: string): Promise<{ ok: boolean; agent?: { ok?: boolean } }> {
  return jsonRequest(`${normalizeServerUrl(serverUrl)}/health`);
}

async function jsonRequest<T>(url: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new ApiError(0, "NETWORK_ERROR", "서버에 연결할 수 없습니다. 인터넷과 서버 주소를 확인해주세요.");
  }
  const body = (await response.json().catch(() => ({}))) as T & ErrorEnvelope;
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
  return body;
}

function authorization(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}
