import assert from "node:assert/strict";
import test from "node:test";
import { humanizeScriptName, parseScriptSourceSpecs } from "../server/sources";

test("humanizeScriptName strips numeric prefix and extension", () => {
  assert.equal(humanizeScriptName("01-my-relay.sh"), "My Relay");
  assert.equal(humanizeScriptName("roamai.py"), "Roamai");
  assert.equal(humanizeScriptName("tokenapi_quota.py"), "Tokenapi Quota");
});

test("parseScriptSourceSpecs reads @name directive from script header", () => {
  const header = `#!/usr/bin/env python3
# @name: RoamAI
"""RoamAI usage script."""
`;
  const specs = parseScriptSourceSpecs("roamai.py", header);
  assert.equal(specs.length, 1);
  assert.equal(specs[0].sourceId, "ub-roamai");
  assert.equal(specs[0].label, "RoamAI");
  assert.equal(specs[0].matchSource, null);
});

test("parseScriptSourceSpecs reads multiple @source directives from one script", () => {
  const header = `#!/usr/bin/env python3
# @source: claude | TokenAPI · Claude
# @source: chatgpt | TokenAPI · ChatGPT
`;
  const specs = parseScriptSourceSpecs("tokenapi-quota.py", header);
  assert.equal(specs.length, 2);
  assert.deepEqual(
    specs.map((s) => ({ id: s.sourceId, label: s.label, matchSource: s.matchSource })),
    [
      { id: "ub-tokenapi-quota-claude", label: "TokenAPI · Claude", matchSource: "claude" },
      { id: "ub-tokenapi-quota-chatgpt", label: "TokenAPI · ChatGPT", matchSource: "chatgpt" },
    ],
  );
});

test("parseScriptSourceSpecs falls back to humanized filename when no directive present", () => {
  const specs = parseScriptSourceSpecs("my-relay.sh", "#!/usr/bin/env bash\necho '{}'\n");
  assert.equal(specs.length, 1);
  assert.equal(specs[0].label, "My Relay");
});
