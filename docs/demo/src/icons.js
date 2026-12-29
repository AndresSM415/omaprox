// The font's icons, each with how far to move it so that what is drawn is in the
// middle. They are wider than the letter's room they are given, and stick out of
// it to the right. In em, measured from the font; Omarchy's buttons do the same.
const MIDDLE = { "\uf120": -0.22, "\uf108": -0.22, "\uf04b": -0.05, "\uf011": -0.135, "\uf01e": -0.12, "\uf04c": -0.005, "\uf00c": -0.105, "\uf00d": 0, "\uf233": -0.165 };

export const icon = (glyph) => `<i class="ic" style="--x:${MIDDLE[glyph] || 0}em">${glyph}</i>`;
