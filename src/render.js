// The bar behind the cards, on canvas: a tiled corner boteco at night, open to the street and the hill, and its yellow
// steel table. Flat vector shapes with thick ink outlines. The still parts are drawn once into a bitmap; the lamps,
// the hill's lights and the beer's bubbles move on top. The caller has applied the stage transform.
import { STAGE, TABLE, seatSpots } from './layout.js';

const INK = '#1c1613', TAU = Math.PI * 2;
const WALL = '#1f5a4c', WALL_D = '#184a3f', TILE = '#dfe6dc', TILE_D = '#c2cfc9', AZUL = '#2b6ea6';
const YELLOW = '#e6a92c', YELLOW_HI = '#f4c04b', YELLOW_D = '#b67a1c', WOOD = '#7a4a2a', WOOD_D = '#553019';
const DOOR = { x: 292, y: 0, w: 376, h: 100 };
const BULBS = [40, 118, 196, 274, 352, 430, 508, 586, 664, 742, 820, 898];
const wire = x => 9 + Math.sin(((x % 312) / 312) * Math.PI) * 20;
const calm = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function rr(c, x, y, w, h, r) { c.beginPath(); c.roundRect(x, y, w, h, r); }
function ink(c, w = 2.5) { c.lineWidth = w; c.strokeStyle = INK; c.lineJoin = c.lineCap = 'round'; c.stroke(); }
function ell(c, x, y, a, b) { c.beginPath(); c.ellipse(x, y, a, b, 0, 0, TAU); }
// A small fixed random sequence, so the hill's windows and the scratches stay where they are.
function dice(seed) { return () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; }; }

const WINDOWS = (() => {
  const r = dice(41), out = [];
  for (let i = 0; i < 74; i++) { const u = r(), x = 300 + u * 230; const top = hillY(x); out.push([x, top + 5 + r() * (88 - top), r() < 0.5 ? 2.4 : 3.2, r()]); }
  return out.filter(w => w[1] < 90);
})();
function hillY(x) { const u = (x - 292) / 376; return 74 - 44 * Math.exp(-(((u - 0.2) / 0.17) ** 2)) - 26 * Math.exp(-(((u - 0.47) / 0.12) ** 2)); }

function drawStreet(c) {
  c.save(); c.beginPath(); c.rect(DOOR.x, DOOR.y, DOOR.w, DOOR.h); c.clip();
  const sky = c.createLinearGradient(0, 0, 0, 100);
  sky.addColorStop(0, '#13204a'); sky.addColorStop(0.7, '#3a3a78'); sky.addColorStop(1, '#8a4f7c');
  c.fillStyle = sky; c.fillRect(DOOR.x, 0, DOOR.w, 100);
  const r = dice(7); c.fillStyle = '#f7eed8';
  for (let i = 0; i < 26; i++) { c.globalAlpha = 0.3 + r() * 0.6; c.fillRect(296 + r() * 368, r() * 46, 1.6, 1.6); }
  c.globalAlpha = 1;
  // Moon, then the sugar loaf across the bay and the hill with its lights.
  c.beginPath(); c.arc(384, 22, 13, 0, TAU); c.fillStyle = '#f7e6b0'; c.fill(); c.fillStyle = '#e2cd8c'; c.beginPath(); c.arc(389, 25, 3, 0, TAU); c.arc(380, 18, 2, 0, TAU); c.fill();
  c.fillStyle = '#2a2a5c'; c.beginPath(); c.moveTo(520, 100); c.quadraticCurveTo(540, 74, 556, 72); c.bezierCurveTo(566, 30, 592, 30, 602, 78); c.quadraticCurveTo(640, 76, 668, 88); c.lineTo(668, 100); c.fill();
  c.fillStyle = '#1b1a38'; c.beginPath(); c.moveTo(292, 100); for (let x = 292; x <= 668; x += 6) c.lineTo(x, hillY(x)); c.lineTo(668, 100); c.fill();
  c.restore();
}

function drawWall(c) {
  c.fillStyle = WALL; c.fillRect(0, 0, 960, 540);
  c.fillStyle = WALL_D;
  for (let x = 0; x < 960; x += 64) c.fillRect(x, 0, 2, 180);
  // Azulejos from the dado rail down.
  c.fillStyle = TILE; c.fillRect(0, 150, 960, 390);
  const s = 44;
  for (let row = 0, y = 156; y < 540; row++, y += s) for (let col = 0, x = -6; x < 960; col++, x += s) {
    if (x > 200 && x < 720 && y > 110 && y < 330) continue; // under the table
    if ((row + col) % 2) { c.fillStyle = TILE_D; c.fillRect(x, y, s, s); }
    c.fillStyle = AZUL; c.globalAlpha = 0.8;
    const cx = x + s / 2, cy = y + s / 2;
    for (let k = 0; k < 4; k++) { c.save(); c.translate(cx, cy); c.rotate((k * TAU) / 4); c.beginPath(); c.moveTo(0, -3); c.quadraticCurveTo(7, -9, 0, -16); c.quadraticCurveTo(-7, -9, 0, -3); c.fill(); c.beginPath(); c.moveTo(s / 2, -s / 2); c.lineTo(s / 2 - 9, -s / 2); c.quadraticCurveTo(s / 2 - 8, -s / 2 + 8, s / 2, -s / 2 + 9); c.fill(); c.restore(); }
    c.globalAlpha = 1; c.strokeStyle = 'rgba(28,60,70,.28)'; c.lineWidth = 1; c.strokeRect(x + 0.5, y + 0.5, s, s);
  }
  c.fillStyle = WOOD; c.fillRect(-4, 142, 968, 12); c.strokeStyle = INK; c.lineWidth = 2.5; c.strokeRect(-4, 142, 968, 12);
  c.fillStyle = 'rgba(255,220,160,.25)'; c.fillRect(0, 144, 960, 2.5);
  // Shelves with bottles, left and right of the open shutter.
  const cols = ['#2f7d4b', '#7b3f1d', '#c9a23b', '#9fc3c9', '#a33a2c', '#3f6f9b'];
  const r = dice(23);
  for (const [x0, x1] of [[16, 262], [698, 944]]) {
    for (let x = x0 + 14; x < x1 - 10; x += 23) {
      const h = 34 + r() * 16, w = 13, col = cols[Math.floor(r() * cols.length)], y = 122;
      c.beginPath(); c.moveTo(x - w / 2, y); c.lineTo(x - w / 2, y - h * 0.62); c.quadraticCurveTo(x - 3, y - h * 0.76, x - 3, y - h); c.lineTo(x + 3, y - h); c.quadraticCurveTo(x + 3, y - h * 0.76, x + w / 2, y - h * 0.62); c.lineTo(x + w / 2, y); c.closePath();
      c.fillStyle = col; c.fill(); ink(c, 2);
      c.fillStyle = '#f4ead0'; c.fillRect(x - w / 2 + 1, y - h * 0.44, w - 2, 9); c.fillStyle = 'rgba(255,255,255,.4)'; c.fillRect(x - w / 2 + 2, y - h * 0.56, 2, h * 0.5);
    }
    c.fillStyle = WOOD; rr(c, x0, 122, x1 - x0, 8, 2); c.fill(); ink(c);
  }
}
function drawDoor(c) {
  c.fillStyle = '#5d6b70'; c.fillRect(DOOR.x - 8, 0, 8, 142); c.fillRect(DOOR.x + DOOR.w, 0, 8, 142);
  c.strokeStyle = INK; c.lineWidth = 2.5; c.strokeRect(DOOR.x - 8, -4, 8, 146); c.strokeRect(DOOR.x + DOOR.w, -4, 8, 146);
  c.fillStyle = '#4a3b57'; c.fillRect(DOOR.x, 98, DOOR.w, 46); c.strokeStyle = 'rgba(28,22,19,.4)'; c.lineWidth = 1.5;
  for (let i = 0; i < 12; i++) { c.beginPath(); c.moveTo(DOOR.x + i * 34, 98); c.lineTo(DOOR.x + i * 34 - 12, 144); c.stroke(); }
}

function drawTable(c) {
  const { x, y, w, h, r } = TABLE;
  c.fillStyle = 'rgba(12,16,14,.45)'; rr(c, x - 8, y + 20, w + 16, h + 16, r + 6); c.fill();
  c.fillStyle = YELLOW_D; rr(c, x, y + 12, w, h, r); c.fill(); ink(c, 3);
  c.fillStyle = YELLOW; rr(c, x, y, w, h, r); c.fill(); ink(c, 3);
  c.save(); rr(c, x + 2, y + 2, w - 4, h - 4, r - 2); c.clip();
  // Lamp light in the middle, worn enamel at the edges.
  const g = c.createRadialGradient(480, 210, 30, 480, 210, 340);
  g.addColorStop(0, 'rgba(255,240,180,.5)'); g.addColorStop(0.5, 'rgba(255,225,140,.1)'); g.addColorStop(1, 'rgba(110,55,10,.45)');
  c.save(); c.translate(0, 82); c.scale(1, 0.62); c.fillStyle = g; c.fillRect(x - 20, y - 160, w + 40, h + 330); c.restore();
  const d = dice(99); c.strokeStyle = 'rgba(120,70,16,.32)'; c.lineWidth = 1.3; c.lineCap = 'round';
  for (let i = 0; i < 44; i++) { const a = x + d() * w, b = y + d() * h, l = 8 + d() * 26, t = -0.5 + d(); c.beginPath(); c.moveTo(a, b); c.lineTo(a + Math.cos(t) * l, b + Math.sin(t) * l); c.stroke(); }
  // Rings left by wet glasses.
  c.strokeStyle = 'rgba(130,80,20,.3)'; c.lineWidth = 2.5; for (const [a, b, e] of [[300, 180, 15], [662, 176, 14], [560, 318, 15]]) { c.beginPath(); c.arc(a, b, e, 0.4, 5.6); c.stroke(); }
  c.restore();
  rr(c, x + 11, y + 11, w - 22, h - 22, r - 9); c.strokeStyle = YELLOW_D; c.lineWidth = 3; c.stroke();
  rr(c, x + 13, y + 14, w - 26, h - 26, r - 10); c.strokeStyle = YELLOW_HI; c.lineWidth = 2; c.stroke();
  // Chips in the enamel show the steel.
  c.fillStyle = '#7d6a4e'; for (const [a, b, e] of [[214, 93, 7], [744, 344, 8], [780, 150, 4]]) { ell(c, a, b, e, 2.4); c.fill(); }
}
const GLASS = { x: 300, y: 318 };
function glass(c, x, y, fill = 1) {
  c.fillStyle = 'rgba(60,30,5,.3)'; ell(c, x + 5, y + 4, 18, 6); c.fill();
  const p = () => { c.beginPath(); c.moveTo(x - 13, y - 40); c.lineTo(x - 9, y); c.quadraticCurveTo(x, y + 5, x + 9, y); c.lineTo(x + 13, y - 40); c.closePath(); };
  p(); c.fillStyle = 'rgba(236,246,244,.75)'; c.fill(); c.save(); p(); c.clip();
  c.fillStyle = '#eda11f'; c.fillRect(x - 14, y - 32 * fill, 28, 44); c.fillStyle = '#fff6de'; c.fillRect(x - 14, y - 32 * fill - 7, 28, 9);
  c.strokeStyle = 'rgba(255,255,255,.45)'; c.lineWidth = 1.6; for (let k = -2; k <= 2; k++) { c.beginPath(); c.moveTo(x + k * 5, y - 22); c.lineTo(x + k * 3.6, y + 4); c.stroke(); }
  c.restore(); p(); ink(c);
}
function drawProps(c) {
  glass(c, GLASS.x, GLASS.y);
  // Peanuts in a steel dish.
  c.fillStyle = 'rgba(60,30,5,.3)'; ell(c, 355, 330, 27, 9); c.fill();
  c.fillStyle = '#c9d1d0'; ell(c, 352, 324, 25, 11); c.fill(); ink(c); c.fillStyle = '#8e9a9b'; ell(c, 352, 322, 19, 7); c.fill();
  c.fillStyle = '#c98a4b'; for (const [a, b, t] of [[342, 320, 0.4], [350, 318, -0.5], [359, 320, 0.2], [347, 324, 0.1], [356, 324, -0.3]]) { c.beginPath(); c.ellipse(a, b, 5.5, 3.2, t, 0, TAU); c.fill(); c.lineWidth = 1.4; c.stroke(); }
  // The big bottle in its cooler sleeve, with a second glass.
  c.fillStyle = 'rgba(60,30,5,.3)'; ell(c, 666, 327, 24, 8); c.fill();
  c.beginPath(); c.moveTo(647, 286); c.quadraticCurveTo(655, 272, 655, 250); c.lineTo(667, 250); c.quadraticCurveTo(667, 272, 675, 286); c.closePath(); c.fillStyle = '#7b3f1d'; c.fill(); ink(c);
  c.fillStyle = '#d8a93a'; rr(c, 654, 244, 14, 8, 2); c.fill(); ink(c, 2); c.fillStyle = '#f4ead0'; c.fillRect(656, 262, 10, 7);
  rr(c, 643, 282, 36, 44, 5); c.fillStyle = '#c8392b'; c.fill(); ink(c); c.fillStyle = '#f7eed8'; c.fillRect(644.5, 296, 33, 13); c.fillStyle = 'rgba(255,255,255,.3)'; c.fillRect(647, 285, 4, 38);
  glass(c, 708, 322, 0.6);
}
function drawShade(c) {
  const v = c.createRadialGradient(480, 230, 300, 480, 240, 640);
  v.addColorStop(0, 'rgba(8,18,15,0)'); v.addColorStop(1, 'rgba(8,18,15,.82)'); c.fillStyle = v; c.fillRect(0, 0, 960, 540);
  const b = c.createLinearGradient(0, 345, 0, 540); b.addColorStop(0, 'rgba(8,18,15,0)'); b.addColorStop(0.3, 'rgba(8,18,15,.62)'); b.addColorStop(1, 'rgba(8,18,15,.86)');
  c.fillStyle = b; c.fillRect(0, 345, 960, 195);
}

function cardBack(c) {
  rr(c, -15, -21, 30, 42, 4); c.fillStyle = '#f7eed8'; c.fill(); ink(c, 2.2);
  rr(c, -11.5, -17.5, 23, 35, 2.5); c.fillStyle = AZUL; c.fill();
  c.fillStyle = '#f7eed8'; c.beginPath(); c.moveTo(0, -11); c.lineTo(7, 0); c.lineTo(0, 11); c.lineTo(-7, 0); c.fill(); c.fillStyle = '#c8392b'; c.beginPath(); c.arc(0, 0, 3, 0, TAU); c.fill();
}

export function createRenderer(g) {
  let still = null, scale = 0, back = null;
  function build(s) {
    scale = s;
    still = document.createElement('canvas'); still.width = Math.ceil(STAGE.w * s); still.height = Math.ceil(STAGE.h * s);
    const c = still.getContext('2d'); c.scale(s, s);
    drawWall(c); drawStreet(c); drawDoor(c); drawShade(c); drawTable(c); drawProps(c);
    back = document.createElement('canvas'); back.width = Math.ceil(36 * s); back.height = Math.ceil(48 * s);
    const b = back.getContext('2d'); b.scale(s, s); b.translate(18, 24); cardBack(b);
  }
  // Card counts glide to their new value, so a fan closes up instead of jumping.
  const shown = new Map();
  function fans(view, now) {
    const spots = seatSpots(view.seats.length, view.you);
    view.seats.forEach((s, i) => {
      const p = spots[i];
      if (p.self || (view.you < 0 && i === 0)) return;
      const n = s.count;
      if (!n) { shown.delete(i); return; }
      const was = shown.get(i) ?? n, cur = Math.abs(was - n) < 0.05 ? n : was + (n - was) * 0.2;
      shown.set(i, cur);
      const spread = Math.min(0.95, 0.075 * cur), R = 92, live = view.turn === i && view.phase === 'playing';
      g.save(); g.translate(p.fx, p.fy); g.rotate(p.a); g.globalAlpha = s.passed && view.phase === 'playing' ? 0.55 : 1;
      if (live) g.translate(0, -5 + (calm() ? 0 : Math.sin(now / 260) * 1.5));
      for (let k = 0; k < n; k++) {
        const t = n > 1 ? (k / (n - 1) - 0.5) * spread : 0;
        g.save(); g.translate(0, R); g.rotate(t); g.translate(0, -R); g.drawImage(back, -18, -24, 36, 48); g.restore();
      }
      g.restore();
    });
  }
  return {
    draw(view, now, px) {
      if (!still || px !== scale) build(px);
      g.drawImage(still, 0, 0, still.width / scale, still.height / scale);
      const k = calm() ? 0 : now;
      g.fillStyle = '#ffd98a';
      for (const w of WINDOWS) { g.globalAlpha = 0.55 + 0.4 * Math.sin(k / 1700 + w[3] * 40); g.fillRect(w[0], w[1], w[2], w[2]); }
      g.globalAlpha = 1;
      // The string of lamps.
      g.strokeStyle = INK; g.lineWidth = 2; g.beginPath(); for (let x = 0; x <= 960; x += 12) g.lineTo(x, wire(x) - 5); g.stroke();
      BULBS.forEach((x, i) => {
        const y = wire(x) + 5, glow = 0.8 + 0.2 * Math.sin(k / 900 + i * 1.9), col = ['255,206,92', '255,146,92', '150,220,150', '140,205,240'][i % 4];
        const h = g.createRadialGradient(x, y, 1, x, y, 26); h.addColorStop(0, `rgba(${col},${0.5 * glow})`); h.addColorStop(1, `rgba(${col},0)`);
        g.fillStyle = h; g.fillRect(x - 26, y - 26, 52, 52);
        g.fillStyle = INK; g.fillRect(x - 2.5, y - 10, 5, 5); g.beginPath(); g.ellipse(x, y, 4.6, 6, 0, 0, TAU); g.fillStyle = `rgb(${col})`; g.fill(); g.lineWidth = 1.8; g.stroke();
      });
      if (!calm()) { g.fillStyle = 'rgba(255,248,215,.75)'; for (let i = 0; i < 5; i++) { const u = (now / (1500 + i * 210) + i * 0.37) % 1; g.beginPath(); g.arc(GLASS.x - 6 + i * 3, GLASS.y - 3 - u * 26, 1.1, 0, TAU); g.fill(); } }
      if (view) fans(view, now); else shown.clear();
    },
  };
}
