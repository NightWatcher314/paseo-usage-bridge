import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const toneSchema = z.enum(["default", "ok", "warning", "danger"]);

export const scriptWindowSchema = z.object({
  id: z.string().trim().min(1).max(128),
  label: z.string().trim().min(1).max(128),
  shortLabel: z.string().max(32).optional(),
  summary: z.boolean().optional(),
  usedPct: z.number().min(0).max(100).nullable().optional(),
  remainingPct: z.number().min(0).max(100).nullable().optional(),
  resetsAt: z.string().nullable().optional(),
  durationSeconds: z.number().positive().optional(),
  runsOutAt: z.string().nullable().optional(),
  shortfallPct: z.number().min(0).max(100).nullable().optional(),
  tone: toneSchema.optional(),
});

export const scriptBalanceSchema = z.object({
  id: z.string().trim().min(1).max(128),
  label: z.string().trim().min(1).max(128),
  shortLabel: z.string().max(32).optional(),
  used: z.number().nullable().optional(),
  remaining: z.number().nullable().optional(),
  limit: z.number().nullable().optional(),
  unit: z.enum(["usd", "credits", "requests", "tokens"]),
  resetsAt: z.string().nullable().optional(),
  tone: toneSchema.optional(),
});

export const scriptDetailSchema = z.object({
  id: z.string().trim().min(1).max(128),
  label: z.string().trim().min(1).max(128),
  value: z.string().max(512),
  tone: toneSchema.optional(),
});

export const scriptProblemSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("expired"),
    expiresAt: z.string().min(1),
    refreshedBy: z.string().trim().min(1).max(64).optional(),
  }),
  z.object({
    kind: z.literal("rejected"),
    status: z.number().int().min(100).max(599),
    refreshedBy: z.string().trim().min(1).max(64).optional(),
  }),
  z.object({
    kind: z.literal("no_quota"),
    detail: z.string().min(1).max(512),
  }),
]);

export const scriptAccountSchema = z.object({
  key: z.string().trim().min(1).max(256).optional(),
  label: z.string().trim().min(1).max(128).optional(),
  source: z.string().trim().min(1).max(64).optional(),
  harness: z.string().trim().min(1).max(64).optional(),
  provider: z.string().trim().min(1).max(64).optional(),
  status: z.enum(["available", "unavailable", "error"]).optional(),
  planLabel: z.string().trim().min(1).max(128).optional(),
  observedAt: z.string().optional(),
  windows: z.array(scriptWindowSchema).optional(),
  balances: z.array(scriptBalanceSchema).optional(),
  details: z.array(scriptDetailSchema).optional(),
  problem: scriptProblemSchema.optional(),
  error: z.string().max(1000).optional(),
});

export const scriptMultiOutputSchema = z.object({
  accounts: z.array(scriptAccountSchema),
});

export const scriptOutputSchema = z.union([
  scriptMultiOutputSchema,
  scriptAccountSchema,
]);

export type ScriptWindow = z.infer<typeof scriptWindowSchema>;
export type ScriptBalance = z.infer<typeof scriptBalanceSchema>;
export type ScriptDetail = z.infer<typeof scriptDetailSchema>;
export type ScriptProblem = z.infer<typeof scriptProblemSchema>;
export type ScriptAccount = z.infer<typeof scriptAccountSchema>;
export type ScriptOutput = z.infer<typeof scriptOutputSchema>;

export const usageAccountInputSchema = z
  .object({
    script: z.string().min(1).max(255),
    key: z.string().min(1).max(128),
  })
  .strict();

export type UsageAccountInput = z.infer<typeof usageAccountInputSchema>;

export const inspectScriptsRpc = defineRpc({
  name: "scripts.inspect",
  input: z.object({
    forceRefresh: z.boolean().optional(),
  }),
  output: z.object({
    enabled: z.boolean(),
    scriptsDir: z.string(),
    dirExists: z.boolean(),
    totalAccounts: z.number().int().nonnegative(),
    scripts: z.array(
      z.object({
        name: z.string(),
        ok: z.boolean(),
        policy: z.enum(["local", "api", "limited", "manual"]),
        durationMs: z.number().nonnegative(),
        accountCount: z.number().int().nonnegative(),
        usedFallback: z.boolean(),
        error: z.string().nullable(),
        accounts: z.array(
          z.object({
            key: z.string(),
            label: z.string(),
            status: z.enum(["available", "unavailable", "error"]),
            summary: z.string(),
          }),
        ),
      }),
    ),
  }),
});
