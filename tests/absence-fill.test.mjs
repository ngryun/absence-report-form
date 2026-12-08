import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FIELD_LABELS, displayWidth, emptyValues, fieldLabel, fillAbsenceReport, fitBlank, sectionPlainText, splitDate, templateSchoolName,
} from '../src/absence-fill.ts';
import { pngSize } from '../src/png.ts';
import { LONG_REASON, sampleValues, signatureBase64, signaturePng, template } from './helpers.mjs';

const fill = (values, mode = 'file') => fillAbsenceReport(template.sectionXml, template.headerXml, [].concat(values), mode);
const lines = (values, mode) => sectionPlainText(fill(values, mode).sectionXml).split('\n');
const templateLines = sectionPlainText(template.sectionXml).split('\n');
const lineWith = (list, needle) => {
  const found = list.find((line) => line.includes(needle));
  assert.ok(found !== undefined, `「${needle}」 줄이 있어야 한다`);
  return found;
};

test('글자 폭: 한글·기호는 2칸, 영문·숫자·공백은 1칸', () => {
  assert.equal(displayWidth('홍길동'), 6);
  assert.equal(displayWidth('3-2 A'), 5);
  assert.equal(displayWidth('○'), 2);
});

test('빈칸 맞추기: 폭을 지키고, 넘치면 값만, 비면 빈칸 그대로', () => {
  assert.equal(fitBlank('3', 5), '  3  ');
  assert.equal(fitBlank('12', 5), '  12 ');
  assert.equal(fitBlank('○', 4), ' ○ ');
  assert.equal(fitBlank('', 5), '     ');
  assert.equal(fitBlank('아주긴이름입니다', 4), '아주긴이름입니다');
  assert.equal(fitBlank('아주긴이름입니다', 4, 'center', 1), ' 아주긴이름입니다 ');
  assert.equal(fitBlank('약봉투', 12, 'left'), ' 약봉투     ');
  assert.equal(displayWidth(fitBlank('홍판서', 16, 'center', 1)), 16);
});

test('날짜 나누기', () => {
  assert.deepEqual(splitDate('2026-12-07'), { year: '2026', month: '12', day: '7' });
  assert.equal(splitDate('12/7'), null);
  assert.equal(splitDate(''), null);
});

test('양식의 모든 칸을 찾는다', () => {
  const result = fill(sampleValues());
  assert.deepEqual(result.missing, []);
  // 간성초 양식에는 「증명서류 없음」「담임의견」 칸만 없다.
  assert.deepEqual(Object.keys(FIELD_LABELS).filter((key) => !result.fields.includes(key)), ['evidenceNone', 'teacherOpinion']);
  assert.equal(templateSchoolName(template.sectionXml), '간성초등학교');
});

test('값이 없으면 양식을 한 글자도 바꾸지 않는다', () => {
  const result = fill({ ...emptyValues(), schoolName: '간성초등학교' });
  assert.equal(result.sectionXml, template.sectionXml);
  assert.equal(result.headerXml, template.headerXml);
});

test('모든 칸에 값이 들어간다', () => {
  const out = lines(sampleValues());
  assert.ok(lineWith(out, '학년').endsWith('제  3  학년  2  반  15 번'));
  assert.ok(lineWith(out, '성   명').endsWith('성   명  홍길동'));
  assert.equal(lineWith(out, '일부터'), ' 2026 년  12 월  7  일부터');
  assert.equal(lineWith(out, '일까지'), ' 2026 년  12 월  8  일까지 (        2       일간)');
  assert.ok(out.includes('감기'));
  assert.ok(!out.some((line) => line.includes('병명 또는 사유')), '안내문은 사유로 바뀐다');
  assert.match(lineWith(out, '의사진단서'), /\(  ○ \)\s*$/);
  assert.match(lineWith(out, '약봉투'), /\(     \)$/);
  assert.match(lineWith(out, '㈐'), /^㈐ 기타 \( 진료비 영수증 +\)$/);
  assert.equal(lineWith(out, '회수요청'), '회수요청(    ), 파쇄요청( ○ )');
  assert.ok(lineWith(out, '보호자').endsWith('보호자(법정대리인)     홍판서     (인)'));
  assert.equal(lineWith(out, '결석종류').trim(), '\u{F02CE} 결석종류 : 질병( ○ ), 미인정(    ), 기타(    ), 출석인정(    )');
  assert.ok(lineWith(out, '진단서, 의견서').includes('기타(    영수증   ), 없음'));
  assert.ok(lineWith(out, '전화 연락').includes('▪전화 연락 (  ○ )  ▪가정 방문 (     )'));
  assert.equal(lineWith(out, '대화자'), ' (  12 월  7 일  9 시    대화자(학생과의 관계): 어머니             )');
  assert.equal(lineWith(out, '발행기관'), '※ 증명서류 발행일: 2026년 12 월  7 일   발행기관: 속초의료원');
  assert.ok(lineWith(out, '학급 담임').includes('학급 담임     남궁연     (인)'));
  // 한 줄짜리 날짜: 첫째는 제출일, 둘째는 담임 확인일
  assert.deepEqual(out.filter((line) => /^2026년 +\d+ +월 +\d+ +일$/.test(line)), ['2026년  12 월  9  일', '2026년  12 월  9  일']);
});

test('값을 넣어도 줄 폭이 양식과 같다 — (인)·단위 글자가 제자리에 있다', () => {
  const out = lines(sampleValues());
  for (const needle of ['학년', '일부터', '일까지', '의사진단서', '㈐', '회수요청', '보호자', '결석종류', '진단서, 의견서', '전화 연락', '대화자', '학급 담임']) {
    assert.equal(displayWidth(lineWith(out, needle)), displayWidth(lineWith(templateLines, needle)), needle);
  }
});

test('제출일과 담임 확인일은 따로 들어가고 연도도 날짜를 따른다', () => {
  const out = lines(sampleValues({ submitDate: '2027-01-04', teacherDate: '2027-01-05', issueDate: '2027-01-04' }));
  assert.ok(out.includes('2027년  1  월  4  일'));
  assert.ok(out.includes('2027년  1  월  5  일'));
  assert.ok(lineWith(out, '발행기관').includes('발행일: 2027년  1 월  4 일'));
});

test('학교 이름을 바꾼다 (끝의 「장」은 한 번만)', () => {
  assert.ok(lines(sampleValues({ schoolName: '설악초등학교' })).includes('설악초등학교장 귀하'));
  assert.ok(lines(sampleValues({ schoolName: '설악초등학교장' })).includes('설악초등학교장 귀하'));
  assert.ok(lines(sampleValues({ schoolName: '' })).includes('간성초등학교장 귀하'));
});

test('확인방법 기타: 글자가 있으면 글자를, 없으면 표시 기호를 넣는다', () => {
  assert.match(lineWith(lines(sampleValues({ confirmMethod: 'other', confirmOther: '문자' })), '전화 연락'), /기타 \(  문자 \)$/);
  assert.match(lineWith(lines(sampleValues({ confirmMethod: 'other', confirmOther: '' })), '전화 연락'), /기타 \(   ○  \)$/);
  assert.match(lineWith(lines(sampleValues({ confirmMethod: 'visit' })), '전화 연락'), /전화 연락 \(     \)  ▪가정 방문 \(  ○ \)/);
});

test('표시 기호를 바꿀 수 있다', () => {
  assert.equal(lineWith(lines(sampleValues({ mark: 'V' })), '회수요청'), '회수요청(    ), 파쇄요청(  V )');
});

test('고른 낱말(하였으므로·의견서)은 굵은 밑줄 글자모양으로 바뀌고, 머리 XML 에 그 모양이 추가된다', () => {
  const result = fill(sampleValues());
  const before = Number(/<hh:charProperties itemCnt="(\d+)"/.exec(template.headerXml)[1]);
  const after = Number(/<hh:charProperties itemCnt="(\d+)"/.exec(result.headerXml)[1]);
  assert.ok(after > before, '새 글자모양이 추가된다');
  assert.equal([...result.headerXml.matchAll(/<hh:charPr id="/g)].length, after, 'itemCnt 와 실제 개수가 같다');
  for (const word of ['하였으므로', '의견서']) {
    const run = new RegExp(`<hp:run charPrIDRef="(\\d+)"><hp:t>${word}</hp:t></hp:run>`).exec(result.sectionXml);
    assert.ok(run, `${word} 이 따로 떨어진 run 이어야 한다`);
    const charPr = new RegExp(`<hh:charPr id="${run[1]}"[\\s\\S]*?</hh:charPr>`).exec(result.headerXml)[0];
    assert.match(charPr, /<hh:bold\/>/);
    assert.match(charPr, /<hh:underline type="BOTTOM"/);
  }
  // 고르지 않은 낱말은 그대로
  assert.ok(!/<hp:t>하고자<\/hp:t>/.test(result.sectionXml));
});

test('사유는 안내문의 기울임 글자모양이 아닌 보통 글자모양으로 들어간다', () => {
  const result = fill(sampleValues());
  const run = /<hp:run charPrIDRef="(\d+)"><hp:t>감기<\/hp:t><\/hp:run>/.exec(result.sectionXml);
  assert.ok(run);
  const charPr = new RegExp(`<hh:charPr id="${run[1]}"[\\s\\S]*?</hh:charPr>`).exec(result.headerXml)[0];
  assert.doesNotMatch(charPr, /<hh:italic\/>/);
});

test('XML 특수문자와 줄바꿈을 안전하게 넣는다', () => {
  const result = fill(sampleValues({ reason: '감기 & <기침>\n"심함"', guardianName: 'A&B' }));
  assert.match(result.sectionXml, /<hp:t>감기 &amp; &lt;기침&gt; "심함"<\/hp:t>/);
  assert.match(result.sectionXml, /A&amp;B/);
  assert.ok(sectionPlainText(result.sectionXml).includes('감기 & <기침> "심함"'));
});

test('한 줄에 들어가는 문단은 양식의 줄 정보를 그대로 둔다', () => {
  const result = fill(sampleValues());
  const count = (xml) => [...xml.matchAll(/<hp:linesegarray>/g)].length;
  assert.equal(count(result.sectionXml), count(template.sectionXml));
  assert.equal([...result.sectionXml.matchAll(/<hp:lineseg /g)].length, [...template.sectionXml.matchAll(/<hp:lineseg /g)].length);
});

/** 채운 결과에서 `needle` 이 든 문단의 글자 크기(1/100pt)들과 줄 정보를 뽑는다. */
function paraInfo(result, needle) {
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const para = new RegExp(`<hp:p [^>]*>(?:(?!<hp:p ).)*?${escaped}.*?</hp:p>`).exec(result.sectionXml)[0];
  const heightOf = (id) => Number(/ height="(\d+)"/.exec(new RegExp(`<hh:charPr id="${id}"[^>]*>`).exec(result.headerXml)[0])[1]);
  const run = new RegExp(`<hp:run charPrIDRef="(\\d+)"><hp:t>[^<]*${escaped}`).exec(para);
  const segs = [...para.matchAll(/<hp:lineseg textpos="(\d+)" vertpos="(\d+)" vertsize="(\d+)" textheight="(\d+)" baseline="(\d+)" spacing="(\d+)"/g)]
    .map((m) => ({ textpos: Number(m[1]), vertpos: Number(m[2]), vertsize: Number(m[3]), spacing: Number(m[6]) }));
  return { height: heightOf(run[1]), segs, hasLineseg: para.includes('<hp:linesegarray>') };
}
const fields = (notes) => notes.map((note) => note.field);

test('결석내용이 한 줄을 넘으면 글자를 줄여 한 줄에 넣는다 (11pt → 10pt → 9pt)', () => {
  for (const [count, height] of [[28, 1100], [29, 1000], [31, 1000], [32, 900], [35, 900]]) {
    for (const mode of ['preview', 'file']) {
      const result = fill(sampleValues({ reason: '가'.repeat(count) }), mode);
      const info = paraInfo(result, '가가');
      assert.equal(info.height, height, `${count}자 ${mode}`);
      // 한 줄 — 줄 높이도 글자 크기를 따라 줄어든다.
      assert.deepEqual(info.segs.map((seg) => seg.vertsize), [height], `${count}자 ${mode}`);
      assert.deepEqual(fields(result.shrunk), height === 1100 ? [] : ['reason']);
      assert.deepEqual(result.overflow, []);
    }
  }
});

test('더 길면 칸 높이가 허락하는 두 줄까지 쓴다 — 미리보기용은 줄 정보를 계산해 적고, 파일용은 빼서 한글이 계산하게 한다', () => {
  const preview = fill(sampleValues({ reason: LONG_REASON }), 'preview');
  const info = paraInfo(preview, '독감');
  assert.equal(info.height, 1000, '10pt');
  assert.equal(info.segs.length, 2, '두 줄');
  assert.deepEqual([info.segs[0].textpos, info.segs[0].vertpos], [0, 0]);
  assert.equal(info.segs[1].vertpos, 1000 + 600, '둘째 줄은 줄 높이(1000) + 줄 간격(160% → 600) 아래');
  // 낱말(어절) 단위로 넘긴다 — 둘째 줄은 낱말의 첫 글자에서 시작한다.
  assert.equal(LONG_REASON[info.segs[1].textpos - 1], ' ');
  // 두 줄의 높이(둘째 줄의 끝까지 — 한글은 마지막 줄 아래의 줄 간격을 칸 높이에 넣지 않는다)가 칸 안이다: 칸 3080 − 여백 282.
  assert.ok((1000 + 600) + 1000 <= 3080 - 282);
  // 11pt 그대로면 두 줄이 칸을 넘는다.
  assert.ok((1100 + 660) + 1100 > 3080 - 282);
  assert.deepEqual(preview.overflow, []);

  const file = fill(sampleValues({ reason: LONG_REASON }), 'file');
  assert.equal(paraInfo(file, '독감').hasLineseg, false);
  assert.equal(paraInfo(file, '독감').height, 1000);
});

test('두 줄에도 안 들어가면 더 줄이고(7.5pt), 그래도 넘치면 알린다', () => {
  const small = fill(sampleValues({ reason: '가'.repeat(76) }), 'preview');
  assert.equal(paraInfo(small, '가가').height, 750);
  assert.equal(paraInfo(small, '가가').segs.length, 2);
  assert.deepEqual(small.overflow, []);

  const over = fill([sampleValues(), sampleValues({ reason: `${LONG_REASON} `.repeat(3) })], 'preview');
  assert.deepEqual(over.overflow, [{ record: 1, field: 'reason' }]);
  assert.ok(FIELD_LABELS.reason);
});

test('담임 확인 칸은 남는 높이가 한 줄뿐이다 — 긴 발행기관은 줄을 넘기고, 또 긴 글이 오면 줄이거나 알린다', () => {
  // 조금 긴 이름은 글자를 줄여 한 줄에
  const fitted = fill(sampleValues({ issuer: '연세소아과의원' }), 'preview');
  assert.equal(paraInfo(fitted, '발행기관').segs.length, 1);
  assert.deepEqual(fields(fitted.shrunk), ['issue']);
  // 더 길면 칸 안에서 한 줄 더 쓴다 (원래 크기 그대로)
  const wrapped = fill(sampleValues({ issuer: '강원대학교병원 소아청소년과' }), 'preview');
  assert.equal(paraInfo(wrapped, '발행기관').segs.length, 2);
  assert.deepEqual(wrapped.shrunk, []);
  assert.deepEqual(wrapped.overflow, []);
  // 줄을 넘긴 문단은 왼쪽 정렬 문단모양으로 바꾼다 (양쪽 정렬이면 앞줄 띄어쓰기가 벌어진다) — 다른 문단은 그대로.
  const paraPrOf = (result) => /<hp:p [^>]*paraPrIDRef="(\d+)"[^>]*><hp:run charPrIDRef="\d+"><hp:t>※ 증명서류/.exec(result.sectionXml)[1];
  const alignOf = (result, id) => new RegExp(`<hh:paraPr id="${id}"[^>]*><hh:align horizontal="([A-Z_]+)"`).exec(result.headerXml)[1];
  assert.equal(alignOf(fitted, paraPrOf(fitted)), 'JUSTIFY');
  assert.equal(alignOf(wrapped, paraPrOf(wrapped)), 'LEFT');
  const count = (xml) => Number(/<hh:paraProperties itemCnt="(\d+)"/.exec(xml)[1]);
  assert.equal(count(wrapped.headerXml), count(template.headerXml) + 1);
  assert.equal([...wrapped.headerXml.matchAll(/<hh:paraPr id="/g)].length, count(wrapped.headerXml));
  // 같은 칸에서 두 군데가 줄을 넘길 수는 없다
  const both = fill(sampleValues({ issuer: '강원대학교병원 소아청소년과', confirmPerson: '어머니와 아버지 그리고 할머니 할아버지 모두 함께' }), 'preview');
  assert.deepEqual(fields(both.overflow), ['issue']);
});

test('긴 이름은 앞의 자리 맞춤 공백을 덜어 (인) 이 제자리에 있게 한다', () => {
  for (const over of [{ guardianName: 'Nguyen Thi Thanh Huong' }, { teacherName: 'Alexander Maximilian Kim' }]) {
    const result = fill(sampleValues(over));
    const out = sectionPlainText(result.sectionXml).split('\n');
    const needle = over.guardianName ? '보호자' : '학급 담임';
    assert.equal(displayWidth(lineWith(out, needle)), displayWidth(lineWith(templateLines, needle)), needle);
    assert.ok(lineWith(out, needle).includes(` ${Object.values(over)[0]} (인)`));
    assert.deepEqual(result.overflow, []);
    assert.deepEqual(result.shrunk, []);
  }
});

test('여러 장: 한 장씩 쪽을 나누고 구역 설정은 첫 장에만 둔다', () => {
  const result = fill([sampleValues(), sampleValues({ number: '16', studentName: '김철수' }), sampleValues({ number: '17', studentName: '이영희' })]);
  assert.equal([...result.sectionXml.matchAll(/<hp:secPr /g)].length, 1);
  assert.equal([...result.sectionXml.matchAll(/pageBreak="1"/g)].length, 2);
  const text = sectionPlainText(result.sectionXml);
  for (const name of ['홍길동', '김철수', '이영희']) assert.ok(text.includes(`성   명  ${name}`), name);
  const ids = [...result.sectionXml.matchAll(/<hp:tbl id="(\d+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length, '표 id 가 겹치지 않는다');
  assert.deepEqual(result.missing, []);
});

test('PNG 크기를 읽는다 — PNG 가 아니면 null', () => {
  assert.deepEqual(pngSize(signaturePng(300, 120)), { width: 300, height: 120 });
  assert.equal(pngSize(new Uint8Array(40)), null);
  assert.equal(pngSize(new TextEncoder().encode('<svg onload="alert(1)"></svg>'.padEnd(40))), null);
});

const pictures = (xml) => [...xml.matchAll(/<hp:pic [\s\S]*?<\/hp:pic>/g)].map((m) => m[0]);
const attr = (xml, name) => Number(new RegExp(` ${name}="(-?\\d+)"`).exec(xml)[1]);

test('보호자 서명 그림: 「(인)」 자리에 줄 높이를 건드리지 않는 뜬 그림으로 얹는다', () => {
  const plain = fill(sampleValues());
  assert.deepEqual(plain.images, []);
  assert.equal(pictures(plain.sectionXml).length, 0);

  const signed = fill(sampleValues({ guardianSign: signatureBase64(300, 120) }));
  assert.deepEqual(signed.missing, []);
  assert.equal(signed.images.length, 1);
  assert.equal(signed.images[0].id, 'image1');
  assert.deepEqual(pngSize(signed.images[0].data), { width: 300, height: 120 });
  const [picture] = pictures(signed.sectionXml);
  assert.ok(picture.includes('binaryItemIDRef="image1"'));
  assert.ok(picture.includes('textWrap="IN_FRONT_OF_TEXT"') && picture.includes('treatAsChar="0"') && picture.includes('vertRelTo="PAPER"'));
  // 바깥 표 바로 뒤, 같은 문단 안에 둔다 (표 안에 넣으면 줄이 늘어나 다음 쪽으로 밀린다)
  assert.ok(signed.sectionXml.includes('</hp:tbl><hp:pic '));
  assert.equal(signed.sectionXml.lastIndexOf('</hp:tbl>') < signed.sectionXml.indexOf('<hp:pic '), true);
  // 상자(7000 × 2400) 안에 비율을 지켜 넣고, 보호자 줄(종이 위에서 47760, 높이 1100)의 세로 가운데 · 줄 오른쪽 끝에 맞춘다
  const size = /<hp:sz width="(\d+)" widthRelTo="ABSOLUTE" height="(\d+)"/.exec(picture);
  assert.deepEqual([Number(size[1]), Number(size[2])], [6000, 2400]);
  assert.equal(attr(picture, 'vertOffset'), 47760 + (1100 - 2400) / 2);
  assert.equal(attr(picture, 'horzOffset') + 6000, 7596 + 43452 - 150);
  // 이름은 그림에 가리지 않게 빈칸 왼쪽에 붙고, 줄 폭은 그대로다
  const line = lineWith(sectionPlainText(signed.sectionXml).split('\n'), '보호자');
  assert.ok(line.includes('보호자(법정대리인) 홍판서 '), line);
  assert.equal(displayWidth(line), displayWidth(lineWith(templateLines, '보호자')));
  // 서명 말고는 서명 없는 것과 같다 — 다른 칸을 건드리지 않는다
  const sameButSign = (xml) => xml.replace(/<hp:pic [\s\S]*?<\/hp:pic>/g, '').split('\n').join('');
  assert.equal(sectionPlainText(sameButSign(signed.sectionXml)).replace(line, ''), sectionPlainText(plain.sectionXml).replace(lineWith(sectionPlainText(plain.sectionXml).split('\n'), '보호자'), ''));
});

test('보호자 서명 그림: 가로로 긴 서명은 폭에, 세로로 긴 서명은 높이에 맞춘다', () => {
  const sizeOf = (width, height) => {
    const [picture] = pictures(fill(sampleValues({ guardianSign: signatureBase64(width, height) })).sectionXml);
    const size = /<hp:sz width="(\d+)" widthRelTo="ABSOLUTE" height="(\d+)"/.exec(picture);
    return [Number(size[1]), Number(size[2])];
  };
  assert.deepEqual(sizeOf(600, 100), [7000, 1167]);
  assert.deepEqual(sizeOf(100, 200), [1200, 2400]);
});

test('보호자 서명 그림: 그림이 아닌 값은 넣지 않고 알린다', () => {
  for (const bad of ['서명', 'AAAA', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString('base64')]) {
    const result = fill(sampleValues({ guardianSign: bad }));
    assert.equal(pictures(result.sectionXml).length, 0);
    assert.deepEqual(result.images, []);
    assert.deepEqual(result.missing, ['guardianSign']);
    assert.equal(fieldLabel('guardianSign'), '보호자 서명 그림');
  }
});

test('보호자 서명 그림: 여러 장이면 장마다 제 그림을 가리킨다', () => {
  const result = fill([
    sampleValues({ guardianSign: signatureBase64(300, 120) }),
    sampleValues({ number: '16', studentName: '김철수' }),
    sampleValues({ number: '17', studentName: '이영희', guardianSign: signatureBase64(200, 100) }),
  ]);
  const found = pictures(result.sectionXml);
  assert.deepEqual(result.images.map((image) => image.id), ['image1', 'image2']);
  assert.deepEqual(found.map((xml) => /binaryItemIDRef="(\w+)"/.exec(xml)[1]), ['image1', 'image2']);
  assert.equal(new Set(found.map((xml) => attr(xml, 'id'))).size, 2);
  assert.equal(new Set(found.map((xml) => attr(xml, 'instid'))).size, 2);
  // 세 번째 장의 그림은 세 번째 장(두 번째 쪽 나눔 뒤)에 있다
  assert.ok(result.sectionXml.indexOf(found[1]) > result.sectionXml.lastIndexOf('pageBreak="1"'));
  assert.deepEqual(result.missing, []);
});

test('눌러 고칠 자리: 채운 뒤의 글자에서 칸마다 제자리를 가리킨다', () => {
  const { spots } = fill(sampleValues());
  const at = Object.fromEntries(spots.map((spot) => [spot.key, spot.text.slice(spot.start, spot.end)]));
  assert.equal(new Set(spots.map((spot) => spot.key)).size, spots.length, '자리 이름은 겹치지 않는다');
  assert.equal(at.grade, '제  3  학년');
  assert.equal(at.classNo.trim(), '2  반');
  assert.equal(at.number.trim(), '15 번');
  assert.match(at.studentName, /^성\s+명\s+홍길동$/);
  assert.equal(at['timing:before'], '하고자');
  assert.equal(at['timing:after'], '하였으므로');
  assert.match(at.startDate, /^2026 년\s+12 월\s+7\s+일부터$/);
  assert.match(at.endDate.trim(), /^2026 년\s+12 월\s+8\s+일까지$/);
  assert.match(at.days, /^\(\s+2\s+일간\)$/);
  assert.equal(at.reason, '감기');
  assert.match(at.evidenceDoctor, /^㈎ 의사진단서.*\(\s+○\s+\)$/);
  assert.match(at.evidencePharmacy, /^㈏ 병원처방전 또는 약봉투 \(\s+\)$/);
  assert.match(at.evidenceOther, /^㈐ 기타 \( 진료비 영수증\s+\)$/);
  assert.match(at['disposal:return'], /^회수요청\(\s+\)$/);
  assert.match(at['disposal:shred'], /^파쇄요청\(\s*○\s*\)$/);
  assert.match(at.submitDate, /^2026년\s+12 월\s+9\s+일$/);
  assert.match(at.guardianName, /^보호자\(법정대리인\)\s+홍판서\s+$/);
  assert.equal(at.schoolName, '간성초등학교장 귀하');
  assert.match(at['absenceType:illness'], /^질병\(\s*○\s*\)$/);
  assert.match(at['absenceType:excused'], /^출석인정\(\s+\)$/);
  for (const word of ['진단서', '의견서', '처방전', '없음']) assert.equal(at[`teacherEvidence:${word}`], word);
  assert.match(at.teacherEvidenceOther, /^기타\(\s+영수증\s+\)$/);
  assert.match(at['confirmMethod:phone'], /^전화 연락 \(\s+○\s+\)$/);
  assert.match(at['confirmMethod:other'], /^기타 \(\s+\)$/);
  assert.match(at.confirmDate.trim(), /^12 월\s+7 일$/);
  assert.equal(at.confirmHour.trim(), '9 시');
  assert.match(at.confirmPerson, /^대화자\(학생과의 관계\): 어머니\s+$/);
  assert.match(at.issueDate, /^증명서류 발행일: 2026년 12 월\s+7 일$/);
  assert.equal(at.issuer, '발행기관: 속초의료원');
  assert.match(at.teacherDate, /^2026년\s+12 월\s+9\s+일$/);
  assert.match(at.teacherName, /^학급 담임\s+남궁연\s+$/);
});

test('눌러 고칠 자리: 빈 양식에도 모든 칸이 있고, 여러 장이면 장마다 따로 센다', () => {
  const keys = (record, list) => list.filter((spot) => spot.record === record).map((spot) => spot.key);
  const filled = fill(sampleValues()).spots;
  const blank = fill(emptyValues()).spots;
  assert.deepEqual(keys(0, blank), keys(0, filled));
  const issuer = blank.find((spot) => spot.key === 'issuer');
  assert.equal(issuer.text.slice(issuer.start, issuer.end).trim(), '발행기관:');
  const two = fill([sampleValues(), emptyValues()]).spots;
  assert.deepEqual(keys(1, two), keys(0, filled));
  // 같은 문단의 자리끼리는 문단 순번이 같고, 장이 바뀌면 다시 0부터 센다.
  const paraOf = (record, key) => two.find((spot) => spot.record === record && spot.key === key).para;
  assert.equal(paraOf(0, 'grade'), paraOf(0, 'number'));
  assert.equal(paraOf(1, 'grade'), 0);
  assert.notEqual(paraOf(1, 'submitDate'), paraOf(1, 'teacherDate'));
});

test('찾는 칸 목록에 이름이 모두 있다', () => {
  for (const key of ['student', 'name', 'reason', 'teacher']) assert.ok(FIELD_LABELS[key]);
});
