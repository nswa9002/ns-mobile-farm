// ==UserScript==
// @name         NS Mobile Farm
// @namespace    mobilefarm.9003
// @version      2.3.0
// @description  Touch companion for the Mobile Farm tap-through sheet: huge fixed right-side proceed button (tap or swipe up), pack button bottom-left. Only acts on URLs carrying mobilefarm=1. Never auto-clicks — every restricted action is your gesture.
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

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { mfPickOpenPack, mfDeckIndicatesPacks, mfWithMarkers };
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

  injectStyles();
  disableOtherSubmitsLater();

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
    /* Packs open from the deck page: the first pack triggers via the
       page's own open-pack button / its open_loot_box URL. The giant
       fixed LEFT button mirrors that control — his tap/swipe navigates
       to its href (link), submits its form, or clicks it. No control
       found but packs indicated: left button goes to the deck URL with
       open_loot_box=1 (his tap only). No packs: left empty. Right is
       always back to queue. After opening, if another pack is openable
       the left button reappears — each open is his separate tap. */
    if (openPack) {
      showPack('🎁 Open pack', () => triggerOpenPack(openPack));
    } else if (mfDeckIndicatesPacks(document.body && document.body.textContent)) {
      showPack('🎁 Open pack', () => {
        location.href = mfWithMarkers(location.href, Object.assign(
          { open_loot_box: '1' }, markerParams()));
      });
    }
    showPrimary('⬅ Back to queue', 'mf-back', backButton(returnUrl, itemId).fn);
    showGear();
    return;
  }

  if (isEnact || lootBtn) {
    /* Issue answered. Proceed (back to queue) is the fixed right button.
       Pack opening now starts from the deck page, so a dropped pack gets
       the fixed LEFT button as a trip to that nation's deck (plain deck
       URL + our markers) — not an in-place open. Left empty = no pack. */
    if (lootBtn && targetNation) {
      showPack('🎁 Pack — go to deck', () => { location.href = deckUrl(targetNation); });
    }
    showPrimary('⬅ Back to queue', 'mf-back', backButton(returnUrl, itemId).fn);
    showGear();
    return;
  }

  /* Any other sheet-linked page (e.g. dilemmas list): keep issue links
     carrying our params, proceed button bottom-right as always. */
  document.querySelectorAll('a[href*="page=show_dilemma"]').forEach(carryParams);
  showPrimary('⬅ Back to queue', 'mf-back', backButton(returnUrl, itemId).fn);
  showGear();

  /* ================= helpers ================= */
  function safeLs(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }

  /* Plain deck URL for a nation, carrying our markers so the userscript
     stays active there and Back-to-queue still knows the queue item. */
  function deckUrl(nation) {
    return 'https://www.nationstates.net/page=deck/nation=' + encodeURIComponent(nation)
      + '/template-overall=none/?mobilefarm=1&mfitem=' + encodeURIComponent(itemId || '')
      + '&mfreturn=' + encodeURIComponent(returnUrl || '')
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
        isOurs: el.id === 'mf-pack' || el.id === 'mf-primary',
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
     Pack: fixed mirror, left, same size (12px gap between them).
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
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'mf-primary';
    btn.className = cls || '';
    btn.textContent = label;
    attachSwipe(btn, fn);
    document.body.appendChild(btn);
    document.body.style.paddingBottom = '240px';
    return btn;
  }
  function showPack(label, fn) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'mf-pack';
    btn.textContent = label;
    attachSwipe(btn, fn);
    document.body.appendChild(btn);
    document.body.style.paddingBottom = '240px';
    return btn;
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
      + '&mfreturn=' + encodeURIComponent(returnUrl || '');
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
    esc.type = 'button'; esc.className = 'mf-escape'; esc.textContent = 'Skip — back to queue';
    esc.addEventListener('click', backButton(returnUrl, itemId).fn);
    document.body.appendChild(esc);
    showGear();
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
      '<button type="button" id="mf-set-save" class="mf-btn mf-go">Save</button>' +
      '<button type="button" id="mf-set-close" class="mf-btn">Close</button>' +
      '</div>';
    document.body.appendChild(overlay);
    overlay.querySelector('#mf-set-main').value = creds.main || '';
    overlay.querySelector('#mf-set-shared').value = creds.shared || '';
    overlay.querySelector('#mf-set-over').value = overrideText;
    overlay.querySelector('#mf-set-close').addEventListener('click', () => overlay.remove());
    overlay.querySelector('#mf-set-save').addEventListener('click', () => {
      const overrides = {};
      overlay.querySelector('#mf-set-over').value.split(/\r?\n/).forEach(line => {
        const i = line.indexOf(',');
        if (i > 0) overrides[line.slice(0, i).trim().toLowerCase().replace(/\s+/g, '_')] = line.slice(i + 1).trim();
      });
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
    `;
    document.head.appendChild(style);
  }
}
