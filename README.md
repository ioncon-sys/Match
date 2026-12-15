# Grocery Price Match

A Google Sheet that tells you, before you leave the house, the cheapest price you can get
at **Real Canadian Superstore (3185 Grandview Hwy)** using Superstore's **Ad Match**, with a link
to the competitor's ad to show the cashier.

**The sheet works now, with nothing to install:**
[open Grocery Price Match](https://docs.google.com/spreadsheets/d/1o1FU1UlBBX1eN4hPjdhHPlNqw6ccWHBsRJYd93h7hzY/edit).
You add items, tap a link to search this week's flyers, and type the deal you find. The sheet checks it
against Superstore's rules and your next shopping day, and builds the list to show at the till.

An optional add-on script adds the extras: recipes to list, remembering your product and price for each item,
email alerts, price history and a savings tally. See [The optional add-on](#the-optional-add-on).

There is also a **phone page**: the same list as three simple screens (your list, add a deal, what to show at
the till), for when a spreadsheet on a phone is too fiddly. See [The phone page](#the-phone-page).

See [COMPARISON.md](COMPARISON.md) for how this compares with Satiafy's price-match page.

## How a week goes

1. **Add items** on the **List** tab ("corn flour"), one per row. Two links appear on the row straight away.
2. Tap **Superstore**. Find the exact product you would buy. Type its brand and size in **Product**
   and its shelf price in **Superstore $**.
3. Tap **Search flyers**. It opens Flipp's search for that product near your Superstore.
   If the same brand and size is cheaper at another store, fill in on that row:
   **Best price**, **Store** (pick from the list), **Valid until** (the ad's last day) and paste the ad's link into **Ad link**.
4. **Status** says whether it counts, and **Savings** how much you save. Nothing to press.
5. At the till, open the **Checkout** tab and tap **Open ad** for each item.
6. After shopping, tick **Bought** on the List.

Typing the exact product ("Robin Hood all purpose flour 10 kg") makes both search links more precise.

## What's in the sheet

| Tab | What it's for |
|---|---|
| **Start here** | The instructions on this page, in short. |
| **List** | Your shared list, the search links, the deals you found, and the verdict on each. |
| **Checkout** | Phone view for the store: only items that count, with price, store, last day and an **Open ad** link. Updates by itself. |
| **Staples** | Things you always buy. Type a target price; when a deal you type is at or under it, it shows as **GOOD PRICE** here and under "Stock up" on Checkout. |
| **Settings** | Postal code, shopping days, a one-off shopping date, and which stores Superstore matches. |

The add-on script adds **Recipe**, **Trips**, **Products**, **History** and **Status**.

The grey columns fill themselves in. If someone types into one by accident, the top of the Checkout tab says
exactly which cell to clear, and nothing on Checkout should be trusted until then.

## What the Status words mean

| Status | Meaning |
|---|---|
| **Look up** | Nobody has checked the flyers for this item yet. Tap **Search flyers**. |
| **Needs date** | You typed a price and store but not the ad's last day (or the date is unreadable or more than 6 weeks off). |
| **Matched** | Ask for Ad Match at this price. The ad is still running on your next shopping day. |
| **Shop early** | A match, but the ad ends before your next shopping day. Go sooner, or let it go. |
| **Superstore sale** | You picked Superstore as the store: it's their own sale, nothing to show. |
| **No match** | Doesn't count. *Why / notes* says why (store not matched, or not cheaper). |
| **Ad ended** | The ad's last day has passed. Check the new flyers. |
| **Bought** | Ticked as bought. |

## The rules (Superstore Ad Match)

**The sheet checks:**

- the store is on the competitor list in **Settings**, marked **Yes**;
- the ad is still running today, and on your next shopping day;
- the price is lower than Superstore's;
- savings count at most **4 of each item**, Superstore's limit.

**You check, when you look at the ad:**

- it's the **same brand, product and size**, and your Superstore carries it;
- the price is **not** member-only (More Rewards, Scene+), a coupon, a multi-buy ("2 for $5"),
  clearance, or online-only.

Whether a match is honoured is always the store's decision at the till.

## Your shopping day

**Settings ▸ Shopping days** is `Mon, Tue, Fri`. The sheet works out the next one and warns ("Shop early")
when an ad ends before it. Going on a different day this time? Put the date in
**Settings ▸ One-off shopping date**. It takes over until that day has passed, then the usual days return.

**Dates around New Year.** Sheets reads a date typed without a year as this year, so "Jan 6" typed in late
December means last January. The row then says **Needs date** and asks you to type the year too
(`Jan 6 2027`). Picking the day from the date picker avoids this.

## First things to check in the store

The competitor list in **Settings** is a starting guess. Superstore says the stores it matches are
**decided by each store** and posted in store. Next visit:

1. Photograph the Ad Match competitor list at customer service. Set each store to Yes or No in **Settings**
   and tick **Confirmed in store**. Until then, matches carry a note saying the store isn't confirmed.
2. Ask whether the **Flipp app or a Flipp link** is accepted as the ad.
3. Ask whether they match **multi-buy** (2 for $5) and **per-lb** prices.

## The optional add-on

The sheet does the rule checking itself. The add-on is a script that lives inside the sheet and adds what a
formula can't do:

- **Remembers** the product and Superstore price you chose for each item, and fills them in next time
  you add it (prices older than 45 days are not reused).
- **Recipes to list:** paste a recipe or meal plan on the Recipe tab and its ingredients go on the List.
- **Staples alerts by email**, once per deal, when a staple hits your target or is among the lowest prices seen.
  A good deal typed on the List is copied to the Staples tab for you.
- **A weekly reminder email** (Thursday morning by default, when most flyers change) listing what to look up,
  each with its flyer search link. Clear **Settings ▸ Weekly reminder day** to turn it off.
- **Price history:** every deal you type is kept, and the List shows "Lowest seen $X, usually $Y".
- **Savings tally:** tick **Record this trip** on Checkout after shopping. It saves the trip's savings,
  clears the bought rows, and keeps a total for the year.
- **Self-repair:** if someone types over a grey column or one of its headings, the next run puts it right.
  If a column on the List or Staples tab is added, deleted or moved, the add-on stops and says so
  (Checkout shows a warning) rather than write into the wrong column. Undo the column change to carry on.

### Set up (about 10 minutes, on a computer)

1. Open the sheet. Choose **Extensions ▸ Apps Script**.
2. In the editor, click `Code.gs`, select everything in it and delete it. Paste in all of
   [`dist/Code.gs`](dist/Code.gs) (on GitHub, open the file and click the copy button).
3. Click the ⚙️ **Project Settings** gear on the left and tick **Show "appsscript.json" manifest file**.
   Go back to the editor (`< >` icon), open `appsscript.json`, and replace its contents with
   [`dist/appsscript.json`](dist/appsscript.json).
4. Click 💾 **Save**. In the function box at the top, choose **`setup`** and click **Run**.
   Google asks for permission. Click through. ("Google hasn't verified this app" is normal for your own script:
   **Advanced ▸ Go to project ▸ Allow**.)
   It asks to: edit this spreadsheet, connect to outside services (only used for recipes), send you email, and run on a timer.
5. Go back to the sheet and reload it. Five new tabs and a **Price Match** menu appear, and
   **Settings ▸ Add-on script** says "Installed ✓".
6. **Recipes (optional):** get an API key at console.anthropic.com (a separate account from your Claude chat
   subscription; add a few dollars of credit). Then **Price Match ▸ Set Claude API key**. The key is kept in the
   script's private settings, never in the sheet.

Setup never rebuilds or clears a tab that already exists.

### On your phones

The Google Sheets app doesn't show custom menus, so the add-on uses tick-boxes:

- **Checkout ▸ Record this trip:** saves the savings for every item ticked **Bought** and clears those rows.
- **Recipe ▸ Add ingredients to List:** adds the pasted recipe's ingredients.

For everything else on a phone, [the phone page](#the-phone-page) is easier than the Sheets app.

### When the add-on runs

- A few seconds after anyone edits the List, Staples or Settings.
- Every hour, to catch anything missed, and every morning at 6.
- Any time from the menu: **Price Match ▸ Run now**.

It makes no web requests in this mode, except to the Claude API when you add a recipe.

## The phone page

A web page for your phones, built on top of the sheet. The sheet is still where everything is kept, so the page,
the sheet and the Checkout tab always show the same thing, and you can use whichever is handy.

- **Your list:** type an item and tap **Add**. Each item shows where it stands (Matched, Look up, No match...).
  Tick an item when it is in the trolley.
- **One item (add a deal):** tap an item. **Search Superstore** and **Search this week's flyers** open the same
  searches as the sheet. Type the product and Superstore price, then the ad price, pick the store from a list
  and the ad's last day from a calendar, and paste the ad's link. **Save**, and the verdict appears at the top.
- **At the till:** each match with its price set large and an **Open the ad** button to show the cashier, then
  Superstore's own sales and staples at a good price. Tick things off here as well: a ticked item stays on this
  screen, crossed out, so its ad is still one tap away when you reach the cashier. **Record this trip** saves the
  savings and clears what you bought.

Also: **Change day** when you are shopping on a different day this time, **Undo** after removing an item, and if the
phone loses its signal in the store the last list it loaded stays on screen, marked with the day and time. On a
computer the list and the till view sit side by side.

Two people can use it at once. A save only writes the boxes you changed, so if one of you types a deal while the
other still has the same item open, neither wipes out the other. Adding or saving takes a few seconds, because
the sheet works out the answer each time.

**Look before you set it up:** open [`dist/preview.html`](dist/preview.html) in a browser. It is the real page with
sample groceries and nothing saved.

**Honest status:** the page has been tested in a real browser against a stand-in for Google Sheets, not yet inside
Google. If it says it cannot reach the sheet the first time, note the message it shows. Two things to expect:

- **A phone signed in to more than one Google account** can show a Google error page instead of the list. Open the
  address in a private/incognito tab and sign in with the one account, or sign out of the others in that browser.
- If Google refuses a permission the first time the page opens, that is the one thing this page needs that the
  add-on alone did not. Note the exact message.

### Turn it on (about 5 minutes, on a computer)

1. Do the add-on [set up](#set-up-about-10-minutes-on-a-computer) first, with the newest
   [`dist/Code.gs`](dist/Code.gs) and [`dist/appsscript.json`](dist/appsscript.json). The page is inside `Code.gs`.
2. In the Apps Script editor, click **Deploy ▸ New deployment**. Click the ⚙️ gear beside "Select type" and choose **Web app**.
3. Set **Execute as: User accessing the web app** and **Who has access: Only myself**. Click **Deploy**
   (allow the permissions if Google asks again).
4. Copy the **Web app** address it shows (it ends in `/exec`). That is your page.
5. Open the address on your phone, signed in to the same Google account. To get an icon like an app:
   iPhone (Safari) **Share ▸ Add to Home Screen**; Android (Chrome) **⋮ ▸ Add to Home screen**.

After pasting a newer `Code.gs` later: **Deploy ▸ Manage deployments ▸ ✏️ ▸ Version: New version ▸ Deploy**.
The address stays the same.

### Adding a second person

1. Share the sheet with them as an **Editor** (the usual Share button in Google Sheets).
2. **Deploy ▸ Manage deployments ▸ ✏️**, change **Who has access** to **Anyone with a Google account**, and **Deploy**.
3. Send them the page's address. The first time, Google asks them to allow the script
   ("Google hasn't verified this app" is normal: **Advanced ▸ Go to project ▸ Allow**).
4. On the **Settings** tab, type the address for **Alert emails**. Left blank, an alert set off from the page can
   go to whoever happened to be using the page at that moment.

The page runs as whoever opens it, so only people the sheet is shared with can see or change the list.
Anyone else who gets the address sees an error, not your groceries.

Recipes and the Staples targets are still done in the sheet.

## Links only or Automatic

**Settings ▸ Flyer lookup** has two values.

- **Links only (the default).** Nothing contacts Flipp. You tap, look, and type.
- **Automatic** (needs the add-on). The script reads Flipp's flyer data itself, picks the product, applies every
  rule (including member, multi-buy and size checks) and fills the rows in. **Flipp's terms of use do not allow
  this.** They say you may not "download, copy, capture, scrape or otherwise obtain" its content or "include" it
  "in any database" (terms last updated June 13 2023). The code is there and tested against made-up sample data
  only; it has never been run against Flipp. Turning it on is your decision and your risk. Asking Flipp for
  permission (legal@flipp.com) is the clean way to use it.

If Automatic is switched on but the add-on isn't running, the Checkout tab says so in red.

Superstore's site refuses automated requests, so shelf prices are typed, not fetched.

## Cost

- Google Sheets and Apps Script: free.
- Recipes use the Claude API, pay-as-you-go: roughly **1 to 3 cents per recipe** (Claude Opus 5.5 at low effort).
  Set a monthly spend limit in the Claude Console if you like.

## For developers

```
npm test           # rules, typed deals, matching, picking, and full runs against a stand-in for Google Sheets
npm run typecheck  # checks every Apps Script call against Google's type definitions
npm run check      # both, then rebuilds the preview
npm run bundle     # rebuild dist/Code.gs from src/ and web/page.html
npm run preview    # rebuild dist/preview.html (the phone page with sample data)
```

How the pieces fit:

- `src/Formulas.js` builds every sheet formula. `src/Layout.js` describes every tab as a list of steps.
  The add-on's setup (`applyOps_` in `src/Sheet.js`) and `scripts/sheet-requests.js` (Google Sheets API requests)
  both read that one description.
- `src/Match.js` has the same rules in JavaScript (`listRowResult`, `stapleRowResult`). The add-on uses them for
  history, alerts and the trip tally.
- `test/fixtures/formula-live.json` holds results recorded from the real sheet for 41 typed rows;
  `test/formulas.test.js` checks the JavaScript gives the same answers.
  `test/fixtures/live-formulas.json` holds the formulas read back from the real sheet; the same test file checks
  the code still generates exactly those.

**Changing a formula:** change it in `src/Formulas.js`, update the same cell in the real sheet, read the formulas
back into `test/fixtures/live-formulas.json`, and re-record `formula-live.json` if the rule itself changed.
The tests fail until the code and the sheet agree.

**The phone page:** `web/page.html` is the whole page (styles and script in one file); `scripts/bundle.js` puts it
into `dist/Code.gs` as the string `PAGE_HTML`, and `doGet` in `src/WebApp.js` serves it. The page calls the
`page...` functions in `src/WebApp.js` through `google.script.run`. Those write only the cells a person would type
in, under the same lock and layout check as the rest of the add-on, and read Status, Savings and the reasons back
from the sheet's own columns. `test/webapp.test.js` checks those functions; `test/page.test.js` drives the page in
Chromium (phone-sized) against them and is skipped where Playwright is not installed. The design follows the
Hallmark "Ink" theme; its lint (`sloplint --scope app --render`) passes with no failures.
The add-on's lock is the script lock, because a web app has no document lock.

Rules and parsing are pure functions (`Util`, `Formulas`, `Layout`, `Match`, `Picker`, `Sources`, `Recipe`).
Google-specific parts are `Net`, `Sheet`, `Run`, `Menu` and `WebApp`. The Flipp test data in `test/fixtures` is hand-made in
the shape Flipp's replies are believed to have; it is not real Flipp data. The add-on has been run only against
the stand-in in `test/fakegas.js`, not yet inside Google Sheets.
