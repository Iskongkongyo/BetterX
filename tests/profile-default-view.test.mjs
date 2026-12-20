import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadUserscript } from './helpers/userscript-harness.mjs';

function createSession(path = '/home', navigationType = 'navigate') {
  const location = new URL(path, 'https://x.com');
  const windowListeners = new Map();
  const documentListeners = new Map();
  const storage = new Map();
  const documentNavigations = [];
  const historyOperations = [];
  const timers = new Map();
  let nextTimer = 0;
  const history = {
    state: null,
    pushState(state, _title, rawUrl) {
      this.state = state;
      location.href = new URL(rawUrl, location.href).href;
      historyOperations.push({ method: 'push', url: location.href, state });
    },
    replaceState(state, _title, rawUrl) {
      this.state = state;
      location.href = new URL(rawUrl, location.href).href;
      historyOperations.push({ method: 'replace', url: location.href, state });
    },
  };
  location.assign = (url) => {
    documentNavigations.push({ method: 'assign', url });
    history.pushState(null, '', url);
  };
  location.replace = (url) => {
    documentNavigations.push({ method: 'replace', url });
    history.replaceState(history.state, '', url);
  };
  const routeEvents = [];
  let renderedProfiles = null;
  function profileTablists() {
    const handles = renderedProfiles ?? [location.pathname.split('/')[1]];
    const links = handles.map(handle => Object.assign(new URL('/' + handle + '/with_replies', location.href), {
      getClientRects: () => [{}],
    }));
    return [{
      closest: () => null, getClientRects: () => [{}],
      querySelectorAll: selector => selector === 'a[href]' ? links : [],
    }];
  }
  class PopStateEvent {
    constructor(type, { state }) {
      this.type = type;
      this.state = state;
      this.isTrusted = false;
    }
  }
  const context = loadUserscript(
    'redirectBareProfileToPreferredView, installProfileDefaultViewLinkRewrite, installNavigationListener',
    'now = () => globalThis.clock; refreshAuthorLinks = () => {}; installNetworkHooks = () => {}; applyLayoutEnhancements = () => {}; scanArticles = () => {};',
    {
      clock: 1000,
      location,
      history,
      performance: { getEntriesByType: () => [{ type: navigationType }] },
      sessionStorage: {
        getItem: (key) => storage.get(key) ?? null,
        setItem: (key, value) => storage.set(key, value),
        removeItem: (key) => storage.delete(key),
      },
      document: {
        readyState: 'loading',
        documentElement: { lang: 'zh-CN' },
        addEventListener: (type, fn) => documentListeners.set(type, fn),
        querySelectorAll: selector => selector.includes('tablist') ? profileTablists() : [],
      },
      PopStateEvent,
      dispatchEvent(event) {
        routeEvents.push({ url: location.href, state: event.state });
        windowListeners.get(event.type)?.(event);
      },
      addEventListener: (type, fn) => windowListeners.set(type, fn),
      removeEventListener: type => windowListeners.delete(type),
      setTimeout: (fn, delay) => { const id = ++nextTimer; timers.set(id, { fn, at: context.clock + delay }); return id; },
      clearTimeout: id => timers.delete(id),
    },
  );
  const api = context.__test;
  api.state.settingsLoaded = true;
  Object.assign(api.state.settings, { profileDefaultView: 'photo', profilePostSort: 'recent' });
  function flush() {
    for (let step = 0; step < 100 && timers.size; step++) {
      const [id, timer] = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      timers.delete(id);
      context.clock = Math.max(context.clock, timer.at);
      timer.fn();
    }
    assert.equal(timers.size, 0, 'Profile navigation must settle');
  }
  return {
    api,
    location,
    history,
    documentNavigations,
    historyOperations,
    routeEvents,
    renderProfiles: (...handles) => { renderedProfiles = handles; },
    renderLater: (delay, ...handles) => context.setTimeout(() => { renderedProfiles = handles; }, delay),
    flush,
    push: (url) => { history.pushState(null, '', url); flush(); },
    replace: (url) => { history.replaceState(null, '', url); flush(); },
    elapse: (ms) => { context.clock += ms; },
    traverse(url) {
      location.href = new URL(url, location.href).href;
      windowListeners.get('popstate')({ isTrusted: true });
      flush();
    },
    click(url, role = '') {
      const link = new URL(url, location.href);
      const initial = link.href;
      let href = url;
      link.getAttribute = name => name === 'role' ? role : name === 'href' ? href : null;
      link.setAttribute = (name, value) => {
        if (name !== 'href') return;
        href = value;
        link.href = new URL(value, initial).href;
      };
      link.hasAttribute = () => false;
      link.closest = () => null;
      const event = {
        target: { closest: (selector) => selector === 'a[href]' ? link : null },
        button: 0,
        isTrusted: true,
        defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true; },
        stopImmediatePropagation() {},
      };
      documentListeners.get('click')(event);
      assert.equal(link.href, initial, 'X must receive the unmodified author URL on first visit');
      if (!event.defaultPrevented) {
        history.pushState({ route: link.pathname + link.search }, '', link.href);
      }
      flush();
      assert.equal(link.href, initial, 'The author link must be restored after the click');
      return event.defaultPrevented;
    },
    current() { return location.pathname + location.search; },
  };
}

test('closing a profile post keeps the chosen Posts tab after the old guard would expire', () => {
  const session = createSession();
  session.api.installNavigationListener();
  session.api.installProfileDefaultViewLinkRewrite();
  session.push('/Alice');
  assert.equal(session.current(), '/Alice/media');
  session.click('/Alice', 'tab');
  assert.equal(session.current(), '/Alice');
  session.push('/Alice/status/123/photo/1');
  session.elapse(60000);
  session.replace('/Alice');
  assert.equal(session.current(), '/Alice');
});

test('browser back and forward preserve the saved profile tab and its query', () => {
  const session = createSession('/Alice/media?filter=photo');
  session.api.installNavigationListener();
  session.api.installProfileDefaultViewLinkRewrite();
  session.click('/Alice?sort=recent', 'tab');
  session.push('/another/status/321');
  session.elapse(60000);
  session.traverse('/Alice?sort=recent');
  assert.equal(session.current(), '/Alice?sort=recent');
  session.traverse('/Alice/media?filter=photo');
  assert.equal(session.current(), '/Alice/media?filter=photo');
  session.push('/home');
  session.traverse('/Alice?sort=recent');
  assert.equal(session.current(), '/Alice?sort=recent');
});

test('a profile can return from a post by another author in the same visit', () => {
  const session = createSession('/Alice/with_replies');
  session.api.installNavigationListener();
  session.push('/another/status/321');
  session.replace('/alice');
  assert.equal(session.current(), '/alice');
});

test('same-profile links stay in the visit and a fresh entry still applies the defaults', () => {
  const session = createSession();
  session.api.installNavigationListener();
  session.api.installProfileDefaultViewLinkRewrite();
  session.push('/Alice');
  assert.equal(session.current(), '/Alice/media');
  assert.equal(session.click('/alice'), false);
  assert.equal(session.current(), '/alice');
  session.push('/home');
  session.push('/Alice');
  assert.equal(session.current(), '/Alice/media');
  assert.equal(session.click('/Bob'), false);
  assert.equal(session.current(), '/Bob/media');
});

test('a standalone detail does not count as an existing author profile visit', () => {
  const session = createSession('/Alice/status/123');
  session.api.installNavigationListener();
  session.api.installProfileDefaultViewLinkRewrite();
  assert.equal(session.click('/Alice'), false);
  assert.equal(session.current(), '/Alice/media');
});

test('startup applies defaults to a new entry and preserves reloads and history loads', () => {
  const direct = createSession('/Alice?ref=direct');
  assert.equal(direct.api.redirectBareProfileToPreferredView(), true);
  assert.equal(direct.current(), '/Alice/media?ref=direct');
  for (const navigationType of ['reload', 'back_forward']) {
    const restored = createSession('/Alice?sort=recent', navigationType);
    assert.equal(restored.api.redirectBareProfileToPreferredView(), false);
    assert.equal(restored.current(), '/Alice?sort=recent');
  }
});

test('the three media tabs use the current X filters and retain explicit navigation', () => {
  for (const [view, suffix] of [['photo', ''], ['video', '?filter=video'], ['live', '?filter=live']]) {
    const session = createSession();
    Object.assign(session.api.state.settings, { profileDefaultView: view, profilePostSort: 'popular' });
    session.api.installNavigationListener();
    session.api.installProfileDefaultViewLinkRewrite();
    assert.equal(session.click('/Alice'), false);
    assert.equal(session.current(), '/Alice/media' + suffix);
    assert.deepEqual(session.documentNavigations, []);
    assert.equal(session.click('/Alice/media?filter=live', 'tab'), false);
    assert.equal(session.current(), '/Alice/media?filter=live');
    session.push('/home');
    session.traverse('/Alice/media?filter=live');
    assert.equal(session.current(), '/Alice/media?filter=live');
  }
});

test('a fresh profile preserves the timeline document and uses the native target router state', () => {
  const session = createSession();
  Object.assign(session.api.state.settings, { profileDefaultView: 'video' });
  session.api.installNavigationListener();
  session.api.installProfileDefaultViewLinkRewrite();
  session.history.replaceState({ timeline: 'home' }, '', '/home');
  assert.equal(session.click('/Alice'), false);
  assert.equal(session.current(), '/Alice/media?filter=video');
  assert.equal(session.history.state.route, '/Alice');
  assert.deepEqual(session.documentNavigations, []);
  assert.deepEqual(session.historyOperations.slice(1).map(op => [op.method, new URL(op.url).pathname]), [['push', '/Alice'], ['replace', '/Alice/media']]);
  assert.equal(session.routeEvents.length, 1);
  assert.equal(session.routeEvents[0].state.route, '/Alice');
  session.traverse('/home');
  session.click('/Bob');
  assert.equal(session.current(), '/Bob/media?filter=video');
  assert.equal(session.documentNavigations.length, 0);
  const direct = createSession('/Alice');
  Object.assign(direct.api.state.settings, { profileDefaultView: 'video' });
  assert.equal(direct.api.redirectBareProfileToPreferredView(), true);
  assert.deepEqual(direct.documentNavigations, [{ method: 'replace', url: 'https://x.com/Alice/media?filter=video' }]);
});

test('boot does not apply startup defaults after the user has already navigated', () => {
  const session = createSession();
  session.api.installNavigationListener({ deferRefresh: true });
  session.push('/Alice/media?filter=photo');
  session.push('/Alice');
  assert.equal(session.api.redirectBareProfileToPreferredView(), false);
  assert.equal(session.current(), '/Alice');
});

test('new visits still apply the saved sort and same-profile sort changes survive a detail', () => {
  const session = createSession();
  Object.assign(session.api.state.settings, { profileDefaultView: 'posts', profilePostSort: 'popular' });
  session.api.installNavigationListener();
  const state = { key: 'profile-entry' };
  session.history.pushState(state, '', '/Alice');
  session.flush();
  assert.equal(session.current(), '/Alice?sort=popular');
  assert.equal(session.history.state, state);
  assert.equal(session.routeEvents[0].state, state);
  session.replace('/Alice?sort=recent');
  session.push('/Alice/status/123');
  session.replace('/Alice?sort=recent');
  assert.equal(session.current(), '/Alice?sort=recent');
});

test('Highlights works after the target profile renders without a Highlights tab', () => {
  for (const sort of ['recent', 'popular']) {
    const session = createSession();
    Object.assign(session.api.state.settings, { profileDefaultView: 'highlights', profilePostSort: sort });
    session.api.installNavigationListener();
    session.api.installProfileDefaultViewLinkRewrite();
    session.history.replaceState({ timeline: 'home' }, '', '/home');
    session.click('/Lovislexus');
    const suffix = sort === 'popular' ? '?sort=popular' : '';
    assert.equal(session.current(), '/Lovislexus/highlights' + suffix);
    assert.deepEqual(session.documentNavigations, []);
    assert.deepEqual(session.historyOperations.map(op => op.method), ['replace', 'push', 'replace']);
    assert.equal(session.routeEvents.length, 1);
    assert.equal(session.routeEvents[0].state.route, '/Lovislexus');
    session.replace('/Lovislexus');
    assert.equal(session.current(), '/Lovislexus', 'A fallback by X must not cause a redirect loop');
    session.push('/home');
    session.click('/Lovislexus?ref=author#bio');
    assert.equal(session.current(), '/Lovislexus/highlights?ref=author' + (sort === 'popular' ? '&sort=popular' : ''));
    assert.equal(session.location.hash, '#bio');
    const direct = createSession('/Lovislexus');
    Object.assign(direct.api.state.settings, { profileDefaultView: 'highlights', profilePostSort: sort });
    assert.equal(direct.api.redirectBareProfileToPreferredView(), true);
    assert.equal(direct.current(), '/Lovislexus/highlights' + suffix);
  }
});

test('an absent, stale or partially updated tablist never triggers a speculative media route', () => {
  for (const handles of [[], ['Alice'], ['Alice', 'Bob']]) {
    const session = createSession();
    session.api.state.settings.profileDefaultView = 'video';
    session.api.installNavigationListener();
    session.api.installProfileDefaultViewLinkRewrite();
    session.renderProfiles(...handles);
    session.click('/Bob');
    assert.equal(session.current(), '/Bob');
    assert.equal(session.routeEvents.length, 0);
    assert.equal(session.historyOperations.length, 1);
    session.push('/home');
    session.renderLater(2300, 'bOb');
    session.click('/Bob');
    assert.equal(session.current(), '/Bob/media?filter=video');
    assert.equal(session.routeEvents.length, 1);
  }
});

test('pending profile navigation is cancelled by another route, history traversal or a setting change', () => {
  for (const interruption of ['detail', 'back', 'disable']) {
    const session = createSession();
    session.api.installNavigationListener();
    session.api.state.settings.profileDefaultView = 'highlights';
    session.history.pushState({ idx: 2 }, '', '/Alice');
    if (interruption === 'detail') session.push('/Alice/status/123');
    if (interruption === 'back') session.traverse('/home');
    if (interruption === 'disable') session.api.state.settings.profileDefaultViewEnabled = false;
    session.flush();
    assert.equal(session.routeEvents.length, 0);
    assert.deepEqual(session.documentNavigations, []);
  }
});
