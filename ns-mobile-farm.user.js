// ==UserScript==
// @name         NS Mobile Farm
// @namespace    ns-mobile-farm
// @version      4.0.4
// @description  All-in-one Mobile Farm: Farm ON/OFF toggle on every NationStates page (OFF = normal Safari), userscript-owned queue/settings/progress, one huge fixed button drives everything in inline mode — ONE huge fixed right-side button (tap, swipe up, or any swipe/scroll motion anywhere on the page) drives everything in inline mode — Next, log in, answer, open pack, back to queue. Pack opening feels like a power-pack app: burst, cards dealt one at a time, highest value first, auto-flipped face-up as shown (toggleable, rarity glow); KEEP or SELL never locked — values read from the card before flipping — sell at the standing bid price only when bid >= MV (bid below MV never sells — gift rules or skip; manual Sell disabled) — the Sell button itself becomes Confirm — + localid, disabled with no MV/bid. Optional inline-sell mode: big bar two-tap sells and one-tap gifts pack cards by per-rarity thresholds (gift when value is over 1.00 by default, legendaries always gift, gift beats sell; bid below MV never sells), results pass back to queue. Captcha ("Paperwork Inspection") pages lock the big bar until you solve the captcha yourself, then the bar becomes Proceed and clicks the page's own Proceed control — never solved or bypassed for you. Tap stats count every action tap by type per session and overall (sheet panel + diagnostics). The big bar does NOT lock on tap or on page arrival/navigation; it locks only once a request has actually been dispatched (fetch sent, form submit fired, page ajax clicked) and unlocks immediately when that response returns or errors, with a 15s watchdog auto-release if a dispatched request never returns (captcha lock exempt); per-action spent flags prevent double-taps/double submits without a grey lockout. Skip-queue-between-puppets (default on): after a stop finishes the bar goes straight to the next puppet in the chain, Back to queue stays as the small escape; gift is API c=giftcard prepare+execute in one tap, no page form. Sheet no longer required; legacy sheet links still work and turn Farm ON. Never auto-clicks a restricted action — every login/answer/open/sell is your gesture (card flips are display-only; auto-flip removes the page's "flipped" class (flipped+ready = back showing; ready alone = face showing) in the DOM, display-only, no clicks or requests).
// @match        https://www.nationstates.net/*
// @exclude      https://www.nationstates.net/page=deck/card=6271913/season=4*
// @exclude      https://www.nationstates.net/*/page=deck/card=6271913/season=4*
// @grant        GM_getValue
// @grant        GM_setValue
// @run-at       document-end
// ==/UserScript==

/* Error visibility (v3.47.0): capture errors from the first line, so a
   page that shows a regular pack with no bar still leaves a record.
   Only while a Mobile Farm session is active (sheet link or recent
   active window) — normal browsing is untouched. Global handlers also
   catch the SITE's own page JS (e.g. n.location.toUpperCase on the
   deck page — not our code), so every global error is classified by
   stack/filename: ours (mf* frames / our file / our catch sites)
   persist in mf_errors and surface in the i diagnostics, the error
   bar, and back on the sheet via mfErr; foreign page errors persist
   separately in mf_page_errors for diagnostics only and never turn
   the dot red or replace the bar. */
(function mfInstallErrorCapture() {
  try {
    if (typeof window === 'undefined' || window.__mfErrCapture) return;
    window.__mfErrCapture = true;
    var active = function () {
      try {
        if (/card=6271913\b/.test(location.href) &&
            /season=4\b/.test(location.href)) return false;
        if (/[?&]mobilefarm=/.test(location.search)) return true;
        var at = Number(localStorage.getItem('mf_active_at')) || 0;
        return at > 0 && Date.now() - at <= 2 * 60 * 60 * 1000;
      } catch (e) { return false; }
    };
    /* Ours vs the page's: our own catch sites are always ours; a
       global error is ours only if its stack/filename names our code
       (mf* frames, __mf hooks, our file). No stack at all (the deck
       n.location.toUpperCase rejection) counts as the page's. Keep
       this regex in sync with mfClassifyErrorSource below. */
    var oursRe = /\bmf[A-Z]|__mf|ns-mobile-farm|MobileFarm|showPrimary|showPack|showEscape|installEasyInputs|loadCreds/;
    var classify = function (where, stack, filename) {
      var hay = String(stack || '') + ' ' + String(filename || '');
      if (/fuseplatform|inmobi|cmp2\.js|publift/i.test(hay)) return 'page';
      if (where !== 'window.onerror' && where !== 'unhandledrejection')
        return 'ours';
      return oursRe.test(hay) ? 'ours' : 'page';
    };
    var record = function (where, msg, stack, filename) {
      try {
        if (!active()) return;
        var src = classify(where, stack, filename);
        var key = src === 'ours' ? 'mf_errors' : 'mf_page_errors';
        var list = [];
        try { list = JSON.parse(localStorage.getItem(key) || '[]'); } catch (e) {}
        if (!Array.isArray(list)) list = [];
        var rec = { t: Date.now(), v: '4.0.4', src: src,
          where: String(where || 'error').slice(0, 40),
          msg: String(msg || 'unknown error').slice(0, 300),
          stack: String(stack || '').split('\n').slice(0, 4).join('\n').slice(0, 500),
          path: String(location.pathname || '').slice(0, 120),
          branch: String(window.__mfBranchReason ||
            ('pre-route ' + (location.pathname || ''))).slice(0, 40) };
        var last = list[list.length - 1];
        if (last && last.msg === rec.msg && last.where === rec.where)
          { last.t = rec.t; last.n = (last.n || 1) + 1; }
        else list.push(rec);
        localStorage.setItem(key, JSON.stringify(list.slice(-10)));
        if (src === 'ours' && typeof window.__mfOnError === 'function')
          window.__mfOnError(rec);
      } catch (e) { /* never throw from the error handler */ }
    };
    window.__mfRecordError = record;
    window.addEventListener('error', function (ev) {
      record('window.onerror', ev && ev.message,
        ev && ev.error && ev.error.stack, ev && ev.filename);
    });
    window.addEventListener('unhandledrejection', function (ev) {
      var reason = ev && ev.reason;
      record('unhandledrejection',
        reason && reason.message || reason,
        reason && reason.stack);
    });
  } catch (e) { /* capture is best-effort */ }
})();

'use strict';

/* ---- pure pack-control helpers (unit-tested in test-queue.js) ----
   Use the ON-PAGE open pack button itself. The giant button
   literally clicks the page's real open-pack button — no fetch, no
   constructed URL, no form copying. Candidates are plain descriptors
   gathered from the DOM; picking is pure so the priority order can be
   tested without a browser. */
function mfPickOpenPack(cands) {
  const usable = (c) => c && !c.disabled && !c.hidden && !c.isOurs
    && (c.tag !== 'INPUT' || ['submit', 'button', 'image'].includes(
      String(c.type || 'submit').toLowerCase()));
  const list = (cands || []).filter(usable);
  const hasClass = (c, name) =>
    new RegExp('(^|\\s)' + name + '(\\s|$)').test(c.className || '');
  /* (a) the page's real open-pack button: .button.lootboxbutton first,
     then any .lootboxbutton. Kind is always 'click' — we literally
     click the element and let the page do whatever it does. */
  for (const c of list) {
    if (c.tag !== 'FORM' && hasClass(c, 'button') && hasClass(c, 'lootboxbutton')) {
      return { kind: 'click', cand: c };
    }
  }
  for (const c of list) {
    if (c.tag !== 'FORM' && hasClass(c, 'lootboxbutton')) {
      return { kind: 'click', cand: c };
    }
  }
  /* (b) FORM whose text/submit label says "Open Pack" or whose action
     is the open URL — the user's deck (a puppet) has exactly this and no
     .lootboxbutton at all. Kind 'form': its own submit control is
     clicked, else the form itself is submitted as-is. */
  for (const c of list) {
    if (c.tag !== 'FORM') continue;
    const label = ((c.text || '') + ' ' + (c.value || '')).toLowerCase();
    if (/open\s*pack/.test(label) || /open_loot_box/.test(c.formAction || '')) {
      return { kind: 'form', cand: c };
    }
  }
  /* (c) link whose href is the open URL — still just clicked */
  for (const c of list) {
    if (c.tag === 'A' && /open_loot_box/.test(c.href || '')) return { kind: 'click', cand: c };
  }
  /* (d) class/id/name mentions loot/pack */
  for (const c of list) {
    if (c.tag === 'FORM') continue;
    const attrs = ((c.className || '') + ' ' + (c.id || '') + ' ' + (c.name || '')).toLowerCase();
    if (/(open|loot|pack)/.test(attrs) && /(loot|pack)/.test(attrs)) {
      return { kind: 'click', cand: c };
    }
  }
  /* (e) visible text says open + pack/loot */
  for (const c of list) {
    if (c.tag === 'FORM') continue;
    const text = ((c.text || '') + ' ' + (c.value || '')).toLowerCase();
    if (/\bopen\b/.test(text) && /(pack|loot)/.test(text)) {
      return { kind: 'click', cand: c };
    }
  }
  return null;
}

/* Does the deck page text indicate unopened packs exist? Defensive:
   "You have no unopened packs" must NOT count. */
function mfDeckIndicatesPacks(text) {
  const t = String(text || '').toLowerCase();
  if (/no unopened packs?/.test(t) || /0\s+unopened/.test(t)) return false;
  if (/[1-9]\d*\s+unopened/.test(t)) return true;
  if (/unopened packs?/.test(t)) return true;
  if (/packs?\s+(available|waiting|to open)/.test(t)) return true;
  return false;
}

/* Add our markers to a URL without breaking existing params, and never
   duplicate a marker that's already there. extra: {k: v} raw values. */
function mfWithMarkers(href, extra) {
  let u;
  try { u = new URL(href, 'https://www.nationstates.net/'); }
  catch (e) { return href; }
  for (const k of Object.keys(extra || {})) {
    if (!u.searchParams.has(k)) u.searchParams.set(k, extra[k]);
  }
  return u.href;
}

/* ---- pure pack-processing helpers (unit-tested in test-queue.js) ----
   Bid/localid/form extraction works on fetched auction-page HTML as text,
   so it can be tested against fixtures without a browser. */

/* "12.34" / "1,234.50" / "¤12.34" -> 12.34 ; junk -> null */
function mfParsePrice(text) {
  if (text == null) return null;
  const m = String(text).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = parseFloat(m[0]);
  return Number.isFinite(n) ? n : null;
}
function mfFormatPrice(n) {
  if (n == null || !Number.isFinite(n)) return '';
  return (Math.round(n * 100) / 100).toFixed(2);
}


/* Standing-bid badge already on the card element (pack reveal only).
   Community scripts (RCES Junk Confirmation Changer, Kractero pack
   autoclosers) read .deckcard-card-buyers textContent — e.g.
   "Buyers: 1.23" — noting MV/bid are only displayed when opening a
   pack. Reading the badge means NO automatic auction-page fetches
   (script rules: automatic non-API requests are limited to 10/min);
   the Sell tap still fetches fresh bid+localid manually.
   Candidates are plain descriptors {className,id,title,ariaLabel,text}.
   Returns {kind:'amount'|'presence'|'none'|'unknown', amount, source}:
   amount = badge carries a price; presence = badge says bid, no price;
   none = badge element present but zero/none; unknown = no badge found. */
function mfBidBadgeAmount(text) {
  const t = String(text || '');
  /* price is after the colon in "Buyers: 1.23"; without a colon take
     the LAST number so "3 buyers @ 1.23" doesn't become 31.23 */
  const tail = t.includes(':') ? t.slice(t.lastIndexOf(':') + 1) : t;
  const nums = tail.replace(/,/g, '').match(/\d+(?:\.\d+)?/g);
  if (!nums || !nums.length) return null;
  const n = parseFloat(nums[nums.length - 1]);
  return Number.isFinite(n) ? n : null;
}
function mfBidBadge(cands) {
  const list = (cands || []).filter(Boolean);
  const cls = (c) => String(c.className || '');
  const hasClass = (c, name) =>
    new RegExp('(^|\\s)' + name + '(\\s|$)').test(cls(c));
  const judge = (c, source) => {
    const text = [c.text, c.title, c.ariaLabel].filter(Boolean).join(' ');
    if (/\b(no|none|0)\s*(buyers?|bids?)\b/i.test(text)
        && mfBidBadgeAmount(text) == null) {
      return { kind: 'none', amount: null, source };
    }
    const amount = mfBidBadgeAmount(text);
    if (amount != null && amount > 0) return { kind: 'amount', amount, source };
    if (amount === 0) return { kind: 'none', amount: null, source };
    return { kind: 'presence', amount: null, source };
  };
  /* (a) the real badge: .deckcard-card-buyers */
  for (const c of list) {
    if (hasClass(c, 'deckcard-card-buyers')) return judge(c, 'deckcard-card-buyers');
  }
  /* (b) any element whose class/id mentions bid/buyers (not the junk
     button, not auction form fields) */
  for (const c of list) {
    const ident = cls(c) + ' ' + String(c.id || '');
    if (/(bid|buyers?)/i.test(ident)
        && !/junk|auction|button/i.test(ident)) return judge(c, 'bid-class');
  }
  /* (c) badge/title/aria text mentioning a bid */
  for (const c of list) {
    const text = [c.title, c.ariaLabel].filter(Boolean).join(' ');
    if (/\bbid\b/i.test(text)) return judge(c, 'bid-title');
    if (hasClass(c, 'badge') && /\bbid\b/i.test(String(c.text || ''))) {
      return judge(c, 'bid-badge-text');
    }
  }
  return { kind: 'unknown', amount: null, source: null };
}
/* Sell pricing: with a standing bid, sell AT THE BID PRICE, but
   ONLY when bid >= MV (or there is no MV badge). Bid below MV never
   sells: action 'blocked', button disabled "Bid < MV — no sell"
   (gift rules / skip / keep instead; NOT junk). Equal bid = MV sells.
   NO bid badge -> the button is Junk instead — even when MV is
   present, and even with neither MV nor bid. Label always says Junk,
   one tap, no confirm, so it is never a surprise.
   mv: number|null (from .deckcard-card-mv); badge: mfBidBadge result;
   freshBid: number|null|undefined from the Sell-tap auction fetch
   (undefined = not fetched yet; null = fetched, no bid anymore).
   Presence badge (bid exists, price unknown) can start a sell: the
   fresh fetch resolves the price and the bid<MV rule is rechecked
   before Confirm is ever offered. */
function mfSellPricing(mv, badge, freshBid) {
  const mvN = (mv != null && Number.isFinite(mv) && mv > 0) ? mv : null;
  let bidN = null, hasBid = false;
  if (freshBid !== undefined) {
    bidN = (freshBid != null && freshBid > 0) ? freshBid : null;
    hasBid = bidN != null;
  } else if (badge && badge.kind === 'amount' && badge.amount > 0) {
    bidN = badge.amount; hasBid = true;
  } else if (badge && badge.kind === 'presence') {
    hasBid = true;
  }
  const belowMv = hasBid && bidN != null && mvN != null && bidN < mvN;
  const canSell = hasBid && !belowMv;
  const action = belowMv ? 'blocked' : hasBid ? 'sell' : 'junk';
  const price = canSell ? bidN : null;
  const source = price != null ? 'bid' : 'none';
  const note = belowMv
    ? 'Bid ' + mfFormatPrice(bidN) + ' is below MV ' + mfFormatPrice(mvN)
      + ' — never sell; gift rules or skip'
    : !hasBid ? 'No standing bid — junk it'
    : price == null ? 'Standing bid — price fetched on Sell tap'
    : 'Matches the standing bid';
  return { canSell, action, price, source, mv: mvN, bid: bidN, hasBid,
    belowMv, note,
    label: belowMv ? 'Bid < MV — no sell'
      : !hasBid ? 'Junk'
      : price != null ? 'Sell @ ' + mfFormatPrice(price) : 'Sell (has bid)' };
}
function mfSellButtonState(badge, hasAuctionUrl, mv) {
  const pr = mfSellPricing(mv, badge);
  /* Junk needs no auction link — the page's ajax junk button does it. */
  if (pr.action === 'junk') return { label: pr.label, enabled: true, action: 'junk', pricing: pr };
  if (pr.action === 'blocked') return { label: pr.label, enabled: false, action: 'blocked', pricing: pr };
  if (!hasAuctionUrl) return { label: 'No card link', enabled: false, action: 'sell', pricing: pr };
  return { label: pr.label, enabled: true, action: 'sell', pricing: pr };
}

/* Highest standing bid from auction-page HTML: bid rows are
   .cardauctionunmatchedrow-bid containing a .cardprice (community
   keybinds scripts read the last row as highest; taking the max of all
   bid-row prices is equivalent when sorted and safer when not). */
function mfHighestBidFromHtml(html) {
  const s = String(html || '');
  const prices = [];
  const rowRe = /cardauctionunmatchedrow-bid/g;
  let m;
  const starts = [];
  while ((m = rowRe.exec(s)) !== null) starts.push(m.index);
  for (let i = 0; i < starts.length; i++) {
    const slice = s.slice(starts[i], i + 1 < starts.length ? starts[i + 1] : starts[i] + 4000);
    const pm = slice.match(/cardprice[^>]*>([^<]+)</);
    if (pm) {
      const p = mfParsePrice(pm[1]);
      if (p != null && p > 0) prices.push(p);
    }
  }
  return prices.length ? Math.max.apply(null, prices) : null;
}

function mfAttr(tag, name) {
  const m = String(tag).match(new RegExp(name + '\\s*=\\s*"([^"]*)"', 'i'))
    || String(tag).match(new RegExp(name + "\\s*=\\s*'([^']*)'", 'i'));
  return m ? m[1] : null;
}
function mfDecodeEntities(s) {
  return String(s == null ? '' : s)
    .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

/* localid hidden field (per-nation synchronizer; stale = security error).
   Attribute order varies, so scan input tags. */
function mfExtractLocalId(html) {
  const tags = String(html || '').match(/<input\b[^>]*>/gi) || [];
  for (const tag of tags) {
    if ((mfAttr(tag, 'name') || '').toLowerCase() === 'localid') {
      const v = mfAttr(tag, 'value');
      if (v) return mfDecodeEntities(v);
    }
  }
  return null;
}

/* The sell form = the form containing input[name="auction_ask"].
   Returns {action, method, fields, localid} copying EVERY named input
   (hidden fields included) plus the first named submit control, so the
   confirm submit mirrors the page's own form exactly. */
function mfExtractSellForm(html) {
  const s = String(html || '');
  const formRe = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
  let m;
  while ((m = formRe.exec(s)) !== null) {
    const body = m[2];
    if (!/name\s*=\s*["']auction_ask["']/i.test(body)) continue;
    const fields = {};
    const inputs = body.match(/<input\b[^>]*>/gi) || [];
    let submitField = null;
    for (const tag of inputs) {
      const name = mfAttr(tag, 'name');
      if (!name) continue;
      const type = (mfAttr(tag, 'type') || 'text').toLowerCase();
      const value = mfDecodeEntities(mfAttr(tag, 'value') || '');
      if (type === 'submit' || type === 'button' || type === 'image') {
        if (!submitField && type === 'submit') submitField = { name, value };
        continue;
      }
      if (type === 'checkbox' || type === 'radio') {
        if (!/\bchecked\b/i.test(tag)) continue;
      }
      fields[name] = value;
    }
    const buttons = body.match(/<button\b[^>]*>/gi) || [];
    for (const tag of buttons) {
      const name = mfAttr(tag, 'name');
      const type = (mfAttr(tag, 'type') || 'submit').toLowerCase();
      if (name && type === 'submit' && !submitField) {
        submitField = { name, value: mfDecodeEntities(mfAttr(tag, 'value') || '') };
      }
    }
    if (submitField) fields[submitField.name] = submitField.value;
    return {
      action: mfDecodeEntities(mfAttr(m[1], 'action') || ''),
      method: (mfAttr(m[1], 'method') || 'POST').toUpperCase(),
      fields,
      localid: fields.localid || mfExtractLocalId(body),
    };
  }
  return null;
}

/* Fields for the confirm submit: copy of the fetched form's fields with
   auction_ask set to the confirmed bid. Never mutates the source form. */
function mfAssembleSellFields(form, bid) {
  const fields = Object.assign({}, form && form.fields);
  fields.auction_ask = mfFormatPrice(bid);
  if (form && form.localid && !fields.localid) fields.localid = form.localid;
  return fields;
}

/* Classify a sell-submit response. Unknown is its own state: the submit
   may have landed, so it must never be auto-retried (double-sell risk). */
function mfSellResponseState(html, status) {
  const s = String(html || '');
  if (status && status >= 400) return 'error';
  if (/security error|invalid localid|localid[^<]{0,40}(invalid|expired|mismatch|stale)/i.test(s)) return 'error';
  if (/you have sold|sold your card|sale complete|transaction complete|matched (?:with|the) (?:bid|ask)/i.test(s)) return 'sold';
  if (/ask (?:has been |is )?(?:placed|listed)|listed for sale|your ask/i.test(s)) return 'placed';
  if (/an error occurred|could not (?:sell|complete)|insufficient|no longer (?:available|owned)/i.test(s)) return 'error';
  return 'unknown';
}

/* Card identity from a .deckcard-info-cardlink href. */
function mfParseCardLink(href) {
  const s = String(href || '');
  const card = s.match(/card=(\d+)/);
  const season = s.match(/season=(\d+)/);
  return { cardId: card ? card[1] : null, season: season ? season[1] : null };
}

/* Per-card processing state transitions. Terminal states never reopen. */
function mfNextCardState(current, action) {
  if (['sold', 'kept', 'junked', 'gifted', 'skipped'].includes(current)) return current;
  if (action === 'sell') return 'sold';
  if (action === 'placed') return 'placed';
  if (action === 'keep' || action === 'kept') return 'kept';
  if (action === 'junk' || action === 'junked') return 'junked';
  if (action === 'gift' || action === 'gifted') return 'gifted';
  if (action === 'skip' || action === 'skipped') return 'skipped';
  if (action === 'pending') return 'pending';
  return current || 'open';
}


/* ---- inline pack opening (pure, unit-tested) ----
   Inline = one button, and pressing it clicks the page's OWN open-pack
   button. Nothing is fetched to open a pack and no open URL is ever
   constructed; if no real button is on this page, the one button goes
   to the deck page where the real button lives. */
function mfSafeDecode(s) {
  try { return decodeURIComponent(String(s || '')); }
  catch (e) { return String(s || ''); }
}
function mfCanonNationName(nation) {
  return String(nation || '').trim().toLowerCase().replace(/\s+/g, '_');
}
/* Broader pack-card count for fetched HTML: containers, else junk
   buttons (one per card) if the container class changed. */
function mfCountPackCards(html) {
  const s = String(html || '');
  const containers = (s.match(/deckcard-container/g) || []).length;
  const junks = (s.match(/deckcard-junk-button/g) || []).length;
  return Math.max(containers, junks);
}
function mfStripHtmlText(html) {
  return mfDecodeEntities(String(html || '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ').trim();
}
/* Diagnostics ONLY for "no real open-pack button found on this page":
   what controls WERE on the page, so the user can screenshot/copy it.
   Descriptors only — no href query strings, no field values. */
function mfControlsDiagnostics(cands, pageLabel) {
  const all = (cands || []).filter(c => c && !c.isOurs);
  /* Relevant controls first (forms/inputs/buttons before nav links) so
     the cap can never slice off the submit control we need to see —
     the user's 40-line report cut off exactly there. */
  const rank = (c) => c.tag === 'FORM' ? 0
    : c.tag === 'INPUT' ? 1 : c.tag === 'BUTTON' ? 2 : 3;
  const list = all.slice().sort((a, b) => rank(a) - rank(b)).slice(0, 60);
  const pathOf = (u) => {
    if (!u) return '';
    try { return new URL(u, 'https://www.nationstates.net/').pathname; }
    catch (e) { return String(u).split('?')[0]; }
  };
  const lines = list.map(c => {
    const type = String(c.type || '').toLowerCase();
    /* value text only for button-like inputs: hidden/password/text
       field values are never shown */
    const showValue = c.tag === 'INPUT'
      && ['submit', 'button', 'image', 'reset'].includes(type) && c.value;
    return [String(c.tag || '?').toLowerCase(),
      type ? 'type="' + type + '"' : '',
      c.className ? 'class="' + c.className + '"' : '',
      c.id ? 'id="' + c.id + '"' : '',
      c.name ? 'name="' + c.name + '"' : '',
      c.hidden ? '(hidden)' : '', c.disabled ? '(disabled)' : '',
      c.href ? 'href-path=' + pathOf(c.href) : '',
      c.tag === 'FORM' && c.formAction
        ? 'action-path=' + pathOf(c.formAction) : '',
      c.tag === 'FORM' && c.method
        ? 'method="' + String(c.method).toUpperCase() + '"' : '',
      showValue ? 'value="' + mfStripHtmlText(c.value).slice(0, 60) + '"' : '',
      'text="' + mfStripHtmlText(c.text || '').slice(0, 60) + '"',
    ].filter(Boolean).join(' ');
  });
  return {
    count: list.length,
    text: ['Mobile Farm: no on-page open-pack button found',
      'page: ' + (pageLabel || '(unknown)'),
      'controls on page (' + list.length
        + (all.length > list.length ? ' of ' + all.length : '') + '):',
      ...(lines.length ? lines : ['(none)'])].join('\n'),
  };
}
/* ONE-BUTTON state machine (inline mode): the fixed right button is the
   only thumb button; its label/action follow the flow state. Pure so
   the sequence can be unit-tested: login -> answer -> open-pack ->
   opening -> back (process cards) -> open-next-pack / go-to-deck / back.
   Sell-confirm is inline on the card's own Sell button and
   never borrows this button. */
function mfOneButtonState(ctx) {
  const c = ctx || {};
  if (c.opening) return 'opening';
  if (c.needLogin) return 'login';
  if (c.isDilemma) return 'answer';
  if (c.processing && c.packProcessed && c.nextPack) return 'open-next-pack';
  if (c.processing) return 'back';
  if (c.packAvailable) return 'open-pack';
  if (c.packElsewhere) return 'go-to-deck';
  return 'back';
}
function mfOneButtonLabel(state, nation) {
  const pretty = String(nation || '').replace(/_/g, ' ');
  switch (state) {
    case 'login': return 'Log in as ' + pretty;
    case 'answer': return '▶ Answer (highlighted)';
    case 'open-pack': return 'Open pack';
    case 'open-next-pack': return 'Open next pack';
    case 'opening': return 'Opening…';
    case 'go-to-deck': return 'Go to deck';
    default: return '⬅ Back to queue';
  }
}
/* Source of truth for the inline preference: the sheet's mfInline URL
   param when present (it also syncs the userscript setting), else the
   userscript ⚙ setting, default ON. */
function mfResolveInlinePref(param, stored) {
  if (param === '1' || param === 'true') return true;
  if (param === '0' || param === 'false') return false;
  if (stored === true || stored === false) return stored;
  return true;
}
/* Count pack card containers in fetched HTML (parse sanity / fallback
   decision) without a DOM. */
function mfCountDeckCards(html) {
  return (String(html || '').match(/deckcard-container/g) || []).length;
}
/* Does fetched HTML look like a login / wrong-nation page rather than a
   pack reveal? Then inline open must fall back, never render junk rows. */
function mfLooksLikeLogin(html) {
  const s = String(html || '');
  return /id=["']loggedout["']/.test(s) || /name=["']logging_in["']/.test(s);
}

/* ---- captcha ("Paperwork Inspection") helpers (pure, unit-tested) ----
   NationStates sometimes interposes a captcha page with a Proceed
   button. We never solve or bypass it: the big bar locks until the
   user solves it, then becomes Proceed and clicks the page's own
   Proceed control. Detection/solved decisions are pure over plain
   signal descriptors gathered from the DOM. */
function mfCaptchaDetect(sig) {
  const o = sig || {};
  const paperwork = /paperwork\s+inspection/i.test(
    String(o.title || '') + '\n' + String(o.text || ''));
  if (paperwork) return { detected: true, reason: 'paperwork-inspection' };
  if (o.hasWidget && o.hasProceed) {
    return { detected: true, reason: 'captcha-widget+proceed' };
  }
  return { detected: false, reason: '' };
}
/* Solved only on a real completion signal: a non-empty captcha
   response token, a checked captcha checkbox, or the Proceed
   control transitioning disabled -> enabled. Proceed merely being
   enabled from page load is NOT proof (it may always be enabled,
   with the captcha validated server-side) — unlocking on that
   would defeat the lock. If no signal ever fires, the page's own
   Proceed stays tappable and Back to queue stays available. */
function mfCaptchaSolved(sig, initial) {
  const o = sig || {}, i = initial || {};
  if (o.tokenPresent) return { solved: true, via: 'token' };
  if (o.checkboxChecked) return { solved: true, via: 'checkbox' };
  if (o.proceedFound && !o.proceedDisabled && i.proceedDisabled) {
    return { solved: true, via: 'proceed-enabled' };
  }
  return { solved: false, via: '' };
}
/* Pick the page's own Proceed control from plain descriptors
   (gatherOpenCandidates shape + formHasCaptcha). Disabled controls
   are eligible — a disabled Proceed is itself a lock signal.
   Prefers a Proceed inside the captcha form, then a submit. */
function mfPickProceed(cands) {
  const label = (c) => String(c.text || '').trim()
    || String(c.value || '').trim();
  const list = (cands || []).filter(c => c && !c.isOurs && !c.hidden
    && c.tag !== 'FORM'
    && (c.tag !== 'INPUT' || ['submit', 'button', 'image'].includes(
      String(c.type || 'submit').toLowerCase()))
    && /^proceed\b/i.test(label(c)));
  if (!list.length) return null;
  const rank = (c) => (c.formHasCaptcha ? 0 : 2)
    + (String(c.type || '').toLowerCase() === 'submit' ? 0 : 1);
  return list.slice().sort((a, b) => rank(a) - rank(b))[0];
}
/* Card value for sorting: the higher of the standing bid (from the
   badge) and market value — what the card is actually worth to
   process first. Presence-only bid (no price) counts as having a bid
   for tie-breaking but adds no number. Pure + unit-tested. */
function mfCardValue(badge, mvText) {
  const mv = mfParsePrice(mvText);
  const bid = badge && badge.kind === 'amount' ? badge.amount : null;
  const hasBid = !!(badge && (badge.kind === 'amount' || badge.kind === 'presence'));
  const nums = [bid, mv].filter(n => n != null && n > 0);
  const value = nums.length ? Math.max.apply(null, nums) : null;
  const parts = [];
  if (value != null) parts.push('Value ' + mfFormatPrice(value));
  if (bid != null) parts.push('Bid ' + mfFormatPrice(bid));
  else if (hasBid) parts.push('Has bid');
  if (mv != null && mv > 0) parts.push('MV ' + mfFormatPrice(mv));
  return { value, bid, mv: mv != null && mv > 0 ? mv : null, hasBid,
    label: parts.length ? parts.join(' · ') : 'Value unknown' };
}
/* Sort pack cards by value descending (valuable first); ties keep
   original pack order, bid-bearing cards ahead of bidless ones.
   Items: {value, hasBid, index}. Returns a new array. */
function mfSortCardsByValue(items) {
  return (items || []).slice().sort((a, b) => {
    const av = a.value == null ? -1 : a.value;
    const bv = b.value == null ? -1 : b.value;
    if (bv !== av) return bv - av;
    if (!!b.hasBid !== !!a.hasBid) return b.hasBid ? 1 : -1;
    return (a.index || 0) - (b.index || 0);
  });
}

/* Nation name for the row: the card link text is just "#6,952,454 /5",
   so look for a name-ish element's text. Candidates are plain
   descriptors {className, id, text, title}; rejects card IDs,
   rarities, prices, and badge/stats text. Returns '' if none. */
function mfPickCardName(cands) {
  const bad = (t) => !t || t.length < 2 || t.length > 60
    || /^#?[\d,]+\s*\/\s*\d+$/.test(t)
    || /^(common|uncommon|rare|ultra[-\s]?rare|epic|legendary)$/i.test(t)
    || /^(mv|buyers?|bid|ask|junk|keep|sell|info)\b/i.test(t)
    || /^[\d.,]+$/.test(t);
  const list = (cands || []).map(c => ({
    attrs: ((c.className || '') + ' ' + (c.id || '')).toLowerCase(),
    text: String(c.text || '').replace(/\s+/g, ' ').trim(),
    title: String(c.title || '').replace(/\s+/g, ' ').trim(),
  }));
  /* (a) element whose class/id says name/title/nation */
  for (const c of list) {
    if (/(card-?name|nation-?name|deckcard-(info-)?(name|title)|(^|\s)name(\s|$)|title)/.test(c.attrs)
      && !bad(c.text)) return c.text;
  }
  /* (b) title attribute that reads like a name ("View card: X" unwrapped) */
  for (const c of list) {
    const t = c.title.replace(/^(view card|card)\s*:\s*/i, '');
    if (t && t !== c.title && !bad(t)) return t;
  }
  return '';
}


/* Rarity celebration tier for the reveal: glow color + how big the
   burst is. Unknown rarity falls back to value-based tiers so a
   pricey common still pops. */
/* Rarity label for the card value line: capitalized, first, clear —
   "Common · Value 0.03 · Bid 0.03", "Ultra Rare · ...". */
function mfRarityLabel(rarity) {
  const r = String(rarity || '').trim().toLowerCase().replace(/[\s_]+/g, '-');
  if (!r) return '';
  return r.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}
function mfCardValueLine(rarity, valueLabel) {
  const r = mfRarityLabel(rarity);
  return (r ? r + ' · ' : '') + (valueLabel || '');
}
function mfRarityTier(rarity, value) {
  const r = String(rarity || '').toLowerCase().replace(/[\s_]+/g, '-');
  const table = {
    'legendary': { key: 'legendary', label: 'LEGENDARY', celebration: 3, color: '#ffd23e', glow: 'rgba(255,210,62,.95)' },
    'epic': { key: 'epic', label: 'EPIC', celebration: 3, color: '#f59e0b', glow: 'rgba(245,158,11,.85)' },
    'ultra-rare': { key: 'ultra-rare', label: 'ULTRA RARE', celebration: 2, color: '#a855f7', glow: 'rgba(168,85,247,.8)' },
    'rare': { key: 'rare', label: 'RARE', celebration: 2, color: '#3b82f6', glow: 'rgba(59,130,246,.75)' },
    'uncommon': { key: 'uncommon', label: 'UNCOMMON', celebration: 1, color: '#3fae5a', glow: 'rgba(63,174,90,.65)' },
    'common': { key: 'common', label: 'COMMON', celebration: 0, color: '#9aa4bd', glow: 'rgba(154,164,189,.4)' },
  };
  if (table[r]) return table[r];
  const v = value == null ? 0 : value;
  if (v >= 10) return { key: 'epic', label: 'BIG PULL', celebration: 3, color: '#f59e0b', glow: 'rgba(245,158,11,.85)' };
  if (v >= 2) return { key: 'rare', label: 'NICE PULL', celebration: 2, color: '#3b82f6', glow: 'rgba(59,130,246,.75)' };
  if (v >= 0.5) return { key: 'uncommon', label: '', celebration: 1, color: '#3fae5a', glow: 'rgba(63,174,90,.65)' };
  return { key: 'common', label: '', celebration: 0, color: '#9aa4bd', glow: 'rgba(154,164,189,.4)' };
}
/* Flip state machine per card: facedown -> flipping -> faceup ->
   decided. Decisions only from faceup; decided is terminal. */
function mfFlipTransition(state, action) {
  const cur = state || 'facedown';
  if (cur === 'decided') return cur;
  if (action === 'flip' && cur === 'facedown') return 'flipping';
  if (action === 'revealed' && cur === 'flipping') return 'faceup';
  if (action === 'decide' && cur === 'faceup') return 'decided';
  if (action === 'reset' && cur === 'flipping') return 'facedown';
  return cur;
}
/* Auto-flip decision (pure): force a shown card face-up exactly once.
   DOM/CSS forcing is idempotent — unlike a synthetic click it cannot
   flip a face-up card back down — so it runs even when no face-down
   signal is detected (the real markup may not match our guesses;
   that miss left cards backwards). Attempted before (incl. a card
   the user flipped back by hand), decided, or toggle off: leave it. */
function mfAutoFlipDecision(o) {
  const c = o || {};
  if (!c.enabled) return { flip: false, reason: 'disabled' };
  if (c.state && c.state !== 'open') return { flip: false, reason: 'decided' };
  if (c.attempted) return { flip: false, reason: 'already-attempted' };
  if (c.flipState === 'decided') return { flip: false, reason: 'decided' };
  return { flip: true, reason: c.faceDown ? 'face-down' : 'force-face-up' };
}
/* DOM flip plan (pure): classify one element inside a card container
   and say how to force it face-up without clicking anything.
   Descriptor: {tag, className, id, src, alt, transform, isContainer,
   hasOtherImg}. Returns {remove:[classes], add:[classes],
   style:{prop:value}, isBack, isFront, isFlipper}. */
/* Real NationStates card semantics (observed on device): a div with
   classes "flipped ready" shows the card BACK; "ready" alone shows
   the face correctly. So face-up = REMOVE "flipped" and keep/ensure
   "ready" — adding "flipped" (our earlier guess) is exactly wrong.
   The page's own CSS does the rendering once the class is right, so
   we set no transforms of our own; we only clear inline styles an
   earlier version forced, which would fight the page CSS. */
/* Exact state tokens only: structural classes like
   deckcard-card-back are page markup and must stay. */
const MF_FACE_DOWN_CLASS = /^(flipped|facedown|face-down|unflipped|backwards|back-facing)$/;
const MF_FLIP_CLEAR_PROPS = ['transform', 'transform-style',
  'backface-visibility', '-webkit-backface-visibility', 'visibility',
  'opacity', 'display', 'pointer-events', 'animation', 'transition'];
function mfFlipClassPlan(className) {
  const tokens = String(className || '').toLowerCase().split(/\s+/).filter(Boolean);
  const joined = tokens.join(' ');
  const isBack = /(cardback|card-back|back-face|face-back|backside|deckcard-back|card-reverse|reverse-face)/.test(joined);
  const isFront = !isBack && /(cardfront|card-front|front-face|face-front|deckcard-front|card-face|faceup|face-up)/.test(joined);
  const isFlipper = /(flipper|flip-inner|card-inner|deckcard-inner|flip-container|flip-card|card-flip|deckcard-flip)/.test(joined)
    || tokens.includes('deckcard');
  const remove = tokens.filter(t => MF_FACE_DOWN_CLASS.test(t));
  const add = [];
  /* Elements carrying the page's flip state (flipped and/or ready),
     or a face-down marker we stripped, end up "ready" alone. */
  if ((remove.length || tokens.includes('ready')) && !tokens.includes('ready')) {
    add.push('ready');
  }
  return { remove, add, isBack, isFront, isFlipper };
}
function mfFlipStylePlan(d) {
  const c = d || {};
  const plan = mfFlipClassPlan(c.className);
  /* No forced styles: class fix only, plus clearing inline props an
     earlier version may have set on this element. Only clear on
     elements involved in the flip (state carriers, faces, flipper,
     container) so unrelated inline styles are untouched. */
  const involved = plan.remove.length > 0 || plan.add.length > 0
    || String(c.className || '').toLowerCase().split(/\s+/).includes('ready')
    || plan.isBack || plan.isFront || plan.isFlipper || c.isContainer;
  return { remove: plan.remove, add: plan.add, style: {},
    clear: involved ? MF_FLIP_CLEAR_PROPS.slice() : [],
    isBack: plan.isBack, isFront: plan.isFront, isFlipper: plan.isFlipper };
}
/* Observer check (pure): does any of these class lists carry the
   back-showing "flipped" token (or another face-down marker) again?
   After mfApplyDomFlip none do, so re-applying cannot loop. */
function mfFlipNeedsFix(classNames) {
  return (classNames || []).some(cn =>
    String(cn || '').toLowerCase().split(/\s+/)
      .some(t => MF_FACE_DOWN_CLASS.test(t)));
}
function mfAutoFlipKey(info, index) {
  const i = info || {};
  const base = (i.cardId && i.season) ? i.cardId + ':' + i.season : 'card';
  return base + '#' + (index == null ? '?' : index);
}
/* Pack summary: kept/sold counts + totals + best card by value.
   Cards: {state, name, value, sellPrice}. Placed asks count as sold
   for the total but are reported separately (not matched yet). */
function mfPackSummary(cards) {
  const list = cards || [];
  const kept = list.filter(c => c.state === 'kept');
  const sold = list.filter(c => c.state === 'sold');
  const placed = list.filter(c => c.state === 'placed');
  const pending = list.filter(c => c.state === 'pending');
  const junked = list.filter(c => c.state === 'junked');
  const gifted = list.filter(c => c.state === 'gifted');
  const skipped = list.filter(c => c.state === 'skipped');
  const sum = (arr, f) => arr.reduce((a, c) => a + (f(c) || 0), 0);
  const soldTotal = sum(sold.concat(placed), c => c.sellPrice);
  const keptValue = sum(kept, c => c.value);
  let best = null;
  for (const c of list) {
    const v = c.sellPrice != null ? c.sellPrice : c.value;
    if (v != null && (!best || v > best.value)) best = { name: c.name || 'Card', value: v };
  }
  const parts = ['Kept ' + kept.length];
  if (sold.length) parts.push('Sold ' + sold.length + ' for ' + mfFormatPrice(sum(sold, c => c.sellPrice)));
  if (placed.length) parts.push(placed.length + ' ask' + (placed.length === 1 ? '' : 's') + ' placed @ ' + mfFormatPrice(sum(placed, c => c.sellPrice)));
  if (junked.length) parts.push('Junked ' + junked.length);
  if (gifted.length) parts.push('Gifted ' + gifted.length);
  if (skipped.length) parts.push('Skipped ' + skipped.length);
  if (pending.length) parts.push(pending.length + ' to verify');
  if (best) parts.push('Best: ' + best.name + ' (' + mfFormatPrice(best.value) + ')');
  return { kept: kept.length, sold: sold.length, placed: placed.length, junked: junked.length,
    pending: pending.length, gifted: gifted.length, skipped: skipped.length, soldTotal, keptValue, best,
    label: parts.join(' · ') };
}
/* Reveal order : highest value first, same as grid.
   Value = max(bid badge, MV); unknown value last; bid-bearing ahead
   of bidless on ties; stable original pack order. New array. */
function mfSortCardsForReveal(items) {
  return mfSortCardsByValue(items);
}

/* ---- power-pack reveal deck (pure, unit-tested) ----
   One card at a time, face-down, tap to flip, then KEEP or SELL:
   swipe left = keep, swipe right = sell. Threshold ~80px on the
   dominant axis; slow drags and tiny movements are not swipes. */
const MF_CARD_SWIPE_PX = 80;
function mfSwipeDirection(dx, dy, ms) {
  if (ms != null && ms > 1500) return null;
  const ax = Math.abs(dx || 0), ay = Math.abs(dy || 0);
  if (Math.max(ax, ay) < MF_CARD_SWIPE_PX) return null;
  if (ax >= ay) return dx < 0 ? 'left' : 'right';
  return dy < 0 ? 'up' : 'down';
}
function mfSwipeAction(dir) {
  return { left: 'keep', right: 'sell', up: 'gift' }[dir] || null;
}
/* Tap vs swipe: a flip tap is small movement, short duration. Anything
   bigger is a swipe/drag and must NOT flip . */
const MF_TAP_MAX_PX = 24, MF_TAP_MAX_MS = 600;
function mfIsTap(dx, dy, ms) {
  return Math.max(Math.abs(dx || 0), Math.abs(dy || 0)) <= MF_TAP_MAX_PX
    && (ms == null || ms <= MF_TAP_MAX_MS);
}
/* Keep/Sell are NEVER locked by flip state : values are read
   from the card DOM before flipping, so there is no reveal gating. */
/* Inline OFF = open the pack and move right on: never process.
   Processing (flip deck / Keep-Sell) only ever runs inline. */
function mfShouldProcessPack(inlinePacks, sellMode) { return !!(inlinePacks || sellMode); }
/* Next open card index in the deck after `from` (wraps not allowed:
   processed cards never come back). -1 when the pack is done. */
function mfDeckNextIndex(states, from) {
  for (let i = (from || 0) + 1; i < (states || []).length; i++) {
    if (states[i] === 'open') return i;
  }
  return -1;
}
/* Inline sell-confirm state machine : the SAME button is
   Sell -> (fetch fresh bid+localid) -> ✓ Confirm @ price -> submit.
   Keep becomes ✕ Cancel while confirming. Fetch/submit failure or
   cancel reverts to plain Sell; success is terminal. */
function mfSellFlowTransition(state, action) {
  const cur = state || 'idle';
  const table = {
    idle: { sell: 'fetching' },
    fetching: { fetched: 'confirm', 'fetch-failed': 'idle' },
    confirm: { confirm: 'submitting', cancel: 'idle' },
    submitting: { submitted: 'done', 'submit-failed': 'idle' },
    done: {},
  };
  return (table[cur] && table[cur][action]) || cur;
}
/* Streamlined removal: processing a card removes it from the list
   immediately; the next open card (if any) is ready to go, summary
   only when none remain. Pure index math for the deck/grid. */
function mfProcessedAdvance(states, processedIndex) {
  const list = (states || []).slice();
  if (processedIndex >= 0 && processedIndex < list.length
    && list[processedIndex] === 'open') list[processedIndex] = 'done';
  const remaining = list.filter(x => x === 'open').length;
  let nextIndex = -1;
  for (let i = Math.max(0, processedIndex); i < list.length; i++) {
    if (list[i] === 'open') { nextIndex = i; break; }
  }
  if (nextIndex < 0) nextIndex = list.indexOf('open');
  return { nextIndex, remaining, complete: remaining === 0 };
}
function mfDeckProgress(states, current) {
  const total = (states || []).length;
  const done = (states || []).filter(x => x !== 'open').length;
  return { total, done, label: total
    ? 'Card ' + Math.min(done + 1, total) + '/' + total : '' };
}

/* API card commands : junk/gift via api.cgi two-step
   prepare/execute, same pattern as giftcard in community code.
   Params are pure so assembly is unit-tested. */
function mfApiCommandParams(command, nation, cardId, season, extra, mode, token) {
  const params = { nation: mfCanonNationName(nation), c: command,
    cardid: String(cardId), season: String(season) };
  for (const k of Object.keys(extra || {})) {
    params[k] = k === 'to' ? mfCanonNationName(extra[k]) : extra[k];
  }
  params.mode = mode;
  if (mode === 'execute') params.token = token || '';
  return params;
}
function mfParseApiSuccess(text) {
  const m = String(text || '').match(/<SUCCESS>([^<]*)<\/SUCCESS>/i);
  return m ? m[1].trim() : null;
}
function mfParseApiError(text) {
  const m = String(text || '').match(/<ERROR>([\s\S]*?)<\/ERROR>/i);
  if (!m) return null;
  const msg = mfStripHtmlText(m[1]);
  return msg || null;
}
function mfApiFailureMessage(phase, status, text, detail) {
  const err = mfParseApiError(text);
  return phase + ' failed (HTTP ' + status + ')'
    + (err ? ': ' + err : detail ? ': ' + detail : '');
}
function mfJunkRoute(hasPassword, cardId, season) {
  return (hasPassword && cardId && season) ? 'api' : 'page';
}
function mfGiftButtonState(main, current) {
  const m = mfCanonNationName(main), c = mfCanonNationName(current);
  if (!m) return { label: 'Gift → main', enabled: false, reason: 'no-main' };
  if (m === c) return { label: 'Gift → ' + m.replace(/_/g, ' '),
    enabled: false, reason: 'already-main' };
  return { label: 'Gift → ' + m.replace(/_/g, ' '), enabled: true, reason: '' };
}

/* ---- inline-sell mode config ----
   Per-rarity sell/gift knobs. Defaults (cfg v2): sell any bid marker
   (sellMin 0) at the bid price, but never when bid < MV;
   gift to main when value (max of MV
   and bid) is OVER the gift threshold — default 1.00 for every
   rarity, so exactly 1.00 does not gift — and legendaries always
   gift regardless of value. Gift takes precedence over sell.
   JV (junk value, the gift fee): common .01 uncommon .05 rare .10
   ultra-rare .20 epic .50 legendary 1.00. */
var MF_RARITIES=['common','uncommon','rare','ultra-rare','epic','legendary'];
var MF_JUNK_VALUES={common:0.01,uncommon:0.05,rare:0.10,'ultra-rare':0.20,epic:0.50,legendary:1.00};
function mfCanonRarity(r){var s=String(r||'').toLowerCase().replace(/[\s_]+/g,'-');
  if(s==='ultra')s='ultra-rare';return MF_RARITIES.indexOf(s)>=0?s:'';}
function mfDefaultSellCfg(){var r={};MF_RARITIES.forEach(function(k){
  r[k]={sellEnabled:true,sellMin:0,giftEnabled:true,
    giftMin:1,giftAlways:k==='legendary'};});
  return {v:2,rarities:r};}
/* v1 defaults (gift >= 2x JV, no always-gift) — used only to migrate
   saved v1 configs: a field still at its v1 default takes the v2
   default; a field the user changed from the v1 default is kept.
   (A value deliberately set to exactly the old default cannot be
   told apart from untouched, so it migrates too.) */
function mfLegacySellDefaults(k){return {sellEnabled:true,sellMin:0,
  giftEnabled:true,giftMin:Math.round(MF_JUNK_VALUES[k]*200)/100,
  giftAlways:false};}
function mfNumOr(v,d){var n=parseFloat(v);return isFinite(n)&&n>=0?n:d;}
function mfNormalizeSellCfg(cfg){
  var out=mfDefaultSellCfg();if(!cfg||typeof cfg!=='object')return out;
  var legacy=cfg.v===1;
  var src=cfg.rarities||cfg.r||cfg;
  MF_RARITIES.forEach(function(k){var s=src[k];if(!s)return;var d=out.rarities[k];
    var cand={};
    if(Array.isArray(s)){ /* compact [sellOn,sellMin,giftOn,giftMin,giftAlways] */
      cand.sellEnabled=s[0]!==0&&s[0]!==false;cand.sellMin=mfNumOr(s[1],0);
      cand.giftEnabled=s[2]!==0&&s[2]!==false;
      cand.giftMin=mfNumOr(s[3],legacy?mfLegacySellDefaults(k).giftMin:d.giftMin);
      cand.giftAlways=s[4]===1||s[4]===true;
    }else{
      if(s.sellEnabled!==undefined)cand.sellEnabled=!!s.sellEnabled;
      if(s.sellMin!==undefined)cand.sellMin=mfNumOr(s.sellMin,0);
      if(s.giftEnabled!==undefined)cand.giftEnabled=!!s.giftEnabled;
      if(s.giftMin!==undefined)cand.giftMin=mfNumOr(s.giftMin,d.giftMin);
      if(s.giftAlways!==undefined)cand.giftAlways=!!s.giftAlways;
    }
    var old=legacy?mfLegacySellDefaults(k):null;
    Object.keys(cand).forEach(function(f){
      if(old&&cand[f]===old[f])return; /* untouched v1 default -> v2 default */
      d[f]=cand[f];});});
  return out;}
function mfEncodeSellCfg(cfg){var n=mfNormalizeSellCfg(cfg),r={};
  MF_RARITIES.forEach(function(k){var d=n.rarities[k];
    r[k]=[d.sellEnabled?1:0,d.sellMin,d.giftEnabled?1:0,d.giftMin,d.giftAlways?1:0];});
  var json=JSON.stringify({v:2,r:r});
  var b64=(typeof btoa!=='undefined')?btoa(json)
    :Buffer.from(json,'utf8').toString('base64');
  return b64.replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}
function mfDecodeSellCfg(str){if(!str)return mfDefaultSellCfg();
  try{var b64=String(str).replace(/-/g,'+').replace(/_/g,'/');
    while(b64.length%4)b64+='=';
    var json=(typeof atob!=='undefined')?atob(b64)
      :Buffer.from(b64,'base64').toString('utf8');
    return mfNormalizeSellCfg(JSON.parse(json));
  }catch(e){return mfDefaultSellCfg();}}
/* Decide one card in inline-sell mode from DOM badge data only.
   card: {rarity, mv, badge} or {rarity, mv, bid, hasBid}.
   Gift (enabled and always, or value OVER giftMin) beats sell.
   Bid below MV NEVER sells: gift rules first (above), else skip
   (left in deck). Sell needs a bid marker, bid>=sellMin, and
   bid>=MV when an MV badge is present (presence-only bid can only
   sell when sellMin is 0, since its price is unknown; the fresh
   fetch on tap 1 rechecks bid<MV before Confirm), and sells AT
   THE BID PRICE. Equal bid = MV sells; no MV badge sells. */
function mfInlineSellDecision(card,cfg){
  var c=card||{},rarity=mfCanonRarity(c.rarity);
  var mv=(c.mv!=null&&isFinite(c.mv)&&c.mv>0)?c.mv:null;
  var bid=null,hasBid=false;
  if(c.badge){hasBid=c.badge.kind==='amount'||c.badge.kind==='presence';
    if(c.badge.kind==='amount'&&c.badge.amount>0)bid=c.badge.amount;}
  else{hasBid=!!c.hasBid;if(c.bid!=null&&c.bid>0){bid=c.bid;hasBid=true;}}
  var nums=[mv,bid].filter(function(n){return n!=null;});
  var value=nums.length?Math.max.apply(null,nums):null;
  var rule=rarity?mfNormalizeSellCfg(cfg).rarities[rarity]
    :{sellEnabled:true,sellMin:0,giftEnabled:false,giftMin:0,giftAlways:false};
  var base={rarity:rarity,mv:mv,bid:bid,hasBid:hasBid,value:value,
    price:bid,rule:rule};
  if(rule.giftEnabled&&(rule.giftAlways
      ||(value!=null&&value>rule.giftMin)))
    return Object.assign(base,{action:'gift',
      reason:rule.giftAlways?'gift-always':'gift-threshold'});
  if(!hasBid)return Object.assign(base,{action:'skip',reason:'no-bid'});
  if(mv!=null&&bid!=null&&bid<mv)
    return Object.assign(base,{action:'skip',reason:'bid-below-mv'});
  if(!rule.sellEnabled)return Object.assign(base,{action:'skip',reason:'sell-disabled'});
  if(rule.sellMin>0&&bid==null)
    return Object.assign(base,{action:'skip',reason:'bid-price-unknown'});
  if(rule.sellMin>0&&bid<rule.sellMin)
    return Object.assign(base,{action:'skip',reason:'below-sell-threshold'});
  return Object.assign(base,{action:'sell',reason:'bid'});
}
/* Results pass-back in the return URL: compact counts + total cents.
   mfResults=v1.s<sold>.g<gifted>.k<kept>.j<junked>.p<placed>.x<skipped>.t<cents> */
function mfEncodeResults(r){r=r||{};
  var n=function(v){return Math.max(0,Math.round(v||0));};
  return 'v1.s'+n(r.sold)+'.g'+n(r.gifted)+'.k'+n(r.kept)+'.j'+n(r.junked)
    +'.p'+n(r.placed)+'.x'+n(r.skipped)+'.t'+n((r.soldTotal||0)*100);}
function mfDecodeResults(str){
  var out={sold:0,gifted:0,kept:0,junked:0,placed:0,skipped:0,soldTotal:0};
  if(!str||String(str).indexOf('v1.')!==0)return out;
  String(str).split('.').forEach(function(part){
    var m=part.match(/^([sgkjpxt])(\d+)$/);if(!m)return;
    var v=parseInt(m[2],10);
    if(m[1]==='s')out.sold=v;else if(m[1]==='g')out.gifted=v;
    else if(m[1]==='k')out.kept=v;else if(m[1]==='j')out.junked=v;
    else if(m[1]==='p')out.placed=v;else if(m[1]==='x')out.skipped=v;
    else if(m[1]==='t')out.soldTotal=v/100;});
  return out;}

/* ---- tap stats (mirrored in sheet + userscript; unit-tested) ----
   Every big-bar/action tap is counted by type, per farming session
   and overall (lifetime). A session is one run: sheet Build or the
   reset button starts a new one (new session id rides queue links),
   and 30 minutes without a tap rolls over to a fresh session on the
   next tap. The userscript owns counting (localStorage on the
   NationStates origin) and passes a snapshot back in mfTaps on
   return/chain links; the sheet merges snapshots by session id +
   applied counts, so a revisited return URL never double-counts. */
/* v3.47.0: junk/keep/proceed removed from tap stats */
var MF_TAP_ACTIONS=['login','answer','openPack','sellFetch','sellConfirm',
  'gift','nextPuppet','backToQueue'];
var MF_TAP_LABELS={login:'Log in',answer:'Answer',openPack:'Open pack',
  sellFetch:'Sell fetch (tap 1)',sellConfirm:'Sell confirm (tap 2)',
  gift:'Gift',nextPuppet:'Next puppet',backToQueue:'Back to queue'};
var MF_TAP_CARD_ACTIONS=['sellConfirm','gift'];
var MF_TAP_ACTIONS_V1=['login','answer','openPack','sellFetch','sellConfirm',
  'gift','junk','keep','nextPuppet','backToQueue','proceed'];
var MF_TAP_IDLE_MS=30*60*1000;
function mfTapNum(v){var n=Math.floor(Number(v)||0);return n>0?n:0;}
function mfEmptyTapCounts(){var o={};MF_TAP_ACTIONS.forEach(function(a){o[a]=0;});return o;}
function mfNormalizeTapBucket(raw,isSession){
  raw=(raw&&typeof raw==='object')?raw:{};
  var counts=mfEmptyTapCounts(), src=(raw.counts&&typeof raw.counts==='object')?raw.counts:{};
  MF_TAP_ACTIONS.forEach(function(a){counts[a]=mfTapNum(src[a]);});
  var out={counts:counts,puppets:mfTapNum(raw.puppets),cards:mfTapNum(raw.cards),
    startedAt:mfTapNum(raw.startedAt),lastTapAt:mfTapNum(raw.lastTapAt),
    lastNation:String(raw.lastNation||'').trim().toLowerCase().replace(/\s+/g,'_')};
  if(isSession)out.id=String(raw.id||'').replace(/[^A-Za-z0-9_-]/g,'').slice(0,64);
  return out;
}
function mfNormalizeTapStats(raw){
  raw=(raw&&typeof raw==='object')?raw:{};
  var applied={};
  if(raw.applied&&typeof raw.applied==='object'){
    Object.keys(raw.applied).slice(0,80).forEach(function(id){
      var clean=String(id).replace(/[^A-Za-z0-9_-]/g,'').slice(0,64);
      if(clean)applied[clean]=mfNormalizeTapBucket(raw.applied[id],false);
    });
  }
  return {v:1,resetTs:mfTapNum(raw.resetTs),
    session:mfNormalizeTapBucket(raw.session,true),
    overall:mfNormalizeTapBucket(raw.overall,false),applied:applied};
}
function mfTapTotal(bucket){
  var counts=(bucket&&bucket.counts)?bucket.counts:(bucket||{});
  return MF_TAP_ACTIONS.reduce(function(sum,a){return sum+mfTapNum(counts[a]);},0);
}
function mfTapRatios(bucket){
  var total=mfTapTotal(bucket);
  return {total:total,
    perPuppet:bucket&&bucket.puppets?total/bucket.puppets:null,
    perCard:bucket&&bucket.cards?total/bucket.cards:null};
}
function mfNewTapSession(state,now,id){
  var out=mfNormalizeTapStats(state);now=mfTapNum(now)||Date.now();
  out.session=mfNormalizeTapBucket({id:id||('s'+now.toString(36)),
    startedAt:now},true);
  out.overall.lastNation=''; /* next tap is a fresh puppet visit */
  return out;
}
function mfResetTapStats(state,kind,now,id){
  now=mfTapNum(now)||Date.now();
  if(kind==='overall'){
    return {v:1,resetTs:now,
      session:mfNormalizeTapBucket({id:id||('s'+now.toString(36)),startedAt:now},true),
      overall:mfNormalizeTapBucket({startedAt:now},false),applied:{}};
  }
  return mfNewTapSession(state,now,id);
}
function mfCountTap(state,action,now,nation){
  var out=mfNormalizeTapStats(state);
  if(MF_TAP_ACTIONS.indexOf(action)<0)return out;
  now=mfTapNum(now)||Date.now();
  if(mfTapTotal(out.session)>0&&out.session.lastTapAt
      &&now-out.session.lastTapAt>MF_TAP_IDLE_MS){
    out=mfNewTapSession(out,now,'s'+now.toString(36));
  }
  if(!out.session.id)out.session.id='s'+now.toString(36);
  if(!out.session.startedAt)out.session.startedAt=now;
  if(!out.overall.startedAt)out.overall.startedAt=now;
  var n=String(nation||'').trim().toLowerCase().replace(/\s+/g,'_');
  [out.session,out.overall].forEach(function(bucket){
    if(n&&n!==bucket.lastNation){bucket.puppets++;bucket.lastNation=n;}
    bucket.counts[action]++;
    if(MF_TAP_CARD_ACTIONS.indexOf(action)>=0)bucket.cards++;
    bucket.lastTapAt=now;
  });
  return out;
}
function mfTapBucketRow(bucket,isSession){
  var counts=MF_TAP_ACTIONS.map(function(a){return mfTapNum(bucket.counts[a]);});
  return isSession?[bucket.id||'',bucket.startedAt||0,bucket.lastTapAt||0,
      counts,bucket.puppets||0,bucket.cards||0,bucket.lastNation||'']
    :[bucket.startedAt||0,bucket.lastTapAt||0,counts,bucket.puppets||0,
      bucket.cards||0,bucket.lastNation||''];
}
function mfTapBucketFromRow(row,isSession,version){
  if(!Array.isArray(row))return mfNormalizeTapBucket(null,isSession);
  var counts={},arr=isSession?row[3]:row[2];
  (version>=2?MF_TAP_ACTIONS:MF_TAP_ACTIONS_V1).forEach(function(a,i){if(MF_TAP_ACTIONS.indexOf(a)>=0)counts[a]=Array.isArray(arr)?arr[i]:0;});
  return mfNormalizeTapBucket(isSession
    ?{id:row[0],startedAt:row[1],lastTapAt:row[2],counts:counts,
      puppets:row[4],cards:row[5],lastNation:row[6]}
    :{startedAt:row[0],lastTapAt:row[1],counts:counts,puppets:row[3],
      cards:row[4],lastNation:row[5]},isSession);
}
function mfEncodeTapStats(state){
  var s=mfNormalizeTapStats(state);
  var json=JSON.stringify({v:2,r:s.resetTs,
    s:mfTapBucketRow(s.session,true),o:mfTapBucketRow(s.overall,false)});
  var b64=(typeof btoa!=='undefined')?btoa(json)
    :Buffer.from(json,'utf8').toString('base64');
  return b64.replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
function mfDecodeTapStats(str){
  if(!str)return null;
  try{
    var b64=String(str).replace(/-/g,'+').replace(/_/g,'/');
    while(b64.length%4)b64+='=';
    var json=(typeof atob!=='undefined')?atob(b64)
      :Buffer.from(b64,'base64').toString('utf8');
    var parsed=JSON.parse(json);
    if(!parsed||(parsed.v!==1&&parsed.v!==2))return null;
    return mfNormalizeTapStats({resetTs:parsed.r,
      session:mfTapBucketFromRow(parsed.s,true,parsed.v),
      overall:mfTapBucketFromRow(parsed.o,false,parsed.v),applied:{}});
  }catch(e){return null;}
}
/* Merge a userscript snapshot into stored stats without double
   counting: overall gains only the session delta beyond what was
   already applied for that session id (and beyond the local copy
   of the same session), then component-wise max with the snapshot
   overall. Revisiting the same return URL adds nothing. A newer
   reset timestamp replaces everything; an older one is stale. */
function mfMergeTapStats(local,snapshot){
  var out=mfNormalizeTapStats(local);
  if(!snapshot)return out;
  var snap=mfNormalizeTapStats(snapshot);
  if(snap.resetTs<out.resetTs)return out;
  if(snap.resetTs>out.resetTs){
    snap.applied={};
    if(snap.session.id)snap.applied[snap.session.id]=
      mfNormalizeTapBucket(snap.session,false);
    return snap;
  }
  var sid=snap.session.id;
  var prev=sid&&out.applied[sid]?out.applied[sid]
    :mfNormalizeTapBucket(null,false);
  var sameSession=!!sid&&sid===out.session.id;
  MF_TAP_ACTIONS.forEach(function(a){
    var base=Math.max(prev.counts[a],sameSession?out.session.counts[a]:0);
    out.overall.counts[a]+=Math.max(0,snap.session.counts[a]-base);
    out.overall.counts[a]=Math.max(out.overall.counts[a],snap.overall.counts[a]);
  });
  ['puppets','cards'].forEach(function(k){
    var base=Math.max(prev[k],sameSession?out.session[k]:0);
    out.overall[k]+=Math.max(0,snap.session[k]-base);
    out.overall[k]=Math.max(out.overall[k],snap.overall[k]);
  });
  if(snap.overall.startedAt&&(!out.overall.startedAt
      ||snap.overall.startedAt<out.overall.startedAt))
    out.overall.startedAt=snap.overall.startedAt;
  if(snap.overall.lastTapAt>=out.overall.lastTapAt){
    out.overall.lastTapAt=snap.overall.lastTapAt;
    if(snap.overall.lastNation)out.overall.lastNation=snap.overall.lastNation;
  }
  if(sid){
    out.applied[sid]=mfNormalizeTapBucket(snap.session,false);
    var ids=Object.keys(out.applied);
    if(ids.length>50){
      ids.sort(function(a,b){
        return (out.applied[b].lastTapAt||0)-(out.applied[a].lastTapAt||0);});
      ids.slice(50).forEach(function(id){delete out.applied[id];});
    }
  }
  if(sameSession){
    MF_TAP_ACTIONS.forEach(function(a){
      out.session.counts[a]=Math.max(out.session.counts[a],snap.session.counts[a]);});
    out.session.puppets=Math.max(out.session.puppets,snap.session.puppets);
    out.session.cards=Math.max(out.session.cards,snap.session.cards);
    if(snap.session.startedAt&&(!out.session.startedAt
        ||snap.session.startedAt<out.session.startedAt))
      out.session.startedAt=snap.session.startedAt;
    if(snap.session.lastTapAt>=out.session.lastTapAt){
      out.session.lastTapAt=snap.session.lastTapAt;
      if(snap.session.lastNation)out.session.lastNation=snap.session.lastNation;
    }
  }else if(snap.session.startedAt>out.session.startedAt
      ||(mfTapTotal(out.session)===0&&mfTapTotal(snap.session)>0)){
    out.session=snap.session;
  }
  return out;
}




/* ---- skip-queue-between-puppets chain (pure; unit-tested) ----
   The sheet sends the next ~5 stops in mfChain so the bar can go
   puppet-to-puppet without returning to the queue. Navigation only:
   login/answer/open/sell/gift at the next stop are still own taps.
   Chain item: {id, nation, type, dilemma?}. Encoded base64url JSON
   of compact [id, nation, type, dilemma] rows, capped at 5. */
const MF_CHAIN_MAX = 5;
const MF_CHAIN_TYPES = ['issue', 'pack'];
function mfEncodeChain(items) {
  const rows = (items || []).slice(0, MF_CHAIN_MAX)
    .filter(it => it && it.id && it.nation && MF_CHAIN_TYPES.includes(it.type))
    .map(it => [String(it.id), mfCanonNationName(it.nation), it.type,
      it.dilemma != null ? String(it.dilemma) : '']);
  if (!rows.length) return '';
  const json = JSON.stringify({ v: 1, items: rows });
  const b64 = (typeof btoa !== 'undefined') ? btoa(json)
    : Buffer.from(json, 'utf8').toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function mfDecodeChain(str) {
  if (!str) return [];
  try {
    let b64 = String(str).replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const json = (typeof atob !== 'undefined') ? atob(b64)
      : Buffer.from(b64, 'base64').toString('utf8');
    const parsed = JSON.parse(json);
    const rows = Array.isArray(parsed) ? parsed : (parsed.items || []);
    return rows.slice(0, MF_CHAIN_MAX)
      .filter(r => Array.isArray(r) && r[0] && r[1]
        && MF_CHAIN_TYPES.includes(r[2]))
      .map(r => ({ id: String(r[0]), nation: mfCanonNationName(r[1]),
        type: r[2], ...(r[3] ? { dilemma: String(r[3]) } : {}) }));
  } catch (e) { return []; }
}
/* Done ids accumulated across a chain, comma-joined for the return
   URL (mfDoneChain) so the sheet applies every stop once. */
function mfEncodeDoneChain(ids) {
  return Array.from(new Set((ids || []).map(x => String(x || '').trim())
    .filter(x => /^[A-Za-z0-9_-]+$/.test(x)))).join(',');
}
function mfDecodeDoneChain(str) {
  if (!str) return [];
  return Array.from(new Set(String(str).split(',')
    .map(x => x.trim()).filter(x => /^[A-Za-z0-9_-]+$/.test(x))));
}
function mfNextStopLabel(item) {
  if (!item) return '⬅ Back to queue';
  const kind = { issue: 'Issue', pack: 'Pack' }[item.type] || 'Stop';
  return 'Next: ' + String(item.nation || '').replace(/_/g, ' ')
    + ' ' + kind + ' ▶';
}
/* Build the URL for a chain stop, carrying every sync param plus the
   remaining chain, accumulated done ids and accumulated results.
   Same base-URL shapes as the sheet's itemUrl. */
function mfBuildChainItemUrl(item, opts) {
  const o = opts || {};
  const n = encodeURIComponent(mfCanonNationName(item.nation));
  let base;
  if (item.type === 'issue')
    base = 'https://www.nationstates.net/nation=' + n
      + '/page=show_dilemma/dilemma=' + encodeURIComponent(item.dilemma || '')
      + '/template-overall=none/';
  else
    base = 'https://www.nationstates.net/page=deck/nation=' + n + '/'
      + (o.ultraLight ? 'template-overall=none/' : '');
  let u = base + '?mobilefarm=1&mfkind=' + encodeURIComponent(item.type)
    + '&mfitem=' + encodeURIComponent(item.id)
    + '&mfreturn=' + encodeURIComponent(o.returnUrl || '')
    + '&mfInline=' + (o.inlinePacks === false ? '0' : '1')
    + '&mfSwipe=' + (o.swipeDeck === false ? '0' : '1')
    + '&mfmain=' + encodeURIComponent(mfCanonNationName(o.main))
    + '&mfSellMode=' + (o.sellMode ? '1' : '0')
    + '&mfSellCfg=' + encodeURIComponent(mfEncodeSellCfg(o.sellCfg))
    + '&mfSellTs=' + (o.sellTs || 0)
    + '&mfAutoFlip=' + (o.autoFlip === false ? '0' : '1')
    + '&mfAutoFlipTs=' + (o.autoFlipTs || 0)
    + '&mfUltraLight=' + (o.ultraLight ? '1' : '0')
    + '&mfUltraLightTs=' + (o.ultraLightTs || 0)
    + '&mfSweep=' + (o.sweep === false ? '0' : '1')
    + '&mfSweepTs=' + (o.sweepTs || 0)
    + '&mfTapAny=' + (o.tapAnywhere === false ? '0' : '1')
    + '&mfTapAnyTs=' + (o.tapAnywhereTs || 0)
    + '&mfShake=' + (o.shake === false ? '0' : '1')
    + '&mfShakeTs=' + (o.shakeTs || 0)
    + '&mfShakeSens=' + mfNormalizeShakeSens(o.shakeSens)
    + '&mfShakeSensTs=' + (o.shakeSensTs || 0)
    + '&mfShakeLock=' + mfNormalizeShakeLockout(o.shakeLockout)
    + '&mfShakeLockTs=' + (o.shakeLockoutTs || 0)
    + '&mfAnyInput=' + (o.anyInput === false ? '0' : '1')
    + '&mfAnyInputTs=' + (o.anyInputTs || 0)
    + (o.ultraLight ? '&template=none' : '')
    + '&mfSkipQueue=' + (o.skipQueue === false ? '0' : '1')
    + '&mfSkipTs=' + (o.skipTs || 0)
    + (o.tapSession ? '&mfTapSession=' + encodeURIComponent(o.tapSession)
      + '&mfTapSessionTs=' + (o.tapSessionTs || 0) : '')
    + (o.tapResetTs ? '&mfTapReset=' + o.tapResetTs : '')
    /* No mfTaps snapshot in chain hops: tap stats live in
       localStorage on the NS origin and ride back only on the
       final return to the sheet. Keeps hop URLs short. */;
  const chain = mfEncodeChain(o.chain);
  if (chain) u += '&mfChain=' + encodeURIComponent(chain);
  const done = mfEncodeDoneChain(o.doneChain);
  if (done) u += '&mfDoneChain=' + encodeURIComponent(done);
  if (o.results) u += '&mfResults='
    + encodeURIComponent(mfEncodeResults(o.results));
  if (o.progress && mfEncodeProgress(o.progress))
    u += '&mfProg=' + encodeURIComponent(mfEncodeProgress(o.progress));
  u += '&script=' + encodeURIComponent(mfScriptId(o.main))
    + '&userclick=' + Date.now();
  return u;
}

/* ---- live progress + ETA (v4.0.2, mirrored in sheet) ----
   Live time is foreground farming time only: visible page, recent
   activity, tick gaps capped. Background/away/idle gaps never add
   to liveMs, so ETA is liveMs per handled stop x stops left, never
   total elapsed since build. Snapshot rides mfProg across origins. */
const MF_LIVE_IDLE_MS = 90000, MF_LIVE_GAP_MS = 15000;
function mfProgressNum(v) {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n > 0 ? n : 0;
}
function mfNormalizeProgress(raw) {
  const r = raw || {};
  const total = mfProgressNum(r.total);
  return { v: 1, qid: mfProgressNum(r.qid),
    handled: Math.min(total, mfProgressNum(r.handled)), total,
    liveMs: mfProgressNum(r.liveMs),
    issuesLeft: mfProgressNum(r.issuesLeft),
    packsLeft: mfProgressNum(r.packsLeft), loading: !!r.loading,
    lastTickAt: mfProgressNum(r.lastTickAt),
    lastActivityAt: mfProgressNum(r.lastActivityAt) };
}
function mfEncodeProgress(raw) {
  const p = mfNormalizeProgress(raw);
  if (!p.qid && !p.total) return '';
  return ['1', p.qid, p.handled, p.total, p.liveMs, p.issuesLeft,
    p.packsLeft, p.loading ? 1 : 0, p.lastTickAt,
    p.lastActivityAt].join(',');
}
function mfDecodeProgress(str) {
  if (!str) return null;
  const a = String(str).split(',');
  if (a[0] !== '1' || a.length < 10) return null;
  return mfNormalizeProgress({ qid: a[1], handled: a[2], total: a[3],
    liveMs: a[4], issuesLeft: a[5], packsLeft: a[6],
    loading: a[7] === '1', lastTickAt: a[8], lastActivityAt: a[9] });
}
function mfLiveAdvance(raw, now, visible) {
  const p = mfNormalizeProgress(raw); now = Number(now) || 0;
  if (!visible) { p.lastTickAt = 0; return p; }
  if (p.lastTickAt && now > p.lastTickAt) {
    const gap = now - p.lastTickAt;
    const activeAt = p.lastActivityAt || p.lastTickAt;
    if (gap <= MF_LIVE_GAP_MS && now - activeAt <= MF_LIVE_IDLE_MS + gap)
      p.liveMs += gap;
  }
  p.lastTickAt = now; return p;
}
function mfProgressEtaMs(raw) {
  const p = mfNormalizeProgress(raw);
  const left = Math.max(0, p.total - p.handled);
  if (!left) return 0;
  if (!p.handled || !p.liveMs) return null;
  return Math.round(p.liveMs / p.handled * left);
}
function mfFormatLiveDur(ms) {
  if (ms == null || !Number.isFinite(ms)) return '—';
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (h) return h + 'h ' + m + 'm';
  if (m) return m + 'm ' + (sec < 10 ? '0' : '') + sec + 's';
  return sec + 's';
}
function mfProgressLine(raw) {
  const p = mfNormalizeProgress(raw), eta = mfProgressEtaMs(p);
  const pct = p.total ? Math.round(100 * p.handled / p.total) : 0;
  return p.handled + '/' + p.total + ' handled · ' + pct + '%'
    + ' · live ' + mfFormatLiveDur(p.liveMs)
    + ' · est. remaining ' + (eta == null ? '—' : mfFormatLiveDur(eta))
    + (p.loading ? ' + loading' : '');
}
function mfMergeProgress(local, incoming) {
  const a = mfNormalizeProgress(local), b = mfNormalizeProgress(incoming);
  if (!b.qid && !b.total) return a;
  if (a.qid && b.qid && a.qid !== b.qid) return b.qid > a.qid ? b : a;
  return mfNormalizeProgress({ qid: b.qid || a.qid,
    handled: Math.max(a.handled, b.handled),
    total: Math.max(a.total, b.total),
    liveMs: Math.max(a.liveMs, b.liveMs),
    issuesLeft: b.total >= a.total ? b.issuesLeft : a.issuesLeft,
    packsLeft: b.total >= a.total ? b.packsLeft : a.packsLeft,
    loading: b.loading,
    lastTickAt: Math.max(a.lastTickAt, b.lastTickAt),
    lastActivityAt: Math.max(a.lastActivityAt, b.lastActivityAt) });
}

/* Skip-queue toggle: global, default ON, newest sheet/⚙ change wins
   (same sync as auto-flip). Stored undefined counts as ON. */
function mfResolveSkipSync(param, paramTs, stored, storedTs) {
  const pTs = Number(paramTs) || 0, sTs = Number(storedTs) || 0;
  const valid = ['0','1','true','false'].includes(param);
  if (valid && pTs >= sTs)
    return { skipQueue: mfResolveInlinePref(param, null), ts: pTs, source: 'sheet' };
  return { skipQueue: stored !== false, ts: sTs, source: 'stored' };
}


/* Error records (v3.47.0, pure; unit-tested): trimmed, capped, and a
   short mfErr encoding so the last error rides the return URL back
   to the sheet (different origin — localStorage can't cross). */
function mfTrimErrorText(s, max) {
  const str = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const cap = Math.max(1, Number(max) || 300);
  return str.length > cap ? str.slice(0, cap - 1) + '…' : str;
}
/* Ours vs foreign page error (pure; keep regex in sync with the
   early capture at the top of the file). Our catch sites are ours;
   a global error is ours only when stack/filename names our code.
   No stack (e.g. the deck page's n.location.toUpperCase rejection)
   is the page's, never a Mobile Farm error. */
function mfClassifyErrorSource(o) {
  o = o || {};
  const hay = String(o.stack || '') + ' ' + String(o.filename || '');
  /* Ad/consent stacks are foreign even if an old version filed them
     under mf_errors with src:'ours' (Jeremy v4.0.2 diagnostics). */
  if (/fuseplatform|inmobi|cmp2\.js|publift/i.test(hay)) return 'page';
  if (!/\bmf[A-Z]|__mf|ns-mobile-farm|MobileFarm/.test(hay)
      && /n\.location\.toUpperCase/.test(String(o.msg || ''))) return 'page';
  if (o.src === 'ours' || o.src === 'page') return o.src;
  const where = String(o.where || '');
  if (where !== 'window.onerror' && where !== 'unhandledrejection')
    return 'ours';
  return /\bmf[A-Z]|__mf|ns-mobile-farm|MobileFarm|showPrimary|showPack|showEscape|installEasyInputs|loadCreds/
    .test(hay) ? 'ours' : 'page';
}
function mfMakeErrorRecord(o) {
  o = o || {};
  return {
    t: Number(o.t) || Date.now(),
    v: mfTrimErrorText(o.v || MF_VERSION, 20),
    src: mfClassifyErrorSource(o),
    where: mfTrimErrorText(o.where || 'error', 40),
    msg: mfTrimErrorText(o.msg || 'unknown error', 300),
    stack: String(o.stack || '').split('\n').slice(0, 4).join('\n').slice(0, 500),
    path: mfTrimErrorText(o.path || '', 120),
    branch: mfTrimErrorText(o.branch || '', 40),
    n: Math.max(1, Math.floor(Number(o.n) || 1)),
  };
}
function mfPushErrorRecord(list, rec, max) {
  const cap = Math.max(1, Number(max) || 10);
  const out = (Array.isArray(list) ? list : []).map(r => mfMakeErrorRecord(r));
  const clean = mfMakeErrorRecord(rec);
  const last = out[out.length - 1];
  if (last && last.msg === clean.msg && last.where === clean.where
      && last.src === clean.src) {
    last.t = clean.t; last.n += clean.n;
    if (clean.branch) last.branch = clean.branch;
  } else out.push(clean);
  return out.slice(-cap);
}
function mfEncodeErrParam(rec) {
  if (!rec) return '';
  const r = mfMakeErrorRecord(rec);
  if (r.src === 'page') return ''; /* foreign errors never ride back */
  const payload = JSON.stringify({ t: r.t, v: r.v, src: r.src, where: r.where,
    msg: mfTrimErrorText(r.msg, 160), path: r.path, branch: r.branch });
  try {
    return btoa(unescape(encodeURIComponent(payload)))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  } catch (e) { return ''; }
}
function mfDecodeErrParam(str) {
  if (!str || typeof str !== 'string' || str.length > 2000) return null;
  try {
    const b64 = str.replace(/-/g, '+').replace(/_/g, '/');
    const parsed = JSON.parse(decodeURIComponent(escape(atob(b64))));
    if (!parsed || !parsed.msg) return null;
    return mfMakeErrorRecord(parsed);
  } catch (e) { return null; }
}
function mfRecentError(list, now, maxAgeMs) {
  const arr = Array.isArray(list) ? list : [];
  /* Most recent OURS only — a foreign page error after ours must not
     mask it, and a page error alone never counts. */
  for (let i = arr.length - 1; i >= 0; i--) {
    const rec = mfMakeErrorRecord(arr[i]);
    if (rec.src === 'page') continue;
    const age = (Number(now) || Date.now()) - rec.t;
    return age >= 0 && age <= (Number(maxAgeMs) || 2 * 60 * 60 * 1000)
      ? rec : null;
  }
  return null;
}

/* Request failure labelling (v3.47.0): Safari surfaces a network
   failure as TypeError "Load failed" with no context and often no
   stack — the v3.43.0 deck report. Every fetch we dispatch is
   labelled with which request / card / nation it was, so a failure
   is retry-safe and identifiable instead of an anonymous rejection. */
function mfIsLoadFailed(e) {
  return /load failed|failed to fetch|networkerror|network request failed/i
    .test(String(e && e.message || e || ''));
}
function mfRequestFailureMessage(context, e, retryHint) {
  const ctx = mfTrimErrorText(context || 'request', 120);
  const hint = retryHint
    || 'nothing was marked processed; tap to retry when ready';
  if (mfIsLoadFailed(e))
    return ctx + ': Load failed (network) — ' + hint + '.';
  const msg = mfTrimErrorText(e && e.message || e || 'unknown error', 160);
  return ctx + ': ' + msg + ' — ' + hint + '.';
}
function mfLabelRequestError(context, e, retryHint) {
  const err = new Error(mfRequestFailureMessage(context, e, retryHint));
  err.mfContext = context || 'request';
  try { err.cause = e; } catch (err2) {}
  /* Keep the original stack under ours so classification still sees
     mf* frames and diagnostics keep the real origin. */
  if (e && e.stack) err.stack = String(err.stack || '') + '\ncaused by: ' + e.stack;
  return err;
}

/* Build the Back-to-queue URL. Strips any stale done/mfResults already
   on the return URL so params never duplicate, and rejects non-http(s)
   return URLs (caller falls back to history). */
function mfBuildReturnUrl(ret, item, results, doneChain, taps, errRec, progress) {
  if (!ret || !/^https?:\/\//i.test(ret)) return null;
  const hashAt = ret.indexOf('#');
  const hash = hashAt >= 0 ? ret.slice(hashAt) : '';
  let base = hashAt >= 0 ? ret.slice(0, hashAt) : ret;
  base = base.replace(/([?&])(done|mfResults|mfDoneChain|mfTaps|mfBank|mfErr|mfProg)=[^&]*/g, '$1')
    .replace(/[?]&+/, '?').replace(/[?&]$/, '');
  let u = base + (base.includes('?') ? '&' : '?')
    + 'done=' + encodeURIComponent(item || '');
  const done = mfEncodeDoneChain(doneChain);
  if (done) u += '&mfDoneChain=' + encodeURIComponent(done);
  if (results) u += '&mfResults=' + encodeURIComponent(mfEncodeResults(results));
  if (taps) u += '&mfTaps=' + encodeURIComponent(mfEncodeTapStats(taps));
  const errParam = mfEncodeErrParam(errRec);
  if (errParam) u += '&mfErr=' + encodeURIComponent(errParam);
  if (progress && mfEncodeProgress(progress))
    u += '&mfProg=' + encodeURIComponent(mfEncodeProgress(progress));
  return u + hash;
}
/* NationStates form submits and redirects can drop our query params.
   A sheet session therefore stays "active" in sessionStorage for a
   while after the last sheet-generated link, so landing pages without
   params still get the flow buttons (incl. Back to queue). */
const MF_ACTIVE_WINDOW_MS = 2 * 60 * 60 * 1000;
/* Card 6271913 season 4 has its own ask/bid userscript
   (card-askbid.user.js); Mobile Farm must never trigger there. */
function mfIsAskBidCardPage(href) {
  const s = String(href || '');
  const card = s.match(/card=(\d+)/);
  const season = s.match(/season=(\d+)/);
  return /page=deck\b/.test(s) && !!card && card[1] === '6271913' &&
    !!season && season[1] === '4';
}
function mfShouldActivate(hasParam, activeAt, now) {
  if (hasParam) return true;
  const t = Number(activeAt) || 0;
  return t > 0 && (now - t) >= 0 && (now - t) <= MF_ACTIVE_WINDOW_MS;
}
/* ---- settings storage (pure; unit-tested) ----
   Settings are written to BOTH GM storage (when the manager supports
   it) and localStorage. GM writes can be async in some managers
   (iOS Userscripts included) and lost if the page reloads right
   after saving, while a stale GM copy would then shadow the fresh
   localStorage copy on read. So every save is timestamp-wrapped and
   reads pick the NEWER copy; legacy unwrapped values count as t=0. */
function mfWrapStored(data, now) {
  return JSON.stringify({ mfv: 1, t: Number(now) || 0, data });
}
function mfUnwrapStored(raw) {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const v = JSON.parse(raw);
    if (v && v.mfv === 1 && 'data' in v) return { t: Number(v.t) || 0, data: v.data };
    return { t: 0, data: v }; /* legacy plain object */
  } catch (e) { return null; }
}
function mfPickStored(gmRaw, lsRaw) {
  const gm = mfUnwrapStored(gmRaw);
  const ls = mfUnwrapStored(lsRaw);
  if (!gm) return ls ? ls.data : null;
  if (!ls) return gm.data;
  return (ls.t >= gm.t ? ls : gm).data; /* tie: localStorage is sync */
}
/* Sheet sync params (mfInline/mfSwipe/mfSellMode/mfSellCfg/mfmain)
   win and re-save prefs on every page load. After a settings save we
   reload to apply, so strip them from the URL first or the reload
   would immediately revert the toggles/main the user just saved. */
/* Inline-sell is ONE global setting for all puppets. The sheet sends
   mfSellMode + mfSellTs (when it last changed there); a ⚙ save stamps
   sellModeTs. Whichever change is NEWER wins, so saving in ⚙ is not
   reverted by the next puppet's queue link, and a later sheet change
   still takes over. Ties/legacy (ts 0) keep the old sheet-wins rule. */
function mfResolveSellSync(paramMode, paramTs, storedMode, storedTs) {
  const pTs = Number(paramTs) || 0, sTs = Number(storedTs) || 0;
  const valid = ['0','1','true','false'].includes(paramMode);
  if (valid && pTs >= sTs)
    return { sellMode: mfResolveInlinePref(paramMode, null), ts: pTs, source: 'sheet' };
  return { sellMode: storedMode === true, ts: sTs, source: 'stored' };
}
/* Auto-flip is likewise one global setting for all puppets, default
   ON: sheet mfAutoFlip + mfAutoFlipTs vs a ⚙ save's autoFlipTs,
   newest change wins. Stored undefined (pre-feature) counts as ON. */
function mfResolveAutoFlipSync(param, paramTs, stored, storedTs) {
  const pTs = Number(paramTs) || 0, sTs = Number(storedTs) || 0;
  const valid = ['0','1','true','false'].includes(param);
  if (valid && pTs >= sTs)
    return { autoFlip: mfResolveInlinePref(param, null), ts: pTs, source: 'sheet' };
  return { autoFlip: stored !== false, ts: sTs, source: 'stored' };
}
/* Template none / ultra-light: same global newest-wins sync, default
   OFF. Sheet mfUltraLight + mfUltraLightTs vs a ⚙ save's ultraLightTs. */
function mfResolveUltraLightSync(param, paramTs, stored, storedTs) {
  const pTs = Number(paramTs) || 0, sTs = Number(storedTs) || 0;
  const valid = ['0','1','true','false'].includes(param);
  if (valid && pTs >= sTs)
    return { ultraLight: mfResolveInlinePref(param, null), ts: pTs, source: 'sheet' };
  return { ultraLight: stored === true, ts: sTs, source: 'stored' };
}
/* Sweep-to-trigger: same global newest-wins sync, default ON.
   Sheet mfSweep + mfSweepTs vs a ⚙ save's sweepTs. */
function mfResolveSweepSync(param, paramTs, stored, storedTs) {
  const pTs = Number(paramTs) || 0, sTs = Number(storedTs) || 0;
  const valid = ['0','1','true','false'].includes(param);
  if (valid && pTs >= sTs)
    return { sweep: mfResolveInlinePref(param, null), ts: pTs, source: 'sheet' };
  return { sweep: stored !== false, ts: sTs, source: 'stored' };
}
/* Sweep gesture state machine (pure; unit-tested). Finger down,
   then ANY swipe/scroll motion (>=48px, any direction, any speed —
   a slow scroll drag counts exactly like a fast flick) fires once,
   same as tapping the current big bar. Without lifting, sweeping
   back the opposite way fires again (alternating direction within
   one touch), 350ms cooldown between fires. Lifting resets
   direction, so the next touch may sweep any way. Every result
   carries a reason for diagnostics. */
const MF_SWEEP_PX = 48, MF_SWEEP_COOLDOWN_MS = 350;
/* Any-input mode: the smallest human motion counts — 2px instead of
   48px, and no alternating-direction requirement (continued motion
   refires after the same 350ms cooldown). */
const MF_ANY_INPUT_MOVE_PX = 2, MF_ANY_INPUT_SHAKE_DELTA = 3;
function mfAnyInputThresholds(anyInput) {
  /* Shake is NOT lowered by any-input (v3.40.0): sensitivity +
     single-motion/stop rule govern it in every mode. */
  return { movePx: anyInput ? MF_ANY_INPUT_MOVE_PX : MF_SWEEP_PX,
    shakeDelta: null };
}
function mfSweepStep(state, ev, opts) {
  const anyInput = !!(opts && opts.anyInput);
  const threshold = mfAnyInputThresholds(anyInput).movePx;
  const st = Object.assign({ active: false, x: 0, y: 0, t: 0,
    dirX: 0, dirY: 0, lastFireAt: -Infinity }, state || {});
  if (!ev) return { state: st, fire: false, reason: 'no-event' };
  if (ev.type === 'down') {
    return { state: { active: true, x: ev.x, y: ev.y, t: ev.t,
      dirX: 0, dirY: 0, lastFireAt: st.lastFireAt },
      fire: false, reason: 'down' };
  }
  if (ev.type === 'up' || ev.type === 'cancel') {
    st.active = false; st.dirX = 0; st.dirY = 0;
    return { state: st, fire: false, reason: ev.type };
  }
  if (ev.type !== 'move' || !st.active)
    return { state: st, fire: false, reason: 'inactive' };
  const dx = ev.x - st.x, dy = ev.y - st.y;
  const dist = Math.hypot(dx, dy);
  if (dist < threshold)
    return { state: st, fire: false, reason: 'too-short' };
  const dirX = dx / dist, dirY = dy / dist;
  const alternating = anyInput || !(st.dirX || st.dirY)
    || (dirX * st.dirX + dirY * st.dirY) < 0;
  const cooled = ev.t - st.lastFireAt >= MF_SWEEP_COOLDOWN_MS;
  /* Re-anchor either way: fired, wrong direction, or cooldown —
     the next segment is measured from here. */
  st.x = ev.x; st.y = ev.y; st.t = ev.t;
  if (alternating && cooled) {
    st.dirX = dirX; st.dirY = dirY; st.lastFireAt = ev.t;
    return { state: st, fire: true, reason: 'fired' };
  }
  return { state: st, fire: false,
    reason: alternating ? 'cooldown' : 'same-direction' };
}
/* Where a sweep may START (pure; unit-tested). The v3.27 bug: whole
   <form>s and the card were excluded, and the issue form / deck /
   card cover nearly the whole phone screen — so sweeps on the
   Answer, Open pack and Sell screens started on an excluded
   surface and never fired. Now containers, text, form backgrounds
   and card backgrounds all count. Only the actual controls are
   excluded: captcha, settings/diagnostics, inputs, and the real
   link/button itself (issue options included) — a sweep starting
   ON an option must not also answer with the highlighted one.
   Manual pack processing keeps its own card swipe (keep/gift/
   sell/junk), so the card row is excluded there; in inline-sell
   the bar IS Sell/Gift/Confirm, so the card counts. */
function mfSweepStart(info, ctx) {
  const i = info || {}, c = ctx || {};
  const no = (reason) => ({ allowed: false, reason });
  if (i.inSettings) return no('settings');
  if (i.inMotionOverlay) return no('motion-overlay');
  if (i.inDiag) return no('diagnostics');
  if (i.inCaptcha) return no('captcha');
  if (['mf-gear', 'mf-escape', 'mf-manual', 'mf-diag'].includes(i.id))
    return no('own-control');
  if (['INPUT', 'TEXTAREA', 'SELECT', 'IFRAME'].includes(i.tag))
    return no('input');
  if (i.isIssueOption) return no('issue-option');
  if (i.inButton || i.inLink) return no('control');
  if (i.inCardRow && c.manualPack) return no('manual-card-swipe');
  return { allowed: true,
    reason: i.inCard || i.inCardRow ? 'card'
      : i.inForm ? 'form-container' : 'page' };
}
/* Which bar a sweep fires (pure; unit-tested): exactly the current
   bar state — login, answer, open pack, sell fetch, sell confirm,
   gift, next/back, proceed — never a stale button from an earlier
   state. `current` is set by whichever render last claimed the bar
   (showPrimary / showPack / login submit); a visible pack button
   keeps the claim over the Back bar beside it. Locked (request in
   flight / captcha unsolved), transient (fetching/submitting
   label) and settings-open all ignore the sweep, like a tap. */
function mfSweepAction(s) {
  const st = s || {};
  const no = (reason) => ({ action: null, reason, label: '' });
  if (st.settingsOpen) return no('settings-open');
  if (st.motionOverlay) return no('motion-overlay');
  if (st.locked) return no(st.captchaLocked ? 'captcha-locked' : 'locked');
  const current = st.current
    || (st.login && st.login.present ? 'login'
      : st.pack && st.pack.visible ? 'pack' : 'primary');
  if (current === 'login') {
    if (!st.login || !st.login.present) return no('login-gone');
    if (st.login.disabled) return no('login-disabled');
    return { action: 'login', reason: 'fired',
      label: st.login.label || 'Log in' };
  }
  if (current === 'pack') {
    if (!st.pack || !st.pack.visible || !st.pack.hasFn)
      return no('pack-gone');
    if (st.pack.disabled) return no('pack-disabled');
    return { action: 'pack', reason: 'fired',
      label: st.pack.label || 'Open pack' };
  }
  if (!st.primary || !st.primary.present || !st.primary.hasFn)
    return no('no-bar');
  if (!st.primary.actionable) return no('transient');
  if (st.primary.disabled) return no('bar-disabled');
  return { action: 'primary', reason: 'fired',
    label: st.primary.label || '' };
}

/* Easy inputs (tap anywhere / shake / any-input): same global
   newest-wins sync as sweep, default ON (shake also needs the
   one-time Enable permission tap). Pure helpers unit-tested. */
function mfResolveEasyInputSync(param, paramTs, stored, storedTs) {
  const pTs = Number(paramTs) || 0, sTs = Number(storedTs) || 0;
  const valid = ['0','1','true','false'].includes(param);
  if (valid && pTs >= sTs)
    return { value: mfResolveInlinePref(param, null), ts: pTs, source: 'sheet' };
  return { value: stored !== false, ts: sTs, source: 'stored' };
}
const MF_TRIGGER_COOLDOWN_MS = 350;
function mfTriggerCooldownOk(lastAt, now) {
  return (Number(now) || 0) - (Number(lastAt) || -Infinity)
    >= MF_TRIGGER_COOLDOWN_MS;
}
/* Tap gesture (pure helper; trigger removed v3.47.0): short, near-stationary touch on a non-interactive
   surface (mfSweepStart exclusions). A sweep is not a tap. */
function mfTapGesture(start, end) {
  if (!start || !end) return { fire: false, reason: 'no-touch' };
  const ms = end.t - start.t;
  const dist = Math.hypot(end.x - start.x, end.y - start.y);
  if (dist > 16) return { fire: false, reason: 'moved' };
  if (ms > 600) return { fire: false, reason: 'held' };
  return { fire: true, reason: 'tap' };
}
/* Shake = ONE distinct motion = ONE action (v3.40.0). Sensitivity
   sets how hard the motion must be (intensity = m/s^2 away from
   resting gravity, or sample-to-sample change, whichever is bigger).
   After firing, the phone must come to a near-stop (intensity below
   the stop level) and STAY stopped for MF_SHAKE_STOP_MS before the
   next shake can fire — continuous shaking never refires, so a shake
   is a discrete gesture like a tap (rules audit). Any-input mode no
   longer lowers shake to a tiny motion; sensitivity governs. */
const MF_SHAKE_STOP_MS = 300;
const MF_SHAKE_SENS_DEFAULT = 8;
const MF_SHAKE_STOP_LEVEL = 1.5;
const MF_SHAKE_SENSITIVITIES = {
  low:    { fire: 12, stop: 1.5 },
  medium: { fire: 8,  stop: 1.5 },
  high:   { fire: 5,  stop: 1.5 },
};
const MF_SHAKE_THRESHOLD = 18; /* legacy export: medium ~ mag 17.8 */
function mfNormalizeShakeSens(v) {
  if (v === 'low') return 12;
  if (v === 'medium') return 8;
  if (v === 'high') return 5;
  if (v == null || v === '') return MF_SHAKE_SENS_DEFAULT;
  const n = Number(v);
  if (!isFinite(n)) return MF_SHAKE_SENS_DEFAULT;
  return Math.min(30, Math.max(1, Math.round(n * 10) / 10));
}
function mfResolveShakeSensSync(param, paramTs, stored, storedTs) {
  const pTs = Number(paramTs) || 0, sTs = Number(storedTs) || 0;
  if (param != null && param !== '' && (isFinite(Number(param)) || ['low','medium','high'].includes(param)) && pTs >= sTs)
    return { value: mfNormalizeShakeSens(param), ts: pTs, source: 'sheet' };
  return { value: mfNormalizeShakeSens(stored), ts: sTs, source: 'stored' };
}
/* Shake lockout: how long the phone must stay stopped after a shake
   before the next can fire (ms, default 300, range 0-2000). */
function mfNormalizeShakeLockout(v) {
  if (v == null || v === '') return MF_SHAKE_STOP_MS;
  const n = Number(v);
  if (!isFinite(n)) return MF_SHAKE_STOP_MS;
  return Math.min(2000, Math.max(0, Math.round(n)));
}
function mfResolveShakeLockoutSync(param, paramTs, stored, storedTs) {
  const pTs = Number(paramTs) || 0, sTs = Number(storedTs) || 0;
  if (param != null && param !== '' && isFinite(Number(param)) && pTs >= sTs)
    return { value: mfNormalizeShakeLockout(param), ts: pTs, source: 'sheet' };
  return { value: mfNormalizeShakeLockout(stored), ts: sTs, source: 'stored' };
}
function mfShakeStep(state, sample, t, opts) {
  const sens = { fire: mfNormalizeShakeSens(opts && opts.sensitivity), stop: MF_SHAKE_STOP_LEVEL };
  const lockoutMs = mfNormalizeShakeLockout(opts && opts.lockoutMs);
  const st = Object.assign({ phase: 'ready', stopSince: null,
    lastFireAt: -Infinity, prev: null }, state || {});
  const a = sample || {};
  if ([a.x, a.y, a.z].some(v => v == null || !isFinite(v)))
    return { state: st, fire: false, reason: 'no-motion' };
  const mag = Math.hypot(a.x, a.y, a.z);
  const prev = st.prev;
  const delta = prev
    ? Math.hypot(a.x - prev.x, a.y - prev.y, a.z - prev.z) : 0;
  st.prev = { x: a.x, y: a.y, z: a.z };
  const intensity = Math.max(Math.abs(mag - 9.81), delta);
  if (st.phase === 'wait-stop') {
    if (intensity < sens.stop) {
      if (st.stopSince == null) st.stopSince = t;
      if (t - st.stopSince >= lockoutMs) {
        st.phase = 'ready'; st.stopSince = null;
        return { state: st, fire: false, reason: 'rearmed', mag, intensity };
      }
      return { state: st, fire: false, reason: 'stopping', mag, intensity };
    }
    st.stopSince = null;
    return { state: st, fire: false, reason: 'wait-stop', mag, intensity };
  }
  if (intensity < sens.fire)
    return { state: st, fire: false, reason: 'below-threshold',
      mag, intensity };
  /* One motion, one action: whatever happens next, this motion is
     spent until the phone stops for MF_SHAKE_STOP_MS. */
  st.phase = 'wait-stop'; st.stopSince = null;
  if (!mfTriggerCooldownOk(st.lastFireAt, t))
    return { state: st, fire: false, reason: 'cooldown', mag, intensity };
  st.lastFireAt = t;
  return { state: st, fire: true, reason: 'shake', mag, intensity };
}
/* Motion permission (v3.34.0, pure; unit-tested): iOS Safari grants
   DeviceMotion per session/origin from a user gesture only — no
   permanent grant for websites. Auto-arm piggybacks the first tap,
   ONLY while shake is ON; shake OFF never requests permission. */
function mfMotionArmDecision(st) {
  st = st || {};
  if (!st.shakeOn) return { action: 'none', status: 'off' };
  if (st.armed) return { action: 'none', status: 'listening' };
  if (!st.supported) return { action: 'none', status: 'unsupported on this browser' };
  if (!st.needsPermission) return { action: 'listen', status: 'listening' };
  if (st.promptInFlight) return { action: 'none', status: 'motion: asking…' };
  if (st.prompted) return { action: 'none', status: 'motion: tap Enable shake to retry' };
  return { action: 'request', status: 'motion: tap overlay to enable' };
}

/* Motion overlay (v3.35.0, pure; unit-tested): iOS will not show the
   permission prompt without a user gesture, and the piggyback first
   tap did not reliably surface it — so when shake is ON and motion
   is not armed this session, a prominent overlay asks for the tap.
   That tap ONLY requests permission (never fires the bar). Hidden
   on captcha/settings, when armed/off/unsupported/no-permission
   needed, or after "Not now" dismisses it for the session. Denied
   shows retry + dismiss. */
function mfMotionOverlayDecision(st) {
  st = st || {};
  const hide = (reason) => ({ show: false, mode: 'hidden', reason });
  if (!st.shakeOn) return hide('off');
  if (st.armed) return hide('armed');
  if (!st.supported) return hide('unsupported');
  if (!st.needsPermission) return hide('no-permission-needed');
  if (st.dismissed) return hide('dismissed');
  if (st.inCaptcha) return hide('captcha');
  if (st.inSettings) return hide('settings');
  if (st.inLogin) return hide('login'); /* login screen covers overlay: never block invisibly */
  if (st.promptInFlight) return { show: true, mode: 'asking', reason: 'asking' };
  if (st.denied) return { show: true, mode: 'denied', reason: 'denied' };
  return { show: true, mode: 'enable', reason: 'not-armed' };
}
/* Big-bar click gate (v3.48.0, pure; unit-tested): a tap must never
   die silently. The login submit (native form post) is NEVER blocked
   by the motion overlay or its grace window — the opaque login
   screen sits above the overlay, so blocking there read as a dead
   button. Only a genuinely dispatched request (locked) or a spent
   login stops it, and the caller shows the reason. Other bars keep
   the overlay/grace pause. */
function mfBarClickDecision(st) {
  st = st || {};
  if (st.disabled) return { allow: false, reason: 'button disabled' };
  if (st.locked) return { allow: false, reason: 'request already sent — waiting for it to return' };
  if (!st.isLogin && st.overlay) return { allow: false, reason: 'motion overlay up' };
  if (!st.isLogin && st.grace) return { allow: false, reason: 'motion grace window' };
  return { allow: true, reason: 'tap' };
}

/* Dilemma answer form data (v3.49.0, pure; unit-tested): the
   browser builds the entry list AFTER the submit event handlers
   run, and disabled controls are excluded — so disabling the
   chosen option button in a click/submit handler drops its
   name=value (the choice) and NationStates answers "invalid
   choice". The lock must exempt the submitter; everything else
   can still be disabled for simultaneity. This mirrors the
   browser's entry-list rules for the controls on an issue form:
   named, enabled controls; buttons only when they are the
   submitter; checkboxes/radios only when checked. */
function mfDilemmaFormEntries(controls, submitterIndex) {
  const out = [];
  (controls || []).forEach((c, i) => {
    if (!c || !c.name || c.disabled) return;
    const type = String(c.type || '').toLowerCase();
    const isButton = type === 'submit' || type === 'button'
      || type === 'image' || type === 'reset' || c.tag === 'BUTTON';
    if (isButton && i !== submitterIndex) return;
    if ((type === 'checkbox' || type === 'radio') && !c.checked) return;
    out.push([c.name, c.value == null ? '' : String(c.value)]);
  });
  return out;
}
function mfRestrictedDisableDecision(st) {
  st = st || {};
  if (st.disabled) return false; /* already disabled: leave/restore as-is */
  if (st.isExcept) return false; /* the submitter: disabling drops its value */
  if (st.isOwn) return false; /* our own chrome */
  return true;
}
function mfDilemmaDiagLine(options, chosenIndex) {
  const opts = (options || []).map((o, i) =>
    (i === chosenIndex ? '*' : '') + i + ':'
    + (o && o.name ? o.name : '(no name)')
    + '=' + (o && o.value != null && o.value !== '' ? o.value : '(empty)')
    + ' type=' + ((o && o.type) || 'submit')
    + ' form=' + ((o && o.method) || 'get') + ' '
    + ((o && o.action) || '(no action)'));
  return 'dilemma options (* = highlighted): '
    + (opts.length ? opts.join(' | ') : '(none found)');
}
/* Key press / mouse wheel in any-input mode (pure; unit-tested).
   Same exclusions as every trigger: settings, diagnostics, captcha,
   inputs, and the actual link/button itself (native behavior). */
function mfAnyInputEvent(kind, detail) {
  const d = detail || {};
  const no = (reason) => ({ fire: false, reason });
  if (!d.anyInput) return no('any-input-off');
  if (d.inSettings) return no('settings');
  if (d.inDiag) return no('diagnostics');
  if (d.inCaptcha) return no('captcha');
  if (d.inInput) return no('input');
  if (d.inControl) return no('control');
  if (kind === 'key') return d.key
    ? { fire: true, reason: 'key' } : no('no-key');
  if (kind === 'wheel') return (d.deltaX || d.deltaY)
    ? { fire: true, reason: 'wheel' } : no('no-wheel');
  return no('unknown-kind');
}
/* Rules-audit fixes (v3.40.0, pure; unit-tested).
   Identification: tool + version + author contact (repo) + user.
   Trigger classes: answering an issue is tap-on-bar or one discrete
   shake (single motion + stop lockout) only; restricted
   card actions (open pack / sell / gift / junk) need a fresh discrete
   gesture (tap anywhere or a deliberate 48px alternating sweep);
   any-input tiny motion, key, wheel, mouse-move and momentum
   scroll fire ONLY non-restricted navigation states. */
const MF_VERSION = '4.0.4';
function mfScriptId(main) {
  const m = mfCanonNationName(main) || 'unknown';
  return 'MobileFarm_' + MF_VERSION.replace(/\./g, '_')
    + '__by_' + m + '__usedBy_' + m
    + '__contact_github.com/nswa9002/ns-mobile-farm';
}
function mfActionClass(label, current) {
  if (current === 'login') return 'navigation';
  if (current === 'pack') return 'restricted';
  const l = String(label || '');
  if (/answer/i.test(l)) return 'answer';
  if (/open (next )?pack|confirm sell|\bsell\b|\bgift\b|\bjunk\b/i.test(l))
    return 'restricted';
  return 'navigation';
}
function mfRulesTriggerGate(via, actionClass) {
  /* v3.47.0: swipe/sweep, tap-anywhere and any-input triggers are
     REMOVED. The only inputs are tapping the big button itself
     (direct click, never through this gate) or motion mode: one
     discrete shake (single motion + stop lockout). */
  if (via !== 'shake')
    return { allowed: false, reason: 'tap-big-button-or-shake-only' };
  if (actionClass === 'answer')
    return { allowed: true, reason: 'answer-discrete-shake' };
  if (actionClass === 'restricted')
    return { allowed: true, reason: 'discrete-shake' };
  return { allowed: true, reason: 'navigation-shake' };
}
/* Stamp script=/userclick= at tap/submit time, replacing any stale
   pair a built link/form already carries. */
function mfStampIdentified(href, main, now) {
  try {
    const url = new URL(href, 'https://www.nationstates.net/');
    url.searchParams.set('script', mfScriptId(main));
    url.searchParams.set('userclick', String(now || Date.now()));
    return url.toString();
  } catch (e) {
    const sep = String(href).includes('?') ? '&' : '?';
    return href + sep + 'script=' + encodeURIComponent(mfScriptId(main))
      + '&userclick=' + (now || Date.now());
  }
}
/* Append template=none (bare NationStates template) to a URL, once.
   Path-style template-overall=none is added by link builders; this
   query form rides links/forms/fetches we construct or carry. */
function mfApplyTemplateNone(href) {
  try {
    const u = new URL(href);
    if (u.searchParams.get('template') !== 'none')
      u.searchParams.set('template', 'none');
    return u.toString();
  } catch (e) {
    return href + (String(href).includes('?') ? '&' : '?') + 'template=none';
  }
}
function mfStripSyncParams(href) {
  try {
    const u = new URL(href);
    for (const k of ['mfInline', 'mfSwipe', 'mfSellMode', 'mfSellCfg', 'mfSellTs', 'mfAutoFlip', 'mfAutoFlipTs', 'mfUltraLight', 'mfUltraLightTs', 'mfSweep', 'mfSweepTs', 'mfTapAny', 'mfTapAnyTs', 'mfShake', 'mfShakeTs', 'mfShakeSens', 'mfShakeSensTs', 'mfShakeLock', 'mfShakeLockTs', 'mfAnyInput', 'mfAnyInputTs', 'mfSkipQueue', 'mfSkipTs', 'mfmain', 'mfTaps', 'mfTapSession', 'mfTapSessionTs', 'mfTapReset', 'mfBank']) {
      u.searchParams.delete(k);
    }
    return u.toString();
  } catch (e) { return href; }
}

/* Bar lockout watchdog: a lock exists only while a dispatched
   request is in flight (fetch sent / form submit fired / page ajax
   clicked) — never on the tap itself, never on page arrival or
   navigation. If a dispatched request never returns within the
   window, the lock auto-releases and the actionable state is
   restored. Captcha lock is exempt: it waits on the user, not us. */
const MF_LOCK_WATCHDOG_MS = 15000;
function mfLockWatchdogDue(lockedAt, now, exempt) {
  return !exempt && lockedAt > 0 && now - lockedAt >= MF_LOCK_WATCHDOG_MS;
}

/* ---- v4.0.3: userscript-owned queue (pure; unit-tested) ----
   The sheet is no longer required: settings, queue build/state,
   progress and tap stats live in GM/localStorage on the NS origin.
   Queue item/build shapes mirror the old sheet exactly so existing
   stop URLs, chain hops and return params keep working. */
const MF_HOME_URL = 'https://www.nationstates.net/?mfhome=1';
function mfParsePuppets(text) {
  const out = [], seen = {};
  String(text || '').split(/\r?\n/).forEach(line => {
    const parts = line.split(',');
    const name = mfCanonNationName(parts[0]);
    if (!name || seen[name]) return; seen[name] = 1;
    const pw = parts.slice(1).join(',').trim();
    out.push(pw ? { nation: name, password: pw } : { nation: name });
  });
  return out;
}
function mfParseIssuesPacks(xml) {
  const issues = []; let m;
  const re = /<ISSUE\s+id="(\d+)"/g;
  while ((m = re.exec(String(xml || '')))) issues.push(m[1]);
  const pm = String(xml || '').match(/<PACKS>(\d+)<\/PACKS>/);
  return { issues, packs: pm ? parseInt(pm[1], 10) : 0 };
}
function mfItemsForResult(r, seq) {
  const items = []; let n = Number(seq) || 0;
  (r.issues || []).forEach(id => items.push(
    { id: 'i' + (++n), nation: r.nation, type: 'issue',
      dilemma: String(id), status: 'todo' }));
  for (let k = 0; k < (r.packs || 0); k++)
    items.push({ id: 'i' + (++n), nation: r.nation, type: 'pack', status: 'todo' });
  return { items, seq: n };
}
const MF_BUILD_BASE_SPACING_MS = 700;
const MF_BUILD_MAX_ATTEMPTS = 3; /* first try + up to two retries */
const MF_BUILD_LEASE_TTL_MS = 20000;
/* Random check order (v4.0.4): Fisher-Yates shuffle of nation
   names; rng injectable for tests. The shuffled order is persisted
   in build.puppets, and remaining puppets are reshuffled on each
   build resume (mfShuffleBuildRemaining). */
function mfShuffleNames(names, rng) {
  const out = (names || []).slice();
  const rand = typeof rng === 'function' ? rng : Math.random;
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(rand() * (i + 1)));
    const tmp = out[i]; out[i] = out[j]; out[j] = tmp;
  }
  return out;
}
function mfNewBuildState(puppets, now, rng) {
  return { total: puppets.length,
    puppets: mfShuffleNames(puppets.map(p => p.nation), rng),
    queried: [], failed: [],
    attempts: {}, nextRetryAt: {}, failStreak: 0,
    spacingMs: MF_BUILD_BASE_SPACING_MS, pauseUntil: 0,
    complete: false, note: '', paused: false,
    seq: 0, lastQueryAt: 0, startedAt: Number(now) || Date.now() };
}
function mfBuildFailureKind(e) {
  const status = Number(e && e.status) || 0;
  const msg = String(e && e.message || e || '');
  if (status === 404 || /\bHTTP 404\b/.test(msg)) return 'ceased-404';
  if (status === 409 || /\bHTTP 409\b/.test(msg)) return 'conflict-409';
  if (status === 429 || /\bHTTP 429\b/.test(msg)) return 'rate-limit-429';
  if (status === 401 || status === 403 || /\bHTTP 40[13]\b/.test(msg))
    return 'auth-' + (status || 401);
  if (mfIsLoadFailed(e)) return 'load-failed';
  if (status) return 'http-' + status;
  return 'error';
}
/* Retry policy (pure): 404 ceased is terminal, auth is terminal
   (retrying 488 puppets with a bad password is the storm), network /
   409 / 429 / 5xx retry up to two more times with backoff. A streak
   of Load failed widens spacing and pauses the whole build. */
function mfBuildFailureDecision(e, attempt, failStreak, now) {
  const kind = mfBuildFailureKind(e);
  const tries = Math.max(1, Math.floor(Number(attempt) || 1));
  const streak = kind === 'load-failed'
    ? Math.max(0, Math.floor(Number(failStreak) || 0)) + 1 : 0;
  const spacingMs = Math.min(10000,
    MF_BUILD_BASE_SPACING_MS * Math.pow(2, Math.min(4, streak)));
  const pauseMs = streak >= 5 ? 20000 : streak >= 3 ? 8000 : 0;
  const terminalKind = kind === 'ceased-404' || kind.startsWith('auth-');
  const retry = !terminalKind && tries < MF_BUILD_MAX_ATTEMPTS;
  let delayMs = 0;
  if (retry) {
    if (kind === 'conflict-409') delayMs = 30000 * tries;
    else if (kind === 'rate-limit-429')
      delayMs = Math.max(5000, Number(e && e.retryAfterMs) || 0);
    else delayMs = Math.min(30000, 2000 * Math.pow(2, tries - 1))
      + pauseMs;
  }
  return { kind, retry, terminal: !retry, attempt: tries,
    failStreak: streak, spacingMs, pauseMs, delayMs,
    nextRetryAt: retry ? (Number(now) || Date.now()) + delayMs : 0,
    label: kind === 'ceased-404' ? 'ceased (404)'
      : kind === 'load-failed' ? 'Load failed'
      : kind.replace(/-/g, ' ') };
}
function mfRateLimitWaitMs(remaining, resetSec) {
  const rem = Number(remaining), reset = Number(resetSec) || 0;
  if (!isFinite(rem) || reset <= 0) return 0;
  if (rem <= 2) return Math.min(60000, reset * 1000);
  if (rem <= 10)
    return Math.min(10000, Math.ceil(reset * 1000 / (rem + 1)));
  return 0;
}
/* One builder across pages/tabs: a lease in localStorage with owner
   + expiry. Fresh lease held by another page = read progress only. */
function mfBuildLeaseDecision(lease, owner, now) {
  const t = Number(now) || Date.now();
  if (!lease || !lease.owner || Number(lease.expiresAt) <= t)
    return { acquire: true, reason: 'free-or-expired', waitMs: 0 };
  if (lease.owner === owner)
    return { acquire: true, reason: 'own-lease', waitMs: 0 };
  return { acquire: false, reason: 'held-by-other-page',
    waitMs: Math.max(250, Number(lease.expiresAt) - t + 250) };
}
function mfNormalizeBuildState(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const uniq = (list) => [...new Set((Array.isArray(list) ? list : [])
    .map(n => mfCanonNationName(n)).filter(Boolean))];
  const puppets = uniq(raw.puppets);
  const queried = uniq(raw.queried).filter(n => puppets.includes(n));
  const failedByNation = {};
  (Array.isArray(raw.failed) ? raw.failed : []).forEach(entry => {
    const text = String(entry || '');
    const m = text.match(/^([a-z0-9_]+)\s*\((.*)\)$/i);
    const nation = mfCanonNationName(m ? m[1] : text.split(/\s+/)[0]);
    if (nation) failedByNation[nation] = nation + ' ('
      + mfTrimErrorText(m ? m[2] : text, 80) + ')';
  });
  const attempts = {}, nextRetryAt = {};
  Object.keys(raw.attempts || {}).forEach(n => {
    const nation = mfCanonNationName(n);
    if (nation) attempts[nation] = Math.max(0,
      Math.floor(Number(raw.attempts[n]) || 0));
  });
  Object.keys(raw.nextRetryAt || {}).forEach(n => {
    const nation = mfCanonNationName(n);
    if (nation && Number(raw.nextRetryAt[n]) > 0)
      nextRetryAt[nation] = Number(raw.nextRetryAt[n]);
  });
  /* Heal v4.0.2 queues: retryable failures were marked queried, so
     they would never retry. Put them back (attempt 1 recorded);
     404/auth stay terminal. */
  Object.keys(failedByNation).forEach(nation => {
    const kind = mfBuildFailureKind(new Error(failedByNation[nation]));
    const retryable = !['ceased-404'].includes(kind)
      && !kind.startsWith('auth-');
    if (retryable && queried.includes(nation)
        && !(attempts[nation] >= MF_BUILD_MAX_ATTEMPTS)) {
      queried.splice(queried.indexOf(nation), 1);
      if (!attempts[nation]) attempts[nation] = 1;
    }
  });
  return { total: puppets.length || Math.max(0, Number(raw.total) || 0),
    puppets, queried, failed: Object.values(failedByNation),
    attempts, nextRetryAt,
    failStreak: Math.max(0, Math.floor(Number(raw.failStreak) || 0)),
    spacingMs: Math.min(10000, Math.max(MF_BUILD_BASE_SPACING_MS,
      Number(raw.spacingMs) || MF_BUILD_BASE_SPACING_MS)),
    pauseUntil: Math.max(0, Number(raw.pauseUntil) || 0),
    complete: !!raw.complete, note: mfTrimErrorText(raw.note || '', 160),
    paused: !!raw.paused, seq: Math.max(0, Math.floor(Number(raw.seq) || 0)),
    lastQueryAt: Math.max(0, Number(raw.lastQueryAt) || 0),
    startedAt: Math.max(0, Number(raw.startedAt) || 0) };
}
function mfRemainingFromBuild(build) {
  const b = mfNormalizeBuildState(build);
  if (!b || b.complete) return [];
  const done = {}; b.queried.forEach(n => { done[n] = 1; });
  return b.puppets.filter(n => !done[n]);
}
/* Reshuffle only the unqueried puppets, in place in build.puppets
   (queried slots stay), so each resume checks the rest in a fresh
   random order and the persisted order is what gets checked. */
function mfShuffleBuildRemaining(build, rng) {
  const b = mfNormalizeBuildState(build);
  if (!b || b.complete) return b;
  const done = {}; b.queried.forEach(n => { done[n] = 1; });
  const remaining = mfShuffleNames(
    b.puppets.filter(n => !done[n]), rng);
  let k = 0;
  b.puppets = b.puppets.map(n => done[n] ? n : remaining[k++]);
  return b;
}
/* Next puppet whose retry time has arrived; null + wait when every
   remaining puppet is backing off. */
function mfNextBuildPuppet(build, now) {
  const b = mfNormalizeBuildState(build);
  const t = Number(now) || Date.now();
  const remaining = mfRemainingFromBuild(b);
  const due = remaining.find(n => !(b.nextRetryAt[n] > t));
  if (due) return { nation: due, waitMs: 0, remaining: remaining.length };
  const waits = remaining.map(n => b.nextRetryAt[n] - t)
    .filter(w => w > 0);
  return { nation: null, remaining: remaining.length,
    waitMs: waits.length ? Math.min(...waits) : 0 };
}
function mfBuildDiagnosticsLine(queue) {
  if (!queue) return 'queue: none';
  const b = mfNormalizeBuildState(queue.build);
  if (!b) return 'queue: ' + (queue.items || []).length
    + ' items idx ' + (queue.idx || 0) + ' build none';
  const byKind = {};
  b.failed.forEach(entry => {
    const m = String(entry).match(/\(([^)]*)\)/);
    const kind = mfBuildFailureKind(new Error(m ? m[1] : entry));
    byKind[kind] = (byKind[kind] || 0) + 1;
  });
  const retryPending = mfRemainingFromBuild(b)
    .filter(n => (b.attempts[n] || 0) > 0).length;
  return 'queue: ' + (queue.items || []).length + ' items idx '
    + (queue.idx || 0) + ' build puppets ' + b.total
    + ' queried ' + b.queried.length + '/' + b.total
    + ' remaining ' + mfRemainingFromBuild(b).length
    + ' failed ' + b.failed.length
    + (Object.keys(byKind).length ? ' (' + Object.keys(byKind).sort()
        .map(k => k + ' ' + byKind[k]).join(', ') + ')' : '')
    + ' retry-pending ' + retryPending
    + ' spacing ' + b.spacingMs + 'ms streak ' + b.failStreak
    + (b.failed.length ? ' first-failed '
        + b.failed.slice(0, 5).join(', ') : '')
    + (b.complete ? ' complete' : b.paused ? ' paused' : ' building');
}
/* Refresh the next-stop chain from the saved queue as background
   building appends stops: todo items after the current stop,
   excluding anything already done in this chain. Legacy/sheet queues
   whose current stop is not in the saved queue keep their chain. */
function mfRefreshChain(items, currentId, doneIds, chain) {
  const list = Array.isArray(items) ? items : [];
  const at = list.findIndex(it => it && String(it.id) === String(currentId));
  if (at < 0) return Array.isArray(chain) ? chain.slice(0, MF_CHAIN_MAX) : [];
  const done = new Set((doneIds || []).map(String));
  return list.slice(at + 1)
    .filter(it => it && it.status === 'todo' && !done.has(String(it.id))
      && MF_CHAIN_TYPES.includes(it.type))
    .slice(0, MF_CHAIN_MAX)
    .map(it => ({ id: String(it.id), nation: mfCanonNationName(it.nation),
      type: it.type,
      ...(it.dilemma != null ? { dilemma: String(it.dilemma) } : {}) }));
}
function mfAppendQueueItems(items, newItems) {
  const have = {}; items.forEach(it => { have[it.id] = 1; });
  let added = 0;
  (newItems || []).forEach(it => {
    if (!have[it.id]) { items.push(it); have[it.id] = 1; added++; }
  });
  return added;
}
function mfNormalizeQueue(raw) {
  if (!raw || !Array.isArray(raw.items)) return null;
  const items = raw.items.filter(it => it && it.id && it.nation
    && MF_CHAIN_TYPES.includes(it.type)).map(it => ({
      id: String(it.id), nation: mfCanonNationName(it.nation), type: it.type,
      ...(it.dilemma != null ? { dilemma: String(it.dilemma) } : {}),
      status: ['done', 'skipped'].includes(it.status) ? it.status : 'todo' }));
  let idx = Math.max(0, Math.floor(Number(raw.idx) || 0));
  while (idx < items.length && items[idx].status !== 'todo') idx++;
  return { items, idx: Math.min(idx, items.length),
    pendingId: raw.pendingId || null,
    builtAt: Number(raw.builtAt) || 0,
    build: mfNormalizeBuildState(raw.build) };
}
function mfQueueCurrent(queue) {
  const q = mfNormalizeQueue(queue);
  return q && q.idx < q.items.length ? q.items[q.idx] : null;
}
/* Apply finished stop ids (done + doneChain) once; advance idx past
   handled items. Returns counts for stats. */
function mfApplyDoneToQueue(queue, doneIds) {
  const q = mfNormalizeQueue(queue);
  if (!q) return { queue: null, applied: 0, issues: 0, packs: 0 };
  const ids = new Set((doneIds || []).filter(Boolean).map(String));
  let applied = 0, issues = 0, packs = 0;
  q.items.forEach(it => {
    if (ids.has(it.id) && it.status === 'todo') {
      it.status = 'done'; applied++;
      if (it.type === 'issue') issues++;
      else packs++;
    }
  });
  if (q.pendingId && ids.has(q.pendingId)) q.pendingId = null;
  while (q.idx < q.items.length && q.items[q.idx].status !== 'todo') q.idx++;
  return { queue: q, applied, issues, packs };
}
function mfQueueProgress(queue, liveMs, lastActivityAt) {
  const q = mfNormalizeQueue(queue);
  if (!q) return mfNormalizeProgress({ liveMs, lastActivityAt });
  const handled = q.items.filter(x => x.status !== 'todo').length;
  const left = q.items.slice(q.idx).filter(x => x.status === 'todo');
  return mfNormalizeProgress({ qid: q.builtAt, handled,
    total: q.items.length, liveMs: liveMs || 0,
    issuesLeft: left.filter(x => x.type === 'issue').length,
    packsLeft: left.filter(x => x.type === 'pack').length,
    loading: !!(q.build && !q.build.complete),
    lastActivityAt: lastActivityAt || 0 });
}
/* On/off: persisted toggle wins; a farm stop link (mobilefarm=1) or
   home return always turns it ON so a run never strands. Default OFF
   = normal Safari browsing, only the small toggle injected. */
function mfFarmEnabledDecision(stored, hasFarmParam, hasHomeParam) {
  if (hasFarmParam || hasHomeParam) return true;
  return stored === true || stored === '1' || stored === 1;
}
function mfIsHomeReturn(search) {
  try { return new URLSearchParams(search || '').has('mfhome'); }
  catch (e) { return false; }
}


if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    mfPickOpenPack, mfDeckIndicatesPacks, mfWithMarkers,
    mfParsePrice, mfFormatPrice, mfBidBadge, mfBidBadgeAmount, mfSellPricing, mfSellButtonState,
    mfHighestBidFromHtml, mfExtractLocalId,
    mfExtractSellForm, mfAssembleSellFields, mfSellResponseState,
    mfParseCardLink, mfNextCardState,
    mfCanonNationName, mfSafeDecode, mfCountPackCards, mfStripHtmlText,
    mfControlsDiagnostics, mfOneButtonState, mfOneButtonLabel,
    mfResolveInlinePref, mfCountDeckCards,
    mfLooksLikeLogin, mfCaptchaDetect, mfCaptchaSolved, mfPickProceed,
    mfCardValue, mfSortCardsByValue, mfPickCardName,
    mfRarityTier, mfRarityLabel, mfCardValueLine, mfFlipTransition, mfAutoFlipDecision, mfAutoFlipKey,
    mfFlipClassPlan, mfFlipStylePlan, mfFlipNeedsFix, mfPackSummary, mfSortCardsForReveal,
    MF_CARD_SWIPE_PX, mfSwipeDirection, mfSwipeAction, mfIsTap,
    mfShouldProcessPack,
    mfDeckNextIndex, mfDeckProgress,
    mfSellFlowTransition, mfProcessedAdvance,
    mfApiCommandParams, mfParseApiSuccess, mfParseApiError,
    mfApiFailureMessage, mfJunkRoute, mfGiftButtonState,
    MF_RARITIES, MF_JUNK_VALUES, mfCanonRarity, mfDefaultSellCfg,
    mfNormalizeSellCfg, mfEncodeSellCfg, mfDecodeSellCfg,
    mfInlineSellDecision, mfEncodeResults, mfDecodeResults,
    mfBuildReturnUrl, mfShouldActivate, mfIsAskBidCardPage, MF_ACTIVE_WINDOW_MS,
    mfWrapStored, mfUnwrapStored, mfPickStored, mfStripSyncParams, mfResolveSellSync, mfResolveAutoFlipSync,
    mfResolveUltraLightSync, mfResolveSweepSync, mfApplyTemplateNone,
    MF_SWEEP_PX, MF_SWEEP_COOLDOWN_MS, mfSweepStep,
    mfSweepStart, mfSweepAction, mfResolveEasyInputSync,
    MF_TRIGGER_COOLDOWN_MS, mfTriggerCooldownOk, mfTapGesture,
    MF_SHAKE_THRESHOLD, MF_SHAKE_STOP_MS, MF_SHAKE_SENSITIVITIES,
    mfNormalizeShakeSens, mfResolveShakeSensSync, mfShakeStep,
    mfNormalizeShakeLockout, mfResolveShakeLockoutSync,
    mfMotionArmDecision, mfMotionOverlayDecision, mfBarClickDecision,
    mfDilemmaFormEntries, mfRestrictedDisableDecision, mfDilemmaDiagLine,
    MF_ANY_INPUT_MOVE_PX, MF_ANY_INPUT_SHAKE_DELTA,
    MF_VERSION, mfScriptId, mfActionClass, mfRulesTriggerGate, mfStampIdentified,
    mfAnyInputThresholds, mfAnyInputEvent,
    MF_CHAIN_MAX, mfEncodeChain, mfDecodeChain, mfEncodeDoneChain,
    mfDecodeDoneChain, mfNextStopLabel, mfBuildChainItemUrl, mfResolveSkipSync,
    MF_TAP_ACTIONS, MF_TAP_LABELS, MF_TAP_IDLE_MS, mfNormalizeTapStats,
    mfTapTotal, mfTapRatios, mfNewTapSession, mfResetTapStats, mfCountTap,
    mfEncodeTapStats, mfDecodeTapStats, mfMergeTapStats,
    MF_LOCK_WATCHDOG_MS, mfLockWatchdogDue,
    MF_LIVE_IDLE_MS, MF_LIVE_GAP_MS, mfNormalizeProgress,
    mfEncodeProgress, mfDecodeProgress, mfLiveAdvance,
    mfProgressEtaMs, mfFormatLiveDur, mfProgressLine, mfMergeProgress,
    mfTrimErrorText, mfClassifyErrorSource, mfMakeErrorRecord,
    mfPushErrorRecord,
    mfEncodeErrParam, mfDecodeErrParam, mfRecentError,
    MF_HOME_URL, mfParsePuppets, mfParseIssuesPacks, mfItemsForResult,
    mfNewBuildState, mfRemainingFromBuild, mfRefreshChain,
    mfShuffleNames, mfShuffleBuildRemaining,
    MF_BUILD_BASE_SPACING_MS, MF_BUILD_MAX_ATTEMPTS, MF_BUILD_LEASE_TTL_MS,
    mfBuildFailureKind, mfBuildFailureDecision, mfRateLimitWaitMs,
    mfBuildLeaseDecision, mfNormalizeBuildState, mfNextBuildPuppet,
    mfBuildDiagnosticsLine,
    mfAppendQueueItems, mfNormalizeQueue, mfQueueCurrent,
    mfApplyDoneToQueue, mfQueueProgress, mfFarmEnabledDecision,
    mfIsHomeReturn,
    mfIsLoadFailed, mfRequestFailureMessage, mfLabelRequestError,
  };
}

/* Only ever act on sheet-generated links. Normal browsing is untouched. */
const params = new URLSearchParams(
  typeof location !== 'undefined' ? location.search : '');
let mfActiveAt = 0;
try { mfActiveAt = Number(sessionStorage.getItem('mf_active_at')) || 0; } catch (e) {}
try { mfActiveAt = Math.max(mfActiveAt,
  Number(localStorage.getItem('mf_active_at')) || 0); } catch (e) {}
/* Boot bar: if the script loads at all, SOMETHING visible appears
   immediately — a loading bar, replaced by the real big bar, or an
   error bar with a working Back-to-queue link if init throws.
   Plain inline styles, no dependencies on the rest of main(). */
let mfInitErrors = [];
let mfBranchReason = 'not routed yet';
function mfSetBranchReason(reason) {
  mfBranchReason = String(reason || '');
  try { window.__mfBranchReason = mfBranchReason; } catch (e) {}
}
function mfLoadErrors(key) {
  try {
    const list = JSON.parse(localStorage.getItem(key || 'mf_errors') || '[]');
    const recs = Array.isArray(list) ? list.map(r => mfMakeErrorRecord(r)) : [];
    return key ? recs : recs.filter(r => r.src !== 'page');
  } catch (e) { return []; }
}
function mfLoadPageErrors() {
  const page = mfLoadErrors('mf_page_errors');
  let misfiled = [];
  try {
    const list = JSON.parse(localStorage.getItem('mf_errors') || '[]');
    misfiled = (Array.isArray(list) ? list : [])
      .map(r => mfMakeErrorRecord(r)).filter(r => r.src === 'page');
  } catch (e) {}
  return page.concat(misfiled).slice(-10);
}
function mfRecordError(where, e) {
  try {
    const rec = mfMakeErrorRecord({ where,
      msg: e && e.message || e, stack: e && e.stack,
      path: location.pathname,
      branch: mfBranchReason || ('pre-route ' + location.pathname) });
    localStorage.setItem('mf_errors',
      JSON.stringify(mfPushErrorRecord(mfLoadErrors(), rec)));
    return rec;
  } catch (err) { return null; }
}
function mfNoteInitError(where, e) {
  try { mfInitErrors.push(where + ': ' + (e && e.message || e)); } catch (err) {}
  mfRecordError(where, e);
}
function mfErrorDiagnosticsText() {
  const fmt = (errs) => errs.length
    ? errs.slice(-5).map(r => '- [' + new Date(r.t).toISOString() + '] '
        + r.where + ': ' + r.msg + (r.n > 1 ? ' (x' + r.n + ')' : '')
        + (r.branch ? ' [branch ' + r.branch + ']' : ''))
        .join('\n')
    : '(none recorded)';
  return 'Mobile Farm v' + MF_VERSION + ' errors\nbranch: ' + mfBranchReason
    + '\npage: ' + location.pathname
    + '\nlast Mobile Farm errors:\n' + fmt(mfLoadErrors())
    + '\nlast page errors (not Mobile Farm):\n' + fmt(mfLoadPageErrors());
}
function mfShowBootDot(isError) {
  try {
    let dot = document.getElementById('mf-boot-dot');
    if (!dot) {
      dot = document.createElement('div');
      dot.id = 'mf-boot-dot';
      dot.title = 'Mobile Farm loaded';
      dot.style.cssText = 'position:fixed;top:calc(8px + env(safe-area-inset-top));'
        + 'left:8px;width:14px;height:14px;border-radius:50%;z-index:99999;'
        + 'border:2px solid #f2e9d0;pointer-events:none';
      (document.documentElement || document.body).appendChild(dot);
    }
    dot.style.background = isError ? '#c0392b' : '#2e9e5b';
  } catch (e) {}
}
function mfShowBootBar(msg, isError) {
  try {
    let el = document.getElementById('mf-boot');
    if (!el) {
      el = document.createElement('div');
      el.id = 'mf-boot';
      el.style.cssText = 'position:fixed;left:12px;right:12px;'
        + 'bottom:calc(12px + env(safe-area-inset-bottom));z-index:99998;'
        + 'min-height:64px;display:flex;align-items:center;gap:12px;'
        + 'background:#24365e;color:#f2e9d0;border:2px solid #c9a227;'
        + 'border-radius:14px;padding:12px 16px;'
        + 'font:700 18px -apple-system,system-ui,sans-serif';
      const root = document.documentElement || document.body;
      if (!root) return;
      root.appendChild(el);
    }
    el.textContent = msg;
    mfShowBootDot(!!isError);
    if (isError) {
      const copy = document.createElement('button');
      copy.type = 'button'; copy.textContent = 'Copy diagnostics';
      copy.style.cssText = 'background:#c9a227;color:#1a2340;border:0;'
        + 'border-radius:8px;padding:8px 10px;font:700 14px -apple-system,system-ui,sans-serif';
      copy.addEventListener('click', () => {
        const text = mfErrorDiagnosticsText();
        if (navigator.clipboard) navigator.clipboard.writeText(text).catch(() => {});
        copy.textContent = 'Copied';
      });
      el.appendChild(copy);
      let ret = params.get('mfreturn') || '';
      if (!ret) { try { ret = localStorage.getItem('mf_return') || ''; } catch (e) {} }
      if (/^https?:\/\//i.test(ret)) {
        const a = document.createElement('a');
        a.href = ret; a.textContent = '⬅ Back to queue';
        a.style.cssText = 'color:#e3c565;white-space:nowrap';
        el.appendChild(a);
      }
    }
    /* Real bar already up: boot bar becomes a status strip above it. */
    if (document.getElementById('mf-primary'))
      el.style.bottom = 'calc(144px + env(safe-area-inset-bottom))';
  } catch (e) { /* nothing left to fall back to */ }
}
function mfClearBootBar() {
  try { const el = document.getElementById('mf-boot'); if (el) el.remove(); }
  catch (e) {}
  mfShowBootDot(false); /* tiny green dot = script loaded and ran */
}

/* ---- v4.0.2 home: toggle + queue dock (browser only) ---- */
function mfHomeGmGet(k) {
  try {
    if (typeof GM_getValue === 'function') {
      const v = GM_getValue(k, null);
      if (v && typeof v.then === 'function') return null;
      return v;
    }
  } catch (e) {}
  return null;
}
function mfHomeGmSet(k, v) {
  try {
    if (typeof GM_setValue === 'function') {
      const r = GM_setValue(k, v);
      if (r && typeof r.catch === 'function') r.catch(() => {});
    }
  } catch (e) {}
}
function mfHomeLoad(key, fallback) {
  let ls = null;
  try { ls = localStorage.getItem(key); } catch (e) {}
  const data = mfPickStored(mfHomeGmGet(key), ls);
  return data == null ? fallback : data;
}
function mfHomeSave(key, data) {
  const raw = mfWrapStored(data, Date.now());
  mfHomeGmSet(key, raw);
  try { localStorage.setItem(key, raw); return localStorage.getItem(key) === raw; }
  catch (e) { return false; }
}
function mfFarmStoredEnabled() {
  const v = mfHomeLoad('mf_enabled', null);
  if (v != null) return v;
  try { return localStorage.getItem('mf_enabled'); } catch (e) { return null; }
}
function mfSetFarmEnabled(on) {
  mfHomeSave('mf_enabled', !!on);
  try { localStorage.setItem('mf_enabled', on ? '1' : '0'); } catch (e) {}
  if (!on) {
    try {
      localStorage.removeItem('mf_active_at');
      sessionStorage.removeItem('mf_active_at');
    } catch (e) {}
  }
}
function mfInjectToggle(enabled) {
  try {
    if (document.getElementById('mf-toggle')) return;
    const b = document.createElement('button');
    b.id = 'mf-toggle'; b.type = 'button';
    b.textContent = enabled ? 'Farm ON' : 'Farm OFF';
    b.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    b.title = enabled ? 'Mobile Farm on — tap for normal Safari'
      : 'Mobile Farm off — tap to farm';
    b.style.cssText = 'position:fixed;z-index:100001;'
      + 'top:calc(64px + env(safe-area-inset-top));'
      + 'left:calc(10px + env(safe-area-inset-left));'
      + 'min-height:40px;padding:8px 12px;border-radius:999px;'
      + 'border:1px solid #c9a227;font:700 14px -apple-system,system-ui,sans-serif;'
      + (enabled ? 'background:#24365e;color:#f2e9d0;opacity:.92'
        : 'background:rgba(20,30,45,.82);color:#b3a888;opacity:.85');
    b.addEventListener('click', () => {
      const next = !enabled;
      mfSetFarmEnabled(next);
      b.textContent = next ? 'Farm ON…' : 'Farm OFF…';
      /* Reload clean: ON initializes home/stop UI, OFF strips every
         farm marker so Safari is completely normal again. */
      try {
        const u = new URL(location.href);
        if (!next) {
          [...u.searchParams.keys()].forEach(k => {
            if (/^mf|^mobilefarm$/.test(k)) u.searchParams.delete(k);
          });
        }
        location.href = u.toString();
      } catch (e) { location.reload(); }
    });
    (document.body || document.documentElement).appendChild(b);
  } catch (e) { /* toggle is best-effort */ }
}
function mfHomeCreds() {
  const c = Object.assign({ main: '', shared: '', overrides: {} },
    mfHomeLoad('mf_creds', {}));
  if (!c.overrides || typeof c.overrides !== 'object') c.overrides = {};
  return c;
}
function mfHomePrefs() {
  return Object.assign({ inlinePacks: true, swipeDeck: true, sellMode: false,
    sellCfg: null, sellTs: 0, autoFlip: true, autoFlipTs: 0,
    ultraLight: false, ultraLightTs: 0, shake: true, shakeTs: 0,
    shakeSens: 8, shakeSensTs: 0, shakeLockout: 300, shakeLockoutTs: 0,
    skipQueue: true, skipTs: 0 }, mfHomeLoad('mf_prefs', {}));
}
function mfHomeSetup() {
  const s = Object.assign({ puppets: '' }, mfHomeLoad('mf_setup_v4', {}));
  if (!s.puppets) {
    const ov = mfHomeCreds().overrides;
    const names = Object.keys(ov);
    if (names.length) s.puppets = names.map(n => n + ',' + ov[n]).join('\n');
  }
  return s;
}
function mfHomeQueue() { return mfNormalizeQueue(mfHomeLoad('mf_queue_v4', null)); }
function mfHomeSaveQueue(q) { return mfHomeSave('mf_queue_v4', q); }
function mfHomeStats() {
  return Object.assign({ issues: 0, packs: 0, sold: 0, gifted: 0,
    sellTotal: 0, liveMs: 0, lastActivityAt: 0, lastTickAt: 0 },
    mfHomeLoad('mf_stats_v4', {}));
}
function mfHomeApplyReturn() {
  const done = params.get('done');
  const doneChain = mfDecodeDoneChain(params.get('mfDoneChain') || '');
  const ids = [...doneChain, ...(done ? [done] : [])];
  const stats = mfHomeStats();
  if (ids.length) {
    const r = mfApplyDoneToQueue(mfHomeQueue(), ids);
    if (r.queue) mfHomeSaveQueue(r.queue);
    stats.issues += r.issues; stats.packs += r.packs;
  }
  const returnSig = ids.join(',') + '|' + (params.get('mfResults') || '');
  let lastReturnSig = '';
  try { lastReturnSig = localStorage.getItem('mf_last_return_sig') || ''; } catch (e) {}
  if (params.get('mfResults') && returnSig !== lastReturnSig) {
    try { localStorage.setItem('mf_last_return_sig', returnSig); } catch (e) {}
    const res = mfDecodeResults(params.get('mfResults'));
    stats.sold += res.sold || 0; stats.gifted += res.gifted || 0;
    stats.sellTotal += res.sellTotal || 0;
  }
  const prog = mfDecodeProgress(params.get('mfProg') || '');
  if (prog) {
    stats.liveMs = Math.max(stats.liveMs || 0, prog.liveMs || 0);
    stats.lastActivityAt = Math.max(stats.lastActivityAt || 0,
      prog.lastActivityAt || 0);
  }
  mfHomeSave('mf_stats_v4', stats);
  try {
    localStorage.removeItem('mf_chain');
    localStorage.removeItem('mf_done_chain');
    localStorage.removeItem('mf_results_prior');
  } catch (e) {}
}

/* Background queue builder (v4.0.3): runs on the dock AND on farm
   stop pages, so Next is usable as soon as the first stops land.
   ONE page builds at a time under a localStorage lease — other
   pages/tabs only read progress (duplicate builders racing across
   navigations were the Load-failed storm). API reads only,
   sequential, adaptive spacing, RateLimit honored. Navigation
   aborts the in-flight fetch and releases the lease; that puppet
   stays unqueried and the next page resumes it. Retryable failures
   (Load failed / 409 / 429 / 5xx) retry up to twice with backoff
   and are NOT marked queried until they succeed or exhaust;
   404 ceased and auth failures are terminal. Explicit Pause
   (build.paused) is the only user stop. */
let mfBgBuild = { running: false, gen: 0, controller: null, onUpdate: null,
  owner: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
  leaseTimer: null, retryTimer: null };
const MF_BUILD_LEASE_KEY = 'mf_build_lease_v4';
function mfBgBuildNotify(queue) {
  if (mfBgBuild.onUpdate) {
    try { mfBgBuild.onUpdate(queue); } catch (e) {}
  }
}
function mfBuildLeaseRead() {
  try { return JSON.parse(localStorage.getItem(MF_BUILD_LEASE_KEY) || 'null'); }
  catch (e) { return null; }
}
function mfBuildLeaseAcquire() {
  const now = Date.now();
  const decision = mfBuildLeaseDecision(mfBuildLeaseRead(),
    mfBgBuild.owner, now);
  if (!decision.acquire) return decision;
  try {
    localStorage.setItem(MF_BUILD_LEASE_KEY, JSON.stringify({
      owner: mfBgBuild.owner, heartbeatAt: now,
      expiresAt: now + MF_BUILD_LEASE_TTL_MS }));
  } catch (e) { return { acquire: true, reason: 'storage-blocked', waitMs: 0 }; }
  /* Re-read: if another page won the race, stand down. */
  const after = mfBuildLeaseRead();
  if (after && after.owner !== mfBgBuild.owner
      && Number(after.expiresAt) > now)
    return { acquire: false, reason: 'lost-race',
      waitMs: Math.max(250, Number(after.expiresAt) - now + 250) };
  return { acquire: true, reason: decision.reason, waitMs: 0 };
}
function mfBuildLeaseHeartbeat() {
  const lease = mfBuildLeaseRead();
  if (!lease || lease.owner !== mfBgBuild.owner) return false;
  const now = Date.now();
  try {
    localStorage.setItem(MF_BUILD_LEASE_KEY, JSON.stringify({
      owner: mfBgBuild.owner, heartbeatAt: now,
      expiresAt: now + MF_BUILD_LEASE_TTL_MS }));
  } catch (e) {}
  return true;
}
function mfBuildLeaseRelease() {
  const lease = mfBuildLeaseRead();
  if (lease && lease.owner === mfBgBuild.owner) {
    try { localStorage.removeItem(MF_BUILD_LEASE_KEY); } catch (e) {}
  }
}
function mfBgSleep(ms, gen) {
  return new Promise(resolve => {
    const end = Date.now() + Math.max(0, ms);
    const tick = () => {
      if (gen !== mfBgBuild.gen || document.hidden
          || Date.now() >= end) { resolve(); return; }
      setTimeout(tick, Math.min(500, Math.max(50, end - Date.now())));
    };
    tick();
  });
}
async function mfQueryPuppetBuild(puppet, shared, signal) {
  const url = 'https://www.nationstates.net/cgi-bin/api.cgi?nation='
    + encodeURIComponent(puppet.nation) + '&q=issues+packs'
    + '&script=' + encodeURIComponent(mfScriptId(mfHomeCreds().main));
  const opts = { headers: { 'X-Password': puppet.password || shared || '' },
    signal, credentials: 'omit' };
  let res = await fetch(url, opts);
  if (res.status === 429) {
    const wait = Math.min(60000, Math.max(
      (parseInt(res.headers.get('Retry-After') || '5', 10) || 5) * 1000,
      mfRateLimitWaitMs(
        parseInt(res.headers.get('RateLimit-Remaining') || '0', 10),
        parseInt(res.headers.get('RateLimit-Reset') || '0', 10))));
    const q = mfHomeQueue();
    if (q && q.build) {
      q.build.note = 'Rate-limited; waiting ' + Math.round(wait / 1000) + 's…';
      mfHomeSaveQueue(q); mfBgBuildNotify(q);
    }
    await mfBgSleep(wait, mfBgBuild.gen);
    if (signal && signal.aborted) throw new Error('aborted');
    res = await fetch(url, opts);
    if (res.status === 429) {
      const err = new Error('HTTP 429'); err.status = 429;
      err.retryAfterMs = wait; throw err;
    }
  }
  if (!res.ok) {
    const err = new Error('HTTP ' + res.status); err.status = res.status;
    throw err;
  }
  return { parsed: mfParseIssuesPacks(await res.text()),
    remaining: parseInt(res.headers.get('RateLimit-Remaining') || '99', 10),
    reset: parseInt(res.headers.get('RateLimit-Reset') || '0', 10) };
}
async function mfRunBackgroundBuild(gen) {
  if (mfBgBuild.running) return;
  const lease = mfBuildLeaseAcquire();
  if (!lease.acquire) {
    /* Another page is building; re-check when its lease expires. */
    if (!mfBgBuild.retryTimer) {
      mfBgBuild.retryTimer = setTimeout(() => {
        mfBgBuild.retryTimer = null;
        mfStartBackgroundBuild();
      }, Math.min(lease.waitMs || 1000, MF_BUILD_LEASE_TTL_MS + 500));
    }
    mfBgBuildNotify(mfHomeQueue());
    return;
  }
  mfBgBuild.running = true;
  mfBgBuild.leaseTimer = setInterval(mfBuildLeaseHeartbeat, 5000);
  /* Random order: reshuffle remaining puppets on each resume and
     persist that order before checking any of them. */
  try {
    const q0 = mfHomeQueue();
    if (q0 && q0.build && !q0.build.complete && !q0.build.paused) {
      q0.build = mfShuffleBuildRemaining(q0.build);
      mfHomeSaveQueue(q0); mfBgBuildNotify(q0);
    }
  } catch (e) {}
  try {
    while (gen === mfBgBuild.gen && !document.hidden) {
      if (!mfBuildLeaseHeartbeat()) break; /* lost lease: stand down */
      let queue = mfHomeQueue();
      if (!queue || !queue.build || queue.build.complete
          || queue.build.paused) break;
      const next = mfNextBuildPuppet(queue.build, Date.now());
      if (!next.remaining) {
        queue.build.complete = true; queue.build.note = '';
        mfHomeSaveQueue(queue); mfBgBuildNotify(queue); break;
      }
      if (!next.nation) {
        queue.build.note = 'Retrying failed puppets in '
          + Math.ceil(next.waitMs / 1000) + 's…';
        mfHomeSaveQueue(queue); mfBgBuildNotify(queue);
        await mfBgSleep(Math.min(next.waitMs, 30000), gen);
        continue;
      }
      const nation = next.nation;
      const puppet = mfParsePuppets(mfHomeSetup().puppets)
        .find(p => p.nation === nation) || { nation };
      const spacing = Math.max(MF_BUILD_BASE_SPACING_MS,
        queue.build.spacingMs || MF_BUILD_BASE_SPACING_MS);
      const waitUntil = Math.max(
        (queue.build.lastQueryAt || 0) + spacing,
        queue.build.pauseUntil || 0);
      if (waitUntil > Date.now())
        await mfBgSleep(waitUntil - Date.now(), gen);
      if (gen !== mfBgBuild.gen || document.hidden) break;
      queue = mfHomeQueue();
      if (!queue || !queue.build || queue.build.complete
          || queue.build.paused) break;
      if (!mfBuildLeaseHeartbeat()) break;
      queue.build.lastQueryAt = Date.now(); mfHomeSaveQueue(queue);
      mfBgBuild.controller = typeof AbortController !== 'undefined'
        ? new AbortController() : null;
      try {
        const r = await mfQueryPuppetBuild(puppet, mfHomeCreds().shared,
          mfBgBuild.controller ? mfBgBuild.controller.signal : undefined);
        if (gen !== mfBgBuild.gen) break;
        queue = mfHomeQueue(); if (!queue || !queue.build) break;
        const out = mfItemsForResult({ nation,
          issues: r.parsed.issues, packs: r.parsed.packs }, queue.build.seq);
        queue.build.seq = out.seq; queue.build.note = '';
        queue.build.failStreak = 0;
        queue.build.spacingMs = MF_BUILD_BASE_SPACING_MS;
        queue.build.pauseUntil = 0;
        delete queue.build.attempts[nation];
        delete queue.build.nextRetryAt[nation];
        queue.build.failed = queue.build.failed
          .filter(f => !String(f).startsWith(nation + ' ('));
        mfAppendQueueItems(queue.items, out.items);
        if (!queue.build.queried.includes(nation))
          queue.build.queried.push(nation);
        if (!mfRemainingFromBuild(queue.build).length)
          queue.build.complete = true;
        mfHomeSaveQueue(queue); mfBgBuildNotify(queue);
        const rlWait = mfRateLimitWaitMs(r.remaining, r.reset);
        if (rlWait > 0) await mfBgSleep(rlWait, gen);
      } catch (e) {
        if (gen !== mfBgBuild.gen || document.hidden
            || (mfBgBuild.controller
              && mfBgBuild.controller.signal.aborted)) break;
        queue = mfHomeQueue(); if (!queue || !queue.build) break;
        const attempt = (queue.build.attempts[nation] || 0) + 1;
        const decision = mfBuildFailureDecision(e, attempt,
          queue.build.failStreak, Date.now());
        queue.build.attempts[nation] = attempt;
        queue.build.failStreak = decision.failStreak;
        queue.build.spacingMs = decision.spacingMs;
        if (decision.pauseMs)
          queue.build.pauseUntil = Date.now() + decision.pauseMs;
        queue.build.failed = queue.build.failed
          .filter(f => !String(f).startsWith(nation + ' ('));
        queue.build.failed.push(nation + ' (' + decision.label
          + (decision.retry ? ', retry ' + attempt + '/'
              + (MF_BUILD_MAX_ATTEMPTS - 1) : '') + ')');
        if (decision.retry) {
          queue.build.nextRetryAt[nation] = decision.nextRetryAt;
          queue.build.note = decision.label + ' for ' + nation
            + ' — retrying with backoff; spacing '
            + decision.spacingMs + 'ms';
        } else {
          delete queue.build.nextRetryAt[nation];
          if (!queue.build.queried.includes(nation))
            queue.build.queried.push(nation);
          queue.build.note = '';
        }
        if (!mfRemainingFromBuild(queue.build).length)
          queue.build.complete = true;
        mfHomeSaveQueue(queue); mfBgBuildNotify(queue);
      }
    }
  } finally {
    mfBgBuild.running = false; mfBgBuild.controller = null;
    if (mfBgBuild.leaseTimer) {
      clearInterval(mfBgBuild.leaseTimer); mfBgBuild.leaseTimer = null;
    }
    mfBuildLeaseRelease();
    mfBgBuildNotify(mfHomeQueue());
  }
}
function mfStartBackgroundBuild(onUpdate) {
  if (onUpdate) mfBgBuild.onUpdate = onUpdate;
  const queue = mfHomeQueue();
  if (!queue || !queue.build || queue.build.complete || queue.build.paused
      || !mfParsePuppets(mfHomeSetup().puppets).length) return false;
  if (!mfBgBuild.running) mfRunBackgroundBuild(++mfBgBuild.gen);
  return true;
}
function mfStopBackgroundBuild() {
  mfBgBuild.gen++;
  if (mfBgBuild.controller) mfBgBuild.controller.abort();
  if (mfBgBuild.retryTimer) {
    clearTimeout(mfBgBuild.retryTimer); mfBgBuild.retryTimer = null;
  }
  mfBuildLeaseRelease();
}
/* Navigation: abort + release so the next page can build at once
   instead of waiting out the lease or recording a Load failed. */
try {
  window.addEventListener('pagehide', () => {
    if (mfBgBuild.running) mfStopBackgroundBuild();
  });
} catch (e) {}

function mfHomeShow() {
  mfSetBranchReason('home: userscript queue dock');
  let queue = mfHomeQueue();
  let stats = mfHomeStats();
  let building = false, buildPaused = false;
  let statusMsg = '';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;',
      "'": '&#39;' }[c]));
  const style = document.createElement('style');
  style.textContent = `
    #mf-home{position:fixed;z-index:100000;left:calc(8px + env(safe-area-inset-left));
      right:calc(8px + env(safe-area-inset-right));
      bottom:calc(8px + env(safe-area-inset-bottom));max-height:78dvh;overflow-y:auto;
      -webkit-overflow-scrolling:touch;background:rgba(14,22,38,.97);color:#f2e9d0;
      border:2px solid #c9a227;border-radius:16px;padding:12px;
      font-family:-apple-system,system-ui,sans-serif;box-sizing:border-box}
    #mf-home h2{margin:0 0 6px;font:700 20px Georgia,serif}
    #mf-home .mf-home-status{font-size:15px;line-height:1.4;color:#e3c565;min-height:20px}
    #mf-home .mf-home-cur{font-size:19px;font-weight:800;margin:8px 0 2px}
    #mf-home .mf-home-small{font-size:13px;color:#b3a888;line-height:1.45}
    #mf-home progress{width:100%;height:10px;accent-color:#c9a227}
    #mf-home .mf-home-row{display:flex;gap:8px;margin-top:10px;flex-wrap:wrap}
    #mf-home button{min-height:52px;border-radius:12px;border:1px solid #33456b;
      background:#1d2c4a;color:#f2e9d0;font:700 16px -apple-system,system-ui,sans-serif;
      padding:10px 14px;flex:1}
    #mf-home button.mf-home-next{width:100%;min-height:84px;font-size:25px;
      background:#24365e;border:2px solid #c9a227;margin-top:10px}
    #mf-home button:disabled{opacity:.45}
    #mf-home details{margin-top:12px;border-top:1px solid #33456b;padding-top:8px}
    #mf-home summary{font-weight:800;font-size:16px;min-height:40px}
    #mf-home label{display:block;margin:9px 0 3px;font-size:13px;color:#b3a888}
    #mf-home input,#mf-home textarea{width:100%;font-size:16px;padding:10px;
      border-radius:10px;border:1px solid #33456b;background:#0e1626;color:#f2e9d0;
      box-sizing:border-box}
    #mf-home label.mf-check{display:flex;gap:10px;align-items:center;min-height:42px;
      font-size:15px;color:#f2e9d0}
    #mf-home label.mf-check input{width:26px;height:26px;flex:0 0 auto}
    #mf-home .mf-thresholdgrid{display:grid;grid-template-columns:1.2fr .6fr .8fr .6fr .8fr .6fr;
      gap:5px;align-items:center;font-size:12px;color:#b3a888}
    #mf-home .mf-thresholdgrid input{padding:6px;font-size:14px}
    #mf-home .mf-thresholdgrid input[type=checkbox]{width:22px;height:22px}
    body{padding-bottom:calc(46dvh + env(safe-area-inset-bottom))}`;
  document.head.appendChild(style);
  const panel = document.createElement('section');
  panel.id = 'mf-home';
  panel.setAttribute('aria-label', 'Mobile Farm queue');
  document.body.appendChild(panel);
  const creds0 = mfHomeCreds(), prefs0 = mfHomePrefs(), setup0 = mfHomeSetup();
  const sellCfg0 = mfNormalizeSellCfg(prefs0.sellCfg
    ? mfDecodeSellCfg(prefs0.sellCfg) : null);
  const sellRows = MF_RARITIES.map(k => {
    const d = sellCfg0.rarities[k];
    return '<div>' + k + '</div>'
      + '<input type="checkbox" id="mfh-sc-sell-' + k + '"' + (d.sellEnabled ? ' checked' : '') + '>'
      + '<input type="number" step="0.01" min="0" id="mfh-sc-sellmin-' + k + '" value="' + d.sellMin + '">'
      + '<input type="checkbox" id="mfh-sc-gift-' + k + '"' + (d.giftEnabled ? ' checked' : '') + '>'
      + '<input type="number" step="0.01" min="0" id="mfh-sc-giftmin-' + k + '" value="' + d.giftMin + '">'
      + '<input type="checkbox" id="mfh-sc-always-' + k + '"' + (d.giftAlways ? ' checked' : '') + '>';
  }).join('');
  panel.innerHTML =
    '<h2>Mobile Farm</h2>'
    + '<div class="mf-home-status" id="mfh-status"></div>'
    + '<div class="mf-home-cur" id="mfh-current"></div>'
    + '<div class="mf-home-small" id="mfh-progress"></div>'
    + '<progress id="mfh-bar" max="100" value="0"></progress>'
    + '<div class="mf-home-small" id="mfh-stats"></div>'
    + '<button type="button" class="mf-home-next" id="mfh-next">Build queue</button>'
    + '<div class="mf-home-row">'
    + '<button type="button" id="mfh-build">Build (API)</button>'
    + '<button type="button" id="mfh-pause">Pause build</button></div>'
    + '<div class="mf-home-row">'
    + '<button type="button" id="mfh-skip">Skip stop</button>'
    + '<button type="button" id="mfh-clear">Clear queue</button>'
    + '<button type="button" id="mfh-diag">Copy diagnostics</button></div>'
    + '<details id="mfh-settings"><summary>Settings</summary>'
    + '<label>Main nation<input id="mfh-main" autocapitalize="none" autocomplete="off" spellcheck="false"></label>'
    + '<label>Shared puppet password<input id="mfh-shared" type="password" autocomplete="off"></label>'
    + '<label>Puppets — one per line, optional nation,password'
    + '<textarea id="mfh-puppets" rows="7" autocapitalize="none" autocomplete="off" spellcheck="false"></textarea></label>'
    + '<label class="mf-check"><input type="checkbox" id="mfh-inline"> Open packs inline &amp; process</label>'
    + '<label class="mf-check"><input type="checkbox" id="mfh-swipe"> Power-pack reveal</label>'
    + '<label class="mf-check"><input type="checkbox" id="mfh-sellmode"> Inline sell mode — all puppets</label>'
    + '<label class="mf-check"><input type="checkbox" id="mfh-autoflip"> Auto-flip cards as shown</label>'
    + '<label class="mf-check"><input type="checkbox" id="mfh-ultra"> Template none / ultra-light</label>'
    + '<label class="mf-check"><input type="checkbox" id="mfh-shake"> Shake to trigger</label>'
    + '<label>Shake sensitivity (1-30, lower = gentler)<input id="mfh-shakesens" type="number" min="1" max="30" step="0.5" inputmode="decimal"></label>'
    + '<label>Shake lockout (ms stopped)<input id="mfh-shakelock" type="number" min="0" max="2000" step="50" inputmode="numeric"></label>'
    + '<label class="mf-check"><input type="checkbox" id="mfh-skipq"> Skip queue between puppets</label>'
    + '<p class="mf-home-small">Sell/gift thresholds — gift beats sell; bid below MV never sells.</p>'
    + '<div class="mf-thresholdgrid"><div>Rarity</div><div>Sell?</div><div>Min bid</div>'
    + '<div>Gift?</div><div>Gift over</div><div>Always</div>' + sellRows + '</div>'
    + '<div class="mf-home-row"><button type="button" id="mfh-save">Save settings</button>'
    + '<button type="button" id="mfh-motion">Enable shake</button></div>'
    + '<p class="mf-home-small">Stored only on this phone (GM/localStorage on '
    + 'nationstates.net). The old sheet is no longer needed; puppet list '
    + 'must be entered here once because sheet storage is another origin.</p>'
    + '</details>';
  const $ = id => panel.querySelector('#' + id);
  $('mfh-main').value = creds0.main || '';
  $('mfh-shared').value = creds0.shared || '';
  $('mfh-puppets').value = setup0.puppets || '';
  $('mfh-inline').checked = prefs0.inlinePacks !== false;
  $('mfh-swipe').checked = prefs0.swipeDeck !== false;
  $('mfh-sellmode').checked = !!prefs0.sellMode;
  $('mfh-autoflip').checked = prefs0.autoFlip !== false;
  $('mfh-ultra').checked = !!prefs0.ultraLight;
  $('mfh-shake').checked = prefs0.shake !== false;
  $('mfh-shakesens').value = mfNormalizeShakeSens(prefs0.shakeSens);
  $('mfh-shakelock').value = mfNormalizeShakeLockout(prefs0.shakeLockout);
  $('mfh-skipq').checked = prefs0.skipQueue !== false;
  if (!setup0.puppets || !creds0.shared)
    $('mfh-settings').open = true;
  function readSettings(save) {
    const puppetsText = $('mfh-puppets').value;
    const overrides = {};
    mfParsePuppets(puppetsText).forEach(p => {
      if (p.password) overrides[p.nation] = p.password;
    });
    const rarities = {};
    MF_RARITIES.forEach(k => {
      rarities[k] = {
        sellEnabled: $('mfh-sc-sell-' + k).checked,
        sellMin: parseFloat($('mfh-sc-sellmin-' + k).value) || 0,
        giftEnabled: $('mfh-sc-gift-' + k).checked,
        giftMin: parseFloat($('mfh-sc-giftmin-' + k).value) || 0,
        giftAlways: $('mfh-sc-always-' + k).checked };
    });
    const sellCfg = mfNormalizeSellCfg({ rarities });
    const oldPrefs = mfHomePrefs();
    const prefs = Object.assign({}, oldPrefs, {
      inlinePacks: $('mfh-inline').checked,
      swipeDeck: $('mfh-swipe').checked,
      sellMode: $('mfh-sellmode').checked,
      sellCfg: mfEncodeSellCfg(sellCfg), sellTs: Date.now(),
      autoFlip: $('mfh-autoflip').checked, autoFlipTs: Date.now(),
      ultraLight: $('mfh-ultra').checked, ultraLightTs: Date.now(),
      shake: $('mfh-shake').checked, shakeTs: Date.now(),
      shakeSens: mfNormalizeShakeSens($('mfh-shakesens').value),
      shakeSensTs: Date.now(),
      shakeLockout: mfNormalizeShakeLockout($('mfh-shakelock').value),
      shakeLockoutTs: Date.now(),
      skipQueue: $('mfh-skipq').checked, skipTs: Date.now() });
    const creds = { main: mfCanonNationName($('mfh-main').value),
      shared: $('mfh-shared').value, overrides };
    if (save) {
      const ok = mfHomeSave('mf_setup_v4', { puppets: puppetsText })
        && mfHomeSave('mf_creds', creds)
        && mfHomeSave('mf_prefs', prefs);
      statusMsg = ok ? 'Settings saved ✓' : 'Save failed — storage blocked';
    }
    return { puppetsText, creds, prefs, sellCfg };
  }
  function liveTickHome(activity) {
    const now = Date.now();
    if (activity) stats.lastActivityAt = now;
    const adv = mfLiveAdvance({ liveMs: stats.liveMs || 0,
      lastTickAt: stats.lastTickAt || 0,
      lastActivityAt: stats.lastActivityAt || 0 }, now, !document.hidden);
    stats.liveMs = adv.liveMs; stats.lastTickAt = adv.lastTickAt;
    mfHomeSave('mf_stats_v4', stats);
  }
  function renderHome() {
    queue = mfHomeQueue(); stats = mfHomeStats();
    const cur = mfQueueCurrent(queue);
    const prog = mfQueueProgress(queue, stats.liveMs, stats.lastActivityAt);
    const build = queue && queue.build;
    building = mfBgBuild.running;
    buildPaused = !!(build && build.paused);
    $('mfh-status').textContent = statusMsg
      || (build && !build.complete
        ? (building ? 'Loading puppets… ' : 'Build paused — ')
          + build.queried.length + '/' + build.total + ' loaded'
          + (build.note ? ' · ' + build.note : '')
        : queue ? 'Queue ready' : 'No queue yet — Build queue');
    $('mfh-current').textContent = cur
      ? mfNextStopLabel(cur).replace(/ ▶$/, '')
        + ' · stop ' + (queue.idx + 1) + ' of ' + queue.items.length
      : (build && !build.complete ? 'Fetching…' : 'Queue finished / empty');
    $('mfh-progress').textContent = mfProgressLine(prog)
      + ' · ' + prog.issuesLeft + ' issues left · '
      + prog.packsLeft + ' packs left';
    $('mfh-bar').value = prog.total
      ? Math.round(100 * prog.handled / prog.total) : 0;
    let taps = null;
    try { taps = mfNormalizeTapStats(JSON.parse(
      localStorage.getItem('mf_tap_stats') || 'null')); } catch (e) {}
    $('mfh-stats').textContent = 'Issues done ' + stats.issues
      + ' · packs done ' + stats.packs
      + (stats.sold || stats.gifted
        ? ' · sold ' + stats.sold + ' @ ' + (stats.sellTotal || 0).toFixed(2)
          + ' · gifted ' + stats.gifted : '')
      + (taps ? ' · taps session ' + mfTapTotal(taps.session)
        + ' / overall ' + mfTapTotal(taps.overall) : '');
    const next = $('mfh-next');
    next.textContent = cur ? mfNextStopLabel(cur)
      : (build && !build.complete && !building ? 'Resume loading ▶'
        : building ? 'Building…' : 'Build queue ▶');
    next.disabled = building && !cur; /* Next usable once first stops land */
    $('mfh-pause').textContent = buildPaused ? 'Resume build' : 'Pause build';
  }
  function runBuildHome() {
    mfStartBackgroundBuild(() => {
      const q = mfHomeQueue();
      if (q && q.build && q.build.failed.length && q.build.complete)
        statusMsg = mfBuildDiagnosticsLine(q);
      else if (statusMsg === 'Building queue…'
          || statusMsg === 'Resuming queue build…'
          || statusMsg === 'Resuming build…') statusMsg = '';
      renderHome();
    });
    renderHome();
  }
  function startBuildHome() {
    const settings = readSettings(true);
    const puppets = mfParsePuppets(settings.puppetsText);
    if (!puppets.length) {
      statusMsg = 'Add at least one puppet in Settings first.';
      $('mfh-settings').open = true; renderHome(); return;
    }
    if (!settings.creds.shared
        && puppets.some(p => !p.password)) {
      statusMsg = 'Enter shared password first.';
      $('mfh-settings').open = true; renderHome(); return;
    }
    mfStopBackgroundBuild(); buildPaused = false;
    queue = { items: [], idx: 0, pendingId: null, builtAt: Date.now(),
      build: mfNewBuildState(puppets) };
    stats = Object.assign(mfHomeStats(), { issues: 0, packs: 0, sold: 0,
      gifted: 0, sellTotal: 0, liveMs: 0, lastActivityAt: Date.now(),
      lastTickAt: 0 });
    mfHomeSaveQueue(queue); mfHomeSave('mf_stats_v4', stats);
    try {
      const tapState = mfNewTapSession(mfNormalizeTapStats(JSON.parse(
        localStorage.getItem('mf_tap_stats') || 'null')), Date.now(),
        's' + Date.now().toString(36));
      localStorage.setItem('mf_tap_stats', JSON.stringify(tapState));
    } catch (e) {}
    statusMsg = 'Building queue…'; renderHome();
    runBuildHome();
  }
  function openCurrentHome() {
    queue = mfHomeQueue();
    const cur = mfQueueCurrent(queue);
    if (!cur) {
      if (queue && queue.build && !queue.build.complete) {
        queue.build.paused = false; mfHomeSaveQueue(queue);
        statusMsg = 'Loading puppets…'; runBuildHome();
      } else startBuildHome();
      return;
    }
    const settings = readSettings(true);
    const prefs = settings.prefs;
    /* Farm while building: do not pause. Navigation may kill the
       in-flight read; the stop page resumes the background build. */
    if (queue.build && !queue.build.complete) queue.build.paused = false;
    queue.pendingId = cur.id; mfHomeSaveQueue(queue);
    liveTickHome(true);
    const chain = prefs.skipQueue !== false
      ? queue.items.slice(queue.idx + 1)
        .filter(x => x.status === 'todo').slice(0, MF_CHAIN_MAX) : [];
    let tapState = mfNormalizeTapStats(null);
    try { tapState = mfNormalizeTapStats(JSON.parse(
      localStorage.getItem('mf_tap_stats') || 'null')); } catch (e) {}
    location.href = mfBuildChainItemUrl(cur, {
      main: settings.creds.main, returnUrl: MF_HOME_URL,
      inlinePacks: prefs.inlinePacks, swipeDeck: prefs.swipeDeck,
      sellMode: prefs.sellMode, sellCfg: settings.sellCfg,
      sellTs: prefs.sellTs, autoFlip: prefs.autoFlip,
      autoFlipTs: prefs.autoFlipTs, ultraLight: prefs.ultraLight,
      ultraLightTs: prefs.ultraLightTs, shake: prefs.shake,
      shakeTs: prefs.shakeTs, shakeSens: prefs.shakeSens,
      shakeSensTs: prefs.shakeSensTs, shakeLockout: prefs.shakeLockout,
      shakeLockoutTs: prefs.shakeLockoutTs,
      skipQueue: prefs.skipQueue, skipTs: prefs.skipTs, chain,
      tapSession: tapState.session.id,
      tapSessionTs: tapState.session.startedAt,
      tapResetTs: tapState.resetTs,
      progress: mfQueueProgress(queue, stats.liveMs, stats.lastActivityAt) });
  }
  $('mfh-next').addEventListener('click', () => {
    liveTickHome(true); openCurrentHome();
  });
  $('mfh-build').addEventListener('click', () => startBuildHome());
  $('mfh-pause').addEventListener('click', () => {
    queue = mfHomeQueue();
    if (!queue || !queue.build || queue.build.complete) { renderHome(); return; }
    if (queue.build.paused) {
      queue.build.paused = false; mfHomeSaveQueue(queue);
      statusMsg = 'Resuming build…'; runBuildHome();
    } else {
      queue.build.paused = true; mfHomeSaveQueue(queue);
      mfStopBackgroundBuild();
      statusMsg = 'Build paused';
    }
    renderHome();
  });
  $('mfh-skip').addEventListener('click', () => {
    queue = mfHomeQueue(); const cur = mfQueueCurrent(queue);
    if (!cur) return;
    cur.status = 'skipped'; queue.pendingId = null;
    queue.idx++; mfHomeSaveQueue(queue);
    statusMsg = 'Skipped ' + cur.nation.replace(/_/g, ' ');
    renderHome();
  });
  $('mfh-clear').addEventListener('click', () => {
    mfStopBackgroundBuild(); buildPaused = true;
    mfHomeSaveQueue(null); statusMsg = 'Queue cleared'; renderHome();
  });
  $('mfh-save').addEventListener('click', () => {
    readSettings(true); renderHome();
  });
  $('mfh-diag').addEventListener('click', async () => {
    queue = mfHomeQueue();
    const text = mfErrorDiagnosticsText()
      + '\n' + mfBuildDiagnosticsLine(queue)
      + '\nsettings: puppets ' + mfParsePuppets($('mfh-puppets').value).length
      + ' main set ' + ($('mfh-main').value ? 'yes' : 'no')
      + ' password set ' + ($('mfh-shared').value ? 'yes' : 'no');
    try { await navigator.clipboard.writeText(text);
      statusMsg = 'Diagnostics copied ✓';
    } catch (e) { statusMsg = text.slice(0, 300); }
    renderHome();
  });
  let shakeState = null, lastShakeFire = 0;
  async function enableShakeHome() {
    try {
      if (typeof DeviceMotionEvent !== 'undefined'
          && typeof DeviceMotionEvent.requestPermission === 'function') {
        const r = await DeviceMotionEvent.requestPermission();
        if (r !== 'granted') { statusMsg = 'Motion permission denied'; renderHome(); return; }
      }
      window.addEventListener('devicemotion', e => {
        const prefs = mfHomePrefs();
        if (prefs.shake === false || $('mfh-settings').open) return;
        const a = e.accelerationIncludingGravity || e.acceleration || {};
        const step = mfShakeStep(shakeState,
          { x: a.x || 0, y: a.y || 0, z: a.z || 0 }, Date.now(),
          { sensitivity: mfNormalizeShakeSens(prefs.shakeSens),
            lockoutMs: mfNormalizeShakeLockout(prefs.shakeLockout) });
        shakeState = step.state;
        if (step.fire && Date.now() - lastShakeFire > 500) {
          lastShakeFire = Date.now(); openCurrentHome();
        }
      });
      statusMsg = 'Shake enabled'; renderHome();
    } catch (e) {
      statusMsg = 'Shake error: ' + (e.message || e); renderHome();
    }
  }
  $('mfh-motion').addEventListener('click', enableShakeHome);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      liveTickHome(false);
      mfStopBackgroundBuild();
    } else { stats.lastTickAt = 0; stats.lastActivityAt = Date.now();
      runBuildHome(); }
    renderHome();
  });
  setInterval(() => { liveTickHome(false); renderHome(); }, 5000);
  renderHome();
  /* Resume an incomplete build on return (API reads only, sequential). */
  queue = mfHomeQueue();
  if (queue && queue.build && !queue.build.complete && !queue.build.paused
      && mfParsePuppets(mfHomeSetup().puppets).length) {
    statusMsg = 'Resuming queue build…';
    runBuildHome();
  }
  return panel;
}

try {
  if (!mfIsAskBidCardPage(location.href)) {
    const mfHomeReturn = mfIsHomeReturn(location.search);
    const mfEnabled = mfFarmEnabledDecision(mfFarmStoredEnabled(),
      params.has('mobilefarm'), mfHomeReturn);
    mfInjectToggle(mfEnabled);
    if (mfEnabled && (params.has('mobilefarm') || mfHomeReturn)) {
      mfSetFarmEnabled(true);
    }
    if (mfEnabled && mfHomeReturn) {
      mfHomeApplyReturn();
      try { history.replaceState(null, '', location.pathname); } catch (e) {}
      mfHomeShow();
    } else if (mfEnabled && !params.has('mobilefarm')
        && !(mfShouldActivate(false, mfActiveAt, Date.now())
          && /show_dilemma|enact_dilemma|page=deck|page=dilemmas|open_loot/.test(location.pathname))) {
      /* ON + normal page: queue dock owns the farm. Param-dropped
         dilemma/deck/enact hops inside the active window still route
         through main() below. */
      mfHomeShow();
    } else if (mfEnabled
        && mfShouldActivate(params.has('mobilefarm'), mfActiveAt, Date.now())) {
      try { sessionStorage.setItem('mf_active_at', String(Date.now())); } catch (e) {}
      try { localStorage.setItem('mf_active_at', String(Date.now())); } catch (e) {}
      mfShowBootBar('Mobile Farm loading…');
      try { window.__mfOnError = (rec) => {
        if (rec && rec.src === 'page') return;
        mfShowBootDot(true);
        if (!document.getElementById('mf-primary')
            && !document.getElementById('mf-login'))
          mfShowBootBar('Mobile Farm error: ' + rec.msg, true);
      }; } catch (e) {}
      try {
        main();
        try { window.__mfBranchReason = mfBranchReason; } catch (e) {}
        if (document.getElementById('mf-primary')
            || document.getElementById('mf-login')) mfClearBootBar();
        else mfShowBootBar('Mobile Farm loaded but no button rendered — '
          + 'tap i if visible, or go back and reopen.', true);
      } catch (e) {
        mfNoteInitError('main', e);
        mfShowBootBar('Mobile Farm hit an error: ' + (e && e.message || e), true);
      }
    }
    /* OFF: only the small Farm OFF toggle; normal Safari browsing. */
  }
} catch (e) { try { mfShowBootBar('Mobile Farm boot error: '
  + (e && e.message || e), true); } catch (err) {} }


function main() {
  const url = new URL(location.href);
  const nationMatch = url.pathname.match(/nation=([^/]+)/);
  /* A deck URL can arrive with NO nation= segment (redirect/form
     hop dropped it — seen in the wild with template=none): the
     logged-in nation from the page body is the deck owner then. */
  const targetNation = (nationMatch
    ? mfSafeDecode(nationMatch[1]).toLowerCase()
    : ((document.body && document.body.getAttribute('data-nname')) || '')
      .toLowerCase()) || null;

  /* Remember where "Back to queue" goes (survives the login/enact hops,
     which may drop query params). Stored on the nationstates.net origin. */
  const mfreturn = params.get('mfreturn');
  const mfitem = params.get('mfitem');
  try {
    if (mfreturn) { localStorage.setItem('mf_return', mfreturn);
      sessionStorage.setItem('mf_return', mfreturn); }
    if (mfitem) { localStorage.setItem('mf_item', mfitem);
      sessionStorage.setItem('mf_item', mfitem); }
  } catch (e) { /* private mode etc. — back button falls back to history */ }
  const returnUrl = mfreturn || safeSs('mf_return') || safeLs('mf_return');
  const itemId = mfitem || safeSs('mf_item') || safeLs('mf_item');
  /* Inline pack opening preference: sheet mfInline param wins and syncs
     the userscript setting; otherwise ⚙ setting; default ON. */
  const inlinePacks = mfResolveInlinePref(params.get('mfInline'),
    loadPrefs().inlinePacks);
  if (['0','1','true','false'].includes(params.get('mfInline'))) savePrefs({ inlinePacks });
  /* Power-pack reveal preference: sheet mfSwipe param wins + syncs,
     else ⚙ setting, default ON (off = Keep/Sell grid). */
  const swipeDeck = mfResolveInlinePref(params.get('mfSwipe'),
    loadPrefs().swipeDeck);
  if (['0','1','true','false'].includes(params.get('mfSwipe'))) savePrefs({ swipeDeck });
  /* Inline-sell mode : own toggle, sheet mfSellMode wins +
     syncs, else ⚙, default OFF. Threshold cfg rides mfSellCfg
     (base64url JSON); sheet wins + syncs, else stored, else defaults
     (sell any bid at the bid price; gift over 1.00, legendaries always, gift beats sell).
     Precedence: inline-sell > inline process > open-and-move-on. */
  const sellSync = mfResolveSellSync(params.get('mfSellMode'),
    params.get('mfSellTs'), loadPrefs().sellMode, loadPrefs().sellModeTs);
  const sellMode = sellSync.sellMode;
  const sellModeTs = sellSync.ts;
  savePrefs({ sellMode, sellModeTs });
  let sellCfg = mfDefaultSellCfg();
  if (params.get('mfSellCfg')) {
    sellCfg = mfDecodeSellCfg(params.get('mfSellCfg'));
    savePrefs({ sellCfg: mfEncodeSellCfg(sellCfg),
      sellCfgTs: Number(params.get('mfSellTs')) || 0 });
  } else if (loadPrefs().sellCfg) {
    sellCfg = mfDecodeSellCfg(loadPrefs().sellCfg);
  }
  /* Auto-flip cards as shown: default ON, global for all puppets,
     newest sheet/⚙ change wins (same sync as inline-sell). */
  const autoFlipSync = mfResolveAutoFlipSync(params.get('mfAutoFlip'),
    params.get('mfAutoFlipTs'), loadPrefs().autoFlip, loadPrefs().autoFlipTs);
  const autoFlip = autoFlipSync.autoFlip;
  const autoFlipTs = autoFlipSync.ts;
  savePrefs({ autoFlip, autoFlipTs });
  /* Template none / ultra-light: default OFF, global for all puppets,
     newest sheet/⚙ change wins. Bare template + no images + flat UI. */
  const ultraSync = mfResolveUltraLightSync(params.get('mfUltraLight'),
    params.get('mfUltraLightTs'), loadPrefs().ultraLight, loadPrefs().ultraLightTs);
  const ultraLight = ultraSync.ultraLight;
  const ultraLightTs = ultraSync.ts;
  savePrefs({ ultraLight, ultraLightTs });
  /* v3.47.0: swipe/sweep + tap-anywhere triggers REMOVED — tap the
     big button or use motion (shake). Stale params/prefs ignored. */
  const sweep = false, sweepTs = 0;
  const tapAnywhere = false, tapAnywhereTs = 0;
  const shakeSync = mfResolveEasyInputSync(params.get('mfShake'),
    params.get('mfShakeTs'), loadPrefs().shake, loadPrefs().shakeTs);
  const shake = shakeSync.value, shakeTs = shakeSync.ts;
  const shakeSensSync = mfResolveShakeSensSync(params.get('mfShakeSens'),
    params.get('mfShakeSensTs'), loadPrefs().shakeSens,
    loadPrefs().shakeSensTs);
  const shakeSens = shakeSensSync.value, shakeSensTs = shakeSensSync.ts;
  const shakeLockSync = mfResolveShakeLockoutSync(params.get('mfShakeLock'),
    params.get('mfShakeLockTs'), loadPrefs().shakeLockout,
    loadPrefs().shakeLockoutTs);
  const shakeLockout = shakeLockSync.value, shakeLockoutTs = shakeLockSync.ts;
  const anyInput = false, anyInputTs = 0; /* removed v3.47.0 */
  savePrefs({ tapAnywhere, tapAnywhereTs, shake, shakeTs,
    shakeSens, shakeSensTs, shakeLockout, shakeLockoutTs,
    anyInput, anyInputTs });
  /* Skip queue between puppets: default ON, global, newest wins.
     The sheet sends the next stops in mfChain; finishing a stop
     makes the bar go straight to the next puppet (navigation only). */
  const skipSync = mfResolveSkipSync(params.get('mfSkipQueue'),
    params.get('mfSkipTs'), loadPrefs().skipQueue, loadPrefs().skipTs);
  const skipQueue = skipSync.skipQueue;
  const skipTs = skipSync.ts;
  savePrefs({ skipQueue, skipTs });
  /* Tap stats: counted here, persisted in localStorage on the
     NationStates origin, snapshot passed back to the sheet in
     mfTaps. Sheet Build/reset sends a new session id (+ reset
     timestamp for overall); 30 idle minutes rolls the session. */
  let tapState = mfNormalizeTapStats(null);
  try { tapState = mfNormalizeTapStats(JSON.parse(safeLs('mf_tap_stats') || 'null')); }
  catch (e) { /* fresh stats */ }
  if (params.get('mfTaps')) {
    const snap = mfDecodeTapStats(params.get('mfTaps'));
    if (snap) tapState = mfMergeTapStats(tapState, snap);
  }
  const tapResetParam = Number(params.get('mfTapReset')) || 0;
  const tapSessionParam = params.get('mfTapSession') || '';
  const tapSessionTsParam = Number(params.get('mfTapSessionTs')) || 0;
  if (tapResetParam > tapState.resetTs) {
    tapState = mfResetTapStats(tapState, 'overall', tapResetParam,
      tapSessionParam || undefined);
    if (tapSessionTsParam) tapState.session.startedAt = tapSessionTsParam;
  } else if (tapSessionParam && tapSessionParam !== tapState.session.id
      && (tapSessionTsParam > tapState.session.startedAt
        || mfTapTotal(tapState.session) === 0)) {
    tapState = mfNewTapSession(tapState,
      tapSessionTsParam || Date.now(), tapSessionParam);
  }
  if (mfTapTotal(tapState.session) > 0 && tapState.session.lastTapAt
      && Date.now() - tapState.session.lastTapAt > MF_TAP_IDLE_MS) {
    tapState = mfNewTapSession(tapState, Date.now(),
      's' + Date.now().toString(36));
  }
  function saveTapState() {
    try { localStorage.setItem('mf_tap_stats', JSON.stringify(tapState)); }
    catch (e) { /* stats are a bonus; never block the flow */ }
  }
  function mfTapTagText() {
    return (sellMode ? 'inline sell ON · ' : '')
      + '' + mfTapTotal(tapState.session) + ' session · '
      + mfTapTotal(tapState.overall) + ' overall taps';
  }
  function mfTap(action, nation) {
    tapState = mfCountTap(tapState, action, Date.now(),
      nation || targetNation || loggedNation || '');
    saveTapState();
    document.querySelectorAll('.mf-tap-tag').forEach(el => {
      el.textContent = mfTapTagText();
    });
  }
  saveTapState();
  try { localStorage.removeItem('mf_bank_stats'); } catch (e) {}
  const inlineEffective = inlinePacks || sellMode;
  /* Main nation for gift-to-main: sheet mfmain param wins (stored),
     else the ⚙ main nation. */
  const mfmainParam = params.get('mfmain');
  try { if (mfmainParam) localStorage.setItem('mf_main', mfmainParam); } catch (e) {}
  const mainNation = mfCanonNationName(mfmainParam || safeLs('mf_main')
    || loadCreds().main || '');
  let openingBusy = false; /* a real-button click is in flight */
  let mfBusy = false; /* a sell is in flight (sequential rule) */
  let mfPackCards = []; /* registry: processed rows are REMOVED from
     the DOM, so the full pack list lives here for totals/summary */
  const mfSleep = (ms) => new Promise(r => setTimeout(r, ms));
  let mfLastFetchAt = 0;
  let packProcessingActive = false;
  /* Declared HERE, before routing: every branch below returns early,
     so any let declared further down main() is still in its temporal
     dead zone when a button handler fires. That was the back-to-queue
     bug: backButton read mfSessionResults (declared near the sell-mode
     code) and threw ReferenceError after an answered issue, when no
     pack cards existed to short-circuit the check. */
  let mfDeckCards = [], mfDeckIdx = 0;
  let mfSellModeActive = false;
  let mfSellState = null;
  let mfSessionResults = null;
  /* Chain state: upcoming stops + accumulated done ids/results from
     earlier stops in this chain. A link carrying mfitem is a fresh
     sheet/chain entry — its params replace stored state (clearing
     stale accumulators); param-dropping hops fall back to storage. */
  let mfChainItems = [], mfDoneChainPrior = [], mfResultsPrior = null;
  try {
    if (params.has('mfitem')) {
      localStorage.setItem('mf_chain', params.get('mfChain') || '');
      localStorage.setItem('mf_done_chain', params.get('mfDoneChain') || '');
      localStorage.setItem('mf_results_prior', params.get('mfResults') || '');
    }
    mfChainItems = mfDecodeChain(params.get('mfChain')
      || safeLs('mf_chain') || '');
    mfDoneChainPrior = mfDecodeDoneChain(params.get('mfDoneChain')
      || safeLs('mf_done_chain') || '');
    const priorRaw = params.get('mfResults') || safeLs('mf_results_prior') || '';
    if (priorRaw) {
      const prior = mfDecodeResults(priorRaw);
      if (Object.values(prior).some(v => v > 0)) {
        mfResultsPrior = prior;
        mfSessionResults = Object.assign({}, prior);
      }
    }
  } catch (e) { /* chain is an optimization; back-to-queue still works */ }
  /* Live progress snapshot (v4.0.2): mfProg param wins/merges over
     stored; ticked every second while visible + recently active. */
  let mfProgress = mfNormalizeProgress(null);
  try {
    const storedProg = mfDecodeProgress(safeLs('mf_progress') || '');
    const paramProg = mfDecodeProgress(params.get('mfProg') || '');
    mfProgress = mfMergeProgress(storedProg, paramProg);
    if (params.has('mfitem') && paramProg) mfProgress = paramProg;
    /* Navigation gap counts only if short + recently active. */
    mfProgress = mfLiveAdvance(mfProgress, Date.now(), !document.hidden);
    if (!mfProgress.lastActivityAt) mfProgress.lastActivityAt = Date.now();
    localStorage.setItem('mf_progress', mfEncodeProgress(mfProgress));
  } catch (e) { /* progress is a bonus; never block the flow */ }
  let mfProgressPersistAt = 0;
  let mfProgressCounted = false; /* current stop already in handled */
  let mfFinishedStop = false; /* bar is Next/Back at a finished stop */
  function mfSaveProgress() {
    try { localStorage.setItem('mf_progress', mfEncodeProgress(mfProgress)); }
    catch (e) {}
  }
  function mfRenderProgress() {
    let el = document.getElementById('mf-progress');
    if (!el) {
      el = document.createElement('div');
      el.id = 'mf-progress';
      el.setAttribute('aria-label', 'Queue progress');
      el.innerHTML = '<div id="mf-progress-text"></div>'
        + '<div id="mf-progress-bar"><i id="mf-progress-fill"></i></div>';
      document.documentElement.appendChild(el);
    }
    const text = el.querySelector('#mf-progress-text');
    const fill = el.querySelector('#mf-progress-fill');
    if (text) text.textContent = mfProgressLine(mfProgress);
    if (fill) fill.style.width = (mfProgress.total
      ? Math.round(100 * mfProgress.handled / mfProgress.total) : 0) + '%';
    return el;
  }
  function mfLiveTick(activity) {
    const now = Date.now();
    if (activity) mfProgress.lastActivityAt = now;
    mfProgress = mfLiveAdvance(mfProgress, now, !document.hidden);
    if (activity || now - mfProgressPersistAt > 5000) {
      mfProgressPersistAt = now; mfSaveProgress();
    }
    mfRenderProgress();
  }
  function mfProgressForHop(handledDelta) {
    mfLiveTick(true);
    const p = mfNormalizeProgress(mfProgress);
    if (handledDelta) {
      p.handled = Math.min(p.total || p.handled + handledDelta,
        p.handled + handledDelta);
      if (p.issuesLeft + p.packsLeft > 0) {
        if (mfkind === 'pack')
          p.packsLeft = Math.max(0, p.packsLeft - handledDelta);
        else p.issuesLeft = Math.max(0, p.issuesLeft - handledDelta);
      }
    }
    mfProgress = p; mfSaveProgress(); mfRenderProgress();
    return p;
  }
  try {
    ['pointerdown', 'touchstart', 'keydown'].forEach(ev =>
      document.addEventListener(ev, () => mfLiveTick(true),
        { capture: true, passive: true }));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { mfLiveTick(false); mfSaveProgress(); }
      else { mfProgress.lastTickAt = 0;
        mfProgress.lastActivityAt = Date.now(); mfLiveTick(false);
        mfStartBackgroundBuild(mfOnBackgroundBuild); }
    });
    window.addEventListener('pagehide', () => {
      mfLiveTick(false); mfSaveProgress(); });
    setInterval(() => mfLiveTick(false), 1000);
  } catch (e) { /* ticking is a bonus */ }
  /* Farm while building: resume the queue build on this stop page.
     Each landed puppet appends stops, grows progress total, keeps
     '+ loading' on the strip, and refreshes the next-stop chain —
     if the bar is sitting on Back to queue at a finished stop and a
     new stop lands, it becomes Next. */
  function mfOnBackgroundBuild(queue) {
    if (!queue) return;
    const qp = mfQueueProgress(queue, mfProgress.liveMs,
      mfProgress.lastActivityAt);
    mfProgress.total = Math.max(mfProgress.total, qp.total);
    mfProgress.loading = qp.loading;
    const done = new Set(mfDoneChainPrior.map(String));
    if (mfProgressCounted && itemId) done.add(String(itemId));
    const left = queue.items.filter(it => it.status === 'todo'
      && !done.has(String(it.id)) && String(it.id) !== String(itemId));
    mfProgress.issuesLeft = left.filter(it => it.type === 'issue').length;
    mfProgress.packsLeft = left.filter(it => it.type === 'pack').length;
    mfChainItems = mfRefreshChain(queue.items, itemId,
      mfDoneChainPrior, mfChainItems);
    try { localStorage.setItem('mf_chain', mfEncodeChain(mfChainItems)); }
    catch (e) {}
    mfSaveProgress(); mfRenderProgress();
    if (mfFinishedStop && mfChainItems.length) showNextOrBack();
  }
  try {
    const q0 = mfHomeQueue();
    if (q0 && q0.build && !q0.build.complete) {
      mfProgress.loading = true;
      mfProgress.total = Math.max(mfProgress.total, q0.items.length);
      mfRenderProgress();
    }
    mfStartBackgroundBuild(mfOnBackgroundBuild);
  } catch (e) { /* background build is a bonus; farming still works */ }
  let mfAutoFlippedIds = new Set(); /* per pack: never re-flip */
  let mfFlipDiag = '';
  let mfCaptchaInfo = null; /* captcha branch state for diagnostics */ /* first card classes/transform before/after DOM flip */
  let mfBranch = 'init';
  /* Queue-item kind from the sheet (pack/issue/…): a pack stop is
     guaranteed a pack, so the one button offers Open immediately. */
  const mfkind = params.get('mfkind') || safeLs('mf_kind') || '';
  try { if (params.get('mfkind')) localStorage.setItem('mf_kind', mfkind); } catch (e) {}
  /* Did we just open a pack and land here? (pending flag set by the
     open press, or the open URL itself). Inline OFF uses this to
     open-and-move-on instead of processing . */
  let openPending = false;
  try { openPending = !!sessionStorage.getItem('mf_open_pending'); } catch (e) {}
  const justOpenedPack = openPending || /open_loot_box/.test(location.href);

  /* Fixed thumb buttons are single persistent elements whose label/action
     swap per state. Declared BEFORE installSweepTrigger so its
     handlers never read a temporal-dead-zone variable. mfCurrentBar
     is whichever render last claimed the bar ('primary' | 'pack' |
     'login') — a sweep fires exactly that state, nothing stale.
     mfLastSweep is the diagnostics record of the last sweep. */
  let primaryBtn = null, primaryFn = null, primaryLabel = '', primaryCls = '';
  let packBtn = null, packFn = null, packLabel = '';
  let mfCurrentBar = 'primary';
  let mfLastSweep = 'none yet';
  let mfLastTrigger = 'none yet', mfLastTriggerAt = -Infinity;
  let mfShakeStatus = 'off';
  let mfMotionOverlayVisible = false, mfMotionGraceUntil = 0;
  /* Bar lockout: set ONLY once a request has actually been
     dispatched (mfBeginRequestLock around a sent fetch, a fired
     form submit, a clicked page-ajax control) and cleared the
     moment that response returns or errors. Taps themselves and
     page arrival/navigation never lock — double-taps are stopped
     by per-action spent flags (answered/opening/proceeded/login/
     back/next), not by greying the bar. While a request lock (or
     the captcha lock) is set, tap and swipe on the bar/pack button
     are ignored and both are disabled+greyed. */
  let mfBarLocked = false, primaryActionable = false;
  let mfBarTapFeedback = null; /* login status line hook (v3.48.0) */
  let mfLockTimer = null, mfLockSince = 0, mfLockWatchdogExempt = false;
  let mfWatchdogFires = 0, mfLastActionable = null;
  let mfRequestDepth = 0, mfRequestLockActive = false;
  let mfLoginSubmit = null;
  let mfDilemmaDiag = ''; /* option name/value + form action (v3.49.0) */
  /* Declared HERE, before routing/installEasyInputs: branches return
     early, so a let further down main() is still in its temporal dead
     zone when a handler calls mfLockBar/mfUnlockBar (the v3.39.0
     'Cannot access mfDisabledPageControls before initialization'
     error on issue pages). Same for mfEscapeLockUntil. */
  let mfDisabledPageControls = [];
  let mfEscapeLockUntil = 0;

  /* Guarded entry: every async action (bar/pack/card/swipe/escape)
     runs through here so a rejected promise can never surface as an
     anonymous unhandledrejection. On failure: record with branch,
     free busy + request lock, show a retry-safe status; the card is
     NOT marked processed by the guard. */
  function mfHandleGuardedError(label, e, statusEl) {
    mfNoteInitError(label, e);
    openingBusy = false;
    try { mfSetBusy(mfPackCards, false); } catch (err) {}
    if (!(mfCaptchaInfo && !mfCaptchaInfo.solved)) {
      mfRequestDepth = 0; mfRequestLockActive = false;
      try { mfUnlockBar(); } catch (err) {}
    }
    const msg = mfRequestFailureMessage(label, e);
    if (statusEl) statusEl.textContent = msg;
    else mfShowBootBar(msg, true);
  }
  function mfGuard(label, fn, statusEl) {
    try {
      const p = fn();
      if (p && typeof p.catch === 'function')
        p.catch(e => mfHandleGuardedError(label, e, statusEl));
      return p;
    } catch (e) { mfHandleGuardedError(label, e, statusEl); return null; }
  }

  try { injectStyles(); } catch (e) { mfNoteInitError('styles', e); }
  try { installEasyInputs(); } catch (e) { mfNoteInitError('easy-inputs', e); }
  disableOtherSubmitsLater();

  const loggedOut = !!document.querySelector('#loggedout');
  const loggedInEl = document.querySelector('#loggedin');
  const loggedNation = (document.body && document.body.getAttribute('data-nname') || '').toLowerCase();
  const isDilemma = /page=show_dilemma/.test(url.pathname);
  const isEnact = /page=enact_dilemma/.test(url.pathname);
  const isDeck = /page=deck/.test(url.pathname);
  const hasDilemmaPaper = !!document.querySelector('.dilemmapaper');
  const lootBtn = document.querySelector('.lootboxbutton');
  let openPack = null;
  try { openPack = findOpenPackControl(); }
  catch (e) { mfNoteInitError('open-pack-detect', e); }

  /* ---- login switching (adapted from Kractero's Simple Card Switcher,
         Enter key replaced by one giant tap button) ---- */
  let needLogin = false;
  if (targetNation) {
    if (loggedOut) needLogin = true;
    else if (loggedInEl && loggedNation && loggedNation !== targetNation) needLogin = true;
    /* template-overall=none pages may have no login banner at all; a dilemma
       URL with no dilemma paper means we're not logged in as that nation. */
    else if (isDilemma && !hasDilemmaPaper && !isEnact) needLogin = true;
  }
  /* Captcha interstitial ("Paperwork Inspection") wins over every
     other branch: whatever stop we were heading to, the captcha must
     be solved by the user first. The bar locks until then. */
  /* No Loading lock on arrival: routing below synchronously shows
     the real actionable state for this page. */
  let captchaPage = { detected: false };
  try { captchaPage = detectCaptchaPage(); }
  catch (e) { mfNoteInitError('captcha-detect', e); }
  if (captchaPage.detected) {
    mfBranch = 'captcha'; mfSetBranchReason('captcha: ' + (captchaPage.reason || 'detected'));
    showCaptcha(captchaPage);
    showGear(); showDiag();
    return;
  }

  if (needLogin && targetNation) { mfBranch = 'login'; mfSetBranchReason('login: need ' + targetNation); showLogin(targetNation); showDiag(); return; }

  if (isDilemma && hasDilemmaPaper) { mfBranch = 'dilemma'; mfSetBranchReason('dilemma: paper found'); compactDilemma(); showDiag(); return; }

  /* Deck BEFORE the loot-button branch: the deck page itself carries a
     .lootboxbutton, and routing it into the result-page branch sent the
     left button to "go to deck" from the deck — the first pack never
     triggered. */
  if (isDeck) {
    mfBranch = 'deck';
    /* INLINE (one button): the fixed RIGHT button is Open pack and
       pressing it literally clicks the deck page's OWN open-pack
       button (scrolled into view + outlined so it is visible). The
       page then does whatever it does — navigate or reveal in place —
       and pack processing picks up from there. No fetch, no
       constructed URL. If no real button is on the deck, show what
       controls were found instead of guessing. Small top-left escape
       leaves without opening.
       NON-inline: previous behavior — left button clicks the deck's
       open-pack button, right is always back to queue. */
    const packLikely = mfkind === 'pack' || !!openPack
      || mfDeckIndicatesPacks(document.body && document.body.textContent);
    if (!mfShouldProcessPack(inlinePacks, sellMode) && justOpenedPack) {
      mfSetBranchReason('deck: inline off, just opened — move on, no processing');
      /* Inline OFF: pack opened, do NOT process — move right on. */
      showOpenedMoveOn(); showGear(); return;
    }
    if (inlineEffective && targetNation) {
      hidePack();
      mfSetBranchReason(openPack
        ? 'deck: inline, open-pack control found'
        : (packLikely
          ? 'deck: inline, pack likely but NO open-pack control found'
          : 'deck: inline, no packs indicated — stop finished'));
      if (openPack) {
        revealRealOpenButton(openPack.el);
        showPrimary(mfOneButtonLabel('open-pack'), 'mf-packgold',
          () => clickRealOpenButton(targetNation));
        showBackEscape();
      } else if (packLikely) {
        showNoOpenButton(targetNation);
        showPrimary('⬅ Back to queue', 'mf-back', backButton(returnUrl, itemId).fn);
        showEscape('↻ Reload deck', () => { location.href = deckUrl(targetNation); });
      } else {
        showNextOrBack(); /* no packs here: stop finished */
      }
    } else if (openPack) {
      mfSetBranchReason('deck: non-inline, open-pack control found'
        + (inlineEffective ? '' : ' (inline off)'));
      revealRealOpenButton(openPack.el);
      showPack('Open pack', () => triggerOpenPack(openPack));
      showPrimary('⬅ Back to queue', 'mf-back', backButton(returnUrl, itemId).fn);
    } else if (mfDeckIndicatesPacks(document.body && document.body.textContent)) {
      mfSetBranchReason('deck: packs indicated but NO open-pack control found'
        + (targetNation ? '' : ' and no target nation'));
      showNoOpenButton(targetNation);
      showPrimary('⬅ Back to queue', 'mf-back', backButton(returnUrl, itemId).fn);
    } else {
      mfSetBranchReason('deck: no open-pack control, no packs indicated — stop finished');
      showNextOrBack(); /* no packs here: stop finished */
    }
    showGear(); showDiag();
    /* Pack processing only inline; inline OFF opens and moves on. */
    if (mfShouldProcessPack(inlinePacks, sellMode)) mfSafePackInit();
    else mfSetBranchReason(mfBranchReason + '; pack processing not started (inline off, sell mode off)');
    return;
  }

  if (isEnact || lootBtn || openPack) {
    mfBranch = isEnact ? 'enact' : 'loot';
    mfSetBranchReason(mfBranch + ': lootBtn=' + !!lootBtn + ' openPack=' + !!openPack + ' target=' + (targetNation || 'none'));
    /* Issue answered. INLINE (one button): if a pack dropped and the
       page has its real open-pack button, the fixed RIGHT button is
       Open pack and pressing it clicks that real button. If a pack
       dropped but there's no real button on THIS page, the button is
       Go to deck — the deck is where the real button lives, and
       there the same spot becomes Open pack. No left button; small
       top-left escape leaves without opening.
       NON-inline: left button goes to the deck / clicks the real
       button, right is back. */
    if ((lootBtn || openPack) && targetNation && inlineEffective) {
      hidePack();
      if (openPack) {
        revealRealOpenButton(openPack.el);
        showPrimary(mfOneButtonLabel('open-pack'), 'mf-packgold',
          () => clickRealOpenButton(targetNation));
      } else {
        showPrimary(mfOneButtonLabel('go-to-deck'), 'mf-packgold',
          () => { location.href = deckUrl(targetNation); });
      }
      showBackEscape();
    } else if ((lootBtn || openPack) && targetNation) {
      if (openPack) {
        revealRealOpenButton(openPack.el);
        showPack('Open pack', () => triggerOpenPack(openPack));
      } else {
        showPack('Pack — go to deck', () => { location.href = deckUrl(targetNation); });
      }
      showPrimary('⬅ Back to queue', 'mf-back', backButton(returnUrl, itemId).fn);
    } else {
      if (inlineEffective) hidePack();
      showNextOrBack(); /* issue answered, no pack: stop finished */
    }
    showGear(); showDiag();
    if (mfShouldProcessPack(inlinePacks, sellMode)) mfSafePackInit();
    return;
  }

  /* Any other sheet-linked page (e.g. dilemmas list): keep issue links
     carrying our params, proceed bar across the bottom as always. */
  document.querySelectorAll('a[href*="page=show_dilemma"]').forEach(carryParams);
  if (inlineEffective) hidePack();
  mfBranch = 'other';
  mfSetBranchReason('other: no captcha/login/dilemma/deck/loot match on ' + url.pathname);
  showPrimary('⬅ Back to queue', 'mf-back', backButton(returnUrl, itemId).fn);
  showBackEscape();
  showGear(); showDiag();

  /* Pack processing failures must never take the big bar down:
     bar/escape/gear render first, processing is best-effort. */
  function mfSafePackInit(provided) {
    mfSetBranchReason(mfBranchReason + '; pack processing started');
    try {
      const p = initPackProcessing(provided);
      if (p && p.catch) p.catch(e => {
        mfNoteInitError('pack-processing', e);
        mfShowBootBar('Pack processing error: ' + (e && e.message || e), true);
      });
    } catch (e) {
      mfNoteInitError('pack-processing', e);
      mfShowBootBar('Pack processing error: ' + (e && e.message || e), true);
    }
  }

  /* ================= helpers ================= */
  function safeLs(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function safeSs(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }

  /* Plain deck URL for a nation, carrying our markers so the userscript
     stays active there and Back-to-queue still knows the queue item. */
  function deckUrl(nation) {
    return 'https://www.nationstates.net/page=deck/nation=' + encodeURIComponent(nation)
      + '/' + (ultraLight ? 'template-overall=none/' : '')
      + '?mobilefarm=1&mfkind=pack&mfitem=' + encodeURIComponent(itemId || '')
      + '&mfreturn=' + encodeURIComponent(returnUrl || '')
      + '&mfInline=' + (inlinePacks ? '1' : '0')
      + '&mfSwipe=' + (swipeDeck ? '1' : '0')
      + '&mfSellMode=' + (sellMode ? '1' : '0')
      + '&mfSellCfg=' + encodeURIComponent(mfEncodeSellCfg(sellCfg))
      + '&mfSellTs=' + sellModeTs
      + '&mfAutoFlip=' + (autoFlip ? '1' : '0')
      + '&mfAutoFlipTs=' + autoFlipTs
      + '&mfUltraLight=' + (ultraLight ? '1' : '0')
      + '&mfUltraLightTs=' + ultraLightTs
      + '&mfSweep=' + (sweep ? '1' : '0')
      + '&mfSweepTs=' + sweepTs
      + '&mfTapAny=' + (tapAnywhere ? '1' : '0')
      + '&mfTapAnyTs=' + tapAnywhereTs
      + '&mfShake=' + (shake ? '1' : '0')
      + '&mfShakeTs=' + shakeTs
      + '&mfShakeSens=' + shakeSens
      + '&mfShakeSensTs=' + shakeSensTs
      + '&mfShakeLock=' + shakeLockout
      + '&mfShakeLockTs=' + shakeLockoutTs
      + '&mfAnyInput=' + (anyInput ? '1' : '0')
      + '&mfAnyInputTs=' + anyInputTs
      + (ultraLight ? '&template=none' : '')
      + '&mfSkipQueue=' + (skipQueue ? '1' : '0')
      + '&mfSkipTs=' + skipTs
      + '&mfTapSession=' + encodeURIComponent(tapState.session.id || '')
      + '&mfTapSessionTs=' + (tapState.session.startedAt || 0)
      + (tapState.resetTs ? '&mfTapReset=' + tapState.resetTs : '')
      + (mfEncodeChain(mfChainItems)
        ? '&mfChain=' + encodeURIComponent(mfEncodeChain(mfChainItems)) : '')
      + (mfEncodeDoneChain(mfDoneChainPrior)
        ? '&mfDoneChain=' + encodeURIComponent(mfEncodeDoneChain(mfDoneChainPrior)) : '')
      + (mfResultsPrior
        ? '&mfResults=' + encodeURIComponent(mfEncodeResults(mfResultsPrior)) : '')
      + '&mfmain=' + encodeURIComponent(mainNation || '')
      + (mfEncodeProgress(mfProgressForHop(0))
        ? '&mfProg=' + encodeURIComponent(mfEncodeProgress(mfProgress)) : '')
      + '&script=' + encodeURIComponent(mfScriptId(loadCreds().main))
      + '&userclick=' + Date.now();
  }

  /* Gather every control on the page as a descriptor for
     mfPickOpenPack / mfControlsDiagnostics. Our own injected UI is
     flagged isOurs so detection can never pick our giant button, the
     pack panel, settings or login. Hidden uses computed
     style, not offsetParent (fixed/sticky controls and template-none
     pages can report offsetParent null while visible). */
  function gatherOpenCandidates() {
    const els = document.querySelectorAll(
      'a, form, button, input');
    const cands = [];
    els.forEach((el) => {
      let hidden = false;
      try {
        const cs = getComputedStyle(el);
        hidden = cs.display === 'none' || cs.visibility === 'hidden';
      } catch (e) { /* keep visible */ }
      const cls = typeof el.className === 'string' ? el.className : '';
      /* A form's textContent does NOT include its submit input's value
         ("Open Pack" lives there), so fold submit labels into the
         form's descriptor text for detection + diagnostics. */
      let text = el.textContent || '';
      if (el.tagName === 'FORM') {
        el.querySelectorAll(
          'input[type="submit"], input[type="button"], input[type="image"], button')
          .forEach((b) => { text += ' ' + (b.value || b.textContent || ''); });
      }
      cands.push({
        el,
        tag: el.tagName,
        href: el.tagName === 'A' ? (el.href || '') : '',
        formAction: el.tagName === 'FORM' ? (el.action || '') : '',
        method: el.tagName === 'FORM' ? (el.method || '') : '',
        type: (el.getAttribute && el.getAttribute('type')) || '',
        className: cls,
        id: el.id || '',
        name: (el.getAttribute && el.getAttribute('name')) || '',
        text,
        value: el.value || '',
        disabled: !!el.disabled,
        hidden,
        isOurs: /^mf-/.test(el.id || '') || /(^|\s)mf-/.test(cls)
          || !!(el.closest && el.closest(
            '#mf-pack-panel, #mf-pack-cards, #mf-settings, #mf-login, #mf-escape')),
      });
    });
    return cands;
  }

  /* The page's real open-pack button (.button.lootboxbutton first —
     see mfPickOpenPack), or null. Re-gathered fresh at press time so a
     re-rendered page can't leave us clicking a stale node. */
  function findOpenPackControl() {
    const picked = mfPickOpenPack(gatherOpenCandidates());
    return picked ? { kind: picked.kind, el: picked.cand.el } : null;
  }

  /* Make sure the real button is actually visible and not covered:
     un-hide it and any ancestor our chrome-hiding CSS (mf-packmode
     banner/header/nav) or original-hiding may have hidden, outline
     it, and scroll it to screen center — clear of the fixed giant
     button at the bottom and the panel at the top. */
  function revealRealOpenButton(el) {
    if (!el) return;
    let node = el;
    while (node && node !== document.body) {
      if (node.classList) node.classList.remove('mf-original-hidden');
      try {
        const cs = getComputedStyle(node);
        if (cs.display === 'none') node.style.setProperty('display', 'block', 'important');
        if (cs.visibility === 'hidden') node.style.setProperty('visibility', 'visible', 'important');
      } catch (e) { /* keep going up */ }
      node = node.parentElement;
    }
    el.classList.add('mf-real-open');
    try { el.scrollIntoView({ block: 'center', inline: 'center' }); }
    catch (e) { try { el.scrollIntoView(); } catch (e2) { /* optional */ } }
  }

  /* THE open: literally click the page's own open-pack button and let
     the page do whatever it does. No fetch, no constructed URL, no
     form copying. Markers are carried onto its link/form first so the
     landing page stays in the flow; a pending flag does the same if
     params get dropped. If the reveal happens in place (no
     navigation), watch for the pack cards and start processing; if
     it navigates, this page is gone and the landing page's
     initPackProcessing takes over. One click per press, never
     auto-retried. */
  async function clickRealOpenButton(nation) {
    if (openingBusy || mfBusy) return;
    const ctrl = findOpenPackControl();
    if (!ctrl) {
      /* Real button vanished / was never here: deck is where it lives. */
      if (!isDeck && nation) { location.href = deckUrl(nation); return; }
      showNoOpenButton(nation);
      restoreOpenButton(nation); /* in-page dead end: unlock the bar */
      return;
    }
    openingBusy = true; /* spent flag: no double-open, no tap lock */
    mfTap('openPack', nation);
    try { sessionStorage.setItem('mf_open_pending',
      JSON.stringify({ nation, item: itemId, ts: Date.now() })); } catch (e) {}
    const before = document.querySelectorAll('.deckcard-container').length;
    try { carryParams(ctrl.el); } catch (e) { /* click anyway */ }
    revealRealOpenButton(ctrl.el);
    try {
      if (ctrl.kind === 'form') {
        const submit = ctrl.el.querySelector(
          'input[type="submit"], button[type="submit"], button:not([type])');
        if (submit && !submit.disabled) submit.click();
        else if (ctrl.el.requestSubmit) {
          try { ctrl.el.requestSubmit(); }
          catch (e2) { ctrl.el.submit(); }
        } else ctrl.el.submit();
      } else {
        ctrl.el.click();
      }
    } catch (e) {
      openingBusy = false;
      showNoOpenButton(nation, 'clicking the page open-pack button threw: ' + e.message);
      restoreOpenButton(nation);
      return;
    }
    /* Request dispatched (page button clicked / form submitted):
       NOW lock, until the reveal renders in-page or navigation
       commits (the landing page arrives unlocked). */
    if (inlineEffective) {
      hidePack();
      showPrimary(mfOneButtonLabel('opening'), 'mf-packgold', () => {},
        { locked: true });
    } else {
      mfLockBar('Opening…');
    }
    /* The real control is spent: no second direct tap on it while
       the reveal/navigation is in flight. */
    try {
      ctrl.el.style.pointerEvents = 'none';
      ctrl.el.setAttribute('aria-disabled', 'true');
    } catch (e) { /* optional */ }
    /* In-place reveal watch. Navigation kills this loop, which is fine:
       the landing page picks up via markers + mf_open_pending. */
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline) {
      await mfSleep(ultraLight ? 60 : 250);
      const found = findPackCards();
      const nowCount = document.querySelectorAll('.deckcard-container').length;
      if (found.length && (nowCount > before || /open_loot_box/.test(location.href)
        || found.some(el => el.closest('[class*="loot"], [class*="pack"], [class*="newcard"]')))) {
        openingBusy = false;
        if (mfShouldProcessPack(inlinePacks, sellMode)) mfSafePackInit(found);
        else showOpenedMoveOn(); /* inline OFF: opened, move right on */
        return;
      }
    }
    /* Clicked, but no reveal and no navigation: say so, show what
       controls are on the page, and re-arm the button — the next
       press is the user's, nothing auto-retries. */
    openingBusy = false;
    showNoOpenButton(nation,
      'clicked the page open-pack button; no pack cards appeared and the page did not navigate');
    restoreOpenButton(nation);
  }

  /* Put the giant button back to Open pack after a click that
     didn't take (inline) or re-enable the left button (non-inline). */
  function restoreOpenButton(nation) {
    if (inlineEffective) {
      hidePack();
      showPrimary(mfOneButtonLabel('open-pack'), 'mf-packgold',
        () => clickRealOpenButton(nation));
      showBackEscape();
    } else if (packBtn) {
      packBtn.disabled = false;
      packBtn.textContent = 'Open pack';
    }
  }

  /* Inline OFF after opening: no flip deck, no Keep/Sell — cards stay
     in the deck, right button is immediately Back to queue. */
  function showOpenedMoveOn() {
    try { sessionStorage.removeItem('mf_open_pending'); } catch (e) {}
    hidePack(); hideEscape();
    const panel = ensurePackPanel();
    panel.querySelector('.mf-pack-title').textContent = 'Pack opened';
    panel.querySelector('.mf-pack-status').textContent =
      'Inline packs are off, so no processing — cards are in the deck. ' +
      'Hit the bottom bar to move right on.';
    showNextOrBack();
  }

  /* No real open-pack button on this page: plain message + the list of
     controls that WERE found (copyable), nothing guessed or fetched. */
  function showNoOpenButton(nation, note) {
    const panel = ensurePackPanel();
    panel.querySelector('.mf-pack-title').textContent =
      'No open-pack button on this page';
    panel.querySelector('.mf-pack-status').textContent =
      (note ? note + '. ' : '') +
      'The big button only ever clicks the page\'s own open-pack button, ' +
      'and none was found here. Screenshot or copy the list below — ' +
      'it shows every control on the page.';
    const diag = mfControlsDiagnostics(gatherOpenCandidates(),
      (isDeck ? 'deck' : isEnact ? 'issue result' : location.pathname)
      + (nation ? ' / ' + nation : ''));
    const diagEl = panel.querySelector('.mf-pack-diag');
    diagEl.innerHTML = '<pre class="mf-diag"></pre>' +
      '<div class="mf-diag-actions">' +
      '<button type="button" class="mf-secondary" id="mf-copy-diag">Copy diagnostics</button>' +
      (isDeck ? '' : '<button type="button" class="mf-secondary" id="mf-deck-route">Go to deck</button>') +
      '</div>';
    diagEl.querySelector('.mf-diag').textContent = diag.text;
    const deckBtn = diagEl.querySelector('#mf-deck-route');
    if (deckBtn) deckBtn.addEventListener('click', () => {
      location.href = deckUrl(nation);
    });
    diagEl.querySelector('#mf-copy-diag').addEventListener('click', async (ev) => {
      try {
        await navigator.clipboard.writeText(diag.text);
        ev.target.textContent = 'Copied ✓';
      } catch (e) {
        const ta = document.createElement('textarea');
        ta.value = diag.text;
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); ev.target.textContent = 'Copied ✓'; }
        catch (e2) { ev.target.textContent = 'Copy failed — screenshot it'; }
        ta.remove();
      }
    });
  }

  function markerParams() {
    return {
      mobilefarm: '1',
      mfitem: itemId || '',
      mfreturn: returnUrl || '',
      mfInline: inlinePacks ? '1' : '0',
      mfSwipe: swipeDeck ? '1' : '0',
      mfSellMode: sellMode ? '1' : '0',
      mfSellCfg: mfEncodeSellCfg(sellCfg), mfSellTs: String(sellModeTs),
      mfAutoFlip: autoFlip ? '1' : '0', mfAutoFlipTs: String(autoFlipTs),
      mfUltraLight: ultraLight ? '1' : '0', mfUltraLightTs: String(ultraLightTs),
      mfSweep: sweep ? '1' : '0', mfSweepTs: String(sweepTs),
      mfTapAny: tapAnywhere ? '1' : '0', mfTapAnyTs: String(tapAnywhereTs),
      mfShake: shake ? '1' : '0', mfShakeTs: String(shakeTs),
      mfShakeSens: shakeSens, mfShakeSensTs: String(shakeSensTs),
      mfShakeLock: String(shakeLockout), mfShakeLockTs: String(shakeLockoutTs),
      mfAnyInput: anyInput ? '1' : '0', mfAnyInputTs: String(anyInputTs),
      ...(ultraLight ? { template: 'none' } : {}),
      mfSkipQueue: skipQueue ? '1' : '0', mfSkipTs: String(skipTs),
      mfTapSession: tapState.session.id || '',
      mfTapSessionTs: String(tapState.session.startedAt || 0),
      ...(tapState.resetTs ? { mfTapReset: String(tapState.resetTs) } : {}),
      ...(mfEncodeChain(mfChainItems) ? { mfChain: mfEncodeChain(mfChainItems) } : {}),
      ...(mfEncodeDoneChain(mfDoneChainPrior)
        ? { mfDoneChain: mfEncodeDoneChain(mfDoneChainPrior) } : {}),
      ...(mfResultsPrior ? { mfResults: mfEncodeResults(mfResultsPrior) } : {}),
      mfmain: mainNation || '',
      mfProg: mfEncodeProgress(mfProgressForHop(0)),
      mfkind: mfkind || 'pack',
      script: mfScriptId(loadCreds().main),
      userclick: String(Date.now()),
    };
  }

  /* Non-inline: the user's tap/swipe on the giant left button literally
     clicks the page's real open-pack button — same as inline, just on
     the left. */
  function triggerOpenPack(openPack) {
    clickRealOpenButton(targetNation);
  }

  function backButton(ret, item) {
    const doneChain = mfDoneChainPrior.concat(item ? [item] : []);
    const href = mfBuildReturnUrl(ret, item, null, doneChain, tapState,
      mfRecentError(mfLoadErrors(), Date.now()),
      mfNormalizeProgress(Object.assign({}, mfProgress,
        { handled: Math.min(mfProgress.total || mfProgress.handled + 1,
            mfProgress.handled + 1) })));
    let spent = false; /* double-tap guard without a lockout */
    return {
      label: '⬅ Back to queue', cls: 'mf-back', href,
      fn: () => {
        if (mfBarLocked || spent) return;
        spent = true;
        setTimeout(() => { spent = false; }, 3000); /* nav never took: re-arm */
        mfTap('backToQueue');
        let u = href;
        try {
          const results = (mfPackCards.length || mfSessionResults)
            ? mfCurrentResults() : null;
          u = mfBuildReturnUrl(ret, item, results, doneChain, tapState,
            mfRecentError(mfLoadErrors(), Date.now()),
            mfProgressForHop(mfProgressCounted ? 0 : 1)) || href;
        } catch (e) { /* results are a bonus; never block going back */ }
        try { sessionStorage.removeItem('mf_active_at'); } catch (e) {}
        try {
          localStorage.removeItem('mf_active_at');
          localStorage.removeItem('mf_chain');
          localStorage.removeItem('mf_done_chain');
          localStorage.removeItem('mf_results_prior');
          localStorage.removeItem('mf_progress');
        } catch (e) {}
        if (u) location.href = u;
        else history.back();
      },
    };
  }
  /* Skip-queue: finishing a stop, the bar goes straight to the next
     chain stop (navigation only — its login/answer/open/sell/gift
     are still own taps there), carrying accumulated done ids +
     results. Chain exhausted or toggle off: Back to queue, and the
     sheet refills the chain on the next Next. */
  function nextStopButton() {
    try {
      const q = mfHomeQueue();
      if (q) mfChainItems = mfRefreshChain(q.items, itemId,
        mfDoneChainPrior, mfChainItems);
    } catch (e) {}
    if (!skipQueue || !mfChainItems.length) return null;
    const nxt = mfChainItems[0];
    let spent = false; /* double-tap guard without a lockout */
    return {
      label: mfNextStopLabel(nxt), cls: 'mf-go',
      fn: () => {
        if (mfBarLocked || spent) return;
        spent = true;
        setTimeout(() => { spent = false; }, 3000); /* nav never took: re-arm */
        mfTap('nextPuppet');
        let results = null;
        try {
          results = (mfPackCards.length || mfSessionResults)
            ? mfCurrentResults() : mfResultsPrior;
        } catch (e) { results = mfResultsPrior; }
        const doneChain = mfDoneChainPrior.concat(itemId ? [itemId] : []);
        const remaining = mfChainItems.slice(1);
        try {
          localStorage.setItem('mf_chain', mfEncodeChain(remaining));
          localStorage.setItem('mf_done_chain', mfEncodeDoneChain(doneChain));
          localStorage.setItem('mf_results_prior',
            results ? mfEncodeResults(results) : '');
          localStorage.setItem('mf_active_at', String(Date.now()));
        } catch (e) { /* link params carry it anyway */ }
        location.href = mfBuildChainItemUrl(nxt, {
          main: mainNation || loadCreds().main || '',
          returnUrl, inlinePacks, swipeDeck,
          sellMode, sellCfg, sellTs: sellModeTs,
          autoFlip, autoFlipTs, ultraLight, ultraLightTs, sweep, sweepTs, tapAnywhere, tapAnywhereTs, shake, shakeTs,
          shakeSens, shakeSensTs, shakeLockout, shakeLockoutTs,
          anyInput, anyInputTs, skipQueue, skipTs, chain: remaining, doneChain, results,
          tapSession: tapState.session.id,
          tapSessionTs: tapState.session.startedAt,
          tapResetTs: tapState.resetTs,
          progress: mfProgressForHop(mfProgressCounted ? 0 : 1),
        });
      },
    };
  }
  /* Primary bar at a finished stop: Next puppet when chained, else
     Back to queue. Small top-left escape is always Back to queue. */
  function showNextOrBack() {
    mfFinishedStop = true;
    if (!mfProgressCounted) {
      mfProgressCounted = true;
      mfProgressForHop(1); /* stop finished: strip shows it handled */
    }
    const nxt = nextStopButton();
    if (nxt) {
      hidePack();
      showPrimary(nxt.label, nxt.cls, nxt.fn);
      showBackEscape();
    } else {
      showPrimary('⬅ Back to queue', 'mf-back',
        backButton(returnUrl, itemId).fn);
    }
  }

  /* ==== SHARED BUTTON GEOMETRY — mirrored exactly in index.html ====
     Primary (proceed): FULL-WIDTH bar across the bottom ,
     height 120px, left/right 12px+safe-area, bottom 12px+safe-area.
     Body bottom padding reserves bar height + safe area so the bar
     NEVER covers Keep/Sell (they sit above it, fully tappable).
     Pack button (NON-inline only): IDENTICAL size/style to the bar
     (full-width, 120px, same font/padding), stacked ABOVE it so
     nothing overlaps; extra body padding while it shows. Answer,
     Open pack, Sell, Gift, Back — the button never changes size
     between states.
     Inline mode is ONE button: the bar itself becomes Open pack.
     Tap OR swipe up on either button fires it (see attachSwipe). */
  /* Bar gesture: with sweep-to-trigger on, ANY swipe/scroll motion
     on the bar itself (>=48px, any direction/speed) fires it on the
     move — no lift needed — and sweeping back fires the next state
     (mfSweepStep alternating + cooldown). With sweep off, the old
     deliberate swipe-up on release still works. The following click
     is suppressed so a gesture never fires twice. */
  const MF_SWIPE_MIN_PX = 48;
  function mfCurrentActionClass() {
    if (mfCurrentBar === 'login') return 'navigation';
    if (mfCurrentBar === 'pack') return mfActionClass(packLabel, 'pack');
    return mfActionClass(primaryLabel, 'primary');
  }
  function isSwipeUp(dx, dy, ms) {
    return dy <= -MF_SWIPE_MIN_PX && Math.abs(dy) >= Math.abs(dx) * 0.8 && ms <= 1200;
  }
  /* handleClick=false for the login submit button: a plain tap keeps its
     native form-submit behavior; a swipe fires `fire` and suppresses the
     click so the form submits exactly once. */
  function attachSwipe(btn, fire, handleClick = true) {
    /* Tap the big button only — no swipe/sweep on the bar.
       handleClick=false (login submit): plain tap keeps native
       form-submit behavior and is never blocked by the motion
       overlay/grace (v3.48.0 dead-login fix); a blocked tap always
       leaves a visible reason via mfBarTapFeedback. */
    btn.addEventListener('click', (e) => {
      const d = mfBarClickDecision({
        isLogin: !handleClick, overlay: mfMotionOverlayVisible,
        grace: Date.now() < mfMotionGraceUntil,
        locked: mfBarLocked, disabled: !!btn.disabled });
      if (!d.allow) {
        e.preventDefault(); e.stopPropagation();
        mfLastTrigger = 'tap blocked: ' + d.reason;
        if (typeof mfBarTapFeedback === 'function')
          mfBarTapFeedback(d.reason);
        return;
      }
      if (handleClick) mfGuard('bar action "' + (btn.textContent || '').trim().slice(0, 40) + '"', fire);
    });
  }
  /* Sweep-to-trigger: ANY swipe/scroll motion anywhere on the page
     fires the current big bar, exactly like tapping it — login,
     answer, open pack, sell fetch, sell confirm, gift, next/back,
     proceed. Back-and-forth without lifting repeats it (alternating
     direction, 350ms cooldown — mfSweepStep). Starts count on page
     containers, text, form backgrounds and card backgrounds (the
     v3.27 exclusion of whole forms + the card is why Answer / Open
     pack / Sell never fired: those surfaces cover the screen).
     Excluded starts only: captcha, settings/diagnostics, inputs,
     and the actual link/button itself (issue options included).
     Scroll drags count: movement is tracked on pointer AND touch
     events (whichever the browser delivers; iOS may pointercancel
     when it takes over scrolling, touchmove keeps coming), plus
     window scroll while the finger is down. Locked bar (request in
     flight / captcha unsolved), transient labels and spent flags
     are respected exactly as for taps: one gesture, one action.
     mfLastSweep records fired state / ignored reason for the i
     diagnostics. */
  function installEasyInputs() {
    if (installEasyInputs.done) return;
    installEasyInputs.done = true;
    let st = null, activeId = null, source = null;
    let startX = 0, startY = 0, startScrollY = 0, startReason = '';
    let tapStart = null;
    const startInfo = (t) => {
      const el = t && t.nodeType === 1 ? t
        : (t && t.parentElement) || null;
      if (!el || !el.closest) return { tag: '' };
      return {
        tag: el.tagName || '', id: el.id || '',
        inSettings: !!el.closest('#mf-settings'),
        inMotionOverlay: !!el.closest('#mf-motion-overlay'),
        inDiag: !!el.closest('#mf-diag-panel'),
        inCaptcha: !!el.closest(
          '.h-captcha,.g-recaptcha,[data-sitekey],iframe[src*="captcha"]'),
        isIssueOption: !!el.closest(
          'button.button.big.icon.approve,.mf-option'),
        inButton: !!el.closest('button'),
        inLink: !!el.closest('a[href]'),
        inForm: !!el.closest('form'),
        inCard: !!el.closest('.deckcard-container'),
        inCardRow: !!el.closest('.mf-card-wrap'),
      };
    };
    const fireTrigger = (via) => {
      const gate = mfRulesTriggerGate(via, mfCurrentActionClass());
      if (!gate.allowed) {
        mfLastTrigger = 'ignored: ' + gate.reason + ' (via ' + via + ')';
        mfLastSweep = mfLastTrigger; return;
      }
      if (!mfTriggerCooldownOk(mfLastTriggerAt, Date.now())) {
        mfLastTrigger = 'ignored: cooldown (via ' + via + ')';
        mfLastSweep = mfLastTrigger; return;
      }
      const decision = mfSweepAction({
        current: mfCurrentBar, locked: mfBarLocked,
        captchaLocked: !!(mfCaptchaInfo && !mfCaptchaInfo.solved),
        settingsOpen: !!document.getElementById('mf-settings'),
        motionOverlay: mfMotionOverlayVisible
          || Date.now() < mfMotionGraceUntil,
        login: { present: !!(mfLoginSubmit
            && document.contains(mfLoginSubmit)),
          disabled: !!(mfLoginSubmit && mfLoginSubmit.disabled),
          label: mfLoginSubmit
            ? mfLoginSubmit.textContent.trim().slice(0, 40) : '' },
        pack: { visible: !!(packBtn && packBtn.style.display !== 'none'),
          hasFn: !!packFn, disabled: !!(packBtn && packBtn.disabled),
          label: packLabel },
        primary: { present: !!primaryBtn, hasFn: !!primaryFn,
          actionable: primaryActionable,
          disabled: !!(primaryBtn && primaryBtn.disabled),
          label: primaryLabel },
      });
      if (!decision.action) {
        mfLastTrigger = 'ignored: ' + decision.reason
          + ' (start ' + startReason + ', via ' + via + ')';
        mfLastSweep = mfLastTrigger;
        return;
      }
      mfLastTriggerAt = Date.now();
      let btn = null;
      if (decision.action === 'login') {
        btn = mfLoginSubmit;
        const form = mfLoginSubmit.closest('form');
        if (form && form.requestSubmit) form.requestSubmit(mfLoginSubmit);
        else mfLoginSubmit.click();
      } else if (decision.action === 'pack') {
        btn = packBtn; mfGuard('pack action "' + packLabel + '"', packFn);
      } else {
        btn = primaryBtn; mfGuard('bar action "' + primaryLabel + '"', primaryFn);
      }
      mfLastTrigger = 'fired ' + decision.action + ' "'
        + String(decision.label || '').slice(0, 40)
        + '" (start ' + startReason + ', via ' + via + ')';
      mfLastSweep = mfLastTrigger;
      if (btn) {
        btn.classList.add('mf-sweep-flash');
        setTimeout(() => btn.classList.remove('mf-sweep-flash'), 260);
        if (!ultraLight && navigator.vibrate) navigator.vibrate(10);
      }
    };
    /* Shake: DeviceMotion (v3.34.0). iOS Safari grants motion per
       session/origin from a user gesture only — no permanent grant
       for websites, and a home-screen app is not an option because
       userscripts don't run there. With shake ON, the first tap
       after returning to Safari auto re-arms (piggyback; tap still
       fires the bar). Shake OFF never requests permission. Enable
       shake in ⚙ remains fallback/retry. */
    let shakeSt = null, motionArmed = false,
      motionPromptInFlight = false, motionPrompted = false,
      motionDenied = false;
    const motionDismissed = () => {
      try { return sessionStorage.getItem('mf_motion_dismissed') === '1'; }
      catch (e) { return false; }
    };
    let motionOverlayEl = null;
    const motionOverlaySync = () => {
      const d = mfMotionOverlayDecision({ shakeOn: shake,
        supported: typeof DeviceMotionEvent !== 'undefined',
        needsPermission: motionNeedsPermission(), armed: motionArmed,
        dismissed: motionDismissed(),
        inCaptcha: !!(mfCaptchaInfo && !mfCaptchaInfo.solved)
          || !!document.querySelector('.h-captcha,.g-recaptcha'),
        inSettings: !!document.getElementById('mf-settings'),
        inLogin: mfCurrentBar === 'login'
          || !!document.getElementById('mf-login'),
        promptInFlight: motionPromptInFlight, denied: motionDenied });
      mfMotionOverlayVisible = d.show;
      if (!d.show) {
        if (motionOverlayEl) motionOverlayEl.style.display = 'none';
        return d;
      }
      if (!motionOverlayEl) {
        motionOverlayEl = document.createElement('div');
        motionOverlayEl.id = 'mf-motion-overlay';
        motionOverlayEl.setAttribute('role', 'dialog');
        motionOverlayEl.setAttribute('aria-modal', 'true');
        motionOverlayEl.style.cssText = 'position:fixed;inset:0;'
          + 'z-index:99997;background:rgba(8,12,22,.88);display:flex;'
          + 'align-items:center;justify-content:center;padding:24px;'
          + 'font-family:-apple-system,system-ui,sans-serif;'
          + 'box-sizing:border-box';
        motionOverlayEl.innerHTML =
          '<div style="background:#16233c;border:2px solid #c9a227;'
          + 'border-radius:16px;padding:28px 22px;max-width:420px;'
          + 'width:100%;text-align:center;color:#f2e9d0;'
          + 'box-sizing:border-box">'
          + '<div id="mf-motion-title" style="font-family:Georgia,serif;'
          + 'font-size:26px;font-weight:700;margin-bottom:10px"></div>'
          + '<p id="mf-motion-text" style="font-size:16px;line-height:1.45;'
          + 'color:#e8d9ae;margin:0"></p>'
          + '<button type="button" id="mf-motion-enable" '
          + 'style="width:100%;min-height:84px;font-size:24px;'
          + 'font-weight:700;background:#24365e;color:#f2e9d0;'
          + 'border:2px solid #c9a227;border-radius:14px;'
          + 'margin:14px 0 10px">Tap to enable motion</button>'
          + '<button type="button" id="mf-motion-dismiss" '
          + 'style="width:100%;min-height:56px;font-size:17px;'
          + 'font-weight:600;background:#1d2c4a;color:#f2e9d0;'
          + 'border:1px solid #33456b;border-radius:10px">Not now</button>'
          + '</div>';
        document.documentElement.appendChild(motionOverlayEl);
        motionOverlayEl.querySelector('#mf-motion-enable')
          .addEventListener('click', (e) => {
            e.preventDefault(); e.stopPropagation();
            window.mfEnableShake(true).catch(() => {});
          });
        motionOverlayEl.querySelector('#mf-motion-dismiss')
          .addEventListener('click', (e) => {
            e.preventDefault(); e.stopPropagation();
            try { sessionStorage.setItem('mf_motion_dismissed', '1'); }
            catch (err) {}
            mfMotionGraceUntil = Date.now() + 500;
            mfShakeStatus = 'motion: dismissed this session';
            mfLastTrigger = 'motion overlay dismissed';
            motionOverlaySync();
          });
      }
      motionOverlayEl.style.display = 'flex';
      motionOverlayEl.querySelector('#mf-motion-title').textContent =
        d.mode === 'denied' ? 'Motion was denied'
        : d.mode === 'asking' ? 'Asking iOS…' : 'Tap to enable motion';
      motionOverlayEl.querySelector('#mf-motion-text').textContent =
        d.mode === 'denied'
        ? 'iOS said no last time. Tap to ask again, or Not now to farm without shake this session.'
        : 'Shake is on, but iOS needs your tap to allow motion each Safari session. This tap only asks permission — it will not fire the big bar.';
      const btn = motionOverlayEl.querySelector('#mf-motion-enable');
      btn.disabled = d.mode === 'asking';
      btn.textContent = d.mode === 'denied' ? 'Tap to retry motion'
        : d.mode === 'asking' ? 'Asking…' : 'Tap to enable motion';
      if (!motionArmed && shake)
        mfShakeStatus = 'motion: tap overlay to enable';
      return d;
    };
    window.mfMotionOverlaySync = motionOverlaySync;
    const motionNeedsPermission = () =>
      typeof DeviceMotionEvent !== 'undefined'
      && typeof DeviceMotionEvent.requestPermission === 'function';
    const onMotion = (e) => {
      if (!motionArmed) { motionArmed = true; motionDenied = false;
        mfShakeStatus = 'listening'; motionOverlaySync(); }
      if (!shake) return;
      const a = e.accelerationIncludingGravity || e.acceleration;
      if (!a) return;
      const r = mfShakeStep(shakeSt, a, Date.now(),
        { sensitivity: shakeSens, lockoutMs: shakeLockout });
      shakeSt = r.state;
      if (r.fire) fireTrigger('shake');
    };
    const listenMotion = () => {
      if (!window.mfShakeListening) {
        window.addEventListener('devicemotion', onMotion);
        window.mfShakeListening = true;
      }
    };
    window.mfEnableShake = async (manual) => {
      const d = mfMotionArmDecision({ shakeOn: shake,
        supported: typeof DeviceMotionEvent !== 'undefined',
        needsPermission: motionNeedsPermission(), armed: motionArmed,
        promptInFlight: motionPromptInFlight,
        prompted: manual ? false : motionPrompted });
      mfShakeStatus = d.status;
      if (d.action === 'listen') {
        listenMotion(); motionArmed = true;
        try { localStorage.setItem('mf_shake_armed', '1'); } catch (e) {}
        mfShakeStatus = 'listening'; motionOverlaySync();
        return mfShakeStatus;
      }
      if (d.action !== 'request') return mfShakeStatus;
      motionPromptInFlight = true; motionPrompted = true;
      motionOverlaySync();
      try {
        const res = await DeviceMotionEvent.requestPermission();
        if (res !== 'granted') {
          motionDenied = true;
          mfShakeStatus = 'permission ' + res;
          motionOverlaySync(); return mfShakeStatus;
        }
        try { localStorage.setItem('mf_shake_armed', '1'); } catch (e) {}
        listenMotion(); motionArmed = true; motionDenied = false;
        mfShakeStatus = 'listening';
        mfMotionGraceUntil = Date.now() + 500;
      } catch (e) { motionDenied = true;
        mfShakeStatus = 'error: ' + (e && e.message || e); }
      finally { motionPromptInFlight = false; }
      motionOverlaySync();
      return mfShakeStatus;
    };
    ['pointerdown', 'touchstart', 'click', 'keydown'].forEach(ev =>
      document.addEventListener(ev, (e) => {
        if (e.target && e.target.closest && e.target.closest(
            '#mf-motion-overlay,#mf-settings,.mf-gear')) return;
        if (shake && !motionArmed && !motionDismissed())
          window.mfEnableShake(false).catch(() => {});
      }, { capture: true, passive: true }));
    setInterval(motionOverlaySync, 700);
    if (shake) {
      listenMotion();
      mfShakeStatus = motionNeedsPermission()
        ? 'motion: tap overlay to enable' : 'listening';
      if (!motionNeedsPermission()) motionArmed = true;
    } else mfShakeStatus = 'off';
    motionOverlaySync();
  }
  function mfClearLockWatchdog() {
    if (mfLockTimer) { clearTimeout(mfLockTimer); mfLockTimer = null; }
    mfLockSince = 0; mfLockWatchdogExempt = false;
  }
  function mfArmLockWatchdog(exempt) {
    mfLockWatchdogExempt = !!exempt;
    if (exempt) {
      if (mfLockTimer) { clearTimeout(mfLockTimer); mfLockTimer = null; }
      return;
    }
    if (!mfLockSince) mfLockSince = Date.now();
    if (mfLockTimer) return; /* keep the original deadline */
    mfLockTimer = setTimeout(mfLockWatchdogFire, MF_LOCK_WATCHDOG_MS);
  }
  /* Watchdog: a dispatched request locked 15s with no response
     returning means it is lost — release the lock and restore a
     genuinely actionable bar instead of sticking on Working…. A
     late response still renders its own state after. */
  function mfLockWatchdogFire() {
    mfLockTimer = null;
    if (!mfBarLocked || !mfLockWatchdogDue(mfLockSince, Date.now(),
        mfLockWatchdogExempt)) return;
    mfWatchdogFires++;
    mfBusy = false; openingBusy = false; mfRequestDepth = 0;
    mfRequestLockActive = false;
    if (mfLoginSubmit && document.contains(mfLoginSubmit)) {
      /* Login submit never returned: re-arm it for a manual retry. */
      const form = mfLoginSubmit.closest('form');
      if (form) delete form.dataset.mfLoginSpent;
      mfLoginSubmit.disabled = false;
      mfLoginSubmit.classList.remove('mf-locked');
      mfLoginSubmit.textContent =
        mfLoginSubmit.dataset.mfPrevLabel || 'Log in';
      mfBarLocked = false; mfClearLockWatchdog();
      return;
    }
    try {
      if (mfSellModeActive && mfSellState) {
        if (mfSellState.phase === 'fetching'
            || mfSellState.phase === 'submitting') {
          mfSellState.phase = 'idle'; mfSellState.pending = null;
        }
        mfSellModeRender(); /* next card, or Next/Back when done */
        if (!mfBarLocked) return;
      } else if (mfPackCards.length
          && mfPackCards.every(c => c.state !== 'open')) {
        showNextOrBack(); /* pack complete: move on */
        return;
      }
    } catch (e) { /* fall through to restoring the last action */ }
    if (mfLastActionable) {
      showPrimary(mfLastActionable.label, mfLastActionable.cls,
        mfLastActionable.fn, mfLastActionable.opts);
    } else {
      showNextOrBack();
    }
  }
  function mfDisablePageRestricted(exceptEl) {
    /* Never disable exceptEl: when it is the form's submitter (the
       chosen dilemma option), disabling it before the browser
       builds the entry list drops its name=value — "invalid
       choice" (v3.49.0). It is spent-flag + pointer-events locked
       instead, which does not touch form data. */
    try {
      document.querySelectorAll(
        'form button, form input[type="submit"],'
        + ' form input[type="button"], .deckcard-junk-button,'
        + ' .lootboxbutton, .mf-card-btn,'
        + ' button.button.big.icon.approve').forEach(el => {
        const isOwn = !!(el.closest && el.closest('#mf-settings, #mf-diag-panel,'
            + ' #mf-motion-overlay, .mf-gear'))
          || ['mf-primary', 'mf-pack', 'mf-escape', 'mf-diag',
             'mf-manual'].includes(el.id);
        if (!mfRestrictedDisableDecision({
          disabled: !!el.disabled, isExcept: el === exceptEl, isOwn,
        })) return;
        el.disabled = true;
        if (!mfDisabledPageControls.includes(el))
          mfDisabledPageControls.push(el);
      });
    } catch (e) { /* bar lock still applies */ }
  }
  function mfRestorePageRestricted() {
    mfDisabledPageControls.forEach(el => {
      try { el.disabled = false; } catch (e) {}
    });
    mfDisabledPageControls = [];
  }
  function mfLockBar(label, opts) {
    mfDisablePageRestricted(opts && opts.except);
    if (!mfBarLocked && primaryActionable && primaryLabel && primaryFn) {
      mfLastActionable = { label: primaryLabel, cls: primaryCls,
        fn: primaryFn, opts: null };
    }
    mfBarLocked = true;
    mfArmLockWatchdog(!!(opts && opts.noWatchdog));
    [primaryBtn, packBtn].forEach(btn => {
      if (!btn || btn.style.display === 'none') return;
      if (!btn.dataset.mfPrevLabel) {
        btn.dataset.mfPrevLabel = btn === primaryBtn ? primaryLabel : packLabel;
      }
      btn.disabled = true;
      btn.classList.add('mf-locked');
      btn.textContent = label || 'Working…';
      if (packProcessingActive) return; /* no tap line in pack view */
      const tag = document.createElement('span');
      tag.className = 'mf-inlinesell-tag mf-tap-tag';
      tag.textContent = mfTapTagText();
      btn.appendChild(tag);
    });
  }
  function mfUnlockBar() {
    mfRestorePageRestricted();
    mfBarLocked = false;
    mfClearLockWatchdog();
    [primaryBtn, packBtn].forEach(btn => {
      if (!btn) return;
      btn.disabled = false;
      btn.classList.remove('mf-locked');
      const prev = btn.dataset.mfPrevLabel;
      if (prev) {
        btn.textContent = prev;
        if (packProcessingActive) { delete btn.dataset.mfPrevLabel; return; }
        const tag = document.createElement('span');
        tag.className = 'mf-inlinesell-tag mf-tap-tag';
        tag.textContent = mfTapTagText();
        btn.appendChild(tag);
        delete btn.dataset.mfPrevLabel;
      }
    });
  }
  /* Request lock: call mfBeginRequestLock immediately before a
     fetch is sent (immediately on the tap, no fixed delay) and
     mfEndRequestLock as soon as its response body has returned or
     it errors. Depth-counted so sequential/nested requests unlock
     only when the last one returns; prepare and execute are sequential API steps of one tap. */
  function mfBeginRequestLock() {
    mfRequestDepth++;
    if (!mfRequestLockActive) {
      mfRequestLockActive = true;
      mfLockBar();
    }
  }
  function mfEndRequestLock() {
    mfRequestDepth = Math.max(0, mfRequestDepth - 1);
    if (mfRequestDepth === 0 && mfRequestLockActive) {
      mfRequestLockActive = false;
      mfUnlockBar();
    }
  }
  function showPrimary(label, cls, fn, opts) {
    /* Claim the bar for sweeps — unless a visible pack button is the
       action and this render is just the Back bar beside it. */
    if (!(packBtn && packFn && packBtn.style.display !== 'none'
        && /Back to queue/.test(label))) mfCurrentBar = 'primary';
    const locked = !!(opts && opts.locked);
    primaryActionable = !locked && !(opts && opts.transient);
    primaryLabel = label; primaryCls = cls || ''; primaryFn = fn;
    if (!primaryBtn) {
      primaryBtn = document.createElement('button');
      primaryBtn.type = 'button';
      primaryBtn.id = 'mf-primary';
      attachSwipe(primaryBtn, () => { if (primaryFn) primaryFn(); });
      /* Append to <html>, not <body>: a transformed/filtered body
         would break position:fixed; on <html> the bar always floats
         relative to the screen, same spot on every page/state. */
      document.documentElement.appendChild(primaryBtn);
    }
    primaryBtn.className = primaryCls + (locked ? ' mf-locked' : '');
    primaryBtn.textContent = label;
    if (!packProcessingActive) { /* tap line on the bar, never in pack view */
      const tag = document.createElement('span');
      tag.className = 'mf-inlinesell-tag mf-tap-tag';
      tag.textContent = mfTapTagText();
      primaryBtn.appendChild(tag);
    }
    /* A fresh actionable state unlocks; a locked state (dispatched
       request in flight, captcha) stays locked until its response
       returns / the next actionable render. Transient renders
       (fetching/submitting labels before dispatch) are not
       remembered as the watchdog's restore target. */
    mfBarLocked = locked;
    if (locked) mfArmLockWatchdog(!!(opts && opts.noWatchdog));
    else {
      mfRestorePageRestricted();
      mfClearLockWatchdog();
      if (primaryActionable) {
        mfLastActionable = { label, cls: primaryCls, fn, opts: null };
      }
    }
    delete primaryBtn.dataset.mfPrevLabel;
    primaryBtn.disabled = locked;
    /* Actionable primary also frees a visible pack button (it may
       have rendered while a request lock was still up). */
    if (!locked && packBtn && packBtn.style.display !== 'none') {
      packBtn.disabled = false;
      packBtn.classList.remove('mf-locked');
      delete packBtn.dataset.mfPrevLabel;
      if (packLabel) packBtn.textContent = packLabel;
    }
    primaryBtn.style.display = '';
    mfRenderProgress();
    document.body.style.paddingBottom = 'calc(204px + env(safe-area-inset-bottom))';
    return primaryBtn;
  }
  function showPack(label, fn) {
    mfCurrentBar = 'pack';
    packLabel = label; packFn = fn;
    if (!packBtn) {
      packBtn = document.createElement('button');
      packBtn.type = 'button';
      packBtn.id = 'mf-pack';
      attachSwipe(packBtn, () => { if (packFn) packFn(); });
      document.documentElement.appendChild(packBtn);
    }
    packBtn.textContent = label;
    packBtn.classList.remove('mf-locked');
    delete packBtn.dataset.mfPrevLabel;
    packBtn.disabled = mfBarLocked;
    packBtn.style.display = '';
    mfRenderProgress();
    document.body.classList.add('mf-packbtn-shown');
    document.body.style.paddingBottom = 'calc(336px + env(safe-area-inset-bottom))';
    return packBtn;
  }
  function hidePack() {
    if (mfCurrentBar === 'pack') mfCurrentBar = 'primary';
    packFn = null; packLabel = '';
    if (packBtn) packBtn.style.display = 'none';
    document.body.classList.remove('mf-packbtn-shown');
    document.body.style.paddingBottom = 'calc(204px + env(safe-area-inset-bottom))';
  }
  /* Small top-left secondary (escape / try-open) — never a thumb button. */
  function showEscape(label, fn, href) {
    let esc = document.getElementById('mf-escape');
    const wantTag = href ? 'A' : 'BUTTON';
    if (esc && esc.tagName !== wantTag) { esc.remove(); esc = null; }
    if (!esc) {
      esc = document.createElement(wantTag.toLowerCase());
      if (!href) esc.type = 'button';
      esc.id = 'mf-escape'; esc.className = 'mf-escape';
      document.body.appendChild(esc);
    }
    esc.textContent = label;
    esc.style.display = '';
    if (href) {
      /* Real anchor: even if every JS handler fails, the tap navigates. */
      esc.href = href;
      esc.onclick = (e) => { try { fn(); e.preventDefault(); }
        catch (err) { /* let the anchor do its job */ } };
    } else {
      esc.onclick = () => mfGuard('escape "' + label + '"', fn);
    }
    return esc;
  }
  function showBackEscape() {
    const b = backButton(returnUrl, itemId);
    return showEscape(b.label, b.fn, b.href);
  }
  /* Small diagnostics toggle: session state, copyable, for bug reports. */
  function showDiag() {
    if (document.getElementById('mf-diag')) return;
    const btn = document.createElement('button');
    btn.type = 'button'; btn.id = 'mf-diag'; btn.className = 'mf-diag';
    btn.textContent = 'i'; btn.title = 'Mobile Farm diagnostics';
    btn.addEventListener('click', () => {
      let panel = document.getElementById('mf-diag-panel');
      if (panel) { panel.remove(); return; }
      let ret = '(none)';
      try { const u = new URL(returnUrl); ret = u.host + u.pathname; } catch (e) {}
      let btnDiag = 'primary button: (none)';
      try {
        const pb = document.getElementById('mf-primary');
        const meta = document.querySelector('meta[name="viewport"]');
        const vv = window.visualViewport;
        btnDiag = 'primary button: ' + (pb
            ? pb.offsetWidth + 'x' + pb.offsetHeight
              + ' font ' + getComputedStyle(pb).fontSize
              + '/' + getComputedStyle(pb).lineHeight
            : '(none)')
          + '\nviewport: inner ' + window.innerWidth + 'x' + window.innerHeight
          + (vv ? ' visual ' + Math.round(vv.width) + 'x' + Math.round(vv.height)
              + ' scale ' + vv.scale : '')
          + ' dpr ' + window.devicePixelRatio
          + '\nviewport meta: ' + (meta ? meta.getAttribute('content') : '(missing)');
      } catch (e) { /* diagnostics only */ }
      const text = 'Mobile Farm v' + MF_VERSION + '\nbranch: ' + mfBranch
        + '\nbranch reason: ' + mfBranchReason
        + '\npage: ' + location.pathname
        + '\nitem: ' + (itemId || '(none)')
        + '\nreturn: ' + ret
        + '\nactive: ' + (mfShouldActivate(params.has('mobilefarm'),
            mfActiveAt, Date.now()) ? 'yes' : 'no')
        + '\ninline sell: ' + (sellMode ? 'ON' : 'off')
        + ' (source ' + sellSync.source + ', ts ' + sellModeTs + ')'
        + '\nauto-flip: ' + (autoFlip ? 'ON' : 'off')
        + ' (source ' + autoFlipSync.source + ', ts ' + autoFlipTs + ')'
        + '\nultra-light: ' + (ultraLight ? 'ON' : 'off')
        + ' (source ' + ultraSync.source + ', ts ' + ultraLightTs + ')'
        + '\nsweep-to-trigger: ' + (sweep ? 'ON' : 'off')
        + ' (source ' + sweepSync.source + ', ts ' + sweepTs + ')'
        + '\nlast sweep: ' + mfLastSweep
        + '\ninputs: tap big button or shake only' +
        + ' (' + mfShakeStatus
          + (mfMotionOverlayVisible ? ', overlay up' : '') + ')'
        + '\nany-input mode: ' + (anyInput ? 'ON' : 'off')
        + ' (source ' + anyInputSync.source + ', ts ' + anyInputTs + ')'
        + '\nlast trigger: ' + mfLastTrigger
        + ' (current bar: ' + mfCurrentBar + ')'
        + '\nskip queue: ' + (skipQueue ? 'ON' : 'off')
        + ' (source ' + skipSync.source + ', ts ' + skipTs + ')'
        + ' chain ' + mfChainItems.length + ' done-chain '
        + mfDoneChainPrior.length
        + '\n' + btnDiag
        + '\ncaptcha: ' + (mfCaptchaInfo
            ? 'detected (' + mfCaptchaInfo.reason + ')'
              + ' token present: ' + (mfCaptchaInfo.tokenPresent ? 'yes' : 'no')
              + ' proceed found: ' + (mfCaptchaInfo.proceedFound ? 'yes' : 'no')
              + ' solved: ' + (mfCaptchaInfo.solved
                  ? 'yes (' + mfCaptchaInfo.via + ')' : 'no')
            : 'no')
        + '\nlogin: ' + (mfLoginSubmit
            && document.contains(mfLoginSubmit)
            ? 'present, disabled ' + (mfLoginSubmit.disabled ? 'yes' : 'no')
              + ', spent ' + ((mfLoginSubmit.closest('form') || {}).dataset
                && mfLoginSubmit.closest('form').dataset.mfLoginSpent
                ? 'yes' : 'no')
            : 'not on this page')
          + ', overlay ' + (mfMotionOverlayVisible ? 'up' : 'down')
          + ', grace ' + Math.max(0, mfMotionGraceUntil - Date.now()) + 'ms'
        + (mfDilemmaDiag ? '\n' + mfDilemmaDiag : '')
        + '\nprogress: ' + mfProgressLine(mfProgress)
        + '\nbar locked: ' + (mfBarLocked ? 'yes' : 'no')
        + ' watchdog fires: ' + mfWatchdogFires
        + '\ntap stats: session ' + mfTapTotal(tapState.session)
        + ' overall ' + mfTapTotal(tapState.overall)
        + ' (session id ' + (tapState.session.id || '(none)') + ')'
        + '\ntaps by action (session/overall): '
        + MF_TAP_ACTIONS.map(a => a + ' ' + tapState.session.counts[a]
            + '/' + tapState.overall.counts[a]).join(', ')
        + '\ninit errors: ' + (mfInitErrors.length ? mfInitErrors.join(' | ') : 'none')
        + '\nlast Mobile Farm errors: ' + (mfLoadErrors().length
            ? mfLoadErrors().slice(-5).map(r => '['
                + new Date(r.t).toISOString() + '] ' + r.where + ': ' + r.msg
                + (r.n > 1 ? ' (x' + r.n + ')' : '')
                + (r.branch ? ' [branch ' + r.branch + ']' : '')).join(' | ')
            : 'none recorded')
        + '\nlast page errors (not Mobile Farm): '
        + (mfLoadPageErrors().length
            ? mfLoadPageErrors().slice(-5).map(r => '['
                + new Date(r.t).toISOString() + '] ' + r.where + ': ' + r.msg
                + (r.n > 1 ? ' (x' + r.n + ')' : '')).join(' | ')
            : 'none recorded')
        + '\nurl length: ' + location.href.length
        + '\npack cards: ' + mfPackCards.length
        + '\nsettings backend: ' + mfStorageBackend()
        + '\nmain set: ' + (loadCreds().main ? 'yes' : 'no')
        + '\npassword set: ' + (loadCreds().shared ? 'yes' : 'no')
        + (mfFlipDiag ? '\nflip diag (first card):\n' + mfFlipDiag : '');
      panel = document.createElement('div');
      panel.id = 'mf-diag-panel'; panel.className = 'mf-diag-panel';
      const pre = document.createElement('pre'); pre.textContent = text;
      const copy = document.createElement('button');
      copy.type = 'button'; copy.textContent = 'Copy diagnostics';
      copy.addEventListener('click', () => {
        if (navigator.clipboard) navigator.clipboard.writeText(text).catch(() => {});
        copy.textContent = 'Copied';
      });
      panel.appendChild(pre); panel.appendChild(copy);
      document.body.appendChild(panel);
    });
    document.body.appendChild(btn);
  }
  function hideEscape() {
    const esc = document.getElementById('mf-escape');
    if (esc) esc.style.display = 'none';
  }
  function showGear() {
    const gear = document.createElement('button');
    gear.type = 'button'; gear.className = 'mf-gear'; gear.textContent = '⚙';
    gear.title = 'Mobile Farm password settings';
    gear.addEventListener('click', showSettings);
    document.body.appendChild(gear);
  }

  /* Keep our marker/return params alive across NS's own links/forms. */
  function carryParams(el, opts) {
    const extra = 'mobilefarm=1&mfitem=' + encodeURIComponent(itemId || '')
      + '&mfreturn=' + encodeURIComponent(returnUrl || '')
      + '&mfInline=' + (inlinePacks ? '1' : '0')
      + '&mfSwipe=' + (swipeDeck ? '1' : '0')
      + '&mfSellMode=' + (sellMode ? '1' : '0')
      + '&mfSellCfg=' + encodeURIComponent(mfEncodeSellCfg(sellCfg))
      + '&mfSellTs=' + sellModeTs
      + '&mfAutoFlip=' + (autoFlip ? '1' : '0')
      + '&mfAutoFlipTs=' + autoFlipTs
      + '&mfUltraLight=' + (ultraLight ? '1' : '0')
      + '&mfUltraLightTs=' + ultraLightTs
      + '&mfSweep=' + (sweep ? '1' : '0')
      + '&mfSweepTs=' + sweepTs
      + '&mfTapAny=' + (tapAnywhere ? '1' : '0')
      + '&mfTapAnyTs=' + tapAnywhereTs
      + '&mfShake=' + (shake ? '1' : '0')
      + '&mfShakeTs=' + shakeTs
      + '&mfShakeSens=' + shakeSens
      + '&mfShakeSensTs=' + shakeSensTs
      + '&mfShakeLock=' + shakeLockout
      + '&mfShakeLockTs=' + shakeLockoutTs
      + '&mfAnyInput=' + (anyInput ? '1' : '0')
      + '&mfAnyInputTs=' + anyInputTs
      + (ultraLight ? '&template=none' : '')
      + '&mfSkipQueue=' + (skipQueue ? '1' : '0')
      + '&mfSkipTs=' + skipTs
      + '&mfTapSession=' + encodeURIComponent(tapState.session.id || '')
      + '&mfTapSessionTs=' + (tapState.session.startedAt || 0)
      + (tapState.resetTs ? '&mfTapReset=' + tapState.resetTs : '')
      + (mfEncodeChain(mfChainItems)
        ? '&mfChain=' + encodeURIComponent(mfEncodeChain(mfChainItems)) : '')
      + (mfEncodeDoneChain(mfDoneChainPrior)
        ? '&mfDoneChain=' + encodeURIComponent(mfEncodeDoneChain(mfDoneChainPrior)) : '')
      + (mfResultsPrior
        ? '&mfResults=' + encodeURIComponent(mfEncodeResults(mfResultsPrior)) : '')
      + '&mfmain=' + encodeURIComponent(mainNation || '')
      + (mfEncodeProgress(mfProgressForHop(0))
        ? '&mfProg=' + encodeURIComponent(mfEncodeProgress(mfProgress)) : '')
      + '&mfkind=' + encodeURIComponent(mfkind || '');
    const add = (u) => u + (u.includes('?') ? '&' : '?') + extra;
    if (el.tagName === 'A' && el.href) el.href = add(el.href);
    if (el.tagName === 'FORM' && el.action) el.action = add(el.action);
    const form = el.closest && el.closest('form');
    if (form && form.action && !form.action.includes('mobilefarm')) form.action = add(form.action);
    /* Identification stamped at tap/submit time, never build time. */
    const stampTarget = el.tagName === 'A' ? el
      : (el.tagName === 'FORM' ? el : form);
    if (stampTarget && !stampTarget.dataset.mfStampWired) {
      stampTarget.dataset.mfStampWired = '1';
      const stamp = () => {
        const main = loadCreds().main || mainNation || '';
        if (stampTarget.tagName === 'A')
          stampTarget.href = mfStampIdentified(stampTarget.href, main);
        else
          stampTarget.action = mfStampIdentified(
            stampTarget.action || location.href, main);
      };
      stampTarget.addEventListener(
        stampTarget.tagName === 'A' ? 'click' : 'submit',
        stamp, true);
    }
    /* Ultra-light through form submits: hidden template=none field on
       forms WE carry/submit (query params can be dropped by POST). */
    const targetForm = el.tagName === 'FORM' ? el : form;
    if (ultraLight && !(opts && opts.skipHiddenTemplate) && targetForm
        && !targetForm.querySelector('input[name="template"]')) {
      const hidden = document.createElement('input');
      hidden.type = 'hidden'; hidden.name = 'template'; hidden.value = 'none';
      targetForm.appendChild(hidden);
    }
  }


  /* ---- captcha page ("Paperwork Inspection") ----
     Detect, lock the big bar, watch for the user solving it, then
     unlock as Proceed. Never solves/bypasses: no token is read
     beyond presence, nothing is auto-clicked — Proceed fires only
     on the user's tap, clicking the page's own control as-is. */
  function findProceedControl() {
    const cands = gatherOpenCandidates();
    cands.forEach(c => {
      const form = c.el.closest && c.el.closest('form');
      c.formHasCaptcha = !!(form && form.querySelector(
        '.h-captcha, .g-recaptcha, [data-sitekey], '
        + 'textarea[name="h-captcha-response"], '
        + 'textarea[name="g-recaptcha-response"], '
        + 'iframe[src*="hcaptcha"], iframe[src*="recaptcha"]'));
    });
    const picked = mfPickProceed(cands);
    return picked ? picked.el : null;
  }
  function captchaWidgetEl() {
    return document.querySelector(
      '.h-captcha, .g-recaptcha, [data-sitekey], '
      + 'iframe[src*="hcaptcha"], iframe[src*="recaptcha"], '
      + 'textarea[name="h-captcha-response"], '
      + 'textarea[name="g-recaptcha-response"]');
  }
  function gatherCaptchaSignals() {
    const proceedEl = findProceedControl();
    let tokenPresent = false, tokenFieldPresent = false;
    document.querySelectorAll(
      'textarea[name="h-captcha-response"], input[name="h-captcha-response"], '
      + 'textarea[name="g-recaptcha-response"], input[name="g-recaptcha-response"]'
    ).forEach(el => {
      tokenFieldPresent = true;
      if (String(el.value || '').trim()) tokenPresent = true;
    });
    document.querySelectorAll(
      '[data-hcaptcha-response], [data-recaptcha-response]'
    ).forEach(el => {
      tokenFieldPresent = true;
      const v = el.getAttribute('data-hcaptcha-response')
        || el.getAttribute('data-recaptcha-response') || '';
      if (String(v).trim()) tokenPresent = true;
    });
    /* Only captcha-ish checkboxes count (an autologin checkbox must
       never unlock): inside the Proceed form, or captcha/human named. */
    let checkboxPresent = false, checkboxChecked = false;
    const proceedForm = proceedEl && proceedEl.closest
      ? proceedEl.closest('form') : null;
    document.querySelectorAll(
      'input[type="checkbox"], [role="checkbox"]').forEach(el => {
      const attrs = ((el.id || '') + ' ' + (el.getAttribute('name') || '')
        + ' ' + (typeof el.className === 'string' ? el.className : ''));
      const inForm = !!(proceedForm && proceedForm.contains(el));
      if (!inForm && !/(captcha|robot|human)/i.test(attrs)) return;
      checkboxPresent = true;
      if (el.checked || el.getAttribute('aria-checked') === 'true') {
        checkboxChecked = true;
      }
    });
    return {
      proceedEl,
      tokenPresent, tokenFieldPresent,
      checkboxPresent, checkboxChecked,
      proceedFound: !!proceedEl,
      proceedDisabled: !!(proceedEl && proceedEl.disabled),
    };
  }
  function detectCaptchaPage() {
    /* Cheap gate first: no Paperwork text and no widget means no
       captcha page, without scanning every control on normal pages. */
    const title = document.title || '';
    const text = document.body ? document.body.textContent : '';
    const hasWidget = !!captchaWidgetEl();
    if (!hasWidget
        && !/paperwork\s+inspection/i.test(title + '\n' + text)) {
      return { detected: false, reason: '', signals: null };
    }
    const sig = gatherCaptchaSignals();
    const det = mfCaptchaDetect({
      title, text, hasWidget, hasProceed: sig.proceedFound,
    });
    return { detected: det.detected, reason: det.reason, signals: sig };
  }
  function showCaptcha(page) {
    hidePack();
    showBackEscape(); /* escape stays available while locked */
    const initial = page.signals || gatherCaptchaSignals();
    let unlocked = false, proceeded = false;
    mfCaptchaInfo = {
      reason: page.reason,
      tokenPresent: !!initial.tokenPresent,
      proceedFound: !!initial.proceedFound,
      solved: false, via: '',
    };
    const lockBar = () => {
      const b = showPrimary('Complete captcha above',
        'mf-locked mf-captcha-locked', () => {}, { locked: true, noWatchdog: true });
      showBackEscape();
      return b;
    };
    lockBar();
    /* Bring the captcha into view, clear of the fixed bar. */
    const widget = captchaWidgetEl() || initial.proceedEl;
    if (widget) {
      try { widget.scrollIntoView({ block: 'center', inline: 'center' }); }
      catch (e) { /* optional */ }
    }
    const proceedTap = () => {
      if (proceeded) return;
      const ctrl = findProceedControl();
      if (!ctrl || ctrl.disabled) { check(); if (!unlocked) lockBar(); return; }
      proceeded = true; /* spent flag; no lock on the tap itself */
      /* Carry our markers onto the form/link so the landing page
         stays in the flow (session/chain state also in storage);
         the captcha token field itself is untouched. */
      try { carryParams(ctrl); } catch (e) { /* click anyway */ }
      try {
        ctrl.click();
        /* A type=button Proceed whose click does nothing: submit its
           own form as-is, once, from this same tap. */
        const form = ctrl.closest && ctrl.closest('form');
        if (form && String(ctrl.type || '').toLowerCase() === 'button') {
          if (form.requestSubmit) form.requestSubmit();
          else form.submit();
        }
        try { ctrl.style.pointerEvents = 'none'; ctrl.disabled = true; }
        catch (e2) { /* navigation already in flight */ }
        /* Proceed request dispatched: lock until navigation commits
           (landing page arrives unlocked). */
        showPrimary('▶ Proceeding…', 'mf-go', () => {}, { locked: true });
        /* Watchdog re-arms Proceed if navigation never commits. */
        setTimeout(() => { proceeded = false; }, MF_LOCK_WATCHDOG_MS);
      } catch (e) {
        proceeded = false;
        const b2 = showPrimary('▶ Proceed', 'mf-go', proceedTap);
        b2.disabled = false;
        showBackEscape();
      }
    };
    const check = () => {
      if (unlocked) return;
      const sig = gatherCaptchaSignals();
      const res = mfCaptchaSolved(sig, initial);
      mfCaptchaInfo = {
        reason: page.reason,
        tokenPresent: !!sig.tokenPresent,
        proceedFound: !!sig.proceedFound,
        solved: res.solved, via: res.via,
      };
      if (res.solved && sig.proceedFound) {
        unlocked = true;
        clearInterval(timer);
        if (observer) observer.disconnect();
        showPrimary('▶ Proceed', 'mf-go', proceedTap);
        showBackEscape();
      }
    };
    /* Token value changes may fire no DOM mutation (property set by
       the widget), so poll as well as observe. */
    const timer = setInterval(check, 400);
    let observer = null;
    try {
      observer = new MutationObserver(check);
      observer.observe(document.body, {
        subtree: true, childList: true, attributes: true,
        attributeFilter: ['disabled', 'class', 'value', 'aria-checked',
          'data-hcaptcha-response', 'data-recaptcha-response'],
      });
    } catch (e) { observer = null; /* interval still watches */ }
    check(); /* already solved on load (e.g. token carried over) */
  }

  function compactDilemma() {
    document.body.classList.add('mf-compact');
    const forms = document.querySelectorAll('form[action*="page=enact_dilemma"]');
    const btns = document.querySelectorAll('button.button.big.icon.approve');
    const chosen = btns.length ? btns[Math.floor(btns.length / 2)] : null;
    let lastClickedOption = null;
    /* Diagnostics: option name/value, type, form method/action —
       exactly what a native tap would submit (v3.49.0). */
    try {
      mfDilemmaDiag = mfDilemmaDiagLine(Array.from(btns).map(b => {
        const f = b.closest && b.closest('form');
        return { name: b.name || '', value: b.value || '',
          type: b.type || 'submit',
          method: f ? (f.method || 'get') : '(no form)',
          action: f ? String(f.action || '').slice(0, 160) : '' };
      }), chosen ? Array.from(btns).indexOf(chosen) : -1);
    } catch (e) { mfDilemmaDiag = 'dilemma options: (diag failed)'; }
    forms.forEach(f => {
      /* Submit EXACTLY as a native tap: never rewrite the enact
         action path (it may carry the choice segment — appending
         template-overall=none/ after it is a needless deviation)
         and add no hidden inputs to this form. Markers ride the
         query string only (carryParams), script=/userclick= are
         stamped at submit time. */
      carryParams(f, { skipHiddenTemplate: true });
      /* Lock once the answer submit fires — but EXEMPT the
         submitter. The entry list is built after submit handlers
         run and excludes disabled controls, so disabling the
         chosen option here dropped its choice name=value and
         NationStates replied "invalid choice" (v3.49.0). The
         submitter stays enabled (pointer-events off + spent flag
         stop a second answer); every other restricted control
         still disables immediately for simultaneity. */
      f.addEventListener('submit', (e) => {
        const submitter = (e && e.submitter) || lastClickedOption || chosen;
        if (submitter) {
          try {
            submitter.style.pointerEvents = 'none';
            submitter.setAttribute('aria-disabled', 'true');
          } catch (err) { /* form data untouched either way */ }
        }
        mfLockBar('Answering…', { except: submitter });
      });
    });
    btns.forEach(b => {
      b.classList.add('mf-option');
      /* Direct option taps count too; the big bar clicks the chosen
         option, so it counts exactly once through this listener.
         Do NOT disable the other options here: a native tap must
         submit exactly as the page built it. The spent flag +
         pointer-events (below, and in the submit lock) stop a
         second answer without touching any control's disabled
         state before the entry list is built. */
      b.addEventListener('click', (e) => {
        if (document.body.dataset.mfAnswered) {
          e.preventDefault(); e.stopPropagation(); return;
        }
        document.body.dataset.mfAnswered = '1'; /* spent flag */
        lastClickedOption = b;
        mfTap('answer');
        btns.forEach(o => {
          try { o.style.pointerEvents = 'none'; } catch (err) {}
        });
      });
    });
    /* Highlight the middle option, like the desktop CompactorRand setup.
       The fixed bottom proceed bar answers with that highlighted
       option (your tap on it is the answer); every option also stays
       tappable in the list above if you want a different one. */
    if (chosen) {
      chosen.classList.add('mf-chosen');
      showPrimary('▶ Answer (highlighted)', 'mf-go', () => {
        if (chosen.disabled) chosen.disabled = false;
        chosen.click();
      });
    } else {
      showPrimary('⬅ Back to queue', 'mf-back', backButton(returnUrl, itemId).fn);
    }
    const dismiss = document.querySelector('p.dilemmadismissbox > button');
    if (dismiss) dismiss.classList.add('mf-dismiss');
    /* Small escape hatch top-left, never near the thumb buttons: */
    const bb = backButton(returnUrl, itemId);
    showEscape('Skip — back to queue', bb.fn, bb.href);
    showGear();
  }

  /* ================= pack processing (power-pack overhaul) =====
     After a pack opens: burst, then cards dealt one at a time
     (highest value first) and auto-flipped face-up as shown
     (toggleable; DOM/CSS forced face-up, display only, no clicks) with rarity glow; then two options —
     KEEP or SELL at the standing bid price; NO bid badge -> the
     button is Junk (page ajax junk, one tap). Bid/MV labels read
     from DOM badges (no automatic
     fetches); Sell tap fetches fresh bid+localid and that same
     button becomes ✓ Confirm @ fresh bid price (Keep becomes
     ✕ Cancel); submit only on Confirm, processed card removed and
     next ready immediately. Sequential
     throughout (simultaneity rule). Grid fallback: same Keep/Sell. */

  /* Manual request: dispatch IMMEDIATELY on the tap (no fixed
     spacing delay — a delayed manual request is automatic under
     the rules). Lock bar + page restricted controls from dispatch
     until the response body has fully returned, then unlock so
     the next press can fire. */
  async function mfSpacedFetch(url, opts, context) {
    mfLastFetchAt = Date.now();
    const noLock = !!(opts && opts.mfNoLock);
    if (opts) { opts = Object.assign({}, opts); delete opts.mfNoLock; }
    if (!noLock) mfBeginRequestLock(); /* fetch sent now */
    try {
      const res = await fetch(url, Object.assign(
        { credentials: 'same-origin', redirect: 'follow' }, opts || {}));
      return { status: res.status, text: await res.text(),
        url: res.url || url, redirected: !!res.redirected };
    } catch (e) {
      /* Safari "Load failed": label which request died; caller shows
         it, card stays unprocessed, bar unlocks in finally. */
      throw mfLabelRequestError(context || 'page fetch', e);
    } finally {
      if (!noLock) mfEndRequestLock(); /* response returned: unlock now */
    }
  }
  function mfIdentified(href) {
    if (ultraLight) href = mfApplyTemplateNone(href);
    return mfWithMarkers(href, {
      script: mfScriptId(loadCreds().main),
      userclick: String(Date.now()),
    });
  }

  /* Which .deckcard-container elements are the just-opened pack (not the
     whole deck listing)? Pack reveal after open_loot_box, containers
     inside a loot/pack section, or face-down cards. A plain deck listing
     with many cards and no pack context is left alone. */
  function findPackCards() {
    const all = Array.from(document.querySelectorAll('.deckcard-container'));
    if (!all.length) return [];
    const inPackSection = all.filter(el =>
      el.closest('[class*="loot"], [id*="loot"], [class*="pack"], [id*="pack"], [class*="newcard"], [class*="new-card"]'));
    if (inPackSection.length) return inPackSection;
    if (/open_loot_box/.test(location.href)) return all.slice(0, 12);
    const faceDown = all.filter(el => mfFaceDownControl(el));
    if (faceDown.length) return faceDown.slice(0, 12);
    return [];
  }

  /* The flip control of a face-down card, or null if face-up. Never an
     anchor (that would navigate to the card page). */
  function mfFaceDownControl(container) {
    const cls = (container.className || '').toLowerCase();
    const control = container.querySelector(
      'button[class*="flip"], [class*="deckcard-flip"], [data-flip], ' +
      'button[class*="facedown"], button[class*="face-down"], [class*="card-back"]');
    if (control && control.tagName !== 'A') return control;
    if (/(^|\s)flipped(\s|$)/.test(cls)) return container;
    const flippedEl = container.querySelector('.flipped');
    if (flippedEl) return flippedEl;
    if (/(facedown|face-down|unflipped|cardback)/.test(cls)) return container;
    const img = container.querySelector('img');
    if (img && /(cardback|card-back|facedown|face-down)/i.test((img.src || '') + ' ' + (img.alt || ''))) {
      return img.closest('button') || container;
    }
    return null;
  }

  async function initPackProcessing(provided) {
    let containers = provided && provided.length ? provided : findPackCards();
    if (!containers.length) return;
    packProcessingActive = true;
    try { sessionStorage.removeItem('mf_open_pending'); } catch (e) {}
    if (inlineEffective) {
      hidePack(); hideEscape();
      showPrimary('⬅ Back to queue', 'mf-back', backButton(returnUrl, itemId).fn);
    }
    const existing = document.getElementById('mf-pack-panel');
    if (existing) existing.remove();
    const oldGrid = document.getElementById('mf-pack-cards');
    if (oldGrid) oldGrid.remove();
    document.body.classList.add('mf-packmode');

    const panel = document.createElement('div');
    panel.id = 'mf-pack-panel';
    /* Minimal pack view: no title/dots/total/summary above the card.
       Panel holds only an error status (hidden when empty) + diag;
       name, rarity/value line and buttons live on the card itself. */
    panel.innerHTML = '<div class="mf-pack-title"></div>' +
      '<div class="mf-pack-status"></div><div class="mf-pack-diag"></div>';
    document.body.insertBefore(panel, document.body.firstChild);
    const statusEl = panel.querySelector('.mf-pack-status');
    const titleEl = panel.querySelector('.mf-pack-title');

    mfAutoFlippedIds = new Set(); /* new pack: fresh auto-flip tracking */

    /* The REAL cards, moved (not cloned — cloning rendered black).
       Reveal and grid both sort highest value first .
       Values come from DOM badges only — no automatic fetches. */
    hidePack(); /* no opening another pack mid-processing (sequential) */
    const grid = document.createElement('div');
    grid.id = 'mf-pack-cards';
    panel.after(grid);
    const described = containers.map((container, i) => {
      const info = mfCardInfo(container);
      return { container, info, index: i,
        value: info.value.value, hasBid: info.value.hasBid };
    });
    const ordered = mfSortCardsByValue(described);
    const cards = ordered.map(d =>
      mfAttachCardControls(d.container, d.info, d.index, panel, grid, statusEl));
    mfFoldResults(); /* earlier pack this stop -> session totals */
    mfPackCards = cards;
    cards.forEach(card => mfRenderSellButton(card));
    if (sellMode) {
      mfInitSellMode(cards, panel, grid, titleEl, statusEl);
    } else if (swipeDeck) {
      mfInitRevealDeck(cards, panel, grid, titleEl, statusEl);
    } else {
      titleEl.textContent = 'Pack — keep or sell each card';
      mfUpdatePackTitle(cards, titleEl);
      /* Grid: every card is shown, so DOM-flip them all face-up. */
      if (autoFlip) mfAutoFlipCards(cards, titleEl, statusEl);
      else statusEl.textContent = '';
      if (cards.length && cards.every(c => !mfSellPricing(c.info.mvNum, c.badge).hasBid)) {
        const seen = Array.from(new Set(cards.flatMap(c => c.info.badgeClasses)))
          .slice(0, 24);
        statusEl.textContent = 'No bid badge found on any card — buttons read ' +
          'Junk. Card element classes seen: ' + (seen.join(', ') || '(none)') +
          ' — screenshot this if a card actually has a bid.';
      }
    }
  }

  /* Pack-opening burst: glow + particles over the stage, display
     only, auto-dismisses. The pack itself was opened by the user's
     press on the page's own button before we got here. */
  function mfPackBurst(panel) {
    if (ultraLight) return; /* ultra-light: no burst/particles/vibrate */
    const burst = document.createElement('div');
    burst.className = 'mf-pack-burst';
    burst.innerHTML = '<div class="mf-burst-pack"></div>' +
      '<div class="mf-burst-text">PACK OPENED</div>';
    panel.appendChild(burst);
    mfParticles(burst, 26, '#ffd23e');
    mfVibrate([25, 40, 25]);
    setTimeout(() => { burst.classList.add('mf-burst-out'); }, 850);
    setTimeout(() => { burst.remove(); }, 1250);
  }
  function mfVibrate(pattern) {
    if (ultraLight) return;
    try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (e) { /* optional */ }
  }
  /* CSS-particle confetti: spans with random vectors, transform-only
     animation, removed after. Count scaled by celebration tier. */
  function mfParticles(host, count, color) {
    if (ultraLight || !host || !count) return;
    const wrap = document.createElement('div');
    wrap.className = 'mf-particles';
    for (let i = 0; i < count; i++) {
      const p = document.createElement('span');
      const ang = Math.random() * Math.PI * 2;
      const dist = 70 + Math.random() * 150;
      p.style.setProperty('--dx', (Math.cos(ang) * dist) + 'px');
      p.style.setProperty('--dy', (Math.sin(ang) * dist - 40) + 'px');
      p.style.setProperty('--rot', (Math.random() * 540 - 270) + 'deg');
      p.style.background = i % 3 ? color : '#ffffff';
      p.style.animationDelay = (Math.random() * 0.12) + 's';
      wrap.appendChild(p);
    }
    host.appendChild(wrap);
    setTimeout(() => wrap.remove(), 1400);
  }

  function mfCardInfo(container) {
    const link = container.querySelector('.deckcard-info-cardlink a, a[href*="card="]');
    const mvEl = container.querySelector('.deckcard-card-mv');
    const rarityEl = container.querySelector('[class*="rarity"]');
    const junkBtn = container.querySelector('.deckcard-junk-button');
    const img = container.querySelector('img');
    const nameCands = Array.from(container.querySelectorAll('*')).map(el => ({
      className: typeof el.className === 'string' ? el.className : '',
      id: el.id || '',
      text: el.children && el.children.length ? '' : (el.textContent || ''),
      title: el.getAttribute && el.getAttribute('title') || '',
    }));
    if (link) nameCands.push({ className: '', id: '', text: '',
      title: link.getAttribute && link.getAttribute('title') || '' });
    const pickedName = mfPickCardName(nameCands);
    const altName = img && img.alt && !/(flag|cardback|face-?down)/i.test(img.alt)
      ? img.alt.trim() : '';
    const name = pickedName || altName
      || (link && link.textContent.trim()) || 'Card';
    const buyersEl = container.querySelector('.deckcard-card-buyers');
    const badgeText = buyersEl ? buyersEl.textContent.replace(/\s+/g, ' ').trim() : '';
    const rarity = (junkBtn && junkBtn.dataset && junkBtn.dataset.rarity)
      || (rarityEl && rarityEl.textContent.trim()) || '';
    const badgeCands = Array.from(container.querySelectorAll('*')).map(el => ({
      className: typeof el.className === 'string' ? el.className : '',
      id: el.id || '',
      title: el.getAttribute && el.getAttribute('title') || '',
      ariaLabel: el.getAttribute && el.getAttribute('aria-label') || '',
      text: el.children && el.children.length ? '' : (el.textContent || ''),
    }));
    const badgeClasses = Array.from(new Set(badgeCands.flatMap(c =>
      String(c.className).split(/\s+/).filter(x => /^deckcard/.test(x)))));
    const badge = mfBidBadge(badgeCands);
    const mv = mvEl ? mvEl.textContent.trim() : '';
    const mvParsed = mfParsePrice(mv);
    const linkCard = mfParseCardLink(link ? link.href : '');
    return {
      cardId: (junkBtn && junkBtn.dataset && junkBtn.dataset.cardid) || linkCard.cardId,
      season: (junkBtn && junkBtn.dataset && junkBtn.dataset.season) || linkCard.season,
      badge,
      value: mfCardValue(badge, mv),
      badgeClasses,
      badgeText,
      name,
      rarity,
      mv,
      mvNum: mvParsed != null && mvParsed > 0 ? mvParsed : null,
      href: link ? link.href : '',
      junkBtn,
    };
  }

  function mfSetBusy(cards, busy, opts) {
    mfBusy = busy;
    /* Card-busy only (sequential rule / double-tap guard): it never
       locks the big bar. The bar locks at request dispatch
       (mfBeginRequestLock / fired submit) and unlocks on response.
       opts is retained for call-site compatibility. */
    for (const c of cards) mfRenderSellButton(c);
  }
  function mfPackTotals(cards) {
    return mfPackSummary(cards.map(c => ({
      state: c.state, name: c.info.name,
      value: c.info.value.value, sellPrice: c.sellPrice,
    })));
  }
  function mfUpdatePackTitle(cards, titleEl) {
    const panel = document.getElementById('mf-pack-panel');
    const left = cards.filter(c => c.state === 'open').length;
    const summary = mfPackTotals(cards);
    if (panel) {
      const dots = panel.querySelector('.mf-pack-dots');
      if (dots) {
        dots.innerHTML = cards.map((c, i) =>
          '<span class="mf-dot' + (c.state !== 'open' ? ' mf-dot-done'
            : swipeDeck && i === mfDeckIdx ? ' mf-dot-current' : '')
          + '"></span>').join('');
      }
      const sumEl = panel.querySelector('.mf-pack-summary');
      if (sumEl && !left) {
        sumEl.innerHTML = '<div class="mf-summary-title">Pack complete</div>';
      }
    }
    if (swipeDeck && left) {
      const cur = cards.findIndex(c => c.state === 'open');
      const prog = mfDeckProgress(cards.map(c => c.state), cur);
      const curCard = cards[cur];
      titleEl.textContent = '' + prog.label
        + (autoFlip ? ' — ← keep · sell →' : ' — tap to flip · ← keep · sell →');
    } else {
      titleEl.textContent = left
        ? 'Pack — ' + left + ' card' + (left === 1 ? '' : 's') + ' to process'
        : 'Pack done — bottom bar moves on';
    }
    if (mfSellModeActive) return; /* sell-mode render owns the big bar */
    const nextCtrl = !left && targetNation && !openingBusy
      ? findOpenPackControl() : null;
    if (!left && inlinePacks && nextCtrl) {
      hidePack();
      revealRealOpenButton(nextCtrl.el);
      showPrimary(mfOneButtonLabel('open-next-pack'), 'mf-packgold',
        () => clickRealOpenButton(targetNation));
      showBackEscape();
    } else if (!left && inlinePacks && targetNation
      && mfDeckIndicatesPacks(document.body && document.body.textContent)) {
      hidePack();
      showPrimary(mfOneButtonLabel('go-to-deck'), 'mf-packgold',
        () => { location.href = deckUrl(targetNation); });
      showBackEscape();
    } else if (!left) {
      hidePack(); hideEscape();
      showNextOrBack(); /* last card processed (incl. gifted) */
    }
  }
  function mfMarkCard(card, cards, titleEl, state, note) {
    if (card.autoFlipTimer) { clearTimeout(card.autoFlipTimer); card.autoFlipTimer = null; }
    if (card.flipObserver) { card.flipObserver.disconnect(); card.flipObserver = null; }
    card.state = mfNextCardState(card.state, state === 'sold' ? 'sell' : state);
    card.flipState = mfFlipTransition(card.flipState, 'decide');
    if (card.flipState !== 'decided') card.flipState = 'decided';
    card.confirm = null; card.sellPhase = 'done';
    card.noteEl.textContent = note || card.state;
    /* Streamlined : processed card leaves the list NOW —
       deck and grid alike — next card is ready immediately, no
       greyed/collapsed leftovers, summary only after the last card.
       The registry (mfPackCards) keeps it for totals. */
    card.row.remove();
    mfSetBusy(cards, false);
    try {
      if (mfSellModeActive && mfSellState) mfSellModeRender();
      else if (swipeDeck) mfSwipeAdvance(cards, titleEl, card);
      else mfUpdatePackTitle(cards, titleEl);
    } catch (e) { /* completion guard below still moves on */ }
    /* In-page completion: last card processed must land on an
       actionable Next/Back bar immediately — never stuck Working…. */
    if (mfBarLocked && !mfBusy
        && cards.every(c => c.state !== 'open')) {
      showNextOrBack();
    }
  }

  /* Inject KEEP / SELL onto the REAL card (moved, not cloned). No
     card-back overlay of ours : the page's own card element
     is shown exactly as the page renders it, face-down, and a tap
     clicks that element so the page flips it. */
  function mfAttachCardControls(container, info, index, panel, grid, statusEl) {
    const titleEl = panel.querySelector('.mf-pack-title');
    const wrap = document.createElement('div');
    wrap.className = 'mf-card-wrap';
    /* Buttons ABOVE the card : value/name, then
       Keep / Gift to main / Sell-or-Junk, note, then the card. */
    wrap.innerHTML =
      '<div class="mf-card-value"></div>' +
      '<div class="mf-card-name"></div>' +
      '<div class="mf-card-actions">' +
      '<button type="button" class="mf-keep">Keep</button>' +
      '<button type="button" class="mf-gift">Gift → main</button>' +
      '<button type="button" class="mf-sell">Sell</button>' +
      '</div>' +
      '<div class="mf-card-note"></div>' +
      '<div class="mf-card-stage">' +
      '<div class="mf-card-slot"></div>' +
      '<div class="mf-card-shine"></div>' +
      '<div class="mf-stamp mf-stamp-keep">KEEP</div>' +
      '<div class="mf-stamp mf-stamp-gift">GIFT</div>' +
      '<div class="mf-stamp mf-stamp-sell">SELL</div>' +
      '</div>';
    container.classList.remove('mf-original-hidden');
    wrap.querySelector('.mf-card-slot').appendChild(container);
    grid.appendChild(wrap);

    const card = {
      index, container, row: wrap, info, state: 'open', badge: info.badge,
      auctionUrl: info.href || '', sellPrice: null,
      sellBtn: wrap.querySelector('.mf-sell'),
      keepBtn: wrap.querySelector('.mf-keep'),
      giftBtn: wrap.querySelector('.mf-gift'),
      noteEl: wrap.querySelector('.mf-card-note'),
      flipState: mfFaceDownControl(container) ? 'facedown' : 'faceup',
      confirm: null, sellPhase: 'idle', submitting: false,
      autoFlipKey: mfAutoFlipKey(info, index), autoFlipTimer: null,
      deckAttached: false,
    };
    if (card.flipState === 'faceup') wrap.classList.add('mf-faceup');
    mfRefreshCardFace(card);
    mfRenderSellButton(card);
    card.keepBtn.addEventListener('click', () => {
      if (card.confirm) mfCancelSellConfirm(card, mfAllCards(), titleEl, statusEl);
      else mfKeepCard(card, mfAllCards(), titleEl, statusEl);
    });
    card.giftBtn.addEventListener('click', () => {
      mfGuard('gift ' + card.info.name, () =>
        mfGiftCard(card, mfAllCards(), titleEl, statusEl), statusEl);
    });
    card.sellBtn.addEventListener('click', () => {
      mfGuard((card.confirm ? 'sell submit ' : 'sell fetch ') + card.info.name,
        () => card.confirm
          ? mfSubmitSellConfirm(card, mfAllCards(), titleEl, statusEl)
          : mfSellTap(card, mfAllCards(), titleEl, statusEl), statusEl);
    });
    /* Manual tap-to-flip where the deck swipe handler is not attached
       (grid, inline-sell, manual exit): DOM-forced face-up. */
    wrap.addEventListener('click', (e) => {
      if (card.deckAttached) return;
      if (e.target.closest('.mf-card-actions button')) return;
      if (card.flipState === 'facedown' && !card.confirm && card.state === 'open')
        mfFlipCardUp(card, titleEl, statusEl,
          !!e.target.closest('.deckcard-container'));
    });
    wrap._mfCard = card;
    return card;
  }
  /* Value/name labels: always visible — read from the card
     DOM before flipping; no spoiler hiding, no locked buttons. */
  function mfRefreshCardFace(card) {
    card.row.querySelector('.mf-card-value').textContent =
      mfCardValueLine(card.info.rarity, card.info.value.label);
    card.row.querySelector('.mf-card-name').textContent = card.info.name;
    const tier = mfRarityTier(card.info.rarity, card.info.value.value);
    card.row.dataset.rarity = tier.key;
    card.row.style.setProperty('--mf-rarity', tier.color);
    card.row.style.setProperty('--mf-rarity-glow', tier.glow);
    /* Old rarity glow around the presented card, every rarity
       (common subtle, legendary pulsing); ultra-light stays flat. */
    card.row.classList.toggle('mf-glow', !ultraLight);
    card.row.classList.toggle('mf-glow-legendary',
      !ultraLight && tier.key === 'legendary');
  }
  function mfAllCards() {
    if (mfPackCards.length) return mfPackCards;
    return Array.from(document.querySelectorAll('#mf-pack-cards .mf-card-wrap'))
      .map(r => r._mfCard).filter(Boolean);
  }
  /* One pair of buttons, in line : Sell becomes
     "✓ Confirm @ price" in the exact same spot; Keep becomes
     "✕ Cancel" beside it. No confirm box, no bottom-bar borrow.
     While confirming, this pair stays live and every other card
     locks (sequential rule). */
  function mfRenderSellButton(card) {
    const st = mfSellButtonState(card.badge, !!card.auctionUrl, card.info.mvNum);
    const confirming = !!card.confirm && card.state === 'open';
    if (confirming) {
      card.sellBtn.textContent = card.submitting
        ? 'Selling…' : '✓ Confirm @ ' + mfFormatPrice(card.confirm.price);
      card.keepBtn.textContent = '✕ Cancel';
    } else if (card.sellPhase === 'fetching') {
      card.sellBtn.textContent = 'Fetching price…';
      card.keepBtn.textContent = 'Keep';
    } else {
      card.sellBtn.textContent = st.label;
      card.keepBtn.textContent = 'Keep';
    }
    card.sellBtn.classList.toggle('mf-confirming', confirming);
    card.keepBtn.classList.toggle('mf-canceling', confirming);
    card.sellBtn.classList.toggle('mf-junking', !confirming && st.action === 'junk');
    card.sellBtn.classList.toggle('mf-nobid', !confirming && !st.enabled);
    /* Only another card's in-flight action, submitting, or
       already-decided disables the pair; never flip-locked, and
       no-bid Junk is always live . */
    const pairLocked = card.state !== 'open' || card.submitting
      || (mfBusy && !confirming);
    card.sellBtn.disabled = pairLocked || (!confirming && !st.enabled);
    card.keepBtn.disabled = pairLocked;
    if (card.giftBtn) {
      const gs = mfGiftButtonState(mainNation, loggedNation || targetNation);
      card.giftBtn.textContent = gs.label;
      card.giftBtn.disabled = pairLocked || confirming || !gs.enabled;
    }
  }

  function mfKeepCard(card, cards, titleEl, statusEl) {
    if (card.confirm) { mfCancelSellConfirm(card, cards, titleEl, statusEl); return false; }
    if (mfBusy || card.state !== 'open') return false;
    statusEl.textContent = '';
    mfVibrate(15);
    mfMarkCard(card, cards, titleEl, 'kept', 'Kept ');
    return true;
  }

  /* ===== power-pack reveal deck =====
     One card at a time (highest value first), next peeking behind.
     Auto-flip (default) DOM-flips the current card face-up as shown;
     tap flips it too (3D animation + rarity glow/particles),
     then KEEP (← / button) or
     SELL (→ / button, price confirm). */
  function mfInitRevealDeck(cards, panel, grid, titleEl, statusEl) {
    mfDeckCards = cards; mfDeckIdx = 0;
    grid.classList.add('mf-swipe-deck');
    cards.forEach((card, i) => {
      card.deckIndex = i; card.deckAttached = true;
      mfAttachCardSwipe(card, cards, titleEl, statusEl);
    });
    mfSwipeShow(titleEl);
  }
  function mfSwipeShow(titleEl) {
    mfDeckCards.forEach((card, i) => {
      const rel = i - mfDeckIdx;
      card.row.classList.toggle('mf-deck-current', rel === 0);
      card.row.classList.toggle('mf-deck-next', rel === 1);
      card.row.classList.toggle('mf-deck-hidden', rel < 0 || rel > 1);
      if (rel === 0 && card.state === 'open') {
        card.row.style.transform = ''; card.row.style.opacity = '';
        card.row.classList.remove('mf-dealt');
        if (!ultraLight) {
          void card.row.offsetWidth; /* restart deal-in animation */
          card.row.classList.add('mf-dealt');
        }
      }
    });
    if (titleEl) mfUpdatePackTitle(mfDeckCards, titleEl);
    /* Current card is now shown: auto-flip it (next peeking behind
       flips when it becomes current). */
    const cur = mfDeckCards[mfDeckIdx];
    if (cur && cur.state === 'open') {
      const panel = document.getElementById('mf-pack-panel');
      mfScheduleAutoFlip(cur, titleEl,
        panel ? panel.querySelector('.mf-pack-status') : null, 280);
    }
  }
  function mfSwipeAdvance(cards, titleEl, doneCard) {
    const next = mfDeckNextIndex(cards.map(c => c.state), mfDeckIdx);
    mfDeckIdx = next >= 0 ? next : cards.length;
    mfSwipeShow(titleEl);
  }
  /* Flip: force the page's own card element face-up in the DOM/CSS.
     No synthetic clicks (they did not flip the real cards) and no
     requests — display only. Keep/Sell never gated by flip state. */
  function mfCardSnapshot(container) {
    const els = [container].concat(Array.from(container.querySelectorAll('*'))
      .filter(el => /(deckcard|flip|ready|front|back|face)/i.test(
        (el.className || '') + ' ' + (el.id || ''))).slice(0, 10));
    return els.map(el => {
      let cs = {};
      try { cs = getComputedStyle(el); } catch (e) {}
      const cls = String(el.className || '').trim().replace(/\s+/g, '.');
      return el.tagName.toLowerCase() + (cls ? '.' + cls : '')
        + ' transform=' + (cs.transform || 'none')
        + ' display=' + (cs.display || '?')
        + ' visibility=' + (cs.visibility || '?');
    }).join('\n');
  }
  /* Apply the DOM flip: remove "flipped" (back showing) and any
     face-down markers, ensure "ready" (face showing) on the elements
     that carry the page's flip state, and clear inline styles an
     earlier version forced so the page's own ready-state CSS
     renders the face. No transforms of our own. Idempotent. */
  function mfApplyDomFlip(container) {
    if (!container) return;
    const inner = Array.from(container.querySelectorAll('*')).slice(0, 120);
    for (const el of [container].concat(inner)) {
      const plan = mfFlipStylePlan({ tag: el.tagName,
        className: el.className, id: el.id,
        isContainer: el === container });
      for (const c of plan.remove) el.classList.remove(c);
      for (const c of plan.add) el.classList.add(c);
      for (const prop of plan.clear) {
        if (el.style.getPropertyValue(prop)) {
          try { el.style.removeProperty(prop); } catch (e) {}
        }
      }
    }
    container.classList.remove('flipped', 'face-up');
    container.classList.add('mf-dom-faceup');
    if (container.dataset) container.dataset.mfDomFaceup = '1';
  }
  /* Force face-up and hold it: if page JS re-renders or re-adds
     "flipped", remove it again. Observer ignores our own writes by
     only reacting when a back-showing marker reappears. */
  function mfForceFaceUp(card) {
    const first = !mfFlipDiag;
    const before = first ? mfCardSnapshot(card.container) : '';
    mfApplyDomFlip(card.container);
    card.row.classList.add('mf-faceup', 'mf-dom-faceup');
    if (first) {
      mfFlipDiag = 'before:\n' + before + '\nafter:\n'
        + mfCardSnapshot(card.container);
    }
    if (!card.flipObserver && typeof MutationObserver !== 'undefined') {
      card.flipObserver = new MutationObserver(() => {
        if (card.state !== 'open') return;
        /* Reverted = face-down class back, or our marker gone.
           Not mfFaceDownControl: the hidden back element stays in
           the DOM, so that would re-apply (and re-trigger) forever. */
        /* Page re-added "flipped" (back showing) somewhere, or our
           marker is gone: re-apply. After applying, no element
           carries "flipped", so this cannot loop on our own writes. */
        const classNames = [card.container.className].concat(
          Array.from(card.container.querySelectorAll('*'))
            .slice(0, 120).map(el => el.className));
        const reverted = mfFlipNeedsFix(classNames)
          || !card.container.classList.contains('mf-dom-faceup');
        if (reverted) mfApplyDomFlip(card.container);
      });
      try {
        card.flipObserver.observe(card.container, ultraLight
          ? { attributes: true, attributeFilter: ['class'], subtree: true }
          : { attributes: true, attributeFilter: ['class', 'style'],
              subtree: true, childList: true });
      } catch (e) { card.flipObserver = null; }
    }
  }
  /* Flip is visual only: Keep/Sell are enabled from the moment the
     card is dealt, values already read from the DOM. Auto-flip and
     tap-to-flip both force the DOM face-up; nothing is clicked. */
  function mfFlipCardUp(card, titleEl, statusEl, naturalTap, opts) {
    if (card.flipState === 'decided' || card.state !== 'open') return false;
    if (card.flipState === 'faceup' && card.container.classList
        && card.container.classList.contains('mf-dom-faceup')) return false;
    card.flipState = 'faceup';
    mfAutoFlippedIds.add(card.autoFlipKey); /* never auto re-flip */
    card.row.classList.add('mf-faceup');
    if (!ultraLight) card.row.classList.add('mf-flipping');
    if (!opts || !opts.quiet) mfVibrate(20);
    mfForceFaceUp(card);
    const fresh = mfCardInfo(card.container);
    if (fresh.name && fresh.name !== 'Card') { card.info = fresh; card.badge = fresh.badge; }
    mfRefreshCardFace(card);
    mfRenderSellButton(card);
    const tier = mfRarityTier(card.info.rarity, card.info.value.value);
    if (!ultraLight) {
      card.row.classList.add('mf-glow');
      card.row.classList.toggle('mf-glow-legendary', tier.key === 'legendary');
      if (tier.celebration >= 1)
        mfParticles(card.row.querySelector('.mf-card-stage'),
          tier.celebration * 14, tier.color);
    }
    if (tier.celebration >= 2) {
      mfVibrate(tier.celebration >= 3 ? [60, 50, 60, 50, 140] : [35, 45, 35]);
      if (statusEl) statusEl.textContent =
        (tier.label ? tier.label + '! ' : '') + card.info.name +
        (card.info.value.value != null ? ' — ' + mfFormatPrice(card.info.value.value) : '');
    }
    if (!ultraLight) setTimeout(() => card.row.classList.remove('mf-flipping'), 650);
    if (titleEl && mfDeckCards.includes(card)) mfUpdatePackTitle(mfDeckCards, titleEl);
    return true;
  }
  /* Auto-flip one shown card: toggle on, never attempted before in
     this pack. DOM forcing fires no request, so no busy-wait or
     stagger is needed; a short delay just lets the deal animation
     land. Buttons are never locked by this. */
  function mfScheduleAutoFlip(card, titleEl, statusEl, delay) {
    if (!autoFlip || !card || card.state !== 'open') return;
    if (card.autoFlipTimer) return;
    card.autoFlipTimer = setTimeout(() => {
      card.autoFlipTimer = null;
      if (card.state !== 'open') return;
      const d = mfAutoFlipDecision({ enabled: autoFlip, state: card.state,
        flipState: card.flipState,
        attempted: mfAutoFlippedIds.has(card.autoFlipKey),
        faceDown: !!mfFaceDownControl(card.container) });
      if (!d.flip) return;
      mfFlipCardUp(card, titleEl, statusEl, false, { quiet: true });
    }, ultraLight ? 0 : (delay == null ? 120 : delay));
  }
  function mfAutoFlipCards(cards, titleEl, statusEl) {
    for (const card of cards) {
      if (card.state === 'open') mfScheduleAutoFlip(card, titleEl, statusEl, 0);
    }
  }
  function mfAttachCardSwipe(card, cards, titleEl, statusEl) {
    const el = card.row;
    let start = null;
    const stamps = {
      keep: el.querySelector('.mf-stamp-keep'),
      gift: el.querySelector('.mf-stamp-gift'),
      sell: el.querySelector('.mf-stamp-sell'),
    };
    const setStamps = (dx, dy) => {
      const act = mfSwipeAction(mfSwipeDirection(dx * 2, dy * 2, 0));
      for (const k of Object.keys(stamps)) {
        if (!stamps[k]) continue;
        if (k === 'sell') {
          const pr = mfSellPricing(card.info.mvNum, card.badge);
          stamps[k].textContent = card.confirm
            ? '✓ CONFIRM @ ' + mfFormatPrice(card.confirm.price)
            : pr.action === 'junk' ? 'JUNK'
              : pr.action === 'blocked' ? 'BID < MV — NO SELL'
              : (pr.price != null ? 'SELL @ ' + mfFormatPrice(pr.price) : 'SELL');
        }
        if (k === 'keep') {
          stamps[k].textContent = card.confirm ? '✕ CANCEL' : 'KEEP';
        }
        stamps[k].style.opacity = act === k
          ? String(Math.min(1, Math.max(Math.abs(dx), Math.abs(dy)) / MF_CARD_SWIPE_PX)) : '0';
      }
    };
    const reset = () => {
      el.style.transition = 'transform .25s ease';
      el.style.transform = '';
      setStamps(0, 0);
      setTimeout(() => { el.style.transition = ''; }, 260);
    };
    el.addEventListener('pointerdown', (e) => {
      if ((mfBusy && !card.confirm) || card.state !== 'open' || card.deckIndex !== mfDeckIdx) return;
      if (e.target.closest('.mf-card-actions button')) return;
      start = { id: e.pointerId, x: e.clientX, y: e.clientY, t: Date.now(),
        onCard: !!e.target.closest('.deckcard-container') };
      /* No pointer capture: swipe tracking stays simple; flip is
         DOM-forced on tap, nothing needs the page's handler. */
    });
    el.addEventListener('pointermove', (e) => {
      if (!start || e.pointerId !== start.id) return;
      /* Swipe works face-down too — deciding without flipping is fine. */
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      el.style.transform = 'translate(' + dx + 'px,' + (dy * 0.35) + 'px) rotate(' + (dx / 18) + 'deg)';
      setStamps(dx, dy);
    });
    el.addEventListener('pointerup', async (e) => {
      try {
      if (!start || e.pointerId !== start.id) return;
      const dx = e.clientX - start.x, dy = e.clientY - start.y, ms = Date.now() - start.t;
      const onCard = start.onCard;
      start = null;
      if ((mfBusy && !card.confirm) || card.state !== 'open') { reset(); return; }
      if (card.flipState === 'facedown' && !card.confirm && mfIsTap(dx, dy, ms)) {
        mfFlipCardUp(card, titleEl, statusEl, onCard);
        return;
      }
      const dir = mfSwipeDirection(dx, dy, ms);
      const act = mfSwipeAction(dir);
      if (!act) { reset(); return; }
      if (act === 'sell' && !card.confirm
        && mfSellPricing(card.info.mvNum, card.badge).action === 'junk') {
        /* No bid: swipe right junks (same as the Junk button). */
        el.style.transition = 'transform .3s ease, opacity .3s ease';
        el.style.transform = 'translate(120vw,6vh) rotate(18deg)';
        el.style.opacity = '0';
        setStamps(0, 0);
        await mfSleep(ultraLight ? 0 : 310);
        el.style.transition = ''; el.style.transform = ''; el.style.opacity = '';
        await mfJunkCard(card, cards, titleEl, statusEl);
        return;
      }
      if (card.confirm) {
        /* Second swipe in line: → confirms, ← cancels. Card stays
           put until the submit lands, then it's removed. */
        reset();
        if (act === 'sell') await mfSubmitSellConfirm(card, cards, titleEl, statusEl);
        else mfCancelSellConfirm(card, cards, titleEl, statusEl);
        return;
      }
      if (act === 'sell') {
        /* No fly-off: the Sell button itself becomes Confirm, right
           where his thumb already is. */
        reset();
        await mfSellTap(card, cards, titleEl, statusEl);
        return;
      }
      if (act === 'gift') {
        el.style.transition = 'transform .3s ease, opacity .3s ease';
        el.style.transform = 'translate(0,-120vh) rotate(-6deg)';
        el.style.opacity = '0';
        setStamps(0, 0);
        await mfSleep(ultraLight ? 0 : 310);
        el.style.transition = ''; el.style.transform = ''; el.style.opacity = '';
        await mfGiftCard(card, cards, titleEl, statusEl);
        return;
      }
      el.style.transition = 'transform .3s ease, opacity .3s ease';
      el.style.transform = 'translate(-120vw,6vh) rotate(-18deg)';
      el.style.opacity = '0';
      setStamps(0, 0);
      await mfSleep(ultraLight ? 0 : 310);
      mfKeepCard(card, cards, titleEl, statusEl);
      } catch (err) {
        el.style.transition = ''; el.style.transform = ''; el.style.opacity = '';
        mfHandleGuardedError('card swipe ' + card.info.name, err, statusEl);
      }
    });
    el.addEventListener('pointercancel', () => { start = null; reset(); });
    /* Click fallback: if pointer events get swallowed (iOS Safari /
       pointer capture), a plain click on the face-down card still
       flips it. flipState guards against double-firing. */
    el.addEventListener('click', (e) => {
      if (e.target.closest('.mf-card-actions button')) return;
      if (card.flipState === 'facedown' && !card.confirm && card.state === 'open'
        && card.deckIndex === mfDeckIdx) mfFlipCardUp(card, titleEl, statusEl,
          !!e.target.closest('.deckcard-container'));
    });
  }


  /* No-bid Junk : one tap, no confirm — click the card's
     real .deckcard-junk-button and let the page's own ajax junk do
     it. window.confirm is suppressed for the duration and any DOM
     confirmation is clicked through. Completion = container/junk
     button removed or disabled, or card content changed; 4s with
     no visible change = honest message, card stays, no auto-retry.
     Sequential: busy-lock held until the ajax settles. */
  /* API card command : prepare (X-Password) -> token +
     X-Pin -> execute. Password from ⚙ settings, sent only to
     nationstates.net. One manual action, sequential, no auto-retry.
     Returns {ok, message}. */
  function mfApiCreds(card) {
    const nation = mfCanonNationName(loggedNation || targetNation || '');
    const creds = loadCreds();
    let password = creds.shared || '';
    for (const k of Object.keys(creds.overrides || {})) {
      if (mfCanonNationName(k) === nation && creds.overrides[k]) {
        password = creds.overrides[k]; break;
      }
    }
    return { nation, password };
  }
  async function mfApiPost(params, headers, context) {
    const apiUrl = 'https://www.nationstates.net/cgi-bin/api.cgi?script='
      + encodeURIComponent(mfScriptId(loadCreds().main))
      + '&userclick=' + Date.now()
      + '&' + new URLSearchParams(params).toString();
    mfLastFetchAt = Date.now();
    mfBeginRequestLock(); /* API request sent now, no fixed delay */
    try {
      const res = await fetch(apiUrl, { method: 'POST', credentials: 'same-origin',
        headers: Object.assign({ 'Content-Type': 'application/x-www-form-urlencoded' }, headers),
        body: new URLSearchParams(params).toString() });
      return { status: res.status, text: await res.text(),
        pin: res.headers.get('X-Pin') };
    } catch (e) {
      throw mfLabelRequestError(context || 'API request', e);
    } finally {
      mfEndRequestLock(); /* response returned (or errored): unlock now */
    }
  }
  /* API command step 1: prepare -> {token, pin}. Gift/junk run
     prepare+execute from the one tap; sell keeps its two taps. */
  async function mfApiPrepare(command, card, extra) {
    const { nation, password } = mfApiCreds(card);
    if (!password) return { ok: false, message: 'no password saved in ⚙ settings' };
    if (!card.info.cardId || !card.info.season) {
      return { ok: false, message: 'card id/season not found on card' };
    }
    try {
      const prep = await mfApiPost(mfApiCommandParams(command, nation,
        card.info.cardId, card.info.season, extra, 'prepare'),
        { 'X-Password': password },
        command + ' prepare for ' + card.info.name + ' (' + nation + ')');
      const token = mfParseApiSuccess(prep.text);
      if (prep.status !== 200 || !token || !prep.pin) {
        return { ok: false, message: mfApiFailureMessage('prepare',
          prep.status, prep.text,
          !token ? 'no token in API response' : 'no X-Pin header') };
      }
      return { ok: true, token, pin: prep.pin, message: '' };
    } catch (e) { return { ok: false, message: e.message }; }
  }
  /* API command step 2: execute with the prepared token + X-Pin. */
  async function mfApiExecute(command, card, extra, prep) {
    const { nation } = mfApiCreds(card);
    try {
      const exec = await mfApiPost(mfApiCommandParams(command, nation,
        card.info.cardId, card.info.season, extra, 'execute', prep.token),
        { 'X-Pin': prep.pin },
        command + ' execute for ' + card.info.name + ' (' + nation + ')');
      if (exec.status !== 200 || mfParseApiSuccess(exec.text) == null) {
        return { ok: false, message: mfApiFailureMessage('execute',
          exec.status, exec.text, 'no SUCCESS in API response') };
      }
      return { ok: true, message: '' };
    } catch (e) {
      return { ok: false, message: e.message
        + (mfIsLoadFailed(e)
          ? ' — execute may have landed; verify the card before retrying'
          : '') };
    }
  }
  /* Manual junk/gift: prepare+execute in the one tap, as before. */
  async function mfApiCardCommand(command, card, extra) {
    const prep = await mfApiPrepare(command, card, extra);
    if (!prep.ok) return prep;
    return mfApiExecute(command, card, extra, prep);
  }

  /* Junk via API first ; fallback to page ajax junk. */
  async function mfJunkCard(card, cards, titleEl, statusEl) {
    if (mfBusy || card.state !== 'open' || card.confirm) return false;
    const creds = loadCreds();
    const nation = loggedNation || targetNation || '';
    const hasPw = !!(creds.overrides[nation] || creds.shared);
    if (mfJunkRoute(hasPw, card.info.cardId, card.info.season) === 'api') {
      mfSetBusy(cards, true);
      statusEl.textContent = 'Junking ' + card.info.name + ' via API…';
      const r = await mfApiCardCommand('junkcard', card, {});
      if (r.ok) {
        statusEl.textContent = 'Junked ' + card.info.name + ' via API — next card ready.';
        mfVibrate(20);
        mfMarkCard(card, cards, titleEl, 'junked', 'Junked (API)');
        return true;
      }
      mfSetBusy(cards, false);
      statusEl.textContent = 'API junk failed (' + r.message
        + ') — falling back to page junk button…';
    }
    return mfPageJunkCard(card, cards, titleEl, statusEl);
  }

  /* Gift to main via API giftcard (fee = junk value). */
  async function mfGiftCard(card, cards, titleEl, statusEl) {
    if (mfBusy || card.state !== 'open' || card.confirm) return false;
    const gs = mfGiftButtonState(mainNation, loggedNation || targetNation);
    if (!gs.enabled) {
      statusEl.textContent = gs.reason === 'already-main'
        ? 'Already on your main — Keep or Sell.'
        : 'Set your main nation in sheet Setup / ⚙ to gift.';
      return false;
    }
    mfTap('gift');
    mfSetBusy(cards, true);
    statusEl.textContent = 'Gifting ' + card.info.name + ' to '
      + mainNation.replace(/_/g, ' ') + '…';
    const r = await mfApiCardCommand('giftcard', card, { to: mainNation });
    if (r.ok) {
      statusEl.textContent = 'Gifted ' + card.info.name + ' to '
        + mainNation.replace(/_/g, ' ') + ' — next card ready.';
      mfVibrate([25, 40, 25]);
      mfMarkCard(card, cards, titleEl, 'gifted',
        'Gifted → ' + mainNation.replace(/_/g, ' '));
      return true;
    }
    mfSetBusy(cards, false);
    statusEl.textContent = 'Gift failed (' + r.message
      + ') — card stays, nothing auto-retried.';
    return false;
  }

  async function mfPageJunkCard(card, cards, titleEl, statusEl) {
    if (mfBusy || card.state !== 'open' || card.confirm) return false;
    const junkBtn = card.container.querySelector('.deckcard-junk-button')
      || card.info.junkBtn;
    if (!junkBtn) {
      statusEl.textContent = 'No junk button found on ' + card.info.name +
        ' — Keep it, or junk it on the deck page.';
      return false;
    }
    mfSetBusy(cards, true);
    statusEl.textContent = 'Junking ' + card.info.name + '…';
    const before = {
      cls: card.container.className || '',
      text: (card.container.textContent || '').length,
    };
    const origConfirm = window.confirm;
    window.confirm = () => true;
    let done = false;
    const clickedDlgBtns = new Set();
    try {
      junkBtn.click(); /* page ajax dispatched */
      /* Exempt junkBtn from the lock's disabling (v3.50.0): the
         settle check below must never read OUR OWN lock as the
         page confirming the junk. Before this, mfLockBar disabled
         .deckcard-junk-button and the first poll saw
         junkBtn.disabled, declared "Junked" and unlocked ~120ms
         in — while the ajax was still in flight, and even if it
         went on to fail. Pointer-events off stops a second direct
         tap without touching disabled state. */
      try { junkBtn.style.pointerEvents = 'none'; } catch (e) {}
      mfLockBar('Junking…', { except: junkBtn });
      const deadline = Date.now() + 4000;
      while (Date.now() < deadline) {
        await mfSleep(120);
        /* DOM confirmation dialog: click its confirm/junk/yes button. */
        const dlgBtn = Array.from(document.querySelectorAll(
          'button, input[type="submit"], input[type="button"]'))
          .find(b => !b.closest('#mf-pack-panel, #mf-pack-cards')
            && b.id !== 'mf-primary' && b.id !== 'mf-pack'
            && b.offsetParent !== null
            && /^(confirm|junk|yes|ok)\b/i.test((b.textContent || b.value || '').trim()));
        if (dlgBtn && !clickedDlgBtns.has(dlgBtn)) {
          clickedDlgBtns.add(dlgBtn); /* one click per dialog button */
          dlgBtn.disabled = false; dlgBtn.click(); continue;
        }
        /* Settled = the PAGE changed the card. junkBtn.disabled is
           deliberately NOT a signal: our lock disables page
           controls, so it proves nothing about the junk (v3.50.0). */
        if (!document.contains(card.container)
          || !document.contains(junkBtn)
          || (card.container.className || '') !== before.cls
          || (card.container.textContent || '').length !== before.text) {
          done = true; break;
        }
      }
    } catch (e) { /* fall through to no-change message */ }
    window.confirm = origConfirm;
    mfUnlockBar(); /* ajax settled (or timed out): unlock now */
    if (done) {
      statusEl.textContent = 'Junked ' + card.info.name + ' — next card ready.';
      mfVibrate(20);
      mfMarkCard(card, cards, titleEl, 'junked', 'Junked ');
      return true;
    }
    try { junkBtn.style.pointerEvents = ''; } catch (e) {}
    statusEl.textContent = 'Junk showed no change for ' + card.info.name +
      ' — it may not have junked. Nothing auto-retried; tap Junk again or Keep.';
    mfSetBusy(cards, false);
    return false;
  }

  /* Sell tap = preparation only: fetch the auction page FRESH for the
     current bid + localid, price = the fresh bid price, then the SAME
     button becomes ✓ Confirm @ price (Keep becomes ✕ Cancel).
     No bid badge -> Junk instead (mfJunkCard). Bid below MV never
     sells (button disabled; swipe guarded here too). Fresh bid gone ->
     button reverts to Junk; fresh bid below MV aborts with no Confirm.
     Submit only on Confirm, with that localid.
     Fetch failure reverts the button to plain Sell. */
  async function mfSellTap(card, cards, titleEl, statusEl) {
    if (card.confirm) return mfSubmitSellConfirm(card, cards, titleEl, statusEl);
    if (mfBusy || card.state !== 'open') return;
    const prePricing = mfSellPricing(card.info.mvNum, card.badge);
    if (prePricing.action === 'junk') {
      return mfJunkCard(card, cards, titleEl, statusEl);
    }
    if (prePricing.action === 'blocked') {
      statusEl.textContent = 'Bid below MV for ' + card.info.name
        + ' — never sell. Keep or Gift instead.';
      mfRenderSellButton(card);
      return;
    }
    if (!card.auctionUrl) return;
    mfTap('sellFetch');
    card.sellPhase = mfSellFlowTransition(card.sellPhase, 'sell');
    mfSetBusy(cards, true);
    statusEl.textContent = 'Fetching current bid + localid for ' + card.info.name + '…';
    let form, freshBid;
    try {
      const { status, text } = await mfSpacedFetch(mfIdentified(card.auctionUrl), null,
        'sell fetch for ' + card.info.name + ' (' + (loggedNation || targetNation || '') + ')');
      if (status >= 400) throw new Error('HTTP ' + status);
      freshBid = mfHighestBidFromHtml(text);
      form = mfExtractSellForm(text);
    } catch (e) {
      statusEl.textContent = 'Could not fetch auction page for ' + card.info.name +
        ' (' + e.message + ') — tap Sell to re-fetch.';
      card.sellPhase = mfSellFlowTransition(card.sellPhase, 'fetch-failed');
      mfSetBusy(cards, false);
      return;
    }
    card.badge = freshBid == null
      ? { kind: 'none', amount: null, source: 'auction-fetch' }
      : { kind: 'amount', amount: freshBid, source: 'auction-fetch' };
    mfRefreshCardFace(card);
    mfRenderSellButton(card);
    const pricing = mfSellPricing(card.info.mvNum, card.badge, freshBid);
    if (!pricing.canSell || pricing.price == null) {
      /* Fresh bid below MV: abort, nothing submits, no Confirm.
         Bid vanished since the badge: button is now Junk. */
      statusEl.textContent = pricing.belowMv
        ? 'Fresh bid ' + mfFormatPrice(pricing.bid) + ' is below MV '
          + mfFormatPrice(pricing.mv) + ' for ' + card.info.name
          + ' — sale aborted, nothing submitted. Keep or Gift instead.'
        : 'Bid gone for ' + card.info.name + ' — tap Junk or Keep.';
      card.sellPhase = mfSellFlowTransition(card.sellPhase, 'fetch-failed');
      mfSetBusy(cards, false);
      mfRenderSellButton(card);
      return;
    }
    if (!form || !form.localid) {
      statusEl.textContent = 'No sell form/localid found for ' + card.info.name +
        ' — tap Sell to re-fetch.';
      card.sellPhase = mfSellFlowTransition(card.sellPhase, 'fetch-failed');
      mfSetBusy(cards, false);
      return;
    }
    statusEl.textContent = '';
    mfEnterSellConfirm(card, cards, titleEl, statusEl, form, pricing);
  }

  /* Inline confirm : Sell button -> ✓ Confirm @ price in the
     same spot/size, Keep -> ✕ Cancel, breakdown on the card above
     the buttons. Primary/pack thumb buttons are untouched. */
  function mfEnterSellConfirm(card, cards, titleEl, statusEl, form, pricing) {
    card.sellPhase = mfSellFlowTransition(card.sellPhase, 'fetched');
    card.confirm = { form, pricing, price: pricing.price };
    card.submitting = false;
    card.noteEl.textContent = '';
    card.noteEl.classList.remove('mf-confirm-note');
    statusEl.textContent = '';
    mfSetBusy(cards, true, { bar: false }); /* locks other cards; this pair + bar stay live */
  }
  function mfCancelSellConfirm(card, cards, titleEl, statusEl) {
    if (!card.confirm || card.submitting) return;
    card.sellPhase = mfSellFlowTransition(card.sellPhase, 'cancel');
    card.confirm = null;
    card.noteEl.textContent = '';
    card.noteEl.classList.remove('mf-confirm-note');
    statusEl.textContent = 'Sale cancelled — ' + card.info.name + ' stays. Keep or Sell.';
    mfSetBusy(cards, false);
  }
  async function mfSubmitSellConfirm(card, cards, titleEl, statusEl) {
    if (!card.confirm || card.submitting || card.state !== 'open') return;
    mfTap('sellConfirm');
    const { form, pricing, price } = card.confirm;
    card.sellPhase = mfSellFlowTransition(card.sellPhase, 'confirm');
    card.submitting = true;
    mfRenderSellButton(card);
    statusEl.textContent = 'Selling ' + card.info.name + ' @ ' + mfFormatPrice(price) + '…';
    try {
      const action = mfIdentified(new URL(form.action || card.auctionUrl, location.href).href);
      const fields = mfAssembleSellFields(form, price);
      const { status, text } = await mfSpacedFetch(action, {
        method: form.method || 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(fields).toString(),
      }, 'sell submit for ' + card.info.name + ' (' + (loggedNation || targetNation || '') + ')');
      const state = mfSellResponseState(text, status);
      card.submitting = false;
      if (state === 'sold' || state === 'placed' || state === 'unknown') {
        card.sellPhase = mfSellFlowTransition(card.sellPhase, 'submitted');
        card.sellPrice = price;
        if (state === 'sold') {
          statusEl.textContent = 'Sold ' + card.info.name + ' @ ' + mfFormatPrice(price)
            + ' — next card ready.';
          mfVibrate([30, 40, 60]);
          mfMarkCard(card, cards, titleEl, 'sold', 'Sold @ ' + mfFormatPrice(price));
        } else if (state === 'placed') {
          statusEl.textContent = 'Ask placed @ ' + mfFormatPrice(price) + ' — '
            + pricing.note + '. Next card ready.';
          mfMarkCard(card, cards, titleEl, 'placed', 'Ask placed @ ' + mfFormatPrice(price));
        } else {
          statusEl.textContent = 'Sell submitted but result unclear — verify on the card page before trying again.';
          mfMarkCard(card, cards, titleEl, 'pending', 'Sell submitted — verify');
        }
      } else {
        /* Rejected: revert to plain Sell, card stays, no auto-retry. */
        card.sellPhase = mfSellFlowTransition(card.sellPhase, 'submit-failed');
        card.confirm = null;
        card.noteEl.textContent = '';
        card.noteEl.classList.remove('mf-confirm-note');
        statusEl.textContent = 'Sell rejected (stale localid / security). '
          + 'Nothing auto-retried — tap Sell to re-fetch price + localid.';
        mfSetBusy(cards, false);
      }
    } catch (e) {
      card.submitting = false;
      card.sellPhase = mfSellFlowTransition(card.sellPhase, 'submitted');
      statusEl.textContent = 'Sell submit failed (' + e.message
        + ') — result unknown, verify before retrying. Nothing auto-retried.';
      mfMarkCard(card, cards, titleEl, 'pending', 'Sell unknown — verify');
    }
  }



  /* ===== inline-sell mode =====
     Big bottom bar drives everything: for each actionable card
     (value desc, thresholds from sellCfg, gift beats sell) a sale
     is two taps (fetch localid, submit); a gift is ONE tap — the
     pulled card is shown face-up, one tap runs API prepare+execute.
     Non-actionable cards are skipped
     in labeling (left in deck, counted skipped). Small top-left
     escapes: Skip card / Manual processing. Results pass back in
     the return URL (mfResults). */

  function mfResultsFromCards(cards) {
    const sum = mfPackTotals(cards || []);
    return { sold: sum.sold, gifted: sum.gifted, kept: sum.kept,
      junked: sum.junked, placed: sum.placed, skipped: sum.skipped || 0,
      soldTotal: sum.soldTotal };
  }
  function mfFoldResults() {
    if (!mfPackCards.length) return;
    const cur = mfResultsFromCards(mfPackCards);
    if (!mfSessionResults) { mfSessionResults = cur; return; }
    for (const k of Object.keys(cur)) mfSessionResults[k] =
      (mfSessionResults[k] || 0) + cur[k];
  }
  function mfCurrentResults() {
    const cur = mfResultsFromCards(mfPackCards);
    if (!mfSessionResults) return cur;
    const out = Object.assign({}, mfSessionResults);
    for (const k of Object.keys(cur)) out[k] = (out[k] || 0) + cur[k];
    return out;
  }
  function mfDecisionFor(card) {
    return mfInlineSellDecision(
      { rarity: card.info.rarity, mv: card.info.mvNum, badge: card.badge },
      sellCfg);
  }
  function mfInitSellMode(cards, panel, grid, titleEl, statusEl) {
    mfSellModeActive = true;
    grid.classList.add('mf-sellmode');
    mfSellState = { cards, panel, grid, titleEl, statusEl, idx: 0,
      phase: 'idle', pending: null, decision: null };
    mfSellModeRender();
  }
  function mfSellModeCurrent() {
    const st = mfSellState; if (!st) return null;
    while (st.idx < st.cards.length) {
      const card = st.cards[st.idx];
      if (card.state !== 'open') { st.idx++; continue; }
      const d = mfDecisionFor(card);
      if (d.action === 'skip') {
        card.state = mfNextCardState(card.state, 'skip');
        card.noteEl.textContent = 'Skipped (' + d.reason + ') — left in deck';
        card.row.remove();
        st.idx++; continue;
      }
      st.decision = d;
      return card;
    }
    st.decision = null;
    return null;
  }
  function mfSellModeShowCard(card) {
    const st = mfSellState;
    st.cards.forEach(c => {
      c.row.classList.toggle('mf-deck-current', c === card);
      c.row.classList.toggle('mf-deck-hidden', c !== card);
      c.row.classList.remove('mf-deck-next');
    });
    if (card) {
      card.row.style.transform = ''; card.row.style.opacity = '';
      mfRefreshCardFace(card); mfRenderSellButton(card);
      /* Shown for selling: auto-flip face-up right away (once). */
      mfScheduleAutoFlip(card, st.titleEl, st.statusEl, 150);
    }
  }
  function mfSellModeRender() {
    const st = mfSellState; if (!st) return;
    const card = mfSellModeCurrent();
    mfUpdatePackTitle(st.cards, st.titleEl);
    if (!card) {
      mfSellModeActive = false;
      hideEscape();
      const manual = document.getElementById('mf-manual');
      if (manual) manual.style.display = 'none';
      const sum = mfPackTotals(st.cards);
      st.titleEl.textContent = 'Inline sell done';
      st.statusEl.textContent = '';
      let nextCtrl = null;
      try {
        nextCtrl = targetNation && !openingBusy ? findOpenPackControl() : null;
      } catch (e) { nextCtrl = null; }
      if (nextCtrl) {
        revealRealOpenButton(nextCtrl.el);
        showPrimary(mfOneButtonLabel('open-next-pack'), 'mf-packgold',
          () => clickRealOpenButton(targetNation));
        showBackEscape();
      } else {
        showNextOrBack(); /* last actionable card done (incl. gifted) */
      }
        return;
    }
    mfSellModeShowCard(card);
    const d = st.decision;
    const left = st.cards.filter(c => c.state === 'open').length;
    st.titleEl.textContent = 'Inline sell — ' + left + ' to go · '
      + card.info.name + (card.info.rarity ? ' (' + card.info.rarity + ')' : '');
    if (st.phase === 'confirm-sell' && st.pending) {
      showPrimary('✓ Confirm sell @ ' + mfFormatPrice(st.pending.price),
        'mf-packgold', () => mfSellModeTap());
      showEscape('✕ Cancel sale', () => mfSellModeCancel());
    } else if (st.phase === 'fetching' || st.phase === 'submitting') {
      /* Not locked yet: the request locks the bar when it is
         actually dispatched; mfBusy stops a double-tap meanwhile. */
      showPrimary(st.phase === 'fetching' ? 'Fetching…' : 'Submitting…',
        'mf-packgold', () => {}, { transient: true });
      showBackEscape();
    } else if (d.action === 'gift') {
      const gs = mfGiftButtonState(mainNation, loggedNation || targetNation);
      st.statusEl.textContent = gs.enabled ? ''
        : 'Gift rule hit but ' + (gs.reason === 'already-main'
          ? 'already on main' : 'no main set') + ' — Skip or Manual.';
      showPrimary('Gift ' + card.info.name + ' → '
        + (mainNation || 'main').replace(/_/g, ' '),
        'mf-packgold', () => mfSellModeTap());
      showEscape('Skip card', () => mfSellModeSkip());
    } else {
      st.statusEl.textContent = ''; /* rarity/value line on the card says it */
      showPrimary('Sell ' + card.info.name + ' @ '
        + (d.price != null ? mfFormatPrice(d.price) : '?') + ' — tap to fetch',
        'mf-go', () => mfSellModeTap());
      showEscape('Skip card', () => mfSellModeSkip());
    }
    mfSellModeManualBtn();
  }
  function mfSellModeManualBtn() {
    let btn = document.getElementById('mf-manual');
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button'; btn.id = 'mf-manual'; btn.className = 'mf-escape';
      btn.style.top = 'calc(72px + env(safe-area-inset-top))';
      btn.textContent = 'Manual processing';
      btn.addEventListener('click', mfSellModeExitManual);
      document.body.appendChild(btn);
    }
    btn.style.display = mfSellModeActive ? '' : 'none';
  }
  function mfSellModeExitManual() {
    if (!mfEscapeGuard()) return;
    const st = mfSellState; if (!st || mfBusy) return;
    mfSellModeActive = false; st.phase = 'idle'; st.pending = null;
    st.grid.classList.remove('mf-sellmode');
    st.cards.forEach(c => {
      c.row.classList.remove('mf-deck-hidden', 'mf-deck-current', 'mf-deck-next');
      mfRenderSellButton(c);
    });
    hideEscape();
    const manual = document.getElementById('mf-manual');
    if (manual) manual.style.display = 'none';
    st.statusEl.textContent = '';
    if (autoFlip) mfAutoFlipCards(st.cards, st.titleEl, st.statusEl);
    showPrimary('⬅ Back to queue', 'mf-back', backButton(returnUrl, itemId).fn);
    mfUpdatePackTitle(st.cards, st.titleEl);
  }
  function mfEscapeGuard() {
    const now = Date.now();
    if (now < mfEscapeLockUntil) return false;
    mfEscapeLockUntil = now + 600;
    return true;
  }
  function mfSellModeSkip() {
    if (!mfEscapeGuard()) return;
    const st = mfSellState; if (!st || mfBusy) return;
    const card = st.cards[st.idx];
    if (card && card.state === 'open') {
      card.state = mfNextCardState(card.state, 'skip');
      card.row.remove();
      st.statusEl.textContent = '';
    }
    st.phase = 'idle'; st.pending = null;
    mfSellModeRender();
  }
  function mfSellModeCancel() {
    if (!mfEscapeGuard()) return;
    const st = mfSellState; if (!st || mfBusy) return;
    st.phase = 'idle'; st.pending = null;
    st.statusEl.textContent = '';
    mfSellModeRender();
  }
  async function mfSellModeTap() {
    const st = mfSellState; if (!st || mfBusy) return;
    const card = st.cards[st.idx];
    if (!card || card.state !== 'open') { mfSellModeRender(); return; }
    if (st.phase === 'confirm-sell') return mfSellModeSubmitSell(card);
    if (st.phase !== 'idle') return;
    const d = mfDecisionFor(card); st.decision = d;
    if (d.action === 'gift') {
      const gs = mfGiftButtonState(mainNation, loggedNation || targetNation);
      if (!gs.enabled) {
        st.statusEl.textContent = gs.reason === 'already-main'
          ? 'Already on main — Skip or Manual.' : 'Set main nation to gift.';
        mfSellModeRender(); /* error state: unlock for retry/skip */
        return;
      }
      /* One tap gifts: API prepare+execute run sequentially from
         this tap, no confirm step. Card stays shown until done. */
      mfTap('gift');
      st.phase = 'submitting'; mfSetBusy(st.cards, true);
      st.statusEl.textContent = 'Gifting ' + card.info.name + ' to '
        + mainNation.replace(/_/g, ' ') + ' via API…';
      mfSellModeRender();
      const r = await mfApiCardCommand('giftcard', card, { to: mainNation });
      st.pending = null; st.phase = 'idle';
      if (r.ok) {
        st.statusEl.textContent = 'Gifted ' + card.info.name + ' ✓ to '
          + mainNation.replace(/_/g, ' ') + ' — next.';
        mfVibrate([25, 40, 25]);
        mfMarkCard(card, st.cards, st.titleEl, 'gifted',
          'Gifted → ' + mainNation.replace(/_/g, ' '));
      } else {
        st.statusEl.textContent = 'Gift failed (' + r.message
          + ') — card stays; tap to retry, Skip, or Manual. '
          + 'Nothing auto-retried.';
        mfSetBusy(st.cards, false); mfSellModeRender();
      }
      return;
    }
    if (d.action !== 'sell' || !card.auctionUrl) { mfSellModeRender(); return; }
    mfTap('sellFetch');
    st.phase = 'fetching'; mfSetBusy(st.cards, true); mfSellModeRender();
    let form, freshBid;
    try {
      const { status, text } = await mfSpacedFetch(mfIdentified(card.auctionUrl), null,
        'sell fetch for ' + card.info.name + ' (' + (loggedNation || targetNation || '') + ')');
      if (status >= 400) throw new Error('HTTP ' + status);
      freshBid = mfHighestBidFromHtml(text);
      form = mfExtractSellForm(text);
    } catch (e) {
      mfSetBusy(st.cards, false); st.phase = 'idle';
      st.statusEl.textContent = 'Fetch failed for ' + card.info.name
        + ' (' + e.message + ') — card stays, tap to re-fetch. '
        + 'Nothing auto-retried.';
      mfSellModeRender(); return;
    }
    mfSetBusy(st.cards, false);
    card.badge = freshBid == null
      ? { kind: 'none', amount: null, source: 'auction-fetch' }
      : { kind: 'amount', amount: freshBid, source: 'auction-fetch' };
    const fresh = mfDecisionFor(card);
    if (fresh.action !== 'sell') {
      /* Fresh bid dropped (e.g. below MV): abort the sale, nothing
         submits, re-evaluate — gift rule offered, else skipped. */
      st.phase = 'idle';
      mfRenderSellButton(card); mfSellModeRender();
      const freshBelowMv = fresh.mv != null && fresh.bid != null
        && fresh.bid < fresh.mv;
      const abortNote = freshBelowMv
        ? 'Fresh bid ' + mfFormatPrice(fresh.bid) + ' is below MV '
          + mfFormatPrice(fresh.mv) + ' — sale aborted, nothing submitted. '
          + (fresh.action === 'gift' ? 'Gift rule applies instead. '
            : 'Card skipped (left in deck). ')
        : 'Fresh bid no longer meets the sell rule (' + fresh.reason + '). ';
      st.statusEl.textContent = abortNote + st.statusEl.textContent;
      return;
    }
    if (!form || !form.localid) {
      st.phase = 'idle';
      st.statusEl.textContent = 'No sell form/localid found — tap to re-fetch.';
      mfSellModeRender(); return;
    }
    const pricing = mfSellPricing(card.info.mvNum, card.badge, freshBid);
    st.pending = { form, pricing, price: pricing.price };
    st.phase = 'confirm-sell';
    st.statusEl.textContent = '';
    mfSellModeRender();
  }
  async function mfSellModeSubmitSell(card) {
    mfTap('sellConfirm');
    const st = mfSellState; const { form, pricing, price } = st.pending;
    st.phase = 'submitting'; card.submitting = true;
    mfSetBusy(st.cards, true); mfSellModeRender();
    try {
      const action = mfIdentified(new URL(form.action || card.auctionUrl, location.href).href);
      const fields = mfAssembleSellFields(form, price);
      const { status, text } = await mfSpacedFetch(action, {
        method: form.method || 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(fields).toString(),
      }, 'sell submit for ' + card.info.name + ' (' + (loggedNation || targetNation || '') + ')');
      const state = mfSellResponseState(text, status);
      card.submitting = false; st.pending = null; st.phase = 'idle';
      if (state === 'sold' || state === 'placed' || state === 'unknown') {
        card.sellPrice = price;
        st.statusEl.textContent = state === 'sold'
          ? 'Sold ' + card.info.name + ' @ ' + mfFormatPrice(price) + ' — next.'
          : state === 'placed'
            ? 'Ask placed @ ' + mfFormatPrice(price) + ' — ' + pricing.note
            : 'Submitted, result unclear — verify on card page.';
        mfMarkCard(card, st.cards, st.titleEl,
          state === 'sold' ? 'sold' : state,
          (state === 'sold' ? 'Sold @ ' : 'Ask @ ') + mfFormatPrice(price));
      } else {
        st.statusEl.textContent = 'Sell rejected (stale localid/security) — '
          + 'tap to re-fetch. Nothing auto-retried.';
        mfSetBusy(st.cards, false); mfSellModeRender();
      }
    } catch (e) {
      card.submitting = false; st.pending = null; st.phase = 'idle';
      card.sellPrice = price;
      st.statusEl.textContent = 'Submit failed (' + e.message
        + ') — result unknown, verify. Nothing auto-retried.';
      mfMarkCard(card, st.cards, st.titleEl, 'pending', 'Sell unknown — verify');
    }
  }
  /* Panel shell, shared by pack processing and the no-open-button
     diagnostics. Opening itself never fetches anything — see
     clickRealOpenButton. */
  function ensurePackPanel() {
    let panel = document.getElementById('mf-pack-panel');
    if (!panel) {
      panel = document.createElement('div');
      panel.id = 'mf-pack-panel';
      panel.innerHTML = '<div class="mf-pack-title">Pack</div>' +
        '<div class="mf-pack-status"></div><div class="mf-pack-diag"></div>';
      document.body.insertBefore(panel, document.body.firstChild);
      document.body.classList.add('mf-packmode');
    } else if (!panel.querySelector('.mf-pack-diag')) {
      const d = document.createElement('div');
      d.className = 'mf-pack-diag';
      panel.appendChild(d);
    }
    return panel;
  }

  function showLogin(nation) {
    /* The login submit IS the bar here; drop the loading bar so
       there is exactly one #mf-primary. */
    if (primaryBtn) { primaryBtn.remove(); primaryBtn = null; }
    /* Clear any stale lock/grace: nothing dispatched on this page
       yet, so the login tap must go through (v3.48.0). */
    mfBarLocked = false; mfClearLockWatchdog();
    mfMotionGraceUntil = 0; mfMotionOverlayVisible = false;
    /* Disable every other submit so a stray tap can't fire a second
       restricted action (simultaneity rule). */
    document.querySelectorAll('form input[type="submit"], form button').forEach(el => { el.disabled = true; });

    const creds = loadCreds();
    const password = creds.overrides[nation] || creds.shared || '';

    const wrap = document.createElement('div');
    wrap.id = 'mf-login';
    const title = document.createElement('div');
    title.className = 'mf-login-title';
    title.textContent = 'Log in as ' + nation.replace(/_/g, ' ');
    wrap.appendChild(title);
    const loginStatus = document.createElement('p');
    loginStatus.id = 'mf-login-status';
    loginStatus.style.cssText = 'text-align:center;color:#e8d9ae;'
      + 'font-size:16px;min-height:22px;margin:0 0 12px';
    wrap.appendChild(loginStatus);
    mfBarTapFeedback = (reason) => {
      loginStatus.textContent = 'Tap not sent: ' + reason
        + ' — tap Log in again.';
    };

    if (!password) {
      const note = document.createElement('p');
      note.textContent = 'No password saved yet. Tap ⚙ Settings (top-right), enter your shared puppet password — it lives only on this phone — enter the same password in the sheet too, for its API queue — then come back.';
      wrap.appendChild(note);
      document.body.appendChild(wrap);
      mfRenderProgress();
      if (window.mfMotionOverlaySync) window.mfMotionOverlaySync();
      showPrimary('⚙ Settings', 'mf-go', showSettings);
      showBackEscape();
      return;
    }

    /* Build the login form exactly like SCS does, but the submit is the
       giant button itself — your tap is the restricted action. */
    const form = document.createElement('form');
    form.method = 'POST';
    const sep = url.search ? '&' : '?';
    const main = creds.main || 'unknown';
    form.action = url.href + sep + 'script='
      + encodeURIComponent(mfScriptId(main)) + '&userclick=' + Date.now()
      + (ultraLight ? '&template=none' : '');
    form.innerHTML =
      (ultraLight ? '<input type="hidden" name="template" value="none">' : '') +
      '<input type="hidden" name="logging_in" value="1">' +
      '<input type="hidden" name="nation" value="">' +
      '<input type="hidden" name="password" value="">' +
      '<label class="mf-auto"><input type="checkbox" name="autologin" value="yes" checked> stay logged in</label>';
    form.querySelector('[name=nation]').value = nation;
    form.querySelector('[name=password]').value = password;

    /* The submit IS the fixed bottom proceed bar — same spot as
       Next/Answer/Back everywhere else. Your tap submits the login. */
    const submit = document.createElement('button');
    submit.type = 'submit';
    submit.id = 'mf-primary';
    submit.className = 'mf-go';
    submit.textContent = 'Log in as ' + nation.replace(/_/g, ' ');
    const tapTag = document.createElement('span');
    tapTag.className = 'mf-inlinesell-tag mf-tap-tag';
    tapTag.textContent = mfTapTagText();
    submit.appendChild(tapTag);
    mfLoginSubmit = submit;
    mfCurrentBar = 'login';
    primaryFn = null; primaryActionable = false; primaryLabel = '';
    submit.dataset.mfPrevLabel = submit.textContent;
    /* Count the login tap once, on the form submit it fires
       (tap and swipe-up both land here exactly once). The lock
       starts here — submit fired = request dispatched — never on
       the tap before it. Spent flag stops a double submit. */
    form.addEventListener('submit', (e) => {
      if (form.dataset.mfLoginSpent) {
        e.preventDefault();
        loginStatus.textContent = 'Login already sent — waiting for '
          + 'the page to return. If nothing loads, reload and retry.';
        return;
      }
      loginStatus.textContent = 'Logging in as '
        + nation.replace(/_/g, ' ') + '…';
      form.action = mfStampIdentified(form.action, main);
      form.dataset.mfLoginSpent = '1';
      mfTap('login', nation);
      mfBarLocked = true;
      mfArmLockWatchdog(false);
      submit.disabled = true;
      submit.classList.add('mf-locked');
      submit.textContent = 'Logging in…';
      const tag2 = document.createElement('span');
      tag2.className = 'mf-inlinesell-tag mf-tap-tag';
      tag2.textContent = mfTapTagText();
      submit.appendChild(tag2);
    });
    attachSwipe(submit, () => {
      if (form.requestSubmit) form.requestSubmit(submit);
      else submit.click();
    }, false);
    submit.disabled = false;
    form.appendChild(submit);
    wrap.appendChild(form);
    document.body.appendChild(wrap);
    mfRenderProgress();
    /* Hide the motion overlay under the login screen right away;
       it returns after login if shake is still unarmed. */
    if (window.mfMotionOverlaySync) window.mfMotionOverlaySync();
    showBackEscape();
    showGear();
  }

  /* ---- credential storage: GM_* when the manager supports it
         synchronously (Tampermonkey/Violentmonkey; iOS Userscripts support
         varies), localStorage on the NS origin as the always-works base. ---- */
  function gmGet(k) {
    try {
      if (typeof GM_getValue === 'function') {
        const v = GM_getValue(k, null);
        if (v && typeof v.then === 'function') return null; /* async variant: skip */
        return v;
      }
    } catch (e) { /* fall through */ }
    return null;
  }
  function gmSet(k, v) {
    try {
      if (typeof GM_setValue === 'function') {
        const r = GM_setValue(k, v);
        if (r && typeof r.catch === 'function') r.catch(() => {});
      }
    } catch (e) { /* localStorage copy still saved */ }
  }
  function mfStorageBackend() {
    const gm = typeof GM_getValue === 'function' && typeof GM_setValue === 'function';
    let ls = false;
    try { localStorage.setItem('mf_probe', '1'); localStorage.removeItem('mf_probe'); ls = true; }
    catch (e) { /* blocked */ }
    return (gm ? 'GM+localStorage' : 'localStorage') + (ls ? '' : ' (localStorage BLOCKED)');
  }
  /* Write BOTH backends, timestamp-wrapped; return true only if the
     localStorage copy reads back identical (GM may flush async). */
  function mfStoreBoth(key, data) {
    const raw = mfWrapStored(data, Date.now());
    gmSet(key, raw);
    try {
      localStorage.setItem(key, raw);
      return localStorage.getItem(key) === raw;
    } catch (e) { return false; }
  }
  function loadCreds() {
    let c = { main: '', shared: '', overrides: {} };
    const data = mfPickStored(gmGet('mf_creds'), safeLs('mf_creds'));
    if (data && typeof data === 'object') c = Object.assign(c, data);
    if (!c.overrides || typeof c.overrides !== 'object') c.overrides = {};
    return c;
  }
  function saveCreds(c) { return mfStoreBoth('mf_creds', c); }

  function loadPrefs() {
    let p = { inlinePacks: true, swipeDeck: true, sellMode: false, sellCfg: null, autoFlip: true, autoFlipTs: 0, ultraLight: false, ultraLightTs: 0, sweep: true, sweepTs: 0, tapAnywhere: true, tapAnywhereTs: 0, shake: true, shakeTs: 0, shakeSens: 'medium', shakeSensTs: 0, shakeLockout: 300, shakeLockoutTs: 0, anyInput: true, anyInputTs: 0, skipQueue: true, skipTs: 0 };
    const data = mfPickStored(gmGet('mf_prefs'), safeLs('mf_prefs'));
    if (data && typeof data === 'object') p = Object.assign(p, data);
    return p;
  }
  function savePrefs(p) {
    return mfStoreBoth('mf_prefs', Object.assign(loadPrefs(), p));
  }

  function showSettings() {
    if (document.getElementById('mf-settings')) return;
    const creds = loadCreds();
    const overrideText = Object.keys(creds.overrides)
      .map(n => n + ',' + creds.overrides[n]).join('\n');
    const overlay = document.createElement('div');
    overlay.id = 'mf-settings';
    overlay.innerHTML =
      '<div class="mf-modal">' +
      '<div class="mf-modal-head"><h2>Settings</h2>' +
      '<button type="button" id="mf-set-x" aria-label="Close">\u2715</button></div>' +
      '<div class="mf-modal-body">' +
      '<label>Main nation' + (creds.main ? ' \u2014 saved \u2713' : '') +
      '<input id="mf-set-main" autocapitalize="none"></label>' +
      '<label>Shared puppet password' + (creds.shared ? ' \u2014 saved \u2713' : '') +
      '<input id="mf-set-shared" type="password"></label>' +
      '<label>Overrides (nation,password per line)' +
      '<textarea id="mf-set-over" rows="3" autocapitalize="none"></textarea></label>' +
      '<label class="mf-check"><input type="checkbox" id="mf-set-inline"> Open packs inline & process</label>' +
      '<label class="mf-check"><input type="checkbox" id="mf-set-swipe"> Power-pack reveal (flip each card)</label>' +
      '<label class="mf-check"><input type="checkbox" id="mf-set-sellmode"> Inline sell mode — all puppets (big bar sells/gifts)</label>' +
      '<label class="mf-check"><input type="checkbox" id="mf-set-autoflip"> Auto-flip cards as shown — all puppets</label>' +
      '<label class="mf-check"><input type="checkbox" id="mf-set-ultralight"> Template none / ultra-light — all puppets (no images)</label>' +
      '<label class="mf-check"><input type="checkbox" id="mf-set-shake"> Shake to trigger — one motion, then phone must stop (lockout below); works on issues too</label>' +
      '<label>Shake sensitivity (m/s², 1-30; lower = gentler, default 8)' +
      '<input id="mf-set-shakesens" type="number" min="1" max="30" step="0.5" inputmode="decimal"></label>' +
      '<label>Shake lockout (ms stopped before next shake, 0-2000)' +
      '<input id="mf-set-shakelock" type="number" min="0" max="2000" step="50" inputmode="numeric"></label>' +
      '<button type="button" id="mf-enable-shake" class="mf-btn">Enable shake (motion permission)</button>' +
      '<p class="mf-note" id="mf-easy-status"></p>' +
      '<label class="mf-check"><input type="checkbox" id="mf-set-skipqueue"> Skip queue between puppets — bar goes straight to next</label>' +
      '<p class="mf-note">Stored on this phone only. Queue/settings live in this userscript (Farm toggle, queue dock). Priority: inline-sell &gt; inline process &gt; open-and-move-on.</p>' +
      '</div>' +
      '<div class="mf-modal-foot">' +
      '<button type="button" id="mf-set-close" class="mf-btn">Cancel</button>' +
      '<button type="button" id="mf-set-save" class="mf-btn mf-go">Save</button>' +
      '</div></div>';
    document.body.appendChild(overlay);
    overlay.querySelector('#mf-set-main').value = creds.main || '';
    overlay.querySelector('#mf-set-shared').value = creds.shared || '';
    overlay.querySelector('#mf-set-over').value = overrideText;
    overlay.querySelector('#mf-set-inline').checked = inlinePacks;
    overlay.querySelector('#mf-set-swipe').checked = swipeDeck;
    overlay.querySelector('#mf-set-sellmode').checked = sellMode;
    overlay.querySelector('#mf-set-autoflip').checked = autoFlip;
    overlay.querySelector('#mf-set-ultralight').checked = ultraLight;
    overlay.querySelector('#mf-set-shake').checked = shake;
    overlay.querySelector('#mf-set-shakesens').value = shakeSens;
    overlay.querySelector('#mf-set-shakelock').value = shakeLockout;
    const easyStatus = overlay.querySelector('#mf-easy-status');
    easyStatus.textContent = 'Shake: ' + mfShakeStatus;
    overlay.querySelector('#mf-enable-shake').addEventListener('click', async () => {
      try {
        easyStatus.textContent = 'Shake: ' + await window.mfEnableShake(true);
      } catch (e) {
        easyStatus.textContent = 'Shake: error: ' + (e && e.message || e);
      }
    });
    overlay.querySelector('#mf-set-skipqueue').checked = skipQueue;
    overlay.querySelector('#mf-set-close').addEventListener('click', () => overlay.remove());
    overlay.querySelector('#mf-set-x').addEventListener('click', () => overlay.remove());
    overlay.querySelector('#mf-set-save').addEventListener('click', () => {
      const saveBtn = overlay.querySelector('#mf-set-save');
      try {
        const overrides = {};
        overlay.querySelector('#mf-set-over').value.split(/\r?\n/).forEach(line => {
          const i = line.indexOf(',');
          if (i > 0) overrides[line.slice(0, i).trim().toLowerCase().replace(/\s+/g, '_')] = line.slice(i + 1).trim();
        });
        const autoFlipNext = overlay.querySelector('#mf-set-autoflip').checked;
        const ultraNext = overlay.querySelector('#mf-set-ultralight').checked;
        const shakeNext = overlay.querySelector('#mf-set-shake').checked;
        const shakeSensNext = mfNormalizeShakeSens(
          overlay.querySelector('#mf-set-shakesens').value);
        const shakeLockNext = mfNormalizeShakeLockout(
          overlay.querySelector('#mf-set-shakelock').value);
        const skipNext = overlay.querySelector('#mf-set-skipqueue').checked;
        const okPrefs = savePrefs({ inlinePacks: overlay.querySelector('#mf-set-inline').checked,
          swipeDeck: overlay.querySelector('#mf-set-swipe').checked,
          sellMode: overlay.querySelector('#mf-set-sellmode').checked,
          sellModeTs: Date.now(), /* newest change wins for ALL puppets */
          autoFlip: autoFlipNext,
          autoFlipTs: autoFlipNext !== autoFlip ? Date.now() : autoFlipTs,
          ultraLight: ultraNext,
          ultraLightTs: ultraNext !== ultraLight ? Date.now() : ultraLightTs,
          sweep: false, sweepTs: 0, tapAnywhere: false, tapAnywhereTs: 0,
          shake: shakeNext,
          shakeTs: shakeNext !== shake ? Date.now() : shakeTs,
          shakeSens: shakeSensNext,
          shakeSensTs: shakeSensNext !== shakeSens ? Date.now() : shakeSensTs,
          shakeLockout: shakeLockNext,
          shakeLockoutTs: shakeLockNext !== shakeLockout ? Date.now() : shakeLockoutTs,
          anyInput: false, anyInputTs: 0,
          skipQueue: skipNext,
          skipTs: skipNext !== skipQueue ? Date.now() : skipTs });
        const okCreds = saveCreds({
          main: overlay.querySelector('#mf-set-main').value.trim(),
          shared: overlay.querySelector('#mf-set-shared').value,
          overrides,
        });
        if (!okPrefs || !okCreds) throw new Error('storage read-back failed');
        saveBtn.textContent = 'Saved \u2713';
        saveBtn.disabled = true;
        /* Strip sheet sync params so the reload cannot revert what was
           just saved; the next queue link re-syncs from the sheet. */
        try {
          let reloadUrl = mfStripSyncParams(location.href);
          const ru = new URL(reloadUrl);
          if (ultraNext) ru.searchParams.set('template', 'none');
          else ru.searchParams.delete('template');
          history.replaceState(null, '', ru.toString());
        } catch (e) {}
        setTimeout(() => { overlay.remove(); location.reload(); }, 700);
      } catch (e) {
        saveBtn.textContent = 'Save failed \u2014 tap i for diagnostics';
        saveBtn.style.background = '#a33b3b';
      }
    });
  }

  function disableOtherSubmitsLater() { /* placeholder: login path disables eagerly */ }

  function injectStyles() {
    /* Dilemma pages ride template-overall=none, whose bare template
       has no viewport meta: iOS then uses a ~980px layout viewport
       and scales the whole page down, so the same 120px bar renders
       physically much smaller than on deck pages (which carry a
       device-width viewport). Force the same viewport everywhere so
       CSS px mean the same thing in every state. */
    try {
      let meta = document.querySelector('meta[name="viewport"]');
      if (!meta) {
        meta = document.createElement('meta');
        meta.setAttribute('name', 'viewport');
        document.head.appendChild(meta);
      }
      meta.setAttribute('content',
        'width=device-width, initial-scale=1, viewport-fit=cover');
    } catch (e) { /* geometry !important below still applies */ }
    if (ultraLight) {
      document.documentElement.classList.add('mf-ultralight');
      if (document.body) document.body.classList.add('mf-ultralight');
    }
    const style = document.createElement('style');
    style.textContent = `
      /* ONE shared geometry for every big-button state — Answer,
         Open pack, Sell, Gift, Back, Log in: full-width, 120px,
         same font/padding, so the button never changes size. */
      #mf-primary,#mf-pack{position:fixed!important;top:auto!important;transform:none!important;float:none!important;z-index:99999!important;
        height:120px!important;min-height:120px!important;max-height:120px!important;
        box-sizing:border-box!important;margin:0!important;
        width:calc(100vw - 24px - env(safe-area-inset-left) - env(safe-area-inset-right))!important;
        min-width:0!important;max-width:none!important;
        left:calc(12px + env(safe-area-inset-left))!important;
        right:calc(12px + env(safe-area-inset-right))!important;
        font-family:-apple-system,system-ui,sans-serif!important;
        font-size:28px!important;font-weight:700!important;line-height:1.15!important;
        letter-spacing:normal!important;text-align:center!important;
        white-space:nowrap!important;overflow:hidden!important;text-overflow:ellipsis!important;
        -webkit-text-size-adjust:100%!important;text-size-adjust:100%!important;
        appearance:none!important;-webkit-appearance:none!important;
        border:2px solid #c9a227!important;border-radius:16px!important;padding:12px 16px!important;
        box-shadow:0 2px 10px rgba(0,0,0,.5);
        touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;
        will-change:transform}
      #mf-primary{bottom:calc(12px + env(safe-area-inset-bottom))!important;
        background:#24365e;color:#f2e9d0}
      #mf-pack{bottom:calc(144px + env(safe-area-inset-bottom))!important;
        background:#c9a227;color:#1a1405}
      #mf-progress{position:fixed!important;z-index:99998!important;
        left:calc(12px + env(safe-area-inset-left))!important;
        right:calc(12px + env(safe-area-inset-right))!important;
        bottom:calc(138px + env(safe-area-inset-bottom))!important;
        background:rgba(14,22,38,.95);border:1px solid #c9a227;border-radius:10px;
        padding:6px 10px 8px;pointer-events:none;box-sizing:border-box;
        font-family:-apple-system,system-ui,sans-serif;color:#f2e9d0}
      body.mf-packbtn-shown #mf-progress{bottom:calc(270px + env(safe-area-inset-bottom))!important}
      #mf-progress-text{font-size:14px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      #mf-progress-bar{height:8px;background:#24365e;border-radius:4px;overflow:hidden;margin-top:5px}
      #mf-progress-fill{display:block;height:100%;background:#c9a227;width:0%}
      .mf-inlinesell-tag{display:block;font-size:14px;font-weight:700;opacity:.85;margin-top:2px}
      #mf-primary::after,#mf-pack::after{content:"tap or swipe/scroll anywhere";display:block;margin-top:4px;
        font-size:15px;font-weight:600;opacity:.75}
      #mf-primary:active,#mf-pack:active{filter:brightness(1.25)}
      #mf-primary.mf-swiping,#mf-pack.mf-swiping{filter:brightness(1.3)}
      #mf-primary.mf-sweep-flash,#mf-pack.mf-sweep-flash{filter:brightness(1.6);box-shadow:0 0 0 4px #e3c565,0 2px 10px rgba(0,0,0,.5)}
      #mf-primary.mf-back{background:#2e4470;color:#f2e9d0}
      #mf-primary.mf-go{background:#24365e;color:#f2e9d0}
      #mf-primary.mf-packgold{background:#c9a227;color:#1a1405}
      #mf-primary.mf-locked{background:#3a4356;color:#f2e9d0;box-shadow:none;opacity:.92}
      #mf-primary.mf-locked::after,#mf-pack.mf-locked::after{content:"locked — working…"}
      #mf-primary.mf-captcha-locked::after{content:"solve the captcha above — this unlocks"}
      #mf-pack.mf-locked{background:#3a4356;color:#f2e9d0;box-shadow:none;opacity:.92}
      html.mf-ultralight #mf-primary.mf-locked{background:#3a4356;color:#f2e9d0}
      .mf-real-open{outline:5px solid #c9a227!important;outline-offset:3px;
        scroll-margin-top:40vh;scroll-margin-bottom:40vh;position:relative;z-index:1}
      .mf-diag{white-space:pre-wrap;word-break:break-word;background:#24365e;color:#e8d9ae;
        border-radius:12px;padding:12px;font-size:13px;line-height:1.5;margin:10px 0}
      .mf-diag-actions{display:flex;gap:8px}
      .mf-secondary{flex:1;min-height:56px;font-size:16px;font-weight:700;border:0;
        border-radius:10px;background:#24365e;color:#f2e9d0;padding:12px}
      .mf-gear{position:fixed;z-index:99999;top:calc(10px + env(safe-area-inset-top));
        right:calc(10px + env(safe-area-inset-right));width:52px;height:52px;font-size:24px;
        border:1px solid #c9a227;border-radius:12px;background:#24365e;color:#f2e9d0}
      #mf-login{position:fixed;inset:0;z-index:99998;background:rgba(14,22,38,.98);color:#f2e9d0;
        display:flex;flex-direction:column;justify-content:center;padding:24px 24px calc(204px + env(safe-area-inset-bottom));
        font-family:-apple-system,system-ui,sans-serif}
      .mf-login-title{font-family:Georgia,'Times New Roman',serif;font-size:28px;font-weight:700;margin-bottom:20px;text-align:center}
      .mf-auto{display:block;text-align:center;margin:12px;color:#b3a888}
      .mf-diag{position:fixed;top:calc(64px + env(safe-area-inset-top));right:calc(10px + env(safe-area-inset-right));z-index:99999;width:40px;height:40px;border-radius:50%;border:0;background:rgba(20,30,45,.85);color:#fff;font-size:18px;font-style:italic}
      .mf-diag-panel{position:fixed;top:calc(112px + env(safe-area-inset-top));right:calc(10px + env(safe-area-inset-right));z-index:99999;background:#16233c;color:#f2e9d0;border:1px solid #33456b;border-radius:12px;padding:14px;max-width:86vw;box-shadow:0 2px 10px rgba(0,0,0,.5)}
      .mf-diag-panel pre{margin:0 0 10px;font-size:14px;white-space:pre-wrap}
      .mf-diag-panel button{width:100%;min-height:48px;border-radius:10px;border:0;font-size:16px;font-weight:700;background:#24365e;color:#f2e9d0}
      a.mf-escape{text-decoration:none}
      .mf-escape{position:fixed;top:calc(10px + env(safe-area-inset-top));left:calc(10px + env(safe-area-inset-left));z-index:99999;
        background:#24365e;color:#f2e9d0;border:1px solid #c9a227;border-radius:10px;padding:14px 16px;font-size:16px}
      /* compact dilemma: giant touch options, fluff hidden (CompactorRand, touch-sized) */
      body.mf-compact > *:not(#dilemma):not(#main):not(.mf-escape):not(#mf-primary):not(#mf-pack):not(.mf-gear):not(#mf-progress){display:none!important}
      body.mf-compact .dilemmapaper,body.mf-compact .smalltext{display:none!important}
      body.mf-compact ol{list-style:none;padding:0;margin:0}
      body.mf-compact{padding-bottom:calc(204px + env(safe-area-inset-bottom))} body.mf-compact button.mf-option{display:block;width:100%;min-height:76px;font-size:20px;
        margin:12px 0;border-radius:16px;white-space:normal;text-align:left;padding:18px}
      body.mf-compact button.mf-chosen{outline:4px solid #c9a227;font-weight:700}
      body.mf-compact button.mf-dismiss{opacity:.55;min-height:56px;width:100%;margin-top:24px;border-radius:12px}
      #mf-settings{position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,.65);
        display:flex;align-items:center;justify-content:center;padding:10px;
        font-family:-apple-system,system-ui,sans-serif;box-sizing:border-box}
      .mf-modal{background:#16233c;color:#f2e9d0;border:1px solid #33456b;border-radius:12px;width:100%;max-width:440px;
        max-height:92dvh;display:flex;flex-direction:column;overflow:hidden;box-sizing:border-box}
      .mf-modal-head{position:sticky;top:0;display:flex;align-items:center;justify-content:space-between;
        padding:10px 14px;background:#16233c;border-bottom:1px solid #33456b;flex:0 0 auto}
      .mf-modal-head h2{margin:0;font-size:20px;font-family:Georgia,'Times New Roman',serif;color:#f2e9d0}
      #mf-set-x{width:44px;height:44px;min-height:44px;border:0;border-radius:12px;
        background:#24365e;color:#f2e9d0;font-size:18px}
      .mf-modal-body{overflow-y:auto;-webkit-overflow-scrolling:touch;padding:6px 14px 10px}
      .mf-modal label{display:block;margin:9px 0 3px;font-size:13px;color:#b3a888}
      .mf-modal input,.mf-modal textarea{width:100%;font-size:16px;padding:10px;border-radius:10px;
        border:1px solid #33456b;background:#0e1626;color:#f2e9d0;box-sizing:border-box}
      .mf-modal label.mf-check{display:flex;gap:10px;align-items:center;min-height:44px;
        margin:2px 0;font-size:15px;color:#f2e9d0}
      .mf-modal label.mf-check input{width:26px;height:26px;flex:0 0 auto}
      .mf-note{font-size:12px;line-height:1.4;color:#b3a888;margin:8px 0 2px}
      .mf-modal-foot{position:sticky;bottom:0;display:flex;gap:10px;flex:0 0 auto;
        padding:10px 14px calc(10px + env(safe-area-inset-bottom));
        background:#16233c;border-top:1px solid #33456b}
      .mf-modal .mf-btn{flex:1;min-height:52px;font-size:18px;font-weight:700;border:0;
        border-radius:10px;background:#1d2c4a;color:#f2e9d0;border:1px solid #33456b}
      .mf-modal .mf-go{background:#24365e;color:#f2e9d0}
      /* pack processing: power-pack stage, chrome minimized */
      body.mf-packmode #banner,body.mf-packmode #header,body.mf-packmode header,
      body.mf-packmode nav,body.mf-packmode .banner{display:none!important}
      body.mf-packmode{padding-bottom:calc(204px + env(safe-area-inset-bottom));background:#0e1626}
      body.mf-packbtn-shown{padding-bottom:calc(336px + env(safe-area-inset-bottom))}
      .mf-original-hidden{display:none!important}
      #mf-pack-panel{position:sticky;top:calc(6px + env(safe-area-inset-top));z-index:99990;
        margin:calc(52px + env(safe-area-inset-top)) 8px 8px;overflow:hidden;
        background:transparent;color:#f2e9d0;border:0;padding:0;text-align:center;
        font-family:-apple-system,system-ui,sans-serif}
      .mf-pack-title,.mf-pack-dots,.mf-pack-total,.mf-pack-summary{display:none!important}
      .mf-pack-status:empty,.mf-card-note:empty{display:none}
      body.mf-packmode .mf-escape{padding:8px 10px;font-size:14px}
      body.mf-packmode .mf-gear{width:40px;height:40px;font-size:19px}
      body.mf-packmode .mf-diag{top:calc(56px + env(safe-area-inset-top))}
      .mf-pack-title{font-family:Georgia,'Times New Roman',serif;font-size:23px;font-weight:700;color:#f2e9d0;margin-bottom:6px;letter-spacing:.3px}
      .mf-pack-dots{display:flex;gap:8px;justify-content:center;margin:6px 0}
      .mf-dot{width:12px;height:12px;border-radius:50%;background:#33456b;
        transition:transform .25s ease,background .25s ease}
      .mf-dot-current{background:#b8860b;transform:scale(1.45);
        box-shadow:none}
      .mf-dot-done{background:#24365e}
      .mf-pack-total{font-size:16px;font-weight:800;color:#2e7d4f;min-height:20px}
      .mf-pack-status{font-size:15px;color:#e3c565;margin:0;padding:10px 12px;background:#16233c;border:1px solid #33456b;border-radius:10px}
      .mf-summary-title{font-family:Georgia,'Times New Roman',serif;font-size:26px;font-weight:700;color:#f2e9d0;margin-top:6px}
      .mf-summary-line{font-size:17px;color:#b3a888;margin-top:4px;line-height:1.45}
      /* pack burst overlay */
      .mf-pack-burst{display:none;position:absolute;inset:0;z-index:6;display:flex;flex-direction:column;
        align-items:center;justify-content:center;gap:4px;pointer-events:none;
        background:#16233c;
        animation:mf-burst-in .35s ease}
      .mf-burst-pack{font-size:64px;animation:mf-burst-pop .5s ease}
      .mf-burst-text{font-size:30px;font-weight:900;letter-spacing:3px;color:#e3c565;
        text-shadow:0 0 24px rgba(255,210,62,.8)}
      .mf-burst-out{opacity:0;transition:opacity .35s ease}
      @keyframes mf-burst-in{from{opacity:0}to{opacity:1}}
      @keyframes mf-burst-pop{0%{transform:scale(.4) rotate(-10deg)}
        60%{transform:scale(1.25) rotate(6deg)}100%{transform:scale(1)}}
      .mf-particles{display:none;position:absolute;left:50%;top:45%;width:0;height:0;
        pointer-events:none;z-index:7}
      .mf-particles span{position:absolute;width:9px;height:13px;border-radius:2px;
        animation:mf-particle 1.15s ease-out forwards}
      @keyframes mf-particle{0%{transform:translate(0,0) rotate(0);opacity:1}
        100%{transform:translate(var(--dx),var(--dy)) rotate(var(--rot));opacity:0}}
      #mf-pack-cards{display:grid;grid-template-columns:1fr;gap:14px;
        margin:0 8px 16px;padding-bottom:24px;font-family:-apple-system,system-ui,sans-serif}
      @media (min-width:640px){#mf-pack-cards{grid-template-columns:1fr 1fr}}
      .mf-card-wrap{--mf-rarity:#b3a888;--mf-rarity-glow:rgba(179,168,136,.4);background:#16233c;border:1px solid #33456b;
        border-radius:12px;padding:12px;box-shadow:0 2px 10px rgba(0,0,0,.5);min-width:0}
      .mf-card-value{font-size:18px;font-weight:900;color:#e3c565;
        text-align:center;margin-bottom:8px;min-height:22px}
      .mf-card-stage{position:relative;display:flex;justify-content:center;
        perspective:900px;min-height:180px}
      .mf-card-slot{display:flex;justify-content:center;overflow:hidden;
        border-radius:14px;transition:box-shadow .4s ease}
      .mf-card-slot .deckcard-container{max-width:100%}
      .mf-glow .mf-card-slot{box-shadow:0 0 0 2px var(--mf-rarity),
        0 0 18px 4px var(--mf-rarity-glow),0 0 42px 10px var(--mf-rarity-glow)}
      .mf-glow-legendary .mf-card-slot{animation:mf-legendary-pulse 1.6s ease-in-out infinite}
      @keyframes mf-legendary-pulse{0%,100%{box-shadow:0 0 0 3px var(--mf-rarity),
        0 0 22px 6px var(--mf-rarity-glow),0 0 48px 12px var(--mf-rarity-glow)}
        50%{box-shadow:0 0 0 3px var(--mf-rarity),
        0 0 34px 12px var(--mf-rarity-glow),0 0 72px 22px var(--mf-rarity-glow)}}
      .mf-flipping .mf-card-slot{animation:mf-flip .38s ease}
      /* DOM face-up is a class fix only ("flipped ready" = back,
         "ready" = face): no CSS backstop here, because forced
         transforms/hiding fought the page's own ready-state CSS. */
      @keyframes mf-flip{0%{transform:rotateY(90deg) scale(.94)}100%{transform:rotateY(0) scale(1)}}
      /* holo shine sweep on reveal */
      .mf-card-shine{display:none;position:absolute;inset:0;z-index:3;pointer-events:none;opacity:0;
        background:#24365e;transform:translateX(-120%)}
      .mf-faceup .mf-card-shine{animation:mf-shine .9s ease .1s}
      @keyframes mf-shine{0%{opacity:0;transform:translateX(-120%)}
        25%{opacity:1}100%{opacity:0;transform:translateX(120%)}}
      #mf-pack-cards .deckcard-info-cardbuttons{display:none!important}
      .mf-card-bar{margin-top:10px}
      .mf-card-actions{margin:8px 0 10px}
      .mf-card-actions .mf-gift{background:#5b4390;
        color:#fff;box-shadow:none;font-size:20px}
      .mf-card-name{font-size:19px;font-weight:800;color:#f2e9d0;text-align:center;
        white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .mf-card-note{font-size:15px;color:#e3c565;text-align:center}
      .mf-card-actions{display:flex;gap:10px;margin-top:8px}
      .mf-card-actions button{flex:1;min-height:86px;font-size:22px;font-weight:900;
        border:0;border-radius:16px;padding:10px 4px;letter-spacing:.4px}
      .mf-card-actions .mf-sell{background:#2e7d4f;
        color:#fff;box-shadow:none}
      .mf-card-actions .mf-keep{background:#24365e;
        color:#f2e9d0;box-shadow:none}
      .mf-card-actions button:active{filter:brightness(1.25)}
      .mf-card-actions button:disabled{opacity:.35;box-shadow:none}
      .mf-card-actions .mf-nobid{background:#1d2c4a;color:#b3a888;border:1px solid #33456b}
      .mf-card-actions .mf-junking{background:#a33b3b;
        color:#fff;box-shadow:none}
      .mf-card-done{opacity:.55}
      .mf-card-done .mf-card-slot{display:none}
      /* reveal deck: one card at a time, next peeking behind */
      #mf-pack-cards.mf-swipe-deck{display:grid;grid-template-columns:1fr}
      #mf-pack-cards.mf-swipe-deck .mf-card-wrap{grid-area:1/1;position:relative;
        touch-action:none;-webkit-user-select:none;user-select:none;
        -webkit-touch-callout:none;will-change:transform}
      #mf-pack-cards.mf-swipe-deck .mf-deck-next{transform:scale(.93) translateY(16px);
        opacity:.5;pointer-events:none;z-index:0}
      #mf-pack-cards.mf-swipe-deck .mf-deck-current{z-index:2}
      #mf-pack-cards.mf-swipe-deck .mf-deck-hidden{display:none}
      #mf-pack-cards.mf-swipe-deck .mf-card-done .mf-card-slot{display:flex}
      .mf-dealt{animation:mf-deal .38s cubic-bezier(.2,1.4,.4,1)}
      @keyframes mf-deal{from{transform:translateY(46px) scale(.92);opacity:.4}
        to{transform:translateY(0) scale(1);opacity:1}}
      .mf-stamp{position:absolute;z-index:5;top:16px;font-size:27px;font-weight:900;
        letter-spacing:2px;padding:6px 14px;border:4px solid;border-radius:12px;
        opacity:0;pointer-events:none;background:rgba(14,22,38,.88)}
      .mf-stamp-keep{left:14px;color:#9db8e8;border-color:#9db8e8;transform:rotate(-12deg)}
      .mf-stamp-sell{right:14px;color:#f2e9d0;border-color:#f2e9d0;transform:rotate(12deg)}
      .mf-stamp-gift{left:50%;margin-left:-52px;color:#6b4e9e;border-color:#6b4e9e}
      #mf-pack-cards.mf-sellmode .mf-card-actions{display:none!important}
      #mf-pack-cards.mf-sellmode .mf-card-wrap{grid-area:1/1}
      #mf-pack-cards.mf-sellmode{display:grid;grid-template-columns:1fr}
      #mf-pack-cards.mf-sellmode .mf-deck-hidden{display:none}
      .mf-card-actions .mf-confirming{background:#c9a227;
        color:#1a1405;box-shadow:none;
        outline:3px solid #c9a227;outline-offset:-3px}
      .mf-card-actions .mf-canceling{background:#3d2430;
        color:#e07070;box-shadow:none}
      .mf-card-note.mf-confirm-note{color:#e3c565;font-weight:700;
        background:#1d2c4a;border:1px solid #c9a227;
        border-radius:10px;padding:8px;line-height:1.4}
      /* Template none / ultra-light: no images anywhere, no animation,
         gradients, shadows or shine — flat, fast. Card name/value/
         badges/buttons are text/DOM and remain; DOM flip is class-only. */
      html.mf-ultralight img,html.mf-ultralight picture,
      html.mf-ultralight video,html.mf-ultralight canvas,
      body.mf-ultralight img,body.mf-ultralight picture,
      body.mf-ultralight video,body.mf-ultralight canvas{display:none!important}
      html.mf-ultralight *,html.mf-ultralight *::before,html.mf-ultralight *::after{
        animation:none!important;transition:none!important;
        box-shadow:none!important;background-image:none!important;
        text-shadow:none!important}
      html.mf-ultralight .mf-pack-burst,html.mf-ultralight .mf-particles,
      html.mf-ultralight .mf-card-shine{display:none!important}
      html.mf-ultralight #mf-pack-panel,html.mf-ultralight .mf-card-wrap,
      html.mf-ultralight .mf-card-actions button{
        background:#16233c;border-radius:6px}
      html.mf-ultralight #mf-primary{background:#24365e;border-radius:6px}
      html.mf-ultralight #mf-pack{background:#c9a227;border-radius:6px}
      html.mf-ultralight .mf-card-actions .mf-sell{background:#2e7d4f}
      html.mf-ultralight .mf-card-actions .mf-keep{background:#24365e}
      html.mf-ultralight .mf-card-actions .mf-gift{background:#5b4390}
      html.mf-ultralight .mf-card-stage{min-height:0}
      html.mf-ultralight .mf-glow .mf-card-slot{box-shadow:none!important;animation:none!important}
    `;
    document.head.appendChild(style);
  }
}
