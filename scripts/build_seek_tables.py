#!/usr/bin/env python3
"""Generate compact frame-exact MP3 byte-offset seek tables (`mp3_seek`) for all aligned episodes.

Each aligned JSON gets:
  "mp3_seek": {
    "size": <total MP3 file bytes>,
    "frame_dur": <seconds per MP3 frame>,
    "step": 38,
    "end": <byte offset immediately after the last valid MP3 frame>,
    "offsets": [<byte offset of frame 0>, <frame 38>, <frame 76>, ...]
  }

This allows the web/Android reader to stream MP3s in small HTTP Range chunks
(~290 KB initial + ~850 KB read-ahead) via MediaSource('audio/mpeg') with
0.00s VBR seek drift and 85-90% lower data usage.
"""
import argparse
import concurrent.futures
import json
import sys
import time
import urllib.request
from pathlib import Path

BITRATES_V1_L3 = (0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0)
BITRATES_V2_L3 = (0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0)
SR_V1 = (44100, 48000, 32000)
SR_V2 = (22050, 24000, 16000)
SR_V25 = (11025, 12000, 8000)

DEFAULT_STEP = 38  # ~0.99265s per checkpoint at 44.1 kHz


def index_mp3_bytes(data: bytes, step: int = DEFAULT_STEP) -> dict:
    n = len(data)
    pos = 0
    if n >= 10 and data[0] == 0x49 and data[1] == 0x44 and data[2] == 0x33:
        size = (
            ((data[6] & 0x7F) << 21)
            | ((data[7] & 0x7F) << 14)
            | ((data[8] & 0x7F) << 7)
            | (data[9] & 0x7F)
        )
        pos = 10 + size

    offsets = []
    frame_count = 0
    frame_dur = 0.0
    last_end = pos
    skipped_xing = False

    while pos + 4 <= n:
        if data[pos] == 0xFF and (data[pos + 1] & 0xE0) == 0xE0:
            b1 = data[pos + 1]
            b2 = data[pos + 2]
            ver = (b1 >> 3) & 3
            layer = (b1 >> 1) & 3
            br_idx = (b2 >> 4) & 0xF
            sr_idx = (b2 >> 2) & 3
            pad = (b2 >> 1) & 1

            if ver != 1 and layer == 1 and 0 < br_idx < 15 and sr_idx < 3:
                if ver == 3:
                    sr = SR_V1[sr_idx]
                    br = BITRATES_V1_L3[br_idx] * 1000
                    spf = 1152
                else:
                    sr = SR_V2[sr_idx] if ver == 2 else SR_V25[sr_idx]
                    br = BITRATES_V2_L3[br_idx] * 1000
                    spf = 576
                frame_len = ((spf // 8) * br) // sr + pad
                if frame_len >= 24 and pos + frame_len <= n:
                    if not skipped_xing and frame_count == 0:
                        head = data[pos + 4 : min(pos + 64, pos + frame_len)]
                        if b"Xing" in head or b"Info" in head:
                            skipped_xing = True
                            pos += frame_len
                            continue
                    if not frame_dur:
                        frame_dur = spf / sr
                    if frame_count % step == 0:
                        offsets.append(pos)
                    frame_count += 1
                    pos += frame_len
                    last_end = pos
                    continue
        pos += 1

    return {
        "size": n,
        "frame_dur": round(frame_dur, 8),
        "step": step,
        "end": last_end,
        "offsets": offsets,
    }


def download_bytes(url: str) -> bytes:
    last_err = None
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=60) as resp:
                return resp.read()
        except Exception as e:
            last_err = e
            time.sleep(1.5 * (attempt + 1))
    raise last_err


def process_episode(json_path: Path, force: bool = False) -> tuple[str, str]:
    data = json.loads(json_path.read_text(encoding="utf-8"))
    if not force and data.get("mp3_seek") and data["mp3_seek"].get("offsets"):
        return json_path.stem, "skipped"
    url = data.get("audio_url")
    if not url:
        return json_path.stem, "no-url"
    raw = download_bytes(url)
    seek = index_mp3_bytes(raw)
    if not seek["offsets"]:
        return json_path.stem, "no-frames"
    data["mp3_seek"] = seek
    json_path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return json_path.stem, f"ok ({len(seek['offsets'])} pts, {seek['size'] // 1024} KB mp3)"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--books", nargs="*", help="Book IDs (default: all in books/index.json)")
    parser.add_argument("--workers", type=int, default=12)
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()

    repo_root = Path(__file__).resolve().parent.parent
    if args.books:
        book_ids = args.books
    else:
        idx = json.loads((repo_root / "books" / "index.json").read_text(encoding="utf-8"))
        book_ids = [b["id"] for b in idx["books"]]

    files = []
    for bid in book_ids:
        aligned_dir = repo_root / "books" / bid / "aligned"
        if aligned_dir.exists():
            files.extend(sorted(aligned_dir.glob("*.json")))

    print(f"Processing {len(files)} aligned episodes across {book_ids} with {args.workers} workers...", flush=True)
    t0 = time.time()
    ok = 0
    errors = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as ex:
        fut_map = {ex.submit(process_episode, f, args.force): f for f in files}
        for i, fut in enumerate(concurrent.futures.as_completed(fut_map), 1):
            f = fut_map[fut]
            try:
                ep_id, status = fut.result()
                ok += 1
                if i % 10 == 0 or i == len(files) or not status.startswith("ok"):
                    print(f"[{i:3d}/{len(files)}] {ep_id}: {status}", flush=True)
            except Exception as e:
                errors.append((f.stem, str(e)))
                print(f"[{i:3d}/{len(files)}] ERROR {f.stem}: {e}", flush=True)

    elapsed = time.time() - t0
    print(f"Done in {elapsed:.1f}s: {ok}/{len(files)} succeeded, {len(errors)} errors.", flush=True)
    if errors:
        sys.exit(1)


if __name__ == "__main__":
    main()
