/**
 * KÜPÜR — Bağımsız Medya Takip PWA Frontend
 * Features:
 * - Asymmetric broadsheet front-page & clipped-corner cards
 * - Automatic news photography & Turkish translation toggle (global + per-card + reader)
 * - Pocket TTS (female_3) voice narration for individual articles & AI summaries
 * - Single & multi-article AI briefing studio (Sesli Özet Masası)
 * - Local live API + 24/7 static GitHub Pages compatibility
 */

const APP_VERSION = '2.1.1';
// Canlı Cloudflare Worker RSS Edge Proxy + Arka Plan Push Sunucusu (0 GitHub Actions cron maliyeti)
const WEB_RSS_PROXY = 'https://kupur-rss-proxy.efecanaz36.workers.dev';

const STORAGE = {
  theme: 'kupur.theme',
  tab: 'kupur.tab',
  view: 'kupur.view',
  translateForeign: 'kupur.translateForeign',
  autoRefreshMin: 'kupur.autoRefreshMin',
  disabledSources: 'kupur.disabledSources',
  bookmarks: 'kupur.bookmarks',
  readIds: 'kupur.readIds',
  customSources: 'kupur.customSources',
  dirCollapsed: 'kupur.dirCollapsed',
  alertsEnabled: 'kupur.alertsEnabled',
  selectedTopics: 'kupur.selectedTopics',
  customAlertKeywords: 'kupur.customAlertKeywords',
  alertSeenIds: 'kupur.alertSeenIds',
  alertInbox: 'kupur.alertInbox',
  notifiedUpdateTag: 'kupur.notifiedUpdateTag',
  webLiveCache: 'kupur.webLiveCache',
  offlineArticles: 'kupur.offlineArticles',
  deviceId: 'kupur.deviceId',
  deviceSecret: 'kupur.deviceSecret',
  fcmToken: 'kupur.fcmToken',
  pwaInstallDismissedAt: 'kupur.pwaInstallDismissedAt',
};

const TAB_ICONS = {
  sol: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19h16M4 5h10v8H4zM14 9h6v10"/></svg>',
  turkiye: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16M4 10h16M4 14h10M4 18h10"/><rect x="16" y="14" width="4" height="4"/></svg>',
  yerel: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-6-5.3-6-10a6 6 0 1 1 12 0c0 4.7-6 10-6 10Z"/><circle cx="12" cy="11" r="2.2"/></svg>',
  dunya: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>',
  top: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 4 7v6c0 5 3.5 7.5 8 8 4.5-.5 8-3 8-8V7l-8-4Z"/><path d="M9 12h6M12 9v6"/></svg>',
};

const PAGE_SIZE = 36;
const PLAYBACK_SPEEDS = [1.0, 1.25, 1.5, 0.85];

const CATEGORY_SPILLOVER = {
  labor: ['labor', 'politics', 'justice', 'editorial'],
  politics: ['politics', 'labor', 'justice', 'editorial'],
  women: ['women', 'youth', 'politics', 'editorial'],
  youth: ['youth', 'women', 'editorial', 'politics'],
  children: ['children', 'youth', 'editorial'],
  justice: ['justice', 'politics', 'labor', 'editorial'],
  editorial: ['editorial', 'youth', 'politics'],
  ecology: ['ecology', 'politics', 'labor', 'editorial'],
};

function stableHashInt(str = '') {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function detectPhotoCategory(item) {
  const hay = `${item.title || ''} ${item.summary || ''}`.toLocaleLowerCase('tr-TR');
  if (/(çocuk|kreş|oyun|atölye|çember|rasimpaşa|ilkokul|çocuk işçili)/.test(hay)) return 'children';
  if (/(iklim|ekoloji|orman|maden|doğa|kaz dağ|akbelen|çevre|su hakkı|hes|nükleer)/.test(hay)) return 'ecology';
  if (/(işçi|emek|grev|sendika|liman|fabrika|asgari ücret|direnen|kıdem|taşeron)/.test(hay)) return 'labor';
  if (/(cezaevi|tutuklu|gözaltı|mahkeme|dava|hukuk|adalet|yargı|anayasa|hak ihlali|cumartesi anneleri)/.test(hay)) return 'justice';
  if (/(kadın|feminist|mor dayanışma|kampüs cadıları|8 mart|şiddet|sanatçı|cinsiyet|patriyarka)/.test(hay)) return 'women';
  if (/(üniversite|öğrenci|gençlik|kampüs|kyk|lise|akademi|yurt|burs|boğaziçi|odtü)/.test(hay)) return 'youth';
  if (/(kitap|dergi|yazı|teori|analiz|panel|söyleşi|dosya|manifesto|almanak|çeviri|sscb|marksiz|sosyaliz)/.test(hay)) return 'editorial';
  if (item.sourceId === 'her-yer-cocuk') return 'children';
  if (item.sourceId === 'mor-dayanisma' || item.sourceId === 'kampus-cadilari') return 'women';
  if (item.sourceId === 'ozgurlukcu-genclik') return 'youth';
  if (item.sourceId === 'el-yazmalari') return 'editorial';
  if (item.sourceId === 'ekmek-ve-onur') return 'labor';
  if (item.sourceId === 'yol-erenleri') return 'justice';
  return 'politics';
}

function assignDistinctContextualPhotos(slice) {
  const pool = state.stockPhotos || {};
  const map = new Map();
  const used = new Set();

  // Reserve all real article images already present in this view
  for (const it of slice) {
    if (it.image) {
      map.set(it.id, it.image);
      used.add(it.image);
    }
  }

  // Assign distinct, context-matched royalty-free real photos to TÖP & Alanlar items lacking photos
  for (const it of slice) {
    if (map.has(it.id) || it.tab !== 'top') continue;
    const primaryCat = detectPhotoCategory(it);
    const order = CATEGORY_SPILLOVER[primaryCat] || ['politics', 'labor', 'editorial'];
    const seed = stableHashInt(it.id || it.title);
    let chosen = '';

    for (const cat of order) {
      const list = pool[cat] || [];
      if (!list.length) continue;
      for (let step = 0; step < list.length; step++) {
        const cand = list[(seed + step) % list.length]?.url || '';
        if (cand && !used.has(cand)) {
          chosen = cand;
          break;
        }
      }
      if (chosen) break;
    }

    if (!chosen) {
      // Absolute fallback if view has more items than unique stock photos
      const primaryList = pool[primaryCat] || pool.politics || [];
      if (primaryList.length) {
        chosen = primaryList[seed % primaryList.length]?.url || '';
      }
    }

    if (chosen) {
      used.add(chosen);
      map.set(it.id, chosen);
    }
  }

  state.resolvedImageMap = map;
}

function getItemImage(item) {
  if (state.resolvedImageMap && state.resolvedImageMap.has(item.id)) {
    return state.resolvedImageMap.get(item.id);
  }
  if (item.image) return item.image;
  if (item.tab === 'top') {
    const cat = detectPhotoCategory(item);
    const list = (state.stockPhotos && state.stockPhotos[cat]) || [];
    if (list.length) return list[stableHashInt(item.id) % list.length]?.url || '';
  }
  return '';
}

function getNextUnusedStockPhoto(item, failedUrl) {
  if (!item || item.tab !== 'top') return '';
  const cat = detectPhotoCategory(item);
  const list = (state.stockPhotos && state.stockPhotos[cat]) || [];
  const used = new Set(state.resolvedImageMap ? state.resolvedImageMap.values() : []);
  if (failedUrl) used.add(failedUrl);
  for (const entry of list) {
    if (entry.url && !used.has(entry.url)) return entry.url;
  }
  return '';
}

function getFallbackImage(item) {
  return getNextUnusedStockPhoto(item, item?.image || '');
}

const state = {
  mode: 'static',
  tabs: [],
  topDirectory: [],
  sources: [],
  sourceStatus: [],
  items: [],
  customItems: [],
  generatedAt: '',
  activeTab: localStorage.getItem(STORAGE.tab) || 'sol',
  bookmarkMode: false,
  selectedSourceId: null,
  langFilter: 'all',
  translateForeign: localStorage.getItem(STORAGE.translateForeign) === '1',
  cardTrOverrides: {},
  searchQuery: '',
  viewMode: localStorage.getItem(STORAGE.view) || 'magazine',
  visibleCount: PAGE_SIZE,
  drawerTab: 'all',
  disabledSources: new Set(readJsonStorage(STORAGE.disabledSources, [])),
  bookmarks: readJsonStorage(STORAGE.bookmarks, {}),
  readIds: new Set(readJsonStorage(STORAGE.readIds, [])),
  customSources: readJsonStorage(STORAGE.customSources, []),
  dirCollapsed: localStorage.getItem(STORAGE.dirCollapsed) === '1',
  activeArticle: null,
  readerOpSeq: 0,
  readerRecovery: null,
  readerLang: 'orig',
  readerFullParasOrig: null,
  readerFullParasTr: null,
  readerSummaryText: '',
  // Briefing queue (multi-article AI summary + TTS)
  briefingQueue: [], // array of article objects (max 8)
  lastBriefingText: '',
  // TTS & AI status
  ttsStatus: null,
  aiStatus: null,
  serverVersion: '',
  updateInfo: null,
  speakingArticleId: null,
  speechOpSeq: 0,
  nativeTtsActive: false,
  activeSession: null, // { sessionId, totalChunks, currentIdx, ext, label, lang }
  cloudSession: null, // Android network-independent Pocket TTS progressive session
  speedIdx: 0,
  stockPhotos: {},
  resolvedImageMap: new Map(),
  autoRefreshMin: Number(localStorage.getItem(STORAGE.autoRefreshMin) ?? '10'),
  lastFetchAtMs: 0,
  autoRefreshTimer: null,
  deferredInstallPrompt: null,
  // Topic alerts & notifications
  topicGroups: [],
  alertsEnabled: localStorage.getItem(STORAGE.alertsEnabled) === '1',
  selectedTopics: new Set(readJsonStorage(STORAGE.selectedTopics, [])),
  customAlertKeywords: localStorage.getItem(STORAGE.customAlertKeywords) || '',
  alertSeenIds: new Set(readJsonStorage(STORAGE.alertSeenIds, [])),
  alertInbox: readJsonStorage(STORAGE.alertInbox, []),
  alertBaselineReady: readJsonStorage(STORAGE.alertSeenIds, []).length > 0,
  pushConfig: null,
  pushSubscribed: false,
  fcmToken: localStorage.getItem(STORAGE.fcmToken) || '',
  pendingOpenArticleId: '',
  pendingOpenArticleUrl: '',
  _allItemsCache: null,
  _allItemsRefA: null,
  _allItemsRefB: null,
  clockTimer: null,
};

const $ = (id) => document.getElementById(id);

function readJsonStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveJsonStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore quota errors
  }
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHttpUrl(raw = '') {
  const s = String(raw || '').trim();
  if (!s) return '#';
  try {
    const u = new URL(s, window.location.href);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.href;
  } catch {
    // ignore invalid URL
  }
  return '#';
}

function getOrCreateDeviceId() {
  // On Android APK, always share Kotlin's single canonical device_id so KV never stores duplicate subscriptions
  if (window.KupurAndroid && typeof window.KupurAndroid.getDeviceId === 'function') {
    try {
      const nativeId = String(window.KupurAndroid.getDeviceId() || '').trim();
      if (nativeId) {
        localStorage.setItem(STORAGE.deviceId, nativeId);
        return nativeId;
      }
    } catch {
      // fall through
    }
  }
  let id = localStorage.getItem(STORAGE.deviceId) || '';
  if (!id) {
    const rand =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '')
        : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
    id = `kupur_${rand.slice(0, 24)}`;
    localStorage.setItem(STORAGE.deviceId, id);
  }
  return id;
}

function getOrCreateDeviceSecret() {
  if (window.KupurAndroid && typeof window.KupurAndroid.getDeviceSecret === 'function') {
    try {
      const nativeSecret = String(window.KupurAndroid.getDeviceSecret() || '').trim();
      if (nativeSecret) {
        localStorage.setItem(STORAGE.deviceSecret, nativeSecret);
        return nativeSecret;
      }
    } catch {
      // fall through
    }
  }
  let sec = localStorage.getItem(STORAGE.deviceSecret) || '';
  if (!sec) {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const arr = new Uint8Array(24);
      crypto.getRandomValues(arr);
      sec = Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
    } else {
      sec = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
    }
    localStorage.setItem(STORAGE.deviceSecret, sec);
  }
  return sec;
}

async function canonicalArticleId(sourceId, link) {
  const raw = `${sourceId}:${link}`;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    try {
      const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(raw));
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
        .slice(0, 14);
    } catch {
      // fallback below
    }
  }
  return `web-${stableHashInt(raw).toString(36)}`;
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function decodeHtmlEntities(str = '') {
  if (!str || !String(str).includes('&')) {
    return String(str || '').replace(/\u00A0/g, ' ').replace(/\u200B/g, '');
  }
  let s = String(str);
  for (let pass = 0; pass < 3; pass++) {
    const prev = s;
    s = s
      .replace(/&#x([0-9a-fA-F]{1,6});/gi, (_, hex) => {
        const cp = parseInt(hex, 16);
        return cp > 0 ? String.fromCodePoint(cp) : _;
      })
      .replace(/&#(\d{1,7});/g, (_, dec) => {
        const cp = parseInt(dec, 10);
        return cp > 0 ? String.fromCodePoint(cp) : _;
      })
      .replace(/&nbsp;/gi, ' ')
      .replace(/&rsquo;/gi, '’')
      .replace(/&lsquo;/gi, '‘')
      .replace(/&rdquo;/gi, '”')
      .replace(/&ldquo;/gi, '“')
      .replace(/&ndash;/gi, '–')
      .replace(/&mdash;/gi, '—')
      .replace(/&hellip;/gi, '…')
      .replace(/&apos;/gi, "'")
      .replace(/&quot;/gi, '"')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&amp;/gi, '&');
    if (s === prev) break;
  }
  return s.replace(/\u00A0/g, ' ').replace(/\u200B/g, '');
}

function formatHeaderDate() {
  return new Intl.DateTimeFormat('tr-TR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    weekday: 'long',
  }).format(new Date());
}

function formatRelativeTime(iso, ts) {
  const ms = ts ? ts * 1000 : Date.parse(iso || '');
  if (!ms || Number.isNaN(ms)) return '';
  const diffSec = Math.floor((Date.now() - ms) / 1000);
  if (diffSec < 60) return 'az önce';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} dk`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} sa`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} gün`;
  return new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'short' }).format(new Date(ms));
}

function formatFullDate(iso, ts) {
  const ms = ts ? ts * 1000 : Date.parse(iso || '');
  if (!ms || Number.isNaN(ms)) return '';
  return new Intl.DateTimeFormat('tr-TR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ms));
}

function formatClock(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

let toastTimer = null;
function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2800);
}

/* ==================== TRANSLATION HELPERS ==================== */
function isForeign(item) {
  return (item.lang || 'tr') !== 'tr';
}

function hasTranslation(item) {
  return Boolean(item.titleTr || item.summaryTr);
}

function shouldShowTr(item) {
  if (!isForeign(item)) return false;
  if (Object.prototype.hasOwnProperty.call(state.cardTrOverrides, item.id)) {
    return state.cardTrOverrides[item.id];
  }
  return state.translateForeign;
}

function getDisplayTitle(item) {
  if (shouldShowTr(item) && item.titleTr) return decodeHtmlEntities(item.titleTr);
  return decodeHtmlEntities(item.title);
}

function getDisplaySummary(item) {
  if (shouldShowTr(item) && item.summaryTr) return decodeHtmlEntities(item.summaryTr);
  return decodeHtmlEntities(item.summary || '');
}

function canLiveTranslate() {
  return state.mode === 'local' || state.mode === 'android' || state.mode === 'static';
}

const _androidAsyncCallbacks = new Map();
let _androidAsyncSeq = 1;

window.__kupurOnAndroidAsync = (reqId, rawJson) => {
  const entry = _androidAsyncCallbacks.get(reqId);
  if (!entry) return;
  _androidAsyncCallbacks.delete(reqId);
  clearTimeout(entry.timer);
  try {
    entry.resolve(rawJson ? JSON.parse(rawJson) : null);
  } catch {
    entry.resolve(null);
  }
};

function callAndroidAsync(methodName, argStr, timeoutMs = 22000) {
  return new Promise((resolve) => {
    if (!window.KupurAndroid || typeof window.KupurAndroid[methodName] !== 'function') {
      resolve(null);
      return;
    }
    const reqId = _androidAsyncSeq++;
    const timer = setTimeout(() => {
      _androidAsyncCallbacks.delete(reqId);
      resolve(null);
    }, timeoutMs);
    _androidAsyncCallbacks.set(reqId, { resolve, timer });
    try {
      window.KupurAndroid[methodName](reqId, argStr);
    } catch {
      clearTimeout(timer);
      _androidAsyncCallbacks.delete(reqId);
      resolve(null);
    }
  });
}

async function translateLiveOnDemand(texts, sourceLang = 'auto') {
  if (state.mode === 'android' && window.KupurAndroid) {
    // Non-blocking async bridge prevents WebView UI freeze during multi-paragraph Dünya translations
    if (typeof window.KupurAndroid.translateAsync === 'function') {
      const parsed = await callAndroidAsync('translateAsync', JSON.stringify(texts), 25000);
      if (Array.isArray(parsed)) return parsed;
      return null;
    }
    if (typeof window.KupurAndroid.translateJson === 'function') {
      try {
        const raw = window.KupurAndroid.translateJson(JSON.stringify(texts));
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      } catch {
        return null;
      }
    }
  }
  if (state.mode === 'local') {
    try {
      const res = await fetch('./api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ texts, sourceLang }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (data.ok && Array.isArray(data.translations)) return data.translations;
    } catch {
      return null;
    }
    return null;
  }
  // Static Web browser-side translation directly from user's browser
  try {
    const out = await Promise.all(
      texts.map(async (txt) => {
        const clean = decodeHtmlEntities(txt || '').trim().slice(0, 1600);
        if (!clean) return '';
        const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sourceLang || 'auto')}&tl=tr&dt=t&q=${encodeURIComponent(clean)}`;
        const r = await fetch(url);
        if (!r.ok) return clean;
        const arr = await r.json();
        return Array.isArray(arr?.[0])
          ? arr[0].map((seg) => (Array.isArray(seg) ? seg[0] || '' : '')).join('').trim()
          : clean;
      })
    );
    return out;
  } catch {
    return null;
  }
}

async function toggleCardTranslation(item) {
  const next = !shouldShowTr(item);
  if (next && !hasTranslation(item) && canLiveTranslate()) {
    showToast('Türkçeye çevriliyor...');
    const res = await translateLiveOnDemand([item.title, item.summary || ''], item.lang || 'en');
    if (res) {
      item.titleTr = decodeHtmlEntities(res[0] || item.title);
      item.summaryTr = decodeHtmlEntities(res[1] || item.summary);
    }
  }
  state.cardTrOverrides[item.id] = next;
  renderFeed();
}

/* ==================== POCKET TTS AUDIO PLAYER (female_3) ==================== */
function showAudioBar(titleText, loading = false) {
  const bar = $('audio-bar');
  bar.classList.remove('hidden');
  document.body.classList.add('has-audio-bar');
  $('audio-title').textContent = titleText;
  $('audio-play-btn').disabled = loading;
  if (loading) {
    $('audio-cur').textContent = '--:--';
    $('audio-dur').textContent = '--:--';
    $('audio-seek').value = '0';
    $('audio-download-btn').classList.add('hidden');
  }
}

function syncAudioPlayIcons(playing) {
  const btn = $('audio-play-btn');
  btn.querySelector('.icon-play').classList.toggle('hidden', playing);
  btn.querySelector('.icon-pause').classList.toggle('hidden', !playing);
}

function playAudioUrl(audioUrl, label) {
  const audio = $('audio-el');
  showAudioBar(label, false);
  audio.src = audioUrl;
  audio.playbackRate = PLAYBACK_SPEEDS[state.speedIdx];
  const dl = $('audio-download-btn');
  dl.href = audioUrl;
  dl.classList.remove('hidden');
  audio.play().catch(() => {
    syncAudioPlayIcons(false);
    showToast('Oynatmak için oynat düğmesine dokunun');
  });
}

function stopAllSpeech(hideBar = false) {
  state.speechOpSeq += 1;
  if (state.activeSession && state.activeSession.sessionId && state.mode === 'local') {
    const sid = state.activeSession.sessionId;
    fetch('./api/tts/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: sid }),
    }).catch(() => {});
  }
  state.activeSession = null;
  state.cloudSession = null;

  if (window.KupurAndroid && typeof window.KupurAndroid.cancelCloudPocketSession === 'function') {
    window.KupurAndroid.cancelCloudPocketSession();
  }

  const audio = $('audio-el');
  audio.pause();
  audio.currentTime = 0;
  if (hideBar) {
    audio.removeAttribute('src');
    audio.load();
    $('audio-bar').classList.add('hidden');
    document.body.classList.remove('has-audio-bar');
  }
  if (window.KupurAndroid && typeof window.KupurAndroid.stopSpeech === 'function') {
    window.KupurAndroid.stopSpeech();
  }
  if ('speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
  state.nativeTtsActive = false;
  state.speakingArticleId = null;
  syncAudioPlayIcons(false);
  renderFeed();
}

function updateAudioVoiceTag(lang, session = null) {
  const tag = $('audio-voice-tag');
  if (!tag) return;
  const langTag = lang === 'en' ? 'EN' : 'TR';
  if (session && session.totalChunks > 1) {
    tag.textContent = `SESLİ OKUMA · ${langTag} · ${session.currentIdx + 1}/${session.totalChunks}`;
  } else {
    tag.textContent = `SESLİ OKUMA · ${langTag}`;
  }
}

function startProgressiveSession(sessionData, label) {
  state.activeSession = {
    sessionId: sessionData.sessionId,
    totalChunks: sessionData.totalChunks || 1,
    currentIdx: 0,
    ext: sessionData.ext || 'wav',
    lang: sessionData.lang || 'tr',
    label,
  };
  updateAudioVoiceTag(state.activeSession.lang, state.activeSession);
  playAudioUrl(sessionData.firstChunkUrl, label);
}

async function speakTextWithPocketTTS(text, label, articleId = null, lang = 'tr') {
  const clean = decodeHtmlEntities(text || '').trim();
  const cleanLabel = decodeHtmlEntities(label || '');
  if (!clean) {
    showToast('Seslendirilecek metin bulunamadı');
    return;
  }

  const speechLang = (lang || 'tr').toLowerCase().startsWith('en') ? 'en' : 'tr';
  stopAllSpeech(false);
  state.speakingArticleId = articleId;
  renderFeed();
  updateAudioVoiceTag(speechLang, null);
  showAudioBar(`Ses hazırlanıyor: ${cleanLabel}`, true);

  if (state.mode !== 'local') {
    // 1. On Android APK: Network-independent Pocket TTS Turkish (female_3) progressive streaming (works on ANY 5G/4G/Wi-Fi)
    if (
      speechLang === 'tr' &&
      window.KupurAndroid &&
      typeof window.KupurAndroid.startCloudPocketSession === 'function'
    ) {
      try {
        const raw = window.KupurAndroid.startCloudPocketSession(clean, 'female_3', 'sakin');
        const sess = JSON.parse(raw);
        if (sess && sess.ok && sess.sessionId) {
          state.cloudSession = {
            sessionId: sess.sessionId,
            totalChunks: sess.totalChunks || 1,
            currentIdx: -1,
            waitingForIdx: 0,
            readyUrls: {},
            label: cleanLabel,
            lang: 'tr',
            fallbackText: clean,
          };
          return;
        }
      } catch {
        // fall through to offline fallback below
      }
    }

    // 2. English narration (or offline fallback if Pocket TTS unreachable) via Android native TTS
    if (window.KupurAndroid && typeof window.KupurAndroid.speakWithLang === 'function') {
      state.nativeTtsActive = true;
      showAudioBar(cleanLabel, false);
      syncAudioPlayIcons(true);
      $('audio-cur').textContent = '00:00';
      $('audio-dur').textContent = speechLang.toUpperCase();
      window.KupurAndroid.speakWithLang(clean, speechLang);
      return;
    }

    if ('speechSynthesis' in window) {
      const utter = new SpeechSynthesisUtterance(clean);
      utter.lang = speechLang === 'en' ? 'en-GB' : 'tr-TR';
      utter.onend = () => stopAllSpeech(false);
      state.nativeTtsActive = true;
      showAudioBar(label, false);
      syncAudioPlayIcons(true);
      window.speechSynthesis.speak(utter);
    } else {
      showToast('Sesli okuma şu an kullanılamıyor');
    }
    return;
  }

  // Local Windows / server mode: FAST progressive chunked streaming (~0.5s EN, ~2-3s TR)
  try {
    const res = await fetch('./api/tts/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: clean, lang: speechLang, voice: 'female_3', emotion: 'sakin' }),
    });
    const data = await res.json();
    if (!data.ok || !data.firstChunkUrl) {
      showAudioBar('Seslendirme şu an başlatılamadı', false);
      showToast('Seslendirme başlatılamadı');
      state.speakingArticleId = null;
      renderFeed();
      return;
    }
    startProgressiveSession(data, label);
  } catch {
    showAudioBar('Bağlantı kurulamadı', false);
    showToast('Bağlantı kurulamadı');
    state.speakingArticleId = null;
    renderFeed();
  }
}

function extractHostClient(raw = '') {
  try {
    return new URL(raw).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

function isOfficialTopItemClient(item, sourcesById = null) {
  if (!item || item.tab !== 'top') return true;
  const link = String(item.link || '').trim();
  const host = extractHostClient(link);
  if (!host) return false;
  if (
    host === 'news.google.com' ||
    host.endsWith('.news.google.com') ||
    host === 'google.com' ||
    host.endsWith('.google.com') ||
    host === 'bing.com' ||
    host.endsWith('.bing.com')
  ) {
    return false;
  }

  const src = sourcesById ? sourcesById.get(item.sourceId) : state.sources.find((s) => s.id === item.sourceId);
  if (!src) return false;
  if (src.source_verified === false) return false;

  const allowedDomains = new Set(
    (Array.isArray(src.officialDomains) ? src.officialDomains : [])
      .map((d) => String(d || '').toLowerCase().replace(/^www\./, ''))
      .filter(Boolean)
  );
  if (src.website) {
    const wh = extractHostClient(src.website);
    if (wh) allowedDomains.add(wh);
  }
  if (src.siteUrl) {
    const sh = extractHostClient(src.siteUrl);
    if (sh && !sh.includes('google.com') && !sh.includes('bing.com') && !sh.includes('instagram.com') && !sh.includes('x.com') && !sh.includes('twitter.com') && !sh.includes('youtube.com')) {
      allowedDomains.add(sh);
    }
  }
  for (const dom of allowedDomains) {
    if (host === dom || host.endsWith('.' + dom)) return true;
  }

  const official = src.official_sources || {};
  const lowerLink = link.toLowerCase();
  if ((host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be') && official.youtube) {
    return true;
  }
  if ((host === 't.me' || host === 'telegram.me') && official.telegram) {
    const handle = String(official.telegram).replace(/^@/, '').toLowerCase();
    if (handle && lowerLink.includes(`/${handle}`)) return true;
  }
  if ((host === 'instagram.com' || host.endsWith('.instagram.com')) && official.instagram) {
    const handle = String(official.instagram).replace(/^@/, '').toLowerCase();
    if (handle && lowerLink.includes(`/${handle}`)) return true;
  }
  if ((host === 'x.com' || host === 'twitter.com') && official.x) {
    const handle = String(official.x).replace(/^@/, '').toLowerCase();
    if (handle && lowerLink.includes(`/${handle}`)) return true;
  }
  if ((host === 'facebook.com' || host.endsWith('.facebook.com')) && official.facebook) {
    const handle = String(official.facebook).replace(/^@/, '').toLowerCase();
    if (handle && lowerLink.includes(`/${handle}`)) return true;
  }
  return false;
}

function sanitizeTopItems(items, sources) {
  if (!Array.isArray(items)) return [];
  const srcList = Array.isArray(sources) && sources.length ? sources : state.sources;
  const byId = new Map(srcList.map((s) => [s.id, s]));
  return items.filter((it) => isOfficialTopItemClient(it, byId));
}

function detectPlatformBadge(item) {
  if (!item || item.tab !== 'top') return null;
  if (item.platform && item.platformLabel) {
    return { key: String(item.platform).toLowerCase(), label: String(item.platformLabel) };
  }
  const host = extractHostClient(item.link || '');
  if (host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be') {
    return { key: 'youtube', label: 'YouTube' };
  }
  if (host === 't.me' || host === 'telegram.me') {
    return { key: 'telegram', label: 'Telegram' };
  }
  if (host === 'instagram.com' || host.endsWith('.instagram.com')) {
    return { key: 'instagram', label: 'Instagram' };
  }
  if (host === 'x.com' || host === 'twitter.com') {
    return { key: 'x', label: 'X' };
  }
  if (host === 'facebook.com' || host.endsWith('.facebook.com')) {
    return { key: 'facebook', label: 'Facebook' };
  }
  return { key: 'web', label: 'Resmî Web' };
}

function renderPlatformBadge(item) {
  const b = detectPlatformBadge(item);
  if (!b) return '';
  return `<span class="platform-badge platform-${escapeHtml(b.key)}" title="Doğrulanmış resmî kanal">${escapeHtml(b.label)}</span>`;
}

function formatArchiveDate(iso) {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!ms || Number.isNaN(ms)) return '';
  return new Intl.DateTimeFormat('tr-TR', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(ms));
}

const MAX_OFFLINE_ARTICLES = 40;

function readOfflineArticle(articleId) {
  if (!articleId) return null;
  const store = readJsonStorage(STORAGE.offlineArticles, {});
  return store && typeof store === 'object' ? store[articleId] || null : null;
}

function saveOfflineArticle(articleId, payload, trParas = null) {
  if (!articleId || !payload || !Array.isArray(payload.paragraphs) || !payload.paragraphs.length) return;
  const store = readJsonStorage(STORAGE.offlineArticles, {});
  const prev = store[articleId] || {};
  store[articleId] = {
    status: payload.status || prev.status || 'full',
    sourceType: payload.sourceType || prev.sourceType || 'original',
    sourceLabel: payload.sourceLabel || prev.sourceLabel || 'Çevrimdışı Önbellek',
    archiveUrl: payload.archiveUrl || prev.archiveUrl || '',
    archivedAt: payload.archivedAt || prev.archivedAt || '',
    paragraphs: payload.paragraphs.slice(0, 45),
    paragraphsTr: Array.isArray(trParas) && trParas.length ? trParas.slice(0, 45) : (prev.paragraphsTr || null),
    savedAt: Date.now(),
  };
  const entries = Object.entries(store).sort((a, b) => (b[1]?.savedAt || 0) - (a[1]?.savedAt || 0)).slice(0, MAX_OFFLINE_ARTICLES);
  saveJsonStorage(STORAGE.offlineArticles, Object.fromEntries(entries));
}

async function loadFullArticleParagraphs(article, opts = {}) {
  if (!article || !article.link) return null;
  if (article.link.includes('news.google.com') || article.link.includes('youtube.com')) {
    return null;
  }
  if (!opts.force && Array.isArray(article._savedParagraphs) && article._savedParagraphs.length) {
    return {
      ok: true,
      status: 'full',
      sourceType: article._savedSourceType || 'original',
      sourceLabel: article._savedSourceLabel || 'Kayıtlı Küpür',
      originalUrl: article.link,
      archiveUrl: article._savedArchiveUrl || '',
      archivedAt: article._savedArchivedAt || '',
      paragraphs: article._savedParagraphs,
      fromCache: true,
    };
  }
  const offlineHit = !opts.force ? readOfflineArticle(article.id) : null;
  if (offlineHit && navigator.onLine === false) {
    return {
      ok: true,
      status: offlineHit.status || 'full',
      sourceType: offlineHit.sourceType || 'original',
      sourceLabel: offlineHit.sourceLabel || 'Çevrimdışı Önbellek',
      originalUrl: article.link,
      archiveUrl: offlineHit.archiveUrl || '',
      archivedAt: offlineHit.archivedAt || '',
      paragraphs: offlineHit.paragraphs,
      paragraphsTr: offlineHit.paragraphsTr || null,
      fromCache: true,
    };
  }
  if (!opts.force && article._extractCache) return article._extractCache;
  if (!opts.force && article._extractPromise) return article._extractPromise;

  const reqPayload = {
    url: article.link,
    title: article.title || '',
    rssContent: article.content || '',
    rssSummary: article.summary || '',
    force: Boolean(opts.force),
  };

  const task = (async () => {
    if (state.mode === 'android' && window.KupurAndroid) {
      if (typeof window.KupurAndroid.extractArticleAsync === 'function') {
        const data = await callAndroidAsync('extractArticleAsync', JSON.stringify(reqPayload), 24000);
        if (data && typeof data === 'object') {
          article._extractCache = data;
          return data;
        }
        return null;
      }
      if (typeof window.KupurAndroid.extractArticleJson === 'function') {
        try {
          const raw = window.KupurAndroid.extractArticleJson(article.link);
          const data = JSON.parse(raw);
          if (data && typeof data === 'object') {
            article._extractCache = data;
            return data;
          }
        } catch {
          return null;
        }
      }
    }
    if (state.mode === 'local') {
      try {
        const res = await fetch('./api/article/recover', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(reqPayload),
        });
        if (res.ok) {
          const data = await res.json();
          if (data && typeof data === 'object') {
            article._extractCache = data;
            return data;
          }
        }
      } catch {
        return null;
      }
    }
    if (state.mode === 'static' && WEB_RSS_PROXY) {
      try {
        const q = `${WEB_RSS_PROXY.replace(/\/$/, '')}/article?url=${encodeURIComponent(article.link)}&title=${encodeURIComponent(article.title || '')}`;
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 14000);
        const res = await fetch(q, { signal: ctrl.signal }).finally(() => clearTimeout(timer));
        if (res.ok) {
          const data = await res.json();
          if (data && typeof data === 'object') {
            if ((!data.paragraphs || !data.paragraphs.length) && (article.content || article.summary)) {
              const fbParas = String(article.content || article.summary)
                .split(/\n+/)
                .map((p) => p.trim())
                .filter((p) => p.length >= 25);
              if (fbParas.length) {
                data.ok = true;
                data.status = 'partial';
                data.sourceType = 'partial';
                data.sourceLabel = 'Kısmi İçerik';
                data.paragraphs = fbParas;
              }
            }
            article._extractCache = data;
            return data;
          }
        }
      } catch {
        if (offlineHit) {
          return {
            ok: true,
            status: offlineHit.status || 'full',
            sourceType: offlineHit.sourceType || 'original',
            sourceLabel: offlineHit.sourceLabel || 'Çevrimdışı Önbellek',
            originalUrl: article.link,
            archiveUrl: offlineHit.archiveUrl || '',
            archivedAt: offlineHit.archivedAt || '',
            paragraphs: offlineHit.paragraphs,
            paragraphsTr: offlineHit.paragraphsTr || null,
            fromCache: true,
          };
        }
        // fallback below
      }
    }
    return offlineHit
      ? {
          ok: true,
          status: offlineHit.status || 'full',
          sourceType: offlineHit.sourceType || 'original',
          sourceLabel: offlineHit.sourceLabel || 'Çevrimdışı Önbellek',
          originalUrl: article.link,
          archiveUrl: offlineHit.archiveUrl || '',
          archivedAt: offlineHit.archivedAt || '',
          paragraphs: offlineHit.paragraphs,
          paragraphsTr: offlineHit.paragraphsTr || null,
          fromCache: true,
        }
      : null;
  })();

  article._extractPromise = task;
  try {
    return await task;
  } finally {
    article._extractPromise = null;
  }
}

async function speakArticle(article, opts = {}) {
  const { fullArticle = false, forceLang = null, fullTextOverride = null } = opts;
  const foreign = isForeign(article);
  // Respect user's active language selection (Orijinal EN vs Türkçe Çeviri)
  const speechLang = forceLang || (foreign && !shouldShowTr(article) ? 'en' : 'tr');

  // Cancel any previous in-flight speak/translate pipeline so rapid taps never collide or freeze
  stopAllSpeech(false);
  const opSeq = state.speechOpSeq;
  state.speakingArticleId = article.id;

  // If Turkish narration is requested on a foreign article whose headline/summary isn't translated yet, translate non-blockingly first
  if (foreign && speechLang === 'tr' && !article.titleTr && canLiveTranslate()) {
    showAudioBar(`Türkçeye çevriliyor: ${article.title}`, true);
    const pair = await translateLiveOnDemand([article.title, article.summary || ''], article.lang || 'en');
    if (state.speechOpSeq !== opSeq) return;
    if (pair) {
      article.titleTr = decodeHtmlEntities(pair[0] || article.title);
      article.summaryTr = decodeHtmlEntities(pair[1] || article.summary);
    }
  }

  const title = speechLang === 'tr' && foreign && article.titleTr ? article.titleTr : article.title;

  let body = fullTextOverride || '';
  if (!body && fullArticle) {
    showAudioBar(`Tam metin alınıyor: ${title}`, true);
    const extracted = await loadFullArticleParagraphs(article);
    if (state.speechOpSeq !== opSeq) return;
    if (extracted && extracted.paragraphs && extracted.paragraphs.length) {
      let paras = extracted.paragraphs;
      if (foreign && speechLang === 'tr') {
        if (state.activeArticle && state.activeArticle.id === article.id && state.readerFullParasTr) {
          paras = state.readerFullParasTr;
        } else {
          showAudioBar(`Tam metin Türkçeye çevriliyor...`, true);
          const trParas = await translateLiveOnDemand(paras, article.lang || 'en');
          if (state.speechOpSeq !== opSeq) return;
          if (trParas && trParas.length) paras = trParas;
        }
      }
      body = paras.join('\n\n');
      if (state.activeArticle && state.activeArticle.id === article.id) {
        state.readerFullParasOrig = extracted.paragraphs;
        if (foreign && speechLang === 'tr') state.readerFullParasTr = body.split('\n\n');
        renderReaderContent();
        $('btn-fetch-full')?.classList.add('hidden');
      }
    }
  }

  if (state.speechOpSeq !== opSeq) return;

  if (!body) {
    body =
      (speechLang === 'tr' && foreign && article.summaryTr ? article.summaryTr : article.summary) ||
      article.content ||
      '';
  }

  const script =
    body && !body.toLowerCase().startsWith(title.toLowerCase().slice(0, 28))
      ? `${title}.\n\n${body}`
      : body || title;
  await speakTextWithPocketTTS(script, `${article.sourceName} — ${title}`, article.id, speechLang);
}

function initAudioControls() {
  const audio = $('audio-el');
  const seek = $('audio-seek');

  window.__kupurOnNativeTtsEnded = () => {
    state.nativeTtsActive = false;
    state.speakingArticleId = null;
    syncAudioPlayIcons(false);
    renderFeed();
  };

  window.__kupurOnCloudTtsChunk = (sid, idx, url, total, err) => {
    const s = state.cloudSession;
    if (!s || s.sessionId !== sid) return;
    if (err || !url) {
      if (idx === 0) {
        // Offline / temporary service hiccup fallback to device TTS
        const fbText = s.fallbackText;
        const fbLabel = s.label;
        state.cloudSession = null;
        if (window.KupurAndroid && typeof window.KupurAndroid.speakWithLang === 'function') {
          state.nativeTtsActive = true;
          showAudioBar(fbLabel, false);
          syncAudioPlayIcons(true);
          $('audio-cur').textContent = '00:00';
          $('audio-dur').textContent = 'TR';
          window.KupurAndroid.speakWithLang(fbText, 'tr');
        } else {
          showAudioBar('Seslendirme şu an başlatılamadı', false);
        }
      } else if (s.waitingForIdx === idx) {
        state.cloudSession = null;
        syncAudioPlayIcons(false);
        state.speakingArticleId = null;
        renderFeed();
      }
      return;
    }
    s.readyUrls[idx] = url;
    if (s.waitingForIdx === idx) {
      s.waitingForIdx = -1;
      s.currentIdx = idx;
      updateAudioVoiceTag('tr', s);
      playAudioUrl(url, s.label);
    }
  };

  $('audio-play-btn').addEventListener('click', () => {
    if (state.nativeTtsActive) {
      stopAllSpeech(false);
      showToast('Seslendirme durduruldu');
      return;
    }
    if (!audio.src) return;
    if (audio.paused) audio.play().catch(() => {});
    else audio.pause();
  });

  $('audio-stop-btn')?.addEventListener('click', () => {
    stopAllSpeech(true);
    showToast('Seslendirme durduruldu');
  });

  audio.addEventListener('play', () => syncAudioPlayIcons(true));
  audio.addEventListener('pause', () => syncAudioPlayIcons(false));
  audio.addEventListener('error', () => {
    if (state.cloudSession && state.cloudSession.currentIdx === 0) {
      const fbText = state.cloudSession.fallbackText;
      const fbLabel = state.cloudSession.label;
      state.cloudSession = null;
      if (window.KupurAndroid && typeof window.KupurAndroid.cancelCloudPocketSession === 'function') {
        window.KupurAndroid.cancelCloudPocketSession();
      }
      if (window.KupurAndroid && typeof window.KupurAndroid.speakWithLang === 'function') {
        state.nativeTtsActive = true;
        showAudioBar(fbLabel, false);
        syncAudioPlayIcons(true);
        $('audio-cur').textContent = '00:00';
        $('audio-dur').textContent = 'TR';
        window.KupurAndroid.speakWithLang(fbText, 'tr');
      }
    }
  });
  audio.addEventListener('ended', () => {
    // Advance seamlessly to next pre-rendered chunk in Android network-independent Pocket TTS session
    if (state.cloudSession && state.cloudSession.currentIdx + 1 < state.cloudSession.totalChunks) {
      const s = state.cloudSession;
      const nextIdx = s.currentIdx + 1;
      if (s.readyUrls[nextIdx]) {
        s.currentIdx = nextIdx;
        updateAudioVoiceTag('tr', s);
        playAudioUrl(s.readyUrls[nextIdx], s.label);
      } else {
        s.waitingForIdx = nextIdx;
        showAudioBar(`Sonraki bölüm hazırlanıyor: ${s.label}`, true);
      }
      return;
    }
    // Advance seamlessly to next pre-rendered chunk in local Windows progressive session
    if (state.activeSession && state.activeSession.currentIdx + 1 < state.activeSession.totalChunks) {
      state.activeSession.currentIdx += 1;
      const s = state.activeSession;
      updateAudioVoiceTag(s.lang, s);
      const nextUrl = `./api/tts/chunk/${s.sessionId}/${s.currentIdx}.${s.ext}`;
      playAudioUrl(nextUrl, s.label);
      return;
    }
    state.cloudSession = null;
    state.activeSession = null;
    syncAudioPlayIcons(false);
    state.speakingArticleId = null;
    renderFeed();
  });

  audio.addEventListener('loadedmetadata', () => {
    $('audio-dur').textContent = formatClock(audio.duration);
    seek.max = String(audio.duration || 100);
  });

  audio.addEventListener('timeupdate', () => {
    $('audio-cur').textContent = formatClock(audio.currentTime);
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      seek.value = String(audio.currentTime);
    }
  });

  seek.addEventListener('input', () => {
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      audio.currentTime = Number(seek.value);
    }
  });

  $('audio-speed-btn').addEventListener('click', () => {
    state.speedIdx = (state.speedIdx + 1) % PLAYBACK_SPEEDS.length;
    const rate = PLAYBACK_SPEEDS[state.speedIdx];
    audio.playbackRate = rate;
    if (window.KupurAndroid && typeof window.KupurAndroid.setSpeechRate === 'function') {
      window.KupurAndroid.setSpeechRate(rate);
    }
    $('audio-speed-btn').textContent = `${rate.toFixed(rate % 1 === 0 ? 1 : 2)}×`;
  });

  $('audio-close-btn').addEventListener('click', () => {
    stopAllSpeech(true);
  });
}

/* ==================== MULTI-ARTICLE AI BRIEFING (SESLİ ÖZET MASASI) ==================== */
function isInBriefingQueue(articleId) {
  return state.briefingQueue.some((a) => a.id === articleId);
}

function toggleBriefingQueue(article) {
  const idx = state.briefingQueue.findIndex((a) => a.id === article.id);
  if (idx >= 0) {
    state.briefingQueue.splice(idx, 1);
    showToast('Sesli özet listesinden çıkarıldı');
  } else {
    if (state.briefingQueue.length >= 8) {
      showToast('En fazla 8 haber tek bültende birleştirilebilir');
      return;
    }
    state.briefingQueue.push(article);
    showToast(`Sesli özet listesine eklendi (${state.briefingQueue.length})`);
  }
  renderBriefingBadge();
  syncReaderQueueBtn();
  renderFeed();
  if (!$('briefing-overlay').classList.contains('hidden')) {
    renderBriefingDrawer();
  }
}

function renderBriefingBadge() {
  const cnt = state.briefingQueue.length;
  const badge = $('briefing-count');
  badge.textContent = String(cnt);
  badge.classList.toggle('hidden', cnt === 0);
}

function openBriefingDrawer() {
  renderBriefingDrawer();
  $('briefing-overlay').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function renderBriefingDrawer() {
  const box = $('briefing-queue');
  if (!state.briefingQueue.length) {
    box.innerHTML = `
      <div class="briefing-empty">
        Henüz haber seçmediniz.<br/>
        Haber kartlarındaki <strong>+</strong> simgesiyle dilediğiniz haberleri ekleyebilir veya yukarıdan <strong>"Aktif Sekmeden İlk 5 Haberi Seç"</strong> diyebilirsiniz.
      </div>
    `;
  } else {
    box.innerHTML = state.briefingQueue
      .map(
        (art, i) => `
          <div class="briefing-item">
            <div>
              <div class="briefing-item-src">0${i + 1} · ${escapeHtml(art.sourceName)}</div>
              <div class="briefing-item-title">${escapeHtml(getDisplayTitle(art))}</div>
            </div>
            <button type="button" class="delete-custom-btn" data-remove-briefing="${escapeHtml(art.id)}">Çıkar</button>
          </div>
        `
      )
      .join('');

    box.querySelectorAll('[data-remove-briefing]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.removeBriefing;
        state.briefingQueue = state.briefingQueue.filter((a) => a.id !== id);
        renderBriefingBadge();
        renderBriefingDrawer();
        renderFeed();
      });
    });
  }

  const disabled = state.briefingQueue.length === 0;
  $('btn-gen-summary').disabled = disabled;
  $('btn-gen-and-speak').disabled = disabled;
}

async function runMultiBriefing(andSpeak) {
  if (!state.briefingQueue.length) {
    showToast('Önce özetlenecek haberleri seçin');
    return;
  }
  if (state.mode !== 'local') {
    // Android native standalone fallback: clean client-side briefing from loaded articles
    const summaryText = buildClientBriefing(state.briefingQueue);
    state.lastBriefingText = summaryText;
    const resultBox = $('briefing-result-box');
    $('briefing-engine-label').textContent = `SESLİ ÖZET BÜLTENİ · ${state.briefingQueue.length} HABER`;
    $('briefing-result-text').innerHTML = summaryText
      .split(/\n+/)
      .filter(Boolean)
      .map((p) => `<p>${escapeHtml(p)}</p>`)
      .join('');
    $('briefing-note').classList.add('hidden');
    resultBox.classList.remove('hidden');
    if (andSpeak) {
      speakTextWithPocketTTS(summaryText, `Sesli Özet Bülten (${state.briefingQueue.length} haber)`);
    }
    return;
  }

  const btn1 = $('btn-gen-summary');
  const btn2 = $('btn-gen-and-speak');
  const prev1 = btn1.textContent;
  const prev2 = btn2.textContent;
  btn1.disabled = true;
  btn2.disabled = true;
  btn2.textContent = andSpeak ? 'Özetleniyor ve seslendiriliyor...' : 'Özet hazırlanıyor...';

  if (andSpeak) {
    showAudioBar(`Özet bülten hazırlanıyor (${state.briefingQueue.length} haber)...`, true);
  }

  try {
    const res = await fetch('./api/summarize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        articles: state.briefingQueue,
        speak: andSpeak,
        voice: 'female_3',
        emotion: 'sakin',
      }),
    });
    const data = await res.json();
    if (!data.ok) {
      showToast(data.error || 'Özet oluşturulamadı');
      if (andSpeak) showAudioBar('Özet oluşturulamadı', false);
      return;
    }

    state.lastBriefingText = data.summary || '';
    const resultBox = $('briefing-result-box');
    $('briefing-engine-label').textContent = `SESLİ ÖZET BÜLTENİ · ${data.articleCount} HABER`;
    const paras = state.lastBriefingText.split(/\n+/).map((p) => p.trim()).filter(Boolean);
    $('briefing-result-text').innerHTML = paras.map((p) => `<p>${escapeHtml(p)}</p>`).join('');
    $('briefing-note').classList.add('hidden');
    resultBox.classList.remove('hidden');

    if (andSpeak && data.session) {
      if (data.session.ok && data.session.firstChunkUrl) {
        startProgressiveSession(data.session, `Sesli Özet Bülten (${data.articleCount} haber)`);
      } else {
        showAudioBar('Seslendirme şu an başlatılamadı', false);
        showToast('Seslendirme şu an başlatılamadı');
      }
    } else if (andSpeak && data.audio) {
      if (data.audio.ok && data.audio.audioUrl) {
        playAudioUrl(data.audio.audioUrl, `Sesli Özet Bülten (${data.articleCount} haber)`);
      } else {
        showAudioBar('Seslendirme şu an başlatılamadı', false);
        showToast('Seslendirme şu an başlatılamadı');
      }
    }
  } catch {
    showToast('Özet servisine ulaşılamadı');
    if (andSpeak) showAudioBar('Bağlantı hatası', false);
  } finally {
    btn1.disabled = false;
    btn2.disabled = false;
    btn1.textContent = prev1;
    btn2.textContent = prev2;
  }
}

/* ==================== THEME ==================== */
function initTheme() {
  const saved = localStorage.getItem(STORAGE.theme);
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  applyTheme(saved || (prefersDark ? 'dark' : 'light'));
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem(STORAGE.theme, theme);
  const meta = $('meta-theme-color');
  if (meta) meta.content = theme === 'dark' ? '#111110' : '#F4F0E6';
  if (window.KupurAndroid && typeof window.KupurAndroid.setThemeColors === 'function') {
    window.KupurAndroid.setThemeColors(theme === 'dark');
  }
}

async function loadStockPhotos() {
  try {
    const res = await fetch('./data/stock_photos.json', { cache: 'no-cache' });
    if (res.ok) {
      state.stockPhotos = await res.json();
    }
  } catch {
    state.stockPhotos = {};
  }
}

async function loadTopicsConfig() {
  try {
    const res = await fetch('./data/topics.json', { cache: 'no-cache' });
    if (res.ok) {
      const data = await res.json();
      state.topicGroups = Array.isArray(data.groups) ? data.groups : [];
    }
  } catch {
    state.topicGroups = [];
  }
}

/* ==================== TOPIC ALERTS & NOTIFICATIONS ==================== */
const STRICT_ACRONYMS = new Set([
  'abd', 'ab', 'bm', 'nato', 'töp', 'hes', 'kyk', 'sgk', 'ttb', 'tmmob',
  'tbmm', 'aym', 'aihm', 'mhrs', 'isig', 'rtük', 'disk', 'kesk', 'u.s.',
  'eu', 'war', 'g20', 'brics', 'çedes', 'lgbt', 'lgbti',
]);

function getAllTopicsFlat() {
  const out = [];
  for (const g of state.topicGroups) {
    for (const t of g.topics || []) out.push(t);
  }
  return out;
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function keywordMatchesText(haystackLower, kwRaw) {
  const kw = (kwRaw || '').trim().toLocaleLowerCase('tr-TR');
  if (!kw) return false;
  const escaped = escapeRegExp(kw);
  const left = '(?:^|[^a-zçğıöşü0-9])';
  const right = STRICT_ACRONYMS.has(kw) ? '(?=$|[^a-zçğıöşü0-9])' : '';
  return new RegExp(`${left}${escaped}${right}`, 'i').test(haystackLower);
}

function getArticleSearchText(item) {
  return `${item.title || ''} ${item.titleTr || ''} ${item.summary || ''} ${item.summaryTr || ''} ${item.sourceName || ''}`.toLocaleLowerCase('tr-TR');
}

function matchItemToTopic(item, topic) {
  if (topic.id === 'top-alanlar' && item.tab === 'top') return true;
  const hay = getArticleSearchText(item);
  return (topic.keywords || []).some((kw) => keywordMatchesText(hay, kw));
}

function getCustomKeywordList() {
  return (state.customAlertKeywords || '')
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
}

function matchItemToSelectedTopics(item) {
  const topics = getAllTopicsFlat().filter((t) => state.selectedTopics.has(t.id));
  const matchedLabels = [];
  const hay = getArticleSearchText(item);
  for (const t of topics) {
    if ((t.id === 'top-alanlar' && item.tab === 'top') || (t.keywords || []).some((kw) => keywordMatchesText(hay, kw))) {
      matchedLabels.push(t.label);
    }
  }
  for (const customKw of getCustomKeywordList()) {
    if (keywordMatchesText(hay, customKw)) {
      matchedLabels.push(`#${customKw}`);
    }
  }
  return matchedLabels;
}

function buildAlertPrefsPayload() {
  const selectedTopicObjects = getAllTopicsFlat()
    .filter((t) => state.selectedTopics.has(t.id))
    .map((t) => ({ id: t.id, label: t.label, keywords: t.keywords }));
  return {
    enabled: state.alertsEnabled,
    topics: selectedTopicObjects,
    customKeywords: getCustomKeywordList(),
    disabledSources: Array.from(state.disabledSources),
  };
}

async function fetchPushServerConfig() {
  if (!WEB_RSS_PROXY) return null;
  try {
    const res = await fetch(`${WEB_RSS_PROXY}/push/config`, { cache: 'no-store' });
    if (!res.ok) return null;
    const data = await res.json();
    state.pushConfig = data;
    return data;
  } catch {
    return null;
  }
}

async function syncPushSubscriptionToWorker(payload = null) {
  if (!WEB_RSS_PROXY) return false;
  const prefs = payload || buildAlertPrefsPayload();
  const deviceId = getOrCreateDeviceId();
  const deviceSecret = getOrCreateDeviceSecret();

  // 1. Android APK: Kotlin NotificationHelper.syncFcmSubscriptionToWorker() owns the single FCM KV subscription
  if (state.mode === 'android') {
    if (window.KupurAndroid && typeof window.KupurAndroid.getNotificationDiagnosticsJson === 'function') {
      try {
        const diag = JSON.parse(window.KupurAndroid.getNotificationDiagnosticsJson());
        if (diag.fcmToken) {
          state.fcmToken = diag.fcmToken;
          localStorage.setItem(STORAGE.fcmToken, diag.fcmToken);
        }
        state.pushSubscribed = Boolean(diag.fcmReady && diag.fcmToken && diag.fcmSyncedOk && prefs.enabled);
        return state.pushSubscribed;
      } catch {
        return false;
      }
    }
    return false;
  }

  // 2. Web / PWA with Service Worker + VAPID Web Push
  if (state.mode === 'static' && 'serviceWorker' in navigator && 'PushManager' in window) {
    if (!prefs.enabled) {
      state.pushSubscribed = false;
      // Hiç abone olmamış ziyaretçinin cihaz kimliğini sunucuya gönderme
      const existing = await navigator.serviceWorker.ready.then((r) => r.pushManager.getSubscription()).catch(() => null);
      if (!existing) return false;
      fetch(`${WEB_RSS_PROXY}/push/unsubscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId, deviceSecret }),
      }).catch(() => {});
      return false;
    }
    if (!('Notification' in window) || Notification.permission !== 'granted') {
      return false;
    }
    const cfg = state.pushConfig || (await fetchPushServerConfig());
    if (!cfg || !cfg.kvConfigured || !cfg.vapidConfigured || !cfg.vapidPublicKey) {
      return false;
    }
    try {
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(cfg.vapidPublicKey),
        });
      }
      const subJson = sub.toJSON();
      const res = await fetch(`${WEB_RSS_PROXY}/push/subscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId,
          deviceSecret,
          kind: 'webpush',
          subscription: subJson,
          ...prefs,
        }),
      });
      const data = await res.json().catch(() => ({}));
      state.pushSubscribed = Boolean(res.ok && data.ok);
      return state.pushSubscribed;
    } catch {
      return false;
    }
  }
  return false;
}

function persistAlertPrefs() {
  localStorage.setItem(STORAGE.alertsEnabled, state.alertsEnabled ? '1' : '0');
  saveJsonStorage(STORAGE.selectedTopics, Array.from(state.selectedTopics));
  localStorage.setItem(STORAGE.customAlertKeywords, state.customAlertKeywords);

  const payload = buildAlertPrefsPayload();

  if (window.KupurAndroid && typeof window.KupurAndroid.saveTopicPreferencesJson === 'function') {
    try {
      window.KupurAndroid.saveTopicPreferencesJson(JSON.stringify(payload));
    } catch {
      // ignore
    }
  } else if (state.mode === 'local') {
    fetch('./api/alerts/prefs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => {});
  }

  syncPushSubscriptionToWorker(payload).then(() => {
    if (!$('alerts-overlay')?.classList.contains('hidden')) {
      renderAlertDiagnostics();
    }
  });
}

function ingestBackgroundAlertEntry(entry) {
  if (!entry || !entry.title) return;
  const normalized = {
    id: entry.id || entry.articleId || `push-${Date.now()}`,
    title: decodeHtmlEntities(entry.title || ''),
    sourceName: entry.sourceName || 'KÜPÜR',
    topicLabel: entry.topicLabel || 'Konu Bildirimi',
    url: entry.url || '',
    timestamp: Number(entry.timestamp) || Math.floor(Date.now() / 1000),
    unread: true,
  };
  state.alertInbox = [normalized, ...state.alertInbox.filter((x) => x.id !== normalized.id)].slice(0, 50);
  saveJsonStorage(STORAGE.alertInbox, state.alertInbox);
  renderAlertsBadge();
  if (!$('alerts-overlay')?.classList.contains('hidden')) {
    renderAlertsDrawer();
  }
}

function drainAndroidBackgroundInbox() {
  if (!window.KupurAndroid || typeof window.KupurAndroid.drainBackgroundInboxJson !== 'function') return;
  try {
    const raw = window.KupurAndroid.drainBackgroundInboxJson();
    if (!raw) return;
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr) || !arr.length) return;
    for (const item of arr) {
      ingestBackgroundAlertEntry(item);
    }
  } catch {
    // ignore
  }
}

async function renderAlertDiagnostics() {
  const badge = $('alert-diag-badge');
  const permEl = $('diag-perm');
  const chanEl = $('diag-channel');
  const batRow = $('diag-battery-row');
  const batEl = $('diag-battery');
  const lastEl = $('diag-last-sync');
  const btnSettings = $('btn-open-notif-settings');
  const btnBattery = $('btn-ignore-battery');
  const btnOem = $('btn-oem-autostart');
  if (!badge || !permEl || !chanEl || !lastEl) return;

  btnSettings?.classList.add('hidden');
  btnBattery?.classList.add('hidden');
  btnOem?.classList.add('hidden');
  batRow?.classList.add('hidden');

  if (state.mode === 'android' && window.KupurAndroid && typeof window.KupurAndroid.getNotificationDiagnosticsJson === 'function') {
    try {
      const diag = JSON.parse(window.KupurAndroid.getNotificationDiagnosticsJson());
      const granted = Boolean(diag.permissionGranted && diag.notificationsEnabled);
      permEl.textContent = granted ? 'İzin Verildi' : 'Kapalı / Reddedildi';
      if (!granted) btnSettings?.classList.remove('hidden');

      const hasFcm = Boolean(diag.fcmReady && diag.fcmToken);
      const fcmSynced = Boolean(hasFcm && diag.fcmSyncedOk);
      const wmActive = Boolean(diag.workManagerScheduled);
      const alarmActive = Boolean(diag.alarmScheduled);
      chanEl.textContent = fcmSynced
        ? 'FCM Push (Aktif · Sunucu Bağlı)'
        : hasFcm
        ? `FCM Bekliyor (${diag.fcmLastError || 'Sunucu ayarı'}) · Doze Alarm + WorkManager`
        : alarmActive
        ? 'Doze Alarm + WorkManager (15 dk)'
        : wmActive
        ? 'WorkManager RSS Yedeği (15 dk)'
        : 'Planlanmadı';

      batRow?.classList.remove('hidden');
      const batOk = Boolean(diag.ignoringBatteryOptimizations);
      batEl.textContent = batOk ? 'Kısıtlamasız (Önerilen)' : 'Kısıtlı (Gecikme olabilir)';
      if (!batOk) btnBattery?.classList.remove('hidden');
      if (!fcmSynced) btnOem?.classList.remove('hidden');

      if (diag.lastSyncAtMs > 0) {
        const rel = formatRelativeTime('', Math.floor(diag.lastSyncAtMs / 1000)) || 'az önce';
        lastEl.textContent = `${rel} (${diag.lastSyncStatus || 'ok'})`;
      } else {
        lastEl.textContent = 'Henüz çalışmadı';
      }

      badge.className = 'alert-diag-pill';
      if (!granted) {
        badge.textContent = 'İzin Gerekli';
        badge.classList.add('err');
      } else if (fcmSynced || batOk) {
        badge.textContent = 'Hazır';
        badge.classList.add('ok');
      } else {
        badge.textContent = 'Pil Ayarı Önerilir';
        badge.classList.add('warn');
      }
      return;
    } catch {
      // fallback below
    }
  }

  if (state.mode === 'local') {
    permEl.textContent = 'Windows Yerel Bildirim';
    chanEl.textContent = 'Windows Arka Plan Ajanı (10 dk)';
    lastEl.textContent = state.generatedAt ? formatRelativeTime(state.generatedAt) || 'aktif' : 'hazır';
    badge.className = 'alert-diag-pill ok';
    badge.textContent = 'Aktif';
    return;
  }

  // Web / PWA diagnostics
  const perm = 'Notification' in window ? Notification.permission : 'unsupported';
  const iosNeedsHome = isIosDevice() && !isStandalonePwa();
  permEl.textContent = iosNeedsHome
    ? 'Önce Ana Ekrana Ekleyin (iOS Safari)'
    : perm === 'granted'
    ? 'İzin Verildi'
    : perm === 'denied'
    ? 'Engellendi (Tarayıcı ayarından açın)'
    : perm === 'default'
    ? 'İzin Bekleniyor'
    : 'Desteklenmiyor';

  const cfg = state.pushConfig || (await fetchPushServerConfig());
  if (state.pushSubscribed) {
    chanEl.textContent = 'Web Push (VAPID) · Kapalıyken Aktif';
  } else if (cfg && cfg.vapidConfigured && cfg.kvConfigured) {
    chanEl.textContent = state.alertsEnabled ? 'Web Push Bağlanıyor' : 'Web Push Hazır (Bildirim Kapalı)';
  } else {
    chanEl.textContent = 'Sunucu VAPID/KV Bekliyor (Yalnızca Açıkken)';
  }

  lastEl.textContent = state.generatedAt ? formatRelativeTime(state.generatedAt) || 'az önce' : '—';
  badge.className = 'alert-diag-pill';
  if (perm === 'denied') {
    badge.textContent = 'Engelli';
    badge.classList.add('err');
  } else if (state.pushSubscribed) {
    badge.textContent = 'Push Aktif';
    badge.classList.add('ok');
  } else {
    badge.textContent = 'Ön Plan';
    badge.classList.add('warn');
  }
}

function requestNativeNotificationPermission() {
  if (window.KupurAndroid && typeof window.KupurAndroid.requestNotificationPermission === 'function') {
    window.KupurAndroid.requestNotificationPermission();
  } else if ('Notification' in window && Notification.permission === 'default') {
    Notification.requestPermission()
      .then((res) => {
        if (res === 'granted') {
          syncPushSubscriptionToWorker();
        }
        renderAlertDiagnostics();
      })
      .catch(() => {});
  }
}

window.__kupurOnNotificationPermissionResult = (granted) => {
  if (granted) {
    showToast('Bildirim izni verildi');
    persistAlertPrefs();
  } else {
    showToast('Bildirim izni reddedildi — Ayarlardan açabilirsiniz');
  }
  renderAlertDiagnostics();
};

window.__kupurOnFcmToken = (token) => {
  if (!token) return;
  state.fcmToken = String(token).trim();
  localStorage.setItem(STORAGE.fcmToken, state.fcmToken);
  syncPushSubscriptionToWorker().then(() => renderAlertDiagnostics());
};

function dispatchNativeNotification(title, body, articleId = '', topicLabel = '') {
  const cleanTitle = decodeHtmlEntities(title || 'KÜPÜR');
  const cleanBody = decodeHtmlEntities(body || '');
  if (window.KupurAndroid && typeof window.KupurAndroid.sendTopicNotification === 'function') {
    window.KupurAndroid.sendTopicNotification(cleanTitle, cleanBody, articleId, topicLabel);
    return;
  }
  if (state.mode === 'local') {
    fetch('./api/notify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: cleanTitle, body: cleanBody, articleId, topic: topicLabel }),
    }).catch(() => {});
    return;
  }
  if ('Notification' in window && Notification.permission === 'granted') {
    try {
      const n = new Notification(cleanTitle, { body: cleanBody, icon: './icons/icon-192.png' });
      n.onclick = () => {
        window.focus();
        if (articleId) openArticleById(articleId);
      };
    } catch {
      // ignore
    }
  }
}

function checkNewItemsForTopicAlerts(items, allowNotify = true) {
  if (!Array.isArray(items) || !items.length) return;

  // On very first run, record current items as baseline so user isn't flooded with old articles
  if (!state.alertBaselineReady) {
    for (const it of items) {
      if (it.id) state.alertSeenIds.add(it.id);
    }
    const trimmed = Array.from(state.alertSeenIds).slice(-2500);
    state.alertSeenIds = new Set(trimmed);
    state.alertBaselineReady = true;
    saveJsonStorage(STORAGE.alertSeenIds, trimmed);
    if (window.KupurAndroid && typeof window.KupurAndroid.syncSeenAlertIdsJson === 'function') {
      try {
        window.KupurAndroid.syncSeenAlertIdsJson(JSON.stringify(trimmed));
      } catch {}
    }
    return;
  }

  const newMatched = [];
  for (const it of items) {
    if (!it.id || state.alertSeenIds.has(it.id)) continue;
    state.alertSeenIds.add(it.id);
    if (!state.alertsEnabled || !allowNotify) continue;
    if (state.selectedTopics.size === 0 && getCustomKeywordList().length === 0) continue;
    if (state.disabledSources.has(it.sourceId)) continue;
    const labels = matchItemToSelectedTopics(it);
    if (labels.length) {
      newMatched.push({ item: it, topicLabel: labels[0], allTopics: labels });
    }
  }

  const trimmedSeen = Array.from(state.alertSeenIds).slice(-2500);
  state.alertSeenIds = new Set(trimmedSeen);
  saveJsonStorage(STORAGE.alertSeenIds, trimmedSeen);
  if (window.KupurAndroid && typeof window.KupurAndroid.syncSeenAlertIdsJson === 'function') {
    try {
      window.KupurAndroid.syncSeenAlertIdsJson(JSON.stringify(trimmedSeen));
    } catch {}
  }

  if (!newMatched.length) return;

  // Prepend matched items to inbox
  for (const m of newMatched.slice(0, 20)) {
    const entry = {
      id: m.item.id,
      title: getDisplayTitle(m.item),
      sourceName: m.item.sourceName,
      topicLabel: m.topicLabel,
      timestamp: m.item.timestamp || Math.floor(Date.now() / 1000),
      unread: true,
    };
    state.alertInbox = [entry, ...state.alertInbox.filter((x) => x.id !== entry.id)].slice(0, 50);
  }
  saveJsonStorage(STORAGE.alertInbox, state.alertInbox);
  renderAlertsBadge();
  if (!$('alerts-overlay')?.classList.contains('hidden')) {
    renderAlertsDrawer();
  }

  // Deliver native OS notifications (up to 3 individual alerts, or 1 grouped summary if more)
  if (newMatched.length <= 3) {
    for (const m of newMatched) {
      dispatchNativeNotification(
        `${m.topicLabel} · ${m.item.sourceName}`,
        getDisplayTitle(m.item),
        m.item.id,
        m.topicLabel
      );
    }
  } else {
    const first = newMatched[0];
    dispatchNativeNotification(
      `${newMatched.length} yeni konu haberi`,
      `${first.topicLabel}: ${getDisplayTitle(first.item)} (+${newMatched.length - 1} haber daha)`,
      first.item.id,
      first.topicLabel
    );
  }
  showToast(`🔔 ${newMatched.length} yeni konu bildirimi geldi`);
}

function renderAlertsBadge() {
  const unread = state.alertInbox.filter((x) => x.unread).length;
  const badge = $('alerts-count');
  const btn = $('btn-alerts');
  if (!badge || !btn) return;
  badge.textContent = unread > 99 ? '99+' : String(unread);
  badge.classList.toggle('hidden', unread === 0);
  btn.classList.toggle('active', state.alertsEnabled && unread > 0);
}

function openAlertsDrawer() {
  drainAndroidBackgroundInbox();
  renderAlertsDrawer();
  renderAlertDiagnostics();
  $('alerts-overlay').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function renderAlertsDrawer() {
  const toggle = $('alert-master-toggle');
  const statusEl = $('alert-master-status');
  const customInput = $('alert-custom-keywords');
  const allTopics = getAllTopicsFlat();
  const selCount = state.selectedTopics.size;
  const kwCount = getCustomKeywordList().length;

  if (toggle) toggle.checked = state.alertsEnabled;
  if (customInput && document.activeElement !== customInput) {
    customInput.value = state.customAlertKeywords;
  }

  if (statusEl) {
    if (!state.alertsEnabled) {
      statusEl.textContent = 'Bildirimler kapalı — istediğiniz zaman açabilirsiniz';
    } else if (selCount === 0 && kwCount === 0) {
      statusEl.textContent = 'Açık — bildirim almak için aşağıdan en az 1 konu veya anahtar kelime seçin';
    } else {
      const kwNote = kwCount > 0 ? ` + ${kwCount} özel kelime` : '';
      statusEl.textContent = `Açık · ${selCount}/${allTopics.length} konu seçili${kwNote}`;
    }
  }

  const allItems = getAllItems();
  const groupsBox = $('topics-groups');
  if (groupsBox) {
    groupsBox.innerHTML = state.topicGroups
      .map((grp) => {
        const grpTopics = grp.topics || [];
        const allSelected = grpTopics.length > 0 && grpTopics.every((t) => state.selectedTopics.has(t.id));
        const chipsHtml = grpTopics
          .map((topic) => {
            const sel = state.selectedTopics.has(topic.id);
            const matchCnt = allItems.reduce((acc, it) => acc + (matchItemToTopic(it, topic) ? 1 : 0), 0);
            return `
              <button type="button" class="topic-chip ${sel ? 'selected' : ''}" data-topic-id="${escapeHtml(topic.id)}">
                <span>${escapeHtml(topic.label)}</span>
                <span class="topic-chip-cnt">${matchCnt}</span>
              </button>
            `;
          })
          .join('');
        return `
          <div class="topic-group">
            <div class="topic-group-head">
              <span class="topic-group-title">${escapeHtml(grp.label)}</span>
              <button type="button" class="topic-group-toggle" data-topic-group="${escapeHtml(grp.id)}">
                ${allSelected ? 'Grubu Kaldır' : 'Grubu Seç'}
              </button>
            </div>
            <div class="topic-chips">${chipsHtml}</div>
          </div>
        `;
      })
      .join('');

    groupsBox.querySelectorAll('[data-topic-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tid = btn.dataset.topicId;
        if (state.selectedTopics.has(tid)) {
          state.selectedTopics.delete(tid);
        } else {
          state.selectedTopics.add(tid);
          if (!state.alertsEnabled) {
            state.alertsEnabled = true;
            requestNativeNotificationPermission();
          }
        }
        persistAlertPrefs();
        renderAlertsBadge();
        renderAlertsDrawer();
      });
    });

    groupsBox.querySelectorAll('[data-topic-group]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const gid = btn.dataset.topicGroup;
        const grp = state.topicGroups.find((g) => g.id === gid);
        if (!grp) return;
        const allSel = grp.topics.every((t) => state.selectedTopics.has(t.id));
        for (const t of grp.topics) {
          if (allSel) state.selectedTopics.delete(t.id);
          else state.selectedTopics.add(t.id);
        }
        if (!allSel && !state.alertsEnabled) {
          state.alertsEnabled = true;
          requestNativeNotificationPermission();
        }
        persistAlertPrefs();
        renderAlertsBadge();
        renderAlertsDrawer();
      });
    });
  }

  const inbox = $('alerts-inbox');
  if (inbox) {
    if (!state.alertInbox.length) {
      inbox.innerHTML = `
        <div class="briefing-empty">
          Henüz yeni konu bildirimi yok.<br/>
          Seçtiğiniz konularda yeni haber düştüğünde burada listelenir ve cihazınıza bildirim gönderilir.
        </div>
      `;
    } else {
      inbox.innerHTML = state.alertInbox
        .map(
          (entry) => `
            <div class="alert-inbox-item ${entry.unread ? 'unread' : ''}" data-alert-article="${escapeHtml(entry.id)}">
              <div class="alert-inbox-meta">
                <span class="alert-topic-tag">${escapeHtml(entry.topicLabel)}</span>
                <span>${escapeHtml(entry.sourceName)}</span>
                <span>·</span>
                <span class="mono">${escapeHtml(formatRelativeTime('', entry.timestamp) || 'yeni')}</span>
              </div>
              <div class="alert-inbox-title">${escapeHtml(decodeHtmlEntities(entry.title))}</div>
            </div>
          `
        )
        .join('');

      inbox.querySelectorAll('[data-alert-article]').forEach((el) => {
        el.addEventListener('click', () => {
          const aid = el.dataset.alertArticle;
          const found = state.alertInbox.find((x) => x.id === aid);
          if (found) found.unread = false;
          saveJsonStorage(STORAGE.alertInbox, state.alertInbox);
          renderAlertsBadge();
          closeOverlays();
          openArticleById(aid, found?.url || '');
        });
      });
    }
  }
}

function tryResolvePendingArticleOpen() {
  if (!state.pendingOpenArticleId) return;
  const aid = state.pendingOpenArticleId;
  const fallbackUrl = state.pendingOpenArticleUrl;
  const art = getAllItems().find((it) => it.id === aid);
  if (art) {
    state.pendingOpenArticleId = '';
    state.pendingOpenArticleUrl = '';
    openReader(art);
  } else if (fallbackUrl && /^https?:\/\//i.test(fallbackUrl)) {
    state.pendingOpenArticleId = '';
    state.pendingOpenArticleUrl = '';
    if (window.KupurAndroid && typeof window.KupurAndroid.openExternal === 'function') {
      window.KupurAndroid.openExternal(fallbackUrl);
    } else {
      window.open(safeHttpUrl(fallbackUrl), '_blank', 'noopener,noreferrer');
    }
  }
}

function openArticleById(articleId, fallbackUrl = '') {
  if (!articleId) {
    if (fallbackUrl && /^https?:\/\//i.test(fallbackUrl)) {
      if (window.KupurAndroid && typeof window.KupurAndroid.openExternal === 'function') {
        window.KupurAndroid.openExternal(fallbackUrl);
      } else {
        window.open(safeHttpUrl(fallbackUrl), '_blank', 'noopener,noreferrer');
      }
    }
    return;
  }
  const art = getAllItems().find((it) => it.id === articleId);
  if (art) {
    state.pendingOpenArticleId = '';
    state.pendingOpenArticleUrl = '';
    openReader(art);
    return;
  }
  // Article arrived via push while app was closed — fetch fresh feed and auto-open once loaded
  state.pendingOpenArticleId = articleId;
  state.pendingOpenArticleUrl = fallbackUrl || '';
  showToast('Yeni haber akıştan getiriliyor...');
  loadFeeds(true, { silent: true }).then(() => {
    if (state.mode !== 'android') {
      tryResolvePendingArticleOpen();
    }
  });
}

window.__kupurOpenArticleById = (articleId, fallbackUrl = '') => {
  openArticleById(articleId, fallbackUrl);
};

function configureAutoRefreshTimer() {
  if (state.autoRefreshTimer) {
    clearInterval(state.autoRefreshTimer);
    state.autoRefreshTimer = null;
  }
  const mins = Number(state.autoRefreshMin || 0);
  if (mins > 0) {
    state.autoRefreshTimer = setInterval(() => {
      if (!document.hidden) {
        loadFeeds(true, { silent: true });
      }
    }, mins * 60 * 1000);
  }
}

/* ==================== DATA LOADING ==================== */
function applyFeedPayload(payload, prevIds = null, opts = {}) {
  const { showUpdatedToast = false, silent = false } = opts;
  state.tabs = payload.tabs || [];
  state.topDirectory = payload.topDirectory || [];
  state.sources = payload.sources || [];
  state.sourceStatus = payload.sourceStatus || [];
  state.items = sanitizeTopItems(payload.items || [], state.sources);
  state.generatedAt = payload.generatedAt || '';
  state.lastFetchAtMs = Date.now();

  if (!state.tabs.some((t) => t.id === state.activeTab) && state.tabs.length) {
    state.activeTab = state.tabs[0].id;
  }

  renderAll();
  checkNewItemsForTopicAlerts(state.items, true);
  tryResolvePendingArticleOpen();
  if (showUpdatedToast) {
    if (silent && prevIds) {
      const added = state.items.filter((it) => !prevIds.has(it.id)).length;
      if (added > 0) showToast(`${added} yeni haber akışa eklendi`);
    } else if (!silent) {
      showToast('Küpür akışı güncellendi');
    }
  }
}

async function loadFeeds(forceRefresh = false, opts = {}) {
  const silent = Boolean(opts && opts.silent);
  const refreshBtn = $('btn-refresh');
  if (!silent) refreshBtn.classList.add('spinning');
  if (!state.items.length && !silent) renderSkeleton();

  const prevIds = new Set(state.items.map((it) => it.id));

  // 1. Native Android APK: instant cache-first boot + non-blocking background refresh
  if (window.KupurAndroid && typeof window.KupurAndroid.getCachedFeedsJson === 'function') {
    state.mode = 'android';
    if (!forceRefresh) {
      try {
        const raw = window.KupurAndroid.getCachedFeedsJson();
        if (raw) {
          applyFeedPayload(JSON.parse(raw));
        }
      } catch (err) {
        console.error('Android cached feed load failed:', err);
      }
      refreshBtn.classList.remove('spinning');
      // Refresh live feeds silently in background if stale so startup is instant (<200ms)
      const isStale =
        typeof window.KupurAndroid.isFeedsCacheStale === 'function'
          ? window.KupurAndroid.isFeedsCacheStale()
          : true;
      if (isStale && typeof window.KupurAndroid.refreshFeedsAsync === 'function') {
        window.KupurAndroid.refreshFeedsAsync(false);
      }
      return;
    }

    // Manual or scheduled refresh on Android: run asynchronously without freezing UI
    if (typeof window.KupurAndroid.refreshFeedsAsync === 'function') {
      state._pendingAndroidPrevIds = prevIds;
      state._pendingAndroidSilent = silent;
      window.KupurAndroid.refreshFeedsAsync(!silent);
      return;
    }
  }

  let payload = null;
  if (window.KupurAndroid && typeof window.KupurAndroid.getFeedsJson === 'function') {
    try {
      const raw = window.KupurAndroid.getFeedsJson(Boolean(forceRefresh));
      if (raw) {
        payload = JSON.parse(raw);
        state.mode = 'android';
      }
    } catch (err) {
      console.error('Android bridge load failed:', err);
    }
  }

  // 2. Native Windows desktop / local Python API
  if (!payload) {
    try {
      const apiUrl = forceRefresh ? './api/feeds?refresh=1' : './api/feeds';
      const res = await fetch(apiUrl, { cache: 'no-store' });
      if (res.ok && (res.headers.get('content-type') || '').includes('application/json')) {
        payload = await res.json();
        state.mode = 'local';
      }
    } catch {
      // fallback below
    }
  }

  if (!payload) {
    try {
      const res = await fetch(`./data/feeds.json?t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) {
        payload = await res.json();
        state.mode = 'static';
        // Merge any previously browser-fetched live items cached in localStorage
        payload = mergeWebLiveCacheIntoPayload(payload);
      }
    } catch (err) {
      console.error('Static feed load failed:', err);
      // Pure offline fallback from browser localStorage cache if SW cache missed
      const liveFallback = readJsonStorage(STORAGE.webLiveCache, null);
      if (liveFallback && Array.isArray(liveFallback.items) && liveFallback.items.length) {
        state.mode = 'static';
        payload = {
          generatedAt: liveFallback.generatedAt || '',
          tabs: state.tabs.length ? state.tabs : [
            { id: 'sol', label: 'Sol / Sosyalist', shortLabel: 'Sol Mecra', description: 'Çevrimdışı önbellek' },
            { id: 'turkiye', label: 'Türkiye', shortLabel: 'Türkiye', description: 'Çevrimdışı önbellek' },
            { id: 'yerel', label: 'Yerel Basın', shortLabel: 'Yerel', description: 'Çevrimdışı önbellek' },
            { id: 'dunya', label: 'Dünya', shortLabel: 'Dünya', description: 'Çevrimdışı önbellek' },
            { id: 'top', label: 'TÖP & Alanlar', shortLabel: 'TÖP & Alanlar', description: 'Çevrimdışı önbellek' },
          ],
          topDirectory: state.topDirectory,
          sources: state.sources,
          sourceStatus: [],
          items: liveFallback.items,
        };
      }
    }
  }

  refreshBtn.classList.remove('spinning');

  if (!payload) {
    $('feed-region').innerHTML = `
      <div class="empty-state">
        <h2>Akışa ulaşılamadı</h2>
        <p>İnternet bağlantınızı veya yerel sunucuyu kontrol edip yenilemeyi deneyin.</p>
        <button type="button" class="outline-btn" id="btn-retry-load">Tekrar Dene</button>
      </div>
    `;
    $('btn-retry-load')?.addEventListener('click', () => loadFeeds(true));
    return;
  }

  state.tabs = payload.tabs || [];
  state.topDirectory = payload.topDirectory || [];
  state.sources = payload.sources || [];
  state.sourceStatus = payload.sourceStatus || [];
  state.items = sanitizeTopItems(payload.items || [], state.sources);
  state.generatedAt = payload.generatedAt || '';
  state.lastFetchAtMs = Date.now();

  if (!state.tabs.some((t) => t.id === state.activeTab) && state.tabs.length) {
    state.activeTab = state.tabs[0].id;
  }

  await refreshCustomSources();

  if (state.mode === 'local') {
    loadServerStatus();
  }

  renderAll();
  checkNewItemsForTopicAlerts(state.items, true);
  tryResolvePendingArticleOpen();

  // In static Web mode (GitHub Pages), also refresh live RSS directly inside the user's browser
  if (state.mode === 'static' && navigator.onLine !== false && (forceRefresh || isWebLiveCacheStale())) {
    refreshFeedsInBrowser({ silent: !forceRefresh || silent, prevIds });
    return;
  }
  if (state.mode === 'static' && navigator.onLine === false && forceRefresh && !silent) {
    showToast('Çevrimdışı moddasınız — önbellekteki haberler gösteriliyor');
    return;
  }

  if (forceRefresh) {
    if (silent) {
      const added = state.items.filter((it) => !prevIds.has(it.id)).length;
      if (added > 0) showToast(`${added} yeni haber akışa eklendi`);
    } else {
      showToast('Küpür akışı güncellendi');
    }
  }
}

/* ==================== BROWSER-SIDE LIVE RSS ENGINE (WEB / GITHUB PAGES) ==================== */
const DIRECT_CORS_SOURCE_IDS = new Set([
  'cumhuriyet', 'sozcu', 'bagimsiz-kocaeli', 'ses-kocaeli', 'kocaeli-koz',
  'imece-mersin', 'anayurt-ankara', 'canakkale-kalem', 'telgraf-antep',
  'kuzey-ekspres', 'iz-gazete', 'dokuz-eylul',
]);

function isWebLiveCacheStale() {
  const cached = readJsonStorage(STORAGE.webLiveCache, null);
  if (!cached || !cached.fetchedAt) return true;
  return Date.now() - cached.fetchedAt > 10 * 60 * 1000;
}

function mergeWebLiveCacheIntoPayload(payload) {
  const cached = readJsonStorage(STORAGE.webLiveCache, null);
  if (!cached || !Array.isArray(cached.items) || !cached.items.length) return payload;
  const byId = new Map((payload.items || []).map((it) => [it.id, it]));
  for (const liveIt of cached.items) {
    if (liveIt && liveIt.id && !byId.has(liveIt.id)) {
      byId.set(liveIt.id, liveIt);
    }
  }
  const merged = sanitizeTopItems(
    Array.from(byId.values()).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)),
    payload.sources || []
  );
  return {
    ...payload,
    generatedAt: cached.generatedAt || payload.generatedAt,
    items: merged,
  };
}

function upgradeBrowserImgUrl(url = '') {
  let u = String(url || '').trim();
  if (!u) return '';
  u = u.replace(/\/rcman\/Cw\d{2,3}h\d{2,3}[^/]*\//, '/rcman/Cw1280h720q95gc/');
  u = u.replace(/\/2\/(?:150|200|240|300|320)\/(?:84|112|135|169|180)\//, '/2/1280/720/');
  if (u.includes('ichef.bbci.co.uk/')) u = u.replace(/\/(?:240|320|480)\//, '/976/');
  if (u.includes('i.guim.co.uk/')) u = u.replace(/width=\d+/, 'width=1200');
  if (u.includes('ytimg.com/vi/')) u = u.replace(/\/(?:hqdefault|mqdefault|default)\.jpg/, '/maxresdefault.jpg');
  return u;
}

function stripHtmlClient(raw = '') {
  return decodeHtmlEntities(String(raw || '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

async function parseRssXmlInBrowser(xmlText, src) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'text/xml');
  if (doc.querySelector('parsererror')) return [];

  const nodes = Array.from(doc.querySelectorAll('item, entry')).slice(0, 20);
  const out = [];

  for (const el of nodes) {
    const title = stripHtmlClient(el.querySelector('title')?.textContent || '');
    if (!title) continue;

    let link = '';
    const linkEl = el.querySelector('link');
    if (linkEl) {
      link = (linkEl.getAttribute('href') || linkEl.textContent || '').trim();
    }
    if (!link) {
      const guid = (el.querySelector('guid, id')?.textContent || '').trim();
      if (guid.startsWith('http')) link = guid;
    }
    if (!link.startsWith('http')) continue;

    const descRaw = el.querySelector('description, summary')?.textContent || '';
    const contentRaw = el.getElementsByTagNameNS('*', 'encoded')[0]?.textContent || el.querySelector('content')?.textContent || '';
    let summary = stripHtmlClient(descRaw || contentRaw);
    if (summary.length > 280) summary = summary.slice(0, 280).replace(/\s+\S*$/, '') + '…';

    const dateStr = (el.querySelector('pubDate, published, updated')?.textContent || '').trim();
    const parsedMs = dateStr ? Date.parse(dateStr) : NaN;
    const ts = Number.isFinite(parsedMs) ? parsedMs / 1000 : Date.now() / 1000;
    const publishedAt = Number.isFinite(parsedMs) ? new Date(parsedMs).toISOString() : new Date().toISOString();

    let image = '';
    const enc = el.querySelector('enclosure[url]');
    if (enc && (enc.getAttribute('type') || '').includes('image')) {
      image = enc.getAttribute('url') || '';
    }
    if (!image) {
      const mediaNodes = el.getElementsByTagNameNS('*', 'content');
      for (const mn of mediaNodes) {
        const u = mn.getAttribute('url') || '';
        if (u.startsWith('http')) {
          image = u;
          break;
        }
      }
    }
    if (!image) {
      const thumbNodes = el.getElementsByTagNameNS('*', 'thumbnail');
      if (thumbNodes[0]?.getAttribute('url')) image = thumbNodes[0].getAttribute('url');
    }
    if (!image) {
      const imgMatch = (contentRaw || descRaw).match(/<img[^>]+src=["']([^"']+)["']/i);
      if (imgMatch && imgMatch[1].startsWith('http')) image = imgMatch[1];
    }
    image = upgradeBrowserImgUrl(decodeHtmlEntities(image));

    const id = await canonicalArticleId(src.id, link);
    out.push({
      id,
      title,
      link,
      summary,
      content: '',
      image,
      publishedAt,
      timestamp: ts,
      author: stripHtmlClient(el.querySelector('author, creator')?.textContent || '').slice(0, 80),
      categories: [],
      sourceId: src.id,
      sourceName: src.shortName || src.name,
      sourceFullName: src.name,
      sourceTag: src.tag || '',
      tab: src.tab,
      lang: src.lang || 'tr',
    });
  }
  return out;
}

async function parseResmiGazeteInBrowser(htmlText, src) {
  const out = [];
  const seen = new Set();
  const nowIso = new Date().toISOString();
  const baseTs = Date.now() / 1000;
  const rx = /<a[^>]+href=["']([^"']*eskiler\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  let idx = 0;
  while ((m = rx.exec(htmlText)) !== null && out.length < 20) {
    let href = decodeHtmlEntities(m[1].trim());
    if (href.startsWith('/')) href = 'https://www.resmigazete.gov.tr' + href;
    else if (!href.startsWith('http')) href = 'https://www.resmigazete.gov.tr/' + href.replace(/^\/+/, '');
    if (seen.has(href)) continue;
    const title = stripHtmlClient(m[2]).replace(/^[–—\-\s]+/, '').trim();
    if (title.length < 12 || /^pdf görüntüle/i.test(title)) continue;
    seen.add(href);
    const id = await canonicalArticleId(src.id, href);
    out.push({
      id,
      title,
      link: href,
      summary: 'T.C. Resmî Gazete günlük sayı içeriği — kararın tam metnini görmek için açabilirsiniz.',
      content: '',
      image: '',
      publishedAt: nowIso,
      timestamp: baseTs - idx,
      author: 'T.C. Resmî Gazete',
      categories: ['Mevzuat'],
      sourceId: src.id,
      sourceName: src.shortName || src.name,
      sourceFullName: src.name,
      sourceTag: src.tag || 'Mevzuat & Karar',
      tab: src.tab,
      lang: 'tr',
    });
    idx++;
  }
  return out;
}

async function parseHtmlListingInBrowser(htmlText, baseUrl, src) {
  const out = [];
  const seen = new Set();
  const baseHost = extractHostClient(baseUrl);
  const nowIso = new Date().toISOString();
  const baseTs = Date.now() / 1000;
  const skipPrefs = [
    'kategori/', 'category/', 'tag/', 'etiket/', 'etiketler/', 'yazar/', 'author/',
    'sayfa/', 'page/', 'iletisim', 'kunye', 'hakkimizda', 'wp-content/', 'wp-includes/',
    'assets/', 'gizlilik', 'cerez', 'abone', 'video-galeri', 'foto-galeri', 'arsiv', 'arama', 'search',
  ];
  const skipExts = ['.css', '.js', '.png', '.jpg', '.jpeg', '.webp', '.svg', '.woff', '.woff2', '.pdf', '.xml'];
  const rx = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]{0,1200}?)<\/a>/gi;
  let m;
  while ((m = rx.exec(htmlText)) !== null && out.length < 20) {
    const rawHref = decodeHtmlEntities(m[1].trim());
    if (!rawHref || rawHref.startsWith('#') || /^javascript:|^mailto:|^tel:/i.test(rawHref)) continue;
    let fullUrl = '';
    try {
      fullUrl = new URL(rawHref, baseUrl).href;
    } catch {
      continue;
    }
    if (!fullUrl.startsWith('http://') && !fullUrl.startsWith('https://')) continue;
    if (baseHost && extractHostClient(fullUrl) !== baseHost) continue;
    let path = '';
    try {
      path = new URL(fullUrl).pathname.replace(/^\/+|\/+$/g, '');
    } catch {
      continue;
    }
    const lowPath = path.toLowerCase();
    if (path.length < 12 || seen.has(lowPath)) continue;
    if (skipPrefs.some((p) => lowPath.startsWith(p)) || skipExts.some((e) => lowPath.endsWith(e))) continue;
    if (!path.includes('-') && !lowPath.endsWith('.html') && !/\d{4,}/.test(path)) continue;

    const inner = m[2];
    const title = stripHtmlClient(inner)
      .replace(/\s+\d{2}\.\d{2}\.\d{4}(?:\s+\d{2}:\d{2})?\s*$/, '')
      .trim();
    if (title.length < 22 || title.length > 180) continue;
    if (title.replace(/\s+/g, '').includes("'+data[") || title.toLowerCase().includes('javascript')) continue;

    seen.add(lowPath);
    const imgM = inner.match(/<img[^>]+(?:src|data-src)=["']([^"']+)["']/i);
    const img = imgM && imgM[1].startsWith('http') ? upgradeBrowserImgUrl(decodeHtmlEntities(imgM[1])) : '';
    const idx = out.length;
    const id = await canonicalArticleId(src.id, fullUrl);
    out.push({
      id,
      title,
      link: fullUrl,
      summary: '',
      content: '',
      image: img,
      publishedAt: nowIso,
      timestamp: baseTs - idx * 60,
      author: src.shortName || src.name,
      categories: [],
      sourceId: src.id,
      sourceName: src.shortName || src.name,
      sourceFullName: src.name,
      sourceTag: src.tag || '',
      tab: src.tab,
      lang: src.lang || 'tr',
    });
  }
  return out;
}

async function fetchOneFeedInBrowser(src) {
  if (src.tab === 'top') {
    if (src.source_verified === false) return [];
    const rawUrl = String(src.url || '').trim();
    if (!rawUrl || rawUrl.includes('news.google.com') || rawUrl.includes('bing.com')) return [];
  }
  const candidates = [src.url, ...(Array.isArray(src.fallbackUrls) ? src.fallbackUrls : [])].filter(
    (u) => Boolean(u) && !(src.tab === 'top' && (u.includes('news.google.com') || u.includes('bing.com')))
  );
  for (const targetUrl of candidates) {
    if (targetUrl.includes('resmigazete.gov.tr') && !WEB_RSS_PROXY) continue;
    const fetchUrl = WEB_RSS_PROXY
      ? `${WEB_RSS_PROXY.replace(/\/$/, '')}/?url=${encodeURIComponent(targetUrl)}`
      : targetUrl;

    for (let attempt = 0; attempt < 2; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      try {
        const res = await fetch(fetchUrl, { signal: ctrl.signal, cache: 'no-store' });
        if (!res.ok) continue;
        const body = await res.text();
        const looksHtml = /<html/i.test(body.slice(0, 2000));
        let items;
        if (targetUrl.includes('resmigazete.gov.tr') && looksHtml) {
          items = await parseResmiGazeteInBrowser(body, src);
        } else if (src.htmlListing && !targetUrl.includes('news.google.com') && looksHtml) {
          items = await parseHtmlListingInBrowser(body, targetUrl, src);
        } else {
          items = await parseRssXmlInBrowser(body, src);
          if (!items.length && src.tab !== 'top' && !targetUrl.includes('news.google.com') && looksHtml) {
            items = await parseHtmlListingInBrowser(body, targetUrl, src);
          }
        }
        if (src.tab === 'top') {
          items = items
            .map((it) => {
              const b = detectPlatformBadge(it);
              return { ...it, platform: b?.key || 'web', platformLabel: b?.label || 'Resmî Web' };
            })
            .filter((it) => isOfficialTopItemClient(it));
        }
        if (items.length) return items;
      } catch {
        // retry once on transient network error
      } finally {
        clearTimeout(timer);
      }
    }
  }
  return [];
}

async function refreshFeedsInBrowser({ silent = false, prevIds = null } = {}) {
  const refreshBtn = $('btn-refresh');
  if (!silent) refreshBtn?.classList.add('spinning');

  const activeSources = state.sources.filter(
    (s) => !state.disabledSources.has(s.id) && (WEB_RSS_PROXY || DIRECT_CORS_SOURCE_IDS.has(s.id))
  );

  const collected = [];
  const batchSize = 12;
  for (let i = 0; i < activeSources.length; i += batchSize) {
    const batch = activeSources.slice(i, i + batchSize);
    const results = await Promise.all(batch.map((s) => fetchOneFeedInBrowser(s)));
    for (const arr of results) collected.push(...arr);
  }

  refreshBtn?.classList.remove('spinning');

  if (!collected.length) {
    if (!silent) showToast('Akış güncel');
    return;
  }

  // Merge by link while preserving previously enriched og:image & Turkish translations
  const byLink = new Map(state.items.map((it) => [it.link, it]));
  let newlyAdded = 0;
  for (const it of collected) {
    const existing = byLink.get(it.link);
    if (!existing) {
      byLink.set(it.link, it);
      newlyAdded++;
    } else if (!existing.image && it.image) {
      existing.image = it.image;
    }
  }

  const merged = Array.from(byLink.values()).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
  const nowIso = new Date().toISOString();
  state.items = merged;
  state.generatedAt = nowIso;
  state.lastFetchAtMs = Date.now();

  // Persist browser-fetched live items (capped to 400 latest so localStorage stays light)
  saveJsonStorage(STORAGE.webLiveCache, {
    fetchedAt: Date.now(),
    generatedAt: nowIso,
    items: collected.slice(0, 400),
  });

  renderAll();
  checkNewItemsForTopicAlerts(state.items, true);
  tryResolvePendingArticleOpen();

  if (!silent) {
    showToast(newlyAdded > 0 ? `${newlyAdded} yeni haber tarayıcıdan güncellendi` : 'Küpür akışı güncel');
  } else if (newlyAdded > 0 && prevIds) {
    showToast(`${newlyAdded} yeni haber akışa eklendi`);
  }
}

window.__kupurOnBackgroundFeeds = (ok, isManual) => {
  $('btn-refresh')?.classList.remove('spinning');
  if (!ok || !window.KupurAndroid || typeof window.KupurAndroid.getCachedFeedsJson !== 'function') {
    if (isManual) showToast('Akış güncellenemedi, bağlantıyı kontrol edin');
    return;
  }
  try {
    const raw = window.KupurAndroid.getCachedFeedsJson();
    if (!raw) return;
    const payload = JSON.parse(raw);
    const prevIds = state._pendingAndroidPrevIds || new Set(state.items.map((it) => it.id));
    const silent = isManual ? false : Boolean(state._pendingAndroidSilent ?? true);
    state._pendingAndroidPrevIds = null;
    applyFeedPayload(payload, prevIds, { showUpdatedToast: true, silent });
  } catch (err) {
    console.error('Background feed apply failed:', err);
  }
};

async function refreshCustomSources() {
  if (!state.customSources.length || state.mode !== 'local') {
    state.customItems = [];
    return;
  }
  const collected = [];
  await Promise.all(
    state.customSources.map(async (src) => {
      try {
        const res = await fetch('./api/custom-feed', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(src),
        });
        if (res.ok) {
          const data = await res.json();
          if (data.ok && Array.isArray(data.items)) collected.push(...data.items);
          if (data.status) {
            const idx = state.sourceStatus.findIndex((s) => s.id === src.id);
            if (idx >= 0) state.sourceStatus[idx] = data.status;
            else state.sourceStatus.push(data.status);
          }
        }
      } catch {
        // ignore
      }
    })
  );
  state.customItems = collected;
}

async function loadServerStatus() {
  try {
    const res = await fetch('./api/health');
    if (!res.ok) return;
    const data = await res.json();
    state.ttsStatus = data.tts || null;
    state.aiStatus = data.ai || null;
    if (data.version) state.serverVersion = String(data.version);
    renderAboutInfo();
    const box = $('lan-urls');
    if (data.lanUrls && data.lanUrls.length) {
      box.innerHTML =
        `<div>Aynı Wi-Fi'deki Android telefondan açın:</div>` +
        data.lanUrls.map((u) => `<div><strong>${escapeHtml(u)}</strong></div>`).join('');
      box.classList.remove('hidden');
    }
    syncAiSettingsUi();
    loadWinBgAutostartStatus();
  } catch {
    // ignore
  }
}

async function loadWinBgAutostartStatus() {
  if (state.mode !== 'local') return;
  try {
    const res = await fetch('./api/background/autostart');
    if (!res.ok) return;
    const data = await res.json();
    const row = $('win-bg-agent-row');
    const chk = $('win-bg-agent-toggle');
    if (row && chk && data.ok) {
      row.classList.remove('hidden');
      chk.checked = Boolean(data.enabled);
    }
  } catch {
    // ignore
  }
}

/* ==================== APP UPDATE CHECKER (GITHUB RELEASES) ==================== */
function compareSemverClient(a, b) {
  const pa = String(a || '').replace(/^v/i, '').split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b || '').replace(/^v/i, '').split('.').map((x) => parseInt(x, 10) || 0);
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va !== vb) return va > vb ? 1 : -1;
  }
  return 0;
}

function applyUpdateInfoToUi(info, isManual = false) {
  if (!info || !info.ok) {
    if (isManual) showToast('Güncelleme sunucusuna şu an ulaşılamadı');
    return;
  }
  state.updateInfo = info;
  const statusEl = $('about-update-status');
  const applyBtn = $('btn-about-apply-update');
  const banner = $('update-banner');
  const msg = $('update-banner-msg');

  if (info.hasUpdate) {
    const tag = info.tagName || `v${info.latestVersion}`;
    if (statusEl) statusEl.textContent = `Yeni sürüm var: ${tag}`;
    if (applyBtn) {
      applyBtn.textContent = `${tag} Sürümüne Güncelle`;
      applyBtn.classList.remove('hidden');
    }
    if (msg) msg.textContent = `Yeni KÜPÜR sürümü yayınlandı (${tag})`;
    if (banner) banner.classList.remove('hidden');

    const prevNotified = localStorage.getItem(STORAGE.notifiedUpdateTag) || '';
    if (!isManual && tag && prevNotified !== tag) {
      localStorage.setItem(STORAGE.notifiedUpdateTag, tag);
      if (state.mode === 'local') {
        dispatchNativeNotification(
          `KÜPÜR Yeni Sürüm Hazır (${tag})`,
          'Yeni sürüm yayınlandı. Güncellemek için KÜPÜR penceresindeki Güncelle düğmesine tıklayın.'
        );
      }
    }
    if (isManual) showToast(`Yeni sürüm bulundu: ${tag}`);
  } else {
    if (statusEl) statusEl.textContent = 'Güncel';
    if (applyBtn) applyBtn.classList.add('hidden');
    if (banner) banner.classList.add('hidden');
    if (isManual) showToast('KÜPÜR en güncel sürümde');
  }
}

window.__kupurOnUpdateInfo = (jsonStr, isManual) => {
  try {
    applyUpdateInfoToUi(JSON.parse(jsonStr), Boolean(isManual));
  } catch {
    if (isManual) showToast('Güncelleme kontrol edilemedi');
  }
};

async function checkForAppUpdate(isManual = false) {
  if (isManual) showToast('Güncellemeler denetleniyor...');
  if (window.KupurAndroid && typeof window.KupurAndroid.checkAppUpdateAsync === 'function') {
    window.KupurAndroid.checkAppUpdateAsync(Boolean(isManual));
    return;
  }
  if (state.mode === 'local') {
    try {
      const res = await fetch(`./api/update/check?force=${isManual ? '1' : '0'}`);
      const data = await res.json();
      applyUpdateInfoToUi(data, isManual);
      return;
    } catch {
      if (isManual) showToast('Güncelleme kontrol edilemedi');
      return;
    }
  }
  // Static web fallback
  try {
    const res = await fetch('https://api.github.com/repos/Efe-Ulas/kupur/releases/latest');
    if (!res.ok) throw new Error('HTTP');
    const rel = await res.json();
    const tag = String(rel.tag_name || '').trim();
    const latest = tag.replace(/^v/i, '');
    applyUpdateInfoToUi(
      {
        ok: true,
        currentVersion: APP_VERSION,
        latestVersion: latest,
        tagName: tag,
        releaseUrl: rel.html_url || 'https://github.com/Efe-Ulas/kupur/releases/latest',
        apkUrl: rel.html_url || 'https://github.com/Efe-Ulas/kupur/releases/latest',
        hasUpdate: Boolean(latest) && compareSemverClient(latest, APP_VERSION) > 0,
      },
      isManual
    );
  } catch {
    if (isManual) showToast('Güncelleme kontrol edilemedi');
  }
}

async function performAppUpdate() {
  const info = state.updateInfo;
  if (!info || !info.hasUpdate) {
    checkForAppUpdate(true);
    return;
  }
  if (window.KupurAndroid && typeof window.KupurAndroid.openExternal === 'function') {
    const dlUrl = info.apkUrl || info.releaseUrl || 'https://github.com/Efe-Ulas/kupur/releases/latest';
    showToast('Yeni KUPUR.apk indiriliyor...');
    window.KupurAndroid.openExternal(dlUrl);
    return;
  }
  if (state.mode === 'local') {
    const btn = $('btn-update-now');
    const prevText = btn ? btn.textContent : 'Güncelle';
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'İndiriliyor...';
    }
    showToast('Yeni sürüm GitHub üzerinden indiriliyor...');
    try {
      const res = await fetch('./api/update/apply', { method: 'POST' });
      const data = await res.json();
      if (data.ok) {
        showToast('Güncelleme tamamlandı! Değişiklikler için KÜPÜR penceresini kapatıp yeniden açın.');
        $('update-banner-msg').textContent = 'Güncelleme kuruldu — KÜPÜR penceresini kapatıp yeniden açın.';
        if (btn) btn.classList.add('hidden');
      } else {
        showToast(data.error || 'Otomatik güncelleme başarısız, sürüm sayfası açılıyor...');
        window.open(safeHttpUrl(info.releaseUrl || 'https://github.com/Efe-Ulas/kupur/releases/latest'), '_blank', 'noopener,noreferrer');
      }
    } catch {
      window.open(safeHttpUrl(info.releaseUrl || 'https://github.com/Efe-Ulas/kupur/releases/latest'), '_blank', 'noopener,noreferrer');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = prevText;
      }
    }
    return;
  }
  window.open(safeHttpUrl(info.releaseUrl || 'https://github.com/Efe-Ulas/kupur/releases/latest'), '_blank', 'noopener,noreferrer');
}

function syncAiSettingsUi() {
  if (state.aiStatus) {
    $('ai-provider-select').value = state.aiStatus.provider || 'builtin';
    if (state.aiStatus.model) $('ai-model-input').value = state.aiStatus.model;
    if (state.aiStatus.openaiBaseUrl) $('ai-openai-base').value = state.aiStatus.openaiBaseUrl;
    toggleAiProviderRows();
    const hint = $('ai-settings-hint');
    if (state.aiStatus.provider === 'gemini' && state.aiStatus.hasGeminiKey) {
      hint.textContent = 'Google Gemini aktif.';
    } else if (state.aiStatus.provider === 'openai') {
      hint.textContent = 'Özel yapay zekâ bağlantısı aktif.';
    } else {
      hint.textContent = 'Standart özetleme hazır.';
    }
  }
}

function buildClientBriefing(articles) {
  if (articles.length === 1) {
    const a = articles[0];
    const t = decodeHtmlEntities(isForeign(a) && a.titleTr ? a.titleTr : a.title);
    const s = decodeHtmlEntities(isForeign(a) && a.summaryTr ? a.summaryTr : (a.summary || ''));
    return `${a.sourceName} kaynaklı haberin özeti: ${t}. ${s}`.trim();
  }
  const leads = ['İlk olarak', 'İkinci haberimiz', 'Bir diğer başlık', 'Sıradaki haber', 'Devamında', 'Ayrıca', 'Son olarak'];
  const lines = [`Günün seçili ${articles.length} haberinin öne çıkan başlıkları şöyle.`];
  articles.forEach((a, idx) => {
    const t = decodeHtmlEntities(isForeign(a) && a.titleTr ? a.titleTr : a.title);
    const s = decodeHtmlEntities(isForeign(a) && a.summaryTr ? a.summaryTr : (a.summary || ''));
    const lead = idx === articles.length - 1 && articles.length > 2 ? 'Son olarak' : leads[Math.min(idx, leads.length - 2)];
    lines.push(`${lead} ${a.sourceName} gündeminden aktarıyoruz. ${t}. ${s}`.trim());
  });
  return lines.join('\n\n');
}

function toggleAiProviderRows() {
  const val = $('ai-provider-select').value;
  $('ai-gemini-row').classList.toggle('hidden', val !== 'gemini');
  $('ai-openai-row').classList.toggle('hidden', val !== 'openai');
}

/* ==================== COMPUTED DATA ==================== */
function getAllSources() {
  return [...state.sources, ...state.customSources];
}

function getAllItems() {
  if (
    state._allItemsCache &&
    state._allItemsRefA === state.items &&
    state._allItemsRefB === state.customItems
  ) {
    return state._allItemsCache;
  }
  const combined = [...state.items, ...state.customItems];
  combined.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
  state._allItemsCache = combined;
  state._allItemsRefA = state.items;
  state._allItemsRefB = state.customItems;
  return combined;
}

function getTabItemCount(tabId) {
  return getAllItems().filter(
    (it) => it.tab === tabId && !state.disabledSources.has(it.sourceId)
  ).length;
}

function getFilteredItems() {
  let list;
  if (state.bookmarkMode) {
    list = Object.values(state.bookmarks).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  } else {
    list = getAllItems().filter(
      (it) => it.tab === state.activeTab && !state.disabledSources.has(it.sourceId)
    );
  }

  if (state.selectedSourceId && !state.bookmarkMode) {
    list = list.filter((it) => it.sourceId === state.selectedSourceId);
  }

  if (!state.bookmarkMode && state.activeTab === 'dunya' && state.langFilter !== 'all') {
    list = list.filter((it) => (it.lang || 'tr') === state.langFilter);
  }

  const q = state.searchQuery.trim().toLocaleLowerCase('tr-TR');
  if (q) {
    list = list.filter((it) => {
      const hay = `${it.title} ${it.titleTr || ''} ${it.summary} ${it.summaryTr || ''} ${it.sourceName} ${it.sourceFullName} ${it.author || ''}`.toLocaleLowerCase('tr-TR');
      return hay.includes(q);
    });
  }

  return list;
}

/* ==================== RENDERING ==================== */
function renderAboutInfo() {
  let ver = APP_VERSION;
  if (window.KupurAndroid && typeof window.KupurAndroid.getAppVersion === 'function') {
    try {
      const av = window.KupurAndroid.getAppVersion();
      if (av) ver = String(av).trim();
    } catch {
      // keep default
    }
  } else if (state.serverVersion) {
    ver = state.serverVersion;
  }
  const verLabel = ver.startsWith('v') ? ver : `v${ver}`;
  const plat =
    state.mode === 'android'
      ? 'Android Uygulaması'
      : state.mode === 'local'
      ? 'Windows Masaüstü'
      : 'Web (PWA)';
  const activeCount = getAllSources().filter((s) => !state.disabledSources.has(s.id)).length;

  const colVer = $('colophon-version');
  const abVer = $('about-version');
  const abPlat = $('about-platform');
  const abSrc = $('about-sources');
  if (colVer) colVer.textContent = verLabel;
  if (abVer) abVer.textContent = verLabel;
  if (abPlat) abPlat.textContent = plat;
  if (abSrc) abSrc.textContent = `${activeCount || state.sources.length || 87} canlı kaynak`;
}

function renderAll() {
  const activeSrcCount = getAllSources().filter((s) => !state.disabledSources.has(s.id)).length;
  const edCnt = $('edition-sources-count');
  if (edCnt) edCnt.textContent = `${activeSrcCount} KAYNAK`;

  renderBookmarkBadge();
  renderBriefingBadge();
  renderAlertsBadge();
  renderAboutInfo();
  renderTabs();
  renderSectionHeader();
  renderTopDirectory();
  renderSourceStrip();
  renderFeed();
}

function renderBookmarkBadge() {
  const count = Object.keys(state.bookmarks).length;
  const badge = $('bookmark-count');
  badge.textContent = count > 99 ? '99+' : String(count);
  badge.classList.toggle('hidden', count === 0);
  $('btn-bookmarks').classList.toggle('active', state.bookmarkMode);
}

function renderTabs() {
  const desktop = $('desktop-tabs');
  const mobile = $('mobile-tabs');

  const isMobile = window.innerWidth <= 767;
  const mobileLabels = { sol: 'Sol', turkiye: 'Türkiye', yerel: 'Yerel', dunya: 'Dünya', top: 'TÖP' };
  desktop.innerHTML = state.tabs
    .map((tab, i) => {
      const active = !state.bookmarkMode && state.activeTab === tab.id;
      const cnt = getTabItemCount(tab.id);
      const label = isMobile ? (mobileLabels[tab.id] || tab.shortLabel || tab.label) : tab.label;
      if (tab.id === 'top') {
        return `
          <button type="button" class="tab-btn tab-btn-top ${active ? 'active' : ''}" data-tab="top">
            <img src="./icons/top-logo.svg" alt="" class="tab-top-logo" />
            <span>${escapeHtml(label)}</span>
            <span class="tab-count">${cnt}</span>
          </button>
        `;
      }
      return `
        <button type="button" class="tab-btn ${active ? 'active' : ''}" data-tab="${escapeHtml(tab.id)}">
          <span class="tab-num">0${i + 1}</span>
          <span>${escapeHtml(label)}</span>
          <span class="tab-count">${cnt}</span>
        </button>
      `;
    })
    .join('');

  mobile.innerHTML = state.tabs
    .map((tab) => {
      const active = !state.bookmarkMode && state.activeTab === tab.id;
      if (tab.id === 'top') {
        return `
          <button type="button" class="mobile-tab-btn mobile-tab-btn-top ${active ? 'active' : ''}" data-tab="top">
            <img src="./icons/top-logo.svg" alt="" class="tab-top-logo" />
            <span>${escapeHtml(tab.shortLabel || tab.label)}</span>
          </button>
        `;
      }
      return `
        <button type="button" class="mobile-tab-btn ${active ? 'active' : ''}" data-tab="${escapeHtml(tab.id)}">
          ${TAB_ICONS[tab.id] || ''}
          <span>${escapeHtml(tab.shortLabel || tab.label)}</span>
        </button>
      `;
    })
    .join('');

  desktop.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => selectTab(btn.dataset.tab));
  });
  mobile.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => selectTab(btn.dataset.tab));
  });
}

function renderSectionHeader() {
  const kicker = $('section-kicker');
  const heading = $('section-heading');
  const sub = $('section-sub');
  const langWrap = $('lang-filter');
  const trCtrl = $('translate-control');
  const topLogo = $('section-top-logo');

  document.body.dataset.section = state.bookmarkMode ? 'bookmarks' : state.activeTab;

  if (state.bookmarkMode) {
    kicker.textContent = 'KİŞİSEL ARŞİV';
    heading.textContent = 'Küpürlerim';
    sub.textContent = 'Sonra okumak için sakladığınız haber ve yazılar.';
    langWrap.classList.add('hidden');
    trCtrl.classList.add('hidden');
    if (topLogo) topLogo.classList.add('hidden');
  } else {
    const idx = state.tabs.findIndex((t) => t.id === state.activeTab);
    const tab = state.tabs[idx];
    const isTop = state.activeTab === 'top';
    kicker.textContent = isTop ? 'ÖZEL BÖLÜM · TOPLUMSAL ÖZGÜRLÜK PARTİSİ' : `BÖLÜM 0${idx >= 0 ? idx + 1 : 1}`;
    heading.textContent = tab ? tab.label : 'Akış';
    sub.textContent = tab ? tab.description : '';
    const isWorld = state.activeTab === 'dunya';
    langWrap.classList.toggle('hidden', !isWorld);
    trCtrl.classList.toggle('hidden', !isWorld);
    if (topLogo) topLogo.classList.toggle('hidden', !isTop);
  }

  $('view-magazine').classList.toggle('active', state.viewMode === 'magazine');
  $('view-list').classList.toggle('active', state.viewMode === 'list');
  $('tr-mode-orig').classList.toggle('active', !state.translateForeign);
  $('tr-mode-tr').classList.toggle('active', state.translateForeign);

  langWrap.querySelectorAll('[data-lang]').forEach((b) => {
    b.classList.toggle('active', b.dataset.lang === state.langFilter);
  });
}

function socialPlatformIconSvg(social) {
  const key = String(social?.platform || social?.label || '').toLowerCase();
  const url = String(social?.url || '').toLowerCase();
  if (key === 'x' || url.includes('x.com/') || url.includes('twitter.com/')) {
    return '<svg class="ext-pill-ico" viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>';
  }
  if (key === 'instagram' || url.includes('instagram.com/')) {
    return '<svg class="ext-pill-ico" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="2.5" width="19" height="19" rx="5"/><circle cx="12" cy="12" r="4.2"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none"/></svg>';
  }
  if (key === 'youtube' || url.includes('youtube.com/') || url.includes('youtu.be/')) {
    return '<svg class="ext-pill-ico" viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M23.5 6.2a3 3 0 0 0-2.1-2.1C19.5 3.5 12 3.5 12 3.5s-7.5 0-9.4.6A3 3 0 0 0 .5 6.2 31.4 31.4 0 0 0 0 12a31.4 31.4 0 0 0 .5 5.8 3 3 0 0 0 2.1 2.1c1.9.6 9.4.6 9.4.6s7.5 0 9.4-.6a3 3 0 0 0 2.1-2.1A31.4 31.4 0 0 0 24 12a31.4 31.4 0 0 0-.5-5.8ZM9.6 15.6V8.4l6.3 3.6-6.3 3.6Z"/></svg>';
  }
  if (key === 'facebook' || url.includes('facebook.com/')) {
    return '<svg class="ext-pill-ico" viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M13.5 21v-7.5h2.5l.4-3h-2.9V8.6c0-.9.3-1.5 1.5-1.5h1.6V4.4c-.3 0-1.3-.1-2.4-.1-2.4 0-4 1.4-4 4.1v2.1H7.7v3h2.5V21h3.3Z"/></svg>';
  }
  if (key === 'telegram' || url.includes('t.me/')) {
    return '<svg class="ext-pill-ico" viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M21.5 3.5 2.7 10.8c-1.3.5-1.3 1.3-.2 1.6l4.8 1.5 11.1-7c.5-.3 1-.1.6.2l-9 8.1-.3 4.9c.5 0 .7-.2 1-.5l2.4-2.3 5 3.7c.9.5 1.6.2 1.8-.9l3.3-15.4c.3-1.3-.5-1.9-1.7-1.2Z"/></svg>';
  }
  return '<svg class="ext-pill-ico" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>';
}

function renderSocialLinkPill(social) {
  return `<a class="ext-pill" href="${escapeHtml(safeHttpUrl(social.url))}" target="_blank" rel="noopener noreferrer">${socialPlatformIconSvg(social)}<span>${escapeHtml(social.label)}</span><span aria-hidden="true">↗</span></a>`;
}

function renderTopDirectory() {
  const wrap = $('top-directory');
  const grid = $('top-dir-grid');
  const toggleBtn = $('btn-toggle-dir');

  if (state.bookmarkMode || state.activeTab !== 'top' || !state.topDirectory.length) {
    wrap.classList.add('hidden');
    return;
  }

  wrap.classList.remove('hidden');
  grid.classList.toggle('hidden', state.dirCollapsed);
  toggleBtn.textContent = state.dirCollapsed ? 'Alanları Göster' : 'Gizle';

  grid.innerHTML = state.topDirectory
    .map((entry) => {
      const selected = state.selectedSourceId === entry.id;
      const links = (entry.socials || []).map((s) => renderSocialLinkPill(s)).join('');
      return `
        <div class="top-dir-card ${selected ? 'selected' : ''}">
          <div class="top-dir-card-top">
            <button type="button" class="top-dir-name" data-filter-source="${escapeHtml(entry.id)}">${escapeHtml(entry.name)}</button>
            <span class="top-dir-area">${escapeHtml(entry.area)}</span>
          </div>
          <p class="top-dir-desc">${escapeHtml(entry.description)}</p>
          <div class="top-dir-links">${links}</div>
        </div>
      `;
    })
    .join('');

  grid.querySelectorAll('[data-filter-source]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sid = btn.dataset.filterSource;
      state.selectedSourceId = state.selectedSourceId === sid ? null : sid;
      state.visibleCount = PAGE_SIZE;
      renderTopDirectory();
      renderSourceStrip();
      renderFeed();
    });
  });
}

function updateStripArrows() {
  const strip = $('source-strip');
  const leftBtn = $('strip-arrow-left');
  const rightBtn = $('strip-arrow-right');
  if (!strip || !leftBtn || !rightBtn) return;
  const maxScroll = strip.scrollWidth - strip.clientWidth;
  if (maxScroll <= 4) {
    leftBtn.classList.add('hidden');
    rightBtn.classList.add('hidden');
    return;
  }
  leftBtn.classList.toggle('hidden', strip.scrollLeft <= 4);
  rightBtn.classList.toggle('hidden', strip.scrollLeft >= maxScroll - 4);
}

function renderSourceStrip() {
  const strip = $('source-strip');
  if (state.bookmarkMode) {
    strip.innerHTML = '';
    updateStripArrows();
    return;
  }

  const allItems = getAllItems();
  let tabSources = getAllSources().filter(
    (s) => s.tab === state.activeTab && !state.disabledSources.has(s.id)
  );
  if (state.activeTab === 'dunya' && state.langFilter !== 'all') {
    tabSources = tabSources.filter((s) => (s.lang || 'tr') === state.langFilter);
    if (state.selectedSourceId && !tabSources.some((s) => s.id === state.selectedSourceId)) {
      state.selectedSourceId = null;
    }
  }

  const countMap = {};
  for (const it of allItems) {
    if (it.tab === state.activeTab) {
      countMap[it.sourceId] = (countMap[it.sourceId] || 0) + 1;
    }
  }

  const totalTab = tabSources.reduce((acc, s) => acc + (countMap[s.id] || 0), 0);
  const chips = [
    `<button type="button" class="source-chip ${!state.selectedSourceId ? 'active' : ''}" data-source="">
      <span>Tümü</span>
      <span class="source-chip-count">${totalTab}</span>
    </button>`,
  ];

  for (const src of tabSources) {
    const cnt = countMap[src.id] || 0;
    const active = state.selectedSourceId === src.id;
    chips.push(
      `<button type="button" class="source-chip ${active ? 'active' : ''}" data-source="${escapeHtml(src.id)}">
        <span>${escapeHtml(src.shortName || src.name)}</span>
        <span class="source-chip-count">${cnt}</span>
      </button>`
    );
  }

  strip.innerHTML = chips.join('');
  strip.querySelectorAll('[data-source]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sid = btn.dataset.source || null;
      state.selectedSourceId = state.selectedSourceId === sid ? null : sid;
      state.visibleCount = PAGE_SIZE;
      renderTopDirectory();
      renderSourceStrip();
      renderFeed();
    });
  });
  requestAnimationFrame(updateStripArrows);
}

function renderFeed() {
  const region = $('feed-region');
  const loadMoreWrap = $('load-more-wrap');
  const items = getFilteredItems();

  const statusText = $('status-text');
  const statusUpdated = $('status-updated');
  if (state.bookmarkMode) {
    statusText.textContent = `${items.length} kayıtlı küpür`;
  } else {
    const qNote = state.searchQuery.trim() ? ` · "${state.searchQuery.trim()}" araması` : '';
    const trNote = state.activeTab === 'dunya' && state.translateForeign ? ' · Türkçe çeviri aktif' : '';
    statusText.textContent = `${items.length} haber listeleniyor${qNote}${trNote}`;
  }
  if (state.generatedAt) {
    const rel = formatRelativeTime(state.generatedAt);
    statusUpdated.textContent = `Güncelleme: ${rel || 'şimdi'}`;
  }

  if (!items.length) {
    loadMoreWrap.classList.add('hidden');
    if (state.bookmarkMode) {
      region.innerHTML = `<div class="empty-state"><h2>Henüz saklanmış küpür yok</h2><p>Haber kartlarındaki yer imi simgesine dokunarak yazıları daha sonra okumak üzere saklayabilirsiniz.</p></div>`;
    } else if (state.activeTab === 'top' && !state.searchQuery.trim()) {
      const selectedDir = state.selectedSourceId
        ? state.topDirectory.find((d) => d.id === state.selectedSourceId)
        : null;
      const socialLinks = (selectedDir?.socials || []).map((s) => renderSocialLinkPill(s)).join('');
      region.innerHTML = `
        <div class="top-official-empty">
          <div class="top-official-empty-kicker mono">DOĞRULANMIŞ RESMÎ KANALLAR</div>
          <h2>${escapeHtml(selectedDir ? `${selectedDir.name} — Henüz yeni paylaşım yok` : 'TÖP & Alanlar akışında henüz yeni paylaşım yok')}</h2>
          <p>${
            selectedDir
              ? 'Bu sekmede yalnızca alanın doğrulanmış resmî dijital kanallarından gelen paylaşımlar gösterilir; üçüncü parti haber sitelerinden otomatik doldurma yapılmaz. Güncel duyurular için resmî hesapları doğrudan ziyaret edebilirsiniz.'
              : 'TÖP & Alanlar sekmesi yalnızca doğrulanmış resmî web, YouTube ve sosyal medya kanallarını listeler.'
          }</p>
          ${socialLinks ? `<div class="top-official-empty-links">${socialLinks}</div>` : ''}
        </div>
      `;
    } else {
      region.innerHTML = `<div class="empty-state"><h2>Bu filtreyle eşleşen haber bulunamadı</h2><p>Farklı bir kaynak seçebilir, aramayı temizleyebilir veya Kaynaklar panelinden yeni akış ekleyebilirsiniz.</p></div>`;
    }
    return;
  }

  const slice = items.slice(0, state.visibleCount);
  assignDistinctContextualPhotos(slice);
  const showFrontPage =
    state.viewMode === 'magazine' &&
    !state.bookmarkMode &&
    !state.searchQuery.trim() &&
    slice.length >= 4;

  let html = '';

  if (state.viewMode === 'list') {
    html = `<div class="feed-list">${slice.map((item) => renderListRow(item)).join('')}</div>`;
  } else {
    let gridItems = slice;
    if (showFrontPage) {
      const photoIdx = slice.slice(0, 8).findIndex((it) => Boolean(getItemImage(it)));
      const ordered = [...slice];
      if (photoIdx > 0) {
        const [picked] = ordered.splice(photoIdx, 1);
        ordered.unshift(picked);
      }
      const lead = ordered[0];
      const rail = ordered.slice(1, 4);
      gridItems = ordered.slice(4);
      html += renderFrontPage(lead, rail);
      if (gridItems.length) {
        html += `<div class="fold-divider"><span class="fold-label">AKIŞTAN KÜPÜRLER</span></div>`;
      }
    }
    if (gridItems.length) {
      html += `<div class="feed-grid">${gridItems.map((item) => renderGridCard(item)).join('')}</div>`;
    }
  }

  region.innerHTML = html;

  // Quality guard + YouTube HD fallback + TÖP editorial visual fallback + hide broken/low-res images
  region.querySelectorAll('img[data-news-img]').forEach((img) => {
    const dropImage = () => {
      const fb = img.dataset.fallbackImg || '';
      if (fb && !img.dataset.fbTried && img.getAttribute('src') !== fb) {
        img.dataset.fbTried = '1';
        img.src = fb;
        return;
      }
      const wrap = img.closest('.card-media, .front-lead-media, .rail-thumb, .list-thumb');
      const card = img.closest('.news-card, .front-lead');
      if (wrap) wrap.remove();
      if (card) card.classList.add('no-media');
    };
    const tryFallbackOrDrop = () => {
      const src = img.getAttribute('src') || '';
      if (src.includes('maxresdefault.jpg') && !img.dataset.ytTried) {
        img.dataset.ytTried = '1';
        img.src = src.replace('maxresdefault.jpg', 'sddefault.jpg');
        return;
      }
      dropImage();
    };
    img.addEventListener('error', tryFallbackOrDrop);
    img.addEventListener('load', () => {
      const isLead = Boolean(img.closest('.front-lead-media'));
      const src = img.getAttribute('src') || '';
      if (src.includes('maxresdefault.jpg') && img.naturalWidth <= 120) {
        tryFallbackOrDrop();
        return;
      }
      const minW = isLead ? 600 : 420;
      if (img.naturalWidth > 0 && img.naturalWidth < minW) {
        dropImage();
      }
    });
  });

  const itemMap = new Map(slice.map((it) => [it.id, it]));
  region.querySelectorAll('[data-article-id]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-bookmark-id], [data-tr-toggle-id], [data-speak-id], [data-queue-id]')) return;
      const art = itemMap.get(el.dataset.articleId);
      if (art) openReader(art);
    });
  });

  region.querySelectorAll('[data-bookmark-id]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const art = itemMap.get(btn.dataset.bookmarkId);
      if (art) toggleBookmark(art);
    });
  });

  region.querySelectorAll('[data-tr-toggle-id]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const art = itemMap.get(btn.dataset.trToggleId);
      if (art) toggleCardTranslation(art);
    });
  });

  region.querySelectorAll('[data-speak-id]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const art = itemMap.get(btn.dataset.speakId);
      if (art) speakArticle(art);
    });
  });

  region.querySelectorAll('[data-queue-id]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const art = itemMap.get(btn.dataset.queueId);
      if (art) toggleBriefingQueue(art);
    });
  });

  const remaining = items.length - slice.length;
  loadMoreWrap.classList.toggle('hidden', remaining <= 0);
  if (remaining > 0) {
    $('btn-load-more').textContent = `Daha fazla küpür göster (${remaining} kaldı)`;
  }
}

function bookmarkSvg() {
  return '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 4h12v17l-6-4-6 4z"/></svg>';
}

function headphoneSvg() {
  return '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 14v-2a9 9 0 0 1 18 0v2"/><path d="M21 15a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-2a2 2 0 0 1 2-2h3v4ZM3 15a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-2a2 2 0 0 0-2-2H3v4Z"/></svg>';
}

function queueSvg(inQueue) {
  return inQueue
    ? '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>'
    : '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>';
}

function renderCardAudioButtons(item) {
  const inQ = isInBriefingQueue(item.id);
  const speaking = state.speakingArticleId === item.id;
  return `
    <button type="button" class="card-icon-btn ${speaking ? 'speaking' : ''}" data-speak-id="${escapeHtml(item.id)}" aria-label="Haberi dinle" title="Haberi Dinle">
      ${headphoneSvg()}
    </button>
    <button type="button" class="card-icon-btn ${inQ ? 'queued' : ''}" data-queue-id="${escapeHtml(item.id)}" aria-label="Sesli özet listesine ekle" title="${inQ ? 'Özet listesinden çıkar' : 'Sesli özet bültenine ekle'}">
      ${queueSvg(inQ)}
    </button>
  `;
}

function renderTrToggleBtn(item) {
  if (!isForeign(item)) return '';
  if (!hasTranslation(item) && !canLiveTranslate()) return '';
  const active = shouldShowTr(item);
  return `<button type="button" class="tr-pill-btn ${active ? 'active' : ''}" data-tr-toggle-id="${escapeHtml(item.id)}" title="${active ? 'Orijinal metne dön' : 'Türkçeye çevir'}">${active ? 'Orijinal' : 'TR Çevir'}</button>`;
}

function renderFrontPage(lead, railItems) {
  const leadRead = state.readIds.has(lead.id);
  const leadSaved = Boolean(state.bookmarks[lead.id]);
  const leadRel = formatRelativeTime(lead.publishedAt, lead.timestamp);
  const leadTitle = getDisplayTitle(lead);
  const leadSummary = getDisplaySummary(lead);
  const leadTr = shouldShowTr(lead) && Boolean(lead.titleTr);
  const leadImg = getItemImage(lead);
  const leadFb = getFallbackImage(lead);

  const railHtml = railItems
    .map((item, idx) => {
      const isRead = state.readIds.has(item.id);
      const rel = formatRelativeTime(item.publishedAt, item.timestamp);
      const title = getDisplayTitle(item);
      const trOn = shouldShowTr(item) && Boolean(item.titleTr);
      const itemImg = getItemImage(item);
      const itemFb = getFallbackImage(item);
      return `
        <article class="rail-item ${isRead ? 'is-read' : ''}" data-article-id="${escapeHtml(item.id)}">
          <div class="rail-body">
            <div class="rail-top-meta">
              <span class="rail-index">0${idx + 2}</span>
              <span class="source-label">${escapeHtml(item.sourceName)}</span>
              ${renderPlatformBadge(item)}
              ${rel ? `<span>·</span><span class="card-time">${escapeHtml(rel)}</span>` : ''}
              ${trOn ? '<span class="tr-badge">TR</span>' : ''}
            </div>
            <h3 class="rail-title">${escapeHtml(title)}</h3>
            <div class="card-foot-actions">
              ${renderTrToggleBtn(item)}
              ${renderCardAudioButtons(item)}
            </div>
          </div>
          ${itemImg ? `<div class="rail-thumb"><img data-news-img data-fallback-img="${escapeHtml(itemFb)}" src="${escapeHtml(itemImg)}" alt="" loading="eager" referrerpolicy="no-referrer" /></div>` : ''}
        </article>
      `;
    })
    .join('');

  return `
    <div class="front-page">
      <article class="front-lead ${leadRead ? 'is-read' : ''} ${leadImg ? '' : 'no-media'}" data-article-id="${escapeHtml(lead.id)}">
        ${leadImg ? `
          <div class="front-lead-media">
            <img data-news-img data-fallback-img="${escapeHtml(leadFb)}" src="${escapeHtml(leadImg)}" alt="" loading="eager" referrerpolicy="no-referrer" />
            <div class="photo-stamp">
              <span class="photo-stamp-src">${escapeHtml(lead.sourceName)}</span>
              ${leadRel ? `<span>·</span><span class="photo-stamp-time">${escapeHtml(leadRel)}</span>` : ''}
            </div>
          </div>
        ` : ''}
        <div class="front-lead-kicker">
          <div class="card-meta-left">
            <span class="rail-index">01 · MANŞET</span>
            ${!leadImg ? `<span class="source-label">${escapeHtml(lead.sourceName)}</span>` : ''}
            ${renderPlatformBadge(lead)}
            ${leadTr ? '<span class="tr-badge">TR Çeviri</span>' : ''}
          </div>
          <div class="card-foot-actions">
            ${renderTrToggleBtn(lead)}
            ${renderCardAudioButtons(lead)}
            <button type="button" class="bookmark-mini ${leadSaved ? 'saved' : ''}" data-bookmark-id="${escapeHtml(lead.id)}" aria-label="Küpürle" title="Küpürlerime Kaydet">
              ${bookmarkSvg()}
            </button>
          </div>
        </div>
        <h2 class="lead-title">${escapeHtml(leadTitle)}</h2>
        ${leadSummary ? `<p class="lead-summary">${escapeHtml(leadSummary)}</p>` : ''}
      </article>

      <div class="front-rail">
        <div class="rail-header">ÖN SAYFA · DİĞER BAŞLIKLAR</div>
        ${railHtml}
      </div>
    </div>
  `;
}

function renderGridCard(item) {
  const isRead = state.readIds.has(item.id);
  const isSaved = Boolean(state.bookmarks[item.id]);
  const rel = formatRelativeTime(item.publishedAt, item.timestamp);
  const itemImg = getItemImage(item);
  const itemFb = getFallbackImage(item);
  const hasImg = Boolean(itemImg);
  const title = getDisplayTitle(item);
  const summary = getDisplaySummary(item);
  const trOn = shouldShowTr(item) && Boolean(item.titleTr);

  return `
    <article class="news-card ${isRead ? 'is-read' : ''} ${isSaved ? 'is-saved' : ''} ${hasImg ? '' : 'no-media'}" data-article-id="${escapeHtml(item.id)}">
      ${hasImg ? `
        <div class="card-media">
          <img data-news-img data-fallback-img="${escapeHtml(itemFb)}" src="${escapeHtml(itemImg)}" alt="" loading="lazy" referrerpolicy="no-referrer" />
          <div class="photo-stamp">
            <span class="photo-stamp-src">${escapeHtml(item.sourceName)}</span>
            ${rel ? `<span>·</span><span class="photo-stamp-time">${escapeHtml(rel)}</span>` : ''}
          </div>
        </div>
      ` : ''}
      <div class="card-content">
        <div class="card-meta-row">
          <div class="card-meta-left">
            ${!hasImg ? `<span class="source-label">${escapeHtml(item.sourceName)}</span>${rel ? `<span>·</span><span class="card-time">${escapeHtml(rel)}</span>` : ''}` : `<span class="tag-pill">${escapeHtml(item.sourceTag || '')}</span>`}
            ${renderPlatformBadge(item)}
            ${trOn ? '<span class="tr-badge">TR Çeviri</span>' : (isForeign(item) ? '<span class="mono" style="font-size:10.5px;">EN</span>' : '')}
          </div>
          <div class="card-foot-actions">
            ${renderCardAudioButtons(item)}
            <button type="button" class="bookmark-mini ${isSaved ? 'saved' : ''}" data-bookmark-id="${escapeHtml(item.id)}" aria-label="Küpürle" title="Küpürlerime Kaydet">
              ${bookmarkSvg()}
            </button>
          </div>
        </div>
        <h3 class="card-title">${escapeHtml(title)}</h3>
        ${summary ? `<p class="card-summary">${escapeHtml(summary)}</p>` : ''}
        <div class="card-foot">
          <span class="tag-pill">${hasImg ? '' : escapeHtml(item.sourceTag || '')}</span>
          <div class="card-foot-actions">
            ${renderTrToggleBtn(item)}
          </div>
        </div>
      </div>
    </article>
  `;
}

function renderListRow(item) {
  const isRead = state.readIds.has(item.id);
  const isSaved = Boolean(state.bookmarks[item.id]);
  const rel = formatRelativeTime(item.publishedAt, item.timestamp);
  const itemImg = getItemImage(item);
  const itemFb = getFallbackImage(item);
  const hasImg = Boolean(itemImg);
  const title = getDisplayTitle(item);
  const summary = getDisplaySummary(item);
  const trOn = shouldShowTr(item) && Boolean(item.titleTr);

  return `
    <article class="list-row ${isRead ? 'is-read' : ''}" data-article-id="${escapeHtml(item.id)}">
      <div class="list-main">
        <div class="card-meta-row">
          <div class="card-meta-left">
            <span class="source-label">${escapeHtml(item.sourceName)}</span>
            ${renderPlatformBadge(item)}
            ${rel ? `<span>·</span><span class="card-time">${escapeHtml(rel)}</span>` : ''}
            ${item.sourceTag ? `<span>·</span><span>${escapeHtml(item.sourceTag)}</span>` : ''}
            ${trOn ? '<span class="tr-badge">TR Çeviri</span>' : ''}
          </div>
          <div class="card-foot-actions">
            ${renderTrToggleBtn(item)}
            ${renderCardAudioButtons(item)}
            <button type="button" class="bookmark-mini ${isSaved ? 'saved' : ''}" data-bookmark-id="${escapeHtml(item.id)}" aria-label="Küpürle">
              ${bookmarkSvg()}
            </button>
          </div>
        </div>
        <h3 class="list-title">${escapeHtml(title)}</h3>
        ${summary ? `<p class="list-summary">${escapeHtml(summary)}</p>` : ''}
      </div>
      ${hasImg ? `<div class="list-thumb"><img data-news-img data-fallback-img="${escapeHtml(itemFb)}" src="${escapeHtml(itemImg)}" alt="" loading="lazy" referrerpolicy="no-referrer" /></div>` : ''}
    </article>
  `;
}

function renderSkeleton() {
  $('feed-region').innerHTML = `
    <div class="skeleton-grid">
      ${Array.from({ length: 6 }, () => '<div class="skeleton-card"></div>').join('')}
    </div>
  `;
}

function renderReaderRecoveryBar(data, loading = false) {
  const bar = $('reader-recovery-bar');
  const badge = $('reader-recovery-badge');
  const statusEl = $('reader-recovery-status');
  const dateEl = $('reader-recovery-date');
  const archLink = $('reader-archive-link');
  if (!bar || !badge || !statusEl || !dateEl || !archLink) return;

  if (loading) {
    bar.className = 'reader-recovery-bar';
    badge.className = 'recovery-pill';
    badge.textContent = 'Kaynak ve arşiv kontrol ediliyor...';
    statusEl.classList.add('hidden');
    dateEl.classList.add('hidden');
    archLink.classList.add('hidden');
    return;
  }

  if (!data || !data.sourceType) {
    bar.classList.add('hidden');
    return;
  }

  const stType = String(data.sourceType || 'original');
  const badgeLabel = data.sourceLabel || 'Orijinal Kaynak';
  bar.className = `reader-recovery-bar is-${stType}`;
  badge.className = `recovery-pill is-${stType}`;
  badge.textContent = badgeLabel;

  const statusParts = [];
  if (data.status === 'full' && badgeLabel !== 'Tam Metin') {
    statusParts.push('Tam Metin');
  } else if (data.status === 'partial' && badgeLabel !== 'Kısmi İçerik') {
    statusParts.push('Kısmi İçerik');
  } else if (data.status === 'partial' && badgeLabel === 'Kısmi İçerik') {
    statusParts.push('Özet Gösteriliyor');
  }
  if (data.fromCache) statusParts.push('Önbellek');
  if (statusParts.length) {
    statusEl.textContent = statusParts.join(' · ');
    statusEl.classList.remove('hidden');
  } else {
    statusEl.classList.add('hidden');
  }

  const archDate = formatArchiveDate(data.archivedAt);
  if (archDate) {
    dateEl.textContent = `Arşiv: ${archDate}`;
    dateEl.classList.remove('hidden');
  } else {
    dateEl.classList.add('hidden');
  }

  if (data.archiveUrl && /^https?:\/\//i.test(data.archiveUrl)) {
    archLink.href = safeHttpUrl(data.archiveUrl);
    archLink.classList.remove('hidden');
  } else {
    archLink.classList.add('hidden');
  }
}

async function applyRecoveryResultToReader(art, data, opSeq) {
  if (state.readerOpSeq !== opSeq || !state.activeArticle || state.activeArticle.id !== art.id) {
    return;
  }
  const btn = $('btn-fetch-full');
  if (!data) {
    renderReaderRecoveryBar(null, false);
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Tam Metni Okuma Modunda Getir';
    }
    return;
  }

  const normalized = normalizeRecoveryCompleteness(data);
  state.readerRecovery = normalized;
  renderReaderRecoveryBar(normalized, false);

  if (Array.isArray(normalized.paragraphs) && normalized.paragraphs.length) {
    state.readerFullParasOrig = normalized.paragraphs;
    if (Array.isArray(normalized.paragraphsTr) && normalized.paragraphsTr.length) {
      state.readerFullParasTr = normalized.paragraphsTr;
    }
    saveOfflineArticle(art.id, normalized, state.readerFullParasTr);
    if (normalized.image && $('reader-figure').classList.contains('hidden')) {
      $('reader-image').src = normalized.image;
      $('reader-figure').classList.remove('hidden');
    }
    if (state.readerLang === 'tr' && isForeign(art) && !state.readerFullParasTr) {
      if (btn) btn.textContent = 'Tam metin Türkçeye çevriliyor...';
      const trParas = await translateLiveOnDemand(normalized.paragraphs, art.lang || 'en');
      if (state.readerOpSeq !== opSeq || !state.activeArticle || state.activeArticle.id !== art.id) {
        return;
      }
      if (trParas) {
        state.readerFullParasTr = trParas.map((p) => decodeHtmlEntities(p));
        saveOfflineArticle(art.id, normalized, state.readerFullParasTr);
      }
    }
    renderReaderContent();
    if (normalized.status === 'full') {
      btn?.classList.add('hidden');
    } else if (btn) {
      btn.disabled = false;
      btn.textContent = 'Arşivden Tekrar Dene';
      btn.classList.remove('hidden');
    }
  } else if (btn) {
    btn.disabled = false;
    btn.textContent =
      normalized.status === 'unavailable'
        ? 'Erişim Sağlanamadı — Orijinal Siteden Açın'
        : 'Tam Metni Okuma Modunda Getir';
  }
}

async function autoRecoverInReader(art, opSeq) {
  renderReaderRecoveryBar(null, true);
  const data = await loadFullArticleParagraphs(art);
  await applyRecoveryResultToReader(art, data, opSeq);
}

/* ==================== READER SHEET ==================== */
function openReader(article) {
  state.readerOpSeq += 1;
  const opSeq = state.readerOpSeq;
  state.activeArticle = article;
  state.readerRecovery = null;
  state.readerFullParasOrig = null;
  state.readerFullParasTr = null;
  state.readerSummaryText = '';
  state.readerLang = isForeign(article) && shouldShowTr(article) ? 'tr' : 'orig';

  if (!state.readIds.has(article.id)) {
    state.readIds.add(article.id);
    const trimmed = Array.from(state.readIds).slice(-600);
    state.readIds = new Set(trimmed);
    saveJsonStorage(STORAGE.readIds, trimmed);
    const card = document.querySelector(`[data-article-id="${CSS.escape(article.id)}"]`);
    if (card) card.classList.add('is-read');
  }

  $('reader-source').textContent = article.sourceFullName || article.sourceName;
  $('reader-time').textContent = formatFullDate(article.publishedAt, article.timestamp) || '';
  $('reader-summary-box').classList.add('hidden');
  $('btn-reader-summarize').disabled = false;
  $('btn-reader-summarize').querySelector('span').textContent = 'Yapay Zekâ Özeti';
  renderReaderRecoveryBar(null, false);

  const byline = $('reader-byline');
  if (article.author && article.author.toLowerCase() !== (article.sourceName || '').toLowerCase()) {
    byline.textContent = `Yazar / Kaynak: ${article.author}`;
    byline.classList.remove('hidden');
  } else {
    byline.classList.add('hidden');
  }

  const tagsEl = $('reader-tags');
  const tags = [article.sourceTag, ...(article.categories || [])].filter(Boolean).slice(0, 4);
  tagsEl.innerHTML =
    renderPlatformBadge(article) +
    tags.map((t) => `<span class="reader-tag">${escapeHtml(t)}</span>`).join('');

  const fig = $('reader-figure');
  const img = $('reader-image');
  const artImg = getItemImage(article);
  if (artImg) {
    img.src = artImg;
    img.referrerPolicy = 'no-referrer';
    img.onerror = () => {
      const fb = getFallbackImage(article);
      if (fb && img.getAttribute('src') !== fb) img.src = fb;
      else fig.classList.add('hidden');
    };
    fig.classList.remove('hidden');
  } else {
    fig.classList.add('hidden');
  }

  const trBar = $('reader-translate-bar');
  const canTranslate = isForeign(article) && (hasTranslation(article) || canLiveTranslate());
  trBar.classList.toggle('hidden', !canTranslate);

  $('reader-original-link').href = safeHttpUrl(article.link);

  const fullBtn = $('btn-fetch-full');
  const canExtract = state.mode === 'local' || state.mode === 'android' || (state.mode === 'static' && Boolean(WEB_RSS_PROXY));
  const isUnsupportedUrl = article.link.includes('news.google.com') || article.link.includes('youtube.com');
  fullBtn.classList.toggle('hidden', !canExtract || isUnsupportedUrl);
  fullBtn.disabled = false;
  fullBtn.textContent = 'Tam Metni Okuma Modunda Getir';

  syncReaderQueueBtn();
  renderReaderContent();
  syncReaderBookmarkBtn();
  $('reader-scroll').scrollTop = 0;
  $('reader-overlay').classList.remove('hidden');
  document.body.style.overflow = 'hidden';

  const rawSummary = String(article.summary || '').trim();
  const needsAutoFull =
    article.tab === 'dunya' ||
    Boolean(article._extractCache) ||
    rawSummary.length < 140 ||
    rawSummary.toLowerCase().includes('basın yansıması');

  if (Array.isArray(article._savedParagraphs) && article._savedParagraphs.length) {
    loadFullArticleParagraphs(article).then((d) => applyRecoveryResultToReader(article, d, opSeq));
  } else if (canExtract && !isUnsupportedUrl && needsAutoFull) {
    autoRecoverInReader(article, opSeq);
  }
}

function syncReaderQueueBtn() {
  const btn = $('btn-reader-queue');
  const art = state.activeArticle;
  if (!art || !btn) return;
  const inQ = isInBriefingQueue(art.id);
  btn.classList.toggle('active', inQ);
  btn.querySelector('span').textContent = inQ ? '✓ Bültende' : '+ Bültene Ekle';
}

const TRACKING_QUERY_KEYS = new Set(['fbclid', 'gclid', 'ref', 'smid', 'mc_cid', 'mc_eid', 'igshid']);
const TRUNCATION_TAIL_RE =
  /(?:\.\.\.|…|\[\.\.\.\]|\[…\]|\bread more\b|\bcontinue reading\b|\bdevamını oku\b|\bhaberin devamı\b)\s*[.!?»›↗]*\s*$/i;
const PARTIAL_CONTENT_MIN_CHARS = 900;
const PARTIAL_CONTENT_MIN_PARAS = 4;
const CLIENT_PAYWALL_NOISE_RE =
  /(subscribe to continue|already a subscriber|already have an account|sign in to read|log in to continue|create a free account|register for free|this article is for subscribers|unlock this article|continue reading with|try unlimited access|digital subscription|standard digital|unlock the editor.?s digest|explore more offers|become a subscriber|keep reading|read the full story|subscription required|abone olarak okuyun|okumaya devam etmek için|üye girişi yapın|per month for|cancel anytime)/i;

function cleanTrackingParams(rawUrl = '') {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    for (const key of Array.from(u.searchParams.keys())) {
      const low = key.toLowerCase();
      if (low.startsWith('utm_') || TRACKING_QUERY_KEYS.has(low)) {
        u.searchParams.delete(key);
      }
    }
    u.hash = '';
    return u.toString();
  } catch {
    return '';
  }
}

function buildArchiveOpenUrl(rawUrl = '') {
  const cleaned = cleanTrackingParams(rawUrl);
  if (!cleaned) return '';
  const host = extractHostClient(cleaned);
  if (
    !host ||
    host === 'youtube.com' ||
    host.endsWith('.youtube.com') ||
    host === 'youtu.be' ||
    host === 'news.google.com'
  ) {
    return '';
  }
  return `https://archive.is/newest/${cleaned}`;
}

function isPartialReaderContent(art, renderedParas) {
  if (!art) return false;
  const cleanParas = (Array.isArray(renderedParas) ? renderedParas : []).filter(
    (p) => p && !CLIENT_PAYWALL_NOISE_RE.test(p)
  );
  const text = cleanParas.join(' ').trim();
  const lastPara = cleanParas[cleanParas.length - 1] || '';
  if (TRUNCATION_TAIL_RE.test(lastPara) && text.length < 1500) return true;
  if (text.length < PARTIAL_CONTENT_MIN_CHARS) return true;
  if (cleanParas.length < PARTIAL_CONTENT_MIN_PARAS && text.length < 1100) return true;
  if (state.readerRecovery && (state.readerRecovery.status === 'partial' || state.readerRecovery.status === 'unavailable')) {
    return true;
  }
  if (!state.readerFullParasOrig) return true;
  return false;
}

function normalizeRecoveryCompleteness(data) {
  if (!data || typeof data !== 'object') return data;
  const rawParas = Array.isArray(data.paragraphs) ? data.paragraphs : [];
  const cleanParas = rawParas.filter((p) => p && !CLIENT_PAYWALL_NOISE_RE.test(p));
  const totalChars = cleanParas.reduce((acc, p) => acc + p.length, 0);
  const lastPara = cleanParas[cleanParas.length - 1] || '';
  const looksTruncated = TRUNCATION_TAIL_RE.test(lastPara) && totalChars < 1500;
  const isActuallyFull =
    data.status === 'full' &&
    !looksTruncated &&
    ((cleanParas.length >= PARTIAL_CONTENT_MIN_PARAS && totalChars >= PARTIAL_CONTENT_MIN_CHARS) ||
      (cleanParas.length >= 3 && totalChars >= 1100));

  if (data.status === 'full' && !isActuallyFull) {
    return {
      ...data,
      paragraphs: cleanParas,
      status: cleanParas.length ? 'partial' : 'unavailable',
      sourceType: cleanParas.length ? 'partial' : 'unavailable',
      sourceLabel: cleanParas.length ? 'Kısmi İçerik' : 'Erişim Sağlanamadı',
    };
  }
  if (cleanParas.length !== rawParas.length) {
    return { ...data, paragraphs: cleanParas };
  }
  return data;
}

function syncReaderArchiveOpenBtn(art, renderedParas) {
  const btn = $('reader-open-archive-btn');
  if (!btn) return;
  const archiveUrl = art ? buildArchiveOpenUrl(art.link) : '';
  // Always show external Archive link for all Dünya press articles, plus any partial/short article in other tabs
  const show = Boolean(archiveUrl && (art.tab === 'dunya' || isPartialReaderContent(art, renderedParas)));
  if (show) {
    btn.href = safeHttpUrl(archiveUrl);
    btn.classList.remove('hidden');
  } else {
    btn.href = '#';
    btn.classList.add('hidden');
  }
}

function renderReaderContent() {
  const art = state.activeArticle;
  if (!art) return;
  const useTr = state.readerLang === 'tr' && isForeign(art);

  $('reader-lang-orig').classList.toggle('active', !useTr);
  $('reader-lang-tr').classList.toggle('active', useTr);
  $('reader-tr-note').textContent = useTr
    ? 'Türkçe çeviri gösteriliyor · Orijinal metne tek tıkla dönebilirsiniz'
    : 'Orijinal dilde gösteriliyor · İsterseniz Türkçeye çevirebilirsiniz';

  $('reader-title').textContent = decodeHtmlEntities(useTr && art.titleTr ? art.titleTr : art.title);

  let paras;
  if (state.readerFullParasOrig) {
    paras = useTr && state.readerFullParasTr ? state.readerFullParasTr : state.readerFullParasOrig;
  } else {
    const rawText = useTr
      ? art.summaryTr || art.summary || art.content || ''
      : art.content || art.summary || '';
    const fallback = 'Bu haber için özet akışta yer almıyor. Orijinal siteden tam metni okuyabilirsiniz.';
    paras = (rawText || fallback).split(/\n+/).map((p) => p.trim()).filter(Boolean);
  }

  $('reader-body').innerHTML = paras.map((p) => `<p>${escapeHtml(decodeHtmlEntities(p))}</p>`).join('');
  syncReaderArchiveOpenBtn(art, paras);
}

async function setReaderLanguage(lang) {
  const art = state.activeArticle;
  if (!art || state.readerLang === lang) return;
  state.readerLang = lang;

  if (lang === 'tr') {
    if (state.readerFullParasOrig && !state.readerFullParasTr && canLiveTranslate()) {
      $('reader-tr-note').textContent = 'Tam metin Türkçeye çevriliyor...';
      const trParas = await translateLiveOnDemand(state.readerFullParasOrig, art.lang || 'en');
      if (trParas) state.readerFullParasTr = trParas.map((p) => decodeHtmlEntities(p));
    } else if (!hasTranslation(art) && canLiveTranslate()) {
      $('reader-tr-note').textContent = 'Türkçeye çevriliyor...';
      const res = await translateLiveOnDemand([art.title, art.summary || ''], art.lang || 'en');
      if (res) {
        art.titleTr = decodeHtmlEntities(res[0] || art.title);
        art.summaryTr = decodeHtmlEntities(res[1] || art.summary);
      }
    }
  }
  renderReaderContent();
}

async function summarizeCurrentReaderArticle() {
  const art = state.activeArticle;
  if (!art) return;
  if (state.mode !== 'local') {
    state.readerSummaryText = buildClientBriefing([art]);
    $('reader-summary-engine').textContent = 'HABER ÖZETİ';
    $('reader-summary-text').innerHTML = `<p>${escapeHtml(state.readerSummaryText)}</p>`;
    $('reader-summary-box').classList.remove('hidden');
    return;
  }
  const btn = $('btn-reader-summarize');
  btn.disabled = true;
  btn.querySelector('span').textContent = 'Özet hazırlanıyor...';

  try {
    const res = await fetch('./api/summarize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ articles: [art], speak: false }),
    });
    const data = await res.json();
    if (!data.ok) {
      showToast(data.error || 'Özet oluşturulamadı');
      return;
    }
    state.readerSummaryText = data.summary || '';
    $('reader-summary-engine').textContent = 'HABER ÖZETİ';
    const paras = state.readerSummaryText.split(/\n+/).map((p) => p.trim()).filter(Boolean);
    $('reader-summary-text').innerHTML = paras.map((p) => `<p>${escapeHtml(p)}</p>`).join('');
    $('reader-summary-box').classList.remove('hidden');
  } catch {
    showToast('Özet oluşturulamadı');
  } finally {
    btn.disabled = false;
    btn.querySelector('span').textContent = 'Yapay Zekâ Özeti';
  }
}

function syncReaderBookmarkBtn() {
  const btn = $('reader-bookmark');
  const saved = state.activeArticle && Boolean(state.bookmarks[state.activeArticle.id]);
  btn.classList.toggle('active', saved);
  const svg = btn.querySelector('svg');
  if (svg) svg.style.fill = saved ? 'currentColor' : 'none';
}

async function fetchFullArticleInReader() {
  const art = state.activeArticle;
  if (!art) return;
  const opSeq = state.readerOpSeq;
  const btn = $('btn-fetch-full');
  btn.disabled = true;
  btn.textContent = 'Kaynak ve arşiv taranıyor...';
  renderReaderRecoveryBar(null, true);
  try {
    const forceRetry = Boolean(state.readerRecovery && state.readerRecovery.status !== 'full');
    const data = await loadFullArticleParagraphs(art, { force: forceRetry });
    await applyRecoveryResultToReader(art, data, opSeq);
  } catch {
    renderReaderRecoveryBar(null, false);
    btn.disabled = false;
    btn.textContent = 'Bağlantı hatası — Orijinal siteden açın';
  }
}

function closeOverlays() {
  state.readerOpSeq += 1;
  $('reader-overlay').classList.add('hidden');
  $('sources-overlay').classList.add('hidden');
  $('briefing-overlay').classList.add('hidden');
  $('alerts-overlay')?.classList.add('hidden');
  $('install-overlay')?.classList.add('hidden');
  document.body.style.overflow = '';
}

/* ==================== PWA INSTALL UX (ANDROID / iOS / DESKTOP) ==================== */
function isStandalonePwa() {
  return (
    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
    window.navigator.standalone === true
  );
}

function isIosDevice() {
  const ua = navigator.userAgent || '';
  return /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function isPwaBannerDismissedRecently() {
  const ts = Number(localStorage.getItem(STORAGE.pwaInstallDismissedAt) || 0);
  return ts > 0 && Date.now() - ts < 14 * 24 * 60 * 60 * 1000;
}

function openInstallGuide() {
  const directBox = $('install-direct-box');
  directBox?.classList.toggle('hidden', !state.deferredInstallPrompt);
  $('install-overlay')?.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

async function triggerPwaInstall() {
  if (!state.deferredInstallPrompt) {
    openInstallGuide();
    return;
  }
  state.deferredInstallPrompt.prompt();
  const choice = await state.deferredInstallPrompt.userChoice;
  state.deferredInstallPrompt = null;
  if (choice && choice.outcome === 'accepted') {
    showToast('KÜPÜR cihazınıza kuruluyor...');
    $('pwa-install-banner')?.classList.add('hidden');
    closeOverlays();
  }
  refreshPwaInstallUi();
}

function refreshPwaInstallUi() {
  const banner = $('pwa-install-banner');
  const msg = $('pwa-install-msg');
  const cta = $('btn-pwa-install-action');
  const colSep = $('colophon-install-sep');
  const colBtn = $('btn-colophon-install');
  const drawerBtn = $('btn-install-pwa');
  const deviceBox = $('device-info-box');

  const isWebBrowser = state.mode === 'static' && !window.KupurAndroid && !isStandalonePwa();
  colSep?.classList.toggle('hidden', !isWebBrowser);
  colBtn?.classList.toggle('hidden', !isWebBrowser);

  if (!isWebBrowser) {
    banner?.classList.add('hidden');
    drawerBtn?.classList.add('hidden');
    return;
  }

  if (drawerBtn) {
    drawerBtn.classList.remove('hidden');
    drawerBtn.textContent = state.deferredInstallPrompt ? 'Ana Ekrana Ekle (Tek Tık)' : 'Ana Ekrana Ekle Rehberi';
  }
  deviceBox?.classList.remove('hidden');

  if (isPwaBannerDismissedRecently()) {
    banner?.classList.add('hidden');
    return;
  }

  if (msg) {
    if (isIosDevice()) {
      msg.textContent = "iPhone/iPad'de uygulama gibi kullanmak için: Paylaş (□↑) → Ana Ekrana Ekle";
    } else if (state.deferredInstallPrompt) {
      msg.textContent = "KÜPÜR'ü tek tıkla ana ekranınıza ekleyin — mağaza veya APK gerekmez.";
    } else {
      msg.textContent = "KÜPÜR'ü tarayıcı menüsünden ana ekranınıza ekleyip uygulama gibi kullanın.";
    }
  }
  cta?.classList.toggle('hidden', !state.deferredInstallPrompt);
  banner?.classList.remove('hidden');
}

function toggleBookmark(article) {
  if (state.bookmarks[article.id]) {
    delete state.bookmarks[article.id];
    showToast('Küpürlerimden çıkarıldı');
  } else {
    const saved = { ...article, savedAt: Date.now() };
    delete saved._extractCache;
    delete saved._extractPromise;
    if (
      state.activeArticle &&
      state.activeArticle.id === article.id &&
      Array.isArray(state.readerFullParasOrig) &&
      state.readerFullParasOrig.length
    ) {
      saved._savedParagraphs = state.readerFullParasOrig.slice(0, 45);
      saved._savedSourceType = state.readerRecovery?.sourceType || 'original';
      saved._savedSourceLabel = state.readerRecovery?.sourceLabel || 'Orijinal Kaynak';
      saved._savedArchivedAt = state.readerRecovery?.archivedAt || '';
      saved._savedArchiveUrl = state.readerRecovery?.archiveUrl || '';
    }
    state.bookmarks[article.id] = saved;
    showToast('Küpürlerime kaydedildi');
  }
  saveJsonStorage(STORAGE.bookmarks, state.bookmarks);
  renderBookmarkBadge();
  syncReaderBookmarkBtn();
  renderFeed();
}

/* ==================== SOURCES & AI SETTINGS DRAWER ==================== */
function openSourcesDrawer(scrollToAbout = false) {
  syncAiSettingsUi();
  renderAboutInfo();
  renderSourcesDrawer();
  $('sources-overlay').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  if (scrollToAbout) {
    requestAnimationFrame(() => {
      $('about-box')?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    });
  }
}

function renderSourcesDrawer() {
  const filterBar = $('drawer-filter-tabs');
  const filterItems = [{ id: 'all', label: 'Tümü' }, ...state.tabs.map((t) => ({ id: t.id, label: t.shortLabel || t.label }))];
  filterBar.innerHTML = filterItems
    .map(
      (f) =>
        `<button type="button" class="source-chip ${state.drawerTab === f.id ? 'active' : ''}" data-dtab="${escapeHtml(f.id)}">${escapeHtml(f.label)}</button>`
    )
    .join('');

  filterBar.querySelectorAll('[data-dtab]').forEach((b) => {
    b.addEventListener('click', () => {
      state.drawerTab = b.dataset.dtab;
      renderSourcesDrawer();
    });
  });

  const statusMap = new Map(state.sourceStatus.map((s) => [s.id, s]));
  const list = getAllSources().filter((s) => state.drawerTab === 'all' || s.tab === state.drawerTab);
  const customIds = new Set(state.customSources.map((s) => s.id));

  $('sources-list').innerHTML = list
    .map((src) => {
      const enabled = !state.disabledSources.has(src.id);
      const st = statusMap.get(src.id);
      const isCustom = customIds.has(src.id);
      const dotClass = st ? (st.ok ? 'ok' : 'err') : '';
      const metaText = st
        ? st.ok
          ? `${st.count} haber · ${src.tag || src.tab}`
          : `Geçici erişim sorunu (${st.error || 'ulaşılamadı'})`
        : src.url;

      return `
        <div class="source-item">
          <div class="source-item-info">
            <div class="source-item-name">
              <span class="health-dot ${dotClass}" aria-hidden="true"></span>
              <span>${escapeHtml(src.name)}</span>
            </div>
            <div class="source-item-meta">${escapeHtml(metaText)}</div>
          </div>
          <div class="source-item-right">
            ${isCustom ? `<button type="button" class="delete-custom-btn" data-del-custom="${escapeHtml(src.id)}">Sil</button>` : ''}
            <label class="switch" aria-label="${escapeHtml(src.name)} aç/kapat">
              <input type="checkbox" ${enabled ? 'checked' : ''} data-toggle-source="${escapeHtml(src.id)}" />
              <span class="switch-track"></span>
            </label>
          </div>
        </div>
      `;
    })
    .join('');

  $('sources-list').querySelectorAll('[data-toggle-source]').forEach((chk) => {
    chk.addEventListener('change', () => {
      const sid = chk.dataset.toggleSource;
      if (chk.checked) state.disabledSources.delete(sid);
      else state.disabledSources.add(sid);
      saveJsonStorage(STORAGE.disabledSources, Array.from(state.disabledSources));
      persistAlertPrefs();
      if (state.selectedSourceId === sid && !chk.checked) state.selectedSourceId = null;
      renderAll();
    });
  });

  $('sources-list').querySelectorAll('[data-del-custom]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sid = btn.dataset.delCustom;
      state.customSources = state.customSources.filter((s) => s.id !== sid);
      state.customItems = state.customItems.filter((it) => it.sourceId !== sid);
      saveJsonStorage(STORAGE.customSources, state.customSources);
      renderSourcesDrawer();
      renderAll();
      showToast('Özel kaynak kaldırıldı');
    });
  });
}

async function handleSaveAiSettings(e) {
  e.preventDefault();
  if (state.mode !== 'local') {
    showToast('Yapay zekâ ayarları yerel sunucuda saklanır');
    return;
  }
  const payload = {
    aiProvider: $('ai-provider-select').value,
    aiModel: $('ai-model-input').value.trim(),
  };
  const gKey = $('ai-gemini-key').value.trim();
  if (gKey) payload.geminiApiKey = gKey;
  const oBase = $('ai-openai-base').value.trim();
  if (oBase) payload.openaiBaseUrl = oBase;
  const oKey = $('ai-openai-key').value.trim();
  if (oKey) payload.openaiApiKey = oKey;

  try {
    const res = await fetch('./api/ai/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (data.ok) {
      state.aiStatus = data.ai;
      $('ai-gemini-key').value = '';
      $('ai-openai-key').value = '';
      syncAiSettingsUi();
      showToast('Yapay zekâ özet ayarları kaydedildi');
    }
  } catch {
    showToast('Ayarlar kaydedilemedi');
  }
}

async function handleAddCustomSource(e) {
  e.preventDefault();
  const urlInput = $('custom-url');
  const nameInput = $('custom-name');
  const tabSelect = $('custom-tab');
  const hint = $('custom-hint');
  const submitBtn = $('btn-add-source');

  let rawUrl = urlInput.value.trim();
  if (!rawUrl) return;
  if (!rawUrl.startsWith('http://') && !rawUrl.startsWith('https://')) {
    rawUrl = 'https://' + rawUrl;
  }

  submitBtn.disabled = true;
  hint.textContent = 'RSS akışı kontrol ediliyor...';

  let feedUrl = rawUrl;
  let detectedTitle = nameInput.value.trim();

  if (state.mode === 'local') {
    try {
      const res = await fetch('./api/discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: rawUrl }),
      });
      const data = await res.json();
      if (!data.ok) {
        hint.textContent = data.error || 'RSS bulunamadı.';
        submitBtn.disabled = false;
        return;
      }
      feedUrl = data.feedUrl;
      if (!detectedTitle) detectedTitle = data.title;
    } catch {
      hint.textContent = 'Sunucuya bağlanılamadı.';
      submitBtn.disabled = false;
      return;
    }
  } else if (!detectedTitle) {
    try {
      detectedTitle = new URL(rawUrl).hostname.replace(/^www\./, '');
    } catch {
      detectedTitle = 'Özel Kaynak';
    }
  }

  const newSrc = {
    id: `custom-${Date.now().toString(36)}`,
    name: detectedTitle || 'Özel Kaynak',
    shortName: (detectedTitle || 'Özel').slice(0, 22),
    tab: tabSelect.value,
    url: feedUrl,
    siteUrl: rawUrl,
    lang: 'tr',
    tag: 'Özel Kaynak',
    enabled: true,
  };

  state.customSources.push(newSrc);
  saveJsonStorage(STORAGE.customSources, state.customSources);

  if (state.mode === 'local') {
    await refreshCustomSources();
    hint.textContent = 'Eklendi ve haberler çekildi.';
  } else {
    hint.textContent = 'Kaydedildi. Canlı çekim yerel sunucuda aktiftir.';
  }

  urlInput.value = '';
  nameInput.value = '';
  submitBtn.disabled = false;
  renderSourcesDrawer();
  renderAll();
  showToast(`${newSrc.name} eklendi`);
}

/* ==================== NAVIGATION & EVENTS ==================== */
function selectTab(tabId) {
  state.bookmarkMode = false;
  state.activeTab = tabId;
  state.selectedSourceId = null;
  state.visibleCount = PAGE_SIZE;
  localStorage.setItem(STORAGE.tab, tabId);
  renderAll();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function bindEvents() {
  $('btn-home').addEventListener('click', () => {
    state.bookmarkMode = false;
    state.selectedSourceId = null;
    state.searchQuery = '';
    $('search-input').value = '';
    renderAll();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  $('btn-theme').addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  });

  $('btn-refresh').addEventListener('click', () => loadFeeds(true));
  $('btn-briefing').addEventListener('click', openBriefingDrawer);
  $('btn-alerts')?.addEventListener('click', openAlertsDrawer);

  $('alert-master-toggle')?.addEventListener('change', (e) => {
    state.alertsEnabled = Boolean(e.target.checked);
    if (state.alertsEnabled) {
      requestNativeNotificationPermission();
      // Record current items as seen baseline so turning on only notifies on NEW arrivals
      if (!state.alertBaselineReady && state.items.length) {
        checkNewItemsForTopicAlerts(state.items, false);
      }
      showToast('Konu bildirimleri açıldı');
    } else {
      showToast('Konu bildirimleri kapatıldı');
    }
    persistAlertPrefs();
    renderAlertsBadge();
    renderAlertsDrawer();
  });

  $('btn-topics-all')?.addEventListener('click', () => {
    for (const t of getAllTopicsFlat()) state.selectedTopics.add(t.id);
    if (!state.alertsEnabled) {
      state.alertsEnabled = true;
      requestNativeNotificationPermission();
    }
    persistAlertPrefs();
    renderAlertsBadge();
    renderAlertsDrawer();
    showToast('Tüm konular seçildi');
  });

  $('btn-topics-none')?.addEventListener('click', () => {
    state.selectedTopics.clear();
    persistAlertPrefs();
    renderAlertsBadge();
    renderAlertsDrawer();
    showToast('Konu seçimleri temizlendi');
  });

  $('btn-save-custom-keywords')?.addEventListener('click', () => {
    state.customAlertKeywords = ($('alert-custom-keywords')?.value || '').trim();
    if (state.customAlertKeywords && !state.alertsEnabled) {
      state.alertsEnabled = true;
      requestNativeNotificationPermission();
    }
    persistAlertPrefs();
    renderAlertsDrawer();
    showToast('Özel anahtar kelimeler kaydedildi');
  });

  $('btn-alert-test')?.addEventListener('click', () => {
    requestNativeNotificationPermission();
    const first = getAllItems()[0];
    const sampleTitle = first ? getDisplayTitle(first) : 'Seçtiğiniz konularda yeni haber geldiğinde bu şekilde bildirim alacaksınız.';
    dispatchNativeNotification(
      'KÜPÜR · Konu Bildirimi Testi',
      sampleTitle,
      first ? first.id : '',
      'Test'
    );
    showToast('Hızlı test bildirimi gönderildi');
  });

  $('btn-alert-bg-test')?.addEventListener('click', async () => {
    if (state.mode === 'static' && 'Notification' in window && Notification.permission === 'default') {
      try {
        await Notification.requestPermission();
      } catch {
        // ignore
      }
    } else {
      requestNativeNotificationPermission();
    }

    // Ensure subscription state is freshly synchronized before dispatching server test
    if (!state.pushSubscribed) {
      await syncPushSubscriptionToWorker();
      renderAlertDiagnostics();
    }

    if (state.pushSubscribed && WEB_RSS_PROXY) {
      try {
        const res = await fetch(`${WEB_RSS_PROXY}/push/test`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ deviceId: getOrCreateDeviceId(), deviceSecret: getOrCreateDeviceSecret(), delaySec: 5 }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) {
          showToast('Sunucu push testi 5 sn sonraya planlandı — şimdi uygulamayı kapatıp ekranı kilitleyebilirsiniz!');
          return;
        }
      } catch {
        // fallback below
      }
    }
    if (window.KupurAndroid && typeof window.KupurAndroid.scheduleDelayedBackgroundTest === 'function') {
      window.KupurAndroid.scheduleDelayedBackgroundTest(5);
      showToast('Arka plan WorkManager testi 5 sn sonraya planlandı — şimdi uygulamayı kapatabilirsiniz!');
      return;
    }
    if (state.mode === 'local') {
      setTimeout(() => {
        dispatchNativeNotification(
          'KÜPÜR · Arka Plan Test Bildirimi',
          '5 saniyelik gecikmeli masaüstü bildirimi başarıyla ulaştı.',
          '',
          'Test'
        );
      }, 5000);
      showToast('5 saniye sonra masaüstü bildirimi gönderilecek');
      return;
    }
    showToast('Push sunucusu henüz yapılandırılmadı (bkz. PUSH_SETUP.md)');
  });

  $('btn-open-notif-settings')?.addEventListener('click', () => {
    if (window.KupurAndroid && typeof window.KupurAndroid.openNotificationSettings === 'function') {
      window.KupurAndroid.openNotificationSettings();
    }
  });

  $('btn-ignore-battery')?.addEventListener('click', () => {
    if (window.KupurAndroid && typeof window.KupurAndroid.requestIgnoreBatteryOptimizations === 'function') {
      window.KupurAndroid.requestIgnoreBatteryOptimizations();
      setTimeout(renderAlertDiagnostics, 1500);
    }
  });

  $('btn-oem-autostart')?.addEventListener('click', () => {
    if (window.KupurAndroid && typeof window.KupurAndroid.openOemAutoStartSettings === 'function') {
      window.KupurAndroid.openOemAutoStartSettings();
    }
  });

  $('btn-alerts-mark-read')?.addEventListener('click', () => {
    state.alertInbox = [];
    saveJsonStorage(STORAGE.alertInbox, []);
    renderAlertsBadge();
    renderAlertsDrawer();
    showToast('Bildirim geçmişi temizlendi');
  });

  $('btn-bookmarks').addEventListener('click', () => {
    state.bookmarkMode = !state.bookmarkMode;
    state.visibleCount = PAGE_SIZE;
    renderAll();
  });

  $('btn-sources').addEventListener('click', () => openSourcesDrawer(false));
  $('btn-open-about')?.addEventListener('click', () => openSourcesDrawer(true));
  $('btn-check-update')?.addEventListener('click', () => checkForAppUpdate(true));
  $('btn-about-apply-update')?.addEventListener('click', performAppUpdate);
  $('btn-update-now')?.addEventListener('click', performAppUpdate);
  $('btn-update-dismiss')?.addEventListener('click', () => {
    $('update-banner')?.classList.add('hidden');
  });

  $('win-bg-agent-toggle')?.addEventListener('change', async (e) => {
    const enabled = Boolean(e.target.checked);
    try {
      const res = await fetch('./api/background/autostart', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      const data = await res.json();
      if (data.ok) {
        showToast(
          data.enabled
            ? 'Arka plan takibi açıldı — pencere kapalıyken de bildirim alacaksınız'
            : 'Arka plan takibi kapatıldı'
        );
      }
    } catch {
      showToast('Ayar güncellenemedi');
    }
  });

  $('btn-search-toggle').addEventListener('click', () => {
    const bar = $('search-bar');
    const willOpen = bar.classList.contains('hidden');
    bar.classList.toggle('hidden');
    $('btn-search-toggle').classList.toggle('active', willOpen);
    if (willOpen) {
      $('search-input').focus();
    } else {
      state.searchQuery = '';
      $('search-input').value = '';
      renderFeed();
    }
  });

  $('search-input').addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    state.visibleCount = PAGE_SIZE;
    renderFeed();
  });

  $('btn-search-clear').addEventListener('click', () => {
    state.searchQuery = '';
    $('search-input').value = '';
    $('search-input').focus();
    renderFeed();
  });

  $('view-magazine').addEventListener('click', () => {
    state.viewMode = 'magazine';
    localStorage.setItem(STORAGE.view, 'magazine');
    renderSectionHeader();
    renderFeed();
  });

  $('view-list').addEventListener('click', () => {
    state.viewMode = 'list';
    localStorage.setItem(STORAGE.view, 'list');
    renderSectionHeader();
    renderFeed();
  });

  $('tr-mode-orig').addEventListener('click', () => {
    state.translateForeign = false;
    state.cardTrOverrides = {};
    localStorage.setItem(STORAGE.translateForeign, '0');
    renderSectionHeader();
    renderFeed();
    showToast('Yabancı haberler orijinal dilinde gösteriliyor');
  });

  $('tr-mode-tr').addEventListener('click', () => {
    state.translateForeign = true;
    state.cardTrOverrides = {};
    localStorage.setItem(STORAGE.translateForeign, '1');
    renderSectionHeader();
    renderFeed();
    showToast('Yabancı haberler Türkçeye çevrildi');
  });

  $('lang-filter').querySelectorAll('[data-lang]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.langFilter = btn.dataset.lang;
      state.selectedSourceId = null;
      state.visibleCount = PAGE_SIZE;
      renderSectionHeader();
      renderSourceStrip();
      renderFeed();
    });
  });

  $('btn-toggle-dir').addEventListener('click', () => {
    state.dirCollapsed = !state.dirCollapsed;
    localStorage.setItem(STORAGE.dirCollapsed, state.dirCollapsed ? '1' : '0');
    renderTopDirectory();
  });

  $('btn-load-more').addEventListener('click', () => {
    state.visibleCount += PAGE_SIZE;
    renderFeed();
  });

  // Source strip scroll arrows & mouse-wheel horizontal glide
  const stripEl = $('source-strip');
  $('strip-arrow-left')?.addEventListener('click', () => {
    stripEl.scrollBy({ left: -320, behavior: 'smooth' });
  });
  $('strip-arrow-right')?.addEventListener('click', () => {
    stripEl.scrollBy({ left: 320, behavior: 'smooth' });
  });
  stripEl?.addEventListener('scroll', updateStripArrows, { passive: true });
  stripEl?.addEventListener(
    'wheel',
    (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && stripEl.scrollWidth > stripEl.clientWidth) {
        e.preventDefault();
        stripEl.scrollLeft += e.deltaY;
      }
    },
    { passive: false }
  );
  window.addEventListener('resize', updateStripArrows);

  document.querySelectorAll('[data-close]').forEach((el) => {
    el.addEventListener('click', closeOverlays);
  });

  $('reader-lang-orig').addEventListener('click', () => setReaderLanguage('orig'));
  $('reader-lang-tr').addEventListener('click', () => setReaderLanguage('tr'));

  $('btn-reader-listen-full')?.addEventListener('click', () => {
    const art = state.activeArticle;
    if (!art) return;
    const speechLang = isForeign(art) && state.readerLang === 'orig' ? 'en' : 'tr';
    const existingFull = state.readerFullParasOrig
      ? (speechLang === 'tr' && isForeign(art) && state.readerFullParasTr
          ? state.readerFullParasTr
          : state.readerFullParasOrig
        ).join('\n\n')
      : null;
    speakArticle(art, { fullArticle: true, forceLang: speechLang, fullTextOverride: existingFull });
  });

  $('btn-reader-listen').addEventListener('click', () => {
    const art = state.activeArticle;
    if (!art) return;
    const speechLang = isForeign(art) && state.readerLang === 'orig' ? 'en' : 'tr';
    speakArticle(art, { fullArticle: false, forceLang: speechLang });
  });

  $('btn-reader-summarize').addEventListener('click', summarizeCurrentReaderArticle);

  $('btn-reader-speak-summary').addEventListener('click', () => {
    const art = state.activeArticle;
    if (!art || !state.readerSummaryText) return;
    speakTextWithPocketTTS(state.readerSummaryText, `Özet · ${art.sourceName}`, art.id);
  });

  $('btn-reader-queue').addEventListener('click', () => {
    if (state.activeArticle) toggleBriefingQueue(state.activeArticle);
  });

  $('btn-pick-top5').addEventListener('click', () => {
    const top5 = getFilteredItems().slice(0, 5);
    if (!top5.length) {
      showToast('Aktif sekmede haber bulunamadı');
      return;
    }
    state.briefingQueue = [...top5];
    renderBriefingBadge();
    renderBriefingDrawer();
    renderFeed();
    showToast(`İlk ${top5.length} haber bültene eklendi`);
  });

  $('btn-clear-briefing').addEventListener('click', () => {
    state.briefingQueue = [];
    $('briefing-result-box').classList.add('hidden');
    renderBriefingBadge();
    renderBriefingDrawer();
    renderFeed();
  });

  $('btn-gen-summary').addEventListener('click', () => runMultiBriefing(false));
  $('btn-gen-and-speak').addEventListener('click', () => runMultiBriefing(true));
  $('btn-briefing-replay').addEventListener('click', () => {
    if (state.lastBriefingText) {
      speakTextWithPocketTTS(state.lastBriefingText, `Sesli Özet Bülten (${state.briefingQueue.length} haber)`);
    }
  });

  $('reader-bookmark').addEventListener('click', () => {
    if (state.activeArticle) toggleBookmark(state.activeArticle);
  });

  $('reader-share').addEventListener('click', async () => {
    const art = state.activeArticle;
    if (!art) return;
    if (navigator.share) {
      try {
        await navigator.share({ title: getDisplayTitle(art), url: art.link });
        return;
      } catch {
        // fallback
      }
    }
    try {
      await navigator.clipboard.writeText(art.link);
      showToast('Bağlantı kopyalandı');
    } catch {
      showToast(art.link);
    }
  });

  $('btn-fetch-full').addEventListener('click', fetchFullArticleInReader);
  $('add-source-form').addEventListener('submit', handleAddCustomSource);

  $('ai-provider-select').addEventListener('change', toggleAiProviderRows);
  $('ai-settings-form').addEventListener('submit', handleSaveAiSettings);

  const autoRefSel = $('auto-refresh-select');
  if (autoRefSel) {
    autoRefSel.value = String(state.autoRefreshMin);
    autoRefSel.addEventListener('change', () => {
      state.autoRefreshMin = Number(autoRefSel.value || 0);
      localStorage.setItem(STORAGE.autoRefreshMin, String(state.autoRefreshMin));
      configureAutoRefreshTimer();
      showToast(
        state.autoRefreshMin > 0
          ? `Otomatik güncelleme: her ${state.autoRefreshMin} dakikada`
          : 'Otomatik güncelleme kapatıldı'
      );
    });
  }

  // Auto-refresh & sync background alert inbox when returning to the app
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      drainAndroidBackgroundInbox();
      if (state.autoRefreshMin > 0 && state.lastFetchAtMs > 0) {
        const elapsedMs = Date.now() - state.lastFetchAtMs;
        if (elapsedMs >= state.autoRefreshMin * 60 * 1000) {
          loadFeeds(true, { silent: true });
        }
      }
    }
  });

  // Keep relative timestamps fresh every minute
  if (state.clockTimer) clearInterval(state.clockTimer);
  state.clockTimer = setInterval(() => {
    if (state.generatedAt && !document.hidden) {
      const rel = formatRelativeTime(state.generatedAt);
      const el = $('status-updated');
      if (el) el.textContent = `Güncelleme: ${rel || 'şimdi'}`;
    }
  }, 60 * 1000);

  // Offline / online status banner with cached article & bookmark count
  const syncOnlineBanner = () => {
    const isOffline = navigator.onLine === false;
    $('offline-banner')?.classList.toggle('hidden', !isOffline);
    if (isOffline) {
      const bmCnt = Object.keys(state.bookmarks || {}).length;
      const offCnt = Object.keys(readJsonStorage(STORAGE.offlineArticles, {}) || {}).length;
      const txtEl = $('offline-banner-text');
      if (txtEl) {
        const extra = [];
        if (offCnt > 0) extra.push(`${offCnt} tam metin`);
        if (bmCnt > 0) extra.push(`${bmCnt} küpür`);
        txtEl.textContent = extra.length
          ? `Çevrimdışı mod — önbellekteki akış, ${extra.join(' ve ')} çevrimdışı okunabilir.`
          : 'Çevrimdışı mod — son önbelleğe alınan haberler gösteriliyor.';
      }
    }
  };
  $('btn-offline-bookmarks')?.addEventListener('click', () => {
    state.bookmarkMode = true;
    state.visibleCount = PAGE_SIZE;
    renderAll();
  });
  window.addEventListener('online', () => {
    syncOnlineBanner();
    showToast('İnternet bağlantısı yeniden kuruldu — akış güncelleniyor');
    loadFeeds(true, { silent: true });
  });
  window.addEventListener('offline', syncOnlineBanner);
  syncOnlineBanner();

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeOverlays();
      return;
    }
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
    if (e.key === '/') {
      e.preventDefault();
      $('search-bar').classList.remove('hidden');
      $('btn-search-toggle').classList.add('active');
      $('search-input').focus();
    } else if (['1', '2', '3', '4', '5'].includes(e.key)) {
      const idx = Number(e.key) - 1;
      if (state.tabs[idx]) selectTab(state.tabs[idx].id);
    }
  });

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    refreshPwaInstallUi();
  });

  window.addEventListener('appinstalled', () => {
    state.deferredInstallPrompt = null;
    $('pwa-install-banner')?.classList.add('hidden');
    showToast('KÜPÜR ana ekranınıza eklendi');
    refreshPwaInstallUi();
  });

  $('btn-pwa-install-action')?.addEventListener('click', triggerPwaInstall);
  $('btn-modal-pwa-install')?.addEventListener('click', triggerPwaInstall);
  $('btn-pwa-install-guide')?.addEventListener('click', openInstallGuide);
  $('btn-colophon-install')?.addEventListener('click', openInstallGuide);
  $('btn-install-pwa')?.addEventListener('click', triggerPwaInstall);
  $('btn-pwa-banner-dismiss')?.addEventListener('click', () => {
    localStorage.setItem(STORAGE.pwaInstallDismissedAt, String(Date.now()));
    $('pwa-install-banner')?.classList.add('hidden');
  });
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
    navigator.serviceWorker.addEventListener('message', (event) => {
      const msg = event.data || {};
      if (msg.type === 'KUPUR_PUSH_RECEIVED' && msg.payload) {
        ingestBackgroundAlertEntry(msg.payload);
      } else if (msg.type === 'KUPUR_OPEN_ARTICLE' && (msg.articleId || msg.url)) {
        openArticleById(msg.articleId || '', msg.url || '');
      } else if (msg.type === 'KUPUR_PUSH_SUB_ROTATED') {
        syncPushSubscriptionToWorker();
      }
    });
  }
}

async function init() {
  initTheme();
  initAudioControls();
  $('masthead-date').textContent = formatHeaderDate();
  bindEvents();
  registerServiceWorker();
  configureAutoRefreshTimer();
  // Start feed loading immediately in parallel with stock photos & topics config so first paint is instant
  const auxPromise = Promise.all([loadStockPhotos(), loadTopicsConfig()]);
  await loadFeeds(false);
  await auxPromise;
  // Always sync saved topic preferences & disabled sources to Android SharedPreferences / Windows / Cloudflare Push KV on boot
  persistAlertPrefs();
  drainAndroidBackgroundInbox();
  renderAlertsBadge();
  if (state.activeTab === 'top') renderFeed();
  // Open specific tab/bookmark/article if launched from a PWA App Shortcut or push notification
  const launchParams = new URLSearchParams(window.location.search);
  const launchTab = launchParams.get('tab');
  const launchView = launchParams.get('view');
  if (launchView === 'bookmarks') {
    state.bookmarkMode = true;
    renderAll();
  } else if (launchTab && state.tabs.some((t) => t.id === launchTab)) {
    selectTab(launchTab);
  }
  const launchArticle = launchParams.get('article');
  const launchUrl = launchParams.get('url') || '';
  if (launchArticle || launchUrl) {
    openArticleById(launchArticle || '', launchUrl);
  }
  refreshPwaInstallUi();
  // Silently check GitHub Releases for a newer KÜPÜR version shortly after boot
  setTimeout(() => checkForAppUpdate(false), 3500);
}

init();
