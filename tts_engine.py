#!/usr/bin/env python3
"""
KÜPÜR - Fast Progressive Multi-Language Speech Engine.
- Turkish (tr): Pocket TTS Turkish (female_3) with 4-thread CPU acceleration,
  pre-warmed voice state on startup, and progressive chunked playback (~2-3s start).
- English (en): Studio-quality natural English neural voice (edge-tts en-GB-SoniaNeural, ~0.5s start).
Supports full-length articles (up to 25,000 chars) with instant cancel on Stop.
"""

from __future__ import annotations

import asyncio
import hashlib
import os
import re
import threading
import time
import uuid
import wave
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent
AUDIO_CACHE_DIR = ROOT_DIR / ".cache_audio"

DEFAULT_VOICE = "female_3"
DEFAULT_EMOTION = "sakin"
DEFAULT_EN_VOICE = "en-GB-SoniaNeural"

_MODEL_LOCK = threading.Lock()
_SYNTH_LOCK = threading.Lock()
_SESSIONS_LOCK = threading.Lock()

_TTS_MODEL: Any = None
_LOAD_ERROR: str = ""
_LOADING: bool = False


@dataclass
class SpeechSession:
    session_id: str
    lang: str
    voice: str
    emotion: str
    chunks: list[tuple[str, float]]  # (chunk_text, pause_after_sec)
    mime: str
    ext: str
    ready_paths: dict[int, Path] = field(default_factory=dict)
    events: dict[int, threading.Event] = field(default_factory=dict)
    errors: dict[int, str] = field(default_factory=dict)
    cancelled: threading.Event = field(default_factory=threading.Event)
    created_at: float = field(default_factory=time.time)


_SESSIONS: dict[str, SpeechSession] = {}


def is_pocket_tts_installed() -> bool:
    try:
        import pocket_tts_turkish  # noqa: F401
        return True
    except Exception:
        return False


def get_tts_status() -> dict[str, Any]:
    return {
        "installed": is_pocket_tts_installed(),
        "loaded": _TTS_MODEL is not None,
        "loading": _LOADING,
        "voice": DEFAULT_VOICE,
        "emotion": DEFAULT_EMOTION,
        "error": _LOAD_ERROR,
    }


def _resolve_unicode_path(filename: str) -> Path | None:
    p = Path(filename)
    if p.exists():
        return p
    for enc in ("cp1254", "cp1252", "latin-1"):
        try:
            fixed = Path(filename.encode(enc).decode("utf-8"))
            if fixed.exists():
                return fixed
        except Exception:
            continue
    return None


def _patch_sentencepiece_unicode_paths() -> None:
    """Fix SentencePiece C++ ANSI path failure & cp1254 YAML mojibake on Turkish Windows paths."""
    try:
        import sentencepiece

        if getattr(sentencepiece.SentencePieceProcessor, "_kupur_unicode_patched", False):
            return
        orig_load = sentencepiece.SentencePieceProcessor.LoadFromFile

        def _unicode_safe_load(self: Any, filename: str) -> Any:
            p = _resolve_unicode_path(str(filename))
            if p is not None:
                return self.LoadFromSerializedProto(p.read_bytes())
            return orig_load(self, filename)

        sentencepiece.SentencePieceProcessor.LoadFromFile = _unicode_safe_load
        sentencepiece.SentencePieceProcessor._kupur_unicode_patched = True
    except Exception:
        pass


def load_tts_model() -> Any:
    global _TTS_MODEL, _LOAD_ERROR, _LOADING
    if _TTS_MODEL is not None:
        return _TTS_MODEL
    with _MODEL_LOCK:
        if _TTS_MODEL is not None:
            return _TTS_MODEL
        _LOADING = True
        _LOAD_ERROR = ""
        try:
            import torch

            _patch_sentencepiece_unicode_paths()
            from pocket_tts_turkish import TurkishTTS

            print("[kupur-tts] Pocket TTS Turkish modeli yukleniyor (female_3)...")
            model = TurkishTTS.from_pretrained()

            # Override pocket_tts internal single-thread lock for faster CPU inference
            optimal_threads = min(4, max(2, (os.cpu_count() or 4) // 2))
            try:
                torch.set_num_threads(optimal_threads)
            except Exception:
                pass

            # Pre-warm female_3 voice state so first click starts immediately
            try:
                _ = model.generate("Merhaba.", voice=DEFAULT_VOICE, emotion=DEFAULT_EMOTION)
            except Exception:
                pass

            _TTS_MODEL = model
            print(f"[kupur-tts] Pocket TTS Turkish hazir (threads={optimal_threads}).")
            return _TTS_MODEL
        except Exception as exc:
            _LOAD_ERROR = f"{type(exc).__name__}: {exc}"
            raise
        finally:
            _LOADING = False


def preload_in_background() -> None:
    if not is_pocket_tts_installed():
        return

    def _worker() -> None:
        try:
            load_tts_model()
        except Exception as exc:
            print(f"[kupur-tts] On yukleme uyarisi: {exc}")

    threading.Thread(target=_worker, daemon=True).start()


_TR_LETTER_NAMES: dict[str, str] = {
    "A": "A", "B": "Be", "C": "Ce", "Ç": "Çe", "D": "De", "E": "E",
    "F": "Fe", "G": "Ge", "Ğ": "Yumuşak Ge", "H": "He", "I": "I", "İ": "İ",
    "J": "Je", "K": "Ka", "L": "Le", "M": "Me", "N": "Ne", "O": "O",
    "Ö": "Ö", "P": "Pe", "R": "Re", "S": "Se", "Ş": "Şe", "T": "Te",
    "U": "U", "Ü": "Ü", "V": "Ve", "W": "Ve", "X": "İks", "Y": "Ye", "Z": "Ze",
}

# News acronyms & initialisms: letter-by-letter vs Turkish word-like pronunciation
_TR_ACRONYM_MAP: dict[str, str] = {
    # Letter-by-letter political, institutional & media acronyms
    "ABD": "A Be De",
    "AB": "A Be",
    "BM": "Be Me",
    "TBMM": "Te Be Me Me",
    "AYM": "A Ye Me",
    "AİHM": "A İ He Me",
    "CHP": "Ce He Pe",
    "AKP": "A Ke Pe",
    "MHP": "Me He Pe",
    "HDP": "He De Pe",
    "TTB": "Te Te Be",
    "TMMOB": "Te Me Me O Be",
    "SGK": "Se Ge Ka",
    "KYK": "Ka Ye Ka",
    "KHK": "Ka He Ka",
    "İBB": "İ Be Be",
    "ABB": "A Be Be",
    "TSK": "Te Se Ka",
    "SSCB": "Se Se Ce Be",
    "AA": "Anadolu Ajansı",
    "TRT": "Te Re Te",
    "KRT": "Ka Re Te",
    "NTV": "Ne Te Ve",
    "TV": "Te Ve",
    "BBC": "Bi Bi Si",
    "CNN": "Si En En",
    "DW": "Doyçe Vele",
    "FT": "Faynenşıl Tayms",
    "NYT": "Niv York Tayms",
    "CIA": "Si Ay Ey",
    "FBI": "Ef Bi Ay",
    "IMF": "İ Me Fe",
    "IDF": "İ De Fe",
    "WHO": "Dünya Sağlık Örgütü",
    "UN": "Birleşmiş Milletler",
    "EU": "Avrupa Birliği",
    "UK": "Birleşik Krallık",
    "USA": "A Be De",
    "US": "A Be De",
    "SDG": "Se De Ge",
    "PKK": "Pe Ka Ka",
    "YPG": "Ye Pe Ge",
    "STK": "Se Te Ka",
    "LGBTİ": "Le Ge Be Te İ",
    "LGBT": "Le Ge Be Te",
    "KDV": "Ka De Ve",
    "ÖTV": "Ö Te Ve",
    "MTV": "Me Te Ve",
    "BDDK": "Be De De Ka",
    "SPK": "Se Pe Ka",
    "EPDK": "E Pe De Ka",
    "TMSF": "Te Me Se Fe",
    "TCMB": "Merkez Bankası",
    "YKS": "Ye Ka Se",
    "KPSS": "Ka Pe Se Se",
    "LGS": "Le Ge Se",
    "MHRS": "Me He Re Se",
    "TFF": "Te Fe Fe",
    "ÖSYM": "Ö Se Ye Me",
    "YSK": "Ye Se Ka",
    "HSK": "He Se Ka",
    "MGK": "Me Ge Ka",
    "BTK": "Be Te Ka",
    "TCDD": "Te Ce De De",
    "İETT": "İ E Te Te",
    "AI": "Ey Ay",
    "CEO": "Si İ O",
    "TL": "Türk lirası",
    "USD": "dolar",
    "EUR": "avro",
    "GBP": "sterlin",
    # Pronounced as Turkish words (converting ALL-CAPS -> Title prevents letter mangling)
    "TÖP": "Töp",
    "TİP": "Tip",
    "DEM": "Dem",
    "NATO": "Nato",
    "DİSK": "Disk",
    "KESK": "Kesk",
    "RTÜK": "Rütük",
    "TÜİK": "Tüik",
    "AFAD": "Afad",
    "MİT": "Mit",
    "MEB": "Meb",
    "YÖK": "Yök",
    "OHAL": "Ohal",
    "İHA": "İha",
    "SİHA": "Siha",
    "ÇEDES": "Çedes",
    "MESEM": "Mesem",
    "İSİG": "İsig",
    "HES": "Hes",
    "BRICS": "Briks",
    "OPEC": "Opek",
    "UNESCO": "Unesko",
    "UNICEF": "Unisef",
    "UEFA": "Uefa",
    "FIFA": "Fifa",
    "UNRWA": "Unrva",
    "HAMAS": "Hamas",
    "IŞİD": "Işid",
    "DEAŞ": "Deaş",
    "BIST": "Bist",
}

_TR_FOREIGN_PHONETIC: list[tuple[str, str]] = [
    (r"\bU\.S\.A\.?", "A Be De"),
    (r"\bU\.S\.", "A Be De"),
    (r"\bCOVID-?19\b", "Kovid on dokuz"),
    (r"\bG20\b", "Ge yirmi"),
    (r"\bG7\b", "Ge yedi"),
    (r"\bFinancial Times\b", "Faynenşıl Tayms"),
    (r"\bNew York Times\b", "Niv York Tayms"),
    (r"\bNew York\b", "Niv York"),
    (r"\bWhite House\b", "Vayt Haus"),
    (r"\bWall Street\b", "Vol Strit"),
    (r"\bXi Jinping\b", "Şi Cinping"),
    (r"\bEisenkot\b", "Ayzenkot"),
    (r"\bWashington\b", "Vaşington"),
    (r"\bTrump\b", "Tramp"),
    (r"\bBiden\b", "Baydın"),
    (r"\bReuters\b", "Roytırs"),
    (r"\bGuardian\b", "Gardiyan"),
    (r"\bMacron\b", "Makron"),
    (r"\bZelenskiy?\b", "Zelenski"),
    (r"\bWhatsApp\b", "Vatsap"),
    (r"\bYouTube\b", "Yutub"),
    (r"\bGoogle\b", "Gugıl"),
    (r"\bMicrosoft\b", "Maykrosoft"),
    (r"\bOpenAI\b", "Opın Ey Ay"),
    (r"\bChatGPT\b", "Çet Ci Pi Ti"),
    (r"\bBitcoin\b", "Bitkoyn"),
    (r"\bLGBTİ\+", "Le Ge Be Te İ artı"),
    (r"\bLGBT\+", "Le Ge Be Te artı"),
]

_TR_ABBREV_DOT: list[tuple[str, str]] = [
    (r"\bProf\.\s*Dr\.", "Profesör Doktor"),
    (r"\bDoç\.\s*Dr\.", "Doçent Doktor"),
    (r"\bProf\.", "Profesör"),
    (r"\bDoç\.", "Doçent"),
    (r"\bDr\.", "Doktor"),
    (r"\bAv\.", "Avukat"),
    (r"\bYrd\.", "Yardımcı"),
    (r"\bvb\.", "ve benzeri"),
    (r"\bvs\.", "vesaire"),
    (r"\byy\.", "yüzyıl"),
    (r"\bbkz\.", "bakınız"),
    (r"\bdk\.", "dakika"),
    (r"\bsa\.", "saat"),
]

_ACRONYM_KEYS_RE = re.compile(
    r"(?<![A-Za-zÇĞİÖŞÜçğıöşü])("
    + "|".join(re.escape(k) for k in sorted(_TR_ACRONYM_MAP.keys(), key=len, reverse=True))
    + r")(?=(?:'[a-zçğıöşü]+)?(?![A-Za-zÇĞİÖŞÜçğıöşü]))"
)
_CONSONANT_ACRONYM_RE = re.compile(
    r"(?<![A-Za-zÇĞİÖŞÜçğıöşü])([BCÇDFGĞHJKLMNPRSŞTVYZ]{2,5})(?=(?:'[a-zçğıöşü]+)?(?![A-Za-zÇĞİÖŞÜçğıöşü]))"
)


def _expand_turkish_pronunciation(s: str) -> str:
    # Currencies & units
    s = re.sub(r"%\s*(\d+(?:[.,]\d+)?)", r"yüzde \1", s)
    s = re.sub(r"(\d+(?:[.,]\d+)?)\s*%", r"yüzde \1", s)
    s = re.sub(r"\$\s*(\d+(?:[.,]\d+)?)", r"\1 dolar", s)
    s = re.sub(r"(\d+(?:[.,]\d+)?)\s*\$", r"\1 dolar", s)
    s = re.sub(r"€\s*(\d+(?:[.,]\d+)?)", r"\1 avro", s)
    s = re.sub(r"(\d+(?:[.,]\d+)?)\s*€", r"\1 avro", s)
    s = re.sub(r"£\s*(\d+(?:[.,]\d+)?)", r"\1 sterlin", s)
    s = re.sub(r"(\d+(?:[.,]\d+)?)\s*₺", r"\1 Türk lirası", s)
    s = re.sub(r"(\d+(?:[.,]\d+)?)\s*km\b", r"\1 kilometre", s, flags=re.IGNORECASE)
    s = re.sub(r"(\d+(?:[.,]\d+)?)\s*m²", r"\1 metrekare", s, flags=re.IGNORECASE)
    s = re.sub(r"(\d+(?:[.,]\d+)?)\s*°\s*C\b", r"\1 derece", s, flags=re.IGNORECASE)

    # Dot abbreviations (Prof., Dr., vb., vs.)
    for pat, rep in _TR_ABBREV_DOT:
        s = re.sub(pat, rep, s, flags=re.IGNORECASE)

    # Foreign news names & special tokens
    for pat, rep in _TR_FOREIGN_PHONETIC:
        s = re.sub(pat, rep, s, flags=re.IGNORECASE)

    # Known Turkish & international acronyms (preserves Turkish apostrophe suffixes: ABD'nin -> A Be De'nin)
    s = _ACRONYM_KEYS_RE.sub(lambda m: _TR_ACRONYM_MAP[m.group(1)], s)

    # Generic fallback for any unknown 2-5 char ALL-CAPS consonant-only acronym (e.g. KGM, BKM, TDK)
    s = _CONSONANT_ACRONYM_RE.sub(
        lambda m: " ".join(_TR_LETTER_NAMES.get(ch, ch) for ch in m.group(1)),
        s,
    )

    # Replace remaining non-Turkish letters so Turkish G2P doesn't stumble
    s = s.replace("W", "V").replace("w", "v").replace("Q", "K").replace("q", "k")
    s = re.sub(r"[Xx]", "ks", s)
    return s


def normalize_for_tts(text: str, lang: str = "tr") -> str:
    if not text:
        return ""
    import html as _html
    s = text.strip()
    for _ in range(3):
        u = _html.unescape(s)
        if u == s:
            break
        s = u
    s = s.replace("\u00a0", " ")
    s = re.sub(r"https?://\S+", "", s)
    s = re.sub(r"[*_`#>~]+", "", s)
    s = s.replace("“", '"').replace("”", '"').replace("’", "'").replace("‘", "'")
    s = s.replace("–", " - ").replace("—", ", ").replace("…", ".")
    if lang == "tr":
        s = _expand_turkish_pronunciation(s)
    s = re.sub(r"\s*[|•·↗]\s*", ", ", s)
    s = re.sub(r"\(\s*\)|\[\s*\]", "", s)
    s = re.sub(r"[ \t]+", " ", s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()


def split_into_progressive_chunks(
    text: str,
    lang: str = "tr",
    first_chunk_max: int = 125,
    body_chunk_max: int = 230,
) -> list[tuple[str, float]]:
    """
    Split text into progressive chunks.
    Chunk 0 is intentionally concise (first_chunk_max) so audio begins in ~2-3s,
    while subsequent chunks synthesize ahead of playback in the background.
    """
    clean = normalize_for_tts(text, lang=lang)
    if not clean:
        return []

    if lang != "tr":
        # English edge-tts is ~0.5s/request, so use generous paragraph chunks for seamless flow
        first_chunk_max = 600
        body_chunk_max = 1400

    paragraphs = [p.strip() for p in re.split(r"\n+", clean) if p.strip()]
    raw_sentences: list[tuple[str, bool]] = []
    for p in paragraphs:
        sents = [s.strip() for s in re.split(r"(?<=[.!?])\s+", p) if s.strip()]
        for i, s in enumerate(sents):
            raw_sentences.append((s, i == len(sents) - 1))

    result: list[tuple[str, float]] = []
    buf = ""
    buf_ends_para = False

    def _current_limit() -> int:
        return first_chunk_max if len(result) == 0 else body_chunk_max

    def _flush() -> None:
        nonlocal buf, buf_ends_para
        if buf.strip():
            result.append((buf.strip(), 0.40 if buf_ends_para else 0.18))
        buf = ""
        buf_ends_para = False

    for sent, ends_para in raw_sentences:
        limit = _current_limit()
        if len(sent) > limit:
            _flush()
            limit = _current_limit()
            subparts = [sp.strip() for sp in re.split(r"(?<=[,;:])\s+", sent) if sp.strip()]
            for si, sub in enumerate(subparts):
                sub_limit = _current_limit()
                if len(buf) + len(sub) + 1 > sub_limit and buf:
                    _flush()
                if len(sub) > _current_limit():
                    # Hard word-boundary split for ultra-long clauses
                    words = sub.split()
                    for w in words:
                        if len(buf) + len(w) + 1 > _current_limit() and buf:
                            _flush()
                        buf = f"{buf} {w}".strip()
                else:
                    buf = f"{buf} {sub}".strip()
                if si == len(subparts) - 1 and ends_para:
                    buf_ends_para = True
            if len(result) == 0:
                _flush()
        else:
            if len(buf) + len(sent) + 1 > limit and buf:
                _flush()
            buf = f"{buf} {sent}".strip()
            buf_ends_para = ends_para
            # Flush Chunk 0 promptly after the first sentence so audio starts immediately
            if len(result) == 0 and len(buf) >= 35:
                _flush()

    _flush()
    if result:
        last_txt, _ = result[-1]
        result[-1] = (last_txt, 0.0)
    return result


def _to_float_numpy(audio_obj: Any) -> Any:
    import numpy as np

    if hasattr(audio_obj, "detach"):
        arr = audio_obj.detach().cpu().numpy()
    else:
        arr = np.asarray(audio_obj)
    return np.squeeze(arr).astype(np.float32)


def _write_pcm16_wav(path: Path, samples: Any, sample_rate: int) -> None:
    import numpy as np

    clipped = np.clip(samples, -1.0, 1.0)
    pcm16 = (clipped * 32767.0).astype(np.int16)
    tmp = path.with_suffix(".wav.tmp")
    with wave.open(str(tmp), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(int(sample_rate))
        wf.writeframes(pcm16.tobytes())
    tmp.replace(path)


def _synth_turkish_chunk(chunk_text: str, pause_sec: float, voice: str, emotion: str) -> Path:
    import numpy as np

    voice_norm = (voice or DEFAULT_VOICE).strip().replace("-", "_")
    emotion_norm = (emotion or DEFAULT_EMOTION).strip() or DEFAULT_EMOTION
    key = hashlib.sha1(f"tr:{voice_norm}:{emotion_norm}:{pause_sec:.2f}:{chunk_text}".encode("utf-8"), usedforsecurity=False).hexdigest()[:20]
    AUDIO_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    wav_path = AUDIO_CACHE_DIR / f"{key}.wav"
    if wav_path.exists() and wav_path.stat().st_size > 100:
        return wav_path

    model = load_tts_model()
    sr = int(getattr(model, "sample_rate", 24000))
    with _SYNTH_LOCK:
        try:
            audio = model.generate(chunk_text, voice=voice_norm, emotion=emotion_norm)
        except TypeError:
            audio = model.generate(chunk_text, voice=voice_norm)
    arr = _to_float_numpy(audio)
    if pause_sec > 0 and arr.size > 0:
        arr = np.concatenate([arr, np.zeros(int(sr * pause_sec), dtype=np.float32)])
    _write_pcm16_wav(wav_path, arr, sr)
    _prune_audio_cache(max_files=180)
    return wav_path


def _synth_english_chunk(chunk_text: str, voice: str = DEFAULT_EN_VOICE) -> Path:
    import edge_tts

    voice_norm = voice or DEFAULT_EN_VOICE
    key = hashlib.sha1(f"en:{voice_norm}:{chunk_text}".encode("utf-8"), usedforsecurity=False).hexdigest()[:20]
    AUDIO_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    mp3_path = AUDIO_CACHE_DIR / f"{key}.mp3"
    if mp3_path.exists() and mp3_path.stat().st_size > 100:
        return mp3_path

    tmp = mp3_path.with_suffix(".mp3.tmp")

    async def _run() -> None:
        comm = edge_tts.Communicate(chunk_text, voice=voice_norm)
        await comm.save(str(tmp))

    asyncio.run(_run())
    tmp.replace(mp3_path)
    _prune_audio_cache(max_files=180)
    return mp3_path


def _synth_one_chunk(session: SpeechSession, idx: int) -> Path:
    chunk_text, pause_sec = session.chunks[idx]
    if session.lang != "tr":
        return _synth_english_chunk(chunk_text, DEFAULT_EN_VOICE)
    return _synth_turkish_chunk(chunk_text, pause_sec, session.voice, session.emotion)


def _prune_sessions() -> None:
    now = time.time()
    with _SESSIONS_LOCK:
        stale = [sid for sid, s in _SESSIONS.items() if now - s.created_at > 1800]
        for sid in stale:
            _SESSIONS[sid].cancelled.set()
            _SESSIONS.pop(sid, None)


def create_speech_session(
    text: str,
    lang: str = "tr",
    voice: str = DEFAULT_VOICE,
    emotion: str = DEFAULT_EMOTION,
) -> dict[str, Any]:
    """
    Create a progressive speech session.
    Synthesizes ONLY Chunk 0 synchronously so audio begins immediately,
    then generates all remaining chunks in a background thread ahead of playback.
    """
    _prune_sessions()
    lang_norm = "en" if (lang or "tr").lower().startswith("en") else "tr"
    clean_text = normalize_for_tts(text, lang=lang_norm)
    if not clean_text:
        return {"ok": False, "error": "Seslendirilecek metin boş."}

    # Support full long-form articles up to 25,000 chars
    if len(clean_text) > 25000:
        clean_text = clean_text[:25000].rsplit(".", 1)[0] + "."

    chunks = split_into_progressive_chunks(clean_text, lang=lang_norm)
    if not chunks:
        return {"ok": False, "error": "Geçerli cümle bulunamadı."}

    # Cancel any older running sessions so CPU focuses 100% on the new playback
    with _SESSIONS_LOCK:
        for old in _SESSIONS.values():
            old.cancelled.set()

    sid = uuid.uuid4().hex[:14]
    mime = "audio/mpeg" if lang_norm != "tr" else "audio/wav"
    ext = "mp3" if lang_norm != "tr" else "wav"

    session = SpeechSession(
        session_id=sid,
        lang=lang_norm,
        voice=DEFAULT_EN_VOICE if lang_norm != "tr" else (voice or DEFAULT_VOICE),
        emotion=emotion or DEFAULT_EMOTION,
        chunks=chunks,
        mime=mime,
        ext=ext,
        events={i: threading.Event() for i in range(len(chunks))},
    )

    with _SESSIONS_LOCK:
        _SESSIONS[sid] = session

    # Synthesize Chunk 0 right now so playback starts in ~0.5s (EN) or ~2.5-3s (TR)
    try:
        p0 = _synth_one_chunk(session, 0)
        session.ready_paths[0] = p0
        session.events[0].set()
    except Exception as exc:
        session.errors[0] = str(exc)
        session.events[0].set()
        return {"ok": False, "error": f"Ses üretilemedi: {exc}"}

    # Synthesize Chunks 1..N in background ahead of playback
    if len(chunks) > 1:
        def _bg_worker() -> None:
            for idx in range(1, len(chunks)):
                if session.cancelled.is_set():
                    session.events[idx].set()
                    continue
                try:
                    path = _synth_one_chunk(session, idx)
                    session.ready_paths[idx] = path
                except Exception as exc:
                    session.errors[idx] = str(exc)
                finally:
                    session.events[idx].set()

        threading.Thread(target=_bg_worker, daemon=True).start()

    return {
        "ok": True,
        "sessionId": sid,
        "lang": lang_norm,
        "totalChunks": len(chunks),
        "ext": ext,
        "mime": mime,
        "firstChunkUrl": f"/api/tts/chunk/{sid}/0.{ext}",
    }


def get_session_chunk(session_id: str, idx: int, timeout: float = 90.0) -> tuple[Path | None, str, str]:
    """Wait for and return (file_path, mime, error) for chunk idx in a session."""
    with _SESSIONS_LOCK:
        session = _SESSIONS.get(session_id)
    if session is None:
        return None, "", "Oturum bulunamadı"
    if idx < 0 or idx >= len(session.chunks):
        return None, "", "Geçersiz parça"
    if session.cancelled.is_set() and idx not in session.ready_paths:
        return None, "", "İptal edildi"

    ev = session.events.get(idx)
    if ev and not ev.is_set():
        ev.wait(timeout=timeout)

    if idx in session.ready_paths:
        return session.ready_paths[idx], session.mime, ""
    return None, "", session.errors.get(idx, "Parça hazırlanamadı")


def cancel_speech_session(session_id: str | None = None) -> None:
    with _SESSIONS_LOCK:
        if session_id and session_id in _SESSIONS:
            _SESSIONS[session_id].cancelled.set()
        elif not session_id:
            for s in _SESSIONS.values():
                s.cancelled.set()


def synthesize_speech(
    text: str,
    voice: str = DEFAULT_VOICE,
    emotion: str = DEFAULT_EMOTION,
    lang: str = "tr",
) -> dict[str, Any]:
    """Single-file synthesis helper (used by Android remote bridge & legacy single-shot calls)."""
    import numpy as np

    lang_norm = "en" if (lang or "tr").lower().startswith("en") else "tr"
    clean_text = normalize_for_tts(text, lang=lang_norm)
    if not clean_text:
        return {"ok": False, "error": "Seslendirilecek metin boş."}

    if lang_norm != "tr":
        if len(clean_text) > 12000:
            clean_text = clean_text[:12000].rsplit(".", 1)[0] + "."
        mp3_path = _synth_english_chunk(clean_text, DEFAULT_EN_VOICE)
        return {
            "ok": True,
            "audioId": mp3_path.stem,
            "audioUrl": f"/api/tts/audio/{mp3_path.name}",
            "mime": "audio/mpeg",
            "lang": "en",
            "voice": DEFAULT_EN_VOICE,
        }

    voice_norm = (voice or DEFAULT_VOICE).strip().replace("-", "_")
    emotion_norm = (emotion or DEFAULT_EMOTION).strip() or DEFAULT_EMOTION
    if len(clean_text) > 4500:
        clean_text = clean_text[:4500].rsplit(".", 1)[0] + "."

    cache_key = hashlib.sha1(f"full:{voice_norm}:{emotion_norm}:{clean_text}".encode("utf-8"), usedforsecurity=False).hexdigest()[:20]
    AUDIO_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    wav_path = AUDIO_CACHE_DIR / f"{cache_key}.wav"
    if wav_path.exists() and wav_path.stat().st_size > 100:
        return {
            "ok": True,
            "audioId": cache_key,
            "audioUrl": f"/api/tts/audio/{cache_key}.wav",
            "durationSec": round(_wav_duration(wav_path), 1),
            "mime": "audio/wav",
            "lang": "tr",
            "voice": voice_norm,
            "cached": True,
        }

    chunks = split_into_progressive_chunks(clean_text, lang="tr", first_chunk_max=220, body_chunk_max=220)
    model = load_tts_model()
    sr = int(getattr(model, "sample_rate", 24000))
    segments: list[Any] = []

    with _SYNTH_LOCK:
        for chunk_text, pause_sec in chunks:
            try:
                audio = model.generate(chunk_text, voice=voice_norm, emotion=emotion_norm)
            except TypeError:
                audio = model.generate(chunk_text, voice=voice_norm)
            arr = _to_float_numpy(audio)
            if arr.size > 0:
                segments.append(arr)
                if pause_sec > 0:
                    segments.append(np.zeros(int(sr * pause_sec), dtype=np.float32))

    if not segments:
        return {"ok": False, "error": "Ses üretilemedi."}

    combined = np.concatenate(segments)
    _write_pcm16_wav(wav_path, combined, sr)
    _prune_audio_cache(max_files=180)
    return {
        "ok": True,
        "audioId": cache_key,
        "audioUrl": f"/api/tts/audio/{cache_key}.wav",
        "durationSec": round(combined.size / float(sr), 1),
        "mime": "audio/wav",
        "lang": "tr",
        "voice": voice_norm,
        "cached": False,
    }


def _wav_duration(path: Path) -> float:
    try:
        with wave.open(str(path), "rb") as wf:
            frames = wf.getnframes()
            rate = wf.getframerate() or 24000
            return frames / float(rate)
    except Exception:
        return 0.0


def _prune_audio_cache(max_files: int = 180) -> None:
    try:
        files = sorted(
            [p for p in AUDIO_CACHE_DIR.iterdir() if p.suffix in (".wav", ".mp3")],
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )
        for old in files[max_files:]:
            old.unlink(missing_ok=True)
    except Exception:
        pass
