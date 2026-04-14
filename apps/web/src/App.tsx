import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  CategoryScale,
  Chart as ChartJS,
  Filler,
  Legend,
  LineElement,
  LinearScale,
  PointElement,
  Tooltip
} from "chart.js";
import { Line } from "react-chartjs-2";
import QRCode from "qrcode";

import type {
  AuthSession,
  AssignOtaReleaseInput,
  Command,
  CreateFirmwareReleaseInput,
  CreateCommandInput,
  CreateDeviceClaimInput,
  Dashboard,
  DeviceClaim,
  DeviceState,
  FirmwareRelease,
  HistoryAnchorDate,
  HistoryResolution,
  HistoryWindow,
  MetricSeries,
  OtaDeviceSummary
} from "../../../packages/contracts/src/index";
import {
  createDeviceClaim,
  cancelDeviceClaim,
  assignDeviceOtaRelease,
  createSite,
  createTenant,
  createDeviceCommand,
  createFirmwareRelease,
  getAuthSession,
  getDashboard,
  getDeviceCommands,
  getDeviceOtaSummary,
  getDeviceState,
  getHistoricalSeries,
  listDeviceClaims,
  loginWithEmail,
  loginWithGoogle,
  logout,
  registerWithEmail
} from "./api";

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Tooltip, Legend, Filler);

const DEFAULT_HISTORY_WINDOW: HistoryWindow = "24h";
const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? "";
type AppView = "dashboard" | "admin" | "admin-create-tenant" | "admin-create-site" | "admin-firmware" | "admin-claim-device" | "installer-setup";
const HISTORY_KEYS: Record<MetricSeries["category"], string[]> = {
  flow: [
    "production.power_w",
    "pv.total.power_w",
    "generator.power_w",
    "inverter.grid_tied_power_w",
    "grid.power_w",
    "battery.power_w",
    "load.power_w",
    "battery.soc_pct"
  ],
  battery: ["battery.soc_pct", "battery.voltage_v"],
  thermal: ["inverter.ac_temperature_c", "inverter.dc_temperature_c"],
  pv: ["pv.1.voltage_v", "pv.2.voltage_v"]
};

function appViewFromHash(hash: string): AppView {
  if (hash.startsWith("#installer-setup")) {
    return "installer-setup";
  }

  if (hash === "#admin/create-tenant") {
    return "admin-create-tenant";
  }

  if (hash === "#admin/create-site") {
    return "admin-create-site";
  }

  if (hash === "#admin/firmware") {
    return "admin-firmware";
  }

  if (hash === "#admin/claim-device") {
    return "admin-claim-device";
  }

  if (hash === "#admin") {
    return "admin";
  }

  return "dashboard";
}

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (options: {
            client_id: string;
            callback: (response: { credential?: string }) => void;
            auto_select?: boolean;
            cancel_on_tap_outside?: boolean;
          }) => void;
          renderButton: (element: HTMLElement, options: Record<string, unknown>) => void;
          prompt?: () => void;
        };
      };
    };
  }
}

function formatNumber(value: number, unit: string) {
  return `${Math.round(value).toLocaleString()} ${unit}`;
}

function formatKw(value: number) {
  return `${(value / 1000).toFixed(2)} kW`;
}

function formatSignedKw(value: number) {
  const sign = value > 0 ? "+" : "";
  return `${sign}${(value / 1000).toFixed(2)} kW`;
}

function todayAnchorDate() {
  return new Date().toISOString().slice(0, 10) as HistoryAnchorDate;
}

function formatMetricValue(value: number, unit: string | null) {
  return value.toLocaleString(undefined, {
    maximumFractionDigits: unit === "V" || unit === "°C" ? 1 : 0
  });
}

function MiniMetricChart({ chart }: { chart: MetricSeries }) {
  const labels = chart.points.map((point) => point.timestamp);
  const color = lineColor(chart.category, 0);

  const data = {
    labels,
    datasets: [
      {
        label: chart.label,
        data: chart.points.map((point) => point.value),
        borderColor: color,
        backgroundColor: `${color}22`,
        pointRadius: 0,
        pointHoverRadius: 3,
        borderWidth: 2.4,
        tension: 0.28,
        fill: true
      }
    ]
  };

  const options = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: {
      mode: "index" as const,
      intersect: false
    },
    plugins: {
      legend: {
        display: false
      },
      tooltip: {
        backgroundColor: "rgba(17, 32, 45, 0.92)",
        titleColor: "#fff7ed",
        bodyColor: "#fff7ed",
        displayColors: false,
        callbacks: {
          title(items: Array<{ dataIndex: number }>) {
            const timestamp = labels[items[0]?.dataIndex ?? 0];
            return timestamp ? formatTimestamp(timestamp) : "";
          },
          label(context: { parsed: { y: number } }) {
            return `${formatMetricValue(context.parsed.y, chart.unit)}${chart.unit ? ` ${chart.unit}` : ""}`;
          }
        }
      }
    },
    scales: {
      x: {
        display: false,
        grid: {
          display: false
        },
        border: {
          display: false
        }
      },
      y: {
        display: false,
        grid: {
          display: false
        },
        border: {
          display: false
        }
      }
    }
  };

  return (
    <div className="mini-chart" data-testid={`mini-chart-${chart.metricKey}`}>
      <Line data={data} options={options} />
    </div>
  );
}

function categoryTitle(category: MetricSeries["category"]) {
  switch (category) {
    case "flow":
      return "Solar production, grid flow, and load trends";
    case "battery":
      return "Battery state of charge and voltage";
    case "thermal":
      return "Inverter temperature history";
    case "pv":
      return "PV string voltage history";
  }
}

function BrandMark() {
  return (
    <div className="brand-mark" aria-hidden="true">
      <span />
      <span />
      <span />
      <span />
    </div>
  );
}

function GoogleLoginButton({
  clientId,
  busy,
  onCredential
}: {
  clientId: string;
  busy: boolean;
  onCredential: (credential: string) => Promise<void>;
}) {
  const buttonRef = useRef<HTMLDivElement | null>(null);
  const [scriptLoaded, setScriptLoaded] = useState(Boolean(window.google?.accounts?.id));

  useEffect(() => {
    if (!clientId || window.google?.accounts?.id) {
      if (clientId && window.google?.accounts?.id) {
        setScriptLoaded(true);
      }
      return;
    }

    const existing = document.querySelector<HTMLScriptElement>('script[data-google-identity="true"]');
    if (existing) {
      const handleLoad = () => setScriptLoaded(true);
      existing.addEventListener("load", handleLoad);
      return () => existing.removeEventListener("load", handleLoad);
    }

    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.dataset.googleIdentity = "true";
    script.addEventListener("load", () => setScriptLoaded(true));
    document.head.appendChild(script);
  }, [clientId]);

  useEffect(() => {
    if (!clientId || !scriptLoaded || !buttonRef.current || !window.google?.accounts?.id) {
      return;
    }

    const container = buttonRef.current;
    container.innerHTML = "";

    window.google.accounts.id.initialize({
      client_id: clientId,
      callback: ({ credential }) => {
        if (credential) {
          void onCredential(credential);
        }
      },
      cancel_on_tap_outside: true
    });

    window.google.accounts.id.renderButton(container, {
      theme: "outline",
      size: "large",
      text: "continue_with",
      shape: "pill",
      width: 320
    });
  }, [clientId, onCredential, scriptLoaded]);

  if (!clientId) {
    return (
      <button type="button" className="chip auth-google-button" disabled>
        Google Login Needs VITE_GOOGLE_CLIENT_ID
      </button>
    );
  }

  return (
    <div className={`auth-google-wrapper${busy ? " auth-google-wrapper-busy" : ""}`}>
      <div ref={buttonRef} aria-label="Google sign-in button" />
      {!scriptLoaded ? <span className="auth-google-hint">Loading Google sign-in…</span> : null}
    </div>
  );
}

function SolarArrayIllustration() {
  return (
    <div className="solar-array-illustration" aria-hidden="true">
      <div className="solar-array-grid">
        {Array.from({ length: 12 }, (_, index) => (
          <span key={index} className="solar-cell" />
        ))}
      </div>
    </div>
  );
}

function SiteSummaryCard({ dashboard }: { dashboard: Dashboard }) {
  const solarKw = dashboard.site.solarPowerW / 1000;
  const loadKw = dashboard.site.loadPowerW / 1000;
  const gridKw = dashboard.site.gridPowerW / 1000;

  return (
    <section className="panel summary-card">
      <div className="summary-brand">
        <div className="summary-logo">
          <BrandMark />
          <strong>SunPulse Ops</strong>
        </div>
        <button type="button" className="ghost-icon-button" aria-label="Open summary options">
          ...
        </button>
      </div>

      <p className="summary-kicker">Performance Monitoring</p>

      <div className="summary-heading">
        <div>
          <h2>{dashboard.site.name}</h2>
          <p>Installer-first solar command center</p>
        </div>
        <span className={`status-badge status-${dashboard.site.status}`}>{dashboard.site.status}</span>
      </div>

      <div className="summary-metrics">
        <div>
          <span>Total Charging</span>
          <strong>{solarKw.toFixed(2)}</strong>
          <small>PV available now</small>
        </div>
        <div>
          <span>Power Usage</span>
          <strong>{loadKw.toFixed(2)}</strong>
          <small>Live load consumption</small>
        </div>
        <div>
          <span>Grid Exchange</span>
          <strong>{gridKw.toFixed(2)}</strong>
          <small>{gridKw < 0 ? "Exporting to grid" : "Importing from grid"}</small>
        </div>
      </div>

      <div className="summary-visual">
        <SolarArrayIllustration />
      </div>

      <div className="summary-strip">
        <div>
          <span>Total Charging</span>
          <strong>{formatKw(dashboard.site.solarPowerW)}</strong>
        </div>
        <div>
          <span>Battery Fleet</span>
          <strong>{dashboard.site.batterySocPct}%</strong>
        </div>
        <div>
          <span>Yield</span>
          <strong>{formatKw(Math.max(dashboard.site.solarPowerW - dashboard.site.loadPowerW, 0))}</strong>
        </div>
      </div>
    </section>
  );
}

function MonitoringHeroCard({ dashboard }: { dashboard: Dashboard }) {
  return (
    <section className="panel monitor-card">
      <div className="monitor-topbar">
        <div className="monitor-tabs" aria-label="Section navigation">
          <button type="button" className="monitor-tab monitor-tab-active">
            Overview
          </button>
          <button type="button" className="monitor-tab">
            Production
          </button>
          <button type="button" className="monitor-tab">
            Monitoring
          </button>
          <button type="button" className="monitor-tab">
            Settings
          </button>
        </div>
        <div className="monitor-avatar">RS</div>
      </div>

      <div className="monitor-scene">
        <div className="weather-card">
          <p>Weather today</p>
          <strong>28°C</strong>
          <span>Clear operating window</span>
          <div className="weather-mini-grid">
            <div>
              <span>Solar</span>
              <strong>{formatKw(dashboard.site.solarPowerW)}</strong>
            </div>
            <div>
              <span>Load</span>
              <strong>{formatKw(dashboard.site.loadPowerW)}</strong>
            </div>
          </div>
        </div>

        <div className="scene-house">
          <div className="scene-roof">
            <span className="scene-panel scene-panel-large" />
            <span className="scene-panel" />
            <span className="scene-panel" />
          </div>
          <div className="scene-home-body">
            <div className="scene-window" />
            <div className="scene-window" />
          </div>
          <div className="scene-battery">
            <span className="scene-battery-core" />
          </div>
          <div className="scene-link scene-link-a" />
          <div className="scene-link scene-link-b" />
          <div className="scene-link scene-link-c" />
        </div>

        <div className="monitor-pill-stack">
          <span className="monitor-pill">PV {formatKw(dashboard.site.solarPowerW)}</span>
          <span className="monitor-pill">Load {formatKw(dashboard.site.loadPowerW)}</span>
          <span className="monitor-pill">Battery {formatSignedKw(dashboard.site.batteryPowerW)}</span>
        </div>
      </div>
    </section>
  );
}

function LiveBalanceCard({ dashboard }: { dashboard: Dashboard }) {
  const produced = Number((dashboard.site.solarPowerW / 1000).toFixed(1));
  const consumed = Number((dashboard.site.loadPowerW / 1000).toFixed(1));
  const battery = Number((Math.abs(dashboard.site.batteryPowerW) / 1000).toFixed(1));
  const difference = Number((produced + battery - consumed).toFixed(1));
  const gaugeValue = Math.min(Math.max(((difference + 10) / 20) * 100, 10), 90);

  return (
    <section className="panel balance-card">
      <div className="panel-header">
        <div>
          <p className="eyebrow balance-eyebrow">Net Energy Balance</p>
          <h2>Live energy balance</h2>
        </div>
      </div>

      <div className="balance-layout">
        <div className="balance-metric balance-metric-left">
          <strong>{produced} kWh</strong>
          <span>Produced</span>
        </div>

        <div
          className="balance-gauge"
          style={{ ["--balance-fill" as "--balance-fill"]: `${gaugeValue}%` }}
          aria-label="Net energy balance gauge"
        >
          <div className="balance-gauge-inner">
            <strong>{difference} kWh</strong>
            <span>The difference between production and usage</span>
          </div>
        </div>

        <div className="balance-metric balance-metric-right">
          <strong>{consumed} kWh</strong>
          <span>Consumed</span>
        </div>
      </div>

      <div className="balance-footer">
        <div>
          <span>Battery support</span>
          <strong>{battery} kWh</strong>
        </div>
        <button type="button" className="ghost-link-button">
          More details
        </button>
      </div>
    </section>
  );
}

function DeviceOverviewCard({ state }: { state: DeviceState }) {
  return (
    <section className="panel chart-panel device-health-card">
      <div className="panel-header">
        <div>
          <p className="eyebrow device-eyebrow">Primary Device</p>
          <h2>{state.displayName}</h2>
        </div>
        <span className={`status-badge status-${state.status}`}>{state.status}</span>
      </div>

      <p className="chart-description">
        Fast live cards for field support, with canonical metrics from the inverter layer surfaced in language that works for both
        installers and owners.
      </p>

      <div className="metric-grid">
        {state.metrics.slice(0, 8).map((metric) => (
          <article className="metric-card" key={metric.key}>
            <span>{metric.label}</span>
            <strong>
              {typeof metric.value === "number" ? metric.value.toLocaleString() : String(metric.value)}
              {metric.unit ? ` ${metric.unit}` : ""}
            </strong>
          </article>
        ))}
      </div>
    </section>
  );
}

function ChartCard({ chart }: { chart: MetricSeries }) {
  const values = chart.points.map((point) => point.value);
  const latestValue = values.at(-1) ?? 0;
  const minValue = Math.min(...values);
  const maxValue = Math.max(...values);

  return (
    <article className={`chart-card chart-${chart.category}`}>
      <div className="chart-meta">
        <div>
          <strong>{chart.label}</strong>
          <p>{chart.metricKey}</p>
        </div>
        <span>
          {formatMetricValue(latestValue, chart.unit)}
          {chart.unit ? ` ${chart.unit}` : ""}
        </span>
      </div>
      <MiniMetricChart chart={chart} />
      <div className="chart-stats">
        <span>
          Min {minValue.toLocaleString(undefined, { maximumFractionDigits: 1 })}
          {chart.unit ? ` ${chart.unit}` : ""}
        </span>
        <span>
          Max {maxValue.toLocaleString(undefined, { maximumFractionDigits: 1 })}
          {chart.unit ? ` ${chart.unit}` : ""}
        </span>
      </div>
    </article>
  );
}

function formatTimestamp(timestamp: string) {
  return new Intl.DateTimeFormat("en-GB", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  }).format(new Date(timestamp));
}

function formatProfileDate(timestamp: string) {
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  })
    .format(new Date(timestamp))
    .replace(/-/g, "/");
}

function formatClaimTimestamp(timestamp: string | null) {
  if (!timestamp) {
    return "Not set";
  }

  return new Intl.DateTimeFormat("en-GB", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  }).format(new Date(timestamp));
}

type InstallerSetupPayload = {
  deviceId: string;
  claimCode: string;
  profileKey: string;
  cloudBaseUrl: string;
  displayName?: string;
  siteName?: string;
  expiresAt?: string;
};

function installerSetupPayloadFromHash(hash: string): InstallerSetupPayload | null {
  const [, query = ""] = hash.split("?");
  const params = new URLSearchParams(query);
  const deviceId = params.get("deviceId");
  const claimCode = params.get("claimCode");
  const profileKey = params.get("profileKey");
  const cloudBaseUrl = params.get("cloudBaseUrl");

  if (!deviceId || !claimCode || !profileKey || !cloudBaseUrl) {
    return null;
  }

  return {
    deviceId,
    claimCode,
    profileKey,
    cloudBaseUrl,
    displayName: params.get("displayName") ?? undefined,
    siteName: params.get("siteName") ?? undefined,
    expiresAt: params.get("expiresAt") ?? undefined
  };
}

function buildClaimSetupLink(claim: DeviceClaim) {
  const params = new URLSearchParams({
    deviceId: claim.deviceId,
    claimCode: claim.claimCode,
    profileKey: claim.profileKey,
    cloudBaseUrl: window.location.origin,
    displayName: claim.displayName,
    siteName: claim.siteName,
    ...(claim.expiresAt ? { expiresAt: claim.expiresAt } : {})
  });

  return `${window.location.origin}/#installer-setup?${params.toString()}`;
}

function buildLocalGatewaySetupLink(payload: InstallerSetupPayload) {
  const params = new URLSearchParams({
    claimCode: payload.claimCode,
    otaBaseUrl: payload.cloudBaseUrl,
    deviceLabel: payload.displayName ?? payload.deviceId
  });

  return `http://192.168.4.1/?${params.toString()}`;
}

function formatPowerProfileTick(timestamp: string, window: HistoryWindow) {
  const date = new Date(timestamp);

  if (window === "7d") {
    return new Intl.DateTimeFormat("en-GB", {
      month: "short",
      day: "numeric"
    }).format(date);
  }

  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).format(date);
}

function lineColor(category: MetricSeries["category"], index: number) {
  const palette: Record<MetricSeries["category"], string[]> = {
    flow: ["#f0a202", "#2c7fb8", "#dd614a"],
    battery: ["#2f9e44", "#0b7285", "#7a5af8"],
    thermal: ["#e8590c", "#c2255c", "#862e9c"],
    pv: ["#1971c2", "#0ca678", "#f08c00"]
  };

  return palette[category][index % palette[category].length];
}

const POWER_PROFILE_SERIES = [
  { key: "production.power_w", label: "Production", color: "#34c26a", yAxisID: "power" as const },
  { key: "pv.total.power_w", label: "PV", color: "#db71ff", yAxisID: "power" as const },
  { key: "generator.power_w", label: "Generator", color: "#0f7e8a", yAxisID: "power" as const },
  { key: "inverter.grid_tied_power_w", label: "Grid-tied Inverter Power", color: "#f68026", yAxisID: "power" as const },
  { key: "grid.power_w", label: "Grid", color: "#6b63ff", yAxisID: "power" as const },
  { key: "battery.power_w", label: "Battery", color: "#2186f4", yAxisID: "power" as const },
  { key: "load.power_w", label: "Consumption", color: "#ffb51f", yAxisID: "power" as const },
  { key: "battery.soc_pct", label: "SOC", color: "#3566d6", yAxisID: "soc" as const }
] as const;

function ExportIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="button-icon">
      <path
        d="M10 3v8m0-8 3 3m-3-3L7 6M4 12.5v2A1.5 1.5 0 0 0 5.5 16h9a1.5 1.5 0 0 0 1.5-1.5v-2"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.8"
      />
    </svg>
  );
}

function ClaimQrCard({ claim }: { claim: DeviceClaim }) {
  const [qrCodeDataUrl, setQrCodeDataUrl] = useState("");
  const setupLink = useMemo(() => buildClaimSetupLink(claim), [claim]);

  useEffect(() => {
    let active = true;

    QRCode.toDataURL(setupLink, {
      errorCorrectionLevel: "M",
      margin: 1,
      width: 220,
      color: {
        dark: "#163047",
        light: "#ffffff"
      }
    })
      .then((nextQrCode) => {
        if (active) {
          setQrCodeDataUrl(nextQrCode);
        }
      })
      .catch(() => {
        if (active) {
          setQrCodeDataUrl("");
        }
      });

    return () => {
      active = false;
    };
  }, [setupLink]);

  return (
    <article className="admin-card claim-qr-card">
      <div>
        <p className="eyebrow">Installer Packet</p>
        <h3>QR-ready setup payload</h3>
      </div>
      <div className="claim-qr-layout">
        <div className="claim-qr-preview">
          {qrCodeDataUrl ? <img src={qrCodeDataUrl} alt={`Setup QR for ${claim.deviceId}`} /> : <div className="claim-qr-placeholder">Generating QR…</div>}
        </div>
        <div className="claim-qr-meta">
          <dl className="admin-facts">
            <div>
              <dt>Status</dt>
              <dd>{claim.status}</dd>
            </div>
            <div>
              <dt>Expires</dt>
              <dd>{formatClaimTimestamp(claim.expiresAt)}</dd>
            </div>
            <div>
              <dt>Device</dt>
              <dd>{claim.deviceId}</dd>
            </div>
          </dl>
          <div className="claim-code-block">{claim.claimCode}</div>
          <label className="reason-field">
            <span>Setup payload</span>
            <textarea value={setupLink} readOnly rows={4} />
          </label>
        </div>
      </div>
    </article>
  );
}

function InstallerSetupPage({ payload }: { payload: InstallerSetupPayload | null }) {
  const localGatewayUrl = payload ? buildLocalGatewaySetupLink(payload) : "";

  if (!payload) {
    return (
      <main className="shell shell-dashboard">
        <section className="dashboard-frame installer-frame">
          <section className="panel installer-panel">
            <div className="panel-header">
              <div>
                <p className="eyebrow">Installer Setup</p>
                <h2>Setup link is incomplete</h2>
              </div>
            </div>
            <p className="chart-description">This QR or setup URL is missing required claim details. Generate a new claim from the admin console and try again.</p>
          </section>
        </section>
      </main>
    );
  }

  return (
    <main className="shell shell-dashboard">
      <section className="dashboard-frame installer-frame">
        <section className="panel installer-panel">
          <div className="panel-header">
            <div>
              <p className="eyebrow">Installer Setup</p>
              <h2>Commission {payload.displayName ?? payload.deviceId}</h2>
            </div>
            <a className="ghost-link-button" href={localGatewayUrl}>
              Open Local Gateway
            </a>
          </div>

          <div className="installer-grid">
            <article className="admin-card">
              <h3>Step-by-step</h3>
              <ol className="installer-steps">
                <li>Wire the ESP32 to RS485 and power it on.</li>
                <li>Join the gateway Wi-Fi access point.</li>
                <li>Open the local setup page on `192.168.4.1`.</li>
                <li>Check RS485 debug values before claiming.</li>
                <li>Press `Claim Device` once Wi-Fi and cloud settings are saved.</li>
              </ol>
            </article>

            <article className="admin-card">
              <h3>Claim packet</h3>
              <dl className="admin-facts installer-facts">
                <div>
                  <dt>Device</dt>
                  <dd>{payload.deviceId}</dd>
                </div>
                <div>
                  <dt>Claim Code</dt>
                  <dd>{payload.claimCode}</dd>
                </div>
                <div>
                  <dt>Profile</dt>
                  <dd>{payload.profileKey}</dd>
                </div>
                <div>
                  <dt>Site</dt>
                  <dd>{payload.siteName ?? "Assigned by admin"}</dd>
                </div>
                <div>
                  <dt>Cloud Base URL</dt>
                  <dd>{payload.cloudBaseUrl}</dd>
                </div>
                <div>
                  <dt>Expires</dt>
                  <dd>{formatClaimTimestamp(payload.expiresAt ?? null)}</dd>
                </div>
              </dl>
              <label className="reason-field">
                <span>Local gateway setup URL</span>
                <textarea value={localGatewayUrl} readOnly rows={4} />
              </label>
            </article>
          </div>
        </section>
      </section>
    </main>
  );
}

function CalendarIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="button-icon">
      <path
        d="M6 2.8v2.1M14 2.8v2.1M3.8 7.2h12.4M5.6 4.4h8.8A1.8 1.8 0 0 1 16.2 6v9a1.8 1.8 0 0 1-1.8 1.8H5.6A1.8 1.8 0 0 1 3.8 15V6a1.8 1.8 0 0 1 1.8-1.6Z"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.7"
      />
    </svg>
  );
}

function ComparisonChart({
  category,
  charts
}: {
  category: MetricSeries["category"];
  charts: MetricSeries[];
}) {
  const labels = charts[0]?.points.map((point) => formatTimestamp(point.timestamp)) ?? [];
  const units = Array.from(new Set(charts.map((chart) => chart.unit ?? "value")));
  const axisIds = new Map(units.map((unit, index) => [unit, `axis-${index}`]));

  const datasets = charts.map((chart, index) => ({
    label: chart.label,
    data: chart.points.map((point) => point.value),
    borderColor: lineColor(category, index),
    backgroundColor: `${lineColor(category, index)}22`,
    pointRadius: 0,
    pointHoverRadius: 5,
    pointHoverBorderWidth: 2,
    borderWidth: 3,
    tension: 0.28,
    fill: false,
    unit: chart.unit ?? "",
    yAxisID: axisIds.get(chart.unit ?? "value")
  })) as Array<{
    label: string;
    data: number[];
    borderColor: string;
    backgroundColor: string;
    pointRadius: number;
    pointHoverRadius: number;
    pointHoverBorderWidth: number;
    borderWidth: number;
    tension: number;
    fill: boolean;
    unit: string;
    yAxisID: string | undefined;
  }>;

  const scales = Object.fromEntries(
    units.map((unit, index) => [
      axisIds.get(unit ?? "value") ?? `axis-${index}`,
      {
        type: "linear",
        display: true,
        position: index % 2 === 0 ? "left" : "right",
        grid: {
          color: index === 0 ? "rgba(20, 62, 86, 0.08)" : "rgba(20, 62, 86, 0)"
        },
        ticks: {
          color: "#60707f"
        },
        title: {
          display: true,
          text: unit === "value" ? "Value" : unit,
          color: "#385062"
        }
      }
    ])
  );

  const data = {
    labels,
    datasets
  };

  const options = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: {
      mode: "index" as const,
      intersect: false
    },
    plugins: {
      legend: {
        position: "top" as const,
        labels: {
          usePointStyle: true,
          color: "#153345",
          padding: 18
        }
      },
      tooltip: {
        backgroundColor: "rgba(17, 32, 45, 0.92)",
        titleColor: "#fff7ed",
        bodyColor: "#fff7ed",
        padding: 14,
        displayColors: true,
        callbacks: {
          label(context: { dataset: { label?: string; unit?: string }; parsed: { y: number } }) {
            const unit = context.dataset.unit ?? "";
            const value = context.parsed.y;
            const formatted = value.toLocaleString(undefined, {
              maximumFractionDigits: unit === "V" || unit === "°C" ? 1 : 0
            });
            return `${context.dataset.label ?? ""}: ${formatted} ${unit}`;
          }
        }
      }
    },
    scales: {
      x: {
        ticks: {
          color: "#60707f",
          maxTicksLimit: 8
        },
        grid: {
          color: "rgba(20, 62, 86, 0.04)"
        }
      },
      ...scales
    }
  };

  return (
    <div className="compare-wrap">
      <div className="compare-header">
        <div>
          <p className="eyebrow compare-eyebrow">Interactive Compare</p>
          <h3>Chart.js multi-line comparison</h3>
        </div>
        <span className="compare-note">Built-in legend toggle, shared tooltip, and hover tracking are now powered by Chart.js.</span>
      </div>

      <div className="compare-chart-shell" data-testid="chartjs-shell">
        <Line data={data} options={options} />
      </div>
    </div>
  );
}

function downloadCsv(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function PowerProfileChart({
  charts,
  window,
  resolution,
  anchorDate,
  onSelectDate
}: {
  charts: MetricSeries[];
  window: HistoryWindow;
  resolution: HistoryResolution;
  anchorDate: HistoryAnchorDate;
  onSelectDate: (nextDate: HistoryAnchorDate) => void;
}) {
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [draftDate, setDraftDate] = useState(anchorDate);
  const chartMap = new Map(charts.map((chart) => [chart.metricKey, chart]));
  const [visibleSeriesKeys, setVisibleSeriesKeys] = useState<string[]>([]);
  const timestamps = charts[0]?.points.map((point) => point.timestamp) ?? [];
  const availableSeries = useMemo(
    () =>
      POWER_PROFILE_SERIES.map((series) => ({
        ...series,
        chart: chartMap.get(series.key)
      })).filter((entry) => entry.chart),
    [charts]
  );
  const activeSeries =
    visibleSeriesKeys.length > 0
      ? availableSeries.filter((entry) => visibleSeriesKeys.includes(entry.key))
      : availableSeries;

  const data = {
    labels: timestamps,
    datasets: activeSeries.map((entry) => ({
      label: entry.label,
      data:
        entry.yAxisID === "soc"
          ? entry.chart?.points.map((point) => point.value) ?? []
          : entry.chart?.points.map((point) => Number((point.value / 1000).toFixed(2))) ?? [],
      borderColor: entry.color,
      backgroundColor: `${entry.color}22`,
      yAxisID: entry.yAxisID,
      borderWidth: entry.yAxisID === "soc" ? 3.5 : 2.5,
      pointRadius: 0,
      pointHoverRadius: 4,
      pointHoverBorderWidth: 2,
      tension: 0.18
    }))
  };

  const options = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: {
      mode: "index" as const,
      intersect: false
    },
    plugins: {
      legend: {
        display: false
      },
      tooltip: {
        backgroundColor: "rgba(17, 32, 45, 0.94)",
        titleColor: "#fff7ed",
        bodyColor: "#fff7ed",
        padding: 14,
        displayColors: true,
        callbacks: {
          title(items: Array<{ dataIndex: number }>) {
            const timestamp = timestamps[items[0]?.dataIndex ?? 0];
            if (!timestamp) {
              return "";
            }

            return new Intl.DateTimeFormat("en-GB", {
              year: "numeric",
              month: "short",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit",
              hour12: false
            }).format(new Date(timestamp));
          },
          label(context: { dataset: { label?: string; yAxisID?: string }; parsed: { y: number } }) {
            const suffix = context.dataset.yAxisID === "soc" ? "%" : "kW";
            return `${context.dataset.label ?? ""}: ${context.parsed.y.toLocaleString(undefined, {
              maximumFractionDigits: suffix === "%" ? 0 : 2
            })} ${suffix}`;
          }
        }
      }
    },
    scales: {
      x: {
        ticks: {
          color: "#707682",
          maxTicksLimit: window === "24h" ? 9 : window === "7d" ? 7 : 10,
          callback(_value: string | number, index: number) {
            const timestamp = timestamps[index];
            return timestamp ? formatPowerProfileTick(timestamp, window) : "";
          }
        },
        grid: {
          display: false
        },
        border: {
          display: false
        }
      },
      power: {
        type: "linear" as const,
        position: "left" as const,
        min: -12,
        max: 12,
        ticks: {
          color: "#707682",
          stepSize: 6,
          callback(value: string | number) {
            return Number(value).toLocaleString();
          }
        },
        title: {
          display: true,
          text: "kW",
          align: "start" as const,
          color: "#6b717b",
          font: {
            size: 14,
            weight: 600
          }
        },
        grid: {
          color: "rgba(18, 33, 48, 0.14)"
        },
        border: {
          display: false
        }
      },
      soc: {
        type: "linear" as const,
        position: "right" as const,
        min: 0,
        max: 100,
        ticks: {
          color: "#707682",
          stepSize: 25,
          callback(value: string | number) {
            return Number(value).toLocaleString();
          }
        },
        title: {
          display: true,
          text: "%",
          align: "start" as const,
          color: "#6b717b",
          font: {
            size: 14,
            weight: 600
          }
        },
        grid: {
          drawOnChartArea: false
        },
        border: {
          display: false
        }
      }
    }
  };

  const displayDate = formatProfileDate(anchorDate);

  useEffect(() => {
    setDraftDate(anchorDate);
  }, [anchorDate]);

  useEffect(() => {
    setVisibleSeriesKeys((current) => {
      const availableKeys = availableSeries.map((series) => series.key);

      if (current.length === 0) {
        return availableKeys;
      }

      const filtered = current.filter((key) => availableKeys.includes(key));
      return filtered.length > 0 ? filtered : availableKeys;
    });
  }, [availableSeries]);

  function handleToggleSeries(key: string) {
    setVisibleSeriesKeys((current) => {
      const next = current.includes(key) ? current.filter((candidate) => candidate !== key) : [...current, key];
      return next.length > 0 ? next : current;
    });
  }

  function handleExport() {
    const header = ["timestamp", ...activeSeries.map((series) => series.label)];
    const rows = (charts[0]?.points ?? []).map((point, index) => {
      const values = activeSeries.map((series) => {
        const sample = series.chart?.points[index]?.value ?? "";
        return series.yAxisID === "soc" ? sample : Number((Number(sample) / 1000).toFixed(2));
      });

      return [point.timestamp, ...values];
    });

    const csv = [header.join(","), ...rows.map((row) => row.join(","))].join("\n");
    downloadCsv(`power-profile-${displayDate}.csv`, csv);
  }

  function handleApplyDate() {
    onSelectDate(draftDate);
    setDatePickerOpen(false);
  }

  return (
    <section className="power-profile-card">
      <div className="power-profile-header">
        <h3>Power Profile</h3>
        <div className="power-profile-actions">
          <button className="export-button" type="button" onClick={handleExport}>
            <ExportIcon />
            Export
          </button>
          <div className="date-picker-shell">
            <button
              type="button"
              className="date-pill date-pill-button"
              aria-label="Choose date"
              aria-expanded={datePickerOpen}
              onClick={() => setDatePickerOpen((current) => !current)}
            >
              <span className="date-label">{displayDate}</span>
              <span className="date-pill-icon">
                <CalendarIcon />
              </span>
            </button>

            {datePickerOpen ? (
              <div className="date-popover" role="dialog" aria-label="Date picker">
                <label className="date-popover-label">
                  <span>Select date</span>
                  <input type="date" value={draftDate} max={todayAnchorDate()} onChange={(event) => setDraftDate(event.target.value as HistoryAnchorDate)} />
                </label>
                <div className="date-popover-actions">
                  <button type="button" className="chip" onClick={() => setDraftDate(todayAnchorDate())}>
                    Today
                  </button>
                  <button type="button" className="chip" onClick={() => setDatePickerOpen(false)}>
                    Cancel
                  </button>
                  <button type="button" className="chip chip-active" onClick={handleApplyDate}>
                    Apply
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <div className="power-profile-legend">
        {availableSeries.map((series) => (
          <button
            key={series.key}
            type="button"
            className={visibleSeriesKeys.includes(series.key) ? "power-legend-item power-legend-item-active" : "power-legend-item"}
            aria-pressed={visibleSeriesKeys.includes(series.key)}
            aria-label={`Toggle ${series.label} series`}
            onClick={() => handleToggleSeries(series.key)}
          >
            <span className="legend-dot" style={{ backgroundColor: series.color }} aria-hidden="true" />
            {series.label}
          </button>
        ))}
      </div>

      <p className="power-profile-caption">
        {window} window · {resolution} primary samples · {activeSeries.length}/{availableSeries.length} series visible
      </p>

      <div className="power-profile-chart" data-testid="power-profile-chart">
        <Line data={data} options={options} />
      </div>
    </section>
  );
}

function PowerFlow({
  solarPowerW,
  loadPowerW,
  gridPowerW,
  batteryPowerW
}: {
  solarPowerW: number;
  loadPowerW: number;
  gridPowerW: number;
  batteryPowerW: number;
}) {
  return (
    <div className="power-flow">
      <div className="power-node solar">
        <span>PV</span>
        <strong>{formatNumber(solarPowerW, "W")}</strong>
      </div>
      <div className="power-link" />
      <div className="power-node core">
        <span>Inverter</span>
        <strong>Live</strong>
      </div>
      <div className="power-link" />
      <div className="power-node load">
        <span>Load</span>
        <strong>{formatNumber(loadPowerW, "W")}</strong>
      </div>
      <div className="power-column">
        <div className="power-node battery">
          <span>Battery</span>
          <strong>{formatNumber(batteryPowerW, "W")}</strong>
        </div>
        <div className="power-node grid">
          <span>Grid</span>
          <strong>{formatNumber(gridPowerW, "W")}</strong>
        </div>
      </div>
    </div>
  );
}

function HistoryExplorer({
  category,
  window,
  resolution,
  anchorDate,
  charts,
  loading,
  onCategoryChange,
  onSelectDate
}: {
  category: MetricSeries["category"];
  window: HistoryWindow;
  resolution: HistoryResolution;
  anchorDate: HistoryAnchorDate;
  charts: MetricSeries[];
  loading: boolean;
  onCategoryChange: (nextCategory: MetricSeries["category"]) => void;
  onSelectDate: (nextDate: HistoryAnchorDate) => void;
}) {
  return (
    <section className="panel history-panel">
      <div className="panel-header">
        <div>
          <p className="eyebrow">Historical Explorer</p>
          <h2>{categoryTitle(category)}</h2>
        </div>
        <span className="history-caption">{window} window · {resolution} samples</span>
      </div>

      <div className="history-toolbar">
        <div className="history-tabs">
          {(["flow", "battery", "thermal", "pv"] as const).map((candidate) => (
            <button
              key={candidate}
              className={candidate === category ? "history-tab history-tab-active" : "history-tab"}
              onClick={() => onCategoryChange(candidate)}
            >
              {candidate === "flow" ? "Power" : candidate === "battery" ? "Battery" : candidate === "thermal" ? "Temperature" : "PV"}
            </button>
          ))}
        </div>
      </div>

      <p className="history-copy">
        Inspired by installer-first solar dashboards, this explorer keeps live operations and deep historical diagnostics on the
        same screen so you can move from anomaly detection to root-cause analysis quickly. The primary workflow is now a daily
        view, so operators can jump straight to a specific day and inspect the full production profile.
      </p>

      {loading ? <div className="history-loading">Refreshing historical telemetry…</div> : null}

      {!loading && category === "flow" && charts.length > 0 ? (
        <PowerProfileChart
          charts={charts}
          window={window}
          resolution={resolution}
          anchorDate={anchorDate}
          onSelectDate={onSelectDate}
        />
      ) : null}
      {!loading && category !== "flow" && charts.length > 0 ? <ComparisonChart category={category} charts={charts} /> : null}

      <div className="chart-grid">
        {charts.map((chart) => (
          <ChartCard key={`${chart.metricKey}-${window}`} chart={chart} />
        ))}
      </div>
    </section>
  );
}

function ControlPanel({
  state,
  commands,
  onCreateCommand
}: {
  state: DeviceState;
  commands: Command[];
  onCreateCommand: (input: CreateCommandInput) => Promise<void>;
}) {
  const [reason, setReason] = useState("Operator request from fleet dashboard");
  const [busyKey, setBusyKey] = useState<string | null>(null);

  async function handleToggle(controlKey: string, currentValue: boolean) {
    setBusyKey(controlKey);
    try {
      await onCreateCommand({
        kind: "set_control",
        targetKey: controlKey,
        targetValue: !currentValue,
        reason
      });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSelect(controlKey: string, nextValue: string) {
    setBusyKey(controlKey);
    try {
      await onCreateCommand({
        kind: "set_control",
        targetKey: controlKey,
        targetValue: nextValue,
        reason
      });
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <p className="eyebrow">Command Center</p>
          <h2>Live inverter controls</h2>
        </div>
      </div>

      <label className="reason-field">
        <span>Audit reason</span>
        <input value={reason} onChange={(event) => setReason(event.target.value)} />
      </label>

      <div className="control-list">
        {state.controls.map((control) => (
          <article className="control-card" key={control.key}>
            <div>
              <h3>{control.label}</h3>
              <p>{control.description}</p>
            </div>

            {control.input === "toggle" ? (
              <button
                className="toggle-button"
                onClick={() => handleToggle(control.key, Boolean(control.currentValue))}
                disabled={busyKey === control.key}
              >
                {Boolean(control.currentValue) ? "Enabled" : "Disabled"}
              </button>
            ) : (
              <div className="select-actions">
                {control.options?.map((option) => (
                  <button
                    key={String(option.value)}
                    className={option.value === control.currentValue ? "chip chip-active" : "chip"}
                    onClick={() => handleSelect(control.key, String(option.value))}
                    disabled={busyKey === control.key}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            )}
          </article>
        ))}
      </div>

      <div className="command-history">
        <div className="panel-header">
          <div>
            <p className="eyebrow">Audit Trail</p>
            <h3>Recent commands</h3>
          </div>
        </div>
        <ul className="history-list">
          {commands.length === 0 ? <li>No commands sent yet.</li> : null}
          {commands.map((command) => (
            <li key={command.commandId}>
              <strong>{command.targetKey}</strong>
              <span>{String(command.targetValue)}</span>
              <em>{command.reason}</em>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function FirmwareDeployPage({
  devices,
  selectedDeviceId,
  summary,
  onSelectDevice,
  onAssign,
  onCreateRelease,
  onNavigate
}: {
  devices: Dashboard["devices"];
  selectedDeviceId: string;
  summary: OtaDeviceSummary;
  onSelectDevice: (deviceId: string) => void;
  onAssign: (input: AssignOtaReleaseInput) => Promise<void>;
  onCreateRelease: (input: CreateFirmwareReleaseInput) => Promise<void>;
  onNavigate: (view: AppView) => void;
}) {
  const [selectedReleaseId, setSelectedReleaseId] = useState(summary.releases[0]?.releaseId ?? "");
  const [releaseVersion, setReleaseVersion] = useState("");
  const [artifactUrl, setArtifactUrl] = useState("");
  const [releaseNotes, setReleaseNotes] = useState("OTA package published from ops dashboard");
  const [busy, setBusy] = useState<"assign" | "create" | null>(null);
  const selectedDevice = devices.find((device) => device.deviceId === selectedDeviceId) ?? devices[0] ?? null;

  useEffect(() => {
    if (!summary.releases.some((release) => release.releaseId === selectedReleaseId)) {
      setSelectedReleaseId(summary.releases[0]?.releaseId ?? "");
    }
  }, [selectedReleaseId, summary.releases]);

  async function handleAssign() {
    if (!selectedReleaseId) {
      return;
    }

    setBusy("assign");
    try {
      await onAssign({ releaseId: selectedReleaseId });
    } finally {
      setBusy(null);
    }
  }

  async function handleCreateRelease() {
    if (!releaseVersion || !artifactUrl) {
      return;
    }

    setBusy("create");
    try {
      await onCreateRelease({
        profileKey: selectedDevice?.profileKey ?? "deye_hybrid_1p_lv",
        version: releaseVersion,
        artifactUrl,
        checksum: null,
        notes: releaseNotes,
        channel: summary.channel,
        mandatory: false
      });
      setReleaseVersion("");
      setArtifactUrl("");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="panel admin-page ota-panel">
      <div className="panel-header">
        <div>
          <p className="eyebrow">Firmware Operations</p>
          <h2>Deploy firmware update</h2>
        </div>
        <button type="button" className="ghost-link-button" onClick={() => onNavigate("admin")}>
          Back to admin
        </button>
      </div>

      <div className="admin-page-grid firmware-page-grid">
        <article className="admin-card admin-page-summary">
          <h3>Target device</h3>
          <label className="reason-field">
            <span>Gateway</span>
            <select value={selectedDeviceId} onChange={(event) => onSelectDevice(event.target.value)}>
              {devices.map((device) => (
                <option key={device.deviceId} value={device.deviceId}>
                  {device.label} · {device.profileKey} · {device.status}
                </option>
              ))}
            </select>
          </label>

          <div className="admin-grid firmware-stat-grid">
            <article className="admin-card firmware-stat-card">
              <h3>Current version</h3>
              <strong>{summary.currentVersion}</strong>
              <p className="chart-description">Reported by the ESP32 edge agent.</p>
            </article>
            <article className="admin-card firmware-stat-card">
              <h3>OTA channel</h3>
              <strong>{summary.channel}</strong>
              <p className="chart-description">New releases default to this rollout channel.</p>
            </article>
            <article className="admin-card firmware-stat-card">
              <h3>Deployments</h3>
              <strong>{summary.deployments.length}</strong>
              <p className="chart-description">Historical installs and pending assignments.</p>
            </article>
          </div>

          <p className="chart-description">
            Queue releases for the selected gateway, then let the ESP32 local agent check, download, and report install status back
            to this service.
          </p>
        </article>

        <div className="ota-grid">
          <article className="ota-card">
            <h3>Assign existing release</h3>
            <select value={selectedReleaseId} onChange={(event) => setSelectedReleaseId(event.target.value)}>
              {summary.releases.map((release) => (
                <option key={release.releaseId} value={release.releaseId}>
                  {release.version} · {release.channel} · {release.status}
                </option>
              ))}
            </select>
            <button type="button" className="chip chip-active ota-action" disabled={!selectedReleaseId || busy !== null} onClick={handleAssign}>
              {busy === "assign" ? "Assigning..." : "Assign To Device"}
            </button>
          </article>

          <article className="ota-card">
            <h3>Create new release</h3>
            <input placeholder="0.2.1" value={releaseVersion} onChange={(event) => setReleaseVersion(event.target.value)} />
            <input
              placeholder="https://downloads.example.com/firmware/deye-edge-agent.bin"
              value={artifactUrl}
              onChange={(event) => setArtifactUrl(event.target.value)}
            />
            <input placeholder="Release notes" value={releaseNotes} onChange={(event) => setReleaseNotes(event.target.value)} />
            <button type="button" className="chip chip-active ota-action" disabled={busy !== null || !releaseVersion || !artifactUrl} onClick={handleCreateRelease}>
              {busy === "create" ? "Publishing..." : "Publish Release"}
            </button>
          </article>

          <article className="ota-card">
            <h3>Release registry</h3>
            <ul className="history-list">
              {summary.releases.map((release: FirmwareRelease) => (
                <li key={release.releaseId}>
                  <strong>{release.version}</strong>
                  <span>{release.status}</span>
                  <em>{release.notes}</em>
                </li>
              ))}
            </ul>
          </article>

          <article className="ota-card">
            <h3>Device deployments</h3>
            <ul className="history-list">
              {summary.deployments.map((deployment) => (
                <li key={deployment.deploymentId}>
                  <strong>{deployment.targetVersion}</strong>
                  <span>{deployment.status}</span>
                  <em>{deployment.lastError ?? "Awaiting device check-in"}</em>
                </li>
              ))}
            </ul>
          </article>
        </div>
      </div>
    </section>
  );
}

function AuthScreen({
  busy,
  error,
  googleReady,
  onLogin,
  onRegister,
  onGoogleLogin
}: {
  busy: boolean;
  error: string | null;
  googleReady: boolean;
  onLogin: (input: { email: string; password: string }) => Promise<void>;
  onRegister: (input: { email: string; password: string; displayName: string }) => Promise<void>;
  onGoogleLogin: (credential: string) => Promise<void>;
}) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [displayName, setDisplayName] = useState("Solar Admin");
  const [email, setEmail] = useState("admin@example.com");
  const [password, setPassword] = useState("password123");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mode === "login") {
      await onLogin({ email, password });
      return;
    }

    await onRegister({ email, password, displayName });
  }

  return (
    <main className="shell auth-shell">
      <div className="ambient-orb ambient-orb-a" aria-hidden="true" />
      <div className="ambient-orb ambient-orb-b" aria-hidden="true" />
      <section className="auth-card panel">
        <p className="eyebrow shell-eyebrow">Standalone Service Dashboard</p>
        <h1>{mode === "login" ? "Sign in to Solar Ops" : "Create your operator account"}</h1>
        <p className="auth-copy">Use email/password today, or connect with Google when a client ID is configured.</p>

        <div className="history-tabs auth-tabs">
          <button type="button" className={mode === "login" ? "history-tab history-tab-active" : "history-tab"} onClick={() => setMode("login")}>
            Email Login
          </button>
          <button type="button" className={mode === "register" ? "history-tab history-tab-active" : "history-tab"} onClick={() => setMode("register")}>
            Register
          </button>
        </div>

        <form className="auth-form" onSubmit={handleSubmit}>
          {mode === "register" ? (
            <label className="reason-field">
              <span>Display name</span>
              <input value={displayName} onChange={(event) => setDisplayName(event.target.value)} />
            </label>
          ) : null}
          <label className="reason-field">
            <span>Email</span>
            <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
          </label>
          <label className="reason-field">
            <span>Password</span>
            <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} />
          </label>

          <button type="submit" className="chip chip-active auth-submit" disabled={busy}>
            {busy ? "Working..." : mode === "login" ? "Sign In" : "Create Account"}
          </button>
        </form>

        <div className="auth-divider"><span>or</span></div>

        {googleReady ? <GoogleLoginButton clientId={GOOGLE_CLIENT_ID} busy={busy} onCredential={onGoogleLogin} /> : <GoogleLoginButton clientId="" busy={busy} onCredential={onGoogleLogin} />}

        {error ? <p className="auth-error">Authentication failed: {error}</p> : null}
      </section>
    </main>
  );
}

function DashboardOpsBar({
  session,
  selectedSiteId,
  onSelectSite,
  onNavigate,
  onLogout
}: {
  session: AuthSession;
  selectedSiteId: string | null;
  onSelectSite: (siteId: string) => void;
  onNavigate: (view: AppView) => void;
  onLogout: () => Promise<void>;
}) {
  return (
    <section className="panel admin-panel dashboard-ops-panel">
      <div className="panel-header">
        <div>
          <p className="eyebrow">Operations</p>
          <h2>{session.user.displayName}</h2>
        </div>
        <div className="dashboard-ops-actions">
          <button type="button" className="chip" onClick={() => onNavigate("admin")}>
            Open Admin
          </button>
          <button type="button" className="ghost-link-button" onClick={onLogout}>
            Sign out
          </button>
        </div>
      </div>

      <div className="admin-grid">
        <article className="admin-card">
          <h3>Site Switcher</h3>
          <select value={selectedSiteId ?? ""} onChange={(event) => onSelectSite(event.target.value)}>
            {session.sites.map((site) => (
              <option key={site.siteId} value={site.siteId}>
                {site.name} · {site.timezone}
              </option>
            ))}
          </select>
          <p className="chart-description">Accessible sites: {session.sites.length}. Current provider: {session.user.provider}.</p>
        </article>

        <article className="admin-card">
          <h3>Workspace Access</h3>
          <p className="chart-description">Admin features such as tenant onboarding and site creation now live on a dedicated page.</p>
          <div className="admin-badges">
            {session.memberships.map((membership) => (
              <span key={membership.tenantId} className="status-badge status-online">
                {membership.role} · {membership.tenantId}
              </span>
            ))}
          </div>
        </article>
      </div>
    </section>
  );
}

function AdminConsoleBar({
  session,
  selectedSiteId,
  onSelectSite,
  currentView,
  onNavigate,
  onLogout
}: {
  session: AuthSession;
  selectedSiteId: string | null;
  onSelectSite: (siteId: string) => void;
  currentView: AppView;
  onNavigate: (view: AppView) => void;
  onLogout: () => Promise<void>;
}) {
  return (
    <section className="panel admin-panel">
      <div className="panel-header">
        <div>
          <p className="eyebrow">Admin Console</p>
          <h2>{session.user.displayName}</h2>
        </div>
        <button type="button" className="ghost-link-button" onClick={onLogout}>
          Sign out
        </button>
      </div>

      <div className="admin-grid">
        <article className="admin-card">
          <h3>Site Switcher</h3>
          <select value={selectedSiteId ?? ""} onChange={(event) => onSelectSite(event.target.value)}>
            {session.sites.map((site) => (
              <option key={site.siteId} value={site.siteId}>
                {site.name} · {site.timezone}
              </option>
            ))}
          </select>
          <p className="chart-description">Accessible sites: {session.sites.length}. Current provider: {session.user.provider}.</p>
        </article>

        <article className="admin-card">
          <h3>Workspace</h3>
          <div className="admin-nav">
            <button type="button" className={currentView === "dashboard" ? "chip chip-active" : "chip"} onClick={() => onNavigate("dashboard")}>
              Dashboard
            </button>
            <button type="button" className={currentView === "admin" ? "chip chip-active" : "chip"} onClick={() => onNavigate("admin")}>
              Admin Home
            </button>
            <button type="button" className={currentView === "admin-create-tenant" ? "chip chip-active" : "chip"} onClick={() => onNavigate("admin-create-tenant")}>
              Create Tenant
            </button>
            <button type="button" className={currentView === "admin-create-site" ? "chip chip-active" : "chip"} onClick={() => onNavigate("admin-create-site")}>
              Create Site
            </button>
            <button type="button" className={currentView === "admin-claim-device" ? "chip chip-active" : "chip"} onClick={() => onNavigate("admin-claim-device")}>
              Claim Device
            </button>
            <button type="button" className={currentView === "admin-firmware" ? "chip chip-active" : "chip"} onClick={() => onNavigate("admin-firmware")}>
              Firmware Deploy
            </button>
          </div>
          <p className="chart-description">Use dedicated setup pages for tenant onboarding, site creation, and firmware rollout operations.</p>
        </article>

        <article className="admin-card">
          <h3>Membership Snapshot</h3>
          <p className="chart-description">Tenants: {session.tenants.length}. Sites: {session.sites.length}. Signed in as {session.user.email}.</p>
          <div className="admin-badges">
            {session.memberships.map((membership) => (
              <span key={membership.tenantId} className="status-badge status-online">
                {membership.role} · {membership.tenantId}
              </span>
            ))}
          </div>
        </article>
      </div>
    </section>
  );
}

function TenantCreatePage({
  session,
  onCreateTenant,
  onNavigate
}: {
  session: AuthSession;
  onCreateTenant: (input: { name: string }) => Promise<void>;
  onNavigate: (view: AppView) => void;
}) {
  const [tenantName, setTenantName] = useState("New Solar Tenant");
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      await onCreateTenant({ name: tenantName });
      setTenantName("New Solar Tenant");
      onNavigate("admin-create-site");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel admin-page">
      <div className="panel-header">
        <div>
          <p className="eyebrow">Tenant Setup</p>
          <h2>Create tenant</h2>
        </div>
        <button type="button" className="ghost-link-button" onClick={() => onNavigate("admin")}>
          Back to admin
        </button>
      </div>

      <div className="admin-page-grid">
        <form className="auth-form admin-page-form" onSubmit={handleSubmit}>
          <label className="reason-field">
            <span>Tenant name</span>
            <input value={tenantName} onChange={(event) => setTenantName(event.target.value)} />
          </label>
          <button type="submit" className="chip chip-active" disabled={busy}>
            {busy ? "Creating..." : "Add Tenant"}
          </button>
        </form>

        <article className="admin-card admin-page-summary">
          <h3>Existing tenants</h3>
          <ul className="history-list">
            {session.tenants.map((tenant) => (
              <li key={tenant.tenantId}>
                <strong>{tenant.name}</strong>
                <span>{tenant.tenantId}</span>
                <em>{new Date(tenant.createdAt).toLocaleDateString()}</em>
              </li>
            ))}
          </ul>
        </article>
      </div>
    </section>
  );
}

function SiteCreatePage({
  session,
  onCreateSite,
  onNavigate
}: {
  session: AuthSession;
  onCreateSite: (input: { tenantId: string; name: string; timezone: string }) => Promise<void>;
  onNavigate: (view: AppView) => void;
}) {
  const [siteName, setSiteName] = useState("New Bangkok Site");
  const [tenantId, setTenantId] = useState(session.tenants[0]?.tenantId ?? "");
  const [timezone, setTimezone] = useState("Asia/Bangkok");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!session.tenants.some((tenant) => tenant.tenantId === tenantId)) {
      setTenantId(session.tenants[0]?.tenantId ?? "");
    }
  }, [session.tenants, tenantId]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!tenantId) {
      return;
    }

    setBusy(true);
    try {
      await onCreateSite({ tenantId, name: siteName, timezone });
      setSiteName("New Bangkok Site");
      onNavigate("dashboard");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel admin-page">
      <div className="panel-header">
        <div>
          <p className="eyebrow">Site Setup</p>
          <h2>Create site</h2>
        </div>
        <button type="button" className="ghost-link-button" onClick={() => onNavigate("admin")}>
          Back to admin
        </button>
      </div>

      <div className="admin-page-grid">
        <form className="auth-form admin-page-form" onSubmit={handleSubmit}>
          <label className="reason-field">
            <span>Tenant</span>
            <select value={tenantId} onChange={(event) => setTenantId(event.target.value)}>
              {session.tenants.map((tenant) => (
                <option key={tenant.tenantId} value={tenant.tenantId}>
                  {tenant.name}
                </option>
              ))}
            </select>
          </label>
          <label className="reason-field">
            <span>Site name</span>
            <input value={siteName} onChange={(event) => setSiteName(event.target.value)} />
          </label>
          <label className="reason-field">
            <span>Timezone</span>
            <input value={timezone} onChange={(event) => setTimezone(event.target.value)} />
          </label>
          <button type="submit" className="chip chip-active" disabled={busy || !tenantId}>
            {busy ? "Creating..." : "Add Site"}
          </button>
        </form>

        <article className="admin-card admin-page-summary">
          <h3>Existing sites</h3>
          <ul className="history-list">
            {session.sites.map((site) => (
              <li key={site.siteId}>
                <strong>{site.name}</strong>
                <span>{site.tenantId}</span>
                <em>{site.timezone}</em>
              </li>
            ))}
          </ul>
        </article>
      </div>
    </section>
  );
}

function ClaimDevicePage({
  session,
  claims,
  onCreateClaim,
  onCancelClaim,
  onSelectSite,
  onNavigate
}: {
  session: AuthSession;
  claims: DeviceClaim[];
  onCreateClaim: (input: CreateDeviceClaimInput) => Promise<DeviceClaim>;
  onCancelClaim: (claimId: string) => Promise<void>;
  onSelectSite: (siteId: string) => void;
  onNavigate: (view: AppView) => void;
}) {
  const [siteId, setSiteId] = useState(session.sites[0]?.siteId ?? "");
  const [deviceId, setDeviceId] = useState("deye-gateway-03");
  const [profileKey, setProfileKey] = useState("deye_hybrid_1p_lv");
  const [displayName, setDisplayName] = useState("Installer Gateway");
  const [expiresInHours, setExpiresInHours] = useState(72);
  const [busy, setBusy] = useState(false);
  const [cancelBusyClaimId, setCancelBusyClaimId] = useState<string | null>(null);
  const [lastClaim, setLastClaim] = useState<DeviceClaim | null>(null);

  useEffect(() => {
    if (!session.sites.some((site) => site.siteId === siteId)) {
      setSiteId(session.sites[0]?.siteId ?? "");
    }
  }, [session.sites, siteId]);

  const visibleClaims = useMemo(() => claims.filter((claim) => claim.siteId === siteId), [claims, siteId]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!siteId) {
      return;
    }

    setBusy(true);
    try {
      const claim = await onCreateClaim({
        siteId,
        deviceId,
        profileKey,
        displayName,
        expiresInHours
      });
      setLastClaim(claim);
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelClaim(claimId: string) {
    setCancelBusyClaimId(claimId);
    try {
      await onCancelClaim(claimId);
      if (lastClaim?.claimId === claimId) {
        setLastClaim(null);
      }
    } finally {
      setCancelBusyClaimId(null);
    }
  }

  return (
    <section className="panel admin-page">
      <div className="panel-header">
        <div>
          <p className="eyebrow">Provisioning</p>
          <h2>Claim device</h2>
        </div>
        <button type="button" className="ghost-link-button" onClick={() => onNavigate("admin")}>
          Back to admin
        </button>
      </div>

      <div className="admin-page-grid claim-page-grid">
        <form className="auth-form admin-page-form" onSubmit={handleSubmit}>
          <label className="reason-field">
            <span>Site</span>
            <select
              value={siteId}
              onChange={(event) => {
                setSiteId(event.target.value);
                onSelectSite(event.target.value);
              }}
            >
              {session.sites.map((site) => (
                <option key={site.siteId} value={site.siteId}>
                  {site.name} · {site.timezone}
                </option>
              ))}
            </select>
          </label>

          <label className="reason-field">
            <span>Device ID</span>
            <input value={deviceId} onChange={(event) => setDeviceId(event.target.value)} />
          </label>

          <label className="reason-field">
            <span>Profile key</span>
            <input value={profileKey} onChange={(event) => setProfileKey(event.target.value)} />
          </label>

          <label className="reason-field">
            <span>Display name</span>
            <input value={displayName} onChange={(event) => setDisplayName(event.target.value)} />
          </label>

          <label className="reason-field">
            <span>Claim expiry</span>
            <select value={expiresInHours} onChange={(event) => setExpiresInHours(Number(event.target.value))}>
              <option value={24}>24 hours</option>
              <option value={72}>72 hours</option>
              <option value={168}>7 days</option>
            </select>
          </label>

          <button type="submit" className="chip chip-active" disabled={busy || !siteId}>
            {busy ? "Generating..." : "Generate Claim Code"}
          </button>

          {lastClaim ? (
            <article className="admin-card claim-result-card">
              <h3>Installer handoff</h3>
              <div className="claim-code-block">{lastClaim.claimCode}</div>
              <p className="chart-description">
                1. Power on the ESP32 and join its setup Wi-Fi.
                <br />
                2. Open the local web page and enter Wi-Fi plus the cloud base URL.
                <br />
                3. Paste this claim code and press <strong>Claim Device</strong>.
              </p>
              <p className="chart-description">This claim expires on {formatClaimTimestamp(lastClaim.expiresAt)}.</p>
            </article>
          ) : null}
        </form>

        <article className="admin-card admin-page-summary">
          <h3>Site claim queue</h3>
          <ul className="history-list">
            {visibleClaims.length === 0 ? <li>No claim codes created for this site yet.</li> : null}
            {visibleClaims.map((claim) => (
              <li key={claim.claimId}>
                <div className="claim-queue-row">
                  <div className="claim-queue-copy">
                    <strong>{claim.displayName}</strong>
                    <span>
                      {claim.status} · {claim.claimCode}
                    </span>
                    <em>
                      {claim.deviceId} · expires {formatClaimTimestamp(claim.expiresAt)}
                    </em>
                  </div>
                  <button
                    type="button"
                    className="ghost-link-button"
                    onClick={() => handleCancelClaim(claim.claimId)}
                    disabled={claim.status !== "pending" || cancelBusyClaimId === claim.claimId}
                    aria-label={`Cancel claim ${claim.deviceId}`}
                  >
                    {cancelBusyClaimId === claim.claimId ? "Cancelling..." : "Cancel"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </article>

        {lastClaim ? <ClaimQrCard claim={lastClaim} /> : null}
      </div>
    </section>
  );
}

export function App() {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [currentView, setCurrentView] = useState<AppView>(() => appViewFromHash(window.location.hash));
  const installerSetupPayload = useMemo(() => installerSetupPayloadFromHash(window.location.hash), [currentView]);
  const [selectedSiteId, setSelectedSiteId] = useState<string | null>(null);
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [deviceState, setDeviceState] = useState<DeviceState | null>(null);
  const [commands, setCommands] = useState<Command[]>([]);
  const [otaSummary, setOtaSummary] = useState<OtaDeviceSummary | null>(null);
  const [selectedOtaDeviceId, setSelectedOtaDeviceId] = useState<string | null>(null);
  const [deviceClaims, setDeviceClaims] = useState<DeviceClaim[]>([]);
  const [historyCharts, setHistoryCharts] = useState<MetricSeries[]>([]);
  const [historyAnchorDate, setHistoryAnchorDate] = useState<HistoryAnchorDate>(todayAnchorDate);
  const [historyCategory, setHistoryCategory] = useState<MetricSeries["category"]>("flow");
  const [historyResolution, setHistoryResolution] = useState<HistoryResolution>("5m");
  const [historyLoading, setHistoryLoading] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const historyWindow = DEFAULT_HISTORY_WINDOW;

  async function reload(siteId = selectedSiteId) {
    if (!siteId) {
      setDashboard(null);
      setDeviceState(null);
      setCommands([]);
      setOtaSummary(null);
      setSelectedOtaDeviceId(null);
      setDeviceClaims([]);
      return;
    }

    const nextDashboard = await getDashboard(siteId);
    const primaryDeviceId = nextDashboard.devices[0]?.deviceId ?? null;
    const nextOtaDeviceId =
      (selectedOtaDeviceId && nextDashboard.devices.some((device) => device.deviceId === selectedOtaDeviceId) ? selectedOtaDeviceId : null) ??
      primaryDeviceId;

    setDashboard(nextDashboard);

    if (!primaryDeviceId) {
      setDeviceState(null);
      setCommands([]);
      setOtaSummary(null);
      setSelectedOtaDeviceId(null);
      setHistoryCharts([]);
      setDeviceClaims([]);
      return;
    }

    const [nextDeviceState, nextCommands, nextOtaSummary] = await Promise.all([
      getDeviceState(primaryDeviceId),
      getDeviceCommands(primaryDeviceId),
      nextOtaDeviceId ? getDeviceOtaSummary(nextOtaDeviceId) : Promise.resolve(null)
    ]);

    setDeviceState(nextDeviceState);
    setCommands(nextCommands.commands);
    setOtaSummary(nextOtaSummary);
    setSelectedOtaDeviceId(nextOtaDeviceId);
  }

  async function reloadHistory(category: MetricSeries["category"], window: HistoryWindow, anchorDate: HistoryAnchorDate) {
    const primaryDeviceId = dashboard?.devices[0]?.deviceId ?? null;
    if (!primaryDeviceId) {
      setHistoryCharts([]);
      return;
    }

    setHistoryLoading(true);

    try {
      const payload = await getHistoricalSeries(primaryDeviceId, HISTORY_KEYS[category], window, anchorDate);
      setHistoryCharts(payload.series);
      setHistoryResolution(payload.resolution);
      setHistoryAnchorDate(payload.anchorDate);
    } finally {
      setHistoryLoading(false);
    }
  }

  useEffect(() => {
    const handleHashChange = () => setCurrentView(appViewFromHash(window.location.hash));
    window.addEventListener("hashchange", handleHashChange);

    return () => {
      window.removeEventListener("hashchange", handleHashChange);
    };
  }, []);

  useEffect(() => {
    getAuthSession()
      .then((nextSession) => {
        setSession(nextSession);
        setSelectedSiteId(nextSession.sites[0]?.siteId ?? null);
      })
      .catch(() => {
        setSession(null);
        setSelectedSiteId(null);
      })
      .finally(() => {
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    if (!session || !selectedSiteId) {
      setDashboard(null);
      setDeviceState(null);
      setCommands([]);
      setOtaSummary(null);
      setSelectedOtaDeviceId(null);
      setDeviceClaims([]);
      return;
    }

    reload(selectedSiteId).catch((nextError) => {
      setError(nextError instanceof Error ? nextError.message : "Unknown error");
    });
  }, [selectedSiteId, session]);

  useEffect(() => {
    if (!dashboard?.devices[0]?.deviceId) {
      return;
    }

    reloadHistory(historyCategory, historyWindow, historyAnchorDate).catch((nextError) => {
      setError(nextError instanceof Error ? nextError.message : "Unknown error");
    });
  }, [dashboard?.devices, historyAnchorDate, historyCategory, historyWindow]);

  useEffect(() => {
    if (!session || !selectedSiteId) {
      setDeviceClaims([]);
      return;
    }

    listDeviceClaims(selectedSiteId)
      .then((claims) => setDeviceClaims(claims))
      .catch((nextError) => {
        setError(nextError instanceof Error ? nextError.message : "Unknown error");
      });
  }, [selectedSiteId, session]);

  useEffect(() => {
    if (!selectedOtaDeviceId) {
      setOtaSummary(null);
      return;
    }

    getDeviceOtaSummary(selectedOtaDeviceId)
      .then((summary) => setOtaSummary(summary))
      .catch((nextError) => {
        setError(nextError instanceof Error ? nextError.message : "Unknown error");
      });
  }, [selectedOtaDeviceId]);

  async function refreshSession() {
    const nextSession = await getAuthSession();
    setSession(nextSession);
    setSelectedSiteId((current) => (current && nextSession.sites.some((site) => site.siteId === current) ? current : nextSession.sites[0]?.siteId ?? null));
    return nextSession;
  }

  function navigateTo(view: AppView) {
    setCurrentView(view);
    window.location.hash =
      view === "dashboard"
        ? ""
        : view === "installer-setup"
          ? "installer-setup"
        : view === "admin"
          ? "admin"
          : view === "admin-create-tenant"
            ? "admin/create-tenant"
            : view === "admin-create-site"
              ? "admin/create-site"
              : view === "admin-firmware"
                ? "admin/firmware"
                : "admin/claim-device";
  }

  function renderAdminWorkspace() {
    const firmwareDeviceId =
      (selectedOtaDeviceId && dashboard?.devices.some((device) => device.deviceId === selectedOtaDeviceId) ? selectedOtaDeviceId : null) ??
      dashboard?.devices[0]?.deviceId ??
      null;

    return (
      <>
        <AdminConsoleBar
          session={session}
          selectedSiteId={selectedSiteId}
          onSelectSite={setSelectedSiteId}
          currentView={currentView}
          onNavigate={navigateTo}
          onLogout={handleLogout}
        />
        {currentView === "admin-create-tenant" ? (
          <TenantCreatePage session={session} onCreateTenant={handleCreateTenant} onNavigate={navigateTo} />
        ) : currentView === "admin-create-site" ? (
          <SiteCreatePage session={session} onCreateSite={handleCreateSite} onNavigate={navigateTo} />
        ) : currentView === "admin-claim-device" ? (
          <ClaimDevicePage
            session={session}
            claims={deviceClaims}
            onCreateClaim={handleCreateDeviceClaim}
            onCancelClaim={handleCancelDeviceClaim}
            onSelectSite={setSelectedSiteId}
            onNavigate={navigateTo}
          />
        ) : currentView === "admin-firmware" && dashboard && otaSummary && firmwareDeviceId ? (
          <FirmwareDeployPage
            devices={dashboard.devices}
            selectedDeviceId={firmwareDeviceId}
            summary={otaSummary}
            onSelectDevice={setSelectedOtaDeviceId}
            onAssign={handleAssignOtaRelease}
            onCreateRelease={handleCreateFirmwareRelease}
            onNavigate={navigateTo}
          />
        ) : (
          <section className="panel admin-page">
            <div className="panel-header">
              <div>
                <p className="eyebrow">Admin Workspace</p>
                <h2>Tenant and site operations</h2>
              </div>
              <button type="button" className="ghost-link-button" onClick={() => navigateTo("dashboard")}>
                Back to dashboard
              </button>
            </div>

            <div className="admin-page-grid">
              <article className="admin-card admin-page-summary">
                <h3>Tenant onboarding</h3>
                <p className="chart-description">Create new customer tenants, then continue into site setup and device commissioning.</p>
                <button type="button" className="chip chip-active" onClick={() => navigateTo("admin-create-tenant")}>
                  Go to Create Tenant
                </button>
              </article>

              <article className="admin-card admin-page-summary">
                <h3>Site onboarding</h3>
                <p className="chart-description">Attach operational sites to a tenant before moving back to the monitoring dashboard.</p>
                <button type="button" className="chip chip-active" onClick={() => navigateTo("admin-create-site")}>
                  Go to Create Site
                </button>
              </article>

              <article className="admin-card admin-page-summary">
                <h3>Device claim</h3>
                <p className="chart-description">Generate claim codes for shipped ESP32 gateways so installers can bind them to a real site during setup.</p>
                <button type="button" className="chip chip-active" onClick={() => navigateTo("admin-claim-device")}>
                  Go to Claim Device
                </button>
              </article>

              <article className="admin-card admin-page-summary">
                <h3>Firmware deploy</h3>
                <p className="chart-description">Publish OTA releases and assign them to ESP32 gateways from a dedicated deployment workspace.</p>
                <button type="button" className="chip chip-active" onClick={() => navigateTo("admin-firmware")}>
                  Go to Firmware Deploy
                </button>
              </article>
            </div>
          </section>
        )}
      </>
    );
  }

  async function handleEmailLogin(input: { email: string; password: string }) {
    setAuthBusy(true);
    setError(null);
    try {
      const nextSession = await loginWithEmail(input);
      setSession(nextSession);
      setSelectedSiteId(nextSession.sites[0]?.siteId ?? null);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : "Unknown error");
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleEmailRegister(input: { email: string; password: string; displayName: string }) {
    setAuthBusy(true);
    setError(null);
    try {
      const nextSession = await registerWithEmail(input);
      setSession(nextSession);
      setSelectedSiteId(nextSession.sites[0]?.siteId ?? null);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : "Unknown error");
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleGoogleLogin(credential: string) {
    if (!credential) {
      setError("Google sign-in did not return a credential.");
      return;
    }

    setAuthBusy(true);
    setError(null);
    try {
      const nextSession = await loginWithGoogle(credential);
      setSession(nextSession);
      setSelectedSiteId(nextSession.sites[0]?.siteId ?? null);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : "Unknown error");
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleLogout() {
    await logout();
    setSession(null);
    setSelectedSiteId(null);
    setDashboard(null);
    setDeviceState(null);
    setCommands([]);
    setOtaSummary(null);
    setSelectedOtaDeviceId(null);
    setDeviceClaims([]);
    setHistoryCharts([]);
    setError(null);
  }

  async function handleCreateTenant(input: { name: string }) {
    await createTenant(input);
    await refreshSession();
  }

  async function handleCreateSite(input: { tenantId: string; name: string; timezone: string }) {
    const site = await createSite(input);
    const nextSession = await refreshSession();
    setSelectedSiteId(site.siteId || nextSession.sites[0]?.siteId || null);
  }

  async function handleCreateDeviceClaim(input: CreateDeviceClaimInput) {
    const claim = await createDeviceClaim(input);
    if (selectedSiteId === input.siteId) {
      const claims = await listDeviceClaims(input.siteId);
      setDeviceClaims(claims);
    }
    return claim;
  }

  async function handleCancelDeviceClaim(claimId: string) {
    const claim = await cancelDeviceClaim(claimId);
    if (selectedSiteId === claim.siteId) {
      const claims = await listDeviceClaims(claim.siteId);
      setDeviceClaims(claims);
    }
  }

  async function handleCreateCommand(input: CreateCommandInput) {
    const primaryDeviceId = dashboard?.devices[0]?.deviceId;
    if (!primaryDeviceId) {
      return;
    }

    await createDeviceCommand(primaryDeviceId, input);
    await reload();
    await reloadHistory(historyCategory, historyWindow, historyAnchorDate);
  }

  async function handleAssignOtaRelease(input: AssignOtaReleaseInput) {
    if (!selectedOtaDeviceId) {
      return;
    }

    await assignDeviceOtaRelease(selectedOtaDeviceId, input);
    const summary = await getDeviceOtaSummary(selectedOtaDeviceId);
    setOtaSummary(summary);
  }

  async function handleCreateFirmwareRelease(input: CreateFirmwareReleaseInput) {
    await createFirmwareRelease(input);
    if (selectedOtaDeviceId) {
      const summary = await getDeviceOtaSummary(selectedOtaDeviceId);
      setOtaSummary(summary);
      return;
    }

    await reload();
  }

  if (loading) {
    return <main className="shell loading">Loading fleet dashboard…</main>;
  }

  if (currentView === "installer-setup") {
    return <InstallerSetupPage payload={installerSetupPayload} />;
  }

  if (!session) {
    return (
      <AuthScreen
        busy={authBusy}
        error={error}
        googleReady={Boolean(GOOGLE_CLIENT_ID)}
        onLogin={handleEmailLogin}
        onRegister={handleEmailRegister}
        onGoogleLogin={handleGoogleLogin}
      />
    );
  }

  if (!selectedSiteId || !dashboard) {
    return (
      <main className="shell shell-dashboard">
        <section className="dashboard-frame">
          {currentView === "dashboard" ? (
            <>
              <DashboardOpsBar
                session={session}
                selectedSiteId={selectedSiteId}
                onSelectSite={setSelectedSiteId}
                onNavigate={navigateTo}
                onLogout={handleLogout}
              />
              <section className="panel">
                <div className="panel-header">
                  <div>
                    <p className="eyebrow">No Site Selected</p>
                    <h2>Create your first tenant and site</h2>
                  </div>
                </div>
                <p className="chart-description">Once a site exists, the dashboard will load for the selected tenant.</p>
              </section>
            </>
          ) : (
            renderAdminWorkspace()
          )}
        </section>
      </main>
    );
  }

  if (!deviceState) {
    return (
      <main className="shell shell-dashboard">
        <section className="dashboard-frame">
          {currentView === "dashboard" ? (
            <>
              <DashboardOpsBar
                session={session}
                selectedSiteId={selectedSiteId}
                onSelectSite={setSelectedSiteId}
                onNavigate={navigateTo}
                onLogout={handleLogout}
              />
              <section className="panel">
                <div className="panel-header">
                  <div>
                    <p className="eyebrow">Site Ready</p>
                    <h2>{dashboard.site.name}</h2>
                  </div>
                </div>
                <p className="chart-description">This site exists, but there are no devices attached yet. Add a gateway to start telemetry.</p>
              </section>
            </>
          ) : (
            renderAdminWorkspace()
          )}
        </section>
      </main>
    );
  }

  return (
    <main className="shell shell-dashboard">
      <div className="ambient-orb ambient-orb-a" aria-hidden="true" />
      <div className="ambient-orb ambient-orb-b" aria-hidden="true" />

      <section className="dashboard-frame">
        <header className="dashboard-topbar">
          <div>
            <p className="eyebrow shell-eyebrow">Standalone Service Dashboard</p>
            <h1>{dashboard.site.name}</h1>
          </div>
          <div className="hero-grid">
            {dashboard.highlights.map((highlight) => (
              <article key={highlight.title} className={`stat-card tone-${highlight.tone}`}>
                <span>{highlight.title}</span>
                <strong>{highlight.value}</strong>
              </article>
            ))}
          </div>
        </header>

        {currentView === "dashboard" ? (
          <>
            <DashboardOpsBar
              session={session}
              selectedSiteId={selectedSiteId}
              onSelectSite={setSelectedSiteId}
              onNavigate={navigateTo}
              onLogout={handleLogout}
            />
            <section className="dashboard-grid dashboard-grid-hero">
              <SiteSummaryCard dashboard={dashboard} />
              <MonitoringHeroCard dashboard={dashboard} />
            </section>

            <section className="dashboard-grid dashboard-grid-main">
              <div className="dashboard-column dashboard-column-left">
                <section className="panel overview-panel">
                  <div className="panel-header">
                    <div>
                      <p className="eyebrow summary-eyebrow">Site Power Flow</p>
                      <h2>Realtime energy posture</h2>
                    </div>
                    <span className={`status-badge status-${dashboard.site.status}`}>{dashboard.site.status}</span>
                  </div>

                  <PowerFlow
                    solarPowerW={dashboard.site.solarPowerW}
                    loadPowerW={dashboard.site.loadPowerW}
                    gridPowerW={dashboard.site.gridPowerW}
                    batteryPowerW={dashboard.site.batteryPowerW}
                  />
                </section>

                <LiveBalanceCard dashboard={dashboard} />

                <section className="device-strip">
                  {dashboard.devices.map((device) => (
                    <article className="device-card" key={device.deviceId}>
                      <div className="device-card-header">
                        <div>
                          <p>{device.label}</p>
                          <small>{device.profileKey}</small>
                        </div>
                        <span className={`status-dot status-${device.status}`}>{device.status}</span>
                      </div>
                      <dl>
                        <div>
                          <dt>Battery</dt>
                          <dd>{device.batterySocPct}%</dd>
                        </div>
                        <div>
                          <dt>PV</dt>
                          <dd>{formatNumber(device.solarPowerW, "W")}</dd>
                        </div>
                        <div>
                          <dt>Load</dt>
                          <dd>{formatNumber(device.loadPowerW, "W")}</dd>
                        </div>
                      </dl>
                    </article>
                  ))}
                </section>
              </div>

              <div className="dashboard-column dashboard-column-right">
                <HistoryExplorer
                  category={historyCategory}
                  window={historyWindow}
                  resolution={historyResolution}
                  anchorDate={historyAnchorDate}
                  charts={historyCharts}
                  loading={historyLoading}
                  onCategoryChange={setHistoryCategory}
                  onSelectDate={setHistoryAnchorDate}
                />

                <section className="dashboard-bottom-grid">
                  <DeviceOverviewCard state={deviceState} />
                  <ControlPanel state={deviceState} commands={commands} onCreateCommand={handleCreateCommand} />
                </section>

              </div>
            </section>
          </>
        ) : (
          renderAdminWorkspace()
        )}
      </section>
    </main>
  );
}
