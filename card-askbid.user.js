// ==UserScript==
// @name         Card Ask/Bid 6271913 S4
// @namespace    ns-mobile-farm
// @version      1.0.0
// @description  One-card ask/bid tapper for NationStates card 6271913 season 4 only. Settings for mode (ask/bid), price and how many to add; each tap of the big button submits exactly one ask/bid using the page's own form and the localid already on the page, then refreshes the localid from the response so the next tap is ready. Never auto-submits.
// @match        https://www.nationstates.net/page=deck/card=6271913/season=4*
// @match        https://www.nationstates.net/*/page=deck/card=6271913/season=4*
// @grant        GM_getValue
// @grant        GM_setValue
// @run-at       document-end
// ==/UserScript==

'use strict';

/* ---- pure helpers (unit-tested in test-queue.js) ---- */
const CA_VERSION = '1.0.0';
const CA_CARD = '6271913';
const CA_SEASON = '4';

function caIsTargetCard(href) {
  const s = String(href || '');
  const card = s.match(/card=(\d+)/);
  const season = s.match(/season=(\d+)/);
  return /page=deck\b/.test(s) && !!card && card[1] === CA_CARD &&
    !!season && season[1] === CA_SEASON;
}
function caFormatPrice(n) {
  const v = Number(n);
  return Number.isFinite(v) ? v.toFixed(2) : '';
}
function caNormalizeSettings(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const mode = r.mode === 'bid' ? 'bid' : 'ask';
  let price = Number(r.price);
  if (!Number.isFinite(price) || price <= 0) price = 0;
  price = Math.round(price * 100) / 100;
  let count = Math.floor(Number(r.count));
  if (!Number.isFinite(count) || count < 0) count = 0;
  if (count > 999) count = 999;
  return { mode, price, count };
}
function caAttr(tag, name) {
  const m = String(tag || '').match(
    new RegExp('\\b' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i'));
  return m ? (m[1] != null ? m[1] : (m[2] != null ? m[2] : m[3])) : null;
}
function caDecodeEntities(s) {
  return String(s == null ? '' : s)
    .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
function caExtractLocalId(html) {
  const tags = String(html || '').match(/<input\b[^>]*>/gi) || [];
  for (const tag of tags) {
    if ((caAttr(tag, 'name') || '').toLowerCase() === 'localid') {
      const v = caAttr(tag, 'value');
      if (v) return caDecodeEntities(v);
    }
  }
  return null;
}
/* The ask form contains input[name="auction_ask"], the bid form
   input[name="auction_bid"]. Copy EVERY named input (hidden fields
   included) plus the first named submit, mirroring the page's own
   form exactly. Returns {action, method, fields, localid} or null. */
function caExtractForm(html, mode) {
  const field = mode === 'bid' ? 'auction_bid' : 'auction_ask';
  const s = String(html || '');
  const formRe = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
  let m;
  while ((m = formRe.exec(s)) !== null) {
    const body = m[2];
    if (!new RegExp('name\\s*=\\s*["\']' + field + '["\']', 'i').test(body))
      continue;
    const fields = {};
    let submitField = null;
    for (const tag of body.match(/<input\b[^>]*>/gi) || []) {
      const name = caAttr(tag, 'name');
      if (!name) continue;
      const type = (caAttr(tag, 'type') || 'text').toLowerCase();
      const value = caDecodeEntities(caAttr(tag, 'value') || '');
      if (type === 'submit' || type === 'button' || type === 'image') {
        if (!submitField && type === 'submit') submitField = { name, value };
        continue;
      }
      if ((type === 'checkbox' || type === 'radio') &&
          !/\bchecked\b/i.test(tag)) continue;
      fields[name] = value;
    }
    for (const tag of body.match(/<button\b[^>]*>/gi) || []) {
      const name = caAttr(tag, 'name');
      const type = (caAttr(tag, 'type') || 'submit').toLowerCase();
      if (name && type === 'submit' && !submitField)
        submitField = { name, value: caDecodeEntities(caAttr(tag, 'value') || '') };
    }
    if (submitField) fields[submitField.name] = submitField.value;
    return {
      action: caDecodeEntities(caAttr(m[1], 'action') || ''),
      method: (caAttr(m[1], 'method') || 'POST').toUpperCase(),
      fields,
      localid: fields.localid || caExtractLocalId(body),
    };
  }
  return null;
}
/* Fields for one tap: copy of the page form with the price set and
   the current localid. Never mutates the source form. */
function caAssembleFields(form, mode, price, localid) {
  const fields = Object.assign({}, form && form.fields);
  fields[mode === 'bid' ? 'auction_bid' : 'auction_ask'] = caFormatPrice(price);
  const lid = localid || (form && form.localid);
  if (lid) fields.localid = lid;
  return fields;
}
/* Classify a submit response. 'unknown' may have landed — it counts
   against the remaining number so we never overshoot, and is never
   auto-retried. */
function caResponseState(html, status, mode) {
  const s = String(html || '');
  if (status && status >= 400) return 'error';
  if (/security error|invalid localid|localid[^<]{0,40}(invalid|expired|mismatch|stale)/i.test(s))
    return 'error';
  if (/you have sold|sold your card|sale complete|transaction complete|matched (?:with|the) (?:bid|ask)|you (?:have )?bought|purchase complete/i.test(s))
    return 'matched';
  if (mode === 'bid'
      ? /bid (?:has been |is )?(?:placed|listed)|your bid/i.test(s)
      : /ask (?:has been |is )?(?:placed|listed)|listed for sale|your ask/i.test(s))
    return 'placed';
  if (/an error occurred|could not (?:sell|buy|complete)|insufficient|no longer (?:available|owned)|not enough/i.test(s))
    return 'error';
  return 'unknown';
}
function caScriptId() {
  return 'CardAskBid_' + CA_VERSION.replace(/\./g, '_') +
    '__card_' + CA_CARD + '_s' + CA_SEASON +
    '__contact_github.com/nswa9002/ns-mobile-farm';
}
/* Stamp script=/userclick= at tap time (HTML tool identification). */
function caStampIdentified(href, now) {
  try {
    const url = new URL(href, 'https://www.nationstates.net/');
    url.searchParams.set('script', caScriptId());
    url.searchParams.set('userclick', String(now || Date.now()));
    return url.toString();
  } catch (e) {
    const sep = String(href).includes('?') ? '&' : '?';
    return href + sep + 'script=' + encodeURIComponent(caScriptId()) +
      '&userclick=' + (now || Date.now());
  }
}
function caButtonLabel(settings, locked) {
  const s = caNormalizeSettings(settings);
  const what = s.mode === 'bid' ? 'Bid' : 'Ask';
  if (locked) return 'Adding ' + what + '…';
  if (s.price <= 0) return 'Set a price in ⚙';
  if (s.count <= 0) return 'Done — set count in ⚙';
  return 'Add ' + what + ' @ ' + caFormatPrice(s.price) +
    ' (' + s.count + ' left)';
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    CA_VERSION, CA_CARD, CA_SEASON, caIsTargetCard, caFormatPrice,
    caNormalizeSettings, caExtractLocalId, caExtractForm,
    caAssembleFields, caResponseState, caScriptId, caStampIdentified,
    caButtonLabel,
  };
}

/* ---- page UI (browser only) ---- */
if (typeof document !== 'undefined' &&
    typeof location !== 'undefined' && caIsTargetCard(location.href)) {
  const LS_KEY = 'ca_settings_6271913_s4';
  let settings = caNormalizeSettings(null);
  try {
    const raw = (typeof GM_getValue === 'function' &&
      GM_getValue(LS_KEY, null)) || localStorage.getItem(LS_KEY);
    if (raw) settings = caNormalizeSettings(JSON.parse(raw));
  } catch (e) { /* defaults */ }
  function save() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(settings)); } catch (e) {}
    try {
      if (typeof GM_setValue === 'function')
        GM_setValue(LS_KEY, JSON.stringify(settings));
    } catch (e) {}
  }

  /* Forms + localid already on the page: one tap submits, no fetch
     first. After each response the localid/forms refresh from the
     returned HTML so the next tap is ready immediately. */
  let forms = { ask: null, bid: null };
  let localid = null;
  function harvestFromHtml(html) {
    const ask = caExtractForm(html, 'ask');
    const bid = caExtractForm(html, 'bid');
    if (ask) forms.ask = ask;
    if (bid) forms.bid = bid;
    const lid = (forms[settings.mode] && forms[settings.mode].localid) ||
      caExtractLocalId(html);
    if (lid) localid = lid;
  }
  harvestFromHtml(document.documentElement.outerHTML);

  const bar = document.createElement('button');
  bar.id = 'ca-primary';
  bar.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99999;' +
    'height:120px;padding-bottom:env(safe-area-inset-bottom);' +
    'background:#1d3a5f;color:#f5ecd7;border:0;border-top:3px solid #c9a227;' +
    'font:700 26px Georgia,serif;touch-action:manipulation';
  const status = document.createElement('div');
  status.style.cssText = 'position:fixed;left:0;right:0;' +
    'bottom:calc(120px + env(safe-area-inset-bottom));z-index:99999;' +
    'background:rgba(10,18,32,.92);color:#f5ecd7;padding:8px 12px;' +
    'font:15px sans-serif;text-align:center';
  const gear = document.createElement('button');
  gear.textContent = '⚙';
  gear.style.cssText = 'position:fixed;top:calc(10px + env(safe-area-inset-top));' +
    'right:10px;z-index:100000;width:56px;height:56px;border-radius:50%;' +
    'background:#1d3a5f;color:#f5ecd7;border:2px solid #c9a227;font-size:26px';
  const panel = document.createElement('div');
  panel.style.cssText = 'position:fixed;inset:0;z-index:100001;display:none;' +
    'background:#0a1220;color:#f5ecd7;padding:70px 20px 20px;' +
    'font:17px sans-serif;overflow:auto';
  panel.innerHTML =
    '<h2 style="font-family:Georgia,serif">Card 6271913 · Season 4</h2>' +
    '<label>Mode<br><select id="ca-mode" style="font-size:17px;width:100%">' +
    '<option value="ask">Ask (sell)</option>' +
    '<option value="bid">Bid (buy)</option></select></label><br><br>' +
    '<label>Price<br><input id="ca-price" type="number" step="0.01" min="0" ' +
    'inputmode="decimal" style="font-size:17px;width:100%"></label><br><br>' +
    '<label>Number to add<br><input id="ca-count" type="number" step="1" ' +
    'min="0" max="999" inputmode="numeric" ' +
    'style="font-size:17px;width:100%"></label><br><br>' +
    '<button id="ca-save" style="width:100%;height:64px;font-size:20px;' +
    'background:#1d3a5f;color:#f5ecd7;border:2px solid #c9a227">' +
    'Save &amp; close</button>' +
    '<p>Each tap of the big button adds exactly one ask/bid at this ' +
    'price, using the localid already on the page. Nothing submits ' +
    'on its own.</p>';

  let locked = false;
  function render(msg) {
    bar.textContent = caButtonLabel(settings, locked);
    bar.disabled = locked || settings.price <= 0 || settings.count <= 0;
    bar.style.opacity = bar.disabled ? '0.55' : '1';
    if (msg != null) status.textContent = msg;
  }
  function formStatus() {
    const f = forms[settings.mode];
    if (!f) return 'No ' + settings.mode + ' form found on this page — ' +
      'are you logged in as a nation that can ' +
      (settings.mode === 'bid' ? 'bid?' : 'ask (owns the card)?');
    if (!localid) return 'No localid on this page — reload the card page.';
    return 'Ready: localid on page, one tap = one ' + settings.mode + '.';
  }

  gear.addEventListener('click', () => {
    panel.querySelector('#ca-mode').value = settings.mode;
    panel.querySelector('#ca-price').value =
      settings.price > 0 ? caFormatPrice(settings.price) : '';
    panel.querySelector('#ca-count').value = String(settings.count);
    panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
  });
  panel.querySelector('#ca-save').addEventListener('click', () => {
    settings = caNormalizeSettings({
      mode: panel.querySelector('#ca-mode').value,
      price: panel.querySelector('#ca-price').value,
      count: panel.querySelector('#ca-count').value,
    });
    save();
    panel.style.display = 'none';
    render(formStatus());
  });

  /* Simultaneity: page's own auction submits disabled in flight. */
  function setPageControls(disabled) {
    document.querySelectorAll(
      'input[name="auction_ask"],input[name="auction_bid"]')
      .forEach((el) => {
        const form = el.closest('form');
        if (!form) return;
        form.querySelectorAll('input[type="submit"],button[type="submit"]')
          .forEach((b) => { b.disabled = disabled; });
      });
  }

  bar.addEventListener('click', async () => {
    if (locked || panel.style.display !== 'none') return;
    settings = caNormalizeSettings(settings);
    if (settings.price <= 0 || settings.count <= 0) { render(); return; }
    const form = forms[settings.mode];
    if (!form || !localid) { render(formStatus()); return; }
    locked = true;               /* lock until response fully back */
    setPageControls(true);
    render('Adding ' + settings.mode + ' @ ' +
      caFormatPrice(settings.price) + '…');
    try {
      const action = caStampIdentified(
        new URL(form.action || location.href, location.href).href);
      const fields = caAssembleFields(form, settings.mode,
        settings.price, localid);
      const res = await fetch(action, {
        method: form.method || 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(fields).toString(),
      });
      const text = await res.text();   /* fully back before unlock */
      harvestFromHtml(text);           /* fresh localid for next tap */
      const state = caResponseState(text, res.status, settings.mode);
      if (state === 'placed' || state === 'matched') {
        settings.count = Math.max(0, settings.count - 1);
        save();
        render((state === 'matched' ? 'Matched' : 'Placed') + ' ' +
          settings.mode + ' @ ' + caFormatPrice(settings.price) + '. ' +
          (settings.count > 0 ? formStatus() : 'All done.'));
      } else if (state === 'unknown') {
        settings.count = Math.max(0, settings.count - 1);
        save();
        render('Submitted but result unclear — counted it so we do ' +
          'not overshoot; verify on the page before adding more.');
      } else {
        render('Rejected (stale localid / security / insufficient). ' +
          'Nothing auto-retried — ' + formStatus());
      }
    } catch (e) {
      render('Submit failed (' + (e && e.message || e) + ') — it may ' +
        'have landed; verify before retrying. Nothing auto-retried.');
    } finally {
      locked = false;
      setPageControls(false);
      render();
    }
  });

  document.body.appendChild(status);
  document.body.appendChild(bar);
  document.body.appendChild(gear);
  document.body.appendChild(panel);
  document.body.style.paddingBottom = '190px';
  render(formStatus());
}
