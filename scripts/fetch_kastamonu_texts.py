#!/usr/bin/env python3
"""Fetch RNK Kastamonu Lâhikası podcast manifest (A. Köseoğlu, 26 episodes) and matching texts from erisale.com."""
import json
import re
import time
import urllib.request
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from pathlib import Path

KASTAMONU_XML_URL = "https://radyo.rnk.com.tr/api/podcastler/kastamonulahikasi.xml"
ERISALE_BASE = "https://www.erisale.com/tr/kastamonu-lahikasi/"
TOP_SLUGS = ["takdim", "1-105-mektuplar", "lemeattan", "106-164-mektuplar"]

# Exact starting eRisale slug for each of the 26 Abdullah Köseoğlu episodes
# (every boundary verified directly against the opening audio of each MP3).
EPISODE_START_SLUGS = [
    "takdim",
    "1-105-mektuplar-1-",
    "1-105-mektuplar-7-",
    "1-105-mektuplar-18-",
    "1-105-mektuplar-27-",
    "1-105-mektuplar-32-",
    "1-105-mektuplar-40-",
    "1-105-mektuplar-47-",
    "1-105-mektuplar-56-",
    "1-105-mektuplar-64-",
    "1-105-mektuplar-73-",
    "1-105-mektuplar-79-",
    "1-105-mektuplar-85-",
    "1-105-mektuplar-94-",
    "1-105-mektuplar-102-",
    "lemeattan",
    "lemeattan-icaz-ile-beyan-icaz-i-kuran",
    "106-164-mektuplar-106-",
    "106-164-mektuplar-111-",
    "106-164-mektuplar-120-",
    "106-164-mektuplar-129-",
    "106-164-mektuplar-136-",
    "106-164-mektuplar-142-",
    "106-164-mektuplar-151-",
    "106-164-mektuplar-155-",
    "106-164-mektuplar-159-",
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
        for m in re.finditer(r"/tr/kastamonu-lahikasi/([a-z0-9-]+)", html):
            c = m.group(1)
            if c not in seen and c not in TOP_SLUGS and c.startswith(top + "-"):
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
    book_dir = repo_root / "books" / "kastamonu"
    texts_dir = book_dir / "texts"
    aligned_dir = book_dir / "aligned"
    texts_dir.mkdir(parents=True, exist_ok=True)
    aligned_dir.mkdir(parents=True, exist_ok=True)

    print("Fetching kastamonulahikasi.xml...", flush=True)
    xml_text = fetch_url(KASTAMONU_XML_URL, use_cache=False)
    root = ET.fromstring(xml_text)
    all_items = root.findall(".//item")
    # Strictly keep Abdullah Köseoğlu episodes only (episodes 1-26; 27-39 are O. Çalık)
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

    # In RNK's printed/audio edition, two adjacent letter pairs appear in swapped order compared to eRisale:
    #   - letter 73 precedes letter 72 (so p10 ends at 71, and p11 reads 73, 72, 74..78)
    #   - letter 86 precedes letter 85 (so p12 ends at 86, and p13 reads 85, 87..93)
    slug_groups = []
    for b in ordered_blocks:
        if not slug_groups or slug_groups[-1][0] != b["slug"]:
            slug_groups.append([b["slug"], [b]])
        else:
            slug_groups[-1][1].append(b)

    def swap_slug_prefixes(pref_a: str, pref_b: str):
        ia = next(i for i, (s, _) in enumerate(slug_groups) if s.startswith(pref_a))
        ib = next(i for i, (s, _) in enumerate(slug_groups) if s.startswith(pref_b))
        slug_groups[ia], slug_groups[ib] = slug_groups[ib], slug_groups[ia]

    swap_slug_prefixes("1-105-mektuplar-72-", "1-105-mektuplar-73-")
    swap_slug_prefixes("1-105-mektuplar-85-", "1-105-mektuplar-86-")
    ordered_blocks = [b for _, grp in slug_groups for b in grp]

    slug_first_pos = {}
    for pos, b in enumerate(ordered_blocks):
        if b["slug"] not in slug_first_pos:
            slug_first_pos[b["slug"]] = pos

    start_positions = []
    for s in EPISODE_START_SLUGS:
        # Match exact slug or unique prefix in case a slug was shortened
        if s in slug_first_pos:
            start_positions.append(slug_first_pos[s])
        else:
            matches = [k for k in slug_first_pos if k.startswith(s)]
            assert len(matches) == 1, f"Could not uniquely resolve slug {s!r}: {matches}"
            start_positions.append(slug_first_pos[matches[0]])

    episodes = []
    for idx, item in enumerate(items, 1):
        ep_id = f"kastamonu-p{idx:02d}"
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

        full_text = "\n\n".join(b["text"] for b in ep_blocks) + "\n"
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
            "text_path": f"books/kastamonu/texts/{ep_id}.txt",
            "aligned_path": f"books/kastamonu/aligned/{ep_id}.json",
            "word_count": word_count,
            "erisale_slugs": slugs_used,
        })

    manifest = {
        "book_id": "kastamonu",
        "title": "Kastamonu Lâhikası",
        "edition": "RNK Neşriyat",
        "speaker": "Abdullah Köseoğlu",
        "source_podcast_xml": KASTAMONU_XML_URL,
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
