import assert from 'node:assert/strict';
import { loadUserscript } from './helpers/userscript-harness.mjs';

const ctx = loadUserscript(`
  extractAuthor,
  extractText,
  getAdultSpamInput,
  evaluateAndApplyAdultSpam,
  unhideAdultSpam,
  adultSpamHiddenArticles,
  followedHandles,
  isPureRepostWrapperArticle,
  bumpAdultSpamRules: () => { adultSpamRulesVersion++; adultSpamCache = new WeakMap(); },
`);
const api = ctx.__test;

function makeNode({ tag = 'DIV', attrs = {}, text = '', children = [], ownerArticle = null }) {
  const node = {
    tagName: tag,
    textContent: text,
    innerText: text,
    children: [...children],
    parentElement: null,
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null; },
    get href() { return attrs.href ? new URL(attrs.href, 'https://x.com').href : ''; },
    closest(sel) {
      if (sel === 'article') return ownerArticle;
      if (sel.includes('tweetText') || sel.includes('quoteTweet') || sel.includes('blockquote')) return null;
      return null;
    },
    contains() { return false; },
    querySelector(sel) { return node.querySelectorAll(sel)[0] || null; },
    querySelectorAll(sel) {
      const results = [];
      const matches = (el, s) => {
        if (s === 'article') return el.tagName === 'ARTICLE';
        if (s === 'span') return el.tagName === 'SPAN';
        if (s === 'time') return el.tagName === 'TIME';
        if (s === 'a[href]') return el.tagName === 'A' && Boolean(el.getAttribute('href'));
        if (s.includes('a[href*="/status/"]')) return el.tagName === 'A' && String(el.getAttribute('href') || '').includes('/status/');
        if (s.includes('a[role="link"]') || s.includes('a[href^="/"]')) return el.tagName === 'A' && String(el.getAttribute('href') || '').startsWith('/');
        if (s.includes('div[dir="ltr"]') || s.includes('div[dir="auto"]')) return el.tagName === 'DIV' && (el.getAttribute('dir') === 'ltr' || el.getAttribute('dir') === 'auto');
        if (s.includes('[id$="-author"]')) return String(el.getAttribute('id') || '').endsWith('-author');
        if (s.includes('[data-testid="User-Name"]')) return el.getAttribute('data-testid') === 'User-Name';
        if (s.includes('div[lang]')) return el.tagName === 'DIV' && Boolean(el.getAttribute('lang'));
        if (s.includes('video_thumb')) return el.tagName === 'IMG' && String(el.getAttribute('src') || '').includes('video_thumb');
        return false;
      };
      const parts = sel.split(',').map((p) => p.trim());
      const walk = (parent) => {
        for (const child of parent.children || []) {
          if (parts.some((p) => matches(child, p))) results.push(child);
          walk(child);
        }
      };
      walk(node);
      return results;
    },
  };
  for (const child of node.children) child.parentElement = node;
  return node;
}

function makeArticle({ id = '', username = '', displayName = '', paragraphs = [], fallbackText = '', headerText = '', hasVideoThumb = false, nestedArticle = null }) {
  const classes = new Set();
  const article = {
    tagName: 'ARTICLE',
    isConnected: true,
    parentElement: null,
    dataset: {},
    children: [],
    getAttribute() { return null; },
    textContent: headerText || `${displayName} @${username} ${paragraphs.join('\n') || fallbackText}`,
    innerText: headerText || `${displayName} @${username} ${paragraphs.join('\n') || fallbackText}`,
    classList: {
      add(v) { classes.add(v); },
      remove(v) { classes.delete(v); },
      contains(v) { return classes.has(v); },
    },
    closest(sel) { return sel === 'article' ? article : null; },
    contains(other) { return other === article || other === nestedArticle; },
    cloneNode() {
      const cleaned = nestedArticle ? headerText : fallbackText;
      return {
        textContent: cleaned,
        querySelectorAll: () => [],
      };
    },
    querySelector(sel) { return article.querySelectorAll(sel)[0] || null; },
    querySelectorAll(sel) {
      const results = [];
      const parts = sel.split(',').map((p) => p.trim());
      const matchEl = (el, s) => {
        if (s === 'article') return el.tagName === 'ARTICLE';
        if (s === 'video') return el.tagName === 'VIDEO';
        if (s === 'time') return el.tagName === 'TIME';
        if (s === 'a[href]') return el.tagName === 'A' && Boolean(el.getAttribute('href'));
        if (s === 'a[href*="/status/"]') return el.tagName === 'A' && String(el.getAttribute('href') || '').includes('/status/');
        if (s === '[data-testid="User-Name"]') return el.getAttribute('data-testid') === 'User-Name';
        if (s === '[id$="-author"]') return String(el.getAttribute('id') || '').endsWith('-author');
        if (s === '[data-testid="tweetText"]') return el.getAttribute('data-testid') === 'tweetText';
        if (s === '[data-testid="socialContext"]') return el.getAttribute('data-testid') === 'socialContext';
        if (s === 'div[lang]') return el.tagName === 'DIV' && Boolean(el.getAttribute('lang'));
        if (s === 'img[src*="video_thumb"]') return el.tagName === 'IMG' && String(el.getAttribute('src') || '').includes('video_thumb');
        return false;
      };
      const walk = (parent) => {
        for (const child of parent.children || []) {
          if (parts.some((p) => matchEl(child, p))) results.push(child);
          if (child.tagName !== 'ARTICLE') walk(child);
        }
      };
      walk(article);
      return results;
    },
  };

  if (username) {
    const nameDiv = makeNode({ tag: 'DIV', attrs: { dir: 'auto' }, text: displayName, ownerArticle: article });
    const profileLink = makeNode({ tag: 'A', attrs: { href: `/${username}` }, text: displayName, children: [nameDiv], ownerArticle: article });
    const authorBox = makeNode({ tag: 'DIV', attrs: { id: '_r_test_-author' }, text: `${displayName}\n@${username}`, children: [profileLink], ownerArticle: article });
    article.children.push(authorBox);
  }
  if (id) {
    const timeEl = makeNode({ tag: 'TIME', text: '1h', ownerArticle: article });
    const statusLink = makeNode({ tag: 'A', attrs: { href: `/${username}/status/${id}` }, text: '1h', children: [timeEl], ownerArticle: article });
    article.children.push(statusLink);
  }
  for (const para of paragraphs) {
    article.children.push(makeNode({ tag: 'DIV', attrs: { lang: 'zh' }, text: para, ownerArticle: article }));
  }
  if (hasVideoThumb) {
    article.children.push(makeNode({ tag: 'IMG', attrs: { src: 'https://pbs.twimg.com/amplify_video_thumb/123/img/a.jpg' }, ownerArticle: article }));
  }
  if (nestedArticle) {
    nestedArticle.parentElement = { closest: (s) => (s === 'article' ? article : null) };
    article.children.push(nestedArticle);
  }
  return article;
}

// 1. x-web author extraction via [id$="-author"] + div[dir="auto"]
const xwebPost = makeArticle({
  id: '2132900001',
  username: 'alice_xweb',
  displayName: 'Alice 新版显示名',
  paragraphs: ['第一段正文', '第二段补充说明'],
  hasVideoThumb: true,
});
const author = api.extractAuthor(xwebPost);
assert.equal(author.username, '@alice_xweb');
assert.equal(author.displayName, 'Alice 新版显示名');
assert.equal(api.extractText(xwebPost), '第一段正文\n第二段补充说明', '多段 div[lang] 应全部合并保留');

// 2. x-web translated post without tweetText or div[lang]
const translatedSpam = makeArticle({
  id: '2132900002',
  username: 'bot_trans',
  displayName: 'Translator',
  fallbackText: '成人视频资源合集，私信免费领取',
});
assert.equal(api.extractText(translatedSpam), '成人视频资源合集，私信免费领取', '无 tweetText 与 div[lang] 的翻译帖应提取正文');

// Media-only timer string must NOT become body text
const mediaTimerOnly = makeArticle({
  id: '2132900003',
  username: 'mediaonly',
  displayName: 'Media Only',
  fallbackText: '00:00 / 00:24',
});
assert.equal(api.extractText(mediaTimerOnly), '', '纯视频时长文本不应被误抓为正文');

// 3. x-web nested repost wrapper: hiding spam inner hides outer wrapper (no orphaned shell)
Object.assign(api.state.settings, {
  hideAdultSpam: true,
  adultSpamLevel: 'balanced',
  adultSpamSkipFollowing: true,
  adultSpamSkipFollowingReposts: false,
  adultSpamCustomRulesEnabled: false,
});

const innerSpam = makeArticle({
  id: '2132900010',
  username: 'spammer_inner',
  displayName: '福利姬',
  paragraphs: ['同城约炮，成人视频资源，私信联系'],
  hasVideoThumb: true,
});
const outerRepostShell = makeArticle({
  id: '',
  username: 'reposter_acct',
  displayName: '转发者',
  headerText: '转发者 已转帖',
  nestedArticle: innerSpam,
});

assert.equal(api.isPureRepostWrapperArticle(outerRepostShell), true, '无独立永久链接的转帖外层应识别为纯转帖壳子');
assert.equal(api.extractText(outerRepostShell), '', '纯转帖外层壳子不应误抽正文');
assert.equal(api.evaluateAndApplyAdultSpam(outerRepostShell), false, '外层纯转帖壳子应交由内层原帖决定显隐');

const spamInput = api.getAdultSpamInput(innerSpam);
assert.equal(spamInput.isRepost, true, '内层原帖应继承外层 x-web 转帖上下文');
assert.equal(spamInput.reposterUsername, 'reposter_acct');
assert.equal(spamInput.hasMedia, true, 'video_thumb 缩略图应计入 hasMedia');

assert.equal(api.evaluateAndApplyAdultSpam(innerSpam), true, '内层黄推应被隐藏');
assert.equal(outerRepostShell.classList.contains('BetterX-adult-spam-hidden'), true, '隐藏内层黄推时应同步隐藏外层转帖壳子');
assert.equal(api.adultSpamHiddenArticles.size, 1, '整条转帖应只计为 1 条隐藏');

// Re-scanning outer shell must not undo the hidden state
assert.equal(api.evaluateAndApplyAdultSpam(outerRepostShell), false);
assert.equal(outerRepostShell.classList.contains('BetterX-adult-spam-hidden'), true);

api.unhideAdultSpam();
assert.equal(outerRepostShell.classList.contains('BetterX-adult-spam-hidden'), false, '关闭隐藏后外层转帖壳子应恢复显示');

// 4. Followed reposter exemption works on x-web nested repost wrapper
api.followedHandles.add('reposter_acct');
api.state.settings.adultSpamSkipFollowingReposts = true;
api.bumpAdultSpamRules();
assert.equal(api.evaluateAndApplyAdultSpam(innerSpam), false, '开启不审查已关注账号转发时，x-web 嵌套转帖应正确识别转发者并放行');
assert.equal(outerRepostShell.classList.contains('BetterX-adult-spam-hidden'), false);
api.followedHandles.clear();
api.state.settings.adultSpamSkipFollowingReposts = false;

// 5. Quote tweet (outer HAS its own status link) must NOT be hidden when embedded quote is spam
const embeddedSpamQuote = makeArticle({
  id: '2132900021',
  username: 'quoted_spam',
  displayName: '引流号',
  paragraphs: ['同城约炮，成人视频资源，私信联系'],
});
const outerQuoteTweet = makeArticle({
  id: '2132900020',
  username: 'normal_author',
  displayName: 'Normal Author',
  paragraphs: ['正常讨论，引用一条样本'],
  nestedArticle: embeddedSpamQuote,
});
assert.equal(api.isPureRepostWrapperArticle(outerQuoteTweet), false, '带独立永久链接的引用帖不能被当作纯转帖壳子');
assert.equal(api.evaluateAndApplyAdultSpam(embeddedSpamQuote), true);
assert.equal(embeddedSpamQuote.classList.contains('BetterX-adult-spam-hidden'), true);
assert.equal(outerQuoteTweet.classList.contains('BetterX-adult-spam-hidden'), false, '隐藏内嵌引用帖不得误藏外层引用帖');

console.log('x-web author/text extraction and nested repost shell handling passed.');
