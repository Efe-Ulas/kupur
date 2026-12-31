/**
 * KÜPÜR — Opsiyonel Ücretsiz Cloudflare Worker RSS CORS Proxy (100.000 istek/gün ücretsiz).
 * GitHub Actions cron olmadan Web (GitHub Pages) sürümünde CORS engelli 71 kaynağın
 * tamamının doğrudan tarayıcıdan canlı çekilmesini sağlar.
 *
 * Kurulum (30 saniye):
 * 1. dash.cloudflare.com -> Workers & Pages -> Create Worker -> bu kodu yapıştırıp Deploy edin.
 * 2. Elde ettiğiniz URL'yi (örn. https://kupur-rss.kullanici.workers.dev) public/js/app.js içindeki
 *    WEB_RSS_PROXY sabitinde veya KÜPÜR Web ayarlarında tanımlayın.
 */

const ALLOWED_ORIGINS = [
  "https://efe-ulas.github.io",
  "http://localhost",
  "http://127.0.0.1",
];

export default {
  async fetch(request) {
    const origin = request.headers.get("Origin") || "";
    const allowedOrigin = ALLOWED_ORIGINS.some((o) => origin.startsWith(o)) ? origin : "*";

    if (request.method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": allowedOrigin,
          "Access-Control-Allow-Methods": "GET, OPTIONS",
          "Access-Control-Max-Age": "86400",
        },
      });
    }

    const reqUrl = new URL(request.url);
    const target = reqUrl.searchParams.get("url") || "";
    if (!/^https?:\/\//i.test(target)) {
      return new Response("Missing or invalid ?url=", { status: 400 });
    }

    try {
      const targetUrl = new URL(target);
      // Block private/loopback IPs (SSRF protection)
      if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.|\[::1\])/i.test(targetUrl.hostname)) {
        return new Response("Forbidden host", { status: 403 });
      }

      const upstream = await fetch(target, {
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; KupurWebReader/1.8)",
          "Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
        },
        cf: { cacheTtl: 300, cacheEverything: true },
      });

      const body = await upstream.text();
      return new Response(body, {
        status: upstream.status,
        headers: {
          "Content-Type": upstream.headers.get("Content-Type") || "application/xml; charset=utf-8",
          "Access-Control-Allow-Origin": allowedOrigin,
          "Cache-Control": "public, max-age=300",
        },
      });
    } catch (err) {
      return new Response(`Upstream error: ${err.message}`, {
        status: 502,
        headers: { "Access-Control-Allow-Origin": allowedOrigin },
      });
    }
  },
};
