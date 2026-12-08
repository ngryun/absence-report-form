import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crc32, readZip, textToBytes, writeZip } from '../src/hwpx-zip.ts';
import { templateBytes } from './helpers.mjs';

test('CRC-32', () => {
  assert.equal(crc32(textToBytes('123456789')), 0xcbf43926);
  assert.equal(crc32(new Uint8Array()), 0);
});

test('양식 HWPX 를 읽는다', () => {
  const entries = readZip(templateBytes);
  assert.equal(entries[0].name, 'mimetype');
  assert.equal(new TextDecoder().decode(entries[0].data), 'application/hwp+zip');
  assert.ok(entries.some((e) => e.name === 'Contents/section0.xml'));
  assert.ok(entries.some((e) => e.name === 'Contents/header.xml'));
});

for (const compress of [true, false]) {
  test(`쓰고 다시 읽으면 내용이 같다 (compress=${compress})`, () => {
    const entries = readZip(templateBytes);
    const again = readZip(writeZip(entries, { compress }));
    assert.deepEqual(again.map((e) => e.name), entries.map((e) => e.name));
    for (const [i, entry] of entries.entries()) assert.deepEqual(again[i].data, entry.data, entry.name);
    // mimetype 은 맨 앞에 무압축으로, 원본이 무압축이던 항목은 그대로 무압축으로
    assert.equal(again[0].stored, true);
    if (compress) assert.deepEqual(again.map((e) => e.stored), entries.map((e) => e.stored));
  });
}

test('mimetype 이 뒤에 있어도 맨 앞으로 보낸다', () => {
  const zip = writeZip([{ name: 'a.txt', data: textToBytes('a') }, { name: 'mimetype', data: textToBytes('application/hwp+zip') }]);
  assert.deepEqual(readZip(zip).map((e) => e.name), ['mimetype', 'a.txt']);
  // 로컬 헤더(30바이트) 바로 뒤에 이름과 내용이 무압축으로 온다
  assert.equal(new TextDecoder().decode(zip.subarray(30, 38)), 'mimetype');
  assert.equal(new TextDecoder().decode(zip.subarray(38, 57)), 'application/hwp+zip');
});

test('ZIP 이 아니면 알려 준다', () => {
  assert.throws(() => readZip(textToBytes('<!DOCTYPE html>')), /HWPX/);
});
