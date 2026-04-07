import {
  type Command,
  type CreateCommandInput,
  type Dashboard,
  type DeviceState,
  type HistoryAnchorDate,
  type HistoryResolution,
  type HistoryWindow,
  type MetricSeries
} from "../../../../packages/contracts/src/index";

type ControlValue = string | boolean | number;

type ControlState = {
  key: string;
  value: ControlValue;
};

type DeviceRecord = {
  deviceId: string;
  siteId: string;
  profileKey: string;
  displayName: string;
  runningStatus: string;
  status: "online" | "offline" | "degraded";
  updatedAt: string;
  controlState: Record<string, ControlValue>;
  state: DeviceState;
  series: MetricSeries[];
  commands: Command[];
};

type SiteRecord = {
  tenantId: string;
  siteId: string;
  name: string;
  timezone: string;
  devices: DeviceRecord[];
};

export type AppStore = ReturnType<typeof createAppStore>;

const now = new Date();
const HISTORY_WINDOW_MINUTES: Record<HistoryWindow, number> = {
  "1h": 60,
  "6h": 360,
  "24h": 1440,
  "7d": 10080
};
const HISTORY_RESOLUTION_SECONDS: Record<HistoryWindow, number> = {
  "1h": 5,
  "6h": 30,
  "24h": 300,
  "7d": 3600
};
const HISTORY_RESOLUTION_LABEL: Record<HistoryWindow, HistoryResolution> = {
  "1h": "5s",
  "6h": "30s",
  "24h": "5m",
  "7d": "1h"
};
const POWER_PROFILE_METRIC_KEYS = new Set([
  "production.power_w",
  "pv.total.power_w",
  "generator.power_w",
  "inverter.grid_tied_power_w",
  "grid.power_w",
  "battery.power_w",
  "load.power_w",
  "battery.soc_pct"
]);

function isoMinutesAgo(minutesAgo: number) {
  return new Date(now.getTime() - minutesAgo * 60_000).toISOString();
}

function anchorDateToEndOfDay(anchorDate: HistoryAnchorDate) {
  return new Date(`${anchorDate}T23:55:00.000Z`);
}

function buildSeries(
  deviceId: string,
  metricKey: string,
  label: string,
  category: MetricSeries["category"],
  unit: string | null,
  values: number[]
): MetricSeries {
  const points = values.map((value, index) => ({
    timestamp: isoMinutesAgo(values.length - index),
    value
  }));

  return {
    deviceId,
    metricKey,
    label,
    category,
    unit,
    points
  };
}

function interpolateValues(values: number[], targetCount: number) {
  if (values.length === 0) {
    return [];
  }

  if (values.length === 1 || targetCount <= 1) {
    return [values[0]];
  }

  return Array.from({ length: targetCount }, (_, index) => {
    const position = (index / (targetCount - 1)) * (values.length - 1);
    const leftIndex = Math.floor(position);
    const rightIndex = Math.min(Math.ceil(position), values.length - 1);
    const ratio = position - leftIndex;
    const leftValue = values[leftIndex] ?? values[0];
    const rightValue = values[rightIndex] ?? values[values.length - 1];

    return leftValue + (rightValue - leftValue) * ratio;
  });
}

function withWindow(series: MetricSeries, window: HistoryWindow, anchorDate: HistoryAnchorDate): MetricSeries {
  const totalSeconds = HISTORY_WINDOW_MINUTES[window] * 60;
  const stepSeconds = HISTORY_RESOLUTION_SECONDS[window];
  const targetCount = Math.floor(totalSeconds / stepSeconds) + 1;
  const rawValues = series.points.map((point) => point.value);
  const values = interpolateValues(rawValues, targetCount);
  const anchorTime = anchorDateToEndOfDay(anchorDate).getTime();

  return {
    ...series,
    points: values.map((value, index) => ({
      timestamp: new Date(anchorTime - (targetCount - 1 - index) * stepSeconds * 1000).toISOString(),
      value: Number(value.toFixed(series.unit === "V" || series.unit === "°C" ? 2 : 0))
    }))
  };
}

function clampNumber(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function daylightCurve(hour: number, start: number, peak: number, end: number, amplitude: number) {
  if (hour <= start || hour >= end) {
    return 0;
  }

  if (hour <= peak) {
    const progress = (hour - start) / (peak - start);
    return amplitude * Math.pow(progress, 1.18);
  }

  const progress = (hour - peak) / (end - peak);
  return amplitude * (1 - Math.pow(progress, 1.08));
}

function gaussian(hour: number, center: number, width: number, amplitude: number) {
  const distance = (hour - center) / width;
  return amplitude * Math.exp(-(distance * distance));
}

function buildDailyPowerProfileValue(metricKey: string, progress: number) {
  const hour = progress * 24;
  const solarBase = daylightCurve(hour, 6.2, 10.9, 17.2, 6900);
  const afternoonSolar = daylightCurve(hour, 11.4, 14.7, 18.1, 1600);
  const cloudDip = gaussian(hour, 11.55, 0.22, 2800);
  const noonSpike = gaussian(hour, 12.95, 0.08, 5200);
  const lateSpike = gaussian(hour, 14.45, 0.12, 1900);
  const overnightLoad = 1200 + 450 * Math.abs(Math.sin((hour / 24) * Math.PI * 18));
  const liveLoad =
    overnightLoad +
    gaussian(hour, 8.7, 0.6, 650) +
    gaussian(hour, 13.8, 2.4, 3500) +
    gaussian(hour, 16.1, 0.55, 1100) +
    gaussian(hour, 20.7, 1.1, 1700);

  switch (metricKey) {
    case "production.power_w":
      return clampNumber(solarBase + afternoonSolar - cloudDip * 0.75 + noonSpike * 0.55 + lateSpike * 0.8, 0, 11800);
    case "pv.total.power_w":
      return clampNumber(solarBase + afternoonSolar - cloudDip + noonSpike * 0.1 + lateSpike * 0.6, 0, 9800);
    case "generator.power_w":
      return hour > 21.2 && hour < 21.35 ? 120 : 0;
    case "inverter.grid_tied_power_w":
      return clampNumber(
        solarBase * 0.08 +
          gaussian(hour, 9.0, 0.04, 6100) +
          gaussian(hour, 12.98, 0.06, 11300) +
          gaussian(hour, 14.45, 0.05, 6500) +
          gaussian(hour, 15.85, 0.08, 5400),
        0,
        11800
      );
    case "grid.power_w":
      return clampNumber(
        gaussian(hour, 12.95, 0.03, 950) +
          gaussian(hour, 14.1, 0.05, 620) +
          gaussian(hour, 16.4, 0.07, 280) +
          gaussian(hour, 21.0, 0.04, 340) -
          gaussian(hour, 7.2, 0.2, 220) +
          Math.sin(hour * 1.8) * 35,
        -650,
        1400
      );
    case "battery.power_w":
      return clampNumber(
        -gaussian(hour, 8.9, 1.1, 2400) -
          gaussian(hour, 10.2, 0.95, 5600) +
          gaussian(hour, 12.95, 0.04, 5800) +
          gaussian(hour, 15.95, 0.55, 3600) +
          gaussian(hour, 19.6, 1.4, 2800),
        -7200,
        6200
      );
    case "load.power_w":
      return clampNumber(liveLoad + gaussian(hour, 12.95, 0.06, 6800), 400, 11200);
    case "battery.soc_pct":
      if (hour < 5.8) {
        return 30;
      }

      if (hour < 8.8) {
        return 30 + ((hour - 5.8) / 3) * 18;
      }

      if (hour < 10.9) {
        return 48 + ((hour - 8.8) / 2.1) * 51;
      }

      if (hour < 15.3) {
        return 99;
      }

      if (hour < 17.1) {
        return 99 - ((hour - 15.3) / 1.8) * 10;
      }

      if (hour < 22.2) {
        return 89 - ((hour - 17.1) / 5.1) * 59;
      }

      return 30;
    default:
      return 0;
  }
}

function buildDailyPowerProfileSeries(series: MetricSeries, anchorDate: HistoryAnchorDate): MetricSeries {
  const targetCount = Math.floor((HISTORY_WINDOW_MINUTES["24h"] * 60) / HISTORY_RESOLUTION_SECONDS["24h"]) + 1;
  const anchorTime = anchorDateToEndOfDay(anchorDate).getTime();

  return {
    ...series,
    points: Array.from({ length: targetCount }, (_, index) => {
      const progress = index / (targetCount - 1);
      const value = buildDailyPowerProfileValue(series.metricKey, progress);

      return {
        timestamp: new Date(anchorTime - (targetCount - 1 - index) * HISTORY_RESOLUTION_SECONDS["24h"] * 1000).toISOString(),
        value: Number(value.toFixed(series.unit === "V" || series.unit === "°C" ? 2 : 0))
      };
    })
  };
}

function metricValue(device: DeviceState, key: string) {
  const metric = device.metrics.find((entry) => entry.key === key);
  return metric?.value;
}

function controlDefinition(control: ControlState) {
  switch (control.key) {
    case "work_mode.system":
      return {
        key: control.key,
        value: control.value,
        label: "System Work Mode",
        description: "Primary export policy mirrored from inverter work mode control.",
        input: "select" as const,
        options: [
          { value: "Selling First", label: "Selling First" },
          { value: "Zero Export To Load", label: "Zero Export To Load" },
          { value: "Zero Export To CT", label: "Zero Export To CT" }
        ]
      };
    case "battery.grid_charging_enabled":
      return {
        key: control.key,
        value: control.value,
        label: "Battery Grid Charging",
        description: "Allow the inverter to charge the battery from the grid.",
        input: "toggle" as const
      };
    default:
      return {
        key: control.key,
        value: control.value,
        label: control.key,
        description: "Unsupported control definition",
        input: "number" as const
      };
  }
}

function createDeviceRecord(
  params: Pick<DeviceRecord, "deviceId" | "siteId" | "profileKey" | "displayName" | "runningStatus" | "status"> & {
    metrics: DeviceState["metrics"];
    controlState: Record<string, ControlValue>;
    series: MetricSeries[];
  }
): DeviceRecord {
  const updatedAt = now.toISOString();
  const controls = Object.entries(params.controlState).map(([key, value]) => {
    const definition = controlDefinition({ key, value });
    return {
      key: definition.key,
      label: definition.label,
      description: definition.description,
      input: definition.input,
      currentValue: definition.value,
      options: definition.options
    };
  });

  return {
    deviceId: params.deviceId,
    siteId: params.siteId,
    profileKey: params.profileKey,
    displayName: params.displayName,
    runningStatus: params.runningStatus,
    status: params.status,
    updatedAt,
    controlState: params.controlState,
    series: params.series,
    commands: [],
    state: {
      deviceId: params.deviceId,
      siteId: params.siteId,
      profileKey: params.profileKey,
      displayName: params.displayName,
      status: params.status,
      updatedAt,
      metrics: params.metrics,
      controls
    }
  };
}

function seedSite(): SiteRecord {
  const siteId = "site-bangkok-demo";
  const tenantId = "tenant-solar-ops";

  const gatewayA = createDeviceRecord({
    deviceId: "deye-gateway-01",
    siteId,
    profileKey: "deye_hybrid_1p_lv",
    displayName: "Inverter House A",
    runningStatus: "normal",
    status: "online",
    controlState: {
      "work_mode.system": "Zero Export To Load",
      "battery.grid_charging_enabled": true
    },
    metrics: [
      { key: "battery.soc_pct", label: "Battery SoC", unit: "%", kind: "number", value: 78, quality: "good", updatedAt: now.toISOString() },
      { key: "battery.power_w", label: "Battery Power", unit: "W", kind: "number", value: -840, quality: "good", updatedAt: now.toISOString() },
      { key: "battery.voltage_v", label: "Battery Voltage", unit: "V", kind: "number", value: 52.61, quality: "good", updatedAt: now.toISOString() },
      { key: "inverter.ac_temperature_c", label: "AC Temperature", unit: "°C", kind: "number", value: 41.2, quality: "good", updatedAt: now.toISOString() },
      { key: "inverter.dc_temperature_c", label: "DC Temperature", unit: "°C", kind: "number", value: 39.8, quality: "good", updatedAt: now.toISOString() },
      { key: "grid.power_w", label: "Grid Power", unit: "W", kind: "number", value: -520, quality: "good", updatedAt: now.toISOString() },
      { key: "grid.voltage_v", label: "Grid Voltage", unit: "V", kind: "number", value: 230.4, quality: "good", updatedAt: now.toISOString() },
      { key: "load.power_w", label: "Load Power", unit: "W", kind: "number", value: 1840, quality: "good", updatedAt: now.toISOString() },
      { key: "pv.1.power_w", label: "PV1 Power", unit: "W", kind: "number", value: 1360, quality: "good", updatedAt: now.toISOString() },
      { key: "pv.1.voltage_v", label: "PV1 Voltage", unit: "V", kind: "number", value: 356.4, quality: "good", updatedAt: now.toISOString() },
      { key: "pv.2.power_w", label: "PV2 Power", unit: "W", kind: "number", value: 620, quality: "good", updatedAt: now.toISOString() },
      { key: "pv.2.voltage_v", label: "PV2 Voltage", unit: "V", kind: "number", value: 344.8, quality: "good", updatedAt: now.toISOString() },
      { key: "generator.running", label: "Generator Running", unit: null, kind: "boolean", value: false, quality: "good", updatedAt: now.toISOString() },
      { key: "device.running_status", label: "Running Status", unit: null, kind: "string", value: "normal", quality: "good", updatedAt: now.toISOString() }
    ],
    series: [
      buildSeries("deye-gateway-01", "production.power_w", "Production", "flow", "W", [1120, 1200, 1290, 1410, 1550, 1660, 1770, 1885, 1975, 2050, 2010, 2040]),
      buildSeries("deye-gateway-01", "pv.total.power_w", "Solar Production", "flow", "W", [1100, 1180, 1240, 1380, 1490, 1600, 1715, 1825, 1910, 1980, 1935, 1980]),
      buildSeries("deye-gateway-01", "generator.power_w", "Generator", "flow", "W", [0, 0, 0, 0, 0, 0, 0, 120, 0, 0, 0, 0]),
      buildSeries("deye-gateway-01", "inverter.grid_tied_power_w", "Grid-Tied Inverter Power", "flow", "W", [980, 1050, 1110, 1260, 1380, 1490, 1650, 1760, 1860, 1930, 1880, 1900]),
      buildSeries("deye-gateway-01", "grid.power_w", "Grid Import / Export", "flow", "W", [-120, -80, -240, -310, -460, -520, -480, -410, -520, -530, -515, -520]),
      buildSeries("deye-gateway-01", "battery.power_w", "Battery Power", "flow", "W", [-150, -280, -460, -520, -610, -720, -840, -690, -420, -300, -260, -220]),
      buildSeries("deye-gateway-01", "load.power_w", "Load Consumption", "flow", "W", [1420, 1380, 1490, 1510, 1605, 1740, 1680, 1795, 1840, 1810, 1770, 1840]),
      buildSeries("deye-gateway-01", "battery.soc_pct", "Battery SoC", "battery", "%", [73, 73, 74, 74, 75, 75, 76, 76, 77, 77, 78, 78]),
      buildSeries("deye-gateway-01", "battery.voltage_v", "Battery Voltage", "battery", "V", [51.9, 52.0, 52.1, 52.2, 52.2, 52.3, 52.4, 52.4, 52.5, 52.5, 52.6, 52.61]),
      buildSeries("deye-gateway-01", "inverter.ac_temperature_c", "AC Temperature", "thermal", "°C", [36.5, 36.9, 37.4, 37.9, 38.5, 39.0, 39.5, 40.0, 40.6, 40.9, 41.0, 41.2]),
      buildSeries("deye-gateway-01", "inverter.dc_temperature_c", "DC Temperature", "thermal", "°C", [35.8, 36.2, 36.6, 37.0, 37.5, 38.0, 38.4, 38.8, 39.1, 39.3, 39.5, 39.8]),
      buildSeries("deye-gateway-01", "pv.1.voltage_v", "PV1 Voltage", "pv", "V", [330, 334, 338, 342, 346, 349, 351, 353, 355, 356, 356, 356.4]),
      buildSeries("deye-gateway-01", "pv.2.voltage_v", "PV2 Voltage", "pv", "V", [318, 322, 326, 329, 333, 336, 338, 340, 342, 343, 344, 344.8])
    ]
  });

  const gatewayB = createDeviceRecord({
    deviceId: "deye-gateway-02",
    siteId,
    profileKey: "deye_hybrid_1p_lv",
    displayName: "Workshop Roof",
    runningStatus: "normal",
    status: "degraded",
    controlState: {
      "work_mode.system": "Selling First",
      "battery.grid_charging_enabled": false
    },
    metrics: [
      { key: "battery.soc_pct", label: "Battery SoC", unit: "%", kind: "number", value: 46, quality: "good", updatedAt: now.toISOString() },
      { key: "battery.power_w", label: "Battery Power", unit: "W", kind: "number", value: 510, quality: "good", updatedAt: now.toISOString() },
      { key: "battery.voltage_v", label: "Battery Voltage", unit: "V", kind: "number", value: 50.92, quality: "good", updatedAt: now.toISOString() },
      { key: "inverter.ac_temperature_c", label: "AC Temperature", unit: "°C", kind: "number", value: 47.1, quality: "good", updatedAt: now.toISOString() },
      { key: "inverter.dc_temperature_c", label: "DC Temperature", unit: "°C", kind: "number", value: 44.6, quality: "good", updatedAt: now.toISOString() },
      { key: "grid.power_w", label: "Grid Power", unit: "W", kind: "number", value: 680, quality: "good", updatedAt: now.toISOString() },
      { key: "grid.voltage_v", label: "Grid Voltage", unit: "V", kind: "number", value: 228.8, quality: "good", updatedAt: now.toISOString() },
      { key: "load.power_w", label: "Load Power", unit: "W", kind: "number", value: 1130, quality: "good", updatedAt: now.toISOString() },
      { key: "pv.1.power_w", label: "PV1 Power", unit: "W", kind: "number", value: 240, quality: "good", updatedAt: now.toISOString() },
      { key: "pv.1.voltage_v", label: "PV1 Voltage", unit: "V", kind: "number", value: 303.6, quality: "good", updatedAt: now.toISOString() },
      { key: "pv.2.power_w", label: "PV2 Power", unit: "W", kind: "number", value: 130, quality: "good", updatedAt: now.toISOString() },
      { key: "pv.2.voltage_v", label: "PV2 Voltage", unit: "V", kind: "number", value: 296.1, quality: "good", updatedAt: now.toISOString() },
      { key: "generator.running", label: "Generator Running", unit: null, kind: "boolean", value: false, quality: "good", updatedAt: now.toISOString() },
      { key: "device.running_status", label: "Running Status", unit: null, kind: "string", value: "normal", quality: "good", updatedAt: now.toISOString() }
    ],
    series: [
      buildSeries("deye-gateway-02", "production.power_w", "Production", "flow", "W", [210, 225, 240, 250, 270, 290, 315, 340, 360, 385, 395, 405]),
      buildSeries("deye-gateway-02", "pv.total.power_w", "Solar Production", "flow", "W", [190, 200, 215, 225, 240, 260, 280, 310, 330, 350, 365, 370]),
      buildSeries("deye-gateway-02", "generator.power_w", "Generator", "flow", "W", [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
      buildSeries("deye-gateway-02", "inverter.grid_tied_power_w", "Grid-Tied Inverter Power", "flow", "W", [180, 195, 205, 218, 235, 255, 268, 290, 305, 318, 330, 340]),
      buildSeries("deye-gateway-02", "grid.power_w", "Grid Import / Export", "flow", "W", [980, 920, 850, 810, 760, 710, 690, 680, 660, 655, 670, 680]),
      buildSeries("deye-gateway-02", "battery.power_w", "Battery Power", "flow", "W", [160, 190, 230, 280, 320, 360, 400, 440, 470, 490, 500, 510]),
      buildSeries("deye-gateway-02", "load.power_w", "Load Consumption", "flow", "W", [920, 980, 1010, 1030, 1060, 1100, 1115, 1130, 1180, 1160, 1140, 1130]),
      buildSeries("deye-gateway-02", "battery.soc_pct", "Battery SoC", "battery", "%", [53, 53, 52, 51, 50, 49, 49, 48, 47, 47, 46, 46]),
      buildSeries("deye-gateway-02", "battery.voltage_v", "Battery Voltage", "battery", "V", [51.8, 51.7, 51.6, 51.5, 51.4, 51.3, 51.2, 51.1, 51.0, 50.98, 50.95, 50.92]),
      buildSeries("deye-gateway-02", "inverter.ac_temperature_c", "AC Temperature", "thermal", "°C", [42.0, 42.3, 42.8, 43.5, 44.1, 44.8, 45.1, 45.5, 46.0, 46.3, 46.8, 47.1]),
      buildSeries("deye-gateway-02", "inverter.dc_temperature_c", "DC Temperature", "thermal", "°C", [39.2, 39.6, 40.0, 40.6, 41.0, 41.7, 42.1, 42.8, 43.1, 43.7, 44.1, 44.6]),
      buildSeries("deye-gateway-02", "pv.1.voltage_v", "PV1 Voltage", "pv", "V", [281, 284, 286, 289, 291, 294, 296, 298, 300, 301, 302, 303.6]),
      buildSeries("deye-gateway-02", "pv.2.voltage_v", "PV2 Voltage", "pv", "V", [270, 273, 276, 279, 282, 285, 287, 289, 291, 293, 294, 296.1])
    ]
  });

  return {
    tenantId,
    siteId,
    name: "Bangkok Pilot Fleet",
    timezone: "Asia/Bangkok",
    devices: [gatewayA, gatewayB]
  };
}

function computeDashboard(site: SiteRecord): Dashboard {
  const devices = site.devices.map((device) => ({
    deviceId: device.deviceId,
    label: device.displayName,
    profileKey: device.profileKey,
    status: device.status,
    runningStatus: String(metricValue(device.state, "device.running_status") ?? device.runningStatus),
    batterySocPct: Number(metricValue(device.state, "battery.soc_pct") ?? 0),
    solarPowerW: Number(metricValue(device.state, "pv.1.power_w") ?? 0) + Number(metricValue(device.state, "pv.2.power_w") ?? 0),
    loadPowerW: Number(metricValue(device.state, "load.power_w") ?? 0),
    gridPowerW: Number(metricValue(device.state, "grid.power_w") ?? 0),
    batteryPowerW: Number(metricValue(device.state, "battery.power_w") ?? 0),
    updatedAt: device.updatedAt
  }));

  const totalSolar = devices.reduce((sum, device) => sum + device.solarPowerW, 0);
  const totalLoad = devices.reduce((sum, device) => sum + device.loadPowerW, 0);
  const totalGrid = devices.reduce((sum, device) => sum + device.gridPowerW, 0);
  const batteryPower = devices.reduce((sum, device) => sum + device.batteryPowerW, 0);
  const batterySoc = devices.reduce((sum, device) => sum + device.batterySocPct, 0) / devices.length;
  const alertsOpen = devices.filter((device) => device.status !== "online").length;
  const status = alertsOpen > 0 ? "degraded" : "online";

  const primary = site.devices[0];
  const charts = primary ? primary.series : [];

  return {
    site: {
      siteId: site.siteId,
      tenantId: site.tenantId,
      name: site.name,
      timezone: site.timezone,
      status,
      solarPowerW: totalSolar,
      loadPowerW: totalLoad,
      gridPowerW: totalGrid,
      batteryPowerW: batteryPower,
      batterySocPct: Math.round(batterySoc),
      alertsOpen
    },
    devices,
    highlights: [
      { title: "PV Active", value: `${Math.round(totalSolar).toLocaleString()} W`, tone: "solar" },
      { title: "Battery Fleet", value: `${Math.round(batterySoc)}% avg`, tone: "battery" },
      { title: "Grid Flow", value: `${Math.round(totalGrid).toLocaleString()} W`, tone: "grid" },
      { title: "Site Load", value: `${Math.round(totalLoad).toLocaleString()} W`, tone: "load" }
    ],
    charts
  };
}

export function createAppStore() {
  const site = seedSite();

  function findDevice(deviceId: string) {
    return site.devices.find((device) => device.deviceId === deviceId) ?? null;
  }

  function updateControlState(device: DeviceRecord, targetKey: string, targetValue: ControlValue) {
    device.controlState[targetKey] = targetValue;
    device.updatedAt = new Date().toISOString();
    device.state.updatedAt = device.updatedAt;
    device.state.controls = device.state.controls.map((control) =>
      control.key === targetKey ? { ...control, currentValue: targetValue } : control
    );

    if (targetKey === "work_mode.system") {
      device.runningStatus = "normal";
    }
  }

  return {
    listSiteDashboard(siteId: string) {
      if (site.siteId !== siteId) {
        return null;
      }

      return computeDashboard(site);
    },

    listSiteDevices(siteId: string) {
      if (site.siteId !== siteId) {
        return null;
      }

      return site.devices.map((device) => ({
        deviceId: device.deviceId,
        label: device.displayName,
        profileKey: device.profileKey,
        status: device.status,
        updatedAt: device.updatedAt
      }));
    },

    getDeviceState(deviceId: string) {
      return findDevice(deviceId)?.state ?? null;
    },

    getMetricSeries(deviceId: string, metricKey: string) {
      return findDevice(deviceId)?.series.find((series) => series.metricKey === metricKey) ?? null;
    },

    getHistoricalSeries(deviceId: string, keys: string[] | null, window: HistoryWindow, anchorDate: HistoryAnchorDate) {
      const device = findDevice(deviceId);
      if (!device) {
        return null;
      }

      const selectedSeries = keys?.length
        ? device.series.filter((series) => keys.includes(series.metricKey))
        : device.series;

      return {
        deviceId,
        window,
        anchorDate,
        resolution: HISTORY_RESOLUTION_LABEL[window],
        series: selectedSeries.map((series) =>
          window === "24h" && POWER_PROFILE_METRIC_KEYS.has(series.metricKey)
            ? buildDailyPowerProfileSeries(series, anchorDate)
            : withWindow(series, window, anchorDate)
        )
      };
    },

    listCommands(deviceId: string) {
      const device = findDevice(deviceId);
      if (!device) {
        return null;
      }

      return {
        deviceId,
        commands: device.commands
      };
    },

    createCommand(deviceId: string, input: CreateCommandInput) {
      const device = findDevice(deviceId);
      if (!device) {
        return null;
      }

      if (!(input.targetKey in device.controlState)) {
        throw new Error(`Unsupported control key: ${input.targetKey}`);
      }

      const command: Command = {
        commandId: `cmd-${device.commands.length + 1}`,
        deviceId,
        targetKey: input.targetKey,
        targetValue: input.targetValue,
        reason: input.reason,
        status: "applied",
        requestedAt: new Date().toISOString(),
        completedAt: new Date().toISOString()
      };

      updateControlState(device, input.targetKey, input.targetValue);
      device.commands.unshift(command);

      return command;
    }
  };
}
