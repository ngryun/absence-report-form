/**
 * 보호자 서명 요청 — 링크에 내용 담기, 서명 암호화, 보관소(Firestore REST) 요청, 교사 쪽 요청 목록.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildSignLink, contentMark, decodeReport, encodeReport, fromBase64Url, newSecret, openSignature, parseSignLink,
  buildReportLink, pickShared, prepareReport, sameContent, sealSignature, signatureId, toBase64Url,
} from '../src/sign-link.ts';
import { loadSignature, saveSignature, signingConfigured, sweepExpired } from '../src/sign-server.ts';
import {
  daysLeft, normalizeRequests, orderRequests, requestState, requestTitle, serializeRequests, signedRequestFor, waitingRequestFor,
} from '../src/sign-requests.ts';
import { LONG_REASON, sampleValues, signatureBase64 } from './helpers.mjs';

const PAGE = 'https://example.test/absence-report-form/sign.html';
const DAY = 86_400_000;

test('학부모에게 보여 줄 내용만 고른다 — 담임 확인 칸과 서명 그림은 링크에 넣지 않는다', () => {
  const shared = pickShared(sampleValues({ guardianSign: signatureBase64() }));
  assert.deepEqual(Object.keys(shared).sort(), [
    'absenceType', 'classNo', 'days', 'disposal', 'endDate', 'evidenceDoctor', 'evidenceNone', 'evidenceOther', 'evidencePharmacy', 'grade', 'guardianName',
    'number', 'reason', 'schoolName', 'startDate', 'studentName', 'submitDate', 'timing',
  ]);
  assert.equal(shared.studentName, '홍길동');
  assert.equal(shared.evidenceDoctor, true);
  // 결석 종류는 담임이 적는 칸이다 — 보호자가 고르는 양식(고성중 등)에서만 보낸다.
  assert.equal(sampleValues().absenceType, 'illness');
  assert.equal(shared.absenceType, '');
  assert.equal(pickShared(sampleValues(), { absenceType: true }).absenceType, 'illness');
  assert.equal(pickShared(sampleValues({ absenceType: 'nonsense' }), { absenceType: true }).absenceType, '');
});

test('새 칸이 없는 내용은 예전과 글자 하나 다르지 않은 링크가 되고, 예전 링크도 그대로 읽는다', async () => {
  const { deflateRawSync } = await import('node:zlib');
  const pack = (list) => toBase64Url(new Uint8Array(deflateRawSync(Buffer.from(JSON.stringify(list)))));
  const old = ['간성초등학교', '3', '2', '15', '홍길동', 'after', '2026-12-07', '2026-12-08', '2', '감기', '진료비 영수증', 'shred', '2026-12-09', '홍판서', 1];
  // 예전 링크(값 15개)를 풀었다가 다시 싸면 같은 글자다 — 보낸 서명 요청과 받은 서명이 그대로 맞는다.
  const report = decodeReport(pack(old));
  assert.equal(report.absenceType, '');
  assert.equal(report.evidenceNone, false);
  assert.equal(encodeReport(report), encodeReport(pickShared(sampleValues())));
  assert.deepEqual(JSON.parse(new TextDecoder().decode((await import('pako')).inflateRaw(fromBase64Url(encodeReport(report))))), old);
  // 새 칸: 「없음」은 표시 값의 셋째 비트, 결석 종류는 끝에 덧붙인다.
  const fresh = pickShared(sampleValues({ evidenceDoctor: false, evidenceNone: true, absenceType: 'excused' }), { absenceType: true });
  const back = decodeReport(encodeReport(fresh));
  assert.deepEqual(back, fresh);
  assert.equal(back.evidenceNone, true);
  assert.equal(back.absenceType, 'excused');
  assert.equal(sameContent(back, { ...back, absenceType: 'illness' }), false);
  assert.equal(sameContent(back, { ...back, evidenceNone: false }), false);
  assert.equal(decodeReport(pack([...old, 'illness'])).absenceType, 'illness');
  assert.equal(decodeReport(pack([...old, ''])), null, '끝에 빈 값을 붙인 링크');
  assert.equal(decodeReport(pack([...old, 'maybe'])), null, '모르는 결석 종류');
  assert.equal(decodeReport(pack([...old, 'illness', 'x'])), null, '값의 개수');
  assert.equal(decodeReport(pack([...old.slice(0, 14), 8])), null, '모르는 표시 값');
});

test('내용을 링크에 담았다가 그대로 꺼낸다', () => {
  for (const values of [sampleValues(), sampleValues({ reason: LONG_REASON, evidenceDoctor: false, evidencePharmacy: true, timing: 'before', disposal: 'return' }), sampleValues({ timing: '', disposal: '', endDate: '', guardianName: '' })]) {
    const shared = pickShared(values);
    const secret = newSecret();
    const link = buildSignLink(`${PAGE}?x=1#old`, secret, shared);
    assert.ok(link.startsWith(`${PAGE}#1.${secret}.`), link);
    const parsed = parseSignLink(new URL(link).hash);
    assert.deepEqual(parsed.report, shared);
    assert.equal(parsed.secret, secret);
    assert.equal(parsed.payload, encodeReport(shared));
    assert.ok(link.length < 700, `링크가 너무 길다 (${link.length}자)`);
  }
});

test('신고서 내용은 주소의 # 뒤에만 있다 — 서버로 가는 부분(경로·?)에는 없다', () => {
  const url = new URL(buildSignLink(PAGE, newSecret(), pickShared(sampleValues())));
  assert.equal(url.search, '');
  assert.equal(url.pathname, '/absence-report-form/sign.html');
  assert.ok(url.hash.length > 100);
});

test('모양이 다른 링크는 받지 않는다', () => {
  const secret = newSecret();
  const good = encodeReport(pickShared(sampleValues()));
  const pack = (list) => toBase64Url(new Uint8Array(Buffer.from(JSON.stringify(list))));
  assert.equal(parseSignLink(''), null);
  assert.equal(parseSignLink('#hello'), null);
  assert.equal(parseSignLink(`#2.${secret}.${good}`), null, '모르는 버전');
  assert.equal(parseSignLink(`#1.short.${good}`), null, '비밀 값 길이');
  assert.equal(parseSignLink(`#1.${secret}.${good}.더`), null);
  assert.equal(parseSignLink(`#1.${secret}.!!!`), null);
  assert.equal(decodeReport(pack(['a'])), null, '압축되지 않은 글자');
  assert.equal(decodeReport('A'.repeat(7000)), null, '너무 긴 링크');
});

test('링크로 받은 값을 하나하나 확인한다 — 날짜·고르는 값·글자 길이·제어문자', async () => {
  const { deflateRawSync } = await import('node:zlib');
  const pack = (list) => toBase64Url(new Uint8Array(deflateRawSync(Buffer.from(JSON.stringify(list)))));
  const base = ['간성초등학교', '3', '2', '15', '홍길동', 'after', '2026-12-07', '2026-12-08', '2', '감기', '', 'shred', '2026-12-09', '홍판서', 1];
  const withValue = (index, value) => base.map((item, i) => (i === index ? value : item));
  assert.equal(decodeReport(pack(base)).studentName, '홍길동');
  assert.equal(decodeReport(pack(base)).evidenceDoctor, true);
  assert.equal(decodeReport(pack(base)).evidencePharmacy, false);
  assert.equal(decodeReport(pack(withValue(5, 'maybe'))), null, '모르는 선택 값');
  assert.equal(decodeReport(pack(withValue(6, '12/7'))), null, '날짜 모양');
  assert.equal(decodeReport(pack(withValue(9, 'x'.repeat(301)))), null, '너무 긴 글');
  assert.equal(decodeReport(pack(withValue(9, '감기\n몸살'))), null, '줄바꿈·제어문자');
  assert.equal(decodeReport(pack(withValue(4, 42))), null, '글자가 아닌 값');
  assert.equal(decodeReport(pack(withValue(14, 9))), null, '모르는 표시 값');
  assert.equal(decodeReport(pack(base.slice(1))), null, '값의 개수');
  assert.equal(decodeReport(pack({ studentName: '홍길동' })), null);
  // HTML 은 글자 그대로 둔다 — 화면에 넣을 때 textContent 로만 넣는다
  assert.equal(decodeReport(pack(withValue(9, '<img src=x onerror=alert(1)>'))).reason, '<img src=x onerror=alert(1)>');
});

test('같은 내용인지 견줄 때 학교 이름과 보호자 성명은 보지 않는다', () => {
  const shared = pickShared(sampleValues());
  assert.ok(sameContent(shared, { ...shared, guardianName: '홍판서 모', schoolName: '다른초등학교' }));
  assert.equal(sameContent(shared, { ...shared, reason: '독감' }), false);
  assert.equal(sameContent(shared, { ...shared, evidencePharmacy: true }), false);
  assert.equal(sameContent(shared, { ...shared, studentName: '김철수' }), false);
});

test('비밀 값마다 문서 이름이 다르고, 문서 이름으로 비밀 값을 알 수 없다', async () => {
  const [a, b] = [newSecret(), newSecret()];
  assert.match(a, /^[A-Za-z0-9_-]{22}$/);
  assert.notEqual(a, b);
  assert.match(await signatureId(a), /^[A-Za-z0-9_-]{43}$/);
  assert.equal(await signatureId(a), await signatureId(a));
  assert.notEqual(await signatureId(a), await signatureId(b));
  assert.equal((await signatureId(a)).includes(a), false);
  assert.notEqual(await contentMark('x'), await contentMark('y'));
});

test('서명을 잠갔다가 푼다 — 서버에 두는 글자에는 이름도 그림도 보이지 않는다', async () => {
  const secret = newSecret();
  const record = { name: '홍판서', png: signatureBase64(300, 120), signedAt: '2026-12-08T05:02:00.000Z', content: await contentMark('payload') };
  const sealed = await sealSignature(secret, record);
  assert.deepEqual(Object.keys(sealed).sort(), ['data', 'iv']);
  const stored = JSON.stringify(sealed);
  assert.equal(stored.includes(record.png.slice(0, 24)), false);
  assert.equal(stored.includes('홍판서'), false);
  assert.equal(Buffer.from(fromBase64Url(sealed.data)).includes(Buffer.from('홍판서')), false);
  assert.deepEqual(await openSignature(secret, sealed), record);
  // 같은 서명도 잠글 때마다 다른 글자가 된다
  assert.notEqual((await sealSignature(secret, record)).data, sealed.data);
});

test('비밀 값이 다르거나 손댄 서명은 풀리지 않는다', async () => {
  const secret = newSecret();
  const record = { name: '홍판서', png: signatureBase64(), signedAt: new Date().toISOString(), content: 'c' };
  const sealed = await sealSignature(secret, record);
  assert.equal(await openSignature(newSecret(), sealed), null);
  const bytes = fromBase64Url(sealed.data);
  bytes[10] ^= 1;
  assert.equal(await openSignature(secret, { ...sealed, data: toBase64Url(bytes) }), null);
  assert.equal(await openSignature(secret, { iv: 'AAAA', data: sealed.data }), null);
  assert.equal(await openSignature(secret, { iv: sealed.iv, data: '***' }), null);
});

test('풀어 보니 그림이 PNG 가 아니면 받지 않는다', async () => {
  const secret = newSecret();
  const base = { name: '홍판서', signedAt: new Date().toISOString(), content: 'c' };
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>').toString('base64');
  assert.equal(await openSignature(secret, await sealSignature(secret, { ...base, png: svg })), null);
  assert.equal(await openSignature(secret, await sealSignature(secret, { ...base, png: '' })), null);
  assert.equal(await openSignature(secret, await sealSignature(secret, { ...base, png: signatureBase64(), signedAt: '어제' })), null);
  assert.equal(await openSignature(secret, await sealSignature(secret, { ...base, png: signatureBase64(), name: 7 })), null);
  // 이름의 제어문자는 걷어 내고 길이를 자른다
  const opened = await openSignature(secret, await sealSignature(secret, { ...base, png: signatureBase64(), name: `홍판서\n${'가'.repeat(80)}` }));
  assert.equal([...opened.name].length, 40);
  assert.equal(opened.name.includes('\n'), false);
});

// ---------------------------------------------------------------------------
// 보관소 (Firestore REST)

const CONFIG = { projectId: 'demo-project', apiKey: 'demo-key' };
const reply = (status, body = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

test('보관소 설정이 비어 있으면 기능을 끈다', () => {
  assert.equal(signingConfigured({ projectId: '', apiKey: '' }), false);
  assert.equal(signingConfigured({ projectId: 'p', apiKey: '' }), false);
  assert.equal(signingConfigured(CONFIG), true);
});

test('서버로 보내는 것은 문서 이름·암호문·지울 날짜뿐이다', async () => {
  const values = sampleValues();
  const secret = newSecret();
  const id = await signatureId(secret);
  const sealed = await sealSignature(secret, { name: values.guardianName, png: signatureBase64(), signedAt: new Date().toISOString(), content: 'c' });
  const calls = [];
  const fetcher = async (url, init) => { calls.push({ url, init }); return reply(200); };
  const now = new Date('2026-12-08T05:00:00.000Z');
  assert.equal(await saveSignature(id, sealed, now, CONFIG, fetcher), 'saved');
  const [{ url, init }] = calls;
  assert.equal(url, `https://firestore.googleapis.com/v1/projects/demo-project/databases/(default)/documents/signatures?documentId=${id}&key=demo-key`);
  assert.equal(init.method, 'POST');
  assert.equal(init.referrerPolicy, 'no-referrer');
  const body = JSON.parse(init.body);
  assert.deepEqual(Object.keys(body.fields).sort(), ['data', 'expireAt', 'iv', 'v']);
  assert.deepEqual(body.fields.v, { integerValue: '1' });
  assert.equal(body.fields.expireAt.timestampValue, '2027-01-07T05:00:00.000Z', '만든 날 + 30일');
  // 신고서 내용·비밀 값은 어디에도 없다
  const sent = `${url}\n${init.body}`;
  for (const secretText of [secret, '홍길동', '홍판서', '감기', encodeReport(pickShared(values))]) assert.equal(sent.includes(secretText), false, secretText);
});

test('이미 낸 서명은 덮어쓰지 않는다 · 실패는 알린다', async () => {
  const sealed = { iv: 'a', data: 'b' };
  assert.equal(await saveSignature('id', sealed, new Date(), CONFIG, async () => reply(409, { error: { status: 'ALREADY_EXISTS' } })), 'exists');
  await assert.rejects(saveSignature('id', sealed, new Date(), CONFIG, async () => reply(403, { error: { status: 'PERMISSION_DENIED' } })), /403 PERMISSION_DENIED/);
  await assert.rejects(saveSignature('id', sealed, new Date(), CONFIG, async () => reply(500)), /500/);
});

test('서명 꺼내기: 있음 · 아직 없음 · 기간 지남', async () => {
  const calls = [];
  const found = await loadSignature('the-id', CONFIG, async (url, init) => {
    calls.push({ url, init });
    return reply(200, { fields: { v: { integerValue: '1' }, iv: { stringValue: 'IV' }, data: { stringValue: 'DATA' }, expireAt: { timestampValue: '2027-01-07T05:00:00Z' } } });
  });
  assert.deepEqual(found, { state: 'signed', sealed: { iv: 'IV', data: 'DATA' } });
  assert.equal(calls[0].url, 'https://firestore.googleapis.com/v1/projects/demo-project/databases/(default)/documents/signatures/the-id?key=demo-key');
  assert.equal(calls[0].init.method, undefined);
  assert.deepEqual(await loadSignature('x', CONFIG, async () => reply(404, { error: { status: 'NOT_FOUND' } })), { state: 'none' });
  assert.deepEqual(await loadSignature('x', CONFIG, async () => reply(403, { error: { status: 'PERMISSION_DENIED' } })), { state: 'expired' });
  await assert.rejects(loadSignature('x', CONFIG, async () => reply(503)), /503/);
  await assert.rejects(loadSignature('x', CONFIG, async () => reply(200, { fields: {} })), /모양/);
});

test('지난 서명 지우기: 지울 때가 지난 문서만 찾아 하나씩 지운다', async () => {
  const calls = [];
  const doc = (path) => ({ document: { name: `projects/${path}` }, readTime: '2026-12-08T05:00:00Z' });
  const fetcher = async (url, init) => {
    calls.push({ url, init });
    if (url.includes(':runQuery')) {
      return reply(200, [
        doc('demo-project/databases/(default)/documents/signatures/AAA'),
        doc('demo-project/databases/(default)/documents/signatures/BBB'),
        doc('other-project/databases/(default)/documents/signatures/CCC'), // 다른 곳의 문서 이름은 따르지 않는다
        doc('demo-project/databases/(default)/documents/signatures/x/y'),
        { readTime: '2026-12-08T05:00:00Z' },
      ]);
    }
    return reply(url.includes('/BBB?') ? 403 : 200);
  };
  const now = new Date('2026-12-08T05:00:00.000Z');
  assert.equal(await sweepExpired(now, CONFIG, fetcher), 1, 'AAA 만 지워졌다 (BBB 는 거절)');
  const [query, ...deletes] = calls;
  assert.equal(query.url, 'https://firestore.googleapis.com/v1/projects/demo-project/databases/(default)/documents:runQuery?key=demo-key');
  const { structuredQuery } = JSON.parse(query.init.body);
  assert.deepEqual(structuredQuery.from, [{ collectionId: 'signatures' }]);
  // 기기 시계가 조금 앞서도 규칙에 걸리지 않게 5분 여유를 둔다
  assert.deepEqual(structuredQuery.where.fieldFilter, { field: { fieldPath: 'expireAt' }, op: 'LESS_THAN', value: { timestampValue: '2026-12-08T04:55:00.000Z' } });
  assert.deepEqual(structuredQuery.select, { fields: [{ fieldPath: '__name__' }] }, '암호문은 받아 오지 않는다');
  assert.deepEqual(deletes.map((call) => [call.init.method, call.url.split('/documents/')[1]]), [['DELETE', 'signatures/AAA?key=demo-key'], ['DELETE', 'signatures/BBB?key=demo-key']]);
  await assert.rejects(sweepExpired(now, CONFIG, async () => reply(403, { error: { status: 'PERMISSION_DENIED' } })), /403 PERMISSION_DENIED/);
  assert.equal(await sweepExpired(now, CONFIG, async () => reply(200, [{ readTime: 'x' }])), 0);
});

// ---------------------------------------------------------------------------
// 교사 쪽 요청 목록

test('요청 목록: 저장했다 읽으면 그대로이고, 30일 지난 것과 모양이 다른 것은 버린다', async () => {
  const now = Date.parse('2026-12-08T05:00:00.000Z');
  const make = async (overrides, age) => {
    const secret = newSecret();
    const report = pickShared(sampleValues(overrides));
    return { id: await signatureId(secret), secret, payload: encodeReport(report), report, createdAt: now - age, signature: null, rejected: false };
  };
  const fresh = await make({}, 0);
  const signed = { ...(await make({ studentName: '김철수', number: '16' }, 3 * DAY)), signature: { name: '김보호', png: signatureBase64(), signedAt: '2026-12-06T01:00:00.000Z', content: 'c' } };
  const old = await make({ studentName: '이영희' }, 30 * DAY);
  const almost = await make({ studentName: '박다온' }, 30 * DAY - 1000);
  const stored = JSON.parse(JSON.stringify(serializeRequests([signed, old, fresh, almost])));
  assert.equal('report' in stored[0], false, '풀어 둔 내용은 저장하지 않는다');
  const list = normalizeRequests([...stored, { ...stored[2] }, { id: 'x', secret: 'y', payload: 'z', createdAt: now }, null, 'text', { ...stored[2], id: 'A'.repeat(43), payload: '!!' }], now);
  assert.deepEqual(list.map((item) => item.report.studentName), ['홍길동', '김철수', '박다온']);
  assert.deepEqual(list[1], signed);
  assert.equal(daysLeft(list[0], now), 30);
  assert.equal(daysLeft(list[1], now), 27);
  assert.equal(daysLeft(list[2], now), 1);
  assert.deepEqual(normalizeRequests(null, now), []);
  // 서명 그림이 PNG 가 아니면 서명만 버린다
  const broken = normalizeRequests([{ ...stored[0], signature: { ...signed.signature, png: 'AAAA' }, rejected: true }], now);
  assert.equal(broken[0].signature, null);
  assert.equal(broken[0].rejected, true);
});

test('요청 이름: 번호·성명·기간', () => {
  assert.equal(requestTitle(pickShared(sampleValues())), '15번 홍길동 · 12/7~12/8');
  assert.equal(requestTitle(pickShared(sampleValues({ endDate: '2026-12-07' }))), '15번 홍길동 · 12/7');
  assert.equal(requestTitle(pickShared(sampleValues({ number: '', studentName: '', startDate: '', endDate: '' }))), '(이름 없음)');
});

test('요청 찾기: 같은 내용으로 받은 서명과 기다리는 요청 — 학교 이름·보호자 성명은 달라도 같은 내용이다', () => {
  const now = Date.parse('2026-12-08T05:00:00.000Z');
  let serial = 0;
  const make = (overrides, { age = 0, signedAt = '', rejected = false } = {}) => {
    serial += 1;
    const report = pickShared(sampleValues(overrides));
    return {
      id: `id-${serial}`, secret: 's', payload: encodeReport(report), report, createdAt: now - age, rejected,
      signature: signedAt ? { name: '홍판서', png: `png-${serial}`, signedAt, content: 'c' } : null,
    };
  };
  const first = make({}, { age: 3 * DAY, signedAt: '2026-12-05T01:00:00.000Z' });
  const second = make({ guardianName: '' }, { age: 2 * DAY, signedAt: '2026-12-07T01:00:00.000Z' });
  const waiting = make({ schoolName: '다른고등학교' }, { age: DAY });
  const older = make({}, { age: 4 * DAY });
  const other = make({ studentName: '김철수', number: '7' }, { age: 5 * DAY, signedAt: '2026-12-04T01:00:00.000Z' });
  const bad = make({ studentName: '이영희', number: '9' }, { rejected: true });
  const list = [older, other, first, waiting, bad, second];
  const report = pickShared(sampleValues({ guardianName: '아무개' }));

  assert.deepEqual(list.map(requestState), ['waiting', 'signed', 'signed', 'waiting', 'rejected', 'signed']);
  // 받은 서명: 가장 최근에 받은 것. 지금 들어 있는 서명의 요청이 있으면 그것을 그대로 둔다.
  assert.equal(signedRequestFor(list, report), second);
  assert.equal(signedRequestFor(list, report, first.signature.png), first);
  assert.equal(signedRequestFor(list, report, 'no-such-png'), second);
  assert.equal(signedRequestFor(list, pickShared(sampleValues({ reason: '독감' }))), undefined, '내용이 다르면 서명이 없다');
  assert.equal(signedRequestFor(list, pickShared(sampleValues({ studentName: '이영희', number: '9' }))), undefined, '쓸 수 없는 요청은 서명이 아니다');
  // 기다리는 요청: 가장 최근에 보낸 것
  assert.equal(waitingRequestFor(list, report), waiting);
  assert.equal(waitingRequestFor(list, pickShared(sampleValues({ studentName: '김철수', number: '7' }))), undefined);
  // 늘어놓기: 완료(최근 서명부터) → 쓸 수 없는 것 → 대기(최근 요청부터).
  // 어느 신고서를 보고 있는지는 순서에 넣지 않는다 — 카드를 누를 때마다 자리가 바뀌면 헷갈린다.
  assert.deepEqual(orderRequests(list), [second, first, other, bad, waiting, older]);
  assert.deepEqual(list, [older, other, first, waiting, bad, second], '원래 목록의 순서는 건드리지 않는다');
});


// ---------------------------------------------------------------------------
// 학부모가 직접 적어 선생님께 보내기

const APP = 'https://example.test/absence-report-form/';

test('학부모가 보내는 링크: 신고서 내용은 # 뒤에만, 학교는 ? 뒤에 — 교사용 화면이 서명 요청 링크처럼 읽는다', () => {
  const report = pickShared(sampleValues());
  const secret = newSecret();
  const link = new URL(buildReportLink(`${APP}?mode=parent&school=ganseong-es#old`, 'inheung-es', secret, report));
  // 교사용 화면의 주소다 — 학부모용 표시(mode)는 따라가지 않는다.
  assert.equal(`${link.origin}${link.pathname}`, APP);
  assert.deepEqual([...link.searchParams], [['school', 'inheung-es']]);
  for (const text of ['홍길동', '홍판서', '감기', '2026-12-07']) {
    assert.ok(!decodeURIComponent(`${link.pathname}${link.search}`).includes(text), `서버로 가는 부분에 ${text} 가 없다`);
  }
  const parsed = parseSignLink(link.hash);
  assert.equal(parsed.secret, secret);
  assert.deepEqual(parsed.report, report);
  // # 뒤는 서명 요청 링크와 글자 하나 다르지 않다.
  assert.equal(link.hash, new URL(buildSignLink(PAGE, secret, report)).hash);
});

test('학부모가 보내는 링크와 함께 올릴 서명: 링크의 비밀 값으로만 풀리고, 그 내용에 한 서명임을 표시한다', async () => {
  const report = pickShared(sampleValues({ guardianName: '홍판서' }));
  const png = signatureBase64(300, 120);
  const now = new Date('2026-12-09T03:00:00.000Z');
  const prepared = await prepareReport(APP, 'ganseong-es', report, { name: '  홍판서 ', png }, now);
  const parsed = parseSignLink(new URL(prepared.link).hash);
  assert.ok(parsed);
  assert.equal(prepared.id, await signatureId(parsed.secret), '문서 이름은 링크의 비밀 값에서 나온다');
  // 서버에 두는 글자에는 이름도 그림도, 신고서 내용도 보이지 않는다.
  const stored = JSON.stringify(prepared.sealed);
  for (const text of ['홍판서', '홍길동', png.slice(0, 24)]) assert.ok(!stored.includes(text));
  const record = await openSignature(parsed.secret, prepared.sealed);
  assert.deepEqual(record, { name: '홍판서', png, signedAt: now.toISOString(), content: await contentMark(parsed.payload) });
  // 교사 쪽은 받은 서명이 「이 링크의 내용」에 한 것인지 본다 — 내용이 다른 링크에 옮겨 붙인 서명은 맞지 않는다.
  const other = encodeReport(pickShared(sampleValues({ reason: '독감' })));
  assert.notEqual(record.content, await contentMark(other));
  assert.equal(await openSignature(newSecret(), prepared.sealed), null, '다른 비밀 값으로는 풀리지 않는다');
  // 만들 때마다 비밀 값이 새로워, 같은 내용이라도 링크와 문서 이름이 다르다.
  const again = await prepareReport(APP, 'ganseong-es', report, { name: '홍판서', png }, now);
  assert.notEqual(again.link, prepared.link);
  assert.notEqual(again.id, prepared.id);
});

test('요청 목록: 학부모가 보낸 신고서라는 표시는 저장했다 읽어도 남고, 예전에 저장한 목록은 그대로 읽는다', async () => {
  const now = Date.UTC(2026, 11, 9);
  const make = async (fromParent) => {
    const secret = newSecret();
    const report = pickShared(sampleValues());
    return { id: await signatureId(secret), secret, payload: encodeReport(report), report, createdAt: now - DAY, signature: null, rejected: false, ...(fromParent ? { fromParent: true } : {}) };
  };
  const [received, asked] = [await make(true), await make(false)];
  const stored = JSON.parse(JSON.stringify(serializeRequests([received, asked])));
  assert.equal(stored[0].fromParent, true);
  assert.ok(!('fromParent' in stored[1]), '교사가 요청한 것은 예전과 같은 모양으로 저장한다');
  const loaded = normalizeRequests(stored, now);
  assert.deepEqual(loaded.map((request) => request.fromParent === true), [true, false]);
  assert.deepEqual(loaded.map(requestState), ['waiting', 'waiting']);
});
