// A made-up cluster that answers the way Proxmox does. Everything the page
// shows of it goes through the plugin's own code, from this raw shape on.
const GB = 1024 ** 3;

const NODES = {
  atlas: { maxcpu: 16, maxmem: 64 * GB, disk: 38 * GB, maxdisk: 220 * GB, uptime: 41 * 86400 + 7200, cpu: 0.18, model: "AMD Ryzen 9 7940HS" },
  borealis: { maxcpu: 8, maxmem: 32 * GB, disk: 29 * GB, maxdisk: 120 * GB, uptime: 41 * 86400 + 5400, cpu: 0.11, model: "Intel(R) N305" },
};

// vmid, name, type, node, os, on, cpu, memory used, memory, disk used, disk, tags, starts by itself
const GUESTS = [
  [101, "proxy", "lxc", "atlas", "debian", 1, 0.03, 0.31, 1, 2.1, 8, "edge", 1],
  [102, "dns", "lxc", "borealis", "alpine", 1, 0.01, 0.12, 0.5, 0.6, 4, "edge", 1],
  [103, "postgres", "lxc", "atlas", "debian", 1, 0.12, 5.1, 8, 31, 64, "data", 1],
  [104, "media", "lxc", "atlas", "ubuntu", 1, 0.34, 2.9, 6, 18, 40, "home", 1],
  [105, "cameras", "lxc", "borealis", "debian", 1, 0.27, 2.6, 4, 9, 32, "home;nvr", 1],
  [106, "grafana", "lxc", "borealis", "debian", 1, 0.04, 0.7, 2, 3.4, 16, "data", 1],
  [107, "staging", "lxc", "atlas", "debian", 0, 0.05, 0.9, 2, 5.2, 16, "dev", 0],
  [201, "win11", "qemu", "atlas", "win11", 1, 0.09, 7.2, 16, 0, 128, "desk", 0],
  [202, "dev-box", "qemu", "atlas", "l26", 1, 0.21, 9.8, 16, 0, 96, "dev", 0],
  [203, "homeassistant", "qemu", "borealis", "l26", 1, 0.06, 1.9, 4, 0, 32, "home", 1],
  [204, "backups", "qemu", "borealis", "l26", 0, 0.04, 1.4, 4, 0, 32, "data", 1],
].map(([vmid, name, type, node, os, on, cpu, mem, maxmem, disk, maxdisk, tags, onboot]) => ({
  vmid, name, type, node, os, tags, onboot, on: !!on, base: cpu, cpu: on ? cpu : 0, used: mem * GB, extra: 0,
  maxmem: maxmem * GB, disk: disk * GB, maxdisk: maxdisk * GB, cores: type === "lxc" ? 2 : 4, uptime: on ? 3600 * (20 + (vmid % 7) * 31) : 0,
}));

export const guest = (key) => GUESTS.find((g) => g.type + "/" + g.vmid === key);

/** Moves the figures a little, the way they do. */
export function tick(seconds) {
  for (const g of GUESTS) {
    if (!g.on) { g.cpu = 0; continue; }
    g.uptime += seconds;
    g.cpu = Math.max(0.002, Math.min(0.97, g.cpu + (g.base - g.cpu) * 0.35 + (Math.random() - 0.5) * g.base * 0.7));
  }
}

export function setPower(key, on) {
  const g = guest(key);
  if (!g || g.on === on) return;
  g.on = on;
  g.cpu = on ? g.base * 2 : 0;
  g.uptime = on ? 4 : 0;
}

/** Memory a guest uses on top of its usual, as a share of all it has. */
export function squeeze(key, share) {
  const g = guest(key);
  if (g) g.extra = share;
}

const memOf = (g) => (g.on ? Math.min(g.maxmem * 0.985, g.used + g.extra * g.maxmem) : 0);

/** GET /cluster/resources */
export function resources() {
  const nodes = Object.entries(NODES).map(([node, n]) => {
    const own = GUESTS.filter((g) => g.node === node && g.on);
    return { type: "node", node, status: "online", maxcpu: n.maxcpu, maxmem: n.maxmem, disk: n.disk, maxdisk: n.maxdisk, uptime: n.uptime,
      cpu: n.cpu * 0.4 + own.reduce((sum, g) => sum + g.cpu * g.cores, 0) / n.maxcpu, mem: 3 * GB + own.reduce((sum, g) => sum + memOf(g), 0) };
  });
  const storages = [["fast", "atlas", 0.61, 2], ["tank", "borealis", 0.78, 8]].map(([storage, node, used, tb]) => (
    { type: "storage", storage, node, status: "available", shared: 0, disk: used * tb * 1024 * GB, maxdisk: tb * 1024 * GB }));
  return [...nodes, ...storages, ...GUESTS.map((g) => ({ type: g.type, vmid: g.vmid, name: g.name, node: g.node, status: g.on ? "running" : "stopped",
    cpu: g.cpu, maxcpu: g.cores, mem: memOf(g), maxmem: g.maxmem, disk: g.disk, maxdisk: g.maxdisk, uptime: g.uptime, tags: g.tags, netin: g.uptime * 5200, netout: g.uptime * 1900 }))];
}

/** GET /nodes/…/config */
export const config = (g) => ({ ostype: g.os, onboot: g.onboot, cores: g.cores, unprivileged: 1, agent: "1",
  ...(g.type === "lxc" ? { net0: "name=eth0,bridge=vmbr0,ip=10.0.0." + (g.vmid - 90) + "/24" } : {}) });

/** GET /nodes/…/status */
export const nodeStatus = (name) => ({ loadavg: name === "atlas" ? ["2.91", "2.40", "2.22"] : ["0.84", "0.77", "0.70"], wait: 0.004,
  cpuinfo: { model: NODES[name].model, sockets: 1 }, pveversion: "pve-manager/9.3.1/4cbab754a7da645d" });

const noise = (n) => Math.abs(Math.sin(n * 12.9898) * 43758.5453) % 1;

/** GET …/rrddata: a past that ends in the figures shown now. */
export function history(key, frame) {
  const g = guest(key), n = NODES[key.replace("node/", "")];
  const [span, step] = { hour: [3600, 60], day: [86400, 600], week: [604800, 3600] }[frame];
  const end = Math.floor(Date.now() / 1000 / step) * step, seed = g ? g.vmid : 7, out = [];
  // Something runs at three every night. In the last hour, it just did.
  const spike = (time) => {
    if (frame === "hour") return Math.exp(-(((time - end + 1500) / 150) ** 2));
    const clock = new Date(time * 1000), off = ((clock.getHours() * 60 + clock.getMinutes() - 180 + 720 + 1440) % 1440) - 720;
    return Math.exp(-((off / (frame === "day" ? 32 : 70)) ** 2));
  };
  for (let time = end - span + step; time <= end; time += step) {
    const x = (time - end + span) / span, wave = 0.5 + 0.5 * Math.sin(x * 11 + seed), night = spike(time);
    const sample = { time };
    // Off for good, or off until it was started a while ago.
    const on = !g || (g.on ? !(g.vmid === 202 && x > 0.2 && x < 0.41) && (time > end - g.uptime || g.uptime > 3600) : x < 0.7);
    if (on) {
      const cpu = (g ? g.base : n.cpu) * (0.55 + 0.8 * wave + 0.5 * noise(time + seed)) + night * (g ? 0.42 : 0.3);
      const mem = g ? g.used / g.maxmem : 0.44;
      const level = Math.min(0.96, mem * (0.86 + 0.16 * x + 0.04 * wave) + (g ? g.extra * Math.max(0, x - 0.9) * 10 : 0));
      Object.assign(sample, { cpu: Math.min(0.98, cpu), netin: 4e4 + 9e5 * wave * noise(time), netout: 2e4 + 3e5 * (1 - wave), iowait: 0.012 * noise(time) + night * 0.05,
        diskread: 2e4 * noise(time + 1) + night * 9e6, diskwrite: 9e4 + 4e5 * noise(time + 2) }, g ? { mem: level * g.maxmem, maxmem: g.maxmem } : { memused: level * n.maxmem, memtotal: n.maxmem });
    }
    out.push(sample);
  }
  return out;
}
