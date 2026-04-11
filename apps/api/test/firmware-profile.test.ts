import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

type FirmwareProfile = {
  profileKey: string;
  descriptorCount: number;
  descriptors: Array<{
    key: string;
    role: "metric" | "control";
    address: number;
    valueType: string;
    writable: boolean;
  }>;
};

describe("firmware profile generator", () => {
  it("includes critical metrics and controls in the generated profile", () => {
    const profile = JSON.parse(
      readFileSync("apps/firmware/esp32/main/generated/deye_hybrid_1p_lv_profile.json", "utf8")
    ) as FirmwareProfile;

    expect(profile.profileKey).toBe("deye_hybrid_1p_lv");
    expect(profile.descriptorCount).toBeGreaterThan(100);

    expect(profile.descriptors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: "grid.power_w",
          role: "metric",
          address: 169
        }),
        expect.objectContaining({
          key: "battery.soc_pct",
          role: "metric",
          writable: false
        }),
        expect.objectContaining({
          key: "work_mode.system",
          role: "control",
          writable: true,
          address: 244
        }),
        expect.objectContaining({
          key: "device.running_status",
          role: "metric",
          valueType: "STR",
          address: 59
        }),
        expect.objectContaining({
          key: "device.serial_number",
          role: "metric",
          valueType: "STR"
        })
      ])
    );
  });
});
