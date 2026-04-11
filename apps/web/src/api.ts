import {
  type Command,
  commandListSchema,
  type CreateCommandInput,
  dashboardSchema,
  deviceStateSchema,
  firmwareReleaseSchema,
  type HistoryAnchorDate,
  historyResponseSchema,
  otaDeploymentSchema,
  otaDeviceSummarySchema,
  type AssignOtaReleaseInput,
  type CreateFirmwareReleaseInput,
  type HistoryWindow
} from "../../../packages/contracts/src/index";
import { getWebRuntimeConfig } from "../../../packages/config/src/index";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? getWebRuntimeConfig().apiBaseUrl;

async function request<T>(path: string, init?: RequestInit, parser?: (input: unknown) => T): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {})
    },
    ...init
  });

  if (!response.ok) {
    throw new Error(`Request failed with status ${response.status}`);
  }

  const payload = (await response.json()) as unknown;
  return parser ? parser(payload) : (payload as T);
}

export function getDashboard(siteId: string) {
  return request(`/v1/sites/${siteId}/dashboard`, undefined, (input) => dashboardSchema.parse(input));
}

export function getDeviceState(deviceId: string) {
  return request(`/v1/devices/${deviceId}/state`, undefined, (input) => deviceStateSchema.parse(input));
}

export function getDeviceCommands(deviceId: string) {
  return request(`/v1/devices/${deviceId}/commands`, undefined, (input) => commandListSchema.parse(input));
}

export function getHistoricalSeries(deviceId: string, keys: string[], window: HistoryWindow, anchorDate: HistoryAnchorDate) {
  const params = new URLSearchParams({
    keys: keys.join(","),
    window,
    date: anchorDate
  });

  return request(`/v1/devices/${deviceId}/metrics/history?${params.toString()}`, undefined, (input) =>
    historyResponseSchema.parse(input)
  );
}

export async function createDeviceCommand(deviceId: string, input: CreateCommandInput) {
  return request<Command>(
    `/v1/devices/${deviceId}/commands`,
    {
      method: "POST",
      body: JSON.stringify(input)
    }
  );
}

export function getFirmwareReleases(profileKey?: string, channel?: string) {
  const params = new URLSearchParams();
  if (profileKey) {
    params.set("profileKey", profileKey);
  }
  if (channel) {
    params.set("channel", channel);
  }

  return request(
    `/v1/ota/releases${params.size > 0 ? `?${params.toString()}` : ""}`,
    undefined,
    (input) => firmwareReleaseSchema.array().parse(input)
  );
}

export function createFirmwareRelease(input: CreateFirmwareReleaseInput) {
  return request("/v1/ota/releases", { method: "POST", body: JSON.stringify(input) }, (payload) =>
    firmwareReleaseSchema.parse(payload)
  );
}

export function getDeviceOtaSummary(deviceId: string) {
  return request(`/v1/devices/${deviceId}/ota`, undefined, (input) => otaDeviceSummarySchema.parse(input));
}

export function assignDeviceOtaRelease(deviceId: string, input: AssignOtaReleaseInput) {
  return request(`/v1/devices/${deviceId}/ota/deployments`, { method: "POST", body: JSON.stringify(input) }, (payload) =>
    otaDeploymentSchema.parse(payload)
  );
}
