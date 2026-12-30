// Boteco Presidente room protocol (after Bluff Harbour's): a host-authoritative lobby over an abstract string channel.
// No DOM and no transport in here, so the same code runs in the browser (over PeerJS, see net.js) and in Node
// (over in-memory channels, see tests/room.mjs).
//
// The host owns the full logic.js state, derives its 10 Hz ticks from elapsed time, applies every action and sends
// each guest only viewFor(state, thatGuestsId). Everything a guest sends is untrusted; everything a host sends is
// untrusted for the guest. Messages are JSON strings with `v` (protocol version) and `t` (type).
//
// A channel is `{ send(text), close() }`. The transport feeds a host connection through the port returned by
// `host.attach(channel)` (`port.receive(text)`, `port.drop()`), and a guest through `guest.receive(text)` and
// `guest.dropped()`.

import { cleanRules, config } from '../logic.js';

export const PROTOCOL = 1;
export const MAX_HUMANS = 6;
export const MIN_SEATS = config.minSeats;
export const NAME_MAX = 16;
export const TICK_MS = 100;
export const LIMITS = {
  guestBytes: 2048,      // largest message a host accepts from a guest
  hostBytes: 65536,      // largest message a guest accepts from a host
  burst: 20,             // per-connection token bucket: burst size ...
  perSecond: 10,         // ... and refill rate (messages per second)
  strikes: 200,          // rate-limited messages before the host drops the connection
  silenceMs: 10000,      // no message for this long: the other side is gone
  pingMs: 2000,          // keep-alive interval when nothing else was sent
  viewEveryMs: 1000,     // a guest gets its view at least this often (for the turn clock)
  maxCatchUp: 600,       // ticks applied per pump at most; a longer stall catches up over several pumps
};

const GUEST_TYPES = new Set(['hello', 'name', 'act', 'ping', 'bye']);
const GUEST_ACTIONS = new Set(['play', 'pass', 'give', 'auto', 'continue']);
const HOST_TYPES = new Set(['welcome', 'lobby', 'view', 'refuse', 'closed', 'nack', 'ping']);
const REFUSALS = new Set(['full', 'version', 'replaced', 'closed']);

const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
const isInt = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;
const str = (x, max) => (typeof x === 'string' && x.length <= max ? x : null);

// Display names are attacker-controlled text: control characters go, the rest is kept as given (the DOM only
// ever receives names as text nodes). Same trim-then-16 rule as logic.js setup(), so lobby and table agree.
export function cleanName(raw, fallback) {
  if (typeof raw !== 'string') return fallback;
  const s = raw.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, '').trim().slice(0, NAME_MAX).trim();
  return s || fallback;
}

export function cleanSettings(s, base = { bots: 3 }) {
  const o = isObj(s) ? s : {};
  return { bots: isInt(o.bots, 0, 5) ? o.bots : base.bots, ...cleanRules(o, base.hands ? base : undefined) };
}

// Computer players actually dealt for `humans` people: the host's choice, kept within 3..6 seats.
export const botsFor = (humans, wanted) => Math.max(Math.max(0, MIN_SEATS - humans), Math.min(wanted, MAX_HUMANS - humans));

// Room codes: six characters from an alphabet without look-alikes (no 0/O, 1/I/L). net.js generates them; people
// type them, so parseRoomCode() accepts a bare code in any case with spaces or dashes, or any text carrying
// `room=CODE` (a page link, the app's own join link, a whole share message).
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 6;
const CODE_RE = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);
// Returns { code } or { error }: 'empty' (nothing typed), 'link' (a link without a room code) or 'format'.
export function parseRoomCode(input) {
  const text = String(input ?? '').trim();
  if (!text) return { error: 'empty' };
  // A whole pasted invitation ("... room: K7MP2Q", "... sala: K7MP2Q").
  const said = /(?:room|sala|code|c[oó]digo)\s*:\s*([A-Z2-9]{6})\b/i.exec(text);
  if (said && CODE_RE.test(said[1].toUpperCase())) return { code: said[1].toUpperCase() };
  const m = /(?:^|[?&#\s])room=([^&#\s]*)/i.exec(text);
  let raw = text;
  if (m) { try { raw = decodeURIComponent(m[1]); } catch { raw = m[1]; } }
  else if (/^[a-z][a-z0-9+.-]*:|[/?=]/i.test(text)) return { error: 'link' };
  const code = raw.toUpperCase().replace(/[\s-]+/g, '');
  return CODE_RE.test(code) ? { code } : { error: 'format' };
}

export function parseMessage(text, maxBytes) {
  if (typeof text !== 'string' || text.length > maxBytes) return null;
  let m;
  try { m = JSON.parse(text); } catch { return null; }
  return isObj(m) && typeof m.t === 'string' ? m : null;
}

// Only the five player actions, rebuilt from scratch: extra fields (a spoofed `player`, `playerId`, ...) never pass.
export function cleanAction(a) {
  if (!isObj(a) || !GUEST_ACTIONS.has(a.type)) return null;
  if (a.type !== 'play' && a.type !== 'give') return { type: a.type };
  if (!Array.isArray(a.cards) || a.cards.length < 1 || a.cards.length > 4 || !a.cards.every(c => isInt(c, 0, 51))) return null;
  return { type: a.type, cards: a.cards.slice() };
}

function defaultToken() {
  const b = new Uint8Array(18);
  globalThis.crypto.getRandomValues(b);
  return Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------- host

export function createHost({ L, hostName, settings, now, random, token = defaultToken }) {
  const ctx = { tick: 0, now: 0, random };
  let state = null, mode = 'lobby', deals = 0, dealAt = 0, nextId = 1, closed = false;
  let opts = cleanSettings(settings);
  const self = { id: 'p0', name: cleanName(hostName, 'Host'), host: true, secret: null, port: null, connected: true };
  const members = [self];
  const ports = new Set();
  const host = { onChange: null, stats: { accepted: 0, refused: 0, dropped: 0 } };

  const seated = m => !!state && mode === 'table' && state.seats.some(s => s.kind === 'human' && s.id === m.id);
  const visible = m => m.connected || seated(m);
  const changed = () => { if (host.onChange) host.onChange(); };
  const msg = (t, body) => JSON.stringify(Object.assign({ v: PROTOCOL, t }, body));

  function lobbyFor(m) {
    return {
      mode, deal: deals, settings: { ...opts }, max: MAX_HUMANS,
      players: members.filter(visible).map(x => ({ name: x.name, host: x.host, connected: x.connected, seated: seated(x), you: x === m })),
    };
  }

  function sendTo(port, text) { port.lastSent = now(); try { port.channel.send(text); } catch { /* the drop handler cleans up */ } }

  function broadcast(force) {
    const t = now();
    for (const port of ports) {
      const m = port.member;
      if (!m) continue;
      const lobby = msg('lobby', lobbyFor(m));
      if (lobby !== port.lastLobby) { port.lastLobby = lobby; sendTo(port, lobby); }
      if (mode === 'table' && state) {
        const v = L.viewFor(state, m.id, ctx);
        const key = deals + ':' + JSON.stringify({ ...v, tick: 0 });
        if (force || key !== port.lastView || t - port.lastViewAt >= LIMITS.viewEveryMs) {
          port.lastView = key; port.lastViewAt = t;
          sendTo(port, msg('view', { deal: deals, view: v }));
        }
      }
    }
  }

  function membership(m, connected) {
    if (!seated(m)) return;
    const a = { type: 'membership', player: m.id, connected };
    ctx.tick = state.tick; ctx.now = ctx.tick * TICK_MS;
    if (L.validateAction(state, null, a, ctx)) state = L.applyAction(state, null, a, ctx);
  }

  function refuse(port, reason) {
    sendTo(port, msg('refuse', { reason }));
    port.dead = true; ports.delete(port);
    try { port.channel.close(); } catch { /* already closed */ }
  }

  function hello(port, m) {
    const resume = str(m.resume, 64);
    let member = resume ? members.find(x => !x.host && x.secret === resume) : null;
    if (member) {
      if (member.port && member.port !== port) { const old = member.port; member.port = null; old.member = null; refuse(old, 'replaced'); }
      if (m.name !== undefined) member.name = cleanName(m.name, member.name);
    } else {
      if (members.filter(visible).length >= MAX_HUMANS) { refuse(port, 'full'); return; }
      const id = 'p' + nextId++;
      member = { id, name: cleanName(m.name, 'Player ' + (members.length + 1)), host: false, secret: token(), port: null, connected: false };
      members.push(member);
    }
    member.port = port; member.connected = true; port.member = member;
    membership(member, true);
    sendTo(port, msg('welcome', { id: member.id, secret: member.secret, deal: deals }));
    broadcast(true); changed();
  }

  function act(member, raw, port) {
    const a = cleanAction(raw);
    if (!a || mode !== 'table' || !state) { host.stats.refused++; if (port) sendTo(port, msg('nack', { reason: a ? 'no-table' : 'bad-action' })); return false; }
    pump(false);
    ctx.tick = state.tick; ctx.now = ctx.tick * TICK_MS;
    if (!L.validateAction(state, member.id, a, ctx)) { host.stats.refused++; if (port) sendTo(port, msg('nack', { reason: 'refused' })); return false; }
    state = L.applyAction(state, member.id, a, ctx);
    host.stats.accepted++;
    broadcast(); changed();
    return true;
  }

  function receive(port, text) {
    if (port.dead || closed) return;
    port.lastHeard = now();
    // Token bucket: refill, then spend one token per message; a flood is ignored and finally disconnected.
    const t = port.lastHeard;
    port.tokens = Math.min(LIMITS.burst, port.tokens + ((t - port.refillAt) / 1000) * LIMITS.perSecond); port.refillAt = t;
    if (port.tokens < 1) { host.stats.dropped++; if (++port.strikes > LIMITS.strikes) drop(port); return; }
    port.tokens -= 1;
    const m = parseMessage(text, LIMITS.guestBytes);
    if (!m) { host.stats.dropped++; return; }
    if (m.v !== PROTOCOL) { refuse(port, 'version'); return; }
    if (!GUEST_TYPES.has(m.t)) { host.stats.dropped++; return; }
    if (m.t === 'hello') { if (!port.member) hello(port, m); return; }
    const member = port.member;
    if (!member) { host.stats.dropped++; return; }
    if (m.t === 'bye') { drop(port); return; }
    if (m.t === 'name') { const n = cleanName(m.name, member.name); if (n !== member.name) { member.name = n; broadcast(); changed(); } return; }
    if (m.t === 'act') act(member, m.a, port);
  }

  function drop(port) {
    if (port.dead) return;
    port.dead = true; ports.delete(port);
    try { port.channel.close(); } catch { /* already closed */ }
    const m = port.member;
    if (m && m.port === port) {
      m.port = null; m.connected = false;
      membership(m, false);
      broadcast(); changed();
    }
  }

  // Advances the table to the tick the clock says it should be at, keeps connections alive, sends what changed.
  function pump(send = true) {
    if (closed) return;
    const t = now();
    for (const port of [...ports]) {
      if (t - port.lastHeard > LIMITS.silenceMs) drop(port);
      else if (t - port.lastSent > LIMITS.pingMs) sendTo(port, msg('ping', {}));
    }
    let n = 0;
    if (mode === 'table' && state) {
      const target = Math.floor((t - dealAt) / TICK_MS);
      while (state.tick < target && n < LIMITS.maxCatchUp && state.phase !== 'over') {
        ctx.tick = state.tick + 1; ctx.now = ctx.tick * TICK_MS;
        state = L.applyAction(state, null, { type: 'tick' }, ctx);
        n++;
      }
    }
    if (send) { broadcast(); if (n) changed(); }
    return n;
  }

  // defineProperties, not Object.assign: the getters must stay live.
  Object.defineProperties(host, Object.getOwnPropertyDescriptors({
    get id() { return self.id; },
    get mode() { return mode; },
    get deals() { return deals; },
    get state() { return state; },
    get settings() { return { ...opts }; },
    get closed() { return closed; },
    attach(channel) {
      const t = now();
      const port = { channel, member: null, dead: closed, tokens: LIMITS.burst, refillAt: t, strikes: 0, lastHeard: t, lastSent: t, lastLobby: '', lastView: '', lastViewAt: 0 };
      if (closed) { try { channel.send(msg('refuse', { reason: 'closed' })); channel.close(); } catch { /* ignore */ } }
      else ports.add(port);
      return { receive: text => receive(port, text), drop: () => drop(port) };
    },
    pump,
    act: a => act(self, a, null),
    lobby: () => lobbyFor(self),
    view: () => (mode === 'table' && state ? L.viewFor(state, self.id, ctx) : null),
    tickNow: () => (state ? state.tick + Math.min(0.999, Math.max(0, (now() - dealAt) / TICK_MS - state.tick)) : 0),
    setName(n) { self.name = cleanName(n, self.name); broadcast(); changed(); },
    setSettings(s) { opts = cleanSettings(s, opts); broadcast(); changed(); },
    // Deals a fresh table to everyone connected (spectators included), up to six people; the rest of the seats are
    // computer players as the host chose. Allowed from the lobby or once the table is over.
    deal() {
      if (closed || (mode === 'table' && state && state.phase !== 'over')) return false;
      const people = members.filter(m => m.connected).slice(0, MAX_HUMANS);
      const names = {};
      for (const m of people) names[m.id] = m.name;
      ctx.tick = 0; ctx.now = 0;
      state = L.setup(ctx, people.map(m => m.id), { bots: botsFor(people.length, opts.bots), rules: opts, names });
      dealAt = now(); deals++; mode = 'table';
      broadcast(true); changed();
      return true;
    },
    toLobby() {
      if (closed || mode !== 'table' || (state && state.phase !== 'over')) return false;
      mode = 'lobby'; state = null;
      broadcast(true); changed();
      return true;
    },
    close() {
      if (closed) return;
      for (const port of [...ports]) { sendTo(port, msg('closed', {})); port.dead = true; try { port.channel.close(); } catch { /* ignore */ } }
      ports.clear(); closed = true; changed();
    },
  }));
  return host;
}

// ---------------------------------------------------------------- guest: sanitising what the host sends

const PHASES = new Set(['playing', 'exchange', 'handover', 'over']);
const KINDS = new Set(['human', 'bot']);
const TEMPERS = new Set(Object.keys(config.temperaments));
const TITLES = new Set(['president', 'vice', 'neutral', 'viceLast', 'last']);
const ADVICE = new Set(['play', 'pass', 'give']);
const EVENT_KINDS = new Set(['hand', 'tribute', 'gave', 'turn', 'play', 'pass', 'clear', 'revolution', 'out', 'timeout', 'end', 'over']);
const EVENT_INTS = ['round', 'seat', 'target', 'count', 'rank', 'left', 'place'];
const BIG = 1e9;
const seatIdx = (x, n) => (isInt(x, 0, n - 1) ? x : null);
const ints = (a, lo, hi, max) => (Array.isArray(a) ? a.slice(0, max).filter(x => isInt(x, lo, hi)) : []);
const cardsOf = (a, max = 20) => [...new Set(ints(a, 0, 51, max))];

// Rebuilds a view field by field with checked types; anything unexpected is dropped. Returns null when the
// message cannot be a view at all. Names stay plain strings (capped) for text-node rendering.
export function sanitizeView(v) {
  if (!isObj(v) || !Array.isArray(v.seats) || v.seats.length < MIN_SEATS || v.seats.length > MAX_HUMANS || !PHASES.has(v.phase)) return null;
  const n = v.seats.length, r = isObj(v.rules) ? v.rules : {};
  const rules = {
    ...cleanRules(r),
    turnTimeoutTicks: isInt(r.turnTimeoutTicks, 1, 100000) ? r.turnTimeoutTicks : 300,
    tickRate: isInt(r.tickRate, 1, 60) ? r.tickRate : 10,
  };
  const seats = v.seats.map((s, i) => {
    const o = isObj(s) ? s : {};
    return {
      id: str(o.id, 40) ?? 'seat-' + i,
      name: typeof o.name === 'string' ? o.name.slice(0, 32) : '?',
      kind: KINDS.has(o.kind) ? o.kind : 'bot',
      temper: TEMPERS.has(o.temper) ? o.temper : null,
      connected: o.connected !== false, count: isInt(o.count, 0, 20) ? o.count : 0,
      title: TITLES.has(o.title) ? o.title : null,
      points: isInt(o.points, -99, 99) ? o.points : 0, presidencies: isInt(o.presidencies, 0, 99) ? o.presidencies : 0,
      passed: o.passed === true, place: isInt(o.place, 1, n) ? o.place : null,
      hand: Array.isArray(o.hand) ? cardsOf(o.hand) : null,
    };
  });
  const players = {};
  for (const s of seats) if (s.kind === 'human') players[s.id] = { connected: s.connected };
  const pile = isObj(v.pile) && isInt(v.pile.rank, 0, 12) && isInt(v.pile.count, 1, 4)
    ? { rank: v.pile.rank, count: v.pile.count, seat: seatIdx(v.pile.seat, n) ?? 0 } : null;
  const plays = (Array.isArray(v.plays) ? v.plays.slice(-52) : []).filter(isObj)
    .map(p => ({ seat: seatIdx(p.seat, n) ?? 0, cards: cardsOf(p.cards, 4) })).filter(p => p.cards.length);
  const exchange = Array.isArray(v.exchange) ? v.exchange.slice(0, 2).filter(isObj).map(t => ({
    from: seatIdx(t.from, n) ?? 0, to: seatIdx(t.to, n) ?? 0, n: isInt(t.n, 1, 2) ? t.n : 1, done: t.done === true,
    taken: Array.isArray(t.taken) ? cardsOf(t.taken, 2) : null, back: Array.isArray(t.back) ? cardsOf(t.back, 2) : null,
  })) : null;
  let advice = null;
  if (isObj(v.advice) && ADVICE.has(v.advice.type)) {
    const cards = cardsOf(v.advice.cards, 4);
    advice = v.advice.type === 'pass' ? { type: 'pass' } : cards.length ? { type: v.advice.type, cards } : null;
  }
  const events = (Array.isArray(v.events) ? v.events.slice(-60) : []).filter(e => isObj(e) && isInt(e.id, 0, BIG) && EVENT_KINDS.has(e.kind)).map(e => {
    const o = { id: e.id, kind: e.kind, tick: isInt(e.tick, 0, BIG) ? e.tick : 0 };
    for (const k of EVENT_INTS) if (isInt(e[k], -1, 60)) o[k] = e[k];
    if (e.kind === 'play') o.cards = cardsOf(e.cards, 4);
    if (typeof e.on === 'boolean') o.on = e.on;
    return o;
  });
  const seatsList = a => [...new Set(ints(a, 0, n - 1, n))];
  const finish = seatsList(v.finish), ranking = Array.isArray(v.ranking) ? seatsList(v.ranking) : null;
  // seatsList keeps n distinct indices in 0..n-1 only when all seats are there (a permutation).
  if ((v.phase === 'handover' || v.phase === 'over') && finish.length !== n) return null;
  if (v.phase === 'over' && (!ranking || ranking.length !== n)) return null;
  return {
    selfId: str(v.selfId, 40), you: isInt(v.you, -1, n - 1) ? v.you : -1,
    phase: v.phase, round: isInt(v.round, 0, BIG) ? v.round : 0, tick: isInt(v.tick, 0, BIG) ? v.tick : 0,
    result: v.result === 'win' || v.result === 'loss' ? v.result : null,
    rules, seats, turn: isInt(v.turn, -1, n - 1) ? v.turn : -1, pile, plays,
    clearing: v.clearing === true, reversed: v.reversed === true, mustOpen: v.mustOpen === true,
    exchange, owed: isInt(v.owed, 0, 2) ? v.owed : 0,
    turnEndsAt: isInt(v.turnEndsAt, 0, BIG) ? v.turnEndsAt : 0, handoverEndsAt: isInt(v.handoverEndsAt, 0, BIG) ? v.handoverEndsAt : 0,
    finish, ranking: ranking && ranking.length === n ? ranking : null, winner: seatIdx(v.winner, n),
    ready: v.ready === true, advice, players, events,
  };
}

export function sanitizeLobby(l) {
  if (!isObj(l) || !Array.isArray(l.players)) return null;
  return {
    mode: l.mode === 'table' ? 'table' : 'lobby',
    deal: isInt(l.deal, 0, BIG) ? l.deal : 0,
    settings: cleanSettings(l.settings),
    max: MAX_HUMANS,
    players: l.players.slice(0, MAX_HUMANS).filter(isObj).map(p => ({
      name: typeof p.name === 'string' ? p.name.slice(0, 32) : '?',
      host: p.host === true, connected: p.connected !== false, seated: p.seated === true, you: p.you === true,
    })),
  };
}

// ---------------------------------------------------------------- guest

export function createGuest({ channel, name, resume, now }) {
  const guest = {
    onChange: null,
    status: 'joining',      // joining | lobby | table | refused | closed
    reason: null,           // refuse reason, or 'host-left' / 'dropped' / 'timeout' / 'lost' / 'left' once closed
    id: null, secret: null, lobby: null, view: null, deal: 0, viewAt: 0, nack: null,
  };
  let lastHeard = now(), lastSent = now();
  const out = (t, body) => { if (guest.status === 'refused' || guest.status === 'closed') return; lastSent = now(); try { channel.send(JSON.stringify(Object.assign({ v: PROTOCOL, t }, body))); } catch { /* drop handler */ } };
  const changed = () => { if (guest.onChange) guest.onChange(); };
  const end = (status, reason) => {
    if (guest.status === 'refused' || guest.status === 'closed') return;
    guest.status = status; guest.reason = reason;
    try { channel.close(); } catch { /* ignore */ }
    changed();
  };
  const placed = () => { if (guest.status === 'refused' || guest.status === 'closed' || !guest.id) return; guest.status = guest.lobby?.mode === 'table' && guest.view ? 'table' : 'lobby'; };

  Object.assign(guest, {
    start() { out('hello', { name: cleanName(name, ''), resume: resume || undefined }); },
    receive(text) {
      if (guest.status === 'refused' || guest.status === 'closed') return;
      lastHeard = now();
      const m = parseMessage(text, LIMITS.hostBytes);
      if (!m || m.v !== PROTOCOL || !HOST_TYPES.has(m.t)) return;
      switch (m.t) {
        case 'welcome': {
          const id = str(m.id, 40), secret = str(m.secret, 64);
          if (!id || !secret) return;
          guest.id = id; guest.secret = secret; placed(); break;
        }
        case 'lobby': {
          const l = sanitizeLobby(m);
          if (!l) return;
          guest.lobby = l;
          if (l.mode === 'lobby') guest.view = null;
          placed(); break;
        }
        case 'view': {
          const v = sanitizeView(m.view);
          if (!v || !isInt(m.deal, 1, BIG)) return;
          guest.view = v; guest.deal = m.deal; guest.viewAt = now(); placed(); break;
        }
        case 'nack': guest.nack = str(m.reason, 40); break;
        case 'refuse': end('refused', REFUSALS.has(m.reason) ? m.reason : 'closed'); return;
        case 'closed': end('closed', 'host-left'); return;
        case 'ping': return;
      }
      changed();
    },
    dropped() { end('closed', guest.status === 'joining' ? 'lost' : 'dropped'); },
    pulse() {
      const t = now();
      if (guest.status === 'refused' || guest.status === 'closed') return;
      if (t - lastHeard > LIMITS.silenceMs) { end('closed', guest.status === 'joining' ? 'lost' : 'timeout'); return; }
      if (t - lastSent > LIMITS.pingMs) out('ping', {});
    },
    act(a) { const c = cleanAction(a); if (!c) return false; out('act', { a: c }); return true; },
    setName(n) { out('name', { name: cleanName(n, '') }); },
    leave() { out('bye', {}); end('closed', 'left'); },
    tickNow() { return guest.view ? guest.view.tick + Math.min(LIMITS.viewEveryMs * 2, now() - guest.viewAt) / TICK_MS : 0; },
  });
  return guest;
}

// ---------------------------------------------------------------- in-memory channel pair (tests, loopback)

// Returns [a, b]; text sent on one side is delivered to the other side's `onText` through `deliver` (default:
// a microtask, so ordering is preserved and nothing re-enters synchronously).
export function channelPair(deliver = fn => queueMicrotask(fn)) {
  const mk = () => ({ onText: null, onClose: null, open: true, peer: null });
  const a = mk(), b = mk();
  a.peer = b; b.peer = a;
  const side = s => ({
    send(text) { if (!s.open) return; const p = s.peer; deliver(() => { if (p.open && p.onText) p.onText(text); }); },
    close() { if (!s.open) return; s.open = false; const p = s.peer; deliver(() => { if (p.open) { p.open = false; if (p.onClose) p.onClose(); } }); },
    set onText(f) { s.onText = f; }, set onClose(f) { s.onClose = f; },
  });
  return [side(a), side(b)];
}
