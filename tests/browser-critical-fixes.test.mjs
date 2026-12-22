import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { instrumentUserscript } from './helpers/userscript-harness.mjs';

const candidates = [process.env.BETTERX_BROWSER_PATH, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].filter(Boolean);
let executable;
for (const candidate of candidates) { try { await access(candidate); executable = candidate; break; } catch {} }
assert.ok(executable, 'Set BETTERX_BROWSER_PATH to a Chromium/Chrome/Edge executable to run browser regressions');
const script = instrumentUserscript(`
  createUI, installStyles, togglePanel, refreshUI, dispatchPanelAction, rebuildPostIndex,
  dbGetPost, dbDeletePost, markPostViewed, deletePost, recordDownloadedPost, openDb, dbPutPost, dbGetAllPosts, dbDeleteMany, dbGetSetting, dbPutSetting, scheduleCrossTabReload, flushCrossTabReload,
  captureArticle, findStatusArticle, getStatusLink, getAdultSpamInput, backupAll, importPosts, closeBetterXDialog,
  startObserver, scanArticles, installNavigationListener, installProfileDefaultViewLinkRewrite, isSafeRegexSource, keywordRuleMatches,
  rememberPostNavigationClick,
  harvestXhrResponse, drainNetworkHarvestQueue,
  refreshAuthorLinks, resetAuthorLinksView,
  setPanelView, applySettingsSnapshot, renderNotificationSubscriptions, notificationSubscriptions,
  closeNotificationSyncDifferences,
  beginNotificationMutationGuard, notificationMutationGuards,
  ensureNotificationAccount, restoreNotificationAccounts, scheduleNotificationSubscriptionsPersist, installNotificationAccountTracking,
  rememberNotificationSubscription, toggleNotificationSubscriptionPinned, removeRememberedNotificationSubscription,
  syncNotificationSubscriptions, updateNotificationSubscription, flushNotificationAccountPersistence,
  setSettingsPartial, applyAdultSpamFiltering, harvestFollowingRelationship, scoreAdultSpam,
  unlockAgeRestricted, applyAgeBypass, waitingAgeMedia,
  applyDismissWidgetHiding,
  repositionBadge, refreshDownloadUi, toggleDownloadPopover, downloadJobs,
  registerMedia, extractMediaFromTweetDetail, injectDownloadButtons, handleDownloadClick, closeDownloadMediaPicker,
  pendingDownloadSelections, pendingDownloadStarts,
  capturePostScreenshot, runPostScreenshot, installPostScreenshotMenu, exportScreenshotDiagnostic,
  screenshotReport: () => lastScreenshotReport,
  stopScreenshotMenu: () => screenshotMenuCleanup?.(),
  mockScreenshotTransport: transport => {const original=screenshotRequestBytes;screenshotRequestBytes=transport;return()=>{screenshotRequestBytes=original;};},
  watchNotificationWork: callback => {
    const render=renderNotificationSubscriptions, schedule=scheduleNotificationSubscriptionsPersist, capture=cacheNotificationAccount;
    renderNotificationSubscriptions=(...args)=>{callback('renders');return render(...args);};
    scheduleNotificationSubscriptionsPersist=(...args)=>{callback('schedules');return schedule(...args);};
    cacheNotificationAccount=(...args)=>{callback('captures');return capture(...args);};
    return()=>{renderNotificationSubscriptions=render;scheduleNotificationSubscriptionsPersist=schedule;cacheNotificationAccount=capture;};
  },
  mockDownloadTransport: overrides => {
    const fetch = fetchBlobWithRetry, save = saveBlob, lookup = requestTweetDetailMedia;
    if (overrides.fetch) fetchBlobWithRetry = overrides.fetch;
    if (overrides.save) saveBlob = overrides.save;
    if (overrides.lookup) requestTweetDetailMedia = overrides.lookup;
    return () => {fetchBlobWithRetry=fetch;saveBlob=save;requestTweetDetailMedia=lookup;};
  },
  watchViewWork: callback => {
    const card = renderPostItem, filter = filterPosts, settings = refreshSettingsUI;
    renderPostItem = post => {callback('cards'); return card(post);};
    filterPosts = posts => {callback('filters'); return filter(posts);};
    refreshSettingsUI = () => {callback('settings'); return settings();};
  },
  watchCapture: callback => {const original = captureArticle; captureArticle = article => {callback(article); return original(article);};}
`, `download = (filename, blob) => globalThis.__downloads.push({filename, blob});
if(globalThis.__notificationViewerOverride!==undefined)getCurrentViewerId=()=>globalThis.__notificationViewerOverride;`);
const fixture = await readFile(new URL('./fixtures/critical-fixes.browser.js', import.meta.url), 'utf8');
const probeSource = await readFile(new URL('../BetterX-compat-probe.user.js', import.meta.url), 'utf8');
const probeFixture = await readFile(new URL('./fixtures/compat-probe.browser.js', import.meta.url), 'utf8');
const downloadFixture = await readFile(new URL('./fixtures/download-selection.browser.js', import.meta.url), 'utf8');
const screenshotFixture = await readFile(new URL('./fixtures/post-screenshot.browser.js', import.meta.url), 'utf8');
const dismissFixture = await readFile(new URL('./fixtures/dismiss-widgets.browser.js', import.meta.url), 'utf8');
const authorFixture = await readFile(new URL('./fixtures/author-links.browser.js', import.meta.url), 'utf8');
const badgeStartupFixture = await readFile(new URL('./fixtures/badge-startup.browser.js', import.meta.url), 'utf8');
const badgeStartupScript = instrumentUserscript('boot', 'openDb=()=>new Promise(()=>{});');
const nativeProfileScript = instrumentUserscript('redirectBareProfileToPreferredView', `
state.settingsLoaded = true;
state.settings.profileDefaultView = 'video';
`);
const notificationFixture = await readFile(new URL('./fixtures/notification-sync.browser.js', import.meta.url), 'utf8');
const reconcileFixture = await readFile(new URL('./fixtures/notification-reconcile.browser.js', import.meta.url), 'utf8');
const accountFixture = await readFile(new URL('./fixtures/notification-accounts.browser.js', import.meta.url), 'utf8');
const accountFrameHtml = await readFile(new URL('./fixtures/notification-account-frame.html', import.meta.url), 'utf8');
const mobilePostMenu = await readFile(new URL('./fixtures/mobile-post-more.html', import.meta.url), 'utf8');
const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>BetterX critical regressions</title>
<style>body{margin:0}#results{white-space:pre-wrap;overflow-wrap:anywhere}</style>
<script>
window.__downloads=[];window.__confirmCount=0;window.__alerts=[];window.__browserErrors=[];
window.__mobilePostMoreHtml=${JSON.stringify(mobilePostMenu)};
window.GM_getValue=(_key,fallback)=>fallback;window.GM_setValue=()=>{};window.GM_registerMenuCommand=()=>{};window.GM_info={script:{},scriptHandler:'Regression'};
document.cookie='twid=u%3D123;path=/';
window.alert=message=>__alerts.push(message);window.confirm=()=>{__confirmCount++;return true;};
addEventListener('error',event=>__browserErrors.push(String(event.error||event.message)));addEventListener('unhandledrejection',event=>__browserErrors.push(String(event.reason)));
</script><script src="/userscript.js"></script><body><main role="main"><div data-testid="primaryColumn"></div></main><pre id="results">RUNNING</pre><script src="/download-fixture.js"></script><script src="/screenshot-fixture.js"></script><script src="/dismiss-fixture.js"></script><script src="/author-fixture.js"></script><script src="/badge-startup-fixture.js"></script><script src="/notification-fixture.js"></script><script src="/reconcile-fixture.js"></script><script src="/account-fixture.js"></script><script src="/fixture.js"></script></body></html>`;
const server = createServer((req, res) => {
  if (req.url === '/nativeprofile' || req.url === '/nativeprofile/media?filter=video') {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (req.url === '/nativeprofile') {
      res.end('<!doctype html><script src="/native-profile.js"></script><script>history.replaceState({page:"original profile"}, "", location.href); __test.redirectBareProfileToPreferredView();</script>');
    } else {
      res.end('<!doctype html><body data-native-profile="ready">Video profile</body>');
    }
    return;
  }
  if (req.url === '/native-profile.js') {
    res.setHeader('content-type', 'application/javascript; charset=utf-8');
    res.end(nativeProfileScript);
    return;
  }
  const body = req.url === '/userscript.js' ? script : req.url?.startsWith('/account-frame.html?') ? accountFrameHtml : req.url === '/fixture.js' ? fixture : req.url === '/download-fixture.js' ? downloadFixture : req.url === '/screenshot-fixture.js' ? screenshotFixture : req.url === '/dismiss-fixture.js' ? dismissFixture : req.url === '/author-fixture.js' ? authorFixture : req.url === '/badge-startup-fixture.js' ? badgeStartupFixture : req.url === '/badge-startup.js' ? badgeStartupScript : req.url === '/notification-fixture.js' ? notificationFixture : req.url === '/reconcile-fixture.js' ? reconcileFixture : req.url === '/account-fixture.js' ? accountFixture : html;
  res.setHeader('content-type', req.url?.endsWith('.js') ? 'application/javascript; charset=utf-8' : 'text/html; charset=utf-8');
  res.end(body);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const profile = await mkdtemp(join(tmpdir(), 'betterx-critical-browser-'));
const browser = spawn(executable, ['--headless', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let socket;
try {
  let port;
  for (let attempt = 0; attempt < 100; attempt++) {
    try { port = Number((await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]); break; } catch {}
    await sleep(100);
  }
  assert.ok(port, 'Browser debugging endpoint did not start');
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`, { headers: { connection: 'close' } })).json();
  socket = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let sequence = 0;
  const pending = new Map();
  const transportErrors = [];
  socket.onmessage = event => {
    const result = JSON.parse(event.data);
    if (result.method === 'Fetch.requestPaused') {
      const {requestId,resourceType,request} = result.params;
      // Serve deterministic preview images without contacting X or its CDN.
      const hue = [...request.url].reduce((sum,char)=>sum+char.charCodeAt(0),0)%360;
      const testColor = request.url.match(/\/betterx-shot\/(red|green|yellow|blue)/)?.[1];
      const colors={red:'#dc1e28',green:'#14c83c',yellow:'#fabe00',blue:'#1450e6'};
      const svg = testColor ? `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="${colors[testColor]}"/></svg>`
        : `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240"><rect width="240" height="240" fill="hsl(${hue},45%,32%)"/><circle cx="155" cy="75" r="36" fill="hsl(${hue},65%,75%)"/><path d="M0 240 90 100 200 240" fill="hsl(${hue},55%,55%)"/></svg>`;
      const response = resourceType === 'Image' || testColor
        ? send('Fetch.fulfillRequest',{requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'image/svg+xml'},{name:'Access-Control-Allow-Origin',value:'*'},{name:'Access-Control-Allow-Methods',value:'GET, OPTIONS'},{name:'Access-Control-Allow-Headers',value:'*'}],body:Buffer.from(svg).toString('base64')})
        : send('Fetch.failRequest',{requestId,errorReason:'Aborted'});
      response.catch(error=>transportErrors.push(String(error)));
      return;
    }
    const request = pending.get(result.id);
    if (!request) return;
    pending.delete(result.id);
    clearTimeout(request.timer);
    result.error ? request.reject(new Error(JSON.stringify(result.error))) : request.resolve(result.result);
  };
  socket.onclose = () => {
    for (const request of pending.values()) { clearTimeout(request.timer); request.reject(new Error('Browser disconnected')); }
    pending.clear();
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Browser command timed out: ${method}`)); }, 20000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params }));
  });
  await send('Fetch.enable',{patterns:[{urlPattern:'https://*'}]});
  await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` });
  let results;
  let hoveredAuthorLinks = false;
  let profileClickSequence = 0;
  for (let attempt = 0; attempt < 300; attempt++) {
    const response = await send('Runtime.evaluate', {
      expression: '({results:window.__browserResults,hoverPoint:window.__authorLinksHoverPoint,profilePoint:window.__profileClickPoint})',returnByValue:true,
    });
    const snapshot = response.result?.value;
    results = snapshot?.results;
    if (results) break;
    if (snapshot?.hoverPoint && !hoveredAuthorLinks) {
      hoveredAuthorLinks = true;
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',...snapshot.hoverPoint});
    }
    if (snapshot?.profilePoint?.sequence > profileClickSequence) {
      const { sequence, x, y } = snapshot.profilePoint;
      profileClickSequence = sequence;
      const click = { x, y, button: 'left', clickCount: 1 };
      await send('Input.dispatchMouseEvent', { ...click, type: 'mousePressed', buttons: 1 });
      await send('Input.dispatchMouseEvent', { ...click, type: 'mouseReleased', buttons: 0 });
    }
    await sleep(200);
  }
  assert.ok(results, 'Browser regressions did not finish');
  if(process.env.BETTERX_SCREENSHOT_DIR){
    const preview=await send('Runtime.evaluate',{expression:'new Promise(resolve=>{if(!window.__screenshotPreview)return resolve(null);const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.readAsDataURL(__screenshotPreview);})',awaitPromise:true,returnByValue:true});
    if(preview.result.value){await mkdir(process.env.BETTERX_SCREENSHOT_DIR,{recursive:true});await writeFile(join(process.env.BETTERX_SCREENSHOT_DIR,'post-screenshot.png'),Buffer.from(preview.result.value.split(',')[1],'base64'));}
  }
  for (const mobile of [false,true]) {
    const name = mobile ? 'native mobile touch hold, responsive picker and short tap' : 'native desktop mouse hold and selected ZIP download';
    try {
      await send('Emulation.setDeviceMetricsOverride',{width:mobile?390:1100,height:mobile?844:800,deviceScaleFactor:1,mobile});
      await send('Emulation.setTouchEmulationEnabled',{enabled:mobile,maxTouchPoints:1});
      await send('Emulation.setPageScaleFactor',{pageScaleFactor:1});
      const setup = await send('Runtime.evaluate',{expression:`window.__prepareNativeDownloadTest(${mobile})`,returnByValue:true});
      assert.ok(!setup.exceptionDetails,JSON.stringify(setup.exceptionDetails));
      const {x,y} = setup.result.value;
      if (mobile) await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
      else {
        await send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y});
        await send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1});
      }
      await sleep(600);
      const opened = await send('Runtime.evaluate',{expression:'!!document.querySelector("#BetterX-media-picker")',returnByValue:true});
      assert.equal(opened.result.value,true,'The native hold did not open the picker');
      const viewport = await send('Runtime.evaluate',{expression:'({width:visualViewport.width,scale:visualViewport.scale,layout:document.documentElement.clientWidth})',returnByValue:true});
      if(mobile)assert.ok(Math.abs(viewport.result.value.width-390)<1 && viewport.result.value.scale===1,JSON.stringify(viewport.result.value));
      if (mobile) await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      else await send('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',buttons:0,clickCount:1});
      await sleep(80);
      const stable = await send('Runtime.evaluate',{expression:'({open:!!document.querySelector("#BetterX-media-picker"),requests:__nativeDownload.requests.length,events:__nativeDownload.events})',returnByValue:true});
      assert.ok(stable.result.value.open && stable.result.value.requests===0,`Releasing the native hold closed the picker or started a download: ${JSON.stringify(stable.result.value)}`);
      if (process.env.BETTERX_SCREENSHOT_DIR) {
        await mkdir(process.env.BETTERX_SCREENSHOT_DIR,{recursive:true});
        const shot=await send('Page.captureScreenshot',{format:'png'});
        await writeFile(join(process.env.BETTERX_SCREENSHOT_DIR,`media-picker-${mobile?'mobile':'desktop'}.png`),Buffer.from(shot.data,'base64'));
      }
      if (mobile) {
        const layout = await send('Runtime.evaluate',{expression:'__nativeDownload.checkMobileLayout()',returnByValue:true});
        assert.equal(layout.result.value,true,'The mobile dialog does not fit within the visible viewport');
        const cancelPoint = await send('Runtime.evaluate',{expression:'__nativeDownload.targetPoint("[data-media-cancel]")',returnByValue:true});
        await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[cancelPoint.result.value]});
        await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        const cancelled = await send('Runtime.evaluate',{expression:'!document.querySelector("#BetterX-media-picker") && __nativeDownload.requests.length===0',returnByValue:true});
        assert.equal(cancelled.result.value,true,'A native touch on Cancel was blocked');
        await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
        await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      } else {
        for (const selector of ['.BetterX-media-picker-item:nth-child(1) .BetterX-media-picker-thumb','.BetterX-media-picker-item:nth-child(3) input','[data-media-confirm]']) {
          const point = await send('Runtime.evaluate',{expression:`__nativeDownload.targetPoint(${JSON.stringify(selector)})`,returnByValue:true});
          await send('Input.dispatchMouseEvent',{type:'mouseMoved',...point.result.value});
          await send('Input.dispatchMouseEvent',{type:'mousePressed',...point.result.value,button:'left',buttons:1,clickCount:1});
          await send('Input.dispatchMouseEvent',{type:'mouseReleased',...point.result.value,button:'left',buttons:0,clickCount:1});
        }
      }
      const completed = await send('Runtime.evaluate',{expression:`__nativeDownload.verify(${mobile?4:2})`,awaitPromise:true,returnByValue:true});
      assert.ok(!completed.exceptionDetails,JSON.stringify(completed.exceptionDetails));
      assert.equal(completed.result.value,true,'The native download did not match the selected media');
      results.push({name,passed:true,viewport:viewport.result.value});
    } catch(error) {results.push({name,passed:false,error:String(error.stack||error)});}
    finally {await send('Runtime.evaluate',{expression:'window.__nativeDownload?.cleanup()'});}
  }
  try {
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await send('Emulation.setTouchEmulationEnabled', { enabled: false, maxTouchPoints: 1 });
    const evaluate = async expression => {
      const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails));
      return result.result.value;
    };
    const read = () => evaluate('__nativeLayoutResize.get()');
    const point = edge => evaluate(`__nativeLayoutResize.point("${edge}")`);
    const settings = partial => evaluate(`__nativeLayoutResize.settings(${JSON.stringify(partial)})`);
    const compare = (actual, expected, message) => assert.ok(actual.every((value, index) => Math.abs(value - expected[index]) <= 1),
      message + ': ' + JSON.stringify(actual) + ' vs ' + JSON.stringify(expected));
    const press = async edge => {
      const p = await point(edge);
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...p });
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...p, button: 'left', buttons: 1, clickCount: 1 });
      return p;
    };
    const move = async (p, delta) => {
      const target = { x: p.x + delta, y: p.y };
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...target, button: 'left', buttons: 1 });
      await sleep(50);
      return target;
    };
    const release = p => send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...p, button: 'left', buttons: 0, clickCount: 1 });
    const initial = await evaluate('window.__prepareNativeLayoutResize()');
    assert.deepEqual(initial.visible, ['left', 'right']);
    const hover = await point('left');
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...hover });
    await sleep(180);
    const highlighted = await read();
    assert.equal(highlighted.cursor, 'ew-resize');
    assert.equal(highlighted.line, '3px');
    assert.equal(highlighted.color, 'rgb(29, 155, 240)');
    const leftEnd = await move(await press('left'), 64);
    const leftPreview = await read();
    const leftWidths = [initial.widths[0] + 64, initial.widths[1] - 64, initial.widths[2]];
    compare(leftPreview.widths, leftWidths, 'The left divider should transfer width from the timeline');
    assert.equal(leftPreview.auto, true, 'Preview must not persist settings');
    assert.equal(leftPreview.dragging, true);
    await release(leftEnd);
    const leftSaved = await read();
    compare(leftSaved.widths, leftWidths, 'The left preview must survive release');
    compare(leftSaved.stored, leftWidths, 'The resized widths must be saved');
    assert.equal(leftSaved.auto, false);
    const rightEnd = await move(await press('right'), -80);
    await release(rightEnd);
    const rightWidths = [leftWidths[0], leftWidths[1] - 80, leftWidths[2] + 80];
    compare((await read()).widths, rightWidths, 'The right divider should transfer width from the timeline');
    compare(await evaluate('__nativeLayoutResize.savedWidths()'), rightWidths, 'Both sidebars and the timeline must persist in IndexedDB');
    const cancelled = await move(await press('left'), 360);
    const limited = await read();
    compare(limited.widths, [rightWidths[0] + rightWidths[1] - 320, 320, rightWidths[2]],
      'The divider must stop when the timeline reaches its minimum width');
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await release(cancelled);
    const afterCancel = await read();
    compare(afterCancel.widths, rightWidths, 'Escape must restore the saved widths');
    assert.equal(afterCancel.dragging, false);
    await evaluate('document.querySelector("[data-layout-resize-edge=right]").focus()');
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
    compare((await read()).widths, [rightWidths[0], rightWidths[1] + 8, rightWidths[2] - 8], 'Keyboard resizing should save fine adjustments');
    const resetPoint = await point('left');
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...resetPoint, button: 'left', buttons: 1, clickCount: 2 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...resetPoint, button: 'left', buttons: 0, clickCount: 2 });
    const reset = await read();
    assert.equal(reset.auto, true);
    compare(reset.widths, initial.widths, 'Double-click must restore the native layout');
    await settings({ layoutHideLeftbar: true });
    assert.deepEqual((await read()).visible, ['right']);
    const hiddenStart = await read();
    await release(await move(await press('right'), -40));
    compare((await read()).widths, [0, hiddenStart.widths[1] - 40, hiddenStart.widths[2] + 40], 'A visible sidebar can still be resized independently');
    await settings({ layoutFillCenter: true });
    assert.deepEqual((await read()).visible, []);
    await settings({ layoutFillCenter: false, layoutHideLeftbar: false, layoutDragResize: false });
    assert.deepEqual((await read()).visible, []);
    await settings({ layoutEnabled: false, layoutDragResize: true });
    assert.deepEqual((await read()).visible, []);
    compare((await read()).widths, initial.widths, 'Disabling the layout must restore native widths');
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await settings({ layoutEnabled: true, layoutDragResize: true, layoutAutoWidth: true });
    assert.deepEqual((await read()).visible, []);
    results.push({ name: 'native desktop layout dividers resize, persist, cancel, reset and respect hidden columns', passed: true });
  } catch (error) {
    results.push({ name: 'native desktop layout dividers resize, persist, cancel, reset and respect hidden columns', passed: false, error: String(error.stack || error) });
  } finally {
    await send('Runtime.evaluate', { expression: 'window.__nativeLayoutResize?.cleanup(); delete window.__nativeLayoutResize;' });
  }
  for (const mobile of [false, true]) {
    for (const detail of [false, true]) {
      const name = `native ${mobile ? 'touch' : 'mouse'} opens every ${detail ? 'detail' : 'timeline'} grid photo`;
      try {
        await send('Emulation.setDeviceMetricsOverride', { width: mobile ? 390 : 1100, height: 844, deviceScaleFactor: 1, mobile });
        await send('Emulation.setTouchEmulationEnabled', { enabled: mobile, maxTouchPoints: 1 });
        await send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
        const setup = await send('Runtime.evaluate', {
          expression: `window.__prepareNativeGridPreview(${detail})`, returnByValue: true,
        });
        assert.ok(!setup.exceptionDetails, JSON.stringify(setup.exceptionDetails));
        const points = setup.result.value;
        for (const { x, y, expected } of points) {
          if (mobile) {
            await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
            await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          } else {
            await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
            await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
            await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
          }
          const result = await send('Runtime.evaluate', { expression: 'window.__nativeGridPreview.takeEvents()', returnByValue: true });
          assert.deepEqual(result.result.value, [expected], 'The image or its ALT button received the wrong native event');
        }
        results.push({ name, passed: true, clickTargets: points.length });
      } catch (error) {
        results.push({ name, passed: false, error: String(error.stack || error) });
      } finally {
        await send('Runtime.evaluate', { expression: 'window.__nativeGridPreview?.cleanup(); delete window.__nativeGridPreview;' });
      }
    }
  }
  try {
    const setup=await send('Runtime.evaluate',{expression:'window.__prepareNativeMobileScreenshot()',returnByValue:true});
    assert.ok(!setup.exceptionDetails,JSON.stringify(setup.exceptionDetails));
    const point=setup.result.value;
    await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
    await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await sleep(60);
    const action=await send('Runtime.evaluate',{expression:'window.__nativeMobileScreenshot.menuPoint()',returnByValue:true});
    assert.ok(!action.exceptionDetails,JSON.stringify(action.exceptionDetails));
    await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[action.result.value]});
    await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    const saved=await send('Runtime.evaluate',{expression:'window.__nativeMobileScreenshot.verify()',awaitPromise:true,returnByValue:true});
    assert.equal(saved.result.value,true,'Native touch did not save the current post from its mobile sheet');
    results.push({name:'native mobile touch opens the roleless More sheet and saves a PNG',passed:true});
  }catch(error){results.push({name:'native mobile touch opens the roleless More sheet and saves a PNG',passed:false,error:String(error.stack||error)});}
  finally{await send('Runtime.evaluate',{expression:'window.__nativeMobileScreenshot?.cleanup()'});}
  const probeCheck = await send('Runtime.evaluate', {
    expression: `(${probeFixture})(${JSON.stringify(probeSource)})`,
    awaitPromise: true, returnByValue: true,
  });
  assert.equal(probeCheck.result.value, true, probeCheck.exceptionDetails?.exception?.description);
  results.push({ name: 'compatibility probe distinguishes layout changes, settings and masked reports', passed: true });
  console.log(JSON.stringify(results, null, 2));
  assert.equal(results.length, 86);
  assert.ok(results.every(result => result.passed), 'One or more browser regressions failed');
  const errors = await send('Runtime.evaluate', { expression: 'window.__browserErrors', returnByValue: true });
  assert.deepEqual(errors.result.value, [], 'Browser emitted unexpected errors');
  assert.deepEqual(transportErrors, [], 'The isolated image transport failed');
  console.log('Browser regressions passed with real DOM, focus/selection, multi-volume restore and IndexedDB.');
} finally {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ id: -1, method: 'Browser.close' }));
  await Promise.race([once(browser, 'exit'), sleep(2000)]);
  socket?.close();
  if (browser.exitCode === null) browser.kill();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
