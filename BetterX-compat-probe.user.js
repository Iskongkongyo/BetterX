// ==UserScript==
// @name         BetterX · X 网页改版兼容性诊断
// @namespace    betterx.local.compat-probe
// @version      1.1.0
// @description  对照 BetterX 检查帖子归属、作者栏、布局和功能入口，比较候选选择器并导出脱敏报告。
// @match        https://x.com/*
// @match        https://m.x.com/*
// @match        https://twitter.com/*
// @run-at       document-idle
// @grant        GM_registerMenuCommand
// @noframes
// ==/UserScript==

(() => {
  'use strict';
  const hostId = 'BetterX-compat-probe';
  if (document.getElementById(hostId)) return;

  const all = (root, selector) => Array.from(root.querySelectorAll(selector));
  const find = (selector) => document.querySelector(selector);
  const excluded = '#BetterX-root, #BetterX-compat-probe, [data-testid="notification"], [contenteditable="true"]';
  const embedded = '[data-testid="tweetText"], [data-testid="quoteTweet"], [data-testid="quoteTweetContainer"], [data-testid="twitterArticleReadView"], blockquote';
  const postRoot = 'article, [role="article"], [data-testid="tweet"], [data-testid="post"], [data-testid="postCard"]';
  const media = 'video, [data-testid="tweetPhoto"], [data-testid="videoComponent"], [data-testid="videoPlayer"], [data-testid="playButton"], img[src*="pbs.twimg.com/media/"], img[src*="_video_thumb/"]';
  const action = '[data-testid="like"], [data-testid="unlike"], [data-testid="reply"], [data-testid="retweet"], [data-testid="unretweet"], [data-engagement-action="reply"]';
  const menuButton = '[data-testid="caret"], button[aria-haspopup="menu"]';
  const menuRoot = '[role="menu"], [data-testid="sheetDialog"]';
  const statusLink = 'a[href*="/status/"]';
  const textNode = '[data-testid="tweetText"], div[lang]';
  const header = '[data-testid="User-Name"]';
  const primary = 'main [data-testid="primaryColumn"]';
  const control = '.BetterX-download-controls';
  const lookalikes = '[data-testid="postText"], [data-testid="postBody"], [data-testid="postContent"], p[lang], span[lang], [dir="auto"][lang]';
  const activeSettings = '#BetterX-root.is-open [data-view-panel="settings"]:not([hidden])';
  const schema = 'betterx-compat/1';
  const version = '1.1.0';
  const samples = [];
  const marks = [];
  let settings = {};
  let baseline = [];
  let recording = null;
  let lastMenuPress = -Infinity;
  let menuTimer = null;
  let resourceStart = 0;

  // 每一项都对应 4.5.0 的实际入口。报告只输出这里定义的文本和经过白名单筛选的结构标记。
  const features = {
    boot: ['主脚本与面板', 'main.part.js · boot / ui/panel.part.js · createUI', '#BetterX-root #BetterX-panel', '确认 BetterX 已启用并匹配当前域名。等待页面加载后按 Alt+X，检查启动报错或重复安装。'],
    posts: ['帖子容器', 'features/media-age-dialogs.part.js · getArticlesFromScope / core/observers-lifecycle.part.js · startObserver', 'article', '用时间链接和互动栏交叉定位帖子外壳。同步更新首屏、增量扫描和 closest 所有权判断，排除通知与引用层。'],
    link: ['永久链接与归档', 'core/utilities-filtering.part.js · findPostPermalink / extractStatusIdFromUrl', statusLink, '检查时间节点最近的链接与新路由，先排除正文和引用帖。路径规则、按 ID 查找、下载与截图需一起回归。'],
    author: ['作者与转帖归属', 'core/utilities-filtering.part.js · extractAuthor', header, '检查页头的作者主页链接、时间与头像容器。避免取到正文中的提及或内嵌作者。'],
    text: ['正文与内容净化', 'core/utilities-filtering.part.js · extractText / features/adult-spam.part.js · getAdultSpamInput', textNode, '点选正文，比较候选节点能否覆盖多帖。测试纯媒体、展开长文、引用帖及正文里的链接。'],
    spam: ['内容净化与关注识别', 'features/adult-spam.part.js · evaluateAndApplyAdultSpam / core/network-harvest.part.js · harvestFollowingControlsFromRoot', '.BetterX-adult-spam-hidden, [data-testid$="-unfollow"]', '核对自定义规则、白名单、已关注豁免及转帖上下文。仅凭隐藏数量无法判断是否误杀。'],
    sensitive: ['敏感媒体显示', 'features/media-age-dialogs.part.js · findAgeWarnEl / unlockAgeRestricted', '.BetterX-unlocked, .BetterX-mask-hidden', '在受影响帖子上点选遮罩，检查警告容器、媒体节点和资料请求是否可用。'],
    guest: ['未登录提示', 'features/media-age-dialogs.part.js · dismissLoggedOutPostObstructions', '[data-interaction="app-store-obstruction"]', '在未登录的帖子详情页核对弹窗、底栏及对应关闭控件，避免匹配其他对话框。'],
    nfl: ['NFL 卡片', 'features/ads-layout.part.js · getNflEntryContainer', '[data-testid="nfl_scores_sidebar"]', '核对比赛组件标记和独立父容器，避免隐藏整栏。'],
    download: ['媒体下载入口', 'download/download.part.js · injectDownloadButtons / findDownloadActionPlacement', media, '先打开 BetterX 设置确认一键下载。检查媒体节点、永久链接和操作组，排除播放器工具栏，复测懒加载与整行重绘。'],
    picker: ['媒体选择与任务', 'download/media-picker.part.js · bindDownloadButtonGestures / download/download.part.js · handleDownloadClick', '#BetterX-media-picker, .BetterX-download-controls[data-download-state]', '长按或 Shift+点击下载，选择框出现后采样。若停在获取中，核对视频详情请求状态。'],
    more: ['更多按钮', 'features/screenshot-menu.part.js · findScreenshotMenuTrigger', menuButton, '点选新按钮，核对弹出菜单属性和图标，避免把转帖或分享按钮认作更多。'],
    shot: ['截图菜单项', 'features/screenshot-menu.part.js · visibleScreenshotMenus / scheduleScreenshotMenu', menuRoot + ' → [role="menuitem"]', '连续采样时打开帖子右上角的更多菜单并停留两秒，检查菜单容器、原生项目和延迟挂载。PNG 渲染失败可另导出截图诊断。'],
    grid: ['多媒体网格', 'features/media-age-dialogs.part.js · restoreMediaGridInArticle', 'nav[role="navigation"] [data-testid="ScrollSnap-List"] > [role="presentation"]', '核对轮播列表、直接子项和外层导航，复测第 4 格的 +N 与原生预览。'],
    layout: ['时间线与宽屏', 'features/ads-layout.part.js · getLayoutElements / bindLayoutStructureClasses', primary, '比较主栏、共同父层与侧栏。新结构需同步调整宽度绑定与路由切换后的重绑。'],
    authorLinks: ['作者链接入口', 'features/author-links.part.js · refreshAuthorLinks', 'article[data-testid="tweet"] button[data-testid="caret"]', '用已知简介带外链的作者测试首页、详情页和图片层。核对页头挂载点和资料接口，缓存空结果时也可能没有入口。'],
    repost: ['隐藏已转帖', 'features/dismiss-widgets.part.js · updateRepostHiding', 'article[data-testid="tweet"] [data-testid="socialContext"]', '在首页点选转帖提示，核对提示位置与语言匹配。详情页和嵌套引用不参与隐藏。'],
    ad: ['广告与推广弹窗', 'features/ads-layout.part.js · isAdArticle / dismissAiSubscriptionPromo', '[data-testid$="impression-pixel"], .x-commerce-step-content', '核对推广标记和所在广告行。弹窗需同时确认套餐、品牌、条款与专属关闭按钮。网络层提前过滤时页面可能没有样本。'],
    trends: ['新鲜事', 'features/dismiss-widgets.part.js · getWhatsHappeningContainer', 'section[role="region"] [data-testid="trend"]', '核对独立侧栏卡片及 /explore/tabs/for-you 入口，排除主栏趋势列表。'],
    follow: ['推荐关注', 'features/dismiss-widgets.part.js · getWhoToFollowContainer', 'aside[role="complementary"] [data-testid="UserCell"]', '核对推荐卡片与 /i/connect_people 入口，排除关注列表和搜索结果。'],
    money: ['Money 入口', 'features/dismiss-widgets.part.js · getMoneyEntry', 'a[href*="/i/money"]', '在导航菜单展开时点选入口，核对同站路由与可独立隐藏的容器。'],
    expand: ['长文展开', 'posts/capture.part.js · expandPostShowMore', 'article button, article a[role="link"], article [role="button"]', '点选仍然存在的长文展开控件，核对控件类型与界面语言，排除展开回复。'],
    profile: ['主页页签与排序', 'features/navigation.part.js · applyPreferredProfileViewToUrl / getProfileTargetFromClickTarget', '[role="tablist"] [role="tab"]', '从首页首次进入用户主页，检查媒体页签、图片筛选与热门排序。返回详情、刷新和历史前进后退需保留选择。'],
    notification: ['通知管理入口', 'ui/panel-state.part.js · renderNotificationSubscriptions / core/network-harvest.part.js · syncNotificationSubscriptions', '#BetterX-notification-list, [data-action="sync-notification-users"]', '在 BetterX 通知页检查同步按钮。同步报错时核对关注列表请求状态和分页，勿发送账号或请求内容。'],
    network: ['媒体、资料与通知请求', 'core/network-harvest.part.js · requestTweetDetailMedia / requestXSessionJson', 'PerformanceResourceTiming', '区分登录、限流与路径变化。检查失败类别和响应状态，进一步核对对应请求路径及解析逻辑。'],
  };

  const statuses = {
    issue: '疑似异常', missing: '未检测到主脚本', off: '开关已关', unknown: '待确认',
    seen: '结构匹配', applied: '已观察到效果', none: '未采到样本', reported: '用户标记',
  };
  function route() {
    const path = location.pathname;
    if (/^\/(?:messages|i\/chat|i\/messages|settings|compose|login|signup|i\/flow|i\/account|account)(?:\/|$)/i.test(path)) return '跳过的私密页面';
    if (/\/status\/\d+\/(?:photo|video)\//.test(path)) return '媒体预览';
    if (/\/status\/\d+/.test(path)) return '帖子详情';
    if (/^\/(?:home)?\/?$/.test(path)) return '首页';
    if (/^\/(?:explore|search)(?:\/|$)/.test(path)) return '探索或搜索';
    if (/^\/notifications(?:\/|$)/.test(path)) return '通知';
    if (/^\/i\/(?:bookmarks|history|lists)(?:\/|$)/.test(path)) return '收藏或列表';
    if (/^\/[a-z0-9_]{1,15}(?:\/(?:media|with_replies|likes|highlights|articles))?\/?$/i.test(path)) return '用户主页';
    return '其他页面';
  }

  // 不复制未知属性、类名、文字或链接。只保留固定的 UI 词汇组合，动态 testid 退回属性存在性。
  const testWords = /^(?:(?:tweet|post|article|item|list|cell|inner|div|user|author|name|avatar|time|stamp|date|permalink|link|text|body|content|detail|header|footer|primary|column|sidebar|feed|timeline|card|action|bar|group|row|more|caret|menu|sheet|dialog|popup|button|icon|options|overflow|social|context|repost|retweet|share|reply|like|bookmark|follow|media|video|play|player|photo|image|preview|thumb|thumbnail|component|grid|carousel|scroll|snap|trend|money|premium|promoted|ad|label|notice|show|expand|container|wrapper|root|view|main|tab|panel|toolbar|navigation|region|banner|section|separator|mobile|desktop|new|v[1-9])[-_.]?)+$/i;
  const roles = new Set('article list listitem feed region main navigation banner complementary tablist tab group button link menu menuitem dialog presentation img toolbar heading'.split(' '));
  const tags = new Set('main header footer article div span section aside button a time img video nav ul li p h1 h2 h3 svg path strong figure picture label'.split(' '));
  function signature(node) {
    const tag = tags.has(node.localName) ? node.localName : '*';
    const test = node.getAttribute('data-testid');
    const role = node.getAttribute('role');
    const dynamic = /^UserAvatar-Container-|-(?:un)?follow$/i.test(test || '');
    if (!dynamic && test && test.length <= 48 && testWords.test(test)) return tag + '[data-testid="' + test + '"]';
    if (roles.has(role)) return tag + '[role="' + role + '"]';
    if (node.matches('a[href*="/status/"]')) return tag + '[href*="/status/"]';
    if (node.matches('a[href]')) {
      const routePart = node.getAttribute('href').split(/[?#]/)[0].match(/\/(post|posts|statuses|tweet|tweets)\/\d+(?:\/|$)/);
      if (routePart) return 'a[href*="/' + routePart[1] + '/"]';
    }
    if (node.hasAttribute('aria-haspopup')) return tag + '[aria-haspopup]';
    if (node.hasAttribute('lang')) return tag + '[lang]';
    return tag + (test ? '[data-testid]' : '');
  }

  function describe(node) {
    const chain = [];
    let candidate = '';
    for (let current = node; current && current !== document.body && chain.length < 7; current = current.parentElement) {
      const part = signature(current);
      chain.unshift(part);
      if (!candidate && (part.includes('[') || current.matches('article, time, video, button, main'))) candidate = part;
      if (current.matches('article, main')) break;
    }
    const selector = node.matches('time') && node.closest('a[href]') ? signature(node.closest('a[href]')) + ' time' : candidate || signature(node);
    const matches = selector === '*' ? [] : all(document, selector).filter(item => !item.closest(excluded));
    const containers = matches.map(item => item.closest(postRoot)).filter(Boolean);
    const postContainers = new Set(containers).size;
    return { path: chain.join(' > '), candidate: selector, matches: matches.length, postContainers,
      multiplePerPost: containers.length > postContainers,
      caution: !selector.includes('[') || selector.endsWith('[data-testid]') || containers.length > postContainers
        ? '候选范围较宽，需加父级或相邻节点条件' : '请在其他帖子和不同页面验证后使用' };
  }

  function collectPosts() {
    const roots = new Set();
    const add = node => {
      if (!node || node.closest(excluded)) return;
      roots.add(node);
    };
    for (const node of all(document, postRoot)) {
      if (node.matches('article, [role="article"]') || !node.parentElement?.closest(postRoot)) add(node);
      if (roots.size > 80) break;
    }
    for (const anchor of all(document, 'time, ' + statusLink + ', [data-testid="tweetText"], [data-testid="postText"]')) {
      if (roots.size > 80) break;
      if (anchor.closest(postRoot + ', ' + excluded + ', aside, header[role="banner"]')) continue;
      let wrapper = anchor.closest('[data-testid="cellInnerDiv"], li, [role="listitem"]');
      if (!wrapper && anchor.matches('time')) {
        for (let parent = anchor.parentElement, depth = 0; parent && depth < 9; parent = parent.parentElement, depth++) {
          if (parent.matches('main, body, [role="feed"], [data-testid="primaryColumn"]')) break;
          if (parent.querySelector(action) && !parent.querySelector('article') && all(parent, 'time').length === 1) {
            wrapper = parent;
            break;
          }
        }
      }
      if (wrapper && (wrapper.querySelector(action) || wrapper.querySelector('time') && wrapper.querySelector('a[href]'))) add(wrapper);
    }
    return [...roots];
  }

  const timelineSelector = 'ul, ol, [role="feed"], [role="list"], [data-testid="primaryColumn"]';
  const reserved = new Set('i home search explore notifications messages settings compose bookmarks communities jobs premium login signup intent'.split(' '));
  const postPath = /^\/(?:([a-z0-9_]{1,15})|i\/web)\/(status|posts?|statuses|tweets?)\/(\d{1,30})(?:\/|$)/i;

  function sitePath(anchor) {
    try {
      const url = new URL(anchor.getAttribute('href'), location.origin);
      if (url.origin === location.origin || /^(?:(?:www|m)\.)?(?:x|twitter)\.com$/.test(url.hostname)) return url.pathname;
    } catch {}
    return '';
  }

  function commonParent(nodes) {
    let parent = nodes[0];
    for (const node of nodes.slice(1)) {
      while (parent && !parent.contains(node)) parent = parent.parentElement;
    }
    return parent;
  }

  // 每个链接先交给最近的候选容器。只在本次调用内使用原始 ID 和用户名。
  function inspectPost(article, own) {
    const owned = selector => own(article, selector);
    const links = [];
    const profiles = [];
    for (const node of owned('a[href]')) {
      const context = node.closest(embedded + ', .BetterX-author-links, [data-testid="socialContext"], [data-testid="postBody"], [data-testid="postText"]');
      if (context && article.contains(context)) continue;
      const path = sitePath(node);
      const match = postPath.exec(path);
      if (match) {
        const [, handle, kind, id] = match;
        const time = node.querySelector('time');
        const rank = time ? 2 : path.endsWith('/' + id) ? 1 : 0;
        links.push({ node, id, handle: handle?.toLowerCase(), kind, time, rank });
      } else {
        const handle = path.match(/^\/([a-z0-9_]{1,15})\/?$/i)?.[1]?.toLowerCase();
        if (handle && !reserved.has(handle)) profiles.push({ node, handle });
      }
    }
    links.sort((a, b) => b.rank - a.rank);
    const top = links[0];
    const conflict = links.some(link => link.rank === top.rank && link.id !== top.id);
    const selected = conflict ? null : top;
    const byAuthor = profiles.filter(profile => profile.handle === selected?.handle);
    const avatar = owned('img[src*="/profile_images/"], [data-testid^="UserAvatar-Container-"], [data-testid="UserAvatar"]')[0];
    const avatarLink = avatar?.closest('a[href]');
    const profile = byAuthor.find(item => item.node !== avatarLink)?.node || byAuthor[0]?.node
      || profiles.find(item => item.node === avatarLink)?.node;
    const author = owned(header)[0];
    const time = selected?.time || owned('time')[0];
    const signals = [profile, time, avatar].filter(Boolean);
    const inferred = signals.length > 1 ? commonParent(signals) : null;
    const pair = profile && time ? commonParent([profile, time]) : null;
    const candidate = [pair, inferred].find(parent => parent && parent !== article && !parent.matches('a, button') && article.contains(parent)
      && !parent.querySelector(textNode + ', ' + action));
    return {
      article, native: article.matches('article'), id: selected?.id, conflict,
      link: selected?.kind === 'status' ? selected.node : null, permalink: selected?.node,
      author, candidate, profile, time, avatar, matchesHandle: byAuthor.length > 0,
      buttons: owned(control), menu: owned(menuButton).find(isMoreButton), mediaNode: owned(media)[0],
      text: owned(textNode)[0], alternate: owned(lookalikes)[0], group: owned('[role="group"]')[0],
    };
  }

  function postSnapshot() {
    const candidates = collectPosts();
    const roots = new Set(candidates);
    function owner(node) {
      for (let parent = node; parent; parent = parent.parentElement) {
        if (roots.has(parent)) return parent;
      }
      return null;
    }
    const own = (root, selector) => all(root, selector).filter(node => owner(node) === root);
    const records = candidates.slice(0, 80).map(node => inspectPost(node, own));
    const byNode = new Map(records.map(record => [record.article, record]));
    const groups = new Map();
    const unresolved = [];
    const counts = {
      candidates: records.length, native: 0, roleOnly: 0, sameIdNested: 0, differentIdNested: 0,
      probableWrappers: 0, unresolved: 0, conflictingLinks: 0, repeatedIds: 0,
      uniquePosts: 0, outsideNative: 0, capped: candidates.length > records.length,
    };
    for (const item of records) {
      if (item.native) counts.native++;
      else if (item.article.matches('[role="article"]')) counts.roleOnly++;
      const parent = byNode.get(owner(item.article.parentElement));
      if (item.id && parent?.id) {
        if (item.id === parent.id) counts.sameIdNested++;
        else counts.differentIdNested++;
      }
      if (!item.id) {
        if (item.conflict) counts.conflictingLinks++;
        if (!item.conflict && !item.text && !item.alternate && !item.mediaNode && !item.author
            && records.some(child => child.id && item.article.contains(child.article))) {
          counts.probableWrappers++;
        } else {
          unresolved.push(item);
        }
        continue;
      }
      if (!groups.has(item.id)) {
        if (groups.size >= 40) { counts.capped = true; continue; }
        groups.set(item.id, []);
      }
      groups.get(item.id).push(item);
    }
    const unique = [];
    for (const copies of groups.values()) {
      const native = copies.find(item => item.native);
      const item = { ...(native || copies[0]) };
      // 同一帖子的作者栏、媒体和操作栏可能分散在内外两层。只合并同 ID 的嵌套层，独立副本分开评估。
      const layers = copies.filter(other => other.article.contains(item.article) || item.article.contains(other.article));
      if (layers.length > 1) {
        for (const field of ['author', 'candidate', 'avatar', 'profile', 'time', 'mediaNode', 'menu', 'group', 'text', 'alternate']) {
          item[field] ||= layers.find(layer => layer[field])?.[field];
        }
        item.buttons = layers.flatMap(layer => layer.buttons);
        item.matchesHandle = layers.some(layer => layer.matchesHandle);
      }
      const ancestor = byNode.get(item.article.closest('article'));
      item.coveredByArticle = !!native || !!ancestor && !ancestor.id && !ancestor.conflict
        && !!item.link && ancestor.article.querySelector('a[href*="/status/"]') === item.link;
      if (!item.coveredByArticle) counts.outsideNative++;
      if (copies.length > 1) counts.repeatedIds++;
      unique.push(item);
    }
    counts.uniquePosts = unique.length;
    counts.unresolved = unresolved.length;
    return { counts, records, groups, own, unique, unresolved };
  }

  function selectorScores(groups, own) {
    const scores = [];
    const add = (field, selector, containers = false) => {
      let covered = 0, repeated = 0, hits = 0;
      for (const copies of groups.values()) {
        let matches = 0;
        for (const { article } of copies) {
          matches += containers ? Number(article.matches(selector)) : own(article, selector).length;
        }
        if (matches) covered++;
        if (matches > 1) repeated++;
        hits += matches;
      }
      const rate = (n, total) => total ? Math.round(n * 100 / total) : null;
      scores.push({ field, selector, hits, covered, repeated, coveragePct: rate(covered, groups.size),
        duplicatePct: rate(repeated, covered) });
    };
    for (const selector of ['article', '[role="article"]', 'article, [role="article"]']) add('posts', selector, true);
    add('author', header);
    add('text', textNode);
    add('link', 'a[href*="/status/"] time');
    add('more', menuButton);
    const alternatives = new Map();
    for (const copies of groups.values()) {
      for (const item of copies) {
        for (const [key, node] of [['author', item.candidate], ['text', item.alternate], ['posts', item.native ? null : item.article]]) {
          if (!node) continue;
          const selector = signature(node);
          if (!alternatives.has(key)) alternatives.set(key, new Set());
          const set = alternatives.get(key);
          if (set.size < 3 && selector !== '*' && !scores.some(row => row.field === key && row.selector === selector)) set.add(selector);
        }
      }
    }
    for (const [key, selectors] of alternatives) {
      for (const selector of selectors) add(key, selector, key === 'posts');
    }
    return scores;
  }

  function layoutSnapshot(posts) {
    const first = posts.find(node => !node.closest('[role="dialog"], #layers, aside'));
    const main = first?.closest('main, [role="main"]') || find('main, [role="main"]');
    const timeline = first?.closest(timelineSelector);
    const primaryNode = find(primary) || timeline || main;
    const external = selector => all(document, selector).find(node =>
      !node.closest(excluded + ', ' + postRoot + ', [role="dialog"]') && (!first || !node.contains(first)));
    const sidebar = external('[data-testid="sidebarColumn"]') || external('aside, [role="complementary"]');
    const nav = external('header[role="banner"]') || external('nav, [role="navigation"]');
    const row = primaryNode && sidebar && commonParent([primaryNode, sidebar]);
    const branch = node => {
      if (!row || row === document.body || row === document.documentElement) return node;
      while (node.parentElement && node !== row && node.parentElement !== row) node = node.parentElement;
      return node;
    };
    const center = branch(primaryNode);
    const right = branch(sidebar);
    const shape = node => {
      if (!node) return null;
      const rect = node.getBoundingClientRect();
      const width = Math.round(100 * rect.width / Math.max(1, innerWidth));
      const path = [];
      for (let parent = node; parent && parent !== document.body && path.length < 8; parent = parent.parentElement) {
        path.unshift(signature(parent));
      }
      return { path: path.join(' > '), viewportPct: width, visible: rect.width > 0 && rect.height > 0
        && getComputedStyle(node).visibility !== 'hidden' };
    };
    return { center: shape(center), sidebar: shape(right), navigation: shape(nav), feed: shape(timeline),
      commonRow: shape(row), siblings: !!center && !!right && center !== right && center.parentElement === right.parentElement };
  }

  function inspectArchive(unique) {
    const vault = find('#BetterX-root.is-open [data-view-panel="vault"]:not([hidden]) #BetterX-list');
    if (!vault) return null;
    const ids = new Set(all(vault, '.BetterX-item[data-id]').map(node => node.dataset.id));
    const matched = unique.filter(item => ids.has(item.id));
    return { matched: matched.length, outsideNativeMatched: matched.filter(item => !item.coveredByArticle).length };
  }

  function readOptions() {
    const section = find(activeSettings);
    if (section) {
      for (const key of ['mediadl', 'auto-expand-post-text', 'author-links-enabled', 'layout-enabled', 'layout-auto-width',
        'layout-hide-leftbar', 'layout-hide-sidebar', 'layout-fill-center', 'hide-nfl', 'bypassage', 'hide-adult-spam']) {
        const box = section.querySelector('#BetterX-' + key);
        if (box) settings[key] = box.checked;
      }
    }
    return { ...settings };
  }

  // 仅汇总已知类别和状态，不拦截 fetch/XHR，不读请求、响应或查询参数。
  function requests() {
    const result = {};
    const rules = [
      ['视频详情', /\/TweetResultByRestId$/], ['帖子详情', /\/TweetDetail$/],
      ['用户资料', /\/(?:UserByScreenName|UserByRestId|UsersByRestIds)$/],
      ['时间线', /\/(?:HomeTimeline|HomeLatestTimeline|UserTweets|UserMedia|UserTweetsAndReplies|SearchTimeline|Bookmarks|Likes)$/],
      ['通知同步', /\/friends\/list\.json$/], ['铃铛操作', /\/friendships\/update\.json$/],
    ];
    for (const entry of performance.getEntriesByType?.('resource') || []) {
      if (entry.startTime < resourceStart || !['fetch', 'xmlhttprequest'].includes(entry.initiatorType)) continue;
      let url;
      try { url = new URL(entry.name); } catch { continue; }
      if (!['x.com', 'm.x.com', 'api.x.com', 'twitter.com', 'api.twitter.com'].includes(url.hostname)) continue;
      const category = rules.find(([, pattern]) => pattern.test(url.pathname))?.[0];
      if (!category) continue;
      const code = entry.responseStatus;
      const status = [400, 401, 403, 404, 429].includes(code) ? String(code)
        : code >= 500 ? '5xx' : code >= 400 ? '其他4xx' : code >= 200 && code < 300 ? '2xx' : '不可见';
      const counts = result[category] ||= {};
      counts[status] = (counts[status] || 0) + 1;
    }
    return result;
  }


  function analyze() {
    const page = route();
    if (page === '跳过的私密页面') return null;
    const options = readOptions();
    const results = {};
    const evidence = {};
    const add = (key, state, detail, node) => {
      results[key] = { state, detail };
      if (node && state !== 'off') evidence[key] = describe(node);
    };
    const root = find('#BetterX-root');
    const ready = !!root?.querySelector('#BetterX-panel');
    const flag = name => ready && document.documentElement.classList.contains('BetterX-' + name);
    const { counts, records, groups, unique, unresolved, own } = postSnapshot();
    const posts = records.map(item => item.article);
    const articles = posts.filter(node => node.matches('article'));
    const brokenRoot = unique.find(item => !item.coveredByArticle)?.article;
    const missing = !ready ? 'missing' : 'issue';
    const count = (n, total) => n + ' / ' + total;
    const data = [...unique, ...unresolved];
    const linked = unique.filter(item => item.link);
    const missingLink = data.find(item => !item.link && (item.permalink || item.author || item.text || item.mediaNode || item.article.matches('[data-testid="tweet"]')));
    const missingHeader = unique.find(item => !item.author && item.candidate) || unique.find(item => !item.author);
    const changedText = unique.find(item => !item.text && item.alternate);
    const textCount = unique.filter(item => item.text).length;
    const extraMenu = '[data-testid*="more" i], [data-testid*="overflow" i]';
    const missingMenu = unique.find(item => !item.menu && own(item.article, extraMenu).length);
    const moreCount = unique.filter(item => item.menu).length;
    const hasPosts = posts.length > 0;
    const authorSignals = {
      standard: unique.filter(item => item.author).length,
      matchedProfiles: unique.filter(item => item.matchesHandle).length,
      avatars: unique.filter(item => item.avatar).length,
      timeLinks: unique.filter(item => item.time && item.permalink?.contains(item.time)).length,
      inferred: unique.filter(item => item.candidate).length,
    };
    const layout = layoutSnapshot(posts);
    const archive = inspectArchive(unique);
    const analysis = { containers: counts, authors: authorSignals, layout, archive, selectors: selectorScores(groups, own) };
    add('boot', !root ? 'missing' : !ready || all(document, '#BetterX-root').length > 1 ? 'issue' : 'applied',
      '根节点 ' + all(document, '#BetterX-root').length + '，面板 ' + Number(ready));
    add('posts', brokenRoot ? 'issue' : counts.conflictingLinks || !unique.length && hasPosts ? 'unknown' : hasPosts ? 'seen' : 'none',
      '按 ID 去重 ' + counts.uniquePosts + ' 帖，原生容器外 ' + counts.outsideNative + ' 帖，归属待确认 ' + counts.unresolved
        + (counts.capped ? '（已达采样上限）' : ''), brokenRoot);
    add('link', missingLink ? 'issue' : linked.length ? 'seen' : 'none',
      '标准路径 ' + count(linked.length, data.length) + '，链接冲突 ' + counts.conflictingLinks,
      missingLink && (missingLink.time || missingLink.permalink || own(missingLink.article, 'a[href]')[0] || missingLink.article));
    add('author', missingHeader ? 'unknown' : unique.length ? 'seen' : 'none',
      '标准作者栏 ' + count(authorSignals.standard, unique.length) + '，主页与永久链接同作者 ' + authorSignals.matchedProfiles
        + '，推断出候选栏 ' + authorSignals.inferred, missingHeader && (missingHeader.candidate || missingHeader.profile
          || missingHeader.avatar || missingHeader.time || missingHeader.article));
    add('text', changedText ? 'issue' : textCount ? 'seen' : unique.length ? 'unknown' : 'none',
      '正文节点 ' + count(textCount, unique.length) + '，纯媒体帖可能无正文', changedText?.alternate);
    const spam = articles.filter(node => node.classList.contains('BetterX-adult-spam-hidden'));
    add('spam', spam.length ? 'applied' : !data.length ? 'none' : 'unknown',
      '隐藏标记 ' + spam.length + '，关注控件 ' + all(document, '[data-testid$="-follow"], [data-testid$="-unfollow"]').length);
    const unlocked = all(document, 'article .BetterX-unlocked, article .BetterX-mask-hidden');
    const warning = find('article [data-testid="sensitiveMediaWarning"], article [data-testid="sensitiveContent"]');
    add('sensitive', unlocked.length ? 'applied' : !warning ? 'none' : options.bypassage === false ? 'off' : 'unknown',
      '已处理节点 ' + unlocked.length + '，候选遮罩 ' + Number(!!warning), warning);
    const guest = find('[data-interaction="app-store-obstruction"], [data-interaction="app-store-obstruction-panel"], aside a[href*="launch_app_store=true"][href*="ct=post-timeline"]');
    add('guest', guest ? 'unknown' : 'none', guest ? '仍有未登录提示，等待后复测' : '未发现提示', guest);
    const nfl = find('[data-testid="nfl_scores_sidebar"]');
    add('nfl', !nfl ? 'none' : nfl.closest('.BetterX-nfl-hidden') ? 'applied' : options['hide-nfl'] === false ? 'off'
      : options['hide-nfl'] ? 'issue' : 'unknown', '比赛组件 ' + Number(!!nfl), nfl);
    add('more', missingMenu ? 'issue' : moreCount ? 'seen' : unique.length ? 'unknown' : 'none',
      '匹配的更多按钮 ' + count(moreCount, unique.length), missingMenu && own(missingMenu.article, extraMenu)[0]);

    const eligible = unique.filter(item => item.mediaNode && !item.article.closest('[hidden], [aria-hidden="true"], .BetterX-ad-hidden, .BetterX-ad-collapsed, .BetterX-adult-spam-hidden, .BetterX-repost-hidden'));
    const incorrect = eligible.find(item => item.buttons.length > 1 || item.buttons.some(button =>
      !button.querySelector('.BetterX-dl-btn') || !button.querySelector('.BetterX-dl-cancel')
      || button.dataset.statusId !== item.id));
    const absent = eligible.find(item => !item.buttons.length);
    const withButtons = eligible.filter(item => item.buttons.length).length;
    analysis.downloads = {
      mediaPosts: eligible.length, withControls: withButtons,
      visible: eligible.filter(item => item.buttons.some(node => node.querySelector('.BetterX-dl-btn')?.getClientRects().length)).length,
      outsideNativeMissing: eligible.filter(item => !item.coveredByArticle && !item.buttons.length).length,
    };
    let downloadState = eligible.length ? 'applied' : 'none';
    if (eligible.length && !ready) downloadState = 'missing';
    else if (options.mediadl === false && !withButtons) downloadState = 'off';
    else if (incorrect || absent && (withButtons || options.mediadl === true)) downloadState = 'issue';
    else if (absent) downloadState = 'unknown';
    const badDownload = incorrect || absent;
    add('download', downloadState, '带控件的媒体帖 ' + count(withButtons, eligible.length)
      + '，浮动控件 ' + eligible.filter(item => item.buttons.some(button => button.classList.contains('floating'))).length
      + (incorrect ? '，发现重复、残缺或绑定错误' : '') + (absent && options.mediadl == null ? '，请在设置页采样确认开关' : ''),
      badDownload && (badDownload.group || badDownload.mediaNode));
    const picker = find('#BetterX-media-picker');
    const tasks = all(document, control + '[data-download-state]').filter(item => item.dataset.downloadState !== 'idle');
    const errors = tasks.filter(item => item.dataset.downloadState === 'error').length;
    add('picker', errors ? 'issue' : picker || tasks.length ? 'applied' : 'none',
      '选择框 ' + Number(!!picker) + '，非空闲控件 ' + tasks.length + '，失败 ' + errors);

    const menus = all(document, menuRoot + ', [role="dialog"], [data-testid="postMenu"], [data-testid="actionSheet"]')
      .filter(node => !node.closest(excluded + ', [hidden], [aria-hidden="true"]') && node.getClientRects().length);
    const injected = menus.find(node => node.querySelector('[data-betterx-screenshot-menu]'));
    const elapsed = performance.now() - lastMenuPress;
    const opened = elapsed < 5000;
    const native = menus.find(node => node.querySelector('[role="menuitem"], button, [role="button"]'));
    add('shot', injected ? 'applied' : opened && native && elapsed >= 1000 ? missing : opened ? 'unknown' : 'none',
      injected ? '已找到保存截图菜单项' : opened ? '刚打开更多，候选菜单 ' + menus.length : '请录制并打开帖子更多菜单',
      opened && !injected ? native : null);

    const layouts = unique.flatMap(item => own(item.article, '[data-testid="ScrollSnap-List"], [data-testid="mediaCarousel"], [data-testid="mediaGrid"]'))
      .filter(list => list.children.length >= 2 && list.querySelector(media));
    const appliedGrid = '.BetterX-media-grid, [data-betterx-media-grid-count]';
    const failedGrid = layouts.find(list => !list.closest(appliedGrid));
    add('grid', !layouts.length ? 'none' : !ready ? 'missing' : !flag('media-grid-enabled') ? 'off' : failedGrid ? 'issue' : 'applied',
      '多媒体列表 ' + layouts.length + '，已应用网格 ' + layouts.filter(list => list.closest(appliedGrid)).length, failedGrid);
    const main = find(primary);
    const layoutEnabled = options['layout-enabled'];
    const wide = options['layout-fill-center'] || options['layout-hide-leftbar'] || options['layout-hide-sidebar'];
    const needsLayout = wide || options['layout-auto-width'] === false;
    const bound = main?.classList.contains('BetterX-layout-primary');
    const layoutFault = hasPosts && (!main || layoutEnabled && needsLayout && !bound);
    add('layout', layoutEnabled === false ? 'off' : layoutFault ? 'issue' : !main ? 'none' : bound ? 'applied' : 'seen',
      '主栏 ' + Number(!!main) + '，侧栏 ' + Number(!!find('[data-testid="sidebarColumn"]')) + '，导航 ' + Number(!!find('header[role="banner"]')),
      !main && (posts[0]?.closest('main, [role="main"], [role="feed"]') || posts[0]));
    const authorControls = unique.filter(item => own(item.article, '.BetterX-author-links').length);
    const authorSlots = linked.filter(item => item.article.matches('article[data-testid="tweet"]') && item.author
      && item.menu?.matches('button[data-testid="caret"]') && item.article.closest(page === '媒体预览' ? '#layers, [role="dialog"]' : '[data-testid="primaryColumn"]'));
    const authorPage = ['首页', '帖子详情', '媒体预览'].includes(page);
    add('authorLinks', authorControls.length ? 'applied' : !authorPage || !linked.length ? 'none'
      : options['author-links-enabled'] === false ? 'off' : !authorSlots.length && options['author-links-enabled'] ? 'issue' : 'unknown',
      '标准挂载点 ' + authorSlots.length + '，链接入口 ' + authorControls.length + '，缺少缓存或简介链接时也可能为零');

    const timeline = unique.map(item => item.article).filter(item => !item.parentElement.closest('article, #layers, [role="dialog"], [data-testid="sidebarColumn"]')
      && item.closest('main, [data-testid="primaryColumn"]'));
    const contexts = timeline.filter(item => own(item, '[data-testid="socialContext"], [data-testid="repostContext"]').length);
    const hiddenReposts = contexts.filter(item => item.classList.contains('BetterX-repost-hidden'));
    add('repost', !contexts.length ? 'none' : !ready ? 'missing' : !flag('hide-reposts') ? 'off' : hiddenReposts.length ? 'applied' : 'unknown',
      '社交提示 ' + contexts.length + '，隐藏标记 ' + hiddenReposts.length + '，社交提示也可能是置顶');
    const ads = all(document, '[data-testid$="impression-pixel"], .x-commerce-step-content, .BetterX-ad-hidden, .BetterX-ad-collapsed');
    const marked = ads.filter(node => node.matches('.BetterX-ad-hidden, .BetterX-ad-collapsed'));
    const liveAd = ads.find(node => node.matches('[data-testid$="impression-pixel"]') && node.closest('article')
      && !node.closest('.BetterX-ad-hidden, .BetterX-ad-collapsed'));
    add('ad', !ads.length ? 'none' : !ready ? 'missing' : !flag('hide-ads') ? 'off' : liveAd ? 'issue' : marked.length ? 'applied' : 'unknown',
      '推广相关节点 ' + ads.length + '，隐藏标记 ' + marked.length, liveAd);
    for (const [key, setting, marker, selector, container] of [
      ['trends', 'whatsnew', 'whatsnew', 'a[href^="/explore/tabs/for-you"]', 'section[role="region"]'],
      ['follow', 'who-to-follow', 'who-to-follow', 'a[href^="/i/connect_people"]', 'aside[role="complementary"]'],
      ['money', 'money', 'money', 'a[href="/i/money"], a[href^="/i/money?"]', 'nav, aside, header'],
    ]) {
      const nodes = all(document, selector).filter(node => !node.closest(excluded + ', article, [data-testid="primaryColumn"]')
        && node.closest('aside, nav, header, [data-testid="sidebarColumn"], section[role="region"]'));
      const missed = nodes.find(node => !node.closest('.BetterX-' + marker + '-hidden'));
      add(key, !nodes.length ? 'none' : !ready ? 'missing' : !flag('hide-' + setting) ? 'off' : missed ? 'issue' : 'applied',
        '候选入口 ' + nodes.length + '，标准容器 ' + nodes.filter(node => node.closest(container)).length, missed);
    }
    const more = find('article [data-testid="tweet-text-show-more-link"], article [data-testid="showMore"], article [data-testid="postShowMore"]');
    add('expand', !more ? 'none' : options['auto-expand-post-text'] === false ? 'off' : 'unknown',
      more ? '检测到展开入口，请停止滚动后确认是否仍然存在' : '自动展开后控件可能已经消失', more);
    const tabs = all(document, 'main [role="tablist"] [role="tab"]');
    add('profile', page !== '用户主页' ? 'none' : tabs.length ? 'seen' : 'unknown',
      page === '用户主页' ? '页签 ' + tabs.length + '，媒体路由 ' + Number(/\/media\/?$/.test(location.pathname))
        + '，热门排序 ' + Number(new URLSearchParams(location.search).get('sort') === 'popular') : '请进入用户主页');
    const notification = root?.querySelector('[data-action="sync-notification-users"]');
    add('notification', !ready ? 'missing' : notification && root.querySelector('#BetterX-notification-list') ? 'seen' : 'issue',
      '同步按钮 ' + Number(!!notification) + '，仅检查面板入口');
    const traffic = requests();
    const failures = Object.values(traffic).some(group => Object.keys(group).some(status => /^(4|5|其他4)/.test(status)));
    add('network', failures ? 'issue' : Object.keys(traffic).length ? 'seen' : 'none',
      failures ? '观察到 HTTP 错误，详见请求分类' : '仅统计本页资源计时中可见的请求，可能不含油猴请求');
    return { page, viewport: innerWidth <= 640 ? '窄屏' : '宽屏', options, results, evidence, traffic, analysis };
  }


  const host = document.createElement('div');
  host.id = hostId;
  host.style.cssText = 'all:initial;position:fixed;right:12px;top:12px;z-index:2147483647;color-scheme:light';
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = '<style>' + [
    '*{box-sizing:border-box} [hidden]{display:none!important}',
    ':host{font:14px/1.5 system-ui,sans-serif;color:#172835}',
    'button,select{font:inherit;cursor:pointer;border:1px solid #ccd9e1;border-radius:9px;background:#fff;color:#172835;padding:7px 10px;min-height:36px}',
    'button:hover,select:hover{background:#eef6fb}button:focus-visible,select:focus-visible{outline:3px solid #60b6f5}',
    '#launch,.primary{background:#075e96;color:white;border-color:#075e96;font-weight:600}#launch:hover,.primary:hover{background:#064c77}',
    '#launch{border-radius:24px;box-shadow:0 2px 12px #10283830}#launch.live{background:#9c3610}',
    'section{font:14px/1.52 system-ui,sans-serif;color:#172835;width:min(410px,calc(100vw - 24px));max-height:calc(100vh - 24px);max-height:calc(100dvh - 24px);overflow:auto;overscroll-behavior:contain;background:white;border:1px solid #cfdae2;border-radius:16px;padding:15px;box-shadow:0 10px 36px #12314138}',
    'header,.row{display:flex;align-items:center;gap:7px;flex-wrap:wrap}header{justify-content:space-between}strong{font-size:17px}p{margin:9px 0}small{color:#4c6170;display:block;font-size:12px}',
    'select{flex:1;max-width:100%;min-width:90px}#notice{color:#075e96;overflow-wrap:anywhere}#summary{font-weight:600}',
    'details{border-top:1px solid #e2e9ee;padding:7px 0}summary{cursor:pointer}summary span{float:right;color:#496075}details.issue span,details.reported span,details.missing span{color:#ab390e;font-weight:600}details.applied span{color:#007459}',
    'code,textarea{font:12px/1.5 monospace;overflow-wrap:anywhere;white-space:pre-wrap;display:block;color:#254662}textarea{width:100%;height:130px}',
    '#shield{position:fixed;inset:0;cursor:crosshair;touch-action:none;background:#0872b00a;pointer-events:auto}#shield b{display:block;margin:10px auto;width:fit-content;background:#12374c;padding:10px;color:white;border-radius:10px;font:14px system-ui}',
  ].join('') + '</style>' +
    '<button id="launch">X 诊断</button>' +
    '<section hidden aria-label="BetterX 兼容性诊断">' +
      '<header><strong>BetterX 兼容性诊断 ' + version + '</strong><button id="close">收起</button></header>' +
      '<p>打开 BetterX「设置」采样开关，再切到「帖子」采样核对归档。连续采样时可滚动首页、打开更多菜单并停留两秒。</p>' +
      '<div class="row"><button id="scan" class="primary">采样当前页</button><button id="record">连续采样 60 秒</button><button id="clear">清空</button></div>' +
      '<p id="notice" role="status"></p><div class="row"><select id="feature" aria-label="异常功能"></select><button id="pick">点选异常位置</button><button id="mark">标记缺失</button></div>' +
      '<p id="summary"></p><div class="row"><button id="save" class="primary">导出 JSON</button><button id="copy">复制报告</button><button id="compare">对比正常版</button></div>' +
      '<input id="file" hidden type="file" accept=".json,application/json"><textarea hidden readonly aria-label="报告内容"></textarea>' +
      '<p><small>仅本页内存保留最近 16 次不同采样和 12 个标记，刷新前请导出。报告含页面类型、功能开关、结构与请求分类，手动分享。</small></p>' +
      '<div id="differences"></div><div id="overview"></div><div id="rows"></div>' +
    '</section><div hidden id="shield"><b>点选出问题的元素 · 点此或按 Esc 取消</b></div>';
  document.body.append(host);
  const ui = selector => shadow.querySelector(selector);
  const button = (id, fn) => ui('#' + id).addEventListener('click', fn);
  const panel = ui('section');
  const launch = ui('#launch');
  const shield = ui('#shield');
  const select = ui('#feature');
  const notice = text => { ui('#notice').textContent = text; };
  const create = (tag, text) => {
    const element = document.createElement(tag);
    element.textContent = text;
    return element;
  };
  const keys = Object.keys(features);
  for (const key of keys) {
    const option = create('option', features[key][0]);
    option.value = key;
    select.append(option);
  }
  select.value = 'download';

  function differences() {
    const output = [];
    for (const page of new Set(samples.map(sample => sample.page))) {
      const reference = baseline.filter(sample => sample.page === page);
      if (!reference.length) continue;
      const local = samples.filter(sample => sample.page === page);
      for (const key of keys) {
        const matched = reference.some(sample => ['seen', 'applied'].includes(sample.results[key]?.state));
        if (!matched) continue;
        const states = local.map(sample => sample.results[key].state);
        if (states.includes('issue') || states.includes('missing')) output.push(page + ' · ' + features[key][0] + '出现异常信号');
        else if (states.includes('unknown') && !states.some(state => ['seen', 'applied'].includes(state))) {
          output.push(page + ' · ' + features[key][0] + '需补充验证');
        }
      }
    }
    return output;
  }

  function report() {
    return {
      schema, target: 'BetterX 4.5.0', probe: version,
      browser: /Firefox\//.test(navigator.userAgent) ? 'Firefox' : /Edg\//.test(navigator.userAgent) ? 'Edge'
        : /Chrome\/|CriOS\//.test(navigator.userAgent) ? 'Chromium' : /Safari\//.test(navigator.userAgent) ? 'Safari' : '其他',
      language: ['zh', 'ja', 'en', 'ko'].includes(document.documentElement.lang.split('-')[0]) ? document.documentElement.lang.split('-')[0] : '其他',
      scope: '每次最多分析 80 个候选容器和 40 个独立帖子 ID。覆盖率按独立帖子计算，重复率按已命中的帖子计算。面板核对受筛选和分页影响，实际入库、文件内容和账号状态需人工核实。请求为本页累计可见计数，不能跨样本相加。',
      statuses, guide: Object.fromEntries(keys.map(key => {
        const [label, source, expected, advice] = features[key];
        return [key, { label, source: 'src/' + source, expected, advice }];
      })),
      samples, marks, differences: differences(),
    };
  }

  function showAnalysis(sample) {
    const overview = ui('#overview');
    overview.replaceChildren();
    if (!sample) return;
    const { containers: stats, authors, layout, downloads, selectors } = sample.analysis;
    const title = create('p', '当前 · ' + sample.page + ' · 独立帖子 ' + stats.uniquePosts + '，原生容器外 ' + stats.outsideNative);
    const status = Object.keys(sample.options).length ? '已采集设置' : '请打开 BetterX 设置采样';
    const previousVault = samples.findLast(item => item.page === sample.page && item.analysis.archive);
    const archive = previousVault?.analysis.archive;
    const archiveStatus = archive ? '最近一次面板匹配 ' + archive.matched + ' / ' + previousVault.analysis.containers.uniquePosts
      : '打开 BetterX 帖子页采样可核对归档';
    overview.append(title, create('small', status + ' · ' + archiveStatus));
    const section = (label, body) => {
      const block = document.createElement('details');
      block.dataset.section = label;
      block.append(create('summary', label), create('code', body.join('\n')));
      overview.append(block);
    };
    section('帖子归属与功能核对', [
      '原生 article ' + stats.native + '，其他 role=article ' + stats.roleOnly,
      '同 ID 嵌套 ' + stats.sameIdNested + '，异 ID 嵌套 ' + stats.differentIdNested,
      '疑似空外壳 ' + stats.probableWrappers + '，重复 ID 种数 ' + stats.repeatedIds,
      '归属待确认 ' + stats.unresolved + '，其中链接冲突 ' + stats.conflictingLinks,
      '作者线索：同作者主页 ' + authors.matchedProfiles + '，时间链接 ' + authors.timeLinks + '，头像 ' + authors.avatars + '，候选栏 ' + authors.inferred,
      '媒体帖 ' + downloads.mediaPosts + '，已挂载控件 ' + downloads.withControls + '，有显示区域 ' + downloads.visible,
      '原生容器外缺下载控件 ' + downloads.outsideNativeMissing,
      archive ? '上次核对时，原生容器外有 ' + archive.outsideNativeMatched + ' 帖出现在归档面板中。筛选和分页会影响匹配。' : archiveStatus,
      stats.capped ? '本次已达到采样上限。' : '',
    ].filter(Boolean));
    if (stats.uniquePosts) {
      section('选择器覆盖与重复命中', selectors.map(row => features[row.field][0] + ' · ' + row.selector + '\n覆盖 '
        + row.covered + '/' + stats.uniquePosts + '（' + row.coveragePct + '%），其中重复命中 '
        + row.repeated + ' 帖' + (row.duplicatePct == null ? '' : '（' + row.duplicatePct + '%）')));
    }
    const parts = { center: '主栏候选', sidebar: '侧栏候选', navigation: '导航候选', commonRow: '共同父层', feed: '列表' };
    section('布局路径与视口宽度占比', Object.entries(parts).map(([key, label]) => {
      const item = layout[key];
      return item ? label + ' · ' + item.viewportPct + '% ' + (item.visible ? '' : '未显示') + '\n' + item.path : label + ' · 未找到';
    }));
  }

  function render() {
    const latest = samples.at(-1);
    const expanded = new Set(all(shadow, 'details[open]').map(item => item.dataset.section));
    showAnalysis(latest);
    const rows = ui('#rows');
    rows.replaceChildren();
    const delta = ui('#differences');
    delta.replaceChildren();
    if (baseline.length) {
      const changes = differences();
      const common = baseline.some(item => samples.some(sample => sample.page === item.page));
      delta.append(create('p', !common ? '两份报告暂无同类页面' : changes.length ? '与参考报告相比' : '同类页面暂未发现新增异常信号'));
      for (const change of changes) delta.append(create('small', change));
    }
    const entries = keys.map(key => {
      const mark = marks.findLast(item => item.key === key);
      const issue = samples.findLast(sample => ['issue', 'missing'].includes(sample.results[key].state));
      const sample = issue || samples.findLast(item => item.results[key].state !== 'none') || latest;
      const result = sample?.results[key];
      return { key, mark, sample, result, state: mark ? 'reported' : result?.state || 'none' };
    });
    const order = ['reported', 'issue', 'missing', 'unknown', 'applied', 'seen', 'off', 'none'];
    const suspected = entries.filter(item => item.state === 'issue').length;
    ui('#summary').textContent = samples.length + ' 次采样 · ' + suspected + ' 项疑似异常 · ' + marks.length + ' 个标记';
    if (!readyForReport()) return;
    if (latest?.results.boot.state === 'missing') rows.append(create('p', '未检测到 BetterX 面板，请确认主脚本已启用。'));
    rows.append(create('small', '优先展示历史异常。展开查看证据和修复方向，重新验证前可清空。'));
    for (const { key, state, result, sample, mark } of entries.sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state))) {
      const [label, source, expected, advice] = features[key];
      const row = document.createElement('details');
      row.dataset.section = key;
      row.className = state;
      const title = create('summary', label);
      title.prepend(create('span', statuses[state]));
      row.append(title);
      if (result) row.append(create('p', sample.page + ' · ' + result.detail));
      if (mark) row.append(create('small', mark.page + ' · ' + (mark.element ? '已点选' : '用户报告功能缺失')));
      row.append(create('code', 'src/' + source + '\n' + expected));
      const hint = mark?.element || sample?.evidence[key];
      if (hint) row.append(create('code', '候选 ' + hint.candidate + '，命中 ' + hint.matches + ' 处，涉及 ' + hint.postContainers + ' 个帖子容器\n' + hint.path + '\n' + hint.caution));
      if (key === 'network' && sample) row.append(create('code', JSON.stringify(sample.traffic, null, 2)));
      row.append(create('p', advice));
      rows.append(row);
    }
    for (const item of all(shadow, 'details')) item.open = expanded.has(item.dataset.section);
  }

  function readyForReport() {
    return samples.length > 0 || marks.length > 0;
  }

  function scan() {
    const sample = analyze();
    if (!sample) {
      notice('私信、设置及编辑等页面暂停采样。请回到时间线。');
      return;
    }
    if (JSON.stringify(samples.at(-1)) !== JSON.stringify(sample)) {
      samples.push(sample);
      if (samples.length > 16) samples.shift();
    }
    notice(sample.page + ' · 已采样。' + (recording ? '正在连续采样' : ''));
    if (!panel.hidden) render();
  }

  function show(open) {
    panel.hidden = !open;
    launch.hidden = open;
    if (open) {
      if (!samples.length) scan();
      render();
    }
  }

  function stop() {
    if (recording) {
      clearInterval(recording.interval);
      clearTimeout(recording.end);
      clearTimeout(menuTimer);
      document.removeEventListener('click', observeMenu, true);
      document.removeEventListener('pointerup', observeMenu, true);
    }
    recording = null;
    lastMenuPress = -Infinity;
    launch.textContent = 'X 诊断';
    launch.classList.remove('live');
    ui('#record').textContent = '连续采样 60 秒';
  }

  function isMoreButton(node) {
    if (node.matches('[data-testid="caret"]')) return true;
    const icon = node.querySelector('svg use');
    return /^(more|更多|詳細|详细)$/i.test(node.getAttribute('aria-label')?.trim() || '')
      || (icon?.getAttribute('href') || icon?.getAttribute('xlink:href')) === '#icon-more';
  }

  function observeMenu(event) {
    if (event.target === host || !event.target.closest?.(postRoot)) return;
    const trigger = event.target.closest(menuButton + ', [data-testid*="more" i], [data-testid*="overflow" i], [aria-haspopup="menu"]');
    if (!trigger || (!isMoreButton(trigger) && !trigger.matches('[data-testid*="more" i], [data-testid*="overflow" i]'))) return;
    lastMenuPress = performance.now();
    clearTimeout(menuTimer);
    menuTimer = setTimeout(scan, 1100);
  }

  function record() {
    if (recording) { stop(); notice('连续采样已停止'); return; }
    recording = {
      interval: setInterval(() => { if (!document.hidden) scan(); }, 3000),
      end: setTimeout(() => { scan(); stop(); notice('连续采样完成，请导出报告'); show(true); }, 60000),
    };
    document.addEventListener('click', observeMenu, true);
    document.addEventListener('pointerup', observeMenu, true);
    ui('#record').textContent = '停止采样';
    launch.textContent = '● 采样中';
    launch.classList.add('live');
    scan();
    show(false);
  }

  function mark(element) {
    if (route() === '跳过的私密页面') { notice('此页面暂停标记'); return; }
    const key = select.value;
    marks.push({ page: route(), key, element: element ? describe(element) : null });
    if (marks.length > 12) marks.shift();
    scan();
    notice('已标记「' + features[key][0] + '」');
  }

  function cancelPick() {
    shield.hidden = true;
    document.removeEventListener('keydown', escapePick, true);
    show(true);
  }
  function escapePick(event) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancelPick(); }
  }
  button('pick', () => {
    if (route() === '跳过的私密页面') { notice('此页面暂停标记'); return; }
    show(false);
    launch.hidden = true;
    shield.hidden = false;
    document.addEventListener('keydown', escapePick, true);
  });
  shield.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();
    shield.hidden = true;
    const element = document.elementFromPoint(event.clientX, event.clientY);
    cancelPick();
    if (event.target !== shield || !element || element.closest('#' + hostId + ', input, textarea, [contenteditable="true"]')) return;
    mark(element);
  });

  function serialize() {
    if (!readyForReport()) scan();
    if (readyForReport()) return JSON.stringify(report(), null, 2);
    return '';
  }
  function save() {
    const json = serialize();
    if (!json) return;
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'BetterX-compat-' + Date.now() + '.json';
    shadow.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    notice('已请求下载。若浏览器拦截，请使用复制报告。');
  }
  button('copy', async () => {
    const json = serialize();
    if (!json) return;
    try {
      await navigator.clipboard.writeText(json);
      notice('已复制脱敏报告');
    } catch {
      const area = ui('textarea');
      area.hidden = false;
      area.value = json;
      area.select();
      notice('请手动复制已选中的报告');
    }
  });

  button('compare', () => ui('#file').click());
  ui('#file').addEventListener('change', async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    try {
      if (file.size > 1024 * 1024) throw new Error();
      const input = JSON.parse(await file.text());
      if (input.schema !== schema || !Array.isArray(input.samples) || !input.samples.length || input.samples.length > 16
        || !input.samples.every(item => typeof item?.page === 'string' && keys.every(key => Object.hasOwn(statuses, item.results?.[key]?.state)))) throw new Error();
      baseline = input.samples;
      render();
      notice(input.probe === '1.0.0' ? '已导入 1.0.0 旧报告。仅对比功能状态，旧样本缺少 ID 去重和布局宽度。' : '已对比同类页面。重新导出会附上差异摘要。');
    } catch { notice('请选择此诊断脚本导出的有效 JSON 报告（1 MiB 以内）。'); }
  });
  button('launch', () => show(true));
  button('close', () => show(false));
  button('scan', scan);
  button('record', record);
  button('save', save);
  button('mark', () => mark(null));
  button('clear', () => {
    stop();
    samples.length = 0;
    marks.length = 0;
    resourceStart = performance.now();
    baseline = [];
    settings = {};
    ui('textarea').value = '';
    ui('textarea').hidden = true;
    render();
    notice('已清空，下一次采样将开始新的报告');
  });
  window.addEventListener('pagehide', () => {
    stop();
    if (!shield.hidden) cancelPick();
  });
  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('BetterX 兼容性诊断 · 打开面板', () => show(true));
    GM_registerMenuCommand('BetterX 兼容性诊断 · 导出报告', save);
  }
})();
