import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { findSvgIconProblem } from "@getpaseo/plugin";
import {
  BUILTIN_ICON_PRESETS,
  discoverScriptSourcesSync,
  humanizeScriptName,
  parseScriptSourceSpecs,
  validateSafeSvg,
} from "../server/sources";

async function withTempDirs(fn: (scriptsDir: string, pluginRoot: string) => Promise<void>) {
  const base = await mkdtemp(path.join(os.tmpdir(), "usage-bridge-icons-"));
  const scriptsDir = path.join(base, "scripts");
  const pluginRoot = path.join(base, "plugin");
  await (await import("node:fs/promises")).mkdir(scriptsDir, { recursive: true });
  await (await import("node:fs/promises")).mkdir(pluginRoot, { recursive: true });
  await writeFile(path.join(pluginRoot, "paseo-plugin.json"), '{"id":"usage-bridge"}');
  try {
    await fn(scriptsDir, pluginRoot);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}

test("humanizeScriptName strips numeric prefix and extension", () => {
  assert.equal(humanizeScriptName("01-my-relay.sh"), "My Relay");
  assert.equal(humanizeScriptName("roamai.py"), "Roamai");
  assert.equal(humanizeScriptName("tokenapi_quota.py"), "Tokenapi Quota");
});

test("parseScriptSourceSpecs reads @name and @icon preset directives", () => {
  const header = `#!/usr/bin/env python3
# @name: RoamAI
# @icon: claude
"""RoamAI usage script."""
`;
  const specs = parseScriptSourceSpecs("roamai.py", header);
  assert.equal(specs.length, 1);
  assert.equal(specs[0].sourceId, "ub-roamai");
  assert.equal(specs[0].label, "RoamAI");
  assert.equal(specs[0].icon, "assets/icons/claude.svg");
});

test("parseScriptSourceSpecs reads multiple @source directives with per-source icon presets", () => {
  const header = `#!/usr/bin/env python3
# @source: claude | TokenAPI · Claude | claude
# @source: chatgpt | TokenAPI · ChatGPT | openai
`;
  const specs = parseScriptSourceSpecs("tokenapi-quota.py", header);
  assert.equal(specs.length, 2);
  assert.deepEqual(
    specs.map((s) => ({ id: s.sourceId, label: s.label, matchSource: s.matchSource, icon: s.icon })),
    [
      {
        id: "ub-tokenapi-quota-claude",
        label: "TokenAPI · Claude",
        matchSource: "claude",
        icon: "assets/icons/claude.svg",
      },
      {
        id: "ub-tokenapi-quota-chatgpt",
        label: "TokenAPI · ChatGPT",
        matchSource: "chatgpt",
        icon: "assets/icons/openai.svg",
      },
    ],
  );
});

test("validateSafeSvg accepts clean SVG and rejects unsafe SVG", () => {
  assert.equal(
    validateSafeSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/></svg>').ok,
    true,
  );
  assert.equal(
    validateSafeSvg('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').ok,
    false,
  );
  assert.equal(
    validateSafeSvg('<svg xmlns="http://www.w3.org/2000/svg"><rect onclick="x()"/></svg>').ok,
    false,
  );
  assert.equal(
    validateSafeSvg('<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.test/x.png"/></svg>').ok,
    false,
  );
});

test("discoverScriptSourcesSync stages valid custom SVG and sibling <stem>.svg, falls back on unsafe SVG", async () => {
  await withTempDirs(async (scriptsDir, pluginRoot) => {
    const validSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="#10B981"/></svg>';
    const unsafeSvg = '<svg xmlns="http://www.w3.org/2000/svg"><script>bad()</script></svg>';

    // 1. Explicit @icon: ./custom.svg
    await writeFile(path.join(scriptsDir, "custom.svg"), validSvg);
    const s1 = path.join(scriptsDir, "alpha.sh");
    await writeFile(s1, "#!/usr/bin/env bash\n# @name: Alpha\n# @icon: ./custom.svg\necho '{}'\n");
    await chmod(s1, 0o755);

    // 2. Sibling auto-discovery beta.svg next to beta.sh
    await writeFile(path.join(scriptsDir, "beta.svg"), validSvg);
    const s2 = path.join(scriptsDir, "beta.sh");
    await writeFile(s2, "#!/usr/bin/env bash\n# @name: Beta\necho '{}'\n");
    await chmod(s2, 0o755);

    // 3. Unsafe custom SVG falls back cleanly to default bridge icon
    await writeFile(path.join(scriptsDir, "bad.svg"), unsafeSvg);
    const s3 = path.join(scriptsDir, "gamma.sh");
    await writeFile(s3, "#!/usr/bin/env bash\n# @name: Gamma\n# @icon: ./bad.svg\necho '{}'\n");
    await chmod(s3, 0o755);

    const { specs } = discoverScriptSourcesSync(scriptsDir, pluginRoot);
    assert.equal(specs.length, 3);

    const alpha = specs.find((s) => s.label === "Alpha")!;
    const beta = specs.find((s) => s.label === "Beta")!;
    const gamma = specs.find((s) => s.label === "Gamma")!;

    assert.match(alpha.icon, /^\.custom-icons\/[a-f0-9]{16}\.svg$/);
    assert.equal(alpha.icon, beta.icon);
    const stagedContent = await readFile(path.join(pluginRoot, alpha.icon), "utf8");
    assert.equal(stagedContent, validSvg);

    assert.equal(gamma.icon, "assets/icon.svg");
  });
});

test("all built-in icon preset SVGs exist and satisfy Paseo SVG safety rules", async () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const uniqueIconPaths = new Set(Object.values(BUILTIN_ICON_PRESETS));
  assert.ok(uniqueIconPaths.size >= 10);

  for (const relPath of uniqueIconPaths) {
    const svgText = await readFile(path.join(repoRoot, relPath), "utf8");
    const safeResult = validateSafeSvg(svgText);
    assert.equal(safeResult.ok, true, `${relPath} failed validateSafeSvg: ${safeResult.ok ? "" : safeResult.reason}`);
    const paseoProblem = findSvgIconProblem(svgText);
    assert.equal(paseoProblem, null, `${relPath} failed Paseo findSvgIconProblem: ${paseoProblem}`);
  }
});
