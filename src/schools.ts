/**
 * 양식을 고를 수 있는 학교들. 양식 파일은 public/templates/<id>.hwpx 에 둔다.
 *
 * 학교를 더하려면: 학교에서 받은 HWPX 를 `tools/add-template.mjs` 로 다듬어 넣고 여기에 한 줄을 더한다.
 * (README 의 「학교 양식 더하기」)
 */
export interface School {
  /** 양식 파일 이름이자 저장·주소(?school=)에 쓰는 이름 — 영문 소문자와 붙임표 */
  id: string;
  /** 화면에 보이는 학교 이름 */
  name: string;
}

/** 가나다 순. */
export const SCHOOLS: readonly School[] = [
  { id: 'ganseong-es', name: '간성초등학교' },
  { id: 'geoseong-es', name: '거성초등학교' },
  { id: 'goseong-ms', name: '고성중학교' },
  { id: 'ayajin-es', name: '아야진초등학교' },
  { id: 'inheung-es', name: '인흥초등학교' },
  { id: 'cheonjin-es', name: '천진초등학교' },
];

export const DEFAULT_SCHOOL = 'ganseong-es';

export function findSchool(id: unknown): School | null {
  return SCHOOLS.find((school) => school.id === id) ?? null;
}

/** 양식 파일의 자리 (배포 주소 기준 상대 경로). */
export function templatePath(id: string): string {
  return `templates/${id}.hwpx`;
}
