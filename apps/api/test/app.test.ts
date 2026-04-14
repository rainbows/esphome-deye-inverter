import { describe, expect, it } from "vitest";

import { createApp } from "../src/app";

describe("API", () => {
  it("logs in with the seeded demo admin account", async () => {
    const app = await createApp({ database: { mode: "memory" } });

    const loginResponse = await app.inject({
      method: "POST",
      url: "/v1/auth/login",
      payload: {
        email: "admin@example.com",
        password: "password123"
      }
    });

    expect(loginResponse.statusCode).toBe(200);
    expect(loginResponse.json().user.email).toBe("admin@example.com");

    await app.close();
  });

  it("registers, creates a session, and lets the admin create tenant and site", async () => {
    const app = await createApp({ database: { mode: "memory" } });

    const registerResponse = await app.inject({
      method: "POST",
      url: "/v1/auth/register",
      payload: {
        email: "ops-owner@example.com",
        password: "password123",
        displayName: "Solar Owner"
      }
    });

    expect(registerResponse.statusCode).toBe(201);
    const cookie = registerResponse.cookies.find((entry) => entry.name === "deye_session");
    expect(cookie?.value).toBeTruthy();

    const sessionResponse = await app.inject({
      method: "GET",
      url: "/v1/auth/session",
      cookies: { deye_session: cookie?.value ?? "" }
    });

    expect(sessionResponse.statusCode).toBe(200);
    expect(sessionResponse.json().user.email).toBe("ops-owner@example.com");

    const tenantResponse = await app.inject({
      method: "POST",
      url: "/v1/admin/tenants",
      cookies: { deye_session: cookie?.value ?? "" },
      payload: {
        name: "Field Ops Thailand"
      }
    });

    expect(tenantResponse.statusCode).toBe(201);
    const tenantPayload = tenantResponse.json();

    const siteResponse = await app.inject({
      method: "POST",
      url: "/v1/admin/sites",
      cookies: { deye_session: cookie?.value ?? "" },
      payload: {
        tenantId: tenantPayload.tenantId,
        name: "Chiang Mai Rooftop",
        timezone: "Asia/Bangkok"
      }
    });

    expect(siteResponse.statusCode).toBe(201);
    expect(siteResponse.json().tenantId).toBe(tenantPayload.tenantId);

    await app.close();
  });

  it("creates a device claim and lets the device claim itself into the site", async () => {
    const app = await createApp({ database: { mode: "memory" } });

    const registerResponse = await app.inject({
      method: "POST",
      url: "/v1/auth/register",
      payload: {
        email: "installer@example.com",
        password: "password123",
        displayName: "Field Installer"
      }
    });

    const cookie = registerResponse.cookies.find((entry) => entry.name === "deye_session");
    expect(cookie?.value).toBeTruthy();

    const tenantResponse = await app.inject({
      method: "POST",
      url: "/v1/admin/tenants",
      cookies: { deye_session: cookie?.value ?? "" },
      payload: {
        name: "Installer Managed Fleet"
      }
    });
    const tenantPayload = tenantResponse.json();

    const siteResponse = await app.inject({
      method: "POST",
      url: "/v1/admin/sites",
      cookies: { deye_session: cookie?.value ?? "" },
      payload: {
        tenantId: tenantPayload.tenantId,
        name: "Hat Yai Solar Roof",
        timezone: "Asia/Bangkok"
      }
    });
    const sitePayload = siteResponse.json();

    const claimResponse = await app.inject({
      method: "POST",
      url: "/v1/admin/device-claims",
      cookies: { deye_session: cookie?.value ?? "" },
      payload: {
        siteId: sitePayload.siteId,
        deviceId: "deye-gateway-99",
        profileKey: "deye_hybrid_1p_lv",
        displayName: "Installer Gateway 99"
      }
    });

    expect(claimResponse.statusCode).toBe(201);
    const claimPayload = claimResponse.json();
    expect(claimPayload.status).toBe("pending");
    expect(claimPayload.claimCode).toBeTruthy();

    const listClaimsResponse = await app.inject({
      method: "GET",
      url: `/v1/admin/device-claims?siteId=${sitePayload.siteId}`,
      cookies: { deye_session: cookie?.value ?? "" }
    });
    expect(listClaimsResponse.statusCode).toBe(200);
    expect(listClaimsResponse.json()).toHaveLength(1);

    const provisionResponse = await app.inject({
      method: "POST",
      url: "/v1/provision/claim",
      payload: {
        deviceId: "deye-gateway-99",
        claimCode: claimPayload.claimCode,
        profileKey: "deye_hybrid_1p_lv",
        displayName: "Installer Gateway 99",
        currentVersion: "0.2.3"
      }
    });

    expect(provisionResponse.statusCode).toBe(201);
    const provisionPayload = provisionResponse.json();
    expect(provisionPayload.siteId).toBe(sitePayload.siteId);
    expect(provisionPayload.deviceId).toBe("deye-gateway-99");

    const stateResponse = await app.inject({
      method: "GET",
      url: "/v1/devices/deye-gateway-99/state"
    });

    expect(stateResponse.statusCode).toBe(200);
    expect(stateResponse.json().displayName).toBe("Installer Gateway 99");

    await app.close();
  });

  it("cancels a pending device claim and blocks provisioning after expiry or cancellation", async () => {
    const app = await createApp({ database: { mode: "memory" } });

    const registerResponse = await app.inject({
      method: "POST",
      url: "/v1/auth/register",
      payload: {
        email: "claim-admin@example.com",
        password: "password123",
        displayName: "Claim Admin"
      }
    });

    const cookie = registerResponse.cookies.find((entry) => entry.name === "deye_session");
    expect(cookie?.value).toBeTruthy();

    const tenantResponse = await app.inject({
      method: "POST",
      url: "/v1/admin/tenants",
      cookies: { deye_session: cookie?.value ?? "" },
      payload: {
        name: "Claim Lifecycle Tenant"
      }
    });
    const tenantPayload = tenantResponse.json();

    const siteResponse = await app.inject({
      method: "POST",
      url: "/v1/admin/sites",
      cookies: { deye_session: cookie?.value ?? "" },
      payload: {
        tenantId: tenantPayload.tenantId,
        name: "Claim Lifecycle Site",
        timezone: "Asia/Bangkok"
      }
    });
    const sitePayload = siteResponse.json();

    const claimResponse = await app.inject({
      method: "POST",
      url: "/v1/admin/device-claims",
      cookies: { deye_session: cookie?.value ?? "" },
      payload: {
        siteId: sitePayload.siteId,
        deviceId: "deye-gateway-cancel",
        profileKey: "deye_hybrid_1p_lv",
        displayName: "Cancel Me",
        expiresInHours: 24
      }
    });

    expect(claimResponse.statusCode).toBe(201);
    const claimPayload = claimResponse.json();
    expect(claimPayload.expiresAt).toBeTruthy();

    const cancelResponse = await app.inject({
      method: "POST",
      url: `/v1/admin/device-claims/${claimPayload.claimId}/cancel`,
      cookies: { deye_session: cookie?.value ?? "" }
    });

    expect(cancelResponse.statusCode).toBe(200);
    expect(cancelResponse.json().status).toBe("cancelled");
    expect(cancelResponse.json().cancelledAt).toBeTruthy();

    const provisionResponse = await app.inject({
      method: "POST",
      url: "/v1/provision/claim",
      payload: {
        deviceId: "deye-gateway-cancel",
        claimCode: claimPayload.claimCode,
        profileKey: "deye_hybrid_1p_lv"
      }
    });

    expect(provisionResponse.statusCode).toBe(422);
    expect(provisionResponse.json().message).toContain("cancelled");

    await app.close();
  });

  it("returns the dashboard for the seeded site", async () => {
    const app = await createApp({ database: { mode: "memory" } });
    const response = await app.inject({
      method: "GET",
      url: "/v1/sites/site-bangkok-demo/dashboard"
    });

    expect(response.statusCode).toBe(200);
    const payload = response.json();
    expect(payload.site.name).toBe("Bangkok Pilot Fleet");
    expect(payload.devices).toHaveLength(2);

    await app.close();
  });

  it("creates a command and updates the device state", async () => {
    const app = await createApp({ database: { mode: "memory" } });
    const commandResponse = await app.inject({
      method: "POST",
      url: "/v1/devices/deye-gateway-01/commands",
      payload: {
        kind: "set_control",
        targetKey: "battery.grid_charging_enabled",
        targetValue: false,
        reason: "Disable charging during daytime export window"
      }
    });

    expect(commandResponse.statusCode).toBe(201);
    const commandPayload = commandResponse.json();
    expect(commandPayload.status).toBe("applied");

    const stateResponse = await app.inject({
      method: "GET",
      url: "/v1/devices/deye-gateway-01/state"
    });

    expect(stateResponse.statusCode).toBe(200);
    const statePayload = stateResponse.json();
    const control = statePayload.controls.find((item: { key: string }) => item.key === "battery.grid_charging_enabled");
    expect(control.currentValue).toBe(false);

    await app.close();
  });

  it("returns historical telemetry for selected metrics", async () => {
    const app = await createApp({ database: { mode: "memory" } });
    const response = await app.inject({
      method: "GET",
      url: "/v1/devices/deye-gateway-01/metrics/history?keys=pv.total.power_w,grid.power_w&window=24h&date=2026-04-06"
    });

    expect(response.statusCode).toBe(200);
    const payload = response.json();
    expect(payload.window).toBe("24h");
    expect(payload.anchorDate).toBe("2026-04-06");
    expect(payload.series).toHaveLength(2);
    expect(payload.series[0].metricKey).toBe("pv.total.power_w");

    await app.close();
  });

  it("ingests telemetry and updates state plus raw history", async () => {
    const app = await createApp({ database: { mode: "memory" } });
    const sentAt = "2026-04-11T05:55:00.000Z";
    const ingestResponse = await app.inject({
      method: "POST",
      url: "/v1/devices/deye-gateway-01/telemetry",
      payload: {
        messageId: "msg-telemetry-001",
        sentAt,
        sampleWindowMs: 5000,
        seq: 42,
        metrics: [
          {
            key: "grid.power_w",
            label: "Grid Power",
            unit: "W",
            kind: "number",
            value: -910,
            quality: "good"
          },
          {
            key: "battery.soc_pct",
            label: "Battery SoC",
            unit: "%",
            kind: "number",
            value: 83,
            quality: "good"
          }
        ]
      }
    });

    expect(ingestResponse.statusCode).toBe(202);
    expect(ingestResponse.json().acceptedMetrics).toBe(2);

    const stateResponse = await app.inject({
      method: "GET",
      url: "/v1/devices/deye-gateway-01/state"
    });

    expect(stateResponse.statusCode).toBe(200);
    const statePayload = stateResponse.json();
    const gridMetric = statePayload.metrics.find((item: { key: string }) => item.key === "grid.power_w");
    const socMetric = statePayload.metrics.find((item: { key: string }) => item.key === "battery.soc_pct");
    expect(gridMetric.value).toBe(-910);
    expect(socMetric.value).toBe(83);

    const historyResponse = await app.inject({
      method: "GET",
      url: "/v1/devices/deye-gateway-01/metrics/history?keys=grid.power_w,battery.soc_pct&window=24h&date=2026-04-11"
    });

    expect(historyResponse.statusCode).toBe(200);
    const historyPayload = historyResponse.json();
    expect(historyPayload.series).toHaveLength(2);
    const lastGridPoint = historyPayload.series[0].points.at(-1);
    expect(lastGridPoint.value).toBe(-910);

    await app.close();
  });

  it("creates and assigns firmware releases, then accepts device OTA reports", async () => {
    const app = await createApp({ database: { mode: "memory" } });

    const createReleaseResponse = await app.inject({
      method: "POST",
      url: "/v1/ota/releases",
      payload: {
        profileKey: "deye_hybrid_1p_lv",
        version: "0.2.1",
        artifactUrl: "https://downloads.example.com/firmware/deye-edge-agent-0.2.1.bin",
        checksum: null,
        notes: "Adds captive portal polish and OTA retries",
        channel: "stable",
        mandatory: false
      }
    });

    expect(createReleaseResponse.statusCode).toBe(201);
    const releasePayload = createReleaseResponse.json();
    expect(releasePayload.version).toBe("0.2.1");

    const assignResponse = await app.inject({
      method: "POST",
      url: "/v1/devices/deye-gateway-01/ota/deployments",
      payload: {
        releaseId: releasePayload.releaseId
      }
    });

    expect(assignResponse.statusCode).toBe(201);
    const deploymentPayload = assignResponse.json();
    expect(deploymentPayload.status).toBe("queued");

    const assignmentResponse = await app.inject({
      method: "GET",
      url: "/v1/devices/deye-gateway-01/ota/assignment"
    });

    expect(assignmentResponse.statusCode).toBe(200);
    const assignmentPayload = assignmentResponse.json();
    expect(assignmentPayload.release.version).toBe("0.2.1");

    const reportResponse = await app.inject({
      method: "POST",
      url: "/v1/devices/deye-gateway-01/ota/report",
      payload: {
        deploymentId: deploymentPayload.deploymentId,
        status: "succeeded",
        message: "Installed successfully",
        currentVersion: "0.2.1"
      }
    });

    expect(reportResponse.statusCode).toBe(200);
    expect(reportResponse.json().status).toBe("succeeded");

    const summaryResponse = await app.inject({
      method: "GET",
      url: "/v1/devices/deye-gateway-01/ota"
    });

    expect(summaryResponse.statusCode).toBe(200);
    const summaryPayload = summaryResponse.json();
    expect(summaryPayload.currentVersion).toBe("0.2.1");

    await app.close();
  });
});
