import type { TelemetryIngestInput } from "../../../../packages/contracts/src/index";
import { telemetryIngestSchema } from "../../../../packages/contracts/src/index";

export type ParsedMqttTopic = {
  tenantId: string;
  siteId: string;
  deviceId: string;
  channel: string;
  messageType: string;
};

export type MqttTelemetryEnvelope = ParsedMqttTopic & {
  input: TelemetryIngestInput;
};

type RawTelemetryPayload = {
  message_id?: string;
  sent_at?: string;
  sample_window_ms?: number;
  seq?: number;
  profile_key?: string;
  firmware_version?: string;
  metrics?: Record<string, boolean | number | string>;
};

const MQTT_TOPIC_PATTERN = /^pv\/v1\/([^/]+)\/([^/]+)\/([^/]+)\/([^/]+)\/([^/]+)$/;

function inferKind(value: boolean | number | string) {
  if (typeof value === "number") {
    return "number" as const;
  }

  if (typeof value === "boolean") {
    return "boolean" as const;
  }

  return "string" as const;
}

function inferUnit(metricKey: string) {
  if (metricKey.endsWith("_w")) {
    return "W";
  }

  if (metricKey.endsWith("_v")) {
    return "V";
  }

  if (metricKey.endsWith("_pct")) {
    return "%";
  }

  if (metricKey.endsWith("_c")) {
    return "°C";
  }

  if (metricKey.endsWith("_hz")) {
    return "Hz";
  }

  return null;
}

function formatLabel(metricKey: string) {
  return metricKey
    .split(".")
    .map((segment) =>
      segment
        .replace(/_/g, " ")
        .replace(/\b\w/g, (char) => char.toUpperCase())
    )
    .join(" ");
}

export function parseMqttTopic(topic: string): ParsedMqttTopic | null {
  const match = topic.match(MQTT_TOPIC_PATTERN);

  if (!match) {
    return null;
  }

  const [, tenantId, siteId, deviceId, channel, messageType] = match;
  return { tenantId, siteId, deviceId, channel, messageType };
}

export function decodeTelemetryMessage(topic: string, payload: Buffer | string): MqttTelemetryEnvelope | null {
  const parsedTopic = parseMqttTopic(topic);

  if (!parsedTopic || parsedTopic.channel !== "telemetry" || parsedTopic.messageType !== "raw") {
    return null;
  }

  const decoded = JSON.parse(typeof payload === "string" ? payload : payload.toString("utf8")) as RawTelemetryPayload;
  const metrics = Object.entries(decoded.metrics ?? {}).map(([key, value]) => ({
    key,
    label: formatLabel(key),
    unit: inferUnit(key),
    kind: inferKind(value),
    value,
    quality: "good" as const
  }));

  const input = telemetryIngestSchema.parse({
    messageId: decoded.message_id,
    sentAt: decoded.sent_at ?? new Date().toISOString(),
    sampleWindowMs: decoded.sample_window_ms,
    seq: decoded.seq,
    profileKey: decoded.profile_key,
    firmwareVersion: decoded.firmware_version,
    metrics
  });

  return {
    ...parsedTopic,
    input
  };
}
