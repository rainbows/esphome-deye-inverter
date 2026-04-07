import {
  type Command,
  commandListSchema,
  type CreateCommandInput,
  dashboardSchema,
  deviceStateSchema,
  type HistoryAnchorDate,
  historyResponseSchema,
  type HistoryWindow
} from "../../../packages/contracts/src/index";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "";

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
