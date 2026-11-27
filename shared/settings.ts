import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const DEFAULT_SCRIPTS_DIR = "~/.config/paseo-usage-scripts";
export const DEFAULT_TIMEOUT_SECONDS = 15;
export const DEFAULT_BATCH_CACHE_SECONDS = 30;
export const DEFAULT_FALLBACK_TO_LAST_GOOD = true;
export const DEFAULT_SHOW_SCRIPT_ERRORS = true;

export const usageBridgeSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  scriptsDir: z
    .string()
    .trim()
    .min(1, "Enter a scripts directory path")
    .max(512, "Scripts directory path is too long")
    .default(DEFAULT_SCRIPTS_DIR),
  timeoutSeconds: z
    .number()
    .int("Timeout must be an integer")
    .min(2, "Timeout must be at least 2 seconds")
    .max(19, "Timeout must be at most 19 seconds (Paseo enforces a 20s fetch limit)")
    .default(DEFAULT_TIMEOUT_SECONDS),
  batchCacheSeconds: z
    .number()
    .int("Cache TTL must be an integer")
    .min(0, "Cache TTL cannot be negative")
    .max(300, "Cache TTL must be at most 300 seconds")
    .default(DEFAULT_BATCH_CACHE_SECONDS),
  fallbackToLastGood: z.boolean().default(DEFAULT_FALLBACK_TO_LAST_GOOD),
  showScriptErrors: z.boolean().default(DEFAULT_SHOW_SCRIPT_ERRORS),
});

export type UsageBridgeSettingsValues = z.output<typeof usageBridgeSettingsSchema>;

export const usageBridgeSettings = defineSettings({
  id: "usage-bridge",
  scope: "host",
  version: 1,
  schema: usageBridgeSettingsSchema,
});

export function defaultUsageBridgeSettings(): UsageBridgeSettingsValues {
  return usageBridgeSettingsSchema.parse({});
}
