import { describe, expect, it } from "vitest";

import { createApp } from "../src/app";

describe("API", () => {
  it("returns the dashboard for the seeded site", async () => {
    const app = createApp();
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
    const app = createApp();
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
    const app = createApp();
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
});
