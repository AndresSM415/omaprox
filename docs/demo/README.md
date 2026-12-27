# The web page

[omaprox.andressm.com](https://omaprox.andressm.com): a desktop with Omaprox in
its bar. It shows itself around until someone takes the mouse or presses a key.

```bash
npm install
npm run dev      # try it
npm run build    # into dist/, which is what is served
```

The panel is not a copy. `src/service.js` hands a made-up cluster to the
plugin's own modules (`omaprox/…` is the folder two up), so the list, the alerts,
the search, the graphs, the settings and the messages are the plugin's. What is
the page's own:

| File | What it does |
|---|---|
| `src/cluster.js` | the made-up cluster, answering in Proxmox's shape |
| `src/panel.js` | draws the plugin's rows in HTML, and takes the keys and clicks |
| `src/skyline.js` | the three plates, a block for every guest |
| `src/desk.js` | the windows a session opens, and the messages |
| `src/main.js` | the tour, and what the panel does in each section |
| `src/themes.js` | the colours of the themes Omarchy ships |

A new kind of row, key or action in the plugin needs its counterpart in
`panel.js`. Everything else follows by itself.
