# Gharaway PMS

PMS for 3 Airbnb listings: bookings from Repull (webhooks first, few API calls),
automatic WhatsApp guest messages, and net-revenue analytics.

- PRD: https://claude.ai/artifact/KionkZQcM6SMcKQeWAF8BS
- Designs: https://claude.ai/artifact/7SEFRkDjbQTHtoLRoJgTCa

```
backend/    Node 22.13+, TypeScript (tsx), Express, built-in node:sqlite
frontend/   React 19 + Vite
```

## Run it

```
cd backend;  npm install;  npm run dev      # http://localhost:4000
cd frontend; npm install;  npm run dev      # http://localhost:5173 (proxies /api to 4000)
```

Or build the frontend once (`npm run build` in `frontend/`) and the backend serves it at http://localhost:4000.

Log in with one password: set or change it with `npm run set-password` (in `backend/`). A device stays logged in
until you press Log out in Settings or change the password, which logs out every device.

Server setup: [deploy/DEPLOY.md](deploy/DEPLOY.md).

## First-time setup

1. `backend/.env`: Repull key (`REPULL_API_KEY`). Keep `WHATSAPP_DRY_RUN=true` until Meta approves the templates.
2. `npm run import` (in `backend/`): listings, every booking and blocked nights. About 5 Repull calls.
   Bookings made before the first start never get an automatic confirmation.
3. Settings page: set each listing's name for messages, address and review link.
4. Webhooks (needed for anything automatic): the backend must be reachable from the internet
   (deploy it, or a tunnel such as cloudflared or ngrok), then register in Repull:
   - URL `https://<your-host>/webhooks/repull`, events `reservation.created`, `reservation.updated`, `reservation.cancelled`
   - paste the `whsec_` secret it returns into `REPULL_WEBHOOK_SECRET`
5. WhatsApp (Meta Cloud API): create the templates with `npm run whatsapp -- templates` (names and texts are on the
   Settings page), fill `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`,
   `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, point Meta's webhook at `https://<your-host>/webhooks/whatsapp`
   (for delivered/read ticks and the check-in button), then set `WHATSAPP_DRY_RUN=false`.

## How it works

| What | When | Repull calls |
| --- | --- | --- |
| New booking | `reservation.created` webhook: stored, confirmation sent at once, checkout and review messages scheduled | 0 (1 only if the webhook has no phone) |
| New booking alert | Every phone listed in Settings gets the booking's details, the payout and the running balance on WhatsApp, within a minute | 0 |
| Changed booking | `reservation.updated`: merged; full booking fetched only if dates or price changed | 0–1 |
| Cancelled booking | `reservation.cancelled`: pending messages cancelled | 0 |
| Door codes | You type them on the booking page; the guest gets a button, and tapping it sends the codes, video and Wi-Fi | 0 |
| Checkout reminder | Check-out day at the time set in Settings (default 09:00) | 0 |
| Review request | The day after check-out at the time set in Settings (default 11:00) | 0 |
| Daily check | 03:00, bookings changed since the last check (catches missed webhooks) | ~1 |
| Blocked nights | Weekly, availability per listing for 180 days | 3 |

Every Repull call is logged in `backend/data/pms.sqlite`; calls stop at `REPULL_MONTHLY_CALL_LIMIT`.
Guest messages are off until switched on in Settings. While off, guests get nothing (no confirmation, door codes, Wi-Fi, checkout or review
message) and the WhatsApp number is only used for the alerts to the hosts.
Messages without a phone number wait and go out as soon as one arrives (webhook or typed in on the booking page).

Net revenue = what Airbnb pays the host for the booking (`financials.host.revenue`). Airbnb's deductions have changed over time,
so it isn't worked out here; guest total − Airbnb fee − GST is only used when the payout is missing.

## Scripts (backend)

- `npm run import`: first import
- `npm test`: all tests, with made-up data and fake Repull, Meta and S3 servers
- `npm run discover`: one call to each Repull endpoint, saves responses and schemas to `repull-samples/`
- `npx tsx scripts/repull-latest.ts`: newest booking (2 calls)
- `npx tsx scripts/repull-guest.ts <guestId>`: one guest (1 call)

Note: on this PC, Windows app control blocks Rollup's native module, so `frontend/package.json`
overrides Rollup with its WebAssembly build (`@rollup/wasm-node`).

## Calendar & pricing

The Calendar & pricing page reads each listing's Airbnb calendar through Repull and can change nightly prices, minimum nights, open/blocked nights, length-of-stay discounts and Airbnb promotions.

- **Block button:** blocks every listing, today or on chosen dates, after showing what will change. Booked nights are left alone. One Repull call.
- **Auto-block:** a confirmed booking on one listing closes those nights on the others; a cancellation reopens only what the app closed.
- **Tonight's price:** after a chosen time (9 pm), if tonight is unbooked, each listing's price for tonight changes to the one you set. Off until switched on.
- Both only run while the backend is running.
- **Dry run is the default.** Changes are only logged until `REPULL_WRITES_DRY_RUN=false` is set in `backend/.env` and the backend is restarted.
- Booked nights are never changed on any listing, because all listings are one place.
- Nights booked on one listing but still open on another are flagged, with a button to close them.
- Airbnb locks prices and discounts in its own app while Repull is connected, so everything is edited here. Base price, weekend price and last-minute discounts are written together and read back to confirm (4 calls).
- API calls: reading the calendar = 3, reading one listing's discounts = 4, a calendar change = 1 (however many listings), a discount change = 1.
- `npm run test:calendar` (in `backend/`) tests all writes against a fake Repull server.
