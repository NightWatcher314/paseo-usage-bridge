Usage Bridge connects local executable scripts to Paseo's native Usage view so you can monitor quotas, rolling windows, and balances from any custom API, relay, or multi-account pool without writing a dedicated plugin for each provider.

## How it works

Usage Bridge scans a configured directory (default `~/.config/paseo-usage-scripts`) for regular executable files and registers a dedicated Paseo usage source for each discovered script (using optional `# @name:`, `# @icon:`, or multi-title `# @source:` header comments, or a humanized filename and sibling `.svg` icon), plus a fallback source that immediately picks up newly added scripts before a reload. Hidden dotfiles, documentation files, `.svg` assets, and files ending in `.disabled` or `.env` are skipped.

When Paseo queries usage, the plugin executes each script with a bounded timeout, validates its JSON stdout, and normalizes windows, balances, and details into Paseo usage reports. A single script may return either one account object or an `accounts` array so one upstream request can populate multiple cards. A short in-memory batch cache prevents duplicate script runs during multi-account fetches, and an optional fallback retains the previous successful reading with a stale notice if a script fails transiently.

## Setup

Requires Paseo 0.16.0 or later with host Usage enabled. No separate cloud account or external package installation is required by the plugin itself; each user script uses whatever runtimes and credentials it needs on the daemon host.

Create the scripts folder (default `~/.config/paseo-usage-scripts`), place one or more executable scripts inside (`chmod +x`), and open Settings > Plugins > Usage Bridge (or run "Usage Bridge settings" from the Command Center) to adjust the directory path, timeout, cache TTL, or test script output immediately. Ready-to-use templates for shell, Python, and RoamAI are included in the repository's `examples/` directory.

## Settings and capabilities

- Configure the scripts directory path (supports `~` expansion), per-script execution timeout (2 to 19 seconds), and batch cache TTL (0 to 300 seconds) from Settings > Plugins > Usage Bridge.
- Enable or disable the source, control fallback to cached readings on transient failures, and choose whether failing scripts appear as error cards.
- Run on-demand script diagnostics directly inside the settings screen to inspect discovered scripts, execution latency, parsed account summaries, and stderr messages.
- Automatically sanitize account keys to Paseo's identifier rules, compute complementary used/remaining percentages, and surface accounts with a matching `provider` field in per-agent usage popovers.

## Data access and limits

Usage Bridge runs on the daemon host with the daemon user's permissions and executes files located in the configured scripts directory. Keep the scripts directory writable only by trusted users, and store API tokens in environment variables or `0600` dotfiles read by your scripts rather than in account keys. The plugin itself makes no network requests, installs no external software, and persists only its host-scoped settings through Paseo's plugin settings API.

Limitations: Usage Bridge provides read-only quota display and diagnostics; it does not throttle, block, or reroute agent requests. Paseo enforces a 20-second deadline per usage fetch and caches host-wide usage reports for 5 minutes unless refreshed explicitly.
