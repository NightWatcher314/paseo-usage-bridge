<p align="center">
  <img src="assets/icon.png" alt="Usage Bridge icon" width="96" height="96" />
</p>

<h1 align="center">Usage Bridge for Paseo</h1>

<p align="center">
  <strong>Drop any executable script into a folder — track any relay, multi-account pool, or custom API right inside Paseo Usage.</strong>
</p>

---

## Why Usage Bridge?

Paseo's native Usage view gives you progress bars, reset countdowns, balances, sidebar pins, and `paseo usage ls --json` — but writing a full Paseo plugin for every private relay, team proxy, or niche AI provider is overkill.

**Usage Bridge** registers a single universal `registerUsageSource` adapter that scans a local directory for executable scripts (`bash`, `python`, `node`, Go binaries — anything with `chmod +x`) and maps their JSON stdout directly into native Paseo Usage cards.

### Highlights

- **Custom card titles per script** — Each script gets its own bold card title in Paseo Usage (from `# @name: My Relay`, multi-title `# @source: key | Title`, or automatically humanized from its filename).
- **Drop-in discovery** — Newly dropped executable scripts in `~/.config/paseo-usage-scripts/` appear immediately via the fallback source, and take on their own card title after `paseo plugin reload usage-bridge`.
- **Single- and multi-account scripts** — One script can emit a single account or an `accounts[]` array (ideal for relays or account pools so one HTTP request populates multiple cards).
- **Zero duplicate fetches** — A short per-script batch cache shares `discover()` results across Paseo's per-account `fetch()` calls.
- **Transient failure resilience** — Optionally retains the last good reading with a stale warning badge when an upstream endpoint hiccups.
- **Built-in Settings & live tester** — Configure the scripts directory, timeout, cache TTL, and test every script right inside **Settings → Plugins → Usage Bridge**.
- **Privacy-first** — Scripts load their own credentials from env vars or `0600` dotfiles (dotfiles are ignored by the scanner). Account keys are automatically sanitized and never expose raw emails or secrets.

---

## Quickstart

### 1. Install the plugin

From a local checkout or Git repository:

```bash
paseo plugin add /absolute/path/to/paseo-usage-bridge
# or from GitHub
paseo plugin add git:NightWatcher314/paseo-usage-bridge
```

Make sure Usage is enabled on your Paseo host (**Settings → Host → Usage**).

### 2. Drop in an executable script

```bash
mkdir -p ~/.config/paseo-usage-scripts
cp examples/minimal-shell.sh ~/.config/paseo-usage-scripts/my-relay.sh
chmod +x ~/.config/paseo-usage-scripts/my-relay.sh
```

### 3. Verify

Open the Paseo Usage modal (or **Settings → Plugins → Usage Bridge → Test scripts**), or run:

```bash
paseo usage ls --refresh
```

---

## Script Protocol

Usage Bridge executes every regular executable file in `scriptsDir` (default: `~/.config/paseo-usage-scripts`).

### Discovery rules

- Files must be regular files (or symlinks to regular files) with execute permission (`chmod +x`).
- Hidden files (`.env`, `.roamai.env`), `README*`, and files ending in `.disabled`, `.bak`, `.tmp`, `.md`, `.txt`, `.json`, `.yaml`, `.yml`, `.env`, or `~` are automatically skipped.
- Environment variables passed to each script:
  - `PASEO_USAGE_BRIDGE=1`
  - `PASEO_USAGE_SCOPE=global` (or `session`)
  - `PASEO_USAGE_SCRIPTS_DIR=<resolved absolute path>`

### Custom card titles & icons (header directives)

Paseo renders each registered Usage Source's `label` and `icon` at the top of every card, and each account's `label` in the card footer. Usage Bridge reads optional comment directives from the first 40 lines of each script (`#` or `//`):

```bash
#!/usr/bin/env bash
# @name: My Relay
# @icon: claude
```

If a single script monitors multiple distinct providers and you want separate bold card titles and icons for each:

```python
#!/usr/bin/env python3
# @source: claude | Team Pool · Claude | claude
# @source: chatgpt | Team Pool · ChatGPT | openai
```

Then tag each entry in `accounts[]` with `"source": "claude"` or `"source": "chatgpt"`. Without directives, the filename stem is automatically humanized (e.g. `my-relay.sh` → `My Relay`).

**Icon options (`@icon` or 3rd field of `@source`)**:
- **Built-in presets**: `bridge` (default), `claude` (`anthropic`), `openai` (`chatgpt` / `codex`), `gemini` (`google`), `deepseek`, `server` (`pool`), `cloud` (`relay`), `coins` (`balance`), `bolt` (`zap`), `terminal` (`script`).
- **Custom local `.svg` file**: pass a relative path (`./logo.svg`), `~/...`, or absolute path — or simply drop a sibling `<script-name>.svg` next to your script (e.g. `my-relay.svg` next to `my-relay.sh`). Custom SVGs are validated against Paseo's SVG security rules (single `<svg>`, ≤ 64 KiB, no `<script>`/`<style>`/`<foreignObject>`/external `href`) and safely staged automatically.

After adding or changing `@name` / `@icon` / `@source` directives, run `paseo plugin reload usage-bridge` so Paseo updates the registered source metadata.

### Output JSON format

A script writes UTF-8 JSON to `stdout` and exits `0`. Two shapes are supported:

#### Option A: Multi-account envelope

```json
{
  "accounts": [
    {
      "key": "roamai-aws-max1",
      "label": "RoamAI · aws-max1",
      "harness": "RoamAI",
      "provider": "claude",
      "planLabel": "Max",
      "observedAt": "2026-11-27T09:37:04Z",
      "windows": [
        {
          "id": "five-hour",
          "label": "5-hour",
          "shortLabel": "5h",
          "usedPct": 3,
          "durationSeconds": 18000,
          "resetsAt": "2026-11-27T14:30:00Z",
          "summary": true
        },
        {
          "id": "seven-day",
          "label": "7-day",
          "shortLabel": "7d",
          "usedPct": 13,
          "durationSeconds": 604800,
          "resetsAt": "2026-12-01T04:00:00Z",
          "summary": true
        }
      ],
      "balances": [
        {
          "id": "workspace-balance",
          "label": "Workspace balance",
          "remaining": 157.42,
          "unit": "usd"
        }
      ],
      "details": [
        {
          "id": "reserve",
          "label": "API reserve cap",
          "value": "90%",
          "tone": "ok"
        }
      ]
    }
  ]
}
```

#### Option B: Single-account shorthand

Omit the `accounts` wrapper and print a single account object directly (see `examples/minimal-shell.sh`).

### Field reference

| Field | Required | Notes |
| --- | --- | --- |
| `key` | No | Stable account ID. Defaults to script filename stem. Automatically sanitized/hashed to Paseo's `[A-Za-z0-9._-]{1,128}` constraint. |
| `label` | No | Display title of the Usage card. |
| `harness` | No | Optional owning harness/service label (e.g. `RoamAI`, `NewAPI`). |
| `provider` | No | Optional Paseo provider ID (e.g. `claude`, `codex`, `pi`). Matching accounts also appear in that provider's per-agent usage popover. |
| `planLabel` | No | Plan or tier badge (e.g. `Max`, `Pro`, `VIP`). |
| `status` | No | `"available"` (default), `"unavailable"` (with `problem`), or `"error"` (with `error`). |
| `observedAt` | No | ISO-8601 timestamp when the reading was sampled. |
| `windows` | No | Array of rolling/fixed quota windows. Supply either `usedPct` or `remainingPct`; the plugin computes the complement and default `tone` automatically. Set `summary: true` to pin by default. |
| `balances` | No | Array of credit/monetary/request/token balances (`unit`: `"usd"`, `"credits"`, `"requests"`, or `"tokens"`). |
| `details` | No | Key-value metadata rows (`{ id, label, value, tone? }`). |

### Included examples

- `examples/minimal-shell.sh` — Minimal 15-line Bash template.
- `examples/multi-account-python.py` — Multi-account Python template.
- `examples/roamai-accounts.py` — Production RoamAI monitor reporting per-server 5h, 7d, model-specific 7d (e.g. Fable), and workspace USD balance.

---

## Development

```bash
npm install
npm run typecheck
npm test
```

## License

MIT
