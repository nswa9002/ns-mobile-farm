// ==UserScript==
// @name         NS Mobile Farm
// @namespace    mobilefarm.9003
// @version      2.6.0
// @description  Touch companion for the Mobile Farm tap-through sheet: ONE huge fixed right-side button (tap or swipe up) drives everything in inline mode — Next, log in, answer, open pack, back to queue. Inline pack opening (toggleable; off = old bottom-left pack button) + pack processing (pre-flip, one-tap junk, sell-at-bid with price confirm). Only acts on URLs carrying mobilefarm=1. Never auto-clicks a restricted action — every login/answer/open/junk/sell is your gesture (card flips are display-only).
// @match        https://www.nationstates.net/*
// @grant        GM_getValue
// @grant        GM_setValue
// @run-at       document-end
// ==/UserScript==

'use strict';

/* ---- pure pack-control helpers (unit-tested in test-queue.js) ----
   The deck page's first pack opens via the page's own open-pack control,
   whose href/form-action carries the open_loot_box URL. Candidates are
   plain descriptors gathered from the DOM; picking is pure so the
   priority order can be tested without a browser. */
function mfPickOpenPack(cands) {
  const usable = (c) => c && !c.disabled && !c.hidden && !c.isOurs;
  const list = (cands || []).filter(usable);
  /* (a) link whose href is the open URL */
  for (const c of list) {
    if (c.tag === 'A' && /open_loot_box/.test(c.href || '')) return { kind: 'link', cand: c };
  }
  /* (b) form whose action is the open URL (trigger via its submit) */
  for (const c of list) {
    if (c.tag === 'FORM' && /open_loot_box/.test(c.formAction || '')) return { kind: 'form', cand: c };
  }
  /* (c) historical .lootboxbutton class */
  for (const c of list) {
    if (/(^|\s)lootboxbutton(\s|$)/.test(c.className || '')) {
      return { kind: c.tag === 'A' && c.href ? 'link' : 'click', cand: c };
    }
  }
  /* (d) class/id/name mentions loot/pack */
  for (const c of list) {
    if (c.tag === 'FORM') continue;
    const attrs = ((c.className || '') + ' ' + (c.id || '') + ' ' + (c.name || '')).toLowerCase();
    if (/(open|loot|pack)/.test(attrs) && /(loot|pack)/.test(attrs)) {
      return { kind: c.tag === 'A' && c.href ? 'link' : 'click', cand: c };
    }
  }
  /* (e) visible text says open + pack/loot */
  for (const c of list) {
    if (c.tag === 'FORM') continue;
    const text = ((c.text || '') + ' ' + (c.value || '')).toLowerCase();
    if (/\bopen\b/.test(text) && /(pack|loot)/.test(text)) {
      return { kind: c.tag === 'A' && c.href ? 'link' : 'click', cand: c };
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
  if (['junked', 'sold', 'kept'].includes(current)) return current;
  if (action === 'junk') return 'junked';
  if (action === 'sell') return 'sold';
  if (action === 'placed') return 'placed';
  if (action === 'keep') return 'kept';
  if (action === 'pending') return 'pending';
  return current || 'open';
}


/* ---- inline pack opening (pure, unit-tested) ----
   Inline open does NOT depend on finding the deck page's open-pack
   control (the selector/text detection that could silently fail, and
   whose own JS may not run under template-overall=none): the tap
   fetches the constructed open URL and the revealed cards are parsed
   out of the response and rendered into the processing panel in place. */
function mfCanonNationName(nation) {
  return String(nation || '').trim().toLowerCase().replace(/\s+/g, '_');
}
/* Constructed open URL, LAST resort only. Two shape fixes vs v2.5.0:
   open_loot_box=1 as a QUERY param (the shape gotIssues/SCS use —
   searchParams.has('open_loot_box')), and NO template-overall=none
   (the bare template may break the loot-box reveal markup/JS). */
function mfInlineOpenUrl(nation, markers) {
  const base = 'https://www.nationstates.net/page=deck/nation='
    + encodeURIComponent(mfCanonNationName(nation)) + '/?open_loot_box=1';
  return mfWithMarkers(base, markers || {});
}
/* Plain deck URL (no template-overall=none) for fetching the deck page
   to copy its real open-pack form/link verbatim. */
function mfPlainDeckUrl(nation, markers) {
  const base = 'https://www.nationstates.net/page=deck/nation='
    + encodeURIComponent(mfCanonNationName(nation)) + '/';
  return mfWithMarkers(base, markers || {});
}
/* The deck page's REAL open action, copied verbatim from its HTML:
   a form whose action/fields mention open_loot_box or which contains
   the .lootboxbutton (copy EVERY field incl. chk/localid + the named
   submit), else a link whose href carries open_loot_box. This is what
   the page itself would send — no guessed URL shape. */
function mfExtractOpenPackAction(html) {
  const s = String(html || '');
  const formRe = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
  let m;
  while ((m = formRe.exec(s)) !== null) {
    const attrs = m[1], body = m[2];
    const action = mfDecodeEntities(mfAttr(attrs, 'action') || '');
    if (!/open_loot_box/.test(action) && !/lootboxbutton/.test(body)
      && !/name\s*=\s*["']open_loot_box["']/.test(body)) continue;
    const fields = {};
    let submitField = null;
    for (const tag of body.match(/<input\b[^>]*>/gi) || []) {
      const name = mfAttr(tag, 'name');
      if (!name) continue;
      const type = (mfAttr(tag, 'type') || 'text').toLowerCase();
      const value = mfDecodeEntities(mfAttr(tag, 'value') || '');
      if (type === 'submit' || type === 'button' || type === 'image') {
        if (type === 'submit' && (!submitField || /lootboxbutton/.test(tag))) {
          submitField = { name, value };
        }
        continue;
      }
      if ((type === 'checkbox' || type === 'radio') && !/\bchecked\b/i.test(tag)) continue;
      fields[name] = value;
    }
    for (const tag of body.match(/<button\b[^>]*>/gi) || []) {
      const name = mfAttr(tag, 'name');
      const type = (mfAttr(tag, 'type') || 'submit').toLowerCase();
      if (name && type === 'submit' && (!submitField || /lootboxbutton/.test(tag))) {
        submitField = { name, value: mfDecodeEntities(mfAttr(tag, 'value') || '') };
      }
    }
    if (submitField) fields[submitField.name] = submitField.value;
    return { kind: 'form', action,
      method: (mfAttr(attrs, 'method') || 'POST').toUpperCase(), fields };
  }
  const link = s.match(/<a\b[^>]*href\s*=\s*["']([^"']*open_loot_box[^"']*)["']/i);
  if (link) return { kind: 'link', href: mfDecodeEntities(link[1]) };
  return null;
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
/* Failure diagnostics Jeremy can screenshot / copy: what actually came
   back when an open attempt produced no pack. Path only (no query, so
   no marker/return URLs), no hidden-field values (tags stripped). */
function mfOpenDiagnostics(input) {
  const o = input || {};
  const html = String(o.html || '');
  let path = '';
  try { path = new URL(o.url || '', 'https://www.nationstates.net/').pathname; }
  catch (e) { path = String(o.url || '').split('?')[0]; }
  const titleM = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const headM = html.match(/<h[12]\b[^>]*>([\s\S]*?)<\/h[12]>/i);
  const d = {
    method: o.method || 'unknown',
    status: o.status == null ? '—' : o.status,
    path,
    title: titleM ? mfStripHtmlText(titleM[1]).slice(0, 120) : '',
    heading: headM ? mfStripHtmlText(headM[1]).slice(0, 120) : '',
    loginForm: mfLooksLikeLogin(html),
    lootButton: /lootboxbutton/.test(html),
    openAction: !!mfExtractOpenPackAction(html),
    cards: mfCountPackCards(html),
    error: o.error || '',
    snippet: mfStripHtmlText(html).slice(0, 280),
  };
  d.text = [
    'Mobile Farm pack-open diagnostics',
    'method: ' + d.method,
    'HTTP status: ' + d.status,
    'final path: ' + (d.path || '(none)'),
    'page title: ' + (d.title || '(none)'),
    'first heading: ' + (d.heading || '(none)'),
    'login form found: ' + (d.loginForm ? 'yes' : 'no'),
    'lootboxbutton found: ' + (d.lootButton ? 'yes' : 'no'),
    'open-pack form/link found: ' + (d.openAction ? 'yes' : 'no'),
    'pack cards found: ' + d.cards,
    d.error ? 'error: ' + d.error : null,
    'page text starts: ' + (d.snippet || '(empty)'),
  ].filter(Boolean).join('\n');
  return d;
}
/* ONE-BUTTON state machine (inline mode): the fixed right button is the
   only thumb button; its label/action follow the flow state. Pure so
   the sequence can be unit-tested: login -> answer -> open-pack ->
   opening -> back (process cards) -> open-next-pack / back. */
function mfOneButtonState(ctx) {
  const c = ctx || {};
  if (c.confirmSell) return 'confirm-sell';
  if (c.opening) return 'opening';
  if (c.needLogin) return 'login';
  if (c.isDilemma) return 'answer';
  if (c.processing && c.packProcessed && c.nextPack) return 'open-next-pack';
  if (c.processing) return 'back';
  if (c.packAvailable) return 'open-pack';
  if (c.openFailed && c.canRetryFetch) return 'retry-open-fetch';
  return 'back';
}
function mfOneButtonLabel(state, nation) {
  const pretty = String(nation || '').replace(/_/g, ' ');
  switch (state) {
    case 'login': return '👆 Log in as ' + pretty;
    case 'answer': return '▶ Answer (highlighted)';
    case 'open-pack': return '🎁 Open pack';
    case 'open-next-pack': return '🎁 Open next pack';
    case 'opening': return '🎁 Opening…';
    case 'retry-open-fetch': return '🎁 Try open again';
    case 'confirm-sell': return '✓ Confirm sell';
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
/* Junk action from a card container's HTML: the form containing the
   junk control (copy every field incl. localid, like the sell form),
   or a junk link href. Imported DOM nodes lose the page's JS handlers,
   so junk submits this copied form instead of relying on a click. */
function mfExtractJunkAction(html) {
  const s = String(html || '');
  const formRe = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
  let m;
  while ((m = formRe.exec(s)) !== null) {
    const body = m[2];
    if (!/deckcard-junk-button|name\s*=\s*["'][^"']*junk/i.test(body)) continue;
    const fields = {};
    let submitField = null;
    for (const tag of body.match(/<input\b[^>]*>/gi) || []) {
      const name = mfAttr(tag, 'name');
      if (!name) continue;
      const type = (mfAttr(tag, 'type') || 'text').toLowerCase();
      const value = mfDecodeEntities(mfAttr(tag, 'value') || '');
      if (type === 'submit' || type === 'button' || type === 'image') {
        if (!submitField && type === 'submit') submitField = { name, value };
        continue;
      }
      if ((type === 'checkbox' || type === 'radio') && !/\bchecked\b/i.test(tag)) continue;
      fields[name] = value;
    }
    for (const tag of body.match(/<button\b[^>]*>/gi) || []) {
      const name = mfAttr(tag, 'name');
      const type = (mfAttr(tag, 'type') || 'submit').toLowerCase();
      if (name && type === 'submit' && !submitField) {
        submitField = { name, value: mfDecodeEntities(mfAttr(tag, 'value') || '') };
      }
    }
    if (submitField) fields[submitField.name] = submitField.value;
    return { kind: 'form', action: mfDecodeEntities(mfAttr(m[1], 'action') || ''),
      method: (mfAttr(m[1], 'method') || 'POST').toUpperCase(), fields };
  }
  const link = s.match(/<a\b[^>]*href\s*=\s*["']([^"']*junk[^"']*)["']/i);
  if (link) return { kind: 'link', href: mfDecodeEntities(link[1]) };
  return null;
}
function mfJunkResponseState(html, status) {
  const s = String(html || '');
  if (status && status >= 400) return 'error';
  if (/security error|invalid localid/i.test(s)) return 'error';
  if (/junked|card (?:has been )?removed|you (?:have )?received/i.test(s)) return 'junked';
  return 'unknown';
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    mfPickOpenPack, mfDeckIndicatesPacks, mfWithMarkers,
    mfParsePrice, mfFormatPrice, mfHighestBidFromHtml, mfExtractLocalId,
    mfExtractSellForm, mfAssembleSellFields, mfSellResponseState,
    mfParseCardLink, mfNextCardState,
    mfInlineOpenUrl, mfPlainDeckUrl, mfCanonNationName,
    mfExtractOpenPackAction, mfCountPackCards, mfStripHtmlText,
    mfOpenDiagnostics, mfOneButtonState, mfOneButtonLabel,
    mfResolveInlinePref, mfCountDeckCards,
    mfLooksLikeLogin, mfExtractJunkAction, mfJunkResponseState,
  };
}

/* Only ever act on sheet-generated links. Normal browsing is untouched. */
const params = typeof location !== 'undefined'
  ? new URLSearchParams(location.search) : new URLSearchParams();
if (!params.has('mobilefarm')) {
  /* Still remember nothing, change nothing. */
} else {
  main();
}

function main() {
  const url = new URL(location.href);
  const nationMatch = url.pathname.match(/nation=([^/]+)/);
  const targetNation = nationMatch ? decodeURIComponent(nationMatch[1]).toLowerCase() : null;

  /* Remember where "Back to queue" goes (survives the login/enact hops,
     which may drop query params). Stored on the nationstates.net origin. */
  const mfreturn = params.get('mfreturn');
  const mfitem = params.get('mfitem');
  try {
    if (mfreturn) localStorage.setItem('mf_return', mfreturn);
    if (mfitem) localStorage.setItem('mf_item', mfitem);
  } catch (e) { /* private mode etc. — back button falls back to history */ }
  const returnUrl = mfreturn || safeLs('mf_return');
  const itemId = mfitem || safeLs('mf_item');
  /* Inline pack opening preference: sheet mfInline param wins and syncs
     the userscript setting; otherwise ⚙ setting; default ON. */
  const inlinePacks = mfResolveInlinePref(params.get('mfInline'),
    loadPrefs().inlinePacks);
  if (params.has('mfInline')) savePrefs({ inlinePacks });
  let inlineBusy = false;
  let inlineNextPack = false; /* another pack waiting after this one */
  let openAttempt = 0; /* 0 = click real control, 1 = deck form/link fetch */
  let packProcessingActive = false;
  /* Queue-item kind from the sheet (pack/deck/issue/…): a pack stop is
     guaranteed a pack, so the one button offers Open immediately. */
  const mfkind = params.get('mfkind') || safeLs('mf_kind') || '';
  try { if (params.get('mfkind')) localStorage.setItem('mf_kind', mfkind); } catch (e) {}

  injectStyles();
  disableOtherSubmitsLater();

  /* Fixed thumb buttons are single persistent elements whose label/action
     swap per state (pack sell-confirm temporarily borrows both spots). */
  let primaryBtn = null, primaryFn = null, primaryLabel = '', primaryCls = '';
  let packBtn = null, packFn = null, packLabel = '';

  const loggedOut = !!document.querySelector('#loggedout');
  const loggedInEl = document.querySelector('#loggedin');
  const loggedNation = (document.body && document.body.getAttribute('data-nname') || '').toLowerCase();
  const isDilemma = /page=show_dilemma/.test(url.pathname);
  const isEnact = /page=enact_dilemma/.test(url.pathname);
  const isDeck = /page=deck/.test(url.pathname);
  const hasDilemmaPaper = !!document.querySelector('.dilemmapaper');
  const lootBtn = document.querySelector('.lootboxbutton');
  const openPack = isDeck ? findOpenPackControl() : null;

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
  if (needLogin && targetNation) { showLogin(targetNation); return; }

  if (isDilemma && hasDilemmaPaper) { compactDilemma(); return; }

  /* Deck BEFORE the loot-button branch: the deck page itself carries a
     .lootboxbutton, and routing it into the result-page branch sent the
     left button to "go to deck" from the deck — the first pack never
     triggered. */
  if (isDeck) {
    /* INLINE (one button): the fixed RIGHT button is 🎁 Open pack when a
       pack is available (queue pack stop, open control present, or the
       page says unopened packs exist); press it and the pack opens in
       place, then the same button is ⬅ Back to queue. No left button.
       A small top-left escape still lets him leave without opening.
       NON-inline: previous behavior — left button mirrors the deck's
       open-pack control, right is always back to queue. */
    const packLikely = mfkind === 'pack' || !!openPack || !!lootBtn
      || mfDeckIndicatesPacks(document.body && document.body.textContent);
    if (inlinePacks && targetNation) {
      hidePack();
      if (packLikely) {
        showPrimary(mfOneButtonLabel('open-pack'), 'mf-packgold',
          () => openPackInline(targetNation));
        showEscape('⬅ Back to queue', backButton(returnUrl, itemId).fn);
      } else {
        showPrimary('⬅ Back to queue', 'mf-back', backButton(returnUrl, itemId).fn);
        showEscape('🎁 Try open pack', () => openPackInline(targetNation));
      }
    } else if (openPack) {
      showPack('🎁 Open pack', () => triggerOpenPack(openPack));
      showPrimary('⬅ Back to queue', 'mf-back', backButton(returnUrl, itemId).fn);
    } else if (mfDeckIndicatesPacks(document.body && document.body.textContent)) {
      showPack('🎁 Open pack', () => {
        location.href = mfWithMarkers(location.href, Object.assign(
          { open_loot_box: '1' }, markerParams()));
      });
      showPrimary('⬅ Back to queue', 'mf-back', backButton(returnUrl, itemId).fn);
    } else {
      showPrimary('⬅ Back to queue', 'mf-back', backButton(returnUrl, itemId).fn);
    }
    showGear();
    /* Pack processing: pre-flip + compact junk/sell rows, when this deck
       page is showing a freshly opened pack (non-inline route, a reload
       after opening, or landing here from an open click that navigated).
       Inline opens call it with fetched cards. */
    initPackProcessing();
    return;
  }

  if (isEnact || lootBtn) {
    /* Issue answered. INLINE (one button): if a pack dropped, the fixed
       RIGHT button becomes 🎁 Open pack immediately — one press opens it
       in place; after processing the same button is ⬅ Back to queue.
       No left button; small top-left escape leaves without opening.
       NON-inline: left button goes to the deck, right is back. */
    if (lootBtn && targetNation && inlinePacks) {
      hidePack();
      showPrimary(mfOneButtonLabel('open-pack'), 'mf-packgold',
        () => openPackInline(targetNation));
      showEscape('⬅ Back to queue', backButton(returnUrl, itemId).fn);
    } else if (lootBtn && targetNation) {
      showPack('🎁 Pack — go to deck', () => { location.href = deckUrl(targetNation); });
      showPrimary('⬅ Back to queue', 'mf-back', backButton(returnUrl, itemId).fn);
    } else {
      if (inlinePacks) hidePack();
      showPrimary('⬅ Back to queue', 'mf-back', backButton(returnUrl, itemId).fn);
    }
    showGear();
    /* Landed here from an open click that navigated and revealed cards? */
    initPackProcessing();
    return;
  }

  /* Any other sheet-linked page (e.g. dilemmas list): keep issue links
     carrying our params, proceed button bottom-right as always. */
  document.querySelectorAll('a[href*="page=show_dilemma"]').forEach(carryParams);
  if (inlinePacks) hidePack();
  showPrimary('⬅ Back to queue', 'mf-back', backButton(returnUrl, itemId).fn);
  showGear();

  /* ================= helpers ================= */
  function safeLs(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }

  /* Plain deck URL for a nation, carrying our markers so the userscript
     stays active there and Back-to-queue still knows the queue item. */
  function deckUrl(nation) {
    return 'https://www.nationstates.net/page=deck/nation=' + encodeURIComponent(nation)
      + '/?mobilefarm=1&mfkind=pack&mfitem=' + encodeURIComponent(itemId || '')
      + '&mfreturn=' + encodeURIComponent(returnUrl || '')
      + '&mfInline=' + (inlinePacks ? '1' : '0')
      + '&script=MobileFarm__by_9003__usedBy_' + encodeURIComponent(loadCreds().main || 'unknown')
      + '&userclick=' + Date.now();
  }

  /* Find the deck page's real open-pack control. The first pack opens
     via this control / its open_loot_box URL, so detection is layered,
     most specific first (see mfPickOpenPack):
       a. <a> href contains open_loot_box
       b. <form> action contains open_loot_box (trigger via its submit)
       c. .lootboxbutton
       d. class/id/name mentions loot/pack
       e. visible text "open" + "pack/loot"
     Skips disabled/hidden and our own injected buttons. Hidden check
     uses computed style, not offsetParent (fixed/sticky controls and
     template-none pages can report offsetParent null while visible). */
  function findOpenPackControl() {
    const els = document.querySelectorAll(
      'a, form, button, input[type="submit"], input[type="button"]');
    const cands = [];
    els.forEach((el) => {
      let hidden = false;
      try {
        const cs = getComputedStyle(el);
        hidden = cs.display === 'none' || cs.visibility === 'hidden';
      } catch (e) { /* keep visible */ }
      cands.push({
        el,
        tag: el.tagName,
        href: el.tagName === 'A' ? (el.href || '') : '',
        formAction: el.tagName === 'FORM' ? (el.action || '') : '',
        className: typeof el.className === 'string' ? el.className : '',
        id: el.id || '',
        name: (el.getAttribute && el.getAttribute('name')) || '',
        text: el.textContent || '',
        value: el.value || '',
        disabled: !!el.disabled,
        hidden,
        isOurs: /^mf-/.test(el.id || '')
          || !!(el.closest && el.closest('#mf-pack-panel, #mf-confirm, #mf-settings, #mf-login')),
      });
    });
    const picked = mfPickOpenPack(cands);
    return picked ? { kind: picked.kind, el: picked.cand.el } : null;
  }

  function markerParams() {
    return {
      mobilefarm: '1',
      mfitem: itemId || '',
      mfreturn: returnUrl || '',
      mfInline: inlinePacks ? '1' : '0',
      mfkind: mfkind || 'pack',
      script: 'MobileFarm__by_9003__usedBy_' + (loadCreds().main || 'unknown'),
      userclick: String(Date.now()),
    };
  }

  /* His tap/swipe on the giant left button triggers the real control:
     link -> navigate to its open URL (markers added, existing params
     kept); form -> carry markers on the action, click its submit (or
     requestSubmit); anything else -> click it. */
  function triggerOpenPack(openPack) {
    const el = openPack.el;
    if (openPack.kind === 'link' && el.href) {
      location.href = mfWithMarkers(el.href, markerParams());
      return;
    }
    if (openPack.kind === 'form') {
      if (el.action) el.action = mfWithMarkers(el.action, markerParams());
      const submit = el.querySelector(
        'input[type="submit"], button[type="submit"], button:not([type])');
      if (submit && !submit.disabled) { submit.click(); return; }
      if (el.requestSubmit) { el.requestSubmit(); return; }
      el.submit();
      return;
    }
    carryParams(el);
    el.click();
  }

  function backButton(ret, item) {
    return {
      label: '⬅ Back to queue', cls: 'mf-back',
      fn: () => {
        if (ret) location.href = ret + (ret.includes('?') ? '&' : '?') + 'done=' + encodeURIComponent(item || '');
        else history.back();
      },
    };
  }

  /* ==== SHARED BUTTON GEOMETRY — mirrored exactly in index.html ====
     Primary (proceed): fixed right, width calc(50vw - 18px) (half the
     screen), height 200px, right 12px+safe-area, bottom 16px+safe-area.
     Pack: fixed mirror, left, same size (12px gap between them) —
     NON-inline mode only. Inline mode is ONE button: the right button
     itself becomes 🎁 Open pack, left stays empty.
     Same spot/size on every screen so the thumb never moves.
     Tap OR swipe up on either button fires it (see attachSwipe). */
  /* Swipe-up gesture, same rule as the sheet: deliberate upward swipe
     (>=48px, mostly vertical, within 1.2s) fires the same action as a tap;
     the following click is suppressed so it never fires twice. */
  const MF_SWIPE_MIN_PX = 48;
  function isSwipeUp(dx, dy, ms) {
    return dy <= -MF_SWIPE_MIN_PX && Math.abs(dy) >= Math.abs(dx) * 0.8 && ms <= 1200;
  }
  /* handleClick=false for the login submit button: a plain tap keeps its
     native form-submit behavior; a swipe fires `fire` and suppresses the
     click so the form submits exactly once. */
  function attachSwipe(btn, fire, handleClick = true) {
    let start = null, suppressClickUntil = 0;
    const reset = () => { start = null; btn.style.transform = ''; btn.classList.remove('mf-swiping'); };
    btn.addEventListener('pointerdown', (e) => {
      if (btn.disabled) return;
      start = { id: e.pointerId, x: e.clientX, y: e.clientY, t: Date.now() };
      try { btn.setPointerCapture(e.pointerId); } catch (err) { /* optional */ }
    });
    btn.addEventListener('pointermove', (e) => {
      if (!start || e.pointerId !== start.id) return;
      const dy = Math.max(-72, Math.min(0, e.clientY - start.y));
      btn.style.transform = 'translateY(' + (dy * 0.5) + 'px)';
      btn.classList.toggle('mf-swiping', dy <= -MF_SWIPE_MIN_PX);
    });
    btn.addEventListener('pointerup', (e) => {
      if (!start || e.pointerId !== start.id) return;
      const dx = e.clientX - start.x, dy = e.clientY - start.y, ms = Date.now() - start.t;
      reset();
      if (!btn.disabled && isSwipeUp(dx, dy, ms)) {
        suppressClickUntil = Date.now() + 600;
        e.preventDefault();
        fire();
      }
    });
    btn.addEventListener('pointercancel', reset);
    btn.addEventListener('click', (e) => {
      if (Date.now() < suppressClickUntil) { e.preventDefault(); return; }
      if (handleClick && !btn.disabled) fire();
    });
  }
  function showPrimary(label, cls, fn) {
    primaryLabel = label; primaryCls = cls || ''; primaryFn = fn;
    if (!primaryBtn) {
      primaryBtn = document.createElement('button');
      primaryBtn.type = 'button';
      primaryBtn.id = 'mf-primary';
      attachSwipe(primaryBtn, () => { if (primaryFn) primaryFn(); });
      document.body.appendChild(primaryBtn);
    }
    primaryBtn.className = primaryCls;
    primaryBtn.textContent = label;
    primaryBtn.disabled = false;
    primaryBtn.style.display = '';
    document.body.style.paddingBottom = '240px';
    return primaryBtn;
  }
  function showPack(label, fn) {
    packLabel = label; packFn = fn;
    if (!packBtn) {
      packBtn = document.createElement('button');
      packBtn.type = 'button';
      packBtn.id = 'mf-pack';
      attachSwipe(packBtn, () => { if (packFn) packFn(); });
      document.body.appendChild(packBtn);
    }
    packBtn.textContent = label;
    packBtn.disabled = false;
    packBtn.style.display = '';
    document.body.style.paddingBottom = '240px';
    return packBtn;
  }
  function hidePack() {
    packFn = null; packLabel = '';
    if (packBtn) packBtn.style.display = 'none';
  }
  /* Small top-left secondary (escape / try-open) — never a thumb button. */
  function showEscape(label, fn) {
    let esc = document.getElementById('mf-escape');
    if (!esc) {
      esc = document.createElement('button');
      esc.type = 'button'; esc.id = 'mf-escape'; esc.className = 'mf-escape';
      document.body.appendChild(esc);
    }
    esc.textContent = label;
    esc.style.display = '';
    esc.onclick = fn;
    return esc;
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
  function carryParams(el) {
    const extra = 'mobilefarm=1&mfitem=' + encodeURIComponent(itemId || '')
      + '&mfreturn=' + encodeURIComponent(returnUrl || '')
      + '&mfInline=' + (inlinePacks ? '1' : '0')
      + '&mfkind=' + encodeURIComponent(mfkind || '');
    const add = (u) => u + (u.includes('?') ? '&' : '?') + extra;
    if (el.tagName === 'A' && el.href) el.href = add(el.href);
    if (el.tagName === 'FORM' && el.action) el.action = add(el.action);
    const form = el.closest && el.closest('form');
    if (form && form.action && !form.action.includes('mobilefarm')) form.action = add(form.action);
  }

  function compactDilemma() {
    document.body.classList.add('mf-compact');
    const forms = document.querySelectorAll('form[action*="page=enact_dilemma"]');
    forms.forEach(f => {
      if (!f.action.includes('template-overall')) f.action += '/template-overall=none/';
      carryParams(f);
    });
    const btns = document.querySelectorAll('button.button.big.icon.approve');
    btns.forEach(b => b.classList.add('mf-option'));
    /* Highlight the middle option, like the desktop CompactorRand setup.
       The fixed bottom-right proceed button answers with that highlighted
       option (your tap on it is the answer); every option also stays
       tappable in the list above if you want a different one. */
    const chosen = btns.length ? btns[Math.floor(btns.length / 2)] : null;
    if (chosen) {
      chosen.classList.add('mf-chosen');
      showPrimary('▶ Answer (highlighted)', 'mf-go', () => chosen.click());
    } else {
      showPrimary('⬅ Back to queue', 'mf-back', backButton(returnUrl, itemId).fn);
    }
    const dismiss = document.querySelector('p.dilemmadismissbox > button');
    if (dismiss) dismiss.classList.add('mf-dismiss');
    /* Small escape hatch top-left, never near the thumb buttons: */
    const esc = document.createElement('button');
    esc.type = 'button'; esc.id = 'mf-escape'; esc.className = 'mf-escape'; esc.textContent = 'Skip — back to queue';
    esc.addEventListener('click', backButton(returnUrl, itemId).fn);
    document.body.appendChild(esc);
    showGear();
  }

  /* ================= pack processing =================
     After a pack opens on the deck page: pre-flip every card (display
     only), pull the pack to the top as compact rows, one-tap Junk (no
     confirm) and Sell-at-standing-bid (tap Sell -> fresh fetch of price
     + localid -> confirm the price -> submit with that localid).
     Sequential throughout: while one junk/sell is in flight every other
     action button is disabled (simultaneity rule). */

  const mfSleep = (ms) => new Promise(r => setTimeout(r, ms));
  let mfLastFetchAt = 0;
  async function mfSpacedFetch(url, opts) {
    const wait = Math.max(0, 700 - (Date.now() - mfLastFetchAt));
    if (wait) await mfSleep(wait);
    mfLastFetchAt = Date.now();
    const res = await fetch(url, Object.assign(
      { credentials: 'same-origin', redirect: 'follow' }, opts || {}));
    return { status: res.status, text: await res.text(),
      url: res.url || url, redirected: !!res.redirected };
  }
  function mfIdentified(href) {
    return mfWithMarkers(href, {
      script: 'MobileFarm__by_9003__usedBy_' + (loadCreds().main || 'unknown'),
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
    if (inlinePacks) {
      hidePack(); hideEscape();
      showPrimary('⬅ Back to queue', 'mf-back', backButton(returnUrl, itemId).fn);
    }
    const existing = document.getElementById('mf-pack-panel');
    if (existing) existing.remove();
    document.body.classList.add('mf-packmode');

    const panel = document.createElement('div');
    panel.id = 'mf-pack-panel';
    panel.innerHTML = '<div class="mf-pack-title">🎁 Pack — flipping…</div>' +
      '<div class="mf-pack-status"></div><div class="mf-pack-rows"></div>';
    document.body.insertBefore(panel, document.body.firstChild);
    const statusEl = panel.querySelector('.mf-pack-status');
    const titleEl = panel.querySelector('.mf-pack-title');

    /* 1. Pre-flip all face-down cards, staggered. Display only. */
    let flipped = 0;
    for (const c of containers) {
      const control = mfFaceDownControl(c);
      if (control) { try { control.click(); flipped++; } catch (e) { /* keep going */ } await mfSleep(150); }
    }
    if (flipped) await mfSleep(650);
    /* Flip may re-render the containers; re-query before reading cards. */
    if (!provided) {
      const refreshed = findPackCards();
      if (refreshed.length) containers = refreshed;
    }
    titleEl.textContent = '🎁 Pack — junk or sell each card';

    /* 2. Compact rows at the top; originals hidden but kept in the DOM
       so Junk can click the card's real junk control. */
    hidePack(); /* no opening another pack mid-processing (sequential) */
    const cards = containers.map((container, i) => mfBuildCardRow(container, i, panel, statusEl));
    containers.forEach(c => c.classList.add('mf-original-hidden'));
    mfUpdatePackTitle(cards, titleEl);

    /* 3. Standing bids, fetched sequentially from each card's auction
       page (same-origin; the sell tap re-fetches fresh price+localid). */
    for (const card of cards) {
      if (card.state !== 'open' || !card.auctionUrl) continue;
      try {
        const { status, text } = await mfSpacedFetch(mfIdentified(card.auctionUrl));
        if (status >= 400) throw new Error('HTTP ' + status);
        card.bid = mfHighestBidFromHtml(text);
        mfRenderSellButton(card);
      } catch (e) {
        card.bid = undefined;
        card.sellBtn.textContent = 'Retry bid check';
        card.sellBtn.disabled = false;
        card.sellBtn.classList.remove('mf-nobid');
      }
    }
  }

  function mfCardInfo(container) {
    const link = container.querySelector('.deckcard-info-cardlink a, a[href*="card="]');
    const junkBtn = container.querySelector('.deckcard-junk-button');
    const mvEl = container.querySelector('.deckcard-card-mv');
    const rarityEl = container.querySelector('[class*="rarity"]');
    const img = container.querySelector('img');
    const name = (link && link.textContent.trim())
      || (img && img.alt && img.alt.trim()) || 'Card';
    const rarity = (junkBtn && junkBtn.dataset && junkBtn.dataset.rarity)
      || (rarityEl && rarityEl.textContent.trim()) || '';
    return {
      name,
      rarity,
      mv: mvEl ? mvEl.textContent.trim() : '',
      href: link ? link.href : '',
      junkBtn,
      imgSrc: img && !/(cardback|facedown)/i.test(img.src || '') ? img.src : '',
    };
  }

  let mfBusy = false;
  function mfSetBusy(cards, busy) {
    mfBusy = busy;
    for (const c of cards) {
      const terminal = ['junked', 'sold', 'kept', 'placed', 'pending'].includes(c.state);
      c.junkBtn.disabled = busy || terminal;
      c.keepBtn.disabled = busy || terminal;
      c.sellBtn.disabled = busy || terminal || c.bid === null;
    }
  }
  function mfUpdatePackTitle(cards, titleEl) {
    const left = cards.filter(c => c.state === 'open').length;
    titleEl.textContent = left
      ? '🎁 Pack — ' + left + ' card' + (left === 1 ? '' : 's') + ' to process'
      : '🎁 Pack done — ⬅ Back to queue (bottom-right)';
    /* Full pack processed and another is waiting: INLINE one-button —
       the RIGHT button becomes 🎁 Open next pack (its own press), with
       a small top-left escape back to queue. Non-inline keeps the left
       pack button for the next open. */
    if (!left && inlinePacks && inlineNextPack && targetNation && !inlineBusy) {
      hidePack();
      showPrimary(mfOneButtonLabel('open-next-pack'), 'mf-packgold',
        () => openPackInline(targetNation));
      showEscape('⬅ Back to queue', backButton(returnUrl, itemId).fn);
    } else if (!left && inlinePacks) {
      hidePack(); hideEscape();
      showPrimary('⬅ Back to queue', 'mf-back', backButton(returnUrl, itemId).fn);
    }
  }
  function mfMarkCard(card, cards, titleEl, state, note) {
    card.state = mfNextCardState(card.state, state === 'junked' ? 'junk'
      : state === 'sold' ? 'sell' : state);
    card.row.classList.add('mf-card-done');
    card.noteEl.textContent = note || card.state;
    mfSetBusy(cards, false);
    mfUpdatePackTitle(cards, titleEl);
  }

  function mfBuildCardRow(container, index, panel, statusEl) {
    const info = mfCardInfo(container);
    const titleEl = panel.querySelector('.mf-pack-title');
    const row = document.createElement('div');
    row.className = 'mf-card-row';
    row.innerHTML =
      (info.imgSrc ? '<img class="mf-card-img" alt="">' : '') +
      '<div class="mf-card-main"><div class="mf-card-name"></div>' +
      '<div class="mf-card-meta"></div><div class="mf-card-note"></div>' +
      '<div class="mf-card-actions">' +
      '<button type="button" class="mf-junk">🗑 Junk</button>' +
      '<button type="button" class="mf-sell" disabled>Checking bid…</button>' +
      '<button type="button" class="mf-keep">Keep</button>' +
      '</div></div>';
    if (info.imgSrc) row.querySelector('.mf-card-img').src = info.imgSrc;
    row.querySelector('.mf-card-name').textContent = info.name;
    row.querySelector('.mf-card-meta').textContent =
      [info.rarity, info.mv ? 'MV ' + info.mv : ''].filter(Boolean).join(' · ');
    panel.querySelector('.mf-pack-rows').appendChild(row);

    const card = {
      index, container, row, info, state: 'open', bid: undefined,
      auctionUrl: info.href || '',
      junkBtn: row.querySelector('.mf-junk'),
      sellBtn: row.querySelector('.mf-sell'),
      keepBtn: row.querySelector('.mf-keep'),
      noteEl: row.querySelector('.mf-card-note'),
    };
    if (!info.junkBtn) { card.junkBtn.disabled = true; card.junkBtn.textContent = 'No junk btn'; }
    if (!card.auctionUrl) { card.sellBtn.textContent = 'No card link'; }

    card.junkAction = mfExtractJunkAction(container.outerHTML || '');
    if (!info.junkBtn && card.junkAction) {
      card.junkBtn.disabled = false; card.junkBtn.textContent = '🗑 Junk';
    }
    card.junkBtn.addEventListener('click', () => mfJunkCard(card, mfAllCards(panel), titleEl, statusEl));
    card.keepBtn.addEventListener('click', () => {
      if (mfBusy || card.state !== 'open') return;
      mfMarkCard(card, mfAllCards(panel), titleEl, 'kept', 'Kept');
    });
    card.sellBtn.addEventListener('click', () => mfSellTap(card, mfAllCards(panel), titleEl, statusEl));
    row._mfCard = card;
    return card;
  }
  function mfAllCards(panel) {
    return Array.from(panel.querySelectorAll('.mf-card-row')).map(r => r._mfCard).filter(Boolean);
  }
  function mfRenderSellButton(card) {
    if (card.bid == null) {
      card.sellBtn.textContent = 'No bid';
      card.sellBtn.disabled = true;
      card.sellBtn.classList.add('mf-nobid');
    } else {
      card.sellBtn.textContent = 'Sell @ ' + mfFormatPrice(card.bid);
      card.sellBtn.disabled = mfBusy || card.state !== 'open';
      card.sellBtn.classList.remove('mf-nobid');
    }
  }

  /* Junk: one tap, no confirm. Click the card's real junk control,
     suppressing window.confirm for that click and clicking through a
     DOM confirmation if one appears. */
  async function mfJunkCard(card, cards, titleEl, statusEl) {
    if (mfBusy || card.state !== 'open') return;
    if (!card.info.junkBtn && !card.junkAction) return;
    /* Inline-opened cards are imported nodes: the page's JS junk handler
       is not bound to them, so submit the copied junk form (fresh
       localid from the fetched pack page) / fetch the junk link. */
    if (card.junkAction) {
      mfSetBusy(cards, true);
      statusEl.textContent = 'Junking ' + card.info.name + '…';
      try {
        const a = card.junkAction;
        const url = mfIdentified(new URL(a.kind === 'link' ? a.href
          : (a.action || location.href), location.href).href);
        const opts = a.kind === 'link' ? {}
          : { method: a.method || 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: new URLSearchParams(a.fields).toString() };
        const { status, text } = await mfSpacedFetch(url, opts);
        const state = mfJunkResponseState(text, status);
        if (state === 'junked') {
          statusEl.textContent = '';
          mfMarkCard(card, cards, titleEl, 'junked', 'Junked');
        } else if (state === 'error') {
          statusEl.textContent = '⚠️ Junk rejected for ' + card.info.name +
            ' (stale localid/security?) — nothing auto-retried.';
          mfSetBusy(cards, false);
        } else {
          statusEl.textContent = '⚠️ Junk submitted for ' + card.info.name +
            ' but result unclear — verify on the deck before retrying.';
          mfMarkCard(card, cards, titleEl, 'pending', 'Junk submitted — verify');
        }
      } catch (e) {
        statusEl.textContent = '⚠️ Junk failed for ' + card.info.name + ': ' + e.message;
        mfSetBusy(cards, false);
      }
      return;
    }
    mfSetBusy(cards, true);
    statusEl.textContent = 'Junking ' + card.info.name + '…';
    const realConfirm = window.confirm;
    window.confirm = () => true;
    try {
      card.info.junkBtn.click();
      const deadline = Date.now() + 4000;
      let done = false;
      while (Date.now() < deadline) {
        await mfSleep(150);
        /* DOM confirmation modal: click its junk/confirm control. */
        const modalBtn = Array.from(document.querySelectorAll(
          'button, input[type="submit"], input[type="button"]')).find(el => {
          if (el.closest('#mf-pack-panel') || el.id === 'mf-primary' || el.id === 'mf-pack') return false;
          const t = ((el.textContent || '') + ' ' + (el.value || '')).trim().toLowerCase();
          const visible = el.offsetParent !== null || el.getClientRects().length;
          return visible && /^(junk|confirm|yes|ok|junk it|yes, junk)/.test(t);
        });
        if (modalBtn) { modalBtn.click(); continue; }
        const c = card.container;
        if (!document.contains(c) || c.classList.contains('mf-junked')
          || /(junked|removed|sold)/i.test(c.className || '')
          || !c.querySelector('.deckcard-junk-button')
          || (card.info.junkBtn.disabled && card.info.junkBtn.dataset.mfClicked)) {
          done = true; break;
        }
        if (card.info.junkBtn.disabled) card.info.junkBtn.dataset.mfClicked = '1';
      }
      if (done) {
        statusEl.textContent = '';
        mfMarkCard(card, cards, titleEl, 'junked', 'Junked');
      } else {
        /* No visible change: don't claim success, don't auto-retry. */
        statusEl.textContent = '⚠️ Junk for ' + card.info.name +
          ' showed no change — check the deck below; tap Junk again only if it is still there.';
        mfSetBusy(cards, false);
      }
    } catch (e) {
      statusEl.textContent = '⚠️ Junk failed for ' + card.info.name + ': ' + e.message;
      mfSetBusy(cards, false);
    } finally {
      window.confirm = realConfirm;
    }
  }

  /* Sell tap = preparation only: fetch the auction page FRESH for the
     current highest bid + current localid, then show the price confirm.
     The submit happens only on the Confirm tap, with that localid. */
  async function mfSellTap(card, cards, titleEl, statusEl) {
    if (mfBusy || card.state !== 'open' || !card.auctionUrl) return;
    mfSetBusy(cards, true);
    statusEl.textContent = 'Fetching current bid + localid for ' + card.info.name + '…';
    let form, bid;
    try {
      const { status, text } = await mfSpacedFetch(mfIdentified(card.auctionUrl));
      if (status >= 400) throw new Error('HTTP ' + status);
      bid = mfHighestBidFromHtml(text);
      form = mfExtractSellForm(text);
    } catch (e) {
      statusEl.textContent = '⚠️ Could not fetch auction page for ' + card.info.name +
        ' (' + e.message + ') — tap Sell to re-fetch.';
      mfSetBusy(cards, false);
      return;
    }
    card.bid = bid;
    mfRenderSellButton(card);
    if (bid == null) {
      statusEl.textContent = 'No standing bid for ' + card.info.name + ' anymore.';
      mfSetBusy(cards, false);
      return;
    }
    if (!form || !form.localid) {
      statusEl.textContent = '⚠️ No sell form/localid found for ' + card.info.name +
        ' — tap Sell to re-fetch.';
      mfSetBusy(cards, false);
      return;
    }
    statusEl.textContent = '';
    mfShowSellConfirm(card, cards, titleEl, statusEl, form, bid);
  }

  function mfShowSellConfirm(card, cards, titleEl, statusEl, form, bid) {
    const prevPrimary = { label: primaryLabel, cls: primaryCls, fn: primaryFn };
    const prevPack = packFn ? { label: packLabel, fn: packFn } : null;
    const overlay = document.createElement('div');
    overlay.id = 'mf-confirm';
    overlay.innerHTML = '<div class="mf-confirm-text"></div>' +
      '<div class="mf-confirm-sub">Confirm (bottom-right) sells at exactly this price, ' +
      'using the localid just fetched.' +
      (inlinePacks ? ' Cancel is the small button below.' : ' Cancel is bottom-left.') +
      '</div>' +
      (inlinePacks ? '<button type="button" id="mf-confirm-cancel" class="mf-secondary">✕ Cancel</button>' : '');
    overlay.querySelector('.mf-confirm-text').textContent =
      'Sell ' + card.info.name + ' for ' + mfFormatPrice(bid) + '?';
    document.body.appendChild(overlay);
    const restore = () => {
      overlay.remove();
      showPrimary(prevPrimary.label, prevPrimary.cls, prevPrimary.fn);
      if (inlinePacks) hidePack();
      else if (prevPack) showPack(prevPack.label, prevPack.fn);
      else hidePack();
    };
    if (inlinePacks) {
      hidePack();
      overlay.querySelector('#mf-confirm-cancel')
        .addEventListener('click', () => { restore(); mfSetBusy(cards, false); });
    } else {
      showPack('✕ Cancel', () => { restore(); mfSetBusy(cards, false); });
    }
    showPrimary('✓ Confirm sell @ ' + mfFormatPrice(bid), 'mf-go', async () => {
      if (mfBusy && overlay.dataset.submitting) return;
      overlay.dataset.submitting = '1';
      if (primaryBtn) primaryBtn.disabled = true;
      if (packBtn) packBtn.disabled = true;
      statusEl.textContent = 'Selling ' + card.info.name + ' @ ' + mfFormatPrice(bid) + '…';
      try {
        const action = mfIdentified(new URL(form.action || card.auctionUrl, location.href).href);
        const fields = mfAssembleSellFields(form, bid);
        const { status, text } = await mfSpacedFetch(action, {
          method: form.method || 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams(fields).toString(),
        });
        const state = mfSellResponseState(text, status);
        restore();
        if (state === 'sold') {
          statusEl.textContent = '';
          mfMarkCard(card, cards, titleEl, 'sold', 'Sold @ ' + mfFormatPrice(bid));
        } else if (state === 'placed') {
          statusEl.textContent = 'Ask placed @ ' + mfFormatPrice(bid) +
            ' but not matched — the bid may have gone. Check the card page.';
          mfMarkCard(card, cards, titleEl, 'placed', 'Ask placed @ ' + mfFormatPrice(bid));
        } else if (state === 'error') {
          statusEl.textContent = '⚠️ Sell rejected (stale localid / bid gone / security). ' +
            'Nothing auto-retried — tap Sell to re-fetch price + localid.';
          mfSetBusy(cards, false);
        } else {
          /* Unknown: submit may have landed. Never auto-retry (could
             double-sell); lock the card and say to verify. */
          statusEl.textContent = '⚠️ Sell submitted but result unclear — verify on the card page before trying again.';
          mfMarkCard(card, cards, titleEl, 'pending', 'Sell submitted — verify');
        }
      } catch (e) {
        restore();
        statusEl.textContent = '⚠️ Sell submit failed (' + e.message +
          ') — result unknown, verify before retrying. Nothing auto-retried.';
        mfMarkCard(card, cards, titleEl, 'pending', 'Sell unknown — verify');
      }
    });
  }


  /* ================= inline pack opening =================
     His tap on the gold left button fetches the open URL (same-origin,
     identified, sequential) and renders the revealed pack into the
     processing panel on THIS page — no deck-page navigation, no return
     to queue first. Fetched card containers are imported into a hidden
     holder; junk submits the copied junk form (see mfJunkCard), sell
     already fetches auction page + localid. Any failure says so plainly
     and turns the left button into the old deck-page route — one
     attempt per tap, never a loop. */
  function ensurePackPanel() {
    let panel = document.getElementById('mf-pack-panel');
    if (!panel) {
      panel = document.createElement('div');
      panel.id = 'mf-pack-panel';
      panel.innerHTML = '<div class="mf-pack-title">🎁 Pack</div>' +
        '<div class="mf-pack-status"></div><div class="mf-pack-rows"></div>' +
        '<div class="mf-pack-diag"></div>';
      document.body.insertBefore(panel, document.body.firstChild);
      document.body.classList.add('mf-packmode');
    } else if (!panel.querySelector('.mf-pack-diag')) {
      const d = document.createElement('div');
      d.className = 'mf-pack-diag';
      panel.appendChild(d);
    }
    return panel;
  }

  /* Broader card picking from a parsed document: containers in a pack
     section first, then all containers, then junk-button ancestors
     (if the container class changed). */
  function collectPackContainers(doc) {
    const all = Array.from(doc.querySelectorAll('.deckcard-container'));
    const inSection = all.filter(el =>
      el.closest('[class*="loot"], [id*="loot"], [class*="pack"], [id*="pack"], [class*="newcard"], [class*="new-card"]'));
    if (inSection.length) return inSection.slice(0, 12);
    if (all.length) return all.slice(0, 12);
    const seen = new Set(); const out = [];
    doc.querySelectorAll('.deckcard-junk-button').forEach(btn => {
      let el = btn;
      for (let i = 0; i < 6 && el.parentElement; i++) {
        el = el.parentElement;
        if (el.querySelector && el.querySelector('a[href*="card="]')) break;
      }
      if (el && !seen.has(el)) { seen.add(el); out.push(el); }
    });
    return out.slice(0, 12);
  }

  /* Render a fetched pack reveal into the panel. Returns true on cards. */
  async function renderFetchedPack(html, nation, diagInput) {
    let doc;
    try { doc = new DOMParser().parseFromString(html, 'text/html'); }
    catch (e) { return false; }
    const picked = collectPackContainers(doc);
    if (!picked.length) return false;
    inlineNextPack = !!doc.querySelector('.lootboxbutton, a[href*="open_loot_box"]')
      || mfDeckIndicatesPacks(doc.body && doc.body.textContent);
    let holder = document.getElementById('mf-inline-holder');
    if (holder) holder.remove();
    holder = document.createElement('div');
    holder.id = 'mf-inline-holder';
    holder.style.display = 'none';
    document.body.appendChild(holder);
    const containers = picked.map(el => {
      const node = document.importNode(el, true);
      holder.appendChild(node);
      return node;
    });
    openAttempt = 0;
    await initPackProcessing(containers);
    return true;
  }

  function showOpenFailure(nation, diag) {
    inlineBusy = false;
    const panel = ensurePackPanel();
    panel.querySelector('.mf-pack-title').textContent = '🎁 Pack didn\'t open';
    const canRetry = openAttempt < 2;
    panel.querySelector('.mf-pack-status').textContent =
      'That press didn\'t reveal a pack. ' +
      (canRetry
        ? 'Press the big button again to try the deck page\'s own open form/link — each try is your press, nothing auto-retries.'
        : 'Screenshot or copy the diagnostics below and send them over — they say exactly what came back.');
    const diagEl = panel.querySelector('.mf-pack-diag');
    diagEl.innerHTML = '<pre class="mf-diag"></pre>' +
      '<div class="mf-diag-actions">' +
      '<button type="button" class="mf-secondary" id="mf-copy-diag">Copy diagnostics</button>' +
      '<button type="button" class="mf-secondary" id="mf-deck-route">🎁 Open on deck page</button>' +
      '</div>';
    diagEl.querySelector('.mf-diag').textContent = diag.text;
    diagEl.querySelector('#mf-deck-route').addEventListener('click', () => {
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
    if (inlinePacks) {
      hidePack();
      if (canRetry) {
        showPrimary(mfOneButtonLabel('retry-open-fetch'), 'mf-packgold',
          () => openPackInline(nation));
        showEscape('⬅ Back to queue', backButton(returnUrl, itemId).fn);
      } else {
        showPrimary('⬅ Back to queue', 'mf-back', backButton(returnUrl, itemId).fn);
        hideEscape();
      }
    } else {
      showPack('🎁 Open on deck page', () => { location.href = deckUrl(nation); });
      showPrimary('⬅ Back to queue', 'mf-back', backButton(returnUrl, itemId).fn);
    }
  }

  /* Submit/fetch an extracted open action verbatim (+ our markers). */
  async function fetchOpenAction(action, nation) {
    if (action.kind === 'link') {
      const url = mfWithMarkers(new URL(action.href, location.href).href, markerParams());
      return mfSpacedFetch(url);
    }
    const url = mfWithMarkers(
      new URL(action.action || mfPlainDeckUrl(nation), location.href).href, markerParams());
    return mfSpacedFetch(url, {
      method: action.method || 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(action.fields).toString(),
    });
  }

  /* ONE press opens the pack, in place. Attempt order across presses
     (never auto-retried — each attempt is his press):
       1. The page's REAL open control: link/form copied verbatim and
          fetched, or button clicked in-page and the reveal observed
          (the standard community-script move: .lootboxbutton.click()).
       2. The deck page's own open form/link (chk/localid included),
          copied verbatim from a plain deck fetch; constructed
          ?open_loot_box=1 URL only if the deck has no such action.
     Failure shows diagnostics + Copy button. */
  async function openPackInline(nation) {
    if (inlineBusy || mfBusy) return;
    inlineBusy = true;
    inlineNextPack = false;
    const panel = ensurePackPanel();
    panel.querySelector('.mf-pack-status').textContent = 'Opening pack…';
    const diagEl = panel.querySelector('.mf-pack-diag');
    if (diagEl) diagEl.innerHTML = '';
    if (inlinePacks) {
      hidePack();
      const b = showPrimary(mfOneButtonLabel('opening'), 'mf-packgold', () => {});
      b.disabled = true;
    } else if (packBtn) {
      packBtn.disabled = true; packBtn.textContent = '🎁 Opening…';
    }
    const fail = (diagInput) => {
      openAttempt++;
      showOpenFailure(nation, mfOpenDiagnostics(diagInput));
    };
    try { sessionStorage.setItem('mf_open_pending',
      JSON.stringify({ nation, item: itemId, ts: Date.now() })); } catch (e) {}

    /* Attempt 1: real control on THIS page. */
    if (openAttempt === 0) {
      const ctrl = findOpenPackControl()
        || (lootBtn ? { kind: 'click', el: lootBtn } : null);
      if (ctrl && ctrl.kind === 'link' && ctrl.el.href) {
        try {
          const r = await mfSpacedFetch(mfWithMarkers(ctrl.el.href, markerParams()));
          inlineBusy = false;
          if (r.status < 400 && !mfLooksLikeLogin(r.text)
            && await renderFetchedPack(r.text, nation)) return;
          fail({ method: 'fetch page open link', status: r.status, url: r.url, html: r.text });
        } catch (e) {
          fail({ method: 'fetch page open link', url: ctrl.el.href, html: '', error: e.message });
        }
        return;
      }
      if (ctrl && ctrl.kind === 'form') {
        const action = mfExtractOpenPackAction(ctrl.el.outerHTML)
          || mfExtractOpenPackAction(document.documentElement.outerHTML);
        if (action) {
          try {
            const r = await fetchOpenAction(action, nation);
            inlineBusy = false;
            if (r.status < 400 && !mfLooksLikeLogin(r.text)
              && await renderFetchedPack(r.text, nation)) return;
            fail({ method: 'submit page open form (verbatim)', status: r.status, url: r.url, html: r.text });
          } catch (e) {
            fail({ method: 'submit page open form (verbatim)', url: location.href, html: '', error: e.message });
          }
          return;
        }
      }
      if (ctrl && ctrl.el.closest && ctrl.el.closest('form')) {
        const action = mfExtractOpenPackAction(ctrl.el.closest('form').outerHTML);
        if (action) {
          try {
            const r = await fetchOpenAction(action, nation);
            inlineBusy = false;
            if (r.status < 400 && !mfLooksLikeLogin(r.text)
              && await renderFetchedPack(r.text, nation)) return;
            fail({ method: 'submit open-button form (verbatim)', status: r.status, url: r.url, html: r.text });
          } catch (e) {
            fail({ method: 'submit open-button form (verbatim)', url: location.href, html: '', error: e.message });
          }
          return;
        }
      }
      if (ctrl) {
        /* Button: click the real control, watch for the reveal. If the
           click navigates instead, mf_open_pending + markers mean the
           landing page picks up pack processing / the one button. */
        const before = document.querySelectorAll('.deckcard-container').length;
        try { carryParams(ctrl.el); } catch (e) {}
        try { ctrl.el.click(); } catch (e) {
          fail({ method: 'click page open button', url: location.href,
            html: document.documentElement.outerHTML, error: e.message });
          return;
        }
        const deadline = Date.now() + 6000;
        while (Date.now() < deadline) {
          await mfSleep(250);
          const found = findPackCards();
          const nowCount = document.querySelectorAll('.deckcard-container').length;
          if (found.length && (nowCount > before || /open_loot_box/.test(location.href)
            || found.some(el => el.closest('[class*="loot"], [class*="pack"], [class*="newcard"]')))) {
            inlineBusy = false;
            openAttempt = 0;
            inlineNextPack = !!document.querySelector('.lootboxbutton, a[href*="open_loot_box"]');
            await initPackProcessing(found);
            return;
          }
        }
        fail({ method: 'click page open button (no reveal in 6s)', url: location.href,
          html: document.documentElement.outerHTML,
          error: 'clicked the page open control; no pack cards appeared' });
        return;
      }
      /* No control on this page: fall through to deck fetch this press. */
      openAttempt = 1;
    }

    /* Attempt 2: deck page's own open form/link verbatim, else the
       constructed ?open_loot_box=1 URL (no template-overall=none). */
    try {
      let action = isDeck
        ? mfExtractOpenPackAction(document.documentElement.outerHTML) : null;
      let deckDiag = null;
      if (!action) {
        const deck = await mfSpacedFetch(mfPlainDeckUrl(nation, markerParams()));
        deckDiag = deck;
        if (deck.status < 400 && !mfLooksLikeLogin(deck.text)) {
          action = mfExtractOpenPackAction(deck.text);
        }
      }
      if (action) {
        const r = await fetchOpenAction(action, nation);
        inlineBusy = false;
        if (r.status < 400 && !mfLooksLikeLogin(r.text)
          && await renderFetchedPack(r.text, nation)) return;
        fail({ method: 'deck open form/link verbatim', status: r.status, url: r.url, html: r.text });
        return;
      }
      const r = await mfSpacedFetch(mfInlineOpenUrl(nation, markerParams()));
      inlineBusy = false;
      if (r.status < 400 && !mfLooksLikeLogin(r.text)
        && await renderFetchedPack(r.text, nation)) return;
      fail({ method: 'constructed ?open_loot_box=1 (no open form/link on deck)',
        status: r.status, url: r.url, html: r.text,
        error: deckDiag && mfLooksLikeLogin(deckDiag.text)
          ? 'deck fetch returned a login page — log in as this nation first' : '' });
    } catch (e) {
      fail({ method: 'deck fetch / open fetch', url: location.href, html: '', error: e.message });
    }
  }

  function showLogin(nation) {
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

    if (!password) {
      const note = document.createElement('p');
      note.textContent = 'No password saved yet. Tap ⚙ Settings (bottom-right), enter your shared puppet password — it lives only on this phone — enter the same password in the sheet too, for its API queue — then come back.';
      wrap.appendChild(note);
      document.body.appendChild(wrap);
      showPrimary('⚙ Settings', 'mf-go', showSettings);
      return;
    }

    /* Build the login form exactly like SCS does, but the submit is the
       giant button itself — your tap is the restricted action. */
    const form = document.createElement('form');
    form.method = 'POST';
    const sep = url.search ? '&' : '?';
    const main = creds.main || 'unknown';
    form.action = url.href + sep + 'script=MobileFarm__by_9003__usedBy_'
      + encodeURIComponent(main) + '&userclick=' + Date.now();
    form.innerHTML =
      '<input type="hidden" name="logging_in" value="1">' +
      '<input type="hidden" name="nation" value="">' +
      '<input type="hidden" name="password" value="">' +
      '<label class="mf-auto"><input type="checkbox" name="autologin" value="yes" checked> stay logged in</label>';
    form.querySelector('[name=nation]').value = nation;
    form.querySelector('[name=password]').value = password;

    /* The submit IS the fixed bottom-right proceed button — same spot as
       Next/Answer/Back everywhere else. Your tap submits the login. */
    const submit = document.createElement('button');
    submit.type = 'submit';
    submit.id = 'mf-primary';
    submit.className = 'mf-go';
    submit.textContent = '👆 Log in as ' + nation.replace(/_/g, ' ');
    attachSwipe(submit, () => {
      if (form.requestSubmit) form.requestSubmit(submit);
      else submit.click();
    }, false);
    form.appendChild(submit);
    wrap.appendChild(form);
    document.body.appendChild(wrap);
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
  function loadCreds() {
    let raw = gmGet('mf_creds') || safeLs('mf_creds');
    let c = { main: '', shared: '', overrides: {} };
    try { if (raw) c = Object.assign(c, JSON.parse(raw)); } catch (e) { /* keep defaults */ }
    return c;
  }
  function saveCreds(c) {
    const raw = JSON.stringify(c);
    gmSet('mf_creds', raw);
    try { localStorage.setItem('mf_creds', raw); } catch (e) { /* ignore */ }
  }

  function loadPrefs() {
    let p = { inlinePacks: true };
    try {
      const raw = gmGet('mf_prefs') || safeLs('mf_prefs');
      if (raw) p = Object.assign(p, JSON.parse(raw));
    } catch (e) { /* defaults */ }
    return p;
  }
  function savePrefs(p) {
    const raw = JSON.stringify(Object.assign(loadPrefs(), p));
    gmSet('mf_prefs', raw);
    try { localStorage.setItem('mf_prefs', raw); } catch (e) { /* ignore */ }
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
      '<h2>Mobile Farm settings</h2>' +
      '<p>Enter the same password here and in the sheet: the sheet uses its copy for the API queue, this copy switches logins. ' +
      'Stored only on this phone (userscript storage / this site\'s localStorage). ' +
      'Sent only to nationstates.net when you tap a login button.</p>' +
      '<label>Main nation<input id="mf-set-main" autocapitalize="none"></label>' +
      '<label>Shared puppet password<input id="mf-set-shared" type="password"></label>' +
      '<label>Per-nation overrides (nation,password per line)' +
      '<textarea id="mf-set-over" rows="4" autocapitalize="none"></textarea></label>' +
      '<label style="display:flex;gap:10px;align-items:center;font-size:16px;color:#f2f4fa">' +
      '<input type="checkbox" id="mf-set-inline" style="width:26px;height:26px"> ' +
      'Open packs inline — one button does everything</label>' +
      '<p>On: the big bottom-right button becomes 🎁 Open pack and opens it in place — no bottom-left button. Off = old route: bottom-left pack button goes to the deck page and taps its open-pack button. ' +
      'The sheet\'s Setup checkbox sends this preference with each link and wins when present.</p>' +
      '<button type="button" id="mf-set-save" class="mf-btn mf-go">Save</button>' +
      '<button type="button" id="mf-set-close" class="mf-btn">Close</button>' +
      '</div>';
    document.body.appendChild(overlay);
    overlay.querySelector('#mf-set-main').value = creds.main || '';
    overlay.querySelector('#mf-set-shared').value = creds.shared || '';
    overlay.querySelector('#mf-set-over').value = overrideText;
    overlay.querySelector('#mf-set-inline').checked = inlinePacks;
    overlay.querySelector('#mf-set-close').addEventListener('click', () => overlay.remove());
    overlay.querySelector('#mf-set-save').addEventListener('click', () => {
      const overrides = {};
      overlay.querySelector('#mf-set-over').value.split(/\r?\n/).forEach(line => {
        const i = line.indexOf(',');
        if (i > 0) overrides[line.slice(0, i).trim().toLowerCase().replace(/\s+/g, '_')] = line.slice(i + 1).trim();
      });
      savePrefs({ inlinePacks: overlay.querySelector('#mf-set-inline').checked });
      saveCreds({
        main: overlay.querySelector('#mf-set-main').value.trim(),
        shared: overlay.querySelector('#mf-set-shared').value,
        overrides,
      });
      overlay.remove();
      location.reload(); /* re-render with the new credentials; no action fired */
    });
  }

  function disableOtherSubmitsLater() { /* placeholder: login path disables eagerly */ }

  function injectStyles() {
    const style = document.createElement('style');
    style.textContent = `
      #mf-primary{position:fixed;z-index:99999;width:calc(50vw - 18px);height:200px;
        right:calc(12px + env(safe-area-inset-right));bottom:calc(16px + env(safe-area-inset-bottom));
        font-size:28px;font-weight:700;border:0;border-radius:22px;padding:16px;
        background:#37c978;color:#06240f;box-shadow:0 6px 24px rgba(0,0,0,.5);
        touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;
        will-change:transform}
      #mf-pack{position:fixed;z-index:99999;width:calc(50vw - 18px);height:200px;
        left:calc(12px + env(safe-area-inset-left));bottom:calc(16px + env(safe-area-inset-bottom));
        font-size:28px;font-weight:700;border:0;border-radius:22px;padding:16px;
        background:#e0a02b;color:#2b1a02;box-shadow:0 6px 24px rgba(0,0,0,.5);
        touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;
        will-change:transform}
      #mf-primary::after,#mf-pack::after{content:"tap or swipe ↑";display:block;margin-top:10px;
        font-size:15px;font-weight:600;opacity:.75}
      #mf-primary:active,#mf-pack:active{filter:brightness(1.25)}
      #mf-primary.mf-swiping,#mf-pack.mf-swiping{filter:brightness(1.3)}
      #mf-primary.mf-back{background:#2b8fe0;color:#04182b}
      #mf-primary.mf-go{background:#37c978;color:#06240f}
      #mf-primary.mf-packgold{background:#e0a02b;color:#2b1a02}
      .mf-diag{white-space:pre-wrap;word-break:break-word;background:#0d1119;color:#ffd479;
        border-radius:12px;padding:12px;font-size:13px;line-height:1.5;margin:10px 0}
      .mf-diag-actions{display:flex;gap:8px}
      .mf-secondary{flex:1;min-height:56px;font-size:16px;font-weight:700;border:0;
        border-radius:12px;background:#2a3350;color:#f2f4fa;padding:12px}
      #mf-confirm-cancel{width:100%;margin-top:14px}
      .mf-gear{position:fixed;z-index:99999;top:calc(10px + env(safe-area-inset-top));
        right:calc(10px + env(safe-area-inset-right));width:52px;height:52px;font-size:24px;
        border:0;border-radius:14px;background:#2a3350;color:#f2f4fa}
      #mf-login{position:fixed;inset:0;z-index:99998;background:rgba(16,19,26,.97);color:#f2f4fa;
        display:flex;flex-direction:column;justify-content:center;padding:24px 24px 240px;
        font-family:-apple-system,system-ui,sans-serif}
      .mf-login-title{font-size:28px;font-weight:700;margin-bottom:20px;text-align:center}
      .mf-auto{display:block;text-align:center;margin:12px;color:#9aa4bd}
      .mf-escape{position:fixed;top:calc(10px + env(safe-area-inset-top));left:calc(10px + env(safe-area-inset-left));z-index:99999;
        background:#2a3350;color:#f2f4fa;border:0;border-radius:12px;padding:14px 16px;font-size:16px}
      /* compact dilemma: giant touch options, fluff hidden (CompactorRand, touch-sized) */
      body.mf-compact > *:not(#dilemma):not(#main):not(.mf-escape):not(#mf-primary):not(#mf-pack):not(.mf-gear){display:none!important}
      body.mf-compact .dilemmapaper,body.mf-compact .smalltext{display:none!important}
      body.mf-compact ol{list-style:none;padding:0;margin:0}
      body.mf-compact{padding-bottom:240px} body.mf-compact button.mf-option{display:block;width:100%;min-height:76px;font-size:20px;
        margin:12px 0;border-radius:16px;white-space:normal;text-align:left;padding:18px}
      body.mf-compact button.mf-chosen{outline:4px solid #37c978;font-weight:700}
      body.mf-compact button.mf-dismiss{opacity:.55;min-height:56px;width:100%;margin-top:24px;border-radius:12px}
      #mf-settings{position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,.65);
        display:flex;align-items:center;justify-content:center;padding:16px;
        font-family:-apple-system,system-ui,sans-serif}
      .mf-modal{background:#1b2030;color:#f2f4fa;border-radius:16px;padding:20px;width:100%;max-width:440px}
      .mf-modal label{display:block;margin:12px 0 4px;font-size:14px;color:#9aa4bd}
      .mf-modal input,.mf-modal textarea{width:100%;font-size:17px;padding:12px;border-radius:10px;
        border:1px solid #333c55;background:#121625;color:#f2f4fa;box-sizing:border-box}
      .mf-modal .mf-btn{width:100%;min-height:64px;margin-top:12px;font-size:20px;font-weight:700;border:0;border-radius:14px;background:#2a3350;color:#f2f4fa}
      .mf-modal .mf-go{background:#37c978;color:#06240f}
      /* pack processing: cards pulled to the top, chrome minimized */
      body.mf-packmode #banner,body.mf-packmode #header,body.mf-packmode header,
      body.mf-packmode nav,body.mf-packmode .banner{display:none!important}
      body.mf-packmode{padding-bottom:240px}
      .mf-original-hidden{display:none!important}
      #mf-pack-panel{position:relative;z-index:99990;margin:calc(8px + env(safe-area-inset-top)) 8px 16px;
        background:#141926;color:#f2f4fa;border-radius:18px;padding:14px;
        font-family:-apple-system,system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.5)}
      .mf-pack-title{font-size:22px;font-weight:800;margin-bottom:6px}
      .mf-pack-status{font-size:16px;color:#ffd479;min-height:20px;margin-bottom:8px}
      .mf-card-row{display:flex;gap:12px;align-items:center;background:#1e2538;
        border-radius:14px;padding:10px;margin:10px 0}
      .mf-card-img{width:56px;height:78px;object-fit:cover;border-radius:8px;flex:0 0 auto}
      .mf-card-main{flex:1;min-width:0}
      .mf-card-name{font-size:19px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .mf-card-meta{font-size:14px;color:#9aa4bd;margin:2px 0}
      .mf-card-note{font-size:14px;color:#ffd479;min-height:18px}
      .mf-card-actions{display:flex;gap:8px;margin-top:6px}
      .mf-card-actions button{flex:1;min-height:64px;font-size:18px;font-weight:800;
        border:0;border-radius:12px;padding:8px 4px}
      .mf-card-actions .mf-junk{background:#c0392b;color:#fff}
      .mf-card-actions .mf-sell{background:#37c978;color:#06240f}
      .mf-card-actions .mf-keep{background:#2a3350;color:#f2f4fa;flex:0 0 76px}
      .mf-card-actions button:disabled{opacity:.38}
      .mf-card-actions .mf-nobid{background:#2a3350;color:#9aa4bd}
      .mf-card-done{opacity:.45}
      #mf-confirm{position:fixed;z-index:99998;left:12px;right:12px;
        bottom:calc(232px + env(safe-area-inset-bottom));background:#1b2030;color:#f2f4fa;
        border:3px solid #37c978;border-radius:18px;padding:18px;text-align:center;
        font-family:-apple-system,system-ui,sans-serif;box-shadow:0 10px 32px rgba(0,0,0,.6)}
      .mf-confirm-text{font-size:26px;font-weight:800}
      .mf-confirm-sub{font-size:15px;color:#9aa4bd;margin-top:8px}
    `;
    document.head.appendChild(style);
  }
}
