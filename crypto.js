// sec 投递信封：ECDH P-256 一次性密钥 + HKDF-SHA256 + AES-256-GCM（与 internal/drop/envelope.go 一致）。
// 浏览器和 Node（测试）共用。只用 WebCrypto，不依赖任何第三方库。
const enc = new TextEncoder();
const INFO = 'sec-drop v1';

export function b64u(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function unb64u(str) {
  let s = str.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Uint8Array.from(atob(s), c => c.charCodeAt(0));
}

// seal 把 payload（{t, r, d, val}）加密成可以贴进 issue 的信封文本。
export async function seal(pubB64, keyId, payload) {
  const subtle = globalThis.crypto.subtle;
  const pubRaw = unb64u(pubB64);
  const pub = await subtle.importKey('raw', pubRaw, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const eph = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const epkRaw = new Uint8Array(await subtle.exportKey('raw', eph.publicKey));
  const shared = await subtle.deriveBits({ name: 'ECDH', public: pub }, eph.privateKey, 256);
  const hk = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  const salt = new Uint8Array(epkRaw.length + pubRaw.length);
  salt.set(epkRaw);
  salt.set(pubRaw, epkRaw.length);
  const key = await subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode(INFO) },
    hk, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const pt = enc.encode(JSON.stringify({ v: 1, ts: Math.floor(Date.now() / 1000), ...payload }));
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(INFO + '|' + keyId) }, key, pt);
  const env = JSON.stringify({ v: 1, k: keyId, epk: b64u(epkRaw), iv: b64u(iv), ct: b64u(ct) });
  const body = b64u(enc.encode(env)).match(/.{1,64}/g).join('\n');
  return '-----BEGIN SEC DROP-----\n' + body + '\n-----END SEC DROP-----';
}
