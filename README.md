<p align="center">
  <img src="assets/icon.png" alt="Usage Bridge icon" width="96" height="96" />
</p>

<h1 align="center">Usage Bridge for Paseo</h1>

<p align="center">
  <strong>Drop any executable script into a folder — monitor any AI relay, multi-account pool, or custom API right inside Paseo Usage.</strong>
</p>

<p align="center">
  English · <a href="README.zh-CN.md">简体中文</a>
</p>

---

## Why Usage Bridge?

Paseo's built-in Usage modal gives you progress bars, reset countdowns, burn-rate estimates, credit balances, sidebar pins, and `paseo usage ls --json` — but writing and publishing a dedicated Paseo plugin for every private relay, team gateway, or niche provider is unnecessary overhead.

**Usage Bridge** connects any local executable script (`bash`, `python`, `node`, Go/Rust binaries — anything with `chmod +x`) directly to Paseo's native Usage system. Print a small JSON object to `stdout`, and Paseo renders it like a first-party usage source.

### Highlights

- **Custom card titles & icons** — Give each script its own bold card title and vector icon via `# @name:` / `# @icon:` / `# @source:` comments, pick from 10 built-in icon presets, or drop your own `.svg` file.
- **Zero-boilerplate drop-in workflow** — Place an executable script in `~/.config/paseo-usage-scripts/` and it appears immediately via the fallback source; run `paseo plugin reload usage-bridge` to promote new scripts to their own top-level card titles.
- **Single-account & multi-account pools** — One script can emit a single account or an `accounts[]` array, so one API request can populate multiple cards.
- **Zero duplicate API calls** — A per-script batch cache shares `discover()` output across Paseo's per-account `fetch()` calls and multi-source cards.
- **Resilient to transient upstream errors** — Optionally keeps the last successful snapshot with a stale warning badge when an upstream endpoint hiccups.
- **Built-in Settings & live tester** — Configure the scripts directory, timeout, and cache TTL, and test automatic sources inside **Settings → Plugins → Usage Bridge**.
- **Privacy-first** — Scripts read their own secrets from env vars or `0600` dotfiles (dotfiles are ignored by the scanner). Account keys are automatically sanitized and never leak emails or credentials.

---

## Installation

### From Paseo Plugin Registry

```bash
paseo plugin add nightwatcher314/usage-bridge
```

### Directly from GitHub

```bash
paseo plugin add git:NightWatcher314/paseo-usage-bridge
```

### From Paseo App UI

Open **Settings → Plugins → Plugin source**, paste `nightwatcher314/usage-bridge` (or `https://github.com/NightWatcher314/paseo-usage-bridge`), and click **Install plugin**.

> **Prerequisite:** Requires Paseo **0.19.0+** with **Usage enabled** on the target host (**Settings → your host → Usage**).

---

## Quickstart (2 Minutes)

### 1. Create the scripts folder and add a script

```bash
mkdir -p ~/.config/paseo-usage-scripts
cat > ~/.config/paseo-usage-scripts/my-relay.sh <<'EOF'
#!/usr/bin/env bash
# @name: My Relay
# @icon: cloud
set -euo pipefail

cat <<'JSON'
{
  "key": "my-relay-main",
  "label": "Main Account",
  "planLabel": "Pro",
  "windows": [
    {
      "id": "five-hour",
      "label": "5-hour",
      "shortLabel": "5h",
      "usedPct": 24,
      "durationSeconds": 18000,
      "summary": true
    },
    {
      "id": "seven-day",
      "label": "7-day",
      "shortLabel": "7d",
      "usedPct": 41,
      "durationSeconds": 604800,
      "summary": true
    }
  ],
  "balances": [
    {
      "id": "credits",
      "label": "Balance",
      "remaining": 48.5,
      "unit": "usd"
    }
  ],
  "details": [
    { "id": "status", "label": "Status", "value": "online", "tone": "ok" }
  ]
}
JSON
EOF
chmod +x ~/.config/paseo-usage-scripts/my-relay.sh
```

### 2. Reload to register its custom title & icon

```bash
paseo plugin reload usage-bridge
```

*(Note: even without reloading, the script works immediately under the fallback `Usage Bridge` card title. Reloading promotes it to `My Relay` with the `cloud` icon.)*

### 3. Verify

Open the **Usage** modal in Paseo (or **Settings → Plugins → Usage Bridge → Test scripts**), or check via CLI:

```bash
paseo usage ls --refresh
```

---

## Custom Card Titles & Icons

Paseo renders each registered Usage Source's `label` and `icon` at the top of every card, `planLabel` in the header pill, and `account.label` in the card footer.

Usage Bridge reads optional comment directives (`#` or `//`) from the first 40 lines of each script:

### Single-title script

```python
#!/usr/bin/env python3
# @name: RoamAI
# @icon: claude
```

If `@name:` is omitted, Usage Bridge automatically humanizes the filename (for example, `01-my-relay.sh` → `My Relay`).

### Multi-title script (one script → multiple card headers)

If a single API endpoint returns quotas for multiple distinct providers and you want separate top-level titles and icons:

```python
#!/usr/bin/env python3
# @source: claude | My Gateway · Claude | claude
# @source: chatgpt | My Gateway · ChatGPT | openai
```

Then tag each object in `accounts[]` with `"source": "claude"` or `"source": "chatgpt"`. Usage Bridge still executes the script only **once** per refresh thanks to the shared batch cache.

### Icon options

You can pass either a **built-in preset** or a **local `.svg` file** to `@icon:` (or as the 3rd field of `@source:`):

| Preset | Aliases | Visual |
| --- | --- | --- |
| `bridge` *(default)* | — | Emerald-to-cyan gauge arch + `>_` |
| `claude` | `anthropic` | Standard Claude starburst mark (terracotta) |
| `openai` | `chatgpt`, `codex` | Standard OpenAI blossom mark (emerald) |
| `gemini` | `google` | Standard Gemini 4-color star |
| `deepseek` | — | Standard DeepSeek whale mark (blue) |
| `server` | `pool` | Lucide server icon (cyan) |
| `cloud` | `relay` | Lucide cloud icon (sky blue) |
| `coins` | `balance` | Lucide coins icon (amber) |
| `bolt` | `zap` | Lucide lightning bolt icon (orange) |
| `terminal` | `script` | Lucide terminal prompt icon (emerald) |

**Custom local `.svg` files:**
- Explicit path: `# @icon: ./logo.svg` (relative to the scripts directory), `# @icon: ~/icons/logo.svg`, or an absolute path.
- Auto-discovery: omit `@icon:` and place a sibling `<script-stem>.svg` right next to your script (e.g. `my-relay.svg` next to `my-relay.sh`).
- Validation: custom SVGs must follow Paseo's icon safety rules — a single `<svg>` document ≤ 64 KiB with no `<script>`, `<style>`, `<foreignObject>`, inline `on*=` attributes, `javascript:` URLs, or external `href` references. Valid SVGs are staged automatically into `.custom-icons/` inside the plugin directory; invalid SVGs fall back cleanly to the default icon.

### Refresh policy

Put one directive in the first 40 lines (within 4096 bytes), then run `paseo plugin reload usage-bridge`. All cards from the same executable share its policy. Paseo 0.21+ applies these native cache lifetimes when usage is requested. Actual refresh times depend on the host scheduler.

| Script header | Intended use | Cache lifetime |
| --- | --- | --- |
| `# @refresh: local` | Local token counts | 1 minute |
| `# @refresh: api` or omitted | Standard quota API | 5 minutes |
| `# @refresh: limited` | Rate-limited API | 15 minutes |
| `# @refresh: manual` | Paid requests | Explicit Usage refresh only |

Use `//` for JavaScript. Unknown values select manual mode. The short batch cache still shares one script run across cards. On Paseo 0.19–0.20 the host controls its automatic cache lifetime.

Manual sources appear in host Usage using the script filename for identity. Discovery and **Test scripts** skip execution. Return one account per card. For multiple accounts use a separate `@source` per account in the startup directory and reload. A global Usage refresh can also run these scripts.

> After adding or editing `@name`, `@icon`, or `@source` directives, run `paseo plugin reload usage-bridge` to apply the updated header metadata.

---

## Complete Script Protocol Reference

### Discovery & execution rules

- **Directory:** Configured in **Settings → Plugins → Usage Bridge** (default `~/.config/paseo-usage-scripts`, supports `~` expansion).
- **Eligibility:** Non-recursive scan of regular files (or symlinks to regular files) with execute permission (`chmod +x`).
- **Automatically skipped:** Hidden dotfiles (`.roamai.env`, `.DS_Store`), `README*`, and files ending in `.disabled`, `.bak`, `.tmp`, `.md`, `.txt`, `.json`, `.yaml`, `.yml`, `.env`, `.svg`, or `~`.
- **Execution:** Invoked directly via `execFile` (no shell interpolation), up to 6 scripts concurrently, subject to the configured timeout (2–19s, default 15s; safely below Paseo's 20s fetch limit).
- **Environment variables injected:**
  - `PASEO_USAGE_BRIDGE=1`
  - `PASEO_USAGE_SCOPE=global` (or `session`)
  - `PASEO_USAGE_SCRIPTS_DIR=<resolved absolute path>`

### Output JSON shapes

Write UTF-8 JSON to `stdout` and exit `0`.

1. **Multi-account envelope:** `{ "accounts": [ { ...Account }, { ...Account } ] }`
2. **Single-account shorthand:** `{ ...Account }`

### Account fields

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `key` | `string` | No | Stable account ID. Defaults to script filename stem. Automatically sanitized/hashed to Paseo's `[A-Za-z0-9._-]{1,128}` constraint; emails are never kept verbatim. |
| `label` | `string` | No | Account label shown in the card footer (e.g. `aws-max1`, `Claude Pool`). |
| `source` | `string` | No | Matches the key of a `# @source: <key> \| <Title>` directive for multi-title scripts. |
| `provider` | `string` | No | Optional Paseo provider ID (e.g. `claude`, `codex`, `pi`). Matching accounts also appear in that provider's per-agent usage popover. |
| `harness` | `string` | No | Optional owning service/harness name (e.g. `RoamAI`, `NewAPI`). |
| `planLabel` | `string` | No | Short badge shown next to the card title (e.g. `Max`, `Pro`, `3/3 online`). |
| `status` | `string` | No | `"available"` (default), `"unavailable"` (requires `problem`), or `"error"` (with `error`). |
| `observedAt` | `string` | No | ISO-8601 timestamp when the reading was originally sampled. |
| `windows` | `Window[]` | No | Quota progress bars (see below). |
| `balances` | `Balance[]` | No | Credit / currency / request / token balances (see below). |
| `details` | `Detail[]` | No | Key-value detail rows (see below). Keep labels concise for narrow mobile screens. |
| `problem` | `Problem` | Only if `unavailable` | `{ kind: "expired", expiresAt, refreshedBy? }`, `{ kind: "rejected", status, refreshedBy? }`, or `{ kind: "no_quota", detail }`. |
| `error` | `string` | Only if `error` | Human-readable error message. |

### Window fields (`windows[]`)

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `id` | `string` | Yes | Stable window ID (e.g. `five-hour`, `seven-day`, `fable-7d`). |
| `label` | `string` | Yes | Display name shown above the progress bar (e.g. `5-hour`, `7-day`). |
| `shortLabel` | `string` | No | Compact label for sidebar pins (e.g. `5h`, `7d`, `Fable`). |
| `usedPct` | `number \| null` | No* | Percentage consumed (`0`–`100`). If `remainingPct` is omitted, Usage Bridge computes `100 - usedPct`. |
| `remainingPct` | `number \| null` | No* | Percentage remaining (`0`–`100`). If `usedPct` is omitted, Usage Bridge computes `100 - remainingPct`. |
| `durationSeconds` | `number` | No | Full window length in seconds (e.g. `18000` for 5h, `604800` for 7d). Enables Paseo's burn-rate / exhaustion forecast. |
| `resetsAt` | `string \| null` | No | ISO-8601 UTC reset timestamp (e.g. `"2026-11-27T14:30:00Z"`). |
| `summary` | `boolean` | No | Set `true` to pin this window by default until the user customizes pins. |
| `tone` | `string` | No | `"default"`, `"ok"`, `"warning"`, or `"danger"`. Derived automatically from `usedPct` when omitted. |

### Balance fields (`balances[]`)

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `id` | `string` | Yes | Stable balance ID. |
| `label` | `string` | Yes | Display label (e.g. `Workspace balance`). |
| `shortLabel` | `string` | No | Compact balance label for narrow summaries. |
| `unit` | `string` | Yes | `"usd"`, `"credits"`, `"requests"`, or `"tokens"`. |
| `remaining` | `number \| null` | No | Remaining balance. |
| `used` | `number \| null` | No | Amount spent. |
| `limit` | `number \| null` | No | Total budget/limit. |
| `resetsAt` | `string \| null` | No | Optional ISO-8601 reset timestamp. |
| `tone` | `string` | No | Derived automatically when omitted. |

### Detail fields (`details[]`)

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `id` | `string` | Yes | Stable row ID. |
| `label` | `string` | Yes | Left column label (keep short, e.g. `Status`, `Servers`, `Latency`, `Spend`). |
| `value` | `string` | Yes | Right column value. |
| `tone` | `string` | No | `"default"`, `"ok"`, `"warning"`, or `"danger"`. |

---

## Storing Credentials Safely

Never hardcode API keys in shared scripts or put tokens/emails inside `account.key`. Recommended patterns:

1. **Dotfile inside the scripts directory (`chmod 600`)** — Usage Bridge skips all filenames starting with `.`, so you can store secrets right beside your script:
   ```bash
   umask 077
   cat > ~/.config/paseo-usage-scripts/.my-relay.env <<'EOF'
   MY_RELAY_API_KEY=sk-...
   EOF
   chmod 600 ~/.config/paseo-usage-scripts/.my-relay.env
   ```
2. **Explicit provider-specific environment variables** — Prefer dedicated names like `ROAMAI_API_KEY` over generic variables like `ANTHROPIC_AUTH_TOKEN`, which may already be set by the daemon or agent environment.

---

## Reading NewAPI Subscription Plans

NewAPI deployments (and most `one-api` forks) report the plans an API key belongs to at `GET /api/usage/token/`. That is the reliable source for subscription quota: the OpenAI-style `/v1/dashboard/billing/subscription` and `/v1/dashboard/billing/usage` endpoints usually answer with a placeholder hard limit (`100000000`) and zero usage, so a card built only from them stays empty.

The response has one `subscriptions[]` entry per active plan, each with `quotas[]` per `reset_period` (`daily` / `weekly` / `monthly`) and `*_display` strings already formatted in the deployment's own currency:

```json
{"code": true, "data": {
  "quota_display": {"quota_per_unit": 500000, "symbol": "¥", "type": "CNY"},
  "unlimited_quota": true,
  "subscriptions": [{"plan_title": "Basic", "quotas": [
    {"reset_period": "weekly", "total": 50000000, "used": 6250000, "remaining": 43750000,
     "next_reset_time": 1797177600, "total_display": "¥100.00", "used_display": "¥12.50", "remaining_display": "¥87.50"}
  ]}]}}
```

[`examples/newapi-subscription.py`](examples/newapi-subscription.py) turns every `quotas[]` entry into a progress window (percentages from `used` / `total`, reset countdown from `next_reset_time`, monthly pool pinned as the summary window), adds the plan expiry, and — when `unlimited_quota` is true — the lifetime wallet total. Point it at your instance with `NEWAPI_BASE_URL` + `NEWAPI_API_KEY` in a `0600` `.newapi.env` beside the script; no endpoint, currency, or plan name is hardcoded.

---

## Included Examples

All templates in [`examples/`](examples/) are runnable out of the box:

- [`examples/minimal-shell.sh`](examples/minimal-shell.sh) — Minimal 15-line Bash template with `# @name:` header.
- [`examples/node-fetch.mjs`](examples/node-fetch.mjs) — Zero-dependency Node.js `fetch()` template.
- [`examples/multi-account-python.py`](examples/multi-account-python.py) — Python multi-account pool returning multiple cards from one request.
- [`examples/multi-source-python.py`](examples/multi-source-python.py) — Single Python script powering two distinct card titles (`# @source:`) and icons (`claude` + `openai`).
- [`examples/roamai-accounts.py`](examples/roamai-accounts.py) — Production RoamAI monitor reporting per-server 5h, 7d, model-specific 7d (e.g. Fable), and workspace USD balance.
- [`examples/newapi-subscription.py`](examples/newapi-subscription.py) — NewAPI subscription plans: one card per plan with weekly/monthly credit windows, exact amounts left, plan expiry, and wallet total. Reads `GET /api/usage/token/` with a plain API key.

---

## Settings & Live Diagnostics

Open **Settings → Plugins → Usage Bridge** (or press `Cmd+K` / `Ctrl+K` and search `Usage Bridge settings`) to:

- Toggle Usage Bridge on/off
- Change the scripts directory, execution timeout (2–19s), and batch cache TTL (0–300s)
- Toggle fallback to last good snapshot on transient errors
- Toggle error cards for failing scripts
- Click **Test scripts** to inspect each automatic script, its latency, parsed account summaries, and stderr messages

---

## Troubleshooting

- **"Usage is off on this host"**: Enable Usage on your daemon host in **Settings → your host → Usage**.
- **Script is not showing up**: Verify it has execute permission (`chmod +x`), has a valid shebang (`#!/usr/bin/env bash` or `#!/usr/bin/env python3`), and does not start with `.` or end with an ignored extension (`.md`, `.json`, `.env`, `.svg`, `.disabled`). Run **Test scripts** in plugin settings to see exact diagnostics.
- **Card title still shows "Usage Bridge"**: Scripts dropped after plugin startup work immediately via the fallback source. Run `paseo plugin reload usage-bridge` once to register their custom `@name` / `@icon` / `@source` headers.
- **Script exits non-zero or times out**: Check stderr via **Settings → Plugins → Usage Bridge → Test scripts** or `paseo plugin logs usage-bridge`. Keep scripts under 15 seconds (Paseo enforces a 20-second hard fetch deadline).

---

## More Paseo plugins

Companion plugins from the same author that pair well with Usage Bridge:

- **[Tree Sidebar](https://github.com/NightWatcher314/paseo-tree-sidebar)** — Agent tree sidebar that nests sub-agents, background tasks, and linked git worktrees under their parent session, with inline search, filtering, pins, and folding.
- **[Custom Title](https://github.com/NightWatcher314/paseo-custom-title)** — Customize global workspace title prompts across all workspaces (including non-Git directories), reusing Paseo's Metadata Generation model.
- **[Reply Quote](https://github.com/NightWatcher314/paseo-reply-quote)** — Quote any part of an agent's reply into the composer, with a selection bar on desktop/web and a quote sheet with turn outline on iOS and Android.
- **[Live Browser](https://github.com/NightWatcher314/paseo-live-browser)** — Shared live Chromium browser on the daemon host that agents drive while you watch and take over from desktop or phone.
- **[Paseo Loader](https://github.com/NightWatcher314/paseo-loader)** — Replace Paseo's working dot loader with a spinning symbol, cycling status words, and pulsing dots.

## Development

```bash
npm install
npm run typecheck
npm test
paseo plugin install /absolute/path/to/paseo-usage-bridge
```

## License

MIT
