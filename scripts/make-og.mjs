// 정적 OG 이미지(public/og.png) 생성. 숫자·브랜드·등급 없이 "밑줄 친 원문" 모티프만 그린다.
// 사용: npm run build:og  (의존성 없음, node:zlib로 PNG 인코딩)
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const W = 1200;
const H = 630;
const px = Buffer.alloc(W * H * 3);
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
function rect(x, y, w, h, color) {
  const [r, g, b] = hex(color);
  for (let yy = Math.max(0, y); yy < Math.min(H, y + h); yy++)
    for (let xx = Math.max(0, x); xx < Math.min(W, x + w); xx++) {
      const i = (yy * W + xx) * 3;
      px[i] = r;
      px[i + 1] = g;
      px[i + 2] = b;
    }
}

rect(0, 0, W, H, "#fbfaf7");
rect(0, 0, W, 64, "#1c1c1a");
rect(48, 22, 12, 22, "#0f5f5c");
rect(76, 28, 180, 10, "#fbfaf7");
rect(80, 120, 16, 400, "#0f5f5c");

// 원문 줄 + 상태 밑줄(초록 실선 / 노랑 물결 / 회색 점선)
const lines = [
  [140, 150, 620, null],
  [140, 210, 300, "pass"],
  [140, 270, 760, null],
  [140, 330, 360, "warn"],
  [140, 390, 680, null],
  [140, 450, 280, "unv"],
];
for (const [x, y, w, kind] of lines) {
  rect(x, y, w, 18, "#d9d5cc");
  if (kind === "pass") rect(x, y + 28, w, 5, "#1f7a4d");
  if (kind === "warn") for (let i = 0; i < w; i += 2) rect(x + i, y + 28 + Math.round(3 * Math.sin(i / 6)), 2, 5, "#d39b00");
  if (kind === "unv") for (let i = 0; i < w; i += 14) rect(x + i, y + 28, 7, 5, "#6b7280");
}
// 오른쪽 진단 패널
rect(900, 120, 250, 400, "#ffffff");
rect(900, 120, 250, 2, "#c9c5bb");
rect(900, 518, 250, 2, "#c9c5bb");
rect(900, 120, 2, 400, "#c9c5bb");
rect(1148, 120, 2, 400, "#c9c5bb");
const badges = ["#1f7a4d", "#d39b00", "#6b7280", "#d39b00"];
badges.forEach((c, i) => {
  rect(925, 160 + i * 88, 46, 18, c);
  rect(985, 162 + i * 88, 140, 12, "#d9d5cc");
  rect(925, 194 + i * 88, 200, 10, "#ebe8e1");
});

const raw = Buffer.alloc((W * 3 + 1) * H);
for (let y = 0; y < H; y++) {
  raw[y * (W * 3 + 1)] = 0;
  px.copy(raw, y * (W * 3 + 1) + 1, y * W * 3, (y + 1) * W * 3);
}
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8;
ihdr[9] = 2;
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);
const out = fileURLToPath(new URL("../public/og.png", import.meta.url));
writeFileSync(out, png);
console.log(`og.png written (${png.length} bytes)`);
