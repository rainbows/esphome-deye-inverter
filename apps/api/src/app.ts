import Fastify from "fastify";
import cors from "@fastify/cors";

import {
  assignOtaReleaseSchema,
  createDeviceClaimSchema,
  createSiteSchema,
  createCommandSchema,
  createFirmwareReleaseSchema,
  createTenantSchema,
  emailLoginSchema,
  emailRegisterSchema,
  googleLoginSchema,
  historyAnchorDateSchema,
  historyWindowSchema,
  otaStatusReportSchema,
  provisionClaimSchema,
  telemetryIngestSchema
} from "../../../packages/contracts/src/index";
import { type DatabaseOptions } from "./data/database";
import { createAppStore } from "./data/store";

type CreateAppOptions = {
  database?: DatabaseOptions;
};

const AUTH_COOKIE_NAME = "deye_session";

function parseCookies(cookieHeader?: string) {
  const cookies = new Map<string, string>();
  if (!cookieHeader) {
    return cookies;
  }

  for (const pair of cookieHeader.split(";")) {
    const [rawName, ...rest] = pair.trim().split("=");
    if (!rawName || rest.length === 0) {
      continue;
    }

    cookies.set(rawName, decodeURIComponent(rest.join("=")));
  }

  return cookies;
}

function setAuthCookie(reply: { header: (name: string, value: string) => unknown }, sessionId: string) {
  reply.header("Set-Cookie", `${AUTH_COOKIE_NAME}=${encodeURIComponent(sessionId)}; Path=/; HttpOnly; SameSite=Lax`);
}

function clearAuthCookie(reply: { header: (name: string, value: string) => unknown }) {
  reply.header("Set-Cookie", `${AUTH_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`);
}

async function verifyGoogleCredential(credential: string) {
  const response = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`);
  if (!response.ok) {
    throw new Error("Google token verification failed");
  }

  const payload = (await response.json()) as {
    sub?: string;
    email?: string;
    email_verified?: string;
    name?: string;
    aud?: string;
  };

  if (!payload.sub || !payload.email || payload.email_verified !== "true") {
    throw new Error("Google account is missing a verified email");
  }

  const expectedAudience = process.env.GOOGLE_CLIENT_ID;
  if (expectedAudience && payload.aud !== expectedAudience) {
    throw new Error("Google token audience mismatch");
  }

  return {
    subject: payload.sub,
    email: payload.email,
    displayName: payload.name ?? payload.email.split("@")[0] ?? "Google User"
  };
}

export async function createApp(options: CreateAppOptions = {}) {
  const app = Fastify({ logger: false });
  const store = await createAppStore(options.database);

  app.register(cors, { origin: true, credentials: true });

  app.addHook("onClose", async () => {
    await store.close();
  });

  app.get("/health", async () => ({
    status: "ok",
    service: "deye-platform-api"
  }));

  app.get("/v1/auth/session", async (request, reply) => {
    const sessionId = parseCookies(request.headers.cookie).get(AUTH_COOKIE_NAME);
    if (!sessionId) {
      return reply.code(401).send({ message: "Not authenticated" });
    }

    const session = await store.getSession(sessionId);
    if (!session) {
      clearAuthCookie(reply);
      return reply.code(401).send({ message: "Session expired" });
    }

    return session;
  });

  app.post("/v1/auth/register", async (request, reply) => {
    const parsed = emailRegisterSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ message: "Invalid registration payload", issues: parsed.error.issues });
    }

    try {
      const sessionBundle = await store.registerWithEmail(parsed.data);
      const session = await store.createSession(sessionBundle.user.userId);
      setAuthCookie(reply, session.sessionId);
      return reply.code(201).send(sessionBundle);
    } catch (error) {
      return reply.code(422).send({ message: error instanceof Error ? error.message : "Registration failed" });
    }
  });

  app.post("/v1/auth/login", async (request, reply) => {
    const parsed = emailLoginSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ message: "Invalid login payload", issues: parsed.error.issues });
    }

    try {
      const sessionBundle = await store.loginWithEmail(parsed.data);
      const session = await store.createSession(sessionBundle.user.userId);
      setAuthCookie(reply, session.sessionId);
      return sessionBundle;
    } catch (error) {
      return reply.code(401).send({ message: error instanceof Error ? error.message : "Login failed" });
    }
  });

  app.post("/v1/auth/google", async (request, reply) => {
    const parsed = googleLoginSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ message: "Invalid Google login payload", issues: parsed.error.issues });
    }

    try {
      const profile = await verifyGoogleCredential(parsed.data.credential);
      const sessionBundle = await store.loginWithGoogleProfile(profile);
      const session = await store.createSession(sessionBundle.user.userId);
      setAuthCookie(reply, session.sessionId);
      return sessionBundle;
    } catch (error) {
      return reply.code(401).send({ message: error instanceof Error ? error.message : "Google login failed" });
    }
  });

  app.post("/v1/auth/logout", async (request, reply) => {
    const sessionId = parseCookies(request.headers.cookie).get(AUTH_COOKIE_NAME);
    if (sessionId) {
      await store.deleteSession(sessionId);
    }

    clearAuthCookie(reply);
    return { ok: true };
  });

  async function requireSession(request: { headers: { cookie?: string } }, reply: { code: (status: number) => { send: (body: unknown) => unknown } }) {
    const sessionId = parseCookies(request.headers.cookie).get(AUTH_COOKIE_NAME);
    if (!sessionId) {
      reply.code(401).send({ message: "Authentication required" });
      return null;
    }

    const session = await store.getSession(sessionId);
    if (!session) {
      reply.code(401).send({ message: "Session expired" });
      return null;
    }

    return session;
  }

  app.post("/v1/admin/tenants", async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) {
      return;
    }

    const parsed = createTenantSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ message: "Invalid tenant payload", issues: parsed.error.issues });
    }

    const tenant = await store.createTenant(session.user.userId, parsed.data);
    return reply.code(201).send(tenant);
  });

  app.post("/v1/admin/sites", async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) {
      return;
    }

    const parsed = createSiteSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ message: "Invalid site payload", issues: parsed.error.issues });
    }

    try {
      const site = await store.createSite(session.user.userId, parsed.data);
      return reply.code(201).send(site);
    } catch (error) {
      return reply.code(422).send({ message: error instanceof Error ? error.message : "Site creation failed" });
    }
  });

  app.get("/v1/admin/device-claims", async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) {
      return;
    }

    const { siteId } = request.query as { siteId?: string };
    if (!siteId) {
      return reply.code(400).send({ message: "siteId is required" });
    }

    try {
      return await store.listDeviceClaims(session.user.userId, siteId);
    } catch (error) {
      return reply.code(422).send({ message: error instanceof Error ? error.message : "Unable to list device claims" });
    }
  });

  app.post("/v1/admin/device-claims", async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) {
      return;
    }

    const parsed = createDeviceClaimSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ message: "Invalid device claim payload", issues: parsed.error.issues });
    }

    try {
      const claim = await store.createDeviceClaim(session.user.userId, parsed.data);
      return reply.code(201).send(claim);
    } catch (error) {
      return reply.code(422).send({ message: error instanceof Error ? error.message : "Unable to create device claim" });
    }
  });

  app.post("/v1/admin/device-claims/:claimId/cancel", async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) {
      return;
    }

    const { claimId } = request.params as { claimId: string };
    if (!claimId) {
      return reply.code(400).send({ message: "claimId is required" });
    }

    try {
      const claim = await store.cancelDeviceClaim(session.user.userId, claimId);
      return reply.send(claim);
    } catch (error) {
      return reply.code(422).send({ message: error instanceof Error ? error.message : "Unable to cancel device claim" });
    }
  });

  app.post("/v1/provision/claim", async (request, reply) => {
    const parsed = provisionClaimSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ message: "Invalid provision claim payload", issues: parsed.error.issues });
    }

    try {
      const claim = await store.provisionClaim(parsed.data);
      if (!claim) {
        return reply.code(404).send({ message: "Claim code is invalid or already used" });
      }

      return reply.code(201).send(claim);
    } catch (error) {
      return reply.code(422).send({ message: error instanceof Error ? error.message : "Provision claim failed" });
    }
  });

  app.get("/v1/sites/:siteId/dashboard", async (request, reply) => {
    const { siteId } = request.params as { siteId: string };
    const dashboard = await store.listSiteDashboard(siteId);

    if (!dashboard) {
      return reply.code(404).send({ message: "Site not found" });
    }

    return dashboard;
  });

  app.get("/v1/sites/:siteId/devices", async (request, reply) => {
    const { siteId } = request.params as { siteId: string };
    const devices = await store.listSiteDevices(siteId);

    if (!devices) {
      return reply.code(404).send({ message: "Site not found" });
    }

    return { siteId, devices };
  });

  app.get("/v1/devices/:deviceId/state", async (request, reply) => {
    const { deviceId } = request.params as { deviceId: string };
    const deviceState = await store.getDeviceState(deviceId);

    if (!deviceState) {
      return reply.code(404).send({ message: "Device not found" });
    }

    return deviceState;
  });

  app.get("/v1/devices/:deviceId/metrics/:metricKey/series", async (request, reply) => {
    const { deviceId, metricKey } = request.params as { deviceId: string; metricKey: string };
    const series = await store.getMetricSeries(deviceId, metricKey);

    if (!series) {
      return reply.code(404).send({ message: "Metric series not found" });
    }

    return series;
  });

  app.post("/v1/devices/:deviceId/telemetry", async (request, reply) => {
    const { deviceId } = request.params as { deviceId: string };
    const parsed = telemetryIngestSchema.safeParse(request.body);

    if (!parsed.success) {
      return reply.code(400).send({
        message: "Invalid telemetry payload",
        issues: parsed.error.issues
      });
    }

    const result = await store.ingestTelemetry(deviceId, parsed.data);

    if (!result) {
      return reply.code(404).send({ message: "Device not found" });
    }

    return reply.code(202).send(result);
  });

  app.get("/v1/devices/:deviceId/metrics/history", async (request, reply) => {
    const { deviceId } = request.params as { deviceId: string };
    const query = request.query as { keys?: string; window?: string; date?: string };
    const parsedWindow = historyWindowSchema.safeParse(query.window ?? "1h");
    const parsedDate = historyAnchorDateSchema.safeParse(query.date ?? new Date().toISOString().slice(0, 10));

    if (!parsedWindow.success) {
      return reply.code(400).send({ message: "Invalid history window" });
    }

    if (!parsedDate.success) {
      return reply.code(400).send({ message: "Invalid history date" });
    }

    const keys = query.keys
      ? query.keys
          .split(",")
          .map((key) => key.trim())
          .filter(Boolean)
      : null;

    const result = await store.getHistoricalSeries(deviceId, keys, parsedWindow.data, parsedDate.data);

    if (!result) {
      return reply.code(404).send({ message: "Device not found" });
    }

    return result;
  });

  app.get("/v1/devices/:deviceId/commands", async (request, reply) => {
    const { deviceId } = request.params as { deviceId: string };
    const commands = await store.listCommands(deviceId);

    if (!commands) {
      return reply.code(404).send({ message: "Device not found" });
    }

    return commands;
  });

  app.post("/v1/devices/:deviceId/commands", async (request, reply) => {
    const { deviceId } = request.params as { deviceId: string };
    const parsed = createCommandSchema.safeParse(request.body);

    if (!parsed.success) {
      return reply.code(400).send({
        message: "Invalid command payload",
        issues: parsed.error.issues
      });
    }

    try {
      const command = await store.createCommand(deviceId, parsed.data);

      if (!command) {
        return reply.code(404).send({ message: "Device not found" });
      }

      return reply.code(201).send(command);
    } catch (error) {
      return reply.code(422).send({
        message: error instanceof Error ? error.message : "Command rejected"
      });
    }
  });

  app.get("/v1/ota/releases", async (request) => {
    const query = request.query as { profileKey?: string; channel?: string };
    return store.listFirmwareReleases(query.profileKey ?? null, query.channel ?? null);
  });

  app.post("/v1/ota/releases", async (request, reply) => {
    const parsed = createFirmwareReleaseSchema.safeParse(request.body);

    if (!parsed.success) {
      return reply.code(400).send({
        message: "Invalid firmware release payload",
        issues: parsed.error.issues
      });
    }

    const release = await store.createFirmwareRelease(parsed.data);
    return reply.code(201).send(release);
  });

  app.get("/v1/devices/:deviceId/ota", async (request, reply) => {
    const { deviceId } = request.params as { deviceId: string };
    const summary = await store.getDeviceOtaSummary(deviceId);

    if (!summary) {
      return reply.code(404).send({ message: "Device not found" });
    }

    return summary;
  });

  app.post("/v1/devices/:deviceId/ota/deployments", async (request, reply) => {
    const { deviceId } = request.params as { deviceId: string };
    const parsed = assignOtaReleaseSchema.safeParse(request.body);

    if (!parsed.success) {
      return reply.code(400).send({
        message: "Invalid OTA deployment payload",
        issues: parsed.error.issues
      });
    }

    try {
      const deployment = await store.assignOtaRelease(deviceId, parsed.data);
      if (!deployment) {
        return reply.code(404).send({ message: "Device not found" });
      }

      return reply.code(201).send(deployment);
    } catch (error) {
      return reply.code(422).send({
        message: error instanceof Error ? error.message : "Deployment rejected"
      });
    }
  });

  app.get("/v1/devices/:deviceId/ota/assignment", async (request, reply) => {
    const { deviceId } = request.params as { deviceId: string };
    const assignment = await store.getLatestOtaAssignment(deviceId);

    if (assignment === null) {
      const summary = await store.getDeviceOtaSummary(deviceId);
      if (!summary) {
        return reply.code(404).send({ message: "Device not found" });
      }

      return reply.code(204).send();
    }

    return assignment;
  });

  app.post("/v1/devices/:deviceId/ota/report", async (request, reply) => {
    const { deviceId } = request.params as { deviceId: string };
    const parsed = otaStatusReportSchema.safeParse(request.body);

    if (!parsed.success) {
      return reply.code(400).send({
        message: "Invalid OTA status payload",
        issues: parsed.error.issues
      });
    }

    const deployment = await store.reportOtaStatus(deviceId, parsed.data);
    if (!deployment) {
      return reply.code(404).send({ message: "Device not found" });
    }

    return deployment;
  });

  return app;
}
