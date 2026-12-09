/**
 * 보호자 서명 요청 — 링크와 암호.
 *
 * 신고서 내용(학생·기간·사유…)은 개인정보라 서버에 두지 않는다. 링크의 # 뒤(브라우저가 서버로 보내지 않는 부분)에
 * 담아 학부모에게 직접 전한다:
 *
 *   {사이트}/sign.html#1.<비밀 값 22자>.<신고서 내용>
 *
 * 서버에는 서명만 둔다. 그것도 링크에 든 비밀 값으로 암호화해서 — 서버를 들여다봐도 누구의 서명인지,
 * 어떤 그림인지 알 수 없고, 링크를 가진 사람(교사·학부모)만 풀 수 있다. 문서 이름도 비밀 값에서 만들어
 * 링크 없이는 찾을 수 없다.
 *
 * 이 파일은 DOM 을 쓰지 않는다 (Web Crypto · atob/btoa 만) — 테스트(Node)에서 그대로 돌린다.
 */
import { deflateRaw, inflateRaw } from 'pako';
import type { AbsenceValues } from './absence-fill.ts';
import { decodeBase64, pngSize } from './png.ts';

// ---------------------------------------------------------------------------
// 학부모에게 보여 줄 내용 (신고서의 위쪽 — 보호자가 내는 부분)

const TEXT_KEYS = [
  'schoolName', 'grade', 'classNo', 'number', 'studentName', 'timing', 'startDate', 'endDate', 'days',
  'reason', 'evidenceOther', 'disposal', 'submitDate', 'guardianName',
] as const;
const FLAG_KEYS = ['evidenceDoctor', 'evidencePharmacy', 'evidenceNone'] as const;
/**
 * 양식에 따라 보호자가 적기도 하는 칸 (결석 종류 — 고성중처럼 보호자 쪽에 있는 양식만).
 * 값이 있을 때만 링크 끝에 덧붙인다 — 없으면 예전 링크와 글자 하나 다르지 않다.
 */
const EXTRA_KEYS = ['absenceType'] as const;
const EXTRA_CHOICES: Record<(typeof EXTRA_KEYS)[number], readonly string[]> = { absenceType: ['illness', 'unexcused', 'other', 'excused'] };

export type SharedReport = Pick<AbsenceValues, (typeof TEXT_KEYS)[number] | (typeof FLAG_KEYS)[number] | (typeof EXTRA_KEYS)[number]>;

/** 지금 양식에서 보호자가 적는 칸 — 학교마다 다르다. */
export interface ShareOptions {
  /** 결석 종류를 보호자가 고르는 양식이면 true. 아니면 담임이 적는 칸이라 학부모에게 보내지 않는다. */
  absenceType?: boolean;
}

const DATE_KEYS: ReadonlySet<string> = new Set(['startDate', 'endDate', 'submitDate']);
const CHOICES: Record<string, readonly string[]> = { timing: ['', 'before', 'after'], disposal: ['', 'return', 'shred'] };
const MAX_TEXT = 300;
const MAX_PAYLOAD = 6000;

/** 글자에서 제어문자를 걷어 내고 길이를 자른다 — 링크로 받은 값은 남이 고쳐 보낼 수 있다. */
const tidy = (text: string, limit = MAX_TEXT): string =>
  [...text.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim()].slice(0, limit).join('');

/** 신고서 값에서 학부모에게 보여 줄 부분만 고른다. */
export function pickShared(values: AbsenceValues, options: ShareOptions = {}): SharedReport {
  const report: Record<string, unknown> = {};
  for (const key of TEXT_KEYS) report[key] = tidy(String(values[key] ?? ''));
  for (const key of FLAG_KEYS) report[key] = Boolean(values[key]);
  for (const key of EXTRA_KEYS) {
    const value = String(values[key] ?? '');
    report[key] = options[key] && EXTRA_CHOICES[key].includes(value) ? value : '';
  }
  return report as unknown as SharedReport;
}

/** 서명받은 내용과 지금 내용이 같은지 — 학교 이름과 보호자 성명(서명하며 고칠 수 있다)은 보지 않는다. */
export function sameContent(a: SharedReport, b: SharedReport): boolean {
  return TEXT_KEYS.every((key) => key === 'schoolName' || key === 'guardianName' || a[key] === b[key])
    && FLAG_KEYS.every((key) => Boolean(a[key]) === Boolean(b[key]))
    && EXTRA_KEYS.every((key) => (a[key] ?? '') === (b[key] ?? ''));
}

// ---------------------------------------------------------------------------
// base64url

export function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  return decodeBase64(text.replace(/-/g, '+').replace(/_/g, '/'));
}

// ---------------------------------------------------------------------------
// 신고서 내용 ↔ 링크

/** 내용을 링크에 넣을 짧은 글자로 — 값만 정해진 순서로 늘어놓아 압축한다. */
export function encodeReport(report: SharedReport): string {
  const flags = FLAG_KEYS.reduce((bits, key, index) => bits | (report[key] ? 1 << index : 0), 0);
  // 덧붙이는 칸은 뒤에서부터 빈 것을 떼어 낸다 — 같은 내용은 언제나 같은 글자가 된다.
  const extras = EXTRA_KEYS.map((key) => report[key] ?? '');
  while (extras.length > 0 && extras[extras.length - 1] === '') extras.pop();
  const json = JSON.stringify([...TEXT_KEYS.map((key) => tidy(report[key])), flags, ...extras]);
  return toBase64Url(deflateRaw(new TextEncoder().encode(json)));
}

/** 링크의 글자를 내용으로. 모양이 조금이라도 다르면 null — 링크는 남이 고쳐 보낼 수 있으므로 하나하나 확인한다. */
export function decodeReport(payload: string): SharedReport | null {
  if (payload.length === 0 || payload.length > MAX_PAYLOAD) return null;
  const packed = fromBase64Url(payload);
  if (!packed) return null;
  let list: unknown;
  try {
    list = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(inflateRaw(packed)));
  } catch {
    return null;
  }
  const base = TEXT_KEYS.length + 1;
  if (!Array.isArray(list) || list.length < base || list.length > base + EXTRA_KEYS.length) return null;
  const report: Record<string, unknown> = {};
  for (const [index, key] of TEXT_KEYS.entries()) {
    const value = list[index];
    if (typeof value !== 'string' || value !== tidy(value)) return null;
    if (DATE_KEYS.has(key) && value !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    if (CHOICES[key] && !CHOICES[key].includes(value)) return null;
    report[key] = value;
  }
  const flags = list[TEXT_KEYS.length];
  if (!Number.isInteger(flags) || flags < 0 || flags >= 1 << FLAG_KEYS.length) return null;
  for (const [index, key] of FLAG_KEYS.entries()) report[key] = Boolean((flags as number) & (1 << index));
  for (const [index, key] of EXTRA_KEYS.entries()) {
    const value = base + index < list.length ? list[base + index] : '';
    const last = base + index === list.length - 1;
    // 끝에 빈 값을 붙인 링크는 받지 않는다 — 같은 내용에 글자가 다른 링크가 생기지 않게.
    if (typeof value !== 'string' || (value === '' ? last : !EXTRA_CHOICES[key].includes(value))) return null;
    report[key] = value;
  }
  return report as unknown as SharedReport;
}

const LINK_VERSION = '1';
const SECRET_RE = /^[A-Za-z0-9_-]{22}$/;

export interface SignLink {
  secret: string;
  /** 링크에 든 신고서 내용 글자 그대로 — 서명이 「이 내용」에 대한 것임을 표시하는 데 쓴다 */
  payload: string;
  report: SharedReport;
}

/** 서명 요청마다 새로 만드는 비밀 값 (128비트). */
export function newSecret(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
}

export function buildSignLink(pageUrl: string, secret: string, report: SharedReport): string {
  return `${pageUrl.replace(/[?#].*$/, '')}#${LINK_VERSION}.${secret}.${encodeReport(report)}`;
}

/**
 * 학부모가 직접 적고 서명한 신고서를 선생님께 보내는 링크 — 교사용 작성 화면이 받아서 연다.
 *
 *   {사이트}/?school=<학교>#1.<비밀 값>.<신고서 내용>
 *
 * # 뒤는 서명 요청 링크와 같은 모양이다 (parseSignLink 로 읽는다) — 신고서 내용은 여기에만 있고 서버로 가지 않는다.
 * 학교는 개인정보가 아니므로 ? 뒤에 두어, 받는 쪽이 그 학교 양식으로 열게 한다.
 */
export function buildReportLink(appUrl: string, school: string, secret: string, report: SharedReport): string {
  return `${appUrl.replace(/[?#].*$/, '')}?school=${encodeURIComponent(school)}#${LINK_VERSION}.${secret}.${encodeReport(report)}`;
}

/** 주소의 # 뒤를 읽는다. 서명 요청 링크가 아니면 null. */
export function parseSignLink(hash: string): SignLink | null {
  const [version, secret, payload, ...rest] = hash.trim().replace(/^#/, '').split('.');
  if (version !== LINK_VERSION || rest.length > 0 || !secret || !payload || !SECRET_RE.test(secret)) return null;
  const report = decodeReport(payload);
  return report ? { secret, payload, report } : null;
}

// ---------------------------------------------------------------------------
// 서명 암호화

async function sha256(text: string): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

/** 서버에 서명을 둘 문서 이름 (43자). 비밀 값에서 만들지만 거꾸로 비밀 값을 알아낼 수는 없다. */
export async function signatureId(secret: string): Promise<string> {
  return toBase64Url(await sha256(`absence-report-form/sign/id/${secret}`));
}

/** 어떤 내용에 서명했는지 남기는 표시 — 서명 뒤에 링크의 내용이 바뀌었는지 가려낸다. */
export async function contentMark(payload: string): Promise<string> {
  return toBase64Url(await sha256(`absence-report-form/sign/content/${payload}`)).slice(0, 22);
}

async function signatureKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', await sha256(`absence-report-form/sign/key/${secret}`), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/** 학부모가 낸 서명 */
export interface SignedRecord {
  /** 서명한 보호자 성명 */
  name: string;
  /** 서명 그림 (PNG 를 base64 로) */
  png: string;
  /** 서명한 때 (ISO 8601) */
  signedAt: string;
  /** 서명한 내용의 표시 (contentMark) */
  content: string;
}

/** 서버에 두는 모양 — 암호문뿐이다. */
export interface SealedSignature {
  iv: string;
  data: string;
}

export const MAX_NAME = 40;
/** 서명 그림(PNG) 크기 한도 — 손서명 한 줄은 보통 몇 KB 다. */
export const MAX_SIGNATURE_BYTES = 150_000;

/** 서명을 링크의 비밀 값으로 잠근다 (AES-256-GCM). 문서 이름을 함께 묶어, 다른 문서로 옮겨 놓으면 풀리지 않는다. */
export async function sealSignature(secret: string, record: SignedRecord): Promise<SealedSignature> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const additionalData = new TextEncoder().encode(await signatureId(secret));
  const plain = new TextEncoder().encode(JSON.stringify(record));
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, await signatureKey(secret), plain);
  return { iv: toBase64Url(iv), data: toBase64Url(new Uint8Array(sealed)) };
}

/** 잠긴 서명을 푼다. 비밀 값이 다르거나, 손댄 흔적이 있거나, 서명 모양이 아니면 null. */
export async function openSignature(secret: string, sealed: SealedSignature): Promise<SignedRecord | null> {
  const iv = fromBase64Url(sealed.iv);
  const data = fromBase64Url(sealed.data);
  if (!iv || iv.length !== 12 || !data) return null;
  let record: unknown;
  try {
    const additionalData = new TextEncoder().encode(await signatureId(secret));
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData }, await signatureKey(secret), data);
    record = JSON.parse(new TextDecoder().decode(plain));
  } catch {
    return null;
  }
  if (!record || typeof record !== 'object') return null;
  const { name, png, signedAt, content } = record as Record<string, unknown>;
  if (typeof name !== 'string' || typeof png !== 'string' || typeof signedAt !== 'string' || typeof content !== 'string') return null;
  if (Number.isNaN(Date.parse(signedAt)) || signedAt.length > 40 || content.length > 64) return null;
  const image = decodeBase64(png);
  if (!image || image.length > MAX_SIGNATURE_BYTES || !pngSize(image)) return null;
  return { name: tidy(name, MAX_NAME), png, signedAt, content };
}

// ---------------------------------------------------------------------------
// 학부모가 직접 적어 보내기

/** 선생님께 보낼 링크와, 서버에 올릴 (잠근) 서명 */
export interface PreparedReport {
  link: string;
  /** 서버 문서 이름 */
  id: string;
  sealed: SealedSignature;
}

/**
 * 학부모가 적은 신고서와 서명으로, 선생님께 보낼 링크와 서버에 올릴 서명을 만든다 (올리지는 않는다).
 * 교사가 서명을 요청해 받는 것과 같은 꼴이다 — 비밀 값을 학부모 쪽에서 만든다는 것만 다르다.
 */
export async function prepareReport(
  appUrl: string, school: string, report: SharedReport, signer: { name: string; png: string }, now: Date = new Date(),
): Promise<PreparedReport> {
  const secret = newSecret();
  const payload = encodeReport(report);
  const record: SignedRecord = { name: tidy(signer.name, MAX_NAME), png: signer.png, signedAt: now.toISOString(), content: await contentMark(payload) };
  return {
    link: buildReportLink(appUrl, school, secret, report),
    id: await signatureId(secret),
    sealed: await sealSignature(secret, record),
  };
}
