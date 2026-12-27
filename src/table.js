// The cards that lie face up: your hand and the pile on the table. Both are DOM cards (src/cards.js) reconciled
// against each view; only this file animates them.
import { cardEl } from './cards.js';
import { RANKS, rankOf, suitOf } from '../logic.js';
import { HAND, PILE, handXs, seatSpots } from './layout.js';
import { t } from './i18n.js';

const EASE = 'cubic-bezier(.2,.8,.3,1)';
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
export const cardName = c => t('card', { r: RANKS[rankOf(c)], s: t('suit.' + suitOf(c)) });

export class Hand {
  constructor(root, onTap) { this.root = root; this.onTap = onTap; this.els = new Map(); this.left = new Map(); this.key = ''; }
  clear() { this.root.textContent = ''; this.els.clear(); this.left.clear(); this.key = ''; }
  // cards: sorted ids; sel: selected ids; dull: a card that cannot be played now; dealt: a new hand slides in.
  update(cards, sel, dull, { deal = false, live = false } = {}) {
    const key = JSON.stringify([cards, [...sel], cards.map(dull), live, deal]);
    if (key === this.key) return;
    this.key = key;
    if (deal) { this.root.textContent = ''; this.els.clear(); }
    this.left.clear();
    for (const [c, el] of this.els) if (!cards.includes(c)) { this.left.set(c, el.at); el.remove(); this.els.delete(c); }
    const xs = handXs(cards.length), had = this.els.size > 0;
    cards.forEach((c, i) => {
      let el = this.els.get(c);
      const isNew = !el;
      if (isNew) {
        el = cardEl(c, 'button'); el.type = 'button';
        el.addEventListener('click', () => this.onTap(c));
        this.els.set(c, el);
      }
      const on = sel.has(c), y = HAND.y - (on ? 13 : 0);
      el.at = { x: xs[i], y };
      el.style.setProperty('--at', `translate(${xs[i].toFixed(1)}px, ${y}px)`);
      el.classList.toggle('sel', on); el.classList.toggle('dull', !on && dull(c));
      el.setAttribute('aria-label', cardName(c)); el.setAttribute('aria-pressed', String(on));
      el.tabIndex = live ? 0 : -1;
      if (this.root.children[i] !== el) this.root.insertBefore(el, this.root.children[i] || null);
      if (!isNew) return;
      if (had && !deal) { el.classList.add('fresh'); setTimeout(() => el.classList.remove('fresh'), 6000); }
      if (!calm()) el.animate([{ transform: `translate(${PILE.x - 37}px, ${PILE.y - 53}px) scale(.5) rotate(-20deg)`, opacity: 0 }, { transform: `translate(${xs[i]}px, ${y}px)`, opacity: 1 }],
        { duration: 300, delay: had && !deal ? 0 : i * 32, easing: EASE, fill: 'backwards' });
    });
  }
  // A card that cannot be used shakes its head.
  refuse(c) { const el = this.els.get(c); if (!el) return; el.classList.remove('no'); void el.offsetWidth; el.classList.add('no'); setTimeout(() => el.classList.remove('no'), 320); }
  focusBy(d) {
    const list = [...this.root.children], i = list.indexOf(document.activeElement);
    list[i < 0 ? (d > 0 ? 0 : list.length - 1) : (i + d + list.length) % list.length]?.focus({ preventScroll: true });
  }
}

const SHOWN = 4; // how many plays of the current pile stay visible
export class Pile {
  constructor(root) { this.root = root; this.plays = []; }
  clear() { this.root.textContent = ''; this.plays = []; }
  update(view, handLeft, animate) {
    const keys = view.plays.map(p => p.cards.join('.'));
    if (this.plays.some((p, i) => p.key !== keys[i])) this.sweep(view, animate);
    const spots = seatSpots(view.seats.length, view.you);
    for (let i = this.plays.length; i < keys.length; i++) {
      const p = view.plays[i], n = p.cards.length, els = [], late = i === keys.length - 1;
      // Plays land a little off centre and turned, each differently, so the ones below still show.
      const a = (((i * 37) % 11) - 5) * 1.5, dx = (((i * 53) % 9) - 4) * 9, dy = (((i * 29) % 5) - 2) * 4;
      p.cards.forEach((c, k) => {
        const el = cardEl(c), x = PILE.x - 37 + dx + (k - (n - 1) / 2) * 33, y = PILE.y - 53 + dy + Math.abs(k - (n - 1) / 2) * 3;
        const to = `translate(${x}px, ${y}px) rotate(${a + (k - (n - 1) / 2) * 5}deg)`;
        el.style.transform = to;
        this.root.append(el); els.push(el);
        if (!animate || !late || calm()) return;
        const s = spots[p.seat], own = handLeft.get(c);
        const from = own ? `translate(${own.x}px, ${own.y}px)` : s.self ? `translate(${s.x}px, ${s.y - 53}px) scale(.5)` : `translate(${s.fx - 37}px, ${s.fy - 53}px) rotate(${s.a}rad) scale(.42)`;
        el.animate([{ transform: from }, { transform: to }], { duration: 280, delay: k * 35, easing: EASE, fill: 'backwards' });
      });
      this.plays.push({ key: keys[i], els });
    }
    this.plays.forEach((p, i) => { const back = this.plays.length - 1 - i; for (const el of p.els) { el.classList.toggle('old', back > 0); el.style.visibility = back >= SHOWN ? 'hidden' : ''; } });
  }
  sweep(view, animate) {
    const gone = this.plays.flatMap(p => p.els);
    this.plays = [];
    for (const el of gone) {
      if (!animate || calm() || el.style.visibility === 'hidden') { el.remove(); continue; }
      const a = el.animate([{ transform: el.style.transform, opacity: 1 }, { transform: `translate(${PILE.x - 37 + 90}px, ${PILE.y - 53 - 70}px) scale(.35) rotate(50deg)`, opacity: 0 }], { duration: 260, easing: 'ease-in', fill: 'forwards' });
      a.onfinish = () => el.remove();
    }
  }
}
