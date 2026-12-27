import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from "fastify";

import { AdminAuthenticator, type AdminSession } from "./admin-auth.js";
import {
  ADMIN_SCRIPT,
  ADMIN_STYLES,
  adminDashboardPage,
  adminLoginPage,
  adminSetupRequiredPage,
} from "./admin-ui.js";
import { AgentClient } from "./agent-client.js";
import { AppError } from "./app-error.js";
import { missingLegalProfile, type ServerConfig } from "./config.js";
import { hashToken, SecretBox, secureEqual } from "./crypto.js";
import { AppDatabase, type AdminDatabaseValue } from "./database.js";
import { createRecordArchive } from "./itr-archive.js";
import { convertRecordZip, isSafeUploadName } from "./record-zip.js";
import {
  contactPage,
  homePage,
  productKeyHelpPage,
  productKeyPage,
  PUBLIC_SCRIPT,
  PUBLIC_STYLES,
} from "./public-ui.js";
import type {
  AccountRecord,
  AgentPort,
  DeviceRecord,
  DeviceType,
  RegistrationKeyRecord,
  SubmissionRecord,
  SubmitMode,
} from "./domain.js";
import { SubmissionWorker } from "./worker.js";
import { isIpAllowed } from "./network.js";
import {
  TelegramInquiryNotifier,
  type InquiryNotifier,
} from "./telegram.js";
import { parseResultFormJson, renderResultPostPage } from "./result-link.js";
import {
  LOCATION_TERMS_VERSION,
  PRIVACY_VERSION,
  locationTermsPage,
  privacyPage,
} from "./privacy-pages.js";

const MAX_BATCH_FILES = 2_000;

export interface BuildAppOptions {
  agent?: AgentPort;
  inquiryNotifier?: InquiryNotifier;
  workerEnabled?: boolean;
}

export async function buildApp(
  config: ServerConfig,
  options: BuildAppOptions = {},
): Promise<FastifyInstance> {
  await mkdir(path.join(config.dataDir, "uploads"), { recursive: true, mode: 0o700 });
  await mkdir(path.join(config.dataDir, "itr-batches"), { recursive: true, mode: 0o700 });

  const app = Fastify({
    logger: true,
    bodyLimit: config.uploadMaxBytes + 1024 * 1024,
    routerOptions: { ignoreTrailingSlash: true },
    trustProxy: config.trustedProxyCidrs.length > 0
      ? (address) => isIpAllowed(address, config.trustedProxyCidrs)
      : false,
  });
  await app.register(cors, {
    origin: config.corsOrigins,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["authorization", "content-type", "x-bootstrap-key"],
  });
  await app.register(multipart, {
    limits: { fileSize: config.uploadMaxBytes, files: 1, fields: 10, parts: 11 },
  });

  const database = new AppDatabase(config.databasePath);
  const secrets = new SecretBox(config.masterKey);
  const adminAuth = new AdminAuthenticator(
    config.adminPasswordHash,
    config.adminTotpSecret,
    config.masterKey,
  );
  const adminLoginAttempts = new Map<string, { failures: number; resetAt: number }>();
  const publicInquiryAttempts = new Map<string, { count: number; resetAt: number }>();
  const inquiryNotifier = options.inquiryNotifier ?? (
    config.telegram.botToken && config.telegram.chatId
      ? new TelegramInquiryNotifier(config.telegram.botToken, config.telegram.chatId)
      : undefined
  );
  const agent =
    options.agent ??
    new AgentClient({
      address: config.agentAddress,
      insecure: config.agentInsecure,
      caPath: config.agentCaPath,
      certPath: config.agentCertPath,
      keyPath: config.agentKeyPath,
    });
  const worker = new SubmissionWorker(
    database,
    secrets,
    agent,
    config.publicUrl,
    config.dataDir,
    config.workerIntervalMs,
    (message, details) => app.log.warn(details, message),
  );
  const workerEnabled = options.workerEnabled !== false;

  await purgeStoredInputs(database, config.dataDir, 7, app);
  database.purgeExpiredResultLinks();
  database.purgeExpiredSubmissionHistory(90);
  const privacyHousekeepingTimer = setInterval(() => {
    void runPrivacyHousekeeping(database, config.dataDir, app);
  }, 60 * 60_000);
  privacyHousekeepingTimer.unref();

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof AppError) {
      return reply.status(error.statusCode).send({
        error: { code: error.code, message: error.message },
      });
    }
    if (isHttpError(error) && error.statusCode < 500) {
      return reply.status(error.statusCode).send({
        error: { code: "INVALID_REQUEST", message: safeMessage(error) },
      });
    }
    app.log.error(error);
    return reply.status(500).send({
      error: { code: "INTERNAL_ERROR", message: "서버 내부 오류가 발생했습니다" },
    });
  });

  app.addHook("onRequest", async (request) => {
    const pathname = request.url.split("?", 1)[0] ?? "";
    const adminRoute = pathname === "/admin"
      || pathname.startsWith("/admin/")
      || pathname.startsWith("/v1/admin/");
    if (adminRoute && !isIpAllowed(request.ip, config.adminAllowedCidrs)) {
      throw new AppError(404, "NOT_FOUND", "요청한 페이지를 찾을 수 없습니다");
    }
  });

  app.get("/health", async () => {
    try {
      const reply = await agent.health();
      return { ok: true, agent: { ...reply, ok: reply.ok === true } };
    } catch (error) {
      return { ok: true, agent: { ok: false, error: safeMessage(error) } };
    }
  });

  app.get("/ready", async (_request, reply) => {
    const missingLegal = missingReleasePrivacyRequirements(config);
    if (missingLegal.length > 0) {
      return reply.status(503).send({ ok: false, legal: { ok: false, missing: missingLegal } });
    }
    try {
      const health = await agent.health();
      if (health.ok !== true) return reply.status(503).send({ ok: false, agent: health });
      return { ok: true, agent: health };
    } catch (error) {
      return reply.status(503).send({ ok: false, error: safeMessage(error) });
    }
  });

  app.get("/site/styles.css", async (_request, reply) => {
    return publicAssetReply(reply, "text/css; charset=utf-8", PUBLIC_STYLES);
  });

  app.get("/site/app.js", async (_request, reply) => {
    return publicAssetReply(reply, "text/javascript; charset=utf-8", PUBLIC_SCRIPT);
  });

  app.get("/", async (_request, reply) => {
    return publicHtmlReply(reply, homePage());
  });

  app.get("/product-key", async (_request, reply) => {
    return publicHtmlReply(reply, productKeyPage());
  });

  app.get("/product-key/help", async (_request, reply) => {
    return publicHtmlReply(reply, productKeyHelpPage(), true);
  });

  app.get("/contact", async (_request, reply) => {
    return publicHtmlReply(reply, contactPage());
  });

  app.get("/privacy", async (_request, reply) => {
    return publicHtmlReply(reply, privacyPage(config.legal));
  });

  app.get("/location-terms", async (_request, reply) => {
    return publicHtmlReply(reply, locationTermsPage(config.legal));
  });

  app.get("/v1/privacy/config", async () => ({
    privacyVersion: PRIVACY_VERSION,
    locationTermsVersion: LOCATION_TERMS_VERSION,
    privacyUrl: `${config.publicUrl}/privacy`,
    locationTermsUrl: `${config.publicUrl}/location-terms`,
    legalReady: missingReleasePrivacyRequirements(config).length === 0,
  }));

  app.post("/v1/public/inquiries", async (request, reply) => {
    const now = Date.now();
    const attempt = publicInquiryAttempts.get(request.ip);
    if (attempt && attempt.resetAt <= now) publicInquiryAttempts.delete(request.ip);
    const current = publicInquiryAttempts.get(request.ip);
    if (current && current.count >= 5) {
      throw new AppError(429, "INQUIRY_RATE_LIMITED", "문의 접수가 너무 많습니다. 잠시 후 다시 시도해주세요");
    }
    publicInquiryAttempts.set(request.ip, {
      count: (current?.count ?? 0) + 1,
      resetAt: current?.resetAt ?? now + 60 * 60_000,
    });

    const body = objectBody(request.body);
    if (body.website) return reply.status(202).send({ ok: true });
    if (body.privacyConsent !== "yes") {
      throw new AppError(400, "PRIVACY_CONSENT_REQUIRED", "개인정보 수집 동의가 필요합니다");
    }
    const type = body.type === "PURCHASE" ? "PURCHASE" : body.type === "SUPPORT" ? "SUPPORT" : undefined;
    if (!type) throw new AppError(400, "INVALID_INQUIRY_TYPE", "문의 유형이 올바르지 않습니다");
    const vehicleNumber = typeof body.vehicleNumber === "string" ? body.vehicleNumber.trim() : "";
    if (!/^\d{4}$/.test(vehicleNumber)) {
      throw new AppError(400, "INVALID_VEHICLE_NUMBER", "차량번호는 뒤 4자리 숫자여야 합니다");
    }
    const message = typeof body.message === "string" ? body.message.trim() : "";
    if (type === "SUPPORT" && !message) {
      throw new AppError(400, "INQUIRY_MESSAGE_REQUIRED", "문의 내용을 입력해주세요");
    }
    const inquiry = database.createInquiry({
      id: randomUUID(),
      type,
      contact: phoneNumberField(body.contact),
      vehicleNumber,
      message: message.slice(0, 1_000),
    });
    let notificationDelivered = false;
    if (inquiryNotifier) {
      try {
        await inquiryNotifier.sendInquiry(inquiry);
        notificationDelivered = true;
      } catch (error) {
        app.log.error({ error: safeMessage(error), inquiryId: inquiry.id }, "Telegram 문의 알림 전송 실패");
      }
    }
    return reply.status(201).send({
      id: inquiry.id,
      createdAt: inquiry.createdAt,
      notificationDelivered,
    });
  });

  app.get<{ Params: { token: string } }>(
    "/v1/results/:token",
    { logLevel: "silent" },
    async (request, reply) => {
      if (!/^[A-Za-z0-9_-]{43}$/.test(request.params.token)) {
        return reply.status(404).type("text/plain; charset=utf-8").send("결과 링크를 찾을 수 없습니다");
      }
      const cipher = database.findResultLinkCipher(hashToken(request.params.token));
      if (!cipher) {
        return reply.status(410).type("text/plain; charset=utf-8").send("결과 링크가 만료되었습니다");
      }
      try {
        const payload = parseResultFormJson(secrets.decrypt(cipher));
        return reply
          .header("cache-control", "no-store")
          .header("referrer-policy", "no-referrer")
          .header("x-content-type-options", "nosniff")
          .header(
            "content-security-policy",
            "default-src 'none'; script-src 'unsafe-inline'; form-action https://etas.kotsa.or.kr",
          )
          .type("text/html; charset=utf-8")
          .send(renderResultPostPage(payload));
      } catch {
        return reply.status(410).type("text/plain; charset=utf-8").send("결과 링크가 올바르지 않습니다");
      }
    },
  );

  function readAdminSession(request: FastifyRequest): AdminSession | undefined {
    return adminAuth.verifySession(cookie(request, "etas_admin"));
  }

  function requireAdminSession(request: FastifyRequest, requireCsrf = false): AdminSession {
    const session = readAdminSession(request);
    if (!session) throw new AppError(401, "ADMIN_SESSION_REQUIRED", "관리자 로그인이 필요합니다");
    if (requireCsrf) {
      const supplied = header(request, "x-csrf-token");
      if (!supplied || !secureEqual(supplied, session.csrfToken)) {
        throw new AppError(403, "ADMIN_CSRF_INVALID", "관리자 요청 검증에 실패했습니다");
      }
    }
    return session;
  }

  function authenticateLegacyAdmin(request: FastifyRequest): void {
    if (adminAuth.enabled) {
      throw new AppError(403, "ADMIN_WEB_REQUIRED", "2단계 인증이 적용된 /admin을 사용하세요");
    }
    authenticateAdmin(request, config.bootstrapKey);
  }

  app.get("/admin/styles.css", async (_request, reply) => {
    return adminAssetReply(reply, "text/css; charset=utf-8", ADMIN_STYLES);
  });

  app.get("/admin/app.js", async (_request, reply) => {
    return adminAssetReply(reply, "text/javascript; charset=utf-8", ADMIN_SCRIPT);
  });

  app.get("/admin", async (request, reply) => {
    adminHtmlHeaders(reply);
    if (!adminAuth.enabled) {
      return reply.status(503).send(adminSetupRequiredPage());
    }
    const session = readAdminSession(request);
    return reply.send(session ? adminDashboardPage(session.csrfToken) : adminLoginPage());
  });

  app.post("/admin/login", async (request, reply) => {
    adminNoStore(reply);
    if (!adminAuth.enabled) {
      throw new AppError(503, "ADMIN_NOT_CONFIGURED", "관리자 인증이 설정되지 않았습니다");
    }
    const now = Date.now();
    const attempt = adminLoginAttempts.get(request.ip);
    if (attempt && attempt.failures >= 5 && attempt.resetAt > now) {
      throw new AppError(429, "ADMIN_LOGIN_RATE_LIMITED", "로그인 시도가 너무 많습니다. 잠시 후 다시 시도하세요");
    }
    if (attempt && attempt.resetAt <= now) adminLoginAttempts.delete(request.ip);

    const body = objectBody(request.body);
    const password = typeof body.password === "string" ? body.password : "";
    const totp = typeof body.totp === "string" ? body.totp.trim() : "";
    if (!adminAuth.verifyCredentials(password, totp, now)) {
      const current = adminLoginAttempts.get(request.ip);
      adminLoginAttempts.set(request.ip, {
        failures: (current?.failures ?? 0) + 1,
        resetAt: current?.resetAt && current.resetAt > now ? current.resetAt : now + 5 * 60_000,
      });
      throw new AppError(401, "ADMIN_LOGIN_FAILED", "비밀번호 또는 인증 코드가 올바르지 않습니다");
    }
    adminLoginAttempts.delete(request.ip);
    const { token, session } = adminAuth.createSession(now);
    reply.header(
      "set-cookie",
      adminSessionCookie(token, session.expiresAt, now, request.protocol === "https"),
    );
    return { ok: true };
  });

  app.post("/admin/logout", async (request, reply) => {
    adminNoStore(reply);
    requireAdminSession(request, true);
    reply.header("set-cookie", clearAdminSessionCookie(request.protocol === "https"));
    return { ok: true };
  });

  app.get("/admin/api/database/tables", async (request, reply) => {
    adminNoStore(reply);
    requireAdminSession(request);
    return { items: database.listAdminTables() };
  });

  app.get<{
    Params: { table: string };
    Querystring: { limit?: string; offset?: string };
  }>("/admin/api/database/:table", async (request, reply) => {
    adminNoStore(reply);
    requireAdminSession(request);
    const limit = boundedInteger(request.query.limit, 50, 1, 100, "limit");
    const offset = boundedInteger(request.query.offset, 0, 0, 1_000_000, "offset");
    return adminDatabaseOperation(() => database.readAdminTable(request.params.table, limit, offset));
  });

  app.post<{ Params: { table: string } }>(
    "/admin/api/database/:table",
    async (request, reply) => {
      adminNoStore(reply);
      requireAdminSession(request, true);
      const values = adminDatabaseValues(objectBody(request.body).values);
      adminDatabaseOperation(() => database.insertAdminRow(request.params.table, values));
      app.log.warn({ adminAction: "database.insert", table: request.params.table }, "관리자 DB 직접 변경");
      return reply.status(201).send({ ok: true });
    },
  );

  app.patch<{ Params: { table: string; key: string } }>(
    "/admin/api/database/:table/:key",
    async (request, reply) => {
      adminNoStore(reply);
      requireAdminSession(request, true);
      const values = adminDatabaseValues(objectBody(request.body).values);
      const updated = adminDatabaseOperation(() =>
        database.updateAdminRow(request.params.table, request.params.key, values),
      );
      if (!updated) throw new AppError(404, "ADMIN_DB_ROW_NOT_FOUND", "DB 행을 찾을 수 없습니다");
      app.log.warn(
        { adminAction: "database.update", table: request.params.table, key: request.params.key },
        "관리자 DB 직접 변경",
      );
      return { ok: true };
    },
  );

  app.delete<{ Params: { table: string; key: string } }>(
    "/admin/api/database/:table/:key",
    async (request, reply) => {
      adminNoStore(reply);
      requireAdminSession(request, true);
      const deleted = adminDatabaseOperation(() =>
        database.deleteAdminRow(request.params.table, request.params.key),
      );
      if (!deleted) throw new AppError(404, "ADMIN_DB_ROW_NOT_FOUND", "DB 행을 찾을 수 없습니다");
      app.log.warn(
        { adminAction: "database.delete", table: request.params.table, key: request.params.key },
        "관리자 DB 직접 변경",
      );
      return reply.status(204).send();
    },
  );

  app.get("/admin/api/inquiries", async (request, reply) => {
    adminNoStore(reply);
    requireAdminSession(request);
    return { items: database.listInquiries(100) };
  });

  app.delete<{ Params: { id: string } }>("/admin/api/inquiries/:id", async (request, reply) => {
    adminNoStore(reply);
    requireAdminSession(request, true);
    if (!database.deleteInquiry(request.params.id)) {
      throw new AppError(404, "INQUIRY_NOT_FOUND", "문의를 찾을 수 없습니다");
    }
    return reply.status(204).send();
  });

  app.get("/admin/api/product-keys", async (request, reply) => {
    adminNoStore(reply);
    requireAdminSession(request);
    return { items: database.listRegistrationKeys().map(registrationKeyDto) };
  });

  app.post("/admin/api/product-keys", async (request, reply) => {
    adminNoStore(reply);
    requireAdminSession(request, true);
    const vehicleNumber = vehicleNumberField(objectBody(request.body).vehicleNumber);
    const productKey = createRegistrationKeyValue();
    const record = database.createRegistrationKey({
      id: randomUUID(),
      vehicleNumber,
      keyHash: hashToken(productKey),
    });
    if (!record) throw new AppError(409, "VEHICLE_KEY_EXISTS", "해당 차량번호의 제품 키가 이미 존재합니다");
    return reply.status(201).send({ ...registrationKeyDto(record), productKey });
  });

  app.patch<{ Params: { id: string } }>("/admin/api/product-keys/:id", async (request, reply) => {
    adminNoStore(reply);
    requireAdminSession(request, true);
    const active = objectBody(request.body).active;
    if (typeof active !== "boolean") throw new AppError(400, "INVALID_FIELD", "active 값은 boolean이어야 합니다");
    const record = database.setRegistrationKeyActive(request.params.id, active);
    if (!record) throw new AppError(404, "PRODUCT_KEY_NOT_FOUND", "제품 키를 찾을 수 없습니다");
    return registrationKeyDto(record);
  });

  app.post<{ Params: { id: string } }>("/admin/api/product-keys/:id/reissue", async (request, reply) => {
    adminNoStore(reply);
    requireAdminSession(request, true);
    const productKey = createRegistrationKeyValue();
    const record = database.reissueRegistrationKey({
      id: request.params.id,
      keyHash: hashToken(productKey),
      revokedTokenHash: hashToken(randomBytes(32).toString("base64url")),
    });
    if (!record) throw new AppError(404, "PRODUCT_KEY_NOT_FOUND", "제품 키를 찾을 수 없습니다");
    return { ...registrationKeyDto(record), productKey };
  });

  // 구버전 관리자 화면과 배포 중인 앱을 위한 호환 경로다.
  app.get("/admin/api/registration-keys", async (request, reply) => {
    adminNoStore(reply);
    requireAdminSession(request);
    return { items: database.listRegistrationKeys().map(registrationKeyDto) };
  });

  app.post("/admin/api/registration-keys", async (request, reply) => {
    adminNoStore(reply);
    requireAdminSession(request, true);
    const vehicleNumber = vehicleNumberField(objectBody(request.body).vehicleNumber);
    const registrationKey = createRegistrationKeyValue();
    const record = database.createRegistrationKey({
      id: randomUUID(),
      vehicleNumber,
      keyHash: hashToken(registrationKey),
    });
    if (!record) throw new AppError(409, "VEHICLE_KEY_EXISTS", "해당 차량번호의 제품 키가 이미 존재합니다");
    return reply.status(201).send({ ...registrationKeyDto(record), registrationKey });
  });

  app.patch<{ Params: { id: string } }>(
    "/admin/api/registration-keys/:id",
    async (request, reply) => {
      adminNoStore(reply);
      requireAdminSession(request, true);
      const active = objectBody(request.body).active;
      if (typeof active !== "boolean") throw new AppError(400, "INVALID_FIELD", "active 값은 boolean이어야 합니다");
      const record = database.setRegistrationKeyActive(request.params.id, active);
      if (!record) throw new AppError(404, "REGISTRATION_KEY_NOT_FOUND", "제품 키를 찾을 수 없습니다");
      return registrationKeyDto(record);
    },
  );

  app.post<{ Params: { id: string } }>(
    "/admin/api/registration-keys/:id/reissue",
    async (request, reply) => {
      adminNoStore(reply);
      requireAdminSession(request, true);
      const registrationKey = createRegistrationKeyValue();
      const record = database.reissueRegistrationKey({
        id: request.params.id,
        keyHash: hashToken(registrationKey),
        revokedTokenHash: hashToken(randomBytes(32).toString("base64url")),
      });
      if (!record) throw new AppError(404, "REGISTRATION_KEY_NOT_FOUND", "제품 키를 찾을 수 없습니다");
      return { ...registrationKeyDto(record), registrationKey };
    },
  );

  app.get("/v1/admin/registration-keys", async (request) => {
    authenticateLegacyAdmin(request);
    return { items: database.listRegistrationKeys().map(registrationKeyDto) };
  });

  app.get("/v1/admin/product-keys", async (request) => {
    authenticateLegacyAdmin(request);
    return { items: database.listRegistrationKeys().map(registrationKeyDto) };
  });

  app.post("/v1/admin/product-keys", async (request, reply) => {
    authenticateLegacyAdmin(request);
    const vehicleNumber = vehicleNumberField(objectBody(request.body).vehicleNumber);
    const productKey = createRegistrationKeyValue();
    const record = database.createRegistrationKey({
      id: randomUUID(),
      vehicleNumber,
      keyHash: hashToken(productKey),
    });
    if (!record) throw new AppError(409, "VEHICLE_KEY_EXISTS", "해당 차량번호의 제품 키가 이미 존재합니다");
    return reply.status(201).send({ ...registrationKeyDto(record), productKey });
  });

  app.patch<{ Params: { id: string } }>("/v1/admin/product-keys/:id", async (request) => {
    authenticateLegacyAdmin(request);
    const active = objectBody(request.body).active;
    if (typeof active !== "boolean") throw new AppError(400, "INVALID_FIELD", "active 값은 boolean이어야 합니다");
    const record = database.setRegistrationKeyActive(request.params.id, active);
    if (!record) throw new AppError(404, "PRODUCT_KEY_NOT_FOUND", "제품 키를 찾을 수 없습니다");
    return registrationKeyDto(record);
  });

  app.post<{ Params: { id: string } }>("/v1/admin/product-keys/:id/reissue", async (request) => {
    authenticateLegacyAdmin(request);
    const productKey = createRegistrationKeyValue();
    const record = database.reissueRegistrationKey({
      id: request.params.id,
      keyHash: hashToken(productKey),
      revokedTokenHash: hashToken(randomBytes(32).toString("base64url")),
    });
    if (!record) throw new AppError(404, "PRODUCT_KEY_NOT_FOUND", "제품 키를 찾을 수 없습니다");
    return { ...registrationKeyDto(record), productKey };
  });

  app.post("/v1/admin/registration-keys", async (request, reply) => {
    authenticateLegacyAdmin(request);
    const vehicleNumber = vehicleNumberField(objectBody(request.body).vehicleNumber);
    const registrationKey = createRegistrationKeyValue();
    const record = database.createRegistrationKey({
      id: randomUUID(),
      vehicleNumber,
      keyHash: hashToken(registrationKey),
    });
    if (!record) {
      throw new AppError(409, "VEHICLE_KEY_EXISTS", "해당 차량번호의 제품 키가 이미 존재합니다");
    }
    return reply.status(201).send({ ...registrationKeyDto(record), registrationKey });
  });

  app.patch<{ Params: { id: string } }>(
    "/v1/admin/registration-keys/:id",
    async (request) => {
      authenticateLegacyAdmin(request);
      const active = objectBody(request.body).active;
      if (typeof active !== "boolean") {
        throw new AppError(400, "INVALID_FIELD", "active 값은 boolean이어야 합니다");
      }
      const record = database.setRegistrationKeyActive(request.params.id, active);
      if (!record) throw new AppError(404, "REGISTRATION_KEY_NOT_FOUND", "제품 키를 찾을 수 없습니다");
      return registrationKeyDto(record);
    },
  );

  app.post<{ Params: { id: string } }>(
    "/v1/admin/registration-keys/:id/reissue",
    async (request) => {
      authenticateLegacyAdmin(request);
      const registrationKey = createRegistrationKeyValue();
      const record = database.reissueRegistrationKey({
        id: request.params.id,
        keyHash: hashToken(registrationKey),
        revokedTokenHash: hashToken(randomBytes(32).toString("base64url")),
      });
      if (!record) throw new AppError(404, "REGISTRATION_KEY_NOT_FOUND", "제품 키를 찾을 수 없습니다");
      return { ...registrationKeyDto(record), registrationKey };
    },
  );

  app.post("/v1/devices/register", async (request, reply) => {
    const missingLegal = missingReleasePrivacyRequirements(config);
    if (missingLegal.length > 0) {
      throw new AppError(
        503,
        "LEGAL_PROFILE_REQUIRED",
        "개인정보 법정 고지와 Windows 전송구간 보호가 완료되기 전에는 신규 등록할 수 없습니다",
      );
    }
    const body = objectBody(request.body);
    requireConsentPayload(body);
    const vehicleNumber = vehicleNumberField(body.vehicleNumber);
    const suppliedKey = requiredText(body.productKey ?? body.registrationKey, "productKey", 10, 200);
    const registration = database.findRegistrationKeyForClaim(
      vehicleNumber,
      hashToken(suppliedKey),
    );
    if (!registration) {
      throw new AppError(401, "INVALID_PRODUCT_KEY", "차량번호 또는 제품 키가 올바르지 않습니다");
    }
    if (!registration.active) {
      throw new AppError(403, "PRODUCT_KEY_DISABLED", "사용이 중지된 제품 키입니다");
    }
    const transferred = Boolean(registration.deviceId && registration.claimedAt);
    const token = randomBytes(32).toString("base64url");
    const device = database.claimRegistrationKey({
      registrationKeyId: registration.id,
      deviceId: randomUUID(),
      vehicleNumber,
      tokenHash: hashToken(token),
    });
    if (!device) {
      throw new AppError(409, "PRODUCT_KEY_CLAIMED", "제품 키가 이미 사용되었습니다");
    }
    recordCurrentConsents(database, device.id, request, config.masterKey);
    return reply.status(201).send({ device, token, transferred });
  });

  app.get("/v1/privacy/status", async (request) => {
    const device = authenticate(request, database);
    return consentStatus(database, device.id);
  });

  app.post("/v1/privacy/consents", async (request) => {
    const device = authenticate(request, database);
    requireConsentPayload(objectBody(request.body));
    recordCurrentConsents(database, device.id, request, config.masterKey);
    return consentStatus(database, device.id);
  });

  app.delete("/v1/devices/me", async (request, reply) => {
    const device = authenticate(request, database);
    const paths = database.listDeviceStoragePaths(device.id);
    for (const item of paths) {
      if (item.startsWith("itr-batch:")) {
        await removeManagedPath(
          path.join(config.dataDir, "itr-batches", item.slice("itr-batch:".length)),
          config.dataDir,
        );
      } else {
        await removeManagedPath(item, config.dataDir);
      }
    }
    database.deleteDeviceData(device.id);
    return reply.status(204).send();
  });

  app.post("/v1/accounts", async (request, reply) => {
    const device = authenticateConsented(request, database);
    if (database.listAccounts(device.id).length > 0) {
      throw new AppError(409, "DEVICE_ACCOUNT_EXISTS", "이 기기에는 공단 계정이 이미 연결되어 있습니다");
    }
    const body = objectBody(request.body);
    const etasUser = requiredText(body.etasUser, "etasUser", 1, 100);
    const deviceType = accountDeviceType(body.deviceType);
    const account = database.createAccount({
      id: randomUUID(),
      deviceId: device.id,
      alias: requiredText(body.alias, "alias", 1, 100),
      etasUser,
      passwordCipher: secrets.encrypt(requiredText(body.etasPassword, "etasPassword", 1, 200)),
      deviceType,
    });
    return reply.status(201).send(accountDto(account));
  });

  app.get("/v1/accounts", async (request) => {
    const device = authenticateConsented(request, database);
    return { items: database.listAccounts(device.id).map(accountDto) };
  });

  app.put<{ Params: { id: string } }>("/v1/accounts/:id", async (request) => {
    const device = authenticateConsented(request, database);
    const body = objectBody(request.body);
    const etasUser = requiredText(body.etasUser, "etasUser", 1, 100);
    const deviceType = accountDeviceType(body.deviceType);
    // The worker reads the login when it dispatches. Don't redirect a pending job to a new login.
    const current = database.getAccountForDevice(request.params.id, device.id);
    if (current && current.etasUser !== etasUser && database.hasUndispatchedSubmissions(current.id)) {
      throw new AppError(409, "ACCOUNT_IN_USE", "전달 대기 중인 운행기록이 있어요. 처리가 끝난 뒤 공단 아이디를 변경해주세요.");
    }
    const account = database.updateAccount({
      id: request.params.id,
      deviceId: device.id,
      alias: requiredText(body.alias, "alias", 1, 100),
      etasUser,
      passwordCipher: secrets.encrypt(requiredText(body.etasPassword, "etasPassword", 1, 200)),
      deviceType,
    });
    if (!account) throw new AppError(404, "ACCOUNT_NOT_FOUND", "변경할 공단 계정을 찾을 수 없습니다");
    return accountDto(account);
  });

  app.post("/v1/itr-batches", async (request, reply) => {
    const device = authenticateConsented(request, database);
    const body = objectBody(request.body);
    const accountId = requiredText(body.accountId, "accountId", 1, 100);
    const account = database.getAccountForDevice(accountId, device.id);
    if (!account) throw new AppError(404, "ACCOUNT_NOT_FOUND", "선택한 공단 계정을 찾을 수 없습니다");
    if (account.deviceType !== "ITR_100L") {
      throw new AppError(409, "ITR_ACCOUNT_REQUIRED", "ITR-100L 계정에서만 DATA 폴더를 제출할 수 있습니다");
    }
    const batch = database.createItrBatch({
      id: randomUUID(),
      deviceId: device.id,
      accountId,
      mode: submitMode(body.mode),
    });
    await mkdir(path.join(config.dataDir, "itr-batches", batch.id, "files"), { recursive: true });
    return reply.status(201).send({ id: batch.id, state: batch.state, uploaded: 0 });
  });

  app.put<{ Params: { id: string } }>("/v1/itr-batches/:id/files", async (request, reply) => {
    const device = authenticateConsented(request, database);
    const batch = database.getItrBatch(request.params.id, device.id);
    if (!batch) throw new AppError(404, "ITR_BATCH_NOT_FOUND", "ITR 업로드 배치를 찾을 수 없습니다");
    if (batch.state !== "OPEN") {
      throw new AppError(409, "ITR_BATCH_FINALIZED", "이미 접수가 끝난 ITR 배치입니다");
    }
    if (!request.isMultipart()) {
      throw new AppError(415, "MULTIPART_REQUIRED", "multipart/form-data 요청이 필요합니다");
    }

    const fields: Record<string, string> = {};
    const batchDir = path.join(config.dataDir, "itr-batches", batch.id, "files");
    await mkdir(batchDir, { recursive: true });
    const temporaryPath = path.join(batchDir, `.${randomUUID()}.part`);
    let originalFileName = "";
    let receivedFile = false;
    try {
      for await (const part of request.parts()) {
        if (part.type === "field") {
          fields[part.fieldname] = String(part.value);
          continue;
        }
        if (receivedFile) {
          part.file.resume();
          throw new AppError(400, "ONE_FILE_REQUIRED", "한 요청에는 TXT 파일 한 개만 올릴 수 있습니다");
        }
        receivedFile = true;
        originalFileName = path.basename(part.filename).normalize("NFC");
        await pipeline(part.file, createWriteStream(temporaryPath, { flags: "wx", mode: 0o600 }));
        if (part.file.truncated) {
          throw new AppError(413, "FILE_TOO_LARGE", "TXT 파일이 허용 크기를 초과했습니다");
        }
      }
      if (!receivedFile) throw new AppError(400, "TXT_REQUIRED", "ITR TXT 파일이 필요합니다");

      const relativePath = normalizeItrRelativePath(fields.relativePath || originalFileName);
      const fileName = path.posix.basename(relativePath).normalize("NFC");
      if (fileName !== originalFileName.normalize("NFC")) {
        throw new AppError(400, "ITR_FILE_NAME_MISMATCH", "상대경로와 업로드 파일명이 일치하지 않습니다");
      }
      const nameKey = fileName.toLocaleLowerCase("ko-KR");
      const file = await stat(temporaryPath);
      if (file.size <= 0) throw new AppError(400, "EMPTY_TXT", "빈 TXT 파일은 제출할 수 없습니다");
      const sha256 = await sha256File(temporaryPath);
      const existing = database.findItrBatchFile(batch.id, nameKey);
      if (existing) {
        if (existing.size !== file.size || existing.sha256 !== sha256) {
          throw new AppError(
            409,
            "ITR_FILE_NAME_CONFLICT",
            `같은 파일명의 내용이 서로 다릅니다: ${fileName}`,
          );
        }
        await rm(temporaryPath, { force: true });
        return reply.send({ file: itrBatchFileDto(existing), duplicate: true });
      }

      const currentFiles = database.listItrBatchFiles(batch.id);
      if (currentFiles.length >= MAX_BATCH_FILES) {
        throw new AppError(413, "TOO_MANY_ITR_FILES", `TXT는 최대 ${MAX_BATCH_FILES}개까지 제출할 수 있습니다`);
      }
      const totalSize = currentFiles.reduce((sum, item) => sum + item.size, 0) + file.size;
      if (totalSize > config.uploadMaxBytes) {
        throw new AppError(413, "ITR_BATCH_TOO_LARGE", "ITR 배치 전체 크기가 허용 한도를 초과했습니다");
      }
      const id = randomUUID();
      const storedPath = path.join(batchDir, `${id}.txt`);
      await rename(temporaryPath, storedPath);
      const stored = database.addItrBatchFile({
        id,
        batchId: batch.id,
        relativePath,
        fileName,
        nameKey,
        storedPath,
        size: file.size,
        sha256,
      });
      return reply.status(201).send({ file: itrBatchFileDto(stored), duplicate: false });
    } catch (error) {
      await rm(temporaryPath, { force: true });
      throw error;
    }
  });

  app.post<{ Params: { id: string } }>("/v1/itr-batches/:id/finalize", async (request, reply) => {
    const device = authenticateConsented(request, database);
    const batch = database.getItrBatch(request.params.id, device.id);
    if (!batch) throw new AppError(404, "ITR_BATCH_NOT_FOUND", "ITR 업로드 배치를 찾을 수 없습니다");
    if (batch.state === "FINALIZED") {
      const existing = database.getSubmission(batch.submissionId, device.id);
      if (!existing) throw new AppError(409, "ITR_BATCH_INCOMPLETE", "완료된 배치의 제출 정보를 찾지 못했습니다");
      await cleanupItrBatchFiles(database, config.dataDir, batch.id);
      return reply.send(submissionDto(existing));
    }
    const files = database.listItrBatchFiles(batch.id);
    if (files.length === 0) throw new AppError(400, "TXT_REQUIRED", "ITR TXT 파일이 한 개 이상 필요합니다");

    const submissionId = randomUUID();
    const archivePath = path.join(config.dataDir, "itr-batches", batch.id, `${submissionId}.tar.gz`);
    await createRecordArchive(archivePath, files);
    const archive = await stat(archivePath);
    const submission = database.createSubmission({
      id: submissionId,
      deviceId: device.id,
      accountId: batch.accountId,
      originalFileName: `DATA 폴더 (${files.length}개 TXT)`,
      remoteFileName: `${submissionId}.tar.gz`,
      storedPath: archivePath,
      size: archive.size,
      sha256: await sha256File(archivePath),
      deviceType: "ITR_100L",
      fileCount: files.length,
      mode: batch.mode,
    });
    if (!database.finalizeItrBatch(batch.id, device.id, submission.id)) {
      throw new AppError(409, "ITR_BATCH_FINALIZED", "다른 요청에서 이미 ITR 배치를 완료했습니다");
    }
    await cleanupItrBatchFiles(database, config.dataDir, batch.id);
    if (workerEnabled) worker.kick();
    return reply.status(202).send(submissionDto(submission));
  });

  app.delete<{ Params: { id: string } }>("/v1/itr-batches/:id", async (request, reply) => {
    const device = authenticateConsented(request, database);
    if (!database.deleteItrBatch(request.params.id, device.id)) {
      throw new AppError(404, "ITR_BATCH_NOT_FOUND", "취소할 ITR 업로드 배치를 찾을 수 없습니다");
    }
    await rm(path.join(config.dataDir, "itr-batches", request.params.id), {
      recursive: true,
      force: true,
    });
    return reply.status(204).send();
  });

  app.post("/v1/itr-archives", (request, reply) => receiveSubmission(request, reply, ".txt"));
  app.post("/v1/gnc-archives", (request, reply) => receiveSubmission(request, reply, ".d20"));
  app.post("/v1/submissions", (request, reply) => receiveSubmission(request, reply));

  async function receiveSubmission(
    request: FastifyRequest,
    reply: FastifyReply,
    archiveExtension?: ".txt" | ".d20",
  ) {
    const device = authenticateConsented(request, database);
    if (!request.isMultipart()) {
      throw new AppError(415, "MULTIPART_REQUIRED", "multipart/form-data 요청이 필요합니다");
    }

    const id = randomUUID();
    const requiredCode = archiveExtension === ".txt" ? "ITR_ZIP_REQUIRED"
      : archiveExtension === ".d20" ? "GNC_ZIP_REQUIRED" : "DTR_REQUIRED";
    const uploadDir = path.join(config.dataDir, "uploads", id);
    await mkdir(uploadDir, { mode: 0o700 });
    const fields: Record<string, string> = Object.create(null);
    let originalFileName = "";
    let extension = "";
    let storedPath = "";
    let queued = false;

    try {
      for await (const part of request.parts()) {
        if (part.type === "field") {
          fields[part.fieldname] = String(part.value);
          continue;
        }
        if (storedPath || part.fieldname !== "file") {
          part.file.resume();
          throw new AppError(400, "ONE_FILE_REQUIRED", "한 요청에는 파일 한 개만 제출할 수 있습니다");
        }
        originalFileName = part.filename.normalize("NFC");
        extension = path.extname(originalFileName).toLowerCase();
        if (!isSafeUploadName(originalFileName) ||
          (archiveExtension ? extension !== ".zip" : ![".dtr", ".d20"].includes(extension))) {
          part.file.resume();
          throw new AppError(400, requiredCode, archiveExtension
            ? "운행기록을 담은 ZIP 파일이 필요합니다"
            : ".DTR 또는 .d20 원본 파일이 필요합니다");
        }
        if (extension === ".dtr") extension = ".DTR";
        storedPath = path.join(uploadDir, `source${extension}`);
        await pipeline(part.file, createWriteStream(storedPath, { flags: "wx", mode: 0o600 }));
        if (part.file.truncated) {
          throw new AppError(413, "FILE_TOO_LARGE", "파일이 허용 크기를 초과했습니다");
        }
      }

      if (!storedPath) {
        throw new AppError(400, requiredCode, "운행기록 파일이 필요합니다");
      }
      const accountId = requiredText(fields.accountId, "accountId", 1, 100);
      const account = database.getAccountForDevice(accountId, device.id);
      if (!account) {
        throw new AppError(404, "ACCOUNT_NOT_FOUND", "선택한 공단 계정을 찾을 수 없습니다");
      }
      const recordExtension = archiveExtension ?? extension;
      if (recordExtension === ".txt" && account.deviceType !== "ITR_100L") {
        throw new AppError(409, "ITR_ACCOUNT_REQUIRED", "ITR-100L 계정에서만 DATA 폴더를 제출할 수 있습니다");
      }
      if (recordExtension === ".d20" && account.deviceType !== "GNC_2000") {
        throw new AppError(409, "GNC_ACCOUNT_REQUIRED", "GNC-2000 계정에서만 D20 파일을 제출할 수 있습니다");
      }
      if (recordExtension === ".DTR" && account.deviceType !== "ECO_DTG_1000") {
        throw new AppError(409, "DTR_ACCOUNT_REQUIRED", "ECO DTG-1000 계정에서만 DTR 파일을 제출할 수 있습니다");
      }
      const mode = submitMode(fields.mode);
      const idempotencyKey = fields.idempotencyKey;
      if (idempotencyKey !== undefined && !/^[a-zA-Z0-9._:-]{1,128}$/.test(idempotencyKey)) {
        throw new AppError(400, "INVALID_IDEMPOTENCY_KEY", "중복 접수 방지 키가 올바르지 않습니다");
      }
      let fileCount = 1;
      if (archiveExtension) {
        const archivePath = path.join(uploadDir, "source.tar.gz");
        fileCount = await convertRecordZip(
          storedPath, archivePath, archiveExtension, MAX_BATCH_FILES, config.uploadMaxBytes,
        );
        storedPath = archivePath;
        extension = ".tar.gz";
        originalFileName = archiveExtension === ".d20"
          ? `GNC-2000 (${fileCount}개 D20)`
          : `DATA 폴더 (${fileCount}개 TXT)`;
      }
      const file = await stat(storedPath);
      if (!file.size) throw new AppError(400, "EMPTY_FILE", "빈 파일은 제출할 수 없습니다");
      if (file.size > config.uploadMaxBytes) {
        throw new AppError(413, "FILE_TOO_LARGE", "파일이 허용 크기를 초과했습니다");
      }
      const sha256 = await sha256File(storedPath);
      // USB scanning and ZIP verification can outlast a change of account. Check again before enqueueing.
      const expectedVersion = fields.accountUpdatedAt ?? account.updatedAt;
      if (database.getAccountForDevice(accountId, device.id)?.updatedAt !== expectedVersion) {
        throw new AppError(409, "ACCOUNT_CHANGED", "공단 계정이 변경됐어요. 앱을 다시 열고 USB를 다시 연결해주세요.");
      }
      const submission = database.createSubmission({
        id,
        deviceId: device.id,
        accountId,
        originalFileName,
        remoteFileName: `${id}${extension}`,
        storedPath,
        size: file.size,
        sha256,
        deviceType: account.deviceType,
        fileCount,
        idempotencyKey,
        mode,
      });
      if (submission.id !== id) {
        if (submission.sha256 !== sha256) {
          throw new AppError(409, "IDEMPOTENCY_KEY_CONFLICT", "이미 다른 운행기록에 사용된 접수 키입니다");
        }
        return submissionDto(submission);
      }
      queued = true;
      if (workerEnabled) worker.kick();
      return reply.status(202).send(submissionDto(submission));
    } finally {
      if (!queued) await rm(uploadDir, { recursive: true, force: true });
    }
  }

  app.get<{ Params: { id: string } }>("/v1/submissions/:id", async (request) => {
    const device = authenticateConsented(request, database);
    const submission = database.getSubmission(request.params.id, device.id);
    if (!submission) throw new AppError(404, "SUBMISSION_NOT_FOUND", "제출 건을 찾을 수 없습니다");
    return submissionDto(submission);
  });

  app.get<{ Querystring: { limit?: string } }>("/v1/submissions", async (request) => {
    const device = authenticateConsented(request, database);
    const requested = Number.parseInt(request.query.limit ?? "50", 10);
    const limit = Number.isSafeInteger(requested) ? Math.min(100, Math.max(1, requested)) : 50;
    return { items: database.listSubmissions(device.id, limit).map(submissionDto) };
  });

  app.addHook("onClose", async () => {
    clearInterval(privacyHousekeepingTimer);
    await worker.stop();
    agent.close();
    database.close();
  });

  if (workerEnabled) worker.start();
  return app;
}

function authenticate(request: FastifyRequest, database: AppDatabase): DeviceRecord {
  const authorization = header(request, "authorization");
  const match = authorization?.match(/^Bearer\s+(.+)$/i);
  if (!match) throw new AppError(401, "AUTH_REQUIRED", "기기 인증 토큰이 필요합니다");
  const tokenHash = hashToken(match[1]);
  const device = database.findDeviceByTokenHash(tokenHash);
  if (!device && database.isDeviceRegistrationDisabled(tokenHash)) {
    throw new AppError(403, "DEVICE_DISABLED", "사용이 중지된 차량입니다");
  }
  if (!device) throw new AppError(401, "INVALID_TOKEN", "기기 인증 토큰이 올바르지 않습니다");
  return device;
}

function authenticateConsented(
  request: FastifyRequest,
  database: AppDatabase,
): DeviceRecord {
  const device = authenticate(request, database);
  const status = consentStatus(database, device.id);
  if (!status.current) {
    throw new AppError(
      428,
      "PRIVACY_CONSENT_REQUIRED",
      "최신 개인정보처리방침을 확인하고 개인위치정보 처리에 동의해주세요",
    );
  }
  return device;
}

function requireConsentPayload(body: Record<string, unknown>): void {
  if (
    body.privacyAccepted !== true
    || body.locationAccepted !== true
    || body.privacyVersion !== PRIVACY_VERSION
    || body.locationTermsVersion !== LOCATION_TERMS_VERSION
  ) {
    throw new AppError(
      400,
      "PRIVACY_CONSENT_REQUIRED",
      "최신 개인정보처리방침 확인과 개인위치정보 처리 동의가 필요합니다",
    );
  }
}

function recordCurrentConsents(
  database: AppDatabase,
  deviceId: string,
  request: FastifyRequest,
  auditKey: Buffer,
): void {
  const ipHash = keyedAuditHash(auditKey, request.ip);
  const userAgentHash = keyedAuditHash(auditKey, header(request, "user-agent") ?? "unknown");
  for (const [documentType, version] of [
    ["PRIVACY", PRIVACY_VERSION],
    ["LOCATION", LOCATION_TERMS_VERSION],
  ] as const) {
    database.recordConsent({
      id: randomUUID(),
      deviceId,
      documentType,
      version,
      ipHash,
      userAgentHash,
    });
  }
}

function keyedAuditHash(key: Buffer, value: string): string {
  return createHmac("sha256", key).update(value, "utf8").digest("hex");
}

function missingReleasePrivacyRequirements(config: ServerConfig): string[] {
  const missing = missingLegalProfile(config.legal);
  if (config.agentInsecure) missing.push("agentMtls");
  return missing;
}

function consentStatus(database: AppDatabase, deviceId: string): {
  current: boolean;
  privacyVersion: string;
  locationTermsVersion: string;
  privacyAcceptedAt: string;
  locationAcceptedAt: string;
} {
  const consents = database.listConsents(deviceId);
  const privacy = consents.find(
    (item) => item.documentType === "PRIVACY" && item.version === PRIVACY_VERSION,
  );
  const location = consents.find(
    (item) => item.documentType === "LOCATION" && item.version === LOCATION_TERMS_VERSION,
  );
  return {
    current: Boolean(privacy && location),
    privacyVersion: PRIVACY_VERSION,
    locationTermsVersion: LOCATION_TERMS_VERSION,
    privacyAcceptedAt: privacy?.agreedAt ?? "",
    locationAcceptedAt: location?.agreedAt ?? "",
  };
}

async function cleanupItrBatchFiles(
  database: AppDatabase,
  dataDir: string,
  batchId: string,
): Promise<void> {
  await removeManagedPath(path.join(dataDir, "itr-batches", batchId, "files"), dataDir);
  database.clearItrBatchFiles(batchId);
}

async function purgeStoredInputs(
  database: AppDatabase,
  dataDir: string,
  maxRetryDays: number,
  app: FastifyInstance,
): Promise<void> {
  const cutoff = Date.now() - maxRetryDays * 24 * 60 * 60 * 1_000;
  for (const submission of database.listSubmissionInputsForPurge(maxRetryDays)) {
    try {
      await removeManagedPath(submission.storedPath, dataDir);
      const expired = !["READY_TO_TRANSMIT", "SUCCESS", "FAILED", "STALLED"].includes(
        submission.state,
      ) && Date.parse(submission.createdAt) < cutoff;
      database.markSubmissionInputDeleted(submission.id, expired);
    } catch (error) {
      app.log.error({ submissionId: submission.id, error }, "보유기간 경과 원본 삭제 실패");
    }
  }
}

async function runPrivacyHousekeeping(
  database: AppDatabase,
  dataDir: string,
  app: FastifyInstance,
): Promise<void> {
  try {
    await purgeStoredInputs(database, dataDir, 7, app);
    database.purgeExpiredResultLinks();
    database.purgeExpiredSubmissionHistory(90);
    database.purgeExpiredInquiries(90);
  } catch (error) {
    app.log.error({ error }, "개인정보 보유기간 정리 작업 실패");
  }
}

async function removeManagedPath(target: string, dataDir: string): Promise<void> {
  const root = path.resolve(dataDir);
  const resolved = path.resolve(target);
  const relative = path.relative(root, resolved);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("관리 데이터 디렉터리 밖의 파일은 삭제할 수 없습니다");
  }
  await rm(resolved, { recursive: true, force: true });
}

function authenticateAdmin(request: FastifyRequest, bootstrapKey: string): void {
  const suppliedKey = header(request, "x-bootstrap-key");
  if (!suppliedKey || !secureEqual(suppliedKey, bootstrapKey)) {
    throw new AppError(401, "ADMIN_AUTH_REQUIRED", "관리자 인증 키가 올바르지 않습니다");
  }
}

function accountDto(account: AccountRecord): Record<string, unknown> {
  return {
    id: account.id,
    alias: account.alias,
    etasUser: mask(account.etasUser),
    deviceType: account.deviceType,
    createdAt: account.createdAt,
    updatedAt: account.updatedAt,
  };
}

function registrationKeyDto(record: RegistrationKeyRecord): Record<string, unknown> {
  return {
    id: record.id,
    vehicleNumber: record.vehicleNumber,
    deviceId: record.deviceId || null,
    active: record.active,
    claimed: Boolean(record.claimedAt),
    claimedAt: record.claimedAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function submissionDto(submission: SubmissionRecord): Record<string, unknown> {
  return {
    id: submission.id,
    accountId: submission.accountId,
    accountAlias: submission.accountAlias,
    originalFileName: submission.originalFileName,
    size: submission.size,
    sha256: submission.sha256,
    deviceType: submission.deviceType,
    fileCount: submission.fileCount,
    mode: submission.mode,
    state: submission.state,
    attempts: submission.attempts,
    errorCode: submission.errorCode,
    errorMessage: submission.errorMessage,
    outputs: submission.outputs,
    validation: submission.validation,
    transmission: transmissionDto(submission.transmission),
    createdAt: submission.createdAt,
    updatedAt: submission.updatedAt,
  };
}

function itrBatchFileDto(file: {
  id: string;
  relativePath: string;
  fileName: string;
  size: number;
  sha256: string;
}): Record<string, unknown> {
  return {
    id: file.id,
    relativePath: file.relativePath,
    fileName: file.fileName,
    size: file.size,
    sha256: file.sha256,
  };
}

function normalizeItrRelativePath(value: string): string {
  const normalized = value.normalize("NFC").replaceAll("\\", "/").replace(/^\/+/, "");
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length === 0 || parts.some((part) => part === "." || part === "..")) {
    throw new AppError(400, "INVALID_ITR_PATH", "ITR 파일 상대경로가 올바르지 않습니다");
  }
  const fileName = parts.at(-1)!;
  if (!fileName.toLocaleLowerCase("ko-KR").endsWith(".txt")) {
    throw new AppError(400, "TXT_REQUIRED", ".TXT 파일만 제출할 수 있습니다");
  }
  if (Buffer.byteLength(fileName, "utf8") > 240) {
    throw new AppError(400, "ITR_FILE_NAME_TOO_LONG", "TXT 파일명이 너무 깁니다");
  }
  return parts.join("/");
}

function transmissionDto(transmission: Record<string, unknown>): Record<string, unknown> {
  const { result_url: resultUrl, ...rest } = transmission;
  return {
    ...rest,
    resultUrl: typeof resultUrl === "string" ? resultUrl : "",
  };
}

function accountDeviceType(value: unknown): DeviceType {
  if (value === "ECO_DTG_1000" || value === "ITR_100L" || value === "GNC_2000") return value;
  throw new AppError(400, "INVALID_DEVICE_TYPE", "지원하지 않는 운행기록장치 유형입니다");
}

function submitMode(value: unknown): SubmitMode {
  if (value === "VALIDATE_ONLY" || value === "TRANSMIT") return value;
  throw new AppError(
    400,
    "MODE_REQUIRED",
    "mode는 VALIDATE_ONLY 또는 TRANSMIT 중 하나여야 합니다",
  );
}

function objectBody(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new AppError(400, "INVALID_BODY", "JSON 객체 본문이 필요합니다");
  }
  return value as Record<string, unknown>;
}

function adminDatabaseValues(value: unknown): Record<string, AdminDatabaseValue> {
  const source = objectBody(value);
  const values: Record<string, AdminDatabaseValue> = {};
  for (const [name, item] of Object.entries(source)) {
    if (item === null || typeof item === "string" || typeof item === "number") {
      values[name] = item;
      continue;
    }
    if (typeof item === "boolean") {
      values[name] = item ? 1 : 0;
      continue;
    }
    throw new AppError(400, "ADMIN_DB_VALUE_INVALID", `${name} 값은 문자열, 숫자, boolean 또는 null이어야 합니다`);
  }
  return values;
}

function boundedInteger(
  value: string | undefined,
  fallback: number,
  minimum: number,
  maximum: number,
  name: string,
): number {
  const parsed = value === undefined ? fallback : Number.parseInt(value, 10);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new AppError(400, "INVALID_QUERY", `${name} 값은 ${minimum}~${maximum} 범위의 정수여야 합니다`);
  }
  return parsed;
}

function adminDatabaseOperation<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    throw new AppError(400, "ADMIN_DB_OPERATION_FAILED", safeMessage(error));
  }
}

function requiredText(value: unknown, name: string, min: number, max: number): string {
  if (typeof value !== "string") throw new AppError(400, "INVALID_FIELD", `${name} 값이 필요합니다`);
  const normalized = value.trim();
  if (normalized.length < min || normalized.length > max) {
    throw new AppError(400, "INVALID_FIELD", `${name} 길이가 올바르지 않습니다`);
  }
  return normalized;
}

function vehicleNumberField(value: unknown): string {
  const vehicleNumber = requiredText(value, "vehicleNumber", 4, 4);
  if (!/^\d{4}$/.test(vehicleNumber)) {
    throw new AppError(400, "INVALID_VEHICLE_NUMBER", "차량번호는 뒤 4자리 숫자여야 합니다");
  }
  return vehicleNumber;
}

function phoneNumberField(value: unknown): string {
  const input = requiredText(value, "contact", 9, 20);
  if (!/^[0-9()\-\s]+$/.test(input)) {
    throw new AppError(400, "INVALID_PHONE_NUMBER", "올바른 전화번호를 입력해주세요");
  }
  const phone = input.replace(/[^0-9]/g, "");
  if (!/^0\d{8,10}$/.test(phone)) {
    throw new AppError(400, "INVALID_PHONE_NUMBER", "올바른 전화번호를 입력해주세요");
  }
  return phone;
}

function createRegistrationKeyValue(): string {
  return `ETAS-${randomBytes(18).toString("base64url")}`;
}

function adminHtmlHeaders(reply: FastifyReply): void {
  adminNoStore(reply);
  reply
    .header("content-security-policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")
    .header("referrer-policy", "no-referrer")
    .header("x-content-type-options", "nosniff")
    .header("x-frame-options", "DENY")
    .header("permissions-policy", "camera=(), microphone=(), geolocation=()")
    .type("text/html; charset=utf-8");
}

function publicHtmlReply(reply: FastifyReply, body: string, noIndex = false): FastifyReply {
  reply
    .header("cache-control", "public, max-age=300")
    .header("strict-transport-security", "max-age=31536000")
    .header("content-security-policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'; base-uri 'self'")
    .header("referrer-policy", "strict-origin-when-cross-origin")
    .header("x-content-type-options", "nosniff")
    .header("x-frame-options", "DENY")
    .header("permissions-policy", "camera=(), microphone=(), geolocation=()")
    .type("text/html; charset=utf-8");
  if (noIndex) reply.header("x-robots-tag", "noindex, nofollow");
  return reply.send(body);
}

function publicAssetReply(reply: FastifyReply, contentType: string, body: string): FastifyReply {
  return reply
    .header("cache-control", "public, max-age=3600")
    .header("strict-transport-security", "max-age=31536000")
    .header("x-content-type-options", "nosniff")
    .type(contentType)
    .send(body);
}

function adminAssetReply(reply: FastifyReply, contentType: string, body: string): FastifyReply {
  return reply
    .header("cache-control", "no-cache")
    .header("strict-transport-security", "max-age=31536000")
    .header("x-content-type-options", "nosniff")
    .type(contentType)
    .send(body);
}

function adminNoStore(reply: FastifyReply): void {
  reply
    .header("cache-control", "no-store")
    .header("referrer-policy", "no-referrer")
    .header("strict-transport-security", "max-age=31536000");
}

function adminSessionCookie(
  token: string,
  expiresAt: number,
  now: number,
  secure: boolean,
): string {
  const maxAge = Math.max(1, Math.floor((expiresAt - now) / 1_000));
  return `etas_admin=${token}; Path=/admin; HttpOnly${secure ? "; Secure" : ""}; SameSite=Strict; Max-Age=${maxAge}`;
}

function clearAdminSessionCookie(secure: boolean): string {
  return `etas_admin=; Path=/admin; HttpOnly${secure ? "; Secure" : ""}; SameSite=Strict; Max-Age=0`;
}

function cookie(request: FastifyRequest, name: string): string | undefined {
  const source = header(request, "cookie");
  if (!source) return undefined;
  for (const part of source.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    return part.slice(separator + 1).trim();
  }
  return undefined;
}

function header(request: FastifyRequest, name: string): string | undefined {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

function mask(value: string): string {
  if (value.length <= 2) return "*".repeat(value.length);
  return `${value[0]}${"*".repeat(Math.min(6, value.length - 2))}${value.at(-1)}`;
}

async function sha256File(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest("hex").toUpperCase();
}

function safeMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 500);
}

function isHttpError(error: unknown): error is { statusCode: number } {
  return (
    typeof error === "object" &&
    error !== null &&
    "statusCode" in error &&
    typeof error.statusCode === "number"
  );
}
