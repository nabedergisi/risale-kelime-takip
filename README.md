# Risale-i Nur — Kelime Takipli Sesli Okuyucu (Veri & Hizalama)

[![Open In Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/nabedergisi/risale-kelime-takip/blob/main/colab/align_book.ipynb)

RNK Neşriyat ses kayıtları (Abdullah Köseoğlu) ile birebir RNK metinlerini **Meta MMS-300M Forced Aligner** kullanarak kelime bazlı milisaniye zaman damgalarına eşleyen otomatik boru hattı.

> **Not:** Ses dosyaları repoda barındırılmaz; okuyucu uygulama sesleri doğrudan RNK'nın mevcut MP3 bağlantılarından çalar. Bu repo yalnızca metinleri, manifest'leri ve kelime zaman damgası JSON'larını tutar.

## Google Colab ile Tek Seferde Çalıştırma (~10–15 dk)

1. Yukarıdaki **Open in Colab** butonuna tıklayın.
2. Üst menüden **Çalışma Zamanı (Runtime) → Çalışma zamanı türünü değiştir → T4 GPU** seçin.
3. **Çalışma Zamanı → Tümünü çalıştır (Run all)** deyin.
4. İşlem bitince kalite raporu ekrana yazılır ve `ikm_aligned.zip` otomatik indirilir (isteğe bağlı olarak 4. hücreyle doğrudan GitHub'a da push'layabilirsiniz).

## Klasör Yapısı

```text
books/
  ikm/                       # İman ve Küfür Muvazeneleri (33 bölüm)
    manifest.json            # Bölüm listesi, RNK MP3 linkleri ve süreler
    texts/ikm-p01.txt ...    # Birebir RNK metinleri
    aligned/ikm-p01.json ... # Kelime bazlı zaman damgaları (start, end, conf)
    quality_report.json      # Bölüm bazlı güven skoru raporu
scripts/
  fetch_ikm_texts.py         # RNK XML + metin çekici
  align_book.py              # GPU/CPU 2 sn bindirmeli (overlapped) hizalama motoru
colab/
  align_book.ipynb           # Tek tıkla Colab T4 GPU notebook
```
