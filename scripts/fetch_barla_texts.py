#!/usr/bin/env python3
"""Fetch RNK Barla Lâhikası podcast manifest (A. Köseoğlu, 40 episodes) and matching texts from erisale.com."""
import json
import re
import time
import urllib.request
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from pathlib import Path

BARLA_XML_URL = "https://radyo.rnk.com.tr/api/podcastler/barlalahikasi.xml"
ERISALE_BASE = "https://www.erisale.com/tr/barla-lahikasi/"
TOP_SLUGS = [
    "takdim",
    "yirmisekizinci-mektubdan-yedinci-risale-olan-yedinci-mesele",
    "mukaddime",
    "yirmiyedinci-mektub-ve-zeyilleri",
    "yirmiyedinci-mektubun-zeyli-ve-ikinci-kismi",
    "yirmiyedinci-mektubun-ikinci-zeyli",
    "yirmiyedinci-mektubun-ucuncu-zeyli",
    "yirmiyedinci-mektubun-ucuncu-kismi-ve-ucuncu-zeylin-nihayetidir",
    "mektubatin-ucuncu-kismi",
    "kastamonu-ve-emirdagi-hayatinda-iken-yazilan-mektublardir",
    "onuncu-lema-sefkat-tokatlari-risalesi",
]

# Cover/author lines read by Abdullah Köseoğlu at the start of barla-p01 before Takdim.
P01_COVER_BLOCKS = [
    "Risale\u2011i Nur Külliyatından",
    "(Yirmiyedinci Mektûbdan)",
    "Barla Lâhikası",
    "Müellifi: Bediüzzaman Said Nursî",
]

# Exact starting eRisale slug prefix for each of the 40 Abdullah Köseoğlu episodes
# (every boundary verified directly against the opening audio of each MP3).
EPISODE_START_SLUGS = [
    "takdim",
    "yirmisekizinci-mektubdan-yedinci-risale-olan-yedinci-mesele",
    "mukaddime",
    "yirmiyedinci-mektub-ve-zeyilleri",
    "yirmiyedinci-mektub-ve-zeyilleri-14-",
    "yirmiyedinci-mektubun-zeyli-ve-ikinci-kismi",
    "yirmiyedinci-mektubun-ikinci-zeyli",
    "yirmiyedinci-mektubun-ucuncu-zeyli",
    "yirmiyedinci-mektubun-ucuncu-zeyli-79-",
    "yirmiyedinci-mektubun-ucuncu-zeyli-89-",
    "yirmiyedinci-mektubun-ucuncu-zeyli-97-",
    "yirmiyedinci-mektubun-ucuncu-zeyli-101-",
    "yirmiyedinci-mektubun-ucuncu-zeyli-103-",
    "yirmiyedinci-mektubun-ucuncu-kismi-ve-ucuncu-zeylin-nihayetidir",
    "yirmiyedinci-mektubun-ucuncu-kismi-ve-ucuncu-zeylin-nihayetidir-117-",
    "yirmiyedinci-mektubun-ucuncu-kismi-ve-ucuncu-zeylin-nihayetidir-124-",
    "yirmiyedinci-mektubun-ucuncu-kismi-ve-ucuncu-zeylin-nihayetidir-132-",
    "yirmiyedinci-mektubun-ucuncu-kismi-ve-ucuncu-zeylin-nihayetidir-134-",
    "yirmiyedinci-mektubun-ucuncu-kismi-ve-ucuncu-zeylin-nihayetidir-139-",
    "mektubatin-ucuncu-kismi",
    "mektubatin-ucuncu-kismi-151-",
    "mektubatin-ucuncu-kismi-163-",
    "mektubatin-ucuncu-kismi-173-",
    "mektubatin-ucuncu-kismi-179-",
    "mektubatin-ucuncu-kismi-184-",
    "mektubatin-ucuncu-kismi-198-",
    "mektubatin-ucuncu-kismi-207-",
    "mektubatin-ucuncu-kismi-213-",
    "mektubatin-ucuncu-kismi-220-",
    "mektubatin-ucuncu-kismi-221-",
    "mektubatin-ucuncu-kismi-232-",
    "mektubatin-ucuncu-kismi-237-",
    "mektubatin-ucuncu-kismi-244-",
    "mektubatin-ucuncu-kismi-251-",
    "mektubatin-ucuncu-kismi-263-",
    "mektubatin-ucuncu-kismi-270-",
    "mektubatin-ucuncu-kismi-278-",
    "kastamonu-ve-emirdagi-hayatinda-iken-yazilan-mektublardir",
    "kastamonu-ve-emirdagi-hayatinda-iken-yazilan-mektublardir-286-",
    "onuncu-lema-sefkat-tokatlari-risalesi",
]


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


def crawl_all_blocks() -> list[dict]:
    all_blocks = {}
    for top in TOP_SLUGS:
        html = fetch_url(ERISALE_BASE + top)
        p = BlockParser()
        p.feed(html)
        for bidx, txt in p.blocks:
            all_blocks[bidx] = {"idx": bidx, "slug": top, "text": txt}

        raw_children = []
        seen = set()
        for m in re.finditer(r"/tr/barla-lahikasi/([a-z0-9-]+)", html):
            c = m.group(1)
            if c not in seen and c != top and c.startswith(top + "-"):
                seen.add(c)
                raw_children.append(c)
        # Drop truncated RSC stream fragments that are strict prefixes of another slug
        children = [c for c in raw_children if not any(o != c and o.startswith(c) for o in raw_children)]
        for c in children:
            chtml = fetch_url(ERISALE_BASE + c)
            cp = BlockParser()
            cp.feed(chtml)
            for bidx, txt in cp.blocks:
                all_blocks[bidx] = {"idx": bidx, "slug": c, "text": txt}
    return [all_blocks[k] for k in sorted(all_blocks)]


def main():
    repo_root = Path(__file__).resolve().parent.parent
    book_dir = repo_root / "books" / "barla"
    texts_dir = book_dir / "texts"
    aligned_dir = book_dir / "aligned"
    texts_dir.mkdir(parents=True, exist_ok=True)
    aligned_dir.mkdir(parents=True, exist_ok=True)

    print("Fetching barlalahikasi.xml...", flush=True)
    xml_text = fetch_url(BARLA_XML_URL, use_cache=False)
    root = ET.fromstring(xml_text)
    all_items = root.findall(".//item")
    # Strictly keep Abdullah Köseoğlu episodes only (episodes 1-40; 41-57 are other readers)
    items = [
        it for it in all_items
        if "Köseoğlu" in (it.findtext("title") or "")
        or "koseoglu" in (it.find("enclosure").attrib.get("url", "").lower())
    ]
    assert len(items) == len(EPISODE_START_SLUGS), (
        f"Expected {len(EPISODE_START_SLUGS)} A. Köseoğlu episodes, found {len(items)}"
    )
    print(f"Found {len(items)} Abdullah Köseoğlu episodes (filtered from {len(all_items)} total XML items).", flush=True)

    ordered_blocks = crawl_all_blocks()

    slug_first_pos = {}
    for pos, b in enumerate(ordered_blocks):
        if b["slug"] not in slug_first_pos:
            slug_first_pos[b["slug"]] = pos

    start_positions = []
    for s in EPISODE_START_SLUGS:
        if s in slug_first_pos:
            start_positions.append(slug_first_pos[s])
        else:
            matches = [k for k in slug_first_pos if k.startswith(s)]
            assert len(matches) == 1, f"Could not uniquely resolve slug {s!r}: {matches}"
            start_positions.append(slug_first_pos[matches[0]])

    # Ensure strictly monotonic boundaries
    for i in range(1, len(start_positions)):
        assert start_positions[i] > start_positions[i - 1], (
            f"Non-monotonic boundary at p{i+1:02d}: {start_positions[i-1]} -> {start_positions[i]}"
        )

    episodes = []
    for idx, item in enumerate(items, 1):
        ep_id = f"barla-p{idx:02d}"
        raw_title = (item.findtext("title") or "").strip()
        clean_title = re.sub(r"^\d+\s*-\s*", "", raw_title)
        clean_title = re.sub(r"\s*\[A\.Köseoğlu\]\s*$", "", clean_title).strip()
        audio_url = item.find("enclosure").attrib["url"]
        dur_str = item.findtext("{http://www.itunes.com/dtds/podcast-1.0.dtd}duration") or "00:00:00"
        dur_sec = parse_duration(dur_str)

        pos_lo = start_positions[idx - 1]
        pos_hi = start_positions[idx] if idx < len(start_positions) else len(ordered_blocks)
        ep_blocks = ordered_blocks[pos_lo:pos_hi]

        slugs_used = []
        seen_s = set()
        for b in ep_blocks:
            if b["slug"] not in seen_s:
                seen_s.add(b["slug"])
                slugs_used.append(b["slug"])

        paragraphs = ([*P01_COVER_BLOCKS] if idx == 1 else []) + [b["text"] for b in ep_blocks]
        full_text = "\n\n".join(paragraphs) + "\n"
        text_path = texts_dir / f"{ep_id}.txt"
        text_path.write_text(full_text, encoding="utf-8")

        word_count = len(full_text.split())
        wpm = round(word_count / max(dur_sec / 60.0, 0.1), 1)
        flag = "  <-- CHECK WPM" if (wpm < 80 or wpm > 155) else ""
        print(f"{ep_id} | {dur_str} | {word_count:4d} words | {wpm:5.1f} wpm | {clean_title}{flag}", flush=True)

        episodes.append({
            "id": ep_id,
            "index": idx,
            "title": clean_title,
            "audio_url": audio_url,
            "duration_sec": dur_sec,
            "duration_str": dur_str,
            "text_path": f"books/barla/texts/{ep_id}.txt",
            "aligned_path": f"books/barla/aligned/{ep_id}.json",
            "word_count": word_count,
            "erisale_slugs": slugs_used,
        })

    manifest = {
        "book_id": "barla",
        "title": "Barla Lâhikası",
        "edition": "RNK Neşriyat",
        "speaker": "Abdullah Köseoğlu",
        "source_podcast_xml": BARLA_XML_URL,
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
