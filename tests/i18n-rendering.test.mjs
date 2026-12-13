import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const scriptPath = new URL('../更好的X（BetterX）v4.5.0.js', import.meta.url);
const originalSource = await readFile(scriptPath, 'utf8');
const panelSource = await readFile(new URL('../src/ui/panel.part.js', import.meta.url), 'utf8');
const panelTemplateStart = panelSource.indexOf('panel.innerHTML = ') + 'panel.innerHTML = '.length;
const panelTemplateEnd = panelSource.indexOf('const fileInput', panelTemplateStart);
const panelTemplate = panelSource.slice(panelTemplateStart, panelTemplateEnd).trim().replace(/;$/, '');
const startupPattern = /^\s*redirectBareProfileToPreferredView\(\);\r?\n\s*installProfileDefaultViewLinkRewrite\(\);\r?\n\s*registerMenuCommands\(\);\r?\n\s*installNetworkHooks\(\);\r?\n\s*waitForPageReady\(\);/m;
assert.match(originalSource, startupPattern, '找不到脚本启动标记');

assert.match(originalSource, /panel\.innerHTML = uiHtml`/, '静态面板应在生成 HTML 时直接翻译');
assert.doesNotMatch(originalSource, /function installUiLocalization/, '不应再扫描完整的初始 UI');
assert.doesNotMatch(originalSource, /uiLocalizationObserver/, '应删除整棵 UI 的国际化观察器状态');
assert.doesNotMatch(originalSource, /function localizeRenderedUi/, '普通动态 UI 不应保留后处理扫描入口');
assert.doesNotMatch(originalSource, /localizeBetterXTree\(state\.downloadNamePreviewEl\)/,
  '下载命名预览应只翻译界面文案，保留用户自定义文件名');
assert.match(originalSource, /observe\(downloadRoot, \{[\s\S]*?childList: true,[\s\S]*?characterData: true/,
  '未改造的下载弹层应保留局部翻译兼容层');

function load(locale) {
  const source = originalSource.replace(startupPattern, `
  globalThis.__betterxI18nTest = {
    UI_LANGUAGE,
    UI_TEXT_ENTRIES,
    uiText,
    uiHtml,
    localizeBetterXTree,
    state,
    DEFAULT_SETTINGS,
    DOWNLOAD_NAME_TOKENS,
    localizeDownloadNameToken,
    localizeDownloadNameTemplate,
    normalizeDownloadNameTemplate,
    renderDownloadNameTemplate,
    downloadTemplateIncludesIndex,
    getDownloadItemFilename,
    updateDownloadNamingPreview,
    updateDownloadAdvancedHeader,
    insertDownloadNameToken,
    renderPanelHtml: () => (${panelTemplate}),
  };
`);
  const context = {
    console,
    navigator: { userAgent: '', language: locale, languages: [locale] },
    location: { origin: 'https://x.com', href: 'https://x.com/home', pathname: '/home', search: '' },
    document: { body: null, cookie: '', documentElement: { lang: locale } },
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    GM_getValue: (_key, fallback) => fallback,
  };
  context.globalThis = context;
  context.window = context;
  vm.runInNewContext(source, context, { filename: scriptPath.pathname });
  return context.__betterxI18nTest;
}

const english = load('en-US');
assert.equal(english.UI_LANGUAGE, 'en');
assert.ok(Array.from(english.UI_TEXT_ENTRIES).every((entry) => entry.length === 4 && entry.every(Boolean)));
assert.equal(english.uiText('总数 3 · 未读 2'), 'Total 3 · Unread 2');
assert.equal(
  english.uiHtml(['下载功能 ', ''], '<span>用户写的下载功能</span>'),
  'Downloads <span>用户写的下载功能</span>',
  '模板插值中的用户内容不得被翻译'
);
assert.equal(
  english.uiText('普通文字可直接输入；正则表达式请写成 <code>/表达式/</code>，例如 <code>/猫|狗/</code>。两种写法可以混用。'),
  'Enter plain text directly. Write regex as <code>/expression/</code>, for example <code>/cat|dog/</code>. Both forms can be mixed.',
  '带代码样式的设置说明也应完整翻译'
);
assert.equal(
  english.uiText('如果您没有勾选的话，麻烦您勾选上“显示可能含有敏感内容的媒体内容”，大部分成人内容会自动显示'),
  'If it is not already enabled, please enable “Display media that may contain sensitive content”. Most adult content will then appear automatically.'
);

const uiNode = {
  nodeType: 3,
  nodeValue: '当前筛选条件下没有帖子。可以刷新页面、切换 X 标签页，或把筛选改回“全部”。',
  parentElement: { closest: () => null },
};
english.localizeBetterXTree(uiNode);
assert.equal(uiNode.nodeValue, 'No posts match the current filters. Refresh the page, switch X tabs, or reset the filter to All.');

const userContent = {
  nodeType: 3,
  nodeValue: '下载功能',
  parentElement: { closest: () => ({ className: 'BetterX-text' }) },
};
english.localizeBetterXTree(userContent);
assert.equal(userContent.nodeValue, '下载功能', '用户正文不得被界面国际化改写');

for (const [locale, prefix, userName, indexToken] of [
  ['zh-CN', '命名效果预览：', '示例用户', '{序号}'],
  ['zh-TW', '命名效果預覽：', '範例使用者', '{序號}'],
  ['ja-JP', 'ファイル名プレビュー：', 'サンプルユーザー', '{連番}'],
  ['en-US', 'Filename preview: ', 'Sample user', '{index}'],
]) {
  const api = load(locale);
  const html = api.renderPanelHtml();
  const canonical = '{用户ID}_{帖子ID}';
  const localized = api.localizeDownloadNameTemplate(canonical);
  assert.ok(html.includes(`placeholder="${localized}"`), `${locale} 的模板输入提示应本地化`);
  assert.equal(api.normalizeDownloadNameTemplate(localized), canonical);
  const values = Object.fromEntries(Array.from(api.DOWNLOAD_NAME_TOKENS, ({ key }) => [key, `value-${key}`]));
  for (const { token, key } of api.DOWNLOAD_NAME_TOKENS) {
    const translated = api.localizeDownloadNameToken(token, key);
    assert.ok(html.includes(`data-token="${translated}">${translated}</button>`), `${locale} 的变量按钮应本地化`);
    assert.equal(english.renderDownloadNameTemplate(translated, values), values[key], '其他语言保存的模板也应能正确展开');
  }
  assert.equal(api.downloadTemplateIncludesIndex(indexToken), true);
  const job = {
    username: 'example', statusId: '123', items: [{}, {}],
    fileNameTemplate: api.localizeDownloadNameTemplate('{用户ID}_{序号}'),
  };
  assert.equal(api.getDownloadItemFilename(job, { index: 1, ext: 'jpg', mediaType: 'image' }), 'example_2.jpg',
    '本地化的序号变量不能造成重复追加序号');
  for (const [count, index, expected] of [[9, 0, '1'], [10, 0, '01'], [10, 8, '09'], [10, 9, '10']]) {
    const batchJob = { ...job, items: Array(count).fill(null) };
    const item = { index, ext: 'jpg', mediaType: 'image' };
    assert.equal(api.getDownloadItemFilename(batchJob, item), `example_${expected}.jpg`,
      `${locale} 的序号位数应匹配本次任务的媒体数量`);
    assert.equal(api.getDownloadItemFilename({ ...batchJob, fileNameTemplate: '{用户ID}' }, item),
      `example_${expected}.jpg`, '自动追加的序号也应使用相同位数');
  }

  if (locale !== 'zh-CN') {
    assert.ok(!html.includes('点击变量会插入到当前正在编辑的模板中'));
    assert.ok(!html.includes('正则会在变量展开后'));
  }
  assert.ok(html.includes(`<code>${indexToken}</code>`));
  api.state.downloadFileNameTemplateEl = {
    value: api.localizeDownloadNameTemplate('下载功能_{用户名}'),
    selectionStart: 0, selectionEnd: 0, focus() {},
  };
  api.state.downloadZipNameTemplateEl = { value: localized };
  api.state.downloadNamePreviewEl = { textContent: '' };
  api.updateDownloadNamingPreview();
  assert.ok(api.state.downloadNamePreviewEl.textContent.startsWith(prefix));
  assert.ok(api.state.downloadNamePreviewEl.textContent.includes(`下载功能_${userName}.jpg`),
    '预览应翻译示例用户，但保留自定义文件名里的中文');
  api.insertDownloadNameToken(indexToken);
  assert.ok(api.state.downloadFileNameTemplateEl.value.startsWith(indexToken));
  assert.ok(api.state.downloadNamePreviewEl.textContent.startsWith(prefix), '插入变量后预览不能恢复中文标题');

  api.state.settings.downloadFileNameTemplate = localized;
  api.state.settings.downloadZipNameTemplate = localized;
  api.state.downloadAdvancedStateEl = { hidden: false, textContent: '' };
  api.updateDownloadAdvancedHeader();
  assert.equal(api.state.downloadAdvancedStateEl.hidden, true, '默认模板的本地化别名不能误判为自定义模板');
}
const englishPanel = english.renderPanelHtml();
for(const [locale,label] of [
  ['zh-CN','显示作者链接'],['zh-TW','顯示作者連結'],
  ['ja','投稿者のリンクを表示'],['en-US','show author links'],
]){
  const localized=load(locale);
  assert.ok(localized.renderPanelHtml().includes(`id="BetterX-author-links-enabled" /> ${label}`));
  for(const key of ['作者链接','作者链接加载失败，点击重试']){
    if(locale!=='zh-CN')assert.notEqual(localized.uiText(key),key,`${locale}: ${key}`);
  }
}
for (const [locale, label] of [
  ['zh-CN', '下载时保持静默'], ['zh-TW', '下載時保持靜默'],
  ['ja', 'ダウンロード中は通知を控える'], ['en-US', 'Keep downloads quiet'],
]) {
  const localized = load(locale);
  assert.equal(localized.uiText('下载时保持静默'), label);
  assert.ok(localized.renderPanelHtml().includes(`id="BetterX-silent-download" /> ${label}`));
  const help = '默认关闭；开启后隐藏应用徽标旁的下载任务提示和任务列表，帖子内的下载进度与取消按钮仍可使用。';
  if (locale !== 'zh-CN') assert.notEqual(localized.uiText(help), help);
}
for (const [locale, title] of [
  ['zh-CN','选择要下载的媒体'],['zh-TW','選擇要下載的媒體'],
  ['ja','保存するメディアを選択'],['en-US','Select media to download'],
]) {
  const localized=load(locale);
  assert.equal(localized.uiText('选择要下载的媒体'),title);
  for(const key of ['反选','下载所选','已选','无预览','选择中','点击下载全部，长按或 Shift+点击选择下载']) {
    if(locale!=='zh-CN')assert.notEqual(localized.uiText(key),key,`${locale}: ${key}`);
  }
}
assert.ok(englishPanel.includes('placeholder="Example: [\\s_]+"'));
for(const [locale,labels]of [
  ['zh-CN',['关闭功能','关闭新鲜事','关闭推荐关注','关闭Money']],
  ['zh-TW',['關閉功能','關閉新鮮事','關閉推薦關注','關閉 Money']],
  ['ja',['非表示機能','「いまどうしてる？」を非表示','おすすめユーザーを非表示','Money を非表示']],
  ['en-US',['Hide features','Hide What’s happening','Hide Who to follow','Hide Money']],
]){
  const localized=load(locale),html=localized.renderPanelHtml();
  assert.ok(html.includes(`<summary>${labels[0]}</summary>`));
  for(const [index,id]of ['hide-whatsnew','hide-who-to-follow','hide-money'].entries()){
    assert.ok(html.includes(`id="BetterX-${id}" /> ${labels[index+1]}`),`${locale}: ${id}`);
  }
  assert.ok(html.indexOf(`<summary>${labels[0]}</summary>`)<html.indexOf(`<summary>${localized.uiText('常用功能')}</summary>`));
  for(const hint of [
    '以下开关默认关闭；已有选择会保留。',
    '默认开启；至少成功下载帖子内一个媒体后会记录并修改该帖子的下载图标。再次点击已记录帖子的下载按钮时，会先询问是否继续下载。',
    '隐藏时间线广告、广告卡片和“订阅 Premium”提示（含 Grok Bot 推广），并自动关闭 X AI 订阅推广弹窗。广告帖子不会保存到 BetterX。',
  ]){
    assert.ok(html.includes(localized.uiText(hint)),`${locale}: missing default-setting guidance`);
    if(locale!=='zh-CN')assert.notEqual(localized.uiText(hint),hint);
  }
}
assert.ok(englishPanel.includes('placeholder="Example: _; supports $1"'));
assert.ok(englishPanel.includes('Capture replacements such as <code>$1</code> are supported'));

console.log('Explicit i18n rendering works without a whole-tree DOM observer.');
