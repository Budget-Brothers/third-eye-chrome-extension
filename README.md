# Finance Bro

A Chrome extension that helps you think twice before you buy something online. Most budgeting tools tell you what you spent after the fact. This one speaks up while you're still on the product page or in the cart.

The API lives in a separate repo, finance-bro-backend, and is hosted on Render.

## Running it

1. Go to `chrome://extensions` and turn on Developer mode.
2. Click Load unpacked and pick this folder.
3. The settings page opens. Put in a monthly budget.
4. Open a product or cart page on Amazon, Walmart or Best Buy.

There's no build step. It's plain JavaScript, so what's in the folder is what Chrome runs.

## What's here

- `manifest.json` has the permissions, the supported stores and the Google OAuth client id.
- `src/background/service-worker.js` takes messages from the pages and decides when to show advice.
- `src/content/sites.js` has the URL patterns and selectors for each store.
- `src/content/content.js` figures out what page you're on and draws the advice card.
- `src/lib/api.js` talks to the backend.
- `src/lib/budget.js` handles purchases, balances and duplicates.
- `src/lib/ai.js` writes the advice and answers questions in the popup.
- `src/lib/priceHistory.js` logs prices and rates the current one.
- `src/lib/gmail.js` reads order emails.
- `src/lib/categorize.js` sorts purchases into categories by keyword.
- `src/lib/storage.js` wraps `chrome.storage.local`.
- `src/popup/` is the popup and `src/options/` is the settings page.

## Backend

Live server: https://finance-bro-backend-hz84.onrender.com (every endpoint is listed at `/docs`)

The first time the extension runs it calls `POST /v1/users` and saves the token it gets back. Every request after that sends the token as `Authorization: Bearer <token>`. To check the connection, open the service worker console from `chrome://extensions` and look for a `[FinanceBro] backend:` line.

Right now the extension only connects. None of the features call the backend yet, so everything below still runs locally in the browser.

Two things to watch for:

- The server is on Render's free plan and sleeps after 15 minutes. The first request after that can take close to a minute.
- The token is the account. If it's lost, the backend can't give it back. The Erase all data button in settings wipes it.

The API has five groups of endpoints:

- users: `/v1/users`, `/v1/users/me`, `/v1/settings`
- purchases: `/v1/purchases`, `/v1/budget/summary`, `/v1/spending/daily`
- nudges: `/v1/nudges`, `/v1/nudges/product`, `/v1/nudges/{id}/outcome`, `/v1/nudges/summary`, `/v1/checkins/weekly`
- gmail: `/v1/gmail/connect`, `/v1/gmail/status`, `/v1/gmail/sync`, `/v1/gmail`
- health: `/healthz`

## How it works today

**Budget.** You set a monthly total and optional category limits. Balances come from the purchase list, so they update whenever a purchase is added.

**Shopping detection.** Each page is tagged as browse, product, cart, checkout or confirmation based on its URL. The content script reads the title, price and cart total.

**Advice.** It's rule based for now. It compares the price to what's left in your budget and says so in a sentence or two.

**Price history.** Every price the extension sees gets saved. After three earlier readings it'll tell you if the current price is good, typical or high.

**Gmail.** It reads order emails with read-only access. Refunds go in as negative amounts and duplicates are dropped.

**Notifications.** It stays quiet while you browse. On a product page it only speaks up if you stick around and the purchase looks like a problem. It always shows at add to cart, cart and checkout. You can dismiss a card, snooze for an hour or turn it off for a store.

## Still to do

- The store selectors in `sites.js` are guesses and haven't been checked against the live sites.
- Move budget, purchases, nudges and Gmail over to the backend.
- The backend only handles Amazon. The extension also matches Walmart and Best Buy.
- The Gmail code in the extension needs its own OAuth client id in `manifest.json`. It won't be needed if Gmail goes through the backend.
