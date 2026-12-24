// IronMON FR, version web d'essai (Rouge Feu). Même cœur que l'appli Android (coeur.c + mGBA + Lua, en WebAssembly),
// même tracker, même randomiseur (le JAR du PC, exécuté par CheerpJ). Tout reste dans le navigateur.
import { appliquerBps, sha256, sha1 } from './bps.js';

const $ = id => document.getElementById(id);
const lire = async u => { const r = await fetch(u); if (!r.ok) throw new Error('Fichier introuvable : ' + u); return new Uint8Array(await r.arrayBuffer()); };

// ---------- rangement local (IndexedDB) ----------
const base = new Promise((ok, non) => { const r = indexedDB.open('ironmon-fr', 1); r.onupgradeneeded = () => r.result.createObjectStore('f'); r.onsuccess = () => ok(r.result); r.onerror = () => non(r.error); });
const fiche = async (mode, f) => { const b = await base; return new Promise((ok, non) => { const t = b.transaction('f', mode); const r = f(t.objectStore('f')); t.oncomplete = () => ok(r.result); t.onerror = () => non(t.error); }); };
const lu = cle => fiche('readonly', s => s.get(cle));
const ecrit = (cle, v) => fiche('readwrite', s => s.put(v, cle));
const efface = cle => fiche('readwrite', s => s.delete(cle));
const cles = () => fiche('readonly', s => s.getAllKeys());

// ---------- accueil ----------
let jeu, difficulte, occupe = false, message = '';
const prefs = { get d() { return localStorage.getItem('difficulte') }, set d(v) { localStorage.setItem('difficulte', v) } };

async function afficher() {
  const pret = !!(await lu(jeu.id + '/base'));
  const seed = pret && !!(await lu(`${jeu.id}/seed/${difficulte.id}`));
  const p = $('pageJeu'); p.innerHTML = '';
  const ajoute = (balise, classe, texte) => { const e = document.createElement(balise); e.className = classe; e.textContent = texte; p.appendChild(e); return e; };
  ajoute('div', 'clair', `${jeu.nom} · ${jeu.detail}`).style.marginTop = '22px';
  ajoute('div', 'etat', message || (pret ? 'Votre ROM est prête.' : `Pour commencer, choisissez votre ROM du jeu (fichier .gba) :\n${jeu.voulue}.`));
  if (!pret) {
    const l = ajoute('label', 'b', `Choisir ma ROM ${jeu.nom}`);
    const i = document.createElement('input'); i.type = 'file'; l.appendChild(i);
    i.onchange = () => i.files[0] && travail('Vérification de la ROM et pose du patch…', () => importer(i.files[0]));
  }
  ajoute('div', 'clair', 'Difficulté').style.marginTop = '22px';
  const bases = jeu.difficultes.filter(d => !d.duoDe);
  for (let i = 0; i < bases.length; i += 3) {
    const r = ajoute('div', 'rangee', '');
    for (const d of bases.slice(i, i + 3)) {
      const b = document.createElement('button'); b.className = 'b' + (d.id === difficulte.id ? ' choisi' : ''); b.textContent = d.nom;
      b.onclick = () => { if (occupe) return; difficulte = d; prefs.d = d.id; message = ''; afficher(); };
      r.appendChild(b);
    }
  }
  if (seed) ajoute('button', 'b', `Continuer · ${difficulte.nom}`).onclick = () => !occupe && jouer();
  const n = ajoute('button', 'b orange', `Nouvelle partie · ${difficulte.nom}`); n.disabled = !pret;
  n.onclick = () => !occupe && travail('Création de la seed…\n(le premier lancement demande une dizaine de secondes)', () => creerSeed(false)).then(ok => ok && jouer());
}

async function travail(attente, tache) {
  occupe = true; message = attente; await afficher();
  try { await tache(); message = ''; return true; }
  catch (e) { console.error(e); message = e && e.message ? e.message : String(e); return false; }
  finally { occupe = false; await afficher(); }
}

async function importer(fichier) {
  const rom = new Uint8Array(await fichier.arrayBuffer());
  let derniere = 'Cette ROM n\'est pas reconnue.';
  for (const o of jeu.origines) {
    try {
      const source = new Uint8Array(o.taille).fill(0xFF); source.set(rom.subarray(0, Math.min(rom.length, o.utile)));
      let r = source;
      for (const p of o.patchs) r = appliquerBps(r, await lire(`jeux/${jeu.id}/${p}`));
      if (await sha256(r) !== o.sha256Patchee) throw new Error('Le patch n\'a pas donné le bon résultat.');
      await ecrit(jeu.id + '/base', r); return;
    } catch (e) { derniere = e.message; }
  }
  throw new Error(derniere + `\nIl faut : ${jeu.voulue}.`);
}

// ---------- randomiseur (Java dans le navigateur) ----------
let javaPret = null;
function java() {
  return javaPret ??= (async () => {
    await new Promise((ok, non) => { const s = document.createElement('script'); s.src = 'https://cjrtnc.leaningtech.com/3.0/cj3loader.js'; s.onload = ok; s.onerror = () => non(new Error('Le randomiseur n\'a pas pu se charger (connexion Internet nécessaire).')); document.head.appendChild(s); });
    await cheerpjInit({ status: 'none' });
    cheerpOSAddStringFile('/str/rando.jar', await lire(`jeux/${jeu.id}/rando.jar`));
    cheerpOSAddStringFile('/str/lanceur.jar', await lire(`jeux/${jeu.id}/lanceur.jar`));
  })();
}
/** Crée la seed de la difficulté choisie ; garderSauvegarde : la sauvegarde du jeu est conservée (reset devant les Balls). */
async function creerSeed(garderSauvegarde) {
  const rom = await lu(jeu.id + '/base'); if (!rom) throw new Error('ROM absente.');
  await java();
  cheerpOSAddStringFile('/str/base.gba', rom);
  cheerpOSAddStringFile('/str/preset.rnqs', await lire(`jeux/${jeu.id}/${difficulte.preset}`));
  const code = await cheerpjRunMain('fr.ironmon.rando.Lanceur', '/str/rando.jar:/str/lanceur.jar', '/str/base.gba', '/str/preset.rnqs', '/files/seed.gba', '0');
  if (code !== 0) throw new Error('Le randomiseur s\'est arrêté (code ' + code + ').');
  const seed = new Uint8Array(await (await cjFileBlob('/files/seed.gba')).arrayBuffer());
  if (seed.length < 1 << 20) throw new Error('Le randomiseur n\'a pas produit de seed.');
  const journal = new Uint8Array(await (await cjFileBlob('/files/seed.gba.log')).arrayBuffer());
  await ecrit(`${jeu.id}/seed/${difficulte.id}`, seed);
  await ecrit(`${jeu.id}/log/${difficulte.id}`, journal);
  if (!garderSauvegarde) await efface(`${jeu.id}/sav/${difficulte.id}`);
}

// ---------- jeu ----------
const BITS = { A: 1, B: 2, Select: 4, Start: 8, Right: 16, Left: 32, Up: 64, Down: 128, R: 256, L: 512 };
const JEU_L = 240, JEU_H = 160, TRACKER_L = 150, ECH = 4;
const ETROIT = /iPhone|iPad|Macintosh/.test(navigator.userAgent) ? 0.82 : 0.86;
let M, api, tourne = false, vitesse = 1, touches = 0, forcees = 0;
let calque, ctxCalque, images = new Map(), derniereListe = null, aRedessiner = false;
let souris = { x: 0, y: 0, bas: false, vues: 0, relache: false }, crans = 0;
let audio, prochainSon = 0, trackerGarde = new Map();

async function chargerCoeur() {
  if (M) return;
  const creer = (await import('./coeur/ironmon.js')).default;
  M = await creer({ locateFile: f => 'coeur/' + f, print: t => console.log(t), printErr: t => console.warn(t) });
  const c = M.cwrap;
  api = {
    demarrer: c('coeur_demarrer', 'number', ['string', 'string', 'string', 'string', 'string']), image: c('coeur_image', null, ['number', 'number', 'number', 'number', 'number']),
    video: c('coeur_video', 'number', []), audio: c('coeur_audio', 'number', ['number', 'number']), sauver: c('coeur_sauver', 'number', []), arreter: c('coeur_arreter', null, []),
    molette: c('coeur_molette', null, ['number']), choixDemande: c('coeur_choix_demande', 'number', []), choixReponse: c('coeur_choix_reponse', null, ['number']),
    dessin: c('web_dessin', 'number', []), dessinTaille: c('web_dessin_taille', 'number', []), erreur: c('web_erreur', 'string', []), demandeSeed: c('web_demande_seed', 'number', []),
  };
  // tracker : tous ses fichiers, puis par-dessus les réglages du joueur gardés d'une fois sur l'autre
  const [index, bloc] = await Promise.all([fetch(`jeux/${jeu.id}/tracker.json`).then(r => r.json()), lire(`jeux/${jeu.id}/tracker.bin`)]);
  const faits = new Set();
  const dossier = ch => { const d = ch.slice(0, ch.lastIndexOf('/')); if (!faits.has(d)) { M.FS.mkdirTree(d); faits.add(d); } };
  for (const [nom, pos, taille] of index) { const ch = '/tracker/' + nom; dossier(ch); M.FS.writeFile(ch, bloc.subarray(pos, pos + taille)); }
  const prefixe = jeu.id + '/tracker/';
  for (const cle of await cles()) if (typeof cle === 'string' && cle.startsWith(prefixe)) {
    const ch = '/tracker/' + cle.slice(prefixe.length), d = await lu(cle); dossier(ch); M.FS.writeFile(ch, d); trackerGarde.set(ch, d.length + ':' + d[d.length >> 1]);
  }
  M.FS.mkdirTree('/jeu');
  api.son = M._malloc(4096 * 4);
}

let cheminSeed, cheminSav, savGardee = '';
async function lancerSeed() {
  const nom = difficulte.seed;
  const seed = await lu(`${jeu.id}/seed/${difficulte.id}`), journal = await lu(`${jeu.id}/log/${difficulte.id}`), sav = await lu(`${jeu.id}/sav/${difficulte.id}`);
  cheminSeed = `/jeu/${nom}.gba`; cheminSav = `/jeu/${nom}.sav`;
  M.FS.writeFile(cheminSeed, seed);
  if (journal) M.FS.writeFile(cheminSeed + '.log', journal);
  try { M.FS.unlink(cheminSav); } catch (e) {}
  if (sav) M.FS.writeFile(cheminSav, sav);
  savGardee = sav ? empreinte(sav) : '';
  if (!api.demarrer(cheminSeed, cheminSav, '/tracker', nom, (await sha1(seed)).toUpperCase())) throw new Error('Le jeu n\'a pas démarré.');
  images.clear(); derniereListe = null;
}
const empreinte = o => { let h = o.length; for (let i = 0; i < o.length; i += 97) h = (h * 31 + o[i]) | 0; return h + ''; };

/** Sauvegarde du jeu et réglages du tracker : recopiés dans le rangement local quand ils changent. */
async function garder() {
  if (!M) return;
  api.sauver();
  try { const s = M.FS.readFile(cheminSav); const e = empreinte(s); if (e !== savGardee) { savGardee = e; await ecrit(`${jeu.id}/sav/${difficulte.id}`, s); } } catch (e) {}
  for (const d of ['/tracker', '/tracker/ironmon_tracker']) for (const f of M.FS.readdir(d)) {
    if (!/\.(ini|tdat|txt|json)$/i.test(f)) continue;
    const ch = d + '/' + f; let o; try { o = M.FS.readFile(ch); } catch (e) { continue; }
    const e = o.length + ':' + o[o.length >> 1] + ':' + empreinte(o);
    if (trackerGarde.get(ch) !== e) { const premier = !trackerGarde.has(ch); trackerGarde.set(ch, e); if (!premier) await ecrit(jeu.id + '/tracker/' + ch.slice(9), o); }
  }
}

async function jouer() {
  occupe = true; message = 'Chargement…'; await afficher();
  try {
    audio ??= new (window.AudioContext || window.webkitAudioContext)(); audio.resume();
    await chargerCoeur(); await lancerSeed();
    // premier passage : noter l'état des fichiers du tracker sans rien écrire
    await garder();
  } catch (e) { console.error(e); message = e.message || String(e); occupe = false; return afficher(); }
  occupe = false; message = '';
  $('accueil').style.display = 'none'; $('jeu').style.display = 'block';
  disposer(); tourne = true; dernier = performance.now(); retard = 0; requestAnimationFrame(boucle);
}
function quitter() { tourne = false; garder().then(() => { api.arreter(); $('jeu').style.display = 'none'; $('accueil').style.display = 'block'; voile(null); afficher(); }); }

const DUREE = 1000 * 280896 / 16777216;
let dernier = 0, retard = 0, compteur = 0, enPause = false;
function boucle(t) {
  if (!tourne) return;
  requestAnimationFrame(boucle);
  if (enPause) { dernier = t; return; }
  retard += Math.min(t - dernier, 100) * vitesse; dernier = t;
  let n = 0;
  while (retard >= DUREE && n < 4 * vitesse) { retard -= DUREE; uneImage(n === 0); n++; }
  if (retard > DUREE * 4) retard = 0;
  if (n) peindre();
}
function uneImage(premiere) {
  if (crans) { const c = Math.sign(crans); crans -= c; api.molette(c); }
  api.image(forcees > 0 ? (forcees--, combinaison) : touches, souris.x, souris.y, souris.bas ? 1 : 0, 1);
  if (souris.bas && ++souris.vues >= 4 && souris.relache) { souris.bas = false; souris.relache = false; }
  const n = api.audio(api.son, 4096);
  if (n > 0 && vitesse === 1 && audio.state === 'running') son(n);
  const p = api.dessin(); if (p) { derniereListe = M.HEAPU8.slice(p, p + api.dessinTaille()); aRedessiner = true; }
  if (++compteur % 300 === 0) garder();
  if (api.demandeSeed()) nouvelleSeed();
  const d = api.choixDemande(); if (d) choisir(M.UTF8ToString(d));
}
function son(n) {
  const b = audio.createBuffer(2, n, 48000), g = b.getChannelData(0), d = b.getChannelData(1), h = M.HEAP16, o = api.son >> 1;
  for (let i = 0; i < n; i++) { g[i] = h[o + 2 * i] / 32768; d[i] = h[o + 2 * i + 1] / 32768; }
  const t = audio.currentTime;
  if (prochainSon < t + 0.01) prochainSon = t + 0.05;
  if (prochainSon > t + 0.3) return;
  const s = audio.createBufferSource(); s.buffer = b; s.connect(audio.destination); s.start(prochainSon); prochainSon += n / 48000;
}
async function nouvelleSeed() {
  enPause = true; voile('Création de la nouvelle seed…');
  try { await garder(); api.arreter(); await creerSeed(true); await lancerSeed(); voile(null); }
  catch (e) { console.error(e); voile((e.message || e) + '\n\nTouchez pour revenir à l\'accueil.', quitter); }
  enPause = false;
}

// ---------- dessin ----------
let ctxEcran, ctxTracker, imageJeu, tamponJeu;
const coul = c => `rgba(${c >>> 16 & 255},${c >>> 8 & 255},${c & 255},${(c >>> 24) / 255})`;
function image(chemin) {
  if (images.has(chemin)) return images.get(chemin);
  images.set(chemin, null);
  let o; try { o = M.FS.readFile(chemin); } catch (e) { return null; }
  createImageBitmap(new Blob([o])).then(b => { images.set(chemin, b); aRedessiner = true; }).catch(() => {});
  return null;
}
function dessinerListe(l) {
  const v = new DataView(l.buffer, l.byteOffset, l.length), c = ctxCalque, dec = new TextDecoder();
  let p = 0; const e = () => { const x = v.getInt32(p, true); p += 4; return x; };
  const chaine = () => { const n = e(); const s = dec.decode(l.subarray(p, p + n)); p += n; return s; };
  c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, calque.width, calque.height); c.setTransform(ECH, 0, 0, ECH, 0, 0);
  c.imageSmoothingEnabled = false; c.lineWidth = 1; c.lineCap = 'square';
  while (p < l.length) {
    switch (l[p++]) {
      case 1: { const x = e(), y = e(), w = e(), h = e(), trait = e(), fond = e();
        if (fond >>> 24) { c.fillStyle = coul(fond); c.fillRect(x + 1, y + 1, w - 1, h - 1); }
        if (trait >>> 24) { c.fillStyle = coul(trait); c.fillRect(x, y, w + 1, 1); c.fillRect(x, y + h, w + 1, 1); c.fillRect(x, y + 1, 1, h - 1); c.fillRect(x + w, y + 1, 1, h - 1); } break; }
      case 2: { const x1 = e(), y1 = e(), x2 = e(), y2 = e(); const k = coul(e());
        if (x1 === x2 || y1 === y2) { c.fillStyle = k; c.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1) + 1, Math.abs(y2 - y1) + 1); }
        else { c.strokeStyle = k; c.beginPath(); c.moveTo(x1 + .5, y1 + .5); c.lineTo(x2 + .5, y2 + .5); c.stroke(); } break; }
      case 3: { const x = e(), y = e(); c.fillStyle = coul(e()); c.fillRect(x, y, 1, 1); break; }
      case 4: { const x = e(), y = e(), w = e(), h = e(), trait = e(), fond = e();
        c.beginPath(); c.ellipse(x + .5 + w / 2, y + .5 + h / 2, w / 2, h / 2, 0, 0, 6.2832);
        if (fond >>> 24) { c.fillStyle = coul(fond); c.fill(); } if (trait >>> 24) { c.strokeStyle = coul(trait); c.stroke(); } break; }
      case 5: { const x = e(), y = e(), k = e(), taille = e(); const texte = chaine(); chaine(); const style = chaine();
        c.fillStyle = coul(k); c.font = `${style.includes('italic') ? 'italic ' : ''}${style.includes('bold') ? 'bold ' : ''}${taille * 1.08}px -apple-system, Roboto, "Segoe UI", sans-serif`;
        // l'appli Android écrit en police étroite (Roboto Condensed) ; ici on resserre la police du système d'autant
        c.save(); c.translate(x + 1.6, y + taille * 1.08 + 0.6); c.scale(ETROIT, 1); c.fillText(texte, 0, 0); c.restore(); break; }
      case 6: { const b = image(chaine()); const x = e(), y = e(), w = e(), h = e(); if (b) c.drawImage(b, x, y, w < 0 ? b.width : w, h < 0 ? b.height : h); break; }
      case 7: { const b = image(chaine()); const ox = e(), oy = e(), ol = e(), oh = e(), x = e(), y = e(), w = e(), h = e();
        if (b) c.drawImage(b, ox, oy, ol, oh, x, y, w < 0 ? ol : w, h < 0 ? oh : h); break; }
      case 8: images.clear(); break;
      case 9: { const n = e(); c.beginPath(); for (let i = 0; i < n; i++) { const x = e() + .5, y = e() + .5; i ? c.lineTo(x, y) : c.moveTo(x, y); } c.closePath();
        const trait = e(), fond = e(); if (fond >>> 24) { c.fillStyle = coul(fond); c.fill(); } if (trait >>> 24) { c.strokeStyle = coul(trait); c.stroke(); } break; }
      default: return;
    }
  }
}
function peindre() {
  if (aRedessiner && derniereListe) { aRedessiner = false; dessinerListe(derniereListe); }
  const p = api.video(); if (!p) return;
  imageJeu.data.set(M.HEAPU8.subarray(p, p + JEU_L * JEU_H * 4));
  const d = imageJeu.data; for (let i = 3; i < d.length; i += 4) d[i] = 255;
  tamponJeu.getContext('2d').putImageData(imageJeu, 0, 0);
  ctxEcran.imageSmoothingEnabled = false;
  ctxEcran.drawImage(tamponJeu, 0, 0, JEU_L * ECH, JEU_H * ECH);
  ctxEcran.drawImage(calque, 0, 0, JEU_L * ECH, JEU_H * ECH, 0, 0, JEU_L * ECH, JEU_H * ECH);
  ctxTracker.clearRect(0, 0, TRACKER_L * ECH, JEU_H * ECH);
  ctxTracker.drawImage(calque, JEU_L * ECH, 0, TRACKER_L * ECH, JEU_H * ECH, 0, 0, TRACKER_L * ECH, JEU_H * ECH);
  const err = api.erreur(); if (err && !erreurVue) { erreurVue = true; voile('Le tracker s\'est arrêté :\n' + err.slice(0, 400) + '\n\nTouchez pour continuer sans lui.', () => voile(null)); }
}
let erreurVue = false;

// ---------- écran tactile ----------
const boutons = []; let combinaison = 0;
function creerBoutons() {
  const def = [['A', 'A', 1], ['B', 'B', 1], ['L', 'L', 0], ['R', 'R', 0], ['START', 'Start', 0], ['SELECT', 'Select', 0], ['»', null, 0], ['≡', null, 0]];
  for (const [texte, touche, rond] of def) {
    const e = document.createElement('div'); e.className = 't' + (rond ? ' rond' : ''); e.textContent = texte; $('jeu').appendChild(e);
    boutons.push({ e, masque: touche ? BITS[touche] : 0, texte });
  }
  combinaison = jeu.combinaison.reduce((m, t) => m | BITS[t], 0);
}
function place(e, x, y, w, h) { Object.assign(e.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px', fontSize: Math.min(h * 0.42, w * 0.3) + 'px' }); }
function disposer() {
  const W = innerWidth, H = innerHeight, ecran = $('ecran'), tr = $('tracker');
  const b = Object.fromEntries(boutons.map(x => [x.texte, x.e]));
  if (H >= W) { // portrait : jeu en haut, tracker dessous à gauche, petites touches à droite, croix et A/B en bas
    const hJeu = Math.min(W * 2 / 3, H * 0.36); const lJeu = hJeu * 1.5, xJeu = (W - lJeu) / 2;
    place(ecran, xJeu, 0, lJeu, hJeu);
    let hT = Math.min(H * 0.34, (W * 0.6) * 160 / 150), lT = hT * 150 / 160;
    place(tr, 4, hJeu + 4, lT, hT);
    const xP = lT + 12, lP = W - xP - 8, hP = (hT - 3 * 8) / 4;
    place(b.L, xP, hJeu + 4, lP / 2 - 4, hP); place(b.R, xP + lP / 2 + 4, hJeu + 4, lP / 2 - 4, hP);
    place(b.START, xP, hJeu + 4 + hP + 8, lP, hP); place(b.SELECT, xP, hJeu + 4 + 2 * (hP + 8), lP, hP);
    place(b['»'], xP, hJeu + 4 + 3 * (hP + 8), lP / 2 - 4, hP); place(b['≡'], xP + lP / 2 + 4, hJeu + 4 + 3 * (hP + 8), lP / 2 - 4, hP);
    const yB = hJeu + hT + 14, hB = H - yB - 10, c = Math.min(hB, W * 0.46);
    place($('croix'), 10, yB + (hB - c) / 2, c, c);
    const r = Math.min(c * 0.5, W * 0.21);
    place(b.A, W - r - 12, yB + (hB - c) / 2 + c * 0.08, r, r); place(b.B, W - 2 * r - 26, yB + (hB - c) / 2 + c - r - c * 0.08, r, r);
  } else { // paysage : tracker à gauche, jeu au milieu, touches de part et d'autre en bas
    const hT = H * 0.62, lT = hT * 150 / 160; place(tr, 4, 4, lT, hT);
    const lJeu = Math.min(W - lT - 8 - W * 0.2, H * 1.5), hJeu = lJeu / 1.5; place(ecran, lT + 8, 0, lJeu, hJeu);
    const c = Math.min(H - hT - 16, lT); place($('croix'), 4 + (lT - c) / 2, hT + 10, c, c);
    const xD = lT + 8 + lJeu + 6, lD = W - xD - 6, r = Math.min(lD * 0.48, H * 0.2);
    place(b.A, xD + lD - r, H * 0.42, r, r); place(b.B, xD, H * 0.42 + r * 0.6, r, r);
    const hP = H * 0.09; place(b.L, xD, 6, lD / 2 - 3, hP); place(b.R, xD + lD / 2 + 3, 6, lD / 2 - 3, hP);
    place(b.START, xD, 12 + hP, lD, hP); place(b.SELECT, xD, 18 + 2 * hP, lD, hP);
    place(b['»'], xD, H - hP - 6, lD / 2 - 3, hP); place(b['≡'], xD + lD / 2 + 3, H - hP - 6, lD / 2 - 3, hP);
  }
}
const doigts = new Map();   // pointerId -> { x, y, zone: 'touche' | 'souris', surJeu, refY, glisse }
const dans = (e, x, y, tol = 0) => { const r = e.getBoundingClientRect(); return x > r.left - tol && x < r.right + tol && y > r.top - tol && y < r.bottom + tol; };
function coordSouris(x, y, surJeu) {
  const r = (surJeu ? $('ecran') : $('tracker')).getBoundingClientRect();
  souris.x = Math.floor((surJeu ? 0 : JEU_L) + (x - r.left) * (surJeu ? JEU_L : TRACKER_L) / r.width);
  souris.y = Math.floor((y - r.top) * JEU_H / r.height);
}
function majTouches() {
  let m = 0;
  for (const d of doigts.values()) {
    if (d.zone !== 'touche') continue;
    const c = $('croix').getBoundingClientRect(), tol = c.width * 0.15;
    if (d.x > c.left - tol && d.x < c.right + tol && d.y > c.top - tol && d.y < c.bottom + tol) {
      const dx = d.x - (c.left + c.width / 2), dy = d.y - (c.top + c.height / 2);
      if (Math.hypot(dx, dy) > c.width * 0.12) { const a = Math.atan2(dy, dx) * 180 / Math.PI;
        if (Math.abs(a) < 67.5) m |= BITS.Right; if (Math.abs(a) > 112.5) m |= BITS.Left; if (a > 22.5 && a < 157.5) m |= BITS.Down; if (a < -22.5 && a > -157.5) m |= BITS.Up; }
      continue;
    }
    for (const b of boutons) if (b.masque && dans(b.e, d.x, d.y, 8)) m |= b.masque;
  }
  touches = m;
  for (const b of boutons) if (b.masque) b.e.classList.toggle('actif', !!(m & b.masque));
}
function brancherToucher() {
  const z = $('jeu');
  z.addEventListener('pointerdown', ev => {
    ev.preventDefault(); audio && audio.resume();
    const x = ev.clientX, y = ev.clientY, surTouche = dans($('croix'), x, y, 10) || boutons.some(b => dans(b.e, x, y, 8));
    const bv = boutons.find(b => b.texte === '»'), bm = boutons.find(b => b.texte === '≡');
    if (dans(bv.e, x, y)) { vitesse = vitesse === 1 ? 2 : vitesse === 2 ? 4 : 1; bv.e.textContent = vitesse === 1 ? '»' : 'x' + vitesse; bv.e.classList.toggle('actif', vitesse > 1); return; }
    if (dans(bm.e, x, y)) return menu();
    const surJeu = !surTouche && dans($('ecran'), x, y), surTracker = !surTouche && dans($('tracker'), x, y);
    if (surJeu || surTracker) { coordSouris(x, y, surJeu); souris.bas = false; doigts.set(ev.pointerId, { x, y, zone: 'souris', surJeu, refY: y, glisse: false }); }
    else doigts.set(ev.pointerId, { x, y, zone: 'touche' });
    majTouches();
  });
  z.addEventListener('pointermove', ev => {
    const d = doigts.get(ev.pointerId); if (!d) return; ev.preventDefault();
    d.x = ev.clientX; d.y = ev.clientY;
    if (d.zone === 'souris') {
      const pas = Math.max((d.surJeu ? $('ecran') : $('tracker')).getBoundingClientRect().height * 0.07, 18);
      while (Math.abs(d.y - d.refY) >= pas) { d.glisse = true; if (d.y < d.refY) { crans--; d.refY -= pas; } else { crans++; d.refY += pas; } }
      crans = Math.max(-6, Math.min(6, crans));
    } else majTouches();
  });
  const fin = ev => {
    const d = doigts.get(ev.pointerId); if (!d) return; doigts.delete(ev.pointerId);
    if (d.zone === 'souris' && !d.glisse && ev.type === 'pointerup') { souris.bas = true; souris.vues = 0; souris.relache = true; }
    majTouches();
  };
  z.addEventListener('pointerup', fin); z.addEventListener('pointercancel', fin);
  addEventListener('resize', () => tourne && disposer());
  document.addEventListener('visibilitychange', () => { if (document.hidden && tourne) garder(); });
  // clavier (essais sur ordinateur) : flèches, X = A, W ou Z = B, Entrée = Start, Retour arrière = Select, Q = L, S = R
  const clavier = { ArrowRight: 16, ArrowLeft: 32, ArrowUp: 64, ArrowDown: 128, x: 1, w: 2, z: 2, Enter: 8, Backspace: 4, q: 512, s: 256 };
  let auClavier = 0;
  addEventListener('keydown', e => { const m = clavier[e.key]; if (m && tourne && !enPause) { auClavier |= m; touches = auClavier; e.preventDefault(); } });
  addEventListener('keyup', e => { const m = clavier[e.key]; if (m) { auClavier &= ~m; touches = auClavier; } });
}

// ---------- voile : attente, menu, choix d'un favori ----------
function voile(texte, auToucher) {
  const v = $('voile'), b = $('boite');
  if (texte === null) { v.style.display = 'none'; v.onclick = null; return; }
  b.innerHTML = ''; b.textContent = texte; v.style.display = 'flex'; v.onclick = auToucher || null;
}
function menu() {
  enPause = true; const v = $('voile'), b = $('boite'); b.innerHTML = ''; v.style.display = 'flex'; v.onclick = null;
  const bouton = (t, classe, f) => { const e = document.createElement('button'); e.className = 'b ' + classe; e.textContent = t; e.onclick = f; b.appendChild(e); };
  bouton('Nouvelle seed', 'orange', () => { if (confirm('Lancer une nouvelle seed ? La partie en cours sera remplacée.')) { voile(null); enPause = false; forcees = 12; } });
  bouton('Reprendre la partie', '', () => { voile(null); enPause = false; });
  bouton('Quitter', '', quitter);
}
function choisir(demande) {
  enPause = true;
  const lignes = demande.split('\n'), vider = lignes[0][0] === '1';
  const simple = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const noms = [...new Set(lignes.slice(1).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'));
  const v = $('voile'), b = $('boite'); b.innerHTML = ''; v.style.display = 'flex'; v.onclick = null;
  const repondre = nom => { voile(null); enPause = false; if (nom === null) return api.choixReponse(0); const p = M.stringToNewUTF8(nom); api.choixReponse(p); M._free(p); };
  const titre = document.createElement('div'); titre.textContent = lignes[0].slice(1); titre.style.marginBottom = '10px'; b.appendChild(titre);
  const c = document.createElement('input'); c.id = 'cherche'; c.placeholder = 'Rechercher…'; b.appendChild(c);
  const l = document.createElement('div'); l.id = 'liste'; b.appendChild(l);
  const remplir = () => { l.innerHTML = ''; const q = simple(c.value); for (const n of noms.filter(n => simple(n).includes(q)).slice(0, 80)) { const e = document.createElement('div'); e.textContent = n; e.onclick = () => repondre(n); l.appendChild(e); } };
  c.oninput = remplir; remplir();
  const bouton = (t, f) => { const e = document.createElement('button'); e.className = 'b'; e.textContent = t; e.onclick = f; b.appendChild(e); };
  if (vider) bouton('Vider', () => repondre(''));
  bouton('Annuler', () => repondre(null));
}

// ---------- départ ----------
(async () => {
  try {
    jeu = (await (await fetch('jeux.json')).json()).jeux[0];
    difficulte = jeu.difficultes.find(d => d.id === prefs.d && !d.duoDe) || jeu.difficultes[0];
    calque = document.createElement('canvas'); calque.width = (JEU_L + TRACKER_L) * ECH; calque.height = JEU_H * ECH; ctxCalque = calque.getContext('2d');
    tamponJeu = document.createElement('canvas'); tamponJeu.width = JEU_L; tamponJeu.height = JEU_H;
    $('ecran').width = JEU_L * ECH; $('ecran').height = JEU_H * ECH; $('tracker').width = TRACKER_L * ECH; $('tracker').height = JEU_H * ECH;
    ctxEcran = $('ecran').getContext('2d'); ctxTracker = $('tracker').getContext('2d'); imageJeu = new ImageData(JEU_L, JEU_H);
    creerBoutons(); brancherToucher(); await afficher();
    // Essai sur le PC seulement (le serveur local sert une ROM d'essai sous /rom-essai/) : index.html?essai
    if (location.search.includes('essai')) window.essai = { importer: async () => travail('Import d\'essai…', async () => importer(new Blob([await lire('/rom-essai/rougefeu-origine.gba')]))), etat: () => ({ message, occupe, tourne, touches, erreur: api ? api.erreur() : '' }), avancer: (n, m = 0) => { const t = performance.now(); for (let i = 0; i < n; i++) { touches = m; uneImage(false); } touches = 0; peindre(); return (performance.now() - t) / n; }, souris: (x, y) => { souris.x = x; souris.y = y; souris.bas = true; souris.vues = 0; souris.relache = true; } };
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
  } catch (e) { $('pageJeu').textContent = 'Erreur au démarrage : ' + (e.message || e); }
})();
