const $ = (s) => document.querySelector(s);
const btn = $('#go'), msg = $('#msg'), vid = $('#v'), aud = $('#a');
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let hls = null;
// ---------- Recherche floue ----------
const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const STOP = new Set(['le', 'la', 'les', 'l', 'de', 'du', 'des', 'd', 'un', 'une', 'et', 'en', 'sur', 'chaine']);
const toks = (s) => { const t = norm(s).split(' ').filter(Boolean); const f = t.filter((w) => !STOP.has(w)); return f.length ? f : t; };
const compact = (s) => norm(s).replace(/ /g, '');
const score = (q, hay) => { const t = toks(q), h = ' ' + norm(hay) + ' '; if (compact(q).length >= 3 && compact(hay).includes(compact(q))) return 1; return t.length ? t.filter((w) => h.includes(' ' + w)).length / t.length : 0; };
function best(q, items, key) {
  let b = null, bs = 0;
  for (const it of items) { const s = score(q, key(it)); if (s > bs || (s === bs && b && key(it).length < key(b).length)) { b = it; bs = s; } }
  return b && bs >= (toks(q).length <= 2 ? 1 : 0.66) ? b : null;
}
// ---------- Voix : synthèse et reconnaissance sécurisées ----------
const synth = window.speechSynthesis;
const dire = (t) => new Promise((resolve) => {
  msg.textContent = t;
  if (!synth || !window.SpeechSynthesisUtterance) {
    // La partie visuelle reste utilisable même sans synthèse vocale.
    resolve();
    return;
  }
  // Une seule annonce à la fois. Le délai de sécurité évite de bloquer
  // tout le dialogue si le navigateur n'envoie pas onend/onerror.
  synth.cancel();
  const u = new SpeechSynthesisUtterance(t);
  u.lang = 'fr-FR';
  u.rate = 0.95;
  let settled = false;
  const finish = () => {
    if (settled) return;
    settled = true;
    clearTimeout(watchdog);
    resolve();
  };
  const watchdog = setTimeout(finish, 15000);
  u.onend = finish;
  u.onerror = finish;
  try {
    synth.resume();
    synth.speak(u);
  } catch (e) { finish(); }
});
const ecouter = () => new Promise((resolve) => {
  if (!SR) { resolve('unsupported'); return; }
  let r;
  try { r = new SR(); }
  catch (e) { resolve(null); return; }
  r.lang = 'fr-FR';
  r.maxAlternatives = 5;
  r.continuous = false;
  r.interimResults = false;
  let settled = false;
  let watchdog;
  const finish = (value) => {
    if (settled) return;
    settled = true;
    clearTimeout(watchdog);
    try { r.onresult = r.onerror = r.onend = null; r.stop(); } catch (e) {}
    resolve(value);
  };
  r.onstart = () => { msg.textContent = '🎤 Je vous écoute…'; };
  r.onresult = (e) => {
    const result = e.results && e.results[e.results.length - 1];
    if (!result || !result.length) return;
    // Les alternatives sont conservées pour améliorer la reconnaissance
    // des noms propres et des titres.
    finish([...result].map((a) => a.transcript).filter(Boolean));
  };
  r.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') finish('denied');
    else if (e.error === 'no-speech') finish(null);
    else finish('error:' + e.error);
  };
  r.onend = () => finish(null);
  watchdog = setTimeout(() => finish(null), 12000);
  msg.textContent = '🎤 Préparation du microphone…';
  try { r.start(); }
  catch (e) { finish('error:start'); }
});
const demander = async (t) => { await dire(t); const a = await ecouter(); return Array.isArray(a) ? norm(a[0] || '') : ''; };
const CATS = { tv: ['tele', 'television', 'tv'], radio: ['radio'], musique: ['musique', 'morceau', 'chanson'], video: ['video', 'film'] };
function categorie(alts) {
  for (const a of alts) {
    const t = norm(a).split(' ');
    for (const [c, ws] of Object.entries(CATS)) if (ws.includes(t[0])) return { c, reste: t.slice(1).join(' ') };
  }
  return null;
}
// ---------- Bibliothèque locale (IndexedDB) ----------
const db = () => new Promise((ok, ko) => { const r = indexedDB.open('lecteur', 1); r.onupgradeneeded = () => r.result.createObjectStore('s'); r.onsuccess = () => ok(r.result); r.onerror = ko; });
const get = async (k) => { const d = await db(); return new Promise((ok) => { const q = d.transaction('s').objectStore('s').get(k); q.onsuccess = () => ok(q.result); }); };
const put = async (k, v) => { const d = await db(); return new Promise((ok) => { const t = d.transaction('s', 'readwrite'); t.objectStore('s').put(v, k); t.oncomplete = ok; }); };
// Un chemin normalisé sert d'identifiant stable : une réindexation du même
// fichier remplace son ancienne entrée au lieu de créer un doublon.
function cheminCle(f) {
  return String(f.path || f.name || '')
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/')
    .replace(/^\.\//, '')
    .replace(/\/$/, '');
}
function dedoublonner(fichiers) {
  const uniques = new Map();
  for (const f of fichiers || []) {
    const cle = cheminCle(f);
    if (cle) uniques.set(cle, { ...f, path: cle });
  }
  return [...uniques.values()];
}
async function lib() {
  const stockee = (await get('lib')) || [];
  const unique = dedoublonner(stockee);
  // Nettoie aussi les doublons provenant des indexations précédentes.
  if (unique.length !== stockee.length) await put('lib', unique);
  return unique;
}
const EXT = { mp3: 'musique', m4a: 'musique', aac: 'musique', ogg: 'musique', opus: 'musique', flac: 'musique', wav: 'musique', mp4: 'video', webm: 'video', mkv: 'video', mov: 'video', m4v: 'video', '3gp': 'video' };
const kindOf = (n) => EXT[n.split('.').pop().toLowerCase()];
async function scan(dir, path, out) {
  for await (const [n, h] of dir.entries()) {
    if (h.kind === 'directory') await scan(h, path + '/' + n, out);
    else if (kindOf(n)) out.push({ kind: kindOf(n), name: n, path: path + '/' + n, handle: h });
  }
}
async function refresh() { $('#n').textContent = (await lib()).length + ' fichier(s) indexé(s)'; }
async function ajouter(out) {
  // Les anciennes entrées sont conservées. Les nouveaux fichiers remplacent
  // uniquement ceux qui ont exactement le même chemin normalisé.
  const fusion = dedoublonner([...(await lib()), ...(out || [])]);
  await put('lib', fusion);
  await refresh();
}
$('#lib').onclick = async () => {
  try {
    if (window.showDirectoryPicker) {
      const d = await showDirectoryPicker(), out = [];
      msg.textContent = 'Indexation…'; await scan(d, d.name, out);
      await put('dirs', ((await get('dirs')) || []).concat(d)); await ajouter(out);
      msg.textContent = 'Dossier indexé';
    } else $('#f').click();
  } catch (e) { msg.textContent = 'Indexation annulée'; }
};
$('#f').onchange = (e) => ajouter([...e.target.files].map((f) => ({
  kind: kindOf(f.name) || (f.type.startsWith('video') ? 'video' : 'musique'), name: f.name, path: f.webkitRelativePath || f.name, file: f })));
async function acces() {
  for (const d of (await get('dirs')) || []) try { if (await d.queryPermission({ mode: 'read' }) !== 'granted') await d.requestPermission({ mode: 'read' }); } catch (e) {}
}
// Retrouve les fichiers correspondant à l'auteur prononcé et n'affiche que leurs titres.
function titreAffiche(it) {
  const base = it.name.replace(/\.[^.]+$/, '');
  // Pour les noms du type « Artiste - Titre », ne montrer que le titre.
  const m = base.match(/^(.+?)\s[-–—]\s(.+)$/);
  return m ? m[2] : base;
}
async function titresPourAuteur(auteur) {
  const fichiers = (await lib()).filter((x) => x.kind === 'musique');
  const seuil = toks(auteur).length > 2 ? 0.66 : 1;
  return fichiers.filter((x) => score(auteur, x.path || x.name) >= seuil)
    .sort((a, b) => titreAffiche(a).localeCompare(titreAffiche(b), 'fr'));
}
function afficherTitresAuteur(auteur, fichiers) {
  let zone = $('#catalogue');
  if (!zone) {
    zone = document.createElement('section'); zone.id = 'catalogue';
    zone.setAttribute('aria-live', 'polite');
    msg.insertAdjacentElement('afterend', zone);
  }
  zone.hidden = false;
  zone.replaceChildren();
  const h = document.createElement('strong');
  h.textContent = fichiers.length
    ? `${fichiers.length} titre(s) trouvé(s) pour ${auteur}`
    : `Aucun titre trouvé pour ${auteur}`;
  zone.appendChild(h);
  if (!fichiers.length) return;
  const ul = document.createElement('ul');
  for (const f of fichiers) {
    const li = document.createElement('li'); li.textContent = titreAffiche(f); ul.appendChild(li);
  }
  zone.appendChild(ul);
}
// ---------- Chaînes en direct ----------
async function radioBrowser(q) {
  try {
    const r = await fetch('https://de1.api.radio-browser.info/json/stations/search?limit=15&hidebroken=true&order=clickcount&reverse=true&name=' + encodeURIComponent(q));
    const l = (await r.json()).filter((s) => (s.url_resolved || '').startsWith('https'));
    return l[0] && { nom: l[0].name, url: l[0].url_resolved };
  } catch (e) { return null; }
}
let cacheIPTV = null;
async function chargerIPTV() {
  if (cacheIPTV) return cacheIPTV;
  try {
    const texte = await (await fetch('https://iptv-org.github.io/iptv/countries/fr.m3u')).text();
    const L = texte.split('\n'), items = [];
    for (let i = 0; i < L.length; i++) if (L[i].startsWith('#EXTINF')) {
      let j = i + 1; while (L[j] && L[j].startsWith('#')) j++;
      const u = (L[j] || '').trim();
      if (u.startsWith('https')) items.push({ nom: L[i].split(',').pop().trim(), url: u });
    }
    cacheIPTV = items;
    return items;
  } catch (e) { return []; }
}
async function iptv(q) {
  const items = await chargerIPTV();
  const b = best(q, items, (x) => x.nom); if (!b) return null;
  const base = (n) => norm(n.replace(/\(.*$/, ''));
  return { nom: b.nom, urls: [b.url, ...items.filter((x) => x !== b && base(x.nom) === base(b.nom)).map((x) => x.url)] };
}
async function chainesTV() {
  const config = (await fetch('chaines.json').then((r) => r.json()).catch(() => ({}))).tv || [];
  const locaux = config.map((x) => ({ nom: x.nom || x.name || '', alias: x.alias || '', urls: x.urls || (x.url ? [x.url] : []) })).filter((x) => x.nom);
  const enLigne = (await chargerIPTV()).map((x) => ({ nom: x.nom, urls: [x.url] }));
  const vus = new Set(), tous = [];
  for (const x of [...locaux, ...enLigne]) {
    const cle = norm(x.nom);
    if (!cle || vus.has(cle)) continue;
    vus.add(cle); tous.push(x);
  }
  return tous.sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
}
function afficherChaines(chaines) {
  let zone = $('#catalogue');
  if (!zone) {
    zone = document.createElement('section'); zone.id = 'catalogue';
    zone.setAttribute('aria-live', 'polite');
    msg.insertAdjacentElement('afterend', zone);
  }
  zone.hidden = false;
  zone.replaceChildren();
  const h = document.createElement('strong');
  h.textContent = `${chaines.length} chaîne(s) disponible(s)`;
  zone.appendChild(h);
  const ul = document.createElement('ul');
  for (const ch of chaines) {
    const li = document.createElement('li'); li.textContent = ch.nom; ul.appendChild(li);
  }
  zone.appendChild(ul);
}
async function chercher(c, q) {
  if (c === 'musique' || c === 'video') {
    const it = best(q, (await lib()).filter((x) => x.kind === c), (x) => x.path);
    if (!it) return null;
    try { return { urls: [URL.createObjectURL(it.handle ? await it.handle.getFile() : it.file)], titre: it.name, video: c === 'video' }; } catch (e) { return null; }
  }
  const cat = (await fetch('chaines.json').then((r) => r.json()).catch(() => ({})))[c] || [];
  const ch = best(q, cat, (x) => x.nom + ' ' + (x.alias || '')) || (c === 'radio' ? await radioBrowser(q) : await iptv(q));
  return ch && { urls: ch.urls || [ch.url], titre: ch.nom, video: c === 'tv', live: true };
}
// ---------- Lecture ----------
let wd = null;
const chargerHls = () => window.Hls ? Promise.resolve() : new Promise((ok) => Object.assign(document.head.appendChild(document.createElement('script')), { src: 'https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js', onload: ok }));
function stopper() {
  if (synth) synth.cancel();
  clearInterval(wd);
  [vid, aud].forEach((m) => {
    m.onerror = m.onended = m.onplaying = m.ontimeupdate = m.oncanplay = m.onwaiting = m.onstalled = null;
    m.pause();
    m.removeAttribute('src');
    m.load();
    m.hidden = true;
  });
  // Le catalogue musical ne doit rester visible que pendant le choix d'un titre.
  const catalogue = $('#catalogue');
  if (catalogue) catalogue.hidden = true;
  if (hls) { hls.destroy(); hls = null; }
}
function jouer(r) {
  const catalogue = $('#catalogue');
  if (catalogue) catalogue.hidden = true;
  const m = r.video ? vid : aud;
  // Un seul lecteur est visible à la fois (TV/vidéo ou audio/radio/musique).
  vid.hidden = !r.video;
  aud.hidden = !!r.video;
  let i = -1, last = -1, lastProgressAt = Date.now(), lastPosition = -1;
  const nat = !!m.canPlayType('application/vnd.apple.mpegurl'), log = ['natif=' + (nat ? 'oui' : 'non')];
  const essais = r.urls.flatMap((u) => /\.m3u8/.test(u) && !nat ? [[u, 'hls'], [u, 'natif']] : [[u, 'natif']]);
  const suivant = async (why) => {
    clearInterval(wd); if (hls) { hls.destroy(); hls = null; }
    if (why) log.push(why);
    if (++i >= essais.length) { stopper(); dire('Lecture impossible'); msg.textContent = 'Lecture impossible : ' + log.join(' | '); return; }
    const [u, mode] = essais[i], k = i, h = new URL(u).hostname; last = -1;
    m.onerror = () => k === i && suivant(h + ' ' + mode + ' erreur ' + (m.error ? m.error.code : '?'));
    m.onended = () => r.live && k === i && suivant(h + ' fin de flux');
    // Les événements de buffering ne sont pas assimilés à une panne immédiate.
    const signalerProgression = () => { lastProgressAt = Date.now(); lastPosition = m.currentTime || 0; };
    m.onplaying = signalerProgression;
    m.ontimeupdate = signalerProgression;
    m.oncanplay = signalerProgression;
    m.onwaiting = () => { lastProgressAt = Date.now(); };
    m.onstalled = () => { lastProgressAt = Date.now(); };
    if (mode === 'hls') {
      await chargerHls(); const H = window.Hls;
      if (!H.isSupported()) return suivant(h + ' hls non supporté');
      hls = new H(); hls.on(H.Events.ERROR, (e, d) => d.fatal && k === i && suivant(h + ' hls ' + d.details));
      hls.loadSource(u); hls.attachMedia(m);
    } else m.src = u;
    // Ne pas masquer les refus de lecture : sur mobile, le navigateur peut
    // exiger un appui explicite après un dialogue vocal asynchrone.
    try {
      await m.play();
      msg.textContent = '▶ Lecture en cours : ' + r.titre;
    } catch (err) {
      m.controls = true;
      msg.textContent = 'Titre trouvé : ' + r.titre + '. Appuyez sur ▶ dans le lecteur pour démarrer la lecture.';
    }
    if (r.live) {
      lastProgressAt = Date.now(); lastPosition = m.currentTime || 0;
      // Tolérance de 35 s aux chargements et gels brefs. Ne basculer que si
      // le lecteur est réellement en lecture et que la position reste figée.
      wd = setInterval(() => {
        if (k !== i || m.paused || m.ended || m.readyState < 2) return;
        const pos = m.currentTime || 0;
        if (pos > lastPosition + 0.15) { lastPosition = pos; lastProgressAt = Date.now(); return; }
        if (Date.now() - lastProgressAt > 35000) suivant(h + ' ' + mode + ' flux bloqué plus de 35 s');
      }, 5000);
    }
  };
  msg.textContent = '▶ ' + r.titre; suivant();
  if ('mediaSession' in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: r.titre });
}
// ---------- Dialogue ----------
async function lancer() {
  stopper(); await acces();
  await dire('Que souhaitez-vous écouter ? Dites télé, radio, musique ou vidéo.');
  const a = await ecouter();
  if (a === 'denied') return void (msg.textContent = 'Micro refusé : autorisez-le dans les réglages du navigateur.');
  if (a === 'unsupported') return void (msg.textContent = 'Reconnaissance vocale indisponible : utilisez Chrome ou Edge à jour.');
  if (typeof a === 'string' && a.startsWith('error:')) return void (msg.textContent = 'Erreur microphone (' + a.slice(6) + '). Vérifiez son autorisation et réessayez.');
  const k = a && categorie(a);
  if (!k) return dire(a ? 'Dites télé, radio, musique ou vidéo.' : "Je n'ai rien entendu.");
  const confirmation = { tv: 'Télévision.', radio: 'Radio.', musique: 'Musique.', video: 'Vidéo.' };
  await dire(confirmation[k.c]);
  let q = k.reste;
  if (k.c === 'tv') {
    const disponibles = await chainesTV();
    afficherChaines(disponibles);
    if (!disponibles.length) return dire('Je ne parviens pas à charger la liste des chaînes.');
    if (!q) q = await demander('Quelle chaîne souhaitez-vous regarder ?');
    if (!q) return dire("Je n'ai pas reconnu le nom de la chaîne.");
    const locale = best(q, disponibles, (x) => x.nom + ' ' + (x.alias || ''));
    if (locale && locale.urls && locale.urls.length) {
      await dire('Chaîne trouvée : ' + locale.nom);
      jouer({ urls: locale.urls, titre: locale.nom, video: true, live: true });
      return;
    }
  }
  if (!q) {
    if (k.c === 'musique') {
      const auteurBrut = await demander('Quel auteur ou chanteur ?');
      if (!auteurBrut) return dire("Je n'ai pas reconnu le nom de l'auteur.");
      await dire(`J'ai reconnu : ${auteurBrut}.`);
      const fichiersAuteur = await titresPourAuteur(auteurBrut);
      afficherTitresAuteur(auteurBrut, fichiersAuteur);
      if (!fichiersAuteur.length) return dire(`Aucun titre trouvé pour ${auteurBrut}`);
      const titre = await demander('Quel titre ?');
      if (!titre) return dire("Je n'ai pas reconnu le titre.");
      const choisi = best(titre, fichiersAuteur, (x) => titreAffiche(x) + ' ' + x.name);
      if (!choisi) return dire('Titre non trouvé pour cet auteur');
      try {
        const fichier = choisi.handle ? await choisi.handle.getFile() : choisi.file;
        if (!fichier) return dire('Fichier inaccessible');
        // Lancer immédiatement après le choix. Une annonce vocale asynchrone
        // juste avant play() peut faire perdre l'autorisation de lecture mobile.
        jouer({ urls: [URL.createObjectURL(fichier)], titre: titreAffiche(choisi), video: false });
      } catch (e) { await dire('Fichier inaccessible'); }
      return;
    } else q = await demander(k.c === 'video' ? 'Quel titre ou quel auteur ?' : 'Quelle chaîne ?');
  }
  const r = q && await chercher(k.c, q);
  if (!r) return dire('Non trouvé');
  await dire('Trouvé'); jouer(r);
}
btn.onclick = async () => {
  if (!SR) { msg.textContent = 'Reconnaissance vocale indisponible : utilisez Chrome.'; return; }
  btn.disabled = true;
  try { await lancer(); } catch (e) { msg.textContent = 'Erreur : ' + e.message; }
  btn.disabled = false;
};
refresh();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
