import type { PluginServerContext } from "@getpaseo/plugin/server";
import { inspectScriptsRpc, usageAccountInputSchema } from "./shared/protocol";
import {
  defaultUsageBridgeSettings,
  usageBridgeSettings,
  type UsageBridgeSettingsValues,
} from "./shared/settings";
import { UsageBridgeRunner } from "./server/runner";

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

  server.registerUsageSource({
    id: "usage-bridge",
    label: "Usage Bridge",
    icon: "assets/icon.svg",
    input: usageAccountInputSchema,
    async discover(scope) {
      const settings = await readSettings();
      return runner.discover(scope, settings);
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
