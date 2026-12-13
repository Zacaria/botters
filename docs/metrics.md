# Daily metrics

Botters counts, per UTC day, in its D1 database `botters-play` (database id `420b3e95-3b4d-4944-9704-50866c98b602`):

| Column | What it counts | Where it comes from |
| --- | --- | --- |
| `visits` | Homepage (or room link `/r/CODE`) opened as a page by a browser. Reloads count; crawlers, link previews, headless browsers and scripts do not (no `Sec-Fetch-Dest: document` or a bot user agent). | `daily_counts` row `visit`, written by the Worker after serving the page. |
| `guest_matches` | PLAY NOW matches started without an account (each PLAY AGAIN counts). The match runs in the browser, which sends an empty `POST /practice`. | `daily_counts` row `practice`. |
| `account_matches` | Online matches started by signed-in accounts (house or human opponent). | `game_records` `usage:<match id>`, written when the match starts. |
| `account_vs_human` | Of those, matches between two accounts. | same |
| `account_players` | Distinct accounts that started or joined a match that day. | `usage.accounts`: one pseudonym per account, `sha256(day:accountId)`, different every day. |

Nothing stored identifies a visitor: no IP address, cookie, email or cross-day identifier. Guests have no identity at all, so there is no distinct-guest count. Botters loads no third-party analytics script (the privacy page says so), which is why visits are counted by the Worker instead of the Cloudflare Web Analytics beacon.

Counting started on 13 December 2026. Older `usage:` records were written when a match finished and have no `accounts`, so earlier days show matches but 0 players.

## Read the last 7 days

```sql
SELECT day, sum(visits) AS visits, sum(guest) AS guest_matches, sum(account) AS account_matches, sum(human) AS account_vs_human, sum(players) AS account_players FROM (
  SELECT day, CASE name WHEN 'visit' THEN n ELSE 0 END AS visits, CASE name WHEN 'practice' THEN n ELSE 0 END AS guest, 0 AS account, 0 AS human, 0 AS players FROM daily_counts
  UNION ALL SELECT date(json_extract(value, '$.at') / 1000, 'unixepoch'), 0, 0, count(*), sum(json_extract(value, '$.online')), 0 FROM game_records WHERE key >= 'usage:' AND key < 'usage;' GROUP BY 1
  UNION ALL SELECT date(json_extract(g.value, '$.at') / 1000, 'unixepoch'), 0, 0, 0, 0, count(DISTINCT a.value) FROM game_records g, json_each(g.value, '$.accounts') a WHERE g.key >= 'usage:' AND g.key < 'usage;' GROUP BY 1
) WHERE day >= date('now', '-7 days') GROUP BY day ORDER BY day DESC
```

Run it with the Cloudflare connector (`POST /accounts/a9810618a62922b9e27799339c9ee2c4/d1/database/420b3e95-3b4d-4944-9704-50866c98b602/query`, body `{"sql": "<query>"}`) or `npx wrangler d1 execute botters-play --remote --command "<query>"`. Both read production data: aggregate rows only come back.
