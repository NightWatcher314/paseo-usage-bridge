import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Text, View } from "react-native";
import {
  useRpc,
  useSettings,
  type PluginSurfaceProps,
  type SettingsState,
} from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsRow,
  SettingsSection,
  SettingsSwitch,
  type SettingsInputHandle,
} from "@getpaseo/plugin/client/ui";
import { inspectScriptsRpc } from "../shared/protocol";
import {
  DEFAULT_BATCH_CACHE_SECONDS,
  DEFAULT_SCRIPTS_DIR,
  DEFAULT_TIMEOUT_SECONDS,
  defaultUsageBridgeSettings,
  usageBridgeSettings,
} from "../shared/settings";

type ReadySettings = Extract<SettingsState<typeof usageBridgeSettings.schema>, { status: "ready" }>;

const policyLabels = { local: "1 min", api: "5 min", limited: "15 min", manual: "Manual" };

interface InspectResult {
  enabled: boolean;
  scriptsDir: string;
  dirExists: boolean;
  totalAccounts: number;
  scripts: Array<{
    name: string;
    ok: boolean;
    policy: keyof typeof policyLabels;
    durationMs: number;
    accountCount: number;
    usedFallback: boolean;
    error: string | null;
    accounts: Array<{
      key: string;
      label: string;
      status: "available" | "unavailable" | "error";
      summary: string;
    }>;
  }>;
}

function SettingsControls({
  settings,
  theme,
}: {
  settings: ReadySettings;
  theme: PluginSurfaceProps["theme"];
}) {
  const inspectScripts = useRpc(inspectScriptsRpc);

  const dirInputRef = useRef<SettingsInputHandle>(null);
  const timeoutInputRef = useRef<SettingsInputHandle>(null);
  const cacheInputRef = useRef<SettingsInputHandle>(null);

  const [scriptsDirDraft, setScriptsDirDraft] = useState(settings.values.scriptsDir);
  const [timeoutDraft, setTimeoutDraft] = useState(String(settings.values.timeoutSeconds));
  const [cacheDraft, setCacheDraft] = useState(String(settings.values.batchCacheSeconds));
  const [draftRevision, setDraftRevision] = useState(settings.revision);
  const [localError, setLocalError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const [inspecting, setInspecting] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [inspectData, setInspectData] = useState<InspectResult | null>(null);

  useEffect(() => {
    if (settings.revision !== draftRevision) {
      const nextDir = settings.values.scriptsDir;
      const nextTimeout = String(settings.values.timeoutSeconds);
      const nextCache = String(settings.values.batchCacheSeconds);
      setScriptsDirDraft(nextDir);
      setTimeoutDraft(nextTimeout);
      setCacheDraft(nextCache);
      dirInputRef.current?.replaceText(nextDir);
      timeoutInputRef.current?.replaceText(nextTimeout);
      cacheInputRef.current?.replaceText(nextCache);
      setDraftRevision(settings.revision);
    }
  }, [
    settings.revision,
    settings.values.scriptsDir,
    settings.values.timeoutSeconds,
    settings.values.batchCacheSeconds,
    draftRevision,
  ]);

  const runInspect = useCallback(
    async (forceRefresh: boolean) => {
      setInspecting(true);
      setInspectError(null);
      try {
        const res = await inspectScripts({ forceRefresh });
        setInspectData(res);
      } catch (error) {
        setInspectError(error instanceof Error ? error.message : String(error));
      } finally {
        setInspecting(false);
      }
    },
    [inspectScripts],
  );

  useEffect(() => {
    void runInspect(false);
  }, [runInspect]);

  const styles = useMemo(
    () => ({
      text: { color: theme.colors.foreground, fontSize: 14 },
      muted: { color: theme.colors.foregroundMuted, fontSize: 13 },
      accountRow: { marginTop: 4 },
    }),
    [theme],
  );

  const saveBoolean = useCallback(
    (key: "enabled" | "fallbackToLastGood" | "showScriptErrors", value: boolean) => {
      setSavedNotice(null);
      setLocalError(null);
      void settings.save({ ...settings.values, [key]: value }, settings.revision);
    },
    [settings],
  );

  const dirty =
    scriptsDirDraft.trim() !== settings.values.scriptsDir ||
    timeoutDraft.trim() !== String(settings.values.timeoutSeconds) ||
    cacheDraft.trim() !== String(settings.values.batchCacheSeconds);

  const handleSave = useCallback(async () => {
    setLocalError(null);
    setSavedNotice(null);

    const dir = scriptsDirDraft.trim();
    if (!dir) {
      setLocalError("Scripts directory cannot be empty.");
      return;
    }

    const timeoutSeconds = Number.parseInt(timeoutDraft.trim(), 10);
    if (!Number.isFinite(timeoutSeconds) || timeoutSeconds < 2 || timeoutSeconds > 19) {
      setLocalError("Timeout must be an integer between 2 and 19 seconds.");
      return;
    }

    const batchCacheSeconds = Number.parseInt(cacheDraft.trim(), 10);
    if (!Number.isFinite(batchCacheSeconds) || batchCacheSeconds < 0 || batchCacheSeconds > 300) {
      setLocalError("Batch cache TTL must be an integer between 0 and 300 seconds.");
      return;
    }

    await settings.save(
      {
        ...settings.values,
        scriptsDir: dir,
        timeoutSeconds,
        batchCacheSeconds,
      },
      settings.revision,
    );
    setSavedNotice("Settings saved.");
    void runInspect(true);
  }, [scriptsDirDraft, timeoutDraft, cacheDraft, settings, runInspect]);

  const handleResetDefaults = useCallback(async () => {
    setLocalError(null);
    setSavedNotice(null);
    const defaults = defaultUsageBridgeSettings();
    await settings.save(defaults, settings.revision);
    setSavedNotice("Restored default settings.");
    void runInspect(true);
  }, [settings, runInspect]);

  return (
    <View>
      <SettingsSection title="Usage Bridge">
        <SettingsCard>
          <SettingsSwitch
            label="Enable Usage Bridge"
            hint="Scan the scripts folder and publish reported quotas into Paseo Usage."
            value={settings.values.enabled}
            disabled={settings.saving}
            onValueChange={(value) => saveBoolean("enabled", value)}
          />
          <SettingsSwitch
            label="Keep last good reading on error"
            hint="Show the previous snapshot with a stale warning when a script fails transiently."
            value={settings.values.fallbackToLastGood}
            disabled={settings.saving}
            onValueChange={(value) => saveBoolean("fallbackToLastGood", value)}
          />
          <SettingsSwitch
            label="Surface script errors as cards"
            hint="Show an error card in Paseo Usage when a script fails with no cached reading."
            value={settings.values.showScriptErrors}
            disabled={settings.saving}
            onValueChange={(value) => saveBoolean("showScriptErrors", value)}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Script Execution">
        <SettingsCard>
          <SettingsInput
            ref={dirInputRef}
            label="Scripts directory"
            hint={`Executable files in this folder are discovered automatically (default: ${DEFAULT_SCRIPTS_DIR}).`}
            initialValue={scriptsDirDraft}
            onChangeText={setScriptsDirDraft}
            placeholder={DEFAULT_SCRIPTS_DIR}
            error={localError ?? settings.saveError ?? undefined}
          />
          <SettingsInput
            ref={timeoutInputRef}
            label="Script timeout (seconds)"
            hint={`Per-script execution deadline (2-19s, default: ${DEFAULT_TIMEOUT_SECONDS}s).`}
            initialValue={timeoutDraft}
            onChangeText={setTimeoutDraft}
            placeholder={String(DEFAULT_TIMEOUT_SECONDS)}
          />
          <SettingsInput
            ref={cacheInputRef}
            label="Batch cache TTL (seconds)"
            hint={`Reuses a script's discovery output across multi-account fetches (0-300s, default: ${DEFAULT_BATCH_CACHE_SECONDS}s).`}
            initialValue={cacheDraft}
            onChangeText={setCacheDraft}
            placeholder={String(DEFAULT_BATCH_CACHE_SECONDS)}
          />
          <SettingsAction
            label={savedNotice ?? "Save script execution settings"}
            actionLabel={settings.saving ? "Saving..." : dirty ? "Save changes" : "Saved"}
            disabled={settings.saving || !dirty}
            onPress={() => void handleSave()}
          />
          <SettingsAction
            label="Reset settings to defaults"
            actionLabel="Reset"
            disabled={settings.saving}
            onPress={() => void handleResetDefaults()}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Discovered Scripts">
        <SettingsCard>
          <SettingsAction
            label={
              inspectData
                ? `${inspectData.scripts.length} script(s) · ${inspectData.totalAccounts} account(s)`
                : "Test executable scripts in the configured folder"
            }
            hint={inspectData?.scriptsDir}
            actionLabel={inspecting ? "Running..." : "Test scripts"}
            disabled={inspecting}
            onPress={() => void runInspect(true)}
          />

          {inspectError ? (
            <SettingsRow label="Inspection failed" error={inspectError}>
              <Text style={styles.muted}>Check plugin logs with `paseo plugin logs usage-bridge`.</Text>
            </SettingsRow>
          ) : null}

          {inspectData && !inspectData.dirExists ? (
            <SettingsRow
              label="Scripts directory does not exist yet"
              hint={`Create ${inspectData.scriptsDir} and drop an executable script inside.`}
            >
              <Text style={styles.muted}>No scripts loaded.</Text>
            </SettingsRow>
          ) : null}

          {inspectData && inspectData.dirExists && inspectData.scripts.length === 0 ? (
            <SettingsRow
              label="No executable scripts found"
              hint="Files must have execute permission (chmod +x) and must not start with a dot."
            >
              <Text style={styles.muted}>Drop a script into {inspectData.scriptsDir} to begin.</Text>
            </SettingsRow>
          ) : null}

          {inspectData?.scripts.map((script) => (
            <SettingsRow
              key={script.name}
              label={`${script.name} · ${policyLabels[script.policy]}`}
              hint={
                script.policy === "manual"
                  ? "Refresh in Usage · skipped by Test scripts"
                  : script.ok
                    ? `OK · ${script.accountCount} account(s) · ${script.durationMs}ms`
                    : script.usedFallback
                      ? `Fallback snapshot · ${script.durationMs}ms`
                      : `Failed · ${script.durationMs}ms`
              }
              error={script.error ?? undefined}
            >
              <View>
                {script.accounts.map((acct) => (
                  <View key={acct.key} style={styles.accountRow}>
                    <Text style={styles.text}>
                      {acct.label}: {acct.summary}
                    </Text>
                  </View>
                ))}
              </View>
            </SettingsRow>
          ))}
        </SettingsCard>
      </SettingsSection>
    </View>
  );
}

export function UsageBridgeSettings({ theme }: PluginSurfaceProps) {
  const settings = useSettings(usageBridgeSettings);
  const textStyle = useMemo(() => ({ color: theme.colors.foreground }), [theme]);

  if (settings.status === "loading") {
    return <Text style={textStyle}>Loading settings...</Text>;
  }

  if (settings.status !== "ready") {
    return (
      <SettingsSection title="Usage Bridge">
        <SettingsCard>
          <SettingsRow label="Failed to load settings" error={settings.error}>
            <Text style={textStyle}>Reload or reset plugin settings to recover.</Text>
          </SettingsRow>
          <SettingsAction label="Retry" actionLabel="Reload" onPress={() => void settings.reload()} />
          {settings.status === "invalid" ? (
            <SettingsAction
              label="Restore defaults"
              actionLabel="Reset"
              onPress={() => void settings.reset()}
            />
          ) : null}
        </SettingsCard>
      </SettingsSection>
    );
  }

  return <SettingsControls settings={settings} theme={theme} />;
}
