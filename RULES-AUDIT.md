# NationStates Rules Audit — NS Mobile Farm + PuppetState

Date: 2026-12-31. Scope: `ns-mobile-farm/` sheet + userscript (v3.38.0),
`puppet-state-cog/`. No code changed; findings flagged first per Jeremy.

## Sources

- Official forum thread (One-Stop Rules Shop, f=16&t=260044) could not be
  fetched directly from this environment (domain blocked by fetch policy).
  Used its GameFAQs mirror, which states it was accessed from that forum
  thread on **2024-04-25**:
  https://gamefaqs.gamespot.com/webonly/917377-nationstates/faqs/81325/the-one-stop-rules-shop
  Caveat: any rule edits after 2024-04-25 are not captured. A manual check
  of the live thread is recommended before treating this as final.
- API rate limit (50 requests / 30 s, descriptive User-Agent): corroborated
  by multiple current tool docs (search 2026-12-31).
- Community precedent (not rulings): CompactorRand highlighted-option
  answering, Hare JunkDaJunk API junk/gift, gotIssues "human must push a
  button; cannot hold the button down" disclaimer.

## Rules that matter (paraphrase)

1. **API-only tools are exempt** from the HTML Script Rules: "If it's only
   using the NationStates API, you're in the clear." API has its own rules:
   rate limit 50/30s, identify via User-Agent, no evading throttling.
2. **Identification (HTML tools):** every crafted request must identify the
   tool: name + author contact (email/main nation/URL), plus user and
   version if possible; user-initiated requests carry `userclick` = UNIX
   timestamp of when the user initiated (clicked/pressed).
3. **Manual** = immediately responding to user input (mouse click or key
   press), **one click → one request**. Must not queue or delay; a second
   request from one input is automatic.
4. **Prohibited** (script must never perform, even human-initiated):
   creating a nation, **answering/dismissing an issue**, sending a telegram.
   Exception in Modifying Pages: alternate input methods are allowed if
   **each distinct input sequence maps to one unique click location per
   page** (keys 1–4 → answers 1–4 OK; one button that programmatically
   decides which answer to click is not OK).
5. **Restricted** (manual only, non-simultaneous): anything affecting a
   trading card (bid/ask/junk/open pack), posting, moving, endorsing, etc.
6. **Simultaneity:** wait for complete response before next restricted
   action. All-or-nothing: adding one restricted-action button means
   **all** restricted actions on the page (including NS's own buttons)
   must follow simultaneity.
7. **Automatic non-restricted** HTML requests: max 10/minute.
8. Distributing a tool that breaks rules in its primary/default/intended
   manner is itself illegal. Rules are case-by-case; intent matters.

## Findings

### 🔴 Non-compliant / high risk

1. **Any-input continuous motion (default ON).** Continued same-direction
   finger motion refires every 350ms cooldown without lifting; tiny 2px
   movement, scroll, mouse-move, and small shake (~3 m/s²) all fire.
   One continuous gesture therefore produces many requests over time —
   that is not "one click → one request" and resembles holding a button
   down (community guidance explicitly: cannot hold the button down).
   For restricted actions (sell/junk/gift/open pack) and the prohibited
   issue answer, this is the single biggest exposure.
   **Fix:** require a discrete gesture per action: lift/re-press between
   fires, alternating-direction sweep only, no same-direction refire,
   raise thresholds; default any-input OFF for restricted/prohibited
   states (navigation-only is much safer).
2. **One generic trigger for issue answers.** Answering is prohibited for
   scripts; the alternate-input exception requires each distinct input
   sequence to map to one unique click location per page. The big bar /
   sweep / shake / tap-anywhere is the *same* input sequence whose target
   is chosen by program state (highlighted middle option; other pages:
   login/open/sell). Highlighted-middle with options visible follows
   CompactorRand precedent, but stacking state-dependent generic inputs
   (especially shake/any-input) stretches the exception.
   **Fix:** on dilemma pages, only a deliberate tap on the bar (or the
   option itself) answers; disable sweep/shake/any-input/tap-anywhere
   there, or map distinct inputs to distinct options.
3. **Stale `userclick` timestamps.** Queue/chain links and the login form
   action embed `script=`/`userclick=` when the link/form is *built*, not
   when the user taps. Rule: timestamp of when the user initiated.
   **Fix:** stamp at tap/submit time (click handler rewrites href/action).
4. **Spacing delay before manual requests.** `mfSpacedFetch`/`mfApiPost`
   may sleep up to 700ms after the tap before dispatch. Rule: manual
   requests must be performed immediately, not queued/delayed — a delayed
   request is automatic, and automatic restricted actions are illegal.
   (API gift/junk are exempt via API rules; HTML sell fetch/ask submit
   are not.)
   **Fix:** dispatch HTML manual requests immediately on tap; if spacing
   is needed, ignore taps until spacing clears instead of delaying them.

### 🟡 Grey / fix recommended

5. **Simultaneity coverage.** The bar locks during dispatched requests,
   but NS's own restricted buttons on the page (native junk buttons,
   other card controls) generally remain enabled during API gift/junk and
   sell submits (login page does disable all submits). All-or-nothing
   rule says all restricted actions on the page must be covered.
   **Fix:** disable all form submits/card action buttons while any
   restricted request is in flight; re-enable on completion.
6. **Identification incomplete.** `MobileFarm__usedBy_<main>` has tool
   name + user, but no author contact and no version. Rule requires
   author contact; version if possible.
   **Fix:** `MobileFarm_3_38__by_<main>__usedBy_<main>` or add repo URL.
   PuppetState UA ("PuppetState Red cog (JunkDaJunk-style) used by
   <main>") similarly lacks version/contact — API side, lower risk.
7. **Gift/junk one tap = two API requests (prepare+execute).** Under HTML
   rules that would be one click → two requests; via API it falls under
   API rules and matches established JunkDaJunk practice. Compliant in
   practice; keep sequential + spaced (already).
8. **Sell tap 1 auction-page fetch.** Crafted HTML GET, identified,
   manual — non-restricted scrape. Compliant, subject to finding 4 delay.
   No automatic auction fetches for labels (DOM badges) — good; automatic
   HTML scrapes would cap at 10/min.
9. **Login switching.** Crafted login form submitted by user tap;
   auto-filled credentials. Autofill restriction in rules is about
   prohibited items/text boxes for prohibited actions; login is
   non-restricted, SCS precedent. Grey-low. Fix stale userclick (3).
10. **Captcha Proceed click.** User solves captcha; bar clicks page's own
    Proceed only after real completion signal. No solving/bypassing.
    Compliant. Keep any-input disabled on captcha pages (already).
11. **Motion overlay.** Overlay tap only requests iOS motion permission;
    triggers paused while up. Compliant. Note shake-as-trigger itself is
    finding 1/2 territory (is a shake "mouse click or key press"? —
    alternate input methods are contemplated, e.g. voice commands, but
    involuntary/small motion undermines "initiated by user input").
12. **PuppetState JunkDaJunk button.** One Discord click → bulk sequential
    API junk/gift across puppets. API-only, so HTML Script Rules don't
    apply; rate-spaced 0.7s, sequential, descriptive UA. Compliant under
    API rules as written, same basis as Hare JDJ. Residual risk is
    policy/intent, not text. Daily scan: API reads only, spaced —
    compliant. Passwords in Red Config: security issue, not NS rules.

### 🟢 Compliant

- Queue build API reads: sequential, ~0.7s spacing (≈43/30s worst case,
  under 50/30s), 429 retry honoring limits, identified. Note: sheet
  sends `script=`/`userclick=` on API calls — harmless extra ID; API
  User-Agent can't be set from browser, script param is the fallback.
- Pack open: clicks page's own control on user tap; restricted but
  manual + sequential. Compliant (subject to trigger findings 1–2).
- Sell two-tap (fetch, then confirm submit): manual, sequential,
  bid<MV guard is policy, not rules. Compliant modulo finding 4.
- Inline sell/gift selection: program chooses *which card/action the bar
  offers*, user tap executes one action. For restricted actions this is
  the added-button model the rules allow, with simultaneity. Compliant
  modulo findings 1, 5.
- Skip-queue chain: each hop is a user-tapped link; no auto-navigation.
  Compliant modulo stale userclick (3).
- Template=none: site-provided parameter in user-tapped links/forms.
  Compliant.
- Tap stats, diagnostics, auto-flip (DOM class only, no requests),
  rarity glow, settings: page modification / local only. Compliant.
  Auto-flip does not click; values readable pre-flip.
- No nation creation, no telegrams, no forum requests, no RMB posting,
  no endorsement/move/ban automation anywhere. Prohibited list otherwise
  clean.
- No throttling evasion: single IP, spacing, 429 honored.

## Recommended fix order

1. Discrete-gesture-only triggers for answer/restricted states; any-input
   default off there (navigation states can stay loose).
2. Dilemma pages: tap-only answering.
3. Stamp `userclick` at tap time everywhere.
4. No post-tap delay on HTML manual requests (ignore tap instead).
5. Disable all page restricted controls during in-flight requests.
6. Add version + author contact to identification strings.

## Bottom line

Architecture is rules-aware (API where possible, page's own controls,
sequential, identified, captcha respected). The exposure is concentrated
in the newest input layer: any-input/shake continuous triggering and its
use on issue answers. Fixing findings 1–2 removes most risk; 3–6 are
cheap correctness fixes. PuppetState is API-only and compliant as written.

## Fix status — v3.39.0 (2026-12-31)

All six recommended fixes applied: (1) discrete-gesture-only for
answer/restricted states, any-input tiny triggers navigation-only;
(2) dilemma answering tap-on-bar only; (3) `script=`/`userclick=`
stamped at tap/submit time on links/forms/login; (4) no post-tap
fixed delay — sell fetch/ask dispatch immediately, bar + page
restricted controls lock until the response fully returns, then
unlock; (5) page's own restricted controls disabled while a request
is in flight, restored after; (6) identification now carries
version + repo contact + user. Source caveat above stands: verify
against the live forum thread when possible.

## Update — v3.40.0 (2026-12-31)

Shake reworked to a discrete gesture: one distinct motion fires
once, then the phone must come to a near-stop for ~300ms before it
can fire again (sensitivity Low/Medium/High in Setup/⚙). On that
basis shake is allowed for restricted states; issue answering
remains tap-on-bar only. Any-input no longer lowers the shake
threshold.


## Update — v3.41.0 (2026-12-31)

Per Jeremy: shake lockout/stop time is configurable (default 300ms,
0–2000) in Setup + ⚙, and one intentional discrete shake (single
motion crossing the sensitivity threshold, then a full stop for the
lockout before it can fire again) may answer an issue. This keeps the
one-gesture → one-request shape: continuous shaking cannot refire.
Sweep/tap-anywhere/any-input remain denied on dilemma pages; answering
is tap-on-bar or discrete shake only.

## v3.46.0 update

Swipe/sweep, tap-anywhere and any-input triggers removed entirely.
Advance inputs are now only: tap the big button, or one discrete
shake (single motion + stop lockout). This closes the audit's
generic-trigger concerns for answer/restricted states.
