(() => {
  const assert=(condition,message)=>{if(!condition)throw new Error(message);};
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const visible=element=>getComputedStyle(element).display!=='none';
  const trends=()=>'<div data-widget="trends"><section role="region" aria-labelledby="random-trends"><h1 id="random-trends">当前趋势</h1><div aria-label="时间线：当前趋势"><h2>有什么新鲜事</h2><div data-testid="trend" role="link">Topic</div><a href="/explore/tabs/for-you">显示更多</a></div></section></div>';
  const follows=()=>'<div data-widget="follows"><div><aside aria-label="推荐关注" role="complementary"><h2>推荐关注</h2><ul><li role="listitem" data-testid="UserCell">Example account</li></ul><a href="/i/connect_people?user_id=123">显示更多</a></aside></div></div>';
  const nav=()=>'<nav role="navigation"><a data-widget="money" href="/i/money" aria-label="Money" role="link">Money</a><a data-widget="home" href="/home">Home</a><a data-widget="other-money" href="/i/moneybox">Moneybox</a><a data-widget="foreign-money" href="https://example.invalid/i/money">Other site</a></nav>';
  const makeHost=()=>{
    const host=document.createElement('section');
    host.innerHTML=`<div data-testid="sidebarColumn">${trends()}${follows()}<div data-widget="nfl"><div data-testid="nfl_scores_sidebar">NFL scores</div></div><div data-widget="premium"><aside role="complementary" aria-label="订阅 Premium"><a href="/i/premium_sign_up">订阅</a></aside></div><div data-widget="standalone-ad" data-testid="whoToFollowSspAd">Ad</div><div data-widget="keep">Keep this card</div></div>${nav()}<div data-testid="primaryColumn"><article data-widget="post"><div data-testid="tweetText">有什么新鲜事 推荐关注 Money</div><a data-widget="post-money" href="/i/money">Money in a post</a></article>${trends()}<div data-testid="UserCell" data-widget="followers-list">Followers</div></div>`;
    document.body.appendChild(host);return host;
  };
  const widgets=host=>Object.fromEntries([...host.querySelectorAll('[data-widget]')].map(element=>[element.dataset.widget,element]));

  window.__runDismissWidgetTests=async(api,check)=>{
    await check('4.4.0 hide settings precede common features and preserve old choices with reversible controls',async()=>{
      const previous={...api.state.settings},host=makeHost();
      const sidebar=host.querySelector('[data-testid="sidebarColumn"]');
      const card={trends:sidebar.querySelector('[data-widget="trends"]'),follows:sidebar.querySelector('[data-widget="follows"]'),money:host.querySelector('[data-widget="money"]')};
      try{
        const legacy={...api.DEFAULT_SETTINGS,settingsRevision:39,hideAds:false,hideNfl:false,layoutEnabled:false};
        for(const key of ['hideWhatsHappening','hideWhoToFollow','hideMoney'])delete legacy[key];
        api.applySettingsSnapshot(legacy);api.applyDismissWidgetHiding();api.setPanelView('settings');api.togglePanel(true);
        assert(api.state.settings.hideAds===false&&api.state.settings.hideNfl===false,'Upgrade changed existing hiding choices');
        const summaries=[...api.state.panelEl.querySelectorAll('summary')].map(element=>element.textContent.trim());
        assert(summaries.indexOf('关闭功能')<summaries.indexOf('常用功能'),'Hide features is not before Common features');
        const group=document.querySelector('#BetterX-dismiss-features');
        for(const id of ['hide-nfl','hideads','hide-whatsnew','hide-who-to-follow','hide-money']){
          assert(group.querySelector(`#BetterX-${id}`),`Missing relocated/new control: ${id}`);
          assert(document.querySelectorAll(`#BetterX-${id}`).length===1,`Duplicated control: ${id}`);
          assert(!group.querySelector(`#BetterX-${id}`).checked,`${id} should default off`);
        }
        assert(Object.values(card).every(visible),'Widgets must remain visible with hiding off by default');
        for(const control of [api.state.mediaDownloadEl,api.state.downloadZipEl,api.state.trackDownloadedPostsEl,api.state.postLimitWarningEl]){
          assert(control.checked,'A download or post-limit control did not default on');
        }
        assert(api.state.panelEl.querySelector('[data-skip="thread"]').classList.contains('active'),'Post details exclusion did not default on');
        const all=widgets(host);
        for(const key of ['home','other-money','foreign-money','post','post-money','followers-list','keep','premium','nfl','standalone-ad'])assert(visible(all[key]),`Unrelated content was hidden: ${key}`);
        assert(visible(host.querySelector('[data-testid="primaryColumn"] [data-widget="trends"]')),'The main Explore region was hidden');
        for(const [id,key,target] of [['hide-whatsnew','hideWhatsHappening','trends'],['hide-who-to-follow','hideWhoToFollow','follows'],['hide-money','hideMoney','money']]){
          const input=group.querySelector(`#BetterX-${id}`);assert(!input.checked,'Hide controls should default off');
          input.click();await api.state.dbWriteQueue;
          assert(!visible(card[target])&&api.state.settings[key]===true,`${key} did not hide its target`);
          assert((await api.dbGetSetting('settings'))[key]===true,`${key} was not persisted`);
          for(const [other,element]of Object.entries(card))if(other!==target)assert(visible(element),`${key} changed another hide setting`);
          input.click();assert(visible(card[target]),`${key} did not restore its target`);
        }
        const sharedAside=document.createElement('aside');
        sharedAside.setAttribute('role','complementary');
        sharedAside.innerHTML='<section><h2>订阅 Premium</h2><a href="/i/premium_sign_up">订阅</a></section><section>普通趋势</section>';
        sidebar.appendChild(sharedAside);
        group.querySelector('#BetterX-hide-nfl').click();group.querySelector('#BetterX-hideads').click();
        assert(!visible(all.nfl)&&!visible(all.premium)&&!visible(all['standalone-ad']),'Moved NFL/ad controls stopped working');
        assert(!visible(sharedAside.firstElementChild)&&sharedAside.lastElementChild.checkVisibility(),'Premium filtering hid the shared sidebar or left the card visible');
        api.setSettingsPartial({hideWhatsHappening:false,hideWhoToFollow:false,hideMoney:false});await api.state.dbWriteQueue;
        const saved=await api.dbGetSetting('settings');
        api.setSettingsPartial({hideWhatsHappening:true,hideWhoToFollow:true,hideMoney:true});
        await api.state.dbWriteQueue;
        const savedEnabled=await api.dbGetSetting('settings');
        api.applySettingsSnapshot({});api.applySettingsSnapshot(savedEnabled);
        assert(Object.values(card).every(element=>!visible(element)),'New off defaults overwrote previously enabled settings');
        api.applySettingsSnapshot(saved);
        assert(Object.values(card).every(visible),'Restoring saved settings did not restore visibility');
        api.applySettingsSnapshot({...saved,settingsRevision:0,mediaDownload:false,downloadZip:false,
          trackDownloadedPosts:false,postLimitWarningDisabled:true,skipSources:[]});
        for(const control of [api.state.mediaDownloadEl,api.state.downloadZipEl,api.state.trackDownloadedPostsEl,api.state.postLimitWarningEl]){
          assert(!control.checked,'Legacy off choices were overwritten by the new on defaults');
        }
        assert(!api.state.panelEl.querySelector('[data-skip="thread"]').classList.contains('active'),'Legacy empty exclusions were overwritten');
        return {sectionOrderVerified:true,independentControls:5,newDefaultsVerified:true,oldOnAndOffChoicesPreserved:true,settingsRestoreVerified:true};
      }finally{host.remove();api.applySettingsSnapshot(previous);api.togglePanel(false);await api.state.dbWriteQueue;}
    });

    await check('dynamic cards and reused Money links are hidden incrementally without hiding post content',async()=>{
      const previous={...api.state.settings};let host;
      try{
        api.setSettingsPartial({hideWhatsHappening:true,hideWhoToFollow:true,hideMoney:true,hideAds:false,hideNfl:false,layoutEnabled:false});
        api.startObserver();host=makeHost();await sleep(30);
        const sidebar=host.querySelector('[data-testid="sidebarColumn"]');
        const whats=sidebar.querySelector('[data-widget="trends"]'),follow=sidebar.querySelector('[data-widget="follows"]'),money=host.querySelector('[data-widget="money"]');
        assert(!visible(whats)&&!visible(follow)&&!visible(money),'Newly inserted widgets were not hidden');
        money.setAttribute('href','/home');await sleep(150);assert(visible(money),'A reused Money anchor hid the Home entry');
        money.setAttribute('href','/i/money?from=menu');await sleep(150);assert(!visible(money),'A Money href update was missed');
        const region=whats.querySelector('section'),aside=follow.querySelector('aside');
        const oldRegion=region.innerHTML,oldAside=aside.innerHTML;
        region.innerHTML='<h2>Ordinary sidebar content</h2>';aside.innerHTML='<p>Ordinary complementary content</p>';
        await sleep(150);assert(visible(whats)&&visible(follow),'Reused card wrappers retained obsolete hiding');
        region.innerHTML=oldRegion;aside.innerHTML=oldAside;await sleep(30);
        assert(!visible(whats)&&!visible(follow),'Nested widget content was not recognized on return');
        host.querySelector('article').appendChild(money);await sleep(30);
        assert(visible(money),'A moved Money anchor hid post content');
        const detached=whats;detached.remove();
        api.setSettingsPartial({hideWhatsHappening:false,hideWhoToFollow:false,hideMoney:false});
        sidebar.appendChild(detached);await sleep(30);
        assert(visible(detached),'A cached detached card remained hidden after disabling its setting');
        return {newCardsHidden:true,hrefReuseVerified:true,wrapperReuseVerified:true,postContentPreserved:true};
      }finally{
        api.state.observer?.disconnect();api.state.observerCleanup?.();api.state.viewObserver?.disconnect();
        host?.remove();api.applySettingsSnapshot(previous);await api.state.dbWriteQueue;
      }
    });

    await check('Whats happening hides both Explore link formats and restores reused cards', async () => {
      const previous = { ...api.state.settings };
      const host = document.createElement('div');
      const newTrends = trends().replace('/explore/tabs/for-you', '/explore/tabs/for_you');
      host.innerHTML = '<div data-testid="sidebarColumn">' + newTrends
        + '<div data-other-widget>Ordinary sidebar content</div>'
        + '</div><div data-testid="primaryColumn">' + newTrends
        + '</div><article>' + newTrends + '</article>';
      document.body.append(host);
      const sidebar = host.querySelector('[data-testid="sidebarColumn"]');
      const card = sidebar.querySelector('[data-widget="trends"]');
      const mainCard = host.querySelector('[data-testid="primaryColumn"] [data-widget="trends"]');
      const postCard = host.querySelector('article [data-widget="trends"]');
      const other = host.querySelector('[data-other-widget]');
      try {
        api.setSettingsPartial({ hideWhatsHappening: true, hideWhoToFollow: false, hideAds: false, layoutEnabled: false });
        assert(!visible(card), 'The new /explore/tabs/for_you link was missed on initial scan');
        assert([mainCard, postCard, other, sidebar].every(visible), 'Unrelated trends or sidebar content were hidden');
        api.startObserver();
        const link = card.querySelector('a');
        for (const path of ['/explore/tabs/for-you?from=sidebar', '/explore/tabs/for_you?from=sidebar',
          '/explore/tabs/for_you_other']) {
          link.setAttribute('href', path);
          await sleep(150);
          assert(visible(card) === path.endsWith('_other'), 'The reused card did not follow its updated Explore link: ' + path);
        }
        const inserted = document.createElement('div');
        inserted.innerHTML = newTrends.replace('/explore/tabs/for_you', '/explore/tabs/for_you?from=sidebar');
        const newCard = inserted.firstElementChild;
        sidebar.append(newCard);
        await sleep(150);
        assert(!visible(newCard), 'A dynamically inserted card with the new link was missed');

        api.setSettingsPartial({ hideWhatsHappening: false });
        assert(visible(newCard) && visible(card), 'Disabling the setting must restore the cards');
      } finally {
        api.state.observer?.disconnect(); api.state.observerCleanup?.(); api.state.viewObserver?.disconnect();
        host.remove(); api.applySettingsSnapshot(previous); await api.state.dbWriteQueue;
      }
    });

    await check('redesigned sidebar cards and timeline labels follow their independent switches', async () => {
      const previous = { ...api.state.settings };
      const host = document.createElement('div');
      const promotedPath = 'https://x.com/search?q=fixture&src=promoted_trend_click&vertical=trends';
      const organicPath = 'https://x.com/search?q=fixture&src=trend_click&vertical=trends';
      const trend = (key, path, icon) => '<div data-fixture="' + key + '" role="link" data-href="' + path + '">'
        + '<a href="/search">Topic</a><svg data-icon="' + icon + '"></svg></div>';
      host.innerHTML = '<aside data-fixture="sidebar"><section data-fixture="premium"><h2>订阅 Premium</h2>'
        + '<a href="/i/premium_sign_up">订阅</a></section>'
        + '<section data-fixture="trends"><h2>有什么新鲜事</h2><div><section aria-labelledby="fixture-trends-heading">'
        + '<h2 id="fixture-trends-heading">当前趋势</h2><ul><li><div>'
        + trend('promoted', promotedPath, 'icon-promoted-square-fill') + trend('organic', organicPath, '')
        + '</div></li></ul></section></div><a href="/explore">显示更多</a></section>'
        + '<section data-fixture="nfl" aria-labelledby="fixture-nfl-heading"><h2 id="fixture-nfl-heading">NFL</h2>'
        + '<ul><li><a href="/i/nfl/game/123">Game</a></li></ul><a href="/i/nfl/games">显示更多</a></section>'
        + '<section data-fixture="follow"><h2>推荐关注</h2><div data-who-to-follow>Example</div>'
        + '<a href="/i/connect_people">显示更多</a></section><div data-fixture="other">Other content</div></aside>'
        + '<main><ul><li data-index="1" data-fixture="ad-row"><div role="article" data-href="/sponsor/status/750301" aria-labelledby="fixture-promoted">'
        + '<article role="none"><a id="fixture-promoted" href="/sponsor">广告</a><div lang="zh" dir="auto">Body</div></article></div></li>'
        + '<li><div data-fixture="repost" role="article" data-href="/author/status/750302" aria-labelledby="fixture-social">'
        + '<article role="none"><div id="fixture-social"><svg data-icon="icon-repost-fill"></svg><a href="/author">A repost</a></div>'
        + '<article role="none"><p>Text</p></article></article></div></li>'
        + '<li><div data-fixture="normal-post" role="article" data-href="/author/status/750303" aria-labelledby="fixture-pinned">'
        + '<article role="none"><div id="fixture-pinned"><svg data-icon="icon-pin-fill"></svg>置顶</div>'
        + '<div dir="auto" lang="zh"><a href="/author">广告</a></div></article></div></li></ul></main>';
      const get = key => host.querySelector('[data-fixture="' + key + '"]');
      try {
        api.setSettingsPartial({
          hideWhatsHappening: false, hideNfl: false, hideWhoToFollow: false,
          hideAds: false, hideReposts: false, layoutEnabled: false,
        });
        document.body.append(host);
        api.startObserver();
        api.setSettingsPartial({ hideAds: true });
        assert(!visible(get('premium')) && !visible(get('promoted')) && get('ad-row').getBoundingClientRect().height === 1,
          'Redesigned feed ads, promoted trends and Premium offers should be hidden');
        assert(['sidebar', 'trends', 'organic', 'nfl', 'follow', 'other', 'normal-post', 'repost'].every(key => visible(get(key))),
          'A shared trend row or unrelated card was hidden with ads');
        get('promoted').setAttribute('data-href', organicPath);
        await sleep(150);
        assert(visible(get('promoted')), 'A trend row reused for organic content must reappear');
        get('promoted').setAttribute('data-href', promotedPath);
        await sleep(150);
        assert(!visible(get('promoted')) && visible(get('organic')), 'A late promoted trend must be filtered in isolation');
        get('ad-row').querySelector('a').remove();
        await sleep(170);
        assert(get('ad-row').getBoundingClientRect().height > 1, 'A recycled virtual row must lose its ad mark');

        api.setSettingsPartial({ hideWhatsHappening: true, hideWhoToFollow: true, hideNfl: true, hideReposts: true });
        assert(['trends', 'nfl', 'follow', 'repost'].every(key => !visible(get(key))), 'The redesigned controls must hide their own targets');
        assert(['sidebar', 'other', 'normal-post'].every(key => visible(get(key))), 'The sidebar shell or a pinned post was hidden');

        const followList = get('follow').querySelector('[data-who-to-follow]');
        followList.removeAttribute('data-who-to-follow');
        await sleep(150);
        assert(visible(get('follow')), 'A reused recommendation card retained its hide marker');
        followList.setAttribute('data-who-to-follow', '');
        await sleep(150);
        assert(!visible(get('follow')), 'A dynamically added recommendation marker was missed');

        api.setSettingsPartial({ hideWhatsHappening: false, hideNfl: false, hideWhoToFollow: false, hideAds: false, hideReposts: false });
        assert(['trends', 'nfl', 'follow', 'premium', 'promoted', 'repost'].every(key => visible(get(key))),
          'Switching off filtering must restore the redesigned elements');
      } finally {
        api.state.observer?.disconnect(); api.state.observerCleanup?.(); api.state.viewObserver?.disconnect();
        host.remove(); api.applySettingsSnapshot(previous); await api.state.dbWriteQueue;
      }
    });

    await check('a collapsed ad remains measurable for absolutely positioned timeline rows', async () => {
      const previous = { ...api.state.settings };
      const host = document.createElement('main');
      host.innerHTML = '<ul style="position:relative;height:700px">'
        + '<li data-index="47" style="position:absolute;top:0;transform:translateY(100px);width:100%">'
        + '<div role="article" data-href="/sponsor/status/750901" aria-labelledby="virtual-ad-promoted">'
        + '<article role="none" style="height:260px"><a id="virtual-ad-promoted" href="/sponsor">广告</a></article></div></li>'
        + '<li data-index="48" style="position:absolute;top:0;transform:translateY(360px);width:100%">Next post</li></ul>';
      const [ad, next] = host.querySelectorAll('li');
      // 模拟忽略高度为零的虚拟列表。只有读到正数时才更新后续定位。
      const observer = new ResizeObserver(() => {
        const height = ad.getBoundingClientRect().height;
        if (height > 0) next.style.transform = 'translateY(' + (100 + height) + 'px)';
      });
      const gap = () => next.getBoundingClientRect().top - ad.getBoundingClientRect().bottom;
      try {
        api.setSettingsPartial({ hideAds: false });
        document.body.append(host);
        observer.observe(ad);
        assert(gap() === 0, 'Fixture rows must meet before filtering');
        api.setSettingsPartial({ hideAds: true });
        for (let i = 0; i < 20 && gap() !== 0; i++) await sleep(30);
        assert(gap() === 0 && ad.getBoundingClientRect().height === 1 && getComputedStyle(ad).opacity === '0',
          'The list must be able to remeasure the hidden ad row and close its gap');
        api.setSettingsPartial({ hideAds: false });
        for (let i = 0; i < 20 && gap() !== 0; i++) await sleep(30);
        assert(gap() === 0 && ad.getBoundingClientRect().height === 260, 'Removing the filter must restore the row and its spacing');
      } finally {
        observer.disconnect(); host.remove(); api.applySettingsSnapshot(previous); await api.state.dbWriteQueue;
      }
    });

    await check('cached absolute timeline offsets close ad gaps and yield to native remeasurement', async () => {
      const previous = { ...api.state.settings };
      const host = document.createElement('main');
      const row = (index, top, height, content) => `<li data-index="${index}" style="position:absolute;top:0;transform:translateY(${top}px);width:100%"><div style="height:${height}px">${content}</div></li>`;
      const adCard = id => `<article role="none"><span>广告</span><div>${id}</div></article>`;
      host.innerHTML = '<ul style="position:relative;height:740px">'
        + row(47, 100, 260, adCard('first')) + row(48, 360, 100, 'First ordinary post')
        + row(49, 460, 180, adCard('second')) + row(50, 640, 100, 'Second ordinary post') + '</ul>';
      const list = host.querySelector('ul');
      const [ad, first, secondAd, second] = list.children;
      const savedScroll = window.scrollY;
      host.style.paddingBottom = '1500px';
      const gap = (before, after) => after.getBoundingClientRect().top - before.getBoundingClientRect().bottom;
      const waitFor = async predicate => {
        for (let i = 0; i < 30 && !predicate(); i++) await sleep(30);
        assert(predicate(), 'Virtual row offsets did not settle');
      };
      try {
        api.setSettingsPartial({ hideAds: false });
        document.body.append(host);
        api.setSettingsPartial({ hideAds: true });
        await waitFor(() => gap(ad, first) === 0 && gap(first, secondAd) === 0 && gap(secondAd, second) === 0);
        assert(first.style.transform === 'translateY(360px)' && second.style.transform === 'translateY(640px)',
          'Native offsets must remain intact even when cached heights are stale');
        assert(list.getBoundingClientRect().height === 302, 'The last visible row should not leave an additional gap at the end');
        assert(ad.firstElementChild.getBoundingClientRect().height === 1, 'The inner measurement target must also shrink');

        first.style.transform = 'translateY(101px)';
        secondAd.style.transform = 'translateY(201px)';
        second.style.transform = 'translateY(202px)';
        list.style.height = '302px';
        await waitFor(() => !list.querySelector('.BetterX-ad-row-shifted') && gap(ad, first) === 0 && gap(secondAd, second) === 0);

        first.style.transform = 'translateY(360px)';
        secondAd.style.transform = 'translateY(460px)';
        second.style.transform = 'translateY(640px)';
        list.style.height = '740px';
        await waitFor(() => gap(ad, first) === 0 && gap(secondAd, second) === 0);
        window.scrollTo(0, window.scrollY + first.getBoundingClientRect().top + 20);
        const anchorTop = first.getBoundingClientRect().top;
        assert(Math.abs(anchorTop + 20) <= 1, 'The ordinary row must intersect the top of the viewport');
        ad.remove();
        await waitFor(() => !first.classList.contains('BetterX-ad-row-shifted'));
        assert(Math.abs(first.getBoundingClientRect().top - anchorTop) <= 1, 'Recycling an earlier ad must preserve the visible post');
        list.prepend(ad);
        api.scanArticles(host);
        await waitFor(() => gap(ad, first) === 0 && gap(secondAd, second) === 0);
        assert(Math.abs(first.getBoundingClientRect().top - anchorTop) <= 1, 'Remounting an earlier ad must preserve the visible post');
        api.setSettingsPartial({ hideAds: false });
        assert(!list.querySelector('.BetterX-ad-row-shifted') && list.getBoundingClientRect().height === 740,
          'Turning ads back on must remove all virtual offset compensation');
        assert(ad.getBoundingClientRect().height === 260 && gap(ad, first) === 0 && gap(secondAd, second) === 0,
          'The original ads and native row positions must be restored');
      } finally {
        host.remove(); window.scrollTo(0, savedScroll); api.applySettingsSnapshot(previous); await api.state.dbWriteQueue;
      }
    });

    await check('ad fallback preserves ordinary cards and restores a reused timeline row', async () => {
      const previous = { ...api.state.settings };
      const host = document.createElement('main');
      host.innerHTML = '<ul>'
        + '<li data-index="1" id="ad-fixture-row"><article data-testid="tweet">'
        + '<span data-label>Promoted by Acme</span><div data-testid="tweetText">Post text</div></article></li>'
        + '<li data-index="2" id="ad-fixture-card"><article data-testid="tweet">'
        + '<a data-testid="card.wrapper" href="https://example.org/news"><span>Sponsored by a local library</span></a>'
        + '<a href="https://x.com/search?q=topic&amp;src=promoted_trend_click">A link shared within the post</a></article></li>'
        + '</ul><div data-testid="sidebarColumn"><ul>'
        + '<li data-index="3" id="ad-fixture-trend"><a href="https://x.com/search?q=topic&amp;src=promoted_trend_click">Promoted trend</a></li>'
        + '<li data-index="4" id="ad-fixture-organic-trend"><a href="https://x.com/search?q=topic&amp;src=promoted_trend_click_archive">Ordinary trend</a></li>'
        + '</ul></div>';
      const hasHeight = (id) => host.querySelector('#' + id).getBoundingClientRect().height > 1;
      try {
        api.applySettingsSnapshot({ ...previous, hideAds: true, hideAdultSpam: false });
        api.startObserver();
        document.body.appendChild(host);
        api.scanArticles(host);
        assert(!hasHeight('ad-fixture-row'), 'A genuine ad label was missed');
        assert(!hasHeight('ad-fixture-trend'), 'A genuine promoted trend was missed');
        assert(hasHeight('ad-fixture-card'), 'A link card or search link inside a post hid ordinary content');
        assert(hasHeight('ad-fixture-organic-trend'), 'A different src parameter matched a promoted trend');

        const trend = host.querySelector('#ad-fixture-trend a');
        trend.setAttribute('href', 'https://x.com/search?q=ordinary');
        await sleep(50);
        assert(hasHeight('ad-fixture-trend'), 'A reused trend link retained a stale ad marker');
        trend.setAttribute('href', 'https://x.com/search?q=topic&src=promoted_trend_click');
        await sleep(50);
        assert(!hasHeight('ad-fixture-trend'), 'Promotion added via a trend href update was missed');

        const row = host.querySelector('#ad-fixture-row');
        row.querySelector('[data-label]').remove();
        await sleep(170);
        assert(hasHeight('ad-fixture-row'), 'Removing an ad label without replacing the article left the row collapsed');

        row.innerHTML = '<article data-testid="tweet"><span>Promoted by Acme</span></article>';
        await sleep(170);
        assert(!hasHeight('ad-fixture-row'), 'An ad inserted into the same row was missed');
        row.innerHTML = '<article data-testid="tweet"><div data-testid="tweetText">A new ordinary post</div></article>';
        await sleep(170);
        assert(hasHeight('ad-fixture-row'), 'A recycled row kept the previous post’s ad marker');
        return { adLabelsVerified: true, linkCardsPreserved: true, reusedRowRestored: true };
      } finally {
        api.state.observer?.disconnect();
        api.state.observerCleanup?.();
        api.state.viewObserver?.disconnect();
        host.remove();
        api.applySettingsSnapshot(previous);
        await api.state.dbWriteQueue;
      }
    });

    await check('Hide ads filters the Grok Bot Premium offer without hiding surrounding content', async () => {
      const previous = { ...api.state.settings };
      const host = document.createElement('div');
      host.innerHTML = '<aside role="complementary" data-fixture="sidebar">'
        + '<div data-fixture="trends">Ordinary trends</div>'
        + '<aside role="complementary" aria-label="Get Grok Bot with X Premium" data-fixture="offer">'
        + '<span data-testid="grokBotMark"></span><div>Get Grok Bot with X Premium</div>'
        + '<a href="/i/premium_sign_up?referring_page=grok-bot-offer%3Ahome-sidebar">Get the offer</a>'
        + '<button data-testid="grokBotOfferDismiss" type="button">Dismiss</button></aside></aside>'
        + '<div role="dialog" aria-label="Premium information" data-fixture="dialog">'
        + '<a href="/i/premium_sign_up">View options</a></div>'
        + '<aside role="complementary" data-fixture="grok">'
        + '<span data-testid="grokBotMark"></span><a href="/i/grok">Open Grok</a></aside>';
      document.body.appendChild(host);
      const get = (id) => host.querySelector('[data-fixture="' + id + '"]');
      const offer = get('offer');
      let dismissals = 0;
      offer.querySelector('button').addEventListener('click', () => { dismissals++; });
      try {
        api.applySettingsSnapshot({ ...previous, hideAds: false });
        assert(visible(offer), 'The offer must remain visible with Hide ads off');

        api.applySettingsSnapshot({ ...previous, hideAds: true });
        assert(!visible(offer), 'Hide ads did not hide the supplied Grok Bot offer');
        assert(['sidebar', 'trends', 'dialog', 'grok'].every((id) => visible(get(id))),
          'The offer rule hid an ordinary sidebar, trend, dialog or Grok entry');

        const inserted = offer.cloneNode(true);
        inserted.setAttribute('aria-label', 'Grok Bot avec X Premium');
        inserted.querySelector('a').setAttribute('href', '/i/grok');
        get('sidebar').appendChild(inserted);
        assert(visible(inserted), 'The dismiss marker alone should not hide a card');
        inserted.querySelector('a').setAttribute('href', '/i/premium_sign_up?referring_page=grok-bot-offer%3Ahome-sidebar');
        assert(!visible(inserted), 'A late Premium link did not hide the localized offer');
        inserted.querySelector('button').remove();
        assert(visible(inserted), 'A reused card should be visible once the offer marker is gone');

        api.applySettingsSnapshot({ ...previous, hideAds: false });
        assert(visible(offer), 'Turning Hide ads off did not restore the offer');
        assert(dismissals === 0, 'The offer must not be permanently dismissed');
        return { offerHidden: true, dynamicOfferHidden: true, surroundingsPreserved: true };
      } finally {
        host.remove();
        api.applySettingsSnapshot(previous);
        await api.state.dbWriteQueue;
      }
    });

    await check('Hide ads closes the X AI subscription promo using its native close button', async () => {
      const previous = { ...api.state.settings };
      const host = document.createElement('div');
      document.body.appendChild(host);
      const termsUrl = 'https://x.ai/legal/bundled-subscription-terms?us=unified#cancel';
      const makePromo = (href = termsUrl) => {
        const dialog = document.createElement('div');
        dialog.setAttribute('role', 'dialog');
        dialog.innerHTML = '<div class="x-commerce-step-content"><div data-slot="xds-modal-header">'
          + '<button type="button" aria-label="关闭"><svg data-icon="icon-close-md"></svg></button>'
          + '<svg data-icon="icon-logo-grok"></svg><h2>终极 AI 订阅</h2></div>'
          + '<div data-slot="xds-modal-body"><ul class="x-commerce-plan-picker">'
          + '<li><button type="button" data-sku-id="fixture-plan">Get Plus</button></li></ul>'
          + '<a href="' + href + '">Subscription terms</a></div></div>';
        return dialog;
      };
      let dismissals = 0;
      let planClicks = 0;
      const watch = (dialog) => {
        dialog.querySelector('button').addEventListener('click', () => { dismissals++; dialog.remove(); });
        dialog.querySelector('[data-sku-id]').addEventListener('click', () => { planClicks++; });
        return dialog;
      };
      const waitForDismissal = async (dialog) => {
        for (let attempt = 0; dialog.isConnected && attempt < 30; attempt++) await sleep(30);
        assert(!dialog.isConnected, 'X AI subscription popup was not dismissed');
      };

      try {
        api.applySettingsSnapshot({ ...previous, hideAds: false });
        api.startObserver();
        const initial = watch(makePromo());
        const ordinary = watch(makePromo('https://x.com/i/premium_sign_up'));
        host.append(initial, ordinary);
        await sleep(40);
        assert(visible(initial) && dismissals === 0, 'An existing popup was closed with Hide ads off');

        api.applySettingsSnapshot({ ...previous, hideAds: true });
        assert(!initial.isConnected && dismissals === 1, 'Switching Hide ads on did not click the native close button');

        const late = watch(makePromo('about:blank'));
        host.appendChild(late);
        await sleep(40);
        assert(visible(late) && dismissals === 1, 'An incomplete popup was closed before its terms link arrived');
        late.querySelector('a').href = termsUrl;
        await waitForDismissal(late);

        const initiallyHidden = watch(makePromo());
        initiallyHidden.hidden = true;
        host.appendChild(initiallyHidden);
        await sleep(40);
        assert(initiallyHidden.isConnected && dismissals === 2, 'A hidden popup was closed before it opened');
        initiallyHidden.hidden = false;
        await waitForDismissal(initiallyHidden);

        const hydrating = makePromo();
        host.appendChild(hydrating);
        await sleep(60);
        assert(hydrating.isConnected, 'The fixture should stay open until the native handler is bound');
        watch(hydrating);
        await waitForDismissal(hydrating);

        api.applySettingsSnapshot({ ...previous, hideAds: false });
        const afterToggle = watch(makePromo());
        host.appendChild(afterToggle);
        await sleep(40);
        assert(visible(afterToggle) && visible(ordinary) && dismissals === 4 && planClicks === 0,
          'The filter closed an unrelated or disabled popup, or clicked a subscription plan');
        return { initialClosed: true, lateTermsClosed: true, revealClosed: true, hydrationRetry: true };
      } finally {
        api.state.observer?.disconnect();
        api.state.observerCleanup?.();
        api.state.viewObserver?.disconnect();
        host.remove();
        api.applySettingsSnapshot(previous);
        await api.state.dbWriteQueue;
      }
    });

    await check('Hide reposts uses the native social context and restores the timeline on toggle off', async () => {
      const previous = { ...api.state.settings };
      const previousUrl = location.href;
      const previousHistory = history.state;
      const host = document.createElement('main');
      const post = (id, content) => '<article data-testid="tweet" data-case="' + id + '">' + content + '</article>';
      const label = (text) => '<a href="/example"><span data-testid="socialContext">' + text + '</span></a>';
      host.innerHTML = '<div data-testid="primaryColumn">'
        + post('repost', label('<span>Example</span> 已转帖') + '<div data-testid="tweetText">Original text</div>')
        + post('traditional', label('<span>Example</span> 已轉貼'))
        + post('japanese', label('Exampleさんがリポストしました'))
        + post('pinned', label('置顶'))
        + post('body', '<div data-testid="tweetText">Example已转帖</div>')
        + post('quoted', '<div role="link">' + label('Example reposted') + '</div>')
        + '<div role="dialog">' + post('dialog', label('Example reposted')) + '</div>'
        + '</div>';
      const get = (id) => host.querySelector('[data-case="' + id + '"]');
      const unaffected = ['pinned', 'body', 'quoted', 'dialog'];
      const waitForVisibility = async (element, expected) => {
        for (let attempt = 0; attempt < 25 && visible(element) !== expected; attempt++) await sleep(40);
        assert(visible(element) === expected, 'Unexpected visibility for ' + element.dataset.case);
      };
      try {
        api.applySettingsSnapshot({ ...previous, hideReposts: false, hideAds: false, hideAdultSpam: false });
        api.installNavigationListener();
        history.replaceState(null, '', '/home');
        api.startObserver();
        document.body.appendChild(host);
        const input = document.querySelector('#BetterX-hide-reposts');
        assert(!api.DEFAULT_SETTINGS.hideReposts && !input.checked && visible(get('repost')),
          'Hide reposts should default to off');
        const hideControls = [...input.closest('details').querySelectorAll('input')].map((control) => control.id);
        assert(hideControls[hideControls.indexOf(input.id) - 1] === 'BetterX-hide-nfl', 'Hide reposts must be right after NFL');
        input.click();
        await api.state.dbWriteQueue;
        assert((await api.dbGetSetting('settings')).hideReposts === true, 'The switch did not persist');
        assert(['repost', 'traditional', 'japanese'].every((id) => !visible(get(id))), 'A native repost label was missed');
        assert(unaffected.every((id) => visible(get(id))), 'A pinned post, ordinary post, quote or dialog was hidden');

        const late = document.createElement('template');
        late.innerHTML = post('late', label('Example reposted'));
        host.firstElementChild.appendChild(late.content);
        const inserted = get('late');
        await waitForVisibility(inserted, false);
        const context = inserted.querySelector('[data-testid="socialContext"]');
        context.firstChild.data = 'Pinned';
        await waitForVisibility(inserted, true);
        context.firstChild.data = 'Example retweeted';
        await waitForVisibility(inserted, false);
        context.remove();
        await waitForVisibility(inserted, true);

        history.pushState(null, '', '/example/status/987654');
        assert(visible(get('repost')), 'The timeline rule hid a post after navigating to details');
        history.replaceState(null, '', '/home');
        assert(!visible(get('repost')), 'Returning to the timeline did not restore the filter');
        input.click();
        await api.state.dbWriteQueue;
        assert((await api.dbGetSetting('settings')).hideReposts === false && visible(get('repost')),
          'Turning the switch off did not restore the post and save the setting');
        return { persisted: true, recycledRowsRestored: true, originalsAndQuotesPreserved: true };
      } finally {
        api.state.observer?.disconnect();
        api.state.observerCleanup?.();
        api.state.viewObserver?.disconnect();
        host.remove();
        api.applySettingsSnapshot(previous);
        history.replaceState(previousHistory, '', previousUrl);
        await api.state.dbWriteQueue;
      }
    });
  };
})();
