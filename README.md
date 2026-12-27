# Omaprox — Proxmox VE in the Omarchy bar

**[Live demo →](https://omaprox.andressm.com)** — every theme, no Proxmox required.

A Proxmox VE dashboard for the Omarchy 4 (Quattro) bar: every container and
VM on your cluster with a status light, per-guest stats, and one key to a
console — `pct enter` for containers, SSH for Linux VMs, `xfreerdp3` for
Windows.

![The overview and one guest](preview.png)

Omaprox is a dashboard first. With a read-only API token, which is all it
needs, nothing in it starts, stops, migrates, snapshots or reconfigures a
guest. Give the token the right to power guests and it adds start, shut
down and reboot, plus suspend and resume for VMs — see [Power
actions](#power-actions). A separate right adds reboot and shut down for the
Proxmox host itself. It never does more than the token allows, and nothing
beyond power in any case.

## Install

Omaprox needs **Omarchy 4.6 or later** (`omarchy version` tells you; `omarchy
update` gets you there). On an older one the widget does not load.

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

To update, restart the shell afterwards. Omarchy keeps running the version it
has loaded until then:

```bash
omarchy plugin update io.github.andressm415.omaprox && omarchy restart shell
```

## Connect your cluster

Click the bar icon. Until something is connected, the panel is the setup:

1. **Choose what the token may do.** *Look only* cannot change anything on your
   Proxmox. *Power buttons* adds start, shut down, reboot and suspend, and the
   host's own reboot and shut down if you switch that on.
2. **Copy the commands** (`c`) and run them on Proxmox as root: in its web page,
   click your host, then *Shell*. They are the ones explained below, one plain
   command a line.
3. **Copy everything they printed** and press `v`. Omaprox picks the address,
   the token and the certificate out of it. Press Enter to connect.

Nothing is saved until Proxmox has accepted the token, over a connection that
its certificate proves is yours. The token goes to `~/.config/omaprox/token`,
readable only by you, and the certificate next to it.

Press `e`, then Tab, to come back: to add or take away the power buttons, or to
connect to another Proxmox. The one in use stays until the new one works.

The rest of this section does the same by hand.

Commands marked **on the Proxmox host** run there as root, over SSH or in the
node's *Shell* in the Proxmox web page. The rest run on your own computer.

**1. Create a read-only API token, on the Proxmox host:**

```bash
pveum user token add root@pam omaprox --privsep 1
pveum acl modify / --tokens 'root@pam!omaprox' --roles PVEAuditor
```

The first command prints the token's value once, so copy it now. `--privsep 1`
is what keeps the token to its own rights instead of all of root's.

`PVEAuditor` is read-only and covers exactly what Omaprox needs. A token
that cannot stop a VM cannot stop a VM by accident — that is the point.
[Power actions](#power-actions) are opt-in, by granting the token more.

**2. Write it to a file, on your computer.** Put your host in the last line,
and paste the token's value when it asks:

```bash
mkdir -p ~/.config/omaprox
install -m 600 /dev/null ~/.config/omaprox/token
read -rsp 'Token value: ' v && printf 'host = pve01.lan\nroot@pam!omaprox=%s\n' "$v" > ~/.config/omaprox/token; unset v
```

Asking for the value keeps it out of your shell history, and the file is
private before anything is in it.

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
token once, on your computer:

```bash
scp root@pve01.lan:/etc/pve/pve-root-ca.pem ~/.config/omaprox/
```

It is picked up from there by itself, and it keeps working when Proxmox
renews the node's certificate. Until it is there the panel shows this command
with your host filled in, and Enter copies it. Without SSH to the node, choose
*Paste it here instead* and paste what `cat /etc/pve/pve-root-ca.pem` prints.

A node behind a certificate from a public CA (ACME, or a reverse proxy)
needs nothing: the system's trusted CAs cover it. One signed by your own CA:
point `caCert` at its PEM file.

## Use the panel

Click the bar widget to open the overview: anything needing attention first,
then nodes, then containers, then VMs. Press Enter on a row for that guest's
stats. `o` opens the Proxmox web UI at the selected guest.

| Key | Action |
|---|---|
| `j` / `k`, arrows | move the cursor; on a page, scroll it |
| `l` / Enter | open a guest's stats; on a node, the web UI |
| `h` / Escape | back out one level, then close the panel |
| `t` | console — terminal for a node or Linux guest, remote desktop for Windows |
| `o` | open this guest in a browser — its own page if it has one, else the Proxmox web UI |
| `c` | copy the address |
| `s` | start a stopped guest, or shut down a running one (asks first) — only with [power actions](#power-actions) |
| `R` | reboot (asks first) — only with power actions |
| `z` | in a VM's view: suspend (asks first) or resume — only with power actions |
| `g` | on a guest's or node's page: graphs of the last hour, day or week |
| `/` | search by name, vmid, node, OS or tag; `#web` finds only the tag |
| `F` | forget a QEMU guest's saved address and password (asks again next time) |
| `r` | refresh now |
| `e` | the settings, and a Tab further what the token may do, or another Proxmox |
| `Tab` | move to the next bar panel |

The panel keeps polling on its own schedule while it is open. Rows update in
place rather than rebuilding, so live figures never flicker or move the list —
and `r` still refreshes on demand when a poll is too far away.

Mouse: on the bar icon, left click toggles the panel, right click refreshes and
middle click opens the web UI. In the panel, a left click on a guest or a node
opens its page, and a right click is `t`: SSH, its console or its remote
desktop.

**Pin:** press `p` or the pin button at the top of the panel and it stays put —
outside clicks and a final `esc` are ignored until you unpin, close it from the
bar icon, or send the IPC `hide`.

While pinned, everything outside the card goes back to being other windows':
click one and it focuses and takes the keyboard as usual, with the dashboard
still on screen beside it. Click the card again to drive it with `j`/`k`.

**On several monitors** the pin works the same: the keyboard follows your last
click, on any of them. Opening Omaprox from another monitor's bar closes the
pinned one, so there is only ever one dashboard; opening any other panel leaves
it where it is. See `docs/PIN_FEATURE_HANDOFF.md`.

**Status lights** use form and brightness rather than colour, so they read
well in monochrome themes: filled = running, hollow ring = stopped, dimmed =
paused, red = something needs attention — a running guest over its memory
threshold, a node offline, or a stopped guest with autostart on.

## Graphs

The page of a guest or node shows how its CPU and memory went over the last
hour, day or week. Switch with the buttons or `g`, and point at a graph to read
the figures at that moment. Each graph has its own scale, written at its top
left. A gap is time nothing was recorded: the guest was off.

These are the figures Proxmox keeps anyway. They are only asked for while such a
page is open. A VM that does not report its memory (no balloon driver) has no
memory graph. The settings add the network and the disks, or turn the graphs
off.

## Notifications

While the panel is closed, Omaprox sends a desktop message when

- a guest stops,
- a node of the cluster goes offline,
- a storage goes over its warning, or
- the Proxmox host has not answered for a minute.

A click on the message opens the panel. There is none for what you turned off
from Omaprox itself, for a guest that is being backed up or moved, or for
anything that happened while the screen was locked or the computer asleep. The
last one comes only while this computer is on the host's own network, so
leaving home does not look like a host that went down. The same thing is not
told twice in ten minutes. Turn them off with the *Desktop notifications*
setting.

## Power actions

Omaprox asks Proxmox what its token may do. On guests where the token holds
`VM.PowerMgmt`, it offers power actions; everywhere else, and with a
read-only token, the panel stays exactly as described above.

- **In the list**, the guest under the cursor (or the mouse) trades its
  figures for its buttons: shut down and reboot when it is running, start
  when it is stopped. `s` and `R` do the same from the keyboard.
- **In a guest's view**, a POWER section adds suspend and resume for VMs
  (`z`). Containers have neither: Proxmox still marks them experimental.
- **Anything that can lose work asks once.** Shut down, reboot and suspend
  wait for Enter, `y` or the confirm button, and ignore an answer in the first
  0.4 seconds, so a double click cannot confirm. A second `s` confirms a shut
  down too; holding the key does not. Any other key closes the question and
  does nothing else, and so does moving to another row or closing the panel. Start and resume run at once.
- Just before anything is sent, Omaprox asks Proxmox whether the token may
  power that exact guest, and sends nothing unless the answer is yes.
- While an action runs, the guest's light turns to your theme's accent and
  its row says so. One action runs at a time; the result appears in the
  status line, with Proxmox's own message if it failed.
- A locked guest (backup, migration, snapshot) offers nothing. Power actions
  are never available over IPC.

### Set it up

Press `e`, then Tab, choose *Power buttons*, and it gives you the commands
for your token. By hand, these are three separate rights, each optional. All of these run **on the Proxmox host**.

**Guests** — start, shut down, reboot, suspend and resume:

```bash
pveum role add OmaproxPower --privs VM.PowerMgmt
pveum acl modify /vms --tokens 'root@pam!omaprox' --roles PVEAuditor,OmaproxPower
```

`/vms` is every guest, including ones you add later. For fewer, use `/vms/101`
for a single guest or `/pool/lab` for a pool, once for each.

**The host itself** — reboot and shut down:

```bash
pveum role add OmaproxHostPower --privs Sys.PowerMgmt
pveum acl modify "/nodes/$(hostname -s)" --tokens 'root@pam!omaprox' --roles PVEAuditor,OmaproxHostPower
```

**Turning the host back on** — Wake-on-LAN. First find the network card, and
check that it can: the second command should list `g` after *Supports Wake-on*.

```bash
ls -d /sys/class/net/*/device | cut -d/ -f5
ethtool nic0 | grep Wake-on
```

Then, with your card's name in the first line, switch it on, keep it on after
a reboot, and tell Proxmox its address, which is where Omaprox reads it:

```bash
card=nic0
ethtool -s "$card" wol g
sed -i.bak "/^iface $card /a\\    post-up /usr/sbin/ethtool -s $card wol g" /etc/network/interfaces
pvesh set "/nodes/$(hostname -s)/config" --wakeonlan "$(cat "/sys/class/net/$card/address")"
```

Wake-on-LAN also has to be on in the machine's BIOS, which no command here can
do for you. Try it once while you are next to the machine.

Two things worth knowing:

- **Keep `PVEAuditor` in those commands.** A grant on `/vms` or `/nodes/…`
  replaces what the token inherits from `/`, so without it the guests would
  vanish from the panel.
- **Changes show within five minutes**, or at once when you press `r`. See what
  the token holds with `pveum user token permissions root@pam omaprox`, and take
  a right back with `pveum acl delete`, followed by the same path and options.
  Proxmox checks every request either way.

### The host itself

The host's buttons are in its own view and nowhere else. The question says how
many running guests go down with it, and is answered with `y`, a second `s` for
a shut down, or the button; Enter does nothing there.

Think before granting this one. A host that is shut down has no Proxmox left to
ask, so it comes back by Wake-on-LAN, by whatever remote management it has, or
by hand. If a guest is your way in from outside (a VPN or Tailscale router), a
shutdown closes that too.

### Turning the host back on

While the host is on, Omaprox reads its Wake on LAN address, which the auditor
role already allows, and keeps it in `~/.config/omaprox/wake`. When the host
stops answering, the panel says so and offers **Turn on**, at the top of the
list and in the host's own view (`s`). Without an address, nothing is offered.

The signal only travels on the host's own network, so it works at home and
not over a VPN or Tailscale; the panel tells you when that is the reason.
Nothing answers it either: Omaprox repeats it every ten seconds until the host
is back, and gives up after five minutes.

## Consoles

Click the guest, or press `t`. Nodes open a shell on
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

The settings people change are in the panel: press `e`. A change is saved as you
make it.

They live in the widget's entry in `~/.config/omarchy/shell.json`, together with
the few that are only there. It hot-reloads on save:

```jsonc
{ "id": "io.github.andressm415.omaprox", "host": "pve01.lan", "refreshIntervalSec": 10 }
```

| Key | Default | Meaning |
|---|---|---|
| `host` | — | any node in the cluster; scheme and port are filled in |
| `credentialsPath` | `~/.config/omaprox/token` | where the token file lives |
| `refreshIntervalSec` | 10 | how often the overview refreshes; once for all monitors, and not while the screen is locked |
| `caCert` | `pve-root-ca.pem` beside the token, if present | PEM for the CA that signed the Proxmox certificate; without one, the system's CAs. The certificate is always verified |
| `nodeSshUser` | `root` | user for the container console, which lands on the node |
| `guestSshUser` | `root` | user for the Linux VM console, which lands on the guest |
| `rdpUser` | — | the Windows username to offer when none is saved yet. No password setting exists by design |
| `lxcConsoleCommand` | `ssh -t {nodeUser}@{node} pct enter {vmid}` | container console, runs in a floating terminal |
| `vmConsoleCommand` | `ssh -t {guestUser}@{address}` | Linux VM console, runs in a floating terminal |
| `rdpCommand` | `xfreerdp3 /v:{address} /dynamic-resolution +clipboard` | Windows console, run in a floating terminal. Yours may start any client; FreeRDP is only needed without one |
| `graphs` | `CPU and memory` | graphs on the page of a guest or node: `Off`, `CPU and memory`, or `All`, which adds the network and the disks |
| `graphRange` | `Hour` | how far back they go when a page opens: `Hour`, `Day` or `Week` |
| `notifications` | `On` | a desktop message when something goes down while the panel is closed (see [Notifications](#notifications)) |
| `memWarnPercent` | 90 | memory share that turns a light red |
| `storageWarnPercent` | 85 | storage fuller than this is listed under *Needs attention*; `0` turns it off |
| `smoothMeters` | `On` | glide the CPU/memory bars between values instead of snapping |
| `showRunningCount` | `On` | show the number of running guests beside the bar icon |
| `runningFirst` | `Off` | list guests that are turned off after the others, at the end of their section. Off, they are in vmid order |
| `hideStopped` | `Off` | leave guests that are off out of the list. Searching still finds them, and one set to start with its host still shows as an alert |
| `showTemplates` | `Off` | templates never run, so they would be permanently dark rows |
| `agentAddresses` | `Off` | read VM addresses from the guest agent; `PVEAuditor` is enough on Proxmox 9, Proxmox 8 also needs `VM.Monitor` |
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
- **Every row shows an error.** Check the `host` address, that the certificate
  is trusted ([step 3](#tls)), and the token's rights: on the Proxmox host,
  `pveum user token permissions root@pam omaprox` should list `VM.Audit` and
  `Sys.Audit` on `/`.
- **The guests vanished after a power grant.** The grant left out `PVEAuditor`;
  run it again with both roles ([set it up](#set-it-up)).
- **The widget does not appear in the bar.** Check that Omarchy is 4.6 or
  later, confirm it is enabled with `omarchy plugin list`, and inspect the shell
  log for QML errors.
- **The debug hatch is `omarchy-shell io.github.andressm415.omaprox diagnose`**,
  which dumps credential state, host resolution and the last error as JSON.

## Remove

```bash
omarchy plugin remove io.github.andressm415.omaprox
```

The plugin is a plain git checkout and installs nothing outside its own
directory. `~/.config/omaprox/` is left in place. To remove the token as well,
delete that folder, and on the Proxmox host:

```bash
pveum user token delete root@pam omaprox
pveum role delete OmaproxPower
pveum role delete OmaproxHostPower
```

## License

MIT. Not affiliated with or endorsed by Proxmox Server Solutions GmbH.

Development notes for contributors: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).
