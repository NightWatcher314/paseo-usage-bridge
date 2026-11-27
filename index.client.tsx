import type { PluginClientContext } from "@getpaseo/plugin/client";
import { UsageBridgeSettings } from "./client/settings-screen";

export default function contribute(client: PluginClientContext) {
  client.addSettingsScreen({
    id: "usage-bridge",
    title: "Usage Bridge",
    icon: "Gauge",
    Component: UsageBridgeSettings,
  });

  client.addCommandCenterItem({
    id: "open-usage-bridge-settings",
    title: "Usage Bridge settings",
    icon: "Gauge",
    keywords: ["usage", "quota", "bridge", "script", "用量", "额度", "脚本"],
    context: "global",
    onSelect({ openSettings }) {
      openSettings("usage-bridge");
    },
  });

  return () => {};
}
