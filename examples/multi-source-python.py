#!/usr/bin/env python3
# @source: claude | My Gateway · Claude | claude
# @source: chatgpt | My Gateway · ChatGPT | openai
"""Multi-source Usage Bridge example.

Demonstrates one script driving two separate top-level cards in Paseo Usage,
each with its own bold card title and icon, while still executing only once
per refresh thanks to Usage Bridge's batch cache.
"""

import json
from datetime import datetime, timedelta, timezone


def main() -> None:
    now = datetime.now(timezone.utc)
    reset_5h = (now + timedelta(hours=2)).isoformat().replace("+00:00", "Z")
    reset_7d = (now + timedelta(days=3)).isoformat().replace("+00:00", "Z")

    payload = {
        "accounts": [
            {
                "key": "gateway-claude",
                "source": "claude",
                "label": "Claude Pool",
                "provider": "claude",
                "planLabel": "4/4 online",
                "windows": [
                    {
                        "id": "five-hour",
                        "label": "5-hour",
                        "shortLabel": "5h",
                        "usedPct": 22,
                        "durationSeconds": 18000,
                        "resetsAt": reset_5h,
                        "summary": True,
                    },
                    {
                        "id": "seven-day",
                        "label": "7-day",
                        "shortLabel": "7d",
                        "usedPct": 45,
                        "durationSeconds": 604800,
                        "resetsAt": reset_7d,
                        "summary": True,
                    },
                ],
                "details": [
                    {"id": "servers", "label": "Servers", "value": "4 / 4 online", "tone": "ok"},
                ],
            },
            {
                "key": "gateway-chatgpt",
                "source": "chatgpt",
                "label": "ChatGPT Pool",
                "provider": "codex",
                "planLabel": "2/2 online",
                "windows": [
                    {
                        "id": "seven-day",
                        "label": "7-day",
                        "shortLabel": "7d",
                        "usedPct": 38,
                        "durationSeconds": 604800,
                        "resetsAt": reset_7d,
                        "summary": True,
                    },
                ],
                "details": [
                    {"id": "servers", "label": "Servers", "value": "2 / 2 online", "tone": "ok"},
                ],
            },
        ]
    }
    print(json.dumps(payload, ensure_ascii=False))


if __name__ == "__main__":
    main()
