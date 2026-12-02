/* Cartouchier — lanceur de sons en direct (dans l'esprit de Farrago) */
'use strict';
{
// ---------- Utilitaires ----------
// Raccourcis façon Farrago : les 4 rangées du clavier (chiffres, A Z E R…, Q S D F…, W X C V…)
// pour les 4 premières lignes de la grille, puis les mêmes touches avec ⌥ pour les lignes 5 à 8 (80 cases).
// Les touches sont repérées par leur position physique (e.code), donc indépendantes de la disposition.
const KEY_ROWS = [
  ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0'],
  ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP'],
  ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon'],
  ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash'],
];
// Étiquettes d'un clavier AZERTY Mac (remplacées par la vraie disposition quand le navigateur la donne)
const AZERTY = {
  KeyQ: 'A', KeyW: 'Z', KeyE: 'E', KeyR: 'R', KeyT: 'T', KeyY: 'Y', KeyU: 'U', KeyI: 'I', KeyO: 'O', KeyP: 'P',
  KeyA: 'Q', KeyS: 'S', KeyD: 'D', KeyF: 'F', KeyG: 'G', KeyH: 'H', KeyJ: 'J', KeyK: 'K', KeyL: 'L', Semicolon: 'M',
  KeyZ: 'W', KeyX: 'X', KeyC: 'C', KeyV: 'V', KeyB: 'B', KeyN: 'N', KeyM: ',', Comma: ';', Period: ':', Slash: '=',
  Space: 'Espace', Quote: 'Ù', Backquote: '<', IntlBackslash: '@', BracketLeft: '^', BracketRight: '$', Backslash: '`', Minus: ')', Equal: '-',
};
const CHAR2CODE = {};   // pour convertir les anciens raccourcis (lettres)
for (const [code, l] of Object.entries(AZERTY)) CHAR2CODE[l.toLowerCase()] = code;
CHAR2CODE[' '] = 'Space';
let layoutMap = null;
function defaultKey(slot, cols) {
  cols = cols || 10;
  const r = Math.floor(slot / cols), c = slot % cols;
  if (c >= 10 || r >= 8) return '';
  return (r >= 4 ? 'Alt+' : '') + KEY_ROWS[r % 4][c];
}
function codeLabel(code) {
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^Numpad/.test(code)) return 'pavé ' + code.slice(6);
  if (layoutMap && layoutMap.get(code)) { const v = layoutMap.get(code); return v === ' ' ? 'Espace' : v.toUpperCase(); }
  return AZERTY[code] || code.replace(/^Key/, '');
}
function legacyKey(k) {
  if (!k || /^(Alt\+)?[A-Z]/.test(k)) return k || '';
  return CHAR2CODE[k.toLowerCase()] || '';
}
const eventKey = e => (e.altKey ? 'Alt+' : '') + e.code;
const COLORS = ['#e5484d', '#f76b15', '#f5b400', '#46a758', '#12a594', '#0090ff',
  '#3e63dd', '#8e4ec6', '#d6409f', '#a07553', '#6f737d', '#3a3d44'];
const ROW_COLORS = [5, 3, 1, 7, 4, 8];
const COMP_PRESETS = {
  light:  { threshold: -18, ratio: 2,   attack: 20, release: 250, knee: 6, makeup: 3 },
  voice:  { threshold: -24, ratio: 3,   attack: 5,  release: 200, knee: 6, makeup: 6 },
  radio:  { threshold: -28, ratio: 5,   attack: 3,  release: 150, knee: 4, makeup: 10 },
  strong: { threshold: -34, ratio: 10,  attack: 2,  release: 120, knee: 2, makeup: 14 },
};
const $ = (s, r = document) => r.querySelector(s);
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const dbToGain = db => (db <= -60 ? 0 : Math.pow(10, db / 20));
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const stripExt = n => String(n || '').replace(/\.[^.]+$/, '');
function fmt(t, tenths) {
  if (!isFinite(t) || t < 0) t = 0;
  if (tenths && t < 10) return t.toFixed(1);
  const m = Math.floor(t / 60), s = Math.floor(t % 60);
  return m + ':' + String(s).padStart(2, '0');
}
function fmtPrecise(t) {
  if (!isFinite(t) || t < 0) t = 0;
  const m = Math.floor(t / 60);
  return m + ':' + (t % 60).toFixed(2).padStart(5, '0');
}
// m:ss.d (écoulé / restant sur les tuiles)
const fmtT = t => { t = Math.max(0, t || 0); const m = Math.floor(t / 60), s = t - m * 60; return m + ':' + s.toFixed(1).padStart(4, '0'); };
function complementary(hex) {
  try {
    const n = parseInt(String(hex).replace('#', ''), 16);
    let [h, s, v] = rgbToHsv(n >> 16 & 255, n >> 8 & 255, n & 255);
    h = (h + 180) % 360;
    s = Math.max(s, .65); v = Math.max(v, .9);   // toujours vive et lumineuse
    return rgbToHex(...hsvToRgb(h, s, v));
  } catch (e) { return '#ffd400'; }
}
const fmtDb = db => (db > 0 ? '+' : '') + Number(db).toFixed(1) + ' dB';
const keyLabel = k => (!k ? '' : k.startsWith('Alt+') ? '⌥' + codeLabel(k.slice(4)) : codeLabel(k));
let toastT;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => el.classList.remove('show'), 2600);
}
// Bouton à double appui (remplace confirm())
function armed(btn, label, fn) {
  const orig = btn.textContent;
  btn.addEventListener('click', () => {
    if (btn.classList.contains('armed')) { btn.classList.remove('armed'); btn.textContent = orig; fn(); return; }
    btn.classList.add('armed'); btn.textContent = label;
    setTimeout(() => { btn.classList.remove('armed'); btn.textContent = orig; }, 3000);
  });
}

// ---------- Stockage (IndexedDB) ----------
const DB = (() => {
  let dbp = null;
  function open() {
    if (!dbp) dbp = new Promise((res, rej) => {
      const r = indexedDB.open('cartouchier', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('files'); r.result.createObjectStore('kv'); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  async function tx(store, mode, fn) {
    const d = await open();
    return new Promise((res, rej) => {
      const t = d.transaction(store, mode);
      const req = fn(t.objectStore(store));
      t.oncomplete = () => res(req && req.result);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error);
    });
  }
  return {
    get: (st, k) => tx(st, 'readonly', s => s.get(k)),
    put: (st, k, v) => tx(st, 'readwrite', s => s.put(v, k)),
    del: (st, k) => tx(st, 'readwrite', s => s.delete(k)),
    keys: st => tx(st, 'readonly', s => s.getAllKeys()),
    clear: st => tx(st, 'readwrite', s => s.clear()),
  };
})();
let persist = true;

// ---------- État ----------
// view : 'grid' (cartouchier) ou 'list' (liste de lecture) · cursor : prochain son de la liste
// playMode : 'queued' (on lance chaque son) ou 'continuous' (enchaînement) · xfade : fondu enchaîné de la liste
// cursor : son en cours ou prochain son · played : sons déjà joués
function newSet(name) { return { id: uid(), name, cols: 10, rows: 8, tiles: [], view: 'grid', playMode: 'queued', xfade: 0, cursor: null, played: [] }; }
function defaultComp() { return Object.assign({ on: false, preset: 'voice' }, COMP_PRESETS.voice); }
function newTile(slot, cols) {
  return {
    id: uid(), name: '', color: COLORS[7],
    fileId: null, fileName: '', duration: 0, history: [], notes: '',
    volDb: 0, normDb: 0, loop: false, solo: false, hold: false, mode: 'toggle',
    stopMode: 'cut', fadeIn: 0, fadeOut: 1.5, fadeAtEnd: false,
    trimStart: 0, trimEnd: 0, key: defaultKey(slot, cols),
    comp: defaultComp(),
  };
}
const MAX_COLS = 16, MAX_ROWS = 16;
let state = {
  sets: [newSet('Set 1')], current: 0, masterDb: 0, cueDb: 0, fadeAll: 2, xfade: 0, endWarn: 10, theme: { base: 'studio', vars: null }, themes: [], customColors: [],
  outputId: '', cueOutputId: '', ui: { left: true, right: true, edTab: 'play', onairH: 76, lsTarget: 'cue' },
};
function normalize(s) {
  const out = Object.assign({ current: 0, masterDb: 0, cueDb: 0, fadeAll: 2, xfade: 0, endWarn: 10, theme: { base: 'studio', vars: null }, themes: [], outputId: '', cueOutputId: '' }, s);
  out.ui = Object.assign({ left: true, right: true, edTab: 'play', onairH: 76, lsTarget: 'cue' }, s.ui || {});
  out.sets = (s.sets || []).map(set => {
    const ns = Object.assign(newSet(set.name || 'Set'), set);
    ns.tiles = (set.tiles || []).map((t, i) => {
      if (!t) return null;
      const nt = Object.assign(newTile(i, ns.cols), t);
      nt.comp = Object.assign(defaultComp(), t.comp || {});
      nt.history = Array.isArray(t.history) ? t.history : [];
      nt.key = legacyKey(t.key);      // anciens raccourcis (lettre) -> position de touche
      if (!t.stopMode) {            // anciennes sauvegardes
        nt.stopMode = t.fadeOut > 0 ? 'fade' : 'cut';
        if (!(t.fadeOut > 0)) nt.fadeOut = 1.5;
      }
      return nt;
    });
    return ns;
  });
  if (!out.sets.length) out.sets = [newSet('Set 1')];
  out.current = clamp(out.current | 0, 0, out.sets.length - 1);
  return out;
}
let saveT;
function save() {
  clearTimeout(saveT);
  saveT = setTimeout(async () => {
    if (!persist) return;
    try { await DB.put('kv', 'state', JSON.parse(JSON.stringify(state))); }
    catch (e) { console.warn(e); }
    scheduleBackup();
  }, 250);
}
const curSet = () => state.sets[state.current];
const cellCount = s => s.cols * s.rows;
function findTile(id) {
  for (const s of state.sets) {
    const i = s.tiles.findIndex(t => t && t.id === id);
    if (i >= 0) return { set: s, slot: i, tile: s.tiles[i] };
  }
  return null;
}
const tileById = id => { const f = findTile(id); return f ? f.tile : null; };
// Pendant un déplacement, la grille affiche un aperçu (les tuiles délogées prennent
// provisoirement la place de celles qu'on déplace) : `dragView` remplace alors l'état réel à l'écran.
let dragView = null;   // { arr, keys, dest:Set }
const tileAt = i => (dragView ? dragView.arr[i] : curSet().tiles[i]) || null;
const slotOf = id => (dragView ? dragView.arr : curSet().tiles).findIndex(t => t && t.id === id);
const tileEnd = t => (t.trimEnd > 0 ? t.trimEnd : t.duration);
const tileLen = t => Math.max(0, tileEnd(t) - (t.trimStart || 0));
const tileName = t => (t ? t.name || stripExt(t.fileName) || 'Sans titre' : '');
const stopFade = t => (t && t.stopMode === 'fade' ? (t.fadeOut || 0) : 0);

// Agrandit la grille d'un set pour qu'elle contienne au moins `needed` cases
function growSet(s, needed) {
  let grown = false;
  while (cellCount(s) < needed && (s.cols < MAX_COLS || s.rows < MAX_ROWS)) {
    if ((s.rows < s.cols * 0.75 && s.rows < MAX_ROWS) || s.cols >= MAX_COLS) s.rows++;
    else s.cols++;
    grown = true;
  }
  return grown;
}

// ---------- Fichiers ----------
const memFiles = new Map();
async function putFile(rec) {
  const id = uid();
  if (persist) {
    try { await DB.put('files', id, rec); return id; }
    catch (e) { console.warn(e); persist = false; updateStatus(); }
  }
  memFiles.set(id, rec);
  return id;
}
async function getFile(id) {
  if (memFiles.has(id)) return memFiles.get(id);
  if (persist) return DB.get('files', id);
  return null;
}
function usedFileIds() {
  const s = new Set();
  for (const set of state.sets) for (const t of set.tiles) {
    if (!t) continue;
    if (t.fileId) s.add(t.fileId);
    for (const h of t.history || []) s.add(h);
  }
  return s;
}
async function gcFiles() {
  const used = usedFileIds();
  for (const id of [...memFiles.keys()]) if (!used.has(id)) memFiles.delete(id);
  for (const id of [...buffers.keys()]) if (!used.has(id)) buffers.delete(id);
  if (persist) {
    try { for (const k of await DB.keys('files')) if (!used.has(k)) await DB.del('files', k); }
    catch (e) { /* rien */ }
  }
}
let persistAsked = false;
function requestPersist() {
  if (persistAsked) return;
  persistAsked = true;
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) { /* rien */ }
}

// ---------- Moteur audio ----------
// Deux contextes audio : l'antenne (cartouchier) et la pré-écoute (réglages / édition),
// chacun pouvant sortir sur une carte son différente.
let ctx = null, master = null, cueCtx = null, cueMaster = null;
function initAudio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  ctx = new AC({ latencyHint: 'interactive' });
  master = ctx.createGain();
  master.gain.value = dbToGain(state.masterDb);
  master.connect(ctx.destination);
  try {
    cueCtx = new AC({ latencyHint: 'interactive' });
    cueMaster = cueCtx.createGain();
    cueMaster.gain.value = dbToGain(state.cueDb);
    cueMaster.connect(cueCtx.destination);
  } catch (e) { cueCtx = ctx; cueMaster = master; }
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* rien */ }
  outs.outputId = { ctx, node: master, name: 'antenne' };
  outs.cueOutputId = cueCtx !== ctx ? { ctx: cueCtx, node: cueMaster, name: 'pré-écoute' } : null;
  applyOutput(true);
}
function wake() {
  for (const c of [ctx, cueCtx]) if (c && c.state !== 'running') c.resume().catch(() => {});
  for (const o of Object.values(outs)) if (o && o.routed && o.el.paused) o.el.play().catch(() => {});
}

// ---------- Choix des cartes son ----------
// Chrome / Edge : AudioContext.setSinkId (direct, sans latence ajoutée).
// Firefox : pas de setSinkId sur l'AudioContext ; on passe par un élément <audio>
// (MediaStream) qui, lui, accepte setSinkId. La carte se choisit avec la fenêtre
// de Firefox (navigator.mediaDevices.selectAudioOutput).
const SINK_CTX = !!(window.AudioContext && typeof AudioContext.prototype.setSinkId === 'function');
const SINK_EL = typeof HTMLMediaElement !== 'undefined' && typeof HTMLMediaElement.prototype.setSinkId === 'function';
const CAN_SINK = SINK_CTX || SINK_EL;
const CAN_PICK = !!(navigator.mediaDevices && typeof navigator.mediaDevices.selectAudioOutput === 'function');
const outs = {};
const sinkBlocked = new Set();   // carte présente mais pas autorisée
const sinkMissing = new Set();   // carte débranchée : on la reprendra dès qu'elle revient
// La carte est-elle absente ? (null : impossible à dire sans l'autorisation du navigateur)
async function deviceAbsent(id) {
  try {
    const d = (await navigator.mediaDevices.enumerateDevices()).filter(x => x.kind === 'audiooutput');
    if (!d.some(x => x.label)) return null;
    return !d.some(x => x.deviceId === id);
  } catch (e) { return null; }
}
let knownOutputs = [];   // dernière liste complète des cartes son
function routeDirect(o) {
  if (!o.routed) return;
  try { o.node.disconnect(); } catch (e) { /* rien */ }
  o.node.connect(o.ctx.destination);
  o.routed = false;
  try { o.el.pause(); } catch (e) { /* rien */ }
}
function routeElement(o) {
  if (o.routed) return;
  try { o.node.disconnect(); } catch (e) { /* rien */ }
  o.node.connect(o.msd);
  o.routed = true;
  o.el.play().catch(() => {});
}
async function setSink(field, silent) {
  const o = outs[field];
  if (!o || !CAN_SINK) return;
  const id = state[field] || '';
  try {
    if (SINK_CTX) await o.ctx.setSinkId(id);
    else if (!id) routeDirect(o);
    else {
      if (!o.el) {
        o.msd = o.ctx.createMediaStreamDestination();
        o.el = new Audio();
        o.el.srcObject = o.msd.stream;
      }
      await o.el.setSinkId(id);
      routeElement(o);
    }
    const wasOff = sinkBlocked.has(field) || sinkMissing.has(field);
    sinkBlocked.delete(field);
    sinkMissing.delete(field);
    if (wasOff && id) toast(`Sortie ${o.name} rétablie : ${state[field + 'Label'] || 'carte son'}`);
  } catch (e) {
    console.warn(e);
    if (!SINK_CTX) routeDirect(o);
    if (id) {
      // On garde le choix ; en attendant, le son part sur la sortie par défaut.
      const absent = SINK_CTX ? await deviceAbsent(id) : null;
      if (absent) {
        // carte débranchée : rien à autoriser, elle sera reprise automatiquement au rebranchement
        sinkMissing.add(field); sinkBlocked.delete(field);
        if (!silent) toast(`Sortie ${o.name} : « ${state[field + 'Label'] || 'carte son'} » n’est pas branchée, le son sort sur la sortie par défaut`);
      } else {
        sinkBlocked.add(field); sinkMissing.delete(field);
        if (!silent) toast(`Sortie ${o.name} indisponible : ${CAN_PICK ? 'cliquez « Choisir… »' : 'cliquez « Afficher les noms des cartes son »'} pour la réautoriser`);
      }
    } else { sinkBlocked.delete(field); sinkMissing.delete(field); }
  }
  updateStatus();
  if (menuDlg.open) fillOutputs();
}
function applyOutput(silent) {
  setSink('outputId', silent);
  setSink('cueOutputId', silent);
}
function decode(ab) {
  const copy = ab.slice(0);
  return new Promise((res, rej) => {
    const r = ctx.decodeAudioData(copy, res, rej);
    if (r && r.then) r.then(res, rej);
  });
}
const buffers = new Map(), loading = new Map(), failed = new Set();
function loadBuffer(fileId) {
  if (buffers.has(fileId)) return Promise.resolve(buffers.get(fileId));
  if (loading.has(fileId)) return loading.get(fileId);
  const p = (async () => {
    const rec = await getFile(fileId);
    if (!rec) throw new Error('Fichier manquant');
    const buf = await decode(rec.data);
    buffers.set(fileId, buf);
    return buf;
  })();
  loading.set(fileId, p);
  p.then(() => { loading.delete(fileId); failed.delete(fileId); refreshFile(fileId); },
    () => { loading.delete(fileId); failed.add(fileId); refreshFile(fileId); });
  return p;
}
function refreshFile(fileId) {
  curSet().tiles.forEach((t, i) => { if (t && t.fileId === fileId) renderTile(i); });
  const t = edTile();
  if (t && t.fileId === fileId) fillEditor();
}

const voices = new Map();   // tileId -> voix à l'antenne
const fading = new Set();   // voix en train de s'éteindre
const paused = new Map();   // tileId -> position (s)
const pausedQueues = new Map(); // tileId -> file d'attente conservée pendant la pause
let preview = null;         // pré-écoute depuis le panneau de réglages

// Chaîne : source -> fondu -> [compresseur -> compensation] -> volume -> sortie
function makeChain(t, c, dest) {
  const n = { ctx: c, fade: c.createGain(), vol: c.createGain(), comp: null, makeup: null };
  n.vol.gain.value = dbToGain((t.volDb || 0) + (t.normDb || 0));
  n.vol.connect(dest);
  wireChain(n, t);
  return n;
}
function wireChain(n, t) {
  try { n.fade.disconnect(); } catch (e) { /* rien */ }
  if (n.comp) { try { n.comp.disconnect(); n.makeup.disconnect(); } catch (e) { /* rien */ } }
  if (t.comp && t.comp.on) {
    if (!n.comp) { n.comp = n.ctx.createDynamicsCompressor(); n.makeup = n.ctx.createGain(); }
    setCompParams(n, t, true);
    n.fade.connect(n.comp); n.comp.connect(n.makeup); n.makeup.connect(n.vol);
  } else {
    n.fade.connect(n.vol);
  }
}
function setCompParams(n, t, now) {
  if (!n.comp) return;
  const c = t.comp, at = n.ctx.currentTime;
  const set = (p, v) => (now ? p.setValueAtTime(v, at) : p.setTargetAtTime(v, at, 0.02));
  set(n.comp.threshold, c.threshold);
  set(n.comp.knee, c.knee);
  set(n.comp.ratio, c.ratio);
  set(n.comp.attack, c.attack / 1000);
  set(n.comp.release, c.release / 1000);
  set(n.makeup.gain, dbToGain(c.makeup));
}
function chainsOf(id) {
  const out = [];
  const v = voices.get(id);
  if (v) out.push(v);
  if (preview && preview.tileId === id) out.push(preview);
  return out;
}
function disconnectChain(n) {
  try { n.src.disconnect(); n.fade.disconnect(); n.vol.disconnect(); if (n.comp) { n.comp.disconnect(); n.makeup.disconnect(); } } catch (e) { /* rien */ }
}
function activeVoice(id) {
  const v = voices.get(id);
  if (v) return v;
  let f = null;
  for (const x of fading) if (x.tileId === id) f = x;
  return f;
}
function voicePos(v) { return posAt(v, v.ctx.currentTime); }
function posAt(v, time) {
  const el = time - v.startTime;
  if (el < 0) return v.offset;
  let p = v.offset + el;
  if (v.loop) {
    const len = v.end - v.start;
    if (p >= v.end && len > 0) p = v.start + ((p - v.end) % len);
    return p;
  }
  return Math.min(p, v.end);
}

// Appui sur une cartouche (clic ou touche)
function triggerTile(t) {
  wake();
  if (!t.fileId) return;
  if (!buffers.has(t.fileId)) {
    if (failed.has(t.fileId)) { toast('Fichier manquant : remplacez-le dans les réglages'); return; }
    toast('Chargement du son…');
    loadBuffer(t.fileId).then(() => startTile(t)).catch(() => {});
    return;
  }
  const v = voices.get(t.id);
  if (t.hold) { if (!v) startTile(t); return; }
  if (v) {
    if (t.mode === 'pause') { pauseTile(t); return; }
    if (t.mode === 'toggle') { stopVoice(t.id, stopFade(t), true); return; }
    const q = v.queue;           // relance : la file d'attente suit
    v.queue = [];
    stopVoice(t.id, 0.01);
    startTile(t, { queue: q });
    return;
  }
  startTile(t);
}
// Relâchement d'une cartouche en mode maintien
function releaseHold(t) {
  if (t && t.hold && voices.has(t.id)) stopVoice(t.id, stopFade(t), true);
}

function startTile(t, opts = {}) {
  const buf = buffers.get(t.fileId);
  if (!buf) return null;
  // Liste de lecture : un seul son à la fois, pas de boucle ni de solo
  const ls = listSetOf(t.id);
  const loop = !!t.loop && !ls;
  let crossIn = 0;
  if (ls) {
    const xf = Math.max(0, +ls.xfade || 0);
    for (const [id, o] of [...voices]) {
      if (id === t.id || listSetOf(id) !== ls || (o.launched && opts.fromQueue)) continue;
      o.queue = [];
      stopVoice(id, xf > 0 ? xf : 0.03);
      if (xf > 0) crossIn = xf;
    }
    for (const id of [...paused.keys()]) if (id !== t.id && listSetOf(id) === ls) { paused.delete(id); pausedQueues.delete(id); refreshTile(id); }
  }
  if (t.solo && !ls) {
    for (const id of [...voices.keys()]) {
      if (id === t.id) continue;
      const o = tileById(id);
      stopVoice(id, Math.max(stopFade(o), t.fadeIn || 0, 0.05));
    }
  }
  const now = Math.max(opts.when || 0, ctx.currentTime + 0.005);
  const start = clamp(t.trimStart || 0, 0, buf.duration);
  const end = t.trimEnd > 0 ? clamp(t.trimEnd, start + 0.01, buf.duration) : buf.duration;
  let offset = start;
  let queue = opts.queue || [];
  if (opts.offset != null) {
    offset = clamp(opts.offset, start, end - 0.01);
    paused.delete(t.id);
  } else if (paused.has(t.id)) {
    offset = paused.get(t.id);
    paused.delete(t.id);
    if (offset < start || offset >= end - 0.01) offset = start;
    if (!opts.queue && pausedQueues.has(t.id)) queue = pausedQueues.get(t.id);
  }
  pausedQueues.delete(t.id);
  // Liste : ce son devient le son en cours ; en mode continu, le suivant est mis en file
  let autoQ = false;
  if (ls) {
    const nx = nextInList(ls, t.id);
    ls.cursor = t.id;
    if (!ls.played.includes(t.id)) ls.played.push(t.id);
    if (ls.playMode === 'continuous' && nx && !queue.length) { queue = [nx.id]; autoQ = true; }
    if (ls === curSet()) refreshCursor(true);
    save();
  }
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const n = makeChain(t, ctx, master);
  src.connect(n.fade);
  if (loop) { src.loop = true; src.loopStart = start; src.loopEnd = end; src.start(now, offset); }
  else src.start(now, offset, end - offset);
  const fi = opts.fadeIn != null ? opts.fadeIn : Math.max(t.fadeIn || 0, crossIn);
  let fiEnd = 0;
  if (fi > 0 && (offset === start || opts.fadeIn != null || crossIn)) {
    n.fade.gain.setValueAtTime(0, now);
    n.fade.gain.linearRampToValueAtTime(1, now + fi);
    fiEnd = now + fi;
  } else n.fade.gain.setValueAtTime(1, now);
  if (!loop && t.fadeAtEnd && t.stopMode === 'fade' && t.fadeOut > 0) {
    const stopAt = now + (end - offset);
    const fs = Math.max(now + fi, stopAt - t.fadeOut);
    if (fs < stopAt) { n.fade.gain.setValueAtTime(1, fs); n.fade.gain.linearRampToValueAtTime(0, stopAt); }
  }
  const voice = Object.assign(n, { tileId: t.id, src, startTime: now, offset, start, end, loop, queue, launched: false, fiEnd, autoQ, xfade: ls ? Math.max(0, +ls.xfade || 0) : null });
  src.onended = () => voiceEnded(voice);
  const old = voices.get(t.id);
  if (old && old !== voice) { // même son déjà en cours (ex. mis en file après lui-même)
    try { old.src.onended = () => disconnectChain(old); } catch (e) { /* rien */ }
  }
  voices.set(t.id, voice);
  refreshTile(t.id);
  voicesChanged();
  return voice;
}

function voiceEnded(voice) {
  if (voices.get(voice.tileId) === voice) {          // fin naturelle
    voices.delete(voice.tileId);
    if (!voice.launched && voice.queue.length) advanceQueue(voice);
    else {
      const ls = listSetOf(voice.tileId);
      if (ls && ls.cursor === voice.tileId && !listPlaying(ls)) {
        const nx = nextInList(ls, voice.tileId);
        ls.cursor = nx ? nx.id : null;
        save();
        if (ls === curSet()) refreshCursor(true);
      }
    }
    refreshTile(voice.tileId); voicesChanged();
  }
  disconnectChain(voice);
}
// Réglages modifiés pendant la lecture : le son à l'antenne suit en direct
// (boucle, début/fin, fondu de fin, fichier édité…). `map` convertit l'ancienne
// position de lecture en nouvelle (ex. après une coupe dans le fichier).
function liveSync(t, map) {
  if (!t) return;
  if (map && paused.has(t.id)) paused.set(t.id, map(paused.get(t.id)));
  const v = voices.get(t.id);
  const buf = v && buffers.get(t.fileId);
  if (!v || !buf || v.launched || !ctx) { renderPills(); return; }
  const start = clamp(t.trimStart || 0, 0, buf.duration);
  const end = t.trimEnd > 0 ? clamp(t.trimEnd, start + 0.01, buf.duration) : buf.duration;
  const when = Math.max(ctx.currentTime + 0.01, v.startTime);
  const loop = !!t.loop && !listSetOf(t.id);
  let pos = posAt(v, when);
  if (map) pos = map(pos);
  pos = clamp(pos, 0, buf.duration);
  if (loop) { if (pos >= end) pos = start; }
  else if (pos >= end - 0.01) {   // la nouvelle fin est déjà dépassée : le son s'arrête
    stopVoice(t.id, Math.min(stopFade(t), 0.3), true);
    return;
  }
  // nouvelle source, calée à l'échantillon près sur l'ancienne
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(v.fade);
  if (loop) { src.loop = true; src.loopStart = start; src.loopEnd = end; src.start(when, pos); }
  else src.start(when, pos, end - pos);
  const old = v.src;
  old.onended = () => { try { old.disconnect(); } catch (e) { /* rien */ } };
  try { old.stop(when); } catch (e) { /* rien */ }
  Object.assign(v, { src, startTime: when, offset: pos, start, end, loop });
  src.onended = () => voiceEnded(v);
  // enveloppe : fin du fondu d'entrée éventuel, puis fondu de fin recalculé
  const g = v.fade.gain;
  if (typeof g.cancelAndHoldAtTime === 'function') g.cancelAndHoldAtTime(when);
  else { const cur = g.value; g.cancelScheduledValues(when); g.setValueAtTime(cur, when); }
  const up = Math.max(v.fiEnd || 0, when + 0.03);
  g.linearRampToValueAtTime(1, up);
  if (!loop && t.fadeAtEnd && t.stopMode === 'fade' && t.fadeOut > 0) {
    const stopAt = when + (end - pos);
    const fs = Math.max(up, stopAt - t.fadeOut);
    if (fs < stopAt) { g.setValueAtTime(1, fs); g.linearRampToValueAtTime(0, stopAt); }
  }
  refreshTile(t.id);
  renderPills();
}
// Solo activé pendant la lecture : les autres sons s'effacent
function applySolo(t) {
  if (!t || !t.solo || !voices.has(t.id)) return;
  for (const id of [...voices.keys()]) {
    if (id === t.id) continue;
    stopVoice(id, Math.max(stopFade(tileById(id)), 0.05));
  }
}

// advance = true : un arrêt manuel passe au son suivant de la file
function stopVoice(id, fadeSec, advance) {
  const v = voices.get(id);
  if (!v) return;
  voices.delete(id);
  const now = ctx.currentTime;
  const f = Math.max(fadeSec || 0, 0.012);
  const g = v.fade.gain;
  const cur = g.value;
  g.cancelScheduledValues(now);
  g.setValueAtTime(cur, now);
  g.linearRampToValueAtTime(0, now + f);
  try { v.src.stop(now + f + 0.02); } catch (e) { /* rien */ }
  fading.add(v);
  v.src.onended = () => { fading.delete(v); disconnectChain(v); refreshTile(id); renderPills(); };
  if (advance && !v.launched && v.queue.length) advanceQueue(v);
  v.queue = [];
  refreshTile(id);
  voicesChanged();
}
function pauseTile(t) {
  const v = voices.get(t.id);
  if (!v) return;
  const pos = voicePos(v);
  if (v.queue.length) pausedQueues.set(t.id, v.queue);
  v.queue = [];
  stopVoice(t.id, 0.03);
  paused.set(t.id, pos);
  refreshTile(t.id);
}
function stopAll(fadeSec) {
  for (const id of [...voices.keys()]) {
    const v = voices.get(id);
    v.queue = [];
    stopVoice(id, fadeSec > 0 ? fadeSec : 0);
  }
  if (!(fadeSec > 0)) {
    const now = ctx.currentTime;
    for (const v of [...fading]) {
      try {
        v.fade.gain.cancelScheduledValues(now);
        v.fade.gain.setValueAtTime(v.fade.gain.value, now);
        v.fade.gain.linearRampToValueAtTime(0, now + 0.012);
        v.src.stop(now + 0.03);
      } catch (e) { /* rien */ }
    }
  }
  const pIds = [...paused.keys()];
  paused.clear(); pausedQueues.clear();
  pIds.forEach(refreshTile);
  renderPills();
}

// ---------- Liste de lecture ----------
const isList = (s = curSet()) => s.view === 'list';
function listSlots(s) {
  const n = cellCount(s), out = [];
  for (let i = 0; i < n; i++) if (s.tiles[i]) out.push(i);
  return out;
}
function listSetOf(id) {
  const f = findTile(id);
  return f && isList(f.set) && f.slot < cellCount(f.set) ? f.set : null;
}
function nextInList(s, id) {
  const n = cellCount(s);
  let i = s.tiles.findIndex(t => t && t.id === id);
  if (i < 0) return null;
  for (i++; i < n; i++) if (s.tiles[i]) return s.tiles[i];
  return null;
}
function cursorTile(s = curSet()) {
  const t = s.cursor ? s.tiles.find(x => x && x.id === s.cursor) : null;
  return t && slotOfIn(s, t.id) < cellCount(s) ? t : null;
}
const slotOfIn = (s, id) => s.tiles.findIndex(t => t && t.id === id);
const prevInList = (s, id) => { const sl = listSlots(s); const k = sl.indexOf(slotOfIn(s, id)); return k > 0 ? s.tiles[sl[k - 1]] : null; };
const firstInList = s => { const sl = listSlots(s); return sl.length ? s.tiles[sl[0]] : null; };
// Son de la liste en cours de lecture (le plus récent)
function listPlaying(s) {
  let v = null;
  for (const x of voices.values()) if (listSetOf(x.tileId) === s && (!v || x.startTime > v.startTime)) v = x;
  return v;
}
// Sélection (curseur) : ce que la touche Entrée ou ▶ lancera
function setCursor(s, id) {
  s.cursor = id || null;
  save();
  if (s === curSet()) refreshCursor(true);
}
function moveCursor(d) {
  const s = curSet(), slots = listSlots(s);
  if (!slots.length) return;
  const cur = cursorTile(s);
  let k = cur ? slots.indexOf(slotOfIn(s, cur.id)) : (d > 0 ? -1 : slots.length);
  k = clamp(k + d, 0, slots.length - 1);
  setCursor(s, s.tiles[slots[k]].id);
}
// Lance une ligne de la liste (reprend là où elle était si elle est en pause)
function playRow(t, fromStart) {
  wake();
  if (!t || !t.fileId) return;
  if (fromStart) { paused.delete(t.id); pausedQueues.delete(t.id); }
  if (!buffers.has(t.fileId)) {
    if (failed.has(t.fileId)) { toast('Fichier manquant : remplacez-le dans les réglages'); return; }
    toast('Chargement du son…');
    loadBuffer(t.fileId).then(() => startTile(t)).catch(() => {});
    return;
  }
  if (voices.has(t.id)) { voices.get(t.id).queue = []; stopVoice(t.id, 0.01); }
  startTile(t);
}
// Clic sur une ligne : la lance, ou l'arrête si elle joue déjà
function rowClick(t) {
  if (voices.has(t.id)) { stopVoice(t.id, Math.max(stopFade(t), 0.03)); return; }
  playRow(t);
}
function listNext() {
  const s = curSet();
  const v = listPlaying(s);
  let t;
  if (v) t = nextInList(s, v.tileId);
  else {
    const c = cursorTile(s);
    t = c;
    while (t && s.played.includes(t.id) && !paused.has(t.id)) t = nextInList(s, t.id);
    if (!c && !s.played.length) t = firstInList(s);
  }
  if (!t) { toast(listSlots(s).length ? 'Fin de la liste' : 'Liste vide'); return; }
  playRow(t, true);
}
function listPrev() {
  const s = curSet();
  const v = listPlaying(s);
  const ref = v ? tileById(v.tileId) : cursorTile(s);
  if (!ref) { const f = firstInList(s); if (f) playRow(f, true); return; }
  // pendant la lecture, après 3 s : on reprend le son au début
  const t = v && voicePos(v) - v.start > 3 ? ref : (prevInList(s, ref.id) || ref);
  playRow(t, true);
}
function listToggle() {
  const s = curSet();
  const v = listPlaying(s);
  if (v && voices.get(v.tileId) === v) { pauseTile(tileById(v.tileId)); voicesChanged(); return; }
  const c = cursorTile(s) || (!s.played.length ? firstInList(s) : null);
  if (!c) { toast(listSlots(s).length ? 'Fin de la liste : « Réinitialiser » pour la reprendre' : 'Liste vide'); return; }
  playRow(c);
}
function listStop() {
  const s = curSet();
  for (const [id, v] of [...voices]) if (listSetOf(id) === s) { v.queue = []; stopVoice(id, 0.05); }
  for (const id of [...paused.keys()]) if (listSetOf(id) === s) { paused.delete(id); pausedQueues.delete(id); refreshTile(id); }
  voicesChanged();
}
function listReset() {
  const s = curSet();
  s.played = [];
  const v = listPlaying(s);
  s.cursor = v ? v.tileId : (firstInList(s) || {}).id || null;
  if (v) s.played.push(v.tileId);
  save(); renderGrid();
}
function setPlayMode(s, mode) {
  s.playMode = mode;
  for (const v of voices.values()) {
    if (listSetOf(v.tileId) !== s || v.launched) continue;
    if (mode === 'continuous' && !v.queue.length) { const nx = nextInList(s, v.tileId); if (nx) { v.queue = [nx.id]; v.autoQ = true; } }
    if (mode !== 'continuous' && v.autoQ) { v.queue = []; v.autoQ = false; }
  }
  save(); renderPills(); refreshListBar();
}
function setListXfade(s, x) {
  s.xfade = clamp(+x || 0, 0, 10);
  for (const v of voices.values()) if (listSetOf(v.tileId) === s) v.xfade = s.xfade;
  save(); refreshListBar();
}
// Dernière case de la liste + 1 (la grille s'allonge d'une ligne si besoin)
function appendSlot(s) {
  const slots = listSlots(s);
  const j = slots.length ? slots[slots.length - 1] + 1 : 0;
  while (j >= cellCount(s) && s.rows < MAX_ROWS) s.rows++;
  if (j < cellCount(s) && !s.tiles[j]) return j;
  return freeSlot(s, 0);
}
// Réordonne la liste : les cartouches `slots` vont avant (ou après) la case `target`
// (target null : en fin de liste). Les sons changent de case entre eux ; chacun garde son raccourci.
function listInsert(slots, target, after, copy) {
  const s = curSet();
  const occ = listSlots(s);
  let order = occ.map(i => s.tiles[i]);
  const moving = slots.map(i => s.tiles[i]).filter(Boolean);
  if (!moving.length) return;
  const tgt = target != null ? s.tiles[target] : null;
  if (tgt && !copy && moving.includes(tgt)) return;
  const usedKeys = new Set(order.map(t => t.key));
  const items = copy ? moving.map(t => {
    const nt = JSON.parse(JSON.stringify(t));
    nt.id = uid(); nt.name = tileName(t) + ' (copie)'; nt.key = '';
    return nt;
  }) : moving;
  if (!copy) order = order.filter(t => !moving.includes(t));
  let pos = tgt ? order.indexOf(tgt) + (after ? 1 : 0) : order.length;
  order.splice(pos, 0, ...items);
  const avail = occ.slice();
  if (avail.length < order.length) {      // copies : cases libres après la fin de la liste
    let j = occ.length ? occ[occ.length - 1] + 1 : 0;
    while (avail.length < order.length) {
      while (j >= cellCount(s) && s.rows < MAX_ROWS) s.rows++;
      if (j >= cellCount(s)) break;
      if (!s.tiles[j]) avail.push(j);
      j++;
    }
    for (let i = 0; avail.length < order.length && i < cellCount(s); i++) if (!s.tiles[i] && !avail.includes(i)) avail.push(i);
    avail.sort((a, b) => a - b);
    if (avail.length < order.length) { toast('Set au maximum : copie impossible'); return; }
  }
  for (const i of occ) s.tiles[i] = null;
  order.forEach((t, k) => { s.tiles[avail[k]] = t; });
  if (copy) items.forEach(t => { const k = defaultKey(slotOfIn(s, t.id), s.cols); if (k && !usedKeys.has(k)) { t.key = k; usedKeys.add(k); } });
  picked = new Set(items.map(t => t.id));
  save(); renderGrid(); fillSetPanel(); renderSetList(); updateStatus();
  if (copy) toast(`${items.length} cartouche(s) copiée(s)`);
}
async function addFilesList(files, before) {
  const s = curSet();
  const ids = await addFiles(files, appendSlot(s));
  if (before != null && ids && ids.length && s === curSet()) listInsert(ids.map(id => slotOfIn(s, id)), before, false, false);
}
function setView(view) {
  const s = curSet();
  if (s.view === view) return;
  s.view = view;
  if (view === 'list' && !cursorTile(s)) { const sl = listSlots(s); s.cursor = sl.length ? s.tiles[sl[0]].id : null; }
  if (!Array.isArray(s.played)) s.played = [];
  // retour au cartouchier : plus d'enchaînement automatique, fondu de la file générale
  if (view !== 'list') for (const v of voices.values()) { const f = findTile(v.tileId); if (f && f.set === s) { if (v.autoQ) { v.queue = []; v.autoQ = false; } v.xfade = null; } }
  save(); renderTabs(); renderSetList(); fillSetPanel(); renderGrid(); renderPills();
}

// ---------- File d'attente ----------
let standby = [];   // sons préparés dans la zone En cours, lancés au clic
function launchStandby() {
  wake();
  let q = standby.filter(id => tileById(id));
  standby = [];
  while (q.length) {
    const t = tileById(q.shift());
    if (!t || !t.fileId) continue;
    if (!buffers.has(t.fileId)) { toast('Son en cours de chargement'); standby = [t.id, ...q]; renderPills(); return; }
    if (voices.has(t.id)) { voices.get(t.id).queue = []; stopVoice(t.id, 0.01); }
    paused.delete(t.id);
    startTile(t, { queue: q });
    return;
  }
  renderPills();
}
function lastVoice() {
  let v = null;
  for (const x of voices.values()) if (!v || x.startTime > v.startTime) v = x;
  return v;
}
function enqueue(t, target, quiet) {
  wake();
  if (!t || !t.fileId) return;
  if (!buffers.has(t.fileId)) loadBuffer(t.fileId).catch(() => {});
  const v = target === 'standby' ? null : target && voices.get(target.tileId) === target ? target : lastVoice();
  if (!v || target === 'standby') {
    // Rien ne joue : le son est préparé et attend un clic pour partir
    standby.push(t.id);
    renderPills();
    if (!quiet) toast(standby.length === 1 ? `« ${tileName(t)} » prêt : cliquez sa pastille pour le lancer` : `« ${tileName(t)} » ajouté à la suite des sons prêts`);
    return;
  }
  v.queue.push(t.id);
  renderPills();
  if (!quiet) toast(`« ${tileName(t)} » suivra « ${tileName(tileById(v.tileId))} »`);
}
// Lance le premier son de la file de `v` (au temps `when` si donné), et lui transmet le reste
function advanceQueue(v, when, fadeIn) {
  let q = v.queue.slice();
  v.queue = [];
  v.launched = true;
  while (q.length) {
    const t = tileById(q.shift());
    if (!t || !buffers.has(t.fileId)) continue;
    const other = voices.get(t.id);
    if (other && other !== v) { other.queue = []; stopVoice(t.id, 0.02); }
    paused.delete(t.id);
    startTile(t, { when, queue: q, fadeIn, fromQueue: true });
    return;
  }
}
// Enchaînement sans blanc : on programme le son suivant juste avant la fin
// Avec un fondu enchaîné, le suivant démarre avant la fin et les deux se croisent
function tickQueues() {
  const list = [...voices.values()];
  const now = ctx.currentTime;
  for (const v of list) {
    if (v.loop || v.launched || !v.queue.length) continue;
    const endAt = v.startTime + (v.end - v.offset);
    const next = tileById(v.queue[0]);
    let xf = Math.max(0, v.xfade != null ? v.xfade : (+state.xfade || 0));
    if (xf > 0 && next) xf = Math.min(xf, (v.end - v.offset) / 2, Math.max(0.05, tileLen(next) / 2));
    const startAt = endAt - xf;
    if (startAt - now >= 0.15) continue;
    const when = Math.max(startAt, now + 0.005);
    if (xf > 0 && endAt - when > 0.02) {
      const g = v.fade.gain;
      g.cancelScheduledValues(when);
      g.setValueAtTime(g.value || 1, when);
      g.linearRampToValueAtTime(0, endAt);
      advanceQueue(v, when, endAt - when);
    } else advanceQueue(v, Math.max(endAt, now + 0.005));
  }
}

// ---------- Pré-écoute (sortie séparée) ----------
function playPreview(t, a, b) {
  stopPreview();
  const buf = buffers.get(t.fileId);
  if (!buf) return;
  wake();
  const src = cueCtx.createBufferSource();
  src.buffer = buf;
  const n = makeChain(t, cueCtx, cueMaster);
  src.connect(n.fade);
  const now = cueCtx.currentTime + 0.005;
  src.start(now, a, Math.max(0.01, b - a));
  n.fade.gain.setValueAtTime(1, now);
  preview = Object.assign(n, { tileId: t.id, src, startTime: now, offset: a, start: a, end: b, loop: false, sel: !!(sel && a === sel.a) });
  const me = preview;
  src.onended = () => { disconnectChain(me); if (preview === me) preview = null; };
}
function stopPreview() {
  if (!preview) return;
  try { preview.src.stop(); } catch (e) { /* rien */ }
  preview = null;
}
function voicesChanged() { renderTabs(); renderSetList(); renderPills(); updateStatus(); refreshListBar(); }

// ---------- Formes d'onde ----------
function peaksRange(buf, from, to, n) {
  const sr = buf.sampleRate;
  const a0 = clamp(Math.floor(from * sr), 0, buf.length);
  const a1 = clamp(Math.ceil(to * sr), a0 + 1, buf.length);
  const chs = [];
  for (let k = 0; k < Math.min(2, buf.numberOfChannels); k++) chs.push(buf.getChannelData(k));
  const out = new Float32Array(n);
  const step = (a1 - a0) / n;
  for (let i = 0; i < n; i++) {
    const a = a0 + Math.floor(i * step);
    const b = Math.max(a + 1, Math.min(a1, a0 + Math.floor((i + 1) * step)));
    const stride = Math.max(1, Math.floor((b - a) / 256));
    let m = 0;
    for (const d of chs) for (let j = a; j < b; j += stride) { const v = d[j] < 0 ? -d[j] : d[j]; if (v > m) m = v; }
    out[i] = m;
  }
  return out;
}
function drawTileWave(el, t) {
  const cv = el._wf;
  if (!cv) return;
  const buf = buffers.get(t.fileId);
  const dpr = window.devicePixelRatio || 1;
  const W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr);
  if (!W || !H) return;
  const gain = dbToGain((t.volDb || 0) + (t.normDb || 0));
  const key = [t.fileId, t.trimStart, t.trimEnd, W, H, t.color, gain].join('|');
  if (cv._key === key) return;
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  g.clearRect(0, 0, W, H);
  if (!buf) return;
  cv._key = key;
  const bars = Math.max(8, Math.floor(W / (3 * dpr)));
  const p = peaksRange(buf, t.trimStart || 0, tileEnd(t), bars);
  const bw = W / bars;
  g.fillStyle = t.color;
  g.globalAlpha = .85;
  // même échelle que l'onde des réglages : niveau réel après volume et normalisation (au-delà de 0 dBFS : rouge)
  for (let i = 0; i < bars; i++) {
    const a = p[i] * gain;
    const h = Math.max(dpr, Math.min(1, a) * H);
    g.fillStyle = a > 1 ? '#e5484d' : t.color;
    g.fillRect(i * bw, (H - h) / 2, Math.max(dpr, bw - dpr), h);
  }
}
let wfT;
function redrawTileWaves() {
  clearTimeout(wfT);
  wfT = setTimeout(() => {
    const s = curSet();
    tileEls.forEach((el, i) => { const t = s.tiles[i]; if (t && el._wf) drawTileWave(el, t); });
    if (edTile()) { drawWave(); drawLsWave(); }
  }, 60);
}

// ---------- Rendu ----------
const grid = $('#grid');
let tileEls = [];
let editing = false;

function render() { renderTabs(); renderSetList(); fillSetPanel(); renderGrid(); }
function setIsLive(s) { return s.tiles.some(t => t && voices.has(t.id)); }
function goSet(i) {
  picked.clear(); pickAnchor = null;
  state.current = (i + state.sets.length) % state.sets.length;
  save(); render();
}
const LIST_ICO = '<svg class="tab-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>';
function renderTabs() {
  $('#tabs').innerHTML = state.sets.map((s, i) =>
    `<button class="tab${i === state.current ? ' active' : ''}${setIsLive(s) ? ' live' : ''}" data-i="${i}" title="${isList(s) ? 'Liste de lecture' : 'Cartouchier'}">${isList(s) ? LIST_ICO : ''}${esc(s.name)}</button>`).join('');
  const vb = $('#viewBtn');
  if (vb) { vb.classList.toggle('on', isList()); vb.setAttribute('aria-pressed', isList() ? 'true' : 'false'); }
}
function renderSetList() {
  $('#setList').innerHTML = state.sets.map((s, i) => {
    const n = s.tiles.filter(Boolean).length;
    return `<li><button class="set-item${i === state.current ? ' active' : ''}${setIsLive(s) ? ' live' : ''}" data-i="${i}">` +
      `<span class="set-dot"></span>${isList(s) ? LIST_ICO : ''}<span class="set-name">${esc(s.name)}</span><span class="spacer"></span>` +
      `<span class="set-count">${n} son${n > 1 ? 's' : ''}</span></button></li>`;
  }).join('');
}
function renderGrid() {
  const s = curSet();
  grid.classList.toggle('list', isList(s));
  if (isList(s)) { renderList(); return; }
  grid.style.removeProperty('grid-template-rows');
  grid.style.setProperty('--cols', s.cols);
  grid.style.setProperty('--rows', s.rows);
  const n = cellCount(s);
  grid.classList.toggle('dense', n > 36);
  grid.classList.toggle('xdense', n > 80);
  grid.innerHTML = '';
  tileEls = [];
  for (let i = 0; i < n; i++) {
    const el = document.createElement('div');
    el.className = 'tile';
    el.dataset.i = i;
    grid.appendChild(el);
    tileEls[i] = el;
  }
  layoutBusy = true;
  for (let i = 0; i < tileEls.length; i++) renderTile(i);
  layoutBusy = false;
  layoutRows();
}
// Lignes vides masquées (sauf pendant un glisser-déposer) ; la hauteur des lignes s'adapte
let layoutBusy = false;
const showAllRows = () => document.body.classList.contains('dragging') || document.body.classList.contains('filedrag');
function layoutRows() {
  if (isList()) { redrawTileWaves(); return; }
  if (layoutBusy || !tileEls.length) return;
  const s = curSet(), cols = s.cols, rows = s.rows;
  let vis = [];
  for (let r = 0; r < rows; r++) {
    if (showAllRows()) { vis.push(r); continue; }
    for (let c = 0; c < cols; c++) if (tileAt(r * cols + c)) { vis.push(r); break; }
  }
  if (!vis.length) vis = [...Array(rows).keys()];          // set vide : toute la grille
  const set = new Set(vis);
  tileEls.forEach((el, i) => el.classList.toggle('row-hidden', !set.has(Math.floor(i / cols))));
  const cs = getComputedStyle(grid);
  const gap = parseFloat(cs.rowGap) || 10;
  const H = grid.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  const W = grid.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const colW = (W - gap * (cols - 1)) / cols;
  const fit = (H - gap * (vis.length - 1)) / vis.length;
  const rowH = Math.max(28, Math.min(fit, colW * 1.3));    // les tuiles grandissent sans s'étirer à l'excès
  grid.style.gridTemplateRows = `repeat(${vis.length}, ${Math.floor(rowH)}px)`;
  redrawTileWaves();
}
function refreshTile(id) { const i = slotOf(id); if (i >= 0) renderTile(i); }
function tileFlags(t) {
  const f = [];
  if (t.hold) f.push(['H', 'Maintien : joue tant que c’est enfoncé']);
  else if (t.mode === 'pause') f.push(['⏸', 'Pausable']);
  else if (t.mode === 'retrigger') f.push(['↺', 'Relance depuis le début']);
  if (t.loop) f.push(['⟳', 'Boucle']);
  if (t.solo) f.push(['S', 'Solo']);
  if (t.stopMode === 'fade') f.push(['◢', `Arrêt en fondu (${t.fadeOut} s)`]);
  if (t.comp && t.comp.on) f.push(['C', 'Compression']);
  if (t.notes && t.notes.trim()) f.push(['≡', 'Notes']);
  return f;
}
function renderTile(i) {
  if (isList()) { renderRow(i); return; }
  const el = tileEls[i];
  if (!el) return;
  const t = dragView && dragView.dest.has(i) ? null : tileAt(i);
  if (!layoutBusy) requestAnimationFrame(layoutRows);
  if (!t) {
    el.className = 'tile empty' + (dragView && dragView.dest.has(i) ? ' drop-dest' : '');
    el.style.removeProperty('--c');
    el.title = 'Double-clic pour ajouter un son, ou glissez-y des fichiers';
    const k = dragView ? dragView.keys[i] : defaultKey(i, curSet().cols);
    el.innerHTML = `<span class="key">${esc(keyLabel(k))}</span>`;
    el._prog = el._el = el._rem = el._wf = null;
    return;
  }
  const st = voices.has(t.id) ? 'playing' : activeVoice(t.id) ? 'fading' : paused.has(t.id) ? 'paused' : '';
  const status = !t.fileId || failed.has(t.fileId) ? 'missing' : !buffers.has(t.fileId) ? 'loading' : '';
  el.className = 'tile' + (st ? ' ' + st : '') + (status ? ' ' + status : '') + (t.id === edId ? ' selected' : '') + (picked.has(t.id) ? ' picked' : '');
  el.style.setProperty('--c', t.color);
  el.style.setProperty('--cc', complementary(t.color));
  const flags = tileFlags(t);
  el.title = t.notes ? t.notes.slice(0, 300) : '';
  el.innerHTML = `<div class="prog"></div><canvas class="wf"></canvas>` +
    `<span class="name">${esc(tileName(t))}</span>` +
    `<span class="flags">${flags.map(([s, l]) => `<i title="${esc(l)}">${s}</i>`).join('')}</span>` +
    `<button type="button" class="gear" tabindex="-1" title="Régler">✎</button>` +
    (status === 'missing' ? '<span class="warn">Fichier manquant</span>' : status === 'loading' ? '<span class="warn">Chargement…</span>' : '') +
    `<div class="foot"><span class="t-el"></span><span class="key">${esc(keyLabel(dragView ? dragView.keys[i] : t.key))}</span><span class="t-rem"></span></div>`;
  el._prog = el.querySelector('.prog');
  el._el = el.querySelector('.t-el');
  el._rem = el.querySelector('.t-rem');
  el._wf = el.querySelector('.wf');
  drawTileWave(el, t);
  updateProgress(i, t);
}
// ---------- Vue liste (lecteur façon playlist) ----------
let relistT = 0;
function relist() { if (!relistT) relistT = requestAnimationFrame(() => { relistT = 0; if (isList()) renderGrid(); }); }
const ICO = {
  prev: '<svg viewBox="0 0 24 24"><path class="fill" d="M19 5v14L9 12z"/><path d="M6 5v14"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path class="fill" d="M7 5v14l12-7z"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><rect class="fill" x="6" y="5" width="4" height="14" rx="1"/><rect class="fill" x="14" y="5" width="4" height="14" rx="1"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path class="fill" d="M5 5v14l10-7z"/><path d="M18 5v14"/></svg>',
  stop: '<svg viewBox="0 0 24 24"><rect class="fill" x="6" y="6" width="12" height="12" rx="1.5"/></svg>',
};
function renderList() {
  const s = curSet();
  grid.style.removeProperty('grid-template-rows');
  grid.innerHTML = `<div class="list-bar">
      <div class="transport">
        <button type="button" class="ibtn" data-act="prev" title="Précédent (au-delà de 3 s : reprend le son au début)" aria-label="Précédent">${ICO.prev}</button>
        <button type="button" class="ibtn big" data-act="toggle" title="Lecture / pause" aria-label="Lecture ou pause">${ICO.play}</button>
        <button type="button" class="ibtn" data-act="next" title="Suivant (Espace)" aria-label="Suivant">${ICO.next}</button>
        <button type="button" class="ibtn" data-act="stop" title="Arrêter la liste" aria-label="Arrêter">${ICO.stop}</button>
      </div>
      <span class="list-now"></span>
      <span class="spacer"></span>
      <span class="list-sum"></span>
    </div>
    <div class="list-rows"></div>
    <div class="list-foot">
      <label>Lecture
        <span class="seg" data-act="mode" role="group" aria-label="Mode de lecture">
          <button type="button" data-v="queued" title="À la demande : chaque son s'arrête à sa fin ; Suivant (Espace) lance le prochain">À la demande</button>
          <button type="button" data-v="continuous" title="Continu : les sons s'enchaînent tout seuls jusqu'à la fin de la liste">Continu</button>
        </span>
      </label>
      <label class="xf" title="Durée du fondu enchaîné entre deux sons de la liste (et quand on passe au suivant pendant la lecture)">Fondu enchaîné
        <input type="range" data-act="xfade" min="0" max="10" step="0.1"><output></output></label>
      <span class="spacer"></span>
      <button type="button" class="btn small" data-act="reset" title="Marquer tous les sons comme non joués et revenir au premier">Réinitialiser la liste</button>
    </div>`;
  const box = grid.querySelector('.list-rows');
  tileEls = [];
  const slots = listSlots(s);
  slots.forEach((i, k) => {
    const el = document.createElement('div');
    el.className = 'tile row';
    el.dataset.i = i;
    el._n = k + 1;
    box.appendChild(el);
    tileEls[i] = el;
  });
  const add = document.createElement('div');
  add.className = 'tile empty add';
  add.title = 'Cliquez pour ajouter des sons en fin de liste, ou glissez-y des fichiers';
  add.innerHTML = '<span>＋ Ajouter des sons</span>';
  box.appendChild(add);
  for (const i of slots) renderRow(i);
  refreshListBar();
}
function renderRow(i) {
  const s = curSet();
  const el = tileEls[i], t = s.tiles[i];
  if (!el || !t) { if (el || t) relist(); return; }
  const st = voices.has(t.id) ? 'playing' : activeVoice(t.id) ? 'fading' : paused.has(t.id) ? 'paused' : '';
  const status = !t.fileId || failed.has(t.fileId) ? 'missing' : !buffers.has(t.fileId) ? 'loading' : '';
  el.className = 'tile row' + (st ? ' ' + st : '') + (status ? ' ' + status : '') + (t.id === edId ? ' selected' : '') +
    (picked.has(t.id) ? ' picked' : '') + (s.cursor === t.id ? ' cue' : '') + ((s.played || []).includes(t.id) ? ' played' : '');
  el.style.setProperty('--c', t.color);
  el.style.setProperty('--cc', complementary(t.color));
  const note = el.querySelector('.r-note');
  if (note && note === document.activeElement) {    // note en cours de frappe : on ne reconstruit pas la ligne
    el.querySelector('.r-name').textContent = tileName(t);
    updateProgress(i, t);
    return;
  }
  el.innerHTML = `<span class="r-dot" title="Pastille pleine : pas encore joué · vide : déjà joué. Cliquer pour basculer (remettre « non joué »)"></span>` +
    `<div class="r-card"><div class="prog"></div><canvas class="wf"></canvas>` +
    `<span class="r-name">${esc(tileName(t))}</span>` +
    (status === 'missing' ? '<span class="r-warn">Fichier manquant</span>' : status === 'loading' ? '<span class="r-warn">Chargement…</span>' : '') +
    `<span class="t-el"></span><span class="t-rem"></span>` +
    `<button type="button" class="gear" tabindex="-1" title="Régler">✎</button></div>` +
    `<textarea class="r-note" rows="2" spellcheck="false" placeholder="Cliquez pour ajouter une note…">${esc(t.notes || '')}</textarea>`;
  el._prog = el.querySelector('.prog');
  el._el = el.querySelector('.t-el');
  el._rem = el.querySelector('.t-rem');
  el._wf = el.querySelector('.wf');
  drawTileWave(el, t);
  updateProgress(i, t);
}
function refreshCursor(scroll) {
  if (!isList()) return;
  const s = curSet();
  let cueEl = null;
  tileEls.forEach((el, i) => {
    const t = s.tiles[i];
    el.classList.toggle('cue', !!(t && t.id === s.cursor));
    el.classList.toggle('played', !!(t && (s.played || []).includes(t.id)));
    if (t && t.id === s.cursor) cueEl = el;
  });
  if (scroll && cueEl) cueEl.scrollIntoView({ block: 'nearest' });
  refreshListBar();
}
function refreshListBar() {
  if (!isList()) return;
  const s = curSet();
  const bar = grid.querySelector('.list-bar'), foot = grid.querySelector('.list-foot');
  if (!bar || !foot) return;
  const v = listPlaying(s);
  const playing = !!(v && voices.get(v.tileId) === v);
  const tg = bar.querySelector('[data-act="toggle"]');
  tg.innerHTML = playing ? ICO.pause : ICO.play;
  tg.classList.toggle('on', playing);
  const c = cursorTile(s);
  const cur = playing ? tileById(v.tileId) : c;
  const lbl = playing ? 'En cours' : c && paused.has(c.id) ? 'En pause' : 'Prochain';
  bar.querySelector('.list-now').innerHTML = cur ? `${lbl} : <b style="--c:${esc(cur.color)}">${esc(tileName(cur))}</b>` : '<i>Fin de la liste</i>';
  const slots = listSlots(s);
  const tot = slots.reduce((a, i) => a + tileLen(s.tiles[i]), 0);
  const left = slots.filter(i => !(s.played || []).includes(s.tiles[i].id)).length;
  bar.querySelector('.list-sum').textContent = `${slots.length} son${slots.length > 1 ? 's' : ''} · ${fmt(tot)}` + (left < slots.length ? ` · ${left} restant${left > 1 ? 's' : ''}` : '');
  foot.querySelectorAll('[data-act="mode"] button').forEach(b => b.classList.toggle('on', b.dataset.v === (s.playMode || 'queued')));
  const xr = foot.querySelector('[data-act="xfade"]');
  if (document.activeElement !== xr) xr.value = s.xfade || 0;
  foot.querySelector('.xf output').textContent = (+s.xfade || 0).toFixed(1) + ' s';
}
function updateProgress(i, t) {
  const el = tileEls[i];
  if (!el || !el._prog) return;
  const len = tileLen(t);
  const v = activeVoice(t.id);
  let pos = null;
  if (v) pos = voicePos(v);
  else if (paused.has(t.id)) pos = paused.get(t.id);
  if (pos === null) {
    el._prog.style.transform = 'scaleX(0)';
    el._el.textContent = fmtT(0);
    el._rem.textContent = len ? fmtT(len) : '';
    return;
  }
  const s0 = v ? v.start : (t.trimStart || 0);
  const e0 = v ? v.end : tileEnd(t);
  const frac = e0 > s0 ? clamp((pos - s0) / (e0 - s0), 0, 1) : 0;
  el._prog.style.transform = `scaleX(${frac})`;
  el._el.textContent = fmtT(Math.max(0, pos - s0));
  el._rem.textContent = (v && v.loop ? '⟳ ' : '-') + fmtT(Math.max(0, e0 - pos));
}

// Zone « En cours » : une pastille par son, suivie de sa file d'attente
let pillEls = new Map();
function renderPills() {
  const box = $('#pills');
  const list = [...voices.values(), ...fading].sort((a, b) => a.startTime - b.startTime)
    .filter(v => { const ls = listSetOf(v.tileId); return !ls || (!fading.has(v) && listPlaying(ls) === v); });
  box.innerHTML = '';
  pillEls = new Map();
  for (const v of list) {
    const t = tileById(v.tileId);
    if (!t) continue;
    const isFading = fading.has(v);
    const chain = document.createElement('div');
    chain.className = 'chain';
    const b = document.createElement('div');
    b.setAttribute('role', 'button');
    b.className = 'pill' + (isFading ? ' fading' : '') + (v.startTime > ctx.currentTime + 0.02 ? ' cued' : '');
    b.style.setProperty('--c', t.color);
    const fd = pillFade(t);
    b.title = isFading ? `${tileName(t)} — en fondu`
      : `${tileName(t)}\nClic : coupure nette · ◢ : fondu de ${fd} s\nGlissez une cartouche ici pour l'enchaîner après ce son.`;
    b.innerHTML = `<span class="pill-text"><span class="pill-name">${esc(tileName(t))}</span><span class="pill-time"></span><span class="pill-flags">${tileFlags(t).map(([f, l]) => `<i title="${esc(l)}">${f}</i>`).join('')}</span></span>` +
      (isFading ? '' : `<button type="button" class="pill-fade" title="Fondu de sortie (${fd} s)" aria-label="Arrêter en fondu"><svg viewBox="0 0 24 24"><path d="M3 5 21 18v1H3z"/></svg></button>`) +
      `<i class="pill-bar"></i>`;
    b._voice = v;
    b.addEventListener('click', e => {
      if (voices.get(v.tileId) !== v) return;
      const fade = e.target.closest('.pill-fade');
      stopVoice(v.tileId, fade ? fd : 0, true);   // ◢ : fondu · ailleurs : coupure nette
    });
    chain.appendChild(b);
    if (!isFading && !v.autoQ) {
      v.queue.forEach((qid, qi) => {
        const qt = tileById(qid);
        if (!qt) return;
        const c = document.createElement('button');
        c.type = 'button';
        c.className = 'qchip';
        c.style.setProperty('--c', qt.color);
        const xf = +state.xfade > 0;
        c.title = `En file d’attente${xf ? ` (fondu enchaîné de ${state.xfade} s)` : ' (enchaînement sec)'} : cliquer pour retirer`;
        c.innerHTML = `<span class="arrow">${xf ? '⤫' : '→'}</span>${esc(tileName(qt))}`;
        c.addEventListener('click', () => { v.queue.splice(qi, 1); renderPills(); });
        chain.appendChild(c);
      });
    }
    box.appendChild(chain);
    pillEls.set(v, { el: b, time: b.querySelector('.pill-time'), bar: b.querySelector('.pill-bar') });
  }
  standby = standby.filter(id => tileById(id));
  if (standby.length) {
    const chain = document.createElement('div');
    chain.className = 'chain';
    const t = tileById(standby[0]);
    const b = document.createElement('div');
    b.setAttribute('role', 'button');
    b.className = 'pill standby';
    b.style.setProperty('--c', t.color);
    b.title = `${tileName(t)}\nPrêt : cliquer pour lancer${standby.length > 1 ? ' (les suivants s’enchaîneront)' : ''}.\nGlissez une cartouche ici pour l’ajouter à la suite.`;
    b.innerHTML = `<span class="pill-text"><span class="pill-name">${esc(tileName(t))}</span><span class="pill-time">▶ ${fmt(tileLen(t))}</span><span class="pill-flags">${tileFlags(t).map(([f, l]) => `<i title="${esc(l)}">${f}</i>`).join('')}</span></span>` +
      `<button type="button" class="pill-x" title="Retirer" aria-label="Retirer">✕</button>`;
    b.addEventListener('click', e => {
      if (e.target.closest('.pill-x')) { standby.shift(); renderPills(); return; }
      launchStandby();
    });
    chain.appendChild(b);
    standby.slice(1).forEach((qid, qi) => {
      const qt = tileById(qid);
      const c = document.createElement('button');
      c.type = 'button';
      c.className = 'qchip';
      c.style.setProperty('--c', qt.color);
      c.title = 'Prêt à la suite : cliquer pour retirer';
      c.innerHTML = `<span class="arrow">${+state.xfade > 0 ? '⤫' : '→'}</span>${esc(tileName(qt))}`;
      c.addEventListener('click', () => { standby.splice(qi + 1, 1); renderPills(); });
      chain.appendChild(c);
    });
    box.appendChild(chain);
  }
}
// Durée du fondu de la pastille : celle du son, sinon le fondu général
const pillFade = t => (t && t.fadeOut > 0 && t.stopMode === 'fade' ? t.fadeOut : state.fadeAll || 1.5);
function updatePills() {
  for (const [v, p] of pillEls) {
    const pos = voicePos(v);
    const rem = v.end - pos;
    p.time.textContent = (v.loop ? '⟳ ' : '-') + fmt(rem, true);
    p.bar.style.transform = `scaleX(${v.end > v.start ? clamp((pos - v.start) / (v.end - v.start), 0, 1) : 0})`;
    p.el.classList.toggle('ending', !v.loop && rem < (state.endWarn != null ? state.endWarn : 10));
    if (p.el.classList.contains('cued') && v.ctx.currentTime >= v.startTime) p.el.classList.remove('cued');
  }
}
function updateStatus() {
  const el = $('#statusLeft');
  const parts = [];
  if (!persist) parts.push('stockage indisponible : les sons ne seront pas conservés');
  let txt = '';
  const blocked = [...sinkBlocked].map(f => outs[f] && outs[f].name).filter(Boolean);
  for (const f of sinkMissing) if (outs[f]) parts.push(`${outs[f].name} : « ${state[f + 'Label'] || 'carte son'} » débranchée, sortie par défaut en attendant`);
  if (blocked.length) parts.push(`sortie ${blocked.join(' et ')} à réautoriser (⚙ › ${CAN_PICK ? 'Choisir…' : 'Afficher les noms des cartes son'}) : le son part sur la sortie par défaut`);
  txt = parts.join(' · ');
  el.textContent = txt;
  el.classList.toggle('warn', parts.length > 0);
  // la barre du bas n'apparaît que s'il y a quelque chose à signaler
  const foot = document.querySelector('footer.status');
  const bkEl = $('#bkStat');
  if (foot) foot.hidden = !txt && (!bkEl || bkEl.hidden);
}
function frame() {
  tickQueues();
  const s = curSet();
  const n = cellCount(s);
  const ids = new Set(voices.keys());
  for (const v of fading) ids.add(v.tileId);
  for (const id of ids) {
    const i = slotOf(id);
    if (i >= 0 && i < n && tileAt(i)) updateProgress(i, tileAt(i));
  }
  updatePills();
  if (edId) editorFrame();
  requestAnimationFrame(frame);
}

// ---------- Panneaux ----------
function applyPanels() {
  document.body.classList.toggle('left-open', !!state.ui.left);
  document.body.classList.toggle('right-open', !!state.ui.right);
  $('#leftToggle').classList.toggle('on', !!state.ui.left);
  $('#rightToggle').classList.toggle('on', !!state.ui.right);
  redrawTileWaves();
}
const ONAIR_MIN = 52, ONAIR_MAX = 260;
function applyOnairH() {
  const h = clamp(state.ui.onairH || 76, ONAIR_MIN, ONAIR_MAX);
  document.documentElement.style.setProperty('--onair-h', h + 'px');
}
function bindGrip() {
  const grip = $('#topGrip');
  let drag = null;
  grip.addEventListener('pointerdown', e => {
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    drag = { y: e.clientY, h: state.ui.onairH || 76 };
    document.body.classList.add('resizing');
  });
  grip.addEventListener('pointermove', e => {
    if (!drag) return;
    state.ui.onairH = clamp(Math.round(drag.h + e.clientY - drag.y), ONAIR_MIN, ONAIR_MAX);
    applyOnairH();
  });
  const up = () => { if (!drag) return; drag = null; document.body.classList.remove('resizing'); save(); redrawTileWaves(); };
  grip.addEventListener('pointerup', up);
  grip.addEventListener('pointercancel', up);
  grip.addEventListener('dblclick', () => { state.ui.onairH = state.ui.onairH > 100 ? 76 : 150; applyOnairH(); save(); redrawTileWaves(); });
}
function togglePanel(side, open) {
  state.ui[side] = open === undefined ? !state.ui[side] : open;
  if (side === 'right' && !state.ui.right) stopPreview();
  applyPanels(); save();
}

// ---------- Ajout de fichiers ----------
const AUDIO_RE = /\.(mp3|wav|wave|aif|aiff|m4a|mp4|aac|ogg|oga|opus|flac|caf|webm)$/i;
let pickTarget = null; // { set, slot }
function nextEmpty(s, from, n) {
  for (let i = from; i < n; i++) if (!s.tiles[i]) return i;
  for (let i = 0; i < Math.min(from, n); i++) if (!s.tiles[i]) return i;
  return null;
}
// Première case libre ; agrandit la grille si besoin
function freeSlot(s, from) {
  let i = nextEmpty(s, from || 0, cellCount(s));
  if (i == null && growSet(s, cellCount(s) + 1)) i = nextEmpty(s, from || 0, cellCount(s));
  return i;
}
async function addFiles(fileList, start, set) {
  wake();
  const files = [...fileList].filter(f => (f.type && f.type.startsWith('audio/')) || AUDIO_RE.test(f.name));
  if (!files.length) { toast('Aucun fichier audio reconnu'); return; }
  const s = set || curSet();
  const dims = cellCount(s);
  const ids = [];
  // la case visée reçoit le premier son (et remplace celui qui y était),
  // les suivants remplissent les cases vides de gauche à droite, de haut en bas
  for (let k = 0; k < files.length; k++) {
    const target = (k === 0 && start != null) ? start : freeSlot(s, start == null ? 0 : start);
    if (target == null) { toast(`Grille au maximum : ${files.length - k} fichier(s) non ajouté(s)`); break; }
    try { const t = await assignFile(s, target, files[k]); ids.push(t.id); }
    catch (e) { console.warn(e); toast(`Impossible de lire « ${files[k].name} »`); }
  }
  if (cellCount(s) !== dims && s === curSet()) { renderGrid(); fillSetPanel(); }
  if (ids.length) {
    save(); gcFiles(); renderTabs(); renderSetList(); requestPersist();
    if (s === curSet()) {
      if (isList(s)) renderGrid();
      setPicked([ids[0]]);                              // la case visée est sélectionnée (halo)
      pickAnchor = slotOf(ids[0]);
      if (state.ui.right) openEditor(ids[0]);           // et la première s'affiche dans les réglages
    }
  }
  return ids;
}
async function assignFile(s, slot, file) {
  const data = await file.arrayBuffer();
  const buf = await decode(data);
  const fileId = await putFile({ name: file.name, type: file.type, data });
  buffers.set(fileId, buf);
  let t = s.tiles[slot];
  if (t) { stopVoice(t.id, 0); paused.delete(t.id); }
  else { t = newTile(slot, s.cols); s.tiles[slot] = t; }
  if (!t.name || t.name === stripExt(t.fileName)) t.name = stripExt(file.name);
  Object.assign(t, { fileId, fileName: file.name, duration: buf.duration, trimStart: 0, trimEnd: 0, history: [], normDb: 0 });
  if (s === curSet()) renderTile(slot);
  if (t.id === edId) fillEditor();
  return t;
}

// ---------- Sélection multiple ----------
// ⌘ / Ctrl + clic : ajouter / retirer · Maj + clic : plage · tracer un cadre depuis une case vide ·
// ⌘ + A : tout sélectionner · clic dans le vide : tout désélectionner
let picked = new Set();   // ids des cartouches sélectionnées (set affiché)
let pickAnchor = null;    // case de départ pour Maj + clic
let lasso = null;
function refreshPicked() {
  const s = curSet();
  tileEls.forEach((el, i) => { const t = s.tiles[i]; el.classList.toggle('picked', !!(t && picked.has(t.id))); });
  updateStatus();
}
function setPicked(ids) { picked = new Set(ids); refreshPicked(); }
function pickedSlots() {
  const s = curSet(), n = cellCount(s), out = [];
  for (let i = 0; i < n; i++) if (s.tiles[i] && picked.has(s.tiles[i].id)) out.push(i);
  return out;
}
function updateLasso(e) {
  const x1 = Math.min(lasso.x, e.clientX), y1 = Math.min(lasso.y, e.clientY);
  const x2 = Math.max(lasso.x, e.clientX), y2 = Math.max(lasso.y, e.clientY);
  Object.assign(lasso.el.style, { left: x1 + 'px', top: y1 + 'px', width: (x2 - x1) + 'px', height: (y2 - y1) + 'px' });
  const s = curSet();
  const ids = new Set(lasso.add ? lasso.base : []);
  tileEls.forEach((el, i) => {
    const t = s.tiles[i];
    if (!t) return;
    const r = el.getBoundingClientRect();
    if (r.right > x1 && r.left < x2 && r.bottom > y1 && r.top < y2) ids.add(t.id);
  });
  picked = ids;
  refreshPicked();
}
// Calcule le résultat d'un déplacement sans rien modifier (pour l'aperçu)
function planMove(s, slots, anchor, to) {
  const cols = s.cols;
  const dr = Math.floor(to / cols) - Math.floor(anchor / cols), dc = (to % cols) - (anchor % cols);
  const plan = [];
  for (const i of slots) {
    const r = Math.floor(i / cols) + dr, c = (i % cols) + dc;
    if (r < 0 || c < 0 || c >= cols || r >= MAX_ROWS) return null;
    plan.push([i, r * cols + c]);
  }
  return plan;
}
function origKeys(s) {
  const n = cellCount(s), k = [];
  for (let i = 0; i < n; i++) k[i] = s.tiles[i] ? s.tiles[i].key : defaultKey(i, s.cols);
  return k;
}
function previewOf(s, plan) {
  const arr = s.tiles.slice(0, cellCount(s));
  while (arr.length < cellCount(s)) arr.push(null);
  const src = new Set(plan.map(x => x[0])), dst = new Set(plan.map(x => x[1]));
  const moving = plan.map(([i]) => arr[i]);
  for (const [i] of plan) arr[i] = null;
  const displaced = [];
  for (const [, j] of plan) if (arr[j]) { displaced.push(arr[j]); arr[j] = null; }
  plan.forEach(([, j], k) => { arr[j] = moving[k]; });
  const freed = [...src].filter(i => !dst.has(i)).sort((a, b) => a - b);
  for (const t of displaced) { const i = freed.shift(); if (i != null) arr[i] = t; }
  return { arr, keys: origKeys(s), dest: dst };
}
function setPreview(pv) {
  const key = pv ? [...pv.dest].join(',') + '|' + pv.arr.map(t => (t ? t.id : '')).join(',') : '';
  if (key === (dragView ? dragView._key : '')) return;
  if (pv) pv._key = key;
  dragView = pv;
  layoutBusy = true;
  for (let i = 0; i < tileEls.length; i++) renderTile(i);
  layoutBusy = false;
  layoutRows();
}
// Déplace (ou copie) un groupe de cartouches en gardant leur disposition
function moveGroup(slots, anchor, to, copy) {
  const s = curSet(), cols = s.cols;
  const dr = Math.floor(to / cols) - Math.floor(anchor / cols), dc = (to % cols) - (anchor % cols);
  const plan = [];
  for (const i of slots) {
    const r = Math.floor(i / cols) + dr, c = (i % cols) + dc;
    if (r < 0 || c < 0 || c >= cols) { toast('Pas assez de place pour poser la sélection ici'); return; }
    plan.push([i, r * cols + c]);
  }
  const maxJ = Math.max(...plan.map(x => x[1]));
  while (cellCount(s) <= maxJ && s.rows < MAX_ROWS) s.rows++;
  if (maxJ >= cellCount(s)) { toast('Pas assez de place pour poser la sélection ici'); return; }
  const keyAt = i => (s.tiles[i] ? s.tiles[i].key : defaultKey(i, s.cols));
  if (copy) {
    let done = 0, skipped = 0;
    const ids = [];
    for (const [i, j] of plan) {
      if (s.tiles[j]) { skipped++; continue; }
      const nt = JSON.parse(JSON.stringify(s.tiles[i]));
      nt.id = uid(); nt.name = tileName(s.tiles[i]) + ' (copie)'; nt.key = defaultKey(j, s.cols);
      s.tiles[j] = nt; ids.push(nt.id); done++;
    }
    toast(`${done} cartouche(s) copiée(s)` + (skipped ? ` · ${skipped} ignorée(s) : case occupée` : ''));
    picked = new Set(ids);
  } else {
    const src = new Set(plan.map(x => x[0])), dst = new Set(plan.map(x => x[1]));
    const k0 = {};
    for (const i of new Set([...src, ...dst])) k0[i] = keyAt(i);
    const moving = plan.map(([i]) => s.tiles[i]);
    for (const [i] of plan) s.tiles[i] = null;
    const displaced = [];
    for (const [, j] of plan) if (s.tiles[j]) { displaced.push(s.tiles[j]); s.tiles[j] = null; }
    plan.forEach(([, j], k) => { s.tiles[j] = moving[k]; moving[k].key = k0[j]; });
    // les cartouches délogées prennent les cases libérées (les raccourcis restent attachés aux cases)
    const freed = [...src].filter(i => !dst.has(i)).sort((a, b) => a - b);
    for (const t of displaced) {
      const i = freed.shift();
      const slot = i != null ? i : freeSlot(s, 0);
      t.key = i != null ? k0[i] : defaultKey(slot, s.cols);
      s.tiles[slot] = t;
    }
  }
  save(); renderGrid(); fillSetPanel(); renderSetList(); updateStatus();
}

// Fichiers et dossiers déposés (les dossiers sont parcourus, fichiers triés par nom)
const byName = (a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true });
function collectDropped(dt) {
  const items = dt.items ? [...dt.items].filter(i => i.kind === 'file') : [];
  const entries = items.map(i => (i.webkitGetAsEntry ? i.webkitGetAsEntry() : null)).filter(Boolean);
  const plain = [...(dt.files || [])];
  if (!entries.length || !entries.some(en => en.isDirectory)) return Promise.resolve(plain);
  const out = [];
  const walk = en => new Promise(res => {
    if (en.isFile) en.file(f => { out.push(f); res(); }, () => res());
    else if (en.isDirectory) {
      const r = en.createReader(), all = [];
      const read = () => r.readEntries(async list => {
        if (!list.length) { for (const x of all.sort(byName)) await walk(x); res(); }
        else { all.push(...list); read(); }
      }, () => res());
      read();
    } else res();
  });
  return (async () => { for (const en of entries) await walk(en); return out; })();
}

// ---------- Déplacement des cartouches (clic-glisser) ----------
let press = null;   // appui en cours sur une cartouche
let ghost = null;
let dropEl = null;
let suppressClickUntil = 0;
function startDrag() {
  press.drag = true;
  if (press.holdStarted) releaseHold(press.tile);
  const r = press.el.getBoundingClientRect();
  press.dx = press.x - r.left; press.dy = press.y - r.top;
  // glisser une cartouche sélectionnée emporte toute la sélection
  press.group = picked.has(press.tile.id) && picked.size > 1 ? pickedSlots() : null;
  const slots = press.group || [press.slot];
  // fantôme : les tuiles déplacées, translucides, qui suivent le curseur en gardant leur disposition
  ghost = document.createElement('div');
  ghost.className = 'drag-ghost';
  for (const i of slots) {
    const el = tileEls[i];
    if (!el) continue;
    const rr = el.getBoundingClientRect();
    const c = el.cloneNode(true);
    c.classList.remove('selected', 'over', 'playing', 'fading', 'paused', 'picked');
    Object.assign(c.style, { position: 'absolute', left: (rr.left - r.left) + 'px', top: (rr.top - r.top) + 'px', width: rr.width + 'px', height: rr.height + 'px', margin: 0 });
    const cv = el.querySelector('canvas.wf'), cv2 = c.querySelector('canvas.wf');
    if (cv && cv2) { cv2.width = cv.width; cv2.height = cv.height; try { cv2.getContext('2d').drawImage(cv, 0, 0); } catch (e) { /* rien */ } }
    ghost.appendChild(c);
  }
  if (slots.length > 1) ghost.dataset.count = slots.length;
  document.body.appendChild(ghost);
  press.slots = slots;
  document.body.classList.add('dragging');
  // les cases d'origine redeviennent des cases vides avec leur touche
  if (isList()) slots.forEach(i => tileEls[i] && tileEls[i].classList.add('drag-src'));
  else setPreview(previewOf(curSet(), []) && sourcesEmptied(slots));
}
function sourcesEmptied(slots) {
  const s = curSet();
  const pv = previewOf(s, []);
  for (const i of slots) pv.arr[i] = null;
  return pv;
}
function dropTargetAt(x, y) {
  const el = document.elementFromPoint(x, y);
  if (!el) return null;
  return el.closest('.tile, .set-item, .tab, .pill, #onair');
}
const isSetTarget = tg => !!tg && (tg.classList.contains('set-item') || tg.classList.contains('tab'));
// Vers un set : copie par défaut, ⌘ pour déplacer. Dans la grille : déplacement, ⌥ pour copier.
const dragCopies = (tg, e) => (isSetTarget(tg) ? !e.metaKey : e.altKey);
const OVER_CLS = ['over', 'over-swap', 'over-copy'];
// Liste : trait d'insertion avant / après la ligne survolée
const insAfter = (el, e) => !el.classList.contains('add') && e.clientY > el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2;
function clearIns() { grid.querySelectorAll('.ins-before, .ins-after').forEach(x => x.classList.remove('ins-before', 'ins-after')); }
function moveDrag(e) {
  if (!ghost) return;
  ghost.style.transform = `translate(${e.clientX - press.dx}px, ${e.clientY - press.dy}px)`;
  const tg = dropTargetAt(e.clientX, e.clientY);
  const copy = dragCopies(tg, e);
  ghost.classList.toggle('copy', copy);
  // aperçu en direct : les tuiles visées prennent provisoirement la place de celles qu'on déplace
  if (isList()) {
    clearIns();
    if (tg && tg.classList.contains('tile')) tg.classList.add(insAfter(tg, e) ? 'ins-after' : 'ins-before');
  } else if (tg && tg.classList.contains('tile')) {
    const s = curSet();
    if (copy) setPreview(previewOf(s, []));
    else {
      const plan = planMove(s, press.slots, press.slot, +tg.dataset.i);
      setPreview(plan ? previewOf(s, plan) : sourcesEmptied(press.slots));
      ghost.classList.toggle('blocked', !plan);
    }
  } else {
    setPreview(copy && isSetTarget(tg) ? previewOf(curSet(), []) : sourcesEmptied(press.slots));
    ghost.classList.remove('blocked');
  }
  const t2 = tg && tg.classList.contains('tile') ? null : tg;   // cases : l'aperçu suffit
  if (t2 !== dropEl) {
    if (dropEl) dropEl.classList.remove(...OVER_CLS);
    dropEl = t2;
  }
  if (dropEl) {
    dropEl.classList.add('over');
    dropEl.classList.toggle('over-copy', copy);
  }
}
function endDrag() {
  clearIns();
  grid.querySelectorAll('.drag-src').forEach(x => x.classList.remove('drag-src'));
  if (ghost) ghost.remove();
  ghost = null;
  if (dropEl) dropEl.classList.remove(...OVER_CLS);
  dropEl = null;
  document.body.classList.remove('dragging');
  if (dragView) setPreview(null);
  else layoutRows();
  press = null;
  suppressClickUntil = performance.now() + 400;  // évite le clic fantôme (sélecteur de fichiers)
}
function dropDrag(e) {
  const p = press;
  const tg = dropTargetAt(e.clientX, e.clientY);
  const copy = dragCopies(tg, e);
  const after = tg && tg.classList.contains('tile') && insAfter(tg, e);
  endDrag();
  if (!tg) return;
  const from = curSet();
  if (isList() && tg.classList.contains('tile')) {
    listInsert(p.group || [p.slot], tg.classList.contains('add') ? null : +tg.dataset.i, after, copy);
    return;
  }
  if (p.group) { dropGroup(p, tg, copy); return; }
  // Vers la zone « En cours » : mise en file d'attente
  if (tg.classList.contains('pill')) { enqueue(p.tile, tg.classList.contains('standby') ? 'standby' : tg._voice); return; }
  if (tg.id === 'onair') { enqueue(p.tile, !voices.size || standby.length && !voices.size ? 'standby' : null); return; }
  if (tg.classList.contains('tile')) {
    const to = +tg.dataset.i;
    if (to === p.slot) return;
    if (copy) copyTile(from, p.slot, from, to);
    else moveGroup([p.slot], p.slot, to, false);
    return;
  }
  // Vers un set (liste de gauche ou onglet)
  const dest = state.sets[+tg.dataset.i];
  if (!dest || (dest === from && !copy)) return;
  const slot = isList(dest) ? appendSlot(dest) : freeSlot(dest, 0);
  if (slot == null) { toast(`Le set « ${dest.name} » est au maximum`); return; }
  copyTile(from, p.slot, dest, slot, !copy);
}
function dropGroup(p, tg, copy) {
  const from = curSet();
  const tiles = p.group.map(i => from.tiles[i]).filter(Boolean);
  if (tg.classList.contains('pill') || tg.id === 'onair') {
    let target = tg.classList.contains('standby') || (tg.id === 'onair' && !voices.size) ? 'standby' : tg.id === 'onair' ? null : tg._voice;
    for (const t of tiles) enqueue(t, target, true);
    toast(`${tiles.length} sons mis en file`);
    return;
  }
  if (tg.classList.contains('tile')) {
    const to = +tg.dataset.i;
    if (to === p.slot && !copy) return;
    moveGroup(p.group, p.slot, to, copy);
    return;
  }
  const dest = state.sets[+tg.dataset.i];
  if (!dest || (dest === from && !copy)) return;
  let n = 0;
  for (const i of p.group) {
    const slot = freeSlot(dest, 0);
    if (slot == null) { toast(`Le set « ${dest.name} » est au maximum`); break; }
    copyTile(from, i, dest, slot, !copy, true);
    n++;
  }
  if (!copy) picked.clear();
  save(); renderSetList(); renderGrid(); fillSetPanel(); updateStatus();
  toast(`${n} cartouche(s) ${copy ? 'copiée(s)' : 'déplacée(s)'} vers « ${dest.name} »`);
}
// Copie (ou déplace si move=true) une cartouche vers une case
function copyTile(fromSet, fromSlot, toSet, toSlot, move, quiet) {
  const t = fromSet.tiles[fromSlot];
  if (!t) return;
  if (!move && toSet.tiles[toSlot]) { toast('Case occupée : déposez la copie sur une case vide'); return; }
  let nt;
  if (move) { nt = t; fromSet.tiles[fromSlot] = null; }
  else {
    nt = JSON.parse(JSON.stringify(t));
    nt.id = uid();
    nt.name = tileName(t) + ' (copie)';
  }
  nt.key = defaultKey(toSlot, toSet.cols);
  toSet.tiles[toSlot] = nt;
  if (quiet) return;
  save();
  renderSetList();
  if (fromSet === curSet() || toSet === curSet()) { renderGrid(); fillSetPanel(); }
  toast(move ? `Déplacé vers « ${toSet.name} »` : 'Cartouche copiée');
}
function swapSlots(a, b) {
  if (a === b) return;
  const s = curSet();
  const ta = s.tiles[a] || null, tb = s.tiles[b] || null;
  const ka = ta ? ta.key : defaultKey(a, s.cols), kb = tb ? tb.key : defaultKey(b, s.cols);
  s.tiles[a] = tb; s.tiles[b] = ta;
  if (tb) tb.key = ka;   // les raccourcis restent attachés à la position
  if (ta) ta.key = kb;
  save(); renderTile(a); renderTile(b);
}

// ---------- Édition audio (destructive, avec historique) ----------
function encodeWav(buf) {
  const nc = buf.numberOfChannels, sr = buf.sampleRate, len = buf.length;
  const size = len * nc * 2;
  const ab = new ArrayBuffer(44 + size);
  const dv = new DataView(ab);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); dv.setUint32(4, 36 + size, true); w(8, 'WAVE'); w(12, 'fmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, nc, true);
  dv.setUint32(24, sr, true); dv.setUint32(28, sr * nc * 2, true); dv.setUint16(32, nc * 2, true);
  dv.setUint16(34, 16, true); w(36, 'data'); dv.setUint32(40, size, true);
  const chs = [];
  for (let k = 0; k < nc; k++) chs.push(buf.getChannelData(k));
  let o = 44;
  for (let i = 0; i < len; i++) for (let k = 0; k < nc; k++) {
    const s = clamp(chs[k][i], -1, 1);
    dv.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    o += 2;
  }
  return ab;
}
function withEnvelope(buf, env) {
  const out = ctx.createBuffer(buf.numberOfChannels, buf.length, buf.sampleRate);
  for (let k = 0; k < buf.numberOfChannels; k++) {
    const s = buf.getChannelData(k), d = out.getChannelData(k);
    for (let i = 0; i < s.length; i++) d[i] = s[i] * env(i);
  }
  return out;
}
function editBuffer(buf, op, a, b) {
  const sr = buf.sampleRate, nc = buf.numberOfChannels, L = buf.length;
  const ia = clamp(Math.round(a * sr), 0, L), ib = clamp(Math.round(b * sr), ia, L);
  const F = Math.round(0.006 * sr); // 6 ms pour éviter les clics
  if (op === 'cut') {
    const nl = L - (ib - ia);
    if (nl < 2) throw new Error('vide');
    const out = ctx.createBuffer(nc, nl, sr);
    const Fe = Math.min(F, ia, L - ib);
    for (let k = 0; k < nc; k++) {
      const s = buf.getChannelData(k), d = out.getChannelData(k);
      d.set(s.subarray(0, ia), 0);
      d.set(s.subarray(ib), ia);
      for (let j = 0; j < Fe; j++) {
        const g = (j + 1) / (Fe + 1);
        d[ia - Fe + j] = s[ia - Fe + j] * (1 - g) + s[ib - Fe + j] * g;
      }
    }
    return out;
  }
  if (op === 'keep') {
    const nl = ib - ia;
    if (nl < 2) throw new Error('vide');
    const out = ctx.createBuffer(nc, nl, sr);
    const Fe = Math.min(F, Math.floor(nl / 2));
    for (let k = 0; k < nc; k++) {
      const d = out.getChannelData(k);
      d.set(buf.getChannelData(k).subarray(ia, ib));
      if (ia > 0) for (let j = 0; j < Fe; j++) d[j] *= j / Fe;
      if (ib < L) for (let j = 0; j < Fe; j++) d[nl - 1 - j] *= j / Fe;
    }
    return out;
  }
  const edge = (i, target) => {
    if (i < ia || i >= ib) return 1;
    const r = Math.min(1, (i - ia) / F, (ib - 1 - i) / F);
    return 1 + (target - 1) * r;
  };
  if (op === 'silence') return withEnvelope(buf, i => edge(i, 0));
  if (op === 'up') return withEnvelope(buf, i => edge(i, dbToGain(3)));
  if (op === 'down') return withEnvelope(buf, i => edge(i, dbToGain(-3)));
  const len = Math.max(1, ib - ia);
  if (op === 'fadein') return withEnvelope(buf, i => (i < ia || i >= ib ? 1 : (i - ia) / len));
  if (op === 'fadeout') return withEnvelope(buf, i => (i < ia || i >= ib ? 1 : 1 - (i - ia) / len));
  throw new Error('op');
}
async function applyEdit(op) {
  const t = edTile();
  if (!t || !sel) return;
  const buf = buffers.get(t.fileId);
  if (!buf) return;
  let nb;
  try { nb = editBuffer(buf, op, sel.a, sel.b); }
  catch (e) { toast('Sélection trop longue ou trop courte pour cette opération'); return; }
  stopPreview();
  const a = sel.a, b = sel.b;
  const map = op === 'cut' ? (x => (x <= a ? x : x >= b ? x - (b - a) : a))
    : op === 'keep' ? (x => x - a) : null;
  const fileId = await putFile({ name: stripExt(t.fileName) + ' (édité).wav', type: 'audio/wav', data: encodeWav(nb) });
  buffers.set(fileId, nb);
  t.history = [...(t.history || []), t.fileId].slice(-20);
  if (op === 'cut') {
    const d = sel.b - sel.a;
    const sh = x => (x <= sel.a ? x : x >= sel.b ? x - d : sel.a);
    t.trimStart = sh(t.trimStart || 0);
    t.trimEnd = t.trimEnd > 0 ? sh(t.trimEnd) : 0;
    sel = null;
  } else if (op === 'keep') {
    t.trimStart = 0; t.trimEnd = 0; sel = null;
  }
  t.fileId = fileId;
  t.duration = nb.duration;
  if (t.trimEnd >= t.duration - 0.005) t.trimEnd = 0;
  if (t.trimStart >= tileEnd(t) - 0.05) t.trimStart = 0;
  view = null;
  liveSync(t, map || (x => x));
  save(); gcFiles();
  refreshTile(t.id); fillEditor();
}
async function undoEdit(toOriginal) {
  const t = edTile();
  if (!t || !t.history || !t.history.length) return;
  const target = toOriginal ? t.history[0] : t.history[t.history.length - 1];
  try {
    const buf = await loadBuffer(target);
    stopPreview();
    t.history = toOriginal ? [] : t.history.slice(0, -1);
    t.fileId = target;
    t.duration = buf.duration;
    t.trimStart = 0; t.trimEnd = 0;
    sel = null; view = null;
    liveSync(t);
    save(); gcFiles(); refreshTile(t.id); fillEditor();
  } catch (e) { toast('Version précédente introuvable'); }
}

// ---------- Panneau de réglages du son ----------
let edId = null;
let tool = 'trim';
let sel = null;      // { a, b } en secondes
let view = null;     // { from, to } affichage zoomé
const edTile = () => (edId ? tileById(edId) : null);
function openEditor(id) {
  const prev = edId;
  if (prev !== id) { sel = null; view = null; stopPreview(); lsCursor = null; }
  edId = id;
  if (prev) refreshTile(prev);
  refreshTile(id);
  togglePanel('right', true);
  fillEditor();
}
function closeEditorFor(id) {
  if (edId !== id) return;
  edId = null; sel = null; view = null; stopPreview();
  fillEditor();
}
function setEdTab(tab) {
  state.ui.edTab = tab;
  document.querySelectorAll('.ed-tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  document.querySelectorAll('[data-pane]').forEach(p => { p.hidden = p.dataset.pane !== tab; });
  if (tab === 'edit') requestAnimationFrame(drawWave);
  if (tab === 'play') requestAnimationFrame(drawLsWave);
  save();
}
function fillEdSub() {
  const t = edTile();
  const el = $('#edSub');
  if (!t) { el.hidden = true; el.textContent = ''; return; }
  el.hidden = false;
  el.innerHTML = `<i style="background:${esc(t.color)}"></i><b>${esc(tileName(t))}</b>` + (t.fileName ? `<span>${esc(t.fileName)}</span>` : '');
  el.title = t.fileName || '';
  const head = $('#right .side-head');
  const tabs = $('#right .ed-tabs');
  if (head && tabs) tabs.style.top = head.offsetHeight + 'px';
}
function fillEditor() {
  const t = edTile();
  $('#edEmpty').hidden = !!t;
  $('#edBody').hidden = !t;
  fillEdSub();
  if (!t) return;
  const ae = document.activeElement;
  const keep = id => ae && ae.id === id;
  if (!keep('edName')) $('#edName').value = t.name;
  $('#edFile').textContent = t.fileName ? `${t.fileName} · ${fmtPrecise(t.duration)}` : 'Aucun fichier';
  $('#edFile').title = t.fileName;
  $('#edVol').value = t.volDb;
  $('#edVolOut').textContent = fmtDb(t.volDb);
  segSet('#edStop', t.stopMode);
  fillToggles();
  segSet('#lsTarget', state.ui.lsTarget || 'cue');
  if (!keep('edFadeIn')) $('#edFadeIn').value = t.fadeIn;
  if (!keep('edFadeOut')) $('#edFadeOut').value = t.fadeOut;
  $('#fadeOpts').hidden = t.stopMode !== 'fade';
  $('#edFadeAtEnd').checked = t.fadeAtEnd;
  $('#edKey').value = keyLabel(t.key);
  if (!keep('edNotes')) $('#edNotes').value = t.notes || '';
  $('#notesTab').classList.toggle('has', !!(t.notes && t.notes.trim()));
  keyMsg();
  renderSwatches();
  fillComp();
  fillNorm();
  setTool(tool);
  setEdTab(state.ui.edTab || 'play');
  updateEditInfo();
  requestAnimationFrame(() => { drawWave(); drawLsWave(); });
}
function segSet(id, val) {
  document.querySelectorAll(id + ' button').forEach(b => b.classList.toggle('on', b.dataset.v === val));
}
function edChanged() { save(); if (edId) refreshTile(edId); }
function liveChanged() { edChanged(); liveSync(edTile()); }
function renderSwatches() {
  const t = edTile();
  const cur = t ? t.color.toLowerCase() : '';
  const custom = (state.customColors || []).filter(c => !COLORS.includes(c));
  const sw = c => `<button type="button" class="swatch${cur === c.toLowerCase() ? ' sel' : ''}" data-c="${esc(c)}" style="background:${esc(c)}" title="${esc(c)}"></button>`;
  const isCustom = cur && !COLORS.includes(cur) && !custom.includes(cur);
  $('#edColors').innerHTML = COLORS.map(sw).join('') +
    (custom.length ? '<span class="sw-sep"></span>' + custom.map(sw).join('') : '') +
    (isCustom ? sw(cur) : '') +
    `<button type="button" class="swatch sw-more" id="swMore" title="Couleur personnalisée…" aria-label="Couleur personnalisée">＋</button>`;
}
// Couleur des cartouches : s'applique à toute la sélection si la cartouche réglée en fait partie
function tileTargets() {
  const t = edTile();
  if (!t) return [];
  if (picked.has(t.id) && picked.size > 1) return [...picked].map(tileById).filter(Boolean);
  return [t];
}
function applyTileColor(c, commit) {
  for (const t of tileTargets()) { t.color = c; refreshTile(t.id); }
  renderPills(); drawWave(); drawLsWave(); fillEdSub();
  if (commit) { renderSwatches(); save(); }
}
function keyMsg() {
  const t = edTile();
  const msg = $('#edKeyMsg');
  if (!t) return;
  const f = findTile(t.id);
  const other = t.key && f && f.set.tiles.find((o, i) => o && o !== t && o.key === t.key && i < cellCount(f.set));
  if (other) { msg.textContent = `Touche déjà utilisée par « ${tileName(other)} » : seule la première cartouche réagira.`; msg.className = 'hint bad'; }
  else { msg.textContent = 'Retour arrière : aucun raccourci.'; msg.className = 'hint'; }
}
function fillNorm() {
  const t = edTile();
  $('#normInfo').textContent = t.normDb ? `${fmtDb(t.normDb)} appliqués` : '';
  $('#edNorm').classList.toggle('active', !!t.normDb);
  $('#edNorm').setAttribute('aria-pressed', t.normDb ? 'true' : 'false');
  drawLsWave(); drawWave();
}
function fillToggles() {
  const t = edTile();
  const set = (id, on, dis) => {
    const b = $(id);
    b.classList.toggle('on', !!on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.disabled = !!dis;
  };
  set('#tgHold', t.hold);
  set('#tgSolo', t.solo);
  set('#tgLoop', t.loop);
  set('#tgPause', t.mode === 'pause', t.hold);
}
// ---------- Écoute (onglet Écoute) : forme d'onde avec curseur ----------
let lsCursor = null;   // position du curseur (s), propre à la cartouche réglée
const lsTarget = () => state.ui.lsTarget || 'cue';
function lsListening(t) {
  if (!t) return false;
  return lsTarget() === 'air' ? voices.has(t.id) : !!(preview && preview.tileId === t.id && !preview.sel);
}
function lsVoice(t) {
  if (!t) return null;
  if (lsTarget() === 'air') return activeVoice(t.id);
  return preview && preview.tileId === t.id && !preview.sel ? preview : null;
}
function lsPlay(from) {
  const t = edTile();
  if (!t || !buffers.has(t.fileId)) return;
  wake();
  const start = t.trimStart || 0, end = tileEnd(t);
  let pos = from != null ? from : (lsCursor != null ? lsCursor : start);
  if (pos < start || pos >= end - 0.02) pos = start;
  if (lsTarget() === 'air') {
    const v = voices.get(t.id);
    const q = v ? v.queue : undefined;
    if (v) { v.queue = []; stopVoice(t.id, 0.01); }
    startTile(t, { offset: pos, queue: q });
  } else {
    playPreview(t, pos, end);
  }
}
function lsStop() {
  const t = edTile();
  if (!t) return;
  if (lsTarget() === 'air') stopVoice(t.id, stopFade(t), true);
  else stopPreview();
}
function lsToggle() { if (lsListening(edTile())) lsStop(); else lsPlay(); }
function drawLsWave() {
  const cv = $('#lsWave');
  const t = edTile();
  if (!t || !cv || !cv.clientWidth) return;
  const dpr = window.devicePixelRatio || 1;
  const W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr);
  if (cv.width !== W) cv.width = W;
  if (cv.height !== H) cv.height = H;
  const g = cv.getContext('2d');
  g.clearRect(0, 0, W, H);
  const buf = buffers.get(t.fileId);
  if (!buf) return;
  const dur = buf.duration;
  const X = s => s / dur * W;
  const bars = Math.max(20, Math.floor(W / (2 * dpr)));
  const key = [t.fileId, bars].join('|');
  if (!drawLsWave.cache || drawLsWave.cache.key !== key) drawLsWave.cache = { key, p: peaksRange(buf, 0, dur, bars) };
  const p = drawLsWave.cache.p, bw = W / bars;
  const gain = dbToGain((t.volDb || 0) + (t.normDb || 0));
  const v = lsVoice(t);
  const pos = v ? voicePos(v) : null;
  const xPos = pos != null ? X(pos) : -1;
  for (let i = 0; i < bars; i++) {
    const a = p[i] * gain;
    const h = Math.max(dpr, Math.min(1, a) * (H - 6 * dpr));
    const x = i * bw;
    g.fillStyle = a > 1 ? '#e5484d' : x < xPos ? '#fff' : t.color;
    g.fillRect(x, (H - h) / 2, Math.max(dpr, bw - dpr * 0.5), h);
  }
  const xs = X(t.trimStart || 0), xe = X(tileEnd(t));
  g.fillStyle = 'rgba(0,0,0,.6)';
  if (xs > 0) g.fillRect(0, 0, xs, H);
  if (xe < W) g.fillRect(xe, 0, W - xe, H);
  // curseur (blanc, pointillé) et tête de lecture (vert antenne, jaune pré-écoute)
  const cur = lsCursor != null ? lsCursor : (t.trimStart || 0);
  g.fillStyle = '#fff';
  for (let y = 0; y < H; y += 6 * dpr) g.fillRect(X(cur) - dpr / 2, y, dpr, 3 * dpr);
  g.beginPath(); g.moveTo(X(cur) - 5 * dpr, 0); g.lineTo(X(cur) + 5 * dpr, 0); g.lineTo(X(cur), 6 * dpr); g.fill();
  if (pos != null) {
    g.fillStyle = lsTarget() === 'air' ? '#46d17a' : '#f5b400';
    g.fillRect(xPos - dpr, 0, 2 * dpr, H);
  }
  $('#lsCur').textContent = 'Curseur ' + fmtPrecise(cur);
  $('#lsRem').textContent = pos != null ? 'Reste ' + fmtPrecise(Math.max(0, (v.end || tileEnd(t)) - pos)) : 'Durée ' + fmtPrecise(tileLen(t));
}
function fillComp() {
  const c = edTile().comp;
  $('#cOn').checked = c.on;
  $('#compBody').classList.toggle('off', !c.on);
  $('#cPreset').value = c.preset || '';
  $('#cThr').value = c.threshold; $('#cThrOut').textContent = c.threshold + ' dB';
  $('#cRatio').value = c.ratio; $('#cRatioOut').textContent = c.ratio + ':1';
  $('#cAtt').value = c.attack; $('#cAttOut').textContent = c.attack + ' ms';
  $('#cRel').value = c.release; $('#cRelOut').textContent = c.release + ' ms';
  $('#cMake').value = c.makeup; $('#cMakeOut').textContent = fmtDb(c.makeup);
}
function compChanged(rewire) {
  const t = edTile();
  for (const n of chainsOf(t.id)) { if (rewire) wireChain(n, t); else setCompParams(n, t); }
  fillComp(); edChanged();
}
function volChanged() {
  const t = edTile();
  for (const n of chainsOf(t.id)) n.vol.gain.setTargetAtTime(dbToGain((t.volDb || 0) + (t.normDb || 0)), n.ctx.currentTime, 0.02);
}
function setTool(x) {
  tool = x;
  document.querySelectorAll('.seg.tools button').forEach(b => b.classList.toggle('on', b.dataset.tool === x));
  $('.wave').classList.toggle('trim', x === 'trim');
  $('#selTools').hidden = x !== 'select';
  $('#toolHint').textContent = x === 'trim'
    ? 'Glissez sur la forme d’onde pour régler le début et la fin de lecture (sans modifier le fichier).'
    : 'Glissez pour sélectionner une zone, puis choisissez une opération. Molette : déplacer la vue.';
  drawWave();
}
function updateEditInfo() {
  const t = edTile();
  if (!t) return;
  $('#edStart').textContent = fmtPrecise(t.trimStart || 0);
  $('#edEnd').textContent = fmtPrecise(tileEnd(t));
  $('#edLen').textContent = fmtPrecise(tileLen(t));
  $('#selInfo').textContent = sel
    ? `Sélection : ${fmtPrecise(sel.a)} → ${fmtPrecise(sel.b)} (${fmtPrecise(sel.b - sel.a)})`
    : 'Aucune sélection : glissez sur la forme d’onde.';
  document.querySelectorAll('#selTools [data-op]').forEach(b => { b.disabled = !sel; });
  const h = (t.history || []).length;
  $('#edUndo').disabled = !h;
  $('#edOrig').disabled = !h;
  $('#histInfo').textContent = h ? `${h} modification${h > 1 ? 's' : ''}` : 'Fichier d’origine';
}
function getView(t) {
  const dur = t.duration || 1;
  if (!view) return { from: 0, to: dur };
  return { from: clamp(view.from, 0, dur), to: clamp(view.to, 0, dur) };
}
let edPeaks = { key: '', p: null };
function drawWave() {
  const cv = $('#edWave');
  const t = edTile();
  if (!t || !cv.clientWidth) return;
  const dpr = window.devicePixelRatio || 1;
  const W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr);
  if (cv.width !== W) cv.width = W;
  if (cv.height !== H) cv.height = H;
  const g = cv.getContext('2d');
  g.clearRect(0, 0, W, H);
  const buf = buffers.get(t.fileId);
  if (!buf) {
    g.fillStyle = '#9aa0ab'; g.font = `${13 * dpr}px sans-serif`; g.textAlign = 'center';
    g.fillText(t.fileId ? 'Chargement…' : 'Aucun son', W / 2, H / 2);
    return;
  }
  const { from, to } = getView(t);
  $('#edViewFrom').textContent = fmtPrecise(from);
  $('#edViewTo').textContent = fmtPrecise(to);
  const span = Math.max(0.001, to - from);
  const X = s => (s - from) / span * W;
  const bars = Math.max(20, Math.floor(W / (2 * dpr)));
  const key = [t.fileId, from, to, bars].join('|');
  if (edPeaks.key !== key) edPeaks = { key, p: peaksRange(buf, from, to, bars) };
  const p = edPeaks.p, bw = W / bars;
  const gain = dbToGain((t.volDb || 0) + (t.normDb || 0));
  for (let i = 0; i < bars; i++) {
    const a = p[i] * gain;
    const h = Math.max(dpr, Math.min(1, a) * (H - 10 * dpr));
    g.fillStyle = a > 1 ? '#e5484d' : t.color;
    g.fillRect(i * bw, (H - h) / 2, Math.max(dpr, bw - dpr * 0.5), h);
  }
  g.fillStyle = 'rgba(255,255,255,.08)';
  g.fillRect(0, H / 2, W, dpr);
  const xs = X(t.trimStart || 0), xe = X(tileEnd(t));
  g.fillStyle = 'rgba(0,0,0,.6)';
  if (xs > 0) g.fillRect(0, 0, xs, H);
  if (xe < W) g.fillRect(xe, 0, W - xe, H);
  g.fillStyle = tool === 'trim' ? '#fff' : 'rgba(255,255,255,.5)';
  g.fillRect(xs - dpr, 0, 2 * dpr, H);
  g.fillRect(xe - dpr, 0, 2 * dpr, H);
  if (tool === 'trim') {
    g.fillRect(xs - dpr, 0, 9 * dpr, 4 * dpr);
    g.fillRect(xe - 8 * dpr, H - 4 * dpr, 9 * dpr, 4 * dpr);
  }
  if (sel) {
    const a = X(sel.a), b = X(sel.b);
    g.fillStyle = 'rgba(62,139,255,.28)';
    g.fillRect(a, 0, b - a, H);
    g.fillStyle = '#3e8bff';
    g.fillRect(a - dpr / 2, 0, dpr, H);
    g.fillRect(b - dpr / 2, 0, dpr, H);
  }
  // têtes de lecture : antenne (vert), pré-écoute (jaune)
  const heads = [];
  const v = activeVoice(t.id);
  if (v) heads.push([voicePos(v), '#46d17a']);
  else if (paused.has(t.id)) heads.push([paused.get(t.id), '#46d17a']);
  if (preview && preview.tileId === t.id) heads.push([voicePos(preview), '#f5b400']);
  for (const [pos, col] of heads) {
    if (pos < from || pos > to) continue;
    g.fillStyle = col;
    g.fillRect(X(pos) - dpr, 0, 2 * dpr, H);
  }
}
let meterShown = false;
function editorFrame() {
  const t = edTile();
  if (!t) return;
  const pv = preview && preview.tileId === t.id;
  const listening = lsListening(t);
  const air = lsTarget() === 'air';
  $('#edPreview').textContent = listening ? (air ? '■ Arrêter (antenne)' : '■ Arrêter la pré-écoute') : (air ? '▶ Antenne' : '▶ Pré-écouter');
  $('#edPreview').classList.toggle('air', air);
  $('#lsPlay').classList.toggle('on', listening);
  $('#lsPlay').innerHTML = listening ? '<svg viewBox="0 0 24 24"><rect class="fill" x="6" y="6" width="12" height="12" rx="1.5"/></svg>' : '<svg viewBox="0 0 24 24"><path class="fill" d="M7 5v14l12-7z"/></svg>';
  if (state.ui.edTab === 'play' && (lsVoice(t) || drawLsWave.dirty)) { drawLsWave(); drawLsWave.dirty = !!lsVoice(t); }
  const selBtn = $('#selTools [data-op=play]');
  if (selBtn) selBtn.textContent = pv && preview.sel ? '■ Arrêter' : '▶ Pré-écouter la sélection';
  if (activeVoice(t.id) || pv) drawWave();
  const n = voices.get(t.id) || (pv ? preview : null);
  if (n && n.comp) {
    const r = Math.min(0, n.comp.reduction || 0);
    $('#cMeter').style.width = clamp(-r / 24 * 100, 0, 100) + '%';
    $('#cRedOut').textContent = r.toFixed(1) + ' dB';
    meterShown = true;
  } else if (meterShown) {
    $('#cMeter').style.width = '0';
    $('#cRedOut').textContent = '—';
    meterShown = false;
  }
}
function zoom(factor, center) {
  const t = edTile();
  if (!t || !t.duration) return;
  const dur = t.duration;
  const { from, to } = getView(t);
  const span = clamp((to - from) * factor, 0.05, dur);
  const c = center != null ? center : (from + to) / 2;
  const f = clamp(c - span / 2, 0, dur - span);
  view = span >= dur - 1e-6 ? null : { from: f, to: f + span };
  drawWave();
}
function bindEditor() {
  const T = () => edTile();
  document.querySelectorAll('.ed-tabs button').forEach(b => b.addEventListener('click', () => setEdTab(b.dataset.tab)));
  $('#edName').addEventListener('input', e => { T().name = e.target.value; edChanged(); renderPills(); fillEdSub(); });
  $('#edColors').addEventListener('click', e => {
    const b = e.target.closest('.swatch');
    if (!b) return;
    if (b.id === 'swMore') { openColorPicker(b, T().color); return; }
    applyTileColor(b.dataset.c, true);
  });
  $('#edVol').addEventListener('input', e => {
    T().volDb = +e.target.value;
    $('#edVolOut').textContent = fmtDb(T().volDb);
    volChanged(); edChanged(); drawLsWave(); drawWave();
  });
  $('#edVol').addEventListener('dblclick', e => { e.target.value = 0; e.target.dispatchEvent(new Event('input')); });
  $('#edNorm').addEventListener('click', () => {
    const t = T(); const buf = buffers.get(t.fileId);
    if (t.normDb) { t.normDb = 0; fillNorm(); volChanged(); edChanged(); return; }
    if (!buf) return;
    const p = peaksRange(buf, t.trimStart || 0, tileEnd(t), 2000);
    let m = 0; for (const x of p) if (x > m) m = x;
    if (m <= 0) { toast('Son silencieux'); return; }
    t.normDb = Math.round((-1 - 20 * Math.log10(m)) * 10) / 10;
    fillNorm(); volChanged(); edChanged();
  });
  // Comportement : boutons-icônes
  $('#tgHold').addEventListener('click', () => { const t = T(); t.hold = !t.hold; fillToggles(); edChanged(); renderPills(); });
  $('#tgSolo').addEventListener('click', () => { const t = T(); t.solo = !t.solo; fillToggles(); edChanged(); applySolo(t); renderPills(); });
  $('#tgLoop').addEventListener('click', () => { const t = T(); t.loop = !t.loop; fillToggles(); liveChanged(); });
  $('#tgPause').addEventListener('click', () => { const t = T(); t.mode = t.mode === 'pause' ? 'toggle' : 'pause'; fillToggles(); edChanged(); renderPills(); });
  // Écoute
  $('#lsTarget').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const was = lsListening(T());
    if (was) lsStop();
    state.ui.lsTarget = b.dataset.v; save();
    segSet('#lsTarget', b.dataset.v);
    drawLsWave.dirty = true;
  });
  $('#lsPlay').addEventListener('click', lsToggle);
  {
    const cv = $('#lsWave');
    let down = false;
    const timeAt = e => {
      const t = T(); const r = cv.getBoundingClientRect();
      const x = clamp((e.clientX - r.left) / r.width, 0, 1) * (t.duration || 0);
      return clamp(x, t.trimStart || 0, Math.max(t.trimStart || 0, tileEnd(t) - 0.02));
    };
    cv.addEventListener('pointerdown', e => {
      const t = T(); if (!t || !t.duration) return;
      down = true; cv.setPointerCapture(e.pointerId);
      lsCursor = timeAt(e); drawLsWave();
    });
    cv.addEventListener('pointermove', e => { if (!down) return; lsCursor = timeAt(e); drawLsWave(); });
    const up = () => {
      if (!down) return;
      down = false;
      if (lsListening(T())) lsPlay(lsCursor);   // pendant la lecture : saut au curseur
      drawLsWave();
    };
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
  }
  $('#edStop').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const t = T();
    t.stopMode = b.dataset.v;
    if (t.stopMode === 'fade' && !(t.fadeOut > 0)) t.fadeOut = 1.5;
    fillEditor(); liveChanged();
  });
  $('#edFadeAtEnd').addEventListener('change', e => { T().fadeAtEnd = e.target.checked; liveChanged(); });
  $('#edFadeIn').addEventListener('input', e => { T().fadeIn = clamp(+e.target.value || 0, 0, 30); edChanged(); });
  $('#edFadeOut').addEventListener('input', e => { T().fadeOut = clamp(+e.target.value || 0, 0, 30); liveChanged(); });
  $('#edNotes').addEventListener('input', e => {
    T().notes = e.target.value;
    $('#notesTab').classList.toggle('has', !!e.target.value.trim());
    save();
    clearTimeout(bindEditor._nt);
    bindEditor._nt = setTimeout(() => { if (edId) refreshTile(edId); }, 400);
  });
  $('#edKey').addEventListener('keydown', e => {
    if (e.key === 'Escape' || e.key === 'Tab') return;
    e.preventDefault(); e.stopPropagation();
    const t = T();
    if ((e.key === 'Backspace' || e.key === 'Delete') && !e.altKey) t.key = '';
    else if (e.code && !/^(Shift|Alt|Meta|Control|CapsLock|Tab|Enter|Escape|Arrow|F\d)/.test(e.code)) t.key = eventKey(e);
    else return;
    $('#edKey').value = keyLabel(t.key);
    keyMsg(); edChanged();
    $('#edKey').blur();
  });
  $('#edReplace').addEventListener('click', () => {
    const f = findTile(edId);
    if (!f) return;
    pickTarget = { set: f.set, slot: f.slot };
    $('#filePick').click();
  });
  $('#edTrimReset').addEventListener('click', () => { const t = T(); t.trimStart = 0; t.trimEnd = 0; updateEditInfo(); drawWave(); liveChanged(); });
  $('#edPreview').addEventListener('click', lsToggle);
  armed($('#edDelete'), 'Confirmer la suppression', () => {
    const f = findTile(edId);
    if (!f) return;
    stopVoice(f.tile.id, 0); paused.delete(f.tile.id);
    f.set.tiles[f.slot] = null;
    closeEditorFor(f.tile.id);
    if (f.set === curSet()) renderTile(f.slot);
    renderSetList(); save(); gcFiles();
  });
  document.querySelectorAll('.seg.tools button').forEach(b => b.addEventListener('click', () => setTool(b.dataset.tool)));
  $('#zoomIn').addEventListener('click', () => {
    if (sel) {
      const pad = (sel.b - sel.a) * 0.15; const t = T();
      view = { from: Math.max(0, sel.a - pad), to: Math.min(t.duration, sel.b + pad) };
      if (view.to - view.from < 0.05) zoom(1); else drawWave();
    } else zoom(0.5);
  });
  $('#zoomOut').addEventListener('click', () => zoom(2));
  $('#zoomAll').addEventListener('click', () => { view = null; drawWave(); });
  $('#selTools').addEventListener('click', e => {
    const b = e.target.closest('[data-op]');
    if (!b || !sel) return;
    const op = b.dataset.op;
    if (op === 'play') {
      const t = T();
      if (preview && preview.tileId === t.id && preview.sel) { stopPreview(); return; }
      playPreview(t, sel.a, sel.b);
      return;
    }
    applyEdit(op);
  });
  $('#edUndo').addEventListener('click', () => undoEdit(false));
  armed($('#edOrig'), 'Confirmer', () => undoEdit(true));

  // Compression
  $('#cOn').addEventListener('change', e => { T().comp.on = e.target.checked; compChanged(true); renderPills(); });
  $('#cPreset').addEventListener('change', e => {
    const c = T().comp, p = COMP_PRESETS[e.target.value];
    c.preset = e.target.value;
    if (p) Object.assign(c, p);
    if (!c.on) c.on = true;
    compChanged(true);
  });
  const slider = (id, field) => $(id).addEventListener('input', e => {
    const c = T().comp; c[field] = +e.target.value; c.preset = ''; compChanged(false);
  });
  slider('#cThr', 'threshold'); slider('#cRatio', 'ratio'); slider('#cAtt', 'attack');
  slider('#cRel', 'release'); slider('#cMake', 'makeup');

  // Forme d'onde
  const cv = $('#edWave');
  let drag = null;
  const timeAt = e => {
    const t = T(); const r = cv.getBoundingClientRect();
    const { from, to } = getView(t);
    return from + clamp((e.clientX - r.left) / r.width, 0, 1) * (to - from);
  };
  const setTrim = (which, time) => {
    const t = T();
    if (which === 'start') t.trimStart = clamp(time, 0, tileEnd(t) - 0.05);
    else {
      const e2 = clamp(time, (t.trimStart || 0) + 0.05, t.duration);
      t.trimEnd = e2 >= t.duration - 0.005 ? 0 : e2;
    }
  };
  cv.addEventListener('pointerdown', e => {
    const t = T();
    if (!t || !t.duration) return;
    const time = timeAt(e);
    cv.setPointerCapture(e.pointerId);
    if (tool === 'trim') {
      const which = Math.abs(time - (t.trimStart || 0)) <= Math.abs(time - tileEnd(t)) ? 'start' : 'end';
      drag = { kind: 'trim', which };
      setTrim(which, time);
    } else {
      drag = { kind: 'sel', anchor: time };
      sel = null;
    }
    updateEditInfo(); drawWave();
  });
  cv.addEventListener('pointermove', e => {
    if (!drag) return;
    const time = timeAt(e);
    if (drag.kind === 'trim') setTrim(drag.which, time);
    else sel = { a: Math.min(drag.anchor, time), b: Math.max(drag.anchor, time) };
    updateEditInfo(); drawWave();
  });
  const up = () => {
    if (!drag) return;
    if (drag.kind === 'sel' && sel && sel.b - sel.a < 0.005) sel = null;
    if (drag.kind === 'trim') liveChanged();
    drag = null;
    updateEditInfo(); drawWave();
  };
  cv.addEventListener('pointerup', up);
  cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', e => {
    const t = T();
    if (!t || !t.duration) return;
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) { zoom(e.deltaY > 0 ? 1.25 : 0.8, timeAt(e)); return; }
    if (!view) return;
    const { from, to } = getView(t);
    const span = to - from;
    const d = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) / cv.clientWidth * span;
    const f = clamp(from + d, 0, t.duration - span);
    view = { from: f, to: f + span };
    drawWave();
  }, { passive: false });
}

// ---------- Sélecteur de couleur personnalisée ----------
const hexToRgb = h => { h = h.replace('#', ''); if (h.length === 3) h = h.split('').map(x => x + x).join(''); const n = parseInt(h, 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
const rgbToHex = (r, g, b) => '#' + [r, g, b].map(x => clamp(Math.round(x), 0, 255).toString(16).padStart(2, '0')).join('');
function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, mx ? d / mx : 0, mx];
}
function hsvToRgb(h, s, v) {
  const f = n => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return [f(5) * 255, f(3) * 255, f(1) * 255];
}
const cp = { hsv: [270, .6, .8], orig: null, open: false };
function cpHex() { return rgbToHex(...hsvToRgb(...cp.hsv)); }
function cpDraw(skip) {
  const cv = $('#cpSV');
  const W = cv.width = cv.clientWidth * (window.devicePixelRatio || 1);
  const H = cv.height = cv.clientHeight * (window.devicePixelRatio || 1);
  const g = cv.getContext('2d');
  g.fillStyle = rgbToHex(...hsvToRgb(cp.hsv[0], 1, 1)); g.fillRect(0, 0, W, H);
  let gr = g.createLinearGradient(0, 0, W, 0); gr.addColorStop(0, '#fff'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
  gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, '#000');
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
  const dot = $('#cpDot');
  dot.style.left = (cp.hsv[1] * 100) + '%';
  dot.style.top = ((1 - cp.hsv[2]) * 100) + '%';
  const hex = cpHex();
  dot.style.background = hex;
  $('#cpPrev').style.background = hex;
  if (skip !== 'hue') $('#cpHue').value = Math.round(cp.hsv[0]);
  if (skip !== 'hex') $('#cpHex').value = hex;
  const [r, g2, b] = hexToRgb(hex);
  if (skip !== 'rgb') { $('#cpR').value = r; $('#cpG').value = g2; $('#cpB').value = b; }
  applyTileColor(hex, false);    // aperçu en direct sur la cartouche
}
function cpSetHex(hex, skip) {
  if (!/^#?[0-9a-f]{6}$/i.test(hex)) return;
  if (hex[0] !== '#') hex = '#' + hex;
  cp.hsv = rgbToHsv(...hexToRgb(hex));
  cpDraw(skip);
}
function openColorPicker(anchor, color) {
  const pop = $('#cpop');
  cp.orig = tileTargets().map(t => [t, t.color]);
  pop.hidden = false;
  cp.open = true;
  const r = anchor.getBoundingClientRect();
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  pop.style.left = clamp(r.right - pw, 8, window.innerWidth - pw - 8) + 'px';
  pop.style.top = (r.bottom + 8 + ph > window.innerHeight ? Math.max(8, r.top - ph - 8) : r.bottom + 8) + 'px';
  $('#cpEye').hidden = !('EyeDropper' in window);
  const rec = (state.customColors || []).slice(0, 10);
  $('#cpRecent').innerHTML = rec.length
    ? rec.map(c => `<button type="button" class="swatch" data-c="${esc(c)}" style="background:${esc(c)}" title="${esc(c)}"></button>`).join('')
    : '<span class="hint">Les couleurs choisies ici s’ajoutent à la palette.</span>';
  cpSetHex(color || '#8e4ec6');
}
function closeColorPicker(ok) {
  if (!cp.open) return;
  cp.open = false;
  $('#cpop').hidden = true;
  if (ok) {
    const hex = cpHex();
    state.customColors = [hex, ...(state.customColors || []).filter(c => c !== hex)].slice(0, 12);
    applyTileColor(hex, true);
  } else if (cp.orig) {
    for (const [t, c] of cp.orig) { t.color = c; refreshTile(t.id); }
    renderPills(); drawWave(); drawLsWave(); fillEdSub(); renderSwatches();
  }
  cp.orig = null;
}
function bindColorPicker() {
  const sv = $('#cpSV');
  let drag = false;
  const pick = e => {
    const r = sv.getBoundingClientRect();
    cp.hsv[1] = clamp((e.clientX - r.left) / r.width, 0, 1);
    cp.hsv[2] = clamp(1 - (e.clientY - r.top) / r.height, 0, 1);
    cpDraw();
  };
  sv.addEventListener('pointerdown', e => { drag = true; sv.setPointerCapture(e.pointerId); pick(e); });
  sv.addEventListener('pointermove', e => { if (drag) pick(e); });
  sv.addEventListener('pointerup', () => { drag = false; });
  $('#cpHue').addEventListener('input', e => { cp.hsv[0] = +e.target.value; cpDraw('hue'); });
  $('#cpHex').addEventListener('input', e => cpSetHex(e.target.value.trim(), 'hex'));
  for (const id of ['#cpR', '#cpG', '#cpB']) $(id).addEventListener('input', () => {
    cpSetHex(rgbToHex(+$('#cpR').value || 0, +$('#cpG').value || 0, +$('#cpB').value || 0), 'rgb');
  });
  $('#cpEye').addEventListener('click', async () => {
    try { const r = await new EyeDropper().open(); cpSetHex(r.sRGBHex); }
    catch (e) { /* annulé */ }
  });
  $('#cpSys').addEventListener('click', () => { $('#cpNative').value = cpHex(); $('#cpNative').click(); });
  $('#cpNative').addEventListener('input', e => cpSetHex(e.target.value));
  $('#cpRecent').addEventListener('click', e => { const b = e.target.closest('.swatch'); if (b) cpSetHex(b.dataset.c); });
  $('#cpOk').addEventListener('click', () => closeColorPicker(true));
  $('#cpCancel').addEventListener('click', () => closeColorPicker(false));
  document.addEventListener('pointerdown', e => {
    if (cp.open && !e.target.closest('#cpop') && !e.target.closest('#swMore')) closeColorPicker(true);
  }, true);
  document.addEventListener('keydown', e => {
    if (!cp.open) return;
    if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); closeColorPicker(false); }
    if (e.key === 'Enter') { e.preventDefault(); closeColorPicker(true); }
  }, true);
}

// ---------- Panneau des sets ----------
function fillSetPanel() {
  const s = curSet();
  if (document.activeElement !== $('#setName')) $('#setName').value = s.name;
  $('#setCols').value = s.cols;
  $('#setRows').value = s.rows;
  $('#setDelete').disabled = state.sets.length < 2;
  segSet('#setView', s.view || 'grid');
  const hidden = s.tiles.filter((t, i) => t && i >= cellCount(s)).length;
  $('#setHint').textContent = hidden
    ? `${hidden} son(s) hors de la grille actuelle : agrandissez-la pour les retrouver.`
    : `${cellCount(s)} cartouches. La grille s’agrandit seule quand on ajoute des sons.`;
}
function bindSetPanel() {
  $('#setList').addEventListener('click', e => { const b = e.target.closest('.set-item'); if (b) goSet(+b.dataset.i); });
  $('#tabs').addEventListener('click', e => { const b = e.target.closest('.tab'); if (b) goSet(+b.dataset.i); });
  $('#addSet').addEventListener('click', () => {
    state.sets.push(newSet('Set ' + (state.sets.length + 1)));
    goSet(state.sets.length - 1);
    $('#setName').focus(); $('#setName').select();
  });
  $('#setName').addEventListener('input', e => { curSet().name = e.target.value || 'Set'; save(); renderTabs(); renderSetList(); });
  $('#setName').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
  const dims = () => {
    const s = curSet();
    s.cols = clamp(parseInt($('#setCols').value, 10) || s.cols, 1, MAX_COLS);
    s.rows = clamp(parseInt($('#setRows').value, 10) || s.rows, 1, MAX_ROWS);
    save(); renderGrid(); fillSetPanel();
  };
  $('#setView').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setView(b.dataset.v); });
  $('#setCols').addEventListener('change', dims);
  $('#setRows').addEventListener('change', dims);
  armed($('#setKeys'), 'Confirmer', () => {
    const s = curSet();
    s.tiles.forEach((t, i) => { if (t) t.key = defaultKey(i, s.cols); });
    save(); renderGrid(); fillEditor();
    toast('Raccourcis réattribués : 1 à 0, A à P, Q à M, W à =, puis les mêmes avec ⌥');
  });
  $('#setFit').addEventListener('click', () => {
    const s = curSet();
    const used = s.tiles.reduce((m, t, i) => (t ? i + 1 : m), 0);
    // grille la plus compacte qui garde tous les sons à leur place
    let best = null;
    for (let c = 1; c <= MAX_COLS; c++) {
      const r = Math.max(1, Math.ceil(used / c));
      if (r > MAX_ROWS) continue;
      const score = c * r - used + Math.abs(c / r - 1.5) * 2;
      if (!best || score < best.score) best = { c, r, score };
    }
    if (best) { s.cols = best.c; s.rows = best.r; save(); renderGrid(); fillSetPanel(); }
  });
  armed($('#setDelete'), 'Confirmer', () => {
    if (state.sets.length < 2) return;
    const s = curSet();
    for (const t of s.tiles) if (t) { stopVoice(t.id, 0); paused.delete(t.id); if (t.id === edId) closeEditorFor(t.id); }
    state.sets.splice(state.current, 1);
    state.current = clamp(state.current, 0, state.sets.length - 1);
    save(); render(); gcFiles();
  });
  $('#setDup').addEventListener('click', () => {
    const s = curSet();
    const copy = JSON.parse(JSON.stringify(s));
    copy.id = uid();
    copy.name = s.name + ' (copie)';
    copy.tiles = copy.tiles.map(t => (t ? Object.assign(t, { id: uid() }) : null));
    state.sets.splice(state.current + 1, 0, copy);
    goSet(state.current + 1);
  });
}

// ---------- Préférences : sorties audio, sauvegarde ----------
const menuDlg = $('#menuDlg');
const OUT_FIELDS = [['#outSel', 'outputId', '#outPick'], ['#cueSel', 'cueOutputId', '#cuePick']];
async function fillOutputs() {
  const hint = $('#outHint');
  if (!CAN_SINK) {
    for (const [id, , pick] of OUT_FIELDS) {
      const s = $(id);
      s.innerHTML = '<option>Sortie du système (non réglable ici)</option>';
      s.disabled = true;
      $(pick).hidden = true;
    }
    $('#permRow').hidden = true;
    hint.textContent = 'Ce navigateur ne permet pas de choisir la carte son (Chrome, Edge et Firefox le permettent). Tout sort sur la sortie choisie dans Réglages Système › Son.';
    return;
  }
  let devs = [];
  try { devs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audiooutput'); }
  catch (e) { /* rien */ }
  // Chrome ne donne la liste complète que pendant l'autorisation micro :
  // on réutilise celle obtenue lors du dernier clic sur « Afficher les noms ».
  const named = devs.filter(d => d.deviceId && d.label);
  if (named.length < knownOutputs.length) devs = knownOutputs;
  // On retire les entrées virtuelles « default » / « communications » et les doublons
  const seen = new Set();
  const real = devs.filter(d => {
    if (!d.deviceId || d.deviceId === 'default' || d.deviceId === 'communications' || seen.has(d.deviceId)) return false;
    seen.add(d.deviceId);
    return true;
  });
  const opts = '<option value="">Sortie par défaut du système</option>' +
    real.map((d, i) => `<option value="${esc(d.deviceId)}">${esc(d.label || 'Carte son ' + (i + 1))}</option>`).join('');
  for (const [id, field, pick] of OUT_FIELDS) {
    const s = $(id);
    s.disabled = !outs[field];
    s.innerHTML = opts;
    if (state[field] && !seen.has(state[field])) {
      const lbl = state[field + 'Label'] || 'Carte choisie';
      s.insertAdjacentHTML('beforeend', `<option value="${esc(state[field])}">${esc(lbl)}${sinkBlocked.has(field) ? ' (à réautoriser)' : sinkMissing.has(field) || !CAN_PICK ? ' (débranchée)' : ''}</option>`);
    }
    s.value = state[field] || '';
    $(pick).hidden = !CAN_PICK || !outs[field];
    $(pick).classList.toggle('primary', sinkBlocked.has(field));
  }
  const unnamed = !real.length || real.some(d => !d.label);
  $('#permRow').hidden = CAN_PICK || (!unnamed && !sinkBlocked.size);
  if (sinkMissing.size && !unnamed) {
    hint.textContent = 'Une carte choisie est débranchée : le son sort sur la sortie par défaut et repassera sur la carte dès qu’elle sera rebranchée. Pour l’oublier, choisissez une autre sortie dans la liste.';
    return;
  }
  if (CAN_PICK && !SINK_CTX) {
    hint.textContent = 'Firefox : cliquez « Choisir… » ; Firefox ouvre sa fenêtre de choix de la sortie. Il faut refaire ce choix à chaque ouverture de l’appli (sinon le son sort sur la sortie par défaut). Avec Firefox, une sortie choisie ajoute une petite latence ; Chrome ou Edge n’en ajoutent pas.';
  } else {
    hint.textContent = !real.length
      ? 'Aucune carte son listée pour l’instant. Cliquez sur « Afficher les noms des cartes son » : le navigateur demande l’accès au micro, qui ne sert qu’à obtenir la liste.'
      : unnamed
        ? 'Les noms des cartes son sont masqués par le navigateur. Cliquez sur « Afficher les noms » (accès au micro demandé, il n’est pas utilisé).'
        : 'Exemple : l’antenne sur une voie de la console, la pré-écoute sur le casque.';
  }
}
async function storageHint() {
  const el = $('#storageHint');
  if (!persist) { el.textContent = 'Stockage indisponible ici : les sons seront perdus à la fermeture. Pensez à exporter.'; return; }
  try {
    const { usage } = await navigator.storage.estimate();
    el.textContent = `Les sons sont conservés dans ce navigateur (${(usage / 1048576).toFixed(1)} Mo utilisés). Exportez régulièrement une sauvegarde.`;
  } catch (e) { el.textContent = 'Les sons sont conservés dans ce navigateur. Exportez régulièrement une sauvegarde.'; }
}
function abToB64(ab) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1] || '');
    r.onerror = () => rej(r.error);
    r.readAsDataURL(new Blob([ab]));
  });
}
function b64ToAb(b64) {
  const bin = atob(b64);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u.buffer;
}
async function exportAll() {
  try {
    toast('Préparation de la sauvegarde…');
    const blob = await buildBackupBlob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `cartouchier-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  } catch (e) { console.warn(e); toast('Export impossible'); }
}
async function importFile(file, quiet) {
  let data;
  try { data = JSON.parse(await file.text()); } catch (e) { toast('Fichier de sauvegarde invalide'); return false; }
  return importData(data, async f => (f.data != null ? b64ToAb(f.data) : null));
}
// Charge une sauvegarde : `getData(f)` renvoie le contenu audio de chaque son (ArrayBuffer ou null)
async function importData(data, getData) {
  try {
    if (!data || data.app !== 'cartouchier' || !data.state) throw new Error('format');
    stopAll(0); stopPreview();
    edId = null; sel = null; view = null;
    buffers.clear(); failed.clear(); memFiles.clear(); picked.clear(); bkMeta.clear();
    if (persist) { try { await DB.clear('files'); } catch (e) { persist = false; } }
    const entries = Object.entries(data.files || {});
    let missing = 0, k = 0;
    for (const [id, f] of entries) {
      if (++k % 5 === 0) toast(`Chargement des sons… ${k}/${entries.length}`);
      let ab = null;
      try { ab = await getData(f); } catch (e) { ab = null; }
      if (!ab) { missing++; continue; }
      const rec = { name: f.name, type: f.type, data: ab };
      bkMeta.set(id, { name: f.name, type: f.type });
      if (persist) { try { await DB.put('files', id, rec); continue; } catch (e) { persist = false; } }
      memFiles.set(id, rec);
    }
    state = normalize(data.state);
    master.gain.value = dbToGain(state.masterDb);
    cueMaster.gain.value = dbToGain(state.cueDb);
    syncMaster(); applyOutput(true); applyPanels(); applyOnairH(); applyTheme();
    save(); render(); fillEditor(); updateStatus(); menuDlg.close();
    toast(missing ? `Sauvegarde chargée · ${missing} son(s) introuvable(s) dans la sauvegarde` : 'Sauvegarde chargée');
    preload();
    return true;
  } catch (e) { console.warn(e); toast('Fichier de sauvegarde invalide'); return false; }
}
function syncMaster() {
  $('#masterVol').value = state.masterDb;
  $('#masterOut').textContent = (state.masterDb > 0 ? '+' : '') + state.masterDb + ' dB';
}
function bindMenu() {
  $('#menuBtn').addEventListener('click', () => {
    $('#fadeAll').value = state.fadeAll;
    $('#xfade').value = state.xfade || 0;
    $('#endWarn').value = state.endWarn != null ? state.endWarn : 10;
    $('#themeName').value = '';
    fillThemeUI();
    bkUI();
    $('#cueVol').value = state.cueDb;
    $('#cueVolOut').textContent = fmtDb(state.cueDb);
    fillOutputs(); storageHint();
    menuDlg.showModal();
  });
  menuDlg.addEventListener('click', e => { if (e.target === menuDlg) menuDlg.close(); });
  $('#fadeAll').addEventListener('input', e => { state.fadeAll = clamp(+e.target.value || 0, 0, 20); save(); });
  $('#xfade').addEventListener('input', e => { state.xfade = clamp(+e.target.value || 0, 0, 20); save(); renderPills(); });
  for (const [id, field, pick] of OUT_FIELDS) {
    $(id).addEventListener('change', e => {
      state[field] = e.target.value;
      const opt = e.target.selectedOptions[0];
      state[field + 'Label'] = e.target.value && opt ? opt.textContent : '';
      setSink(field, false); save();
    });
    // Firefox : fenêtre de choix de la sortie
    $(pick).addEventListener('click', async () => {
      try {
        const d = await navigator.mediaDevices.selectAudioOutput(state[field] ? { deviceId: state[field] } : undefined);
        state[field] = d.deviceId;
        state[field + 'Label'] = d.label || 'Carte choisie';
        save();
        await setSink(field, false);
        if (!sinkBlocked.has(field)) toast(`Sortie ${outs[field].name} : ${state[field + 'Label']}`);
      } catch (e) {
        if (e && e.name !== 'AbortError') toast('Choix de la sortie refusé ou annulé');
      }
      fillOutputs();
    });
  }
  $('#cueVol').addEventListener('input', e => {
    state.cueDb = +e.target.value;
    $('#cueVolOut').textContent = fmtDb(state.cueDb);
    cueMaster.gain.setTargetAtTime(dbToGain(state.cueDb), cueCtx.currentTime, 0.02);
    save();
  });
  $('#outPerm').addEventListener('click', async () => {
    let st = null;
    try {
      st = await navigator.mediaDevices.getUserMedia({ audio: true });
      // la liste est lue PENDANT que l'accès est ouvert (sinon Chrome la masque à nouveau,
      // en particulier quand l'appli est ouverte comme fichier local)
      const devs = (await navigator.mediaDevices.enumerateDevices())
        .filter(d => d.kind === 'audiooutput' && d.deviceId && d.label);
      if (devs.length) knownOutputs = devs.map(d => ({ deviceId: d.deviceId, label: d.label, kind: d.kind }));
      if (!devs.length) toast('Le navigateur ne liste aucune carte son de sortie');
    } catch (e) {
      toast('Accès refusé par le navigateur : les noms des cartes son restent masqués');
    } finally {
      if (st) st.getTracks().forEach(tr => tr.stop());
    }
    for (const f of [...sinkBlocked, ...sinkMissing]) await setSink(f, true);
    fillOutputs();
  });
  try {
    navigator.mediaDevices.addEventListener('devicechange', async () => {
      for (const f of ['outputId', 'cueOutputId']) {
        if (!state[f]) continue;
        if (sinkMissing.has(f) || sinkBlocked.has(f)) await setSink(f, true);   // carte revenue ?
        else if (SINK_CTX && await deviceAbsent(state[f])) {                    // carte qui vient d'être débranchée
          sinkMissing.add(f);
          toast(`« ${state[f + 'Label'] || 'carte son'} » débranchée : le son passe sur la sortie par défaut`);
        }
      }
      updateStatus();
      if (menuDlg.open) fillOutputs();
    });
  } catch (e) { /* rien */ }
  $('#exportBtn').addEventListener('click', exportAll);
  $('#importBtn').addEventListener('click', () => $('#importPick').click());
  $('#importPick').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) importFile(f); });
}

// ---------- Interactions ----------
function isTyping(el) {
  if (!el) return false;
  if (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  return el.tagName === 'INPUT' && /^(text|number|search|email|url|password)$/.test(el.type);
}
const heldKeys = new Map(); // touche -> cartouche en mode maintien
function bindUI() {
  // Clic court : lance le son (au relâchement). Clic-glisser : déplace la cartouche.
  // Mode maintien : le son part dès l'appui et s'arrête au relâchement.
  grid.addEventListener('pointerdown', e => {
    wake();
    if (e.button !== 0 || e.target.closest('.gear, .list-bar, .list-foot, .r-note')) return;
    // liste : la pastille sélectionne le son sans le lancer
    const num = e.target.closest('.r-dot');
    if (num) {
      const t = curSet().tiles[+num.closest('.tile').dataset.i];
      if (t) {
        e.preventDefault();
        const s = curSet();
        if (!Array.isArray(s.played)) s.played = [];
        const k = s.played.indexOf(t.id);
        if (k >= 0) s.played.splice(k, 1); else if (!voices.has(t.id)) s.played.push(t.id);
        save(); refreshCursor();
        suppressClickUntil = performance.now() + 400;
      }
      return;
    }
    const el = e.target.closest('.tile');
    const t = el ? curSet().tiles[+el.dataset.i] : null;
    const multi = e.metaKey || e.ctrlKey;
    if (!t) {
      // case vide ou espace entre les cases : départ d'un cadre de sélection
      lasso = { id: e.pointerId, x: e.clientX, y: e.clientY, add: multi || e.shiftKey, base: new Set(picked), active: false, onTile: !!el };
      return;
    }
    e.preventDefault();
    if (document.activeElement && isTyping(document.activeElement)) document.activeElement.blur();
    const i = +el.dataset.i;
    if (multi) {          // ⌘ / Ctrl + clic : ajoute ou retire
      if (picked.has(t.id)) picked.delete(t.id); else picked.add(t.id);
      pickAnchor = i; refreshPicked();
      suppressClickUntil = performance.now() + 400;
      return;
    }
    if (e.shiftKey) {     // Maj + clic : plage depuis la dernière case cliquée
      const a = pickAnchor != null ? pickAnchor : i;
      const s = curSet();
      for (let k = Math.min(a, i); k <= Math.max(a, i); k++) if (s.tiles[k]) picked.add(s.tiles[k].id);
      refreshPicked();
      suppressClickUntil = performance.now() + 400;
      return;
    }
    if (picked.size && !picked.has(t.id)) setPicked([]);
    pickAnchor = i;
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, slot: +el.dataset.i, tile: t, el, drag: false, holdStarted: false };
    try { el.setPointerCapture(e.pointerId); } catch (err) { /* rien */ }
    if (t.hold && !editing && !isList()) { triggerTile(t); press.holdStarted = true; }
  });
  window.addEventListener('pointermove', e => {
    if (lasso && e.pointerId === lasso.id) {
      if (!lasso.active) {
        if (Math.hypot(e.clientX - lasso.x, e.clientY - lasso.y) < 6) return;
        lasso.active = true;
        lasso.el = document.createElement('div');
        lasso.el.className = 'lasso';
        document.body.appendChild(lasso.el);
        document.body.classList.add('lassoing');
      }
      updateLasso(e);
      return;
    }
    if (!press || e.pointerId !== press.id) return;
    if (!press.drag) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 7) return;
      startDrag();
    }
    moveDrag(e);
  });
  window.addEventListener('pointerup', e => {
    if (lasso && e.pointerId === lasso.id) {
      const l = lasso;
      lasso = null;
      if (l.active) {
        l.el.remove();
        document.body.classList.remove('lassoing');
        suppressClickUntil = performance.now() + 400;
      } else if (!l.add) setPicked([]);   // clic dans le vide ou sur une case vide : désélectionne
      return;
    }
    if (!press || e.pointerId !== press.id) return;
    const p = press;
    if (p.drag) { dropDrag(e); return; }
    press = null;
    if (p.holdStarted) { releaseHold(p.tile); return; }
    if (editing) openEditor(p.tile.id);
    else if (isList()) rowClick(p.tile);
    else triggerTile(p.tile);
  });
  window.addEventListener('pointercancel', e => {
    if (lasso && e.pointerId === lasso.id) { if (lasso.el) lasso.el.remove(); document.body.classList.remove('lassoing'); lasso = null; return; }
    if (!press || e.pointerId !== press.id) return;
    if (press.holdStarted) releaseHold(press.tile);
    endDrag();
  });
  grid.addEventListener('click', e => {
    const act = e.target.closest('[data-act]');
    if (act) {
      const s = curSet(), a = act.dataset.act;
      wake();
      if (a === 'prev') listPrev();
      else if (a === 'next') listNext();
      else if (a === 'toggle') listToggle();
      else if (a === 'stop') listStop();
      else if (a === 'reset') listReset();
      else if (a === 'mode') { const b = e.target.closest('button'); if (b) setPlayMode(s, b.dataset.v); }
      return;
    }
    if (performance.now() < suppressClickUntil) return;
    const el = e.target.closest('.tile');
    if (!el) return;
    if (el.classList.contains('add')) { pickTarget = { set: curSet(), slot: appendSlot(curSet()) }; $('#filePick').click(); return; }
    const i = +el.dataset.i;
    const t = curSet().tiles[i];
    if (t && e.target.closest('.gear')) { openEditor(t.id); return; }
    // une case vide ne réagit pas au simple clic (il sert à désélectionner) : double-clic pour ajouter
  });
  grid.addEventListener('input', e => {
    if (e.target.dataset.act === 'xfade') { setListXfade(curSet(), e.target.value); return; }
    const note = e.target.closest('.r-note');
    if (note) {   // note éditée directement dans la liste
      const t = curSet().tiles[+note.closest('.tile').dataset.i];
      if (!t) return;
      t.notes = note.value;
      save();
      if (t.id === edId) { $('#edNotes').value = t.notes; $('#notesTab').classList.toggle('has', !!t.notes.trim()); }
    }
  });
  grid.addEventListener('change', e => { if (e.target.dataset.act === 'xfade') e.target.blur(); });
  grid.addEventListener('keydown', e => { if (e.target.closest('.r-note') && e.key === 'Escape') e.target.blur(); });
  grid.addEventListener('dblclick', e => {
    const el = e.target.closest('.tile.empty');
    if (!el || el.classList.contains('add')) return;
    pickTarget = { set: curSet(), slot: +el.dataset.i };
    $('#filePick').click();
  });
  grid.addEventListener('contextmenu', e => {
    const el = e.target.closest('.tile');
    if (!el) return;
    e.preventDefault();
    const t = curSet().tiles[+el.dataset.i];
    if (t) openEditor(t.id);
  });
  // Fichiers glissés depuis le Finder
  // Fichiers ou dossiers glissés depuis le Finder : la case survolée s'illumine
  // (case vide : elle recevra le son · case pleine : le son sera remplacé)
  const clearOver = except => grid.querySelectorAll('.over').forEach(o => o !== except && o.classList.remove('over', 'over-replace'));
  grid.addEventListener('dragover', e => {
    const el = e.target.closest('.tile');
    if (!el) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (isList()) { clearIns(); el.classList.add('ins-before'); return; }
    clearOver(el);
    el.classList.add('over');
    el.classList.toggle('over-replace', !el.classList.contains('empty'));
  });
  grid.addEventListener('dragleave', e => {
    const el = e.target.closest('.tile');
    if (el && !el.contains(e.relatedTarget)) el.classList.remove('over', 'over-replace', 'ins-before');
  });
  grid.addEventListener('drop', e => {
    const el = e.target.closest('.tile');
    if (!el) return;
    e.preventDefault(); e.stopPropagation();
    el.classList.remove('over', 'over-replace');
    clearOver(null);
    document.body.classList.remove('filedrag');
    if (isList()) {
      clearIns();
      const before = el.classList.contains('add') ? null : +el.dataset.i;
      collectDropped(e.dataTransfer).then(files => { if (files.length) addFilesList(files, before); });
      return;
    }
    const slot = +el.dataset.i;
    collectDropped(e.dataTransfer).then(files => { if (files.length) addFiles(files, slot); });
  });
  const fileDrag = on => {
    if (document.body.classList.contains('filedrag') === on) return;
    document.body.classList.toggle('filedrag', on);
    layoutRows();
  };
  window.addEventListener('dragenter', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) fileDrag(true); });
  window.addEventListener('dragover', e => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; });
  window.addEventListener('dragleave', e => { if (!e.relatedTarget) { clearOver(null); fileDrag(false); } });
  window.addEventListener('drop', e => {
    e.preventDefault();
    clearOver(null);
    fileDrag(false);
    clearIns();
    if (e.dataTransfer) collectDropped(e.dataTransfer).then(files => { if (files.length) { if (isList()) addFilesList(files, null); else addFiles(files, null); } });
  });
  $('#filePick').addEventListener('change', e => {
    const files = [...e.target.files];
    e.target.value = '';
    const tg = pickTarget;
    pickTarget = null;
    if (!files.length) return;
    addFiles(files, tg ? tg.slot : null, tg ? tg.set : null);
  });

  // Barre du haut
  $('#leftToggle').addEventListener('click', () => togglePanel('left'));
  $('#rightToggle').addEventListener('click', () => togglePanel('right'));
  document.querySelectorAll('.side-close').forEach(b => b.addEventListener('click', () => togglePanel(b.dataset.close, false)));
  $('#fadeAllBtn').addEventListener('click', () => { wake(); stopAll(state.fadeAll); });
  $('#stopAllBtn').addEventListener('click', () => { wake(); stopAll(0); });
  $('#viewBtn').addEventListener('click', () => setView(isList() ? 'grid' : 'list'));
  $('#editBtn').addEventListener('click', () => {
    editing = !editing;
    document.body.classList.toggle('editing', editing);
    $('#editBtn').classList.toggle('on', editing);
    renderGrid();
  });
  const mv = $('#masterVol');
  mv.addEventListener('input', () => {
    state.masterDb = +mv.value;
    master.gain.setTargetAtTime(dbToGain(state.masterDb), ctx.currentTime, 0.02);
    syncMaster(); save();
  });
  mv.addEventListener('change', () => mv.blur());
  mv.addEventListener('dblclick', () => { mv.value = 0; mv.dispatchEvent(new Event('input')); });

  // Ne pas laisser le focus sur un bouton (Espace / Entrée le relanceraient)
  document.addEventListener('click', () => {
    const a = document.activeElement;
    if (a && (a.tagName === 'BUTTON' || (a.tagName === 'INPUT' && (a.type === 'range' || a.type === 'checkbox'))) && !a.closest('dialog')) a.blur();
  });

  // Clavier
  window.addEventListener('keydown', e => {
    if (menuDlg.open) return;
    const tg = e.target;
    if (isTyping(tg)) { if (e.key === 'Escape') tg.blur(); return; }
    if (press && press.drag && e.key === 'Escape') { e.preventDefault(); endDrag(); return; }
    if ((e.metaKey || e.ctrlKey) && (e.key === 'a' || e.key === 'A')) {
      e.preventDefault();
      setPicked(curSet().tiles.slice(0, cellCount(curSet())).filter(Boolean).map(t => t.id));
      return;
    }
    if (e.metaKey || e.ctrlKey) return;
    wake();
    if (e.key === 'Escape') { e.preventDefault(); stopAll(e.shiftKey ? 0 : state.fadeAll); return; }
    if (isList() && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      if (tg && tg.type === 'range') return;
      e.preventDefault();
      moveCursor(e.key === 'ArrowUp' ? -1 : 1);
      return;
    }
    // Liste : Espace = suivant · Entrée = lancer le son sélectionné · pas de raccourcis de cartouches
    if (isList()) {
      if (e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter') {
        e.preventDefault();
        if (e.repeat) return;
        if (e.code === 'Space') listNext();
        else { const c = cursorTile(); if (c) playRow(c, !paused.has(c.id)); }
        return;
      }
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (tg && tg.type === 'range') return;
      e.preventDefault();
      goSet(state.current + (e.key === 'ArrowLeft' ? -1 : 1));
      return;
    }
    if (!e.code || /^(Shift|Alt|Meta|Control|CapsLock|Tab|Enter|Backspace|Arrow|F\d)/.test(e.code)) return;
    const k = eventKey(e);
    const s = curSet();
    const n = cellCount(s);
    for (let i = 0; i < n; i++) {
      const t = s.tiles[i];
      if (t && t.key === k) {
        e.preventDefault();
        if (e.repeat) return;
        if (t.hold) heldKeys.set(e.code, t.id);
        triggerTile(t);
        return;
      }
    }
  });
  window.addEventListener('keyup', e => {
    if (!heldKeys.has(e.code)) return;
    releaseHold(tileById(heldKeys.get(e.code)));
    heldKeys.delete(e.code);
  });
  window.addEventListener('blur', () => {
    for (const id of heldKeys.values()) releaseHold(tileById(id));
    heldKeys.clear();
  });
  window.addEventListener('beforeunload', e => {
    if (voices.size || (bk.handle && bk.dirty && bk.perm === 'granted')) {
      if (bk.dirty) writeBackup();
      e.preventDefault(); e.returnValue = '';
    }
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden && bk.dirty) writeBackup(); });
  try { new ResizeObserver(() => layoutRows()).observe(grid); }
  catch (e) { window.addEventListener('resize', redrawTileWaves); }
  // Les enchaînements continuent même si l'onglet n'est pas au premier plan
  setInterval(tickQueues, 40);
}

async function preload() {
  const order = [curSet(), ...state.sets.filter(s => s !== curSet())];
  for (const s of order) for (const t of s.tiles) {
    if (t && t.fileId && !buffers.has(t.fileId)) { try { await loadBuffer(t.fileId); } catch (e) { /* rien */ } }
  }
}

// ---------- Sauvegarde permanente dans un fichier (Chrome / Edge) ----------
// L'emplacement est choisi une fois ; ensuite chaque modification y est écrite
// automatiquement (quelques secondes après la dernière modification).
// Format dossier (recommandé) : <dossier>/cartouchier.json (sets, réglages, notes)
// + <dossier>/sons/<id>__<nom du fichier> (les sons tels quels, écrits une seule fois).
// Un son n'est jamais modifié sur place (une édition crée un nouveau son) : seuls les nouveaux sons
// sont écrits, et ceux qui ne servent plus sont retirés. L'ancien format (un seul .json) reste géré.
const CAN_FS = typeof window.showDirectoryPicker === 'function';
const BK_JSON = 'cartouchier.json', BK_DIR = 'sons';
const bk = { handle: null, perm: 'none', dirty: false, timer: null, writing: false, last: 0, error: '', progress: '' };
const bkMeta = new Map();   // id -> { name, type } des sons (pour réécrire le .json sans relire l'audio)
const isFolder = () => !!(bk.handle && bk.handle.kind === 'directory');
async function buildBackupBlob() {
  const used = usedFileIds();
  const parts = ['{"app":"cartouchier","version":3,"savedAt":', JSON.stringify(new Date().toISOString()),
    ',"state":', JSON.stringify(state), ',"files":{'];
  let first = true;
  for (const id of used) {
    const rec = await getFile(id);
    if (!rec) continue;
    parts.push((first ? '' : ',') + JSON.stringify(id) + ':' + JSON.stringify({ name: rec.name, type: rec.type, data: await abToB64(rec.data) }));
    first = false;
  }
  parts.push('}}');
  return new Blob(parts, { type: 'application/json' });
}
const EXT_OF = { 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/aiff': 'aiff', 'audio/x-aiff': 'aiff',
  'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg', 'audio/flac': 'flac', 'audio/x-flac': 'flac', 'audio/webm': 'webm' };
function soundFileName(id, rec) {
  let n = String(rec.name || 'son').normalize('NFC').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim() || 'son';
  if (!/\.[a-z0-9]{2,4}$/i.test(n)) n += '.' + (EXT_OF[rec.type] || 'audio');
  if (n.length > 90) { const ext = n.slice(n.lastIndexOf('.')); n = n.slice(0, 90 - ext.length) + ext; }
  return id + '__' + n;
}
async function readFolderJson(dir) {
  try {
    const fh = await dir.getFileHandle(BK_JSON);
    return JSON.parse(await (await fh.getFile()).text());
  } catch (e) { return null; }
}
async function writeFolder(dir) {
  const used = usedFileIds();
  const sons = await dir.getDirectoryHandle(BK_DIR, { create: true });
  const have = new Map();   // id -> nom du fichier déjà présent
  for await (const [name, h] of sons.entries()) {
    if (h.kind === 'file' && name.includes('__')) have.set(name.slice(0, name.indexOf('__')), name);
  }
  if (!bkMeta.size) {        // première écriture depuis l'ouverture : on reprend les noms du .json existant
    const prev = await readFolderJson(dir);
    if (prev && prev.files) for (const [id, f] of Object.entries(prev.files)) bkMeta.set(id, { name: f.name, type: f.type });
  }
  const files = {};
  const todo = [...used].filter(id => !have.has(id) || !bkMeta.has(id));
  let k = 0;
  for (const id of used) {
    let name = have.get(id);
    if (!name || !bkMeta.has(id)) {
      const rec = await getFile(id);
      if (!rec) continue;
      bkMeta.set(id, { name: rec.name, type: rec.type });
      if (!name) {
        k++; bk.progress = todo.length > 1 ? ` (${k}/${todo.length})` : ''; bkUI();
        name = soundFileName(id, rec);
        const fh = await sons.getFileHandle(name, { create: true });
        const w = await fh.createWritable();
        await w.write(rec.data);
        await w.close();
        have.set(id, name);
      }
    }
    const m = bkMeta.get(id);
    files[id] = { name: m.name, type: m.type, path: BK_DIR + '/' + name };
  }
  bk.progress = '';
  const json = JSON.stringify({ app: 'cartouchier', version: 4, savedAt: new Date().toISOString(), state, files });
  const jh = await dir.getFileHandle(BK_JSON, { create: true });
  const w = await jh.createWritable();
  await w.write(new Blob([json], { type: 'application/json' }));
  await w.close();
  // sons qui ne servent plus (supprimés ou remplacés par une version éditée)
  for (const [id, name] of have) {
    if (used.has(id)) continue;
    try { await sons.removeEntry(name); } catch (e) { /* rien */ }
    bkMeta.delete(id);
  }
}
async function importFolder(dir) {
  const data = await readFolderJson(dir);
  if (!data) { toast(`Aucune sauvegarde (${BK_JSON}) dans ce dossier`); return false; }
  return importData(data, async f => {
    if (f.data != null) return b64ToAb(f.data);
    if (!f.path) return null;
    const parts = f.path.split('/');
    let d = dir;
    for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p);
    return (await (await d.getFileHandle(parts[parts.length - 1])).getFile()).arrayBuffer();
  });
}
async function bkInit() {
  if (!CAN_FS) { bkUI(); return; }
  try { bk.handle = (await DB.get('kv', 'backupHandle')) || null; } catch (e) { bk.handle = null; }
  if (bk.handle) {
    try { bk.perm = await bk.handle.queryPermission({ mode: 'readwrite' }); } catch (e) { bk.perm = 'prompt'; }
  }
  bkUI();
}
function scheduleBackup() {
  if (!bk.handle) return;
  bk.dirty = true;
  clearTimeout(bk.timer);
  bk.timer = setTimeout(writeBackup, 4000);
  bkUI();
}
async function writeBackup() {
  clearTimeout(bk.timer);
  if (!bk.handle) return;
  if (bk.writing) { bk.timer = setTimeout(writeBackup, 2000); return; }
  try { bk.perm = await bk.handle.queryPermission({ mode: 'readwrite' }); } catch (e) { bk.perm = 'prompt'; }
  if (bk.perm !== 'granted') { bkUI(); return; }
  bk.writing = true; bk.dirty = false; bkUI();
  try {
    if (isFolder()) await writeFolder(bk.handle);
    else {                    // ancien format : un seul fichier .json
      const blob = await buildBackupBlob();
      const w = await bk.handle.createWritable();
      await w.write(blob);
      await w.close();
    }
    bk.last = Date.now(); bk.error = '';
  } catch (e) {
    console.warn(e);
    bk.error = e.message || 'erreur';
    bk.dirty = true;
  }
  bk.writing = false; bk.progress = '';
  bkUI();
}
async function bkAuthorize() {
  if (!bk.handle) return;
  try { bk.perm = await bk.handle.requestPermission({ mode: 'readwrite' }); } catch (e) { /* refusé */ }
  if (bk.perm === 'granted') { bk.dirty = true; await writeBackup(); }
  else toast('Accès à la sauvegarde refusé');
  bkUI();
}
async function bkSetHandle(h) {
  bk.handle = h; bk.perm = 'granted';
  bkMeta.clear();
  try { await DB.put('kv', 'backupHandle', h); } catch (e) { toast('Le navigateur ne peut pas retenir ce dossier : à refaire à la prochaine ouverture'); }
}
async function pickFolder() {
  const h = await window.showDirectoryPicker({ id: 'cartouchier-sauvegarde', mode: 'readwrite' });
  if ((await h.queryPermission({ mode: 'readwrite' })) !== 'granted' &&
      (await h.requestPermission({ mode: 'readwrite' })) !== 'granted') throw new Error('refus');
  return h;
}
async function bkChoose() {
  try {
    const h = await pickFolder();
    if (await readFolderJson(h)) {
      toast('Ce dossier contient déjà une sauvegarde : utilisez « Reprendre une sauvegarde existante », ou choisissez un dossier vide');
      return;
    }
    await bkSetHandle(h);
    bk.dirty = true;
    toast(`Sauvegarde permanente dans le dossier « ${h.name} » : copie des sons…`);
    await writeBackup();
    if (!bk.error) toast(`Sauvegarde permanente : dossier « ${h.name} »`);
  } catch (e) { if (e.name !== 'AbortError') toast('Impossible d’utiliser ce dossier'); }
  bkUI();
}
async function bkOpenExisting() {
  try {
    const h = await pickFolder();
    if (!(await importFolder(h))) return;
    await bkSetHandle(h);
    bk.dirty = true;
    await writeBackup();
    toast(`Sauvegarde permanente : dossier « ${h.name} »`);
  } catch (e) { if (e.name !== 'AbortError') toast('Impossible d’utiliser ce dossier'); }
  bkUI();
}
async function bkRestore() {
  if (!bk.handle) return;
  try {
    if ((await bk.handle.requestPermission({ mode: 'read' })) !== 'granted') return;
    if (isFolder()) { bkMeta.clear(); await importFolder(bk.handle); }
    else await importFile(await bk.handle.getFile());
  } catch (e) { toast('Lecture de la sauvegarde impossible'); }
}
function bkStop() {
  bk.handle = null; bk.dirty = false; clearTimeout(bk.timer);
  bkMeta.clear();
  DB.del('kv', 'backupHandle').catch(() => {});
  bkUI();
}
const hhmm = t => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
function bkUI() {
  const st = $('#bkStat');
  const has = !!bk.handle;
  const name = has ? bk.handle.name : '';
  let txt = '', cls = '';
  if (has) {
    if (bk.perm !== 'granted') { txt = `Sauvegarde « ${name} » en pause : cliquer pour autoriser`; cls = 'warn'; }
    else if (bk.writing) txt = 'Sauvegarde…' + bk.progress;
    else if (bk.error) { txt = `Échec de la sauvegarde : cliquer pour réessayer`; cls = 'warn'; }
    else if (bk.dirty) txt = 'Modifications en attente de sauvegarde…';
    else if (bk.last) txt = `Sauvegardé dans « ${name} » à ${hhmm(bk.last)}`;
    else txt = `Sauvegarde : « ${name} »`;
  }
  st.hidden = !has;
  st.textContent = txt;
  st.className = 'bk-stat ' + cls;
  updateStatus();
  // préférences
  if (!$('#bkFile')) return;
  $('#bkFile').textContent = has ? (isFolder() ? '📁 ' + name : name + ' (ancien format : un seul fichier)') : 'aucun';
  $('#bkAuth').hidden = !has || bk.perm === 'granted';
  $('#bkNow').hidden = !has || bk.perm !== 'granted';
  $('#bkRestore').hidden = !has;
  $('#bkStop').hidden = !has;
  $('#bkChoose').hidden = !CAN_FS;
  $('#bkOpen').hidden = !CAN_FS;
  $('#bkHint').textContent = !CAN_FS
    ? 'La sauvegarde permanente dans un dossier n’est possible que dans Chrome ou Edge. Ici, utilisez « Exporter tout » régulièrement.'
    : !has ? 'Choisissez un dossier vide (par exemple dans iCloud Drive ou sur une clé USB). Le Cartouchier y range cartouchier.json (sets, réglages, notes) et un sous-dossier « sons » avec les fichiers audio tels quels. Ensuite, chaque modification y est sauvegardée automatiquement.'
      : bk.perm !== 'granted' ? 'Le navigateur demande de réautoriser l’accès à chaque ouverture. Choisissez « Autoriser à chaque visite » pour ne plus avoir à le faire.'
        : !isFolder() ? 'Ancien format : tout est réécrit dans un seul gros fichier à chaque modification. Cliquez « Choisir un dossier… » pour passer au format dossier (les sons ne sont alors écrits qu’une fois).'
          : `Sauvegarde automatique activée${bk.last ? ' · dernière : ' + hhmm(bk.last) : ''}. Seuls les sons nouveaux ou modifiés sont écrits.`;
}
function bindBackup() {
  $('#bkChoose').addEventListener('click', bkChoose);
  armed($('#bkOpen'), 'Confirmer : remplace le contenu actuel', bkOpenExisting);
  $('#bkAuth').addEventListener('click', bkAuthorize);
  $('#bkNow').addEventListener('click', () => { bk.dirty = true; writeBackup(); });
  armed($('#bkRestore'), 'Confirmer : remplace le contenu actuel', bkRestore);
  armed($('#bkStop'), 'Confirmer', bkStop);
  $('#bkStat').addEventListener('click', () => {
    if (!bk.handle) return;
    if (bk.perm !== 'granted') bkAuthorize();
    else { bk.dirty = true; writeBackup(); }
  });
  bkInit();
}

// ---------- Thèmes ----------
// Réglages des thèmes, classés par zone de l'écran
const THEME_GROUPS = [
  { title: 'Fenêtre', items: [
    ['bg', 'Fond de la fenêtre et de la grille'], ['panel', 'Barre du haut et panneaux latéraux'],
    ['panel2', 'Boutons et onglets'], ['line', 'Contours et séparations'], ['accent', 'Sélection et boutons actifs'] ] },
  { title: 'Textes', items: [
    ['ink', 'Texte principal'], ['mute', 'Texte secondaire (légendes, aides)'], ['field', 'Fond des champs de saisie'] ] },
  { title: 'Zone « En cours » et formes d’onde', items: [
    ['well', 'Fond de la zone En cours et des ondes'], ['pill-base', 'Fond des pastilles de lecture'],
    ['green', 'Décompte pendant la lecture'], ['red', 'Décompte près de la fin'], ['amber', 'Son en fondu de sortie'] ] },
  { title: 'Cartouches', items: [
    ['tile-base', 'Fond des cartouches'], ['mix', 'Intensité de la couleur des cartouches', 'range'] ] },
  { title: 'Raccourcis sur les cartouches', items: [
    ['keyStyle', 'Style', 'select', [['frame', 'Encadré'], ['solid', 'Pastille pleine'], ['text', 'Texte seul'], ['none', 'Masqué']]],
    ['keySize', 'Taille', 'select', [['s', 'Petite'], ['m', 'Moyenne'], ['l', 'Grande']]],
    ['key-ink', 'Couleur du raccourci'], ['key-bg', 'Fond du raccourci'] ] },
];
const THEME_KEYS = THEME_GROUPS.flatMap(g => g.items).filter(x => !x[2]).map(x => [x[0], x[1]]);
const THEME_DEFAULTS = { 'key-ink': '#ffffff', 'key-bg': '#000000', keyStyle: 'frame', keySize: 'm' };
const THEMES = {
  studio:    { name: 'Studio (par défaut)', scheme: 'dark', mix: 30, v: { bg: '#121316', panel: '#1b1d22', panel2: '#24272e', line: '#2f333b', ink: '#eceef2', mute: '#9aa0ab', field: '#0f1013', well: '#0b0c0e', 'tile-base': '#17181c', 'pill-base': '#101114', accent: '#3e8bff', green: '#46d17a', red: '#e5484d', amber: '#f5a524' } },
  nuit:      { name: 'Nuit noire', scheme: 'dark', mix: 28, v: { bg: '#000000', panel: '#0b0b0d', panel2: '#17171a', line: '#26262b', ink: '#f5f5f7', mute: '#8d8d96', field: '#0b0b0d', well: '#000000', 'tile-base': '#0a0a0b', 'pill-base': '#050506', accent: '#5b8cff', green: '#3ee07a', red: '#ff4d4f', amber: '#ffb020' } },
  ardoise:   { name: 'Ardoise bleue', scheme: 'dark', mix: 34, v: { bg: '#1a2230', panel: '#212b3b', panel2: '#2a3648', line: '#36445a', ink: '#e8eef7', mute: '#9fb0c6', field: '#151c28', well: '#111824', 'tile-base': '#1a2230', 'pill-base': '#141b27', accent: '#4fa3ff', green: '#5ee6a0', red: '#ff6b6b', amber: '#ffc552' } },
  console:   { name: 'Console vintage', scheme: 'dark', mix: 32, v: { bg: '#14120e', panel: '#1d1a14', panel2: '#28241b', line: '#3a3426', ink: '#f3ead6', mute: '#b3a68a', field: '#100e0a', well: '#0d0b08', 'tile-base': '#1a1712', 'pill-base': '#120f0b', accent: '#e0a43a', green: '#9be15d', red: '#ff5a3c', amber: '#ffbf47' } },
  contraste: { name: 'Contraste élevé', scheme: 'dark', mix: 48, v: { bg: '#000000', panel: '#000000', panel2: '#141414', line: '#8a8a8a', ink: '#ffffff', mute: '#dcdcdc', field: '#000000', well: '#000000', 'tile-base': '#000000', 'pill-base': '#000000', accent: '#00a2ff', green: '#00ff6a', red: '#ff3b3b', amber: '#ffd000' } },
  clair:     { name: 'Clair (jour)', scheme: 'light', mix: 72, v: { bg: '#e9ecf0', panel: '#ffffff', panel2: '#f1f3f6', line: '#d2d7de', ink: '#15181d', mute: '#5b6470', field: '#ffffff', well: '#1b1e24', 'tile-base': '#2a2d33', 'pill-base': '#101114', accent: '#1f6feb', green: '#46d17a', red: '#ff5a5f', amber: '#f5a524' } },
};
function currentThemeVars() {
  const t = state.theme || {};
  if (t.vars) return t.vars;
  const custom = (state.themes || []).find(x => x.id === t.base);
  if (custom) return custom.vars;
  const p = THEMES[t.base] || THEMES.studio;
  return Object.assign({ scheme: p.scheme, mix: p.mix }, p.v);
}
function applyTheme() {
  const v = currentThemeVars();
  const root = document.documentElement.style;
  for (const [k] of THEME_KEYS) {
    const val = v[k] || THEME_DEFAULTS[k];
    if (val) root.setProperty('--' + k, val); else root.removeProperty('--' + k);
  }
  document.documentElement.dataset.keystyle = v.keyStyle || THEME_DEFAULTS.keyStyle;
  document.documentElement.dataset.keysize = v.keySize || THEME_DEFAULTS.keySize;
  root.setProperty('--tile-mix', (v.mix || 30) + '%');
  root.setProperty('--scheme', v.scheme || 'dark');
  const m = document.querySelector('meta[name=theme-color]');
  if (m) m.content = v.panel || '#121316';
  try { redrawTileWaves(); } catch (e) { /* pas encore prêt */ }
}
const themePreview = v => ['bg', 'panel', 'accent', 'green', 'red'].map(k => `<i style="background:${esc(v[k] || '#000')}"></i>`).join('');
function fillThemeUI() {
  const sel = $('#themeSel');
  const t = state.theme || {};
  const opts = Object.entries(THEMES).map(([id, p]) => `<option value="${id}">${esc(p.name)}</option>`);
  if ((state.themes || []).length) {
    opts.push('<optgroup label="Mes thèmes">' + state.themes.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('') + '</optgroup>');
  }
  if (t.vars) opts.unshift('<option value="__custom">Personnalisé (non enregistré)</option>');
  sel.innerHTML = opts.join('');
  sel.value = t.vars ? '__custom' : t.base;
  const v = currentThemeVars();
  $('#themePrev').innerHTML = themePreview(v);
  const val = k => v[k] != null ? v[k] : THEME_DEFAULTS[k];
  $('#themeVars').innerHTML = THEME_GROUPS.map(g => `<fieldset class="tg"><legend>${esc(g.title)}</legend>` +
    g.items.map(([k, l, type, opts]) => {
      if (type === 'range') return `<label class="tg-wide">${esc(l)} <input type="range" data-k="${k}" min="15" max="90" step="1" value="${esc(val(k) || 30)}"><output>${esc(val(k) || 30)} %</output></label>`;
      if (type === 'select') return `<label>${esc(l)} <select data-k="${k}">${opts.map(([o, ol]) => `<option value="${o}"${val(k) === o ? ' selected' : ''}>${esc(ol)}</option>`).join('')}</select></label>`;
      return `<label><input type="color" data-k="${k}" value="${esc(val(k) || '#000000')}">${esc(l)}</label>`;
    }).join('') + '</fieldset>').join('');
  const saved = !t.vars && (state.themes || []).find(x => x.id === t.base);
  $('#themeDel').hidden = !saved;
  if (!$('#themeName').value && saved) $('#themeName').value = saved.name;
  $('#themeHint').textContent = t.vars
    ? 'Thème modifié : donnez-lui un nom et enregistrez-le pour le retrouver dans la liste.'
    : saved ? 'Thème enregistré. Modifiez une couleur puis réenregistrez sous le même nom pour le mettre à jour.'
      : 'Choisissez un thème proposé, ou modifiez les couleurs pour créer le vôtre.';
}
function editThemeVar(k, val) {
  const v = Object.assign({}, currentThemeVars());
  v[k] = val;
  state.theme = { base: (state.theme || {}).base || 'studio', vars: v };
  applyTheme(); save();
}
function bindTheme() {
  $('#themeSel').addEventListener('change', e => {
    if (e.target.value === '__custom') return;
    state.theme = { base: e.target.value, vars: null };
    $('#themeName').value = '';
    applyTheme(); fillThemeUI(); save();
  });
  $('#themeVars').addEventListener('input', e => {
    const k = e.target.dataset.k;
    if (!k) return;
    if (k === 'mix') { editThemeVar('mix', +e.target.value); e.target.nextElementSibling.textContent = e.target.value + ' %'; }
    else editThemeVar(k, e.target.value);
    $('#themePrev').innerHTML = themePreview(currentThemeVars());
  });
  $('#themeVars').addEventListener('change', () => fillThemeUI());
  $('#themeSave').addEventListener('click', () => {
    const name = $('#themeName').value.trim();
    if (!name) { toast('Donnez un nom au thème'); $('#themeName').focus(); return; }
    const vars = Object.assign({}, currentThemeVars());
    state.themes = state.themes || [];
    let th = state.themes.find(x => x.name.toLowerCase() === name.toLowerCase());
    if (th) th.vars = vars;
    else { th = { id: 'u-' + uid(), name, vars }; state.themes.push(th); }
    state.theme = { base: th.id, vars: null };
    save(); fillThemeUI();
    toast(`Thème « ${name} » enregistré`);
  });
  armed($('#themeDel'), 'Confirmer', () => {
    const id = (state.theme || {}).base;
    state.themes = (state.themes || []).filter(x => x.id !== id);
    state.theme = { base: 'studio', vars: null };
    $('#themeName').value = '';
    applyTheme(); fillThemeUI(); save();
  });
  $('#endWarn').addEventListener('input', e => { state.endWarn = clamp(+e.target.value || 0, 0, 120); save(); });
}

// ---------- Infobulles (rapides, à la place de celles du système) ----------
function bindTips() {
  if (window.matchMedia && matchMedia('(hover: none)').matches) return;
  const tip = document.createElement('div');
  tip.className = 'tip';
  tip.setAttribute('role', 'tooltip');
  let timer = null, target = null, lastHide = 0;
  // Délai d'apparition : 600 ms ; si une infobulle vient d'être affichée, les suivantes
  // apparaissent plus vite quand on passe d'un bouton à l'autre (comme celles du système).
  const DELAY = 600, WARM_DELAY = 150, WARM_WINDOW = 800;
  const hide = () => {
    if (tip.classList.contains('show')) lastHide = performance.now();
    clearTimeout(timer); timer = null; target = null; tip.classList.remove('show');
  };
  const show = el => {
    if (!el.isConnected || !el.dataset.tip) return;
    (el.closest('dialog') || document.body).appendChild(tip);
    tip.textContent = el.dataset.tip;
    tip.classList.add('show');
    const r = el.getBoundingClientRect(), tr = tip.getBoundingClientRect();
    let x = r.left + r.width / 2 - tr.width / 2;
    x = clamp(x, 6, window.innerWidth - tr.width - 6);
    let y = r.bottom + 8;
    if (y + tr.height > window.innerHeight - 6) y = r.top - tr.height - 8;
    tip.style.left = x + 'px';
    tip.style.top = Math.max(6, y) + 'px';
  };
  document.addEventListener('mouseover', e => {
    const el = e.target.closest && e.target.closest('[title], [data-tip]');
    if (el === target) return;
    hide();
    if (!el || document.body.classList.contains('dragging')) return;
    if (el.hasAttribute('title')) {
      const v = el.getAttribute('title');
      el.removeAttribute('title');
      if (!v) { delete el.dataset.tip; return; }
      el.dataset.tip = v;
    }
    target = el;
    timer = setTimeout(() => show(el), performance.now() - lastHide < WARM_WINDOW ? WARM_DELAY : DELAY);
  });
  document.addEventListener('mouseout', e => { if (target && !target.contains(e.relatedTarget)) hide(); });
  for (const ev of ['pointerdown', 'keydown', 'wheel']) document.addEventListener(ev, hide, true);
  window.addEventListener('blur', hide);
}

// ---------- Démarrage ----------
const APP_VERSION = '26';
function bootError(msg) {
  console.error(msg);
  let b = document.getElementById('bootErr');
  if (!b) {
    b = document.createElement('div');
    b.id = 'bootErr';
    b.className = 'boot-err';
    document.body.appendChild(b);
  }
  b.innerHTML = '<b>Le Cartouchier n’a pas pu démarrer complètement.</b> ' + esc(msg) +
    '<br>Essayez de recharger avec ⌘ + Maj + R. Si le problème reste, redéposez tous les fichiers du zip complet sur GitHub.';
}
window.addEventListener('error', e => bootError(`Erreur : ${e.message} (${(e.filename || '').split('/').pop()}:${e.lineno})`));
async function init() {
  const htmlV = (document.querySelector('meta[name=app-version]') || {}).content;
  if (htmlV !== APP_VERSION) {
    bootError(`Fichiers de versions différentes (page ${htmlV || 'ancienne'}, script ${APP_VERSION}) : un fichier n’a pas été mis à jour sur GitHub, ou le navigateur a gardé une ancienne copie.`);
  }
  try {
    const saved = await DB.get('kv', 'state');
    if (saved && saved.sets && saved.sets.length) state = normalize(saved);
  } catch (e) { console.warn(e); persist = false; }
  if (window.innerWidth < 980) { state.ui.left = false; state.ui.right = false; }
  // Chaque étape est protégée : une erreur n'empêche pas d'afficher la grille
  try {
    if (navigator.keyboard && navigator.keyboard.getLayoutMap) {
      navigator.keyboard.getLayoutMap().then(m => { layoutMap = m; renderGrid(); fillEditor(); }).catch(() => {});
    }
  } catch (e) { /* rien */ }
  const steps = [applyTheme, initAudio, bindUI, bindEditor, bindSetPanel, bindMenu, bindGrip, bindTips, bindTheme, bindBackup, bindColorPicker, syncMaster,
    applyPanels, applyOnairH, render, fillEditor, renderPills, updateStatus];
  for (const f of steps) {
    try { f(); } catch (e) { bootError(`Étape « ${f.name} » : ${e.message}`); }
  }
  requestAnimationFrame(frame);
  preload();
  if (!window.__INLINE__ && 'serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}
init();
}
