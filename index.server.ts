import type { PluginServerContext } from "@getpaseo/plugin/server";
import { inspectScriptsRpc, usageAccountInputSchema } from "./shared/protocol";
import {
  DEFAULT_SCRIPTS_DIR,
  defaultUsageBridgeSettings,
  usageBridgeSettings,
  type UsageBridgeSettingsValues,
} from "./shared/settings";
import { UsageBridgeRunner, resolveScriptsDir } from "./server/runner";
import { discoverScriptSourcesSync, refreshPolicies, type RefreshPolicy } from "./server/sources";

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
      ...refreshPolicies[spec.policy],
      input: usageAccountInputSchema,
      async discover(scope) {
        const settings = await readSettings();
        if (resolveScriptsDir(settings.scriptsDir) !== startupDir) return [];
        return runner.discover(scope, settings, {
          policy: spec.policy,
          onlyScript: spec.scriptName,
          matchSource: spec.matchSource,
        });
      },
      async fetch(rawInput) {
        const input = usageAccountInputSchema.parse(rawInput);
        const settings = await readSettings();
        return runner.fetch(input, settings, spec.policy, spec.matchSource);
      },
    });
  }

  // New files and custom directories need separate fallback registrations too.
  // Never send a paid script through an automatic source, even before reload.
  for (const policy of Object.keys(refreshPolicies) as RefreshPolicy[]) {
    server.registerUsageSource({
      id: policy === "api" ? "usage-bridge" : `usage-bridge-${policy}`,
      label: "Usage Bridge",
      icon: "assets/icon.svg",
      ...refreshPolicies[policy],
      input: usageAccountInputSchema,
      async discover(scope) {
        const settings = await readSettings();
        const excludeScripts = resolveScriptsDir(settings.scriptsDir) === startupDir
          ? registeredScripts : undefined;
        return runner.discover(scope, settings, { policy, excludeScripts });
      },
      async fetch(rawInput) {
        const input = usageAccountInputSchema.parse(rawInput);
        return runner.fetch(input, await readSettings(), policy);
      },
    });
  }

  server.handle(inspectScriptsRpc, async ({ forceRefresh }) => {
    const settings = await readSettings();
    return runner.inspect(settings, forceRefresh ?? true);
  });

  return () => {
    unsubscribeSettings();
    runner.clearCache();
  };
}
