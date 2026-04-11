import mqtt, { type MqttClient } from "mqtt";

import { decodeTelemetryMessage } from "./bridge";
import { createAppStore } from "../data/store";

export type MqttConsumerOptions = {
  url?: string;
  topic?: string;
};

export async function startMqttConsumer(options: MqttConsumerOptions = {}) {
  const store = await createAppStore({
    mode: process.env.DATABASE_MODE === "memory" ? "memory" : "postgres",
    connectionString: process.env.DATABASE_URL
  });

  const url = options.url ?? process.env.MQTT_URL ?? "mqtt://127.0.0.1:1883";
  const topic = options.topic ?? process.env.MQTT_TOPIC_FILTER ?? "pv/v1/+/+/+/telemetry/raw";
  const clientId = process.env.MQTT_CLIENT_ID ?? `deye-platform-consumer-${Math.random().toString(36).slice(2, 10)}`;

  const client = mqtt.connect(url, {
    clientId
  });

  const close = async () => {
    await new Promise<void>((resolve) => {
      client.end(false, {}, () => resolve());
    });
    await store.close();
  };

  client.on("connect", () => {
    console.log(`MQTT consumer connected to ${url}`);
    client.subscribe(topic, { qos: 1 }, (error) => {
      if (error) {
        console.error("Failed to subscribe to MQTT topic", error);
        return;
      }

      console.log(`MQTT consumer subscribed to ${topic}`);
    });
  });

  client.on("message", async (messageTopic, payload) => {
    try {
      const envelope = decodeTelemetryMessage(messageTopic, payload);

      if (!envelope) {
        return;
      }

      const result = await store.ingestTelemetry(envelope.deviceId, envelope.input);

      if (!result) {
        console.warn(`MQTT telemetry dropped for unknown device ${envelope.deviceId}`);
        return;
      }

      console.log(
        `MQTT telemetry ingested for ${envelope.deviceId}: ${result.acceptedMetrics} metrics, ${result.storedSeries} numeric series`
      );
    } catch (error) {
      console.error("MQTT telemetry ingest failed", error);
    }
  });

  client.on("error", (error) => {
    console.error("MQTT client error", error);
  });

  return { client, close };
}

export async function stopMqttConsumer(consumer: { client: MqttClient; close: () => Promise<void> }) {
  await consumer.close();
}
