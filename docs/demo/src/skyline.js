// The cluster as the plugin's mark: three plates, nodes below, containers in the
// middle and VMs on top. Every block is a guest, as high as the memory it uses.
import * as Cluster from "omaprox/cluster/cluster.mjs";
import * as Service from "./service.js";
import { here } from "./panel.js";
import { S } from "./service.js";

const U = 27, GAP = 104, W = 11, D = 7.4;
const NS = "http://www.w3.org/2000/svg";
const at = (x, y, z) => [((x - y) * 0.866 * U).toFixed(1), ((x + y) * 0.5 * U - z).toFixed(1)].join(" ");
const face = (...points) => "M" + points.join("L") + "Z";

const blocks = new Map();
let tag, onPick = () => {}, marked = "";

function place(svg, key, x, y, w, d, floor) {
  const g = document.createElementNS(NS, "g");
  g.dataset.key = key;
  for (const side of ["left", "right", "roof"]) { const p = document.createElementNS(NS, "path"); p.setAttribute("class", side); g.append(p); }
  g.addEventListener("click", () => onPick(key));
  g.addEventListener("pointerenter", () => mark(key));
  g.addEventListener("pointerleave", () => mark(here()));
  svg.append(g);
  blocks.set(key, { g, x, y, w, d, floor, height: 4, target: 4 });
}

function shape(b) {
  const { x, y, w, d, floor: f } = b, h = f + b.height;
  b.g.children[0].setAttribute("d", face(at(x, y + d, f), at(x + w, y + d, f), at(x + w, y + d, h), at(x, y + d, h)));
  b.g.children[1].setAttribute("d", face(at(x + w, y, f), at(x + w, y + d, f), at(x + w, y + d, h), at(x + w, y, h)));
  b.g.children[2].setAttribute("d", face(at(x, y, h), at(x + w, y, h), at(x + w, y + d, h), at(x, y + d, h)));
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
    plate.setAttribute("d", face(at(0, 0, floor), at(W, 0, floor), at(W, D, floor), at(0, D, floor)));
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
