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

const WORKER_VERSION = "1.9.1";
const SOURCES_MANIFEST_URL =
  "https://raw.githubusercontent.com/Efe-Ulas/kupur/main/sources.json";
const MAX_FEEDS_PER_CRON_BATCH = 28;
const MAX_CRON_FETCH_BUDGET = 42;
const MAX_SEEN_IDS = 2500;
const CRON_STATE_KEY = "state:cron";

const ALLOWED_ORIGINS = new Set([
  "https://efe-ulas.github.io",
  "https://appassets.androidplatform.net",
]);

const ALLOWED_FEED_HOSTS = new Set([
  "anayurtgazetesi.com", "artigercek.com", "ayrintidergi.com.tr", "bianet.org",
  "birartibir.org", "disk.org.tr", "feeds.bbci.co.uk", "feeds.feedburner.com",
  "gazeteoksijen.com", "haber.sol.org.tr", "halktv.com.tr", "ilketv.com.tr",
  "jacobin.com", "kaosgl.org", "kesk.org.tr", "kisadalga.net", "marksist.org",
  "medyascope.tv", "monthlyreview.org", "news.google.com", "novaramedia.com",
  "ozgurlukcugenclik.org", "pirha.org", "rss.dw.com", "rss.nytimes.com",
  "sendika.org", "t24.com.tr", "toplumsalozgurluk.org", "tr.euronews.com",
  "tribunemag.co.uk", "uidder.org", "umutsen.org", "2eylul.com.tr",
  "5harfliler.com", "5ocakgazetesi.com", "aa.com.tr", "aljazeera.com",
  "antakyagazetesi.com", "antalyakorfez.com", "asigazetesi.com",
  "bagimsizkocaeli.com.tr", "birgun.net", "canakkalekalem.com",
  "cumhuriyet.com.tr", "democracynow.org", "deniziscileri.com",
  "dersimgazetesi.net", "diken.com.tr", "dokuzeylul.com", "economist.com",
  "egedesonsoz.com", "elyazmalari.com", "evrensel.net", "france24.com",
  "ft.com", "iklimhaber.org", "imecegazetesi.com", "izgazete.net",
  "kadinisci.org", "kentyasam.com", "kocaelikoz.com", "krttv.com.tr",
  "kucuksaat.com", "kuzeyekspres.com.tr", "mersintimes.com",
  "mordayanisma.org", "muglagazetesi.com.tr", "ntv.com.tr",
  "polenekoloji.org", "resmigazete.gov.tr", "seskocaeli.com", "sozcu.com.tr",
  "tele1.com.tr", "telgraf.net", "theguardian.com", "tigrishaber.com",
  "yolerenleri.org", "youtube.com", "yeniyasamgazetesi9.com", "yesilgazete.org",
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
    ...extra,
  };
  if (origin && isAllowedOrigin(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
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
    return ALLOWED_FEED_HOSTS.has(h) || ALLOWED_FEED_HOSTS.has(bare);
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
  if (!endpoint.startsWith("https://") || !p256dh || !auth) {
    return { ok: false, status: 400, error: "Invalid web push subscription" };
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

function matchItemToSubscriber(item, sub) {
  if (!sub.enabled) return "";
  const disabled = new Set(Array.isArray(sub.disabledSources) ? sub.disabledSources : []);
  if (disabled.has(item.sourceId)) return "";

  const hay = `${item.title || ""} ${item.summary || ""} ${item.sourceName || ""}`.toLocaleLowerCase("tr-TR");
  for (const t of Array.isArray(sub.topics) ? sub.topics : []) {
    if (t.id === "top-alanlar" && item.tab === "top") return t.label || "TÖP & Alanlar";
    for (const kw of Array.isArray(t.keywords) ? t.keywords : []) {
      if (kwMatches(hay, kw)) return t.label || t.id;
    }
  }
  for (const ck of Array.isArray(sub.customKeywords) ? sub.customKeywords : []) {
    const clean = String(ck || "").trim();
    if (clean.length >= 2 && kwMatches(hay, clean)) return `#${clean}`;
  }
  return "";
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
        lastCron: parsed.lastCron || null,
      };
    }
  } catch {
    // start clean
  }
  return { batchCursor: 0, bootstrappedBatches: [], seenIds: [], lastCron: null };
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
    (s) => s && s.enabled !== false && s.url && !String(s.url).includes("resmigazete.gov.tr")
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

  if (!isBatchBootstrap && newItems.length > 0) {
    for (const sub of subs) {
      const matched = [];
      for (const it of newItems) {
        const topicLabel = matchItemToSubscriber(it, sub);
        if (topicLabel) matched.push({ topicLabel, item: it });
      }
      if (!matched.length) continue;

      const payload =
        matched.length === 1
          ? {
              title: `${matched[0].topicLabel} · ${matched[0].item.sourceName}`,
              body: matched[0].item.title,
              articleId: matched[0].item.id,
              topicLabel: matched[0].topicLabel,
              sourceName: matched[0].item.sourceName,
              url: matched[0].item.link,
              timestamp: matched[0].item.timestamp,
            }
          : {
              title: `KÜPÜR · ${matched.length} yeni konu haberi`,
              body: `${matched[0].topicLabel}: ${matched[0].item.title} (+${matched.length - 1} haber daha)`,
              articleId: matched[0].item.id,
              topicLabel: matched[0].topicLabel,
              sourceName: matched[0].item.sourceName,
              url: matched[0].item.link,
              timestamp: matched[0].item.timestamp,
            };

      try {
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
  }

  const summary = {
    ranAt: new Date().toISOString(),
    batch: `${batchIdx + 1}/${totalBatches}`,
    bootstrapped: isBatchBootstrap,
    fetchedFeeds: batchSources.length,
    newItems: newItems.length,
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
      lastCron: summary,
    })
  );
  console.log(JSON.stringify({ event: "cron_complete", ...summary }));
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
      let lastCron = null;
      if (env.KUPUR_PUSH_KV) {
        const st = await loadCronState(env.KUPUR_PUSH_KV);
        lastCron = st.lastCron;
      }
      return jsonResponse(request, {
        ok: true,
        service: "kupur-rss-proxy",
        version: WORKER_VERSION,
        push: {
          kvConfigured: Boolean(env.KUPUR_PUSH_KV),
          vapidConfigured: Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY),
          fcmConfigured: Boolean(env.FCM_SERVICE_ACCOUNT_JSON),
        },
        vapidPublicKey: env.VAPID_PUBLIC_KEY || "",
        lastCron,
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
      if (!env.KUPUR_PUSH_KV) {
        return jsonResponse(request, { ok: false, error: "Push KV deposu henüz yapılandırılmadı" }, 503);
      }
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse(request, { ok: false, error: "Geçersiz JSON" }, 400);
      }

      const kind = body.kind === "fcm" ? "fcm" : "webpush";
      const deviceId = String(body.deviceId || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
      if (!deviceId) {
        return jsonResponse(request, { ok: false, error: "deviceId gerekli" }, 400);
      }
      if (kind === "fcm" && !String(body.fcmToken || "").trim()) {
        return jsonResponse(request, { ok: false, error: "fcmToken gerekli" }, 400);
      }
      if (kind === "webpush" && (!body.subscription?.endpoint || !body.subscription?.keys?.p256dh || !body.subscription?.keys?.auth)) {
        return jsonResponse(request, { ok: false, error: "Geçersiz PushSubscription" }, 400);
      }

      const record = {
        id: deviceId,
        kind,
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
      if (!env.KUPUR_PUSH_KV) {
        return jsonResponse(request, { ok: true });
      }
      try {
        const body = await request.json();
        const deviceId = String(body.deviceId || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
        if (deviceId) await env.KUPUR_PUSH_KV.delete(`sub:${deviceId}`);
      } catch {
        // ignore
      }
      return jsonResponse(request, { ok: true });
    }

    if (request.method === "POST" && path === "/push/test") {
      if (!env.KUPUR_PUSH_KV) {
        return jsonResponse(request, { ok: false, error: "Push KV deposu yapılandırılmadı" }, 503);
      }
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse(request, { ok: false, error: "Geçersiz JSON" }, 400);
      }
      const deviceId = String(body.deviceId || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
      const delaySec = Math.max(0, Math.min(10, Number(body.delaySec || 0)));
      const raw = deviceId ? await env.KUPUR_PUSH_KV.get(`sub:${deviceId}`) : null;
      if (!raw) {
        return jsonResponse(request, { ok: false, error: "Kayıtlı push aboneliği bulunamadı" }, 404);
      }
      const sub = JSON.parse(raw);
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

    if (request.method !== "GET") {
      return new Response("Method Not Allowed", { status: 405, headers: corsHeaders(request) });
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
      const upstream = await fetch(target, {
        redirect: "follow",
        headers: {
          "User-Agent": `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36 KupurReader/${WORKER_VERSION}`,
          "Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.9, */*;q=0.8",
          "Accept-Language": "tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7",
        },
        cf: { cacheTtl: 300, cacheEverything: true },
      });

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
