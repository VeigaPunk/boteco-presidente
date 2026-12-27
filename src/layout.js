// Stage geometry, in logical pixels of the fixed 960x540 stage. Read by the canvas (src/render.js) and the DOM (client.js).
export const STAGE = { w: 960, h: 540 };
export const TABLE = { x: 168, y: 88, w: 624, h: 262, r: 46 };
export const PILE = { x: 480, y: 226 };
export const HAND = { y: 424, w: 74, h: 106, left: 22, right: 938 };
export const SELF_PLATE = { x: 100, y: 388 };

// Where the others sit, by how many there are: the seat after yours is on your left, and play goes on clockwise.
// (x, y) is the centre of the name plate, (fx, fy) the fan of card backs in front of it, `a` the fan's turn.
const L = { a: Math.PI / 2 }, R = { a: -Math.PI / 2 }, T = { a: Math.PI };
const SPOTS = {
  2: [{ x: 88, y: 210, fx: 206, fy: 210, ...L }, { x: 872, y: 210, fx: 754, fy: 210, ...R }],
  3: [{ x: 88, y: 226, fx: 206, fy: 226, ...L }, { x: 480, y: 50, fx: 480, fy: 122, ...T }, { x: 872, y: 226, fx: 754, fy: 226, ...R }],
  4: [{ x: 88, y: 246, fx: 206, fy: 246, ...L }, { x: 352, y: 58, fx: 352, fy: 124, ...T }, { x: 608, y: 76, fx: 608, fy: 134, ...T }, { x: 872, y: 246, fx: 754, fy: 246, ...R }],
  5: [{ x: 88, y: 282, fx: 206, fy: 272, ...L }, { x: 88, y: 146, fx: 210, fy: 154, ...L }, { x: 480, y: 50, fx: 480, fy: 122, ...T }, { x: 872, y: 146, fx: 750, fy: 154, ...R }, { x: 872, y: 282, fx: 754, fy: 272, ...R }],
};
export function seatSpots(count, self) {
  const you = self >= 0 ? self : 0;
  return Array.from({ length: count }, (_, i) => {
    const k = (i - you + count) % count;
    return k === 0 ? { ...SELF_PLATE, fx: 480, fy: 400, a: 0, self: true } : SPOTS[count - 1][k - 1];
  });
}
// Left edges of n cards spread across the bottom.
export function handXs(n) {
  const room = HAND.right - HAND.left - HAND.w, step = n > 1 ? Math.min(HAND.w + 5, room / (n - 1)) : 0;
  const start = (960 - HAND.w - step * (n - 1)) / 2;
  return Array.from({ length: n }, (_, i) => start + i * step);
}
