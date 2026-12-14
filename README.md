# Grocery Price Match

A Google Sheet that tells you, before you leave the house, the cheapest price you can get
at **Real Canadian Superstore (3185 Grandview Hwy)** using Superstore's **Ad Match**, with a link
to the competitor's flyer item to show the cashier.

You both add items on your phones. The sheet finds this week's local flyer prices (from Flipp),
keeps only prices Superstore's rules allow, and fills in the rest.

## What's in the sheet

| Tab | What it's for |
|---|---|
| **List** | Type items here ("corn flour"). Tick **Staple** for things you buy all the time and **Bought** after shopping. The sheet fills in the rest. Tap the **Product** cell to choose a different exact product. |
| **Checkout** | Phone view for the store: only matched items, the price, the store, and an **Open ad** link for the cashier. Has tick-boxes for **Refresh now** and **Record trip**. |
| **Staples** | Things you buy every week. Put a target price in column B; you get an email when one hits it or is among the lowest prices seen. |
| **Products** | Which exact product (brand and size) the sheet uses for each item. |
| **History** | Every price seen, so you can tell if a "sale" is really low. |
| **Trips** | Savings per trip, and the total for the year (top right). |
| **Recipe** | Paste a recipe or meal plan, tick the box, and its ingredients go on the List. |
| **Settings** | Postal code, shopping days, which stores Superstore matches, and rule switches. |
| **Status** | Whether each data source is working, in plain words. |

## What the Status words on the List mean

| Status | Meaning |
|---|---|
| **Matched** | Ask for Ad Match at this price. The ad is valid on your next shopping day. |
| **Shop early** | A match, but the ad ends before your next shopping day. Go sooner, or let it go. |
| **Superstore sale** | Superstore's own flyer is cheapest. No match needed. |
| **No match** | No flyer price this week that Superstore would accept. *Why / notes* says why. |
| **Pick product** | Several products fit. Tap the Product cell and choose the exact one. |
| **Not found** | Nothing with a clear size found. Type a more specific name. |
| **Source down** | Flipp (or Superstore) didn't answer properly. Prices are left blank on purpose, so nothing wrong is ever shown. You get one email about it. |

## The rules it applies (Superstore Ad Match)

Counted only when **all** of these are true:

- The store is on the competitor list in **Settings**, marked **Yes**.
- The ad is valid on your next shopping day. Ads that end sooner are flagged **Shop early**.
- It's the **same brand, product and size**. Different size, different variety, or no size shown means it isn't counted.
- The price is **not** member-only or loyalty (More Rewards, Scene+, PC Optimum), a coupon, a multi-buy ("2 for $5", "buy 2 get 1"), clearance, a "from" price, or online-only. Per-lb and per-kg prices are off by default.
- It's cheaper than Superstore's own price.
- Savings count at most **4 of each item**, Superstore's limit.

Two switches in **Settings** let you allow multi-buy or per-weight prices if your store says yes.

## Set up (about 15 minutes, on a computer)

1. **Open the sheet** "Grocery Price Match" in your Google Drive. If it isn't there, create a blank Google Sheet with that name.
2. In the sheet: **Extensions ▸ Apps Script**.
3. In the editor, click `Code.gs`, select everything in it and delete it. Paste in all of
   [`dist/Code.gs`](dist/Code.gs) (on GitHub, open the file and click the copy button).
4. Click the ⚙️ **Project Settings** gear on the left and tick **Show "appsscript.json" manifest file**.
   Go back to the editor (`< >` icon), open `appsscript.json`, and replace its contents with
   [`dist/appsscript.json`](dist/appsscript.json).
5. Click 💾 **Save**. In the function box at the top, choose **`setup`** and click **Run**.
   Google asks for permission. Click through. ("Google hasn't verified this app" is normal for your own script:
   **Advanced ▸ Go to project ▸ Allow**.)
   It needs to: edit this spreadsheet, connect to Flipp and the Claude API, send you emails, and run on a timer.
6. Go back to the sheet and reload it. A **Price Match** menu appears. Choose **Price Match ▸ Check data sources**,
   then open the **Status** tab. Every line should say **OK**. If Flipp says PROBLEM, see *If something breaks* below.
7. **Recipes (optional):** get an API key at console.anthropic.com (a separate account from your Claude chat
   subscription; add a few dollars of credit). Then **Price Match ▸ Set Claude API key**. The key is kept in the
   script's private settings, never in the sheet.
8. Add a few items on **List** and choose **Price Match ▸ Run now**.

When it's working, share the sheet with your wife (**Share** button, her Google account, Editor).
She doesn't need to do any of the setup.

### On your phones

The Google Sheets app doesn't show custom menus, so use the tick-boxes instead:

- **Checkout ▸ Refresh now**: checks everything again.
- **Checkout ▸ Record trip**: after shopping, saves the savings for every item ticked **Bought** and clears those rows.
- **Recipe ▸ Add ingredients to List**: adds the pasted recipe's ingredients.

New items are checked within about a minute of typing them (or within the hour if a run is already going).

## When it runs

- **Every morning at 6:** one request asks Flipp whether the flyers changed. If they did, or today is a
  shopping day, or it's been a week, everything is re-checked.
- **Every hour:** any new items nobody has checked yet. No web requests when there's nothing new.
- **Any time:** Run now (computer) or the Refresh tick-box (phone).

Settings ▸ *Max web requests per run* (150) caps how much it asks of Flipp in one go, with a pause of over
a second between requests. A typical week with 30 items is roughly 30 to 60 requests.

## First things to check in the store

The competitor list in **Settings** is a starting guess. Superstore says the stores it matches are
**decided by each store** and posted in store. Next visit:

1. Photograph the Ad Match competitor list at customer service. Set each store to Yes or No in **Settings** and tick **Confirmed in store**.
   Until then, matches carry a note saying the store isn't confirmed.
2. Ask whether the **Flipp app or a Flipp link** is accepted as the ad.
3. Ask whether they match **multi-buy** (2 for $5) and **per-lb** prices.

## Superstore prices

There are three ways the sheet learns Superstore's price, best first:

1. **Superstore's own flyer** (from Flipp): automatic, for items on sale at Superstore.
2. **Type it once** in the List's *Superstore $* column. It's remembered for that item.
3. **Optional automatic lookup** of Superstore shelf prices (Price Match ▸ Set up Superstore price lookup).
   This is off by default. Superstore has no public API, and its terms of use haven't been reviewed yet.

Without a Superstore price the match is still shown. Only the savings figure is blank.

## If something breaks

The sheet never quietly shows old or wrong prices. When a source fails:

- affected items say **Source down**, with no prices;
- the Checkout tab says **Don't trust this list**;
- the **Status** tab says what went wrong, and you get one email per day about it.

Flipp and Superstore can change their websites at any time without warning. If **Check data sources**
keeps failing, copy what the Status tab says into a new Claude session with this repository and ask for a fix.

## Cost

- Google Sheets and Apps Script: free.
- Flipp: free.
- Recipes use the Claude API, pay-as-you-go: roughly **1 to 3 cents per recipe** (Claude Opus 5.5 at low effort).
  Set a monthly spend limit in the Claude Console if you like.

## For developers

```
npm test          # 19 tests: rules, matching, picking, and full runs against a fake Google Sheets
npm run bundle    # rebuild dist/Code.gs from src/
```

Code is plain Apps Script (V8) in `src/`. Rules and parsing are pure functions (`Util`, `Match`, `Picker`,
`Sources`, `Recipe`). Google-specific parts are `Net`, `Sheet`, `Run` and `Menu`. The Flipp test data in
`test/fixtures` is hand-made in the shape Flipp's replies are believed to have. Replace it with a real
reply once *Check data sources* has run. That check also lists the field names Flipp actually sends.
