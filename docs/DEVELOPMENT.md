# Omaprox — development notes

## Security hardening log

The 2026-08-17 re-scan backlog is closed, and the marketplace review of 0.3.3
and 0.3.4 added the rest. What changed, so none of it gets undone by accident:

- **The API certificate is always verified** (0.3.4). No setting turns it off;
  a stock Proxmox is verified against `pve-root-ca.pem` beside the token file.
- **Only HTTPS, and no user curl config** (0.3.5). `Address.hostError` refuses an
  `http://` host or anything that is not plainly a host, `proto = "=https"`
  backs it up inside curl, and `curl -q` skips `~/.curlrc`, where a line like
  `insecure` would undo the certificate check.
- **curl config values are quoted** (0.3.4, `Transport.curlQuote`).
- **Every console address is validated** (0.3.5). `Address.validAddress` in the
  panel and `valid_address` in each helper: a hostname or IP literal with an
  optional port. The agent's interface list comes from inside the guest, and a
  line break in an address used to become an extra FreeRDP argument.
- **RDP certificates are pinned with explicit first-use confirmation** (0.3.5).
  See the `cert_args` comment in `bin/omaprox-rdp` for why `name:omaprox-pinned`
  and `/sec:rdp:off` are both required.
- **SSH host keys are confirmed explicitly** (0.3.5): no `accept-new` anywhere,
  and `--` before every ssh target.
- **Every `Text` renders plain text** (0.3.5), so a string from the cluster
  cannot carry markup or load a remote image.
- **The RDP pin is the only trust** (review of 0.3.5). Every FreeRDP the
  helper starts runs with `XDG_CONFIG_HOME` set to Omaprox's own FreeRDP home,
  whose `certs/` and `server/` are emptied before each launch, and with
  `SSL_CERT_FILE`/`SSL_CERT_DIR` pointed at nothing. Measured against the
  sample server, each of those four sources accepted a certificate the pin did
  not match: the system CA file and folder, FreeRDP's own CA folder, and its
  certificate store.
- **…and the system policy can't override it** (review of 0.3.6). FreeRDP
  reads `/etc/FreeRDP/certificates.json` before anything else: `ignore`, or a
  listed hash, accepts a certificate whatever the pin says (measured: the same
  wrong certificate, refused without the file, connected with
  `{"ignore": true}`). `settings-defaults-client.json` there can switch
  checking off too. The path is compiled in (`freerdp_GetConfigFilePath(TRUE,
  …)`) and no variable moves it, so the helper refuses to start FreeRDP, or
  read a saved password, while either file exists. The home's own copies of
  both are removed with the rest, and the cleanup is checked afterwards: a
  store that survived `rm` stops the launch.
- **A login counts only when NLA accepted it** (review of 0.3.6). With
  `WLOG_FILTER=com.freerdp.core.rdp:DEBUG` FreeRDP logs its connection states
  (no credentials in them). `CONNECTION_STATE_NLA --> …MCS_CREATE_REQUEST` is
  the machine accepting the password; `…NEGO --> …MCS_CREATE_REQUEST` is a
  machine without NLA, where nothing checked it. Only the first saves a
  password. Measured against `freerdp-shadow-cli3` with a SAM file: right
  password reached `ACTIVE`, wrong password stopped in `NLA` with
  `ERRCONNECT_LOGON_FAILURE`.
- **FreeRDP's log is capped** (review of 0.3.6). Output goes through `dd bs=1
  count=65536` and then `cat >/dev/null`, so the file stops at 64 KiB while
  the session keeps writing. Not `head -c`: GNU head holds what it read until
  a block fills, so a verdict line sat unseen while FreeRDP was quiet. Not
  `dd bs=4096 iflag=count_bytes`: it counts every short read as a block, and
  FreeRDP writes line by line, so the count ran out after sixteen lines.
- **Local files are polled and read capped** (review of 0.3.6). One `stat`
  every three seconds covers the token, the CA and the two stores; a changed
  file is read with `timeout 2 head -c N+1` (4 KiB for the token, 64 KiB for a
  store), and the CA is never read, only checked to be a non-empty file.
- **Console values never become shell code** (review of 0.3.5). Defaults run
  as argv through `"$@"`. Templates quote each value for where it sits —
  bare, in double quotes, in single quotes (`Console.renderCommand`) — so every
  template that worked before still does; 0.3.5 quoted bare-style everywhere,
  which broke inside the template's own quotes. The cluster's values must be
  plain ids, names and addresses first (`Console.consoleValueError`), for every
  launch, which also covers an ssh remote command re-read by the remote shell.
- **`uwsm-app` is not argv-transparent** (measured): it starts the terminal
  through systemd, which substitutes `${VAR}` anywhere in an argument, turns
  `$$` into `$`, and drops an argument that starts with `$(`. Plain names
  carry none of these; Omaprox's own constant scripts use only `$?`, `$__rc`
  and `"$@"`, which pass through.
- **Cluster strings lose control characters where they enter**
  (`Format.cleanText`), and the helpers strip them again before printing a
  name: a terminal acts on them, and Ghostty's default `clipboard-write =
  allow` lets OSC 52 replace the clipboard. Bidi controls go too.
- **One response lists at most 2000 guests and 200 nodes** (`Cluster.MAX_GUESTS`,
  `MAX_NODES`); the overview says how many were left out. The caps apply while
  the response is read (`Cluster.lowest`): no more than twice the cap is ever
  held, and a record that cannot make the cut is never built. Building and
  sorting everything first, then cutting, is the finding the marketplace gave
  another Proxmox plugin.
- **The filter is not a text field.** On Qt 6.12 under Wayland, a writable
  `TextInput` reads another program's clipboard offer on every clipboard
  change, with no limit on size or time. Keys are typed into a plain line
  (`Panel.filterKey`, using Omarchy's `Util.editsFilter`), and Ctrl+V or
  Shift+Insert pastes at most 256 bytes, giving up after two seconds
  (`filterPaste`). Don't put a `TextField` back.
- **Power actions are the only writes, and stay narrow** (1.0.0). They are
  offered only where `GET /access/permissions` shows `VM.PowerMgmt`
  (`Permissions.hasPrivilege`), POSTed only to the five endpoints in
  `Power.POWER_ENDPOINTS`, confirmed where they can lose work, one at a time,
  and never reachable over IPC. Proxmox enforces the permission on every
  request regardless.
- **The exact guest is asked about before anything is sent** (1.0.0, from #11).
  The full permission list leaves out paths where the token has nothing, so a
  guest closed off with NoAccess under a grant on `/vms` looks like one that
  inherits it. `?path=/vms/<vmid>` has Proxmox work it out
  (`Permissions.holdsAt`). The list decides which rows show buttons; only the
  exact answer lets an action go.
- **A node's power is kept apart from the guests'** (1.0.0). It takes
  `Sys.PowerMgmt`, is offered only in the node's own view and only on
  Proxmox's exact answer, and `POST /nodes/<node>/status` gets one of two fixed
  bodies (`Power.NODE_COMMANDS`). Proxmox answers with nothing to follow and
  acts two seconds later, so `Power.nodeGoing` goes by the uptime.
- **Waking a host is the one thing sent anywhere but to Proxmox** (1.0.0).
  `bin/omaprox-wake` broadcasts on the interface that reaches the host
  directly, and refuses when a router, VPN or Tailscale is in between. The MAC
  comes from the node's own field and is checked by `Wake.wakeAddress` and again
  by the helper; the field's broadcast address is ignored, so the server never
  picks where this computer sends.
- **Omarchy 4.6 is the oldest supported** (1.0.0). A manifest has no field for
  that and nothing checks it at install, so an older shell only logs a QML
  error and shows no widget. The README and the release notes have to say it.
- **One service for every monitor** (1.0.0). Omarchy builds a bar for each
  monitor, and a panel with it. `Service.qml` is a QML singleton that `qmldir`
  names `Pve`, so there is one poll, one set of answers and one power action at
  a time however many monitors there are. Consequences:
  - it stops when no panel is left (`users`) and while the screen is locked
    (`locked`), and polls at once on unlock;
  - the selection and a pending question are shared, and only the open panel
    may change them. A closed one must not touch `Pve` from its row or cursor
    handlers;
  - it is as long-lived as the shell. Reloading the plugin keeps the old one,
    so run `omarchy restart shell` after changing `Service.qml`;
  - a member that does not exist reads as undefined, so `dev/check-qml.mjs`
    checks every `Pve.x`.
- **A closed panel holds no rows and no content** (1.0.0). The `Loader` in
  `Panel.qml` builds them on opening and drops them after the closing fade
  (`showing`), so nothing outside it may name an item inside it.
- **The cursor is on a guest, not on a line** (1.0.0). A poll that puts a row
  in, such as a new alert, moves every guest below it. The cursor kept its line
  number, and `s` started a guest nobody had chosen. `Panel.followCursor` puts
  it back on its row by key, or takes it off the list when the row is gone.
- **A key acts on what is highlighted, or on nothing** (1.0.0). With no cursor
  showing, `currentRow` still named a row, so `s` right after opening started
  the first guest and `F` reset it. Everything that acts goes through
  `Panel.cursorRow` and `actionGuest`; `currentRow` is only a place in the list.
- **A click acts on the guest that was highlighted when it came** (1.0.0). An
  alert, or a one-line message above the list, slides another guest under a
  resting mouse. Whatever moves the list calls `Panel.rowsMoved()`, and a click
  that opens a session or powers a guest asks `Panel.aimed()` first. Anything
  else only highlights the row. It says nothing, because a message is a line
  above the list and moves it again.
- **A connection is tried before it is kept** (1.0.0). `bin/omaprox-setup` gets
  the token on stdin, sends it only to a server whose certificate checks out
  (the CA just pasted, the saved one, or the system's), and writes nothing
  until Proxmox has accepted it, so a bad paste cannot lose a setup that
  worked. What was pasted is untrusted text: `setup.mjs` picks an address, a
  token and a certificate out of it, each by its own grammar, and the helper
  checks them again. The paste is capped at 16 KB and two seconds.
  The token and the certificate change together: both are written out beside
  the old ones first, and if the token cannot take its place the certificate
  goes back, since one without the other is no connection at all.
- **Leaving the form takes a Connect back** (1.0.0). Esc used to close the page
  only, and a slow server became the connection seconds later. Everything that
  leaves or changes the form goes through `Setup.stop()`. The helper runs under
  `timeout -k 2 30`, which hands the signal to curl as well; from the moment it
  starts saving it ignores signals and finishes.
- **What fails is not asked for again at once** (1.0.0). A page's history that was
  refused went out again with every poll, half a megabyte or more each time.
  `History.failed` holds it back for a minute.
- **A message has to be worth the interruption** (1.0.0). `Notify.compare` only
  compares answers that follow each other, wants two in a row to say a guest is
  down, and knows what was turned off from here. That explains a stop only
  until the guest has been seen up again, or one started from here that crashes
  would go unsaid. A host that is silent is only
  told on its own network (`omaprox-wake --near`), or every laptop that leaves
  home would report one. Names go to `omarchy-notification-send` as arguments,
  behind a word of ours, since its first argument may be an option, and without
  what markup and links are made of, since Omarchy draws the body as rich text.
- **Search patterns for pasted text have lengths** (1.0.0). An unbounded
  `[^...]+@` is tried again from every letter of a long word: 16 KB without a
  space held the shell for a third of a second. Time new ones in `qml6`; Node
  is several times faster.
- **Commands for a root shell are plain** (1.0.0). One `pveum` a line, no
  script, so whoever pastes them can read them all. The token's name goes into
  them only if it cannot end its quotes (`TOKEN_ID`), and no command removes or
  replaces a token, which another computer may be using.
- **A change handler does not read a binding on the same change** (1.0.0).
  `onCursorIndexChanged` ran before `actionGuest` had moved on, so the check
  that drops a question about another guest compared it with the old one and
  kept it. The question was off the screen, and Enter on the next guest answered
  it. Handlers call `rowAtCursor()` and `guestChosen()`, and a key looks again
  (`dropStalePowerQuestion`) before it answers anything. Found by pressing keys
  at random while the cluster changed; four readings of the code had missed it.
- **Only an answer answers** (1.0.0). With the mouse on a guest, typing "same
  day" shut it down: `s` asked and `y` said yes. A key that is no answer closes
  the question and is used up by that.
- **A page ignores clicks on its power buttons for 0.4 s** (1.0.0). The second
  half of a double click on a row used to land on Start.
- **Ranges in a shell script follow the language** (1.0.0). `[A-Za-z0-9]` in
  `[[ =~ ]]` matches `é` and `²` under en_US, so the address rule there was not
  the panel's. The rule runs under `LC_ALL=C`.
- **A guest is its type and vmid, not where it is** (1.0.0). The key used to
  carry the node, so a guest that migrated while its page was open turned the
  page into the overview, and `s` acted on the first guest there. A page whose
  guest is gone says so (`Views.buildRows`), and what was kept about a guest
  goes with it (`Cluster.forgetGone`).
- **An answer is for one guest of one server** (1.0.0). Addresses and web pages
  typed at the console prompt were filed by vmid alone, so after connecting
  another Proxmox the console opened the old one's guest of that number. The key
  is `server/vmid/name` (`Console.storeKey`, `guest_key` in the helpers). An
  answer under an older key is offered at the prompt and never used by itself.
- **No clock in a binding** (1.0.0). `Date.now()` is read when something else
  changes, and nothing changes while a host is down: Turn on, meant to be
  offered ten minutes after a failed reboot, never was. A timer clears
  `nodeSent` instead.
- **Ctrl-C while connecting means do not connect** (1.0.0). FreeRDP runs in a
  session of its own, so `bin/omaprox-rdp` ends that whole group itself.
- **Every field of an answer is read as what it should be** (1.0.0).
  `Format.textOf` and `numberOf`, never `String()` or `Number()`: those throw on
  `{"toString": null}`, and one such field lost the whole answer. Text is cut
  at 256 characters where it enters (`cleanText`), because the 8 MB cap there
  was on a response let one 5 MB name hold the shell for two seconds per layout.
- **An answer is as large as its kind may be** (1.0.0). JSON is parsed on the
  shell's one thread, and a 6 MB answer about one guest held it for a second.
  The two lists that grow with the cluster may be 2 MB, everything else 256 KB
  (`Request.maxBytes`).
- **Another host is another cluster** (1.0.0). `onHostChanged` drops everything
  the last one said, and every answer is checked against the session it was
  asked in (`Service.current`).
- **A refused account is not a refused password** (1.0.0). Locked, disabled or
  expired is verdict 9 in `bin/omaprox-rdp` and keeps what is saved; only a
  refused login forgets it.
- **A question goes when its view does** (1.0.0). One asked in a guest's view
  used to survive opening a search, where Enter on a result would have
  confirmed it unseen (`Panel.dropStalePowerQuestion`).
- **Power answers belong to the host and token that sent them** (1.0.0). A
  new host or token, or a rejected one, moves `powerSession` on; the action,
  its task polling and the permissions fetch each drop an answer from an older
  session, and a running action stops being watched (measured in a VM: no
  task request went out under either token once the change was noticed). The
  task id must be a UPID for the node the action went to (`Power.validUpid`),
  and a power URL's node must be a plain name (`Address.PLAIN_NAME`).
- **The token file's mode is checked** (0.3.5) and a group/other-readable file
  gets a warning with the `chmod 600` command.

Things that cost time here, recorded so they do not cost it twice:

- **Nothing hot-reloads reliably.** Saving under `~/.config/omarchy/plugins/`
  logs `Local plugin changed`, but the shell goes on running what it loaded
  first. Run `omarchy restart shell` after every change.
- **QML load failures are silent on screen.** The widget just does not appear.
  `quickshell list --all`, then `quickshell log -i <instance> -t 100`.
- **The debug hatch is `omarchy-shell io.github.andressm415.omaprox diagnose`**,
  which dumps credential state, host resolution, per-type counts, the cursor
  position and the last error as JSON. It is how most of the bugs below were
  found.
- **curl config booleans are bare words.** `insecure = true` is rejected as
  "unsupported trailing garbage" and kills the whole request.
- **Proxmox answers 401 with a body that looks like a successful empty one**, so
  the HTTP status has to be captured separately — `write-out = "\n%{http_code}"`
  — or a rejected token is indistinguishable from an empty cluster.
- **`hostLabel` must not shorten an address.** Trimming at the first dot turns a
  perfectly good title into `10`, and the panel spent a while calling itself
  `127`.
- **Check Nerd Font codepoints before using them.** Read the installed font's
  charset rather than trusting a chart; a missing glyph renders as tofu or, worse,
  as an unrelated character that looks deliberate.
- **`secret-tool search` splits its output across both streams.** The label and
  the secret go to stdout; the *attributes* go to stderr. `2>/dev/null` throws
  away the very fields you were searching for, silently. Read attributes with
  `2>&1 >/dev/null`, which also keeps the secret out of the pipe.
- **A detached GUI client cannot ask for a password.** FreeRDP prompts on its
  controlling terminal, so `execDetached` turned every Windows console into a
  button that did nothing at all, with no error anywhere. The fix is not "always
  wrap it in a terminal" but "give it a terminal only when it has something to
  ask" — the helper decides by testing whether stdin is a tty.
- **Store a credential when it is verified, not when the session ends.** The
  first version saved only after `xfreerdp` exited 0, which never happens when
  you close the window normally, so nothing was ever remembered. `+auth-only`
  checks a password in about a second without opening anything.
- **FreeRDP's exit status does not tell you why it failed.** Wrong password
  gives 134 and an unreachable host gives 141 — both signal codes from an
  abort, not answers. The `ERRCONNECT_*` token in the output is the real signal.
- **Read `+auth-only` carefully.** It reports a *cancelled connection* when it
  tears the link down after a login that worked, which pattern-matches as a
  failure and made correct passwords look like an unreachable host. Check the
  port yourself with a TCP connect. For a real session, read the connection
  states instead (see "A login counts only when NLA accepted it").
- **Do not verify with `+auth-only` and then connect for real.** Authenticating,
  dropping the connection and immediately reconnecting makes Windows take a
  minute or more to admit the second one — the desktop opens as a black window
  and hangs there, where a single connection is instant. Connect once and read
  the outcome from that connection's own states as it happens. A connection
  that is merely still running is not proof of a login.
- **FreeRDP 3.33 ends itself with SIGTERM after refusing a certificate**
  (exit 143), straight after printing the refusal, so the helper waits for the
  log writer briefly and checks every verdict once more when FreeRDP is gone.
- **`FileView` cannot watch a file in a directory that does not exist.**
  `QFileSystemWatcher::addPath` fails silently on a missing directory and never
  retries. One more reason the plugin now polls with `stat` instead.

## Checks

```bash
cd dev && npm ci && npm run check
```

GitHub runs the same on every pull request and every commit pushed
(`.github/workflows/checks.yml`): once on Ubuntu, and once on Arch with FreeRDP
and a translated system, where it also runs `omarchy plugin validate` and
`dev/lint-qml.sh`. Everything lives in `dev/`: nothing there is part of the plugin or runs inside the shell,
and the plugin itself is still the checkout, with nothing built.

- **`npm run typecheck`** — TypeScript checks every module in place, strict,
  from their JSDoc annotations. The shapes they pass around (guests, nodes,
  configs, rows) are declared once in `dev/types.d.ts`. `lib` is ES2017, roughly
  Qt's engine, so an API it lacks (`.flat()`) is an error.
- **`npm run check:qml`** — every name the QML uses from a module, from the
  shared service or from one of its features must exist. QML finds out only
  when the line runs: the copy key called a removed function unnoticed from
  0.3.0 to 0.3.4. Every module must also parse as ES2017, because object spread
  stops a file loading at all (measured on Qt 6.11 and 6.12).
- **`npm run check:sh`** — `bash -n` on the helpers in `bin/`.
- **`dev/lint-qml.sh`** — Qt's own parser over the QML. Not part of `check`,
  because it needs Qt 6's `qmllint` and Omarchy's shell. It looks for
  `[syntax]`: qmllint calls a file that cannot load a *warning*, so counting its
  errors finds nothing.
- **`npm test`** — `node --test` over `dev/test/`. The tests import the modules
  as they ship.

Why not TypeScript proper: QML cannot be TypeScript, so it would reach only the
modules, and Omarchy's loader runs the repository as it is, so the compiled
JavaScript would have to be committed beside the source — what ships would not
be what was reviewed. JSDoc plus `checkJs` gets the type checking without
either cost.

## Marketplace

Listed via [omarchyplugins.com](https://omarchyplugins.com). How a release
reaches it, and the review standard every change must meet, are in
[MARKETPLACE.md](MARKETPLACE.md). Conformance:

- public repo with `manifest.json` at the root
- all eight required manifest fields: `schemaVersion`, `id`, `name`, `version`,
  `author`, `description`, `kinds`, `entryPoints`
- `README.md` and `LICENSE` present
- safe install and removal — a git checkout with no install hooks
- `preview.png` for the listing card
- passes `omarchy plugin validate`

The preview image is a real screenshot of the plugin driven against a stand-in
Proxmox API serving fabricated hosts and figures. No real cluster is shown.

Category: **System**. Tags: **Quickshell**, **Bar**, **System**.

## Layout

By feature. A folder holds everything about it: its rows, its logic and its
part of the service.

```
manifest.json   id, kind, entry point, settings schema
qmldir          names Service.qml as the singleton Pve
Panel.qml       the bar icon and the panel: layout, keys, cursor
Service.qml     what every feature shares: settings, the poll, the selection
views.mjs       which rows the panel shows
ProxmoxIcon.qml the mark, drawn from primitives

core/           address, transport, files and format modules; Request.qml, one
                request slot; LocalFiles.qml, the token file and the stores
cluster/        the cluster-wide answer, health, the overview, a node's page
guest/          a guest's config and its own page
history/        the graphs on a page, History.qml (Pve.history)
notify/         what went down between two answers, Notices.qml (Pve.notices)
power/          permissions, the actions, PowerActions.qml (Pve.power), its row
wake/           Wake-on-LAN, HostWake.qml (Pve.wake)
console/        commands and web pages, Consoles.qml (Pve.consoles)
search/         the filter
setup/          connecting: the commands, reading back what they print, the page
                and its pieces, Setup.qml (Pve.setup)
settings/       the settings with a place in the panel, and their page
ui/             rows and marks that belong to no one feature
bin/            the helpers that ask in a terminal or send the wake-up signal
dev/            checks and tests; nothing in it ships
```

Rules that keep it that way:

- **Modules are pure.** A `.mjs` file holds functions and constants, imports
  other modules by name, and never touches QML or state.
- **State lives in the service or in a feature of it.** A feature component is
  given the `service` and reaches another feature through it
  (`service.power.nodeSent`). The panel reaches all of it through `Pve`.
- **A row is given its `panel`,** and takes colours, cursor and keys from there.
  It never names something by an id outside its own file.
- **No inline components that use each other.** An earlier split of `Panel.qml`
  failed with `Inline components form a cycle!`; one file each does not.

`qs.Ui` and `qs.Commons` are imported directly — `qs` is an engine-global import
path, so a third-party plugin resolves them exactly as a first-party one does.
Nothing is vendored.
