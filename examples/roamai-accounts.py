#!/usr/bin/env python3
# @name: RoamAI
# @icon: claude
"""RoamAI Usage Bridge script.

Queries RoamAI's management endpoints:
  - GET https://roamai.cloud/api/v1/accounts  (per-server 5h, 7d, model-specific 7d e.g. Fable)
  - GET https://roamai.cloud/api/v1/usage     (workspace balance & plan expiry)

Credentials lookup order (never hardcoded in the script):
  1. ROAMAI_API_KEY environment variable
  2. ANTHROPIC_AUTH_TOKEN environment variable
  3. ~/.config/paseo-usage-scripts/.roamai.env  (KEY=VALUE, chmod 600)
     (Dotfiles are ignored by Usage Bridge's script scanner.)
"""

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

API_BASE = os.environ.get("ROAMAI_API_BASE", "https://roamai.cloud").rstrip("/")
HTTP_TIMEOUT = float(os.environ.get("ROAMAI_HTTP_TIMEOUT", "10"))


def load_env_file(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not path.is_file():
        return values
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k = k.strip()
        if k.startswith("export "):
            k = k[len("export "):].strip()
        v = v.strip().strip("'\"")
        values[k] = v
    return values


def resolve_token() -> str:
    explicit = os.environ.get("ROAMAI_API_KEY", "").strip()
    if explicit:
        return explicit

    scripts_dir = Path(
        os.environ.get(
            "PASEO_USAGE_SCRIPTS_DIR",
            str(Path.home() / ".config" / "paseo-usage-scripts"),
        )
    )
    for candidate in (
        scripts_dir / ".roamai.env",
        Path.home() / ".config" / "roamai" / "credentials.env",
    ):
        env_map = load_env_file(candidate)
        for var in ("ROAMAI_API_KEY", "ANTHROPIC_AUTH_TOKEN"):
            if env_map.get(var):
                return env_map[var]

    ambient = os.environ.get("ANTHROPIC_AUTH_TOKEN", "").strip()
    if ambient.startswith("rak1_"):
        return ambient
    return ""


def fetch_json(url: str, token: str) -> dict[str, Any]:
    req = urllib.request.Request(
        url,
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/json",
            "User-Agent": "paseo-usage-bridge/0.1",
        },
    )
    with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT) as resp:
        return json.loads(resp.read().decode("utf-8"))


def slugify(text: str) -> str:
    out = []
    for ch in text.lower():
        if ch.isalnum() or ch in "._-":
            out.append(ch)
        else:
            out.append("-")
    return "".join(out).strip("-") or "server"


def build_server_account(acct: dict[str, Any]) -> dict[str, Any]:
    server_name = str(acct.get("server") or "unknown")
    plan = str(acct.get("plan") or "Claude")
    status_str = str(acct.get("status") or "unknown")
    online = bool(acct.get("online"))
    api_enabled = bool(acct.get("api_enabled", True))
    quota = acct.get("quota") or {}
    paused_until = quota.get("api_paused_until")

    plan_parts = [plan]
    if not online:
        plan_parts.append("Offline")
    elif not api_enabled:
        plan_parts.append("API Off")
    elif paused_until:
        plan_parts.append("Paused")
    elif status_str != "ok":
        plan_parts.append(status_str)

    windows: list[dict[str, Any]] = []

    five_h = quota.get("five_hour")
    if isinstance(five_h, dict) and five_h.get("used_percent") is not None:
        windows.append(
            {
                "id": "five-hour",
                "label": "5-hour",
                "shortLabel": "5h",
                "usedPct": float(five_h["used_percent"]),
                "durationSeconds": 18000,
                "resetsAt": five_h.get("resets_at"),
                "summary": True,
            }
        )

    seven_d = quota.get("seven_day")
    if isinstance(seven_d, dict) and seven_d.get("used_percent") is not None:
        windows.append(
            {
                "id": "seven-day",
                "label": "7-day",
                "shortLabel": "7d",
                "usedPct": float(seven_d["used_percent"]),
                "durationSeconds": 604800,
                "resetsAt": seven_d.get("resets_at"),
                "summary": True,
            }
        )

    for model_win in quota.get("models") or []:
        if not isinstance(model_win, dict) or model_win.get("used_percent") is None:
            continue
        model_name = str(model_win.get("model") or "Model")
        windows.append(
            {
                "id": f"model-{slugify(model_name)}-7d",
                "label": f"{model_name} 7d",
                "shortLabel": model_name,
                "usedPct": float(model_win["used_percent"]),
                "durationSeconds": 604800,
                "resetsAt": model_win.get("resets_at"),
                "summary": True,
            }
        )

    details: list[dict[str, Any]] = [
        {
            "id": "health",
            "label": "Status",
            "value": f"{'online' if online else 'offline'} · {status_str}",
            "tone": "ok" if (online and status_str == "ok" and api_enabled and not paused_until) else "warning",
        }
    ]

    reserve = quota.get("api_reserve_percent")
    if isinstance(reserve, dict):
        r5 = reserve.get("five_hour")
        r7 = reserve.get("seven_day")
        if r5 is not None or r7 is not None:
            reserve_str = f"{r5}%" if r5 == r7 else f"5h {r5}% / 7d {r7}%"
            details.append(
                {
                    "id": "reserve",
                    "label": "Reserve",
                    "value": reserve_str,
                }
            )

    if paused_until:
        details.append(
            {
                "id": "paused",
                "label": "Paused",
                "value": str(paused_until),
                "tone": "danger",
            }
        )

    usage = acct.get("usage") or {}
    totals_5h = (usage.get("five_hour") or {}).get("totals") or {}
    totals_7d = (usage.get("seven_day") or {}).get("totals") or {}
    if totals_5h.get("cost_usd") is not None or totals_7d.get("cost_usd") is not None:
        c5 = float(totals_5h.get("cost_usd") or 0.0)
        c7 = float(totals_7d.get("cost_usd") or 0.0)
        details.append(
            {
                "id": "window-spend",
                "label": "Spend",
                "value": f"5h ${c5:.2f} / 7d ${c7:.1f}",
            }
        )

    if quota.get("stale"):
        details.append(
            {
                "id": "stale",
                "label": "Freshness",
                "value": "Stale (>75m)",
                "tone": "warning",
            }
        )

    entry: dict[str, Any] = {
        "key": f"roamai-{slugify(server_name)}",
        "label": server_name,
        "harness": "RoamAI",
        "provider": "claude",
        "planLabel": " · ".join(plan_parts),
        "windows": windows,
        "details": details,
    }
    if quota.get("sampled_at"):
        entry["observedAt"] = quota["sampled_at"]
    return entry


def build_workspace_card(usage_data: dict[str, Any], server_count: int, online_count: int) -> dict[str, Any] | None:
    ws = usage_data.get("workspace")
    if not isinstance(ws, dict):
        return None

    bal = ws.get("balance") or {}
    service = ws.get("service") or {}
    plan = str(ws.get("plan") or "workspace")

    balances: list[dict[str, Any]] = []
    if bal.get("usd") is not None:
        balances.append(
            {
                "id": "workspace-balance",
                "label": "Workspace balance",
                "remaining": round(float(bal["usd"]), 2),
                "unit": "usd",
            }
        )

    details: list[dict[str, Any]] = [
        {
            "id": "servers",
            "label": "Servers",
            "value": f"{online_count} / {server_count} online",
            "tone": "ok" if online_count == server_count and server_count > 0 else "warning",
        }
    ]
    if service.get("until"):
        details.append(
            {
                "id": "service-until",
                "label": "Valid until",
                "value": str(service["until"])[:10],
            }
        )
    if bal.get("refused"):
        details.append(
            {
                "id": "refused",
                "label": "Billing",
                "value": "Refused (low balance)",
                "tone": "danger",
            }
        )

    return {
        "key": "roamai-workspace",
        "label": "Workspace",
        "harness": "RoamAI",
        "planLabel": plan,
        "windows": [],
        "balances": balances,
        "details": details,
    }


def main() -> None:
    token = resolve_token()
    if not token:
        print(
            "Missing RoamAI token. Set ROAMAI_API_KEY or create ~/.config/paseo-usage-scripts/.roamai.env",
            file=sys.stderr,
        )
        sys.exit(1)

    try:
        accounts_resp = fetch_json(f"{API_BASE}/api/v1/accounts", token)
    except urllib.error.HTTPError as exc:
        if exc.code in (401, 403):
            print(
                json.dumps(
                    {
                        "key": "roamai-workspace",
                        "label": "RoamAI",
                        "status": "unavailable",
                        "problem": {"kind": "rejected", "status": exc.code},
                    }
                )
            )
            return
        print(f"RoamAI /api/v1/accounts HTTP {exc.code}", file=sys.stderr)
        sys.exit(1)
    except Exception as exc:
        print(f"RoamAI /api/v1/accounts error: {exc}", file=sys.stderr)
        sys.exit(1)

    raw_accounts = accounts_resp.get("accounts") or []
    output_accounts = [build_server_account(item) for item in raw_accounts if isinstance(item, dict)]

    # /api/v1/usage occasionally returns transient 500; treat balance card as best-effort.
    try:
        usage_resp = fetch_json(f"{API_BASE}/api/v1/usage", token)
        online_count = sum(1 for item in raw_accounts if isinstance(item, dict) and item.get("online"))
        ws_card = build_workspace_card(usage_resp, len(raw_accounts), online_count)
        if ws_card:
            output_accounts.append(ws_card)
    except Exception:
        pass

    print(json.dumps({"accounts": output_accounts}, ensure_ascii=False))


if __name__ == "__main__":
    main()
