// The name plates round the table and the speech bubbles. Names are player-chosen text: only ever text nodes.
import { seatSpots } from './layout.js';
import { t } from './i18n.js';

export const TEMPERS = ['cautious', 'steady', 'sly', 'bold', 'reckless'];
let family = false;
export function setFamily(f) { family = !!f; }
export const titleName = k => t('title.' + k + (family && (k === 'last' || k === 'viceLast') ? '.family' : ''));
export const signed = n => (n > 0 ? '+' + n : n < 0 ? '\u2212' + -n : '0');
export function make(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
const put = (el, s) => { s = String(s); if (el.textContent !== s) el.textContent = s; };

export class SeatPlates {
  constructor(root) { this.root = root; this.els = []; this.key = ''; }
  build(view) {
    const key = JSON.stringify([view.seats.map(s => [s.id, s.name]), view.you]);
    if (key === this.key) return;
    this.key = key; this.root.textContent = '';
    const spots = seatSpots(view.seats.length, view.you);
    this.els = view.seats.map((s, i) => {
      const el = make('div', 'plate' + (spots[i].self ? ' self' : '') + (spots[i].y < 90 ? ' below' : ''));
      el.append(make('div', 'bubble'), make('div', 'nm', s.kind === 'human' && i === view.you ? (s.name === 'You' ? t('you') : s.name) : s.name), make('div', 'tp'));
      const foot = make('div', 'ft'); foot.append(make('b', 'ct'), make('span', 'pt')); el.append(foot);
      el.style.left = spots[i].x + 'px'; el.style.top = spots[i].y + 'px';
      this.root.append(el);
      return el;
    });
    this.timers = this.els.map(() => 0);
  }
  update(view) {
    this.build(view);
    view.seats.forEach((s, i) => {
      const el = this.els[i], q = c => el.querySelector(c), playing = view.phase === 'playing';
      el.classList.toggle('turn', playing && view.turn === i);
      el.classList.toggle('done', playing && s.place !== null);
      el.classList.toggle('passed', playing && s.passed && s.place === null && !view.clearing);
      el.classList.toggle('away', s.kind === 'human' && !s.connected);
      // This hand's place once out, else the title won in the last hand, else who they are.
      const n = view.seats.length, now = s.place === 1 ? 'president' : s.place === 2 && n > 3 ? 'vice' : null;
      const title = view.phase === 'playing' && s.place ? now : s.title;
      el.dataset.title = title || '';
      put(q('.tp'), s.kind === 'human' && !s.connected ? t('away') : title ? titleName(title) : s.kind === 'bot' ? t('temper.' + s.temper) : i === view.you ? t('yourSeat') : t('player'));
      put(q('.ct'), s.count); q('.ct').hidden = s.count === 0; q('.ct').classList.toggle('few', s.count <= 2);
      put(q('.pt'), signed(s.points));
    });
  }
  say(seat, text, cls = '', ms = 1500) {
    const b = this.els[seat]?.querySelector('.bubble');
    if (!b) return;
    b.className = 'bubble ' + cls; b.textContent = text; void b.offsetWidth; b.classList.add('show');
    clearTimeout(this.timers[seat]); this.timers[seat] = setTimeout(() => b.classList.remove('show'), ms);
  }
  hush() { this.els.forEach(el => el.querySelector('.bubble').classList.remove('show')); }
}
