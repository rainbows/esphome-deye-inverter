# Deploy Runtime Notes

## Core Local Stack

- `npm run stack:up`
- exposes `web` on `http://127.0.0.1:4173`
- exposes `api` on `http://127.0.0.1:4010`

## Full IoT Local Stack

- `npm run stack:iot:up`
- `npm run stack:iot:ps`
- adds `emqx` and `mqtt-worker`
- use `npm run smoke:iot` to publish a sample telemetry payload and verify end-to-end ingestion

## Production-Oriented Compose

- copy `deploy/production.env.example` to `deploy/production.env` before real deployments
- this template now defaults to:
  - `WEB_PORT=8280`
  - `MQTT_PORT=8281`
  - `EMQX_DASHBOARD_PORT=8283`
- use `docker compose -f docker-compose.production.yml --env-file deploy/production.env up -d --build`
- or use the helper script `./deploy/deploy-production.sh`
- or use the npm shortcut `npm run deploy:prod`
- set a real `POSTGRES_PASSWORD` before starting
- keep runtime env files outside git; the repository now ignores `deploy/*.env`
- `web` reverse-proxies `/v1` and `/health` to `api`, so the API does not need a public port
- with Nginx Proxy Manager, point a Proxy Host to `server-ip:8280`
- MQTT devices should connect to `server-ip:8281`
- EMQX dashboard will be available on `server-ip:8283`

## Useful Production Commands

- `npm run deploy:prod`
- `npm run deploy:prod:ps`
- `npm run deploy:prod:logs`
- `npm run deploy:prod:down`

## Recommended Secrets

- `POSTGRES_PASSWORD`
- `GOOGLE_CLIENT_ID`
- `MQTT_TOPIC_FILTER`
- `MQTT_CLIENT_ID`

## CI Smoke Coverage

- `.github/workflows/platform-stack-smoke.yml` builds the project, boots the full Docker stack, and runs `npm run smoke:iot`
