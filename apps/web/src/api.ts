import {
  type AdminSite,
  type Command,
  type AuthSession,
  commandListSchema,
  authSessionSchema,
  createDeviceClaimSchema,
  type CreateCommandInput,
  type CreateDeviceClaimInput,
  deviceClaimSchema,
  createSiteSchema,
  createTenantSchema,
  dashboardSchema,
  deviceStateSchema,
  emailLoginSchema,
  emailRegisterSchema,
  firmwareReleaseSchema,
  googleLoginSchema,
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
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {})
    },
    ...init
  });

  if (!response.ok) {
    let message = `Request failed with status ${response.status}`;

    try {
      const errorPayload = (await response.json()) as { message?: string };
      if (typeof errorPayload?.message === "string" && errorPayload.message.length > 0) {
        message = errorPayload.message;
      }
    } catch {
      // Keep the default status-based message when the response body is empty or not JSON.
    }

    throw new Error(message);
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

export function getAuthSession() {
  return request("/v1/auth/session", undefined, (input) => authSessionSchema.parse(input));
}

export function registerWithEmail(input: { email: string; password: string; displayName: string }) {
  return request<AuthSession>("/v1/auth/register", { method: "POST", body: JSON.stringify(emailRegisterSchema.parse(input)) }, (input) =>
    authSessionSchema.parse(input)
  );
}

export function loginWithEmail(input: { email: string; password: string }) {
  return request<AuthSession>("/v1/auth/login", { method: "POST", body: JSON.stringify(emailLoginSchema.parse(input)) }, (input) =>
    authSessionSchema.parse(input)
  );
}

export function loginWithGoogle(credential: string) {
  return request<AuthSession>("/v1/auth/google", { method: "POST", body: JSON.stringify(googleLoginSchema.parse({ credential })) }, (input) =>
    authSessionSchema.parse(input)
  );
}

export function logout() {
  return request<{ ok: boolean }>("/v1/auth/logout", { method: "POST" });
}

export function createTenant(input: { name: string }) {
  return request("/v1/admin/tenants", { method: "POST", body: JSON.stringify(createTenantSchema.parse(input)) });
}

export function createSite(input: { tenantId: string; name: string; timezone: string }) {
  return request<AdminSite>("/v1/admin/sites", { method: "POST", body: JSON.stringify(createSiteSchema.parse(input)) });
}

export function listDeviceClaims(siteId: string) {
  return request(`/v1/admin/device-claims?siteId=${encodeURIComponent(siteId)}`, undefined, (input) =>
    deviceClaimSchema.array().parse(input)
  );
}

export function createDeviceClaim(input: CreateDeviceClaimInput) {
  return request("/v1/admin/device-claims", { method: "POST", body: JSON.stringify(createDeviceClaimSchema.parse(input)) }, (payload) =>
    deviceClaimSchema.parse(payload)
  );
}

export function cancelDeviceClaim(claimId: string) {
  return request(`/v1/admin/device-claims/${encodeURIComponent(claimId)}/cancel`, { method: "POST" }, (payload) =>
    deviceClaimSchema.parse(payload)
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
