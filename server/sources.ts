import { createHash } from "node:crypto";
import {
  accessSync,
  closeSync,
  constants as fsConstants,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scriptStem } from "./normalize";

const HEADER_READ_BYTES = 4096;
const MAX_HEADER_LINES = 40;
const MAX_SVG_BYTES = 64 * 1024;
const CUSTOM_ICONS_DIR = ".custom-icons";

const IGNORED_SUFFIXES = [
  ".disabled",
  ".bak",
  ".tmp",
  ".md",
  ".txt",
  ".json",
  ".yaml",
  ".yml",
  ".env",
  ".svg",
  "~",
];

export const BUILTIN_ICON_PRESETS: Readonly<Record<string, string>> = {
  bridge: "assets/icon.svg",
  claude: "assets/icons/claude.svg",
  anthropic: "assets/icons/claude.svg",
  openai: "assets/icons/openai.svg",
  chatgpt: "assets/icons/openai.svg",
  codex: "assets/icons/openai.svg",
  gemini: "assets/icons/gemini.svg",
  google: "assets/icons/gemini.svg",
  deepseek: "assets/icons/deepseek.svg",
  server: "assets/icons/server.svg",
  pool: "assets/icons/server.svg",
  cloud: "assets/icons/cloud.svg",
  relay: "assets/icons/cloud.svg",
  coins: "assets/icons/coins.svg",
  balance: "assets/icons/coins.svg",
  bolt: "assets/icons/bolt.svg",
  zap: "assets/icons/bolt.svg",
  terminal: "assets/icons/terminal.svg",
  script: "assets/icons/terminal.svg",
};

// All cards from one script share one execution and therefore one refresh policy.
export const refreshPolicies = {
  local: { cacheTtlMs: 60_000 },
  api: { cacheTtlMs: 300_000 },
  limited: { cacheTtlMs: 900_000 },
  manual: { refresh: "manual" },
} as const;
export type RefreshPolicy = keyof typeof refreshPolicies;

function parseRefreshPolicy(header: string): RefreshPolicy {
  for (const line of header.split(/\r?\n/).slice(0, MAX_HEADER_LINES)) {
    const match = line.match(/^\s*(?:#|\/\/)\s*@(?:usage-bridge-)?refresh\s*:\s*(.*)$/i);
    if (!match) continue;
    const value = match[1].trim().toLowerCase();
    if (value === "local" || value === "api" || value === "limited") return value;
    // A misspelled manual policy must never enable automatic paid requests.
    return "manual";
  }
  return "api";
}

export function scriptRefreshPolicy(filePath: string): RefreshPolicy {
  return parseRefreshPolicy(readHeaderTextSync(filePath));
}

export interface ScriptSourceSpec {
  policy: RefreshPolicy;
  /** Paseo UsageSourceRegistration.id */
  sourceId: string;
  /** Script filename inside scriptsDir */
  scriptName: string;
  /** Optional account.source filter when one script declares multiple @source directives */
  matchSource: string | null;
  /** Bold card title displayed by Paseo Usage */
  label: string;
  /** Relative SVG path inside plugin directory */
  icon: string;
}

export function shouldSkipScriptFilename(name: string): boolean {
  if (!name || name.startsWith(".")) return true;
  const lower = name.toLowerCase();
  if (lower.startsWith("readme")) return true;
  return IGNORED_SUFFIXES.some((suffix) => lower.endsWith(suffix));
}

export function slugifyId(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "script"
  );
}

export function humanizeScriptName(scriptName: string): string {
  const stem = scriptStem(scriptName)
    .replace(/^\d+[-_.\s]+/, "")
    .trim();
  const words = stem.split(/[-_.\s]+/).filter(Boolean);
  if (words.length === 0) return scriptStem(scriptName);
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

/**
 * Validates that an SVG meets Paseo's strict Usage Source icon rules:
 * single <svg> document <= 64 KiB, no <script>/<style>/<foreignObject>,
 * no event-handler attributes, no javascript: URLs, and only local # hrefs.
 */
export function validateSafeSvg(svgText: string): { ok: true } | { ok: false; reason: string } {
  const byteLen = Buffer.byteLength(svgText, "utf8");
  if (byteLen === 0) {
    return { ok: false, reason: "SVG file is empty" };
  }
  if (byteLen > MAX_SVG_BYTES) {
    return { ok: false, reason: `SVG exceeds 64 KiB (${byteLen} bytes)` };
  }

  const stripped = svgText.replace(/<!--[\s\S]*?-->/g, "").trim();
  const svgOpenMatches = stripped.match(/<svg[\s>]/gi) ?? [];
  if (svgOpenMatches.length !== 1 || !/<\/svg>\s*$/i.test(stripped)) {
    return { ok: false, reason: "Must contain exactly one <svg> root element" };
  }
  if (/<(script|style|foreignObject)[\s>]/i.test(stripped)) {
    return { ok: false, reason: "Contains disallowed <script>, <style>, or <foreignObject>" };
  }
  if (/\son[a-z]+\s*=/i.test(stripped)) {
    return { ok: false, reason: "Contains inline event-handler attributes" };
  }
  if (/javascript\s*:/i.test(stripped)) {
    return { ok: false, reason: "Contains javascript: URL" };
  }

  const hrefRe = /\b(?:xlink:)?href\s*=\s*["']([^"']+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = hrefRe.exec(stripped)) !== null) {
    if (!match[1].trim().startsWith("#")) {
      return { ok: false, reason: `External href "${match[1]}" is not allowed` };
    }
  }

  return { ok: true };
}

export function resolvePluginRootDir(startDir?: string): string | null {
  const candidates: string[] = [];
  if (startDir) candidates.push(path.resolve(startDir));
  candidates.push(process.cwd());
  try {
    candidates.push(path.dirname(fileURLToPath(import.meta.url)));
  } catch {
    // ignore
  }

  for (const base of candidates) {
    let cur = base;
    for (let depth = 0; depth < 6; depth += 1) {
      if (existsSync(path.join(cur, "paseo-plugin.json"))) {
        return cur;
      }
      const parent = path.dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }
  return null;
}

function expandCustomIconPath(rawPath: string, scriptsDir: string): string {
  const trimmed = rawPath.trim();
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/")) return path.join(os.homedir(), trimmed.slice(2));
  if (path.isAbsolute(trimmed)) return trimmed;
  return path.resolve(scriptsDir, trimmed);
}

function stageCustomSvgIcon(
  sourceFilePath: string,
  pluginRootDir: string | null,
): string | null {
  if (!pluginRootDir) return null;

  let svgText: string;
  try {
    const info = statSync(sourceFilePath);
    if (!info.isFile() || info.size > MAX_SVG_BYTES) return null;
    svgText = readFileSync(sourceFilePath, "utf8");
  } catch {
    return null;
  }

  const check = validateSafeSvg(svgText);
  if (!check.ok) {
    console.warn(`[usage-bridge] Skipping custom SVG ${sourceFilePath}: ${check.reason}`);
    return null;
  }

  const hash = createHash("sha256").update(svgText).digest("hex").slice(0, 16);
  const relPath = `${CUSTOM_ICONS_DIR}/${hash}.svg`;
  const targetDir = path.join(pluginRootDir, CUSTOM_ICONS_DIR);
  const targetFile = path.join(pluginRootDir, relPath);

  try {
    mkdirSync(targetDir, { recursive: true });
    if (!existsSync(targetFile)) {
      writeFileSync(targetFile, svgText, "utf8");
    }
    return relPath;
  } catch (error) {
    console.warn(
      `[usage-bridge] Could not stage custom SVG into ${targetDir}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return null;
  }
}

export interface IconResolveContext {
  scriptsDir?: string;
  scriptName: string;
  pluginRootDir?: string | null;
}

export function resolveIconSpec(rawSpec: string | undefined, ctx: IconResolveContext): string {
  if (rawSpec) {
    const trimmed = rawSpec.trim();
    const presetKey = trimmed.toLowerCase();
    if (BUILTIN_ICON_PRESETS[presetKey]) {
      return BUILTIN_ICON_PRESETS[presetKey];
    }

    const looksLikeFile =
      trimmed.endsWith(".svg") ||
      trimmed.startsWith("./") ||
      trimmed.startsWith("../") ||
      trimmed.startsWith("~/") ||
      trimmed.startsWith("/");
    if (looksLikeFile && ctx.scriptsDir) {
      const absPath = expandCustomIconPath(trimmed, ctx.scriptsDir);
      const staged = stageCustomSvgIcon(absPath, ctx.pluginRootDir ?? null);
      if (staged) return staged;
    }
  }

  // Auto-discover sibling <scriptStem>.svg inside scriptsDir when no explicit @icon is given.
  if (!rawSpec && ctx.scriptsDir) {
    const siblingSvg = path.join(ctx.scriptsDir, `${scriptStem(ctx.scriptName)}.svg`);
    if (existsSync(siblingSvg)) {
      const staged = stageCustomSvgIcon(siblingSvg, ctx.pluginRootDir ?? null);
      if (staged) return staged;
    }
  }

  return BUILTIN_ICON_PRESETS.bridge;
}

/**
 * Parses optional header metadata comments from the top of an executable script:
 *   # @name: RoamAI
 *   # @icon: claude                 (or ./roamai.svg or /path/to/logo.svg)
 *   # @source: claude | My Gateway · Claude | claude
 *   # @source: chatgpt | My Gateway · ChatGPT | openai
 * Both `#` and `//` comment prefixes are accepted, as well as `@usage-bridge-*` forms.
 */
export function parseScriptSourceSpecs(
  scriptName: string,
  headerText: string,
  options?: { scriptsDir?: string; pluginRootDir?: string | null },
): ScriptSourceSpec[] {
  const lines = headerText.split(/\r?\n/).slice(0, MAX_HEADER_LINES);
  const policy = parseRefreshPolicy(headerText);
  const stemSlug = slugifyId(scriptStem(scriptName));
  const iconCtx: IconResolveContext = {
    scriptName,
    scriptsDir: options?.scriptsDir,
    pluginRootDir: options?.pluginRootDir,
  };

  let defaultName: string | null = null;
  let defaultIconSpec: string | undefined;
  const multiSources: Array<{ key: string; label: string; icon?: string }> = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const commentMatch = trimmed.match(/^(?:#|\/\/)\s*@([a-z-]+)\s*:\s*(.+)$/i);
    if (!commentMatch) continue;

    const directive = commentMatch[1].toLowerCase();
    const value = commentMatch[2].trim();
    if (!value) continue;

    if (directive === "name" || directive === "usage-bridge-name") {
      defaultName = value.slice(0, 80);
    } else if (directive === "icon" || directive === "usage-bridge-icon") {
      defaultIconSpec = value;
    } else if (directive === "source" || directive === "usage-bridge-source") {
      const parts = value.split("|").map((p) => p.trim()).filter(Boolean);
      if (parts.length >= 2) {
        const key = parts[0];
        const label = parts[1].slice(0, 80);
        const icon = parts[2];
        if (!multiSources.some((s) => s.key === key)) {
          multiSources.push({ key, label, icon });
        }
      }
    }
  }

  const resolvedDefaultIcon = resolveIconSpec(defaultIconSpec, iconCtx);

  if (multiSources.length > 0) {
    return multiSources.map((src) => ({
      policy,
      sourceId: `ub-${stemSlug}-${slugifyId(src.key)}`,
      scriptName,
      matchSource: src.key,
      label: src.label,
      icon: src.icon ? resolveIconSpec(src.icon, iconCtx) : resolvedDefaultIcon,
    }));
  }

  return [
    {
      policy,
      sourceId: `ub-${stemSlug}`,
      scriptName,
      matchSource: null,
      label: defaultName ?? humanizeScriptName(scriptName),
      icon: resolvedDefaultIcon,
    },
  ];
}

function readHeaderTextSync(filePath: string): string {
  let fd: number | null = null;
  try {
    fd = openSync(filePath, "r");
    const buf = Buffer.alloc(HEADER_READ_BYTES);
    const bytesRead = readSync(fd, buf, 0, HEADER_READ_BYTES, 0);
    const slice = buf.subarray(0, bytesRead);
    if (slice.includes(0)) return "";
    return slice.toString("utf8");
  } catch {
    return "";
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

export function discoverScriptSourcesSync(
  scriptsDir: string,
  pluginRootDir?: string | null,
): {
  specs: ScriptSourceSpec[];
  registeredScripts: Set<string>;
} {
  let entries: string[];
  try {
    entries = readdirSync(scriptsDir);
  } catch {
    return { specs: [], registeredScripts: new Set() };
  }

  entries.sort((a, b) => a.localeCompare(b));

  const resolvedPluginRoot = pluginRootDir ?? resolvePluginRootDir();
  const specs: ScriptSourceSpec[] = [];
  const registeredScripts = new Set<string>();
  const seenSourceIds = new Set<string>();

  for (const name of entries) {
    if (shouldSkipScriptFilename(name)) continue;
    const fullPath = path.join(scriptsDir, name);
    try {
      const info = statSync(fullPath);
      if (!info.isFile()) continue;
      accessSync(fullPath, fsConstants.X_OK);
    } catch {
      continue;
    }

    const headerText = readHeaderTextSync(fullPath);
    const scriptSpecs = parseScriptSourceSpecs(name, headerText, {
      scriptsDir,
      pluginRootDir: resolvedPluginRoot,
    });
    registeredScripts.add(name);

    for (const spec of scriptSpecs) {
      let id = spec.sourceId;
      let suffix = 2;
      while (seenSourceIds.has(id)) {
        id = `${spec.sourceId.slice(0, 56)}-${suffix}`;
        suffix += 1;
      }
      seenSourceIds.add(id);
      specs.push({ ...spec, sourceId: id });
    }
  }

  return { specs, registeredScripts };
}
