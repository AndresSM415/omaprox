// What else is on the desktop: the windows a session opens, and the messages.
import { icon } from "./icons.js";

const esc = (text) => String(text).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
let windows, toasts, open = null;

export function mount(windowsEl, toastsEl) {
  windows = windowsEl;
  toasts = toastsEl;
}

export function closeWindow() {
  if (!open) return false;
  const el = open.el;
  open = null;
  el.classList.remove("in");
  setTimeout(() => el.remove(), 220);
  return true;
}

const REPLIES = {
  uptime: () => " " + new Date().toTimeString().slice(0, 8) + " up 41 days,  2:14,  1 user,  load average: 0.34, 0.28, 0.25",
  whoami: () => "root",
  ls: () => "compose.yml  data  logs",
  hostname: () => open.name,
  help: () => "This one is pretend: uptime, ls, whoami, hostname, exit.\nYours is a real shell.",
};

function line(html) {
  const at = open.el.querySelector(".typing");
  at.insertAdjacentHTML("beforebegin", `<div>${html}</div>`);
  const body = open.el.querySelector(".body");
  body.scrollTop = body.scrollHeight;
}

export function openWindow({ kind, title, name, command }) {
  closeWindow();
  const el = document.createElement("section");
  el.className = "win " + kind;
  el.setAttribute("aria-label", title);
  el.innerHTML = `<div class="head"><span>${esc(title)}</span><button aria-label="Close">${icon("\uf00d")}</button></div>`
    + (kind === "ssh" ? '<div class="body"><div class="typing"><b></b><span></span><i class="caret"></i></div></div>'
      : `<div class="screen"><div class="note"><b>${esc(name)}</b><span>Remote desktop, signed in with the password from your keyring</span></div><div class="task"><i></i><i></i><i></i><span></span></div></div>`);
  el.querySelector("button").onclick = closeWindow;
  windows.append(el);
  requestAnimationFrame(() => el.classList.add("in"));
  open = { el, kind, name, text: "", ready: false };
  if (kind === "rdp") { el.querySelector(".task span").textContent = new Date().toTimeString().slice(0, 5); return; }
  const mine = open, typing = el.querySelector(".typing span"), prompt = el.querySelector(".typing b");
  prompt.textContent = "$ ";
  let n = 0;
  const type = setInterval(() => {
    if (open !== mine) return clearInterval(type);
    typing.textContent = command.slice(0, ++n);
    if (n < command.length) return;
    clearInterval(type);
    setTimeout(() => {
      if (open !== mine) return;
      line('<b>$ </b>' + esc(command));
      typing.textContent = "";
      prompt.textContent = "root@" + name + ":~# ";
      mine.ready = true;
    }, 420);
  }, 16);
}

/** Keys while a shell is open. False when it has no use for one. */
export function key(k) {
  if (!open) return false;
  if (k === "Escape") return closeWindow();
  if (open.kind !== "ssh" || !open.ready) return false;
  if (k === "Enter") {
    const said = open.text.trim();
    line(`<b>root@${esc(open.name)}:~# </b>${esc(open.text)}`);
    if (said === "exit") return closeWindow();
    if (said) line(esc(REPLIES[said] ? REPLIES[said]() : "bash: " + said.split(" ")[0] + ": command not found. Try help").replace(/\n/g, "<br>"));
    open.text = "";
  } else if (k === "Backspace") open.text = open.text.slice(0, -1);
  else if (k.length === 1) open.text = (open.text + k).slice(0, 60);
  else return false;
  open.el.querySelector(".typing span").textContent = open.text;
  return true;
}
export const typeText = (text) => { if (open && open.ready) { open.text = text; open.el.querySelector(".typing span").textContent = text; } };

/** A message as Omarchy shows one. The words come from the plugin. */
export function toast({ headline, body }, onClick) {
  const el = document.createElement("button");
  el.className = "toast";
  el.innerHTML = `${icon("\uf233")}<span><b>${esc(headline)}</b><small>${esc(body)}</small></span>`;
  const away = () => { el.classList.remove("in"); setTimeout(() => el.remove(), 260); };
  el.onclick = () => { away(); onClick(); };
  toasts.append(el);
  requestAnimationFrame(() => el.classList.add("in"));
  setTimeout(away, 7000);
  return el;
}
export const clearToasts = () => { toasts.textContent = ""; };
