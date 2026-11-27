#!/usr/bin/env bash
# @name: Example Relay
# Minimal Usage Bridge script example.
# Drop this into ~/.config/paseo-usage-scripts/ and run: chmod +x minimal-shell.sh
set -euo pipefail

# Replace these sample numbers with a real curl/jq call to your API or relay.
cat <<'JSON'
{
  "key": "example-relay",
  "label": "Example Relay",
  "planLabel": "Pro",
  "windows": [
    {
      "id": "5h",
      "label": "5-hour",
      "shortLabel": "5h",
      "usedPct": 24,
      "durationSeconds": 18000,
      "summary": true
    },
    {
      "id": "7d",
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
    {
      "id": "tier",
      "label": "Endpoint",
      "value": "api.example.com"
    }
  ]
}
JSON
