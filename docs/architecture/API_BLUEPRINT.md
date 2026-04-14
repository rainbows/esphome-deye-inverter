# API Blueprint

This document defines the external and internal service responsibilities for the standalone inverter platform.

## Service Responsibilities

### API Gateway

- authenticates end-user requests
- resolves tenant and site scope
- exposes REST and WebSocket APIs
- rate-limits public traffic
- forwards requests to domain services

### Auth and RBAC

- user login, refresh, session invalidation
- roles such as `owner`, `installer`, `operator`, `viewer`
- site-level permission grants
- command approval rules for risky actions

### Device Registry

- claim flow for new devices
- inventory and profile assignment
- firmware target groups
- hardware revision and serial tracking

### Telemetry Ingest

- consumes validated MQTT payloads
- deduplicates by `message_id` and `seq`
- writes `telemetry_raw`
- upserts `device_last_state`
- emits internal events for alerts and live dashboards

### Telemetry Query

- dashboard snapshot APIs
- chart queries over rollup tables
- current status for fleets, sites, and devices
- report datasets
- historical graphs for solar, grid, load, inverter temperature, PV voltage, and battery metrics
- category and time-window queries for a dashboard historical explorer
- explicit sample-resolution responses so the UI can show when it is rendering raw `5s` data

### Command Service

- validates command intent against profile metadata
- enforces RBAC and safety rules
- publishes `command/request`
- tracks `command/ack` and `command/result`
- writes audit trails

### Alert Service

- watches live state and aggregate metrics
- applies hysteresis and de-bounce rules
- stores alert lifecycle
- fans out notifications to email, LINE, Slack, or webhooks

### OTA Service

- stores release metadata and signatures
- coordinates rollout groups
- tracks installation progress and failures
- serves the latest pending device assignment to the ESP32 OTA client
- accepts device-side OTA install status reports

### Reporting Service

- daily, weekly, and monthly energy summaries
- fleet uptime and offline rates
- CSV and PDF exports

## REST Endpoints

### Auth

- `GET /v1/auth/session`
- `POST /v1/auth/register`
- `POST /v1/auth/login`
- `POST /v1/auth/google`
- `POST /v1/auth/logout`

### Tenants and Sites

- `POST /v1/admin/tenants`
- `POST /v1/admin/sites`
- `GET /v1/admin/device-claims?siteId={siteId}`
- `POST /v1/admin/device-claims`
- `POST /v1/admin/device-claims/{claimId}/cancel`
- authenticated sessions return tenant and site memberships via `GET /v1/auth/session`

### Devices

- `GET /v1/sites/{siteId}/devices`
- `GET /v1/devices/{deviceId}`
- `POST /v1/devices/claim`
- `POST /v1/provision/claim`
- `PATCH /v1/devices/{deviceId}`
- `POST /v1/devices/{deviceId}/reassign-profile`

### Telemetry

- `POST /v1/devices/{deviceId}/telemetry`
- `GET /v1/devices/{deviceId}/state`
- `GET /v1/devices/{deviceId}/metrics`
- `GET /v1/devices/{deviceId}/metrics/{metricKey}/series`
- `GET /v1/devices/{deviceId}/metrics/history?keys=pv.total.power_w,grid.power_w,load.power_w&window=24h&date=2026-04-06`
- `GET /v1/sites/{siteId}/dashboard`
- `GET /v1/sites/{siteId}/fleet-health`

### Commands

- `POST /v1/devices/{deviceId}/commands`
- `GET /v1/devices/{deviceId}/commands`
- `GET /v1/commands/{commandId}`
- `POST /v1/commands/{commandId}/cancel`

### Alerts

- `GET /v1/sites/{siteId}/alerts`
- `POST /v1/alerts/{alertId}/acknowledge`
- `POST /v1/alerts/{alertId}/resolve`

### OTA

- `GET /v1/ota/releases`
- `POST /v1/ota/releases`
- `GET /v1/devices/{deviceId}/ota`
- `POST /v1/devices/{deviceId}/ota/deployments`
- `GET /v1/devices/{deviceId}/ota/assignment`
- `POST /v1/devices/{deviceId}/ota/report`

## WebSocket Channels

- `site:{siteId}:dashboard`
- `site:{siteId}:alerts`
- `device:{deviceId}:state`
- `device:{deviceId}:commands`
- `device:{deviceId}:ota`

## Example Command Request

`POST /v1/devices/{deviceId}/commands`

```json
{
  "kind": "set_control",
  "target_key": "battery.grid_charging_enabled",
  "target_value": true,
  "reason": "Enable charging for night tariff window"
}
```

Response:

```json
{
  "command_id": "cmd_01JQ8D6Y5H27WVE1CNMZ4KQ5RJ",
  "status": "pending"
}
```

## Example State Query

`GET /v1/devices/{deviceId}/state`

```json
{
  "device_id": "dev_01JQ8D42T8F3M9M9P58GEXAHZ8",
  "updated_at": "2026-04-07T09:40:03Z",
  "state": {
    "battery.soc_pct": 78,
    "battery.power_w": -840,
    "grid.power_w": -520,
    "load.power_w": 1840,
    "generator.running": false,
    "device.running_status": "normal"
  }
}
```

## Example Historical Query

`GET /v1/devices/{deviceId}/metrics/history?keys=inverter.ac_temperature_c,pv.1.voltage_v,battery.soc_pct&window=24h&date=2026-04-06`

Response:

```json
{
  "device_id": "dev_01JQ8D42T8F3M9M9P58GEXAHZ8",
  "window": "24h",
  "anchor_date": "2026-04-06",
  "resolution": "5m",
  "series": [
    {
      "metric_key": "inverter.ac_temperature_c",
      "label": "AC Temperature",
      "unit": "°C"
    },
    {
      "metric_key": "pv.1.voltage_v",
      "label": "PV1 Voltage",
      "unit": "V"
    },
    {
      "metric_key": "battery.soc_pct",
      "label": "Battery SoC",
      "unit": "%"
    }
  ]
}
```

The frontend `Power Profile` date navigator should drive the `date` query parameter directly so operators can page through daily history without changing routes or reloading the full dashboard.

## Example Create Device Claim

`POST /v1/admin/device-claims`

```json
{
  "siteId": "site-bangkok-demo",
  "deviceId": "deye-gateway-03",
  "profileKey": "deye_hybrid_1p_lv",
  "displayName": "Installer Gateway 03",
  "expiresInHours": 72
}
```

Response:

```json
{
  "claimId": "claim-03",
  "deviceId": "deye-gateway-03",
  "tenantId": "tenant-solar-ops",
  "tenantName": "Solar Ops Demo",
  "siteId": "site-bangkok-demo",
  "siteName": "Bangkok Pilot Fleet",
  "profileKey": "deye_hybrid_1p_lv",
  "displayName": "Installer Gateway 03",
  "claimCode": "ABCD-1234",
  "status": "pending",
  "createdAt": "2026-04-13T12:40:00.000Z",
  "expiresAt": "2026-04-16T12:40:00.000Z",
  "claimedAt": null,
  "cancelledAt": null
}
```

## Example Provision Claim

`POST /v1/provision/claim`

```json
{
  "deviceId": "deye-gateway-03",
  "claimCode": "ABCD-1234",
  "profileKey": "deye_hybrid_1p_lv",
  "displayName": "Installer Gateway 03",
  "currentVersion": "0.2.3"
}
```

Response:

```json
{
  "deviceId": "deye-gateway-03",
  "tenantId": "tenant-solar-ops",
  "siteId": "site-bangkok-demo",
  "profileKey": "deye_hybrid_1p_lv",
  "displayName": "Installer Gateway 03",
  "otaChannel": "stable",
  "claimedAt": "2026-04-13T13:40:00.000Z"
}
```

## Example OTA Assignment Query

`GET /v1/devices/{deviceId}/ota/assignment`

Response:

```json
{
  "deviceId": "deye-gateway-01",
  "currentVersion": "0.1.0-dev",
  "deployment": {
    "deploymentId": "dep-ota-001",
    "deviceId": "deye-gateway-01",
    "releaseId": "rel-esp32-ota-001",
    "targetVersion": "0.2.0",
    "status": "queued",
    "requestedAt": "2026-04-11T06:00:00Z",
    "startedAt": null,
    "completedAt": null,
    "lastError": null
  },
  "release": {
    "releaseId": "rel-esp32-ota-001",
    "profileKey": "deye_hybrid_1p_lv",
    "version": "0.2.0",
    "artifactUrl": "https://downloads.example.com/firmware/deye-edge-agent-0.2.0.bin",
    "checksum": "sha256-demo-build-001",
    "notes": "Adds local management UI and OTA plumbing.",
    "channel": "stable",
    "mandatory": false,
    "status": "active",
    "createdAt": "2026-04-11T06:00:00Z"
  }
}
```

## Example OTA Status Report

`POST /v1/devices/{deviceId}/ota/report`

```json
{
  "deploymentId": "dep-ota-001",
  "status": "succeeded",
  "message": "Installed successfully",
  "currentVersion": "0.2.0"
}
```

## Example Telemetry Ingest

`POST /v1/devices/{deviceId}/telemetry`

```json
{
  "messageId": "msg-telemetry-001",
  "sentAt": "2026-04-11T05:55:00Z",
  "sampleWindowMs": 5000,
  "seq": 42,
  "metrics": [
    {
      "key": "grid.power_w",
      "label": "Grid Power",
      "unit": "W",
      "kind": "number",
      "value": -910,
      "quality": "good"
    },
    {
      "key": "battery.soc_pct",
      "label": "Battery SoC",
      "unit": "%",
      "kind": "number",
      "value": 83,
      "quality": "good"
    }
  ]
}
```

Response:

```json
{
  "deviceId": "deye-gateway-01",
  "acceptedMetrics": 2,
  "storedSeries": 2,
  "updatedAt": "2026-04-11T05:55:00Z"
}
```

Current implementation notes:

- this route is the first production-style ingest bridge for ESP32 devices before the broker path is wired end-to-end
- each accepted metric updates current state in `device_metrics`
- numeric metrics append raw rows to `telemetry_samples`
- numeric metrics also update `metric_recent_points` so charts reflect newly ingested values immediately
- numeric metrics also update `telemetry_rollup_1m` and `telemetry_rollup_15m`
- historical queries prefer real ingested samples when they exist for the requested device/date/window

## Safety Expectations

- all write commands require profile-level validation before publish
- high-risk controls should support an additional approval step
- device-local safety rules remain authoritative even when cloud validation passes
- command APIs should support a `dry_run` mode for installer tooling

## Internal Events

Internal service-to-service events can be delivered over Redis streams, Kafka, or broker bridges.

Recommended event names:

- `device.telemetry.ingested`
- `device.state.updated`
- `device.command.created`
- `device.command.timed_out`
- `device.alert.opened`
- `device.alert.resolved`
- `device.ota.started`
- `device.ota.completed`

## API Versioning

- version external APIs under `/v1`
- version MQTT topics with `/v1`
- treat profile metadata as separately versioned
