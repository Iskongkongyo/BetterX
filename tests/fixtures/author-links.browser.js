(() => {
  const assert=(condition,message)=>{if(!condition)throw new Error(message);};
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const articleFor=(id,text,author='author')=>{
    const article=document.createElement('article');article.dataset.testid='tweet';
    article.innerHTML=`<div data-testid="User-Name"><a href="/${author}">${author}</a><a href="/${author}/status/${id}"><time>now</time></a></div><div data-testid="tweetText"></div>`;
    article.querySelector('[data-testid="tweetText"]').textContent=text;
    return article;
  };
  const detailArticle=(id,author)=>{
    const article=articleFor(id,'Author links regression',author);
    article.insertAdjacentHTML('beforeend','<div style="display:flex;gap:8px"><div><button data-testid="caret" style="width:20px;height:20px"><svg width="20" height="20"></svg></button></div></div>');
    return article;
  };
  const profileResponse=(href)=>Response.json({data:{user:{result:{profile_bio:{entities:{description:{urls:href?[{expanded_url:href}]:[]}}}}}}});
  window.__runAuthorLinksTests=async(api,check)=>{
    await check('author links honor settings, Grok placement, site icons and cache expiry', async () => {
      const previousUrl = location.href;
      const path = '/Author/status/632001';
      const primary = document.querySelector('[data-testid="primaryColumn"]');
      const post = articleFor('632001', 'post with author links');
      const reply = articleFor('632002', 'reply from the same author');
      for (const article of [post, reply]) {
        article.dataset.testid = 'tweet';
        article.insertAdjacentHTML('afterbegin', `
          <div data-native-actions style="display:flex;align-items:center;justify-content:flex-end;gap:8px;overflow:hidden">
            <div data-native-more style="display:flex"><div><div style="display:flex">
              <button data-testid="caret" style="display:grid;place-items:center;width:18.75px;height:20px;border:0;padding:0;color:rgb(113,118,123)">
                <svg width="18.75" height="18.75" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="2"/></svg>
              </button>
            </div></div></div>
          </div>`);
      }
      const overlayPost = post.cloneNode(true);
      overlayPost.querySelector('[data-native-actions]').style.gap = '0';
      post.append(post.querySelector('a[href*="/status/"]'));
      reply.querySelector('[data-testid="tweetText"]').insertAdjacentHTML('beforeend', '<a href="/author/status/632001">original post</a>');
      const layers = document.createElement('div');
      layers.id = 'layers';
      layers.append(overlayPost);
      const originalFetch = window.fetch;
      const originalGmRequest = window.GM_xmlhttpRequest;
      const originalGetValue = window.GM_getValue;
      const originalSetValue = window.GM_setValue;
      const originalNow = Date.now;
      const settingsToggle = document.querySelector('#BetterX-author-links-enabled');
      assert(settingsToggle?.closest('details').querySelector('summary').textContent === '常用功能' &&
        api.state.settings.authorLinksEnabled === false && !settingsToggle.checked, 'Author links must be off by default in Common features');
      const stored = new Map();
      window.GM_getValue = (key, fallback) => stored.has(key) ? structuredClone(stored.get(key)) : originalGetValue(key, fallback);
      window.GM_setValue = (key, value) => stored.set(key, structuredClone(value));
      const loadedAt = Date.now();
      let clock = loadedAt;
      Date.now = () => clock;
      const requests = [];
      const pixiv = { display_url: 'pixiv.net/users/3792568', expanded_url: 'https://www.pixiv.net/users/3792568' };
      const weibo = { display_url: 'weibo.com/2302633662', expanded_url: 'http://weibo.com/2302633662' };
      const website = { expanded_url: 'https://example.org/' };
      const iconRequests = [];
      window.GM_xmlhttpRequest = request => {
        iconRequests.push(request);
        request.onload({
          status: request.url.includes('sinaweibo') ? 404 : 200,
          responseText: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/></svg>',
        });
      };
      window.fetch = async (url, options) => {
        const request = new URL(url, location.origin);
        if (!request.pathname.endsWith('/UserByScreenName')) return originalFetch(url, options);
        requests.push([request, options]);
        return Response.json({ data: { user: { result: { profile_bio: { entities: {
          description: { urls: [pixiv, weibo, { expanded_url: 'javascript:alert(1)' }] },
          url: { urls: [pixiv, website] },
        } } } } } });
      };
      const buttonFor = article => article.querySelector('.BetterX-author-links button');
      const setAuthorLinks = enabled => {
        settingsToggle.checked = enabled;
        settingsToggle.dispatchEvent(new Event('change', { bubbles: true }));
      };
      try {
        history.replaceState(null, '', path);
        api.installNavigationListener();
        api.startObserver();
        primary.append(reply, post);
        api.scanArticles(document);
        await sleep(120);
        assert(requests.length === 0 && !buttonFor(post), 'Disabled author links must not make a request');
        setAuthorLinks(true);
        await sleep(40);
        assert(requests.length === 1, 'Opening post details did not request the author once');
        await api.state.dbWriteQueue;
        assert((await api.dbGetSetting('settings')).authorLinksEnabled === true, 'The author links switch must persist');
        const [request, options] = requests[0];
        assert(options.method === 'GET' && options.credentials === 'include' &&
          JSON.parse(request.searchParams.get('variables')).screen_name === 'author', 'The request must use the author handle and the active X session');
        const button = buttonFor(post);
        const caret = post.querySelector('[data-testid="caret"]');
        const actionRow = post.querySelector('[data-native-actions]');
        assert(button && button.parentElement.parentElement === actionRow &&
          Math.abs(caret.getBoundingClientRect().left - button.getBoundingClientRect().right - 8) < 1 &&
          Math.abs(button.getBoundingClientRect().top - caret.getBoundingClientRect().top) < 12 &&
          !buttonFor(reply), 'The links button must use the native author row gap outside the nested More wrappers');
        assert(getComputedStyle(button).color === getComputedStyle(caret.querySelector('svg')).color,
          'The links icon must use the native More icon color');
        const grokSlot = document.createElement('div');
        grokSlot.style.marginInlineEnd = '4px';
        grokSlot.innerHTML = '<button aria-label="Grok 操作" style="width:20px;height:20px;padding:0">G</button>';
        actionRow.prepend(grokSlot);
        await sleep(120);
        assert(buttonFor(post) === button && grokSlot.previousElementSibling === button.parentElement &&
          button.getBoundingClientRect().right <= grokSlot.getBoundingClientRect().left,
          'The links button must move left of a Grok button added to the author row');
        const centerX = node => {
          const { left, width } = (node.querySelector('svg') || node).getBoundingClientRect();
          return left + width / 2;
        };
        const grokX = centerX(grokSlot.querySelector('button'));
        assert(Math.abs((grokX - centerX(button)) - (centerX(caret) - grokX)) < 1,
          'Author links, Grok and More must have the same center-to-center spacing');
        button.scrollIntoView({ block: 'center' });
        const hoverRect = button.getBoundingClientRect();
        const hover = new Promise(resolve => button.addEventListener('pointerenter', resolve, { once: true }));
        window.__authorLinksHoverPoint = { x: centerX(button), y: hoverRect.top + hoverRect.height / 2 };
        await Promise.race([hover, sleep(2500)]);
        window.__authorLinksHoverPoint = null;
        const halo = getComputedStyle(button, '::before');
        const rowOverflow = getComputedStyle(actionRow).overflowY;
        assert(button.matches(':hover') && halo.backgroundColor === 'rgba(29, 155, 240, 0.1)' &&
          Math.abs(parseFloat(halo.width) - 34.75) < 1 &&
          Math.abs(parseFloat(halo.height) - 34.75) < 1 &&
          rowOverflow === 'visible',
          'Expected an unclipped native highlight: ' + JSON.stringify([button.matches(':hover'), halo.backgroundColor, halo.width, halo.height, rowOverflow]));
        button.click();
        const menu = post.querySelector('[popover]:popover-open');
        assert(menu, 'The links button did not open its menu');
        const menuRect = menu.getBoundingClientRect();
        const buttonRect = button.getBoundingClientRect();
        assert(Math.min(Math.abs(menuRect.top - buttonRect.bottom), Math.abs(menuRect.bottom - buttonRect.top)) < 12,
          'The menu must stay anchored to its button');
        const links = [...menu.querySelectorAll('a')];
        assert(links.map(link => link.href).join() === [pixiv, weibo, website].map(link => link.expanded_url).join() &&
          links.every(link => link.target === '_blank' && link.relList.contains('noopener')), 'The menu must contain unique HTTP(S) destinations');
        await sleep(60);
        assert(iconRequests.map(request => request.url).join() ===
          ['pixiv/0096FA', 'sinaweibo/FF8200'].map(logo => 'https://cdn.simpleicons.org/' + logo).join() &&
          iconRequests.every(request => request.anonymous) &&
          links[0].querySelector('img')?.src.startsWith('data:image/svg+xml') &&
          links[1].querySelector('svg') && links[2].querySelector('svg'),
          'Only known sites need anonymous CDN requests, with a website icon for unknown sites and failed images');

        history.pushState(null, '', path + '/photo/1');
        document.body.append(layers);
        await sleep(180);
        assert(buttonFor(overlayPost) && !buttonFor(post) && requests.length === 1, 'The same post must reuse its links only in the active photo overlay');
        const overlayCaret = overlayPost.querySelector('[data-testid="caret"]');
        assert(buttonFor(overlayPost).parentElement.nextElementSibling === overlayCaret.closest('[data-native-more]') &&
          Math.abs(overlayCaret.getBoundingClientRect().left - buttonFor(overlayPost).getBoundingClientRect().right - 8) < 1,
          'Without Grok or a row gap the links button must retain native spacing beside More');
        assert(buttonFor(overlayPost).offsetWidth === overlayPost.querySelector('[data-testid="caret"]').offsetWidth,
          'Without Grok the links button must still use the native action width');
        const settingsLabel = settingsToggle.closest('label');
        assert(settingsLabel.textContent.trim() === '显示作者链接' &&
          settingsLabel.nextElementSibling.textContent.includes('，而不用访问作者主页'),
          'The setting must explain where author links appear and why');
        buttonFor(overlayPost).click();
        assert(overlayPost.querySelector('[popover]:popover-open a')?.href === pixiv.expanded_url, 'The overlay links button must open its own menu');
        history.replaceState(null, '', previousUrl);
        assert(!buttonFor(overlayPost), 'Leaving the detail route must remove the open links menu');

        const week = 7 * 24 * 60 * 60 * 1000;
        assert([...stored.values()].some(entry => entry?.expiresAt === loadedAt + week), 'The cache must persist a seven-day expiry');
        clock = loadedAt + week - 1;
        history.replaceState(null, '', '/author/status/632002');
        await sleep(40);
        assert(requests.length === 1 && buttonFor(reply), 'Different posts by the same author must reuse fresh links');
        clock = loadedAt + week;
        history.replaceState(null, '', path);
        await sleep(40);
        assert(requests.length === 2 && buttonFor(post), 'Expired links must be requested again');

        history.pushState(null, '', '/home');
        const homeSkeleton = detailArticle('632901', 'home_uncached');
        homeSkeleton.querySelector('[data-testid="User-Name"]').textContent = '';
        const homeRecycled = detailArticle('632902', 'home_uncached');
        primary.append(homeSkeleton, homeRecycled);
        try {
          await sleep(140);
          assert(!homeSkeleton.dataset.betterxAuthorLinks && homeRecycled.dataset.betterxAuthorLinks === 'none',
            'Skeleton tweets must stay unmarked while uncached home tweets cache none');
          homeSkeleton.querySelector('[data-testid="User-Name"]').innerHTML = '<a href="/author">author</a>';
          const swappedLink = document.createElement('a');
          swappedLink.href = '/author';
          swappedLink.textContent = 'author';
          homeRecycled.querySelector('[data-testid="User-Name"] a').replaceWith(swappedLink);
          await sleep(140);
          assert(buttonFor(homeSkeleton) && buttonFor(homeRecycled),
            'childList author mounts and virtual-list swaps must show cached home buttons');
          const uncachedLink = document.createElement('a');
          uncachedLink.href = '/home_uncached';
          uncachedLink.textContent = 'home_uncached';
          swappedLink.replaceWith(uncachedLink);
          await sleep(140);
          assert(!buttonFor(homeRecycled) && homeRecycled.dataset.betterxAuthorLinks === 'none',
            'Swapping a recycled home tweet back to an uncached author must remove stale buttons');

          const floatingDl = document.createElement('span');
          floatingDl.className = 'BetterX-download-controls floating';
          homeRecycled.append(floatingDl);
          await sleep(140);
          assert(homeRecycled.dataset.betterxAuthorLinks === 'none',
            'Appending floating download controls to an article must not wipe its none marker');
          floatingDl.remove();

          const homeActionRow = homeSkeleton.querySelector('[data-testid="caret"]').parentElement.parentElement;
          const homeGrok = document.createElement('div');
          homeGrok.style.marginInlineEnd = '4px';
          homeGrok.innerHTML = '<button aria-label="Grok 操作" style="width:20px;height:20px;padding:0">G</button>';
          homeActionRow.prepend(homeGrok);
          await sleep(140);
          assert(homeGrok.previousElementSibling === buttonFor(homeSkeleton).parentElement,
            'Home links button must relocate left when Grok mounts after injection');
          homeGrok.remove();
          await sleep(140);
          assert(buttonFor(homeSkeleton).parentElement.style.marginInlineEnd === '0px',
            'Home links button must reset extra Grok margin when Grok unmounts');

          homeRecycled.remove();
          history.pushState(null, '', '/later_home/status/632903');
          await sleep(60);
          history.pushState(null, '', '/home');
          await sleep(20);
          uncachedLink.href = '/later_home';
          primary.append(homeRecycled);
          await sleep(140);
          assert(buttonFor(homeRecycled), 'Returning to /home and re-attaching a cached tweet must render its links button');
        } finally {
          homeSkeleton.remove();
          homeRecycled.remove();
        }

        setAuthorLinks(false);
        assert(!buttonFor(post), 'Turning author links off must remove the button immediately');
      } finally {
        if (settingsToggle.checked) setAuthorLinks(false);
        history.replaceState(null, '', previousUrl);
        Date.now = originalNow;
        window.GM_xmlhttpRequest = originalGmRequest;
        window.GM_getValue = originalGetValue;
        window.GM_setValue = originalSetValue;
        window.fetch = originalFetch;
        post.remove();
        reply.remove();
        layers.remove();
      }
    });
    await check('author links reject recycled nodes, attribute-only identity changes and stale async targets',async()=>{
      const previousUrl=location.href,originalFetch=window.fetch;
      const primary=document.querySelector('[data-testid="primaryColumn"]'),posts=[];
      const original=detailArticle('632101','recycle_a'),replacement=detailArticle('632101','recycle_a');
      posts.push(original,replacement);
      let completeLate;const requests=[];
      window.fetch=async(url,options)=>{
        const request=new URL(url,location.origin);
        if(!request.pathname.endsWith('/UserByScreenName'))return originalFetch(url,options);
        const name=JSON.parse(request.searchParams.get('variables')).screen_name;requests.push(name);
        if(name==='late_a')return new Promise(resolve=>{completeLate=resolve;});
        return profileResponse('https://www.pixiv.net/users/123');
      };
      try{
        primary.append(original);history.replaceState(null,'','/recycle_a/status/632101');
        api.setSettingsPartial({authorLinksEnabled:true});await sleep(40);
        const oldButton=original.querySelector('.BetterX-author-links button');assert(oldButton,'The initial author button is missing');
        original.querySelector('[data-testid="User-Name"] a').href='/different';
        original.querySelector('a[href*="/status/"]').href='/different/status/632102';
        primary.append(replacement);
        const staleClick=new MouseEvent('click',{bubbles:true,cancelable:true});oldButton.dispatchEvent(staleClick);
        assert(staleClick.defaultPrevented && !original.querySelector('.BetterX-author-links') && replacement.querySelector('.BetterX-author-links'),
          'A click before the observer flush must reject a recycled article and relocate the control');
        replacement.querySelector('a[href*="/status/"]').href='/recycle_a/status/632103';
        await sleep(160);
        assert(!replacement.querySelector('.BetterX-author-links'),'An href-only status change must invalidate the existing control');
        const matching=detailArticle('632101','recycle_a');posts.push(matching);primary.append(matching);await sleep(160);
        assert(matching.querySelector('.BetterX-author-links') && requests.filter(name=>name==='recycle_a').length===1,
          'The original route should attach to a newly inserted matching article without another request');
        const late=detailArticle('632104','late_a'),lateMatching=detailArticle('632104','late_a');posts.push(late,lateMatching);
        primary.append(late);history.replaceState(null,'','/late_a/status/632104');await sleep(20);
        assert(completeLate,'The delayed profile request did not start');
        late.querySelector('[data-testid="User-Name"] a').href='/other_late';
        late.querySelector('a[href*="/status/"]').href='/other_late/status/632105';
        primary.append(lateMatching);completeLate(profileResponse('https://www.pixiv.net/users/456'));await sleep(40);
        assert(!late.querySelector('.BetterX-author-links') && lateMatching.querySelector('.BetterX-author-links a')?.href==='https://www.pixiv.net/users/456',
          'Async completion must resolve the current author/post identity again');
        return {recycledClickBlocked:true,attributeOnlyReuseVerified:true,lateResponseIdentityVerified:true};
      }finally{
        api.setSettingsPartial({authorLinksEnabled:false});history.replaceState(null,'',previousUrl);
        window.fetch=originalFetch;posts.forEach(post=>post.remove());
      }
    });

    await check('author links recover with backoff and manual retry, cache empty profiles and cancel disabled retries',async()=>{
      const previousUrl=location.href,originalFetch=window.fetch,originalSet=window.GM_setValue;
      const primary=document.querySelector('[data-testid="primaryColumn"]'),posts=[],requests=new Map(),stored=new Map();
      let manualReady=false;
      window.GM_setValue=(key,value)=>{if(key.startsWith('betterx_author_links:'))stored.set(key,structuredClone(value));else originalSet(key,value);};
      window.fetch=async(url,options)=>{
        const request=new URL(url,location.origin);
        if(!request.pathname.endsWith('/UserByScreenName'))return originalFetch(url,options);
        const name=JSON.parse(request.searchParams.get('variables')).screen_name,count=(requests.get(name)||0)+1;requests.set(name,count);
        if((name==='retry_a'&&count===1)||(name==='retry_manual'&&!manualReady)||name==='cancel_a')throw new Error('Temporary fixture failure');
        return profileResponse(name==='empty_a'?null:'https://www.pixiv.net/users/789');
      };
      const visit=async(name,id)=>{
        const post=detailArticle(id,name);posts.push(post);primary.append(post);
        history.replaceState(null,'',`/${name}/status/${id}`);api.refreshAuthorLinks();await sleep(40);return post;
      };
      try{
        api.setSettingsPartial({authorLinksEnabled:true});
        const automatic=await visit('retry_a','632201');
        assert(automatic.querySelector('.BetterX-author-links button')?.title==='作者链接加载失败，点击重试','A failed request must expose an actionable retry control');
        for(let index=0;index<40&&!automatic.querySelector('.BetterX-author-links a');index++)await sleep(60);
        assert(requests.get('retry_a')===2 && automatic.querySelector('.BetterX-author-links a'),
          'The same post must recover after automatic retry: '+JSON.stringify({requests:requests.get('retry_a'),path:location.pathname,html:automatic.outerHTML}));
        const manual=await visit('retry_manual','632202');
        const retry=manual.querySelector('.BetterX-author-links button');assert(retry?.title.includes('重试'),'The manual retry control is missing');
        manualReady=true;retry.click();await sleep(40);
        assert(requests.get('retry_manual')===2 && manual.querySelector('.BetterX-author-links a'),'Manual retry must work without leaving the post');
        for(const id of ['632203','632204','632205'])await visit('empty_a',id);
        assert(requests.get('empty_a')===1 && posts.filter(post=>post.querySelector('[data-testid="User-Name"] a').pathname==='/empty_a').every(post=>!post.querySelector('.BetterX-author-links')),
          'Different posts by an author without links must share a successful empty cache');
        const empty=stored.get('betterx_author_links:empty_a');
        assert(empty?.links.length===0 && empty.expiresAt>Date.now() && empty.expiresAt<=Date.now()+60*60*1000,'Empty results must persist with a bounded expiry');
        await visit('cancel_a','632206');api.setSettingsPartial({authorLinksEnabled:false});await sleep(1100);
        assert(requests.get('cancel_a')===1 && requests.get('retry_manual')===2 && !document.querySelector('.BetterX-author-links'),
          'Turning the feature off must remove controls and cancel retry timers');
        return {automaticRetryRecovered:true,manualRetryRecovered:true,emptyProfileVisits:3,emptyProfileRequests:1,disabledRetryCancelled:true};
      }finally{
        api.setSettingsPartial({authorLinksEnabled:false});history.replaceState(null,'',previousUrl);
        window.fetch=originalFetch;window.GM_setValue=originalSet;posts.forEach(post=>post.remove());
      }
    });
    await check('profile defaults preserve the Posts tab on real history traversal and detail close', async () => {
      const previous = { ...api.state.settings };
      const savedUrl = location.href;
      const savedHistoryState = history.state;
      const originalNow = Date.now;
      const route = () => location.pathname + location.search;
      const host = document.createElement('main');
      host.innerHTML = '<nav role="tablist"><a role="tab" href="/issuefive/media">Media</a></nav>';
      host.querySelector('a').addEventListener('click', event => {
        event.preventDefault();
        history.pushState({ page: 'native Photos tab' }, '', event.currentTarget.href);
      });
      const waitForMedia = async () => {
        for (let i = 0; i < 30 && route() !== '/issuefive/media'; i++) await sleep(50);
        assert(route() === '/issuefive/media', 'A new profile visit should open the selected Photos tab');
      };
      const traverse = (go) => new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          window.removeEventListener('popstate', onPop);
          reject(new Error('No native history traversal event'));
        }, 3000);
        const onPop = (event) => {
          if (!event.isTrusted) return;
          clearTimeout(timer);
          window.removeEventListener('popstate', onPop);
          resolve();
        };
        window.addEventListener('popstate', onPop);
        go();
      });
      try {
        api.applySettingsSnapshot({
          ...previous, authorLinksEnabled: false, profileDefaultViewEnabled: true,
          profileDefaultView: 'photo', profilePostSort: 'recent',
        });
        document.body.append(host);
        api.installNavigationListener();
        api.installProfileDefaultViewLinkRewrite();
        history.replaceState(null, '', '/home');
        history.pushState({ page: 'fresh profile' }, '', '/issuefive');
        await waitForMedia();
        assert(history.state.page === 'native Photos tab', 'The native target router state should be used');

        const posts = '/issuefive?sort=recent';
        const detail = '/another/status/7654321/photo/1';
        history.pushState({ page: 'posts' }, '', posts);
        assert(route() === posts, 'Changing to Posts should stay on that tab');
        history.pushState(null, '', detail);
        Date.now = () => originalNow() + 60000;
        await traverse(() => history.back());
        assert(route() === posts && history.state.page === 'posts', 'Back from the photo viewer changed the selected tab or history state');
        await traverse(() => history.forward());
        assert(route() === detail, 'Forward should restore the detail URL');
        history.replaceState(null, '', posts);
        assert(route() === posts, 'An in-app close should keep the selected Posts tab');

        history.pushState(null, '', '/home');
        await traverse(() => history.back());
        assert(route() === posts, 'Back from Home should restore the recorded Posts URL');
        await traverse(() => history.forward());
        history.pushState(null, '', '/issuefive');
        await waitForMedia();
        return { nativeBackAndForward: true, detailClosePreservedTab: true, freshVisitAppliedDefault: true };
      } finally {
        Date.now = originalNow;
        host.remove();
        api.applySettingsSnapshot(previous);
        history.replaceState(savedHistoryState, '', savedUrl);
      }
    });
    await check('cached profile URLs apply defaults without opening menus and preserve the timeline entry', async () => {
      const previous = { ...api.state.settings };
      const savedUrl = location.href, savedState = history.state;
      const host = document.createElement('main');
      host.innerHTML = '<div data-fixture-timeline><article><a href="/menuprofile">Original post author</a></article></div><div role="tablist" hidden></div>';
      const timeline = host.querySelector('[data-fixture-timeline]');
      const tablist = host.querySelector('[role="tablist"]');
      const menus = [];
      let menuOpens = 0;
      let highlightEntry = 'link';
      let highlightClicks = 0;
      const route = () => location.pathname + location.search;
      const removeMenus = () => { while (menus.length) menus.pop().remove(); };
      function nativeNavigate(url) {
        removeMenus();
        history.pushState({ route: url, idx: (history.state?.idx ?? 0) + 1 }, '', url);
        renderTabs();
      }
      function makeMenu(trigger, choices) {
        menuOpens++;
        const menu = document.createElement('div');
        menu.id = `${trigger.id}-popup`;
        menu.setAttribute('role', 'menu');
        menu.setAttribute('data-slot', 'xds-menu-content');
        menu.setAttribute('aria-labelledby', trigger.id);
        trigger.setAttribute('aria-expanded', 'true');
        trigger.setAttribute('aria-controls', menu.id);
        for (const [label, action, submenu] of choices) {
          const item = document.createElement('div');
          item.textContent = label;
          item.tabIndex = -1;
          item.setAttribute('role', submenu ? 'menuitem' : 'menuitemradio');
          item.setAttribute('data-slot', 'xds-menu-radio-item');
          if (submenu) { item.id = 'native-sort-trigger'; item.setAttribute('aria-haspopup', 'menu'); }
          item.addEventListener('click', () => action(item));
          menu.append(item);
        }
        document.body.append(menu);
        menus.push(menu);
        return menu;
      }
      function makeTab(label, id, selected, action) {
        const tab = document.createElement('button');
        tab.type = 'button';
        tab.id = id;
        tab.setAttribute('role', 'tab');
        tab.setAttribute('aria-haspopup', 'menu');
        tab.setAttribute('aria-selected', String(selected));
        tab.innerHTML = `<span aria-hidden="true" style="visibility:hidden">${label}</span><span>${label}</span>`;
        tab.addEventListener('click', () => action(tab));
        return tab;
      }
      function renderTabs() {
        const profile = location.pathname.startsWith('/menuprofile');
        host.dataset.renderedRoute = route();
        timeline.hidden = profile;
        tablist.hidden = !profile;
        tablist.replaceChildren();
        if (!profile) return;
        const media = location.pathname.endsWith('/media');
        const filter = new URL(location.href).searchParams.get('filter');
        const posts = makeTab(location.pathname.endsWith('/all') ? '全部' : '帖子', 'native-posts-tab', !media && !location.pathname.endsWith('/highlights'), trigger => {
          makeMenu(trigger, [
            ['全部', () => nativeNavigate('/menuprofile/all')],
            ['帖子', () => nativeNavigate('/menuprofile')],
            ['排序方式', item => makeMenu(item, [
              ['最近', () => nativeNavigate(location.pathname)],
              ['热门', () => nativeNavigate(location.pathname + '?sort=popular')],
            ]), true],
          ]);
        });
        const mediaTab = makeTab(media ? ({ video: '视频', live: '直播' }[filter] || '照片') : '媒体', 'native-media-tab', media, trigger => {
          if (!media) { nativeNavigate('/menuprofile/media'); return; }
          makeMenu(trigger, [
            ['照片', () => nativeNavigate('/menuprofile/media')],
            ['视频', () => nativeNavigate('/menuprofile/media?filter=video')],
            ['直播', () => nativeNavigate('/menuprofile/media?filter=live')],
          ]);
        });
        const tabLink = (url, label) => {
          const link = document.createElement('a');
          link.href = url; link.textContent = label; link.setAttribute('role', 'tab');
          link.addEventListener('click', event => { event.preventDefault(); nativeNavigate(url); });
          return link;
        };
        tablist.append(posts, tabLink('/menuprofile/with_replies', '回复'), tabLink('/menuprofile/reposts', '转帖'), mediaTab);
        if (highlightEntry === 'link') tablist.append(tabLink('/menuprofile/highlights', '亮点'));
        if (highlightEntry === 'button') {
          const highlight = makeTab('亮点', 'native-highlight-tab', location.pathname.endsWith('/highlights'), () => {
            highlightClicks++;
            nativeNavigate('/menuprofile/highlights');
          });
          highlight.removeAttribute('aria-haspopup');
          tablist.append(highlight);
        }
      }
      const back = () => new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('No history traversal')), 3000);
        window.addEventListener('popstate', () => { clearTimeout(timer); removeMenus(); renderTabs(); resolve(); }, { once: true });
        history.back();
      });
      const waitFor = async expected => {
        for (let i = 0; i < 60 && route() !== expected; i++) await sleep(50);
        assert(route() === expected, `Native profile route was ${route()}, expected ${expected}`);
      };
      try {
        document.body.append(host);
        window.addEventListener('popstate', renderTabs);
        timeline.querySelector('a').addEventListener('click', event => { event.preventDefault(); nativeNavigate('/menuprofile'); });
        history.replaceState({ route: 'original timeline', idx: 10 }, '', '/home');
        renderTabs();
        for (const [view, sort, target, entry = 'link'] of [
          ['video', 'recent', '/menuprofile/media?filter=video'], ['live', 'popular', '/menuprofile/media?filter=live'],
          ['photo', 'recent', '/menuprofile/media'], ['all', 'popular', '/menuprofile/all?sort=popular'],
          ['posts', 'popular', '/menuprofile?sort=popular'], ['highlights', 'recent', '/menuprofile/highlights'],
          ['highlights', 'recent', '/menuprofile/highlights', 'button'],
          ['highlights', 'popular', '/menuprofile/highlights?sort=popular', 'link'],
          ['highlights', 'popular', '/menuprofile/highlights?sort=popular', 'button'],
          ['highlights', 'popular', '/menuprofile/highlights?sort=popular', 'absent'],
          ['all', 'recent', '/menuprofile/all'], ['posts', 'recent', '/menuprofile'],
        ]) {
          highlightEntry = entry;
          api.applySettingsSnapshot({ ...previous, profileDefaultViewEnabled: true, profilePostSortEnabled: true, profileDefaultView: view, profilePostSort: sort });
          timeline.querySelector('a').click();
          const length = history.length;
          await waitFor(target);
          assert(host.dataset.renderedRoute === target, 'The router must receive the selected tab, even without a tab link');
          assert(menuOpens === 0, 'The Posts or Media menu flashed during navigation');
          assert(history.length === length && history.state.idx === 11, 'Automatic selection must replace the original profile entry');
          await back();
          assert(route() === '/home' && history.state.route === 'original timeline', 'One Back action must return to the timeline');
          assert(host.querySelector('[data-fixture-timeline]') === timeline && !timeline.hidden && timeline.isConnected, 'The timeline DOM must survive the entire visit');
        }
        assert(highlightClicks === 1, 'The button-only Highlights tab must be accepted');
      } finally {
        window.removeEventListener('popstate', renderTabs);
        removeMenus(); host.remove(); api.applySettingsSnapshot(previous); history.replaceState(savedState, '', savedUrl);
      }
    });
    await check('cold profile visits wait for each account and keep the timeline on Back', async () => {
      const previous = { ...api.state.settings };
      const savedUrl = location.href, savedState = history.state;
      const host = document.createElement('main');
      host.style.cssText = 'position:fixed;top:100px;left:100px;z-index:2147483647;background:white';
      host.innerHTML = '<article><a>Original post author</a></article><nav role="tablist"></nav><output></output>';
      const author = host.querySelector('a');
      const tabs = host.querySelector('nav');
      const output = host.querySelector('output');
      const unreadyVisits = [];
      let requested, ready, nativeClicks = 0;
      const render = () => {
        const path = location.pathname + location.search;
        if (path !== '/home' && path !== '/' + requested && requested !== ready) {
          unreadyVisits.push(path);
          output.textContent = '此账号不存在';
        } else {
          output.textContent = path;
        }
      };
      try {
        document.body.append(host);
        history.replaceState({ route: 'kept timeline', idx: 10 }, '', '/home');
        window.addEventListener('popstate', render);
        author.addEventListener('click', event => {
          event.preventDefault();
          if (!event.isTrusted) return;
          nativeClicks++;
          history.pushState({ route: author.pathname, idx: 11 }, '', author.href);
          render();
        });
        const cases = [
          ['wxb_NB', 'video', '/media?filter=video'],
          ['SecondUser', 'video', '/media?filter=video'],
          ['Lovislexus', 'highlights', '/highlights?sort=popular'],
        ];
        for (const [handle, view, suffix] of cases) {
          requested = handle;
          api.applySettingsSnapshot({ ...previous, profileDefaultViewEnabled: true, profilePostSortEnabled: true,
            profileDefaultView: view, profilePostSort: 'popular' });
          const source = '/' + handle;
          author.href = source;
          const rect = author.getBoundingClientRect();
          const sequence = nativeClicks + 1;
          window.__profileClickPoint = { sequence, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
          for (let i = 0; i < 100 && nativeClicks < sequence; i++) await sleep(40);
          delete window.__profileClickPoint;
          assert(nativeClicks === sequence && history.state.route === source, 'X must first open the original author link');
          const length = history.length;
          // Simulate a slow first visit. The preceding account's tabs stay mounted in the meantime.
          await sleep(450);
          assert(location.pathname === source && !unreadyVisits.length, 'A cold account was routed before its data arrived');
          ready = handle;
          tabs.innerHTML = '<button role="tab" aria-selected="true">帖子</button><a role="tab" href="' + source
            + '/with_replies">回复</a><a role="tab" href="' + source + '/reposts">转帖</a><button role="tab">媒体</button>';
          for (let i = 0; i < 50 && output.textContent !== source + suffix; i++) await sleep(30);
          assert(output.textContent === source + suffix && !unreadyVisits.length, 'The ready profile must render its selected view');
          assert(history.length === length && history.state.idx === 11, 'Tab selection added a history entry');
          history.back();
          for (let i = 0; i < 50 && location.pathname !== '/home'; i++) await sleep(30);
          assert(location.pathname === '/home' && history.state.route === 'kept timeline' && author.isConnected,
            'One Back action must restore the same timeline document');
        }
      } finally {
        delete window.__profileClickPoint;
        window.removeEventListener('popstate', render);
        host.remove();
        api.applySettingsSnapshot(previous);
        history.replaceState(savedState, '', savedUrl);
      }
    });
    await check('configured video profile loads a new document instead of fabricating a router entry', async () => {
      const frame = document.createElement('iframe');
      frame.src = '/nativeprofile';
      frame.style.display = 'none';
      try {
        document.body.append(frame);
        for (let i = 0; i < 100 && frame.contentDocument?.body?.dataset.nativeProfile !== 'ready'; i++) await sleep(30);
        assert(frame.contentDocument?.body?.dataset.nativeProfile === 'ready', 'The media route never loaded its own document');
        assert(frame.contentWindow.location.pathname + frame.contentWindow.location.search === '/nativeprofile/media?filter=video',
          'The actual browser navigation did not apply the current video filter');
        assert(frame.contentWindow.history.state === null, 'The preceding document router state must not be reused');
      } finally {
        frame.remove();
      }
    });
  };
})();
