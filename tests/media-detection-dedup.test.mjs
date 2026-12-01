import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadUserscript } from './helpers/userscript-harness.mjs';

const source = await readFile(new URL('../src/core/utilities-filtering.part.js', import.meta.url), 'utf8');
assert.equal((source.match(/const MEDIA_ASSET_RE\s*=/g) || []).length, 1);
assert.equal((source.match(/MEDIA_ASSET_RE\.test\(src\)/g) || []).length, 2);
assert.equal(
  (source.match(/pbs\\\.twimg\\\.com\\\/\(\?:media\|ext_tw_video_thumb/g) || []).length,
  1,
  '媒体资源模式只能初始化一次'
);

const { __test: api } = loadUserscript('mediaRegistry, cardRegistry, detectMedia', `
  getRegistryEntry = (registry, key) => registry.get(key);
`);

const element = (article, attributes) => ({
  getAttribute: (name) => attributes[name] || '',
  closest: (selector) => selector === 'article' ? article : null,
  parentElement: null,
});
const createArticle = () => {
  const queries = [];
  const article = {
    queries,
    querySelectorAll(selector) { queries.push(selector); return selector === 'video' ? videos : images; },
  };
  const videos = [element(article, { poster: 'https://pbs.twimg.com/video-poster.jpg' })];
  const images = [element(article, { src: 'https://pbs.twimg.com/ext_tw_video_thumb/123/pu/img/a.jpg' })];
  return article;
};

api.mediaRegistry.set('1', { photos: [], videos: ['video.mp4'], gifs: [] });
api.cardRegistry.set('1', { photos: ['ignored.jpg'], videos: [], gifs: [] });
const primaryArticle = createArticle();
assert.deepEqual(JSON.parse(JSON.stringify(api.detectMedia(primaryArticle, '1'))), {
  hasImage: false,
  hasVideo: true,
  thumbs: ['https://pbs.twimg.com/video-poster.jpg', 'https://pbs.twimg.com/ext_tw_video_thumb/123/pu/img/a.jpg'],
});
assert.deepEqual(primaryArticle.queries, ['video', 'img[src]'], '主媒体仓库仍应优先并读取 video poster');

api.cardRegistry.set('2', { photos: [], videos: ['card-video.mp4'], gifs: [] });
const cardArticle = createArticle();
assert.equal(api.detectMedia(cardArticle, '2').hasVideo, true);
assert.deepEqual(cardArticle.queries, ['img[src]'], '卡片媒体分支不应新增 video poster 扫描');

console.log('Media detection shares its registered-media path and compiled asset pattern.');
