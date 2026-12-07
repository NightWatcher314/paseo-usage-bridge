#!/usr/bin/env python3
# @name: NewAPI Subscription
# @icon: coins
"""Usage Bridge script for NewAPI subscription (plan) quota cards.

Most NewAPI deployments answer `GET /api/usage/token/` for a plain API key
(`Authorization: Bearer sk-...`), which is the only endpoint that reports the
subscription plans. The OpenAI-style `/v1/dashboard/billing/*` endpoints often
return a placeholder hard limit, so they are not used here.

Each active subscription becomes one card, with one progress window per reset
period (e.g. weekly + monthly credit pools), plus rows for the exact amount
left, the plan expiry and the wallet total when the wallet is unlimited.

Money strings come from the API's `quota_display` (`symbol`, `type`) and each
quota's `*_display` fields, so CNY / USD / credit based deployments all work
without editing the script.

Setup (0600 env file next to the script, preferred):

    umask 077
    printf 'NEWAPI_BASE_URL=https://api.example.com\\nNEWAPI_API_KEY=sk-REPLACE_ME\\n' \
      > ~/.config/paseo-usage-scripts/.newapi.env
    chmod +x ~/.config/paseo-usage-scripts/newapi-subscription.py

Required environment (real env vars or the env file above):
  NEWAPI_BASE_URL      e.g. https://api.example.com   (no trailing slash)
  NEWAPI_API_KEY       NewAPI API key (sk-...)

Optional:
  NEWAPI_ENV_FILE      env file name, default ".newapi.env"
  NEWAPI_HTTP_TIMEOUT  seconds, default 10
  NEWAPI_HARNESS       brand shown as the card's harness, default "NewAPI"

Env file lookup: <scripts dir>/.newapi.env, then the script's own directory.
Real environment variables win over the env file.
"""

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ENV_FILE_NAME = os.environ.get("NEWAPI_ENV_FILE") or ".newapi.env"
DEFAULT_HARNESS = "NewAPI"

PERIOD_SECONDS = {
    "daily": 86400,
    "weekly": 604800,
    "monthly": 2592000,
}

PERIOD_LABELS = {
    "daily": ("Daily", "1d"),
    "weekly": ("Weekly", "7d"),
    "monthly": ("Monthly", "30d"),
}


def scripts_dir() -> Path:
    env_dir = os.environ.get("PASEO_USAGE_SCRIPTS_DIR")
    if env_dir:
        return Path(env_dir).expanduser()
    return Path(__file__).resolve().parent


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
            k = k[len("export ") :].strip()
        values[k] = v.strip().strip("'\"")
    return values


def load_env() -> dict[str, str]:
    merged: dict[str, str] = {}
    for directory in (scripts_dir(), Path(__file__).resolve().parent):
        env_path = directory / ENV_FILE_NAME
        if env_path.is_file():
            merged.update(load_env_file(env_path))
            break
    # Real environment variables win over the env file.
    for key in ("NEWAPI_BASE_URL", "NEWAPI_API_KEY", "NEWAPI_HARNESS", "NEWAPI_HTTP_TIMEOUT"):
        if os.environ.get(key):
            merged[key] = os.environ[key]
    return merged


def harness_name(env: dict[str, str]) -> str:
    return (env.get("NEWAPI_HARNESS") or "").strip() or DEFAULT_HARNESS


def fetch_json(url: str, key: str, timeout: float) -> dict[str, Any]:
    req = urllib.request.Request(
        url,
        headers={
            "Accept": "application/json",
            "Authorization": f"Bearer {key}",
            "User-Agent": "paseo-usage-bridge/0.1",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def iso(ts: Any) -> str | None:
    try:
        value = int(ts)
    except (TypeError, ValueError):
        return None
    if value <= 0:
        return None
    return (
        datetime.fromtimestamp(value, timezone.utc)
        .replace(microsecond=0)
        .isoformat()
        .replace("+00:00", "Z")
    )


def short_date(ts: Any) -> str | None:
    try:
        value = int(ts)
    except (TypeError, ValueError):
        return None
    if value <= 0:
        return None
    return datetime.fromtimestamp(value).strftime("%Y-%m-%d")


def pct(part: Any, total: Any) -> float | None:
    try:
        part_f = float(part)
        total_f = float(total)
    except (TypeError, ValueError):
        return None
    if total_f <= 0:
        return None
    return max(0.0, min(100.0, part_f / total_f * 100.0))


def build_card(
    sub: dict[str, Any],
    quota_display: dict[str, Any],
    unlimited: bool,
    wallet: dict[str, Any],
    observed_at: str,
    harness: str,
) -> dict[str, Any]:
    plan_title = str(sub.get("plan_title") or "Subscription")
    sub_id = sub.get("id")
    card_key = f"newapi-plan-{sub_id}" if sub_id is not None else "newapi-plan"

    windows: list[dict[str, Any]] = []
    details: list[dict[str, Any]] = []

    for quota in sub.get("quotas") or []:
        if not isinstance(quota, dict):
            continue
        period = str(quota.get("reset_period") or "").strip().lower()
        label, short_label = PERIOD_LABELS.get(period, (period.title() or "Quota", period or "quota"))
        used_pct = pct(quota.get("used"), quota.get("total"))
        remaining_pct = pct(quota.get("remaining"), quota.get("total"))
        if used_pct is None and remaining_pct is None:
            continue
        remaining_display = str(quota.get("remaining_display") or quota.get("remaining") or "")
        total_display = str(quota.get("total_display") or quota.get("total") or "")
        win: dict[str, Any] = {
            "id": f"plan-{sub_id}-{period}" if sub_id is not None else f"plan-{period}",
            "label": f"{label} {remaining_display} left".strip(),
            "shortLabel": short_label,
            "remainingPct": remaining_pct,
            "summary": period == "monthly" or period not in PERIOD_SECONDS,
        }
        if used_pct is not None:
            win["usedPct"] = used_pct
        duration = PERIOD_SECONDS.get(period)
        if duration:
            win["durationSeconds"] = duration
        resets_at = iso(quota.get("next_reset_time"))
        if resets_at:
            win["resetsAt"] = resets_at
        windows.append(win)

        if quota.get("used_display"):
            detail_value = f"{remaining_display} left · {quota['used_display']} used"
        else:
            detail_value = f"{remaining_display} / {total_display}".strip(" /")
        details.append(
            {
                "id": f"quota-{period}",
                "label": label,
                "value": detail_value,
                "tone": "danger" if (remaining_pct is not None and remaining_pct <= 0) else "default",
            }
        )

    plan_end = short_date(sub.get("end_time"))
    if plan_end:
        details.append({"id": "plan-end", "label": "Expires", "value": plan_end})

    symbol = str(quota_display.get("symbol") or "")
    currency = str(quota_display.get("type") or "")
    if unlimited and isinstance(wallet, dict) and wallet.get("total_used") is not None:
        per_unit = float(quota_display.get("quota_per_unit") or 0) or 1.0
        wallet_used = float(wallet["total_used"]) / per_unit
        value = f"{symbol}{wallet_used:,.2f}"
        details.append(
            {
                "id": "wallet",
                "label": "Wallet",
                "value": f"{value} used ({currency})" if currency else f"{value} used",
            }
        )

    if sub.get("allow_wallet_overflow"):
        details.append(
            {
                "id": "overflow",
                "label": "Overflow",
                "value": "Falls back to wallet",
                "tone": "warning",
            }
        )

    if not windows:
        details.append(
            {
                "id": "no-window",
                "label": "Quota",
                "value": "No reset window reported",
                "tone": "warning",
            }
        )

    plan_label = f"{plan_title} · until {plan_end}" if plan_end else plan_title

    return {
        "key": card_key,
        "source": "newapi-plan",
        "label": plan_title,
        "harness": harness,
        "planLabel": plan_label,
        "observedAt": observed_at,
        "windows": windows,
        "details": details,
    }


def main() -> None:
    env = load_env()
    base_url = (env.get("NEWAPI_BASE_URL") or "").strip().rstrip("/")
    key = (env.get("NEWAPI_API_KEY") or "").strip()
    if not base_url or not key:
        print(
            f"missing NEWAPI_BASE_URL / NEWAPI_API_KEY (real env or 0600 {ENV_FILE_NAME} next to the script)",
            file=sys.stderr,
        )
        sys.exit(1)

    try:
        timeout = float(env.get("NEWAPI_HTTP_TIMEOUT") or 10)
    except ValueError:
        print("NEWAPI_HTTP_TIMEOUT must be a number", file=sys.stderr)
        sys.exit(1)

    try:
        payload = fetch_json(f"{base_url}/api/usage/token/", key, timeout)
    except urllib.error.HTTPError as exc:
        body = ""
        try:
            body = exc.read().decode("utf-8", "replace")[:300]
        except Exception:  # noqa: BLE001 - best-effort error body
            pass
        print(f"newapi http {exc.code}: {body}", file=sys.stderr)
        sys.exit(1)
    except Exception as exc:  # noqa: BLE001 - surface any transport error
        print(f"newapi fetch error: {exc}", file=sys.stderr)
        sys.exit(1)

    if not isinstance(payload, dict) or not payload.get("code", True):
        print(f"newapi rejected the key: {json.dumps(payload)[:300]}", file=sys.stderr)
        sys.exit(1)

    data = payload.get("data")
    if not isinstance(data, dict):
        print("newapi returned no data object", file=sys.stderr)
        sys.exit(1)

    observed_at = (
        datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    )
    quota_display = data.get("quota_display") or {}
    unlimited = bool(data.get("unlimited_quota"))
    wallet = data.get("user_quota") or {}
    harness = harness_name(env)

    accounts = [
        build_card(sub, quota_display, unlimited, wallet, observed_at, harness)
        for sub in (data.get("subscriptions") or [])
        if isinstance(sub, dict)
    ]

    if not accounts:
        accounts = [
            {
                "key": "newapi-plan",
                "source": "newapi-plan",
                "label": "NewAPI",
                "harness": harness,
                "planLabel": "No active subscription",
                "status": "unavailable",
                "observedAt": observed_at,
                "problem": {
                    "kind": "no_quota",
                    "detail": "The API reported no active subscription plan",
                },
            }
        ]

    print(json.dumps({"accounts": accounts}, ensure_ascii=False))


if __name__ == "__main__":
    main()
