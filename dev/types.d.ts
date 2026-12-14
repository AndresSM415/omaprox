// The shapes the plugin's JavaScript passes around. Api.js and Model.js are
// plain scripts that QML imports as namespaces, so their JSDoc names these
// global declarations directly. Nothing in this file ships or runs: it exists
// so `npm run typecheck` can hold both files to the same definitions.

/** A container or VM, as Model.splitResources() keeps it. */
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
}

/** A cluster node, as Model.splitResources() keeps it. */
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

/** What Api.readConfig() makes of a guest's config. */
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
}

/** Memory shares at which a guest or node alarms, and below which it clears. */
interface Thresholds {
  memWarn: number
  memClear: number
}

/** The verdict Model.guestHealth() gives one guest. */
interface Health {
  state: string
  /** run | pause | stop | crit */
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
  selectedGuest?: Guest | null
  selectedNode?: PveNode | null
  guestStatus?: Keyed | null
  nodeStatus?: Keyed | null
  consoleAddress?: string
  addressPinned?: boolean
  showTemplates?: boolean
  filter?: string
  emptyMessage?: string
  /** Power actions for the open guest; absent or not allowed hides them. */
  power?: PowerState | null
  /** Guests and nodes past the per-response caps. */
  guestsLeftOut?: number
  nodesLeftOut?: number
}

/** Whether the open guest can be switched, and which action awaits its yes. */
interface PowerState {
  /** The guest key the permission was read for. */
  key: string
  allowed: boolean
  /** The action waiting for confirmation, or "". */
  pending: string
}

/** One thing Model.powerActions() offers for a guest in its current state. */
interface PowerAction {
  /** The status endpoint it posts to: start, shutdown, reboot, suspend, resume. */
  action: string
  label: string
  key: string
  /** Takes the guest down or holds it, so it asks first. */
  confirm: boolean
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
 * meter, kv, note); the other fields belong to some kinds and not others.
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
  /** A power action this row asks for, and whether it is waiting for its yes. */
  power?: string
  confirming?: boolean
  section?: string
  sectionTitle?: string
  index?: number
}

/** Rows under one section title, before flatten() merges the groups. */
interface RowGroup {
  title: string
  rows: Row[]
}

/** Api.parseResponse()'s one shape for every outcome of a request. */
interface ApiResponse {
  ok: boolean
  /** The token was rejected (401) or lacks permission (403). */
  auth: boolean
  status: number
  data: any
  error: string
}
