// The cluster as the plugin's mark: three plates, nodes below, containers in the
// middle and VMs on top. Every block is a guest, as high as the memory it uses.
import * as Cluster from "omaprox/cluster/cluster.mjs";
import * as Service from "./service.js";
import { here } from "./panel.js";
import { S } from "./service.js";

const U = 27, GAP = 104, W = 11, D = 7.4;
// How round the corners are, as the mark's are, in the units the blocks are laid out in.
const R = 0.42;
const NS = "http://www.w3.org/2000/svg";
const at = (x, y, z) => [((x - y) * 0.866 * U).toFixed(1), ((x + y) * 0.5 * U - z).toFixed(1)].join(" ");

// A quarter turn from a to b around the corner c, and the first or last half of
// one. Curves survive being drawn at an angle, so they are made on the floor.
const K = 0.5523, mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const turn = (a, c, b) => [mix(a, c, K), mix(b, c, K), b];
function halves(a, c, b) {
  const [p, q] = turn(a, c, b), ap = mix(a, p, 0.5), pq = mix(p, q, 0.5), qb = mix(q, b, 0.5), l = mix(ap, pq, 0.5), r = mix(pq, qb, 0.5), m = mix(l, r, 0.5);
  return { first: [ap, l, m], last: [r, qb, b], middle: m };
}
const line = (z, p) => "L" + at(p[0], p[1], z);
const curve = (z, points) => "C" + points.map((p) => at(p[0], p[1], z)).join(" ");

/** The outline of a slab seen from above, at a height. */
function outline(x, y, w, d, z, r) {
  const X = x + w, Y = y + d;
  return "M" + at(x + r, y, z) + line(z, [X - r, y]) + curve(z, turn([X - r, y], [X, y], [X, y + r])) + line(z, [X, Y - r]) + curve(z, turn([X, Y - r], [X, Y], [X - r, Y]))
    + line(z, [x + r, Y]) + curve(z, turn([x + r, Y], [x, Y], [x, Y - r])) + line(z, [x, y + r]) + curve(z, turn([x, y + r], [x, y], [x + r, y])) + "Z";
}

/** Its wall as far as it can be seen: from the left-most point of the outline round the front to the right-most. */
function wall(x, y, w, d, low, high, r) {
  const X = x + w, Y = y + d, left = halves([x, Y - r], [x, Y], [x + r, Y]), right = halves([X, y + r], [X, y], [X - r, y]);
  const there = curve(high, left.last) + line(high, [X - r, Y]) + curve(high, turn([X - r, Y], [X, Y], [X, Y - r])) + line(high, [X, y + r]) + curve(high, right.first);
  const back = halves([X - r, y], [X, y], [X, y + r]), end = halves([x + r, Y], [x, Y], [x, Y - r]);
  return "M" + at(...left.middle, high) + there + line(low, right.middle) + curve(low, back.last) + line(low, [X, Y - r]) + curve(low, turn([X, Y - r], [X, Y], [X - r, Y])) + line(low, [x + r, Y]) + curve(low, end.first) + "Z";
}

const blocks = new Map();
let tag, onPick = () => {}, marked = "";

function place(svg, key, x, y, w, d, floor) {
  const g = document.createElementNS(NS, "g");
  g.dataset.key = key;
  // The light goes round the front corner, from the one side to the other.
  const edge = (X, Y) => ((X - Y) * 0.866 * U).toFixed(1), r = Math.min(R, w / 2, d / 2), id = "light" + blocks.size;
  g.innerHTML = `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${edge(x + w - r, y + d)}" x2="${edge(x + w, y + d - r)}" y1="0" y2="0"><stop class="left"/><stop class="right" offset="1"/></linearGradient><path class="wall" fill="url(#${id})"/><path class="roof"/>`;
  g.addEventListener("click", () => onPick(key));
  g.addEventListener("pointerenter", () => mark(key));
  g.addEventListener("pointerleave", () => mark(here()));
  svg.append(g);
  blocks.set(key, { g, wall: g.children[1], roof: g.children[2], x, y, w, d, r, floor, height: 4, target: 4 });
}

function shape(b) {
  const { x, y, w, d, r, floor: f } = b, h = f + b.height;
  b.wall.setAttribute("d", wall(x, y, w, d, f, h, r));
  b.roof.setAttribute("d", outline(x, y, w, d, h, r));
}

export function mark(key) {
  blocks.get(marked)?.g.classList.remove("marked");
  marked = key;
  const b = blocks.get(key);
  tag.classList.toggle("on", !!b);
  if (!b) return;
  b.g.classList.add("marked");
  tag.querySelector("text").textContent = key.startsWith("node/") ? key.slice(5) : (Service.guestBy(key) || {}).name || "";
  tag.setAttribute("transform", "translate(" + at(b.x + b.w / 2, b.y + b.d / 2, b.floor + b.height).split(" ").map(Number).join(" ") + ")");
}

export function mount(svg, pick) {
  onPick = pick;
  const guests = S.guests.map((g) => ({ key: Cluster.guestKey(g), lxc: g.type === "lxc" }));
  const plates = [S.nodes.map((n) => "node/" + n.name), guests.filter((g) => g.lxc).map((g) => g.key), guests.filter((g) => !g.lxc).map((g) => g.key)];
  plates.forEach((keys, level) => {
    const floor = level * GAP, plate = document.createElementNS(NS, "path");
    plate.setAttribute("class", "plate");
    plate.setAttribute("d", outline(0, 0, W, D, floor, R * 1.9));
    svg.append(plate);
    const deep = keys.length > 4 ? 2 : 1, wide = Math.ceil(keys.length / deep), cw = (W - 1) / wide, cd = (D - 1) / deep;
    // From the back to the front, so that the nearer block covers the farther.
    keys.forEach((key, i) => place(svg, key, 0.75 + (i % wide) * cw, 0.8 + Math.floor(i / wide) * cd, cw - 0.55, cd - 0.65, floor));
  });
  tag = document.createElementNS(NS, "g");
  tag.setAttribute("class", "tag");
  tag.innerHTML = '<path d="M0 0V-34H10"/><text x="15" y="-30"></text>';
  svg.append(tag);

  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const update = () => {
    for (const [key, b] of blocks) {
      const node = key.startsWith("node/") ? Service.nodeBy(key.slice(5)) : null, g = node || Service.guestBy(key);
      if (!g) continue;
      const up = node || g.status === "running", busy = S.task && S.task.key === key;
      b.target = up ? 9 + (g.mem / g.maxmem) * 58 : 4;
      b.g.setAttribute("class", (busy ? "busy" : S.memo[key] || (S.configs[key]?.onboot && !up) ? "bad" : up ? "up" : "off") + (key === marked ? " marked" : ""));
      if (still) { b.height = b.target; shape(b); }
    }
  };
  Service.onChange(update);
  update();
  for (const b of blocks.values()) shape(b);
  if (still) return;
  const step = () => {
    for (const b of blocks.values()) if (Math.abs(b.target - b.height) > 0.15) { b.height += (b.target - b.height) * 0.09; shape(b); }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
