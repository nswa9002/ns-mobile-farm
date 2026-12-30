# NS Mobile Farm

A mobile (iPhone Safari) version of the desktop gotIssues card-farming flow:
query the API for every puppet's exact unanswered issues + unopened packs
(like desktop gotIssues), streaming links into the queue as each puppet is
queried — like Hare — so you tap through while the rest load.
**The proceed button is always in the exact same spot** — a full-width
bar across the bottom (120px tall, v3.5.0), same size, on the sheet and on
every NationStates page; page padding reserves its height so it never
covers Keep/Sell. **Tap it, or swipe up
on it** — either gesture fires it (a deliberate ≥48px upward swipe; the
button follows your finger and lights up, and the click after a swipe is
swallowed so it never fires twice). **In inline mode (default) that one
button does everything in sequence** — Next → log in → answer → 🎁 Open
pack → back to queue — same spot, same size, just keep pressing it; there
is no bottom-left button to hunt for. (Inline off restores the old
pack button stacked above the bar.) No Enter-spam, no Firefox containers.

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
2. **Build queue** (big bottom bar): queries `api.cgi`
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
3. **Tap or swipe up on Next** (same bottom bar): opens the stop in the same tab.
   If you're logged in as the wrong puppet (or logged out), the userscript
   puts **"👆 Log in as \<nation\>"** in that exact same bottom bar —
   containerless switching, adapted from Kractero's Simple Card Switcher,
   with your tap replacing the Enter key.
4. **Issues list:** tap an issue; on the dilemma page the options are listed
   above, middle highlighted (like CompactorRand), and the fixed
   bottom-bar **"▶ Answer (highlighted)"** answers with it — or tap a
   different option in the list. Dismiss stays reachable; "Skip" is top-left.
5. **Packs: one button clicks the page's own open-pack button (v2.8.0,
   inline default on).** When a pack is available — a queue pack stop,
   or a pack that just dropped after an issue — the big bottom bar
   itself becomes gold **🎁 Open pack**. The page's real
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
   - **Option to not open inline (v3.1.0):** uncheck **"Open packs
     inline & process"** in the sheet's Setup (sent with every queue
     link as `mfInline`, wins when present) or in the userscript's ⚙
     settings. Off = the bottom-left pack button clicks the deck
     page's open-pack button (a dropped pack's left button reads
     **🎁 Pack — go to deck** when the button isn't on that page) and
     that's it — **no processing**: no flip deck, no Keep/Sell, cards
     stay in the deck, and the right button is immediately
     **⬅ Back to queue** so you move right on.
   - **Pack processing — power-pack reveal (v3.0.0, default):** opening
     a pack feels like a power-pack app. A **burst** ("PACK OPENED",
     particles, haptics), then cards are **dealt one at a time
     face-down** — highest value first — next card peeking
     behind, progress dots + "Card 2/5" + a running kept/sold total.
     **Keep/Sell are never locked** (v3.3.0): name, MV and bid are
     read from the card element **before** flipping and shown right
     away, so you can decide face-down or tap the card to flip it
     (the page's own element; a tap flips it as a normal user tap)
     for the 3D flip, holo shine sweep, and a
     **rarity-colored glow + confetti** on bigger pulls (rare and up;
     legendary/epic get the full celebration). Then **three options, buttons above the card** (v3.6.0):
     - **💎 Keep** (button, or swipe ←) — card flies off to your
       collection, next card is dealt.
     - **🎁 Gift → \<main\>** (button, or swipe ↑) — gifts the card to
       your main nation via the API (`c=giftcard`, fee = junk value;
       main from sheet Setup / ⚙).
     - **Sell @ \<price\>** (button, or swipe →) — price is **MV or the
       standing bid, whichever is higher**, read from the badges
       already on the card (`.deckcard-card-mv` +
       `.deckcard-card-buyers`; **no automatic fetches**, script rules
       cap automatic non-API requests at 10/minute). **No bid badge
       → the button is "🗑 Junk"** (v3.5.0 — even with MV present;
       one tap, no confirm; junk goes through the **API**
       (`c=junkcard` prepare/execute with your ⚙ password, sent only
       to nationstates.net) and falls back to clicking the card's real
       `.deckcard-junk-button` (page ajax junk) if the API call fails
       or no password is saved; swipe-right junks too).
       Tapping Sell does *not* sell yet: it
       **re-fetches the auction page fresh** for the current bid and
       **`localid`**, and **that same Sell button becomes
       "✓ Confirm @ \<price\>"** in the exact same spot (v3.4.0) —
       **Keep becomes "✕ Cancel"** beside it, MV/bid breakdown on the
       card above the buttons; price = max(MV, fresh bid); if MV
       is above the bid the breakdown says the ask
       is at MV and **may not match immediately**. No confirm box, the
       big bottom bar is never borrowed. Only the second tap
       (Confirm, or swipe → again; ✕ Cancel / swipe ← reverts to
       plain Sell) submits, at exactly the confirmed price, with the
       just-fetched localid and a copy of the auction form's fields.
       Fetch failure or a rejected submit reverts the button to Sell.
       Errors/unclear results are reported, **never auto-retried**
       (unclear marks the card "verify", no double-sell risk).
     Processing a card (Keep, Junk, or confirmed Sell) **removes it from
     the list immediately** — deck and grid alike — and the next
     card is ready to go, no extra taps. After the last card only:
     a **summary** (kept X, junked J, sold Y for total,
     asks placed, best card), then **🎁 Open next pack** if another
     is waiting, else **⬅ Back to queue**. Toggle **"Power-pack
     reveal"** off in the sheet Setup or userscript ⚙ for the grid:
     all cards face-up, sorted by value, same **Keep / Gift / Sell** buttons
     above each card. (Real card elements, moved not cloned — a
     scaled clone rendered black on the phone in v2.10.0.)
     While a sell is in flight every other button is disabled
     (nothing simultaneous). A plain deck listing (no pack just
     opened) is left alone.
6. **Result page:** if a pack dropped from an issue, the big bottom bar
   becomes **🎁 Open pack** and clicks the page's own open-pack
   button — or **🎁 Go to deck** if that button isn't on the result page
   (with inline off, the pack button above the bar does the same job
   and the bar stays back-to-queue). Hit Safari's Back
   instead and the sheet's bottom bar becomes "✓ Done — next", so
   either path resumes.
7. Progress, stats, the queue and any unfinished loading persist in
   localStorage — leave mid-queue or mid-build, come back later, pick up
   where you were; loading resumes on its own.

### Button geometry (identical in both files)

| Button | Position | Size |
|---|---|---|
| The one button (Build/Next/Login/Answer/🎁 Open pack/Back) | fixed full-width bar, `left/right: 12px + safe-area`, `bottom: 12px + safe-area` | `calc(100vw − 24px − safe areas)` × `120px`, gold for Open pack |
| Pack (inline OFF only, when one is available) | fixed, stacked above the bar (`bottom: 144px + safe-area`), left | `calc(50vw − 18px)` × `96px`, gold |

Secondary actions (Skip, Mark done, Reset, Setup, ⚙, dismiss) live elsewhere
on screen and never move or mimic the two thumb buttons. Page content gets
bottom padding (bar height + safe area; more while the pack button shows) so nothing hides behind the bar — Keep/Sell always sit above it. Both big buttons
accept **tap or swipe up** (≥48px, mostly vertical, within 1.2s); disabled
states ("Building…") ignore both, and a swipe suppresses its trailing click
so an action can never fire twice.

### Inline sell mode (v3.8.0)

Own toggle in sheet Setup (**Inline sell mode**; userscript ⚙ mirrors it,
sheet wins, sent as `mfSellMode` + `mfSellCfg`). Precedence:
**inline-sell > inline process > open-and-move-on**. Manual Keep/Gift/Sell
processing remains when it's off; inline-off open-and-move-on is unchanged
when both are off.

Flow is all on the big bottom bar: answer → 🎁 Open pack → for each
actionable card (highest value first) the bar shows the next action.
**Two taps fire exactly one sale/gift** (NS rules: manual, sequential,
simultaneity, identified `script`+`userclick`, no automatic fetches —
labels read DOM badges; fetch/prepare only on tap 1):

- Sell: `Sell <name> @ <price> — tap to fetch` → tap 1 fetches the auction
  page fresh (current bid + `localid`) → `✓ Confirm sell @ <price>` →
  tap 2 submits at max(MV, fresh bid) with that localid. If the fresh bid
  no longer meets the rule, nothing submits.
- Gift: `🎁 Gift <name> → <main> — tap to prepare` → tap 1 API
  `giftcard` prepare → `✓ Confirm gift` → tap 2 execute (fee = junk value).
- Non-actionable cards are skipped in labeling and left in the deck.
  Small top-left escapes: **Skip card** (✕ Cancel while confirming) and
  **Manual processing** (drops to Keep/Gift/Sell buttons for this pack).

Per-rarity settings (sheet Setup, persisted, synced to the userscript):

| Rarity | Junk value | Sell default | Gift default (≥ value) |
|---|---|---|---|
| common | 0.01 | any bid marker | 0.02 (2×JV) |
| uncommon | 0.05 | any bid marker | 0.10 |
| rare | 0.10 | any bid marker | 0.20 |
| ultra-rare | 0.20 | any bid marker | 0.40 |
| epic | 0.50 | any bid marker | 1.00 |
| legendary | 1.00 | any bid marker | 2.00 |

Each rarity has Sell on/off + minimum bid, Gift on/off + gift threshold,
and **Always gift** (e.g. all legendary → main; or set epic gift ≥ 2).
Value = max(MV, bid); **gift takes precedence over sell** when its rule
hits. A presence-only bid marker (no price) sells only when the sell
minimum is 0. Sell price basis is fixed: max(MV, bid).

**Results pass back** in the return URL: Back to queue navigates to
`?done=<item>&mfResults=v1.s<sold>.g<gifted>.k<kept>.j<junked>.p<placed>.x<skipped>.t<total cents>`;
the sheet shows a Last pack line and accumulates sold/gifted totals in
the queue stats.

## Rules compliance (by design)

- **Every restricted action is your gesture:** answering an issue, opening a
  pack, logging in/switching nations, and selling a card (your Confirm
  tap on the same Sell button, at the price shown) each require you to physically tap or swipe
  on a button. Card **flips** are your tap too (display only, like
  community Auto Flip scripts). MV/bid labeling reads the badges
  already on the card (no request at all); the only pack-processing
  fetches are the ones your taps initiate — Sell tap's fresh
  bid/localid fetch and the Confirm submit — sequential, script-identified,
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
   on the bottom bar, tap (or swipe up), tap, tap — the same button opens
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
  (bottom bar) open the pack? If the panel instead says no open-pack
  button was found, send the copyable control list from the panel.
- iOS Userscripts `GM_getValue`/`GM_setValue` support varies by version; the
  script codes defensively and falls back to localStorage either way.
- Pack processing markup (v2.4.0): selectors mirror community scripts
  (`.deckcard-container`, `.deckcard-junk-button`,
  `.deckcard-info-cardlink a`, `.deckcard-card-mv`,
  `.deckcard-card-buyers` bid badge; auction bid rows
  `.cardauctionunmatchedrow-bid .cardprice`; sell form
  `input[name="auction_ask"]` + hidden `localid`). First-pack checks:
  burst plays, cards deal face-down one at a time, tap flips with
  glow, Keep/Sell prices read max(MV, bid), Confirm shows the fresh
  price and the sale lands (no security/localid error), summary
  totals look right. If a card's name/MV/bid looks wrong, note what
  the page actually shows — that's the selector to fix.

## Tests

`node test-queue.js` — puppet parsing with password overrides, fixture
issues+packs XML parsing, API queue grouping, links-only fallback queue,
streaming append + build-state persistence/resume without duplicates,
URL building, swipe-up threshold logic, pack-processing bid-badge labeling (amount / presence /
none / unknown, no automatic fetches) / auction bid parsing /
localid extraction / sell-form assembly / response classification /
card done-states (fixture HTML), real-button pick priority
(`.button.lootboxbutton` first, then the "Open Pack" form, literal click/submit, our own button never
picked), inline preference resolution, sell pricing max(MV,bid) / no-bid-junk,
flip state machine, rarity tiers, reveal order, pack summary,
inline-sell thresholds (defaults 2×JV, gift precedence, always-gift,
disabled/below-threshold skips), cfg/results encode-decode,
one-button state machine sequence, no-button diagnostics (controls
listed, no field values / marker query leaked), fetch-based opening
fully removed, and
that the fixed-button
geometry strings match between sheet and userscript. No network.
