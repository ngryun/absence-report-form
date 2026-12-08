/**
 * 학교에서 받은 결석신고서 파일(HWPX)을 이 앱의 양식으로 넣는다.
 *
 *   node --experimental-strip-types tools/add-template.mjs <받은 파일.hwpx> <양식 이름>
 *   예) node --experimental-strip-types tools/add-template.mjs ~/Downloads/결석신고서(○○초).hwpx oo-es
 *
 * 하는 일: 결석신고서가 든 쪽만 남기고, 문서 속성의 지은이·마지막 저장한 사람을 비워
 * public/templates/<양식 이름>.hwpx 로 적는다. 그리고 그 양식에서 어떤 칸을 찾았는지 알려 준다.
 * 넣은 뒤에는 src/schools.ts 의 목록에 학교를 한 줄 더하고 `npm test` 를 돌린다.
 *
 * 다른 문단을 남기고 싶으면 범위를 직접 준다:  --section 1 --from 15 --to 20
 * 파일을 적지 않고 보고만 받으려면:            --dry
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { initSync, HwpDocument } from '@rhwp/core';
import { fieldLabel } from '../src/absence-fill.ts';
import { prepareTemplate } from './template-tools.ts';

const args = process.argv.slice(2);
const flag = (name) => {
  const at = args.indexOf(`--${name}`);
  if (at < 0) return undefined;
  const [, value] = args.splice(at, 2);
  return Number(value);
};
const section = flag('section');
const from = flag('from');
const to = flag('to');
const dryAt = args.indexOf('--dry');
const dry = dryAt >= 0;
if (dry) args.splice(dryAt, 1);
const [sourcePath, id] = args;
if (!sourcePath || (!dry && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id ?? ''))) {
  console.error('쓰는 법: node --experimental-strip-types tools/add-template.mjs <받은 파일.hwpx> <양식 이름(영문 소문자·숫자·-)> [--section N] [--from N] [--to N] [--dry]');
  process.exit(1);
}

const { bytes, report } = prepareTemplate(new Uint8Array(readFileSync(sourcePath)), { section, from, to });

console.log(`학교 이름: ${report.schoolName || '(「○○학교장 귀하」를 찾지 못했습니다)'}`);
console.log(`남긴 곳: ${report.sections > 1 ? `구역 ${report.section + 1}/${report.sections}, ` : ''}문단 ${report.from}~${report.to} (그 구역의 문단 ${report.paragraphs}개 가운데)`);
for (const text of report.kept) console.log(`  · ${text.length > 70 ? `${text.slice(0, 70)}…` : text || '(빈 문단)'}`);
if (report.scrubbed.length > 0) console.log(`비운 문서 속성: ${report.scrubbed.map(([name]) => name).join(', ')}`);
if (report.removed.length > 0) console.log(`걷어 낸 파일: ${report.removed.join(', ')}`);
console.log(`찾은 칸 (${report.keys.length}): ${report.keys.join(' ')}`);
const names = (keys) => (keys.length > 0 ? keys.map((key) => `${fieldLabel(key)}(${key})`).join(', ') : '없음');
console.log(`이 양식에 없는 칸: ${names(report.absent)}`);
console.log(`꼭 있어야 하는데 못 찾은 칸: ${names(report.missing)}${report.missing.length > 0 ? '  ← src/absence-fill.ts 의 규칙이 이 양식의 문구를 알아보지 못합니다.' : ''}`);

// 엔진으로 열어 쪽 수를 본다 — 한 쪽이어야 한다.
initSync({ module: readFileSync(new URL('../node_modules/@rhwp/core/rhwp_bg.wasm', import.meta.url)) });
globalThis.measureTextWidth ??= (font, text) => {
  const px = Number(/([\d.]+)px/.exec(font)?.[1] ?? 10);
  let width = 0;
  for (const ch of text) width += ch.codePointAt(0) < 0x80 ? px / 2 : px;
  return width;
};
const doc = new HwpDocument(bytes);
const pages = doc.pageCount();
doc.free();
console.log(`쪽 수: ${pages}${pages === 1 ? '' : '  ← 한 쪽이 아닙니다. --from / --to 로 범위를 맞춰 보세요.'}`);

if (dry) {
  console.log('(--dry: 파일을 적지 않았습니다)');
} else {
  const target = new URL(`../public/templates/${id}.hwpx`, import.meta.url);
  writeFileSync(target, bytes);
  console.log(`적은 파일: public/templates/${id}.hwpx (${bytes.length.toLocaleString()} 바이트)`);
  console.log(`다음: src/schools.ts 에 { id: '${id}', name: '${report.schoolName}' } 를 더하고 npm test 를 돌리세요.`);
}
