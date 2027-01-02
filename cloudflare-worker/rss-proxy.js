/**
 * KÜPÜR — Cloudflare Worker:
 * 1. Sıkılaştırılmış Edge RSS CORS Proxy (yalnızca izinli origin + kaynak domainleri)
 * 2. Arka Plan Push Motoru (Cron Trigger + KV + Web Push VAPID RFC 8291 + FCM HTTP v1)
 *
 * Ücretsiz Cloudflare Workers planında (50 subrequest/çalıştırma limiti) 87 kaynağın
 * tamamını güvenle taramak için 3 dilimli döner tarama (her 5 dk'da 30 kaynak →
 * 15 dk'da tam tur) uygular.
 *
 * Gerekli Binding / Secret'lar (Cloudflare Dashboard veya wrangler.toml):
 * - KV Namespace binding: KUPUR_PUSH_KV
 * - Secrets (Web Push için): VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT
 * - Secret (Android FCM için): FCM_SERVICE_ACCOUNT_JSON
 */

const WORKER_VERSION = "2.1.1";
const MAX_POST_BODY_BYTES = 16384;
const RATE_LIMIT_MAP = new Map();

const ALLOWED_PUSH_HOST_SUFFIXES = [
  "fcm.googleapis.com",
  "android.googleapis.com",
  "updates.push.services.mozilla.com",
  ".push.services.mozilla.com",
  "web.push.apple.com",
  ".push.apple.com",
  ".notify.windows.com",
];
const SOURCES_MANIFEST_URL =
  "https://raw.githubusercontent.com/Efe-Ulas/kupur/main/sources.json";
const MAX_FEEDS_PER_CRON_BATCH = 28;
const MAX_CRON_FETCH_BUDGET = 42;
const MAX_SEEN_IDS = 2500;
const CRON_STATE_KEY = "state:cron";

const PRIORITY_SOURCES = new Set([
  "birgun", "evrensel", "sol-haber", "bianet", "sendika-org", "arti-gercek",
  "t24", "diken", "medyascope", "gazete-oksijen", "cumhuriyet", "aa",
  "bbc-turkce", "dw-turkce", "euronews-tr", "el-yazmalari", "top-parti",
  "mor-dayanisma", "ozgurlukcu-genclik", "kampus-cadilari", "her-yer-cocuk",
  "ekmek-ve-onur", "yol-erenleri", "the-guardian", "nytimes", "ft", "economist",
  "jacobin", "umut-sen", "deniz-iscileri", "disk", "kesk",
]);

const HIGH_IMPACT_RE =
  /(son dakika|grev|iş bıraktı|iş bırakma|tutuklandı|gözaltına alındı|istifa|suikast|saldırı|hava saldırısı|ateşkes|işgal|facia|iş cinayeti|rekor|anayasa mahkemesi|aym|aihm|kayyım|kayyum|yasaklandı|kapatıldı|protesto|eylem|olağanüstü|enflasyon|asgari ücret|faiz kararı|deprem|seçim|yasa teklifi|cezaevi|tahliye|direniş)/i;

const LOW_VALUE_FILLER_RE =
  /(masaya yatırılacak|açılış töreni|ziyaret etti|teşekkür etti|bir araya geldi|plaket verdi|hava durumu|burç|astroloji|süper lig|transfer|gol attı|maç özeti|magazin|dizi fragman|şampiyonluk|kura çekimi|panel düzenlendi|sempozyum|fuarı açıldı)/i;

const CLICKBAIT_RE =
  /(^(?:bir|o|bu)\s+(?:ilçede|ilde|şehirde|bakanlık|kurumda|ünlü|isim|partide|ülkede)\b|\bo ilde\b|\bo ilçede\b|\bbakın kim\b|\bbakın ne\b|\bişte o\b|\bişte detay|\bbelli oldu\s*[!:.]*$|\bnetleşti\s*[!:.]*$|\baçıklandı\s*[!:.]*$|\bduyuruldu\s*[!:.]*$|\bortaya çıktı\s*[!:.]*$|\bflaş gelişme\b|\bşok karar\b|\bbomba iddia\b|\bherkes bunu konuşuyor\b|\bherkesi şaşırttı\b|\baman dikkat\b|\.\.\.\s*$|\?\s*$)/i;

const EMPTY_SPECULATION_RE =
  /(henüz resmi açıklama yok|iddia ediliyor|kulislerde konuşuluyor|sosyal medyada gündem oldu|merak konusu oldu|net bir tarih verilmedi|resmi olarak doğrulanmadı)/i;

const ALLOWED_ORIGINS = new Set([
  "https://efe-ulas.github.io",
  "https://www.elyazmalari.com",
  "https://elyazmalari.com",
  "https://kupur.elyazmalari.com",
  "https://appassets.androidplatform.net",
]);

const ALLOWED_FEED_HOSTS = new Set([
  "anayurtgazetesi.com", "artigercek.com", "ayrintidergi.com.tr", "bbc.co.uk",
  "bbc.com", "bianet.org", "birartibir.org", "disk.org.tr", "dw.com",
  "euronews.com", "feeds.bbci.co.uk", "feeds.feedburner.com",
  "gazeteoksijen.com", "haber.sol.org.tr", "halktv.com.tr", "ilketv.com.tr",
  "jacobin.com", "kaosgl.org", "kesk.org.tr", "kisadalga.net", "marksist.org",
  "medyascope.tv", "monthlyreview.org", "news.google.com", "novaramedia.com",
  "nytimes.com", "ozgurlukcugenclik.org", "pirha.org", "rss.dw.com",
  "rss.nytimes.com", "sendika.org", "t.me", "t24.com.tr",
  "toplumsalozgurluk.org", "tr.euronews.com", "tribunemag.co.uk",
  "uidder.org", "umutsen.org", "2eylul.com.tr", "5harfliler.com",
  "5ocakgazetesi.com", "aa.com.tr", "aljazeera.com", "antakyagazetesi.com",
  "antalyakorfez.com", "asigazetesi.com", "bagimsizkocaeli.com.tr",
  "birgun.net", "bursamuhalif.com", "canakkalekalem.com", "catlakzemin.com",
  "cumhuriyet.com.tr", "democracynow.org", "deniziscileri.com",
  "dersimgazetesi.net", "diken.com.tr", "dokuzeylul.com", "economist.com",
  "egedesonsoz.com", "ekmekvegul.net", "elyazmalari.com", "evrensel.net",
  "france24.com", "ft.com", "gazetekadikoy.com.tr", "iklimhaber.org",
  "imecegazetesi.com", "istanbulgercegi.com", "izgazete.net",
  "kadinisci.org", "kentyasam.com", "kocaelikoz.com", "krttv.com.tr",
  "kucuksaat.com", "kuzeyekspres.com.tr", "mersintimes.com",
  "mordayanisma.org", "muglagazetesi.com.tr", "ntv.com.tr",
  "polenekoloji.org", "resmigazete.gov.tr", "seskocaeli.com", "sozcu.com.tr",
  "tele1.com.tr", "telgraf.net", "theguardian.com", "tigrishaber.com",
  "yolerenleri.org", "youtube.com", "yeniyasamgazetesi.com.tr",
  "yeniyasamgazetesi9.com", "yesilgazete.org",
]);

const STRICT_ACRONYMS = new Set([
  "abd", "ab", "bm", "nato", "töp", "hes", "kyk", "sgk", "ttb", "tmmob",
  "tbmm", "aym", "aihm", "mhrs", "isig", "rtük", "disk", "kesk", "u.s.",
  "eu", "war", "g20", "brics", "çedes", "lgbt", "lgbti",
]);

let cachedFcmToken = { token: "", expiresAt: 0 };

function isAllowedOrigin(origin) {
  if (!origin) return true;
  if (ALLOWED_ORIGINS.has(origin)) return true;
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
}

function corsHeaders(request, extra = {}) {
  const origin = request.headers.get("Origin") || "";
  const headers = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    ...extra,
  };
  if (origin && isAllowedOrigin(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function isAllowedPushEndpoint(raw) {
  if (!/^https:\/\//i.test(raw || "")) return false;
  try {
    const u = new URL(raw);
    const h = u.hostname.toLowerCase();
    return ALLOWED_PUSH_HOST_SUFFIXES.some((sfx) =>
      sfx.startsWith(".") ? h.endsWith(sfx) : h === sfx
    );
  } catch {
    return false;
  }
}

function checkRateLimit(request, bucket, maxHits, windowSec) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const now = Math.floor(Date.now() / 1000);
  const key = `${bucket}:${ip}`;
  const entry = RATE_LIMIT_MAP.get(key);
  if (!entry || now >= entry.resetAt) {
    if (RATE_LIMIT_MAP.size > 4000) RATE_LIMIT_MAP.clear();
    RATE_LIMIT_MAP.set(key, { count: 1, resetAt: now + windowSec });
    return { allowed: true, retryAfter: 0 };
  }
  entry.count += 1;
  if (entry.count > maxHits) {
    return { allowed: false, retryAfter: Math.max(1, entry.resetAt - now) };
  }
  return { allowed: true, retryAfter: 0 };
}

async function readJsonLimited(request, maxBytes = MAX_POST_BODY_BYTES) {
  const cl = Number(request.headers.get("Content-Length") || 0);
  if (cl > maxBytes) {
    return { ok: false, status: 413, error: "İstek gövdesi çok büyük" };
  }
  const raw = await request.text();
  if (raw.length > maxBytes) {
    return { ok: false, status: 413, error: "İstek gövdesi çok büyük" };
  }
  try {
    return { ok: true, data: JSON.parse(raw) };
  } catch {
    return { ok: false, status: 400, error: "Geçersiz JSON" };
  }
}

async function sha256Hex(input) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(input || "")));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function safeFetchAllowed(targetUrl, opts = {}, timeoutMs = 8000, maxRedirects = 3) {
  let current = targetUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (!isAllowedFeedUrl(current)) {
      throw new Error("Disallowed redirect host");
    }
    const resp = await fetchWithTimeout(current, { ...opts, redirect: "manual" }, timeoutMs);
    if (resp.status >= 300 && resp.status < 400) {
      const loc = resp.headers.get("Location") || "";
      if (!loc) return resp;
      current = new URL(loc, current).href;
      continue;
    }
    return resp;
  }
  throw new Error("Too many redirects");
}

function jsonResponse(request, payload, status = 200, extra = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: corsHeaders(request, {
      "Content-Type": "application/json; charset=utf-8",
      ...extra,
    }),
  });
}

function normalizeHost(hostname) {
  return String(hostname || "").toLowerCase().replace(/^www\./, "");
}

function isAllowedFeedUrl(raw) {
  if (!/^https?:\/\//i.test(raw || "")) return false;
  try {
    const u = new URL(raw);
    const h = u.hostname.toLowerCase();
    if (
      h === "localhost" ||
      h.startsWith("127.") ||
      h.startsWith("10.") ||
      h.startsWith("192.168.") ||
      h.startsWith("169.254.") ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
      h === "[::1]" ||
      h.endsWith(".local")
    ) {
      return false;
    }
    const bare = normalizeHost(h);
    if (ALLOWED_FEED_HOSTS.has(h) || ALLOWED_FEED_HOSTS.has(bare)) return true;
    // Allow direct subdomains of allowlisted publisher domains (e.g. www.bbc.com, edition.cnn -> no, only allowlisted)
    for (const host of ALLOWED_FEED_HOSTS) {
      if (bare.endsWith("." + host)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/* ==================== BASE64URL & CRYPTO HELPERS ==================== */
function b64uEncode(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = "";
  for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64uDecode(str) {
  const pad = "=".repeat((4 - (str.length % 4)) % 4);
  const b64 = (str + pad).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concatBytes(...arrays) {
  const total = arrays.reduce((acc, a) => acc + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

async function sha1Hex14(input) {
  const buf = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(input));
  const arr = Array.from(new Uint8Array(buf));
  return arr.map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 14);
}

async function hmacSha256(keyBytes, dataBytes) {
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, dataBytes));
}

async function hkdfDerive(salt, ikm, info, length) {
  const prk = await hmacSha256(salt, ikm);
  const t1 = await hmacSha256(prk, concatBytes(info, new Uint8Array([1])));
  return t1.slice(0, length);
}

/* ==================== WEB PUSH (VAPID RFC 8292 + AES128GCM RFC 8291) ==================== */
async function createVapidJwt(audience, subject, publicKeyB64u, privateKeyB64u) {
  const pubRaw = b64uDecode(publicKeyB64u);
  if (pubRaw.length !== 65 || pubRaw[0] !== 0x04) {
    throw new Error("Invalid VAPID_PUBLIC_KEY (expected 65-byte uncompressed P-256 point)");
  }
  const x = b64uEncode(pubRaw.slice(1, 33));
  const y = b64uEncode(pubRaw.slice(33, 65));
  const jwk = { kty: "EC", crv: "P-256", x, y, d: privateKeyB64u, ext: true };
  const signingKey = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"]
  );
  const header = b64uEncode(new TextEncoder().encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const payload = b64uEncode(
    new TextEncoder().encode(JSON.stringify({ aud: audience, exp, sub: subject }))
  );
  const unsigned = `${header}.${payload}`;
  const sig = new Uint8Array(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      signingKey,
      new TextEncoder().encode(unsigned)
    )
  );
  return `${unsigned}.${b64uEncode(sig)}`;
}

async function encryptWebPushPayload(plaintextStr, p256dhB64u, authB64u) {
  const uaPubRaw = b64uDecode(p256dhB64u);
  const authSecret = b64uDecode(authB64u);
  const uaPubKey = await crypto.subtle.importKey(
    "raw",
    uaPubRaw,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    []
  );
  const asKeyPair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"]
  );
  const asPubRaw = new Uint8Array(await crypto.subtle.exportKey("raw", asKeyPair.publicKey));
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: uaPubKey },
      asKeyPair.privateKey,
      256
    )
  );

  const enc = new TextEncoder();
  const keyInfo = concatBytes(enc.encode("WebPush: info\0"), uaPubRaw, asPubRaw);
  const ikm = await hkdfDerive(authSecret, ecdhSecret, keyInfo, 32);

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdfDerive(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdfDerive(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);

  const paddedPlaintext = concatBytes(enc.encode(plaintextStr), new Uint8Array([0x02]));
  const aesKey = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["encrypt"]);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, paddedPlaintext)
  );

  const rsBytes = new Uint8Array(4);
  new DataView(rsBytes.buffer).setUint32(0, 4096, false);
  const idlen = new Uint8Array([asPubRaw.length]);
  return concatBytes(salt, rsBytes, idlen, asPubRaw, ciphertext);
}

async function sendWebPush(sub, payloadObj, env) {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) {
    return { ok: false, status: 0, error: "VAPID keys not configured" };
  }
  const endpoint = sub.endpoint || "";
  const p256dh = sub.keys?.p256dh || "";
  const auth = sub.keys?.auth || "";
  if (!isAllowedPushEndpoint(endpoint) || !p256dh || !auth) {
    return { ok: false, status: 400, error: "Invalid or disallowed web push endpoint" };
  }
  const aud = new URL(endpoint).origin;
  const subject = env.VAPID_SUBJECT || "mailto:iletisim@elyazmalari.com";
  const jwt = await createVapidJwt(aud, subject, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
  const body = await encryptWebPushPayload(JSON.stringify(payloadObj), p256dh, auth);

  const resp = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Authorization": `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}`,
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      "TTL": "86400",
      "Urgency": "high",
    },
    body,
  });
  return {
    ok: resp.ok,
    status: resp.status,
    expired: resp.status === 404 || resp.status === 410,
    error: resp.ok ? "" : await resp.text().catch(() => `HTTP ${resp.status}`),
  };
}

/* ==================== FIREBASE CLOUD MESSAGING (FCM HTTP v1) ==================== */
function pemToArrayBuffer(pem) {
  const b64 = pem
    .replace(/-----BEGIN [^-]+-----/g, "")
    .replace(/-----END [^-]+-----/g, "")
    .replace(/\s+/g, "");
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

async function getFcmAccessToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  if (cachedFcmToken.token && cachedFcmToken.expiresAt > now + 120) {
    return cachedFcmToken.token;
  }
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(sa.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const header = b64uEncode(new TextEncoder().encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const claim = b64uEncode(
    new TextEncoder().encode(
      JSON.stringify({
        iss: sa.client_email,
        scope: "https://www.googleapis.com/auth/firebase.messaging",
        aud: sa.token_uri || "https://oauth2.googleapis.com/token",
        iat: now,
        exp: now + 3600,
      })
    )
  );
  const unsigned = `${header}.${claim}`;
  const sig = new Uint8Array(
    await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned))
  );
  const assertion = `${unsigned}.${b64uEncode(sig)}`;

  const tokResp = await fetch(sa.token_uri || "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  if (!tokResp.ok) {
    throw new Error(`FCM OAuth token failed: HTTP ${tokResp.status}`);
  }
  const tokJson = await tokResp.json();
  cachedFcmToken = {
    token: tokJson.access_token,
    expiresAt: now + Number(tokJson.expires_in || 3600),
  };
  return cachedFcmToken.token;
}

async function sendFcmPush(sub, payloadObj, env) {
  if (!env.FCM_SERVICE_ACCOUNT_JSON) {
    return { ok: false, status: 0, error: "FCM_SERVICE_ACCOUNT_JSON not configured" };
  }
  const token = sub.fcmToken || "";
  if (!token) return { ok: false, status: 400, error: "Missing fcmToken" };

  const sa = JSON.parse(env.FCM_SERVICE_ACCOUNT_JSON);
  const accessToken = await getFcmAccessToken(sa);
  const fcmUrl = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/messages:send`;

  const resp = await fetch(fcmUrl, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${accessToken}`,
      "Content-Type": "application/json; charset=utf-8",
    },
    body: JSON.stringify({
      message: {
        token,
        android: {
          priority: "HIGH",
          ttl: "86400s",
        },
        data: {
          title: String(payloadObj.title || "KÜPÜR").slice(0, 120),
          body: String(payloadObj.body || "").slice(0, 360),
          articleId: String(payloadObj.articleId || ""),
          topicLabel: String(payloadObj.topicLabel || ""),
          sourceName: String(payloadObj.sourceName || "KÜPÜR"),
          url: String(payloadObj.url || ""),
          linesJson: JSON.stringify(Array.isArray(payloadObj.lines) ? payloadObj.lines.slice(0, 4) : []),
          extraCount: String(Number(payloadObj.extraCount || 0)),
          timestamp: String(payloadObj.timestamp || Math.floor(Date.now() / 1000)),
        },
      },
    }),
  });
  const txt = resp.ok ? "" : await resp.text().catch(() => `HTTP ${resp.status}`);
  const expired = resp.status === 404 || txt.includes("UNREGISTERED");
  return { ok: resp.ok, status: resp.status, expired, error: txt };
}

async function deliverPushToSubscriber(sub, payloadObj, env) {
  if (sub.kind === "fcm") {
    return sendFcmPush(sub, payloadObj, env);
  }
  return sendWebPush(sub, payloadObj, env);
}

/* ==================== LIGHTWEIGHT RSS PARSER & TOPIC MATCHER FOR CRON ==================== */
function decodeBasicEntities(s) {
  return String(s || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x([0-9a-fA-F]{1,6});/g, (_, h) => {
      const cp = parseInt(h, 16);
      return cp > 0 ? String.fromCodePoint(cp) : "";
    })
    .replace(/&#(\d{1,7});/g, (_, d) => {
      const cp = parseInt(d, 10);
      return cp > 0 ? String.fromCodePoint(cp) : "";
    })
    .replace(/&nbsp;/gi, " ")
    .replace(/&rsquo;/gi, "’")
    .replace(/&lsquo;/gi, "‘")
    .replace(/&rdquo;/gi, "”")
    .replace(/&ldquo;/gi, "“")
    .replace(/&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function extractXmlTag(block, tagNames) {
  for (const tag of tagNames) {
    const rx = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i");
    const m = block.match(rx);
    if (m && m[1]) return m[1];
  }
  return "";
}

async function parseFeedItemsLight(xml, src) {
  const items = [];
  const blockRx = /<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi;
  let m;
  while ((m = blockRx.exec(xml)) !== null && items.length < 10) {
    const block = m[2];
    const title = decodeBasicEntities(extractXmlTag(block, ["title"]));
    if (!title) continue;
    let link = decodeBasicEntities(extractXmlTag(block, ["link"]));
    if (!link) {
      const hrefM = block.match(/<link[^>]+href=["']([^"']+)["']/i);
      if (hrefM) link = decodeBasicEntities(hrefM[1]);
    }
    if (!link.startsWith("http")) continue;
    const desc = decodeBasicEntities(extractXmlTag(block, ["description", "summary"])).slice(0, 260);
    const id = await sha1Hex14(`${src.id}:${link}`);
    items.push({
      id,
      title,
      link,
      summary: desc,
      sourceId: src.id,
      sourceName: src.shortName || src.name || src.id,
      tab: src.tab || "sol",
      timestamp: Math.floor(Date.now() / 1000),
    });
  }
  return items;
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function kwMatches(hayLower, kwRaw) {
  const kw = String(kwRaw || "").trim().toLocaleLowerCase("tr-TR");
  if (!kw) return false;
  const escaped = escapeRegExp(kw);
  const left = "(?:^|[^a-zçğıöşü0-9])";
  const right = STRICT_ACRONYMS.has(kw) ? "(?=$|[^a-zçğıöşü0-9])" : "";
  return new RegExp(`${left}${escaped}${right}`, "i").test(hayLower);
}

function isClickbaitHeadline(title) {
  const t = String(title || "").trim();
  if (!t) return true;
  if (CLICKBAIT_RE.test(t)) return true;
  // Short vague headline with colon teaser like "Emekliye zam: Son dakika..."
  if (t.length < 28 && /[:!?]$/.test(t)) return true;
  return false;
}

function scoreNewsworthiness(item, titleMatched) {
  const title = String(item.title || "");
  const hay = `${title} ${item.summary || ""}`;
  let score = 20;
  if (PRIORITY_SOURCES.has(item.sourceId)) score += 32;
  if (item.tab === "top") score += 26;
  if (titleMatched) score += 18;
  if (HIGH_IMPACT_RE.test(title)) score += 30;
  else if (HIGH_IMPACT_RE.test(hay)) score += 14;
  if (/\d/.test(title)) score += 6; // concrete numbers/dates/percentages
  if (LOW_VALUE_FILLER_RE.test(hay)) score -= 45;
  if (isClickbaitHeadline(title)) score -= 32;
  return score;
}

function matchItemToSubscriber(item, sub) {
  if (!sub.enabled) return null;
  const disabled = new Set(Array.isArray(sub.disabledSources) ? sub.disabledSources : []);
  if (disabled.has(item.sourceId)) return null;

  const titleLower = String(item.title || "").toLocaleLowerCase("tr-TR");
  const fullLower = `${titleLower} ${String(item.summary || "").toLocaleLowerCase("tr-TR")} ${String(item.sourceName || "").toLocaleLowerCase("tr-TR")}`;

  for (const t of Array.isArray(sub.topics) ? sub.topics : []) {
    if (t.id === "top-alanlar" && item.tab === "top") {
      return { topicLabel: t.label || "TÖP & Alanlar", titleMatched: true };
    }
    const kws = Array.isArray(t.keywords) ? t.keywords : [];
    if (kws.some((kw) => kwMatches(titleLower, kw))) {
      return { topicLabel: t.label || t.id, titleMatched: true };
    }
    if (kws.some((kw) => kwMatches(fullLower, kw))) {
      return { topicLabel: t.label || t.id, titleMatched: false };
    }
  }
  for (const ck of Array.isArray(sub.customKeywords) ? sub.customKeywords : []) {
    const clean = String(ck || "").trim();
    if (clean.length >= 2) {
      if (kwMatches(titleLower, clean)) return { topicLabel: `#${clean}`, titleMatched: true };
      if (kwMatches(fullLower, clean)) return { topicLabel: `#${clean}`, titleMatched: false };
    }
  }
  return null;
}

async function fetchArticleLeadText(articleUrl) {
  if (!articleUrl || !/^https?:\/\//i.test(articleUrl) || articleUrl.includes("news.google.com")) {
    return "";
  }
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4500);
    const resp = await fetch(articleUrl, {
      signal: ctrl.signal,
      redirect: "follow",
      headers: {
        "User-Agent": `Mozilla/5.0 (compatible; KupurEditorialBot/${WORKER_VERSION})`,
        "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "tr-TR,tr;q=0.9,en;q=0.7",
      },
    }).finally(() => clearTimeout(timer));
    if (!resp.ok) return "";
    const html = (await resp.text()).slice(0, 65000);

    const parts = [];
    const ogDesc =
      html.match(/<meta[^>]+(?:property|name)=["'](?:og:description|description|twitter:description)["'][^>]+content=["']([^"']+)["']/i) ||
      html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:description|description|twitter:description)["']/i);
    if (ogDesc && ogDesc[1]) {
      const d = decodeBasicEntities(ogDesc[1]);
      if (d.length >= 30) parts.push(d);
    }

    const cleaned = html.replace(/<(script|style|noscript|nav|footer|header|aside|form|svg)[^>]*>[\s\S]*?<\/\1>/gi, " ");
    const pRx = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
    let m;
    while ((m = pRx.exec(cleaned)) !== null && parts.length < 4) {
      const txt = decodeBasicEntities(m[1]);
      if (txt.length >= 45 && !/(çerez|abone ol|whatsapp|tüm hakları|giriş yap)/i.test(txt)) {
        if (!parts.some((p) => p.slice(0, 40) === txt.slice(0, 40))) {
          parts.push(txt);
        }
      }
    }
    return parts.join(" ").slice(0, 900);
  } catch {
    return "";
  }
}

function deterministicDeclickbait(item, leadText) {
  const combined = `${leadText || ""} ${item.summary || ""}`.trim();
  if (!combined) {
    // No body content available to verify vague clickbait -> discard if low impact
    return { important: HIGH_IMPACT_RE.test(item.title || ""), headline: item.title };
  }
  if (EMPTY_SPECULATION_RE.test(combined) || LOW_VALUE_FILLER_RE.test(combined)) {
    return { important: false, headline: "" };
  }

  // Split into factual sentences and pick the clearest informative sentence
  const sentences = combined
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 28 && !isClickbaitHeadline(s) && !EMPTY_SPECULATION_RE.test(s));

  if (!sentences.length) {
    return { important: HIGH_IMPACT_RE.test(combined), headline: item.title };
  }

  // Prefer sentence containing concrete facts (proper noun / number / impact keyword)
  let best = sentences[0];
  let bestScore = -1;
  for (const s of sentences.slice(0, 4)) {
    let sc = 0;
    if (HIGH_IMPACT_RE.test(s)) sc += 20;
    if (/\d/.test(s)) sc += 10;
    if (s.length >= 38 && s.length <= 135) sc += 12;
    if (sc > bestScore) {
      bestScore = sc;
      best = s;
    }
  }

  // Trim cleanly to notification headline length (~115 chars)
  let clean = best.replace(/\s+/g, " ").trim();
  if (clean.length > 118) {
    clean = clean.slice(0, 115).replace(/\s+\S*$/, "") + "…";
  }
  const isImportant =
    HIGH_IMPACT_RE.test(`${item.title} ${clean}`) ||
    PRIORITY_SOURCES.has(item.sourceId) ||
    item.tab === "top" ||
    /\d/.test(clean);
  return { important: isImportant, headline: clean };
}

async function rewriteClickbaitWithAi(item, leadText, env) {
  const prompt = [
    "Sen bağımsız bir haber editörüsün. Aşağıdaki haberin başlığı tık tuzağı (clickbait) veya belirsiz olabilir.",
    "Haberin içeriğini oku:",
    "- Eğer haber önemsiz, boş spekülasyon, yerel rutin/magazin/spor ise ONLY şu JSON'u dön: {\"important\":false,\"headline\":\"\"}",
    "- Eğer haber kamusal açıdan önemliyse, tıklamaya gerek bırakmadan olayı, yeri/kişiyi/rakamı net açıklayan en fazla 110 karakterlik Türkçe tek satır manşet yaz ve ONLY şu JSON'u dön: {\"important\":true,\"headline\":\"...\"}",
    `Başlık: ${item.title}`,
    `Kaynak: ${item.sourceName}`,
    `İçerik: ${(leadText || item.summary || "").slice(0, 750)}`,
  ].join("\n");

  // 1. Cloudflare Workers AI binding (free 10k neurons/day, zero external API key)
  if (env.AI && typeof env.AI.run === "function") {
    try {
      const res = await env.AI.run("@cf/meta/llama-3.1-8b-instruct-fast", {
        messages: [
          { role: "system", content: "Yalnızca geçerli JSON döndür." },
          { role: "user", content: prompt },
        ],
        max_tokens: 120,
      });
      const txt = String(res?.response || "").trim();
      const m = txt.match(/\{[\s\S]*\}/);
      if (m) {
        const parsed = JSON.parse(m[0]);
        if (typeof parsed.important === "boolean") {
          return {
            important: parsed.important,
            headline: String(parsed.headline || "").trim().slice(0, 120),
          };
        }
      }
    } catch {
      // fall through
    }
  }

  // 2. Optional Gemini API key
  if (env.GEMINI_API_KEY) {
    try {
      const gUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash-lite:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
      const r = await fetch(gUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: "application/json", maxOutputTokens: 120 },
        }),
      });
      if (r.ok) {
        const data = await r.json();
        const txt = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
        const m = txt.match(/\{[\s\S]*\}/);
        if (m) {
          const parsed = JSON.parse(m[0]);
          if (typeof parsed.important === "boolean") {
            return {
              important: parsed.important,
              headline: String(parsed.headline || "").trim().slice(0, 120),
            };
          }
        }
      }
    } catch {
      // fall through
    }
  }

  return deterministicDeclickbait(item, leadText);
}

async function curateTopNotifications(candidates, env, getBudgetLeft, consumeBudget) {
  // Sort by editorial impact score descending
  const ranked = [...candidates].sort((a, b) => b.score - a.score);
  const picked = [];
  const usedSources = new Set();

  for (const cand of ranked) {
    if (picked.length >= 3) break;
    // Skip clearly low-value local press fillers when stronger news exists
    if (cand.score < 5 && picked.length > 0) continue;
    if (cand.score < -10) continue;
    // Prefer source diversity (at most 1 headline per source in a 3-item digest)
    if (usedSources.has(cand.item.sourceId) && ranked.length > 3) continue;

    let finalHeadline = cand.item.title;
    if (isClickbaitHeadline(cand.item.title)) {
      let leadText = cand.item.summary || "";
      if (getBudgetLeft() > 2) {
        consumeBudget();
        const fetchedLead = await fetchArticleLeadText(cand.item.link);
        if (fetchedLead) leadText = fetchedLead;
      }
      const verdict = await rewriteClickbaitWithAi(cand.item, leadText, env);
      if (!verdict.important || !verdict.headline) {
        // Clickbait had no real news value -> skip!
        continue;
      }
      finalHeadline = verdict.headline;
    }

    usedSources.add(cand.item.sourceId);
    picked.push({
      ...cand,
      displayHeadline: finalHeadline,
    });
  }

  return picked;
}

async function listSubscribers(kv) {
  const out = [];
  let cursor;
  do {
    const page = await kv.list({ prefix: "sub:", cursor, limit: 100 });
    for (const k of page.keys) {
      const raw = await kv.get(k.name);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.enabled) out.push({ kvKey: k.name, ...parsed });
      } catch {
        // ignore corrupt record
      }
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return out;
}

async function loadCronState(kv) {
  try {
    const raw = await kv.get(CRON_STATE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        batchCursor: Number(parsed.batchCursor || 0) || 0,
        bootstrappedBatches: Array.isArray(parsed.bootstrappedBatches) ? parsed.bootstrappedBatches : [],
        seenIds: Array.isArray(parsed.seenIds) ? parsed.seenIds : [],
        pendingItems: Array.isArray(parsed.pendingItems) ? parsed.pendingItems : [],
        lastCron: parsed.lastCron || null,
      };
    }
  } catch {
    // start clean
  }
  return { batchCursor: 0, bootstrappedBatches: [], seenIds: [], pendingItems: [], lastCron: null };
}

async function runScheduledPushScan(env) {
  if (!env.KUPUR_PUSH_KV) {
    console.log(JSON.stringify({ event: "cron_skip", reason: "KUPUR_PUSH_KV not bound" }));
    return;
  }

  const kv = env.KUPUR_PUSH_KV;
  const subs = await listSubscribers(kv);
  // Zero KV writes when no active subscribers exist (preserves 1,000 writes/day Free Tier quota)
  if (!subs.length) {
    console.log(JSON.stringify({ event: "cron_idle", reason: "no_subscribers" }));
    return;
  }

  let fetchCount = 0;
  // Load source catalog (edge-cached 1h)
  fetchCount++;
  const srcResp = await fetch(SOURCES_MANIFEST_URL, {
    cf: { cacheTtl: 3600, cacheEverything: true },
  });
  if (!srcResp.ok) {
    console.error(JSON.stringify({ event: "cron_error", reason: `sources.json HTTP ${srcResp.status}` }));
    return;
  }
  const catalog = await srcResp.json();
  const allSources = (catalog.sources || []).filter(
    (s) =>
      s &&
      s.enabled !== false &&
      s.url &&
      !String(s.url).includes("resmigazete.gov.tr") &&
      !(s.tab === "top" && (String(s.url).includes("news.google.com") || String(s.url).includes("bing.com")))
  );
  if (!allSources.length) return;

  const cronState = await loadCronState(kv);
  const totalBatches = Math.max(1, Math.ceil(allSources.length / MAX_FEEDS_PER_CRON_BATCH));
  const batchIdx = cronState.batchCursor % totalBatches;
  const start = batchIdx * MAX_FEEDS_PER_CRON_BATCH;
  const batchSources = allSources.slice(start, start + MAX_FEEDS_PER_CRON_BATCH);

  const bootstrappedSet = new Set(cronState.bootstrappedBatches);
  const isBatchBootstrap = !bootstrappedSet.has(batchIdx);
  const seenSet = new Set(cronState.seenIds);

  const fetchedLists = await Promise.all(
    batchSources.map(async (src) => {
      const candidates = [src.url];
      if (Array.isArray(src.fallbackUrls) && src.fallbackUrls[0]) {
        candidates.push(src.fallbackUrls[0]);
      }
      for (let i = 0; i < candidates.length; i++) {
        if (i > 0 && fetchCount >= MAX_CRON_FETCH_BUDGET) break;
        fetchCount++;
        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 5000);
          const r = await fetch(candidates[i], {
            signal: ctrl.signal,
            headers: { "User-Agent": `KupurPushBot/${WORKER_VERSION}` },
            cf: { cacheTtl: 180, cacheEverything: true },
          }).finally(() => clearTimeout(timer));
          if (!r.ok) continue;
          const txt = await r.text();
          const parsed = await parseFeedItemsLight(txt, src);
          if (parsed.length) return parsed;
        } catch {
          // try fallback if budget allows
        }
      }
      return [];
    })
  );

  const newItems = [];
  for (const list of fetchedLists) {
    for (const it of list) {
      if (!seenSet.has(it.id)) {
        seenSet.add(it.id);
        if (!isBatchBootstrap) newItems.push(it);
      }
    }
  }
  bootstrappedSet.add(batchIdx);

  let deliveries = 0;
  let deliveryErrors = 0;

  // Accumulate new items across the 3 rotating 5-minute batches so users receive ONE crisp,
  // curated, anti-clickbait digest per 15-minute cycle instead of noisy 5-minute alerts.
  const combinedPool = [...cronState.pendingItems];
  if (!isBatchBootstrap && newItems.length > 0) {
    combinedPool.push(...newItems);
  }

  const isCycleEnd = batchIdx === totalBatches - 1;
  const hasUltraBreaking =
    !isBatchBootstrap &&
    newItems.some((it) => PRIORITY_SOURCES.has(it.sourceId) && HIGH_IMPACT_RE.test(it.title) && !isClickbaitHeadline(it.title));

  let remainingPending = combinedPool.slice(-140);

  if ((isCycleEnd || hasUltraBreaking) && combinedPool.length > 0) {
    const itemsToDispatch = isCycleEnd ? combinedPool : newItems.filter((it) => PRIORITY_SOURCES.has(it.sourceId) && HIGH_IMPACT_RE.test(it.title));
    const dispatchedIds = new Set(itemsToDispatch.map((it) => it.id));

    for (const sub of subs) {
      const matched = [];
      for (const it of itemsToDispatch) {
        const hit = matchItemToSubscriber(it, sub);
        if (hit) {
          matched.push({
            topicLabel: hit.topicLabel,
            item: it,
            score: scoreNewsworthiness(it, hit.titleMatched),
          });
        }
      }
      if (!matched.length) continue;

      const curated = await curateTopNotifications(
        matched,
        env,
        () => MAX_CRON_FETCH_BUDGET - fetchCount,
        () => {
          fetchCount++;
        }
      );
      if (!curated.length) continue;

      const lead = curated[0];
      const extraCount = Math.max(0, matched.length - curated.length);
      let payload;
      if (curated.length === 1) {
        payload = {
          title: `${lead.topicLabel} · ${lead.item.sourceName}`,
          body: lead.displayHeadline,
          articleId: lead.item.id,
          topicLabel: lead.topicLabel,
          sourceName: lead.item.sourceName,
          url: lead.item.link,
          lines: [],
          extraCount,
          timestamp: lead.item.timestamp,
        };
      } else {
        const lines = curated.map((c) => `• ${c.displayHeadline} (${c.item.sourceName})`);
        payload = {
          title: `KÜPÜR · Gündemden ${curated.length} Öne Çıkan`,
          body: lead.displayHeadline,
          articleId: lead.item.id,
          topicLabel: lead.topicLabel,
          sourceName: lead.item.sourceName,
          url: lead.item.link,
          lines,
          extraCount,
          timestamp: lead.item.timestamp,
        };
      }

      try {
        fetchCount++;
        const res = await deliverPushToSubscriber(sub, payload, env);
        if (res.ok) {
          deliveries++;
        } else {
          deliveryErrors++;
          if (res.expired) {
            await kv.delete(sub.kvKey);
          }
        }
      } catch {
        deliveryErrors++;
      }
    }

    remainingPending = isCycleEnd
      ? []
      : combinedPool.filter((it) => !dispatchedIds.has(it.id)).slice(-140);
  }

  const summary = {
    ranAt: new Date().toISOString(),
    batch: `${batchIdx + 1}/${totalBatches}`,
    bootstrapped: isBatchBootstrap,
    fetchedFeeds: batchSources.length,
    newItems: newItems.length,
    pendingBuffered: remainingPending.length,
    subscribers: subs.length,
    deliveries,
    deliveryErrors,
  };

  // Single consolidated KV write per active Cron run (<= 288 writes/day, well within 1,000/day Free Tier)
  await kv.put(
    CRON_STATE_KEY,
    JSON.stringify({
      batchCursor: (batchIdx + 1) % totalBatches,
      bootstrappedBatches: Array.from(bootstrappedSet),
      seenIds: Array.from(seenSet).slice(-MAX_SEEN_IDS),
      pendingItems: remainingPending,
      lastCron: summary,
    })
  );
  console.log(JSON.stringify({ event: "cron_complete", ...summary }));
}

/* ==================== SMART ARCHIVE & ARTICLE RECOVERY ENGINE (WEB/PWA) ==================== */
const PAYWALL_OR_BLOCK_RE =
  /(subscribe to continue|already a subscriber|already have an account|create a free account|register for free|sign in to read|log in to continue|continue reading with|subscribe to unlock|unlock this article|try unlimited access|unlimited access to|digital subscription|standard digital|print \+ digital|unlock the editor.?s digest|explore more offers|become a subscriber|keep reading|read the full story|subscription required|barrier-wrapper|paywall-barrier|o-banner--marketing|ft-subscription|regwall|metered-paywall|"isAccessibleForFree"\s*:\s*(?:false|"false")|abone olarak okuyun|okumak için abone ol|üye girişi yapın|verify you are human|just a moment\.\.\.|cf-browser-verification|captcha|access denied|attention required!\s*\|\s*cloudflare|enable javascript and cookies)/i;

const BOILERPLATE_PARA_RE =
  /^(tüm hakları saklıdır|all rights reserved|çerez politikası|cookie policy|abone ol|subscribe|bizi takip edin|follow us|ilgili haberler|related articles|share this article|reklam|advertisement|try unlimited access|manage cookies|accept all cookies|already have an account|register for free|explore more offers)/i;

const TRUNCATION_TAIL_RE =
  /(?:\.\.\.|…|\[\.\.\.\]|\[…\]|\bread more\b|\bcontinue reading\b|\bdevamını oku\b|\bhaberin devamı\b)\s*[.!?»›↗]*\s*$/i;

function extractArticleFromHtml(html) {
  if (!html) return { title: "", image: "", paragraphs: [] };
  const titleMatch =
    html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeBasicEntities(titleMatch[1]).slice(0, 240) : "";

  const imgMatch =
    html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
  const image = imgMatch && /^https?:\/\//i.test(imgMatch[1]) ? decodeBasicEntities(imgMatch[1]) : "";

  let cleaned = html.replace(/<!--[\s\S]*?-->/g, " ");
  cleaned = cleaned.replace(
    /<(script|style|noscript|nav|footer|header|aside|form|svg|iframe|button|template)[^>]*>[\s\S]*?<\/\1>/gi,
    " "
  );

  // Prefer <article> or <main> container if large enough
  let scope = cleaned;
  const artM = cleaned.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
  if (artM && artM[1].length > 600) {
    scope = artM[1];
  } else {
    const mainM = cleaned.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
    if (mainM && mainM[1].length > 600) scope = mainM[1];
  }

  const paragraphs = [];
  const seen = new Set();
  const pRx = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
  let m;
  while ((m = pRx.exec(scope)) !== null && paragraphs.length < 40) {
    const txt = decodeBasicEntities(m[1]);
    if (txt.length < 42) continue;
    if (BOILERPLATE_PARA_RE.test(txt) || PAYWALL_OR_BLOCK_RE.test(txt)) continue;
    const key = txt.slice(0, 70).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    paragraphs.push(txt);
  }
  return { title, image, paragraphs };
}

function isSubstantiveArticleWorker(html, paragraphs) {
  if (!Array.isArray(paragraphs) || !paragraphs.length) return false;
  const totalChars = paragraphs.reduce((acc, p) => acc + p.length, 0);
  const last = paragraphs[paragraphs.length - 1] || "";
  if (TRUNCATION_TAIL_RE.test(last) && totalChars < 1500) return false;
  const hasPaywall = PAYWALL_OR_BLOCK_RE.test((html || "").slice(0, 140000));
  if (hasPaywall) {
    return paragraphs.length >= 6 && totalChars >= 1800;
  }
  return (paragraphs.length >= 4 && totalChars >= 900) || (paragraphs.length >= 3 && totalChars >= 1100);
}

function matchesExpectedArticle(expectedTitle, candidateTitle, paragraphs) {
  const exp = String(expectedTitle || "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ");
  const expTokens = exp.split(/\s+/).filter((w) => w.length >= 4);
  if (expTokens.length < 2) return true;
  const candText = `${candidateTitle || ""} ${(paragraphs || []).slice(0, 3).join(" ")}`
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ");
  let hits = 0;
  for (const tok of expTokens) {
    if (candText.includes(tok)) hits++;
  }
  return hits / expTokens.length >= 0.25 || hits >= 2;
}

function formatWaybackTimestamp(ts) {
  if (!ts || ts.length < 14) return "";
  return `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}T${ts.slice(8, 10)}:${ts.slice(10, 12)}:${ts.slice(12, 14)}Z`;
}

async function fetchWithTimeout(url, opts = {}, timeoutMs = 7000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function recoverArticleWorker(targetUrl, expectedTitle = "") {
  const browserHeaders = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "Accept-Language": "tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7",
    "Sec-Fetch-Dest": "document",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Site": "none",
    "Upgrade-Insecure-Requests": "1",
  };

  let partialCandidate = null;

  // Stage 1: Original Source (manual redirect verification prevents open-redirect SSRF)
  try {
    const resp = await safeFetchAllowed(
      targetUrl,
      { headers: browserHeaders, cf: { cacheTtl: 1800, cacheEverything: true } },
      7000
    );
    if (resp.ok) {
      const html = (await resp.text()).slice(0, 220000);
      const parsed = extractArticleFromHtml(html);
      const totalChars = parsed.paragraphs.reduce((acc, p) => acc + p.length, 0);
      if (isSubstantiveArticleWorker(html, parsed.paragraphs)) {
        return {
          ok: true,
          status: "full",
          sourceType: "original",
          sourceLabel: "Orijinal Kaynak",
          originalUrl: targetUrl,
          archiveUrl: "",
          archivedAt: "",
          title: parsed.title || expectedTitle,
          image: parsed.image,
          paragraphs: parsed.paragraphs,
        };
      }
      if (totalChars >= 120) {
        partialCandidate = {
          title: parsed.title || expectedTitle,
          image: parsed.image,
          paragraphs: parsed.paragraphs,
          archiveUrl: "",
          archivedAt: "",
        };
      }
    }
  } catch {
    // fall through to Stage 2
  }

  // Stage 2: Wayback Machine (Internet Archive CDX API -> newest valid 200 HTML snapshot)
  try {
    const cdxUrl =
      `https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(targetUrl)}` +
      `&output=json&filter=statuscode:200&filter=mimetype:text/html&collapse=timestamp:8&limit=5`;
    const cdxResp = await fetchWithTimeout(
      cdxUrl,
      { headers: { "User-Agent": `KupurArchiveBot/${WORKER_VERSION}` }, cf: { cacheTtl: 3600, cacheEverything: true } },
      6500
    );
    if (cdxResp.ok) {
      const rows = await cdxResp.json();
      if (Array.isArray(rows) && rows.length > 1) {
        const snapshots = rows
          .slice(1)
          .filter((r) => Array.isArray(r) && r.length >= 3)
          .sort((a, b) => String(b[1]).localeCompare(String(a[1])));

        for (const snap of snapshots.slice(0, 2)) {
          const ts = String(snap[1] || "");
          const orig = String(snap[2] || targetUrl);
          const rawUrl = `https://web.archive.org/web/${ts}id_/${orig}`;
          const viewUrl = `https://web.archive.org/web/${ts}/${orig}`;
          try {
            const wResp = await fetchWithTimeout(
              rawUrl,
              { redirect: "follow", headers: browserHeaders, cf: { cacheTtl: 21600, cacheEverything: true } },
              7500
            );
            if (!wResp.ok) continue;
            const wHtml = (await wResp.text()).slice(0, 220000);
            const parsed = extractArticleFromHtml(wHtml);
            const totalChars = parsed.paragraphs.reduce((acc, p) => acc + p.length, 0);
            if (!matchesExpectedArticle(expectedTitle, parsed.title, parsed.paragraphs)) continue;
            if (isSubstantiveArticleWorker(wHtml, parsed.paragraphs)) {
              return {
                ok: true,
                status: "full",
                sourceType: "wayback",
                sourceLabel: "Wayback Archive",
                originalUrl: targetUrl,
                archiveUrl: viewUrl,
                archivedAt: formatWaybackTimestamp(ts),
                title: parsed.title || expectedTitle,
                image: parsed.image,
                paragraphs: parsed.paragraphs,
              };
            }
            if (totalChars >= 120 && (!partialCandidate || totalChars > partialCandidate.paragraphs.reduce((a, p) => a + p.length, 0))) {
              partialCandidate = {
                title: parsed.title || expectedTitle,
                image: parsed.image,
                paragraphs: parsed.paragraphs,
                archiveUrl: viewUrl,
                archivedAt: formatWaybackTimestamp(ts),
              };
            }
          } catch {
            // try next snapshot
          }
        }
      }
    }
  } catch {
    // fall through
  }

  // Stage 5: Honest Partial / Unavailable Fallback (never bypass paywalls/CAPTCHAs)
  if (partialCandidate) {
    return {
      ok: true,
      status: "partial",
      sourceType: "partial",
      sourceLabel: "Kısmi İçerik",
      originalUrl: targetUrl,
      archiveUrl: partialCandidate.archiveUrl || "",
      archivedAt: partialCandidate.archivedAt || "",
      title: partialCandidate.title,
      image: partialCandidate.image,
      paragraphs: partialCandidate.paragraphs,
    };
  }

  return {
    ok: false,
    status: "unavailable",
    sourceType: "unavailable",
    sourceLabel: "Erişim Sağlanamadı",
    originalUrl: targetUrl,
    archiveUrl: "",
    archivedAt: "",
    title: expectedTitle,
    image: "",
    paragraphs: [],
  };
}

/* ==================== HTTP FETCH HANDLER ==================== */
export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runScheduledPushScan(env));
  },

  async fetch(request, env, ctx) {
    const origin = request.headers.get("Origin") || "";
    if (origin && !isAllowedOrigin(origin)) {
      return new Response("Forbidden origin", { status: 403 });
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    const reqUrl = new URL(request.url);
    const path = reqUrl.pathname;

    if (request.method === "GET" && path === "/health") {
      let lastCronPublic = null;
      if (env.KUPUR_PUSH_KV) {
        const st = await loadCronState(env.KUPUR_PUSH_KV);
        if (st.lastCron) {
          lastCronPublic = {
            ranAt: st.lastCron.ranAt || null,
            batch: st.lastCron.batch || null,
            newItems: Number(st.lastCron.newItems || 0),
          };
        }
      }
      return jsonResponse(request, {
        ok: true,
        service: "kupur-rss-proxy",
        version: WORKER_VERSION,
        push: {
          kvConfigured: Boolean(env.KUPUR_PUSH_KV),
          vapidConfigured: Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY),
          fcmConfigured: Boolean(env.FCM_SERVICE_ACCOUNT_JSON),
          aiConfigured: Boolean(env.AI || env.GEMINI_API_KEY),
        },
        vapidPublicKey: env.VAPID_PUBLIC_KEY || "",
        lastCron: lastCronPublic,
      });
    }

    if (request.method === "GET" && path === "/push/config") {
      return jsonResponse(request, {
        ok: true,
        kvConfigured: Boolean(env.KUPUR_PUSH_KV),
        vapidConfigured: Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY),
        fcmConfigured: Boolean(env.FCM_SERVICE_ACCOUNT_JSON),
        vapidPublicKey: env.VAPID_PUBLIC_KEY || "",
      });
    }

    if (request.method === "POST" && path === "/push/subscribe") {
      const rl = checkRateLimit(request, "push_write", 20, 60);
      if (!rl.allowed) {
        return jsonResponse(request, { ok: false, error: "Çok fazla istek, lütfen bekleyin" }, 429, { "Retry-After": String(rl.retryAfter) });
      }
      if (!env.KUPUR_PUSH_KV) {
        return jsonResponse(request, { ok: false, error: "Push KV deposu henüz yapılandırılmadı" }, 503);
      }
      const parsedBody = await readJsonLimited(request);
      if (!parsedBody.ok) {
        return jsonResponse(request, { ok: false, error: parsedBody.error }, parsedBody.status);
      }
      const body = parsedBody.data;

      const kind = body.kind === "fcm" ? "fcm" : "webpush";
      const deviceId = String(body.deviceId || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
      const deviceSecret = String(body.deviceSecret || "").trim().slice(0, 128);
      if (!deviceId) {
        return jsonResponse(request, { ok: false, error: "deviceId gerekli" }, 400);
      }
      if (kind === "fcm" && !String(body.fcmToken || "").trim()) {
        return jsonResponse(request, { ok: false, error: "fcmToken gerekli" }, 400);
      }
      if (kind === "webpush") {
        const ep = String(body.subscription?.endpoint || "");
        if (!isAllowedPushEndpoint(ep) || !body.subscription?.keys?.p256dh || !body.subscription?.keys?.auth) {
          return jsonResponse(request, { ok: false, error: "Geçersiz veya izin verilmeyen PushSubscription" }, 400);
        }
      }

      const existingRaw = await env.KUPUR_PUSH_KV.get(`sub:${deviceId}`);
      let existing = null;
      if (existingRaw) {
        try { existing = JSON.parse(existingRaw); } catch {}
      }
      const incomingHash = deviceSecret ? await sha256Hex(deviceSecret) : "";
      if (existing && existing.secretHash) {
        if (!incomingHash || incomingHash !== existing.secretHash) {
          return jsonResponse(request, { ok: false, error: "Yetkisiz abonelik güncellemesi" }, 403);
        }
      }

      const record = {
        id: deviceId,
        kind,
        secretHash: existing?.secretHash || incomingHash || "",
        endpoint: kind === "webpush" ? String(body.subscription.endpoint) : "",
        keys: kind === "webpush" ? { p256dh: String(body.subscription.keys.p256dh), auth: String(body.subscription.keys.auth) } : null,
        fcmToken: kind === "fcm" ? String(body.fcmToken).trim() : "",
        enabled: Boolean(body.enabled),
        topics: Array.isArray(body.topics) ? body.topics.slice(0, 50) : [],
        customKeywords: Array.isArray(body.customKeywords) ? body.customKeywords.slice(0, 30) : [],
        disabledSources: Array.isArray(body.disabledSources) ? body.disabledSources.slice(0, 120) : [],
        updatedAt: Date.now(),
      };
      await env.KUPUR_PUSH_KV.put(`sub:${deviceId}`, JSON.stringify(record), {
        expirationTtl: 60 * 60 * 24 * 120,
      });
      return jsonResponse(request, { ok: true, deviceId, kind, enabled: record.enabled });
    }

    if (request.method === "POST" && path === "/push/unsubscribe") {
      const rl = checkRateLimit(request, "push_write", 20, 60);
      if (!rl.allowed) {
        return jsonResponse(request, { ok: false, error: "Çok fazla istek" }, 429, { "Retry-After": String(rl.retryAfter) });
      }
      if (!env.KUPUR_PUSH_KV) {
        return jsonResponse(request, { ok: true });
      }
      const parsedBody = await readJsonLimited(request);
      if (!parsedBody.ok) {
        return jsonResponse(request, { ok: false, error: parsedBody.error }, parsedBody.status);
      }
      const body = parsedBody.data;
      const deviceId = String(body.deviceId || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
      const deviceSecret = String(body.deviceSecret || "").trim().slice(0, 128);
      if (deviceId) {
        const existingRaw = await env.KUPUR_PUSH_KV.get(`sub:${deviceId}`);
        if (existingRaw) {
          try {
            const existing = JSON.parse(existingRaw);
            if (existing.secretHash) {
              const incomingHash = deviceSecret ? await sha256Hex(deviceSecret) : "";
              if (!incomingHash || incomingHash !== existing.secretHash) {
                return jsonResponse(request, { ok: false, error: "Yetkisiz işlem" }, 403);
              }
            }
          } catch {}
          await env.KUPUR_PUSH_KV.delete(`sub:${deviceId}`);
        }
      }
      return jsonResponse(request, { ok: true });
    }

    if (request.method === "POST" && path === "/push/test") {
      const rl = checkRateLimit(request, "push_test", 5, 60);
      if (!rl.allowed) {
        return jsonResponse(request, { ok: false, error: "Test limiti aşıldı, 1 dakika sonra deneyin" }, 429, { "Retry-After": String(rl.retryAfter) });
      }
      if (!env.KUPUR_PUSH_KV) {
        return jsonResponse(request, { ok: false, error: "Push KV deposu yapılandırılmadı" }, 503);
      }
      const parsedBody = await readJsonLimited(request);
      if (!parsedBody.ok) {
        return jsonResponse(request, { ok: false, error: parsedBody.error }, parsedBody.status);
      }
      const body = parsedBody.data;
      const deviceId = String(body.deviceId || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
      const deviceSecret = String(body.deviceSecret || "").trim().slice(0, 128);
      const delaySec = Math.max(0, Math.min(10, Number(body.delaySec || 0)));
      const raw = deviceId ? await env.KUPUR_PUSH_KV.get(`sub:${deviceId}`) : null;
      if (!raw) {
        return jsonResponse(request, { ok: false, error: "Kayıtlı push aboneliği bulunamadı" }, 404);
      }
      const sub = JSON.parse(raw);
      if (sub.secretHash) {
        const incomingHash = deviceSecret ? await sha256Hex(deviceSecret) : "";
        if (!incomingHash || incomingHash !== sub.secretHash) {
          return jsonResponse(request, { ok: false, error: "Yetkisiz test isteği" }, 403);
        }
      }
      const testPayload = {
        title: "KÜPÜR · Gerçek Arka Plan Push Testi",
        body: "Sunucu bağlantısı doğrulandı! Uygulama kapalıyken seçili konularınız bu kanaldan anında ulaşacak.",
        articleId: "",
        topicLabel: "Arka Plan Testi",
        sourceName: "KÜPÜR",
        url: "https://efe-ulas.github.io/kupur/",
        timestamp: Math.floor(Date.now() / 1000),
      };

      if (delaySec > 0) {
        ctx.waitUntil(
          new Promise((resolve) => setTimeout(resolve, delaySec * 1000)).then(() =>
            deliverPushToSubscriber(sub, testPayload, env).catch(() => {})
          )
        );
        return jsonResponse(request, { ok: true, scheduledInSec: delaySec, kind: sub.kind });
      }

      const result = await deliverPushToSubscriber(sub, testPayload, env);
      return jsonResponse(request, { ok: result.ok, kind: sub.kind, status: result.status, error: result.error }, result.ok ? 200 : 502);
    }

    if (request.method === "GET" && path === "/article") {
      const rl = checkRateLimit(request, "article", 40, 60);
      if (!rl.allowed) {
        return jsonResponse(request, { ok: false, error: "Çok fazla istek" }, 429, { "Retry-After": String(rl.retryAfter) });
      }
      const target = reqUrl.searchParams.get("url") || "";
      const expectedTitle = (reqUrl.searchParams.get("title") || "").slice(0, 260);
      if (!isAllowedFeedUrl(target)) {
        return jsonResponse(request, { ok: false, error: "Forbidden or invalid article ?url=" }, 400);
      }
      const recovered = await recoverArticleWorker(target, expectedTitle);
      const maxAge = recovered.status === "full" ? 3600 : recovered.status === "partial" ? 900 : 300;
      return jsonResponse(request, recovered, 200, {
        "Cache-Control": `public, max-age=${maxAge}`,
      });
    }

    if (request.method !== "GET") {
      return new Response("Method Not Allowed", { status: 405, headers: corsHeaders(request) });
    }

    const rlProxy = checkRateLimit(request, "proxy", 180, 60);
    if (!rlProxy.allowed) {
      return new Response("Too Many Requests", {
        status: 429,
        headers: corsHeaders(request, { "Retry-After": String(rlProxy.retryAfter) }),
      });
    }

    // Strict Allowlisted RSS / Atom / Resmî Gazete Proxy: /?url=...
    const target = reqUrl.searchParams.get("url") || "";
    if (!isAllowedFeedUrl(target)) {
      return new Response("Forbidden or invalid feed ?url=", {
        status: 400,
        headers: corsHeaders(request),
      });
    }

    try {
      const upstream = await safeFetchAllowed(
        target,
        {
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            "Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.9, */*;q=0.8",
            "Accept-Language": "tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7",
          },
          cf: { cacheTtl: 300, cacheEverything: true },
        },
        9000
      );

      const body = await upstream.text();
      return new Response(body, {
        status: upstream.status,
        headers: corsHeaders(request, {
          "Content-Type": upstream.headers.get("Content-Type") || "application/xml; charset=utf-8",
          "Cache-Control": "public, max-age=300",
        }),
      });
    } catch (err) {
      return new Response(`Upstream error: ${err.message}`, {
        status: 502,
        headers: corsHeaders(request),
      });
    }
  },
};
