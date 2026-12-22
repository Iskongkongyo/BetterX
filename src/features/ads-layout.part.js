  // X 新版界面（2025）取消了 data-testid，推广标签改为时间线内文本，例如：
  // “来自 apple.com 的广告”“已推广”“Promoted by Webull HK”“推广人 Webull HK”。
  // 因此不能再用精确词表；统一按标签文本模式匹配，并排除正文与作者链接，避免误伤。
  const AD_LABEL_MAX_LENGTH = 80;
  const AD_LABEL_HINT_RE = /广告|廣告|推广|推廣|赞助|贊助|広告|プロモーション|광고|프로모션|(?:Ad|Ads|Promoted|Sponsored|Anzeige|Publicidad|Anúncio|Promocionado|Promovido|Patrocinado|Reklama|Sponsorisé|Gesponsert|Реклама)/i;
  const AD_LABEL_PATTERNS = [
    /^(?:广告|廣告|已推广|已推廣|推广|推廣|赞助|贊助|赞助内容|贊助內容|広告|プロモーション|광고|프로모션|Anzeige|Publicidad|Anúncio|Promocionado|Promovido|Patrocinado|Reklama|Sponsorisé|Gesponsert|Реклама)$/i,
    /^(?:Ad|Ads|Promoted|Sponsored)$/i,
    /^(?:来自|來自)[^]{1,80}的(?:广告|廣告)$/,
    /^(?:Ad|Ads|Promoted|Sponsored)\s*(?:from|by)\s+[^]{1,80}$/i,
    /^(?:推广人|推廣人|广告主|廣告主|推广方|推廣方|赞助人|贊助人)\s*[^]{0,80}$/,
    /^[^]{1,80}(?:の広告|による広告|のプロモーション)$/,
    /^[^]{1,80}의\s*(?:광고|프로모션)$/,
    /^(?:Anzeige|Publicidad|Anúncio|Promocionado|Promovido|Patrocinado|Reklama|Sponsorisé|Gesponsert)\s+(?:von|de|por|door|par|di|da)\s+[^]{1,80}$/i,
  ];
  const AD_LABEL_IGNORE_SELECTOR = [
    '#BetterX-root', '[data-testid="tweetText"]', '[data-testid="User-Name"]', '[data-testid^="card."]',
    '[data-testid="quoteTweet"]', '[data-testid="quoteTweetContainer"]', '[data-testid="tweetPhoto"]',
    '[data-testid="videoPlayer"]', '[data-testid="videoComponent"]',
    'div[lang][dir="auto"]', '.whitespace-pre-wrap', 'blockquote', 'a[href]',
  ].join(', ');
  const AD_IMPRESSION_SELECTOR = '[data-testid$="impression-pixel"]';
  const AD_ARTICLE_ROW_SELECTOR = 'li[data-index]';
  const hiddenAdArticleContainers = new WeakSet();
  const virtualAdLists = new Map();
  const PROMOTED_TREND_SELECTOR = 'a[href*="promoted_trend_click"], [role="link"][data-href*="promoted_trend_click"]';
  const PROMOTED_TREND_MARKED_SELECTOR = '.BetterX-ad-trend-hidden, .BetterX-ad-trend-collapsed';
  const promotedTrendLinks = new WeakMap();
  // X 新增的独立程序化广告位（Google SafeFrame），不属于 article，需隐藏整个卡片以免留下空白。
  const STANDALONE_AD_SELECTOR = [
    '[data-testid="whoToFollowSspAd"]',
    '[data-testid$="SspAd"]',
    'iframe[src*="doubleclick.net"]',
    'iframe[src*="googlesyndication.com"]',
    'iframe[src*="amazon-adsystem.com"]',
    'iframe[id^="google_ads_iframe"]',
    'ins.adsbygoogle',
  ].join(', ');
  const PREMIUM_UPSELL_SELECTOR = 'aside[role="complementary"], a[href*="/i/premium_sign_up"]';
  const PREMIUM_UPSELL_LABELS = new Set([
    '订阅 Premium', '訂閱 Premium', 'Subscribe to Premium',
    'プレミアムにサブスクライブ', 'Premium 구독하기',
  ]);
  const PREMIUM_UPSELL_ACTION_LABELS = new Set([
    '订阅', '訂閱', 'Subscribe', 'サブスクライブ', '구독하기',
  ]);
  const AI_SUBSCRIPTION_PROMO_SELECTOR = '.x-commerce-step-content';
  const AI_SUBSCRIPTION_PROMO_STATE_ATTRIBUTES = ['hidden', 'inert', 'aria-hidden', 'data-state', 'data-closed'];
  let aiSubscriptionPromoAttempts = new WeakMap();
  const NFL_SCORES_SELECTOR = '[data-testid="nfl_scores_sidebar"]';

  function isAdLabelText(text) {
    const value = String(text || '').replace(/\s+/g, ' ').trim();
    if (!value || value.length > AD_LABEL_MAX_LENGTH) return false;
    return AD_LABEL_PATTERNS.some((pattern) => pattern.test(value));
  }

  function hasAdLabel(article) {
    if (!article || typeof document.createTreeWalker !== 'function') return false;
    const showText = typeof NodeFilter !== 'undefined' ? NodeFilter.SHOW_TEXT : 4;
    const walker = document.createTreeWalker(article, showText);
    let node;
    while ((node = walker.nextNode())) {
      const text = (node.nodeValue || '').trim();
      if (!text || text.length > AD_LABEL_MAX_LENGTH || !AD_LABEL_HINT_RE.test(text)) continue;
      if (!isAdLabelText(text)) continue;
      const element = node.parentElement;
      // 正文、作者名与站内链接里出现“广告 / Promoted”等词不算推广标签。
      if (!element || (element.closest && element.closest(AD_LABEL_IGNORE_SELECTOR))) continue;
      return true;
    }
    return false;
  }

  function isAdArticle(article) {
    if (!article || !article.querySelector) return false;
    const card = article.closest?.(REDESIGNED_POST_CARD);
    const promoted = getRedesignedPostLabel(card, '-promoted');
    if (promoted && isAdLabelText(promoted.textContent)) return true;
    const cell = (article.closest && article.closest('[data-testid="cellInnerDiv"]')) || article;
    // 特征1：广告展示追踪像素（只有推广帖才有；top/right/bottom/left-impression-pixel）。
    // 注意：视频帖也会用 placementTracking 包裹播放器，但不含 impression-pixel，故不能用 placementTracking 判定。
    if (cell.querySelector && cell.querySelector(AD_IMPRESSION_SELECTOR)) return true;
    // 特征2：推广标签。旧版是精确的“广告 / Promoted”，新版是“来自 X 的广告 / 已推广 / 推广人 X”等。
    return hasAdLabel(article);
  }

  function getVirtualAdRowInfo(row) {
    if (!row?.matches?.(AD_ARTICLE_ROW_SELECTOR) || row.style.position !== 'absolute') return null;
    const offset = /^translateY\((-?\d+(?:\.\d+)?)px\)$/.exec(row.style.transform);
    const index = Number(row.getAttribute('data-index'));
    if (!offset || !Number.isSafeInteger(index)) return null;
    return { row, index, top: Number(offset[1]), height: row.getBoundingClientRect().height, shift: 0 };
  }

  function setVirtualAdRowShift(row, shift) {
    if (shift) {
      const value = `${-shift}px`;
      if (row.style.getPropertyValue('--BetterX-ad-row-shift') !== value) row.style.setProperty('--BetterX-ad-row-shift', value);
      row.classList.add('BetterX-ad-row-shifted');
    } else if (row.classList.contains('BetterX-ad-row-shifted') || row.style.getPropertyValue('--BetterX-ad-row-shift')) {
      row.classList.remove('BetterX-ad-row-shifted');
      row.style.removeProperty('--BetterX-ad-row-shift');
    }
  }

  function clearVirtualAdList(list) {
    const tracker = virtualAdLists.get(list);
    if (!tracker) return;
    tracker.observer.disconnect();
    tracker.resizeObserver?.disconnect();
    if (tracker.frame !== null) cancelAnimationFrame(tracker.frame);
    for (const row of tracker.rows.keys()) setVirtualAdRowShift(row, 0);
    list.classList.remove('BetterX-ad-list-shortened');
    list.style.removeProperty('--BetterX-ad-list-height');
    virtualAdLists.delete(list);
  }

  function pruneVirtualAdLists() {
    for (const list of virtualAdLists.keys()) if (!list.isConnected) clearVirtualAdList(list);
  }

  function refreshVirtualAdList(list, tracker) {
    if (!state.settings.hideAds || !list.isConnected) { clearVirtualAdList(list); return; }
    const rows = [...list.children].map(getVirtualAdRowInfo).filter(Boolean).sort((a, b) => a.index - b.index);
    const nextRows = new Map(rows.map(info => [info.row, info]));
    let shift = 0;
    let hasAd = false;
    let anchor = null;
    for (let i = 0; i < rows.length; i++) {
      const info = rows[i];
      const previous = rows[i - 1];
      if (!previous || info.index !== previous.index + 1 || info.top < previous.top) shift = 0;
      else if (previous.row.classList.contains('BetterX-ad-collapsed')) {
        // X 可能仍使用广告折叠前的缓存高度。只补偿相邻已挂载行之间真实剩下的空白。
        shift += Math.max(0, info.top - previous.top - previous.height);
      }
      info.shift = shift;
      if (info.row.classList.contains('BetterX-ad-collapsed')) hasAd = true;
      else if (!anchor && window.scrollY > 0) {
        const rect = info.row.getBoundingClientRect();
        if (rect.top <= 0 && rect.bottom > 0) anchor = info;
      }
    }
    // X 自己完成重测量时，原生 translateY 会变小，补偿量随之归零。
    // 使用独立 CSS translate，不改写 React 持有的 transform 或虚拟行索引。
    for (const [row] of tracker.rows) {
      if (!nextRows.has(row)) {
        setVirtualAdRowShift(row, 0);
        tracker.resizeObserver?.unobserve(row);
      }
    }
    for (const info of rows) {
      setVirtualAdRowShift(info.row, info.shift);
      if (!tracker.rows.has(info.row)) tracker.resizeObserver?.observe(info.row);
    }
    const last = rows.at(-1);
    const nativeHeight = /^\d+(?:\.\d+)?px$/.test(list.style.height) ? parseFloat(list.style.height) : NaN;
    // 只有最后一个挂载行确实位于列表末端时才缩短容器，保留虚拟列表对未挂载行的空间。
    const endShift = last && Math.abs(last.top + last.height - nativeHeight) <= 2 ? last.shift : 0;
    if (endShift) {
      const height = `${Math.max(0, nativeHeight - endShift)}px`;
      if (list.style.getPropertyValue('--BetterX-ad-list-height') !== height) list.style.setProperty('--BetterX-ad-list-height', height);
      list.classList.add('BetterX-ad-list-shortened');
    } else if (list.classList.contains('BetterX-ad-list-shortened')) {
      list.classList.remove('BetterX-ad-list-shortened');
      list.style.removeProperty('--BetterX-ad-list-height');
    }
    if (anchor) {
      const old = tracker.rows.get(anchor.row);
      // 旧广告滑出渲染窗口时补偿会消失。保持当前顶端普通帖的位置，避免滚动跳动。
      // 原生偏移有变化时交给 X 自身处理滚动锚点，避免与虚拟列表重复校正。
      const oldShift = old?.index === anchor.index ? old.shift : 0;
      if ((!old || old.top === anchor.top) && Math.abs(oldShift - anchor.shift) > 1) {
        window.scrollBy(0, oldShift - anchor.shift);
      }
    }
    tracker.rows = nextRows;
    if (!hasAd) clearVirtualAdList(list);
  }

  function scheduleVirtualAdList(row) {
    const list = row?.parentElement;
    if (!list?.matches('ul') || !getVirtualAdRowInfo(row)) return;
    let tracker = virtualAdLists.get(list);
    if (!tracker) {
      tracker = { rows: new Map(), frame: null };
      const schedule = () => {
        if (virtualAdLists.get(list) !== tracker || tracker.frame !== null) return;
        tracker.frame = requestAnimationFrame(() => {
          tracker.frame = null;
          refreshVirtualAdList(list, tracker);
        });
      };
      tracker.schedule = schedule;
      tracker.observer = new MutationObserver(mutations => {
        if (mutations.some(mutation => mutation.target === list || mutation.target.parentElement === list)) schedule();
      });
      tracker.observer.observe(list, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'data-index'] });
      if (typeof ResizeObserver === 'function') tracker.resizeObserver = new ResizeObserver(schedule);
      virtualAdLists.set(list, tracker);
    }
    tracker.schedule();
  }

  // 新版虚拟列表会跳过 0 高度的行，优先保留可测量的 1px 让 X 自己重新计算偏移。
  function hideAdElement(article) {
    if (!article) return;
    const cell = article.closest?.('[data-testid="cellInnerDiv"]');
    const row = cell ? null : article.closest?.(AD_ARTICLE_ROW_SELECTOR);
    const container = cell || row || article.closest?.(REDESIGNED_POST_CARD) || article;
    hiddenAdArticleContainers.add(container);
    container.classList.add(row ? 'BetterX-ad-collapsed' : 'BetterX-ad-hidden');
    if (row) scheduleVirtualAdList(row);
  }

  function updateAdArticleVisibility(article) {
    if (!article?.classList) return false;
    if (isAdArticle(article)) {
      hideAdElement(article);
      return true;
    }
    // X 可复用帖子或其外壳。只清理此前由帖子过滤添加的标记。
    for (const container of [article, article.closest?.(REDESIGNED_POST_CARD), article.closest?.('[data-testid="cellInnerDiv"]'),
      article.closest?.(AD_ARTICLE_ROW_SELECTOR)]) {
      if (container && hiddenAdArticleContainers.delete(container)) {
        container.classList.remove('BetterX-ad-hidden', 'BetterX-ad-collapsed');
        if (container.matches?.(AD_ARTICLE_ROW_SELECTOR)) scheduleVirtualAdList(container);
      }
    }
    return false;
  }

  function hideStandaloneAdElement(element) {
    if (!element) return;
    const container = element.matches && element.matches(STANDALONE_AD_SELECTOR)
      ? element
      : (element.closest ? element.closest(STANDALONE_AD_SELECTOR) : null);
    if (container && container.classList) container.classList.add('BetterX-ad-hidden');
  }

  function getPromotedTrendTarget(link) {
    if (link.closest('article, [role="article"], [data-testid="tweet"], #BetterX-root')) return null;
    const redesigned = link.matches('[role="link"][data-href]');
    try {
      const url = new URL(link.getAttribute(redesigned ? 'data-href' : 'href'), location.origin);
      if (url.protocol !== 'https:' || url.port || !X_API_HOSTS.has(url.hostname)
          || url.searchParams.get('src') !== 'promoted_trend_click') return null;
      if (redesigned && (url.pathname !== '/search' || url.searchParams.get('vertical') !== 'trends'
          || !link.closest('section[aria-labelledby]') || !link.querySelector('[data-icon="icon-promoted-square-fill"]'))) return null;
    } catch { return null; }
    const trend = link.closest('[data-testid="trend"]');
    const region = link.closest('[data-testid="sidebarColumn"], [data-testid="trendList"], [data-testid="trends"]')
      || (/^\/explore(?:\/|$)/.test(location.pathname) ? link.closest('main, [data-testid="primaryColumn"]') : null);
    // 新版同一个 li 可包含多条趋势，只隐藏带推广标记的链接本身。
    const row = redesigned ? link : trend || link.closest('li, div[role="link"]');
    if (!row || (!redesigned && !trend && !region?.contains(row)) || row.querySelector('article, [role="article"], [data-testid="tweet"]')) return null;
    return row;
  }

  function sweepPromotedTrends(scope) {
    eachMatchingInScope(scope, PROMOTED_TREND_MARKED_SELECTOR, (row) => {
      const link = promotedTrendLinks.get(row);
      if (link && row.contains(link) && getPromotedTrendTarget(link) === row) return;
      promotedTrendLinks.delete(row);
      row.classList.remove('BetterX-ad-trend-hidden', 'BetterX-ad-trend-collapsed');
    });
    eachMatchingInScope(scope, PROMOTED_TREND_SELECTOR, (link) => {
      const row = getPromotedTrendTarget(link);
      if (!row) return;
      promotedTrendLinks.set(row, link);
      row.classList.add(row.matches(AD_ARTICLE_ROW_SELECTOR) ? 'BetterX-ad-trend-collapsed' : 'BetterX-ad-trend-hidden');
    });
  }

  function isPremiumUpsellSection(card, link) {
    return card && link?.closest('section') === card
      && !card.closest('article, [role="article"], [role="dialog"], #BetterX-root')
      && (PREMIUM_UPSELL_LABELS.has((card.querySelector('h1, h2, h3')?.textContent || '').trim())
        || PREMIUM_UPSELL_LABELS.has((link.textContent || '').trim()));
  }

  function hidePremiumUpsellElement(element) {
    if (!element || !element.closest) return;
    // 新版：侧栏卡片是 <section><h2>订阅 Premium</h2>…<a href="/i/premium_sign_up">订阅</a></section>，
    // 外层 aside 同时包含趋势列表，因此只能隐藏卡片本身。
    const aside = element.closest('aside[role="complementary"]');
    const signupLink = element.closest('a[href*="/i/premium_sign_up"]');
    const link = signupLink || aside?.querySelector('a[href*="/i/premium_sign_up"]');
    const card = link?.closest('section');
    if (isPremiumUpsellSection(card, link) && (!aside || aside.contains(card))) {
      card.classList.add('BetterX-ad-hidden');
      return;
    }

    if (aside) {
      const label = (aside.getAttribute('aria-label') || '').trim();
      if (!PREMIUM_UPSELL_LABELS.has(label)) return;

      // PC 端 aside 外还有一层带边框和留白的卡片容器；仅在它没有其他内容时一并隐藏。
      const wrapper = aside.parentElement && aside.parentElement.children.length === 1
        ? aside.parentElement
        : aside;
      wrapper.classList.add('BetterX-ad-hidden');
      return;
    }

    // 移动端只有一个“订阅”链接，没有 aside；动作文本校验可避免误伤普通 Premium 导航入口。
    const actionLabel = (signupLink && (signupLink.innerText || signupLink.textContent) || '').trim();
    if (!signupLink || !PREMIUM_UPSELL_ACTION_LABELS.has(actionLabel)) return;

    // 提供的移动端 DOM 中按钮外有三层独占包装；逐层确认没有兄弟元素后再隐藏，避免留下占位。
    let wrapper = signupLink;
    for (let depth = 0; depth < 3; depth++) {
      const parent = wrapper.parentElement;
      if (!parent || parent.children.length !== 1
          || parent.matches('body, main, header, nav, [role="navigation"]')) break;
      wrapper = parent;
    }
    wrapper.classList.add('BetterX-ad-hidden');
  }

  function eachMatchingInScope(scope, selector, callback) {
    if (!scope) return;
    const ancestor = scope.closest?.(selector);
    if (ancestor) callback(ancestor);
    if (scope.querySelectorAll) scope.querySelectorAll(selector).forEach(callback);
  }

  function dismissAiSubscriptionPromo(promo) {
    if (!promo.isConnected || promo.closest('article, #BetterX-root')) return;
    const header = promo.querySelector(':scope > [data-slot="xds-modal-header"]');
    const closeButton = header?.querySelector('button [data-icon="icon-close-md"]')?.closest('button');
    if (!closeButton || closeButton.disabled || closeButton.getAttribute('aria-disabled') === 'true') return;
    const attempt = aiSubscriptionPromoAttempts.get(closeButton);
    if (promo.closest('[hidden], [inert], [aria-hidden="true"], [data-state="closed"], [data-closed]')
        || !closeButton.getClientRects().length) {
      aiSubscriptionPromoAttempts.delete(closeButton);
      return;
    }
    if (attempt?.timer || attempt?.count >= 3) return;
    // 使用套餐、品牌和条款确认是 X AI 捆绑订阅弹窗，避免依赖语言或误关其他对话框。
    if (!header.querySelector('[data-icon="icon-logo-grok"]')
        || !promo.querySelector('.x-commerce-plan-picker button[data-sku-id]')
        || !promo.querySelector('a[href^="https://x.ai/legal/bundled-subscription-terms"]')) return;

    const next = { count: (attempt?.count || 0) + 1, timer: null };
    aiSubscriptionPromoAttempts.set(closeButton, next);
    // 通过 X 的按钮拆除遮罩和焦点锁。若页面尚未绑定点击事件，限次重试。
    next.timer = setTimeout(() => {
      if (aiSubscriptionPromoAttempts.get(closeButton) !== next) return;
      next.timer = null;
      if (!state.settings.hideAds) aiSubscriptionPromoAttempts.delete(closeButton);
      else dismissAiSubscriptionPromo(promo);
    }, 400);
    closeButton.click();
  }

  function sweepAiSubscriptionPromos(root) {
    if (state.settings.hideAds) eachMatchingInScope(root, AI_SUBSCRIPTION_PROMO_SELECTOR, dismissAiSubscriptionPromo);
  }

  function sweepStandaloneAds(root) {
    if (!state.settings.hideAds) return;
    const scope = root && root.querySelectorAll ? root : document;
    eachMatchingInScope(scope, STANDALONE_AD_SELECTOR, hideStandaloneAdElement);
    sweepPromotedTrends(scope);
    eachMatchingInScope(scope, PREMIUM_UPSELL_SELECTOR, hidePremiumUpsellElement);
    sweepAiSubscriptionPromos(scope);
  }

  function sweepAds(root) {
    if (!state.settings.hideAds) return;
    getArticlesFromScope(root).forEach(updateAdArticleVisibility);
    sweepStandaloneAds(root);
  }

  function unhideAds() {
    aiSubscriptionPromoAttempts = new WeakMap();
    for (const list of virtualAdLists.keys()) clearVirtualAdList(list);
    document.querySelectorAll('.BetterX-ad-hidden, .BetterX-ad-collapsed, ' + PROMOTED_TREND_MARKED_SELECTOR)
      .forEach((el) => el.classList.remove(
        'BetterX-ad-hidden', 'BetterX-ad-collapsed', 'BetterX-ad-trend-hidden', 'BetterX-ad-trend-collapsed',
      ));
  }

  function applyAdHiding() {
    document.documentElement?.classList?.toggle('BetterX-hide-ads', Boolean(state.settings.hideAds));
    if (state.settings.hideAds) sweepAds();
    else unhideAds();
  }

  // ── 网络层广告过滤 ────────────────────────────────────────────────
  // X 新版时间线先 fetch GraphQL，再渲染虚拟列表。直接删除响应里的推广入口，
  // X 就不会为广告预留高度，避免“隐藏后留下大块空白”。DOM 层继续作为 SSR/缓存/兼容模式兜底。
  function isPromotedTimelineItemContent(content) {
    return Boolean(content?.promotedMetadata || content?.promoted_metadata);
  }

  function stripPromotedItems(items) {
    if (!Array.isArray(items)) return items;
    const kept = items.filter((item) => !isPromotedTimelineItemContent(item?.item?.itemContent)
      && !isPromotedTimelineItemContent(item?.item?.content)
      && !isPromotedTimelineItemContent(item?.itemContent)
      && !isPromotedTimelineItemContent(item?.content));
    return kept.length === items.length ? items : kept;
  }

  function stripPromotedFromTimelinePayload(payload) {
    let changed = false;
    const keepEntry = (entry) => {
      const content = entry?.content;
      if (isPromotedTimelineItemContent(content?.itemContent) || isPromotedTimelineItemContent(content?.content)) {
        changed = true;
        return false;
      }
      const items = stripPromotedItems(content?.items);
      if (items === content?.items) return true;
      changed = true;
      content.items = items;
      // 有 ID 的模块可能在本次或后续响应中收到普通追加项，保留其定位目标。
      return items.length > 0 || Boolean(entry.entryId || entry.entry_id);
    };
    const visit = (node) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) { node.forEach(visit); return; }
      if (Array.isArray(node.instructions)) {
        const kept = [];
        for (const instruction of node.instructions) {
          if (!instruction || typeof instruction !== 'object') { kept.push(instruction); continue; }
          if (Array.isArray(instruction.entries)) {
            const entries = instruction.entries.filter(keepEntry);
            if (entries.length !== instruction.entries.length) instruction.entries = entries;
          }
          const moduleItems = stripPromotedItems(instruction.moduleItems);
          if (moduleItems !== instruction.moduleItems) {
            instruction.moduleItems = moduleItems;
            changed = true;
          }
          if (!instruction.entry || keepEntry(instruction.entry)) kept.push(instruction);
        }
        if (kept.length !== node.instructions.length) node.instructions = kept;
      }
      for (const key of Object.keys(node)) {
        if (key === 'instructions') continue;
        visit(node[key]);
      }
    };
    visit(payload);
    return changed;
  }

  function getNflEntryContainer(element) {
    if (!element) return null;
    const marker = element.matches && element.matches(NFL_SCORES_SELECTOR)
      ? element
      : (element.closest ? element.closest(NFL_SCORES_SELECTOR) : null);
    if (!marker) return null;
    // nfl_scores_sidebar 是卡片内的追踪层；其父节点才包含标题、球队和比赛入口。
    const container = marker.parentElement;
    return container && !container.matches('body, main, [data-testid="sidebarColumn"]')
      ? container
      : marker;
  }

  function hideNflEntryElement(element) {
    const container = getNflEntryContainer(element);
    if (container && container.classList) container.classList.add('BetterX-nfl-hidden');
  }

  function sweepNflEntries(root = document) {
    if (!state.settings.hideNfl) return;
    const scope = root && root.querySelectorAll ? root : document;
    if (scope.matches && scope.matches(NFL_SCORES_SELECTOR)) hideNflEntryElement(scope);
    if (scope.closest) hideNflEntryElement(scope.closest(NFL_SCORES_SELECTOR));
    scope.querySelectorAll(NFL_SCORES_SELECTOR).forEach(hideNflEntryElement);
  }

  function unhideNflEntries() {
    document.querySelectorAll('.BetterX-nfl-hidden')
      .forEach((element) => element.classList.remove('BetterX-nfl-hidden'));
  }

  function applyNflHiding() {
    if (state.settings.hideNfl) sweepNflEntries();
    else unhideNflEntries();
  }
  // ── 界面简化与宽屏 ─────────────────────────────────────────────────
  // 参考 X/Twitter Clean-up & Wide Layout Display；改用可逆 CSS 和现有批处理观察器，
  // 不复制其无防抖的全页 MutationObserver，也不写入不可恢复的内联宽度。
  const LAYOUT_EXCLUDED_PATHS = ['/messages', '/settings'];
  const LAYOUT_NAV_LABELS = new Set([
    '书签', '書籤', 'Bookmarks', 'ブックマーク', '북마크',
    '工作机会', '工作機會', 'Careers', '求人', '채용 정보',
    '创作者工作室', '創作者工作室', 'Creator Studio', 'クリエイタースタジオ', '크리에이터 스튜디오',
    '社区', '社群', 'Communities', 'コミュニティ', '커뮤니티',
    '商业', '商業', 'Business', 'ビジネス', '비즈니스',
    'Premium', 'プレミアム', '认证组织', '認證組織', 'Verified Orgs', '認証済み組織', '인증된 조직',
    '营利', '營利', 'Monetization', '収益化', '수익 창출', '广告', '廣告', 'Ads', '広告', '광고',
  ]);
  const LAYOUT_SUBSCRIBE_LABELS = new Set([
    '订阅 Premium', '訂閱 Premium', 'Subscribe to Premium', 'プレミアムにサブスクライブ', 'Premium 구독하기',
  ]);
  const LAYOUT_FOOTER_LABELS = new Set(['页脚', '頁尾', 'Footer', 'フッター', '바닥글']);
  const LAYOUT_PREMIUM_SECTION = 'section:has(a[href*="/i/premium_sign_up"])';
  const LAYOUT_REDESIGNED_MAIN_NAV = 'nav:has(> a[href="/home"]):has(> a[href="/explore"], > a[href="/notifications"])';
  const LAYOUT_REDESIGNED_DOCK = '[data-slot="xds-dock-window"]:has(> [data-slot="xds-dock-launcher"] :is('
    + '[data-icon="icon-logo-grok"], [data-icon="icon-chat"]),'
    + ' > [data-slot="xds-dock-panel"]:is([aria-label="Grok" i], [aria-label="聊天"], [aria-label="Chat" i],'
    + ' [aria-label="チャット"], [aria-label="채팅"]))';
  const LAYOUT_STRUCTURE_SELECTOR = 'main, header[role="banner"], [data-testid="primaryColumn"], '
    + '[data-app-frame], [data-app-frame-nav], [data-app-frame] > div > div > aside';
  const LAYOUT_STRUCTURE_CLASSES = [
    'BetterX-layout-primary', 'BetterX-layout-row', 'BetterX-layout-main',
    'BetterX-layout-shell', 'BetterX-layout-left-width-target',
    'BetterX-layout-navigation', 'BetterX-layout-sidebar',
    'BetterX-layout-app-frame', 'BetterX-layout-app-row',
  ];
  const LAYOUT_DOM_CLASSES = [
    'BetterX-layout-clean-hidden', ...LAYOUT_STRUCTURE_CLASSES,
  ];

  function layoutEnhancementsActive() {
    return !!state.settings.layoutEnabled
      && !LAYOUT_EXCLUDED_PATHS.some((path) => location.pathname.startsWith(path));
  }

  function ensureLayoutStyle() {
    let style = state.layoutStyleEl;
    if (!style || !style.isConnected) {
      style = document.getElementById('BetterX-layout-style') || document.createElement('style');
      style.id = 'BetterX-layout-style';
      if (!style.isConnected) (document.head || document.documentElement).appendChild(style);
      state.layoutStyleEl = style;
    }
    return style;
  }

  function clearLayoutClasses(classes) {
    const selector = classes.map((className) => `.${className}`).join(', ');
    document.querySelectorAll(selector).forEach((el) => el.classList.remove(...classes));
  }

  function clearLayoutDomClasses() { clearLayoutClasses(LAYOUT_DOM_CLASSES); }
  function clearLayoutStructureClasses() { clearLayoutClasses(LAYOUT_STRUCTURE_CLASSES); }

  let lastLayoutPrimary = null;

  function getRedesignedLayoutElements() {
    for (const frame of document.querySelectorAll('[data-app-frame]')) {
      const navigation = frame.querySelector(':scope > div > [data-app-frame-nav]');
      const outerRow = navigation?.parentElement;
      const main = outerRow?.querySelector(':scope > div > main');
      if (!main || !main.getClientRects().length || !navigation.querySelector(LAYOUT_REDESIGNED_MAIN_NAV)) continue;
      const row = main.parentElement;
      const sidebar = row.querySelector(':scope > aside');
      const timelineWidthTarget = main.querySelector('[class~="max-w-[var(--x-timeline-max-width,600px)]"]') || main;
      return { frame, outerRow, main, primary: main, row, sidebar, navigation,
        leftWidthTarget: navigation, timelineWidthTarget };
    }
    return null;
  }

  function getLayoutElements() {
    const redesigned = getRedesignedLayoutElements();
    if (redesigned) {
      lastLayoutPrimary = redesigned.primary;
      return redesigned;
    }
    const primaryCandidates = [...document.querySelectorAll('main [data-testid="primaryColumn"]')];
    const legacyPrimary = primaryCandidates.find((el) => {
      const rect = el.getBoundingClientRect();
      const css = getComputedStyle(el);
      return rect.width > 0 && rect.height > 0 && css.display !== 'none' && css.visibility !== 'hidden';
    }) || primaryCandidates[0] || null;
    // 新版时间线以 main 为主栏，右栏是同一布局行下的 aside。
    const redesignedMain = !legacyPrimary && [...document.querySelectorAll('main:has(' + REDESIGNED_POST_CARD + ')')]
      .find(el => el.getClientRects().length && !el.closest('aside, [role="dialog"], #layers, #BetterX-root'));
    const primary = legacyPrimary || redesignedMain || null;
    const main = primary ? primary.closest('main') : [...document.querySelectorAll('main[role="main"]')].find((el) => {
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && getComputedStyle(el).display !== 'none';
    }) || null;
    const row = primary ? primary.parentElement : null;
    const sidebar = row && [...row.children].find(child => child !== primary &&
      (child.matches('aside, [role="complementary"], [data-testid="sidebarColumn"]') ||
        child.querySelector('[data-testid="sidebarColumn"]')));
    const navigation = redesignedMain && [...document.querySelectorAll('nav')]
      .find(nav => !nav.closest('main, aside, [role="dialog"], #layers, #BetterX-root')
        && nav.querySelector('a[href="/home"]')
        && nav.querySelector('a[href="/notifications"], a[href="/explore"]'));
    // X 当前结构中，真正随导航栏改变宽度的是 header 下第二层 div。
    const leftWidthTarget = document.querySelector('header[role="banner"] > div > div')
      || document.querySelector('header[role="banner"] > div:first-child') || navigation;
    lastLayoutPrimary = primary;
    return { primary, main, row, leftWidthTarget, sidebar, navigation };
  }

  function layoutRootAddsFirstRedesignedPost(root) {
    return !lastLayoutPrimary?.isConnected
      && Boolean(root.closest?.(REDESIGNED_POST_CARD) || root.querySelector?.(REDESIGNED_POST_CARD));
  }

  function updateDetectedLayoutWidthInputs() {
    if (state.settings.layoutAutoWidth === false) return;
    if (state.timelineWidthEl && document.activeElement !== state.timelineWidthEl && state.detectedTimelineWidth) {
      state.timelineWidthEl.value = String(state.detectedTimelineWidth);
    }
    if (state.leftbarWidthEl && document.activeElement !== state.leftbarWidthEl && state.detectedLeftbarWidth) {
      state.leftbarWidthEl.value = String(state.detectedLeftbarWidth);
    }
    if (state.rightbarWidthEl && document.activeElement !== state.rightbarWidthEl) {
      state.rightbarWidthEl.value = String(state.detectedRightbarWidth);
    }
  }

  function readRedesignedLayoutWidths(elements) {
    // 只在同步测量期间解除自己的网格约束，读取 X 原生布局后立即恢复。
    const frame = elements.frame;
    const modified = frame.classList.contains('BetterX-layout-app-frame');
    if (modified) frame.classList.remove('BetterX-layout-app-frame');
    try {
      return {
        timeline: Math.round(elements.timelineWidthTarget.getBoundingClientRect().width),
        left: Math.round(elements.navigation.getBoundingClientRect().width),
        right: Math.round(elements.sidebar?.getBoundingClientRect().width || 0),
      };
    } finally {
      if (modified) frame.classList.add('BetterX-layout-app-frame');
    }
  }

  let layoutWidthObserver = null;
  let observedLayoutWidths = new Map();
  const refreshObservedLayoutWidths = debounce(() => {
    if (observedLayoutWidths.size && layoutEnhancementsActive() && state.settings.layoutAutoWidth !== false) applyLayoutEnhancements();
  }, 150);

  function observeRedesignedLayoutWidths(elements) {
    if (typeof ResizeObserver !== 'function') return;
    const targets = elements?.frame && state.settings.layoutAutoWidth !== false
      ? [elements.frame, elements.primary, elements.timelineWidthTarget, elements.navigation] : [];
    const unique = [...new Set(targets)];
    if (unique.length === observedLayoutWidths.size && unique.every(node => observedLayoutWidths.has(node))) return;
    layoutWidthObserver?.disconnect();
    observedLayoutWidths = new Map(unique.map(node => [node, Math.round(node.getBoundingClientRect().width)]));
    if (!unique.length) return;
    layoutWidthObserver ||= new ResizeObserver(() => {
      let changed = false;
      for (const [node, previous] of observedLayoutWidths) {
        const width = Math.round(node.getBoundingClientRect().width);
        if (width !== previous) changed = true;
        observedLayoutWidths.set(node, width);
      }
      if (changed) refreshObservedLayoutWidths();
    });
    unique.forEach(node => layoutWidthObserver.observe(node));
  }

  function detectNativeLayoutWidths(elements) {
    const { primary, leftWidthTarget } = elements;
    // 结构类已经生效时保留首次读到的原生值，避免把“填满后”的宽度误认为原生宽度。
    if (primary && !primary.classList.contains('BetterX-layout-primary')) {
      const width = Math.round(primary.getBoundingClientRect().width);
      if (width >= 300 && width <= 3000) state.detectedTimelineWidth = width;
    }
    if (leftWidthTarget && !leftWidthTarget.classList.contains('BetterX-layout-left-width-target')) {
      const width = Math.round(leftWidthTarget.getBoundingClientRect().width);
      if (width >= 50 && width <= 600) state.detectedLeftbarWidth = width;
    }
    if (elements.sidebar && !elements.sidebar.classList.contains('BetterX-layout-sidebar')) {
      state.detectedRightbarWidth = Math.round(elements.sidebar.getBoundingClientRect().width);
    }
    updateDetectedLayoutWidthInputs();
  }

  function bindLayoutStructureClasses(elements, needsStructure, expandCenter, manualWidth) {
    clearLayoutStructureClasses();
    if (!needsStructure) return;
    const { primary, main, row, leftWidthTarget, sidebar, navigation, frame, outerRow } = elements;
    if (frame) {
      frame.classList.add('BetterX-layout-app-frame');
      outerRow.classList.add('BetterX-layout-app-row');
      primary.classList.add('BetterX-layout-primary');
      row.classList.add('BetterX-layout-row');
      navigation.classList.add('BetterX-layout-navigation');
      if (sidebar) sidebar.classList.add('BetterX-layout-sidebar');
      return;
    }
    if (primary) primary.classList.add('BetterX-layout-primary');
    if (row) row.classList.add('BetterX-layout-row');
    if (main) main.classList.add('BetterX-layout-main');
    if (sidebar) sidebar.classList.add('BetterX-layout-sidebar');
    if (navigation) navigation.classList.add('BetterX-layout-navigation');
    if (manualWidth && leftWidthTarget) leftWidthTarget.classList.add('BetterX-layout-left-width-target');
    if (expandCenter && main) {
      // 隐藏任意侧栏后，从主列同级行一直贯通到 #react-root，释放剩余空间的宽度限制。
      let ancestor = row ? row.parentElement : main.parentElement;
      while (ancestor && ancestor !== document.body) {
        if (ancestor !== main) ancestor.classList.add('BetterX-layout-shell');
        if (ancestor.id === 'react-root') break;
        ancestor = ancestor.parentElement;
      }
    }
  }

  function buildLayoutCss(options) {
    const {
      autoWidth, timelineWidth, leftbarWidth, rightbarWidth, effectiveLeftbarWidth,
      hideLeftbar, hideSidebar, expandCenter,
    } = options;
    const rules = [
      '.BetterX-layout-clean-hidden { display: none !important; }',
    ];

    if (state.settings.layoutCleanNavigation !== false) {
      rules.push(`
        ${LAYOUT_REDESIGNED_MAIN_NAV} > a:is([href="/i/jf/creators/studio"], [href^="/i/jf/creators/studio?"],
          [href="/i/premium_sign_up"], [href^="/i/premium_sign_up?"]):not([role="tab"]) {
          display: none !important;
        }
      `);
    }

    if (options.redesignedWidths) {
      if (expandCenter || !autoWidth) rules.push(buildRedesignedLayoutCss(options));
    } else {
      if (hideLeftbar) rules.push('header[role="banner"], .BetterX-layout-navigation { display: none !important; }');
      if (hideSidebar) rules.push('[data-testid="sidebarColumn"], .BetterX-layout-sidebar { display: none !important; }');
      else if (!autoWidth && rightbarWidth) {
        rules.push(`
          .BetterX-layout-sidebar {
            box-sizing: border-box !important; width: ${rightbarWidth}px !important;
            max-width: ${rightbarWidth}px !important; min-width: 0 !important; flex: 0 0 ${rightbarWidth}px !important;
          }
          .BetterX-layout-sidebar [data-testid="sidebarColumn"] { width: 100% !important; max-width: none !important; min-width: 0 !important; }
        `);
      }

      // X 新版布局中只改 header 内层 div 不一定会释放左栏占位；手动模式同时约束外层 header。
      if (!autoWidth && !hideLeftbar) {
        rules.push(`
          header[role="banner"], .BetterX-layout-navigation {
            box-sizing: border-box !important;
            width: ${leftbarWidth}px !important;
            min-width: ${leftbarWidth}px !important;
            max-width: ${leftbarWidth}px !important;
            flex: 0 0 ${leftbarWidth}px !important;
          }
          header[role="banner"] > div,
          header[role="banner"] > div > div,
          .BetterX-layout-left-width-target {
            box-sizing: border-box !important;
            width: ${leftbarWidth}px !important;
            min-width: 0 !important;
            max-width: ${leftbarWidth}px !important;
          }
        `);
        if (leftbarWidth <= 120) {
          rules.push(`
            /* 窄左栏进入仅图标模式，避免 X 的文字标签撑回原宽度。 */
            header[role="banner"] nav[role="navigation"] a[role="link"] div[dir="ltr"],
            header[role="banner"] nav[role="navigation"] [data-testid="AppTabBar_More_Menu"] div[dir="ltr"],
            header[role="banner"] [data-testid="SideNav_AccountSwitcher_Button"] div[dir="ltr"],
            header[role="banner"] [data-testid="SideNav_NewTweet_Button"] span {
              display: none !important;
            }
            header[role="banner"] nav[role="navigation"] a[role="link"],
            header[role="banner"] nav[role="navigation"] [data-testid="AppTabBar_More_Menu"],
            header[role="banner"] [data-testid="SideNav_AccountSwitcher_Button"],
            header[role="banner"] [data-testid="SideNav_NewTweet_Button"] {
              box-sizing: border-box !important;
              max-width: ${Math.max(44, leftbarWidth)}px !important;
            }
          `);
        }
      }

      if (expandCenter) {
        rules.push(`
          .BetterX-layout-shell {
            width: 100% !important; max-width: none !important; min-width: 0 !important;
            margin-inline: 0 !important;
          }
          .BetterX-layout-main {
            width: 100% !important; max-width: none !important; min-width: 0 !important;
            flex: 1 1 0% !important; margin-inline: auto !important;
          }
          .BetterX-layout-row {
            width: 100% !important; max-width: none !important; min-width: 0 !important;
            margin-inline: auto !important;
          }
          .BetterX-layout-primary {
            width: auto !important; max-width: none !important; min-width: 0 !important;
            flex: 1 1 0% !important; margin-inline: 0 !important;
          }
          .BetterX-layout-primary > div,
          .BetterX-layout-primary > div > div,
          .BetterX-layout-primary .r-1ye8kvj,
          .BetterX-layout-primary [data-testid="cellInnerDiv"],
          .BetterX-layout-primary [data-testid="cellInnerDiv"] > div,
          .BetterX-layout-primary [data-testid="cellInnerDiv"] article,
          .BetterX-layout-primary [data-testid="cellInnerDiv"] article > div {
            box-sizing: border-box !important;
            width: 100% !important; max-width: none !important; min-width: 0 !important;
            margin-inline: 0 !important;
          }
        `);
        if (hideSidebar && !hideLeftbar) {
          rules.push(`
            /* 右栏消失后让“左栏 + 主列”从视口左边开始，避免外层居中布局留下大块空白。 */
            .BetterX-layout-shell {
              justify-content: flex-start !important;
              align-items: flex-start !important;
            }
            header[role="banner"], .BetterX-layout-navigation {
              box-sizing: border-box !important;
              width: ${effectiveLeftbarWidth}px !important;
              min-width: ${effectiveLeftbarWidth}px !important;
              max-width: ${effectiveLeftbarWidth}px !important;
              flex: 0 0 ${effectiveLeftbarWidth}px !important;
            }
          `);
        }
      } else if (!autoWidth) {
        rules.push(`
          .BetterX-layout-main { max-width: none !important; min-width: 0 !important; flex: 1 1 auto !important; }
          .BetterX-layout-row { width: max-content !important; max-width: none !important; margin-inline: auto !important; }
          .BetterX-layout-primary {
            width: ${timelineWidth}px !important; max-width: none !important;
            flex: 0 0 ${timelineWidth}px !important; margin-inline: auto !important;
          }
          .BetterX-layout-left-width-target { width: ${leftbarWidth}px !important; }
        `);
      }
    }

    if (state.settings.layoutHideMessageGrok !== false) {
      rules.push(`
        ${LAYOUT_REDESIGNED_DOCK} { display: none !important; }
        [data-testid="chat-drawer-root"], [data-testid="GrokDrawer"] {
          opacity: 0 !important; pointer-events: none !important;
          transform: translate(200px, 200px) !important;
        }
      `);
    }
    return rules.join('\n');
  }

  function buildRedesignedLayoutCss(options) {
    const { autoWidth, timelineWidth, leftbarWidth, rightbarWidth, hideLeftbar, hideSidebar, expandCenter, redesignedWidths } = options;
    const visibleLeft = !hideLeftbar && redesignedWidths.left > 0;
    const visibleRight = !hideSidebar && redesignedWidths.right > 0;
    const occupiedLeft = visibleLeft ? (autoWidth ? redesignedWidths.left : leftbarWidth) : 0;
    const occupiedRight = visibleRight ? (autoWidth || !rightbarWidth ? redesignedWidths.right : rightbarWidth) : 0;
    const frameLimit = expandCenter ? 'none'
      : 'calc(' + (occupiedLeft + timelineWidth + occupiedRight) + 'px + var(--safe-area-start, 0px) + var(--safe-area-end, 0px))';
    const prefix = '.BetterX-layout-app-frame';
    const centerTrack = expandCenter ? 'minmax(0, 1fr)' : 'minmax(0, ' + timelineWidth + 'px)';
    const rightTrack = visibleRight ? ' minmax(0, ' + occupiedRight + 'px)' : '';
    const rules = [`
      ${prefix} { width: 100% !important; max-width: ${frameLimit} !important; }
      ${prefix} > .BetterX-layout-app-row {
        grid-template-columns: ${hideLeftbar ? 'minmax(0, 1fr)' : 'auto minmax(0, 1fr)'} !important;
      }
      ${prefix} > .BetterX-layout-app-row > .BetterX-layout-row {
        grid-column: ${hideLeftbar ? 1 : 2} !important;
        grid-template-columns: ${centerTrack}${rightTrack} !important;
        min-width: 0 !important;
      }
      ${prefix} .BetterX-layout-primary {
        grid-column: 1 !important; width: 100% !important; min-width: 0 !important;
        max-width: ${expandCenter ? 'none' : timelineWidth + 'px'} !important;
        --x-timeline-max-width: 100% !important;
      }
      ${prefix} .BetterX-layout-sidebar { grid-column: 2 !important; min-width: 0 !important; }
    `];
    if (hideLeftbar) rules.push(prefix + ' .BetterX-layout-navigation { display: none !important; }');
    else if (!autoWidth) rules.push(`
      ${prefix} .BetterX-layout-navigation { width: ${leftbarWidth}px !important; min-width: 0 !important; }
      ${prefix} .BetterX-layout-navigation > div {
        width: 100% !important; --x-sidebar-expanded: ${leftbarWidth <= 120 ? 0 : 1} !important;
      }
    `);
    if (hideSidebar) rules.push(prefix + ' .BetterX-layout-sidebar { display: none !important; }');
    else if (!autoWidth && rightbarWidth) rules.push(prefix + ' .BetterX-layout-sidebar { width: 100% !important; max-width: none !important; }');
    return rules.join('\n');
  }

  function getLayoutScopeElements(root, selector) {
    const scope = root && root.querySelectorAll ? root : document;
    const elements = new Set(scope.querySelectorAll(selector));
    if (scope.matches && scope.matches(selector)) elements.add(scope);
    const ancestor = scope.closest && scope.closest(selector);
    if (ancestor) elements.add(ancestor);
    return elements;
  }

  function layoutRootAffectsStructure(root) {
    return !!(root && ((root.matches && root.matches(LAYOUT_STRUCTURE_SELECTOR))
      || (root.querySelector && root.querySelector(LAYOUT_STRUCTURE_SELECTOR))));
  }

  function applyLayoutDomCleanup(root = document) {
    getLayoutScopeElements(root, '.BetterX-layout-clean-hidden')
      .forEach((el) => el.classList.remove('BetterX-layout-clean-hidden'));
    if (state.settings.layoutCleanNavigation !== false) {
      getLayoutScopeElements(root, 'nav[role="navigation"] div[dir="ltr"]').forEach((item) => {
        const label = (item.textContent || '').trim();
        if (!LAYOUT_NAV_LABELS.has(label)) return;
        const target = item.closest('a, div[role="link"]');
        // 历史页的书签页签与主导航同名。页面内的页签继续交由 X 管理。
        if (target && !target.closest('[role="tab"], [role="tablist"]')) target.classList.add('BetterX-layout-clean-hidden');
      });
      getLayoutScopeElements(root, '[data-testid="super-upsell-UpsellCardRenderProperties"]')
        .forEach((el) => el.classList.add('BetterX-layout-clean-hidden'));
      getLayoutScopeElements(root, LAYOUT_PREMIUM_SECTION).forEach((card) => {
        const link = card.querySelector('a[href*="/i/premium_sign_up"]');
        if (isPremiumUpsellSection(card, link)) card.classList.add('BetterX-layout-clean-hidden');
      });
      getLayoutScopeElements(root, '[aria-label]').forEach((element) => {
        const label = (element.getAttribute('aria-label') || '').trim();
        if (LAYOUT_SUBSCRIBE_LABELS.has(label)
            || (element.matches('nav') && LAYOUT_FOOTER_LABELS.has(label)
              && !element.closest('article, [role="article"], #BetterX-root'))) {
          element.classList.add('BetterX-layout-clean-hidden');
        }
      });
    }
  }

  // 两侧分割线只在 PC 端相邻的栏目之间出现，拖动期间预览，结束时才保存。
  const layoutResizeHandles = new Map();
  let layoutResizeElements = null;
  let layoutResizeDrag = null;
  let layoutResizePositionFrame = null;
  let layoutResizeListenersInstalled = false;

  function layoutResizeAllowed() {
    return layoutEnhancementsActive() && state.settings.layoutDragResize && !isMobileBadgeViewport()
      && !state.settings.layoutFillCenter && !/\/status\/\d+\/(?:photo|video)(?:\/|$)/.test(location.pathname);
  }

  function layoutResizeDragValid(drag) {
    return layoutResizeAllowed() && drag.url === location.href && drag.viewportWidth === window.innerWidth
      && drag.settings === state.settings && drag.elements.primary.isConnected && drag.sideElement.isConnected;
  }

  function getLayoutResizeMetrics(elements) {
    const primary = elements?.primary;
    if (!primary?.isConnected) return null;
    const center = primary.getBoundingClientRect();
    if (center.width <= 0 || center.height <= 0) return null;
    const sides = {};
    const widths = { center: Math.round(center.width), left: 0, right: 0 };
    for (const edge of ['left', 'right']) {
      if (edge === 'left' ? state.settings.layoutHideLeftbar : state.settings.layoutHideSidebar) continue;
      const element = edge === 'left' ? elements.navigation || elements.leftWidthTarget : elements.sidebar;
      if (!element?.isConnected) continue;
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      // 栏目可能因 RTL 布局而镜像，依据实际位置确定拖动方向。
      const direction = rect.right <= center.left + 4 ? 1 : rect.left >= center.right - 4 ? -1 : 0;
      if (!direction) continue;
      widths[edge] = Math.round(rect.width);
      sides[edge] = { element, direction, x: direction > 0 ? center.left : center.right };
    }
    return { center, sides, widths };
  }

  function getLayoutResizeRange(widths, edge) {
    const size = widths[edge];
    const total = size + widths.center;
    const minSidebar = edge === 'left' ? 72 : 200;
    const maxSidebar = edge === 'left' ? 500 : 1200;
    return {
      min: Math.max(Math.min(size, minSidebar), total - Math.max(3000, widths.center)),
      max: Math.min(Math.max(size, maxSidebar), total - Math.min(320, widths.center)),
    };
  }

  function resizeLayoutWidths(widths, edge, delta) {
    const range = getLayoutResizeRange(widths, edge);
    const size = Math.max(range.min, Math.min(range.max, Math.round(widths[edge] + delta)));
    return { ...widths, [edge]: size, center: widths.center + widths[edge] - size };
  }

  function positionLayoutResizeHandles() {
    const metrics = layoutResizeAllowed() && getLayoutResizeMetrics(layoutResizeElements);
    for (const [edge, handle] of layoutResizeHandles) {
      const side = metrics && metrics.sides[edge];
      const top = metrics ? Math.max(0, metrics.center.top) : 0;
      const bottom = metrics ? Math.min(window.innerHeight, metrics.center.bottom) : 0;
      handle.hidden = !side || bottom <= top;
      if (handle.hidden) continue;
      handle.style.left = side.x + 'px';
      handle.style.top = top + 'px';
      handle.style.height = (bottom - top) + 'px';
      const { min, max } = getLayoutResizeRange(metrics.widths, edge);
      handle.setAttribute('aria-valuemin', String(min));
      handle.setAttribute('aria-valuemax', String(max));
      handle.setAttribute('aria-valuenow', String(metrics.widths[edge]));
    }
  }

  function saveLayoutResizeWidths(widths) {
    // 隐藏的栏位保留原先的设置；填满状态下中栏的宽度由剩余空间决定。
    const expanded = state.settings.layoutHideLeftbar || state.settings.layoutHideSidebar;
    setSettingsPartial({
      layoutAutoWidth: false,
      leftbarWidth: widths.left || state.settings.leftbarWidth,
      timelineWidth: expanded ? state.settings.timelineWidth : widths.center,
      rightbarWidth: widths.right || state.settings.rightbarWidth,
    });
  }

  function previewLayoutResize(drag) {
    if (!layoutResizeDragValid(drag)) { finishLayoutResize(false); return; }
    const widths = drag.next;
    const hideLeftbar = state.settings.layoutHideLeftbar;
    const hideSidebar = state.settings.layoutHideSidebar;
    const expandCenter = hideLeftbar || hideSidebar;
    if (!drag.previewed) {
      bindLayoutStructureClasses(drag.elements, true, expandCenter, true);
      drag.previewed = true;
    }
    const css = buildLayoutCss({
      autoWidth: false, timelineWidth: widths.center, leftbarWidth: widths.left,
      rightbarWidth: widths.right, effectiveLeftbarWidth: widths.left,
      hideLeftbar, hideSidebar, expandCenter,
      redesignedWidths: drag.elements.frame ? {
        timeline: widths.center, left: widths.left, right: widths.right,
      } : null,
    });
    const style = ensureLayoutStyle();
    if (style.textContent !== css) style.textContent = css;
    positionLayoutResizeHandles();
  }

  function finishLayoutResize(commit, refresh = true) {
    const drag = layoutResizeDrag;
    if (!drag) return;
    layoutResizeDrag = null;
    if (drag.frame !== null) cancelAnimationFrame(drag.frame);
    drag.handle.removeAttribute('data-dragging');
    document.documentElement.classList.remove('BetterX-layout-resizing');
    try { drag.handle.releasePointerCapture(drag.pointerId); } catch (err) {}
    if (commit && layoutResizeDragValid(drag) && drag.next[drag.edge] !== drag.widths[drag.edge]) {
      saveLayoutResizeWidths(drag.next);
    } else if (refresh && drag.previewed) applyLayoutEnhancements();
  }

  function syncLayoutResizeHandles(elements) {
    layoutResizeElements = layoutResizeAllowed() && elements?.primary ? elements : null;
    if (!layoutResizeElements) {
      for (const handle of layoutResizeHandles.values()) handle.remove();
      layoutResizeHandles.clear();
      return;
    }
    if (!layoutResizeListenersInstalled) {
      layoutResizeListenersInstalled = true;
      window.addEventListener('scroll', () => {
        if (!layoutResizeElements || layoutResizePositionFrame !== null) return;
        layoutResizePositionFrame = requestAnimationFrame(() => {
          layoutResizePositionFrame = null;
          positionLayoutResizeHandles();
        });
      }, { capture: true, passive: true });
      window.addEventListener('resize', () => finishLayoutResize(false));
      window.addEventListener('blur', () => finishLayoutResize(false));
      window.addEventListener('keydown', event => {
        if (layoutResizeDrag && event.key === 'Escape') {
          event.preventDefault();
          finishLayoutResize(false);
        }
      }, true);
    }
    for (const edge of ['left', 'right']) {
      if (layoutResizeHandles.has(edge)) continue;
      const handle = document.createElement('div');
      handle.className = 'BetterX-layout-resize-handle';
      handle.dataset.layoutResizeEdge = edge;
      handle.setAttribute('role', 'separator');
      handle.setAttribute('aria-orientation', 'vertical');
      const label = uiText(edge === 'left' ? '调整左侧栏宽度' : '调整右侧栏宽度');
      handle.setAttribute('aria-label', label);
      handle.title = label;
      handle.tabIndex = 0;
      handle.hidden = true;
      handle.addEventListener('pointerdown', event => {
        if (event.button !== 0 || layoutResizeDrag || !layoutResizeAllowed()) return;
        const current = getLayoutElements();
        const metrics = getLayoutResizeMetrics(current);
        const side = metrics?.sides[edge];
        if (!side) return;
        event.preventDefault();
        event.stopPropagation();
        layoutResizeElements = current;
        layoutResizeDrag = {
          edge, handle, pointerId: event.pointerId, startX: event.clientX, direction: side.direction,
          elements: current, sideElement: side.element, widths: metrics.widths, next: metrics.widths,
          settings: state.settings, url: location.href, viewportWidth: window.innerWidth,
          frame: null, previewed: false,
        };
        handle.setAttribute('data-dragging', '');
        document.documentElement.classList.add('BetterX-layout-resizing');
        try { handle.setPointerCapture(event.pointerId); } catch (err) {}
      });
      handle.addEventListener('pointermove', event => {
        const drag = layoutResizeDrag;
        if (drag?.handle !== handle || drag.pointerId !== event.pointerId) return;
        event.preventDefault();
        drag.next = resizeLayoutWidths(drag.widths, edge, (event.clientX - drag.startX) * drag.direction);
        if (drag.frame === null) drag.frame = requestAnimationFrame(() => {
          drag.frame = null;
          if (layoutResizeDrag === drag) previewLayoutResize(drag);
        });
      });
      handle.addEventListener('pointerup', event => {
        const drag = layoutResizeDrag;
        if (drag?.handle !== handle || drag.pointerId !== event.pointerId) return;
        drag.next = resizeLayoutWidths(drag.widths, edge, (event.clientX - drag.startX) * drag.direction);
        finishLayoutResize(true);
      });
      for (const type of ['pointercancel', 'lostpointercapture']) handle.addEventListener(type, event => {
        if (layoutResizeDrag?.handle === handle && layoutResizeDrag.pointerId === event.pointerId) finishLayoutResize(false);
      });
      handle.addEventListener('dblclick', event => {
        event.preventDefault();
        event.stopPropagation();
        setSettingsPartial({ layoutAutoWidth: true });
      });
      handle.addEventListener('keydown', event => {
        if (!['ArrowLeft', 'ArrowRight'].includes(event.key) || !layoutResizeAllowed() || layoutResizeDrag) return;
        const metrics = getLayoutResizeMetrics(getLayoutElements());
        const side = metrics?.sides[edge];
        if (!side) return;
        event.preventDefault();
        event.stopPropagation();
        const delta = (event.key === 'ArrowRight' ? 1 : -1) * side.direction * (event.shiftKey ? 32 : 8);
        const next = resizeLayoutWidths(metrics.widths, edge, delta);
        if (next[edge] !== metrics.widths[edge]) saveLayoutResizeWidths(next);
      });
      document.body.appendChild(handle);
      layoutResizeHandles.set(edge, handle);
    }
    positionLayoutResizeHandles();
  }

  function applyLayoutEnhancements() {
    if (!document.documentElement) return;
    if (layoutResizeDrag) {
      const drag = layoutResizeDrag;
      if (layoutResizeDragValid(drag)) return;
      finishLayoutResize(false, false);
    }
    const style = ensureLayoutStyle();
    if (!layoutEnhancementsActive()) {
      style.textContent = '';
      lastLayoutPrimary = null;
      observeRedesignedLayoutWidths(null);
      clearLayoutDomClasses();
      syncLayoutResizeHandles(null);
      return;
    }

    const autoWidth = state.settings.layoutAutoWidth !== false;
    const timelineWidth = clampInt(state.settings.timelineWidth, 100, 3000, DEFAULT_SETTINGS.timelineWidth);
    const leftbarWidth = clampInt(state.settings.leftbarWidth, 50, 500, DEFAULT_SETTINGS.leftbarWidth);
    const rightbarWidth = clampInt(state.settings.rightbarWidth, 0, 1200, DEFAULT_SETTINGS.rightbarWidth);
    const fillCenter = !!state.settings.layoutFillCenter;
    const hideLeftbar = fillCenter || !!state.settings.layoutHideLeftbar;
    const hideSidebar = fillCenter || !!state.settings.layoutHideSidebar;
    const expandCenter = hideLeftbar || hideSidebar;
    const needsStructure = expandCenter || !autoWidth;
    let elements = getLayoutElements();
    // 从手动宽度切回纯自动模式时，先同步撤销旧结构规则，再读取真正的原生尺寸。
    if (!elements.frame && autoWidth && !needsStructure && elements.primary && elements.primary.classList.contains('BetterX-layout-primary')) {
      style.textContent = '';
      clearLayoutStructureClasses();
      elements = getLayoutElements();
    }
    const redesignedWidths = elements.frame ? readRedesignedLayoutWidths(elements) : null;
    if (autoWidth && redesignedWidths) {
      if (redesignedWidths.timeline >= 100 && redesignedWidths.timeline <= 3000) state.detectedTimelineWidth = redesignedWidths.timeline;
      if (redesignedWidths.left >= 50 && redesignedWidths.left <= 600) state.detectedLeftbarWidth = redesignedWidths.left;
      state.detectedRightbarWidth = redesignedWidths.right;
      updateDetectedLayoutWidthInputs();
    } else if (autoWidth) detectNativeLayoutWidths(elements);
    const effectiveLeftbarWidth = autoWidth
      ? clampInt(state.detectedLeftbarWidth, 50, 600, leftbarWidth)
      : leftbarWidth;
    bindLayoutStructureClasses(elements, needsStructure, expandCenter, !autoWidth);
    const css = buildLayoutCss({
      autoWidth, timelineWidth, leftbarWidth, rightbarWidth, effectiveLeftbarWidth,
      hideLeftbar, hideSidebar, expandCenter, redesignedWidths,
    });
    if (style.textContent !== css) style.textContent = css;
    observeRedesignedLayoutWidths(elements);
    applyLayoutDomCleanup();
    syncLayoutResizeHandles(elements);
  }

  // ── 内容净化：黄推 / 成人引流机器人 ─────────────────────────────────
  // 只处理已经渲染的 DOM，不改写 XHR / Fetch 返回值，也不自动拉黑或举报账号。
