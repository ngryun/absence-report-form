/**
 * 교사가 보낸 서명 요청 목록 — 이 브라우저에만 둔다.
 *
 * 링크의 비밀 값은 다시 만들 수 없으므로(서버에는 암호문뿐이다) 교사 쪽에서 기억해 두어야 서명을 꺼내 볼 수 있다.
 * 서버의 서명이 30일 뒤 지워지는 것에 맞춰, 여기 목록도 만든 지 30일이 지나면 서명 그림과 함께 버린다.
 *
 * 이 파일은 DOM 을 쓰지 않는다 — 테스트(Node)에서 그대로 돌린다.
 */
import { decodeReport, sameContent, type SharedReport, type SignedRecord } from './sign-link.ts';
import { decodeBase64, pngSize } from './png.ts';

export interface SignRequest {
  /** 서버 문서 이름 */
  id: string;
  secret: string;
  /** 링크에 실은 신고서 내용 글자 */
  payload: string;
  /** payload 를 푼 것 — 서명을 요청한 때의 신고서 내용 */
  report: SharedReport;
  /** 요청을 만든 때 (ms) */
  createdAt: number;
  /** 받은 서명. 아직이면 null */
  signature: SignedRecord | null;
  /**
   * 서버에 서명이 올라왔지만 쓸 수 없다 — 풀리지 않거나, 그림이 아니거나, 링크의 내용을 바꿔서 한 서명이다.
   * 한 링크에는 서명을 한 번만 올릴 수 있으므로, 새 링크로 다시 요청해야 한다.
   */
  rejected: boolean;
  /** 학부모가 직접 적어 보낸 신고서 (링크로 받은 것) — 교사가 서명을 요청한 것이 아니다 */
  fromParent?: boolean;
}

export const KEEP_DAYS = 30;
const KEEP_MS = KEEP_DAYS * 86_400_000;
const MAX_REQUESTS = 200;

export const isExpired = (request: SignRequest, now: number): boolean => now - request.createdAt >= KEEP_MS;

/** 요청이 지워지기까지 남은 날 (올림). */
export const daysLeft = (request: SignRequest, now: number): number =>
  Math.max(0, Math.ceil((request.createdAt + KEEP_MS - now) / 86_400_000));

function normalizeSignature(raw: unknown): SignedRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const { name, png, signedAt, content } = raw as Record<string, unknown>;
  if (typeof name !== 'string' || typeof png !== 'string' || typeof signedAt !== 'string' || typeof content !== 'string') return null;
  const image = decodeBase64(png);
  return image && pngSize(image) ? { name, png, signedAt, content } : null;
}

/** 저장해 둔 목록을 읽는다 — 모양이 다른 것과 30일 지난 것은 버리고, 새것부터 늘어놓는다. */
export function normalizeRequests(raw: unknown, now: number): SignRequest[] {
  if (!Array.isArray(raw)) return [];
  const list: SignRequest[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const { id, secret, payload, createdAt, signature, rejected, fromParent } = item as Record<string, unknown>;
    if (typeof id !== 'string' || typeof secret !== 'string' || typeof payload !== 'string') continue;
    if (!/^[A-Za-z0-9_-]{43}$/.test(id) || !/^[A-Za-z0-9_-]{22}$/.test(secret) || seen.has(id)) continue;
    if (typeof createdAt !== 'number' || !Number.isFinite(createdAt) || createdAt > now + 86_400_000) continue;
    const report = decodeReport(payload);
    if (!report) continue;
    const request: SignRequest = { id, secret, payload, report, createdAt, signature: normalizeSignature(signature), rejected: rejected === true };
    if (fromParent === true) request.fromParent = true;
    if (isExpired(request, now)) continue;
    seen.add(id);
    list.push(request);
  }
  return list.sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_REQUESTS);
}

/** 저장할 모양 — 풀어 둔 내용(report)은 payload 에서 다시 만들 수 있으니 뺀다. */
export function serializeRequests(list: SignRequest[]): unknown[] {
  return list.map(({ id, secret, payload, createdAt, signature, rejected, fromParent }) =>
    ({ id, secret, payload, createdAt, signature, rejected, ...(fromParent ? { fromParent: true } : {}) }));
}

/** "15번 홍길동 · 12/7~12/8" */
export function requestTitle(report: SharedReport): string {
  const who = [report.number && `${report.number}번`, report.studentName].filter(Boolean).join(' ') || '(이름 없음)';
  const short = (value: string): string => {
    const match = /^\d{4}-(\d{2})-(\d{2})$/.exec(value);
    return match ? `${Number(match[1])}/${Number(match[2])}` : '';
  };
  const from = short(report.startDate);
  const to = short(report.endDate);
  const period = from && to && from !== to ? `${from}~${to}` : from;
  return period ? `${who} · ${period}` : who;
}

// ---------------------------------------------------------------------------
// 목록에서 찾기 · 늘어놓기

export type RequestState = 'signed' | 'waiting' | 'rejected';

export const requestState = (request: SignRequest): RequestState =>
  request.signature ? 'signed' : (request.rejected ? 'rejected' : 'waiting');

const signedTime = (request: SignRequest): string => request.signature?.signedAt ?? '';

/**
 * 이 내용으로 받은 서명이 있는 요청. 같은 내용으로 여러 번 받았으면, 지금 신고서에 들어 있는 서명(currentPng)의
 * 요청을 그대로 두고, 그런 것이 없으면 가장 최근에 받은 것을 고른다.
 */
export function signedRequestFor(list: SignRequest[], report: SharedReport, currentPng = ''): SignRequest | undefined {
  const matches = list.filter((request) => request.signature && sameContent(report, request.report));
  return matches.find((request) => request.signature!.png === currentPng)
    ?? matches.sort((a, b) => signedTime(b).localeCompare(signedTime(a)) || b.createdAt - a.createdAt)[0];
}

/** 이 내용으로 보내 두고 아직 서명을 기다리는 요청 (가장 최근 것). */
export function waitingRequestFor(list: SignRequest[], report: SharedReport): SignRequest | undefined {
  return list
    .filter((request) => requestState(request) === 'waiting' && sameContent(report, request.report))
    .sort((a, b) => b.createdAt - a.createdAt)[0];
}

const STATE_ORDER: Record<RequestState, number> = { signed: 0, rejected: 1, waiting: 2 };

/**
 * 목록에 늘어놓는 순서 — 서명 완료(최근에 받은 것부터), 쓸 수 없는 것, 기다리는 것(최근에 요청한 것부터).
 *
 * 지금 보고 있는 신고서가 어느 것인지는 순서에 넣지 않는다. 카드의 「결석신고서 확인」을 누를 때마다
 * 그 카드가 맨 위로 올라가면, 누른 카드가 손 밑에서 사라지고 다른 카드가 그 자리에 와서 헷갈린다 —
 * 보는 중인 카드는 자리는 그대로 두고 테두리와 「보는 중」 표시로만 알린다.
 */
export function orderRequests(list: SignRequest[]): SignRequest[] {
  return [...list].sort((a, b) =>
    STATE_ORDER[requestState(a)] - STATE_ORDER[requestState(b)]
    || signedTime(b).localeCompare(signedTime(a))
    || b.createdAt - a.createdAt);
}
