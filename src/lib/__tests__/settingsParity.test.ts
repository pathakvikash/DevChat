import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const settingsDirectory = resolve(process.cwd(), "src/app/settings");
const providerDefinitions = readFileSync(resolve(process.cwd(), "src/lib/providers.ts"), "utf8");

const LEGACY_SETTINGS_KEYS = [
  "openaiApiKey",
  "anthropicApiKey",
  "googleApiKey",
  "openrouterApiKey",
  "nvidiaNimApiKey",
  "lmstudioApiKey",
  "lmstudioBaseUrl",
  "customApiKey",
  "customBaseUrl",
  "defaultModel",
  "answerStyle",
  "vas:settings:auto_compress_threshold",
  "profileName",
  "useCases",
  "defaultMode",
  "browserActions",
] as const;

const PROVIDER_KEY_NAMES = new Set([
  "openaiApiKey",
  "anthropicApiKey",
  "googleApiKey",
  "openrouterApiKey",
  "nvidiaNimApiKey",
  "lmstudioApiKey",
  "customApiKey",
]);
const PROVIDER_BASE_URL_KEY_NAMES = new Set(["lmstudioBaseUrl", "customBaseUrl"]);

function readSettingsSources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return readSettingsSources(path);
    return /\.(?:ts|tsx)$/.test(entry.name) ? [readFileSync(path, "utf8")] : [];
  });
}

describe("settings parity", () => {
  it("keeps every setting saved by the legacy page referenced under Settings", () => {
    const settingsSources = readSettingsSources(settingsDirectory);
    const settingsCode = settingsSources.join("\n");

    for (const key of LEGACY_SETTINGS_KEYS) {
      const isProviderKey = PROVIDER_KEY_NAMES.has(key);
      const isBaseUrlKey = PROVIDER_BASE_URL_KEY_NAMES.has(key);
      const dynamicProviderReference = isProviderKey
        && providerDefinitions.includes(`settingKey: "${key}"`)
        && settingsCode.includes("provider.settingKey");
      const dynamicBaseUrlReference = isBaseUrlKey
        && providerDefinitions.includes(`baseUrlSettingKey: "${key}"`)
        && settingsCode.includes("provider.baseUrlSettingKey");

      expect(
        settingsSources.some((source) => source.includes(key)) || dynamicProviderReference || dynamicBaseUrlReference,
        `${key} should be referenced by a Settings page or its provider configuration`,
      ).toBe(true);
    }
  });
});
