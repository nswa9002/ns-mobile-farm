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
const puppets = H.parsePuppets('Cardmania 1\ncardmania 2,specialsecret\n\ncardmania 1\n9007');
assert.deepStrictEqual(puppets, [
  { nation: 'cardmania_1' },
  { nation: 'cardmania_2', password: 'specialsecret' },
  { nation: '9007' },
]);
assert(html.includes('type="password"'), 'sheet has shared password field');
assert(html.includes('X-Password'), 'sheet queries API with X-Password');
assert.strictEqual(H.passwordFor(puppets[1], 'sharedpw'), 'specialsecret', 'override wins');
assert.strictEqual(H.passwordFor(puppets[0], 'sharedpw'), 'sharedpw', 'shared fallback');

/* API fixture: parse issues+packs XML, build grouped exact queue */
const fixture = '<NATION><ISSUES><ISSUE id="101"><TITLE>x</TITLE></ISSUE>' +
  '<ISSUE id="102"><TITLE>y</TITLE></ISSUE></ISSUES><PACKS>3</PACKS></NATION>';
assert.deepStrictEqual(H.parseIssuesPacks(fixture), { issues: ['101', '102'], packs: 3 });
assert.deepStrictEqual(H.parseIssuesPacks('<NATION></NATION>'), { issues: [], packs: 0 });
const apiItems = H.buildApiQueueItems([
  { nation: 'cardmania_1', issues: ['101', '102'], packs: 1 },
  { nation: '9007', issues: [], packs: 2 },
]);
assert.deepStrictEqual(apiItems.map(i => i.nation + ':' + i.type + (i.dilemma ? ':' + i.dilemma : '')), [
  'cardmania_1:issue:101', 'cardmania_1:issue:102', 'cardmania_1:pack',
  '9007:pack', '9007:pack',
]);
const iu = H.itemUrl(apiItems[0], '9005', 'https://example.com/farm/');
assert(iu.startsWith('https://www.nationstates.net/nation=cardmania_1/page=show_dilemma/dilemma=101/template-overall=none/?'));
const pu = H.itemUrl(apiItems[2], '9005', 'https://example.com/farm/');
/* pack stop: plain deck page, no open_loot_box, no template-overall=none
   (bare template may break the loot-box button/reveal), mfkind=pack so
   the one button offers Open immediately */
assert(pu.startsWith('https://www.nationstates.net/page=deck/nation=cardmania_1/?'));
assert(!pu.includes('open_loot_box'), 'pack URL has no open_loot_box');
assert(!pu.includes('template-overall'), 'pack URL has no template-overall');
assert(pu.includes('mfkind=pack'), 'pack URL carries mfkind=pack');
assert(pu.includes('mobilefarm=1') && pu.includes('mfitem=' + apiItems[2].id));
assert(pu.includes('script=MobileFarm__by_9003__usedBy_9005'));

/* links-only queue: issues page then deck page per puppet, grouped by nation */
const items = H.buildQueueItems(puppets);
assert.deepStrictEqual(items.map(i => i.nation + ':' + i.type), [
  'cardmania_1:issues-page', 'cardmania_1:deck',
  'cardmania_2:issues-page', 'cardmania_2:deck',
  '9007:issues-page', '9007:deck',
]);
assert.strictEqual(new Set(items.map(i => i.id)).size, items.length, 'unique ids');
assert.deepStrictEqual(H.buildQueueItems([]), []);

/* URLs carry marker, return, script identification, userclick */
const u = H.itemUrl(items[0], '9005', 'https://example.com/farm/');
assert(u.startsWith('https://www.nationstates.net/nation=cardmania_1/page=dilemmas/template-overall=none/?'));
assert(u.includes('mobilefarm=1') && u.includes('mfitem=' + items[0].id));
assert(u.includes('script=MobileFarm__by_9003__usedBy_9005'));
assert(/userclick=\d+/.test(u));
const du = H.itemUrl(items[1], '9005', 'https://example.com/farm/');
assert(du.startsWith('https://www.nationstates.net/page=deck/nation=cardmania_1/?'));
assert(du.includes('mfkind=deck'), 'deck URL carries mfkind=deck');
assert(du.includes('mobilefarm=1'));

/* fixed-button geometry is identical in sheet and userscript */
const user = fs.readFileSync(path.join(__dirname, 'ns-mobile-farm.user.js'), 'utf8');
for (const frag of ['calc(50vw - 18px)', '200px', 'touch-action:none',
  'calc(16px + env(safe-area-inset-bottom))',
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
let build = H.newBuildState(streamPuppets, 'api');
assert.strictEqual(build.mode, 'api');
assert.strictEqual(build.total, 3);
assert.deepStrictEqual(build.puppets, ['alpha', 'beta', 'gamma']);
assert.deepStrictEqual(build.queried, []);
assert.strictEqual(build.complete, false);
assert.deepStrictEqual(H.remainingFromBuild(build), ['alpha', 'beta', 'gamma']);

/* first puppet lands: items usable immediately, seq carried in build state */
let queueItems = [];
let out = H.itemsForResult({ nation: 'alpha', issues: ['11'], packs: 1 }, build.seq);
build.seq = out.seq;
assert.strictEqual(H.appendItems(queueItems, out.items), 2);
build.queried.push('alpha');
assert.deepStrictEqual(queueItems.map(i => i.id), ['i1', 'i2']);
assert.deepStrictEqual(H.remainingFromBuild(build), ['beta', 'gamma']);

/* persist + restore mid-build (leaving for NS kills fetches; return resumes) */
queueItems[0].status = 'done';           /* handled before leaving */
const restored = JSON.parse(JSON.stringify({ items: queueItems, build }));
assert.deepStrictEqual(H.remainingFromBuild(restored.build), ['beta', 'gamma'],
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

/* links-only streaming uses the same state shape */
const linkBuild = H.newBuildState(streamPuppets, 'links');
out = H.itemsForLinksPuppet(streamPuppets[0], linkBuild.seq);
assert.deepStrictEqual(out.items.map(i => i.type), ['issues-page', 'deck']);
assert.strictEqual(out.seq, 2);

/* streaming UI markers */
assert(html.includes('Loading puppets'), 'build progress shown distinctly');
assert(html.includes('maybeResumeBuild'), 'resume on return wired');
assert(html.includes('items ready'), 'ready-count shown while loading');
console.log('test-queue.js: streaming assertions passed');

/* ---- swipe-or-tap on the big buttons ---- */
assert.strictEqual(H.MF_SWIPE_MIN_PX, 48);
assert.strictEqual(H.isSwipeUp(0, -60, 300), true, 'deliberate swipe up fires');
assert.strictEqual(H.isSwipeUp(10, -48, 200), true, 'threshold swipe fires');
assert.strictEqual(H.isSwipeUp(0, -30, 200), false, 'short drag is not a swipe');
assert.strictEqual(H.isSwipeUp(80, -50, 300), false, 'sideways drag is not a swipe');
assert.strictEqual(H.isSwipeUp(0, 60, 300), false, 'swipe down does not fire');
assert.strictEqual(H.isSwipeUp(0, -80, 2000), false, 'slow drag does not fire');
for (const frag of ['attachSwipe', 'MF_SWIPE_MIN_PX = 48', 'suppressClickUntil',
  'tap or swipe']) {
  assert(html.includes(frag) || html.includes(frag.replace(' = ', '=')), 'sheet swipe: ' + frag);
  assert(user.includes(frag), 'userscript swipe: ' + frag);
}
assert(user.includes('attachSwipe(submit'), 'login button swipe wired');
assert(user.includes('attachSwipe(primaryBtn') && user.includes('attachSwipe(packBtn'),
  'primary+pack swipe wired (persistent buttons, swapping actions)');
console.log('test-queue.js: swipe assertions passed');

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

/* ---- deck open-pack control: first pack via open button / open URL ---- */
const U = require(path.join(__dirname, 'ns-mobile-farm.user.js'));
const cand = (o) => Object.assign({ tag: 'BUTTON', href: '', formAction: '',
  className: '', id: '', name: '', text: '', value: '',
  disabled: false, hidden: false, isOurs: false }, o);
/* (a) href open_loot_box link beats .lootboxbutton and text matches */
let pick = U.mfPickOpenPack([
  cand({ className: 'lootboxbutton', text: 'Open pack' }),
  cand({ tag: 'A', href: 'https://www.nationstates.net/page=deck/?open_loot_box=1', text: 'Open' }),
]);
assert.strictEqual(pick.kind, 'link', 'open_loot_box link wins');
/* (b) form action open_loot_box beats class/text */
pick = U.mfPickOpenPack([
  cand({ text: 'Open pack' }),
  cand({ tag: 'FORM', formAction: 'https://www.nationstates.net/page=deck/open_loot_box=1' }),
]);
assert.strictEqual(pick.kind, 'form', 'open_loot_box form wins over text');
/* (c) .lootboxbutton link navigates, button clicks */
pick = U.mfPickOpenPack([cand({ tag: 'A', className: 'x lootboxbutton y', href: 'https://www.nationstates.net/page=deck/' })]);
assert.strictEqual(pick.kind, 'link');
pick = U.mfPickOpenPack([cand({ className: 'lootboxbutton' })]);
assert.strictEqual(pick.kind, 'click');
/* (d) attrs, (e) text; disabled/hidden/ours skipped */
pick = U.mfPickOpenPack([
  cand({ className: 'lootboxbutton', disabled: true }),
  cand({ id: 'mf-pack', className: 'lootboxbutton', isOurs: true }),
  cand({ name: 'open_pack', hidden: true }),
  cand({ text: 'Open a pack' }),
]);
assert.strictEqual(pick.cand.text, 'Open a pack', 'falls through to text match');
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
assert(user.indexOf('if (isDeck)') < user.indexOf('if (isEnact || lootBtn)'),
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
const pauseBuildState = H.newBuildState(streamPuppets, 'api');
assert.strictEqual(pauseBuildState.paused, false);
pauseBuildState.queried.push('alpha'); pauseBuildState.paused = true;
const pauseRestored = JSON.parse(JSON.stringify(pauseBuildState));
assert.strictEqual(pauseRestored.paused, true, 'paused persists across navigation');
assert.deepStrictEqual(H.remainingFromBuild(pauseRestored), ['beta', 'gamma'],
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
assert.strictEqual(U.mfNextCardState('open', 'junk'), 'junked');
assert.strictEqual(U.mfNextCardState('open', 'sell'), 'sold');
assert.strictEqual(U.mfNextCardState('open', 'keep'), 'kept');
assert.strictEqual(U.mfNextCardState('sold', 'junk'), 'sold');
assert.strictEqual(U.mfNextCardState('junked', 'sell'), 'junked');

/* wiring markers: pre-flip, compact rows, junk no-confirm, confirm flow */
for (const frag of ['initPackProcessing', 'mfFaceDownControl', 'mf-pack-panel',
  '.deckcard-container', '.deckcard-junk-button', 'window.confirm = () => true',
  'mfHighestBidFromHtml', 'mfExtractSellForm', 'Confirm sell @',
  'mfAssembleSellFields', 'No bid', 'Sell @ ']) {
  assert(user.includes(frag), 'pack processing wiring: ' + frag);
}
assert(user.includes('@version      2.6.0'), 'userscript version bumped');
console.log('test-queue.js: pack-processing assertions passed');

/* ---- inline pack opening: toggle, open URL, parse, junk form, fallback ---- */
assert(user.includes('@version      2.6.0'), 'userscript version bumped for inline packs');
const inlineUrl = U.mfInlineOpenUrl('Cardmania 1', { mobilefarm: '1', mfitem: 'i7', mfInline: '1' });
assert(inlineUrl.startsWith(
  'https://www.nationstates.net/page=deck/nation=cardmania_1/?open_loot_box=1'),
  'constructed open URL: query-param open_loot_box, canonical nation');
assert(!inlineUrl.includes('template-overall'), 'constructed open URL drops template-overall=none');
assert.strictEqual(U.mfPlainDeckUrl('Cardmania 1', {}),
  'https://www.nationstates.net/page=deck/nation=cardmania_1/');
assert(inlineUrl.includes('mobilefarm=1') && inlineUrl.includes('mfInline=1'));
/* preference: sheet param wins, then userscript setting, default ON */
assert.strictEqual(U.mfResolveInlinePref('0', true), false, 'sheet off wins');
assert.strictEqual(U.mfResolveInlinePref('1', false), true, 'sheet on wins');
assert.strictEqual(U.mfResolveInlinePref(null, false), false, 'userscript setting');
assert.strictEqual(U.mfResolveInlinePref(null, undefined), true, 'default inline ON');
assert.strictEqual(U.mfResolveInlinePref('junk', undefined), true, 'junk param ignored');
/* sheet sends mfInline with queue links; checkbox persisted in setup */
assert(H.itemUrl(apiItems[2], '9005', 'https://example.com/farm/', true).includes('mfInline=1'));
assert(H.itemUrl(apiItems[2], '9005', 'https://example.com/farm/', false).includes('mfInline=0'));
assert(H.itemUrl(apiItems[2], '9005', 'https://example.com/farm/').includes('mfInline=1'),
  'inline defaults on in sheet links');
assert(html.includes('id="inlinePacks"'), 'sheet setup checkbox');
assert(html.includes('Open packs inline'), 'sheet toggle copy');
/* fetched-pack parse sanity + login detection */
const packFixture = '<div class="lootbox"><div class="deckcard-container">a</div>' +
  '<div class="deckcard-container">b</div></div>';
assert.strictEqual(U.mfCountDeckCards(packFixture), 2);
assert.strictEqual(U.mfCountDeckCards('<p>no cards</p>'), 0);
assert.strictEqual(U.mfLooksLikeLogin('<div id="loggedout"></div>'), true);
assert.strictEqual(U.mfLooksLikeLogin(packFixture), false);
/* junk action extraction from imported container HTML */
const junkFixture = '<div class="deckcard-container">' +
  '<form method="POST" action="page=deck/nation=x">' +
  '<input type="hidden" name="localid" value="lid9">' +
  '<input type="hidden" name="cardid" value="42">' +
  '<button class="deckcard-junk-button" name="junk_card" value="42">Junk</button>' +
  '</form></div>';
const junkAction = U.mfExtractJunkAction(junkFixture);
assert.strictEqual(junkAction.kind, 'form');
assert.strictEqual(junkAction.fields.localid, 'lid9', 'junk form keeps fresh localid');
assert.strictEqual(junkAction.fields.junk_card, '42', 'named junk submit copied');
assert.strictEqual(U.mfExtractJunkAction('<a href="page=deck/junk_card=42">Junk</a>').kind, 'link');
assert.strictEqual(U.mfExtractJunkAction('<p>nothing</p>'), null);
assert.strictEqual(U.mfJunkResponseState('<p>Card junked!</p>', 200), 'junked');
assert.strictEqual(U.mfJunkResponseState('<p>Security error</p>', 200), 'error');
assert.strictEqual(U.mfJunkResponseState('<p>deck</p>', 200), 'unknown');
/* wiring: inline path, toggle, fallback, next-pack, old route preserved */
for (const frag of ['openPackInline', 'mfInlineOpenUrl', 'DOMParser',
  'mf-inline-holder', 'Open on deck page', 'Open next pack',
  'mf-set-inline', 'loadPrefs', 'mfInline']) {
  assert(user.includes(frag), 'inline wiring: ' + frag);
}
assert(user.includes('triggerOpenPack'), 'toggle-off deck route preserved');
assert(user.includes('Pack — go to deck'), 'toggle-off result route preserved');
console.log('test-queue.js: inline pack assertions passed');

/* ---- one-button inline mode + opening fixes + diagnostics (v2.6.0) ---- */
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
assert.strictEqual(U.mfOneButtonState({ confirmSell: true, processing: true }), 'confirm-sell');
assert.strictEqual(U.mfOneButtonState({ openFailed: true, canRetryFetch: true }), 'retry-open-fetch');
assert.strictEqual(U.mfOneButtonState({ openFailed: true, canRetryFetch: false }), 'back');
assert.strictEqual(U.mfOneButtonState({}), 'back');
assert.strictEqual(U.mfOneButtonLabel('open-pack'), '🎁 Open pack');
assert.strictEqual(U.mfOneButtonLabel('open-next-pack'), '🎁 Open next pack');
assert.strictEqual(U.mfOneButtonLabel('login', 'cardmania_1'), '👆 Log in as cardmania 1');
/* verbatim deck open action: form with chk/localid copied exactly */
const deckFixture = '<html><head><title>Deck</title></head><body>' +
  '<form method="POST" action="page=deck/nation=cardmania_1">' +
  '<input type="hidden" name="chk" value="chk123">' +
  '<input type="hidden" name="localid" value="lid7">' +
  '<button class="button lootboxbutton" name="open_loot_box" value="1">Open pack</button>' +
  '</form></body></html>';
const openAction = U.mfExtractOpenPackAction(deckFixture);
assert.strictEqual(openAction.kind, 'form');
assert.strictEqual(openAction.fields.chk, 'chk123', 'chk copied verbatim');
assert.strictEqual(openAction.fields.localid, 'lid7', 'localid copied verbatim');
assert.strictEqual(openAction.fields.open_loot_box, '1', 'named open submit copied');
assert.strictEqual(U.mfExtractOpenPackAction(
  '<a href="page=deck/nation=x/?open_loot_box=1">Open</a>').kind, 'link');
assert.strictEqual(U.mfExtractOpenPackAction('<p>no packs</p>'), null);
/* broader card counting + diagnostics extraction */
assert.strictEqual(U.mfCountPackCards(
  '<button class="deckcard-junk-button"></button>'.repeat(5)), 5,
  'junk buttons count as cards if container class changed');
const diag = U.mfOpenDiagnostics({
  method: 'deck open form/link verbatim', status: 200,
  url: 'https://www.nationstates.net/page=deck/nation=x/?mobilefarm=1&mfreturn=https://example.com/',
  html: '<title>Card Deck</title><h1>Your Deck</h1><div id="loggedout"></div>' +
    '<p>You have no unopened packs.</p><input type="hidden" name="localid" value="secretlid">',
});
assert.strictEqual(diag.path, '/page=deck/nation=x/', 'diagnostics path only, no query');
assert.strictEqual(diag.title, 'Card Deck');
assert.strictEqual(diag.heading, 'Your Deck');
assert.strictEqual(diag.loginForm, true);
assert.strictEqual(diag.lootButton, false);
assert.strictEqual(diag.cards, 0);
assert(diag.text.includes('HTTP status: 200'));
assert(diag.text.includes('login form found: yes'));
assert(!diag.text.includes('secretlid'), 'diagnostics never leak hidden-field values');
assert(!diag.text.includes('mfreturn'), 'diagnostics never leak marker query');
/* wiring: one-button inline, click-real-control, verbatim fetch, diagnostics */
for (const frag of ['mfOneButtonState', 'mfOneButtonLabel', 'mf-packgold',
  'Copy diagnostics', 'mfOpenDiagnostics', 'mfExtractOpenPackAction',
  'mfPlainDeckUrl', 'mf_open_pending', 'mfkind', 'showEscape',
  'mf-confirm-cancel', "redirect: 'follow'"]) {
  assert(user.includes(frag), 'one-button wiring: ' + frag);
}
assert(html.includes('one button does everything'), 'sheet one-button copy');
assert(user.includes('hidePack()'), 'inline hides left pack button');
console.log('test-queue.js: one-button/diagnostics assertions passed');
