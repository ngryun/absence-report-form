import { readFileSync } from 'node:fs';
import { openTemplate } from '../src/absence-document.ts';
import { emptyValues } from '../src/absence-fill.ts';

// Buffer 가 아닌 순수 Uint8Array 로 — 브라우저에서 받는 것과 같은 모양.
export const templateBytes = new Uint8Array(readFileSync(new URL('../public/templates/absence-report.hwpx', import.meta.url)));
export const template = openTemplate(templateBytes);

/** 모든 칸을 채운 예시 값 */
export function sampleValues(overrides = {}) {
  return {
    ...emptyValues(),
    grade: '3', classNo: '2', number: '15', studentName: '홍길동', timing: 'after',
    startDate: '2026-12-07', endDate: '2026-12-08', days: '2', reason: '감기',
    evidenceDoctor: true, evidencePharmacy: false, evidenceOther: '진료비 영수증', disposal: 'shred',
    submitDate: '2026-12-09', guardianName: '홍판서', schoolName: '간성초등학교',
    absenceType: 'illness', teacherEvidence: ['의견서'], teacherEvidenceOther: '영수증',
    confirmMethod: 'phone', confirmDate: '2026-12-07', confirmHour: '9', confirmPerson: '어머니',
    issueDate: '2026-12-07', issuer: '속초의료원', teacherDate: '2026-12-09', teacherName: '남궁연',
    ...overrides,
  };
}

export const LONG_REASON = '독감(인플루엔자) 확진으로 인한 병원 진료 및 가정 내 요양과 격리 권고에 따른 등교 중지로 결석함';
