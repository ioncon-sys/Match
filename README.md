# Grocery Price Match

A Google Sheet that tells you, before you leave the house, the cheapest price you can get
at **Real Canadian Superstore (3185 Grandview Hwy)** using Superstore's **Ad Match**, with a link
to the competitor's ad to show the cashier.

You both add items on your phones. Each item gets a one-tap flyer search. You type the deal you find,
and the sheet checks it against Superstore's rules and your shopping day, then keeps the history and the savings total.

See [COMPARISON.md](COMPARISON.md) for how this compares with Satiafy's price-match page.

## How a week goes

1. **Add items** on the **List** tab ("corn flour"). Each row gets two links within a minute.
2. Tap **Search flyers**. It opens Flipp's search for that item near your Superstore.
   If the same brand and size is cheaper at another store, type on that row:
   **Best price**, **Store**, **Valid until** (e.g. `Dec 18`), and paste the ad's link into **Ad link**.
3. Tap **Superstore** to see the shelf price and type it in **Superstore $**. It's remembered for that item.
4. The row's **Status** tells you whether it counts. The **Checkout** tab collects everything that does.
5. After shopping, tick **Bought** and tick **Record trip** on Checkout.

Typing the exact product in the **Product** column ("Robin Hood all purpose flour 10 kg") makes the search
links more precise, and is remembered next time you add that item.

## What's in the sheet

| Tab | What it's for |
|---|---|
| **List** | Your shared list, the search links, the deals you found, and the verdict on each. |
| **Checkout** | Phone view for the store: only items that count, the price, the store, and an **Open ad** link. Tick-boxes for **Refresh now** and **Record trip**. |
| **Staples** | Things you buy every week, each with a search link. Put a target price in column B; you get an email when a deal you typed hits it or is among the lowest prices seen. |
| **Products** | The exact product and Superstore price remembered for each item. |
| **History** | Every price you've recorded, so you can tell if a "sale" is really low. |
| **Trips** | Savings per trip, and the total for the year (top right). |
| **Recipe** | Paste a recipe or meal plan, tick the box, and its ingredients go on the List. |
| **Settings** | Postal code, shopping days, which stores Superstore matches, and rule switches. |
| **Status** | Whether everything is working, in plain words. |

## What the Status words mean

| Status | Meaning |
|---|---|
| **Look up** | Nothing typed yet. Tap **Search flyers**. |
| **Needs date** | You typed a price and store but not the ad's last day. |
| **Matched** | Ask for Ad Match at this price. The ad is valid on your next shopping day. |
| **Shop early** | A match, but the ad ends before your next shopping day. Go sooner, or let it go. |
| **Superstore sale** | You typed Superstore as the store: it's their own sale, no match needed. |
| **No match** | Doesn't count. *Why / notes* says why (store not matched, not cheaper). |
| **Ad ended** | The ad's last day has passed. |

In Automatic mode you may also see **Pick product**, **Not found** and **Source down**.

## The rules (Superstore Ad Match)

**The sheet checks:**

- the store is on the competitor list in **Settings**, marked **Yes**;
- the ad is still valid on your next shopping day (Mon, Tue or Fri by default);
- the price is lower than Superstore's;
- savings count at most **4 of each item**, Superstore's limit.

**You check, when you look at the ad:**

- it's the **same brand, product and size**;
- the price is **not** member-only (More Rewards, Scene+), a coupon, a multi-buy ("2 for $5"),
  clearance, or online-only.

Whether a match is honoured is always the store's decision at the till.

## Links only or Automatic

**Settings ▸ Flyer lookup** has two values.

- **Links only (the default).** The sheet never contacts Flipp. You tap, look, and type.
- **Automatic.** The sheet reads Flipp's flyer data itself, picks the product, applies every rule (including
  member, multi-buy and size checks) and fills the row in. **Flipp's terms of use do not allow this.** They say
  you may not "download, copy, capture, scrape or otherwise obtain" its content or "include" it "in any
  database" (terms last updated June 13 2023). The code is there and tested against sample data only; it has
  never been run against Flipp. Turning it on is your decision and your risk. Asking Flipp for permission
  (legal@flipp.com) is the clean way to use it.

Superstore's site refuses automated requests, so shelf prices are typed, not fetched.

## Set up (about 15 minutes, on a computer)

1. **Open the sheet** [Grocery Price Match](https://docs.google.com/spreadsheets/d/1o1FU1UlBBX1eN4hPjdhHPlNqw6ccWHBsRJYd93h7hzY/edit) in your Google Drive.
2. In the sheet: **Extensions ▸ Apps Script**.
3. In the editor, click `Code.gs`, select everything in it and delete it. Paste in all of
   [`dist/Code.gs`](dist/Code.gs) (on GitHub, open the file and click the copy button).
4. Click the ⚙️ **Project Settings** gear on the left and tick **Show "appsscript.json" manifest file**.
   Go back to the editor (`< >` icon), open `appsscript.json`, and replace its contents with
   [`dist/appsscript.json`](dist/appsscript.json).
5. Click 💾 **Save**. In the function box at the top, choose **`setup`** and click **Run**.
   Google asks for permission. Click through. ("Google hasn't verified this app" is normal for your own script:
   **Advanced ▸ Go to project ▸ Allow**.)
   It asks to: edit this spreadsheet, connect to outside services (the Claude API for recipes), send you emails, and run on a timer.
6. Go back to the sheet and reload it. A **Price Match** menu appears. Choose **Price Match ▸ Check data sources**
   and open the **Status** tab. *Flyer lookup* should say **OK**. *Competitor list* says PROBLEM until you've
   confirmed the stores in **Settings** (see below).
7. **Recipes (optional):** get an API key at console.anthropic.com (a separate account from your Claude chat
   subscription; add a few dollars of credit). Then **Price Match ▸ Set Claude API key**. The key is kept in the
   script's private settings, never in the sheet.
8. Add a few items on **List**.

When it's working, share the sheet with your wife (**Share** button, her Google account, Editor).
She doesn't need to do any of the setup.

### On your phones

The Google Sheets app doesn't show custom menus, so use the tick-boxes instead:

- **Checkout ▸ Refresh now**: re-checks every row.
- **Checkout ▸ Record trip**: saves the savings for every item ticked **Bought** and clears those rows.
- **Recipe ▸ Add ingredients to List**: adds the pasted recipe's ingredients.

## When it runs

- **When you type** an item, a deal or a Superstore price: that row is checked within about a minute.
- **Every morning at 6:** every row is re-checked, so ads that ended overnight drop off the Checkout tab.
- **Any time:** Run now (computer) or the Refresh tick-box (phone).

## First things to check in the store

The competitor list in **Settings** is a starting guess. Superstore says the stores it matches are
**decided by each store** and posted in store. Next visit:

1. Photograph the Ad Match competitor list at customer service. Set each store to Yes or No in **Settings** and tick **Confirmed in store**.
   Until then, matches carry a note saying the store isn't confirmed.
2. Ask whether the **Flipp app or a Flipp link** is accepted as the ad.
3. Ask whether they match **multi-buy** (2 for $5) and **per-lb** prices.

## Cost

- Google Sheets and Apps Script: free.
- Recipes use the Claude API, pay-as-you-go: roughly **1 to 3 cents per recipe** (Claude Opus 5.5 at low effort).
  Set a monthly spend limit in the Claude Console if you like.

## For developers

```
npm test          # 23 tests: rules, typed deals, matching, picking, and full runs against a fake Google Sheets
npm run bundle    # rebuild dist/Code.gs from src/
```

Code is plain Apps Script (V8) in `src/`. Rules and parsing are pure functions (`Util`, `Match`, `Picker`,
`Sources`, `Recipe`). Google-specific parts are `Net`, `Sheet`, `Run` and `Menu`. The Flipp test data in
`test/fixtures` is hand-made in the shape Flipp's replies are believed to have; it is not real Flipp data.
