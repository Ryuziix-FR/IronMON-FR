// Décodeur VCDIFF (RFC 3284) tel que l'écrit xdelta3 : table de codes par défaut, sans compression secondaire,
// avec la somme Adler-32 de chaque fenêtre. Même décodeur que celui de l'appli Android (Vcdiff.java).
const NOOP = 0, ADD = 1, RUN = 2, COPY = 3;
const TABLE = (() => {
  const t = []; const m = (...v) => t.push(v);
  m(RUN, 0, 0, NOOP, 0, 0); m(ADD, 0, 0, NOOP, 0, 0);
  for (let s = 1; s <= 17; s++) m(ADD, s, 0, NOOP, 0, 0);
  for (let k = 0; k < 9; k++) { m(COPY, 0, k, NOOP, 0, 0); for (let s = 4; s <= 18; s++) m(COPY, s, k, NOOP, 0, 0); }
  for (let k = 0; k < 6; k++) for (let a = 1; a <= 4; a++) for (let c = 4; c <= 6; c++) m(ADD, a, 0, COPY, c, k);
  for (let k = 6; k < 9; k++) for (let a = 1; a <= 4; a++) m(ADD, a, 0, COPY, 4, k);
  for (let k = 0; k < 9; k++) m(COPY, 4, k, ADD, 1, 0);
  return t;
})();
const abime = quoi => new Error('Patch intégré illisible (' + quoi + ').');
function adler32(o, debut, n) {
  let a = 1, b = 0, p = debut; const fin = debut + n;
  while (p < fin) { const k = Math.min(fin, p + 3800); for (; p < k; p++) { a += o[p]; b += a; } a %= 65521; b %= 65521; }
  return ((b << 16) | a) >>> 0;
}
export function appliquerVcdiff(source, patch) {
  let pos = 0;
  const entier = () => { let v = 0; for (;;) { const x = patch[pos++]; if (x === undefined) throw abime('fin inattendue'); v = v * 128 + (x & 0x7F); if (!(x & 0x80)) return v; } };
  if (patch.length < 5 || patch[0] !== 0xD6 || patch[1] !== 0xC3 || patch[2] !== 0xC4) throw abime("ce n'est pas un patch xdelta");
  pos = 4; const entete = patch[pos++];
  if (entete & 3) throw abime('compression non gérée');
  if (entete & 4) { const l = entier(); pos += l; }
  const debut = pos; let total = 0;
  while (pos < patch.length) { const fen = patch[pos++]; if (fen & 3) { entier(); entier(); } const l = entier(), q = pos; total += entier(); pos = q + l; }
  const out = new Uint8Array(total);
  pos = debut; let ecrit = 0, numero = 0;
  while (pos < patch.length) {
    numero++;
    const fen = patch[pos++]; let slen = 0, spos = 0;
    if (fen & 3) { slen = entier(); spos = entier(); }
    const longueur = entier(), depart = pos, tlen = entier();
    if (patch[pos++] !== 0) throw abime('sections compressées');
    const dlen = entier(), ilen = entier(), alen = entier();
    let attendue = 0; if (fen & 4) { attendue = ((patch[pos] << 24) | (patch[pos + 1] << 16) | (patch[pos + 2] << 8) | patch[pos + 3]) >>> 0; pos += 4; }
    let dp = pos, ip = dp + dlen, ap = ip + ilen; const fin = ap + alen, dFin = ip, iFin = ap, aFin = fin;
    if (fin - depart !== longueur || fin > patch.length) throw abime('fenêtre ' + numero);
    let seg = null;
    if (fen & 1) { if (spos + slen > source.length) throw new Error('La ROM est trop courte pour le patch.'); seg = source; }
    else if (fen & 2) { if (spos + slen > ecrit) throw abime('fenêtre ' + numero); seg = out; }
    const proche = [0, 0, 0, 0], meme = new Float64Array(768); let cas = 0, tp = 0; const base = ecrit;
    while (ip < iFin) {
      const code = TABLE[patch[ip++]];
      for (let moitie = 0; moitie < 2; moitie++) {
        const type = code[moitie * 3]; if (type === NOOP) continue;
        let taille = code[moitie * 3 + 1]; const mode = code[moitie * 3 + 2];
        if (taille === 0) { pos = ip; taille = entier(); ip = pos; }
        if (tp + taille > tlen) throw abime('fenêtre ' + numero);
        if (type === ADD) { out.set(patch.subarray(dp, dp + taille), base + tp); dp += taille; tp += taille; }
        else if (type === RUN) { out.fill(patch[dp++], base + tp, base + tp + taille); tp += taille; }
        else {
          const ici = slen + tp; let adr; pos = ap;
          if (mode === 0) adr = entier(); else if (mode === 1) adr = ici - entier(); else if (mode < 6) adr = proche[mode - 2] + entier(); else adr = meme[(mode - 6) * 256 + patch[pos++]];
          ap = pos;
          if (adr < 0 || adr >= ici) throw abime('fenêtre ' + numero);
          proche[cas] = adr; cas = (cas + 1) & 3; meme[adr % 768] = adr;
          let reste = taille;
          if (adr < slen) { const k = Math.min(reste, slen - adr); out.set(seg.subarray(spos + adr, spos + adr + k), base + tp); tp += k; reste -= k; adr = slen; }
          if (reste > 0) {
            const de = base + (adr - slen), vers = base + tp;
            if (de + reste <= vers) out.copyWithin(vers, de, de + reste); else for (let k = 0; k < reste; k++) out[vers + k] = out[de + k];
            tp += reste;
          }
        }
      }
    }
    if (tp !== tlen || dp !== dFin || ap !== aFin) throw abime('fenêtre ' + numero);
    if ((fen & 4) && adler32(out, base, tlen) !== attendue) throw abime('somme de contrôle fausse, fenêtre ' + numero);
    ecrit += tlen; pos = fin;
  }
  return out;
}
