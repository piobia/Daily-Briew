// Generuje proste ikony PNG (granatowe tło, biały trójkąt „odtwórz”) bez zewnętrznych zależności.
import { writeFileSync, mkdirSync } from "node:fs";
import { deflateSync } from "node:zlib";

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, inset) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const bg = [49, 46, 129], fg = [255, 255, 255];
  const s = size * (1 - 2 * inset);
  const x0 = size * inset + s * 0.34, x1 = size * inset + s * 0.74, yc = size / 2, h = s * 0.42;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const t = (x - x0) / (x1 - x0);
      const inside = t >= 0 && t <= 1 && Math.abs(y - yc) <= h * (1 - t);
      const [r, g, b] = inside ? fg : bg;
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
mkdirSync("public/icons", { recursive: true });
writeFileSync("public/icons/icon-192.png", png(192, 0.08));
writeFileSync("public/icons/icon-512.png", png(512, 0.08));
writeFileSync("public/icons/icon-maskable-512.png", png(512, 0.2));
console.log("Ikony zapisane w public/icons");
