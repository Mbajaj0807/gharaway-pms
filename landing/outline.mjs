// Draws the top view from layout.json: node landing/outline.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const url = (name) => new URL(name, import.meta.url);
const L = JSON.parse(readFileSync(url('layout.json'), 'utf8'));
const S = 90;
const ORIGIN = [-0.6, -1.3];
const W = 14.3 * S;
const H = 12.65 * S;
const X = (x) => +((x - ORIGIN[0]) * S).toFixed(1);
const Y = (y) => +((y - ORIGIN[1]) * S).toFixed(1);
const points = (ps) => ps.map(([x, y]) => `${X(x)},${Y(y)}`).join(' ');
const line = (a, b, attrs) => `<line x1="${X(a[0])}" y1="${Y(a[1])}" x2="${X(b[0])}" y2="${Y(b[1])}" ${attrs}/>`;
const text = (x, y, s, size, attrs = '') =>
  `<text x="${X(x)}" y="${Y(y)}" font-size="${size}" text-anchor="middle" dominant-baseline="middle" ${attrs}>${s}</text>`;
const INK = '#2b2622';
const out = [];

// Each wall is a thick stroke centred on the room edge. Painting the floors on top leaves only the outer half.
for (const r of L.rooms)
  out.push(`<polygon points="${points(r.outline)}" fill="none" stroke="${INK}" stroke-width="${L.wall * 2 * S}" stroke-linejoin="miter"/>`);
for (const w of L.thickWalls) {
  const [[x0, y0], [x1, y1]] = [w.from, w.to];
  out.push(`<rect x="${X(x0)}" y="${Y(y0)}" width="${(x1 - x0 + w.depth) * S}" height="${(y1 - y0) * S}" fill="${INK}"/>`);
}
for (const r of L.rooms) out.push(`<polygon points="${points(r.outline)}" fill="#fffdf9"/>`);

// Centre of the wall that the opening a-b sits in, on the outside of its room.
function outside(a, b, room) {
  const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const vertical = a[0] === b[0];
  const d = L.wall / 2;
  const options = vertical ? [[d, 0], [-d, 0]] : [[0, d], [0, -d]];
  return options.find(([dx, dy]) => !inside([mid[0] + dx, mid[1] + dy], room.outline));
}
function inside([x, y], ps) {
  let hit = false;
  for (let i = 0, j = ps.length - 1; i < ps.length; j = i++) {
    const [xi, yi] = ps[i];
    const [xj, yj] = ps[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}
const onEdge = (p, room) =>
  room.outline.some((a, i) => {
    const b = room.outline[(i + 1) % room.outline.length];
    return a[0] === b[0]
      ? p[0] === a[0] && p[1] >= Math.min(a[1], b[1]) && p[1] <= Math.max(a[1], b[1])
      : p[1] === a[1] && p[0] >= Math.min(a[0], b[0]) && p[0] <= Math.max(a[0], b[0]);
  });
const shift = (p, [dx, dy]) => [p[0] + dx, p[1] + dy];

for (const w of L.windows) {
  const o = outside(w.from, w.to, L.rooms.find((r) => r.id === w.room));
  out.push(line(shift(w.from, o), shift(w.to, o), `stroke="#7fb4d6" stroke-width="${L.wall * S - 4}"`));
}
for (const d of L.doors) {
  const room = L.rooms.find((r) => onEdge(d.hinge, r) && onEdge(d.latch, r));
  const o = outside(d.hinge, d.latch, room);
  out.push(line(shift(d.hinge, o), shift(d.latch, o), `stroke="#fffdf9" stroke-width="${L.wall * S + 2}"`));
  if (!d.swing) {
    out.push(line(shift(d.hinge, o), shift(d.latch, o), 'stroke="#b4561f" stroke-width="5"'));
    continue;
  }
  const [h, l, s] = [d.hinge, d.latch, d.swing].map(([x, y]) => [X(x), Y(y)]);
  const r = Math.hypot(l[0] - h[0], l[1] - h[1]);
  const sweep = (l[0] - h[0]) * (s[1] - h[1]) - (l[1] - h[1]) * (s[0] - h[0]) > 0 ? 1 : 0;
  out.push(`<path d="M${l} A${r} ${r} 0 0 ${sweep} ${s} L${h}" fill="none" stroke="#b4561f" stroke-width="2.5"/>`);
}
for (const i of L.items) {
  const style = `fill="#f1e9dd" stroke="#8a7c6c" stroke-width="1.5"${i.dashed ? ' stroke-dasharray="6 5"' : ''}`;
  let c = i.at;
  let narrow = false;
  if (i.circle) {
    const [x, y, r] = i.circle;
    out.push(`<circle cx="${X(x)}" cy="${Y(y)}" r="${r * S}" ${style}/>`);
    c ??= [x, y];
  } else if (i.rect) {
    const [x, y, w, h] = i.rect;
    out.push(`<rect x="${X(x)}" y="${Y(y)}" width="${w * S}" height="${h * S}" rx="4" ${style}/>`);
    c ??= [x + w / 2, y + h / 2];
    narrow = h > w * 1.3;
  } else out.push(`<polygon points="${points(i.outline)}" ${style}/>`);
  const turn = narrow || i.name === 'L-shaped sofa' ? `transform="rotate(-90 ${X(c[0])} ${Y(c[1])})"` : '';
  if (i.name) out.push(text(c[0], c[1], i.name, 14, `fill="#5d5145" ${turn}`));
}
for (const r of L.rooms) {
  out.push(text(...r.label, r.name, 20, `font-weight="700" fill="${INK}"`));
  out.push(text(r.label[0], r.label[1] + 0.25, `about ${r.size}`, 14, 'fill="#6d6257"'));
}
out.push(text(0.82, 6.65, 'Main door', 15, 'fill="#b4561f" font-weight="600"'));

out.push(text(9.05, 0.63, 'Lounge door', 15, 'fill="#b4561f" font-weight="600"'));

writeFileSync(url('outline.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" font-family="Segoe UI, Arial, sans-serif">
<title>GharAway top view outline</title>
<rect width="${W}" height="${H}" fill="#f7f2ea"/>
${out.join('\n')}
</svg>
`);
