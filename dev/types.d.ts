// The shapes the plugin's modules pass around. Their JSDoc names these global
// declarations directly. Nothing in this file ships or runs: it exists so
// `npm run typecheck` can hold every module to the same definitions.

/** A container or VM, as Cluster.splitResources() keeps it. */
interface Guest {
  vmid: number
  name: string
  node: string
  /** "lxc" or "qemu". */
  type: string
  status: string
  lock: string
  hastate: string
  template: boolean
  /** Fraction of maxcpu, 0..1. */
  cpu: number
  maxcpu: number
  mem: number
  maxmem: number
  disk: number
  maxdisk: number
  /** Seconds. */
  uptime: number
  netin: number
  netout: number
  /** The pool the guest belongs to, or "". */
  pool: string
  tags: string[]
}

/** A storage of one node, or a shared one, as Cluster.splitResources() keeps it. */
interface Storage {
  key: string
  name: string
  node: string
  shared: boolean
  disk: number
  maxdisk: number
}

/** What Notify.compare() remembers from one answer to the next. */
interface NotifyState {
  at: number
  /** What was up, by its uptime and one, and what was seen down once, by key. */
  up: Record<string, number>
  off: Record<string, boolean>
  /** When what was turned off from here was seen up again. */
  back: Record<string, number>
  /** Storages over their warning. */
  full: Record<string, boolean>
  /** When each was last told. */
  told: Record<string, number>
}

/** How far back graphs can go (History.RANGES). */
interface HistoryRange {
  frame: string
  seconds: number
  points: number
  freshMs: number
  from: string
}

/** One thing that can be drawn, and how to read it off a sample. */
interface ChartKind {
  id: string
  title: string
  scale: string
  /** Only with the setting on All. */
  extra: boolean
  lines: { label: string; of: (sample: any) => number | null }[]
}

/** One measure over time, ready to draw. */
interface Chart {
  id: string
  title: string
  bytes: boolean
  top: number
  peak: number
  lines: { label: string; points: (number | null)[] }[]
}

/** Something that went wrong between two answers. */
interface NewsItem {
  /** guest | node | storage | host */
  kind: string
  name: string
  detail: string
}

/** A cluster node, as Cluster.splitResources() keeps it. */
interface PveNode {
  kind: string
  name: string
  status: string
  cpu: number
  maxcpu: number
  mem: number
  maxmem: number
  disk: number
  maxdisk: number
  uptime: number
}

/** What GuestConfig.readConfig() makes of a guest's config. */
interface GuestConfig {
  ostype: string
  windows: boolean
  osLabel: string
  onboot: boolean
  cores: number
  sockets: number
  memoryMb: number
  unprivileged: boolean
  features: string
  agent: boolean
  description: string
  /** A container's static address from its own config, or "". */
  address: string
  /** Whose config it is, so a new guest under the same vmid is told apart. */
  guestName?: string
}

/** Memory shares at which a guest or node alarms, and below which it clears. */
interface Thresholds {
  memWarn: number
  memClear: number
  /** Share of a storage that is in use; 0 for no warning. */
  storageWarn?: number
}

/** The verdict Health.guestHealth() gives one guest. */
interface Health {
  state: string
  /** run | pause | stop | crit, and busy while a power action runs */
  led: string
  alarming: boolean
  reason: string
}

/** A detail fetched for whatever is selected, tagged with whose it is. */
interface Keyed {
  key: string
  data: any
}

/** Everything row shaping reads. Service.modelState() builds it. */
interface ModelState {
  guests: Guest[]
  nodes: PveNode[]
  configs: Record<string, GuestConfig>
  thresholds: Thresholds
  alarmMemo?: Record<string, boolean>
  /** The key of what is open, whether or not it still exists. */
  selectedKey?: string
  selectedGuest?: Guest | null
  selectedNode?: PveNode | null
  guestStatus?: Keyed | null
  nodeStatus?: Keyed | null
  consoleAddress?: string
  addressPinned?: boolean
  showTemplates?: boolean
  /** Turned-off guests after the others (Cluster.listOrder). */
  runningFirst?: boolean
  /** Guests that are off left out of the overview. */
  hideStopped?: boolean
  storages?: Storage[]
  /** Whether a page has graphs (history/). */
  graphs?: boolean
  filter?: string
  emptyMessage?: string
  /** Guests and nodes past the per-response caps. */
  guestsLeftOut?: number
  nodesLeftOut?: number
  /** Guest keys the token may power (Permissions.hasPrivilege). */
  powerGuests?: Record<string, boolean>
  /** The one power action in flight. */
  powerTask?: { key: string; action: string } | null
  /** Whether the token may power the open node (Sys.PowerMgmt). */
  powerNode?: boolean
  /** The host is not answering and can be woken (Wake.parseWakeStore). */
  wake?: { name: string; waking: boolean; problem: string } | null
  /** The action sent to the open node and still under way, or "". */
  nodeGoing?: string
}

/** One meter on a node row. */
interface NodeMeter {
  key: string
  label: string
  percent: number
  text: string
  level: string
}

/**
 * One line of the panel. `kind` picks the delegate that draws it (guest, node,
 * meter, kv, note, power, setup); the other fields belong to some kinds and not others.
 * flatten() adds section, sectionTitle and index.
 */
interface Row {
  kind: string
  key: string
  selectable?: boolean
  name?: string
  guest?: Guest | null
  vmid?: number
  node?: string
  vtype?: string
  glyph?: string
  led?: string
  state?: string
  alarming?: boolean
  reason?: string
  console?: string
  detail?: string
  trailing?: string
  meters?: NodeMeter[]
  title?: string
  percent?: number
  value?: string
  level?: string
  tone?: string
  link?: string
  copy?: string
  /** Guest row: what the cursor row offers in place of its figures. */
  powerActions?: string[]
  /** Power row: the guest or node it belongs to, its buttons, and what is running. */
  guestKey?: string
  actions?: { id: string; label: string }[]
  pending?: string
  section?: string
  sectionTitle?: string
  index?: number
}

/** One setting of the panel's settings page (settings/settings.mjs). */
interface Setting {
  key: string
  label: string
  help: string
  /** pick: one of options. switch: on or off. text: a name to type. */
  kind: string
  fallback: any
  options?: (string | number)[]
  /** What an option is called, when not by its value and unit. */
  names?: Record<string, string>
  unit?: string
  min?: number
  max?: number
  /** Shown for a name left empty, and whether one may hold spaces. */
  empty?: string
  spaces?: boolean
}

/** Rows under one section title, before flatten() merges the groups. */
interface RowGroup {
  title: string
  rows: Row[]
}

/** Transport.parseResponse()'s one shape for every outcome of a request. */
interface ApiResponse {
  ok: boolean
  /** The token was rejected (401) or lacks permission (403). */
  auth: boolean
  status: number
  data: any
  error: string
}
