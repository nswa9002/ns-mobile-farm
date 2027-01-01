// ==UserScript==
// @name         Card Ask/Bid 6271913 S4
// @namespace    ns-mobile-farm
// @version      1.2.0
// @description  One-card ask/bid tapper for NationStates card 6271913 season 4 only. Settings for mode (ask/bid), price and how many to add; each tap sets the page's own price box and literally clicks its own submit button (ask: 'Submit offer to sell', bid: 'Submit Bid to Buy'). One tap = one submission; count persists across the reload. Shake motion (sensitivity + stop lockout) can trigger one submission; hard lock until previous request returns. Never auto-submits.
// @match        https://www.nationstates.net/page=deck/card=6271913/season=4*
// @match        https://www.nationstates.net/*/page=deck/card=6271913/season=4*
// @grant        GM_getValue
// @grant        GM_setValue
// @run-at       document-end
// ==/UserScript==

'use strict';

/* ---- pure helpers (unit-tested in test-queue.js) ---- */
const CA_VERSION = '1.2.0';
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
  return { mode, price, count,
    shakeOn: r.shakeOn !== false,
    shakeSens: caNormalizeShakeSens(r.shakeSens),
    shakeLockout: caNormalizeShakeLockout(r.shakeLockout) };
}

/* Shake motion, same model as NS Mobile Farm: sensitivity is an
   intensity threshold (default 8, lower = gentler); one distinct
   motion fires once, then phone must come to near-stop for the
   lockout (default 300ms) before next shake can fire. */
const CA_SHAKE_STOP_LEVEL = 1.5;
function caNormalizeShakeSens(v) {
  if (v === 'low') return 12;
  if (v === 'medium') return 8;
  if (v === 'high') return 5;
  if (v == null || v === '') return 8;
  const n = Number(v);
  if (!Number.isFinite(n)) return 8;
  return Math.min(30, Math.max(1, Math.round(n * 10) / 10));
}
function caNormalizeShakeLockout(v) {
  if (v == null || v === '') return 300;
  const n = Number(v);
  if (!Number.isFinite(n)) return 300;
  return Math.min(2000, Math.max(0, Math.round(n)));
}
function caShakeStep(state, sample, t, opts) {
  const fireAt = caNormalizeShakeSens(opts && opts.sensitivity);
  const lockoutMs = caNormalizeShakeLockout(opts && opts.lockoutMs);
  const st = Object.assign({ phase: 'ready', stopSince: null, prev: null }, state || {});
  const a = sample || {};
  if ([a.x, a.y, a.z].some((v) => v == null || !Number.isFinite(v)))
    return { state: st, fire: false, reason: 'no-motion' };
  const mag = Math.hypot(a.x, a.y, a.z);
  const delta = st.prev ? Math.hypot(a.x-st.prev.x, a.y-st.prev.y, a.z-st.prev.z) : 0;
  st.prev = { x: a.x, y: a.y, z: a.z };
  const intensity = Math.max(Math.abs(mag - 9.81), delta);
  if (st.phase === 'wait-stop') {
    if (intensity < CA_SHAKE_STOP_LEVEL) {
      if (st.stopSince == null) st.stopSince = t;
      if (t - st.stopSince >= lockoutMs) {
        st.phase = 'ready'; st.stopSince = null;
        return { state: st, fire: false, reason: 'rearmed', intensity };
      }
      return { state: st, fire: false, reason: 'stopping', intensity };
    }
    st.stopSince = null;
    return { state: st, fire: false, reason: 'wait-stop', intensity };
  }
  if (intensity < fireAt)
    return { state: st, fire: false, reason: 'below-threshold', intensity };
  st.phase = 'wait-stop'; st.stopSince = null;
  return { state: st, fire: true, reason: 'shake', intensity };
}
/* Hard in-flight lock: next tap/shake may send ONLY when no
   request is in flight and no pending submit is unresolved. */
function caCanSubmit(st) {
  st = st || {};
  if (st.locked) return { ok: false, reason: 'in-flight' };
  if (st.pending) return { ok: false, reason: 'pending-unresolved' };
  if (st.panelOpen) return { ok: false, reason: 'settings-open' };
  if (!(Number(st.price) > 0)) return { ok: false, reason: 'no-price' };
  if (!(Number(st.count) > 0)) return { ok: false, reason: 'no-count' };
  return { ok: true, reason: 'ready' };
}
function caMotionOverlayDecision(st) {
  st = st || {};
  if (!st.shakeOn) return { show: false, reason: 'off' };
  if (st.armed) return { show: false, reason: 'armed' };
  if (!st.supported) return { show: false, reason: 'unsupported' };
  if (!st.needsPermission) return { show: false, reason: 'no-permission-needed' };
  if (st.dismissed) return { show: false, reason: 'dismissed' };
  if (st.panelOpen) return { show: false, reason: 'settings' };
  if (st.locked || st.pending) return { show: false, reason: 'in-flight' };
  return { show: true, reason: st.denied ? 'denied' : 'not-armed' };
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
  if (locked) return 'Waiting for last ' + what + ' to return…';
  if (s.price <= 0) return 'Set a price in ⚙';
  if (s.count <= 0) return 'Done — set count in ⚙';
  return 'Add ' + what + ' @ ' + caFormatPrice(s.price) +
    ' (' + s.count + ' left)';
}


/* ---- page-control picking (pure, unit-tested) ----
   Jeremy's exact page labels: ask = "Submit offer to sell",
   bid = "Submit Bid to Buy". Those exact labels win outright;
   looser label/name scoring is only a fallback, and diagnostics
   list every control label when nothing matches. */
function caNormalizeLabel(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().toLowerCase();
}
function caControlLabel(d) {
  if (!d) return '(none)';
  const tag = String(d.tag || '?').toLowerCase();
  const bits = [tag];
  if (d.type) bits.push('type=' + d.type);
  if (d.name) bits.push('name=' + d.name);
  if (d.id) bits.push('id=' + d.id);
  const label = String(d.label || '').replace(/\s+/g, ' ').trim();
  return bits.join(' ') + (label ? ' "' + label.slice(0, 60) + '"' : '');
}
function caDescribeControls(descs, limit) {
  const list = (descs || []).filter((d) => d && !d.ours)
    .slice(0, limit || 24).map(caControlLabel);
  return list.length ? list.join(' · ') : '(no inputs/buttons found)';
}
function caInputScore(d, mode) {
  if (!d || d.ours || d.disabled) return -999;
  const tag = String(d.tag || '').toLowerCase();
  const type = String(d.type || 'text').toLowerCase();
  if (tag !== 'input') return -999;
  if (!['text', 'number', 'tel', ''].includes(type)) return -999;
  const name = String(d.name || '').toLowerCase();
  const cls = String(d.className || '').toLowerCase();
  const want = mode === 'bid' ? 'auction_bid' : 'auction_ask';
  const other = mode === 'bid' ? 'auction_ask' : 'auction_bid';
  if (name === other) return -999;
  let score = 10;
  if (name === want) score += 100;
  if (name.includes(mode)) score += 50;
  if (name.includes('price') || name.includes('offer')) score += 35;
  if (cls.includes('auctionbid')) score += 45;
  if (d.visible === false) score -= 60;
  return score;
}
function caButtonScore(d, mode) {
  if (!d || d.ours || d.disabled) return -999;
  const tag = String(d.tag || '').toLowerCase();
  const type = String(d.type || '').toLowerCase();
  const isButton = tag === 'button' ||
    (tag === 'input' && ['submit', 'button', 'image'].includes(type));
  if (!isButton) return -999;
  const label = caNormalizeLabel(d.label || d.value || '');
  if (!label) return -999;
  if (/cancel|remove|withdraw|gift|junk|delete/.test(label)) return -999;
  /* Exact labels Jeremy read off the page win outright. */
  if (mode === 'bid' && label === 'submit bid to buy') return 200;
  if (mode === 'ask' && label === 'submit offer to sell') return 200;
  let score = 0;
  if (mode === 'bid') {
    if (label.includes('submit') && label.includes('bid')) score += 90;
    if (label.includes('bid to buy')) score += 90;
    if (label.includes('place bid')) score += 80;
    if (/\bbuy\b/.test(label)) score += 30;
    if (label.includes('sell') || label.includes('offer')) score -= 80;
  } else {
    if (label.includes('submit') && label.includes('offer')) score += 90;
    if (label.includes('offer to sell')) score += 90;
    if (label.includes('submit') && label.includes('ask')) score += 85;
    if (label.includes('place ask')) score += 80;
    if (/\bsell\b/.test(label)) score += 30;
    if (label.includes('bid') || label.includes('buy')) score -= 80;
  }
  if (d.visible === false) score -= 60;
  return score;
}
/* Pick the price box + submit button for the mode. Same-form pairs
   get a bonus so the bid box pairs with the bid button even when
   both forms are on the page. Returns indexes into descs. */
function caPickPageControls(descs, mode) {
  const list = descs || [];
  let best = null;
  list.forEach((btn, bi) => {
    const bs = caButtonScore(btn, mode);
    if (bs < 30) return;
    list.forEach((inp, ii) => {
      const is = caInputScore(inp, mode);
      if (is < 10) return;
      let total = bs + is;
      if (btn.formKey != null && inp.formKey != null &&
          btn.formKey === inp.formKey) total += 40;
      if (!best || total > best.total)
        best = { inputIndex: ii, buttonIndex: bi, total,
          inputLabel: caControlLabel(inp),
          buttonLabel: caControlLabel(btn) };
    });
  });
  return best;
}
/* Pending-submit resolution on return/reload: an error page does
   not count; success or unclear counts once (never overshoot). */
function caPendingOutcome(pageText, mode) {
  const s = String(pageText || '');
  if (/security error|invalid localid|insufficient|not enough|an error occurred|could not (?:sell|buy|complete)|invalid (?:price|bid|ask|offer)|please enter/i.test(s))
    return 'error';
  if (/bid (?:has been |is )?(?:placed|listed)|ask (?:has been |is )?(?:placed|listed)|offer (?:has been |is )?(?:placed|listed)|listed for sale|matched|you (?:have )?bought|sold your card/i.test(s))
    return 'placed';
  return 'unknown';
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    CA_VERSION, CA_CARD, CA_SEASON, caIsTargetCard, caFormatPrice,
    caNormalizeSettings, caExtractLocalId, caExtractForm,
    caAssembleFields, caResponseState, caScriptId, caStampIdentified,
    caButtonLabel, caNormalizeLabel, caControlLabel, caDescribeControls,
    caInputScore, caButtonScore, caPickPageControls, caPendingOutcome,
    caNormalizeShakeSens, caNormalizeShakeLockout, caShakeStep,
    caCanSubmit, caMotionOverlayDecision,
  };
}

/* ---- page UI (browser only) ---- */
if (typeof document !== 'undefined' &&
    typeof location !== 'undefined' && caIsTargetCard(location.href)) {
  const LS_KEY = 'ca_settings_6271913_s4';
  const PENDING_KEY = 'ca_pending_6271913_s4';
  let settings = caNormalizeSettings(null);
  function readStored(key) {
    try {
      const raw = (typeof GM_getValue === 'function' &&
        GM_getValue(key, null)) || localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  function writeStored(key, value) {
    const raw = value == null ? null : JSON.stringify(value);
    try {
      if (raw == null) localStorage.removeItem(key);
      else localStorage.setItem(key, raw);
    } catch (e) {}
    try {
      if (typeof GM_setValue === 'function') GM_setValue(key, raw);
    } catch (e) {}
  }
  const storedSettings = readStored(LS_KEY);
  if (storedSettings) settings = caNormalizeSettings(storedSettings);
  function save() { writeStored(LS_KEY, settings); }

  /* Pending submit: set right before clicking the page's own
     button, resolved on the return/reload so the count drops
     exactly once even though the click navigates away. */
  let pending = readStored(PENDING_KEY);
  let returnMsg = null;
  if (pending && pending.mode) {
    const outcome = caPendingOutcome(
      document.body ? document.body.innerText : '', pending.mode);
    if (outcome === 'error') {
      returnMsg = 'Last ' + pending.mode + ' was rejected by the page ' +
        '(error shown) — count unchanged.';
    } else {
      settings.count = Math.max(0, settings.count - 1);
      save();
      returnMsg = (outcome === 'placed' ? 'Placed' : 'Submitted') +
        ' one ' + pending.mode + ' @ ' +
        caFormatPrice(pending.price) + ' — counted. ' +
        settings.count + ' left.';
    }
    pending = null;
    writeStored(PENDING_KEY, null);
  }

  const bar = document.createElement('button');
  bar.id = 'ca-primary';
  bar.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99999;' +
    'height:120px;padding-bottom:env(safe-area-inset-bottom);' +
    'background:#1d3a5f;color:#f5ecd7;border:0;border-top:3px solid #c9a227;' +
    'font:700 26px Georgia,serif;touch-action:manipulation';
  const status = document.createElement('div');
  status.style.cssText = 'position:fixed;left:0;right:0;' +
    'bottom:calc(120px + env(safe-area-inset-bottom));z-index:99999;' +
    'background:rgba(10,18,32,.94);color:#f5ecd7;padding:8px 12px;' +
    'font:14px sans-serif;text-align:center;max-height:32vh;overflow:auto';
  const gear = document.createElement('button');
  gear.id = 'ca-gear';
  gear.textContent = '⚙';
  gear.style.cssText = 'position:fixed;top:calc(10px + env(safe-area-inset-top));' +
    'right:10px;z-index:100000;width:56px;height:56px;border-radius:50%;' +
    'background:#1d3a5f;color:#f5ecd7;border:2px solid #c9a227;font-size:26px';
  const panel = document.createElement('div');
  panel.id = 'ca-panel';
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
    '<label><input id="ca-shake" type="checkbox"> Shake motion triggers</label><br><br>' +
    '<label>Shake sensitivity (lower = gentler)<br><input id="ca-shakesens" type="number" step="0.5" min="1" max="30" inputmode="decimal" style="font-size:17px;width:100%"></label><br><br>' +
    '<label>Shake lockout / stop time (ms)<br><input id="ca-shakelock" type="number" step="50" min="0" max="2000" inputmode="numeric" style="font-size:17px;width:100%"></label><br><br>' +
    '<button id="ca-enable-motion" style="width:100%;height:56px;font-size:18px;background:#24365e;color:#f5ecd7;border:2px solid #c9a227;margin-bottom:12px">Enable motion</button>' +
    '<button id="ca-save" style="width:100%;height:64px;font-size:20px;' +
    'background:#1d3a5f;color:#f5ecd7;border:2px solid #c9a227">' +
    'Save &amp; close</button>' +
    '<p>Each tap of the big button fills the page\'s own price box ' +
    'and clicks its own submit button — ask: "Submit offer to ' +
    'sell", bid: "Submit Bid to Buy". One tap = one submission. ' +
    'One shake = one submission, and the next tap/shake is ignored until the last request has fully returned. Nothing submits on its own.</p>';

  let locked = false;
  function render(msg) {
    bar.textContent = caButtonLabel(settings, locked);
    bar.disabled = locked || settings.price <= 0 || settings.count <= 0;
    bar.style.opacity = bar.disabled ? '0.55' : '1';
    if (msg != null) status.textContent = msg;
  }

  /* Gather the page's controls (never ours) as descriptors. */
  function collectControls() {
    const forms = Array.from(document.querySelectorAll('form'));
    const els = Array.from(document.querySelectorAll('input,button'));
    const descs = els.map((el) => {
      const form = el.closest ? el.closest('form') : null;
      const rect = el.getBoundingClientRect
        ? el.getBoundingClientRect() : { width: 0, height: 0 };
      return {
        tag: el.tagName, type: el.type || '', name: el.name || '',
        id: el.id || '', className: String(el.className || ''),
        label: (el.tagName === 'BUTTON'
          ? (el.textContent || '') : (el.value || '')).trim(),
        value: el.value || '', disabled: !!el.disabled,
        visible: rect.width > 0 && rect.height > 0,
        formKey: form ? forms.indexOf(form) : null,
        ours: !!(el.closest && el.closest('#ca-panel')) ||
          el.id === 'ca-primary' || el.id === 'ca-gear',
      };
    });
    return { els, descs };
  }
  function findControls() {
    const { els, descs } = collectControls();
    const pick = caPickPageControls(descs, settings.mode);
    if (!pick) return { pick: null, descs };
    const input = els[pick.inputIndex];
    const button = els[pick.buttonIndex];
    [input, button].forEach((el) => {
      try { el.style.outline = '3px solid #c9a227'; } catch (e) {}
    });
    const form = button.closest ? button.closest('form') : null;
    const lidEl = form
      ? form.querySelector('input[name="localid"]') : null;
    return { pick, descs, input, button, form,
      hasLocalId: !!(lidEl && lidEl.value) };
  }
  function controlsStatus(found) {
    const f = found || findControls();
    if (!f.pick) {
      return 'No ' + settings.mode + ' box/button found. Page ' +
        'controls: ' + caDescribeControls(f.descs);
    }
    return 'Wired: box ' + f.pick.inputLabel + ' + button ' +
      f.pick.buttonLabel + (f.hasLocalId
        ? ' · localid on page' : ' · NO localid in that form') +
      '. One tap = one ' + settings.mode + '.';
  }

  gear.addEventListener('click', () => {
    panel.querySelector('#ca-mode').value = settings.mode;
    panel.querySelector('#ca-price').value =
      settings.price > 0 ? caFormatPrice(settings.price) : '';
    panel.querySelector('#ca-count').value = String(settings.count);
    panel.querySelector('#ca-shake').checked = !!settings.shakeOn;
    panel.querySelector('#ca-shakesens').value = String(settings.shakeSens);
    panel.querySelector('#ca-shakelock').value = String(settings.shakeLockout);
    panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
  });
  panel.querySelector('#ca-save').addEventListener('click', () => {
    settings = caNormalizeSettings({
      mode: panel.querySelector('#ca-mode').value,
      price: panel.querySelector('#ca-price').value,
      count: panel.querySelector('#ca-count').value,
      shakeOn: panel.querySelector('#ca-shake').checked,
      shakeSens: panel.querySelector('#ca-shakesens').value,
      shakeLockout: panel.querySelector('#ca-shakelock').value,
    });
    save();
    pending = null;              /* user reset the count: clear pending */
    writeStored(PENDING_KEY, null);
    panel.style.display = 'none';
    locked = false;
    setOtherSubmits(false, null);
    render(controlsStatus());
    motionOverlaySync();
  });

  /* Simultaneity: other page submits disabled while ours is in
     flight; the target button stays enabled for its own click. */
  function setOtherSubmits(disabled, except) {
    document.querySelectorAll(
      'input[type="submit"],button[type="submit"],button:not([type])')
      .forEach((b) => {
        if (b === except || b.id === 'ca-primary' || b.id === 'ca-gear' ||
            (b.closest && b.closest('#ca-panel'))) return;
        b.disabled = disabled;
      });
  }
  function setInputValue(input, value) {
    try {
      const proto = Object.getPrototypeOf(input);
      const desc = Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && desc.set) desc.set.call(input, value);
      else input.value = value;
    } catch (e) { input.value = value; }
    ['input', 'change', 'keyup'].forEach((type) => {
      try {
        input.dispatchEvent(new Event(type, { bubbles: true }));
      } catch (e) {}
    });
  }

  function submitOnce(source) {
    const gate = caCanSubmit({ locked, pending: !!pending,
      panelOpen: panel.style.display !== 'none',
      price: settings.price, count: settings.count });
    if (!gate.ok) {
      if (gate.reason === 'in-flight' || gate.reason === 'pending-unresolved')
        render('Waiting — last request has not returned yet. ' +
          'Tap/shake ignored; nothing else will send until it does.');
      return;
    }
    settings = caNormalizeSettings(settings);
    if (settings.price <= 0 || settings.count <= 0) { render(); return; }
    const found = findControls();
    if (!found.pick) { render(controlsStatus(found)); return; }
    const { input, button, form } = found;
    locked = true;
    setOtherSubmits(true, button);
    render((source === 'shake' ? 'Shake: filling ' : 'Filling ') + found.pick.inputLabel + ' @ ' +
      caFormatPrice(settings.price) + ', clicking ' +
      found.pick.buttonLabel + '…');

    /* Identification stamped at tap time on the page's own form. */
    if (form) {
      try {
        form.action = caStampIdentified(
          new URL(form.action || location.href, location.href).href);
      } catch (e) {}
    }
    /* Persist pending BEFORE the click: the click navigates, and
       the count must drop exactly once on return. */
    pending = { mode: settings.mode, price: settings.price,
      at: Date.now() };
    writeStored(PENDING_KEY, pending);
    const beforeText = document.body ? document.body.innerText : '';

    setInputValue(input, caFormatPrice(settings.price));
    button.click();            /* literally the page's own button */

    /* If the click navigates, the pending record resolves on the
       next load. If it stays in-page (ajax/validation), watch for
       a fresh success/error message; silence after the watchdog
       counts as unclear (counts once, never overshoots). */
    let waited = 0;
    const timer = setInterval(() => {
      waited += 500;
      const text = document.body ? document.body.innerText : '';
      const fresh = text !== beforeText;
      const outcome = fresh ? caPendingOutcome(text, settings.mode) : null;
      const settled = outcome === 'error' || outcome === 'placed';
      if (!settled) {
        if (waited % 5000 === 0)
          render('Waiting — last request has not returned yet (' +
            Math.round(waited/1000) + 's). Tap/shake ignored until ' +
            'it returns or the page reloads. Reset in ⚙ only if stuck.');
        return; /* HARD LOCK: silence never unlocks */
      }
      clearInterval(timer);
      if (outcome === 'error') {
        pending = null;
        writeStored(PENDING_KEY, null);
        render('Page rejected it (error shown) — count unchanged. ' +
          controlsStatus());
      } else {
        settings.count = Math.max(0, settings.count - 1);
        save();
        pending = null;
        writeStored(PENDING_KEY, null);
        render((outcome === 'placed' ? 'Placed' : 'Submitted') +
          ' one ' + settings.mode + ' @ ' +
          caFormatPrice(settings.price) + ' — counted. ' +
          settings.count + ' left.');
      }
      locked = false;
      setOtherSubmits(false, button);
      render();
      motionOverlaySync();
    }, 500);
  }
  bar.addEventListener('click', () => submitOnce('tap'));

  /* ---- shake motion (same as farm) ---- */
  let shakeSt = null, motionArmed = false, motionDenied = false,
    motionPromptInFlight = false, motionGraceUntil = 0;
  const motionNeedsPermission = () =>
    typeof DeviceMotionEvent !== 'undefined' &&
    typeof DeviceMotionEvent.requestPermission === 'function';
  const motionDismissed = () => {
    try { return sessionStorage.getItem('ca_motion_dismissed') === '1'; }
    catch (e) { return false; }
  };
  const overlay = document.createElement('div');
  overlay.id = 'ca-motion-overlay';
  overlay.style.cssText = 'position:fixed;inset:0;z-index:100002;display:none;' +
    'background:rgba(8,12,22,.88);align-items:center;justify-content:center;' +
    'padding:24px;font:17px sans-serif;box-sizing:border-box';
  overlay.innerHTML = '<div style="background:#16233c;border:2px solid #c9a227;' +
    'border-radius:16px;padding:28px 22px;max-width:420px;width:100%;' +
    'text-align:center;color:#f5ecd7"><h2 style="font-family:Georgia,serif">' +
    'Tap to enable motion</h2><p>Shake is on, but iOS needs your tap to ' +
    'allow motion each Safari session. This tap only asks permission — ' +
    'it will not submit anything.</p>' +
    '<button id="ca-motion-enable" style="width:100%;min-height:84px;' +
    'font-size:24px;font-weight:700;background:#24365e;color:#f5ecd7;' +
    'border:2px solid #c9a227;border-radius:14px;margin:14px 0 10px">' +
    'Tap to enable motion</button>' +
    '<button id="ca-motion-dismiss" style="width:100%;min-height:56px;' +
    'font-size:17px;background:#1d2c4a;color:#f5ecd7;border:1px solid #33456b;' +
    'border-radius:10px">Not now</button></div>';
  function motionOverlaySync() {
    const d = caMotionOverlayDecision({ shakeOn: settings.shakeOn,
      supported: typeof DeviceMotionEvent !== 'undefined',
      needsPermission: motionNeedsPermission(), armed: motionArmed,
      dismissed: motionDismissed(),
      panelOpen: panel.style.display !== 'none',
      locked, pending: !!pending, denied: motionDenied });
    overlay.style.display = d.show ? 'flex' : 'none';
    const btn = overlay.querySelector('#ca-motion-enable');
    if (btn) btn.textContent = motionDenied
      ? 'Tap to retry motion' : 'Tap to enable motion';
    return d;
  }
  async function enableMotion() {
    if (!settings.shakeOn) { render('Shake is off in ⚙.'); return; }
    if (typeof DeviceMotionEvent === 'undefined') {
      render('Motion unsupported on this browser.'); return;
    }
    if (!motionNeedsPermission()) {
      motionArmed = true; motionOverlaySync();
      render('Motion listening. ' + controlsStatus()); return;
    }
    if (motionPromptInFlight) return;
    motionPromptInFlight = true;
    try {
      const res = await DeviceMotionEvent.requestPermission();
      if (res === 'granted') {
        motionArmed = true; motionDenied = false;
        motionGraceUntil = Date.now() + 500;
        render('Motion listening. ' + controlsStatus());
      } else {
        motionDenied = true;
        render('Motion permission ' + res + '.');
      }
    } catch (e) {
      motionDenied = true;
      render('Motion error: ' + (e && e.message || e));
    } finally { motionPromptInFlight = false; motionOverlaySync(); }
  }
  overlay.querySelector('#ca-motion-enable').addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation(); enableMotion();
  });
  overlay.querySelector('#ca-motion-dismiss').addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation();
    try { sessionStorage.setItem('ca_motion_dismissed', '1'); } catch (err) {}
    motionGraceUntil = Date.now() + 500;
    motionOverlaySync();
  });
  panel.querySelector('#ca-enable-motion').addEventListener('click', enableMotion);
  window.addEventListener('devicemotion', (e) => {
    if (!motionArmed) { motionArmed = true; motionDenied = false; motionOverlaySync(); }
    if (!settings.shakeOn || panel.style.display !== 'none') return;
    if (Date.now() < motionGraceUntil) return;
    const a = e.accelerationIncludingGravity || e.acceleration;
    if (!a) return;
    const r = caShakeStep(shakeSt, a, Date.now(),
      { sensitivity: settings.shakeSens, lockoutMs: settings.shakeLockout });
    shakeSt = r.state;
    if (r.fire) submitOnce('shake'); /* hard lock inside */
  });
  if (settings.shakeOn && !motionNeedsPermission() &&
      typeof DeviceMotionEvent !== 'undefined') motionArmed = true;
  setInterval(motionOverlaySync, 700);

  document.body.appendChild(overlay);
  document.body.appendChild(status);
  document.body.appendChild(bar);
  document.body.appendChild(gear);
  document.body.appendChild(panel);
  document.body.style.paddingBottom = '190px';
  render(returnMsg ? returnMsg + ' ' + controlsStatus()
    : controlsStatus());
  motionOverlaySync();
}
