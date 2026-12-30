// The lobby protocol: a host and guests over in-memory channels, with a clock the test turns. Run: node tests/room.mjs
import assert from 'node:assert/strict';
import * as L from '../logic.js';
import { createHost, createGuest, channelPair, parseRoomCode, cleanAction, sanitizeView, botsFor, LIMITS } from '../src/room.js';
const rng = seed => () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 4294967296; };
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
let t = 0, n = 0; const now = () => t;
const host = createHost({ L, hostName: 'Ana', settings: { bots: 2, hands: 3 }, now, random: rng(3) });
const sent = [];
function join(name, resume) {
  const [a, b] = channelPair();
  const spy = { send: x => { sent.push([name, x]); a.send(x); }, close: a.close };
  const port = host.attach(spy); a.onText = port.receive; a.onClose = port.drop;
  const g = createGuest({ channel: b, name, resume, now }); b.onText = x => g.receive(x); b.onClose = () => g.dropped();
  g.start(); return { g, wire: b };
}
const ok = (name, c) => { assert.ok(c, name); n++; console.log('ok  ' + name); };
const bia = join('Bia'), caio = join('Caio'); await flush();
ok('two guests sit in the lobby', bia.g.status === 'lobby' && host.lobby().players.length === 3);
host.deal(); await flush();
ok('the table is dealt: three people and two computer players', bia.g.status === 'table' && bia.g.view.seats.length === 5);
ok('names travel', bia.g.view.seats.map(s => s.name).slice(0, 3).join() === 'Ana,Bia,Caio');
let left = false, back = null, leaks = 0, acted = 0;
const samples = {};
for (let k = 0; k < 30000 && host.state.phase !== 'over'; k++) {
  t += 100; host.pump(); await flush();
  host.act({ type: 'auto' }); if (host.state.phase === 'handover') host.act({ type: 'continue' });
  samples[host.state.phase] ||= L.viewFor(host.state, bia.g.id);
  for (const p of [bia, back || caio]) {
    p.g.pulse(); const v = p.g.view;
    if (!v || p.g.status !== 'table') continue;
    if (v.phase === 'handover' && !v.ready) p.g.act({ type: 'continue' });
    if (v.phase !== 'handover' && v.phase !== 'over') v.seats.forEach((s, i) => { if (i !== v.you && s.hand) leaks++; });
    if (v.advice) { if (p.g.act(v.advice)) acted++; }
  }
  await flush();
  if (!left && host.state.round === 2 && host.state.phase === 'playing') { left = true; caio.wire.close(); await flush(); ok('a guest who drops is played by the house', host.state.seats[2].connected === false); }
  if (left && !back && host.state.phase === 'handover') { back = join('Caio', caio.g.secret); await flush(); ok('and gets the same seat back', back.g.view.you === 2 && host.state.seats[2].connected); }
}
ok(`the match is played out over the wire (${acted} guest moves)`, host.state.phase === 'over' && acted > 20);
ok('everyone sees the same winner', bia.g.view.winner === host.state.winner && back.g.view.winner === host.state.winner);
ok('no hidden hand was ever sent', leaks === 0 && sent.every(([, x]) => { const m = JSON.parse(x); return m.t !== 'view' || ['handover', 'over'].includes(m.view.phase) || m.view.seats.every((s, i) => i === m.view.you || s.hand === null); }));
ok('actions are rebuilt from scratch', cleanAction({ type: 'play', cards: [1, 99] }) === null && cleanAction({ type: 'tick' }) === null && JSON.stringify(cleanAction({ type: 'pass', player: 'p0' })) === '{"type":"pass"}');
ok('a hostile view is refused or cleaned', sanitizeView({}) === null && sanitizeView({ phase: 'playing', seats: [{}, {}, {}], plays: [{ cards: 'x' }], pile: { rank: 99 } }).pile === null);
ok('codes are read from a bare code, a link and a pasted invitation', ['k7mp-2q', 'botecopresidente://join?room=K7MP2Q', 'Vem jogar! Código da sala: K7MP2Q'].every(x => parseRoomCode(x).code === 'K7MP2Q') && parseRoomCode('hello').error === 'format');
ok('never fewer than three seats', botsFor(1, 0) === 2 && botsFor(2, 0) === 1 && botsFor(3, 0) === 0 && botsFor(4, 5) === 2);
samples.over ||= L.viewFor(host.state, bia.g.id);
ok('published views pass sanitizeView in every phase', ['playing', 'exchange', 'handover', 'over'].every(p => samples[p] && sanitizeView(samples[p])));
ok('handover and over views need every seat in finish', [undefined, [], samples.handover.finish.slice(0, -1), samples.handover.finish.map(() => 0), [0, 1, 99, 2, 3]]
  .every(f => sanitizeView({ ...samples.handover, finish: f }) === null && sanitizeView({ ...samples.over, finish: f }) === null));
ok('over views need ranking to be a permutation of the seats', [null, undefined, [], samples.over.ranking.slice(0, -1), samples.over.ranking.map(() => 0)]
  .every(r => sanitizeView({ ...samples.over, ranking: r }) === null) && sanitizeView({ ...samples.over, ranking: [...samples.over.ranking].reverse() }).ranking.length === samples.over.ranking.length);

const closeReason = ({ phase = 'lobby', how, silent = 0 }) => {
  let clock = 100;
  const ch = { send() {}, close() {} };
  const g = createGuest({ channel: ch, name: 'Teste', now: () => clock });
  g.start();
  if (phase !== 'joining') g.receive(JSON.stringify({ v: 1, t: 'welcome', id: 'p9', secret: 'sec' }));
  clock += silent;
  if (how === 'drop') g.dropped(); else if (how === 'pulse') g.pulse(); else g.receive(JSON.stringify({ v: 1, t: 'closed' }));
  return g.reason;
};
ok('only an explicit close message is host-left', closeReason({ how: 'closed' }) === 'host-left' && closeReason({ phase: 'joining', how: 'closed' }) === 'host-left');
ok('a dropped link after joining is dropped, before joining lost', closeReason({ how: 'drop' }) === 'dropped' && closeReason({ phase: 'joining', how: 'drop' }) === 'lost');
ok('silence after joining is timeout, while joining lost', closeReason({ how: 'pulse', silent: LIMITS.silenceMs + 1 }) === 'timeout' && closeReason({ phase: 'joining', how: 'pulse', silent: LIMITS.silenceMs + 1 }) === 'lost');
console.log(`${n} passed`);
