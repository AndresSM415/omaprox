# Omaprox — development notes

## Security hardening log

The 2026-08-17 re-scan backlog is closed, and the marketplace review of 0.3.3
and 0.3.4 added the rest. What changed, so none of it gets undone by accident:

- **The API certificate is always verified** (0.3.4). No setting turns it off;
  a stock Proxmox is verified against `pve-root-ca.pem` beside the token file.
- **Only HTTPS, and no user curl config** (0.3.5). `Api.hostError` refuses an
  `http://` host or anything that is not plainly a host, `proto = "=https"`
  backs it up inside curl, and `curl -q` skips `~/.curlrc`, where a line like
  `insecure` would undo the certificate check.
- **curl config values are quoted** (0.3.4, `Api.curlQuote`).
- **Every console address is validated** (0.3.5). `Api.validAddress` in the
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
- **Console values never become shell code** (review of 0.3.5). Defaults run
  as argv through `"$@"`. Templates quote each value for where it sits —
  bare, in double quotes, in single quotes (`Api.renderCommand`) — so every
  template that worked before still does; 0.3.5 quoted bare-style everywhere,
  which broke inside the template's own quotes. The cluster's values must be
  plain ids, names and addresses first (`Api.consoleValueError`), for every
  launch, which also covers an ssh remote command re-read by the remote shell.
- **`uwsm-app` is not argv-transparent** (measured): it starts the terminal
  through systemd, which substitutes `${VAR}` anywhere in an argument, turns
  `$$` into `$`, and drops an argument that starts with `$(`. Plain names
  carry none of these; Omaprox's own constant scripts use only `$?`, `$__rc`
  and `"$@"`, which pass through.
- **Cluster strings lose control characters where they enter**
  (`Model.cleanText`), and the helpers strip them again before printing a
  name: a terminal acts on them, and Ghostty's default `clipboard-write =
  allow` lets OSC 52 replace the clipboard. Bidi controls go too.
- **One response lists at most 2000 guests and 200 nodes** (`Model.MAX_GUESTS`,
  `MAX_NODES`); the overview says how many were left out. The caps apply while
  the response is read (`Model.lowest`): no more than twice the cap is ever
  held, and a record that cannot make the cut is never built. Building and
  sorting everything first, then cutting, is the finding the marketplace gave
  another Proxmox plugin.
- **The filter is not a text field.** On Qt 6.12 under Wayland, a writable
  `TextInput` reads another program's clipboard offer on every clipboard
  change, with no limit on size or time. Keys are typed into a plain line
  (`Panel.filterKey`, using Omarchy's `Util.editsFilter`), and Ctrl+V or
  Shift+Insert pastes at most 256 bytes, giving up after two seconds
  (`filterPaste`). Don't put a `TextField` back.
- **The token file's mode is checked** (0.3.5) and a group/other-readable file
  gets a warning with the `chmod 600` command.

Things that cost time here, recorded so they do not cost it twice:

- **Editing a `.js` file does not hot-reload.** Saving under
  `~/.config/omarchy/plugins/` logs `Local plugin changed, reloading` and
  reloads `.qml`, but an imported `.js` module keeps its old contents. Run
  `omarchy restart shell` after touching `Api.js` or `Model.js`. A changed QML
  *binding* can also need a restart before it re-evaluates.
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
- **Do not infer success from FreeRDP's log.** `+auth-only` reports a *cancelled
  connection* when it tears the link down after a login that worked, which
  pattern-matches as a failure and made correct passwords look like an
  unreachable host. Check the port yourself with a TCP connect, then treat only
  an explicit `LOGON_FAILURE`/`ACCESS_DENIED`-class token as bad credentials and
  everything else as fine.
- **Do not verify with `+auth-only` and then connect for real.** Authenticating,
  dropping the connection and immediately reconnecting makes Windows take a
  minute or more to admit the second one — the desktop opens as a black window
  and hangs there, where a single connection is instant. Connect once and read
  the outcome from that connection as it happens: a rejection lands in about
  half a second, so anything still healthy after a few seconds authenticated.
- **`FileView` cannot watch a file in a directory that does not exist.**
  `QFileSystemWatcher::addPath` fails silently on a missing directory and never
  retries, so a plugin enabled before its config directory existed watches
  nothing forever. Create the directory first.

## Checks

```bash
cd dev && npm ci && npm run check
```

CI runs the same on every push (`.github/workflows/checks.yml`). Everything
lives in `dev/`: nothing there is part of the plugin or runs inside the shell,
and the plugin itself is still the checkout, with nothing built.

- **`npm run typecheck`** — TypeScript checks `Api.js` and `Model.js` in place,
  strict, from their JSDoc annotations. The shapes they pass around (guests,
  nodes, configs, rows) are declared once in `dev/types.d.ts`. Each file is
  its own program because QML imports each on its own, and `lib` is ES2017,
  roughly Qt's engine, so an API it lacks (`.flat()`) is an error.
- **`npm run check:qml`** — every `Api.x` / `Model.x` the QML uses must exist,
  and both files must parse as ES2017 scripts. The first is how the copy key
  called a removed `Api.consoleAddress` unnoticed from 0.3.0 to 0.3.4; run it
  against that tree (`node check-qml.mjs <dir>`) and it names the line. The
  second is Qt's parser: object spread stops a file loading at all (measured
  on 6.11 and 6.12), and `import`/`export` would make it a module.
- **`npm run check:sh`** — `bash -n` on the helpers in `bin/`.
- **`npm test`** — `node --test` over `dev/test/`. `load.mjs` runs each file in
  its own context, the way QML does.

Why not TypeScript proper: QML cannot be TypeScript, so it would reach only
these two files, and Omarchy's loader runs the repository as it is, so the
compiled `.js` would have to be committed beside the `.ts` — what ships would
not be what was reviewed. JSDoc plus `checkJs` gets the type checking without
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

```
manifest.json      id, kind, entry point, settings schema
Panel.qml          bar icon, panel, cursor, row components
Service.qml        credentials, polling, per-guest fetches, console launcher
Api.js             URLs, curl config, response parsing, command templates
Model.js           row shaping, formatting, health rules
ProxmoxIcon.qml    the mark, drawn from primitives
bin/omaprox-rdp keyring-backed credentials for Windows consoles
bin/omaprox-ssh one-time SSH key setup so consoles stop asking
```

`qs.Ui` and `qs.Commons` are imported directly — `qs` is an engine-global import
path, so a third-party plugin resolves them exactly as a first-party one does.
Nothing is vendored.
