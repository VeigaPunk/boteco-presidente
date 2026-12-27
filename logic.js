// Boteco Presidente: the card game Presidente, as it is played in Brazil, with one 52-card deck.
// Pure JSON state. Randomness comes only from ctx.random(); time comes only from ctx.tick.
//
// Cards are numbers 0..51: rank = card >> 2 (0 is the 3, 11 the ace, 12 the 2), suit = card & 3
// (0 clubs, 1 diamonds, 2 hearts, 3 spades). Suits never matter, except that the 3 of clubs opens the match.

export const meta = { minPlayers: 1, maxPlayers: 6, tickRate: 10, serverTick: true };

export const RANKS = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'];
export const OPENER = 0; // the 3 of clubs
export const rankOf = (card) => card >> 2;
export const suitOf = (card) => card & 3;

export const config = {
  minSeats: 3, maxSeats: 6, defaultSeats: 4,
  turnTimeoutTicks: 300,      // 30 s human clock; running out passes (or leads the lowest card)
  exchangeTicks: 300,         // 30 s to choose the cards the winners give back
  botThinkTicks: [8, 17],     // computer players (and absent people) act after this many ticks
  fastThinkTicks: [2, 4],     // ... and this quickly once every connected person is out of cards
  clearTicks: 11,             // a finished pile stays on the table this long before the next lead
  handoverTicks: 150,         // the standings stay up this long unless everybody continues
  lengths: [3, 5, 10],        // hands in a match
  // How each regular bends the shared play values: hoard (+ keeps high cards longer), split (+ minds breaking a
  // pair less), rush (+ spends more to get rid of cards), noise (how loosely it picks among good plays).
  temperaments: {
    cautious: { hoard: 0.35, split: -0.1, rush: -0.1, noise: 0.10 },
    steady:   { hoard: 0,    split: 0,    rush: 0,    noise: 0.06 },
    sly:      { hoard: 0.15, split: 0.35, rush: 0,    noise: 0.12 },
    bold:     { hoard: -0.3, split: 0.1,  rush: 0.3,  noise: 0.12 },
    reckless: { hoard: -0.5, split: 0.3,  rush: 0.5,  noise: 0.25 },
  },
  botRoster: [
    { name: 'Dona Nair', temper: 'cautious' },
    { name: 'Seu Bigode', temper: 'bold' },
    { name: 'Juju', temper: 'sly' },
    { name: 'Tonho', temper: 'steady' },
    { name: 'Faísca', temper: 'reckless' },
  ],
  // Table level. friendly: loose picks. boteco: card sense and a glance ahead. pro: plays the hand out in its head against
  // random deals of the cards it cannot see (never against the real hidden hands).
  levels: { friendly: { noise: 9, search: 0 }, boteco: { noise: 1, search: 5 }, pro: { noise: 0.4, search: 36 } },
  adviceSearch: 90,           // the waiter's advice plays out this many random deals per candidate move
};

const MAX_EVENTS = 40;

// ---------- small utilities ----------

function randomFloat(ctx) {
  if (!ctx || typeof ctx.random !== 'function') return 0.5;
  const r = ctx.random();
  if (typeof r !== 'number' || !isFinite(r)) return 0.5;
  return r <= 0 ? 0 : r >= 1 ? 0.999999999 : r;
}
const sortHand = (cards) => cards.sort((a, b) => a - b);
function shuffle(list, random) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    const t = list[i]; list[i] = list[j]; list[j] = t;
  }
  return list;
}
function mulberry(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function event(state, kind, extra) {
  state.serial = (state.serial || 0) + 1;
  state.events.push({ id: state.serial, kind, tick: state.tick, ...extra });
  if (state.events.length > MAX_EVENTS) state.events.splice(0, state.events.length - MAX_EVENTS);
}
function seatIndexById(state, playerId) {
  return state.seats.findIndex((s) => s.id === playerId && s.kind === 'human');
}
const isIn = (s) => s.hand.length > 0;
const activeCount = (state) => state.seats.reduce((n, s) => n + (isIn(s) ? 1 : 0), 0);
const peopleDone = (state) => !state.seats.some((s) => s.kind === 'human' && s.connected && isIn(s));
function nextFrom(state, idx, ok) {
  const n = state.seats.length;
  for (let k = 1; k <= n; k++) { const j = (idx + k) % n; if (ok(state.seats[j], j)) return j; }
  return -1;
}
function thinkDelay(state, ctx) {
  const [lo, hi] = peopleDone(state) ? config.fastThinkTicks : config.botThinkTicks;
  return lo + Math.floor(randomFloat(ctx) * (hi - lo + 1));
}

// ---------- ranks and plays ----------

// How strong a rank is right now: a revolution turns the order round until the hand ends.
export const strength = (rank, reversed) => (reversed ? 12 - rank : rank);
export const beats = (rank, over, reversed) => strength(rank, reversed) > strength(over, reversed);

// Titles by finishing place (0-based) among n: president, vice, neutral..., vice-last, last. With three players there
// are no vices, and only the president and the last trade cards.
export function titleFor(place, n) {
  if (place === 0) return 'president';
  if (place === n - 1) return 'last';
  if (n >= 4 && place === 1) return 'vice';
  if (n >= 4 && place === n - 2) return 'viceLast';
  return 'neutral';
}
export const POINTS = { president: 2, vice: 1, neutral: 0, viceLast: -1, last: -2 };

// Whether a set of cards may go on the pile. Returns null when it may, otherwise why not (the client words it).
export function playProblem(cards, hand, pile, rules) {
  if (!Array.isArray(cards) || cards.length < 1 || cards.length > 4) return 'none';
  if (new Set(cards).size !== cards.length || !cards.every((c) => Number.isInteger(c) && hand.includes(c))) return 'notyours';
  const rank = rankOf(cards[0]);
  if (!cards.every((c) => rankOf(c) === rank)) return 'mixed';
  if (rules && rules.mustOpen && !cards.includes(OPENER)) return 'opener';
  if (pile) {
    if (cards.length !== pile.count) return 'count';
    if (!beats(rank, pile.rank, !!(rules && rules.reversed))) return 'low';
  }
  return null;
}
const tableRules = (state) => ({ mustOpen: state.mustOpen, reversed: state.reversed });

// ---------- card sense, shared by the computer players, the advice and the look-ahead ----------
// Everything here works on counts per rank. `seen` counts the cards of each rank that are out of play, so what is
// neither seen nor in the hand is unknown. No other seat's cards are ever read.

function countsOf(cards) {
  const c = new Array(13).fill(0);
  for (let i = 0; i < cards.length; i++) c[cards[i] >> 2]++;
  return c;
}
// Can someone else still hold n cards that beat this rank?
function beatable(rank, n, own, seen, rev) {
  for (let r = 0; r < 13; r++) if (beats(r, rank, rev) && 4 - own[r] - seen[r] >= n) return true;
  return false;
}
// The number of separate plays a hand still needs, its lone low cards weighing extra.
function groupsLeft(own) { let g = 0; for (let r = 0; r < 13; r++) if (own[r]) g++; return g; }

// Every sensible move as { rank, n } (rank -1 = pass) with its value: higher is better.
function scoreMoves(own, pile, info, bend) {
  const { seen, rev, mustOpen, fewest } = info;
  const total = own.reduce((a, b) => a + b, 0);
  const groups = groupsLeft(own);
  const moves = [];
  // Late in the hand, or with a rival about to go out, high cards are for spending.
  const danger = fewest <= 1 ? 1 : fewest <= 2 ? 0.7 : fewest <= 4 ? 0.35 : 0;
  const late = Math.max(danger, total <= 4 ? 0.7 : total <= 7 ? 0.35 : 0);
  if (!pile) {
    for (let r = 0; r < 13; r++) {
      if (!own[r] || (mustOpen && r !== 0)) continue;
      const s = strength(r, rev) / 12, all = own[r];
      const control = !beatable(r, all, own, seen, rev);
      if (all === total) { moves.push({ rank: r, n: all, v: 100 }); continue; }
      let v = 1 - s * (1.1 + bend.hoard * 0.5) + (all - 1) * 0.16;
      // With an unbeatable set and one more to go, the unbeatable set first is a certain finish.
      if (control && groups === 2) v += 50;
      else if (control) v += 0.35 * late;
      // Leading a lone card while a rival holds one hands them the hand: lead sets, or the highest.
      if (all === 1 && fewest === 1) v += -0.9 + s * 1.7;
      if (all > 1 && fewest < all) v += 0.4;
      moves.push({ rank: r, n: all, v });
      if (all > 1) for (let n = 1; n < all; n++) moves.push({ rank: r, n, v: v - 0.35 + bend.split * 0.2 - (fewest === 1 && n === 1 ? 0.4 : 0) });
    }
    return moves;
  }
  const n = pile.count;
  let any = false;
  for (let r = 0; r < 13; r++) {
    if (own[r] < n || !beats(r, pile.rank, rev)) continue;
    any = true;
    const s = strength(r, rev) / 12, step = (strength(r, rev) - strength(pile.rank, rev)) / 12;
    if (own[r] === n && total === n) { moves.push({ rank: r, n, v: 100 }); continue; }
    const control = !beatable(r, n, own, seen, rev);
    let v = 0.62 - Math.pow(s, 2.2) * (1.15 + bend.hoard) * (1 - late * 0.75) - step * 0.15 + bend.rush * 0.25;
    if (own[r] > n) v -= (own[r] - n >= n ? 0.18 : 0.42) * (1 - bend.split) * (1 - late * 0.4);
    if (control) v += 0.12 + late * 0.3;
    if (control && groups === 2 && own[r] === n) v += 50;
    moves.push({ rank: r, n, v });
  }
  if (!mustOpen) moves.push({ rank: -1, n: 0, v: any ? 0.08 - bend.rush * 0.1 - danger * 0.35 : 1 });
  return moves;
}
const FLAT = { hoard: 0, split: 0, rush: 0, noise: 0.06 };

function bestOf(moves) {
  let best = null;
  for (let i = 0; i < moves.length; i++) if (!best || moves[i].v > best.v) best = moves[i];
  return best;
}

// Finishing place (0 = first) of seat 0 in one played-out deal; hands are count arrays, seat 0 moves first.
function playOut(hands, start, first, base, rules) {
  const n = hands.length;
  const left = hands.map((h) => h.reduce((a, b) => a + b, 0));
  const seen = base.seen.slice();
  const passed = base.passed.slice();
  let rev = base.rev, pile = start, last = base.last, turn = 0, move = first, out = base.out, mustOpen = base.mustOpen;
  for (let guard = 0; guard < 600; guard++) {
    if (!move) {
      let fewest = 99;
      for (let j = 0; j < n; j++) if (j !== turn && left[j] > 0 && left[j] < fewest) fewest = left[j];
      move = bestOf(scoreMoves(hands[turn], pile, { seen, rev, mustOpen, fewest }, FLAT));
    }
    if (move.rank >= 0) {
      const own = hands[turn];
      own[move.rank] -= move.n; seen[move.rank] += move.n; left[turn] -= move.n; mustOpen = false;
      if (rules.revolution && move.n === 4) rev = !rev;
      pile = { rank: move.rank, count: move.n }; last = turn;
      if (!rules.lockPass) passed.fill(false);
      if (left[turn] === 0) {
        if (turn === 0) return out;
        out++;
        if (out >= base.seats - 1) return out;
      }
      if (strength(move.rank, rev) === 12) passed.fill(true);
    } else passed[turn] = true;
    move = null;
    // Next seat still in the trick; if there is none the pile is cleared and its owner (or the next one in) leads.
    let next = -1;
    for (let k = 1; k <= n; k++) { const j = (turn + k) % n; if (left[j] > 0 && j !== last && !passed[j]) { next = j; break; } }
    if (next < 0) {
      pile = null; passed.fill(false);
      const owner = last >= 0 ? last : base.heir;
      for (let k = 0; k < n; k++) { const j = (owner + k) % n; if (left[j] > 0) { next = j; break; } }
      last = -1;
    }
    turn = next;
  }
  return base.seats - 1;
}

// Values each candidate by playing the hand out against random deals of the unseen cards.
function search(state, idx, moves, deals, random) {
  const order = [];
  const n = state.seats.length;
  for (let k = 0; k < n; k++) { const j = (idx + k) % n; if (isIn(state.seats[j])) order.push(j); }
  const own = countsOf(state.seats[idx].hand);
  const unseen = [];
  for (let r = 0; r < 13; r++) for (let k = 4 - own[r] - state.seen[r]; k > 0; k--) unseen.push(r);
  const base = {
    seen: state.seen, passed: order.map((j) => !!state.passed[j]), rev: state.reversed, mustOpen: state.mustOpen,
    last: state.pile ? order.indexOf(state.pile.seat) : -1, out: n - order.length, seats: n,
  };
  // The pile's owner may already be out: if nobody beats it, the next seat still in leads.
  base.heir = state.pile && base.last < 0 ? order.indexOf(nextFrom(state, state.pile.seat, isIn)) : -1;
  const pile = state.pile ? { rank: state.pile.rank, count: state.pile.count } : null;
  const top = moves.slice().sort((a, b) => b.v - a.v).slice(0, 7);
  const sums = top.map(() => 0);
  for (let d = 0; d < deals; d++) {
    shuffle(unseen, random);
    const hands = [own];
    let at = 0;
    for (let k = 1; k < order.length; k++) {
      const h = new Array(13).fill(0);
      for (let c = state.seats[order[k]].hand.length; c > 0; c--) h[unseen[at++]]++;
      hands.push(h);
    }
    // Each candidate sees the same deal, so luck cancels out of the comparison.
    for (let m = 0; m < top.length; m++) sums[m] += playOut(hands.map((h) => h.slice()), pile, top[m], base, state.rules);
  }
  return top.map((m, i) => ({ rank: m.rank, n: m.n, v: -sums[i] / deals + m.v * 0.002 }));
}

function infoFor(state, idx) {
  let fewest = 99;
  state.seats.forEach((s, j) => { if (j !== idx && isIn(s)) fewest = Math.min(fewest, s.hand.length); });
  return { seen: state.seen, rev: state.reversed, mustOpen: state.mustOpen, fewest };
}
function moveToAction(state, idx, m) {
  if (!m || m.rank < 0) return { type: 'pass' };
  const cards = state.seats[idx].hand.filter((c) => rankOf(c) === m.rank);
  return { type: 'play', cards: cards.slice(0, m.n) }; // hands are sorted, so the 3 of clubs is taken first
}

// ---------- the waiter's advice (also plays for absent people) ----------
function adviseMove(state, idx) {
  if (state.phase === 'exchange') return { type: 'give', cards: worstCards(state.seats[idx].hand, owedBy(state, idx)) };
  const moves = scoreMoves(countsOf(state.seats[idx].hand), state.pile, infoFor(state, idx), FLAT);
  if (moves.length === 1) return moveToAction(state, idx, moves[0]);
  return moveToAction(state, idx, bestOf(search(state, idx, moves, config.adviceSearch, mulberry(state.serial * 7919 + idx))));
}
// viewFor runs ten times a second, but the advice only changes when something happens at the table.
const ADVICE = new WeakMap();
function adviceFor(state, idx) {
  let a = ADVICE.get(state);
  if (!a || a.serial !== state.serial || a.idx !== idx) {
    a = { serial: state.serial, idx, move: adviseMove(state, idx) };
    ADVICE.set(state, a);
  }
  return JSON.parse(JSON.stringify(a.move));
}

function botMove(state, idx, ctx) {
  if (state.phase === 'exchange') return adviseMove(state, idx);
  const bend = config.temperaments[state.seats[idx].temper] || FLAT;
  const level = config.levels[state.rules.level] || config.levels.boteco;
  let moves = scoreMoves(countsOf(state.seats[idx].hand), state.pile, infoFor(state, idx), bend);
  const roll = randomFloat(ctx);
  if (moves.length === 1) return moveToAction(state, idx, moves[0]);
  if (level.search) moves = search(state, idx, moves, level.search, mulberry(Math.floor(roll * 4294967296)));
  const best = bestOf(moves).v, heat = Math.max(0.01, bend.noise * level.noise * (level.search ? 0.3 : 1));
  let sum = 0;
  const w = moves.map((m) => { const x = Math.exp((m.v - best) / heat); sum += x; return x; });
  let pick = ((roll * 9973) % 1) * sum;
  for (let i = 0; i < moves.length; i++) { pick -= w[i]; if (pick <= 0) return moveToAction(state, idx, moves[i]); }
  return moveToAction(state, idx, moves[moves.length - 1]);
}

// The n cards a winner parts with most gladly: low lone cards first, pairs kept together where it costs little.
function worstCards(hand, n) {
  const c = countsOf(hand);
  return hand.slice().sort((a, b) => (rankOf(a) + (c[rankOf(a)] - 1) * 2.2) - (rankOf(b) + (c[rankOf(b)] - 1) * 2.2)).slice(0, n);
}
const bestCards = (hand, n) => hand.slice().sort((a, b) => b - a).slice(0, n);

// ---------- the hand: deal, exchange, tricks ----------

function startHand(state, ctx) {
  const n = state.seats.length;
  state.round += 1;
  state.pile = null; state.plays = []; state.passed = new Array(n).fill(false);
  state.reversed = false; state.mustOpen = false; state.clearAt = 0; state.ready = [];
  state.finish = []; state.seen = new Array(13).fill(0); state.exchange = null;
  state.turnEndsAt = 0; state.botActAt = 0;
  const deck = shuffle(Array.from({ length: 52 }, (_, i) => i), () => randomFloat(ctx));
  state.seats.forEach((s) => { s.hand = []; });
  // The odd cards go round from the seat after the dealer; the deal moves on every hand.
  state.dealer = (state.dealer + 1) % n;
  deck.forEach((card, i) => state.seats[(state.dealer + 1 + i) % n].hand.push(card));
  state.seats.forEach((s) => sortHand(s.hand));
  event(state, 'hand', { round: state.round, counts: state.seats.map((s) => s.hand.length) });
  if (!state.standing) {
    // First hand: whoever holds the 3 of clubs opens, and the opening play has to include it.
    state.phase = 'playing'; state.mustOpen = true;
    state.turn = state.seats.findIndex((s) => s.hand.includes(OPENER));
    beginTurn(state, ctx);
    return;
  }
  startExchange(state, ctx);
}

// The last hands the president their two best cards, the vice-last their best one to the vice; the winners then give
// back any cards they like.
function startExchange(state, ctx) {
  const order = state.standing, n = order.length;
  const trades = [{ to: order[0], from: order[n - 1], n: 2, taken: [], back: null }];
  if (n >= 4) trades.push({ to: order[1], from: order[n - 2], n: 1, taken: [], back: null });
  for (const t of trades) t.taken = bestCards(state.seats[t.from].hand, t.n);
  for (const t of trades) {
    const from = state.seats[t.from], to = state.seats[t.to];
    from.hand = from.hand.filter((c) => !t.taken.includes(c));
    to.hand = sortHand(to.hand.concat(t.taken));
    event(state, 'tribute', { seat: t.from, target: t.to, count: t.n });
  }
  state.phase = 'exchange';
  state.exchange = { trades };
  state.turn = -1;
  state.turnEndsAt = state.tick + config.exchangeTicks;
  state.botActAt = state.tick + 14 + thinkDelay(state, ctx);
}
const tradeOf = (state, idx) => (state.phase === 'exchange' && state.exchange ? state.exchange.trades.find((t) => t.to === idx && !t.back) || null : null);
const owedBy = (state, idx) => { const t = tradeOf(state, idx); return t ? t.n : 0; };

function giveBack(state, ctx, idx, cards) {
  const t = tradeOf(state, idx);
  if (!t) return;
  t.back = sortHand(cards.slice());
  const giver = state.seats[idx], getter = state.seats[t.from];
  giver.hand = giver.hand.filter((c) => !t.back.includes(c));
  getter.hand = sortHand(getter.hand.concat(t.back));
  event(state, 'gave', { seat: idx, target: t.from, count: t.n });
  if (state.exchange.trades.every((x) => x.back)) {
    state.phase = 'playing';
    state.turn = state.rules.lastOpens ? state.standing[state.standing.length - 1] : state.standing[0];
    beginTurn(state, ctx);
  }
}

function beginTurn(state, ctx) {
  const seat = state.seats[state.turn];
  state.turnEndsAt = 0; state.botActAt = 0;
  if (!seat) return;
  event(state, 'turn', { seat: state.turn });
  if (seat.kind === 'bot' || !seat.connected) state.botActAt = state.tick + thinkDelay(state, ctx);
  else state.turnEndsAt = state.tick + config.turnTimeoutTicks;
}

// After a play or a pass: the next seat still in the trick, or the end of the trick.
function advance(state, ctx) {
  const last = state.pile ? state.pile.seat : -1;
  const next = nextFrom(state, state.turn, (s, j) => isIn(s) && j !== last && !state.passed[j]);
  if (next < 0) { endTrick(state); return; }
  state.turn = next;
  beginTurn(state, ctx);
}
function endTrick(state) {
  state.turn = -1; state.turnEndsAt = 0; state.botActAt = 0;
  state.clearAt = state.tick + (peopleDone(state) ? 4 : config.clearTicks);
}
function finishTrick(state, ctx) {
  const owner = state.pile ? state.pile.seat : 0;
  state.clearAt = 0;
  const lead = isIn(state.seats[owner]) ? owner : nextFrom(state, owner, isIn);
  state.pile = null; state.plays = []; state.passed.fill(false);
  event(state, 'clear', { seat: lead });
  state.turn = lead;
  beginTurn(state, ctx);
}

function playCards(state, ctx, idx, cards) {
  const seat = state.seats[idx], rank = rankOf(cards[0]), n = cards.length;
  const own = sortHand(cards.slice());
  seat.hand = seat.hand.filter((c) => !own.includes(c));
  state.seen[rank] += n;
  state.mustOpen = false;
  state.pile = { rank, count: n, seat: idx };
  state.plays.push({ seat: idx, cards: own });
  // Without the lock, a fresh card on the pile lets everyone who passed back in.
  if (!state.rules.lockPass) state.passed.fill(false);
  event(state, 'play', { seat: idx, cards: own, rank, count: n, left: seat.hand.length });
  if (state.rules.revolution && n === 4) {
    state.reversed = !state.reversed;
    event(state, 'revolution', { seat: idx, on: state.reversed });
  }
  if (!seat.hand.length) {
    state.finish.push(idx);
    event(state, 'out', { seat: idx, place: state.finish.length });
    if (activeCount(state) <= 1) { endHand(state); return; }
  }
  // Nothing beats the top rank, so nobody is asked.
  if (strength(rank, state.reversed) === 12) { endTrick(state); return; }
  advance(state, ctx);
}
function passTurn(state, ctx, idx) {
  state.passed[idx] = true;
  event(state, 'pass', { seat: idx });
  advance(state, ctx);
}

function endHand(state) {
  const lastIdx = state.seats.findIndex(isIn);
  if (lastIdx >= 0) state.finish.push(lastIdx);
  const n = state.seats.length;
  state.standing = state.finish.slice();
  state.finish.forEach((seatIdx, place) => {
    const s = state.seats[seatIdx];
    s.title = titleFor(place, n);
    s.points += POINTS[s.title];
    if (place === 0) s.presidencies += 1;
  });
  state.turn = -1; state.turnEndsAt = 0; state.botActAt = 0; state.clearAt = 0; state.ready = [];
  event(state, 'end', { round: state.round, seat: state.finish[0], target: lastIdx });
  state.phase = 'handover';
  state.handoverEndsAt = state.tick + config.handoverTicks;
  if (state.round >= state.rules.hands) {
    // Most points wins the match; level on points, the better finish in the last hand does.
    state.phase = 'over';
    state.ranking = state.seats.map((_, i) => i).sort((a, b) => state.seats[b].points - state.seats[a].points || state.finish.indexOf(a) - state.finish.indexOf(b));
    state.winner = state.ranking[0];
    event(state, 'over', { seat: state.winner });
  }
}

function runAction(state, ctx, idx, a) {
  if (a.type === 'give') { if (tradeOf(state, idx)) giveBack(state, ctx, idx, a.cards); return; }
  if (a.type === 'pass') { passTurn(state, ctx, idx); return; }
  playCards(state, ctx, idx, a.cards);
}
const automatic = (s) => s.kind === 'bot' || !s.connected;
const autoMove = (state, idx, ctx) => (state.seats[idx].kind === 'bot' ? botMove(state, idx, ctx) : adviseMove(state, idx));

function runTick(state, ctx) {
  if (state.phase === 'handover') {
    if (state.tick >= state.handoverEndsAt) startHand(state, ctx);
    return;
  }
  if (state.phase === 'exchange') {
    for (const t of state.exchange.trades) {
      if (t.back) continue;
      const due = automatic(state.seats[t.to]) ? state.botActAt : state.turnEndsAt;
      if (state.tick >= due) { giveBack(state, ctx, t.to, worstCards(state.seats[t.to].hand, t.n)); return; }
    }
    return;
  }
  if (state.phase !== 'playing') return;
  if (state.clearAt) { if (state.tick >= state.clearAt) finishTrick(state, ctx); return; }
  const idx = state.turn, seat = state.seats[idx];
  if (!seat) return;
  if (automatic(seat)) {
    state.turnEndsAt = 0;
    if (!state.botActAt) state.botActAt = state.tick + thinkDelay(state, ctx);
    if (state.tick >= state.botActAt) runAction(state, ctx, idx, autoMove(state, idx, ctx));
    return;
  }
  state.botActAt = 0;
  if (!state.turnEndsAt) state.turnEndsAt = state.tick + config.turnTimeoutTicks;
  if (state.tick >= state.turnEndsAt) {
    // Out of time: pass, or when leading (nobody may pass an empty table) the lowest card goes down.
    event(state, 'timeout', { seat: idx });
    if (state.pile) passTurn(state, ctx, idx);
    else playCards(state, ctx, idx, [state.reversed ? seat.hand[seat.hand.length - 1] : seat.hand[0]]);
  }
}

// ---------- table construction ----------

function makeSeat(id, name, kind, temper) {
  return { id, name, kind, temper: temper || null, hand: [], connected: true, title: null, points: 0, presidencies: 0 };
}
export function cleanRules(o, base) {
  const b = base || { hands: 5, lockPass: true, revolution: false, lastOpens: false, level: 'boteco' };
  const s = o && typeof o === 'object' ? o : {};
  const bool = (k) => (typeof s[k] === 'boolean' ? s[k] : b[k]);
  return {
    hands: config.lengths.includes(s.hands) ? s.hands : b.hands,
    lockPass: bool('lockPass'), revolution: bool('revolution'), lastOpens: bool('lastOpens'),
    level: typeof s.level === 'string' && Object.prototype.hasOwnProperty.call(config.levels, s.level) ? s.level : b.level,
  };
}

// options (all optional): { bots, rules, names: { [playerId]: displayName } }.
export function setup(ctx, players, options) {
  const c = ctx && typeof ctx === 'object' ? ctx : {};
  const o = options && typeof options === 'object' ? options : {};
  let ids = (Array.isArray(players) ? players : []).filter((id) => typeof id === 'string' && id.length > 0);
  ids = ids.filter((id, i) => ids.indexOf(id) === i).slice(0, config.maxSeats);
  if (!ids.length) ids = ['player-1'];
  const names = o.names && typeof o.names === 'object' ? o.names : {};
  const seats = ids.map((id, i) => {
    const given = typeof names[id] === 'string' ? names[id].trim().slice(0, 16) : '';
    return makeSeat(id, given || (ids.length === 1 ? 'You' : 'Player ' + (i + 1)), 'human');
  });
  let bots = Number.isInteger(o.bots) ? Math.max(0, o.bots) : Math.max(0, config.defaultSeats - seats.length);
  bots = Math.min(Math.max(bots, config.minSeats - seats.length), config.maxSeats - seats.length, config.botRoster.length);
  for (let i = 0; i < bots; i++) {
    let id = 'bot-' + (i + 1);
    while (ids.includes(id)) id += 'x';
    const b = config.botRoster[i];
    seats.push(makeSeat(id, b.name, 'bot', b.temper));
  }
  const state = {
    selfId: ids[0], tick: Number.isFinite(c.tick) ? c.tick : 0, serial: 0, round: 0,
    rules: cleanRules(o.rules), seats, phase: 'playing', turn: -1, dealer: Math.floor(randomFloat(c) * seats.length),
    pile: null, plays: [], passed: [], reversed: false, mustOpen: false, seen: [], finish: [], standing: null,
    exchange: null, clearAt: 0, turnEndsAt: 0, botActAt: 0, handoverEndsAt: 0, ready: [], ranking: null, winner: null, events: [],
  };
  startHand(state, c);
  return state;
}

function applyMembership(state, action, ctx) {
  const idx = seatIndexById(state, action.player);
  if (idx < 0) return;
  const seat = state.seats[idx], was = seat.connected;
  if (typeof action.connected === 'boolean') seat.connected = action.connected;
  if (state.phase === 'playing' && state.turn === idx && was !== seat.connected) {
    if (seat.connected) { state.botActAt = 0; state.turnEndsAt = state.tick + config.turnTimeoutTicks; }
    else { state.turnEndsAt = 0; state.botActAt = state.tick + thinkDelay(state, ctx); }
  }
}

// ---------- public actions ----------

export function validateAction(state, playerId, action) {
  if (!state || !Array.isArray(state.seats) || !action || typeof action !== 'object' || Array.isArray(action)) return false;
  const type = action.type;
  if (type === 'tick') return playerId === null;
  if (type === 'membership') return playerId === null && typeof action.player === 'string' && typeof action.connected === 'boolean';
  if (typeof playerId !== 'string') return false;
  const idx = seatIndexById(state, playerId);
  if (idx < 0) return false;
  if (state.phase === 'handover') return type === 'continue';
  const hand = state.seats[idx].hand;
  if (state.phase === 'exchange') {
    const owed = owedBy(state, idx);
    if (!owed) return false;
    if (type === 'auto') return true;
    return type === 'give' && Array.isArray(action.cards) && action.cards.length === owed
      && new Set(action.cards).size === owed && action.cards.every((c) => hand.includes(c));
  }
  if (state.phase !== 'playing' || state.turn !== idx || state.clearAt) return false;
  if (type === 'auto') return true;
  if (type === 'pass') return !!state.pile;
  return type === 'play' && playProblem(action.cards, hand, state.pile, tableRules(state)) === null;
}

export function applyAction(state, playerId, action, ctx) {
  const c = ctx && typeof ctx === 'object' ? ctx : {};
  if (!validateAction(state, playerId, action)) return state;
  if (Number.isFinite(c.tick)) state.tick = Math.max(state.tick || 0, c.tick);
  else if (action.type === 'tick') state.tick += 1;
  if (action.type === 'tick') { runTick(state, c); return state; }
  if (action.type === 'membership') { applyMembership(state, action, c); return state; }
  const idx = seatIndexById(state, playerId);
  if (action.type === 'continue') {
    if (!state.ready.includes(playerId)) state.ready.push(playerId);
    if (state.seats.every((s) => automatic(s) || state.ready.includes(s.id))) startHand(state, c);
    return state;
  }
  runAction(state, c, idx, action.type === 'auto' ? adviseMove(state, idx) : action);
  return state;
}

export function isGameOver(state) {
  const over = !!state && state.phase === 'over';
  const w = over ? state.seats[state.winner] : null;
  return { over, winners: w && w.kind === 'human' ? [w.id] : [] };
}

// ---------- view: what one seat may see ----------

export function viewFor(state, playerId) {
  const you = seatIndexById(state, playerId);
  const open = state.phase === 'handover' || state.phase === 'over'; // the last player's cards are shown at the end
  const yourTurn = you >= 0 && ((state.phase === 'playing' && state.turn === you && !state.clearAt) || (state.phase === 'exchange' && owedBy(state, you) > 0));
  const players = {};
  for (const s of state.seats) if (s.kind === 'human') players[s.id] = { connected: s.connected };
  return {
    selfId: playerId, you, phase: state.phase, round: state.round, tick: state.tick,
    result: state.phase === 'over' && you >= 0 ? (state.winner === you ? 'win' : 'loss') : null,
    rules: { ...state.rules, turnTimeoutTicks: config.turnTimeoutTicks, tickRate: meta.tickRate },
    seats: state.seats.map((s, i) => ({
      id: s.id, name: s.name, kind: s.kind, temper: s.temper, connected: s.connected, count: s.hand.length,
      title: s.title, points: s.points, presidencies: s.presidencies, passed: !!state.passed[i],
      place: state.finish.includes(i) ? state.finish.indexOf(i) + 1 : null,
      hand: open || i === you ? s.hand.slice() : null,
    })),
    turn: state.turn, pile: state.pile ? { ...state.pile } : null,
    plays: state.plays.map((p) => ({ seat: p.seat, cards: p.cards.slice() })),
    clearing: !!state.clearAt, reversed: state.reversed, mustOpen: state.mustOpen,
    // Who trades with whom is public; which cards moved is known only to the two seats concerned.
    exchange: state.exchange ? state.exchange.trades.map((t) => ({
      from: t.from, to: t.to, n: t.n, done: !!t.back,
      taken: you >= 0 && (you === t.from || you === t.to) ? t.taken.slice() : null,
      back: t.back && you >= 0 && (you === t.from || you === t.to) ? t.back.slice() : null,
    })) : null,
    owed: you >= 0 ? owedBy(state, you) : 0,
    turnEndsAt: state.turnEndsAt, handoverEndsAt: state.handoverEndsAt,
    finish: state.finish.slice(), ranking: state.ranking ? state.ranking.slice() : null, winner: state.winner,
    ready: you >= 0 && state.ready.includes(playerId),
    advice: yourTurn ? adviceFor(state, you) : null,
    players, events: state.events.map((e) => ({ ...e })),
  };
}
