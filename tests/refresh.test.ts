import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { UsageSourceRegistration } from "@getpaseo/plugin/server/usage";
import contribute from "../index.server";
import { UsageBridgeRunner } from "../server/runner";
import { defaultUsageBridgeSettings } from "../shared/settings";
import { parseScriptSourceSpecs } from "../server/sources";

async function fixture(t: TestContext) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "usage-refresh-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const write = (name: string, header: string, output = '{"key":"custom","windows":[]}') =>
    writeFile(path.join(dir, name), `#!/bin/sh
${header}
echo run >> "${dir}/.${name}"
echo '${output}'
`, { mode: 0o755 });
  const runs = async (name: string) =>
    (await readdir(dir)).includes("." + name)
      ? (await readFile(path.join(dir, "." + name), "utf8")).trim().split("\n").length : 0;
  const settings = { ...defaultUsageBridgeSettings(), scriptsDir: dir };
  const register = () => {
    const sources = new Map<string, UsageSourceRegistration>();
    const previous = process.env.PASEO_USAGE_SCRIPTS_DIR;
    process.env.PASEO_USAGE_SCRIPTS_DIR = dir;
    try {
      t.after(contribute({
        registerUsageSource(source: UsageSourceRegistration) { sources.set(source.id, source); },
        registerSettings: () => ({
          read: async () => ({ status: "ready", values: settings }),
          subscribe: () => () => {},
        }),
        handle() {},
      } as unknown as PluginServerContext));
    } finally {
      if (previous === undefined) delete process.env.PASEO_USAGE_SCRIPTS_DIR;
      else process.env.PASEO_USAGE_SCRIPTS_DIR = previous;
    }
    return sources;
  };
  return { settings, write, runs, register };
}

test("native refresh registration covers every card and each fallback policy", async (t) => {
  const { write, register } = await fixture(t);
  await write("token", "# @refresh: local");
  await write("quota", "# @name: Quota");
  await write("pool", "# @source: a | A\n# @source: b | B\n# @refresh: limited");
  await write("paid", "# @refresh: manual");
  const sources = register();
  for (const [id, ttl] of Object.entries({
    "ub-token": 60_000, "ub-quota": 300_000, "ub-pool-a": 900_000, "ub-pool-b": 900_000,
    "usage-bridge-local": 60_000, "usage-bridge": 300_000, "usage-bridge-limited": 900_000,
  })) assert.equal(sources.get(id)?.cacheTtlMs, ttl, id);
  for (const id of ["ub-paid", "usage-bridge-manual"]) {
    assert.equal(sources.get(id)?.refresh, "manual");
    assert.equal(sources.get(id)?.cacheTtlMs, undefined);
  }
  assert.equal(parseScriptSourceSpecs("s", "// @usage-bridge-refresh: LOCAL")[0].policy, "local");
  assert.equal(parseScriptSourceSpecs("s", "# @refresh: manaul")[0].policy, "manual");
});

test("manual scripts never run during discovery, auto fetch, or Settings inspection", async (t) => {
  const { settings, write, runs, register } = await fixture(t);
  await write("paid", "# @refresh: manual");
  const sources = register();
  await write("late", "# @refresh: manual");
  const runner = new UsageBridgeRunner();
  for (const source of sources.values()) {
    await source.discover({ kind: "global" });
    assert.deepEqual(await source.discover({ kind: "session", provider: "codex", env: {} }), []);
  }
  for (const force of [false, true]) {
    const view = await runner.inspect(settings, force);
    assert.deepEqual(view.scripts.map((s) => s.policy), ["manual", "manual"]);
  }
  for (const [name, id] of [["paid", "ub-paid"], ["late", "usage-bridge-manual"]]) {
    const [account] = await sources.get(id)!.discover({ kind: "global" });
    assert.equal((await runner.fetch({ script: name, key: name }, settings)).status, "error");
    assert.equal(await runs(name), 0);
    assert.equal((await sources.get(id)!.fetch(account.input)).status, "available");
    assert.equal(await runs(name), 1);
  }
});

test("manual multi-source scripts select each account from one shared execution", async (t) => {
  const { write, runs, register } = await fixture(t);
  await write("pool", "# @refresh: manual\n# @source: a | A\n# @source: b | B",
    '{"accounts":[{"source":"a","planLabel":"one"},{"source":"b","planLabel":"two"}]}');
  const sources = register();
  for (const [id, label] of [["ub-pool-a", "one"], ["ub-pool-b", "two"]]) {
    const source = sources.get(id)!;
    const [card] = await source.discover({ kind: "global" });
    const report = await source.fetch(card.input);
    assert.equal(report.status, "available");
    assert.equal(report.planLabel, label);
  }
  assert.equal(await runs("pool"), 1);
});

test("frequent discovery respects the source TTL, and a policy change blocks stale fetches", async (t) => {
  const { write, runs, settings } = await fixture(t);
  const runner = new UsageBridgeRunner();
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  for (const [policy, minutes] of [["local", 1], ["api", 5], ["limited", 15]] as const) {
    await write(policy, "# @refresh: " + policy);
    const discover = () => runner.discover({ kind: "global" }, settings, { policy });
    await discover();
    now += minutes * 60_000 - 1;
    await discover();
    assert.equal(await runs(policy), 1);
    now += 1;
    await discover();
    assert.equal(await runs(policy), 2);
    await write(policy, "# @refresh: manual");
    assert.deepEqual(await discover(), []);
    assert.equal((await runner.fetch({ script: policy, key: "custom" }, settings, policy)).status, "error");
    assert.equal(await runs(policy), 2);
  }
});
