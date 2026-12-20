  const REDESIGNED_TRENDS_LINK = 'a[href="/explore"], a[href^="/explore?"]';
  const REDESIGNED_TRENDS_CARD = 'section:has(> :is(' + REDESIGNED_TRENDS_LINK + '))';
  const REDESIGNED_FOLLOW_CARD = 'section:has(> [data-who-to-follow])';
  const REDESIGNED_NFL_CARD = 'section[aria-labelledby]:has(a[href="/i/nfl/games"], a[href^="/i/nfl/games?"])';
  const DISMISS_WIDGET_RULES = [
    { key: 'hideWhatsHappening', className: 'BetterX-whatsnew-hidden', rootClass: 'BetterX-hide-whatsnew',
      selector: 'section[role="region"], ' + REDESIGNED_TRENDS_CARD, resolve: getWhatsHappeningContainer, bindings: new WeakMap() },
    { key: 'hideWhoToFollow', className: 'BetterX-who-to-follow-hidden', rootClass: 'BetterX-hide-who-to-follow',
      selector: 'aside[role="complementary"], ' + REDESIGNED_FOLLOW_CARD, resolve: getWhoToFollowContainer, bindings: new WeakMap() },
    { key: 'hideNfl', className: 'BetterX-nfl-card-hidden', rootClass: 'BetterX-hide-nfl-card',
      selector: REDESIGNED_NFL_CARD, resolve: getRedesignedNflContainer, bindings: new WeakMap() },
    { key: 'hideMoney', className: 'BetterX-money-hidden', rootClass: 'BetterX-hide-money',
      selector: 'a[href*="/i/money"]', resolve: getMoneyEntry, bindings: new WeakMap() },
  ];
  const DISMISS_WIDGET_MUTATION_SCOPE = DISMISS_WIDGET_RULES
    .flatMap(rule => [rule.selector, `.${rule.className}`]).join(', ');
  const DISMISS_WIDGET_MARKED_SELECTOR = DISMISS_WIDGET_RULES.map(rule => `.${rule.className}`).join(', ');

  function dismissWidgetsActive() {
    return DISMISS_WIDGET_RULES.some(rule => state.settings[rule.key]);
  }

  function isOutsidePostContent(element) {
    return !element.closest('article, [data-testid="tweet"], #BetterX-root, [data-testid="primaryColumn"]');
  }

  function isRedesignedSidebarCard(card) {
    return isOutsidePostContent(card)
      && !card.closest('[role="article"], [role="dialog"], #layers')
      && (!card.closest('main') || card.closest('aside, [data-testid="sidebarColumn"]'))
      && !card.querySelector('article, [role="article"], [data-testid="tweet"]');
  }

  function getExclusiveWidgetContainer(marker) {
    let container = marker;
    for (let depth = 0; depth < 2; depth++) {
      const parent = container.parentElement;
      if (!parent?.matches('div') || parent.children.length !== 1
          || parent.matches('[role], [data-testid="sidebarColumn"], [data-testid="primaryColumn"], [data-testid="cellInnerDiv"]')
          || [...parent.childNodes].some(node => node.nodeType === 3 && node.textContent.trim())) break;
      container = parent;
    }
    return container;
  }

  function getWhatsHappeningContainer(region) {
    if (region.matches(REDESIGNED_TRENDS_CARD) && isRedesignedSidebarCard(region)) {
      const rows = region.querySelectorAll('section[aria-labelledby] ul [role="link"][data-href*="/search?"][data-href*="vertical=trends"]');
      if ([...rows].some(row => {
        const href = row.getAttribute('data-href');
        return href.startsWith('/search?') || isXApiResponse(href, /^\/search$/);
      })) return getExclusiveWidgetContainer(region);
    }
    if (!region.matches('section[role="region"]') || !isOutsidePostContent(region)) return null;
    // “有什么新鲜事”的可访问标题与随机 ID 会随语言和渲染变化；组合稳定的趋势标记与探索入口。
    if (region.querySelector('article, [data-testid="tweet"]') || !region.querySelector('[data-testid="trend"]')
        || !region.querySelector('a[href="/explore/tabs/for-you"], a[href^="/explore/tabs/for-you?"], '
          + 'a[href="/explore/tabs/for_you"], a[href^="/explore/tabs/for_you?"]')) return null;
    return getExclusiveWidgetContainer(region);
  }

  function getWhoToFollowContainer(aside) {
    if (aside.matches(REDESIGNED_FOLLOW_CARD) && isRedesignedSidebarCard(aside)
        && aside.querySelector(':scope > a:is([href="/i/connect_people"], [href^="/i/connect_people?"])')) {
      return getExclusiveWidgetContainer(aside);
    }
    if (!aside.matches('aside[role="complementary"]') || !isOutsidePostContent(aside)) return null;
    // 仅处理独立的推荐卡片，关注者页、搜索结果和正文中的 UserCell 不属于此结构。
    if (aside.querySelector('article, [data-testid="tweet"]') || !aside.querySelector('[data-testid="UserCell"]')
        || !aside.querySelector('a[href="/i/connect_people"], a[href^="/i/connect_people?"]')) return null;
    return getExclusiveWidgetContainer(aside);
  }

  function getRedesignedNflContainer(card) {
    if (card.matches(REDESIGNED_NFL_CARD) && isRedesignedSidebarCard(card)
        && card.querySelector('ul a[href^="/i/nfl/game/"]')) return getExclusiveWidgetContainer(card);
    return null;
  }

  function getMoneyEntry(link) {
    if (!link.matches('a[href]') || !isOutsidePostContent(link)) return null;
    try {
      const url = new URL(link.getAttribute('href'), location.origin);
      const sameSite = url.origin === location.origin
        || (url.protocol === 'https:' && ['x.com', 'm.x.com', 'twitter.com', 'www.x.com', 'www.twitter.com'].includes(url.hostname));
      return sameSite && url.pathname.replace(/\/+$/, '') === '/i/money' ? link : null;
    } catch { return null; }
  }

  function collectDismissMatches(scope, selector) {
    const matches = new Set(scope.querySelectorAll(selector));
    if (scope.matches?.(selector)) matches.add(scope);
    const ancestor = scope.closest?.(selector);
    if (ancestor) matches.add(ancestor);
    return matches;
  }

  function sweepDismissWidgets(root = document) {
    const scope = root?.querySelectorAll ? root : document;
    if (scope.closest?.('article, [data-testid="tweet"], #BetterX-root, [data-testid="primaryColumn"]')) {
      // 正文和主列表不参与卡片识别；若 X 把曾标记过的节点移进正文，撤销旧标记。
      for (const element of collectDismissMatches(scope, DISMISS_WIDGET_MARKED_SELECTOR)) {
        for (const rule of DISMISS_WIDGET_RULES) {
          if (element.classList.contains(rule.className)) {
            element.classList.remove(rule.className);
            rule.bindings.delete(element);
          }
        }
      }
      return;
    }
    for (const rule of DISMISS_WIDGET_RULES) {
      if (!state.settings[rule.key]) continue;
      // X 可复用导航链接或卡片外壳；先撤销已不再对应原目标的标记。
      for (const container of collectDismissMatches(scope, `.${rule.className}`)) {
        const marker = rule.bindings.get(container);
        if (marker?.isConnected && container.contains(marker) && rule.resolve(marker) === container) continue;
        container.classList.remove(rule.className);
        rule.bindings.delete(container);
      }
      for (const marker of collectDismissMatches(scope, rule.selector)) {
        const container = rule.resolve(marker);
        if (!container) continue;
        rule.bindings.set(container, marker);
        if (!container.classList.contains(rule.className)) container.classList.add(rule.className);
      }
    }
  }

  function applyDismissWidgetHiding() {
    for (const rule of DISMISS_WIDGET_RULES) {
      document.documentElement.classList.toggle(rule.rootClass, !!state.settings[rule.key]);
      if (!state.settings[rule.key]) {
        document.querySelectorAll(`.${rule.className}`).forEach(element => element.classList.remove(rule.className));
        rule.bindings = new WeakMap();
      }
    }
    if (dismissWidgetsActive()) sweepDismissWidgets();
  }

  const REPOST_SOCIAL_LABEL_RE = /(?:已(?:转[帖贴发]|轉[帖貼發])|(?:^|\s)(?:reposted|retweeted)|リポスト(?:しました)?|リツイート(?:しました)?)$/i;
  const REPOST_EMBEDDED_CONTEXT_SELECTOR = [
    '[data-testid="tweetText"]', '[data-testid^="card."]', '[data-testid="quoteTweet"]',
    '[data-testid="quoteTweetContainer"]', 'blockquote', 'div[role="link"]',
  ].join(', ');

  function updateRepostHiding(article) {
    const redesigned = article.closest(REDESIGNED_POST_CARD);
    const card = redesigned || article;
    if (!redesigned && !article.matches('article[data-testid="tweet"]')) return;
    const isTimelinePost = card.closest('main, [data-testid="primaryColumn"]')
      && !card.parentElement?.closest('article, [role="article"]')
      && !card.closest('#BetterX-root, #layers, [role="dialog"], aside, [data-testid="sidebarColumn"]');
    const social = getRedesignedPostLabel(redesigned, '-social');
    const contexts = redesigned ? (social ? [social] : []) : article.querySelectorAll('[data-testid="socialContext"]');
    const hasRepostContext = isTimelinePost && [...contexts].some((context) => {
      const embed = context.closest(REPOST_EMBEDDED_CONTEXT_SELECTOR);
      if ((!redesigned && context.closest('article') !== article) || (embed && card.contains(embed))) return false;
      const label = (context.textContent || '').replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();
      return (redesigned && context.querySelector('[data-icon="icon-repost-fill"]')) || REPOST_SOCIAL_LABEL_RE.test(label);
    });
    card.classList.toggle('BetterX-repost-hidden', Boolean(hasRepostContext));
  }

  function syncRepostHidingRoot() {
    const hideTimelineReposts = state.settings.hideReposts && !extractStatusIdFromUrl(location.pathname);
    document.documentElement?.classList?.toggle('BetterX-hide-reposts', Boolean(hideTimelineReposts));
  }

  function applyRepostHiding() {
    syncRepostHidingRoot();
    if (state.settings.hideReposts) getArticlesFromScope().forEach(updateRepostHiding);
  }
