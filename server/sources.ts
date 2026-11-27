import { accessSync, constants as fsConstants, openSync, readSync, closeSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { scriptStem } from "./normalize";

const HEADER_READ_BYTES = 4096;
const MAX_HEADER_LINES = 40;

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
  "~",
];

const BUILTIN_ICONS: Record<string, string> = {
  bridge: "assets/icon.svg",
};

export interface ScriptSourceSpec {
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

function resolveIconPreset(preset?: string): string {
  if (!preset) return BUILTIN_ICONS.bridge;
  const key = preset.trim().toLowerCase();
  return BUILTIN_ICONS[key] ?? BUILTIN_ICONS.bridge;
}

/**
 * Parses optional header metadata comments from the top of an executable script:
 *   # @name: RoamAI
 *   # @source: claude | TokenAPI · Claude
 *   # @source: chatgpt | TokenAPI · ChatGPT
 * Both `#` and `//` comment prefixes are accepted, as well as `@usage-bridge-name` / `@usage-bridge-source`.
 */
export function parseScriptSourceSpecs(scriptName: string, headerText: string): ScriptSourceSpec[] {
  const lines = headerText.split(/\r?\n/).slice(0, MAX_HEADER_LINES);
  const stemSlug = slugifyId(scriptStem(scriptName));

  let defaultName: string | null = null;
  let defaultIcon = BUILTIN_ICONS.bridge;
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
      defaultIcon = resolveIconPreset(value);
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

  if (multiSources.length > 0) {
    return multiSources.map((src) => ({
      sourceId: `ub-${stemSlug}-${slugifyId(src.key)}`,
      scriptName,
      matchSource: src.key,
      label: src.label,
      icon: resolveIconPreset(src.icon) ?? defaultIcon,
    }));
  }

  return [
    {
      sourceId: `ub-${stemSlug}`,
      scriptName,
      matchSource: null,
      label: defaultName ?? humanizeScriptName(scriptName),
      icon: defaultIcon,
    },
  ];
}

function readHeaderTextSync(filePath: string): string {
  let fd: number | null = null;
  try {
    fd = openSync(filePath, "r");
    const buf = Buffer.alloc(HEADER_READ_BYTES);
    const bytesRead = readSync(fd, buf, 0, HEADER_READ_BYTES, 0);
    // Ignore binary executables containing NUL bytes in their header.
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

export function discoverScriptSourcesSync(scriptsDir: string): {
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
    const scriptSpecs = parseScriptSourceSpecs(name, headerText);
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
