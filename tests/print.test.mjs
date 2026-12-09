/**
 * 인쇄 전용 HTML — 신고서 한 장이 반드시 한 쪽에 찍히게 짠다.
 * (Safari 에서 한 장이 두 쪽 — 둘째 쪽은 빈 종이 — 으로 찍히던 것을 고친 모양을 지킨다.
 *  실제 쪽 수는 브라우저의 인쇄 엔진이 정하므로 여기서는 그 모양만 본다.)
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPrintHtml } from '../src/print-pdf.ts';

/** 양식의 종이 크기 — 엔진이 알려 주는 픽셀(793.7 × 1122.5)을 mm 로 바꾼 값. 297mm 에 조금 못 미친다. */
const page = (name) => ({ dataUrl: `data:image/png;base64,${name}`, widthMm: (793.7 / 96) * 25.4, heightMm: (1122.5 / 96) * 25.4 });
const rule = (html, selector) => new RegExp(`${selector.replace(/[.+]/g, '\\$&')} \\{([^}]*)\\}`).exec(html)?.[1] ?? '';

test('쪽마다 그림 한 장을 칸(.sheet)에 담는다', () => {
  const html = buildPrintHtml([page('AAAA'), page('BBBB'), page('CCCC')]);
  assert.equal(html.match(/<div class="sheet">/g).length, 3);
  assert.deepEqual([...html.matchAll(/<img src="data:image\/png;base64,(\w+)"/g)].map((m) => m[1]), ['AAAA', 'BBBB', 'CCCC']);
  // 쪽은 칸과 칸 사이에서만 넘긴다 — 마지막 칸 뒤에서 넘기면 빈 쪽이 붙는다.
  assert.match(rule(html, '.sheet + .sheet'), /break-before: page/);
  assert.doesNotMatch(html, /break-after/);
});

test('종이는 A4, 여백 없이 — 296.99mm 처럼 조금 어긋난 크기는 A4 로 맞춘다', () => {
  const html = buildPrintHtml([page('AAAA')]);
  assert.match(rule(html, '@page'), /size: 210mm 297mm;\s*margin: 0;/);
  // A4 가 아닌 종이는 그 크기 그대로.
  const b5 = buildPrintHtml([{ dataUrl: 'data:image/png;base64,AAAA', widthMm: 182, heightMm: 257 }]);
  assert.match(rule(b5, '@page'), /size: 182mm 257mm;/);
  assert.match(rule(b5, '.sheet'), /aspect-ratio: 182 \/ 256;/);
});

test('칸은 종이 폭에 맞추고 높이는 종이보다 조금 작다 — 높이가 종이와 같으면 Safari 가 빈 쪽을 끼운다', () => {
  const html = buildPrintHtml([page('AAAA')]);
  const sheet = rule(html, '.sheet');
  assert.match(sheet, /width: 100%;/);
  assert.match(sheet, /overflow: hidden;/);
  assert.match(sheet, /break-inside: avoid;/);
  const [, w, h] = /aspect-ratio: ([\d.]+) \/ ([\d.]+);/.exec(sheet);
  assert.equal(Number(w), 210);
  assert.ok(Number(h) < 297 && Number(h) >= 295, `칸의 높이 ${h}mm — 종이(297mm)보다 조금 작게, 내용이 잘리지 않을 만큼만`);
  // 그림은 칸의 폭에 맞춘다. mm 로 크기를 못박고 가운데로 모으면(예전 방식) Safari 가 3%쯤 키워 찍는다.
  assert.match(rule(html, '.sheet img'), /width: 100%;\s*height: auto;/);
  assert.doesNotMatch(html, /display: flex|align-items/);
  assert.doesNotMatch(rule(html, '.sheet img'), /mm/);
});
