// Rules, computer players and hidden information. Run: node tests/rules.mjs
import assert from 'node:assert/strict';
import * as L from '../logic.js';
const rng = seed => () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = Math.imul(seed ^ (seed >>> 15), seed | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const card = (r, s = 0) => L.RANKS.indexOf(r) * 4 + s;
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('ok  ' + name); };
// A table with chosen hands, on turn for seat 0; every seat is a person so nothing moves by itself.
function table(hands, rules = {}) {
  const ids = hands.map((_, i) => 'p' + i), ctx = { tick: 0, random: rng(5) };
  const s = L.setup(ctx, ids, { bots: 0, rules });
  hands.forEach((h, i) => { s.seats[i].hand = h.slice().sort((a, b) => a - b); });
  Object.assign(s, { turn: 0, mustOpen: false, seen: new Array(13).fill(0) });
  s.act = (i, a) => { const ok = L.validateAction(s, 'p' + i, a); L.applyAction(s, 'p' + i, a, ctx); return ok; };
  s.play = (i, ...cards) => s.act(i, { type: 'play', cards });
  s.pass = i => s.act(i, { type: 'pass' });
  s.wait = n => { for (let k = 0; k < n; k++) { ctx.tick = s.tick + 1; L.applyAction(s, null, { type: 'tick' }, ctx); } };
  return s;
}
const junk = (n, from = 4) => Array.from({ length: n }, (_, k) => from + k);

test('one 52-card deck, all dealt, hands level within one card, 3 to 6 seats', () => {
  for (let n = 3; n <= 6; n++) for (let seed = 1; seed < 30; seed++) {
    const s = L.setup({ tick: 0, random: rng(seed) }, ['a'], { bots: n - 1 });
    const all = s.seats.flatMap(x => x.hand);
    assert.equal(s.seats.length, n); assert.equal(new Set(all).size, 52); assert.equal(all.length, 52);
    const c = s.seats.map(x => x.hand.length); assert.ok(Math.max(...c) - Math.min(...c) <= 1);
    assert.ok(s.seats[s.turn].hand.includes(L.OPENER), 'the 3 of clubs opens');
  }
});
test('the opening play has to include the 3 of clubs', () => {
  const s = table([[card('3'), card('3', 1), card('7')], junk(3, 20), junk(3, 30)]); s.mustOpen = true;
  assert.equal(s.play(0, card('7')), false); assert.equal(s.play(0, card('3', 1)), false); assert.equal(s.pass(0), false);
  assert.equal(s.play(0, card('3'), card('3', 1)), true);
});
test('order 3 low, 2 high; same number of cards; strictly higher; equal cards do not beat', () => {
  assert.deepEqual(L.RANKS, ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2']);
  const s = table([[card('8'), card('8', 1), card('3')], [card('8', 2), card('8', 3), card('9'), card('K'), card('K', 1), card('A')], junk(4, 4)]);
  assert.equal(s.play(0, card('8'), card('3')), false, 'mixed ranks');
  assert.equal(s.play(0, card('8'), card('8', 1)), true);
  assert.equal(s.play(1, card('8', 2), card('8', 3)), false, 'equal rank');
  assert.equal(s.play(1, card('A')), false, 'one card on a pair');
  assert.equal(s.play(1, card('K'), card('A')), false);
  assert.equal(s.play(1, card('K'), card('K', 1)), true);
});
test('everybody passes: the pile is cleared and its owner leads anything', () => {
  const s = table([[card('9'), card('4'), card('5')], junk(4, 4), junk(4, 12)]);
  s.play(0, card('9')); assert.equal(s.turn, 1); s.pass(1); s.pass(2);
  assert.equal(s.play(0, card('4')), false, 'the finished pile stays for a moment');
  s.wait(L.config.clearTicks + 1);
  assert.equal(s.turn, 0); assert.equal(s.pile, null); assert.equal(s.pass(0), false, 'a leader may not pass');
  assert.equal(s.play(0, card('4')), true);
});
test('a pass lasts until the pile is cleared, unless the house rule lets people back in', () => {
  const hands = () => [[card('4'), card('9'), card('J')], [card('5'), card('Q'), card('K')], [card('6'), card('7'), card('A')]];
  let s = table(hands()); s.play(0, card('4')); s.pass(1); s.play(2, card('6')); s.play(0, card('9')); assert.equal(s.turn, 2);
  s = table(hands(), { lockPass: false }); s.play(0, card('4')); s.pass(1); s.play(2, card('6')); s.play(0, card('9')); assert.equal(s.turn, 1);
});
test('a 2 clears the table at once; going out on it hands the lead to the next seat in', () => {
  let s = table([[card('2'), card('4')], junk(4, 4), junk(4, 12)]);
  s.play(0, card('2')); assert.equal(s.turn, -1); s.wait(20); assert.equal(s.turn, 0);
  s = table([[card('2')], junk(4, 4), junk(4, 12)]);
  s.play(0, card('2')); assert.deepEqual(s.finish, [0]); s.wait(20); assert.equal(s.turn, 1);
});
test('when the owner of the pile is out, the rest may still beat it', () => {
  const s = table([[card('9')], [card('10'), card('4')], [card('5'), card('6')]]);
  s.play(0, card('9')); assert.equal(s.turn, 1); s.play(1, card('10')); s.pass(2); s.wait(20); assert.equal(s.turn, 1);
});
test('titles and points at every table size', () => {
  const names = n => Array.from({ length: n }, (_, i) => L.titleFor(i, n));
  assert.deepEqual(names(3), ['president', 'neutral', 'last']);
  assert.deepEqual(names(4), ['president', 'vice', 'viceLast', 'last']);
  assert.deepEqual(names(6), ['president', 'vice', 'neutral', 'neutral', 'viceLast', 'last']);
});
test('exchange: the last gives the best two and gets any two back, the vice-last one; the president leads', () => {
  for (let seed = 1; seed < 40; seed++) for (const lastOpens of [false, true]) {
    const ctx = { tick: 0, random: rng(seed) }, ids = ['p0', 'p1', 'p2', 'p3'];
    const s = L.setup(ctx, ids, { bots: 0, rules: { lastOpens } });
    s.phase = 'handover'; s.standing = [2, 0, 3, 1];
    for (const id of ids) L.applyAction(s, id, { type: 'continue' }, ctx);
    assert.equal(s.phase, 'exchange'); assert.equal(s.round, 2);
    const [big, small] = s.exchange.trades;
    assert.deepEqual([big.from, big.to, big.n, small.from, small.to, small.n], [1, 2, 2, 3, 0, 1]);
    assert.ok(Math.max(...s.seats[1].hand) <= Math.max(...big.taken) && s.seats[1].hand.every(c => c <= Math.min(...big.taken)), 'the best two went up');
    assert.equal(L.validateAction(s, 'p1', { type: 'give', cards: s.seats[1].hand.slice(0, 2) }), false, 'only winners choose');
    assert.equal(L.validateAction(s, 'p2', { type: 'give', cards: s.seats[2].hand.slice(0, 1) }), false);
    L.applyAction(s, 'p2', { type: 'give', cards: s.seats[2].hand.slice(0, 2) }, ctx);
    L.applyAction(s, 'p0', { type: 'give', cards: s.seats[0].hand.slice(-1) }, ctx);
    assert.equal(s.phase, 'playing'); assert.equal(s.turn, lastOpens ? 1 : 2);
    assert.deepEqual(s.seats.map(x => x.hand.length), [13, 13, 13, 13]);
    assert.equal(s.mustOpen, false);
  }
});
test('revolution: four of a kind turns the order round, only with the rule on', () => {
  const hands = () => [[...[0, 1, 2, 3].map(k => card('5', k)), card('K')], [card('4'), card('A'), card('6')], [card('7'), card('8'), card('9')]];
  let s = table(hands(), { revolution: true }); s.play(0, 8, 9, 10, 11); assert.equal(s.reversed, true);
  s.pass(1); s.pass(2); s.wait(20); s.play(0, card('K'));
  assert.equal(s.play(1, card('A')), false); assert.equal(s.play(1, card('6')), true);
  s = table(hands()); s.play(0, 8, 9, 10, 11); assert.equal(s.reversed, false);
});
test('the clock passes for a slow player and leads the lowest card for a slow leader', () => {
  const s = table([[card('9'), card('4')], junk(4, 20), junk(4, 30)]);
  s.wait(L.config.turnTimeoutTicks + 2); assert.deepEqual(s.plays[0].cards, [card('4')]); assert.equal(s.turn, 1);
  s.wait(L.config.turnTimeoutTicks + 2); assert.equal(s.passed[1], true);
});

// Whole matches: every table size, level and house rule.
test('240 whole matches: cards never appear, vanish or repeat; every play is legal; standings add up', () => {
  let games = 0, hands = 0, revs = 0;
  for (let g = 0; g < 240; g++) {
    const n = 3 + g % 4, ctx = { tick: 0, random: rng(1000 + g) };
    const rules = { hands: 3, level: ['friendly', 'boteco', 'friendly', 'friendly'][g % 4], lockPass: g % 3 !== 0, revolution: g % 2 === 0, lastOpens: g % 5 === 0 };
    const s = L.setup(ctx, ['a'], { bots: n - 1, rules });
    s.seats[0].connected = g % 6 !== 0;
    let seenId = 0, table = [], prev = null, guard = 0, dealt = 1;
    while (s.phase !== 'over' && guard++ < 60000) {
      ctx.tick = s.tick + 1; L.applyAction(s, null, { type: 'tick' }, ctx);
      if (guard % 7 === 0) L.applyAction(s, 'a', { type: 'auto' }, ctx);
      if (s.phase === 'handover') L.applyAction(s, 'a', { type: 'continue' }, ctx);
      for (const e of s.events.filter(e => e.id > seenId)) {
        seenId = e.id;
        if (e.kind === 'hand') { table = []; prev = null; dealt = e.round; hands++; }
        if (e.kind === 'clear') prev = null;
        if (e.kind === 'revolution') revs++;
        if (e.kind === 'play') {
          table.push(...e.cards);
          if (prev) assert.equal(e.count, prev.count);
          prev = e;
        }
      }
      const all = s.seats.flatMap(x => x.hand).concat(table);
      assert.equal(all.length, 52); assert.equal(new Set(all).size, 52);
      assert.equal(s.seen.reduce((a, b) => a + b, 0), table.length);
    }
    assert.equal(s.phase, 'over', 'the match ends'); assert.equal(dealt, 3);
    assert.equal(s.seats.reduce((a, x) => a + x.points, 0), 0); assert.equal(s.finish.length, n);
    assert.equal(new Set(s.finish).size, n); assert.equal(s.winner, s.ranking[0]);
    games++;
  }
  assert.ok(revs > 0); console.log(`    ${games} matches, ${hands} hands, ${revs} revolutions`);
});
test('hidden cards: nothing another seat holds reaches a view, an advice or a computer player', () => {
  for (let seed = 1; seed < 60; seed++) {
    const ctx = { tick: 0, random: rng(seed) }, s = L.setup(ctx, ['a', 'b'], { bots: 2 });
    for (let k = 0; k < seed * 3; k++) { ctx.tick = s.tick + 1; L.applyAction(s, null, { type: 'tick' }, ctx); for (const p of ['a', 'b']) L.applyAction(s, p, { type: 'auto' }, ctx); }
    if (s.phase !== 'playing') continue;
    const v = L.viewFor(s, 'a');
    v.seats.forEach((x, i) => assert.equal(x.hand === null, i !== v.you));
    // Shuffle what the others hold among them: the view (advice included) must not change.
    const clone = JSON.parse(JSON.stringify(s)), pool = clone.seats.slice(1).flatMap(x => x.hand).reverse();
    clone.seats.slice(1).forEach(x => { x.hand = pool.splice(0, x.hand.length).sort((p, q) => p - q); });
    assert.deepEqual(L.viewFor(clone, 'a'), v);
    assert.equal(L.viewFor(s, 'bot-1').you, -1);
    assert.ok(L.viewFor(s, 'stranger').seats.every(x => x.hand === null));
  }
});
console.log(`${passed} passed`);
