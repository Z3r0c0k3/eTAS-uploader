export type SubmitMode = "VALIDATE_ONLY" | "TRANSMIT";

export interface AppSettings {
  serverUrl: string;
  token: string;
  deviceName: string;
  defaultAccountId: string;
  transmitEnabled: boolean;
}

export interface Account {
  id: string;
  alias: string;
  etasUser: string;
  deviceType: "ECO_DTG_1000" | "ITR_100L" | "GNC_2000";
  createdAt: string;
  updatedAt: string;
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
