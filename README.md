# Omaprox — Proxmox VE in the Omarchy bar

**[Live demo →](https://omaprox.andressm.com)** — every theme, no Proxmox required.

A Proxmox VE dashboard for the Omarchy 4 (Quattro) bar, read-only by default: every
container and VM on your cluster with a status light, per-guest stats, and
one key to a console — `pct enter` for containers, SSH for Linux VMs,
`xfreerdp3` for Windows.

![The overview and one guest](preview.png)

Omaprox is a dashboard first. With the read-only token the setup below
creates, nothing in it starts, stops, migrates, snapshots or reconfigures a
guest. Give the token `VM.PowerMgmt` as well and a guest's view gains start,
shut down, reboot, pause and resume ([Power actions](#power-actions)), for
exactly the guests you granted it on, and nothing else.

## Install

```bash
omarchy plugin add https://github.com/AndresSM415/omaprox.git --enable
```

The command clones the repo into `~/.config/omarchy/plugins/`, validates it,
and asks where in the bar you want it. Plugins land disabled by default so
you can read the code first — `--enable` turns it on in the same step, or do
it separately:

```bash
omarchy plugin enable io.github.andressm415.omaprox
```

Plugins run unsandboxed inside the Omarchy shell process with your
permissions, so only add repos you trust. Omaprox installs nothing outside
its own folder: no hooks, no sudo, no files elsewhere on the system.

## Connect your cluster

Three steps: create a token in Proxmox, write it to a file, and trust the
cluster's certificate. Until they are done the panel shows exactly which one
is missing.

**1. Create a read-only API token.** In the Proxmox web UI, two screens:

- *Datacenter → Permissions → API Tokens → Add* creates the token: user,
  token ID, and *Privilege Separation* ticked. There is no role picker on
  this screen — a fresh token can do nothing yet.
  ![Proxmox API token creation dialog](docs/media/add-token.png)
- *Datacenter → Permissions → Permissions → Add → API Token Permission*:
  Path `/`, the token you just created, role `PVEAuditor`, *Propagate*
  ticked.

  ![Granting the token the PVEAuditor role](docs/media/set-token-permission.png)

`PVEAuditor` is read-only and covers everything Omaprox shows. A token
that cannot stop a VM cannot stop a VM by accident — that is the point.

**2. Write it to a file:**

```bash
mkdir -p ~/.config/omaprox
printf 'host = pve01.lan\nroot@pam!omaprox=00000000-0000-0000-0000-000000000000\n' \
  > ~/.config/omaprox/token
chmod 600 ~/.config/omaprox/token
```

The first line is any node in the cluster — `pve01.lan`, `10.0.20.2` and
`https://pve01.lan:8006` all work; the scheme defaults to `https` and the
port to `8006`. `http://` is refused: the token travels with every request,
so it only ever goes over HTTPS. The second line is your token. Omaprox checks
the file every few seconds, so editing it takes effect without a restart. A
file over 4 KiB, or one that is not a regular file, is reported rather than
read.

The token lives in a file rather than in `shell.json` on purpose:
`shell.json` is a config file people paste into issues and copy between
machines, and an API token should not travel with it. `host` can still go in
`shell.json` if you prefer; the file wins when both are set.

<a name="tls"></a>
**3. Trust the cluster's certificate.** Omaprox always verifies the Proxmox
certificate: the token goes out with the first request, so an unverified
connection would hand it to whoever answers at that address. A stock Proxmox
signs its certificate with the cluster's own CA, so copy that next to the
token once:

```bash
scp root@pve01.lan:/etc/pve/pve-root-ca.pem ~/.config/omaprox/
```

It is picked up from there by itself, and it keeps working when Proxmox
renews the node's certificate. Until it is there the panel shows this command
with your host filled in, and Enter copies it. Without SSH to the node, run
`cat /etc/pve/pve-root-ca.pem` in the node's *Shell* in the web UI and save
the output to that path.

A node behind a certificate from a public CA (ACME, or a reverse proxy)
needs nothing: the system's trusted CAs cover it. One signed by your own CA:
point `caCert` at its PEM file.

## Use the panel

Click the bar widget to open the overview: anything needing attention first,
then nodes, then containers, then VMs. Press Enter on a row for that guest's
stats. `o` opens the Proxmox web UI at the selected guest.

| Key | Action |
|---|---|
| `j` / `k`, arrows | move the cursor |
| `l` / Enter | open a guest's stats; on a node, the web UI |
| `h` / Escape | back out one level, then close the panel |
| `t` | console — terminal for a node or Linux guest, remote desktop for Windows |
| `o` | open this guest in a browser — its own page if it has one, else the Proxmox web UI |
| `c` | copy the address |
| `/` | search by name, vmid, node or OS |
| `F` | forget a QEMU guest's saved address and password (asks again next time) |
| `s` | start a stopped guest, or resume a paused VM — [power actions](#power-actions) only |
| `S` / `R` / `z` | shut down / reboot / pause a VM — asks first, `y` confirms |
| `r` | refresh now |
| `Tab` | move to the next bar panel |

The panel keeps polling on its own schedule while it is open. Rows update in
place rather than rebuilding, so live figures never flicker or move the list —
and `r` still refreshes on demand when a poll is too far away.

Mouse: left click toggles the panel, right click refreshes, middle click
opens the web UI.

**Pin:** press `p` or the pin button at the top of the panel and it stays put —
outside clicks and a final `esc` are ignored until you unpin, close it from the
bar icon, or send the IPC `hide`.

While pinned, everything outside the card goes back to being other windows':
click one and it focuses and takes the keyboard as usual, with the dashboard
still on screen beside it. Click the card again to drive it with `j`/`k`.

The pin is only offered on a single-monitor session, and the button and its key
disappear when a second output is connected. The panel can hand back its own
screen but not the others: the shell's panel component covers every other
output with a full-screen surface whose only job is to catch a click and
dismiss, and a pinned panel would swallow every click there. Lifting this needs
a change in Omarchy's own `KeyboardPanel` — see `docs/PIN_FEATURE_HANDOFF.md`.

**Status lights** use form and brightness rather than colour, so they read
well in monochrome themes: filled = running, hollow ring = stopped, dimmed =
paused, red = something needs attention — a running guest over its memory
threshold, a node offline, or a stopped guest with autostart on.

## Power actions

Off unless the token may use them. Omaprox asks Proxmox what the token holds
on each guest it opens (`/access/permissions`, which any token can read for
itself), and a guest's view shows a **POWER** section only where the answer
includes `VM.PowerMgmt`. The stock `PVEAuditor` token never sees one.

To turn them on, give the token that one privilege next to its `PVEAuditor`
role. A role of its own keeps it to exactly that, where the built-in
`PVEVMUser` would add console, backup and CD-ROM rights too:

- *Datacenter → Permissions → Roles → Create*: name `OmaproxPower`,
  privilege `VM.PowerMgmt`.
- *Datacenter → Permissions → Add → API Token Permission*: the same token,
  role `OmaproxPower`, on `/vms` for every guest, or on `/vms/<vmid>` or a
  pool for some of them. A token with *Privilege Separation* needs its user
  to hold the role on that path too.

| State | Offered | Key |
|---|---|---|
| stopped | Start | `s` |
| running | Shut down, Reboot, and for a VM Pause | `S`, `R`, `z` |
| paused VM | Resume | `s` |

Starting and resuming go straight out. Shut down, reboot and pause ask first:
the row turns into the question, and only `y`, or a second click on the row,
sends it; any other key cancels. If the guest changes state in the meantime
nothing is sent. Shut down is the clean ACPI shutdown, not a hard stop, and
there is no hard stop here. Proxmox answers once the task is queued; the next
refreshes show it happen.

Power actions are only ever reached from the open panel. The IPC interface
(`refresh`, `status`, `diagnose`, …) has none, so no script or keybinding can
switch a guest through Omaprox.

## Consoles

Press `t`, or click the left edge of a row. Nodes open a shell on
themselves; containers open `pct enter` on their node; Linux VMs open SSH;
Windows VMs open a remote desktop. A stopped guest's button stays in place,
dimmed and inert.

**First time on a Linux VM or Windows VM**, if the guest agent has not
reported an address and none is set in `shell.json`, the console opens in a
terminal and asks for one — a hostname or IP, whatever actually resolves to
that guest. It is remembered in `~/.config/omaprox/addresses`, keyed by
vmid, so you are only asked once per guest. Containers never ask: `pct
enter` always targets the node they live on, not the container itself.

**First time on a Linux guest**, the SSH helper also offers to install your
public key, and every connection after that is silent. Say no and it just
asks each time. No SSH password is ever stored — an authorized key is the
better version of "remember me".

Before any of that, a machine you have never connected to gets OpenSSH's own
question about its host key, with its fingerprint, and nothing else is sent
until you answer yes. A host whose key has changed is refused, with the
`ssh-keygen -R` command that clears the old key if the change was expected.

**First time on a Windows guest**, the helper asks where to connect, for a
username, password and domain (blank for a local account), verifies them,
and saves the password to your login keyring. Later connections go straight
to the desktop. A saved password the server rejects is deleted and asked
for again.

A password is only saved once the machine has accepted it, which Omaprox
learns from Network Level Authentication (NLA): Windows checks the
credentials before the session starts. A machine without NLA never says
whether a password was right, so the session opens but nothing is saved.

Before the password goes anywhere, the first connection to an address shows
the machine's certificate fingerprint and asks you to confirm it, with the
PowerShell line that prints the same fingerprint on the Windows machine. A
yes pins it in `~/.config/omaprox/rdp-certs`, and only that certificate is
accepted there from then on. A different one later is refused before anything
is sent; the helper shows both fingerprints and asks again, defaulting to no.
A saved password is only ever used with a pinned certificate.

FreeRDP runs with a home of Omaprox's own (`~/.config/omaprox/freerdp`), so
nothing in your usual FreeRDP setup can vouch for a machine in place of its
pin. A server that hands out RDP licences gives that home a new one, once.
FreeRDP also reads a system-wide policy before any of that:
`/etc/FreeRDP/certificates.json` or `/etc/FreeRDP/settings-defaults-client.json`
can accept a certificate whatever the pin says. While either exists, Omaprox
does not open Windows consoles at all, and the helper says which file is in
the way.

Every question is prefilled with the current answer and takes Enter for
"keep it", the address included — an address the panel resolved is still a
guess, and a VM with a docker bridge routinely reports the wrong one. If
the address turns out to be unreachable you are asked again rather than
dropped, so a typo costs one line instead of a second trip through the
panel.

**Got the wrong address, or need to redo credentials?** Open the guest and
press `F`, or click **Reset** under SESSION. That drops everything the console
prompt remembered about the guest and asks again on the next console. For a VM
that is the address, the saved password, the trusted certificate and the web
page; for a container it is
the web page alone, since its console is `pct enter` on its node and it has
neither an address nor a password of its own here.

It is all or nothing on purpose: the prompt asks those questions together, so
a reset that cleared only some of them would leave you answering a form already
half filled in with the answers you just asked it to forget. To change one
without touching the rest, open a console and edit that answer at the prompt —
every question is prefilled, and `-` on the web page clears it.

Linux guests have nothing to forget this way: an installed SSH key is
authorization granted on the guest itself, not a secret held here, so it is
removed from that account's `~/.ssh/authorized_keys` on the guest, not
through Omaprox. You can also inspect or clear stored state directly:

```bash
cat ~/.config/omaprox/addresses                     # vmid = address, one per line
cat ~/.config/omaprox/webpages                      # vmid = url, one per line
cat ~/.config/omaprox/rdp-certs                     # address = trusted RDP certificate (SHA-256)
secret-tool search service omaprox                  # attributes print on stderr
secret-tool clear service omaprox host 192.168.1.50
```

## Web pages

Every guest row has a second button beside its console one, and `o` does the
same thing: it opens that guest in a browser. By default that is the guest's
page in the Proxmox web UI.

Plenty of guests are a thing you visit as much as a thing you log into — a
NAS, a router, Home Assistant — and for those the Proxmox page is one click
short of where you were going. The last question the console prompt asks is
whether this guest has a page of its own; answer it and the button goes
there instead. The row's button brightens to say so, and the guest view
names the destination under SESSION.

Every guest is asked once, at its first console, and never again — including
containers, which are the ones most likely to be running something with a web
UI. Answer `-` (or leave it blank) to say there is no page; that is remembered
too, so the question does not come back. A bare `nas.lan:5000` is fine, the
scheme is filled in.

Console dependencies: `openssh` for nodes, containers and Linux VMs,
`xfreerdp3` and `secret-tool` for Windows VMs.

## Configure

Placement:

```bash
omarchy bar move io.github.andressm415.omaprox --section right
```

Everything else lives in the widget's entry in
`~/.config/omarchy/shell.json`, which hot-reloads on save:

```jsonc
{ "id": "io.github.andressm415.omaprox", "host": "pve01.lan", "refreshIntervalSec": 10 }
```

| Key | Default | Meaning |
|---|---|---|
| `host` | — | any node in the cluster; scheme and port are filled in |
| `credentialsPath` | `~/.config/omaprox/token` | where the token file lives |
| `refreshIntervalSec` | 10 | how often the overview refreshes |
| `caCert` | `pve-root-ca.pem` beside the token, if present | PEM for the CA that signed the Proxmox certificate; without one, the system's CAs. The certificate is always verified |
| `nodeSshUser` | `root` | user for the container console, which lands on the node |
| `guestSshUser` | `root` | user for the Linux VM console, which lands on the guest |
| `rdpUser` | — | Windows username, so FreeRDP asks only for the password. No password setting exists by design |
| `lxcConsoleCommand` | `ssh -t {nodeUser}@{node} pct enter {vmid}` | container console, runs in a floating terminal |
| `vmConsoleCommand` | `ssh -t {guestUser}@{address}` | Linux VM console, runs in a floating terminal |
| `rdpCommand` | `xfreerdp3 /v:{address} /dynamic-resolution +clipboard` | Windows console, launched directly |
| `memWarnPercent` | 90 | memory share that turns a light red |
| `smoothMeters` | `On` | glide the CPU/memory bars between values instead of snapping |
| `showRunningCount` | `On` | show the number of running guests beside the bar icon |
| `showTemplates` | `Off` | templates never run, so they would be permanently dark rows |
| `agentAddresses` | `Off` | read VM addresses from the guest agent; needs `VM.Monitor` |
| `addresses` | — | per-vmid address overrides, keyed by vmid as a string — usually unnecessary, since the console prompts for and remembers an address itself the first time it needs one |

Placeholders for the three command templates: `{vmid}` `{name}` `{node}`
`{host}` `{address}` `{nodeUser}` `{guestUser}` `{rdpUser}`.

Each placeholder is filled in quoted for where it sits, so bare
(`ssh {guestUser}@{address}`), inside double quotes and inside single quotes
(`ssh root@{node} 'pct enter {vmid}'`) all work, and an empty value stays an
empty argument. The values that come from the cluster — `{vmid}`, `{name}`,
`{node}`, `{address}`, `{host}` — must be plain ids, names and addresses
(letters, digits, `.` `_` `-`, plus `:` `[` `]` in an address), or the console
is not opened. That is what keeps them inert even when a template passes one
to `ssh` as part of a remote command, which the remote shell reads again.
Values from your own settings are used as written.

The terminal is started through `uwsm-app`, which hands the command to
systemd, and systemd substitutes `${VAR}` itself before the shell sees it.
Write `$VAR` in a template rather than `${VAR}`.

**Node names that do not resolve** — common when you reach Proxmox by IP and
have no local DNS — break the default container console, because `{node}` is
a Proxmox node *name*, not necessarily a hostname. On a single node use
`{host}` instead:

```jsonc
{ "id": "io.github.andressm415.omaprox",
  "lxcConsoleCommand": "ssh -t {nodeUser}@{host} pct enter {vmid}" }
```

On a cluster, `pct enter` has to run on the node the container lives on, so
keep `{node}` and give the node names to `/etc/hosts` or your resolver.

A guest whose name will not resolve is normally handled by the console's own
first-connection prompt (see [Consoles](#consoles)), which remembers the
address you give it. Set `addresses` in `shell.json` instead only if you
want it fixed in version-controlled config rather than in
`~/.config/omaprox/addresses` — it takes precedence over both the prompt and
whatever was previously remembered:

```jsonc
{ "id": "io.github.andressm415.omaprox", "addresses": { "202": "10.0.20.42" } }
```

## Troubleshooting

- **The panel says the token is missing.** `credentialsPath` must point at a
  file with `host = …` and `user@realm!tokenid=…` lines.
- **Every row shows an error.** Check the token's role and *Propagate* on
  *Permissions → Permissions*, the `host` address, and that the certificate
  is trusted ([step 3](#tls)).
- **The widget does not appear in the bar.** Confirm it is enabled with
  `omarchy plugin list`, and inspect the shell log for QML errors.
- **The debug hatch is `omarchy-shell io.github.andressm415.omaprox diagnose`**,
  which dumps credential state, host resolution and the last error as JSON.

## Remove

```bash
omarchy plugin remove io.github.andressm415.omaprox
```

The plugin is a plain git checkout and installs nothing outside its own
directory. `~/.config/omaprox/` is left in place — delete it yourself if you
also want the token gone.

## License

MIT. Not affiliated with or endorsed by Proxmox Server Solutions GmbH.

Development notes for contributors: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).
