# Omaprox: Proxmox VE in the Omarchy bar

See every container and VM on your Proxmox, and open any of them with one key.

**[Try the live demo →](https://omaprox.andressm.com)** No Proxmox needed.

![The list of guests, and one guest with its graphs](preview.png)

- **Status at a glance:** what is running, what needs attention, CPU and memory.
- **One key to get in:** SSH, a container's console, or a Windows remote desktop.
- **Graphs** of the last hour, day or week.
- **Notifications** when a guest or host goes down, or storage fills up.
- **Power buttons**, if you want them: start, shut down, reboot, suspend.

## Install

Needs **Omarchy 4.6 or later**. Consoles use OpenSSH (`openssh`). A Windows remote
desktop also needs FreeRDP 3 (`freerdp`) and `secret-tool` (`libsecret`).

```bash
omarchy plugin add https://github.com/AndresSM415/omaprox.git --enable
```

## Setup

Click the Omaprox icon in the bar and follow the three steps:

1. **Choose** *Look only* or *Power buttons*.
2. **Copy** the commands (`c`) and run them on Proxmox as root. In its web page:
   click your host, then *Shell*.
3. **Copy** everything they printed, **paste** it in the panel (`v`), and press
   Enter.

That is all. Nothing is saved unless the connection works.

<a name="tls"></a>
**Certificate not trusted?** Copy your cluster's certificate to your computer
once, with your own host in place of `pve01.lan`:

```bash
scp root@pve01.lan:/etc/pve/pve-root-ca.pem ~/.config/omaprox/
```

Prefer to do it all by hand? See the [guide](docs/GUIDE.md#set-it-up-by-hand).

## Use it

**Left click** a guest or host to open its page. **Right click** to open SSH, its
console or its remote desktop.

| Key | What it does |
|---|---|
| `j` `k` | move |
| Enter / `h` | open / go back |
| `t` | SSH, console or remote desktop |
| `o` | open in the browser |
| `s` | start or shut down |
| `R` | reboot |
| `/` | search by name, ID or `#tag` |
| `p` | keep the panel open |
| `e` | settings |

Shut down and reboot always ask first. The panel shows the other keys at the
bottom.

## Is it safe?

- **It can only do what you allow.** With *Look only*, the token cannot change
  anything on your Proxmox.
- **Your token stays private.** It is kept in a file only you can read, and only
  sent to a server whose certificate checks out.
- **Windows passwords** go in your login keyring. SSH passwords are never saved.
- **Like every Omarchy plugin, it runs with your permissions**, so read the code
  first if you want to.

## Something wrong?

| Problem | Try |
|---|---|
| No icon in the bar | `omarchy version` must say 4.6 or later, and `omarchy plugin list` must show it enabled |
| The certificate is not trusted | [Copy it](#tls) again |
| No power buttons | Press `e`, then Tab, choose *Power buttons* and run the commands |
| The guests disappeared | Run the power commands again exactly as shown, with `PVEAuditor` in them |
| Something else | Run `omarchy-shell io.github.andressm415.omaprox diagnose` and [open an issue](https://github.com/AndresSM415/omaprox/issues). It never prints your token, but it does show your host's address |

## Update or remove

```bash
omarchy plugin update io.github.andressm415.omaprox && omarchy restart shell
omarchy plugin remove io.github.andressm415.omaprox
```

Removing it leaves your token in `~/.config/omaprox/`. Delete that folder too,
and take the token back on Proxmox:

```bash
pveum user token delete root@pam omaprox
```

## More

- [Guide](docs/GUIDE.md): every setting, and how each part works
- [Development notes](docs/DEVELOPMENT.md)

MIT license. Not affiliated with Proxmox Server Solutions GmbH.
