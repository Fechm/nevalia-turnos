// Genera los íconos de la app (SVG + PNG) sin dependencias externas.
// Uso: node scripts/make-icons.mjs
import { writeFileSync, mkdirSync } from "node:fs";
import { deflateSync } from "node:zlib";

const OUT = new URL("../public/icons/", import.meta.url);
mkdirSync(OUT, { recursive: true });

const BG = [47, 58, 158];    // índigo
const SUN = [242, 185, 59];  // ámbar
const DOT = [154, 164, 255]; // índigo claro

// Geometría en unidades de 0..1
function shape(rounded, scale) {
  const c = (v) => 0.5 + (v - 0.5) * scale; // escala el contenido hacia el centro
  return {
    radius: rounded ? 0.22 : 0,
    sun: { x: c(0.5), y: c(0.43), r: 0.24 * scale },
    bite: { x: c(0.62), y: c(0.34), r: 0.2 * scale },
    dots: [0.29, 0.43, 0.57, 0.71].map((x, i) => ({ x: c(x), y: c(0.8), r: 0.045 * scale, color: i === 0 ? SUN : DOT })),
  };
}

function colorAt(x, y, s) {
  // fuera del rectángulo redondeado → transparente
  const r = s.radius;
  if (r > 0) {
    const cx = Math.min(Math.max(x, r), 1 - r), cy = Math.min(Math.max(y, r), 1 - r);
    if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) return null;
  }
  const inC = (p) => (x - p.x) ** 2 + (y - p.y) ** 2 <= p.r * p.r;
  if (inC(s.sun) && !inC(s.bite)) return SUN;
  for (const d of s.dots) if (inC(d)) return d.color;
  return BG;
}

function png(size, s) {
  const SS = 4; // supermuestreo para bordes suaves
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let py = 0; py < size; py++) {
    raw[py * (size * 4 + 1)] = 0;
    for (let px = 0; px < size; px++) {
      let rr = 0, gg = 0, bb = 0, aa = 0;
      for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
        const col = colorAt((px + (sx + 0.5) / SS) / size, (py + (sy + 0.5) / SS) / size, s);
        if (col) { rr += col[0]; gg += col[1]; bb += col[2]; aa++; }
      }
      const o = py * (size * 4 + 1) + 1 + px * 4;
      raw[o] = aa ? Math.round(rr / aa) : 0;
      raw[o + 1] = aa ? Math.round(gg / aa) : 0;
      raw[o + 2] = aa ? Math.round(bb / aa) : 0;
      raw[o + 3] = Math.round((aa / (SS * SS)) * 255);
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0)),
  ]);
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return c ^ 0xffffffff;
}

function svg(s) {
  const rgb = (c) => `rgb(${c.join(",")})`;
  const n = (v) => +(v * 100).toFixed(2);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <defs><mask id="m"><rect width="100" height="100" fill="#fff"/><circle cx="${n(s.bite.x)}" cy="${n(s.bite.y)}" r="${n(s.bite.r)}" fill="#000"/></mask></defs>
  <rect width="100" height="100" rx="${n(s.radius)}" fill="${rgb(BG)}"/>
  <circle cx="${n(s.sun.x)}" cy="${n(s.sun.y)}" r="${n(s.sun.r)}" fill="${rgb(SUN)}" mask="url(#m)"/>
  ${s.dots.map((d) => `<circle cx="${n(d.x)}" cy="${n(d.y)}" r="${n(d.r)}" fill="${rgb(d.color)}"/>`).join("\n  ")}
</svg>
`;
}

writeFileSync(new URL("icon.svg", OUT), svg(shape(true, 1)));
writeFileSync(new URL("icon-192.png", OUT), png(192, shape(true, 1)));
writeFileSync(new URL("icon-512.png", OUT), png(512, shape(true, 1)));
writeFileSync(new URL("maskable-512.png", OUT), png(512, shape(false, 0.78)));
writeFileSync(new URL("apple-touch-icon.png", OUT), png(180, shape(false, 0.9)));
console.log("Íconos generados en public/icons/");
