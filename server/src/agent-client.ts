import { createHash } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as grpc from "@grpc/grpc-js";
import * as protoLoader from "@grpc/proto-loader";

import type { AgentPort, DeviceType, SubmitMode } from "./domain.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const protoPath = path.resolve(here, "../../agent/proto/etas_agent.proto");
const definition = protoLoader.loadSync(protoPath, {
  defaults: true,
  enums: String,
  keepCase: true,
  longs: String,
  oneofs: true,
});
const loaded = grpc.loadPackageDefinition(definition) as any;
const EtasAgentClient = loaded.etas.agent.v1.EtasAgent;

export interface SubmitAgentJob {
  jobId: string;
  inputFileName: string;
  originalFileName: string;
  deviceType: DeviceType;
  etasUser: string;
  etasPassword: string;
  mode: SubmitMode;
}

export interface AgentClientOptions {
  address: string;
  insecure?: boolean;
  caPath?: string;
  certPath?: string;
  keyPath?: string;
}

export class AgentClient implements AgentPort {
  private readonly client: grpc.Client;

  constructor(options: AgentClientOptions) {
    const credentials = options.insecure
      ? grpc.credentials.createInsecure()
      : grpc.credentials.createSsl(
          fs.readFileSync(required(options.caPath, "caPath")),
          fs.readFileSync(required(options.keyPath, "keyPath")),
          fs.readFileSync(required(options.certPath, "certPath")),
        );
    this.client = new EtasAgentClient(options.address, credentials);
  }

  async uploadDtr(
    filePath: string,
    remoteFileName = path.basename(filePath),
  ): Promise<Record<string, unknown>> {
    if (![".dtr", ".d20"].includes(path.extname(remoteFileName).toLowerCase())) {
      throw new Error("remoteFileName must have a .DTR or .d20 extension");
    }
    return this.uploadStream("uploadDtr", filePath, remoteFileName, "DTR/D20");
  }

  async uploadItrArchive(
    filePath: string,
    remoteFileName = path.basename(filePath),
  ): Promise<Record<string, unknown>> {
    if (!remoteFileName.toLowerCase().endsWith(".tar.gz")) {
      throw new Error("remoteFileName must have a .tar.gz extension");
    }
    return this.uploadStream("uploadItrArchive", filePath, remoteFileName, "ITR archive");
  }

  private async uploadStream(
    method: string,
    filePath: string,
    remoteFileName: string,
    label: string,
  ): Promise<Record<string, unknown>> {
    const file = await stat(filePath);
    if (!file.isFile()) throw new Error(`${label} file not found: ${filePath}`);
    const sha256 = await sha256File(filePath);
    let call: grpc.ClientWritableStream<Record<string, unknown>>;
    const response = new Promise<Record<string, unknown>>((resolve, reject) => {
      call = (this.client as any)[method](
        new grpc.Metadata(),
        { deadline: Date.now() + 5 * 60_000 },
        (error: grpc.ServiceError | null, reply: unknown) => {
          if (error) reject(error);
          else resolve(reply as Record<string, unknown>);
        },
      );
    });
    call!.write({ metadata: { file_name: remoteFileName, expected_size: file.size, sha256 } });
    try {
      for await (const chunk of fs.createReadStream(filePath, { highWaterMark: 1024 * 1024 })) {
        if (!call!.write({ data: chunk })) await waitForDrain(call!, response);
      }
      call!.end();
    } catch (error) {
      call!.cancel();
      void response.catch(() => undefined);
      throw error;
    }
    return response;
  }

  submitJob(job: SubmitAgentJob): Promise<Record<string, unknown>> {
    return unary(this.client, "submitJob", {
      job_id: job.jobId,
      dtr_file_name: job.inputFileName,
      original_file_name: job.originalFileName,
      etas_user: job.etasUser,
      etas_password: job.etasPassword,
      mode: job.mode,
      device_type: job.deviceType,
    }, 10_000);
  }

  getJob(jobId: string): Promise<Record<string, unknown>> {
    return unary(this.client, "getJob", { job_id: jobId }, 10_000);
  }

  health(): Promise<Record<string, unknown>> {
    return unary(this.client, "health", {}, 3_000);
  }

  close(): void {
    this.client.close();
  }
}

async function waitForDrain(
  call: grpc.ClientWritableStream<Record<string, unknown>>,
  response: Promise<Record<string, unknown>>,
): Promise<void> {
  await Promise.race([
    once(call, "drain").then(() => undefined),
    response.then(() => {
      throw new Error("DTR upload ended before the stream drained");
    }),
  ]);
}

async function sha256File(filePath: string): Promise<string> {
  const digest = createHash("sha256");
  for await (const chunk of fs.createReadStream(filePath)) digest.update(chunk);
  return digest.digest("hex").toUpperCase();
}

function required(value: string | undefined, name: string): string {
  if (!value) throw new Error(`${name} is required when mTLS is enabled`);
  return value;
}

function unary(
  client: grpc.Client,
  method: string,
  request: Record<string, unknown>,
  timeoutMs: number,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    (client as any)[method](
      request,
      { deadline: Date.now() + timeoutMs },
      (error: grpc.ServiceError | null, response: unknown) => {
        if (error) reject(error);
        else resolve(response as Record<string, unknown>);
      },
    );
  });
}
