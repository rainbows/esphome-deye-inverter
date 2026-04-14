#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ROOT_DIR}/deploy/production.env"

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "Missing ${ENV_FILE}"
  echo "Create it first with:"
  echo "  cp deploy/production.env.example deploy/production.env"
  exit 1
fi

cd "${ROOT_DIR}"
docker compose -f docker-compose.production.yml --env-file "${ENV_FILE}" up -d --build
