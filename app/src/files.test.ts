import { describe, expect, it } from "vitest";

import {
  candidatesFrom,
  candidatesFromNativeItr,
  formatBytes,
  takeSelectedFiles,
  validateDtr,
  validateItrTxt,
} from "./files";

describe("DTR 사전검증", () => {
  it("DTR 확장자와 최소 크기를 확인한다", () => {
    expect(validateDtr({ name: "drive.DTR", size: 69 })).toBeNull();
    expect(validateDtr({ name: "drive.txt", size: 100 })).toContain("DTR");
    expect(validateDtr({ name: "drive.dtr", size: 10 })).toContain("너무 작아요");
  });

  it("원본 용량을 초과할 경우 허용 크기를 안내한다", () => {
    const size = 512 * 1024 ** 2 + 1;
    expect(validateDtr({ name: "drive.DTR", size })).toContain("512MiB");
    expect(validateItrTxt({ name: "drive.TXT", size })).toContain("512MiB");
  });

  it("파일 크기를 표시한다", () => {
    expect(formatBytes(1024 * 1024)).toBe("1.0 MB");
  });

  it("파일 입력을 초기화하기 전에 선택 파일을 별도 배열로 보존한다", () => {
    const file = new File([new Uint8Array(69)], "drive.DTR");
    const input = { files: [file], value: "C:\\fakepath\\drive.DTR" };

    const selected = takeSelectedFiles(input);
    input.files.length = 0;

    expect(input.value).toBe("");
    expect(selected).toEqual([file]);
  });
});

describe("ITR DATA 폴더 검증", () => {
  it("TXT만 수집하고 날짜 폴더 상대경로를 보존한다", () => {
    const txt = new File(["trip"], "trip.TXT");
    Object.defineProperty(txt, "webkitRelativePath", {
      value: "DATA/2026-06-01/trip.TXT",
    });
    const ignored = new File(["metadata"], ".DS_Store");
    const candidates = candidatesFrom([txt, ignored], "ITR_100L");
    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.relativePath).toBe("DATA/2026-06-01/trip.TXT");
    expect(candidates[0]?.valid).toBe(true);
  });

  it("빈 TXT는 거부한다", () => {
    expect(validateItrTxt({ name: "trip.TXT", size: 0 })).toContain("비어");
  });

  it("모바일 네이티브 폴더 선택 결과를 업로드 후보로 만든다", () => {
    const candidates = candidatesFromNativeItr({
      sessionId: "session-id",
      files: [{
        fileId: "file-id",
        name: "trip.TXT",
        relativePath: "DATA/2026-06-01/trip.TXT",
        size: 123,
        lastModified: 1_700_000_000_000,
      }],
    });
    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.file).toBeUndefined();
    expect(candidates[0]?.native).toEqual({ sessionId: "session-id", fileId: "file-id" });
    expect(candidates[0]?.relativePath).toBe("DATA/2026-06-01/trip.TXT");
  });
});
