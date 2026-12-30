# NS Mobile Farm

A mobile (iPhone Safari) version of the desktop gotIssues card-farming flow:
query the API for every puppet's exact unanswered issues + unopened packs
(like desktop gotIssues), streaming links into the queue as each puppet is
queried — like Hare — so you tap through while the rest load.
**The proceed button is always in the exact same spot** — huge (half the
screen wide, 200px tall), fixed bottom-right, same size, on the sheet and on
every NationStates page — so your thumb never moves. **Tap it, or swipe up
on it** — either gesture fires it (a deliberate ≥48px upward swipe; the
button follows your finger and lights up, and the click after a swipe is
swallowed so it never fires twice). **In inline mode (default) that one
button does everything in sequence** — Next → log in → answer → 🎁 Open
pack → back to queue — same spot, same size, just keep pressing it; there
is no bottom-left button to hunt for. (Inline off restores the old
bottom-left pack button.) No Enter-spam, no Firefox containers.

Two pieces:

| File | What it is |
|---|---|
| `index.html` | The tap-through sheet. Single self-contained page, no external assets. |
| `ns-mobile-farm.user.js` | Companion userscript for the iOS Safari **Userscripts** extension. Compacts NS pages to giant buttons and handles login switching. |

## How a session flows

1. **Setup (once):** main nation, shared puppet password, and puppet list
   (one per line, optional `nation,password` override like `puppet.csv`).
   The password is entered in **both** places: the sheet uses it for the
   API queue, the userscript uses its own copy for login switching. Each
   copy is stored only on this phone and sent only to nationstates.net.
2. **Build queue** (big bottom-right button): queries `api.cgi`
   `q=issues+packs` per puppet with `X-Password`, sequentially, ≥0.7s
   apart, honouring rate-limit headers (one 429 retry). **Links stream in
   as they become available** (Hare-style): each puppet's exact issues then
   packs are appended to the live queue the moment its response lands,
   grouped by nation to minimise login switches, and **Next is usable as
   soon as the first puppet loads** — start tapping while the rest query.
   Build progress ("Loaded 12/80 puppets · 34 items ready") shows separately
   from queue progress. If Safari blocks reading the API from this origin
   (CORS), the sheet says so and streams **links-only stops** (issues page
   + deck page, no counts) for the puppets not yet loaded — also available
   as its own button from the start.
   - **Pause/resume:** using the queue before building finishes is fine.
     Tapping Next **pauses loading first** — the paused state persists and
     any in-flight query is aborted cleanly (AbortController) *before*
     navigating to NationStates; hiding the tab / pagehide pauses the same
     way. That matters because a navigation-killed fetch surfaces in Safari
     as a `TypeError`, the same error type as a real CORS block: aborted /
     navigating / hidden-tab failures are **never** treated as CORS, and
     even a visible-page `TypeError` is retried once before the sheet
     believes it's CORS and falls back to links-only. While paused the
     sheet shows "⏸ Paused while you farm — resumes when you're back".
     Build state (which puppets are loaded, failures, item counter)
     persists in localStorage inside the queue, so returning to the sheet
     — Back-to-queue, Safari Back, or reopening it — **automatically
     resumes querying the remaining puppets** in the background while the
     queue stays usable (only once the sheet is back in front). A puppet
     whose query was paused is simply re-queried; its items append once,
     never duplicated, and done/skipped stops stay done. Catch up to everything loaded so
     far and the big button shows "Building…" in its usual spot until the
     next links land. Reset/Clear cancels pending loading; building again
     replaces the old queue and build state.
3. **Tap or swipe up on Next** (same bottom-right spot): opens the stop in the same tab.
   If you're logged in as the wrong puppet (or logged out), the userscript
   puts **"👆 Log in as \<nation\>"** in that exact same bottom-right spot —
   containerless switching, adapted from Kractero's Simple Card Switcher,
   with your tap replacing the Enter key.
4. **Issues list:** tap an issue; on the dilemma page the options are listed
   above, middle highlighted (like CompactorRand), and the fixed
   bottom-right **"▶ Answer (highlighted)"** answers with it — or tap a
   different option in the list. Dismiss stays reachable; "Skip" is top-left.
5. **Packs: one button clicks the page's own open-pack button (v2.8.0,
   inline default on).** When a pack is available — a queue pack stop,
   or a pack that just dropped after an issue — the big bottom-right
   button itself becomes gold **🎁 Open pack**. The page's real
   open-pack control — a `.button.lootboxbutton`, or (as on 9007's
   deck, v2.8.0) a plain **form reading "Open Pack"** whose submit
   gets clicked / which is submitted as-is — is outlined in gold and
   scrolled to screen center so you can see it, and pressing the big
   button (tap or swipe up, same as always) **literally clicks that
   on-page button** — nothing clever: no fetch, no constructed open
   URL, no copied form. The page then does whatever it does (navigate
   or reveal in place) and pack processing picks up from there; the
   same big button is then **⬅ Back to queue** (or **🎁 Open next
   pack** if another pack's button is on the page — each open its own
   press; a small top-left escape leaves without opening). No
   bottom-left button in inline mode.
   - If a pack dropped but there's **no open-pack button on the
     current page**, the big button reads **🎁 Go to deck** instead —
     the deck is where the real button lives, and there the same spot
     becomes 🎁 Open pack.
   - If no open-pack button is found on the deck either, the panel
     says so and lists **every control that was found on the page**
     (copyable diagnostics — forms/inputs/buttons listed first with
   form action path + method and submit values, but never hidden
   field values or marker URLs) instead
     of guessing. Screenshot/copy that and send it over.
   - **Option to not open inline:** uncheck **"Open packs inline"** in
     the sheet's Setup (sent with every queue link as `mfInline`, wins
     when present) or in the userscript's ⚙ settings. Off = previous
     behavior: the bottom-left pack button clicks the deck page's
     open-pack button (a dropped pack's left button reads
     **🎁 Pack — go to deck** when the button isn't on that page);
     right stays back-to-queue.
   - **Pack processing — Tinder swipe deck (v2.12.0, default):** one
     card at a time (next peeking behind), **sorted by value** highest
     first (value = higher of standing bid and market value), progress
     "Card 2/5". Cards **start flipped (face-down)** — tap a card to
     flip it face-up with a flip animation (clicking its flip control
     on your tap); value/bid stay hidden until flipped, and swipes
     don't enable until then. Then swipe the card (it follows your
     finger with JUNK/GIFT/SELL/KEEP stamps): **← junk** (no confirm),
     **↑ gift to your main nation** (sheet Setup main nation, sent as
     `mfmain`; fee = junk value; uses the card's own Gift control/form
     with recipient filled in), **sell →** for the standing bid if the
     bid badge shows one (else it rubber-bands back "No bid"; sell
     still goes through the fresh price + localid confirm below),
     **↓ keep**. Junk/Gift/Sell/Keep buttons under the card work as a
     fallback. Errors return the card with a message; nothing
     auto-retries. Toggle **"Swipe deck"** off in the sheet Setup or
     userscript ⚙ for the grid: pre-flipped cards sorted by value
     with **Junk / Gift / Sell / Keep buttons under each card**.
     (A scaled-down clone of the card face was tried in v2.10.0 and
     rendered black on the phone, so it's gone — these are the real
     card elements, moved not copied.) A small sticky status line at
     the top tracks cards remaining and messages. Each card has:
     - **🗑 Junk** — one tap, **no confirm** (any junk confirmation is
       suppressed/clicked through). Triggers that card's real junk
       control; the card greys out and collapses when done.
     - **Sell @ \<bid\>** — shown only when the card has a **standing
       bid**, read from the **bid badge already on the card**
       (`.deckcard-card-buyers`, shown on pack reveal — the same element
       community scripts read). **No automatic auction-page fetches:**
       script rules cap automatic non-API requests at 10/minute, so
       labeling is pure DOM reading. Badge with a price → "Sell @
       \<price\>"; badge without a price → "Sell (has bid)"; badge
       showing none → "No bid" (disabled); no badge element at all →
       "No bid badge" (disabled, and if that happens for a whole pack
       the status line lists the card classes it saw, for reporting).
       Junk/Keep work either way. Tapping Sell does *not*
       sell yet: it **re-fetches the auction page fresh** for the current
       highest bid and the current **`localid`**, then shows
       **"Sell \<card\> for \<price\>?"** — **✓ Confirm** takes over the
       fixed bottom-right spot; **✕ Cancel** is a small button in the
       confirm box (inline mode) or bottom-left (inline off). Only the
       Confirm tap submits, at exactly the confirmed price, using the
       just-fetched localid and a copy of the auction form's own fields.
       If the price moved since the button rendered, the confirm shows
       the fresh price and that's what's used. Stale-localid/security
       errors and vanished bids are reported with a re-fetch path —
       **nothing is ever auto-retried** (an unclear result locks the
       card as "verify" rather than risking a double-sell).
     - **Keep** — marks the card done without junking/selling.
     While one junk/gift/sell is in flight, every other card's buttons are
     disabled (nothing simultaneous). When all cards are processed the
     status line says so and **⬅ Back to queue** (bottom-right, as always)
     returns. A plain deck listing (no pack just opened) is left alone.
6. **Result page:** if a pack dropped from an issue, the big bottom-right
   button becomes **🎁 Open pack** and clicks the page's own open-pack
   button — or **🎁 Go to deck** if that button isn't on the result page
   (with inline off, the bottom-left button does the same job and right
   stays back-to-queue). Hit Safari's Back
   instead and the sheet's bottom-right button becomes "✓ Done — next", so
   either path resumes.
7. Progress, stats, the queue and any unfinished loading persist in
   localStorage — leave mid-queue or mid-build, come back later, pick up
   where you were; loading resumes on its own.

### Button geometry (identical in both files)

| Button | Position | Size |
|---|---|---|
| The one button (Build/Next/Login/Answer/🎁 Open pack/Back/Confirm) | fixed, `right: 12px + safe-area`, `bottom: 16px + safe-area` | `calc(50vw − 18px)` × `200px`, gold for Open pack |
| Pack (inline OFF only, when one is available) | fixed mirror, `left: 12px + safe-area`, same bottom | same size, gold |

Secondary actions (Skip, Mark done, Reset, Setup, ⚙, dismiss) live elsewhere
on screen and never move or mimic the two thumb buttons. Page content gets
bottom padding so nothing hides behind the huge buttons. Both big buttons
accept **tap or swipe up** (≥48px, mostly vertical, within 1.2s); disabled
states ("Building…") ignore both, and a swipe suppresses its trailing click
so an action can never fire twice.

## Rules compliance (by design)

- **Every restricted action is your gesture:** answering an issue, opening a
  pack, logging in/switching nations, junking a card (your Junk tap), and
  selling a card (your Confirm tap, at the price shown) each require you
  to physically tap or swipe up on a button. The only automatic clicks
  are pack card **flips** (display only, like community Auto Flip
  scripts) and clicking through a junk confirmation your Junk tap
  already authorised. Bid labeling reads the badge already on the card
  (no request at all); the only pack-processing fetches are the ones
  your taps initiate — Sell tap's fresh price/localid fetch and the
  Confirm submit (plus a junk-form submit fallback on your Junk tap if
  a card has no real junk button) — sequential, script-identified,
  one click → one request. That keeps automatic non-API requests at
  zero, inside the 10/minute automatic limit; the sheet's queue
  building is API-only, which the script rules exempt. Nothing simultaneous — other
  buttons disable while one action is in flight. The userscript disables
  other submit buttons on the login screen so a stray tap can't fire a
  second action.
- **Identification:** sheet links and the login form carry
  `script=MobileFarm__by_9003__usedBy_<main>&userclick=<timestamp>`, the same
  convention SCS/Hare use. API queue queries are sequential with rate-limit
  spacing/backoff, same as desktop `issues.py`. Resumed background loading
  is API *reads* only — it never answers, opens, or logs in; those still
  take your tap.
- **Marker-scoped:** the userscript does *nothing* unless the URL carries
  `mobilefarm=1`, so normal browsing is untouched.
- Read the NS scripting rules yourself before use; scripts are used at your
  own risk, same disclaimer as gotIssues.

## Passwords

- **In both places, on purpose.** The sheet needs the password to query
  the API for exact issues/packs; the userscript needs its own copy to
  switch logins (the sheet can't pass it across origins). Enter the shared
  password (+ any per-nation overrides) in the sheet's Setup and once in
  the userscript's ⚙ settings.
- Each copy is stored only on this phone (sheet localStorage; userscript
  storage / nationstates.net localStorage) and sent only to
  nationstates.net — as the API `X-Password` header and in the login form
  you tap to submit. There is no server component at all.
- Caveat: anyone holding your unlocked phone can read them. The sheet's
  **Clear all data** wipes its setup (including its password copy), queue
  and stats; clear the userscript copy in its ⚙ settings.

## Setup on your iPhone

1. **Install the Userscripts app** (free, by Justin Wasack) from the App
   Store: <https://apps.apple.com/app/userscripts/id1463298887>
   Then Settings → Apps → Safari → Extensions → **Userscripts** → enable,
   and allow it on nationstates.net (visit the site, tap the puzzle-piece /
   `aA` menu → Userscripts → Always Allow on This Website).
2. **Add the userscript:** open the Userscripts app, create a new script,
   paste in the whole contents of `ns-mobile-farm.user.js`, save. (Or save
   the file into the app's scripts folder in Files if you prefer.)
3. **Open the sheet** — pick one:
   - **Host it yourself** anywhere static (GitHub Pages on your nswa9002
     account, etc.) and bookmark / Add to Home Screen. Return-to-queue
     links work best this way. Nothing is hosted for you by default.
     ⚠️ The page deliberately does **not** declare itself a standalone
     web app, so a home-screen icon opens in Safari proper — that matters,
     because Safari extensions (the Userscripts app) do **not** run inside
     standalone home-screen web apps. If you added an icon from an older
     version and NationStates pages show no giant buttons, **delete that
     icon**, open the sheet in Safari, and Add to Home Screen again (iOS
     caches the standalone behavior per icon). The sheet detects
     standalone mode and shows a warning banner if it happens.
   - **Open the file locally** (Files app → `index.html`). The queue and
     Next links work, but the userscript's "Back to queue" may not be able
     to navigate from https back to a `file://` page — use Safari's Back
     button and the sheet's "Done — next" prompt instead. localStorage may
     also be less durable for `file://` pages.
4. **First run:** fill in Setup on the sheet (main nation, shared password,
   puppets), Save, Build queue. Tap Next; when the userscript asks, enter
   the same shared password in its ⚙ settings once. Then it's thumb
   bottom-right, tap (or swipe up), tap, tap — the same button opens
   packs too (inline mode — it clicks the page's own open-pack button).

## Known unknowns (not live-tested)

This was written from your desktop gotIssues code + SCS, without hitting
NationStates HTML. Things only a real run on your phone can confirm:

- Whether Safari lets the sheet read `api.cgi` from wherever it's hosted
  (CORS). If blocked, the sheet detects it and falls back to the
  links-only queue automatically.
- Exact NS page markup on mobile/template-none pages (`#loggedin`,
  `data-nname`, `.dilemmapaper`, `.lootboxbutton`) — selectors mirror SCS and
  CompactorRand, and the login detection has fallbacks, but markup drift
  could break a step. The escape hatches (Skip, Back, Mark done) always work.
- The deck page's exact open-pack button markup / reveal shape. The big
  button now does exactly one thing: click the page's own open-pack
  button (`.button.lootboxbutton`, else the "Open Pack" form), outlined and scrolled into
  view so you can see it exists. First check: on a pack stop, is the
  real button outlined at screen center, and does pressing 🎁 Open pack
  (bottom-right) open the pack? If the panel instead says no open-pack
  button was found, send the copyable control list from the panel.
- iOS Userscripts `GM_getValue`/`GM_setValue` support varies by version; the
  script codes defensively and falls back to localStorage either way.
- Pack processing markup (v2.4.0): selectors mirror community scripts
  (`.deckcard-container`, `.deckcard-junk-button`,
  `.deckcard-info-cardlink a`, `.deckcard-card-mv`,
  `.deckcard-card-buyers` bid badge; auction bid rows
  `.cardauctionunmatchedrow-bid .cardprice`; sell form
  `input[name="auction_ask"]` + hidden `localid`). First-pack checks:
  cards pre-flip, rows appear at top, Junk needs no confirm and greys
  the row, Sell shows the standing bid, Confirm shows the fresh price
  and the sale lands (no security/localid error). If a row's name/bid
  looks wrong or Junk shows "no change", note what the page actually
  shows — that's the selector/response wording to fix.

## Tests

`node test-queue.js` — puppet parsing with password overrides, fixture
issues+packs XML parsing, API queue grouping, links-only fallback queue,
streaming append + build-state persistence/resume without duplicates,
URL building, swipe-up threshold logic, pack-processing bid-badge labeling (amount / presence /
none / unknown, no automatic fetches) / auction bid parsing /
localid extraction / sell-form assembly / response classification /
card done-states (fixture HTML), real-button pick priority
(`.button.lootboxbutton` first, then the "Open Pack" form, literal click/submit, our own button never
picked), inline preference resolution / junk-form extraction,
one-button state machine sequence, no-button diagnostics (controls
listed, no field values / marker query leaked), fetch-based opening
fully removed, and
that the fixed-button
geometry strings match between sheet and userscript. No network.
