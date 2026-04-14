# Platform Architecture

This document defines a production-ready architecture for turning the current ESPHome-based inverter integration into a standalone edge-to-cloud service.

The design assumes:

- ESP32 devices poll Deye/Sunsynk inverters over Modbus RTU
- telemetry is pushed to a managed cloud backend over MQTT/TLS
- customers and installers use a dedicated web dashboard instead of Home Assistant
- remote control is supported, but separated from the telemetry path with stricter validation and auditing

The current repository already contains the most valuable domain knowledge for this platform:

- Modbus register mappings for inverter telemetry and controls
- data transforms such as scaling, sign handling, bitmask decoding, and 32-bit register reconstruction
- safety-oriented defaults and safe-mode write behavior

Examples in the current source:

- [init.yaml](../../pv_inverter/packages/init.yaml)
- [battery.yaml](../../pv_inverter/packages/deye_hybrid_1p/battery.yaml)
- [grid.yaml](../../pv_inverter/packages/deye_hybrid_1p/grid.yaml)
- [load.yaml](../../pv_inverter/packages/deye_hybrid_1p/load.yaml)
- [gen.yaml](../../pv_inverter/packages/deye_hybrid_1p/gen.yaml)
- [work_mode.yaml](../../pv_inverter/packages/deye_hybrid_1p/work_mode.yaml)

## C4 Level 1

```mermaid
flowchart TB
    users[Users\nOwner / Installer / O&M] --> web[Web Dashboard]
    web --> api[Platform API]
    api --> db[(PostgreSQL + TimescaleDB)]
    api --> redis[(Redis)]
    api --> broker[MQTT Broker]
    api --> object[(Object Storage)]
    broker --> edge[ESP32 Edge Agent]
    edge --> inverter[Deye Inverter\nModbus RTU / RS485]
```

## C4 Level 2

```mermaid
flowchart LR
    subgraph Cloud
        web[Next.js Web App]
        api[API Gateway / BFF]
        auth[Auth + RBAC]
        registry[Device Registry]
        ingest[Telemetry Ingest]
        query[Telemetry Query]
        command[Command Service]
        alert[Alert Service]
        ota[OTA Service]
        report[Reporting Service]
        db[(PostgreSQL + TimescaleDB)]
        redis[(Redis)]
        object[(Object Storage)]
        broker[EMQX MQTT Broker]
    end

    subgraph Edge
        edge[ESP32 Edge Agent]
        poller[Modbus Poller]
        mapper[Register Mapper]
        safety[Safety Manager]
        executor[Command Executor]
        otaagent[OTA Agent]
    end

    web --> api
    api --> auth
    api --> registry
    api --> query
    api --> command
    api --> alert
    api --> ota
    api --> report
    ingest --> db
    query --> db
    alert --> db
    registry --> db
    command --> db
    ota --> object
    command --> broker
    ingest --> broker
    edge --> broker
    edge --> poller
    poller --> mapper
    mapper --> safety
    broker --> executor
    ota --> otaagent
```

## C4 Level 3

### Edge Agent

- `modbus_poller`: polls inverter registers using a model-specific register profile
- `register_mapper`: converts raw register values into canonical metrics such as `battery.soc_pct` and `grid.power_w`
- `state_cache`: stores the latest values and quality flags for publishing
- `telemetry_publisher`: batches metrics and status events over MQTT/TLS
- `command_executor`: validates commands, writes Modbus registers, and reports results
- `safety_manager`: applies local fallbacks when the cloud is unreachable or a command is unsafe
- `ota_agent`: checks manifests, downloads signed firmware, and reports install state
- `provisioning_manager`: handles first-boot claim, Wi-Fi setup, and profile assignment

### Cloud Services

- `api-gateway`: external API surface for the web app, mobile apps, and support tooling
- `auth-rbac`: users, sessions, role policies, tenant/site access, and command approval rules
- `device-registry`: inventory, hardware revisions, profile assignment, and firmware targeting
- `telemetry-ingest`: validates incoming MQTT payloads, writes time-series data, and updates current state
- `telemetry-query`: serves charts, dashboard snapshots, and live subscriptions
- `command-service`: queues remote control actions, tracks acknowledgements, and writes audit logs
- `alert-service`: evaluates rules, de-bounces noisy conditions, and emits notifications
- `ota-service`: manages release artifacts, rollout groups, and staged deployments
- `reporting-service`: generates usage summaries, SLA views, and installer fleet reports

## Service Boundaries

- Telemetry and commands must be separate code paths even if they are deployed from one codebase early on.
- Current state must be stored separately from raw time-series data to keep dashboards fast.
- OTA delivery should never depend on the telemetry ingestion path.
- Audit logging should be append-only and never overwritten by device retries.

## Canonical Naming

Metric and control names should be normalized away from UI labels and tied to domain meaning.

Examples:

- `battery.soc_pct`
- `battery.power_w`
- `battery.grid_charging_enabled`
- `grid.power_w`
- `grid.voltage_v`
- `load.power_w`
- `generator.running`
- `work_mode.system`
- `tou.window_1.start_hhmm`
- `device.running_status`

This allows the same frontend and backend to support multiple inverter families while each family still uses its own register map underneath.

## Historical Telemetry Requirements

The standalone platform must support retrospective charting for both power-flow and equipment-health signals.

Primary telemetry expectation:

- recent operational charts should preserve raw `5-second` samples for the main metrics
- longer windows should switch to rollups such as `30s`, `5m`, and `1h` for performance

Required chart families:

- solar production history
- grid import and export history
- load consumption history
- inverter temperature history
- PV string voltage history
- battery SoC and battery voltage history

The API and database should treat these as first-class time-series metrics rather than special cases, so the same charting pipeline can be reused across inverter families.

The web dashboard should expose these through:

- category-based navigation such as power, battery, thermal, and PV
- selectable time windows such as `1h`, `6h`, `24h`, and `7d`
- a single-screen workflow where live state and historical diagnostics sit together
- visible sample-resolution labels so operators know when they are looking at raw `5s` data versus rollups

## Deployment Shape

- local development: Docker Compose
- staging: single Kubernetes cluster with managed Postgres and object storage
- production: Kubernetes with separate node pools for API, broker, and background workers

## Current Local Runtime

The repository now includes a runnable Postgres-backed API prototype for local development.

- `docker-compose.yml` starts a local PostgreSQL 16 server on `127.0.0.1:5432`
- `docker-compose.yml` also includes an EMQX broker on `127.0.0.1:1883` with the dashboard on `127.0.0.1:18083`
- the API defaults to `postgresql://postgres:postgres@127.0.0.1:5432/deye_platform`
- `DATABASE_MODE=postgres` uses the real database server, while `DATABASE_MODE=memory` is kept as a fallback for machines that do not have Docker running yet
- startup runs lightweight SQL migrations automatically
- migrations are now version-tracked in `schema_migrations`
- the first boot seeds a demo tenant, site, devices, current state, controls, and recent chart data
- historical chart rows are materialized on demand the first time a device/date/window is queried
- `POST /v1/devices/{deviceId}/telemetry` already persists raw telemetry into the local database as the first ingest path for ESP32 firmware
- `apps/api/src/mqtt-worker.ts` now subscribes to `pv/v1/+/+/+/telemetry/raw` and maps broker messages into the same ingest store path
- numeric telemetry updates `1m` and `15m` rollup tables so longer history windows can query aggregated data from the production path
- auth now includes email/password sessions plus Google ID-token login for the web dashboard
- the web app includes dedicated admin pages for tenant creation, site creation, and firmware deployment from the signed-in operator session
- the platform now includes a first-pass device claim flow spanning admin-generated claim codes, claim expiry/cancellation, QR-ready installer payloads, `/v1/provision/claim`, and the ESP32 local setup UI
- API tests still use an isolated in-memory Postgres adapter via `pg-mem`
- runtime env files such as `.env` and `deploy/production.env` are intentionally gitignored to reduce accidental secret commits
- `.github/workflows/platform-stack-smoke.yml` runs the same full-stack MQTT smoke path in CI for changes targeting `main`

Useful commands:

- `npm run db:up`
- `npm run broker:up`
- `npm run infra:up`
- `npm run stack:up`
- `npm run stack:iot:up`
- `npm run stack:ps`
- `npm run stack:iot:ps`
- `npm run stack:down`
- `npm run stack:iot:down`
- `npm run stack:logs`
- `npm run stack:iot:logs`
- `npm run smoke:iot`
- `npm run dev:api`
- `npm run dev:mqtt`
- `npm run dev:web`
- `npm test`

## Companion Specs

- [MQTT Contract](./MQTT_CONTRACT.md)
- [Database Schema](./DATABASE_SCHEMA.md)
- [Schema SQL](./schema.sql)
- [API Blueprint](./API_BLUEPRINT.md)
- [Device Onboarding](./DEVICE_ONBOARDING.md)
- [Edge Firmware Blueprint](./EDGE_FIRMWARE.md)
