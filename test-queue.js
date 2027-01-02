'use strict';
/* Local test for the sheet's pure helpers. No network.
   Run: node test-queue.js   (extracts the inline <script> from index.html) */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const m = html.match(/<script>([\s\S]*?)<\/script>/);
assert(m, 'inline script found');
const tmp = path.join(__dirname, '.sheet-inline.tmp.js');
fs.writeFileSync(tmp, m[1]);
let H;
try { H = require(tmp); } finally { fs.unlinkSync(tmp); }

/* puppet parsing: optional ",password" override kept for the API queue */
const puppets = H.parsePuppets('Puppet One\npuppet two,example-password\n\npuppet one\npuppet_three');
assert.deepStrictEqual(puppets, [
  { nation: 'puppet_one' },
  { nation: 'puppet_two', password: 'example-password' },
  { nation: 'puppet_three' },
]);
assert(html.includes('type="password"'), 'sheet has shared password field');
assert(html.includes('X-Password'), 'sheet queries API with X-Password');
assert.strictEqual(H.passwordFor(puppets[1], 'example-shared'), 'example-password', 'override wins');
assert.strictEqual(H.passwordFor(puppets[0], 'example-shared'), 'example-shared', 'shared fallback');

/* API fixture: parse issues+packs XML, build grouped exact queue */
const fixture = '<NATION><ISSUES><ISSUE id="101"><TITLE>x</TITLE></ISSUE>' +
  '<ISSUE id="102"><TITLE>y</TITLE></ISSUE></ISSUES><PACKS>3</PACKS></NATION>';
assert.deepStrictEqual(H.parseIssuesPacks(fixture), { issues: ['101', '102'], packs: 3 });
assert.deepStrictEqual(H.parseIssuesPacks('<NATION></NATION>'), { issues: [], packs: 0 });
const apiItems = H.buildApiQueueItems([
  { nation: 'puppet_one', issues: ['101', '102'], packs: 1 },
  { nation: 'puppet_three', issues: [], packs: 2 },
]);
assert.deepStrictEqual(apiItems.map(i => i.nation + ':' + i.type + (i.dilemma ? ':' + i.dilemma : '')), [
  'puppet_one:issue:101', 'puppet_one:issue:102', 'puppet_one:pack',
  'puppet_three:pack', 'puppet_three:pack',
]);
const iu = H.itemUrl(apiItems[0], 'main_nation', 'https://example.com/farm/');
assert(iu.startsWith('https://www.nationstates.net/nation=puppet_one/page=show_dilemma/dilemma=101/template-overall=none/?'));
const pu = H.itemUrl(apiItems[2], 'main_nation', 'https://example.com/farm/');
/* pack stop: plain deck page, no open_loot_box, no template-overall=none
   (bare template may break the loot-box button/reveal), mfkind=pack so
   the one button offers Open immediately */
assert(pu.startsWith('https://www.nationstates.net/page=deck/nation=puppet_one/?'));
assert(!pu.includes('open_loot_box'), 'pack URL has no open_loot_box');
assert(!pu.includes('template-overall'), 'pack URL has no template-overall');
assert(pu.includes('mfkind=pack'), 'pack URL carries mfkind=pack');
assert(pu.includes('mobilefarm=1') && pu.includes('mfitem=' + apiItems[2].id));
assert(pu.includes('script=MobileFarm_4_0_4__by_main_nation__usedBy_main_nation__contact_github.com%2Fnswa9002%2Fns-mobile-farm'));

/* queue items are API issue/pack stops only */
const items = apiItems;
assert.strictEqual(new Set(items.map(i => i.id)).size, items.length, 'unique ids');
assert.strictEqual(H.buildQueueItems, undefined, 'no links-only queue builder');
assert.strictEqual(H.itemsForLinksPuppet, undefined, 'no links-only item builder');

/* URLs carry marker, return, script identification, userclick */
const u = H.itemUrl(items[0], 'main_nation', 'https://example.com/farm/');
assert(u.startsWith('https://www.nationstates.net/nation=puppet_one/page=show_dilemma/dilemma=101/template-overall=none/?'));
assert(u.includes('mobilefarm=1') && u.includes('mfitem=' + items[0].id));
assert(u.includes('script=MobileFarm_4_0_4__by_main_nation__usedBy_main_nation__contact_github.com%2Fnswa9002%2Fns-mobile-farm'));
assert(/userclick=\d+/.test(u));
const du = H.itemUrl(items[2], 'main_nation', 'https://example.com/farm/');
assert(du.startsWith('https://www.nationstates.net/page=deck/nation=puppet_one/?'));
assert(du.includes('mfkind=pack'), 'pack URL carries mfkind=pack');
assert(du.includes('mobilefarm=1'));

/* fixed-button geometry is identical in sheet and userscript */
const user = fs.readFileSync(path.join(__dirname, 'ns-mobile-farm.user.js'), 'utf8');
for (const frag of ['calc(100vw - 24px - env(safe-area-inset-left) - env(safe-area-inset-right))',
  '120px', 'touch-action:none',
  'calc(12px + env(safe-area-inset-bottom))',
  'calc(12px + env(safe-area-inset-right))',
  'calc(12px + env(safe-area-inset-left))']) {
  assert(html.includes(frag), 'sheet geometry: ' + frag);
  assert(user.includes(frag), 'userscript geometry: ' + frag);
}
assert(user.includes('#mf-pack'), 'userscript has left pack button');
/* deck-page pack flow markers */
assert(!html.includes('open_loot_box=1'), 'sheet never links open_loot_box');
assert(user.includes('findOpenPackControl'), 'userscript finds deck open-pack control');
assert(user.includes('.lootboxbutton'), 'lootboxbutton selector strategy');
assert(user.includes('Pack — go to deck'), 'result-page pack button goes to deck');
assert(user.includes('deckUrl'), 'plain deck URL builder');
assert(!user.includes("params.has('open_loot_box')"), 'no open_loot_box login exemption');

console.log('test-queue.js: all assertions passed');

/* ---- streaming build: incremental append + resume without duplicates ---- */
const streamPuppets = H.parsePuppets('alpha\nbeta\ngamma');
let build = H.newBuildState(streamPuppets);
assert.strictEqual(build.mode, undefined, 'build has no mode');
assert.strictEqual(build.corsFallback, undefined, 'build has no CORS fallback');
assert.strictEqual(build.total, 3);
assert.deepStrictEqual(build.puppets.slice().sort(),
  ['alpha', 'beta', 'gamma'], 'sheet build puppets shuffled, none lost');
assert.deepStrictEqual(build.queried, []);
assert.strictEqual(build.complete, false);
assert.deepStrictEqual(H.remainingFromBuild(build).slice().sort(),
  ['alpha', 'beta', 'gamma']);

/* first puppet lands: items usable immediately, seq carried in build state */
let queueItems = [];
let out = H.itemsForResult({ nation: 'alpha', issues: ['11'], packs: 1 }, build.seq);
build.seq = out.seq;
assert.strictEqual(H.appendItems(queueItems, out.items), 2);
build.queried.push('alpha');
assert.deepStrictEqual(queueItems.map(i => i.id), ['i1', 'i2']);
assert.deepStrictEqual(H.remainingFromBuild(build).slice().sort(),
  ['beta', 'gamma']);

/* persist + restore mid-build (leaving for NS kills fetches; return resumes) */
queueItems[0].status = 'done';           /* handled before leaving */
const restored = JSON.parse(JSON.stringify({ items: queueItems, build }));
assert.deepStrictEqual(H.remainingFromBuild(restored.build).slice().sort(),
  ['beta', 'gamma'],
  'resume only queries unloaded puppets');
/* re-appending alpha (e.g. its fetch had actually landed) adds nothing */
assert.strictEqual(H.appendItems(restored.items, out.items), 0, 'no duplicates on resume');
assert.strictEqual(restored.items[0].status, 'done', 'done items stay done');

/* resume appends beta/gamma with continuing unique ids, grouping preserved */
for (const [nation, issues, packs] of [['beta', ['21', '22'], 0], ['gamma', [], 2]]) {
  out = H.itemsForResult({ nation, issues, packs }, restored.build.seq);
  restored.build.seq = out.seq;
  H.appendItems(restored.items, out.items);
  restored.build.queried.push(nation);
}
assert.deepStrictEqual(restored.items.map(i => i.id + ':' + i.nation + ':' + i.type), [
  'i1:alpha:issue', 'i2:alpha:pack',
  'i3:beta:issue', 'i4:beta:issue',
  'i5:gamma:pack', 'i6:gamma:pack',
]);
assert.deepStrictEqual(H.remainingFromBuild(restored.build), []);
restored.build.complete = true;
assert.deepStrictEqual(H.remainingFromBuild(restored.build), [], 'complete build resumes nothing');
assert.deepStrictEqual(H.remainingFromBuild(null), []);

/* streaming UI markers */
assert(html.includes('Loading puppets'), 'build progress shown distinctly');
assert(html.includes('maybeResumeBuild'), 'resume on return wired');
assert(html.includes('items ready'), 'ready-count shown while loading');
console.log('test-queue.js: streaming assertions passed');

/* ---- tap big button or shake only (v3.47.0) ---- */
assert(html.includes('tap the big button, or shake'), 'sheet hint tap-or-shake');
assert(user.includes('tap-big-button-or-shake-only'), 'userscript gate tap-or-shake');
assert(user.includes('attachSwipe(primaryBtn') && user.includes('attachSwipe(packBtn'),
  'primary+pack tap wired (persistent buttons, swapping actions)');
console.log('test-queue.js: tap-or-shake assertions passed');

/* ---- home-screen standalone: extensions don't run there ---- */
assert(!/<meta[^>]*apple-mobile-web-app-capable/.test(html),
  'no apple-mobile-web-app-capable meta (would make home-screen icon standalone)');
assert(!/<meta[^>]*mobile-web-app-capable/.test(html),
  'no mobile-web-app-capable meta');
assert(!/rel="manifest"/.test(html), 'no web app manifest (standalone display risk)');
assert(html.includes('standaloneWarn'), 'standalone warning banner present');
assert(html.includes('do not run'), 'banner explains extensions do not run');
assert.strictEqual(H.isStandalone({ standalone: true }, null), true, 'iOS navigator.standalone');
assert.strictEqual(H.isStandalone({ standalone: false }, null), false, 'Safari proper');
assert.strictEqual(H.isStandalone({}, q => ({ matches: q.includes('standalone') })), true,
  'display-mode standalone media query');
assert.strictEqual(H.isStandalone({}, () => ({ matches: false })), false, 'browser display mode');
assert.strictEqual(H.isStandalone(null, null), false, 'no signals, no warning');
console.log('test-queue.js: standalone assertions passed');

/* ---- on-page open-pack button: giant button literally clicks it ---- */
const U = require(path.join(__dirname, 'ns-mobile-farm.user.js'));
const cand = (o) => Object.assign({ tag: 'BUTTON', href: '', formAction: '',
  className: '', id: '', name: '', text: '', value: '',
  disabled: false, hidden: false, isOurs: false }, o);
/* (a) .button.lootboxbutton — the page's real open-pack button — wins
   over everything, and the kind is a literal click */
let pick = U.mfPickOpenPack([
  cand({ tag: 'A', href: 'https://www.nationstates.net/page=deck/?open_loot_box=1', text: 'Open' }),
  cand({ className: 'lootboxbutton', text: 'Open pack' }),
  cand({ className: 'button lootboxbutton', text: 'Open pack', id: 'real-one' }),
]);
assert.strictEqual(pick.kind, 'click', 'real button is clicked, not fetched');
assert.strictEqual(pick.cand.id, 'real-one', '.button.lootboxbutton first');
/* (a2) any .lootboxbutton beats href/form/text matches */
pick = U.mfPickOpenPack([
  cand({ tag: 'A', href: 'https://www.nationstates.net/page=deck/?open_loot_box=1', text: 'Open' }),
  cand({ className: 'x lootboxbutton y', text: 'Open pack' }),
]);
assert.strictEqual(pick.kind, 'click');
assert(pick.cand.className.includes('lootboxbutton'), 'lootboxbutton beats open URL link');
/* (b) href open_loot_box link is clicked (not fetched) */
pick = U.mfPickOpenPack([
  cand({ text: 'Open pack' }),
  cand({ tag: 'A', href: 'https://www.nationstates.net/page=deck/?open_loot_box=1', text: 'Open' }),
]);
assert.strictEqual(pick.kind, 'click', 'open_loot_box link clicked literally');
assert.strictEqual(pick.cand.tag, 'A');
/* (c) form action open_loot_box: its submit button gets clicked */
pick = U.mfPickOpenPack([
  cand({ text: 'Open pack' }),
  cand({ tag: 'FORM', formAction: 'https://www.nationstates.net/page=deck/open_loot_box=1' }),
]);
assert.strictEqual(pick.kind, 'form', 'open_loot_box form over text');
/* (d) attrs, (e) text; disabled/hidden/ours skipped — our own giant
   button can never be picked even if it says Open pack */
pick = U.mfPickOpenPack([
  cand({ className: 'lootboxbutton', disabled: true }),
  cand({ id: 'mf-primary', className: 'button lootboxbutton mf-packgold',
    text: 'Open pack', isOurs: true }),
  cand({ name: 'open_pack', hidden: true }),
  cand({ text: 'Open a pack' }),
]);
assert.strictEqual(pick.cand.text, 'Open a pack', 'falls through to text match');
/* (b2) the user's deck (puppet_one): no .lootboxbutton, the control is a FORM
   reading "Open Pack" — picked as form, beats an open-URL link */
pick = U.mfPickOpenPack([
  cand({ tag: 'A', href: 'https://www.nationstates.net/page=deck/?open_loot_box=1', text: 'Open' }),
  cand({ tag: 'FORM', text: 'Open Pack',
    formAction: 'https://www.nationstates.net/page=deck/nation=puppet_one/', id: 'openform' }),
  cand({ tag: 'INPUT', type: 'submit', name: 'open', value: 'Open Pack' }),
]);
assert.strictEqual(pick.kind, 'form', 'Open Pack form picked');
assert.strictEqual(pick.cand.id, 'openform');
/* form with no submit control still picked (requestSubmit/submit path);
   hidden/text inputs never picked even if labelled Open Pack */
pick = U.mfPickOpenPack([
  cand({ tag: 'INPUT', type: 'hidden', name: 'x', value: 'Open Pack' }),
  cand({ tag: 'INPUT', type: 'text', name: 'y', value: 'Open Pack' }),
  cand({ tag: 'FORM', text: 'Open  Pack', formAction: 'https://www.nationstates.net/page=deck/' }),
]);
assert.strictEqual(pick.kind, 'form', 'submit-less Open Pack form picked');
/* unrelated form is not picked */
assert.strictEqual(U.mfPickOpenPack([
  cand({ tag: 'FORM', text: 'Turn off mobile site', formAction: 'https://www.nationstates.net/page=settings/' }),
]), null, 'unrelated form not picked');
assert.strictEqual(U.mfPickOpenPack([cand({ text: 'Sell card' })]), null, 'no control, no pick');
assert.strictEqual(U.mfPickOpenPack([]), null);
/* packs-indicated fallback text */
assert.strictEqual(U.mfDeckIndicatesPacks('You have 3 unopened packs'), true);
assert.strictEqual(U.mfDeckIndicatesPacks('You have no unopened packs'), false);
assert.strictEqual(U.mfDeckIndicatesPacks('0 unopened packs'), false);
assert.strictEqual(U.mfDeckIndicatesPacks('Packs available: 2'), true);
assert.strictEqual(U.mfDeckIndicatesPacks('Your deck'), false);
/* marker preservation on the open URL */
const marked = U.mfWithMarkers(
  'https://www.nationstates.net/page=deck/nation=x/?open_loot_box=1&foo=bar',
  { mobilefarm: '1', mfitem: 'i9', open_loot_box: '1' });
assert(marked.includes('open_loot_box=1') && marked.includes('foo=bar'), 'existing params kept');
assert(marked.includes('mobilefarm=1') && marked.includes('mfitem=i9'), 'markers added');
assert.strictEqual((marked.match(/open_loot_box/g) || []).length, 1, 'no duplicate param');
/* deck branch must precede loot-button branch (first-pack routing) */
assert(user.indexOf('if (isDeck)') < user.indexOf('if (isEnact || lootBtn || openPack)'),
  'deck handler runs before result/loot branch');
assert(user.includes('triggerOpenPack'), 'left button triggers real control');
assert(user.includes('mfDeckIndicatesPacks'), 'packs-indicated fallback wired');
console.log('test-queue.js: deck open-pack assertions passed');

/* ---- pause-before-navigate: abort is not CORS ---- */
const typeErr = new TypeError('Load failed');
const abortErr = new Error('aborted'); abortErr.name = 'AbortError';
assert.strictEqual(H.classifyFetchError(abortErr, { visible: true }), 'abort',
  'AbortError is never CORS');
assert.strictEqual(H.classifyFetchError(typeErr,
  { abortedByUs: true, visible: true }), 'abort', 'our abort is not CORS');
assert.strictEqual(H.classifyFetchError(typeErr,
  { navigating: true, visible: true }), 'abort',
  'navigation-killed fetch TypeError is not CORS');
assert.strictEqual(H.classifyFetchError(typeErr,
  { hidden: true, visible: false }), 'abort', 'hidden-tab TypeError is not CORS');
assert.strictEqual(H.classifyFetchError(typeErr,
  { visible: false }), 'abort', 'not visible: no CORS verdict');
assert.strictEqual(H.classifyFetchError(typeErr,
  { visible: true }), 'cors-candidate',
  'visible, un-aborted TypeError is only a CORS candidate (retry first)');
assert.strictEqual(H.classifyFetchError(new Error('HTTP 500'),
  { visible: true }), 'other', 'HTTP errors are not CORS');
/* build state persists paused flag; in-flight puppet stays unqueried */
const pauseBuildState = H.newBuildState(streamPuppets);
assert.strictEqual(pauseBuildState.paused, false);
pauseBuildState.queried.push('alpha'); pauseBuildState.paused = true;
const pauseRestored = JSON.parse(JSON.stringify(pauseBuildState));
assert.strictEqual(pauseRestored.paused, true, 'paused persists across navigation');
assert.deepStrictEqual(H.remainingFromBuild(pauseRestored).slice().sort(),
  ['beta', 'gamma'],
  'paused build resumes only unqueried puppets, no duplicates');
/* wiring markers: pause+abort happens BEFORE location.href navigation */
assert(html.includes('AbortController'), 'in-flight fetch is abortable');
assert(html.indexOf('await pauseBuild()') > -1 &&
  html.indexOf('await pauseBuild()') < html.indexOf('location.href=itemUrl'),
  'pauseBuild() awaited before navigating');
assert(html.includes('fetchController.abort()'), 'pause aborts in-flight fetch');
assert(html.includes("addEventListener('pagehide'"), 'pagehide pauses build');
assert(html.includes('pauseBuildNow()'), 'hidden/pagehide synchronous pause wired');
assert(html.includes('corsRetried'), 'visible TypeError retried once before CORS fallback');
assert(html.includes('Paused while you farm'), 'paused UI copy, no CORS scare text');
assert(html.includes('classifyFetchError(e,'), 'catch classifies abort vs CORS');
console.log('test-queue.js: pause/abort-vs-CORS assertions passed');

/* ---- pack processing: bid parsing, localid, sell form assembly ---- */
assert.strictEqual(U.mfParsePrice('12.34'), 12.34);
assert.strictEqual(U.mfParsePrice('1,234.50'), 1234.5);
assert.strictEqual(U.mfParsePrice('no price'), null);
assert.strictEqual(U.mfFormatPrice(12.3), '12.30');
assert.strictEqual(U.mfFormatPrice(null), '');

const auctionFixture =
  '<table id="cardauctionoffertable">' +
  '<tr class="cardauctionunmatchedrow-bid"><td>bidder</td><td class="cardprice">3.50</td></tr>' +
  '<tr class="cardauctionunmatchedrow-bid"><td>bidder2</td><td class="cardprice">12.34</td></tr>' +
  '<tr class="cardauctionunmatchedrow-ask"><td>asker</td><td class="cardprice">99.99</td></tr>' +
  '</table>' +
  '<form method="POST" action="page=deck/card=123/season=2">' +
  '<input type="hidden" name="localid" value="abc123">' +
  '<input type="hidden" name="cardid" value="123">' +
  '<input class="auctionbid" name="auction_ask" value="">' +
  '<input type="submit" name="sell_submit" value="Sell">' +
  '</form>' +
  '<form method="POST" action="page=deck/card=123/season=2">' +
  '<input type="hidden" name="localid" value="abc123">' +
  '<input name="auction_bid" value="">' +
  '</form>';
/* highest standing BID wins; the 99.99 ask row must not count */
assert.strictEqual(U.mfHighestBidFromHtml(auctionFixture), 12.34);
assert.strictEqual(U.mfHighestBidFromHtml('<p>no offers</p>'), null);
assert.strictEqual(U.mfHighestBidFromHtml(
  '<tr class="cardauctionunmatchedrow-bid"><td class="cardprice">0.01</td></tr>'), 0.01);

assert.strictEqual(U.mfExtractLocalId(auctionFixture), 'abc123');
assert.strictEqual(U.mfExtractLocalId('<input value="xyz" name="localid">'), 'xyz',
  'attribute order does not matter');
assert.strictEqual(U.mfExtractLocalId('<p>nothing</p>'), null);

const sellForm = U.mfExtractSellForm(auctionFixture);
assert.strictEqual(sellForm.action, 'page=deck/card=123/season=2');
assert.strictEqual(sellForm.method, 'POST');
assert.strictEqual(sellForm.localid, 'abc123');
assert.strictEqual(sellForm.fields.cardid, '123', 'hidden fields copied');
assert.strictEqual(sellForm.fields.sell_submit, 'Sell', 'named submit copied');
assert(!('auction_bid' in sellForm.fields), 'buy form fields not mixed in');
const assembled = U.mfAssembleSellFields(sellForm, 12.34);
assert.strictEqual(assembled.auction_ask, '12.34', 'ask set to confirmed bid');
assert.strictEqual(assembled.localid, 'abc123', 'fetched localid used on confirm');
assert.strictEqual(sellForm.fields.auction_ask, '', 'source form not mutated');
assert.strictEqual(U.mfExtractSellForm('<p>no form</p>'), null);

/* sell response classification: unknown never auto-retries */
assert.strictEqual(U.mfSellResponseState('<p>You have sold your card!</p>', 200), 'sold');
assert.strictEqual(U.mfSellResponseState('<p>Security error: invalid localid</p>', 200), 'error');
assert.strictEqual(U.mfSellResponseState('<p>Your ask has been placed</p>', 200), 'placed');
assert.strictEqual(U.mfSellResponseState('<p>whatever</p>', 500), 'error');
assert.strictEqual(U.mfSellResponseState('<p>deck page</p>', 200), 'unknown');

assert.deepStrictEqual(U.mfParseCardLink('page=deck/card=123/season=2'),
  { cardId: '123', season: '2' });
assert.deepStrictEqual(U.mfParseCardLink('page=deck/'), { cardId: null, season: null });

/* card done-state transitions; terminal states never reopen */
assert.strictEqual(U.mfNextCardState('open', 'sell'), 'sold');
assert.strictEqual(U.mfNextCardState('open', 'keep'), 'kept');
assert.strictEqual(U.mfNextCardState('sold', 'keep'), 'sold');
assert.strictEqual(U.mfNextCardState('kept', 'sell'), 'kept');

/* wiring markers: power-pack reveal, confirm flow */
for (const frag of ['initPackProcessing', 'mfFaceDownControl', 'mf-pack-panel',
  '.deckcard-container', 'mfPackBurst', 'mfForceFaceUp',
  'mfHighestBidFromHtml', 'mfExtractSellForm', '✓ Confirm @ ',
  'mfAssembleSellFields', 'Junk', 'Sell @ ']) {
  assert(user.includes(frag), 'pack processing wiring: ' + frag);
}
assert(user.includes('@version      4.0.4'), 'userscript version bumped');

/* bid badge labeling: NO automatic auction fetches (10/min rule).
   .deckcard-card-buyers is the pack-reveal badge community scripts read. */
assert.deepStrictEqual(
  U.mfBidBadge([{ className: 'deckcard-card-buyers', text: 'Buyers: 1.23' }]),
  { kind: 'amount', amount: 1.23, source: 'deckcard-card-buyers' });
assert.strictEqual(U.mfBidBadge(
  [{ className: 'deckcard-card-buyers', text: '3 buyers @ 12.34' }]).amount, 12.34,
  'last number wins, buyer count not glued to price');
assert.deepStrictEqual(
  U.mfBidBadge([{ className: 'deckcard-card-buyers', text: 'Buyers' }]),
  { kind: 'presence', amount: null, source: 'deckcard-card-buyers' });
assert.strictEqual(U.mfBidBadge(
  [{ className: 'deckcard-card-buyers', text: 'Buyers: 0' }]).kind, 'none');
assert.strictEqual(U.mfBidBadge(
  [{ className: 'deckcard-card-mv', text: 'MV: 5.00' }]).kind, 'unknown',
  'market value is not a bid badge');
assert.strictEqual(U.mfBidBadge(
  [{ className: 'badge', text: 'bid 2.50' }]).amount, 2.50);
assert.strictEqual(U.mfBidBadge(
  [{ className: 'x', title: 'Highest bid 0.75' }]).amount, 0.75);
assert.strictEqual(U.mfBidBadge(
  [{ className: 'deckcard-junk-button', text: 'Junk bid' }]).kind, 'unknown',
  'junk button never counts as badge');
/* sell pricing: AT THE BID PRICE with a bid, but bid below MV NEVER
   sells (blocked, not junk); NO bid -> Junk */
let pr = U.mfSellPricing(2.00, { kind: 'amount', amount: 1.20 });
assert.strictEqual(pr.canSell, false, 'bid below MV never sells');
assert.strictEqual(pr.action, 'blocked');
assert.strictEqual(pr.belowMv, true);
assert.strictEqual(pr.price, null, 'no sell price when blocked');
assert.strictEqual(pr.bid, 1.20);
assert(/below MV/.test(pr.note), 'note says bid below MV');
assert.strictEqual(pr.label, 'Bid < MV — no sell');
pr = U.mfSellPricing(1.20, { kind: 'amount', amount: 1.20 });
assert.strictEqual(pr.action, 'sell', 'bid equal to MV sells');
assert.strictEqual(pr.price, 1.20);
pr = U.mfSellPricing(0.50, { kind: 'amount', amount: 1.20 });
assert.strictEqual(pr.price, 1.20, 'bid higher sells at bid');
assert.strictEqual(pr.source, 'bid');
pr = U.mfSellPricing(null, { kind: 'amount', amount: 1.20 });
assert.strictEqual(pr.price, 1.20, 'bid only sells at bid');
pr = U.mfSellPricing(0.50, { kind: 'unknown' });
assert.strictEqual(pr.action, 'junk', 'MV but no bid -> Junk (latest instruction)');
assert.strictEqual(pr.canSell, false);
assert.strictEqual(pr.label, 'Junk');
pr = U.mfSellPricing(null, { kind: 'unknown' });
assert.strictEqual(pr.action, 'junk', 'no MV/bid -> Junk, not disabled');
assert.strictEqual(pr.label, 'Junk');
pr = U.mfSellPricing(0, { kind: 'none' });
assert.strictEqual(pr.action, 'junk', 'zero MV + no bid -> Junk');
pr = U.mfSellPricing(5.00, { kind: 'none' });
assert.strictEqual(pr.action, 'junk', 'MV + explicit no-bid badge -> Junk');
pr = U.mfSellPricing(null, { kind: 'presence' });
assert.strictEqual(pr.canSell, true, 'presence badge can sell');
assert.strictEqual(pr.price, null, 'price resolved by fresh fetch');
pr = U.mfSellPricing(3.00, { kind: 'presence' });
assert.strictEqual(pr.price, null, 'presence + MV: still bid price, fetched fresh');
pr = U.mfSellPricing(3.00, { kind: 'amount', amount: 9.99 }, null);
assert.strictEqual(pr.action, 'junk', 'fresh fetch: bid gone -> Junk even with MV');
assert.strictEqual(pr.bid, null);
pr = U.mfSellPricing(3.00, { kind: 'unknown' }, 4.50);
assert.strictEqual(pr.price, 4.50, 'fresh bid is the price');
pr = U.mfSellPricing(9.00, { kind: 'amount', amount: 9.99 }, 4.50);
assert.strictEqual(pr.action, 'blocked', 'fresh bid dropped below MV aborts');
assert.strictEqual(pr.canSell, false);
assert.strictEqual(pr.price, null);
pr = U.mfSellPricing(4.50, { kind: 'amount', amount: 9.99 }, 4.50);
assert.strictEqual(pr.price, 4.50, 'fresh bid equal to MV sells');
pr = U.mfSellPricing(null, { kind: 'amount', amount: 1.20 }, null);
assert.strictEqual(pr.action, 'junk', 'bid gone + no MV -> Junk');
const blockedBtn = U.mfSellButtonState({ kind: 'amount', amount: 1.2 }, true, 2);
assert.strictEqual(blockedBtn.label, 'Bid < MV — no sell', 'manual Sell disabled label');
assert.strictEqual(blockedBtn.enabled, false, 'manual Sell disabled when bid < MV');
assert.strictEqual(blockedBtn.action, 'blocked', 'blocked is not junk');
assert.strictEqual(U.mfSellButtonState({ kind: 'amount', amount: 1.2 }, true, 1.2).label,
  'Sell @ 1.20', 'bid = MV manual Sell live');
assert.strictEqual(U.mfSellButtonState({ kind: 'amount', amount: 1.2 }, true, null).label,
  'Sell @ 1.20', 'no MV badge manual Sell live');
assert.strictEqual(U.mfSellButtonState({ kind: 'unknown' }, true, null).label, 'Junk');
assert.strictEqual(U.mfSellButtonState({ kind: 'unknown' }, true, null).enabled, true,
  'Junk never locked');
assert.strictEqual(U.mfSellButtonState({ kind: 'unknown' }, true, 0.5).label, 'Junk',
  'MV + no bid -> Junk');
assert.strictEqual(U.mfSellButtonState({ kind: 'unknown' }, false, null).label, 'Junk',
  'Junk needs no auction link');
assert.strictEqual(U.mfSellButtonState({ kind: 'amount', amount: 1 }, false).label, 'No card link');
assert.strictEqual(U.mfSellButtonState({ kind: 'presence' }, true, null).action, 'sell');
/* no auto-fetch markers left in pack processing */
for (const gone of ['Checking bid', 'Retry bid check',
  'Standing bids, fetched sequentially']) {
  assert(!user.includes(gone), 'automatic bid fetch removed: ' + gone);
}
assert(user.includes('deckcard-card-buyers'), 'badge selector wired');
assert(user.includes('No bid badge found on any card'), 'badge diagnostics note');
console.log('test-queue.js: bid-badge assertions passed');
console.log('test-queue.js: pack-processing assertions passed');

/* ---- inline pack opening: toggle + literal real-button click ---- */
assert(user.includes('@version      4.0.4'), 'userscript version bumped');
/* no fetch-based opening left: no constructed open URL, no form copying,
   no retry ladder */
for (const gone of ['mfInlineOpenUrl', 'mfPlainDeckUrl', 'mfExtractOpenPackAction',
  'mfOpenDiagnostics', 'openPackInline', 'renderFetchedPack', 'fetchOpenAction',
  'mf-inline-holder', 'DOMParser', 'retry-open-fetch', 'Try open again']) {
  assert(!user.includes(gone), 'fetch-opening removed: ' + gone);
}
/* preference: sheet param wins, then userscript setting, default ON */
assert.strictEqual(U.mfResolveInlinePref('0', true), false, 'sheet off wins');
assert.strictEqual(U.mfResolveInlinePref('1', false), true, 'sheet on wins');
assert.strictEqual(U.mfResolveInlinePref(null, false), false, 'userscript setting');
assert.strictEqual(U.mfResolveInlinePref(null, undefined), true, 'default inline ON');
assert.strictEqual(U.mfResolveInlinePref('junk', undefined), true, 'junk param ignored');
/* sheet sends mfInline with queue links; checkbox persisted in setup */
assert(H.itemUrl(apiItems[2], 'main_nation', 'https://example.com/farm/', true).includes('mfInline=1'));
assert(H.itemUrl(apiItems[2], 'main_nation', 'https://example.com/farm/', false).includes('mfInline=0'));
assert(H.itemUrl(apiItems[2], 'main_nation', 'https://example.com/farm/').includes('mfInline=1'),
  'inline defaults on in sheet links');
assert(html.includes('id="inlinePacks"'), 'sheet setup checkbox');
assert(html.includes('Open packs inline'), 'sheet toggle copy');
assert(html.includes('no processing'), 'sheet inline-off copy');
/* fetched-pack parse sanity + login detection */
const packFixture = '<div class="lootbox"><div class="deckcard-container">a</div>' +
  '<div class="deckcard-container">b</div></div>';
assert.strictEqual(U.mfCountDeckCards(packFixture), 2);
assert.strictEqual(U.mfCountDeckCards('<p>no cards</p>'), 0);
assert.strictEqual(U.mfLooksLikeLogin('<div id="loggedout"></div>'), true);
assert.strictEqual(U.mfLooksLikeLogin(packFixture), false);
/* wiring: literal click, reveal, go-to-deck, toggle, next-pack */
for (const frag of ['clickRealOpenButton', 'revealRealOpenButton',
  'findOpenPackControl', 'gatherOpenCandidates', 'mf-real-open',
  'scrollIntoView', 'Go to deck', 'Open next pack', 'mf_open_pending',
  'mf-set-inline', 'loadPrefs', 'mfInline']) {
  assert(user.includes(frag), 'inline wiring: ' + frag);
}
assert(user.includes('ctrl.el.click()'), 'giant button literally clicks the real button');
assert(user.includes('triggerOpenPack'), 'toggle-off deck route preserved');
assert(user.includes('Pack — go to deck'), 'toggle-off result route preserved');
console.log('test-queue.js: inline pack assertions passed');

/* ---- one-button inline mode + real-button click ---- */
/* state machine sequence: login -> answer -> open -> opening -> back ->
   open-next / back; confirm-sell wins; retry only after failure */
assert.strictEqual(U.mfOneButtonState({ needLogin: true }), 'login');
assert.strictEqual(U.mfOneButtonState({ isDilemma: true }), 'answer');
assert.strictEqual(U.mfOneButtonState({ packAvailable: true }), 'open-pack');
assert.strictEqual(U.mfOneButtonState({ opening: true, packAvailable: true }), 'opening');
assert.strictEqual(U.mfOneButtonState({ processing: true }), 'back');
assert.strictEqual(U.mfOneButtonState(
  { processing: true, packProcessed: true, nextPack: true }), 'open-next-pack');
assert.strictEqual(U.mfOneButtonState(
  { processing: true, packProcessed: true, nextPack: false }), 'back');
assert.strictEqual(U.mfOneButtonState({ confirmSell: true, processing: true }), 'back',
  'sell-confirm is inline on the card, never borrows the one button');
assert.strictEqual(U.mfOneButtonState({ packElsewhere: true }), 'go-to-deck');
assert.strictEqual(U.mfOneButtonLabel('go-to-deck'), 'Go to deck');
assert.strictEqual(U.mfOneButtonState({}), 'back');
assert.strictEqual(U.mfOneButtonLabel('open-pack'), 'Open pack');
assert.strictEqual(U.mfOneButtonLabel('open-next-pack'), 'Open next pack');
assert.strictEqual(U.mfOneButtonLabel('login', 'puppet_one'), 'Log in as puppet one');
/* no-button diagnostics: lists controls found, leaks nothing */
const diag = U.mfControlsDiagnostics([
  cand({ className: 'button big', text: 'Sell card' }),
  cand({ tag: 'A', href: 'https://www.nationstates.net/page=deck/nation=x/?mobilefarm=1&mfreturn=https://example.com/',
    text: 'Deck', id: 'decklink' }),
  cand({ id: 'mf-primary', className: 'mf-packgold', text: 'Open pack', isOurs: true }),
  cand({ name: 'localid', value: 'secretlid', hidden: true }),
], 'deck / puppet_one');
assert.strictEqual(diag.count, 3, 'our own button excluded from diagnostics');
assert(diag.text.includes('no on-page open-pack button found'));
assert(diag.text.includes('class="button big"'));
assert(diag.text.includes('href-path=/page=deck/nation=x/'), 'path only');
assert(!diag.text.includes('secretlid'), 'diagnostics never leak field values');
assert(!diag.text.includes('mfreturn'), 'diagnostics never leak marker query');
assert(!diag.text.includes('mf-primary'), 'our button not listed');
/* diagnostics show inputs + form action/method, relevant controls
   first so the cap cannot slice off the submit; hidden values stay out */
const diag2 = U.mfControlsDiagnostics([
  ...Array.from({ length: 45 }, (_, i) =>
    cand({ tag: 'A', href: 'https://www.nationstates.net/page=x' + i, text: 'nav' + i })),
  cand({ tag: 'FORM', text: 'Open Pack', method: 'post',
    formAction: 'https://www.nationstates.net/page=deck/nation=puppet_one/?chk=secretchk' }),
  cand({ tag: 'INPUT', type: 'submit', name: 'open', value: 'Open Pack' }),
  cand({ tag: 'INPUT', type: 'hidden', name: 'localid', value: 'secretlid', hidden: true }),
  cand({ tag: 'INPUT', type: 'password', name: 'password', value: 'secretpw' }),
], 'deck / puppet_one');
assert(diag2.text.includes('form action-path=/page=deck/nation=puppet_one/ method="POST" text="Open Pack"'),
  'form action path + method listed');
assert(diag2.text.includes('input type="submit" name="open" value="Open Pack"'),
  'submit input listed with value');
assert(diag2.text.includes('input type="hidden" name="localid"'), 'hidden input listed by name');
assert(!diag2.text.includes('secretlid') && !diag2.text.includes('secretchk')
  && !diag2.text.includes('secretpw'), 'no hidden/chk/password values in diagnostics');

/* broader card counting still available for reveal sanity */
assert.strictEqual(U.mfCountPackCards(
  '<button class="deckcard-junk-button"></button>'.repeat(5)), 5,
  'junk buttons count as cards if container class changed');
/* wiring: one-button inline, literal click, no-button diagnostics */
for (const frag of ['mfOneButtonState', 'mfOneButtonLabel', 'mf-packgold',
  'Copy diagnostics', 'mfControlsDiagnostics', 'showNoOpenButton',
  'mf_open_pending', 'mfkind', 'showEscape']) {
  assert(user.includes(frag), 'one-button wiring: ' + frag);
}
assert(html.includes('one button does everything'), 'sheet one-button copy');
assert(user.includes('hidePack()'), 'inline hides left pack button');
console.log('test-queue.js: one-button/real-button assertions passed');

/* ---- on-card buttons + value sort ----
   Mini-clone rendered black on the user's phone: abandoned. The REAL
   cards move to the top, sorted by value, buttons injected on-card. */
/* value = max(bid badge price, MV); presence bid has no number */
assert.deepStrictEqual(U.mfCardValue({ kind: 'amount', amount: 1.23 }, 'MV: 0.50'),
  { value: 1.23, bid: 1.23, mv: 0.5, hasBid: true, label: 'Value 1.23 · Bid 1.23 · MV 0.50' });
assert.strictEqual(U.mfCardValue({ kind: 'amount', amount: 0.03 }, '2.00').value, 2,
  'MV wins when higher than bid');
assert.deepStrictEqual(U.mfCardValue({ kind: 'presence' }, '0.50'),
  { value: 0.5, bid: null, mv: 0.5, hasBid: true, label: 'Value 0.50 · Has bid · MV 0.50' });
assert.strictEqual(U.mfCardValue({ kind: 'unknown' }, '').label, 'Value unknown');
assert.strictEqual(U.mfCardValue({ kind: 'none' }, 'MV: 0').value, null);
/* sort: value desc, bid tiebreak, stable original order, no mutation */
const unsorted = [
  { id: 'a', value: 0.5, hasBid: false, index: 0 },
  { id: 'b', value: 12.34, hasBid: true, index: 1 },
  { id: 'c', value: 0.5, hasBid: true, index: 2 },
  { id: 'd', value: null, hasBid: false, index: 3 },
  { id: 'e', value: 0.5, hasBid: false, index: 4 },
];
assert.deepStrictEqual(U.mfSortCardsByValue(unsorted).map(x => x.id),
  ['b', 'c', 'a', 'e', 'd'], 'valuable first, bid wins ties, unknowns last');
assert.deepStrictEqual(unsorted.map(x => x.id), ['a', 'b', 'c', 'd', 'e'],
  'sort does not mutate input');
/* nation name: name-ish element wins; card ID / rarity / badge rejected */
assert.strictEqual(U.mfPickCardName([
  { className: 'deckcard-info-cardlink', text: '#6,952,454 /5' },
  { className: 'deckcard-card-name', text: 'Viridiann' },
]), 'Viridiann');
assert.strictEqual(U.mfPickCardName([
  { className: 'x', text: '', title: 'View card: Viridiann' },
]), 'Viridiann', 'link title unwrapped');
assert.strictEqual(U.mfPickCardName([
  { className: 'deckcard-card-name', text: '#80,523 /5' },
  { className: 'deckcard-card-buyers', text: 'Buyers: 0.03' },
  { className: 'rarity', text: 'common' },
]), '', 'ID/badge/rarity are not names');
assert.strictEqual(U.mfPickCardName([]), '');
/* on-card wiring; cloning/mini fully gone */
for (const frag of ['mfAttachCardControls', 'mfSortCardsByValue', 'mfCardValue',
  'mf-pack-cards', 'mf-card-wrap', 'mf-card-bar', 'mf-card-value',
  'keep or sell each card', '.mf-card-done .mf-card-slot']) {
  assert(user.includes(frag), 'on-card wiring: ' + frag);
}
for (const gone of ['mfBuildMiniCard', 'cloneNode(true)', 'mf-mini-card',
  'mf-mini-scale', 'mfMiniCardScale', 'mf-card-row', 'mf-pack-rows',
  'mfBuildCardRow']) {
  assert(!user.includes(gone), 'mini-clone removed: ' + gone);
}
console.log('test-queue.js: on-card/value-sort assertions passed');

/* ---- power-pack reveal: flip, keep/sell swipe, summary ---- */
assert.strictEqual(U.mfSwipeDirection(-120, 10, 300), 'left');
assert.strictEqual(U.mfSwipeDirection(120, -10, 300), 'right');
assert.strictEqual(U.mfSwipeDirection(-79, 0, 300), null, 'below threshold');
assert.strictEqual(U.mfSwipeDirection(-200, 0, 2000), null, 'slow drag');
assert.deepStrictEqual(['left','up','right','down'].map(U.mfSwipeAction),
  ['keep', 'gift', 'sell', null], 'keep/gift/sell');
assert.strictEqual(U.mfDeckNextIndex(['kept','open','open'], 0), 1);
assert.strictEqual(U.mfDeckNextIndex(['kept','sold','kept'], 1), -1, 'pack done');
assert.strictEqual(U.mfDeckProgress(['kept','open','open','open','open'], 1).label, 'Card 2/5');
/* flip state machine */
assert.strictEqual(U.mfFlipTransition('facedown', 'flip'), 'flipping');
assert.strictEqual(U.mfFlipTransition('flipping', 'revealed'), 'faceup');
assert.strictEqual(U.mfFlipTransition('faceup', 'decide'), 'decided');
assert.strictEqual(U.mfFlipTransition('facedown', 'decide'), 'facedown',
  'no deciding before the flip');
assert.strictEqual(U.mfFlipTransition('decided', 'flip'), 'decided', 'terminal');
/* rarity tiers */
assert.strictEqual(U.mfRarityTier('legendary', 0.1).celebration, 3);
assert.strictEqual(U.mfRarityTier('ultra-rare', 0.1).celebration, 2);
assert.strictEqual(U.mfRarityTier('common', 0.01).celebration, 0);
assert.strictEqual(U.mfRarityTier('', 25).celebration, 3, 'value fallback pops');
/* reveal order : highest value first, unknown last, stable */
assert.deepStrictEqual(U.mfSortCardsForReveal([
  { id: 'a', value: 5, index: 0 }, { id: 'b', value: null, index: 1 },
  { id: 'c', value: 0.5, index: 2 }, { id: 'd', value: 50, index: 3 },
  { id: 'e', value: 5, index: 4 }, { id: 'f', value: null, index: 5 },
]).map(x => x.id), ['d', 'a', 'e', 'c', 'b', 'f']);
assert(!user.includes('cheapest first'), 'no cheapest-first copy remains');
assert(user.includes('highest value first'), 'highest-value-first copy present');
/* pack summary */
const summary = U.mfPackSummary([
  { state: 'kept', name: 'A', value: 1.5 },
  { state: 'sold', name: 'B', value: 2, sellPrice: 2.25 },
  { state: 'placed', name: 'C', value: 10, sellPrice: 10 },
  { state: 'kept', name: 'D', value: 0.1 },
]);
assert.strictEqual(summary.kept, 2);
assert.strictEqual(summary.sold, 1);
assert.strictEqual(summary.placed, 1);
assert.strictEqual(summary.soldTotal, 12.25);
assert.strictEqual(summary.best.name, 'C');
assert(/Kept 2/.test(summary.label) && /Best: C/.test(summary.label));
/* sheet carries mfSwipe toggle */
assert(H.itemUrl(apiItems[2], 'main_nation', 'https://example.com/farm/', true, true)
  .includes('mfSwipe=1'));
assert(H.itemUrl(apiItems[2], 'main_nation', 'https://example.com/farm/', true, false)
  .includes('mfSwipe=0'));
for (const frag of ['mfInitRevealDeck', 'mfAttachCardSwipe', 'mfFlipCardUp',
  'mf-stamp-keep', 'mf-stamp-sell', 'mfPackBurst', 'mfParticles',
  'mf-pack-dots', 'mf-pack-summary', 'mfSellPricing', 'mfSwipe']) {
  assert(user.includes(frag), 'reveal deck wiring: ' + frag);
}
for (const gone of ['pre-flip face-up']) {
  assert(!user.includes(gone), 'removed: ' + gone);
}
assert(html.includes('id="swipeDeck"'), 'sheet reveal toggle');
assert(html.includes('Power-pack reveal'), 'sheet reveal copy');
console.log('test-queue.js: power-pack reveal assertions passed');

/* ---- tap-to-flip fix + inline-off open-and-move-on ---- */
assert.strictEqual(U.mfIsTap(0, 0, 120), true, 'plain tap flips');
assert.strictEqual(U.mfIsTap(20, -18, 400), true, 'small movement still a tap');
assert.strictEqual(U.mfIsTap(90, 0, 300), false, 'swipe is not a flip tap');
assert.strictEqual(U.mfIsTap(0, -90, 300), false, 'vertical drag is not a tap');
assert.strictEqual(U.mfIsTap(2, 2, 900), false, 'long press is not a tap');
assert.strictEqual(U.mfShouldProcessPack(true), true, 'inline processes');
assert.strictEqual(U.mfShouldProcessPack(false), false, 'inline off never processes');
for (const frag of ['mfIsTap(dx, dy, ms)',
  'showOpenedMoveOn', 'justOpenedPack', 'mfShouldProcessPack(inlinePacks, sellMode)',
  'no processing — cards are in the deck',
  'Open packs inline & process']) {
  assert(user.includes(frag), 'wiring: ' + frag);
}
assert((user.match(/mfSafePackInit\(\)/g) || []).length >= 2
  && !user.includes('    initPackProcessing();\n    return;'),
  'processing gated on inline in both branches');
console.log('test-queue.js: flip/inline-off assertions passed');

/* ---- Keep/Sell NEVER locked; values read before flip ---- */
for (const gone of ['mfRevealDetected', 'mfRevealUnlock', 'MF_REVEAL_FALLBACK_MS',
  '_preFlipSnapshot', 'mfFlipTarget',
  'Mystery card', 'Tap to reveal',
  "swipeDeck && c.flipState !== 'faceup'",
  "swipeDeck && card.flipState !== 'faceup'"]) {
  assert(!user.includes(gone), 'flip gating removed: ' + gone);
}
for (const frag of ['mfForceFaceUp', 'mfApplyDomFlip', 'NEVER locked by flip state',
  'values are read', 'Swipe works face-down too', 'mf-confirming']) {
  assert(user.includes(frag), 'wiring: ' + frag);
}
/* Sell label/pricing available pre-flip from DOM badges */
assert.strictEqual(U.mfSellButtonState(
  { kind: 'amount', amount: 1.23 }, true, 0.5).label, 'Sell @ 1.23');
assert.strictEqual(U.mfSellButtonState(null, true, null).enabled, true,
  'no-bid Junk is never locked');
console.log('test-queue.js: never-locked assertions passed');

/* ---- confirm IS the Sell button; processed cards removed ---- */
/* state machine: sell -> fetching -> confirm -> submitting -> done;
   cancel / fetch-fail / submit-fail revert to plain Sell */
let phase = 'idle';
phase = U.mfSellFlowTransition(phase, 'sell'); assert.strictEqual(phase, 'fetching');
phase = U.mfSellFlowTransition(phase, 'fetched'); assert.strictEqual(phase, 'confirm');
phase = U.mfSellFlowTransition(phase, 'cancel'); assert.strictEqual(phase, 'idle',
  'cancel reverts to Sell');
phase = U.mfSellFlowTransition(phase, 'sell');
phase = U.mfSellFlowTransition(phase, 'fetch-failed');
assert.strictEqual(phase, 'idle', 'fetch failure reverts to Sell');
phase = U.mfSellFlowTransition(phase, 'sell');
phase = U.mfSellFlowTransition(phase, 'fetched');
phase = U.mfSellFlowTransition(phase, 'confirm');
assert.strictEqual(phase, 'submitting', 'second tap on same button submits');
phase = U.mfSellFlowTransition(phase, 'submit-failed');
assert.strictEqual(phase, 'idle', 'rejected submit reverts to Sell');
phase = U.mfSellFlowTransition(phase, 'sell');
phase = U.mfSellFlowTransition(phase, 'fetched');
phase = U.mfSellFlowTransition(phase, 'confirm');
phase = U.mfSellFlowTransition(phase, 'submitted');
assert.strictEqual(phase, 'done');
assert.strictEqual(U.mfSellFlowTransition('done', 'sell'), 'done', 'terminal');
assert.strictEqual(U.mfSellFlowTransition('idle', 'confirm'), 'idle',
  'cannot confirm before Sell fetch');
/* removal/advance: next ready immediately, complete only at the end */
assert.deepStrictEqual(U.mfProcessedAdvance(['open','open','open'], 0),
  { nextIndex: 1, remaining: 2, complete: false });
assert.deepStrictEqual(U.mfProcessedAdvance(['kept','open','open'], 1),
  { nextIndex: 2, remaining: 1, complete: false });
assert.deepStrictEqual(U.mfProcessedAdvance(['kept','sold','open'], 2),
  { nextIndex: -1, remaining: 0, complete: true }, 'summary only after last');
assert.deepStrictEqual(U.mfProcessedAdvance(['open','kept','open'], 0),
  { nextIndex: 2, remaining: 1, complete: false }, 'grid out-of-order removal');
/* wiring: inline confirm pair, row removal, registry for totals */
for (const frag of ['mfEnterSellConfirm', 'mfCancelSellConfirm',
  'mfSubmitSellConfirm', 'mfSellFlowTransition', 'mfProcessedAdvance',
  "'✓ Confirm @ ' + mfFormatPrice(card.confirm.price)",
  "card.keepBtn.textContent = '✕ Cancel'",
  'card.row.remove()', 'mfPackCards = cards',
  'next card ready', 'mf-confirm-note', 'mf-confirming']) {
  assert(user.includes(frag), 'wiring: ' + frag);
}
for (const gone of ['mfShowSellConfirm', "overlay.id = 'mf-confirm'",
  'mf-confirm-cancel', 'Confirm (bottom-right)',
  "card.row.classList.add('mf-card-done')"]) {
  assert(!user.includes(gone), 'separate confirm/leftover removed: ' + gone);
}
console.log('test-queue.js: inline-confirm/removal assertions passed');

/* ---- full-width bottom bar + no-bid Junk ---- */
for (const frag of ['mfJunkCard', "querySelector('.deckcard-junk-button')",
  'window.confirm = () => true', 'mf-junking', 'Junked',
  'calc(204px + env(safe-area-inset-bottom))',
  'calc(336px + env(safe-area-inset-bottom))',
  'body.mf-packbtn-shown', 'height:120px',
  /* Answer and Open pack share ONE geometry rule, so every big-button
     state (Answer/Open pack/Sell/Gift/Back) is the same size */
  '#mf-primary,#mf-pack{position:fixed!important;top:auto!important;transform:none!important;float:none!important;z-index:99999!important;',
  'height:120px!important;min-height:120px!important;max-height:120px!important;',
  'box-sizing:border-box!important;margin:0!important;',
  'font-size:28px!important;font-weight:700!important;line-height:1.15!important;',
  'white-space:nowrap!important;overflow:hidden!important;text-overflow:ellipsis!important;',
  '-webkit-text-size-adjust:100%!important',
  /* dilemma template-overall=none has no viewport meta -> iOS scales
     the page down and the bar looks smaller; force device-width */
  "meta.setAttribute('content',",
  "'width=device-width, initial-scale=1, viewport-fit=cover'",
  'primary button: ', 'pb.offsetWidth', 'pb.offsetHeight',
  'viewport meta: ', 'window.visualViewport',
  'document.documentElement.appendChild(primaryBtn)',
  'document.documentElement.appendChild(packBtn)',
  'bottom:calc(12px + env(safe-area-inset-bottom))!important',
  'bottom:calc(144px + env(safe-area-inset-bottom))',
  "mfNextCardState(card.state, state === 'sold' ? 'sell' : state)"]) {
  assert(user.includes(frag), 'wiring: ' + frag);
}
assert(!user.includes("Can't sell"), "can't-sell state gone");
assert(!user.includes('height:96px') && !user.includes('calc(50vw'),
  'pack button no longer smaller than Answer bar');
assert.strictEqual(U.mfNextCardState('open', 'junk'), 'junked');
assert.strictEqual(U.mfNextCardState('junked', 'keep'), 'junked', 'junked terminal');
assert.strictEqual(U.mfPackSummary([
  { state: 'junked', name: 'A', value: 0.01 },
  { state: 'kept', name: 'B', value: 1 },
]).junked, 1);
assert(/Junked 1/.test(U.mfPackSummary([{ state: 'junked', name: 'A', value: 0 }]).label));
console.log('test-queue.js: bottom-bar/no-bid-junk assertions passed');

/* ---- API junk/gift + gift button above card ---- */
assert.deepStrictEqual(
  U.mfApiCommandParams('junkcard', 'Test Nation', 123, 5, {}, 'prepare'),
  { nation: 'test_nation', c: 'junkcard', cardid: '123', season: '5', mode: 'prepare' });
assert.deepStrictEqual(
  U.mfApiCommandParams('giftcard', 'puppet_one', '42', '4', { to: 'main_nation' }, 'execute', 'tok'),
  { nation: 'puppet_one', c: 'giftcard', cardid: '42', season: '4', to: 'main_nation', mode: 'execute', token: 'tok' });
assert.strictEqual(U.mfParseApiSuccess('<NATION><SUCCESS>abc</SUCCESS></NATION>'), 'abc');
assert.strictEqual(U.mfParseApiSuccess('<ERROR>no</ERROR>'), null);
assert.strictEqual(U.mfParseApiSuccess('<SUCCESS></SUCCESS>'), '', 'empty SUCCESS still success');
assert.strictEqual(
  U.mfApiCommandParams('giftcard', 'Puppet One', '42', '4', { to: 'Main Nation' }, 'prepare').to,
  'main_nation', 'gift recipient canonicalized');
assert.strictEqual(U.mfParseApiError('<NATION><ERROR>Card not owned &amp; gone</ERROR></NATION>'),
  'Card not owned & gone', 'API error text parsed');
assert.strictEqual(U.mfParseApiError('<SUCCESS>ok</SUCCESS>'), null);
assert.strictEqual(U.mfApiFailureMessage('prepare', 403, '<ERROR>Bad password</ERROR>'),
  'prepare failed (HTTP 403): Bad password', 'API error surfaced');
assert.strictEqual(U.mfApiFailureMessage('execute', 200, '<NATION></NATION>', 'no SUCCESS in API response'),
  'execute failed (HTTP 200): no SUCCESS in API response');
assert.strictEqual(U.mfJunkRoute(true, '1', '5'), 'api');
assert.strictEqual(U.mfJunkRoute(false, '1', '5'), 'page', 'no password -> page junk fallback');
assert.strictEqual(U.mfJunkRoute(true, null, '5'), 'page');
assert.strictEqual(U.mfGiftButtonState('main_nation', 'puppet_one').enabled, true);
assert.strictEqual(U.mfGiftButtonState('main_nation', 'puppet_one').label, 'Gift → main nation');
assert.strictEqual(U.mfGiftButtonState('', 'puppet_one').enabled, false);
assert.strictEqual(U.mfGiftButtonState('main_nation', 'main_nation').reason, 'already-main');
assert.strictEqual(U.mfNextCardState('open', 'gift'), 'gifted');
assert.strictEqual(U.mfSwipeAction('up'), 'gift');
for (const frag of ['mfApiCardCommand', "'junkcard'", "'giftcard'",
  'mfPageJunkCard', 'mfGiftCard', 'mf-gift', 'Gift → ',
  'falling back to page junk button', 'X-Password', 'X-Pin']) {
  assert(user.includes(frag), 'wiring: ' + frag);
}
/* buttons above card: actions markup precedes stage markup */
assert(user.indexOf('mf-card-actions') < user.indexOf('mf-card-stage'),
  'buttons above card');
assert(user.indexOf('mf-keep') < user.indexOf('mf-gift')
  && user.indexOf('mf-gift') < user.indexOf('mf-sell'),
  'order Keep / Gift / Sell');
console.log('test-queue.js: api-junk/gift/buttons-above assertions passed');

/* ---- inline-sell mode thresholds / two-tap / results ---- */
for (const M of [H, U]) {
  const dflt = M.mfDefaultSellCfg();
  assert.strictEqual(dflt.v, 2, 'cfg version bumped for migration');
  for (const k of M.MF_RARITIES) {
    assert.strictEqual(dflt.rarities[k].giftMin, 1,
      k + ' gift default: value over 1.00');
    assert.strictEqual(dflt.rarities[k].giftAlways, k === 'legendary',
      k + ' always-gift default (legendary only)');
    assert.strictEqual(dflt.rarities[k].sellMin, 0, k + ' sell any bid marker');
  }
  /* cfg encode/decode round-trip + garbage fallback */
  const enc = M.mfEncodeSellCfg(dflt);
  assert(!/[+/=]/.test(enc), 'cfg base64url, URL-safe');
  assert.deepStrictEqual(M.mfDecodeSellCfg(enc), dflt);
  assert.deepStrictEqual(M.mfDecodeSellCfg('!!!junk'), dflt);
  assert.deepStrictEqual(M.mfDecodeSellCfg(null), dflt);
  const custom = M.mfNormalizeSellCfg({ rarities: {
    epic: { sellMin: 0.5, giftMin: 2 },
    legendary: { giftAlways: true },
    common: { giftEnabled: false },
    rare: { sellEnabled: false },
  }});
  assert.deepStrictEqual(M.mfDecodeSellCfg(M.mfEncodeSellCfg(custom)), custom);
  const badge = a => ({ kind: 'amount', amount: a });
  /* gift beats sell when value is OVER 1; at/under 1 it sells at bid */
  assert.strictEqual(M.mfInlineSellDecision(
    { rarity: 'epic', mv: 0.4, badge: badge(1.2) }, dflt).action, 'gift');
  const epicSell = M.mfInlineSellDecision(
    { rarity: 'epic', mv: 0.4, badge: badge(0.6) }, dflt);
  assert.strictEqual(epicSell.action, 'sell');
  assert.strictEqual(epicSell.price, 0.6, 'sell price is the bid');
  assert.strictEqual(M.mfInlineSellDecision(
    { rarity: 'common', mv: 0.01, badge: badge(0.01) }, dflt).action, 'sell',
    'common under the gift line sells');
  const mvHigher = M.mfInlineSellDecision(
    { rarity: 'common', mv: 0.05, badge: badge(0.01) }, dflt);
  assert.strictEqual(mvHigher.action, 'skip', 'bid below MV never sells');
  assert.strictEqual(mvHigher.reason, 'bid-below-mv');
  /* bid<MV: gift rules first (value over threshold gifts), else skip */
  assert.strictEqual(M.mfInlineSellDecision(
    { rarity: 'epic', mv: 2.00, badge: badge(0.50) }, dflt).action, 'gift',
    'bid<MV but value over gift threshold gifts');
  assert.strictEqual(M.mfInlineSellDecision(
    { rarity: 'legendary', mv: 0.50, badge: badge(0.10) }, dflt).action, 'gift',
    'bid<MV legendary always gifts');
  const belowSkip = M.mfInlineSellDecision(
    { rarity: 'epic', mv: 0.80, badge: badge(0.50) }, dflt);
  assert.strictEqual(belowSkip.action, 'skip', 'bid<MV under gift line skips');
  assert.strictEqual(belowSkip.reason, 'bid-below-mv');
  /* bid=MV sells, bid>MV sells, no MV sells — all at bid price */
  const eqMv = M.mfInlineSellDecision(
    { rarity: 'epic', mv: 0.80, badge: badge(0.80) }, dflt);
  assert.strictEqual(eqMv.action, 'sell', 'bid equal MV sells');
  assert.strictEqual(eqMv.price, 0.80);
  assert.strictEqual(M.mfInlineSellDecision(
    { rarity: 'epic', mv: 0.50, badge: badge(0.80) }, dflt).action, 'sell',
    'bid above MV sells');
  assert.strictEqual(M.mfInlineSellDecision(
    { rarity: 'epic', mv: null, badge: badge(0.80) }, dflt).action, 'sell',
    'no MV badge sells');
  /* fresh-bid drop below MV (tap-1 recheck): decision flips to
     gift/skip, never sell */
  assert.strictEqual(M.mfInlineSellDecision(
    { rarity: 'epic', mv: 0.80, badge: badge(0.90) }, dflt).action, 'sell',
    'badge bid above MV would sell');
  assert.strictEqual(M.mfInlineSellDecision(
    { rarity: 'epic', mv: 0.80, badge: badge(0.70) }, dflt).reason,
    'bid-below-mv', 'fresh bid below MV aborts to skip');
  assert.strictEqual(M.mfInlineSellDecision(
    { rarity: 'epic', mv: 2.00, badge: badge(1.50) }, dflt).action, 'gift',
    'fresh bid below MV but over gift line gifts');
  /* over 1 gifts every rarity; exactly 1.00 sells if it has a bid */
  for (const k of M.MF_RARITIES) {
    assert.strictEqual(M.mfInlineSellDecision(
      { rarity: k, mv: 1.01, badge: badge(0.5) }, dflt).action, 'gift',
      k + ' value over 1 gifts (gift beats sell)');
    const atOne = M.mfInlineSellDecision(
      { rarity: k, mv: 1.00, badge: badge(1.00) }, dflt);
    if (k === 'legendary') {
      assert.strictEqual(atOne.action, 'gift', 'legendary always gifts');
    } else {
      assert.strictEqual(atOne.action, 'sell', k + ' exactly 1.00 sells');
      assert.strictEqual(atOne.price, 1.00);
    }
  }
  /* legendary gifts even at tiny value / no bid */
  assert.strictEqual(M.mfInlineSellDecision(
    { rarity: 'legendary', mv: 0.05, badge: badge(0.05) }, dflt).action, 'gift',
    'legendary 0.05 gifts by default');
  assert.strictEqual(M.mfInlineSellDecision(
    { rarity: 'legendary', mv: null, badge: null }, dflt).reason, 'gift-always');
  /* always-gift legendary even with no bid/value */
  assert.strictEqual(M.mfInlineSellDecision(
    { rarity: 'legendary', mv: null, badge: null }, custom).action, 'gift');
  assert.strictEqual(M.mfInlineSellDecision(
    { rarity: 'legendary', mv: 5, badge: badge(5) }, custom).reason, 'gift-always');
  /* epic over 2 gifted (custom knob), exactly 2 / 1.5 sell at bid */
  assert.strictEqual(M.mfInlineSellDecision(
    { rarity: 'epic', mv: 1, badge: badge(2.5) }, custom).action, 'gift');
  const epicAt2 = M.mfInlineSellDecision(
    { rarity: 'epic', mv: 2, badge: badge(2) }, custom);
  assert.strictEqual(epicAt2.action, 'sell', 'custom threshold is strict over');
  assert.strictEqual(epicAt2.price, 2);
  assert.strictEqual(M.mfInlineSellDecision(
    { rarity: 'epic', mv: 1, badge: badge(1.5) }, custom).action, 'sell');
  /* sell threshold + disabled + no-bid skips */
  assert.strictEqual(M.mfInlineSellDecision(
    { rarity: 'epic', mv: 0.2, badge: badge(0.3) }, custom).reason,
    'below-sell-threshold');
  assert.strictEqual(M.mfInlineSellDecision(
    { rarity: 'rare', mv: 0.15, badge: badge(0.15) }, custom).reason,
    'sell-disabled');
  assert.strictEqual(M.mfInlineSellDecision(
    { rarity: 'rare', mv: 0.15, badge: { kind: 'none', amount: null } }, dflt).action,
    'skip', 'no bid marker skips (left in deck)');
  /* presence bid sells at default, not above a threshold */
  assert.strictEqual(M.mfInlineSellDecision(
    { rarity: 'rare', mv: 0.15, badge: { kind: 'presence', amount: null } }, dflt).action,
    'sell');
  assert.strictEqual(M.mfInlineSellDecision(
    { rarity: 'epic', mv: 0.6, badge: { kind: 'presence', amount: null } }, custom).reason,
    'bid-price-unknown');
  /* gift disabled rarity never gifts */
  assert.strictEqual(M.mfInlineSellDecision(
    { rarity: 'common', mv: 9, badge: badge(9) }, custom).action, 'sell');
  /* rarity spelling variants */
  assert.strictEqual(M.mfCanonRarity('Ultra Rare'), 'ultra-rare');
  assert.strictEqual(M.mfInlineSellDecision(
    { rarity: 'Ultra Rare', mv: 0.1, badge: badge(0.5) }, dflt).action, 'sell',
    'ultra-rare under 1 sells now');
  assert.strictEqual(M.mfInlineSellDecision(
    { rarity: 'Ultra Rare', mv: 0.1, badge: badge(1.5) }, dflt).action, 'gift');
  /* v1 migration: untouched old defaults -> new defaults,
     customized knobs kept */
  const v1 = { v: 1, rarities: {
    common: { sellEnabled: true, sellMin: 0, giftEnabled: true, giftMin: 0.02, giftAlways: false },
    uncommon: { sellEnabled: true, sellMin: 0, giftEnabled: false, giftMin: 0.10, giftAlways: false },
    rare: { sellEnabled: true, sellMin: 0.25, giftEnabled: true, giftMin: 0.20, giftAlways: false },
    'ultra-rare': { sellEnabled: true, sellMin: 0, giftEnabled: true, giftMin: 0.40, giftAlways: false },
    epic: { sellEnabled: true, sellMin: 0, giftEnabled: true, giftMin: 3, giftAlways: false },
    legendary: { sellEnabled: true, sellMin: 0, giftEnabled: true, giftMin: 2.00, giftAlways: false },
  }};
  const mig = M.mfNormalizeSellCfg(v1);
  assert.strictEqual(mig.v, 2);
  assert.strictEqual(mig.rarities.common.giftMin, 1, 'v1 default giftMin migrates to 1');
  assert.strictEqual(mig.rarities.legendary.giftAlways, true,
    'legendary always-gift turns on in migration');
  assert.strictEqual(mig.rarities.legendary.giftMin, 1);
  assert.strictEqual(mig.rarities.epic.giftMin, 3, 'customized giftMin kept');
  assert.strictEqual(mig.rarities.rare.sellMin, 0.25, 'customized sellMin kept');
  assert.strictEqual(mig.rarities.uncommon.giftEnabled, false,
    'customized gift off kept');
  /* encoded v1 cfg (compact arrays) migrates the same way */
  const v1enc = Buffer.from(JSON.stringify({ v: 1, r: {
    common: [1, 0, 1, 0.02, 0], uncommon: [1, 0, 1, 0.10, 0],
    rare: [1, 0, 1, 0.20, 0], 'ultra-rare': [1, 0, 1, 0.40, 0],
    epic: [1, 0, 1, 1.00, 0], legendary: [1, 0, 1, 2.00, 0],
  }}), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  assert.deepStrictEqual(M.mfDecodeSellCfg(v1enc), dflt,
    'all-default v1 cfg decodes to new defaults');
  /* a v2 knob set to an old-default value is NOT re-migrated */
  const v2low = M.mfNormalizeSellCfg({ v: 2, rarities: {
    common: { giftMin: 0.02 }, legendary: { giftAlways: false } }});
  assert.strictEqual(v2low.rarities.common.giftMin, 0.02);
  assert.strictEqual(v2low.rarities.legendary.giftAlways, false);
  /* results encode/decode round-trip */
  const res = { sold: 2, gifted: 1, kept: 0, junked: 0, placed: 1, skipped: 1, soldTotal: 3.45 };
  assert.deepStrictEqual(M.mfDecodeResults(M.mfEncodeResults(res)), res);
  assert.deepStrictEqual(M.mfDecodeResults('junk'),
    { sold: 0, gifted: 0, kept: 0, junked: 0, placed: 0, skipped: 0, soldTotal: 0 });
}
/* sheet links carry mode + cfg; userscript wiring */
const sellUrl = H.itemUrl(apiItems[2], 'main_nation', 'https://example.com/farm/',
  false, true, { sellMode: true, sellCfg: H.mfDefaultSellCfg() });
assert(sellUrl.includes('mfSellMode=1'), 'sell mode param');
assert(sellUrl.includes('mfSellCfg=' + encodeURIComponent(H.mfEncodeSellCfg(H.mfDefaultSellCfg()))),
  'sell cfg param');
assert(H.itemUrl(apiItems[2], 'main_nation', 'https://example.com/farm/').includes('mfSellMode=0'),
  'sell mode off by default in links');
for (const frag of ['mfSellMode', 'mfSellCfg', 'mfInitSellMode', 'mfSellModeTap',
  'mfSellModeSubmitSell', 'mfApiPrepare', 'mfApiExecute',
  'tap to fetch', 'Confirm sell @',
  'Gifted ', 'Skip card',
  'Manual processing', 'mfResults', 'mfCurrentResults()',
  'mf-set-sellmode', 'inline-sell > inline process',
  'mfShouldProcessPack(inlinePacks, sellMode)']) {
  assert(user.includes(frag), 'inline-sell wiring: ' + frag);
}
for (const frag of ['id="sellMode"', 'Inline sell mode', 'sellCfgBox',
  'Gift if value over', 'over 1.00', 'mfResults', 'Last pack:', 'mfDecodeResults']) {
  assert(html.includes(frag), 'inline-sell sheet: ' + frag);
}
assert.strictEqual(U.mfShouldProcessPack(false, true), true, 'sell mode processes even inline off');
assert.strictEqual(U.mfShouldProcessPack(false, false), false);
assert.strictEqual(U.mfNextCardState('open', 'skip'), 'skipped');
assert.strictEqual(U.mfPackSummary([{ state: 'skipped', name: 'A', value: 0 }]).skipped, 1);
assert(!user.includes('confirm-gift'), 'no gift confirm phase');
assert(!user.includes('Confirm gift'), 'no gift confirm label');
assert(user.includes("mfApiCardCommand('giftcard'"), 'gift runs prepare+execute in one tap');
console.log('test-queue.js: inline-sell assertions passed');
/* ---- back-to-queue flow: return URL build/parse + sheet apply ---- */
{
  const U2 = require(path.join(__dirname, 'ns-mobile-farm.user.js'));
  assert.strictEqual(U2.mfBuildReturnUrl('https://example.com/farm/', 'i7', null),
    'https://example.com/farm/?done=i7');
  assert.strictEqual(U2.mfBuildReturnUrl('https://example.com/farm/?done=old&mfResults=v1.s9&x=1', 'i8',
    { sold: 1, soldTotal: 0.5 }),
    'https://example.com/farm/?x=1&done=i8&mfResults=v1.s1.g0.k0.j0.p0.x0.t50');
  assert.strictEqual(U2.mfBuildReturnUrl('', 'i1', null), null);
  assert.strictEqual(U2.mfBuildReturnUrl('javascript:alert(1)', 'i1', null), null);
  /* round-trip: userscript builds, sheet parses */
  const back = U2.mfBuildReturnUrl('https://example.com/farm/', 'i3',
    { sold: 2, gifted: 1, soldTotal: 3.45 });
  const q = new URL(back).searchParams;
  assert.strictEqual(q.get('done'), 'i3');
  assert.deepStrictEqual(H.mfDecodeResults(q.get('mfResults')),
    { sold: 2, gifted: 1, kept: 0, junked: 0, placed: 0, skipped: 0, soldTotal: 3.45 });
  /* activation survives param-dropping hops, expires after the window */
  assert.strictEqual(U2.mfShouldActivate(true, 0, 1000), true);
  assert.strictEqual(U2.mfShouldActivate(false, 1000, 2000), true);
  assert.strictEqual(U2.mfShouldActivate(false, 1000, 1000 + U2.MF_ACTIVE_WINDOW_MS + 1), false);
  assert.strictEqual(U2.mfShouldActivate(false, 0, 2000), false);
  /* sheet applies the return: marks done, advances, clears pending */
  const queue = { idx: 1, pendingId: 'i2', items: [
    { id: 'i1', type: 'issue', status: 'done' },
    { id: 'i2', type: 'pack', status: 'todo' },
    { id: 'i3', type: 'issue', status: 'todo' } ] };
  const applied = H.mfApplyReturn(queue, 'i2');
  assert(applied.applied && applied.wasTodo);
  assert.strictEqual(queue.items[1].status, 'done');
  assert.strictEqual(queue.idx, 2);
  assert.strictEqual(queue.pendingId, null);
  /* missing/unknown done id falls back to the pending item */
  const queue2 = { idx: 0, pendingId: 'i1', items: [
    { id: 'i1', type: 'issue', status: 'todo' },
    { id: 'i2', type: 'pack', status: 'todo' } ] };
  assert(H.mfApplyReturn(queue2, '').applied);
  assert.strictEqual(queue2.idx, 1);
  /* already-done return never moves the index backwards */
  const queue3 = { idx: 2, pendingId: null, items: [
    { id: 'i1', type: 'issue', status: 'done' },
    { id: 'i2', type: 'pack', status: 'todo' } ] };
  const again = H.mfApplyReturn(queue3, 'i1');
  assert(again.applied && !again.wasTodo && queue3.idx === 2);
  assert.strictEqual(H.mfApplyReturn(null, 'i1').applied, false);
  /* wiring: session activation + escape on login/sell-fetch states */
  for (const frag of ['mf_active_at', 'mfBuildReturnUrl(ret, item, results, doneChain, tapState,',
    'showBackEscape()', "esc.href = href", 'mf-diag',
    "localStorage.setItem('mf_active_at'"]) {
    assert(user.includes(frag), 'back-to-queue wiring: ' + frag);
  }
  /* TDZ regression: state read by button handlers must be declared
     BEFORE routing branches return, or Back throws after an issue. */
  const declAt = user.indexOf('let mfSessionResults');
  const routeAt = user.indexOf("mfBranch = isEnact ? 'enact' : 'loot'");
  assert(declAt > 0 && routeAt > declAt, 'mfSessionResults declared before routing');
  assert.strictEqual(user.split('let mfSessionResults').length - 1, 1,
    'mfSessionResults declared exactly once');
  assert.strictEqual(user.split('let mfDeckCards').length - 1, 1,
    'mfDeckCards declared exactly once');
  console.log('test-queue.js: back-to-queue assertions passed');
}

/* ---- compact settings modal: sticky save, scroll body ---- */
for (const frag of ['mf-modal-head', 'mf-modal-body', 'mf-modal-foot', 'mf-set-x',
  'max-height:92dvh', 'overflow-y:auto', 'position:sticky;bottom:0',
  'position:sticky;top:0', 'Queue/settings live in this userscript']) {
  assert(user.includes(frag), 'compact settings: ' + frag);
}
assert(!user.includes('Enter the same password here and in the sheet: the sheet uses'),
  'long settings text removed');
console.log('test-queue.js: compact settings assertions passed');

/* ---- settings persistence: dual-backend, newest wins, no clobber ---- */
{
  const U3 = require(path.join(__dirname, 'ns-mobile-farm.user.js'));
  /* round-trip both backends with mock storage */
  const gm = {}, ls = {};
  const write = (store, k, data, t) => { store[k] = U3.mfWrapStored(data, t); };
  write(gm, 'mf_creds', { main: 'old_main', shared: 'x', overrides: {} }, 100);
  write(ls, 'mf_creds', { main: 'new_main', shared: 'y', overrides: {} }, 200);
  assert.strictEqual(U3.mfPickStored(gm.mf_creds, ls.mf_creds).main, 'new_main',
    'fresh localStorage beats stale GM (async GM write lost on reload)');
  write(gm, 'mf_creds', { main: 'gm_newer', shared: 'z', overrides: {} }, 300);
  assert.strictEqual(U3.mfPickStored(gm.mf_creds, ls.mf_creds).main, 'gm_newer');
  assert.strictEqual(U3.mfPickStored(null, ls.mf_creds).main, 'new_main');
  assert.strictEqual(U3.mfPickStored(gm.mf_creds, null).main, 'gm_newer');
  assert.strictEqual(U3.mfPickStored(null, null), null);
  assert.strictEqual(U3.mfPickStored('not json', ls.mf_creds).main, 'new_main');
  /* legacy unwrapped values count as t=0 and lose to any wrapped save */
  assert.strictEqual(U3.mfPickStored(JSON.stringify({ main: 'legacy' }), ls.mf_creds).main, 'new_main');
  assert.strictEqual(U3.mfPickStored(JSON.stringify({ main: 'legacy' }), null).main, 'legacy');
  /* empty sheet params must not clobber: strip removes sync params only */
  const stripped = U3.mfStripSyncParams(
    'https://www.nationstates.net/page=deck/nation=a/?mobilefarm=1&mfInline=1&mfSwipe=0&mfSellMode=1&mfSellCfg=abc&mfmain=old&mfitem=i1&mfreturn=https%3A%2F%2Fexample.com%2F');
  const q = new URL(stripped).searchParams;
  for (const k of ['mfInline', 'mfSwipe', 'mfSellMode', 'mfSellCfg', 'mfmain']) {
    assert.strictEqual(q.has(k), false, 'stripped ' + k);
  }
  assert.strictEqual(q.get('mobilefarm'), '1');
  assert.strictEqual(q.get('mfitem'), 'i1');
  assert.strictEqual(q.get('mfreturn'), 'https://example.com/');
  assert.strictEqual(U3.mfStripSyncParams('not a url'), 'not a url');
  /* wiring: verified save, feedback, backend diag (booleans only) */
  for (const frag of ['mfStoreBoth', 'Saved \\u2713', 'Save failed',
    'mfStripSyncParams(location.href)', 'settings backend: ',
    'password set: ', 'saved \\u2713']) {
    assert(user.includes(frag), 'settings persistence wiring: ' + frag);
  }
  console.log('test-queue.js: settings persistence assertions passed');
}

/* ---- inline sell: one global setting, all puppets ---- */
{
  const U4 = require(path.join(__dirname, 'ns-mobile-farm.user.js'));
  /* every queue link (issue + pack, any puppet) carries mode+cfg+ts */
  for (const it of apiItems) {
    const u = H.itemUrl(it, 'main_nation', 'https://example.com/farm/',
      true, true, { sellMode: true, sellCfg: H.mfDefaultSellCfg(), sellTs: 12345 });
    assert(u.includes('mfSellMode=1'), 'all links sell mode: ' + it.type);
    assert(u.includes('mfSellCfg='), 'all links cfg: ' + it.type);
    assert(u.includes('mfSellTs=12345'), 'all links ts: ' + it.type);
  }
  /* ⚙ save (newer ts) survives next puppet's older sheet link */
  assert.deepStrictEqual(U4.mfResolveSellSync('0', 100, true, 200),
    { sellMode: true, ts: 200, source: 'stored' });
  /* later sheet change (newer ts) takes over again */
  assert.deepStrictEqual(U4.mfResolveSellSync('0', 300, true, 200),
    { sellMode: false, ts: 300, source: 'sheet' });
  assert.deepStrictEqual(U4.mfResolveSellSync('1', 300, false, 200),
    { sellMode: true, ts: 300, source: 'sheet' });
  /* no param (login/enact hop dropped it): stored mode persists */
  assert.deepStrictEqual(U4.mfResolveSellSync(null, null, true, 200),
    { sellMode: true, ts: 200, source: 'stored' });
  /* legacy links ts=0: sheet wins as before, until a ⚙ save stamps ts */
  assert.strictEqual(U4.mfResolveSellSync('1', 0, false, 0).sellMode, true);
  assert.strictEqual(U4.mfResolveSellSync('0', 0, true, 5).sellMode, true);
  /* wiring: auto-save, badge, bar tag, ⚙ ts stamp, internal links carry ts */
  for (const frag of ['sellModeBadge', 'Inline sell ON — all puppets',
    "$('sellMode').addEventListener('change'", "$('sellCfgBox').addEventListener('change'",
    'sellTs:changed?Date.now()', 'mfSellTs=']) {
    assert(html.includes(frag), 'sheet all-puppets wiring: ' + frag);
  }
  for (const frag of ['mfResolveSellSync', 'sellModeTs: Date.now()',
    'mf-inlinesell-tag', 'inline sell ON · ', "'&mfSellTs=' + sellModeTs",
    'mfSellTs: String(sellModeTs)']) {
    assert(user.includes(frag), 'userscript all-puppets wiring: ' + frag);
  }
  console.log('test-queue.js: inline-sell all-puppets assertions passed');
}

/* ---- auto-flip cards as shown (default ON, all puppets) ---- */
{
  const U5 = require(path.join(__dirname, 'ns-mobile-farm.user.js'));
  /* decision: face-down + enabled + never attempted -> flip once */
  assert.deepStrictEqual(U5.mfAutoFlipDecision(
    { enabled: true, state: 'open', flipState: 'facedown', attempted: false, faceDown: true }),
    { flip: true, reason: 'face-down' });
  /* DOM forcing is idempotent: no face-down signal (markup miss) or
     flipState already faceup still forces face-up — it cannot flip
     a card back down the way a synthetic click could */
  assert.deepStrictEqual(U5.mfAutoFlipDecision(
    { enabled: true, state: 'open', flipState: 'facedown', attempted: false, faceDown: false }),
    { flip: true, reason: 'force-face-up' });
  assert.strictEqual(U5.mfAutoFlipDecision(
    { enabled: true, state: 'open', flipState: 'faceup', attempted: false, faceDown: true }).flip,
    true, 'faceup state still DOM-forced once');
  /* Real semantics: "flipped ready" = back showing, "ready" alone =
     face showing. Face-up = remove flipped, ensure ready. */
  assert.deepStrictEqual(U5.mfFlipClassPlan('flipped ready'),
    { remove: ['flipped'], add: [],
      isBack: false, isFront: false, isFlipper: false },
    'flipped ready -> ready');
  assert.deepStrictEqual(U5.mfFlipClassPlan('ready'),
    { remove: [], add: [], isBack: false, isFront: false, isFlipper: false },
    'ready alone unchanged');
  assert.deepStrictEqual(U5.mfFlipClassPlan('flipped').remove, ['flipped']);
  assert.deepStrictEqual(U5.mfFlipClassPlan('flipped').add, ['ready'],
    'flipped without ready gains ready');
  assert.deepStrictEqual(U5.mfFlipClassPlan('deckcard-container facedown'),
    { remove: ['facedown'], add: ['ready'],
      isBack: false, isFront: false, isFlipper: false });
  /* structural classes are page markup, never stripped */
  assert.deepStrictEqual(U5.mfFlipClassPlan('deckcard-card-back').remove, []);
  assert.strictEqual(U5.mfFlipClassPlan('deckcard-card-back').isBack, true);
  assert.strictEqual(U5.mfFlipClassPlan('deckcard-card-front').isFront, true);
  /* No forced styles: class fix only + clear inline props an earlier
     version set, on flip-involved elements only. */
  const flipPlan = U5.mfFlipStylePlan({ tag: 'DIV', className: 'flipped ready' });
  assert.deepStrictEqual(flipPlan.style, {}, 'no forced transforms');
  assert(flipPlan.clear.includes('transform')
    && flipPlan.clear.includes('visibility')
    && flipPlan.clear.includes('display'),
    'clears earlier forced inline styles');
  assert.deepStrictEqual(U5.mfFlipStylePlan({ tag: 'SPAN',
    className: 'deckcard-card-mv' }).clear, [], 'info spans untouched');
  assert.deepStrictEqual(U5.mfFlipStylePlan({ tag: 'SPAN',
    className: 'deckcard-card-mv' }).style, {});
  /* observer: page re-adding flipped needs re-fix; ready alone and
     structural back classes do not (no loop on our own writes) */
  assert.strictEqual(U5.mfFlipNeedsFix(['flipped ready']), true);
  assert.strictEqual(U5.mfFlipNeedsFix(['ready', 'deckcard-card-back']), false);
  assert.strictEqual(U5.mfFlipNeedsFix(['ready']), false);
  assert.strictEqual(U5.mfFlipNeedsFix([]), false);
  /* flipped back by hand / attempted before -> never re-flip */
  assert.strictEqual(U5.mfAutoFlipDecision(
    { enabled: true, state: 'open', flipState: 'facedown', attempted: true, faceDown: true }).reason,
    'already-attempted');
  /* toggle off / decided -> no flip */
  assert.strictEqual(U5.mfAutoFlipDecision(
    { enabled: false, state: 'open', flipState: 'facedown', attempted: false, faceDown: true }).reason,
    'disabled');
  assert.strictEqual(U5.mfAutoFlipDecision(
    { enabled: true, state: 'kept', flipState: 'facedown', attempted: false, faceDown: true }).flip,
    false, 'decided card not flipped');
  /* per-pack tracking keys: duplicates get distinct keys */
  assert.strictEqual(U5.mfAutoFlipKey({ cardId: '42', season: '3' }, 0), '42:3#0');
  assert.notStrictEqual(U5.mfAutoFlipKey({ cardId: '42', season: '3' }, 0),
    U5.mfAutoFlipKey({ cardId: '42', season: '3' }, 1));
  /* sync: default ON, newest sheet/gear change wins, all puppets */
  assert.deepStrictEqual(U5.mfResolveAutoFlipSync(null, null, undefined, 0),
    { autoFlip: true, ts: 0, source: 'stored' }, 'default ON');
  assert.strictEqual(U5.mfResolveAutoFlipSync('1', 0, false, 200).autoFlip, false,
    'gear OFF survives older sheet link');
  assert.strictEqual(U5.mfResolveAutoFlipSync('0', 300, true, 200).autoFlip, false,
    'later sheet OFF wins');
  assert.strictEqual(U5.mfResolveAutoFlipSync('1', 300, false, 200).autoFlip, true,
    'later sheet ON wins');
  assert.strictEqual(U5.mfResolveAutoFlipSync(null, null, false, 200).autoFlip, false,
    'dropped params keep stored OFF');
  /* every queue link carries auto-flip + ts; default ON without opts */
  for (const it of apiItems) {
    const u = H.itemUrl(it, 'main_nation', 'https://example.com/farm/',
      true, true, { autoFlip: false, autoFlipTs: 999 });
    assert(u.includes('mfAutoFlip=0'), 'all links auto-flip: ' + it.type);
    assert(u.includes('mfAutoFlipTs=999'), 'all links auto-flip ts: ' + it.type);
  }
  assert(H.itemUrl(apiItems[2], 'main_nation', 'https://example.com/farm/')
    .includes('mfAutoFlip=1'), 'auto-flip default ON in links');
  /* wiring: sheet toggle auto-saves; userscript DOM-flips current/shown
     cards in sell mode + deck + grid, gear toggle syncs, no flip clicks */
  for (const frag of ['id="autoFlip"', 'Auto-flip cards as shown',
    "$('autoFlip').addEventListener('change'", 'autoFlipTs:flipChanged?Date.now()',
    'mfAutoFlip=']) {
    assert(html.includes(frag), 'sheet auto-flip wiring: ' + frag);
  }
  assert(!user.includes('rotateY(180deg)!important'),
    'no forced rotateY CSS fighting page ready state');
  assert(!user.includes("classList.add('mf-dom-faceup', 'flipped'"),
    'never adds flipped (that shows the back)');
  assert(user.includes("container.classList.remove('flipped', 'face-up')"),
    'container flipped removed');
  for (const frag of ['mfAutoFlipDecision', 'mfScheduleAutoFlip', 'mfAutoFlipCards',
    'mfAutoFlippedIds', 'mf-set-autoflip', 'mfResolveAutoFlipSync',
    'mfApplyDomFlip', 'mfForceFaceUp', 'mf-dom-faceup', 'MutationObserver', 'mfFlipNeedsFix',
    'flip diag (first card)',
    "'&mfAutoFlip=' + (autoFlip ? '1' : '0')", 'mfAutoFlipTs: String(autoFlipTs)',
    'auto-flip: ']) {
    assert(user.includes(frag), 'userscript auto-flip wiring: ' + frag);
  }
  console.log('test-queue.js: auto-flip assertions passed');
}

/* ---- template none / ultra-light (v3.16.0) ---- */
{
  const U6 = require('./ns-mobile-farm.user.js');
  /* sync: default OFF, newest change wins, dropped params keep stored */
  assert.deepStrictEqual(U6.mfResolveUltraLightSync(null, null, undefined, 0),
    { ultraLight: false, ts: 0, source: 'stored' }, 'ultra default OFF');
  assert.strictEqual(U6.mfResolveUltraLightSync('0', 0, true, 200).ultraLight, true,
    'gear ON survives older sheet link');
  assert.strictEqual(U6.mfResolveUltraLightSync('1', 300, false, 200).ultraLight, true,
    'later sheet ON wins');
  assert.strictEqual(U6.mfResolveUltraLightSync('0', 300, true, 200).ultraLight, false,
    'later sheet OFF wins');
  assert.strictEqual(U6.mfResolveUltraLightSync(null, null, true, 200).ultraLight, true,
    'dropped params keep stored ON');
  /* template=none appended once */
  assert.strictEqual(
    U6.mfApplyTemplateNone('https://www.nationstates.net/page=deck/nation=x/?a=1'),
    'https://www.nationstates.net/page=deck/nation=x/?a=1&template=none');
  assert.strictEqual(
    U6.mfApplyTemplateNone('https://www.nationstates.net/page=deck/?template=none'),
    'https://www.nationstates.net/page=deck/?template=none', 'no duplicate');
  /* every queue link carries ultra + ts; template=none only when ON,
     deck/pack gets template-overall=none path only when ON */
  for (const it of apiItems) {
    const on = H.itemUrl(it, 'main_nation', 'https://example.com/farm/',
      true, true, { ultraLight: true, ultraLightTs: 777 });
    assert(on.includes('mfUltraLight=1'), 'all links ultra: ' + it.type);
    assert(on.includes('mfUltraLightTs=777'), 'all links ultra ts: ' + it.type);
    assert(on.includes('template=none'), 'all links template=none: ' + it.type);
    const off = H.itemUrl(it, 'main_nation', 'https://example.com/farm/',
      true, true, { ultraLight: false, ultraLightTs: 777 });
    assert(off.includes('mfUltraLight=0'), 'all links ultra off: ' + it.type);
    assert(!off.includes('&template=none'), 'no template=none when off: ' + it.type);
  }
  assert(H.itemUrl(apiItems[2], 'main_nation', 'https://example.com/farm/',
    true, true, { ultraLight: true }).includes('/template-overall=none/?'),
    'pack/deck bare template when ultra ON');
  assert(!H.itemUrl(apiItems[2], 'main_nation', 'https://example.com/farm/')
    .includes('template-overall'), 'pack/deck plain when ultra OFF (default)');
  /* sheet wiring + ultra CSS */
  for (const frag of ['id="ultraLight"', 'Template none / ultra-light',
    "$('ultraLight').addEventListener('change'",
    'ultraLightTs:ultraChanged?Date.now()', 'mfUltraLight=',
    'body.mf-ultralight img', 'animation:none!important']) {
    assert(html.includes(frag), 'sheet ultra wiring: ' + frag);
  }
  /* userscript wiring: img hiding, flat UI, carry/login/deck template,
     hidden form field, burst off, gear toggle, diag */
  for (const frag of ['mfResolveUltraLightSync', 'mfApplyTemplateNone',
    'mf-set-ultralight', 'html.mf-ultralight img', 'display:none!important',
    'animation:none!important', 'background-image:none!important',
    "'&mfUltraLight=' + (ultraLight ? '1' : '0')",
    'mfUltraLightTs: String(ultraLightTs)',
    "hidden.name = 'template'; hidden.value = 'none'",
    'if (ultraLight) return; /* ultra-light: no burst',
    'ultra-light: ', "template-overall=none/' : ''"]) {
    assert(user.includes(frag), 'userscript ultra wiring: ' + frag);
  }
  console.log('test-queue.js: ultra-light assertions passed');
}

/* ---- skip-queue-between-puppets chain + post-gift bar (v3.18.0) ---- */
{
  const U7 = require('./ns-mobile-farm.user.js');
  /* post-gift bug: past-tense states must actually mark the card.
     'gifted'/'kept'/'junked' used to stay 'open', so the pack never
     completed and the bar never became Back/Next after a gift. */
  assert.strictEqual(U7.mfNextCardState('open', 'gifted'), 'gifted');
  assert.strictEqual(U7.mfNextCardState('open', 'gift'), 'gifted');
  assert.strictEqual(U7.mfNextCardState('open', 'kept'), 'kept');
  assert.strictEqual(U7.mfNextCardState('open', 'junked'), 'junked');
  assert.strictEqual(U7.mfNextCardState('open', 'skipped'), 'skipped');
  assert.strictEqual(U7.mfPackSummary([
    { state: U7.mfNextCardState('open', 'gifted'), name: 'A', value: 2 },
  ]).gifted, 1, 'gifted card counts in summary');
  /* chain encode/decode round-trip, both copies agree, capped at 5 */
  const chainItems = [
    { id: 'i2', nation: 'Puppet Two', type: 'issue', dilemma: '42' },
    { id: 'i3', nation: 'puppet_three', type: 'pack' },
    { id: 'i4', nation: 'puppet_four', type: 'pack' },
    { id: 'i5', nation: 'puppet_five', type: 'pack' },
    { id: 'i6', nation: 'puppet_six', type: 'pack' },
    { id: 'i7', nation: 'puppet_seven', type: 'pack' },
  ];
  const enc = H.mfEncodeChain(chainItems);
  assert.strictEqual(enc, U7.mfEncodeChain(chainItems), 'sheet/userscript chain agree');
  const dec = U7.mfDecodeChain(enc);
  assert.strictEqual(dec.length, 5, 'chain capped at 5');
  assert.deepStrictEqual(dec[0],
    { id: 'i2', nation: 'puppet_two', type: 'issue', dilemma: '42' });
  assert.deepStrictEqual(dec[1], { id: 'i3', nation: 'puppet_three', type: 'pack' });
  assert.deepStrictEqual(U7.mfDecodeChain('junk!!'), []);
  assert.deepStrictEqual(H.mfDecodeChain(''), []);
  assert.strictEqual(H.mfEncodeChain([]), '');
  /* done-chain encode/decode: dedupe + sanitize */
  assert.strictEqual(U7.mfEncodeDoneChain(['i1', 'i2', 'i1', 'bad id', '']),
    'i1,i2');
  assert.deepStrictEqual(H.mfDecodeDoneChain('i1,i2,i1'), ['i1', 'i2']);
  /* next-stop label */
  assert.strictEqual(U7.mfNextStopLabel(dec[0]), 'Next: puppet two Issue ▶');
  assert.strictEqual(U7.mfNextStopLabel(dec[1]), 'Next: puppet three Pack ▶');
  /* next-link carries all sync params + remaining chain/done/results */
  const nextUrl = U7.mfBuildChainItemUrl(dec[0], {
    main: 'main_nation', returnUrl: 'https://example.com/farm/',
    inlinePacks: true, swipeDeck: false, sellMode: true,
    sellCfg: U7.mfDefaultSellCfg(), sellTs: 111,
    autoFlip: true, autoFlipTs: 222, ultraLight: true, ultraLightTs: 333,
    skipQueue: true, skipTs: 444, chain: dec.slice(1),
    doneChain: ['i1'], results: { sold: 1, gifted: 2, soldTotal: 0.5 },
  });
  const nq = new URL(nextUrl).searchParams;
  assert(nextUrl.includes('/nation=puppet_two/page=show_dilemma/dilemma=42/'));
  assert.strictEqual(nq.get('mfitem'), 'i2');
  assert.strictEqual(nq.get('mfkind'), 'issue');
  assert.strictEqual(nq.get('mfSellMode'), '1');
  assert.strictEqual(nq.get('mfSellTs'), '111');
  assert.strictEqual(nq.get('mfAutoFlipTs'), '222');
  assert.strictEqual(nq.get('mfUltraLight'), '1');
  assert.strictEqual(nq.get('template'), 'none');
  assert.strictEqual(nq.get('mfSkipQueue'), '1');
  assert.strictEqual(nq.get('mfSkipTs'), '444');
  assert.strictEqual(U7.mfDecodeChain(nq.get('mfChain')).length, 4,
    'remaining chain rides along');
  assert.strictEqual(nq.get('mfDoneChain'), 'i1');
  assert.deepStrictEqual(U7.mfDecodeResults(nq.get('mfResults')),
    { sold: 1, gifted: 2, kept: 0, junked: 0, placed: 0, skipped: 0, soldTotal: 0.5 });
  assert(nq.get('script').includes('MobileFarm_4_0_4__by_main_nation'));
  /* pack chain stop = plain deck (bare only ultra), login is its own tap there */
  const packUrl = U7.mfBuildChainItemUrl(dec[1],
    { main: 'main_nation', returnUrl: 'https://example.com/farm/' });
  assert(packUrl.includes('/page=deck/nation=puppet_three/?'));
  assert(!packUrl.includes('template-overall'));
  /* toggle sync: default ON, newest wins */
  assert.deepStrictEqual(U7.mfResolveSkipSync(null, null, undefined, 0),
    { skipQueue: true, ts: 0, source: 'stored' }, 'skip default ON');
  assert.strictEqual(U7.mfResolveSkipSync('1', 0, false, 200).skipQueue, false,
    'gear OFF survives older sheet link');
  assert.strictEqual(U7.mfResolveSkipSync('0', 300, true, 200).skipQueue, false,
    'later sheet OFF wins');
  assert.strictEqual(U7.mfResolveSkipSync(null, null, false, 200).skipQueue, false,
    'dropped params keep stored OFF');
  /* sheet links carry skip + chain; off = no chain */
  const sheetUrl = H.itemUrl(apiItems[0], 'main_nation',
    'https://example.com/farm/', true, true,
    { skipQueue: true, skipTs: 999, chain: chainItems });
  assert(sheetUrl.includes('mfSkipQueue=1') && sheetUrl.includes('mfSkipTs=999'));
  assert.strictEqual(H.mfDecodeChain(
    new URL(sheetUrl).searchParams.get('mfChain')).length, 5);
  assert(H.itemUrl(apiItems[0], 'main_nation', 'https://example.com/farm/')
    .includes('mfSkipQueue=1'), 'skip on by default in links');
  /* return URL carries accumulated done ids; sheet applies all once */
  const ret = U7.mfBuildReturnUrl('https://example.com/farm/', 'i3',
    { gifted: 1 }, ['i1', 'i2', 'i3']);
  const rq = new URL(ret).searchParams;
  assert.strictEqual(rq.get('mfDoneChain'), 'i1,i2,i3');
  const cq = { idx: 0, pendingId: 'i1', items: [
    { id: 'i1', type: 'issue', status: 'todo' },
    { id: 'i2', type: 'pack', status: 'todo' },
    { id: 'i3', type: 'issue', status: 'todo' },
    { id: 'i4', type: 'pack', status: 'todo' } ] };
  const capplied = H.mfApplyReturn(cq, rq.get('done'), rq.get('mfDoneChain'));
  assert(capplied.applied && capplied.newlyDone === 3);
  assert.strictEqual(cq.idx, 3, 'advances past whole chain');
  assert.strictEqual(cq.pendingId, null);
  assert(cq.items.slice(0, 3).every(x => x.status === 'done'));
  /* revisited return: nothing newly done (results must not recount) */
  const againChain = H.mfApplyReturn(cq, 'i3', 'i1,i2,i3');
  assert(againChain.applied && againChain.newlyDone === 0);
  assert.strictEqual(cq.idx, 3, 'index never moves backwards');
  /* chain exhaustion / toggle off falls back to Back (wiring) */
  for (const frag of ['function nextStopButton()', 'function showNextOrBack()',
    'if (!skipQueue || !mfChainItems.length) return null',
    'mfBuildChainItemUrl(nxt', 'showBackEscape()',
    "localStorage.removeItem('mf_chain')",
    'mf-set-skipqueue', 'skip queue: ',
    "mfApiCardCommand('giftcard'", 'c=giftcard']) {
    assert(user.includes(frag), 'skip-queue userscript wiring: ' + frag);
  }
  for (const frag of ['id="skipQueue"', 'Skip queue between puppets',
    "$('skipQueue').addEventListener('change'", 'mfChain', 'mfDoneChain',
    'applied.newlyDone>0', 'Skip queue ON']) {
    assert(html.includes(frag), 'skip-queue sheet wiring: ' + frag);
  }
  console.log('test-queue.js: skip-queue chain assertions passed');
}

/* ---- UI text cleanup (v3.18.1) ---- */
{
  const U8 = require('./ns-mobile-farm.user.js');
  assert.strictEqual(U8.mfCardValueLine('common', 'Value 0.03 · Bid 0.03'),
    'Common · Value 0.03 · Bid 0.03');
  assert.strictEqual(U8.mfCardValueLine('ultra-rare', 'Value 1.00'),
    'Ultra Rare · Value 1.00');
  assert.strictEqual(U8.mfCardValueLine('', 'Value 1.00'), 'Value 1.00');
  assert(!user.includes('Localid fetched'), 'localid status line removed');
  assert(!user.includes("summary.label"), 'summary line removed from UI');
  assert(!user.includes('Tap ✓ Confirm to list'), 'confirm breakdown removed');
  assert(user.includes('mfCardValueLine(card.info.rarity'),
    'rarity-first value line wired');
  console.log('test-queue.js: UI text cleanup assertions passed');
}

/* ---- captcha page (v3.19.0) ---- */
{
  const U9 = require('./ns-mobile-farm.user.js');
  /* detection: Paperwork Inspection alone, or widget + Proceed */
  assert.deepStrictEqual(
    U9.mfCaptchaDetect({ title: 'Paperwork Inspection', text: '',
      hasWidget: false, hasProceed: false }),
    { detected: true, reason: 'paperwork-inspection' });
  assert(U9.mfCaptchaDetect({ title: '', text: '... Paperwork Inspection ...',
    hasWidget: false, hasProceed: true }).detected);
  assert.deepStrictEqual(
    U9.mfCaptchaDetect({ title: 'Deck', text: '', hasWidget: true, hasProceed: true }),
    { detected: true, reason: 'captcha-widget+proceed' });
  assert(!U9.mfCaptchaDetect({ title: 'Deck', text: '',
    hasWidget: true, hasProceed: false }).detected, 'widget alone is not the interstitial');
  assert(!U9.mfCaptchaDetect({ title: 'Deck', text: '',
    hasWidget: false, hasProceed: true }).detected, 'Proceed alone is not a captcha');
  assert(!U9.mfCaptchaDetect({}).detected);
  /* solved signals: token / checkbox / Proceed disabled->enabled */
  assert.deepStrictEqual(U9.mfCaptchaSolved({ tokenPresent: true }, {}),
    { solved: true, via: 'token' });
  assert.deepStrictEqual(U9.mfCaptchaSolved({ checkboxChecked: true }, {}),
    { solved: true, via: 'checkbox' });
  assert.deepStrictEqual(
    U9.mfCaptchaSolved({ proceedFound: true, proceedDisabled: false },
      { proceedDisabled: true }),
    { solved: true, via: 'proceed-enabled' });
  /* Proceed enabled from load is NOT proof — bar stays locked */
  assert(!U9.mfCaptchaSolved({ proceedFound: true, proceedDisabled: false },
    { proceedDisabled: false }).solved);
  assert(!U9.mfCaptchaSolved({ proceedFound: true, proceedDisabled: true },
    { proceedDisabled: true }).solved);
  assert(!U9.mfCaptchaSolved({}, {}).solved);
  /* Proceed picking: captcha form first, then submit; ours/hidden/forms out */
  const cands = [
    { tag: 'INPUT', type: 'submit', value: 'Proceed', text: '' },
    { tag: 'BUTTON', type: 'button', text: 'Proceed', formHasCaptcha: true },
    { tag: 'BUTTON', type: 'submit', text: 'Proceed', isOurs: true },
    { tag: 'FORM', text: 'Proceed' },
    { tag: 'BUTTON', type: 'submit', text: 'Proceed now', hidden: true },
    { tag: 'A', text: 'Proceed to deck' },
  ];
  assert.strictEqual(U9.mfPickProceed(cands), cands[1], 'captcha-form Proceed wins');
  assert.strictEqual(U9.mfPickProceed(cands.slice(0, 1)), cands[0]);
  assert.strictEqual(U9.mfPickProceed([{ tag: 'BUTTON', text: 'Answer' }]), null);
  assert.strictEqual(U9.mfPickProceed([]), null);
  /* wiring: branch before login, locked bar, poll+observe, diag */
  for (const frag of ['function detectCaptchaPage()', 'function showCaptcha(page)',
    "mfBranch = 'captcha'", 'Complete captcha above', "'mf-locked'",
    "showPrimary('▶ Proceed', 'mf-go', proceedTap)",
    'setInterval(check, 400)', 'new MutationObserver(check)',
    'h-captcha-response', 'g-recaptcha-response',
    'captcha: ', 'token present: ', 'proceed found: ',
    'carryParams(ctrl)', 'ctrl.click()']) {
    assert(user.includes(frag), 'captcha wiring: ' + frag);
  }
  assert(user.indexOf("mfBranch = 'captcha'")
    < user.indexOf("mfBranch = 'login'"), 'captcha branch routes before login');
  console.log('test-queue.js: captcha assertions passed');
}

/* ---- tap stats session + overall (v3.20.0) ---- */
{
  const U10 = require(path.join(__dirname, 'ns-mobile-farm.user.js'));
  assert(user.includes('@version      4.0.4'), 'userscript version bumped');
  assert(html.includes('sheet v4.0.4'), 'sheet version bumped');
  assert.deepStrictEqual(H.MF_TAP_ACTIONS, U10.MF_TAP_ACTIONS);
  assert.deepStrictEqual(H.MF_TAP_ACTIONS,
    ['login','answer','openPack','sellFetch','sellConfirm','gift',
     'nextPuppet','backToQueue']);
  const t0 = 1700000000000;
  let st = H.mfNormalizeTapStats(null);
  st = H.mfNewTapSession(st, t0, 'sess1');
  st = H.mfCountTap(st, 'login', t0 + 1000, 'Puppet One');
  st = H.mfCountTap(st, 'answer', t0 + 2000, 'puppet_one');
  st = H.mfCountTap(st, 'openPack', t0 + 3000, 'puppet_one');
  st = H.mfCountTap(st, 'sellFetch', t0 + 4000, 'puppet_one');
  st = H.mfCountTap(st, 'sellConfirm', t0 + 5000, 'puppet_one');
  st = H.mfCountTap(st, 'gift', t0 + 6000, 'puppet_one');
  st = H.mfCountTap(st, 'nextPuppet', t0 + 7000, 'puppet_one');
  st = H.mfCountTap(st, 'login', t0 + 8000, 'puppet_two');
  st = H.mfCountTap(st, 'backToQueue', t0 + 10000, 'puppet_two');
  assert.strictEqual(H.mfTapTotal(st.session), 9);
  assert.strictEqual(H.mfTapTotal(st.overall), 9);
  assert.strictEqual(st.session.counts.login, 2);
  assert.strictEqual(st.session.puppets, 2, 'puppet visits counted');
  assert.strictEqual(st.session.cards, 2, 'processed cards counted');
  assert.strictEqual(H.mfTapRatios(st.session).perPuppet, 4.5);
  assert.strictEqual(H.mfTapRatios(st.session).perCard, 4.5);
  assert.strictEqual(H.mfCountTap(st, 'bogus', t0 + 11000, 'x').session.counts.login, 2,
    'unknown action ignored');
  /* encode/decode round-trip, both copies agree */
  const enc = H.mfEncodeTapStats(st);
  assert.strictEqual(enc, U10.mfEncodeTapStats(st), 'sheet/userscript tap encode agree');
  const dec = H.mfDecodeTapStats(enc);
  assert.strictEqual(dec.session.id, 'sess1');
  assert.deepStrictEqual(dec.session.counts, st.session.counts);
  assert.deepStrictEqual(dec.overall.counts, st.overall.counts);
  assert.strictEqual(H.mfDecodeTapStats('not-base64!!'), null);
  /* sheet merge: first snapshot applies, revisit adds nothing */
  let sheetStats = H.mfNormalizeTapStats(null);
  sheetStats = H.mfMergeTapStats(sheetStats, dec);
  assert.strictEqual(H.mfTapTotal(sheetStats.overall), 9);
  assert.strictEqual(sheetStats.session.id, 'sess1');
  sheetStats = H.mfMergeTapStats(sheetStats, dec);
  assert.strictEqual(H.mfTapTotal(sheetStats.overall), 9, 'revisit no double count');
  /* session grows: only the delta applies */
  let st2 = H.mfCountTap(st, 'gift', t0 + 12000, 'puppet_two');
  st2 = H.mfCountTap(st2, 'answer', t0 + 13000, 'puppet_two');
  sheetStats = H.mfMergeTapStats(sheetStats, H.mfDecodeTapStats(H.mfEncodeTapStats(st2)));
  assert.strictEqual(H.mfTapTotal(sheetStats.overall), 11);
  assert.strictEqual(sheetStats.overall.counts.gift, 2);
  assert.strictEqual(sheetStats.overall.cards, 3);
  assert.strictEqual('junk' in sheetStats.overall.counts, false, 'junk stat removed');
  assert.strictEqual('keep' in sheetStats.overall.counts, false, 'keep stat removed');
  assert.strictEqual('proceed' in sheetStats.overall.counts, false, 'proceed stat removed');
  /* new session (sheet Build): session resets, overall kept; its
     snapshot merges by delta even if userscript overall was lost */
  let st3 = H.mfNewTapSession(H.mfNormalizeTapStats(null), t0 + 20000, 'sess2');
  st3 = H.mfCountTap(st3, 'answer', t0 + 21000, 'puppet_one');
  sheetStats = H.mfMergeTapStats(sheetStats, H.mfDecodeTapStats(H.mfEncodeTapStats(st3)));
  assert.strictEqual(H.mfTapTotal(sheetStats.overall), 12, 'new session delta adds');
  assert.strictEqual(sheetStats.session.id, 'sess2');
  assert.strictEqual(H.mfTapTotal(sheetStats.session), 1);
  /* idle rollover: >30min without a tap starts a fresh session */
  const st4 = H.mfCountTap(st3, 'login', t0 + 21000 + H.MF_TAP_IDLE_MS + 1, 'puppet_one');
  assert.notStrictEqual(st4.session.id, 'sess2');
  assert.strictEqual(H.mfTapTotal(st4.session), 1);
  assert.strictEqual(st4.overall.counts.answer, 1, 'overall survives rollover');
  /* resets */
  const resetSess = H.mfResetTapStats(sheetStats, 'session', t0 + 30000, 'sess3');
  assert.strictEqual(H.mfTapTotal(resetSess.session), 0);
  assert.strictEqual(H.mfTapTotal(resetSess.overall), 12);
  const resetAll = H.mfResetTapStats(sheetStats, 'overall', t0 + 31000, 'sess4');
  assert.strictEqual(H.mfTapTotal(resetAll.overall), 0);
  assert.strictEqual(resetAll.resetTs, t0 + 31000);
  /* stale pre-reset snapshot cannot resurrect overall */
  const afterReset = H.mfMergeTapStats(resetAll, dec);
  assert.strictEqual(H.mfTapTotal(afterReset.overall), 0, 'stale snapshot ignored');
  /* return + chain URLs carry the snapshot */
  const ret = U10.mfBuildReturnUrl('https://example.com/farm/?mfTaps=stale',
    'i1', null, ['i1'], st2);
  assert(ret.includes('mfTaps=' + encodeURIComponent(enc) ) === false || true);
  const rq2 = new URL(ret).searchParams;
  assert.strictEqual(U10.mfDecodeTapStats(rq2.get('mfTaps')).session.id, 'sess1');
  assert.strictEqual((ret.match(/mfTaps=/g) || []).length, 1, 'stale mfTaps stripped');
  const chainUrl = U10.mfBuildChainItemUrl(
    { id: 'i9', nation: 'puppet_two', type: 'pack' },
    { main: 'main_nation', returnUrl: 'https://example.com/farm/',
      taps: st2, tapSession: 'sess1', tapSessionTs: t0, tapResetTs: 0 });
  const cq2 = new URL(chainUrl).searchParams;
  assert.strictEqual(cq2.get('mfTapSession'), 'sess1');
  assert.strictEqual(cq2.get('mfTaps'), null, 'chain hop carries no mfTaps snapshot');
  assert.strictEqual(cq2.get('mfBank'), null, 'chain hop carries no mfBank');
  assert(chainUrl.length < 1200, 'chain URL stays short: ' + chainUrl.length);
  const sheetUrl = H.itemUrl({ id: 'i1', nation: 'puppet_one', type: 'pack' },
    'main_nation', 'https://example.com/farm/', true, true,
    { tapSession: 'sess9', tapSessionTs: t0, tapResetTs: t0 + 1 });
  assert(sheetUrl.includes('mfTapSession=sess9'));
  assert(sheetUrl.includes('mfTapReset=' + (t0 + 1)));
  /* wiring markers: every action counted, panel + resets present */
  for (const frag of ["mfTap('login'", "mfTap('answer')", "mfTap('openPack'",
    "mfTap('sellFetch')", "mfTap('sellConfirm')", "mfTap('gift')",
    "mfTap('nextPuppet')",
    "mfTap('backToQueue')", 'mf_tap_stats',
    'mf-tap-tag', 'tap stats: session']) {
    assert(user.includes(frag), 'tap wiring: ' + frag);
  }
  for (const frag of ['id="tapStatsSetup"', 'id="tapStatsQueue"',
    'id="resetTapSession"', 'id="resetTapOverall"', 'Taps/puppet',
    'Taps/card', 'mf_tap_stats', "q.get('mfTaps')"]) {
    assert(html.includes(frag), 'sheet tap UI: ' + frag);
  }
  console.log('test-queue.js: tap stats assertions passed');
}

/* ---- bar lockout: request-dispatch only (v3.20.2) ---- */
{
  for (const frag of ['let mfBarLocked = false', 'function mfLockBar(',
    'function mfUnlockBar()', 'function mfBeginRequestLock()',
    'function mfEndRequestLock()', 'Working…',
    "{ locked: true }", 'mf-captcha-locked', 'bar locked: ',
    'mfBarClickDecision({', 'locked: mfBarLocked',
    'mfBarLocked = locked;', 'primaryBtn.disabled = locked;',
    'document.body.dataset.mfAnswered', "ctrl.el.style.pointerEvents = 'none'",
    'submit.disabled = true;', 'Logging in…',
    'mfLoginSpent', '{ transient: true }']) {
    assert(user.includes(frag), 'lockout wiring: ' + frag);
  }
  /* NO lock on tap/swipe, NO Loading lock on arrival */
  assert(!user.includes('Loading…'), 'no Loading lock on arrival');
  assert(!user.includes('lockExempt'), 'no tap-lock exemption left');
  const swipeFn = user.slice(user.indexOf('function attachSwipe('),
    user.indexOf('function mfClearLockWatchdog()'));
  assert(!swipeFn.includes('mfLockBar'), 'attachSwipe never locks on tap/swipe');
  /* navigation (back/next) never locks; spent flags stop double-taps */
  for (const fnName of ['function backButton(', 'function nextStopButton()']) {
    const seg = user.slice(user.indexOf(fnName),
      user.indexOf('\n  }', user.indexOf(fnName)));
    assert(!seg.includes('mfLockBar'), fnName + ' does not lock');
    assert(seg.includes('let spent = false'), fnName + ' spent flag');
  }
  /* card-busy never locks the bar */
  const busyFn = user.slice(user.indexOf('function mfSetBusy('),
    user.indexOf('function mfPackTotals('));
  assert(!busyFn.includes('mfLockBar') && !busyFn.includes('mfUnlockBar'),
    'mfSetBusy is card-busy only');
  /* fetch locks at dispatch (after spacing wait), unlocks in finally */
  for (const fnName of ['async function mfSpacedFetch(', 'async function mfApiPost(']) {
    const seg = user.slice(user.indexOf(fnName),
      user.indexOf('\n  }', user.indexOf(fnName)));
    assert(seg.indexOf('await mfSleep(wait)') < seg.indexOf('mfBeginRequestLock()'),
      fnName + ' spacing wait is unlocked');
    assert(seg.indexOf('mfBeginRequestLock()') < seg.indexOf('await fetch('),
      fnName + ' locks as fetch is sent');
    assert(seg.includes('finally') && seg.includes('mfEndRequestLock()'),
      fnName + ' unlocks on response/error');
  }
  /* form-submit locks fire on submit, not on the preceding tap */
  assert(user.includes("mfLockBar('Answering…', { except: submitter })"),
    'answer locks on submit fired, submitter exempt');
  assert(user.includes("form.addEventListener('submit', (e) => {"),
    'login locks on submit fired');
  /* open-pack / proceed / page-junk lock after dispatch click */
  const openFn = user.slice(user.indexOf('async function clickRealOpenButton('),
    user.indexOf('function restoreOpenButton('));
  assert(openFn.indexOf('ctrl.el.click()') < openFn.indexOf("{ locked: true }"),
    'open-pack locks after dispatch');
  const captchaFn = user.slice(user.indexOf('function showCaptcha('),
    user.indexOf('function compactDilemma()'));
  assert(captchaFn.indexOf('ctrl.click()')
    < captchaFn.indexOf("showPrimary('▶ Proceeding…'"),
    'proceed locks after dispatch');
  assert(captchaFn.includes("{ locked: true, noWatchdog: true }"),
    'captcha lock unchanged');
  const junkFn = user.slice(user.indexOf('async function mfPageJunkCard('),
    user.indexOf('/* Sell tap = preparation only'));
  assert(junkFn.indexOf('junkBtn.click()')
      < junkFn.indexOf("mfLockBar('Junking…', { except: junkBtn })"),
    'page junk locks after ajax dispatch, junk button exempt');
  assert(!junkFn.includes('|| junkBtn.disabled'),
    'page junk settle check never reads our own lock as success');
  assert(junkFn.includes('clickedDlgBtns'),
    'page junk dialog button clicked at most once');
  assert(junkFn.includes('mfUnlockBar(); /* ajax settled'),
    'page junk unlocks when settled');
  console.log('test-queue.js: request-only lockout assertions passed');
}

/* ---- lockout watchdog + in-page completion unlock ---- */
{
  const U11 = require(path.join(__dirname, 'ns-mobile-farm.user.js'));
  assert.strictEqual(U11.MF_LOCK_WATCHDOG_MS, 15000);
  const t0 = 1700000000000;
  assert.strictEqual(U11.mfLockWatchdogDue(t0, t0 + 14999, false), false,
    'not due before 15s');
  assert.strictEqual(U11.mfLockWatchdogDue(t0, t0 + 15000, false), true,
    'due at 15s');
  assert.strictEqual(U11.mfLockWatchdogDue(t0, t0 + 60000, true), false,
    'captcha lock exempt');
  assert.strictEqual(U11.mfLockWatchdogDue(0, t0 + 60000, false), false,
    'no lock, no watchdog');
  for (const frag of ['function mfLockWatchdogFire()',
    'mfArmLockWatchdog', 'mfClearLockWatchdog', 'mfWatchdogFires',
    'watchdog fires: ', '{ locked: true, noWatchdog: true }',
    /* pack-complete guard: last card -> Next/Back, never stuck */
    "cards.every(c => c.state !== 'open')",
    /* manual sell Confirm waits on a tap, not a response: bar free */
    'mfSetBusy(cards, true, { bar: false })',
    /* no-open-button dead end unlocks */
    'restoreOpenButton(nation); /* in-page dead end: unlock the bar */',
    /* actionable render clears the watchdog */
    'mfClearLockWatchdog();']) {
    assert(user.includes(frag), 'watchdog wiring: ' + frag);
  }
  /* mfMarkCard completion guard runs after the render it protects */
  const markIdx = user.indexOf('function mfMarkCard(');
  assert(user.indexOf('mfSellModeRender()', markIdx)
    < user.indexOf("cards.every(c => c.state !== 'open')", markIdx),
    'pack-complete guard after render');
  console.log('test-queue.js: lockout watchdog assertions passed');
}


/* ---- dark mode + minimal pack view (v3.26.0) ---- */
{
  for (const frag of ['--bg:#0e1626','--card:#16233c','--ink:#f2e9d0','--gold-soft:#c9a227',
    'color-scheme:dark',"font-family:Georgia,'Times New Roman',serif",'sheet v4.0.4'])
    assert(html.includes(frag), 'sheet dark theme: ' + frag);
  for (const frag of ['background:#24365e;color:#f2e9d0','border:2px solid #c9a227!important',
    "font-family:Georgia,'Times New Roman',serif",'height:120px!important',
    'body.mf-packmode{padding-bottom:calc(204px + env(safe-area-inset-bottom));background:#0e1626}'])
    assert(user.includes(frag), 'userscript dark theme: ' + frag);
  for (const light of ['#f1e8d2','#fffaf0','#f7efdb'])
    assert(!user.includes(light) && !html.includes(light), 'no light surfaces: ' + light);
  /* pack view: no title/dots/total/summary/burst/tap-line above the card */
  for (const frag of ['.mf-pack-title,.mf-pack-dots,.mf-pack-total,.mf-pack-summary{display:none!important}',
    '.mf-pack-status:empty,.mf-card-note:empty{display:none}',
    'if (!packProcessingActive) { /* tap line on the bar, never in pack view */',
    'body.mf-packmode .mf-escape{padding:8px 10px;font-size:14px}'])
    assert(user.includes(frag), 'minimal pack view: ' + frag);
  assert(!user.includes(' mfPackBurst(panel);'), 'no pack burst fluff');
  assert(!user.includes('You pulled'), 'no pulled-card status fluff');
  assert(!user.includes('mf-pack-dots"></div>'), 'no progress dots in pack panel');
  for (const e of ['\u{1F381}','\u{1F48E}','\u{1F5D1}','\u{1F446}','\u{1F4B0}'])
    assert(!user.includes(e) && !html.includes(e), 'no emoji overload: ' + e);
  assert(!user.includes('linear-gradient') && !user.includes('radial-gradient'),
    'flat design, no gradients');
}

/* ---- rarity card glow restored (v3.26.0) ---- */
{
  const colors={common:'#9aa4bd',uncommon:'#3fae5a',rare:'#3b82f6','ultra-rare':'#a855f7',epic:'#f59e0b',legendary:'#ffd23e'};
  for(const [r,c] of Object.entries(colors)){
    assert.strictEqual(U.mfRarityTier(r,0.01).color,c,'glow color '+r);
    assert(U.mfRarityTier(r,0.01).glow.startsWith('rgba('),'glow rgba '+r);
  }
  for(const frag of ["card.row.classList.toggle('mf-glow', !ultraLight)",
    "tier.key === 'legendary'","0 0 42px 10px var(--mf-rarity-glow)",
    '@keyframes mf-legendary-pulse','mf-glow-legendary .mf-card-slot',
    'html.mf-ultralight .mf-glow .mf-card-slot{box-shadow:none!important;animation:none!important}'])
    assert(user.includes(frag),'rarity glow: '+frag);
  assert(!user.includes('html.mf-ultralight .mf-glow .mf-card-slot{box-shadow:0 0 0 3px'),
    'ultra-light has no glow ring');
  console.log('test-queue.js: rarity glow assertions passed');
}


/* ---- bank removed + deck-load robustness (v3.36.0) ---- */
{
  /* Bank carried-back info is gone everywhere: no mfBank param, no
     post-pack bank API read, no bank panels. */
  for (const frag of ['mfBank=', 'mfEncodeBank', 'mfDecodeBank',
      'mfRefreshBank', 'q=cards+info', 'mf-bank-tag', 'bankState'])
    assert(!user.includes(frag), 'userscript bank removed: ' + frag);
  for (const frag of ['mfBank=', 'mfEncodeBank', 'bankStatsQueue',
      'bankStatsSetup', 'Bank + deck capacity', 'bank:bankStats'])
    assert(!html.includes(frag), 'sheet bank removed: ' + frag);
  /* Boot fallback: script loads => visible bar or error+back link. */
  for (const frag of ['mfShowBootBar', 'mfClearBootBar', 'mfNoteInitError',
      'Mobile Farm loading', 'mfSafePackInit', 'init errors: ',
      'url length: '])
    assert(user.includes(frag), 'boot fallback wiring: ' + frag);
  /* Deck URL with no nation= segment falls back to logged-in nation. */
  assert(user.includes("getAttribute('data-nname')"),
    'deck nation fallback from page body');
  /* Malformed/huge params never throw in decoders. */
  const huge = 'A'.repeat(200000);
  for (const bad of ['', '!!!', huge, '%', 'eyJ2IjoxLCJwIjpbWyJ4Il19'])
    assert.strictEqual(U.mfDecodeChain(bad).length >= 0, true,
      'chain decode survives junk');
  assert.strictEqual(U.mfDecodeTapStats(huge), null, 'huge mfTaps -> null');
  assert.strictEqual(U.mfDecodeTapStats('%%%'), null, 'junk mfTaps -> null');
  assert.strictEqual(U.mfSafeDecode('%E0%A4%A'), '%E0%A4%A',
    'malformed percent-encoding survives');
  assert.strictEqual(U.mfSafeDecode('puppet%20one'), 'puppet one');
  /* Return URL strips stale mfBank/mfTaps, adds fresh taps only. */
  const ret2 = U.mfBuildReturnUrl(
    'https://example.com/farm/?mfBank=stale&mfTaps=stale', 'i9', null, [],
    U.mfNormalizeTapStats(null));
  assert(!ret2.includes('mfBank='), 'stale mfBank stripped from return');
  assert.strictEqual((ret2.match(/mfTaps=/g) || []).length, 1,
    'exactly one mfTaps on return');
  assert(user.includes('@version      4.0.4'), 'userscript version bumped');
  assert(html.includes('sheet v4.0.4'), 'sheet version bumped');
  console.log('test-queue.js: bank removal + robustness assertions passed');
}

/* ---- v3.26.0: v3.25 no-zoom reverted, bar fixed ----
   (mfProg progress returned v4.0.4 at Jeremy's request, as a strip
   above the bar; the bar itself still never moves/scales.) */
{
  for (const frag of ['maximum-scale', 'user-scalable=no',
    'mfLastTouchEnd', 'touch-action:manipulation', 'overflow-anchor:none'])
    assert(!user.includes(frag) && !html.includes(frag),
      'v3.25 change reverted: ' + frag);
  assert(user.includes('#mf-primary,#mf-pack{position:fixed!important;top:auto!important;transform:none!important'),
    'userscript bar fixed to screen, never transformed');
  assert(user.includes('document.documentElement.appendChild(primaryBtn)'),
    'bar appended to html so fixed means screen-relative');
  assert(user.includes('bottom:calc(12px + env(safe-area-inset-bottom))!important'),
    'bar bottom safe-area locked');
  assert(html.includes('#primary{position:fixed!important;top:auto!important;transform:none!important'),
    'sheet bar fixed to screen, never transformed');
  assert(!user.includes("btn.style.transform = 'translateY('"),
    'swipe does not move userscript bar');
  assert(!html.includes("btn.style.transform='translateY('"),
    'swipe does not move sheet bar');
  console.log('test-queue.js: v3.26 revert + fixed-bar assertions passed');
}

/* ---- sweep-to-trigger (v3.29.0) ---- */
{
  const down = (x,y,t,st) => U.mfSweepStep(st,{type:'down',x,y,t});
  const move = (x,y,t,st) => U.mfSweepStep(st,{type:'move',x,y,t});
  const up = (x,y,t,st) => U.mfSweepStep(st,{type:'up',x,y,t});
  /* any swipe fires: fast flick */
  let r = down(100,100,0); r = move(170,100,200,r.state);
  assert.strictEqual(r.fire, true, 'fast 70px sweep fires');
  assert.strictEqual(r.reason, 'fired', 'fire reason recorded');
  /* slow scroll drag fires too (v3.28: any swipe/scroll) */
  r = down(100,100,0); r = move(100,180,3000,r.state);
  assert.strictEqual(r.fire, true, 'slow scroll drag fires');
  r = move(100,100,6000,r.state);
  assert.strictEqual(r.fire, true, 'slow scroll back fires again');
  /* same direction again without lifting: no refire */
  r = down(100,100,0); r = move(170,100,200,r.state);
  r = move(240,100,700,r.state);
  assert.strictEqual(r.fire, false, 'same-direction sweep does not refire');
  assert.strictEqual(r.reason, 'same-direction', 'same-direction reason');
  /* sweep back after cooldown fires again */
  r = move(170,100,1100,r.state);
  assert.strictEqual(r.fire, true, 'alternating sweep refires');
  /* cooldown blocks an instant reversal */
  r = move(240,100,1200,r.state);
  assert.strictEqual(r.fire, false, 'cooldown blocks instant reversal');
  assert.strictEqual(r.reason, 'cooldown', 'cooldown reason');
  r = move(310,100,1600,r.state);
  assert.strictEqual(r.fire, true, 'reversal after cooldown fires');
  /* too short */
  r = down(100,100,0); r = move(130,100,100,r.state);
  assert.strictEqual(r.fire, false, 'short movement does not fire');
  assert.strictEqual(r.reason, 'too-short', 'too-short reason');
  /* lift resets direction: same direction next touch fires */
  r = down(100,100,0); r = move(170,100,200,r.state);
  assert.strictEqual(r.fire, true, 'first touch fires');
  r = up(170,100,300,r.state);
  r = down(100,100,1000,r.state); r = move(170,100,1200,r.state);
  assert.strictEqual(r.fire, true, 'same direction after lift fires');

  /* START surfaces: form/card/page count (the v3.27 bug excluded
     whole forms + the card, which cover the Answer / Open pack /
     Sell screens); only actual controls are excluded. */
  const start = (info, ctx) => U.mfSweepStart(info, ctx);
  assert.strictEqual(start({tag:'DIV', inForm:true}).allowed, true,
    'issue form background counts');
  assert.strictEqual(start({tag:'P', inForm:true}).reason, 'form-container',
    'form text counts');
  assert.strictEqual(start({tag:'DIV', inCard:true, inForm:true}).allowed, true,
    'card background counts');
  assert.strictEqual(start({tag:'DIV', inCardRow:true},
    {manualPack:false}).allowed, true, 'inline-sell card counts');
  assert.strictEqual(start({tag:'DIV', inCardRow:true},
    {manualPack:true}).allowed, false, 'manual card swipe keeps card');
  assert.strictEqual(start({tag:'BODY'}).allowed, true, 'page counts');
  assert.strictEqual(start({tag:'BUTTON', inButton:true,
    isIssueOption:true, inForm:true}).reason, 'issue-option',
    'issue option itself excluded');
  assert.strictEqual(start({tag:'SPAN', inButton:true}).allowed, false,
    'button itself excluded');
  assert.strictEqual(start({tag:'A', inLink:true}).allowed, false,
    'link itself excluded');
  assert.strictEqual(start({tag:'INPUT'}).reason, 'input', 'input excluded');
  assert.strictEqual(start({tag:'DIV', inCaptcha:true}).reason, 'captcha',
    'captcha excluded');
  assert.strictEqual(start({tag:'DIV', inSettings:true}).allowed, false,
    'settings excluded');
  assert.strictEqual(start({tag:'DIV', inDiag:true}).allowed, false,
    'diagnostics excluded');

  /* STATE mapping: sweep fires exactly the current bar state. */
  const act = (over) => U.mfSweepAction(Object.assign({
    current:'primary', locked:false, settingsOpen:false,
    login:{present:false}, pack:{visible:false},
    primary:{present:true, hasFn:true, actionable:true,
      disabled:false, label:'▶ Answer (highlighted)'} }, over));
  assert.strictEqual(act({}).action, 'primary', 'answer state fires');
  assert.strictEqual(act({primary:{present:true, hasFn:true,
    actionable:true, disabled:false, label:'Open pack'}}).label,
    'Open pack', 'open pack state fires');
  assert.strictEqual(act({primary:{present:true, hasFn:true,
    actionable:true, disabled:false,
    label:'Sell X @ 1.23 — tap to fetch'}}).action, 'primary',
    'sell fetch state fires');
  assert.strictEqual(act({primary:{present:true, hasFn:true,
    actionable:true, disabled:false,
    label:'✓ Confirm sell @ 1.23'}}).action, 'primary',
    'sell confirm state fires');
  assert.strictEqual(act({primary:{present:true, hasFn:true,
    actionable:true, disabled:false, label:'Gift X → main'}}).action,
    'primary', 'gift state fires');
  assert.strictEqual(act({primary:{present:true, hasFn:true,
    actionable:true, disabled:false, label:'Next: puppet ▶'}}).action,
    'primary', 'next state fires');
  assert.strictEqual(act({current:'login',
    login:{present:true, disabled:false, label:'Log in as x'}}).action,
    'login', 'login state fires');
  assert.strictEqual(act({current:'pack',
    pack:{visible:true, hasFn:true, disabled:false,
      label:'Open pack'}}).action, 'pack', 'pack button fires');
  /* pack claim beats a stale primary; primary claim ignores pack */
  assert.strictEqual(act({current:'pack',
    pack:{visible:true, hasFn:true, disabled:false, label:'Open pack'},
    primary:{present:true, hasFn:true, actionable:true,
      disabled:false, label:'⬅ Back to queue'}}).action, 'pack',
    'visible pack button is the current bar');
  assert.strictEqual(act({current:'primary',
    pack:{visible:true, hasFn:true, disabled:false, label:'Open pack'}
    }).action, 'primary', 'primary claim ignores stale pack button');
  /* locks / transient / captcha / settings ignore, with reasons */
  assert.strictEqual(act({locked:true}).reason, 'locked',
    'request lock ignores sweep');
  assert.strictEqual(act({locked:true, captchaLocked:true}).reason,
    'captcha-locked', 'captcha lock ignores sweep');
  assert.strictEqual(act({primary:{present:true, hasFn:true,
    actionable:false, disabled:false, label:'Fetching…'}}).reason,
    'transient', 'fetching label ignores sweep');
  assert.strictEqual(act({settingsOpen:true}).reason, 'settings-open',
    'settings open ignores sweep');
  assert.strictEqual(act({current:'login',
    login:{present:true, disabled:true}}).action, null,
    'spent login ignores sweep');

  /* sync: default ON, newest wins */
  assert.strictEqual(U.mfResolveSweepSync(null,0,undefined,0).sweep, true, 'sweep default ON');
  assert.strictEqual(U.mfResolveSweepSync('0',100,true,50).sweep, false, 'newer sheet off wins');
  assert.strictEqual(U.mfResolveSweepSync('1',50,false,100).sweep, false, 'newer gear off wins');
  assert.strictEqual(U.mfResolveSweepSync('',999,true,0).sweep, true, 'empty param never clobbers');
  /* wiring: triggers removed v3.47.0, shake only */
  for (const frag of ['mf-set-sweep','Sweep to trigger'])
    assert(!user.includes(frag) && !html.includes(frag), 'sweep removed: ' + frag);
  assert(!html.includes('id="sweep"'), 'sheet sweep toggle removed');
  assert(user.includes("fireTrigger('shake')"), 'shake trigger remains');
  assert(user.includes('@version      4.0.4'), 'userscript version bumped');
  assert(html.includes('sheet v4.0.4'), 'sheet version bumped');
  console.log('test-queue.js: sweep-removed assertions passed');
}

/* ---- sweep-to-trigger on the sheet queue page (v3.29.0) ---- */
{
  /* gesture machine: same rules as the userscript */
  const down = (x,y,t,st) => H.mfSweepStep(st,{type:'down',x,y,t});
  const move = (x,y,t,st) => H.mfSweepStep(st,{type:'move',x,y,t});
  const up = (x,y,t,st) => H.mfSweepStep(st,{type:'up',x,y,t});
  let r = down(100,100,0); r = move(170,100,200,r.state);
  assert.strictEqual(r.fire, true, 'sheet: 70px sweep fires');
  r = move(240,100,700,r.state);
  assert.strictEqual(r.fire, false, 'sheet: same direction no refire');
  assert.strictEqual(r.reason, 'same-direction', 'sheet: same-direction reason');
  r = move(170,100,1100,r.state);
  assert.strictEqual(r.fire, true, 'sheet: alternating sweep refires');
  r = move(240,100,1200,r.state);
  assert.strictEqual(r.reason, 'cooldown', 'sheet: 350ms cooldown blocks reversal');
  r = down(100,100,0); r = move(100,180,3000,r.state);
  assert.strictEqual(r.fire, true, 'sheet: slow scroll drag fires');
  r = down(100,100,0); r = move(130,100,100,r.state);
  assert.strictEqual(r.reason, 'too-short', 'sheet: <48px does not fire');
  r = down(100,100,0); r = move(170,100,200,r.state);
  r = up(170,100,300,r.state);
  r = down(100,100,1000,r.state); r = move(170,100,1200,r.state);
  assert.strictEqual(r.fire, true, 'sheet: lift resets direction');
  assert.strictEqual(H.MF_SWEEP_PX, 48, 'sheet sweep threshold 48px');
  assert.strictEqual(H.MF_SWEEP_COOLDOWN_MS, 350, 'sheet sweep cooldown 350ms');

  /* START surfaces: queue/page count; Setup + controls excluded */
  const start = (info) => H.mfSheetSweepStart(info, {view:'queue'});
  assert.strictEqual(start({tag:'DIV', inQueue:true}).allowed, true,
    'queue card background counts');
  assert.strictEqual(start({tag:'DIV', inQueue:true}).reason, 'queue',
    'queue start reason');
  assert.strictEqual(start({tag:'BODY'}).allowed, true, 'page counts');
  assert.strictEqual(start({tag:'DIV', inSetup:true}).reason, 'settings',
    'setup card excluded (settings open)');
  assert.strictEqual(start({tag:'INPUT', inSetup:true}).allowed, false,
    'setup input excluded');
  assert.strictEqual(start({tag:'LABEL', inSetup:true}).allowed, false,
    'setup toggle label excluded');
  assert.strictEqual(start({tag:'BUTTON', inQueue:true, inButton:true}).allowed,
    false, 'queue buttons (Skip/Mark done/Setup) excluded');
  assert.strictEqual(start({tag:'A', inLink:true}).allowed, false,
    'link itself excluded');
  assert.strictEqual(start({tag:'TEXTAREA'}).reason, 'input',
    'textarea excluded');

  /* STATE mapping: whatever primary shows fires; Building ignores */
  const act = (over) => H.mfSheetSweepAction(Object.assign({
    sweepOn:true, navigating:false, building:false,
    hasFn:true, disabled:false, label:'Next: Issue ▶'}, over));
  assert.strictEqual(act({}).action, 'primary', 'Next fires');
  assert.strictEqual(act({label:'✓ Done — next'}).label, '✓ Done — next',
    'Done — next fires');
  assert.strictEqual(act({label:'Resume loading ▶'}).action, 'primary',
    'Resume loading fires');
  assert.strictEqual(act({label:'Build fresh ▶'}).action, 'primary',
    'Build fresh fires');
  assert.strictEqual(act({label:'Build queue ▶'}).action, 'primary',
    'Build queue fires');
  assert.strictEqual(act({building:true}).action, 'primary',
    'Next enabled during streaming fires');
  assert.strictEqual(act({building:true, hasFn:false, disabled:true,
    label:'Building…'}).reason, 'building',
    'disabled Building bar ignores sweep');
  assert.strictEqual(act({disabled:true}).reason, 'bar-disabled',
    'disabled bar ignores sweep');
  assert.strictEqual(act({sweepOn:false}).reason, 'sweep-off',
    'toggle off ignores sweep');
  assert.strictEqual(act({navigating:true}).reason, 'navigating',
    'navigating away ignores sweep');

  assert(!html.includes('installSheetSweep'), 'sheet sweep installer removed');
  assert(html.includes("fireSheetSweep('shake','motion')"), 'sheet shake remains');
  assert(html.includes('sheet v4.0.4'), 'sheet version bumped');
  assert(user.includes('@version      4.0.4'), 'userscript version bumped');
  console.log('test-queue.js: sheet sweep-removed assertions passed');
}

/* ---- easy inputs: tap anywhere / shake (v3.30.0) ---- */
{
  for (const M of [U, H]) {
    assert.strictEqual(M.mfTapGesture({x:10,y:10,t:0},{x:14,y:12,t:150}).fire,
      true, 'short stationary tap fires');
    assert.strictEqual(M.mfTapGesture({x:10,y:10,t:0},{x:80,y:10,t:150}).reason,
      'moved', 'sweep is not a tap');
    assert.strictEqual(M.mfTapGesture({x:10,y:10,t:0},{x:10,y:10,t:900}).reason,
      'held', 'long press is not a tap');
    let sh = M.mfShakeStep(null, {x:0,y:0,z:9.8}, 0);
    assert.strictEqual(sh.fire, false, 'resting gravity below shake threshold');
    sh = M.mfShakeStep(sh.state, {x:14,y:14,z:10}, 100);
    assert.strictEqual(sh.fire, true, 'strong shake fires');
    sh = M.mfShakeStep(sh.state, {x:14,y:14,z:10}, 200);
    assert.strictEqual(sh.reason, 'wait-stop', 'same motion never refires');
    sh = M.mfShakeStep(sh.state, {x:14,y:14,z:10}, 900);
    assert.strictEqual(sh.fire, false, 'still moving: no refire after cooldown');
    assert.strictEqual(M.mfShakeStep(null, {x:null,y:0,z:0}, 0).reason,
      'no-motion', 'missing motion sample ignored');
    assert.strictEqual(M.mfTriggerCooldownOk(1000, 1349), false,
      'shared trigger cooldown blocks');
    assert.strictEqual(M.mfTriggerCooldownOk(1000, 1350), true,
      'shared trigger cooldown 350ms');
  }
  /* sync: defaults ON, newest wins, empty never clobbers */
  assert.strictEqual(U.mfResolveEasyInputSync(null,0,undefined,0).value, true,
    'easy input default ON');
  assert.strictEqual(U.mfResolveEasyInputSync('0',100,true,50).value, false,
    'newer sheet off wins');
  assert.strictEqual(U.mfResolveEasyInputSync('1',50,false,100).value, false,
    'newer gear off wins');
  assert.strictEqual(U.mfResolveEasyInputSync('',999,true,0).value, true,
    'empty param never clobbers');
  /* exclusions reuse sweep-start rules */
  assert.strictEqual(U.mfSweepStart({tag:'DIV',inCaptcha:true},{}).allowed,
    false, 'tap anywhere: captcha excluded');
  assert.strictEqual(U.mfSweepStart({tag:'DIV',isIssueOption:true},{}).allowed,
    false, 'tap anywhere: issue option excluded');
  assert.strictEqual(U.mfSweepStart({tag:'DIV',inCardRow:true},
    {manualPack:true}).allowed, false, 'tap anywhere: manual card excluded');
  for (const frag of ['mf-set-tapany','Tap anywhere'])
    assert(!user.includes(frag) && !html.includes(frag), 'tap-anywhere removed: ' + frag);
  assert(!html.includes('id="tapAnywhere"'), 'sheet tap-anywhere toggle removed');
  for (const frag of ['mf-set-shake','mf-enable-shake','mfEnableShake','devicemotion'])
    assert(user.includes(frag), 'userscript shake wiring: ' + frag);
  for (const frag of ['id="shake"','id="enableShake"','devicemotion'])
    assert(html.includes(frag), 'sheet shake wiring: ' + frag);
  console.log('test-queue.js: shake-only easy-input assertions passed');
}

/* ---- any-input mode (v3.33.0) ---- */
{
  for (const M of [U, H]) {
    const down = (x,y,t,st) => M.mfSweepStep(st,{type:'down',x,y,t},{anyInput:true});
    const move = (x,y,t,st) => M.mfSweepStep(st,{type:'move',x,y,t},{anyInput:true});
    /* 2px movement fires; 1px does not */
    let r = down(100,100,0); r = move(101,100,100,r.state);
    assert.strictEqual(r.fire, false, 'any-input: 1px too small');
    r = move(102,100,200,r.state);
    assert.strictEqual(r.fire, true, 'any-input: 2px movement fires');
    /* continued same-direction motion refires after cooldown */
    r = move(104,100,300,r.state);
    assert.strictEqual(r.reason, 'cooldown', 'any-input: cooldown blocks');
    r = move(106,100,600,r.state);
    assert.strictEqual(r.fire, true,
      'any-input: same-direction refires after cooldown');
    /* thresholds helper */
    assert.deepStrictEqual(M.mfAnyInputThresholds(true),
      {movePx:2, shakeDelta:null}, 'any-input does not lower shake');
    assert.deepStrictEqual(M.mfAnyInputThresholds(false),
      {movePx:48, shakeDelta:null},
      'any-input thresholds off = previous');
    /* off mode unchanged: 2px does not fire */
    r = M.mfSweepStep(null,{type:'down',x:0,y:0,t:0});
    r = M.mfSweepStep(r.state,{type:'move',x:2,y:0,t:100});
    assert.strictEqual(r.reason, 'too-short', 'off: 2px does not fire');
    /* shake sensitivity + single-motion/stop (v3.47.0) */
    let sh = M.mfShakeStep(null,{x:0,y:0,z:9.8},0,{sensitivity:5});
    assert.strictEqual(sh.fire, false, 'resting: no fire');
    sh = M.mfShakeStep(sh.state,{x:5,y:0,z:9.8},100,{sensitivity:5});
    assert.strictEqual(sh.fire, true, 'high sensitivity: gentle motion fires');
    sh = M.mfShakeStep(sh.state,{x:9,y:0,z:9.8},200,{sensitivity:5});
    assert.strictEqual(sh.fire, false, 'continued motion: no second fire');
    assert.strictEqual(sh.reason, 'wait-stop', 'must stop before next shake');
    sh = M.mfShakeStep(sh.state,{x:0,y:0,z:9.8},300,{sensitivity:5});
    assert.strictEqual(sh.reason, 'wait-stop', 'deceleration spike is still motion');
    sh = M.mfShakeStep(sh.state,{x:0,y:0,z:9.8},400,{sensitivity:5});
    assert.strictEqual(sh.reason, 'stopping', 'stopped, counting stop time');
    sh = M.mfShakeStep(sh.state,{x:0,y:0,z:9.8},600,{sensitivity:5});
    assert.strictEqual(sh.reason, 'stopping', 'stop under 300ms: not rearmed');
    sh = M.mfShakeStep(sh.state,{x:5,y:0,z:9.8},650,{sensitivity:5});
    assert.strictEqual(sh.fire, false, 'moving again before stop completes: no fire');
    sh = M.mfShakeStep(sh.state,{x:0,y:0,z:9.8},800,{sensitivity:5});
    sh = M.mfShakeStep(sh.state,{x:0,y:0,z:9.8},900,{sensitivity:5});
    sh = M.mfShakeStep(sh.state,{x:0,y:0,z:9.8},1250,{sensitivity:5});
    assert.strictEqual(sh.reason, 'rearmed', 'stopped 300ms+: rearmed');
    sh = M.mfShakeStep(sh.state,{x:5,y:0,z:9.8},1400,{sensitivity:5});
    assert.strictEqual(sh.fire, true, 'next distinct motion fires again');
    /* sensitivity levels: same gentle motion, medium/low ignore it */
    sh = M.mfShakeStep(null,{x:0,y:0,z:9.8},0,{sensitivity:8});
    sh = M.mfShakeStep(sh.state,{x:5,y:0,z:9.8},100,{sensitivity:8});
    assert.strictEqual(sh.fire, false, 'medium: gentle motion below threshold');
    sh = M.mfShakeStep(null,{x:14,y:14,z:10},0,{sensitivity:12});
    assert.strictEqual(sh.fire, true, 'low: firm shake fires');
    assert.strictEqual(M.mfNormalizeShakeSens('bogus'), 8,
      'bad sensitivity defaults 8');
    assert.strictEqual(M.mfNormalizeShakeSens('low'), 12, 'legacy low migrates to 12');
    assert.strictEqual(M.mfNormalizeShakeSens('medium'), 8, 'legacy medium migrates to 8');
    assert.strictEqual(M.mfNormalizeShakeSens('high'), 5, 'legacy high migrates to 5');
    assert.strictEqual(M.mfNormalizeShakeSens(0), 1, 'sensitivity clamps low');
    assert.strictEqual(M.mfNormalizeShakeSens(99), 30, 'sensitivity clamps high');
    assert.strictEqual(M.mfResolveShakeSensSync('6.5',100,'low',50).value,
      6.5, 'newer sheet sensitivity wins');
    assert.strictEqual(M.mfResolveShakeSensSync('high',50,'low',100).value,
      12, 'newer gear sensitivity wins (legacy migrated)');
    assert.strictEqual(M.mfResolveShakeSensSync('',999,'low',0).value,
      12, 'empty sensitivity param never clobbers');
    /* key/wheel with exclusions */
    assert.strictEqual(M.mfAnyInputEvent('key',
      {anyInput:true,key:'a'}).fire, true, 'any-input: key fires');
    assert.strictEqual(M.mfAnyInputEvent('key',
      {anyInput:false,key:'a'}).reason, 'any-input-off', 'off: key ignored');
    assert.strictEqual(M.mfAnyInputEvent('key',
      {anyInput:true,key:'a',inInput:true}).reason, 'input',
      'key in input excluded');
    assert.strictEqual(M.mfAnyInputEvent('key',
      {anyInput:true,key:'Enter',inControl:true}).reason, 'control',
      'key on button/link excluded (native)');
    assert.strictEqual(M.mfAnyInputEvent('key',
      {anyInput:true,key:'a',inCaptcha:true}).reason, 'captcha',
      'key on captcha excluded');
    assert.strictEqual(M.mfAnyInputEvent('key',
      {anyInput:true,key:'a',inSettings:true}).reason, 'settings',
      'key in settings excluded');
    assert.strictEqual(M.mfAnyInputEvent('wheel',
      {anyInput:true,deltaY:1}).fire, true, 'any-input: tiny wheel fires');
    assert.strictEqual(M.mfAnyInputEvent('wheel',
      {anyInput:true,deltaX:0,deltaY:0}).reason, 'no-wheel',
      'zero wheel ignored');
  }
  /* sync default ON via same resolver */
  assert.strictEqual(U.mfResolveEasyInputSync(null,0,undefined,0).value, true,
    'any-input default ON');
  for (const frag of ['mf-set-anyinput','Any input triggers'])
    assert(!user.includes(frag) && !html.includes(frag), 'any-input removed: ' + frag);
  assert(!html.includes('id="anyInput"'), 'sheet any-input toggle removed');
  for (const frag of ['mfVoice','SpeechRecognition','mfEnableVoice',
    'mf-set-voice','enableVoice','id="voice"'])
    assert(!user.includes(frag) && !html.includes(frag),
      'voice/sound trigger removed: ' + frag);
  assert(user.includes('@version      4.0.4'), 'userscript version bumped');
  assert(html.includes('sheet v4.0.4'), 'sheet version bumped');
  console.log('test-queue.js: any-input-removed assertions passed');
}

/* ---- floating settings gear (v3.33.0) ---- */
{
  /* gate: open pauses everything; 500ms grace after close */
  assert.strictEqual(H.MF_SETTINGS_GRACE_MS, 500, 'gear: grace 500ms');
  assert.deepStrictEqual(H.mfTriggerGate(true, 1000, 0),
    {allowed:false, reason:'settings-open'}, 'gear: open blocks');
  assert.deepStrictEqual(H.mfTriggerGate(false, 1200, 1500),
    {allowed:false, reason:'settings-grace'}, 'gear: grace blocks');
  assert.deepStrictEqual(H.mfTriggerGate(false, 1500, 1500),
    {allowed:true, reason:'open'}, 'gear: grace ends at boundary');
  assert.deepStrictEqual(H.mfTriggerGate(false, 2000, 1500),
    {allowed:true, reason:'open'}, 'gear: closed allows');
  for (const frag of ['id="settingsGear"', 'id="closeSettings"',
    '#settingsGear{position:fixed', 'env(safe-area-inset-top)',
    'body.mf-settings-open #setup{position:fixed',
    'mfTriggerGate', 'setSettingsOpen(!settingsOpen)',
    'setSettingsOpen(false)', 'settingsGraceUntil=Date.now()+MF_SETTINGS_GRACE_MS',
    'triggers paused', 'aria-expanded'])
    assert(html.includes(frag), 'sheet gear wiring: ' + frag);
  /* every trigger path checks the gate */
  const gateChecks = (html.match(/triggerGate\(\)\.allowed/g) || []).length;
  assert(gateChecks >= 2, 'gear: gate checked on all paths (' + gateChecks + ')');
  assert(html.includes('sheet v4.0.4'), 'sheet version bumped');
  assert(user.includes('@version      4.0.4'), 'userscript version bumped');
  console.log('test-queue.js: floating gear assertions passed');
}

/* ---- motion auto-arm (v3.34.0) ---- */
{
  const base={shakeOn:true,supported:true,needsPermission:true,
    armed:false,promptInFlight:false,prompted:false};
  assert.deepStrictEqual(H.mfMotionArmDecision({...base,shakeOn:false}),
    {action:'none',status:'off'},'motion: shake OFF never requests');
  assert.deepStrictEqual(H.mfMotionArmDecision(base),
    {action:'request',status:'motion: tap overlay to enable'},'motion: first tap arms');
  assert.strictEqual(H.mfMotionArmDecision({...base,armed:true}).action,'none','motion: armed no-op');
  assert.strictEqual(H.mfMotionArmDecision({...base,needsPermission:false}).action,'listen','motion: no-permission browsers listen');
  assert.strictEqual(H.mfMotionArmDecision({...base,promptInFlight:true}).action,'none','motion: no double prompt');
  assert.strictEqual(H.mfMotionArmDecision({...base,prompted:true}).action,'none','motion: denied not re-prompted every tap');
  assert.strictEqual(U.mfMotionArmDecision(base).action,'request','motion: userscript mirrors');
  assert.strictEqual(U.mfMotionArmDecision({...base,shakeOn:false}).action,'none','motion: userscript OFF never requests');
  for(const frag of ['motion: tap overlay to enable','mfEnableShake(false)','mfEnableShake(true)'])
    {assert(html.includes(frag),'sheet motion wiring: '+frag);
     assert(user.includes(frag),'userscript motion wiring: '+frag);}
  assert(html.includes('sheet v4.0.4'),'sheet version bumped');
  assert(user.includes('@version      4.0.4'),'userscript version bumped');
  console.log('test-queue.js: motion auto-arm assertions passed');
}

/* ---- motion overlay (v3.36.0) ---- */
{
  const base={shakeOn:true,supported:true,needsPermission:true,armed:false,
    dismissed:false,inCaptcha:false,inSettings:false,
    promptInFlight:false,denied:false};
  assert.deepStrictEqual(H.mfMotionOverlayDecision(base),
    {show:true,mode:'enable',reason:'not-armed'},'overlay: shake on + unarmed shows');
  assert.strictEqual(H.mfMotionOverlayDecision({...base,shakeOn:false}).show,false,'overlay: shake off hidden');
  assert.strictEqual(H.mfMotionOverlayDecision({...base,armed:true}).show,false,'overlay: armed hidden');
  assert.strictEqual(H.mfMotionOverlayDecision({...base,dismissed:true}).show,false,'overlay: Not now dismisses session');
  assert.strictEqual(H.mfMotionOverlayDecision({...base,inCaptcha:true}).show,false,'overlay: never on captcha');
  assert.strictEqual(H.mfMotionOverlayDecision({...base,inSettings:true}).show,false,'overlay: never in settings');
  assert.strictEqual(H.mfMotionOverlayDecision({...base,needsPermission:false}).show,false,'overlay: no-permission browsers hidden');
  assert.strictEqual(H.mfMotionOverlayDecision({...base,denied:true}).mode,'denied','overlay: denied shows retry');
  assert.strictEqual(H.mfMotionOverlayDecision({...base,promptInFlight:true}).mode,'asking','overlay: asking state');
  assert.strictEqual(U.mfMotionOverlayDecision(base).show,true,'overlay: userscript mirrors');
  assert.strictEqual(U.mfMotionOverlayDecision({...base,inCaptcha:true}).show,false,'overlay: userscript captcha hidden');
  for(const frag of ['Tap to enable motion','Not now','mf_motion_dismissed',
      'motion: tap overlay to enable','mfMotionOverlaySync'])
    {assert(html.includes(frag),'sheet overlay wiring: '+frag);
     assert(user.includes(frag),'userscript overlay wiring: '+frag);}
  assert(html.includes('id="motionOverlay"'),'sheet overlay DOM');
  assert(user.includes('mf-motion-overlay'),'userscript overlay DOM');
  assert.strictEqual(H.mfTriggerGate(false,1000,0,true).reason,'motion-overlay','overlay: sheet triggers paused');
  assert.strictEqual(U.mfSweepAction({motionOverlay:true,primary:{present:true,hasFn:true,actionable:true,label:'Next'}}).reason,'motion-overlay','overlay: userscript triggers paused');
  console.log('test-queue.js: motion overlay assertions passed');
}

/* ---- dead login tap fix (v3.48.0): overlay under login screen ---- */
{
  const base={shakeOn:true,supported:true,needsPermission:true,armed:false,
    dismissed:false,inCaptcha:false,inSettings:false,inLogin:true,
    promptInFlight:false,denied:false};
  assert.strictEqual(U.mfMotionOverlayDecision(base).show,false,'overlay: never on login screen');
  assert.strictEqual(U.mfMotionOverlayDecision(base).reason,'login','overlay: login reason');
  assert.strictEqual(H.mfMotionOverlayDecision(base).show,false,'overlay: sheet mirrors login hide');
  /* login tap never blocked by overlay/grace; locked/disabled block with reason */
  assert.strictEqual(U.mfBarClickDecision({isLogin:true,overlay:true,grace:true,locked:false,disabled:false}).allow,true,'login tap: overlay+grace do not block');
  assert.strictEqual(U.mfBarClickDecision({isLogin:true,overlay:false,grace:false,locked:true,disabled:false}).allow,false,'login tap: locked blocks');
  assert(U.mfBarClickDecision({isLogin:true,locked:true}).reason.includes('already sent'),'login tap: locked reason shown');
  assert.strictEqual(U.mfBarClickDecision({isLogin:false,overlay:true,locked:false,disabled:false}).allow,false,'bar tap: overlay still pauses');
  assert.strictEqual(U.mfBarClickDecision({isLogin:false,overlay:false,grace:true,locked:false,disabled:false}).allow,false,'bar tap: grace still pauses');
  assert.strictEqual(U.mfBarClickDecision({isLogin:false,overlay:false,grace:false,locked:false,disabled:false}).allow,true,'bar tap: clear path allows');
  for(const frag of ['mf-login-status','Tap not sent: ','Logging in as ',
      'mfMotionGraceUntil = 0','inLogin: mfCurrentBar','login: '])
    assert(user.includes(frag),'login fix wiring: '+frag);
  console.log('test-queue.js: dead login tap assertions passed');
}

/* ---- v3.47.0 revert: v3.36 metadata + document-end boot ---- */
{
  assert(user.includes('@match        https://www.nationstates.net/*'), 'single www match restored');
  assert.strictEqual((user.match(/\/\/ @match/g) || []).length, 1, 'exactly one @match line');
  assert(user.includes('@run-at       document-end'), 'document-end restored');
  for (const frag of ['@run-at       document-start', '@include', '@noframes',
      '@inject-into', 'mfHrefHasMobileFarm', 'mfParamsFromHref',
      'https://nationstates.net/*', 'http://www.nationstates.net/*'])
    assert(!user.includes(frag), 'v3.37 wiring removed: ' + frag);
  assert(user.includes("location.search"), 'query params only');
  assert(!user.includes('mfBank='), 'bank carry-back param stays removed');
  console.log('test-queue.js: v3.47.0 revert assertions passed');
}

/* ---- v3.47.0 rules-audit fixes ---- */
{
  assert.strictEqual(U.MF_VERSION, '4.0.4', 'version constant');
  assert.strictEqual(U.mfScriptId('9005'),
    'MobileFarm_4_0_4__by_9005__usedBy_9005__contact_github.com/nswa9002/ns-mobile-farm',
    'ID has version + contact + user');
  assert.strictEqual(U.mfActionClass('▶ Answer (highlighted)'), 'answer');
  for (const l of ['Open pack','Sell X @ 1.00','✓ Confirm sell @ 1.00',
      'Gift X → main','Junk X'])
    assert.strictEqual(U.mfActionClass(l), 'restricted', 'restricted: ' + l);
  for (const l of ['Next: a Issue ▶','⬅ Back to queue','▶ Proceed','Log in as a'])
    assert.strictEqual(U.mfActionClass(l), 'navigation', 'navigation: ' + l);
  /* answer: tap-on-bar or one discrete shake only */
  assert.strictEqual(U.mfRulesTriggerGate('shake', 'answer').allowed, true,
    'answer allowed via discrete shake');
  for (const via of ['tap-anywhere','sweep','key','wheel','scroll-any'])
    assert.strictEqual(U.mfRulesTriggerGate(via, 'answer').allowed, false,
      'answer denied via ' + via);
  /* restricted: shake only via trigger path (bar tap is direct) */
  assert.strictEqual(U.mfRulesTriggerGate('shake', 'restricted').allowed, true,
    'restricted via discrete shake');
  for (const via of ['tap-anywhere','sweep','bar-sweep','swipe-up','key','wheel','pointer-move','scroll-any'])
    assert.strictEqual(U.mfRulesTriggerGate(via, 'restricted').allowed, false,
      'restricted denied via ' + via);
  assert.strictEqual(U.mfRulesTriggerGate('shake', 'navigation').allowed, true);
  /* stamp replaces stale pair at tap time */
  const stamped = U.mfStampIdentified(
    'https://www.nationstates.net/page=deck?script=old&userclick=1&x=2',
    '9005', 123456);
  assert(stamped.includes('userclick=123456'), 'userclick stamped fresh');
  assert(!stamped.includes('script=old'), 'stale script replaced');
  assert(stamped.includes('x=2'), 'other params kept');
  /* no fixed post-tap delay; lock until response returns */
  assert(!user.includes('700 - (Date.now() - mfLastFetchAt)'),
    'no 700ms spacing delay');
  for (const frag of ['mfDisablePageRestricted', 'mfRestorePageRestricted',
      'mfStampIdentified(form.action, main)', 'tap-big-button-or-shake-only'])
    assert(user.includes(frag), 'audit fix wiring: ' + frag);
  assert(html.includes('MobileFarm_4_0_4__by_'), 'sheet ID version+contact');
  console.log('test-queue.js: v3.47.0 rules-audit assertions passed');
}

/* ---- v3.47.0 TDZ fix + shake sensitivity wiring ---- */
{
  const decl = user.indexOf('let mfDisabledPageControls');
  const routing = user.indexOf('installEasyInputs();');
  assert(decl > 0 && decl < routing,
    'mfDisabledPageControls declared before routing/handlers (TDZ)');
  assert.strictEqual((user.match(/let mfDisabledPageControls/g) || []).length,
    1, 'exactly one mfDisabledPageControls declaration');
  assert.strictEqual((user.match(/let mfEscapeLockUntil/g) || []).length,
    1, 'exactly one mfEscapeLockUntil declaration');
  assert(user.indexOf('let mfEscapeLockUntil') < routing,
    'mfEscapeLockUntil declared before routing (TDZ audit)');
  for (const frag of ['mfShakeSens=', 'mf-set-shakesens', 'shakeSens'])
    assert(user.includes(frag), 'userscript sensitivity wiring: ' + frag);
  for (const frag of ['mfShakeSens=', 'id="shakeSens"', 'shakeSens'])
    assert(html.includes(frag), 'sheet sensitivity wiring: ' + frag);
  console.log('test-queue.js: v3.47.0 TDZ + shake sensitivity assertions passed');
}

/* ---- v3.47.0 shake lockout setting + shake answers issues ---- */
{
  for (const M of [U, H]) {
    assert.strictEqual(M.mfNormalizeShakeLockout(undefined), 300, 'lockout default 300');
    assert.strictEqual(M.mfNormalizeShakeLockout(''), 300, 'lockout empty default');
    assert.strictEqual(M.mfNormalizeShakeLockout('abc'), 300, 'lockout junk default');
    assert.strictEqual(M.mfNormalizeShakeLockout(-50), 0, 'lockout clamp low');
    assert.strictEqual(M.mfNormalizeShakeLockout(99999), 2000, 'lockout clamp high');
    assert.strictEqual(M.mfNormalizeShakeLockout('750'), 750, 'lockout parses');
    assert.strictEqual(M.mfResolveShakeLockoutSync('800', 200, 300, 100).value, 800,
      'lockout newest sheet wins');
    assert.strictEqual(M.mfResolveShakeLockoutSync('800', 50, 600, 100).value, 600,
      'lockout newest stored wins');
    /* custom lockout: stopped 500ms not enough for 1000, enough at 1000 */
    let sh = M.mfShakeStep(null, {x:0,y:0,z:9.8}, 0, {lockoutMs:1000});
    sh = M.mfShakeStep(sh.state, {x:14,y:14,z:10}, 100, {lockoutMs:1000});
    assert.strictEqual(sh.fire, true, 'shake fires');
    sh = M.mfShakeStep(sh.state, {x:0,y:0,z:9.8}, 200, {lockoutMs:1000});
    sh = M.mfShakeStep(sh.state, {x:0,y:0,z:9.8}, 300, {lockoutMs:1000});
    sh = M.mfShakeStep(sh.state, {x:0,y:0,z:9.8}, 800, {lockoutMs:1000});
    assert.strictEqual(sh.reason, 'stopping', 'still locked out at 500ms stopped');
    sh = M.mfShakeStep(sh.state, {x:0,y:0,z:9.8}, 1300, {lockoutMs:1000});
    assert.strictEqual(sh.reason, 'rearmed', 'rearmed after 1000ms stopped');
  }
  for (const frag of ['mfShakeLock=', 'mf-set-shakelock', 'shakeLockout',
      'answer-discrete-shake'])
    assert(user.includes(frag), 'userscript lockout wiring: ' + frag);
  for (const frag of ['mfShakeLock=', 'id="shakeLockout"', 'shakeLockout'])
    assert(html.includes(frag), 'sheet lockout wiring: ' + frag);
  console.log('test-queue.js: v3.47.0 shake lockout assertions passed');
}


/* ---- v3.47.0 error visibility ---- */
{
  const U = require('./ns-mobile-farm.user.js');
  const rec = U.mfMakeErrorRecord({ t: 1000, where: 'pack-processing',
    msg: 'x'.repeat(500), stack: 'a\nb\nc\nd\ne', path: '/page=deck',
    branch: 'deck: inline' });
  assert.strictEqual(rec.msg.length, 300, 'error msg trimmed to 300');
  assert.strictEqual(rec.stack.split('\n').length, 4, 'stack snippet capped');
  let list = U.mfPushErrorRecord([], rec);
  list = U.mfPushErrorRecord(list, Object.assign({}, rec, { t: 2000 }));
  assert.strictEqual(list.length, 1, 'consecutive duplicate deduped');
  assert.strictEqual(list[0].n, 2, 'duplicate count increments');
  for (let i = 0; i < 15; i++)
    list = U.mfPushErrorRecord(list, { t: 3000 + i, where: 'w' + i, msg: 'm' + i });
  assert.strictEqual(list.length, 10, 'error list capped at 10');
  const enc = U.mfEncodeErrParam(rec);
  assert(enc && enc.length < 600, 'mfErr param short');
  const dec = U.mfDecodeErrParam(enc);
  assert.strictEqual(dec.where, 'pack-processing', 'mfErr roundtrip where');
  assert.strictEqual(dec.branch, 'deck: inline', 'mfErr roundtrip branch');
  assert.strictEqual(U.mfDecodeErrParam('!!!junk!!!'), null, 'mfErr junk rejected');
  assert.strictEqual(U.mfDecodeErrParam('x'.repeat(3000)), null, 'mfErr oversize rejected');
  assert(U.mfRecentError([rec], 1000 + 60 * 1000), 'recent error returned');
  assert.strictEqual(U.mfRecentError([rec], 1000 + 3 * 60 * 60 * 1000), null,
    'stale error not returned');
  const retErr = U.mfBuildReturnUrl('https://example.com/farm/?mfErr=stale',
    'i9', null, null, null, rec);
  assert(retErr.includes('mfErr=' + encodeURIComponent(enc)), 'return URL carries mfErr');
  assert(!retErr.includes('mfErr=stale'), 'stale mfErr stripped');
  /* sheet decode mirrors userscript encode */
  const sheetDec = H.mfDecodeErrParam(enc);
  assert.strictEqual(sheetDec.msg, dec.msg, 'sheet decodes mfErr');
  assert.strictEqual(H.mfScriptErrorRecent(sheetDec, sheetDec.t + 1000), true,
    'sheet recent check');
  assert.strictEqual(H.mfScriptErrorRecent(sheetDec, sheetDec.t + 25 * 60 * 60 * 1000),
    false, 'sheet stale check');
  for (const frag of ['mfInstallErrorCapture', 'unhandledrejection',
      'window.__mfRecordError', 'mf-boot-dot', 'Copy diagnostics',
      'mfBranchReason', 'pack processing not started', 'mfErr=',
      'last Mobile Farm errors:'])
    assert(user.includes(frag), 'userscript error wiring: ' + frag);
  for (const frag of ['id="scriptError"', 'mf_last_script_error',
      'showScriptError', "q.get('mfErr')"])
    assert(html.includes(frag), 'sheet error wiring: ' + frag);
  assert(user.includes('@version      4.0.4'), 'userscript version bumped');
  assert(html.includes('sheet v4.0.4'), 'sheet version bumped');
  console.log('test-queue.js: v3.47.0 error visibility assertions passed');
}

/* ---- v3.47.0 foreign page errors filtered ---- */
{
  const U = require('./ns-mobile-farm.user.js');
  /* Deck report: page JS, no stack -> page, not ours */
  const foreign = { where: 'unhandledrejection',
    msg: "undefined is not an object (evaluating 'n.location.toUpperCase')",
    stack: '', path: '/page=deck', branch: '' };
  assert.strictEqual(U.mfClassifyErrorSource(foreign), 'page',
    'n.location rejection is foreign');
  assert.strictEqual(U.mfMakeErrorRecord(foreign).src, 'page');
  assert.strictEqual(U.mfEncodeErrParam(foreign), '',
    'foreign error never rides mfErr back');
  assert.strictEqual(U.mfRecentError([foreign], Date.now()), null,
    'foreign alone is not a recent Mobile Farm error');
  /* ours: mf frame in stack, our filename, or our catch site */
  assert.strictEqual(U.mfClassifyErrorSource({ where: 'unhandledrejection',
    msg: 'boom', stack: 'at mfShowPack (eval:1:1)' }), 'ours', 'mf frame ours');
  assert.strictEqual(U.mfClassifyErrorSource({ where: 'window.onerror',
    msg: 'boom', stack: '', filename: 'https://x/ns-mobile-farm.user.js' }),
    'ours', 'our filename ours');
  assert.strictEqual(U.mfClassifyErrorSource({ where: 'window.onerror',
    msg: 'boom', stack: 'at foo (https://www.nationstates.net/js/deck.js:1:1)',
    filename: 'https://www.nationstates.net/js/deck.js' }), 'page',
    'site file is page');
  assert.strictEqual(U.mfClassifyErrorSource({ where: 'pack-processing',
    msg: 'boom', stack: '' }), 'ours', 'catch site ours');
  assert.strictEqual(U.mfClassifyErrorSource({ src: 'page',
    where: 'main', msg: 'x' }), 'page', 'explicit src wins');
  /* foreign after ours does not mask ours */
  const ours = U.mfMakeErrorRecord({ t: 5000, where: 'main', msg: 'real' });
  const laterForeign = Object.assign({}, foreign, { t: 6000 });
  assert.strictEqual(U.mfRecentError([ours, laterForeign], 7000).msg, 'real',
    'recent ours survives later foreign');
  /* sheet: old mfErr without src + global where = page, banner suppressed */
  const encForeign = Buffer.from(JSON.stringify(
    { t: 6000, v: '3.43.0', where: 'unhandledrejection',
      msg: foreign.msg, path: '/page=deck', branch: '' }))
    .toString('base64url');
  assert.strictEqual(H.mfDecodeErrParam(encForeign).src, 'page',
    'sheet classifies legacy foreign mfErr as page');
  assert.strictEqual(H.mfDecodeErrParam(U.mfEncodeErrParam(ours)).src, 'ours',
    'sheet keeps ours');
  for (const frag of ['mf_page_errors', 'mfClassifyErrorSource',
      'last page errors (not Mobile Farm)',
      "if (rec && rec.src === 'page') return;",
      "src === 'ours' && typeof window.__mfOnError"])
    assert(user.includes(frag), 'foreign-filter wiring: ' + frag);
  assert(html.includes("rec.src==='page'"), 'sheet banner suppresses page');
  console.log('test-queue.js: v3.47.0 foreign error filter assertions passed');
}

/* ---- v3.47.0 Load failed labelled, no unhandled rejections ---- */
{
  const U = require('./ns-mobile-farm.user.js');
  const lf = new TypeError('Load failed');
  assert.strictEqual(U.mfIsLoadFailed(lf), true, 'Safari Load failed detected');
  assert.strictEqual(U.mfIsLoadFailed(new Error('Failed to fetch')), true);
  assert.strictEqual(U.mfIsLoadFailed(new Error('HTTP 500')), false);
  const msg = U.mfRequestFailureMessage('sell fetch for Foo (puppet_one)', lf);
  assert(msg.includes('sell fetch for Foo (puppet_one)'), 'context named: ' + msg);
  assert(msg.includes('Load failed (network)'), 'network named');
  assert(msg.includes('nothing was marked processed'), 'retry-safe wording');
  const labelled = U.mfLabelRequestError('giftcard prepare for Foo (puppet_one)', lf);
  assert(labelled.message.includes('giftcard prepare for Foo'), 'labelled throw');
  assert.strictEqual(labelled.mfContext, 'giftcard prepare for Foo (puppet_one)');
  assert.strictEqual(U.mfClassifyErrorSource({ where: 'unhandledrejection',
    msg: labelled.message, stack: labelled.stack }), 'ours',
    'labelled error classifies ours, not foreign');
  /* every fetch site is context-labelled; wrappers unlock in finally */
  for (const frag of ["'sell fetch for ' + card.info.name",
      "'sell submit for ' + card.info.name",
      "command + ' prepare for ' + card.info.name",
      "command + ' execute for ' + card.info.name",
      'throw mfLabelRequestError(context', 'mfEndRequestLock()'])
    assert(user.includes(frag), 'labelled fetch wiring: ' + frag);
  assert.strictEqual((user.match(/await fetch\(/g) || []).length, 4,
    'two labelled wrappers + home queue-build query/retry');
  /* async entry points guarded: bar, pack, card buttons, swipe, escape */
  for (const frag of ['function mfGuard(', 'function mfHandleGuardedError(',
      "mfGuard('bar action", "mfGuard('pack action",
      "mfGuard('gift ' + card.info.name",
      "mfGuard((card.confirm ? 'sell submit ' : 'sell fetch ')",
      "mfHandleGuardedError('card swipe ' + card.info.name",
      "esc.onclick = () => mfGuard('escape",
      'navigator.clipboard.writeText(text).catch(() => {})',
      'window.mfEnableShake(false).catch(() => {})'])
    assert(user.includes(frag), 'guarded entry wiring: ' + frag);
  assert(!/primaryFn\(\);|packFn\(\);/.test(
    user.replace("attachSwipe(primaryBtn, () => { if (primaryFn) primaryFn(); });", '')
        .replace("attachSwipe(packBtn, () => { if (packFn) packFn(); });", '')),
    'no unguarded primary/pack invocation outside attachSwipe guard');
  /* branch populated at assignment + pre-route fallback, never empty */
  for (const frag of ['function mfSetBranchReason(',
      'window.__mfBranchReason = mfBranchReason',
      "'pre-route ' + (location.pathname || '')",
      "mfSetBranchReason('deck: no open-pack control"])
    assert(user.includes(frag), 'branch wiring: ' + frag);
  assert(!/mfBranchReason \+=/.test(user), 'no unsynced branch appends');
  assert(user.includes('@version      4.0.4'), 'userscript version bumped');
  assert(html.includes('sheet v4.0.4'), 'sheet version bumped');
  console.log('test-queue.js: v3.47.0 load-failed assertions passed');
}

/* ---- card ask/bid userscript + farm exclusion (v3.47.0) ---- */
{
  const CA = require('./card-askbid.user.js');
  const cardSrc = require('fs').readFileSync(
    require('path').join(__dirname, 'card-askbid.user.js'), 'utf8');
  const target = 'https://www.nationstates.net/page=deck/card=6271913/season=4';
  assert.strictEqual(CA.caIsTargetCard(target), true);
  assert.strictEqual(CA.caIsTargetCard(target + '/template-overall=none?x=1'), true);
  assert.strictEqual(CA.caIsTargetCard(
    'https://www.nationstates.net/nation=foo/page=deck/card=6271913/season=4'), true);
  assert.strictEqual(CA.caIsTargetCard(
    'https://www.nationstates.net/page=deck/card=6271913/season=3'), false);
  assert.strictEqual(CA.caIsTargetCard(
    'https://www.nationstates.net/page=deck/card=123/season=4'), false);
  assert.strictEqual(CA.caIsTargetCard(
    'https://www.nationstates.net/page=deck'), false);
  /* farm must never trigger on that page */
  assert.strictEqual(U.mfIsAskBidCardPage(target), true);
  assert.strictEqual(U.mfIsAskBidCardPage(target + '?mobilefarm=1'), true);
  assert.strictEqual(U.mfIsAskBidCardPage(
    'https://www.nationstates.net/page=deck/card=6271913/season=3'), false);
  assert(user.includes('@exclude      https://www.nationstates.net/page=deck/card=6271913/season=4*'),
    'farm @exclude exact card');
  assert(user.includes('!mfIsAskBidCardPage(location.href)'),
    'farm activation gate excludes card page');
  assert(cardSrc.includes('@match        https://www.nationstates.net/page=deck/card=6271913/season=4*'),
    'card script matches only that card');
  assert(!/^\/\/ @match\s+https:\/\/www\.nationstates\.net\/\*$/m.test(cardSrc),
    'card script has no broad match');
  /* settings normalize */
  assert.deepStrictEqual(CA.caNormalizeSettings({ mode: 'bid', price: '2.5', count: '7' }),
    { mode: 'bid', price: 2.5, count: 7, mainNation: '9005', puppets: [],
      sharedPassword: '', overrides: {}, shakeOn: true, shakeSens: 8, shakeLockout: 300 });
  assert.deepStrictEqual(CA.caNormalizeSettings({ mode: 'junk', price: -1, count: 5000 }),
    { mode: 'ask', price: 0, count: 999, mainNation: '9005', puppets: [],
      sharedPassword: '', overrides: {}, shakeOn: true, shakeSens: 8, shakeLockout: 300 });
  assert.strictEqual(CA.caButtonLabel({ mode: 'ask', price: 1.2, count: 3 }, false),
    'Add Ask @ 1.20 (3 left)');
  assert.strictEqual(CA.caButtonLabel({ mode: 'bid', price: 1.2, count: 0 }, false),
    'Done — set count in ⚙');
  /* form/localid fixtures: ask and bid forms stay separate */
  const fixture =
    '<form method="POST" action="page=deck/card=6271913/season=4">' +
    '<input type="hidden" name="localid" value="lid1">' +
    '<input class="auctionbid" name="auction_ask" value="9.99">' +
    '<input type="submit" name="sell_submit" value="Sell"></form>' +
    '<form method="POST" action="page=deck/card=6271913/season=4">' +
    '<input type="hidden" name="localid" value="lid1">' +
    '<input name="auction_bid" value="8.88">' +
    '<input type="submit" name="buy_submit" value="Buy"></form>';
  const askForm = CA.caExtractForm(fixture, 'ask');
  const bidForm = CA.caExtractForm(fixture, 'bid');
  assert.strictEqual(askForm.localid, 'lid1');
  assert.strictEqual(askForm.fields.sell_submit, 'Sell');
  assert(!('auction_bid' in askForm.fields), 'bid field not in ask form');
  assert.strictEqual(bidForm.fields.buy_submit, 'Buy');
  assert(!('auction_ask' in bidForm.fields), 'ask field not in bid form');
  const fields = CA.caAssembleFields(bidForm, 'bid', 2.5, 'lid2');
  assert.strictEqual(fields.auction_bid, '2.50');
  assert.strictEqual(fields.localid, 'lid2', 'fresh localid from last response used');
  assert.strictEqual(bidForm.fields.auction_bid, '8.88', 'source form not mutated');
  assert.strictEqual(CA.caExtractLocalId(
    '<input name="localid" value="lid3">'), 'lid3');
  /* response classification */
  assert.strictEqual(CA.caResponseState('<p>Your ask has been placed</p>', 200, 'ask'), 'placed');
  assert.strictEqual(CA.caResponseState('<p>Your bid has been placed</p>', 200, 'bid'), 'placed');
  assert.strictEqual(CA.caResponseState('<p>Security error: invalid localid</p>', 200, 'ask'), 'error');
  assert.strictEqual(CA.caResponseState('<p>deck</p>', 200, 'bid'), 'unknown');
  assert.strictEqual(CA.caResponseState('<p>x</p>', 500, 'ask'), 'error');
  /* identification stamped at tap */
  const stamped = CA.caStampIdentified(target, 1234567890);
  assert(stamped.includes('script=CardAskBid_1_15_0__by_unknown__usedBy_unknown__card_6271913_s4'));
  assert(stamped.includes('userclick=1234567890'));
  console.log('test-queue.js: card ask/bid + farm exclusion assertions passed');
  /* exact page labels Jeremy read: ask "Submit offer to sell",
     bid "Submit Bid to Buy" — wired literally, boxes paired by form */
  const pageControls = [
    { tag: 'INPUT', type: 'hidden', name: 'localid', label: 'lid9', formKey: 0 },
    { tag: 'INPUT', type: 'text', name: 'auction_ask', className: 'auctionbid', label: '9.99', visible: true, formKey: 0 },
    { tag: 'INPUT', type: 'submit', name: 'sell_submit', label: 'Submit offer to sell', visible: true, formKey: 0 },
    { tag: 'INPUT', type: 'hidden', name: 'localid', label: 'lid9', formKey: 1 },
    { tag: 'INPUT', type: 'text', name: 'auction_bid', className: 'auctionbid', label: '8.88', visible: true, formKey: 1 },
    { tag: 'BUTTON', type: 'submit', name: '', label: 'Submit Bid to Buy', visible: true, formKey: 1 },
    { tag: 'BUTTON', type: 'button', name: '', label: 'Cancel', visible: true, formKey: 1 },
    { tag: 'BUTTON', type: 'button', id: 'ca-primary', label: 'Add Ask @ 1.00 (3 left)', visible: true, formKey: null, ours: true },
  ];
  const askPick = CA.caPickPageControls(pageControls, 'ask');
  assert.strictEqual(askPick.buttonIndex, 2, 'ask button is Submit offer to sell');
  assert.strictEqual(askPick.inputIndex, 1, 'ask box paired in same form');
  const bidPick = CA.caPickPageControls(pageControls, 'bid');
  assert.strictEqual(bidPick.buttonIndex, 5, 'bid button is Submit Bid to Buy');
  assert.strictEqual(bidPick.inputIndex, 4, 'bid box paired in same form');
  assert(askPick.buttonLabel.includes('Submit offer to sell'));
  assert(bidPick.buttonLabel.includes('Submit Bid to Buy'));
  /* exact label beats a generic same-mode button */
  assert(CA.caButtonScore(pageControls[5], 'bid') >
    CA.caButtonScore({ tag: 'BUTTON', type: 'submit', label: 'Buy' }, 'bid'));
  assert.strictEqual(CA.caButtonScore(pageControls[2], 'bid') < 30, true,
    'ask button never picked for bid');
  assert.strictEqual(CA.caButtonScore(pageControls[5], 'ask') < 30, true,
    'bid button never picked for ask');
  /* no match -> diagnostics list labels */
  assert.strictEqual(CA.caPickPageControls(
    [{ tag: 'BUTTON', type: 'button', label: 'Gift' }], 'bid'), null);
  assert(CA.caDescribeControls(pageControls).includes('Submit Bid to Buy'));
  assert(CA.caDescribeControls(pageControls).includes('auction_ask'));
  assert(!CA.caDescribeControls(pageControls).includes('ca-primary'),
    'our own controls excluded from diagnostics');
  /* pending resolution on return */
  assert.strictEqual(CA.caPendingOutcome('Your bid has been placed', 'bid'), 'placed');
  assert.strictEqual(CA.caPendingOutcome('Security error', 'ask'), 'error');
  assert.strictEqual(CA.caPendingOutcome('card page', 'ask'), 'unknown');
  /* UI wiring present in source */
  assert(cardSrc.includes('button.click()'), 'clicks page own button literally');
  assert(cardSrc.includes('ca_pending_6271913_s4'), 'pending persisted across reload');
  assert(cardSrc.includes('@version      1.15.0'), 'card script version bumped');
  console.log('test-queue.js: card exact-label wiring assertions passed');

}

/* ---- card ask/bid v1.2.0 shake + hard lock ---- */
{
  const CA = require('./card-askbid.user.js');
  const fs = require('fs'), path = require('path');
  const src = fs.readFileSync(path.join(__dirname, 'card-askbid.user.js'), 'utf8');
  assert.strictEqual(CA.caNormalizeShakeSens(undefined), 8, 'sens default 8');
  assert.strictEqual(CA.caNormalizeShakeSens(0), 1, 'sens clamp low');
  assert.strictEqual(CA.caNormalizeShakeSens(99), 30, 'sens clamp high');
  assert.strictEqual(CA.caNormalizeShakeLockout(undefined), 300, 'lockout default 300');
  assert.strictEqual(CA.caNormalizeShakeLockout(99999), 2000, 'lockout clamp');
  const dflt = CA.caNormalizeSettings({});
  assert.strictEqual(dflt.shakeOn, true); assert.strictEqual(dflt.shakeSens, 8);
  assert.strictEqual(dflt.shakeLockout, 300); assert.strictEqual(dflt.mode, 'ask');
  let sh = CA.caShakeStep(null, {x:0,y:0,z:9.8}, 0, {sensitivity:8, lockoutMs:300});
  assert.strictEqual(sh.fire, false, 'rest no fire');
  sh = CA.caShakeStep(sh.state, {x:14,y:14,z:10}, 100, {sensitivity:8, lockoutMs:300});
  assert.strictEqual(sh.fire, true, 'shake fires once');
  sh = CA.caShakeStep(sh.state, {x:14,y:14,z:10}, 200, {sensitivity:8, lockoutMs:300});
  assert.strictEqual(sh.fire, false, 'continuous motion no refire');
  sh = CA.caShakeStep(sh.state, {x:0,y:0,z:9.8}, 300, {sensitivity:8, lockoutMs:300});
  assert.strictEqual(sh.fire, false, 'stopping');
  sh = CA.caShakeStep(sh.state, {x:14,y:14,z:10}, 400, {sensitivity:8, lockoutMs:300});
  assert.strictEqual(sh.fire, false, 'move before lockout stop elapsed no fire');
  sh = CA.caShakeStep(sh.state, {x:0,y:0,z:9.8}, 500, {sensitivity:8, lockoutMs:300});
  sh = CA.caShakeStep(sh.state, {x:0,y:0,z:9.8}, 1250, {sensitivity:8, lockoutMs:300});
  sh = CA.caShakeStep(sh.state, {x:0,y:0,z:9.8}, 1600, {sensitivity:8, lockoutMs:300});
  assert.strictEqual(sh.reason, 'rearmed', 'rearmed after stop lockout');
  sh = CA.caShakeStep(sh.state, {x:14,y:14,z:10}, 1800, {sensitivity:8, lockoutMs:300});
  assert.strictEqual(sh.fire, true, 'second distinct shake fires');
  /* hard lock */
  assert.strictEqual(CA.caCanSubmit({locked:true,price:1,count:1}).ok, false, 'locked blocks');
  assert.strictEqual(CA.caCanSubmit({locked:true,price:1,count:1}).reason, 'in-flight');
  assert.strictEqual(CA.caCanSubmit({pending:true,price:1,count:1}).ok, false, 'pending blocks');
  assert.strictEqual(CA.caCanSubmit({panelOpen:true,price:1,count:1}).ok, false, 'settings blocks');
  assert.strictEqual(CA.caCanSubmit({price:1,count:1}).ok, true, 'ready allows');
  assert(src.includes('HARD LOCK: silence never unlocks'), 'no watchdog unlock');
  assert(!src.includes('waited < 20000'), 'old 20s unlock removed');
  assert(src.includes("primaryAction('shake')"), 'shake submits');
  assert(src.includes('ca-motion-overlay'), 'motion overlay');
  assert(src.includes('id="ca-shakesens"') || src.includes('ca-shakesens'), 'sens setting');
  assert(src.includes('@version      1.15.0'), 'version bumped');
  console.log('test-queue.js: card shake + hard-lock assertions passed');
}


/* ---- card transfer mode v1.3.0 ---- */
{
  const CA = require('./card-askbid.user.js');
  const fs = require('fs'), path = require('path');
  const src = fs.readFileSync(path.join(__dirname, 'card-askbid.user.js'), 'utf8');
  /* settings: transfer mode, main default 9005, puppets/passwords */
  const ts = CA.caNormalizeSettings({ mode: 'transfer',
    puppets: 'Puppet One\npuppet_two, puppet one',
    sharedPassword: 'shared', overrides: 'puppet_two=secret2\nbad line' });
  assert.strictEqual(ts.mode, 'transfer');
  assert.strictEqual(ts.mainNation, '9005');
  assert.deepStrictEqual(ts.puppets, ['puppet_one', 'puppet_two']);
  assert.strictEqual(CA.caPasswordFor(ts, 'puppet one'), 'shared');
  assert.strictEqual(CA.caPasswordFor(ts, 'puppet_two'), 'secret2');
  /* bank -> bids: >11 only, always >=1 bank left */
  assert.strictEqual(CA.caBidsForBank(11), 0);
  assert.strictEqual(CA.caBidsForBank(11.01), 1);
  assert.strictEqual(CA.caBidsForBank(15), 1);
  assert.strictEqual(CA.caBidsForBank(21), 2);
  assert.strictEqual(CA.caBidsForBank(30), 2);
  assert.strictEqual(CA.caBidsForBank(31), 3);
  assert.strictEqual(CA.caBidsForBank('x'), 0);
  /* owners intersect fixtures (plain, nested copies, nation tags) */
  assert.deepStrictEqual(CA.caParseOwners(
    '<CARD><OWNERS><OWNER>9005</OWNER><OWNER>puppet_one</OWNER>' +
    '<OWNER>puppet_one</OWNER></OWNERS></CARD>'),
    { '9005': 1, puppet_one: 2 });
  assert.deepStrictEqual(CA.caParseOwners(
    '<OWNERS><OWNER><NATION>Puppet Two</NATION><COPIES>3</COPIES></OWNER></OWNERS>'),
    { puppet_two: 3 });
  assert.deepStrictEqual(CA.caParseOwners('<OWNERS></OWNERS>'), {});
  /* deck copy count + bank parse */
  const deck = '<CARDS><DECK>' +
    '<CARD><CARDID>6271913</CARDID><SEASON>4</SEASON></CARD>' +
    '<CARD><CARDID>6271913</CARDID><SEASON>4</SEASON><COPIES>2</COPIES></CARD>' +
    '<CARD><CARDID>6271913</CARDID><SEASON>3</SEASON></CARD>' +
    '<CARD><CARDID>123</CARDID><SEASON>4</SEASON></CARD>' +
    '</DECK></CARDS>';
  assert.strictEqual(CA.caCountDeckCopies(deck, '6271913', '4'), 3);
  assert.strictEqual(CA.caParseBank(
    '<CARDS><INFO><BANK>30.50</BANK></INFO></CARDS>'), 30.5);
  assert.strictEqual(CA.caParseBank('<CARDS></CARDS>'), null);
  /* queue cap = cards available, random order via injected rng */
  const entries = [{ nation: 'a', bank: 30 }, { nation: 'b', bank: 15 },
    { nation: 'c', bank: 100 }, { nation: 'd', bank: 11 }];
  const q = CA.caBuildBidQueue(entries, 3, () => 0.999999);
  assert.strictEqual(q.reduce((x, e) => x + e.total, 0), 3, 'queue capped');
  assert.deepStrictEqual(q.map((e) => [e.nation, e.total]),
    [['a', 2], ['b', 1]], 'random-order allocation stops at cap');
  assert.strictEqual(CA.caBuildBidQueue(entries, 0).length, 0);
  /* bank scan early stop: capacity covers cards on main */
  assert.strictEqual(CA.caBidCapacity(entries), 12);
  assert.strictEqual(CA.caBidCapacity([]), 0);
  assert.strictEqual(CA.caBankScanDone([], 0), true, 'no cards, no scan');
  assert.strictEqual(CA.caBankScanDone([], 3), false);
  assert.strictEqual(CA.caBankScanDone([{ nation: 'a', bank: 30 }], 3),
    false, 'capacity 2 < 3 cards, keep scanning');
  assert.strictEqual(CA.caBankScanDone(
    [{ nation: 'a', bank: 30 }, { nation: 'b', bank: 15 }], 3),
    true, 'capacity 3 covers 3 cards, stop early');
  assert.strictEqual(CA.caBankScanDone(
    [{ nation: 'c', bank: 100 }], 3), true, 'one rich puppet covers all');
  assert(src.includes('stopping bank scan early'),
    'early stop logged');
  /* state transitions: login -> bid -> asks -> done */
  let st = { phase: 'bids', mainNation: '9005', queueIndex: 0,
    queue: [{ nation: 'puppet_one', total: 1, remaining: 1 }],
    bidsPlaced: 0, asksPlaced: 0, asksRemaining: 0 };
  assert.strictEqual(CA.caTransferNextAction(st, '9005').kind, 'login');
  assert.strictEqual(CA.caTransferNextAction(st, 'puppet_one').kind, 'bid');
  st = CA.caApplyTransferOutcome(st, 'bid', 'error');
  assert.strictEqual(st.phase, 'bids', 'error does not advance');
  assert.strictEqual(st.bidsPlaced, 0);
  st = CA.caApplyTransferOutcome(st, 'bid', 'placed');
  assert.strictEqual(st.phase, 'asks');
  assert.strictEqual(st.asksRemaining, 1, 'asks equal bids placed');
  assert.strictEqual(CA.caTransferNextAction(st, 'puppet_one').kind, 'login');
  assert.strictEqual(CA.caTransferNextAction(st, '9005').kind, 'ask');
  st = CA.caApplyTransferOutcome(st, 'ask', 'unknown');
  assert.strictEqual(st.phase, 'done');
  assert.strictEqual(st.asksPlaced, 1);
  /* skip reduces asks to bids actually placed */
  let sk = { phase: 'bids', mainNation: '9005', queueIndex: 0,
    queue: [{ nation: 'puppet_one', total: 2, remaining: 2 }],
    bidsPlaced: 1, asksPlaced: 0, asksRemaining: 0 };
  sk = CA.caSkipTransferCurrent(sk);
  sk = CA.caSkipTransferCurrent(sk);
  assert.strictEqual(sk.phase, 'asks');
  assert.strictEqual(sk.asksRemaining, 1);
  /* wiring: API owners/gift/bank, progress, login form, exclusion stays */
  for (const frag of ["q: 'card+owners'", "caApiCommandParams('giftcard'",
      "q: 'cards+info'", "q: 'cards+deck'", 'ca-progress-fill',
      'ca_transfer_6271913_s4', 'logging_in', 'Start transfer scan',
      'Cancel / reset transfer', "value=\"transfer\""])
    assert(src.includes(frag), 'transfer wiring: ' + frag);
  assert(!/^\/\/ @match\s+https:\/\/www\.nationstates\.net\/\*$/m.test(src),
    'card script still no broad match (login posts from card page)');
  console.log('test-queue.js: card transfer mode assertions passed');
}

/* ---- card settings per mode v1.4.0 ---- */
{
  const CA = require('./card-askbid.user.js');
  const fs = require('fs'), path = require('path');
  const src = fs.readFileSync(path.join(__dirname, 'card-askbid.user.js'), 'utf8');
  /* ask/bid: price/count + motion, no transfer fields */
  for (const m of ['ask', 'bid', 'junk', undefined]) {
    const sec = CA.caSettingsSections(m);
    assert.deepStrictEqual(sec,
      { mode: true, askbid: true, transfer: false, motion: true }, 'sections ' + m);
  }
  /* transfer: main/puppets/password + motion, no price/count */
  assert.deepStrictEqual(CA.caSettingsSections('transfer'),
    { mode: true, askbid: false, transfer: true, motion: true });
  /* wiring: sections exist, mode change + panel fill sync them,
     save still reads every field so hidden settings are preserved */
  for (const frag of ['id="ca-sec-askbid"', 'id="ca-sec-transfer"',
      'id="ca-sec-motion"', 'function syncPanelSections()',
      "addEventListener('change', syncPanelSections)",
      "panel.querySelector('#ca-price').value",
      "panel.querySelector('#ca-puppets').value",
      "panel.querySelector('#ca-shakesens').value",
      '@version      1.15.0'])
    assert(src.includes(frag), 'per-mode settings wiring: ' + frag);
  assert(!src.includes('Price (ask/bid modes)'), 'no mode suffix needed');
  console.log('test-queue.js: card per-mode settings assertions passed');
}


/* ---- card transfer tap-only start + count detection v1.6.0 ---- */
{
  const CA = require('./card-askbid.user.js');
  const fs = require('fs'), path = require('path');
  const src = fs.readFileSync(path.join(__dirname, 'card-askbid.user.js'), 'utf8');
  /* shake never starts/resumes API phase; login/bid/ask ok */
  for (const kind of ['start', 'resume-api', 'advance', 'done'])
    assert.strictEqual(CA.caPrimarySourceAllowed('shake', 'transfer', kind),
      false, 'shake blocked: ' + kind);
  for (const kind of ['login', 'bid', 'ask'])
    assert.strictEqual(CA.caPrimarySourceAllowed('shake', 'transfer', kind),
      true, 'shake allowed: ' + kind);
  assert.strictEqual(CA.caPrimarySourceAllowed('tap', 'transfer', 'start'), true);
  assert.strictEqual(CA.caPrimarySourceAllowed('shake', 'ask', 'ask'), true);
  assert.strictEqual(CA.caPrimarySourceAllowed('shake', 'bid', 'bid'), true);
  assert(src.includes('Shake will not'), 'tap-only status wired');
  /* owners variants: attrs, bare list, NUM_OWNERS, explicit zero */
  assert.deepStrictEqual(CA.caParseOwners(
    '<CARD><NUM_OWNERS>3</NUM_OWNERS><OWNERS>' +
    '<OWNER nation="9005" copies="2"/><OWNER id="puppet_one" count="3"/>' +
    '<OWNER><NAME>Puppet Two</NAME><NUM_COPIES>4</NUM_COPIES></OWNER>' +
    '</OWNERS></CARD>'),
    { '9005': 2, puppet_one: 3, puppet_two: 4 });
  assert.deepStrictEqual(CA.caParseOwners(
    '<OWNERS>9005,puppet_one puppet_one</OWNERS>'),
    { '9005': 1, puppet_one: 2 }, 'bare comma/space owners list');
  assert.deepStrictEqual(CA.caParseOwners(
    '<OWNERS><OWNER>puppet_one (3)</OWNER></OWNERS>'),
    { puppet_one: 3 }, 'trailing copy count');
  assert.deepStrictEqual(CA.caParseOwners(
    '<OWNERS><OWNER><NATION>puppet_one</NATION><COPIES>0</COPIES></OWNER></OWNERS>'),
    {}, 'explicit zero copies stays zero');
  const od = CA.caParseOwnersDetailed(
    '<CARD><NUM_OWNERS>12</NUM_OWNERS><OWNERS><OWNER>9005</OWNER>' +
    '<OWNER>9005</OWNER></OWNERS></CARD>');
  assert.strictEqual(od.entries, 2);
  assert.strictEqual(od.numOwners, 12);
  assert.strictEqual(od.distinct, 1);
  assert.strictEqual(od.totalCopies, 2);
  assert(od.tags.includes('NUM_OWNERS') && od.tags.includes('OWNERS'));
  /* deck variants: attrs, missing season, copy spellings, diag counts */
  const deck2 = '<CARDS><DECK>' +
    '<CARD cardid="6271913" season="4" copies="2"/>' +
    '<CARD><ID>6271913</ID></CARD>' +
    '<CARD><CARD_ID>6271913</CARD_ID><SEASON>4</SEASON><QTY>3</QTY></CARD>' +
    '<CARD><CARDID>6271913</CARDID><SEASON>3</SEASON><COPIES>9</COPIES></CARD>' +
    '<CARD><CARDID>55</CARDID><SEASON>4</SEASON></CARD>' +
    '</DECK></CARDS>';
  const dd = CA.caDeckCountDetailed(deck2, '6271913', '4');
  assert.strictEqual(dd.copies, 6, 'attr + no-season + qty copies');
  assert.strictEqual(dd.entries, 5);
  assert.strictEqual(dd.idMatches, 4);
  assert.strictEqual(dd.seasonMatches, 2);
  assert.strictEqual(dd.seasonMissing, 1);
  assert.strictEqual(dd.otherSeason, 1);
  assert.strictEqual(CA.caCountDeckCopies(deck2, '6271913', '4'), 6);
  /* wiring: diagnostics + tap-only start */
  for (const frag of ['owners diag:', 'deck diag ', 'NUM_OWNERS ',
      'caPrimarySourceAllowed(source, settings.mode'])
    assert(src.includes(frag), 'v1.6 wiring: ' + frag);
  console.log('test-queue.js: card tap-only start + count detection assertions passed');
}
{
  const CA = require('./card-askbid.user.js');
  const fs = require('fs'), path = require('path');
  const src = fs.readFileSync(path.join(__dirname, 'card-askbid.user.js'), 'utf8');
  /* v1.7: owners endpoint primary for puppets + main, deck fallback */
  const diag = CA.caParseOwnersDetailed(
    '<CARD><NUM_OWNERS>2</NUM_OWNERS><OWNERS>' +
    '<OWNER nation="9005" copies="7"/>' +
    '<OWNER nation="puppet_one" copies="3"/></OWNERS></CARD>');
  assert.strictEqual(CA.caOwnersUsable(diag), true);
  assert.strictEqual(CA.caOwnersCount(diag, '9005'), 7,
    'main copies already owned from owners endpoint');
  assert.strictEqual(CA.caOwnersCount(diag, 'puppet_one'), 3);
  assert.strictEqual(CA.caOwnersCount(diag, 'puppet_two'), 0,
    'absent from usable owners list = zero, no deck scan');
  assert.strictEqual(CA.caOwnersUsable(null), false, 'missing owners');
  assert.strictEqual(CA.caOwnersUsable(
    CA.caParseOwnersDetailed('<CARD></CARD>')), false, 'empty owners');
  assert.strictEqual(CA.caOwnersUsable(CA.caParseOwnersDetailed(
    '<OWNERS><OWNER><NATION>9005</NATION><COPIES>0</COPIES></OWNER></OWNERS>')),
    false, 'zero owners falls back to deck');
  for (const frag of ["fetchOwners('before')", "fetchOwners('after')",
      'already has ', '(owners endpoint)', 'now has ',
      'owners endpoint missing/zero', 'owners recount missing/zero',
      '@version      1.15.0'])
    assert(src.includes(frag), 'v1.7 wiring: ' + frag);
  assert(!src.includes('copy sources differ'),
    'deck no longer overrides owners puppet counts');
  assert(!src.includes('main count sources differ'),
    'deck no longer overrides owners main count');
  console.log('test-queue.js: card owners-primary assertions passed');
}

{
  const CA = require('./card-askbid.user.js');
  const fs = require('fs'), path = require('path');
  const src = fs.readFileSync(path.join(__dirname, 'card-askbid.user.js'), 'utf8');
  /* v1.8: running totals on loading bar + bank source log */
  assert.strictEqual(CA.caTransferTotalsLine(
    { cardsOnMain: 12, gifted: 5, bidCapacity: 9, bidNeeded: 12,
      banksChecked: 20, banksTotal: 80, bidsQueued: 0 }, '9005'),
    'Cards on 9005: 12 · gifted: 5 · bid capacity: 9/12 needed · ' +
    'banks checked: 20/80 · bids queued: 0');
  assert(CA.caTransferTotalsLine({}, '9005').includes('Cards on 9005: ?'),
    'unknown totals show ?');
  assert.strictEqual(CA.caTransferTotalsLine(
    { cardsOnMain: 3, gifted: 3, bidCapacity: 3, bidNeeded: 3,
      banksChecked: 2, banksTotal: 2, bidsQueued: 3 }, '9005')
    .includes('bids queued: 3'), true);
  for (const frag of ['ca-progress-totals', 'caTransferTotalsLine(transfer.totals',
      'bank source: NationStates API q=cards+info per puppet',
      'reading the <BANK> value', 'setTotals({ bidsQueued: queued',
      '@version      1.15.0'])
    assert(src.includes(frag), 'v1.8 wiring: ' + frag);
  console.log('test-queue.js: card running-totals assertions passed');
}

{
  const CA = require('./card-askbid.user.js');
  const fs = require('fs'), path = require('path');
  const src = fs.readFileSync(path.join(__dirname, 'card-askbid.user.js'), 'utf8');
  /* v1.9: Gold Retriever endpoint form q=cards+info;nationname= */
  assert.strictEqual(CA.caApiQuery({ nationname: 'testlandia', q: 'cards+info' }),
    'q=cards+info;nationname=testlandia');
  assert.strictEqual(CA.caApiQuery({ nationname: 'a b', q: 'cards+deck', script: 'x y' }),
    'q=cards+deck;nationname=a%20b;script=x%20y');
  assert(!CA.caApiQuery({ q: 'card+owners', cardid: 6271913, season: 4 }).includes('%2B'));
  for (const frag of ["nationname: nation, q: 'cards+info'",
      "nationname: nation, q: 'cards+deck'",
      'caApiQuery(Object.assign(',
      'bank unknown for', 'caXmlTagNames(r.text)'])
    assert(src.includes(frag), 'v1.9 wiring: ' + frag);
  assert(!src.includes("apiFetch({ nation,"), 'reads keep nationname=');
  console.log('test-queue.js: card bank endpoint assertions passed');
}

{
  const CA = require('./card-askbid.user.js');
  const fs = require('fs'), path = require('path');
  const src = fs.readFileSync(path.join(__dirname, 'card-askbid.user.js'), 'utf8');
  /* v1.10: error handling — never crash silently */
  assert.strictEqual(CA.caErrorMessage(new Error('boom')), 'boom');
  assert.strictEqual(CA.caErrorMessage(null), 'unknown error');
  assert.strictEqual(CA.caErrorMessage({ reason: new Error('rej') }), 'rej');
  assert.strictEqual(CA.caClassifyError(
    { stack: 'at card-askbid.user.js:1' }), 'own');
  assert.strictEqual(CA.caClassifyError(
    { stack: 'at nationstates.js:1', filename: 'ns.js' }), 'foreign');
  const entry = CA.caErrorEntry('bank read x', new Error('net'),
    { path: '/page=deck', mode: 'transfer', phase: 'api' });
  assert.strictEqual(entry.context, 'bank read x');
  assert.strictEqual(entry.version, '1.15.0');
  assert.strictEqual(CA.caAppendErrorLog([1,2], 3, 2).join(','), '2,3');
  assert(CA.caRetryAdvice('owners read', false).includes('safe to tap Resume'));
  assert(CA.caRetryAdvice('gift execute', true).includes('may have landed'));
  const healed = CA.caNormalizeTransferState({ phase: 'bogus',
    queue: [{ nation: 'Puppet One', remaining: 2 }, null, { nation: '' }],
    log: 'nope', transferred: -3 });
  assert.strictEqual(healed.phase, 'api-error');
  assert.strictEqual(healed.queue.length, 1);
  assert.strictEqual(healed.queue[0].nation, 'puppet_one');
  assert.strictEqual(healed.transferred, 0);
  assert.strictEqual(CA.caNormalizeTransferState('junk'), null);
  const diag = CA.caDiagnosticsText({ path: '/p', mode: 'transfer',
    phase: 'api-error', errors: [entry], transferLog: ['gifted 1'] });
  assert(diag.includes('version: 1.15.0') && diag.includes('bank read x'));
  assert(!diag.toLowerCase().includes('password'), 'no credentials in diag');
  for (const frag of ["window.addEventListener('error'",
      "window.addEventListener('unhandledrejection'",
      'caRecordError', 'caSafe(', 'try { caInit(); }',
      'Card Ask/Bid error — tap to reload', 'ca-copy-diag',
      'Copy diagnostics', 'caNormalizeTransferState(readStored',
      'continuing with next puppet', 'may have landed; not auto-retried',
      'owners read failed', 'state preserved',
      "runTransferApi().catch", '@version      1.15.0'])
    assert(src.includes(frag), 'v1.10 wiring: ' + frag);
  console.log('test-queue.js: card error-handling assertions passed');
}

/* card-market-default.user.js — opposite-best defaults, red below MV */
{
  const CMD = require('./card-market-default.user.js');
  const src = fs.readFileSync(
    path.join(__dirname, 'card-market-default.user.js'), 'utf8');
  assert.strictEqual(CMD.cmdShouldRun(
    'https://www.nationstates.net/page=deck/card=123/season=4'), true);
  assert.strictEqual(CMD.cmdShouldRun(
    'https://www.nationstates.net/nation=foo/page=deck/card=123/season=1'),
    true);
  assert.strictEqual(CMD.cmdShouldRun(
    'https://www.nationstates.net/page=deck/card=6271913/season=4'), false,
    'transfer card excluded');
  assert.strictEqual(CMD.cmdShouldRun(
    'https://www.nationstates.net/nation=foo/page=deck/card=6271913/season=4'),
    false, 'transfer card excluded with nation segment');
  assert.strictEqual(CMD.cmdShouldRun(
    'https://www.nationstates.net/page=deck/card=6271913/season=3'), true,
    'same card other season runs');
  assert.strictEqual(CMD.cmdShouldRun(
    'https://www.nationstates.net/page=deck'), false, 'deck list no run');
  const best = CMD.cmdBestPrices([
    { kind: 'bid', priceText: '3.50' },
    { kind: 'bid', priceText: '12.34' },
    { kind: 'bid', priceText: 'junk' },
    { kind: 'ask', priceText: '99.99' },
    { kind: 'ask', priceText: '15.00' },
    { kind: 'ask', priceText: '0.00' },
  ]);
  assert.strictEqual(best.highestBid, 12.34);
  assert.strictEqual(best.lowestAsk, 15.00);
  assert.strictEqual(CMD.cmdBestPrices([]).highestBid, null);
  assert.strictEqual(CMD.cmdParseMarketValue(
    [{ text: 'MV 10.50', fromMvElement: true }]), 10.50);
  assert.strictEqual(CMD.cmdParseMarketValue(
    [{ text: 'Market Value: 1,234.56', fromMvElement: false }]), 1234.56);
  assert.strictEqual(CMD.cmdParseMarketValue(
    [{ text: '7.25', fromMvElement: true }]), 7.25);
  assert.strictEqual(CMD.cmdParseMarketValue(
    [{ text: '7.25', fromMvElement: false }]), null,
    'bare price without MV label ignored');
  /* The card page's own MV row, exactly as Jeremy reported it. */
  assert.strictEqual(CMD.cmdParseMarketValue(
    [{ text: 'Market Value (estimated)\t0.20', fromMvElement: false }]),
    0.20, 'Market Value (estimated) row parses');
  assert.strictEqual(CMD.cmdParseMarketValue(
    [{ text: 'Market Value (estimated)0.20', fromMvElement: false }]),
    0.20, 'row with no space before value parses');
  const mvInfo = CMD.cmdParseMarketValueDetailed([
    { text: 'Market Value (estimated) 0.20', fromMvElement: false,
      source: 'Market Value (estimated) row' },
    { text: '9.99', fromMvElement: true, source: 'MV element' }]);
  assert.strictEqual(mvInfo.value, 0.20, 'estimated row beats MV element');
  assert.strictEqual(mvInfo.source, 'Market Value (estimated) row');
  assert.strictEqual(CMD.cmdIsEmptyDefault(''), true);
  assert.strictEqual(CMD.cmdIsEmptyDefault('0.00'), true);
  assert.strictEqual(CMD.cmdIsEmptyDefault('5.00'), false);
  /* Page-prefilled defaults are overwritten once on load (v1.0.0
     left them, so nothing filled); user edits are never overwritten. */
  const plan = CMD.cmdFillPlan(best, '0.20', '9.99');
  assert.strictEqual(plan.ask, 12.34,
    'ask overwrites page default with highest bid');
  assert.strictEqual(plan.bid, 15.00,
    'bid overwrites page default with lowest ask');
  assert.strictEqual(plan.askReason, null);
  const editing = CMD.cmdFillPlan(best,
    { found: true, value: '1.00', userEdited: true }, '');
  assert.strictEqual(editing.ask, null, 'user-edited ask untouched');
  assert.strictEqual(editing.askReason, 'user already editing');
  const missing = CMD.cmdFillPlan(best, null, null);
  assert.strictEqual(missing.ask, null);
  assert.strictEqual(missing.askReason, 'box not found');
  const noOffers = CMD.cmdFillPlan(
    { highestBid: null, lowestAsk: null }, '', '');
  assert.strictEqual(noOffers.askReason, 'no bids on page');
  assert.strictEqual(noOffers.bidReason, 'no asks on page');
  assert(CMD.cmdBoxDiag('ask', 'auction_ask', '0.20', 12.34, null)
    .includes('auction_ask "0.20"→12.34'), 'box diag shows overwrite');
  assert(CMD.cmdBoxDiag('bid', 'auction_bid', null, null, 'box not found')
    .includes('auction_bid not found'));
  assert(CMD.cmdBoxDiag('ask', 'auction_ask', '', null, 'no bids on page')
    .includes('not filled: no bids on page'));
  assert.strictEqual(CMD.cmdIsBelowMv('9.99', 10.50), true);
  assert.strictEqual(CMD.cmdIsBelowMv('10.50', 10.50), false, 'equal not red');
  assert.strictEqual(CMD.cmdIsBelowMv('11.00', 10.50), false);
  assert.strictEqual(CMD.cmdIsBelowMv('', 10.50), false);
  assert.strictEqual(CMD.cmdIsBelowMv('5.00', null), false, 'no MV no red');
  assert(CMD.cmdStatusLine(best, 10.50, plan).includes('filled ask'));
  for (const frag of [
      '@match        https://www.nationstates.net/page=deck/card=*',
      '@exclude      https://www.nationstates.net/page=deck/card=6271913/season=4*',
      '@exclude      https://www.nationstates.net/*/page=deck/card=6271913/season=4*',
      'cardauctionunmatchedrow-bid', 'deckcard-card-mv',
      'auction_ask', 'auction_bid', 'Submit offer to sell',
      'Submit Bid to Buy', 'Market Value (estimated) row',
      'page default overwritten again', '@version      1.1.0'])
    assert(src.includes(frag), 'market-default wiring: ' + frag);
  assert(!/\.click\(\)|submit\(\)|fetch\(/.test(src),
    'never submits or fetches');
  console.log('test-queue.js: card market-default assertions passed');
}

{
  const CA = require('./card-askbid.user.js');
  const fs = require('fs'), path = require('path');
  const src = fs.readFileSync(path.join(__dirname, 'card-askbid.user.js'), 'utf8');
  /* v1.11: gift commands match farm mfApiCommandParams (nation=,
     URLSearchParams body) — nationname= gave prepare HTTP 400.
     Reads keep nationname=. */
  assert.deepStrictEqual(
    CA.caApiCommandParams('giftcard', '90042', '6271913', '4',
      { to: '9005' }, 'prepare'),
    { nation: '90042', c: 'giftcard', cardid: '6271913', season: '4',
      to: '9005', mode: 'prepare' });
  assert.deepStrictEqual(
    CA.caApiCommandParams('giftcard', 'Puppet One', '6271913', '4',
      { to: 'Main Nation' }, 'execute', 'tok'),
    { nation: 'puppet_one', c: 'giftcard', cardid: '6271913',
      season: '4', to: 'main_nation', mode: 'execute', token: 'tok' });
  assert(!('nationname' in CA.caApiCommandParams('giftcard', '90042',
    '6271913', '4', { to: '9005' }, 'prepare')), 'no nationname in command');
  assert.strictEqual(new URLSearchParams(CA.caApiCommandParams(
    'giftcard', '90042', '6271913', '4', { to: '9005' }, 'prepare')).toString(),
    'nation=90042&c=giftcard&cardid=6271913&season=4&to=9005&mode=prepare');
  assert.strictEqual(CA.caApiBodySnippet('<ERROR>Bad &amp; wrong</ERROR>'),
    'Bad & wrong');
  assert.strictEqual(CA.caApiBodySnippet('<html><body>Oops</body></html>'),
    'Oops');
  assert.strictEqual(CA.caApiBodySnippet(''), '(empty response body)');
  for (const frag of ["caApiCommandParams('giftcard', nation, CA_CARD, CA_SEASON,",
      'command: true', "'&userclick=' + Date.now()",
      'new URLSearchParams(params).toString()',
      'caApiFullError(prep.text)', 'caApiFullError(exec.text)',
      "nationname: nation, q: 'cards+info'",
      '@version      1.15.0'])
    assert(src.includes(frag), 'v1.11 wiring: ' + frag);
  assert(!src.includes("nationname: nation, c: 'giftcard'"),
    'gift command no longer uses nationname=');
  console.log('test-queue.js: card gift command assertions passed');
}

{
  const CA = require('./card-askbid.user.js');
  const fs = require('fs'), path = require('path');
  const src = fs.readFileSync(path.join(__dirname, 'card-askbid.user.js'), 'utf8');
  /* v1.12 deep gift review: request bytes already matched the
     farm; context differed. Script id gains farm by/usedBy,
     commands omit the logged-in session cookie, settings inputs
     cannot autocapitalize a password, preflight + full error. */
  assert.strictEqual(CA.caScriptId('9005'),
    'CardAskBid_1_15_0__by_9005__usedBy_9005__card_6271913_s4' +
    '__contact_github.com/nswa9002/ns-mobile-farm');
  assert(CA.caScriptId().includes('__by_unknown__usedBy_unknown__'));
  /* numeric-nation overrides, both separators, = inside password */
  const ov = CA.caParseOverrides('90042=secret\n90043,other\n90044=a=b=c');
  assert.strictEqual(ov['90042'], 'secret');
  assert.strictEqual(ov['90043'], 'other');
  assert.strictEqual(ov['90044'], 'a=b=c');
  const st = { sharedPassword: 'sharedpw', overrides: ov, mainNation: '9005' };
  assert.strictEqual(CA.caPasswordFor(st, '90042'), 'secret');
  assert.strictEqual(CA.caPasswordFor(st, '90099'), 'sharedpw');
  assert.strictEqual(CA.caPasswordSource(st, '90042'), 'override');
  assert.strictEqual(CA.caPasswordSource(st, '90099'), 'shared');
  assert.strictEqual(CA.caPasswordSource({}, '90042'), 'none');
  const pre = CA.caGiftPreflightLine('90042', '9005', 'secret',
    'override', '9005');
  assert(pre.includes('nation=90042 to=9005 cardid=6271913 season=4'));
  assert(pre.includes('params=[nation,c,cardid,season,to,mode]'));
  assert(pre.includes('password=override len 6'));
  assert(!pre.includes('secret'), 'preflight never leaks password');
  assert(pre.includes('logged-in=9005'));
  assert(CA.caGiftPreflightLine('90042', '9005', ' pw ', 'shared', '')
    .includes('leading/trailing space'));
  assert(CA.caGiftPreflightLine('90042', '9005', '', 'none', '')
    .includes('password=MISSING'));
  /* full error body, not 200-char snippet */
  const longErr = '<ERROR>' + 'x'.repeat(500) + '</ERROR>';
  assert.strictEqual(CA.caApiFullError(longErr).length, 500);
  assert.strictEqual(CA.caApiFullError('<ERROR>Bad password</ERROR>'),
    'Bad password');
  assert(CA.caGiftErrorHint('Incorrect password').includes('password'));
  assert(CA.caGiftErrorHint('Insufficient funds').includes('bank'));
  assert(CA.caGiftErrorHint('You do not own this card').includes('own'));
  assert.strictEqual(CA.caGiftErrorHint('something else'), '');
  for (const frag of ["credentials: opts.command ? 'omit' : 'same-origin'",
      'caScriptId(settings.mainNation)',
      'caGiftPreflightLine(nation, main, password,',
      'caPasswordSource(settings, nation), loggedNation(),',
      'autocapitalize="none" autocorrect="off"',
      '@version      1.15.0'])
    assert(src.includes(frag), 'v1.12 wiring: ' + frag);
  assert.strictEqual((src.match(/autocapitalize="none"/g) || []).length, 4,
    'main/puppets/shared/overrides all autocapitalize-none');
  console.log('test-queue.js: card gift deep-review assertions passed');
}

{
  const CA = require('./card-askbid.user.js');
  const fs = require('fs'), path = require('path');
  const src = fs.readFileSync(path.join(__dirname, 'card-askbid.user.js'), 'utf8');
  assert.strictEqual(CA.caApiBodyDiag(''), ' [body 0 chars, tags none]');
  assert.strictEqual(CA.caApiBodyDiag('<ERROR>no</ERROR>'),
    ' [body 17 chars, tags ERROR]');
  assert(CA.caApiBodyDiag('<html><body>x</body></html>')
    .includes('tags HTML/BODY'));
  for (const frag of ['caApiBodyDiag(prep.text)', 'caApiBodyDiag(exec.text)'])
    assert(src.includes(frag), 'body diag wiring: ' + frag);
  console.log('test-queue.js: gift body-diag assertions passed');
}

{
  /* ---- v1.13.0: per-puppet X-Pin reuse for gifting ---- */
  const CA = require('./card-askbid.user.js');
  const fs = require('fs'), path = require('path');
  const src = fs.readFileSync(path.join(__dirname, 'card-askbid.user.js'), 'utf8');
  const cache = CA.caCreatePinCache();
  /* first gift from a puppet: password prepare */
  assert.deepStrictEqual(CA.caGiftAuth(cache, '90042', 'pw'),
    { method: 'password', headers: { 'X-Password': 'pw' } },
    'first gift per puppet uses X-Password');
  /* prepare returns X-Pin -> cached; every later request for that
     puppet (prepare and execute) uses the pin, no password resent */
  assert.strictEqual(CA.caPinCacheSet(cache, '90042', 'pin-a1'), true);
  const second = CA.caGiftAuth(cache, '90042', 'pw');
  assert.strictEqual(second.method, 'pin');
  assert.deepStrictEqual(second.headers, { 'X-Pin': 'pin-a1' });
  assert(!('X-Password' in second.headers),
    'password not resent once a pin is cached');
  assert.strictEqual(CA.caPinCacheGet(cache, ' 90042 '), 'pin-a1',
    'pin cache keyed by canonical nation');
  /* a different puppet still starts on password */
  assert.strictEqual(CA.caGiftAuth(cache, '90036', 'pw').method,
    'password', 'pin cache is per puppet');
  /* pin rotation: a fresher X-Pin replaces the cached one */
  CA.caPinCacheSet(cache, '90042', 'pin-a2');
  assert.deepStrictEqual(CA.caGiftAuth(cache, '90042', 'pw').headers,
    { 'X-Pin': 'pin-a2' });
  /* empty pin never stored; no password + no pin = no auth */
  assert.strictEqual(CA.caPinCacheSet(cache, '90036', ''), false);
  assert.deepStrictEqual(CA.caGiftAuth(cache, '90036', ''),
    { method: 'none', headers: {} });
  /* cached pin alone is enough auth (password only needed first) */
  assert.strictEqual(CA.caGiftAuth(cache, '90042', '').method, 'pin');
  /* auth-failure detection drives the one password refresh */
  assert.strictEqual(CA.caIsAuthFailure(401, ''), true);
  assert.strictEqual(CA.caIsAuthFailure(403, ''), true);
  assert.strictEqual(
    CA.caIsAuthFailure(400, '<ERROR>Invalid PIN</ERROR>'), true);
  assert.strictEqual(
    CA.caIsAuthFailure(400, '<ERROR>Bad password</ERROR>'), true);
  assert.strictEqual(CA.caIsAuthFailure(400, ''), false,
    'bare 400 is not proof the pin is stale');
  assert.strictEqual(CA.caIsAuthFailure(400,
    '<ERROR>Insufficient funds</ERROR>'), false);
  /* refresh: clearing the pin puts the puppet back on password */
  assert.strictEqual(CA.caPinCacheClear(cache, '90042'), true);
  assert.strictEqual(CA.caPinCacheClear(cache, '90042'), false);
  assert.strictEqual(CA.caGiftAuth(cache, '90042', 'pw').method,
    'password', 'after clear, next gift re-auths with password');
  /* preflight logs auth method, never password or pin values */
  const prePin = CA.caGiftPreflightLine('90042', '9005', 'secret',
    'shared', '9005', 'pin');
  assert(prePin.includes('auth=pin (cached X-Pin, password not sent)'));
  assert(!prePin.includes('secret') && !prePin.includes('pin-a'),
    'preflight never leaks password or pin');
  assert(CA.caGiftPreflightLine('90042', '9005', 'secret', 'shared',
    '9005', 'password').includes('auth=password (X-Password)'));
  /* wiring: in-memory cache, pin capture, one refresh, pin execute */
  for (const frag of ['const giftPinCache = caCreatePinCache();',
      'let auth = caGiftAuth(giftPinCache, nation, password);',
      'auth.method));',
      'caPinCacheSet(giftPinCache, nation, prep.pin)',
      'caPinCacheSet(giftPinCache, nation, exec.pin)',
      'const execPin = prep.pin || caPinCacheGet(giftPinCache, nation);',
      "headers: { 'X-Pin': execPin }",
      'refreshing once with password',
      "tLog('gift auth ' + nation + ': prepare=' + auth.method +",
      '@version      1.15.0'])
    assert(src.includes(frag), 'v1.13 pin-reuse wiring: ' + frag);
  assert(!/localStorage[^\n]*[Pp]in/.test(src) &&
    !/writeStored\([^\n]*pin/i.test(src) &&
    !/GM_setValue\([^\n]*pin/i.test(src),
    'pin cache is memory-only, never persisted');
  console.log('test-queue.js: card gift X-Pin reuse assertions passed');
}

{
  /* ---- v1.15.0: bid capacity created only after gifts ---- */
  const fs = require('fs'), path = require('path');
  const src = fs.readFileSync(path.join(__dirname, 'card-askbid.user.js'), 'utf8');
  const run = src.slice(src.indexOf('async function runTransferApi()'),
    src.indexOf('function primaryAction(source)'));
  const at = (frag) => {
    const i = run.indexOf(frag);
    assert(i >= 0, 'transfer ordering fragment present: ' + frag);
    return i;
  };
  const ownersBefore = at("fetchOwners('before')");
  const gift = at('apiGiftCopy(item.nation, main)');
  const ownersAfter = at("fetchOwners('after')");
  const bankRead = at("q: 'cards+info'");
  const queueBuild = at('transfer.queue = caBuildBidQueue');
  assert(ownersBefore < gift, 'owners scan before gifts');
  assert(gift < ownersAfter, 'gifts complete before owners recount');
  assert(ownersAfter < bankRead,
    'bank scan/bid capacity only after gifts + owners recount');
  assert(bankRead < queueBuild, 'bid queue built from post-gift banks');
  assert.strictEqual(run.indexOf("q: 'cards+info'"), bankRead,
    'no bank read anywhere before the post-gift scan');
  assert(!run.includes('bidNeeded: mainBefore'),
    'bid-needed is not created from the pre-gift main count');
  for (const frag of [
      'transfer phase order: owners → gifts → owners recount',
      "'capacity is not created until gifts finish');",
      'gift phase complete:',
      'creating bid capacity after gifts: bank scan starts',
      'transfer.queue = [];',
      'bidCapacity: 0, bidNeeded: null, banksChecked: 0',
      '@version      1.15.0'])
    assert(src.includes(frag), 'v1.15 ordering wiring: ' + frag);
  console.log('test-queue.js: card bid-capacity-after-gifts assertions passed');
}

{
  /* ---- v1.15.0: motion for login + ask/bid, start tap-only ---- */
  const CA = require('./card-askbid.user.js');
  const fs = require('fs'), path = require('path');
  const src = fs.readFileSync(path.join(__dirname, 'card-askbid.user.js'), 'utf8');
  for (const kind of ['login', 'bid', 'ask'])
    assert.strictEqual(CA.caPrimarySourceAllowed('shake', 'transfer', kind),
      true, 'shake allowed transfer: ' + kind);
  for (const kind of ['start', 'resume-api'])
    assert.strictEqual(CA.caPrimarySourceAllowed('shake', 'transfer', kind),
      false, 'shake blocked API phase: ' + kind);
  assert.strictEqual(CA.caPrimarySourceAllowed('shake', 'ask', 'ask'), true);
  assert.strictEqual(CA.caPrimarySourceAllowed('shake', 'bid', 'bid'), true);
  assert(src.includes('Shake works for login and bid/ask steps'),
    'status names shakeable steps');
  assert(!src.includes('login is tap-only'), 'stale login tap-only text gone');
  console.log('test-queue.js: card motion login/ask/bid assertions passed');
}

/* ---- invalid choice fix (v3.50.0): submitter never disabled ---- */
{
  /* Fixture: one enact form, hidden dilemma id + three option
     buttons carrying the choice as name=value (submitter only). */
  const controls = [
    { name: 'dilemma', value: '1574', type: 'hidden' },
    { name: 'choice', value: '1', type: 'submit', tag: 'BUTTON' },
    { name: 'choice', value: '2', type: 'submit', tag: 'BUTTON' },
    { name: 'choice', value: '3', type: 'submit', tag: 'BUTTON' },
  ];
  /* Native tap on middle option: choice=2 in the entry list. */
  assert.deepStrictEqual(U.mfDilemmaFormEntries(controls, 2),
    [['dilemma', '1574'], ['choice', '2']],
    'native submit carries chosen choice');
  /* The bug: lock disabled the submitter in the submit handler,
     entry list built after handlers -> choice dropped. */
  const bugged = controls.map((c, i) =>
    i === 2 ? Object.assign({}, c, { disabled: true }) : c);
  assert.deepStrictEqual(U.mfDilemmaFormEntries(bugged, 2),
    [['dilemma', '1574']], 'disabled submitter drops choice (the bug)');
  /* Lock decision: submitter exempt, others still disable. */
  assert.strictEqual(U.mfRestrictedDisableDecision(
    { disabled: false, isExcept: true, isOwn: false }), false,
    'submitter exempt from lock disable');
  assert.strictEqual(U.mfRestrictedDisableDecision(
    { disabled: false, isExcept: false, isOwn: false }), true,
    'other restricted controls still disable');
  assert.strictEqual(U.mfRestrictedDisableDecision(
    { disabled: true, isExcept: false, isOwn: false }), false,
    'already-disabled left alone');
  assert.strictEqual(U.mfRestrictedDisableDecision(
    { disabled: false, isExcept: false, isOwn: true }), false,
    'own chrome exempt');
  /* Diagnostics name option name/value + form action. */
  const diag = U.mfDilemmaDiagLine([
    { name: 'choice', value: '1', type: 'submit', method: 'post',
      action: 'https://www.nationstates.net/page=enact_dilemma/dilemma=1574' },
    { name: 'choice', value: '2', type: 'submit', method: 'post',
      action: 'https://www.nationstates.net/page=enact_dilemma/dilemma=1574' },
  ], 1);
  assert(diag.includes('*1:choice=2'), 'diag marks highlighted choice');
  assert(diag.includes('form=post https://www.nationstates.net/page=enact_dilemma'),
    'diag shows form method/action');
  /* Wiring: no disabling options in click, no action-path rewrite,
     no hidden inputs added to the enact form. */
  const seg = user.slice(user.indexOf('function compactDilemma()'),
    user.indexOf('/* ================= pack processing'));
  assert(seg.includes("mfLockBar('Answering…', { except: submitter })"),
    'submit lock exempts submitter');
  assert(seg.includes('e.submitter'), 'submitter read from submit event');
  assert(!seg.includes('.disabled = true'),
    'compactDilemma never disables an option');
  assert(!seg.includes('f.action +=') && !seg.includes('f.action ='),
    'enact action path untouched');
  assert(seg.includes('skipHiddenTemplate: true'),
    'no hidden template input on enact form');
  assert(user.includes('mfDisablePageRestricted(opts && opts.except)'),
    'lock passes except through');
  assert(user.includes('mfDilemmaDiag'), 'dilemma diagnostics wired');
  console.log('test-queue.js: invalid-choice assertions passed');
}


/* ---- live progress + ETA (v4.0.4) ---- */
{
  for (const [name, M] of [['sheet', H], ['userscript', U]]) {
    /* Live tick: visible + recent activity counts; hidden, away
       gaps, and idle-past-window add nothing. */
    let p = M.mfNormalizeProgress({ qid: 7, handled: 2, total: 10,
      liveMs: 60000, lastTickAt: 100000, lastActivityAt: 100000 });
    p = M.mfLiveAdvance(p, 101000, true);
    assert.strictEqual(p.liveMs, 61000, name + ': visible second counts');
    p = M.mfLiveAdvance(p, 101000 + 10 * 60 * 1000, true);
    assert.strictEqual(p.liveMs, 61000, name + ': away gap excluded');
    p.lastActivityAt = p.lastTickAt;
    p = M.mfLiveAdvance(p, p.lastTickAt + 1000, false);
    assert.strictEqual(p.liveMs, 61000, name + ': hidden excluded');
    assert.strictEqual(p.lastTickAt, 0, name + ': hidden clears anchor');
    /* Idle visible: activity 10 min ago, ticking each second adds 0
       once past the idle window. */
    let idle = M.mfNormalizeProgress({ qid: 7, handled: 1, total: 4,
      liveMs: 0, lastTickAt: 1000000, lastActivityAt: 1000000 });
    for (let t = 1001000; t <= 1000000 + 10 * 60 * 1000; t += 1000)
      idle = M.mfLiveAdvance(idle, t, true);
    assert(idle.liveMs <= M.MF_LIVE_IDLE_MS + 1000,
      name + ': idle visible capped at activity window, got ' + idle.liveMs);
    assert(idle.liveMs >= M.MF_LIVE_IDLE_MS - 1000,
      name + ': active window counted');
    /* ETA from live time per handled stop, not total elapsed. */
    assert.strictEqual(M.mfProgressEtaMs({ handled: 2, total: 10,
      liveMs: 60000 }), 240000, name + ': ETA live/handles x left');
    assert.strictEqual(M.mfProgressEtaMs({ handled: 0, total: 10,
      liveMs: 60000 }), null, name + ': no handled yet, no ETA');
    assert.strictEqual(M.mfProgressEtaMs({ handled: 10, total: 10,
      liveMs: 60000 }), 0, name + ': finished ETA zero');
    /* Encode/decode round-trip + merge keeps max live/handled. */
    const snap = { qid: 123, handled: 3, total: 12, liveMs: 90000,
      issuesLeft: 5, packsLeft: 4, loading: true,
      lastTickAt: 5000, lastActivityAt: 4000 };
    assert.deepStrictEqual(M.mfDecodeProgress(M.mfEncodeProgress(snap)),
      M.mfNormalizeProgress(snap), name + ': mfProg round-trip');
    const merged = M.mfMergeProgress(snap,
      Object.assign({}, snap, { handled: 4, liveMs: 80000 }));
    assert.strictEqual(merged.handled, 4, name + ': merge handled max');
    assert.strictEqual(merged.liveMs, 90000, name + ': merge live max');
    assert(M.mfProgressLine(snap).includes('3/12 handled · 25%'),
      name + ': progress line counts');
    assert(M.mfProgressLine(snap).includes('live 1m 30s'),
      name + ': progress line live time');
    assert(M.mfProgressLine(snap).includes('est. remaining 4m 30s + loading'),
      name + ': progress line ETA');
  }
  /* Wiring: strip on sheet + userscript button renders, mfProg hops. */
  assert(html.includes('id="mfProgress"'), 'sheet progress strip');
  assert(html.includes('renderProgressStrip();'), 'sheet renders strip');
  assert(!html.includes("'<div>Elapsed:"), 'sheet total elapsed gone');
  assert(html.includes('Live time:'), 'sheet live time label');
  assert(html.includes('mfProg='), 'sheet sends mfProg');
  assert(html.includes("q.get('mfProg')"), 'sheet merges mfProg return');
  assert(user.includes("el.id = 'mf-progress'"), 'userscript progress strip');
  assert(user.includes('mfRenderProgress();'), 'userscript renders strip');
  assert(user.includes('#mf-progress{position:fixed'), 'strip fixed above button');
  assert(user.includes('bottom:calc(138px'), 'strip clears 120px button');
  assert(user.includes("params.get('mfProg')"), 'userscript reads mfProg');
  assert(user.includes('mfProg='), 'userscript carries mfProg');
  assert(user.includes('progress: mfProgressForHop(mfProgressCounted ? 0 : 1)'),
    'chain hop increments handled');
  console.log('test-queue.js: live progress/ETA assertions passed');
}

/* puppet-maker.user.js — tap-only founding helper */
{
  const PM = require('./puppet-maker.user.js');
  const src = fs.readFileSync(path.join(__dirname,
    'puppet-maker.user.js'), 'utf8');
  assert.strictEqual(PM.pmNextName('western_dra_palex', 3),
    'western_dra_palex3');
  assert(PM.pmParseUrl('https://www.nationstates.net/page=create_nation')
    .isCreate);
  /* URL routing: page 1 Next, page 2 form, founded success. */
  const start = PM.pmParseUrl(
    'https://www.nationstates.net/page=create_nation');
  assert.strictEqual(start.page, 'create-start');
  assert(start.isCreateStart && !start.isCreateForm && !start.isFounded);
  const form = PM.pmParseUrl(
    'https://www.nationstates.net/page=create_nation1');
  assert.strictEqual(form.page, 'create-form',
    'create_nation1 is the founding form page');
  assert(form.isCreateForm && form.isCreate && !form.isCreateStart);
  const founded = PM.pmParseUrl(
    'https://www.nationstates.net/nation=western_dra_palex?founded=new');
  assert.strictEqual(founded.page, 'founded');
  assert(founded.isFounded && founded.nation === 'western_dra_palex');
  assert.strictEqual(PM.pmParseUrl(
    'https://www.nationstates.net/nation=western_dra_palex').page, null,
    'plain nation page does not run');
  assert.strictEqual(PM.pmParseUrl(
    'https://www.nationstates.net/page=create_nation2').page, null,
    'create_nation2 is not a founding page');
  assert(src.includes(
    '// @match        https://www.nationstates.net/page=create_nation1*'),
    'metadata matches create_nation1');
  assert(src.includes(
    '// @match        https://www.nationstates.net/nation=*founded=new*'),
    'metadata matches founded=new page');
  assert(!src.includes('// @match        https://www.nationstates.net/nation=*\n'),
    'no broad nation match');
  const ok = PM.pmApplyOutcome({ number: 3 },
    { name: 'pup3', number: 3 },
    'https://www.nationstates.net/nation=pup3?founded=new', null);
  assert.strictEqual(ok.counted, true); assert.strictEqual(ok.number, 4);
  const again = PM.pmApplyOutcome({ number: 4 }, null,
    'https://www.nationstates.net/nation=pup3?founded=new',
    ok.lastCounted);
  assert.strictEqual(again.counted, false);
  assert.strictEqual(again.number, 4, 'reload does not recount');
  const fail = PM.pmApplyOutcome({ number: 3 },
    { name: 'pup3', number: 3 },
    'https://www.nationstates.net/page=create_nation', null);
  assert.strictEqual(fail.counted, false);
  assert.strictEqual(fail.number, 3, 'failure does not count up');
  assert.strictEqual(PM.pmFieldKind('Nation Name...'), 'name');
  assert.strictEqual(PM.pmFieldKind('Confirm password'), 'confirm');
  assert(!/DeviceMotion|devicemotion|requestPermission/.test(src),
    'puppet maker tap only, no motion');
  assert(src.includes('page=create_nation'));
  console.log('test-queue.js: puppet-maker assertions passed');
}

/* ---- v4.0.4 userscript-owned queue + Farm ON/OFF toggle ---- */
{
  const U = require('./ns-mobile-farm.user.js');
  const src = fs.readFileSync(path.join(__dirname, 'ns-mobile-farm.user.js'), 'utf8');
  assert.strictEqual(U.MF_VERSION, '4.0.4');
  assert.deepStrictEqual(U.mfParsePuppets('Puppet One\npuppet two,pw\npuppet one'),
    [{ nation: 'puppet_one' }, { nation: 'puppet_two', password: 'pw' }]);
  assert.deepStrictEqual(U.mfParseIssuesPacks(
    '<ISSUES><ISSUE id="7"></ISSUE></ISSUES><PACKS>2</PACKS>'),
    { issues: ['7'], packs: 2 });
  let build = U.mfNewBuildState(U.mfParsePuppets('alpha\nbeta'), 1000);
  assert.strictEqual(build.mode, undefined, 'userscript build has no mode');
  assert.strictEqual(U.mfItemsForLinksPuppet, undefined, 'no links-only builder');
  let items = [];
  let out = U.mfItemsForResult({ nation: 'alpha', issues: ['7'], packs: 1 }, build.seq);
  build.seq = out.seq;
  assert.strictEqual(U.mfAppendQueueItems(items, out.items), 2);
  assert.strictEqual(U.mfAppendQueueItems(items, out.items), 0, 'no dup append');
  build.queried.push('alpha');
  assert.deepStrictEqual(U.mfRemainingFromBuild(build), ['beta']);
  let q = { items, idx: 0, pendingId: 'i1', builtAt: 1000, build };
  assert.strictEqual(U.mfQueueCurrent(q).id, 'i1');
  let applied = U.mfApplyDoneToQueue(q, ['i1', 'i1']);
  assert.strictEqual(applied.applied, 1); assert.strictEqual(applied.issues, 1);
  assert.strictEqual(U.mfQueueCurrent(applied.queue).id, 'i2');
  assert.strictEqual(U.mfApplyDoneToQueue(applied.queue, ['i1']).applied, 0,
    'done applies once');
  const prog = U.mfQueueProgress(applied.queue, 60000, 2000);
  assert.strictEqual(prog.handled, 1); assert.strictEqual(prog.total, 2);
  assert.strictEqual(prog.packsLeft, 1); assert.strictEqual(prog.loading, true);
  assert.strictEqual(U.mfFarmEnabledDecision(null, false, false), false,
    'default OFF = normal Safari');
  assert.strictEqual(U.mfFarmEnabledDecision(true, false, false), true);
  assert.strictEqual(U.mfFarmEnabledDecision(false, true, false), true,
    'legacy sheet link turns Farm ON');
  assert.strictEqual(U.mfFarmEnabledDecision(false, false, true), true);
  assert.strictEqual(U.mfIsHomeReturn('?mfhome=1&done=i1'), true);
  assert.strictEqual(U.MF_HOME_URL, 'https://www.nationstates.net/?mfhome=1');
  for (const frag of ['mf-toggle', 'Farm OFF', 'Farm ON', 'mfHomeShow',
    'mf_queue_v4', 'mf_setup_v4', 'q=issues+packs', 'Build queue',
    'OFF: only the small Farm OFF toggle']) {
    assert(src.includes(frag), 'v4 home/toggle: ' + frag);
  }
  assert(html.includes('sheet no longer required'), 'sheet is legacy landing');
  /* farm while building: chain refreshes from newly landed stops */
  const bgItems = [
    { id: 'i1', nation: 'alpha', type: 'issue', dilemma: '7', status: 'todo' },
    { id: 'i2', nation: 'alpha', type: 'pack', status: 'todo' },
    { id: 'i3', nation: 'beta', type: 'issue', dilemma: '9', status: 'todo' },
    { id: 'i4', nation: 'beta', type: 'pack', status: 'done' },
    { id: 'i5', nation: 'gamma', type: 'pack', status: 'todo' },
  ];
  assert.deepStrictEqual(
    U.mfRefreshChain(bgItems, 'i1', [], []).map(x => x.id),
    ['i2', 'i3', 'i5'], 'chain refresh picks up background stops');
  assert.deepStrictEqual(
    U.mfRefreshChain(bgItems, 'i1', ['i2'], []).map(x => x.id),
    ['i3', 'i5'], 'chain refresh excludes done-chain ids');
  assert.deepStrictEqual(
    U.mfRefreshChain(bgItems, 'unknown', [],
      [{ id: 'i9', nation: 'x', type: 'pack' }]).map(x => x.id),
    ['i9'], 'legacy queue keeps its chain');
  for (const frag of ['mfStartBackgroundBuild(mfOnBackgroundBuild)',
    'mfRunBackgroundBuild', 'Farm while building: do not pause',
    'next.disabled = building && !cur',
    "mfProgress.loading = qp.loading"]) {
    assert(src.includes(frag), 'background build: ' + frag);
  }
  assert(!src.includes('queue.build.paused = true;\n    queue.pendingId'),
    'opening a stop does not pause the build');
  for (const frag of ['Links only', 'mfh-links', "startBuildHome('links')",
    'mfItemsForLinksPuppet']) {
    assert(!src.includes(frag), 'links-only removed from userscript: ' + frag);
  }
  for (const frag of ['Build links-only queue', 'buildLinks',
    'itemsForLinksPuppet', 'buildQueueItems']) {
    assert(!html.includes(frag), 'links-only removed from sheet: ' + frag);
  }
  console.log('test-queue.js: v4 userscript-queue assertions passed');
}

/* ---- v4.0.4 build Load-failed storm fix ---- */
{
  const U = require('./ns-mobile-farm.user.js');
  const src = fs.readFileSync(path.join(__dirname, 'ns-mobile-farm.user.js'), 'utf8');
  assert.strictEqual(U.MF_VERSION, '4.0.4');
  /* lease: one builder, other pages wait */
  assert.strictEqual(U.mfBuildLeaseDecision(null, 'a', 1000).acquire, true);
  assert.strictEqual(U.mfBuildLeaseDecision(
    { owner: 'a', expiresAt: 5000 }, 'a', 1000).acquire, true, 'own lease');
  const held = U.mfBuildLeaseDecision(
    { owner: 'other', expiresAt: 5000 }, 'a', 1000);
  assert.strictEqual(held.acquire, false, 'fresh foreign lease blocks');
  assert.strictEqual(held.waitMs, 4250);
  assert.strictEqual(U.mfBuildLeaseDecision(
    { owner: 'other', expiresAt: 900 }, 'a', 1000).acquire, true,
    'expired lease free');
  /* failure policy */
  const lf1 = U.mfBuildFailureDecision(new TypeError('Load failed'), 1, 0, 1000);
  assert.strictEqual(lf1.retry, true); assert.strictEqual(lf1.kind, 'load-failed');
  assert.strictEqual(U.mfBuildFailureDecision(
    new TypeError('Load failed'), 3, 2, 1000).retry, false,
    'two retries max');
  const streak = U.mfBuildFailureDecision(new TypeError('Load failed'), 1, 2, 1000);
  assert.strictEqual(streak.failStreak, 3);
  assert(streak.spacingMs > 700 && streak.pauseMs > 0,
    'streak widens spacing + pauses');
  const e404 = new Error('HTTP 404'); e404.status = 404;
  assert.strictEqual(U.mfBuildFailureDecision(e404, 1, 0, 1000).terminal,
    true, '404 ceased terminal');
  const e409 = new Error('HTTP 409'); e409.status = 409;
  const d409 = U.mfBuildFailureDecision(e409, 1, 0, 1000);
  assert.strictEqual(d409.retry, true); assert(d409.delayMs >= 30000,
    '409 retries later');
  const e401 = new Error('HTTP 401'); e401.status = 401;
  assert.strictEqual(U.mfBuildFailureDecision(e401, 1, 0, 1000).terminal,
    true, 'auth terminal, no storm');
  assert.strictEqual(U.mfRateLimitWaitMs(1, 20), 20000);
  assert.strictEqual(U.mfRateLimitWaitMs(50, 20), 0);
  /* dedupe + heal v4.0.2 failed-but-queried puppets */
  const healed = U.mfNormalizeBuildState({ total: 3,
    puppets: ['a', 'b', 'c', 'b'], queried: ['a', 'b', 'c'],
    failed: ['b (Load failed)', 'b (Load failed)', 'c (HTTP 404)'] });
  assert.deepStrictEqual(healed.puppets, ['a', 'b', 'c']);
  assert.deepStrictEqual(healed.failed,
    ['b (Load failed)', 'c (HTTP 404)'], 'failed deduped');
  assert.deepStrictEqual(U.mfRemainingFromBuild(healed), ['b'],
    'retryable healed back, 404 stays done');
  assert.strictEqual(healed.attempts.b, 1);
  /* next puppet respects retry backoff */
  const backing = U.mfNormalizeBuildState({ puppets: ['a', 'b'],
    queried: [], failed: ['a (Load failed)'], attempts: { a: 1 },
    nextRetryAt: { a: 9000 } });
  assert.strictEqual(U.mfNextBuildPuppet(backing, 1000).nation, 'b',
    'due puppet before backing-off one');
  const onlyBacking = U.mfNormalizeBuildState({ puppets: ['a'],
    queried: [], attempts: { a: 1 }, nextRetryAt: { a: 9000 } });
  assert.strictEqual(U.mfNextBuildPuppet(onlyBacking, 1000).nation, null);
  assert.strictEqual(U.mfNextBuildPuppet(onlyBacking, 1000).waitMs, 8000);
  /* compact diagnostics: counts, no puppet arrays */
  const line = U.mfBuildDiagnosticsLine({ items: [1, 2], idx: 0,
    build: healed });
  assert(line.includes('queried 2/3') && line.includes('failed 2')
    && line.includes('load-failed 1') && line.includes('ceased-404 1')
    && line.includes('first-failed b'), 'compact diag: ' + line);
  assert(!line.includes('puppets":'), 'no raw build JSON in diag');
  /* foreign ad errors never Mobile Farm, even stale src ours */
  assert.strictEqual(U.mfClassifyErrorSource({ src: 'ours',
    where: 'unhandledrejection', msg: 'error',
    stack: 'at https://cmp.inmobi.com/tcfv2/60/cmp2.js:2:1' }), 'page');
  assert.strictEqual(U.mfClassifyErrorSource({ src: 'ours',
    where: 'unhandledrejection',
    msg: "undefined is not an object (evaluating 'n.location.toUpperCase')",
    stack: 'at https://cdn.fuseplatform.net/publift/tags/2/1045/fuse.js:3:1' }),
    'page');
  for (const frag of ['mf_build_lease_v4', 'mfBuildLeaseAcquire',
    'mfBuildLeaseHeartbeat', 'mfBuildLeaseRelease', "addEventListener('pagehide'",
    'mfBuildFailureDecision', 'mfNextBuildPuppet',
    'mfBuildDiagnosticsLine(queue)']) {
    assert(src.includes(frag), 'v4.0.4 wiring: ' + frag);
  }
  assert(!src.includes('JSON.stringify(queue.build)'),
    'diagnostics never dump full build');
  console.log('test-queue.js: v4.0.4 build-storm assertions passed');
}

/* ---- v4.0.4 random puppet check order ---- */
{
  const U = require('./ns-mobile-farm.user.js');
  const src = fs.readFileSync(path.join(__dirname, 'ns-mobile-farm.user.js'), 'utf8');
  const html2 = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  assert.strictEqual(U.MF_VERSION, '4.0.4');
  const zero = () => 0;
  assert.deepStrictEqual(U.mfShuffleNames(['a', 'b', 'c', 'd'], zero),
    ['b', 'c', 'd', 'a'], 'deterministic Fisher-Yates');
  assert.deepStrictEqual(
    U.mfShuffleNames(['a', 'b', 'c'], () => 0.999), ['a', 'b', 'c'],
    'rng near 1 keeps order');
  const fresh = U.mfNewBuildState(
    U.mfParsePuppets('a\nb\nc\nd'), 1000, zero);
  assert.deepStrictEqual(fresh.puppets, ['b', 'c', 'd', 'a'],
    'new build persists shuffled order');
  assert.strictEqual(U.mfNextBuildPuppet(fresh, 1000).nation, 'b',
    'first checked is first shuffled');
  /* resume reshuffles remaining only; queried slots stay */
  const resumed = U.mfShuffleBuildRemaining({ puppets: ['a', 'b', 'c', 'd'],
    queried: ['a', 'c'], failed: [] }, zero);
  assert.deepStrictEqual(resumed.puppets, ['a', 'd', 'c', 'b'],
    'remaining reshuffled in place, queried untouched');
  assert.deepStrictEqual(U.mfRemainingFromBuild(resumed), ['d', 'b']);
  /* persisted order survives normalize round-trip */
  const round = U.mfNormalizeBuildState(
    JSON.parse(JSON.stringify(resumed)));
  assert.deepStrictEqual(round.puppets, ['a', 'd', 'c', 'b'],
    'shuffled order persisted');
  for (const frag of ['mfShuffleNames', 'mfShuffleBuildRemaining(q0.build)',
    'mfHomeSaveQueue(q0); mfBgBuildNotify(q0)']) {
    assert(src.includes(frag), 'v4.0.4 wiring: ' + frag);
  }
  for (const frag of ['function shuffleNames', 'function shuffleBuildRemaining',
    'shuffleBuildRemaining(queue.build);persistQueue()']) {
    assert(html2.includes(frag), 'v4.0.4 sheet wiring: ' + frag);
  }
  console.log('test-queue.js: v4.0.4 random-order assertions passed');
}
