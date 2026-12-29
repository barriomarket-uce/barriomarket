// Draws the photos of the demonstration products: node scripts/render-photos.mjs
// The first eight are the drawings of apps/web/src/ui/product-art.tsx, and the others follow their style.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';

const SIZE = 600;
const OUTPUT = join(import.meta.dirname, '../src/seed/photos');

const WARM = ['#f6d9ca', '#fbebcb'];
const COOL = ['#dce8f5', '#e6e2f7'];
const FRESH = ['#ddefe6', '#fbebcb'];

const crust = '#d08b3e';
const crumb = '#f3d9a4';
const cocoa = '#6c3a22';
const cream = '#fbebcb';
const cherry = '#b42318';
const china = '#fffdfb';
const berry = '#7c2f5c';
const paper = '#c9a27a';
const edge = '#a5672a';
const leaf = '#5f8f3e';
const lime = '#a9c46c';
const sky = '#8fb8de';
const blue = '#3f6fa8';
const steel = '#b8c0c8';
const yolk = '#e9b949';
const orange = '#dd7f36';

const fill = (color, d) => `<path fill="${color}" d="${d}"/>`;
const dot = (color, cx, cy, r) => `<circle fill="${color}" cx="${cx}" cy="${cy}" r="${r}"/>`;
const oval = (color, cx, cy, rx, ry) => `<ellipse fill="${color}" cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}"/>`;
const line = (color, d, width = 3) =>
  `<path fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" d="${d}"/>`;
const shine = (d) => line('rgba(255,255,255,0.55)', d);
const steam = line('#6b5c53', 'M37 27c-3-4 3-6 0-11M51 27c-3-4 3-6 0-11');

const bowl = (content) =>
  oval(china, 44, 42, 31, 11) + oval(content, 44, 42, 26, 8) + fill(china, 'M13 42c0 15 11 25 23 25h16c12 0 23-10 23-25-3 7-15 11-31 11s-28-4-31-11z');
const dish = oval(china, 44, 50, 34, 17) + oval('#efe6dc', 44, 50, 27, 12);
const tumbler = (content) =>
  line('#6b5c53', 'M50 28l6-13 7-2') + fill(china, 'M25 24h38l-4 43H29z') + fill(content, 'M26.5 34h35l-3 30h-29z');
const bottle = (content, cap) =>
  fill(cap, 'M38 12h12v7H38z') + fill(content, 'M39 19h10c0 8 9 9 9 18v26a5 5 0 01-5 5H35a5 5 0 01-5-5V37c0-9 9-10 9-18z');
const sack = (color) => fill(color, 'M24 25c6 3 34 3 40 0 4 14 5 28 3 39-1 3-3 4-6 4H27c-3 0-5-1-6-4-2-11-1-25 3-39z') + line(edge, 'M26 21c8 4 28 4 36 0');

const DRAWINGS = {
  // apps/web/src/ui/product-art.tsx
  loaf: [WARM, fill(crust, 'M16 40c-4-14 8-20 28-20s32 6 28 20v22a5 5 0 01-5 5H21a5 5 0 01-5-5z') + fill(crumb, 'M23 41c-3-10 6-14 21-14s24 4 21 14v17a3 3 0 01-3 3H26a3 3 0 01-3-3z') + line(edge, 'M34 40v10M44 37v10M54 40v10')],
  roll: [WARM, fill(crust, 'M14 52c0-17 13-29 30-29s30 12 30 29c0 9-6 14-14 14H28c-8 0-14-5-14-14z') + shine('M24 44c3-8 10-13 18-14') + line(edge, 'M34 36c6 3 14 3 20 0M30 47c9 4 19 4 28 0')],
  pastry: [FRESH, fill(crust, 'M12 58c2-22 15-34 32-34s30 12 32 34c0 5-3 8-8 8H20c-5 0-8-3-8-8z') + line(edge, 'M12 58a6 6 0 0110 0 6 6 0 0111 0 6 6 0 0111 0 6 6 0 0111 0 6 6 0 0111 0 6 6 0 0110 0') + line(china, 'M34 38h.1M46 34h.1M54 42h.1M40 46h.1M50 49h.1M30 48h.1', 4)],
  cake: [WARM, fill(cocoa, 'M14 38l46-15c8 2 14 8 14 15v24a4 4 0 01-4 4H18a4 4 0 01-4-4z') + fill(cream, 'M14 48h60v5H14z') + fill('#4f2817', 'M14 38l46-15c8 2 14 8 14 15v3H14z') + dot(cherry, 53, 23, 6)],
  cookie: [FRESH, fill(crust, 'M44 18l9 9 13-1-1 13 9 9-9 9-3 9H26l-3-9-9-9 9-9-1-13 13 1z') + dot(cream, 44, 46, 14)],
  cup: [COOL, line(china, 'M62 42h5a8 8 0 010 16h-6', 5) + fill(china, 'M20 36h44v16a14 14 0 01-14 14H34a14 14 0 01-14-14z') + fill(cocoa, 'M20 36h44v5H20z') + line('#6b5c53', 'M34 29c-3-4 3-6 0-11M47 29c-3-4 3-6 0-11')],
  glass: [COOL, tumbler(berry) + dot('rgba(255,255,255,0.55)', 38, 46, 3) + dot('rgba(255,255,255,0.55)', 49, 54, 2)],
  bag: [FRESH, fill(crust, 'M28 34c-4-10 2-17 8-16s6 8 5 16zM42 34c-2-12 4-20 11-17s6 10 3 17z') + fill(paper, 'M20 32l6 4 6-4 6 4 6-4 6 4 6-4 6 4 6-4v32a4 4 0 01-4 4H24a4 4 0 01-4-4z') + dot(cream, 44, 52, 8)],

  // Minimarket
  milk: [COOL, fill(china, 'M28 32l6-13h20l6 13v32a4 4 0 01-4 4H32a4 4 0 01-4-4z') + fill(sky, 'M28 40h32v16H28z') + line(blue, 'M34 19h20') + line(china, 'M36 48c3-4 6 4 9 0s6 4 8 0')],
  eggs: [WARM, oval('#f2d3b3', 28, 43, 9, 12) + oval('#e7bd94', 44, 41, 9, 12) + oval('#f2d3b3', 60, 43, 9, 12) + fill(paper, 'M12 46c4 5 9 5 12 0h8c3 5 8 5 12 0h8c3 5 8 5 12 0h12l-5 18a5 5 0 01-5 4H22a5 5 0 01-5-4z')],
  cheese: [FRESH, fill(cream, 'M14 42l38-17c12 1 20 8 22 17z') + fill(yolk, 'M14 42h60v21a4 4 0 01-4 4H18a4 4 0 01-4-4z') + dot(cream, 30, 54, 5) + dot(cream, 49, 58, 3) + dot(cream, 60, 50, 4)],
  rice: [WARM, sack(china) + oval(lime, 44, 46, 14, 11) + line(china, 'M38 47l3-5M44 50l3-6M50 47l2-4')],
  oil: [FRESH, bottle(yolk, leaf) + fill(cream, 'M30 42h28v15H30z') + dot(leaf, 44, 49.5, 4.5) + shine('M36 36c0-4 3-5 4-8')],
  can: [COOL, fill(steel, 'M18 38v21c0 5 12 9 26 9s26-4 26-9V38z') + fill(blue, 'M18 43c0 5 12 8 26 8s26-3 26-8v12c0 5-12 9-26 9s-26-4-26-9z') + oval('#dfe4e8', 44, 37, 26, 9) + line('#8d979f', 'M37 37c3-3 10-3 13 0', 2.5) + fill(china, 'M34 58c5-5 12-5 16 0l5-3v7l-5-2c-4 4-11 4-16-2z')],
  sugar: [WARM, sack(cream) + fill(china, 'M33 41h11v11H33zM46 46h11v11H46z') + line(edge, 'M33 41h11v11H33zM46 46h11v11H46z', 1.5)],
  water: [COOL, bottle('#bcd9ef', blue) + fill(china, 'M30 42h28v13H30z') + fill(sky, 'M44 43.5c3 4 4 5.500 4 7a4 4 0 01-8 0c0-1.500 1-3 4-7z') + shine('M36 36c0-4 3-5 4-8')],
  soda: [FRESH, bottle(lime, leaf) + fill(china, 'M30 42h28v15H30z') + dot(lime, 44, 49.5, 5.500) + line(china, 'M44 45v9M39.500 49.5h9', 1.5) + shine('M36 36c0-4 3-5 4-8')],
  detergent: [COOL, fill(blue, 'M24 25h40l3 39c0 3-2 4-5 4H26c-3 0-5-1-5-4z') + line(china, 'M24 25h40') + dot(china, 44, 47, 11) + dot(sky, 40, 45, 4) + dot(sky, 48, 50, 3) + dot(china, 60, 19, 3) + dot(china, 67, 26, 2)],

  // Lunch restaurant
  tray: [WARM, `<rect fill="${edge}" x="10" y="27" width="68" height="40" rx="6"/><rect fill="${paper}" x="13" y="30" width="62" height="34" rx="4"/>` + oval(china, 31, 47, 15, 12) + oval(crumb, 27, 46, 7, 7) + oval(cocoa, 37, 49, 6, 5) + dot(china, 59, 41, 9) + dot(orange, 59, 41, 6.500) + dot(china, 60, 57, 5) + dot(berry, 60, 57, 3)],
  soup: [FRESH, steam + bowl(yolk) + oval(lime, 36, 41, 6, 2.500) + oval(china, 50, 40, 4, 2) + oval(china, 44, 45, 3, 1.500)],
  broth: [WARM, steam + bowl('#e3c27a') + oval(orange, 37, 42, 4, 2) + oval(crumb, 51, 41, 6, 3) + line(leaf, 'M42 45h.1M46 38h.1M57 43h.1', 3)],
  stew: [WARM, dish + oval(yolk, 33, 47, 12, 8) + fill(cocoa, 'M44 50c1-8 9-12 17-9 6 3 5 11-1 14-7 3-17 2-16-5z') + shine('M51 46c3-3 7-3 9-2') + line(crust, 'M34 59l12 1', 4)],
  grill: [FRESH, dish + oval(china, 31, 46, 10, 7) + oval('#8a5a34', 42, 55, 12, 5) + fill(cocoa, 'M46 42c7-5 19-3 20 4 0 6-13 8-20 5-3-2-3-6 0-9z') + line(edge, 'M51 42l3 8M58 42l3 7', 2)],
  'shrimp-rice': [COOL, dish + oval(yolk, 44, 48, 20, 10) + line(orange, 'M34 48c-3-6 6-9 9-4M48 54c-3-6 6-9 9-4M45 42c1-5 8-5 9 0', 4.500) + line(leaf, 'M30 52h.1M42 53h.1M60 47h.1M38 42h.1', 3)],
  salad: [FRESH, dot(leaf, 29, 36, 10) + dot(lime, 43, 32, 11) + dot(leaf, 58, 36, 10) + dot(cherry, 36, 38, 6) + dot(yolk, 51, 39, 5) + fill(china, 'M12 41h64c0 16-11 27-24 27H36c-13 0-24-11-24-27z') + line('#efe6dc', 'M20 49c3 6 8 10 14 11')],
  juice: [WARM, tumbler(orange) + dot(leaf, 27, 26, 7) + dot(lime, 27, 26, 4.500)],
  lemonade: [FRESH, tumbler('#dfe59a') + dot(lime, 44, 49, 8) + dot(cream, 44, 49, 6) + line(lime, 'M44 43.500v11M38.500 49h11', 1.5) + fill(leaf, 'M30 25c-7-1-9-7-7-10 6 0 9 4 7 10z')],
  pudding: [COOL, bowl(china) + oval('#f7efe0', 44, 41, 24, 7) + line(cocoa, 'M36 39l12-6', 3.500) + line(berry, 'M32 43h.1M50 43h.1M57 40h.1', 4)],
};

await mkdir(OUTPUT, { recursive: true });
for (const [name, [[from, to], drawing]] of Object.entries(DRAWINGS)) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 88 88">
    <defs><linearGradient id="background" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>
    <rect width="88" height="88" fill="url(#background)"/>${oval('rgba(42,31,26,0.12)', 44, 68, 30, 5)}${drawing}</svg>`;
  await writeFile(join(OUTPUT, `${name}.webp`), await sharp(Buffer.from(svg)).webp({ quality: 82 }).toBuffer());
}
console.log(`${Object.keys(DRAWINGS).length} photos in ${OUTPUT}`);
