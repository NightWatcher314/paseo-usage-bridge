import path from "node:path";
import {
  balanceToneFromRemaining,
  hashAccountKey,
  toneFromUsedPct,
  unavailable,
  usedPctOf,
  type UsageAccount,
  type UsageBalance,
  type UsageDetail,
  type UsageReport,
  type UsageWindow,
} from "@getpaseo/plugin/server/usage";
import {
  scriptOutputSchema,
  type ScriptAccount,
  type ScriptBalance,
  type ScriptWindow,
} from "../shared/protocol";

const SAFE_KEY_RE = /^[A-Za-z0-9._-]{1,128}$/;

export interface NormalizedAccount {
  account: UsageAccount;
  report: UsageReport;
  sourceKey: string | null;
}

export function scriptStem(scriptName: string): string {
  const base = path.basename(scriptName);
  const ext = path.extname(base);
  const stem = ext && ext.length < base.length ? base.slice(0, -ext.length) : base;
  return stem || base;
}

/**
 * Guarantees every account key satisfies Paseo's [A-Za-z0-9._-]{1,128} rule
 * and never exposes raw email addresses in keys.
 */
export function sanitizeAccountKey(rawKey: string, fallbackPrefix = "account"): string {
  const trimmed = rawKey.trim();
  if (trimmed && SAFE_KEY_RE.test(trimmed) && !trimmed.includes("@")) {
    return trimmed;
  }

  const slug = trimmed
    .replace(/@.*/, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  const hash = hashAccountKey(trimmed || fallbackPrefix);
  const prefix = slug || fallbackPrefix.replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 32) || "acct";
  const combined = `${prefix}-${hash}`;
  return combined.slice(0, 128);
}

function clampPct(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value * 10) / 10));
}

export function normalizeWindow(win: ScriptWindow): UsageWindow {
  let usedPct = win.usedPct ?? null;
  let remainingPct = win.remainingPct ?? null;

  if (usedPct !== null && remainingPct === null) {
    usedPct = clampPct(usedPct);
    remainingPct = clampPct(100 - usedPct);
  } else if (remainingPct !== null && usedPct === null) {
    remainingPct = clampPct(remainingPct);
    usedPct = clampPct(100 - remainingPct);
  } else if (usedPct !== null && remainingPct !== null) {
    usedPct = clampPct(usedPct);
    remainingPct = clampPct(remainingPct);
  }

  const normalized: UsageWindow = {
    id: win.id,
    label: win.label,
    ...(win.shortLabel !== undefined ? { shortLabel: win.shortLabel } : {}),
    ...(win.summary !== undefined ? { summary: win.summary } : {}),
    ...(usedPct !== null ? { usedPct } : {}),
    ...(remainingPct !== null ? { remainingPct } : {}),
    ...(win.resetsAt !== undefined ? { resetsAt: win.resetsAt } : {}),
    ...(win.durationSeconds !== undefined ? { durationSeconds: win.durationSeconds } : {}),
    ...(win.runsOutAt !== undefined ? { runsOutAt: win.runsOutAt } : {}),
    ...(win.shortfallPct !== undefined ? { shortfallPct: win.shortfallPct } : {}),
    tone: win.tone ?? (usedPct !== null ? toneFromUsedPct(usedPct) : "default"),
  };

  return normalized;
}

export function normalizeBalance(balance: ScriptBalance): UsageBalance {
  const pct = usedPctOf(balance.used, balance.limit);
  const derivedTone =
    balance.tone ??
    (pct !== null ? toneFromUsedPct(pct) : balanceToneFromRemaining(balance.remaining));

  return {
    id: balance.id,
    label: balance.label,
    ...(balance.shortLabel !== undefined ? { shortLabel: balance.shortLabel } : {}),
    ...(balance.used !== undefined ? { used: balance.used } : {}),
    ...(balance.remaining !== undefined ? { remaining: balance.remaining } : {}),
    ...(balance.limit !== undefined ? { limit: balance.limit } : {}),
    unit: balance.unit,
    ...(balance.resetsAt !== undefined ? { resetsAt: balance.resetsAt } : {}),
    ...(derivedTone !== undefined ? { tone: derivedTone } : {}),
  };
}

export function normalizeAccountEntry(
  scriptName: string,
  entry: ScriptAccount,
  index: number,
  totalCount: number,
): NormalizedAccount {
  const stem = scriptStem(scriptName);
  const rawKey = entry.key ?? (totalCount > 1 ? `${stem}-${index + 1}` : stem);
  const key = sanitizeAccountKey(rawKey, stem);
  const label = entry.label ?? (totalCount > 1 ? `${stem} #${index + 1}` : stem);

  const account: UsageAccount = {
    key,
    label,
    ...(entry.harness ? { harness: entry.harness } : {}),
    ...(entry.provider ? { provider: entry.provider } : {}),
    input: {
      script: scriptName,
      key,
    },
  };

  const status = entry.status ?? "available";

  if (status === "error") {
    return {
      account,
      sourceKey: entry.source ?? null,
      report: {
        status: "error",
        error: entry.error?.trim() || `Script ${scriptName} reported an error.`,
      },
    };
  }

  if (status === "unavailable") {
    const problem = entry.problem ?? {
      kind: "no_quota" as const,
      detail: entry.error?.trim() || "Quota currently unavailable.",
    };
    return {
      account,
      sourceKey: entry.source ?? null,
      report: unavailable(problem),
    };
  }

  const windows = (entry.windows ?? []).map(normalizeWindow);
  const balances = entry.balances?.map(normalizeBalance);
  const details: UsageDetail[] | undefined = entry.details?.map((detail) => ({
    id: detail.id,
    label: detail.label,
    value: detail.value,
    ...(detail.tone ? { tone: detail.tone } : {}),
  }));

  const report: UsageReport = {
    status: "available",
    ...(entry.planLabel ? { planLabel: entry.planLabel } : {}),
    ...(entry.observedAt ? { observedAt: entry.observedAt } : {}),
    windows,
    ...(balances && balances.length > 0 ? { balances } : {}),
    ...(details && details.length > 0 ? { details } : {}),
  };

  return { account, sourceKey: entry.source ?? null, report };
}

export function parseScriptStdout(scriptName: string, stdout: string): NormalizedAccount[] {
  const trimmed = stdout.trim();
  if (!trimmed) {
    throw new Error("Script produced empty stdout (expected JSON).");
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(trimmed);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid JSON on stdout: ${msg}`);
  }

  const validated = scriptOutputSchema.safeParse(parsedJson);
  if (!validated.success) {
    const firstIssue = validated.error.issues[0];
    const loc = firstIssue?.path.length ? firstIssue.path.join(".") : "root";
    throw new Error(`Output schema mismatch at ${loc}: ${firstIssue?.message ?? "invalid shape"}`);
  }

  const rawEntries: ScriptAccount[] =
    "accounts" in validated.data ? validated.data.accounts : [validated.data];

  const seenKeys = new Set<string>();
  return rawEntries.map((entry, idx) => {
    const item = normalizeAccountEntry(scriptName, entry, idx, rawEntries.length);
    let uniqueKey = item.account.key;
    let suffix = 2;
    while (seenKeys.has(uniqueKey)) {
      uniqueKey = `${item.account.key.slice(0, 120)}-${suffix}`;
      suffix += 1;
    }
    seenKeys.add(uniqueKey);
    if (uniqueKey !== item.account.key) {
      return {
        account: {
          ...item.account,
          key: uniqueKey,
          input: { script: scriptName, key: uniqueKey },
        },
        sourceKey: item.sourceKey,
        report: item.report,
      };
    }
    return item;
  });
}

export function buildFallbackAccount(
  previous: NormalizedAccount,
  reason: string,
  previousObservedAt: string,
): NormalizedAccount {
  if (previous.report.status !== "available") {
    return previous;
  }

  const shortReason = reason.length > 120 ? `${reason.slice(0, 117)}...` : reason;
  const staleDetail: UsageDetail = {
    id: "usage-bridge-stale",
    label: "Cached",
    value: `Refresh failed: ${shortReason}`,
    tone: "warning",
  };

  return {
    account: previous.account,
    sourceKey: previous.sourceKey,
    report: {
      ...previous.report,
      observedAt: previous.report.observedAt ?? previousObservedAt,
      details: [
        ...(previous.report.details ?? []).filter((d) => d.id !== "usage-bridge-stale"),
        staleDetail,
      ],
    },
  };
}

export function buildScriptErrorAccount(scriptName: string, message: string): NormalizedAccount {
  const stem = scriptStem(scriptName);
  const key = sanitizeAccountKey(`script-error-${stem}`, "script-error");
  return {
    account: {
      key,
      label: stem,
      input: {
        script: scriptName,
        key,
      },
    },
    sourceKey: null,
    report: {
      status: "error",
      error: message,
    },
  };
}

export function summarizeReport(report: UsageReport): string {
  if (report.status === "error") {
    return `Error: ${report.error}`;
  }
  if (report.status === "unavailable") {
    switch (report.problem.kind) {
      case "expired":
        return `Expired (${report.problem.expiresAt})`;
      case "rejected":
        return `Rejected (HTTP ${report.problem.status})`;
      case "no_quota":
        return report.problem.detail;
    }
  }

  const parts: string[] = [];
  for (const w of report.windows.slice(0, 3)) {
    const tag = w.shortLabel || w.label;
    if (w.usedPct !== null && w.usedPct !== undefined) {
      parts.push(`${tag} ${w.usedPct}%`);
    } else if (w.remainingPct !== null && w.remainingPct !== undefined) {
      parts.push(`${tag} ${w.remainingPct}% left`);
    }
  }
  for (const b of (report.balances ?? []).slice(0, 2)) {
    if (b.remaining !== null && b.remaining !== undefined) {
      const valueStr = b.unit === "usd" ? `$${b.remaining.toFixed(2)}` : `${b.remaining} ${b.unit}`;
      parts.push(`${b.label} ${valueStr}`);
    }
  }
  return parts.length > 0 ? parts.join(" · ") : report.planLabel ?? "Available";
}
