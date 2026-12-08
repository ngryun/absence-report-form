/**
 * 학교마다 다른 결석신고서 양식 — 올려 둔 양식 모두를 같은 눈으로 본다:
 * 꼭 있어야 하는 칸을 찾는지, 채워도 한 쪽인지, 미리보기에서 칸을 누를 수 있는지, 서명이 「(인)」 위에 놓이는지,
 * 그리고 양식 파일에 만든 사람의 이름 같은 것이 남아 있지 않은지.
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { initSync, HwpDocument } from '@rhwp/core';
import { buildHwpx, openTemplate } from '../src/absence-document.ts';
import { CORE_FIELDS, FIELD_LABELS, emptyValues, fillAbsenceReport, sectionPlainText } from '../src/absence-fill.ts';
import { bytesToText, readZip } from '../src/hwpx-zip.ts';
import { locateSpots } from '../src/preview-spots.ts';
import { DEFAULT_SCHOOL, SCHOOLS, findSchool, templatePath } from '../src/schools.ts';
import { prepareTemplate } from '../tools/template-tools.ts';
import { LONG_REASON, sampleValues, signatureBase64, signaturePng } from './helpers.mjs';

initSync({ module: readFileSync(new URL('../node_modules/@rhwp/core/rhwp_bg.wasm', import.meta.url)) });
// 엔진이 글자 폭을 물어볼 때 쓰는 함수 — 여기서는 고정폭(한글 1em, 영문 0.5em)으로 답한다.
globalThis.measureTextWidth ??= (font, text) => {
  const px = Number(/([\d.]+)px/.exec(font)?.[1] ?? 10);
  let width = 0;
  for (const ch of text) width += ch.codePointAt(0) < 0x80 ? px / 2 : px;
  return width;
};

const bytesOf = (id) => new Uint8Array(readFileSync(new URL(`../public/${templatePath(id)}`, import.meta.url)));
const templates = new Map(SCHOOLS.map((school) => [school.id, openTemplate(bytesOf(school.id))]));
/** 그 학교 양식에 맞춘 예시 값 — 양식에 없는 칸의 값은 채울 때 쓰이지 않는다. */
const sample = (id, overrides = {}) => sampleValues({
  schoolName: templates.get(id).schoolName, teacherName: '김철수', teacherOpinion: '보호자와 통화하여 확인함', ...overrides,
});
/** 어느 학교 양식에나 (글자를 줄여서라도) 들어가야 하는 길이의 사유 */
const FAIRLY_LONG_REASON = '독감(인플루엔자) 확진으로 인한 병원 진료 및 가정 내 요양';
const withDoc = (bytes, work) => {
  const doc = new HwpDocument(bytes);
  try { return work(doc); } finally { doc.free(); }
};
const pages = (bytes) => withDoc(bytes, (doc) => doc.pageCount());
const lines = (id, values) => sectionPlainText(fillAbsenceReport(templates.get(id).sectionXml, templates.get(id).headerXml, [values], 'file').sectionXml)
  .split('\n').map((line) => line.trim()).filter(Boolean);
const lineWith = (id, values, needle) => lines(id, values).find((line) => line.includes(needle)) ?? '';
const spotEngine = (doc) => ({
  get pageCount() { return doc.pageCount(); },
  getPageControlLayout: (page) => JSON.parse(doc.getPageControlLayout(page)),
  getCellParagraphCountByPath: (sec, para, path) => doc.getCellParagraphCountByPath(sec, para, path),
  getCellParagraphLengthByPath: (sec, para, path) => doc.getCellParagraphLengthByPath(sec, para, path),
  getTextInCellByPath: (sec, para, path, offset, count) => doc.getTextInCellByPath(sec, para, path, offset, count),
  getCursorRectByPath: (sec, para, path, offset) => JSON.parse(doc.getCursorRectByPath(sec, para, path, offset)),
});

test('학교 목록과 양식 파일이 서로 맞는다', () => {
  const files = readdirSync(new URL('../public/templates/', import.meta.url)).filter((name) => name.endsWith('.hwpx')).sort();
  assert.deepEqual(SCHOOLS.map((school) => `${school.id}.hwpx`).sort(), files, '양식 파일마다 schools.ts 에 한 줄씩 있어야 한다');
  assert.equal(new Set(SCHOOLS.map((school) => school.id)).size, SCHOOLS.length);
  for (const school of SCHOOLS) assert.match(school.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, school.id);
  assert.ok(findSchool(DEFAULT_SCHOOL));
  assert.equal(findSchool('nowhere'), null);
  assert.equal(findSchool(null), null);
});

test('양식 파일에 만든 사람·마지막으로 저장한 사람이 남아 있지 않다', () => {
  for (const school of SCHOOLS) {
    const entries = readZip(bytesOf(school.id));
    const hpf = bytesToText(entries.find((entry) => entry.name === 'Contents/content.hpf').data);
    assert.equal(/<opf:meta name="lastsaveby"[^>]*?(?:\/>|>([^<]*)<)/.exec(hpf)?.[1] ?? '', '', `${school.name}: 마지막으로 저장한 사람`);
    assert.match(/<opf:meta name="creator"[^>]*?(?:\/>|>([^<]*)<)/.exec(hpf)?.[1] ?? '', /^(?:|owner)$/, `${school.name}: 만든 사람`);
    // 결석신고서 한 구역만 — 다른 서식·그림이 딸려 오지 않는다.
    assert.deepEqual(entries.map((entry) => entry.name).filter((name) => /^Contents\/section\d+\.xml$/.test(name)), ['Contents/section0.xml'], school.name);
  }
});

for (const school of SCHOOLS) {
  const { id, name } = school;
  const template = templates.get(id);

  test(`${name}: 학교 이름과 꼭 있어야 하는 칸을 찾고, 값이 없으면 양식을 바꾸지 않는다`, () => {
    assert.equal(template.schoolName, name);
    const empty = fillAbsenceReport(template.sectionXml, template.headerXml, [{ ...emptyValues(), schoolName: name }], 'file');
    assert.deepEqual(empty.missing, []);
    for (const field of CORE_FIELDS) assert.ok(empty.fields.includes(field), `${fieldName(field)} 칸`);
    assert.equal(empty.sectionXml, template.sectionXml);
    assert.equal(empty.headerXml, template.headerXml);
    // 자리마다 주소(몇째 표 · 칸 · 문단)가 붙는다 — 미리보기에서 그 칸을 누를 수 있게.
    assert.ok(template.spots.length >= 20);
    for (const spot of template.spots) assert.ok(spot.at, `${spot.key} 자리의 주소`);
    assert.ok(template.guardianKeys.has('guardianName') && template.guardianKeys.has('schoolName'));
    assert.ok(!template.guardianKeys.has('teacherName'));
  });

  test(`${name}: 채워도 한 쪽이다 — 빈 양식 · 예시 값 · 긴 사유 · 서명 · 두 장`, () => {
    const long = sample(id, { reason: FAIRLY_LONG_REASON, evidenceOther: '진료확인서 및 약제비 영수증', issuer: '강원대학교병원', confirmMethod: 'visit' });
    for (const mode of ['preview', 'file']) {
      assert.equal(pages(buildHwpx(template, [emptyValues()], { mode }).bytes), 1, `빈 양식 (${mode})`);
      assert.equal(pages(buildHwpx(template, [sample(id)], { mode }).bytes), 1, `예시 값 (${mode})`);
      const built = buildHwpx(template, [long], { mode });
      assert.deepEqual(built.overflow, [], `긴 사유 (${mode})`);
      assert.equal(pages(built.bytes), 1, `긴 사유 (${mode})`);
      assert.equal(pages(buildHwpx(template, [sample(id, { guardianSign: signatureBase64() })], { mode }).bytes), 1, `서명 (${mode})`);
      assert.equal(pages(buildHwpx(template, [sample(id), long, emptyValues()], { mode }).bytes), 3, `세 장 (${mode})`);
    }
  });

  test(`${name}: 미리보기에서 눌러 고칠 자리를 모두 쪽 안에서 찾는다`, () => {
    for (const [label, records] of [['빈 양식', [emptyValues()]], ['채운 양식', [sample(id)]], ['두 장', [sample(id), emptyValues()]]]) {
      const built = buildHwpx(template, records, { mode: 'preview' });
      withDoc(built.bytes, (doc) => {
        const record = records.length - 1;
        const wanted = built.spots.filter((spot) => spot.record === record).map((spot) => spot.key);
        const regions = locateSpots(spotEngine(doc), built.spots, record);
        assert.deepEqual(regions.map((region) => region.key), wanted, label);
        const page = JSON.parse(doc.getPageInfo(record));
        for (const region of regions) {
          assert.equal(region.pageIndex, record, `${label} ${region.key}: 그 신고서의 쪽에 있다`);
          assert.ok(region.x >= 0 && region.y >= 0 && region.x + region.width <= page.width && region.y + region.height <= page.height, `${label} ${region.key}: 쪽 안에 있다`);
          assert.ok(region.width >= 20 && region.height >= 12 && region.height <= 70, `${label} ${region.key}: 누를 만한 크기다 (${region.width}×${region.height})`);
        }
      });
    }
  });

  test(`${name}: 보호자 서명 그림이 「(인)」 위에 놓인다`, () => {
    for (const values of [sample(id, { guardianSign: signatureBase64(300, 120) }), sample(id, { guardianName: '', guardianSign: signatureBase64(300, 120) })]) {
      const built = buildHwpx(template, [values], { mode: 'preview' });
      assert.deepEqual(built.missing, []);
      withDoc(built.bytes, (doc) => {
        const images = JSON.parse(doc.getPageControlLayout(0)).controls.filter((control) => control.type === 'image');
        assert.equal(images.length, 1);
        const [image] = images;
        // 보호자 줄에서 「(인)」「(서명 또는 인)」 글자가 그려진 자리를 엔진에 묻는다.
        const guardian = built.spots.find((spot) => spot.key === 'guardianName');
        const seal = /\((?:서명 또는 )?인\)/.exec(guardian.text);
        const [region] = locateSpots(spotEngine(doc), [{ ...guardian, key: 'seal', start: seal.index, end: seal.index + seal[0].length }], 0);
        const centre = { x: region.x + region.width / 2, y: region.y + region.height / 2 };
        assert.ok(Math.abs(image.y + image.h / 2 - centre.y) <= 2, `세로: 그림 ${image.y + image.h / 2} / 글자 ${centre.y}`);
        // 가로는 글자 가운데에 맞추되 줄 끝을 넘지 않게 당긴다 (간성초는 「(인)」이 줄 끝에 있다).
        const dx = image.x + image.w / 2 - centre.x;
        assert.ok(dx <= 2 && dx >= -20, `가로: 그림 ${image.x + image.w / 2} / 글자 ${centre.x}`);
        assert.ok(image.x <= centre.x && centre.x <= image.x + image.w, '그림이 글자를 덮는다');
      });
    }
  });

  test(`${name}: 다듬는 도구에 다시 넣어도 그대로다`, () => {
    const { bytes, report } = prepareTemplate(bytesOf(id));
    assert.equal(report.schoolName, name);
    assert.deepEqual(report.missing, []);
    assert.equal(report.from, 0);
    assert.equal(report.to, report.paragraphs - 1);
    assert.deepEqual(report.removed, []);
    assert.equal(openTemplate(bytes).sectionXml, template.sectionXml);
    assert.equal(pages(bytes), 1);
  });
}

function fieldName(field) {
  return FIELD_LABELS[field] ?? field;
}

// ---------------------------------------------------------------------------
// 학교마다 다른 칸

const absent = (id) => {
  const { fields } = fillAbsenceReport(templates.get(id).sectionXml, templates.get(id).headerXml, [emptyValues()], 'file');
  return Object.keys(FIELD_LABELS).filter((field) => !fields.includes(field));
};

test('학교마다 있는 칸이 다르다', () => {
  assert.deepEqual(absent('ganseong-es'), ['evidenceNone', 'teacherOpinion']);
  assert.deepEqual(absent('geoseong-es'), ['evidenceNone', 'teacherOpinion']);
  assert.deepEqual(absent('ayajin-es'), ['evidenceNone', 'teacherOpinion']);
  assert.deepEqual(absent('cheonjin-es'), ['evidenceNone', 'teacherOpinion']);
  assert.deepEqual(absent('inheung-es'), ['teacherOpinion']);
  assert.deepEqual(absent('goseong-ms'), ['timing', 'evidenceDoctor', 'evidencePharmacy', 'evidenceNone', 'disposal', 'teacherEvidence', 'issue']);

  const keys = (id) => templates.get(id).keys;
  // 천진초: 「제 학년 번」 — 반 칸이 없다.
  assert.ok(!keys('cheonjin-es').has('classNo') && keys('cheonjin-es').has('grade') && keys('cheonjin-es').has('number'));
  for (const id of ['ganseong-es', 'geoseong-es', 'goseong-ms', 'ayajin-es', 'inheung-es']) assert.ok(keys(id).has('classNo'), id);
  // 고성중: 결석 종류를 보호자가 고른다 (미인정은 없다). 담임의견 칸이 있고, 가정 방문은 없다.
  assert.ok(templates.get('goseong-ms').guardianKeys.has('absenceType:illness'));
  assert.ok(!keys('goseong-ms').has('absenceType:unexcused') && !keys('goseong-ms').has('confirmMethod:visit'));
  assert.ok(keys('goseong-ms').has('teacherOpinion') && keys('goseong-ms').has('confirmMethod:other'));
  for (const id of ['ganseong-es', 'geoseong-es', 'cheonjin-es', 'ayajin-es', 'inheung-es']) {
    assert.ok(!templates.get(id).guardianKeys.has('absenceType:illness') && keys(id).has('absenceType:unexcused'), id);
  }
  // 인흥초: 보호자 쪽에도 「없음」이 있고, 확인방법 기타는 「내용」 칸에 적는다.
  assert.ok(keys('inheung-es').has('evidenceNone') && keys('inheung-es').has('confirmOther') && !keys('inheung-es').has('teacherEvidence:의견서'));
});

test('거성초 · 아야진초: 빈 결석내용 칸에 적고, 발행일은 「2026년」 뒤에 월·일을 잇는다', () => {
  for (const id of ['geoseong-es', 'ayajin-es']) {
    const out = lines(id, sample(id));
    assert.ok(out.includes('감기'), `${id}: 결석내용`);
    assert.match(lineWith(id, sample(id), '학년'), /^제\s+3\s*학년\s+2\s*반\s+15\s*번$/);
    assert.match(lineWith(id, sample(id), '일부터'), /^2026년\s+12\s*월\s+7\s*일부터$/);
    assert.match(lineWith(id, sample(id), '일까지'), /^2026년\s+12\s*월\s+8\s*일까지 \(\s+2\s*일간\)$/);
    assert.match(lineWith(id, sample(id), '발행기관'), /^※ 증명서류 발행일:\s+2026년 12월 7일\s+발행기관:\s+속초의료원$/);
    assert.match(lineWith(id, sample(id), '결석종류'), /질병\(\s*○\s*\), 미인정\(\s+\), 기타\(\s+\), 인정\(\s+\)$/);
    assert.match(lineWith(id, sample(id, { absenceType: 'excused' }), '결석종류'), /질병\(\s+\), 미인정\(\s+\), 기타\(\s+\), 인정\(\s*○\s*\)$/);
    assert.match(lineWith(id, sample(id), '(인)'), /^보호자\(법정대리인\)\s+홍판서\s+\(인\)$/);
    // 발행일 없이 발행기관만 적으면 양식의 「2026년」은 그대로 둔다.
    assert.match(lineWith(id, sample(id, { issueDate: '' }), '발행기관'), /발행일:\s+2026년\s+발행기관:\s+속초의료원$/);
  }
});

test('천진초: 반 없이 「제 학년 번」, 오른쪽에 놓인 안내문 자리에는 왼쪽부터 검은 글자로 적는다', () => {
  const id = 'cheonjin-es';
  assert.match(lineWith(id, sample(id), '학년'), /^제\s+3\s+학년\s+15\s+번$/);
  assert.match(lineWith(id, sample(id), '성   명'), /^성 {3}명:\s+홍길동$/);
  const template = templates.get(id);
  const filled = fillAbsenceReport(template.sectionXml, template.headerXml, [sample(id)], 'file');
  const para = /<hp:p [^>]*paraPrIDRef="(\d+)"[^>]*>(?:(?!<hp:p )[\s\S])*?<hp:run charPrIDRef="(\d+)"><hp:t>감기<\/hp:t>/.exec(filled.sectionXml);
  assert.ok(para, '결석내용 문단');
  assert.match(new RegExp(`<hh:paraPr id="${para[1]}"[\\s\\S]*?</hh:paraPr>`).exec(filled.headerXml)[0], /<hh:align horizontal="LEFT"/);
  const charPr = new RegExp(`<hh:charPr id="${para[2]}"[\\s\\S]*?</hh:charPr>`).exec(filled.headerXml)[0];
  assert.match(charPr, /textColor="#000000"/);
  assert.ok(!charPr.includes('<hh:italic/>'));
  // 안내문 자체(값이 없을 때)는 양식 그대로 흐린 글자다.
  assert.ok(lines(id, { ...emptyValues(), schoolName: '천진초등학교' }).includes('(병명 또는 사유)'));
});

test('고성중: 종류를 칸마다 고르고, 기간은 한 줄, 증명서류·담임의견은 빈칸에 적는다', () => {
  const id = 'goseong-ms';
  const out = lines(id, sample(id));
  assert.ok(out.some((line) => /^질병\(\s*○\s*\)$/.test(line)), '질병( ○ )');
  assert.ok(out.some((line) => /^출석인정\(\s+\)$/.test(line)) && out.some((line) => /^기타\(\s+\)$/.test(line)));
  // 양식에 적힌 「2025년」은 날짜의 해로 바꾼다.
  assert.match(lineWith(id, sample(id), '일부터'), /^2026년\s+12\s*월\s+7\s*일부터\s+2026년\s+12\s*월\s+8\s*일까지 \(\s*2\s*일간\)$/);
  assert.ok(out.includes('감기') && !out.includes('(병명 또는 사유)'));
  assert.ok(out.includes('진료비 영수증'), '증명서류 칸');
  assert.match(lineWith(id, sample(id), '서명 또는 인)'), /^보호자\(법정대리인\)\s+홍판서\s+\(서명 또는 인\)$/);
  assert.match(lineWith(id, sample(id), '전화 연락'), /^▪ 전화 연락\(\s+12\s*월\s+7\s*일\s+9\s*시\s+대화자\(학생과의 관계\): 어머니\s+\)$/);
  assert.ok(out.includes('보호자와 통화하여 확인함'), '담임의견');
  assert.match(lineWith(id, sample(id), '학급 담임'), /^학급 담임\s+김철수\s+\(서명 또는 인\)$/);
  assert.match(lineWith(id, sample(id, { confirmMethod: 'other', confirmOther: '문자' }), '▪ 기타'), /^▪ 기타 \(\s*문자\s*\)$/);
  // 이 양식에 없는 미인정을 골라 두었어도 아무 데도 표시하지 않는다.
  const unexcused = lines(id, sample(id, { absenceType: 'unexcused' }));
  assert.ok(!unexcused.some((line) => /^(?:질병|출석인정|기타)\(\s*○\s*\)$/.test(line)));
  // 날짜가 없으면 양식의 해를 그대로 둔다.
  assert.match(lineWith(id, { ...emptyValues(), schoolName: '고성중학교' }, '일부터'), /^2025년\s+월\s+일부터\s+2025년\s+월\s+일까지/);
});

test('인흥초: [ ] 칸에 표시하고, 확인방법은 고른 줄에만 적는다', () => {
  const id = 'inheung-es';
  const values = sample(id, { mark: '√', teacherEvidence: ['진단서', '없음'], evidenceNone: false });
  const out = lines(id, values);
  assert.match(lineWith(id, values, '학년'), /^제\s*3\s*학년\s+2\s*반\s+15\s*번\s+성명 :\s+홍길동$/);
  assert.match(lineWith(id, values, '일부터'), /^2026\s*년\s+12\s*월\s+7\s*일부터$/);
  assert.equal(out.filter((line) => /^\[\s*√\s*\] 의사진단서 또는 의견서/.test(line)).length, 2, '보호자 쪽과 담임 쪽');
  assert.equal(out.filter((line) => /^\[\s+\] 병원처방전 또는 약봉투$/.test(line)).length, 2);
  assert.ok(out.some((line) => /^\[\s*√\s*\] 기타\(\s*진료비 영수증\s*\)$/.test(line)), '보호자 쪽 기타');
  assert.ok(out.some((line) => /^\[\s*√\s*\] 기타\(\s*영수증\s*\)$/.test(line)), '담임 쪽 기타');
  assert.equal(out.filter((line) => /^\[\s*√\s*\] 없음$/.test(line)).length, 1, '담임 쪽만 없음');
  assert.equal(out.filter((line) => /^\[\s+\] 없음$/.test(line)).length, 1);
  assert.match(lineWith(id, values, '미인정'), /^\[\s*√\s*\] 질병\s+\[\s+\] 미인정\s+\[\s+\] 기타\s+\[\s+\] 출석인정$/);
  // 전화연락을 골랐다 — 그 줄에만 일시·확인자를 적는다.
  const at = (list, pattern) => list.findIndex((line) => pattern.test(line));
  const phone = at(out, /^\[\s*√\s*\] 전화연락$/);
  const visit = at(out, /^\[\s+\] 가정방문$/);
  assert.ok(visit >= 0 && phone > visit);
  assert.match(out[visit + 2], /^월\s+일\s+시$/, '가정방문 줄의 일시는 비워 둔다');
  assert.match(out[phone + 2], /^12\s*월\s+7\s*일\s+9\s*시$/);
  assert.equal(out[phone + 4], '어머니');
  assert.match(lineWith(id, values, '발행기관'), /^2026\s*년\s+12\s*월\s+7\s*일\s+발행기관 :\s+속초의료원$/);
  // 담임 이름은 「학급담임」 이름표 옆이 아니라, 아랫줄에 따로 있는 「(서명 또는 인)」 바로 앞에 적는다.
  assert.equal(lineWith(id, values, '학급담임'), '학급담임', '이름표 줄은 그대로');
  assert.equal(lineWith(id, values, '서명 또는 인'), '김철수   (서명 또는 인)');
  // 이름은 이름표와 같은 10pt 로 — 9pt 이던 그 줄의 높이도 10pt 로 적어 둔다 (미리보기 · 파일 모두).
  for (const mode of ['preview', 'file']) {
    const xml = fillAbsenceReport(templates.get(id).sectionXml, templates.get(id).headerXml, [values], mode).sectionXml;
    const signLine = xml.slice(xml.lastIndexOf('<hp:p ', xml.indexOf('(서명 또는 인)')), xml.indexOf('</hp:p>', xml.indexOf('(서명 또는 인)')));
    assert.match(signLine, /<hp:t>김철수   <\/hp:t>/, mode);
    assert.match(signLine, /vertpos="1000" vertsize="1000" textheight="1000" baseline="850" spacing="0"/, mode);
  }
  // 이름을 적지 않으면 그 줄은 양식 그대로다.
  assert.equal(lineWith(id, sample(id, { teacherName: '' }), '서명 또는 인'), '(서명 또는 인)');
  // 학생 성명 칸이 아닌 담임 확인서의 「성명」 이름표는 건드리지 않는다.
  assert.equal(out.filter((line) => line === '성명').length, 2);

  // 가정방문을 고르면 그 줄에 적는다.
  const visited = lines(id, sample(id, { confirmMethod: 'visit' }));
  const visitRow = at(visited, /^\[\s*○\s*\] 가정방문$/);
  assert.match(visited[visitRow + 2], /^12\s*월\s+7\s*일\s+9\s*시$/);
  assert.equal(visited[visitRow + 4], '어머니');
  assert.ok(at(visited, /^\[\s+\] 전화연락$/) > visitRow);
  // 기타: 「내용」 칸에 적는다.
  const other = lines(id, sample(id, { confirmMethod: 'other', confirmOther: '문자로 확인' }));
  assert.ok(at(other, /^\[\s*○\s*\] 기\s+타$/) >= 0);
  assert.ok(other.some((line) => /^내용\s+문자로 확인$/.test(line)), other.filter((line) => line.includes('내용')).join(' / '));
  // 보호자 쪽 「없음」
  const none = lines(id, sample(id, { evidenceDoctor: false, evidenceOther: '', evidenceNone: true, teacherEvidence: [] , teacherEvidenceOther: '' }));
  assert.equal(none.filter((line) => /^\[\s*○\s*\] 없음$/.test(line)).length, 1);
});

test('아주 긴 사유: 칸에 줄을 늘릴 높이가 없는 양식(천진초 — 결석내용 칸이 한 줄)만 넘친다고 알린다', () => {
  for (const school of SCHOOLS) {
    const template = templates.get(school.id);
    const built = buildHwpx(template, [sample(school.id, { reason: LONG_REASON })], { mode: 'preview' });
    assert.deepEqual(built.overflow.map((note) => note.field), school.id === 'cheonjin-es' ? ['reason'] : [], school.name);
    assert.equal(pages(built.bytes), 1, school.name);
    // 넘치지 않은 양식은 표가 늘어나지 않는다 — 미리보기와 한글에서 줄들이 같은 자리에 있다.
    if (built.overflow.length === 0) {
      const height = (bytes) => withDoc(bytes, (doc) => JSON.parse(doc.getPageControlLayout(0)).controls.filter((control) => control.type === 'table').map((control) => Math.round(control.h)));
      assert.deepEqual(height(built.bytes), height(buildHwpx(template, [emptyValues()], { mode: 'preview' }).bytes), school.name);
    }
  }
});

test('미리보기 그림이 없는 양식에도 새 미리보기 그림을 싣는다', () => {
  const png = signaturePng(40, 20);
  for (const id of ['cheonjin-es', 'ayajin-es', 'ganseong-es']) {
    const template = templates.get(id);
    const had = template.entries.some((entry) => entry.name === 'Preview/PrvImage.png');
    const names = (options) => readZip(buildHwpx(template, [sample(id)], options).bytes).filter((entry) => entry.name === 'Preview/PrvImage.png');
    assert.equal(names({ mode: 'file', previewPng: png }).length, 1, id);
    assert.deepEqual([...names({ mode: 'file', previewPng: png })[0].data], [...png], id);
    assert.equal(names({ mode: 'file', previewPng: null }).length, 0, id);
    assert.equal(names({ mode: 'file' }).length, had ? 1 : 0, id);
  }
});
