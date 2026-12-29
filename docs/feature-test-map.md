# Feature-to-test map

| Feature | Coverage | Limit |
| --- | --- | --- |
| In-match map and feedback prompt clearance | `BOTTERS_BROWSER=/usr/bin/chromium node --test test/feedback-layout.test.js` runs guest practice at 390×844 and 1280×800 with A/C bubble and B expanded-launcher geometry, scrolls game controls and sends a map order. `e2e/narrow-map-layout.spec.js` exercises local match layout and orders before and after reload. | Feedback is a local geometry fixture, not the hosted widget or its form; update it if the hosted widget geometry changes. |
| Guest practice gameplay | `test/practice.test.js` exercises local practice frames, orders, surrender and browser restart. | Does not exercise a hosted feedback submission. |
| HTTPS only | `test/cloudflare-https.test.js`: plain HTTP answers 308, every HTTPS response carries HSTS, a local HTTP site is untouched. | Local workerd; check the public host with `curl` after a deploy. |
| Sign-up password proof | `test/cloudflare-signup-contention.test.js` and `e2e/auth.spec.js`: stranger's sign-up, second device, forged link, repeated link. | Synthetic mailbox. |
| Agent approval screen | `test/cloudflare-mcp.test.js` (declared name and callback host, no forged host) and `e2e/auth.spec.js` (what the player reads, local agent still connects). | |
