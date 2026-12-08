/**
 * HWPX(ZIP 컨테이너) 읽기·쓰기 — 필요한 만큼만 구현한 작은 ZIP.
 *
 * - 읽기: 중앙 디렉터리를 따라 항목을 풀어 낸다 (무압축·deflate 만).
 * - 쓰기: `mimetype` 은 한글 규격대로 맨 앞에 무압축으로, 나머지는 원본이 하던 대로(무압축/deflate) 넣는다.
 *   미리보기처럼 금방 버릴 파일은 `compress: false` 로 압축 없이 빨리 만든다.
 *
 * 브라우저 API 를 쓰지 않는다 (테스트에서 Node 로 그대로 돌린다).
 */
import { deflateRaw, inflateRaw } from 'pako';

export interface ZipEntry {
  name: string;
  data: Uint8Array;
  /** 원본에서 무압축으로 들어 있던 항목 (mimetype·version.xml·미리보기 그림) — 다시 쓸 때도 그대로 둔다. */
  stored?: boolean;
}

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8');

export const textToBytes = (text: string): Uint8Array => utf8Encoder.encode(text);
export const bytesToText = (bytes: Uint8Array): string => utf8Decoder.decode(bytes);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export function readZip(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = bytes.length - 22;
  while (eocd >= 0 && view.getUint32(eocd, true) !== 0x06054b50) eocd -= 1;
  if (eocd < 0) throw new Error('HWPX(ZIP) 파일이 아닙니다.');
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const entries: ZipEntry[] = [];
  for (let i = 0; i < count; i += 1) {
    if (p + 46 > bytes.length || view.getUint32(p, true) !== 0x02014b50) throw new Error('HWPX(ZIP) 목록이 깨졌습니다.');
    const method = view.getUint16(p + 10, true);
    const compressedSize = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const name = bytesToText(bytes.subarray(p + 46, p + 46 + nameLen));
    const dataStart = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const raw = bytes.subarray(dataStart, dataStart + compressedSize);
    if (method !== 0 && method !== 8) throw new Error(`지원하지 않는 압축 방식입니다: ${name}`);
    entries.push({ name, data: method === 0 ? raw.slice() : inflateRaw(raw), stored: method === 0 });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** 1980-01-01 00:00 — 한글이 만든 HWPX 와 같은 고정 시각 (파일마다 바이트가 달라지지 않게). */
const DOS_TIME = 0;
const DOS_DATE = 0x0021;
/** 일반 목적 플래그 — HWPX 안의 파일 이름은 모두 ASCII 라 UTF-8 표시를 하지 않는다 (한글이 만든 파일과 같게). */
const FLAGS = 0;

export function writeZip(entries: ZipEntry[], options: { compress?: boolean } = {}): Uint8Array {
  const compress = options.compress ?? true;
  // mimetype 이 맨 앞에 무압축으로 있어야 한글이 HWPX 로 알아본다.
  const ordered = [...entries].sort((a, b) => Number(b.name === 'mimetype') - Number(a.name === 'mimetype'));
  const chunks: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const { name, data, stored: keepStored } of ordered) {
    const stored = !compress || keepStored === true || name === 'mimetype';
    const body = stored ? data : deflateRaw(data);
    const nameBytes = textToBytes(name);
    const crc = crc32(data);
    const method = stored ? 0 : 8;

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, FLAGS, true);
    lv.setUint16(8, method, true);
    lv.setUint16(10, DOS_TIME, true);
    lv.setUint16(12, DOS_DATE, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, body.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, FLAGS, true);
    cv.setUint16(10, method, true);
    cv.setUint16(12, DOS_TIME, true);
    cv.setUint16(14, DOS_DATE, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, body.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);

    chunks.push(local, body);
    centrals.push(central);
    offset += local.length + body.length;
  }
  const centralSize = centrals.reduce((sum, c) => sum + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, ordered.length, true);
  ev.setUint16(10, ordered.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const out = new Uint8Array(offset + centralSize + 22);
  let pos = 0;
  for (const part of [...chunks, ...centrals, end]) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}
