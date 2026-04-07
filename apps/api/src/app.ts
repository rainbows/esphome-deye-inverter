import Fastify from "fastify";
import cors from "@fastify/cors";

import { createCommandSchema, historyAnchorDateSchema, historyWindowSchema } from "../../../packages/contracts/src/index";
import { createAppStore } from "./data/store";

export function createApp() {
  const app = Fastify({ logger: false });
  const store = createAppStore();

  app.register(cors, { origin: true });

  app.get("/health", async () => ({
    status: "ok",
    service: "deye-platform-api"
  }));

  app.get("/v1/sites/:siteId/dashboard", async (request, reply) => {
    const { siteId } = request.params as { siteId: string };
    const dashboard = store.listSiteDashboard(siteId);

    if (!dashboard) {
      return reply.code(404).send({ message: "Site not found" });
    }

    return dashboard;
  });

  app.get("/v1/sites/:siteId/devices", async (request, reply) => {
    const { siteId } = request.params as { siteId: string };
    const devices = store.listSiteDevices(siteId);

    if (!devices) {
      return reply.code(404).send({ message: "Site not found" });
    }

    return { siteId, devices };
  });

  app.get("/v1/devices/:deviceId/state", async (request, reply) => {
    const { deviceId } = request.params as { deviceId: string };
    const deviceState = store.getDeviceState(deviceId);

    if (!deviceState) {
      return reply.code(404).send({ message: "Device not found" });
    }

    return deviceState;
  });

  app.get("/v1/devices/:deviceId/metrics/:metricKey/series", async (request, reply) => {
    const { deviceId, metricKey } = request.params as { deviceId: string; metricKey: string };
    const series = store.getMetricSeries(deviceId, metricKey);

    if (!series) {
      return reply.code(404).send({ message: "Metric series not found" });
    }

    return series;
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

    const result = store.getHistoricalSeries(deviceId, keys, parsedWindow.data, parsedDate.data);

    if (!result) {
      return reply.code(404).send({ message: "Device not found" });
    }

    return result;
  });

  app.get("/v1/devices/:deviceId/commands", async (request, reply) => {
    const { deviceId } = request.params as { deviceId: string };
    const commands = store.listCommands(deviceId);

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
      const command = store.createCommand(deviceId, parsed.data);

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

  return app;
}
