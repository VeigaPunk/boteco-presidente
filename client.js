// Boteco Presidente client: fixed 960x540 stage, screens, the table and its input.
// One session interface drives the table: solo (rules run here from logic.js), host (rules run here, guests play over the
// network through src/room.js) or guest (views arrive from the host). The interface only ever reads a view.
import * as L from './logic.js';
import { createRenderer } from './src/render.js';
import { createAudio } from './src/audio.js';
import { SeatPlates, setFamily, titleName, signed, make } from './src/ui.js';
import { Hand, Pile, cardName } from './src/table.js';
import { cardEl } from './src/cards.js';
import { createMusicPlayer } from './src/music.js';
import { createHost, createGuest, cleanName, cleanSettings, botsFor, parseRoomCode, MAX_HUMANS, MIN_SEATS } from './src/room.js';
import { seatSpots } from './src/layout.js';
import { lobbySupported, hostRoom, joinRoom, failureKey } from './src/net.js';
import { t, lang, setLang } from './src/i18n.js';

const KEY = k => `boteco-presidente.${k}`;
const SELF = 'you';
const $ = id => document.getElementById(id);
// The table repaints on every logic tick (10 Hz): write only what changed, so focus and screen readers stay put.
const setText = (el, s) => { s = String(s); if (el.textContent !== s) el.textContent = s; };
const setHidden = (el, h) => { if (el.hidden !== h) el.hidden = h; };
const setDisabled = (el, d) => { if (el.disabled !== d) el.disabled = d; };
const stage = $('stage'), canvas = $('game');
// Every frame starts with the opaque backdrop, so the canvas needs no alpha channel to blend with the page.
const g = canvas.getContext('2d', { alpha: false });

// ---------- persistence ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem(KEY(k)); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(KEY(k), JSON.stringify(v)); } catch { /* private mode: play on without saving */ } },
};
// Bots and house rules of the solo table, plus two choices of this player alone: family names and passing by itself.
const settings = (() => {
  const s = store.get('settings', {}) || {};
  return { ...cleanSettings(s), bots: Math.max(MIN_SEATS - 1, cleanSettings(s).bots), family: s.family === true, autopass: s.autopass === true };
})();
const saveSettings = () => store.set('settings', settings);
const record = Object.assign({ games: 0, wins: 0, pres: 0, streak: 0, bestStreak: 0 }, store.get('record', {}));
setFamily(settings.family);

// ---------- words ----------
setLang(store.get('lang', /^pt/i.test(navigator.language || '') ? 'pt' : 'en'));
try { globalThis.BotecoHost?.setLang?.(lang); } catch { /* bridge without setLang */ }
document.documentElement.lang = lang === 'pt' ? 'pt-BR' : 'en';
for (const el of document.querySelectorAll('[data-t]')) el.textContent = t(el.dataset.t);
for (const el of document.querySelectorAll('[data-a]')) el.setAttribute('aria-label', t(el.dataset.a));
// The rules, with the titles in the chosen names. These strings carry markup from src/i18n.js only.
function paintRules() {
  const names = { last: titleName('last'), viceLast: titleName('viceLast') };
  const fill = (root, key, n) => { root.replaceChildren(...Array.from({ length: n }, (_, i) => { const li = document.createElement('li'); li.innerHTML = t(key + (i + 1), names); return li; })); };
  fill($('intro-rules'), 'intro.', 3); fill($('how-list'), 'how.', 7);
}
paintRules();

// ---------- randomness for the local rules ----------
function mulberry(seed) { return () => { seed = (seed + 0x6d2b79f5) >>> 0; let x = Math.imul(seed ^ (seed >>> 15), seed | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; }
const freshSeed = () => { try { return crypto.getRandomValues(new Uint32Array(1))[0]; } catch { return (performance.now() * 1000) >>> 0; } };
const ctx = { tick: 0, now: 0, random: mulberry(freshSeed()) };

// ---------- fit: crisp letterboxed stage ----------
// The stage fits inside the safe area (display cut-outs, rounded corners). While a text field has focus and an
// on-screen keyboard shrinks the viewport (the layout viewport or only the visual one), the stage keeps its size and
// slides so the field stays in view; it settles back when the keyboard closes.
let pxScale = 1, steady = null, redraw = true; // redraw: resizing cleared the canvas
const frameEl = $('frame');
const insetProbe = document.createElement('div');
insetProbe.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;'
  + 'padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)';
document.body.append(insetProbe);
const typingField = () => { const a = document.activeElement; return a instanceof HTMLInputElement && a.type === 'text' && stage.contains(a) ? a : null; };
function fit() {
  const pad = getComputedStyle(insetProbe), px = v => parseFloat(v) || 0;
  const it = px(pad.paddingTop), ir = px(pad.paddingRight), ib = px(pad.paddingBottom), il = px(pad.paddingLeft);
  const W = innerWidth, H = innerHeight, vv = window.visualViewport;
  const visTop = vv ? vv.offsetTop : 0, visH = vv ? Math.min(H - visTop, vv.height) : H;
  const field = typingField();
  const keyboard = !!field && !!steady && W === steady.w && visH < steady.h * 0.85;
  if (!keyboard) steady = { w: W, h: H };
  const aw = W - il - ir, ah = steady.h - it - ib;
  const s = Math.min(aw / 960, ah / 540);
  const x = Math.round(il + (aw - 960 * s) / 2);
  let y = Math.round(it + (ah - 540 * s) / 2);
  if (keyboard) {
    const fr = field.getBoundingClientRect(), sr = stage.getBoundingClientRect(), k = s / (sr.height / 540);
    const top = (fr.top - sr.top) * k, bottom = (fr.bottom - sr.top) * k;
    if (y + top < visTop + 8 || y + bottom > visTop + visH - 8) y = Math.round(visTop + visH / 2 - (top + bottom) / 2);
  }
  frameEl.scrollTop = 0; frameEl.scrollLeft = 0;
  stage.style.transform = `translate(${x}px,${y}px) scale(${s})`;
  Object.assign(canvas.style, { left: x + 'px', top: y + 'px', width: Math.round(960 * s) + 'px', height: Math.round(540 * s) + 'px' });
  const ps = Math.max(1, Math.min(3, s * (devicePixelRatio || 1)));
  if (ps !== pxScale || canvas.width !== Math.round(960 * ps)) { pxScale = ps; canvas.width = Math.round(960 * ps); canvas.height = Math.round(540 * ps); redraw = true; }
}
addEventListener('resize', fit);
window.visualViewport?.addEventListener('resize', fit);
window.visualViewport?.addEventListener('scroll', fit);
document.addEventListener('focusin', () => requestAnimationFrame(fit));
document.addEventListener('focusout', () => setTimeout(fit, 0));
// Focusing a field can scroll the clipped frame to reveal it; fit() places the stage instead.
frameEl.addEventListener('scroll', fit);
fit();
// A long press on a touch screen opens no menu (save image, select); text fields keep theirs.
addEventListener('contextmenu', e => { if (!(e.target instanceof HTMLInputElement) && (e.pointerType === 'touch' || matchMedia('(pointer: coarse)').matches)) e.preventDefault(); });

// ---------- modules ----------
const renderer = createRenderer(g);
const audio = createAudio();
const plates = new SeatPlates($('seats'));
const hand = new Hand($('hand'), tapCard);
const pile = new Pile($('pile'));
audio.setMuted(store.get('muted', false));
const syncMute = () => { const m = audio.isMuted(); $('mute').classList.toggle('off', m); $('mute').setAttribute('aria-pressed', String(!m)); };
syncMute();
const ost = createMusicPlayer({ mount: $('music'), store });
ost.setMuted(audio.isMuted());
// The Android wrapper's bridge (share sheet, keep-alive for hosted rooms), absent in a browser.
const app = globalThis.BotecoHost;

// ---------- game state ----------
let state = null, view = null, lastEventId = 0, screen = 'title', sawOver = false, lastClockSec = -1;
let sel = new Set(), adviceShown = null, dealing = false, refusal = '';
// How often you chose what the waiter would have, for the result screen.
let tally = { moves: 0, same: 0 };
// A guest's own move between sending it and the host's view showing it: the controls wait.
let pending = 0;
let introDone = store.get('intro', 0) >= 1, introOpen = false;
let panelAt = 0, tradeUntil = 0; // when the standings may cover the table; how long the finished trade stays up
const timers = new Set();
const later = (ms, fn) => { const id = setTimeout(() => { timers.delete(id); fn(); }, ms); timers.add(id); };
const dropTimers = () => { for (const id of timers) clearTimeout(id); timers.clear(); };

// What lies over the table: null, 'menu' or 'help' (How to play, opened from the menu). The screen stays 'table'
// underneath: a solo table waits, an online table plays on.
let overlay = null, closeArmed = false;

const SCREENS = ['title', 'setup', 'howto', 'result', 'lobby', 'join', 'notice'];
function setScreen(name) {
  setOverlay(null);
  screen = name; stage.dataset.screen = name;
  for (const id of SCREENS) $(id).hidden = id !== name;
  if (name !== 'table') { $('callout').hidden = true; $('standings').hidden = true; $('trade').hidden = true; closeIntro(); }
  if (name === 'title') { showRecord(); paintResume(); }
}

// ---------- sessions ----------
// Every session answers view(), act(action) and tickNow(frac). Solo steps its own rules from the frame loop; host and
// guest sessions are paced by a clock worker, since timers in a background page are throttled.
const solo = {
  kind: 'solo',
  view: () => (state ? L.viewFor(state, SELF, ctx) : null),
  act(action) {
    if (!state) return false;
    ctx.now = ctx.tick * 100;
    if (!L.validateAction(state, SELF, action, ctx)) return false;
    state = L.applyAction(state, SELF, action, ctx);
    refresh();
    return true;
  },
  tickNow: frac => (state?.tick ?? 0) + frac,
};
const hostSession = room => ({ kind: 'host', room, view: () => room.view(), act: a => room.act(a), tickNow: () => room.tickNow() });
const guestSession = room => ({ kind: 'guest', room, view: () => room.view, act: a => room.act(a), tickNow: () => room.tickNow() });
let session = solo;
const inRoom = () => session.kind !== 'solo';

function startTable() {
  leaveRoom();
  ctx.random = mulberry(freshSeed()); ctx.tick = 0; ctx.now = 0;
  state = L.setup(ctx, [SELF], { bots: settings.bots, rules: settings });
  enterTable();
  if (!introDone) openIntro();
}
function logicTick() {
  ctx.tick = (state.tick || 0) + 1; ctx.now = ctx.tick * 100;
  state = L.applyAction(state, null, { type: 'tick' }, ctx);
  refresh();
}

// ---------- the solo match outlives the app ----------
// Saved whenever something happens, so leaving, or Android reclaiming the app, loses nothing: the title offers the match
// again until it is played out or a new one is dealt.
const SAVE_VERSION = 1;
function saveTable() {
  if (session !== solo || !state) return;
  store.set('table', state.phase === 'over' ? null : { v: SAVE_VERSION, state, tally });
}
// The saved match, or null when there is none or this version cannot play it on (checked on a copy).
function savedTable() {
  const s = store.get('table', null);
  if (!s || s.v !== SAVE_VERSION || !s.tally) return null;
  try {
    const copy = JSON.parse(JSON.stringify(s.state)), c = { tick: copy.tick + 1, now: 0, random: mulberry(1) };
    const v = L.viewFor(copy, SELF, c);
    if (!['playing', 'exchange', 'handover'].includes(v.phase) || v.you < 0) return null;
    L.viewFor(L.applyAction(copy, null, { type: 'tick' }, c), SELF, c);
    return s;
  } catch { return null; }
}
function resumeTable() {
  const s = savedTable();
  if (!s) { paintResume(); return; }
  leaveRoom();
  ctx.random = mulberry(freshSeed());
  state = s.state; ctx.tick = state.tick; ctx.now = ctx.tick * 100;
  // The turn clock starts afresh: nobody comes back to a turn about to run out.
  if (state.turnEndsAt) state.turnEndsAt = state.tick + L.config.turnTimeoutTicks;
  enterTable(true);
  tally = s.tally;
}
function paintResume() {
  const s = savedTable();
  $('resume').hidden = !s;
  if (s) $('resume').textContent = t('title.resume', { n: s.state.round });
  $('start').textContent = t(s ? 'title.new' : 'title.play');
  $('start').classList.toggle('brass', !s); $('start').classList.toggle('ghost', !!s);
}
const focusTitle = () => ($('resume').hidden ? $('start') : $('resume')).focus({ preventScroll: true });

// ---------- table menu ----------
function setOverlay(o) {
  if (overlay === o) return;
  const was = overlay;
  overlay = o; closeArmed = false;
  $('tablemenu').hidden = o !== 'menu'; $('howto').hidden = o !== 'help';
  for (const id of ['hand', 'bar', 'hud', 'standings']) $(id).inert = !!o;
  if (o === 'menu') {
    const k = session.kind;
    $('tm-title').textContent = t(k === 'solo' ? 'menu.solo' : 'menu.room'); $('tm-text').textContent = t(k === 'solo' ? 'menu.solo.d' : 'menu.room.d');
    $('tm-note').textContent = t(`menu.${k}.n`); $('tm-leave').textContent = t(k === 'host' ? 'menu.close' : 'menu.leave');
    (was === 'help' ? $('tm-how') : $('tm-back')).focus({ preventScroll: true });
  } else if (o === 'help') $('how-back').focus({ preventScroll: true });
  else if (was) $('btn-menu').focus({ preventScroll: true });
}
function openMenu() { if (screen === 'table' && !introOpen) setOverlay('menu'); }
function leaveTable() {
  // Closing a hosted table ends it for everyone: ask once more, in place.
  if (session.kind === 'host' && !closeArmed) {
    closeArmed = true;
    $('tm-leave').textContent = t('menu.sure'); $('tm-note').textContent = t('menu.sure.n');
    return;
  }
  toTitle();
}
// One step back (Escape, and Back in the Android app). False when there is nowhere to go back to, or when going back
// would drop a lobby: the app then goes to the background, like Home.
function goBack() {
  if (ost.closePanel()) return true;
  if (introOpen) { closeIntro(); return true; }
  if (screen === 'table') { if (overlay === 'help') setOverlay('menu'); else if (overlay) setOverlay(null); else openMenu(); return true; }
  if (screen === 'result' && !inRoom()) { toTitle(); return true; }
  const button = { howto: 'how-back', setup: 'setup-back', join: 'join-back', notice: 'notice-ok' }[screen];
  if (button) $(button).click();
  return !!button;
}

// Shared by every session: sit down at a freshly dealt table, or back at a saved one.
function enterTable(resumed = false) {
  dropTimers(); sawOver = false; pending = 0; sel.clear(); adviceShown = null; refusal = ''; panelAt = 0; tradeUntil = 0;
  tally = { moves: 0, same: 0 };
  view = session.view();
  if (!view) return;
  const evs = view.events || [];
  lastEventId = resumed && evs.length ? evs[evs.length - 1].id : 0;
  plates.key = ''; hand.clear(); pile.clear();
  setScreen('table');
  audio.unlock(); ost.setScene('table'); ost.unlock();
  refresh();
}
function send(action) {
  if (!view || screen !== 'table' || pending) return false;
  const ok = session.act(action);
  // A guest's move goes over the network: the controls wait until the host's view shows it, two seconds at most.
  if (ok && session.kind === 'guest') { pending = lastEventId + 1; const mark = pending; later(2000, () => { if (pending === mark) { pending = 0; paintTable(); } }); }
  return ok;
}

// ---------- view to interface ----------
const nameOf = i => (i === view.you ? t('you') : view.seats[i]?.name ?? '?');
// A seat's sounds come from its side of the table.
const panOf = i => { const s = seatSpots(view.seats.length, view.you)[i]; return s && !s.self ? ((s.x - 480) / 480) * 0.8 : 0; };
function callout(text, cls = '', ms = 1800) {
  const c = $('callout');
  c.className = cls; c.textContent = text; c.hidden = false;
  c.style.animation = 'none'; void c.offsetWidth; c.style.animation = '';
  clearTimeout(callout.id); callout.id = setTimeout(() => { c.hidden = true; }, ms);
}
const canBuzz = !app && typeof navigator.vibrate === 'function';
function buzz(p) { if (canBuzz && !audio.isMuted()) { try { navigator.vibrate(p); } catch { /* not allowed yet */ } } }

function refresh() {
  const next = session.view();
  if (!next) return;
  view = next;
  const fresh = (view.events || []).filter(e => e.id > lastEventId);
  if (fresh.length) { lastEventId = fresh[fresh.length - 1].id; pending = 0; }
  // After a long gap (an online table in the background) only the tail animates.
  const quiet = Math.max(0, fresh.length - 12);
  plates.update(view);
  fresh.forEach((e, i) => { if (i >= quiet) onEvent(e); else if (e.kind === 'hand') newHand(); });
  paintTable(fresh.length > 0 && !quiet);
  if (view.phase === 'over' && !sawOver) { sawOver = true; later(2600, showResult); }
  if (fresh.length) saveTable();
}
function newHand() { sel.clear(); adviceShown = null; refusal = ''; dealing = true; panelAt = 0; plates.hush(); }

function onEvent(e) {
  const me = e.seat === view.you && view.you >= 0;
  switch (e.kind) {
    case 'hand':
      newHand(); audio.sfx('deal');
      callout(e.round === 1 ? t('call.hand1') : t('call.hand', { n: e.round }), '', 1100);
      break;
    case 'gave':
      audio.sfx('give', panOf(e.seat));
      if (me || e.target === view.you) tradeUntil = performance.now() + 5000;
      break;
    case 'turn':
      sel.clear(); adviceShown = null; refusal = '';
      if (me) { audio.sfx('turn'); announceTurn(); if (settings.autopass && view.pile && !anyPlayable()) later(900, () => { if (myTurn() && !anyPlayable() && !overlay) send({ type: 'pass' }); }); }
      break;
    case 'play': audio.sfx('play', panOf(e.seat)); break;
    case 'pass': audio.sfx('pass', panOf(e.seat)); plates.say(e.seat, t('say.pass'), '', 1200); break;
    case 'clear': audio.sfx('clear'); if (me) callout(t('call.clearYou'), 'good', 1100); break;
    case 'revolution':
      audio.sfx('revolution'); plates.say(e.seat, t('say.rev'), 'rev', 2200); callout(t(e.on ? 'call.revOn' : 'call.revOff'), 'red', 2200);
      break;
    case 'out':
      audio.sfx('out', panOf(e.seat)); plates.say(e.seat, t('say.out'), 'out', 2200);
      if (e.place === 1) { callout(me ? t('call.presidentYou') : t('call.president', { name: nameOf(e.seat) }), 'good', 2000); if (me) audio.sfx('glass'); }
      else if (me) callout(t('call.outYou', { p: e.place }), 'good', 1800);
      break;
    case 'timeout': audio.sfx('timeout'); callout(me ? t('call.timeoutYou') : t('call.timeout', { name: nameOf(e.seat) }), 'red', 1800); break;
    case 'end': {
      panelAt = performance.now() + 2300; later(2350, paintTable);
      const last = e.target, title = titleName('last');
      later(500, () => { callout(last === view.you ? t('call.lastYou', { title }) : t('call.last', { name: nameOf(last), title }), last === view.you ? 'red' : '', 1700); if (last === view.you) { audio.sfx('bad'); buzz([60, 50, 90]); } });
      break;
    }
  }
}

// ---------- what you may do now ----------
const myTurn = () => !!view && view.phase === 'playing' && view.you >= 0 && view.turn === view.you && !view.clearing && !pending;
const giving = () => !!view && view.owed > 0 && !pending;
const myHand = () => view?.seats[view.you]?.hand || [];
const ofRank = r => myHand().filter(c => L.rankOf(c) === r);
const rules = () => ({ mustOpen: view.mustOpen, reversed: view.reversed });
const problem = cards => L.playProblem(cards, myHand(), view.pile, rules());
// Whether a rank has a legal play in your hand: the needed number of cards, or any number when you lead.
const rankOK = r => { const same = ofRank(r); return same.length > 0 && problem(view.pile ? same.slice(0, view.pile.count) : same) === null; };
const anyPlayable = () => myHand().some(c => rankOK(L.rankOf(c)));
const setName = cards => t('set.' + cards.length, { r: L.RANKS[L.rankOf(cards[0])] });
const picked = () => myHand().filter(c => sel.has(c));

function why(r) {
  const same = ofRank(r), p = view.pile;
  if (view.mustOpen) return t('no.opener');
  if (p && same.length < p.count && p.count > 1 && L.beats(r, p.rank, view.reversed)) return t('no.few', { need: t('need.' + p.count), r: L.RANKS[r] });
  return p ? t(view.reversed ? 'no.lowRev' : 'no.low', { r: L.RANKS[p.rank] }) : '';
}
// One tap picks what the table needs of that rank; when you lead it picks the whole set, and single cards can be put
// back. When you owe cards, taps pick them one by one.
function tapCard(c) {
  if (screen !== 'table' || overlay || introOpen) return;
  refusal = '';
  if (giving()) {
    if (sel.has(c)) sel.delete(c); else { sel.add(c); if (sel.size > view.owed) sel.delete([...sel][0]); }
    audio.sfx('pick'); paintTable(); return;
  }
  if (!myTurn()) return;
  const r = L.rankOf(c), need = view.pile?.count;
  if (sel.has(c)) {
    if (need || sel.size === 1) sel.clear();
    else if (view.mustOpen && c === L.OPENER) { refuse(c, t('no.opener')); return; }
    else sel.delete(c);
  } else if (!rankOK(r)) { refuse(c, why(r)); return; }
  else if (picked().length && L.rankOf(picked()[0]) === r) { sel.add(c); if (need && sel.size > need) sel.delete([...sel][0]); }
  else { const same = ofRank(r); sel = new Set(need ? [c, ...same.filter(x => x !== c)].slice(0, need) : same); }
  audio.sfx('pick'); paintTable();
}
function refuse(c, text) { refusal = text; hand.refuse(c); audio.sfx('bad'); paintTable(); }

function doPlay() {
  const cards = picked();
  if (giving()) { if (cards.length === view.owed && send({ type: 'give', cards })) { sel.clear(); paintTable(); } return; }
  if (!myTurn() || !cards.length || problem(cards) !== null) return;
  act({ type: 'play', cards });
}
function doPass() { if (myTurn() && view.pile) act({ type: 'pass' }); }
function act(a) {
  const w = view.advice;
  const same = !!w && w.type === a.type && (a.type === 'pass' || (w.cards.length === a.cards.length && L.rankOf(w.cards[0]) === L.rankOf(a.cards[0])));
  tally.moves++; if (same) tally.same++;
  if (!send(a)) { tally.moves--; if (same) tally.same--; return; }
  adviceShown = null; paintTable();
}
function askAdvice() {
  if (!(myTurn() || giving()) || !view.advice) return;
  const a = adviceShown = view.advice;
  refusal = ''; sel = new Set(a.cards || []);
  audio.sfx('click'); paintTable();
  (a.type === 'pass' ? $('btn-pass') : $('btn-play')).animate([{ translate: '0 0' }, { translate: '0 -5px' }, { translate: '0 0' }], { duration: 300, iterations: 2 });
}

// ---------- painting the table ----------
function hintText() {
  const v = view, me = v.seats[v.you];
  if (v.you < 0) return t('hud.watch');
  if (refusal) return refusal;
  if (v.phase === 'exchange') {
    const tr = v.exchange.find(x => x.to === v.you && !x.done);
    return tr ? t('hint.give' + tr.n, { name: nameOf(tr.from) }) : t('hint.exchange');
  }
  if (v.phase !== 'playing') return '';
  if (me.place !== null) return t('hint.out');
  if (v.clearing) return t('hint.clear');
  if (v.turn === v.you) {
    if (v.mustOpen) return t('hint.opener');
    if (!v.pile) return t('hint.lead');
    if (!anyPlayable()) return t('hint.none');
    return t(v.reversed ? 'hint.beatRev' : 'hint.beat', { need: t('need.' + v.pile.count), r: L.RANKS[v.pile.rank] });
  }
  if (me.passed && v.rules.lockPass) return t('hint.passed');
  return t('hint.turn', { name: nameOf(v.turn) });
}
function paintTable(animate = false) {
  if (!view || screen !== 'table') return;
  const v = view, turn = myTurn(), owe = giving(), cards = myHand();
  sel = new Set([...sel].filter(c => cards.includes(c)));
  setText($('hud-round'), t('hud.round', { n: v.round, m: v.rules.hands }));
  setText($('hud-rules'), v.reversed ? t('hud.rev') : v.you < 0 ? t('hud.watch') : t('level.' + v.rules.level));
  $('hud-rules').classList.toggle('hot', v.reversed);
  // Your hand first: the pile's animation starts where the played cards lay.
  const over = v.phase === 'handover' || v.phase === 'over', deal = dealing;
  dealing = false;
  hand.update(over ? [] : cards, sel, c => (turn && !rankOK(L.rankOf(c))) || (!!cards.length && !turn && !owe && v.phase === 'playing' && v.seats[v.you].passed && v.rules.lockPass), { deal, live: turn || owe });
  pile.update(v, hand.left, animate);
  // Controls.
  setHidden($('bar'), over);
  $('bar').classList.toggle('mine', turn || owe);
  setText($('hint'), hintText());
  const p = picked(), can = turn || owe;
  setHidden($('acts'), v.you < 0 || (!owe && v.phase === 'exchange') || v.seats[v.you]?.place !== null);
  setHidden($('btn-pass'), owe);
  setDisabled($('btn-pass'), !turn || !v.pile);
  $('btn-pass').classList.toggle('nudge', turn && !!v.pile && !anyPlayable());
  setText($('btn-play'), owe ? t('btn.give') : p.length && turn ? t('btn.playWhat', { what: setName(p) }) : t('btn.play'));
  setDisabled($('btn-play'), owe ? p.length !== v.owed : !turn || !p.length || problem(p) !== null);
  setDisabled($('btn-advice'), !can || !v.advice);
  const a = can ? adviceShown : null;
  $('btn-advice').classList.toggle('said', !!a);
  setText($('btn-advice'), !a ? t('btn.advice') : a.type === 'play' ? t('advice.play', { what: setName(a.cards) }) : t('advice.' + a.type));
  paintTrade(); paintStandings();
}
const minis = cards => { const d = make('div', 'minis'); d.append(...cards.map(c => { const el = cardEl(c); el.setAttribute('role', 'img'); el.setAttribute('aria-label', cardName(c)); return el; })); return d; };
// Your side of the exchange: what was taken and what came back.
function paintTrade() {
  const v = view, el = $('trade');
  const tr = v.you >= 0 && v.exchange?.find(x => x.from === v.you || x.to === v.you);
  const show = !!tr && !v.pile && (v.phase === 'exchange' || (v.phase === 'playing' && performance.now() < tradeUntil));
  setHidden(el, !show);
  if (!show) { el.key = ''; return; }
  const key = JSON.stringify([v.round, tr]);
  if (el.key === key) return;
  el.key = key;
  const mine = tr.to === v.you, other = { name: nameOf(mine ? tr.from : tr.to) };
  const part = (k, cards) => { const d = make('div'); d.append(make('p', '', t(k, other)), minis(cards)); return d; };
  el.replaceChildren(part(mine ? 'trade.got' : 'trade.gave', tr.taken || []), ...(tr.back ? [part(mine ? 'trade.gave' : 'trade.got', tr.back)] : []));
}
function row(i, place, delta) {
  const s = view.seats[i], li = make('li', i === view.you ? 'me' : '');
  li.dataset.title = s.title || '';
  li.append(make('span', 'n', place), make('span', 'w', nameOf(i)), make('span', 't', delta === null ? '' : titleName(s.title)), make('span', 'd', delta === null ? '' : signed(delta)), make('span', 'p', String(s.points).replace('-', '\u2212')));
  return li;
}
function paintStandings() {
  const v = view, el = $('standings'), done = Array.isArray(v.finish) && v.finish.length === v.seats.length && v.finish.every(i => Number.isInteger(i) && v.seats[i]);
  const show = v.phase === 'handover' && done && performance.now() >= panelAt;
  if (!show) { setHidden(el, true); el.key = ''; return; }
  setText($('btn-continue'), t(v.ready ? 'btn.waiting' : 'btn.next')); setDisabled($('btn-continue'), v.ready);
  if (el.key === v.round) return;
  el.key = v.round;
  $('callout').hidden = true;
  $('st-title').textContent = t('end.title', { n: v.round });
  $('st-list').replaceChildren(...v.finish.map((i, k) => row(i, k + 1, L.POINTS[v.seats[i].title])));
  const last = v.finish[v.finish.length - 1], left = v.seats[last].hand || [];
  $('st-left').replaceChildren(...(left.length ? [make('span', '', t('end.left', { name: nameOf(last) })), minis(left)] : []));
  $('st-note').textContent = t('end.tribute', { a: nameOf(last), b: v.finish[0] === v.you ? t('you').toLowerCase() : nameOf(v.finish[0]) });
  el.hidden = false;
  if (!overlay) $('btn-continue').focus({ preventScroll: true });
}
function updateClock(frac) {
  if (!myTurn() && !giving()) return;
  const left = Math.max(0, view.turnEndsAt - session.tickNow(frac));
  $('clock-fill').style.transform = `scaleX(${Math.min(1, left / view.rules.turnTimeoutTicks)})`;
  const sec = Math.ceil(left / view.rules.tickRate);
  $('clock').classList.toggle('hurry', sec <= 8);
  if (sec !== lastClockSec) { if (sec <= 5 && sec > 0) audio.sfx('tick'); lastClockSec = sec; }
}
// Screen readers hear whose turn it is, with your cards.
function announceTurn() { $('sr').textContent = `${t('sr.turn')} ${hintText()} ${myHand().map(cardName).join(', ')}`; }

// ---------- first table ----------
// The first match is dealt under a short card with the rules that matter at once; the table waits until it is closed.
function openIntro() {
  introOpen = true; $('intro').hidden = false; $('callout').hidden = true; paintChoices();
  for (const id of ['hand', 'bar', 'hud', 'standings']) $(id).inert = true;
  $('intro-go').focus({ preventScroll: true });
}
function closeIntro() {
  if (!introOpen) return;
  const from = $('intro').contains(document.activeElement);
  introOpen = false; introDone = true; $('intro').hidden = true; store.set('intro', 1);
  for (const id of ['hand', 'bar', 'hud', 'standings']) $(id).inert = false;
  if (from) $('btn-menu').focus({ preventScroll: true }); // the card took the focus with it
}

// ---------- choices shared by the setup screen, the first-table card and the lobby ----------
const CHOICES = { level: Object.keys(L.config.levels), hands: L.config.lengths };
const choiceLabel = (k, v) => (k === 'level' ? t('level.' + v) : t('length.n', { n: v }));
const RULES = [['lockPass', 'rule.lock'], ['revolution', 'rule.rev'], ['lastOpens', 'rule.lastOpens']];
const PERSONAL = [['family', 'rule.family'], ['autopass', 'rule.autopass']];
const ruleName = key => t(key === 'rule.lastOpens' && settings.family ? key + '.family' : key);
const roomRules = () => (session.kind === 'host' ? session.room.settings : session.kind === 'guest' ? session.room.lobby?.settings : null);

for (const root of document.querySelectorAll('[data-choice]')) {
  const k = root.dataset.choice;
  root.setAttribute('role', 'radiogroup'); root.setAttribute('aria-label', t(k === 'level' ? 'level' : 'length'));
  for (const v of CHOICES[k]) {
    const b = make('button', 'stake', choiceLabel(k, v));
    b.type = 'button'; b.value = v; b.setAttribute('role', 'radio');
    b.addEventListener('click', () => choose(k, v, 'room' in root.dataset));
    root.append(b);
  }
}
function choose(k, v, room) {
  audio.sfx('pick');
  if (room) { hostSet({ [k]: v }); return; }
  if (settings[k] === v) return;
  settings[k] = v; saveSettings();
  // On the first-table card nothing has been played yet: deal again at the chosen level.
  if (introOpen) startTable(); else paintChoices();
}
function paintChoices() {
  for (const root of document.querySelectorAll('[data-choice]')) {
    const s = 'room' in root.dataset ? roomRules() : settings;
    if (s) for (const b of root.children) { const on = b.value === String(s[root.dataset.choice]); b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); }
  }
  for (const n of document.querySelectorAll('[data-note]')) n.textContent = t(`level.${settings.level}.d`);
}
function check(cls, key, on, change, note) {
  const l = make('label', cls), i = document.createElement('input');
  i.type = 'checkbox'; i.checked = on; i.addEventListener('change', () => { audio.sfx('pick'); change(i.checked); });
  l.append(i, make('span', '', ruleName(key)));
  if (note) l.append(make('small', '', t(key + '.d')));
  return l;
}

// ---------- setup screen ----------
function showSetup() {
  $('setup-bots').replaceChildren(...L.config.botRoster.map((b, i) => {
    const el = make('button', 'botcard'); el.type = 'button';
    el.append(make('div', 'nm', b.name), make('div', 'tp', t('temper.' + b.temper)), make('div', 'ds', t('blurb.' + b.temper)));
    el.addEventListener('click', () => { const n = i + 1; settings.bots = Math.max(MIN_SEATS - 1, settings.bots === n ? n - 1 : n); saveSettings(); audio.sfx('pick'); paintSetup(); });
    return el;
  }));
  const toggle = ([k, key]) => check('toggle', key, settings[k], on => { settings[k] = on; saveSettings(); if (k === 'family') { setFamily(on); paintRules(); showSetup(); } }, true);
  $('setup-toggles').replaceChildren(...[...RULES, ...PERSONAL].map(toggle));
  paintSetup();
  if (screen !== 'setup') setScreen('setup');
}
function paintSetup() {
  [...$('setup-bots').children].forEach((el, i) => { const on = i < settings.bots; el.classList.toggle('on', on); el.setAttribute('aria-pressed', String(on)); });
  $('setup-go').textContent = t('setup.go', { n: settings.bots + 1 });
  paintChoices();
}

// ---------- result ----------
function showResult() {
  if (screen !== 'table' || view?.phase !== 'over') return;
  const v = view, n = v.seats.length;
  if (!Array.isArray(v.ranking) || v.ranking.length !== n || !v.ranking.every(i => Number.isInteger(i) && v.seats[i])) return;
  const me = v.seats[v.you], win = v.result === 'win', champion = nameOf(v.winner);
  // The personal record counts solo matches only.
  if (!inRoom()) {
    record.games++; record.pres += me.presidencies;
    if (win) { record.wins++; record.streak++; record.bestStreak = Math.max(record.bestStreak, record.streak); } else record.streak = 0;
    store.set('record', record);
  }
  $('res-title').textContent = !me ? t('res.watch', { name: champion }) : win ? t('res.win') : t('res.loss', { name: champion });
  $('res-rank').textContent = me ? t('res.place', { p: v.ranking.indexOf(v.you) + 1, n, pts: signed(me.points) }) : '';
  $('res-list').replaceChildren(...v.ranking.map((i, k) => row(i, k + 1, null)));
  $('res-detail').textContent = me ? [t('res.pres', { k: me.presidencies, m: v.round }), tally.moves ? t('res.review', { a: tally.same, b: tally.moves }) : ''].join(' ') : '';
  const k = session.kind;
  $('again').hidden = k === 'guest'; $('res-setup').hidden = k !== 'solo'; $('res-lobby').hidden = k !== 'host'; $('res-wait').hidden = k !== 'guest';
  $('res-title-btn').textContent = t(k === 'host' ? 'lobby.close' : k === 'guest' ? 'menu.leave' : 'res.title');
  if (me) audio.sfx(win ? 'win' : 'lose');
  setScreen('result');
  (k === 'guest' ? $('res-title-btn') : $('again')).focus({ preventScroll: true });
}
function showRecord() {
  $('title-record').textContent = record.games ? t('record', { w: record.wins, g: record.games, p: record.pres, s: record.bestStreak }) : '';
}

// ---------- online tables ----------
const roomParam = new URLSearchParams(location.search).get('room');
let roomCode = null, roomNet = null, seenDeal = 0, clock = null, joinAttempt = 0, noticeRetry = null, joining = false;
const savedName = () => cleanName(store.get('name', ''), '');

// A worker timer keeps firing at 10 Hz in a background tab, where page timers are throttled; the host still derives
// its ticks from elapsed time, so a late timer only means a catch-up.
function startClock(fn) {
  stopClock();
  try {
    const url = URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 100);'], { type: 'text/javascript' }));
    const w = new Worker(url);
    URL.revokeObjectURL(url);
    w.onmessage = fn;
    clock = { stop: () => w.terminate() };
  } catch {
    const id = setInterval(fn, 100);
    clock = { stop: () => clearInterval(id) };
  }
}
function stopClock() { if (clock) { clock.stop(); clock = null; } }

// Ends any room session (closing it for guests when hosting) and returns to solo.
function leaveRoom() {
  joining = false;
  if (!inRoom()) return;
  const r = session.room;
  r.onChange = null;
  if (session.kind === 'host') r.close(); else if (r.status !== 'closed' && r.status !== 'refused') r.leave();
  if (roomNet) { roomNet.close(); roomNet = null; }
  stopClock(); dropTimers();
  session = solo; state = null; view = null; roomCode = null; seenDeal = 0;
}
function toTitle() {
  leaveRoom(); joinAttempt++; dropTimers();
  // Back at the title the invitation is spent: a reload should not rejoin.
  if (location.search) history.replaceState(null, '', location.pathname);
  ost.setScene('intro');
  view = null;
  setScreen('title'); focusTitle();
}
function showNotice(title, text, retry = null) {
  $('notice-title').textContent = title; $('notice-text').textContent = text;
  $('notice-retry').hidden = !retry; noticeRetry = retry;
  setScreen('notice');
  (retry ? $('notice-retry') : $('notice-ok')).focus();
}

async function createLobby() {
  leaveRoom();
  const attempt = ++joinAttempt;
  const room = createHost({ L, hostName: savedName() || t('lobby.host'), settings: cleanSettings(store.get('lobby', null), cleanSettings(settings)), now: () => performance.now(), random: mulberry(freshSeed()) });
  session = hostSession(room); seenDeal = 0; roomCode = null;
  room.onChange = onRoom;
  startClock(() => room.pump());
  showLobby();
  joining = true;
  try {
    const net = await hostRoom({ attach: ch => room.attach(ch), onTrouble: x => console.debug('lobby: ' + x) });
    if (attempt !== joinAttempt || session.room !== room) { net.close(); return; }
    roomNet = net; roomCode = net.code;
    paintLobby();
    $('invite-copy').focus();
  } catch (e) {
    if (attempt !== joinAttempt || session.room !== room) return;
    leaveRoom();
    showNotice(t('notice.noLobby'), t(failureKey(e, 'host')), createLobby);
  } finally {
    if (attempt === joinAttempt) joining = false;
  }
}

const busy = b => { for (const id of ['join-go', 'join-name', 'join-input']) $(id).disabled = b; };

async function joinLobby() {
  const r = parseRoomCode($('join-input').value);
  if (r.error) {
    $('join-status').textContent = t(r.error === 'empty' ? 'join.empty' : 'join.format');
    $('join-input').setAttribute('aria-invalid', 'true'); $('join-input').focus();
    return;
  }
  const code = r.code, name = cleanName($('join-name').value, '');
  $('join-input').value = code; $('join-input').removeAttribute('aria-invalid');
  if (!name) { $('join-status').textContent = t('join.noName'); $('join-name').focus(); return; }
  store.set('name', name);
  // The code becomes the page's invitation: a reload goes back to the same seat.
  history.replaceState(null, '', location.pathname + '?room=' + code);
  leaveRoom();
  const attempt = ++joinAttempt, saved = store.get('room', null);
  const resume = saved && saved.code === code && typeof saved.secret === 'string' ? saved.secret : undefined;
  busy(true); $('join-status').textContent = t('join.going');
  joining = true;
  let room = null;
  try {
    const ch = await joinRoom({ code, onText: x => room?.receive(x), onClose: () => room?.dropped() });
    if (attempt !== joinAttempt) { ch.close(); return; }
    room = createGuest({ channel: ch, name, resume, now: () => performance.now() });
    roomNet = ch; session = guestSession(room); seenDeal = 0; roomCode = code;
    room.onChange = onRoom;
    startClock(() => room.pulse());
    room.start();
  } catch (e) {
    if (attempt === joinAttempt) showNotice(t('notice.noJoin'), t(failureKey(e, 'guest')), () => { showJoin(code); joinLobby(); });
  } finally { if (attempt === joinAttempt) { joining = false; busy(false); } }
}

// Host and guest rooms call this whenever something changed.
function onRoom() {
  const r = session.room;
  if (!r) return;
  if (session.kind === 'guest') {
    if (r.secret && r.secret !== store.get('room', null)?.secret) store.set('room', { code: roomCode, secret: r.secret });
    if (r.status === 'refused' || r.status === 'closed') { roomEnded(r); return; }
    if (r.status === 'joining') return;
  }
  const table = session.kind === 'host' ? r.mode === 'table' : r.status === 'table';
  const deal = session.kind === 'host' ? r.deals : r.deal;
  if (table) {
    if (deal !== seenDeal) { seenDeal = deal; enterTable(); }
    else if (screen === 'table') refresh();
  } else if (screen !== 'lobby') showLobby();
  else paintLobby();
}
function roomEnded(r) {
  // Only an explicit close by the host forfeits the saved seat; a dropped link keeps its secret so retry can rejoin.
  const reason = r.reason, offline = navigator.onLine === false, code = roomCode;
  const closed = reason === 'host-left' || reason === 'closed';
  if (closed) store.set('room', null);
  leaveRoom();
  const known = {
    full: ['notice.full', 'notice.full.d'], replaced: ['notice.replaced', 'notice.replaced.d'], version: ['notice.version', 'notice.version.d'],
    closed: ['notice.left', 'notice.left.d'], 'host-left': ['notice.left', 'notice.left.d'],
    lost: ['notice.noJoin', 'notice.lost.d'], dropped: ['notice.reconnect', 'notice.reconnect.d'], timeout: ['notice.reconnect', 'notice.reconnect.d'],
  };
  const noRejoin = closed || reason === 'full' || reason === 'replaced' || reason === 'version';
  const showOffline = offline && !noRejoin;
  const [a, b] = showOffline ? ['notice.offline', 'notice.offline.d'] : known[reason] || ['notice.left', 'notice.left.d'];
  let retry = null;
  if (code && !noRejoin) {
    if (showOffline) retry = () => showJoin(code);
    else if (reason === 'lost' || reason === 'dropped' || reason === 'timeout') retry = () => { showJoin(code); joinLobby(); };
  }
  showNotice(t(a), t(b), retry);
}

function showLobby() {
  dropTimers(); ost.setScene('intro');
  view = null;
  $('lobby-name').value = savedName();
  setScreen('lobby');
  paintLobby();
}
const lobbyPeople = l => Math.min(MAX_HUMANS, l.players.filter(p => p.connected).length);
function paintLobby() {
  if (!inRoom()) return;
  const host = session.kind === 'host', r = session.room, l = host ? r.lobby() : r.lobby;
  $('lobby-title').textContent = t(host ? 'lobby.yours' : 'lobby.theirs');
  $('lobby-code').textContent = roomCode || '\u2026';
  $('invite-copy').disabled = $('invite-share').disabled = !roomCode;
  if (!copyInvite.id) $('invite-copy').textContent = t('lobby.copy');
  $('invite-share').hidden = !canShare();
  $('lobby-start').hidden = !host; $('lobby-start').disabled = !roomCode;
  $('lobby-leave').textContent = t(host ? 'lobby.close' : 'lobby.leave');
  $('lobby-status').textContent = t(!host ? 'lobby.guest.s' : roomCode ? 'lobby.host.s' : 'lobby.opening');
  if (!l) return;
  $('lobby-players').replaceChildren(...l.players.map(p => {
    const li = make('li', p.connected ? '' : 'away'); li.append(make('span', 'pl-name', p.name));
    if (p.host) li.append(make('span', 'pl-tag host', t('lobby.tagHost')));
    if (p.you) li.append(make('span', 'pl-tag you', t('lobby.tagYou')));
    if (!p.connected) li.append(make('span', 'pl-tag off', t('lobby.tagAway')));
    return li;
  }));
  const people = lobbyPeople(l), bots = botsFor(people, l.settings.bots);
  $('lobby-count').textContent = t('lobby.count', { a: l.players.length, b: MAX_HUMANS });
  $('bots-val').textContent = t('lobby.bots', { n: bots });
  $('bots-down').disabled = !host || bots <= Math.max(0, MIN_SEATS - people);
  $('bots-up').disabled = !host || bots >= MAX_HUMANS - people || bots >= L.config.botRoster.length;
  const key = JSON.stringify([l.settings, host]);
  if ($('lobby-toggles').key !== key) {
    $('lobby-toggles').key = key;
    $('lobby-toggles').replaceChildren(...RULES.map(([k, rk]) => { const c = check('lb-check', rk, l.settings[k], on => hostSet({ [k]: on })); c.firstChild.disabled = !host; return c; }));
    paintChoices();
  }
  for (const root of document.querySelectorAll('[data-room]')) { root.classList.toggle('readonly', !host); for (const b of root.children) b.tabIndex = host ? 0 : -1; }
}
function hostSet(patch) {
  if (session.kind !== 'host') return;
  const s = cleanSettings({ ...session.room.settings, ...patch });
  store.set('lobby', s); session.room.setSettings(s);
}
function stepBots(d) {
  if (session.kind !== 'host') return;
  const l = session.room.lobby(), people = lobbyPeople(l), next = botsFor(people, l.settings.bots) + d;
  if (botsFor(people, next) !== next) return;
  audio.sfx('pick'); hostSet({ bots: next });
}
function commitName() {
  const name = cleanName($('lobby-name').value, '');
  $('lobby-name').value = name || savedName();
  if (!name || name === savedName()) return;
  store.set('name', name); session.room?.setName(name);
}
const invitation = () => t('invite', { code: roomCode });
async function copyInvite() {
  if (!roomCode) return;
  let ok = false;
  try { await navigator.clipboard.writeText(invitation()); ok = true; } catch {
    const box = document.createElement('textarea');
    box.value = invitation(); box.style.cssText = 'position:fixed;left:0;top:0;opacity:0'; document.body.append(box); box.select();
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    box.remove();
  }
  $('invite-copy').textContent = t(ok ? 'lobby.copied' : 'lobby.copyFail');
  clearTimeout(copyInvite.id); copyInvite.id = setTimeout(() => { copyInvite.id = 0; $('invite-copy').textContent = t('lobby.copy'); }, 1600);
}
// Inside the Android app the phone's share sheet; otherwise the browser's, where there is one. Copy stays either way.
const canShare = () => typeof app?.share === 'function' || typeof navigator.share === 'function';
async function shareInvite() {
  if (!roomCode) return;
  if (typeof app?.share === 'function') { app.share(invitation()); return; }
  try { await navigator.share({ title: 'Boteco Presidente', text: invitation() }); } catch { /* dismissed: Copy still works */ }
}
function showJoin(code = '') {
  $('join-input').value = code; $('join-name').value = savedName(); $('join-status').textContent = '';
  busy(false);
  $('join-input').removeAttribute('aria-invalid');
  setScreen('join');
  (code && !savedName() ? $('join-name') : $('join-input')).focus();
  if (code && savedName()) $('join-input').select(); // typing another code replaces it
}

// ---------- buttons ----------
const on = (id, fn) => $(id).addEventListener('click', e => { audio.unlock(); audio.sfx('click'); fn(e); });
on('btn-menu', openMenu); on('tm-back', () => setOverlay(null)); on('tm-how', () => setOverlay('help')); on('tm-leave', leaveTable);
on('btn-pass', doPass); on('btn-continue', () => { send({ type: 'continue' }); paintTable(); });
$('btn-play').addEventListener('click', doPlay); $('btn-advice').addEventListener('click', askAdvice);
on('intro-go', closeIntro);
on('start', startTable); on('resume', resumeTable); on('btn-lobby', createLobby); on('btn-join', () => showJoin());
on('btn-setup', () => { showSetup(); $('setup-go').focus({ preventScroll: true }); }); on('setup-go', startTable); on('setup-back', () => { setScreen('title'); focusTitle(); });
on('btn-how', () => { setScreen('howto'); $('how-back').focus({ preventScroll: true }); });
on('how-back', () => { if (overlay) setOverlay('menu'); else { setScreen('title'); focusTitle(); } });
on('btn-lang', () => {
  const next = lang === 'pt' ? 'en' : 'pt';
  store.set('lang', next);
  try { globalThis.BotecoHost?.setLang?.(next); } catch { /* bridge without setLang */ }
  location.reload();
});
on('again', () => { if (session.kind === 'host') session.room.deal(); else startTable(); });
on('res-setup', () => { showSetup(); $('setup-go').focus({ preventScroll: true }); }); on('res-title-btn', toTitle); on('res-lobby', () => { if (session.kind === 'host') session.room.toLobby(); });
$('bots-down').addEventListener('click', () => stepBots(-1)); $('bots-up').addEventListener('click', () => stepBots(1));
$('lobby-name').addEventListener('change', commitName);
on('invite-copy', copyInvite); on('invite-share', shareInvite);
on('lobby-start', () => { if (session.kind !== 'host') return; commitName(); session.room.deal(); }); on('lobby-leave', toTitle);
on('join-go', joinLobby); on('join-back', toTitle);
$('join-input').addEventListener('input', () => { $('join-input').removeAttribute('aria-invalid'); $('join-status').textContent = ''; });
on('notice-ok', toTitle); on('notice-retry', () => noticeRetry?.());
$('mute').addEventListener('click', e => { e.currentTarget.blur(); toggleMute(); });
function toggleMute() { audio.unlock(); audio.setMuted(!audio.isMuted()); ost.setMuted(audio.isMuted()); store.set('muted', audio.isMuted()); syncMute(); }
$('lobby-pair').hidden = !lobbySupported();
// Closing the page: the host tells guests the table is closed; a guest frees its seat for the house at once.
addEventListener('pagehide', () => { if (!inRoom()) return; if (session.kind === 'host') session.room.close(); else session.room.leave(); });

// ---------- keyboard ----------
addEventListener('keydown', e => {
  const k = e.key;
  if (typingField()) {
    if (k !== 'Enter') return;
    e.preventDefault();
    if (e.target.id === 'lobby-name') commitName();
    else if (e.target.id === 'join-input' && !$('join-name').value.trim()) $('join-name').focus();
    else $('join-go').click();
    return;
  }
  if (e.repeat && !/Arrow/.test(k)) return;
  if (/^m$/i.test(k)) { toggleMute(); return; }
  if (/^n$/i.test(k)) { ost.next(); return; }
  if (/^p$/i.test(k)) { ost.toggle(); return; }
  if (k === 'Escape') { if (goBack()) e.preventDefault(); return; }
  if (screen !== 'table' || !view || overlay || introOpen) return;
  if (k === 'ArrowLeft' || k === 'ArrowRight') { if (e.target instanceof HTMLInputElement) return; e.preventDefault(); hand.focusBy(k === 'ArrowLeft' ? -1 : 1); }
  else if (k === 'Enter' && sel.size && !document.activeElement?.closest('#acts')) { e.preventDefault(); doPlay(); }
  else if (k === 'Backspace') { e.preventDefault(); doPass(); }
  else if (/^a$/i.test(k)) askAdvice();
});

// ---------- loop: fixed 60 Hz step, rules at meta.tickRate (solo; rooms are paced by their clock) ----------
const STEP = 1000 / 60, LOGIC_EVERY = Math.round(60 / L.meta.tickRate);
// The backdrop's small movements need no more than about 30 frames a second; the cards move on their own.
const DRAW_MS = 1000 / 30 - 4;
// A solo table waits under the menu, the first-table card and the standings.
const tableHeld = () => session === solo && (!!overlay || introOpen || view?.phase === 'handover' || view?.phase === 'over');
let acc = 0, last = performance.now(), steps = 0, paused = false, lastDraw = -Infinity;
document.addEventListener('visibilitychange', () => {
  paused = document.hidden;
  if (paused) { if (!inRoom()) audio.sleep(); } else { audio.wake(); last = performance.now(); acc = 0; }
});
function frame(now) {
  const dt = Math.min(250, now - last); last = now;
  if (!paused) {
    acc += dt;
    while (acc >= STEP) { acc -= STEP; steps++; if (screen === 'table' && session === solo && state && steps % LOGIC_EVERY === 0 && !tableHeld()) logicTick(); }
  }
  if (redraw || now - lastDraw >= DRAW_MS) {
    redraw = false; lastDraw = now;
    g.setTransform(pxScale, 0, 0, pxScale, 0, 0);
    renderer.draw(screen === 'table' ? view : null, now, pxScale);
    if (view && screen === 'table') {
      updateClock(tableHeld() ? 0 : (steps % LOGIC_EVERY) / LOGIC_EVERY);
      if (tradeUntil && now > tradeUntil) { tradeUntil = 0; paintTrade(); }
    }
  }
  requestAnimationFrame(frame);
}

// ---------- hooks for the Android wrapper and the tests ----------
window.__omGame = {
  getState: () => ({ screen, overlay, phase: view?.phase ?? null, result: view?.result ?? null, view: view ? JSON.parse(JSON.stringify(view)) : null }),
  // Room status: no hands, no secrets.
  getRoom: () => (inRoom() ? { kind: session.kind, code: roomCode, deal: seenDeal, pending: joining, status: session.kind === 'guest' ? session.room.status : session.room.mode, lobby: session.kind === 'host' ? session.room.lobby() : session.room.lobby } : { kind: 'solo', pending: joining }),
  // The Android app's Back button: true when the page took the step itself.
  back: goBack,
  sendAction: send,
};

setScreen('title'); focusTitle();
if (roomParam !== null && lobbySupported()) {
  const code = parseRoomCode(roomParam).code || '', saved = store.get('room', null);
  showJoin(code);
  // Coming back to a table you sat at: take the seat again straight away.
  if (code && saved?.code === code && savedName()) joinLobby();
}
requestAnimationFrame(frame);
