  const POST_VIEW_COUNT_MARKER = '.BetterX-post-view-count';
  const POST_VIEW_COUNT_LIMIT = 2000;
  const postViewCounts = new Map();
  const postViewCountCompact = new Intl.NumberFormat(UI_LANGUAGE, { notation: 'compact', maximumFractionDigits: 1 });
  const postViewCountExact = new Intl.NumberFormat(UI_LANGUAGE);
  let postViewCountRefreshTimer = null;

  function parsePostViewCount(value) {
    if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value))) return undefined;
    const count = Number(value);
    return Number.isSafeInteger(count) && count >= 0 ? count : undefined;
  }

  function getViewCountTweetId(tweet) {
    for (const id of [tweet?.rest_id, tweet?.id_str, tweet?.legacy?.id_str]) {
      if (typeof id === 'string' && /^\d{1,30}$/.test(id)) return id;
    }
    return '';
  }

  function isPostViewCountHarvestActive() {
    return state.settings.postViewCountsEnabled || (!state.settingsLoaded && readSettingsMirror()?.postViewCountsEnabled === true);
  }

  function harvestPostViewCount(tweet) {
    if (!tweet.views || typeof tweet.views !== 'object') return;
    const id = getViewCountTweetId(tweet);
    if (!id) return;
    const count = tweet.views.state === 'Disabled' ? null : parsePostViewCount(tweet.views.count);
    if (count === undefined || postViewCounts.get(id) === count) return;
    postViewCounts.delete(id);
    postViewCounts.set(id, count);
    if (postViewCounts.size > POST_VIEW_COUNT_LIMIT) postViewCounts.delete(postViewCounts.keys().next().value);
    if (state.settings.postViewCountsEnabled && postViewCountRefreshTimer === null && document.body && !document.hidden) {
      postViewCountRefreshTimer = setTimeout(() => {
        postViewCountRefreshTimer = null;
        applyPostViewCounts();
      }, 100);
    }
  }

  // 参考 yupi-x-helper 的只读方案。React 不可访问或结构变化时回退到 BetterX 已采集的响应。
  function readReactViewCount(element, id) {
    try {
      const pageElement = element.wrappedJSObject || element;
      const key = Object.keys(pageElement).find(name => /^__react(?:Fiber|InternalInstance)\$/.test(name));
      let fiber = key ? pageElement[key] : null;
      let live;
      for (let depth = 0; fiber && depth < 32; depth++, fiber = fiber.return) {
        const props = fiber.memoizedProps;
        if (!props) continue;
        if (live === undefined) {
          live = props.liveCounts?.viewCountState === 'Disabled' ? null : parsePostViewCount(props.liveCounts?.viewCount);
        }
        const tweet = props.tweet;
        const tweetId = getViewCountTweetId(tweet);
        if (!tweetId) continue;
        const result = tweet.retweeted_status_result?.result || tweet.legacy?.retweeted_status_result?.result;
        const original = tweet.retweeted_status || result?.tweet || result;
        const originalId = getViewCountTweetId(original);
        if (tweetId !== id && originalId !== id) return undefined;
        const target = originalId ? original : tweet;
        if (target.views?.state === 'Disabled') return null;
        return live !== undefined ? live : parsePostViewCount(target.views?.count);
      }
    } catch (error) {}
    return undefined;
  }

  function updatePostViewCount(article) {
    if (!state.settings.postViewCountsEnabled || article.closest('#BetterX-root, [data-testid="notification"]')) return;
    const existing = getPostElements(article, POST_VIEW_COUNT_MARKER);
    const id = extractStatusIdFromUrl(getStatusLink(article));
    const like = getPostElements(article, '[data-testid="like"], [data-testid="unlike"], [data-engagement-action="like"]')
      .find(node => isOwnPostMetadata(article, node) && node.closest('[role="group"]')?.closest('article') === article);
    const group = like?.closest('[role="group"]');
    const native = id && getPostElements(article, 'a[href*="/analytics"], [data-testid="analytics"], [data-testid="viewCount"]')
      .some(node => isOwnPostMetadata(article, node)
        && (node.tagName !== 'A' || extractStatusIdFromUrl(node.getAttribute('href')) === id));
    let count;
    if (id && group && !native) {
      count = readReactViewCount(group, id);
      if (count === undefined) count = readReactViewCount(article, id);
      if (count === undefined) count = postViewCounts.get(id);
    }
    let slot = like;
    while (slot && slot.parentElement !== group) slot = slot.parentElement;
    const marker = count != null && slot ? existing.find(element => element.parentElement === group) : null;
    existing.forEach(element => { if (element !== marker) element.remove(); });
    if (count == null || !slot) return;

    const indicator = marker || document.createElement('span');
    if (!marker) {
      indicator.className = POST_VIEW_COUNT_MARKER.slice(1);
      indicator.setAttribute('role', 'img');
    }
    const compact = count < 1000 ? postViewCountExact.format(count) : postViewCountCompact.format(count);
    const label = uiText('浏览量：{count}').replace('{count}', postViewCountExact.format(count));
    if (indicator.textContent !== compact) indicator.textContent = compact;
    if (indicator.title !== label) {
      indicator.title = label;
      indicator.setAttribute('aria-label', label);
    }
    if (slot.nextElementSibling !== indicator) slot.after(indicator);
  }

  function applyPostViewCounts() {
    if (state.settings.postViewCountsEnabled) {
      getArticlesFromScope(document).forEach(updatePostViewCount);
    } else {
      document.querySelectorAll(POST_VIEW_COUNT_MARKER).forEach(element => element.remove());
    }
  }
