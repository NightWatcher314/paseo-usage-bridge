import assert from "node:assert/strict";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { UsageBridgeRunner, listExecutableScripts } from "../server/runner";
import { defaultUsageBridgeSettings } from "../shared/settings";

async function withTempDir(fn: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "usage-bridge-test-"));
  try {
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("listExecutableScripts ignores dotfiles, non-executable files, and disabled suffixes", async () => {
  await withTempDir(async (dir) => {
    const active = path.join(dir, "01-good.sh");
    const nonExec = path.join(dir, "02-not-exec.sh");
    const hidden = path.join(dir, ".secret.env");
    const disabled = path.join(dir, "03-old.sh.disabled");
    const readme = path.join(dir, "README.md");

    await writeFile(active, "#!/usr/bin/env bash\necho '{}'\n");
    await chmod(active, 0o755);
    await writeFile(nonExec, "#!/usr/bin/env bash\necho '{}'\n");
    await chmod(nonExec, 0o644);
    await writeFile(hidden, "API_KEY=123\n");
    await chmod(hidden, 0o755);
    await writeFile(disabled, "#!/usr/bin/env bash\necho '{}'\n");
    await chmod(disabled, 0o755);
    await writeFile(readme, "# readme\n");
    await chmod(readme, 0o755);

    const res = await listExecutableScripts(dir);
    assert.equal(res.dirExists, true);
    assert.deepEqual(
      res.scripts.map((s) => s.name),
      ["01-good.sh"],
    );
  });
});

test("UsageBridgeRunner discovers multi-account script, reuses batch cache on fetch, and filters session scope", async () => {
  await withTempDir(async (dir) => {
    const counterFile = path.join(dir, ".run-count");
    const scriptPath = path.join(dir, "pool.sh");

    await writeFile(
      scriptPath,
      `#!/usr/bin/env bash
count=0
if [ -f "${counterFile}" ]; then count=$(cat "${counterFile}"); fi
count=$((count + 1))
echo "$count" > "${counterFile}"
cat <<'JSON'
{
  "accounts": [
    {
      "key": "pool-a",
      "label": "Pool A",
      "provider": "claude",
      "windows": [{"id": "5h", "label": "5-hour", "shortLabel": "5h", "usedPct": 10, "summary": true}]
    },
    {
      "key": "pool-b",
      "label": "Pool B",
      "provider": "codex",
      "windows": [{"id": "5h", "label": "5-hour", "shortLabel": "5h", "usedPct": 50, "summary": true}]
    }
  ]
}
JSON
`,
    );
    await chmod(scriptPath, 0o755);

    const runner = new UsageBridgeRunner();
    const settings = { ...defaultUsageBridgeSettings(), scriptsDir: dir, batchCacheSeconds: 60 };

    const globalAccounts = await runner.discover({ kind: "global" }, settings);
    assert.equal(globalAccounts.length, 2);

    const reportA = await runner.fetch({ script: "pool.sh", key: "pool-a" }, settings);
    const reportB = await runner.fetch({ script: "pool.sh", key: "pool-b" }, settings);
    assert.equal(reportA.status, "available");
    assert.equal(reportB.status, "available");

    // Batch cache should ensure the script only executed once across discover + 2 fetches.
    const runs = Number((await (await import("node:fs/promises")).readFile(counterFile, "utf8")).trim());
    assert.equal(runs, 1);

    // Session scope should only surface matching provider accounts.
    const claudeSession = await runner.discover(
      { kind: "session", provider: "claude", env: {} },
      settings,
    );
    assert.deepEqual(
      claudeSession.map((a) => a.key),
      ["pool-a"],
    );
  });
});

test("UsageBridgeRunner falls back to last good snapshot on transient failure", async () => {
  await withTempDir(async (dir) => {
    const flagFile = path.join(dir, ".fail-now");
    const scriptPath = path.join(dir, "flaky.sh");

    await writeFile(
      scriptPath,
      `#!/usr/bin/env bash
if [ -f "${flagFile}" ]; then
  echo "upstream 500" >&2
  exit 1
fi
echo '{"key":"flaky-acct","label":"Flaky","windows":[{"id":"5h","label":"5-hour","usedPct":20}]}'
`,
    );
    await chmod(scriptPath, 0o755);

    const runner = new UsageBridgeRunner();
    const settings = {
      ...defaultUsageBridgeSettings(),
      scriptsDir: dir,
      batchCacheSeconds: 0,
      fallbackToLastGood: true,
    };

    const first = await runner.discover({ kind: "global" }, settings);
    assert.equal(first.length, 1);

    await writeFile(flagFile, "1");
    const fallbackReport = await runner.fetch({ script: "flaky.sh", key: "flaky-acct" }, settings);
    assert.equal(fallbackReport.status, "available");
    if (fallbackReport.status === "available") {
      assert.equal(fallbackReport.windows[0].usedPct, 20);
      assert.ok(fallbackReport.details?.some((d) => d.id === "usage-bridge-stale"));
    }

    const inspection = await runner.inspect(settings, true);
    assert.equal(inspection.scripts[0].ok, false);
    assert.equal(inspection.scripts[0].usedFallback, true);
    assert.match(inspection.scripts[0].error ?? "", /upstream 500/);
  });
});
