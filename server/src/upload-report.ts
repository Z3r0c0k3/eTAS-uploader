import { createWriteStream } from "node:fs";
import { mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { FastifyRequest } from "fastify";

import { AppError } from "./app-error.js";

const REPORT_FIELDS = ["consent", "deviceType", "mode", "errorCode", "status", "failedAt", "appVersion"];

export async function prepareReportDirectory(dataDir: string): Promise<string> {
  const directory = path.join(dataDir, "report-tmp");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  // Recover from a crash between receiving the ZIP and the request's finally block.
  for (const name of await readdir(directory)) {
    if (/^[a-f0-9-]{36}\.zip$/.test(name)) await rm(path.join(directory, name), { force: true });
  }
  return directory;
}

export async function receiveReport(request: FastifyRequest, destination: string, maxBytes: number) {
  if (!request.isMultipart()) {
    throw new AppError(415, "MULTIPART_REQUIRED", "multipart/form-data 요청이 필요합니다");
  }
  const fields: Record<string, string> = Object.create(null);
  let received = false;
  // Allow space for ZIP headers and incompressible data in addition to the original records.
  const limits = { fileSize: maxBytes + 2 * 1024 * 1024, fieldSize: 128, fields: REPORT_FIELDS.length, files: 1 };
  for await (const part of request.parts({ limits })) {
    if (part.type === "field") {
      if (received || !REPORT_FIELDS.includes(part.fieldname) || part.fieldname in fields
        || typeof part.value !== "string" || part.valueTruncated || part.fieldnameTruncated) {
        throw new AppError(400, "INVALID_REPORT_FIELD", "오류 보고 항목을 확인해주세요");
      }
      fields[part.fieldname] = part.value;
      continue;
    }
    if (fields.consent !== "yes") {
      part.file.resume();
      throw new AppError(400, "REPORT_CONSENT_REQUIRED", "운행기록과 오류 정보를 개발자에게 보내려면 별도 동의가 필요합니다");
    }
    if (received || part.fieldname !== "file" || !/\.zip$/i.test(part.filename)) {
      part.file.resume();
      throw new AppError(400, "REPORT_ZIP_REQUIRED", "운행기록 백업 ZIP 한 개가 필요합니다");
    }
    await pipeline(part.file, createWriteStream(destination, { flags: "wx", mode: 0o600 }));
    if (part.file.truncated) throw new AppError(413, "FILE_TOO_LARGE", "백업이 허용 크기를 초과했습니다");
    received = true;
  }
  if (!received) throw new AppError(400, "REPORT_ZIP_REQUIRED", "백업 ZIP이 필요합니다");
  const { deviceType, mode, errorCode, status, failedAt, appVersion } = fields;
  if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(errorCode) || !/^(0|[1-5]\d{2})$/.test(status)
      || !Number.isFinite(Date.parse(failedAt)) || new Date(failedAt).toISOString() !== failedAt
      || (appVersion !== undefined && (appVersion.length > 32 || !/^\d+(?:\.\d+){0,3}(?:[-+][0-9A-Za-z.-]+)?$/.test(appVersion)))) {
    throw new AppError(400, "INVALID_REPORT_FIELD", "오류 코드, HTTP 상태, 발생 시각과 앱 버전을 확인해주세요");
  }
  return { deviceType, mode, errorCode, status: Number(status), failedAt, appVersion };
}
