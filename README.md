# Finance Bro

A Chrome extension that helps you think twice before you buy something online. Most budgeting tools tell you what you spent after the fact. This one speaks up while you're still on the product page or in the cart. It only runs on Amazon.

The API lives in a separate repo, finance-bro-backend, and is hosted on Render.

## Running it

1. Go to `chrome://extensions` and turn on Developer mode.
2. Click Load unpacked and pick this folder.
3. Click the Finance Bro icon and set a budget in the Budget tab. Under "What should Finance Bro know?" say what you want to cut back on, like "I keep buying gadgets".
4. Open a product page on Amazon.

There's no build step. It's plain JavaScript, so what's in the folder is what Chrome runs.

## What's here

- `manifest.json` has the permissions and the Google OAuth client id.
- `src/background/service-worker.js` tells each Amazon page what to show: the budget, the settings and whether the product matches your goals.
- `src/content/sites.js` has the URL patterns and selectors for Amazon.
- `src/content/content.js` figures out what page you're on, draws the budget banner and holds the Add to cart and Place order clicks.
- `src/lib/api.js` talks to the backend.
- `src/lib/sync.js` pushes the budget and purchases to the backend.
- `src/lib/budget.js` handles purchases, balances and duplicates.
- `src/lib/trends.js` works out what was spent and skipped for the Trends tab.
- `src/lib/goals.js` reads your goal text and checks if a product falls under it.
- `src/lib/ai.js` answers questions in the popup.
- `src/lib/priceHistory.js` logs prices and rates the current one.
- `src/lib/gmail.js` reads order emails.
- `src/lib/categorize.js` sorts purchases into categories by keyword.
- `src/lib/storage.js` wraps `chrome.storage.local`.
- `src/popup/` is the popup and `src/options/` is the settings page.

## Backend

Live server: https://finance-bro-backend-hz84.onrender.com (every endpoint is listed at `/docs`)

The first time the extension runs it calls `POST /v1/users` and saves the token it gets back. Every request after that sends the token as `Authorization: Bearer <token>`. To check the connection, open the service worker console from `chrome://extensions` and look for a `[FinanceBro] backend:` line.

What goes to the backend:

- The budget. Whenever it's saved in the Budget tab it's sent to `PUT /v1/settings`, along with your time zone.
- Purchases. Anything added in the popup or picked up at checkout is sent to `POST /v1/purchases`.
- Nudges. When the add to cart or checkout dialog opens, the extension asks `/v1/nudges/product` or `/v1/nudges` for a message and shows it in the dialog. The product name, price and page address go with the request.
- Chat. Anything you type under a nudge goes to `/v1/nudges/{id}/chat`, along with the rest of that conversation. The backend doesn't keep it.
- Outcomes. The button you press is reported to `/v1/nudges/{id}/outcome`. Never mind is declined, Add to cart or Place order is proceeded, closing it is dismissed, and a finished order is purchased.

The browser's copy of the budget and purchases is still the one the banner and dialogs read from. The goal text never leaves the browser.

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

**Budget.** You set an amount that resets daily, weekly or monthly, plus optional category limits. The overall budget can be set in the popup's Budget tab or on the options page. They're the same number. Balances come from the purchase list, so they update whenever a purchase is added.

**Shopping detection.** Each page is tagged as browse, product, cart, checkout or confirmation based on its URL. The content script reads the title, price and cart total.

**Product page.** A banner at the top says how much budget is left and what this item would leave you with. Leave page goes back. Got it hides the banner.

**Add to cart.** If the product matches your goal text, the click is held and a dialog asks if you really want it. Never mind cancels. Add to cart lets the original click go through. Buy now is treated the same way. Products that don't match your goals go straight to the cart.

**Checkout.** Clicking Place order always brings up a dialog with the order total against what's left. It also lists anything you added that matched your goals.

**AI nudge.** Each dialog opens right away with numbers from the browser. The backend's message shows up in a green box a moment later. If the server is asleep or has nothing to say, the box just doesn't appear. The backend can't do nudges for a daily budget, so they're skipped then.

**Chat.** Once the nudge is in, a box under it lets you ask Finance Bro about the purchase. Replies come from the backend's AI and use the same numbers the nudge did. The conversation is kept in the dialog and is gone when it closes. It stops at 30 messages.

**Trends.** The popup's Trends tab shows what you've spent and the value of what you skipped since the budget last reset, plus a bar for each of the last 7 days. An item counts as skipped when you press Never mind on the add to cart dialog. If you add it later, it comes back off the list. Skipped value is just what the items cost. It isn't money moved anywhere.

**Cool-off timers.** If a timer is on, the confirm button stays locked for 10 seconds and counts down.

**Goal matching.** It's keyword based. Words like "gadgets", "clothes" or "novelty" map to shop categories, which are checked against the product title and Amazon's breadcrumb. Any other word you write is looked for in the title. The Budget tab shows which categories it picked up.

**Switches.** Interrupt while shopping covers the banner and the add to cart dialog. Interrupt at checkout covers the Place order dialog. Snooze in the popup mutes both for an hour.

**Questions in the popup.** Rule based for now. It only talks to an AI if you put a server URL under AI companion on the options page.

**Price history.** Every price the extension sees gets saved. After three earlier readings, the add to cart dialog mentions it when the price is above its usual.

**Gmail.** It reads order emails with read-only access. Refunds go in as negative amounts and duplicates are dropped.

## Still to do

- The Amazon selectors in `sites.js` are guesses and haven't been checked against the live site. The click holding falls back to the button's label, so it should survive a wrong selector, but the price and order total won't.
- The banner and dialogs have only been tested on mock pages, not on real Amazon.
- Goal matching should move to the backend's AI once there's an endpoint for it.
- Refunds and the extension's own Gmail imports aren't sent to the backend. Gmail should move to the backend's own sign-in.
- The popup question box still doesn't use the backend. The chat endpoint only works as a reply to a nudge, so there's nothing for the popup to call yet.
- The Gmail code in the extension needs its own OAuth client id in `manifest.json`. It won't be needed if Gmail goes through the backend.
