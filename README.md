# NS Mobile Farm

## v4.1.0 — junk removed, login loop guard

Junk is gone (Jeremy does not use it): no API junk, no page-junk
fallback. A card with no standing bid now offers **Skip (no bid)**
(card stays in deck) beside Keep; swipe-right on a no-bid card
skips. Gift stays (API giftcard prepare+execute; both requests
carry `script=` and a fresh `userclick=` stamp in the URL).

Login loop guard: logged/target nations are compared canonically
(spaces/underscores/case), the login screen names who you are
logged in as and which password will be used (override/shared +
length, never the value), a returning failed login says it already
tried and did not take (likely wrong password for that puppet),
and a **Skip <puppet> (all its stops)** button escapes the loop.

## v4.0.4 — random puppet check order

Queue building checks puppets in random order: the puppet list is
shuffled when a build starts, and the remaining (unqueried) puppets
are reshuffled on each build resume. The shuffled order is persisted
in the saved build state, so the order checked is the order saved.
Includes the v4.0.3 build Load-failed storm fix below.

## v4.0.3 — build Load-failed storm fix

One page builds at a time under a localStorage lease (other pages
read progress only; navigation aborts the in-flight read and
releases the lease). Retryable build failures (Load failed, 409,
429, 5xx) retry up to twice with backoff and adaptive spacing —
a Load-failed streak widens spacing and pauses the build — and are
not marked queried until they succeed or exhaust. 404 (ceased) and
auth failures are terminal. Failed list is deduped, diagnostics are
compact counts (queried/failed by type, first few names), and
foreign ad/consent errors no longer file as Mobile Farm errors.
Existing v4.0.2 queues heal: retryable failed puppets re-enter.

## v4.0.2 — farm while the queue builds

Next is usable as soon as the first stops arrive. Opening a stop no
longer pauses the build: the userscript keeps querying remaining
puppets in the background on farm pages (API reads only, sequential,
rate-limit spacing), appends stops to the saved queue, refreshes the
next-stop chain, and the progress strip shows `+ loading` until the
build completes. Explicit Pause build in the dock still pauses it.

## v4.0.1 — links-only mode removed

Queue building is API-only in both the userscript dock and the
legacy sheet. The Links only button, links-only queue, and CORS
fallback to issues/deck stops are gone; a blocked API read marks
that puppet failed.

## v4.0.0 — everything in the userscript (migration)

The sheet is **no longer required**. `ns-mobile-farm.user.js` owns
settings (main, shared password, puppet list with optional
`nation,password` overrides, all toggles, sell/gift thresholds),
streaming API queue build (`q=issues+packs`, sequential, spacing,
429 retry), queue state/progress/live-time ETA,
tap stats, and chain navigation — stored in GM/localStorage on the
nationstates.net origin.

**On/off:** a small **Farm OFF / Farm ON** pill is injected on
NationStates pages (never on the card-askbid card). OFF = normal
Safari browsing, no bar/overlays/interference except the pill.
ON = queue dock on normal pages and the usual big-button flow on
farm stops. The toggle persists; legacy sheet links
(`mobilefarm=1`) turn it ON so a run never strands. Turning OFF
reloads with farm markers stripped.

**Migrate:** re-paste v4.1.0, open NationStates, tap Farm ON, open
Settings in the queue dock. Main/password/toggles already in the
userscript carry over; the puppet list must be entered once here
(sheet storage is another origin and cannot be read). Build queue,
then Next. Back-to-queue returns to the userscript dock
(`?mfhome=1`), applying done stops/results once. `index.html`
remains as a legacy/optional sheet and install landing page.

All prior behavior/rules are kept: tap/shake only, request locks,
gift/sell rules (bid below MV never sells), captcha lock, progress
strip, login, issue-answer submitter exemption.


Clean NationStates-themed dark design: deep navy/charcoal surfaces, gold
accents, cream text, serif headings, flat simple controls. Function first —
one large bottom bar, fixed relative to the screen in the same spot and
size on every page and state (it does not move on scroll or swipe),
drives the whole flow. Pack processing shows
only the card name, rarity/value line and action buttons above the card
(plus a small back escape and gear); tap stats live on the sheet and in
the diagnostics panel.

A mobile (iPhone Safari) NationStates card-farming flow: a tap-through
sheet that streams each puppet's exact unanswered issues and unopened
packs into a queue (via the NationStates API), plus a companion
userscript that turns NationStates pages into giant touch buttons.

One full-width bar across the bottom drives everything — Next, log in,
answer, open pack, next puppet — always in the same spot. Tap it or
swipe up on it.

## Files

| File | What it is |
|---|---|
| `index.html` | Legacy/optional sheet + install landing page. Not required since v4.0.1. |
| `ns-mobile-farm.user.js` | All-in-one userscript: Farm ON/OFF toggle, queue dock, settings, build, big-button flow. |
| `card-askbid.user.js` | Standalone one-card ask/bid tapper (card 6271913 S4 only). |
| `card-market-default.user.js` | Opposite-best ask/bid box defaults on all other card pages. |
| `puppet-maker.user.js` | Tap-only puppet founding helper (prefix + number). |
| `test-queue.js` | Local unit tests (`node test-queue.js`, no network). |

## Setup

1. Install the free **Userscripts** app for Safari, enable it for
   nationstates.net, and paste in `ns-mobile-farm.user.js`.
2. Host `index.html` anywhere static (e.g. GitHub Pages) and open it in
   Safari. Do **not** use a standalone home-screen web app — Safari
   extensions don't run inside those. A normal home-screen shortcut
   that opens in Safari is fine.
3. In the sheet's Setup: your main nation, shared puppet password, and
   puppet list (one per line, optional `nation,password` override).
   Enter the same password in the userscript's ⚙ settings: the sheet
   uses its copy for the API queue, the userscript uses its copy for
   login switching and API junk/gift. Each copy is stored only on your
   phone and sent only to nationstates.net. ⚙ settings save to both
   GM storage and localStorage (newest copy wins) and the Save button
   confirms with "Saved ✓"; reopening ⚙ shows "saved ✓" next to the
   main nation/password when they're stored. Inline sell mode is one
   global setting for **all puppets**: toggle it (or edit its knobs) in
   the sheet's Setup — it auto-saves — or in ⚙; whichever you changed
   most recently wins and sticks across every puppet, login switch and
   back-to-queue. The queue header and the bottom bar both show
   "Inline sell ON — all puppets" while it's on. **Auto-flip cards**
   (default on) is the same kind of global setting: toggle it in the
   sheet's Setup (auto-saves) or in ⚙; newest change wins, all puppets.
   **Template none / ultra-light** (default off) is the same kind of
   global setting: every NationStates link carries `template=none`
   (bare template, deck/pack pages included), all images are hidden on
   the sheet and on NationStates, and animations, gradients, shadows,
   burst/particles and stagger delays are off — card name, value,
   bid/MV badges and buttons still show and DOM flip still works.
   Maximum speed, minimum load. Note the bare template may change the
   deck page's open-pack control; if no open-pack button is found, turn
   ultra-light off for pack stops. Form submits we carry get a hidden
   `template=none` field, but NationStates redirects can still drop it
   — the session/buttons survive either way. **Skip queue between
   puppets** (default on) is the same kind of global setting: queue
   links carry the next few stops, so finishing a stop makes the bar
   go straight to the next puppet instead of back to the sheet.
   **Sweep to trigger** (default on) is the same kind of global
   setting: **any swipe/scroll motion anywhere** on the sheet's
   queue page or on a NationStates
   page — page containers, text, form backgrounds, card backgrounds,
   fast flick or slow scroll drag — fires whatever big bar is
   currently showing (log in, answer, open pack, sell fetch, sell
   confirm, gift, next/back, proceed), exactly like tapping it, with
   a flash on the bar. Sweep back the other way without lifting to
   fire the next state (alternating direction, 350ms cooldown), so a
   gentle back-and-forth walks the whole flow without tapping; a
   sweep on the bar itself works too. Only excluded starts: the
   captcha, settings/diagnostics, inputs, and the actual link/button
   itself (issue options included — a sweep starting on an option
   never answers with the highlighted one). Manual pack processing
   keeps its own card swipe (keep/gift/sell/junk); in inline-sell
   the card counts, since the bar is Sell/Gift/Confirm. A locked bar
   (request in flight, captcha unsolved) and transient
   fetching/submitting labels ignore sweeps just like taps. On the
   sheet, sweeps fire Next / Done — next / Resume loading / Build
   fresh (Next during streaming included; the disabled Building…
   bar ignores sweeps), starts inside the Setup card are excluded
   so scrolling Setup never builds a queue, and a "Last sweep"
   status line under the queue records the outcome. The
   **i** diagnostics record the last sweep: fired state or ignored
   reason. Tap still works.
   **Tap anywhere and shake** (both default on, same global
   newest-wins sync: `mfTapAny` / `mfShake`, toggles in sheet Setup
   and ⚙) fire the same current big bar in every state, sharing the
   350ms cooldown and respecting locks/captcha/spent flags. Tap
   anywhere is a short near-stationary tap on a non-interactive
   surface (same exclusions as sweep). Shake uses DeviceMotion.
   **Motion permission cannot be made permanent:** iOS Safari grants
   it per session/origin, only from a user gesture, and websites get
   no lasting grant — leaving Safari means re-arming (a home-screen
   app is not a workaround, userscripts don't run there). So with
   shake **ON**, your first tap after returning to Safari re-arms
   motion automatically, piggybacking that tap (it still fires the
   bar; Safari may show its prompt on that tap). The status line
   reads "motion: tap overlay to enable" until then. With shake **OFF**,
   permission is never requested. **Enable shake** (sheet Setup / ⚙)
   remains as a manual fallback/retry, e.g. after denying.
   The sheet status line and **i** diagnostics record the last
   trigger source (sweep / tap-anywhere / shake / key / wheel /
   scroll / pointer-move).
   **Any input triggers** (default on, `mfAnyInput`, toggles in sheet
   Setup and ⚙, newest change wins) lowers every threshold to the
   smallest human input: 2px touch/pointer movement (continued motion
   refires, no alternating direction needed), scroll of any amount
   right after a human gesture, tap anywhere, any key press, mouse
   wheel, mouse movement, or a small phone motion (~3 m/s² change,
   motion overlay forces the prompt). **Warning: accidental triggers are
   likely** — brushing the screen or shifting the phone can fire
   the bar. Protections are unchanged: captcha, settings/Setup,
   inputs and the actual link/button itself (issue options included)
   are excluded, locked/transient/spent states ignore inputs, and the
   shared 350ms cooldown means one input fires at most one action.
   Programmatic scrolling (e.g. scroll-into-view on page load) never
   fires. Turning it off restores the previous thresholds (48px
   sweep, firm shake only). The sheet status line and
   **i** diagnostics show the any-input mode and last trigger.
   **Floating settings gear** (sheet queue page): a ⚙ fixed at the
   top-right opens Setup as a full-screen overlay. While it's open
   every trigger — sweep, tap anywhere, shake, any-input, on-bar
   swipe — is paused, so editing settings can never fire Next/Build.
   Close with the panel's Close ✕ or by tapping the ⚙ again;
   triggers resume after a 500ms grace so the closing tap itself
   can't fire. The gear tap never triggers.
4. Set your own main nation before sharing/forking: requests identify
   the tool as `MobileFarm_<version>__by_<main>__usedBy_<main>__contact_<repo>`
   with a `userclick` timestamp stamped at tap/submit time, per the NationStates script rules. If you redistribute a
   modified version, update the identification to name yourself as the
   author with a way to contact you.

## How a session flows

1. **Build queue** queries `api.cgi` (`q=issues+packs`) per puppet,
   sequentially with rate-limit spacing. Links stream in as each
   response lands; Next is usable from the first puppet. Tapping Next
   pauses loading, returning to the sheet resumes it — no duplicates.
   If the browser blocks reading the API from the sheet's origin
   (CORS), that puppet is marked failed — use the userscript queue
   dock on NationStates instead.
2. **Next** opens the stop in the same tab. Wrong nation or logged
   out: the bottom bar becomes "Log in as <nation>".
3. **Issues:** options listed, middle highlighted; the bottom bar
   answers with the highlighted option, or tap a different one.
4. **Packs:** the bottom bar becomes "Open pack" and clicks the page's
   own open-pack button/form. Then, depending on mode:
   - **Inline process (default):** cards dealt one at a time, highest
     value first, auto-flipped face-up as shown (tap flips too; grid
     mode auto-flips all shown cards). Buttons above the
     card: Keep, Gift to
     main, and Sell — or Junk when the card has no bid. Sell is at
     the standing bid price, but **bid below MV never sells**: the
     Sell button is disabled ("Bid < MV — no sell"; Keep/Gift still
     work, and it is not junked). Bid equal to MV sells; no MV badge
     sells. Tapping Sell fetches the current
     bid and `localid`, the same button becomes Confirm at that price,
     and only the Confirm tap submits. Junk and gift use the API
     (prepare/execute), with the page's junk button as fallback.
     Processed cards leave the list immediately. Gift is API-only:
     `api.cgi` `c=giftcard` prepare (`X-Password`) then execute
     (token + `X-Pin`), one tap, no page form and no confirm.
   - **Inline sell mode (all puppets):** each offered card auto-flips
     face-up as shown, so you see what you're selling right away; the
     bottom bar offers each actionable card
     by per-rarity knobs (Setup): sell on/off + minimum bid
     (default: any bid marker, sold at the bid price), gift on/off +
     "gift if value over" threshold, always-gift per rarity. Gift
     beats sell. **Bid below MV never sells** — gift rules apply
     first, otherwise the card is skipped (left in the deck); if the
     fresh bid fetched on tap 1 has dropped below MV, the sale
     aborts, nothing submits, and the card is re-evaluated for
     gift/skip. A sale is two taps: tap 1 fetches `localid`, tap 2
     submits. A gift is **one tap**: the pulled card is shown
     face-up with its value, and one tap gifts it via the API only —
     `api.cgi` `c=giftcard` prepare (`X-Password`) then execute
     (token + `X-Pin`) — no page form, no confirm step.

     Default gift knobs (value = max of market value and bid):

     | Rarity | Gift if value over | Always gift |
     |---|---|---|
     | common | 1.00 | no |
     | uncommon | 1.00 | no |
     | rare | 1.00 | no |
     | ultra-rare | 1.00 | no |
     | epic | 1.00 | no |
     | legendary | 1.00 | **yes** |

     Exactly 1.00 does not gift — it sells if it has a bid at or above MV. Saved
     settings from the older defaults (gift at ≥ 2× junk value)
     migrate automatically: knobs you never changed take the new
     defaults, knobs you customized are kept. (A knob deliberately
     set to exactly its old default looks untouched, so it migrates
     too — just set it again if you wanted that value.)
   - **Inline off:** the pack opens and that's it — no processing,
     bottom bar moves right on.
5. **Next puppet / Back to queue:** with skip-queue on (default),
   finishing a stop — issue answered with no pack, last card
   processed/gifted/sold, inline-off pack opened, or a deck with no
   packs — makes the bar **Next: <nation> ▶**, straight to the next
   stop in the chain the sheet sent (`mfChain`, next ~5 stops).
   Login switching is still the first tap at the new puppet; every
   restricted action there is still its own tap. The small top-left
   **⬅ Back to queue** escape is always present. When the chain runs
   out (or skip-queue is off), the bar returns to the sheet, which
   refills the chain on the next Next. Finished stop ids and pack
   results accumulate along the chain (`mfDoneChain` + `mfResults`)
   and the sheet applies each stop and the results exactly once,
   shows the summary, and advances past them. If NationStates drops the
   sheet's URL parameters across a form submit or redirect, the
   userscript keeps the session active for two hours so the flow
   buttons (including Back to queue) still appear.
6. **Tap stats:** every big-bar/action tap on NationStates is counted
   by type — log in, answer, open pack, sell fetch, sell confirm,
   gift, junk, keep, next puppet, back to queue, proceed — both for
   the current session and overall (lifetime on this phone). The
   sheet shows session/overall totals, taps per puppet, taps per
   processed card, and the per-action breakdown (queue panel and
   Setup); the bottom bar carries a small "N session · M overall
   taps" line, and the **i** diagnostics list the breakdown.
   Building a queue starts a new session, as does 30 minutes without
   a tap; **Reset tap session** / **Reset overall tap stats** are in
   Setup. Counts live in the userscript's localStorage and ride back
   to the sheet in the return URL only (`mfTaps` snapshot, merged
   by session id so revisiting a return link never double-counts).
7. **Bar lockout (request-only):** tapping or swiping the big bar
   does **not** lock it, and pages never arrive with a "Loading…"
   lock. The bar locks (greyed "Working…") only once a request
   has actually been dispatched — a fetch sent (sell fetch/submit,
   API gift/junk prepare and execute each lock separately, with the
   bar unlocked in between), a form submit fired (login, issue
   answer, pack open, captcha Proceed), or the page's junk ajax
   clicked — and it unlocks immediately when that response returns
   or errors, or when an in-page completion renders the next state
   (pack complete → Next/Back). Navigation (Next puppet, Back to
   queue, go-to-deck) never locks. Double-taps are stopped by
   per-action spent flags (answered, opening, proceeded, login,
   back/next) instead of a grey lockout. If a dispatched request
   never returns within 15 seconds, a watchdog auto-releases the
   lock and restores the actionable bar (captcha lock exempt; the
   **i** diagnostics count watchdog fires).
9. **Captcha ("Paperwork Inspection"):** if NationStates interposes
   a captcha page, the big bar locks as **Complete captcha
   above** (greyed, taps do nothing) and the captcha is scrolled
   into view. Solve it yourself — the tool never solves or bypasses
   a captcha. Once solved (response token present, captcha checkbox
   checked, or the page's Proceed button enabling), the bar unlocks
   as **▶ Proceed**; your tap clicks the page's own Proceed control
   as-is, markers/session/chain carried across, and the flow resumes
   at the next stop. The small **⬅ Back to queue** escape stays
   available while locked. Proceed merely being enabled from page
   load does not unlock the bar (it may always be enabled, with the
   captcha checked server-side) — if no completion signal is ever
   seen, the page's own Proceed button remains tappable directly.

## Rules compliance

Built to the NationStates script rules:

- Every restricted action (login, issue answer, pack open, sell, junk,
  gift) is initiated by your own tap — nothing auto-clicks, queues, or
  delays an action. Two taps per sale, one tap per gift in inline
  sell mode. The
  one display-only exception is auto-flip (toggleable, default on):
  it sets each shown card face-up directly in the DOM. Real card
  semantics: a div with classes `flipped ready` shows the card
  back, `ready` alone shows the face — so auto-flip removes
  `flipped`, ensures `ready`, and clears any inline styles an
  earlier version forced, letting the page's own CSS render the
  face. No clicks and no requests, so it cannot flip a card back
  down or fire anything. A card you flipped back by hand is never
  re-flipped, and Keep/Sell/Gift buttons are never locked by flip
  state (values are read from the card before flipping). If a card
  still shows backwards, tap **i** and copy the diagnostics: the
  flip section lists the first card's classes/transform before and
  after forcing, which shows what the real markup needs.
- Captchas are never solved, bypassed, or auto-submitted: the bar
  locks until you solve one, and Proceed is your tap on the page's
  own control.
- Actions are sequential (simultaneity rule): card buttons disable
  while one action is in flight, and the big bar locks only while a
  dispatched request is actually in flight.
- Tool-crafted requests identify the tool (`script=` + `userclick=`).
- No automatic page scraping for card values: bid/market-value labels
  come from badges already in the page. Fetches happen only on your
  tap. Queue building uses the API.
- Read the current script rules yourself before use; they can change.

## Troubleshooting

- **No buttons on NationStates pages:** check the Userscripts extension
  is enabled for nationstates.net, and that you opened the sheet in
  Safari (not a standalone home-screen app). Re-paste the latest
  userscript after updating.
- **No open-pack button found:** the panel lists the controls found on
  the page (copyable, no hidden field values). The deck page is where
  the real open-pack control lives.
- **Sell/gift/junk errors:** nothing auto-retries. The status line
  shows the API's own error text when it sends one; tap again to
  re-fetch (sell) or re-gift.
- **Bar doesn't move on after a gift:** fixed in v3.18.0 — gifted
  (and kept/junked) cards weren't being marked processed, so the
  pack never completed. After the last card the bar becomes
  Next puppet / Back to queue.
- **Bar stays locked on a captcha page:** it unlocks on a solved
  signal (token/checkbox/Proceed enabling). If it never unlocks,
  tap the page's own Proceed button directly, then tap **i** and
  copy the diagnostics — the captcha line shows what was detected
  (token present / Proceed found / solved).
- **Back to queue does nothing:** tap the small **i** button under the
  gear — it shows the session branch, queue item, and return target,
  with a Copy button for bug reports. The top-left Back to queue is a
  real link, so it navigates even if a script handler fails.
- **Big bar smaller on issue pages:** dilemma pages use the bare
  template, which has no viewport meta, so iOS scaled the page (and
  the bar) down. The userscript now forces a device-width viewport on
  every active page and locks the bar geometry with `!important`, so
  Answer is the same physical size as Open pack. The **i** panel
  reports the bar's measured size and viewport for bug reports.

Pack cards carry a rarity glow (common subtle, uncommon green, rare blue, ultra-rare purple, epic orange/gold, legendary strong gold pulsing) in manual, inline-sell and grid views; ultra-light mode disables it.

## v3.36.0 — deck-load robustness, bank info removed

Bank/deck-capacity carried-back info was removed entirely (no
`mfBank` param, no post-pack bank API read, no bank panels), and
chain/deck/carry hops no longer carry the `mfTaps` snapshot (tap
stats live in localStorage and ride back only on the final return
to the sheet) — hop URLs are much shorter. The userscript now
shows a boot bar the moment it loads (replaced by the real big
bar, or an error bar with a Back-to-queue link if init throws),
pack-processing failures can't take the bar down, a deck URL that
arrives without a `nation=` segment falls back to the logged-in
nation, and diagnostics show init errors + URL length.

## v3.38.0 — revert of v3.37.0 document-start change

v3.37.0 (document-start injection, extra @match/@include lines,
@inject-into content, href-wide activation parsing) stopped the
script running on any page, so it was reverted wholesale: back to
the v3.36.0 metadata exactly (single
`@match https://www.nationstates.net/*`, `@run-at document-end`)
and immediate boot at document-end, query-string params only.
v3.36.0's bank-info removal, boot/error bar, and deck
nation-fallback stay. Re-paste the userscript fresh (delete the old
entry first if the app cached v3.37 metadata).

## v3.39.0 — NS rules-audit fixes

Discrete gestures only for restricted card actions (open pack / sell /
gift / junk): tap anywhere or a deliberate 48px alternating sweep.
Any-input tiny motion, shake, key, wheel, mouse-move and momentum
scroll fire only non-restricted navigation. Answering an issue is
tap-on-the-bar only (options stay tappable). `script=`/`userclick=`
are stamped at tap/submit time, with version + repo contact in the
ID. No fixed post-tap delay: sell fetch/ask dispatch immediately and
lock the bar plus the page's own restricted controls until the
response fully returns, then unlock for the next press. See
RULES-AUDIT.md.

## v3.40.0 — TDZ fix + shake sensitivity / single-motion rule

Fixes "Cannot access 'mfDisabledPageControls' before initialization"
on issue pages: the declaration (and `mfEscapeLockUntil`) moved
before routing, since early-return branches left later `let`s in
their temporal dead zone when handlers fired.

Shake is now one distinct motion = one action. **Shake sensitivity**
(Low / Medium / High, sheet Setup + ⚙, `mfShakeSens`, newest change
wins) sets how hard the motion must be. After firing, the phone
must come to a near-stop and stay stopped ~0.3s before the next
shake can fire — continuous shaking never refires. That makes a
shake a discrete gesture, so it works for restricted states too
(open pack / sell / gift / junk); answering stays tap-on-bar only.
Any-input mode no longer lowers shake to a tiny motion. Triggers
stay paused while settings are open (editing safety); the
sensitivity setting itself lives in Setup / ⚙.


## v3.42.0 — numeric shake sensitivity

Shake sensitivity is now a number: motion intensity threshold in
m/s², **default 8**, range 1–30 (lower = gentler motion fires),
in sheet Setup + ⚙, global newest-change-wins sync. Old
Low/Medium/High values migrate to 12 / 8 / 5.

## v3.41.0 — shake lockout setting + shake answers issues

Shake lockout (ms the phone must stay stopped after a shake before the
next can fire) is now a setting in sheet Setup and userscript ⚙:
default **300**, range 0–2000, global newest-change-wins sync
(`mfShakeLock`/`mfShakeLockTs` on every queue/chain/deck/carry link).
A single intentional shake (threshold crossing, then stop for the
lockout) now also fires **Answer** on dilemma pages; sweep,
tap-anywhere and any-input remain denied on issues — tap the bar or
shake once.

## v3.43.0 — error visibility

When the script fails and a regular pack shows, the reason is now
recorded: `window.onerror` + `unhandledrejection` are captured from
the first line (only during a Mobile Farm session), the last 10
errors persist in localStorage with message, stack snippet, page
path, branch/reason, version and timestamp. A tiny dot (green =
loaded, red = error) marks that the script ran; the error bar shows
the reason with a **Copy diagnostics** button. The **i** panel lists
the last errors and the branch reason (including why pack processing
didn't start on a deck page). The most recent error also rides the
Back-to-queue return URL as `mfErr` and shows as a dismissible
banner on the queue page.

## v3.44.0 — foreign page errors filtered

The global error capture also catches NationStates' own page JS
(e.g. `n.location.toUpperCase` on the deck page — not our code).
Errors are now classified by stack/filename: Mobile Farm errors
(mf* frames, our file, or our own catch sites) keep the red dot,
error bar, diagnostics and `mfErr` return banner; foreign page
errors are logged separately (`mf_page_errors`, shown in diagnostics
as page errors) and never turn the dot red, replace the bar, or ride
back to the sheet. The deck bar renders regardless of page rejections.

## v3.45.0 — "Load failed" labelled, no unhandled rejections

Safari reports a network failure as an anonymous `TypeError: Load
failed`. Every fetch the userscript dispatches (sell fetch/submit,
API gift/junk prepare/execute) now carries a context label — which
request, which card, which nation — and failures show retry-safe
status text: the card is not marked processed, the bar unlocks when
the request errors, and nothing auto-retries. An execute/submit
"Load failed" may have landed server-side, so that wording says
verify the card before retrying. All async entry points (big bar,
pack button, card Keep/Gift/Sell, card swipe, escape, clipboard,
shake-enable) are guarded, so a rejection can no longer surface as
an anonymous `unhandledrejection`. Error records always carry a
branch: the branch reason syncs to the error capture the moment
routing sets it, with a `pre-route <path>` fallback before routing.

## v3.46.0 — tap big button or shake only; fewer tap stats

Swipe/sweep-to-trigger, tap-anywhere, and any-input triggers are
removed, toggles included, on the sheet and in the userscript.
The only inputs that fire the big bar are tapping the big button
itself or motion mode (one discrete shake, sensitivity + stop
lockout). Stale `mfSweep`/`mfTapAny`/`mfAnyInput` params and saved
prefs are ignored. Manual pack-processing card swipe
(keep/gift/sell/junk) is unchanged — that is a card gesture, not
an advance trigger. Junk, Keep and Proceed are also removed from
tap-stats tracking and display (encoding v2; v1 snapshots still
decode, dropping those three counts).

## v3.51.0 — live-time ETA + progress on every page

A progress strip now sits directly above the big button on every
page that has one — the sheet (setup and queue) and every
NationStates state (login, dilemma, deck/pack, captcha, result,
next/back): handled/total stops, percent, a progress bar, live
time, and estimated remaining time. The estimate tracks **live
time only** — foreground page time with recent activity. Time in
the background, away from the farm, or idle past the activity
window does not count, and neither does total elapsed since the
queue was built; ETA is live time per handled stop times stops
left (plus "+ loading" while the queue is still streaming). The
snapshot rides between sheet and NationStates in `mfProg` and is
stored on each origin, so chain hops and form submits keep it.
Re-paste the farm userscript; refresh the sheet.

## v3.50.0 — page-junk false "Junked" fix

The page-junk fallback (no password / missing card id, or API
junk failed) could declare "Junked" and unlock about 120ms
after the tap, while the page ajax was still in flight — and
even if it went on to fail. The lock disabled the page's junk
button, and the settle check treated that disabled state as
the page confirming the junk: it was reading our own lock.
The junk button is now exempt from the lock's disabling
(pointer-events off instead, restored if no change shows),
settled means the page actually changed/removed the card, and
a confirm-dialog button is clicked at most once. Re-paste the
farm userscript; refresh the sheet.

## v3.49.0 — issue answer "invalid choice" fix

Answering an issue could reply "invalid choice" and not answer.
The submit-time lock disabled every form button — including the
chosen option — but the browser builds the form entry list after
submit handlers run and excludes disabled controls, so the
choice name=value was dropped. The lock now exempts the
submitter (spent flag + pointer-events stop a second answer),
option taps no longer disable the other options, the enact
form's action path is never rewritten, and no hidden inputs are
added to it: the page's own form submits exactly as a native
tap. Diagnostics (i) gain a dilemma line naming each option's
name=value, type, and form method/action. Re-paste the farm
userscript; refresh the sheet.

## v3.48.0 — dead login tap fix

With shake on but motion unarmed, the "Tap to enable motion" overlay
sat invisibly under the opaque login screen and the bar click gate
silently swallowed the Log in tap. The overlay now never shows on
the login screen, the login submit is never blocked by the overlay
or its grace window, stale lock/grace clear when login shows, and a
blocked tap shows its reason on the login status line ("Logging in
as …" on submit). Diagnostics gain a login present/disabled/spent +
overlay/grace line. Re-paste the farm userscript; refresh the sheet.

## v3.47.0 — card ask/bid script; farm excluded there

`card-askbid.user.js` is a separate standalone userscript that matches
**only** card 6271913 season 4
(`page=deck/card=6271913/season=4`, including nation/template
variants). Mobile Farm explicitly does not trigger on that page
(`@exclude` plus a runtime activation gate).

Install it as its own script in the Userscripts app alongside Mobile
Farm. On that card page: ⚙ opens settings — mode (**Ask**/**Bid**),
price, and number to add — persisted on the phone. The big bottom
button reads e.g. "Add Ask @ 1.20 (3 left)". Each tap fills the
page's own price box (`auction_ask`/`auction_bid`) with the settings
price and literally clicks the page's own submit button — ask:
**"Submit offer to sell"**, bid: **"Submit Bid to Buy"** — so the
submission goes through NationStates' own pathway with its form and
`localid` untouched. The found box and button are outlined in gold
and named in the status line; if neither is found, the status line
lists every input/button label on the page for reporting. A pending
record is saved before the click, so when the click navigates/reloads
the count drops exactly once on return (an error page does not
count; an unclear result counts once, never overshoots, never
auto-retries). `script=`/`userclick=` are stamped on the form at tap
time. Nothing ever auto-submits. (Card script v1.1.0; the v1.0.0
fetch-the-form approach did not place the bid/ask.)

### Card ask/bid v1.2.0 — shake motion + hard lock

Shake motion from Mobile Farm: ⚙ settings for shake on/off,
sensitivity number (default **8**, lower = gentler) and lockout/stop
time (default **300ms**). "Tap to enable motion" overlay appears when
iOS needs a permission tap (that tap submits nothing); Enable motion
button also in ⚙. One distinct shake = one ask/bid; phone must come
to a near-stop for the lockout before the next shake. **Hard lock:**
tap and shake are both ignored while a request is in flight or a
pending submit is unresolved — the next request never sends until
the last one has fully returned (reload resolved, or in-page
success/error detected). Silence never unlocks; status shows
"Waiting — last request has not returned yet." Resetting in ⚙ is the
manual escape if a page never responds.

### Card ask/bid v1.3.0 — Transfer mode

Third mode in ⚙: **Transfer**. Settings: main nation (default
**9005**), puppet list (one per line), shared password, and optional
per-nation password overrides (`nation=password` per line) — all stored
only on the phone. The script still matches **only** this card page;
login posts from the card page itself, and Mobile Farm stays excluded
there.

Tap **Start transfer scan** and the API phase runs with a progress bar
and log, no taps needed: it reads the card's owners
(`q=card+owners`), intersects your puppets, and gifts **every copy**
each puppet owns back to main via API `c=giftcard`
prepare+execute, sequentially with rate spacing. It then counts cards
available on main, checks puppet banks in random order
(`q=cards+info`), and queues bids at **10**: a puppet with bank over
11 gets `floor((bank - 1) / 10)` bids (15 → 1, 30 → 2), always
keeping at least 1 bank. Total queued bids are capped at the number
of cards available on main.

Then it is tap/shake-through, one restricted action per gesture and
never sending the next until the last returned: **Log in as
\<puppet\>** → **Bid 10 as \<puppet\>** (page's own "Submit Bid to
Buy") for each queued bid, then **Log in as main** → **Ask 10**
(page's own "Submit offer to sell") for as many asks as bids placed.
State persists across reloads; ⚙ has skip-current and
cancel/reset, plus the transfer log. A rejected bid/ask does not
count — retry it or skip it (skipping reduces the final ask count to
bids actually placed). If the API phase is interrupted, **Resume
transfer scan** rescans owners/decks first so copies are not
double-gifted.

### Card ask/bid v1.4.0 — only relevant settings per mode

⚙ now shows only the settings for the selected mode (mode selector
always visible; switching it updates the panel immediately, before
saving): **Ask/Bid** show price, number to add, and Motion;
**Transfer** shows main nation, puppets, passwords, skip/reset/log,
and Motion. Hidden fields keep their values, so saving in one mode
never wipes another mode's settings.

### Card ask/bid v1.5.0 — bank scan stops early

Transfer mode's bank scan now stops as soon as the bid capacity found
so far covers every card available on main — remaining puppets are not
checked. The transfer log says how many were left unchecked, and the
bid-queue line shows banks checked out of the puppet total.


### Card ask/bid v1.6.0 — tap-only transfer start, card-count detection

Transfer can only be **started/resumed (and logged in) with a tap** on
the big button — shake never starts the API scan; it only fires the
bid/ask steps once the transfer is running.

Card-count detection is more tolerant and self-diagnosing: owners
parsing accepts OWNER blocks (text, NATION/NAME child, or
nation/name/id attributes, several copy-count spellings), NATION
blocks, and bare comma/space lists, and reads `NUM_OWNERS`; deck
parsing accepts CARDID/CARD_ID/ID/DBID as child or attribute, a
missing SEASON, and several copy-count spellings. The transfer log
shows raw diagnostics per source (owners entries / NUM_OWNERS /
parsed nations+copies, deck entries / id+season matches / copies,
response tags) so a missed count can be reported exactly. When deck
and owners counts disagree the larger is used and the disagreement is
logged; if the owners list names no puppets, every puppet is
deck-scanned instead of giving up.

### Card ask/bid v1.7.0 — owners endpoint is the count source

Transfer counts come from the card owners endpoint
(`q=card+owners`) first: puppet copies to gift and copies already
on the main nation (whatever is set in ⚙, default **9005**) are
read from owners before gifting, and main is recounted from owners
again after gifting — the log shows both counts. Deck scans
(`q=cards+deck`) now run only as a fallback when the owners result
is missing or zero; a nation absent from a usable owners list owns
zero and is not deck-scanned.


### Card ask/bid v1.8.0 — running totals on the loading bar

The transfer loading bar now shows running totals under the progress
label, updated live through the API phase: cards on main, gifted so
far, bid capacity found vs needed (= cards on main), banks checked
out of the puppet total, and bids queued once the queue is built.

Puppet banks come from the NationStates API, not the page: one
`q=cards+info` read per puppet (`nation=<puppet>`), reading the
`<BANK>` value from the cards INFO shard. No password is needed for
that bank read. The transfer log states this source at the start of
the bank scan.

### Card ask/bid v1.9.0 — bank endpoint fix

Bank reads were using the wrong API form. Compared against Gold
Retriever's endpoint, requests now use the NationStates form
`api.cgi?q=cards+info;nationname=<puppet>`: semicolon separators,
`nationname=` (not `nation=`), and the `+` shard separator left
unencoded (URLSearchParams was turning it into `%2B`). Deck and owners reads use the same form; gift commands were
switched too in v1.9.0, which broke them (see v1.11.0). If a bank
still can't be read, the log shows the response tags, length, and
any API error.

### Card ask/bid v1.10.0 — error handling

The script no longer crashes silently. Global `error` /
`unhandledrejection` capture is installed before init, init itself is
guarded (a failure shows an error bar with tap-to-reload instead of a
plain page), and every tap/settings/motion handler is wrapped so a
throw becomes a labelled status. Foreign page errors are logged
separately and never replace the controls. Corrupt saved transfer
state is healed on load instead of killing startup.

In the transfer API phase, per-puppet failures continue instead of
aborting the run: an owners read failure falls back to deck scans, a
gift failure is recorded and the next puppet is tried (an execute
failure "may have landed" — it is never auto-retried, and Resume
rescans owners first), and a bank read failure skips that puppet.
State (gifted count, totals, log, failures) is preserved across
errors, and the bar/status always shows the error plus the next step
(retry-safe vs may-have-landed). ⚙ has **Copy diagnostics**
(version, path, mode/phase, recent errors, transfer log — no
passwords) for reporting a repeat failure.


### Card ask/bid v1.11.0 — gift command fix

Transfer gifting failed with `gift prepare HTTP 400`. The v1.9.0
endpoint change had also switched gift commands to `nationname=`
with semicolon encoding, but commands take the farm script's
working shape: `nation=<puppet>`, `c=giftcard`, `cardid`, `season`,
`to=<main>`, `mode=prepare`/`execute` (plus `token` on execute),
URLSearchParams-encoded in both the URL query (after
`script=`/`userclick=`) and the POST body, with `X-Password` on
prepare and `X-Pin` on execute. Reads (bank/deck/owners) keep
`nationname=`. A failed gift now logs the response error/body
snippet after the HTTP status, so the next failure says why.


### Card ask/bid v1.12.0 — gift deep review

Gifting still failed after v1.11.0, so the gift request was
diffed line by line against the farm script's proven gift. The
request itself was already identical (params, order, encoding,
headers, token handling, spacing). What differed was context:
the farm gifts the nation the browser is logged in as, while
transfer gifts puppets that are not logged in — with the
logged-in nation's session cookie riding along. Commands now
send `credentials: 'omit'`; API command auth is the
`X-Password`/`X-Pin` header for the nation named in `nation=`,
which is how server-side tools gift with no session at all.
The script ID also gained the farm's `__by_<main>__usedBy_<main>`
segment, and the transfer settings inputs got
`autocapitalize="none"`/autocorrect-off (the farm's overrides box
already had it; iOS could otherwise mangle an override
password). Every gift now logs a preflight line (nation, to,
cardid, season, param names, password source + length only,
logged-in nation) and failures log the full API error body plus
a plain-language hint (password / bank-vs-fee / not-owned /
recipient), so a repeat failure identifies itself.


### Card ask/bid v1.13.0 — X-Pin reuse per puppet

Transfer gifting now authenticates per puppet the way the API
expects for repeated commands: the **first** gift prepare for a
puppet sends `X-Password` and captures the returned `X-Pin`;
**every request after that for the same puppet — prepare and
execute alike — uses the cached `X-Pin`** and does not resend
the password. A fresher `X-Pin` returned by any response
replaces the cached one. The cache is **in memory only** (never
written to storage, transfer state, or diagnostics), so a page
reload starts each puppet back on password auth. If a cached
pin is rejected as an auth failure (401/403 or password/pin
wording in the API error), it is cleared and that prepare is
refreshed **once** with the password — prepare has landed
nothing, so the retry is safe; an execute is never auto-retried
(its cached pin is cleared so the next gift re-auths). A bare
HTTP 400 with no auth wording does not trigger a refresh. The
preflight log line now shows `auth=password` or `auth=pin
(cached X-Pin, password not sent)`, and each successful gift
logs `gift auth <puppet>: prepare=… execute=pin` — method only,
never the password or pin value.

### Card ask/bid v1.14.0 — bid capacity after gifts

Transfer phase order is now explicit and logged: **owners → gifts →
owners recount on main → bank scan/bid capacity → bid queue**. Puppet
banks are not read, bid-needed/capacity totals are not created, and no
bid queue is built until the gift phase has finished and main has
been recounted from the owners endpoint — so gift fees are already
reflected in the banks the capacity is created from. Starting or
resuming a transfer clears any stale queue/capacity from a previous
run first.

## Card market default v1.1.0 — opposite-best box defaults

`card-market-default.user.js` is a small standalone userscript for
every card page **except** the transfer card 6271913 season 4
(`@exclude` plus a runtime guard; that page belongs to
`card-askbid.user.js`). Install it as its own script in the
Userscripts app.

On a card page it reads the page's own market table (unmatched
bid/ask rows) and market value from the **"Market Value
(estimated)"** row, then defaults the boxes to the opposite
best: the **ask box gets the highest current bid** and the
**bid box gets the lowest current ask**. The page's own initial
box values are overwritten once on load (v1.0.0 left pre-filled
boxes alone, so nothing filled, and its MV parser missed the
"(estimated)" row); anything you type after that is never
overwritten. A box whose value is **below market value is
highlighted red** (border + background), updating live as you
edit; at or above MV the highlight clears. A small status chip
at the bottom shows the MV and its source, high bid, low ask,
each box's name and page value, and what filled or why not, so
a missed read is reportable. It never submits anything and
makes no API calls.

### Card ask/bid v1.15.0 — motion for login and asks/bids

Shake can trigger transfer login steps and bid/ask steps (ask/bid
modes already could). Starting or resuming the transfer API phase
remains tap-only.

## Puppet Maker Helper v1.1.0 — tap-only founding

`puppet-maker.user.js` is a separate standalone userscript. **Tap
only — no motion input.** ⚙ settings (stored only on the phone):
prefix, current number, password, email, currency, national animal,
motto.

Flow, one big-button tap per page: on `page=create_nation` the tap
presses the page's own **Next** button; on the founding form
(`page=create_nation1`) the tap
fills Name (`prefix` + current number, the "Nation Name..." box),
currency, national animal, motto, email, password and confirm
password, ticks "I agree to the NationStates Terms & Conditions",
and clicks the page's own **Create Nation** button. Nothing submits
on load; a captcha locks the button for you to solve yourself.

The script also runs on the success page: the number counts up
**only** when the landing URL is `nation=<name>?founded=new`, and only once per founding (reloading
that page does not recount). A failed attempt that returns to the
form does not count up and says so. On success the button offers the
next puppet (`prefix` + new number) and links back to
`page=create_nation`. If a field or button is not found, it fills
what it can, does not submit, and lists the fields it saw; ⚙ also
has Copy diagnostics.
