import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react-chartjs-2", () => ({
  Line: ({ data }: { data: { datasets: Array<{ label: string }> } }) => (
    <div data-testid="chartjs-line">{data.datasets.map((dataset) => dataset.label).join(", ")}</div>
  )
}));

vi.mock("qrcode", () => ({
  default: {
    toDataURL: vi.fn(async () => "data:image/png;base64,qr-demo")
  }
}));

import { App } from "./App";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = "";
});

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

const authSessionPayload = {
  user: {
    userId: "usr-demo-001",
    email: "admin@example.com",
    displayName: "Solar Admin",
    provider: "email",
    createdAt: new Date().toISOString()
  },
  memberships: [{ tenantId: "tenant-solar-ops", role: "owner" }],
  tenants: [
    {
      tenantId: "tenant-solar-ops",
      name: "Solar Ops Demo",
      createdAt: new Date().toISOString()
    }
  ],
  sites: [
    {
      siteId: "site-bangkok-demo",
      tenantId: "tenant-solar-ops",
      name: "Bangkok Pilot Fleet",
      timezone: "Asia/Bangkok",
      createdAt: new Date().toISOString()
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

const deviceClaimsPayload = [
  {
    claimId: "claim-001",
    deviceId: "deye-gateway-03",
    tenantId: "tenant-solar-ops",
    tenantName: "Solar Ops Demo",
    siteId: "site-bangkok-demo",
    siteName: "Bangkok Pilot Fleet",
    profileKey: "deye_hybrid_1p_lv",
    displayName: "Installer Gateway",
    claimCode: "ABCD-1234",
    status: "pending",
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString(),
    claimedAt: null,
    cancelledAt: null
  }
];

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

      if (url.includes("/v1/auth/session")) {
        return Promise.resolve(new Response(JSON.stringify(authSessionPayload), { status: 200 }));
      }

      if (url.includes("/v1/auth/logout")) {
        return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
      }

      if (url.includes("/v1/admin/tenants") && init?.method === "POST") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              tenantId: "tenant-new-001",
              name: "New Solar Tenant",
              createdAt: new Date().toISOString()
            }),
            { status: 201 }
          )
        );
      }

      if (url.includes("/v1/admin/sites") && init?.method === "POST") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              siteId: "site-new-001",
              tenantId: "tenant-solar-ops",
              name: "New Bangkok Site",
              timezone: "Asia/Bangkok",
              createdAt: new Date().toISOString()
            }),
            { status: 201 }
          )
        );
      }

      if (url.includes("/v1/admin/device-claims") && init?.method === "POST") {
        if (url.includes("/cancel")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                ...deviceClaimsPayload[0],
                status: "cancelled",
                cancelledAt: new Date().toISOString()
              }),
              { status: 200 }
            )
          );
        }

        return Promise.resolve(
          new Response(
            JSON.stringify({
              claimId: "claim-created-001",
              deviceId: "deye-gateway-77",
              tenantId: "tenant-solar-ops",
              tenantName: "Solar Ops Demo",
              siteId: "site-bangkok-demo",
              siteName: "Bangkok Pilot Fleet",
              profileKey: "deye_hybrid_1p_lv",
              displayName: "Installer Gateway 77",
              claimCode: "ZXCV-7788",
              status: "pending",
              createdAt: new Date().toISOString(),
              expiresAt: new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString(),
              claimedAt: null,
              cancelledAt: null
            }),
            { status: 201 }
          )
        );
      }

      if (url.includes("/v1/admin/device-claims")) {
        return Promise.resolve(new Response(JSON.stringify(deviceClaimsPayload), { status: 200 }));
      }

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

  it("shows the auth screen when there is no session", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/v1/auth/session")) {
          return Promise.resolve(new Response(JSON.stringify({ message: "Not authenticated" }), { status: 401 }));
        }

        return Promise.resolve(new Response(JSON.stringify({ message: "Unhandled" }), { status: 404 }));
      })
    );

    render(<App />);

    expect(await screen.findByText("Sign in to Solar Ops")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign In" })).toBeInTheDocument();
  });

  it("renders the primary dashboard content", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getAllByText("Bangkok Pilot Fleet").length).toBeGreaterThan(0);
    });

    expect(screen.getByRole("button", { name: "Open Admin" })).toBeInTheDocument();
    expect(screen.queryByText("Admin Console")).not.toBeInTheDocument();
    expect(screen.getByText("Live inverter controls")).toBeInTheDocument();
    expect(screen.getByText("Historical Explorer")).toBeInTheDocument();
    expect(screen.getByText("Solar production, grid flow, and load trends")).toBeInTheDocument();
    expect(await screen.findByTestId("power-profile-chart")).toBeInTheDocument();
    expect(screen.getByText("Power Profile")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Choose date" })).toBeInTheDocument();
    expect(screen.getByText("Power")).toBeInTheDocument();
    expect(screen.getByText(/24h window · 5m samples/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "1h" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "6h" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "24h" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "7d" })).not.toBeInTheDocument();
    expect(screen.getByText(formatDisplayDate(formatAnchorDate()))).toBeInTheDocument();
    expect(screen.getAllByTestId("chartjs-line")[0]).toHaveTextContent("Production");
    expect(screen.getAllByTestId("chartjs-line")[0]).toHaveTextContent("PV");
    expect(screen.getAllByTestId("chartjs-line")[0]).toHaveTextContent("SOC");
    expect(screen.getByTestId("mini-chart-production.power_w")).toBeInTheDocument();
    expect(screen.getAllByText("Grid").length).toBeGreaterThan(0);
    expect(screen.getByText("System Work Mode")).toBeInTheDocument();
    expect(screen.getByText("Battery Grid Charging")).toBeInTheDocument();
    expect(screen.queryByText("Deploy firmware update")).not.toBeInTheDocument();
  });

  it("lets the user create a tenant from the admin panel", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Open Admin" })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Open Admin" }));
    expect(await screen.findByText("Admin Console")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Create Tenant" }));
    expect(await screen.findByRole("heading", { name: "Create tenant" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add Tenant" }));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining("/v1/admin/tenants"),
        expect.objectContaining({ method: "POST" })
      );
    });
  });

  it("lets the user open the dedicated site creation page", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Open Admin" })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Open Admin" }));
    expect(await screen.findByText("Admin Console")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Create Site" }));
    expect(await screen.findByRole("heading", { name: "Create site" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add Site" })).toBeInTheDocument();
  });

  it("lets the user open the dedicated firmware deployment page", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Open Admin" })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Open Admin" }));
    expect(await screen.findByText("Admin Console")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Firmware Deploy" }));

    expect(await screen.findByRole("heading", { name: "Deploy firmware update" })).toBeInTheDocument();
    expect(screen.getByText("Release registry")).toBeInTheDocument();
    expect(screen.getByText("Device deployments")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Assign To Device" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Publish Release" })).toBeInTheDocument();
  });

  it("lets the user generate a device claim code from admin", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Open Admin" })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Open Admin" }));
    fireEvent.click(await screen.findByRole("button", { name: "Claim Device" }));

    expect(await screen.findByRole("heading", { name: "Claim device" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Device ID"), {
      target: { value: "deye-gateway-77" }
    });
    fireEvent.change(screen.getByLabelText("Display name"), {
      target: { value: "Installer Gateway 77" }
    });
    fireEvent.change(screen.getByLabelText("Claim expiry"), {
      target: { value: "168" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Generate Claim Code" }));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining("/v1/admin/device-claims"),
        expect.objectContaining({ method: "POST" })
      );
    });

    expect((await screen.findAllByText("ZXCV-7788")).length).toBeGreaterThan(0);
    expect(await screen.findByText("QR-ready setup payload")).toBeInTheDocument();
    expect(screen.getByDisplayValue(/#installer-setup\?/)).toBeInTheDocument();
  });

  it("lets the user cancel a pending device claim from admin", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Open Admin" })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Open Admin" }));
    fireEvent.click(await screen.findByRole("button", { name: "Claim Device" }));

    expect(await screen.findByRole("heading", { name: "Claim device" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel claim deye-gateway-03" }));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining("/v1/admin/device-claims/claim-001/cancel"),
        expect.objectContaining({ method: "POST" })
      );
    });
  });

  it("opens the installer setup page from a QR-style link without requiring dashboard navigation", async () => {
    window.location.hash =
      "#installer-setup?deviceId=deye-gateway-77&claimCode=ZXCV-7788&profileKey=deye_hybrid_1p_lv&cloudBaseUrl=http%3A%2F%2Flocalhost%3A3000&displayName=Installer%20Gateway%2077";

    render(<App />);

    expect(await screen.findByRole("heading", { name: "Commission Installer Gateway 77" })).toBeInTheDocument();
    expect(screen.getByText("Claim packet")).toBeInTheDocument();
    expect(screen.getByDisplayValue(/http:\/\/192\.168\.4\.1\/\?/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Local Gateway" })).toHaveAttribute(
      "href",
      expect.stringContaining("http://192.168.4.1/?")
    );
  });

  it("lets the user switch history categories and choose a day from the popup date picker", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Historical Explorer")).toBeInTheDocument();
    });

    expect(await screen.findByTestId("power-profile-chart")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Choose date" }));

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

    expect(await screen.findByTestId("power-profile-chart")).toBeInTheDocument();
    expect(screen.getByText("Power Profile")).toBeInTheDocument();

    const powerProfileChart = within(screen.getAllByTestId("power-profile-chart")[0]).getByTestId("chartjs-line");
    expect(powerProfileChart).toHaveTextContent("PV");

    const pvToggle = screen.getByRole("button", { name: "Toggle PV series" });
    fireEvent.click(pvToggle);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Toggle PV series" })).toHaveAttribute("aria-pressed", "false");
    });

    expect(screen.getByText(/3\/4 series visible/i)).toBeInTheDocument();
  });
});
