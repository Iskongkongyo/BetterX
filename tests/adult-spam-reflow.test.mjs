import assert from 'node:assert/strict';
import { loadUserscript } from './helpers/userscript-harness.mjs';

let activeTabInnerTextReads = 0;
const ctx = loadUserscript(`
  getActiveTabText,
  getPostElementText,
  captureAdultSpamScrollAnchors,
  setAdultSpamHidden,
`, '', {
  innerHeight: 800,
  scrollY: 0,
  document: {
    cookie: '',
    documentElement: { lang: 'zh-CN', clientHeight: 800 },
    querySelectorAll(sel) {
      if (sel.includes('aria-selected="true"')) {
        return [{
          textContent: 'Following',
          get innerText() { activeTabInnerTextReads++; return 'Following'; },
          closest: () => null,
        }];
      }
      return [];
    },
  },
});
const api = ctx.__test;

// 1. getActiveTabText prefers textContent and avoids forced reflow via innerText
assert.equal(api.getActiveTabText(), 'Following');
assert.equal(activeTabInnerTextReads, 0, 'getActiveTabText 不应优先读取会触发强制重排的 innerText');

// 2. getPostElementText walks DOM without reading innerText, preserving <br>, block breaks, emoji alt, and excluding nested <article>
let postInnerTextReads = 0;
const textNode = (value) => ({ nodeType: 3, nodeValue: value });
const elNode = (tagName, children = [], attrs = {}) => ({
  nodeType: 1,
  tagName,
  childNodes: children,
  getAttribute: (name) => (Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null),
  get innerText() { postInnerTextReads++; return 'FORCED_REFLOW'; },
});

const richTweetText = elNode('DIV', [
  elNode('SPAN', [textNode('第一行')]),
  elNode('BR'),
  elNode('SPAN', [textNode('第二行')]),
  elNode('IMG', [], { alt: '🔥' }),
  elNode('DIV', [textNode('段落三')]),
  elNode('ARTICLE', [elNode('SPAN', [textNode('内嵌引用正文不应混入')])]),
]);
const extracted = api.getPostElementText(richTweetText);
assert.equal(postInnerTextReads, 0, 'getPostElementText 遍历真实 DOM 节点时不得读取 innerText');
assert.equal(extracted, '第一行\n第二行🔥\n段落三\n');

// 3. captureAdultSpamScrollAnchors skips already-hidden articles before reading getBoundingClientRect
let hiddenRectReads = 0;
let visibleRectReads = 0;
const hiddenArticle = {
  classList: { contains: (name) => name === 'BetterX-adult-spam-hidden' },
  getBoundingClientRect() { hiddenRectReads++; return { top: 0, bottom: 0, height: 0 }; },
  querySelectorAll: () => [],
};
const visibleArticle = {
  classList: { contains: () => false },
  getBoundingClientRect() { visibleRectReads++; return { top: 120, bottom: 320, height: 200 }; },
  querySelectorAll: () => [],
};
const anchors = api.captureAdultSpamScrollAnchors([hiddenArticle, visibleArticle]);
assert.equal(hiddenRectReads, 0, '已隐藏的帖子不应再触发 getBoundingClientRect');
assert.equal(visibleRectReads, 1);
assert.equal(anchors.length, 1);

// 4. setAdultSpamHidden pauses playing videos inside newly hidden articles
const playingVideo = { paused: false, pauseCalls: 0, pause() { this.paused = true; this.pauseCalls++; } };
const pausedVideo = { paused: true, pauseCalls: 0, pause() { this.pauseCalls++; } };
const classes = new Set();
const mediaArticle = {
  dataset: {},
  classList: {
    add: (v) => classes.add(v),
    remove: (v) => classes.delete(v),
    contains: (v) => classes.has(v),
  },
  querySelectorAll: (sel) => (sel === 'video' ? [playingVideo, pausedVideo] : []),
};
api.setAdultSpamHidden(mediaArticle, { hidden: true, score: 10, reasons: ['测试'] });
assert.equal(playingVideo.paused, true, '隐藏帖子时应自动暂停正在播放的视频');
assert.equal(playingVideo.pauseCalls, 1);
assert.equal(pausedVideo.pauseCalls, 0);

console.log('Adult-spam reflow avoidance and hidden video pause passed.');
