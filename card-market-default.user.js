// ==UserScript==
// @name         Card Market Default
// @namespace    ns-mobile-farm
// @version      1.0.0
// @description  On NationStates card pages (except transfer card 6271913 season 4), defaults the ask box to the highest current bid and the bid box to the lowest current ask, read from the page's own market table. A box whose value is below the card's market value is highlighted red. Fills only empty/default boxes, never overwrites edits, never submits anything.
// @match        https://www.nationstates.net/page=deck/card=*
// @match        https://www.nationstates.net/*/page=deck/card=*
// @exclude      https://www.nationstates.net/page=deck/card=6271913/season=4*
// @exclude      https://www.nationstates.net/*/page=deck/card=6271913/season=4*
// @grant        none
// @run-at       document-end
// ==/UserScript==

'use strict';

/* ---- pure helpers (unit-tested in test-queue.js) ---- */
const CMD_VERSION = '1.0.0';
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
/* Market value from candidate texts (MV badge / labelled lines).
   Prefers an explicit "market value"/"MV" label; a bare price only
   counts when it came from the MV element itself (flagged). */
function cmdParseMarketValue(cands) {
  for (const c of cands || []) {
    if (!c) continue;
    const t = String(c.text || '').replace(/\s+/g, ' ').trim();
    const labelled = t.match(
      /(?:market\s*value|\bmv\b)\D{0,12}?([\d,]+(?:\.\d+)?)/i);
    if (labelled) return cmdParsePrice(labelled[1]);
    if (c.fromMvElement) {
      const v = cmdParsePrice(t);
      if (v != null && v > 0) return v;
    }
  }
  return null;
}
/* Fill only an empty/default box: blank, 0, or 0.00. Anything the
   page or user already put there is left alone. */
function cmdIsEmptyDefault(value) {
  const s = String(value == null ? '' : value).trim();
  if (!s) return true;
  const v = cmdParsePrice(s);
  return v != null && v === 0;
}
/* What each box should get: ask <- highest bid, bid <- lowest ask.
   null when that side has no offers or the box is not empty/default. */
function cmdFillPlan(best, askValue, bidValue) {
  const b = best || {};
  return {
    ask: b.highestBid != null && cmdIsEmptyDefault(askValue)
      ? b.highestBid : null,
    bid: b.lowestAsk != null && cmdIsEmptyDefault(bidValue)
      ? b.lowestAsk : null,
  };
}
/* Red when the box's current value is a real price below MV. */
function cmdIsBelowMv(value, mv) {
  const v = cmdParsePrice(value);
  return v != null && v > 0 && mv != null && mv > 0 && v < mv;
}
function cmdStatusLine(best, mv, plan) {
  const b = best || {}, p = plan || {};
  const fmt = (v) => v == null ? 'none' : cmdFormatPrice(v);
  const filled = [];
  if (p.ask != null) filled.push('ask←' + fmt(p.ask));
  if (p.bid != null) filled.push('bid←' + fmt(p.bid));
  return 'Market default: MV ' + fmt(mv) +
    ' · high bid ' + fmt(b.highestBid) +
    ' · low ask ' + fmt(b.lowestAsk) +
    (filled.length ? ' · filled ' + filled.join(', ')
      : ' · nothing filled') +
    ' · red = below MV';
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    CMD_VERSION, CMD_TRANSFER_CARD, CMD_TRANSFER_SEASON,
    cmdParseCardPage, cmdIsTransferCard, cmdShouldRun, cmdParsePrice,
    cmdFormatPrice, cmdBestPrices, cmdParseMarketValue,
    cmdIsEmptyDefault, cmdFillPlan, cmdIsBelowMv, cmdStatusLine,
  };
}

/* ---- page side ---- */
function cmdInit() {
  if (!cmdShouldRun(location.href)) return;

  const askBox = document.querySelector('input[name="auction_ask"]');
  const bidBox = document.querySelector('input[name="auction_bid"]');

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

  /* MV candidates: the MV badge first, then any short element whose
     text labels a market value. */
  const mvCands = [];
  document.querySelectorAll(
    '.deckcard-card-mv, [class*="card-mv"], [class*="market-value"]'
  ).forEach((el) => mvCands.push(
    { text: el.textContent, fromMvElement: true }));
  if (!mvCands.length) {
    document.querySelectorAll('td, th, span, div, p, li').forEach((el) => {
      const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (t.length <= 60 && /market\s*value/i.test(t))
        mvCands.push({ text: t, fromMvElement: false });
    });
  }
  const mv = cmdParseMarketValue(mvCands);

  const plan = cmdFillPlan(best,
    askBox ? askBox.value : null, bidBox ? bidBox.value : null);

  function setBox(box, value) {
    if (!box || value == null) return;
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype, 'value');
    if (setter && setter.set) setter.set.call(box, cmdFormatPrice(value));
    else box.value = cmdFormatPrice(value);
    box.dispatchEvent(new Event('input', { bubbles: true }));
    box.dispatchEvent(new Event('change', { bubbles: true }));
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

  setBox(askBox, plan.ask);
  setBox(bidBox, plan.bid);
  [askBox, bidBox].forEach((box) => {
    if (!box) return;
    paint(box);
    /* Repaint on the user's own edits; never refill over them. */
    box.addEventListener('input', () => paint(box));
    box.addEventListener('change', () => paint(box));
  });

  /* Small diagnostics chip: what was read and filled. */
  const chip = document.createElement('div');
  chip.id = 'cmd-status';
  chip.textContent = cmdStatusLine(best, mv, plan) +
    (!askBox && !bidBox ? ' · no ask/bid boxes found' : '') +
    ' · v' + CMD_VERSION;
  chip.style.cssText = 'position:fixed;left:8px;right:8px;' +
    'bottom:calc(8px + env(safe-area-inset-bottom));z-index:2147483646;' +
    'background:rgba(16,24,43,.92);color:#f3e9cf;border:1px solid #c9a227;' +
    'border-radius:8px;padding:6px 10px;font:12px/1.4 sans-serif;' +
    'text-align:center;pointer-events:none';
  document.body.appendChild(chip);
  setTimeout(() => { chip.style.opacity = '0.55'; }, 6000);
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
