// Une partie dans un seul fichier, pour passer d'un appareil à l'autre : la seed en patch BPS depuis la ROM préparée (jamais la ROM),
// la sauvegarde, le journal du randomiseur et les notes du tracker. L'autre appareil refait la même seed avec sa propre ROM.
import { appliquerBps, crc32, sha256 } from './bps.js?v=12';
const MARQUE = 'IRONMON-PARTIE1\n', MAX = 1 << 26; // 64 Mo dépliés : une partie en fait quelques-uns
const B = 512;

/** Patch BPS de a vers b. Les fichiers d'une ROM DS changent de place : un morceau déplacé se retrouve par blocs de 512 octets. */
export async function creerBps(a, b) {
  let s = new Uint8Array(1 << 20), n = 0;
  const place = k => { if (n + k > s.length) { const t = new Uint8Array(Math.max(s.length * 2, n + k)); t.set(s.subarray(0, n)); s = t; } };
  const nombre = v => { place(8); for (;;) { const x = v % 128; v = Math.floor(v / 128); if (!v) { s[n++] = x | 128; return; } s[n++] = x; v--; } };
  const va = new DataView(a.buffer, a.byteOffset, a.length), vb = new DataView(b.buffer, b.byteOffset, b.length);
  // blocs de l'ancienne ROM, rangés par empreinte (les blocs unis, vides, ne servent à rien)
  const cle = (v, o) => { let h = 0; for (let i = 0; i < 64; i += 4) h = Math.imul(h ^ v.getInt32(o + i, true), 0x9E3779B1) + (h >>> 15) | 0; return h >>> 10; };
  const uni = (v, o) => { const x = v.getInt32(o, true); for (let i = 4; i < 64; i += 4) if (v.getInt32(o + i, true) !== x) return false; return true; };
  const table = new Int32Array(1 << 22).fill(-1);
  for (let o = 0; o + B <= a.length; o += B) if (!uni(va, o)) { const k = cle(va, o); if (table[k] < 0) table[k] = o; }
  let o = 0, neuf = 0, dec = 0, relS = 0; // dec : décalage entre les deux ROM ; neuf : début des octets pas encore écrits
  const ecrireNeuf = f => { if (f <= neuf) return; nombre((f - neuf - 1) * 4 + 1); place(f - neuf); s.set(b.subarray(neuf, f), n); n += f - neuf; };
  const pareils = (p, q) => { const d = p; while (p + 4 <= a.length && q + 4 <= b.length && va.getInt32(p, true) === vb.getInt32(q, true)) { p += 4; q += 4; } while (p < a.length && q < b.length && a[p] === b[q]) { p++; q++; } return p - d; };
  let pause = 0;
  while (o < b.length) {
    if (o - pause > 1 << 24) { pause = o; await new Promise(r => setTimeout(r)); } // la page reste vivante
    let p = o + dec, l = p >= 0 && p < a.length ? pareils(p, o) : 0;
    if (l < 16 && o % 4 === 0 && o + B <= b.length && !uni(vb, o)) {
      const q = table[cle(vb, o)]; if (q >= 0) { const m = pareils(q, o); if (m >= 64) { p = q; l = m; } }
    }
    if (l < 16) { o += l || 1; if (o % 4) o += Math.min(4 - o % 4, b.length - o); continue; }
    while (o > neuf && p > 0 && a[p - 1] === b[o - 1]) { o--; p--; l++; } // le début du morceau était juste avant
    ecrireNeuf(o);
    if (p === o) nombre((l - 1) * 4);
    else { nombre((l - 1) * 4 + 2); const d = p - relS; nombre(Math.abs(d) * 2 + (d < 0 ? 1 : 0)); relS = p + l; }
    dec = p - o; o += l; neuf = o;
  }
  ecrireNeuf(b.length);
  const corps = s.subarray(0, n); s = new Uint8Array(64); n = 0;
  for (const c of 'BPS1') s[n++] = c.charCodeAt(0);
  nombre(a.length); nombre(b.length); nombre(0);
  const r = new Uint8Array(n + corps.length + 12); r.set(s.subarray(0, n)); r.set(corps, n);
  const v = new DataView(r.buffer);
  v.setUint32(r.length - 12, crc32(a), true); v.setUint32(r.length - 8, crc32(b), true); v.setUint32(r.length - 4, crc32(r, r.length - 4), true);
  return r;
}

async function flux(o, t, max = Infinity) {
  const lecteur = new Blob([o]).stream().pipeThrough(t).getReader(), m = []; let n = 0;
  for (;;) { const { done, value } = await lecteur.read(); if (done) break; n += value.length; if (n > max) { lecteur.cancel(); throw new Error('Fichier de partie trop gros.'); } m.push(value); }
  const r = new Uint8Array(n); n = 0; for (const x of m) { r.set(x, n); n += x.length; } return r;
}
const possible = () => { if (typeof DecompressionStream === 'undefined') throw new Error('Ce navigateur est trop ancien pour transférer une partie. Mettez-le à jour, puis réessayez.'); };

/** Fabrique le fichier. infos : { jeu, difficulte } ; fichiers : { nom: octets } (sav, log, notes/…). */
export async function emballer(rom, seed, infos, fichiers) {
  possible();
  const tout = { bps: await creerBps(rom, seed), ...fichiers };
  const entete = { ...infos, rom: await sha256(rom), seed: await sha256(seed), fichiers: Object.entries(tout).map(([nom, o]) => [nom, o.length]) };
  const e = new TextEncoder().encode(JSON.stringify(entete) + '\n');
  const corps = await flux(new Blob([e, ...Object.values(tout)]), new CompressionStream('gzip'));
  const r = new Uint8Array(MARQUE.length + corps.length); r.set(new TextEncoder().encode(MARQUE)); r.set(corps, MARQUE.length); return r;
}
export const estPartie = o => new TextDecoder().decode(o.subarray(0, MARQUE.length)) === MARQUE;
/** Ouvre le fichier : { jeu, difficulte, rom, seed, fichiers: { nom: octets } }. Rien n'est encore refait. */
export async function deballer(o) {
  possible();
  const abime = () => new Error('Ce fichier de partie est abîmé ou incomplet. Exportez-le à nouveau depuis l\'autre appareil.');
  let d; try { d = await flux(o.subarray(MARQUE.length), new DecompressionStream('gzip'), MAX); } catch (e) { throw /trop gros/.test(e.message) ? e : abime(); }
  try {
    const f = d.indexOf(10), x = JSON.parse(new TextDecoder().decode(d.subarray(0, f))), r = {}; let p = f + 1;
    for (const [nom, t] of x.fichiers) { if (!Number.isInteger(t) || t < 0 || p + t > d.length) throw 0; r[nom] = d.slice(p, p + t); p += t; }
    if (p !== d.length || !r.bps) throw 0;
    return { ...x, fichiers: r };
  } catch (e) { throw abime(); }
}
/** Refait la seed depuis la ROM préparée de cet appareil ; l'empreinte tranche. */
export async function refaire(rom, partie) {
  if (await sha256(rom) !== partie.rom) throw new Error('Les deux appareils n\'ont pas la même version du jeu. Rechargez cette page sur les deux, puis exportez la partie à nouveau.');
  const seed = appliquerBps(rom, partie.fichiers.bps);
  if (await sha256(seed) !== partie.seed) throw new Error('La seed n\'a pas pu être refaite à l\'identique. Rien n\'a changé.');
  return seed;
}
