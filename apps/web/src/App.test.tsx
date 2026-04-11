import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react-chartjs-2", () => ({
  Line: ({ data }: { data: { datasets: Array<{ label: string }> } }) => (
    <div data-testid="chartjs-line">{data.datasets.map((dataset) => dataset.label).join(", ")}</div>
  )
}));

import { App } from "./App";

function formatAnchorDate(offsetDays = 0) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

function formatDisplayDate(anchorDate: string) {
  return anchorDate.replace(/-/g, "/");
}

const dashboardPayload = {
  site: {
    siteId: "site-bangkok-demo",
    tenantId: "tenant-solar-ops",
    name: "Bangkok Pilot Fleet",
    timezone: "Asia/Bangkok",
    status: "online",
    solarPowerW: 2350,
    loadPowerW: 1840,
    gridPowerW: -520,
    batteryPowerW: -840,
    batterySocPct: 78,
    alertsOpen: 0
  },
  devices: [
    {
      deviceId: "deye-gateway-01",
      label: "Inverter House A",
      profileKey: "deye_hybrid_1p_lv",
      status: "online",
      runningStatus: "normal",
      batterySocPct: 78,
      solarPowerW: 1980,
      loadPowerW: 1840,
      gridPowerW: -520,
      batteryPowerW: -840,
      updatedAt: new Date().toISOString()
    }
  ],
  highlights: [
    { title: "PV Active", value: "2,350 W", tone: "solar" },
    { title: "Battery Fleet", value: "78% avg", tone: "battery" },
    { title: "Grid Flow", value: "-520 W", tone: "grid" },
    { title: "Site Load", value: "1,840 W", tone: "load" }
  ],
  charts: [
    {
      deviceId: "deye-gateway-01",
      metricKey: "load.power_w",
      label: "Load Power",
      category: "flow",
      unit: "W",
      points: [
        { timestamp: new Date().toISOString(), value: 1400 },
        { timestamp: new Date().toISOString(), value: 1600 },
        { timestamp: new Date().toISOString(), value: 1840 }
      ]
    },
    {
      deviceId: "deye-gateway-01",
      metricKey: "battery.soc_pct",
      label: "Battery SoC",
      category: "battery",
      unit: "%",
      points: [
        { timestamp: new Date().toISOString(), value: 75 },
        { timestamp: new Date().toISOString(), value: 77 },
        { timestamp: new Date().toISOString(), value: 78 }
      ]
    }
  ]
};

const statePayload = {
  deviceId: "deye-gateway-01",
  siteId: "site-bangkok-demo",
  profileKey: "deye_hybrid_1p_lv",
  displayName: "Inverter House A",
  status: "online",
  updatedAt: new Date().toISOString(),
  metrics: [
    { key: "battery.soc_pct", label: "Battery SoC", unit: "%", kind: "number", value: 78, quality: "good", updatedAt: new Date().toISOString() },
    { key: "grid.power_w", label: "Grid Power", unit: "W", kind: "number", value: -520, quality: "good", updatedAt: new Date().toISOString() }
  ],
  controls: [
    {
      key: "work_mode.system",
      label: "System Work Mode",
      description: "Primary export policy mirrored from inverter work mode control.",
      input: "select",
      currentValue: "Zero Export To Load",
      options: [
        { value: "Selling First", label: "Selling First" },
        { value: "Zero Export To Load", label: "Zero Export To Load" }
      ]
    },
    {
      key: "battery.grid_charging_enabled",
      label: "Battery Grid Charging",
      description: "Allow the inverter to charge the battery from the grid.",
      input: "toggle",
      currentValue: true
    }
  ]
};

const commandsPayload = {
  deviceId: "deye-gateway-01",
  commands: []
};

const otaSummaryPayload = {
  deviceId: "deye-gateway-01",
  currentVersion: "0.1.0-dev",
  channel: "stable",
  releases: [
    {
      releaseId: "rel-esp32-ota-001",
      profileKey: "deye_hybrid_1p_lv",
      version: "0.2.0",
      artifactUrl: "https://downloads.example.com/firmware/deye-edge-agent-0.2.0.bin",
      checksum: "sha256-demo-build-001",
      notes: "Adds local management UI and OTA plumbing.",
      channel: "stable",
      mandatory: false,
      status: "active",
      createdAt: new Date().toISOString()
    }
  ],
  deployments: [
    {
      deploymentId: "dep-ota-001",
      deviceId: "deye-gateway-01",
      releaseId: "rel-esp32-ota-001",
      targetVersion: "0.2.0",
      status: "queued",
      requestedAt: new Date().toISOString(),
      startedAt: null,
      completedAt: null,
      lastError: null
    }
  ]
};

const historyPayload = {
  deviceId: "deye-gateway-01",
  window: "24h",
  anchorDate: formatAnchorDate(),
  resolution: "5m",
  series: [
    {
      deviceId: "deye-gateway-01",
      metricKey: "production.power_w",
      label: "Production",
      category: "flow",
      unit: "W",
      points: [
        { timestamp: new Date().toISOString(), value: 1600 },
        { timestamp: new Date().toISOString(), value: 4200 },
        { timestamp: new Date().toISOString(), value: 6100 }
      ]
    },
    {
      deviceId: "deye-gateway-01",
      metricKey: "pv.total.power_w",
      label: "Solar Production",
      category: "flow",
      unit: "W",
      points: [
        { timestamp: new Date().toISOString(), value: 1200 },
        { timestamp: new Date().toISOString(), value: 1600 },
        { timestamp: new Date().toISOString(), value: 1980 }
      ]
    },
    {
      deviceId: "deye-gateway-01",
      metricKey: "grid.power_w",
      label: "Grid Import / Export",
      category: "flow",
      unit: "W",
      points: [
        { timestamp: new Date().toISOString(), value: -120 },
        { timestamp: new Date().toISOString(), value: -360 },
        { timestamp: new Date().toISOString(), value: -520 }
      ]
    },
    {
      deviceId: "deye-gateway-01",
      metricKey: "battery.soc_pct",
      label: "Battery SoC",
      category: "flow",
      unit: "%",
      points: [
        { timestamp: new Date().toISOString(), value: 63 },
        { timestamp: new Date().toISOString(), value: 79 },
        { timestamp: new Date().toISOString(), value: 92 }
      ]
    }
  ]
};

describe("App", () => {
  beforeEach(() => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);

      if (url.includes("/dashboard")) {
        return Promise.resolve(new Response(JSON.stringify(dashboardPayload), { status: 200 }));
      }

      if (url.includes("/state")) {
        return Promise.resolve(new Response(JSON.stringify(statePayload), { status: 200 }));
      }

      if (url.includes("/metrics/history")) {
        const parsed = new URL(url, "http://localhost");
        const anchorDate = parsed.searchParams.get("date") ?? historyPayload.anchorDate;

        return Promise.resolve(
          new Response(
            JSON.stringify({
              ...historyPayload,
              anchorDate
            }),
            { status: 200 }
          )
        );
      }

      if (url.includes("/ota/releases") && init?.method === "POST") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              releaseId: "rel-created-001",
              profileKey: "deye_hybrid_1p_lv",
              version: "0.2.1",
              artifactUrl: "https://downloads.example.com/firmware/deye-edge-agent-0.2.1.bin",
              checksum: null,
              notes: "Adds captive portal polish and OTA retries",
              channel: "stable",
              mandatory: false,
              status: "active",
              createdAt: new Date().toISOString()
            }),
            { status: 201 }
          )
        );
      }

      if (url.includes("/ota/deployments") && init?.method === "POST") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              deploymentId: "dep-created-001",
              deviceId: "deye-gateway-01",
              releaseId: "rel-esp32-ota-001",
              targetVersion: "0.2.0",
              status: "queued",
              requestedAt: new Date().toISOString(),
              startedAt: null,
              completedAt: null,
              lastError: null
            }),
            { status: 201 }
          )
        );
      }

      if (url.includes("/v1/devices/deye-gateway-01/ota")) {
        return Promise.resolve(new Response(JSON.stringify(otaSummaryPayload), { status: 200 }));
      }

      if (url.includes("/commands") && init?.method === "POST") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              commandId: "cmd-1",
              deviceId: "deye-gateway-01",
              targetKey: "battery.grid_charging_enabled",
              targetValue: false,
              reason: "Disable charging",
              status: "applied",
              requestedAt: new Date().toISOString(),
              completedAt: new Date().toISOString()
            }),
            { status: 201 }
          )
        );
      }

      if (url.includes("/commands")) {
        return Promise.resolve(new Response(JSON.stringify(commandsPayload), { status: 200 }));
      }

      return Promise.resolve(new Response("Not found", { status: 404 }));
    });

    vi.stubGlobal("fetch", fetchMock);
  });

  it("renders the primary dashboard content", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getAllByText("Bangkok Pilot Fleet").length).toBeGreaterThan(0);
    });

    expect(screen.getByText("Live inverter controls")).toBeInTheDocument();
    expect(screen.getByText("Historical Explorer")).toBeInTheDocument();
    expect(screen.getByText("Solar production, grid flow, and load trends")).toBeInTheDocument();
    expect(screen.getByText("Power Profile")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Choose date" })).toBeInTheDocument();
    expect(screen.getByText("Power")).toBeInTheDocument();
    expect(screen.getByText(/24h window · 5m samples/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "1h" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "6h" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "24h" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "7d" })).not.toBeInTheDocument();
    expect(screen.getByTestId("power-profile-chart")).toBeInTheDocument();
    expect(screen.getByText(formatDisplayDate(formatAnchorDate()))).toBeInTheDocument();
    expect(screen.getAllByTestId("chartjs-line")[0]).toHaveTextContent("Production");
    expect(screen.getAllByTestId("chartjs-line")[0]).toHaveTextContent("PV");
    expect(screen.getAllByTestId("chartjs-line")[0]).toHaveTextContent("SOC");
    expect(screen.getByTestId("mini-chart-production.power_w")).toBeInTheDocument();
    expect(screen.getAllByText("Grid").length).toBeGreaterThan(0);
    expect(screen.getByText("System Work Mode")).toBeInTheDocument();
    expect(screen.getByText("Battery Grid Charging")).toBeInTheDocument();
    expect(screen.getByText("Firmware rollout manager")).toBeInTheDocument();
    expect(screen.getByText("Device deployments")).toBeInTheDocument();
  });

  it("lets the user switch history categories and choose a day from the popup date picker", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Historical Explorer")).toBeInTheDocument();
    });

    fireEvent.click(screen.getAllByRole("button", { name: "Choose date" })[0]);

    await waitFor(() => {
      expect(screen.getByRole("dialog", { name: "Date picker" })).toBeInTheDocument();
    });

    fireEvent.change(screen.getByDisplayValue(formatAnchorDate()), {
      target: { value: formatAnchorDate(-1) }
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(screen.getByText(formatDisplayDate(formatAnchorDate(-1)))).toBeInTheDocument();
    });

    fireEvent.click(screen.getAllByRole("button", { name: "Battery" })[0]);

    await waitFor(() => {
      expect(screen.getByText("Battery state of charge and voltage")).toBeInTheDocument();
    });
  });

  it("lets the user choose which power profile series are visible", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Power Profile")).toBeInTheDocument();
    });

    const powerProfileChart = within(screen.getAllByTestId("power-profile-chart")[0]).getByTestId("chartjs-line");
    expect(powerProfileChart).toHaveTextContent("PV");

    fireEvent.click(screen.getAllByRole("button", { name: "Toggle PV series" })[0]);

    await waitFor(() => {
      expect(within(screen.getAllByTestId("power-profile-chart")[0]).getByTestId("chartjs-line")).not.toHaveTextContent("PV");
    });

    expect(screen.getByText(/3\/4 series visible/i)).toBeInTheDocument();
  });
});
