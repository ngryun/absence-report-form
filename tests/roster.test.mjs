import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findByName, findByNumber, parseRoster } from '../src/roster.ts';

test('번호 이름 [보호자] 를 읽는다 — 공백·탭·쉼표 모두', () => {
  assert.deepEqual(parseRoster('1 김가은\n2\t김나래\t김보호\n3, 박다온'), [
    { number: '1', name: '김가은', guardian: '' },
    { number: '2', name: '김나래', guardian: '김보호' },
    { number: '3', name: '박다온', guardian: '' },
  ]);
});

test('번호가 없으면 이어서 매기고, 머리글 줄과 빈 줄은 건너뛴다', () => {
  const roster = parseRoster('번호\t성명\n\n김가은\n김나래\n10번 박다온\n이라온');
  assert.deepEqual(roster.map((s) => `${s.number}:${s.name}`), ['1:김가은', '2:김나래', '10:박다온', '11:이라온']);
});

test('이름 뒤 칸이 성별·생년월일이면 보호자로 보지 않는다', () => {
  assert.equal(parseRoster('1\t김가은\t여\t2017.03.02')[0].guardian, '');
  assert.equal(parseRoster('1 김가은 2017-03-02')[0].guardian, '');
});

test('같은 번호는 뒤의 줄이 이기고, 번호순으로 정렬한다', () => {
  assert.deepEqual(parseRoster('2 김나래\n1 김가은\n2 김새로').map((s) => s.name), ['김가은', '김새로']);
});

test('번호·이름으로 찾기 (동명이인은 이름으로 못 찾는다)', () => {
  const roster = parseRoster('1 김가은\n2 김나래\n3 김가은');
  assert.equal(findByNumber(roster, '02').name, '김나래');
  assert.equal(findByNumber(roster, ''), undefined);
  assert.equal(findByName(roster, '김나래').number, '2');
  assert.equal(findByName(roster, '김가은'), undefined);
});
