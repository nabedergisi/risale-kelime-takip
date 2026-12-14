#!/usr/bin/env python3
"""Fetch RNK IKM podcast manifest (ikm.xml) and matching texts from erisale.com."""
import json
import re
import time
import urllib.request
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from pathlib import Path

IKM_XML_URL = "https://radyo.rnk.com.tr/api/podcastler/ikm.xml"
ERISALE_BASE = "https://www.erisale.com/tr/iman-ve-kufur-muvazeneleri/"

# Exact 1-to-1 mapping of the 33 RNK IKM audio episodes to eRisale chapter slugs.
# For episode 14 & 15, 'yirmiucuncu-soz' is split at 'İkinci Mebhas'.
EPISODE_SLUGS = {
    1: ["gayet-muhim-bir-suale-verilen-cok-ehemmiyetli-bir-cevab"],
    2: ["birinci-soz"],
    3: ["ikinci-soz"],
    4: ["ucuncu-soz"],
    5: ["dorduncu-soz"],
    6: ["besinci-soz"],
    7: ["altinci-soz"],
    8: ["yedinci-soz"],
    9: ["sekizinci-soz"],
    10: ["onikinci-soz"],
    11: ["onucuncu-sozun-ikinci-makami"],
    12: ["ondorduncu-sozun-hatimesi-gafil-kafaya-bir-tokmak-ve-bir-ders-i-ibrettir"],
    13: ["onyedinci-soz"],
    14: ["yirmiucuncu-soz-birinci-mebhas"],
    15: ["yirmiucuncu-soz-ikinci-mebhas"],
    16: ["yirmidorduncu-sozden-besinci-dal"],
    17: ["yirmibesinci-sozden-ikinci-cilve"],
    18: ["meyve-risalesinden-bir-hatime"],
    19: ["yirmialtinci-sozden-ucuncu-mebhasin-sonu-ve-dorduncu-mebhas", "yirmialtinci-sozden-hatime"],
    20: ["otuzuncu-sozden-birinci-maksad"],
    21: ["otuzikinci-sozden-ikinci-noktanin-ikinci-mebhasi"],
    22: ["birinci-lema"],
    23: ["onyedinci-lemadan-besinci-nota"],
    24: ["yirmidorduncu-lema-tesettur-risalesi"],
    25: ["birinci-mektubun-dorduncu-suali"],
    26: ["dokuzuncu-mektubun-ucuncu-kismi"],
    27: ["yirmidokuzuncu-mektubdan-besinci-risale-olan-besinci-kisim"],
    28: ["bir-zaman-eskisehir-hapishanesinin-penceresinde-oturmustum", "birden-ihtar-edilen-bir-mesele-i-muhimme"],
    29: ["meyve-risalesinden-ikinci-meselenin-hulasasi"],
    30: ["meyve-risalesinden-ucuncu-mesele", "meyve-risalesinden-dorduncu-mesele"],
    31: ["meyve-risalesinden-sekizinci-meselenin-bir-hulasasi"],
    32: ["el-huccetuz-zehranin-ikinci-makami"],
    33: ["yirmidokuzuncu-lemadan-ikinci-bab"],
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
            time.sleep(0.25)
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
    book_dir = repo_root / "books" / "ikm"
    texts_dir = book_dir / "texts"
    aligned_dir = book_dir / "aligned"
    texts_dir.mkdir(parents=True, exist_ok=True)
    aligned_dir.mkdir(parents=True, exist_ok=True)

    print("Fetching ikm.xml...", flush=True)
    xml_text = fetch_url(IKM_XML_URL, use_cache=False)
    root = ET.fromstring(xml_text)
    items = root.findall(".//item")
    print(f"Found {len(items)} audio episodes.", flush=True)

    slug_cache = {}
    all_known_top = {s for sl in EPISODE_SLUGS.values() for s in sl}

    def fetch_slug_blocks(slug: str) -> tuple[list[tuple[int, str]], list[str]]:
        if slug not in slug_cache:
            html = fetch_url(ERISALE_BASE + slug)
            p = BlockParser()
            p.feed(html)
            # Discover child sub-chapter links in document order (HTML or Next.js RSC JSON)
            prefix = f"/tr/iman-ve-kufur-muvazeneleri/{slug}-"
            children = []
            seen = set()
            for m in re.finditer(r'/tr/iman-ve-kufur-muvazeneleri/[a-z0-9-]+', html):
                href = m.group(0)
                if href.startswith(prefix):
                    child_slug = href.rsplit("/", 1)[-1]
                    if child_slug not in seen and child_slug not in all_known_top:
                        seen.add(child_slug)
                        children.append(child_slug)
            slug_cache[slug] = (p.blocks, children)
        return slug_cache[slug]

    def get_blocks(slug: str, visited=None) -> list[tuple[int, str]]:
        if visited is None:
            visited = set()
        if slug in visited:
            return []
        visited.add(slug)
        blocks_with_idx, children = fetch_slug_blocks(slug)
        by_idx = {idx: txt for idx, txt in blocks_with_idx}
        for ch in children:
            for idx, txt in get_blocks(ch, visited):
                by_idx[idx] = txt
        return sorted(by_idx.items())

    episodes = []
    for idx, item in enumerate(items, 1):
        ep_id = f"ikm-p{idx:02d}"
        raw_title = (item.findtext("title") or "").strip()
        clean_title = re.sub(r"^\d+\s*-\s*İkm-\d+\s*", "", raw_title)
        clean_title = re.sub(r"\s*\[A\.Köseoğlu\]\s*$", "", clean_title).strip()
        audio_url = item.find("enclosure").attrib["url"]
        dur_str = item.findtext("{http://www.itunes.com/dtds/podcast-1.0.dtd}duration") or "00:00:00"
        dur_sec = parse_duration(dur_str)

        slugs = EPISODE_SLUGS[idx]
        all_blocks = []
        if idx == 1:
            all_blocks.extend([
                "Risale\u2011i Nur Külliyatından",
                "İman ve Küfür Muvazeneleri",
                "Hidayet ve Dalâlet Mukayeseleri",
                "Müellifi: Bediüzzaman Said Nursî",
            ])
        for s in slugs:
            all_blocks.extend(txt for _, txt in get_blocks(s))

        full_text = "\n\n".join(all_blocks) + "\n"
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
            "text_path": f"books/ikm/texts/{ep_id}.txt",
            "aligned_path": f"books/ikm/aligned/{ep_id}.json",
            "word_count": word_count,
            "erisale_slugs": slugs,
        })

    manifest = {
        "book_id": "ikm",
        "title": "İman ve Küfür Muvazeneleri",
        "edition": "RNK Neşriyat",
        "speaker": "Abdullah Köseoğlu",
        "source_podcast_xml": IKM_XML_URL,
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
