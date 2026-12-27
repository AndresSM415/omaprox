// The themes Omarchy ships, from /usr/share/omarchy/themes/*/colors.toml: the
// colours the plugin takes from one, and so all this page has as well.
export const THEMES = [
  { id: "anduril-bluechip", name: "Anduril Bluechip", mode: "dark", bg: "#0a0b0c", bg2: "#1a1c1e", fg: "#d6d4cd", accent: "#3d7bff", red: "#d8414f" },
  { id: "catppuccin-latte", name: "Catppuccin Latte", mode: "light", bg: "#eff1f5", bg2: "#dce0e8", fg: "#4c4f69", accent: "#1e66f5", red: "#d20f39" },
  { id: "catppuccin", name: "Catppuccin", mode: "dark", bg: "#1e1e2e", bg2: "#313244", fg: "#cdd6f4", accent: "#89b4fa", red: "#f38ba8" },
  { id: "ethereal", name: "Ethereal", mode: "dark", bg: "#060B1E", bg2: "#131a3a", fg: "#ffcead", accent: "#7d82d9", red: "#ED5B5A" },
  { id: "everforest", name: "Everforest", mode: "dark", bg: "#2d353b", bg2: "#343f44", fg: "#d3c6aa", accent: "#7fbbb3", red: "#e67e80" },
  { id: "flexoki-light", name: "Flexoki Light", mode: "light", bg: "#FFFCF0", bg2: "#E6E4D9", fg: "#100F0F", accent: "#205EA6", red: "#D14D41" },
  { id: "gruvbox", name: "Gruvbox", mode: "dark", bg: "#282828", bg2: "#3c3836", fg: "#d4be98", accent: "#7daea3", red: "#ea6962" },
  { id: "hackerman", name: "Hackerman", mode: "dark", bg: "#0B0C16", bg2: "#151828", fg: "#ddf7ff", accent: "#82FB9C", red: "#50f872" },
  { id: "jade-horse", name: "Jade Horse", mode: "dark", bg: "#142620", bg2: "#203b31", fg: "#dfede5", accent: "#8bcbb1", red: "#d88d91" },
  { id: "kanagawa", name: "Kanagawa", mode: "dark", bg: "#1f1f28", bg2: "#223249", fg: "#dcd7ba", accent: "#dcd7ba", red: "#c34043" },
  { id: "last-horizon", name: "Last Horizon", mode: "dark", bg: "#0c0b0c", bg2: "#0c0b0c", fg: "#FAFCFB", accent: "#b59790", red: "#c38b7b" },
  { id: "lumon", name: "Lumon", mode: "dark", bg: "#16242d", bg2: "#1b2d40", fg: "#d6e2ee", accent: "#8bc9eb", red: "#4d86b0" },
  { id: "lupine", name: "Lupine", mode: "light", bg: "#fafafa", bg2: "#f5f5f5", fg: "#212121", accent: "#3264eb", red: "#c900c4" },
  { id: "matte-black", name: "Matte Black", mode: "dark", bg: "#121212", bg2: "#1e1e1e", fg: "#bebebe", accent: "#e68e0d", red: "#D35F5F" },
  { id: "miasma", name: "Miasma", mode: "dark", bg: "#222222", bg2: "#2c2c2c", fg: "#c2c2b0", accent: "#78824b", red: "#685742" },
  { id: "nord", name: "Nord", mode: "dark", bg: "#2e3440", bg2: "#3b4252", fg: "#d8dee9", accent: "#81a1c1", red: "#bf616a" },
  { id: "retro-82", name: "Retro 82", mode: "dark", bg: "#05182e", bg2: "#0a2540", fg: "#f6dcac", accent: "#faa968", red: "#f85525" },
  { id: "ristretto", name: "Ristretto", mode: "dark", bg: "#2c2525", bg2: "#3d2f2a", fg: "#e6d9db", accent: "#f38d70", red: "#fd6883" },
  { id: "rose-pine", name: "Rosé Pine", mode: "light", bg: "#faf4ed", bg2: "#f2e9e1", fg: "#575279", accent: "#56949f", red: "#b4637a" },
  { id: "solitude", name: "Solitude", mode: "dark", bg: "#101315", bg2: "#101315", fg: "#cacccc", accent: "#798186", red: "#565d60" },
  { id: "starship", name: "Starship", mode: "dark", bg: "#1c1c1e", bg2: "#2c2c2e", fg: "#f5f5f7", accent: "#ff9f0a", red: "#ff5f4a" },
  { id: "tokyo-night", name: "Tokyo Night", mode: "dark", bg: "#1a1b26", bg2: "#24283b", fg: "#a9b1d6", accent: "#7aa2f7", red: "#f7768e" },
  { id: "vantablack", name: "Vantablack", mode: "dark", bg: "#000000", bg2: "#1a1a1a", fg: "#ffffff", accent: "#8d8d8d", red: "#a4a4a4" },
  { id: "white", name: "White", mode: "light", bg: "#ffffff", bg2: "#c0c0c0", fg: "#000000", accent: "#6e6e6e", red: "#2a2a2a" },
];

export function applyTheme(id) {
  const theme = THEMES.find((t) => t.id === id) || THEMES.find((t) => t.id === "tokyo-night");
  const style = document.documentElement.style;
  for (const key of ["bg", "bg2", "fg", "accent", "red"]) style.setProperty("--" + key, theme[key]);
  style.colorScheme = theme.mode;
  document.documentElement.dataset.mode = theme.mode;
  return theme;
}
