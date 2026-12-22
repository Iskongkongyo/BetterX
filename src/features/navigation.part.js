  const layoutScrollPositions = new Map();
  let layoutNavigationToken = 0;
  let layoutScrollRestoreToken = 0;
  let pendingPostScrollPosition = null;
  let profileVisitHandle = '';
  let navigationOccurred = false;
  let navigationListenerInstalled = false;
  let navigationRefreshReady = false;
  let profileRedirectInProgress = false;
  let pendingProfileNavigation = null;
  const PROFILE_TABS_TIMEOUT_MS = 15000;
  const PROFILE_HIGHLIGHT_LABELS = new Set(['亮点', '亮點', '精選', '精选', 'highlights', 'ハイライト', '하이라이트']);

  function usesExpandedLayout() {
    return !!(state.settings.layoutEnabled && (
      state.settings.layoutFillCenter
      || state.settings.layoutHideLeftbar
      || state.settings.layoutHideSidebar
    ));
  }

  function getTopVisibleStatusAnchor() {
    const { primary } = getLayoutElements();
    if (!primary) return null;
    const visible = [...primary.querySelectorAll('article')]
      .filter(article => !article.closest(EMBEDDED_POST_FRAME + ', [role="dialog"], #layers'))
      .map((article) => ({ article, rect: article.getBoundingClientRect() }))
      .filter(({ rect }) => rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight)
      .sort((a, b) => a.rect.top - b.rect.top);
    for (const { article, rect } of visible) {
      const statusId = extractStatusIdFromUrl(getStatusLink(article));
      if (statusId) return { statusId, top: rect.top };
    }
    return null;
  }

  function captureLayoutScrollPosition() {
    return { y: Math.max(0, window.scrollY || 0), anchor: getTopVisibleStatusAnchor() };
  }

  function rememberPostNavigationClick(event) {
    if (!navigationRefreshReady || event.isTrusted === false || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
        || isMobileBadgeViewport()) return;
    const article = event.target?.closest?.('article');
    if (!article || article.closest('#BetterX-root')) return;
    const link = event.target.closest('a[href]');
    if (link && link.host !== location.host) return;
    if (!link && event.target.closest('button, input, [role="button"]')) return;
    const statusId = extractStatusIdFromUrl(link ? link.pathname : getStatusLink(article));
    if (!statusId) return;
    // X 可能在提交 history 前已经开始滚动或拆除时间线，在点击时先保留原位置。
    pendingPostScrollPosition = { url: location.href, statusId, capturedAt: now(), position: captureLayoutScrollPosition() };
  }

  function rememberLayoutScrollPosition(url, destination) {
    if (!document.body || destination == null) return;
    let target;
    try { target = new URL(destination, url); } catch { return; }
    if (target.href === url) return; // X 经常只更新同一地址的 history.state。
    const statusId = extractStatusIdFromUrl(target.pathname);
    const postReturn = Boolean(statusId && !isMobileBadgeViewport());
    const clicked = pendingPostScrollPosition;
    pendingPostScrollPosition = null;
    if (!usesExpandedLayout() && !postReturn) return;
    const position = clicked?.url === url && clicked.statusId === statusId && now() - clicked.capturedAt < 3000
      ? clicked.position : captureLayoutScrollPosition();
    layoutScrollPositions.set(url, { ...position, postReturn, destinationStatusId: statusId });
    while (layoutScrollPositions.size > 20) {
      layoutScrollPositions.delete(layoutScrollPositions.keys().next().value);
    }
  }

  function findStatusArticle(statusId) {
    if (!statusId) return null;
    const { primary } = getLayoutElements();
    if (!primary) return null;
    return [...primary.querySelectorAll('article[data-testid="tweet"], article')].find((article) => (
      extractStatusIdFromUrl(getStatusLink(article)) === String(statusId)
    )) || null;
  }

  function restoreLayoutScrollPosition(saved, restoreState, allowFallback) {
    if (!saved || (!usesExpandedLayout() && !saved.postReturn)) return;
    const article = saved.anchor && findStatusArticle(saved.anchor.statusId);
    const rect = article?.getBoundingClientRect();
    if (rect?.width > 0 && rect.height > 0) {
      const delta = rect.top - saved.anchor.top;
      if (Math.abs(delta) > 1) window.scrollBy({ top: delta, behavior: 'instant' });
      restoreState.anchorFound = true;
    } else if (allowFallback && !restoreState.anchorFound && !restoreState.positionSet) {
      restoreState.positionSet = true;
      if (Math.abs(window.scrollY - saved.y) > 1) window.scrollTo({ top: saved.y, behavior: 'instant' });
    }
  }

  function scheduleNavigationRefresh(savedPosition) {
    const token = ++layoutNavigationToken;
    const restoreToken = layoutScrollRestoreToken;
    const restoreState = { anchorFound: false, positionSet: false };
    [0, 60, 180, 420, 800].forEach((delay, index) => {
      setTimeout(() => {
        if (token !== layoutNavigationToken) return;
        applyLayoutEnhancements();
        if (index >= 2) scanArticles(document);
        else if (state.settings.restoreMediaGrid) applyMediaGridLayout(document);
        // 先恢复帖子尺寸再校正位置。真实用户接管滚动后，剩余刷新不再移动页面。
        if (savedPosition && restoreToken === layoutScrollRestoreToken) {
          restoreLayoutScrollPosition(savedPosition, restoreState, index >= 2);
        }
      }, delay);
    });
  }

  function getConfiguredProfileDefaultView() {
    // document-start 阶段 IndexedDB 尚未就绪，优先读取同步可用的 GM 设置镜像；
    // 正常运行后则使用内存设置，让刚改完下拉框的下一次点击立即生效。
    const settings = state.settingsLoaded ? state.settings : (readSettingsMirror() || DEFAULT_SETTINGS);
    if (settings.profileDefaultViewEnabled === false) return 'posts';
    return PROFILE_DEFAULT_VIEW_OPTIONS.includes(settings.profileDefaultView)
      ? settings.profileDefaultView
      : DEFAULT_SETTINGS.profileDefaultView;
  }

  function getConfiguredProfilePostSort() {
    const settings = state.settingsLoaded ? state.settings : (readSettingsMirror() || DEFAULT_SETTINGS);
    if (settings.profilePostSortEnabled === false) return 'recent';
    return PROFILE_POST_SORT_OPTIONS.includes(settings.profilePostSort)
      ? settings.profilePostSort
      : DEFAULT_SETTINGS.profilePostSort;
  }

  function readProfileDefaultViewRedirectGuard() {
    try {
      const raw = sessionStorage.getItem(PROFILE_DEFAULT_VIEW_REDIRECT_GUARD_KEY);
      const guard = raw ? JSON.parse(raw) : null;
      if (!guard || typeof guard !== 'object'
          || !/^[a-z0-9_]{1,15}$/i.test(guard.handle || '')
          || !PROFILE_DEFAULT_VIEW_OPTIONS.includes(guard.view)
          || !Number.isFinite(guard.createdAt)
          || now() - guard.createdAt > PROFILE_DEFAULT_VIEW_REDIRECT_GUARD_MS) {
        if (raw) sessionStorage.removeItem(PROFILE_DEFAULT_VIEW_REDIRECT_GUARD_KEY);
        return null;
      }
      return {
        ...guard,
        sort: PROFILE_POST_SORT_OPTIONS.includes(guard.sort) ? guard.sort : DEFAULT_SETTINGS.profilePostSort,
      };
    } catch (err) { return null; }
  }

  function armProfileDefaultViewRedirectGuard(handle, view, sort) {
    try {
      sessionStorage.setItem(PROFILE_DEFAULT_VIEW_REDIRECT_GUARD_KEY, JSON.stringify({
        handle: String(handle || '').toLowerCase(), view,
        sort: PROFILE_POST_SORT_OPTIONS.includes(sort) ? sort : DEFAULT_SETTINGS.profilePostSort,
        createdAt: now(),
      }));
    } catch (err) {}
  }

  function consumeProfileDefaultViewRedirectGuard(handle, view, sort) {
    const guard = readProfileDefaultViewRedirectGuard();
    const normalizedSort = PROFILE_POST_SORT_OPTIONS.includes(sort) ? sort : DEFAULT_SETTINGS.profilePostSort;
    if (!guard || guard.handle !== String(handle || '').toLowerCase()
        || guard.view !== view || guard.sort !== normalizedSort) return false;
    clearProfileDefaultViewRedirectGuard();
    return true;
  }

  function clearProfileDefaultViewRedirectGuard() {
    try { sessionStorage.removeItem(PROFILE_DEFAULT_VIEW_REDIRECT_GUARD_KEY); } catch (err) {}
  }

  function getBareProfileHandle(pathname) {
    const normalizedPath = String(pathname == null ? location.pathname : pathname)
      .replace(/^\/+|\/+$/g, '');
    if (!normalizedPath || normalizedPath.includes('/')) return '';
    let handle = '';
    try { handle = decodeURIComponent(normalizedPath); } catch (err) { return ''; }
    if (!/^[a-z0-9_]{1,15}$/i.test(handle)) return '';
    if (PROFILE_ROOT_ROUTE_EXCLUSIONS.has(handle.toLowerCase())) return '';
    return handle;
  }

  function getProfilePageHandle(pathname) {
    const match = /^\/([^/]+)(?:\/(?:all|with_replies|reposts|retweets|highlights|media|likes|articles|followers|following|verified_followers|followers_you_follow|photo|header_photo))?\/?$/i.exec(pathname);
    return match ? getBareProfileHandle(match[1]).toLowerCase() : '';
  }

  function getPreferredProfileViewUrl(rawUrl, view = getConfiguredProfileDefaultView(), sort = getConfiguredProfilePostSort()) {
    if (view === 'posts' && sort === 'recent') return '';
    let url;
    try { url = new URL(rawUrl, location.href); } catch (err) { return ''; }
    if (url.origin !== location.origin) return '';
    const handle = getBareProfileHandle(url.pathname);
    if (!handle) return '';

    const media = view === 'photo' || view === 'video' || view === 'live';
    const tab = media ? 'media' : view;
    url.pathname = '/' + handle + (tab === 'posts' ? '' : '/' + tab);
    // /media 默认是照片。帖子、全部和亮点都可独立选择最近或热门。
    if (view === 'video' || view === 'live') url.searchParams.set('filter', view);
    else url.searchParams.delete('filter');
    if (!media && sort === 'popular') url.searchParams.set('sort', 'popular');
    else url.searchParams.delete('sort');
    return url.href;
  }

  function navigateToPreferredProfileView(targetUrl) {
    try {
      // 仅用于浏览器直接打开的新文档，确保 X 收到与首屏地址匹配的页面数据。
      profileRedirectInProgress = true;
      location.replace(targetUrl);
      return true;
    } catch (err) {
      profileRedirectInProgress = false;
      clearProfileDefaultViewRedirectGuard();
      return false;
    }
  }

  function cancelPendingProfileNavigation() {
    if (!pendingProfileNavigation) return;
    clearTimeout(pendingProfileNavigation.timer);
    pendingProfileNavigation = null;
  }

  function matchesProfileDestination(value, target) {
    if (!value) return false;
    try {
      const url = new URL(value, location.href);
      return url.origin === target.origin && url.pathname.toLowerCase() === target.pathname.toLowerCase()
        && url.searchParams.get('filter') === target.searchParams.get('filter')
        && url.searchParams.get('sort') === target.searchParams.get('sort');
    } catch (err) { return false; }
  }

  function findReadyProfileTabs(handle) {
    const tablists = document.querySelectorAll('main [role="tablist"], [data-testid="primaryColumn"] [role="tablist"]');
    for (const tablist of tablists) {
      if (tablist.closest('article, [role="article"], aside, [role="dialog"], #BetterX-root, [hidden], [inert], [aria-hidden="true"], [aria-busy="true"]')
          || !tablist.getClientRects().length) continue;
      // URL 往往先于用户资料更新，旧用户的页签也可能还在。用回复、转帖等
      // 原生链接确认身份，分批更新中混有两个用户的页签不能作为就绪信号。
      const links = [...tablist.querySelectorAll('a[href]')].filter(link => link.origin === location.origin
        && link.getClientRects().length && getProfilePageHandle(link.pathname));
      if (links.length && links.every(link => getProfilePageHandle(link.pathname) === handle)) return tablist;
    }
    return null;
  }

  function findNativeProfileTab(tablist, pending) {
    const link = [...tablist.querySelectorAll('a[href]')].find(item => matchesProfileDestination(item.href, pending.target)
      && (!item.target || item.target === '_self') && !item.hasAttribute('download')
      && item.getAttribute('aria-disabled') !== 'true' && item.getClientRects().length);
    // 无 href 的亮点按钮只能打开默认顺序。热门要一次性应用带 sort 的目标地址。
    if (link || pending.view !== 'highlights' || pending.sort === 'popular') return link;
    // 新版部分主页使用按钮，隐藏的占位文字会让 textContent 中的标签重复。
    return [...tablist.querySelectorAll('button[role="tab"]')].find(button => {
      if (button.disabled || button.getAttribute('aria-disabled') === 'true' || !button.getClientRects().length) return false;
      const label = button.getAttribute('aria-label') || button.innerText;
      return PROFILE_HIGHLIGHT_LABELS.has(label.trim().toLowerCase());
    });
  }

  function applyProfileDestination(pending) {
    if (pendingProfileNavigation !== pending) return;
    if (location.href !== pending.source || now() >= pending.deadline || shouldBypassProfileNavigationRedirect()
        || pending.view !== getConfiguredProfileDefaultView() || pending.sort !== getConfiguredProfilePostSort()) {
      cancelPendingProfileNavigation();
      return;
    }

    const tablist = findReadyProfileTabs(pending.handle);
    if (!tablist) {
      pending.timer = setTimeout(() => applyProfileDestination(pending), 200);
      return;
    }
    // 原生页签只点一次。用户资料已加载但目标入口缺失时才走同文档路由。
    const tab = !pending.triedTab && findNativeProfileTab(tablist, pending);
    if (tab) {
      pending.triedTab = true;
      const preventReload = event => {
        if (tab.contains(event.target)) event.preventDefault();
      };
      window.addEventListener('click', preventReload);
      try { tab.click(); }
      finally { window.removeEventListener('click', preventReload); }
      if (pendingProfileNavigation === pending) {
        pending.timer = setTimeout(() => applyProfileDestination(pending), 350);
      }
      return;
    }

    // 有些主页没有亮点入口，媒体及排序也可能只有下拉菜单。等 X 提交新用户的
    // 历史条目后再切换同一条目的 URL，不能把离开前的时间线状态带到新主页。
    cancelPendingProfileNavigation();
    const page = getPageWindow();
    const pageHistory = page.history || history;
    try {
      const event = new page.PopStateEvent('popstate', { state: pageHistory.state });
      pageHistory.replaceState(pageHistory.state, '', pending.target.href);
      page.dispatchEvent(event);
    } catch (err) {
      debugLog('profile tab navigation failed:', err);
    }
  }

  function startPreferredProfileNavigation() {
    const handle = getBareProfileHandle().toLowerCase();
    if (!handle || shouldBypassProfileNavigationRedirect()) return;
    const view = getConfiguredProfileDefaultView();
    const sort = getConfiguredProfilePostSort();
    const source = location.href;
    const href = getPreferredProfileViewUrl(source, view, sort);
    if (!href || href === source || consumeProfileDefaultViewRedirectGuard(handle, view, sort)) return;
    const pending = { handle, view, sort, source, target: new URL(href), triedTab: false,
      deadline: now() + PROFILE_TABS_TIMEOUT_MS, timer: null };
    pendingProfileNavigation = pending;
    // 等本次 pushState 的调用栈结束，避免在 X 正在切换用户时重入路由。
    pending.timer = setTimeout(() => applyProfileDestination(pending), 0);
  }

  function isAutomaticProfileHistoryPush(url) {
    const pending = pendingProfileNavigation;
    return pending?.triedTab && location.href === pending.source && matchesProfileDestination(url, pending.target);
  }

  function isExplicitProfileTabLink(link) {
    return !!(link && (link.getAttribute('role') === 'tab' || link.closest('[role="tab"]')));
  }

  function isProfileLinkRewriteExcludedTarget(target) {
    return !!(target && target.closest && target.closest(PROFILE_LINK_REWRITE_EXCLUSION_SELECTOR));
  }

  function isNativeProfileMenuTarget(target) {
    let menu = target.closest('[role="menu"], [role="listbox"]');
    // 排序子菜单由帖子菜单里的 menuitem 打开，两层 aria-labelledby 都可追溯到主页页签。
    for (let depth = 0; menu && depth < 3; depth++) {
      const id = menu.getAttribute('aria-labelledby')?.split(/\s+/)[0];
      const trigger = id && document.getElementById(id);
      if (trigger?.matches('[role="tab"]') && trigger.closest('[role="tablist"]')) return true;
      menu = trigger?.closest('[role="menu"], [role="listbox"]');
    }
    return false;
  }

  function armProfileNavigationBypassGuard() {
    try {
      sessionStorage.setItem(
        PROFILE_NAVIGATION_BYPASS_GUARD_KEY,
        String(now() + PROFILE_NAVIGATION_BYPASS_GUARD_MS)
      );
    } catch (err) {}
  }

  function shouldBypassProfileNavigationRedirect() {
    try {
      const expiresAt = Number(sessionStorage.getItem(PROFILE_NAVIGATION_BYPASS_GUARD_KEY));
      if (Number.isFinite(expiresAt) && expiresAt > now()) return true;
      sessionStorage.removeItem(PROFILE_NAVIGATION_BYPASS_GUARD_KEY);
    } catch (err) {}
    return false;
  }

  function getProfileTargetFromClickTarget(target) {
    const link = target.closest('a[href]');
    if (!link || link.origin !== location.origin || link.hasAttribute('download')
        || (link.target && link.target !== '_self')) return null;
    const handle = getBareProfileHandle(link.pathname);
    return handle ? { link, handle } : null;
  }

  function redirectBareProfileToPreferredView() {
    if (profileRedirectInProgress || navigationOccurred) return false;
    const navigationType = globalThis.performance?.getEntriesByType?.('navigation')?.[0]?.type;
    if (navigationType === 'back_forward' || navigationType === 'reload') return false;
    const view = getConfiguredProfileDefaultView();
    const sort = getConfiguredProfilePostSort();
    // “帖子 + 最近”就是 X 的用户主页默认状态，无需额外改写 URL。
    if (view === 'posts' && sort === 'recent') return false;
    const handle = getBareProfileHandle();
    if (!handle) return false;
    // 账号切换可能先导航到目标账号的 /用户名，再由 X 完成登录态切换；即使中途整页重载，
    // sessionStorage 中的短期标记也会阻止 BetterX 把该中间地址再次改写为 /all。
    if (shouldBypassProfileNavigationRedirect()) return false;

    // X 在目标页签不可用时会自行回退到 /用户名；消费本次跳转的短期标记后停留在“帖子”，避免来回跳转。
    if (consumeProfileDefaultViewRedirectGuard(handle, view, sort)) return false;

    const targetUrl = getPreferredProfileViewUrl(location.href, view, sort);
    if (!targetUrl || targetUrl === location.href) return false;
    // replace 保留原有历史位置，按返回键时直接回到用户进入主页之前的位置。
    armProfileDefaultViewRedirectGuard(handle, view, sort);
    return navigateToPreferredProfileView(targetUrl);
  }

  function installProfileDefaultViewLinkRewrite() {
    document.addEventListener('pointerdown', (event) => {
      if (event.isTrusted) cancelPendingProfileNavigation();
    }, true);
    document.addEventListener('click', (event) => {
      // 原生控件的自动 click 不是用户账号切换动作，也不能取消正在执行的页签步骤。
      if (event.isTrusted === false) return;
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (event.isTrusted) cancelPendingProfileNavigation();
      const target = event.target;
      if (!target || !target.closest) return;
      if (isProfileLinkRewriteExcludedTarget(target)) {
        if (!isNativeProfileMenuTarget(target)) armProfileNavigationBypassGuard();
        return;
      }
      // 账号切换弹层内的链接也可能指向普通主页。
      if (shouldBypassProfileNavigationRedirect()) return;
      const profileTarget = getProfileTargetFromClickTarget(target);
      if (!profileTarget) return;
      const { link, handle } = profileTarget;
      if (handle.toLowerCase() === profileVisitHandle) return;
      const view = getConfiguredProfileDefaultView();
      const sort = getConfiguredProfilePostSort();
      // 用户点击个人主页的“帖子”页签是明确选择，跳过一次默认页签重定向。
      if (view === 'posts' && sort === 'recent') return;
      if (isExplicitProfileTabLink(link)) {
        armProfileDefaultViewRedirectGuard(handle, view, sort);
        return;
      }
      // 普通作者链接由 X 原样处理。等目标账号的主页就绪后，历史监听再应用偏好。
    }, true);
  }

  function installNavigationListener({ deferRefresh = false } = {}) {
    if (!deferRefresh) navigationRefreshReady = true;
    if (navigationListenerInstalled) return;
    navigationListenerInstalled = true;
    const cancelScrollRestore = event => {
      if (event.isTrusted === false) return;
      layoutScrollRestoreToken++;
      pendingPostScrollPosition = null;
    };
    window.addEventListener('wheel', cancelScrollRestore, { passive: true, capture: true });
    window.addEventListener('pointerdown', cancelScrollRestore, { passive: true, capture: true });
    window.addEventListener('touchstart', cancelScrollRestore, { passive: true, capture: true });
    window.addEventListener('keydown', event => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) cancelScrollRestore(event);
    }, true);
    document.addEventListener('click', rememberPostNavigationClick, true);
    profileVisitHandle = getProfilePageHandle(location.pathname);
    let lastUrl = location.href;
    window.addEventListener('pageshow', () => { profileRedirectInProgress = false; });
    const onNav = (restorePosition, fromHistory = false, replaced = false) => {
      if (fromHistory) cancelPendingProfileNavigation();
      if (location.href === lastUrl) return;
      const leavingUrl = lastUrl;
      lastUrl = location.href;
      profileRedirectInProgress = false;
      navigationOccurred = true;
      const previousProfile = profileVisitHandle;
      const currentProfile = getProfilePageHandle(location.pathname);
      cancelPendingProfileNavigation();
      // 帖子详情与图片层属于当前访问，包括主页里打开的他人帖子。
      if (currentProfile || !extractStatusIdFromUrl(location.pathname)) profileVisitHandle = currentProfile;
      if (previousProfile && previousProfile !== profileVisitHandle
          && readProfileDefaultViewRedirectGuard()?.handle === previousProfile) {
        clearProfileDefaultViewRedirectGuard();
      }
      if (navigationRefreshReady) {
        if (state.settings.hideReposts) syncRepostHidingRoot();
        refreshAuthorLinks();
      }
      if (!fromHistory && currentProfile && currentProfile !== previousProfile) startPreferredProfileNavigation();
      if (!navigationRefreshReady) return;
      installNetworkHooks();
      const saved = layoutScrollPositions.get(lastUrl);
      const closesPost = saved?.destinationStatusId
        && saved.destinationStatusId === extractStatusIdFromUrl(leavingUrl);
      const restoreSaved = restorePosition ? closesPost || usesExpandedLayout() : replaced && closesPost;
      scheduleNavigationRefresh(restoreSaved ? saved : null);
    };
    window.addEventListener('popstate', (event) => {
      // popstate 到达时浏览器可能已滚动至目标页，不能再把当前位置写入离开的页面。
      pendingPostScrollPosition = null;
      onNav(event.isTrusted, event.isTrusted);
    });
    // 油猴的脚本和 X 可能位于不同 JavaScript realm。包装页面自己的 History，
    // 才能接住 React 原生 Link 提交的目标路由数据。
    const pageHistory = getPageWindow().history || history;
    const origPush = pageHistory.pushState;
    const origReplace = pageHistory.replaceState;
    pageHistory.pushState = function (...args) {
      const previousUrl = location.href;
      if (navigationRefreshReady) rememberLayoutScrollPosition(previousUrl, args[2]);
      // 原生页签控件已为目标页准备好自己的路由数据。自动切换只替换本次主页的
      // 历史位置，保留进入该主页之前的时间线和用户手动选择页签的正常历史。
      const automatic = isAutomaticProfileHistoryPush(args[2]);
      if (automatic && args[0] && pageHistory.state) {
        for (const key of ['idx', '__TSR_index']) {
          if (Number.isSafeInteger(pageHistory.state[key]) && args[0][key] === pageHistory.state[key] + 1) {
            args[0] = { ...args[0], [key]: pageHistory.state[key] };
          }
        }
      }
      const r = (automatic ? origReplace : origPush).apply(this, args);
      onNav(false);
      return r;
    };
    pageHistory.replaceState = function (...args) {
      const previousUrl = location.href;
      if (navigationRefreshReady) rememberLayoutScrollPosition(previousUrl, args[2]);
      const r = origReplace.apply(this, args);
      onNav(false, false, true);
      return r;
    };
  }
  // ── 启动 ──────────────────────────────────────────────────────
