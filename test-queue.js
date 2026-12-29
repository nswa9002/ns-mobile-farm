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
assert(pu.startsWith('https://www.nationstates.net/page=deck/nation=cardmania_1/?open_loot_box=1/template-overall=none/&mobilefarm=1'));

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
assert(du.startsWith('https://www.nationstates.net/page=deck/nation=cardmania_1/template-overall=none/?'));
assert(du.includes('mobilefarm=1'));

/* fixed-button geometry is identical in sheet and userscript */
const user = fs.readFileSync(path.join(__dirname, 'ns-mobile-farm.user.js'), 'utf8');
for (const frag of ['min(190px,calc(50vw - 18px))', '108px',
  'calc(16px + env(safe-area-inset-bottom))',
  'calc(12px + env(safe-area-inset-right))',
  'calc(12px + env(safe-area-inset-left))']) {
  assert(html.includes(frag), 'sheet geometry: ' + frag);
  assert(user.includes(frag), 'userscript geometry: ' + frag);
}
assert(user.includes('#mf-pack'), 'userscript has left pack button');

console.log('test-queue.js: all assertions passed');
