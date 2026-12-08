/**
 * 글꼴별 글자 폭 표(src/font-widths.ts)를 만든다.
 *
 * 줄이 칸을 넘는지 미리 셈하려면(absence-fill.ts) 글자 폭을 알아야 한다. 굴림체는 고정폭이라 쉽지만
 * 돋움·맑은 고딕 같은 글꼴은 숫자·괄호·영문의 폭이 제각각이다. 미리보기 엔진(@rhwp/core)에는 글꼴마다
 * 폭 표가 들어 있으므로, 시험 문서를 엔진에 열어 글자마다 커서 위치를 읽어 표로 옮겨 적는다.
 *
 *   node --experimental-strip-types tools/font-widths.mjs            # src/font-widths.ts 를 다시 만든다
 *   node --experimental-strip-types tools/font-widths.mjs 새글꼴 …   # 글꼴을 더해서 만든다
 *
 * 새 학교 양식이 여기에 없는 글꼴을 쓰면 이름을 FONTS 에 더하고 다시 돌린다.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { initSync, HwpDocument } from '@rhwp/core';
import { openTemplate } from '../src/absence-document.ts';
import { bytesToText, textToBytes, writeZip } from '../src/hwpx-zip.ts';

const FONTS = [
  '굴림', '굴림체', '돋움', '돋움체', '바탕', '바탕체', '궁서', '궁서체', '맑은 고딕',
  '함초롬바탕', '함초롬돋움', '한컴바탕', '한컴돋움', '휴먼명조', '휴먼고딕', '한양신명조', '한양중고딕', '한양견고딕',
  'HY신명조', 'HY중고딕', 'HY견고딕', 'HY헤드라인M', '나눔고딕', '나눔명조', '신명조', '중고딕',
  ...process.argv.slice(2),
];

/** 폭을 재는 글자: 아스키 전부 + 신고서에 적을 만한 기호 */
const ASCII = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i));
const SYMBOLS = [...'·ㆍ…‥‘’“”°×÷±√∼～○●◎□■▪△▲▽▼◇◆☆★※→←↑↓「」『』〈〉《》【】〔〕、。㈜①②③④⑤㉮㉯㈎㈏㈐가힣一'];

initSync({ module: readFileSync(new URL('../node_modules/@rhwp/core/rhwp_bg.wasm', import.meta.url)) });
let asked = 0;
globalThis.measureTextWidth = (font, text) => {
  asked += 1;
  const px = Number(/([\d.]+)px/.exec(font)?.[1] ?? 10);
  let width = 0;
  for (const ch of text) width += ch.codePointAt(0) < 0x80 ? px / 2 : px;
  return width;
};

const base = openTemplate(new Uint8Array(readFileSync(new URL('../public/templates/ganseong-es.hwpx', import.meta.url))));
const EM = 3000; // 재는 글자 크기 (1/100pt) — 크게 해서 반올림 오차를 줄이되, 한 줄(약 570px)을 넘지 않게 조금씩 잰다
const PER_LINE = 12;
const PX_PER_EM = EM / 100 * 96 / 72;
const escapeXml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// 양식의 한 문단(「다음과 같은 사유로 …」)을 시험 글자로 바꿔 쓴다.
const TARGET_RE = /<hp:p [^>]*>(?:(?!<hp:p |<hp:tbl )[\s\S])*?다음과 같은 사유로(?:(?!<hp:p |<hp:tbl )[\s\S])*?<\/hp:p>/;
const target = TARGET_RE.exec(base.sectionXml)?.[0];
if (!target) throw new Error('시험에 쓸 문단을 찾지 못했습니다.');
const open = /^<hp:p [^>]*>/.exec(target)[0];
const lineseg = /<hp:linesegarray>[\s\S]*<\/hp:linesegarray>/.exec(target)[0].replace(/(<hp:lineseg [^>]*\/>)[\s\S]*(<\/hp:linesegarray>)/, '$1$2');
const charPr = /<hp:run charPrIDRef="(\d+)"/.exec(target)[1];

/** 글꼴 face 로 시험 글자의 폭(1em = 1000)을 잰다. 엔진이 모르는 글꼴이면 null. */
function measure(face, chars) {
  // 폭이 알려진 글자(가)를 사이사이에 끼워, 글자마다 커서가 움직인 거리를 읽는다.
  const text = chars.join('');
  const headerXml = base.headerXml
    .replace(/(<hh:font id="\d+" face=")[^"]*"/g, `$1${face}"`)
    .replace(new RegExp(`(<hh:charPr id="${charPr}" height=")\\d+"`), `$1${EM}"`)
    .replace(new RegExp(`(<hh:charPr id="${charPr}"[\\s\\S]*?<hh:ratio )[^>]*/>`), '$1hangul="100" latin="100" hanja="100" japanese="100" other="100" symbol="100" user="100"/>')
    .replace(new RegExp(`(<hh:charPr id="${charPr}"[\\s\\S]*?<hh:spacing )[^>]*/>`), '$1hangul="0" latin="0" hanja="0" japanese="0" other="0" symbol="0" user="0"/>');
  const para = `${open}<hp:run charPrIDRef="${charPr}"><hp:t>${escapeXml(text)}</hp:t></hp:run>${lineseg}</hp:p>`;
  const sectionXml = base.sectionXml.replace(target, para);
  const entries = base.entries.map((entry) => (entry.name === 'Contents/section0.xml' ? { ...entry, data: textToBytes(sectionXml) }
    : entry.name === 'Contents/header.xml' ? { ...entry, data: textToBytes(headerXml) } : entry));
  asked = 0;
  const doc = new HwpDocument(writeZip(entries, { compress: false }));
  try {
    const outer = JSON.parse(doc.getPageControlLayout(0)).controls.find((c) => !c.cellPath?.length);
    const at = (i) => JSON.stringify([{ controlIndex: outer.controlIdx, cellIndex: 0, cellParaIndex: i }]);
    const count = doc.getCellParagraphCountByPath(0, outer.paraIdx, at(0));
    for (let i = 0; i < count; i += 1) {
      const length = doc.getCellParagraphLengthByPath(0, outer.paraIdx, at(i));
      if (length !== chars.length || doc.getTextInCellByPath(0, outer.paraIdx, at(i), 0, length) !== text) continue;
      const xs = [];
      for (let offset = 0; offset <= length; offset += 1) xs.push(JSON.parse(doc.getCursorRectByPath(0, outer.paraIdx, at(i), offset)).x);
      if (asked > 0) return null;
      const widths = chars.map((_, k) => Math.round((xs[k + 1] - xs[k]) / PX_PER_EM * 1000));
      if (widths.some((w) => w < 0 || w > 2000)) throw new Error(`폭이 이상합니다 (${face}): ${widths.join(' ')}`);
      return widths;
    }
    throw new Error(`시험 문단을 엔진에서 찾지 못했습니다 (${face})`);
  } finally {
    doc.free();
  }
}

const chunk = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const tables = new Map();
const unknown = [];
for (const face of [...new Set(FONTS)]) {
  let ascii = [];
  const wide = {};
  let known = true;
  for (const part of chunk(ASCII, PER_LINE)) {
    const widths = measure(face, part);
    if (!widths) { known = false; break; }
    ascii = ascii.concat(widths);
  }
  if (known) {
    for (const part of chunk(SYMBOLS, PER_LINE)) {
      const widths = measure(face, part);
      if (!widths) { known = false; break; }
      part.forEach((ch, i) => { if (widths[i] !== 1000) wide[ch] = widths[i]; });
    }
  }
  if (!known) { unknown.push(face); continue; }
  tables.set(face, { ascii, wide });
}

// 같은 표를 쓰는 글꼴끼리 묶는다.
const groups = new Map();
for (const [face, table] of tables) {
  const key = JSON.stringify(table);
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(face);
}
let out = `/**
 * 글꼴별 글자 폭 (1em = 1000) — 줄이 칸을 넘는지 셈하는 데 쓴다.
 * tools/font-widths.mjs 가 미리보기 엔진(@rhwp/core)의 폭 표를 읽어 만든 파일이다. 손으로 고치지 않는다.
 *
 * ascii: 글자 코드 32(빈칸)~126(~)의 폭 · wide: 그 밖의 글자 가운데 폭이 1em 이 아닌 것.
 * 여기에 없는 글꼴은 고정폭(영문·숫자 0.5em, 그 밖 1em)으로 본다.
 */
export interface FontWidths { ascii: readonly number[]; wide: Readonly<Record<string, number>> }

const TABLES: Array<[faces: string[], widths: FontWidths]> = [\n`;
for (const [key, faces] of groups) {
  const table = JSON.parse(key);
  out += `  [${JSON.stringify(faces)}, { ascii: [${table.ascii.join(',')}], wide: ${JSON.stringify(table.wide)} }],\n`;
}
out += `];

const BY_FACE = new Map<string, FontWidths>(TABLES.flatMap(([faces, widths]) => faces.map((face) => [face, widths] as [string, FontWidths])));

/** 글꼴 이름으로 폭 표를 찾는다. 모르는 글꼴이면 null. */
export const fontWidths = (face: string): FontWidths | null => BY_FACE.get(face) ?? null;
`;
writeFileSync(new URL('../src/font-widths.ts', import.meta.url), out);
console.log(`src/font-widths.ts 를 적었습니다 — 글꼴 ${tables.size}개 (표 ${groups.size}가지).`);
for (const faces of groups.values()) console.log(`  · ${faces.join(', ')}`);
if (unknown.length > 0) console.log(`엔진이 폭을 모르는 글꼴 (고정폭으로 봅니다): ${unknown.join(', ')}`);
