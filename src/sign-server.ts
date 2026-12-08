/**
 * 서명 보관소 — Firestore 에 암호화된 서명을 두고 꺼낸다.
 *
 * SDK 없이 REST 로 부른다 (학부모 화면을 가볍게 하려고). 서버로 가는 것은 문서 이름(링크의 비밀 값에서 만든 글자)과
 * 암호문, 지울 날짜뿐이다 — 신고서 내용은 가지 않는다.
 *
 * 문서: signatures/{문서 이름} = { v: 1, iv, data, expireAt }
 *   · expireAt 은 문서를 지울 때 — 만든 날 + 30일.
 *   · 규칙(firestore.rules): 이름을 알면 하나씩 읽기, 정해진 모양으로 한 번만 만들기. 고치기는 안 된다.
 *     지울 때가 지난 문서는 읽을 수 없고, 누구나 찾아 지울 수 있다 (sweepExpired).
 *
 * Firestore 의 자동 삭제(TTL 정책)는 결제를 켠 프로젝트에서만 쓸 수 있어, 무료 요금제에서는 이 화면들을 연
 * 브라우저와 매일 도는 정리 작업(.github/workflows/sweep-signatures.yml)이 지난 문서를 지운다.
 */
import { firebaseConfig } from './firebase-config.ts';
import type { SealedSignature } from './sign-link.ts';

export const RETENTION_DAYS = 30;
const DAY_MS = 86_400_000;

export interface ServerConfig {
  projectId: string;
  apiKey: string;
}

/** 서명 보관소가 설정되어 있는지 — 아니면 서명 받기 기능을 숨긴다. */
export const signingConfigured = (config: ServerConfig = firebaseConfig): boolean => Boolean(config.projectId && config.apiKey);

const documentsRoot = (config: ServerConfig): string =>
  `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(config.projectId)}/databases/(default)/documents`;
const documentsUrl = (config: ServerConfig): string => `${documentsRoot(config)}/signatures`;

// 문서 이름은 주소에 들어가지만 신고서 내용과 무관한 무작위 글자다. 페이지 주소(Referer)는 보내지 않는다.
const REQUEST: RequestInit = { referrerPolicy: 'no-referrer', credentials: 'omit', cache: 'no-store' };

async function describeFailure(response: Response): Promise<string> {
  const body = await response.json().catch(() => null) as { error?: { status?: string } } | null;
  return `${response.status}${body?.error?.status ? ` ${body.error.status}` : ''}`;
}

export type SaveResult = 'saved' | 'exists';

/** 서명을 올린다. 같은 이름의 문서가 이미 있으면(먼저 낸 서명) 덮어쓰지 않고 'exists'. */
export async function saveSignature(
  id: string, sealed: SealedSignature, now: Date = new Date(), config: ServerConfig = firebaseConfig, fetcher: typeof fetch = fetch,
): Promise<SaveResult> {
  const expireAt = new Date(now.getTime() + RETENTION_DAYS * DAY_MS).toISOString();
  const response = await fetcher(`${documentsUrl(config)}?documentId=${encodeURIComponent(id)}&key=${encodeURIComponent(config.apiKey)}`, {
    ...REQUEST,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fields: {
        v: { integerValue: '1' },
        iv: { stringValue: sealed.iv },
        data: { stringValue: sealed.data },
        expireAt: { timestampValue: expireAt },
      },
    }),
  });
  if (response.ok) return 'saved';
  if (response.status === 409) return 'exists';
  throw new Error(`서명을 저장하지 못했습니다 (${await describeFailure(response)})`);
}

export type LoadResult =
  | { state: 'signed'; sealed: SealedSignature }
  /** 아직 서명하지 않았다 */
  | { state: 'none' }
  /** 보관 기간(30일)이 지나 더는 읽을 수 없다 */
  | { state: 'expired' };

/** 서명을 꺼낸다. */
export async function loadSignature(id: string, config: ServerConfig = firebaseConfig, fetcher: typeof fetch = fetch): Promise<LoadResult> {
  const response = await fetcher(`${documentsUrl(config)}/${encodeURIComponent(id)}?key=${encodeURIComponent(config.apiKey)}`, REQUEST);
  if (response.status === 404) return { state: 'none' };
  // 지울 때가 지난 문서는 규칙이 가린다 (TTL 정책이 실제로 지우기까지 하루쯤 걸릴 수 있다).
  if (response.status === 403) return { state: 'expired' };
  if (!response.ok) throw new Error(`서명을 확인하지 못했습니다 (${await describeFailure(response)})`);
  const body = await response.json() as { fields?: Record<string, { stringValue?: string }> };
  const iv = body.fields?.iv?.stringValue;
  const data = body.fields?.data?.stringValue;
  if (typeof iv !== 'string' || typeof data !== 'string') throw new Error('서명 문서의 모양이 다릅니다');
  return { state: 'signed', sealed: { iv, data } };
}

// ---------------------------------------------------------------------------
// 지난 서명 지우기

/** 기기 시계가 서버보다 조금 앞서 있어도 규칙이 질의를 거절하지 않게 두는 여유 */
const SWEEP_MARGIN_MS = 5 * 60_000;

/**
 * 지울 때(expireAt)가 지난 서명 문서를 찾아 지우고, 지운 수를 돌려준다.
 * 규칙이 지난 문서에만 찾기·지우기를 허락하므로 누가 불러도 지나지 않은 서명은 건드리지 못한다.
 */
export async function sweepExpired(
  now: Date = new Date(), config: ServerConfig = firebaseConfig, fetcher: typeof fetch = fetch, limit = 50,
): Promise<number> {
  const key = encodeURIComponent(config.apiKey);
  const response = await fetcher(`${documentsRoot(config)}:runQuery?key=${key}`, {
    ...REQUEST,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'signatures' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'expireAt' },
            op: 'LESS_THAN',
            value: { timestampValue: new Date(now.getTime() - SWEEP_MARGIN_MS).toISOString() },
          },
        },
        orderBy: [{ field: { fieldPath: 'expireAt' }, direction: 'ASCENDING' }],
        select: { fields: [{ fieldPath: '__name__' }] },
        limit,
      },
    }),
  });
  if (!response.ok) throw new Error(`지난 서명을 찾지 못했습니다 (${await describeFailure(response)})`);
  const rows = await response.json() as Array<{ document?: { name?: string } }>;
  const prefix = `projects/${config.projectId}/databases/(default)/documents/signatures/`;
  let deleted = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    const name = row.document?.name ?? '';
    const id = name.startsWith(prefix) ? name.slice(prefix.length) : '';
    if (!/^[A-Za-z0-9_-]+$/.test(id)) continue;
    const removed = await fetcher(`${documentsUrl(config)}/${id}?key=${key}`, { ...REQUEST, method: 'DELETE' });
    if (removed.ok) deleted += 1;
  }
  return deleted;
}

const SWEEP_KEY = 'absence-report-form:sweep:v1';
const SWEEP_EVERY_MS = 12 * 3_600_000;

/**
 * 화면을 열 때 가끔(이 기기에서 12시간에 한 번) 지난 서명을 치운다. 실패해도 조용히 넘어간다 —
 * 다음 방문이나 매일 도는 정리 작업이 다시 한다.
 */
export async function sweepNowAndThen(storage: Pick<Storage, 'getItem' | 'setItem'> | null, now: Date = new Date()): Promise<void> {
  if (!signingConfigured()) return;
  try {
    const last = Number(storage?.getItem(SWEEP_KEY) ?? 0);
    if (Number.isFinite(last) && now.getTime() - last < SWEEP_EVERY_MS && last <= now.getTime()) return;
    storage?.setItem(SWEEP_KEY, String(now.getTime()));
    await sweepExpired(now);
  } catch { /* 다음에 다시 */ }
}
