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

/* puppet parsing: shared password, override, dupes, blanks */
const puppets = H.parsePuppets('Cardmania 1\ncardmania 2,special\n\ncardmania 1\n9007', 'sharedpw');
assert.deepStrictEqual(puppets, [
  { nation: 'cardmania_1', password: 'sharedpw' },
  { nation: 'cardmania_2', password: 'special' },
  { nation: '9007', password: 'sharedpw' },
]);

/* fixture API XML shaped like q=issues+packs */
const xml = `<?xml version="1.0"?><NATION id="cardmania_1"><ISSUES>
<ISSUE id="123"><TITLE>Crime</TITLE></ISSUE>
<ISSUE id="456"><TITLE>Taxes</TITLE></ISSUE>
</ISSUES><PACKS>3</PACKS></NATION>`;
assert.deepStrictEqual(H.parseIssuesPacks(xml), { issues: ['123', '456'], packs: 3 });
assert.deepStrictEqual(H.parseIssuesPacks('<NATION><ISSUES></ISSUES><PACKS>0</PACKS></NATION>'),
  { issues: [], packs: 0 });
assert.deepStrictEqual(H.parseIssuesPacks('not xml at all'), { issues: [], packs: 0 });

/* queue grouping: one nation's issues then packs, then next nation */
const items = H.buildQueueItems([
  { nation: 'a_1', issues: ['1', '2'], packs: 1 },
  { nation: 'b_1', issues: [], packs: 2 },
  { nation: 'c_1', linksOnly: true },
]);
assert.deepStrictEqual(items.map(i => i.nation + ':' + i.type), [
  'a_1:issue', 'a_1:issue', 'a_1:pack',
  'b_1:pack', 'b_1:pack',
  'c_1:issues-page', 'c_1:deck',
]);
assert.strictEqual(new Set(items.map(i => i.id)).size, items.length, 'unique ids');

/* URLs carry marker, return, script identification, userclick */
const u = H.itemUrl(items[0], '9005', 'https://example.com/farm/');
assert(u.startsWith('https://www.nationstates.net/nation=a_1/page=show_dilemma/dilemma=1/template-overall=none/?'));
assert(u.includes('mobilefarm=1') && u.includes('mfitem=' + items[0].id));
assert(u.includes('script=MobileFarm__by_9003__usedBy_9005'));
assert(/userclick=\d+/.test(u));
const pu = H.itemUrl(items[2], '9005', 'https://example.com/farm/');
assert(pu.startsWith('https://www.nationstates.net/page=deck/nation=a_1/?open_loot_box=1/'));
assert(pu.includes('&mobilefarm=1'));

console.log('test-queue.js: all assertions passed');
