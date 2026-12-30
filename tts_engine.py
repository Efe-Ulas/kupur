#!/usr/bin/env python3
"""
KÜPÜR - Pocket TTS Turkish (female_3) speech synthesis engine.
Thread-safe lazy loader, Turkish speech normalizer, sentence chunking,
and WAV disk caching.
"""

from __future__ import annotations

import hashlib
import re
import threading
import wave
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent
AUDIO_CACHE_DIR = ROOT_DIR / ".cache_audio"

DEFAULT_VOICE = "female_3"
DEFAULT_EMOTION = "sakin"

_MODEL_LOCK = threading.Lock()
_SYNTH_LOCK = threading.Lock()
_TTS_MODEL: Any = None
_LOAD_ERROR: str = ""
_LOADING: bool = False


def is_pocket_tts_installed() -> bool:
    try:
        import pocket_tts_turkish  # noqa: F401
        return True
    except Exception:
        return False


def get_tts_status() -> dict[str, Any]:
    installed = is_pocket_tts_installed()
    return {
        "installed": installed,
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
    # Recover from UTF-8 bytes misread as cp1254 / cp1252 / latin-1 on Windows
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
            _patch_sentencepiece_unicode_paths()
            from pocket_tts_turkish import TurkishTTS

            print("[kupur-tts] Pocket TTS Turkish modeli yukleniyor (female_3)...")
            _TTS_MODEL = TurkishTTS.from_pretrained()
            print("[kupur-tts] Pocket TTS Turkish hazir.")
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


def normalize_turkish_for_tts(text: str) -> str:
    """Clean editorial text so Pocket TTS reads it naturally without reading URLs or symbols."""
    if not text:
        return ""
    s = text.strip()
    # Remove URLs and markdown syntax
    s = re.sub(r"https?://\S+", "", s)
    s = re.sub(r"[*_`#>~]+", "", s)
    # Normalize common Turkish press symbols
    s = s.replace("“", '"').replace("”", '"').replace("’", "'").replace("‘", "'")
    s = s.replace("–", " - ").replace("—", ", ").replace("…", ".")
    s = re.sub(r"%\s*(\d+(?:[.,]\d+)?)", r"yüzde \1", s)
    s = re.sub(r"(\d+(?:[.,]\d+)?)\s*%", r"yüzde \1", s)
    s = re.sub(r"\bTL\b", "Türk lirası", s)
    s = re.sub(r"\bTÖP\b", "TÖP", s)
    s = re.sub(r"\s*[|•·↗]\s*", ", ", s)
    # Remove empty brackets
    s = re.sub(r"\(\s*\)|\[\s*\]", "", s)
    s = re.sub(r"[ \t]+", " ", s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()


def split_into_speech_chunks(text: str, max_chars: int = 210) -> list[tuple[str, float]]:
    """
    Split text into (sentence_chunk, pause_after_seconds) pairs for natural Turkish pacing.
    Paragraph breaks get a longer 0.50s breath; normal sentences get 0.22s.
    """
    clean = normalize_turkish_for_tts(text)
    if not clean:
        return []

    paragraphs = [p.strip() for p in re.split(r"\n+", clean) if p.strip()]
    result: list[tuple[str, float]] = []

    for p_idx, para in enumerate(paragraphs):
        sentences = re.split(r"(?<=[.!?])\s+", para)
        para_chunks: list[str] = []
        buf = ""
        for sent in sentences:
            sent = sent.strip()
            if not sent:
                continue
            if len(sent) > max_chars:
                # Split very long sentences at commas/semicolons
                subparts = re.split(r"(?<=[,;:])\s+", sent)
                for sub in subparts:
                    sub = sub.strip()
                    if not sub:
                        continue
                    if len(buf) + len(sub) + 1 > max_chars and buf:
                        para_chunks.append(buf)
                        buf = sub
                    else:
                        buf = f"{buf} {sub}".strip()
            elif len(buf) + len(sent) + 1 > max_chars and buf:
                para_chunks.append(buf)
                buf = sent
            else:
                buf = f"{buf} {sent}".strip()
        if buf:
            para_chunks.append(buf)

        for c_idx, chunk in enumerate(para_chunks):
            is_last_in_para = c_idx == len(para_chunks) - 1
            is_last_overall = is_last_in_para and p_idx == len(paragraphs) - 1
            pause = 0.0 if is_last_overall else (0.50 if is_last_in_para else 0.22)
            result.append((chunk, pause))

    return result


def _to_float_numpy(audio_obj: Any) -> Any:
    import numpy as np

    if hasattr(audio_obj, "detach"):
        arr = audio_obj.detach().cpu().numpy()
    else:
        arr = np.asarray(audio_obj)
    arr = np.squeeze(arr).astype(np.float32)
    return arr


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


def synthesize_speech(
    text: str,
    voice: str = DEFAULT_VOICE,
    emotion: str = DEFAULT_EMOTION,
) -> dict[str, Any]:
    """
    Synthesize Turkish text to a cached WAV file using Pocket TTS Turkish (default: female_3).
    Returns { ok, audioId, audioUrl, durationSec, voice, cached }.
    """
    import numpy as np

    voice_norm = (voice or DEFAULT_VOICE).strip().replace("-", "_")
    emotion_norm = (emotion or DEFAULT_EMOTION).strip() or DEFAULT_EMOTION
    clean_text = normalize_turkish_for_tts(text)
    if not clean_text:
        return {"ok": False, "error": "Seslendirilecek metin boş."}

    # Cap length cleanly (~4500 chars ≈ 4.5-5 min spoken news briefing)
    if len(clean_text) > 4500:
        clean_text = clean_text[:4500].rsplit(".", 1)[0] + "."

    cache_key = hashlib.sha1(f"{voice_norm}:{emotion_norm}:{clean_text}".encode("utf-8")).hexdigest()[:20]
    AUDIO_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    wav_path = AUDIO_CACHE_DIR / f"{cache_key}.wav"

    if wav_path.exists() and wav_path.stat().st_size > 100:
        dur = _wav_duration(wav_path)
        return {
            "ok": True,
            "audioId": cache_key,
            "audioUrl": f"/api/tts/audio/{cache_key}.wav",
            "durationSec": round(dur, 1),
            "voice": voice_norm,
            "cached": True,
        }

    model = load_tts_model()
    chunks = split_into_speech_chunks(clean_text)
    if not chunks:
        return {"ok": False, "error": "Geçerli cümle bulunamadı."}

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
    _prune_audio_cache(max_files=80)
    duration = combined.size / float(sr)

    return {
        "ok": True,
        "audioId": cache_key,
        "audioUrl": f"/api/tts/audio/{cache_key}.wav",
        "durationSec": round(duration, 1),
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


def _prune_audio_cache(max_files: int = 80) -> None:
    try:
        files = sorted(AUDIO_CACHE_DIR.glob("*.wav"), key=lambda p: p.stat().st_mtime, reverse=True)
        for old in files[max_files:]:
            old.unlink(missing_ok=True)
    except Exception:
        pass
