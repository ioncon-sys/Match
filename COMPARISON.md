# Satiafy vs this sheet (looked at Dec 14 2026)

Source: Satiafy's public pages only (the Vancouver Superstore price-match page, the price-match hub,
methodology, pricing, how-it-works). Nothing of theirs is copied or read by this sheet.

## What Satiafy is

A Coquitlam start-up whose main product is weekly dinner planning priced at your stores. The price-match
page is a free side tool built on the same data.

- **Data:** they record the *online listed price* of about 196,000 products at 19 stores (15 chains) in
  Metro Vancouver and London, Ontario, once a day. They say plainly they are "not a flyer aggregator".
  Superstore: about 21,700 products across 2 stores.
- **How a "match" is found:** the same product at Superstore and at another chain's online store, where the
  other chain's listed price is lower. Each row links to both stores' product pages.
- **Vancouver Superstore page this week:** 40 items, grouped by Dairy, Grains, Condiments, Spices, Baking, More.
  Compared against 7 chains: Fresh St. Market, IGA, PriceSmart, Safeway, Save-On-Foods, Thrifty Foods, Urban Fare.
- **Rules shown:** identical item (same brand and size), show the current ad, limit 4. A long disclaimer says
  the store decides.
- **Personal list:** only for signed-in members, and the list comes from the dinners you plan with them.
  Plus plan: $7.49/month (cart fill, printable checklist).
- **Tech:** a Next.js website with a database of daily price changes.

## Where Satiafy is ahead

| | Satiafy | This sheet |
|---|---|---|
| Superstore shelf prices | Yes, daily, about 21,700 products | You type it (the add-on remembers it per item) |
| Finds matches without you looking | Yes | Only in Automatic mode, which Flipp's terms don't allow |
| "What's matchable this week" list to browse | Yes, 40 items | No (the Checkout tab links to theirs) |
| Exact-product matching | By product, across store websites | You confirm brand and size yourself |
| Setup | None, it's a website | None for the sheet itself. About 10 minutes, once, for the optional add-on |

## Where Satiafy falls short for what you asked for

1. **It isn't your list.** You can't type "corn flour" and have it checked. Its 40 items are whatever it found;
   a personal list comes only from its meal plans.
2. **No Walmart, T&T or Buy-Low** on the Vancouver Superstore page. Walmart is a common store to ad-match against.
3. **It uses online listings, not flyers.** Superstore's own wording is "competitor's advertisement". Satiafy
   reads that as including an online listing; a cashier may not. This sheet has you save the flyer ad itself.
4. **Member prices are a risk.** Its methodology says loyalty pricing "is not captured", but sale prices at
   Save-On-Foods and Safeway are commonly More Rewards or Scene+ prices, which Superstore won't match. The page
   doesn't mark which is which. I could not confirm how they handle this.
5. **No shopping-day check.** It shows "until Dec 16" but doesn't tell you the ad ends before your Friday trip.
6. **Savings as a percentage only.** No dollars, no 4-unit cap, no per-trip or yearly total.
7. **No alerts** for the things you buy every week, and no price history on the price-match page.
8. **Product names without brands** ("tomato ketchup"), and some rows appear twice.
9. **Not your store's competitor list.** It compares against the chains it tracks, not the list posted at the
   Grandview Superstore.
10. **Not shared.** One account, no shared list for two phones.

## What changed in this sheet because of the comparison

- **No setup needed.** Like a website, the sheet now works the moment it's opened: its own formulas do the
  rule checking, and the Checkout tab builds itself. The script became an optional add-on.
- **Search links on every row** (Flipp flyers and Superstore's site), so finding the ad and the shelf price is one tap each.
- **Typed deals are rule-checked:** store on your list, ad still running on your shopping day, cheaper than Superstore, 4-unit cap.
- **Savings in dollars**, capped at 4 units, with a trip and yearly total (add-on).
- **Shopping-day check**, including a one-off date for weeks you go on a different day.
- **Staples with a target price**, shown as "Stock up" on Checkout, with email alerts and a weekly reminder (add-on).
- **Superstore price remembered per item** (add-on), so you type it once.
- **Store-decides reminder** on the Checkout tab, and a link to Satiafy's weekly list as a source of ideas.
- **Flipp's terms were read** (last updated June 13 2023). They forbid scraping and storing its content, so
  automatic reading is **off by default**. See README, "Links only or Automatic".
