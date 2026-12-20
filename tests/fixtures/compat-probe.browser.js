async function testCompatProbe(source) {
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:2147483647';
  const loaded = new Promise(resolve => frame.addEventListener('load', resolve, { once: true }));
  frame.src = '/account-frame.html?viewer=42';
  document.body.append(frame);
  await loaded;
  const win = frame.contentWindow;
  const doc = frame.contentDocument;
  const api = win.__test;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const secret = 'PrivateUser789';
  const id = '904561234567890';
  const menus = [];
  const errors = [];
  let blob;
  try {
    win.addEventListener('error', event => errors.push(event.message));
    win.GM_registerMenuCommand = (name, fn) => menus.push({ name, fn });
    win.URL.createObjectURL = value => { blob = value; return 'blob:local'; };
    win.HTMLAnchorElement.prototype.click = () => {};
    win.history.replaceState({}, '', '/home?q=' + secret);
    win.performance.getEntriesByType = () => [
      { name: 'https://x.com/i/api/graphql/' + secret + '/TweetResultByRestId?variables=' + id,
        startTime: 1, initiatorType: 'fetch', responseStatus: 404 },
      { name: 'https://other.invalid/i/api/1.1/friends/list.json', startTime: 2, initiatorType: 'fetch', responseStatus: 429 },
    ];
    const main = doc.createElement('main');
    main.innerHTML = '<div data-testid="primaryColumn"><article data-testid="tweet">' +
      '<div data-testid="User-Name"><a href="/' + secret + '/status/' + id + '"><time>now</time></a></div>' +
      '<div data-testid="tweetText" lang="en">' + secret + '</div><video preload="none"></video>' +
      '<button data-testid="caret">More</button><div role="group"><button data-testid="reply">Reply</button></div>' +
      '</article></div>';
    doc.body.append(main);
    function install() {
      const script = doc.createElement('script');
      script.textContent = source;
      doc.body.append(script);
    }
    install();
    install();
    assert(menus.length === 2, 'Probe did not register exactly one pair of menu commands');
    const ui = doc.querySelector('#BetterX-compat-probe').shadowRoot;
    const click = id => ui.querySelector('#' + id).click();
    const report = async () => {
      blob = null;
      click('save');
      assert(blob?.type === 'application/json', 'Missing JSON download');
      const json = await blob.text();
      assert(!json.includes(secret) && !json.includes(id) && !json.includes('https://') && !json.includes('private-handle'),
        'Report contains sensitive data');
      return JSON.parse(json);
    };
    click('launch');
    const first = (await report()).samples[0];
    assert(first.results.boot.state === 'missing', 'Absent BetterX was not detected');
    assert(first.results.network.state === 'issue' && first.traffic['视频详情']['404'] === 1
      && Object.keys(first.traffic).length === 1, 'Resource timing should only report approved X categories');
    click('clear');
    api.installStyles();
    api.createUI();
    api.state.settingsLoaded = true;
    api.togglePanel(true);
    api.setPanelView('settings');
    api.state.settings.mediaDownload = true;
    api.refreshUI();
    api.injectDownloadButtons(main);
    click('scan');
    const normal = await report();
    const current = normal.samples.at(-1);
    assert(normal.probe === '1.1.0' && current.analysis.containers.uniquePosts === 1, 'Missing deep diagnosis');
    assert(current.results.download.state === 'applied' && current.results.link.state === 'seen'
      && current.results.text.state === 'seen' && current.results.more.state === 'seen', 'Known layout was not recognized');
    assert(!Object.values(current.results).some(result => result.state === 'issue'), 'Unexpected baseline warning');
    const article = main.querySelector('article');
    article.querySelector('.BetterX-download-controls').remove();
    api.state.settings.mediaDownload = false;
    api.refreshUI();
    click('scan');
    assert((await report()).samples.at(-1).results.download.state === 'off', 'Disabled setting was treated as a fault');
    api.state.settings.mediaDownload = true;
    api.refreshUI();
    const text = main.querySelector('[data-testid="tweetText"]');
    text.removeAttribute('lang');
    text.dataset.testid = 'postBody';
    click('clear');
    click('scan');
    const broken = (await report()).samples.at(-1);
    assert(broken.results.text.state === 'issue' && broken.evidence.text.candidate.includes('postBody'), 'Missing alternate selector');
    assert(broken.results.download.state === 'issue', 'Missing download controls not detected');
    const transfer = new win.DataTransfer();
    transfer.items.add(new win.File([JSON.stringify(normal)], 'normal.json', { type: 'application/json' }));
    const file = ui.querySelector('#file');
    file.files = transfer.files;
    file.dispatchEvent(new win.Event('change'));
    await wait(100);
    assert((await report()).differences.length >= 2, 'Reference report comparison failed');
    const permalink = article.querySelector('time').parentElement;
    permalink.href = '/' + secret + '/posts/' + id;
    click('scan');
    const changedPath = (await report()).samples.at(-1);
    assert(changedPath.results.link.state === 'issue' && changedPath.evidence.link.candidate.includes('/posts/'),
      'Changed permalink should be described without the account and ID');
    permalink.href = '/' + secret + '/status/' + id;
    api.togglePanel(false);
    const picked = doc.createElement('button');
    picked.style.cssText = 'position:fixed;left:30%;top:40%;width:88px;height:48px;z-index:10000000';
    picked.dataset.testid = 'UserAvatar-Container-user';
    picked.setAttribute('aria-label', secret);
    picked.textContent = secret;
    let activations = 0;
    picked.onclick = () => activations++;
    main.append(picked);
    click('pick');
    const shield = ui.querySelector('#shield');
    const rect = picked.getBoundingClientRect();
    shield.dispatchEvent(new win.MouseEvent('click', { bubbles: true, clientX: rect.x + 12, clientY: rect.y + 12 }));
    assert((await report()).marks.at(-1)?.element?.candidate === 'button[data-testid]' && !activations, 'Element picker did not mask the selected target');
    ui.querySelector('#feature').value = 'shot';
    click('mark');
    click('record');
    article.querySelector('button[data-testid="caret"]').click();
    const menu = doc.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.innerHTML = '<button role="menuitem">Item</button>';
    doc.body.append(menu);
    await wait(1350);
    click('launch');
    const menuReport = await report();
    assert(menuReport.samples.at(-1).results.shot.state === 'issue' && menuReport.marks.at(-1).key === 'shot', 'Missing screenshot action was not identified');
    menu.firstChild.dataset.betterxScreenshotMenu = '';
    click('scan');
    assert((await report()).samples.at(-1).results.shot.state === 'applied', 'Injected menu action not recognized');
    click('record');
    win.history.replaceState({}, '', '/' + secret + '/status/' + id);
    const replacement = doc.createElement('div');
    replacement.setAttribute('role', 'article');
    replacement.dataset.testid = 'postCard';
    replacement.innerHTML = article.innerHTML;
    article.replaceWith(replacement);
    click('scan');
    const changed = (await report()).samples.at(-1);
    assert(changed.page === '帖子详情' && changed.results.posts.state === 'issue'
      && changed.evidence.posts.candidate.includes('postCard'), 'New post wrapper was missed');
    win.history.replaceState({}, '', '/home');
    click('clear');
    const entry = (number, tag) => {
      const box = doc.createElement(tag);
      if (tag === 'div') box.setAttribute('role', 'article');
      box.innerHTML = '<div data-testid="postHeader"><a href="/' + secret + '"><img data-testid="UserAvatar-Container-' + secret + '"></a>' +
        '<a href="/' + secret + '/status/' + number + '"><time>now</time></a></div>' +
        '<div data-testid="postBody">private-handle</div><video preload="none"></video>';
      return box;
    };
    const feed = doc.createElement('ul');
    const center = doc.createElement('section');
    const aside = doc.createElement('aside');
    const nav = doc.createElement('nav');
    main.style.display = 'flex';
    center.style.width = '70%';
    aside.style.width = '30%';
    aside.style.height = '100px';
    center.append(feed);
    main.replaceChildren(center, aside);
    doc.body.prepend(nav);
    const posts = [];
    for (let i = 1; i <= 9; i++) {
      const li = doc.createElement('li');
      const wrapper = entry(i, 'div');
      const post = entry(i, 'article');
      wrapper.append(post);
      li.append(wrapper);
      feed.append(li);
      posts.push(post);
    }
    const scan = async () => { click('scan'); return (await report()).samples.at(-1); };
    const nested = await scan();
    const counts = nested.analysis.containers;
    assert(counts.native === 9 && counts.roleOnly === 9 && counts.uniquePosts === 9 && counts.sameIdNested === 9
      && counts.outsideNative === 0 && nested.results.posts.state === 'seen', 'Same-ID wrappers counted as missing posts');
    assert(nested.analysis.selectors.some(item => item.selector === 'article, [role="article"]'
      && item.coveragePct === 100 && item.duplicatePct === 100), 'Combined selector should double-match every wrapper');
    assert(nested.analysis.authors.inferred === 9 && nested.analysis.authors.matchedProfiles === 9
      && nested.evidence.author.candidate.includes('postHeader'), 'Could not infer author header from profile and time');
    assert(nested.analysis.layout.siblings && nested.analysis.layout.center.viewportPct > nested.analysis.layout.sidebar.viewportPct
      && nested.analysis.layout.feed.path.includes('ul'), 'Missing layout geometry');
    posts[0].querySelector('video').remove();
    assert((await scan()).analysis.downloads.mediaPosts === 9, 'The outer layer lost its media when IDs were merged');
    posts[0].append(doc.createElement('video'));
    for (const [index, post] of posts.entries()) {
      const outer = post.parentElement;
      outer.after(post);
      outer.querySelector('time').parentElement.href = '/' + secret + '/status/' + (index + 11);
    }
    api.setPanelView('vault');
    api.togglePanel(true);
    doc.querySelector('#BetterX-list').innerHTML = '<div class="BetterX-item" data-id="1"></div><div class="BetterX-item" data-id="11"></div>';
    const distinct = await scan();
    const separate = distinct.analysis.containers;
    assert(separate.uniquePosts === 18 && separate.outsideNative === 9 && distinct.results.posts.state === 'issue',
      'Independent role posts should be reported separately');
    assert(distinct.analysis.downloads.mediaPosts === 18 && distinct.analysis.downloads.outsideNativeMissing === 9,
      'Role-only media posts were omitted');
    assert(distinct.analysis.archive.matched === 2 && distinct.analysis.archive.outsideNativeMatched === 1, 'Archive ID comparison failed');
    assert(distinct.analysis.selectors.some(item => item.selector === 'article' && item.coveragePct === 50),
      'Legacy selector coverage should be 50%');
    const outer = entry(101, 'div');
    const inner = entry(102, 'article');
    outer.append(inner);
    const empty = doc.createElement('div');
    empty.setAttribute('role', 'article');
    empty.append(entry(103, 'article'));
    const ambiguous = entry(104, 'div');
    ambiguous.append(entry(105, 'article').querySelector('a:has(time)'));
    feed.replaceChildren(outer, empty, ambiguous);
    const mixed = (await scan()).analysis.containers;
    assert(mixed.differentIdNested === 1 && mixed.probableWrappers === 1 && mixed.conflictingLinks === 1
      && mixed.uniquePosts === 3, 'Nested different IDs, empty wrappers and ambiguous links must stay separate');
    const legacy = { ...normal, probe: '1.0.0', samples: normal.samples.map(({ analysis, ...sample }) => sample) };
    const oldFile = new win.DataTransfer();
    oldFile.items.add(new win.File([JSON.stringify(legacy)], 'legacy.json'));
    file.files = oldFile.files;
    file.dispatchEvent(new win.Event('change'));
    await wait(100);
    assert(ui.querySelector('#notice').textContent.includes('1.0.0'), 'Legacy reports must remain importable');
    const before = (await report()).samples.length;
    win.history.replaceState({}, '', '/messages/' + secret);
    click('scan');
    assert((await report()).samples.length === before, 'Private route sampled');
    click('clear');
    assert(!ui.querySelector('#rows').children.length && !errors.length, 'Probe cleanup or runtime error: ' + errors.join(', '));
    return true;
  } finally {
    frame.remove();
  }
}
