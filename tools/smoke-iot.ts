import mqtt from "mqtt";

import { getPlatformConfig } from "../packages/config/src/index";

type StateMetric = {
  key: string;
  value: boolean | number | string;
};

const config = getPlatformConfig();
const tenantId = process.env.SMOKE_TENANT_ID ?? config.firmware.scope.tenantId;
const siteId = process.env.SMOKE_SITE_ID ?? config.firmware.scope.siteId;
const deviceId = process.env.SMOKE_DEVICE_ID ?? config.firmware.scope.deviceId;
const apiBaseUrl = process.env.SMOKE_API_BASE_URL ?? "http://127.0.0.1:4010";
const mqttUrl = process.env.SMOKE_MQTT_URL ?? "mqtt://127.0.0.1:1883";
const topic = `pv/v1/${tenantId}/${siteId}/${deviceId}/telemetry/raw`;

const sample = {
  message_id: `smoke-${Date.now()}`,
  sent_at: new Date().toISOString(),
  sample_window_ms: 5000,
  seq: Math.floor(Date.now() % 1_000_000_000),
  profile_key: config.firmware.scope.profileKey,
  firmware_version: "smoke-test",
  metrics: {
    "grid.power_w": -777,
    "battery.soc_pct": 81,
    "pv.total.power_w": 2450
  }
};

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCondition<T>(label: string, fn: () => Promise<T | null>, timeoutMs = 20_000, stepMs = 1000) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const result = await fn();
    if (result) {
      return result;
    }

    await sleep(stepMs);
  }

  throw new Error(`Timed out waiting for ${label}`);
}

async function fetchJson<T>(path: string): Promise<T> {
  const response = await fetch(`${apiBaseUrl}${path}`);
  if (!response.ok) {
    throw new Error(`Request failed for ${path}: ${response.status}`);
  }

  return (await response.json()) as T;
}

async function publishSample() {
  const client = mqtt.connect(mqttUrl, {
    clientId: `smoke-${Math.random().toString(36).slice(2, 10)}`
  });

  await new Promise<void>((resolve, reject) => {
    client.once("connect", () => {
      client.publish(topic, JSON.stringify(sample), { qos: 1 }, (error) => {
        if (error) {
          reject(error);
          return;
        }

        resolve();
      });
    });

    client.once("error", (error) => reject(error));
  });

  await new Promise<void>((resolve) => client.end(false, {}, () => resolve()));
}

async function waitForState() {
  return waitForCondition("ingested device state", async () => {
    const payload = await fetchJson<{ metrics: StateMetric[] }>(`/v1/devices/${deviceId}/state`);
    const gridMetric = payload.metrics.find((metric) => metric.key === "grid.power_w");
    const socMetric = payload.metrics.find((metric) => metric.key === "battery.soc_pct");

    if (gridMetric?.value === -777 && socMetric?.value === 81) {
      return payload;
    }

    return null;
  });
}

async function waitForHistory() {
  const anchorDate = new Date().toISOString().slice(0, 10);

  return waitForCondition("historical rollup visibility", async () => {
    const payload = await fetchJson<{
      series: Array<{
        metricKey: string;
        points: Array<{ value: number }>;
      }>;
    }>(
      `/v1/devices/${deviceId}/metrics/history?keys=grid.power_w,battery.soc_pct&window=24h&date=${anchorDate}`
    );

    const gridSeries = payload.series.find((series) => series.metricKey === "grid.power_w");
    const socSeries = payload.series.find((series) => series.metricKey === "battery.soc_pct");
    const latestGrid = gridSeries?.points.at(-1)?.value;
    const latestSoc = socSeries?.points.at(-1)?.value;

    if (latestGrid === -777 && latestSoc === 81) {
      return payload;
    }

    return null;
  });
}

async function main() {
  console.log(`Publishing smoke telemetry to ${topic} via ${mqttUrl}`);
  await publishSample();
  await waitForState();
  await waitForHistory();
  console.log("Smoke test passed: MQTT -> worker -> DB -> API flow is healthy.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
