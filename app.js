(() => {
  'use strict';

  const BOOK_ID = 'ikm';
  const STORAGE_KEY = 'risale_takip_v1';
  const ARABIC_RE = /[\u0600-\u06FF\uFB50-\uFDFF]/;
  const THEME_COLORS = { sepia: '#F7F2E7', light: '#FCFBF9', dark: '#131518' };

  // DOM refs
  const els = {
    html: document.documentElement,
    appScroll: document.getElementById('appScroll'),
    metaTheme: document.getElementById('metaThemeColor'),
    topbarBook: document.getElementById('topbarBook'),
    topbarChapter: document.getElementById('topbarChapter'),
    topbarTitleBtn: document.getElementById('topbarTitleBtn'),
    bookPage: document.getElementById('bookPage'),
    lineBar: document.getElementById('lineBar'),
    chapterBody: document.getElementById('chapterBody'),
    chapterFooterNav: document.getElementById('chapterFooterNav'),
    footerPrevBtn: document.getElementById('footerPrevBtn'),
    footerNextBtn: document.getElementById('footerNextBtn'),
    footerPrevName: document.getElementById('footerPrevName'),
    footerNextName: document.getElementById('footerNextName'),
    playerDock: document.getElementById('playerDock'),
    audio: document.getElementById('audio'),
    playBtn: document.getElementById('playBtn'),
    rewBtn: document.getElementById('rewBtn'),
    fwdBtn: document.getElementById('fwdBtn'),
    openSettingsBtn: document.getElementById('openSettingsBtn'),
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
    trackStyle: 'ink', // 'color' | 'ink' | 'shade' | 'bar'
    dotSize: 0.35,
    dotOffset: 2,
    dotOpacity: 0.45,
    dotColor: 'accent',
    lineStyleV1: true,
    boldStyleV1: true,
    inkDefaultV1: true,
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
  let lastSpokenIdx = -1;
  let lastBarTop = -1;
  let rafId = null;
  let programmaticScrollUntil = 0;
  let lastSaveTs = 0;
  let lastActiveTop = -1;
  let loadToken = 0;
  let dotCurX = null;
  const SUPPORTS_MSE_MP3 =
    typeof window !== 'undefined' &&
    typeof window.MediaSource !== 'undefined' &&
    typeof window.MediaSource.isTypeSupported === 'function' &&
    window.MediaSource.isTypeSupported('audio/mpeg');

  const MSE_INITIAL_STEPS = 12; // ~12s (~290 KB) for instant startup
  const MSE_CHUNK_STEPS = 35;   // ~35s (~850 KB) per subsequent read-ahead chunk
  const MSE_BUFFER_AHEAD_SEC = 22; // fetch next chunk only when <22s buffered ahead
  const MAX_CHUNK_CACHE_BYTES = 16 * 1024 * 1024; // 16 MB per-chapter in-memory LRU cache

  let dotCurY = null;
  let dotLastFrameTs = 0;
  let dotLineGlide = null;
  let pendingSeekTime = null;
  let pendingAutoplay = false;
  let userSeekedCurrentEp = false;
  let activeBlobUrl = null;
  let sliceBaseTime = 0;
  let sentenceStarts = [];

  // Per-chapter streaming state (0 bytes downloaded until user plays or seeks)
  let currentAudioUrl = null;
  let currentMp3Seek = null;
  let stagedStartAt = 0;
  let streamStarted = false;
  let mseStreamSeq = 0;
  let mseState = null;
  let lastBufferCheckTs = 0;
  let chunkCache = new Map();
  let chunkCacheBytes = 0;

  function getPlaybackTime() {
    if (!streamStarted && stagedStartAt > 0) {
      return stagedStartAt;
    }
    return sliceBaseTime + (els.audio.currentTime || 0);
  }

  function getTotalDuration() {
    return (
      (currentData && currentData.duration) ||
      (currentEp && currentEp.duration_sec) ||
      (isFinite(els.audio.duration) ? els.audio.duration : 0)
    );
  }

  function teardownMseStream() {
    mseStreamSeq++;
    if (mseState) {
      if (mseState.ctrl) {
        try { mseState.ctrl.abort(); } catch {}
      }
      if (mseState.mediaSource && mseState.mediaSource.readyState === 'open') {
        try { mseState.mediaSource.endOfStream(); } catch {}
      }
      mseState = null;
    }
    if (activeBlobUrl) {
      URL.revokeObjectURL(activeBlobUrl);
      activeBlobUrl = null;
    }
  }

  function cleanupMp3State() {
    teardownMseStream();
    currentAudioUrl = null;
    currentMp3Seek = null;
    stagedStartAt = 0;
    streamStarted = false;
    sliceBaseTime = 0;
    chunkCache.clear();
    chunkCacheBytes = 0;
  }

  function canUseMseRange() {
    return (
      SUPPORTS_MSE_MP3 &&
      !!currentAudioUrl &&
      !!currentMp3Seek &&
      Array.isArray(currentMp3Seek.offsets) &&
      currentMp3Seek.offsets.length > 0 &&
      currentMp3Seek.frame_dur > 0 &&
      currentMp3Seek.step > 0
    );
  }

  function cachePutChunk(key, buf) {
    if (chunkCache.has(key)) return;
    while (chunkCacheBytes + buf.byteLength > MAX_CHUNK_CACHE_BYTES && chunkCache.size > 0) {
      const oldestKey = chunkCache.keys().next().value;
      const oldest = chunkCache.get(oldestKey);
      chunkCache.delete(oldestKey);
      if (oldest) chunkCacheBytes -= oldest.byteLength;
    }
    chunkCache.set(key, buf);
    chunkCacheBytes += buf.byteLength;
  }

  async function fetchMp3RangeChunk(url, seek, idxA, idxB, signal) {
    const key = `${idxA}-${idxB}`;
    const cached = chunkCache.get(key);
    if (cached) {
      // Refresh LRU order
      chunkCache.delete(key);
      chunkCache.set(key, cached);
      return cached;
    }
    const startByte = seek.offsets[idxA];
    const endByte = (idxB < seek.offsets.length ? seek.offsets[idxB] : seek.end) - 1;
    const res = await fetch(url, {
      headers: { Range: `bytes=${startByte}-${endByte}` },
      signal,
    });
    if (!res.ok && res.status !== 206) {
      throw new Error(`HTTP ${res.status}`);
    }
    let buf = await res.arrayBuffer();
    if (res.status === 200 && buf.byteLength > endByte + 1) {
      buf = buf.slice(startByte, endByte + 1);
    }
    cachePutChunk(key, buf);
    return buf;
  }

  function appendToSourceBuffer(sb, buf) {
    return new Promise((resolve, reject) => {
      const onEnd = () => {
        sb.removeEventListener('updateend', onEnd);
        sb.removeEventListener('error', onErr);
        resolve();
      };
      const onErr = (e) => {
        sb.removeEventListener('updateend', onEnd);
        sb.removeEventListener('error', onErr);
        reject(e);
      };
      sb.addEventListener('updateend', onEnd);
      sb.addEventListener('error', onErr);
      try {
        sb.appendBuffer(buf);
      } catch (err) {
        sb.removeEventListener('updateend', onEnd);
        sb.removeEventListener('error', onErr);
        reject(err);
      }
    });
  }

  function removeFromSourceBuffer(sb, start, end) {
    return new Promise((resolve) => {
      if (end <= start) return resolve();
      const onEnd = () => {
        sb.removeEventListener('updateend', onEnd);
        resolve();
      };
      sb.addEventListener('updateend', onEnd);
      try {
        sb.remove(start, end);
      } catch {
        sb.removeEventListener('updateend', onEnd);
        resolve();
      }
    });
  }

  function getBufferedEndAt(localTime) {
    const b = els.audio.buffered;
    if (!b || !b.length) return 0;
    for (let i = 0; i < b.length; i++) {
      if (localTime >= b.start(i) - 0.5 && localTime <= b.end(i) + 0.5) {
        return b.end(i);
      }
    }
    return b.end(b.length - 1);
  }

  function isTimeBufferedInMse(targetTime) {
    if (!mseState || !streamStarted || targetTime < sliceBaseTime - 0.05) return false;
    const localT = Math.max(0, targetTime - sliceBaseTime);
    const b = els.audio.buffered;
    if (!b || !b.length) return false;
    for (let i = 0; i < b.length; i++) {
      const margin = mseState.eof ? 0 : 0.25;
      if (localT >= b.start(i) && localT <= b.end(i) - margin) {
        return true;
      }
    }
    return false;
  }

  async function pumpMseChunks(st) {
    if (!st || st.id !== mseStreamSeq || st.fetching || st.eof || !st.sb) return;
    const offsets = st.seek.offsets;
    if (st.nextIdx >= offsets.length) {
      st.eof = true;
      if (st.mediaSource.readyState === 'open' && !st.sb.updating) {
        try { st.mediaSource.endOfStream(); } catch {}
      }
      return;
    }

    st.fetching = true;
    const idxA = st.nextIdx;
    const stepCount = st.chunksAppended === 0 ? MSE_INITIAL_STEPS : MSE_CHUNK_STEPS;
    const idxB = Math.min(offsets.length, idxA + stepCount);
    const ctrl = new AbortController();
    st.ctrl = ctrl;

    try {
      const buf = await fetchMp3RangeChunk(st.url, st.seek, idxA, idxB, ctrl.signal);
      if (st.id !== mseStreamSeq || ctrl.signal.aborted || st.mediaSource.readyState !== 'open') {
        return;
      }

      // Append to SourceBuffer (evict old played audio if QuotaExceededError)
      try {
        await appendToSourceBuffer(st.sb, buf);
      } catch (err) {
        if (err && err.name === 'QuotaExceededError' && els.audio.currentTime > 20) {
          await removeFromSourceBuffer(st.sb, 0, els.audio.currentTime - 15);
          if (st.id !== mseStreamSeq || st.mediaSource.readyState !== 'open') return;
          await appendToSourceBuffer(st.sb, buf);
        } else {
          throw err;
        }
      }

      if (st.id !== mseStreamSeq) return;
      st.nextIdx = idxB;
      st.chunksAppended++;

      // Apply exact sub-second offset right after the first chunk lands (0.000s VBR drift)
      if (st.chunksAppended === 1) {
        if (st.intraOffset > 0.01) {
          try {
            els.audio.currentTime = st.intraOffset;
          } catch {}
        }
        if (st.wantAutoplay && els.audio.paused) {
          els.audio.play().catch(() => {
            setPlayUI('paused');
          });
        }
      }

      if (st.nextIdx >= offsets.length) {
        st.eof = true;
        if (st.mediaSource.readyState === 'open' && !st.sb.updating) {
          try { st.mediaSource.endOfStream(); } catch {}
        }
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      // Graceful fallback to direct streaming if Range/MSE fails on this network
      if (st.id === mseStreamSeq && st.chunksAppended === 0 && currentAudioUrl) {
        const fallbackTarget = sliceBaseTime + st.intraOffset;
        const wantPlay = st.wantAutoplay;
        teardownMseStream();
        startDirectStreamAt(fallbackTarget, { autoplay: wantPlay });
      }
    } finally {
      if (st.ctrl === ctrl) st.ctrl = null;
      st.fetching = false;
    }

    // If still below buffer-ahead threshold while playing, queue one more chunk
    if (st.id === mseStreamSeq && !st.eof && !els.audio.paused) {
      maybeBufferAhead(true);
    }
  }

  function maybeBufferAhead(force = false) {
    if (!mseState || mseState.id !== mseStreamSeq || mseState.fetching || mseState.eof || !mseState.sb) {
      return;
    }
    const now = performance.now();
    if (!force && now - lastBufferCheckTs < 400) return;
    lastBufferCheckTs = now;

    const localT = els.audio.currentTime || 0;
    const bufEnd = getBufferedEndAt(localT);
    const ahead = bufEnd - localT;
    if (ahead < MSE_BUFFER_AHEAD_SEC) {
      pumpMseChunks(mseState);
    }
  }

  function startDirectStreamAt(targetTime, { autoplay = false } = {}) {
    if (!currentAudioUrl) return;
    teardownMseStream();
    sliceBaseTime = 0;
    streamStarted = true;
    pendingSeekTime = targetTime > 0 ? targetTime : null;
    pendingAutoplay = autoplay;
    els.audio.src = currentAudioUrl;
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
  }

  function startMseStreamAt(targetTime, { autoplay = false } = {}) {
    if (!canUseMseRange()) {
      startDirectStreamAt(targetTime, { autoplay });
      return;
    }

    const seek = currentMp3Seek;
    const stepDur = seek.step * seek.frame_dur;
    const dur = getTotalDuration();
    const clamped = Math.max(0, dur > 0 ? Math.min(dur - 0.1, targetTime) : targetTime);
    const startIdx = Math.max(0, Math.min(seek.offsets.length - 1, Math.floor(clamped / stepDur)));

    teardownMseStream();
    const id = mseStreamSeq;
    sliceBaseTime = startIdx * stepDur;
    const intraOffset = Math.max(0, clamped - sliceBaseTime);
    streamStarted = true;
    pendingSeekTime = null;
    pendingAutoplay = false;

    const ms = new MediaSource();
    activeBlobUrl = URL.createObjectURL(ms);

    const st = {
      id,
      url: currentAudioUrl,
      seek,
      mediaSource: ms,
      sb: null,
      nextIdx: startIdx,
      intraOffset,
      wantAutoplay: autoplay,
      chunksAppended: 0,
      fetching: false,
      eof: false,
      ctrl: null,
    };
    mseState = st;

    ms.addEventListener(
      'sourceopen',
      () => {
        if (st.id !== mseStreamSeq) return;
        try {
          const sb = ms.addSourceBuffer('audio/mpeg');
          try { sb.mode = 'sequence'; } catch {}
          st.sb = sb;
          pumpMseChunks(st);
        } catch {
          teardownMseStream();
          startDirectStreamAt(clamped, { autoplay });
        }
      },
      { once: true }
    );

    els.audio.src = activeBlobUrl;
    els.audio.playbackRate = state.speed;
    if (autoplay) {
      setPlayUI('loading');
      // Call play() synchronously inside user gesture so mobile autoplay policy stays unlocked
      els.audio.play().catch(() => {
        // Will retry right after first chunk appends if play() rejected before data arrived
      });
    } else {
      els.audio.pause();
      setPlayUI('paused');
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
      let raw = localStorage.getItem(STORAGE_KEY);
      if (!raw && window.NurBridge && typeof window.NurBridge.loadState === 'function') {
        const nativeRaw = window.NurBridge.loadState();
        if (nativeRaw) {
          raw = nativeRaw;
          try { localStorage.setItem(STORAGE_KEY, raw); } catch {}
        }
      }
      if (!raw) return { ...defaultState };
      const parsed = JSON.parse(raw);
      const merged = {
        ...defaultState,
        ...parsed,
        positions: parsed.positions || {},
        completed: parsed.completed || {},
      };
      // Migrate old +0.18s default lead to 0.00s so tracker does not run ahead of speech
      if (!parsed.syncV2) {
        merged.syncOffset = 0.0;
        merged.syncV2 = true;
      }
      // Migrate old floating-dot / underline sizing to subtle word-boldness default
      if (!parsed.boldStyleV1) {
        merged.dotSize = 0.35;
        merged.boldStyleV1 = true;
      }
      // Migrate default tracking style to ink fill (Mürekkep dolumu)
      if (!parsed.inkDefaultV1) {
        merged.trackStyle = 'ink';
        merged.inkDefaultV1 = true;
      }
      // Ensure existing localStorage state is backed up to native Android SharedPreferences
      if (window.NurBridge && typeof window.NurBridge.saveState === 'function') {
        try { window.NurBridge.saveState(JSON.stringify(merged)); } catch {}
      }
      return merged;
    } catch {
      return { ...defaultState };
    }
  }

  function saveState() {
    try {
      const raw = JSON.stringify(state);
      localStorage.setItem(STORAGE_KEY, raw);
      if (window.NurBridge && typeof window.NurBridge.saveState === 'function') {
        window.NurBridge.saveState(raw);
      }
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
    document.documentElement.style.setProperty('--bold-spread', `${state.dotSize}px`);
    if (els.bookPage) {
      els.bookPage.classList.toggle('tracking-on', Boolean(state.dotEnabled));
      els.bookPage.classList.toggle('tracking-smooth', Boolean(state.dotSmooth));
      els.bookPage.setAttribute('data-track-style', state.trackStyle || 'ink');
    }

    els.fontSizeRange.value = String(state.fontSize);
    els.fontSizeVal.textContent = `${state.fontSize} px`;
    els.lineHeightRange.value = String(state.lineHeight);
    els.lineHeightVal.textContent = state.lineHeight.toFixed(2);
    els.justifyToggle.checked = state.justify;
    els.audio.playbackRate = state.speed;

    els.dotEnabledToggle.checked = state.dotEnabled;
    els.dotSettingsSub.classList.toggle('disabled', !state.dotEnabled);
    els.dotSmoothToggle.checked = state.dotSmooth;
    if (els.dotSizeRange && els.dotSizeVal) {
      els.dotSizeRange.value = String(state.dotSize);
      els.dotSizeVal.textContent = `${Number(state.dotSize).toFixed(2)} px`;
    }
    if (els.dotOffsetRange && els.dotOffsetVal) {
      els.dotOffsetRange.value = String(state.dotOffset);
      els.dotOffsetVal.textContent = `${state.dotOffset} px`;
    }
    if (els.dotOpacityRange && els.dotOpacityVal) {
      els.dotOpacityRange.value = String(state.dotOpacity);
      els.dotOpacityVal.textContent = `%${Math.round(state.dotOpacity * 100)}`;
    }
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
    document.querySelectorAll('[data-track-style]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.trackStyle === (state.trackStyle || 'ink'));
    });

    updateLineBar(true);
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
    navigator.mediaSession.setActionHandler('play', () => {
      if (!streamStarted && currentAudioUrl) {
        startMseStreamAt(stagedStartAt, { autoplay: true });
      } else {
        els.audio.play().catch(() => {});
        maybeBufferAhead(true);
      }
    });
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
    (els.appScroll || window).scrollTo({ top: 0, behavior: 'instant' });

    els.audio.pause();
    els.audio.removeAttribute('src');
    els.audio.load();
    setPlayUI(autoplay ? 'loading' : 'paused');

    try {
      const res = await fetch(`./${ep.aligned_path}?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (token !== loadToken) return;
      currentData = data;
    } catch (err) {
      if (token !== loadToken) return;
      setPlayUI('paused');
      els.chapterBody.innerHTML = `<p style="color:var(--ink-muted)">Bölüm yüklenemedi (${escapeHtml(err.message)}). İnternet bağlantınızı kontrol edip tekrar deneyin.</p>`;
      return;
    }

    words = currentData.words || [];
    buildSentenceStarts();
    renderWords();
    updateFooterNav();

    const audioUrl = currentData.audio_url || ep.audio_url;
    const dur = currentData.duration || ep.duration_sec;

    const savedPos = fromStart ? 0 : (state.positions[ep.id] || 0);
    const startAt = savedPos > 3 && savedPos < dur - 5 ? savedPos : 0;

    currentAudioUrl = audioUrl;
    currentMp3Seek = currentData.mp3_seek || null;
    stagedStartAt = startAt;
    streamStarted = false;

    // Immediately position the saved word & dot at the top of the screen on load (0 audio bytes downloaded)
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

    // Fallback metadata handler for direct-stream mode (when MSE audio/mpeg is unavailable)
    els.audio.addEventListener(
      'loadedmetadata',
      () => {
        if (token !== loadToken || mseState) return;
        if (pendingSeekTime !== null) {
          const target = pendingSeekTime;
          pendingSeekTime = null;
          els.audio.currentTime = target;
          const idx = findWordAt(target);
          if (idx >= 0) {
            setActive(idx, false, false);
            updateDotPosition(target, true);
          }
        }
        if (pendingAutoplay) {
          pendingAutoplay = false;
          els.audio.play().catch(() => {});
        }
      },
      { once: true }
    );

    if (autoplay && audioUrl) {
      startMseStreamAt(startAt, { autoplay: true });
    }

    updateMediaSession();
  }

  function renderWords() {
    wordEls = new Array(words.length);
    lastSpokenIdx = -1;
    lastBarTop = -1;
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
    const scroller = els.appScroll;
    const rect = el.getBoundingClientRect();
    programmaticScrollUntil = performance.now() + (smooth ? 600 : 120);
    if (scroller) {
      const scrollerRect = scroller.getBoundingClientRect();
      const targetY = Math.max(0, scroller.scrollTop + (rect.top - scrollerRect.top) - 16);
      scroller.scrollTo({ top: targetY, behavior: smooth ? 'smooth' : 'instant' });
    } else {
      const targetY = Math.max(0, window.scrollY + rect.top - 16);
      window.scrollTo({ top: targetY, behavior: smooth ? 'smooth' : 'instant' });
    }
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
    lastSpokenIdx = -1;
    lastBarTop = -1;
    if (els.bookPage) els.bookPage.classList.remove('has-active');
    if (els.lineBar) els.lineBar.classList.remove('visible');
  }

  function syncSpokenWords(idx) {
    if (els.bookPage) els.bookPage.classList.toggle('has-active', idx >= 0);
    if (idx < 0) {
      for (let k = 0; k <= lastSpokenIdx; k++) {
        if (wordEls[k]) wordEls[k].classList.remove('spoken');
      }
      lastSpokenIdx = -1;
      return;
    }
    if (idx > lastSpokenIdx) {
      for (let k = Math.max(0, lastSpokenIdx + 1); k <= idx; k++) {
        if (wordEls[k]) wordEls[k].classList.add('spoken');
      }
    } else if (idx < lastSpokenIdx) {
      for (let k = idx + 1; k <= lastSpokenIdx; k++) {
        if (wordEls[k]) wordEls[k].classList.remove('spoken');
      }
    }
    lastSpokenIdx = idx;
  }

  function updateLineBar(instant = false) {
    if (!els.lineBar || !els.bookPage) return;
    if (!state.dotEnabled || state.trackStyle !== 'bar' || activeIdx < 0 || !wordEls[activeIdx]) {
      els.lineBar.classList.remove('visible');
      return;
    }
    const el = wordEls[activeIdx];
    const pageRect = els.bookPage.getBoundingClientRect();
    const rects = el.getClientRects();
    const rect = rects.length > 0 ? rects[0] : el.getBoundingClientRect();
    const barTop = rect.top - pageRect.top + 3;
    const barHeight = Math.max(14, rect.height - 6);
    if (!instant && Math.abs(barTop - lastBarTop) < 6) {
      els.lineBar.classList.add('visible');
      return;
    }
    lastBarTop = barTop;
    if (instant) {
      els.lineBar.style.transition = 'none';
      els.lineBar.style.height = `${barHeight.toFixed(1)}px`;
      els.lineBar.style.transform = `translate3d(0, ${barTop.toFixed(1)}px, 0)`;
      els.lineBar.classList.add('visible');
      // Force reflow so subsequent line changes animate smoothly
      void els.lineBar.offsetHeight;
      els.lineBar.style.transition = '';
    } else {
      els.lineBar.style.height = `${barHeight.toFixed(1)}px`;
      els.lineBar.style.transform = `translate3d(0, ${barTop.toFixed(1)}px, 0)`;
      els.lineBar.classList.add('visible');
    }
  }

  function updateDotPosition(t, instant = false) {
    if (instant) updateLineBar(true);
  }

  function setActive(idx, allowScroll = true, forceTop = false) {
    const changed = idx !== activeIdx;
    if (!changed && !forceTop) return;
    if (activeIdx >= 0 && wordEls[activeIdx]) {
      wordEls[activeIdx].classList.remove('active');
    }
    activeIdx = idx;
    syncSpokenWords(activeIdx);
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
      updateLineBar(forceTop || !state.dotSmooth);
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
    maybeBufferAhead();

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
    stagedStartAt = clamped;

    const idx = snapIdx >= 0 ? snapIdx : findWordAt(clamped);
    if (idx >= 0) {
      setActive(idx, allowScroll, forceTop);
      updateDotPosition(clamped, true);
    }

    // If paused and stream hasn't started yet and user isn't requesting playback, download 0 bytes
    if (!autoplay && !streamStarted) {
      if (currentEp) {
        state.positions[currentEp.id] = Math.floor(clamped);
        saveState();
      }
      return;
    }

    // Fast path: target time is already buffered in current MSE stream (0 ms, 0 bytes)
    if (isTimeBufferedInMse(clamped)) {
      const localT = Math.max(0, clamped - sliceBaseTime);
      try {
        els.audio.currentTime = localT;
      } catch {}
      if (autoplay) {
        if (els.audio.paused) {
          setPlayUI('loading');
          els.audio.play().catch(() => {
            setPlayUI('paused');
          });
        }
        maybeBufferAhead(true);
      } else {
        els.audio.pause();
        setPlayUI('paused');
      }
      return;
    }

    // Range-chunked MSE stream starting right at the target word's exact MP3 frame (~290 KB initial chunk)
    if (canUseMseRange()) {
      startMseStreamAt(clamped, { autoplay });
      return;
    }

    // Direct-stream fallback (e.g. iOS Safari where audio/mpeg MSE is unavailable)
    if (!streamStarted) {
      startDirectStreamAt(clamped, { autoplay });
      return;
    }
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
    maybeBufferAhead(true);
  });
  els.audio.addEventListener('timeupdate', () => {
    // Ensures read-ahead chunking keeps running even when screen is locked (rAF throttled)
    if (!els.audio.paused) {
      maybeBufferAhead();
    }
  });
  els.audio.addEventListener('play', () => {
    setPlayUI('playing');
  });
  els.audio.addEventListener('playing', () => {
    setPlayUI('playing');
    els.audio.playbackRate = state.speed;
    dotLastFrameTs = performance.now();
    maybeBufferAhead();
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
  });

  // Player controls
  els.playBtn.addEventListener('click', () => {
    els.playBtn.blur();
    if (els.audio.paused) {
      if (!streamStarted && currentAudioUrl) {
        startMseStreamAt(stagedStartAt, { autoplay: true });
        return;
      }
      setPlayUI('loading');
      els.audio.play().catch(() => {
        setPlayUI('paused');
      });
      maybeBufferAhead(true);
    } else {
      els.audio.pause();
    }
  });

  els.rewBtn.addEventListener('click', () => stepSentence(-1));
  els.fwdBtn.addEventListener('click', () => stepSentence(1));

  // Navigation & drawer panels
  els.openSettingsBtn.addEventListener('click', () => setDrawerOpen(true, 'settings'));
  els.openTocBtn.addEventListener('click', () => setDrawerOpen(true, 'toc'));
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

  if (els.dotSizeRange) {
    els.dotSizeRange.addEventListener('input', () => {
      state.dotSize = Number(els.dotSizeRange.value);
      applyAppearance();
      saveState();
    });
  }

  if (els.dotOffsetRange) {
    els.dotOffsetRange.addEventListener('input', () => {
      state.dotOffset = Number(els.dotOffsetRange.value);
      applyAppearance();
      saveState();
    });
  }

  if (els.dotOpacityRange) {
    els.dotOpacityRange.addEventListener('input', () => {
      state.dotOpacity = Number(els.dotOpacityRange.value);
      applyAppearance();
      saveState();
    });
  }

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

  document.querySelectorAll('[data-track-style]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.trackStyle = btn.dataset.trackStyle;
      applyAppearance();
      saveState();
    });
  });

  window.addEventListener('resize', () => {
    updateLineBar(true);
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
