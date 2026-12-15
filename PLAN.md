# Match: grocery price-match helper (plan, v0.1, Dec 14 2026)

Goal: Casey and Casey's wife add items to a shared Google Sheet. Before leaving the house they
see, for each item, the cheapest price they can get at Real Canadian Superstore (RCSS) with
an ad match, and a link to the competitor flyer item to show the cashier.

**Where it stands (Dec 14 2026, after the overnight build): built, and the sheet is usable now.**
The sections below are the original plan, kept for the record. What was actually built differs in three ways:

1. **The sheet does the checking itself.** Its own formulas apply the rules and build the Checkout tab, so it
   works with nothing installed. The Apps Script is now an optional add-on for the things formulas can't do
   (remembering products and prices, history, email alerts, trip tally, recipes).
2. **"Links only" is the default.** Flipp's terms of use (read Dec 14, last updated June 13 2023) forbid scraping
   and storing its content, so every row gets tap-to-search links and people type the deal they find. The
   automatic reader described below is still in the code, off, and has never been run against Flipp.
3. **Superstore prices are typed.** Superstore's site returned "403 Forbidden" to an automated request.

4. **There is a phone page (added Dec 15).** A web page served by the add-on, on top of the sheet: your list,
   one item (add a deal), and what to show at the till. See README, "The phone page". It has been tested in a real
   browser against the stand-in for Google Sheets, not yet inside Google.

Checked: 61 automated tests pass (44 before the phone page); the rules in code agree with results recorded from the real sheet on 41 typed
rows; the code generates exactly the formulas that are in the real sheet. An independent review of the add-on
found seven bugs (answers sliding onto the wrong row after a row insert, year guessing for January dates,
repairs that could wipe a column, double taps); all are fixed and the first two were re-tested in the real sheet.
Not yet checked: the add-on running inside Google Sheets (it has only run against a stand-in), and anything at
the store.
See README.md for how to use it and COMPARISON.md for the Satiafy comparison.

Decided with Casey on Dec 14: Apps Script inside the sheet; postal code V5M 2E9 (Grandview Hwy store);
shopping days Mon, Tue, Fri; sheet not shared until built; Claude API key OK for recipes.

---

## 1. What the price-match rules are (and what is still unconfirmed)

RCSS calls it **Ad Match**. From the official Ad Match page (seen through search results;
this build environment cannot open realcanadiansuperstore.ca directly):

- Up to **4 units per item**, at the competitor's price, **only during the ad's valid dates**.
- Item must be the **same brand, item type** (for unbranded produce, meat, bakery), **size and
  attributes**, and carried at that RCSS location.
- RCSS can refuse ads with errors, typos or correction notices.
- Competitor list is **decided per store**: "see in-store for a list of current competitors".

From third-party guides (not official, treat as likely): no BOGO, clearance, member/loyalty-only
prices (e.g. PC Optimum, More Rewards, Scene+), coupons, or online-only prices. Proof: a current
print or digital competitor ad.

**The tool treats anything unclear as "not matchable".** It never counts a price it can't
justify under the rules above.

Still to confirm (needs Casey at the store, or a fetch outside this environment):
1. The competitor list posted at Casey's RCSS (photo of the sign at customer service).
2. Whether showing the Flipp app / a Flipp link is accepted as the "digital ad".
3. Whether multi-buy prices (e.g. 2 for $5) are matched per unit. Default: **excluded**.
4. Whether per-lb / per-kg prices on meat and produce are matched. Default: **flag, don't count**.

## 2. Data sources and their terms

| Need | Source | Official API? | Plan |
|---|---|---|---|
| Competitor flyer items, valid dates, item link | Flipp (flyer aggregator) | No public API. Its website uses a JSON backend. | Read-only, a few dozen requests a week for one postal code, cached. |
| RCSS product, brand, size, regular price | RCSS / PC Express website | No public API. The site uses a JSON backend. | One search per new item, cached for weeks. Regular price refreshed weekly. |

Terms: I could not open Flipp's Terms of Use (corp.flipp.com/legal/terms_of_use) or RCSS's
terms from this environment; both domains are blocked here. **Read them before turning on
automation** (task for Casey/Claude). If either bans automated access outright, the fallback is
"assisted mode": the tool builds the search links and Casey taps through, and the sheet still
does the rules, history and tally.

Keeping requests light:
- One run per day at most for the "did the flyers change?" check (1 request).
- Full refresh only when flyers changed or someone taps **Run now**.
- Per run: about 1 Flipp search per unmatched item + 1 RCSS lookup per *new* item.
  A 30-item list is roughly 30 to 60 requests a week.
- Results cached in the sheet, 1 to 2 second pause between requests, a plain identifying User-Agent.

## 3. Where it runs (recommendation)

**Google Apps Script attached to the sheet.**
- Lives inside the Google Sheet; nothing to host, no server, free.
- Built-in timers (daily check), and a **Price Match ▸ Run now** menu for on-demand runs.
- Runs from Google's servers, so it can reach Flipp/RCSS even though this build box can't.
- Can email both of you when something breaks or a staple hits a good price.

Code is written as plain JavaScript modules (parsing, matching rules, scoring) with unit tests
run locally against saved sample responses, then pushed to Apps Script with `clasp`.

Alternative if Apps Script gets blocked by RCSS/Flipp: same logic in Python on a GitHub Actions
schedule, writing to the sheet with a Google service account. More setup, same sheet.

## 4. The sheet (tabs)

| Tab | Who edits | Contents |
|---|---|---|
| **List** | You both | Item (e.g. "corn flour"), Qty, Staple? (checkbox), Notes. Tool fills: Chosen product, RCSS price, Best match price, Store, Valid until, Flyer link, Savings, Status. |
| **Checkout** | Tool | Phone view: only matched items. Item, match price, store, valid until, big flyer link. Flag column for "ends before shopping day". |
| **Staples** | You both | Staple items + your "good price" target. Tool fills: lowest seen, current best, alert. |
| **Products** | Tool, you can override | Item → exact RCSS product (brand, size, product code), plus 2 alternatives in a dropdown. |
| **Settings** | You | Postal code, RCSS store, shopping day, competitor list (on/off per store), alert emails, rule toggles. |
| **History** | Tool | Every price seen: date, store, product, price, type (regular/flyer), valid dates. Append-only. |
| **Trips** | You tick "bought" | Per trip savings, year-to-date total. |
| **Recipe** | You paste | Paste a recipe or meal plan, tap a menu item, ingredients go to List. |
| **Status** | Tool | Last successful run per source, item counts, errors in plain words. |

## 5. Core loop (one run)

1. **Read** List rows with Status blank/"new", plus all staples.
2. **Pick the exact product.** Search RCSS for the item. Score candidates (name match,
   availability at your store, and later how often that brand+size shows up in competitor flyers).
   Write the top pick plus 2 alternatives to Products. If the top score is weak, Status =
   **"Pick product"** and you choose from the dropdown. It never guesses silently.
3. **Find flyer matches.** Search the current Vancouver-area flyers on Flipp for that product.
4. **Apply the rules.** A flyer item counts only if all of these hold:
   - store is on the enabled competitor list (Settings),
   - flyer is valid today and on the shopping day (otherwise it's shown with a ⚠ flag, see §6),
   - brand and size match the chosen RCSS product (normalised: 1 kg = 1000 g, etc.),
   - price text has none of: member / card / rewards / points, "2 for", "buy x get", "when you buy",
     clearance, online only, coupon, % off without a final price, per-lb/kg (flag),
   - price is lower than the RCSS price.
   Anything that fails is logged with the reason (visible in a "why not" note).
5. **Write** best match, store, valid-until, flyer link, savings; refresh Checkout; append to History.
6. **Health check** (see §7).

**When it reruns:** a daily early-morning timer asks Flipp for the current flyer IDs for your
postal code. If any changed, it does a full refresh. Plus **Run now** from the sheet menu any time.

## 6. Features 1 to 3 (first build)

1. **Checkout tab**: filter of List, matched items only, sorted by store, large text, one tap
   opens the flyer item. Built with sheet formulas so it updates the moment the run finishes.
2. **Shopping-day check**: Settings has "Usual shopping day" (e.g. Saturday). Any match whose
   flyer ends before the next shopping day gets ⚠ "ends Thu, shop before then" and stays off the
   main Checkout list (shown in a separate "Shop early" section).
3. **Staples watch**: staples are checked every run even if not on this week's List. An alert fires
   (email + a highlight in Staples) when the best matchable price is at or below your target, or
   in the lowest 20% of prices seen in History.

## 7. Failing loudly, not silently

- Every source call checks the response shape. If Flipp returns no flyers for the postal code, or
  RCSS returns an unexpected format, the run **stops writing prices** for that source,
  marks affected rows **"Source down: Flipp (date)"** instead of leaving old numbers, writes the
  plain-English error to Status, and emails you once.
- Prices older than their flyer's end date are cleared automatically, never shown as current.
- A **Status** banner at the top of Checkout: "Prices checked Sat 7:05 AM ✓" or "⚠ Flipp not
  reachable since Thu, don't trust this list".

## 8. Features 4 to 7 (second build)

4. **Price history**: History tab (append-only). List shows "lowest in 12 weeks: $X" and a
   "real deal?" mark when the match is in the bottom 20% of what we've seen.
5. **Smarter product picks**: for generic items, count how often each RCSS brand+size has
   appeared in competitor flyers in History, and prefer the one that shows up most.
6. **Savings tally**: tick "bought" on Checkout after a trip, the tool writes a Trips row
   (date, items, savings). Year-to-date total at the top.
7. **Recipe to list**: paste text, tap **Price Match ▸ Add recipe**. Uses the Claude API to pull
   out ingredients as plain grocery items (key kept in Apps Script's private settings, never in
   the sheet), merges duplicates, skips pantry basics you mark as "always have".

## 9. Build order

| Step | What | Done when |
|---|---|---|
| 0 | Confirm terms and the store's competitor list. Probe script in Apps Script that tests each source and writes to Status. | Both sources answer from Apps Script, terms OK. |
| 1 | Create and share the sheet, tabs, Settings, menu. | You both can add items from your phones. |
| 2 | Core loop: product pick, flyer search, rules engine, write-back, health checks. Unit tests on saved samples. | A real list fills in correctly for one week. |
| 3 | Checkout, shopping-day flag, staples watch + email alert. | You use it for one real trip. |
| 4 | History, smarter picks, savings tally, recipe import. | |

## 10. Decisions (answered Dec 14, see top)

1. OK to run it as Apps Script inside the sheet? (recommended)
2. Postal code (first 3 characters are enough) and which RCSS location.
3. Usual shopping day.
4. Your wife's Google account email, to share the sheet.
5. OK to use a Claude API key for the recipe feature (step 4 only)?
