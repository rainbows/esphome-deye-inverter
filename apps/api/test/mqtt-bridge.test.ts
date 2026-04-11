import { describe, expect, it } from "vitest";

import { decodeTelemetryMessage, parseMqttTopic } from "../src/mqtt/bridge";

describe("MQTT bridge", () => {
  it("parses telemetry topics into scope fields", () => {
    const parsed = parseMqttTopic("pv/v1/tenant-solar-ops/site-bangkok-demo/deye-gateway-01/telemetry/raw");

    expect(parsed).toEqual({
      tenantId: "tenant-solar-ops",
      siteId: "site-bangkok-demo",
      deviceId: "deye-gateway-01",
      channel: "telemetry",
      messageType: "raw"
    });
  });

  it("decodes telemetry payloads into ingest input", () => {
    const envelope = decodeTelemetryMessage(
      "pv/v1/tenant-solar-ops/site-bangkok-demo/deye-gateway-01/telemetry/raw",
      JSON.stringify({
        message_id: "msg-mqtt-001",
        sent_at: "2026-04-11T06:10:00Z",
        sample_window_ms: 5000,
        seq: 100,
        profile_key: "deye_hybrid_1p_lv",
        firmware_version: "0.1.0",
        metrics: {
          "grid.power_w": -620,
          "battery.soc_pct": 81,
          "device.running_status": "normal",
          "generator.running": false
        }
      })
    );

    expect(envelope?.deviceId).toBe("deye-gateway-01");
    expect(envelope?.input.metrics).toHaveLength(4);
    expect(envelope?.input.metrics[0]).toMatchObject({
      key: "grid.power_w",
      unit: "W",
      kind: "number",
      value: -620
    });
    expect(envelope?.input.metrics[2]).toMatchObject({
      key: "device.running_status",
      kind: "string",
      value: "normal"
    });
  });
});
