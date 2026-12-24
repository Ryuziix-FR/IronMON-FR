// Patch BPS (même format que Bps.kt de l'appli Android). Rend la ROM patchée ; lève une erreur si un contrôle échoue.
const TABLE_CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(o, fin = o.length) { let c = 0xFFFFFFFF; for (let i = 0; i < fin; i++) c = TABLE_CRC[(c ^ o[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
export function appliquerBps(source, patch) {
  if (String.fromCharCode(...patch.subarray(0, 4)) !== 'BPS1') throw new Error('Patch illisible.');
  let p = 4;
  const nombre = () => { let v = 0, pas = 1; for (;;) { const x = patch[p++]; v += (x & 0x7F) * pas; if (x & 0x80) return v; pas *= 128; v += pas; } };
  const tailleSource = nombre(), tailleCible = nombre(), meta = nombre(); p += meta;
  if (source.length !== tailleSource) throw new Error('Cette ROM n\'a pas la taille attendue.');
  const vue = new DataView(patch.buffer, patch.byteOffset + patch.length - 12, 12);
  if (crc32(source) !== vue.getUint32(0, true)) throw new Error('Cette ROM n\'est pas la bonne version du jeu.');
  const cible = new Uint8Array(tailleCible);
  let o = 0, relS = 0, relC = 0; const fin = patch.length - 12;
  while (p < fin) {
    const d = nombre(), action = d & 3; let n = (d >> 2) + 1;
    if (action === 0) { cible.set(source.subarray(o, o + n), o); o += n; }
    else if (action === 1) { cible.set(patch.subarray(p, p + n), o); p += n; o += n; }
    else { const v = nombre(); const dep = (v & 1 ? -1 : 1) * (v >> 1);
      if (action === 2) { relS += dep; cible.set(source.subarray(relS, relS + n), o); relS += n; o += n; }
      else { relC += dep; while (n--) cible[o++] = cible[relC++]; } }
  }
  if (crc32(cible) !== vue.getUint32(4, true)) throw new Error('Le patch n\'a pas donné le bon résultat.');
  return cible;
}
export async function sha256(o) { const h = await crypto.subtle.digest('SHA-256', o); return [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, '0')).join(''); }
export async function sha1(o) { const h = await crypto.subtle.digest('SHA-1', o); return [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, '0')).join(''); }
