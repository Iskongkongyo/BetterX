(async () => {
  const api = window.__test;
  const results = [];
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const check = async (name, fn) => {
    try { results.push({ name, passed: true, ...(await fn()) }); }
    catch (error) { results.push({ name, passed: false, error: String(error.stack || error) }); }
  };
  const articleFor = (id, text) => {
    const article = document.createElement('article');
    article.innerHTML = `<div data-testid="User-Name"><a href="/author"><span>Author</span></a><a href="/author/status/${id}"><time>now</time></a></div><div data-testid="tweetText"></div>`;
    article.querySelector('[data-testid="tweetText"]').textContent = text;
    return article;
  };

  try {
    api.installStyles();
    api.createUI();
    api.state.settingsLoaded = true;
    await api.openDb();
    const first = { id: '123', text: 'post one', displayName: 'Author', username: '@author', note: 'saved note', firstCapturedAt: 1, lastCapturedAt: 1 };
    const second = { ...first, id: '124', text: 'post two', note: '' };
    await api.dbPutPost(first);
    await api.dbPutPost(second);
    api.state.posts = await api.dbGetAllPosts();
    api.rebuildPostIndex();
    api.togglePanel(true);

    await check('cross-tab refresh preserves the editor, focus, selection and draft', async () => {
      api.state.editingNoteId = '123';
      api.refreshUI({ keepScroll: true });
      const input = api.state.listEl.querySelector('.BetterX-note-input');
      input.value = '';
      input.focus();
      assert(document.execCommand('insertText', false, 'unsaved draft just typed'), 'Could not create an editable text history');
      input.setSelectionRange(3, 10, 'backward');
      api.scheduleCrossTabReload('post-changed', '124');
      await api.flushCrossTabReload();
      const current = api.state.listEl.querySelector('.BetterX-note-input');
      assert(current === input, 'The editing node was replaced');
      assert(current.value === 'unsaved draft just typed', 'The draft was overwritten');
      assert(document.activeElement === input, 'Keyboard focus was lost');
      assert(input.selectionStart === 3 && input.selectionEnd === 10, 'The text selection was lost');
      assert(input.selectionDirection === 'backward', 'The selection direction changed');
      assert(document.execCommand('undo') && input.value === '', 'Refresh erased the native undo history');
      assert(document.execCommand('redo') && input.value === 'unsaved draft just typed', 'Refresh erased the native redo history');
      await api.dbPutPost({ ...first, note: 'remote saved note' });
      api.scheduleCrossTabReload('post-changed', '123');
      await api.flushCrossTabReload();
      assert(input.value === 'unsaved draft just typed', 'A remote update to the same post erased the local draft');
      api.state.searchQuery = 'no_matching_post';
      api.refreshUI();
      api.state.searchQuery = '';
      api.refreshUI();
      assert(api.state.listEl.querySelector('.BetterX-note-input').value === 'unsaved draft just typed', 'Filtering out the editor erased its draft');
      api.dispatchPanelAction('cancel-note', null, null);
      assert(!api.state.noteDrafts.has('123'), 'Cancel retained an obsolete draft');
      assert(api.state.listEl.textContent.includes('remote saved note'), 'Cancel did not reveal the newer stored note');
      api.state.editingNoteId = '123';
      api.refreshUI();
      api.state.listEl.querySelector('.BetterX-note-input').value = 'new saved note';
      api.dispatchPanelAction('save-note', null, '123');
      await api.state.dbWriteQueue;
      assert((await api.dbGetAllPosts()).find(post => post.id === '123').note === 'new saved note', 'Saving the draft failed');
      assert(!api.state.noteDrafts.has('123'), 'Save retained an obsolete draft');
      return { sameEditorNode: true, draftAndSelectionPreserved: true };
    });
    api.togglePanel(false);

    await check('real DOM capture saves complete long text while scoring a bounded prefix', async () => {
      Object.assign(api.state.settings, { hideAds: false, hideAdultSpam: true });
      const article = articleFor('201', 'a'.repeat(10000));
      document.querySelector('main').append(article);
      const input = api.getAdultSpamInput(article);
      assert(input.text.length === 2500 && input.fullText.length === 10000, 'Scoring and capture text were not separated');
      api.captureArticle(article);
      await api.state.dbWriteQueue;
      assert((await api.dbGetAllPosts()).find(post => post.id === '201')?.text.length === 10000, 'IndexedDB did not retain the long post');
      article.remove();
      return { scoringCharacters: 2500, storedCharacters: 10000 };
    });

    await check('30 MB backup volumes round-trip through real IndexedDB', async () => {
      Object.assign(api.state.settings, { hideAdultSpam: false, theme: 'dark' });
      api.state.posts = Array.from({ length: 1000 }, (_, i) => ({ id: String(i + 1000), text: '文'.repeat(10000), note: 'memo', firstCapturedAt: i + 1, lastCapturedAt: i + 1 }));
      api.rebuildPostIndex();
      api.backupAll();
      const buttons = [...document.querySelectorAll('[data-backup-part]')];
      assert(buttons.length === 2, 'Large backup did not offer both volumes');
      assert(window.__downloads.length === 0, 'Volumes were generated before the user selected a download');
      buttons.forEach(button => button.click());
      assert(window.__downloads.length === 2, 'Volume download buttons did not produce both files');
      for (const file of window.__downloads) {
        assert(file.blob.size <= 25 * 1024 * 1024, 'A volume exceeds the importer limit');
        const payload = JSON.parse(await file.blob.text());
        assert(payload.backupPart.total === 2, 'Missing volume metadata');
        assert(payload.settings.firefoxCompatibility === undefined, 'Backup changed Firefox portability behavior');
      }
      assert(api.state.importInputEl.multiple, 'The file picker does not allow multiple volumes');
      api.closeBetterXDialog();
      const before = await api.dbGetAllPosts();
      await api.dbDeleteMany(before.map(post => post.id));
      api.state.posts = [];
      api.rebuildPostIndex();
      const promptsBefore = window.__confirmCount;
      const files = window.__downloads.map(file => file.blob);
      assert(await api.importPosts(files), 'The volume import failed');
      const restored = await api.dbGetAllPosts();
      assert(restored.length === 1000, 'Restored backup record count differs');
      assert(restored.every(post => post.text === '文'.repeat(10000) && post.note === 'memo'), 'Restored post content differs');
      assert(window.__confirmCount - promptsBefore === 1, 'Settings were confirmed repeatedly');
      return { parts: files.length, bytes: files.reduce((sum, file) => sum + file.size, 0), restoredRecords: restored.length };
    });

    await check('continuous mutations are captured before a transient post leaves the DOM', async () => {
      Object.assign(api.state.settings, { mediaDownload: false, hideAds: false, hideNfl: false, hideAdultSpam: false, restoreMediaGrid: false, bypassAgeRestriction: false, autoExpandPostText: false, layoutEnabled: false });
      let captures = 0;
      let transientCaptures = 0;
      api.watchCapture(article => { captures++; if (article.dataset.transient) transientCaptures++; });
      const busy = document.createElement('article');
      document.querySelector('main').append(busy);
      api.startObserver();
      const updates = setInterval(() => { const node = document.createElement('span'); node.textContent = 'update'; busy.append(node); }, 40);
      const transient = articleFor('999999', 'transient post');
      transient.dataset.transient = 'true';
      setTimeout(() => document.querySelector('main').append(transient), 80);
      setTimeout(() => transient.remove(), 450);
      await sleep(650);
      clearInterval(updates);
      const duringUpdates = captures;
      await sleep(180);
      api.state.observer.disconnect();
      api.state.observerCleanup();
      api.state.viewObserver?.disconnect();
      await api.state.dbWriteQueue;
      assert(duringUpdates > 0, 'Continuous updates starved capture');
      assert(transientCaptures > 0, 'The transient article was never captured');
      assert((await api.dbGetAllPosts()).some(post => post.id === '999999'), 'The transient post was not persisted');
      busy.remove();
      return { capturesDuringUpdates: duringUpdates, transientCaptures };
    });

    await check('unsafe nested expressions are rejected before browser matching', async () => {
      const expressions = ['((a+))+$', '(?:(?:a+))+$', '((a|aa))+$', 'a*(?:a*)b', 'a*A*A*b'];
      for (const pattern of expressions) {
        assert(!api.isSafeRegexSource(pattern), `Accepted unsafe pattern ${pattern}`);
        assert(!api.keywordRuleMatches(`/${pattern}/`, 'a'.repeat(32) + '!', ''), 'Unsafe keyword reached the regex matcher');
      }
      assert(api.keywordRuleMatches('/cat|dog/', 'a cat', 'a cat'), 'A normal expression no longer works');
      return { rejectedPatterns: expressions.length };
    });

    await check('hidden views defer work and become current when selected', async () => {
      api.state.posts = Array.from({ length: 5000 }, (_, index) => ({
        id: String(80000 + index), text: `post ${index}`,
        firstCapturedAt: 5000 - index, lastCapturedAt: 5000 - index,
      }));
      api.rebuildPostIndex();
      api.togglePanel(true);
      const work = { cards: 0, filters: 0, settings: 0 };
      api.watchViewWork(kind => work[kind]++);
      api.setPanelView('settings');
      assert(work.cards === 0 && work.filters === 0, 'Entering settings rendered hidden posts');
      const hiddenPosts = api.state.listEl.innerHTML;
      api.state.posts[0] = { ...api.state.posts[0], text: 'updated while hidden' };
      api.refreshUI();
      assert(work.cards === 0 && work.filters === 0, 'Settings refresh filtered or rendered hidden posts');
      assert(api.state.listEl.innerHTML === hiddenPosts, 'The hidden posts DOM was rewritten');
      const hiddenNotifications = api.state.notificationListEl.innerHTML;
      api.notificationSubscriptions.set('fresh_account', { id: '901', username: 'fresh_account', displayName: 'Fresh notification', enabled: true });
      api.renderNotificationSubscriptions();
      assert(api.state.notificationListEl.innerHTML === hiddenNotifications, 'Background notification update rendered its hidden list');
      api.setPanelView('notifications');
      assert(api.state.notificationListEl.textContent.includes('Fresh notification'), 'Entering notifications did not render the latest data');
      assert(work.cards === 0 && work.filters === 0, 'Notifications rendered hidden posts');
      const themeBefore = api.state.themeSelectEl.value;
      api.state.settings.theme = 'light';
      api.refreshUI();
      assert(api.state.themeSelectEl.value === themeBefore, 'Notifications refreshed hidden settings');
      api.setPanelView('vault');
      assert(api.state.listEl.textContent.includes('updated while hidden'), 'Returning to posts displayed stale data');
      const visibleCards = work.cards;
      assert(visibleCards > 0 && work.filters === 1, 'The visible posts page was not rendered once');
      api.setPanelView('settings');
      assert(work.cards === visibleCards && work.filters === 1, 'Returning to settings regenerated hidden posts');
      assert(api.state.themeSelectEl.value === 'light', 'Returning to settings did not sync the current control values');
      const before = { ...work };
      api.applySettingsSnapshot({ ...api.state.settings });
      assert(JSON.stringify(work) === JSON.stringify(before), 'An unchanged snapshot regenerated the visible page');
      api.togglePanel(false);
      api.refreshUI();
      assert(JSON.stringify(work) === JSON.stringify(before), 'A closed panel generated page content');
      return { records: 5000, hiddenPostRenders: 0, hiddenFilterPasses: 0, cardsOnEnteringPosts: visibleCards };
    });
    await check('adult-spam filtering preserves benign DOM posts and respects contextual and custom rules', async () => {
      api.state.posts = await api.dbGetAllPosts();
      api.rebuildPostIndex();
      api.setSettingsPartial({maxPosts:5000,hideAdultSpam:true,adultSpamSkipFollowing:false,
        adultSpamCustomRulesEnabled:true,adultSpamKeywords:[],adultSpamWhitelist:[]});
      const texts = ['hosts','central','events','do not stop until','从原定的 9-10 月推迟到 11 月 19 日。',
        '9.1x','9-1x','Python 3.9.1','项目主页更新了','妈妈做了晚饭',
        '成人英语课程，免费领取资料，项目主页有资源','TS NTR 91 69 免费领取，主页有资源 👉 @helper 🔞💦'];
      const articles = texts.map((text,index) => {
        const article = articleFor(String(300000 + index),text);
        const media = document.createElement('div');
        media.dataset.testid = 'tweetPhoto';
        const link = document.createElement('a');
        link.href = 'https://example.invalid/guide';
        link.textContent = 'guide';
        article.append(media,link);
        document.querySelector('main').append(article);
        return article;
      });
      const positive = articleFor('399999','成人视频资源，私信领取');
      document.querySelector('main').append(positive);
      for (const mode of ['balanced','conservative']) {
        api.setSettingsPartial({adultSpamLevel:mode});
        for (const article of articles) {
          api.captureArticle(article);
          assert(!article.classList.contains('BetterX-adult-spam-hidden'), `${mode}: benign post was hidden: ${article.textContent}`);
        }
        api.captureArticle(positive);
        assert(positive.classList.contains('BetterX-adult-spam-hidden'), `${mode}: explicit adult promotion was not hidden`);
      }
      await api.state.dbWriteQueue;
      const stored = await api.dbGetAllPosts();
      assert(texts.every((_text,index) => stored.some(post => post.id === String(300000 + index))), 'Benign posts were excluded from capture');
      assert(!stored.some(post => post.id === '399999'), 'Filtered adult promotion was captured');
      api.setSettingsPartial({adultSpamKeywords:['hosts']});
      assert(articles[0].classList.contains('BetterX-adult-spam-hidden'), 'Explicit user block did not take effect');
      api.setSettingsPartial({adultSpamWhitelist:['author']});
      assert(!articles[0].classList.contains('BetterX-adult-spam-hidden'), 'Allowlist did not override the user block');
      assert(!positive.classList.contains('BetterX-adult-spam-hidden'), 'Allowlist did not restore the adult post');
      api.setSettingsPartial({adultSpamWhitelist:[],adultSpamCustomRulesEnabled:false});
      assert(!articles[0].classList.contains('BetterX-adult-spam-hidden'), 'Disabling custom rules did not restore the benign post');
      assert(positive.classList.contains('BetterX-adult-spam-hidden'), 'Disabling custom rules unexpectedly disabled the built-in filter');
      api.setSettingsPartial({hideAdultSpam:false,adultSpamKeywords:[]});
      assert(!positive.classList.contains('BetterX-adult-spam-hidden'), 'Disabling the built-in filter did not restore its hidden post');
      await api.state.dbWriteQueue;
      for (const article of [...articles,positive]) article.remove();
      return {benignPosts:texts.length,modes:2,benignCaptured:true,adultPromotionFiltered:true,userOverridesVerified:true};
    });
    await check('redesigned reposts distinguish original, reposter and quote when applying follow exemptions', async () => {
      const saved = { ...api.state.settings };
      const card = document.createElement('div');
      card.setAttribute('role', 'article');
      card.dataset.href = '/newposter/status/775101';
      card.setAttribute('aria-labelledby', 'filter-social filter-author filter-time filter-text filter-attachments');
      card.innerHTML = '<article role="none"><div id="filter-social"><svg data-icon="icon-repost-fill"></svg>'
        + '<a href="/sharedby">Example</a></div><article role="none"><div id="filter-author">'
        + '<a href="/newposter">Author</a></div><a id="filter-time" href="/newposter/status/775101">1h</a>'
        + '<span id="filter-text">成人视频资源，私信领取</span>'
        + '<div id="filter-attachments"><article><div lang="zh">quoted text</div></article></div></article></article>';
      const follow = (name, following) => api.harvestFollowingRelationship({
        core: { screen_name: name }, relationship_perspectives: { following },
      });
      try {
        document.querySelector('main').append(card);
        Object.assign(api.state.settings, { hideAdultSpam: true, adultSpamCustomRulesEnabled: true,
          adultSpamSkipFollowing: true, adultSpamSkipFollowingReposts: false, adultSpamWhitelist: [], adultSpamKeywords: [] });
        const post = card.querySelector('#filter-author').closest('article');
        const input = api.getAdultSpamInput(post, api.getStatusLink(post));
        assert(input.username === 'newposter' && input.isRepost && input.reposterUsername === 'sharedby',
          'A nested repost must use the outer social label and the inner author');
        assert(!api.getAdultSpamInput(card.querySelector('#filter-attachments article')).isRepost,
          'The quote inherited the repost context');
        follow('SharedBy', true);
        assert(api.scoreAdultSpam(input).hidden, 'A followed reposter alone should not exempt the original');
        api.state.settings.adultSpamSkipFollowingReposts = true;
        assert(!api.scoreAdultSpam(input).hidden, 'The optional reposter exemption was missed');
        follow('SharedBy', false);
        assert(api.scoreAdultSpam(input).hidden, 'An unfollowed reposter should lose the exemption');
        follow('NewPoster', true);
        assert(!api.scoreAdultSpam(input).hidden, 'Following the original author should exempt this post');
        follow('NewPoster', false);
        api.applyAdultSpamFiltering();
        assert(post.classList.contains('BetterX-adult-spam-hidden'), 'The labeled body should be filtered without a lang attribute');
        api.setSettingsPartial({ adultSpamWhitelist: ['newposter'] });
        assert(!post.classList.contains('BetterX-adult-spam-hidden'), 'Whitelisting the original must restore it');
      } finally {
        card.remove();
        api.applySettingsSnapshot(saved);
        await api.state.dbWriteQueue;
      }
    });

    await check('age masks respect body and quote ownership, late media, virtual row reuse and disabling', async () => {
      const saved = { ...api.state.settings };
      const card = document.createElement('div');
      card.setAttribute('role', 'article');
      card.dataset.href = '/fixture/status/775201';
      card.setAttribute('aria-labelledby', 'age-author age-time age-text age-attachments');
      card.innerHTML = '<article role="none"><div><div id="age-author"><a href="/fixture">Author</a></div>'
        + '<a id="age-time" href="/fixture/status/775201">1h</a><div lang="zh"><span id="age-text">如何设置敏感内容提示</span></div>'
        + '<div role="group"><button>Reply</button></div></div></article>';
      const post = card.querySelector('article');
      const group = post.querySelector('[role="group"]');
      const attachments = document.createElement('div');
      attachments.id = 'age-attachments';
      const photo = { type: 'photo', media_url_https: 'https://pbs.twimg.com/media/fixtureAge.jpg' };
      try {
        Object.assign(api.state.settings, { mediaDownload: false, bypassAgeRestriction: true });
        document.querySelector('main').append(card);
        api.registerMedia('775201', [photo]);
        api.unlockAgeRestricted(post);
        assert(!post.querySelector('.BetterX-mask-hidden, .BetterX-unlocked'), 'A discussion of sensitive content is not a mask');
        group.before(attachments);
        attachments.innerHTML = '<article><span>年龄限制</span><button>显示</button></article>';
        api.unlockAgeRestricted(post);
        assert(!post.querySelector('.BetterX-unlocked'), 'A nested warning cannot replace the outer post');
        attachments.innerHTML = '<div><p>此媒体可能包含敏感内容</p><button>显示</button></div>';
        api.unlockAgeRestricted(post);
        api.unlockAgeRestricted(post);
        const image = post.querySelector('.BetterX-unlocked img');
        assert(image && image.src.includes('name=orig') && image.closest('a').pathname === '/fixture/status/775201/photo/1',
          'The photo should be full size and open its own post');
        image.loading = 'eager';
        await image.decode();
        assert(image.naturalWidth && post.querySelectorAll('.BetterX-unlocked').length === 1, 'Repeated scans must preserve one image grid');
        assert(!group.closest('.BetterX-mask-hidden') && !post.querySelector('#age-text').closest('.BetterX-mask-hidden')
          && getComputedStyle(attachments).display === 'none', 'Only the media block should be hidden');
        card.dataset.href = '/fixture/status/775202';
        post.querySelector('#age-time').href = card.dataset.href;
        api.unlockAgeRestricted(post);
        assert(!image.isConnected && getComputedStyle(attachments).display !== 'none',
          'A reused card must not display old media while waiting');
        const url = 'https://video.twimg.com/ext_tw_video/775202/vid/fixture.mp4';
        api.registerMedia('775202', [{ type: 'video', video_info: { variants: [{ url, content_type: 'video/mp4' }] } }]);
        const video = post.querySelector('.BetterX-unlocked video');
        assert(video?.src === url && video.playsInline && video.controls, 'Late MP4 registration must retry with downloads off');
        attachments.replaceChildren();
        api.unlockAgeRestricted(post);
        assert(!video.isConnected && !post.querySelector('.BetterX-mask-hidden'), 'A removed warning must restore native content');
        attachments.innerHTML = '<span>Age-restricted</span>';
        api.unlockAgeRestricted(post);
        assert(post.querySelector('.BetterX-unlocked video'), 'An English warning should trigger the replacement');
        const stillWaiting = articleFor('775203', 'Ordinary body');
        stillWaiting.insertAdjacentHTML('beforeend', '<div><span>敏感媒体</span><button>显示</button></div>');
        card.append(stillWaiting);
        api.unlockAgeRestricted(stillWaiting);
        assert(api.waitingAgeMedia.has(stillWaiting), 'An unresolved mask should wait for matching media');
        api.state.settings.bypassAgeRestriction = false;
        api.applyAgeBypass();
        api.registerMedia('775203', [photo]);
        assert(!stillWaiting.querySelector('.BetterX-unlocked'), 'Late media must not reactivate a disabled feature');
        assert(!post.querySelector('.BetterX-mask-hidden, .BetterX-unlocked') && !api.waitingAgeMedia.size,
          'Disabling the setting must clear all replacements and pending media');
      } finally {
        card.remove();
        Object.assign(api.state.settings, saved);
        api.applyAgeBypass();
      }
    });
    await check('desktop icon position survives viewport changes and cancelled drags', async () => {
      const frame = document.createElement('iframe');
      frame.style.cssText = 'width:900px;height:600px;border:0';
      frame.srcdoc = '<!doctype html><html lang="zh-CN"><script>window.GM_getValue=(_key,fallback)=>fallback;</script><script src="/userscript.js"></script><body></body></html>';
      document.body.append(frame);
      let local;
      try {
        await new Promise(resolve => frame.addEventListener('load', resolve, {once:true}));
        const win = frame.contentWindow;
        local = win.__test;
        local.installStyles();
        local.createUI();
        local.setSettingsPartial({useMobileBadgeOnDesktop:true,badgePos:{left:800,bottom:80}});
        const badge = local.state.badgeEl;
        const emit = (type, dx=0, dy=0, pointerId=1) => badge.dispatchEvent(new win.PointerEvent(type, {
          bubbles:true, pointerId, button:0, isPrimary:true, clientX:830+dx, clientY:490+dy,
        }));
        emit('pointerdown'); emit('pointermove',10,-20); emit('pointerup',10,-20);
        await local.state.dbWriteQueue;
        const saved = (await local.dbGetSetting('settings')).badgePos;
        assert(Number.isFinite(saved.right), 'The saved edge was lost during IndexedDB persistence');
        const initial = badge.getBoundingClientRect();
        const right = win.innerWidth - initial.right;
        assert(Math.abs(initial.left-810)<1, 'Desktop drag did not reach the intended location');
        frame.style.width = '1600px';
        await sleep(50);
        local.repositionBadge();
        assert(Math.abs(win.innerWidth-badge.getBoundingClientRect().right-right)<1,
          'Widening the desktop viewport moved the icon away from its saved right edge');
        local.setSettingsPartial({useMobileBadgeOnDesktop:false});
        assert(Math.abs(win.innerWidth-badge.getBoundingClientRect().right-right)<1,
          'Switching to a text badge measured the old icon content');
        local.setSettingsPartial({useMobileBadgeOnDesktop:true});
        frame.style.width = '390px'; await sleep(50); local.repositionBadge();
        assert(local.state.rootEl.classList.contains('BetterX-mobile'), 'The mobile breakpoint was not entered');
        frame.style.width = '1600px'; await sleep(50); local.repositionBadge();
        assert(Math.abs(win.innerWidth-badge.getBoundingClientRect().right-right)<1,
          'A temporary mobile viewport overwrote the desktop location');
        // Simulate a reload by applying only the persisted position to a new UI.
        local.state.rootEl.remove(); local.createUI();
        local.setSettingsPartial({badgePos:saved});
        assert(Math.abs(win.innerWidth-local.state.badgeEl.getBoundingClientRect().right-right)<1,
          'Reloading at a different viewport width lost the saved edge');
        const currentBadge = local.state.badgeEl;
        const point = currentBadge.getBoundingClientRect();
        for (const [type, dx] of [['pointerdown',0],['pointermove',-150],['pointercancel',-150]]) {
          currentBadge.dispatchEvent(new win.PointerEvent(type, {bubbles:true,pointerId:2,button:0,isPrimary:true,clientX:point.left+20+dx,clientY:point.top+20}));
        }
        assert(JSON.stringify(local.state.settings.badgePos)===JSON.stringify(saved), 'A cancelled drag overwrote the saved position');
        assert(Math.abs(currentBadge.getBoundingClientRect().left-point.left)<1, 'A cancelled drag did not restore the saved position');
        const pointer = (type, id, button, x) => currentBadge.dispatchEvent(new win.PointerEvent(type, {
          bubbles:true,pointerId:id,button,isPrimary:true,clientX:x,clientY:point.top+20,
        }));
        pointer('pointerdown',3,2,point.left+20); pointer('pointermove',3,2,point.left-100); pointer('pointerup',3,2,point.left-100);
        assert(JSON.stringify(local.state.settings.badgePos)===JSON.stringify(saved), 'The secondary mouse button moved the icon');
        pointer('pointerdown',4,0,point.left+20); pointer('pointermove',5,0,point.left-100); pointer('pointerup',5,0,point.left-100);
        assert(Math.abs(currentBadge.getBoundingClientRect().left-point.left)<1, 'Another pointer moved the active drag');
        pointer('pointercancel',4,0,point.left+20);
        local.setSettingsPartial({badgePos:{left:20,bottom:80,right:1516}});
        frame.style.width='900px'; await sleep(50); local.repositionBadge();
        assert(Math.abs(currentBadge.getBoundingClientRect().left-20)<1, 'The saved left edge was not preserved');
        local.setSettingsPartial({badgePos:{left:810,bottom:100,right:26}});
        frame.style.width='680px'; await sleep(50); local.repositionBadge();
        assert(Math.abs(win.innerWidth-currentBadge.getBoundingClientRect().right-26)<1, 'A narrow desktop viewport lost the right edge');
        frame.style.width='390px'; await sleep(50);
        local.setSettingsPartial({useMobileBadgeHandle:true,mobileBadgeHandleTop:150});
        const touch = (type, id, y) => currentBadge.dispatchEvent(new win.PointerEvent(type, {
          bubbles:true,pointerId:id,button:0,isPrimary:true,pointerType:'touch',clientX:385,clientY:y,
        }));
        touch('pointerdown',6,180); await sleep(480); touch('pointermove',6,330); touch('pointercancel',6,330);
        assert(local.state.settings.mobileBadgeHandleTop===150 && local.state.rootEl.style.top==='150px',
          'Cancelling a mobile handle drag did not retain the saved position');
        touch('pointerdown',7,180); await sleep(480); touch('pointermove',7,330); touch('pointerup',7,330);
        assert(local.state.settings.mobileBadgeHandleTop>150, 'A completed mobile handle drag was not saved');
        assert(local.state.settings.badgePos.right===26, 'Dragging the mobile handle overwrote the desktop position');
        return {savedRight:right,viewportWidths:[900,1600,390,1600,900,680,390],indexedDbAndCancelVerified:true,mobileHandleVerified:true};
      } finally {
        if (local) { await local.state.dbWriteQueue; (await local.openDb()).close(); }
        frame.remove();
      }
    });

    await check('quiet downloads hide only the badge task indicator and restore it immediately', async () => {
      api.setSettingsPartial({silentDownload:false});
      const job = {id:'quiet-download',status:'downloading',baseName:'sample',createdAt:1,updatedAt:1,
        itemProgress:[{loaded:25,total:100,totalKnown:true}],items:[{}]};
      api.downloadJobs.set(job.id,job);
      const controls = document.createElement('div');
      controls.className = 'BetterX-download-controls'; controls.dataset.statusId = job.id;
      controls.innerHTML = '<button class="BetterX-dl-btn"></button><button class="BetterX-dl-cancel"></button>';
      document.querySelector('main').append(controls);
      const visible = element => !element.hidden && getComputedStyle(element).display !== 'none';
      try {
        api.refreshDownloadUi();
        assert(visible(api.state.downloadPillEl), 'The default download indicator was hidden');
        api.toggleDownloadPopover(true);
        assert(visible(api.state.downloadPopoverEl), 'The task popover did not open');
        api.setPanelView('settings'); api.togglePanel(true);
        const toggle = document.querySelector('#BetterX-silent-download');
        assert(toggle && !toggle.checked, 'The quiet toggle is missing or enabled by default');
        toggle.checked = true; toggle.dispatchEvent(new Event('change',{bubbles:true}));
        await api.state.dbWriteQueue; await sleep(40);
        assert(api.state.settings.silentDownload===true, 'The quiet toggle did not update settings');
        assert((await api.dbGetSetting('settings')).silentDownload===true, 'Quiet mode was not saved in IndexedDB');
        assert(!visible(api.state.downloadPillEl) && !visible(api.state.downloadPopoverEl), 'Quiet mode left badge task UI visible');
        api.toggleDownloadPopover(true);
        assert(!visible(api.state.downloadPopoverEl), 'The task popover could reopen while quiet');
        assert(!controls.querySelector('.BetterX-dl-cancel').hidden, 'Quiet mode removed the post cancel control');
        job.itemProgress[0].loaded=75; api.refreshDownloadUi();
        assert(controls.querySelector('.BetterX-dl-btn').textContent==='75%', 'Post download progress stopped updating');
        assert(api.downloadJobs.get(job.id)===job && job.status==='downloading', 'Quiet mode changed the active job');
        toggle.checked=false; toggle.dispatchEvent(new Event('change',{bubbles:true})); await sleep(40);
        assert(visible(api.state.downloadPillEl), 'Turning quiet mode off did not restore the current task');
        assert(api.state.downloadPillEl.textContent.includes('75%'), 'The restored indicator has stale progress');
        assert(!visible(api.state.downloadPopoverEl), 'Turning quiet mode off reopened the old popover');
        api.applySettingsSnapshot({...api.state.settings,silentDownload:true}); await sleep(40);
        assert(!visible(api.state.downloadPillEl), 'Restored settings did not hide the indicator');
        api.applySettingsSnapshot({...api.state.settings,silentDownload:false}); await sleep(40);
        assert(visible(api.state.downloadPillEl), 'Restored settings did not show the indicator');
        job.status='done'; api.refreshDownloadUi();
        api.setSettingsPartial({silentDownload:true}); await sleep(40);
        assert(!visible(api.state.downloadPillEl), 'Quiet mode showed the completed task');
        api.state.rootEl.classList.add('BetterX-mobile'); api.refreshDownloadUi();
        assert(!visible(api.state.downloadPillEl), 'Quiet mode left the mobile task indicator visible');
        api.setSettingsPartial({silentDownload:false}); api.togglePanel(false); await sleep(40);
        assert(visible(api.state.downloadPillEl), 'The mobile indicator did not return when quiet mode was disabled');
        return {defaultEnabled:false,inFlightToggle:true,postProgressAndCancelPreserved:true,restoredSettingsVerified:true};
      } finally {
        api.downloadJobs.delete(job.id); controls.remove();
        api.state.rootEl.classList.remove('BetterX-mobile');
        api.setSettingsPartial({silentDownload:false}); api.togglePanel(false); api.refreshDownloadUi();
      }
    });
    await check('redesigned cards keep author links, repost hiding and semantic timeline layout working', async () => {
      const previous = { ...api.state.settings };
      const previousUrl = location.href;
      const legacyPrimary = document.querySelector('[data-testid="primaryColumn"]');
      const originalGetValue = window.GM_getValue;
      const host = document.createElement('div');
      host.innerHTML = '<nav style="width:160px"><a href="/home">Home</a><a href="/notifications">Notifications</a></nav>'
        + '<div style="display:flex"><main style="width:380px"><ul></ul></main>'
        + '<aside style="width:240px">Sidebar</aside></div><aside data-unrelated>Other panel</aside>';
      const main = host.querySelector('main');
      const nav = host.querySelector('nav');
      const sidebar = host.querySelector('aside');
      const other = host.querySelector('[data-unrelated]');
      const card = document.createElement('div');
      card.setAttribute('role', 'article');
      card.setAttribute('data-href', '/newauthor/status/750101');
      card.setAttribute('aria-labelledby', 'modern-social modern-author modern-time');
      card.innerHTML = '<a href="/newauthor/status/750101" aria-hidden="true"></a>'
        + '<article role="none"><div id="modern-social"><a href="/reposter">Somebody 已转帖</a></div>'
        + '<article role="none"><div style="display:flex;gap:8px"><div id="modern-author">'
        + '<a href="/newauthor"><div dir="auto">New Author</div></a></div>'
        + '<a id="modern-time" href="/newauthor/status/750101">12月18日</a>'
        + '<button aria-haspopup="menu" data-slot="xds-menu-trigger" style="width:30px;height:30px">'
        + '<svg><use href="#icon-more-dots-hor"></use></svg></button></div>'
        + '<div lang="zh">Post text</div></article></article>';
      const visible = node => getComputedStyle(node).display !== 'none';
      const until = async (predicate, message) => {
        for (let i = 0; i < 35 && !predicate(); i++) await sleep(30);
        assert(predicate(), message);
      };
      const authorButton = () => card.querySelector('.BetterX-author-links');
      try {
        legacyPrimary?.removeAttribute('data-testid');
        document.body.append(host);
        window.history.replaceState(null, '', '/home');
        window.GM_getValue = (key, fallback) => key === 'betterx_author_links:newauthor'
          ? { links: [{ href: 'https://example.test/', label: 'example.test' }], expiresAt: Date.now() + 60000 }
          : originalGetValue(key, fallback);
        api.setSettingsPartial({
          authorLinksEnabled: true, hideReposts: false, hideAds: false, hideAdultSpam: false,
          layoutEnabled: true, layoutAutoWidth: false, timelineWidth: 520, layoutHideLeftbar: false,
          layoutHideSidebar: false, layoutFillCenter: false, skipSources: [],
        });
        api.startObserver();
        const item = document.createElement('li');
        item.append(card);
        main.querySelector('ul').append(item);
        await until(() => authorButton() && main.classList.contains('BetterX-layout-primary'),
          'A late redesigned card needs the author link and layout bindings');
        const post = api.state.posts.find(entry => entry.id === '750101');
        assert(post?.displayName === 'New Author' && post.timeLabel === '12月18日',
          'Archive must use the redesigned author and time labels');
        assert(card.querySelectorAll('.BetterX-author-links').length === 1, 'The nested articles must share one author button');
        const timeLink = card.querySelector('#modern-time');
        timeLink.setAttribute('href', '/newauthor/status/750102');
        await until(() => !authorButton(), 'An identity change must clear the old author control while the card is being reused');
        assert(!api.state.posts.some(entry => entry.id === '750102'), 'A partially reused card must not archive the old content under the new ID');
        timeLink.setAttribute('href', '/newauthor/status/750101');
        await until(() => authorButton(), 'Restoring the post identity must restore the cached author link');

        window.history.replaceState(null, '', '/newauthor/status/750101');
        api.refreshAuthorLinks();
        await until(() => authorButton() && !authorButton().dataset.betterxAuthorLinks,
          'The redesigned detail page must show its author link');
        window.history.replaceState(null, '', '/home');
        api.refreshAuthorLinks();

        api.setSettingsPartial({ layoutHideLeftbar: true, layoutHideSidebar: true, hideReposts: true });
        assert(!visible(nav) && !visible(sidebar) && visible(other) && visible(main), 'Layout must hide only the semantic sidebars');
        assert(!visible(card), 'The repost marker on the outer card must hide the entire card');
        card.querySelector('#modern-social').remove();
        await until(() => visible(card), 'A reused card without the repost marker must reappear');
        api.setSettingsPartial({ layoutEnabled: false });
        assert(visible(nav) && visible(sidebar), 'Disabling wide layout must restore both sidebars');
      } finally {
        api.state.observer?.disconnect(); api.state.observerCleanup?.(); api.state.viewObserver?.disconnect();
        window.GM_getValue = originalGetValue;
        window.history.replaceState(null, '', previousUrl);
        host.remove();
        legacyPrimary?.setAttribute('data-testid', 'primaryColumn');
        api.applySettingsSnapshot(previous);
        await api.state.dbWriteQueue;
      }
    });

    await check('the native app-frame grids release sidebar tracks and measure unmodified X widths', async () => {
      const previous = { ...api.state.settings };
      const host = document.createElement('div');
      host.style.width = '1440px';
      host.innerHTML = '<div data-app-frame style="--fixture-left:256px;--fixture-main:600px">'
        + '<div data-fixture-outer><div data-app-frame-nav><div><a href="/home">X</a>'
        + '<nav><a href="/home">Home</a><a href="/explore">Explore</a></nav>'
        + '<a href="/compose/post">Compose</a><button>Account</button></div></div>'
        + '<div data-fixture-content><main><div class="max-w-[var(--x-timeline-max-width,600px)]">Timeline</div></main>'
        + '<aside>Right sidebar</aside></div></div></div>';
      const frame = host.querySelector('[data-app-frame]');
      const nav = host.querySelector('[data-app-frame-nav]');
      const main = host.querySelector('main');
      const feed = main.firstElementChild;
      const sidebar = host.querySelector('aside');
      const native = document.createElement('style');
      native.textContent = '[data-app-frame]{box-sizing:border-box;width:100%;max-width:1280px;margin:auto}'
        + '[data-fixture-outer]{display:grid;grid-template-columns:auto minmax(0,1fr)}'
        + '[data-app-frame-nav]>div{width:var(--fixture-left)}'
        + '[data-fixture-content]{display:grid;grid-column:2;grid-template-columns:var(--fixture-main) minmax(0,1fr);min-width:0}'
        + '[data-fixture-content]>main{width:100%;max-width:var(--fixture-main);min-width:0}'
        + '[data-fixture-content]>main>div{width:100%;max-width:var(--x-timeline-max-width,var(--fixture-main));min-height:100px}';
      const width = element => Math.round(element.getBoundingClientRect().width);
      const visible = element => getComputedStyle(element).display !== 'none';
      const near = (actual, expected, message) => assert(Math.abs(actual - expected) <= 1, message + ': ' + actual + ' vs ' + expected);
      try {
        document.head.append(native);
        document.body.append(host);
        api.setSettingsPartial({ layoutEnabled: true, layoutAutoWidth: true, layoutHideLeftbar: false, layoutHideSidebar: false,
          layoutFillCenter: false, layoutCleanNavigation: false, layoutHideMessageGrok: false });
        near(api.state.detectedTimelineWidth, 600, 'The native timeline width must be detected');
        near(api.state.detectedLeftbarWidth, 256, 'The full left rail width must be detected');
        const right = width(sidebar);
        api.setSettingsPartial({ layoutHideLeftbar: true });
        assert(!visible(nav) && visible(sidebar), 'The whole left rail, including logo and account, must be hidden');
        near(width(main), width(frame) - right, 'Hiding left must release its grid column');
        near(width(feed), width(main), 'The nested timeline cap must also expand');
        near(width(sidebar), right, 'The remaining right rail should retain its native width');

        api.setSettingsPartial({ layoutHideLeftbar: false, layoutHideSidebar: true });
        assert(visible(nav) && !visible(sidebar), 'The left rail should be restored while hiding right');
        near(width(main), width(frame) - 256, 'Hiding right must release its inner grid column');
        api.setSettingsPartial({ layoutFillCenter: true });
        assert(!visible(nav) && !visible(sidebar), 'Fill center must hide both sidebars');
        near(width(main), width(host), 'Fill center must release both grids and the app-frame cap');
        near(width(feed), width(host), 'The actual feed must use the full available width');
        near(api.state.detectedTimelineWidth, 600, 'Expanded width must not replace the original width in the settings');

        api.setSettingsPartial({ layoutFillCenter: false, layoutHideSidebar: false });
        frame.style.setProperty('--fixture-left', '72px');
        frame.style.setProperty('--fixture-main', '540px');
        for (let i = 0; i < 30 && api.state.detectedLeftbarWidth !== 72; i++) await sleep(30);
        near(api.state.detectedLeftbarWidth, 72, 'The responsive icon rail must be reread');
        near(api.state.detectedTimelineWidth, 540, 'A native timeline resize must update the width setting');
        api.setSettingsPartial({ layoutAutoWidth: false, layoutHideLeftbar: false, layoutHideSidebar: false,
          timelineWidth: 550, leftbarWidth: 180 });
        near(width(nav), 180, 'Manual width must apply to the entire left rail');
        near(width(feed), 550, 'Manual width must apply to the feed and its inner cap');
        api.setSettingsPartial({ layoutAutoWidth: true, layoutFillCenter: true });
        near(api.state.detectedLeftbarWidth, 72, 'Manual-to-auto must measure the original rail even with both sides hidden');
        near(api.state.detectedTimelineWidth, 540, 'Manual-to-auto must measure the original center before expansion');
        api.setSettingsPartial({ layoutEnabled: false });
        assert(visible(nav) && visible(sidebar) && !frame.classList.contains('BetterX-layout-app-frame'),
          'Disabling wide layout must remove its layout bindings');
        near(width(nav), 72, 'The native responsive rail must be restored');
        near(width(feed), 540, 'The native feed width must be restored');
      } finally {
        host.remove(); native.remove(); api.applySettingsSnapshot(previous); await api.state.dbWriteQueue;
      }
    });

    await check('redesigned layout controls hide the floating docks and simplify navigation independently', async () => {
      const previous = { ...api.state.settings };
      const fixture = document.createElement('div');
      fixture.innerHTML = '<nav aria-label="主要"><a href="/home">Home</a><a href="/explore">Explore</a>'
        + '<a href="/i/chat" data-part="chat-nav">Chat</a><a href="/i/grok" data-part="grok-nav">Grok</a>'
        + '<a href="/i/history" data-part="history">History</a><a href="/i/jf/creators/studio" data-part="studio">Creator Studio</a>'
        + '<a href="/i/premium_sign_up" data-part="premium-nav">Premium</a>'
        + '<button data-part="home-more">More</button></nav>'
        + '<aside><section data-part="premium"><div><h2>订阅 Premium</h2><p>Learn about Premium</p>'
        + '<a href="/i/premium_sign_up" data-slot="xds-button">订阅</a></div></section>'
        + '<nav aria-label="页脚" data-part="footer"><a href="/tos">Terms</a></nav>'
        + '<div data-part="other">Other content</div></aside>'
        + '<div data-part="grok-dock" data-slot="xds-dock-window">'
        + '<button data-slot="xds-dock-launcher"><svg data-icon="icon-logo-grok"></svg></button>'
        + '<div data-slot="xds-dock-panel" aria-label="Grok"></div></div>'
        + '<div data-part="chat-dock" data-slot="xds-dock-window">'
        + '<button data-slot="xds-dock-launcher"><svg data-icon="icon-chat"></svg></button>'
        + '<div data-slot="xds-dock-panel" aria-label="聊天" hidden></div></div>'
        + '<div data-part="other-dock" data-slot="xds-dock-window"><button data-slot="xds-dock-launcher">Other</button></div>'
        + '<nav aria-label="Personal links"><a data-part="other-link" href="/i/jf/creators/studio">Related link</a></nav>'
        + '<article><button data-part="post-grok"><svg data-icon="icon-logo-grok"></svg></button>'
        + '<nav data-part="post-footer" aria-label="页脚">Embedded navigation</nav></article>';
      document.body.append(fixture);
      const part = name => fixture.querySelector('[data-part="' + name + '"]');
      const visible = name => getComputedStyle(part(name)).display !== 'none';
      const navHidden = ['studio', 'premium-nav', 'premium', 'footer'];
      const preserved = ['chat-nav', 'grok-nav', 'history', 'home-more', 'other-dock', 'other-link', 'other', 'post-grok', 'post-footer'];
      try {
        api.setSettingsPartial({ layoutEnabled: true, layoutCleanNavigation: true, layoutHideMessageGrok: false,
          layoutHideLeftbar: false, layoutHideSidebar: false, layoutFillCenter: false, hideAds: false });
        assert(navHidden.every(name => !visible(name)), 'The redesigned navigation, Premium card and footer must be simplified');
        assert(['grok-dock', 'chat-dock', ...preserved].every(visible), 'Navigation cleanup hid unrelated controls');

        api.startObserver();
        part('studio').href = '/home';
        assert(visible('studio'), 'A reused navigation link should be restored');
        part('premium').querySelector('a').href = '/home';
        for (let i = 0; i < 20 && !visible('premium'); i++) await sleep(30);
        assert(visible('premium'), 'A reused Premium card must be restored');
        part('studio').href = '/i/jf/creators/studio';
        part('premium').querySelector('a').href = '/i/premium_sign_up';
        for (let i = 0; i < 20 && visible('premium'); i++) await sleep(30);
        assert(navHidden.every(name => !visible(name)), 'Dynamically rebuilt links should be simplified again');

        api.setSettingsPartial({ layoutCleanNavigation: false, layoutHideMessageGrok: true });
        assert(navHidden.every(visible), 'Turning off navigation cleanup must restore the sidebar and footer');
        assert(!visible('grok-dock') && !visible('chat-dock') && preserved.every(visible), 'Only the two floating docks should be hidden');
        part('grok-dock').querySelector('button').remove();
        assert(!visible('grok-dock'), 'An expanded dock without its launcher should still be hidden');
        api.setSettingsPartial({ layoutHideMessageGrok: false });
        assert(visible('grok-dock') && visible('chat-dock'), 'Turning off dock hiding must restore both windows');
      } finally {
        api.state.observer?.disconnect(); api.state.observerCleanup?.(); api.state.viewObserver?.disconnect();
        fixture.remove(); api.applySettingsSnapshot(previous); await api.state.dbWriteQueue;
      }
    });

    await check('navigation cleanup preserves Bookmarks and Likes tabs on history pages', async () => {
      const previousUrl = location.href;
      const { layoutEnabled, layoutCleanNavigation } = api.state.settings;
      const fixture = document.createElement('div');
      fixture.innerHTML = '<nav role="navigation" aria-label="主导航">'
        + '<a href="/i/history" data-nav-bookmarks><div dir="ltr">书签</div></a></nav>'
        + '<nav role="navigation" aria-label="历史时间线"><div role="tablist" data-testid="ScrollSnap-List">'
        + '<div role="presentation"><a role="tab" href="/i/history" data-history-bookmarks class="BetterX-layout-clean-hidden">'
        + '<div dir="ltr"><span>书签</span></div></a></div>'
        + '<div role="presentation"><a role="tab" href="/i/history/likes" data-history-likes><div dir="ltr">喜欢</div></a></div>'
        + '</div></nav>';
      document.querySelector('main').append(fixture);
      const bookmarks = fixture.querySelector('[data-history-bookmarks]');
      const likes = fixture.querySelector('[data-history-likes]');
      const navBookmarks = fixture.querySelector('[data-nav-bookmarks]');
      const tabList = fixture.querySelector('[role="tablist"]');
      const visible = tab => getComputedStyle(tab).display !== 'none';
      try {
        window.history.replaceState(null, '', '/i/history');
        api.setSettingsPartial({ layoutEnabled: true, layoutCleanNavigation: true });
        assert(visible(bookmarks) && visible(likes), 'Old hide marker must be cleared from the history tabs');
        assert(!visible(navBookmarks), 'The simplified navigation should still hide the main Bookmarks entry');

        api.startObserver();
        window.history.replaceState(null, '', '/i/history/likes');
        const updated = bookmarks.cloneNode(true);
        updated.classList.add('BetterX-layout-clean-hidden');
        bookmarks.replaceWith(updated);
        for (let i = 0; i < 20 && !visible(updated); i++) await sleep(30);
        assert(tabList.contains(updated) && visible(updated) && visible(likes) && !visible(navBookmarks),
          'A history tab rerender must preserve both tabs without restoring the main navigation link');
      } finally {
        api.state.observer?.disconnect();
        api.state.observerCleanup?.();
        api.state.viewObserver?.disconnect();
        fixture.remove();
        window.history.replaceState(null, '', previousUrl);
        api.setSettingsPartial({ layoutEnabled, layoutCleanNavigation });
        await api.state.dbWriteQueue;
      }
    });

    await check('media grid reports extra items on the fourth tile and keeps its preview link usable', async () => {
      const previous = { ...api.state.settings };
      const host = document.createElement('article');
      host.style.cssText = 'position:fixed;top:16px;left:16px;width:360px;z-index:2147483646';
      host.innerHTML = '<div><nav role="navigation"><div data-testid="ScrollSnap-SwipeableList">'
        + '<div data-testid="ScrollSnap-List"><span hidden></span></div></div></nav></div>';
      const list = host.querySelector('[data-testid="ScrollSnap-List"]');
      const overflow = 'data-betterx-media-grid-overflow';
      const items = () => [...list.children].filter((child) => child.getAttribute('role') === 'presentation');
      const countOnFourth = () => items()[3]?.getAttribute(overflow) ?? null;
      const add = (index) => {
        const tile = document.createElement('div');
        tile.setAttribute('role', 'presentation');
        tile.innerHTML = '<div><div><a style="display:block;width:100%;height:100%;background:#617f9a" href="/grid/status/1919/photo/'
          + index + '">Open media ' + index + '</a></div></div>';
        list.appendChild(tile);
        return tile;
      };
      const waitForCount = async (expected) => {
        for (let attempt = 0; attempt < 30 && countOnFourth() !== expected; attempt++) await sleep(50);
        assert(countOnFourth() === expected, 'Unexpected overflow count: ' + countOnFourth());
      };
      try {
        api.applySettingsSnapshot({ ...previous, restoreMediaGrid: false, mediaDownload: false });
        for (let index = 1; index <= 6; index++) add(index);
        api.startObserver();
        document.body.appendChild(host);
        assert(!list.querySelector('[' + overflow + ']'), 'Grid disabled should not show an overflow badge');
        api.applySettingsSnapshot({ ...api.state.settings, restoreMediaGrid: true });

        const originalFourth = items()[3];
        assert(countOnFourth() === '+2', 'Six media items should display +2 on the fourth tile');
        assert(items().slice(0, 4).every((tile) => getComputedStyle(tile).display !== 'none'), 'A visible tile was hidden');
        assert(items().slice(4).every((tile) => getComputedStyle(tile).display === 'none'), 'Extras still occupy the grid');
        const badge = getComputedStyle(originalFourth, '::after');
        assert(badge.content === '"+2"' && badge.right === '8px' && badge.bottom === '8px',
          'The overflow badge was not rendered in the bottom-right corner');
        const box = originalFourth.getBoundingClientRect();
        const link = originalFourth.querySelector('a');
        const hit = document.elementFromPoint(box.right - 14, box.bottom - 14);
        assert(badge.pointerEvents === 'none' && hit?.closest('a') === link, 'The badge intercepted the preview link');

        add(7);
        await waitForCount('+3');
        list.prepend(originalFourth);
        for (let attempt = 0; attempt < 30 && countOnFourth() !== '+3'; attempt++) await sleep(50);
        assert(countOnFourth() === '+3' && !originalFourth.hasAttribute(overflow)
          && list.querySelectorAll('[' + overflow + ']').length === 1, 'Reordering left an obsolete badge');
        items().slice(4).forEach((tile) => tile.remove());
        await waitForCount(null);
        assert(!list.querySelector('[' + overflow + ']'), 'Four media items should have no badge');

        add(5);
        await waitForCount('+1');
        api.applySettingsSnapshot({ ...api.state.settings, restoreMediaGrid: false });
        assert(!list.querySelector('[' + overflow + ']') && getComputedStyle(items()[4]).display !== 'none',
          'Disabling the grid did not restore the original media list');
        return { fourthTileCount: true, previewLinkUsable: true, updatesWithMediaCount: true };
      } finally {
        api.state.observer?.disconnect();
        api.state.observerCleanup?.();
        api.state.viewObserver?.disconnect();
        host.remove();
        api.applySettingsSnapshot(previous);
      }
    });
    await check('the redesigned attachment carousel becomes a reversible media grid', async () => {
      const previous = { ...api.state.settings };
      const card = document.createElement('div');
      card.style.width = '360px';
      card.setAttribute('role', 'article');
      card.setAttribute('data-href', '/grid/status/750902');
      card.setAttribute('aria-labelledby', 'newgrid-time newgrid-attachments');
      card.innerHTML = '<article role="none"><a id="newgrid-time" href="/grid/status/750902">Date</a>'
        + '<div id="newgrid-attachments"><div style="height:0;padding-bottom:90%"><div style="position:absolute">'
        + '<div class="group/slides"><div><div class="snap-x overflow-x-auto" style="display:flex">'
        + '<div style="aspect-ratio:.54"><div style="aspect-ratio:.54"><video></video></div></div>'
        + '</div></div><div data-arrow><button>Next</button></div></div></div></div></div></article>';
      const list = card.querySelector('.snap-x');
      const frame = card.querySelector('[style*="padding-bottom"]');
      const video = card.querySelector('video');
      const add = (index) => {
        list.insertAdjacentHTML('beforeend', '<div style="aspect-ratio:.7"><div><a data-engagement-action="media"'
          + ' href="/grid/status/750902/photo/' + index + '"><img></a></div></div>');
      };
      try {
        for (let index = 2; index <= 5; index++) add(index);
        document.body.append(card);
        api.startObserver();
        api.setSettingsPartial({ restoreMediaGrid: true, mediaDownload: false });
        const fourth = list.children[3];
        const badge = 'data-betterx-media-grid-overflow';
        assert(getComputedStyle(list).display === 'grid' && getComputedStyle(frame).paddingBottom === '0px'
          && getComputedStyle(card.querySelector('[data-arrow]')).display === 'none', 'The new carousel wrappers must release their horizontal layout');
        assert(fourth.getAttribute(badge) === '+1' && getComputedStyle(list.children[4]).display === 'none',
          'The redesigned grid should reuse the fourth tile overflow badge');
        assert(list.contains(video) && fourth.querySelector('a').pathname.endsWith('/photo/4')
          && getComputedStyle(fourth, '::after').pointerEvents === 'none', 'Grid styling must preserve native playback and previews');
        list.children[4].remove();
        for (let attempt = 0; attempt < 20 && fourth.hasAttribute(badge); attempt++) await sleep(30);
        assert(!fourth.hasAttribute(badge), 'A removed media item left a stale overflow badge');
        list.children[3].remove();
        for (let attempt = 0; attempt < 20 && list.getAttribute('data-betterx-media-grid-count') !== '3'; attempt++) await sleep(30);
        assert(list.getAttribute('data-betterx-media-grid-count') === '3', 'The grid did not adopt the new media count');
        api.setSettingsPartial({ restoreMediaGrid: false });
        assert(getComputedStyle(list).display === 'flex' && getComputedStyle(frame).paddingBottom !== '0px'
          && getComputedStyle(card.querySelector('[data-arrow]')).display !== 'none', 'Disabling the grid must restore the original carousel');
      } finally {
        api.state.observer?.disconnect(); api.state.observerCleanup?.(); api.state.viewObserver?.disconnect();
        card.remove(); api.applySettingsSnapshot(previous); await api.state.dbWriteQueue;
      }
    });
    await check('the redesigned focal detail supports author links, media grids and a monochrome download arrow', async () => {
      const previous = { ...api.state.settings };
      const previousUrl = location.href;
      const originalGetValue = window.GM_getValue;
      const host = document.createElement('section');
      const url = '/detailfixture/status/751101';
      const tile = index => '<div style="aspect-ratio:.75"><div><a data-engagement-action="media" href="' + url + '/photo/' + index
        + '"><img src="https://pbs.twimg.com/media/fixture' + index + '.jpg"></a></div></div>';
      const carousel = '<div style="height:0;padding-bottom:76%"><div style="position:absolute">'
        + '<div class="group/slides"><div><div class="snap-x overflow-x-auto" style="display:flex">'
        + [1,2,3,4].map(tile).join('') + '</div></div><div><button aria-label="下一个媒体">Next</button></div></div></div></div>';
      host.innerHTML = '<article data-focal><div style="display:flex"><div><div data-post-avatar></div></div>'
        + '<div style="display:flex"><div><a href="/detailfixture">Detail Author</a></div>'
        + '<div style="display:flex"><span><button aria-label="解释这个帖子"><svg data-icon="icon-logo-grok"></svg></button></span>'
        + '<button data-slot="xds-menu-trigger" aria-haspopup="menu" aria-label="更多"><svg><use href="#icon-more-dots-hor"></use></svg></button></div></div></div>'
        + '<div dir="auto" lang="zh">Detail text</div>' + carousel
        + '<a data-base-ui-tooltip-trigger aria-current="page" href="' + url + '">12月20日</a>'
        + '<div role="group"><div data-engagement-action="reply"><button>Reply</button></div><div data-engagement-action="like"><button>Like</button></div></div>'
        + '<form>' + carousel + '</form></article>'
        + '<div role="article" data-href="/detailfixture/status/751102" aria-labelledby="detail-reply-author detail-reply-time">'
        + '<article><div id="detail-reply-author"><a href="/detailfixture">Reply author</a></div><a id="detail-reply-time" href="/detailfixture/status/751102">Date</a>'
        + '<button data-slot="xds-menu-trigger" aria-haspopup="menu"><svg><use href="#icon-more-dots-hor"></use></svg></button></article></div>';
      const focal = host.querySelector('[data-focal]');
      const list = focal.querySelector('.snap-x');
      const composer = focal.querySelector('form .snap-x');
      const until = async (predicate, message) => {
        for (let attempt = 0; attempt < 30 && !predicate(); attempt++) await sleep(30);
        assert(predicate(), message);
      };
      try {
        document.querySelector('main').append(host);
        window.history.replaceState(null, '', url);
        window.GM_getValue = (key, fallback) => key === 'betterx_author_links:detailfixture'
          ? { links: [{ href: 'https://example.test/', label: 'example.test' }], expiresAt: Date.now() + 60000 }
          : originalGetValue(key, fallback);
        api.setSettingsPartial({ authorLinksEnabled: true, restoreMediaGrid: true, mediaDownload: true, hideAds: false });
        await until(() => focal.querySelector('.BetterX-author-links'), 'The detail author control is missing');
        assert(host.querySelectorAll('.BetterX-author-links').length === 1, 'The adjacent reply must not receive the focal author control');
        const control = focal.querySelector('.BetterX-author-links');
        assert(control.parentElement.contains(focal.querySelector('[aria-label="更多"]')), 'The author control must stay in the native header');
        assert(getComputedStyle(list).display === 'grid' && !composer.hasAttribute('data-betterx-media-grid-count'),
          'Only the real focal media should be rearranged');
        assert(api.getStatusLink(focal) === location.origin + url && list.querySelectorAll('a').length === 4, 'The focal identity and media links must remain intact');
        const button = focal.querySelector('.BetterX-dl-btn');
        const arrow = button?.querySelector('svg.BetterX-download-arrow');
        assert(arrow && arrow.getAttribute('fill') === 'currentColor' && !button.textContent, 'The idle download must be a monochrome arrow');
        api.refreshDownloadUi();
        assert(button.firstElementChild === arrow, 'Refreshing the button must not replace its idle icon');
        api.setSettingsPartial({ restoreMediaGrid: false, authorLinksEnabled: false });
        assert(!list.hasAttribute('data-betterx-media-grid-count') && !focal.querySelector('.BetterX-author-links'),
          'Turning off the features must restore the native detail');
      } finally {
        host.remove(); window.GM_getValue = originalGetValue;
        window.history.replaceState(null, '', previousUrl);
        api.applySettingsSnapshot(previous); await api.state.dbWriteQueue;
      }
    });
    await check('desktop post return restores the position before X scrolls or replaces history state', async () => {
      const frame = document.createElement('iframe');
      frame.style.cssText = 'position:fixed;top:0;left:0;width:1000px;height:650px;opacity:0;pointer-events:none';
      frame.src = '/account-frame.html?viewer=42';
      const loaded = new Promise(resolve => frame.addEventListener('load', resolve, { once: true }));
      document.body.append(frame);
      try {
        await loaded;
        const win = frame.contentWindow;
        const doc = win.document;
        const local = win.__test;
        doc.documentElement.style.overflowAnchor = 'none';
        doc.body.innerHTML = '<main><div data-testid="primaryColumn"><div style="height:1400px"></div>'
          + '<article style="height:500px"><a href="/anchor/status/780311"><time>Post</time></a></article>'
          + '<div style="height:1900px"></div></div></main>';
        const post = doc.querySelector('article');
        const link = post.querySelector('a');
        win.history.replaceState({}, '', '/home');
        win.history.scrollRestoration = 'manual';
        local.installNavigationListener();
        for (const closeWithHistory of [false, true]) {
          win.scrollTo(0, 1360);
          const originalTop = post.getBoundingClientRect().top;
          local.rememberPostNavigationClick({ target: link, button: 0, isTrusted: true });
          win.scrollTo(0, 600);
          win.history.replaceState({ key: 'same-url-refresh' }, '');
          win.history.pushState({}, '', link.pathname);
          win.scrollTo(0, 0);
          if (closeWithHistory) {
            const back = new Promise(resolve => win.addEventListener('popstate', resolve, { once: true }));
            win.history.back();
            await back;
          } else {
            win.history.replaceState({}, '', '/home');
          }
          await sleep(230);
          assert(win.location.pathname === '/home' && Math.abs(post.getBoundingClientRect().top - originalTop) < 2,
            'Returning from the detail moved the original post');
          // Another same-URL update after return must not replace the saved anchor.
          win.history.replaceState({ key: 'returned-feed' }, '', '/home');
        }
      } finally {
        frame.remove();
      }
    });
    await check('mobile photo grids survive detail and photo-layer remounts before the next batch', async () => {
      const frame = document.createElement('iframe');
      frame.style.cssText = 'position:fixed;top:0;left:0;width:390px;height:730px;opacity:0;pointer-events:none';
      frame.src = '/account-frame.html?viewer=42';
      const loaded = new Promise(resolve => frame.addEventListener('load', resolve, { once: true }));
      document.body.append(frame);
      try {
        await loaded;
        const win = frame.contentWindow;
        const doc = win.document;
        const local = win.__test;
        local.installStyles();
        local.applySettingsSnapshot({ ...local.state.settings, restoreMediaGrid: true, mediaDownload: false });
        win.history.replaceState({}, '', '/home');
        doc.body.innerHTML = '<main></main>';
        const main = doc.querySelector('main');
        local.installNavigationListener();
        local.startObserver();
        const url = '/gridreturn/status/780312';
        const photos = [1, 2, 3, 4, 5].map(i =>
          '<div><div><a data-engagement-action="media" href="' + url + '/photo/' + i + '"><img></a></div></div>').join('');
        const nativeGrid = '<div style="height:0;padding-bottom:76%"><div style="position:absolute;inset:0">'
          + '<div class="group/slides"><div><div class="snap-x overflow-x-auto" style="display:flex">' + photos
          + '</div></div><div>Next</div></div></div></div>';
        const render = detail => {
          const post = '<article><a id="stable-grid-time" data-base-ui-tooltip-trigger aria-current="page" href="' + url + '">Date</a>'
            + '<div id="stable-grid-attachments">' + nativeGrid + '</div></article>';
          main.innerHTML = detail ? post : '<div role="article" data-href="' + url
            + '" aria-labelledby="stable-grid-time stable-grid-attachments">' + post + '</div>';
          return main.querySelector('.snap-x');
        };
        const assertGrid = list => {
          assert(win.getComputedStyle(list).display === 'grid' && list.children[3].getAttribute('data-betterx-media-grid-overflow') === '+1',
            'The same grid and overflow badge must be visible during the transition');
        };
        let grid = render(false);
        await Promise.resolve();
        assertGrid(grid);
        win.history.pushState({}, '', url);
        grid = render(true);
        await Promise.resolve();
        assertGrid(grid);
        win.history.pushState({}, '', url + '/photo/2');
        grid.className = 'native-active-slide';
        main.querySelector('#stable-grid-time').removeAttribute('aria-current');
        await Promise.resolve();
        assertGrid(grid);
        local.scanArticles(doc);
        assertGrid(grid);
        // X can close the preview before rebuilding the media carousel.
        win.history.replaceState({}, '', url);
        grid = render(true);
        await Promise.resolve();
        assertGrid(grid);
        win.history.replaceState({}, '', '/home');
        local.scanArticles(doc);
        assertGrid(grid);
        grid = render(false);
        await Promise.resolve();
        assertGrid(grid);
        const cachedPost = main.firstElementChild.cloneNode(true);
        local.setSettingsPartial({ restoreMediaGrid: false });
        assert(win.getComputedStyle(grid).display === 'flex', 'The switch must still restore the native carousel');
        main.replaceChildren(cachedPost);
        assert(win.getComputedStyle(cachedPost.querySelector('.snap-x')).display === 'flex',
          'A cached post must use the native carousel after the switch is turned off');
        local.state.observer.disconnect();
        local.state.observerCleanup();
        await local.state.dbWriteQueue;
      } finally {
        frame.remove();
      }
    });
    await window.__runDownloadSelectionTests(api, check);
    await window.__runPostScreenshotTests(api, check);
    await window.__runDismissWidgetTests(api, check);
    await window.__runAuthorLinksTests(api, check);
    await window.__runBadgeStartupTests(api, check);
    await window.__runNotificationSyncTests(api, check);
    await window.__runNotificationReconcileTests(api, check);
    await window.__runNotificationAccountTests(api, check);
    await check('capture and navigation use the owning post when its permalink follows embedded content', async () => {
      const outer = articleFor('730001', 'Outer post');
      const inner = articleFor('730002', 'Embedded post');
      const permalink = outer.querySelector('a[href*="/status/"]');
      inner.querySelector('a[href="/author"]').setAttribute('href', '/embedded');
      inner.querySelector('a[href*="/status/"]').setAttribute('href', '/embedded/status/730002');
      inner.insertAdjacentHTML('beforeend', '<img src="https://pbs.twimg.com/profile_images/embedded.png"><img src="https://pbs.twimg.com/media/embedded-post.jpg">');
      outer.append(inner, permalink);
      outer.insertAdjacentHTML('beforeend', '<img src="https://pbs.twimg.com/profile_images/outer.png">');
      document.querySelector('main [data-testid="primaryColumn"]').append(outer);
      try {
        api.captureArticle(outer);
        api.captureArticle(inner);
        await api.state.dbWriteQueue;
        const saved = await api.dbGetAllPosts();
        for (const [id, username, article] of [['730001', 'author', outer], ['730002', 'embedded', inner]]) {
          assert(saved.some(post => post.id === id && post.url.endsWith('/' + username + '/status/' + id)), 'Missing capture for ' + id);
          assert(api.findStatusArticle(id) === article, 'Navigation resolved the wrong article for ' + id);
        }
        const outerRecord = saved.find(post => post.id === '730001');
        const innerRecord = saved.find(post => post.id === '730002');
        assert(outerRecord.username === '@author' && outerRecord.text === 'Outer post'
          && !outerRecord.hasImage && !outerRecord.hasVideo && !outerRecord.mediaThumbs.length
          && outerRecord.avatarUrl.endsWith('/outer.png'), 'The outer capture inherited content from the embedded post');
        assert(innerRecord.username === '@embedded' && innerRecord.text === 'Embedded post' && innerRecord.hasImage,
          'The embedded post lost its own author, text or image');
        outer.querySelector('[data-testid="tweetText"]').innerHTML = '<a href="/linked/status/730003"><time>quoted</time></a>';
        const mediaLink = document.createElement('a');
        mediaLink.href = '/author/status/730001/photo/1';
        outer.prepend(mediaLink);
        assert(api.getStatusLink(outer) === permalink.href, 'The timestamp link should take priority');
        permalink.replaceChildren();
        assert(api.getStatusLink(outer) === permalink.href, 'A plain permalink should precede a media link');
        permalink.remove();
        assert(api.getStatusLink(outer) === mediaLink.href, 'A media-only permalink should still work');
        mediaLink.remove();
        assert(api.getStatusLink(outer) === null, 'The outer post borrowed an ID from embedded content');
      } finally { outer.remove(); }
    });
    await check('late permalink and image attributes update the archive with downloads off', async () => {
      const settings = api.state.settings;
      api.state.settings = { ...settings, mediaDownload: false, hideAds: false, authorLinksEnabled: false, skipSources: [] };
      const article = articleFor('741001', 'Delayed archive');
      const link = article.querySelector('time').parentElement;
      link.removeAttribute('href');
      const image = document.createElement('img');
      article.append(image);
      document.querySelector('main').append(article);
      try {
        api.startObserver();
        api.captureArticle(article);
        link.href = '/author/status/741001';
        const until = async predicate => {
          for (let i = 0; i < 80 && !predicate(); i++) await sleep(20);
          assert(predicate(), 'Delayed mutation was not captured');
        };
        const post = () => api.state.posts.find(item => item.id === '741001');
        await until(post);
        image.src = 'https://pbs.twimg.com/media/LateArchive?format=png&name=small';
        await until(() => post()?.hasImage);
        await api.state.dbWriteQueue;
        assert((await api.dbGetPost('741001')).hasImage, 'Late image was not persisted');
      } finally {
        api.state.observer.disconnect(); api.state.observerCleanup(); api.state.viewObserver?.disconnect();
        article.remove(); api.state.settings = settings;
      }
    });

    await check('two pages preserve deletions and merge simultaneous download history', async () => {
      const frame = document.createElement('iframe');
      const loaded = new Promise(resolve => frame.addEventListener('load', resolve, { once: true }));
      frame.src = '/account-frame.html?viewer=42';
      document.body.append(frame);
      const tracking = api.state.settings.trackDownloadedPosts;
      try {
        await loaded;
        const other = frame.contentWindow.__test;
        const post = { id: '741002', text: 'delete race' };
        await api.dbPutPost(post);
        other.state.posts = [await other.dbGetPost(post.id)];
        await api.dbDeletePost(post.id);
        other.markPostViewed(post.id);
        await other.state.dbWriteQueue;
        assert(!await api.dbGetPost(post.id), 'A stale view recreated the deleted record');

        await api.dbPutPost(post);
        api.state.posts.push(post);
        api.rebuildPostIndex();
        api.markPostViewed(post.id);
        api.deletePost(post.id);
        await api.state.dbWriteQueue;
        assert(!api.state.posts.some(item => item.id === post.id) && !await api.dbGetPost(post.id),
          'An outstanding local patch restored a deleted record');

        api.state.settings.trackDownloadedPosts = other.state.settings.trackDownloadedPosts = true;
        api.recordDownloadedPost('741003'); other.recordDownloadedPost('741004');
        await Promise.all([api.state.dbWriteQueue, other.state.dbWriteQueue]);
        const ids = (await api.dbGetSetting('settings')).downloadedPostIds;
        assert(ids.includes('741003') && ids.includes('741004'), 'Concurrent history lost one download');
      } finally { api.state.settings.trackDownloadedPosts = tracking; frame.remove(); }
    });

    await check('post view counts use matched local data, preserve native actions and survive virtual-list reuse', async () => {
      const feed = document.createElement('section');
      const makePost = (id) => {
        const article = articleFor(id, 'View count fixture');
        article.insertAdjacentHTML('beforeend', '<div role="group"><div><button data-testid="reply"></button></div>'
          + '<div><button data-testid="like"></button></div><div><button data-testid="grok"></button></div></div>');
        return article;
      };
      const post = makePost('740101');
      const other = makePost('740102');
      const embedded = makePost('740103');
      other.append(embedded);
      feed.append(post, other);
      document.querySelector('main').append(feed);
      const getMarker = article => [...article.querySelectorAll('.BetterX-post-view-count')]
        .find(marker => marker.closest('article') === article);
      const group = article => article.querySelector('[role="group"]');
      const toggle = document.querySelector('#BetterX-post-view-counts-enabled');
      const label = toggle.closest('label');
      const countData = (rest_id, count, state = 'EnabledWithCount') => ({ rest_id, views: { count, state } });
      const receive = (tweets, url = 'https://x.com/i/api/graphql/fixture/HomeTimeline') => {
        const responseText = JSON.stringify({ data: { instructions: tweets.map(result => ({ tweet_results: { result } })) } });
        api.harvestXhrResponse({ __xvUrl: url, status: 200, responseType: 'text', responseText });
        api.drainNetworkHarvestQueue({ timeRemaining: () => 100 });
      };
      const change = enabled => { toggle.checked = enabled; toggle.dispatchEvent(new Event('change', { bubbles: true })); };
      const savedObserver = api.state.observer;
      const sab = Object.assign({}, api.state.settings);
      try {
        assert(toggle && !api.state.settings.postViewCountsEnabled, 'View counts must be off by default');
        assert(label.previousElementSibling.previousElementSibling.querySelector('#BetterX-author-links-enabled'),
          'The switch must immediately follow Author links');
        receive([countData('740102', '999')]);
        group(post).__reactFiber$fixture = { memoizedProps: { liveCounts: { viewCount: 12500 } },
          return: { memoizedProps: { tweet: { id_str: '740101', views: { count: '600' } } } } };
        api.startObserver();
        api.togglePanel(true);
        api.setPanelView('settings');
        change(true);
        assert(getMarker(post)?.title.includes('12,500') && !getMarker(other), 'Expected live count and no off-state harvest');
        assert(group(post).querySelector('[data-testid="like"]').parentElement.nextElementSibling === getMarker(post)
          && group(post).querySelector('[data-testid="grok"]'), 'The new entry must preserve the action bar');
        receive([countData('740102', '99')], 'https://unrelated.invalid/i/api/graphql/fixture/HomeTimeline');
        await sleep(160);
        assert(!getMarker(other), 'An unrelated site must not supply counts');
        receive([countData('740102', '0'), countData('740103', '550')]);
        await sleep(230);
        assert(getMarker(other)?.textContent === '0' && getMarker(embedded)?.textContent === '550',
          'Late responses must match IDs, preserve zero and respect nested post boundaries');
        const native = document.createElement('a');
        native.href = '/author/status/740102/analytics';
        group(other).append(native);
        await sleep(230);
        assert(!getMarker(other) && native.isConnected && getMarker(embedded), 'A native counter must prevent duplication');
        native.remove();
        await sleep(230);
        assert(getMarker(other)?.textContent === '0', 'Removing a native entry must restore the fallback');
        group(post).__reactFiber$fixture.memoizedProps.liveCounts.viewCount = 20000;
        const permalink = post.querySelector('time').parentElement;
        permalink.href = '/author/status/740104';
        await sleep(230);
        assert(!getMarker(post), 'A recycled node must not retain the older React count');
        receive([{ tweet: countData('740104', '305') }]);
        await sleep(230);
        assert(getMarker(post)?.textContent === '305', 'A recycled node must accept the new post count');
        receive([countData('740104', '305', 'Disabled')]);
        await sleep(230);
        assert(!getMarker(post), 'X-disabled views must be hidden');
        await api.state.dbWriteQueue;
        assert((await api.dbGetSetting('settings')).postViewCountsEnabled, 'The setting must persist');
        change(false);
        assert(!feed.querySelector('.BetterX-post-view-count'), 'Turning the setting off must clear the indicators');
        return { nestedPostOwnership: true, nativeAnalyticsPreserved: true, latePayload: true };
      } finally {
        api.state.observer?.disconnect();
        api.state.observerCleanup?.();
        api.state.viewObserver?.disconnect();
        if (savedObserver) api.startObserver();
        api.state.settings = sab;
        api.setPanelView('vault');
        api.togglePanel(false);
        feed.remove();
        await api.state.dbWriteQueue;
      }
    });

    await check('the observer captures newly wrapped posts with downloads disabled', async () => {
      const outer = articleFor('730011', 'Already present');
      const inner = articleFor('730012', 'Inserted inside a new wrapper');
      const wrapper = document.createElement('section');
      wrapper.append(inner);
      const settings = api.state.settings;
      api.state.settings = { ...settings, mediaDownload: false, hideAds: false, hideAdultSpam: false,
        adultSpamCustomRulesEnabled: false, skipSources: [] };
      document.querySelector('main [data-testid="primaryColumn"]').append(outer);
      try {
        api.captureArticle(outer);
        api.startObserver();
        outer.append(wrapper);
        for (let attempt = 0; attempt < 50 && !api.state.posts.some(post => post.id === '730012'); attempt++) {
          await sleep(20);
        }
        await api.state.dbWriteQueue;
        const saved = await api.dbGetAllPosts();
        assert(saved.some(post => post.id === '730012' && post.text === 'Inserted inside a new wrapper'),
          'The observer missed the newly wrapped article with downloads disabled');
        assert(!inner.querySelector('.BetterX-download-controls'), 'The disabled download feature injected a control');
      } finally {
        api.state.observer?.disconnect();api.state.observerCleanup?.();api.state.viewObserver?.disconnect();
        api.state.settings = settings;
        outer.remove();
      }
    });
  } catch (error) {
    results.push({ name: 'browser setup', passed: false, error: String(error.stack || error) });
  }

  window.__prepareNativeLayoutResize = () => {
    const previous = { ...api.state.settings };
    const savedUrl = location.href, savedState = history.state;
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:20px 12px auto;width:auto;z-index:5;background:white';
    host.innerHTML = '<div data-app-frame><div data-fixture-outer><div data-app-frame-nav><div>'
      + '<nav><a href="/home">Home</a><a href="/explore">Explore</a></nav></div></div>'
      + '<div data-fixture-content><main><div class="max-w-[var(--x-timeline-max-width,600px)]">Timeline</div></main>'
      + '<aside>Sidebar</aside></div></div></div>';
    const native = document.createElement('style');
    native.textContent = '[data-app-frame]{box-sizing:border-box;width:100%;max-width:1160px;margin:auto}'
      + '[data-fixture-outer]{display:grid;grid-template-columns:auto minmax(0,1fr)}'
      + '[data-app-frame-nav]>div{width:240px}'
      + '[data-fixture-content]{display:grid;grid-column:2;grid-template-columns:600px minmax(0,1fr);min-width:0}'
      + '[data-fixture-content]>main{width:100%;max-width:600px;height:600px;min-width:0}'
      + '[data-fixture-content]>main>div{width:100%;max-width:var(--x-timeline-max-width,600px)}';
    document.head.append(native);
    document.body.append(host);
    history.replaceState(null, '', '/home');
    api.togglePanel(false);
    api.setSettingsPartial({ layoutEnabled: true, layoutDragResize: true, layoutAutoWidth: true, rightbarWidth: 0,
      layoutHideLeftbar: false, layoutHideSidebar: false, layoutFillCenter: false, layoutCleanNavigation: false });
    const handle = edge => document.querySelector('[data-layout-resize-edge="' + edge + '"]');
    const width = selector => Math.round(host.querySelector(selector).getBoundingClientRect().width);
    window.__nativeLayoutResize = {
      get() {
        const left = handle('left');
        return {
          widths: [width('[data-app-frame-nav]'), width('main'), width('aside')],
          stored: [api.state.settings.leftbarWidth, api.state.settings.timelineWidth, api.state.settings.rightbarWidth],
          auto: api.state.settings.layoutAutoWidth,
          dragging: document.documentElement.classList.contains('BetterX-layout-resizing'),
          visible: ['left', 'right'].filter(edge => handle(edge) && !handle(edge).hidden),
          cursor: left && getComputedStyle(left).cursor,
          line: left && getComputedStyle(left, '::after').width,
          color: left && getComputedStyle(left, '::after').backgroundColor,
        };
      },
      point(edge) {
        const rect = handle(edge).getBoundingClientRect();
        return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + Math.min(220, rect.height / 2)) };
      },
      settings: partial => api.setSettingsPartial(partial),
      async savedWidths() {
        await api.state.dbWriteQueue;
        const stored = await api.dbGetSetting('settings');
        return [stored.leftbarWidth, stored.timelineWidth, stored.rightbarWidth];
      },
      cleanup() {
        host.remove();
        native.remove();
        history.replaceState(savedState, '', savedUrl);
        api.applySettingsSnapshot(previous);
      },
    };
    return window.__nativeLayoutResize.get();
  };

  window.__prepareNativeGridPreview = (detail) => {
    const previous = { ...api.state.settings };
    const savedUrl = location.href, savedState = history.state;
    const url = '/gridpreview/status/751301';
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;top:24px;left:12px;width:min(360px,calc(100vw - 24px));z-index:2147483647;background:white';
    if (!detail) {
      host.setAttribute('role', 'article');
      host.setAttribute('data-href', url);
      host.setAttribute('aria-labelledby', 'native-grid-time native-grid-attachments');
    }
    // 新版 X 的图片容器与底部标签层是兄弟节点，标签层必须保持自己的尺寸。
    const tile = index => '<div style="position:relative;overflow:hidden;aspect-ratio:.78">'
      + '<div style="position:relative;width:100%;height:100%">'
      + '<div data-slot="xds-context-menu-trigger" style="width:100%;height:100%">'
      + '<a data-engagement-action="media" href="' + url + '/photo/' + index + '" style="display:block;width:100%;height:100%">'
      + '<img style="display:block;width:100%;height:100%;object-fit:cover;cursor:pointer" src="https://pbs.twimg.com/media/gridfixture' + index + '.jpg"></a></div>'
      + '<div class="absolute inset-s-3 bottom-3 z-10 flex" style="position:absolute;left:12px;bottom:12px;z-index:10;display:flex;max-width:calc(100% - 24px);align-items:center;gap:4px">'
      + (index === 2 ? '<button type="button" data-alt>ALT</button>' : '') + '</div></div></div>';
    host.innerHTML = '<article><a id="native-grid-time" data-base-ui-tooltip-trigger aria-current="page" href="' + url + '">Date</a>'
      + '<div id="native-grid-attachments"><div style="height:0;padding-bottom:76%"><div style="position:absolute;inset:0">'
      + '<div class="group/slides"><div><div class="snap-x overflow-x-auto" style="display:flex">'
      + [1, 2, 3, 4, 5].map(tile).join('') + '</div></div><div><button>Next</button></div></div></div></div></div></article>';
    const list = host.querySelector('.snap-x');
    const events = [];
    // 用原生媒体链接模拟 X 打开图片层，外层点击模拟进入帖子详情。
    host.addEventListener('click', event => {
      if (!event.isTrusted) return;
      const alt = event.target.closest('[data-alt]');
      if (alt) { events.push('alt'); return; }
      event.preventDefault();
      const photo = event.target.closest('a[data-engagement-action="media"]');
      const target = photo ? photo.pathname : url;
      events.push(target);
      history.replaceState(history.state, '', target);
    });
    try {
      history.replaceState(null, '', detail ? url : '/home');
      document.querySelector('main').append(host);
      api.setSettingsPartial({ restoreMediaGrid: false, mediaDownload: false });
      assert(getComputedStyle(list.querySelector('img')).cursor === 'zoom-in', 'The cursor must also work with the native carousel');
      api.setSettingsPartial({ restoreMediaGrid: true, mediaDownload: false, authorLinksEnabled: false, postViewCountsEnabled: false });
      assert(getComputedStyle(list).display === 'grid', 'The photo carousel must become a grid');
      const points = [];
      for (let i = 0; i < 4; i++) {
        const item = list.children[i];
        const rect = item.getBoundingClientRect();
        // 每一格检查上、中、下三处，第四格覆盖 +N 徽标的位置。
        for (const fraction of [0.18, 0.5, 0.86]) {
          const x = rect.left + rect.width * (i === 3 ? 0.85 : 0.5);
          const y = rect.top + rect.height * fraction;
          const target = document.elementFromPoint(x, y);
          assert(target?.closest('a[data-engagement-action="media"]') === item.querySelector('a'),
            'Photo ' + (i + 1) + ' at height ' + fraction + ' is covered by ' + target?.className);
          assert(getComputedStyle(target).cursor === 'zoom-in', 'The photo must retain the zoom cursor');
          points.push({ x, y, expected: url + '/photo/' + (i + 1) });
        }
      }
      const alt = host.querySelector('[data-alt]').getBoundingClientRect();
      assert(getComputedStyle(host.querySelector('[data-alt]')).cursor !== 'zoom-in', 'The ALT button must retain its own cursor');
      points.push({ x: alt.left + alt.width / 2, y: alt.top + alt.height / 2, expected: 'alt' });
      window.__nativeGridPreview = {
        takeEvents: () => events.splice(0),
        cleanup() {
          host.remove();
          history.replaceState(savedState, '', savedUrl);
          api.applySettingsSnapshot(previous);
        },
      };
      return points;
    } catch (error) {
      host.remove();
      history.replaceState(savedState, '', savedUrl);
      api.applySettingsSnapshot(previous);
      throw error;
    }
  };
  window.__browserResults = results;
  document.querySelector('#results').textContent = JSON.stringify(results, null, 2);
})();
