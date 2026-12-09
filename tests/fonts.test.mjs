/**
 * 미리보기 글꼴 — 양식이 실제로 쓰는 글꼴만 골라 받는다 (첫 화면에 받는 양을 줄이려는 것).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { openTemplate } from '../src/absence-document.ts';
import { fontFilesFor, webFontsFor } from '../src/fonts.ts';
import { SCHOOLS, templatePath } from '../src/schools.ts';
import { templateFontFaces } from '../src/template-fonts.ts';

const open = (id) => openTemplate(new Uint8Array(readFileSync(new URL(`../public/${templatePath(id)}`, import.meta.url))));
const facesOf = (id) => { const template = open(id); return templateFontFaces(template.headerXml, template.sectionXml); };

test('양식의 XML 에서 본문이 쓰는 글꼴만 고른다 — 이름만 적혀 있고 쓰지 않는 글꼴은 뺀다', () => {
  const header = `<hh:head><hh:fontfaces>
    <hh:fontface lang="HANGUL" fontCnt="3"><hh:font id="0" face="굴림체" type="TTF"/><hh:font id="1" face="함초롬바탕" type="TTF"/><hh:font id="2" face="궁서" type="TTF"/></hh:fontface>
    <hh:fontface lang="LATIN" fontCnt="2"><hh:font id="0" face="Times New Roman" type="TTF"/><hh:font id="1" face="굴림체" type="TTF"/></hh:fontface>
  </hh:fontfaces><hh:charProperties>
    <hh:charPr id="0" height="1000"><hh:fontRef hangul="1" latin="0"/></hh:charPr>
    <hh:charPr id="1" height="1000"><hh:fontRef hangul="0" latin="1"/></hh:charPr>
    <hh:charPr id="2" height="1000"><hh:fontRef hangul="2" latin="0"/></hh:charPr>
  </hh:charProperties></hh:head>`;
  const section = '<hs:sec><hp:p><hp:run charPrIDRef="1"><hp:t>결석신고서</hp:t></hp:run></hp:p></hs:sec>';
  assert.deepEqual(templateFontFaces(header, section), ['굴림체']);
  // 한글 자리와 영문 자리의 글꼴이 다르면 둘 다.
  assert.deepEqual(templateFontFaces(header, section.replace('"1"', '"0"')).sort(), ['Times New Roman', '함초롬바탕']);
  assert.deepEqual(templateFontFaces(header, '<hs:sec/>'), []);
  assert.deepEqual(templateFontFaces('', section), []);
});

test('표에 없는 글꼴은 엔진이 대신 쓰는 글꼴로 — 명조류는 바탕, 그 밖은 맑은 고딕', () => {
  assert.deepEqual(webFontsFor(['굴림체', '돋움']), ['굴림체', '돋움']);
  assert.deepEqual(webFontsFor(['휴먼명조', '한컴 윤고딕 230', 'Times New Roman', '굴림체', '굴림체']), ['바탕', '맑은 고딕', '굴림체']);
  assert.deepEqual(webFontsFor([]), []);
  // 여러 이름이 한 파일을 가리키면 한 번만 받는다.
  assert.deepEqual(fontFilesFor(['돋움', '굴림', '함초롬돋움']), ['/fonts/NotoSansKR-Regular.woff2']);
  assert.deepEqual(fontFilesFor(['없는 글꼴']), []);
});

/**
 * 엔진이 미리보기를 그릴 때 실제로 고르는 글꼴 — 브라우저에서 학교마다 신고서를 채워 그리며
 * 캔버스에 지정되는 글꼴을 받아 적은 것이다 (2026-12-09, @rhwp/core 0.9.2).
 * 휴먼명조는 바탕으로, 한컴 윤고딕은 맑은 고딕으로 대신 그린다.
 */
const DRAWN = {
  'ganseong-es': ['굴림체'],
  'geoseong-es': ['바탕', '굴림체', '돋움'],
  'goseong-ms': ['HY헤드라인M', '굴림체', '맑은 고딕', '바탕'],
  'ayajin-es': ['맑은 고딕', '돋움'],
  'inheung-es': ['굴림체', '맑은 고딕', '돋움'],
  'cheonjin-es': ['함초롬돋움', '굴림체'],
};

test('학교마다: 엔진이 그릴 때 쓰는 글꼴은 모두 미리 받고, 쓰지 않는 글꼴 파일은 받지 않는다', () => {
  for (const school of SCHOOLS) {
    const files = fontFilesFor(webFontsFor(facesOf(school.id)));
    assert.ok(files.length > 0, `${school.name}: 받을 글꼴이 하나는 있다`);
    // 받아 적어 둔 학교는 그 글꼴이 다 들어 있는지 본다. (새로 더한 학교는 적지 않아도 된다 —
    // 미리 받지 못한 글꼴은 그릴 때 받아 다시 그린다. 처음 한 번 조금 늦을 뿐이다.)
    for (const file of fontFilesFor(DRAWN[school.id] ?? [])) assert.ok(files.includes(file), `${school.name}: ${file} 를 미리 받는다`);
    if (!DRAWN[school.id]) continue;
    // 예전에는 학교와 상관없이 다섯 파일(4.8MB)을 늘 받았다.
    assert.ok(files.length <= 4, `${school.name}: 글꼴 파일 ${files.length}개 — ${files.join(', ')}`);
    assert.ok(!files.includes('/fonts/NotoSerifKR-Bold.woff2'), `${school.name}: 굵은 명조는 쓰지 않는다`);
  }
  assert.deepEqual(fontFilesFor(webFontsFor(facesOf('inheung-es'))).sort(), ['/fonts/D2Coding-Regular.woff2', '/fonts/NotoSansKR-Regular.woff2', '/fonts/Pretendard-Regular.woff2']);
});
