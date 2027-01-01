// ==UserScript==
// @name         Puppet Maker Helper
// @namespace    ns-mobile-farm
// @version      1.1.0
// @description  Tap-only NationStates puppet founding helper: settings for prefix, current number, password, email, currency, national animal and motto; big button taps Next on page=create_nation, fills the founding form on page=create_nation1, runs on the nation=<name>?founded=new success page; fills prefix+number name and clicks Create Nation, counts up only on a ?founded=new success. Never auto-submits on load; no motion input.
// @match        https://www.nationstates.net/page=create_nation*
// @match        https://www.nationstates.net/page=create_nation1*
// @match        https://www.nationstates.net/*/page=create_nation*
// @match        https://www.nationstates.net/*/page=create_nation1*
// @match        https://www.nationstates.net/nation=*founded=new*
// @grant        GM_getValue
// @grant        GM_setValue
// @run-at       document-end
// ==/UserScript==

'use strict';

/* ---- pure helpers (unit-tested in test-queue.js) ---- */
const PM_VERSION = '1.1.0';

function pmNextName(prefix, number) {
  return String(prefix || '').trim() + String(Math.max(0,
    parseInt(number, 10) || 0));
}
function pmParseUrl(href) {
  const s = String(href || '');
  const nation = s.match(/nation=([a-z0-9_]+)/i);
  /* Page 1 is page=create_nation (Next), page 2 — the founding
     form — is page=create_nation1. The digit is a word character,
     so a \b after create_nation never matched page 2; test the
     two pages explicitly and reject create_nation2 etc. */
  const isCreateStart = /page=create_nation(?![0-9A-Za-z_])/.test(s);
  const isCreateForm = /page=create_nation1(?![0-9A-Za-z_])/.test(s);
  const isFounded = /[?&]founded=new(?![0-9A-Za-z_])/.test(s) && !!nation;
  return {
    isCreateStart, isCreateForm,
    isCreate: isCreateStart || isCreateForm,
    isFounded,
    page: isFounded ? 'founded' : isCreateForm ? 'create-form'
      : isCreateStart ? 'create-start' : null,
    nation: nation ? nation[1].toLowerCase() : null,
  };
}
/* Count up exactly once, only on founded=new for the attempted name. */
function pmApplyOutcome(settings, pending, href, lastCounted) {
  const u = pmParseUrl(href);
  const cur = parseInt(settings && settings.number, 10) || 0;
  if (!u.isFounded) return { counted: false, number: cur,
    reason: pending ? 'not-founded' : 'no-pending' };
  if (lastCounted && lastCounted.nation === u.nation &&
      lastCounted.number === cur - 1)
    return { counted: false, number: cur, reason: 'already-counted' };
  if (pending && pending.name &&
      pending.name.toLowerCase().replace(/\s+/g, '_') !== u.nation &&
      pending.number !== cur)
    return { counted: false, number: cur, reason: 'name-mismatch' };
  if (pending && pending.number !== cur)
    return { counted: false, number: cur, reason: 'already-counted' };
  return { counted: true, number: cur + 1, reason: 'founded',
    lastCounted: { nation: u.nation, number: cur } };
}
function pmValidate(s) {
  const missing = [];
  if (!String(s.prefix || '').trim()) missing.push('prefix');
  if (!String(s.password || '')) missing.push('password');
  if (!String(s.email || '').trim()) missing.push('email');
  if (!String(s.currency || '').trim()) missing.push('currency');
  if (!String(s.animal || '').trim()) missing.push('national animal');
  if (!String(s.motto || '').trim()) missing.push('motto');
  return missing;
}
const PM_FIELDS = [
  ['name', /nation name|^name\b/i],
  ['currency', /currency/i],
  ['animal', /national animal|animal/i],
  ['motto', /motto/i],
  ['email', /e-?mail/i],
  ['confirm', /confirm|re-?enter|repeat/i],
  ['password', /password/i],
];
function pmFieldKind(descriptor) {
  const d = String(descriptor || '');
  for (const [kind, re] of PM_FIELDS) if (re.test(d)) return kind;
  return null;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { PM_VERSION, pmNextName, pmParseUrl,
    pmApplyOutcome, pmValidate, pmFieldKind };
}

/* ---- page UI (browser only, tap only — no motion) ---- */
if (typeof document !== 'undefined' && typeof location !== 'undefined') {
  const here = pmParseUrl(location.href);
  const boot = () => {
    try { init(); } catch (e) { showError(e); }
  };
  function showError(e) {
    const d = document.createElement('div');
    d.textContent = 'Puppet Maker error: ' + (e && e.message || e);
    d.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99999;' +
      'background:#7a1020;color:#fff;padding:16px;font:16px sans-serif';
    document.body.appendChild(d);
  }
  const KEY = 'pm_settings_v1', PEND = 'pm_pending_v1',
    COUNTED = 'pm_last_counted_v1';
  function load(key, fallback) {
    try {
      if (typeof GM_getValue === 'function') {
        const v = GM_getValue(key, null);
        if (v && typeof v !== 'object') return JSON.parse(v);
        if (v) return v;
      }
    } catch (e) {}
    try { return JSON.parse(localStorage.getItem(key)) || fallback; }
    catch (e) { return fallback; }
  }
  function save(key, val) {
    try { if (typeof GM_setValue === 'function')
      GM_setValue(key, JSON.stringify(val)); } catch (e) {}
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
  }
  let settings = Object.assign({ prefix: '', number: 1, password: '',
    email: '', currency: '', animal: '', motto: '' }, load(KEY, {}));
  let pending = load(PEND, null);
  let locked = false;

  function init() {
    if (!here.isCreate && !here.isFounded) return;
    const css = document.createElement('style');
    css.textContent =
      '#pm-bar{position:fixed;left:0;right:0;bottom:0;z-index:99998;' +
      'background:#101b30;color:#f2e9d0;font-family:sans-serif;' +
      'padding:8px 10px calc(8px + env(safe-area-inset-bottom))}' +
      '#pm-status{font-size:14px;margin:2px 2px 8px;white-space:pre-wrap}' +
      '#pm-big{display:block;width:100%;height:96px;font-size:26px;' +
      'font-weight:700;background:#c9a227;color:#101b30;border:0;' +
      'border-radius:14px}#pm-big:disabled{opacity:.45}' +
      '#pm-gear{position:fixed;top:10px;right:10px;z-index:99999;' +
      'width:52px;height:52px;border-radius:50%;font-size:26px;' +
      'background:#101b30;color:#c9a227;border:2px solid #c9a227}' +
      '#pm-settings{position:fixed;inset:0;z-index:100000;overflow:auto;' +
      'background:#101b30;color:#f2e9d0;font-family:sans-serif;padding:18px}' +
      '#pm-settings label{display:block;margin:12px 0 4px;font-weight:700}' +
      '#pm-settings input{width:100%;box-sizing:border-box;padding:12px;' +
      'font-size:17px;border-radius:8px;border:1px solid #c9a227}' +
      '#pm-settings button{width:100%;padding:16px;margin-top:18px;' +
      'font-size:19px;font-weight:700;background:#c9a227;border:0;' +
      'border-radius:12px}';
    document.head.appendChild(css);
    document.body.style.paddingBottom = '190px';

    const gear = document.createElement('button');
    gear.id = 'pm-gear'; gear.textContent = '⚙';
    gear.onclick = showSettings;
    document.body.appendChild(gear);

    const bar = document.createElement('div'); bar.id = 'pm-bar';
    const status = document.createElement('div'); status.id = 'pm-status';
    const big = document.createElement('button'); big.id = 'pm-big';
    bar.appendChild(status); bar.appendChild(big);
    document.body.appendChild(bar);

    const setStatus = (t) => { status.textContent = t; };
    const captcha = () => /paperwork inspection|captcha/i
      .test(document.body.innerText || '') &&
      document.querySelector('iframe[src*="captcha"],.h-captcha,' +
        '.g-recaptcha,[data-sitekey]');

    function descriptor(el) {
      let label = '';
      if (el.id) {
        const l = document.querySelector('label[for="' + el.id + '"]');
        if (l) label = l.textContent;
      }
      const wrap = el.closest && el.closest('label,tr,div,p');
      return [el.name, el.id, el.placeholder, el.getAttribute('aria-label'),
        label, wrap && wrap.textContent.slice(0, 120)].join(' ');
    }
    function findFields() {
      const found = {}, diag = [];
      const inputs = Array.from(document.querySelectorAll(
        'input:not([type=hidden]):not([type=submit]):not([type=button]),' +
        'textarea'));
      for (const el of inputs) {
        const d = descriptor(el);
        let kind = pmFieldKind(d);
        if (el.type === 'email') kind = 'email';
        if (el.type === 'password' && kind !== 'confirm')
          kind = found.password ? 'confirm' : 'password';
        diag.push((el.tagName.toLowerCase()) + ' name=' + (el.name || '?') +
          ' type=' + (el.type || '?') + ' ph="' + (el.placeholder || '') +
          '" -> ' + (kind || '?'));
        if (kind && !found[kind]) found[kind] = el;
      }
      return { found, diag };
    }
    function findButton(re) {
      return Array.from(document.querySelectorAll(
        'button,input[type=submit],input[type=button],a')).find(el =>
        re.test((el.textContent || el.value || '').trim()));
    }
    function fill(el, value) {
      const proto = el.tagName === 'TEXTAREA'
        ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value');
      if (setter && setter.set) setter.set.call(el, value);
      else el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function render() {
      const name = pmNextName(settings.prefix, settings.number);
      if (here.isFounded) {
        const out = pmApplyOutcome(settings, pending, location.href,
          load(COUNTED, null));
        if (out.counted) {
          settings.number = out.number; save(KEY, settings);
          save(COUNTED, out.lastCounted); save(PEND, null); pending = null;
        }
        setStatus('Founded ' + here.nation + ' ✓' +
          (out.counted ? ' Counted up.' : ' (' + out.reason + ')') +
          '\nNext: ' + pmNextName(settings.prefix, settings.number));
        big.textContent = 'Next puppet: ' +
          pmNextName(settings.prefix, settings.number);
        big.onclick = () => {
          location.href = 'https://www.nationstates.net/page=create_nation';
        };
        return;
      }
      const { found, diag } = findFields();
      /* Route by page first: create_nation = Next page,
         create_nation1 = founding form (even if field detection
         misses, report the fields seen instead of offering Next). */
      const isForm = here.isCreateForm ||
        (!here.isCreateStart &&
          !!(found.name || found.password || found.email));
      const missingSettings = pmValidate(settings);
      if (captcha()) {
        setStatus('Captcha — solve it yourself, then tap.');
        big.textContent = 'Captcha locked'; big.disabled = true; return;
      }
      big.disabled = false;
      if (!isForm) {
        setStatus('Next puppet: ' + name + '\nTap to press Next.' +
          (missingSettings.length
            ? '\n⚙ missing: ' + missingSettings.join(', ') : ''));
        big.textContent = 'Next → ' + name;
        big.onclick = () => {
          if (locked) return; locked = true;
          const next = findButton(/^next\b/i) || findButton(/next/i);
          if (!next) { locked = false;
            setStatus('Next button not found.\n' + diag.join('\n')); return; }
          setStatus('Pressing Next…'); next.click();
        };
        return;
      }
      setStatus((pending ? 'Last attempt did not reach founded=new — ' +
        'number NOT counted up.\n' : '') +
        'Fill + create: ' + name + ' · ' + settings.currency + ' · ' +
        settings.animal + '\nFields: ' +
        Object.keys(found).join(', ') +
        (missingSettings.length
          ? '\n⚙ missing: ' + missingSettings.join(', ') : ''));
      big.textContent = 'Create ' + name;
      big.onclick = () => {
        if (locked) return;
        if (missingSettings.length) { showSettings(); return; }
        const values = { name, currency: settings.currency,
          animal: settings.animal, motto: settings.motto,
          email: settings.email, password: settings.password,
          confirm: settings.password };
        const missingFields = [];
        for (const k of Object.keys(values)) {
          if (found[k]) fill(found[k], values[k]);
          else missingFields.push(k);
        }
        const agree = Array.from(document.querySelectorAll(
          'input[type=checkbox]')).find(el =>
          /agree|terms/i.test(descriptor(el)));
        if (agree && !agree.checked) agree.click();
        if (!agree) missingFields.push('agree checkbox');
        const create = findButton(/create nation/i) ||
          findButton(/^create\b/i);
        if (!create) missingFields.push('Create Nation button');
        if (missingFields.length) {
          setStatus('Filled what I could. Not submitting — missing: ' +
            missingFields.join(', ') + '\n' + diag.join('\n'));
          return;
        }
        locked = true; big.disabled = true;
        pending = { name, number: settings.number, at: Date.now() };
        save(PEND, pending);
        setStatus('Filled ' + name + ' — creating…');
        create.click();
      };
    }

    function showSettings() {
      const old = document.getElementById('pm-settings');
      if (old) old.remove();
      const panel = document.createElement('div'); panel.id = 'pm-settings';
      panel.innerHTML = '<h2>Puppet Maker ⚙</h2>' +
        '<p>Stored only on this phone. Tap only — no motion.</p>';
      const fields = [['prefix', 'Prefix'], ['number', 'Current number'],
        ['password', 'Password'], ['email', 'Email'],
        ['currency', 'Currency'], ['animal', 'National animal'],
        ['motto', 'Motto']];
      const els = {};
      for (const [k, label] of fields) {
        const l = document.createElement('label'); l.textContent = label;
        const input = document.createElement('input');
        input.value = settings[k];
        input.autocapitalize = 'none'; input.autocomplete = 'off';
        input.spellcheck = false;
        if (k === 'password') input.type = 'password';
        if (k === 'number') input.inputMode = 'numeric';
        els[k] = input; panel.appendChild(l); panel.appendChild(input);
      }
      const saveBtn = document.createElement('button');
      saveBtn.textContent = 'Save';
      saveBtn.onclick = () => {
        for (const [k] of fields) settings[k] = els[k].value;
        settings.number = parseInt(settings.number, 10) || 0;
        save(KEY, settings); panel.remove(); render();
      };
      const diagBtn = document.createElement('button');
      diagBtn.textContent = 'Copy diagnostics';
      diagBtn.onclick = () => {
        const text = 'Puppet Maker v' + PM_VERSION + ' ' + location.href +
          '\n' + findFields().diag.join('\n');
        if (navigator.clipboard) navigator.clipboard.writeText(text);
        diagBtn.textContent = 'Copied (or see status)';
        setStatus(text);
      };
      panel.appendChild(saveBtn); panel.appendChild(diagBtn);
      document.body.appendChild(panel);
    }
    render();
  }
  if (document.body) boot();
  else document.addEventListener('DOMContentLoaded', boot);
}
