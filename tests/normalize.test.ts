import assert from "node:assert/strict";
import test from "node:test";
import {
  buildFallbackAccount,
  buildScriptErrorAccount,
  parseScriptStdout,
  sanitizeAccountKey,
  summarizeReport,
} from "../server/normalize";

test("sanitizeAccountKey preserves clean keys and hashes emails/invalid chars", () => {
  assert.equal(sanitizeAccountKey("roamai-aws-max1"), "roamai-aws-max1");

  const fromEmail = sanitizeAccountKey("alice@example.com");
  assert.match(fromEmail, /^[A-Za-z0-9._-]{1,128}$/);
  assert.ok(!fromEmail.includes("@"));
  assert.ok(!fromEmail.includes("example.com"));

  const fromSpaces = sanitizeAccountKey("My Account / #1");
  assert.match(fromSpaces, /^[A-Za-z0-9._-]{1,128}$/);
});

test("parseScriptStdout parses single-account shorthand and computes complementary pct & tone", () => {
  const stdout = JSON.stringify({
    label: "My Relay",
    planLabel: "Pro",
    windows: [
      { id: "5h", label: "5-hour", shortLabel: "5h", usedPct: 25, durationSeconds: 18000, summary: true },
      { id: "7d", label: "7-day", shortLabel: "7d", remainingPct: 10, durationSeconds: 604800 },
      { id: "burst", label: "Burst", remainingPct: 3 },
    ],
    balances: [{ id: "usd", label: "Balance", shortLabel: "$", remaining: 42.5, unit: "usd" }],
  });

  const items = parseScriptStdout("my-relay.sh", stdout);
  assert.equal(items.length, 1);
  const [item] = items;
  assert.equal(item.account.key, "my-relay");
  assert.equal(item.account.label, "My Relay");
  assert.deepEqual(item.account.input, { script: "my-relay.sh", key: "my-relay" });
  assert.equal(item.report.status, "available");

  if (item.report.status === "available") {
    assert.equal(item.report.windows[0].usedPct, 25);
    assert.equal(item.report.windows[0].remainingPct, 75);
    assert.equal(item.report.windows[0].tone, "ok");

    assert.equal(item.report.windows[1].usedPct, 90);
    assert.equal(item.report.windows[1].remainingPct, 10);
    assert.equal(item.report.windows[1].tone, "warning");

    assert.equal(item.report.windows[2].usedPct, 97);
    assert.equal(item.report.windows[2].tone, "danger");

    assert.equal(item.report.balances?.[0].shortLabel, "$");
    assert.equal(item.report.balances?.[0].remaining, 42.5);
    assert.equal(item.report.balances?.[0].tone, "ok");
  }
});

test("parseScriptStdout parses multi-account envelope and deduplicates colliding keys", () => {
  const stdout = JSON.stringify({
    accounts: [
      { key: "dup", label: "Server 1", provider: "claude", windows: [{ id: "5h", label: "5h", usedPct: 3 }] },
      { key: "dup", label: "Server 2", provider: "claude", windows: [{ id: "5h", label: "5h", usedPct: 33 }] },
      { key: "ws", label: "Workspace", status: "unavailable", problem: { kind: "rejected", status: 401 } },
    ],
  });

  const items = parseScriptStdout("roamai.py", stdout);
  assert.equal(items.length, 3);
  assert.equal(items[0].account.key, "dup");
  assert.equal(items[1].account.key, "dup-2");
  assert.equal(items[2].report.status, "unavailable");
  assert.equal(summarizeReport(items[2].report), "Rejected (HTTP 401)");
});

test("parseScriptStdout rejects invalid JSON and invalid schema", () => {
  assert.throws(() => parseScriptStdout("bad.sh", ""), /empty stdout/i);
  assert.throws(() => parseScriptStdout("bad.sh", "{oops"), /Invalid JSON/i);
  assert.throws(
    () => parseScriptStdout("bad.sh", JSON.stringify({ windows: [{ id: "5h", label: "5h", usedPct: 200 }] })),
    /schema mismatch/i,
  );
});

test("buildFallbackAccount attaches stale warning without losing windows", () => {
  const [original] = parseScriptStdout(
    "roamai.py",
    JSON.stringify({
      key: "roamai-1",
      label: "RoamAI 1",
      windows: [{ id: "5h", label: "5-hour", shortLabel: "5h", usedPct: 12 }],
    }),
  );

  const fallback = buildFallbackAccount(original, "HTTP 500", "2026-11-27T09:00:00Z");
  assert.equal(fallback.report.status, "available");
  if (fallback.report.status === "available") {
    assert.equal(fallback.report.observedAt, "2026-11-27T09:00:00Z");
    assert.equal(fallback.report.windows.length, 1);
    assert.ok(fallback.report.details?.some((d) => d.id === "usage-bridge-stale" && d.tone === "warning"));
  }
});

test("buildScriptErrorAccount produces valid error card", () => {
  const errCard = buildScriptErrorAccount("broken script.py", "Connection refused");
  assert.match(errCard.account.key, /^[A-Za-z0-9._-]{1,128}$/);
  assert.equal(errCard.report.status, "error");
  assert.equal(summarizeReport(errCard.report), "Error: Connection refused");
});
