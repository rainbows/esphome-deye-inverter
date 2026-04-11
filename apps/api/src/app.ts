import Fastify from "fastify";
import cors from "@fastify/cors";

import {
  assignOtaReleaseSchema,
  createCommandSchema,
  createFirmwareReleaseSchema,
  historyAnchorDateSchema,
  historyWindowSchema,
  otaStatusReportSchema,
  telemetryIngestSchema
} from "../../../packages/contracts/src/index";
import { type DatabaseOptions } from "./data/database";
import { createAppStore } from "./data/store";

type CreateAppOptions = {
  database?: DatabaseOptions;
};

export async function createApp(options: CreateAppOptions = {}) {
  const app = Fastify({ logger: false });
  const store = await createAppStore(options.database);

  app.register(cors, { origin: true });

  app.addHook("onClose", async () => {
    await store.close();
  });

  app.get("/health", async () => ({
    status: "ok",
    service: "deye-platform-api"
  }));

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
