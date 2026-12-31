/**
 * KÜPÜR — Cloudflare Worker Edge CORS Proxy (100.000 istek/gün ücretsiz).
 * GitHub Pages Web sürümünde tüm 87 RSS kaynağının, Resmî Gazete'nin, og:image
 * kapak fotoğraflarının ve canlı Türkçe çevirilerin sıfır Actions cron maliyetiyle
 * doğrudan kullanıcının tarayıcısından çekilmesini sağlar.
 */

const ALLOWED_ORIGINS = [
  "https://efe-ulas.github.io",
  "http://localhost",
  "http://127.0.0.1",
];

function corsHeaders(request, extra = {}) {
  const origin = request.headers.get("Origin") || "";
  const allow = ALLOWED_ORIGINS.some((o) => origin.startsWith(o)) ? origin : "*";
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Max-Age": "86400",
    ...extra,
  };
}

function isSafeExternalUrl(raw) {
  if (!/^https?:\/\//i.test(raw)) return false;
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
    return true;
  } catch {
    return false;
  }
}

export default {
  async fetch(request) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }
    if (request.method !== "GET") {
      return new Response("Method Not Allowed", { status: 405, headers: corsHeaders(request) });
    }

    const reqUrl = new URL(request.url);
    const path = reqUrl.pathname;

    // Health check
    if (path === "/health") {
      return new Response(JSON.stringify({ ok: true, service: "kupur-rss-proxy" }), {
        headers: corsHeaders(request, { "Content-Type": "application/json; charset=utf-8" }),
      });
    }

    // Live Turkish translation helper: /translate?q=...&sl=auto
    if (path === "/translate") {
      const q = (reqUrl.searchParams.get("q") || "").slice(0, 1800);
      const sl = (reqUrl.searchParams.get("sl") || "auto").replace(/[^a-zA-Z-]/g, "");
      if (!q.trim()) {
        return new Response(JSON.stringify({ ok: false, error: "Empty query" }), {
          status: 400,
          headers: corsHeaders(request, { "Content-Type": "application/json" }),
        });
      }
      try {
        const gtUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sl)}&tl=tr&dt=t&q=${encodeURIComponent(q)}`;
        const up = await fetch(gtUrl, {
          headers: { "User-Agent": "Mozilla/5.0 (compatible; KupurWebReader/1.8)" },
          cf: { cacheTtl: 86400, cacheEverything: true },
        });
        const data = await up.json();
        const translated = Array.isArray(data?.[0])
          ? data[0].map((seg) => (Array.isArray(seg) ? seg[0] || "" : "")).join("").trim()
          : q;
        return new Response(JSON.stringify({ ok: true, translated }), {
          headers: corsHeaders(request, {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "public, max-age=86400",
          }),
        });
      } catch (err) {
        return new Response(JSON.stringify({ ok: false, error: err.message }), {
          status: 502,
          headers: corsHeaders(request, { "Content-Type": "application/json" }),
        });
      }
    }

    // Default RSS / Atom / HTML proxy: /?url=...
    const target = reqUrl.searchParams.get("url") || "";
    if (!isSafeExternalUrl(target)) {
      return new Response("Missing or invalid ?url=", { status: 400, headers: corsHeaders(request) });
    }

    try {
      const upstream = await fetch(target, {
        redirect: "follow",
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36 KupurReader/1.8",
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
