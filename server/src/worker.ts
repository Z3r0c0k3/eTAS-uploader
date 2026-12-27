import { randomBytes } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";

import { TERMINAL_STATES, type AgentPort } from "./domain.js";
import type { AppDatabase } from "./database.js";
import { hashToken, type SecretBox } from "./crypto.js";
import { parseResultFormJson } from "./result-link.js";

export type WorkerLogger = (message: string, details?: Record<string, unknown>) => void;

export class SubmissionWorker {
  private timer?: NodeJS.Timeout;
  private running = false;
  private rerunRequested = false;
  private stopping = false;
  private readonly idleWaiters: Array<() => void> = [];

  constructor(
    private readonly database: AppDatabase,
    private readonly secrets: SecretBox,
    private readonly agent: AgentPort,
    private readonly publicUrl: string,
    private readonly dataDir: string,
    private readonly intervalMs: number,
    private readonly log: WorkerLogger = () => undefined,
  ) {}

  start(): void {
    if (this.timer) return;
    this.stopping = false;
    this.database.recoverInterrupted();
    this.timer = setInterval(() => void this.runOnce(), this.intervalMs);
    this.timer.unref();
    this.kick();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.stopping = true;
    this.rerunRequested = false;
    if (this.running) {
      await new Promise<void>((resolve) => this.idleWaiters.push(resolve));
    }
  }

  kick(): void {
    if (this.stopping) return;
    this.rerunRequested = true;
    queueMicrotask(() => void this.runOnce());
  }

  async runOnce(): Promise<void> {
    if (this.stopping) return;
    if (this.running) {
      this.rerunRequested = true;
      return;
    }

    this.running = true;
    try {
      do {
        this.rerunRequested = false;
        await this.dispatchOne();
        await this.pollActive();
      } while (this.rerunRequested && !this.stopping);
    } finally {
      this.running = false;
      for (const resolve of this.idleWaiters.splice(0)) resolve();
    }
  }

  private async dispatchOne(): Promise<void> {
    const submission = this.database.findNextDispatchable();
    if (!submission) return;

    this.database.markForwarding(submission.id);
    try {
      if (submission.remoteFileName.toLowerCase().endsWith(".tar.gz")) {
        await this.agent.uploadItrArchive(submission.storedPath, submission.remoteFileName);
      } else {
        await this.agent.uploadDtr(submission.storedPath, submission.remoteFileName);
      }
      const reply = await this.agent.submitJob({
        jobId: submission.id,
        inputFileName: submission.remoteFileName,
        originalFileName: submission.originalFileName,
        deviceType: submission.deviceType,
        etasUser: submission.etasUser,
        etasPassword: this.secrets.decrypt(submission.passwordCipher),
        mode: submission.mode,
      });
      await this.applyAgentReply(submission.id, reply);
      this.rerunRequested = true;
    } catch (error) {
      const attempts = submission.attempts + 1;
      this.database.markRetry(
        submission.id,
        attempts,
        errorCode(error),
        safeErrorMessage(error),
      );
      this.log("Windows 에이전트 전달 실패", {
        submissionId: submission.id,
        attempts,
        error: safeErrorMessage(error),
      });
    }
  }

  private async pollActive(): Promise<void> {
    for (const submission of this.database.listPollable()) {
      if (this.stopping) return;
      try {
        const reply = await this.agent.getJob(submission.id);
        await this.applyAgentReply(submission.id, reply);
      } catch (error) {
        // 이미 에이전트가 실행 중일 수 있으므로 재접수하지 않는다. 다음 폴링에서 재확인한다.
        this.log("Windows 에이전트 상태 조회 실패", {
          submissionId: submission.id,
          error: safeErrorMessage(error),
        });
      }
    }
  }

  private async applyAgentReply(id: string, reply: Record<string, unknown>): Promise<void> {
    const transmission =
      reply.transmission && typeof reply.transmission === "object"
        ? { ...(reply.transmission as Record<string, unknown>) }
        : {};
    const resultFormJson = transmission.result_form_json;
    delete transmission.result_form_json;

    if (typeof resultFormJson === "string" && resultFormJson) {
      try {
        const payload = parseResultFormJson(resultFormJson);
        const token = randomBytes(32).toString("base64url");
        this.database.saveResultLink({
          submissionId: id,
          tokenHash: hashToken(token),
          payloadCipher: this.secrets.encrypt(JSON.stringify(payload)),
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60_000).toISOString(),
        });
        transmission.result_url = `${this.publicUrl}/v1/results/${token}`;
      } catch (error) {
        this.log("공단 결과 링크 생성 실패", {
          submissionId: id,
          error: safeErrorMessage(error),
        });
      }
    }

    const updated = this.database.applyAgentReply(id, { ...reply, transmission });
    if (TERMINAL_STATES.includes(updated.state)) {
      try {
        const root = path.resolve(this.dataDir);
        const target = path.resolve(updated.storedPath);
        const relative = path.relative(root, target);
        if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
          throw new Error("관리 데이터 디렉터리 밖의 파일은 삭제할 수 없습니다");
        }
        await rm(target, { force: true });
        this.database.markSubmissionInputDeleted(id);
      } catch (error) {
        this.log("작업 종료 후 서버 원본 삭제 실패", {
          submissionId: id,
          error: safeErrorMessage(error),
        });
      }
    }
  }
}

function errorCode(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    return `AGENT_${String(error.code)}`;
  }
  return "AGENT_UNAVAILABLE";
}

function safeErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, 500);
}
