#!/usr/bin/env python3
"""GPU/CPU Forced Alignment pipeline for Risale-i Nur books using Meta MMS-300M (torchaudio.pipelines.MMS_FA).

Usage:
  python scripts/align_book.py --book ikm
  python scripts/align_book.py --book ikm --episodes ikm-p01 ikm-p02
  python scripts/align_book.py --book ikm --force
"""
import argparse
import array
import json
import re
import subprocess
import tempfile
import time
import unicodedata
import urllib.request
import wave
from pathlib import Path
from typing import Any

ARABIC_MAP = {
    'ا': 'a', 'أ': 'a', 'إ': 'i', 'آ': 'a', 'ٱ': 'a',
    'ب': 'b', 'ت': 't', 'ث': 's', 'ج': 'c', 'ح': 'h',
    'خ': 'h', 'د': 'd', 'ذ': 'z', 'ر': 'r', 'ز': 'z',
    'س': 's', 'ش': 's', 'ص': 's', 'ض': 'd', 'ط': 't',
    'ظ': 'z', 'ع': 'a', 'غ': 'g', 'ف': 'f', 'ق': 'k',
    'ك': 'k', 'ل': 'l', 'م': 'm', 'ن': 'n', 'ه': 'h',
    'ة': 'e', 'و': 'u', 'ي': 'i', 'ى': 'a', '۪': 'i',
    'ء': '', 'ئ': 'i', 'ؤ': 'u',
    'َ': 'e', 'ُ': 'u', 'ِ': 'i', 'ً': 'en', 'ٌ': 'un', 'ٍ': 'in',
    'ٰ': 'a', 'ٓ': '', 'ْ': '', 'ّ': '',
}

TR_MAP = str.maketrans({
    'ç': 'c', 'ğ': 'g', 'ı': 'i', 'İ': 'i', 'I': 'i',
    'ö': 'o', 'ş': 's', 'ü': 'u',
    'â': 'a', 'î': 'i', 'û': 'u', 'à': 'a', 'ù': 'u',
    'ê': 'e', 'ô': 'o',
    '‑': '-', '–': '-', '—': '-',
})

ABBREV_MAP = {
    '(as)': 'aleyhisselam',
    '(a.s.)': 'aleyhisselam',
    '(as.)': 'aleyhisselam',
    '(asm)': 'aleyhissalatu vesselam',
    '(a.s.m.)': 'aleyhissalatu vesselam',
    '(ra)': 'radiyallahu anh',
    '(r.a.)': 'radiyallahu anh',
    '(rh)': 'rahimehullah',
    '(r.h.)': 'rahimehullah',
    '﷽': 'bismillahirrahmanirrahim',
}


def romanize_word(word: str, allowed_chars: set) -> str:
    w = word.strip()
    low = w.lower().rstrip('.,;:!?')
    if low in ABBREV_MAP:
        res = ABBREV_MAP[low]
    elif any('\u0600' <= ch <= '\u06ff' or '\ufb50' <= ch <= '\ufdff' for ch in w):
        res = ''.join(ARABIC_MAP.get(ch, '') for ch in w)
    else:
        w = w.translate(TR_MAP).lower()
        w = unicodedata.normalize('NFKD', w)
        res = ''.join(ch for ch in w if ch in allowed_chars)

    res = ''.join(ch for ch in res if ch in allowed_chars)
    return res if res else '*'


def download_audio(url: str, dst: Path):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=120) as resp, open(dst, "wb") as f:
        while True:
            chunk = resp.read(1024 * 256)
            if not chunk:
                break
            f.write(chunk)


def mp3_to_16k_tensor(mp3_path: Path, wav_path: Path) -> tuple[Any, int]:
    import torch
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-i", str(mp3_path), "-ac", "1", "-ar", "16000", str(wav_path)],
        check=True,
    )
    with wave.open(str(wav_path), "rb") as wf:
        sr = wf.getframerate()
        raw_bytes = wf.readframes(wf.getnframes())
    samples = array.array("h")
    samples.frombytes(raw_bytes)
    waveform = torch.tensor(samples, dtype=torch.float32).unsqueeze(0) / 32768.0
    return waveform, sr


def compute_emissions_overlapped(
    model, waveform: Any, sr: int, device: Any,
    chunk_sec: float = 15.0, overlap_sec: float = 1.5
) -> Any:
    """Compute acoustic emissions in overlapped chunks and trim edges to avoid boundary artifacts."""
    import torch
    total_samples = waveform.shape[1]
    chunk_samples = int(chunk_sec * sr)
    overlap_samples = int(overlap_sec * sr)

    if total_samples <= chunk_samples:
        with torch.inference_mode():
            em, _ = model(waveform.to(device))
        return em.cpu()

    step_samples = chunk_samples - 2 * overlap_samples
    pieces = []
    pos = 0
    while pos < total_samples:
        win_start = max(0, pos - overlap_samples)
        win_end = min(total_samples, pos + step_samples + overlap_samples)
        chunk = waveform[:, win_start:win_end]
        if chunk.shape[1] < 400:
            break
        with torch.inference_mode():
            em, _ = model(chunk.to(device))
        em = em.cpu()

        # Trim overlapped left/right frames proportionally
        n_frames = em.shape[1]
        win_len = win_end - win_start
        keep_start_s = pos - win_start
        keep_end_s = min(total_samples, pos + step_samples) - win_start
        f_start = int(round(n_frames * (keep_start_s / win_len)))
        f_end = int(round(n_frames * (keep_end_s / win_len)))
        if f_end > f_start:
            pieces.append(em[:, f_start:f_end, :])

        pos += step_samples

    return torch.cat(pieces, dim=1)


_BANDED_LIB = None


def get_banded_ctc_lib():
    global _BANDED_LIB
    if _BANDED_LIB is not None:
        return _BANDED_LIB
    import ctypes
    cpp_path = Path(__file__).resolve().parent / "banded_ctc.cpp"
    so_path = Path(tempfile.gettempdir()) / "libbanded_ctc.so"
    if not so_path.exists():
        subprocess.run(["g++", "-O3", "-shared", "-fPIC", str(cpp_path), "-o", str(so_path)], check=True)
    lib = ctypes.CDLL(str(so_path))
    lib.banded_forced_align.argtypes = [
        ctypes.c_void_p, ctypes.c_int, ctypes.c_int,
        ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int,
        ctypes.c_void_p, ctypes.c_void_p,
    ]
    lib.banded_forced_align.restype = ctypes.c_int
    _BANDED_LIB = lib
    return lib


def run_forced_align(emission: Any, targets: Any) -> tuple[Any, Any]:
    import torch
    import torchaudio
    T, C = emission.shape[1], emission.shape[2]
    L = targets.shape[1]
    S = 2 * L + 1
    if T * S <= 400_000_000:
        aligned_tokens, scores = torchaudio.functional.forced_align(emission, targets, blank=0)
        return aligned_tokens[0], scores[0].exp()

    # Long chapter: use banded C++ Viterbi CTC aligner (< 800 MB RAM)
    # Note: MMS_FA emissions are already log-softmax (with star_dim=0.0), so do NOT re-apply log_softmax.
    lib = get_banded_ctc_lib()
    lp = emission[0].float().contiguous()
    tgt = targets[0].to(torch.int32).contiguous()
    out_path = torch.zeros(T, dtype=torch.int32)
    out_scores = torch.zeros(T, dtype=torch.float32)
    band_half = max(3500, int(0.15 * S))
    rc = lib.banded_forced_align(
        lp.data_ptr(), T, C, tgt.data_ptr(), L, 0, band_half,
        out_path.data_ptr(), out_scores.data_ptr(),
    )
    if rc != 0:
        raise RuntimeError(f"banded_forced_align failed with code {rc} (T={T}, L={L}, band_half={band_half})")
    return out_path, out_scores.exp()


def align_episode(model, dictionary, allowed, device, ep: dict, repo_root: Path, tmp_dir: Path) -> dict:
    import torch
    import torchaudio
    t0 = time.time()
    mp3_path = tmp_dir / f"{ep['id']}.mp3"
    wav_path = tmp_dir / f"{ep['id']}.16k.wav"

    download_audio(ep["audio_url"], mp3_path)
    waveform, sr = mp3_to_16k_tensor(mp3_path, wav_path)
    duration = waveform.shape[1] / sr

    raw_text = (repo_root / ep["text_path"]).read_text(encoding="utf-8").strip()
    paragraphs = [p.strip() for p in re.split(r"\n\s*\n", raw_text) if p.strip()]

    words_meta = []
    tokens_per_word = []
    flat_tokens = []

    for p_idx, para in enumerate(paragraphs):
        for w in para.split():
            rom = romanize_word(w, allowed)
            toks = [dictionary[c] for c in rom if c in dictionary]
            if not toks:
                toks = [dictionary["*"]]
            words_meta.append({"p": p_idx, "text": w})
            tokens_per_word.append(len(toks))
            flat_tokens.extend(toks)

    emission = compute_emissions_overlapped(model, waveform, sr, device)
    targets = torch.tensor([flat_tokens], dtype=torch.int32)
    aligned_tokens, scores = run_forced_align(emission, targets)
    token_spans = torchaudio.functional.merge_tokens(aligned_tokens, scores)

    ratio = duration / emission.shape[1]
    result_words = []
    span_idx = 0
    for meta, n_toks in zip(words_meta, tokens_per_word):
        word_spans = token_spans[span_idx:span_idx + n_toks]
        span_idx += n_toks
        start_s = round(word_spans[0].start * ratio, 3)
        end_s = round(word_spans[-1].end * ratio, 3)
        conf = round(sum(s.score for s in word_spans) / len(word_spans), 3)
        result_words.append({
            "p": meta["p"],
            "text": meta["text"],
            "start": start_s,
            "end": end_s,
            "conf": conf,
        })

    confs = sorted(w["conf"] for w in result_words)
    mean_conf = round(sum(confs) / len(confs), 3) if confs else 0.0
    median_conf = round(confs[len(confs) // 2], 3) if confs else 0.0
    low_conf_count = sum(1 for c in confs if c < 0.5)

    mp3_seek = None
    try:
        from build_seek_tables import index_mp3_bytes
        mp3_seek = index_mp3_bytes(mp3_path.read_bytes())
    except Exception:
        mp3_seek = None

    # Clean up temp audio immediately to save disk
    mp3_path.unlink(missing_ok=True)
    wav_path.unlink(missing_ok=True)

    bold_set = set(ep.get("bold_idx") or [])
    italic_set = set(ep.get("italic_idx") or [])
    if bold_set or italic_set:
        for w_i, w_obj in enumerate(result_words):
            if w_i in bold_set:
                w_obj["b"] = 1
            if w_i in italic_set:
                w_obj["i"] = 1

    out = {
        "id": ep["id"],
        "index": ep["index"],
        "title": ep["title"],
        "audio_url": ep["audio_url"],
        "duration": round(duration, 2),
        "word_count": len(result_words),
        "mean_conf": mean_conf,
        "median_conf": median_conf,
        "low_conf_count": low_conf_count,
        "elapsed_sec": round(time.time() - t0, 1),
        "paragraphs": len(paragraphs),
        "words": result_words,
    }
    if ep.get("para_styles"):
        out["para_styles"] = ep["para_styles"]
    if mp3_seek and mp3_seek.get("offsets"):
        out["mp3_seek"] = mp3_seek
    return out


def build_report(book_dir: Path, manifest: dict, repo_root: Path) -> list[dict]:
    report = []
    for ep in manifest["episodes"]:
        out_path = repo_root / ep["aligned_path"]
        if not out_path.exists():
            report.append({
                "id": ep["id"],
                "title": ep["title"],
                "word_count": ep["word_count"],
                "mean_conf": None,
                "median_conf": None,
                "low_conf_count": None,
                "status": "missing",
            })
            continue
        d = json.loads(out_path.read_text(encoding="utf-8"))
        report.append({
            "id": ep["id"],
            "title": ep["title"],
            "word_count": d.get("word_count"),
            "mean_conf": d.get("mean_conf"),
            "median_conf": d.get("median_conf"),
            "low_conf_count": d.get("low_conf_count"),
            "status": "ok" if (d.get("mean_conf") or 0) >= 0.8 else "review",
        })
    (book_dir / "quality_report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    return report


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--book", default="ikm", help="Book ID under books/<book>")
    parser.add_argument("--episodes", nargs="*", help="Optional subset of episode IDs (e.g. ikm-p01 ikm-p02)")
    parser.add_argument("--shard-index", type=int, default=0, help="Shard index (0-based) for parallel runs")
    parser.add_argument("--shard-total", type=int, default=1, help="Total number of parallel shards")
    parser.add_argument("--merge-report", action="store_true", help="Only rebuild quality_report.json from existing JSONs")
    parser.add_argument("--force", action="store_true", help="Re-align even if output JSON exists")
    args = parser.parse_args()

    repo_root = Path(__file__).resolve().parent.parent
    book_dir = repo_root / "books" / args.book
    manifest = json.loads((book_dir / "manifest.json").read_text(encoding="utf-8"))

    if args.merge_report:
        report = build_report(book_dir, manifest, repo_root)
        ok_cnt = sum(1 for r in report if r["status"] == "ok")
        rev_cnt = sum(1 for r in report if r["status"] == "review")
        miss_cnt = sum(1 for r in report if r["status"] == "missing")
        print(f"Merged report: OK={ok_cnt}, Review={rev_cnt}, Missing={miss_cnt}", flush=True)
        return

    episodes = manifest["episodes"]
    if args.episodes:
        wanted = set(args.episodes)
        episodes = [e for e in episodes if e["id"] in wanted]
    elif args.shard_total > 1:
        # LPT (Longest Processing Time) balanced sharding over pending episodes
        pending = [
            e for e in episodes
            if args.force or not (repo_root / e["aligned_path"]).exists()
        ]
        pending.sort(key=lambda e: (-e.get("duration_sec", 0), e["index"]))
        buckets: list[list[dict]] = [[] for _ in range(args.shard_total)]
        loads = [0] * args.shard_total
        for ep in pending:
            k = min(range(args.shard_total), key=lambda idx: loads[idx])
            buckets[k].append(ep)
            loads[k] += ep.get("duration_sec", 0)
        episodes = sorted(buckets[args.shard_index], key=lambda e: e["index"])
        total_min = loads[args.shard_index] / 60.0
        print(f"Balanced shard {args.shard_index + 1}/{args.shard_total}: {total_min:.1f} min across {len(episodes)} pending episodes", flush=True)

    print(f"Assigned {len(episodes)} episodes: {[e['id'] for e in episodes]}", flush=True)
    if not episodes:
        print("Nothing to align in this shard — skipping model load.", flush=True)
        return

    import torch
    import torchaudio

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    print(f"Using device: {device}", flush=True)

    t_load = time.time()
    bundle = torchaudio.pipelines.MMS_FA
    model = bundle.get_model().to(device)
    model.eval()
    dictionary = bundle.get_dict()
    allowed = set(dictionary.keys()) - {"-", "*"}
    print(f"Loaded MMS_FA model in {time.time() - t_load:.1f}s", flush=True)

    with tempfile.TemporaryDirectory() as tmp_str:
        tmp_dir = Path(tmp_str)
        for ep in episodes:
            out_path = repo_root / ep["aligned_path"]
            out_path.parent.mkdir(parents=True, exist_ok=True)
            if out_path.exists() and not args.force:
                existing = json.loads(out_path.read_text(encoding="utf-8"))
                print(
                    f"[SKIP] {ep['id']} | already aligned | mean={existing.get('mean_conf')} median={existing.get('median_conf')}",
                    flush=True,
                )
                continue

            print(f"[RUN ] {ep['id']} | {ep['title']} ({ep['duration_str']})...", flush=True)
            data = align_episode(model, dictionary, allowed, device, ep, repo_root, tmp_dir)
            out_path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
            status = "ok" if data["mean_conf"] >= 0.8 else "review"
            print(
                f"[DONE] {ep['id']} | {data['elapsed_sec']}s | words={data['word_count']} | "
                f"mean={data['mean_conf']:.3f} median={data['median_conf']:.3f} low(<0.5)={data['low_conf_count']} [{status}]",
                flush=True,
            )

    if args.shard_total == 1:
        report = build_report(book_dir, manifest, repo_root)
        ok_cnt = sum(1 for r in report if r["status"] == "ok")
        rev_cnt = sum(1 for r in report if r["status"] == "review")
        print(f"\nQuality report saved. OK: {ok_cnt}, Needs review: {rev_cnt}", flush=True)


if __name__ == "__main__":
    main()
