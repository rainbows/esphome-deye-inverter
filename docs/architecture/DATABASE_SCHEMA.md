# Database Schema

This document defines the relational and time-series schema for the standalone inverter platform.

The database serves four jobs:

- multi-tenant business data
- device and firmware inventory
- current-state and historical telemetry
- command, alert, and audit history

The companion SQL lives in [schema.sql](./schema.sql).

## Logical Model

```mermaid
erDiagram
    tenants ||--o{ sites : owns
    tenants ||--o{ users : contains
    tenants ||--o{ devices : owns
    sites ||--o{ devices : installs
    sites ||--o{ assets : contains
    device_profiles ||--o{ devices : assigned_to
    devices ||--o{ assets : represents
    devices ||--o{ device_last_state : updates
    devices ||--o{ telemetry_raw : emits
    devices ||--o{ telemetry_1m : aggregates
    devices ||--o{ telemetry_15m : aggregates
    devices ||--o{ commands : receives
    devices ||--o{ alerts : raises
    devices ||--o{ firmware_installations : reports
    firmware_releases ||--o{ firmware_installations : installs
    commands ||--o{ command_events : has
    alerts ||--o{ alert_events : has
```

## Core Business Tables

- `tenants`: customer or reseller account
- `sites`: a home, building, or project location
- `users`: local platform users
- `tenant_memberships`: user role assignments within a tenant
- `site_memberships`: optional site-specific permission grants

## Device Inventory

- `device_profiles`: catalog of supported device profiles such as `deye_hybrid_1p_lv`
- `devices`: one physical ESP32 edge agent per row
  - current prototype stores `firmware_version` and `ota_channel` directly on the device row for fast OTA lookups
- `assets`: inverter, battery, meter, or generator entities attached to a site
- `firmware_releases`: signed firmware catalog
- `ota_deployments`: per-device queued or active OTA assignment
- `firmware_rollouts`: staged rollout definitions
- `firmware_installations`: per-device rollout result and history

## Telemetry Storage

- `telemetry_raw`: append-only metric samples, ideal for short retention and replay
- `telemetry_samples`: current local prototype table for append-only per-metric raw ingest from devices
- `telemetry_rollup_1m`: one-minute aggregates maintained during ingest for short-to-medium range queries
- `telemetry_rollup_15m`: fifteen-minute aggregates maintained during ingest for long-range queries
- `telemetry_1m`: one-minute aggregates for dashboard charts
- `telemetry_15m`: long-term aggregates for reporting
- `device_last_state`: fast lookup table for current dashboard state

## Commands and Alerts

- `commands`: remote actions requested by users or automation
- `command_events`: ack, applied, rejected, timed_out, cancelled
- `ota_deployments`: queued, installing, succeeded, failed, cancelled
- `alerts`: current and historical incidents
- `alert_events`: open, update, escalate, resolve
- `audit_logs`: append-only security and business action log

## Recommended Retention

- `telemetry_raw`: 30 to 90 days
- `telemetry_1m`: 12 to 24 months
- `telemetry_15m`: 5 years or longer
- `command_events`: keep indefinitely
- `audit_logs`: keep indefinitely or per compliance policy

## Indexing Strategy

- `telemetry_raw(device_id, metric_key, time desc)`
- `telemetry_samples(device_id, metric_key, sample_time desc)`
- `telemetry_rollup_1m(device_id, metric_key, bucket_time desc)`
- `telemetry_rollup_15m(device_id, metric_key, bucket_time desc)`
- `telemetry_1m(device_id, metric_key, bucket desc)`
- `telemetry_15m(device_id, metric_key, bucket desc)`
- `device_last_state(device_id, metric_key)`
- `commands(device_id, status, created_at desc)`
- `ota_deployments(device_id, requested_at desc)`
- `alerts(device_id, status, opened_at desc)`

## Current State Versus Time-Series

`device_last_state` exists to keep dashboards fast and cheap:

- current device cards and power-flow screens should read from `device_last_state`
- charts and reports should read from rollup tables
- raw telemetry should be used for backfills, debugging, and replay
- the current prototype stores incoming ESP32 samples in `telemetry_samples` before Timescale rollups are added
- the current prototype also maintains `telemetry_rollup_1m` and `telemetry_rollup_15m` during ingest so API queries can begin moving to aggregated production reads

## Metric Modeling

Metric keys are stored as strings so the backend can support new inverter profiles without schema churn.

Examples:

- `battery.soc_pct`
- `battery.voltage_v`
- `battery.power_w`
- `grid.power_w`
- `load.power_w`
- `inverter.ac_temperature_c`
- `inverter.dc_temperature_c`
- `pv.1.voltage_v`
- `pv.2.voltage_v`
- `pv.total.power_w`
- `generator.running`
- `device.running_status`

Typed columns:

- numeric values go into `value_num`
- textual and enum values go into `value_text`
- booleans can be stored as `value_bool`

## Historical Graph Queries

The schema must efficiently support historical charts for:

- solar production
- grid import and export
- load consumption
- inverter temperatures
- PV voltages
- battery SoC and battery voltage

Recommended query path:

- current cards use `device_last_state`
- recent charts can read from raw `5-second` telemetry for the main operational window
- short-range charts use `telemetry_1m` when raw access is not required
- long-range charts use `telemetry_15m`
- troubleshooting can fall back to `telemetry_raw`

## Command Modeling

The `commands` table should capture intent. The `command_events` table should capture lifecycle.

Typical statuses:

- `pending`
- `acked`
- `applied`
- `rejected`
- `timed_out`
- `cancelled`
- `failed`

## Alert Modeling

Recommended alert severities:

- `info`
- `warning`
- `critical`

Recommended alert statuses:

- `open`
- `acknowledged`
- `suppressed`
- `resolved`

## Schema Evolution Notes

- avoid per-metric tables
- avoid storing raw JSON only for telemetry queries
- keep a `register_meta_json` field in `metric_definitions` if you later materialize profile metadata in the database
- use immutable IDs and versioned profile keys to support changes in register maps
