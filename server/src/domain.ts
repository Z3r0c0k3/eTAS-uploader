export type SubmitMode = "VALIDATE_ONLY" | "TRANSMIT";
export type DeviceType = "ECO_DTG_1000" | "ITR_100L" | "GNC_2000";

export type SubmissionState =
  | "RECEIVED"
  | "RETRY_WAIT"
  | "FORWARDING"
  | "QUEUED"
  | "CONVERTING"
  | "VALIDATING"
  | "READY_TO_TRANSMIT"
  | "TRANSMITTING"
  | "SUCCESS"
  | "FAILED"
  | "STALLED";

export interface AgentPort {
  uploadDtr(filePath: string, remoteFileName?: string): Promise<Record<string, unknown>>;
  uploadItrArchive(filePath: string, remoteFileName?: string): Promise<Record<string, unknown>>;
  submitJob(job: {
    jobId: string;
    inputFileName: string;
    originalFileName: string;
    deviceType: DeviceType;
    etasUser: string;
    etasPassword: string;
    mode: SubmitMode;
  }): Promise<Record<string, unknown>>;
  getJob(jobId: string): Promise<Record<string, unknown>>;
  health(): Promise<Record<string, unknown>>;
  close(): void;
}

export interface DeviceRecord {
  id: string;
  name: string;
  createdAt: string;
}

export interface RegistrationKeyRecord {
  id: string;
  vehicleNumber: string;
  deviceId: string;
  active: boolean;
  claimedAt: string;
  createdAt: string;
  updatedAt: string;
}

export type InquiryType = "PURCHASE" | "SUPPORT";

export interface InquiryRecord {
  id: string;
  type: InquiryType;
  contact: string;
  vehicleNumber: string;
  message: string;
  createdAt: string;
}

export interface AccountRecord {
  id: string;
  deviceId: string;
  alias: string;
  etasUser: string;
  deviceType: DeviceType;
  createdAt: string;
  updatedAt: string;
}

export interface SubmissionRecord {
  id: string;
  deviceId: string;
  accountId: string;
  accountAlias: string;
  originalFileName: string;
  remoteFileName: string;
  storedPath: string;
  size: number;
  sha256: string;
  deviceType: DeviceType;
  fileCount: number;
  mode: SubmitMode;
  state: SubmissionState;
  attempts: number;
  nextAttemptAt: string;
  errorCode: string;
  errorMessage: string;
  outputs: unknown[];
  validation: Record<string, unknown>;
  transmission: Record<string, unknown>;
  inputDeletedAt: string;
  createdAt: string;
  updatedAt: string;
}

export const POLLABLE_STATES: readonly SubmissionState[] = [
  "QUEUED",
  "CONVERTING",
  "VALIDATING",
  "TRANSMITTING",
];

export const TERMINAL_STATES: readonly SubmissionState[] = [
  "READY_TO_TRANSMIT",
  "SUCCESS",
  "FAILED",
  "STALLED",
];
