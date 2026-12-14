(() => {
  "use strict";
  const api = globalThis.browser || chrome;
  const { message } = AppCore;
  const marker = "data-lt-ai-ui";
  for (const item of document.querySelectorAll("[data-lt-ai-ui]")) item.remove();
  for (const row of document.querySelectorAll("[data-lt-ai-translated]")) row.removeAttribute("data-lt-ai-translated");
  const buttons = new Map();
  let requestNumber = 0;
  let lastTranslation;
  let cacheGeneration = 0;
  let provider, active, song, note, track, picker = false, queued = false, revisionCheck = 0;
  const ui = (tag, role) => {
    const element = document.createElement(tag);
    element.setAttribute(marker, role);
    if (tag === "button") element.type = "button";
    return element;
  };
  const toolbar = ui("div", "toolbar");
  const songButton = ui("button", "song");
  const pickButton = ui("button", "pick");
  const status = ui("span", "status");
  status.setAttribute("role", "status");
  toolbar.append(songButton, pickButton, status);

  function rows() {
    return getSongLyrics().filter(row => row.getClientRects().length && getLyricsSourceText(row).trim());
  }
  function trackId() {
    const widget = document.querySelector('[data-testid^="now-playing-widget"]');
    return widget?.querySelector('a[href*="/track/"],a[href*="/episode/"]')?.getAttribute("href")
      || [location.pathname, widget?.textContent || document.title].join("|");
  }
  function removeSong() {
    if (!song) return;
    for (const { node, line } of song) {
      node.removeAttribute("data-lt-ai-translated");
      line.remove();
    }
    song = null;
  }
  function removeNote() {
    note?.line.remove();
    note = null;
  }
  function clearCache() {
    lastTranslation = null;
    cacheGeneration++;
  }
  function reset() {
    clearCache();
    clearPreview();
    if (active) {
      void api.runtime.sendMessage({ type: "ai:cancel", id: active.id }).catch(() => {});
      active = null;
    }
    removeSong();
    removeNote();
    picker = false;
    status.textContent = "";
    schedule();
  }
  function clearPreview() {
    active?.preview?.abort();
    for (const line of document.querySelectorAll('[data-lt-ai-ui="preview"]')) line.remove();
  }
  async function previewGoogle(task, snapshot, target) {
    const signal = task.preview.signal;
    let next = 0;
    async function worker() {
      while (!signal.aborted && next < snapshot.length) {
        const entry = snapshot[next++];
        if (!unchanged(entry) || task.track !== trackId()) return;
        if (entry.node.querySelector(".lyrics-translator-line")) continue;
        try {
          const text = await translateText(entry.text, target, fetch, undefined, signal);
          if (signal.aborted || active !== task || !unchanged(entry) || task.track !== trackId()) return;
          if (entry.node.querySelector(".lyrics-translator-line")) continue;
          const line = ui("p", "preview");
          line.lang = target;
          line.dir = "auto";
          line.textContent = text;
          line.title = "Google Translate";
          entry.node.append(line);
        } catch { return; }
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, snapshot.length) }, worker));
  }
  function updateControls() {
    if (!provider) return;
    songButton.textContent = message(song ? "aiHide" : "aiTranslate", provider.host);
    pickButton.textContent = message("aiExplain", provider.host);
    pickButton.setAttribute("aria-pressed", String(picker));
    songButton.disabled = Boolean(active);
    pickButton.disabled = Boolean(active);
  }
  function unchanged(entry) {
    return entry.node.isConnected && getLyricsSourceText(entry.node) === entry.text;
  }
  function refresh() {
    queued = false;
    const visible = provider ? rows() : [];
    const identity = trackId();
    if (track !== identity) {
      track = identity;
      reset();
    }
    if (song && (song.length !== visible.length ||
        song.some((entry, i) => entry.node !== visible[i] || !entry.line.isConnected || !unchanged(entry)))) removeSong();
    if (note && (!note.line.isConnected || !unchanged(note))) removeNote();
    if (visible.length) {
      if (visible[0].previousElementSibling !== toolbar) visible[0].before(toolbar);
    } else {
      toolbar.remove();
    }
    const wanted = new Set(picker ? visible : []);
    for (const [row, button] of buttons) {
      if (!wanted.has(row) || button.parentElement !== row) {
        button.remove();
        buttons.delete(row);
      }
    }
    for (const row of wanted) {
      if (buttons.has(row)) continue;
      const button = ui("button", "line");
      button.textContent = message("aiExplainLine");
      button.addEventListener("click", event => {
        event.stopPropagation();
        if (event.isTrusted) void run(row);
      });
      row.append(button);
      buttons.set(row, button);
    }
    updateControls();
  }
  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(refresh);
  }

  async function run(selected) {
    if (!provider || active) return;
    if (!selected && song) { removeSong(); refresh(); return; }
    const visible = rows();
    const index = selected ? visible.indexOf(selected) : -1;
    if (!visible.length || (selected && index < 0)) return;
    const start = selected ? Math.max(0, index - 2) : 0;
    const scope = selected ? visible.slice(start, index + 3) : visible;
    const snapshot = scope.map(node => ({ node, text: getLyricsSourceText(node) }));
    const task = { id: String(++requestNumber), track: trackId(), revision: provider.revision };
    active = task;
    status.textContent = message("aiWorking");
    updateControls();
    try {
      const stored = await api.storage.sync.get(["defaultTargetLanguage", "lyricsColor", "customLanguages", "disabledLanguages", "aiGooglePreview", "aiFastMode"]);
      const settings = AppCore.normalizeSettings(stored, navigator.language);
      const available = AppCore.getAvailableLanguages(languages, settings.customLanguages, settings.disabledLanguages);
      if (!available.length) throw new Error("enableHint");
      const target = AppCore.getTargetLanguage(available, settings.defaultTargetLanguage, Boolean(stored.defaultTargetLanguage));
      if (task !== active || task.track !== trackId() || !snapshot.every(unchanged)) return;
      const lines = snapshot.map(entry => entry.text);
      const cacheKey = selected ? null : JSON.stringify([task.track, task.revision, target, stored.aiFastMode === true, lines]);
      const cached = cacheKey && lastTranslation?.key === cacheKey ? lastTranslation.value : null;
      const generation = cacheGeneration;
      if (!cached && !selected && stored.aiGooglePreview === true && await canSendGoogleLyrics() && task === active) {
        task.preview = new AbortController();
        void previewGoogle(task, snapshot, target);
      }
      if (task !== active) return;
      const result = cached ? { ok: true, value: cached } : await api.runtime.sendMessage({
        type: "ai:request", id: task.id, revision: task.revision,
        action: selected ? "explain" : "translate", lines, target, index: index - start,
      });
      if (task !== active || task.track !== trackId() || !snapshot.every(unchanged)) return;
      if (!result?.ok) throw new Error(result?.error || "aiRequestError");
      if (selected) {
        removeNote();
        const line = ui("p", "note");
        line.lang = target;
        line.dir = "auto";
        line.textContent = result.value;
        selected.append(line);
        note = { ...snapshot[index - start], line };
      } else {
        const current = rows();
        if (current.length !== snapshot.length || snapshot.some((entry, i) => current[i] !== entry.node)) return;
        if (generation === cacheGeneration) lastTranslation = { key: cacheKey, value: result.value };
        song = snapshot.map((entry, i) => {
          const line = ui("p", "translation");
          line.lang = target;
          line.dir = "auto";
          line.textContent = result.value[i];
          line.style.color = settings.lyricsColor;
          entry.node.setAttribute("data-lt-ai-translated", "");
          entry.node.append(line);
          return { ...entry, line };
        });
      }
      status.textContent = "";
    } catch (error) {
      if (task === active) status.textContent = message(/^(ai[A-Z]\w+|enableHint)$/.test(error.message) ? error.message : "aiRequestError");
    } finally {
      if (task === active) {
        clearPreview();
        active = null;
        if (status.textContent === message("aiWorking")) status.textContent = "";
        schedule();
      }
    }
  }
  songButton.addEventListener("click", event => {
    event.stopPropagation();
    if (event.isTrusted) void run(null);
  });
  pickButton.addEventListener("click", event => {
    event.stopPropagation();
    if (!event.isTrusted || active) return;
    picker = !picker;
    if (!picker) removeNote();
    status.textContent = picker ? message("aiPickHint") : "";
    refresh();
  });

  document.addEventListener("click", event => {
    if (!picker || active || !event.isTrusted || event.button !== 0 || !(event.target instanceof Element)) return;
    const row = event.target.closest(SongLyricsSelector);
    if (!row || event.target.closest("[data-lt-ai-ui], a, input")) return;
    event.preventDefault();
    event.stopPropagation();
    void run(row);
  }, true);

  const observer = new MutationObserver(records => {
    const watched = SongLyricsSelector + ',[data-testid^="now-playing-widget"],title';
    for (const record of records) {
      const el = record.target.nodeType === 1 ? record.target : record.target.parentElement;
      if (el?.closest("[data-lt-ai-ui],.lyrics-translator-line")) continue;
      const changed = [...(record.addedNodes || []), ...(record.removedNodes || [])];
      if (changed.length && changed.every(node => node.nodeType === 1 && node.hasAttribute(marker))) continue;
      if (el?.closest(watched) || changed.some(node => node.nodeType === 1 &&
          (node.matches(watched) || node.querySelector(watched)))) {
        schedule();
        break;
      }
    }
  });
  async function loadProvider() {
    const version = ++revisionCheck;
    let next;
    try { const response = await api.runtime.sendMessage({ type: "ai:info" }); next = response?.value; }
    catch { next = null; }
    if (version !== revisionCheck || provider?.revision === next?.revision) return;
    reset();
    provider = next;
    observer.disconnect();
    if (provider) observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributeFilter: ["href"] });
    refresh();
  }
  api.storage.sync.onChanged.addListener(changes => {
    if (changes.aiGooglePreview && changes.aiGooglePreview.newValue !== true) clearPreview();
    if (changes.defaultTargetLanguage || changes.disabledLanguages || changes.customLanguages) reset();
    if (changes.lyricsColor && song) {
      for (const entry of song) entry.line.style.color = AppCore.normalizeSettings({ lyricsColor: changes.lyricsColor.newValue }).lyricsColor;
    }
  });
  window.addEventListener("focus", loadProvider);
  globalThis.resetLyricsAI = reset;
  globalThis.clearLyricsAICache = clearCache;
  globalThis.clearLyricsPreview = clearPreview;
  globalThis.refreshLyricsAI = loadProvider;
  void loadProvider();
})();
