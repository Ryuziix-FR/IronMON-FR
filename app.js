// IronMON FR, version web d'essai (Rouge Feu). Même cœur que l'appli Android (coeur.c + mGBA + Lua, en WebAssembly),
// même tracker, même randomiseur (le JAR du PC, exécuté par CheerpJ). Tout reste dans le navigateur.
import { appliquerBps, sha256, sha1 } from './bps.js?v=12';
import { appliquerVcdiff } from './vcdiff.js?v=12';
import { emballer, estPartie, deballer, refaire } from './partie.js?v=23';
const patcher = (source, patch) => patch[0] === 0xD6 ? appliquerVcdiff(source, patch) : appliquerBps(source, patch);

const $ = id => document.getElementById(id);
// Version des fichiers : à augmenter à chaque mise en ligne, pour que les navigateurs ne gardent pas l'ancienne.
const V = '14';
const frais = { cache: 'no-cache' };
const lire = async u => { const r = await fetch(u, frais); if (!r.ok) throw new Error('Fichier introuvable : ' + u); return new Uint8Array(await r.arrayBuffer()); };

// ---------- rangement local (IndexedDB) ----------
const base = new Promise((ok, non) => { const r = indexedDB.open('ironmon-fr', 1); r.onupgradeneeded = () => r.result.createObjectStore('f'); r.onsuccess = () => ok(r.result); r.onerror = () => non(r.error); });
const fiche = async (mode, f) => { const b = await base; return new Promise((ok, non) => { const t = b.transaction('f', mode); const r = f(t.objectStore('f')); t.oncomplete = () => ok(r.result); t.onerror = () => non(t.error); }); };
const lu = cle => fiche('readonly', s => s.get(cle));
const ecrit = (cle, v) => fiche('readwrite', s => s.put(v, cle));
const efface = cle => fiche('readwrite', s => s.delete(cle));
/** Tout ou rien : une partie importée ne peut pas rester à moitié écrite. null efface. */
const ecritTout = l => fiche('readwrite', s => { let r; for (const [cle, v] of l) r = v === null ? s.delete(cle) : s.put(v, cle); return r; });
const cles = () => fiche('readonly', s => s.getAllKeys());

// ---------- accueil ----------
let jeux = [], jeu = null, difficulte, duo = false, occupe = false, message = '';
const pref = (cle, v) => v === undefined ? localStorage.getItem(cle) : (v === null ? localStorage.removeItem(cle) : localStorage.setItem(cle, v));
function ouvrir(j) {
  jeu = j; message = ''; pref('jeu', j ? j.id : null);
  if (j) { const bases = j.difficultes.filter(d => !d.duoDe); difficulte = bases.find(d => d.id === pref('difficulte-' + j.id)) || bases[0]; duo = pref('duo-' + j.id) === '1'; }
  return afficher();
}
/** Objets cachés : le choix du joueur, sinon le jeu reste comme il est (Rouge Feu et Noire 2 les montrent déjà). */
const croixVisibles = () => { const p = pref('croix-' + jeu.id); return p ? p === '1' : ['rougefeu3g', 'noire25g'].includes(jeu.id); };
/** La difficulté réellement jouée : celle du bouton, ou sa variante 2vs2 si l'option est cochée. */
const jouee = () => (duo && jeu.difficultes.find(d => d.duoDe === difficulte.id)) || difficulte;

async function afficher() {
  const p = $('pageJeu');
  const ajoute = (balise, classe, texte) => { const e = document.createElement(balise); e.className = classe; e.textContent = texte; p.appendChild(e); return e; };
  if (!jeu) { // liste des jeux
    const toutes = new Set(await cles()); p.innerHTML = '';
    let generation = -1;
    for (const j of jeux) {
      if (j.generation !== generation) { generation = j.generation; ajoute('div', 'clair', generation + 'e génération').style.marginTop = '22px'; }
      const b = ajoute('button', 'b', ''); b.style.textAlign = 'left';
      b.innerHTML = `${j.nom}<br><span style="font-size:13px;color:${toutes.has(j.id + '/base') ? '#9ad08a' : '#b8b8c0'}">${j.console === 'nds' ? 'Nintendo DS' : 'Game Boy Advance'} · ${toutes.has(j.id + '/base') ? 'ROM prête' : 'ROM à fournir'}</span>`;
      b.onclick = () => !occupe && ouvrir(j);
    }
    return;
  }
  const d = jouee();
  const pret = !!(await lu(jeu.id + '/base'));
  const seed = pret && !!(await lu(`${jeu.id}/seed/${d.id}`));
  p.innerHTML = '';
  ajoute('div', 'clair', `${jeu.nom} · ${jeu.detail}`).style.marginTop = '22px';
  ajoute('div', 'etat', message || (pret ? 'Votre ROM est prête.' : `Pour commencer, choisissez votre ROM du jeu (fichier ${jeu.extension}) :\n${jeu.voulue}.`));
  if (!pret) {
    const l = ajoute('label', 'b', `Choisir ma ROM ${jeu.nom}`);
    const i = document.createElement('input'); i.type = 'file'; l.appendChild(i);
    i.onchange = () => i.files[0] && travail('Vérification de la ROM et pose du patch…' + (jeu.console === 'nds' ? '\n(une ROM DS demande jusqu\'à une minute)' : ''), () => importer(i.files[0]));
  }
  ajoute('div', 'clair', 'Difficulté').style.marginTop = '22px';
  const bases = jeu.difficultes.filter(d => !d.duoDe);
  for (let i = 0; i < bases.length; i += 3) {
    const r = ajoute('div', 'rangee', '');
    for (const d of bases.slice(i, i + 3)) {
      const b = document.createElement('button'); b.className = 'b' + (d.id === difficulte.id ? ' choisi' : ''); b.textContent = d.nom;
      b.onclick = () => { if (occupe) return; difficulte = d; pref('difficulte-' + jeu.id, d.id); message = ''; afficher(); };
      r.appendChild(b);
    }
  }
  if (jeu.difficultes.some(x => x.duoDe)) {
    const possible = jeu.difficultes.some(x => x.duoDe === difficulte.id);
    const b = ajoute('button', 'b', (duo && possible ? '☑' : '☐') + '  Combats 2vs2'); b.style.textAlign = 'left'; b.style.background = '#26262c'; b.disabled = !possible;
    b.onclick = () => { if (occupe) return; duo = !duo; pref('duo-' + jeu.id, duo ? '1' : '0'); message = ''; afficher(); };
  }
  const oc = ajoute('button', 'b', (croixVisibles() ? '☑' : '☐') + '  Montrer les objets cachés'); oc.style.textAlign = 'left'; oc.style.background = '#26262c';
  oc.onclick = () => { if (occupe) return; pref('croix-' + jeu.id, croixVisibles() ? '0' : '1'); message = ''; afficher(); };
  ajoute('div', 'clair', 'Croix ou étincelle au sol, dès la prochaine seed. La partie en cours reste comme elle est.').style.fontSize = '13px';
  if (seed) ajoute('button', 'b', `Continuer · ${d.nom}`).onclick = () => !occupe && jouer();
  const n = ajoute('button', 'b orange', `Nouvelle partie · ${d.nom}`); n.disabled = !pret;
  n.onclick = () => !occupe && creerPuisJouer(false);
  if (pret) { // la partie entière (seed, sauvegarde, notes), pour la garder ou la continuer sur un autre appareil
    const r = ajoute('div', 'rangee', '');
    const petit = e => { e.className = 'b'; e.style.fontSize = '15px'; e.style.flex = '1'; r.appendChild(e); return e; };
    if (seed) {
      const ici = aEnregistrer && aEnregistrer.cle === cleJeu(), ex = petit(document.createElement('button'));
      ex.textContent = ici ? 'Enregistrer le fichier' : 'Exporter ma partie'; if (ici) ex.classList.add('orange');
      ex.onclick = () => !occupe && (ici ? donner(aEnregistrer.fichier) : exporterPartie());
    }
    const im = petit(document.createElement('label')); im.textContent = 'Importer une partie'; im.style.background = '#26262c';
    const fi = document.createElement('input'); fi.type = 'file'; im.appendChild(fi);
    fi.onchange = () => fi.files[0] && !occupe && importerPartie(fi.files[0]);
    ajoute('div', 'clair', 'Pour continuer sur un autre appareil : exportez ici, envoyez-vous le fichier, puis importez-le là-bas, où votre ROM doit être prête.').style.fontSize = '13px';
    if (seed) { const sv = ajoute('button', 'b', 'Exporter la sauvegarde seule (.sav)'); sv.style.background = '#26262c'; sv.style.fontSize = '14px'; sv.onclick = () => !occupe && exporter(); }
  }
  if (jeu.bonheur) {
    const b = ajoute('button', 'b', 'Où est le PNJ du bonheur ?'); b.style.background = '#26262c';
    const e = ajoute('div', 'etat', ''); e.hidden = true; b.onclick = () => { e.hidden = !e.hidden; };
    const ligne = t => { const x = document.createElement('div'); x.textContent = t; x.style.margin = '12px 0 8px'; e.appendChild(x); };
    const image = (n, alt) => { const x = document.createElement('img'); x.src = `images/bonheur${n}.png?v=${V}`; x.alt = alt; x.style.cssText = 'width:100%;border-radius:10px'; e.appendChild(x); };
    ligne('Elle met le bonheur de toute votre équipe au maximum, autant de fois que vous voulez. Pratique pour les évolutions par bonheur.');
    ligne('1. À Rosyères, entrez dans la maison à gauche de la Boutique, au-dessus du Centre Pokémon.'); image(1, 'Rosyères : la maison à gauche de la Boutique');
    ligne('2. Parlez à la femme (elle se promène dans la pièce) et répondez OUI.'); image(2, 'La femme dans la maison');
  }
  const c = ajoute('button', 'b', 'Changer de jeu'); c.style.background = '#26262c'; c.onclick = () => !occupe && ouvrir(null);
  if (pret) { // l'ancienne ROM n'est remplacée que si la nouvelle est acceptée ; seeds et sauvegardes ne bougent pas
    const l = ajoute('label', 'b', 'Changer de ROM'); l.style.background = '#26262c'; l.onclick = e => { if (occupe) e.preventDefault(); };
    const i = document.createElement('input'); i.type = 'file'; l.appendChild(i);
    i.onchange = async () => {
      if (!i.files[0] || occupe) return;
      const ok = await travail('Vérification de la nouvelle ROM…' + (jeu.console === 'nds' ? '\n(une ROM DS demande jusqu\'à une minute)' : ''), () => importer(i.files[0]));
      message = ok ? 'Nouvelle ROM acceptée. Votre partie et votre sauvegarde sont gardées.' : message + '\nRien n\'a changé : votre ROM d\'avant est toujours là.';
      await afficher();
    };
  }
}

async function travail(attente, tache) {
  occupe = true; message = attente; await afficher();
  try { await tache(); message = ''; return true; }
  catch (e) { console.error(e); message = e && e.message ? e.message : String(e); return false; }
  finally { occupe = false; await afficher(); }
}

/** Création d'une seed avec le temps écoulé (le randomiseur ne dit pas où il en est : pas de pourcentage), puis le jeu. */
async function creerPuisJouer(garderSauvegarde) {
  const fin = attendreSeed(garderSauvegarde);
  const ok = await travail('', async () => { await creerSeed(garderSauvegarde); fin(true); });
  fin(false);
  if (ok) await (jeu.console === 'nds' ? relancer() : jouer());
}
const duree = s => s < 60 ? s + ' s' : Math.floor(s / 60) + ' min ' + String(s % 60).padStart(2, '0') + ' s';
function attendreSeed(garderSauvegarde) {
  const debut = Date.now(), cle = 'duree-seed-' + jeu.id, avant = +pref(cle) || 0;
  const long = Math.max(180, avant * 2);
  voile(''); const b = $('boite');
  const ajoute = (balise, classe, texte) => { const e = document.createElement(balise); e.className = classe; e.textContent = texte; b.appendChild(e); return e; };
  ajoute('div', 'roue', ''); ajoute('div', '', 'Création de la seed…');
  const temps = ajoute('div', 'temps', '0 s');
  ajoute('div', 'clair', (avant ? `La dernière fois : ${duree(avant)}.` : 'En général une à deux minutes.') + '\nGardez cette page ouverte et affichée.');
  const alerte = ajoute('div', 'etat', 'C\'est plus long que d\'habitude, la création est peut-être bloquée. Vous pouvez encore attendre, ou recommencer : votre ROM est gardée.'); alerte.hidden = true;
  const encore = ajoute('button', 'b orange', 'Recommencer la création'); encore.hidden = true; encore.onclick = () => creerApresRechargement(garderSauvegarde);
  const passe = () => Math.round((Date.now() - debut) / 1000);
  const t = setInterval(() => { const n = passe(); temps.textContent = duree(n); if (n >= long) alerte.hidden = encore.hidden = false; }, 1000);
  let fini = false;
  return reussi => { if (fini) return; fini = true; clearInterval(t); if (reussi) pref(cle, String(passe())); voile(null); };
}
/** Page rechargée avant la création : la mémoire du jeu ou d'un essai bloqué est rendue (jeux DS surtout). */
function creerApresRechargement(garderSauvegarde) { try { sessionStorage.setItem('creer', garderSauvegarde ? '1' : '0'); } catch (e) {} location.reload(); }

async function importer(fichier) {
  const rom = new Uint8Array(await fichier.arrayBuffer());
  if (rom[0] === 0x50 && rom[1] === 0x4B) throw new Error(`Ce fichier est un ZIP : extrayez-le d'abord, puis choisissez le fichier ${jeu.extension} qu'il contient.`);
  let derniere = 'Cette ROM n\'est pas reconnue.';
  const entiere = await sha256(rom);
  if (jeu.origines.some(o => o.sha256Patchee === entiere) || (jeu.evolutions || []).some(e => e.sha256 === entiere)) return ecrit(jeu.id + '/base', rom); // déjà la ROM préparée
  for (const o of jeu.origines) {
    try {
      if (rom.length < o.utile) throw new Error('Ce fichier est trop petit pour être la ROM attendue.');
      // ROM de la taille attendue : on travaille dessus sans en faire une copie (une ROM DS pèse jusqu'à 512 Mo).
      // Possible seulement si les essais suivants lisent moins loin que celui-ci.
      let source;
      if (rom.length === o.taille && jeu.origines.every(x => x.utile <= o.utile)) { source = rom; source.fill(0xFF, o.utile); }
      else { source = new Uint8Array(o.taille).fill(0xFF); source.set(rom.subarray(0, o.utile)); }
      const patchs = []; for (const p of o.patchs) patchs.push(await lire(`jeux/${jeu.id}/${p}`));
      let r;
      try { r = patcher(source, patchs[0]); }
      catch (e) { // certaines vieilles copies ont deux zones de l'en-tête vides (signature) : le jeu est le même
        if (!o.entete) throw e;
        let change = false;
        for (const z of o.entete.split(';')) { const [pos, hex] = z.split(':'), a = parseInt(pos, 16), n = hex.length / 2;
          let vide = true; for (let i = 0; i < n; i++) if (source[a + i] !== 0 && source[a + i] !== 0xFF) vide = false;
          if (vide) { for (let i = 0; i < n; i++) source[a + i] = parseInt(hex.substr(2 * i, 2), 16); change = true; } }
        if (!change) throw e;
        r = patcher(source, patchs[0]);
      }
      for (const p of patchs.slice(1)) r = patcher(r, p);
      if (await sha256(r) !== o.sha256Patchee) throw new Error('Le patch n\'a pas donné le bon résultat.');
      await ecrit(jeu.id + '/base', r); return;
    } catch (e) { derniere = e.message; }
  }
  throw new Error(derniere + `\nIl faut : ${jeu.voulue}.`);
}

// ---------- partie et sauvegarde : export et import ----------
let aEnregistrer = null; // fichier préparé : le téléphone n'ouvre le partage que juste après un toucher
const cleJeu = () => jeu.id + '/' + jouee().id;
/** Notes du tracker sur la partie en cours. Il les reconnaît à l'empreinte de la seed ; favoris, statistiques et compteur restent à l'appareil. */
const estNote = cle => typeof cle === 'string' && cle.startsWith(jeu.id + '/tracker/') && /\.(tdat|trackerdata|pt)$/i.test(cle);
async function donner(fichier) {
  try { // iPhone : feuille de partage (« Enregistrer dans Fichiers »)
    if (navigator.canShare && navigator.canShare({ files: [fichier] })) { await navigator.share({ files: [fichier] }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(fichier); a.download = fichier.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
/** Seeds DS d'avant la v19 : les restes d'une seed plus grosse pouvaient traîner derrière la bonne. Rend la seed sans ces restes. */
function sansRestes(seed) {
  if (jeu.console !== 'nds') return seed;
  const v = new DataView(seed.buffer, seed.byteOffset, seed.length), t = v.getUint32(0x48, true), n = v.getUint32(0x4C, true); let fin = v.getUint32(0x80, true);
  for (let p = t + 4; p < t + n; p += 8) fin = Math.max(fin, v.getUint32(p, true));
  return seed.length - fin > 1 << 20 ? seed.slice(0, fin) : seed;
}
/** Remplace dans les notes l'empreinte de la seed (40 lettres), pour que le tracker les reconnaisse encore. */
function changerEmpreinte(o, avant, apres) {
  const a = new TextEncoder().encode(avant), b = new TextEncoder().encode(apres), r = o.slice();
  for (let i = 0; i + 40 <= r.length; i++) { let k = 0; while (k < 40 && r[i + k] === a[k]) k++; if (k === 40) r.set(b, i); }
  return r;
}
async function exporterPartie() {
  const d = jouee(), cle = cleJeu(); let fichier, sav;
  const ok = await travail('Préparation de votre partie…', async () => {
    const rom = await evoluer(await lu(jeu.id + '/base')), entiere = await lu(`${jeu.id}/seed/${d.id}`), seed = sansRestes(entiere), f = {};
    sav = await lu(`${jeu.id}/sav/${d.id}`); if (sav && sav.length) f.sav = sav;
    const log = await lu(`${jeu.id}/log/${d.id}`); if (log) f.log = log;
    for (const c of await cles()) if (estNote(c)) f['notes/' + c.slice(jeu.id.length + 9)] = await lu(c);
    if (seed !== entiere) { const avant = (await sha1(entiere)).toUpperCase(), apres = (await sha1(seed)).toUpperCase(); for (const k in f) if (k.startsWith('notes/')) f[k] = changerEmpreinte(f[k], avant, apres); }
    fichier = new File([await emballer(rom, seed, { jeu: jeu.id, difficulte: d.id }, f)], `IronMON-FR-${jeu.id}-${d.id}.partie`, { type: 'application/octet-stream' });
  });
  if (!ok) return;
  const quoi = sav && sav.length ? '' : '\nAttention : vous n\'avez pas encore sauvegardé dans le jeu. Le fichier ne contient que la seed, à reprendre du début.';
  if (navigator.canShare && navigator.canShare({ files: [fichier] })) { aEnregistrer = { cle, fichier }; message = 'Votre partie est prête : touchez « Enregistrer le fichier ».' + quoi; }
  else { await donner(fichier); message = 'Partie exportée : ' + fichier.name + quoi; }
  return afficher();
}
async function importerPartie(fichier) {
  const o = new Uint8Array(await fichier.arrayBuffer());
  if (!estPartie(o)) return importerSauvegarde(o);
  let fait = '';
  const ok = await travail('Vérification de la partie…', async () => {
    const p = await deballer(o), d = jeu.difficultes.find(d => d.id === p.difficulte);
    if (p.jeu !== jeu.id) { const j = jeux.find(j => j.id === p.jeu); throw new Error(`Cette partie vient de ${j ? j.nom + ' (' + j.detail + ')' : 'un autre jeu'}, pas de ${jeu.nom}. Touchez « Changer de jeu », puis importez-la là-bas. Rien n'a changé.`); }
    const sav = p.fichiers.sav;
    if (!d || (sav && !taillesSav().includes(sav.length))) throw new Error('Cette partie ne correspond pas à cette version du site. Rechargez la page, puis réessayez. Rien n\'a changé.');
    if (await lu(`${jeu.id}/seed/${d.id}`) && !confirm(`Remplacer votre partie ${jeu.nom} · ${d.nom} de cet appareil (seed et sauvegarde) par celle du fichier ?`)) throw new Error('Import annulé. Rien n\'a changé.');
    const seed = await refaire(await evoluer(await lu(jeu.id + '/base')), p), l = [[`${jeu.id}/seed/${d.id}`, seed], [`${jeu.id}/sav/${d.id}`, sav || null], [`${jeu.id}/log/${d.id}`, p.fichiers.log || null]];
    for (const c of await cles()) if (estNote(c)) l.push([c, null]);
    for (const [nom, x] of Object.entries(p.fichiers)) { const c = jeu.id + '/tracker/' + nom.slice(6); if (nom.startsWith('notes/') && !nom.includes('..') && estNote(c)) l.push([c, x]); }
    await ecritTout(l);
    duo = !!d.duoDe; difficulte = duo ? jeu.difficultes.find(x => x.id === d.duoDe) : d; pref('difficulte-' + jeu.id, difficulte.id); pref('duo-' + jeu.id, duo ? '1' : '0'); aEnregistrer = null;
    fait = `Partie ${d.nom} importée : même seed${sav ? ', même sauvegarde' : ''}. Touchez « Continuer » pour la reprendre.`;
  });
  if (ok) { message = fait; return afficher(); }
}
async function exporter() {
  const d = jouee(), sav = await lu(`${jeu.id}/sav/${d.id}`);
  if (!sav || !sav.length) { message = 'Pas encore de sauvegarde pour cette partie : sauvegardez d\'abord dans le jeu (Start, puis Sauver).'; return afficher(); }
  const nom = `IronMON-FR-${jeu.id}-${d.id}.sav`;
  await donner(new File([sav], nom, { type: 'application/octet-stream' }));
  message = `Sauvegarde seule : ${nom}\nElle ne marche qu'avec cette seed. Pour changer d'appareil, prenez « Exporter ma partie ».`; afficher();
}
const taillesSav = () => jeu.console === 'nds' ? [524288, 1048576, 8388608] : [131072, 65536, 32768];
async function importerSauvegarde(o) {
  const d = jouee();
  // les autres émulateurs ajoutent parfois quelques octets à la fin : on accepte, à la bonne taille près
  const taille = taillesSav().find(t => o.length >= t && o.length <= t + 1024);
  if (!taille) { message = `Ce fichier n'est ni une partie exportée par ce site, ni une sauvegarde ${jeu.nom} (${o.length} octets).`; return afficher(); }
  if (!await lu(`${jeu.id}/seed/${d.id}`)) { message = 'Ce fichier ne contient que la sauvegarde, pas la seed. Sur l\'autre appareil, prenez « Exporter ma partie ».'; return afficher(); }
  if (!confirm(`Attention : ce fichier ne contient que la sauvegarde, pas la seed.\n\nSi elle vient d'un autre appareil ou d'une autre seed, les stats, les Pokémon et les dresseurs seront différents. Pour changer d'appareil, prenez « Exporter ma partie ».\n\nElle vient bien de la seed ${jeu.nom} · ${d.nom} de cet appareil, et vous voulez remplacer sa sauvegarde ?`)) { message = 'Import annulé. Rien n\'a changé.'; return afficher(); }
  await ecrit(`${jeu.id}/sav/${d.id}`, o.slice(0, taille));
  message = 'Sauvegarde importée : touchez « Continuer » pour la reprendre.'; afficher();
}

// ---------- randomiseur (Java dans le navigateur) ----------
let javaPret = null; const jars = new Set();
async function java() {
  await (javaPret ??= (async () => {
    await new Promise((ok, non) => { const s = document.createElement('script'); s.src = 'https://cjrtnc.leaningtech.com/3.0/cj3loader.js'; s.onload = ok; s.onerror = () => non(new Error('Le randomiseur n\'a pas pu se charger (connexion Internet nécessaire).')); document.head.appendChild(s); });
    await cheerpjInit({ status: 'none' });
  })());
  if (!jars.has('croix')) { cheerpOSAddStringFile('/str/croix.jar', await lire('coeur/croix.jar')); jars.add('croix'); }
  if (!jars.has(jeu.id)) {
    cheerpOSAddStringFile(`/str/${jeu.id}-rando.jar`, await lire(`jeux/${jeu.id}/rando.jar`));
    cheerpOSAddStringFile(`/str/${jeu.id}-lanceur.jar`, await lire(`jeux/${jeu.id}/lanceur.jar`));
    jars.add(jeu.id);
  }
}
/** Une ROM préparée par une version précédente reçoit les nouveautés du jeu, sans que le joueur la choisisse à nouveau. */
async function evoluer(rom) {
  if (!jeu.evolutions) return rom;
  const h = await sha256(rom), e = jeu.evolutions.find(e => e.sha256 === h);
  if (!e) return rom;
  let r = rom; for (const p of e.patchs) r = patcher(r, await lire(`jeux/${jeu.id}/${p}`));
  if (await sha256(r) !== e.sha256Patchee) throw new Error('La mise à jour du jeu n\'a pas donné le bon résultat. Choisissez à nouveau votre ROM.');
  await ecrit(jeu.id + '/base', r); return r;
}
/** Crée la seed de la difficulté choisie ; garderSauvegarde : la sauvegarde du jeu est conservée (reset devant les Balls). */
async function creerSeed(garderSauvegarde) {
  let rom = await lu(jeu.id + '/base'); if (!rom) throw new Error('ROM absente.');
  rom = await evoluer(rom);
  await java();
  const d = jouee(), x = jeu.extension;
  cheerpOSAddStringFile('/str/base' + x, rom);
  cheerpOSAddStringFile('/str/preset.rnqs', await lire(`jeux/${jeu.id}/${d.preset}`));
  for (const a of jeu.annexes || []) cheerpOSAddStringFile('/str/' + a, await lire(`jeux/${jeu.id}/${a}`));
  const code = await cheerpjRunMain('fr.ironmon.rando.Croix', `/str/${jeu.id}-rando.jar:/str/${jeu.id}-lanceur.jar:/str/croix.jar`, '/str/base' + x, '/str/preset.rnqs', '/files/seed' + x, '0', jeu.id, croixVisibles() ? '1' : '0');
  if (code !== 0) throw new Error('Le randomiseur s\'est arrêté (code ' + code + ').');
  const seed = new Uint8Array(await (await cjFileBlob('/files/seed' + x)).arrayBuffer());
  if (seed.length < 1 << 20) throw new Error('Le randomiseur n\'a pas produit de seed.');
  const journal = new Uint8Array(await (await cjFileBlob('/files/seed' + x + '.log')).arrayBuffer());
  await ecrit(`${jeu.id}/seed/${d.id}`, seed);
  await ecrit(`${jeu.id}/log/${d.id}`, journal);
  if (!garderSauvegarde) await efface(`${jeu.id}/sav/${d.id}`);
  aEnregistrer = null;
}

// ---------- jeu ----------
const BITS = { A: 1, B: 2, Select: 4, Start: 8, Right: 16, Left: 32, Up: 64, Down: 128, R: 256, L: 512, X: 1024, Y: 2048 };
// GBA : image 240x160, tracker de 150 à droite. DS : image 256x384 (deux écrans), le tracker dessine à droite de l'écran du haut.
let nds = false, JEU_L = 240, JEU_H = 160, HAUT_H = 160, TRACKER_L = 150, TRACKER_H = 160, ECH = 4;
let stylet = { x: 0, y: 0, bas: false, vues: 0, relache: false };
const ETROIT = /iPhone|iPad|Macintosh/.test(navigator.userAgent) ? 0.82 : 0.86;
let M, api, tourne = false, vitesse = 1, touches = 0, forcees = 0;
let calque, ctxCalque, images = new Map(), derniereListe = null, aRedessiner = false;
let souris = { x: 0, y: 0, bas: false, vues: 0, relache: false }, crans = 0;
let audio, prochainSon = 0, trackerGarde = new Map();

async function chargerCoeur() {
  if (M) return;
  const creer = (await import('./coeur/ironmon.js?v=' + V)).default;
  M = await creer({ locateFile: f => 'coeur/' + f + '?v=' + V, print: t => console.log(t), printErr: t => console.warn(t) });
  const c = M.cwrap;
  api = {
    demarrer: c('coeur_demarrer', 'number', ['string', 'string', 'string', 'string', 'string']), image: c('coeur_image', null, ['number', 'number', 'number', 'number', 'number']),
    video: c('coeur_video', 'number', []), audio: c('coeur_audio', 'number', ['number', 'number']), sauver: c('coeur_sauver', 'number', []), arreter: c('coeur_arreter', null, []),
    molette: c('coeur_molette', null, ['number']), saut: c('coeur_saut', null, ['number']),stylet: c('coeur_stylet', null, ['number', 'number', 'number']), console: c('coeur_console', 'number', []), largeur: c('coeur_largeur', 'number', []), hauteur: c('coeur_hauteur', 'number', []), choixDemande: c('coeur_choix_demande', 'number', []), choixReponse: c('coeur_choix_reponse', null, ['number']),
    dessin: c('web_dessin', 'number', []), dessinTaille: c('web_dessin_taille', 'number', []), erreur: c('web_erreur', 'string', []), demandeSeed: c('web_demande_seed', 'number', []),
  };
  // tracker : tous ses fichiers, puis par-dessus les réglages du joueur gardés d'une fois sur l'autre
  const [index, bloc] = await Promise.all([fetch(`jeux/${jeu.id}/tracker.json`, frais).then(r => r.json()), lire(`jeux/${jeu.id}/tracker.bin`)]);
  const faits = new Set();
  const dossier = ch => { const d = ch.slice(0, ch.lastIndexOf('/')); if (!faits.has(d)) { M.FS.mkdirTree(d); faits.add(d); } };
  for (const [nom, pos, taille] of index) { const ch = '/tracker/' + nom; dossier(ch); M.FS.writeFile(ch, bloc.subarray(pos, pos + taille)); }
  const prefixe = jeu.id + '/tracker/';
  for (const cle of await cles()) if (typeof cle === 'string' && cle.startsWith(prefixe)) {
    const ch = '/tracker/' + cle.slice(prefixe.length), d = await lu(cle); dossier(ch); M.FS.writeFile(ch, d); trackerGarde.set(ch, d.length + ':' + d[d.length >> 1]);
  }
  for (const d of ['/tracker/attempts', '/tracker/savedData']) M.FS.mkdirTree(d); // le tracker DS y écrit sans les créer
  M.FS.mkdirTree('/jeu');
  api.son = M._malloc(4096 * 4);
}

let cheminSeed, cheminSav, savGardee = '';
async function lancerSeed() {
  const d = jouee(), nom = d.seed, x = jeu.extension;
  const seed = await lu(`${jeu.id}/seed/${d.id}`), journal = await lu(`${jeu.id}/log/${d.id}`), sav = await lu(`${jeu.id}/sav/${d.id}`);
  cheminSeed = `/jeu/${nom}${x}`; cheminSav = `/jeu/${nom}.sav`;
  M.FS.writeFile(cheminSeed, seed);
  // le tracker DS cherche le journal dans son propre dossier
  if (journal) M.FS.writeFile(jeu.journalDansTracker ? `/tracker/${nom}${x}.log` : cheminSeed + '.log', journal);
  try { M.FS.unlink(cheminSav); } catch (e) {}
  if (sav) M.FS.writeFile(cheminSav, sav);
  savGardee = sav ? empreinte(sav) : '';
  if (!api.demarrer(cheminSeed, cheminSav, '/tracker', nom, (await sha1(seed)).toUpperCase())) throw new Error('Le jeu n\'a pas démarré.');
  if (jeu.console === 'nds') { try { M.FS.unlink(cheminSeed); } catch (e) {} } // le moteur DS a sa copie : on rend la mémoire
  nds = api.console() === 1; JEU_L = api.largeur(); JEU_H = api.hauteur(); HAUT_H = nds ? JEU_H / 2 : JEU_H;
  TRACKER_L = nds ? 256 : 150; TRACKER_H = nds ? 192 : 160; ECH = nds ? 3 : 4; utileL = nds ? 160 : TRACKER_L; utileH = nds ? 144 : TRACKER_H; calme = calmeL = calmeH = 0;
  DUREE = nds ? 1000 * 560190 / 33513982 : 1000 * 280896 / 16777216;
  calque.width = (JEU_L + TRACKER_L) * ECH; calque.height = JEU_H * ECH;
  tamponJeu.width = JEU_L; tamponJeu.height = JEU_H; imageJeu = new ImageData(JEU_L, JEU_H);
  $('ecran').width = JEU_L * ECH; $('ecran').height = HAUT_H * ECH; $('bas').width = 256 * 2; $('bas').height = 192 * 2; $('bas').style.display = nds ? 'block' : 'none';
  for (const b of boutons) if (b.texte === 'X' || b.texte === 'Y') b.e.style.display = nds ? 'flex' : 'none';
  images.clear(); derniereListe = null;
}
let utileL = 150, utileH = 160, calme = 0, calmeL = 0, calmeH = 0;
const empreinte = o => { let h = o.length; for (let i = 0; i < o.length; i++) h = (h * 31 + o[i]) | 0; return h + ''; }; // tous les octets : en sautant, « 100 » et « 101 » semblaient identiques (compteur bloqué, 29/12)

/** Sauvegarde du jeu et réglages du tracker : recopiés dans le rangement local quand ils changent. */
let premierPassage = false;
async function garder() {
  if (!M) return;
  api.sauver();
  try { const s = M.FS.readFile(cheminSav); const e = empreinte(s); if (e !== savGardee) { savGardee = e; await ecrit(`${jeu.id}/sav/${jouee().id}`, s); } } catch (e) {}
  // dossiers où les trackers écrivent : réglages, données de la partie, et numéro de tentative (DS : attempts, savedData)
  for (const d of ['/tracker', '/tracker/ironmon_tracker', '/tracker/attempts', '/tracker/savedData']) {
   let noms; try { noms = M.FS.readdir(d); } catch (e) { continue; }
   for (const f of noms) {
    if (!/\.(ini|tdat|txt|json|trackerdata|tdata|pt|faves|pastlog|statistics)$/i.test(f)) continue;
    const ch = d + '/' + f; let o; try { o = M.FS.readFile(ch); } catch (e) { continue; }
    const e = o.length + ':' + o[o.length >> 1] + ':' + empreinte(o);
    // au premier passage on note seulement l'état des fichiers livrés ; ensuite tout fichier nouveau ou changé est gardé
    if (trackerGarde.get(ch) !== e) { const premier = !trackerGarde.has(ch); trackerGarde.set(ch, e); if (!(premier && premierPassage)) await ecrit(jeu.id + '/tracker/' + ch.slice(9), o); }
   }
  }
}

async function jouer() {
  occupe = true; message = 'Chargement…'; await afficher();
  try {
    audio ??= new (window.AudioContext || window.webkitAudioContext)(); audio.resume();
    await chargerCoeur(); await lancerSeed();
    // premier passage : noter l'état des fichiers du tracker sans rien écrire
    premierPassage = true; await garder(); premierPassage = false;
  } catch (e) { console.error(e); message = e.message || String(e); occupe = false; return afficher(); }
  occupe = false; message = '';
  $('accueil').style.display = 'none'; $('jeu').style.display = 'block';
  disposer(); tourne = true; dernier = performance.now(); retard = 0; requestAnimationFrame(boucle);
}
// Quitter recharge la page : toute la mémoire du jeu est rendue (important pour la DS), l'accueil revient sur le même jeu.
function quitter() { tourne = false; voile('…'); garder().then(() => location.reload()); }

let DUREE = 1000 * 280896 / 16777216;
let dernier = 0, retard = 0, compteur = 0, enPause = false;
function boucle(t) {
  if (!tourne) return;
  requestAnimationFrame(boucle);
  lireManette();
  if (enPause) { dernier = t; return; }
  retard += Math.min(t - dernier, 100) * vitesse; dernier = t;
  let n = 0;
  // Jamais plus de ~12 ms de jeu par affichage : si l'appareil ne suit pas, on abandonne le retard
  // au lieu de le rattraper (sinon chaque affichage coûte plus cher que le précédent et l'image saccade).
  const debut = performance.now();
  while (retard >= DUREE && n < 4 * vitesse) {
    retard -= DUREE; uneImage(n === 0); n++;
    if (performance.now() - debut > 12) { retard = 0; break; }
  }
  if (retard > DUREE * 4) retard = 0;
  if (n) peindre();
}
function uneImage(premiere) {
  if (crans) { const c = Math.sign(crans); crans -= c; api.molette(c); }
  if (nds) { api.stylet(stylet.x, stylet.y, stylet.bas ? 1 : 0); if (stylet.bas && ++stylet.vues >= 3 && stylet.relache) { stylet.bas = false; stylet.relache = false; } }
  api.image(forcees > 0 ? (forcees--, jeu.combinaison.reduce((m, t) => m | BITS[t], 0)) : touches | touchesManette | touchesClavier, souris.x, souris.y, souris.bas ? 1 : 0, 1);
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
// Jeux DS : la création d'une seed occupe beaucoup de mémoire (le randomiseur garde la ROM entière).
// On recharge donc la page avant de créer la seed (depuis le jeu), puis avant de jouer : tout est rendu à chaque fois.
function relancer() { voile('…'); try { sessionStorage.setItem('lancer', '1'); } catch (e) {} location.reload(); }
async function nouvelleSeed() {
  enPause = true; voile('…'); let fin;
  try {
    await garder(); api.arreter();
    if (nds) { tourne = false; return creerApresRechargement(true); }
    fin = attendreSeed(true); await creerSeed(true); fin(true); voile('…'); await lancerSeed(); voile(null);
  }
  catch (e) { if (fin) fin(false); console.error(e); voile((e.message || e) + '\n\nTouchez pour revenir à l\'accueil.', quitter); }
  enPause = false;
}

// ---------- dessin ----------
let ctxEcran, ctxTracker, ctxBas, imageJeu, tamponJeu;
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
  let bx = 0, by = 0; const etendue = (x, y, x2, y2) => { if (x2 > JEU_L && x >= JEU_L - 2) { if (x2 > bx) bx = x2; if (y2 > by) by = y2; } };
  while (p < l.length) {
    switch (l[p++]) {
      case 1: { const x = e(), y = e(), w = e(), h = e(), trait = e(), fond = e();
        if ((fond | trait) >>> 24) etendue(x, y, x + w + 1, y + h + 1);
        if (fond >>> 24) { c.fillStyle = coul(fond); c.fillRect(x + 1, y + 1, w - 1, h - 1); }
        if (trait >>> 24) { c.fillStyle = coul(trait); c.fillRect(x, y, w + 1, 1); c.fillRect(x, y + h, w + 1, 1); c.fillRect(x, y + 1, 1, h - 1); c.fillRect(x + w, y + 1, 1, h - 1); } break; }
      case 2: { const x1 = e(), y1 = e(), x2 = e(), y2 = e(); const k = coul(e());
        etendue(Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2) + 1, Math.max(y1, y2) + 1);
        if (x1 === x2 || y1 === y2) { c.fillStyle = k; c.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1) + 1, Math.abs(y2 - y1) + 1); }
        else { c.strokeStyle = k; c.beginPath(); c.moveTo(x1 + .5, y1 + .5); c.lineTo(x2 + .5, y2 + .5); c.stroke(); } break; }
      case 3: { const x = e(), y = e(); etendue(x, y, x + 1, y + 1); c.fillStyle = coul(e()); c.fillRect(x, y, 1, 1); break; }
      case 4: { const x = e(), y = e(), w = e(), h = e(), trait = e(), fond = e();
        etendue(x, y, x + w + 1, y + h + 1);
        c.beginPath(); c.ellipse(x + .5 + w / 2, y + .5 + h / 2, w / 2, h / 2, 0, 0, 6.2832);
        if (fond >>> 24) { c.fillStyle = coul(fond); c.fill(); } if (trait >>> 24) { c.strokeStyle = coul(trait); c.stroke(); } break; }
      case 5: { const x = e(), y = e(), k = e(), taille = e(); const texte = chaine(); chaine(); const style = chaine();
        c.fillStyle = coul(k); c.font = `${style.includes('italic') ? 'italic ' : ''}${style.includes('bold') ? 'bold ' : ''}${taille * 1.08}px -apple-system, Roboto, "Segoe UI", sans-serif`;
        // l'appli Android écrit en police étroite (Roboto Condensed) ; ici on resserre la police du système d'autant
        if (nds && texte.trim()) etendue(x, y, x + 2 + c.measureText(texte).width * ETROIT, y + taille * 1.4);
        // marques +, − et = des statistiques (tracker DS) : case de 8 sur 8 ; on centre le signe dedans (le tracker pose « = » 1 et « _ » 4 plus haut que « + »)
        if (nds && (texte === '+' || texte === '_' || texte === '=')) {
          c.save(); c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = `bold ${taille}px -apple-system, Roboto, "Segoe UI", sans-serif`;
          c.fillText(texte === '_' ? '−' : texte, x + 4.5, y + 5.6 + (texte === '_' ? 4 : texte === '=' ? 1 : 0)); c.restore(); break;
        }
        c.save(); c.translate(x + 1.6, y + taille * 1.08 + 0.6); c.scale(ETROIT, 1); c.fillText(texte, 0, 0); c.restore(); break; }
      case 6: { const b = image(chaine()); const x = e(), y = e(), w = e(), h = e(); if (b) { const W = w < 0 ? b.width : w, H = h < 0 ? b.height : h; etendue(x, y, x + W, y + H); c.drawImage(b, x, y, W, H); } break; }
      case 7: { const b = image(chaine()); const ox = e(), oy = e(), ol = e(), oh = e(), x = e(), y = e(), w = e(), h = e();
        etendue(x, y, x + (w < 0 ? ol : w), y + (h < 0 ? oh : h));
        if (b) c.drawImage(b, ox, oy, ol, oh, x, y, w < 0 ? ol : w, h < 0 ? oh : h); break; }
      case 8: images.clear(); break;
      case 9: { const n = e(); c.beginPath(); for (let i = 0; i < n; i++) { const x = e() + .5, y = e() + .5; i ? c.lineTo(x, y) : c.moveTo(x, y); } c.closePath();
        const trait = e(), fond = e(); if (fond >>> 24) { c.fillStyle = coul(fond); c.fill(); } if (trait >>> 24) { c.strokeStyle = coul(trait); c.stroke(); } break; }
      default: return;
    }
  }
  if (nds) { // la partie montrée grandit tout de suite et ne rétrécit qu'après un moment de calme
    const l = Math.max(160, Math.min(TRACKER_L, Math.floor((Math.floor(bx - JEU_L) + 11) / 8) * 8)), h = Math.max(128, Math.min(JEU_H, Math.floor((Math.floor(by) + 7) / 8) * 8));
    if (l > utileL || h > utileH) { utileL = Math.max(l, utileL); utileH = Math.max(h, utileH); calme = calmeL = calmeH = 0; disposer(); }
    else if (l < utileL || h < utileH) { calmeL = Math.max(calmeL, l); calmeH = Math.max(calmeH, h); if (++calme >= 45) { utileL = calmeL; utileH = calmeH; calme = calmeL = calmeH = 0; disposer(); } }
    else calme = calmeL = calmeH = 0;
  }
}
function peindre() {
  if (aRedessiner && derniereListe) { aRedessiner = false; dessinerListe(derniereListe); }
  const p = api.video(); if (!p) return;
  imageJeu.data.set(M.HEAPU8.subarray(p, p + JEU_L * JEU_H * 4));
  const d = imageJeu.data; for (let i = 3; i < d.length; i += 4) d[i] = 255;
  tamponJeu.getContext('2d').putImageData(imageJeu, 0, 0);
  ctxEcran.imageSmoothingEnabled = false;
  ctxEcran.drawImage(tamponJeu, 0, 0, JEU_L, HAUT_H, 0, 0, JEU_L * ECH, HAUT_H * ECH);
  ctxEcran.drawImage(calque, 0, 0, JEU_L * ECH, HAUT_H * ECH, 0, 0, JEU_L * ECH, HAUT_H * ECH);
  if (nds) { ctxBas.imageSmoothingEnabled = false; ctxBas.drawImage(tamponJeu, 0, 192, 256, 192, 0, 0, 512, 384); }
  const tr = $('tracker'); if (tr.width !== utileL * ECH || tr.height !== utileH * ECH) { tr.width = utileL * ECH; tr.height = utileH * ECH; }
  ctxTracker.clearRect(0, 0, tr.width, tr.height);
  ctxTracker.drawImage(calque, JEU_L * ECH, 0, utileL * ECH, utileH * ECH, 0, 0, utileL * ECH, utileH * ECH);
  const err = api.erreur(); if (err && !erreurVue) { erreurVue = true; voile('Le tracker s\'est arrêté :\n' + err.slice(0, 400) + '\n\nTouchez pour continuer sans lui.', () => voile(null)); }
}
let erreurVue = false;

// ---------- écran tactile ----------
const boutons = [];
function creerBoutons() {
  const def = [['A', 'A', 1], ['B', 'B', 1], ['X', 'X', 1], ['Y', 'Y', 1], ['L', 'L', 0], ['R', 'R', 0], ['START', 'Start', 0], ['SELECT', 'Select', 0], ['»', null, 0], ['≡', null, 0]];
  for (const [texte, touche, rond] of def) {
    const e = document.createElement('div'); e.className = 't' + (rond ? ' rond' : ''); e.textContent = texte; $('jeu').appendChild(e);
    boutons.push({ e, masque: touche ? BITS[touche] : 0, texte });
  }
}
function place(e, x, y, w, h) { Object.assign(e.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px', fontSize: Math.min(h * 0.42, w * 0.3) + 'px' }); }
const zoome = () => !!window.visualViewport && visualViewport.scale > 1.01;
function disposer() {
  // page agrandie (iPhone) : innerWidth ne donne que la partie visible, on garde la taille de la page entière
  const W = zoome() ? $('jeu').clientWidth : innerWidth, H = zoome() ? $('jeu').clientHeight : innerHeight, ecran = $('ecran'), tr = $('tracker');
  const b = Object.fromEntries(boutons.map(x => [x.texte, x.e]));
  for (const x of boutons) if (x.masque) x.e.style.display = sansTouches() || ((x.texte === 'X' || x.texte === 'Y') && !nds) ? 'none' : 'flex';
  $('croix').style.display = sansTouches() ? 'none' : 'block';
  if (sansTouches()) return disposerManette(W, H, ecran, tr, b);
  if (nds) return disposerNds(W, H, ecran, tr, b);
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
function disposerNds(W, H, ecran, tr, b) {
  const bas = $('bas'), rt = utileL / utileH;
  const losange = (x, y, c) => { const r = c * 0.36; place(b.X, x + (c - r) / 2, y, r, r); place(b.B, x + (c - r) / 2, y + c - r, r, r); place(b.Y, x, y + (c - r) / 2, r, r); place(b.A, x + c - r, y + (c - r) / 2, r, r); };
  if (H >= W) { // portrait : écran du haut, puis écran tactile et tracker côte à côte, petites touches, croix et losange
    const hA = Math.min(W * 0.75, H * 0.34), lA = hA / 0.75; place(ecran, (W - lA) / 2, 0, lA, hA);
    const hR = Math.min(H * 0.24, W * 0.56 * 0.75), lB = hR / 0.75; place(bas, 4, hA + 4, lB, hR);
    let lT = W - lB - 12, hT = lT / rt; if (hT > hR) { hT = hR; lT = hT * rt; } place(tr, lB + 8 + (W - lB - 12 - lT) / 2, hA + 4, lT, hT);
    const yP = hA + hR + 10, hP = Math.max(30, H * 0.05), noms = ['L', 'R', 'SELECT', 'START', '»', '≡'], lP = (W - 8 - 6 * 5) / 6;
    noms.forEach((n, i) => place(b[n], 4 + i * (lP + 6), yP, lP, hP));
    const yB = yP + hP + 8, hB = H - yB - 8, c = Math.min(hB, W * 0.44);
    place($('croix'), 8, yB + (hB - c) / 2, c, c); losange(W - c - 8, yB + (hB - c) / 2, c);
  } else { // paysage : écran du haut à gauche sur toute la hauteur, colonne de droite avec l'écran tactile, le tracker et les touches
    const hA = H, lA = Math.min(hA / 0.75, W * 0.56); place(ecran, 0, (H - lA * 0.75) / 2, lA, lA * 0.75);
    const xD = lA + 6, lD = W - xD - 4, hB2 = Math.min(H * 0.42, lD * 0.5 * 0.75), lB = hB2 / 0.75; place(bas, xD, 2, lB, hB2);
    let lT = lD - lB - 6, hT = lT / rt; if (hT > hB2) { hT = hB2; lT = hT * rt; } place(tr, xD + lB + 6, 2, lT, hT);
    const yP = hB2 + 8, hP = Math.max(26, H * 0.08), noms = ['L', 'R', 'SELECT', 'START', '»', '≡'], lP = (lD - 5 * 4) / 6;
    noms.forEach((n, i) => place(b[n], xD + i * (lP + 4), yP, lP, hP));
    const yB = yP + hP + 6, c = Math.min(H - yB - 4, lD * 0.46);
    place($('croix'), xD, yB, c, c); losange(xD + lD - c, yB, c);
  }
}
function changerVitesse() {
  const bv = boutons.find(b => b.texte === '»');
  vitesse = vitesse === 1 ? 2 : vitesse === 2 ? 4 : 1; if (nds) api.saut(vitesse - 1); bv.e.textContent = vitesse === 1 ? '»' : 'x' + vitesse; bv.e.classList.toggle('actif', vitesse > 1);
}

// ---------- manette (Bluetooth ou USB) ----------
// Dès qu'une manette est branchée, les touches à l'écran s'effacent et le jeu prend la place.
// Boutons placés comme sur une console Nintendo : A à droite, B en bas, X en haut, Y à gauche. Gâchette droite (R2/ZR) = vitesse.
let manette = false, touchesManette = 0, gachette = false, touchesClavier = 0;
// Ordinateur (souris précise, pas d'écran tactile) : on joue au clavier, les touches à l'écran sont inutiles.
const ordinateur = matchMedia('(pointer: fine)').matches && !('ontouchstart' in window);
const zqsd = () => pref('zqsd') === '1';
const sansTouches = () => manette || ordinateur;
const PLAN = [[1, 'A'], [0, 'B'], [3, 'X'], [2, 'Y'], [4, 'L'], [5, 'R'], [8, 'Select'], [9, 'Start'], [12, 'Up'], [13, 'Down'], [14, 'Left'], [15, 'Right']];
function lireManette() {
  if (window.essaiManette) { if (!manette) { manette = true; if (tourne) disposer(); } return; } // essai sur PC, sans manette
  let g = null;
  if (navigator.getGamepads) for (const x of navigator.getGamepads()) if (x && x.connected && x.buttons.length >= 4) { g = x; break; }
  if (!!g !== manette) { manette = !!g; touchesManette = 0; if (tourne) disposer(); }
  if (!g) return;
  let m = 0; const b = g.buttons, enfonce = i => b[i] && (b[i].pressed || b[i].value > 0.5);
  for (const [i, t] of PLAN) if (enfonce(i)) m |= BITS[t];
  const ax = g.axes[0] || 0, ay = g.axes[1] || 0;
  if (ax > 0.5) m |= BITS.Right; if (ax < -0.5) m |= BITS.Left; if (ay > 0.5) m |= BITS.Down; if (ay < -0.5) m |= BITS.Up;
  if (!nds) m &= ~(BITS.X | BITS.Y);
  touchesManette = m;
  const v = enfonce(7); if (v && !gachette) changerVitesse(); gachette = v;
}
/** Disposition sans touches à l'écran : seuls restent la vitesse et le menu, dans un coin. */
function disposerManette(W, H, ecran, tr, b) {
  const bas = $('bas'), c = Math.max(38, Math.min(W, H) * 0.11);
  if (!nds) {
    if (H >= W) { const lJ = Math.min(W, (H * 0.5) * 1.5), hJ = lJ / 1.5; place(ecran, (W - lJ) / 2, 0, lJ, hJ);
      const hT = Math.min(H - hJ - c - 16, W * 160 / 150), lT = hT * 150 / 160; place(tr, (W - lT) / 2, hJ + 6, lT, hT); }
    else { const e = Math.min(W / 390, H / 160), x = (W - 390 * e) / 2; place(tr, x, (H - 160 * e) / 2, 150 * e, 160 * e); place(ecran, x + 150 * e, (H - 160 * e) / 2, 240 * e, 160 * e); }
  } else {
    const rt = utileL / utileH;
    if (H >= W) { const hA = Math.min(W * 0.75, H * 0.36), lA = hA / 0.75; place(ecran, (W - lA) / 2, 0, lA, hA); place(bas, (W - lA) / 2, hA + 2, lA, hA);
      let hT = H - 2 * hA - 10, lT = hT * rt; if (lT > W - 2 * c - 20) { lT = W - 2 * c - 20; hT = lT / rt; } place(tr, 4, 2 * hA + 6, lT, hT); }
    else { const lA = Math.min(H / 0.75, W * 0.62), hA = lA * 0.75; place(ecran, 0, (H - hA) / 2, lA, hA);
      const lD = W - lA - 6, lB = Math.min(lD, H * 0.6 / 0.75), hB = lB * 0.75; place(bas, lA + 6 + (lD - lB) / 2, 0, lB, hB);
      let hT = H - hB - 6, lT = hT * rt; if (lT > lD - c - 8) { lT = lD - c - 8; hT = lT / rt; } place(tr, lA + 6, hB + 4, lT, hT); }
  }
  place(b['»'], W - c - 6, H - 2 * c - 14, c, c); place(b['≡'], W - c - 6, H - c - 6, c, c);
}
const doigts = new Map();   // pointerId -> { x, y, zone: 'touche' | 'souris', surJeu, refY, glisse }
const dans = (e, x, y, tol = 0) => { const r = e.getBoundingClientRect(); return x > r.left - tol && x < r.right + tol && y > r.top - tol && y < r.bottom + tol; };
function coordSouris(x, y, surJeu) {
  const r = (surJeu ? $('ecran') : $('tracker')).getBoundingClientRect();
  souris.x = Math.floor((surJeu ? 0 : JEU_L) + (x - r.left) * (surJeu ? JEU_L : (nds ? utileL : TRACKER_L)) / r.width);
  souris.y = Math.floor((y - r.top) * (surJeu ? HAUT_H : (nds ? utileH : JEU_H)) / r.height);
}
function poserStylet(x, y, nouveau) {
  const r = $('bas').getBoundingClientRect();
  stylet.x = Math.max(0, Math.min(255, Math.floor((x - r.left) * 256 / r.width))); stylet.y = Math.max(0, Math.min(191, Math.floor((y - r.top) * 192 / r.height)));
  if (nouveau) { stylet.bas = true; stylet.vues = 0; stylet.relache = false; }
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
    if (dans(bv.e, x, y)) return changerVitesse();
    if (dans(bm.e, x, y)) return menu();
    if (nds && !surTouche && dans($('bas'), x, y)) { doigts.set(ev.pointerId, { x, y, zone: 'stylet' }); poserStylet(x, y, true); return; }
    const surJeu = !surTouche && dans($('ecran'), x, y), surTracker = !surTouche && dans($('tracker'), x, y);
    if (surJeu || surTracker) { coordSouris(x, y, surJeu); souris.bas = false; doigts.set(ev.pointerId, { x, y, zone: 'souris', surJeu, refY: y, glisse: false }); }
    else doigts.set(ev.pointerId, { x, y, zone: 'touche' });
    majTouches();
  });
  z.addEventListener('pointermove', ev => {
    const d = doigts.get(ev.pointerId); if (!d) return; ev.preventDefault();
    d.x = ev.clientX; d.y = ev.clientY;
    if (d.zone === 'stylet') poserStylet(d.x, d.y, false);
    else if (d.zone === 'souris') {
      const pas = Math.max((d.surJeu ? $('ecran') : $('tracker')).getBoundingClientRect().height * 0.07, 18);
      while (Math.abs(d.y - d.refY) >= pas) { d.glisse = true; if (d.y < d.refY) { crans--; d.refY -= pas; } else { crans++; d.refY += pas; } }
      crans = Math.max(-6, Math.min(6, crans));
    } else majTouches();
  });
  const fin = ev => {
    const d = doigts.get(ev.pointerId); if (!d) return; doigts.delete(ev.pointerId);
    if (d.zone === 'souris' && !d.glisse && ev.type === 'pointerup') { souris.bas = true; souris.vues = 0; souris.relache = true; }
    if (d.zone === 'stylet') { if (stylet.vues >= 3) stylet.bas = false; else stylet.relache = true; }
    majTouches();
  };
  z.addEventListener('pointerup', fin); z.addEventListener('pointercancel', fin);
  // iPhone : deux appuis rapides agrandissent la page malgré le réglage « pas de zoom ». On l'empêche en jeu ;
  // si la page est déjà agrandie, on laisse les deux doigts la remettre à sa taille.
  z.addEventListener('touchend', ev => { if (ev.cancelable) ev.preventDefault(); }, { passive: false });
  document.addEventListener('gesturestart', ev => { if (!zoome()) ev.preventDefault(); }, { passive: false });
  const suivreZoom = () => { z.classList.toggle('zoome', zoome()); if (tourne) disposer(); };
  if (window.visualViewport) { visualViewport.addEventListener('resize', suivreZoom); suivreZoom(); }
  addEventListener('resize', () => tourne && disposer());
  addEventListener('gamepadconnected', () => lireManette()); addEventListener('gamepaddisconnected', () => lireManette());
  document.addEventListener('visibilitychange', () => { if (document.hidden && tourne) garder(); });
  // clavier : flèches, X = A, W ou Z = B, D = X, C = Y, Q = L, S = R, Entrée = Start, Retour arrière = Select, Espace = vitesse, Échap = menu
  const FLECHES = { ArrowRight: 16, ArrowLeft: 32, ArrowUp: 64, ArrowDown: 128, x: 1, w: 2, z: 2, d: 1024, c: 2048, Enter: 8, Backspace: 4, q: 512, s: 256 };
  // choix « ZQSD » du menu : les flèches marchent toujours, et les boutons passent sous la main droite
  const ZQSD = { ...FLECHES, z: 64, q: 32, s: 128, d: 16, k: 1, j: 2, i: 1024, u: 2048, a: 512, e: 256 };
  const touche = e => (zqsd() ? ZQSD : FLECHES)[e.key.length === 1 ? e.key.toLowerCase() : e.key];
  addEventListener('keydown', e => {
    if (!tourne || e.target.tagName === 'INPUT') return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key, m = touche(e);
    if (enPause) return;
    if (m) { touchesClavier |= m; e.preventDefault(); }
    else if (k === ' ' && !e.repeat) { changerVitesse(); e.preventDefault(); }
    else if (k === 'Escape') menu();
    // N = nouvelle seed : beaucoup de claviers ne transmettent pas quatre touches à la fois (A + B + Start + Select)
    else if (k === 'n' && !e.repeat) { touchesClavier = 0; if (confirm('Lancer une nouvelle seed ? La partie en cours sera remplacée.')) forcees = 12; }
  });
  addEventListener('keyup', e => { const m = touche(e); if (m) touchesClavier &= ~m; });
  addEventListener('blur', () => { touchesClavier = 0; });
  // molette de la souris sur le tracker ou l'écran : défilement des listes (logs)
  z.addEventListener('wheel', e => { if (dans($('tracker'), e.clientX, e.clientY) || dans($('ecran'), e.clientX, e.clientY)) { coordSouris(e.clientX, e.clientY, dans($('ecran'), e.clientX, e.clientY)); crans = Math.max(-6, Math.min(6, crans + Math.sign(e.deltaY))); e.preventDefault(); } }, { passive: false });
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
  if (ordinateur) {
    bouton('Déplacement : ' + (zqsd() ? 'ZQSD' : 'flèches'), '', () => { pref('zqsd', zqsd() ? null : '1'); touchesClavier = 0; menu(); });
    const a = document.createElement('div'); a.className = 'note'; a.style.textAlign = 'left'; b.appendChild(a);
    a.textContent = 'Clavier : ' + (zqsd() ? 'Z Q S D (ou flèches) pour se déplacer · K = A · J = B' + (nds ? ' · I = X · U = Y' : '') + ' · A = L · E = R' : 'flèches pour se déplacer · X = A · W ou Z = B' + (nds ? ' · D = X · C = Y' : '') + ' · Q = L · S = R')
      + ' · Entrée = Start · Retour arrière = Select · Espace = vitesse · N = nouvelle seed · Échap = ce menu. Souris : clic sur le tracker' + (nds ? ' et sur l\'écran du bas' : '') + ', molette pour faire défiler. Une manette branchée est reconnue.';
  }
}
function choisir(demande) {
  enPause = true;
  const lignes = demande.split('\n'), vider = lignes[0][0] === '1';
  const simple = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const noms = [...new Set(lignes.slice(1).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'));
  const v = $('voile'), b = $('boite'); b.innerHTML = ''; v.style.display = 'flex'; v.onclick = null;
  const repondre = nom => { voile(null); enPause = false; if (nom === null) return api.choixReponse(0); const p = M.stringToNewUTF8(nom); api.choixReponse(p); M._free(p); };
  const titre = document.createElement('div'); titre.textContent = lignes[0].slice(1); titre.style.marginBottom = '10px'; b.appendChild(titre);
  if (lignes[0][0] === '2') { // texte libre : note sur un Pokémon
    const c = document.createElement('input'); c.id = 'cherche'; c.maxLength = 200; c.value = lignes.slice(1).join(' '); c.placeholder = 'Votre note…'; b.appendChild(c);
    const bouton = (t, f, couleur) => { const e = document.createElement('button'); e.className = 'b' + (couleur ? ' ' + couleur : ''); e.textContent = t; e.onclick = f; b.appendChild(e); };
    c.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); repondre(c.value.trim()); } else if (e.key === 'Escape') repondre(null); };
    bouton('Enregistrer la note', () => repondre(c.value.trim()), 'orange'); bouton('Annuler', () => repondre(null));
    setTimeout(() => c.focus(), 50);
    return;
  }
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
    jeux = (await (await fetch('jeux.json', frais)).json()).jeux;
    calque = document.createElement('canvas'); calque.width = (JEU_L + TRACKER_L) * ECH; calque.height = JEU_H * ECH; ctxCalque = calque.getContext('2d');
    tamponJeu = document.createElement('canvas'); tamponJeu.width = JEU_L; tamponJeu.height = JEU_H;
    $('ecran').width = JEU_L * ECH; $('ecran').height = JEU_H * ECH; $('tracker').width = TRACKER_L * ECH; $('tracker').height = JEU_H * ECH;
    ctxEcran = $('ecran').getContext('2d'); ctxTracker = $('tracker').getContext('2d'); ctxBas = $('bas').getContext('2d'); imageJeu = new ImageData(JEU_L, JEU_H);
    creerBoutons(); brancherToucher(); await ouvrir(jeux.find(j => j.id === pref('jeu')) || null);
    // Essai sur le PC seulement (le serveur local sert une ROM d'essai sous /rom-essai/) : index.html?essai
    if (location.search.includes('essai')) window.essai = { seedDirecte: async (f) => { const o = await lire('/rom-essai/' + f); await ecrit(jeu.id + '/base', o); await ecrit(`${jeu.id}/seed/${jouee().id}`, o); try { await ecrit(`${jeu.id}/log/${jouee().id}`, await lire('/rom-essai/' + f + '.log')); } catch (e) {} await afficher(); }, jouer: () => jouer(), nouvelle: () => travail('Seed…', () => creerSeed(false)), importer: async () => travail('Import d\'essai…', async () => importer(new Blob([await lire('/rom-essai/' + (window.essaiRom || 'rougefeu-origine.gba'))]))), etat: () => ({ message, occupe, tourne, touches, erreur: api ? api.erreur() : '' }), avancer: (n, m = 0) => { const t = performance.now(); for (let i = 0; i < n; i++) { touches = m; uneImage(false); } touches = 0; peindre(); return (performance.now() - t) / n; }, saut: (n) => api.saut(n), dessiner: (o) => { derniereListe = o; aRedessiner = true; peindre(); },souris: (x, y) => { souris.x = x; souris.y = y; souris.bas = true; souris.vues = 0; souris.relache = true; } };
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
    let auto = false; try { auto = sessionStorage.getItem('lancer') === '1'; sessionStorage.removeItem('lancer'); } catch (e) {}
    let creer = null; try { creer = sessionStorage.getItem('creer'); sessionStorage.removeItem('creer'); } catch (e) {}
    if (creer !== null && jeu && await lu(jeu.id + '/base')) await creerPuisJouer(creer === '1');
    else if (auto && jeu && await lu(`${jeu.id}/seed/${jouee().id}`)) jouer();
  } catch (e) { $('pageJeu').textContent = 'Erreur au démarrage : ' + (e.message || e); }
})();
