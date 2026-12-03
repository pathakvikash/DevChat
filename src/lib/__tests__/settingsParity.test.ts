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

// Controls that used to live only in the name-menu dialog; each must keep a home under Settings.
const MOVED_CONTROLS = [
  ["Sign out", 'callbackUrl: "/login"'],
  ["Instructions for Orrery", "customInstructions"],
  ["Theme", "<ThemeToggle"],
  ["Memory default switch", "vas:settings:memory_enabled"],
  ["Manage Models", "OllamaModelManagerDialog"],
] as const;

describe("settings parity", () => {
  it("keeps the controls moved out of the name menu under Settings", () => {
    const code = readSettingsSources(settingsDirectory).join("\n");
    for (const [name, marker] of MOVED_CONTROLS) {
      expect(code.includes(marker), `${name} should be on a Settings page (${marker})`).toBe(true);
    }
  });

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
