# Changelog

## [Unreleased]

## [0.2.0] - 2026-12-14

Requires Paseo 0.19.0 or later for manual refresh. Native per-source cache lifetimes
require Paseo 0.21 or later.

### Added

- Choose a refresh policy in the script header. Use `# @refresh: local` for one minute,
  `api` for five minutes (the default), or `limited` for fifteen minutes.
- Use `# @refresh: manual` for paid queries. Account discovery and Settings tests skip these
  scripts. An explicit Usage refresh, including a global refresh, can run them.
- See the policy for each script in Settings. Balances now accept `shortLabel` for narrow screens.
- A NewAPI example reads subscription quotas and reset times from the token usage endpoint.

### Changed

- All cards from the same script share one policy. Repeated account discovery reuses recent
  successful readings. Reload the plugin after changing a header.
- Manual cards use filenames for discovery and expect one account per card. For multiple
  accounts, declare a separate `@source` for each in the startup directory.

[Unreleased]: https://github.com/NightWatcher314/paseo-usage-bridge/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/NightWatcher314/paseo-usage-bridge/releases/tag/v0.2.0
