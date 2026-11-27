#!/usr/bin/env node
// @name: Custom API
// @icon: bolt
// Zero-dependency Node.js (v18+) Usage Bridge template using built-in fetch().

const API_URL = process.env.CUSTOM_API_USAGE_URL;
const API_KEY = process.env.CUSTOM_API_KEY;

async function main() {
  // Replace this demo block with a real fetch() call when API_URL is configured.
  if (!API_URL) {
    console.log(
      JSON.stringify({
        key: "custom-api-demo",
        label: "Demo Account",
        planLabel: "Pay-as-you-go",
        windows: [
          {
            id: "daily",
            label: "Daily limit",
            shortLabel: "1d",
            usedPct: 32,
            durationSeconds: 86400,
            summary: true,
          },
        ],
        balances: [
          {
            id: "credit-balance",
            label: "Balance",
            remaining: 25.0,
            unit: "usd",
          },
        ],
        details: [
          { id: "hint", label: "Mode", value: "Demo (set CUSTOM_API_USAGE_URL)" },
        ],
      }),
    );
    return;
  }

  const res = await fetch(API_URL, {
    headers: API_KEY ? { Authorization: `Bearer ${API_KEY}` } : {},
  });

  if (res.status === 401 || res.status === 403) {
    console.log(
      JSON.stringify({
        key: "custom-api",
        label: "Custom API",
        status: "unavailable",
        problem: { kind: "rejected", status: res.status },
      }),
    );
    return;
  }

  if (!res.ok) {
    console.error(`HTTP ${res.status} from ${API_URL}`);
    process.exit(1);
  }

  const data = await res.json();
  console.log(
    JSON.stringify({
      key: "custom-api",
      label: data.accountName ?? "Primary",
      planLabel: data.plan ?? "API",
      windows: [],
      balances: [
        {
          id: "balance",
          label: "Balance",
          remaining: Number(data.remainingUsd ?? 0),
          unit: "usd",
        },
      ],
    }),
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
