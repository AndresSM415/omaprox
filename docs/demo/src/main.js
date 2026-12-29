// The page: a desktop with Omaprox in its bar. It shows itself around until
// someone takes over, and each section puts the panel where its words are.
import * as Desk from "./desk.js";
import * as Fake from "./cluster.js";
import * as Panel from "./panel.js";
import * as Service from "./service.js";
import { S } from "./service.js";
import * as Skyline from "./skyline.js";
import { THEMES, applyTheme } from "./themes.js";

const $ = (q) => document.querySelector(q);
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
// Too narrow for the panel beside the words. A phone on its side has the room.
const small = matchMedia("(max-width: 760px), (max-width: 1000px) and (min-height: 560px)");

// ---------------------------------------------------------------------- bar

const icon = $(".omaprox");
Service.onChange(() => {
  const bad = Service.alarms(), html = (Service.setting("showRunningCount") ? Service.running() + " " : "") + Panel.MARK + (bad ? "<i></i>" : "");
  if (icon.shown !== html) { icon.innerHTML = html; icon.shown = html; }
  icon.classList.toggle("on", S.open);
  icon.setAttribute("aria-expanded", String(S.open));
});
icon.onclick = () => { take(); Desk.closeWindow(); Panel.setOpen(!S.open); };

const clock = () => { $("time").textContent = new Date().toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }); };
clock();
setInterval(clock, 15000);

// The stars on GitHub: what the build knew, then what GitHub says now. Asked for
// once a visit, since it answers an address only so many times an hour.
function showStars(n) {
  if (!Number.isInteger(n) || n < 1) return;
  const short = n < 1000 ? String(n) : (Math.floor(n / 100) / 10) + "k";
  $(".stars").innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 .9l2.1 4.5 4.9.6-3.6 3.4.9 4.9L8 11.9l-4.3 2.4.9-4.9L1 6l4.9-.6z"/></svg>${short}`;
  $(".stars").hidden = false;
  $(".github").setAttribute("aria-label", `GitHub, ${n} ${n === 1 ? "star" : "stars"}`);
}
showStars(__STARS__);
(async () => {
  try {
    let n = Number(sessionStorage.getItem("stars"));
    if (!n) {
      const answer = await fetch("https://api.github.com/repos/AndresSM415/omaprox", { signal: AbortSignal.timeout(5000) });
      n = answer.ok ? (await answer.json()).stargazers_count : 0;
      if (Number.isInteger(n)) sessionStorage.setItem("stars", String(n));
    }
    showStars(n);
  } catch { /* the number from the build stays */ }
})();

const beats = [...document.querySelectorAll("[data-beat]")];
$(".spaces").innerHTML = beats.map((b, i) => `<a href="#${b.id || (b.id = b.dataset.beat)}" aria-label="${b.querySelector("h1, h2").innerText}">${i + 1}</a>`).join("");

const saved = (() => { try { return localStorage.getItem("theme"); } catch { return null; } })();
function theme(id, keep) {
  const now = applyTheme(id);
  if (keep) try { localStorage.setItem("theme", now.id); } catch { /* private window */ }
  document.querySelectorAll("[data-swatch]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.swatch === now.id)));
  $("meta[name=theme-color]").content = now.bg;
}
const swatches = THEMES.map((t) => `<button data-swatch="${t.id}" title="${t.name}" aria-label="${t.name}" style="--a:${t.accent};--b:${t.bg};--f:${t.fg}"></button>`).join("");
$(".themes").innerHTML = swatches;
$(".swatches").innerHTML = swatches;
theme(saved || "tokyo-night");
document.addEventListener("click", (event) => {
  const swatch = event.target.closest("[data-swatch]");
  if (swatch) theme(swatch.dataset.swatch, true);
  const menu = $(".themes"), button = $(".themes-button"), show = !!event.target.closest(".themes-button") && menu.hidden;
  if (!event.target.closest(".themes")) { menu.hidden = !show; button.setAttribute("aria-expanded", String(show)); }
  const copy = event.target.closest("[data-copy]");
  if (copy) navigator.clipboard?.writeText(copy.previousElementSibling.textContent).then(() => { copy.textContent = "Copied"; setTimeout(() => { copy.textContent = "Copy"; }, 1600); });
});

// --------------------------------------------------------------- who drives

const ghost = $(".ghost"), GONE = Symbol("someone took over");
let turn = 0, driven = false, now = "", quiet = 0;

// What the ghost is on: an element, or the guest's row it is in, and where from
// its corner. The list moves under it, when an alert comes or goes above, and
// rows are drawn anew, so it is held to the row and not to a place on the page.
let aim = null;
// Without the section's title, which goes to whichever row is first.
const body = (key) => Panel.rowElement(key)?.querySelector(".in");
function follow() {
  if (!aim) return;
  const base = aim.key ? body(aim.key) : aim.el.isConnected ? aim.el : null;
  if (base) {
    const r = base.getBoundingClientRect(), place = `translate(${Math.round(r.left + aim.x)}px, ${Math.round(r.top + aim.y)}px)`;
    if (place !== aim.place) {
      ghost.style.transform = aim.place = place;
      // Its words go to the left of it, unless that is off the page.
      ghost.classList.toggle("flip", r.left + aim.x < 190);
    }
  }
  requestAnimationFrame(follow);
}
function hold(el, x, y) {
  const idle = !aim, key = el.closest("[data-row]")?.dataset.row, r = el.getBoundingClientRect(), base = (key && body(key) || el).getBoundingClientRect();
  aim = { el, key, x: r.left - base.left + r.width * x, y: r.top - base.top + r.height * y, place: "" };
  if (idle) follow();
}
function letGo() { aim = null; ghost.classList.remove("on"); }

/** Someone reached for it: the page lets go at once. */
function take() {
  if (!driven) document.documentElement.classList.add("driven");
  driven = true;
  turn++;
  letGo();
}

/** The steps a section can take. Each gives up when it is no longer its turn. */
function hands(mine) {
  const check = () => { if (mine !== turn) throw GONE; };
  const wait = (ms) => new Promise((done, fail) => setTimeout(() => (mine === turn ? done() : fail(GONE)), still ? Math.min(ms, 60) : ms));
  const say = (text) => { ghost.querySelector("span").textContent = text || ""; };
  async function to(el, x = 0.4, y = 0.5) {
    check();
    if (!el) return;
    Panel.reveal(el);
    hold(el, x, y);
    if (!still) ghost.classList.add("on");
    await wait(720);
  }
  const press = async () => { ghost.classList.add("press"); await wait(170); ghost.classList.remove("press"); };
  const row = body;
  return {
    wait, say, to, press,
    async over(key) { say(""); await to(row(key)); Panel.point(key); await wait(260); },
    async click(el, words) { await to(el, 0.5); say(words); await press(); el?.click(); },
    // On a phone the window covers the row, and the ghost with it.
    async right(key) { await this.over(key); say(Panel.touch ? "hold" : "right click"); await wait(420); await press(); Panel.session(Service.guestBy(key)); if (small.matches) { await wait(500); letGo(); } },
    async left(key) { await this.over(key); say(Panel.touch ? "tap" : "click"); await press(); Panel.enter(key); say(""); },
    async type(text) { for (const c of text) { check(); Panel.search(S.filter + c); await wait(95); } },
    async list() { check(); Desk.closeWindow(); if (S.question) Service.answer(false); if (!S.open) Panel.setOpen(true); if (S.setup || S.selectedKey || S.filtering) { S.setup = S.filter = ""; S.filtering = false; Service.select(""); } await wait(still ? 0 : 260); },
  };
}

const ACTS = {
  async tour(h) {
    await h.wait(350);
    for (;;) {
      await h.list();
      await h.wait(650);
      await h.right("lxc/104");
      h.say("a shell in the container");
      await h.wait(3400);
      Desk.closeWindow();
      if (Service.guestBy("qemu/204")?.status === "stopped") {
        await h.over("qemu/204");
        const start = () => Panel.rowElement("qemu/204")?.querySelector('[data-act="power:start"]');
        h.say("it should be on");
        await h.wait(900);
        await h.click(start(), "start it");
        await h.wait(2600);
      }
      h.say("");
      await h.left("lxc/103");
      await h.wait(1100);
      const plot = document.querySelector(".chart svg");
      await h.to(plot, 0.3, 0.6);
      h.say("the last hour");
      await h.wait(1500);
      await h.list();
      h.say("");
      Panel.search("");
      await h.type("#home");
      await h.wait(1900);
      await h.list();
      await h.right("qemu/201");
      h.say("Windows, too");
      await h.wait(3200);
      Desk.closeWindow();
      Fake.setPower("qemu/204", false);
      await h.wait(1500);
    }
  },
  async alerts(h) {
    Fake.squeeze("lxc/105", 0.29);
    await h.list();
    Service.refresh();
    await h.wait(500);
    await h.over("alert/lxc/105");
    h.say((Service.rows().find((r) => r.key === "alert/lxc/105") || {}).detail);
    await h.wait(2600);
  },
  async session(h) {
    await h.list();
    await h.right("lxc/103");
    await h.wait(2300);
    Desk.typeText("uptime");
    await h.wait(500);
    Desk.key("Enter");
    await h.wait(1500);
  },
  async power(h) {
    await h.list();
    await h.over("lxc/106");
    await h.click(Panel.rowElement("lxc/106")?.querySelector('[data-act="power:shutdown"]'), "shut down");
    await h.wait(500);
    h.say("it asks first");
    await h.wait(2600);
  },
  async history(h) {
    await h.list();
    await h.left("lxc/103");
    await h.wait(450);
    await h.click(document.querySelector('[data-act="range:Day"]'), "the last day");
    await h.wait(400);
    // To the moment itself, whatever time it is now.
    const at = S.history.charts[0].lines[0].points, peak = at.reduce((best, v, i) => (v > at[best] ? i : best), 0), plot = document.querySelector(".chart svg");
    h.say("");
    await h.to(plot, peak / (at.length - 1), 0.5);
    const box = plot.getBoundingClientRect();
    plot.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: box.left + (peak / (at.length - 1)) * box.width, clientY: box.top + 10 }));
    h.say("there");
    await h.wait(2600);
  },
  async news(h) {
    await h.list();
    letGo();
    Fake.setPower("lxc/105", true);
    Service.refresh();
    Panel.setOpen(false);
    await h.wait(900);
    Fake.setPower("lxc/105", false);
    Service.refresh();
    await h.wait(700);
    Service.refresh();
    await h.wait(6500);
    Fake.setPower("lxc/105", true);
    await h.wait(400);
    if (!S.open) Panel.setOpen(true);
  },
  async settings(h) {
    await h.list();
    Panel.setup("settings");
    await h.wait(500);
    await h.to(document.querySelector('[data-act="flip:hideStopped"]'), 0.5);
    h.say("try it");
    await h.wait(2400);
  },
  async install(h) {
    await h.list();
    Panel.setup("connection");
    await h.wait(300);
  },
};

function act(name) {
  if (now === name) return;
  now = name;
  document.querySelectorAll(".spaces a").forEach((a, i) => a.setAttribute("aria-current", String(beats[i].dataset.beat === name)));
  document.documentElement.dataset.at = name;
  Desk.closeWindow();
  if (name !== "alerts") Fake.squeeze("lxc/105", 0);
  if (name !== "news") Fake.setPower("lxc/105", true);
  // At once, or the list would move when it next looks, under a cursor that is
  // already on its way to a row.
  Service.refresh();
  // Someone who took over keeps the panel at the top, and gets a section's
  // example when they scroll to one.
  if (name === "tour" && (driven || still)) { turn++; letGo(); if (!S.open) Panel.setOpen(true); return; }
  // Brought here by a block of the skyline: the panel has what was asked for.
  if (Date.now() < quiet) return;
  const mine = ++turn;
  ACTS[name](hands(mine)).then(letGo, (why) => { if (why !== GONE) throw why; });
}

const watch = new IntersectionObserver((seen) => { for (const s of seen) if (s.isIntersecting) act(s.target.dataset.beat); },
  // Where the words are: the middle, or below the panel on a small screen.
  { rootMargin: small.matches ? "-84% 0px -15% 0px" : "-50% 0px -49% 0px" });

// ------------------------------------------------------------------- start

const panel = $(".panel");
Panel.mount(panel, Desk.openWindow);
Desk.mount($(".windows"), $(".toasts"));
Service.onNews.fn = (message) => Desk.toast(message, () => { take(); Panel.setOpen(true); });
let wasOpen = false;
Service.onChange(() => { if (S.open && !wasOpen) Desk.clearToasts(); wasOpen = S.open; });
Service.start();
// Beside the words, and under them where there is no room beside.
if (small.matches) $(".hero").append($(".back"));
Skyline.mount($(".skyline"), (key) => {
  take();
  Panel.setOpen(true);
  Panel.enter(key);
  if (!small.matches) return;
  quiet = Date.now() + 1500;
  scrollTo({ top: $(".hero").offsetTop + $(".hero").offsetHeight - $(".bar").offsetHeight, behavior: still ? "auto" : "smooth" });
});
Panel.onCursor.fn = Skyline.mark;

for (const type of ["pointerdown", "wheel"]) panel.addEventListener(type, take, { passive: true });
// A mouse that was already there when the page opened is not a hand on it.
let from = null;
panel.addEventListener("pointermove", (event) => {
  if (!event.isTrusted || event.pointerType !== "mouse") return;
  from = from || [event.clientX, event.clientY];
  if (Math.hypot(event.clientX - from[0], event.clientY - from[1]) > 6) { if (ghost.classList.contains("on") || !driven) take(); }
});

addEventListener("keydown", (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
  const inside = panel.contains(document.activeElement) || document.activeElement === panel;
  if (!inside && /^(A|BUTTON|INPUT)$/.test(document.activeElement?.tagName || "") && /^(Enter| |Tab)$/.test(event.key)) return;
  if (Desk.key(event.key)) { take(); event.preventDefault(); return; }
  if (!S.open) return;
  // These scroll the page, unless the panel is what someone is in.
  if (!inside && !S.filtering && !panel.matches(":hover") && /^(Arrow|Enter|Tab|Page|Home|End| )/.test(event.key)) return;
  if (event.key === "Tab" && !S.setup) return;
  if (event.key === "Tab" && !inside) return;
  const mine = turn;
  if (Panel.key(event.key)) { if (mine === turn) take(); event.preventDefault(); }
});

if (still || small.matches) Panel.setOpen(true);
beats.forEach((b) => watch.observe(b));
// The panel is under the headline there, and the words' line below both.
if (small.matches) {
  const top = () => { if (scrollY < 60) act("tour"); };
  top();
  addEventListener("scroll", top, { passive: true });
}
document.documentElement.classList.add("ready");
