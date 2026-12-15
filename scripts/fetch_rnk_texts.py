#!/usr/bin/env python3
"""Fetch official RNK Neşriyat texts & Abdullah Köseoğlu audio manifest for any Risale-i Nur book.

Sources (official RNK digital edition, 100% verbatim match to Abdullah Köseoğlu audio):
  - Audio catalog:  https://rnknesriyat.com/res/audio/json_files/<rnk_uid>.json
  - Podcast XML:    https://radyo.rnk.com.tr/api/podcastler/<podcast_id>.xml
  - Episode cues:   https://rnknesriyat.com/res/audio/alignment_files/<rnk_uid>/<stem>.json

Usage:
  python3 scripts/fetch_rnk_texts.py --book ikm
  python3 scripts/fetch_rnk_texts.py --book barla
  python3 scripts/fetch_rnk_texts.py --list
"""
import argparse
import json
import os
import re
import subprocess
import sys
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

# Mapping: repo book_id -> (rnk_uid, podcast_id, display_title)
BOOK_MAP = {
    "ikm": ("imankufur", "ikm", "İman ve Küfür Muvazeneleri"),
    "kastamonu": ("kastamonu", "kastamonulahikasi", "Kastamonu Lâhikası"),
    "emirdag1": ("emirdag1", "emirdaglahikasi1", "Emirdağ Lâhikası 1"),
    "emirdag2": ("emirdag2", "emirdaglahikasi", "Emirdağ Lâhikası 2"),
    "barla": ("barla", "barlalahikasi", "Barla Lâhikası"),
    "mesnevi": ("mesnevi", "mesnevi", "Mesnevî-i Nuriye"),
    "asamusa": ("asamusa", "asayimusa", "Asâ-yı Mûsâ"),
    "isarat": ("isarat", "iicaz", "İşârâtü'l-İ'câz"),
    "sikke": ("sikke", "stg", "Sikke-i Tasdik-i Gaybî"),
    "lemalar": ("lemalar", "lemalar", "Lem'alar"),
    "tarihce": ("tarihce", "tarihce", "Tarihçe-i Hayat"),
    "mektubat": ("mektubat", "mektubat", "Mektubat"),
    "sualar": ("sualar", "sualar", "Şuâlar"),
    "sozler": ("sozler", "sozler", "Sözler"),
}

CACHE_DIR = Path("/tmp/rnk_cache")


def curl_get(url: str, cache_key: str | None = None, timeout: int = 25) -> bytes:
    if cache_key:
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        cache_file = CACHE_DIR / cache_key
        if cache_file.exists() and cache_file.stat().st_size > 0:
            return cache_file.read_bytes()

    last_err = None
    for attempt in range(4):
        try:
            res = subprocess.run(
                [
                    "curl",
                    "-fsSL",
                    "--max-time",
                    str(timeout),
                    "-A",
                    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36",
                    url,
                ],
                capture_output=True,
                check=True,
            )
            data = res.stdout
            if cache_key and data:
                (CACHE_DIR / cache_key).write_bytes(data)
            return data
        except subprocess.CalledProcessError as e:
            last_err = e
    raise RuntimeError(f"Failed to fetch {url}: {last_err}")


def fetch_podcast_audio_urls(podcast_id: str) -> dict[str, tuple[str, str]]:
    """Return mapping of mp3 basename -> (enclosure_url, xml_title)."""
    xml_url = f"https://radyo.rnk.com.tr/api/podcastler/{podcast_id}.xml"
    raw = curl_get(xml_url, cache_key=f"xml_{podcast_id}.xml")
    root = ET.fromstring(raw)
    mapping: dict[str, tuple[str, str]] = {}
    for item in root.findall(".//item"):
        title = (item.findtext("title") or "").strip()
        enc = item.find("enclosure")
        if enc is None:
            continue
        url = (enc.attrib.get("url") or "").strip()
        if not url:
            continue
        basename = url.rsplit("/", 1)[-1]
        mapping[basename] = (url, title)
    return mapping


def clean_cue_text(text: str) -> str:
    # Remove any leftover RNK markup delimiters (e.g. inline Arabic '|'), normalize spaces
    t = text.replace("|", "").replace("\r", " ").replace("\n", " ")
    t = re.sub(r"\s+", " ", t).strip()
    return t


def fix_inline_tag_gluing(text: str, raw_refs: list[str]) -> str:
    """Fix words glued together when RNK's cue generator stripped inline '\\...>' or '∫...>' tags."""
    if not raw_refs:
        return text
    raw_joined = " ".join(raw_refs)
    # 1) Opening inline tag glued to preceding char: e.g. 'zamanda\\iki' or 'ile\\Bismillah'
    for m in re.finditer(r"([^\s\\∫<>|{}~&§÷€∑]+)([\\∫])([^\s\\∫<>|{}~&§÷€∑]+)", raw_joined):
        left, _, right = m.group(1), m.group(2), m.group(3)
        glued = left + right
        if glued in text:
            text = text.replace(glued, f"{left} {right}")
    # 2) Closing '>' glued to following word char: e.g. 'Bismillah>her', 'hal>var', 'Ezcümle:>O'
    for m in re.finditer(r"([^\s\\∫<>|{}~&§÷€∑]+)>([^\s.,;:!?'’”\")\]\\∫<>|{}~&§÷€∑]+)", raw_joined):
        left, right = m.group(1), m.group(2)
        # Keep Turkish apostrophe suffixes attached (e.g. Kur'an>'ın -> Kur'an'ın)
        if right.startswith(("'", "’")):
            continue
        glued = left + right
        if glued in text:
            text = text.replace(glued, f"{left} {right}")
    return text


def _norm_tok(s: str) -> str:
    return re.sub(r"[^\w]", "", s.lower())


def parse_raw_styled_tokens(raw_lines: list[str]) -> list[tuple[str, bool, bool]]:
    """Parse RNK raw_reference lines into (token, is_bold, is_italic) tuples."""
    raw = " ".join(raw_lines)
    tokens: list[tuple[str, bool, bool]] = []
    cur: list[str] = []
    in_bold = False
    in_italic = False
    stack: list[str] = []
    for ch in raw:
        if ch in ("\\", "∫"):
            if cur:
                tok = "".join(cur).strip()
                if tok:
                    tokens.append((tok, in_bold, in_italic))
                cur = []
            if ch == "\\":
                in_bold = True
                stack.append("b")
            else:
                in_italic = True
                stack.append("i")
        elif ch == ">":
            if cur:
                tok = "".join(cur).strip()
                if tok:
                    tokens.append((tok, in_bold, in_italic))
                cur = []
            if stack:
                popped = stack.pop()
                if popped == "b":
                    in_bold = "b" in stack
                elif popped == "i":
                    in_italic = "i" in stack
        elif ch in ("{", "}", "|", "~", "@", "&", "§", "÷", "€", "∑", "<") or ch.isspace():
            if cur:
                tok = "".join(cur).strip()
                if tok:
                    tokens.append((tok, in_bold, in_italic))
                cur = []
        else:
            cur.append(ch)
    if cur:
        tok = "".join(cur).strip()
        if tok:
            tokens.append((tok, in_bold, in_italic))
    return tokens


def cues_to_paragraphs(cues: list[dict]) -> tuple[list[str], dict[str, str], list[int], list[int]]:
    """Reconstruct natural paragraphs, RNK outer_tag styles, and bold/italic word indices."""
    paragraphs: list[str] = []
    para_styles: dict[str, str] = {}
    para_raw_refs: list[list[str]] = []
    prev_was_special = True
    # Track active raw_reference for multi-cue paragraphs
    active_raw_refs: list[str] = []

    for cue in cues:
        markup = cue.get("markup") or {}
        outer_tags = markup.get("outer_tags") or []
        raw_refs = markup.get("raw_reference") or []
        if raw_refs:
            active_raw_refs = raw_refs

        text = clean_cue_text(cue.get("text") or "")
        if not text:
            continue
        text = fix_inline_tag_gluing(text, active_raw_refs)

        first_raw = raw_refs[0] if raw_refs else ""
        is_special = bool(outer_tags) or cue.get("language") == "ara"

        # Detect mid-sentence page wrap: previous normal paragraph did not end with sentence punctuation
        prev_incomplete = (
            bool(paragraphs)
            and not prev_was_special
            and not re.search(r"[.!?:…\"”'’)\]]$", paragraphs[-1])
        )

        starts_new_para = (
            is_special
            or prev_was_special
            or not paragraphs
            or (first_raw.startswith("  ") and not prev_incomplete)
        )

        if starts_new_para:
            p_idx = len(paragraphs)
            paragraphs.append(text)
            para_raw_refs.append(list(raw_refs))
            if outer_tags:
                para_styles[str(p_idx)] = outer_tags[0]
        else:
            paragraphs[-1] = paragraphs[-1] + " " + text
            for r in raw_refs:
                if r not in para_raw_refs[-1]:
                    para_raw_refs[-1].append(r)

        prev_was_special = is_special

    bold_idx: list[int] = []
    italic_idx: list[int] = []
    word_cursor = 0
    for p_idx, para in enumerate(paragraphs):
        p_words = para.split()
        refs = para_raw_refs[p_idx] if p_idx < len(para_raw_refs) else []
        if refs and any(ch in " ".join(refs) for ch in ("\\", "∫")):
            styled_toks = parse_raw_styled_tokens(refs)
            si = 0
            for offset, w_text in enumerate(p_words):
                wn = _norm_tok(w_text)
                if not wn:
                    continue
                matched = None
                for look in range(si, min(len(styled_toks), si + 8)):
                    sn = _norm_tok(styled_toks[look][0])
                    if sn == wn or (len(wn) >= 3 and sn.startswith(wn)) or (len(sn) >= 3 and wn.startswith(sn)):
                        matched = styled_toks[look]
                        si = look + 1
                        break
                if matched:
                    if matched[1]:
                        bold_idx.append(word_cursor + offset)
                    if matched[2]:
                        italic_idx.append(word_cursor + offset)
        word_cursor += len(p_words)

    return paragraphs, para_styles, bold_idx, italic_idx


def fmt_duration(sec: int) -> str:
    h = sec // 3600
    m = (sec % 3600) // 60
    s = sec % 60
    return f"{h:02d}:{m:02d}:{s:02d}"


def build_title(ep: dict) -> str:
    sec = (ep.get("section") or "").strip()
    sub = (ep.get("subsection") or "").strip()
    if sub and sub.lower() not in sec.lower():
        return f"{sec} — {sub}"
    return sec or ep["file_name"]


def process_book(book_id: str, repo_root: Path) -> None:
    if book_id not in BOOK_MAP:
        raise SystemExit(f"Unknown book_id '{book_id}'. Available: {', '.join(BOOK_MAP)}")

    rnk_uid, podcast_id, display_title = BOOK_MAP[book_id]
    print(f"=== Fetching official RNK data for '{book_id}' ({display_title}) ===")

    # 1. Fetch audio episode catalog from RNK
    audio_json_url = f"https://rnknesriyat.com/res/audio/json_files/{rnk_uid}.json"
    all_eps = json.loads(curl_get(audio_json_url, cache_key=f"audio_{rnk_uid}.json").decode("utf-8"))
    ak_eps = [e for e in all_eps if "Köseoğlu" in str(e.get("reader_name", ""))]
    ak_eps.sort(key=lambda e: (e.get("section_no", 0), e.get("id", 0)))

    if not ak_eps:
        raise SystemExit(f"No Abdullah Köseoğlu episodes found for {book_id} ({rnk_uid})!")

    print(f"Found {len(ak_eps)} Abdullah Köseoğlu episodes (out of {len(all_eps)} total).")

    # 2. Fetch canonical MP3 URLs from RNK podcast XML
    xml_urls = fetch_podcast_audio_urls(podcast_id)
    source_xml = f"https://radyo.rnk.com.tr/api/podcastler/{podcast_id}.xml"

    # 3. Fetch official RNK cue JSON for each episode in parallel
    def fetch_ep_cues(ep: dict) -> tuple[dict, dict]:
        fname = ep["file_name"]
        stem = fname.rsplit(".", 1)[0]
        cue_url = f"https://rnknesriyat.com/res/audio/alignment_files/{rnk_uid}/{stem}.json"
        raw = curl_get(cue_url, cache_key=f"cue_{rnk_uid}_{stem}.json")
        return ep, json.loads(raw.decode("utf-8"))

    with ThreadPoolExecutor(max_workers=6) as ex:
        results = list(ex.map(fetch_ep_cues, ak_eps))

    # 4. Write texts & manifest
    book_dir = repo_root / "books" / book_id
    texts_dir = book_dir / "texts"
    texts_dir.mkdir(parents=True, exist_ok=True)

    # Remove stale text files if episode count changed
    pad = 3 if len(results) >= 100 else 2
    episodes_meta = []
    total_dur = 0
    wpm_warnings = []

    for idx, (ep, cue_data) in enumerate(results, start=1):
        ep_id = f"{book_id}-p{idx:0{pad}d}"
        fname = ep["file_name"]
        if fname in xml_urls:
            audio_url, _ = xml_urls[fname]
        else:
            audio_url = f"https://rnknesriyat.com/res/audio/files/{rnk_uid}/{fname}"

        paragraphs, para_styles, bold_idx, italic_idx = cues_to_paragraphs(cue_data.get("cues") or [])
        text_content = "\n\n".join(paragraphs) + "\n"
        text_rel = f"books/{book_id}/texts/{ep_id}.txt"
        (repo_root / text_rel).write_text(text_content, encoding="utf-8")

        word_count = len(text_content.split())
        dur_sec = int(ep.get("duration_sec") or 0)
        total_dur += dur_sec
        wpm = (word_count / (dur_sec / 60.0)) if dur_sec > 0 else 0.0
        flag = ""
        if wpm < 80 or wpm > 155:
            flag = "  <-- CHECK WPM"
            wpm_warnings.append((ep_id, wpm, word_count, dur_sec))

        title = build_title(ep)
        print(
            f"  {ep_id} | p.{ep.get('p_first')}-{ep.get('p_last')} | "
            f"{fmt_duration(dur_sec)} | {word_count:5d} words | {wpm:5.1f} WPM | {title}{flag}"
        )

        ep_meta = {
            "id": ep_id,
            "index": idx,
            "title": title,
            "audio_url": audio_url,
            "duration_sec": dur_sec,
            "duration_str": fmt_duration(dur_sec),
            "text_path": text_rel,
            "aligned_path": f"books/{book_id}/aligned/{ep_id}.json",
            "word_count": word_count,
            "rnk_file_name": fname,
            "p_first": ep.get("p_first"),
            "p_last": ep.get("p_last"),
        }
        if para_styles:
            ep_meta["para_styles"] = para_styles
        if bold_idx:
            ep_meta["bold_idx"] = bold_idx
        if italic_idx:
            ep_meta["italic_idx"] = italic_idx
        episodes_meta.append(ep_meta)

    manifest = {
        "book_id": book_id,
        "title": display_title,
        "edition": "RNK Neşriyat",
        "speaker": "Abdullah Köseoğlu",
        "text_source": f"https://rnknesriyat.com/res/metinler/tr/{rnk_uid}/{rnk_uid}.txt",
        "source_podcast_xml": source_xml,
        "episode_count": len(episodes_meta),
        "total_duration_sec": total_dur,
        "episodes": episodes_meta,
    }
    manifest_path = book_dir / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(
        f"\nSaved {manifest_path} ({len(episodes_meta)} episodes, "
        f"{fmt_duration(total_dur)}, {sum(e['word_count'] for e in episodes_meta)} total words)."
    )
    if wpm_warnings:
        print(f"WARNING: {len(wpm_warnings)} episodes outside 80-155 WPM range: {wpm_warnings}")
    else:
        print("WPM check PASSED: All episodes within normal 80-155 WPM range!")


def main() -> None:
    parser = argparse.ArgumentParser(description="Fetch official RNK texts for a Risale-i Nur book.")
    parser.add_argument("--book", help="Book ID (e.g. ikm, barla, kastamonu, sozler)")
    parser.add_argument("--list", action="store_true", help="List supported book IDs")
    args = parser.parse_args()

    if args.list:
        for bid, (uid, pid, title) in BOOK_MAP.items():
            print(f"{bid:12s} | rnk_uid={uid:12s} | xml={pid:20s} | {title}")
        return

    if not args.book:
        parser.error("--book is required (or pass --list)")

    repo_root = Path(__file__).resolve().parent.parent
    process_book(args.book, repo_root)


if __name__ == "__main__":
    main()
