import mqtt, { type MqttClient } from "mqtt";

import { getMqttRuntimeConfig } from "../../../../packages/config/src/index";
import { decodeTelemetryMessage } from "./bridge";
import { createAppStore } from "../data/store";

export type MqttConsumerOptions = {
  url?: string;
  topic?: string;
};

export async function startMqttConsumer(options: MqttConsumerOptions = {}) {
  const runtimeConfig = getMqttRuntimeConfig();
  const store = await createAppStore({
    mode: runtimeConfig.database.mode,
    connectionString: runtimeConfig.database.url
  });

  const url = options.url ?? runtimeConfig.url;
  const topic = options.topic ?? runtimeConfig.topicFilter;
  const clientId = runtimeConfig.clientId;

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
