  function startViewObserver() {
    if (state.viewObserver) state.viewObserver.disconnect();
    state.viewedArticleIds = new WeakMap();
    if (typeof IntersectionObserver !== 'function') {
      state.viewObserver = null;
      return;
    }
    state.viewObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting || entry.intersectionRatio < 0.15) continue;
        const article = entry.target;
        const id = state.viewedArticleIds.get(article)
          || extractStatusIdFromUrl(getStatusLink(article));
        if (id) markPostViewed(id);
      }
    }, {
      // 仅在帖子真正进入主视区后记录；15% 同时兼顾长帖和普通帖。
      threshold: [0.15],
    });
  }

  function startObserver() {
    if (state.observer) state.observer.disconnect();
    if (state.observerCleanup) state.observerCleanup();
    startViewObserver();
    const throttledDisappear = throttle(checkDisappearedPosts, 400);
    const throttledAdultSpamCount = throttle(updateAdultSpamCount, 300);
    const throttledLayoutRefresh = throttle(applyLayoutEnhancements, 250);
    const pendingRoots = new Set();
    const pendingDismissRoots = new Set();
    let addedRootsTimer = null;
    state.observerCleanup = () => {
      if (addedRootsTimer !== null) clearTimeout(addedRootsTimer);
      addedRootsTimer = null;
      pendingRoots.clear();
      pendingDismissRoots.clear();
    };
    const collectArticlesFromRoot = (root, articles, includeNested = true) => {
      if (!root || !root.isConnected || root.closest('#BetterX-root')) return;
      const parentArticle = root.closest('article');
      if (parentArticle) {
        articles.add(parentArticle);
        if (!includeNested) return;
      }
      if (root.childElementCount) root.querySelectorAll('article').forEach((article) => articles.add(article));
    };
    const flushPendingRoots = () => {
      if (dismissWidgetsActive()) {
        for (const root of pendingDismissRoots) if (root.isConnected) sweepDismissWidgets(root);
      }
      pendingDismissRoots.clear();
      const articles = new Set();
      let layoutNeedsFullRefresh = false;
      const deferAutoExpand = state.settings.autoExpandPostText && isPageScrollBusy();
      for (const root of pendingRoots) {
        collectArticlesFromRoot(root, articles);
        if (layoutEnhancementsActive()) {
          applyLayoutDomCleanup(root);
          if (layoutRootAffectsStructure(root) || layoutRootAddsFirstRedesignedPost(root)) layoutNeedsFullRefresh = true;
        }
      }
      pendingRoots.clear();
      for (const article of articles) {
        captureArticle(article);
        if (state.settings.hideReposts) updateRepostHiding(article);
        if (state.settings.mediaDownload) injectDownloadButtons(article, false);
        if (state.settings.postViewCountsEnabled) updatePostViewCount(article);
        if (state.settings.restoreMediaGrid) applyMediaGridLayout(article);
        if (state.settings.bypassAgeRestriction) revealAgeRestricted(article);
        // 向下滚动时 X 通过虚拟列表异步插入帖子；这里是首屏 scanArticles 之外的增量入口。
        if (state.settings.autoExpandPostText && !deferAutoExpand) expandPostShowMore(article);
      }
      refreshAuthorLinks();
      if (deferAutoExpand) schedulePostShowMoreExpansion();
      if (adultSpamFilteringEnabled()) throttledAdultSpamCount();
      if (layoutNeedsFullRefresh) throttledLayoutRefresh();
    };
    // 固定本批次的截止时间；持续 mutation 不得反复重置计时，导致帖子离场前仍未抓取。
    const flushAddedRoots = () => {
      if (addedRootsTimer !== null) return;
      addedRootsTimer = setTimeout(() => {
        addedRootsTimer = null;
        flushPendingRoots();
      }, 100);
    };
    const AUTHOR_LINKS_ARTICLE_SELECTOR = 'article[data-testid="tweet"], article[role="none"]';
    const AUTHOR_LINKS_HEADER_SELECTOR = '[data-testid="User-Name"], [id$="-author"], a[id$="-time"]';
    const AUTHOR_LINKS_MUTATION_SELECTOR = AUTHOR_LINKS_HEADER_SELECTOR + ', button[data-testid="caret"], '
      + REDESIGNED_POST_MORE + ', ' + AUTHOR_GROK_BUTTON;
    const isBetterXAuthorLinksNode = (node) => Boolean(
      node && (
        node.id === 'BetterX-root'
        || node.closest?.('#BetterX-root, .BetterX-author-links, .BetterX-download-controls')
      )
    );
    const nodeAffectsAuthorLinks = (node) => Boolean(
      node instanceof HTMLElement
      && !isBetterXAuthorLinksNode(node)
      && (node.matches(AUTHOR_LINKS_MUTATION_SELECTOR) || node.querySelector(AUTHOR_LINKS_MUTATION_SELECTOR))
    );
    const invalidateHomeAuthorLinksArticle = (article) => {
      if (article?.dataset) delete article.dataset.betterxAuthorLinks;
    };
    state.observer = new MutationObserver((mutations) => {
      let hadRemoval = false;
      const immediateAdultArticles = new Set();
      const immediateGridArticles = new Set();
      for (const mutation of mutations) {
        const mutationElement = mutation.target instanceof HTMLElement
          ? mutation.target
          : mutation.target && mutation.target.parentElement;
        if (mutationElement?.closest(POST_VIEW_COUNT_MARKER)) continue;
        if (state.settings.restoreMediaGrid && mutationElement && !mutationElement.closest('#BetterX-root')) {
          const article = mutationElement.closest('article');
          if (article && (mutationElement.closest(MEDIA_GRID_LIST_SELECTOR)
              || mutation.attributeName === 'aria-current' && mutationElement.matches('a[href*="/status/"]')
              || [...mutation.removedNodes].some(node => node instanceof HTMLElement &&
                (node.matches(MEDIA_GRID_LIST_SELECTOR) || node.querySelector(MEDIA_GRID_LIST_SELECTOR))))) {
            immediateGridArticles.add(article);
          }
          if (mutation.type === 'attributes' && mutationElement.matches(REDESIGNED_POST_CARD)
              && mutationElement.querySelector(MEDIA_GRID_LIST_SELECTOR)) {
            collectArticlesFromRoot(mutationElement, immediateGridArticles);
          }
        }
        if (state.settings.mediaDownload && mutation.removedNodes?.length && mutationElement?.closest('article')) {
          for (const node of mutation.removedNodes) {
            if (node instanceof HTMLElement && (node.matches('article, ' + DOWNLOAD_MEDIA_SELECTOR)
                || node.querySelector('article, ' + DOWNLOAD_MEDIA_SELECTOR))) {
              pendingRoots.add(mutationElement);
              break;
            }
          }
        }
        if (state.settings.bypassAgeRestriction && mutation.removedNodes?.length) {
          const owner = mutationElement?.closest('article');
          if (owner && (waitingAgeMedia.has(owner) || owner.querySelector('.BetterX-mask-hidden, .BetterX-unlocked'))) {
            pendingRoots.add(owner);
          }
        }
        if (state.settings.postViewCountsEnabled && mutationElement?.closest('article')
            && (mutation.attributeName === 'href' || mutation.attributeName === 'data-testid' || mutation.removedNodes?.length)) {
          pendingRoots.add(mutationElement);
        }
        if (mutation.type === 'attributes' && mutation.attributeName !== 'href') {
          if (mutation.attributeName === 'data-href' || mutation.attributeName === 'data-who-to-follow') {
            if (mutationElement?.matches(REDESIGNED_POST_CARD)) pendingRoots.add(mutationElement);
            if (state.settings.mediaDownload && mutationElement?.matches(EMBEDDED_POST_FRAME)) pendingRoots.add(mutationElement);
            if (state.settings.hideAds && mutationElement
                && (mutationElement.matches(PROMOTED_TREND_SELECTOR) || mutationElement.closest(PROMOTED_TREND_MARKED_SELECTOR))) {
              sweepPromotedTrends(mutationElement);
            }
            if (dismissWidgetsActive()) {
              const widgetRoot = mutationElement?.closest(DISMISS_WIDGET_MUTATION_SCOPE);
              if (widgetRoot) pendingDismissRoots.add(widgetRoot);
            }
          }
          if (AI_SUBSCRIPTION_PROMO_STATE_ATTRIBUTES.includes(mutation.attributeName)) {
            if (mutationElement) sweepAiSubscriptionPromos(mutationElement);
            continue;
          }
          if (mutationElement?.matches(DOWNLOAD_MEDIA_SELECTOR)) {
            const article = mutationElement.closest('article');
            if (article) pendingRoots.add(mutationElement);
          }
          continue;
        }
        if (state.settings.hideAds && mutationElement?.closest(AI_SUBSCRIPTION_PROMO_SELECTOR)) {
          sweepAiSubscriptionPromos(mutationElement);
        }
        if (mutation.type === 'attributes'
            && mutationElement?.matches('a[href*="/status/"]')) {
          const article = mutationElement.closest('article');
          if (article && isOwnPostMetadata(article, mutationElement)) pendingRoots.add(mutationElement);
        }
        if (state.settings.hideReposts && mutation.removedNodes?.length
            && mutationElement?.closest('.BetterX-repost-hidden')) pendingRoots.add(mutationElement);
        if ((mutation.attributeName === 'href' || mutation.removedNodes?.length) && mutationElement
            && layoutEnhancementsActive() && state.settings.layoutCleanNavigation !== false
            && (mutationElement.closest('.BetterX-layout-clean-hidden')
              || mutationElement.matches('a[href*="/i/premium_sign_up"]'))) {
          pendingRoots.add(mutationElement);
        }
        if (state.settings.hideAds && mutationElement && (mutation.type === 'attributes' || mutation.removedNodes?.length)) {
          if (mutationElement.closest('article')) pendingRoots.add(mutationElement);
          if (mutationElement.closest(PROMOTED_TREND_MARKED_SELECTOR)
              || (mutation.type === 'attributes' && mutationElement.matches(PROMOTED_TREND_SELECTOR))) {
            sweepPromotedTrends(mutationElement);
          }
        }
        if (state.settings.authorLinksEnabled) {
          const tweetArticle = mutationElement?.closest?.(AUTHOR_LINKS_ARTICLE_SELECTOR);
          if (tweetArticle && !isBetterXAuthorLinksNode(mutationElement)) {
            if (mutation.type === 'attributes') {
              // 虚拟列表会复用 article 节点：作者链接变了就要重新评估首页缓存按钮。
              if (mutationElement.closest(AUTHOR_LINKS_HEADER_SELECTOR)) {
                invalidateHomeAuthorLinksArticle(tweetArticle);
                pendingRoots.add(mutationElement);
              } else if (!homeAuthorLinksActive()) {
                pendingRoots.add(mutationElement);
              }
            } else if (mutation.type === 'childList') {
              // React 虚拟列表或分步渲染可能通过 childList 替换/补全作者节点，不能只在 href 属性变化时才清除 none。
              const affectsHeader = Boolean(mutationElement.closest(AUTHOR_LINKS_HEADER_SELECTOR))
                || [...mutation.addedNodes].some(nodeAffectsAuthorLinks)
                || [...mutation.removedNodes].some(nodeAffectsAuthorLinks);
              if (affectsHeader) {
                invalidateHomeAuthorLinksArticle(tweetArticle);
                pendingRoots.add(mutationElement);
              }
            }
          }
        }
        if (dismissWidgetsActive() && mutationElement
            && !mutationElement.closest('article, [data-testid="tweet"], #BetterX-root')) {
          const widgetRoot = mutationElement.closest(DISMISS_WIDGET_MUTATION_SCOPE);
          if (widgetRoot) pendingDismissRoots.add(widgetRoot);
        }
        let hasTextUpdate = mutation.type === 'characterData';
        if (!hasTextUpdate) {
          for (const node of mutation.addedNodes) {
            if (node && node.nodeType === 3) { hasTextUpdate = true; break; }
          }
        }
        if (hasTextUpdate && mutationElement
            && mutationElement.id !== 'BetterX-root'
            && !mutationElement.closest('#BetterX-root')) {
          // X 会先插入帖子骨架，再通过 Text 节点补全或展开正文；也要进入普通抓帖批处理。
          pendingRoots.add(mutationElement);
        }
        for (const node of mutation.addedNodes) {
          if (!(node instanceof HTMLElement)) continue;
          if (node.id === 'BetterX-root' || node.closest && node.closest('#BetterX-root')) continue;
          if (node.closest?.('.BetterX-author-links, ' + POST_VIEW_COUNT_MARKER)) continue;
          if (state.settings.authorLinksEnabled && !isBetterXAuthorLinksNode(node)) {
            if (node.matches(AUTHOR_LINKS_ARTICLE_SELECTOR)) invalidateHomeAuthorLinksArticle(node);
            else node.querySelectorAll?.(AUTHOR_LINKS_ARTICLE_SELECTOR).forEach(invalidateHomeAuthorLinksArticle);
          }
          dismissLoggedOutPostObstructions(node);
          if (state.settings.hideAds) sweepStandaloneAds(node);
          if (state.settings.hideNfl) sweepNflEntries(node);
          if (dismissWidgetsActive()) sweepDismissWidgets(node);
          harvestFollowingControlsFromRoot(node);
          pendingRoots.add(node);
          if (state.settings.restoreMediaGrid && (node.matches(MEDIA_GRID_LIST_SELECTOR) || node.querySelector(MEDIA_GRID_LIST_SELECTOR))) {
            collectArticlesFromRoot(node, immediateGridArticles);
          }
          if (adultSpamFilteringEnabled()) collectArticlesFromRoot(node, immediateAdultArticles);
        }
        if (adultSpamFilteringEnabled() && mutation.addedNodes.length && mutation.target instanceof HTMLElement) {
          // 正文可能以 Text 节点分步补入；同时检查 mutation.target，确保内容补全后仍能在本帧重判。
          collectArticlesFromRoot(mutation.target, immediateAdultArticles, false);
        }
        if (mutation.removedNodes && mutation.removedNodes.length) {
          hadRemoval = true;
          for (const node of mutation.removedNodes) {
            unobserveArticleViews(node);
            forgetDetachedDownloadArticles(node);
          }
        }
      }
      // 媒体轮播的尺寸会影响 X 虚拟列表的测量，在本次绘制前恢复；归档和下载等仍按批次执行。
      for (const article of immediateGridArticles) {
        if (article.isConnected) restoreMediaGridInArticle(article);
      }
      if (immediateAdultArticles.size) {
        // MutationObserver 在浏览器绘制前执行；立即过滤可避免新黄推先闪现 100ms 再消失。
        // 用户正在滚动时不读取锚点、更不主动改写 scrollY；让触控惯性与 X 虚拟列表保持主导。
        const anchors = isPageScrollBusy() ? null : captureAdultSpamScrollAnchors();
        let layoutChanged = false;
        for (const article of immediateAdultArticles) {
          const outcome = {};
          evaluateAndApplyAdultSpam(article, outcome, true);
          if (outcome.changed) layoutChanged = true;
        }
        if (layoutChanged && anchors) stabilizeAdultSpamScroll(anchors);
      }
      if (hadRemoval) {
        for (const article of waitingAgeMedia.keys()) {
          if (!article.isConnected) waitingAgeMedia.delete(article);
        }
        if (state.settings.hideAds) pruneVirtualAdLists();
        throttledDisappear();
        if (adultSpamFilteringEnabled()) throttledAdultSpamCount();
      }
      if (pendingRoots.size || pendingDismissRoots.size) flushAddedRoots();
      else if (hadRemoval) refreshAuthorLinks();
      if (state.rootEl && state.rootEl.classList.contains('BetterX-mobile')) scheduleMobileBadgeSync();
    });
    // X 是 SPA，主时间线容器会被整体替换；保留 body 作为稳定根节点，但把重活批量延后并按 article 去重。
    state.observer.observe(document.body, { childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ['href', 'data-href', 'data-who-to-follow', 'src', 'poster', 'data-testid',
        'aria-labelledby', 'aria-current', ...AI_SUBSCRIPTION_PROMO_STATE_ATTRIBUTES] });
  }

  function stopCleanupTimer() {
    if (!state.cleanupTimer) return;
    clearInterval(state.cleanupTimer);
    state.cleanupTimer = null;
  }

  function installCleanupTimer() {
    stopCleanupTimer();
    if (document.hidden) return;
    state.cleanupTimer = setInterval(checkDisappearedPosts, CLEANUP_INTERVAL_MS);
  }

  function stopNetworkHookTimer() {
    if (!state.networkHookTimer) return;
    clearInterval(state.networkHookTimer);
    state.networkHookTimer = null;
  }

  function installNetworkHookTimer() {
    stopNetworkHookTimer();
    if (document.hidden) return;
    installNetworkHooks();
    state.networkHookTimer = setInterval(installNetworkHooks, NETWORK_HOOK_CHECK_INTERVAL_MS);
  }

  function handleVisibilityChange() {
    if (document.hidden) {
      stopCleanupTimer();
      stopNetworkHookTimer();
    }
    else {
      checkDisappearedPosts();
      if (state.settings.postViewCountsEnabled) applyPostViewCounts();
      installCleanupTimer();
      installNetworkHookTimer();
    }
  }

  function restoreStartupAppearance() {
    const mirrored = readSettingsMirror();
    if (!mirrored) return;
    // 只提前恢复外观；完整设置仍由数据库加载流程确定，不在这里写回默认值。
    const keys = ['useMobileBadgeOnDesktop', 'hideAppBadge', 'useMobileBadgeHandle',
      'mobileBadgeHandleTop', 'badgePos', 'theme', 'panelWidth'];
    const appearance = sanitizeSettings({
      ...Object.fromEntries(keys.map((key) => [key, mirrored[key]])),
      hideAppBadgeOnDesktop: mirrored.hideAppBadgeOnDesktop,
    });
    for (const key of keys) state.settings[key] = appearance[key];
  }

  async function loadStateFromDb() {
    const savedSettings = await dbGetSetting('settings');
    const mirroredSettings = readSettingsMirror();
    const hasDbSettings = !!(savedSettings && typeof savedSettings === 'object' && !Array.isArray(savedSettings));
    const sourceSettings = hasDbSettings ? savedSettings : mirroredSettings;
    if (sourceSettings && typeof sourceSettings === 'object') {
      const migratedSettings = migrateSettingsDefaults(sourceSettings);
      state.settings = sanitizeSettings(migratedSettings);
      // IndexedDB 缺失时从油猴存储自动恢复；版本迁移后也同步回两处。
      if (!hasDbSettings || Number(sourceSettings.settingsRevision || 0) < DEFAULT_SETTINGS.settingsRevision) {
        await dbPutSetting('settings', state.settings);
      }
      writeSettingsMirror(state.settings);
    } else {
      // 首次安装也建立一份镜像，后续即使 x.com 网站数据被清理仍有恢复来源。
      state.settings = sanitizeSettings(state.settings);
      writeSettingsMirror(state.settings);
    }
    if (IS_FIREFOX) {
      if (firefoxCompatibilityMode === 'compat' || firefoxCompatibilityMode === 'normal') {
        const compatibilityEnabled = firefoxCompatibilityMode === 'compat';
        const needsSync = state.settings.firefoxCompatibility !== compatibilityEnabled
          || !state.settings.firefoxCompatibilityPrompted;
        state.settings.firefoxCompatibility = compatibilityEnabled;
        state.settings.firefoxCompatibilityPrompted = true;
        if (needsSync) {
          const sanitized = sanitizeSettings(state.settings);
          writeSettingsMirror(sanitized);
          await dbPutSetting('settings', sanitized);
        }
      } else if (state.settings.firefoxCompatibilityPrompted) {
        // 从仅有 IndexedDB 设置的旧安装补写 document-start 可读取的启动标记。
        writeFirefoxCompatibilityMode(state.settings.firefoxCompatibility ? 'compat' : 'normal');
      }
    }
    const persistedFollowedHandles = state.settings.knownFollowedHandles || [];
    persistedFollowedHandles.forEach((handle) => followedHandles.add(handle));
    trimFollowedHandlesToMax();
    // document-start 的网络 Hook 可能先于 IndexedDB 完成并学到订阅状态；
    // 载入持久数据后再把这批早期结果合并回来，避免启动竞态覆盖新信息。
    state.settingsLoaded = true;
    restoreNotificationAccounts();
    if (followedHandles.size !== persistedFollowedHandles.length) scheduleFollowedHandlesPersist();
    const rawPosts = (await dbGetAllPosts()).filter(Boolean);
    const all = rawPosts.map(sanitizeImportedPost).filter(Boolean)
      .sort((a, b) => (b.lastCapturedAt || 0) - (a.lastCapturedAt || 0));
    if (all.length !== rawPosts.length) debugLog('已忽略', rawPosts.length - all.length, '条无效本地记录');
    state.posts = all;
    rebuildPostIndex();
    await enforceMaxPosts();
  }
