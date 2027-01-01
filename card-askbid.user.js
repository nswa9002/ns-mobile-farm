// ==UserScript==
// @name         Card Ask/Bid 6271913 S4
// @namespace    ns-mobile-farm
// @version      1.14.0
// @description  One-card ask/bid tapper for NationStates card 6271913 season 4 only. Settings for mode (ask/bid/transfer), price and how many to add; transfer mode API-gifts puppet copies to main, then tap-through 10-value puppet bids and main asks; each tap sets the page's own price box and literally clicks its own submit button (ask: 'Submit offer to sell', bid: 'Submit Bid to Buy'). One tap = one submission; count persists across the reload. Shake motion (sensitivity + stop lockout) can trigger one ask/bid submission (never start/resume/login in transfer — tap only); hard lock until previous request returns. Never auto-submits.
// @match        https://www.nationstates.net/page=deck/card=6271913/season=4*
// @match        https://www.nationstates.net/*/page=deck/card=6271913/season=4*
// @grant        GM_getValue
// @grant        GM_setValue
// @run-at       document-end
// ==/UserScript==

'use strict';

/* ---- pure helpers (unit-tested in test-queue.js) ---- */
const CA_VERSION = '1.14.0';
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
function caCanonNation(v) {
  return String(v == null ? '' : v).trim().toLowerCase()
    .replace(/^the\s+/, '').replace(/[\s-]+/g, '_')
    .replace(/[^a-z0-9_]/g, '').replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
}
function caParsePuppets(raw) {
  const parts = Array.isArray(raw) ? raw : String(raw || '').split(/[\n,;]+/);
  const out = [];
  for (const part of parts) {
    const n = caCanonNation(part);
    if (n && !out.includes(n)) out.push(n);
  }
  return out;
}
function caParseOverrides(raw) {
  const out = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const k of Object.keys(raw)) {
      const n = caCanonNation(k);
      if (n && raw[k]) out[n] = String(raw[k]);
    }
    return out;
  }
  for (const line of String(raw || '').split(/\n+/)) {
    const m = line.match(/^\s*([^=,]+)\s*(?:=|,)\s*(.+?)\s*$/);
    if (!m) continue;
    const n = caCanonNation(m[1]);
    if (n && m[2]) out[n] = m[2];
  }
  return out;
}
function caNormalizeSettings(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const mode = ['bid', 'transfer'].includes(r.mode) ? r.mode : 'ask';
  let price = Number(r.price);
  if (!Number.isFinite(price) || price <= 0) price = 0;
  price = Math.round(price * 100) / 100;
  let count = Math.floor(Number(r.count));
  if (!Number.isFinite(count) || count < 0) count = 0;
  if (count > 999) count = 999;
  return { mode, price, count,
    mainNation: caCanonNation(r.mainNation) || '9005',
    puppets: caParsePuppets(r.puppets),
    sharedPassword: r.sharedPassword ? String(r.sharedPassword) : '',
    overrides: caParseOverrides(r.overrides),
    shakeOn: r.shakeOn !== false,
    shakeSens: caNormalizeShakeSens(r.shakeSens),
    shakeLockout: caNormalizeShakeLockout(r.shakeLockout) };
}
function caPasswordFor(settings, nation) {
  const s = caNormalizeSettings(settings);
  return s.overrides[caCanonNation(nation)] || s.sharedPassword || '';
}

/* Which settings sections a mode shows: mode selector always;
   ask/bid -> price/count; transfer -> main/puppets/password;
   motion (shake) in every mode. Hidden fields keep their values,
   so saving in one mode never wipes another mode's settings. */
function caSettingsSections(mode) {
  const m = ['bid', 'transfer'].includes(mode) ? mode : 'ask';
  return { mode: true, askbid: m !== 'transfer',
    transfer: m === 'transfer', motion: true };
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
/* Transfer start/resume/login are tap-only: shake may fire only the
   bid/ask steps once the transfer is already started. Ask/bid modes
   keep shake for their single submission. */
function caPrimarySourceAllowed(source, mode, actionKind) {
  if (source !== 'shake') return true;
  if (mode !== 'transfer') return true;
  return actionKind === 'bid' || actionKind === 'ask';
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
/* Script identification in the farm's mfScriptId format, including
   __by_<main>__usedBy_<main> — the card script previously omitted
   the by/usedBy segment the farm's working gift carries. */
function caScriptId(main) {
  const m = caCanonNation(main) || 'unknown';
  return 'CardAskBid_' + CA_VERSION.replace(/\./g, '_') +
    '__by_' + m + '__usedBy_' + m +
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

/* ---- transfer mode pure helpers ---- */
const CA_TRANSFER_PRICE = 10;
function caXmlText(block, tag) {
  const m = String(block || '').match(
    new RegExp('<' + tag + '\\b[^>]*>([\\s\\S]*?)</' + tag + '>', 'i'));
  return m ? caDecodeEntities(m[1].replace(/<[^>]+>/g, '')).trim() : null;
}
function caFirstXmlText(block, tags) {
  for (const tag of tags) {
    const v = caXmlText(block, tag);
    if (v != null && v !== '') return v;
  }
  return null;
}
function caFirstAttr(tag, names) {
  for (const name of names) {
    const v = caAttr(tag, name);
    if (v != null && v !== '') return v;
  }
  return null;
}
/* Explicit copy count from child tags or attributes; null when the
   entry carries none (one entry then means one copy). An explicit
   zero stays zero. */
function caExplicitCopies(block, openTag) {
  const raw = caFirstXmlText(block,
    ['COPIES', 'COPY', 'NUM_COPIES', 'NUMCOPIES', 'COUNT',
     'QUANTITY', 'QTY', 'AMOUNT']) ||
    caFirstAttr(openTag,
      ['copies', 'num_copies', 'numcopies', 'count', 'quantity', 'qty', 'amount']);
  if (raw == null) return null;
  const n = Number(String(raw).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : null;
}
function caXmlTagNames(xml, limit) {
  const seen = [];
  for (const m of String(xml || '').matchAll(/<([A-Za-z][\w-]*)\b/g)) {
    const t = m[1].toUpperCase();
    if (!seen.includes(t)) seen.push(t);
    if (seen.length >= (limit || 24)) break;
  }
  return seen;
}
/* Owners, tolerant of the shapes the API has used: OWNER blocks
   (plain text, NATION/NAME child, or nation/name/id attribute, with
   optional copies), NATION blocks, or a bare comma/space list inside
   OWNERS. Detailed form carries raw counts for diagnostics. */
function caParseOwnersDetailed(xml) {
  const s = String(xml || '');
  const ownersOpen = (s.match(/<OWNERS\b[^>]*>/i) || [''])[0];
  const section = (s.match(/<OWNERS\b[^>]*>([\s\S]*?)<\/OWNERS>/i) ||
    [null, s])[1];
  const numRaw = caFirstXmlText(s,
    ['NUM_OWNERS', 'NUMOWNERS', 'OWNER_COUNT', 'OWNERS_COUNT']) ||
    caFirstAttr(ownersOpen, ['num_owners', 'numowners', 'count']);
  const numOwners = numRaw == null ? null :
    (Number.isFinite(Number(numRaw)) ? Math.floor(Number(numRaw)) : null);
  const owners = {};
  let entries = 0;
  const add = (nation, copies) => {
    const n = caCanonNation(nation);
    if (!n) return; /* numeric nations (e.g. main) are valid */
    const c = copies == null ? 1 : Math.max(0, Math.floor(copies));
    if (c > 0) owners[n] = (owners[n] || 0) + c;
  };
  const ownerBlocks =
    section.match(/<OWNER\b[^>]*?(?:\/>|>[\s\S]*?<\/OWNER>)/gi) || [];
  if (ownerBlocks.length) {
    entries = ownerBlocks.length;
    for (const block of ownerBlocks) {
      const open = (block.match(/<OWNER\b[^>]*>/i) || [''])[0];
      let nation = caFirstXmlText(block, ['NATION', 'NAME', 'OWNER_NAME']) ||
        caFirstAttr(open, ['nation', 'name', 'id', 'owner']);
      let copies = caExplicitCopies(block, open);
      if (!nation) {
        const text = caDecodeEntities(
          block.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
        const trailing = text.match(/^(.+?)[\s(]+(\d+)\)?$/);
        if (trailing && copies == null) {
          nation = trailing[1]; copies = Number(trailing[2]);
        } else nation = text;
      }
      add(nation, copies);
    }
  } else {
    const nationBlocks =
      section.match(/<NATION\b[^>]*?(?:\/>|>[\s\S]*?<\/NATION>)/gi) || [];
    if (nationBlocks.length) {
      entries = nationBlocks.length;
      for (const block of nationBlocks) {
        const open = (block.match(/<NATION\b[^>]*>/i) || [''])[0];
        add(caDecodeEntities(block.replace(/<[^>]+>/g, ' ')).trim() ||
          caFirstAttr(open, ['id', 'name']),
          caExplicitCopies(block, open));
      }
    } else if (ownersOpen) {
      /* Bare list: <OWNERS>9005,puppet_one puppet_two</OWNERS> */
      const tokens = caDecodeEntities(section.replace(/<[^>]+>/g, ' '))
        .split(/[,;|\n]+/).flatMap((part) => part.trim().split(/\s+/))
        .filter(Boolean);
      entries = tokens.length;
      for (const token of tokens) add(token, 1);
    }
  }
  const nations = Object.keys(owners);
  return { owners, entries, numOwners,
    distinct: nations.length,
    totalCopies: nations.reduce((a, n) => a + owners[n], 0),
    tags: caXmlTagNames(s) };
}
function caParseOwners(xml) {
  return caParseOwnersDetailed(xml).owners;
}
/* Owners endpoint is the primary count source. It is usable only
   when it actually parsed copies; a missing/zero owners result
   falls back to deck scans. A nation absent from a usable owners
   list owns zero — no deck scan needed to confirm that. */
function caOwnersUsable(diag) {
  return !!(diag && diag.entries > 0 && diag.totalCopies > 0);
}
function caOwnersCount(diag, nation) {
  if (!diag || !diag.owners) return 0;
  return diag.owners[caCanonNation(nation)] || 0;
}
/* Deck copies, tolerant: CARD entries with CARDID/CARD_ID/ID/DBID
   child or attribute, SEASON child/attribute (absent season still
   counts, flagged), explicit copies in several spellings. Detailed
   form carries raw entry/match counts for diagnostics. */
function caDeckCountDetailed(xml, cardId, season) {
  const s = String(xml || '');
  const blocks = s.match(/<CARD\b[^>]*?(?:\/>|>[\s\S]*?<\/CARD>)/gi) || [];
  let copies = 0, idMatches = 0, seasonMatches = 0,
    seasonMissing = 0, otherSeason = 0;
  for (const block of blocks) {
    const open = (block.match(/<CARD\b[^>]*>/i) || [''])[0];
    const id = caFirstXmlText(block, ['CARDID', 'CARD_ID', 'ID', 'DBID']) ||
      caFirstAttr(open, ['cardid', 'card_id', 'id', 'dbid']);
    if (id == null || Number(id) !== Number(cardId)) continue;
    idMatches += 1;
    const seas = caFirstXmlText(block, ['SEASON']) ||
      caFirstAttr(open, ['season']);
    if (seas == null || seas === '') seasonMissing += 1;
    else if (Number(seas) !== Number(season)) { otherSeason += 1; continue; }
    else seasonMatches += 1;
    const explicit = caExplicitCopies(block, open);
    copies += explicit == null ? 1 : explicit;
  }
  return { copies, entries: blocks.length, idMatches, seasonMatches,
    seasonMissing, otherSeason, tags: caXmlTagNames(s) };
}
function caCountDeckCopies(xml, cardId, season) {
  return caDeckCountDetailed(xml, cardId, season).copies;
}
function caParseBank(xml) {
  const raw = caXmlText(xml, 'BANK');
  if (raw == null || raw === '') return null;
  const v = Number(raw);
  return Number.isFinite(v) ? v : null;
}
/* NS API read query form (Gold Retriever / Jeremy's endpoint):
   api.cgi?q=cards+info;nationname=<nation> — semicolon separators,
   '+' in q is the shard separator (must NOT be %2B-encoded, which
   URLSearchParams does), and the read nation param is nationname=.
   Commands are different: see caApiCommandParams below. */
function caApiQuery(params) {
  const order = ['q', 'c', 'nationname', 'cardid', 'season', 'to',
    'mode', 'token', 'script'];
  const keys = Object.keys(params || {}).sort((a, b) => {
    const ia = order.indexOf(a), ib = order.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  return keys.map((k) => k + '=' + (k === 'q'
    ? String(params[k]).replace(/[^A-Za-z0-9+]/g, '')
    : encodeURIComponent(String(params[k])))).join(';');
}
/* API card commands (giftcard) match the farm script's working
   mfApiCommandParams shape exactly: nation= (NOT nationname= — that
   gave gift prepare HTTP 400), c, cardid, season, to, mode, and
   token on execute. Sent URLSearchParams-encoded in both the URL
   query (after script=/userclick=) and the POST body, like the
   farm's mfApiPost. Reads keep nationname= via caApiQuery. */
function caApiCommandParams(command, nation, cardId, season, extra, mode, token) {
  const params = { nation: caCanonNation(nation), c: command,
    cardid: String(cardId), season: String(season) };
  for (const k of Object.keys(extra || {})) {
    params[k] = k === 'to' ? caCanonNation(extra[k]) : extra[k];
  }
  params.mode = mode;
  if (mode === 'execute') params.token = token || '';
  return params;
}
function caApiBodySnippet(text) {
  const err = caParseApiError(text);
  if (err) return err.slice(0, 200);
  const clean = caDecodeEntities(String(text || '')
    .replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  return clean ? clean.slice(0, 200) : '(empty response body)';
}
/* Full API error body for the transfer log (gift failures): the
   <ERROR> content whole, else the stripped body, capped only to
   keep one log entry readable. The 200-char snippet hid the
   reason a gift prepare was rejected. */
function caApiFullError(text) {
  const err = caParseApiError(text);
  if (err) return err.slice(0, 1000);
  const clean = caDecodeEntities(String(text || '')
    .replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  return clean ? clean.slice(0, 1000) : '(empty response body)';
}
/* Where a puppet's password came from, for preflight logging.
   Never returns the password itself. */
function caPasswordSource(settings, nation) {
  const s = caNormalizeSettings(settings);
  if (s.overrides[caCanonNation(nation)]) return 'override';
  if (s.sharedPassword) return 'shared';
  return 'none';
}
/* Per-puppet X-Pin cache (Jeremy, v1.13.0): the first gift
   prepare for a puppet authenticates with X-Password and the
   API returns an X-Pin; every later request for that puppet —
   prepare and execute alike — uses X-Pin instead of resending
   the password. In memory only: never persisted to storage,
   transfer state, or diagnostics, so a page reload starts each
   puppet back on password auth. */
function caCreatePinCache() { return {}; }
function caPinCacheGet(cache, nation) {
  if (!cache || typeof cache !== 'object') return '';
  return cache[caCanonNation(nation)] || '';
}
function caPinCacheSet(cache, nation, pin) {
  const n = caCanonNation(nation);
  const p = String(pin || '');
  if (!cache || typeof cache !== 'object' || !n || !p) return false;
  cache[n] = p;
  return true;
}
function caPinCacheClear(cache, nation) {
  if (!cache || typeof cache !== 'object') return false;
  const n = caCanonNation(nation);
  if (!Object.prototype.hasOwnProperty.call(cache, n)) return false;
  delete cache[n];
  return true;
}
/* Auth for the next gift request to a puppet: cached X-Pin wins,
   else X-Password, else none. Method name is safe to log; the
   header values are not. */
function caGiftAuth(cache, nation, password) {
  const pin = caPinCacheGet(cache, nation);
  if (pin) return { method: 'pin', headers: { 'X-Pin': pin } };
  if (password)
    return { method: 'password',
      headers: { 'X-Password': String(password) } };
  return { method: 'none', headers: {} };
}
/* Did the API reject our auth (vs the gift itself)? Only then is
   a stale cached pin worth refreshing with the password. A bare
   HTTP 400 with no auth wording is not proof the pin is bad. */
function caIsAuthFailure(status, text) {
  if (status === 401 || status === 403) return true;
  const err = caParseApiError(text) || String(text || '');
  return /password|auth|login|credential|\bpin\b/i.test(err);
}
/* Preflight line logged before every gift prepare: exactly what
   will be sent (param names, auth method, no password/pin value)
   plus the context that differs from the farm's working gift —
   which nation the browser is logged in as vs the puppet being
   gifted from. */
function caGiftPreflightLine(nation, main, password, source, logged,
    authMethod) {
  const pw = String(password || '');
  const auth = authMethod === 'pin' ? 'pin (cached X-Pin, ' +
      'password not sent)'
    : authMethod === 'none' ? 'none'
    : 'password (X-Password)';
  const params = caApiCommandParams('giftcard', nation, CA_CARD,
    CA_SEASON, { to: main }, 'prepare');
  return 'gift preflight: nation=' + params.nation +
    ' to=' + params.to + ' cardid=' + params.cardid +
    ' season=' + params.season +
    ' params=[' + Object.keys(params).join(',') + ']' +
    ' auth=' + auth +
    ' password=' + (pw ? source + ' len ' + pw.length : 'MISSING') +
    (pw && pw !== pw.trim() ? ' (has leading/trailing space!)' : '') +
    ' logged-in=' + (caCanonNation(logged) || 'unknown') +
    ' credentials=omit (header auth, no session cookie)';
}
/* Plain-language hint for known gift rejection causes. */
/* Body length/tags for a failed gift response, so an empty or
   non-XML body still leaves evidence in the log (v1.11 showed
   HTTP 400 with no reason text at all). */
function caApiBodyDiag(text) {
  const t = String(text || '');
  const tags = caXmlTagNames(t);
  return ' [body ' + t.length + ' chars, tags ' +
    (tags.length ? tags.join('/') : 'none') + ']';
}
function caGiftErrorHint(message) {
  const m = String(message || '').toLowerCase();
  if (/password|auth|login|pin|credential/.test(m))
    return 'hint: API rejected the password for this puppet — ' +
      'check the shared/override password in \u2699 (length in preflight)';
  if (/insufficient|not enough|bank|funds|afford|fee/.test(m))
    return 'hint: gift fee (junk value) may exceed this puppet\'s bank';
  if (/not own|does not own|no such card|not in.*deck|already/.test(m))
    return 'hint: puppet may not own a giftable copy (already ' +
      'gifted, on auction, or owners count was stale)';
  if (/recipient|destination|no such nation|unknown nation/.test(m))
    return 'hint: recipient (main nation in \u2699) may be wrong';
  return '';
}
function caParseApiSuccess(text) {
  const m = String(text || '').match(/<SUCCESS>([^<]*)<\/SUCCESS>/i);
  return m ? m[1].trim() : null;
}
function caParseApiError(text) {
  const m = String(text || '').match(/<ERROR>([\s\S]*?)<\/ERROR>/i);
  return m ? caDecodeEntities(m[1].replace(/<[^>]+>/g, '')).trim() : null;
}
function caBidsForBank(bank) {
  const b = Number(bank);
  if (!Number.isFinite(b) || b <= 11) return 0;
  return Math.floor((b - 1) / CA_TRANSFER_PRICE);
}
function caShuffle(list, rng) {
  const out = (list || []).slice();
  const rand = typeof rng === 'function' ? rng : Math.random;
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
/* Total bid capacity found so far; bank scan stops early once this
   reaches the cards available on main — no need to check the rest. */
function caBidCapacity(entries) {
  return (entries || []).reduce((sum, e) => sum + Math.max(0,
    e.capacity != null ? Math.floor(Number(e.capacity) || 0)
      : caBidsForBank(e.bank)), 0);
}
function caBankScanDone(entries, cap) {
  const need = Math.max(0, Math.floor(Number(cap) || 0));
  return need === 0 || caBidCapacity(entries) >= need;
}
/* Running totals shown on the transfer loading bar. All counts are
   live: cards on main (owners endpoint), gifted this run, bid
   capacity found vs needed (= cards on main), banks checked, and
   bids queued once the queue is built. */
function caTransferTotalsLine(totals, mainNation) {
  const t = totals || {};
  const num = (v) => v == null || !Number.isFinite(Number(v))
    ? '?' : String(Math.max(0, Math.floor(Number(v))));
  return 'Cards on ' + (caCanonNation(mainNation) || 'main') + ': ' +
    num(t.cardsOnMain) + ' · gifted: ' + num(t.gifted || 0) +
    ' · bid capacity: ' + num(t.bidCapacity || 0) + '/' +
    num(t.bidNeeded) + ' needed · banks checked: ' +
    num(t.banksChecked || 0) + '/' + num(t.banksTotal) +
    ' · bids queued: ' + num(t.bidsQueued || 0);
}
/* Random-order allocation, capped at cards available on main.
   Each puppet keeps at least 1 bank: capacity is caBidsForBank. */
function caBuildBidQueue(entries, cap, rng) {
  let remaining = Math.max(0, Math.floor(Number(cap) || 0));
  const queue = [];
  for (const e of caShuffle(entries || [], rng)) {
    if (remaining <= 0) break;
    const capacity = e.capacity != null ? Math.floor(Number(e.capacity) || 0)
      : caBidsForBank(e.bank);
    const take = Math.min(Math.max(0, capacity), remaining);
    if (take > 0) {
      queue.push({ nation: caCanonNation(e.nation), bank: Number(e.bank),
        total: take, remaining: take });
      remaining -= take;
    }
  }
  return queue;
}
function caTransferNextAction(state, loggedNation, mainNation) {
  const st = state || {};
  const main = caCanonNation(mainNation || st.mainNation) || '9005';
  const logged = caCanonNation(loggedNation);
  if (!st.phase || st.phase === 'cancelled' || st.phase === 'done')
    return { kind: 'start', nation: main, price: CA_TRANSFER_PRICE, count: 0 };
  if (st.phase === 'api' || st.phase === 'api-error')
    return { kind: 'resume-api', nation: main, price: CA_TRANSFER_PRICE, count: 0 };
  if (st.phase === 'bids') {
    const queue = st.queue || [];
    let idx = st.queueIndex || 0;
    while (queue[idx] && !(queue[idx].remaining > 0)) idx += 1;
    const cur = queue[idx];
    if (!cur)
      return { kind: 'advance', nation: main, price: CA_TRANSFER_PRICE, count: 0 };
    if (logged !== cur.nation)
      return { kind: 'login', nation: cur.nation, mode: 'bid',
        price: CA_TRANSFER_PRICE, count: cur.remaining };
    return { kind: 'bid', nation: cur.nation, mode: 'bid',
      price: CA_TRANSFER_PRICE, count: cur.remaining };
  }
  if (st.phase === 'asks') {
    if (!(st.asksRemaining > 0))
      return { kind: 'done', nation: main, price: CA_TRANSFER_PRICE, count: 0 };
    if (logged !== main)
      return { kind: 'login', nation: main, mode: 'ask',
        price: CA_TRANSFER_PRICE, count: st.asksRemaining };
    return { kind: 'ask', nation: main, mode: 'ask',
      price: CA_TRANSFER_PRICE, count: st.asksRemaining };
  }
  return { kind: 'start', nation: main, price: CA_TRANSFER_PRICE, count: 0 };
}
/* One resolved market outcome. Error changes nothing (retry/skip);
   placed/unknown counts once. Returns a new state. */
function caApplyTransferOutcome(state, mode, outcome) {
  const st = JSON.parse(JSON.stringify(state || {}));
  if (outcome === 'error') return st;
  if (mode === 'bid' && st.phase === 'bids') {
    const cur = (st.queue || [])[st.queueIndex || 0];
    if (cur && cur.remaining > 0) {
      cur.remaining -= 1;
      st.bidsPlaced = (st.bidsPlaced || 0) + 1;
      if (cur.remaining <= 0) st.queueIndex = (st.queueIndex || 0) + 1;
    }
    const next = (st.queue || [])[st.queueIndex || 0];
    if (!next || !(next.remaining > 0)) {
      st.phase = 'asks';
      st.asksRemaining = st.bidsPlaced || 0;
      st.asksTotal = st.bidsPlaced || 0;
    }
  } else if (mode === 'ask' && st.phase === 'asks') {
    if (st.asksRemaining > 0) {
      st.asksRemaining -= 1;
      st.asksPlaced = (st.asksPlaced || 0) + 1;
    }
    if (!(st.asksRemaining > 0)) st.phase = 'done';
  }
  return st;
}
function caSkipTransferCurrent(state) {
  const st = JSON.parse(JSON.stringify(state || {}));
  if (st.phase === 'bids') {
    const cur = (st.queue || [])[st.queueIndex || 0];
    if (cur && cur.remaining > 0) cur.remaining -= 1;
    if (!cur || cur.remaining <= 0) st.queueIndex = (st.queueIndex || 0) + 1;
    const next = (st.queue || [])[st.queueIndex || 0];
    if (!next || !(next.remaining > 0)) {
      st.phase = 'asks'; st.asksRemaining = st.bidsPlaced || 0;
      st.asksTotal = st.bidsPlaced || 0;
    }
  } else if (st.phase === 'asks' && st.asksRemaining > 0) {
    st.asksRemaining -= 1;
    if (!(st.asksRemaining > 0)) st.phase = 'done';
  }
  return st;
}


/* ---- error handling (pure, unit-tested) ---- */
function caErrorMessage(e) {
  if (e == null) return 'unknown error';
  if (typeof e === 'string') return e.slice(0, 300);
  const msg = e.message || e.reason && (e.reason.message || e.reason) || e;
  return String(msg).slice(0, 300);
}
function caClassifyError(e) {
  const stack = String((e && (e.stack || e.reason && e.reason.stack)) || '');
  const file = String((e && (e.filename || e.source)) || '');
  if (/card-askbid|CardAskBid|ca[A-Z]/.test(stack + ' ' + file)) return 'own';
  return stack || file ? 'foreign' : 'own';
}
function caErrorEntry(context, e, meta) {
  meta = meta || {};
  return { at: meta.at || null, context: String(context || 'unknown').slice(0, 80),
    message: caErrorMessage(e), kind: caClassifyError(e),
    version: CA_VERSION, path: String(meta.path || '').slice(0, 200),
    mode: meta.mode || null, phase: meta.phase || null,
    mayHaveLanded: !!meta.mayHaveLanded };
}
function caAppendErrorLog(list, entry, max) {
  return (Array.isArray(list) ? list : []).concat([entry])
    .slice(-(max || 20));
}
function caRetryAdvice(context, mayHaveLanded) {
  if (mayHaveLanded)
    return 'It may have landed — do not retry blindly; verify on the page / resume scan first.';
  if (/owners|bank|deck|read|scan/i.test(String(context || '')))
    return 'Nothing was submitted — safe to tap Resume / retry.';
  return 'State is preserved — check the status/log, then retry or reset in ⚙.';
}
function caNormalizeTransferState(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const st = Object.assign({}, raw);
  st.phase = ['api','api-error','bids','asks','done','cancelled'].includes(st.phase)
    ? st.phase : 'api-error';
  st.queue = (Array.isArray(st.queue) ? st.queue : []).filter(
    (e) => e && typeof e === 'object').map((e) => ({
      nation: caCanonNation(e.nation), bank: Number(e.bank) || 0,
      total: Math.max(0, Math.floor(Number(e.total) || 0)),
      remaining: Math.max(0, Math.floor(Number(e.remaining) || 0)) }))
    .filter((e) => e.nation);
  st.queueIndex = Math.min(st.queue.length,
    Math.max(0, Math.floor(Number(st.queueIndex) || 0)));
  for (const k of ['transferred','bidsPlaced','asksPlaced','asksRemaining','asksTotal'])
    st[k] = Math.max(0, Math.floor(Number(st[k]) || 0));
  st.log = (Array.isArray(st.log) ? st.log : []).map(String).slice(-80);
  st.failures = (Array.isArray(st.failures) ? st.failures : [])
    .map(String).slice(-40);
  st.totals = st.totals && typeof st.totals === 'object' ? st.totals : {};
  st.progress = st.progress && typeof st.progress === 'object'
    ? st.progress : { done: 0, total: 1, label: 'Recovered state' };
  return st;
}
function caDiagnosticsText(info) {
  const d = info || {};
  const lines = ['Card Ask/Bid diagnostics',
    'version: ' + CA_VERSION,
    'path: ' + String(d.path || ''),
    'mode: ' + String(d.mode || '?') + ' phase: ' + String(d.phase || '?'),
    'branch: ' + String(d.branch || '?'),
    'logged nation: ' + String(d.loggedNation || 'unknown'),
    'errors:'];
  for (const e of (d.errors || []).slice(-10))
    lines.push('- [' + (e.kind || '?') + '] ' + e.context + ': ' + e.message);
  if (!(d.errors || []).length) lines.push('- none recorded');
  lines.push('transfer log:');
  for (const l of (d.transferLog || []).slice(-30)) lines.push('- ' + l);
  if (!(d.transferLog || []).length) lines.push('- none');
  return lines.join('\n').slice(0, 6000);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    CA_VERSION, CA_CARD, CA_SEASON, caIsTargetCard, caFormatPrice,
    caNormalizeSettings, caExtractLocalId, caExtractForm,
    caAssembleFields, caResponseState, caScriptId, caStampIdentified,
    caButtonLabel, caNormalizeLabel, caControlLabel, caDescribeControls,
    caInputScore, caButtonScore, caPickPageControls, caPendingOutcome,
    caNormalizeShakeSens, caNormalizeShakeLockout, caShakeStep,
    caCanSubmit, caPrimarySourceAllowed, caMotionOverlayDecision,
    caCanonNation, caParsePuppets,
    caParseOverrides, caPasswordFor, CA_TRANSFER_PRICE, caParseOwners,
    caParseOwnersDetailed, caOwnersUsable, caOwnersCount, caCountDeckCopies, caDeckCountDetailed,
    caXmlTagNames, caParseBank, caApiQuery, caApiCommandParams,
    caApiBodySnippet, caApiFullError, caPasswordSource,
    caCreatePinCache, caPinCacheGet, caPinCacheSet, caPinCacheClear,
    caGiftAuth, caIsAuthFailure,
    caGiftPreflightLine, caGiftErrorHint, caApiBodyDiag,
    caParseApiSuccess, caParseApiError,
    caBidsForBank, caBidCapacity, caBankScanDone, caTransferTotalsLine, caShuffle,
    caBuildBidQueue, caTransferNextAction,
    caApplyTransferOutcome, caSkipTransferCurrent, caSettingsSections,
    caErrorMessage, caClassifyError, caErrorEntry, caAppendErrorLog,
    caRetryAdvice, caNormalizeTransferState, caDiagnosticsText,
  };
}

/* ---- page UI (browser only) ---- */
if (typeof document !== 'undefined' &&
    typeof location !== 'undefined' && caIsTargetCard(location.href)) {
  /* Error capture first: never crash silently. Foreign page errors
     are logged separately and never replace our controls/status. */
  const CA_ERROR_KEY = 'ca_errors_6271913_s4';
  const caUi = { render: null, tLog: null, mode: null, phase: null,
    branch: 'boot', loggedNation: null, transferLog: null };
  let caErrors = [];
  try { caErrors = JSON.parse(localStorage.getItem(CA_ERROR_KEY) || '[]'); }
  catch (e) { caErrors = []; }
  if (!Array.isArray(caErrors)) caErrors = [];
  function caRecordError(context, e, opts) {
    opts = opts || {};
    try {
      const entry = caErrorEntry(context, e, { at: Date.now(),
        path: location.pathname + location.search,
        mode: caUi.mode && caUi.mode(), phase: caUi.phase && caUi.phase(),
        mayHaveLanded: opts.mayHaveLanded });
      caErrors = caAppendErrorLog(caErrors, entry, 20);
      try { localStorage.setItem(CA_ERROR_KEY, JSON.stringify(caErrors)); }
      catch (err) {}
      if (entry.kind === 'foreign' && !opts.forceStatus) return entry;
      const msg = 'Error (' + context + '): ' + entry.message + ' ' +
        caRetryAdvice(context, opts.mayHaveLanded) +
        ' Open ⚙ → Copy diagnostics if it repeats.';
      try { if (caUi.tLog) caUi.tLog(msg); } catch (err) {}
      try { if (caUi.render) caUi.render(msg); } catch (err) {}
      return entry;
    } catch (err) { return null; }
  }
  window.addEventListener('error', (ev) => {
    caRecordError('window error', ev.error || ev.message || ev);
  });
  window.addEventListener('unhandledrejection', (ev) => {
    caRecordError('unhandled rejection', ev.reason || ev);
  });
  function caSafe(context, fn) {
    return function (...args) {
      try {
        const r = fn.apply(this, args);
        if (r && typeof r.catch === 'function')
          r.catch((e) => caRecordError(context, e));
        return r;
      } catch (e) { caRecordError(context, e); return undefined; }
    };
  }
  function caInit() {
  const LS_KEY = 'ca_settings_6271913_s4';
  const PENDING_KEY = 'ca_pending_6271913_s4';
  const TRANSFER_KEY = 'ca_transfer_6271913_s4';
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

  let transfer = caNormalizeTransferState(readStored(TRANSFER_KEY));
  function saveTransfer() { writeStored(TRANSFER_KEY, transfer); }
  function tLog(msg) {
    if (!transfer) return;
    transfer.log = (transfer.log || []).concat(
      [new Date().toLocaleTimeString() + ' ' + msg]).slice(-80);
    transfer.updatedAt = Date.now();
    saveTransfer();
  }
  const loggedNation = () => caCanonNation(
    document.body && document.body.getAttribute('data-nname') || '');
  const captchaPage = () => /paperwork inspection/i.test(
    document.title + ' ' + (document.body ? document.body.innerText.slice(0, 2000) : ''));

  /* Pending submit resolves on return/reload exactly once. */
  let pending = readStored(PENDING_KEY);
  let returnMsg = null;
  if (pending && pending.mode) {
    const outcome = caPendingOutcome(
      document.body ? document.body.innerText : '', pending.mode);
    if (pending.transfer && transfer) {
      transfer = caApplyTransferOutcome(transfer, pending.mode, outcome);
      tLog(outcome === 'error'
        ? pending.mode + ' rejected for ' + pending.nation + ' — not counted'
        : pending.mode + ' counted for ' + pending.nation +
          ' (bids ' + (transfer.bidsPlaced || 0) +
          ', asks ' + (transfer.asksPlaced || 0) + ')');
      saveTransfer();
      returnMsg = outcome === 'error'
        ? 'Last transfer ' + pending.mode + ' was rejected — retry or skip in ⚙.'
        : 'Transfer ' + pending.mode + ' counted for ' + pending.nation + '.';
    } else if (outcome === 'error') {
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
    'font:700 24px Georgia,serif;touch-action:manipulation';
  const progressWrap = document.createElement('div');
  progressWrap.style.cssText = 'position:fixed;left:0;right:0;' +
    'bottom:calc(120px + env(safe-area-inset-bottom));z-index:99999;' +
    'background:rgba(10,18,32,.96);color:#f5ecd7;padding:6px 12px 2px;' +
    'font:13px sans-serif;display:none';
  progressWrap.innerHTML = '<div id="ca-progress-label"></div>' +
    '<div id="ca-progress-totals" style="font-size:13px;opacity:.92"></div>' +
    '<div style="height:10px;background:#24365e;border-radius:5px;overflow:hidden;margin:4px 0 6px">' +
    '<div id="ca-progress-fill" style="height:100%;width:0%;background:#c9a227"></div></div>';
  const status = document.createElement('div');
  status.style.cssText = 'position:fixed;left:0;right:0;' +
    'bottom:calc(120px + env(safe-area-inset-bottom));z-index:99998;' +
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
  const inputCss = 'font-size:17px;width:100%';
  panel.innerHTML =
    '<h2 style="font-family:Georgia,serif">Card 6271913 · Season 4</h2>' +
    '<label>Mode<br><select id="ca-mode" style="' + inputCss + '">' +
    '<option value="ask">Ask (sell)</option>' +
    '<option value="bid">Bid (buy)</option>' +
    '<option value="transfer">Transfer</option></select></label><br><br>' +
    '<div id="ca-sec-askbid">' +
    '<label>Price<br><input id="ca-price" type="number" step="0.01" min="0" ' +
    'inputmode="decimal" style="' + inputCss + '"></label><br><br>' +
    '<label>Number to add<br><input id="ca-count" type="number" step="1" ' +
    'min="0" max="999" inputmode="numeric" style="' + inputCss + '"></label>' +
    '<p>Each tap fills the page\'s own price box and clicks its own ' +
    'submit button.</p></div>' +
    '<div id="ca-sec-transfer">' +
    '<label>Main nation<br><input id="ca-main" type="text" autocapitalize="none" autocorrect="off" autocomplete="off" spellcheck="false" style="' + inputCss + '"></label><br><br>' +
    '<label>Puppets (one per line)<br><textarea id="ca-puppets" rows="6" autocapitalize="none" autocorrect="off" autocomplete="off" spellcheck="false" style="' + inputCss + '"></textarea></label><br><br>' +
    '<label>Shared password (this phone only)<br><input id="ca-sharedpw" type="password" autocapitalize="none" autocorrect="off" autocomplete="off" spellcheck="false" style="' + inputCss + '"></label><br><br>' +
    '<label>Password overrides (nation=password, one per line)<br>' +
    '<textarea id="ca-overrides" rows="3" autocapitalize="none" autocorrect="off" autocomplete="off" spellcheck="false" style="' + inputCss + '"></textarea></label><br><br>' +
    '<button id="ca-transfer-skip" style="width:100%;height:52px;font-size:17px;background:#24365e;color:#f5ecd7;border:1px solid #c9a227;margin-bottom:10px">Skip current transfer bid/ask</button>' +
    '<button id="ca-transfer-reset" style="width:100%;height:52px;font-size:17px;background:#4a2430;color:#f5ecd7;border:1px solid #c9a227;margin-bottom:14px">Cancel / reset transfer</button>' +
    '<div id="ca-transfer-log" style="white-space:pre-wrap;font-size:13px;background:#101c30;padding:10px;margin-bottom:14px"></div>' +
    '<p>API phase gifts every puppet copy to main with a progress bar ' +
    '(tap Start only — shake never starts it), then each puppet bid ' +
    'and main ask at 10 is your tap/shake (login is tap-only) — ' +
    'never sending the next until the ' +
    'last returned.</p></div>' +
    '<div id="ca-sec-motion">' +
    '<h3 style="font-family:Georgia,serif">Motion</h3>' +
    '<label><input id="ca-shake" type="checkbox"> Shake motion triggers</label><br><br>' +
    '<label>Shake sensitivity (lower = gentler)<br><input id="ca-shakesens" type="number" step="0.5" min="1" max="30" inputmode="decimal" style="' + inputCss + '"></label><br><br>' +
    '<label>Shake lockout / stop time (ms)<br><input id="ca-shakelock" type="number" step="50" min="0" max="2000" inputmode="numeric" style="' + inputCss + '"></label><br><br>' +
    '<button id="ca-enable-motion" style="width:100%;height:56px;font-size:18px;background:#24365e;color:#f5ecd7;border:2px solid #c9a227;margin-bottom:12px">Enable motion</button></div>' +
    '<button id="ca-copy-diag" style="width:100%;height:52px;font-size:17px;background:#24365e;color:#f5ecd7;border:1px solid #c9a227;margin-bottom:12px">Copy diagnostics</button>' +
    '<div id="ca-diag-out" style="white-space:pre-wrap;font-size:12px;background:#101c30;padding:10px;margin-bottom:14px;display:none"></div>' +
    '<button id="ca-save" style="width:100%;height:64px;font-size:20px;' +
    'background:#1d3a5f;color:#f5ecd7;border:2px solid #c9a227">' +
    'Save &amp; close</button>';

  let locked = false, apiRunning = false, cancelApi = false;
  function transferSummary() {
    if (!transfer) return 'Transfer: set puppets + password in ⚙, then Start.';
    const q = transfer.queue || [];
    const qLeft = q.reduce((a, e) => a + (e.remaining || 0), 0);
    return 'Transfer ' + transfer.phase + ': cards on ' +
      (transfer.mainNation || settings.mainNation) + ' ' +
      (transfer.cardsAvailable == null ? '?' : transfer.cardsAvailable) +
      ' · gifted ' + (transfer.transferred || 0) +
      ' · bids ' + (transfer.bidsPlaced || 0) + ' placed, ' + qLeft + ' queued' +
      ' · asks ' + (transfer.asksPlaced || 0) + ' placed, ' +
      (transfer.asksRemaining || 0) + ' left' +
      ' · logged in as ' + (loggedNation() || 'unknown') + '.';
  }
  function currentAction() {
    if (settings.mode !== 'transfer')
      return { kind: settings.mode, mode: settings.mode,
        nation: loggedNation(), price: settings.price, count: settings.count };
    return caTransferNextAction(transfer, loggedNation(), settings.mainNation);
  }
  function setProgress(done, total, label) {
    if (!transfer) return;
    transfer.progress = { done, total, label };
    saveTransfer();
    renderProgress();
  }
  function setTotals(patch) {
    if (!transfer) return;
    transfer.totals = Object.assign({}, transfer.totals || {}, patch || {});
    saveTransfer();
    renderProgress();
  }
  function renderProgress() {
    const pr = transfer && transfer.progress;
    const show = settings.mode === 'transfer' && pr && pr.total > 0 &&
      transfer.phase !== 'done';
    progressWrap.style.display = show ? 'block' : 'none';
    status.style.bottom = show
      ? 'calc(186px + env(safe-area-inset-bottom))'
      : 'calc(120px + env(safe-area-inset-bottom))';
    if (!show) return;
    const pct = Math.min(100, Math.round(100 * pr.done / Math.max(1, pr.total)));
    progressWrap.querySelector('#ca-progress-label').textContent =
      (pr.label || 'Transfer') + ' — ' + pr.done + '/' + pr.total +
      ' (' + pct + '%)';
    progressWrap.querySelector('#ca-progress-totals').textContent =
      caTransferTotalsLine(transfer.totals,
        transfer.mainNation || settings.mainNation);
    progressWrap.querySelector('#ca-progress-fill').style.width = pct + '%';
  }
  function render(msg) {
    const action = currentAction();
    let label, disabled = locked || apiRunning;
    if (captchaPage()) {
      label = 'Solve captcha above';
      disabled = true;
      if (msg == null) msg = 'Captcha page — solve it yourself, then the transfer button resumes.';
    } else if (apiRunning) {
      label = 'Transfer scan running…';
    } else if (settings.mode === 'transfer') {
      if (locked || pending) label = 'Waiting for last request to return…';
      else if (action.kind === 'start')
        label = transfer && transfer.phase === 'done'
          ? 'Transfer done — Start again' : 'Start transfer scan';
      else if (action.kind === 'resume-api') label = 'Resume transfer scan';
      else if (action.kind === 'login')
        label = 'Log in as ' + action.nation.replace(/_/g, ' ');
      else if (action.kind === 'bid')
        label = 'Bid 10 as ' + action.nation.replace(/_/g, ' ') +
          ' (' + action.count + ' left for puppet)';
      else if (action.kind === 'ask')
        label = 'Ask 10 as ' + action.nation.replace(/_/g, ' ') +
          ' (' + action.count + ' left)';
      else label = 'Transfer done';
      if (action.kind === 'done') disabled = true;
    } else {
      label = caButtonLabel(settings, locked || !!pending);
      disabled = disabled || settings.price <= 0 || settings.count <= 0;
    }
    bar.textContent = label;
    bar.disabled = disabled;
    bar.style.opacity = disabled ? '0.55' : '1';
    if (msg != null) status.textContent = msg;
    renderProgress();
    const logEl = panel.querySelector('#ca-transfer-log');
    if (logEl) logEl.textContent = transfer && transfer.log
      ? transfer.log.slice(-30).join('\n') : 'No transfer log yet.';
  }

  caUi.render = (m) => { try { render(m); } catch (e) {} };
  caUi.tLog = tLog;
  caUi.mode = () => settings.mode;
  caUi.phase = () => transfer && transfer.phase;
  caUi.loggedNation = loggedNation;
  caUi.transferLog = () => transfer && transfer.log;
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
  function findControls(mode) {
    const { els, descs } = collectControls();
    const pick = caPickPageControls(descs, mode || settings.mode);
    if (!pick) return { pick: null, descs };
    const input = els[pick.inputIndex];
    const button = els[pick.buttonIndex];
    [input, button].forEach((el) => {
      try { el.style.outline = '3px solid #c9a227'; } catch (e) {}
    });
    const form = button.closest ? button.closest('form') : null;
    const lidEl = form ? form.querySelector('input[name="localid"]') : null;
    return { pick, descs, input, button, form,
      hasLocalId: !!(lidEl && lidEl.value) };
  }
  function controlsStatus(found, mode) {
    const m = mode || (settings.mode === 'transfer'
      ? (currentAction().mode || 'bid') : settings.mode);
    const f = found || findControls(m);
    if (!f.pick)
      return 'No ' + m + ' box/button found. Page controls: ' +
        caDescribeControls(f.descs);
    return 'Wired: box ' + f.pick.inputLabel + ' + button ' +
      f.pick.buttonLabel + (f.hasLocalId
        ? ' · localid on page' : ' · NO localid in that form') + '.';
  }
  function defaultStatus() {
    if (settings.mode === 'transfer') {
      const a = currentAction();
      return transferSummary() + ((a.kind === 'bid' || a.kind === 'ask')
        ? ' ' + controlsStatus(null, a.mode) : '');
    }
    return controlsStatus();
  }

  function syncPanelSections() {
    const sec = caSettingsSections(panel.querySelector('#ca-mode').value);
    panel.querySelector('#ca-sec-askbid').style.display =
      sec.askbid ? 'block' : 'none';
    panel.querySelector('#ca-sec-transfer').style.display =
      sec.transfer ? 'block' : 'none';
    panel.querySelector('#ca-sec-motion').style.display =
      sec.motion ? 'block' : 'none';
  }
  panel.querySelector('#ca-mode').addEventListener('change', syncPanelSections);
  function fillPanel() {
    panel.querySelector('#ca-mode').value = settings.mode;
    syncPanelSections();
    panel.querySelector('#ca-price').value =
      settings.price > 0 ? caFormatPrice(settings.price) : '';
    panel.querySelector('#ca-count').value = String(settings.count);
    panel.querySelector('#ca-main').value = settings.mainNation;
    panel.querySelector('#ca-puppets').value = settings.puppets.join('\n');
    panel.querySelector('#ca-sharedpw').value = settings.sharedPassword;
    panel.querySelector('#ca-overrides').value =
      Object.keys(settings.overrides).map((k) => k + '=' + settings.overrides[k]).join('\n');
    panel.querySelector('#ca-shake').checked = !!settings.shakeOn;
    panel.querySelector('#ca-shakesens').value = String(settings.shakeSens);
    panel.querySelector('#ca-shakelock').value = String(settings.shakeLockout);
  }
  panel.querySelector('#ca-copy-diag').addEventListener('click',
    caSafe('copy diagnostics', async () => {
      const text = caDiagnosticsText({
        path: location.pathname + location.search,
        mode: settings.mode, phase: transfer && transfer.phase,
        branch: caUi.branch, loggedNation: loggedNation(),
        errors: caErrors, transferLog: transfer && transfer.log });
      const out = panel.querySelector('#ca-diag-out');
      out.style.display = 'block'; out.textContent = text;
      try {
        await navigator.clipboard.writeText(text);
        render('Diagnostics copied. ' + defaultStatus());
      } catch (e) {
        render('Diagnostics shown in ⚙ — long-press to copy. ' +
          caErrorMessage(e));
      }
    }));
  gear.addEventListener('click', caSafe('open settings', () => {
    fillPanel();
    panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
    render();
  }));
  panel.querySelector('#ca-save').addEventListener('click', caSafe('save settings', () => {
    settings = caNormalizeSettings({
      mode: panel.querySelector('#ca-mode').value,
      price: panel.querySelector('#ca-price').value,
      count: panel.querySelector('#ca-count').value,
      mainNation: panel.querySelector('#ca-main').value,
      puppets: panel.querySelector('#ca-puppets').value,
      sharedPassword: panel.querySelector('#ca-sharedpw').value,
      overrides: panel.querySelector('#ca-overrides').value,
      shakeOn: panel.querySelector('#ca-shake').checked,
      shakeSens: panel.querySelector('#ca-shakesens').value,
      shakeLockout: panel.querySelector('#ca-shakelock').value,
    });
    save();
    if (settings.mode !== 'transfer') {
      pending = null;
      writeStored(PENDING_KEY, null);
      locked = false;
      setOtherSubmits(false, null);
    }
    panel.style.display = 'none';
    render(defaultStatus());
    motionOverlaySync();
  }));
  panel.querySelector('#ca-transfer-reset').addEventListener('click', caSafe('transfer reset', () => {
    cancelApi = true;
    transfer = null;
    saveTransfer();
    if (pending && pending.transfer) {
      pending = null;
      writeStored(PENDING_KEY, null);
    }
    locked = false;
    setOtherSubmits(false, null);
    panel.style.display = 'none';
    render('Transfer cancelled/reset. ' + defaultStatus());
  }));
  panel.querySelector('#ca-transfer-skip').addEventListener('click', caSafe('transfer skip', () => {
    if (!transfer || locked || pending || apiRunning) {
      render('Cannot skip while a request is in flight.');
      return;
    }
    transfer = caSkipTransferCurrent(transfer);
    tLog('skipped current transfer step');
    saveTransfer();
    panel.style.display = 'none';
    render(defaultStatus());
  }));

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
      try { input.dispatchEvent(new Event(type, { bubbles: true })); }
      catch (e) {}
    });
  }

  function submitLogin(nation, source) {
    if (locked || pending || apiRunning || captchaPage()) return;
    const password = caPasswordFor(settings, nation);
    if (!password) {
      render('No password for ' + nation + ' — add shared/override in ⚙.');
      return;
    }
    locked = true;
    setOtherSubmits(true, null);
    render((source === 'shake' ? 'Shake: logging' : 'Logging') +
      ' in as ' + nation + '…');
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = caStampIdentified(location.href);
    form.style.display = 'none';
    form.innerHTML =
      '<input type="hidden" name="logging_in" value="1">' +
      '<input type="hidden" name="nation" value="">' +
      '<input type="hidden" name="password" value="">' +
      '<label><input type="checkbox" name="autologin" value="yes" checked></label>';
    form.querySelector('[name=nation]').value = nation;
    form.querySelector('[name=password]').value = password;
    document.body.appendChild(form);
    if (transfer) tLog('login tap for ' + nation);
    try { form.submit(); } catch (e) {
      locked = false; setOtherSubmits(false, null);
      caRecordError('login submit ' + nation, e);
      render('Login submit failed: ' + caErrorMessage(e) +
        ' — nothing sent, safe to tap again.');
    }
  }

  function handleMarketOutcome(outcome, mode, price, isTransfer, nation) {
    if (isTransfer && transfer) {
      transfer = caApplyTransferOutcome(transfer, mode, outcome);
      tLog(outcome === 'error'
        ? mode + ' rejected for ' + nation + ' — not counted'
        : mode + ' counted for ' + nation);
      saveTransfer();
      render((outcome === 'error'
        ? 'Page rejected transfer ' + mode + ' — retry or skip in ⚙. '
        : 'Transfer ' + mode + ' counted. ') + defaultStatus());
      return;
    }
    if (outcome === 'error') {
      render('Page rejected it (error shown) — count unchanged. ' +
        controlsStatus());
    } else {
      settings.count = Math.max(0, settings.count - 1);
      save();
      render((outcome === 'placed' ? 'Placed' : 'Submitted') +
        ' one ' + mode + ' @ ' + caFormatPrice(price) +
        ' — counted. ' + settings.count + ' left.');
    }
  }

  function submitMarket(mode, price, count, isTransfer, nation, source) {
    const gate = caCanSubmit({ locked: locked || apiRunning,
      pending: !!pending, panelOpen: panel.style.display !== 'none',
      price, count });
    if (!gate.ok) {
      if (gate.reason === 'in-flight' || gate.reason === 'pending-unresolved')
        render('Waiting — last request has not returned yet. ' +
          'Tap/shake ignored; nothing else will send until it does.');
      return;
    }
    if (captchaPage()) { render(); return; }
    const found = findControls(mode);
    if (!found.pick) { render(controlsStatus(found, mode)); return; }
    const { input, button, form } = found;
    locked = true;
    setOtherSubmits(true, button);
    render((source === 'shake' ? 'Shake: filling ' : 'Filling ') +
      found.pick.inputLabel + ' @ ' + caFormatPrice(price) +
      ', clicking ' + found.pick.buttonLabel + '…');
    if (form) {
      try {
        form.action = caStampIdentified(
          new URL(form.action || location.href, location.href).href);
      } catch (e) {}
    }
    pending = { mode, price, at: Date.now(),
      transfer: !!isTransfer, nation: nation || loggedNation() };
    writeStored(PENDING_KEY, pending);
    const beforeText = document.body ? document.body.innerText : '';
    setInputValue(input, caFormatPrice(price));
    try { button.click(); } catch (e) {
      pending = null; writeStored(PENDING_KEY, null);
      locked = false; setOtherSubmits(false, button);
      caRecordError('market submit click', e);
      render('Submit click failed: ' + caErrorMessage(e) +
        ' — count unchanged, safe to tap again. ' + controlsStatus(found, mode));
      return;
    }
    let waited = 0;
    const timer = setInterval(caSafe('market response watch', () => {
      waited += 500;
      const text = document.body ? document.body.innerText : '';
      const outcome = text !== beforeText
        ? caPendingOutcome(text, mode) : null;
      const settled = outcome === 'error' || outcome === 'placed';
      if (!settled) {
        if (waited % 5000 === 0)
          render('Waiting — last request has not returned yet (' +
            Math.round(waited / 1000) + 's). Tap/shake ignored until ' +
            'it returns or the page reloads. Reset in ⚙ only if stuck.');
        return; /* HARD LOCK: silence never unlocks */
      }
      clearInterval(timer);
      pending = null;
      writeStored(PENDING_KEY, null);
      locked = false;
      setOtherSubmits(false, button);
      handleMarketOutcome(outcome, mode, price, isTransfer,
        nation || loggedNation());
      render();
      motionOverlaySync();
    }), 500);
  }

  /* ---- transfer API phase (no taps, progress bar) ---- */
  let lastApiAt = 0;
  /* X-Pin per puppet, this page session only (see caGiftAuth):
     first gift prepare per puppet uses X-Password, everything
     after that uses the cached X-Pin. Not persisted anywhere. */
  const giftPinCache = caCreatePinCache();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function apiFetch(params, opts) {
    opts = opts || {};
    for (let attempt = 0; attempt < 2; attempt++) {
      const wait = Math.max(0, 700 - (Date.now() - lastApiAt));
      if (wait) await sleep(wait);
      /* Commands (gift) use the farm's mfApiPost shape:
         ?script=..&userclick=..&<URLSearchParams> + same body.
         Reads keep the semicolon nationname= form. */
      const qs = opts.command
        ? 'script=' + encodeURIComponent(caScriptId(settings.mainNation)) +
          '&userclick=' + Date.now() + '&' +
          new URLSearchParams(params).toString()
        : caApiQuery(Object.assign(
            { script: caScriptId(settings.mainNation) }, params));
      lastApiAt = Date.now();
      const res = await fetch(
        'https://www.nationstates.net/cgi-bin/api.cgi?' + qs, {
          method: opts.method || 'GET',
          /* Commands authenticate by X-Password/X-Pin for the
             puppet named in nation= — the API's auth for any
             nation, logged in or not (server-side tools gift
             with no session at all). Omit cookies so the
             browser's logged-in nation session cannot mismatch
             the puppet being gifted from; the farm's gift never
             faced this because it gifts the logged-in nation.
             Reads keep same-origin (public shards, proven). */
          credentials: opts.command ? 'omit' : 'same-origin',
          headers: Object.assign(
            opts.method === 'POST'
              ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {},
            opts.headers || {}),
          body: opts.method === 'POST'
            ? (opts.command
              ? new URLSearchParams(params).toString()
              : caApiQuery(params)) : undefined,
        });
      const text = await res.text();
      if (res.status === 429 && attempt === 0) {
        const retry = Number(res.headers.get('Retry-After')) || 5;
        tLog('API 429 — waiting ' + Math.min(30, retry) + 's');
        render('API rate limit — waiting… ' + transferSummary());
        await sleep(Math.min(30000, Math.max(1000, retry * 1000)));
        continue;
      }
      return { status: res.status, text, pin: res.headers.get('X-Pin') };
    }
    throw new Error('API rate limited');
  }
  async function apiDeckCount(nation) {
    const r = await apiFetch({ nationname: nation, q: 'cards+deck' });
    if (r.status !== 200) throw new Error('deck HTTP ' + r.status +
      (caParseApiError(r.text) ? ': ' + caParseApiError(r.text) : ''));
    const d = caDeckCountDetailed(r.text, CA_CARD, CA_SEASON);
    tLog('deck diag ' + nation + ': entries ' + d.entries +
      ', id matches ' + d.idMatches + ', season matches ' +
      d.seasonMatches + ', season missing ' + d.seasonMissing +
      ', other season ' + d.otherSeason + ', copies ' + d.copies +
      ' (tags ' + d.tags.join('/') + ')');
    return d;
  }
  async function apiGiftCopy(nation, main) {
    const password = caPasswordFor(settings, nation);
    /* First gift per puppet: X-Password prepare, capture X-Pin.
       Every request after that for the same puppet (prepare and
       execute) uses the cached X-Pin, password not resent. */
    let auth = caGiftAuth(giftPinCache, nation, password);
    tLog(caGiftPreflightLine(nation, main, password,
      caPasswordSource(settings, nation), loggedNation(),
      auth.method));
    if (auth.method === 'none')
      return { ok: false, message: 'no password for ' + nation };
    const giftPrepare = (headers) => apiFetch(
      caApiCommandParams('giftcard', nation, CA_CARD, CA_SEASON,
        { to: main }, 'prepare'),
      { method: 'POST', command: true, headers });
    let prep = await giftPrepare(auth.headers);
    let token = caParseApiSuccess(prep.text);
    /* Stale cached pin: refresh once with the password. Prepare
       has not landed anything, so this retry is safe; an execute
       is never auto-retried. */
    if (auth.method === 'pin' && password &&
        (prep.status !== 200 || !token) &&
        caIsAuthFailure(prep.status, prep.text)) {
      caPinCacheClear(giftPinCache, nation);
      tLog('gift auth: cached X-Pin rejected for ' + nation +
        ' — refreshing once with password');
      auth = caGiftAuth(giftPinCache, nation, password);
      prep = await giftPrepare(auth.headers);
      token = caParseApiSuccess(prep.text);
    }
    if (prep.pin) caPinCacheSet(giftPinCache, nation, prep.pin);
    const execPin = prep.pin || caPinCacheGet(giftPinCache, nation);
    if (prep.status !== 200 || !token || !execPin) {
      const prepErr = caApiFullError(prep.text);
      const prepHint = caGiftErrorHint(prepErr);
      return { ok: false, stage: 'prepare', mayHaveLanded: false,
        auth: auth.method,
        message: 'gift prepare (auth=' + auth.method + ') HTTP ' +
          prep.status + ': ' + prepErr +
          caApiBodyDiag(prep.text) +
          (prep.status === 200 && !token ? ' (no token in response)'
            : prep.status === 200 && !execPin
              ? ' (no X-Pin header)' : '') +
          (prepHint ? ' — ' + prepHint : '') };
    }
    const exec = await apiFetch(
      caApiCommandParams('giftcard', nation, CA_CARD, CA_SEASON,
        { to: main }, 'execute', token),
      { method: 'POST', command: true, headers: { 'X-Pin': execPin } });
    if (exec.pin) caPinCacheSet(giftPinCache, nation, exec.pin);
    if (exec.status !== 200 || caParseApiSuccess(exec.text) == null) {
      const execErr = caApiFullError(exec.text);
      const execHint = caGiftErrorHint(execErr);
      let pinNote = '';
      if (caIsAuthFailure(exec.status, exec.text) &&
          caPinCacheClear(giftPinCache, nation))
        pinNote = ' (cached X-Pin cleared; next gift for ' + nation +
          ' re-auths with password — execute not auto-retried)';
      return { ok: false, stage: 'execute', mayHaveLanded: true,
        auth: auth.method,
        message: 'gift execute (auth=pin) HTTP ' + exec.status +
          ': ' + execErr + caApiBodyDiag(exec.text) + pinNote +
          (execHint ? ' — ' + execHint : '') };
    }
    tLog('gift auth ' + nation + ': prepare=' + auth.method +
      ' execute=pin');
    return { ok: true, auth: auth.method };
  }

  async function runTransferApi() {
    if (apiRunning || locked || pending) return;
    if (!settings.puppets.length) {
      render('Transfer: add puppets in ⚙ first.'); return;
    }
    if (!settings.sharedPassword &&
        !Object.keys(settings.overrides).length) {
      render('Transfer: add shared password (or overrides) in ⚙ first.');
      return;
    }
    const main = settings.mainNation;
    if (!transfer || transfer.phase === 'done' ||
        transfer.phase === 'cancelled') {
      transfer = { phase: 'api', mainNation: main, queue: [],
        queueIndex: 0, transferred: 0, cardsAvailable: null,
        bidsPlaced: 0, asksPlaced: 0, asksRemaining: 0, asksTotal: 0,
        log: [], totals: { cardsOnMain: null, gifted: 0,
          bidCapacity: 0, bidNeeded: null, banksChecked: 0,
          banksTotal: null, bidsQueued: 0 },
        progress: { done: 0, total: 1, label: 'Starting' },
        startedAt: Date.now() };
    } else {
      transfer.phase = 'api';
      transfer.mainNation = main;
    }
    /* Bid capacity is created only after this run's gifts and the
       post-gift owners recount. Clear any stale queue/capacity now
       so pre-gift banks can never seed the new bid queue. */
    transfer.queue = [];
    transfer.queueIndex = 0;
    transfer.cardsAvailable = null;
    transfer.totals = Object.assign({}, transfer.totals || {}, {
      bidCapacity: 0, bidNeeded: null, banksChecked: 0,
      banksTotal: null, bidsQueued: 0 });
    cancelApi = false;
    apiRunning = true;
    saveTransfer();
    tLog('transfer scan started/resumed');
    tLog('transfer phase order: owners → gifts → owners recount ' +
      '→ bank scan/bid capacity → bid queue');
    render('Transfer scan: reading card owners…');
    try {
      /* Card owners endpoint is primary for puppet copies AND
         copies already on main, before and after gifting. Deck
         scans are fallback only when owners is missing/zero. */
      async function fetchOwners(label) {
       try {
        const res = await apiFetch(
          { cardid: CA_CARD, season: CA_SEASON, q: 'card+owners' });
        if (res.status !== 200) {
          tLog(label + ' owners HTTP ' + res.status +
            (caParseApiError(res.text)
              ? ': ' + caParseApiError(res.text) : ''));
          return null;
        }
        const diag = caParseOwnersDetailed(res.text);
        const apiErr = caParseApiError(res.text);
        tLog(label + ' owners diag: entries ' + diag.entries +
          ', NUM_OWNERS ' + (diag.numOwners == null
            ? '?' : diag.numOwners) +
          ', parsed ' + diag.distinct + ' nations / ' +
          diag.totalCopies + ' copies, ' + main + ' owners count ' +
          caOwnersCount(diag, main) + ' (tags ' + diag.tags.join('/') +
          ', ' + res.text.length + ' chars' +
          (apiErr ? ', API error: ' + apiErr : '') + ')');
        return diag;
       } catch (e) {
        tLog(label + ' owners read failed: ' + caErrorMessage(e) +
          ' — continuing with fallback; nothing submitted, safe to resume');
        caRecordError(label + ' owners read', e);
        return null;
       }
      }
      setProgress(0, 1, 'Reading owners');
      const ownersDiag = await fetchOwners('before');
      const ownersUsable = caOwnersUsable(ownersDiag);
      const owners = ownersUsable ? ownersDiag.owners : {};
      let puppetOwners;
      let mainBefore;
      if (ownersUsable) {
        puppetOwners = settings.puppets.filter(
          (n) => n !== main && owners[n] > 0);
        mainBefore = caOwnersCount(ownersDiag, main);
        tLog('owners scan: ' + puppetOwners.length +
          ' puppets own copies (' + puppetOwners.join(', ') + ')');
      } else {
        tLog('owners endpoint missing/zero — deck-scanning puppets ' +
          'and ' + main + ' as fallback');
        puppetOwners = settings.puppets.filter((n) => n !== main);
        try { mainBefore = (await apiDeckCount(main)).copies; }
        catch (e) {
          mainBefore = 0;
          tLog('main deck fallback failed: ' + caErrorMessage(e) + ' — continuing'); caRecordError('main deck read', e);
        }
      }
      transfer.mainBefore = mainBefore;
      setTotals({ cardsOnMain: mainBefore, gifted: transfer.transferred || 0,
        bidCapacity: 0, bidNeeded: null, banksChecked: 0,
        banksTotal: null, bidsQueued: 0 });
      tLog(main + ' already has ' + mainBefore + ' copies' +
        (ownersUsable ? ' (owners endpoint)' : ' (deck fallback)'));
      render('Transfer: ' + main + ' already has ' + mainBefore +
        ' copies. Gifting puppet copies…');

      /* Gift every copy, sequential. Owners counts are the copy
         counts; deck counts only in the fallback path. */
      let giftTotal = 0, giftDone = 0;
      const giftPlan = [];
      for (const nation of puppetOwners) {
        if (cancelApi) throw new Error('cancelled');
        let copies = owners[nation] || 0;
        if (!ownersUsable) {
          try { copies = (await apiDeckCount(nation)).copies; }
          catch (e) { tLog('deck fallback ' + nation +
            ' failed: ' + e.message); copies = 0; }
        }
        if (copies > 0) { giftPlan.push({ nation, copies }); giftTotal += copies; }
      }
      setProgress(0, Math.max(1, giftTotal), 'Gifting copies to ' + main);
      tLog('gift phase: ' + giftTotal + ' copies to gift; bid ' +
        'capacity is not created until gifts finish');
      for (const item of giftPlan) {
        for (let i = 0; i < item.copies; i++) {
          if (cancelApi) throw new Error('cancelled');
          let r;
          try { r = await apiGiftCopy(item.nation, main); }
          catch (e) {
            r = { ok: false, stage: 'network', mayHaveLanded: true,
              message: caErrorMessage(e) };
            caRecordError('gift ' + item.nation, e,
              { mayHaveLanded: true });
          }
          giftDone += 1;
          if (r.ok) {
            transfer.transferred = (transfer.transferred || 0) + 1;
            tLog('gifted copy ' + (i + 1) + '/' + item.copies +
              ' from ' + item.nation + ' to ' + main);
          } else {
            transfer.failures = (transfer.failures || []).concat(
              [item.nation + ': ' + r.message]).slice(-40);
            tLog('gift FAILED ' + item.nation + ': ' + r.message +
              (r.mayHaveLanded
                ? ' — may have landed; not auto-retried, Resume rescans owners first'
                : ' — safe to retry on Resume') +
              '; continuing with next puppet');
            saveTransfer();
            setProgress(giftDone, Math.max(1, giftTotal),
              'Gifting copies to ' + main);
            setTotals({ gifted: transfer.transferred || 0,
              cardsOnMain: mainBefore + (transfer.transferred || 0),
              bidCapacity: 0, bidNeeded: null, bidsQueued: 0 });
            break; /* do not hammer a failing puppet */
          }
          setProgress(giftDone, Math.max(1, giftTotal),
            'Gifting copies to ' + main);
          setTotals({ gifted: transfer.transferred || 0,
            cardsOnMain: mainBefore + (transfer.transferred || 0),
            bidCapacity: 0, bidNeeded: null, bidsQueued: 0 });
          render('Transfer: gifted ' + transfer.transferred +
            ' copies so far…');
        }
      }

      tLog('gift phase complete: ' + (transfer.transferred || 0) +
        ' copies gifted this transfer; recounting owners on ' + main);
      /* Recount on main from the owners endpoint again. Only after
         this recount may banks be read and bid capacity created. */
      setProgress(0, 1, 'Recounting owners');
      const afterDiag = await fetchOwners('after');
      let cardsAvailable;
      const expectedAfter = mainBefore + (transfer.transferred || 0);
      if (caOwnersUsable(afterDiag) &&
          (caOwnersCount(afterDiag, main) > 0 || expectedAfter === 0)) {
        cardsAvailable = caOwnersCount(afterDiag, main);
        tLog(main + ' now has ' + cardsAvailable +
          ' copies (owners endpoint, was ' + mainBefore + ')');
      } else {
        const expected = expectedAfter;
        try {
          const d = await apiDeckCount(main);
          cardsAvailable = Math.max(d.copies, expected);
          tLog('owners recount missing/zero — deck fallback ' +
            d.copies + ' vs expected ' + expected +
            ', using ' + cardsAvailable);
        } catch (e) {
          cardsAvailable = expected;
          tLog('owners recount missing/zero and deck fallback ' +
            'failed: ' + e.message + ' — using expected ' +
            cardsAvailable);
        }
      }
      transfer.mainAfter = cardsAvailable;
      transfer.cardsAvailable = cardsAvailable;
      setTotals({ cardsOnMain: cardsAvailable,
        gifted: transfer.transferred || 0, bidNeeded: cardsAvailable,
        bidCapacity: 0, banksChecked: 0, bidsQueued: 0 });
      tLog('cards available on ' + main + ': ' + cardsAvailable);
      saveTransfer();

      /* Random-order bank scan, strictly after gifts + recount so
         gift fees are already reflected in puppet banks. Queue is
         capped at cards available. Stop early once found bid
         capacity covers every card on main — no reason to keep
         checking the remaining puppets. */
      tLog('creating bid capacity after gifts: bank scan starts ' +
        'only now, after the owners recount');
      const shuffled = caShuffle(
        settings.puppets.filter((n) => n !== main));
      const entries = [];
      tLog('bank source: NationStates API q=cards+info per puppet ' +
        '(q=cards+info;nationname=<puppet>), reading the <BANK> value ' +
        'from the cards INFO shard — no page scraping, no password needed ' +
        'for the bank read');
      setTotals({ banksTotal: shuffled.length, banksChecked: 0,
        bidCapacity: 0, bidNeeded: cardsAvailable });
      setProgress(0, Math.max(1, shuffled.length), 'Checking puppet banks');
      let banksChecked = 0;
      for (let i = 0; i < shuffled.length; i++) {
        if (caBankScanDone(entries, cardsAvailable)) {
          tLog('bid capacity ' + caBidCapacity(entries) +
            ' covers ' + cardsAvailable + ' cards on ' + main +
            ' — stopping bank scan early, ' +
            (shuffled.length - i) + ' puppets unchecked');
          break;
        }
        banksChecked = i + 1;
        if (cancelApi) throw new Error('cancelled');
        const nation = shuffled[i];
        try {
          const r = await apiFetch({ nationname: nation, q: 'cards+info' });
          const bank = r.status === 200 ? caParseBank(r.text) : null;
          if (bank == null) tLog('bank unknown for ' + nation +
            ' (HTTP ' + r.status + ', tags ' +
            caXmlTagNames(r.text).join('/') + ', ' +
            r.text.length + ' chars' +
            (caParseApiError(r.text)
              ? ', API error: ' + caParseApiError(r.text) : '') +
            ') — skipped');
          else {
            entries.push({ nation, bank });
            tLog(nation + ' bank ' + bank.toFixed(2) + ' → ' +
              caBidsForBank(bank) + ' bids capacity');
          }
        } catch (e) {
          tLog('bank check ' + nation + ' failed: ' + caErrorMessage(e) +
            ' — skipped, continuing; nothing submitted');
          caRecordError('bank read ' + nation, e);
        }
        setProgress(i + 1, Math.max(1, shuffled.length),
          'Checking puppet banks');
        setTotals({ banksChecked: banksChecked,
          bidCapacity: caBidCapacity(entries),
          bidNeeded: cardsAvailable });
        render('Transfer: checking banks ' + (i + 1) + '/' +
          shuffled.length + '…');
      }
      transfer.queue = caBuildBidQueue(entries, cardsAvailable,
        () => 0.999999); /* entries already shuffled */
      transfer.queueIndex = 0;
      transfer.bidsPlaced = transfer.bidsPlaced || 0;
      const queued = transfer.queue.reduce((a, e) => a + e.total, 0);
      setTotals({ bidsQueued: queued, banksChecked,
        bidCapacity: caBidCapacity(entries) });
      tLog('bid queue: ' + queued + ' bids across ' +
        transfer.queue.length + ' puppets (cap ' + cardsAvailable +
        ', banks checked ' + banksChecked + '/' + shuffled.length + ')');
      transfer.phase = transfer.queue.length ? 'bids' : 'asks';
      transfer.asksRemaining = transfer.queue.length
        ? 0 : (transfer.bidsPlaced || 0);
      transfer.asksTotal = transfer.asksRemaining;
      if (!transfer.queue.length && !transfer.asksRemaining)
        transfer.phase = 'done';
      transfer.progress = { done: 1, total: 1, label: 'API phase done' };
      saveTransfer();
      render('Transfer API phase done. ' + defaultStatus());
    } catch (e) {
      if (!transfer) {
        render('Transfer cancelled/reset.');
      } else if (e.message === 'cancelled' || cancelApi) {
        transfer.phase = 'cancelled';
        tLog('transfer cancelled');
        render('Transfer cancelled.');
      } else {
        transfer.phase = 'api-error';
        tLog('transfer API error: ' + caErrorMessage(e) +
          ' — state preserved (gifted ' + (transfer.transferred || 0) + ')');
        caRecordError('transfer API phase', e);
        render('Transfer API error: ' + caErrorMessage(e) +
          ' State preserved — tap Resume to retry (rescan avoids ' +
          'double-gifting). Copy diagnostics in ⚙ if it repeats.');
      }
      saveTransfer();
    } finally {
      apiRunning = false;
      render();
      motionOverlaySync();
    }
  }

  function primaryAction(source) {
    if (panel.style.display !== 'none') return;
    if (captchaPage()) { render(); return; }
    if (settings.mode !== 'transfer') {
      submitMarket(settings.mode, settings.price, settings.count,
        false, loggedNation(), source);
      return;
    }
    const action = currentAction();
    if (!caPrimarySourceAllowed(source, settings.mode, action.kind)) {
      render('Shake will not ' +
        (action.kind === 'login' ? 'log in' : 'start/resume the scan') +
        ' — tap the big button. Shake works for bid/ask steps. ' +
        transferSummary());
      return;
    }
    if (action.kind === 'start' || action.kind === 'resume-api')
      runTransferApi().catch((e) => caRecordError('transfer scan start', e));
    else if (action.kind === 'login') submitLogin(action.nation, source);
    else if (action.kind === 'bid' || action.kind === 'ask')
      submitMarket(action.mode, CA_TRANSFER_PRICE, action.count,
        true, action.nation, source);
    else if (action.kind === 'advance') {
      transfer = caApplyTransferOutcome(transfer, 'bid', 'placed');
      saveTransfer();
      render(defaultStatus());
    } else render(defaultStatus());
  }
  bar.addEventListener('click', caSafe('primary tap', () => primaryAction('tap')));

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
      locked: locked || apiRunning, pending: !!pending,
      denied: motionDenied });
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
      render('Motion listening. ' + defaultStatus()); return;
    }
    if (motionPromptInFlight) return;
    motionPromptInFlight = true;
    try {
      const res = await DeviceMotionEvent.requestPermission();
      if (res === 'granted') {
        motionArmed = true; motionDenied = false;
        motionGraceUntil = Date.now() + 500;
        render('Motion listening. ' + defaultStatus());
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
  window.addEventListener('devicemotion', caSafe('devicemotion', (e) => {
    if (!motionArmed) { motionArmed = true; motionDenied = false; motionOverlaySync(); }
    if (!settings.shakeOn || panel.style.display !== 'none') return;
    if (Date.now() < motionGraceUntil) return;
    const a = e.accelerationIncludingGravity || e.acceleration;
    if (!a) return;
    const r = caShakeStep(shakeSt, a, Date.now(),
      { sensitivity: settings.shakeSens, lockoutMs: settings.shakeLockout });
    shakeSt = r.state;
    if (r.fire) primaryAction('shake'); /* hard lock inside */
  }));
  if (settings.shakeOn && !motionNeedsPermission() &&
      typeof DeviceMotionEvent !== 'undefined') motionArmed = true;
  setInterval(motionOverlaySync, 700);

  document.body.appendChild(overlay);
  document.body.appendChild(status);
  document.body.appendChild(progressWrap);
  document.body.appendChild(bar);
  document.body.appendChild(gear);
  document.body.appendChild(panel);
  document.body.style.paddingBottom = '230px';
  render(returnMsg ? returnMsg + ' ' + defaultStatus() : defaultStatus());
  motionOverlaySync();
  }
  try { caInit(); } catch (e) {
    caRecordError('init', e, { forceStatus: true });
    try {
      const b = document.createElement('button');
      b.textContent = 'Card Ask/Bid error — tap to reload';
      b.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99999;' +
        'height:120px;background:#4a2430;color:#f5ecd7;border:0;' +
        'border-top:3px solid #c9a227;font:700 22px Georgia,serif';
      b.addEventListener('click', () => location.reload());
      const st = document.createElement('div');
      st.textContent = 'Error (init): ' + caErrorMessage(e) +
        ' State/settings are preserved in storage. Reload, or reset ' +
        'the script data if it repeats.';
      st.style.cssText = 'position:fixed;left:0;right:0;bottom:120px;' +
        'z-index:99999;background:rgba(10,18,32,.96);color:#f5ecd7;' +
        'padding:10px 12px;font:14px sans-serif;text-align:center';
      document.body.appendChild(st);
      document.body.appendChild(b);
    } catch (err) {}
  }
}
