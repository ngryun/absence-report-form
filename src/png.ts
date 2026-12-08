/**
 * PNG 그림과 base64 — 서명 그림을 주고받을 때, 받은 것이 정말 PNG 인지 확인하는 데 쓴다.
 * DOM 을 쓰지 않는다 (atob/btoa 만) — 테스트(Node)에서 그대로 돌린다.
 */

export function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** base64 글자를 바이트로. 「data:image/png;base64,」 머리가 붙어 있어도 된다. 잘못된 글자면 null. */
export function decodeBase64(text: string): Uint8Array<ArrayBuffer> | null {
  try {
    const binary = atob(text.replace(/^data:image\/png;base64,/, '').trim());
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

/** PNG 의 가로·세로 화소 수. PNG 가 아니거나 터무니없는 크기면 null. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 33 || signature.some((byte, i) => bytes[i] !== byte)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  return width > 0 && height > 0 && width <= 4000 && height <= 4000 ? { width, height } : null;
}
