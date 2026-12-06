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
// view : 'grid' (cartouchier) ou 'list' (liste de lecture)
// playMode : 'queued' (on lance chaque son) ou 'continuous' (enchaînement) · xfade : fondu enchaîné de la liste
// cursor : son en cours ou prochain son · played : sons déjà joués
function newSet(name) { return { id: uid(), name, cols: 10, rows: 8, tiles: [], view: 'grid', playMode: 'queued', xfade: 0, cursor: null, played: [] }; }
function defaultComp() { return Object.assign({ on: false, preset: 'voice' }, COMP_PRESETS.voice); }
// ---------- Effets (EQ, limiteur) : données ----------
// Bandes d'EQ : coupe-bas, plateau grave, 3 cloches, plateau aigu, coupe-haut
const EQ_TYPES = [
  ['highpass', 'Coupe-bas'], ['lowshelf', 'Plateau grave'], ['peaking', 'Cloche'],
  ['notch', 'Coupe-bande'], ['highshelf', 'Plateau aigu'], ['lowpass', 'Coupe-haut'],
];
const EQ_COLORS = ['#ff6b6b', '#ffa94d', '#ffd43b', '#69db7c', '#38d9a9', '#4dabf7', '#b197fc'];
const EQ_FLAT = [
  { on: false, type: 'highpass', freq: 80, gain: 0, q: 0.71, slope: 12 },
  { on: true, type: 'lowshelf', freq: 120, gain: 0, q: 0.71 },
  { on: true, type: 'peaking', freq: 400, gain: 0, q: 1 },
  { on: true, type: 'peaking', freq: 1500, gain: 0, q: 1 },
  { on: true, type: 'peaking', freq: 4000, gain: 0, q: 1 },
  { on: true, type: 'highshelf', freq: 9000, gain: 0, q: 0.71 },
  { on: false, type: 'lowpass', freq: 16000, gain: 0, q: 0.71, slope: 12 },
];
// Préréglages d'EQ : modifications par rapport à l'EQ plat (indice de bande -> réglages)
const EQ_PRESETS = {
  flat:     { name: 'Plat', b: {} },
  voice:    { name: 'Voix parlée', b: { 0: { on: true, freq: 90, slope: 24 }, 2: { freq: 300, gain: -2.5, q: 1.2 }, 4: { freq: 3500, gain: 3, q: 0.9 }, 5: { freq: 10000, gain: 2 } } },
  warm:     { name: 'Voix chaude', b: { 0: { on: true, freq: 70 }, 1: { freq: 150, gain: 2.5 }, 3: { freq: 2500, gain: -1.5, q: 1.4 }, 5: { freq: 9000, gain: -1.5 } } },
  presence: { name: 'Présence / clarté', b: { 0: { on: true, freq: 100 }, 2: { freq: 250, gain: -3, q: 1 }, 4: { freq: 5000, gain: 4, q: 0.8 }, 5: { freq: 12000, gain: 3 } } },
  phone:    { name: 'Téléphone', b: { 0: { on: true, freq: 300, slope: 24 }, 3: { freq: 1500, gain: 4, q: 0.8 }, 6: { on: true, freq: 3400, slope: 24 } } },
  mud:      { name: 'Enlever le grave boueux', b: { 0: { on: true, freq: 80 }, 2: { freq: 220, gain: -4, q: 1.3 }, 3: { freq: 500, gain: -2, q: 1.4 } } },
  bed:      { name: 'Tapis sous la voix', b: { 0: { on: true, freq: 60 }, 3: { freq: 2000, gain: -5, q: 0.7 }, 4: { freq: 4000, gain: -3, q: 0.8 } } },
};
function eqPreset(key) {
  const p = EQ_PRESETS[key] || EQ_PRESETS.flat;
  return EQ_FLAT.map((b, i) => Object.assign({}, b, p.b[i] || {}));
}
function defaultEq() { return { on: false, preset: 'flat', bands: eqPreset('flat') }; }
function defaultLim() { return { on: false, ceiling: -1, drive: 0, release: 100 }; }
function defaultFx() { return { order: ['eq', 'comp'], eq: defaultEq(), lim: defaultLim() }; }
function normFx(f) {
  f = f || {};
  const out = defaultFx();
  if (Array.isArray(f.order) && f.order.length === 2 && f.order.includes('eq') && f.order.includes('comp')) out.order = f.order.slice();
  if (f.eq) {
    out.eq.on = !!f.eq.on; out.eq.preset = f.eq.preset || '';
    if (Array.isArray(f.eq.bands)) out.eq.bands = EQ_FLAT.map((b, i) => Object.assign({}, b, f.eq.bands[i] || {}));
  }
  if (f.lim) Object.assign(out.lim, f.lim);
  return out;
}
// Préréglages de chaîne complète (EQ + compression + limiteur)
const FX_PRESETS = {
  none:   { name: 'Aucun effet', eq: null, comp: null, lim: null },
  voice:  { name: 'Voix parlée', eq: 'voice', comp: 'voice', lim: -1 },
  phone:  { name: 'Voix téléphone', eq: 'phone', comp: 'radio', lim: -1 },
  jingle: { name: 'Jingle percutant', eq: 'presence', comp: 'radio', lim: -0.5 },
  bed:    { name: 'Tapis musical (sous la voix)', eq: 'bed', comp: 'light', lim: -3 },
};
function newTile(slot, cols) {
  return {
    id: uid(), name: '', color: COLORS[7],
    fileId: null, fileName: '', duration: 0, history: [], notes: '',
    volDb: 0, normDb: 0, loop: false, solo: false, hold: false, mode: 'toggle',
    stopMode: 'cut', fadeIn: 0, fadeOut: 1.5, fadeAtEnd: false,
    trimStart: 0, trimEnd: 0, key: defaultKey(slot, cols),
    comp: defaultComp(), fx: defaultFx(),
  };
}
const MAX_COLS = 16, MAX_ROWS = 16;
// Horloge : affichage, mode de réglage, écarts (ms) par rapport à l'horloge de l'appareil
function defaultClock() { return { show: true, frame: true, mode: 'auto', netOffset: 0, netAcc: null, netAt: 0, manOffset: 0 }; }
let state = {
  sets: [newSet('Set 1')], current: 0, masterDb: 0, cueDb: 0, fadeAll: 2, xfade: 0, endWarn: 10, theme: { base: 'studio', vars: null }, themes: [], customColors: [],
  fxPresets: [], skipSilence: false, silenceDb: -50, clock: defaultClock(),
  outputId: '', cueOutputId: '', ui: { left: true, right: true, edTab: 'play', onairH: 76, lsTarget: 'cue', fxMod: 'eq' },
};
function normalize(s) {
  const out = Object.assign({ current: 0, masterDb: 0, cueDb: 0, fadeAll: 2, xfade: 0, endWarn: 10, theme: { base: 'studio', vars: null }, themes: [], fxPresets: [], skipSilence: false, silenceDb: -50, outputId: '', cueOutputId: '' }, s);
  out.clock = Object.assign(defaultClock(), s.clock || {});
  out.ui = Object.assign({ left: true, right: true, edTab: 'play', onairH: 76, lsTarget: 'cue', fxMod: 'eq' }, s.ui || {});
  if (!Array.isArray(out.fxPresets)) out.fxPresets = [];
  out.shortcuts = normalizeShortcuts(s.shortcuts);
  out.sets = (s.sets || []).map(set => {
    const ns = Object.assign(newSet(set.name || 'Set'), set);
    ns.tiles = (set.tiles || []).map((t, i) => {
      if (!t) return null;
      const nt = Object.assign(newTile(i, ns.cols), t);
      nt.comp = Object.assign(defaultComp(), t.comp || {});
      nt.fx = normFx(t.fx);
      nt.history = Array.isArray(t.history) ? t.history : [];
      nt.key = legacyKey(t.key);      // anciens raccourcis (lettre) -> position de touche
      if (!t.stopMode) {            // anciennes sauvegardes
        nt.stopMode = t.fadeOut > 0 ? 'fade' : 'cut';
        if (!(t.fadeOut > 0)) nt.fadeOut = 1.5;
      }
      return nt;
    });
    if (ns.view !== 'list') ns.view = 'grid';
    if (ns.playMode !== 'continuous') ns.playMode = 'queued';
    ns.xfade = clamp(+ns.xfade || 0, 0, 10);
    if (!Array.isArray(ns.played)) ns.played = [];
    if (typeof ns.cursor !== 'string') ns.cursor = null;
    return ns;
  });
  if (!out.sets.length) out.sets = [newSet('Set 1')];
  out.current = clamp(out.current | 0, 0, out.sets.length - 1);
  return out;
}
// Enregistrement de l'état dans le navigateur (IndexedDB), regroupé toutes les 250 ms.
// En cas d'échec : signalé dans la barre d'état et nouvel essai automatique.
let saveT = 0, saveRetryT = 0, saveErr = '', saving = false, saveAgain = false;
const saveListeners = new Set();   // (ok, conservé) après chaque enregistrement
function save() {
  clearTimeout(saveT);
  saveT = setTimeout(doSave, 250);
}
async function doSave() {
  clearTimeout(saveT); saveT = 0;
  clearTimeout(saveRetryT);
  if (saving) { saveAgain = true; return; }
  saving = true;
  let ok = true;
  if (persist) {
    try { await DB.put('kv', 'state', JSON.parse(JSON.stringify(state))); saveErr = ''; }
    catch (e) {
      console.warn(e); ok = false;
      saveErr = (e && (e.message || e.name)) || 'erreur inconnue';
      saveRetryT = setTimeout(doSave, 3000);
    }
  }
  saving = false;
  try { updateStatus(); } catch (e) { /* pas encore prêt */ }
  for (const f of saveListeners) { try { f(ok, persist); } catch (e) { console.warn(e); } }
  scheduleBackup();                          // le fichier de sauvegarde suit, même sans stockage navigateur
  if (saveAgain) { saveAgain = false; doSave(); }
}
// avant de quitter : enregistrer tout de suite ce qui attend
function flushSave() { if (saveT) doSave(); }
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
// Silence de début (option globale) : la lecture démarre à l'arrivée réelle du son.
// Le silence est détecté sur le fichier (premier échantillon au-dessus du seuil), avec 10 ms de marge.
const silCache = new WeakMap();
function leadSilence(buf, from) {
  const db = state.silenceDb != null ? state.silenceDb : -50, thr = Math.pow(10, db / 20);
  let m = silCache.get(buf);
  if (!m) silCache.set(buf, (m = new Map()));
  const k = from + '|' + db;
  if (m.has(k)) return m.get(k);
  const sr = buf.sampleRate, i0 = Math.max(0, Math.floor(from * sr));
  let hit = buf.length;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = i0; i < hit; i++) if (d[i] > thr || d[i] < -thr) { hit = i; break; }
  }
  const r = hit >= buf.length ? from : Math.max(from, hit / sr - 0.01);   // son entièrement silencieux : on ne saute rien
  m.set(k, r);
  return r;
}
// Début effectif de lecture : point de début, ou arrivée du son si l'option est active
function tileStart(t) {
  const s = t.trimStart || 0;
  if (!state.skipSilence) return s;
  const buf = buffers.get(t.fileId);
  if (!buf) return s;
  return clamp(leadSilence(buf, s), s, Math.max(s, tileEnd(t) - 0.05));
}
const tileLen = t => Math.max(0, tileEnd(t) - tileStart(t));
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
  for (const op of trash) for (const { tile } of op.items) {   // annulables avec ⌘Z
    if (tile.fileId) s.add(tile.fileId);
    for (const h of tile.history || []) s.add(h);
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
// Chaîne : source -> fondu -> [EQ] / [compresseur -> compensation] (ordre réglable)
//          -> volume -> [limiteur] -> sortie
// Le bouton « Comparer » (A/B) contourne tous les effets d'un son, le temps de l'écoute.
let abBypass = null;   // id du son dont les effets sont contournés
const fxOf = t => (t.fx || (t.fx = defaultFx()));
const fxActive = t => !!t && abBypass !== t.id;
function makeChain(t, c, dest) {
  const n = { ctx: c, fade: c.createGain(), vol: c.createGain(), out: c.createGain(), comp: null, makeup: null, eq: [], eqSig: '', lim: null };
  n.vol.gain.value = dbToGain((t.volDb || 0) + (t.normDb || 0));
  n.out.connect(dest);
  wireChain(n, t);
  return n;
}
// Nombre de filtres pour une bande (coupe-bas / coupe-haut 24 dB/oct : deux filtres en série)
const bandStages = b => ((b.type === 'highpass' || b.type === 'lowpass') && b.slope === 24 ? 2 : 1);
// Q des filtres coupe-bas / coupe-haut : Butterworth (en dB, comme l'attend Web Audio)
const BW_Q = { 12: [-3.01], 24: [-5.33, 2.32] };
function bandQ(b, i) {
  if (b.type === 'highpass' || b.type === 'lowpass') return BW_Q[b.slope === 24 ? 24 : 12][i];
  return b.q;
}
function setBandNodes(nodes, b, c, now) {
  const at = c.currentTime;
  const set = (p, v) => (now ? p.setValueAtTime(v, at) : p.setTargetAtTime(v, at, 0.015));
  nodes.forEach((f, i) => {
    if (f.type !== b.type) f.type = b.type;
    set(f.frequency, clamp(b.freq, 10, c.sampleRate / 2 - 100));
    set(f.gain, b.gain || 0);
    set(f.Q, bandQ(b, i));
  });
}
function wireChain(n, t) {
  const fx = fxOf(t), c = n.ctx, live = fxActive(t);
  const all = [n.fade, n.vol, ...n.eq.flatMap(e => e.nodes)];
  if (n.comp) all.push(n.comp, n.makeup);
  if (n.lim) all.push(n.lim.pre, n.lim.comp, n.lim.trim, n.lim.clip);
  for (const x of all) { try { x.disconnect(); } catch (e) { /* rien */ } }
  if (n.anIn) try { n.fade.connect(n.anIn); } catch (e) { /* rien */ }
  // EQ : on ne recrée les filtres que si la structure change (bandes actives, types, pentes)
  const bands = fx.eq.bands;
  const sig = bands.map(b => (b.on ? b.type + bandStages(b) : '-')).join();
  if (sig !== n.eqSig) {
    n.eq = bands.map((b, i) => (b.on ? { i, nodes: Array.from({ length: bandStages(b) }, () => c.createBiquadFilter()) } : null)).filter(Boolean);
    n.eqSig = sig;
  }
  n.eq.forEach(e => setBandNodes(e.nodes, bands[e.i], c, true));
  let cur = n.fade;
  const to = x => { cur.connect(x); cur = x; };
  for (const m of fx.order) {
    if (m === 'eq' && fx.eq.on && live) n.eq.forEach(e => e.nodes.forEach(to));
    if (m === 'comp' && t.comp && t.comp.on && live) {
      if (!n.comp) { n.comp = c.createDynamicsCompressor(); n.makeup = c.createGain(); }
      setCompParams(n, t, true);
      n.compIn = cur;
      if (n.anComp) cur.connect(n.anComp);
      to(n.comp); to(n.makeup);
    }
  }
  to(n.vol);
  if (fx.lim.on && live) {
    if (!n.lim) {
      n.lim = { pre: c.createGain(), comp: c.createDynamicsCompressor(), trim: c.createGain(), clip: c.createWaveShaper(), ceil: null };
      n.lim.clip.oversample = '4x';
    }
    setLimParams(n, t, true);
    to(n.lim.pre); to(n.lim.comp); to(n.lim.trim); to(n.lim.clip);
  }
  cur.connect(n.out);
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
// Limiteur : gain d'entrée -> compresseur rapide (ratio 20, avec anticipation de 6 ms)
// -> correction du gain automatique du compresseur Web Audio -> écrêteur de sécurité au plafond
function setLimParams(n, t, now) {
  if (!n.lim) return;
  const l = fxOf(t).lim, L = n.lim, at = n.ctx.currentTime;
  const set = (p, v) => (now ? p.setValueAtTime(v, at) : p.setTargetAtTime(v, at, 0.02));
  const ceil = clamp(l.ceiling, -24, 0);
  set(L.pre.gain, dbToGain(l.drive || 0));
  set(L.comp.threshold, ceil - 0.5);
  set(L.comp.knee, 0);
  set(L.comp.ratio, 20);
  set(L.comp.attack, 0.001);
  set(L.comp.release, clamp(l.release, 10, 1000) / 1000);
  // le compresseur Web Audio ajoute un gain de compensation : (1/gain à 0 dBFS)^0.6
  const full = (ceil - 0.5) * (1 - 1 / 20);
  set(L.trim.gain, Math.pow(10, (0.6 * full) / 20));
  if (L.ceil !== ceil) {
    const g = Math.pow(10, ceil / 20), N = 4097, curve = new Float32Array(N);
    for (let i = 0; i < N; i++) { const x = (i / (N - 1)) * 2 - 1; curve[i] = clamp(x, -g, g); }
    L.clip.curve = curve; L.ceil = ceil;
  }
}
function setFxParams(n, t) {
  const bands = fxOf(t).eq.bands;
  n.eq.forEach(e => setBandNodes(e.nodes, bands[e.i], n.ctx, false));
  setCompParams(n, t);
  setLimParams(n, t);
}
// Analyseurs pour le spectre (créés seulement quand l'onglet Effets les affiche)
// Niveau à l'entrée du compresseur (vue défilante)
function ensureCompTap(n) {
  if (n.anComp) return;
  n.anComp = n.ctx.createAnalyser(); n.anComp.fftSize = 2048;
  if (n.compIn) try { n.compIn.connect(n.anComp); } catch (e) { /* rien */ }
}
function ensureAnalysers(n) {
  if (n.anOut) return;
  const mk = () => { const a = n.ctx.createAnalyser(); a.fftSize = 8192; a.smoothingTimeConstant = 0.75; a.minDecibels = -110; a.maxDecibels = 0; return a; };
  n.anIn = mk(); n.anOut = mk();
  n.fade.connect(n.anIn); n.out.connect(n.anOut);
}
function chainsOf(id) {
  const out = [];
  const v = voices.get(id);
  if (v) out.push(v);
  if (preview && preview.tileId === id) out.push(preview);
  return out;
}
function disconnectChain(n) {
  const all = [n.src, n.fade, n.vol, n.out, n.comp, n.makeup, n.anIn, n.anOut, n.anComp, ...n.eq.flatMap(e => e.nodes)];
  if (n.lim) all.push(n.lim.pre, n.lim.comp, n.lim.trim, n.lim.clip);
  for (const x of all) if (x) { try { x.disconnect(); } catch (e) { /* rien */ } }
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
  const start = clamp(tileStart(t), 0, buf.duration);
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
  const start = clamp(tileStart(t), 0, buf.duration);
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
// Liste en mode continu : le son suivant suit la liste telle qu'elle est maintenant
// (sons ajoutés, insérés, déplacés ou supprimés pendant la lecture). Une file posée à la main est respectée.
function syncListQueues() {
  let changed = false;
  for (const v of voices.values()) {
    if (v.launched || v.loop || (!v.autoQ && v.queue.length)) continue;
    const ls = listSetOf(v.tileId);
    if (!ls || ls.playMode !== 'continuous') continue;
    const nx = nextInList(ls, v.tileId);
    const want = nx ? nx.id : null;
    if ((v.queue[0] || null) === want && v.queue.length <= 1) continue;
    v.queue = want ? [want] : [];
    v.autoQ = !!want;
    changed = true;
  }
  if (changed) renderPills();
}
function tickQueues() {
  syncListQueues();
  const list = [...voices.values()];
  const now = ctx.currentTime;
  for (const v of list) {
    try { tickVoice(v, now); } catch (e) { console.error(e); }
  }
}
function tickVoice(v, now) {
  {
    if (v.loop || v.launched || !v.queue.length) return;
    const endAt = v.startTime + (v.end - v.offset);
    const next = tileById(v.queue[0]);
    let xf = Math.max(0, v.xfade != null ? v.xfade : (+state.xfade || 0));
    if (xf > 0 && next) xf = Math.min(xf, (v.end - v.offset) / 2, Math.max(0.05, tileLen(next) / 2));
    const startAt = endAt - xf;
    if (startAt - now >= 0.15) return;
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
function redrawTileWaves(delay) {
  clearTimeout(wfT);
  wfT = setTimeout(() => {
    const s = curSet();
    tileEls.forEach((el, i) => { const t = s.tiles[i]; if (t && el._wf) drawTileWave(el, t); });
    if (edTile()) { drawWave(); drawLsWave(); }
  }, typeof delay === 'number' ? delay : 60);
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
// En haut : uniquement le nom du set affiché (la liste complète est dans le panneau de gauche)
const LIST_ICO = '<svg class="tab-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>';
function renderTabs() {
  const s = curSet();
  $('#setTitleName').innerHTML = (isList(s) ? LIST_ICO : '') + esc(s.name);
  $('#setTitle').classList.toggle('live', setIsLive(s));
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
  updateTotal(true);
  grid.classList.toggle('list', isList(s));
  if (isList(s)) {
    lay.key = ''; clearTimeout(lay.animT); lay.animT = 0;
    grid.classList.remove('anim', 'drag-layout', 'dense', 'xdense');
    grid.style.removeProperty('grid-template-columns');
    grid.style.removeProperty('grid-template-rows');
    renderList();
    return;
  }
  const n = cellCount(s);
  grid.style.setProperty('--cols', s.cols);
  grid.style.setProperty('--rows', s.rows);
  grid.innerHTML = '';
  tileEls = [];
  for (let i = 0; i < n; i++) {
    const el = document.createElement('div');
    el.className = 'tile';
    el.dataset.i = i;
    el.style.gridArea = `${Math.floor(i / s.cols) + 1} / ${(i % s.cols) + 1}`;   // place fixe : masquer une case ne décale pas les autres
    grid.appendChild(el);
    tileEls[i] = el;
  }
  lay.key = '';                                     // grille neuve : pas d'animation
  clearTimeout(lay.animT); lay.animT = 0; grid.classList.remove('anim');
  layoutBusy = true;
  for (let i = 0; i < tileEls.length; i++) renderTile(i);
  layoutBusy = false;
  layoutGrid();
}
// ---------- Grille adaptative (comportement calqué sur Farrago) ----------
// • Au repos : la grille affiche le rectangle qui va de la première case jusqu'à la dernière
//   colonne et la dernière ligne occupées ; les cartouches remplissent toute la place.
// • Pendant un glisser (cartouches ou fichiers) : la grille garde sa taille et laisse dépasser
//   une colonne et une ligne vides en bordure ; survoler cette bordure agrandit la grille d'un cran
//   (en continu si on y reste, au rythme d'un cran toutes les GROW_MS) ; revenir vers l'intérieur
//   la fait rétrécir après un court délai. Au dépôt, elle revient au rectangle occupé.
// • Mode édition : toute la grille.
// Le nombre de pistes CSS est toujours celui du set (colonnes/lignes masquées = largeur 0),
// ce qui permet au navigateur d'animer en douceur chaque changement de taille.
let layoutBusy = false, layoutQueued = false;
const GROW_MS = 280, SHRINK_MS = 320, PEEK = 0.4, ANIM_MS = 230, MAX_FIT = 3;
const TILE_MIN_W = 44, TILE_MIN_H = 28;
const lay = {
  ext: null,          // { c, r } : dernière colonne / ligne dimensionnées (indices inclus)
  base: null,         // étendue au début du glisser
  hover: -1,          // case survolée pendant le glisser
  lastGrow: 0, shrinkAt: 0, timer: 0,
  key: '', cell: null, // dernière disposition appliquée
};
const isDragging = () => document.body.classList.contains('dragging') || document.body.classList.contains('filedrag');
function scheduleLayout() {
  if (layoutQueued) return;
  layoutQueued = true;
  requestAnimationFrame(() => { layoutQueued = false; layoutGrid(); });
}
function relayoutAt(t) {            // relance la mise en page plus tard (croissance continue, rétrécissement différé)
  clearTimeout(lay.timer);
  lay.timer = setTimeout(scheduleLayout, Math.max(16, t - performance.now()));
}
// rectangle occupé (depuis la case 0) d'une liste de cartouches ; null si vide
function occupied(arr, s) {
  let c = -1, r = -1;
  const n = cellCount(s);
  for (let i = 0; i < n; i++) if (arr[i]) { c = Math.max(c, i % s.cols); r = Math.max(r, Math.floor(i / s.cols)); }
  return c < 0 ? null : { c, r };
}
function restExtent(s) {
  if (editing) return { c: s.cols - 1, r: s.rows - 1 };
  return occupied(s.tiles, s) || { c: s.cols - 1, r: s.rows - 1 };   // set vide : toute la grille
}
// Pendant un glisser : croissance immédiate (limitée en cadence), rétrécissement avec hystérésis
function dragExtent(s) {
  const now = performance.now();
  const cur = lay.ext || lay.base || restExtent(s);
  const base = lay.base || cur;
  const arr = dragView ? dragView.arr : s.tiles;
  const occ = occupied(arr, s) || { c: 0, r: 0 };
  const h = lay.hover >= 0 && lay.hover < cellCount(s) ? { c: lay.hover % s.cols, r: Math.floor(lay.hover / s.cols) } : null;
  const out = { c: cur.c, r: cur.r };
  let pending = 0;
  for (const ax of ['c', 'r']) {
    const max = (ax === 'c' ? s.cols : s.rows) - 1;
    const target = Math.min(max, Math.max(base[ax], occ[ax], h ? h[ax] : 0));
    if (target > cur[ax]) {
      lay.shrinkAt = 0;
      if (now - lay.lastGrow >= GROW_MS) { out[ax] = target; lay.lastGrow = now; }
      else pending = pending || lay.lastGrow + GROW_MS;
    } else if (target < cur[ax]) {
      // on ne rétrécit que si le pointeur est revenu à au moins deux crans du bord, et après un délai
      const keep = Math.min(max, Math.max(target, h ? h[ax] + 1 : target));
      if (keep < cur[ax]) {
        if (!lay.shrinkAt) lay.shrinkAt = now + SHRINK_MS;
        if (now >= lay.shrinkAt) out[ax] = keep;
        else pending = pending || lay.shrinkAt;
      }
    }
  }
  if (out.c !== cur.c || out.r !== cur.r) lay.shrinkAt = 0;
  if (pending) relayoutAt(pending);
  return out;
}
// appelée quand le pointeur survole une autre case pendant un glisser
function setDragHover(i) {
  if (i === lay.hover) return;
  lay.hover = i;
  scheduleLayout();
}
function beginDragLayout() {
  lay.base = lay.ext || restExtent(curSet());
  lay.hover = -1; lay.lastGrow = 0; lay.shrinkAt = 0;
}
function endDragLayout() {
  lay.base = null; lay.hover = -1; lay.shrinkAt = 0;
  clearTimeout(lay.timer);
}
function cssPx(cs, name, fallback) {
  const v = parseFloat(cs.getPropertyValue(name));
  return Number.isFinite(v) ? v : fallback;
}
function layoutGrid() {
  if (layoutBusy) return;
  const s = curSet();
  if (isList(s)) { if (!grid.classList.contains('list')) renderGrid(); else redrawTileWaves(); return; }
  if (grid.classList.contains('list')) { renderGrid(); return; }
  // garde-fou : si la grille affichée ne correspond plus aux dimensions du set, on la reconstruit
  if (tileEls.length !== cellCount(s)) { renderGrid(); return; }
  if (!tileEls.length) return;
  const cols = s.cols, rows = s.rows;
  const drag = isDragging();
  const ext = drag ? dragExtent(s) : restExtent(s);
  ext.c = clamp(ext.c, 0, cols - 1); ext.r = clamp(ext.r, 0, rows - 1);
  lay.ext = ext;
  // bordure qui dépasse pendant un glisser
  const peekC = drag && ext.c < cols - 1, peekR = drag && ext.r < rows - 1;
  const showC = ext.c + (peekC ? 1 : 0), showR = ext.r + (peekR ? 1 : 0);
  tileEls.forEach((el, i) => el.classList.toggle('cell-off', i % cols > showC || Math.floor(i / cols) > showR));
  const nc = ext.c + 1, nr = ext.r + 1;
  grid.classList.toggle('dense', nc * nr > 36);
  grid.classList.toggle('xdense', nc * nr > 80);
  const cs = getComputedStyle(grid);
  const g = cssPx(cs, '--gap', 10);
  const W = grid.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const H = grid.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  if (!(W > 0) || !(H > 0)) return;            // grille pas encore affichée : le ResizeObserver relancera
  const minW = Math.max(TILE_MIN_W, cssPx(cs, '--col-min', 0));
  // une piste = la case + son espacement ; les pistes remplissent toute la place
  // taille maximale : celle d'une case d'une grille de 3 × 3 (évite les tuiles trop grandes)
  const tw = Math.max(minW + g, Math.floor(Math.min(W / (nc + (peekC ? PEEK : 0)), W / MAX_FIT) * 100) / 100);
  const th = Math.max(TILE_MIN_H + g, Math.floor(Math.min(H / (nr + (peekR ? PEEK : 0)), H / MAX_FIT) * 100) / 100);
  const tc = [], tr = [];
  for (let c = 0; c < cols; c++) tc.push(c <= showC ? tw + 'px' : '0px');
  for (let r = 0; r < rows; r++) tr.push(r <= showR ? th + 'px' : '0px');
  // animation seulement quand l'étendue change (pas quand la fenêtre est redimensionnée)
  const key = [cols, rows, showC, showR, peekC, peekR, editing].join(',');
  const animate = !!lay.key && key !== lay.key && !reduceMotion();
  lay.key = key;
  // la classe d'animation reste posée le temps de l'animation : une mise en page intermédiaire ne doit pas l'interrompre
  if (animate) {
    grid.classList.add('anim');
    clearTimeout(lay.animT);
    lay.animT = setTimeout(() => { lay.animT = 0; grid.classList.remove('anim'); }, ANIM_MS + 60);
  } else if (!lay.animT) grid.classList.remove('anim');
  grid.classList.toggle('drag-layout', drag);
  const tcs = tc.join(' '), trs = tr.join(' ');
  if (grid.style.gridTemplateColumns !== tcs) grid.style.gridTemplateColumns = tcs;
  if (grid.style.gridTemplateRows !== trs) grid.style.gridTemplateRows = trs;
  lay.cell = { w: tw - g, h: th - g, g, animate };
  sizeGhost(animate);
  // la grille a bougé sous un pointeur immobile : on relit la case survolée une fois l'animation finie
  if (drag && animate && press && press.drag && press.last) {
    clearTimeout(lay.reT);
    lay.reT = setTimeout(() => { if (press && press.drag && press.last) moveDrag(press.last); }, ANIM_MS + 20);
  }
  redrawTileWaves(animate ? ANIM_MS + 40 : 60);
}
const reduceMotion = () => !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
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
  updateTotal(true);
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
function refreshTile(id) { const i = slotOf(id); if (i >= 0) renderTile(i); }
function tileFlags(t) {
  const f = [];
  if (t.hold) f.push(['H', 'Maintien : joue tant que c’est enfoncé']);
  else if (t.mode === 'pause') f.push(['⏸', 'Pausable']);
  else if (t.mode === 'retrigger') f.push(['↺', 'Relance depuis le début']);
  if (t.loop) f.push(['⟳', 'Boucle']);
  if (t.solo) f.push(['S', 'Solo']);
  if (t.stopMode === 'fade') f.push(['◢', `Arrêt en fondu (${t.fadeOut} s)`]);
  const fl = fxList(t);
  if (fl.length) f.push(['ƒ', 'Effets : ' + fl.join(', ')]);
  if (t.notes && t.notes.trim()) f.push(['≡', 'Notes']);
  return f;
}
function renderTile(i) {
  if (isList()) { renderRow(i); return; }
  const el = tileEls[i];
  if (!el) return;
  const t = dragView && dragView.dest.has(i) ? null : tileAt(i);
  if (!layoutBusy) scheduleLayout();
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
// Zone « En cours » : pour chaque son à l'antenne, une pastille de taille fixe,
// puis sa file d'attente qui remplit la place libre ligne par ligne (ascenseur si elle déborde).
const flagsHtml = (t, cls) => { const f = tileFlags(t); return f.length ? `<span class="${cls}">${f.map(([x, l]) => `<i title="${esc(l)}">${x}</i>`).join('')}</span>` : ''; };
function queueChip(qt, title, onRemove) {
  const c = document.createElement('button');
  c.type = 'button';
  c.className = 'qchip';
  c.style.setProperty('--c', qt.color);
  c.title = title;
  c.innerHTML = `<span class="arrow">${+state.xfade > 0 ? '⤫' : '→'}</span><span class="q-name">${esc(tileName(qt))}</span>` +
    flagsHtml(qt, 'q-flags') + `<span class="q-len">${fmt(tileLen(qt))}</span>`;
  c.addEventListener('click', e => { e.stopPropagation(); onRemove(); renderPills(); });
  return c;
}
function renderPills() {
  const box = $('#pills');
  const keepScroll = new Map([...box.querySelectorAll('.queue')].map(q => [q.dataset.k, q.scrollTop]));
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
    b.innerHTML = `<span class="pill-text"><span class="pill-head"><span class="pill-name">${esc(tileName(t))}</span>${flagsHtml(t, 'pill-flags')}</span><span class="pill-time"></span></span>` +
      (isFading ? '' : `<button type="button" class="pill-fade" title="Fondu de sortie (${fd} s)" aria-label="Arrêter en fondu"><svg viewBox="0 0 24 24"><path d="M3 5 21 18v1H3z"/></svg></button>`) +
      `<i class="pill-bar"></i>`;
    b._voice = v;
    b.addEventListener('click', e => {
      if (voices.get(v.tileId) !== v) return;
      const fade = e.target.closest('.pill-fade');
      stopVoice(v.tileId, fade ? fd : 0, true);   // ◢ : fondu · ailleurs : coupure nette
    });
    chain.appendChild(b);
    if (!isFading && !v.autoQ && v.queue.length) {
      const q = document.createElement('div');
      q.className = 'queue';
      q.dataset.k = v.tileId;
      const xf = +state.xfade > 0;
      v.queue.forEach((qid, qi) => {
        const qt = tileById(qid);
        if (!qt) return;
        q.appendChild(queueChip(qt, `En file d’attente${xf ? ` (fondu enchaîné de ${state.xfade} s)` : ' (enchaînement sec)'} : cliquer pour retirer`, () => v.queue.splice(qi, 1)));
      });
      chain.appendChild(q);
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
    b.innerHTML = `<span class="pill-text"><span class="pill-head"><span class="pill-name">${esc(tileName(t))}</span>${flagsHtml(t, 'pill-flags')}</span><span class="pill-time">▶ ${fmt(tileLen(t))}</span></span>` +
      `<button type="button" class="pill-x" title="Retirer" aria-label="Retirer">✕</button>`;
    b.addEventListener('click', e => {
      if (e.target.closest('.pill-x')) { standby.shift(); renderPills(); return; }
      launchStandby();
    });
    chain.appendChild(b);
    if (standby.length > 1) {
      const q = document.createElement('div');
      q.className = 'queue';
      q.dataset.k = 'standby';
      standby.slice(1).forEach((qid, qi) => {
        const qt = tileById(qid);
        if (qt) q.appendChild(queueChip(qt, 'Prêt à la suite : cliquer pour retirer', () => standby.splice(qi + 1, 1)));
      });
      chain.appendChild(q);
    }
    box.appendChild(chain);
  }
  for (const q of box.querySelectorAll('.queue')) if (keepScroll.has(q.dataset.k)) q.scrollTop = keepScroll.get(q.dataset.k);
  updateTotal(true);
}
// Durée totale restante de la liste de lecture (barre du bas, à côté du bouton +).
// Plusieurs sons en parallèle : on affiche le temps jusqu'à la fin de la plus longue chaîne.
let totalTxt = null;
function chainRemaining(v) {
  if (v.loop) return Infinity;
  let rem = Math.max(0, v.end - voicePos(v));
  const xf = Math.max(0, v.xfade != null ? v.xfade : (+state.xfade || 0));
  let prevLen = rem;
  for (const qid of v.queue) {
    const qt = tileById(qid);
    if (!qt) continue;
    if (qt.loop) return Infinity;
    const len = tileLen(qt);
    // même règle que l'enchaînement réel : le fondu croisé ne dépasse pas la moitié de chaque son
    const o = xf > 0 ? Math.min(xf, prevLen / 2, Math.max(0.05, len / 2)) : 0;
    rem += len - o;
    prevLen = len;
  }
  return rem;
}
// Mode liste : en continu, durée restante jusqu'à la fin de la liste (son en cours ou sélectionné
// + tous les sons qui suivent, fondus enchaînés déduits) ; à la demande, durée restante du seul
// son en cours ou sélectionné. null si rien ne reste à jouer.
function listRemaining(s) {
  const played = s.played || [];
  const v = listPlaying(s);
  let t, rem;
  if (v) { t = tileById(v.tileId); rem = Math.max(0, v.end - voicePos(v)); }
  else {
    t = cursorTile(s) || (!played.length ? firstInList(s) : null);
    if (!t) return null;
    rem = paused.has(t.id) ? Math.max(0, tileEnd(t) - paused.get(t.id)) : tileLen(t);
  }
  if (!t) return null;
  rem = rem || 0;
  // À la demande : chaque son est lancé à la main, seul le son en cours (ou sélectionné) compte
  if (s.playMode !== 'continuous') return rem;
  const xf = Math.max(0, +s.xfade || 0);
  let prevLen = rem;
  for (let n = nextInList(s, t.id); n; n = nextInList(s, n.id)) {
    const len = tileLen(n) || 0;
    // même règle que l'enchaînement réel : le fondu croisé ne dépasse pas la moitié de chaque son
    const o = xf > 0 ? Math.min(xf, prevLen / 2, Math.max(0.05, len / 2)) : 0;
    rem += len - o;
    prevLen = len;
  }
  return rem;
}
function updateTotal(force) {
  const el = $('#playTotal');
  if (!el) return;
  let txt = '', title = '';
  const cs = curSet();
  if (isList(cs)) {
    const rem = listRemaining(cs);
    if (rem != null) {
      txt = 'Reste ' + fmt(rem);
      title = cs.playMode === 'continuous'
        ? 'Durée restante jusqu’à la fin de la liste (son en cours + sons suivants)'
        : 'Durée restante du son en cours (mode à la demande)';
    } else {
      txt = 'Liste terminée';
      title = 'Plus aucun son à jouer dans la liste : « Réinitialiser » pour la reprendre';
    }
    if (!listSlots(cs).length) txt = title = '';
    if (txt === totalTxt && !force) return;
    totalTxt = txt;
    el.textContent = txt;
    el.title = title;
    el.hidden = !txt;
    return;
  }
  let total = 0, any = false;
  const lists = new Set();
  for (const v of voices.values()) {
    any = true;
    const ls = listSetOf(v.tileId);
    if (ls) { if (!lists.has(ls)) { lists.add(ls); total = Math.max(total, listRemaining(ls) || 0); } }
    else total = Math.max(total, chainRemaining(v));
  }
  if (any) {
    txt = total === Infinity ? 'Reste : ∞ (boucle)' : 'Reste ' + fmt(total);
    title = 'Durée restante de la liste de lecture en cours (son à l’antenne + file d’attente)';
  } else if (standby.length) {
    const sum = standby.reduce((a, id) => { const t = tileById(id); return a + (t ? tileLen(t) : 0); }, 0);
    txt = `Prêts : ${standby.length} · ${fmt(sum)}`;
    title = 'Durée totale des sons prêts dans la zone En cours';
  }
  if (txt === totalTxt && !force) return;
  totalTxt = txt;
  el.textContent = txt;
  el.title = title;
  el.hidden = !txt;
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
  updateTotal();
}
function updateStatus() {
  const el = $('#statusLeft');
  const parts = [];
  if (!persist) parts.push('stockage indisponible : les sons ne seront pas conservés');
  if (saveErr) parts.push(`enregistrement dans le navigateur impossible (${saveErr}) : nouvel essai automatique — exportez une sauvegarde par précaution`);
  let txt = '';
  const blocked = [...sinkBlocked].map(f => outs[f] && outs[f].name).filter(Boolean);
  for (const f of sinkMissing) if (outs[f]) parts.push(`${outs[f].name} : « ${state[f + 'Label'] || 'carte son'} » débranchée, sortie par défaut en attendant`);
  if (blocked.length) parts.push(`sortie ${blocked.join(' et ')} à réautoriser (⚙ › ${CAN_PICK ? 'Choisir…' : 'Afficher les noms des cartes son'}) : le son part sur la sortie par défaut`);
  txt = parts.join(' · ');
  el.textContent = txt;
  el.classList.toggle('warn', parts.length > 0);
  // la barre du bas reste affichée (elle porte le bouton ＋)
}
// Boucle d'affichage : une erreur ponctuelle ne doit jamais l'arrêter (décomptes, pastilles, enchaînements)
let frameErrAt = 0;
function frame() {
  try {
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
    clockFrame();
    if (edId) editorFrame();
  } catch (e) {
    if (performance.now() - frameErrAt > 5000) { frameErrAt = performance.now(); console.error(e); }
  } finally {
    requestAnimationFrame(frame);
  }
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
// ---------- Suppression au clavier (⌫, ⌦, ⌘⌫) et annulation (⌘Z / Ctrl+Z) ----------
// Les cartouches supprimées restent en mémoire (et leurs fichiers ne sont pas effacés)
// le temps de la session, pour pouvoir annuler.
const trash = [];          // [{ setId, items: [{ slot, tile }] }]
const TRASH_MAX = 30;
let delConfirmUntil = 0;
const isOnAir = t => voices.has(t.id) || !!activeVoice(t.id) || paused.has(t.id);
// cartouches visées : la sélection, sinon celle ouverte dans les réglages
function deleteTargets() {
  const s = curSet();
  const slots = pickedSlots();
  if (!slots.length && edId) {
    const f = findTile(edId);
    if (f && f.set === s && f.slot < cellCount(s)) slots.push(f.slot);
  }
  return slots;
}
// retire des cartouches d'un set (sans confirmation) et mémorise l'opération pour ⌘Z
function removeTiles(s, slots) {
  const items = [];
  for (const slot of slots) {
    const tile = s.tiles[slot];
    if (!tile) continue;
    stopVoice(tile.id, 0); paused.delete(tile.id); pausedQueues.delete(tile.id);
    standby = standby.filter(id => id !== tile.id);
    picked.delete(tile.id);
    closeEditorFor(tile.id);
    s.tiles[slot] = null;
    items.push({ slot, tile });
  }
  if (!items.length) return 0;
  trash.push({ setId: s.id, items });
  if (trash.length > TRASH_MAX) trash.shift();
  pickAnchor = null;
  if (s === curSet()) { layoutBusy = true; for (const it of items) renderTile(it.slot); layoutBusy = false; layoutGrid(); refreshPicked(); }
  renderPills(); renderTabs(); renderSetList(); save();
  return items.length;
}
function deleteSelected() {
  const s = curSet();
  const slots = deleteTargets();
  if (!slots.length) { toast('Sélectionnez une ou plusieurs cartouches à supprimer (clic, ⌘ + clic, Maj + clic ou cadre)'); return; }
  const live = slots.filter(i => isOnAir(s.tiles[i])).length;
  if (live && performance.now() > delConfirmUntil) {   // garde-fou : un son à l'antenne
    delConfirmUntil = performance.now() + 3000;
    toast(`${live > 1 ? live + ' sons sont' : 'Un son est'} à l’antenne : recommencez dans les 3 secondes pour supprimer quand même`);
    return;
  }
  delConfirmUntil = 0;
  const n = removeTiles(s, slots);
  if (n) toast(`${n} cartouche${n > 1 ? 's supprimées' : ' supprimée'}${undoHint()}`);
}
function undoDelete() {
  const op = trash.pop();
  if (!op) { toast('Rien à annuler'); return; }
  const si = state.sets.findIndex(x => x.id === op.setId);
  if (si < 0) { toast('Le set de ces cartouches n’existe plus'); return; }
  const s = state.sets[si];
  const ids = [];
  let moved = 0, lost = 0;
  for (const { slot, tile } of op.items) {
    let i = slot;
    if (s.tiles[i] || i >= MAX_COLS * MAX_ROWS) { i = freeSlot(s, slot); moved++; }   // case reprise entre-temps
    if (i == null) { lost++; continue; }
    if (i >= cellCount(s)) growSet(s, i + 1);
    s.tiles[i] = tile;
    ids.push(tile.id);
  }
  if (si !== state.current) state.current = si;
  render();
  setPicked(ids);
  pickAnchor = null;
  save();
  toast(`${ids.length} cartouche${ids.length > 1 ? 's rétablies' : ' rétablie'}` +
    (moved ? ` (${moved} placée${moved > 1 ? 's' : ''} dans une case libre)` : '') +
    (lost ? ` · ${lost} sans place : grille pleine` : ''));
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
  layoutGrid();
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
  // position du pointeur dans la cartouche, en proportion (le fantôme suit la taille des cases)
  press.fx = r.width ? clamp((press.x - r.left) / r.width, 0, 1) : 0.5;
  press.fy = r.height ? clamp((press.y - r.top) / r.height, 0, 1) : 0.5;
  // glisser une cartouche sélectionnée emporte toute la sélection
  press.group = picked.has(press.tile.id) && picked.size > 1 ? pickedSlots() : null;
  const slots = press.group || [press.slot];
  const cols = curSet().cols;
  // fantôme : les tuiles déplacées, translucides, qui suivent le curseur en gardant leur disposition
  ghost = document.createElement('div');
  ghost.className = 'drag-ghost';
  for (const i of slots) {
    const el = tileEls[i];
    if (!el) continue;
    const c = el.cloneNode(true);
    c.classList.remove('selected', 'over', 'playing', 'fading', 'paused', 'picked', 'cell-off');
    c._dc = (i % cols) - (press.slot % cols);
    c._dr = Math.floor(i / cols) - Math.floor(press.slot / cols);
    Object.assign(c.style, { position: 'absolute', margin: 0 });
    if (isList()) {            // liste : les lignes gardent leur taille et leur disposition
      const rr = el.getBoundingClientRect();
      Object.assign(c.style, { left: (rr.left - press.x) + 'px', top: (rr.top - press.y) + 'px', width: rr.width + 'px', height: rr.height + 'px' });
      c.classList.add('list-ghost');
    }
    const cv = el.querySelector('canvas.wf'), cv2 = c.querySelector('canvas.wf');
    if (cv && cv2) { cv2.width = cv.width; cv2.height = cv.height; try { cv2.getContext('2d').drawImage(cv, 0, 0); } catch (e) { /* rien */ } }
    ghost.appendChild(c);
  }
  if (slots.length > 1) ghost.dataset.count = slots.length;
  ghost.style.transform = `translate(${press.x}px, ${press.y}px)`;
  document.body.appendChild(ghost);
  press.slots = slots;
  if (isList()) {
    document.body.classList.add('dragging');
    slots.forEach(i => tileEls[i] && tileEls[i].classList.add('drag-src'));
    return;
  }
  sizeGhost(false, { w: r.width, h: r.height, g: lay.cell ? lay.cell.g : 10 });
  beginDragLayout();
  document.body.classList.add('dragging');
  // les cases d'origine redeviennent des cases vides avec leur touche
  setPreview(sourcesEmptied(slots));
}
// Le fantôme prend la taille des cases de la grille (en douceur quand la grille s'anime)
function sizeGhost(animate, cell) {
  if (!ghost || !press || isList()) return;
  const k = cell || lay.cell;
  if (!k) return;
  ghost.classList.toggle('anim', !!animate);
  const ax = -press.fx * k.w, ay = -press.fy * k.h;
  ghost.style.setProperty('--ax', ax + 'px');
  ghost.style.setProperty('--ay', ay + 'px');
  ghost.style.setProperty('--aw', k.w + 'px');
  for (const c of ghost.children) {
    c.style.left = (ax + c._dc * (k.w + k.g)) + 'px';
    c.style.top = (ay + c._dr * (k.h + k.g)) + 'px';
    c.style.width = k.w + 'px';
    c.style.height = k.h + 'px';
  }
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
  const tg = el.closest('.tile, .set-item, .pill, #onair');
  if (tg) return tg;
  return el.closest('#grid') ? nearestTile(x, y) : null;   // dans un interstice : la case la plus proche
}
// case visible la plus proche d'un point (les interstices entre cases n'interrompent pas le glisser)
function nearestTile(x, y) {
  let best = null, bd = Infinity;
  for (const t of tileEls) {
    if (t.classList.contains('cell-off')) continue;
    const r = t.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const dx = Math.max(r.left - x, 0, x - r.right), dy = Math.max(r.top - y, 0, y - r.bottom);
    const d = dx * dx + dy * dy;
    if (d < bd) { bd = d; best = t; }
  }
  return bd <= 40 * 40 ? best : null;
}
const isSetTarget = tg => !!tg && tg.classList.contains('set-item');
// Vers un set : copie par défaut, ⌘ pour déplacer. Dans la grille : déplacement, ⌥ pour copier.
const dragCopies = (tg, e) => (isSetTarget(tg) ? !e.metaKey : e.altKey);
const OVER_CLS = ['over', 'over-swap', 'over-copy'];
// Liste : trait d'insertion avant / après la ligne survolée
const insAfter = (el, e) => !el.classList.contains('add') && e.clientY > el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2;
function clearIns() { grid.querySelectorAll('.ins-before, .ins-after').forEach(x => x.classList.remove('ins-before', 'ins-after')); }
function moveDrag(e) {
  if (!ghost) return;
  press.last = { clientX: e.clientX, clientY: e.clientY, altKey: e.altKey, metaKey: e.metaKey };
  ghost.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
  const tg = dropTargetAt(e.clientX, e.clientY);
  // case survolée : pilote l'agrandissement de la grille
  if (!isList()) setDragHover(tg && tg.classList.contains('tile') ? +tg.dataset.i : -1);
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
  endDragLayout();
  if (dragView) setPreview(null);
  else layoutGrid();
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
  if (tab === 'fx') requestAnimationFrame(() => { drawEq(); drawCompCurve(); });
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
  fillFx();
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
  const lo = t.trimStart || 0, start = tileStart(t), end = tileEnd(t);
  let pos = from != null ? from : (lsCursor != null ? lsCursor : start);
  if (pos < lo || pos >= end - 0.02) pos = start;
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
  // silence de début ignoré (option globale) : zone hachurée
  const ts = tileStart(t), xk = X(ts);
  if (xk > xs + 1) {
    g.fillStyle = 'rgba(0,0,0,.45)'; g.fillRect(xs, 0, xk - xs, H);
    g.fillStyle = 'rgba(245,180,0,.35)';
    for (let x = xs - H; x < xk; x += 8 * dpr) { g.save(); g.beginPath(); g.rect(xs, 0, xk - xs, H); g.clip(); g.beginPath(); g.moveTo(x, H); g.lineTo(x + H, 0); g.lineTo(x + H + 2 * dpr, 0); g.lineTo(x + 2 * dpr, H); g.fill(); g.restore(); }
  }
  const silEl = $('#silInfo');
  if (silEl) { silEl.hidden = !(ts > (t.trimStart || 0) + 0.001); silEl.textContent = `Silence de début ignoré : ${fmtPrecise(ts - (t.trimStart || 0))} (Réglages › Lecture)`; }
  // curseur (blanc, pointillé) et tête de lecture (vert antenne, jaune pré-écoute)
  const cur = lsCursor != null ? lsCursor : ts;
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
// ---------- Effets : interface ----------
let fxClip = null;     // effets copiés (Copier / Coller)
let ebSel = 3;         // bande d'EQ sélectionnée
let respCtx = null;    // contexte de calcul des courbes de réponse
const respCache = new Map();
const FMIN = 20, FMAX = 20000, GMAX = 18;
const f2u = f => Math.log(f / FMIN) / Math.log(FMAX / FMIN);
const u2f = u => FMIN * Math.pow(FMAX / FMIN, u);
const q2s = q => Math.round((Math.log(q / 0.1) / Math.log(180)) * 1000);    // Q 0,1 … 18 (échelle log)
const s2q = v => Math.round(0.1 * Math.pow(180, v / 1000) * 100) / 100;
const roundF = f => (f < 100 ? Math.round(f) : f < 1000 ? Math.round(f / 5) * 5 : f < 10000 ? Math.round(f / 50) * 50 : Math.round(f / 100) * 100);
const fmtHz = f => (f >= 1000 ? (f / 1000).toFixed(f >= 10000 ? 1 : 2).replace(/\.?0+$/, '') + ' kHz' : Math.round(f) + ' Hz');
const hasGain = b => b.type === 'peaking' || b.type === 'lowshelf' || b.type === 'highshelf';
const hasQ = b => b.type === 'peaking' || b.type === 'notch';
const isCut = b => b.type === 'highpass' || b.type === 'lowpass';
const EQ_SHORT = { highpass: '⟋', lowshelf: '⌐', peaking: '∩', notch: '∪', highshelf: '¬', lowpass: '⟍' };
const cssv = k => getComputedStyle(document.documentElement).getPropertyValue(k).trim();
const cloneJ = o => JSON.parse(JSON.stringify(o));
function fxList(t) {
  const fx = fxOf(t), l = [];
  if (fx.eq.on) l.push('EQ');
  if (t.comp && t.comp.on) l.push('Compresseur');
  if (fx.lim.on) l.push('Limiteur');
  return l;
}
function liveChain(t) { return voices.get(t.id) || (preview && preview.tileId === t.id ? preview : null); }
function fxChanged(structural) {
  const t = edTile();
  if (!t) return;
  for (const n of chainsOf(t.id)) { if (structural) wireChain(n, t); else setFxParams(n, t); }
  drawEq.dirty = true;
  renderFxChain(); fillEqBand(); renderEqBands();
  $('#fxTab').classList.toggle('fxon', fxList(t).length > 0);
  edChanged(); renderPills();
}
function setAB(id) {
  const old = abBypass;
  abBypass = id;
  for (const x of new Set([old, id])) {
    const t = x && tileById(x);
    if (t) for (const n of chainsOf(t.id)) wireChain(n, t);
  }
  $('#fxAB').classList.toggle('on', !!abBypass && abBypass === edId);
  $('#fxAB').textContent = abBypass && abBypass === edId ? 'A/B : sans effets' : 'A/B';
}
function renderFxChain() {
  const t = edTile();
  if (!t) return;
  const fx = fxOf(t), mod = state.ui.fxMod || 'eq';
  const info = {
    eq: { name: 'Égaliseur', on: fx.eq.on, sub: (() => { const k = fx.eq.bands.filter(b => b.on && (isCut(b) || b.type === 'notch' || b.gain)).length; return k ? k + (k > 1 ? ' bandes' : ' bande') : 'plat'; })() },
    comp: { name: 'Compresseur', on: !!t.comp.on, sub: t.comp.ratio + ':1' },
    lim: { name: 'Limiteur', on: fx.lim.on, sub: fmtDb(fx.lim.ceiling) },
  };
  const card = m => `<button type="button" class="fx-card${info[m].on ? ' on' : ''}${m === mod ? ' sel' : ''}" data-mod="${m}" role="tab" aria-selected="${m === mod}">` +
    `<span class="pw" data-pw="${m}" title="Activer / couper ce module" aria-label="Activer ou couper">⏻</span>` +
    `<span class="nm">${info[m].name}</span><span class="st" data-st="${m}">${esc(info[m].sub)}</span></button>`;
  $('#fxChain').innerHTML = card(fx.order[0]) +
    `<button type="button" class="fx-swap" id="fxSwap" title="Inverser l'ordre de l'égaliseur et du compresseur">⇄</button>` +
    card(fx.order[1]) + '<span class="fx-arrow">›</span>' + card('lim');
  document.querySelectorAll('[data-pane=fx] .fx-mod').forEach(sec => { sec.hidden = sec.dataset.mod !== mod; });
}
function fillFxPresets() {
  const sel = $('#fxPreset');
  const user = state.fxPresets || [];
  sel.innerHTML = '<option value="">Préréglages…</option><optgroup label="Intégrés">' +
    Object.entries(FX_PRESETS).map(([k, p]) => `<option value="b:${k}">${esc(p.name)}</option>`).join('') + '</optgroup>' +
    (user.length ? '<optgroup label="Mes préréglages">' + user.map((p, i) => `<option value="u:${i}">${esc(p.name)}</option>`).join('') + '</optgroup>' : '');
  $('#fxDel').hidden = true;
}
function fillEqPresets() {
  $('#eqPreset').innerHTML = '<option value="">Personnalisé</option>' +
    Object.entries(EQ_PRESETS).map(([k, p]) => `<option value="${k}">${esc(p.name)}</option>`).join('');
}
function renderEqBands() {
  const t = edTile();
  if (!t) return;
  $('#eqBands').innerHTML = fxOf(t).eq.bands.map((b, i) =>
    `<button type="button" class="eb${b.on ? '' : ' off'}${i === ebSel ? ' sel' : ''}" data-i="${i}" style="--bc:${EQ_COLORS[i]}" title="${esc(EQ_TYPES.find(x => x[0] === b.type)[1])} · ${fmtHz(b.freq)}${hasGain(b) ? ' · ' + fmtDb(b.gain) : ''}">` +
    `<i></i>${i + 1}<span>${EQ_SHORT[b.type]}</span></button>`).join('');
}
function fillEqBand() {
  const t = edTile();
  if (!t) return;
  const b = fxOf(t).eq.bands[ebSel];
  $('#ebOn').checked = b.on;
  $('#ebNum').textContent = 'Bande ' + (ebSel + 1);
  $('#ebNum').style.color = EQ_COLORS[ebSel];
  $('#ebType').value = b.type;
  $('#ebFreq').value = Math.round(f2u(b.freq) * 1000); $('#ebFreqOut').textContent = fmtHz(b.freq);
  $('#ebGain').value = b.gain; $('#ebGainOut').textContent = fmtDb(b.gain);
  $('#ebQ').value = q2s(b.q); $('#ebQOut').textContent = b.q.toFixed(2);
  $('#ebGainRow').hidden = !hasGain(b);
  $('#ebQRow').hidden = !hasQ(b);
  $('#ebSlopeRow').hidden = !isCut(b);
  segSet('#ebSlope', String(b.slope === 24 ? 24 : 12));
  $('#eqBand').classList.toggle('off', !b.on);
}
function fillFx() {
  const t = edTile();
  if (!t) return;
  if (abBypass && abBypass !== edId) setAB(null);
  else setAB(abBypass);
  const fx = fxOf(t);
  $('#eqOn').checked = fx.eq.on;
  $('#eqBody').classList.toggle('off', !fx.eq.on);
  $('#eqPreset').value = EQ_PRESETS[fx.eq.preset] ? fx.eq.preset : '';
  const l = fx.lim;
  $('#lOn').checked = l.on;
  $('#limBody').classList.toggle('off', !l.on);
  $('#lDrive').value = l.drive; $('#lDriveOut').textContent = fmtDb(l.drive);
  $('#lCeil').value = l.ceiling; $('#lCeilOut').textContent = l.ceiling.toFixed(1) + ' dB';
  $('#lRel').value = l.release; $('#lRelOut').textContent = l.release + ' ms';
  $('#fxPaste').disabled = !fxClip;
  $('#fxTab').classList.toggle('fxon', fxList(t).length > 0);
  renderFxChain(); renderEqBands(); fillEqBand();
  drawEq.dirty = true; drawCompCurve();
}
function applyFxPreset(t, key) {
  if (key.startsWith('u:')) {
    const p = (state.fxPresets || [])[+key.slice(2)];
    if (!p) return;
    t.fx = normFx(cloneJ(p.fx));
    t.comp = Object.assign(defaultComp(), cloneJ(p.comp));
    return;
  }
  const p = FX_PRESETS[key.slice(2)];
  if (!p) return;
  const fx = fxOf(t);
  fx.eq = p.eq ? { on: true, preset: p.eq, bands: eqPreset(p.eq) } : Object.assign(fx.eq, { on: false });
  t.comp = p.comp ? Object.assign(defaultComp(), COMP_PRESETS[p.comp], { on: true, preset: p.comp }) : Object.assign(t.comp, { on: false });
  fx.lim = p.lim != null ? Object.assign(defaultLim(), { on: true, ceiling: p.lim }) : Object.assign(fx.lim, { on: false });
}
// Courbe de réponse d'une bande (dB), calculée par Web Audio lui-même
function bandResp(b, freqs) {
  const key = [b.type, b.freq, b.gain, b.q, b.slope, freqs.length].join('|');
  let r = respCache.get(key);
  if (r) return r;
  if (!respCtx) respCtx = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 128, 48000);
  r = new Float32Array(freqs.length);
  const mag = new Float32Array(freqs.length), ph = new Float32Array(freqs.length);
  for (let i = 0; i < bandStages(b); i++) {
    const f = respCtx.createBiquadFilter();
    f.type = b.type; f.frequency.value = clamp(b.freq, 10, 23000); f.gain.value = b.gain || 0; f.Q.value = bandQ(b, i);
    f.getFrequencyResponse(freqs, mag, ph);
    for (let k = 0; k < r.length; k++) r[k] += 20 * Math.log10(Math.max(mag[k], 1e-5));
  }
  if (respCache.size > 300) respCache.clear();
  respCache.set(key, r);
  return r;
}
function eqGeom(cv) {
  const dpr = window.devicePixelRatio || 1;
  const W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr);
  const pad = 12 * dpr;
  return { dpr, W, H, X: f => f2u(f) * W, F: x => u2f(clamp(x / W, 0, 1)), Y: db => H / 2 - (db / GMAX) * (H / 2 - pad), G: y => (-(y - H / 2) / (H / 2 - pad)) * GMAX };
}
function handleY(b, geo) { return geo.Y(hasGain(b) ? b.gain : 0); }
function drawSpectrum(g, an, sr, geo, color, fill) {
  const { W, H, dpr } = geo;
  const data = new Float32Array(an.frequencyBinCount);
  an.getFloatFrequencyData(data);
  const binHz = sr / an.fftSize, step = 2 * dpr;
  const SY = db => H - ((db + 96) / 96) * H;   // −96 … 0 dB
  g.beginPath(); g.moveTo(0, H);
  for (let x = 0; x <= W; x += step) {
    const f0 = geo.F(x), f1 = geo.F(x + step);
    let i0 = Math.floor(f0 / binHz), i1 = Math.max(i0, Math.floor(f1 / binHz));
    let m = -200;
    for (let i = i0; i <= i1 && i < data.length; i++) if (data[i] > m) m = data[i];
    const fc = Math.sqrt(f0 * f1);
    m += 3 * Math.log2(fc / 1000);        // pente de 3 dB/octave : une musique équilibrée paraît plate
    g.lineTo(x, clamp(SY(m), 0, H));
  }
  g.lineTo(W, H); g.closePath();
  g.fillStyle = fill; g.fill();
  g.strokeStyle = color; g.lineWidth = dpr; g.stroke();
}
function drawEq() {
  drawEq.dirty = false;
  const cv = $('#eqCanvas');
  const t = edTile();
  if (!cv || !t || !cv.offsetParent) return;
  const geo = eqGeom(cv), { dpr, W, H, X, Y } = geo;
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  const g = cv.getContext('2d');
  g.clearRect(0, 0, W, H);
  const eq = fxOf(t).eq;
  const accent = cssv('--accent') || '#3e8bff', line = cssv('--line') || '#333', mute = cssv('--mute') || '#999', ink = cssv('--ink') || '#fff';
  // grille
  g.font = `${10 * dpr}px -apple-system, system-ui, sans-serif`;
  g.lineWidth = 1; g.strokeStyle = line; g.fillStyle = mute;
  g.textBaseline = 'bottom';
  for (const [f, lb] of [[50, '50'], [100, '100'], [200, '200'], [500, '500'], [1000, '1k'], [2000, '2k'], [5000, '5k'], [10000, '10k']]) {
    const x = Math.round(X(f)) + 0.5;
    g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
    g.fillText(lb, x + 3 * dpr, H - 2 * dpr);
  }
  g.textBaseline = 'middle';
  for (const db of [-12, -6, 0, 6, 12]) {
    const y = Math.round(Y(db)) + 0.5;
    g.globalAlpha = db === 0 ? 1 : 0.6;
    g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke();
    g.globalAlpha = 1;
    if (db) g.fillText((db > 0 ? '+' : '') + db, 3 * dpr, y - 6 * dpr);
  }
  // spectre (avant les effets : gris · après : couleur d'accent)
  const n = liveChain(t);
  if (n) {
    ensureAnalysers(n);
    drawSpectrum(g, n.anIn, n.ctx.sampleRate, geo, 'rgba(160,165,175,.35)', 'rgba(160,165,175,.10)');
    g.globalAlpha = 0.9;
    drawSpectrum(g, n.anOut, n.ctx.sampleRate, geo, accent, 'rgba(62,139,255,.16)');
    g.globalAlpha = 1;
  }
  // courbes
  const N = Math.max(64, Math.round(W / (2 * dpr)));
  const freqs = new Float32Array(N);
  for (let k = 0; k < N; k++) freqs[k] = geo.F((k / (N - 1)) * W);
  const tot = new Float32Array(N);
  eq.bands.forEach((b, i) => {
    if (!b.on) return;
    const r = bandResp(b, freqs);
    for (let k = 0; k < N; k++) tot[k] += r[k];
    if (i === ebSel) {
      g.beginPath(); g.moveTo(0, Y(0));
      for (let k = 0; k < N; k++) g.lineTo((k / (N - 1)) * W, clamp(Y(r[k]), -H, 2 * H));
      g.lineTo(W, Y(0)); g.closePath();
      g.globalAlpha = 0.22; g.fillStyle = EQ_COLORS[i]; g.fill(); g.globalAlpha = 1;
    }
  });
  g.beginPath();
  for (let k = 0; k < N; k++) { const x = (k / (N - 1)) * W, y = clamp(Y(tot[k]), -H, 2 * H); if (k) g.lineTo(x, y); else g.moveTo(x, y); }
  g.strokeStyle = eq.on && fxActive(t) ? ink : mute; g.lineWidth = 2 * dpr;
  g.setLineDash(eq.on && fxActive(t) ? [] : [5 * dpr, 4 * dpr]); g.stroke(); g.setLineDash([]);
  // points de réglage
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `600 ${10 * dpr}px -apple-system, system-ui, sans-serif`;
  eq.bands.forEach((b, i) => {
    const x = X(b.freq), y = handleY(b, geo), r = 8 * dpr;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2);
    if (b.on) { g.fillStyle = EQ_COLORS[i]; g.fill(); }
    else { g.fillStyle = 'rgba(0,0,0,.45)'; g.fill(); g.strokeStyle = EQ_COLORS[i]; g.lineWidth = 1.5 * dpr; g.stroke(); }
    if (i === ebSel) { g.beginPath(); g.arc(x, y, r + 3 * dpr, 0, Math.PI * 2); g.strokeStyle = ink; g.lineWidth = 1.5 * dpr; g.stroke(); }
    g.fillStyle = b.on ? '#111' : EQ_COLORS[i];
    g.fillText(String(i + 1), x, y + 0.5 * dpr);
  });
  g.textAlign = 'start';
}
drawEq.dirty = true;
// Compresseur : vue défilante (niveau d'entrée en gris, réduction de gain en vert, seuil réglable)
const dynHist = { id: null, lv: [], gr: [], buf: null };
const DYN_MAX = 2000;
const dynY = (db, H) => H * Math.pow(clamp(-db, 0, 60) / 60, 0.6);       // 0 dB en haut, −60 en bas
const dynDb = (y, H) => -60 * Math.pow(clamp(y / H, 0, 1), 1 / 0.6);
function dynSample(t, n) {
  if (dynHist.id !== t.id) { dynHist.id = t.id; dynHist.lv = []; dynHist.gr = []; }
  let lv = -120, gr = 0;
  if (n && n.anComp && n.comp && t.comp.on && fxActive(t)) {
    const a = n.anComp;
    if (!dynHist.buf || dynHist.buf.length !== a.fftSize) dynHist.buf = new Float32Array(a.fftSize);
    a.getFloatTimeDomainData(dynHist.buf);
    let m = 0; for (const x of dynHist.buf) { const v = Math.abs(x); if (v > m) m = v; }
    lv = m > 0 ? 20 * Math.log10(m) : -120;
    gr = Math.min(0, n.comp.reduction || 0);
  }
  dynHist.lv.push(lv); dynHist.gr.push(gr);
  if (dynHist.lv.length > DYN_MAX) { dynHist.lv.splice(0, dynHist.lv.length - DYN_MAX); dynHist.gr.splice(0, dynHist.gr.length - DYN_MAX); }
}
function drawCompCurve() {
  const cv = $('#cCurve'), t = edTile();
  if (!cv || !t || !cv.offsetParent) return;
  const dpr = window.devicePixelRatio || 1, W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr);
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  const g = cv.getContext('2d'), c = t.comp;
  g.clearRect(0, 0, W, H);
  const line = cssv('--line') || '#333', mute = cssv('--mute') || '#999', ink = cssv('--ink') || '#fff', green = cssv('--green') || '#46d17a';
  const Y = db => dynY(db, H);
  // graduations
  g.font = `${10 * dpr}px -apple-system, system-ui, sans-serif`; g.textBaseline = 'middle';
  g.strokeStyle = line; g.fillStyle = mute; g.lineWidth = 1;
  for (const db of [-5, -10, -20, -40]) {
    const y = Math.round(Y(db)) + 0.5;
    g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke();
    g.fillText(String(db), 4 * dpr, y - 7 * dpr);
  }
  g.fillText('0', 4 * dpr, 8 * dpr);
  // historique : le plus récent à droite, 1 point par image et par pixel CSS
  const same = dynHist.id === t.id;
  const lv = same ? dynHist.lv : [], gr = same ? dynHist.gr : [];
  const step = dpr, cnt = Math.min(lv.length, Math.ceil(W / step) + 1);
  const x0 = W - (cnt - 1) * step;
  if (cnt > 1) {
    const off = lv.length - cnt;
    g.beginPath(); g.moveTo(x0, H);
    for (let i = 0; i < cnt; i++) g.lineTo(x0 + i * step, Y(lv[off + i]));
    g.lineTo(W, H); g.closePath();
    g.fillStyle = 'rgba(150,155,165,.30)'; g.fill();
    g.strokeStyle = 'rgba(190,195,205,.55)'; g.lineWidth = dpr; g.stroke();
    g.beginPath();
    for (let i = 0; i < cnt; i++) { const x = x0 + i * step, y = Y(gr[off + i]); if (i) g.lineTo(x, y); else g.moveTo(x, y); }
    g.strokeStyle = c.on ? green : mute; g.lineWidth = 1.6 * dpr; g.stroke();
  } else {
    g.fillStyle = mute; g.textAlign = 'center';
    g.fillText('Lancez l’écoute pour voir le signal', W / 2, H * 0.62);
    g.textAlign = 'start';
  }
  // seuil
  const ty = Math.round(Y(c.threshold)) + 0.5;
  g.strokeStyle = c.on ? ink : mute; g.lineWidth = 1.5 * dpr;
  g.beginPath(); g.moveTo(0, ty); g.lineTo(W, ty); g.stroke();
  const lbl = `Seuil ${c.threshold} dB · ${c.ratio}:1`;
  g.font = `600 ${11 * dpr}px -apple-system, system-ui, sans-serif`;
  const tw = g.measureText(lbl).width + 16 * dpr, th = 18 * dpr, tx = (W - tw) / 2;
  const by = clamp(ty - th / 2, 1, H - th - 1);
  g.fillStyle = cssv('--well') || '#0b0c0e'; g.strokeStyle = c.on ? ink : mute; g.lineWidth = 1.2 * dpr;
  g.beginPath();
  if (g.roundRect) g.roundRect(tx, by, tw, th, th / 2); else g.rect(tx, by, tw, th);
  g.fill(); g.stroke();
  g.fillStyle = c.on ? ink : mute; g.textAlign = 'center';
  g.fillText(lbl, W / 2, by + th / 2 + 0.5 * dpr);
  g.textAlign = 'start';
}
function bindFx() {
  const T = () => edTile();
  fillFxPresets(); fillEqPresets();
  $('#ebType').innerHTML = EQ_TYPES.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
  $('#fxPlay').addEventListener('click', () => $('#lsPlay').click());
  $('#fxAB').addEventListener('click', () => { const t = T(); if (!t) return; setAB(abBypass === t.id ? null : t.id); drawEq.dirty = true; drawCompCurve(); });
  // modules : sélection, marche/arrêt, ordre
  $('#fxChain').addEventListener('click', e => {
    const t = T(); if (!t) return;
    if (e.target.closest('#fxSwap')) { fxOf(t).order.reverse(); fxChanged(true); return; }
    const pw = e.target.closest('[data-pw]');
    const card = e.target.closest('.fx-card');
    if (!card) return;
    const m = card.dataset.mod;
    if (pw) {
      if (m === 'eq') fxOf(t).eq.on = !fxOf(t).eq.on;
      else if (m === 'comp') t.comp.on = !t.comp.on;
      else fxOf(t).lim.on = !fxOf(t).lim.on;
      fillFx(); fillComp(); fxChanged(true);
      return;
    }
    state.ui.fxMod = m; save();
    renderFxChain();
    requestAnimationFrame(() => { drawEq(); drawCompCurve(); });
  });
  // préréglages de chaîne
  $('#fxPreset').addEventListener('change', e => {
    const v = e.target.value, t = T();
    $('#fxDel').hidden = !v.startsWith('u:');
    if (!v || !t) return;
    applyFxPreset(t, v);
    fillFx(); fillComp(); fxChanged(true);
    $('#fxPreset').value = v; $('#fxDel').hidden = !v.startsWith('u:');
  });
  const saveRow = on => { $('#fxSaveRow').hidden = !on; if (on) { $('#fxSaveName').value = tileName(T()) || ''; $('#fxSaveName').focus(); $('#fxSaveName').select(); } };
  $('#fxSave').addEventListener('click', () => saveRow($('#fxSaveRow').hidden));
  $('#fxSaveNo').addEventListener('click', () => saveRow(false));
  const doSave = () => {
    const t = T(), name = $('#fxSaveName').value.trim();
    if (!t || !name) return;
    const list = state.fxPresets || (state.fxPresets = []);
    const p = { name, fx: cloneJ(fxOf(t)), comp: cloneJ(t.comp) };
    const i = list.findIndex(x => x.name === name);
    if (i >= 0) list[i] = p; else list.push(p);
    save(); fillFxPresets(); saveRow(false);
    $('#fxPreset').value = 'u:' + (i >= 0 ? i : list.length - 1); $('#fxDel').hidden = false;
    toast(`Préréglage « ${name} » enregistré`);
  };
  $('#fxSaveOk').addEventListener('click', doSave);
  $('#fxSaveName').addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') doSave(); if (e.key === 'Escape') saveRow(false); });
  armed($('#fxDel'), 'Confirmer', () => {
    const v = $('#fxPreset').value;
    if (!v.startsWith('u:')) return;
    state.fxPresets.splice(+v.slice(2), 1);
    save(); fillFxPresets();
  });
  // copier / coller (sur le son édité, et sur toute la sélection s'il en fait partie)
  $('#fxCopy').addEventListener('click', () => { const t = T(); if (!t) return; fxClip = { fx: cloneJ(fxOf(t)), comp: cloneJ(t.comp) }; $('#fxPaste').disabled = false; toast('Effets copiés'); });
  $('#fxPaste').addEventListener('click', () => {
    const t = T(); if (!t || !fxClip) return;
    const ids = picked.has(t.id) ? [...picked] : [t.id];
    for (const id of ids) {
      const x = tileById(id); if (!x) continue;
      x.fx = normFx(cloneJ(fxClip.fx)); x.comp = Object.assign(defaultComp(), cloneJ(fxClip.comp));
      for (const n of chainsOf(id)) wireChain(n, x);
      refreshTile(id);
    }
    fillFx(); fillComp(); fxChanged(true);
    toast(ids.length > 1 ? `Effets collés sur ${ids.length} sons` : 'Effets collés');
  });
  // EQ
  $('#eqOn').addEventListener('change', e => { fxOf(T()).eq.on = e.target.checked; fillFx(); fxChanged(true); });
  $('#eqPreset').addEventListener('change', e => {
    const eq = fxOf(T()).eq, k = e.target.value;
    if (!k) return;
    eq.preset = k; eq.bands = eqPreset(k); eq.on = true;
    fillFx(); fxChanged(true);
  });
  armed($('#eqReset'), 'Confirmer', () => { const eq = fxOf(T()).eq; eq.bands = eqPreset('flat'); eq.preset = 'flat'; fillFx(); fxChanged(true); });
  $('#eqBands').addEventListener('click', e => {
    const b = e.target.closest('.eb'); if (!b) return;
    ebSel = +b.dataset.i; renderEqBands(); fillEqBand(); drawEq.dirty = true;
  });
  const band = () => fxOf(T()).eq.bands[ebSel];
  const edited = structural => { const eq = fxOf(T()).eq; eq.preset = ''; $('#eqPreset').value = ''; fxChanged(structural); };
  $('#ebOn').addEventListener('change', e => { band().on = e.target.checked; edited(true); });
  $('#ebType').addEventListener('change', e => {
    const b = band(); b.type = e.target.value; b.on = true;
    if (isCut(b) && !b.slope) b.slope = 12;
    if (hasQ(b) && !(b.q > 0)) b.q = 1;
    edited(true);
  });
  $('#ebFreq').addEventListener('input', e => { band().freq = roundF(u2f(+e.target.value / 1000)); edited(false); });
  $('#ebGain').addEventListener('input', e => { band().gain = +e.target.value; edited(false); });
  $('#ebGain').addEventListener('dblclick', e => { band().gain = 0; edited(false); });
  $('#ebQ').addEventListener('input', e => { band().q = s2q(+e.target.value); edited(false); });
  $('#ebSlope').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; band().slope = +b.dataset.v; edited(true); });
  // EQ : manipulation directe sur la courbe
  const cv = $('#eqCanvas');
  let drag = null;
  const hit = e => {
    const t = T(); if (!t) return -1;
    const r = cv.getBoundingClientRect(), geo = eqGeom(cv);
    const x = (e.clientX - r.left) * geo.dpr, y = (e.clientY - r.top) * geo.dpr;
    let best = -1, bd = (18 * geo.dpr) ** 2;
    fxOf(t).eq.bands.forEach((b, i) => {
      const d = (geo.X(b.freq) - x) ** 2 + (handleY(b, geo) - y) ** 2;
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  };
  cv.addEventListener('pointerdown', e => {
    const i = hit(e);
    if (i < 0) return;
    e.preventDefault();
    ebSel = i;
    drag = { id: e.pointerId, moved: false };
    try { cv.setPointerCapture(e.pointerId); } catch (err) { /* rien */ }
    renderEqBands(); fillEqBand(); drawEq.dirty = true;
  });
  cv.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) { cv.style.cursor = hit(e) >= 0 ? 'grab' : 'default'; return; }
    const t = T(); if (!t) return;
    const r = cv.getBoundingClientRect(), geo = eqGeom(cv);
    const x = (e.clientX - r.left) * geo.dpr, y = (e.clientY - r.top) * geo.dpr;
    const eq = fxOf(t).eq, b = eq.bands[ebSel];
    let structural = false;
    if (!drag.moved) {
      drag.moved = true;
      if (!b.on) { b.on = true; structural = true; }
      if (!eq.on) { eq.on = true; structural = true; $('#eqOn').checked = true; $('#eqBody').classList.remove('off'); }
    }
    b.freq = clamp(roundF(geo.F(x)), FMIN, FMAX);
    if (hasGain(b)) b.gain = clamp(Math.round(geo.G(y) * 2) / 2, -GMAX, GMAX);
    cv.style.cursor = 'grabbing';
    edited(structural);
  });
  const end = e => { if (drag && e.pointerId === drag.id) { drag = null; cv.style.cursor = 'grab'; } };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
  cv.addEventListener('dblclick', e => {
    const i = hit(e); if (i < 0) return;
    const t = T(), eq = fxOf(t).eq;
    ebSel = i; eq.bands[i].on = !eq.bands[i].on;
    if (eq.bands[i].on && !eq.on) { eq.on = true; fillFx(); }
    edited(true);
  });
  cv.addEventListener('wheel', e => {
    const t = T(); if (!t) return;
    const b = fxOf(t).eq.bands[ebSel];
    if (!hasQ(b)) return;
    e.preventDefault();
    b.q = clamp(Math.round(b.q * Math.pow(1.15, e.deltaY > 0 ? -1 : 1) * 100) / 100, 0.1, 18);
    edited(false);
  }, { passive: false });
  // Compresseur : la ligne de seuil se fait glisser
  const cc = $('#cCurve');
  let tdrag = null;
  const nearT = e => {
    const t = T(); if (!t) return false;
    const r = cc.getBoundingClientRect();
    return Math.abs(e.clientY - r.top - dynY(t.comp.threshold, r.height)) < 14;
  };
  const setT = e => {
    const t = T(), r = cc.getBoundingClientRect();
    t.comp.threshold = clamp(Math.round(dynDb(e.clientY - r.top, r.height)), -60, 0);
    t.comp.preset = '';
    if (!t.comp.on) { t.comp.on = true; compChanged(true); renderPills(); } else compChanged(false);
  };
  cc.addEventListener('pointerdown', e => {
    if (!nearT(e)) return;
    e.preventDefault(); tdrag = e.pointerId;
    try { cc.setPointerCapture(e.pointerId); } catch (err) { /* rien */ }
  });
  cc.addEventListener('pointermove', e => {
    if (tdrag === e.pointerId) { setT(e); return; }
    cc.style.cursor = nearT(e) ? 'ns-resize' : 'default';
  });
  const tend = e => { if (tdrag === e.pointerId) tdrag = null; };
  cc.addEventListener('pointerup', tend);
  cc.addEventListener('pointercancel', tend);
  // Limiteur
  $('#lOn').addEventListener('change', e => { fxOf(T()).lim.on = e.target.checked; fillFx(); fxChanged(true); });
  const lim = (id, field) => $(id).addEventListener('input', e => { fxOf(T()).lim[field] = +e.target.value; fillFx(); fxChanged(false); });
  lim('#lDrive', 'drive'); lim('#lCeil', 'ceiling'); lim('#lRel', 'release');
  window.addEventListener('resize', () => { drawEq.dirty = true; drawCompCurve(); });
}
function fxFrame(t) {
  const n = liveChain(t);
  const live = n && fxActive(t);
  const fx = fxOf(t);
  if (state.ui.fxMod === 'eq' && (n || drawEq.dirty)) drawEq();
  if (state.ui.fxMod === 'comp' && n) {
    ensureCompTap(n);
    dynSample(t, n);
    drawCompCurve();
  }
  const gr = (meter, out, st, node, on, unit) => {
    const r = live && on && node ? Math.min(0, node.reduction || 0) : null;
    $(meter).style.width = r == null ? '0' : clamp(-r / unit * 100, 0, 100) + '%';
    $(out).textContent = r == null ? '—' : r.toFixed(1) + ' dB';
    const s = document.querySelector(`[data-st="${st}"]`);
    if (s) s.textContent = r != null && r < -0.05 ? r.toFixed(1) + ' dB' : (st === 'comp' ? t.comp.ratio + ':1' : fmtDb(fx.lim.ceiling));
  };
  gr('#lMeter', '#lRedOut', 'lim', n && n.lim && n.lim.comp, fx.lim.on, 12);
  gr('#cMeter', '#cRedOut', 'comp', n && n.comp, t.comp.on, 24);
  const listening = lsListening(t);
  $('#fxPlay').classList.toggle('on', listening);
  const ic = $('#lsPlay').innerHTML;
  if ($('#fxPlay').innerHTML !== ic) $('#fxPlay').innerHTML = ic;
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
  drawCompCurve();
}
function compChanged(rewire) {
  const t = edTile();
  for (const n of chainsOf(t.id)) { if (rewire) wireChain(n, t); else setCompParams(n, t); }
  fillComp(); renderFxChain();
  $('#fxTab').classList.toggle('fxon', fxList(t).length > 0);
  edChanged();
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
  if (state.ui.edTab === 'fx') fxFrame(t);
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
    if (e.metaKey || e.ctrlKey) return;
    if ((e.key === 'Backspace' || e.key === 'Delete') && !e.altKey) t.key = '';
    else if (e.code && !/^(Shift|Alt|Meta|Control|CapsLock|Tab|Enter|Escape|Arrow|F\d)/.test(e.code)) {
      const k = eventKey(e);
      const own = shortcutOwner(k, null, true);
      if (own && own.action) { toast(`${keyLabel(k)} est déjà le raccourci « ${own.action.label} » (Réglages › Raccourcis)`); $('#edKey').blur(); return; }
      t.key = k;
    } else return;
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
    if (removeTiles(f.set, [f.slot])) toast('Cartouche supprimée' + undoHint());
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
  $('#setTitle').addEventListener('click', () => togglePanel('left'));
  $('#addSounds').addEventListener('click', () => { pickTarget = null; $('#filePick').click(); });
  $('#addSet').addEventListener('click', () => {
    state.sets.push(newSet('Set ' + (state.sets.length + 1)));
    goSet(state.sets.length - 1);
    $('#setName').focus(); $('#setName').select();
  });
  $('#setView').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setView(b.dataset.v); });
  $('#setName').addEventListener('input', e => { curSet().name = e.target.value || 'Set'; save(); renderTabs(); renderSetList(); });
  $('#setName').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
  const dims = () => {
    const s = curSet();
    s.cols = clamp(parseInt($('#setCols').value, 10) || s.cols, 1, MAX_COLS);
    s.rows = clamp(parseInt($('#setRows').value, 10) || s.rows, 1, MAX_ROWS);
    save(); renderGrid(); fillSetPanel();
  };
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

// ---------- Réglages : sorties audio, sauvegarde ----------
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
// Charge une sauvegarde : `getData(f)` renvoie le contenu audio de chaque son (ArrayBuffer ou null).
// Tous les sons sont lus d'abord : le contenu actuel n'est remplacé que si la lecture a abouti.
async function importData(data, getData) {
  try {
    if (!data || data.app !== 'cartouchier' || !data.state) throw new Error('format');
    const entries = Object.entries(data.files || {});
    const loaded = [];
    let missing = 0, k = 0;
    for (const [id, f] of entries) {
      if (++k % 5 === 0) toast(`Chargement des sons… ${k}/${entries.length}`);
      let ab = null;
      try { ab = await getData(f); } catch (e) { ab = null; }
      if (!ab) { missing++; continue; }
      loaded.push([id, { name: f.name, type: f.type, data: ab }]);
    }
    const st = normalize(data.state);
    stopAll(0); stopPreview();
    edId = null; sel = null; view = null;
    buffers.clear(); failed.clear(); memFiles.clear(); b64Cache.clear(); picked.clear(); bkMeta.clear();
    if (persist) { try { await DB.clear('files'); } catch (e) { persist = false; } }
    for (const [id, rec] of loaded) {
      bkMeta.set(id, { name: rec.name, type: rec.type });
      if (persist) { try { await DB.put('files', id, rec); continue; } catch (e) { persist = false; } }
      memFiles.set(id, rec);
    }
    state = st;
    master.gain.value = dbToGain(state.masterDb);
    cueMaster.gain.value = dbToGain(state.cueDb);
    syncMaster(); applyOutput(true); applyPanels(); applyOnairH(); applyTheme(); applySideWidths(); applyShortcutLabels();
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
  $('#menuBtn').addEventListener('click', () => { if (menuDlg.open) menuDlg.close(); else openSettings(); });
  bindSettingsShell();
}
function openSettings(tab) {
  if (menuDlg.open) { if (tab) setSettingsTab(tab); menuDlg.focus(); return; }
  // chaque partie est protégée : la fenêtre s'ouvre même si l'une d'elles échoue
  const steps = [
    () => { $('#fadeAll').value = state.fadeAll; $('#xfade').value = state.xfade || 0; $('#endWarn').value = state.endWarn != null ? state.endWarn : 10; },
    () => { $('#skipSil').checked = !!state.skipSilence; $('#silDb').value = String(state.silenceDb != null ? state.silenceDb : -50); $('#silDb').disabled = !state.skipSilence; },
    () => { $('#themeName').value = ''; fillThemeUI(); },
    bkUI,
    () => { $('#cueVol').value = state.cueDb; $('#cueVolOut').textContent = fmtDb(state.cueDb); },
    () => { Promise.resolve(fillOutputs()).catch(e => console.warn(e)); },
    () => { Promise.resolve(storageHint()).catch(e => console.warn(e)); },
    fillShortcuts,
    fillClockUI,
    () => setSettingsTab(tab || state.ui.stTab || 'look'),
    () => { $('#saveTick').textContent = ''; $('#saveTick').className = 'save-tick'; stPending = null; },
  ];
  for (const f of steps) { try { f(); } catch (e) { console.error(e); } }
  // fenêtre non modale : l'arrière-plan reste visible et utilisable ; elle se déplace par son en-tête
  menuDlg.show();
  dlgActive = true;
  $('#menuBtn').classList.add('on');
  placeSettings();
}
// Position de la fenêtre Réglages (déplaçable, mémorisée, toujours entièrement visible)
function placeSettings() {
  const pos = state.ui.stPos;
  if (!pos) { menuDlg.classList.remove('moved'); menuDlg.style.left = menuDlg.style.top = ''; return; }
  const r = menuDlg.getBoundingClientRect();
  const x = clamp(pos.x, 0, Math.max(0, window.innerWidth - r.width));
  const y = clamp(pos.y, 0, Math.max(0, window.innerHeight - r.height));
  menuDlg.classList.add('moved');
  menuDlg.style.left = x + 'px';
  menuDlg.style.top = y + 'px';
}
// La fenêtre est « active » depuis le dernier clic à l'intérieur, jusqu'au prochain clic ailleurs :
// Échap la ferme alors, et les commandes d'édition (supprimer…) y sont désactivées.
let dlgActive = false;
document.addEventListener('pointerdown', e => { dlgActive = menuDlg.open && !!e.target.closest('#menuDlg'); }, true);
document.addEventListener('focusin', e => { if (menuDlg.open && e.target.closest && e.target.closest('#menuDlg')) dlgActive = true; }, true);
function bindSettingsDrag() {
  const head = menuDlg.querySelector('header');
  let drag = null;
  head.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('button, input, select, a')) return;
    e.preventDefault();
    const r = menuDlg.getBoundingClientRect();
    drag = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top };
    try { head.setPointerCapture(e.pointerId); } catch (err) { /* rien */ }
    menuDlg.classList.add('dragging-dlg');
  });
  head.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    state.ui.stPos = { x: Math.round(e.clientX - drag.dx), y: Math.round(e.clientY - drag.dy) };
    placeSettings();
  });
  const up = e => {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    drag = null;
    menuDlg.classList.remove('dragging-dlg');
    const r = menuDlg.getBoundingClientRect();
    state.ui.stPos = { x: Math.round(r.left), y: Math.round(r.top) };
    save();
  };
  head.addEventListener('pointerup', up);
  head.addEventListener('pointercancel', up);
  head.addEventListener('lostpointercapture', up);
  head.addEventListener('dblclick', e => { if (e.target.closest('button')) return; delete state.ui.stPos; placeSettings(); save(); });
  window.addEventListener('resize', () => { if (menuDlg.open) placeSettings(); });
}
function bindMenuControls() {
  bindSettingsDrag();
  $('#fadeAll').addEventListener('input', e => { state.fadeAll = clamp(+e.target.value || 0, 0, 20); save(); });
  const silChanged = () => { $('#silDb').disabled = !state.skipSilence; save(); render(); fillEditor(); renderPills(); };
  $('#skipSil').addEventListener('change', e => { state.skipSilence = e.target.checked; silChanged(); });
  $('#silDb').addEventListener('change', e => { state.silenceDb = +e.target.value; silChanged(); });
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
// ---------- Raccourcis de l'application (personnalisables dans Réglages › Raccourcis) ----------
// Un raccourci s'écrit « Mod+Alt+Shift+touche » : Mod = ⌘ (ou Ctrl), touche = code physique (KeyQ, Escape…)
// ou « Char:z » pour une lettre combinée avec ⌘ (reconnue quelle que soit la disposition du clavier).
const ACTIONS = [
  { id: 'fadeAll',   label: 'Fondu de sortie de tous les sons', def: ['Escape'], run: () => stopAll(state.fadeAll), live: true },
  { id: 'stopAll',   label: 'Arrêt immédiat de tous les sons', def: ['Shift+Escape'], run: () => stopAll(0), live: true },
  { id: 'prevSet',   label: 'Set précédent', def: ['ArrowLeft'], run: () => goSet(state.current - 1), repeat: true },
  { id: 'nextSet',   label: 'Set suivant', def: ['ArrowRight'], run: () => goSet(state.current + 1), repeat: true },
  { id: 'deleteSel', label: 'Supprimer les cartouches sélectionnées', def: ['Backspace', 'Delete', 'Mod+Backspace'], run: () => deleteSelected() },
  { id: 'undo',      label: 'Annuler la dernière suppression', def: ['Mod+Char:z'], run: () => undoDelete() },
  { id: 'selectAll', label: 'Tout sélectionner', def: ['Mod+Char:a'], run: () => setPicked(curSet().tiles.slice(0, cellCount(curSet())).filter(Boolean).map(t => t.id)) },
  { id: 'deselect',  label: 'Tout désélectionner', def: [], run: () => setPicked([]) },
  { id: 'editMode',  label: 'Mode édition (activer / désactiver)', def: [], run: () => toggleEditing() },
  { id: 'leftPanel', label: 'Afficher / masquer la liste des sets', def: [], run: () => togglePanel('left') },
  { id: 'rightPanel', label: 'Afficher / masquer les réglages du son', def: [], run: () => togglePanel('right') },
  { id: 'settings',  label: 'Ouvrir les Réglages', def: [], run: () => openSettings() },
  { id: 'toggleView', label: 'Basculer le set affiché : cartouchier / liste de lecture', def: [], run: () => setView(isList() ? 'grid' : 'list') },
  // Liste de lecture (actives seulement quand le set affiché est en liste ; les touches des cartouches y sont inactives)
  { id: 'listNext',  label: 'Liste : son suivant', def: ['Space'], run: () => listNext(), listOnly: true, live: true },
  { id: 'listPlay',  label: 'Liste : lancer le son sélectionné', def: ['Enter', 'NumpadEnter'], run: () => { const c = cursorTile(); if (c) playRow(c, !paused.has(c.id)); }, listOnly: true, live: true },
  { id: 'listToggle', label: 'Liste : lecture / pause', def: [], run: () => listToggle(), listOnly: true, live: true },
  { id: 'listPrev',  label: 'Liste : son précédent', def: [], run: () => listPrev(), listOnly: true, live: true },
  { id: 'listStop',  label: 'Liste : arrêter la liste', def: [], run: () => listStop(), listOnly: true, live: true },
  { id: 'listUp',    label: 'Liste : sélectionner le son au-dessus', def: ['ArrowUp'], run: () => moveCursor(-1), listOnly: true, repeat: true },
  { id: 'listDown',  label: 'Liste : sélectionner le son en dessous', def: ['ArrowDown'], run: () => moveCursor(1), listOnly: true, repeat: true },
];
const ACTION_BY_ID = Object.fromEntries(ACTIONS.map(a => [a.id, a]));
const MOD_KEYS = /^(Shift|Alt|Meta|Control|CapsLock|Fn|OS)/;
const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
function comboOf(e, useChar) {
  const mods = (e.metaKey || e.ctrlKey ? 'Mod+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '');
  if (useChar) {
    const k = (e.key || '').toLowerCase();
    if (k.length !== 1 || k === ' ') return null;
    return mods + 'Char:' + k;
  }
  return e.code ? mods + e.code : null;
}
function bindingsOf(id) {
  const o = state.shortcuts && state.shortcuts[id];
  return Array.isArray(o) ? o : ACTION_BY_ID[id].def;
}
function actionForEvent(e) {
  const a = comboOf(e, false), b = (e.metaKey || e.ctrlKey) ? comboOf(e, true) : null;
  const list = isList();
  for (const act of ACTIONS) {
    if (act.listOnly && !list) continue;
    const bs = bindingsOf(act.id);
    if ((a && bs.includes(a)) || (b && bs.includes(b))) return act;
  }
  return null;
}
function comboLabel(c) {
  if (!c) return '';
  const parts = c.split('+');
  const key = parts.pop();
  const m = { Mod: IS_MAC ? '⌘' : 'Ctrl+', Alt: IS_MAC ? '⌥' : 'Alt+', Shift: IS_MAC ? '⇧' : 'Maj+' };
  const named = { Escape: 'Échap', Backspace: '⌫', Delete: '⌦', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Enter: '↩', Space: 'Espace', Tab: '⇥', Home: '↖', End: '↘', PageUp: '⇞', PageDown: '⇟' };
  const k = key.startsWith('Char:') ? key.slice(5).toUpperCase() : named[key] || (/^F\d+$/.test(key) ? key : codeLabel(key));
  return parts.map(x => m[x] || x).join('') + k;
}
// À qui appartient déjà ce raccourci ? (action de l'appli ou cartouche du set affiché)
function shortcutOwner(combo, exceptAction, forTile) {
  const exc = exceptAction && ACTION_BY_ID[exceptAction];
  for (const act of ACTIONS) {
    if (act.id === exceptAction || (forTile && act.listOnly)) continue;
    if (bindingsOf(act.id).includes(combo)) return { action: act };
  }
  if (exc && exc.listOnly) return null;
  for (const set of state.sets) {
    const t = set.tiles.find((x, i) => x && x.key === combo && i < cellCount(set));
    if (t) return { tile: t, set };
  }
  return null;
}
function setBindings(id, list) {
  state.shortcuts = Object.assign({}, state.shortcuts);
  const def = ACTION_BY_ID[id].def;
  if (list.length === def.length && list.every((x, i) => x === def[i])) delete state.shortcuts[id];
  else state.shortcuts[id] = list.slice();
  save(); applyShortcutLabels();
}
// Les infobulles des boutons indiquent les raccourcis actuels
function applyShortcutLabels() {
  const k = id => bindingsOf(id).map(comboLabel).join(' ou ');
  const tip = (sel, base, id) => { const el = $(sel); if (el) el.title = base + (k(id) ? ` (${k(id)})` : ''); };
  tip('#fadeAllBtn', 'Fondu de sortie de tous les sons — durée réglable dans Réglages › Lecture', 'fadeAll');
  tip('#stopAllBtn', 'Arrêt immédiat de tous les sons, sans fondu', 'stopAll');
  tip('#editBtn', 'Mode édition : un clic sur une cartouche ouvre ses réglages au lieu de la lancer', 'editMode');
  tip('#menuBtn', 'Réglages : apparence, lecture, sorties audio, raccourcis, sauvegarde', 'settings');
  tip('#leftToggle', 'Afficher / masquer la liste des sets (panneau de gauche)', 'leftPanel');
  tip('#rightToggle', 'Afficher / masquer les réglages du son (panneau de droite)', 'rightPanel');
  tip('#viewBtn', 'Liste de lecture : ce set devient une playlist (un son à la fois, précédent / suivant, enchaînement). Recliquer pour revenir au cartouchier.', 'toggleView');
  const nav = [k('prevSet'), k('nextSet')].filter(Boolean).join(' / ');
  const st = $('#setTitle');
  if (st) st.title = 'Set affiché — cliquer pour afficher / masquer la liste des sets' + (nav ? ` (${nav} : set précédent / suivant)` : '');
  const fl = document.querySelector('label.row #fadeAll');
  if (fl && fl.previousSibling) fl.previousSibling.textContent = `Fondu général (${k('fadeAll') ? k('fadeAll') + ' et ' : ''}bouton fondu) `;
}
const undoHint = () => { const b = bindingsOf('undo'); return b.length ? ` · ${comboLabel(b[0])} pour annuler` : ''; };
function toggleEditing(on) {
  editing = on === undefined ? !editing : !!on;
  document.body.classList.toggle('editing', editing);
  $('#editBtn').classList.toggle('on', editing);
  layoutGrid();                             // la grille s'ouvre / se referme en douceur
}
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
    // liste : la pastille marque le son joué / non joué, sans le lancer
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
    if (e.target.closest('.tile.add')) return;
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
    const el = e.target.closest('.tile') || nearestTile(e.clientX, e.clientY);
    if (!el) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (isList()) { clearIns(); el.classList.add('ins-before'); return; }
    clearOver(el);
    el.classList.add('over');
    el.classList.toggle('over-replace', !el.classList.contains('empty'));
    setDragHover(+el.dataset.i);
  });
  grid.addEventListener('dragleave', e => {
    const el = e.target.closest('.tile');
    if (el && !el.contains(e.relatedTarget)) el.classList.remove('over', 'over-replace', 'ins-before');
  });
  grid.addEventListener('drop', e => {
    const el = e.target.closest('.tile') || nearestTile(e.clientX, e.clientY);
    if (!el) return;
    e.preventDefault(); e.stopPropagation();
    el.classList.remove('over', 'over-replace');
    clearOver(null);
    if (isList()) {
      clearIns(); fileDrag(false);
      const before = el.classList.contains('add') ? null : +el.dataset.i;
      collectDropped(e.dataTransfer).then(files => { if (files.length) addFilesList(files, before); });
      return;
    }
    const slot = +el.dataset.i;
    fileDrag(false);
    collectDropped(e.dataTransfer).then(files => { if (files.length) addFiles(files, slot); });
  });
  const fileDrag = on => {
    if (document.body.classList.contains('filedrag') === on) return;
    if (on) beginDragLayout();
    document.body.classList.toggle('filedrag', on);
    if (!on) endDragLayout();
    layoutGrid();
  };
  window.addEventListener('dragenter', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) fileDrag(true); });
  // garde-fou : certains navigateurs n'envoient pas toujours « dragleave » ; sans « dragover » pendant 600 ms, le glisser est fini
  let fileDragT = 0;
  window.addEventListener('dragover', e => {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    if (document.body.classList.contains('filedrag')) { clearTimeout(fileDragT); fileDragT = setTimeout(() => { clearOver(null); fileDrag(false); }, 600); }
  });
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
  $('#editBtn').addEventListener('click', () => toggleEditing());
  $('#viewBtn').addEventListener('click', () => setView(isList() ? 'grid' : 'list'));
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
    if (e.isComposing || scCapture) return;
    const tg = e.target;
    // Réglages ouverts : Échap ferme la fenêtre ; les cartouches et les commandes d'antenne restent actives
    // (sauf dans un champ, une liste ou un curseur), pas les commandes d'édition (supprimer, annuler…)
    const inDlg = menuDlg.open && (dlgActive || !!(tg && tg.closest && tg.closest('#menuDlg')));
    if (inDlg && e.code === 'Escape' && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) { e.preventDefault(); menuDlg.close(); return; }
    if (inDlg && tg && tg.closest && tg.closest('select, input, textarea, [contenteditable]')) return;
    if (isTyping(tg)) { if (e.key === 'Escape') tg.blur(); return; }
    if (press && press.drag && e.key === 'Escape') { e.preventDefault(); endDrag(); return; }
    if (!e.code || MOD_KEYS.test(e.code)) return;
    // les flèches restent aux curseurs (volume, réglages) quand l'un d'eux a le focus
    if (tg && tg.type === 'range' && /^Arrow|^Page|^Home|^End/.test(e.code)) return;
    const act = actionForEvent(e);
    if (act && ((inDlg && !act.live) || (press && press.drag && !act.live))) { e.preventDefault(); return; }   // pas pendant un glisser ni dans les Réglages
    if (act) {
      e.preventDefault();
      if (e.repeat && !act.repeat) return;
      if (act.live) wake();
      try { act.run(); } catch (err) { console.error(err); toast('Action impossible : ' + (err.message || err)); }
      return;
    }
    if (e.metaKey || e.ctrlKey) return;      // les autres raccourcis ⌘ restent au navigateur
    if (/^(Tab|Enter|NumpadEnter)$/.test(e.code)) return;
    if (isList()) return;                    // liste de lecture : pas de touches de cartouches
    wake();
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
    if (press && press.drag) endDrag();      // fenêtre quittée en plein glisser : on annule proprement
  });
  window.addEventListener('pagehide', flushSave);
  window.addEventListener('beforeunload', e => {
    flushSave();
    if (voices.size || (bk.handle && bk.dirty && bk.perm === 'granted')) {
      if (bk.dirty) writeBackup();
      e.preventDefault(); e.returnValue = '';
    }
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { flushSave(); if (bk.dirty) writeBackup(); } });
  try { new ResizeObserver(() => scheduleLayout()).observe(grid); }
  catch (e) { window.addEventListener('resize', scheduleLayout); }
  // Les enchaînements continuent même si l'onglet n'est pas au premier plan
  setInterval(tickQueues, 40);
}

async function preload() {
  const order = [curSet(), ...state.sets.filter(s => s !== curSet())];
  for (const s of order) for (const t of s.tiles) {
    if (t && t.fileId && !buffers.has(t.fileId)) { try { await loadBuffer(t.fileId); } catch (e) { /* rien */ } }
  }
}

// ---------- Sauvegarde permanente (Chrome / Edge) ----------
// L'emplacement est choisi une fois ; ensuite chaque modification y est écrite
// automatiquement (quelques secondes après la dernière modification).
// Format dossier (recommandé) : <dossier>/cartouchier.json (sets, réglages, notes)
// + <dossier>/sons/<id>__<nom du fichier> (les sons tels quels, écrits une seule fois).
// Un son n'est jamais modifié sur place (une édition crée un nouveau son) : seuls les nouveaux sons
// sont écrits, et ceux qui ne servent plus sont retirés. L'ancien format (un seul .json) reste géré.
// Fiabilité : un fichier écrit en échec est retiré (jamais de son vide ou tronqué pris pour bon),
// cartouchier.json est écrit en dernier, et en cas d'échec un nouvel essai est automatique.
const CAN_FS = typeof window.showDirectoryPicker === 'function';
const BK_JSON = 'cartouchier.json', BK_DIR = 'sons';
const bk = { handle: null, perm: 'none', dirty: false, timer: null, writing: false, last: 0, error: '', progress: '', retries: 0 };
const bkMeta = new Map();   // id -> { name, type } des sons (pour réécrire le .json sans relire l'audio)
const isFolder = () => !!(bk.handle && bk.handle.kind === 'directory');
const b64Cache = new Map();   // sons déjà encodés, pour ne pas tout réencoder à chaque sauvegarde
async function fileB64(id) {
  if (b64Cache.has(id)) return b64Cache.get(id);
  const rec = await getFile(id);
  if (!rec) return null;
  const v = { name: rec.name, type: rec.type, data: await abToB64(rec.data) };
  b64Cache.set(id, v);
  return v;
}
async function buildBackupBlob() {
  const used = usedFileIds();
  const parts = ['{"app":"cartouchier","version":3,"savedAt":', JSON.stringify(new Date().toISOString()),
    ',"state":', JSON.stringify(state), ',"files":{'];
  let first = true;
  for (const id of used) {
    const f = await fileB64(id);
    if (!f) continue;
    parts.push((first ? '' : ',') + JSON.stringify(id) + ':' + JSON.stringify(f));
    first = false;
  }
  parts.push('}}');
  for (const id of [...b64Cache.keys()]) if (!used.has(id)) b64Cache.delete(id);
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
// écrit un fichier en entier, ou rien : en cas d'échec, l'écriture est annulée
async function writeWhole(fh, data) {
  const w = await fh.createWritable();
  try { await w.write(data); await w.close(); }
  catch (e) { try { await w.abort(); } catch (err) { /* rien */ } throw e; }
}
async function writeFolder(dir) {
  const used = usedFileIds();
  const sons = await dir.getDirectoryHandle(BK_DIR, { create: true });
  const have = new Map();   // id -> nom du fichier déjà présent (et complet)
  for await (const [name, h] of sons.entries()) {
    if (h.kind !== 'file' || !name.includes('__')) continue;
    let size = 1;
    try { size = (await h.getFile()).size; } catch (e) { /* illisible : on le réécrit */ size = 0; }
    if (size > 0) have.set(name.slice(0, name.indexOf('__')), name);
    else { try { await sons.removeEntry(name); } catch (e) { /* rien */ } }   // fichier vide (écriture interrompue)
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
        try { await writeWhole(fh, rec.data); }
        catch (e) { try { await sons.removeEntry(name); } catch (err) { /* rien */ } throw e; }
        have.set(id, name);
      }
    }
    const m = bkMeta.get(id);
    files[id] = { name: m.name, type: m.type, path: BK_DIR + '/' + name };
  }
  bk.progress = '';
  const json = JSON.stringify({ app: 'cartouchier', version: 4, savedAt: new Date().toISOString(), state, files });
  const jh = await dir.getFileHandle(BK_JSON, { create: true });
  await writeWhole(jh, new Blob([json], { type: 'application/json' }));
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
  try { bk.handle = (await DB.get('kv', 'backupHandle')) || null; } catch (e) { bk.handle = null; }
  if (bk.handle && typeof bk.handle.queryPermission !== 'function') bk.handle = null;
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
    else await writeWhole(bk.handle, await buildBackupBlob());   // ancien format : un seul fichier .json
    bk.last = Date.now(); bk.error = ''; bk.retries = 0;
  } catch (e) {
    console.warn(e);
    bk.error = (e && (e.message || e.name)) || 'erreur';
    bk.dirty = true;
    // nouvel essai automatique : 5 s, 15 s, 30 s puis toutes les minutes
    bk.retries = (bk.retries || 0) + 1;
    const delay = [5, 15, 30][bk.retries - 1] || 60;
    clearTimeout(bk.timer);
    bk.timer = setTimeout(writeBackup, delay * 1000);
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
  bk.handle = h; bk.perm = 'granted'; bk.error = ''; bk.retries = 0;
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
  bk.handle = null; bk.dirty = false; bk.error = ''; bk.retries = 0; clearTimeout(bk.timer);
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
    else if (bk.error) { txt = `Échec de la sauvegarde dans « ${name} » (nouvel essai automatique) : cliquer pour réessayer maintenant`; cls = 'warn'; }
    else if (bk.dirty) txt = 'Modifications en attente de sauvegarde…';
    else if (bk.last) txt = `Sauvegardé dans « ${name} » à ${hhmm(bk.last)}`;
    else txt = `Sauvegarde : « ${name} »`;
  }
  st.hidden = !has;
  st.textContent = txt;
  st.className = 'bk-stat ' + cls;
  updateStatus();
  // Réglages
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
        : bk.error ? `Dernière tentative en échec : ${bk.error}. Le Cartouchier réessaie automatiquement ; le contenu reste enregistré dans le navigateur. Si l’échec persiste, vérifiez que le dossier n’a pas été déplacé ou renommé (sinon choisissez-le à nouveau).`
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

// ---------- Fenêtre Réglages : onglets, confirmation d'enregistrement, raccourcis ----------
function setSettingsTab(tab) {
  if (!document.querySelector(`[data-pane-st="${tab}"]`)) tab = 'look';
  state.ui.stTab = tab;
  document.querySelectorAll('.st-tabs [data-st]').forEach(b => {
    const on = b.dataset.st === tab;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  document.querySelectorAll('[data-pane-st]').forEach(p => { p.hidden = p.dataset.paneSt !== tab; if (!p.hidden) p.scrollTop = 0; });
}
// Confirmation visuelle : chaque modification faite dans les Réglages est signalée
// une fois réellement enregistrée (ou en échec), à côté du titre et sur le réglage lui-même.
let stPending = null;
function markSettingChanged(el) {
  if (!menuDlg.open || !el) return;
  stPending = el.closest('label, .row, .tg, .sc-row, .theme-row, .save-theme, .outs > div, .bk-box') || el;
  const tick = $('#saveTick');
  tick.textContent = 'Enregistrement…'; tick.className = 'save-tick busy';
}
function settingsSaved(ok, stored) {
  if (!stPending || !menuDlg.open) { stPending = null; return; }
  const el = stPending; stPending = null;
  const tick = $('#saveTick');
  const cls = !ok ? 'bad' : stored ? 'ok' : 'warn';
  tick.textContent = !ok ? '⚠ Échec de l’enregistrement — nouvel essai…'
    : stored ? `✓ Modification enregistrée · ${hhmm(Date.now())}`
      : '✓ Appliqué (non conservé : stockage du navigateur indisponible)';
  tick.className = 'save-tick ' + cls;
  el.classList.remove('st-ok', 'st-bad');
  void el.offsetWidth;                       // relance l'animation
  el.classList.add(ok ? 'st-ok' : 'st-bad');
  clearTimeout(el._stT);
  el._stT = setTimeout(() => el.classList.remove('st-ok', 'st-bad'), 1400);
}
function bindSettingsShell() {
  document.querySelectorAll('.st-tabs [data-st]').forEach(b => b.addEventListener('click', () => { setSettingsTab(b.dataset.st); save(); }));
  // toute saisie dans les Réglages attend sa confirmation d'enregistrement
  const pend = e => { if (e.target.closest('.st-pane')) markSettingChanged(e.target); };
  menuDlg.addEventListener('input', pend);
  menuDlg.addEventListener('change', pend);
  saveListeners.add(settingsSaved);
  menuDlg.addEventListener('cancel', e => { if (scCapture) e.preventDefault(); });
  menuDlg.addEventListener('close', () => { if (scCapture) endCapture(); dlgActive = false; $('#menuBtn').classList.remove('on'); });
  $('#scList').addEventListener('click', e => {
    const row = e.target.closest('.sc-row');
    if (!row) return;
    const id = row.dataset.id;
    const rm = e.target.closest('[data-rm]');
    if (rm) {
      markSettingChanged(row);
      setBindings(id, bindingsOf(id).filter(c => c !== rm.dataset.rm));
      fillShortcuts();
      return;
    }
    if (e.target.closest('.sc-add')) { startCapture(id); return; }
    if (e.target.closest('.sc-def')) {
      // rétablir le défaut seulement si ses touches sont libres
      const busy = ACTION_BY_ID[id].def.map(c => [c, shortcutOwner(c, id)]).filter(([, o]) => o);
      if (busy.length) { scMsg(id, `${comboLabel(busy[0][0])} est déjà pris par ${ownerName(busy[0][1])}`); return; }
      markSettingChanged(row);
      setBindings(id, ACTION_BY_ID[id].def);
      fillShortcuts();
    }
  });
  armed($('#scReset'), 'Confirmer', () => {
    const clash = ACTIONS.flatMap(a => a.def.map(c => [c, shortcutOwner(c, a.id)])).find(([, o]) => o && o.tile);
    if (clash) { toast(`Impossible : ${comboLabel(clash[0])} est utilisé par la cartouche « ${tileName(clash[1].tile)} »`); return; }
    markSettingChanged($('#scList'));
    state.shortcuts = {};
    save(); applyShortcutLabels(); fillShortcuts();
  });
}
const ownerName = o => (o.action ? `« ${o.action.label} »` : `la cartouche « ${tileName(o.tile)} »${o.set !== curSet() ? ` (set « ${o.set.name} »)` : ''}`);
function fillShortcuts() {
  $('#scList').innerHTML = ACTIONS.map(a => {
    const bs = bindingsOf(a.id);
    const isDef = bs.length === a.def.length && bs.every((x, i) => x === a.def[i]);
    return `<div class="sc-row" data-id="${a.id}"><span class="sc-label">${esc(a.label)}</span>` +
      `<span class="sc-keys">${bs.map(c => `<span class="sc-chip"><kbd>${esc(comboLabel(c))}</kbd><button type="button" data-rm="${esc(c)}" title="Retirer ce raccourci" aria-label="Retirer ${esc(comboLabel(c))}">✕</button></span>`).join('') || '<span class="sc-none">aucun</span>'}` +
      `<button type="button" class="sc-add btn small" title="Ajouter un raccourci">＋</button>` +
      (isDef ? '' : `<button type="button" class="sc-def btn small" title="Rétablir le raccourci par défaut${a.def.length ? ' (' + esc(a.def.map(comboLabel).join(', ')) + ')' : ''}">↺</button>`) +
      `</span><span class="sc-msg hint" aria-live="polite"></span></div>`;
  }).join('');
}
function scMsg(id, txt) {
  const m = document.querySelector(`.sc-row[data-id="${id}"] .sc-msg`);
  if (m) { m.textContent = txt; m.classList.add('bad'); }
}
// Capture d'un nouveau raccourci
let scCapture = null;
const RESERVED = ['Mod+Char:q', 'Mod+Char:w', 'Mod+Char:t', 'Mod+Char:n', 'Mod+Char:r', 'Mod+Char:l', 'Mod+Shift+Char:t', 'Mod+Tab', 'Mod+Char:h', 'Mod+Char:m'];
function startCapture(id) {
  endCapture();
  const row = document.querySelector(`.sc-row[data-id="${id}"]`);
  if (!row) return;
  const btn = row.querySelector('.sc-add');
  btn.textContent = 'Appuyez sur une touche… (Échap : annuler)';
  btn.classList.add('capturing');
  row.querySelector('.sc-msg').textContent = '';
  scCapture = { id, row, handler: e => onCaptureKey(e) };
  window.addEventListener('keydown', scCapture.handler, true);
}
function endCapture() {
  if (!scCapture) return;
  window.removeEventListener('keydown', scCapture.handler, true);
  const btn = scCapture.row.querySelector('.sc-add');
  if (btn) { btn.textContent = '＋'; btn.classList.remove('capturing'); }
  scCapture = null;
}
function onCaptureKey(e) {
  e.preventDefault(); e.stopPropagation();
  if (!scCapture || e.repeat || !e.code || MOD_KEYS.test(e.code)) return;
  const { id, row } = scCapture;
  if (e.code === 'Escape' && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) { endCapture(); return; }
  // lettre avec ⌘ : on retient la lettre (indépendant de la disposition) ; sinon la touche physique
  const combo = (e.metaKey || e.ctrlKey) && (e.key || '').length === 1 && e.key !== ' ' ? comboOf(e, true) : comboOf(e, false);
  endCapture();
  if (!combo) return;
  if (RESERVED.includes(combo)) { scMsg(id, `${comboLabel(combo)} est réservé au navigateur et ne peut pas être utilisé.`); return; }
  if (bindingsOf(id).includes(combo)) { scMsg(id, `${comboLabel(combo)} est déjà associé à cette action.`); return; }
  const own = shortcutOwner(combo, id);
  if (own) { scMsg(id, `${comboLabel(combo)} est déjà utilisé par ${ownerName(own)} : retirez-le d’abord.`); return; }
  markSettingChanged(row);
  setBindings(id, bindingsOf(id).concat(combo));
  fillShortcuts();
}
function normalizeShortcuts(sc) {
  const out = {};
  if (!sc || typeof sc !== 'object') return out;
  for (const a of ACTIONS) {
    const v = sc[a.id];
    if (Array.isArray(v)) out[a.id] = [...new Set(v.filter(x => typeof x === 'string' && x && x.length < 40))];
  }
  return out;
}

// ---------- Poignées des panneaux latéraux (largeur réglable, double-clic : largeur par défaut) ----------
// Limites reprises de la version du 2-3 décembre : la largeur maximale suit la fenêtre
// pour laisser toujours au moins 320 px à la grille ; réajustée quand la fenêtre change de taille.
const PANEL_W = { left: { def: 230, min: 180, max: 480 }, right: { def: 380, min: 320, max: 760 } };
function panelW(side) {
  const p = PANEL_W[side];
  const max = Math.min(p.max, Math.max(p.min, window.innerWidth - 320));
  return clamp(Math.round(+state.ui[side + 'W'] || p.def), p.min, max);
}
function applySideWidths() {
  document.documentElement.style.setProperty('--left-w', panelW('left') + 'px');
  document.documentElement.style.setProperty('--right-w', panelW('right') + 'px');
}
// contenu du panneau des réglages redessiné en continu pendant le glisser (formes d'onde)
let sideRaf = 0;
function redrawSide() {
  if (sideRaf) return;
  sideRaf = requestAnimationFrame(() => {
    sideRaf = 0;
    try { if (edTile()) { drawEq.dirty = true; drawEq(); drawCompCurve(); drawWave(); drawLsWave(); fillEdSub(); } } catch (e) { /* rien */ }
  });
}
function bindSideGrips() {
  document.querySelectorAll('.side-grip').forEach(grip => {
    const side = grip.dataset.side;
    let drag = null;
    grip.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault();
      try { grip.setPointerCapture(e.pointerId); } catch (err) { /* rien */ }
      drag = { x: e.clientX, w: panelW(side), id: e.pointerId };
      grip.classList.add('drag');
      document.body.classList.add('resizing-x');
    });
    grip.addEventListener('pointermove', e => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x;
      state.ui[side + 'W'] = drag.w + (side === 'left' ? dx : -dx);
      state.ui[side + 'W'] = panelW(side);
      applySideWidths(); redrawSide();
    });
    const up = e => {
      if (!drag || (e && e.pointerId !== drag.id)) return;
      drag = null;
      grip.classList.remove('drag');
      document.body.classList.remove('resizing-x');
      save(); redrawTileWaves(); redrawSide();
    };
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', up);
    grip.addEventListener('lostpointercapture', up);
    grip.addEventListener('dblclick', () => { state.ui[side + 'W'] = PANEL_W[side].def; applySideWidths(); save(); redrawTileWaves(); redrawSide(); });
  });
  window.addEventListener('resize', applySideWidths);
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
    ['tile-base', 'Fond des cartouches'], ['tile-ink', 'Texte des cartouches (titre, temps)'], ['mix', 'Intensité de la couleur des cartouches', 'range'] ] },
  { title: 'Raccourcis sur les cartouches', items: [
    ['keyStyle', 'Style', 'select', [['frame', 'Encadré'], ['solid', 'Pastille pleine'], ['text', 'Texte seul'], ['none', 'Masqué']]],
    ['keySize', 'Taille', 'select', [['s', 'Petite'], ['m', 'Moyenne'], ['l', 'Grande']]],
    ['key-ink', 'Couleur du raccourci'], ['key-bg', 'Fond du raccourci'] ] },
  { title: 'Horloge', items: [
    ['clock', 'Chiffres et secondes allumées'], ['clock-face', 'Fond de l’horloge'] ] },
];
const THEME_KEYS = THEME_GROUPS.flatMap(g => g.items).filter(x => !x[2]).map(x => [x[0], x[1]]);
const THEME_DEFAULTS = { clock: '#ff2a1f', 'clock-face': '#0a0a0a', 'key-ink': '#ffffff', 'key-bg': '#000000', 'tile-ink': '#ffffff', keyStyle: 'frame', keySize: 'm' };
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
  // ombre du texte des cartouches : sombre sous un texte clair, claire sous un texte foncé
  root.setProperty('--tile-shadow', luminance(v['tile-ink'] || THEME_DEFAULTS['tile-ink']) > 0.45 ? '0 1px 2px rgba(0,0,0,.5)' : '0 1px 1px rgba(255,255,255,.35)');
  root.setProperty('--scheme', v.scheme || 'dark');
  const m = document.querySelector('meta[name=theme-color]');
  if (m) m.content = v.panel || '#121316';
  try { redrawTileWaves(); } catch (e) { /* pas encore prêt */ }
}
function luminance(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return 1;
  const n = parseInt(m[1], 16), ch = x => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
  return 0.2126 * ch(n >> 16 & 255) + 0.7152 * ch(n >> 8 & 255) + 0.0722 * ch(n & 255);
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
      // chaque couleur peut être remplacée par « transparent » (le bouton à damier)
      const cur = val(k) || '#000000', tr = cur === 'transparent';
      const hex = tr ? opaqueFor(k) : cur;
      return `<label class="${tr ? 'is-tr' : ''}"><span class="tg-sw"><input type="color" data-k="${k}" value="${esc(hex)}"><button type="button" class="tg-tr checker${tr ? ' on' : ''}" data-tr="${k}" aria-pressed="${tr}" title="${tr ? 'Transparent — cliquer pour revenir à une couleur' : 'Rendre transparent à la place de la couleur'}" aria-label="Transparent"></button></span>${esc(l)}${tr ? ' <span class="hint">(transparent)</span>' : ''}</label>`;
    }).join('') + '</fieldset>').join('');
  const saved = !t.vars && (state.themes || []).find(x => x.id === t.base);
  $('#themeDel').hidden = !saved;
  if (!$('#themeName').value && saved) $('#themeName').value = saved.name;
  $('#themeHint').textContent = t.vars
    ? 'Thème modifié : donnez-lui un nom et enregistrez-le pour le retrouver dans la liste.'
    : saved ? 'Thème enregistré. Modifiez une couleur puis réenregistrez sous le même nom pour le mettre à jour.'
      : 'Choisissez un thème proposé, ou modifiez les couleurs pour créer le vôtre.';
}
// Dernière couleur opaque de chaque réglage, pour revenir d'un « transparent »
const themeOpaque = {};
const isHex = c => /^#[0-9a-f]{6}$/i.test(String(c || ''));
function opaqueFor(k) {
  if (isHex(themeOpaque[k])) return themeOpaque[k];
  const id = (state.theme || {}).base;
  const ut = (state.themes || []).find(x => x.id === id);
  const base = (ut && ut.vars) || (THEMES[id] || THEMES.studio).v || {};
  if (isHex(base[k])) return base[k];
  return isHex(THEME_DEFAULTS[k]) ? THEME_DEFAULTS[k] : '#000000';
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
  $('#themeVars').addEventListener('click', e => {
    const b = e.target.closest('[data-tr]');
    if (!b) return;
    e.preventDefault();
    const k = b.dataset.tr;
    const cur = currentThemeVars()[k];
    if (cur === 'transparent') editThemeVar(k, opaqueFor(k));
    else { if (isHex(cur)) themeOpaque[k] = cur; editThemeVar(k, 'transparent'); }
    fillThemeUI();
  });
  $('#themeSave').addEventListener('click', () => {
    const name = $('#themeName').value.trim();
    if (!name) { toast('Donnez un nom au thème'); $('#themeName').focus(); return; }
    const vars = Object.assign({}, currentThemeVars());
    state.themes = state.themes || [];
    let th = state.themes.find(x => x.name.toLowerCase() === name.toLowerCase());
    if (th) th.vars = vars;
    else { th = { id: 'u-' + uid(), name, vars }; state.themes.push(th); }
    state.theme = { base: th.id, vars: null };
    markSettingChanged($('#themeSave'));
    save(); fillThemeUI();
    toast(`Thème « ${name} » enregistré`);
  });
  armed($('#themeDel'), 'Confirmer', () => {
    const id = (state.theme || {}).base;
    state.themes = (state.themes || []).filter(x => x.id !== id);
    state.theme = { base: 'studio', vars: null };
    $('#themeName').value = '';
    markSettingChanged($('#themeSel'));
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
const APP_VERSION = '41';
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
// Avant la fin du démarrage : bandeau d'erreur. Ensuite : l'erreur est signalée discrètement
// (le direct continue), au plus une fois toutes les 10 s.
let booted = false, lastErrToast = 0;
function runtimeError(msg) {
  console.error(msg);
  if (!booted) { bootError(msg); return; }
  if (performance.now() - lastErrToast < 10000) return;
  lastErrToast = performance.now();
  try { toast('Incident sans gravité : ' + msg + ' — l’appli continue. Si cela se répète, rechargez quand rien n’est à l’antenne.'); } catch (e) { /* rien */ }
}
window.addEventListener('error', e => runtimeError(`${e.message} (${(e.filename || '').split('/').pop()}:${e.lineno})`));
window.addEventListener('unhandledrejection', e => { const r = e.reason; if (r && r.name === 'AbortError') return; console.warn(r); });

// ---------- Horloge de studio ----------
// Cadran carré, heures:minutes en chiffres à 7 segments, 60 points sur le cercle
// qui s'allument une à une avec les secondes (remis à zéro à chaque minute).
// Heure : celle de l'appareil corrigée d'un écart, mesuré sur le réseau (automatique)
// ou réglé à la main (manuel).
const SEG7 = { 0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg' };
const clk = { el: null, dots: [], digits: [], colon: [], last: -1, syncing: false, timer: 0, err: '' };
const clockOffset = () => { const c = state.clock || {}; return c.mode === 'manual' ? (+c.manOffset || 0) : (+c.netOffset || 0); };
const clockNow = () => Date.now() + clockOffset();
function seg7Paths(x0, y0) {
  const w = 26, h = 50, t = 5.6, g = 0.9, ht = t / 2;
  const H = (cy, x1, x2) => `${x1},${cy} ${x1 + ht},${cy - ht} ${x2 - ht},${cy - ht} ${x2},${cy} ${x2 - ht},${cy + ht} ${x1 + ht},${cy + ht}`;
  const V = (cx, y1, y2) => `${cx},${y1} ${cx + ht},${y1 + ht} ${cx + ht},${y2 - ht} ${cx},${y2} ${cx - ht},${y2 - ht} ${cx - ht},${y1 + ht}`;
  const L = ht, R = w - ht, T = ht, M = h / 2, B = h - ht;
  const segs = {
    a: H(T, L + g, R - g), g: H(M, L + g, R - g), d: H(B, L + g, R - g),
    f: V(L, T + g, M - g), b: V(R, T + g, M - g), e: V(L, M + g, B - g), c: V(R, M + g, B - g),
  };
  return Object.entries(segs).map(([k, pts]) => `<polygon class="seg7 off" data-s="${k}" points="${pts}" transform="translate(${x0} ${y0})"/>`).join('');
}
function buildClock() {
  const el = $('#clock');
  if (!el) return;
  let dots = '';
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * Math.PI * 2 - Math.PI / 2;
    dots += `<circle class="sd" cx="${(100 + 83 * Math.cos(a)).toFixed(2)}" cy="${(100 + 83 * Math.sin(a)).toFixed(2)}" r="3.3"/>`;
  }
  const xs = [31, 62, 112, 143], y = 75;
  el.innerHTML = `<svg viewBox="0 0 200 200" aria-hidden="true">
    <rect class="frame" x="1" y="1" width="198" height="198" rx="12"/>
    <g class="dots">${dots}</g>
    <g class="digits" transform="translate(100 100) scale(.9) translate(-100 -100) skewX(-6) translate(10.5 0)">
      ${xs.map((x, i) => `<g data-d="${i}">${seg7Paths(x, y)}</g>`).join('')}
      <circle class="seg7 colon" cx="100" cy="88" r="3.4"/><circle class="seg7 colon" cx="97.5" cy="112" r="3.4"/>
    </g></svg>`;
  clk.el = el;
  clk.dots = [...el.querySelectorAll('.sd')];
  clk.digits = [...el.querySelectorAll('[data-d]')].map(g => Object.fromEntries([...g.querySelectorAll('[data-s]')].map(p => [p.dataset.s, p])));
  clk.last = -1;
}
function clockFrame(force) {
  if (!clk.el || clk.el.hidden) return;
  const now = clockNow();
  const sec = Math.floor(now / 1000);
  if (sec === clk.last && !force) return;
  clk.last = sec;
  const d = new Date(now);
  const s = d.getSeconds();
  for (let i = 0; i < 60; i++) clk.dots[i].classList.toggle('on', i <= s);
  const hh = d.getHours(), mm = d.getMinutes();
  const txt = [hh < 10 ? null : Math.floor(hh / 10), hh % 10, Math.floor(mm / 10), mm % 10];
  txt.forEach((n, i) => {
    const on = n == null ? '' : SEG7[n];
    for (const [k, p] of Object.entries(clk.digits[i])) p.classList.toggle('off', !on.includes(k));
  });
  const p2 = n => String(n).padStart(2, '0');
  clk.el.setAttribute('aria-label', `Horloge : ${p2(hh)} h ${p2(mm)} min ${p2(s)} s`);
}
function applyClock() {
  const c = state.clock;
  if (!clk.el) buildClock();
  if (!clk.el) return;
  clk.el.hidden = !c.show;
  clk.el.classList.toggle('noframe', c.frame === false);
  const tr = $('#topRight');
  if (tr) tr.classList.toggle('with-clock', !!c.show);
  clk.el.classList.toggle('unsync', c.mode === 'auto' && !c.netAt);
  clockFrame(true);
}
// --- Synchronisation sur le réseau ---
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function fetchTimeout(url, opts, ms) {
  const ac = new AbortController();
  const id = setTimeout(() => ac.abort(), ms);
  try { return await fetch(url, Object.assign({ signal: ac.signal }, opts)); } finally { clearTimeout(id); }
}
// 1) En-tête Date du serveur qui héberge l'appli (même origine) : précise à la seconde,
//    affinée en croisant plusieurs mesures prises à des instants différents de la seconde.
async function syncFromOrigin() {
  if (!location.protocol.startsWith('http')) return null;
  let lo = -Infinity, hi = Infinity, n = 0;
  const waits = [0, 330, 410, 270, 390, 230, 360];
  for (const w of waits) {
    if (w) await sleep(w);
    const t0 = Date.now();
    let r;
    try { r = await fetchTimeout(location.pathname + '?horloge=' + t0, { method: 'HEAD', cache: 'no-store' }, 4000); } catch (e) { if (!n) throw e; break; }
    const t1 = Date.now();
    const D = Date.parse(r.headers.get('Date') || '');
    if (!isFinite(D) || t1 - t0 > 3000) continue;
    // le serveur a daté la réponse entre t0 et t1, avec une heure comprise dans [D, D + 1 s[
    const nlo = Math.max(lo, D - t1), nhi = Math.min(hi, D + 1000 - t0);
    if (nlo > nhi) continue;      // mesure incohérente (cache intermédiaire…) : ignorée
    lo = nlo; hi = nhi; n++;
  }
  if (!n) return null;
  return { offset: (lo + hi) / 2, acc: (hi - lo) / 2 };
}
// 2) Service d'heure public (appli ouverte en fichier local, ou serveur sans en-tête Date)
async function syncFromApi() {
  const apis = [
    ['https://timeapi.io/api/time/current/zone?timeZone=UTC', j => Date.parse(String(j.dateTime).replace(/(\.\d{3})\d*$/, '$1') + 'Z')],
    ['https://worldtimeapi.org/api/timezone/Etc/UTC', j => Date.parse(j.utc_datetime)],
  ];
  for (const [url, parse] of apis) {
    try {
      let best = null;
      for (let i = 0; i < 3; i++) {
        const t0 = Date.now();
        const j = await (await fetchTimeout(url, { cache: 'no-store' }, 5000)).json();
        const t1 = Date.now();
        const T = parse(j);
        if (!isFinite(T)) break;
        const m = { offset: T - (t0 + t1) / 2, acc: (t1 - t0) / 2 };
        if (!best || m.acc < best.acc) best = m;
      }
      if (best) return best;
    } catch (e) { /* service suivant */ }
  }
  return null;
}
async function clockSync(manual) {
  if (clk.syncing) return;
  if (navigator.onLine === false) { clk.err = 'hors ligne'; fillClockStat(); if (manual) toast('Hors ligne : synchronisation impossible'); return; }
  clk.syncing = true; clk.err = ''; fillClockStat();
  let r = null;
  try { r = await syncFromOrigin(); } catch (e) { /* on essaie le service public */ }
  if (!r || r.acc > 600) { const a = await syncFromApi(); if (a && (!r || a.acc < r.acc)) r = a; }
  clk.syncing = false;
  if (r) {
    const c = state.clock;
    c.netOffset = Math.round(r.offset); c.netAcc = Math.round(r.acc); c.netAt = Date.now();
    save(); applyClock();
    if (manual) toast(`Horloge synchronisée (précision ±${fmtMs(c.netAcc)})`);
  } else {
    clk.err = 'serveur d’heure injoignable';
    if (manual) toast('Synchronisation impossible : serveur d’heure injoignable');
  }
  fillClockStat();
}
const fmtMs = ms => ms < 1000 ? Math.round(ms) + ' ms' : (ms / 1000).toFixed(1).replace('.', ',') + ' s';
const fmtOff = ms => (ms >= 0 ? '+' : '−') + (Math.abs(ms) / 1000).toFixed(Math.abs(ms) < 10000 ? 2 : 0).replace('.', ',') + ' s';
function scheduleClockSync() {
  clearInterval(clk.timer);
  if (state.clock.mode !== 'auto') return;
  clk.timer = setInterval(() => { if (state.clock.mode === 'auto') clockSync(); }, 30 * 60 * 1000);
}
function fillClockStat() {
  const c = state.clock, el = $('#clockStat');
  if (!el) return;
  const hm = t => new Date(t + clockOffset()).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  let txt;
  if (clk.syncing) txt = 'Synchronisation en cours…';
  else if (c.netAt) {
    txt = `Synchronisée à ${hm(c.netAt)} (précision ±${fmtMs(c.netAcc || 0)}) · écart avec l’ordinateur : ${fmtOff(c.netOffset || 0)}`;
    if (clk.err) txt += ` · dernier essai : ${clk.err}`;
  } else txt = clk.err ? `Pas encore synchronisée (${clk.err}) : heure de l’ordinateur en attendant` : 'Pas encore synchronisée : heure de l’ordinateur en attendant';
  el.textContent = txt;
  const m = $('#clockManStat');
  if (m) m.textContent = (c.manOffset ? `Écart réglé par rapport à l’ordinateur : ${fmtOff(c.manOffset)}` : 'Heure de l’ordinateur, sans correction') + ' · l’heure suit l’horloge de l’ordinateur à partir du réglage.';
}
function fillClockUI() {
  const c = state.clock;
  $('#clockShow').checked = !!c.show;
  $('#clockFrame').checked = c.frame !== false;
  $('#clockFrame').disabled = !c.show;
  $('#clockMode').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === c.mode));
  $('#clockAuto').hidden = c.mode !== 'auto';
  $('#clockMan').hidden = c.mode !== 'manual';
  if (document.activeElement !== $('#clockTime')) {
    const d = new Date(clockNow() + 60000);   // proposé : la minute suivante, pour régler sur un top
    $('#clockTime').value = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:00`;
  }
  fillClockStat();
}
function setManOffset(ms) {
  const c = state.clock;
  c.manOffset = Math.round(ms);
  save(); applyClock(); fillClockStat();
}
function bindClock() {
  buildClock();
  applyClock();
  $('#clock').addEventListener('click', () => {
    openSettings('look');
    setTimeout(() => { const h = $('#clockSec'); if (h) h.scrollIntoView({ block: 'start', behavior: 'smooth' }); }, 30);
  });
  $('#clockShow').addEventListener('change', e => { state.clock.show = e.target.checked; save(); applyClock(); fillClockUI(); });
  $('#clockFrame').addEventListener('change', e => { state.clock.frame = e.target.checked; save(); applyClock(); });
  $('#clockMode').addEventListener('click', e => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    const c = state.clock;
    if (b.dataset.v === c.mode) return;
    // en passant en manuel, on garde l'heure affichée (pas de saut)
    if (b.dataset.v === 'manual') c.manOffset = c.netAt ? c.netOffset : 0;
    c.mode = b.dataset.v;
    save(); applyClock(); fillClockUI(); scheduleClockSync();
    if (c.mode === 'auto') clockSync(true);
  });
  $('#clockSync').addEventListener('click', () => clockSync(true));
  $('#clockSet').addEventListener('click', () => {
    const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec($('#clockTime').value || '');
    if (!m) { toast('Saisissez une heure (hh:mm:ss)'); return; }
    const now = Date.now();
    const d = new Date(now + clockOffset());
    d.setHours(+m[1], +m[2], +(m[3] || 0), 0);
    let target = d.getTime();
    const cur = now + clockOffset();
    if (target - cur > 12 * 3600e3) target -= 24 * 3600e3;   // autour de minuit : le jour le plus proche
    if (cur - target > 12 * 3600e3) target += 24 * 3600e3;
    setManOffset(target - now);
    toast('Horloge réglée');
  });
  $('#clockMan').addEventListener('click', e => {
    const b = e.target.closest('[data-clk]');
    if (b) setManOffset((state.clock.manOffset || 0) + +b.dataset.clk);
  });
  $('#clockTop').addEventListener('click', () => {
    const cur = clockNow();
    setManOffset((state.clock.manOffset || 0) + Math.round(cur / 60000) * 60000 - cur);
    toast('Secondes calées sur le top');
  });
  $('#clockDev').addEventListener('click', () => setManOffset(0));
  window.addEventListener('online', () => { if (state.clock.mode === 'auto') clockSync(); });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { clockFrame(true); if (state.clock.mode === 'auto' && Date.now() - (state.clock.netAt || 0) > 30 * 60 * 1000) clockSync(); }
  });
  scheduleClockSync();
  if (state.clock.mode === 'auto') setTimeout(() => clockSync(), 1500);
}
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
  const steps = [applyTheme, initAudio, bindUI, bindEditor, bindFx, bindSetPanel, bindMenu, bindMenuControls, bindGrip, bindSideGrips, applySideWidths, applyShortcutLabels, bindTips, bindTheme, bindBackup, bindColorPicker, syncMaster, bindClock,
    applyPanels, applyOnairH, render, fillEditor, renderPills, updateStatus];
  for (const f of steps) {
    try { f(); } catch (e) { bootError(`Étape « ${f.name} » : ${e.message}`); }
  }
  booted = true;
  requestAnimationFrame(frame);
  preload();
  if (!window.__INLINE__ && 'serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}
init();
}
