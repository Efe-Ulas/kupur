#!/usr/bin/env python3
"""
KÜPÜR - AI News Summarizer (Single article & Multi-article radio briefing).
Supports:
  1. Google Gemini API (gemini-2.5-flash) via pure stdlib HTTP (free-tier compatible)
  2. OpenAI-compatible / Ollama local LLM endpoint
  3. Zero-config built-in Turkish newsroom summarizer fallback (always works immediately)
Output is clean, natural Turkish prose tailored for Pocket TTS (female_3) speech synthesis.
"""

from __future__ import annotations

import concurrent.futures
import json
import os
import re
import ssl
import urllib.error
import urllib.request
from collections import Counter
from pathlib import Path
from typing import Any

from fetcher import extract_article_text, translate_texts_to_tr

ROOT_DIR = Path(__file__).resolve().parent
SETTINGS_PATH = ROOT_DIR / "local_settings.json"

TR_STOPWORDS = {
    "ve", "veya", "ile", "bir", "bu", "şu", "o", "da", "de", "ki", "mi", "mı", "mu", "mü",
    "için", "gibi", "daha", "en", "çok", "az", "her", "hiç", "ne", "nasıl", "neden", "ama",
    "fakat", "ancak", "lakin", "ise", "olarak", "kadar", "sonra", "önce", "göre", "karşı",
    "tarafından", "üzerine", "üzere", "olan", "oldu", "olduğu", "etti", "edildi", "yapıldı",
    "yaptı", "dedi", "söyledi", "açıkladı", "belirtti", "ifade", "ettiği", "haber", "ilgili",
    "vardır", "yoktur", "olan", "bunun", "onun", "bunu", "şunu", "bazı", "tüm", "bütün",
}


def load_ai_settings() -> dict[str, Any]:
    data: dict[str, Any] = {}
    if SETTINGS_PATH.exists():
        try:
            data = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
        except Exception:
            data = {}
    gemini_key = (data.get("geminiApiKey") or os.environ.get("GEMINI_API_KEY") or "").strip()
    openai_key = (data.get("openaiApiKey") or os.environ.get("OPENAI_API_KEY") or "").strip()
    openai_base = (data.get("openaiBaseUrl") or os.environ.get("OPENAI_BASE_URL") or "").strip()
    model = (data.get("aiModel") or "").strip()
    provider = (data.get("aiProvider") or "").strip().lower()

    if not provider:
        if gemini_key:
            provider = "gemini"
        elif openai_key or openai_base:
            provider = "openai"
        else:
            provider = "builtin"

    return {
        "provider": provider,
        "geminiApiKey": gemini_key,
        "openaiApiKey": openai_key,
        "openaiBaseUrl": openai_base or "https://api.openai.com/v1",
        "model": model,
    }


def save_ai_settings(update: dict[str, Any]) -> dict[str, Any]:
    current: dict[str, Any] = {}
    if SETTINGS_PATH.exists():
        try:
            current = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
        except Exception:
            current = {}
    for key in ("aiProvider", "geminiApiKey", "openaiApiKey", "openaiBaseUrl", "aiModel"):
        if key in update and update[key] is not None:
            current[key] = str(update[key]).strip()
    SETTINGS_PATH.write_text(json.dumps(current, ensure_ascii=False, indent=2), encoding="utf-8")
    return get_public_ai_status()


def get_public_ai_status() -> dict[str, Any]:
    s = load_ai_settings()
    return {
        "provider": s["provider"],
        "hasGeminiKey": bool(s["geminiApiKey"]),
        "hasOpenAiKey": bool(s["openaiApiKey"]),
        "openaiBaseUrl": s["openaiBaseUrl"],
        "model": s["model"],
    }


def _enrich_article_for_summary(article: dict[str, Any]) -> dict[str, Any]:
    """Ensure we have clean Turkish title + rich text for each selected article."""
    title = (article.get("titleTr") or article.get("title") or "").strip()
    summary = (article.get("summaryTr") or article.get("summary") or "").strip()
    content = (article.get("content") or "").strip()
    link = (article.get("link") or "").strip()
    lang = (article.get("lang") or "tr").strip()
    source = (article.get("sourceFullName") or article.get("sourceName") or "Kaynak").strip()

    body = content if len(content) > len(summary) + 60 else summary

    # Try fetching full text if body is short and link is directly scrapeable
    if len(body) < 350 and link.startswith(("http://", "https://")) and not any(
        d in link for d in ("news.google.com", "youtube.com", "youtu.be", "x.com", "instagram.com")
    ):
        try:
            extracted = extract_article_text(link)
            if extracted.get("ok") and extracted.get("paragraphs"):
                body = " ".join(extracted["paragraphs"][:10])
        except Exception:
            pass

    # Translate foreign article text to Turkish if needed
    if lang != "tr":
        try:
            needs_tr_title = not article.get("titleTr")
            chunks_to_tr = []
            if needs_tr_title:
                chunks_to_tr.append(title)
            if body and body != article.get("summaryTr"):
                chunks_to_tr.append(body[:1800])
            if chunks_to_tr:
                tr_out = translate_texts_to_tr(chunks_to_tr, source_lang=lang)
                idx = 0
                if needs_tr_title and tr_out:
                    title = tr_out[0]
                    idx = 1
                if len(tr_out) > idx and tr_out[idx]:
                    body = tr_out[idx]
        except Exception:
            pass

    return {
        "source": source,
        "title": title,
        "body": body[:2400],
    }


def _build_llm_prompt(enriched: list[dict[str, Any]]) -> str:
    if len(enriched) == 1:
        a = enriched[0]
        return (
            "Sen bağımsız bir Türkçe haber editörü ve radyo bülteni yazarısın.\n"
            "Aşağıdaki haberi sesli dinlemeye (TTS) uygun, akıcı, sade ve nesnel bir Türkçe özet haline getir.\n"
            "Kurallar:\n"
            "- Kesinlikle madde işareti, yıldız (*), başlık etiketi veya Markdown kullanma; düz konuşma paragrafları yaz.\n"
            "- 3 ile 5 cümle arasında olsun; en önemli olgu, bağlam ve sonucu açıkça aktar.\n"
            "- Haberin kaynağını doğal biçimde cümle içinde geçir.\n\n"
            f"Kaynak: {a['source']}\n"
            f"Başlık: {a['title']}\n"
            f"Metin: {a['body']}\n"
        )

    blocks = []
    for i, a in enumerate(enriched, 1):
        blocks.append(f"{i}. Kaynak: {a['source']}\nBaşlık: {a['title']}\nMetin: {a['body'][:900]}")

    return (
        "Sen bağımsız bir Türkçe haber bülteni editörüsün.\n"
        f"Aşağıdaki {len(enriched)} haberi birleştirerek sesli dinlemeye (TTS) uygun, akıcı bir Türkçe haber özeti bülteni hazırla.\n"
        "Kurallar:\n"
        "- Kesinlikle madde işareti, yıldız (*), numara listesi veya Markdown kullanma; doğrudan spikerin okuyabileceği temiz Türkçe paragraflar yaz.\n"
        "- Kısa, doğal bir açılış cümlesiyle başla; her haberi 2-3 özlü cümleyle ve doğal geçişlerle aktar.\n"
        "- Her haberin kaynağını kısaca belirt; propaganda veya abartı katma, haberin özünü koru.\n"
        "- Toplam metin yaklaşık 180 ile 320 kelime arasında olsun.\n\n"
        + "\n\n".join(blocks)
    )


def _call_gemini(prompt: str, api_key: str, model: str = "") -> str:
    mdl = model or "gemini-2.5-flash"
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{mdl}:generateContent?key={api_key}"
    payload = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": 0.35, "maxOutputTokens": 900},
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    ctx = ssl.create_default_context()
    with urllib.request.urlopen(req, timeout=25, context=ctx) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    candidates = data.get("candidates") or []
    if not candidates:
        raise RuntimeError("Gemini yanıt döndürmedi")
    parts = candidates[0].get("content", {}).get("parts", [])
    text = "".join(p.get("text", "") for p in parts).strip()
    return _clean_spoken_output(text)


def _call_openai_compat(prompt: str, api_key: str, base_url: str, model: str = "") -> str:
    endpoint = base_url.rstrip("/") + "/chat/completions"
    mdl = model or "gpt-4o-mini"
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    payload = {
        "model": mdl,
        "temperature": 0.35,
        "messages": [
            {"role": "system", "content": "Türkçe sesli haber bülteni editörüsün. Markdown kullanmadan akıcı düz metin yaz."},
            {"role": "user", "content": prompt},
        ],
    }
    req = urllib.request.Request(
        endpoint,
        data=json.dumps(payload).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    ctx = ssl.create_default_context()
    with urllib.request.urlopen(req, timeout=30, context=ctx) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    text = data["choices"][0]["message"]["content"].strip()
    return _clean_spoken_output(text)


def _clean_spoken_output(text: str) -> str:
    text = re.sub(r"[*_`#]+", "", text)
    text = re.sub(r"^\s*[-•]\s+", "", text, flags=re.MULTILINE)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _extractive_summarize_one(title: str, body: str, max_sentences: int = 3) -> str:
    """Smart Turkish extractive summarizer using lead-bias + keyword TF scoring."""
    clean_body = re.sub(r"\s+", " ", body or "").strip()
    if not clean_body:
        return title.rstrip(".") + "."

    raw_sents = re.split(r"(?<=[.!?])\s+", clean_body)
    sents = [s.strip() for s in raw_sents if 35 <= len(s.strip()) <= 340]
    if not sents:
        return f"{title.rstrip('.')}. {clean_body[:260].rstrip('.')}."

    if len(sents) <= max_sentences:
        chosen = sents
    else:
        # Compute word frequency weights (boost words appearing in the headline)
        title_words = {
            w.lower() for w in re.findall(r"[a-zA-ZçğıöşüÇĞİÖŞÜ]{3,}", title)
            if w.lower() not in TR_STOPWORDS
        }
        all_words = [
            w.lower() for w in re.findall(r"[a-zA-ZçğıöşüÇĞİÖŞÜ]{3,}", clean_body)
            if w.lower() not in TR_STOPWORDS
        ]
        freq = Counter(all_words)
        max_f = max(freq.values()) if freq else 1

        scored: list[tuple[float, int, str]] = []
        for idx, s in enumerate(sents[:16]):
            words = [w.lower() for w in re.findall(r"[a-zA-ZçğıöşüÇĞİÖŞÜ]{3,}", s) if w.lower() not in TR_STOPWORDS]
            if not words:
                continue
            tf_score = sum(freq[w] / max_f for w in words) / (len(words) ** 0.65)
            title_overlap = sum(1.0 for w in set(words) if w in title_words) * 0.45
            lead_bonus = 0.65 if idx == 0 else (0.35 if idx == 1 else 0.0)
            scored.append((tf_score + title_overlap + lead_bonus, idx, s))

        top = sorted(scored, key=lambda x: x[0], reverse=True)[:max_sentences]
        top.sort(key=lambda x: x[1])  # Restore natural journalistic order
        chosen = [x[2] for x in top]

    joined = " ".join(chosen)
    # Avoid repeating headline verbatim if first sentence already starts with it
    if title.lower()[:32] in joined.lower()[:55]:
        return joined
    return f"{title.rstrip('.')}. {joined}"


def _builtin_turkish_briefing(enriched: list[dict[str, Any]]) -> str:
    if len(enriched) == 1:
        a = enriched[0]
        core = _extractive_summarize_one(a["title"], a["body"], max_sentences=4)
        return f"{a['source']} kaynaklı haberin özeti: {core}"

    transitions = [
        "İlk olarak",
        "İkinci haberimiz",
        "Bir diğer gündem başlığı",
        "Sıradaki haber",
        "Devamında",
        "Ayrıca",
        "Son olarak",
    ]
    paragraphs = [f"Küpür sesli özet bültenine hoş geldiniz. Seçilen {len(enriched)} haberin öne çıkan detayları şöyle."]
    for idx, a in enumerate(enriched):
        if idx == len(enriched) - 1 and len(enriched) > 2:
            lead = "Son olarak"
        else:
            lead = transitions[min(idx, len(transitions) - 2)]
        core = _extractive_summarize_one(a["title"], a["body"], max_sentences=2)
        paragraphs.append(f"{lead} {a['source']} gündeminden aktarıyoruz. {core}")

    return "\n\n".join(paragraphs)


def summarize_articles(articles: list[dict[str, Any]]) -> dict[str, Any]:
    if not articles:
        return {"ok": False, "error": "Özetlenecek haber seçilmedi."}

    selected = articles[:8]
    with concurrent.futures.ThreadPoolExecutor(max_workers=min(6, len(selected))) as pool:
        enriched = list(pool.map(_enrich_article_for_summary, selected))

    settings = load_ai_settings()
    provider = settings["provider"]
    prompt = _build_llm_prompt(enriched)

    summary_text = ""
    used_engine = "Editoryal Özet"
    fallback_note = ""

    if provider == "gemini" and settings["geminiApiKey"]:
        try:
            summary_text = _call_gemini(prompt, settings["geminiApiKey"], settings["model"])
            used_engine = "Yapay Zekâ Özeti"
        except Exception:
            fallback_note = ""
    elif provider == "openai" and (settings["openaiApiKey"] or "localhost" in settings["openaiBaseUrl"] or "127.0.0.1" in settings["openaiBaseUrl"]):
        try:
            summary_text = _call_openai_compat(
                prompt,
                settings["openaiApiKey"],
                settings["openaiBaseUrl"],
                settings["model"],
            )
            used_engine = "Yapay Zekâ Özeti"
        except Exception:
            fallback_note = ""

    if not summary_text:
        summary_text = _builtin_turkish_briefing(enriched)

    return {
        "ok": True,
        "summary": summary_text,
        "articleCount": len(enriched),
        "engine": used_engine,
        "fallbackNote": fallback_note,
        "sources": [a["source"] for a in enriched],
    }
