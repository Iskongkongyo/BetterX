  // ── IndexedDB ─────────────────────────────────────────────────────
  function queueDbWrite(task) {
    state.dbWriteQueue = state.dbWriteQueue
      .then(() => task())
      .catch((err) => {
        state.dbWriteFailureVersion = (state.dbWriteFailureVersion || 0) + 1;
        state.lastDbWriteError = err || new Error('IndexedDB write failed');
        console.error('[BetterX] IndexedDB write failed:', err);
      });
    return state.dbWriteQueue;
  }

  function queueSettingsPersist(changedKeys) {
    // 无参数的队列调用表示恢复整份设置。
    const selection = changedKeys === undefined ? null : changedKeys;
    const snapshot = sanitizeSettings(state.settings);
    const keys = selection === null ? Object.keys(SETTINGS_SCHEMA) : (Array.isArray(selection) ? selection : []);
    const generations = new Map(keys.map((key) => {
      const generation = (settingsWriteGenerations.get(key) || 0) + 1;
      settingsWriteGenerations.set(key, generation);
      return [key, generation];
    }));
    return queueDbWrite(async () => {
      await persistSettings(selection, snapshot);
      const restore = {};
      for (const [key, generation] of generations) {
        if (settingsWriteGenerations.get(key) === generation
            && settingsValueChanged(state.settings[key], snapshot[key])) restore[key] = snapshot[key];
      }
      if (Object.keys(restore).length) {
        state.settings = { ...state.settings, ...restore };
        runSettingsEffects(restore);
        resetPaging();
        refreshUI({ keepScroll: true });
      }
    });
  }
  function queuePostPut(post, options) { return queueDbWrite(() => dbPutPost(post, options)); }
  function queuePostPatch(id, changes) { return queueDbWrite(() => dbPatchPost(id, changes)); }

  function openDb() {
    if (state.dbPromise) return state.dbPromise;
    const openPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      let settled = false;
      let blockedTimer = null;
      const rejectOpen = (error) => {
        if (settled) return;
        settled = true;
        if (blockedTimer) clearTimeout(blockedTimer);
        reject(error);
      };
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(POSTS_STORE)) {
          const postsStore = db.createObjectStore(POSTS_STORE, { keyPath: 'id' });
          postsStore.createIndex('lastCapturedAt', 'lastCapturedAt', { unique: false });
          postsStore.createIndex('favorite', 'favorite', { unique: false });
          postsStore.createIndex('clicked', 'clicked', { unique: false });
        }
        if (!db.objectStoreNames.contains(SETTINGS_STORE)) {
          db.createObjectStore(SETTINGS_STORE, { keyPath: 'key' });
        }
      };
      request.onblocked = () => {
        console.warn('[BetterX] IndexedDB upgrade is blocked by another X tab.');
        if (state.rootEl) showToast('⚠️ 数据库升级被其他 X 标签页阻塞；请关闭旧标签页后刷新', 7000);
        if (!blockedTimer) {
          blockedTimer = setTimeout(() => {
            const error = new Error('IndexedDB upgrade blocked by another tab');
            error.code = 'DB_OPEN_BLOCKED';
            rejectOpen(error);
          }, DB_OPEN_BLOCKED_TIMEOUT_MS);
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        if (settled) {
          try { db.close(); } catch (err) {}
          return;
        }
        settled = true;
        if (blockedTimer) clearTimeout(blockedTimer);
        db.onversionchange = () => {
          try { db.close(); } catch (err) {}
          if (state.dbPromise === openPromise) state.dbPromise = null;
        };
        resolve(db);
      };
      request.onerror = () => rejectOpen(request.error || new Error('IndexedDB open failed'));
    });
    state.dbPromise = openPromise;
    openPromise.catch(() => {
      if (state.dbPromise === openPromise) state.dbPromise = null;
    });
    return openPromise;
  }

  async function dbRead(storeName, requestFactory) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const store = db.transaction(storeName, 'readonly').objectStore(storeName);
      const request = requestFactory(store);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function dbWrite(storeName, mutate) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      mutate(tx.objectStore(storeName));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  async function dbGetAllPosts() {
    return (await dbRead(POSTS_STORE, (store) => store.getAll())) || [];
  }

  async function dbGetPost(id) {
    return await dbRead(POSTS_STORE, (store) => store.get(id));
  }

  async function dbPutPost(post, options) {
    const opts = options || {};
    let storedPost = post;
    if (opts.preserveUserState === true) {
      const db = await openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(POSTS_STORE, 'readwrite');
        const store = tx.objectStore(POSTS_STORE);
        const request = store.get(post.id);
        request.onsuccess = () => {
          const current = request.result;
          if (!current) { store.put(post); return; }
          storedPost = {
            ...current,
            ...post,
            favorite: !!current.favorite,
            pinned: !!current.pinned,
            clicked: !!current.clicked,
            flashLost: !!(current.flashLost || post.flashLost),
            note: typeof current.note === 'string' ? current.note : (post.note || ''),
            firstViewedAt: current.firstViewedAt || post.firstViewedAt || 0,
            lastViewedAt: Math.max(current.lastViewedAt || 0, post.lastViewedAt || 0),
            lastClickedAt: Math.max(current.lastClickedAt || 0, post.lastClickedAt || 0),
          };
          store.put(storedPost);
        };
        request.onerror = () => reject(request.error);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } else {
      await dbWrite(POSTS_STORE, (store) => store.put(post));
    }
    if (storedPost !== post) {
      const index = getPostIndexById(storedPost.id);
      if (index >= 0) {
        state.posts[index] = { ...state.posts[index], ...storedPost };
        debouncedRefreshUI();
      }
    }
    publishCrossTabChange('post-changed', { id: String(post && post.id || '') });
    return storedPost;
  }

  async function dbPatchPost(id, changes) {
    const db = await openDb();
    let storedPost = null;
    await new Promise((resolve, reject) => {
      const tx = db.transaction(POSTS_STORE, 'readwrite');
      const store = tx.objectStore(POSTS_STORE);
      const request = store.get(id);
      request.onsuccess = () => {
        const current = request.result;
        if (current) {
          storedPost = { ...current, ...(changes || {}), id: current.id };
          if ('sourceLabel' in storedPost || 'sourceHistory' in storedPost || storedPost.capturedPath) {
            Object.assign(storedPost, normalizePostSourceFields(storedPost));
          }
          store.put(storedPost);
        }
      };
      request.onerror = () => reject(request.error);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    if (storedPost) {
      const index = getPostIndexById(storedPost.id);
      if (index >= 0) {
        state.posts[index] = storedPost;
        debouncedRefreshUI();
      }
    }
    publishCrossTabChange('post-changed', { id: String(id || '') });
  }

  function mergeImportedPost(existing, imported) {
    const importedNewer = (imported.lastCapturedAt || 0) > (existing.lastCapturedAt || 0);
    const newer = importedNewer ? imported : existing;
    const older = importedNewer ? existing : imported;
    // 展开版可能来自较早的备份。两版正文互不包含时，采用较新的抓取结果。
    const latestText = newer.text || '';
    const preview = latestText.replace(/(?:…|\.{3})\s*$/, '').trimEnd();
    const text = newer.lastCapturedAt === older.lastCapturedAt || !latestText || older.text?.startsWith(preview)
      ? selectRicherPostText(latestText, older.text) : latestText;
    return {
      ...older,
      ...newer,
      text,
      hasImage: !!(existing.hasImage || imported.hasImage),
      hasVideo: !!(existing.hasVideo || imported.hasVideo),
      id: existing.id,
      favorite: existing.favorite || imported.favorite,
      pinned: existing.pinned || imported.pinned,
      clicked: existing.clicked || imported.clicked,
      flashLost: existing.flashLost || imported.flashLost,
      note: existing.note || imported.note,
      sourceHistory: uniqueStrings([...(existing.sourceHistory || []), ...(imported.sourceHistory || [])]).slice(-8),
      mediaThumbs: uniqueStrings([...(newer.mediaThumbs || []), ...(older.mediaThumbs || [])]).slice(0, 4),
      avatarUrl: newer.avatarUrl || older.avatarUrl,
      capturedCount: Math.max(existing.capturedCount || 1, imported.capturedCount || 1),
      firstCapturedAt: Math.min(existing.firstCapturedAt || now(), imported.firstCapturedAt || now()),
      lastCapturedAt: Math.max(existing.lastCapturedAt || 0, imported.lastCapturedAt || 0),
      firstViewedAt: existing.firstViewedAt && imported.firstViewedAt
        ? Math.min(existing.firstViewedAt, imported.firstViewedAt)
        : Math.max(existing.firstViewedAt || 0, imported.firstViewedAt || 0),
      lastViewedAt: Math.max(existing.lastViewedAt || 0, imported.lastViewedAt || 0),
      lastClickedAt: Math.max(existing.lastClickedAt || 0, imported.lastClickedAt || 0),
    };
  }

  async function dbPutPosts(posts, options) {
    if (!posts || !posts.length) return;
    const opts = options || {};
    if (opts.mergeUserState === true) {
      const db = await openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(POSTS_STORE, 'readwrite');
        const store = tx.objectStore(POSTS_STORE);
        for (const post of posts) {
          const request = store.get(post.id);
          request.onsuccess = () => {
            const current = request.result;
            if (!current) { store.put(post); return; }
            store.put(mergeImportedPost(current, post));
          };
          request.onerror = () => reject(request.error);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } else {
      await dbWrite(POSTS_STORE, (store) => posts.forEach((post) => store.put(post)));
    }
    publishCrossTabChange('posts-reload');
  }

  async function dbDeletePost(id) {
    await dbWrite(POSTS_STORE, (store) => store.delete(id));
    publishCrossTabChange('post-changed', { id: String(id || '') });
  }

  async function dbDeleteMany(ids, options) {
    if (!ids || !ids.length) return;
    const opts = options || {};
    const preservedPosts = [];
    if (opts.preserveProtected === true) {
      const db = await openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(POSTS_STORE, 'readwrite');
        const store = tx.objectStore(POSTS_STORE);
        for (const id of ids) {
          const request = store.get(id);
          request.onsuccess = () => {
            const current = request.result;
            if (current && (current.favorite || current.pinned)) preservedPosts.push(current);
            else store.delete(id);
          };
          request.onerror = () => reject(request.error);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } else {
      await dbWrite(POSTS_STORE, (store) => ids.forEach((id) => store.delete(id)));
    }
    if (preservedPosts.length) {
      const byId = new Map(state.posts.map((post) => [String(post.id), post]));
      preservedPosts.map(sanitizeImportedPost).filter(Boolean)
        .forEach((post) => byId.set(String(post.id), post));
      state.posts = [...byId.values()];
      rebuildPostIndex();
      debouncedRefreshUI();
    }
    publishCrossTabChange('posts-reload');
  }

  async function dbGetSetting(key) {
    return (await dbRead(SETTINGS_STORE, (store) => store.get(key)))?.value;
  }

  async function dbPutSetting(key, value) {
    await dbWrite(SETTINGS_STORE, (store) => store.put({ key, value }));
    if (key === 'settings') publishCrossTabChange('settings-reload');
  }

  async function dbMergeSettings(partial, fallback) {
    const db = await openDb();
    let merged = fallback;
    await new Promise((resolve, reject) => {
      const tx = db.transaction(SETTINGS_STORE, 'readwrite');
      const store = tx.objectStore(SETTINGS_STORE);
      const request = store.get('settings');
      request.onsuccess = () => {
        const current = request.result && request.result.value;
        const base = current && typeof current === 'object' && !Array.isArray(current)
          ? sanitizeSettings(migrateSettingsDefaults(current))
          : fallback;
        const changes = typeof partial === 'function' ? partial(base) : partial;
        merged = sanitizeSettings({ ...base, ...changes });
        store.put({ key: 'settings', value: merged });
      };
      request.onerror = () => reject(request.error);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    publishCrossTabChange('settings-reload');
    return merged;
  }

  function publishCrossTabChange(type, payload) {
    if (!crossTabChannel) return;
    try { crossTabChannel.postMessage({ type, ...(payload || {}) }); }
    catch (err) { debugLog('cross-tab publish failed:', err); }
  }

  function scheduleCrossTabReload(type, id) {
    if (type === 'posts-reload') {
      crossTabReloadAllPosts = true;
      crossTabReloadPostIds.clear();
    } else if (type === 'post-changed' && id && !crossTabReloadAllPosts) {
      crossTabReloadPostIds.add(String(id));
    } else if (type === 'settings-reload') {
      crossTabReloadSettings = true;
    }
    if (crossTabReloadTimer) return;
    crossTabReloadTimer = setTimeout(flushCrossTabReload, 60);
  }

  async function flushCrossTabReload() {
    crossTabReloadTimer = null;
    const reloadAllPosts = crossTabReloadAllPosts;
    const reloadSettings = crossTabReloadSettings;
    const postIds = [...crossTabReloadPostIds];
    crossTabReloadAllPosts = false;
    crossTabReloadSettings = false;
    crossTabReloadPostIds.clear();
    let postsChanged = false;
    try {
      if (reloadAllPosts) {
        state.posts = (await dbGetAllPosts()).map(sanitizeImportedPost).filter(Boolean)
          .sort((a, b) => (b.lastCapturedAt || 0) - (a.lastCapturedAt || 0));
        rebuildPostIndex();
        postsChanged = true;
      } else if (postIds.length) {
        const records = await Promise.all(postIds.map(async (id) => [id, await dbGetPost(id)]));
        const byId = new Map(state.posts.map((post) => [String(post.id), post]));
        for (const [id, rawPost] of records) {
          const post = sanitizeImportedPost(rawPost);
          if (post) byId.set(String(id), post);
          else byId.delete(String(id));
        }
        state.posts = [...byId.values()];
        rebuildPostIndex();
        postsChanged = true;
      }
      if (reloadSettings) {
        const savedSettings = await dbGetSetting('settings');
        if (savedSettings && typeof savedSettings === 'object') applySettingsSnapshot(savedSettings);
      }
      if (postsChanged) {
        bumpKeywordCache();
        resetPaging();
        refreshUI({ keepScroll: true });
      }
    } catch (err) {
      console.error('[BetterX] cross-tab reload failed:', err);
    }
  }

  function installCrossTabSync() {
    if (crossTabChannel || typeof BroadcastChannel !== 'function') return;
    try {
      crossTabChannel = new BroadcastChannel(CROSS_TAB_CHANNEL_NAME);
      crossTabChannel.addEventListener('message', (event) => {
        const message = event && event.data;
        if (!message || typeof message !== 'object') return;
        if (message.type === 'post-changed') scheduleCrossTabReload(message.type, message.id);
        else if (message.type === 'posts-reload' || message.type === 'settings-reload') {
          scheduleCrossTabReload(message.type);
        }
      });
    } catch (err) {
      crossTabChannel = null;
      debugLog('cross-tab sync unavailable:', err);
    }
  }

  // ── 数据操作 ─────────────────────────────────────────────────────
  function rebuildPostIndex() {
    state.postIndexById = new Map(state.posts.map((post, index) => [String(post.id), index]));
    indexedPosts = state.posts;
    indexedPostLength = state.posts.length;
  }

  function ensurePostIndex() {
    if (indexedPosts !== state.posts || indexedPostLength !== state.posts.length) rebuildPostIndex();
  }

  function appendPost(post) {
    ensurePostIndex();
    state.posts.push(post);
    state.postIndexById.set(String(post.id), state.posts.length - 1);
    indexedPostLength = state.posts.length;
  }

  function getPostIndexById(id) {
    ensurePostIndex();
    const key = String(id);
    const cached = state.postIndexById.get(key);
    if (cached == null) return -1;
    if (state.posts[cached] && String(state.posts[cached].id) === key) return cached;
    // 仅在发现已有条目的位置失效时恢复索引，缺失 ID 不触发全表查询。
    rebuildPostIndex();
    return state.postIndexById.get(key) ?? -1;
  }
  function getPostById(id) {
    const index = getPostIndexById(id);
    return index >= 0 ? state.posts[index] : undefined;
  }
  function protectedPost(p) { return !!(p.favorite || p.pinned); }

  function prunePostRuntimeCaches(ids) {
    for (const rawId of ids || []) {
      const id = String(rawId);
      matchCache.delete(id);
      state.visibleMap.delete(id);
      state.expandedPosts.delete(id);
      state.noteDrafts.delete(id);
      mediaRegistry.delete(id);
      cardRegistry.delete(id);
    }
  }

  let postLimitWarningShownForMax = 0;
  let postLimitWarningTimer = null;
  let postLimitWarningReady = false;

  function getPostLimitWarningThreshold(maxPosts) {
    const maximum = clampInt(maxPosts, 50, 5000, DEFAULT_SETTINGS.maxPosts);
    return Math.max(1, Math.ceil(maximum * 0.9));
  }

  function formatPostLimitWarningCount(count, maximum) {
    if (UI_LANGUAGE === 'zh-TW') return `目前已記錄 ${count} 筆貼文；設定的「最大筆數」為 ${maximum} 筆。`;
    if (UI_LANGUAGE === 'ja') return `現在 ${count} 件を記録しています。設定された上限は ${maximum} 件です。`;
    if (UI_LANGUAGE === 'en') return `Currently recorded: ${count} posts; the configured maximum is ${maximum}.`;
    return `当前已记录 ${count} 条帖子，设置的“最大条数”为 ${maximum} 条。`;
  }

  function openAdvancedSettingsFromPostLimitWarning() {
    togglePanel(true);
    setPanelView('settings');
    setTimeout(() => {
      const advanced = state.panelEl && state.panelEl.querySelector('#BetterX-advanced-settings');
      if (!advanced) return;
      advanced.open = true;
      try { advanced.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (err) {}
      if (state.maxPostsInputEl) {
        try { state.maxPostsInputEl.focus({ preventScroll: true }); } catch (err) { state.maxPostsInputEl.focus(); }
        state.maxPostsInputEl.select();
      }
    }, 0);
  }

  function maybeShowPostLimitWarning() {
    if (!postLimitWarningReady || !state.settingsLoaded || state.settings.postLimitWarningDisabled || !state.rootEl) return false;
    const maximum = clampInt(state.settings.maxPosts, 50, 5000, DEFAULT_SETTINGS.maxPosts);
    const threshold = getPostLimitWarningThreshold(maximum);
    const count = state.posts.length;
    if (count < threshold) {
      if (postLimitWarningShownForMax === maximum) postLimitWarningShownForMax = 0;
      return false;
    }
    if (postLimitWarningShownForMax === maximum) return false;
    // 不覆盖语言选择、Firefox 兼容询问等正在显示的对话框，稍后再提醒。
    if (document.getElementById('BetterX-choice-dialog')) {
      if (!postLimitWarningTimer) {
        postLimitWarningTimer = setTimeout(() => {
          postLimitWarningTimer = null;
          maybeShowPostLimitWarning();
        }, 1200);
      }
      return false;
    }
    postLimitWarningShownForMax = maximum;
    showBetterXDialog({
      title: '帖子记录即将达到上限',
      bodyHtml: `
        <p>${escapeHtml(formatPostLimitWarningCount(count, maximum))}</p>
        <p>${escapeHtml(uiText('达到上限后，新帖子仍会继续记录；最旧的未收藏、未置顶帖子会被删除。收藏和置顶帖子不会被上限删除，因此总数有时可能超过设置值。'))}</p>
        <p>${escapeHtml(uiText('你可以打开“高级设置”调大“最大条数”，或先导出备份。'))}</p>
      `,
      primaryText: '打开高级设置',
      secondaryText: '导出备份',
      tertiaryText: '不再提示',
      showCloseIcon: true,
      onPrimary: openAdvancedSettingsFromPostLimitWarning,
      onSecondary: backupAll,
      onTertiary: () => setSettingsPartial({ postLimitWarningDisabled: true }),
    });
    return true;
  }

  // 超出上限时修剪，但永不删除收藏 / 置顶的帖子。
  function trimPostsToMax() {
    const max = state.settings.maxPosts || 500;
    if (state.posts.length <= max) return [];
    const kept = state.posts.filter(protectedPost);
    const others = state.posts
      .filter((p) => !protectedPost(p))
      .sort((a, b) => (b.lastCapturedAt || 0) - (a.lastCapturedAt || 0));
    const allowOthers = Math.max(0, max - kept.length);
    if (others.length <= allowOthers) return [];
    const toDelete = others.slice(allowOthers);
    const keepOthers = others.slice(0, allowOthers);
    state.posts = [...kept, ...keepOthers];
    rebuildPostIndex();
    const ids = toDelete.map((p) => p.id);
    prunePostRuntimeCaches(ids);
    return ids;
  }

  async function enforceMaxPosts() {
    const ids = trimPostsToMax();
    if (!ids.length) return;
    await dbDeleteMany(ids, { preserveProtected: true });
  }

  // ── 统计 / 筛选栏 ───────────────────────────────────────────────
  function refreshBadge() {
    if (!state.badgeEl) return;
    const totalCount = state.posts.length;
    let flashCount = 0, unreadCount = 0;
    for (const p of state.posts) {
      if (!p.clicked) unreadCount++;
      if (p.flashLost && !p.clicked) flashCount++;
    }
    if (state.badgeEl.classList.contains('mobile-mode')) {
      const iconHtml = APP_ICON_URL
        ? `<img class="BetterX-mobile-icon" src="${escapeHtml(APP_ICON_URL)}" alt="" draggable="false" />`
        : '<span class="BetterX-mobile-icon-fallback">🧰</span>';
      state.badgeEl.innerHTML = `${iconHtml}<span class="BetterX-mobile-dot" style="display:${unreadCount > 0 ? 'block' : 'none'}">${unreadCount}</span>`;
    } else {
      state.badgeEl.textContent = uiText(`总数 ${totalCount} · 未读${unreadCount}${flashCount ? ` · ⚡${flashCount}` : ''}`);
    }
  }

  function buildSummaryHtml() {
    const total = state.posts.length;
    let unread = 0, opened = 0, favorite = 0, flash = 0, keywordHits = 0, pinned = 0;
    for (const p of state.posts) {
      if (!p.clicked) unread++; else opened++;
      if (p.favorite) favorite++;
      if (p.pinned) pinned++;
      if (p.flashLost && !p.clicked) flash++;
      if (computeMatchedKeywords(p).length > 0) keywordHits++;
    }
    return uiHtml`
      <div class="BetterX-stat">总数 <b>${total}</b></div>
      <div class="BetterX-stat">未打开 <b>${unread}</b></div>
      <div class="BetterX-stat">已打开 <b>${opened}</b></div>
      <div class="BetterX-stat">已收藏 <b>${favorite}</b></div>
      <div class="BetterX-stat">已置顶 <b>${pinned}</b></div>
      <div class="BetterX-stat">快速消失 <b>${flash}</b></div>
      <div class="BetterX-stat">命中关键词 <b>${keywordHits}</b></div>
    `;
  }

  function buildFilterHtml() {
    return FILTERS.map((f) => {
      const active = state.settings.filter === f.key ? 'active' : '';
      return `<button class="BetterX-chip ${active}" data-action="set-filter" data-filter="${escapeHtml(f.key)}">${escapeHtml(uiText(f.label))}</button>`;
    }).join('');
  }

  function getAvailableSources() {
    return uniqueStrings(state.posts.map((p) => normalizeSourceLabel(p.sourceLabel)).filter(Boolean))
      .sort((a, b) => {
        const rank = (source) => SOURCE_SORT_RANK.get(source)
          ?? (/^Profile\s+@/i.test(source) ? 100 : 10);
        const rankDiff = rank(a) - rank(b);
        return rankDiff || localizeSourceLabel(a).localeCompare(localizeSourceLabel(b), UI_LANGUAGE);
      });
  }

  function localizeSourceLabel(source) {
    const raw = String(source || '').trim();
    if (SOURCE_EXACT_LABELS[raw]) return SOURCE_EXACT_LABELS[raw];
    if (/^Thread\s+@/i.test(raw)) return raw.replace(/^Thread\s+/i, '帖子详情 ');
    if (/^Profile\s+@/i.test(raw)) return raw.replace(/^Profile\s+/i, '个人主页 ');
    return raw;
  }

  function buildSourceOptionsHtml() {
    const selected = state.settings.sourceFilter || 'all';
    const options = ['all', ...getAvailableSources()];
    return options.map((source) => {
      const label = source === 'all' ? '全部来源' : localizeSourceLabel(source);
      const isSelected = selected === source ? 'selected' : '';
      return `<option value="${escapeHtml(source)}" ${isSelected}>${escapeHtml(uiText(label))}</option>`;
    }).join('');
  }

  function buildMediaOptionsHtml() {
    const selected = state.settings.mediaFilter || 'all';
    return MEDIA_FILTERS.map((f) => {
      const isSelected = selected === f.key ? 'selected' : '';
      return `<option value="${escapeHtml(f.key)}" ${isSelected}>${escapeHtml(uiText(f.label))}</option>`;
    }).join('');
  }

  function buildQuickFilterStateText() {
    const filterKey = state.settings.filter || DEFAULT_SETTINGS.filter;
    const filterLabel = FILTERS.find((item) => item.key === filterKey)?.label || '全部';
    const source = state.settings.sourceFilter || 'all';
    const sourceLabel = source === 'all' ? '全部来源' : (localizeSourceLabel(source) || '全部来源');
    const mediaKey = state.settings.mediaFilter || DEFAULT_SETTINGS.mediaFilter;
    const mediaLabel = MEDIA_FILTERS.find((item) => item.key === mediaKey)?.label || '全部媒体';
    const sortKey = state.settings.sortBy || DEFAULT_SETTINGS.sortBy;
    const sortLabel = SORT_LABELS[sortKey] || SORT_LABELS.smart;
    return `(当前选择：${filterLabel} · ${sourceLabel} · ${mediaLabel} · ${sortLabel})`;
  }

  function updateQuickFilterHeader() {
    if (state.quickFilterDetailsEl) {
      const shouldOpen = !!state.settings.quickFilterOpen;
      if (state.quickFilterDetailsEl.open !== shouldOpen) state.quickFilterDetailsEl.open = shouldOpen;
    }
    if (state.quickFilterStateEl) {
      const text = buildQuickFilterStateText();
      state.quickFilterStateEl.textContent = uiText(text);
      state.quickFilterStateEl.title = uiText(text);
    }
  }

  function updateDownloadAdvancedHeader() {
    if (state.downloadAdvancedDetailsEl) {
      const shouldOpen = !!state.settings.downloadAdvancedOpen;
      if (state.downloadAdvancedDetailsEl.open !== shouldOpen) state.downloadAdvancedDetailsEl.open = shouldOpen;
    }
    if (!state.downloadAdvancedStateEl) return;
    const customized = normalizeDownloadNameTemplate(state.settings.downloadFileNameTemplate || DEFAULT_SETTINGS.downloadFileNameTemplate) !== DEFAULT_SETTINGS.downloadFileNameTemplate
      || normalizeDownloadNameTemplate(state.settings.downloadZipNameTemplate || DEFAULT_SETTINGS.downloadZipNameTemplate) !== DEFAULT_SETTINGS.downloadZipNameTemplate
      || !!state.settings.downloadNameRegex
      || !!state.settings.downloadNameReplacement;
    state.downloadAdvancedStateEl.hidden = !customized;
    state.downloadAdvancedStateEl.textContent = customized ? uiText('已自定义') : '';
  }

  function buildSkipSourcesHtml() {
    const skip = state.settings.skipSources || [];
    return SKIP_SOURCE_OPTIONS.map((o) => {
      const active = skip.includes(o.key) ? 'active' : '';
      return `<button class="BetterX-chip ${active}" data-action="toggle-skip" data-skip="${escapeHtml(o.key)}">${escapeHtml(uiText(o.label))}</button>`;
    }).join('');
  }

  function updateSortHint() {
    if (!state.sortHintEl) return;
    const sortBy = state.settings.sortBy || DEFAULT_SETTINGS.sortBy;
    state.sortHintEl.textContent = uiText(SORT_HINTS[sortBy] || SORT_HINTS.smart);
  }

  function passesMediaFilter(p) {
    switch (state.settings.mediaFilter) {
      case 'image': return !!p.hasImage;
      case 'video': return !!p.hasVideo;
      case 'text':  return !p.hasImage && !p.hasVideo;
      default: return true;
    }
  }

  function filterPosts(posts) {
    let result = [...posts];
    switch (state.settings.filter) {
      case 'unread':   result = result.filter((p) => !p.clicked); break;
      case 'flash':    result = result.filter((p) => p.flashLost && !p.clicked); break;
      case 'favorite': result = result.filter((p) => p.favorite); break;
      case 'pinned':   result = result.filter((p) => p.pinned); break;
      case 'opened':   result = result.filter((p) => p.clicked); break;
      case 'keyword':  result = result.filter((p) => computeMatchedKeywords(p).length > 0); break;
      default: break;
    }
    if (state.settings.sourceFilter && state.settings.sourceFilter !== 'all') {
      result = result.filter((p) => p.sourceLabel === state.settings.sourceFilter);
    }
    result = result.filter(passesMediaFilter);
    if ((state.settings.excludeKeywords || []).length) {
      result = result.filter((p) => !matchesExclude(p));
    }
    const q = (state.searchQuery || '').trim().toLowerCase();
    if (q) {
      result = result.filter((p) =>
        (p.displayName || '').toLowerCase().includes(q) ||
        (p.username    || '').toLowerCase().includes(q) ||
        (p.text        || '').toLowerCase().includes(q) ||
        (p.note        || '').toLowerCase().includes(q)
      );
    }
    const sortBy = state.settings.sortBy || 'smart';
    result.sort((a, b) => {
      // 以下三种时间排序刻意不让置顶、收藏或闪现记录插队，便于按顺序找回刚浏览的帖子。
      if (sortBy === 'recent_viewed') {
        return (b.lastViewedAt || b.lastCapturedAt || 0) - (a.lastViewedAt || a.lastCapturedAt || 0);
      }
      if (sortBy === 'recent_captured') return (b.lastCapturedAt || 0) - (a.lastCapturedAt || 0);
      if (sortBy === 'first_captured') return (b.firstCapturedAt || b.lastCapturedAt || 0) - (a.firstCapturedAt || a.lastCapturedAt || 0);
      if (sortBy === 'time_asc') return (a.firstCapturedAt || a.lastCapturedAt || 0) - (b.firstCapturedAt || b.lastCapturedAt || 0);
      const pinDiff = Number(!!b.pinned) - Number(!!a.pinned);
      if (pinDiff !== 0) return pinDiff;
      if (sortBy === 'captures')  return (b.capturedCount || 1) - (a.capturedCount || 1);
      if (sortBy === 'author')    return (a.displayName || '').localeCompare(b.displayName || '');
      if (sortBy === 'source')    return (a.sourceLabel || '').localeCompare(b.sourceLabel || '');
      const favDiff = Number(!!b.favorite) - Number(!!a.favorite);
      if (favDiff !== 0) return favDiff;
      const flashDiff = Number(!!b.flashLost) - Number(!!a.flashLost);
      if (flashDiff !== 0) return flashDiff;
      return (b.lastCapturedAt || 0) - (a.lastCapturedAt || 0);
    });
    return result;
  }

  // ── 渲染 ─────────────────────────────────────────────────────────
  function renderKeywordTags(matchedKeywords) {
    if (!matchedKeywords.length) return '';
    return matchedKeywords.map((kw) => `<span class="BetterX-tag keyword">${escapeHtml(kw)}</span>`).join('');
  }

  function renderMetaTags(post) {
    const tags = [];
    if (post.pinned) tags.push(uiHtml`<span class="BetterX-tag pin">📌 置顶</span>`);
    if (post.favorite) tags.push(uiHtml`<span class="BetterX-tag fav">★ 已收藏</span>`);
    if (post.flashLost && !post.clicked) tags.push(uiHtml`<span class="BetterX-tag flash">⚡ 快速消失</span>`);
    if (post.clicked) tags.push(uiHtml`<span class="BetterX-tag opened">👁 已打开</span>`);
    if (post.hasImage) tags.push(uiHtml`<span class="BetterX-tag">🖼 图片</span>`);
    if (post.hasVideo) tags.push(uiHtml`<span class="BetterX-tag">🎬 视频</span>`);
    if (post.sourceLabel) tags.push(uiHtml`<span class="BetterX-tag source">来源: ${escapeHtml(uiText(localizeSourceLabel(post.sourceLabel)))}</span>`);
    return tags.join('');
  }

  function renderThumbs(post) {
    const thumbs = uniqueStrings((post.mediaThumbs || []).map(safeImportedAssetUrl).filter(Boolean)).slice(0, 4);
    if (!thumbs.length) return '';
    return `<div class="BetterX-thumbs">${thumbs.map((src, index) =>
      uiHtml`<button type="button" class="BetterX-thumb-button" data-action="preview-image" data-post-id="${escapeHtml(post.id)}" data-image-index="${index}" data-image-url="${escapeHtml(src)}" aria-label="放大查看第 ${index + 1} 张图片">
        <img class="BetterX-thumb" src="${escapeHtml(src)}" loading="lazy" referrerpolicy="no-referrer" alt="" />
      </button>`
    ).join('')}</div>`;
  }

  function renderPostItem(post) {
    const matchedKeywords = computeMatchedKeywords(post);
    const authorInfo = cleanAuthorInfo(post.displayName, post.username, post.timeLabel);
    const displayName = authorInfo.displayName;
    const username = authorInfo.username;
    const timeLabel = authorInfo.timeLabel || post.timeLabel || '';
    const handle = username.replace(/^@/, '');
    const profileUrl = /^[A-Za-z0-9_]{1,15}$/.test(handle) ? `https://x.com/${handle}` : '';

    const displayNameHtml = highlightText(displayName, matchedKeywords);
    const showHandle = username &&
      username.toLowerCase() !== displayName.toLowerCase() &&
      handle.toLowerCase() !== displayName.toLowerCase();
    const handleHtml = showHandle
      ? `<span class="BetterX-author-handle">${highlightText(username, matchedKeywords)}</span>`
      : '';

    const authorLabelHtml = `${displayNameHtml}${handleHtml ? ' ' + handleHtml : ''}`;
    const authorHtml = profileUrl
      ? uiHtml`<a class="BetterX-author-profile" href="${escapeHtml(profileUrl)}" title="打开 @${escapeHtml(handle)} 的个人主页">${authorLabelHtml}</a>`
      : authorLabelHtml;
    const timeHtml = timeLabel ? `<span class="BetterX-author-time"> · ${escapeHtml(timeLabel)}</span>` : '';
    const textHtml = post.text
      ? highlightText(post.text, matchedKeywords) : escapeHtml(uiText('(无正文)'));
    const isExpanded = state.expandedPosts.has(post.id);
    const isEditingNote = state.editingNoteId === post.id;
    const textIsLong = (post.text || '').length > 120;
    const historyText = (post.sourceHistory || []).length > 1
      ? uiHtml` · 历史来源: ${(post.sourceHistory || []).map((source) => uiText(localizeSourceLabel(source))).join(' / ')}`
      : '';
    const avatarUrl = safeImportedAssetUrl(post.avatarUrl);
    const avatarHtml = avatarUrl
      ? `<img class="BetterX-avatar" src="${escapeHtml(avatarUrl)}" referrerpolicy="no-referrer" alt="" />`
      : '';
    const noteHtml = isEditingNote
      ? uiHtml`<div class="BetterX-note-edit">
           <textarea class="BetterX-note-input" data-id="${escapeHtml(post.id)}" placeholder="在这里写备注…">${escapeHtml(state.noteDrafts.get(post.id) ?? post.note ?? '')}</textarea>
           <div class="BetterX-note-actions">
             <button class="BetterX-btn primary" data-action="save-note" data-id="${escapeHtml(post.id)}">保存备注</button>
             <button class="BetterX-btn" data-action="cancel-note">取消</button>
           </div>
         </div>`
      : uiHtml`<button class="BetterX-btn BetterX-note-btn" data-action="edit-note" data-id="${escapeHtml(post.id)}">${uiText(post.note ? '✏️ 备注' : '+ 备注')}</button>
         ${post.note ? `<div class="BetterX-note-text">💬 ${escapeHtml(post.note)}</div>` : ''}`;

    return uiHtml`
      <div class="BetterX-item ${post.flashLost ? 'is-flash-lost' : ''} ${post.pinned ? 'is-pinned' : ''} ${!post.clicked ? 'is-unread' : ''}" data-id="${escapeHtml(post.id)}">
        <div class="BetterX-item-top">
          <div class="BetterX-author">
            <div class="BetterX-author-head">
              ${avatarHtml}
              <div class="BetterX-author-line">${authorHtml}${timeHtml}</div>
            </div>
          <div class="BetterX-submeta">
            <span>抓取: ${escapeHtml(formatTime(post.lastCapturedAt))}</span>
            ${post.lastViewedAt ? uiHtml`<span>浏览: ${escapeHtml(formatTime(post.lastViewedAt))}</span>` : ''}
            <span>出现: ${escapeHtml(String(post.capturedCount || 1))} 次</span>
            </div>
          </div>
          <div class="BetterX-actions">
            <button class="BetterX-btn primary" data-action="open" data-id="${escapeHtml(post.id)}">打开</button>
            <button class="BetterX-btn" data-action="copy" data-id="${escapeHtml(post.id)}">复制链接</button>
            <button class="BetterX-btn" data-action="pin" data-id="${escapeHtml(post.id)}">${uiText(post.pinned ? '取消置顶' : '置顶')}</button>
            <button class="BetterX-btn" data-action="fav" data-id="${escapeHtml(post.id)}">${uiText(post.favorite ? '取消收藏' : '收藏')}</button>
            <button class="BetterX-btn danger" data-action="delete" data-id="${escapeHtml(post.id)}">删</button>
          </div>
        </div>

        <div class="BetterX-text ${textIsLong && !isExpanded ? 'collapsed' : ''}">${textHtml}</div>
        ${textIsLong ? uiHtml`<button class="BetterX-expand-btn" data-action="toggle-expand" data-id="${escapeHtml(post.id)}">${uiText(isExpanded ? '▲ 收起' : '▼ 展开全文')}</button>` : ''}

        ${renderThumbs(post)}

        <div class="BetterX-tags">
          ${renderMetaTags(post)}
          ${renderKeywordTags(matchedKeywords)}
        </div>

        <div class="BetterX-note-area">${noteHtml}</div>

        <div class="BetterX-bottom-meta">
          <span>当前来源: ${escapeHtml(uiText(localizeSourceLabel(post.sourceLabel) || '全部来源'))}</span>
          <span>${escapeHtml(historyText)}</span>
        </div>
      </div>
    `;
  }

  function snapshotNoteEditor() {
    const input = state.listEl?.querySelector('.BetterX-note-input');
    const id = input?.getAttribute('data-id');
    if (!id || id !== state.editingNoteId) return null;
    state.noteDrafts.set(id, input.value);
    return {
      id, element: input.closest('.BetterX-note-edit'), focused: document.activeElement === input,
      scrollTop: input.scrollTop,
    };
  }

  function renderPostList(html, snapshot) {
    const editingCard = snapshot?.element.closest('.BetterX-item');
    if (!editingCard || snapshot.id !== state.editingNoteId) {
      state.listEl.innerHTML = html;
      return;
    }
    const template = document.createElement('template');
    template.innerHTML = html;
    const nextCard = template.content.querySelector('.BetterX-note-edit')?.closest('.BetterX-item');
    if (!nextCard) { state.listEl.innerHTML = html; return; }

    // 编辑区域始终保持连接；仅复用一个已移除的 textarea 仍会清空浏览器撤销栈。
    const noteArea = snapshot.element.closest('.BetterX-note-area');
    editingCard.className = nextCard.className;
    for (const child of [...editingCard.children]) {
      if (child !== noteArea) child.remove();
    }
    let afterNote = false;
    for (const child of [...nextCard.children]) {
      if (child.classList.contains('BetterX-note-area')) { afterNote = true; continue; }
      if (afterNote) editingCard.appendChild(child);
      else editingCard.insertBefore(child, noteArea);
    }
    for (const child of [...state.listEl.childNodes]) {
      if (child !== editingCard) child.remove();
    }
    let afterCard = false;
    for (const child of [...template.content.childNodes]) {
      if (child === nextCard) { afterCard = true; continue; }
      if (afterCard) state.listEl.appendChild(child);
      else state.listEl.insertBefore(child, editingCard);
    }
    const input = snapshot.element.querySelector('.BetterX-note-input');
    if (snapshot.focused && document.activeElement !== input) input.focus({ preventScroll: true });
    input.scrollTop = snapshot.scrollTop;
  }

  function refreshSettingsUI() {
    if (state.skipSourcesEl) state.skipSourcesEl.innerHTML = buildSkipSourcesHtml();
    renderSavedKeywordTags();
    renderSavedExcludeKeywordTags();
    syncSettingsControls('settings');
    updateDownloadAdvancedHeader();
    syncInactiveInput(state.autoCleanInputEl, state.settings.autoCleanDays || 0);
    syncInactiveInput(state.maxPostsInputEl, state.settings.maxPosts || DEFAULT_SETTINGS.maxPosts);
    syncInactiveInput(state.flashMsInputEl, Math.round((state.settings.flashMs || DEFAULT_SETTINGS.flashMs) / 1000));
    if (state.dlTimeoutInputEl && document.activeElement !== state.dlTimeoutInputEl) {
      state.dlTimeoutInputEl.value = String(Math.round((state.settings.downloadTimeout || DEFAULT_SETTINGS.downloadTimeout) / 1000));
    }
    if (state.dlConcurrencyInputEl && document.activeElement !== state.dlConcurrencyInputEl) {
      state.dlConcurrencyInputEl.value = String(state.settings.downloadConcurrency || DEFAULT_SETTINGS.downloadConcurrency);
    }
    renderAdultSpamKeywordTags();
    renderAdultSpamWhitelistTags();
    syncInactiveInput(state.timelineWidthEl,
      state.settings.layoutAutoWidth !== false && state.detectedTimelineWidth
        ? state.detectedTimelineWidth : (state.settings.timelineWidth || DEFAULT_SETTINGS.timelineWidth));
    syncInactiveInput(state.leftbarWidthEl,
      state.settings.layoutAutoWidth !== false && state.detectedLeftbarWidth
        ? state.detectedLeftbarWidth : (state.settings.leftbarWidth || DEFAULT_SETTINGS.leftbarWidth));
    syncInactiveInput(state.rightbarWidthEl,
      state.settings.layoutAutoWidth !== false ? state.detectedRightbarWidth : state.settings.rightbarWidth);
    updateAdultSpamCount();
    if (state.mediaDownloadEl) state.mediaDownloadEl.checked = !!state.settings.mediaDownload;
    if (state.downloadZipEl) state.downloadZipEl.checked = state.settings.downloadZip !== false;
    if (state.downloadFileNameTemplateEl && document.activeElement !== state.downloadFileNameTemplateEl) {
      state.downloadFileNameTemplateEl.value = localizeDownloadNameTemplate(state.settings.downloadFileNameTemplate || DEFAULT_SETTINGS.downloadFileNameTemplate);
    }
    if (state.downloadZipNameTemplateEl && document.activeElement !== state.downloadZipNameTemplateEl) {
      state.downloadZipNameTemplateEl.value = localizeDownloadNameTemplate(state.settings.downloadZipNameTemplate || DEFAULT_SETTINGS.downloadZipNameTemplate);
    }
    if (state.downloadNameRegexEl && document.activeElement !== state.downloadNameRegexEl) {
      state.downloadNameRegexEl.value = state.settings.downloadNameRegex || '';
    }
    if (state.downloadNameReplacementEl && document.activeElement !== state.downloadNameReplacementEl) {
      state.downloadNameReplacementEl.value = state.settings.downloadNameReplacement || '';
    }
    if (state.trackDownloadedPostsEl) state.trackDownloadedPostsEl.checked = !!state.settings.trackDownloadedPosts;
    updateDownloadNamingPreview();
    syncControlProperties([
      [state.firefoxCompatibilityEl, 'checked', !!state.settings.firefoxCompatibility],
      [state.hideAppBadgeEl, 'checked', !!state.settings.hideAppBadge],
      [state.postLimitWarningEl, 'checked', !state.settings.postLimitWarningDisabled],
      [state.useMobileBadgeHandleEl, 'checked', !!state.settings.useMobileBadgeHandle],
      [state.profileDefaultViewEl, 'disabled', state.settings.profileDefaultViewEnabled === false],
      [state.profilePostSortEl, 'disabled', state.settings.profilePostSortEnabled === false],
    ]);
    updateSettingsDependencyUI();
  }

  function refreshVaultUI(opts) {
    const noteEditor = snapshotNoteEditor();
    const keepListScroll = !!opts.keepScroll;
    if (state.summaryEl) state.summaryEl.innerHTML = buildSummaryHtml();
    if (state.filterBarEl) state.filterBarEl.innerHTML = buildFilterHtml();
    if (state.sourceSelectEl) state.sourceSelectEl.innerHTML = buildSourceOptionsHtml();
    syncSettingsControls('vault');
    updateSortHint();
    updateQuickFilterHeader();

    if (!state.listEl) return;
    const scrollTop = keepListScroll ? state.listEl.scrollTop : 0;

    const filtered = filterPosts(state.posts);
    state.lastFilteredCount = filtered.length;

    if (!filtered.length) {
      state.listEl.innerHTML = uiHtml`<div class="BetterX-empty">当前筛选条件下没有帖子。可以刷新页面、切换 X 标签页，或把筛选改回“全部”。</div>`;
      return;
    }

    const limit = state.renderLimit || state.settings.pageSize || 60;
    const shown = filtered.slice(0, limit);
    let html = shown.map(renderPostItem).join('');
    if (filtered.length > shown.length) {
      html += uiHtml`<button class="BetterX-loadmore" data-action="load-more">加载更多（还有 ${filtered.length - shown.length} 条）</button>`;
    }
    renderPostList(html, noteEditor);
    if (keepListScroll) state.listEl.scrollTop = scrollTop;
  }

  function refreshUI(opts) {
    opts = opts || {};
    if (!state.panelEl) return;
    refreshBadge();
    // 隐藏页签延迟到进入时刷新，避免后台抓帖反复生成不可见的卡片和设置控件。
    if (!state.panelOpen && opts.force !== true) return;
    if (state.panelView === 'settings') refreshSettingsUI();
    else if (state.panelView === 'notifications') renderNotificationSubscriptions(opts.force === true);
    else refreshVaultUI(opts);
  }

  function sanitizeSettings(raw) {
    const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const stringList = (value, maxItems, maxLength) => uniqueStrings(
      (Array.isArray(value) ? value : []).map((item) => safeString(item, maxLength).trim()).filter(Boolean)
    ).slice(0, maxItems);
    const notificationList = () => {
      const result = [];
      const handles = new Set();
      for (const rawItem of Array.isArray(input.notificationSubscriptions) ? input.notificationSubscriptions : []) {
        const item = sanitizeNotificationSubscription(rawItem);
        const key = item?.username.toLowerCase();
        if (!item || handles.has(key)) continue;
        handles.add(key);
        result.push(item);
        if (result.length >= MAX_NOTIFICATION_SUBSCRIPTIONS) break;
      }
      return result;
    };
    const sanitizeValue = (key, definition) => {
      const [type, first, second] = definition.validate || [];
      const value = input[key];
      const fallback = definition.default;
      switch (type) {
        case 'revision': return fallback;
        case 'boolean': return typeof value === 'boolean' ? value : fallback;
        case 'int': return clampInt(value, first, second, fallback);
        case 'enum': return first.includes(value) ? value : fallback;
        case 'filter': return FILTERS.some((item) => item.key === value) ? value : fallback;
        case 'mediaFilter': return MEDIA_FILTERS.some((item) => item.key === value) ? value : fallback;
        case 'string': return safeString(value, first);
        case 'stringDefault': return safeString(value, first) || fallback;
        case 'sourceFilter': return normalizeSourceLabel(value) || fallback;
        case 'trimmedStringDefault': return safeString(value, first).trim() || fallback;
        case 'stringList': return stringList(value, first, second);
        case 'keywordRules': return stringList(value, first, second).filter(isSafeKeywordRule);
        case 'skipSources': return stringList(Array.isArray(value) ? value : fallback, SKIP_SOURCE_OPTIONS.length, 30)
          .filter((candidate) => SKIP_SOURCE_OPTIONS.some((item) => item.key === candidate));
        case 'handles': return uniqueStrings(stringList(value, first, 30)
          .map((item) => item.replace(/^@+/, '').toLowerCase())
          .filter((item) => /^[a-z0-9_]{1,15}$/.test(item)));
        case 'notifications': return notificationList();
        case 'notificationAccounts': return sanitizeNotificationAccounts(value);
        case 'timestamp': {
          const timestamp = Number(value);
          return Number.isFinite(timestamp)
            ? Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Math.floor(timestamp))) : 0;
        }
        case 'badgePos': return value && Number.isFinite(value.left) && Number.isFinite(value.bottom)
          ? { left: value.left, bottom: value.bottom,
            ...(Number.isFinite(value.right) && value.right >= 0 ? { right: value.right } : {}) } : null;
        case 'safeRegex': {
          const source = safeString(value, MAX_REGEX_SOURCE_LENGTH);
          return isSafeRegexSource(source) ? source : fallback;
        }
        case 'downloadedIds': return uniqueStrings(stringList(value, MAX_DOWNLOADED_POST_IDS, 30)
          .filter((item) => /^\d{1,30}$/.test(item)));
        case 'hideAppBadge': return value === true || input.hideAppBadgeOnDesktop === true;
        case 'mobileBadgeHandle': return value === true
          && input.hideAppBadge !== true && input.hideAppBadgeOnDesktop !== true;
        case 'mobileBadgeTop': return Number.isFinite(value)
          ? Math.max(0, Math.min(100000, Math.round(value))) : fallback;
        default: throw new Error(`[BetterX] Missing settings validator: ${key}`);
      }
    };
    return Object.fromEntries(
      Object.entries(SETTINGS_SCHEMA).map(([key, definition]) => [key, sanitizeValue(key, definition)])
    );
  }

  function migrateSettingsDefaults(raw) {
    const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...raw } : {};
    const revision = clampInt(input.settingsRevision, 0, 999, 0);
    if (revision < DEFAULT_SETTINGS.settingsRevision) {
      // 仅把旧版默认值迁移到新默认；其他自定义值原样保留。
      if (revision < 39) {
        if (input.flashMs == null || Number(input.flashMs) === 8000) input.flashMs = DEFAULT_SETTINGS.flashMs;
        // 空数组表示用户已关闭所有页面排除，不能视为“没有设置”。
        if (input.skipSources == null) {
          input.skipSources = [...DEFAULT_SETTINGS.skipSources];
        }
      }
      if (input.maxPosts == null || Number(input.maxPosts) === 500) input.maxPosts = DEFAULT_SETTINGS.maxPosts;
      if (input.downloadTimeout == null || Number(input.downloadTimeout) === 60000) {
        input.downloadTimeout = DEFAULT_SETTINGS.downloadTimeout;
      }
      if (input.downloadConcurrency == null) input.downloadConcurrency = DEFAULT_SETTINGS.downloadConcurrency;
      // v1.6.2 起内容净化默认使用“均衡”；把旧版默认档位迁移到新默认。
      if (revision < 4 && (input.adultSpamLevel == null || input.adultSpamLevel === 'conservative')) {
        input.adultSpamLevel = DEFAULT_SETTINGS.adultSpamLevel;
      }
      // 只补缺失项，保留旧版明确保存的开启和关闭选择。
      if (revision < 7) {
        if (input.hideAds == null) input.hideAds = DEFAULT_SETTINGS.hideAds;
        if (input.mediaDownload == null) input.mediaDownload = DEFAULT_SETTINGS.mediaDownload;
      }
      // v2.6 将旧“默认排序”明确为智能排序，避免旧设置落入无效值。
      if (revision < 15 && (!input.sortBy || input.sortBy === 'default')) input.sortBy = 'smart';
      // v2.6.0 新增 ZIP 开关；旧设置未填写时保持默认自动压缩。
      if (revision < 16 && input.downloadZip == null) input.downloadZip = DEFAULT_SETTINGS.downloadZip;
      // v2.7.0 新增用户主页默认页签；旧设置沿用 X 原本的“帖子”页。
      if (revision < 17 && input.profileDefaultView == null) input.profileDefaultView = DEFAULT_SETTINGS.profileDefaultView;
      // v2.7.0 新增自动展开长文；默认关闭，避免改变旧用户的阅读习惯。
      if (revision < 18 && input.autoExpandPostText == null) input.autoExpandPostText = DEFAULT_SETTINGS.autoExpandPostText;
      // v3.1.2 新增用户主页帖子排序；旧用户保持 X 原本的“最近”顺序。
      if (revision < 29 && input.profilePostSort == null) input.profilePostSort = DEFAULT_SETTINGS.profilePostSort;
      // 排序设置增加独立开关；已经使用该设置的用户保持启用。
      if (revision < 30 && input.profilePostSortEnabled == null) {
        input.profilePostSortEnabled = DEFAULT_SETTINGS.profilePostSortEnabled;
      }
      if (revision < 31 && input.postLimitWarningDisabled == null) {
        input.postLimitWarningDisabled = DEFAULT_SETTINGS.postLimitWarningDisabled;
      }
      // v3.6.0 新增 NFL 入口过滤；默认隐藏 X 右侧栏中的球队与赛程卡片。
      if (revision < 32 && input.hideNfl == null) input.hideNfl = DEFAULT_SETTINGS.hideNfl;
      if (revision < 33 && input.gifDownloadFormat == null) {
        input.gifDownloadFormat = DEFAULT_SETTINGS.gifDownloadFormat;
      }
      if (revision < 34 && input.gifDownloadFormatEnabled == null) {
        input.gifDownloadFormatEnabled = DEFAULT_SETTINGS.gifDownloadFormatEnabled;
      }
      if (revision < 35 && input.panelWidth == null) input.panelWidth = DEFAULT_SETTINGS.panelWidth;
      // v2.7.0 新增下载命名模板；沿用原“用户名_帖子 ID”的默认命名。
      if (revision < 19) {
        if (input.downloadFileNameTemplate == null) input.downloadFileNameTemplate = DEFAULT_SETTINGS.downloadFileNameTemplate;
        if (input.downloadZipNameTemplate == null) input.downloadZipNameTemplate = DEFAULT_SETTINGS.downloadZipNameTemplate;
        if (input.downloadNameRegex == null) input.downloadNameRegex = DEFAULT_SETTINGS.downloadNameRegex;
        if (input.downloadNameReplacement == null) input.downloadNameReplacement = DEFAULT_SETTINGS.downloadNameReplacement;
      }
      // v2.7.0 下载模板改用中文变量；旧英文变量继续兼容，自定义模板不改写。
      if (revision < 20) {
        if (input.downloadFileNameTemplate === '{user-id}_{status-id}') {
          input.downloadFileNameTemplate = DEFAULT_SETTINGS.downloadFileNameTemplate;
        }
        if (input.downloadZipNameTemplate === '{user-id}_{status-id}') {
          input.downloadZipNameTemplate = DEFAULT_SETTINGS.downloadZipNameTemplate;
        }
        if (input.trackDownloadedPosts == null) input.trackDownloadedPosts = DEFAULT_SETTINGS.trackDownloadedPosts;
        if (input.downloadedPostIds == null) input.downloadedPostIds = [];
      }
      // 2.8.0 收尾：移动端隐藏改为右侧唤醒半透明蓝色条，沿用旧开关的选择。
      if (revision < 21 && input.hideAppBadge == null && input.hideAppBadgeOnDesktop != null) {
        input.hideAppBadge = input.hideAppBadgeOnDesktop === true;
      }
      // 关键词/排除词改为标签内 /表达式/ 声明正则；旧“正则”模式的规则自动保留为新写法。
      if (revision < 24 && input.keywordMode === 'regex') {
        ['keywords', 'excludeKeywords'].forEach((key) => {
          if (!Array.isArray(input[key])) return;
          input[key] = input[key].map((item) => {
            const rule = safeString(item, 500).trim();
            return isSafeRegexSource(rule) ? `/${rule}/` : rule;
          });
        });
        input.keywordMode = DEFAULT_SETTINGS.keywordMode;
      }
      // v1.6 已手动改过宽度的用户继续使用手动值；旧默认值则切换为自动读取。
      if (input.layoutAutoWidth == null) {
        const customTimeline = input.timelineWidth != null && Number(input.timelineWidth) !== 600;
        const customLeftbar = input.leftbarWidth != null && Number(input.leftbarWidth) !== 275;
        input.layoutAutoWidth = !(customTimeline || customLeftbar);
      }
      input.settingsRevision = DEFAULT_SETTINGS.settingsRevision;
    }
    return input;
  }

  async function persistSettings(changedKeys, settingsSnapshot) {
    const sanitized = sanitizeSettings(settingsSnapshot || state.settings);
    // IndexedDB 暂时不可用时也先保留一份恢复镜像。
    writeSettingsMirror(sanitized);
    const replaceAll = changedKeys === null;
    const requestedKeys = changedKeys === undefined ? ['downloadedPostIds'] : changedKeys;
    const keys = Array.isArray(requestedKeys)
      ? uniqueStrings(requestedKeys.filter((key) => Object.prototype.hasOwnProperty.call(SETTINGS_SCHEMA, key)))
      : [];
    let persisted = sanitized;
    if (!replaceAll && keys.length) {
      const partial = Object.fromEntries(keys.map((key) => [key, sanitized[key]]));
      persisted = await dbMergeSettings(partial, sanitized);
    } else {
      await dbPutSetting('settings', sanitized);
    }
    // 部分字段写入会与数据库中的跨标签页最新值合并，镜像以合并结果为准。
    if (persisted !== sanitized) writeSettingsMirror(persisted);
  }

  function resetPaging() { state.renderLimit = state.settings.pageSize || 60; }

  const SETTINGS_EFFECT_ORDER = [
    'keywords', 'adultSpam', 'layout', 'theme', 'ads', 'nfl', 'reposts', 'dismissWidgets', 'mediaDownload', 'downloadUi',
    'ageBypass', 'mediaGrid', 'autoExpand', 'authorLinks', 'postViewCounts', 'firefoxCompatibility', 'badge', 'panelWidth',
  ];
  const SETTINGS_EFFECT_HANDLERS = {
    keywords() {
      bumpKeywordCache();
    },
    adultSpam() {
      adultSpamRulesVersion++;
      adultSpamCache = new WeakMap();
      applyAdultSpamFiltering();
    },
    layout() {
      applyLayoutEnhancements();
    },
    theme() {
      applyTheme();
    },
    ads() {
      applyAdHiding();
    },
    nfl() {
      applyNflHiding();
    },
    reposts() {
      applyRepostHiding();
    },
    dismissWidgets() {
      applyDismissWidgetHiding();
    },
    mediaDownload() {
      applyMediaDownload();
    },
    downloadUi() {
      scheduleDownloadUiRefresh();
    },
    ageBypass() {
      applyAgeBypass();
    },
    mediaGrid() {
      applyMediaGridLayout();
    },
    autoExpand(nextPartial) {
      if (nextPartial.autoExpandPostText) expandPostShowMore(document);
    },
    authorLinks: refreshAuthorLinks,
    postViewCounts: applyPostViewCounts,
    firefoxCompatibility(nextPartial) {
      if (!IS_FIREFOX) return;
      state.settings.firefoxCompatibilityPrompted = true;
      writeFirefoxCompatibilityMode(nextPartial.firefoxCompatibility ? 'compat' : 'normal');
    },
    badge() {
      repositionBadge();
    },
    panelWidth() {
      updatePanelPlacement();
    },
  };

  function runSettingsEffects(nextPartial) {
    const requestedEffects = new Set();
    for (const settingKey of Object.keys(nextPartial)) {
      for (const effect of SETTINGS_SCHEMA[settingKey]?.effects || []) requestedEffects.add(effect);
    }
    for (const effect of SETTINGS_EFFECT_ORDER) {
      if (requestedEffects.has(effect)) SETTINGS_EFFECT_HANDLERS[effect](nextPartial);
    }
  }

  function settingsValueChanged(left, right) {
    if (left === right) return false;
    if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return true;
    try { return JSON.stringify(left) !== JSON.stringify(right); }
    catch (err) { return true; }
  }

  function applySettingsSnapshot(rawSettings, options) {
    const opts = options || {};
    const previous = state.settings || { ...DEFAULT_SETTINGS };
    const next = sanitizeSettings(migrateSettingsDefaults(rawSettings));
    if (opts.preserveFirefoxCompatibility) {
      next.firefoxCompatibility = !!previous.firefoxCompatibility;
      next.firefoxCompatibilityPrompted = !!previous.firefoxCompatibilityPrompted;
    }
    const changed = {};
    for (const key of Object.keys(SETTINGS_SCHEMA)) {
      if (settingsValueChanged(previous[key], next[key])) changed[key] = next[key];
    }
    state.settings = next;
    if (!Object.keys(changed).length && opts.force !== true) return next;

    const followedChanged = settingsValueChanged(previous.knownFollowedHandles, next.knownFollowedHandles);
    followedHandles.clear();
    for (const handle of next.knownFollowedHandles || []) followedHandles.add(handle);
    trimFollowedHandlesToMax();

    restoreNotificationAccounts(opts.force === true);

    runSettingsEffects(changed);
    if (followedChanged) {
      adultSpamRulesVersion++;
      adultSpamCache = new WeakMap();
      if (document.body && state.settings.hideAdultSpam && state.settings.adultSpamSkipFollowing) {
        applyAdultSpamFiltering();
      }
    }
    resetPaging();
    refreshUI({ keepScroll: true });
    scheduleDownloadUiRefresh();
    return next;
  }

  function setSettingsPartial(nextPartial) {
    state.settings = { ...state.settings, ...nextPartial };
    runSettingsEffects(nextPartial);
    resetPaging();
    queueSettingsPersist(Object.keys(nextPartial));
    refreshUI();
  }

  function upsertPost(post, opts) {
    post = { ...post, sourceLabel: normalizeSourceLabel(post.sourceLabel) };
    const countCapture = !opts || opts.countCapture !== false;
    const index = getPostIndexById(post.id);
    const timestamp = now();
    matchCache.delete(post.id);

    if (index >= 0) {
      const existing = state.posts[index];
      const merged = {
        ...existing,
        ...post,
        sourceLabel: post.sourceType === 'page' ? '' : (post.sourceLabel || normalizeSourceLabel(existing.sourceLabel)),
        sourceType: post.sourceLabel || post.sourceType === 'page' ? post.sourceType : (existing.sourceType || post.sourceType),
        id: existing.id,
        favorite: !!existing.favorite,
        pinned: !!existing.pinned,
        clicked: !!existing.clicked,
        flashLost: existing.flashLost || false,
        note: existing.note || post.note || '',
        firstCapturedAt: existing.firstCapturedAt || post.firstCapturedAt || timestamp,
        lastCapturedAt: timestamp,
        capturedCount: countCapture ? ((existing.capturedCount || 1) + 1) : (existing.capturedCount || 1),
        sourceHistory: uniqueStrings([...(existing.sourceHistory || []), post.sourceLabel]).slice(-8),
        mediaThumbs: (post.mediaThumbs && post.mediaThumbs.length) ? post.mediaThumbs : (existing.mediaThumbs || []),
        avatarUrl: existing.avatarUrl || post.avatarUrl || '',
      };
      state.posts[index] = merged;
      queuePostPut(merged, { preserveUserState: true });
    } else {
      const created = {
        favorite: false,
        pinned: false,
        clicked: false,
        flashLost: false,
        note: '',
        sourceHistory: uniqueStrings([post.sourceLabel]).slice(-8),
        capturedCount: 1,
        firstCapturedAt: timestamp,
        lastCapturedAt: timestamp,
        mediaThumbs: [],
        avatarUrl: '',
        ...post,
      };
      appendPost(created);
      maybeShowPostLimitWarning();
      queueDbWrite(async () => {
        await dbPutPost(created, { preserveUserState: true });
        await enforceMaxPosts();
      });
    }

    if (state.posts.length > (state.settings.maxPosts || 500) + 50) {
      queueDbWrite(enforceMaxPosts);
    }
    debouncedRefreshUI();
  }

  function deletePost(id) {
    state.posts = state.posts.filter((p) => p.id !== id);
    rebuildPostIndex();
    prunePostRuntimeCaches([id]);
    queueDbWrite(() => dbDeletePost(id));
    refreshUI({ keepScroll: true });
  }

  function clearNonFavoritePosts() {
    const targets = state.posts.filter((p) => !protectedPost(p));
    if (!targets.length) return;
    if (!uiConfirm(`确定要清空 ${targets.length} 条未收藏/未置顶的帖子吗？此操作不可撤销。`)) return;
    const ids = targets.map((p) => p.id);
    state.posts = state.posts.filter(protectedPost);
    rebuildPostIndex();
    prunePostRuntimeCaches(ids);
    queueDbWrite(() => dbDeleteMany(ids, { preserveProtected: true }));
    refreshUI();
  }

  function updateStoredPost(id, updater, refresh = () => refreshUI({ keepScroll: true })) {
    const index = getPostIndexById(id);
    if (index < 0) return null;
    const post = state.posts[index];
    const changes = updater(post);
    if (!changes) return null;
    const updated = { ...post, ...changes };
    state.posts[index] = updated;
    queuePostPatch(id, changes);
    if (refresh) refresh();
    return updated;
  }

  function markClicked(id) {
    updateStoredPost(id, (post) => post.clicked ? null : { clicked: true, lastClickedAt: now() });
  }

  function toggleFavorite(id) {
    updateStoredPost(id, (post) => ({ favorite: !post.favorite }));
  }

  function togglePin(id) {
    updateStoredPost(id, (post) => ({ pinned: !post.pinned }));
  }

  function markFlashLost(id) {
    updateStoredPost(id, (post) => post.clicked || post.flashLost
      ? null : { flashLost: true, flashLostAt: now() }, debouncedRefreshUI);
  }

  function updatePostNote(id, note) {
    if (!updateStoredPost(id, () => ({ note }), null)) return;
    state.editingNoteId = null;
    state.noteDrafts.delete(id);
    matchCache.delete(id);
    refreshUI({ keepScroll: true });
  }
  // ── 媒体下载（图片 / 视频 / GIF）─────────────────────────────────────
  // 说明：X 的 <video> 用 blob: 地址，无法直接下载，故拦截页面网络响应
  // (GraphQL/timeline) 收集真实媒体 URL（含视频 mp4 变体 + 图片），并以 DOM 兜底
  // 提取图片、由海报推导 GIF 的 mp4，再用 GM_xmlhttpRequest 抓取字节、JSZip 打包。
