// Minimal PNG builder for tests (signature + IHDR + optional ancillary chunks + IEND).
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(data: Uint8Array): Uint8Array {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, (crc ^ 0xffffffff) >>> 0);
  return out;
}

export function minimalPng(width: number, height: number, extra: Array<{ type: string; data: string }> = []): Uint8Array {
  const chunks: Uint8Array[] = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])];
  const chunk = (type: string, data: Uint8Array) => {
    const len = new Uint8Array(4);
    new DataView(len.buffer).setUint32(0, data.length);
    const typeBytes = new TextEncoder().encode(type);
    const crcData = new Uint8Array(typeBytes.length + data.length);
    crcData.set(typeBytes); crcData.set(data, typeBytes.length);
    return new Uint8Array([...len, ...typeBytes, ...data, ...crc32(crcData)]);
  };
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width); view.setUint32(4, height);
  ihdr[8] = 8; ihdr[9] = 6;
  chunks.push(chunk('IHDR', ihdr));
  for (const item of extra) chunks.push(chunk(item.type, new TextEncoder().encode(item.data)));
  chunks.push(chunk('IEND', new Uint8Array()));
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out;
}
