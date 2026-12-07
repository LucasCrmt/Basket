<div align="center">
  <img src="docs/logo.svg" alt="Basket" width="96" />
  <h1>Basket</h1>
  <p>A self-hosted household shopping list: installable on your phone, usable in the shop without signal, and fed by <a href="https://github.com/LucasCrmt/Cooking">Cooking</a>'s recipes.</p>

  <img src="https://img.shields.io/badge/status-WIP-orange" alt="Status: WIP" />
  <img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="License: AGPL-3.0" />
  <img src="https://img.shields.io/badge/React-19-61dafb" alt="React 19" />
  <img src="https://img.shields.io/badge/Node-24-339933" alt="Node 24" />
  <img src="https://img.shields.io/badge/Postgres-17-336791" alt="Postgres 17" />
  <img src="https://img.shields.io/badge/PWA-installable-2f9e74" alt="PWA" />
</div>

## ⚠️ • Disclaimer

A personal project, built for one household. It works, but expect sharp edges.

## 🧺 • Overview

Shopping lists you share with whoever you choose: what one person adds, the others see within seconds and tick off in the shop.

- **Several lists, shared or not**: *Groceries* with the household, *Holiday house* with friends, a private one for yourself. Whoever creates a list chooses who shares it (anyone who has signed in to Basket once), and can rename it, change who shares it or delete it; the others can leave it. Everyone starts with a list of their own.

- **Add fast**: type `2 kg de pommes de terre` or `Liquide vaisselle` and press Enter. The quantity is read from the text, the aisle is guessed (and remembered: the next time, "Lessive" goes straight to *Entretien et ménage*). Suggestions come from what was bought before on that list (never from another list).
- **Food and household apart**: the list is grouped by aisle in the order of your shop (*Fruits et légumes*, *Crèmerie*, … *Hygiène et beauté*, *Entretien et ménage*). Aisles are renamed, reordered, added or removed in Settings → Aisles; each belongs to *Food*, *Household* or *Other*, the sidebar's two filters.
- **Tick, untick, remove**: tap an item to put it in the basket (it goes to *In the basket* at the bottom), tap again to take it back. "Remove ticked items" clears the basket after shopping, with Undo.
- **From Cooking**: on a recipe, "Export the ingredients" lets you choose the servings and which ingredients to buy, then opens Basket with them. Basket shows them again (name, quantity, aisle, and which list) to adjust before adding; a product already on the list has its quantities added up (`200 g` + `150 g` → `350 g`).
- **Paste a list**: paste several lines anywhere (or Import → Paste a list): a recipe from a website, a list from a message.
- **Offline**: the app and the list stay on the phone. Changes made without signal are kept and sent when the network comes back.
- **Same shell as the siblings** (Cooking, Calendar, Notes): same header, sidebar, settings, five themes, English/French and update check.

## 📱 • Why a PWA (and not a wrapper)

Basket is a **Progressive Web App**: one web app, served by your server, that a phone installs from the browser ("Add to Home Screen") and opens full screen like any other app.

| | PWA (Basket) | Wrapper (Capacitor, Tauri mobile…) |
|---|---|---|
| Install | From the browser, nothing to publish | App Store / Play Store, or sideloading (and on iPhone, a paid developer account) |
| Updates | Every deploy, at once | A new build to sign and publish |
| Offline | Service worker + local storage | Same, plus native storage |
| Sign-in with Authentik | The browser's own cookies: works as is | Needs a custom URL scheme or an in-app browser for OIDC |
| What it can't do | Background sync on iOS, home-screen widgets | — |

A shopping list needs none of what only native code gives (no Bluetooth, no background location), so the wrapper would add a store, signing and a second sign-in flow for nothing. If one day it does (a widget, a share target on iOS), the same web app can be put in a Capacitor shell then.

## 🔗 • Cooking → Basket

Set `BASKET_URL` in Cooking's `server/.env` (e.g. `https://basket.example.com`) and each recipe gets an **Export the ingredients** button under its ingredients.

Cooking opens `<BASKET_URL>/#import=<data>`, where `<data>` is base64url-encoded JSON:

```json
{ "v": 1, "title": "Blanquette de veau", "url": "https://cooking.example.com/r/12", "servings": 6, "lines": ["# La sauce", "1 ½ oignon", "300 g de champignons"] }
```

The fragment never reaches a server (nor its logs), and the two apps share no API, token or database: Basket only needs you to be signed in to it. If you aren't, the ingredients wait in the tab while you sign in. Lines starting with `#` are the recipe's sections: shown, never added.

**Always the same tab**: Cooking opens Basket in the tab named `basket`. If it's still open, that tab gets the ingredients and comes forward instead of a new one. For that, Basket doesn't isolate itself from the page that opened it (no `Cross-Origin-Opener-Policy`), and Cooking lets its popups keep their opener (`same-origin-allow-popups`). A Basket tab you opened yourself can't be reached that way: the first export opens one, the next ones reuse it. The installed app gets the link in its open window (`launch_handler`).

Optionally set `COOKING_URL` in Basket's `server/.env`: the import dialog then links to Cooking.

## 🧩 • Components

| Component | Role |
|---|---|
| `src/lib/store.ts` | The list on the device (localStorage), changes applied at once and queued, sync with the server |
| `src/lib/parse.ts` | Ingredient lines to product + quantity, aisle guessing, adding quantities up |
| `src/lib/incoming.ts` | Reading what Cooking sent |
| `public/sw.js`, `public/manifest.webmanifest` | The installable app: offline shell, icons |
| `server/src/list.ts` | Lists and who shares them, items, aisles, what was bought before; batches of changes (safe to resend, and only applied to the lists the user shares) |
| `server/src/auth.ts` | Sessions and Authentik/OIDC sign-in (same as Cooking) |

**Sync.** Items get their id on the device (a UUID), so a change made offline is the same change once sent. The app sends its pending changes as one batch to `POST /api/app/list/ops` and gets the list back; otherwise it asks `GET /api/app/list?rev=N` every 15 seconds while open, which answers `{ "unchanged": true }` when nothing changed. Last write wins. The aisles are the same for everyone; lists are created and shared online only (`POST /api/app/lists`, `PATCH /api/app/lists/:id`).

## 🚀 • Getting Started

Node 24+. Docker only for deployment.

```sh
npm install && npm --prefix server install
cp server/.env.example server/.env    # PUBLIC_URL=http://localhost:8793, DEV_LOGIN_USER=demo
npm --prefix server run db:dev        # embedded Postgres on :5435 (keep it running)
npm run server                        # API on :8793
npm run dev                           # web on :1451, proxying /api
```

The service worker only runs in the built app: `npm run build`, then `npm --prefix server start` and open http://localhost:8793.

### Environment Variables

| Variable | Required | Description |
|---|---|---|
| `PUBLIC_URL` | yes | Where the app is reachable (OIDC redirect) |
| `DATABASE_URL` | yes | PostgreSQL connection string |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | yes* | Authentik provider (*not needed with `DEV_LOGIN_USER` on localhost) |
| `OIDC_NAME`, `OIDC_AUTO_CREATE`, `OIDC_ALLOWED_GROUPS`, `OIDC_ADMIN_GROUPS` | no | As in Cooking |
| `COOKING_URL` | no | Where Cooking is, linked from the import dialog |
| `SESSION_IDLE_DAYS` | no | Idle days before a session expires (default 90) |
| `DEV_LOGIN_USER` | no | Development sign-in, honoured only on `http://localhost` |
| `CLIENT_IP_HEADER` | no | Visitor IP header behind a proxy (rate limits) |
| `UPDATE_CHECK` | no | Look for new releases on GitHub (default `true`) |

Authentik: a second OAuth2/OpenID provider and application like Cooking's, redirect URI `https://<your host>/api/auth/oidc/callback`.

## 🐳 • Docker Deployment

```sh
cp .env.example .env                  # POSTGRES_PASSWORD (openssl rand -base64 24)
cp server/.env.example server/.env    # PUBLIC_URL, OIDC_*, COOKING_URL
docker compose up -d
```

Put it behind your reverse proxy over **HTTPS** (`https://basket.example.com → localhost:8793`): phones only install a PWA, and only run its service worker, from a secure origin.

## ⌨️ • Keyboard Shortcuts

| Keys | Action |
|---|---|
| `N` or `/` | Add an item |
| `I` | Paste a list |
| `Ctrl+B` or `\` | Toggle sidebar |
| `Ctrl+,` | Settings |
| `Esc` | Close |

## 📜 • License

Copyright (C) 2026 LucasCrmt
Based on the bayfield.dev apps, Copyright (C) 2026 Paul Bayfield

AGPL-3.0: see [LICENSE](LICENSE).
