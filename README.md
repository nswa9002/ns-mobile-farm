# NS Mobile Farm

A mobile (iPhone Safari) version of the desktop gotIssues card-farming flow:
build a queue of every puppet's issues + packs, then tap through it — one giant
button per step, no Enter-spam, no Firefox containers.

Two pieces:

| File | What it is |
|---|---|
| `index.html` | The tap-through sheet. Single self-contained page, no external assets. |
| `ns-mobile-farm.user.js` | Companion userscript for the iOS Safari **Userscripts** extension. Compacts NS pages to giant buttons and handles login switching. |

## How a session flows

1. **Setup (once):** main nation, shared puppet password, puppet list
   (one per line, optional `,password` override — same shape as `puppet.csv`).
   Saved in the sheet's localStorage on your phone.
2. **Build queue:** the sheet asks the NS API (`q=issues+packs`, `X-Password`)
   for each puppet **one at a time, ≥0.7s apart**, honouring rate-limit
   headers — same as `issues.py`. Items are grouped by nation (all its issues,
   then its packs) to minimise login switches.
3. **Tap Next:** opens the item in the same tab. If you're logged in as the
   wrong puppet (or logged out), the userscript shows one giant
   **"Tap to log in as \<nation\>"** button — containerless switching, adapted
   from Kractero's Simple Card Switcher, with your tap replacing the Enter key.
4. **Dilemma page:** compacted to giant option buttons, middle option
   highlighted (like CompactorRand), dismiss reachable at the bottom,
   "Skip — back to queue" top-right. Tap an option to answer.
5. **Result page:** if a pack dropped, giant **🎁 Open pack**; otherwise (and
   after packs) giant **⬅ Back to queue**, which returns to the sheet and
   auto-advances. Hit Safari's Back instead and the sheet asks
   "Done — next / Not yet — reopen", so either path resumes cleanly.
6. Progress, stats (issues answered, packs opened, elapsed, est. remaining)
   and the queue itself persist in localStorage — leave mid-queue, come back
   later, pick up where you were.

## Rules compliance (by design)

- **Every restricted action is your tap:** answering an issue, opening a pack,
  and logging in/switching nations each require you to physically tap a
  button. No timers, no auto-clicks, no background requests, nothing
  simultaneous. The userscript disables other submit buttons on the login
  screen so a stray tap can't fire a second action.
- **Identification:** sheet links and the login form carry
  `script=MobileFarm__by_9003__usedBy_<main>&userclick=<timestamp>`, the same
  convention SCS/Hare use. API calls from the sheet are sequential with
  ≥0.7s spacing and back off on `429`/rate-limit headers.
- **Marker-scoped:** the userscript does *nothing* unless the URL carries
  `mobilefarm=1`, so normal browsing is untouched.
- Read the NS scripting rules yourself before use; scripts are used at your
  own risk, same disclaimer as gotIssues.

## Passwords

- Entered by you, on your phone. Stored only in localStorage (sheet) and
  userscript storage / nationstates.net localStorage (companion script).
- Sent only to nationstates.net: as the API `X-Password` header from the
  sheet, and in the login form you tap to submit.
- Never sent anywhere else — there is no server component at all.
- Caveat: anyone holding your unlocked phone with the sheet open can read
  them. The sheet's **Clear all data** button wipes setup, passwords, queue
  and stats. First time the userscript needs a password it shows a settings
  modal (also reachable via the ⚙ button); enter the same shared password +
  any per-nation overrides there.

## The CORS caveat (read this)

"Build queue" reads the NS API from the sheet page. NationStates does not
send `Access-Control-Allow-Origin`, so **if the sheet is hosted on any other
origin, Safari will almost certainly block reading the API response** (the
custom `X-Password` header also triggers a preflight). The sheet detects
this, stops, and tells you plainly.

Fallback that always works: **Build links-only queue** — no API, no counts;
each puppet contributes its issues page + deck page as queue stops, and you
tap through those (answer what's there, open what's there, Back to queue).
Less precise than the counted queue, zero setup friction.

If you ever host the sheet somewhere that can proxy the API for you (your own
server adding CORS headers), the counted queue works as-is — but then your
passwords would transit that server, which defeats the point unless it's
yours and you trust it. Not recommended; links-only is fine.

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
   - **Open the file locally** (Files app → `index.html`). The queue and
     Next links work, but the userscript's "Back to queue" may not be able
     to navigate from https back to a `file://` page — use Safari's Back
     button and the sheet's "Done — next" prompt instead. localStorage may
     also be less durable for `file://` pages.
4. **First run:** fill in Setup on the sheet, Save, Build queue (or
   links-only). Tap Next; when the userscript asks, enter the shared
   password in its ⚙ settings once. Then it's tap, tap, tap.

## Known unknowns (not live-tested)

This was written from your desktop gotIssues code + SCS, without hitting
NationStates HTML. Things only a real run on your phone can confirm:

- Whether the counted-queue API fetch is CORS-blocked from wherever you host
  the sheet (expected: yes → links-only).
- Exact NS page markup on mobile/template-none pages (`#loggedin`,
  `data-nname`, `.dilemmapaper`, `.lootboxbutton`) — selectors mirror SCS and
  CompactorRand, and the login detection has fallbacks, but markup drift
  could break a step. The escape hatches (Skip, Back, Mark done) always work.
- Whether `open_loot_box` on the deck link opens the pack for the right
  nation when a login switch was needed first (SCS treats it the same way).
- iOS Userscripts `GM_getValue`/`GM_setValue` support varies by version; the
  script codes defensively and falls back to localStorage either way.
- Pack card-flip animations on the deck page are left as NS renders them;
  you tap cards to flip, then Back to queue.

## Tests

`node test-queue.js` — fixture-XML tests for puppet parsing, issues/packs
parsing, queue grouping and URL building. No network.
