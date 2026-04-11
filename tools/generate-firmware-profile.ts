import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import YAML from "yaml";

type RegisterDescriptor = {
  key: string;
  label: string;
  namespace: string;
  role: "metric" | "control";
  controlKind: "none" | "switch" | "select" | "number";
  address: number;
  registerType: "holding" | "input";
  valueType: string;
  responseWords: number;
  scale: number;
  offset: number;
  bitmask: number;
  writable: boolean;
  minValue: number;
  maxValue: number;
  step: number;
  options: Array<{ label: string; value: string | number }>;
};

const ROOT = process.cwd();
const PROFILE_SOURCE_DIR = path.join(ROOT, "pv_inverter", "packages", "deye_hybrid_1p");
const OUTPUT_DIR = path.join(ROOT, "apps", "firmware", "esp32", "main", "generated");
const PROFILE_KEY = "deye_hybrid_1p_lv";

const SOURCE_FILES = [
  "battery.yaml",
  "device.yaml",
  "gen.yaml",
  "grid.yaml",
  "inverter.yaml",
  "load.yaml",
  "pv.yaml",
  "tou.yaml",
  "work_mode.yaml"
];

const KEY_OVERRIDES: Record<string, string> = {
  "battery:battery": "battery.soc_pct",
  "battery:battery_power": "battery.power_w",
  "battery:battery_voltage": "battery.voltage_v",
  "battery:battery_soc": "battery.soc_pct",
  "battery:battery_current": "battery.current_a",
  "battery:battery_temperature": "battery.temperature_c",
  "device:device_alarm": "device.alarm",
  "device:device_fault": "device.fault",
  "device:device_type": "device.type",
  "device:grid_connected_status": "grid.connected",
  "device:running_status": "device.running_status",
  "device:device_serial_number": "device.serial_number",
  "device:inverter_serial_number": "device.serial_number",
  "device:device_model": "device.model",
  "gen:generator_power": "generator.power_w",
  "gen:generator_running_status": "generator.running",
  "grid:grid_power": "grid.power_w",
  "grid:grid_voltage": "grid.voltage_v",
  "grid:grid_frequency": "grid.frequency_hz",
  "grid:daily_energy_bought": "grid.energy_bought_daily_kwh",
  "grid:daily_energy_sold": "grid.energy_sold_daily_kwh",
  "grid:total_energy_bought": "grid.energy_bought_total_kwh",
  "grid:total_energy_sold": "grid.energy_sold_total_kwh",
  "inverter:ac_temperature": "inverter.ac_temperature_c",
  "inverter:dc_temperature": "inverter.dc_temperature_c",
  "load:load_power": "load.power_w",
  "pv:pv1_power": "pv.1.power_w",
  "pv:pv2_power": "pv.2.power_w",
  "pv:pv1_voltage": "pv.1.voltage_v",
  "pv:pv2_voltage": "pv.2.voltage_v",
  "pv:pv_power": "pv.total.power_w",
  "work_mode:system_work_mode": "work_mode.system",
  "work_mode:energy_management_priority": "work_mode.energy_management_priority",
  "work_mode:max_sell_power": "grid.max_sell_power_w",
  "work_mode:max_solar_power": "pv.max_power_w",
  "work_mode:zero_export_power": "grid.zero_export_power_w",
  "work_mode:switch_solar_sell": "grid.solar_sell_enabled"
};

function slugify(input: string) {
  return input
    .normalize("NFKD")
    .replace(/[^\w\s.-]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[./-]+/g, " ")
    .replace(/\s+/g, "_");
}

function toIdentifier(input: string) {
  return input.replace(/[^a-zA-Z0-9_]/g, "_").replace(/_+/g, "_");
}

function asArray<T>(value: T | T[] | undefined): T[] {
  if (!value) {
    return [];
  }

  return Array.isArray(value) ? value : [value];
}

function readScale(entry: Record<string, unknown>) {
  const filters = asArray(entry.filters);
  const multiplyFilter = filters.find(
    (filter) => typeof filter === "object" && filter !== null && "multiply" in (filter as Record<string, unknown>)
  ) as Record<string, unknown> | undefined;

  const raw = multiplyFilter?.multiply;
  return typeof raw === "number" ? raw : 1;
}

function readOffset(entry: Record<string, unknown>) {
  const filters = asArray(entry.filters);
  const offsetFilter = filters.find(
    (filter) => typeof filter === "object" && filter !== null && "offset" in (filter as Record<string, unknown>)
  ) as Record<string, unknown> | undefined;

  const raw = offsetFilter?.offset;
  return typeof raw === "number" ? raw : 0;
}

function detectNamespace(fileName: string) {
  return fileName.replace(/\.ya?ml$/i, "");
}

function normalizeKey(namespace: string, entry: Record<string, unknown>) {
  const idValue = typeof entry.id === "string" ? entry.id : null;
  const nameValue = typeof entry.name === "string" ? entry.name : "unnamed";
  const base = idValue ? slugify(idValue) : slugify(nameValue);
  return KEY_OVERRIDES[`${namespace}:${base}`] ?? `${namespace}.${base}`;
}

function parseOptionsMap(optionsMap: Record<string, unknown> | undefined) {
  if (!optionsMap) {
    return [];
  }

  return Object.entries(optionsMap).map(([label, value]) => ({
    label,
    value: typeof value === "number" ? value : String(value)
  }));
}

function defaultValueType(
  role: "metric" | "control",
  controlKind: RegisterDescriptor["controlKind"],
  entry: Record<string, unknown>
) {
  if (typeof entry.value_type === "string") {
    return entry.value_type;
  }

  if (controlKind === "switch") {
    return "BITMASK";
  }

  if (role === "metric" && entry.raw_encode) {
    return "STR";
  }

  return "U_WORD";
}

function defaultResponseWords(valueType: string) {
  switch (valueType) {
    case "U_DWORD_R":
    case "S_DWORD_R":
      return 2;
    default:
      return 1;
  }
}

function readResponseWords(entry: Record<string, unknown>, valueType: string) {
  const responseSize = entry.response_size;
  if (typeof responseSize === "number" && responseSize > 0) {
    return Math.max(1, Math.ceil(responseSize / 2));
  }

  return defaultResponseWords(valueType);
}

function parseEntry(
  namespace: string,
  role: "metric" | "control",
  controlKind: RegisterDescriptor["controlKind"],
  entry: Record<string, unknown>
) {
  if (entry.platform !== "modbus_controller") {
    return null;
  }

  if (typeof entry.address !== "number") {
    return null;
  }

  const optionsMap =
    typeof entry.optionsmap === "object" && entry.optionsmap !== null
      ? (entry.optionsmap as Record<string, unknown>)
      : undefined;
  const valueType = defaultValueType(role, controlKind, entry);

  const descriptor: RegisterDescriptor = {
    key: normalizeKey(namespace, entry),
    label: typeof entry.name === "string" ? entry.name : typeof entry.id === "string" ? entry.id : "Unnamed",
    namespace,
    role,
    controlKind,
    address: entry.address,
    registerType: entry.register_type === "input" ? "input" : "holding",
    valueType,
    responseWords: readResponseWords(entry, valueType),
    scale: readScale(entry),
    offset: readOffset(entry),
    bitmask: typeof entry.bitmask === "number" ? entry.bitmask : 0,
    writable: role === "control",
    minValue: typeof entry.min_value === "number" ? entry.min_value : 0,
    maxValue: typeof entry.max_value === "number" ? entry.max_value : 0,
    step: typeof entry.step === "number" ? entry.step : 1,
    options: parseOptionsMap(optionsMap)
  };

  return descriptor;
}

function collectDescriptors() {
  const descriptors: RegisterDescriptor[] = [];

  for (const fileName of SOURCE_FILES) {
    const filePath = path.join(PROFILE_SOURCE_DIR, fileName);
    const parsed = YAML.parse(readFileSync(filePath, "utf8"), {
      customTags: [
        {
          tag: "!lambda",
          resolve(value) {
            return typeof value === "string" ? value : "";
          }
        }
      ]
    }) as Record<string, unknown>;
    const namespace = detectNamespace(fileName);

    for (const entry of asArray(parsed.sensor as Record<string, unknown>[] | undefined)) {
      const descriptor = parseEntry(namespace, "metric", "none", entry);
      if (descriptor) {
        descriptors.push(descriptor);
      }
    }

    for (const entry of asArray(parsed.binary_sensor as Record<string, unknown>[] | undefined)) {
      const descriptor = parseEntry(namespace, "metric", "none", {
        ...entry,
        value_type: "BITMASK"
      });
      if (descriptor) {
        descriptors.push(descriptor);
      }
    }

    for (const entry of asArray(parsed.text_sensor as Record<string, unknown>[] | undefined)) {
      const descriptor = parseEntry(namespace, "metric", "none", {
        ...entry,
        value_type: "STR"
      });
      if (descriptor) {
        descriptors.push(descriptor);
      }
    }

    for (const entry of asArray(parsed.select as Record<string, unknown>[] | undefined)) {
      const descriptor = parseEntry(namespace, "control", "select", entry);
      if (descriptor) {
        descriptors.push(descriptor);
      }
    }

    for (const entry of asArray(parsed.switch as Record<string, unknown>[] | undefined)) {
      const descriptor = parseEntry(namespace, "control", "switch", entry);
      if (descriptor) {
        descriptors.push(descriptor);
      }
    }

    for (const entry of asArray(parsed.number as Record<string, unknown>[] | undefined)) {
      const descriptor = parseEntry(namespace, "control", "number", entry);
      if (descriptor) {
        descriptors.push(descriptor);
      }
    }
  }

  return descriptors.sort((left, right) => {
    if (left.namespace === right.namespace) {
      return left.address - right.address;
    }

    return left.namespace.localeCompare(right.namespace);
  });
}

function renderProfileJson(descriptors: RegisterDescriptor[]) {
  return JSON.stringify(
    {
      profileKey: PROFILE_KEY,
      descriptorCount: descriptors.length,
      descriptors
    },
    null,
    2
  );
}

function renderHeader(descriptors: RegisterDescriptor[]) {
  return `#ifndef GENERATED_DEYE_HYBRID_1P_LV_PROFILE_H
#define GENERATED_DEYE_HYBRID_1P_LV_PROFILE_H

#include "deye_profile_types.h"

#ifdef __cplusplus
extern "C" {
#endif

extern const deye_profile_descriptor_t deye_hybrid_1p_lv_descriptors[${descriptors.length}];
extern const size_t deye_hybrid_1p_lv_descriptor_count;
extern const deye_profile_t deye_hybrid_1p_lv_profile;

#ifdef __cplusplus
}
#endif

#endif
`;
}

function renderDescriptorValueType(valueType: string) {
  const normalized = toIdentifier(valueType.toUpperCase());
  return `DEYE_VALUE_${normalized}`;
}

function renderRole(role: RegisterDescriptor["role"]) {
  return role === "control" ? "DEYE_ROLE_CONTROL" : "DEYE_ROLE_METRIC";
}

function renderControlKind(kind: RegisterDescriptor["controlKind"]) {
  switch (kind) {
    case "switch":
      return "DEYE_CONTROL_SWITCH";
    case "select":
      return "DEYE_CONTROL_SELECT";
    case "number":
      return "DEYE_CONTROL_NUMBER";
    default:
      return "DEYE_CONTROL_NONE";
  }
}

function renderRegisterType(registerType: RegisterDescriptor["registerType"]) {
  return registerType === "input" ? "DEYE_REGISTER_INPUT" : "DEYE_REGISTER_HOLDING";
}

function renderOptions(descriptors: RegisterDescriptor[]) {
  const blocks: string[] = [];

  descriptors.forEach((descriptor, index) => {
    if (descriptor.options.length === 0) {
      return;
    }

    const optionArrayName = `descriptor_${index}_options`;
    const entries = descriptor.options
      .map((option) => {
        if (typeof option.value === "number") {
          return `  { "${option.label}", .kind = DEYE_OPTION_INT, .value.int_value = ${option.value} }`;
        }

        return `  { "${option.label}", .kind = DEYE_OPTION_STRING, .value.string_value = "${option.value}" }`;
      })
      .join(",\n");

    blocks.push(`static const deye_enum_option_t ${optionArrayName}[${descriptor.options.length}] = {\n${entries}\n};`);
  });

  return blocks.join("\n\n");
}

function renderSource(descriptors: RegisterDescriptor[]) {
  const optionsBlock = renderOptions(descriptors);

  const rows = descriptors
    .map((descriptor, index) => {
      const optionRef = descriptor.options.length > 0 ? `descriptor_${index}_options` : "NULL";
      const optionCount = descriptor.options.length;
      return `  {
    .key = "${descriptor.key}",
    .label = "${descriptor.label}",
    .group = "${descriptor.namespace}",
    .role = ${renderRole(descriptor.role)},
    .control_kind = ${renderControlKind(descriptor.controlKind)},
    .register_type = ${renderRegisterType(descriptor.registerType)},
    .value_type = ${renderDescriptorValueType(descriptor.valueType)},
    .address = ${descriptor.address},
    .response_words = ${descriptor.responseWords},
    .scale = ${descriptor.scale.toFixed(6)}f,
    .offset = ${descriptor.offset.toFixed(6)}f,
    .bitmask = ${descriptor.bitmask},
    .writable = ${descriptor.writable ? "true" : "false"},
    .min_value = ${descriptor.minValue.toFixed(2)}f,
    .max_value = ${descriptor.maxValue.toFixed(2)}f,
    .step = ${descriptor.step.toFixed(2)}f,
    .options = ${optionRef},
    .option_count = ${optionCount}
  }`;
    })
    .join(",\n");

  return `#include <stddef.h>
#include <stdbool.h>

#include "generated/deye_hybrid_1p_lv_profile.h"

${optionsBlock ? `${optionsBlock}\n\n` : ""}const deye_profile_descriptor_t deye_hybrid_1p_lv_descriptors[${descriptors.length}] = {
${rows}
};

const size_t deye_hybrid_1p_lv_descriptor_count = ${descriptors.length};

const deye_profile_t deye_hybrid_1p_lv_profile = {
  .profile_key = "${PROFILE_KEY}",
  .descriptors = deye_hybrid_1p_lv_descriptors,
  .descriptor_count = ${descriptors.length}
};
`;
}

function main() {
  const descriptors = collectDescriptors();
  mkdirSync(OUTPUT_DIR, { recursive: true });

  writeFileSync(path.join(OUTPUT_DIR, "deye_hybrid_1p_lv_profile.json"), renderProfileJson(descriptors));
  writeFileSync(path.join(OUTPUT_DIR, "deye_hybrid_1p_lv_profile.h"), renderHeader(descriptors));
  writeFileSync(path.join(OUTPUT_DIR, "deye_hybrid_1p_lv_profile.c"), renderSource(descriptors));

  console.log(`Generated firmware profile ${PROFILE_KEY} with ${descriptors.length} descriptors`);
}

main();
