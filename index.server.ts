import type { PluginServerContext } from "@getpaseo/plugin/server";
import { inspectScriptsRpc, usageAccountInputSchema } from "./shared/protocol";
import {
  DEFAULT_SCRIPTS_DIR,
  defaultUsageBridgeSettings,
  usageBridgeSettings,
  type UsageBridgeSettingsValues,
} from "./shared/settings";
import { UsageBridgeRunner, resolveScriptsDir } from "./server/runner";
import { discoverScriptSourcesSync } from "./server/sources";

export default function contribute(server: PluginServerContext) {
  const settingsHandle = server.registerSettings(usageBridgeSettings);
  const runner = new UsageBridgeRunner();

  let cachedSettings: UsageBridgeSettingsValues | null = null;

  async function readSettings(): Promise<UsageBridgeSettingsValues> {
    if (cachedSettings) {
      return cachedSettings;
    }
    const state = await settingsHandle.read();
    if (state.status === "ready") {
      cachedSettings = state.values;
      return state.values;
    }
    return defaultUsageBridgeSettings();
  }

  const unsubscribeSettings = settingsHandle.subscribe((state) => {
    if (state.status === "ready") {
      cachedSettings = state.values;
      runner.clearCache();
    } else {
      cachedSettings = null;
    }
  });

  // Synchronously register one Usage Source per discovered script (or per @source directive)
  // so each script renders with its own bold card title in Paseo Usage.
  const startupDir = resolveScriptsDir(
    process.env.PASEO_USAGE_SCRIPTS_DIR || DEFAULT_SCRIPTS_DIR,
  );
  const { specs, registeredScripts } = discoverScriptSourcesSync(startupDir);

  for (const spec of specs) {
    server.registerUsageSource({
      id: spec.sourceId,
      label: spec.label,
      icon: spec.icon,
      input: usageAccountInputSchema,
      async discover(scope) {
        const settings = await readSettings();
        return runner.discover(scope, settings, {
          onlyScript: spec.scriptName,
          matchSource: spec.matchSource,
        });
      },
      async fetch(rawInput) {
        const input = usageAccountInputSchema.parse(rawInput);
        const settings = await readSettings();
        return runner.fetch(input, settings);
      },
    });
  }

  // Fallback source picks up scripts dropped after plugin startup (or in a custom scriptsDir)
  // immediately without requiring a reload. Reloading promotes them to their own card titles.
  server.registerUsageSource({
    id: "usage-bridge",
    label: "Usage Bridge",
    icon: "assets/icon.svg",
    input: usageAccountInputSchema,
    async discover(scope) {
      const settings = await readSettings();
      const activeDir = resolveScriptsDir(settings.scriptsDir);
      const excludeScripts = activeDir === startupDir ? registeredScripts : undefined;
      return runner.discover(scope, settings, { excludeScripts });
    },
    async fetch(rawInput) {
      const input = usageAccountInputSchema.parse(rawInput);
      const settings = await readSettings();
      return runner.fetch(input, settings);
    },
  });

  server.handle(inspectScriptsRpc, async ({ forceRefresh }) => {
    const settings = await readSettings();
    return runner.inspect(settings, forceRefresh ?? true);
  });

  return () => {
    unsubscribeSettings();
    runner.clearCache();
  };
}
