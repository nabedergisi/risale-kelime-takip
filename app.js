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
    topCurtain: document.getElementById('topCurtain'),
    bottomCurtain: document.getElementById('bottomCurtain'),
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
    ambientAudioA: document.getElementById('ambientAudioA'),
    ambientAudioB: document.getElementById('ambientAudioB'),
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
    tabBooksBtn: document.getElementById('tabBooksBtn'),
    tabSettingsBtn: document.getElementById('tabSettingsBtn'),
    tocPanel: document.getElementById('tocPanel'),
    booksPanel: document.getElementById('booksPanel'),
    settingsPanel: document.getElementById('settingsPanel'),
    bookSelectWrap: document.getElementById('bookSelectWrap'),
    bookSwitchBtn: document.getElementById('bookSwitchBtn'),
    bookSwitchName: document.getElementById('bookSwitchName'),
    booksSearch: document.getElementById('booksSearch'),
    booksList: document.getElementById('booksList'),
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
    ambientEnabledToggle: document.getElementById('ambientEnabledToggle'),
    ambientCacheStatus: document.getElementById('ambientCacheStatus'),
    ambientSettingsSub: document.getElementById('ambientSettingsSub'),
    ambientVolRange: document.getElementById('ambientVolRange'),
    ambientVolVal: document.getElementById('ambientVolVal'),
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

  const AMBIENT_AUDIO_SRC = './audio/tren-yagmur.mp3';
  const AMBIENT_CACHE_NAME = 'risale-kelime-takip-media-v1';

  // Persistent state
  const defaultState = {
    theme: 'sepia',
    fontSize: 20,
    lineHeight: 1.9,
    syncOffset: 0.0,
    syncV2: true,
    justify: false,
    speed: 1.0,
    ambientEnabled: false,
    ambientVolume: 0.35,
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
  let tapSnapGuard = null;
  let lastSpokenIdx = -1;
  let lastBarTop = -1;
  let lineEndTriggerTime = Infinity;
  let lineEndAdvanced = false;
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
  const MSE_FETCH_TIMEOUT_MS = 15000; // abort stalled mobile HTTP Range fetch after 15s
  const MSE_MAX_CHUNK_RETRIES = 2;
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

  // Playback resilience & stall watchdog state
  let wantPlaying = false;
  let lastAudioAdvanceTime = -1;
  let lastAudioAdvanceTs = 0;
  let lastRecoveryTs = 0;
  let stallWatchdogTimer = null;
  let consecutiveMseRecoveries = 0;
  let ignorePauseUntil = 0;
  let streamTransitioning = false;

  // Smooth scroll & edge-curtain state
  let scrollAnimId = null;
  let scrollSettleTimer = null;
  let effectiveBottomSafe = null;

  // Offline/instant-start SWR Cache API + next-chapter preloader + cached word line tops
  const DATA_CACHE_NAME = 'nur-data-v1';
  const DATA_CACHE_MAX_ENTRIES = 80;
  const SUPPORTS_CACHE_API = typeof window !== 'undefined' && 'caches' in window;
  let preloadedNext = null;
  let preloadInFlightEpId = null;
  let wordTops = null;

  function invalidateWordTops() {
    wordTops = null;
  }

  function getWordTop(idx) {
    if (idx < 0 || idx >= wordEls.length || !wordEls[idx]) return -1;
    if (!wordTops || wordTops.length !== wordEls.length) {
      const tops = new Int32Array(wordEls.length);
      for (let i = 0; i < wordEls.length; i++) {
        tops[i] = wordEls[i] ? wordEls[i].offsetTop : -1;
      }
      wordTops = tops;
    }
    return wordTops[idx];
  }

  async function trimDataCache(cache) {
    try {
      const keys = await cache.keys();
      if (keys.length > DATA_CACHE_MAX_ENTRIES) {
        const excess = keys.length - DATA_CACHE_MAX_ENTRIES;
        for (let i = 0; i < excess; i++) {
          await cache.delete(keys[i]);
        }
      }
    } catch {
      // Non-fatal
    }
  }

  // Stale-While-Revalidate JSON fetch: returns cached copy in ~0ms (also works offline)
  // and silently refreshes the cache in the background; calls onRevalidate(freshData) if content changed.
  async function fetchJsonSwr(cleanUrl, { onRevalidate = null } = {}) {
    if (SUPPORTS_CACHE_API) {
      try {
        const cache = await caches.open(DATA_CACHE_NAME);
        const cached = await cache.match(cleanUrl);
        if (cached) {
          const cachedText = await cached.text();
          const data = JSON.parse(cachedText);
          // Silent background revalidation
          fetch(cleanUrl, { cache: 'no-cache' })
            .then(async (res) => {
              if (!res || !res.ok) return;
              const freshText = await res.clone().text();
              await cache.put(cleanUrl, res);
              trimDataCache(cache);
              if (onRevalidate && freshText !== cachedText) {
                try {
                  onRevalidate(JSON.parse(freshText));
                } catch {}
              }
            })
            .catch(() => {});
          return data;
        }
        const res = await fetch(cleanUrl, { cache: 'no-cache' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        cache.put(cleanUrl, res.clone()).then(() => trimDataCache(cache)).catch(() => {});
        return await res.json();
      } catch (err) {
        // If Cache API fails (e.g. private mode quota), fall through to direct fetch
        if (err && /^HTTP \d+/.test(err.message)) throw err;
      }
    }
    const res = await fetch(cleanUrl, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  }

  async function fetchStandaloneRangeChunk(url, seek, idxA, idxB) {
    const startByte = seek.offsets[idxA];
    const endByte = (idxB < seek.offsets.length ? seek.offsets[idxB] : seek.end) - 1;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), MSE_FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        headers: { Range: `bytes=${startByte}-${endByte}` },
        signal: ctrl.signal,
      });
      if (!res.ok && res.status !== 206) throw new Error(`HTTP ${res.status}`);
      let buf = await res.arrayBuffer();
      if (res.status === 200 && buf.byteLength > endByte + 1) {
        buf = buf.slice(startByte, endByte + 1);
      }
      return buf;
    } finally {
      clearTimeout(timer);
    }
  }

  function maybePreloadNextEpisode(currentTime) {
    if (!manifest || !currentEp || !currentData) return;
    const dur = getTotalDuration();
    if (!(dur > 25 && dur - currentTime <= 20)) return;
    const idx = manifest.episodes.findIndex((e) => e.id === currentEp.id);
    const nextEp = idx >= 0 ? manifest.episodes[idx + 1] : null;
    if (!nextEp) return;
    if (preloadInFlightEpId === nextEp.id) return;
    if (preloadedNext && preloadedNext.epId === nextEp.id) return;

    preloadInFlightEpId = nextEp.id;
    const targetBookId = currentBookId;

    (async () => {
      try {
        const nextData = await fetchJsonSwr(`./${nextEp.aligned_path}`);
        if (targetBookId !== currentBookId) return;
        const entry = {
          epId: nextEp.id,
          data: nextData,
          firstChunkKey: null,
          firstChunkBuf: null,
        };
        preloadedNext = entry;

        const nextAudioUrl = nextData.audio_url || nextEp.audio_url;
        const nextSeek = nextData.mp3_seek;
        if (
          SUPPORTS_MSE_MP3 &&
          nextAudioUrl &&
          nextSeek &&
          Array.isArray(nextSeek.offsets) &&
          nextSeek.offsets.length > 0
        ) {
          const idxB = Math.min(nextSeek.offsets.length, MSE_INITIAL_STEPS);
          const buf = await fetchStandaloneRangeChunk(nextAudioUrl, nextSeek, 0, idxB);
          if (preloadedNext === entry && targetBookId === currentBookId) {
            entry.firstChunkKey = `0-${idxB}`;
            entry.firstChunkBuf = buf;
          }
        }
      } catch {
        // Silent background preload; never interrupt current playback
      } finally {
        if (preloadInFlightEpId === nextEp.id) {
          preloadInFlightEpId = null;
        }
      }
    })();
  }

  function getPlaybackTime() {
    if (!streamStarted && stagedStartAt > 0) {
      return stagedStartAt;
    }
    if (pendingSeekTime !== null) {
      return pendingSeekTime;
    }
    if (mseState && mseState.chunksAppended === 0) {
      return sliceBaseTime + (mseState.intraOffset || 0);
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
    if (els.audio.muted) {
      els.audio.muted = false;
    }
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
    wantPlaying = false;
    consecutiveMseRecoveries = 0;
    ignorePauseUntil = 0;
    streamTransitioning = false;
    tapSnapGuard = null;
    stopStallWatchdog();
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

  async function fetchMp3RangeChunk(url, seek, idxA, idxB, parentSignal) {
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

    const localCtrl = new AbortController();
    let timedOut = false;
    const onParentAbort = () => localCtrl.abort();
    if (parentSignal) {
      if (parentSignal.aborted) {
        const abortErr = new Error('Aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
    const timer = setTimeout(() => {
      timedOut = true;
      localCtrl.abort();
    }, MSE_FETCH_TIMEOUT_MS);

    try {
      const res = await fetch(url, {
        headers: { Range: `bytes=${startByte}-${endByte}` },
        signal: localCtrl.signal,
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
    } catch (err) {
      if (timedOut) {
        throw new Error('Range fetch timeout');
      }
      throw err;
    } finally {
      clearTimeout(timer);
      if (parentSignal) parentSignal.removeEventListener('abort', onParentAbort);
    }
  }

  function waitSourceBufferIdle(sb) {
    if (!sb || !sb.updating) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        sb.removeEventListener('updateend', finish);
        sb.removeEventListener('error', finish);
        sb.removeEventListener('abort', finish);
        resolve();
      };
      const timer = setTimeout(finish, 5000);
      sb.addEventListener('updateend', finish);
      sb.addEventListener('error', finish);
      sb.addEventListener('abort', finish);
    });
  }

  function appendToSourceBuffer(sb, buf) {
    return new Promise((resolve, reject) => {
      const onEnd = () => {
        sb.removeEventListener('updateend', onEnd);
        sb.removeEventListener('error', onErr);
        sb.removeEventListener('abort', onErr);
        resolve();
      };
      const onErr = (e) => {
        sb.removeEventListener('updateend', onEnd);
        sb.removeEventListener('error', onErr);
        sb.removeEventListener('abort', onErr);
        reject(e);
      };
      sb.addEventListener('updateend', onEnd);
      sb.addEventListener('error', onErr);
      sb.addEventListener('abort', onErr);
      try {
        sb.appendBuffer(buf);
      } catch (err) {
        sb.removeEventListener('updateend', onEnd);
        sb.removeEventListener('error', onErr);
        sb.removeEventListener('abort', onErr);
        reject(err);
      }
    });
  }

  function removeFromSourceBuffer(sb, start, end) {
    return new Promise((resolve) => {
      if (end <= start) return resolve();
      let done = false;
      const onEnd = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        sb.removeEventListener('updateend', onEnd);
        sb.removeEventListener('error', onEnd);
        sb.removeEventListener('abort', onEnd);
        resolve();
      };
      const timer = setTimeout(onEnd, 5000);
      sb.addEventListener('updateend', onEnd);
      sb.addEventListener('error', onEnd);
      sb.addEventListener('abort', onEnd);
      try {
        sb.remove(start, end);
      } catch {
        onEnd();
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

  function nudgePastMseGap(cur) {
    const b = els.audio.buffered;
    if (!b || b.length < 2) return false;
    for (let i = 0; i < b.length; i++) {
      const s = b.start(i);
      if (s > cur + 0.01 && s - cur <= 1.5) {
        try {
          els.audio.currentTime = s + 0.02;
          return true;
        } catch {
          return false;
        }
      }
    }
    return false;
  }

  function recoverPlayback() {
    if (!currentAudioUrl || !wantPlaying) return;
    const now = performance.now();
    if (now - lastRecoveryTs < 4000) return;
    lastRecoveryTs = now;
    const resumeAt = getPlaybackTime();
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    lastAudioAdvanceTime = -1;
    lastAudioAdvanceTs = now;
    streamTransitioning = true;
    ignorePauseUntil = now + 2500;
    if (canUseMseRange() && consecutiveMseRecoveries < 2) {
      consecutiveMseRecoveries++;
      startMseStreamAt(resumeAt, { autoplay: true });
    } else {
      teardownMseStream();
      startDirectStreamAt(resumeAt, { autoplay: true });
    }
  }

  function startStallWatchdog() {
    if (stallWatchdogTimer) return;
    lastAudioAdvanceTime = els.audio.currentTime || 0;
    lastAudioAdvanceTs = performance.now();
    stallWatchdogTimer = setInterval(() => {
      if (!wantPlaying || !currentAudioUrl) {
        stopStallWatchdog();
        return;
      }
      if (els.audio.error) {
        recoverPlayback();
        return;
      }
      const cur = els.audio.currentTime || 0;
      const now = performance.now();
      if (Math.abs(cur - lastAudioAdvanceTime) > 0.05) {
        lastAudioAdvanceTime = cur;
        lastAudioAdvanceTs = now;
        consecutiveMseRecoveries = 0;
        return;
      }
      // Audio time has not moved while playback is desired
      const stalledMs = now - lastAudioAdvanceTs;
      if (stalledMs > 2500 && mseState && !els.audio.paused && nudgePastMseGap(cur)) {
        lastAudioAdvanceTs = now;
        return;
      }
      if (stalledMs > 6500) {
        if (mseState && !mseState.eof) {
          if (mseState.mediaSource.readyState !== 'open') {
            recoverPlayback();
          } else if (!mseState.fetching && stalledMs <= 14000) {
            maybeBufferAhead(true);
            if (els.audio.paused) {
              els.audio.play().catch(() => {});
            }
          } else if (stalledMs > 14000) {
            recoverPlayback();
          }
        } else if (stalledMs > 10000) {
          recoverPlayback();
        }
      }
    }, 2000);
  }

  function stopStallWatchdog() {
    if (stallWatchdogTimer) {
      clearInterval(stallWatchdogTimer);
      stallWatchdogTimer = null;
    }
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
      let buf = null;
      let lastErr = null;
      for (let attempt = 0; attempt <= MSE_MAX_CHUNK_RETRIES; attempt++) {
        if (st.id !== mseStreamSeq || ctrl.signal.aborted || st.mediaSource.readyState !== 'open') {
          return;
        }
        try {
          buf = await fetchMp3RangeChunk(st.url, st.seek, idxA, idxB, ctrl.signal);
          lastErr = null;
          break;
        } catch (err) {
          if (err && err.name === 'AbortError') return;
          lastErr = err;
          if (attempt < MSE_MAX_CHUNK_RETRIES) {
            await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
          }
        }
      }
      if (lastErr || !buf) throw lastErr || new Error('Chunk fetch failed');

      if (st.id !== mseStreamSeq || ctrl.signal.aborted || st.mediaSource.readyState !== 'open') {
        return;
      }

      await waitSourceBufferIdle(st.sb);
      if (st.id !== mseStreamSeq || st.mediaSource.readyState !== 'open') return;

      // Proactively evict played audio >30s behind playhead so Chromium's ~12MB (~8-10 min)
      // audio SourceBuffer quota is never exceeded during long listening sessions
      const playhead = els.audio.currentTime || 0;
      if (playhead > 45 && st.sb.buffered && st.sb.buffered.length > 0) {
        const removeEnd = playhead - 30;
        if (st.sb.buffered.start(0) < removeEnd - 10) {
          await removeFromSourceBuffer(st.sb, 0, removeEnd);
          await waitSourceBufferIdle(st.sb);
          if (st.id !== mseStreamSeq || st.mediaSource.readyState !== 'open') return;
        }
      }

      // Append to SourceBuffer (evict more aggressively if QuotaExceededError still occurs)
      try {
        await appendToSourceBuffer(st.sb, buf);
      } catch (err) {
        if (err && err.name === 'QuotaExceededError' && els.audio.currentTime > 12) {
          await removeFromSourceBuffer(st.sb, 0, Math.max(0, els.audio.currentTime - 10));
          await waitSourceBufferIdle(st.sb);
          if (st.id !== mseStreamSeq || st.mediaSource.readyState !== 'open') return;
          await appendToSourceBuffer(st.sb, buf);
        } else {
          throw err;
        }
      }

      if (st.id !== mseStreamSeq) return;
      st.nextIdx = idxB;
      st.chunksAppended++;
      st.consecutiveFetchErrors = 0;

      // Apply exact sub-second offset right after the first chunk lands (0.000s VBR drift)
      if (st.chunksAppended === 1) {
        if (st.intraOffset > 0.01) {
          try {
            els.audio.currentTime = st.intraOffset;
          } catch {}
        }
        if (st.mutedForSeek) {
          st.mutedForSeek = false;
          let unmuted = false;
          const finishUnmute = () => {
            if (unmuted) return;
            unmuted = true;
            if (st.id === mseStreamSeq) {
              els.audio.muted = false;
            }
          };
          if (els.audio.seeking) {
            els.audio.addEventListener('seeked', finishUnmute, { once: true });
            setTimeout(finishUnmute, 180);
          } else {
            finishUnmute();
          }
        }
        if (st.wantAutoplay && els.audio.paused) {
          els.audio.play().catch((err) => {
            if (err && err.name === 'AbortError') return;
            if (err && err.name === 'NotAllowedError') {
              streamTransitioning = false;
              wantPlaying = false;
              stopStallWatchdog();
              setPlayUI('paused');
            }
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
      // Keep MSE alive on transient network errors while buffered audio is still available
      const isSourceBufferErr = err && (err.name === 'QuotaExceededError' || err.type === 'error');
      const localT = els.audio.currentTime || 0;
      const bufferedAhead = getBufferedEndAt(localT) - localT;
      if (
        st.id === mseStreamSeq &&
        st.chunksAppended > 0 &&
        st.mediaSource.readyState === 'open' &&
        !isSourceBufferErr &&
        bufferedAhead > 2 &&
        (st.consecutiveFetchErrors || 0) < 2
      ) {
        st.consecutiveFetchErrors = (st.consecutiveFetchErrors || 0) + 1;
      } else if (st.id === mseStreamSeq && currentAudioUrl) {
        // Graceful fallback to direct streaming if Range/MSE fails at startup OR mid-playback
        const fallbackTarget = st.chunksAppended === 0
          ? sliceBaseTime + st.intraOffset
          : getPlaybackTime();
        const shouldPlay = st.chunksAppended === 0 ? st.wantAutoplay : (wantPlaying || !els.audio.paused);
        teardownMseStream();
        startDirectStreamAt(fallbackTarget, { autoplay: shouldPlay });
      }
    } finally {
      if (st.ctrl === ctrl) st.ctrl = null;
      st.fetching = false;
    }

    // If still below buffer-ahead threshold while playing, queue one more chunk
    if (
      st.id === mseStreamSeq &&
      !st.eof &&
      !(st.consecutiveFetchErrors > 0) &&
      (wantPlaying || !els.audio.paused)
    ) {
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
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    streamTransitioning = autoplay;
    ignorePauseUntil = autoplay ? performance.now() + 2500 : 0;
    teardownMseStream();
    sliceBaseTime = 0;
    streamStarted = true;
    wantPlaying = autoplay;
    pendingSeekTime = targetTime > 0 ? targetTime : null;
    pendingAutoplay = autoplay;
    els.audio.src = currentAudioUrl;
    els.audio.playbackRate = state.speed;
    if (autoplay) {
      setPlayUI('loading');
      startStallWatchdog();
      els.audio.play().catch((err) => {
        // Ignore AbortError or premature play() before loadedmetadata resolves
        if ((err && err.name === 'AbortError') || pendingAutoplay) return;
        streamTransitioning = false;
        wantPlaying = false;
        stopStallWatchdog();
        setPlayUI('paused');
      });
    } else {
      stopStallWatchdog();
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
    let startIdx = Math.max(0, Math.min(seek.offsets.length - 1, Math.floor(clamped / stepDur)));
    // Keep >= 0.25s (~10 MP3 frames) before intraOffset so MP3 bit reservoir & decoder are primed
    if (startIdx > 0 && clamped - startIdx * stepDur < 0.25) {
      startIdx -= 1;
    }

    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    streamTransitioning = autoplay;
    ignorePauseUntil = autoplay ? performance.now() + 2500 : 0;
    teardownMseStream();
    const id = mseStreamSeq;
    sliceBaseTime = startIdx * stepDur;
    const intraOffset = Math.max(0, clamped - sliceBaseTime);
    const muteForSeek = autoplay && intraOffset > 0.01;
    streamStarted = true;
    wantPlaying = autoplay;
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
      mutedForSeek: muteForSeek,
      wantAutoplay: autoplay,
      chunksAppended: 0,
      consecutiveFetchErrors: 0,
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
      startStallWatchdog();
      if (muteForSeek) {
        els.audio.muted = true;
      }
      // Call play() synchronously inside user gesture so mobile autoplay policy stays unlocked
      els.audio.play().catch(() => {
        // Will retry right after first chunk appends if play() rejected before data arrived
      });
    } else {
      stopStallWatchdog();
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
    state.speed = 1.0;
    els.audio.playbackRate = 1.0;

    if (els.ambientEnabledToggle) {
      els.ambientEnabledToggle.checked = Boolean(state.ambientEnabled);
    }
    if (els.ambientSettingsSub) {
      els.ambientSettingsSub.classList.toggle('disabled', !state.ambientEnabled);
    }
    if (els.ambientVolRange && els.ambientVolVal) {
      const vol = Math.min(1, Math.max(0.05, Number(state.ambientVolume) || 0.35));
      els.ambientVolRange.value = vol.toFixed(2);
      els.ambientVolVal.textContent = `%${Math.round(vol * 100)}`;
    }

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
    document.querySelectorAll('[data-track-style]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.trackStyle === (state.trackStyle || 'ink'));
    });

    invalidateWordTops();
    updateLineBar(true);
    updateEdgeCurtains();
  }

  // Dual-deck A/B gapless ambient engine (Tren & Yağmur) with equal-power crossfade
  const AMBIENT_CROSSFADE_LEAD_SEC = 4.5;
  const AMBIENT_CROSSFADE_MS = 3500;
  const ambientDecks = [els.ambientAudioA, els.ambientAudioB].filter(Boolean);
  let ambientActiveIdx = 0;
  let ambientDeckGains = [1, 0];
  let ambientMasterGain = 0;
  let ambientLoaded = false;
  let ambientLoadPromise = null;
  let ambientBlobUrl = null;
  let ambientStatusTimer = null;
  let ambientStandbyUnlocked = false;
  let ambientPlaying = false;
  let ambientCrossfading = false;
  let ambientCrossfadeTimer = null;
  let ambientFadeTimer = null;

  function setAmbientCacheStatus(mode) {
    const el = els.ambientCacheStatus;
    if (!el) return;
    if (ambientStatusTimer) {
      clearTimeout(ambientStatusTimer);
      ambientStatusTimer = null;
    }
    if (mode === 'loading') {
      el.dataset.state = 'loading';
      el.innerHTML = '<span class="ambient-cache-spinner" aria-hidden="true"></span><span>İniyor…</span>';
      el.hidden = false;
    } else if (mode === 'done') {
      el.dataset.state = 'done';
      el.textContent = 'Bitti';
      el.hidden = false;
      ambientStatusTimer = setTimeout(() => {
        el.hidden = true;
        el.textContent = '';
        delete el.dataset.state;
        ambientStatusTimer = null;
      }, 1800);
    } else {
      el.hidden = true;
      el.textContent = '';
      delete el.dataset.state;
    }
  }

  function getAmbientTargetVol() {
    return Math.min(1, Math.max(0.05, Number(state.ambientVolume) || 0.35));
  }

  function applyAmbientVolumes() {
    const targetVol = getAmbientTargetVol();
    for (let i = 0; i < ambientDecks.length; i++) {
      const deck = ambientDecks[i];
      if (!deck) continue;
      deck.volume = Math.min(1, Math.max(0, ambientDeckGains[i] * ambientMasterGain * targetVol));
    }
  }

  function assignAmbientSrc(src) {
    for (const deck of ambientDecks) {
      deck.src = src;
      deck.preload = 'auto';
    }
    ambientLoaded = true;
  }

  function ensureAmbientLoaded() {
    if (ambientLoaded || ambientDecks.length < 2) return Promise.resolve();
    if (ambientLoadPromise) return ambientLoadPromise;

    ambientLoadPromise = (async () => {
      if (SUPPORTS_CACHE_API) {
        try {
          const cache = await caches.open(AMBIENT_CACHE_NAME);
          const cached = await cache.match(AMBIENT_AUDIO_SRC);
          if (cached) {
            const blob = await cached.blob();
            ambientBlobUrl = URL.createObjectURL(blob);
            assignAmbientSrc(ambientBlobUrl);
            return;
          }
          setAmbientCacheStatus('loading');
          const res = await fetch(AMBIENT_AUDIO_SRC);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          await cache.put(AMBIENT_AUDIO_SRC, res.clone());
          const blob = await res.blob();
          ambientBlobUrl = URL.createObjectURL(blob);
          assignAmbientSrc(ambientBlobUrl);
          setAmbientCacheStatus('done');
          return;
        } catch {
          setAmbientCacheStatus('idle');
        }
      }
      assignAmbientSrc(AMBIENT_AUDIO_SRC);
    })().finally(() => {
      ambientLoadPromise = null;
    });

    return ambientLoadPromise;
  }

  function unlockAmbientStandby() {
    if (ambientStandbyUnlocked || ambientDecks.length < 2) return;
    const standby = ambientDecks[1 - ambientActiveIdx];
    if (!standby || !standby.paused) return;
    ambientStandbyUnlocked = true;
    standby.muted = true;
    standby.volume = 0;
    const p = standby.play();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        if (!ambientCrossfading) {
          standby.pause();
          standby.currentTime = 0;
        }
        standby.muted = false;
        applyAmbientVolumes();
      }).catch(() => {
        standby.muted = false;
        ambientStandbyUnlocked = false;
      });
    } else {
      if (!ambientCrossfading) {
        standby.pause();
        standby.currentTime = 0;
      }
      standby.muted = false;
    }
  }

  function cancelAmbientCrossfade() {
    if (ambientCrossfadeTimer) {
      clearInterval(ambientCrossfadeTimer);
      ambientCrossfadeTimer = null;
    }
    ambientCrossfading = false;
  }

  function startAmbientCrossfade() {
    if (ambientCrossfading || !ambientPlaying || ambientDecks.length < 2) return;
    const fromIdx = ambientActiveIdx;
    const toIdx = 1 - fromIdx;
    const fromDeck = ambientDecks[fromIdx];
    const toDeck = ambientDecks[toIdx];
    ambientCrossfading = true;
    ambientDeckGains[fromIdx] = 1;
    ambientDeckGains[toIdx] = 0;
    toDeck.muted = false;
    try {
      toDeck.currentTime = 0;
    } catch (_) {}
    applyAmbientVolumes();

    const p = toDeck.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {
        ambientCrossfading = false;
      });
    }

    const startTs = performance.now();
    ambientCrossfadeTimer = setInterval(() => {
      if (!ambientPlaying) {
        cancelAmbientCrossfade();
        return;
      }
      const prog = Math.min(1, (performance.now() - startTs) / AMBIENT_CROSSFADE_MS);
      const angle = prog * Math.PI * 0.5;
      ambientDeckGains[fromIdx] = Math.cos(angle);
      ambientDeckGains[toIdx] = Math.sin(angle);
      applyAmbientVolumes();

      if (prog >= 1) {
        clearInterval(ambientCrossfadeTimer);
        ambientCrossfadeTimer = null;
        ambientCrossfading = false;
        ambientDeckGains[fromIdx] = 0;
        ambientDeckGains[toIdx] = 1;
        ambientActiveIdx = toIdx;
        applyAmbientVolumes();
        fromDeck.pause();
        try {
          fromDeck.currentTime = 0;
        } catch (_) {}
      }
    }, 40);
  }

  function checkAmbientCrossfade() {
    if (!ambientPlaying || ambientCrossfading || ambientDecks.length < 2) return;
    const active = ambientDecks[ambientActiveIdx];
    if (!active || active.paused) return;
    const dur = active.duration;
    if (isFinite(dur) && dur > 15 && dur - active.currentTime <= AMBIENT_CROSSFADE_LEAD_SEC) {
      startAmbientCrossfade();
    }
  }

  ambientDecks.forEach((deck, idx) => {
    deck.addEventListener('timeupdate', () => {
      if (idx === ambientActiveIdx) checkAmbientCrossfade();
    });
    // Safety fallback if a deck ever reaches ended (e.g. heavy background throttling)
    deck.addEventListener('ended', () => {
      if (ambientPlaying && idx === ambientActiveIdx && !ambientCrossfading) {
        const nextIdx = 1 - idx;
        ambientActiveIdx = nextIdx;
        ambientDeckGains[idx] = 0;
        ambientDeckGains[nextIdx] = 1;
        const nextDeck = ambientDecks[nextIdx];
        if (nextDeck) {
          try {
            nextDeck.currentTime = 0;
          } catch (_) {}
          applyAmbientVolumes();
          nextDeck.play().catch(() => {});
        }
      }
    });
  });

  function fadeAmbientMaster(targetGain, durationMs, onDone) {
    if (ambientFadeTimer) {
      clearInterval(ambientFadeTimer);
      ambientFadeTimer = null;
    }
    const startGain = ambientMasterGain;
    const clampedTarget = Math.min(1, Math.max(0, targetGain));
    if (durationMs <= 0 || Math.abs(clampedTarget - startGain) < 0.005) {
      ambientMasterGain = clampedTarget;
      applyAmbientVolumes();
      if (onDone) onDone();
      return;
    }
    const startTs = performance.now();
    ambientFadeTimer = setInterval(() => {
      const t = Math.min(1, (performance.now() - startTs) / durationMs);
      ambientMasterGain = startGain + (clampedTarget - startGain) * t;
      applyAmbientVolumes();
      if (t >= 1) {
        clearInterval(ambientFadeTimer);
        ambientFadeTimer = null;
        ambientMasterGain = clampedTarget;
        applyAmbientVolumes();
        if (onDone) onDone();
      }
    }, 25);
  }

  function syncAmbientAudio({ immediate = false, fromGesture = false } = {}) {
    if (ambientDecks.length < 2) return;
    const shouldPlay = Boolean(state.ambientEnabled) && (wantPlaying || !els.audio.paused);

    if (shouldPlay) {
      ambientPlaying = true;
      if (!ambientLoaded) {
        ensureAmbientLoaded().then(() => {
          if (ambientPlaying) syncAmbientAudio({ immediate, fromGesture: true });
        });
        return;
      }
      const active = ambientDecks[ambientActiveIdx];
      const standby = ambientDecks[1 - ambientActiveIdx];
      if (!ambientCrossfading) {
        ambientDeckGains[ambientActiveIdx] = 1;
        ambientDeckGains[1 - ambientActiveIdx] = 0;
      }
      if (fromGesture) unlockAmbientStandby();

      if (active.paused) {
        if (immediate) ambientMasterGain = 1;
        applyAmbientVolumes();
        const p = active.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            if (ambientPlaying) {
              fadeAmbientMaster(1, immediate ? 0 : 350);
            }
          }).catch(() => {});
        } else {
          fadeAmbientMaster(1, immediate ? 0 : 350);
        }
      } else {
        fadeAmbientMaster(1, immediate ? 0 : 120);
      }
      if (standby && !ambientCrossfading && !standby.paused && ambientStandbyUnlocked) {
        standby.pause();
      }
    } else {
      ambientPlaying = false;
      const anyPlaying = ambientDecks.some((d) => !d.paused);
      if (anyPlaying) {
        fadeAmbientMaster(0, immediate ? 0 : 250, () => {
          if (!ambientPlaying) {
            cancelAmbientCrossfade();
            ambientDecks.forEach((d) => d.pause());
          }
        });
      } else {
        cancelAmbientCrossfade();
        ambientMasterGain = 0;
        applyAmbientVolumes();
      }
    }
  }

  // Snapshot current live playback time so fihrist always shows up-to-date progress without app restart
  function syncLivePosition() {
    if (!currentEp) return;
    const liveTime = getPlaybackTime();
    if (Number.isFinite(liveTime) && liveTime > 0) {
      state.positions[currentEp.id] = Math.floor(liveTime);
    }
  }

  // Drawer helpers
  function setDrawerTab(tab) {
    const isToc = tab === 'toc';
    const isBooks = tab === 'books';
    const isSettings = tab === 'settings';

    els.tabTocBtn.classList.toggle('active', isToc);
    els.tabTocBtn.setAttribute('aria-selected', String(isToc));
    if (els.tabBooksBtn) {
      els.tabBooksBtn.classList.toggle('active', isBooks);
      els.tabBooksBtn.setAttribute('aria-selected', String(isBooks));
    }
    els.tabSettingsBtn.classList.toggle('active', isSettings);
    els.tabSettingsBtn.setAttribute('aria-selected', String(isSettings));

    els.tocPanel.hidden = !isToc;
    if (els.booksPanel) els.booksPanel.hidden = !isBooks;
    els.settingsPanel.hidden = !isSettings;

    if (isToc) {
      syncLivePosition();
      renderToc(els.tocSearch.value);
    } else if (isBooks) {
      syncLivePosition();
      renderBooksPanel(els.booksSearch ? els.booksSearch.value : '');
    }
  }

  function setDrawerOpen(open, tab = null) {
    if (open) syncLivePosition();
    if (tab) {
      setDrawerTab(tab);
    } else if (open && !els.tocPanel.hidden) {
      renderToc(els.tocSearch.value);
    } else if (open && els.booksPanel && !els.booksPanel.hidden) {
      renderBooksPanel(els.booksSearch ? els.booksSearch.value : '');
    }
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
      const isActive = Boolean(currentEp && currentEp.id === ep.id);
      btn.className = 'toc-item' + (isActive ? ' active' : '');
      const savedPos = isActive
        ? Math.max(state.positions[ep.id] || 0, Math.floor(getPlaybackTime() || 0))
        : (state.positions[ep.id] || 0);
      const isDone = Boolean(state.completed && state.completed[ep.id]);
      const dur = ep.duration_sec || 0;
      const pct = (dur > 0 && savedPos > 5)
        ? Math.min(99, Math.max(1, Math.round((savedPos / dur) * 100)))
        : (isDone ? 100 : 0);

      const progressNote = savedPos > 5
        ? `Kaldığın yer: ${fmtTime(savedPos)}${pct ? ` (%${pct})` : ''}`
        : isDone
          ? 'Tamamlandı'
          : `${ep.word_count.toLocaleString('tr-TR')} kelime`;

      const progressBarHtml = pct > 0 && !isDone
        ? `<div class="toc-progress"><div class="toc-progress-fill" style="width:${pct}%"></div></div>`
        : '';

      btn.innerHTML = `
        <span class="toc-num">${ep.index}</span>
        <span class="toc-info">
          <div class="toc-name">${escapeHtml(ep.title)}</div>
          <div class="toc-meta">${fmtTime(dur)} · ${progressNote}</div>
          ${progressBarHtml}
        </span>
        ${isDone ? '<span class="toc-done" aria-label="Tamamlandı">✓</span>' : ''}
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
    if (els.playerDock) els.playerDock.dataset.mode = visualMode;
    els.playBtn.setAttribute(
      'aria-label',
      visualMode === 'playing' ? 'Duraklat' : 'Oynat'
    );
    requestAnimationFrame(() => updateEdgeCurtains());
  }

  function updateMediaSession() {
    if (!('mediaSession' in navigator) || !currentEp) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: currentEp.title,
      album: manifest.title,
    });
    navigator.mediaSession.setActionHandler('play', () => {
      wantPlaying = true;
      if (!streamStarted && currentAudioUrl) {
        startMseStreamAt(stagedStartAt, { autoplay: true });
      } else {
        startStallWatchdog();
        els.audio.play().catch(() => recoverPlayback());
        maybeBufferAhead(true);
      }
    });
    navigator.mediaSession.setActionHandler('pause', () => {
      streamTransitioning = false;
      ignorePauseUntil = 0;
      pendingAutoplay = false;
      wantPlaying = false;
      stopStallWatchdog();
      els.audio.pause();
    });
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

    els.topbarChapter.textContent = ep.title;
    els.chapterFooterNav.hidden = true;
    activeIdx = -1;
    lastActiveTop = -1;
    words = [];
    wordEls = [];
    invalidateWordTops();
    sentenceStarts = [];
    pendingSeekTime = null;
    pendingAutoplay = false;
    userSeekedCurrentEp = false;
    cancelScrollAnim();
    clearEdgeCurtains();

    const pre = preloadedNext && preloadedNext.epId === ep.id ? preloadedNext : null;
    preloadedNext = null;
    preloadInFlightEpId = null;

    cleanupMp3State();
    hideDot();

    if (!pre) {
      els.chapterBody.innerHTML = `
        <div class="loading-skeleton">
          <div class="skel-line w-full"></div>
          <div class="skel-line w-11/12"></div>
          <div class="skel-line w-10/12"></div>
          <div class="skel-line w-full"></div>
          <div class="skel-line w-9/12"></div>
        </div>
      `;
    }

    renderToc(els.tocSearch.value);
    (els.appScroll || window).scrollTo({ top: 0, behavior: 'instant' });

    els.audio.pause();
    els.audio.removeAttribute('src');
    els.audio.load();
    setPlayUI(autoplay ? 'loading' : 'paused');

    if (pre) {
      currentData = pre.data;
      if (pre.firstChunkKey && pre.firstChunkBuf) {
        cachePutChunk(pre.firstChunkKey, pre.firstChunkBuf);
      }
    } else {
      try {
        const data = await fetchJsonSwr(`./${ep.aligned_path}`);
        if (token !== loadToken) return;
        currentData = data;
      } catch (err) {
        if (token !== loadToken) return;
        setPlayUI('paused');
        els.chapterBody.innerHTML = `<p style="color:var(--ink-muted)">Bölüm yüklenemedi (${escapeHtml(err.message)}). İnternet bağlantınızı kontrol edip tekrar deneyin.</p>`;
        return;
      }
    }

    words = currentData.words || [];
    buildSentenceStarts();
    renderWords();
    invalidateWordTops();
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
            if (token === loadToken) {
              invalidateWordTops();
              if (!userSeekedCurrentEp && els.audio.paused && wordEls[savedIdx]) {
                scrollWordToTop(wordEls[savedIdx], false);
                updateDotPosition(startAt, true);
              }
            }
          });
        }
      }
    } else {
      updateEdgeCurtains();
      if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(() => {
          if (token === loadToken) {
            invalidateWordTops();
            updateEdgeCurtains();
          }
        });
      }
    }

    if (autoplay && audioUrl) {
      startMseStreamAt(startAt, { autoplay: true });
    }

    updateMediaSession();
  }

  function renderWords() {
    wordEls = new Array(words.length);
    lastSpokenIdx = -1;
    lastBarTop = -1;
    lineEndTriggerTime = Infinity;
    lineEndAdvanced = false;
    const paraMap = new Map();
    words.forEach((w, idx) => {
      if (!paraMap.has(w.p)) paraMap.set(w.p, []);
      paraMap.get(w.p).push({ ...w, idx });
    });

    const frag = document.createDocumentFragment();
    const normTitle = currentEp.title.toLocaleLowerCase('tr').replace(/['’`\-]/g, '').trim();
    const paraStyles = (currentData && currentData.para_styles) || null;

    paraMap.forEach((pWords, pIdx) => {
      const joined = pWords.map((w) => w.text).join(' ').trim();
      const pEl = document.createElement('p');
      const rnkTag = paraStyles ? paraStyles[String(pIdx)] : '';

      if (joined === '﷽') {
        pEl.className = 'para-bismillah';
      } else if (rnkTag) {
        if (rnkTag === 'buyuk_baslik') {
          pEl.className = 'para-heading para-heading-lg';
        } else if (rnkTag === 'h1_baslik') {
          pEl.className = 'para-heading para-heading-h1';
        } else if (rnkTag === 'h2_baslik') {
          pEl.className = 'para-heading para-heading-h2';
        } else if (rnkTag === 'h3_baslik') {
          pEl.className = 'para-heading para-heading-h3';
        } else if (rnkTag === 'sag_hiza_kalin') {
          pEl.className = 'para-signature';
        } else if (rnkTag === 'sag_hiza_normal') {
          pEl.className = 'para-right';
        } else if (rnkTag === 'orta_hiza_normal') {
          pEl.className = 'para-center';
        } else if (rnkTag === 'hasiye_mucerred') {
          pEl.className = 'para-hasiye';
        } else if (rnkTag === 'arabi_mucerred') {
          pEl.className = 'para-arabic';
        }
      } else if (!paraStyles) {
        if (pIdx === 0 && joined.toLocaleLowerCase('tr').replace(/['’`\-]/g, '').trim() === normTitle) {
          pEl.className = 'para-heading para-heading-lg';
        } else if (pWords.length <= 6 && !/[.!?;:]$/.test(joined) && !ARABIC_RE.test(joined)) {
          pEl.className = 'para-heading';
        }
      }

      pWords.forEach((w, i) => {
        const span = document.createElement('span');
        span.textContent = w.text;
        let cls = 'w';
        if (ARABIC_RE.test(w.text)) cls += ' ar';
        if (w.b) cls += ' w-bold';
        if (w.i) cls += ' w-italic';
        span.className = cls;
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

  function getWordSeekTime(idx, { cold = false } = {}) {
    const w = words[idx];
    if (!w) return 0;
    const speed = state.speed || 1;
    // CTC forced-alignment timestamps sit slightly after acoustic onset (~50-70ms),
    // and audio seek / playback startup adds pipeline ramp-in latency.
    const leadIn = 0.07 + (cold ? 0.09 : 0.05) * speed;
    let t = w.start - leadIn;
    // Never step back into the first half of the previous word (avoids replaying short preceding words)
    if (idx > 0 && words[idx - 1]) {
      const prev = words[idx - 1];
      const prevMid = prev.start + Math.max(0, prev.end - prev.start) * 0.5;
      const minSafe = Math.max(prevMid, prev.end - 0.08);
      if (minSafe < w.start) {
        t = Math.max(t, minSafe);
      }
    }
    return Math.max(0, t - state.syncOffset);
  }

  // Event delegation for tapping any word
  els.chapterBody.addEventListener('click', (e) => {
    const span = e.target.closest('.w');
    if (!span) return;
    const idx = Number(span.dataset.idx);
    if (!Number.isFinite(idx) || !words[idx]) return;
    const rawTime = Math.max(0, words[idx].start - state.syncOffset);
    const cold = els.audio.paused || !streamStarted || !isTimeBufferedInMse(rawTime);
    const targetTime = getWordSeekTime(idx, { cold });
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
    if (!manifest || !currentEp) return false;
    const idx = manifest.episodes.findIndex((e) => e.id === currentEp.id);
    const target = manifest.episodes[idx + delta];
    if (target) {
      loadEpisode(target.id, { autoplay, fromStart });
      return true;
    }
    return false;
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

  function cancelScrollAnim() {
    if (scrollAnimId !== null) {
      cancelAnimationFrame(scrollAnimId);
      scrollAnimId = null;
    }
  }

  function clearEdgeCurtains() {
    if (els.topCurtain) els.topCurtain.style.height = '0px';
    if (els.bottomCurtain) els.bottomCurtain.style.height = '0px';
  }

  function findFirstWordBottomAfter(y) {
    let lo = 0;
    let hi = wordEls.length - 1;
    let ans = wordEls.length;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const w = wordEls[mid];
      if (!w) { lo = mid + 1; continue; }
      if (w.getBoundingClientRect().bottom > y) {
        ans = mid;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }
    // Mixed Latin/Arabic lines have non-monotonic rect.bottom values (taller .w.ar spans).
    // Step backward across the local line neighborhood so we never skip an earlier tall word.
    const backLimit = Math.max(0, ans - 40);
    for (let i = ans - 1; i >= backLimit; i--) {
      const w = wordEls[i];
      if (w && w.getBoundingClientRect().bottom > y) {
        ans = i;
      }
    }
    return ans;
  }

  function updateEdgeCurtains() {
    const scroller = els.appScroll;
    if (!scroller || !wordEls.length || scrollAnimId !== null) {
      if (!wordEls.length) clearEdgeCurtains();
      return;
    }

    const scrollerRect = scroller.getBoundingClientRect();
    const viewTop = scrollerRect.top;
    const dockRect = els.playerDock ? els.playerDock.getBoundingClientRect() : null;
    const dockTop = dockRect ? dockRect.top : scrollerRect.bottom;
    const dockBottomOffset = Math.max(0, Math.round(window.innerHeight - dockTop));

    if (els.bottomCurtain) {
      els.bottomCurtain.style.bottom = `${dockBottomOffset}px`;
    }

    // 1) Top curtain: hide any partially sliced line peeking at the very top
    let topCurtainH = 0;
    if (scroller.scrollTop >= 56) {
      const firstIdx = findFirstWordBottomAfter(viewTop - 6);
      if (firstIdx < wordEls.length) {
        const winEnd = Math.min(wordEls.length, firstIdx + 80);
        let clippedBottom = -Infinity;
        let clippedCenterSum = 0;
        let clippedCount = 0;
        let clippedMaxH = 0;
        let isActiveOnClippedLine = false;
        const winRects = [];

        for (let i = firstIdx; i < winEnd; i++) {
          const w = wordEls[i];
          if (!w) continue;
          const r = w.getBoundingClientRect();
          if (r.top > viewTop + 160) break;
          const isAr = w.classList.contains('ar');
          winRects.push({ i, r, isAr });

          const topThresh = viewTop + (isAr ? 6 : 3);
          const botThresh = viewTop - (isAr ? 4 : -0.5);
          if (r.top < topThresh && r.bottom > botThresh) {
            const padBot = isAr ? 5 : 2;
            if (r.bottom + padBot > clippedBottom) clippedBottom = r.bottom + padBot;
            clippedCenterSum += (r.top + r.bottom) * 0.5;
            clippedCount++;
            if (r.height > clippedMaxH) clippedMaxH = r.height;
            if (i === activeIdx) isActiveOnClippedLine = true;
          }
        }

        if (clippedCount > 0) {
          const clippedCenter = clippedCenterSum / clippedCount;
          const sameLineTol = Math.max(12, clippedMaxH * 0.45);
          let nextLineTop = Infinity;

          for (let k = 0; k < winRects.length; k++) {
            const { i, r, isAr } = winRects[k];
            const center = (r.top + r.bottom) * 0.5;
            if (Math.abs(center - clippedCenter) <= sameLineTol) {
              const padBot = isAr ? 5 : 2;
              if (r.bottom + padBot > clippedBottom) clippedBottom = r.bottom + padBot;
              if (i === activeIdx) isActiveOnClippedLine = true;
            } else if (center > clippedCenter + sameLineTol) {
              const padTop = isAr ? 3 : 0;
              nextLineTop = Math.min(nextLineTop, r.top - padTop);
            }
          }

          if (!isActiveOnClippedLine) {
            const desired = Math.ceil(clippedBottom - viewTop + 2);
            const maxSafe = isFinite(nextLineTop) ? Math.max(0, Math.floor(nextLineTop - viewTop - 2)) : desired;
            topCurtainH = Math.max(0, Math.min(desired, maxSafe, 120));
          }
        }
      }
    }
    if (els.topCurtain) {
      els.topCurtain.style.height = `${topCurtainH}px`;
    }

    // 2) Bottom curtain: hide any partially sliced line straddling the top edge of the dock
    let bottomCurtainH = 0;
    effectiveBottomSafe = dockTop - 8;

    const footerVisible =
      els.chapterFooterNav &&
      !els.chapterFooterNav.hidden &&
      els.chapterFooterNav.getBoundingClientRect().top < dockTop - 4;

    if (!footerVisible) {
      const idxNearBottom = findFirstWordBottomAfter(dockTop - 8);
      if (idxNearBottom < wordEls.length) {
        const winStart = Math.max(0, idxNearBottom - 50);
        const winEnd = Math.min(wordEls.length, idxNearBottom + 50);
        let slicedTop = Infinity;
        let clippedCenterSum = 0;
        let clippedCount = 0;
        let clippedMaxH = 0;
        const winRects = [];

        for (let i = winStart; i < winEnd; i++) {
          const w = wordEls[i];
          if (!w) continue;
          const r = w.getBoundingClientRect();
          if (r.top > dockTop + 120) break;
          const isAr = w.classList.contains('ar');
          winRects.push({ r, isAr });

          const topThresh = dockTop + (isAr ? 6 : 4);
          const botThresh = dockTop - (isAr ? 6 : 4);
          if (r.top < topThresh && r.bottom > botThresh) {
            const padTop = isAr ? 6 : 4;
            if (r.top - padTop < slicedTop) slicedTop = r.top - padTop;
            clippedCenterSum += (r.top + r.bottom) * 0.5;
            clippedCount++;
            if (r.height > clippedMaxH) clippedMaxH = r.height;
          }
        }

        if (clippedCount > 0) {
          const clippedCenter = clippedCenterSum / clippedCount;
          const sameLineTol = Math.max(12, clippedMaxH * 0.45);
          let prevLineBottom = -Infinity;

          for (let k = 0; k < winRects.length; k++) {
            const { r, isAr } = winRects[k];
            const center = (r.top + r.bottom) * 0.5;
            if (Math.abs(center - clippedCenter) <= sameLineTol) {
              const padTop = isAr ? 6 : 4;
              if (r.top - padTop < slicedTop) slicedTop = r.top - padTop;
            } else if (center < clippedCenter - sameLineTol) {
              prevLineBottom = Math.max(prevLineBottom, r.bottom);
            }
          }

          const desired = Math.ceil(dockTop - slicedTop + 2);
          const maxSafe = isFinite(prevLineBottom)
            ? Math.max(0, Math.floor(dockTop - prevLineBottom - 2))
            : desired;
          bottomCurtainH = Math.max(0, Math.min(desired, maxSafe, 120));
          if (bottomCurtainH > 0) {
            effectiveBottomSafe = dockTop - bottomCurtainH - 2;
          }
        }
      }
    }
    if (els.bottomCurtain) {
      els.bottomCurtain.style.height = `${bottomCurtainH}px`;
    }
  }

  function animateScrollTo(targetY, smooth = true) {
    const scroller = els.appScroll;
    if (!scroller) {
      window.scrollTo({ top: Math.max(0, targetY), behavior: smooth ? 'smooth' : 'instant' });
      return;
    }

    cancelScrollAnim();
    const maxY = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    const clampedTarget = Math.max(0, Math.min(maxY, Math.round(targetY)));
    const startY = scroller.scrollTop;
    const delta = clampedTarget - startY;

    if (!smooth || Math.abs(delta) < 2) {
      programmaticScrollUntil = performance.now() + 120;
      scroller.scrollTop = clampedTarget;
      updateEdgeCurtains();
      updateLineBar(true);
      return;
    }

    const duration = Math.min(680, Math.max(420, 340 + Math.abs(delta) * 0.38));
    const startTs = performance.now();
    programmaticScrollUntil = startTs + duration + 120;

    // Clear edge curtains during the glide so text flows seamlessly without popping
    clearEdgeCurtains();

    const step = (now) => {
      const elapsed = now - startTs;
      const p = Math.min(1, elapsed / duration);
      // Smooth easeInOutCubic: calm start, fluid glide, feather-soft landing
      const eased = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
      scroller.scrollTop = startY + delta * eased;

      if (p < 1) {
        scrollAnimId = requestAnimationFrame(step);
      } else {
        scrollAnimId = null;
        scroller.scrollTop = clampedTarget;
        updateEdgeCurtains();
        updateLineBar(true);
      }
    };
    scrollAnimId = requestAnimationFrame(step);
  }

  function getLineMetrics(el) {
    const rect = el.getBoundingClientRect();
    let lineTop = rect.top;
    let prevLineBottom = null;
    const idx = Number(el.dataset.idx);
    if (Number.isFinite(idx) && wordEls.length) {
      const sameLineTol = Math.max(10, rect.height * 0.55);
      // Scan backward across the same visual line, then find the previous line's bottom
      for (let i = idx - 1; i >= Math.max(0, idx - 36); i--) {
        const w = wordEls[i];
        if (!w) continue;
        const r = w.getBoundingClientRect();
        if (Math.abs(r.top - rect.top) <= sameLineTol) {
          if (r.top < lineTop) lineTop = r.top;
        } else if (r.bottom <= lineTop + 4) {
          if (prevLineBottom === null || r.bottom > prevLineBottom) {
            prevLineBottom = r.bottom;
          }
          if (r.top < prevLineBottom - rect.height * 1.5) break;
        }
      }
      // Scan forward on the same visual line in case an Arabic word is taller
      for (let i = idx + 1; i < Math.min(wordEls.length, idx + 20); i++) {
        const w = wordEls[i];
        if (!w) continue;
        const r = w.getBoundingClientRect();
        if (Math.abs(r.top - rect.top) <= sameLineTol) {
          if (r.top < lineTop) lineTop = r.top;
        } else {
          break;
        }
      }
    }
    return { lineTop, prevLineBottom };
  }

  function scrollWordToTop(el, smooth = true) {
    if (!el) return;
    const scroller = els.appScroll;
    const { lineTop, prevLineBottom } = getLineMetrics(el);
    // Position the line cleanly at top while keeping the previous line above the viewport edge
    let topOffset = 18;
    if (prevLineBottom !== null) {
      const gap = Math.max(4, lineTop - prevLineBottom);
      topOffset = Math.min(20, Math.max(12, Math.round(gap * 0.65) + 4));
    }
    if (scroller) {
      const scrollerRect = scroller.getBoundingClientRect();
      const targetY = Math.max(0, scroller.scrollTop + (lineTop - scrollerRect.top) - topOffset);
      animateScrollTo(targetY, smooth);
    } else {
      const targetY = Math.max(0, window.scrollY + lineTop - topOffset);
      window.scrollTo({ top: targetY, behavior: smooth ? 'smooth' : 'instant' });
    }
  }

  // Page-turn auto-scroll:
  // Track calmly across the visible screen; once the active word reaches past the last
  // intact visible line, smoothly glide so that the continuing line lands cleanly at the top.
  function scrollToWordIfNeeded(el, forceTop = false) {
    if (!el) return;
    if (!forceTop && (scrollAnimId !== null || performance.now() < programmaticScrollUntil)) return;

    const rect = el.getBoundingClientRect();
    const scrollerRect = els.appScroll ? els.appScroll.getBoundingClientRect() : null;
    const viewTop = scrollerRect ? scrollerRect.top : 0;
    const dockTop = els.playerDock
      ? els.playerDock.getBoundingClientRect().top
      : (scrollerRect ? scrollerRect.bottom : window.innerHeight);

    const topSafe = viewTop + 10;
    const bottomSafe =
      effectiveBottomSafe !== null &&
      effectiveBottomSafe < dockTop &&
      dockTop - effectiveBottomSafe <= 90
        ? effectiveBottomSafe
        : dockTop - 10;

    const passedBottom = rect.bottom > bottomSafe;
    const outOfView = forceTop && (rect.top < topSafe || rect.bottom > bottomSafe);

    if (passedBottom || outOfView) {
      scrollWordToTop(el, true);
    }
  }

  function hideDot() {
    lastSpokenIdx = -1;
    lastBarTop = -1;
    lineEndTriggerTime = Infinity;
    lineEndAdvanced = false;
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

  function updateLineBar(instant = false, targetIdx = null) {
    if (!els.lineBar || !els.bookPage) return;
    const idx =
      targetIdx !== null
        ? targetIdx
        : lineEndAdvanced && wordEls[activeIdx + 1]
          ? activeIdx + 1
          : activeIdx;
    if (!state.dotEnabled || state.trackStyle !== 'bar' || idx < 0 || !wordEls[idx]) {
      els.lineBar.classList.remove('visible');
      return;
    }
    const el = wordEls[idx];
    const pageRect = els.bookPage.getBoundingClientRect();
    const rects = el.getClientRects();
    const rect = rects.length > 0 ? rects[0] : el.getBoundingClientRect();
    let lineBottom = rect.bottom;
    let lineLeft = rect.left;
    let lineRight = rect.right;
    const sameLineTol = Math.max(10, rect.height * 0.55);
    for (let i = idx - 1; i >= Math.max(0, idx - 24); i--) {
      const w = wordEls[i];
      if (!w) continue;
      const wRects = w.getClientRects();
      let matched = false;
      for (let j = 0; j < wRects.length; j++) {
        const r = wRects[j];
        if (Math.abs(r.top - rect.top) <= sameLineTol) {
          matched = true;
          if (r.bottom > lineBottom) lineBottom = r.bottom;
          if (r.left < lineLeft) lineLeft = r.left;
          if (r.right > lineRight) lineRight = r.right;
        }
      }
      if (!matched) break;
    }
    let nextIsNewLine = false;
    for (let i = idx + 1; i < Math.min(wordEls.length, idx + 24); i++) {
      const w = wordEls[i];
      if (!w) continue;
      const wRects = w.getClientRects();
      let matched = false;
      for (let j = 0; j < wRects.length; j++) {
        const r = wRects[j];
        if (Math.abs(r.top - rect.top) <= sameLineTol) {
          matched = true;
          if (r.bottom > lineBottom) lineBottom = r.bottom;
          if (r.left < lineLeft) lineLeft = r.left;
          if (r.right > lineRight) lineRight = r.right;
        }
      }
      if (!matched) {
        if (i === idx + 1) nextIsNewLine = true;
        break;
      }
    }
    if (targetIdx === null && !lineEndAdvanced && idx === activeIdx) {
      if (nextIsNewLine && words[idx]) {
        const w = words[idx];
        const nextW = words[idx + 1];
        const nextStart =
          nextW && Number.isFinite(nextW.start)
            ? nextW.start
            : Number.isFinite(w.end)
              ? w.end
              : Infinity;
        const span = Number.isFinite(nextStart) ? Math.max(0.05, nextStart - w.start) : 0;
        const lead = Math.min(0.18 * (state.speed || 1), span * 0.35);
        lineEndTriggerTime = Number.isFinite(nextStart) ? nextStart - lead : Infinity;
      } else {
        lineEndTriggerTime = Infinity;
      }
    }
    const lineX = lineLeft - pageRect.left;
    const lineW = Math.max(0, lineRight - lineLeft);
    const lineY = lineBottom - pageRect.top - 1;
    if (!instant && Math.abs(lineY - lastBarTop) < 6) {
      els.lineBar.classList.add('visible');
      return;
    }
    lastBarTop = lineY;
    els.lineBar.style.width = `${lineW.toFixed(1)}px`;
    els.lineBar.style.transform = `translate3d(${lineX.toFixed(1)}px, ${lineY.toFixed(1)}px, 0)`;
    els.lineBar.classList.add('visible');
  }

  function updateDotPosition(t, instant = false) {
    if (instant) {
      updateLineBar(true);
      return;
    }
    if (
      state.dotEnabled &&
      state.trackStyle === 'bar' &&
      !lineEndAdvanced &&
      activeIdx >= 0 &&
      wordEls[activeIdx + 1] &&
      t + state.syncOffset >= lineEndTriggerTime
    ) {
      lineEndAdvanced = true;
      updateLineBar(true, activeIdx + 1);
    }
  }

  function setActive(idx, allowScroll = true, forceTop = false) {
    const changed = idx !== activeIdx;
    if (!changed && !forceTop) return;
    const nextTop = allowScroll && idx >= 0 && wordEls[idx] ? getWordTop(idx) : -1;
    if (activeIdx >= 0 && wordEls[activeIdx]) {
      wordEls[activeIdx].classList.remove('active');
    }
    activeIdx = idx;
    lineEndAdvanced = false;
    lineEndTriggerTime = Infinity;
    syncSpokenWords(activeIdx);
    if (activeIdx >= 0 && wordEls[activeIdx]) {
      const el = wordEls[activeIdx];
      el.classList.add('active');
      if (allowScroll) {
        if (forceTop || nextTop !== lastActiveTop) {
          lastActiveTop = nextTop;
          scrollToWordIfNeeded(el, forceTop);
        }
      }
      updateLineBar(true);
    } else {
      hideDot();
    }
  }

  function tick(now) {
    if (
      streamTransitioning ||
      pendingSeekTime !== null ||
      (mseState && (mseState.chunksAppended === 0 || mseState.mutedForSeek))
    ) {
      if (!els.audio.paused) {
        rafId = requestAnimationFrame(tick);
      }
      return;
    }
    const t = getPlaybackTime();
    let idx = findWordAt(t);
    if (tapSnapGuard) {
      const wordT = t + state.syncOffset;
      if (
        wordT >= tapSnapGuard.untilWordTime ||
        t < tapSnapGuard.minTime ||
        now > tapSnapGuard.expiresAt
      ) {
        tapSnapGuard = null;
      } else if (idx < tapSnapGuard.idx) {
        idx = tapSnapGuard.idx;
      }
    }
    if (idx >= 0) setActive(idx, true, false);
    updateDotPosition(t, false, now);
    maybeBufferAhead();

    if (currentEp && now - lastSaveTs > 2000) {
      lastSaveTs = now;
      state.positions[currentEp.id] = Math.floor(t);
      saveState();
      maybePreloadNextEpisode(t);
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
    if (snapIdx >= 0 && words[snapIdx] && clamped < words[snapIdx].start - state.syncOffset) {
      tapSnapGuard = {
        idx: snapIdx,
        untilWordTime: words[snapIdx].start,
        minTime: clamped - 0.25,
        expiresAt: performance.now() + 3000,
      };
    } else {
      tapSnapGuard = null;
    }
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
    const shouldPlay = !els.audio.paused;
    const rawTime = Math.max(0, words[targetWordIdx].start - state.syncOffset);
    const cold = !shouldPlay || !streamStarted || !isTimeBufferedInMse(rawTime);
    const targetTime = getWordSeekTime(targetWordIdx, { cold });
    seekToExactTime(targetTime, {
      autoplay: shouldPlay,
      snapIdx: targetWordIdx,
      allowScroll: true,
      forceTop: true,
    });
  }

  // Audio events
  els.audio.addEventListener('loadedmetadata', () => {
    if (mseState) return;
    if (pendingSeekTime !== null) {
      const target = pendingSeekTime;
      pendingSeekTime = null;
      try {
        els.audio.currentTime = target;
      } catch {}
      const idx = findWordAt(target);
      if (idx >= 0) {
        setActive(idx, false, false);
        updateDotPosition(target, true);
      }
    }
    if (pendingAutoplay) {
      pendingAutoplay = false;
      els.audio.play().catch((err) => {
        if (err && err.name === 'AbortError') return;
        streamTransitioning = false;
        wantPlaying = false;
        stopStallWatchdog();
        setPlayUI('paused');
      });
    }
  });
  els.audio.addEventListener('waiting', () => {
    // Keep play button calm without flashing spinner or status text
    maybeBufferAhead(true);
  });
  els.audio.addEventListener('stalled', () => {
    if (wantPlaying && !els.audio.paused) {
      maybeBufferAhead(true);
    }
  });
  els.audio.addEventListener('timeupdate', () => {
    // Ensures read-ahead chunking & next-chapter preloading keep running when screen is locked (rAF throttled)
    if (!els.audio.paused) {
      const cur = els.audio.currentTime || 0;
      if (Math.abs(cur - lastAudioAdvanceTime) > 0.05) {
        lastAudioAdvanceTime = cur;
        lastAudioAdvanceTs = performance.now();
      }
      maybeBufferAhead();
      maybePreloadNextEpisode(getPlaybackTime());
    }
  });
  els.audio.addEventListener('play', () => {
    wantPlaying = true;
    setPlayUI('playing');
    startStallWatchdog();
    syncAmbientAudio();
  });
  els.audio.addEventListener('playing', () => {
    streamTransitioning = false;
    wantPlaying = true;
    setPlayUI('playing');
    els.audio.playbackRate = 1.0;
    dotLastFrameTs = performance.now();
    lastAudioAdvanceTime = els.audio.currentTime || 0;
    lastAudioAdvanceTs = performance.now();
    startStallWatchdog();
    maybeBufferAhead();
    syncAmbientAudio();
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(tick);
  });
  els.audio.addEventListener('pause', () => {
    const isTransitioning =
      streamTransitioning ||
      performance.now() < ignorePauseUntil ||
      pendingAutoplay ||
      (mseState && mseState.chunksAppended === 0 && mseState.wantAutoplay);
    if (isTransitioning) {
      return;
    }
    if (!els.audio.error) {
      wantPlaying = false;
      stopStallWatchdog();
    }
    setPlayUI('paused');
    syncAmbientAudio();
    if (rafId) cancelAnimationFrame(rafId);
    if (currentEp) {
      state.positions[currentEp.id] = Math.floor(getPlaybackTime());
      saveState();
    }
  });
  els.audio.addEventListener('ended', () => {
    // Guard against premature MSE end if chunks remain
    if (mseState && !mseState.eof && currentAudioUrl) {
      wantPlaying = true;
      recoverPlayback();
      return;
    }
    stopStallWatchdog();
    if (rafId) cancelAnimationFrame(rafId);
    if (currentEp) {
      state.completed[currentEp.id] = true;
      state.positions[currentEp.id] = 0;
      saveState();
      renderToc(els.tocSearch.value);
    }
    // Always auto-advance to the next chapter seamlessly without dipping ambient audio
    const advanced = stepEpisode(1, { autoplay: true, fromStart: true });
    if (advanced) {
      wantPlaying = true;
    } else {
      wantPlaying = false;
      setPlayUI('paused');
    }
    syncAmbientAudio();
  });
  els.audio.addEventListener('error', () => {
    if (wantPlaying && currentAudioUrl) {
      recoverPlayback();
      return;
    }
    streamTransitioning = false;
    stopStallWatchdog();
    setPlayUI('paused');
    syncAmbientAudio();
  });

  // Player controls
  els.playBtn.addEventListener('click', () => {
    els.playBtn.blur();
    if (els.audio.paused && !streamTransitioning) {
      wantPlaying = true;
      syncAmbientAudio({ fromGesture: true });
      const streamBroken =
        !!els.audio.error ||
        (mseState && mseState.mediaSource && mseState.mediaSource.readyState === 'closed');
      if ((!streamStarted || streamBroken) && currentAudioUrl) {
        const startPos = streamStarted ? getPlaybackTime() : stagedStartAt;
        startMseStreamAt(startPos, { autoplay: true });
        return;
      }
      setPlayUI('loading');
      startStallWatchdog();
      els.audio.play().catch(() => {
        if (currentAudioUrl) {
          recoverPlayback();
        } else {
          streamTransitioning = false;
          wantPlaying = false;
          stopStallWatchdog();
          setPlayUI('paused');
          syncAmbientAudio();
        }
      });
      maybeBufferAhead(true);
    } else {
      streamTransitioning = false;
      ignorePauseUntil = 0;
      pendingAutoplay = false;
      wantPlaying = false;
      stopStallWatchdog();
      els.audio.pause();
      setPlayUI('paused');
      syncAmbientAudio();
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
  if (els.tabBooksBtn) els.tabBooksBtn.addEventListener('click', () => setDrawerTab('books'));
  els.tabSettingsBtn.addEventListener('click', () => setDrawerTab('settings'));
  if (els.bookSwitchBtn) els.bookSwitchBtn.addEventListener('click', () => setDrawerTab('books'));
  if (els.booksSearch) els.booksSearch.addEventListener('input', () => renderBooksPanel(els.booksSearch.value));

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

  if (els.ambientEnabledToggle) {
    els.ambientEnabledToggle.addEventListener('change', () => {
      state.ambientEnabled = els.ambientEnabledToggle.checked;
      applyAppearance();
      saveState();
      if (state.ambientEnabled) ensureAmbientLoaded();
      syncAmbientAudio({ fromGesture: true });
    });
  }

  if (els.ambientVolRange) {
    els.ambientVolRange.addEventListener('input', () => {
      state.ambientVolume = Number(els.ambientVolRange.value);
      applyAppearance();
      saveState();
      syncAmbientAudio({ immediate: true });
    });
  }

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
    invalidateWordTops();
    updateLineBar(true);
    updateEdgeCurtains();
  }, { passive: true });

  if (els.appScroll) {
    const onUserScrollStart = () => {
      cancelScrollAnim();
    };
    els.appScroll.addEventListener('touchstart', onUserScrollStart, { passive: true });
    els.appScroll.addEventListener('wheel', onUserScrollStart, { passive: true });
    els.appScroll.addEventListener('scroll', () => {
      if (scrollAnimId !== null) return;
      if (scrollSettleTimer) clearTimeout(scrollSettleTimer);
      scrollSettleTimer = setTimeout(() => {
        scrollSettleTimer = null;
        updateEdgeCurtains();
      }, 90);
    }, { passive: true });
  }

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

  function formatBookDuration(totalSec) {
    const s = Math.max(0, Math.round(totalSec || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (h > 0) return `${h} sa ${m} dk`;
    return `${m} dk`;
  }

  function getBookInitials(title) {
    const words = (title || 'R').trim().split(/\s+/).filter(Boolean);
    if (words.length === 1) return words[0].slice(0, 2).toLocaleUpperCase('tr');
    return (words[0][0] + words[1][0]).toLocaleUpperCase('tr');
  }

  function getBookProgressSummary(bookId) {
    const prefix = `${bookId}-p`;
    let started = 0;
    let completed = 0;
    if (state.positions) {
      Object.keys(state.positions).forEach((k) => {
        if (k.startsWith(prefix) && (state.positions[k] || 0) > 5) started += 1;
      });
    }
    if (state.completed) {
      Object.keys(state.completed).forEach((k) => {
        if (k.startsWith(prefix) && state.completed[k]) completed += 1;
      });
    }
    return { started, completed };
  }

  function renderBookSelect(cat) {
    if (!cat || !cat.books) return;
    if (els.bookSelectWrap) {
      els.bookSelectWrap.hidden = cat.books.length <= 1;
    }
    if (els.bookSwitchName) {
      const activeBook = cat.books.find((b) => b.id === currentBookId);
      if (activeBook) els.bookSwitchName.textContent = activeBook.title;
      else if (manifest && manifest.title) els.bookSwitchName.textContent = manifest.title;
    }
    renderBooksPanel(els.booksSearch ? els.booksSearch.value : '');
  }

  function renderBooksPanel(filter = '') {
    if (!els.booksList) return;
    const books = (catalog && Array.isArray(catalog.books)) ? catalog.books : [];
    const q = filter.trim().toLocaleLowerCase('tr');
    els.booksList.innerHTML = '';

    const visible = books.filter((b) => {
      if (!q) return true;
      return (
        (b.title || '').toLocaleLowerCase('tr').includes(q) ||
        (b.id || '').toLocaleLowerCase('tr').includes(q)
      );
    });

    if (!visible.length) {
      els.booksList.innerHTML = '<div class="books-empty">Eşleşen kitap bulunamadı.</div>';
      return;
    }

    visible.forEach((b) => {
      const isActive = b.id === currentBookId;
      const { started, completed } = getBookProgressSummary(b.id);
      const statusParts = [];
      if (completed > 0) statusParts.push(`${completed}/${b.episode_count} bölüm tamamlandı`);
      else if (started > 0) statusParts.push(`${started} bölümde ilerleme var`);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'book-card' + (isActive ? ' active' : '');
      btn.innerHTML = `
        <span class="book-card-badge">${escapeHtml(getBookInitials(b.title))}</span>
        <span class="book-card-body">
          <div class="book-card-head">
            <span class="book-card-title">${escapeHtml(b.title)}</span>
            ${isActive ? '<span class="book-card-pill">Okunuyor</span>' : ''}
          </div>
          <div class="book-card-meta">${b.episode_count} bölüm · ${formatBookDuration(b.total_duration_sec)}</div>
          ${statusParts.length ? `<div class="book-card-sub">${statusParts.join(' · ')}</div>` : ''}
        </span>
      `;
      btn.addEventListener('click', async () => {
        if (b.id !== currentBookId) {
          await loadBook(b.id);
        }
        setDrawerTab('toc');
      });
      els.booksList.appendChild(btn);
    });
  }

  async function loadBook(bookId, preferredEpId = null) {
    preloadedNext = null;
    preloadInFlightEpId = null;

    const entry =
      (catalog && catalog.books && catalog.books.find((b) => b.id === bookId)) ||
      (catalog && catalog.books && catalog.books[0]);
    const manifestPath = entry ? `./${entry.manifest_path}` : `./books/${bookId}/manifest.json`;

    try {
      manifest = await fetchJsonSwr(manifestPath, {
        onRevalidate: (freshManifest) => {
          const freshBookId = freshManifest.book_id || bookId;
          if (freshBookId !== currentBookId) return;
          manifest = freshManifest;
          els.topbarBook.textContent = manifest.title;
          els.drawerBookTitle.textContent = manifest.title;
          if (els.bookSwitchName) els.bookSwitchName.textContent = manifest.title;
          els.tocSubtitle.textContent = `${manifest.episode_count} Bölüm · ${fmtTime(manifest.total_duration_sec)}`;
          renderToc(els.tocSearch.value);
          if (currentEp) updateFooterNav();
        },
      });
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
    if (els.bookSwitchName) els.bookSwitchName.textContent = manifest.title;
    els.tocSubtitle.textContent = `${manifest.episode_count} Bölüm · ${fmtTime(manifest.total_duration_sec)}`;
    renderBookSelect(catalog);

    const initialId =
      (preferredEpId && manifest.episodes.some((e) => e.id === preferredEpId) && preferredEpId) ||
      (state.lastEpId && manifest.episodes.some((e) => e.id === state.lastEpId) && state.lastEpId) ||
      manifest.episodes[0].id;

    els.tocSearch.value = '';
    renderToc();
    loadEpisode(initialId, { autoplay: false });
  }

  // Boot
  async function init() {
    applyAppearance();
    try {
      catalog = await fetchJsonSwr('./books/index.json', {
        onRevalidate: (freshCatalog) => {
          catalog = freshCatalog;
          renderBookSelect(catalog);
        },
      });
      renderBookSelect(catalog);
    } catch {
      // Fallback to single book
    }

    const hashId = location.hash.replace(/^#/, '');
    const hashBook = hashId ? hashId.split('-p')[0] : null;
    const validBooks = (catalog && catalog.books) ? catalog.books.map((b) => b.id) : [BOOK_ID];
    const initialBook =
      (hashBook && validBooks.includes(hashBook) && hashBook) ||
      (state.lastBookId && validBooks.includes(state.lastBookId) && state.lastBookId) ||
      (validBooks.includes(BOOK_ID) ? BOOK_ID : validBooks[0]);

    await loadBook(initialBook, hashId || null);
  }

  init();
})();
