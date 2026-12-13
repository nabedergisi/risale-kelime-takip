#!/usr/bin/env python3
"""Fetch RNK Muhakemat podcast manifest (muhakemat.xml) and matching texts from erisale.com."""
import json
import re
import time
import urllib.request
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from pathlib import Path

MUHAKEMAT_XML_URL = "https://radyo.rnk.com.tr/api/podcastler/muhakemat.xml"
ERISALE_BASE = "https://www.erisale.com/tr/muhakemat/"

# Exact 1-to-1 mapping of the 22 RNK Muhakemat audio episodes (Mustafa Akçay) to eRisale slugs
# and optional (min_block_idx, max_block_idx) inclusive slices where a single eRisale chapter is
# split across multiple MP3s. All boundaries verified both by WPM (~77-88 WPM) and audio clips.
# Each entry is a list of (slug, min_block_idx_or_None, max_block_idx_or_None).
EPISODE_SPECS = {
    1: [("giris", None, None)],
    2: [
        ("mukaddime", None, None),
        ("birinci-makale-unsurul-hakikat", None, None),
        ("birinci-makale-unsurul-hakikat-birinci-mukaddeme", None, None),
        ("birinci-makale-unsurul-hakikat-ikinci-mukaddeme", None, None),
    ],
    3: [
        ("birinci-makale-unsurul-hakikat-ucuncu-mukaddeme", None, None),
        ("birinci-makale-unsurul-hakikat-dorduncu-mukaddeme", None, None),
    ],
    4: [
        ("birinci-makale-unsurul-hakikat-besinci-mukaddeme", None, None),
        ("birinci-makale-unsurul-hakikat-altinci-mukaddeme", None, None),
    ],
    5: [
        ("birinci-makale-unsurul-hakikat-yedinci-mukaddeme", None, None),
        ("birinci-makale-unsurul-hakikat-sekizinci-mukaddeme", None, None),
    ],
    6: [
        ("birinci-makale-unsurul-hakikat-dokuzuncu-mukaddeme", None, None),
        ("birinci-makale-unsurul-hakikat-onuncu-mukaddeme", None, None),
        ("birinci-makale-unsurul-hakikat-onbirinci-mukaddeme", None, None),
    ],
    # 12. Mukaddeme splits at block 312 ("Ey birader-i vicdân!...")
    7: [("birinci-makale-unsurul-hakikat-onikinci-mukaddeme", None, 311)],
    8: [
        ("birinci-makale-unsurul-hakikat-onikinci-mukaddeme", 312, None),
        ("birinci-makale-unsurul-hakikat-birinci-mesele-kureviyet-i-arz-ve-yerin-yuvarlakligi", None, None),
        ("birinci-makale-unsurul-hakikat-ikinci-mesele-arz-sevr-ve-hutun-kissa-i-meshuresi", None, None),
    ],
    9: [
        ("birinci-makale-unsurul-hakikat-ucuncu-mesele-kaf-dagidir", None, None),
        ("birinci-makale-unsurul-hakikat-dorduncu-mesele-sedd-i-zulkarneyndir", None, None),
    ],
    # Note: RNK muhakemat.xml skips 1.Makale 5-8.Mesele and 2.Makale 1.Mesele
    10: [
        ("ikinci-makale-unsurul-belagat-ikinci-mesele", None, None),
        ("ikinci-makale-unsurul-belagat-ucuncu-mesele", None, None),
        ("ikinci-makale-unsurul-belagat-dorduncu-mesele", None, None),
    ],
    11: [
        ("ikinci-makale-unsurul-belagat-besinci-mesele", None, None),
        ("ikinci-makale-unsurul-belagat-altinci-mesele", None, None),
        ("ikinci-makale-unsurul-belagat-yedinci-mesele", None, None),
        ("ikinci-makale-unsurul-belagat-sekizinci-mesele", None, None),
    ],
    12: [
        ("ikinci-makale-unsurul-belagat-dokuzuncu-mesele", None, None),
        ("ikinci-makale-unsurul-belagat-onuncu-mesele", None, None),
        ("ikinci-makale-unsurul-belagat-onbirinci-mesele", None, None),
        ("ikinci-makale-unsurul-belagat-onikinci-mesele", None, None),
    ],
    # 3. Makale 1. Maksad splits at block 698 ("İkinci Delil-i Kur'ânî...") and 729 ("İşâret: Eğer desen: Delil-i ihtirâî...")
    13: [
        ("ucuncu-makale-unsurul-akide", None, None),
        ("ucuncu-makale-unsurul-akide-birinci-maksad", None, 697),
    ],
    14: [("ucuncu-makale-unsurul-akide-birinci-maksad", 698, 728)],
    15: [("ucuncu-makale-unsurul-akide-birinci-maksad", 729, None)],
    16: [
        ("ucuncu-makale-unsurul-akide-ikinci-maksad", None, None),
        ("ucuncu-makale-unsurul-akide-ikinci-maksad-mukaddime", None, None),
    ],
    17: [
        ("ucuncu-makale-unsurul-akide-ikinci-maksad-mukaddeme", None, None),
        ("ucuncu-makale-unsurul-akide-ikinci-maksad-birinci-meslek", None, None),
        ("ucuncu-makale-unsurul-akide-ikinci-maksad-ikinci-meslek", None, None),
    ],
    # 3. Makale 2. Maksad 4. Meslek splits at block 894 ("İşâret ve İrşad ve Tenbih: Ey benimle...")
    18: [
        ("ucuncu-makale-unsurul-akide-ikinci-maksad-ucuncu-meslek", None, None),
        ("ucuncu-makale-unsurul-akide-ikinci-maksad-dorduncu-meslek", None, 893),
    ],
    19: [("ucuncu-makale-unsurul-akide-ikinci-maksad-dorduncu-meslek", 894, None)],
    # Note: p20 MP3 has ~8 min of speech followed by ~10 min of trailing silence in RNK's file
    20: [("ucuncu-makale-unsurul-akide-ikinci-maksad-besinci-meslek", None, None)],
    21: [
        ("ucuncu-makale-unsurul-akide-ucuncu-maksad", None, None),
        ("ucuncu-makale-unsurul-akide-ucuncu-maksad-mukaddime", None, None),
        ("ucuncu-makale-unsurul-akide-ucuncu-maksad-birinci-maksad", None, None),
        ("ucuncu-makale-unsurul-akide-ucuncu-maksad-ikinci-maksad", None, None),
    ],
    22: [("kucuk-biraderim-abdulmecidin-takrizidir", None, None)],
}


class BlockParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.blocks = []
        self.cur_idx = None
        self.cur_depth = 0
        self.cur_text = []
        self.in_text_node = False
        self.text_node_depth = 0

    def handle_starttag(self, tag, attrs):
        ad = dict(attrs)
        if self.cur_idx is None:
            if "data-block-index" in ad:
                self.cur_idx = int(ad["data-block-index"])
                self.cur_depth = 1
                self.cur_text = []
        else:
            self.cur_depth += 1
            if "data-text-node-index" in ad:
                self.in_text_node = True
                self.text_node_depth = 1
            elif self.in_text_node:
                self.text_node_depth += 1

    def handle_endtag(self, tag):
        if self.cur_idx is not None:
            if self.in_text_node:
                self.text_node_depth -= 1
                if self.text_node_depth == 0:
                    self.in_text_node = False
            self.cur_depth -= 1
            if self.cur_depth == 0:
                txt = re.sub(r"\s+", " ", "".join(self.cur_text)).strip()
                if txt:
                    self.blocks.append((self.cur_idx, txt))
                self.cur_idx = None

    def handle_data(self, data):
        if self.in_text_node:
            self.cur_text.append(data)


CACHE_DIR = Path("/tmp/erisale_cache")


def fetch_url(url: str, use_cache: bool = True) -> str:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    key = re.sub(r"[^a-zA-Z0-9_-]+", "_", url)[-120:]
    cache_file = CACHE_DIR / key
    if use_cache and cache_file.exists():
        return cache_file.read_text(encoding="utf-8")
    last_err = None
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=25) as resp:
                text = resp.read().decode("utf-8")
            if use_cache:
                cache_file.write_text(text, encoding="utf-8")
            time.sleep(0.35)
            return text
        except Exception as e:
            last_err = e
            time.sleep(1.5 * (attempt + 1))
    raise last_err


def parse_duration(dur_str: str) -> int:
    parts = [int(x) for x in dur_str.strip().split(":")]
    if len(parts) == 3:
        return parts[0] * 3600 + parts[1] * 60 + parts[2]
    if len(parts) == 2:
        return parts[0] * 60 + parts[1]
    return int(parts[0])


def main():
    repo_root = Path(__file__).resolve().parent.parent
    book_dir = repo_root / "books" / "muhakemat"
    texts_dir = book_dir / "texts"
    aligned_dir = book_dir / "aligned"
    texts_dir.mkdir(parents=True, exist_ok=True)
    aligned_dir.mkdir(parents=True, exist_ok=True)

    print("Fetching muhakemat.xml...", flush=True)
    xml_text = fetch_url(MUHAKEMAT_XML_URL, use_cache=False)
    root = ET.fromstring(xml_text)
    items = root.findall(".//item")
    print(f"Found {len(items)} audio episodes.", flush=True)

    slug_cache = {}

    def fetch_slug_blocks(slug: str) -> list[tuple[int, str]]:
        if slug not in slug_cache:
            html = fetch_url(ERISALE_BASE + slug)
            p = BlockParser()
            p.feed(html)
            slug_cache[slug] = sorted(dict(p.blocks).items())
        return slug_cache[slug]

    episodes = []
    for idx, item in enumerate(items, 1):
        ep_id = f"muhakemat-p{idx:02d}"
        raw_title = (item.findtext("title") or "").strip()
        clean_title = re.sub(r"^\d+\s*-\s*", "", raw_title)
        clean_title = re.sub(r"\s*\[M\.Akçay\]\s*$", "", clean_title).strip()
        audio_url = item.find("enclosure").attrib["url"]
        dur_str = item.findtext("{http://www.itunes.com/dtds/podcast-1.0.dtd}duration") or "00:00:00"
        dur_sec = parse_duration(dur_str)

        specs = EPISODE_SPECS[idx]
        all_blocks = []
        slugs_used = []
        for slug, lo, hi in specs:
            if slug not in slugs_used:
                slugs_used.append(slug)
            for bidx, txt in fetch_slug_blocks(slug):
                if lo is not None and bidx < lo:
                    continue
                if hi is not None and bidx > hi:
                    continue
                all_blocks.append(txt)

        full_text = "\n\n".join(all_blocks) + "\n"
        text_path = texts_dir / f"{ep_id}.txt"
        text_path.write_text(full_text, encoding="utf-8")

        word_count = len(full_text.split())
        wpm = round(word_count / max(dur_sec / 60.0, 0.1), 1)
        flag = "  <-- CHECK WPM" if (wpm < 70 or wpm > 140) else ""
        print(f"{ep_id} | {dur_str} | {word_count:4d} words | {wpm:5.1f} wpm | {clean_title}{flag}", flush=True)

        episodes.append({
            "id": ep_id,
            "index": idx,
            "title": clean_title,
            "audio_url": audio_url,
            "duration_sec": dur_sec,
            "duration_str": dur_str,
            "text_path": f"books/muhakemat/texts/{ep_id}.txt",
            "aligned_path": f"books/muhakemat/aligned/{ep_id}.json",
            "word_count": word_count,
            "erisale_slugs": slugs_used,
        })

    manifest = {
        "book_id": "muhakemat",
        "title": "Muhakemat",
        "edition": "RNK Neşriyat",
        "speaker": "Mustafa Akçay",
        "source_podcast_xml": MUHAKEMAT_XML_URL,
        "episode_count": len(episodes),
        "total_duration_sec": sum(e["duration_sec"] for e in episodes),
        "episodes": episodes,
    }
    (book_dir / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"\nDone! Saved manifest and {len(episodes)} chapter texts to {book_dir}", flush=True)


if __name__ == "__main__":
    main()
