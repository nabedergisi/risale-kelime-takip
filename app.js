(() => {
  'use strict';

  const BOOK_ID = 'ikm';
  const STORAGE_KEY = 'risale_takip_v1';
  const SPEEDS = [0.75, 0.9, 1.0, 1.15, 1.25, 1.5, 1.75, 2.0];
  const ARABIC_RE = /[\u0600-\u06FF\uFB50-\uFDFF]/;
  const THEME_COLORS = { sepia: '#F8F3E8', light: '#FCFBF9', dark: '#121417' };

  // DOM refs
  const els = {
    html: document.documentElement,
    metaTheme: document.getElementById('metaThemeColor'),
    topbarBook: document.getElementById('topbarBook'),
    topbarChapter: document.getElementById('topbarChapter'),
    topbarTitleBtn: document.getElementById('topbarTitleBtn'),
    readProgressFill: document.getElementById('readProgressFill'),
    chapterEyebrow: document.getElementById('chapterEyebrow'),
    chapterTitle: document.getElementById('chapterTitle'),
    chapterMeta: document.getElementById('chapterMeta'),
    chapterBody: document.getElementById('chapterBody'),
    chapterFooterNav: document.getElementById('chapterFooterNav'),
    footerPrevBtn: document.getElementById('footerPrevBtn'),
    footerNextBtn: document.getElementById('footerNextBtn'),
    footerPrevName: document.getElementById('footerPrevName'),
    footerNextName: document.getElementById('footerNextName'),
    returnActiveBtn: document.getElementById('returnActiveBtn'),
    audio: document.getElementById('audio'),
    seekBar: document.getElementById('seekBar'),
    curTime: document.getElementById('curTime'),
    durTime: document.getElementById('durTime'),
    audioStatus: document.getElementById('audioStatus'),
    playBtn: document.getElementById('playBtn'),
    playIconSvg: document.getElementById('playIconSvg'),
    pauseIconSvg: document.getElementById('pauseIconSvg'),
    playSpinner: document.getElementById('playSpinner'),
    rewBtn: document.getElementById('rewBtn'),
    fwdBtn: document.getElementById('fwdBtn'),
    speedBtn: document.getElementById('speedBtn'),
    followBtn: document.getElementById('followBtn'),
    openTocBtn: document.getElementById('openTocBtn'),
    closeTocBtn: document.getElementById('closeTocBtn'),
    tocBackdrop: document.getElementById('tocBackdrop'),
    tocDrawer: document.getElementById('tocDrawer'),
    drawerBookTitle: document.getElementById('drawerBookTitle'),
    bookSelectWrap: document.getElementById('bookSelectWrap'),
    bookSelect: document.getElementById('bookSelect'),
    tocSubtitle: document.getElementById('tocSubtitle'),
    tocSearch: document.getElementById('tocSearch'),
    tocList: document.getElementById('tocList'),
    openSettingsBtn: document.getElementById('openSettingsBtn'),
    closeSettingsBtn: document.getElementById('closeSettingsBtn'),
    settingsBackdrop: document.getElementById('settingsBackdrop'),
    settingsSheet: document.getElementById('settingsSheet'),
    fontSizeRange: document.getElementById('fontSizeRange'),
    fontSizeVal: document.getElementById('fontSizeVal'),
    fontDecBtn: document.getElementById('fontDecBtn'),
    fontIncBtn: document.getElementById('fontIncBtn'),
    lineHeightRange: document.getElementById('lineHeightRange'),
    lineHeightVal: document.getElementById('lineHeightVal'),
    syncOffsetRange: document.getElementById('syncOffsetRange'),
    syncOffsetVal: document.getElementById('syncOffsetVal'),
    justifyToggle: document.getElementById('justifyToggle'),
    autoNextToggle: document.getElementById('autoNextToggle'),
  };

  // Persistent state
  const defaultState = {
    theme: 'sepia',
    fontSize: 19,
    lineHeight: 1.9,
    syncOffset: 0.18,
    justify: false,
    autoNext: true,
    speed: 1.0,
    follow: true,
    lastEpId: null,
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
  let userDetachedScroll = false;
  let programmaticScrollUntil = 0;
  let lastSaveTs = 0;
  let lastUiTs = 0;
  let lastActiveTop = -1;

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...defaultState };
      const parsed = JSON.parse(raw);
      return {
        ...defaultState,
        ...parsed,
        positions: parsed.positions || {},
        completed: parsed.completed || {},
      };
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

    els.fontSizeRange.value = String(state.fontSize);
    els.fontSizeVal.textContent = `${state.fontSize} px`;
    els.lineHeightRange.value = String(state.lineHeight);
    els.lineHeightVal.textContent = state.lineHeight.toFixed(2);
    els.syncOffsetRange.value = String(state.syncOffset);
    els.syncOffsetVal.textContent = `${state.syncOffset >= 0 ? '+' : ''}${state.syncOffset.toFixed(2)} sn`;
    els.justifyToggle.checked = state.justify;
    els.autoNextToggle.checked = state.autoNext;
    els.speedBtn.textContent = `${state.speed}x`;
    els.audio.playbackRate = state.speed;
    els.followBtn.classList.toggle('active', state.follow);

    document.querySelectorAll('[data-theme-pick]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.themePick === state.theme);
    });
  }

  // Drawer & Sheet helpers
  function setTocOpen(open) {
    els.tocDrawer.classList.toggle('open', open);
    els.tocDrawer.setAttribute('aria-hidden', String(!open));
    els.tocBackdrop.hidden = !open;
    if (open) {
      const activeItem = els.tocList.querySelector('.toc-item.active');
      if (activeItem) activeItem.scrollIntoView({ block: 'center' });
    }
  }

  function setSettingsOpen(open) {
    els.settingsSheet.classList.toggle('open', open);
    els.settingsSheet.setAttribute('aria-hidden', String(!open));
    els.settingsBackdrop.hidden = !open;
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
        setTocOpen(false);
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
    // mode: 'playing' | 'paused' | 'loading'
    els.playIconSvg.hidden = mode !== 'paused';
    els.pauseIconSvg.hidden = mode !== 'playing';
    els.playSpinner.hidden = mode !== 'loading';
  }

  function updateMediaSession() {
    if (!('mediaSession' in navigator) || !currentEp) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: currentEp.title,
      artist: 'Abdullah Köseoğlu',
      album: `${manifest.title} (${manifest.edition})`,
    });
    navigator.mediaSession.setActionHandler('play', () => els.audio.play().catch(() => {}));
    navigator.mediaSession.setActionHandler('pause', () => els.audio.pause());
    navigator.mediaSession.setActionHandler('seekbackward', () => seekRelative(-10));
    navigator.mediaSession.setActionHandler('seekforward', () => seekRelative(10));
    navigator.mediaSession.setActionHandler('previoustrack', () => stepEpisode(-1, true));
    navigator.mediaSession.setActionHandler('nexttrack', () => stepEpisode(1, true));
  }

  async function loadEpisode(epId, { autoplay = false } = {}) {
    const ep = manifest.episodes.find((e) => e.id === epId) || manifest.episodes[0];
    if (!ep) return;

    els.audio.pause();
    if (rafId) cancelAnimationFrame(rafId);

    currentEp = ep;
    state.lastEpId = ep.id;
    saveState();

    if (location.hash !== `#${ep.id}`) {
      history.replaceState(null, '', `#${ep.id}`);
    }

    els.topbarChapter.textContent = `${ep.index}. ${ep.title}`;
    els.chapterTitle.textContent = ep.title;
    els.chapterMeta.textContent = `${fmtTime(ep.duration_sec)} · ${ep.word_count.toLocaleString('tr-TR')} kelime · Ses: ${manifest.speaker}`;
    els.audioStatus.textContent = 'Yükleniyor…';
    els.chapterFooterNav.hidden = true;
    els.returnActiveBtn.hidden = true;
    els.readProgressFill.style.width = '0%';
    userDetachedScroll = false;
    activeIdx = -1;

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

    try {
      const res = await fetch(`./${ep.aligned_path}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      currentData = await res.json();
    } catch (err) {
      els.chapterBody.innerHTML = `<p style="color:var(--ink-muted)">Bölüm yüklenemedi (${escapeHtml(err.message)}). İnternet bağlantınızı kontrol edip tekrar deneyin.</p>`;
      els.audioStatus.textContent = 'Hata';
      return;
    }

    words = currentData.words || [];
    renderWords();
    updateFooterNav();

    // Load audio
    els.audio.src = currentData.audio_url || ep.audio_url;
    els.audio.playbackRate = state.speed;
    const dur = currentData.duration || ep.duration_sec;
    els.seekBar.max = String(dur);
    els.durTime.textContent = fmtTime(dur);

    const savedPos = state.positions[ep.id] || 0;
    const startAt = savedPos > 3 && savedPos < dur - 5 ? savedPos : 0;
    els.seekBar.value = String(startAt);
    els.curTime.textContent = fmtTime(startAt);

    els.audio.addEventListener(
      'loadedmetadata',
      () => {
        if (isFinite(els.audio.duration)) {
          els.seekBar.max = String(els.audio.duration);
          els.durTime.textContent = fmtTime(els.audio.duration);
        }
        if (startAt > 0) {
          els.audio.currentTime = startAt;
          const idx = findWordAt(startAt);
          if (idx >= 0) setActive(idx, true);
        }
        els.audioStatus.textContent = '';
        if (autoplay) {
          els.audio.play().catch(() => {});
        }
      },
      { once: true }
    );

    els.audioStatus.textContent = '';
    setPlayUI('paused');
    updateMediaSession();

    if (autoplay) {
      els.audio.play().catch(() => {});
    }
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
        // Keep clickable spans subtly styled if paragraph 0 repeats chapter title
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
    userDetachedScroll = false;
    els.returnActiveBtn.hidden = true;
    els.audio.currentTime = words[idx].start;
    setActive(idx, false);
    els.audio.play().catch(() => {});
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

  function stepEpisode(delta, autoplay = false) {
    if (!manifest || !currentEp) return;
    const idx = manifest.episodes.findIndex((e) => e.id === currentEp.id);
    const target = manifest.episodes[idx + delta];
    if (target) loadEpisode(target.id, { autoplay });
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

  function scrollToWord(el, smooth = true) {
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vh = window.innerHeight;
    const topBound = 110;
    const bottomBound = vh - 180;
    if (rect.top < topBound || rect.bottom > bottomBound) {
      programmaticScrollUntil = performance.now() + 650;
      el.scrollIntoView({ behavior: smooth ? 'smooth' : 'instant', block: 'center' });
    }
  }

  function setActive(idx, allowScroll = true) {
    if (idx === activeIdx) return;
    if (activeIdx >= 0 && wordEls[activeIdx]) {
      wordEls[activeIdx].classList.remove('active');
    }
    activeIdx = idx;
    if (activeIdx >= 0 && wordEls[activeIdx]) {
      const el = wordEls[activeIdx];
      el.classList.add('active');
      if (allowScroll && state.follow && !userDetachedScroll) {
        const top = el.offsetTop;
        if (top !== lastActiveTop) {
          lastActiveTop = top;
          scrollToWord(el, true);
        }
      }
    }
  }

  function tick(now) {
    const t = els.audio.currentTime;
    const idx = findWordAt(t);
    if (idx >= 0) setActive(idx, true);

    if (now - lastUiTs >= 250) {
      lastUiTs = now;
      const dur = els.audio.duration || (currentData && currentData.duration) || 1;
      els.curTime.textContent = fmtTime(t);
      if (!isSeeking) {
        els.seekBar.value = String(t);
      }
      const pct = Math.min(100, Math.max(0, (t / dur) * 100));
      els.readProgressFill.style.width = `${pct.toFixed(1)}%`;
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

  function seekRelative(delta) {
    const dur = els.audio.duration || (currentData && currentData.duration) || 0;
    const target = Math.min(dur, Math.max(0, els.audio.currentTime + delta));
    els.audio.currentTime = target;
    els.curTime.textContent = fmtTime(target);
    els.seekBar.value = String(target);
    const idx = findWordAt(target);
    if (idx >= 0) setActive(idx, true);
  }

  // Detect manual user scroll away from active word
  window.addEventListener(
    'scroll',
    () => {
      if (performance.now() < programmaticScrollUntil) return;
      if (els.audio.paused || !state.follow || activeIdx < 0 || !wordEls[activeIdx]) return;
      const rect = wordEls[activeIdx].getBoundingClientRect();
      const vh = window.innerHeight;
      const offscreen = rect.top < 60 || rect.bottom > vh - 120;
      if (offscreen) {
        userDetachedScroll = true;
        els.returnActiveBtn.hidden = false;
      } else if (userDetachedScroll) {
        userDetachedScroll = false;
        els.returnActiveBtn.hidden = true;
      }
    },
    { passive: true }
  );

  els.returnActiveBtn.addEventListener('click', () => {
    userDetachedScroll = false;
    els.returnActiveBtn.hidden = true;
    if (activeIdx >= 0 && wordEls[activeIdx]) {
      programmaticScrollUntil = performance.now() + 700;
      wordEls[activeIdx].scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  });

  // Audio events
  els.audio.addEventListener('waiting', () => {
    setPlayUI('loading');
    els.audioStatus.textContent = 'Tamponlanıyor…';
  });
  els.audio.addEventListener('playing', () => {
    setPlayUI('playing');
    els.audioStatus.textContent = '';
    els.audio.playbackRate = state.speed;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(tick);
  });
  els.audio.addEventListener('pause', () => {
    setPlayUI('paused');
    if (rafId) cancelAnimationFrame(rafId);
    if (currentEp) {
      state.positions[currentEp.id] = Math.floor(els.audio.currentTime);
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
    if (state.autoNext) {
      stepEpisode(1, true);
    }
  });
  els.audio.addEventListener('error', () => {
    setPlayUI('paused');
    els.audioStatus.textContent = 'Ses yüklenemedi';
  });

  // Player controls
  els.playBtn.addEventListener('click', () => {
    if (els.audio.paused) {
      setPlayUI('loading');
      els.audio.play().catch(() => {
        setPlayUI('paused');
      });
    } else {
      els.audio.pause();
    }
  });

  els.rewBtn.addEventListener('click', () => seekRelative(-10));
  els.fwdBtn.addEventListener('click', () => seekRelative(10));

  els.seekBar.addEventListener('input', () => {
    isSeeking = true;
    els.curTime.textContent = fmtTime(Number(els.seekBar.value));
  });
  els.seekBar.addEventListener('change', () => {
    const t = Number(els.seekBar.value);
    els.audio.currentTime = t;
    isSeeking = false;
    const idx = findWordAt(t);
    if (idx >= 0) setActive(idx, true);
  });

  els.speedBtn.addEventListener('click', () => {
    const cur = SPEEDS.indexOf(state.speed);
    const next = SPEEDS[(cur + 1) % SPEEDS.length];
    state.speed = next;
    els.audio.playbackRate = next;
    els.speedBtn.textContent = `${next}x`;
    saveState();
  });

  els.followBtn.addEventListener('click', () => {
    state.follow = !state.follow;
    userDetachedScroll = false;
    els.returnActiveBtn.hidden = true;
    els.followBtn.classList.toggle('active', state.follow);
    if (state.follow && activeIdx >= 0 && wordEls[activeIdx]) {
      scrollToWord(wordEls[activeIdx], true);
    }
    saveState();
  });

  // Navigation & panels
  els.openTocBtn.addEventListener('click', () => setTocOpen(true));
  els.topbarTitleBtn.addEventListener('click', () => setTocOpen(true));
  els.closeTocBtn.addEventListener('click', () => setTocOpen(false));
  els.tocBackdrop.addEventListener('click', () => setTocOpen(false));
  els.tocSearch.addEventListener('input', () => renderToc(els.tocSearch.value));

  els.openSettingsBtn.addEventListener('click', () => setSettingsOpen(true));
  els.closeSettingsBtn.addEventListener('click', () => setSettingsOpen(false));
  els.settingsBackdrop.addEventListener('click', () => setSettingsOpen(false));

  els.footerPrevBtn.addEventListener('click', () => stepEpisode(-1, false));
  els.footerNextBtn.addEventListener('click', () => stepEpisode(1, false));

  // Settings listeners
  document.querySelectorAll('[data-theme-pick]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.theme = btn.dataset.themePick;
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
    state.fontSize = Math.min(28, state.fontSize + 1);
    applyAppearance();
    saveState();
  });

  els.lineHeightRange.addEventListener('input', () => {
    state.lineHeight = Number(els.lineHeightRange.value);
    applyAppearance();
    saveState();
  });

  els.syncOffsetRange.addEventListener('input', () => {
    state.syncOffset = Number(els.syncOffsetRange.value);
    applyAppearance();
    saveState();
    const idx = findWordAt(els.audio.currentTime);
    if (idx >= 0) setActive(idx, false);
  });

  els.justifyToggle.addEventListener('change', () => {
    state.justify = els.justifyToggle.checked;
    applyAppearance();
    saveState();
  });

  els.autoNextToggle.addEventListener('change', () => {
    state.autoNext = els.autoNextToggle.checked;
    saveState();
  });

  // Keyboard shortcuts (desktop)
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.code === 'Space') {
      e.preventDefault();
      els.playBtn.click();
    } else if (e.code === 'ArrowLeft') {
      seekRelative(-10);
    } else if (e.code === 'ArrowRight') {
      seekRelative(10);
    } else if (e.code === 'Escape') {
      setTocOpen(false);
      setSettingsOpen(false);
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
      els.chapterTitle.textContent = 'Kitap yüklenemedi';
      els.chapterBody.innerHTML = `<p style="color:var(--ink-muted)">Manifest okunamadı: ${escapeHtml(err.message)}</p>`;
      return;
    }

    currentBookId = manifest.book_id || bookId;
    state.lastBookId = currentBookId;
    saveState();

    els.topbarBook.textContent = manifest.title;
    els.drawerBookTitle.textContent = manifest.title;
    els.chapterEyebrow.textContent = `${manifest.title.toLocaleUpperCase('tr')} · ${manifest.edition}`;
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
