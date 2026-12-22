  const MEDIA_GRID_OVERFLOW_ATTRIBUTE = 'data-betterx-media-grid-overflow';
  const REDESIGNED_MEDIA_LIST = 'div[class~="snap-x"][class~="overflow-x-auto"]';
  const MEDIA_GRID_COUNT_ATTRIBUTE = 'data-betterx-media-grid-count';
  const REDESIGNED_GRID_SELECTOR = REDESIGNED_MEDIA_LIST + ', div[' + MEDIA_GRID_COUNT_ATTRIBUTE + ']';
  const MEDIA_GRID_LIST_SELECTOR = '[data-testid="ScrollSnap-List"], ' + REDESIGNED_GRID_SELECTOR;
  const MEDIA_GRID_FRAME_ATTRIBUTE = 'data-betterx-media-grid-frame';
  const MEDIA_GRID_BOX_ATTRIBUTE = 'data-betterx-media-grid-box';

  function getArticlesFromScope(scope) {
    const root = (scope && scope.querySelectorAll) ? scope : document;
    return root.matches && root.matches('article') ? [root] : [...root.querySelectorAll('article')];
  }

  function removeMediaGridLayout(scope) {
    const root = (scope && scope.querySelectorAll) ? scope : document;
    for (const attribute of [MEDIA_GRID_COUNT_ATTRIBUTE, MEDIA_GRID_FRAME_ATTRIBUTE, MEDIA_GRID_BOX_ATTRIBUTE, MEDIA_GRID_OVERFLOW_ATTRIBUTE]) {
      root.querySelectorAll('[' + attribute + ']').forEach(el => el.removeAttribute(attribute));
    }
  }

  function updateMediaGridOverflow(list, items, enabled) {
    const overflowTile = enabled && items.length > 4 ? items[3] : null;
    for (const child of list.children) {
      if (child !== overflowTile && child.hasAttribute(MEDIA_GRID_OVERFLOW_ATTRIBUTE)) {
        child.removeAttribute(MEDIA_GRID_OVERFLOW_ATTRIBUTE);
      }
    }
    const count = '+' + (items.length - 4);
    if (overflowTile && overflowTile.getAttribute(MEDIA_GRID_OVERFLOW_ATTRIBUTE) !== count) {
      overflowTile.setAttribute(MEDIA_GRID_OVERFLOW_ATTRIBUTE, count);
    }
  }

  function restoreRedesignedMediaGrid(article) {
    const attachments = getRedesignedPostLabel(article.closest(REDESIGNED_POST_CARD), '-attachments');
    // 图片查看层及退回时间线期间 URL 会先变化，仍挂载的详情媒体应保留网格。
    const detail = attachments ? null : getRedesignedDetailPostLink(article, false);
    const scope = attachments?.closest('article') === article ? attachments : detail ? article : null;
    const detailId = extractStatusIdFromUrl(detail?.getAttribute('href'));
    const markedLists = getPostElements(article, 'div[' + MEDIA_GRID_COUNT_ATTRIBUTE + ']');
    const candidates = scope ? getPostElements(article, REDESIGNED_GRID_SELECTOR, scope) : markedLists;
    const list = candidates.find(candidate =>
      !candidate.closest('form') && candidate.children.length > 1 && [...candidate.children].every(item => {
        if (item.querySelector('video')) return true;
        const photo = item.querySelector('a[data-engagement-action="media"][href*="/photo/"]');
        return photo && (!detailId || extractStatusIdFromUrl(photo.getAttribute('href')) === detailId);
      }));
    const carousel = list?.closest('div[class~="group/slides"]');
    const frame = carousel?.closest('div[style*="padding-bottom"]');
    const items = list ? [...list.children] : [];
    // 只改写该帖附件中的媒体轮播，保留 X 原有的图片链接、播放器和交互。
    const enabled = Boolean(frame && (scope || article).contains(frame) && list.parentElement.parentElement === carousel && items.length > 1);
    for (const marked of markedLists) {
      if (enabled && marked === list) continue;
      marked.removeAttribute(MEDIA_GRID_COUNT_ATTRIBUTE);
      updateMediaGridOverflow(marked, [], false);
    }
    for (const marked of getPostElements(article, '[' + MEDIA_GRID_FRAME_ATTRIBUTE + ']')) {
      if (!enabled || marked !== frame) marked.removeAttribute(MEDIA_GRID_FRAME_ATTRIBUTE);
    }
    if (!enabled) return;
    // React 在导航和查看图片时会重写 className；独立的数据属性可以跨这类重绘保留。
    const count = String(Math.min(items.length, 4));
    if (list.getAttribute(MEDIA_GRID_COUNT_ATTRIBUTE) !== count) list.setAttribute(MEDIA_GRID_COUNT_ATTRIBUTE, count);
    if (!frame.hasAttribute(MEDIA_GRID_FRAME_ATTRIBUTE)) frame.setAttribute(MEDIA_GRID_FRAME_ATTRIBUTE, '');
    updateMediaGridOverflow(list, items, true);
  }

  function restoreMediaGridInArticle(article) {
    if (!article || article.closest('#BetterX-root')) return;
    const activeNavs = new Set();
    const activeBoxes = new Set();
    getPostElements(article, '[data-testid="ScrollSnap-List"]').forEach((list) => {
      const items = [...list.children].filter((child) => child.getAttribute('role') === 'presentation');
      const nav = list.closest('nav[role="navigation"]');
      updateMediaGridOverflow(list, items, Boolean(nav && items.length > 1));
      if (!nav || items.length < 2) return;
      activeNavs.add(nav);
      const count = String(Math.min(items.length, 4));
      if (nav.getAttribute(MEDIA_GRID_COUNT_ATTRIBUTE) !== count) nav.setAttribute(MEDIA_GRID_COUNT_ATTRIBUTE, count);
      if (nav.parentElement) {
        activeBoxes.add(nav.parentElement);
        if (!nav.parentElement.hasAttribute(MEDIA_GRID_BOX_ATTRIBUTE)) nav.parentElement.setAttribute(MEDIA_GRID_BOX_ATTRIBUTE, '');
      }
    });
    for (const nav of getPostElements(article, 'nav[' + MEDIA_GRID_COUNT_ATTRIBUTE + ']')) {
      if (!activeNavs.has(nav)) nav.removeAttribute(MEDIA_GRID_COUNT_ATTRIBUTE);
    }
    for (const box of getPostElements(article, '[' + MEDIA_GRID_BOX_ATTRIBUTE + ']')) {
      if (!activeBoxes.has(box)) box.removeAttribute(MEDIA_GRID_BOX_ATTRIBUTE);
    }
    restoreRedesignedMediaGrid(article);
  }

  function applyMediaGridLayout(scope) {
    document.documentElement?.classList?.toggle('BetterX-media-grid-enabled', Boolean(state.settings.restoreMediaGrid));
    if (!state.settings.restoreMediaGrid) {
      removeMediaGridLayout(scope);
      return;
    }
    getArticlesFromScope(scope).forEach(restoreMediaGridInArticle);
  }

  // ── 取消年龄限制（用下载能力内联替换遮罩）─────────────
  // 原理：X 对敏感/成人媒体加「年龄限制」遮罩，点「显示」只会弹二维码要求去 App 验证，
  // 网页端无效。但这些媒体的真实地址仍能从时间线接口/DOM 取到（与下载同源）。
  // 所以这里不点按钮，而是直接用原图/视频把遮罩内联替换掉，且不改动账号设置。
  const AGE_WARN_RE = /年龄限制|年齡限制|成人内容|成人內容|敏感内容|敏感內容|敏感媒体|敏感媒體|可能不适合|可能不適合|验证.{0,6}年龄|驗證.{0,6}年齡|个人资料验证|年齢制限|センシティブな(?:内容|メディア)|age[- ]?restricted|adult content|sensitive (?:media|content)|might not be suitable|verify your age|profile to view/i;
  const AGE_POST_CONTENT = '[data-testid="tweetText"], [data-testid="User-Name"], [id$="-text"], [id$="-author"], [id$="-social"], [data-post-avatar]';
  const AGE_MASK_BOUNDARY = AGE_POST_CONTENT + ', article, div[lang], [role="group"], a[href*="/status/"] time';
  const waitingAgeMedia = new Map();

  function findAgeWarnEl(article) {
    if (!AGE_WARN_RE.test(article.textContent)) return null;
    const attachments = getRedesignedPostLabel(article.closest(REDESIGNED_POST_CARD), '-attachments');
    const scope = attachments?.closest('article') === article ? attachments : article;
    const candidates = scope.querySelectorAll('span, p, h2, h3, div');
    if (scope === attachments && [...scope.childNodes].some(node => node.nodeType === 3 && AGE_WARN_RE.test(node.nodeValue))
        && !scope.querySelector(AGE_POST_CONTENT + ', article')) return scope;
    for (const el of candidates) {
      if (el.childElementCount && el.matches('div') && !el.hasAttribute('dir')
          && ![...el.childNodes].some(node => node.nodeType === 3 && AGE_WARN_RE.test(node.nodeValue))) continue;
      const t = (el.textContent || '').trim();
      if (!t || t.length > 400 || !AGE_WARN_RE.test(t) || !isOwnPostMetadata(article, el)) continue;
      if (el.closest(AGE_POST_CONTENT + ', .BetterX-unlocked, form') || el.querySelector(AGE_POST_CONTENT + ', article')) continue;
      if (scope === article && el.closest('div[lang]')) continue;
      return el;
    }
    return null;
  }

  // 新版正文不再带 tweetText。替换范围止于附件，避免连同作者、正文、互动栏一起隐藏。
  function getAgeMaskBlock(warnEl, article) {
    const attachments = warnEl.closest('[id$="-attachments"]');
    if (attachments?.closest('article') === article && !attachments.querySelector('article, ' + AGE_POST_CONTENT)) return attachments;
    let best = warnEl;
    let el = warnEl.parentElement;
    for (let i = 0; i < 10 && el && el !== article; i++, el = el.parentElement) {
      if (el.querySelector(AGE_MASK_BOUNDARY)) break;
      if ((el.textContent || '').length <= 500) best = el; else break;
    }
    return best;
  }

  function buildUnlockedMediaEl(media, statusUrl) {
    const box = document.createElement('div');
    box.className = 'BetterX-unlocked BetterX-native-media-grid';
    const total = media.photos.length + media.gifs.length + media.videos.length;
    if (total === 1) {
      box.classList.add('xv-n1');
    } else {
      box.classList.add('xv-multi');
      if (total === 2) box.classList.add('xv-n2');
      else if (total === 3) box.classList.add('xv-n3');
      else if (total === 4) box.classList.add('xv-n4');
      else box.classList.add('xv-nm');
    }
    const nativeStatusUrl = normalizeUrl(statusUrl || '').replace(/\/photo\/\d+$/i, '');
    media.photos.forEach((u, index) => {
      const a = document.createElement('a');
      // 使用 X 自己的 /photo/n 路由，点击后仍进入原生图片查看器，而不是裸图新标签页。
      a.href = nativeStatusUrl ? `${nativeStatusUrl}/photo/${index + 1}` : u;
      a.className = 'BetterX-unlocked-tile BetterX-unlocked-photo';
      a.setAttribute('role', 'link');
      if (!nativeStatusUrl) { a.target = '_blank'; a.rel = 'noopener'; }
      const mediaEl = document.createElement('div');
      mediaEl.className = 'BetterX-unlocked-media';
      mediaEl.setAttribute('data-testid', 'tweetPhoto');
      mediaEl.setAttribute('aria-label', '图像');
      const img = document.createElement('img');
      img.src = u; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer'; img.alt = '';
      mediaEl.appendChild(img); a.appendChild(mediaEl); box.appendChild(a);
    });
    media.gifs.forEach((u) => {
      const tile = document.createElement('div');
      tile.className = 'BetterX-unlocked-tile BetterX-unlocked-video';
      tile.setAttribute('data-testid', 'videoComponent');
      const v = document.createElement('video');
      v.src = u; v.autoplay = true; v.loop = true; v.muted = true; v.playsInline = true;
      tile.appendChild(v); box.appendChild(tile);
    });
    media.videos.forEach((u) => {
      const tile = document.createElement('div');
      tile.className = 'BetterX-unlocked-tile BetterX-unlocked-video';
      tile.setAttribute('data-testid', 'videoComponent');
      const v = document.createElement('video');
      v.src = u; v.controls = true; v.playsInline = true; v.preload = 'metadata';
      tile.appendChild(v); box.appendChild(tile);
    });
    return box;
  }

  // 第三方引用卡片 / 内嵌播放器的年龄遮罩：X 会在真实内容上盖一层带“显示”按钮的遮罩，
  // 且真实卡片（含可播放视频 / 真实卡片图）已在 DOM 中。这里定位并揭掉遮罩覆盖层，露出真实内容。
  const CARD_CONTENT_SEL = [
    '[data-testid="card.wrapper"]',
    '[data-testid^="card.layout"]',
    '[data-testid="videoComponent"]',
    '[data-testid="videoPlayer"]',
    'img[src*="/card_img/"]',
    'video[poster*="amplify_tw_video_thumb"]',
    'video[poster*="amplify_video_thumb"]',
    'video[poster*="ext_tw_video_thumb"]',
    'video[poster*="tweet_video_thumb"]',
    'video[src^="blob:"]',
  ].join(', ');

  function revealCardUnderMask(warnEl, article) {
    if (!warnEl || !article) return;
    // 仅当帖子确实存在可露出的真实卡片 / 播放器时才动手，否则保持原状（避免误伤纯图片遮罩）
    if (!getPostElements(article, CARD_CONTENT_SEL).length) return;
    // 从警告文案向上找“遮罩覆盖层”：包含文案与按钮、但本身不含真实卡片内容的最上层祖先
    let overlay = warnEl;
    let el = warnEl.parentElement;
    for (let i = 0; i < 14 && el && el !== article; i++, el = el.parentElement) {
      if (el.querySelector(CARD_CONTENT_SEL + ', ' + AGE_MASK_BOUNDARY)) break;
      overlay = el;
    }
    if (!overlay || overlay === article) return;
    if (overlay.querySelector(CARD_CONTENT_SEL)) return; // 安全兑底：绝不隐藏含真实内容的层
    overlay.classList.add('BetterX-mask-hidden');
  }

  function refreshWaitingAgeMedia(statusId) {
    if (!state.settings.bypassAgeRestriction || !waitingAgeMedia.size) return;
    // 重查可能重新登记仍在等待的节点，遍历快照避免重复处理同一行。
    for (const [article, id] of [...waitingAgeMedia]) {
      if (id === statusId && article.isConnected) unlockAgeRestricted(article);
    }
  }

  function unlockAgeRestricted(article) {
    if (!article || !article.querySelector) return;
    if (article.closest('#BetterX-root')) return;
    waitingAgeMedia.delete(article);
    const warnEl = findAgeWarnEl(article);
    if (!warnEl && !article.querySelector('.BetterX-unlocked, .BetterX-mask-hidden')) return;
    const statusUrl = getStatusLink(article);
    const statusId = extractStatusIdFromUrl(statusUrl) || '';
    // 同一虚拟行可能已换帖，先清理旧媒体，避免它再次被当作新帖的媒体来源。
    const block = warnEl && getAgeMaskBlock(warnEl, article);
    for (const box of getPostElements(article, '.BetterX-unlocked')) {
      if (block && box.previousElementSibling === block && box.dataset.statusId === statusId
          && block.classList.contains('BetterX-mask-hidden')) return;
      box.remove();
    }
    for (const hidden of getPostElements(article, '.BetterX-mask-hidden')) hidden.classList.remove('BetterX-mask-hidden');
    if (!warnEl || !block?.parentElement) return;
    // 新版卡片切换时外壳和时间链接可能暂时不一致，旧版仍支持仅从 DOM 提取媒体。
    if (!statusId && article.closest(REDESIGNED_POST_CARD)) return;
    const media = collectMedia(article, statusId);
    if (!media.photos.length && !media.gifs.length && !media.videos.length) {
      // collectMedia 已包含卡片注册表。媒体数据晚于 DOM 到达时，只重试对应帖子。
      if (statusId) waitingAgeMedia.set(article, statusId);
      revealCardUnderMask(warnEl, article);
      return;
    }
    const box = buildUnlockedMediaEl(media, statusUrl);
    box.dataset.statusId = statusId;
    block.insertAdjacentElement('afterend', box);
    block.classList.add('BetterX-mask-hidden');
  }

  function revealAgeRestricted(scope) {
    if (!state.settings.bypassAgeRestriction) return;
    getArticlesFromScope(scope).forEach(unlockAgeRestricted);
  }

  function removeUnlockedMedia() {
    waitingAgeMedia.clear();
    document.querySelectorAll('.BetterX-unlocked').forEach((el) => el.remove());
    document.querySelectorAll('.BetterX-mask-hidden').forEach((el) => el.classList.remove('BetterX-mask-hidden'));
  }

  function applyAgeBypass() {
    if (state.settings.bypassAgeRestriction) revealAgeRestricted(document);
    else removeUnlockedMedia();
  }

  const LOGGED_OUT_POST_DIALOG_SELECTOR = '[role="dialog"][aria-modal="true"][data-interaction="app-store-obstruction"]';
  const LOGGED_OUT_POST_PANEL_SELECTOR = '[data-interaction="app-store-obstruction-panel"]';
  const LOGGED_OUT_POST_FOOTER_SELECTOR = 'aside.fixed.bottom-0.isolate.z-40';
  const LOGGED_OUT_POST_FOOTER_LINK_SELECTOR = 'a[href*="launch_app_store=true"][href*="ct=post-timeline"]';
  const LOGGED_OUT_POST_DISMISS_MAX_ATTEMPTS = 8;
  const loggedOutPostDialogAttempts = new WeakMap();

  function getLoggedOutPostDialogs(root) {
    const scope = root && root.querySelectorAll ? root : document;
    const dialogs = new Set(scope.querySelectorAll(LOGGED_OUT_POST_DIALOG_SELECTOR));
    if (scope.matches && scope.matches(LOGGED_OUT_POST_DIALOG_SELECTOR)) dialogs.add(scope);
    const ancestor = scope.closest && scope.closest(LOGGED_OUT_POST_DIALOG_SELECTOR);
    if (ancestor) dialogs.add(ancestor);
    return dialogs;
  }

  function removeLoggedOutPostFooterPanels(root) {
    const scope = root && root.querySelectorAll ? root : document;
    const panels = new Set(scope.querySelectorAll(LOGGED_OUT_POST_FOOTER_SELECTOR));
    if (scope.matches && scope.matches(LOGGED_OUT_POST_FOOTER_SELECTOR)) panels.add(scope);
    const ancestor = scope.closest && scope.closest(LOGGED_OUT_POST_FOOTER_SELECTOR);
    if (ancestor) panels.add(ancestor);
    let removed = 0;
    for (const panel of panels) {
      if (panel.isConnected === false || !panel.querySelector(LOGGED_OUT_POST_FOOTER_LINK_SELECTOR)) continue;
      panel.remove();
      removed++;
    }
    return removed;
  }

  function dismissLoggedOutPostObstructions(root = document) {
    let dismissed = removeLoggedOutPostFooterPanels(root);
    for (const dialog of getLoggedOutPostDialogs(root)) {
      if ((dialog.getAttribute && dialog.getAttribute('data-state') === 'closed')
          || dialog.isConnected === false
          || !dialog.querySelector(LOGGED_OUT_POST_PANEL_SELECTOR)) continue;
      const current = loggedOutPostDialogAttempts.get(dialog) || { attempts: 0, timer: null };
      if (current.timer || current.attempts >= LOGGED_OUT_POST_DISMISS_MAX_ATTEMPTS) continue;
      let button = dialog.querySelector('button[data-slot="xds-button"][aria-label="Dismiss"]');
      if (!button) {
        const closeIcon = dialog.querySelector('button[data-slot="xds-button"] svg[data-icon="icon-close-md"]');
        button = closeIcon && closeIcon.closest ? closeIcon.closest('button') : null;
      }
      if (!button || button.disabled || button.getAttribute('aria-disabled') === 'true') continue;
      current.attempts++;
      loggedOutPostDialogAttempts.set(dialog, current);
      try {
        // 首次扫描可能早于 React 水合；先补齐常见按压事件，再调用原生 click，随后验证并重试。
        if (typeof button.dispatchEvent === 'function') {
          for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
            const EventConstructor = type.startsWith('pointer')
              ? globalThis.PointerEvent : globalThis.MouseEvent;
            if (typeof EventConstructor !== 'function') continue;
            button.dispatchEvent(new EventConstructor(type, {
              bubbles: true, cancelable: true, composed: true, button: 0,
            }));
          }
        }
        button.click();
        dismissed++;
      } catch (err) {
        console.error('[BetterX] logged-out post dialog dismissal failed:', err);
      }
      current.timer = setTimeout(() => {
        current.timer = null;
        if (dialog.isConnected === false
            || (dialog.getAttribute && dialog.getAttribute('data-state') === 'closed')) return;
        dismissLoggedOutPostObstructions(dialog);
      }, Math.min(250 + current.attempts * 100, 700));
    }
    return dismissed;
  }

  let xvToastTimer = null;
  function showToast(msg, duration) {
    let t = document.getElementById('BetterX-toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'BetterX-toast';
      (state.rootEl || document.body).appendChild(t);
    }
    t.textContent = uiText(msg);
    t.classList.add('show');
    if (xvToastTimer) clearTimeout(xvToastTimer);
    xvToastTimer = null;
    const timeoutMs = duration === undefined ? 2600 : Math.max(0, Number(duration) || 0);
    if (timeoutMs > 0) xvToastTimer = setTimeout(() => t.classList.remove('show'), timeoutMs);
  }

  function closeBetterXDialog() {
    const dialog = document.getElementById('BetterX-choice-dialog');
    if (dialog) dialog.remove();
  }

  function showBetterXDialog(options) {
    if (!state.rootEl) return;
    closeBetterXDialog();
    const overlay = document.createElement('div');
    overlay.id = 'BetterX-choice-dialog';
    overlay.className = 'BetterX-dialog-overlay';
    overlay.innerHTML = `
      <div class="BetterX-dialog${options.showCloseIcon ? ' has-close-icon' : ''}" role="dialog" aria-modal="true" aria-labelledby="BetterX-dialog-title">
        <button type="button" class="BetterX-dialog-close" data-dialog-close hidden aria-label="${escapeHtml(uiText(options.closeIconLabel || '关闭'))}" title="${escapeHtml(uiText(options.closeIconLabel || '关闭'))}">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.4 5.3 12 10.9l5.6-5.6 1.1 1.1-5.6 5.6 5.6 5.6-1.1 1.1-5.6-5.6-5.6 5.6-1.1-1.1 5.6-5.6-5.6-5.6z"/></svg>
        </button>
        <div class="BetterX-dialog-title" id="BetterX-dialog-title"></div>
        <div class="BetterX-dialog-body"></div>
        <div class="BetterX-dialog-actions">
          <button type="button" class="BetterX-btn" data-dialog-choice="tertiary" hidden></button>
          <button type="button" class="BetterX-btn" data-dialog-choice="secondary"></button>
          <button type="button" class="BetterX-btn primary" data-dialog-choice="primary"></button>
        </div>
      </div>
    `;
    overlay.querySelector('.BetterX-dialog-title').textContent = uiText(options.title || 'BetterX 提示');
    overlay.querySelector('.BetterX-dialog-body').innerHTML = options.bodyHtml || '';
    const primary = overlay.querySelector('[data-dialog-choice="primary"]');
    const secondary = overlay.querySelector('[data-dialog-choice="secondary"]');
    const tertiary = overlay.querySelector('[data-dialog-choice="tertiary"]');
    const closeIcon = overlay.querySelector('[data-dialog-close]');
    if (closeIcon && options.showCloseIcon) {
      closeIcon.hidden = false;
      closeIcon.addEventListener('click', () => {
        closeBetterXDialog();
        if (typeof options.onCloseIcon === 'function') options.onCloseIcon();
      });
    }
    primary.textContent = uiText(options.primaryText || '确定');
    secondary.textContent = uiText(options.secondaryText || '取消');
    if (options.tertiaryText) {
      tertiary.hidden = false;
      tertiary.textContent = uiText(options.tertiaryText);
    }
    localizeBetterXTree(overlay);
    primary.addEventListener('click', () => {
      closeBetterXDialog();
      if (typeof options.onPrimary === 'function') options.onPrimary();
    });
    secondary.addEventListener('click', () => {
      closeBetterXDialog();
      if (typeof options.onSecondary === 'function') options.onSecondary();
    });
    tertiary.addEventListener('click', () => {
      closeBetterXDialog();
      if (typeof options.onTertiary === 'function') options.onTertiary();
    });
    state.rootEl.appendChild(overlay);
    setTimeout(() => primary.focus(), 0);
  }

  const SENSITIVE_CONTENT_SETTINGS_URL = 'https://x.com/settings/content_you_see';
  const SENSITIVE_CONTENT_NOTICE_SESSION_KEY = 'betterx_sensitive_content_notice_v1';

  function showAgeBypassEnableNotice() {
    showBetterXDialog({
      bodyHtml: `<p>${escapeHtml(uiText('如果您没有勾选的话，麻烦您勾选上“显示可能含有敏感内容的媒体内容”，大部分成人内容会自动显示'))}</p>`,
      primaryText: '确定',
    });
    const overlay = document.getElementById('BetterX-choice-dialog');
    const secondary = overlay && overlay.querySelector('[data-dialog-choice="secondary"]');
    if (secondary) secondary.hidden = true;
  }

  function navigateToSensitiveContentSettings() {
    try { sessionStorage.setItem(SENSITIVE_CONTENT_NOTICE_SESSION_KEY, '1'); }
    catch (err) { console.error('[BetterX] sensitive content notice state failed:', err); }
    const navigate = () => {
      try {
        if (typeof location.assign === 'function') location.assign(SENSITIVE_CONTENT_SETTINGS_URL);
        else location.href = SENSITIVE_CONTENT_SETTINGS_URL;
      } catch (err) {
        console.error('[BetterX] sensitive content settings navigation failed:', err);
      }
    };
    // 等待设置落盘后再在当前标签页导航，避免切页中断刚开启的开关写入。
    Promise.resolve(state.dbWriteQueue).then(navigate, navigate);
  }

  function maybeShowAgeBypassEnableNotice() {
    if (location.pathname !== '/settings/content_you_see') return false;
    let pending = false;
    try {
      pending = sessionStorage.getItem(SENSITIVE_CONTENT_NOTICE_SESSION_KEY) === '1';
      if (pending) sessionStorage.removeItem(SENSITIVE_CONTENT_NOTICE_SESSION_KEY);
    } catch (err) {
      console.error('[BetterX] sensitive content notice read failed:', err);
    }
    if (!pending) return false;
    showAgeBypassEnableNotice();
    return true;
  }

  function chooseUiLanguage(language) {
    if (!SUPPORTED_UI_LANGUAGES.has(language)) return;
    if (language === UI_LANGUAGE && readUiLanguageOverride() === language) {
      closeBetterXDialog();
      return;
    }
    let saved;
    try {
      if (typeof GM_setValue !== 'function') throw new Error('GM_setValue unavailable');
      saved = GM_setValue(UI_LANGUAGE_OVERRIDE_KEY, language);
    } catch (err) {
      showToast(`⚠️ ${uiText('无法保存语言设置')}`);
      return;
    }
    closeBetterXDialog();
    showToast('正在切换语言并刷新…', 0);
    Promise.resolve(saved).then(() => location.reload()).catch(() => {
      showToast(`⚠️ ${uiText('无法保存语言设置')}`);
    });
  }

  function showLanguageDialog() {
    const options = [
      { value: 'zh-CN', label: '简体中文', code: '简体' },
      { value: 'zh-TW', label: '繁體中文', code: '繁體' },
      { value: 'ja', label: '日本語', code: 'JA' },
      { value: 'en', label: 'English', code: 'EN' },
    ];
    showBetterXDialog({
      title: '选择界面语言',
      bodyHtml: `
        <div class="BetterX-language-options" role="radiogroup" aria-label="${escapeHtml(uiText('选择界面语言'))}">
          ${options.map((item) => `
            <button type="button" class="BetterX-language-option${item.value === UI_LANGUAGE ? ' is-current' : ''}"
              data-ui-language="${escapeHtml(item.value)}" role="radio" aria-checked="${item.value === UI_LANGUAGE ? 'true' : 'false'}">
              <span class="BetterX-language-code">${escapeHtml(item.code)}</span>
              <span>${escapeHtml(item.label)}</span>
              <span class="BetterX-language-check" aria-hidden="true">${item.value === UI_LANGUAGE ? '✓' : ''}</span>
            </button>
          `).join('')}
        </div>
        <p class="BetterX-language-note">选择后页面会刷新，帖子与设置数据不会受到影响。</p>
      `,
      primaryText: '取消',
    });
    const overlay = document.getElementById('BetterX-choice-dialog');
    if (!overlay) return;
    const secondary = overlay.querySelector('[data-dialog-choice="secondary"]');
    if (secondary) secondary.hidden = true;
    overlay.querySelectorAll('[data-ui-language]').forEach((button) => {
      button.addEventListener('click', () => chooseUiLanguage(button.getAttribute('data-ui-language') || ''));
    });
    const current = overlay.querySelector('.BetterX-language-option.is-current');
    if (current) setTimeout(() => current.focus(), 0);
  }

  function setFirefoxCompatibilityChoice(enabled) {
    setSettingsPartial({
      firefoxCompatibility: !!enabled,
      firefoxCompatibilityPrompted: true,
    });
  }

  function reloadAfterFirefoxCompatibilityChange(enabled) {
    setFirefoxCompatibilityChoice(enabled);
    showToast(enabled ? '正在开启 Firefox 兼容模式并刷新…' : '正在关闭 Firefox 兼容模式并刷新…', 0);
    Promise.resolve(state.dbWriteQueue).then(() => location.reload()).catch(() => location.reload());
  }

  function showFirefoxCompatibilityToggleDialog(enable) {
    if (!IS_FIREFOX) {
      showToast('此选项仅用于 Firefox');
      return;
    }
    if (enable) {
      showBetterXDialog({
        title: '开启“兼容 Firefox”？',
        bodyHtml: `
          <p>开启后 BetterX 不再改写页面的 <code>fetch</code> / <code>XMLHttpRequest</code>，可避免部分 Firefox 环境或多个 X 脚本冲突时一直卡在 X 图标。</p>
          <p>以下能力可能降级：</p>
          <ul>
            <li>部分视频 / GIF 无法取得真实下载地址；</li>
            <li>部分年龄限制视频无法内联显示；</li>
            <li>无法从接口响应学习关注关系，主要依靠主页按钮和“正在关注”时间线。</li>
          </ul>
          <p>帖子记录、搜索、面板、内容净化、广告过滤、布局和图片 DOM 兜底不受影响。确认后页面会刷新。</p>
        `,
        primaryText: '开启并刷新',
        secondaryText: '取消',
        onPrimary: () => reloadAfterFirefoxCompatibilityChange(true),
        onSecondary: () => refreshUI({ keepScroll: true }),
      });
      return;
    }
    showBetterXDialog({
      title: '关闭“兼容 Firefox”？',
      bodyHtml: '<p>关闭后将恢复 v1.7 的网络媒体与关注关系采集。如果当前环境曾卡在只显示 X 图标的页面，建议继续保持开启。确认后页面会刷新。</p>',
      primaryText: '关闭并刷新',
      secondaryText: '取消',
      onPrimary: () => reloadAfterFirefoxCompatibilityChange(false),
      onSecondary: () => refreshUI({ keepScroll: true }),
    });
  }

  function maybePromptFirefoxCompatibility() {
    if (!IS_FIREFOX || firefoxCompatibilityMode !== 'unset' || state.settings.firefoxCompatibilityPrompted) return;
    showBetterXDialog({
      title: '检测到 Firefox',
      bodyHtml: `
        <p>请问你在使用 BetterX 时，能否正常进入 X？</p>
        <p>目前已知部分 Firefox 用户会一直卡在<strong>只显示 X 图标</strong>的启动页面，常见于广告过滤、媒体下载等多个 X 脚本同时运行的环境。</p>
        <p>如果遇到异常，请点击 <strong>有异常</strong>，BetterX 会开启<strong>“设置 → 其他功能 → 兼容 Firefox”</strong>。该模式会停用页面网络 Hook；部分视频 / GIF 下载、年龄限制视频和接口关注关系识别可能降级，其他主体功能不受影响。</p>
      `,
      primaryText: '有异常',
      secondaryText: '目前正常',
      onPrimary: () => {
        setFirefoxCompatibilityChoice(true);
        showToast('已开启 Firefox 兼容模式');
      },
      onSecondary: () => {
        setFirefoxCompatibilityChoice(false);
        installNetworkHookTimer();
        showToast('已使用 Firefox 完整功能模式');
      },
    });
  }

  function switchFirefoxCompatibilityFromMenu(enabled) {
    if (!IS_FIREFOX) return;
    writeFirefoxCompatibilityMode(enabled ? 'compat' : 'normal');
    const reload = () => {
      try { location.reload(); } catch (err) { console.error('[BetterX] reload failed:', err); }
    };
    if (!state.settingsLoaded) { reload(); return; }
    state.settings.firefoxCompatibility = !!enabled;
    state.settings.firefoxCompatibilityPrompted = true;
    queueSettingsPersist(['firefoxCompatibility', 'firefoxCompatibilityPrompted']);
    Promise.resolve(state.dbWriteQueue).then(reload).catch(reload);
  }

  function buildFirefoxCompatibilityDiagnostic() {
    const diagnostic = {
      generatedAt: new Date().toISOString(),
      scriptVersion: (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) || '4.5.0',
      userscriptManager: USERSCRIPT_MANAGER || 'unknown',
      userAgent: navigator.userAgent || '',
      page: `${location.origin || ''}${location.pathname || ''}`,
      readyState: document.readyState || '',
      visibilityState: document.visibilityState || '',
      firefoxCompatibilityMode,
      settingsLoaded: !!state.settingsLoaded,
      settingsCompatibilityEnabled: !!state.settings.firefoxCompatibility,
      postsInMemory: state.posts.length,
      mediaRegistrySize: mediaRegistry.size,
      cardRegistrySize: cardRegistry.size,
      followedHandlesSize: followedHandles.size,
      networkHookInstallCounts: { ...networkHookInstallCounts },
      networkHarvestQueueSize: networkHarvestQueue.length,
      networkHarvestQueuedChars,
      networkHarvestDroppedJobs,
      networkHookStatus: { fetch: 'not-inspected', xhrOpen: 'not-inspected', xhrSend: 'not-inspected' },
    };
    // 兼容模式下诊断也不读取 unsafeWindow，避免自救工具反过来触发 Xray 问题。
    if (firefoxCompatibilityMode === 'normal') {
      try {
        const pageWin = getPageWindow();
        diagnostic.networkHookStatus.fetch = !!(pageWin.fetch && pageWin.fetch.__xvHooked);
        const proto = pageWin.XMLHttpRequest && pageWin.XMLHttpRequest.prototype;
        diagnostic.networkHookStatus.xhrOpen = !!(proto && proto.open && proto.open.__xvHooked);
        diagnostic.networkHookStatus.xhrSend = !!(proto && proto.send && proto.send.__xvHooked);
      } catch (error) {
        diagnostic.networkHookStatus.error = String((error && error.message) || error || 'unknown');
      }
    }
    return diagnostic;
  }

  function downloadFirefoxCompatibilityDiagnostic() {
    const diagnostic = buildFirefoxCompatibilityDiagnostic();
    const json = JSON.stringify(diagnostic, null, 2);
    console.info('[BetterX] Firefox compatibility diagnostic:', diagnostic);
    if (!document.body) {
      uiAlert('页面尚未就绪，诊断信息已输出到控制台。');
      return;
    }
    download(`betterx-firefox-diagnostic-${new Date().toISOString().replace(/[:.]/g, '-')}.json`, json);
    if (state.rootEl) showToast('已导出 Firefox 兼容诊断');
  }

  function toggleAppBadgeFromMenu() {
    const hidden = !state.settings.hideAppBadge;
    setSettingsPartial({ hideAppBadge: hidden });
    if (state.rootEl) {
      showToast(hidden
        ? (isMobileBadgeViewport() ? '点击屏幕右侧小蓝条可显示徽标' : '已隐藏应用徽标 · Alt+X 可打开面板')
        : '已显示应用徽标');
    }
  }

  function registerMenuCommands() {
    if (typeof GM_registerMenuCommand !== 'function') return;
    try {
      GM_registerMenuCommand(uiText('BetterX：显示 / 隐藏应用徽标'), toggleAppBadgeFromMenu);
      if (IS_FIREFOX) {
        GM_registerMenuCommand(uiText('BetterX：强制开启 Firefox 兼容模式并刷新'), () => {
          switchFirefoxCompatibilityFromMenu(true);
        });
        GM_registerMenuCommand(uiText('BetterX：恢复 Firefox 完整模式并刷新'), () => {
          switchFirefoxCompatibilityFromMenu(false);
        });
        GM_registerMenuCommand(uiText('BetterX：导出 Firefox 兼容诊断'), downloadFirefoxCompatibilityDiagnostic);
      }
    } catch (err) {
      console.error('[BetterX] register menu commands failed:', err);
    }
  }

  // ── 广告检测 / 屏蔽 ──────────────────────────────────────────────────
  // X 的推广帖特征：article 外层含 [data-testid="placementTracking"] 追踪像素，
  // 且头部有独立的“广告 / Ad / Promoted”标签（不在正文 tweetText 内）。
