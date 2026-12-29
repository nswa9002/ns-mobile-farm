// ==UserScript==
// @name         NS Mobile Farm
// @namespace    mobilefarm.9003
// @version      1.0.0
// @description  Touch companion for the Mobile Farm tap-through sheet: giant login/answer/back buttons. Only acts on URLs carrying mobilefarm=1. Never auto-clicks — every restricted action is your tap.
// @match        https://www.nationstates.net/*
// @grant        GM_getValue
// @grant        GM_setValue
// @run-at       document-end
// ==/UserScript==

'use strict';

/* Only ever act on sheet-generated links. Normal browsing is untouched. */
const params = new URLSearchParams(location.search);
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
  /* Pack-open URLs: like SCS, don't force a switch unless clearly logged
     out — NS handles the nation= deck link, and the pack opens on the tap
     that navigated here from the sheet. */
  if (isDeck && params.has('open_loot_box') && !loggedOut) needLogin = false;

  if (needLogin && targetNation) { showLogin(targetNation); return; }

  if (isDilemma && hasDilemmaPaper) { compactDilemma(); return; }

  if (isEnact || lootBtn) {
    /* Issue answered. If a pack dropped, offer to open it first. */
    if (lootBtn) {
      carryParams(lootBtn);
      showBar([
        { label: '🎁 Open pack', cls: 'mf-go', fn: () => lootBtn.click() },
        backButton(returnUrl, itemId),
      ]);
    } else {
      showBar([backButton(returnUrl, itemId)]);
    }
    return;
  }

  if (isDeck) {
    /* Pack/deck page: the pack opened on arrival (your Next tap). Cards may
       need tapping to flip — that's yours to do on the page itself. */
    showBar([backButton(returnUrl, itemId)]);
    return;
  }

  /* Any other sheet-linked page (e.g. dilemmas list): just offer the way back. */
  showBar([backButton(returnUrl, itemId)]);

  /* ================= helpers ================= */
  function safeLs(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }

  function backButton(ret, item) {
    return {
      label: '⬅ Back to queue', cls: 'mf-back',
      fn: () => {
        if (ret) location.href = ret + (ret.includes('?') ? '&' : '?') + 'done=' + encodeURIComponent(item || '');
        else history.back();
      },
    };
  }

  function showBar(buttons) {
    const bar = document.createElement('div');
    bar.id = 'mf-bar';
    buttons.forEach(b => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mf-btn ' + (b.cls || '');
      btn.textContent = b.label;
      btn.addEventListener('click', b.fn);
      bar.appendChild(btn);
    });
    const gear = document.createElement('button');
    gear.type = 'button'; gear.className = 'mf-gear'; gear.textContent = '⚙';
    gear.title = 'Mobile Farm password settings';
    gear.addEventListener('click', showSettings);
    bar.appendChild(gear);
    document.body.appendChild(bar);
    document.body.style.paddingBottom = '190px';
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
    /* Highlight the middle option, like the desktop CompactorRand setup —
       but any option is tappable, nothing is pre-clicked. */
    if (btns.length) btns[Math.floor(btns.length / 2)].classList.add('mf-chosen');
    const dismiss = document.querySelector('p.dilemmadismissbox > button');
    if (dismiss) dismiss.classList.add('mf-dismiss');
    /* No back bar here: answering is the action; the result page gets the bar.
       Small escape hatch in case this issue is a dud: */
    const esc = document.createElement('button');
    esc.type = 'button'; esc.className = 'mf-escape'; esc.textContent = 'Skip — back to queue';
    esc.addEventListener('click', backButton(returnUrl, itemId).fn);
    document.body.appendChild(esc);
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
      note.textContent = 'No password saved yet. Tap ⚙ Settings, enter your shared puppet password (stored only on this phone), then come back.';
      wrap.appendChild(note);
      const gear = document.createElement('button');
      gear.type = 'button'; gear.className = 'mf-btn mf-go'; gear.textContent = '⚙ Settings';
      gear.addEventListener('click', showSettings);
      wrap.appendChild(gear);
      document.body.appendChild(wrap);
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

    const submit = document.createElement('button');
    submit.type = 'submit';
    submit.className = 'mf-btn mf-go mf-huge';
    submit.textContent = '👆 Tap to log in as ' + nation.replace(/_/g, ' ');
    form.appendChild(submit);
    wrap.appendChild(form);

    const gear = document.createElement('button');
    gear.type = 'button'; gear.className = 'mf-gear2'; gear.textContent = '⚙ password settings';
    gear.addEventListener('click', showSettings);
    wrap.appendChild(gear);
    document.body.appendChild(wrap);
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
      '<p>Stored only on this phone (userscript storage / this site\'s localStorage). ' +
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
      #mf-bar{position:fixed;left:0;right:0;bottom:0;z-index:99999;display:flex;gap:10px;
        padding:12px calc(12px + env(safe-area-inset-right)) calc(12px + env(safe-area-inset-bottom));
        background:rgba(16,19,26,.96)}
      .mf-btn{flex:1;min-height:84px;font-size:24px;font-weight:700;border:0;border-radius:16px;
        background:#2a3350;color:#f2f4fa;padding:14px}
      .mf-btn:active{filter:brightness(1.3)}
      .mf-go{background:#37c978;color:#06240f}
      .mf-back{background:#2b8fe0;color:#04182b}
      .mf-huge{min-height:150px;font-size:30px;width:100%}
      .mf-gear{flex:0 0 56px;font-size:24px;border:0;border-radius:16px;background:#2a3350;color:#f2f4fa}
      .mf-gear2{display:block;margin:14px auto;background:none;border:0;color:#9aa4bd;font-size:16px;padding:14px}
      #mf-login{position:fixed;inset:0;z-index:99998;background:rgba(16,19,26,.97);color:#f2f4fa;
        display:flex;flex-direction:column;justify-content:center;padding:24px;
        font-family:-apple-system,system-ui,sans-serif}
      .mf-login-title{font-size:28px;font-weight:700;margin-bottom:20px;text-align:center}
      .mf-auto{display:block;text-align:center;margin:12px;color:#9aa4bd}
      .mf-escape{position:fixed;top:calc(10px + env(safe-area-inset-top));right:10px;z-index:99999;
        background:#2a3350;color:#f2f4fa;border:0;border-radius:12px;padding:14px 16px;font-size:16px}
      /* compact dilemma: giant touch options, fluff hidden (CompactorRand, touch-sized) */
      body.mf-compact > *:not(#dilemma):not(#main):not(.mf-escape){display:none!important}
      body.mf-compact .dilemmapaper,body.mf-compact .smalltext{display:none!important}
      body.mf-compact ol{list-style:none;padding:0;margin:0}
      body.mf-compact button.mf-option{display:block;width:100%;min-height:96px;font-size:20px;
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
      .mf-modal .mf-btn{width:100%;min-height:64px;margin-top:12px;font-size:20px}
    `;
    document.head.appendChild(style);
  }
}
