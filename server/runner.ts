import { execFile } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import { access, readdir, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { UsageAccount, UsageReport, UsageScope } from "@getpaseo/plugin/server/usage";
import type { UsageBridgeSettingsValues } from "../shared/settings";
import {
  buildFallbackAccount,
  buildScriptErrorAccount,
  parseScriptStdout,
  sanitizeAccountKey,
  summarizeReport,
  type NormalizedAccount,
} from "./normalize";
import {
  humanizeScriptName,
  refreshPolicies,
  scriptRefreshPolicy,
  shouldSkipScriptFilename,
  type RefreshPolicy,
} from "./sources";

const MAX_STDOUT_BYTES = 2 * 1024 * 1024;
const MAX_CONCURRENCY = 6;

export interface ScriptFile {
  name: string;
  path: string;
}

export interface ScriptExecutionRecord {
  scriptName: string;
  ok: boolean;
  durationMs: number;
  executedAtMs: number;
  usedFallback: boolean;
  error: string | null;
  accounts: NormalizedAccount[];
}

interface LastGoodSnapshot {
  observedAt: string;
  accounts: NormalizedAccount[];
}

export function resolveScriptsDir(rawDir: string): string {
  const trimmed = rawDir.trim();
  if (trimmed === "~") {
    return os.homedir();
  }
  if (trimmed.startsWith("~/")) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return path.resolve(trimmed);
}

export async function listExecutableScripts(
  scriptsDir: string,
): Promise<{ dirExists: boolean; scripts: ScriptFile[] }> {
  let entries: string[];
  try {
    entries = await readdir(scriptsDir);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT" || code === "ENOTDIR") {
      return { dirExists: false, scripts: [] };
    }
    throw error;
  }

  entries.sort((a, b) => a.localeCompare(b));

  const scripts: ScriptFile[] = [];
  for (const name of entries) {
    if (shouldSkipScriptFilename(name)) continue;
    const fullPath = path.join(scriptsDir, name);
    try {
      const info = await stat(fullPath);
      if (!info.isFile()) continue;
      await access(fullPath, fsConstants.X_OK);
      scripts.push({ name, path: fullPath });
    } catch {
      // Skip non-executable files, dangling symlinks, or unreadable entries.
    }
  }

  return { dirExists: true, scripts };
}

function formatExecError(error: unknown, stderr: string, timeoutMs: number): string {
  const err = error as NodeJS.ErrnoException & { killed?: boolean; signal?: string; code?: string | number };
  if (err?.killed || err?.signal === "SIGTERM") {
    return `Timed out after ${Math.round(timeoutMs / 1000)}s`;
  }
  const cleanStderr = stderr.trim().split("\n").slice(-3).join(" | ").trim();
  if (cleanStderr) {
    return cleanStderr.slice(0, 400);
  }
  if (err?.code !== undefined) {
    return `Exited with code ${String(err.code)}`;
  }
  return err?.message || "Script execution failed";
}

async function execScriptRaw(
  script: ScriptFile,
  options: { timeoutMs: number; scopeKind: "global" | "session"; scriptsDir: string },
): Promise<{ stdout: string; stderr: string; durationMs: number }> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    execFile(
      script.path,
      [],
      {
        timeout: options.timeoutMs,
        maxBuffer: MAX_STDOUT_BYTES,
        windowsHide: true,
        env: {
          ...process.env,
          PASEO_USAGE_BRIDGE: "1",
          PASEO_USAGE_SCOPE: options.scopeKind,
          PASEO_USAGE_SCRIPTS_DIR: options.scriptsDir,
        },
      },
      (error, stdout, stderr) => {
        const durationMs = Date.now() - started;
        if (error) {
          reject({
            message: formatExecError(error, stderr ?? "", options.timeoutMs),
            durationMs,
          });
          return;
        }
        resolve({ stdout: stdout ?? "", stderr: stderr ?? "", durationMs });
      },
    );
  });
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function next(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await worker(items[idx]);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => next());
  await Promise.all(workers);
  return results;
}

export class UsageBridgeRunner {
  private readonly batchCache = new Map<string, ScriptExecutionRecord>();
  private readonly lastGoodCache = new Map<string, LastGoodSnapshot>();
  private readonly inflight = new Map<string, Promise<ScriptExecutionRecord>>();

  clearCache(): void {
    this.batchCache.clear();
    this.lastGoodCache.clear();
  }

  private cacheKey(scriptsDir: string, scriptName: string): string {
    return `${scriptsDir}::${scriptName}`;
  }

  private async runOne(
    scriptsDir: string,
    script: ScriptFile,
    settings: UsageBridgeSettingsValues,
    scopeKind: "global" | "session",
    forceRefresh: boolean,
    discoveryTtlMs?: number,
  ): Promise<ScriptExecutionRecord> {
    const key = this.cacheKey(scriptsDir, script.name);
    if (!forceRefresh) {
      const cached = this.batchCache.get(key);
      // Paseo caches fetch results, but can rediscover accounts much more often.
      // Reuse successful discovery until the source expires. Fetch keeps its short batch cache.
      const ttlMs = cached?.ok && cached.accounts.length && discoveryTtlMs
        ? discoveryTtlMs
        : settings.batchCacheSeconds * 1000;
      if (cached && Date.now() - cached.executedAtMs < ttlMs) {
        return cached;
      }
    }

    const existing = this.inflight.get(key);
    if (existing) {
      return existing;
    }

    const promise = this.executeAndCache(scriptsDir, script, settings, scopeKind, key);
    this.inflight.set(key, promise);
    try {
      return await promise;
    } finally {
      this.inflight.delete(key);
    }
  }

  private async executeAndCache(
    scriptsDir: string,
    script: ScriptFile,
    settings: UsageBridgeSettingsValues,
    scopeKind: "global" | "session",
    key: string,
  ): Promise<ScriptExecutionRecord> {
    const timeoutMs = settings.timeoutSeconds * 1000;
    const started = Date.now();

    try {
      const { stdout, durationMs } = await execScriptRaw(script, {
        timeoutMs,
        scopeKind,
        scriptsDir,
      });
      const accounts = parseScriptStdout(script.name, stdout);
      const nowIso = new Date().toISOString();
      const record: ScriptExecutionRecord = {
        scriptName: script.name,
        ok: true,
        durationMs,
        executedAtMs: Date.now(),
        usedFallback: false,
        error: null,
        accounts,
      };
      this.batchCache.set(key, record);
      if (accounts.some((item) => item.report.status === "available")) {
        this.lastGoodCache.set(key, { observedAt: nowIso, accounts });
      }
      return record;
    } catch (caught) {
      const durationMs =
        typeof (caught as { durationMs?: number })?.durationMs === "number"
          ? (caught as { durationMs: number }).durationMs
          : Date.now() - started;
      const errorMessage =
        typeof (caught as { message?: string })?.message === "string"
          ? (caught as { message: string }).message
          : caught instanceof Error
            ? caught.message
            : String(caught);

      const previous = settings.fallbackToLastGood ? this.lastGoodCache.get(key) : undefined;
      if (previous && previous.accounts.length > 0) {
        const fallbackAccounts = previous.accounts.map((item) =>
          buildFallbackAccount(item, errorMessage, previous.observedAt),
        );
        const record: ScriptExecutionRecord = {
          scriptName: script.name,
          ok: false,
          durationMs,
          executedAtMs: Date.now(),
          usedFallback: true,
          error: errorMessage,
          accounts: fallbackAccounts,
        };
        this.batchCache.set(key, record);
        return record;
      }

      const errorAccounts = settings.showScriptErrors
        ? [buildScriptErrorAccount(script.name, errorMessage)]
        : [];
      const record: ScriptExecutionRecord = {
        scriptName: script.name,
        ok: false,
        durationMs,
        executedAtMs: Date.now(),
        usedFallback: false,
        error: errorMessage,
        accounts: errorAccounts,
      };
      this.batchCache.set(key, record);
      return record;
    }
  }

  async discover(
    scope: UsageScope,
    settings: UsageBridgeSettingsValues,
    filter?: {
      policy?: RefreshPolicy;
      onlyScript?: string;
      matchSource?: string | null;
      excludeScripts?: ReadonlySet<string>;
    },
  ): Promise<UsageAccount[]> {
    if (!settings.enabled) {
      return [];
    }

    const scriptsDir = resolveScriptsDir(settings.scriptsDir);
    const { dirExists, scripts } = await listExecutableScripts(scriptsDir);
    if (!dirExists || scripts.length === 0) {
      return [];
    }

    const targetScripts = scripts.filter((script) => {
      if (filter?.onlyScript !== undefined && script.name !== filter.onlyScript) {
        return false;
      }
      if (filter?.excludeScripts?.has(script.name)) {
        return false;
      }
      return scriptRefreshPolicy(script.path) === (filter?.policy ?? "api");
    });

    if (targetScripts.length === 0) {
      return [];
    }

    const policy = filter?.policy ?? "api";
    if (policy === "manual") {
      // Discovery is automatic even on manual sources. Use a stable card identity
      // without running the script to learn the account name.
      if (scope.kind !== "global") return [];
      return targetScripts.map(({ name }) => {
        const key = sanitizeAccountKey(name);
        return { key, label: humanizeScriptName(name), input: { script: name, key } };
      });
    }

    const records = await mapWithConcurrency(targetScripts, MAX_CONCURRENCY, (script) =>
      this.runOne(scriptsDir, script, settings, scope.kind, false, refreshPolicies[policy].cacheTtlMs),
    );

    const accounts: UsageAccount[] = [];
    const seenKeys = new Set<string>();

    for (const record of records) {
      for (const item of record.accounts) {
        if (filter?.matchSource && item.sourceKey !== filter.matchSource) {
          continue;
        }
        if (scope.kind === "session") {
          if (!item.account.provider || item.account.provider !== scope.provider) {
            continue;
          }
        }
        if (seenKeys.has(item.account.key)) {
          continue;
        }
        seenKeys.add(item.account.key);
        accounts.push(item.account);
      }
    }

    return accounts;
  }

  async fetch(
    input: { script: string; key: string },
    settings: UsageBridgeSettingsValues,
    policy: RefreshPolicy = "api",
    matchSource?: string | null,
  ): Promise<UsageReport> {
    if (!settings.enabled) {
      return {
        status: "unavailable",
        problem: { kind: "no_quota", detail: "Usage Bridge is disabled in plugin settings." },
      };
    }

    const scriptsDir = resolveScriptsDir(settings.scriptsDir);
    const { dirExists, scripts } = await listExecutableScripts(scriptsDir);
    if (!dirExists) {
      return {
        status: "error",
        error: `Scripts directory not found: ${scriptsDir}`,
      };
    }

    const script = scripts.find((s) => s.name === input.script);
    if (!script) {
      return {
        status: "error",
        error: `Script "${input.script}" is missing or no longer executable.`,
      };
    }

    if (scriptRefreshPolicy(script.path) !== policy) {
      return { status: "error", error: "Refresh policy changed. Reload Usage Bridge." };
    }
    const record = await this.runOne(scriptsDir, script, settings, "global", false);
    if (policy === "manual") {
      const accounts = record.accounts.filter((item) => !matchSource || item.sourceKey === matchSource);
      if (accounts.length === 1) return accounts[0].report;
      return { status: "error", error: record.error ?? "Manual refresh requires one account per card. Use @source for multiple accounts and reload Usage Bridge." };
    }
    const matched = record.accounts.find((item) => item.account.key === input.key);
    if (matched) {
      return matched.report;
    }

    if (record.error) {
      return { status: "error", error: record.error };
    }

    return {
      status: "unavailable",
      problem: {
        kind: "no_quota",
        detail: `Account "${input.key}" was not returned by ${input.script}.`,
      },
    };
  }

  async inspect(settings: UsageBridgeSettingsValues, forceRefresh = true) {
    const scriptsDir = resolveScriptsDir(settings.scriptsDir);
    const { dirExists, scripts } = await listExecutableScripts(scriptsDir);

    if (!dirExists || scripts.length === 0) {
      return {
        enabled: settings.enabled,
        scriptsDir,
        dirExists,
        totalAccounts: 0,
        scripts: [],
      };
    }

    const scriptViews = await mapWithConcurrency(scripts, MAX_CONCURRENCY, async (script) => {
      const policy = scriptRefreshPolicy(script.path);
      if (policy === "manual") {
        return {
          name: script.name, policy, ok: true, durationMs: 0, accountCount: 0,
          usedFallback: false, error: null, accounts: [],
        };
      }
      const record = await this.runOne(
        scriptsDir, script, settings, "global", forceRefresh, refreshPolicies[policy].cacheTtlMs,
      );
      return {
        name: record.scriptName,
        policy,
        ok: record.ok,
        durationMs: record.durationMs,
        accountCount: record.accounts.length,
        usedFallback: record.usedFallback,
        error: record.error,
        accounts: record.accounts.map((item) => ({
          key: item.account.key,
          label: item.account.label ?? item.account.key,
          status: item.report.status,
          summary: summarizeReport(item.report),
        })),
      };
    });

    return {
      enabled: settings.enabled,
      scriptsDir,
      dirExists,
      totalAccounts: scriptViews.reduce((sum, s) => sum + s.accountCount, 0),
      scripts: scriptViews,
    };
  }
}
