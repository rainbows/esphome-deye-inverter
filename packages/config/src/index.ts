import rawConfig from "../../../deye.config.json";

import { z } from "zod";

const configSchema = z.object({
  api: z.object({
    host: z.string(),
    port: z.number().int().positive(),
    baseUrl: z.string()
  }),
  web: z.object({
    port: z.number().int().positive(),
    apiBaseUrl: z.string()
  }),
  database: z.object({
    mode: z.enum(["postgres", "memory"]),
    url: z.string()
  }),
  mqtt: z.object({
    url: z.string(),
    topicFilter: z.string(),
    clientIdPrefix: z.string()
  }),
  firmware: z.object({
    rs485: z.object({
      uartPort: z.number().int(),
      txPin: z.number().int(),
      rxPin: z.number().int(),
      flowControlPin: z.number().int(),
      baudRate: z.number().int().positive(),
      modbusAddress: z.number().int().min(1).max(247),
      pollIntervalMs: z.number().int().positive(),
      responseTimeoutMs: z.number().int().positive(),
      interFrameDelayMs: z.number().int().nonnegative(),
      maxRegistersPerRequest: z.number().int().positive(),
      uartRxBufferSize: z.number().int().positive()
    }),
    scope: z.object({
      tenantId: z.string(),
      siteId: z.string(),
      deviceId: z.string(),
      profileKey: z.string()
    }),
    mqtt: z.object({
      brokerUrl: z.string(),
      topicFilter: z.string()
    })
  })
});

export type DeyePlatformConfig = z.infer<typeof configSchema>;

const parsedConfig = configSchema.parse(rawConfig);

export function getPlatformConfig(): DeyePlatformConfig {
  return parsedConfig;
}

export function getApiRuntimeConfig(env: NodeJS.ProcessEnv = process.env) {
  return {
    host: env.HOST ?? parsedConfig.api.host,
    port: Number(env.PORT ?? parsedConfig.api.port),
    baseUrl: env.API_BASE_URL ?? parsedConfig.api.baseUrl,
    database: {
      mode: env.DATABASE_MODE === "memory" ? "memory" : (env.DATABASE_MODE ?? parsedConfig.database.mode),
      url: env.DATABASE_URL ?? parsedConfig.database.url
    }
  } as const;
}

export function getMqttRuntimeConfig(env: NodeJS.ProcessEnv = process.env) {
  return {
    url: env.MQTT_URL ?? parsedConfig.mqtt.url,
    topicFilter: env.MQTT_TOPIC_FILTER ?? parsedConfig.mqtt.topicFilter,
    clientId: env.MQTT_CLIENT_ID ?? `${parsedConfig.mqtt.clientIdPrefix}-${Math.random().toString(36).slice(2, 10)}`,
    database: {
      mode: env.DATABASE_MODE === "memory" ? "memory" : (env.DATABASE_MODE ?? parsedConfig.database.mode),
      url: env.DATABASE_URL ?? parsedConfig.database.url
    }
  } as const;
}

export function getWebRuntimeConfig() {
  return {
    port: parsedConfig.web.port,
    apiBaseUrl: parsedConfig.web.apiBaseUrl,
    apiPort: parsedConfig.api.port
  } as const;
}

export function getFirmwareDefaults() {
  return parsedConfig.firmware;
}
