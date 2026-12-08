/**
 * 만든 HWPX 를 실제 엔진(@rhwp/core — 미리보기·인쇄에 쓰는 것)으로 열어 본다.
 * 양식이 한 쪽에 꽉 차 있어, 값을 넣다가 줄 높이가 조금만 달라져도 두 쪽으로 넘어간다 — 쪽 수를 지킨다.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { initSync, HwpDocument } from '@rhwp/core';
import { buildHwpx } from '../src/absence-document.ts';
import { emptyValues } from '../src/absence-fill.ts';
import { readZip } from '../src/hwpx-zip.ts';
import { LONG_REASON, sampleValues, signatureBase64, signaturePng, template, templateBytes } from './helpers.mjs';

initSync({ module: readFileSync(new URL('../node_modules/@rhwp/core/rhwp_bg.wasm', import.meta.url)) });
// 엔진이 글자 폭을 물어볼 때 쓰는 함수 — 브라우저에서는 캔버스로 재고, 여기서는 고정폭(한글 1em, 영문 0.5em)으로 답한다.
globalThis.measureTextWidth ??= (font, text) => {
  const px = Number(/([\d.]+)px/.exec(font)?.[1] ?? 10);
  let width = 0;
  for (const ch of text) width += ch.codePointAt(0) < 0x80 ? px / 2 : px;
  return width;
};

const pages = (bytes) => {
  const doc = new HwpDocument(bytes);
  try { return doc.pageCount(); } finally { doc.free(); }
};

test('양식 원본은 한 쪽이다', () => {
  assert.equal(pages(templateBytes), 1);
});

/**
 * 미리보기·웹 인쇄가 한글과 같은 자리에 그려지는지 본다 — 엔진이 그린 표의 높이를,
 * 양식에 한글이 적어 둔 줄 위치(lineseg)로 계산한 값과 견준다.
 * (@rhwp/core 0.8 까지는 표의 바깥 여백과 큰 칸의 세로 가운데 맞춤을 빼먹어,
 *  아래쪽 「담임교사 확인서」가 한글보다 7~9mm 위로 붙어 그려졌다. 0.9 부터 맞는다.)
 */
test('엔진이 표를 한글과 같은 높이에 그린다', () => {
  const doc = new HwpDocument(templateBytes);
  try {
    const [outer, approval, main, teacherBox] = JSON.parse(doc.getPageControlLayout(0)).controls;
    const fromTop = (control) => Math.round((control.y - outer.y) * 75); // px(96dpi) → HWPUNIT
    const near = (actual, expected) => assert.ok(Math.abs(actual - expected) <= 40, `${actual} ≠ ${expected} (0.5mm 넘게 어긋남)`);
    // 위 칸: 칸 여백 141 + 표가 든 줄의 위치 + 표 바깥 여백 283
    near(fromTop(approval), 141 + 5280 + 283);
    near(fromTop(main), 141 + 17168 + 283);
    // 아래 칸: 위 칸 높이(내용 45794 + 여백 282) + 칸 여백 141 + 세로 가운데 맞춤 (27569 − 282 − 23012) / 2 + 줄 위치 4892 + 283
    near(fromTop(teacherBox), 46076 + 141 + 2137 + 4892 + 283);
  } finally {
    doc.free();
  }
});

for (const mode of ['preview', 'file']) {
  test(`채운 신고서도 한 쪽이다 (${mode})`, () => {
    assert.equal(pages(buildHwpx(template, [emptyValues()], { mode }).bytes), 1);
    assert.equal(pages(buildHwpx(template, [sampleValues()], { mode }).bytes), 1);
    assert.equal(pages(buildHwpx(template, [sampleValues({ reason: LONG_REASON, issuer: '강원대학교병원 소아청소년과' })], { mode }).bytes), 1);
  });

  test(`여러 장은 장 수만큼 쪽이 된다 (${mode})`, () => {
    const records = [sampleValues(), sampleValues({ number: '16', studentName: '김철수' }), sampleValues({ number: '17', studentName: '이영희' })];
    assert.equal(pages(buildHwpx(template, records, { mode }).bytes), 3);
  });
}

for (const mode of ['preview', 'file']) {
  test(`보호자 서명을 넣어도 한 쪽이고, 엔진이 그림을 「(인)」 자리에 그린다 (${mode})`, () => {
    const sign = signatureBase64(300, 120);
    const records = [sampleValues({ guardianSign: sign }), sampleValues({ number: '16', studentName: '김철수' }), sampleValues({ number: '17', studentName: '이영희', guardianSign: sign })];
    const built = buildHwpx(template, records, { mode });
    assert.deepEqual(built.missing, []);
    const doc = new HwpDocument(built.bytes);
    try {
      assert.equal(doc.pageCount(), 3);
      const imagesOn = (page) => JSON.parse(doc.getPageControlLayout(page)).controls.filter((control) => control.type === 'image');
      assert.deepEqual([0, 1, 2].map((page) => imagesOn(page).length), [1, 0, 1]);
      for (const page of [0, 2]) {
        const [image] = imagesOn(page);
        const near = (actual, expected) => assert.ok(Math.abs(actual * 75 - expected) <= 40, `${Math.round(actual * 75)} ≠ ${expected}`);
        near(image.w, 6000);
        near(image.h, 2400);
        near(image.x + image.w, 7596 + 43452 - 150); // 보호자 줄의 오른쪽 끝
        near(image.y + image.h / 2, 47760 + 550); // 보호자 줄의 세로 가운데
      }
    } finally {
      doc.free();
    }
  });
}

test('서명 그림은 BinData/ 에 싣고 꾸러미 목록(content.hpf)에 올린다', () => {
  const plain = readZip(buildHwpx(template, [sampleValues()], { mode: 'file' }).bytes);
  assert.equal(plain.some((entry) => entry.name.startsWith('BinData/')), false);
  const entries = readZip(buildHwpx(template, [sampleValues({ guardianSign: signatureBase64(300, 120) })], { mode: 'file' }).bytes);
  assert.equal(entries[0].name, 'mimetype');
  assert.deepEqual(entries.find((entry) => entry.name === 'BinData/image1.png').data, signaturePng(300, 120));
  const manifest = new TextDecoder().decode(entries.find((entry) => entry.name === 'Contents/content.hpf').data);
  assert.ok(manifest.includes('<opf:item id="image1" href="BinData/image1.png" media-type="image/png" isEmbeded="1"/></opf:manifest>'));
});

test('파일용은 압축하고, 미리보기 그림을 바꾸거나 뺄 수 있다', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  const withPng = readZip(buildHwpx(template, [sampleValues()], { previewPng: png }).bytes);
  assert.deepEqual(withPng.find((e) => e.name === 'Preview/PrvImage.png').data, png);
  const without = readZip(buildHwpx(template, [sampleValues()], { previewPng: null }).bytes);
  assert.equal(without.find((e) => e.name === 'Preview/PrvImage.png'), undefined);
  const text = new TextDecoder().decode(without.find((e) => e.name === 'Preview/PrvText.txt').data);
  assert.ok(text.includes('홍길동'));
  const file = buildHwpx(template, [sampleValues()], { mode: 'file' }).bytes;
  const preview = buildHwpx(template, [sampleValues()], { mode: 'preview' }).bytes;
  assert.ok(file.length < preview.length / 1.5, '파일용이 미리보기용보다 훨씬 작다');
});
