#!/usr/bin/env python3
# @name: Team Pool
"""Multi-account Usage Bridge example script.

Prints an envelope with an `accounts` array so a single HTTP call can populate
multiple account cards in Paseo Usage without redundant API requests.
"""

import json
from datetime import datetime, timedelta, timezone


def main() -> None:
    now = datetime.now(timezone.utc)
    reset_5h = (now + timedelta(hours=3)).isoformat().replace("+00:00", "Z")
    reset_7d = (now + timedelta(days=4)).isoformat().replace("+00:00", "Z")

    payload = {
        "accounts": [
            {
                "key": "team-pool-primary",
                "label": "Team Pool · Primary",
                "harness": "Custom Relay",
                "provider": "claude",
                "planLabel": "Max",
                "windows": [
                    {
                        "id": "5h",
                        "label": "5-hour",
                        "shortLabel": "5h",
                        "usedPct": 18,
                        "durationSeconds": 18000,
                        "resetsAt": reset_5h,
                        "summary": True,
                    },
                    {
                        "id": "7d",
                        "label": "7-day",
                        "shortLabel": "7d",
                        "usedPct": 34,
                        "durationSeconds": 604800,
                        "resetsAt": reset_7d,
                        "summary": True,
                    },
                ],
                "details": [
                    {"id": "status", "label": "Status", "value": "Online"},
                ],
            },
            {
                "key": "team-pool-backup",
                "label": "Team Pool · Backup",
                "harness": "Custom Relay",
                "provider": "claude",
                "planLabel": "Max",
                "windows": [
                    {
                        "id": "5h",
                        "label": "5-hour",
                        "shortLabel": "5h",
                        "usedPct": 4,
                        "durationSeconds": 18000,
                        "resetsAt": reset_5h,
                        "summary": True,
                    },
                    {
                        "id": "7d",
                        "label": "7-day",
                        "shortLabel": "7d",
                        "usedPct": 12,
                        "durationSeconds": 604800,
                        "resetsAt": reset_7d,
                        "summary": True,
                    },
                ],
            },
        ]
    }
    print(json.dumps(payload, ensure_ascii=False))


if __name__ == "__main__":
    main()
