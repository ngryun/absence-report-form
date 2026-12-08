import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { openTemplate } from '../src/absence-document.ts';
import { emptyValues } from '../src/absence-fill.ts';

// Buffer 가 아닌 순수 Uint8Array 로 — 브라우저에서 받는 것과 같은 모양.
export const templateBytes = new Uint8Array(readFileSync(new URL('../public/templates/absence-report.hwpx', import.meta.url)));
export const template = openTemplate(templateBytes);

/** 모든 칸을 채운 예시 값 */
export function sampleValues(overrides = {}) {
  return {
    ...emptyValues(),
    grade: '3', classNo: '2', number: '15', studentName: '홍길동', timing: 'after',
    startDate: '2026-12-07', endDate: '2026-12-08', days: '2', reason: '감기',
    evidenceDoctor: true, evidencePharmacy: false, evidenceOther: '진료비 영수증', disposal: 'shred',
    submitDate: '2026-12-09', guardianName: '홍판서', schoolName: '간성초등학교',
    absenceType: 'illness', teacherEvidence: ['의견서'], teacherEvidenceOther: '영수증',
    confirmMethod: 'phone', confirmDate: '2026-12-07', confirmHour: '9', confirmPerson: '어머니',
    issueDate: '2026-12-07', issuer: '속초의료원', teacherDate: '2026-12-09', teacherName: '남궁연',
    ...overrides,
  };
}

export const LONG_REASON = '독감(인플루엔자) 확진으로 인한 병원 진료 및 가정 내 요양과 격리 권고에 따른 등교 중지로 결석함';

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (bytes) => {
  let c = 0xffffffff;
  for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const pngChunk = (type, data) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};

/** 시험용 서명 그림 — 투명 바탕에 물결 선 하나를 그은 PNG. */
export function signaturePng(width = 300, height = 120) {
  const pixels = Buffer.alloc(width * height * 4);
  for (let t = 0; t <= 1; t += 0.0005) {
    const cx = 15 + t * (width - 30);
    const cy = height / 2 + Math.sin(t * 14) * (height / 2 - 14) * (1 - t * 0.5);
    for (let dy = -2; dy <= 2; dy += 1) {
      for (let dx = -2; dx <= 2; dx += 1) {
        const x = Math.round(cx + dx);
        const y = Math.round(cy + dy);
        if (x < 0 || y < 0 || x >= width || y >= height) continue;
        pixels.set([20, 20, 60, 255], (y * width + x) * 4);
      }
    }
  }
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) pixels.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // 색 깊이
  header[9] = 6; // RGBA
  return new Uint8Array(Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header), pngChunk('IDAT', deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0)),
  ]));
}

export const signatureBase64 = (width, height) => Buffer.from(signaturePng(width, height)).toString('base64');
