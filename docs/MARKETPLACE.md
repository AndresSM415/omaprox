# Omaprox and the Omarchy plugin marketplace

How a release reaches [omarchyplugins.com](https://omarchyplugins.com), and the
standard a change has to meet to get through review. The standard is distilled
from the marketplace's published policy (`VERIFICATION.md`, `SECURITY.md`) and
from what its maintainers raised on comparable plugins: Proxmox clients, RDP
launchers and SSH tools.

Marketplace approval covers one exact commit. It is "not a security audit,
certification, warranty, endorsement, or guarantee that a plugin is safe"
(`VERIFICATION.md`). This document doesn't change that either.

## Releasing an update

1. **Finish on a branch.** `npm run check` passes (see [DEVELOPMENT.md](DEVELOPMENT.md#checks)),
   and `omarchy plugin validate` passes on a clean export of the exact commit:
   ```bash
   d=$(mktemp -d) && git archive HEAD | tar -x -C "$d" && omarchy plugin validate "$d"
   ```
   The working tree can hold untracked symlinks under `docs/demo/node_modules`,
   which give a false failure. The export doesn't have them.
2. **Release on GitHub.** Merge to `main`, bump `manifest.json`
   and `VERSION` in `settings/settings.mjs`, tag
   `vX.Y.Z`, then publish the GitHub release.
3. **Ask the marketplace to verify that commit.** Use the *Plugin verification*
   issue form, choose *Verify and publish a newer upstream commit*, and give the
   plugin id `io.github.andressm415.omaprox`, the repo URL and the full
   40-character commit.
   - **If a request is already open, edit it** (title and commit) rather than
     opening another. Each edit re-runs the checks.
   - Add a comment saying what changed, so the reviewer sees it.
4. **Wait for the two bot reports**, validation and the security baseline. Both
   should pass with no findings and no review capabilities.
5. **Don't push to `main` until a maintainer applies
   `approved-and-verified`.** Review and publication are bound to the exact
   commit, and a moved `main` stops both.
6. **Answer every maintainer comment**, at least within 7 days, or the request
   is closed. For each finding, reply with what changed and the exact
   `file:line` links at the new commit. Then retarget the request to that
   commit.

## The standard

Each item is a rule. Where Omaprox already meets it, *Where:* names the code
that does.

- **Data from the cluster is untrusted input**, because guest names, node names,
  addresses and config text are chosen by whoever controls a guest.
  - *Where:* `Format.cleanText` strips control and bidi characters, and
    `Console.consoleValueError` refuses anything but plain ids, names and addresses
    before a console launch.
- **Rendering:** every `Text` uses `textFormat: Text.PlainText`.
- **Shell crossings:**
  - commands are argv arrays;
  - helpers take `--` and validate their arguments;
  - console templates quote each value for where it sits (`Console.renderCommand`).
- **Secrets never reach argv or `shell.json`.**
  - *Where:* the API token goes to curl on stdin (`curl -q -K -`), the RDP
    password to FreeRDP through `/args-from:stdin`, and copied text to
    `wl-copy` on stdin.
- **TLS is always verified.**
  - There is no insecure option and no retry without verification.
  - Only `https` is allowed (`proto = "=https"`), and `-q` keeps `~/.curlrc`
    out.
  - A stock Proxmox is verified against its cluster CA (`Transport.curlConfig`).
- **RDP and SSH identities are confirmed by the user once, then enforced.**
  - *RDP:* FreeRDP runs with a pinned SHA-256 fingerprint, in an isolated home
    with no other trust sources (`omaprox-rdp`). The cleanup of that home is
    checked, and nothing starts while a system FreeRDP policy
    (`/etc/FreeRDP/certificates.json`, `settings-defaults-client.json`) could
    accept a certificate in the pin's place.
  - *RDP passwords:* saved only when the machine accepted them over NLA, read
    from FreeRDP's own connection states; a running session alone proves
    nothing.
  - *SSH:* `StrictHostKeyChecking=yes`. An unknown key is shown and confirmed
    before any login (`omaprox-ssh`).
  - Rule: any non-interactive SSH probe must set `ForwardAgent=no`,
    `ForwardX11=no` and `ClearAllForwardings=yes`.
- **Everything is bounded:**
  - **Requests:** each has a deadline. *Where:* curl's `max-time` and the
    request watchdog in `Service.qml`.
  - **Responses:** capped twice. *Where:* `max-filesize` in `Transport.curlConfig`
    and `head -c` in `Transport.curlGet`.
  - **Items:** capped while parsing, before anything is sorted or kept. A byte
    cap alone isn't accepted as the bound. *Where:* `Cluster.lowest` in
    `Cluster.splitResources`.
  - **Local files:** polled with one `stat`, never watched or read whole.
    *Where:* `Files.statCommand`/`Files.boundedRead` in `core/LocalFiles.qml`: the token
    is read up to 4 KiB, a store up to 64 KiB, and the CA only checked to be
    there.
  - **Logs:** FreeRDP's output is capped at 64 KiB and the rest discarded
    while the session runs (`capped_log` in `omaprox-rdp`).
  - **Text input:** nothing reads the clipboard unbounded. *Where:* the filter
    is a plain line fed by keys, not a text field, and paste takes at most 256
    bytes within two seconds (`filterPaste` in `Panel.qml`). Any future text
    field must be unloaded or read-only when idle, with every paste going
    through a byte- and time-limited helper.
- **Requests belong to the host and token that started them.** Rule: a
  response that arrives after a host or token change must be dropped.
- **Files:**
  - *Where:* stores are rewritten through `mktemp` and `mv` (`bin/`), and
    nothing is created outside `~/.config/omaprox/`, the runtime directory and
    the plugin folder.
  - Rule: scratch files belong in an owner-only directory, never a shared
    `/tmp` path.
- **Power actions** appear only when the token holds `VM.PowerMgmt` (guests) or
  `Sys.PowerMgmt` (a node), ask before stopping or pausing anything, and are
  never reachable over IPC.
  - *Where:* `askPermission` in `power/PowerActions.qml` asks Proxmox about the exact guest or node before
    every action and `send` runs only on its yes;
    `confirm` ignores an answer given within
    `confirmDelayMs`; `Power.powerUrl` builds URLs for the five endpoints in
    `Power.POWER_ENDPOINTS` alone, and `Power.nodePowerBody` knows two commands. A
    node's question is not answered by Enter (`Panel.enterAnswers`). The `IpcHandler` in `Panel.qml` has no power
    function.
  - Turning a host on sends one Wake-on-LAN broadcast on the local network
    (`bin/omaprox-wake`), only on a press, only to an address its owner put in
    Proxmox, repeated for at most five minutes.
- **Nothing shipped triggers a baseline review capability:**
  - no install scripts, packages or services;
  - no non-negated mention of `sudo`, `pkexec`, `systemctl` or `systemd-run`
    in shipped files.

When a change can't meet one of these, say so in the pull request and in the
verification request, and don't leave it for the reviewer to find.
