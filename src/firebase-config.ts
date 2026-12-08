/**
 * 보호자 서명 보관소(Firebase Firestore) 설정.
 *
 * 여기 적는 웹 API 키는 비밀이 아니다 (웹 페이지에 그대로 실려 나가는 값이다). 누가 무엇을 읽고 쓸 수 있는지는
 * firestore.rules 가 정한다 — 서명 문서를 이름을 알 때만 하나씩 읽고, 정해진 모양으로 한 번만 만들 수 있다.
 *
 * 둘 다 비워 두면 「보호자 서명 받기」 기능이 꺼진다 (나머지는 그대로 쓸 수 있다).
 */
export const firebaseConfig = {
  projectId: 'absence-sign-gcmjwh',
  apiKey: 'AIzaSyBgHy2I4GguDaMC1Vshp75luPKxivkE4rc',
};
