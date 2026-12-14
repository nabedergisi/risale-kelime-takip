(() => {
  'use strict';

  const BOOK_ID = 'ikm';
  const STORAGE_KEY = 'risale_takip_v1';
  const ARABIC_RE = /[\u0600-\u06FF\uFB50-\uFDFF]/;
  const THEME_COLORS = { sepia: '#F7F2E7', light: '#FCFBF9', dark: '#131518' };

  // DOM refs
  const els = {
    html: document.documentElement,
    metaTheme: document.getElementById('metaThemeColor'),
    topbarBook: document.getElementById('topbarBook'),
    topbarChapter: document.getElementById('topbarChapter'),
    topbarTitleBtn: document.getElementById('topbarTitleBtn'),
    bookPage: document.getElementById('bookPage'),
    wordDot: document.getElementById('wordDot'),
    chapterBody: document.getElementById('chapterBody'),
    chapterFooterNav: document.getElementById('chapterFooterNav'),
    footerPrevBtn: document.getElementById('footerPrevBtn'),
    footerNextBtn: document.getElementById('footerNextBtn'),
    footerPrevName: document.getElementById('footerPrevName'),
    footerNextName: document.getElementById('footerNextName'),
    playerDock: document.getElementById('playerDock'),
    audio: document.getElementById('audio'),
    seekBar: document.getElementById('seekBar'),
    curTime: document.getElementById('curTime'),
    durTime: document.getElementById('durTime'),
    audioStatus: document.getElementById('audioStatus'),
    playBtn: document.getElementById('playBtn'),
    rewBtn: document.getElementById('rewBtn'),
    fwdBtn: document.getElementById('fwdBtn'),
    openTocBtn: document.getElementById('openTocBtn'),
    closeTocBtn: document.getElementById('closeTocBtn'),
    tocBackdrop: document.getElementById('tocBackdrop'),
    tocDrawer: document.getElementById('tocDrawer'),
    drawerBookTitle: document.getElementById('drawerBookTitle'),
    tabTocBtn: document.getElementById('tabTocBtn'),
    tabSettingsBtn: document.getElementById('tabSettingsBtn'),
    tocPanel: document.getElementById('tocPanel'),
    settingsPanel: document.getElementById('settingsPanel'),
    bookSelectWrap: document.getElementById('bookSelectWrap'),
    bookSelect: document.getElementById('bookSelect'),
    tocSubtitle: document.getElementById('tocSubtitle'),
    tocSearch: document.getElementById('tocSearch'),
    tocList: document.getElementById('tocList'),
    fontSizeRange: document.getElementById('fontSizeRange'),
    fontSizeVal: document.getElementById('fontSizeVal'),
    fontDecBtn: document.getElementById('fontDecBtn'),
    fontIncBtn: document.getElementById('fontIncBtn'),
    lineHeightRange: document.getElementById('lineHeightRange'),
    lineHeightVal: document.getElementById('lineHeightVal'),
    justifyToggle: document.getElementById('justifyToggle'),
    dotEnabledToggle: document.getElementById('dotEnabledToggle'),
    dotSettingsSub: document.getElementById('dotSettingsSub'),
    dotSmoothToggle: document.getElementById('dotSmoothToggle'),
    dotSizeRange: document.getElementById('dotSizeRange'),
    dotSizeVal: document.getElementById('dotSizeVal'),
    dotOffsetRange: document.getElementById('dotOffsetRange'),
    dotOffsetVal: document.getElementById('dotOffsetVal'),
    dotOpacityRange: document.getElementById('dotOpacityRange'),
    dotOpacityVal: document.getElementById('dotOpacityVal'),
    syncOffsetRange: document.getElementById('syncOffsetRange'),
    syncOffsetVal: document.getElementById('syncOffsetVal'),
  };

  // Persistent state
  const defaultState = {
    theme: 'sepia',
    fontSize: 20,
    lineHeight: 1.9,
    syncOffset: 0.0,
    syncV2: true,
    justify: false,
    speed: 1.0,
    dotEnabled: true,
    dotSmooth: true,
    dotSize: 5,
    dotOffset: 4,
    dotOpacity: 0.85,
    dotColor: 'accent',
    lastEpId: null,
    lastBookId: null,
    positions: {}, // epId -> seconds
    completed: {}, // epId -> true
  };

  let state = loadState();
  let manifest = null;
  let currentEp = null;
  let currentData = null;
  let words = [];
  let wordEls = [];
  let activeIdx = -1;
  let rafId = null;
  let isSeeking = false;
  let programmaticScrollUntil = 0;
  let lastSaveTs = 0;
  let lastUiTs = 0;
  let lastActiveTop = -1;
  let loadToken = 0;
  let dotCurX = null;
  let dotCurY = null;
  let dotLastFrameTs = 0;
  let dotLineGlide = null;
  let pendingSeekTime = null;
  let pendingAutoplay = false;
  let userSeekedCurrentEp = false;
  let mp3Bytes = null;
  let mp3Index = null;
  let mp3FetchCtrl = null;
  let activeBlobUrl = null;
  let sliceBaseTime = 0;
  let sentenceStarts = [];

  function getPlaybackTime() {
    return sliceBaseTime + (els.audio.currentTime || 0);
  }

  function getTotalDuration() {
    return (
      (mp3Index && mp3Index.duration) ||
      (currentData && currentData.duration) ||
      (currentEp && currentEp.duration_sec) ||
      (isFinite(els.audio.duration) ? els.audio.duration : 0)
    );
  }

  function cleanupMp3State() {
    if (mp3FetchCtrl) {
      mp3FetchCtrl.abort();
      mp3FetchCtrl = null;
    }
    if (activeBlobUrl) {
      URL.revokeObjectURL(activeBlobUrl);
      activeBlobUrl = null;
    }
    mp3Bytes = null;
    mp3Index = null;
    sliceBaseTime = 0;
  }

  function indexMp3Frames(bytes) {
    const BITRATES_V1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
    const BITRATES_V2_L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];
    const SR_V1 = [44100, 48000, 32000];
    const SR_V2 = [22050, 24000, 16000];
    const SR_V25 = [11025, 12000, 8000];

    let pos = 0;
    if (bytes.length >= 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
      const size =
        ((bytes[6] & 0x7f) << 21) |
        ((bytes[7] & 0x7f) << 14) |
        ((bytes[8] & 0x7f) << 7) |
        (bytes[9] & 0x7f);
      pos = 10 + size;
    }

    const offsets = [];
    let frameDur = 0;
    let skippedXing = false;

    while (pos + 4 <= bytes.length) {
      if (bytes[pos] === 0xff && (bytes[pos + 1] & 0xe0) === 0xe0) {
        const b1 = bytes[pos + 1];
        const b2 = bytes[pos + 2];
        const ver = (b1 >> 3) & 3;
        const layer = (b1 >> 1) & 3;
        const brIdx = (b2 >> 4) & 0xf;
        const srIdx = (b2 >> 2) & 3;
        const pad = (b2 >> 1) & 1;

        if (ver !== 1 && layer === 1 && brIdx > 0 && brIdx < 15 && srIdx < 3) {
          const sr = ver === 3 ? SR_V1[srIdx] : (ver === 2 ? SR_V2[srIdx] : SR_V25[srIdx]);
          const br = (ver === 3 ? BITRATES_V1_L3[brIdx] : BITRATES_V2_L3[brIdx]) * 1000;
          const spf = ver === 3 ? 1152 : 576;
          const frameLen = Math.floor(((spf / 8) * br) / sr) + pad;
          if (frameLen >= 24 && pos + frameLen <= bytes.length) {
            if (!skippedXing && offsets.length === 0) {
              let isXing = false;
              const scanEnd = Math.min(pos + 64, pos + frameLen - 4);
              for (let k = pos + 4; k < scanEnd; k++) {
                if (
                  (bytes[k] === 0x58 && bytes[k + 1] === 0x69 && bytes[k + 2] === 0x6e && bytes[k + 3] === 0x67) ||
                  (bytes[k] === 0x49 && bytes[k + 1] === 0x6e && bytes[k + 2] === 0x66 && bytes[k + 3] === 0x6f)
                ) {
                  isXing = true;
                  break;
                }
              }
              if (isXing) {
                skippedXing = true;
                pos += frameLen;
                continue;
              }
            }
            if (!frameDur) frameDur = spf / sr;
            offsets.push(pos);
            pos += frameLen;
            continue;
          }
        }
      }
      pos++;
    }
    return { offsets: new Uint32Array(offsets), frameDur, duration: offsets.length * frameDur };
  }

  async function prefetchMp3ForExactSeek(url, token, savedStartAt) {
    if (!url || !window.fetch || !window.Blob || !window.URL) return;
    const ctrl = new AbortController();
    mp3FetchCtrl = ctrl;
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) return;
      const buf = await res.arrayBuffer();
      if (token !== loadToken || ctrl.signal.aborted) return;
      const bytes = new Uint8Array(buf);
      const idx = indexMp3Frames(bytes);
      if (!idx.offsets.length || !idx.frameDur) return;
      mp3Bytes = bytes;
      mp3Index = idx;
      // If paused at a saved position before first play, pre-stage exact frame slice so Play starts with 0.00s error
      if (els.audio.paused && sliceBaseTime === 0 && !userSeekedCurrentEp && savedStartAt > 0) {
        seekToExactTime(savedStartAt, { autoplay: false, allowScroll: false, forceTop: false });
      }
    } catch {
      // Ignore abort or network errors; streaming fallback remains active
    }
  }

  function buildSentenceStarts() {
    sentenceStarts = [];
    if (!words.length) return;
    sentenceStarts.push(0);
    const endRe = /[.!?…]["”’»)\]]*$/;
    for (let i = 1; i < words.length; i++) {
      if (words[i].p !== words[i - 1].p || endRe.test(words[i - 1].text)) {
        sentenceStarts.push(i);
      }
    }
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...defaultState };
      const parsed = JSON.parse(raw);
      const merged = {
        ...defaultState,
        ...parsed,
        positions: parsed.positions || {},
        completed: parsed.completed || {},
      };
      // Migrate old +0.18s default lead to 0.00s so dot does not run ahead of speech
      if (!parsed.syncV2) {
        merged.syncOffset = 0.0;
        merged.syncV2 = true;
      }
      return merged;
    } catch {
      return { ...defaultState };
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore quota errors
    }
  }

  function fmtTime(sec) {
    if (!isFinite(sec) || sec < 0) sec = 0;
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    if (h > 0) {
      return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  // Apply appearance preferences
  function applyAppearance() {
    els.html.setAttribute('data-theme', state.theme);
    els.metaTheme.setAttribute('content', THEME_COLORS[state.theme] || THEME_COLORS.sepia);
    document.documentElement.style.setProperty('--reader-font-size', `${state.fontSize}px`);
    document.documentElement.style.setProperty('--reader-line-height', String(state.lineHeight));
    document.documentElement.style.setProperty('--reader-align', state.justify ? 'justify' : 'left');
    document.documentElement.style.setProperty('--dot-size', `${state.dotSize}px`);
    document.documentElement.style.setProperty('--dot-offset', `${state.dotOffset}px`);
    document.documentElement.style.setProperty('--dot-opacity', String(state.dotOpacity));
    document.documentElement.style.setProperty(
      '--dot-color',
      state.dotColor === 'accent' ? 'var(--accent)' : state.dotColor
    );

    els.fontSizeRange.value = String(state.fontSize);
    els.fontSizeVal.textContent = `${state.fontSize} px`;
    els.lineHeightRange.value = String(state.lineHeight);
    els.lineHeightVal.textContent = state.lineHeight.toFixed(2);
    els.justifyToggle.checked = state.justify;
    els.audio.playbackRate = state.speed;

    els.dotEnabledToggle.checked = state.dotEnabled;
    els.dotSettingsSub.classList.toggle('disabled', !state.dotEnabled);
    els.dotSmoothToggle.checked = state.dotSmooth;
    els.dotSizeRange.value = String(state.dotSize);
    els.dotSizeVal.textContent = `${state.dotSize} px`;
    els.dotOffsetRange.value = String(state.dotOffset);
    els.dotOffsetVal.textContent = `${state.dotOffset} px`;
    els.dotOpacityRange.value = String(state.dotOpacity);
    els.dotOpacityVal.textContent = `%${Math.round(state.dotOpacity * 100)}`;
    if (els.syncOffsetRange && els.syncOffsetVal) {
      els.syncOffsetRange.value = String(state.syncOffset);
      els.syncOffsetVal.textContent = `${state.syncOffset > 0 ? '+' : ''}${state.syncOffset.toFixed(2)} sn`;
    }

    document.querySelectorAll('[data-theme-pick]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.themePick === state.theme);
    });
    document.querySelectorAll('[data-speed]').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.speed) === Number(state.speed));
    });
    document.querySelectorAll('[data-dot-color]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.dotColor === state.dotColor);
    });

    updateDotPosition(getPlaybackTime(), true);
  }

  // Drawer helpers
  function setDrawerTab(tab) {
    const isToc = tab === 'toc';
    els.tabTocBtn.classList.toggle('active', isToc);
    els.tabTocBtn.setAttribute('aria-selected', String(isToc));
    els.tabSettingsBtn.classList.toggle('active', !isToc);
    els.tabSettingsBtn.setAttribute('aria-selected', String(!isToc));
    els.tocPanel.hidden = !isToc;
    els.settingsPanel.hidden = isToc;
  }

  function setDrawerOpen(open, tab = null) {
    if (tab) setDrawerTab(tab);
    els.tocDrawer.classList.toggle('open', open);
    els.tocDrawer.setAttribute('aria-hidden', String(!open));
    els.tocBackdrop.hidden = !open;
    if (open && !els.tocPanel.hidden) {
      const activeItem = els.tocList.querySelector('.toc-item.active');
      if (activeItem) activeItem.scrollIntoView({ block: 'center' });
    }
  }

  function renderToc(filter = '') {
    if (!manifest) return;
    const q = filter.trim().toLocaleLowerCase('tr');
    els.tocList.innerHTML = '';

    manifest.episodes.forEach((ep) => {
      if (q && !ep.title.toLocaleLowerCase('tr').includes(q) && !String(ep.index).includes(q)) {
        return;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toc-item' + (currentEp && currentEp.id === ep.id ? ' active' : '');
      const savedPos = state.positions[ep.id] || 0;
      const done = !!state.completed[ep.id];
      const progressNote = done
        ? 'Tamamlandı'
        : savedPos > 5
          ? `Kaldığın yer: ${fmtTime(savedPos)}`
          : `${ep.word_count.toLocaleString('tr-TR')} kelime`;

      btn.innerHTML = `
        <span class="toc-num">${ep.index}</span>
        <span class="toc-info">
          <div class="toc-name">${escapeHtml(ep.title)}</div>
          <div class="toc-meta">${fmtTime(ep.duration_sec)} · ${progressNote}</div>
        </span>
        ${done ? '<span class="toc-done" title="Dinlendi">✓</span>' : ''}
      `;
      btn.addEventListener('click', () => {
        setDrawerOpen(false);
        loadEpisode(ep.id, { autoplay: false });
      });
      els.tocList.appendChild(btn);
    });
  }

  function escapeHtml(s) {
    return s.replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function setPlayUI(mode) {
    // Only toggle cleanly between 'playing' and 'paused' (no jarring spinner flash)
    const visualMode = mode === 'paused' ? 'paused' : 'playing';
    els.playBtn.dataset.mode = visualMode;
    els.playBtn.setAttribute(
      'aria-label',
      visualMode === 'playing' ? 'Duraklat' : 'Oynat'
    );
  }

  function updateMediaSession() {
    if (!('mediaSession' in navigator) || !currentEp) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: currentEp.title,
      album: manifest.title,
    });
    navigator.mediaSession.setActionHandler('play', () => els.audio.play().catch(() => {}));
    navigator.mediaSession.setActionHandler('pause', () => els.audio.pause());
    navigator.mediaSession.setActionHandler('seekbackward', () => stepSentence(-1));
    navigator.mediaSession.setActionHandler('seekforward', () => stepSentence(1));
    navigator.mediaSession.setActionHandler('previoustrack', () => stepEpisode(-1, { autoplay: true, fromStart: true }));
    navigator.mediaSession.setActionHandler('nexttrack', () => stepEpisode(1, { autoplay: true, fromStart: true }));
  }

  async function loadEpisode(epId, { autoplay = false, fromStart = false } = {}) {
    const ep = manifest.episodes.find((e) => e.id === epId) || manifest.episodes[0];
    if (!ep) return;

    const token = ++loadToken;

    if (rafId) cancelAnimationFrame(rafId);

    currentEp = ep;
    state.lastEpId = ep.id;
    saveState();

    if (location.hash !== `#${ep.id}`) {
      history.replaceState(null, '', `#${ep.id}`);
    }

    els.topbarChapter.textContent = `${ep.index}. ${ep.title}`;
    els.audioStatus.textContent = 'Yükleniyor…';
    els.chapterFooterNav.hidden = true;
    activeIdx = -1;
    lastActiveTop = -1;
    words = [];
    wordEls = [];
    sentenceStarts = [];
    pendingSeekTime = null;
    pendingAutoplay = false;
    userSeekedCurrentEp = false;
    cleanupMp3State();
    hideDot();

    els.chapterBody.innerHTML = `
      <div class="loading-skeleton">
        <div class="skel-line w-full"></div>
        <div class="skel-line w-11/12"></div>
        <div class="skel-line w-10/12"></div>
        <div class="skel-line w-full"></div>
        <div class="skel-line w-9/12"></div>
      </div>
    `;

    renderToc(els.tocSearch.value);
    window.scrollTo({ top: 0, behavior: 'instant' });

    // Start next chapter audio immediately during autoplay to preserve mobile playback session
    let startedEarly = false;
    if (autoplay && ep.audio_url) {
      startedEarly = true;
      els.audio.src = ep.audio_url;
      els.audio.playbackRate = state.speed;
      els.audio.currentTime = 0;
      setPlayUI('loading');
      els.audio.play().catch(() => {
        setPlayUI('paused');
      });
    } else {
      els.audio.pause();
      setPlayUI('paused');
    }

    try {
      const res = await fetch(`./${ep.aligned_path}?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (token !== loadToken) return;
      currentData = data;
    } catch (err) {
      if (token !== loadToken) return;
      els.chapterBody.innerHTML = `<p style="color:var(--ink-muted)">Bölüm yüklenemedi (${escapeHtml(err.message)}). İnternet bağlantınızı kontrol edip tekrar deneyin.</p>`;
      els.audioStatus.textContent = 'Hata';
      return;
    }

    words = currentData.words || [];
    buildSentenceStarts();
    renderWords();
    updateFooterNav();

    const audioUrl = currentData.audio_url || ep.audio_url;
    const dur = currentData.duration || ep.duration_sec;
    els.seekBar.max = String(dur);
    els.durTime.textContent = fmtTime(dur);

    const savedPos = fromStart ? 0 : (state.positions[ep.id] || 0);
    const startAt = savedPos > 3 && savedPos < dur - 5 ? savedPos : 0;

    // Immediately position the saved word & dot at the top of the screen on load
    if (startAt > 0) {
      const savedIdx = findWordAt(startAt);
      if (savedIdx >= 0) {
        setActive(savedIdx, false, false);
        scrollWordToTop(wordEls[savedIdx], false);
        updateDotPosition(startAt, true);
        if (document.fonts && document.fonts.ready) {
          document.fonts.ready.then(() => {
            if (token === loadToken && !userSeekedCurrentEp && els.audio.paused && wordEls[savedIdx]) {
              scrollWordToTop(wordEls[savedIdx], false);
              updateDotPosition(startAt, true);
            }
          });
        }
      }
    }

    // Fetch MP3 bytes in the background so any seek/word-click uses exact MP3 frame slicing (0.026s precision)
    prefetchMp3ForExactSeek(audioUrl, token, startAt);

    if (!startedEarly || (audioUrl && audioUrl !== ep.audio_url)) {
      els.audio.src = audioUrl;
      els.audio.playbackRate = state.speed;
      els.seekBar.value = String(startAt);
      els.curTime.textContent = fmtTime(startAt);

      els.audio.addEventListener(
        'loadedmetadata',
        () => {
          if (token !== loadToken) return;
          if (sliceBaseTime === 0 && isFinite(els.audio.duration)) {
            els.seekBar.max = String(els.audio.duration);
            els.durTime.textContent = fmtTime(els.audio.duration);
          }
          if (pendingSeekTime !== null) {
            const target = pendingSeekTime;
            pendingSeekTime = null;
            els.audio.currentTime = target;
            const idx = findWordAt(target);
            if (idx >= 0) {
              setActive(idx, false, false);
              updateDotPosition(target, true);
            }
          } else if (!userSeekedCurrentEp && sliceBaseTime === 0 && startAt > 0) {
            els.audio.currentTime = startAt;
            const idx = findWordAt(startAt);
            if (idx >= 0) {
              setActive(idx, false, false);
              scrollWordToTop(wordEls[idx], false);
              updateDotPosition(startAt, true);
            }
          }
          els.audioStatus.textContent = '';
          if (autoplay || pendingAutoplay) {
            pendingAutoplay = false;
            els.audio.play().catch(() => {});
          }
        },
        { once: true }
      );

      if (autoplay) {
        els.audio.play().catch(() => {});
      }
    } else {
      // Already playing from early start; sync word immediately
      const nowT = getPlaybackTime();
      els.seekBar.value = String(nowT);
      els.curTime.textContent = fmtTime(nowT);
      const idx = findWordAt(nowT);
      if (idx >= 0) setActive(idx, true, false);
    }

    els.audioStatus.textContent = '';
    updateMediaSession();
  }

  function renderWords() {
    wordEls = new Array(words.length);
    const paraMap = new Map();
    words.forEach((w, idx) => {
      if (!paraMap.has(w.p)) paraMap.set(w.p, []);
      paraMap.get(w.p).push({ ...w, idx });
    });

    const frag = document.createDocumentFragment();
    const normTitle = currentEp.title.toLocaleLowerCase('tr').replace(/['’`\-]/g, '').trim();

    paraMap.forEach((pWords, pIdx) => {
      const joined = pWords.map((w) => w.text).join(' ').trim();
      const pEl = document.createElement('p');

      if (joined === '﷽') {
        pEl.className = 'para-bismillah';
      } else if (pIdx === 0 && joined.toLocaleLowerCase('tr').replace(/['’`\-]/g, '').trim() === normTitle) {
        pEl.className = 'para-heading';
      } else if (pWords.length <= 6 && !/[.!?;:]$/.test(joined) && !ARABIC_RE.test(joined)) {
        pEl.className = 'para-heading';
      }

      pWords.forEach((w, i) => {
        const span = document.createElement('span');
        span.textContent = w.text;
        span.className = 'w' + (ARABIC_RE.test(w.text) ? ' ar' : '');
        span.dataset.idx = String(w.idx);
        pEl.appendChild(span);
        if (i < pWords.length - 1) {
          pEl.appendChild(document.createTextNode(' '));
        }
        wordEls[w.idx] = span;
      });
      frag.appendChild(pEl);
    });

    els.chapterBody.innerHTML = '';
    els.chapterBody.appendChild(frag);
  }

  // Event delegation for tapping any word
  els.chapterBody.addEventListener('click', (e) => {
    const span = e.target.closest('.w');
    if (!span) return;
    const idx = Number(span.dataset.idx);
    if (!Number.isFinite(idx) || !words[idx]) return;
    const targetTime = Math.max(0, words[idx].start - state.syncOffset);
    seekToExactTime(targetTime, {
      autoplay: true,
      snapIdx: idx,
      allowScroll: false,
      forceTop: false,
    });
  });

  function updateFooterNav() {
    const idx = manifest.episodes.findIndex((e) => e.id === currentEp.id);
    const prev = idx > 0 ? manifest.episodes[idx - 1] : null;
    const next = idx < manifest.episodes.length - 1 ? manifest.episodes[idx + 1] : null;

    els.footerPrevBtn.disabled = !prev;
    els.footerPrevName.textContent = prev ? prev.title : 'İlk bölüm';
    els.footerNextBtn.disabled = !next;
    els.footerNextName.textContent = next ? next.title : 'Son bölüm';
    els.chapterFooterNav.hidden = false;
  }

  function stepEpisode(delta, { autoplay = false, fromStart = false } = {}) {
    if (!manifest || !currentEp) return;
    const idx = manifest.episodes.findIndex((e) => e.id === currentEp.id);
    const target = manifest.episodes[idx + delta];
    if (target) loadEpisode(target.id, { autoplay, fromStart });
  }

  function findWordAt(t) {
    const target = t + state.syncOffset;
    let lo = 0;
    let hi = words.length - 1;
    let ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (words[mid].start <= target) {
        ans = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return ans;
  }

  function scrollWordToTop(el, smooth = true) {
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const targetY = Math.max(0, window.scrollY + rect.top - 16);
    programmaticScrollUntil = performance.now() + (smooth ? 600 : 120);
    window.scrollTo({ top: targetY, behavior: smooth ? 'smooth' : 'instant' });
  }

  // Page-turn auto-scroll:
  // Track calmly across the visible screen; once the active word reaches past the bottom
  // of the visible reading area, smoothly scroll so that the continuing line is at the very top.
  function scrollToWordIfNeeded(el, forceTop = false) {
    if (!el) return;
    if (!forceTop && performance.now() < programmaticScrollUntil) return;

    const rect = el.getBoundingClientRect();
    const vh = window.innerHeight;
    const dockH = els.playerDock ? els.playerDock.getBoundingClientRect().height : 96;
    const topSafe = 16;
    const bottomSafe = vh - dockH - 22;

    const passedBottom = rect.bottom > bottomSafe;
    const outOfView = forceTop && (rect.top < topSafe || rect.bottom > bottomSafe);

    if (passedBottom || outOfView) {
      scrollWordToTop(el, true);
    }
  }

  function hideDot() {
    dotCurX = null;
    dotCurY = null;
    dotLineGlide = null;
    if (!els.wordDot) return;
    els.wordDot.classList.remove('visible');
  }

  function getWordAnchor(idx) {
    const el = wordEls[idx];
    if (!el || !els.bookPage) return null;
    const pageRect = els.bookPage.getBoundingClientRect();
    const rects = el.getClientRects();
    const rect = rects.length > 0 ? rects[0] : el.getBoundingClientRect();
    const left = rect.left - pageRect.left;
    const width = rect.width;
    return {
      left,
      right: left + width,
      width,
      x: left + width / 2,
      top: rect.top - pageRect.top,
      y: rect.bottom - pageRect.top + state.dotOffset,
      lineY: rect.bottom - pageRect.top,
    };
  }

  function placeDot(x, y) {
    if (!els.wordDot) return;
    const r = state.dotSize / 2;
    els.wordDot.style.transform = `translate3d(${(x - r).toFixed(2)}px, ${(y - r).toFixed(2)}px, 0)`;
    els.wordDot.classList.add('visible');
  }

  function updateDotPosition(t, instant = false, now = performance.now()) {
    if (!state.dotEnabled || activeIdx < 0 || !wordEls[activeIdx]) {
      hideDot();
      return;
    }
    const curr = getWordAnchor(activeIdx);
    if (!curr) return;

    const w = words[activeIdx];
    const isRtl = w && ARABIC_RE.test(w.text);
    const startX = isRtl ? curr.right : curr.left;
    const endX = isRtl ? curr.left : curr.right;

    // Compute steady, constant-velocity target across the current word and the space into the next word
    const targetT = t + state.syncOffset;
    const wStart = w ? w.start : targetT;
    const wEnd = w ? Math.max(wStart + 0.08, w.end || wStart + 0.25) : targetT + 0.25;
    const nextW = words[activeIdx + 1];

    let tx = startX;
    let ty = curr.y;

    const next = nextW ? getWordAnchor(activeIdx + 1) : null;
    const gap = nextW ? nextW.start - wEnd : Infinity;
    const nextIsNewLine = !!(next && Math.abs(next.lineY - curr.lineY) >= 12);
    const nextIsRtl = nextW ? ARABIC_RE.test(nextW.text) : false;
    const nextStartX = next ? (nextIsRtl ? next.right : next.left) : endX;

    const wrapEligible = nextIsNewLine && !instant && state.dotSmooth && !els.audio.paused;
    let totalWrapDist = 0;
    let shellLeftOff = 0;
    let shellRightOff = 0;
    if (wrapEligible || (dotCurY !== null && Math.abs(ty - dotCurY) > 12)) {
      const pageRect = els.bookPage.getBoundingClientRect();
      const shellRect = els.readerShell ? els.readerShell.getBoundingClientRect() : pageRect;
      shellLeftOff = shellRect.left - pageRect.left - state.dotSize - 3;
      shellRightOff = shellRect.right - pageRect.left + state.dotSize + 3;
      if (wrapEligible) {
        const exitX = isRtl ? shellLeftOff : shellRightOff;
        const enterX = nextIsRtl ? shellRightOff : shellLeftOff;
        totalWrapDist = Math.abs(exitX - endX) + Math.abs(nextStartX - enterX);
      }
    }
    const desiredWrapSec = Math.min(0.38, 0.18 + totalWrapDist * 0.00055);
    const desiredWrapAudio = desiredWrapSec * Math.max(0.5, state.speed);

    // Finish the line's last word slightly early so the dot arrives right at the START of the next line's first word
    const wordDur = wEnd - wStart;
    const neededLead = wrapEligible ? Math.max(0, desiredWrapAudio - Math.max(0, gap)) : 0;
    const earlyLead = Math.min(neededLead, wordDur * 0.42, 0.30);
    const sweepEnd = Math.max(wStart + 0.06, wEnd - earlyLead);

    const timeUntilNext = nextW ? nextW.start - targetT : Infinity;
    const inPreWrap = wrapEligible && targetT > sweepEnd && timeUntilNext <= desiredWrapAudio + 0.04;

    if (targetT <= sweepEnd) {
      // Steady linear sweep from word start -> word end (eliminates stop-and-go speed changes)
      const wp = Math.min(1, Math.max(0, (targetT - wStart) / (sweepEnd - wStart)));
      tx = startX + (endX - startX) * wp;
    } else if (inPreWrap) {
      // Head-start transition directly to the exact START of the next line's first word
      tx = nextStartX;
      ty = next.y;
    } else if (next && !nextIsNewLine && gap > 0 && gap <= 0.65) {
      // Same line & follows soon: glide steadily across the space to next word's start
      const gp = Math.min(1, Math.max(0, (targetT - wEnd) / gap));
      tx = endX + (nextStartX - endX) * gp;
    } else {
      tx = endX;
    }

    // When snapping or non-smooth mode: keep the EXACT sub-word position (tx), never jumping back to word start on pause
    if (instant || !state.dotSmooth || els.audio.paused) {
      const snapX = state.dotSmooth ? tx : curr.x;
      dotCurX = snapX;
      dotCurY = ty;
      dotLineGlide = null;
      dotLastFrameTs = now;
      placeDot(snapX, ty);
      return;
    }

    if (dotCurX === null || dotCurY === null) {
      dotCurX = startX;
      dotCurY = ty;
      dotLastFrameTs = now;
      placeDot(startX, ty);
      return;
    }

    // Detect line wrap -> continuous wrap-around across page edges:
    // 1) Continue straight out the right page edge (left edge for RTL) and clip out of view
    // 2) Off-screen, instantly switch to the opposite page edge at the lower line's height (ty)
    // 3) Emerge smoothly from the left page edge (right edge for RTL) onto the exact start of the lower line's first word
    const lineDelta = Math.abs(ty - dotCurY);
    if (lineDelta > 12 && (!dotLineGlide || Math.abs(dotLineGlide.targetLineY - ty) > 12)) {
      const targetIsRtl = inPreWrap ? nextIsRtl : isRtl;
      const exitIsRtl = inPreWrap ? isRtl : targetIsRtl;
      const exitEdgeX = exitIsRtl ? shellLeftOff : shellRightOff;
      const enterEdgeX = targetIsRtl ? shellRightOff : shellLeftOff;
      const landStartX = inPreWrap ? nextStartX : startX;
      const dOut = Math.abs(exitEdgeX - dotCurX);
      const dIn = Math.abs(landStartX - enterEdgeX);
      const exitFrac = Math.min(0.75, Math.max(0.25, dOut / Math.max(1, dOut + dIn)));
      const fallbackMs = Math.min(380, 180 + (dOut + dIn) * 0.55) / Math.pow(Math.max(0.5, state.speed), 0.7);
      const remainingMs = inPreWrap
        ? (Math.max(0, nextW.start - targetT) / Math.max(0.5, state.speed)) * 1000
        : fallbackMs;
      const wrapDurMs = Math.min(420, Math.max(160, remainingMs));
      dotLineGlide = {
        fromX: dotCurX,
        fromY: dotCurY,
        exitEdgeX,
        enterEdgeX,
        exitFrac,
        startTs: now,
        durMs: wrapDurMs,
        targetLineY: ty,
      };
    }

    if (dotLineGlide) {
      const u = Math.min(1, (now - dotLineGlide.startTs) / dotLineGlide.durMs);
      // Aim at the exact start edge of the word on the new line (never mid-word)
      const landX = inPreWrap ? nextStartX : startX;
      const split = dotLineGlide.exitFrac;

      if (u < split) {
        // Phase 1: continue straight out past the right edge (left for RTL) at steady reading speed
        const uOut = u / split;
        dotCurX = dotLineGlide.fromX + (dotLineGlide.exitEdgeX - dotLineGlide.fromX) * uOut;
        dotCurY = dotLineGlide.fromY;
      } else {
        // Phase 2: emerge smoothly from the left edge (right for RTL) at ty right into landX
        const uIn = Math.min(1, (u - split) / (1 - split));
        dotCurX = dotLineGlide.enterEdgeX + (landX - dotLineGlide.enterEdgeX) * uIn;
        dotCurY = ty;
      }

      if (u >= 1) {
        dotLineGlide = null;
      }
    } else {
      // Consistent, gentle smoothing for fluid, even reading velocity
      const dt = Math.min(0.05, Math.max(0.004, (now - dotLastFrameTs) / 1000));
      const tau = 0.052;
      const alpha = 1 - Math.exp(-dt / tau);
      dotCurX += (tx - dotCurX) * alpha;
      dotCurY += (ty - dotCurY) * alpha;
    }

    dotLastFrameTs = now;
    placeDot(dotCurX, dotCurY);
  }

  function setActive(idx, allowScroll = true, forceTop = false) {
    const changed = idx !== activeIdx;
    if (!changed && !forceTop) return;
    if (activeIdx >= 0 && wordEls[activeIdx]) {
      wordEls[activeIdx].classList.remove('active');
    }
    activeIdx = idx;
    if (activeIdx >= 0 && wordEls[activeIdx]) {
      const el = wordEls[activeIdx];
      el.classList.add('active');
      if (allowScroll) {
        const top = el.offsetTop;
        if (forceTop || top !== lastActiveTop) {
          lastActiveTop = top;
          scrollToWordIfNeeded(el, forceTop);
        }
      }
      if (forceTop || !state.dotSmooth || els.audio.paused) {
        updateDotPosition(getPlaybackTime(), true);
      }
    } else {
      hideDot();
    }
  }

  function tick(now) {
    if (pendingSeekTime !== null) {
      if (!els.audio.paused) {
        rafId = requestAnimationFrame(tick);
      }
      return;
    }
    const t = getPlaybackTime();
    const idx = findWordAt(t);
    if (idx >= 0) setActive(idx, true, false);
    updateDotPosition(t, false, now);

    if (now - lastUiTs >= 250) {
      lastUiTs = now;
      els.curTime.textContent = fmtTime(t);
      if (!isSeeking) {
        els.seekBar.value = String(t);
      }
    }

    if (currentEp && now - lastSaveTs > 2000) {
      lastSaveTs = now;
      state.positions[currentEp.id] = Math.floor(t);
      saveState();
    }

    if (!els.audio.paused) {
      rafId = requestAnimationFrame(tick);
    }
  }

  function seekToExactTime(
    targetTime,
    { autoplay = false, snapIdx = -1, allowScroll = true, forceTop = true } = {}
  ) {
    const dur = getTotalDuration();
    const clamped = Math.max(0, dur > 0 ? Math.min(dur, targetTime) : targetTime);
    userSeekedCurrentEp = true;
    els.curTime.textContent = fmtTime(clamped);
    els.seekBar.value = String(clamped);

    const idx = snapIdx >= 0 ? snapIdx : findWordAt(clamped);
    if (idx >= 0) {
      setActive(idx, allowScroll, forceTop);
      updateDotPosition(clamped, true);
    }

    // Exact MP3 frame-sliced Blob playback (eliminates Chrome VBR seek drift completely)
    if (mp3Bytes && mp3Index && mp3Index.offsets.length > 0 && mp3Index.frameDur > 0) {
      const targetFrame = Math.min(
        mp3Index.offsets.length - 1,
        Math.max(0, Math.floor(clamped / mp3Index.frameDur))
      );
      // Include 1 preceding frame when possible so the MP3 bit reservoir is intact
      const startFrame = targetFrame > 0 ? targetFrame - 1 : 0;
      const byteOffset = mp3Index.offsets[startFrame];
      sliceBaseTime = startFrame * mp3Index.frameDur;

      if (activeBlobUrl) {
        URL.revokeObjectURL(activeBlobUrl);
      }
      const sliceBlob = new Blob([mp3Bytes.subarray(byteOffset)], { type: 'audio/mpeg' });
      activeBlobUrl = URL.createObjectURL(sliceBlob);
      pendingSeekTime = null;
      pendingAutoplay = false;

      els.audio.src = activeBlobUrl;
      els.audio.playbackRate = state.speed;
      if (autoplay) {
        setPlayUI('loading');
        els.audio.play().catch(() => {
          setPlayUI('paused');
        });
      } else {
        els.audio.pause();
        setPlayUI('paused');
      }
      return;
    }

    // Streaming fallback while background MP3 prefetch is still in flight
    if (els.audio.readyState >= 1) {
      pendingSeekTime = null;
      els.audio.currentTime = Math.max(0, clamped - sliceBaseTime);
      if (autoplay) {
        els.audio.play().catch(() => {});
      }
    } else {
      pendingSeekTime = clamped;
      pendingAutoplay = autoplay;
      if (autoplay) {
        setPlayUI('loading');
        els.audio.play().catch(() => {});
      }
    }
  }

  function stepSentence(delta) {
    if (!words.length || !sentenceStarts.length) return;
    const nowT = getPlaybackTime();
    const curWordIdx = activeIdx >= 0 ? activeIdx : Math.max(0, findWordAt(nowT));

    // Find current sentence index
    let sIdx = 0;
    for (let i = 0; i < sentenceStarts.length; i++) {
      if (sentenceStarts[i] <= curWordIdx) {
        sIdx = i;
      } else {
        break;
      }
    }

    let targetSIdx = sIdx;
    if (delta < 0) {
      const curSentStartT = words[sentenceStarts[sIdx]].start;
      // If more than 1.5s into the current sentence, restart it; otherwise go to previous sentence
      if (nowT - curSentStartT > 1.5) {
        targetSIdx = sIdx;
      } else {
        targetSIdx = Math.max(0, sIdx - 1);
      }
    } else if (delta > 0) {
      targetSIdx = Math.min(sentenceStarts.length - 1, sIdx + 1);
    }

    const targetWordIdx = sentenceStarts[targetSIdx];
    const targetTime = Math.max(0, words[targetWordIdx].start - state.syncOffset);
    const shouldPlay = !els.audio.paused;
    seekToExactTime(targetTime, {
      autoplay: shouldPlay,
      snapIdx: targetWordIdx,
      allowScroll: true,
      forceTop: true,
    });
  }

  // Audio events
  els.audio.addEventListener('waiting', () => {
    // Keep play button calm without flashing spinner or status text
  });
  els.audio.addEventListener('play', () => {
    setPlayUI('playing');
  });
  els.audio.addEventListener('playing', () => {
    setPlayUI('playing');
    els.audioStatus.textContent = '';
    els.audio.playbackRate = state.speed;
    dotLastFrameTs = performance.now();
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(tick);
  });
  els.audio.addEventListener('pause', () => {
    setPlayUI('paused');
    if (rafId) cancelAnimationFrame(rafId);
    if (currentEp) {
      state.positions[currentEp.id] = Math.floor(getPlaybackTime());
      saveState();
    }
  });
  els.audio.addEventListener('ended', () => {
    setPlayUI('paused');
    if (rafId) cancelAnimationFrame(rafId);
    if (currentEp) {
      state.completed[currentEp.id] = true;
      state.positions[currentEp.id] = 0;
      saveState();
      renderToc(els.tocSearch.value);
    }
    // Always auto-advance to the next chapter seamlessly
    stepEpisode(1, { autoplay: true, fromStart: true });
  });
  els.audio.addEventListener('error', () => {
    setPlayUI('paused');
    els.audioStatus.textContent = 'Ses yüklenemedi';
  });

  // Player controls
  els.playBtn.addEventListener('click', () => {
    els.playBtn.blur();
    if (els.audio.paused) {
      setPlayUI('loading');
      els.audio.play().catch(() => {
        setPlayUI('paused');
      });
    } else {
      els.audio.pause();
    }
  });

  els.rewBtn.addEventListener('click', () => stepSentence(-1));
  els.fwdBtn.addEventListener('click', () => stepSentence(1));

  els.seekBar.addEventListener('input', () => {
    isSeeking = true;
    els.curTime.textContent = fmtTime(Number(els.seekBar.value));
  });
  els.seekBar.addEventListener('change', () => {
    const t = Number(els.seekBar.value);
    isSeeking = false;
    seekToExactTime(t, {
      autoplay: !els.audio.paused,
      allowScroll: true,
      forceTop: true,
    });
  });

  // Navigation & drawer panels
  els.openTocBtn.addEventListener('click', () => setDrawerOpen(true));
  els.topbarTitleBtn.addEventListener('click', () => setDrawerOpen(true, 'toc'));
  els.closeTocBtn.addEventListener('click', () => setDrawerOpen(false));
  els.tocBackdrop.addEventListener('click', () => setDrawerOpen(false));
  els.tocSearch.addEventListener('input', () => renderToc(els.tocSearch.value));

  els.tabTocBtn.addEventListener('click', () => setDrawerTab('toc'));
  els.tabSettingsBtn.addEventListener('click', () => setDrawerTab('settings'));

  els.footerPrevBtn.addEventListener('click', () => stepEpisode(-1, { autoplay: false }));
  els.footerNextBtn.addEventListener('click', () => stepEpisode(1, { autoplay: false }));

  // Settings listeners
  document.querySelectorAll('[data-theme-pick]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.theme = btn.dataset.themePick;
      applyAppearance();
      saveState();
    });
  });

  document.querySelectorAll('[data-speed]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.speed = Number(btn.dataset.speed);
      applyAppearance();
      saveState();
    });
  });

  els.fontSizeRange.addEventListener('input', () => {
    state.fontSize = Number(els.fontSizeRange.value);
    applyAppearance();
    saveState();
  });
  els.fontDecBtn.addEventListener('click', () => {
    state.fontSize = Math.max(15, state.fontSize - 1);
    applyAppearance();
    saveState();
  });
  els.fontIncBtn.addEventListener('click', () => {
    state.fontSize = Math.min(32, state.fontSize + 1);
    applyAppearance();
    saveState();
  });

  els.lineHeightRange.addEventListener('input', () => {
    state.lineHeight = Number(els.lineHeightRange.value);
    applyAppearance();
    saveState();
  });

  els.justifyToggle.addEventListener('change', () => {
    state.justify = els.justifyToggle.checked;
    applyAppearance();
    saveState();
  });

  els.dotEnabledToggle.addEventListener('change', () => {
    state.dotEnabled = els.dotEnabledToggle.checked;
    applyAppearance();
    saveState();
  });

  els.dotSmoothToggle.addEventListener('change', () => {
    state.dotSmooth = els.dotSmoothToggle.checked;
    applyAppearance();
    saveState();
  });

  els.dotSizeRange.addEventListener('input', () => {
    state.dotSize = Number(els.dotSizeRange.value);
    applyAppearance();
    saveState();
  });

  els.dotOffsetRange.addEventListener('input', () => {
    state.dotOffset = Number(els.dotOffsetRange.value);
    applyAppearance();
    saveState();
  });

  els.dotOpacityRange.addEventListener('input', () => {
    state.dotOpacity = Number(els.dotOpacityRange.value);
    applyAppearance();
    saveState();
  });

  if (els.syncOffsetRange) {
    els.syncOffsetRange.addEventListener('input', () => {
      state.syncOffset = Number(els.syncOffsetRange.value);
      applyAppearance();
      saveState();
      const t = getPlaybackTime();
      const idx = findWordAt(t);
      if (idx >= 0) {
        setActive(idx, false, true);
        updateDotPosition(t, true);
      }
    });
  }

  document.querySelectorAll('[data-dot-color]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.dotColor = btn.dataset.dotColor;
      applyAppearance();
      saveState();
    });
  });

  window.addEventListener('resize', () => {
    updateDotPosition(getPlaybackTime(), true);
  }, { passive: true });

  // Keyboard shortcuts (desktop)
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.code === 'Space') {
      e.preventDefault();
      els.playBtn.click();
    } else if (e.code === 'ArrowLeft') {
      stepSentence(-1);
    } else if (e.code === 'ArrowRight') {
      stepSentence(1);
    } else if (e.code === 'Escape') {
      setDrawerOpen(false);
    }
  });

  let catalog = null;
  let currentBookId = BOOK_ID;

  async function loadBook(bookId, preferredEpId = null) {
    const entry =
      (catalog && catalog.books && catalog.books.find((b) => b.id === bookId)) ||
      (catalog && catalog.books && catalog.books[0]);
    const manifestPath = entry ? `./${entry.manifest_path}` : `./books/${bookId}/manifest.json`;

    try {
      const res = await fetch(`${manifestPath}?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      manifest = await res.json();
    } catch (err) {
      els.topbarChapter.textContent = 'Kitap yüklenemedi';
      els.chapterBody.innerHTML = `<p style="color:var(--ink-muted)">Manifest okunamadı: ${escapeHtml(err.message)}</p>`;
      return;
    }

    currentBookId = manifest.book_id || bookId;
    state.lastBookId = currentBookId;
    saveState();

    els.topbarBook.textContent = manifest.title;
    els.drawerBookTitle.textContent = manifest.title;
    els.tocSubtitle.textContent = `${manifest.episode_count} Bölüm · ${fmtTime(manifest.total_duration_sec)}`;
    if (els.bookSelect) els.bookSelect.value = currentBookId;

    const initialId =
      (preferredEpId && manifest.episodes.some((e) => e.id === preferredEpId) && preferredEpId) ||
      (state.lastEpId && manifest.episodes.some((e) => e.id === state.lastEpId) && state.lastEpId) ||
      (currentBookId === 'ikm' ? 'ikm-p02' : manifest.episodes[0].id);

    els.tocSearch.value = '';
    renderToc();
    loadEpisode(initialId, { autoplay: false });
  }

  if (els.bookSelect) {
    els.bookSelect.addEventListener('change', () => {
      loadBook(els.bookSelect.value);
    });
  }

  // Boot
  async function init() {
    applyAppearance();
    try {
      const res = await fetch(`./books/index.json?t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) {
        catalog = await res.json();
        if (catalog.books && catalog.books.length > 1 && els.bookSelect && els.bookSelectWrap) {
          els.bookSelect.innerHTML = '';
          catalog.books.forEach((b) => {
            const opt = document.createElement('option');
            opt.value = b.id;
            opt.textContent = `${b.title} (${b.episode_count} bölüm)`;
            els.bookSelect.appendChild(opt);
          });
          els.bookSelectWrap.hidden = false;
        }
      }
    } catch {
      // Fallback to single book
    }

    const hashId = location.hash.replace(/^#/, '');
    const hashBook = hashId ? hashId.split('-p')[0] : null;
    const validBooks = (catalog && catalog.books) ? catalog.books.map((b) => b.id) : [BOOK_ID];
    const initialBook =
      (hashBook && validBooks.includes(hashBook) && hashBook) ||
      (state.lastBookId && validBooks.includes(state.lastBookId) && state.lastBookId) ||
      validBooks[0];

    await loadBook(initialBook, hashId || null);
  }

  init();
})();
