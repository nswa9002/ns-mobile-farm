// ==UserScript==
// @name         Card Market Default
// @namespace    ns-mobile-farm
// @version      1.1.0
// @description  On NationStates card pages (except transfer card 6271913 season 4), defaults the ask box to the highest current bid and the bid box to the lowest current ask, read from the page's own market table; market value comes from the "Market Value (estimated)" row. A box whose value is below market value is highlighted red. Overwrites the page's initial box values once on load, never overwrites user edits, never submits anything.
// @match        https://www.nationstates.net/page=deck/card=*
// @match        https://www.nationstates.net/*/page=deck/card=*
// @exclude      https://www.nationstates.net/page=deck/card=6271913/season=4*
// @exclude      https://www.nationstates.net/*/page=deck/card=6271913/season=4*
// @grant        none
// @run-at       document-end
// ==/UserScript==

'use strict';

/* ---- pure helpers (unit-tested in test-queue.js) ---- */
const CMD_VERSION = '1.1.0';
const CMD_TRANSFER_CARD = '6271913';
const CMD_TRANSFER_SEASON = '4';

function cmdParseCardPage(href) {
  const s = String(href || '');
  const card = s.match(/card=(\d+)/);
  const season = s.match(/season=(\d+)/);
  return {
    isCardPage: /page=deck\b/.test(s) && !!card,
    cardId: card ? card[1] : null,
    season: season ? season[1] : null,
  };
}
function cmdIsTransferCard(href) {
  const p = cmdParseCardPage(href);
  return p.isCardPage && p.cardId === CMD_TRANSFER_CARD &&
    p.season === CMD_TRANSFER_SEASON;
}
function cmdShouldRun(href) {
  const p = cmdParseCardPage(href);
  return p.isCardPage && !cmdIsTransferCard(href);
}
function cmdParsePrice(text) {
  if (text == null) return null;
  const m = String(text).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const v = Number(m[0]);
  return Number.isFinite(v) ? v : null;
}
function cmdFormatPrice(n) {
  const v = Number(n);
  return Number.isFinite(v) ? v.toFixed(2) : '';
}
/* Best opposite prices from market rows. Rows are plain descriptors
   {kind: 'bid'|'ask', priceText} gathered from the page's unmatched
   offer rows (.cardauctionunmatchedrow-bid / -ask, .cardprice). */
function cmdBestPrices(rows) {
  let highestBid = null, lowestAsk = null, bids = 0, asks = 0;
  for (const r of rows || []) {
    if (!r) continue;
    const v = cmdParsePrice(r.priceText);
    if (v == null || v <= 0) continue;
    if (r.kind === 'bid') {
      bids++;
      if (highestBid == null || v > highestBid) highestBid = v;
    } else if (r.kind === 'ask') {
      asks++;
      if (lowestAsk == null || v < lowestAsk) lowestAsk = v;
    }
  }
  return { highestBid, lowestAsk, bids, asks };
}
/* Market value from candidate texts. The card page's own row is
   "Market Value (estimated) 0.20" — that exact label wins. (v1.0.0
   allowed only 12 non-digits between label and number; "(estimated)"
   plus spacing is 13+, so the row never parsed.) A bare price only
   counts when it came from the MV element itself (flagged). */
function cmdParseMarketValueDetailed(cands) {
  const list = (cands || []).filter(Boolean).map((c) => ({
    text: String(c.text || '').replace(/\s+/g, ' ').trim(),
    fromMvElement: !!c.fromMvElement,
    source: c.source || null,
  }));
  for (const c of list) {
    const exact = c.text.match(
      /market\s*value\s*\(estimated\)\s*:?\s*([\d,]+(?:\.\d+)?)/i);
    if (exact) return { value: cmdParsePrice(exact[1]),
      source: c.source || 'Market Value (estimated) row' };
  }
  for (const c of list) {
    const labelled = c.text.match(
      /(?:market\s*value|\bmv\b)(?:\s*\([^)]*\))?\s*:?\s*([\d,]+(?:\.\d+)?)/i);
    if (labelled) return { value: cmdParsePrice(labelled[1]),
      source: c.source || 'market value label' };
    if (c.fromMvElement) {
      const v = cmdParsePrice(c.text);
      if (v != null && v > 0)
        return { value: v, source: c.source || 'MV element' };
    }
  }
  return { value: null, source: null };
}
function cmdParseMarketValue(cands) {
  return cmdParseMarketValueDetailed(cands).value;
}
/* Blank, 0, or 0.00 — reported in diagnostics, no longer a fill gate:
   the page pre-fills the boxes with its own default, and v1.0.0
   treating that as "already set" is why nothing filled. */
function cmdIsEmptyDefault(value) {
  const s = String(value == null ? '' : value).trim();
  if (!s) return true;
  const v = cmdParsePrice(s);
  return v != null && v === 0;
}
/* What each box should get on load: ask <- highest bid, bid <-
   lowest ask, overwriting whatever initial value the page put there
   exactly once. Box state: {found, value, userEdited} (a bare string
   is treated as a found box with that value). A box the user is
   already editing, a missing box, or a side with no offers is left
   alone, with the reason named for the diagnostics chip. */
function cmdBoxState(state) {
  if (state && typeof state === 'object') return {
    found: state.found !== false,
    value: state.value == null ? '' : String(state.value),
    userEdited: !!state.userEdited,
  };
  return { found: state != null,
    value: state == null ? '' : String(state), userEdited: false };
}
function cmdFillOne(price, state, noOfferReason) {
  const s = cmdBoxState(state);
  if (!s.found) return { value: null, reason: 'box not found' };
  if (s.userEdited)
    return { value: null, reason: 'user already editing' };
  if (price == null) return { value: null, reason: noOfferReason };
  return { value: price, reason: null };
}
function cmdFillPlan(best, askState, bidState) {
  const b = best || {};
  const ask = cmdFillOne(b.highestBid, askState, 'no bids on page');
  const bid = cmdFillOne(b.lowestAsk, bidState, 'no asks on page');
  return { ask: ask.value, bid: bid.value,
    askReason: ask.reason, bidReason: bid.reason };
}
/* One box's diagnostics: name, page value found, what happened. */
function cmdBoxDiag(label, boxName, state, fillValue, reason) {
  const s = cmdBoxState(state);
  if (!s.found) return label + ' box ' + boxName + ' not found';
  const was = s.value.trim() === '' ? '(blank)' : '"' + s.value.trim() + '"';
  if (fillValue != null)
    return label + ' ' + boxName + ' ' + was + '→' +
      cmdFormatPrice(fillValue);
  return label + ' ' + boxName + ' ' + was + ' not filled: ' +
    (reason || 'unknown');
}
/* Red when the box's current value is a real price below MV. */
function cmdIsBelowMv(value, mv) {
  const v = cmdParsePrice(value);
  return v != null && v > 0 && mv != null && mv > 0 && v < mv;
}
function cmdStatusLine(best, mv, plan, diag) {
  const b = best || {}, p = plan || {}, d = diag || {};
  const fmt = (v) => v == null ? 'none' : cmdFormatPrice(v);
  const filled = [];
  if (p.ask != null) filled.push('ask←' + fmt(p.ask));
  if (p.bid != null) filled.push('bid←' + fmt(p.bid));
  return 'Market default: MV ' + fmt(mv) +
    (d.mvSource ? ' (' + d.mvSource + ')' : '') +
    ' · high bid ' + fmt(b.highestBid) +
    ' · low ask ' + fmt(b.lowestAsk) +
    (filled.length ? ' · filled ' + filled.join(', ')
      : ' · nothing filled') +
    (d.boxes ? ' · ' + d.boxes : '') +
    ' · red = below MV';
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    CMD_VERSION, CMD_TRANSFER_CARD, CMD_TRANSFER_SEASON,
    cmdParseCardPage, cmdIsTransferCard, cmdShouldRun, cmdParsePrice,
    cmdFormatPrice, cmdBestPrices, cmdParseMarketValue,
    cmdParseMarketValueDetailed, cmdIsEmptyDefault, cmdBoxState,
    cmdFillPlan, cmdBoxDiag, cmdIsBelowMv, cmdStatusLine,
  };
}

/* ---- page side ---- */
function cmdInit() {
  if (!cmdShouldRun(location.href)) return;

  /* Box lookup: by name first; fallback to the text/number input in
     the same form as the exact-labelled submit button, so a renamed
     box still fills and the chip names what was actually wired. */
  function findBox(name, submitLabel) {
    const byName = document.querySelector('input[name="' + name + '"]');
    if (byName) return { box: byName, via: 'name' };
    const submits = document.querySelectorAll(
      'input[type="submit"], button[type="submit"], button');
    for (const s of submits) {
      const label = (s.value || s.textContent || '')
        .replace(/\s+/g, ' ').trim();
      if (label !== submitLabel) continue;
      const form = s.form || s.closest('form');
      if (!form) continue;
      const input = form.querySelector(
        'input[type="text"], input[type="number"], input:not([type])');
      if (input) return { box: input, via: 'form of "' + submitLabel + '"' };
    }
    return { box: null, via: null };
  }
  const askFound = findBox('auction_ask', 'Submit offer to sell');
  const bidFound = findBox('auction_bid', 'Submit Bid to Buy');
  const askBox = askFound.box, bidBox = bidFound.box;

  /* Market rows: unmatched bid/ask rows, price in .cardprice. */
  const rows = [];
  document.querySelectorAll(
    '.cardauctionunmatchedrow-bid, .cardauctionunmatchedrow-ask'
  ).forEach((row) => {
    const kind = row.classList.contains('cardauctionunmatchedrow-bid')
      ? 'bid' : 'ask';
    const priceEl = row.querySelector('.cardprice') || row;
    rows.push({ kind, priceText: priceEl.textContent });
  });
  const best = cmdBestPrices(rows);

  /* MV candidates: the page's "Market Value (estimated)" row first
     (table row or any short labelled element), MV badge after. The
     row scan always runs — a badge alone must not shadow the row. */
  const mvCands = [];
  document.querySelectorAll('tr, td, th, span, div, p, li')
    .forEach((el) => {
      const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (t.length <= 80 && /market\s*value\s*\(estimated\)/i.test(t))
        mvCands.push({ text: t, fromMvElement: false,
          source: 'Market Value (estimated) row' });
    });
  document.querySelectorAll(
    '.deckcard-card-mv, [class*="card-mv"], [class*="market-value"]'
  ).forEach((el) => mvCands.push(
    { text: el.textContent, fromMvElement: true, source: 'MV element' }));
  if (!mvCands.length) {
    document.querySelectorAll('tr, td, th, span, div, p, li')
      .forEach((el) => {
        const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (t.length <= 80 && /market\s*value/i.test(t))
          mvCands.push({ text: t, fromMvElement: false,
            source: 'market value label' });
      });
  }
  const mvInfo = cmdParseMarketValueDetailed(mvCands);
  const mv = mvInfo.value;

  /* Initial state before we touch anything; a focused box counts as
     the user already editing and is never overwritten. */
  function initialState(box) {
    return { found: !!box, value: box ? box.value : '',
      userEdited: !!box && document.activeElement === box };
  }
  const askState = initialState(askBox);
  const bidState = initialState(bidBox);
  const plan = cmdFillPlan(best, askState, bidState);

  const userEdited = { ask: askState.userEdited, bid: bidState.userEdited };
  let filling = false;
  function setBox(box, value) {
    if (!box || value == null) return;
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype, 'value');
    filling = true;
    try {
      if (setter && setter.set) setter.set.call(box, cmdFormatPrice(value));
      else box.value = cmdFormatPrice(value);
      box.dispatchEvent(new Event('input', { bubbles: true }));
      box.dispatchEvent(new Event('change', { bubbles: true }));
    } finally { filling = false; }
  }
  function paint(box) {
    if (!box) return;
    if (cmdIsBelowMv(box.value, mv)) {
      box.style.setProperty('background-color', '#f8d7da', 'important');
      box.style.setProperty('border', '2px solid #c0392b', 'important');
      box.style.setProperty('color', '#7b1a12', 'important');
      box.title = 'Below market value (' + cmdFormatPrice(mv) + ')';
    } else {
      box.style.removeProperty('background-color');
      box.style.removeProperty('border');
      box.style.removeProperty('color');
      if (/^Below market value/.test(box.title || '')) box.title = '';
    }
  }

  /* Diagnostics chip: MV + source, best prices, each box's name,
     page value found, and filled-or-why-not. */
  const chip = document.createElement('div');
  chip.id = 'cmd-status';
  function boxName(found, fallback) {
    if (!found.box) return fallback;
    const n = found.box.name || '(unnamed)';
    return found.via === 'name' ? n : n + ' via ' + found.via;
  }
  function renderChip(extra) {
    chip.textContent = cmdStatusLine(best, mv, plan, {
      mvSource: mvInfo.source,
      boxes: cmdBoxDiag('ask', boxName(askFound, 'auction_ask'),
          askState, plan.ask, plan.askReason) + '; ' +
        cmdBoxDiag('bid', boxName(bidFound, 'auction_bid'),
          bidState, plan.bid, plan.bidReason),
    }) + (extra || '') + ' · v' + CMD_VERSION;
  }
  chip.style.cssText = 'position:fixed;left:8px;right:8px;' +
    'bottom:calc(8px + env(safe-area-inset-bottom));z-index:2147483646;' +
    'background:rgba(16,24,43,.92);color:#f3e9cf;border:1px solid #c9a227;' +
    'border-radius:8px;padding:6px 10px;font:12px/1.4 sans-serif;' +
    'text-align:center;pointer-events:none';
  document.body.appendChild(chip);

  /* Overwrite the page's initial values once. Listeners attach after
     the fill, so our own input events don't read as user edits; from
     then on any edit is the user's and is never refilled over. */
  setBox(askBox, plan.ask);
  setBox(bidBox, plan.bid);
  [['ask', askBox], ['bid', bidBox]].forEach(([side, box]) => {
    if (!box) return;
    paint(box);
    box.addEventListener('input', () => {
      if (!filling) userEdited[side] = true;
      paint(box);
    });
    box.addEventListener('change', () => paint(box));
  });
  renderChip();

  /* If page JS restores its own default after us, put ours back once —
     only while the user hasn't touched the box. */
  setTimeout(() => {
    let restored = false;
    [['ask', askBox, plan.ask], ['bid', bidBox, plan.bid]]
      .forEach(([side, box, value]) => {
        if (!box || value == null || userEdited[side]) return;
        if (box.value !== cmdFormatPrice(value)) {
          setBox(box, value);
          paint(box);
          restored = true;
        }
      });
    if (restored) renderChip(' · page default overwritten again');
    chip.style.opacity = '0.55';
  }, 1000);
}

if (typeof document !== 'undefined' && typeof location !== 'undefined') {
  try { cmdInit(); } catch (e) {
    try {
      const chip = document.createElement('div');
      chip.textContent = 'Market default error: ' +
        (e && e.message ? e.message : e);
      chip.style.cssText = 'position:fixed;left:8px;right:8px;bottom:8px;' +
        'z-index:2147483646;background:#7b1a12;color:#fff;' +
        'border-radius:8px;padding:6px 10px;font:12px sans-serif;' +
        'text-align:center';
      document.body.appendChild(chip);
    } catch (_) { /* page has no body yet; nothing to show on */ }
  }
}
