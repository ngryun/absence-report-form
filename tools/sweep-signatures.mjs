/**
 * 보관 기간(30일)이 지난 보호자 서명을 서버에서 지운다.
 *
 * Firestore 의 자동 삭제(TTL 정책)는 결제를 켠 프로젝트에서만 쓸 수 있어, 이 작업을 매일 돌린다
 * (.github/workflows/sweep-signatures.yml). 비밀 키는 필요 없다 — 규칙(firestore.rules)이 지난 문서에만
 * 찾기·지우기를 허락한다.
 *
 *   node --experimental-strip-types tools/sweep-signatures.mjs
 */
import { signingConfigured, sweepExpired } from '../src/sign-server.ts';

if (!signingConfigured()) {
  console.log('서명 보관소가 설정되어 있지 않습니다 — 할 일이 없습니다.');
  process.exit(0);
}

let total = 0;
for (let round = 0; round < 40; round += 1) {
  const deleted = await sweepExpired();
  total += deleted;
  if (deleted === 0) break;
}
console.log(`보관 기간이 지난 서명 ${total}건을 지웠습니다.`);
