export type SubmitMode = "VALIDATE_ONLY" | "TRANSMIT";

export interface AppSettings {
  serverUrl: string;
  token: string;
  deviceName: string;
  defaultAccountId: string;
  transmitEnabled: boolean;
  autoCleanUsb?: boolean;
}

export interface Account {
  id: string;
  alias: string;
  etasUser: string;
  deviceType: "ECO_DTG_1000" | "ITR_100L" | "GNC_2000";
  createdAt: string;
  updatedAt: string;
}

export interface UploadErrorInfo {
  deviceType: Account["deviceType"];
  mode: SubmitMode;
  errorCode: string;
  status: number;
  failedAt: string;
  appVersion: string;
}

export interface FileCandidate {
  key: string;
  file?: File;
  name: string;
  size: number;
  lastModified: number;
  relativePath: string;
  native?: { sessionId: string; fileId: string; uri?: string; sha256?: string };
  valid: boolean;
  message: string;
}

export type SubmissionState =
  | "RECEIVED" | "RETRY_WAIT" | "FORWARDING" | "QUEUED" | "CONVERTING"
  | "VALIDATING" | "READY_TO_TRANSMIT" | "TRANSMITTING" | "SUCCESS" | "FAILED" | "STALLED";

export interface Receipt {
  id: string;
  state: SubmissionState;
}

export interface Submission extends Receipt {
  mode: SubmitMode;
  deviceType: Account["deviceType"];
  accountAlias: string;
  originalFileName: string;
  size: number;
  fileCount: number;
  validation?: { total?: number; transferable?: number; rejected?: number };
  transmission?: { total?: number; succeeded?: number; failed?: number };
  errorCode?: string;
  createdAt: string;
  updatedAt: string;
}

export interface OfficialResult {
  status: "available" | "pending" | "unavailable" | "expired";
  rows: Array<Array<{ label: string; value: string }>>;
  fetchedAt?: string;
}
