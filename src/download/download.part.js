  const DOWNLOAD_NAME_TOKENS = [
    { token: '{用户名}', key: 'user-name' },
    { token: '{用户ID}', key: 'user-id' },
    { token: '{帖子ID}', key: 'status-id' },
    { token: '{发布时间}', key: 'date-time' },
    { token: '{帖子正文}', key: 'full-text' },
    { token: '{文件类型}', key: 'file-type' },
    { token: '{原文件名}', key: 'file-name' },
    { token: '{序号}', key: 'index' },
  ];
  // 各语言变量都映射到同一组字段，已保存的中文与旧英文模板继续可用。
  const DOWNLOAD_NAME_LEGACY_TOKENS = {
    'user-name': 'user-name', 'user-id': 'user-id', 'status-id': 'status-id', 'date-time': 'date-time',
    'full-text': 'full-text', 'file-type': 'file-type', 'file-name': 'file-name', index: 'index',
  };
  const DOWNLOAD_NAME_CHINESE_TOKENS = {
    用户名: 'user-name', 用户ID: 'user-id', 帖子ID: 'status-id', 发布时间: 'date-time',
    帖子正文: 'full-text', 文件类型: 'file-type', 原文件名: 'file-name', 序号: 'index',
  };
  const DOWNLOAD_NAME_LOCALIZED_TOKENS = {
    'zh-TW': {
      'user-name': '使用者名稱', 'user-id': '使用者ID', 'status-id': '貼文ID', 'date-time': '發布時間',
      'full-text': '貼文內文', 'file-type': '檔案類型', 'file-name': '原檔名', index: '序號',
    },
    ja: {
      'user-name': 'ユーザー名', 'user-id': 'ユーザーID', 'status-id': 'ポストID', 'date-time': '投稿日時',
      'full-text': 'ポスト本文', 'file-type': 'ファイル種別', 'file-name': '元ファイル名', index: '連番',
    },
    en: Object.fromEntries(Object.keys(DOWNLOAD_NAME_LEGACY_TOKENS).map((key) => [key, key])),
  };
  const DOWNLOAD_NAME_TOKEN_KEYS = new Map([
    ...Object.entries(DOWNLOAD_NAME_CHINESE_TOKENS), ...Object.entries(DOWNLOAD_NAME_LEGACY_TOKENS),
    ...Object.values(DOWNLOAD_NAME_LOCALIZED_TOKENS).flatMap((labels) => (
      Object.entries(labels).map(([key, label]) => [label, key])
    )),
  ]);
  const DOWNLOAD_NAME_CANONICAL_TOKENS = new Map(DOWNLOAD_NAME_TOKENS.map(({ token, key }) => [key, token]));

  function localizeDownloadNameToken(token, key) {
    const label = DOWNLOAD_NAME_LOCALIZED_TOKENS[UI_LANGUAGE]?.[key];
    return label ? `{${label}}` : token;
  }

  function rewriteDownloadNameTemplateTokens(template, localized) {
    return String(template || '').replace(/\{([^{}]+)\}/g, (all, rawKey) => {
      const key = DOWNLOAD_NAME_TOKEN_KEYS.get(rawKey);
      const token = key && DOWNLOAD_NAME_CANONICAL_TOKENS.get(key);
      return token ? (localized ? localizeDownloadNameToken(token, key) : token) : all;
    });
  }

  function localizeDownloadNameTemplate(template) { return rewriteDownloadNameTemplateTokens(template, true); }
  function normalizeDownloadNameTemplate(template) { return rewriteDownloadNameTemplateTokens(template, false); }

  function formatDownloadNameDate(value) {
    const date = new Date(value || Date.now());
    const safeDate = Number.isFinite(date.getTime()) ? date : new Date();
    const pad = (number) => String(number).padStart(2, '0');
    return `${safeDate.getFullYear()}-${pad(safeDate.getMonth() + 1)}-${pad(safeDate.getDate())}_${pad(safeDate.getHours())}-${pad(safeDate.getMinutes())}-${pad(safeDate.getSeconds())}`;
  }

  function sanitizeDownloadName(value, fallback, limit = 160) {
    let name = String(value == null ? '' : value);
    try { name = name.normalize('NFKC'); } catch (err) {}
    name = name
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_')
      .replace(/\s+/g, ' ')
      .replace(/[. ]+$/g, '')
      .trim();
    // Windows 单个文件名通常最多 255 字节；按字符保守截断，仍给扩展名留出空间。
    return (name || fallback || 'x_download').slice(0, limit);
  }

  function getDownloadSourceName(url, ext) {
    let raw = '';
    try { raw = new URL(url).pathname.split('/').pop() || ''; } catch (err) {}
    raw = raw.replace(new RegExp(`\\.${escapeRegExp(String(ext || ''))}$`, 'i'), '');
    return sanitizeDownloadName(raw, 'media');
  }

  function renderDownloadNameTemplate(template, values) {
    return String(template || '').replace(/\{([^{}]+)\}/g, (all, rawKey) => {
      const key = DOWNLOAD_NAME_TOKEN_KEYS.get(rawKey);
      return key && values[key] != null ? String(values[key]) : all;
    });
  }

  function downloadTemplateIncludesIndex(template) {
    return /\{序号\}/.test(normalizeDownloadNameTemplate(template));
  }

  function applyDownloadNameRegex(name, regexSource, replacement) {
    const source = String(regexSource || '').trim();
    const regex = source ? safeRegex(source, 'g') : null;
    if (!regex) return name;
    try { return name.replace(regex, String(replacement || '')); } catch (err) { return name; }
  }

  function formatDownloadItemIndex(job, item) {
    const index = (item?.index ?? 0) + 1;
    return String(index).padStart(String(job.items.length).length, '0');
  }

  function buildDownloadNameBase(job, purpose, item) {
    const isZip = purpose === 'zip';
    const mediaType = isZip ? 'zip' : (item && item.mediaType) || 'media';
    const values = {
      'user-name': job.displayName || job.username || 'x',
      'user-id': job.username || 'x',
      'status-id': job.statusId || 'post',
      'date-time': formatDownloadNameDate(job.postDate || job.createdAt),
      'full-text': String(job.postText || '').replace(/\s+/g, ' ').trim().slice(0, 80) || '无正文',
      'file-type': mediaType,
      'file-name': isZip ? 'media' : getDownloadSourceName(item && item.url, item && item.ext),
      'index': isZip ? '' : formatDownloadItemIndex(job, item),
    };
    const template = isZip ? job.zipNameTemplate : job.fileNameTemplate;
    const rendered = renderDownloadNameTemplate(template, values);
    return sanitizeDownloadName(
      applyDownloadNameRegex(rendered, job.downloadNameRegex, job.downloadNameReplacement),
      `${values['user-id']}_${values['status-id']}`, isZip ? 160 : Infinity
    );
  }

  function appendDownloadExtension(baseName, ext) {
    const extension = String(ext || 'bin').replace(/^\.+/, '').toLowerCase() || 'bin';
    const duplicateExtension = new RegExp(`\\.${escapeRegExp(extension)}$`, 'i');
    return `${String(baseName || 'download').replace(duplicateExtension, '')}.${extension}`;
  }

  function getDownloadItemFilename(job, item) {
    let baseName = buildDownloadNameBase(job, 'file', item);
    if (job.items.length > 1 && (baseName.length > 160 || !downloadTemplateIncludesIndex(job.fileNameTemplate))) {
      const suffix = '_' + formatDownloadItemIndex(job, item);
      baseName = baseName.slice(0, 160 - suffix.length) + suffix;
    } else {
      baseName = baseName.slice(0, 160);
    }
    return appendDownloadExtension(baseName, item.ext);
  }

  function getDownloadZipFilename(job) {
    return appendDownloadExtension(buildDownloadNameBase(job, 'zip'), 'zip');
  }

  function updateDownloadNamingPreview() {
    if (!state.downloadNamePreviewEl) return;
    const fileTemplate = state.downloadFileNameTemplateEl
      ? state.downloadFileNameTemplateEl.value
      : state.settings.downloadFileNameTemplate;
    const zipTemplate = state.downloadZipNameTemplateEl
      ? state.downloadZipNameTemplateEl.value
      : state.settings.downloadZipNameTemplate;
    const regex = state.downloadNameRegexEl ? state.downloadNameRegexEl.value : state.settings.downloadNameRegex;
    const replacement = state.downloadNameReplacementEl ? state.downloadNameReplacementEl.value : state.settings.downloadNameReplacement;
    const demoJob = {
      username: 'BetterX', displayName: uiText('示例用户'), statusId: '1234567890',
      postText: uiText('这是用于预览下载文件名的帖子正文'), postDate: new Date(2026, 0, 2, 3, 4, 5), createdAt: Date.now(),
      fileNameTemplate: fileTemplate, zipNameTemplate: zipTemplate,
      downloadNameRegex: isSafeRegexSource(regex) ? regex : '', downloadNameReplacement: replacement,
      items: [{ url: 'https://pbs.twimg.com/media/example.jpg', ext: 'jpg', mediaType: 'image', index: 0 }],
    };
    const item = demoJob.items[0];
    state.downloadNamePreviewEl.textContent = `${uiText('命名效果预览：')}${getDownloadItemFilename(demoJob, item)} · ${getDownloadZipFilename(demoJob)}`;
  }

  function insertDownloadNameToken(token) {
    const inputs = [state.downloadFileNameTemplateEl, state.downloadZipNameTemplateEl].filter(Boolean);
    const remembered = state.downloadNameTemplateTargetEl;
    const target = inputs.includes(remembered) ? remembered : state.downloadFileNameTemplateEl;
    if (!target) return;
    const start = Number.isFinite(target.selectionStart) ? target.selectionStart : target.value.length;
    const end = Number.isFinite(target.selectionEnd) ? target.selectionEnd : start;
    target.value = `${target.value.slice(0, start)}${token}${target.value.slice(end)}`;
    target.focus();
    target.selectionStart = target.selectionEnd = start + token.length;
    updateDownloadNamingPreview();
  }

  function extOfUrl(u, def) {
    let base;
    try {
      const url = new URL(u);
      const format = url.searchParams.get('format');
      if (/^(?:jpe?g|png|webp|gif|avif)$/i.test(format || '')) return format.toLowerCase();
      base = url.pathname;
    } catch { base = String(u || '').split('?')[0]; }
    const m = base.match(/\.([a-zA-Z0-9]{2,4})$/);
    return m ? m[1].toLowerCase() : (def || 'bin');
  }
  // X 对年龄限制帖子渲染的通用占位图 ID（非真实媒体，需要排除）
  const AGE_PLACEHOLDER_RE = /\/media\/GxJIrSUagAAK-ZP\b/;
  function upgradePhoto(u) {
    try {
      const url = new URL(u);
      url.searchParams.set('format', extOfUrl(u, 'jpg'));
      url.searchParams.set('name', 'orig');
      return url.href;
    } catch { return u; }
  }

  // 提取图片的唯一 ID（忽略后缀与查询串），用于去重：
  // 注册表为 .../media/GXXX.jpg，DOM 为 .../media/GXXX?format=jpg&name=...，两者共享同一 ID。
  function photoKey(u) {
    const m = String(u || '').match(/\/media\/([A-Za-z0-9_-]+)/);
    return m ? m[1] : String(u || '').split('?')[0];
  }

  const DOWNLOAD_VIDEO_SELECTOR = 'video, [data-testid="videoComponent"], [data-testid="videoPlayer"], [data-testid="playButton"], '
    + 'img[src*="/ext_tw_video_thumb/"], img[src*="/amplify_tw_video_thumb/"], '
    + 'img[src*="/amplify_video_thumb/"], img[src*="/tweet_video_thumb/"]';
  const DOWNLOAD_MEDIA_SELECTOR = `[data-testid="tweetPhoto"], img[src*="pbs.twimg.com/media/"], ${DOWNLOAD_VIDEO_SELECTOR}`;

  function findInlineQuoteVideoCard(article) {
    if (!article?.querySelectorAll) return null;
    const cards = new Set();
    for (const node of getPostElements(article, DOWNLOAD_VIDEO_SELECTOR)) {
      const card = node.closest('[data-testid="quoteTweet"], [data-testid="quoteTweetContainer"], div[role="link"]');
      if (!card || card.closest('article') !== article) continue;
      if (card.matches('[data-testid="quoteTweet"], [data-testid="quoteTweetContainer"]')
          || (card.querySelector('[data-testid="User-Name"]') && card.querySelector('time'))) cards.add(card);
    }
    return cards.size === 1 ? cards.values().next().value : null;
  }

  function getInlineQuoteVideoId(article, statusId, card) {
    const quotedId = quotedDownloadPostIds.get(String(statusId || ''));
    const linked = getPostElements(article, 'a[href*="/status/"]', card).find(anchor => anchor.querySelector('time'));
    const linkedId = linked && extractStatusIdFromUrl(safeHttpsUrl(normalizeUrl(linked.getAttribute('href')), ['x.com', 'twitter.com']));
    if (linkedId && (linkedId === statusId || quotedId && quotedId !== linkedId)) return '';
    return quotedId || linkedId || '';
  }

  function resolveInlineQuoteVideo(article, statusId, card) {
    for (const video of getPostElements(article, 'video[poster]', card)) {
      const match = getRegistryEntry(videoPosterRegistry, getVideoPosterKey(video.getAttribute('poster'), true));
      if (match?.url) return match;
    }
    // 海报可能是与接口缩略图不同的封面。只回退到明确的引用帖，且仅在视频可以唯一确定时使用。
    const quoteId = getInlineQuoteVideoId(article, statusId, card);
    const entry = [mediaRegistry, cardRegistry].map(registry => getRegistryEntry(registry, quoteId))
      .find(media => media?.videos.length || media?.gifs.length);
    if (!entry) return null;
    const candidates = new Map();
    for (const [type, urls] of [['video', entry.videos], ['gif', entry.gifs]]) {
      for (const url of urls) {
        const path = videoAssetKey(url);
        const asset = videoVariantRegistry.get(path) || path;
        candidates.set(asset, { type, url: bestVideoVariantRegistry.get(asset)?.url || url });
      }
    }
    return candidates.size === 1 ? candidates.values().next().value : null;
  }

  function collectMedia(article, statusId) {
    const out = { photos: [], gifs: [], videos: [] };
    const seenPhoto = new Set();
    const seenGif = new Set();
    const seenVideo = new Set();
    const addPhoto = (u) => { if (!u) return; const k = photoKey(u); if (seenPhoto.has(k)) return; seenPhoto.add(k); out.photos.push(upgradePhoto(u)); };
    const addVariant = (url, seen, urls) => {
      if (!url) return;
      const path = videoAssetKey(url);
      const key = videoVariantRegistry.get(path) || path;
      if (seen.has(key)) return;
      seen.add(key);
      urls.push(bestVideoVariantRegistry.get(key)?.url || url);
    };
    const addGif = (url) => addVariant(url, seenGif, out.gifs);
    const addVideo = (url) => addVariant(url, seenVideo, out.videos);
    const reg = statusId ? getRegistryEntry(mediaRegistry, String(statusId)) : null;
    if (reg) {
      reg.photos.forEach(addPhoto);
      reg.gifs.forEach(addGif);
      reg.videos.forEach(addVideo);
    }
    // 某些移动端/Violentmonkey 环境会把真实 video.twimg.com 地址直接留在 video.src，
    // 无需等待 GraphQL；blob: 地址仍交给后面的按需单帖查询处理。
    getPostElements(article, 'video').forEach((video) => {
      const directUrl = safeHttpsUrl(video.currentSrc || video.src || video.getAttribute('src') || '', ['video.twimg.com']);
      if (!directUrl || !/\.mp4$/i.test(new URL(directUrl).pathname)) return;
      const poster = getRegistryEntry(videoPosterRegistry, getVideoPosterKey(video.getAttribute('poster'), true));
      if (poster?.url) {
        if (poster.type === 'gif') addGif(poster.url);
        else addVideo(poster.url);
        return;
      }
      if (/video\.twimg\.com\/tweet_video\//i.test(directUrl)) addGif(directUrl);
      else if (/video\.twimg\.com\/(?:ext_tw_video|amplify_tw_video|amplify_video)\//i.test(directUrl)) addVideo(directUrl);
    });
    // DOM 兜底：图片（仅正文媒体，排除头像/表情/卡片图标）
    getPostElements(article, '[data-testid="tweetPhoto"] img, img[src*="pbs.twimg.com/media/"]').forEach((img) => {
      const src = img.currentSrc || img.src || '';
      if (AGE_PLACEHOLDER_RE.test(src)) return; // X 年龄限制通用占位图，不是真实媒体，跳过
      if (/pbs\.twimg\.com\/media\//.test(src)) addPhoto(src);
    });
    // DOM 兜底：GIF（由 tweet_video_thumb 海报推导 mp4）
    getPostElements(article, 'video[poster]').forEach((v) => {
      const poster = v.getAttribute('poster') || '';
      const g = poster.match(/tweet_video_thumb\/([A-Za-z0-9_-]+)\.(?:jpg|png|webp)/);
      if (g) addGif('https://video.twimg.com/tweet_video/' + g[1] + '.mp4');
    });
    // 同一 article 内的引用卡片也可能只有 blob: 播放地址，通过稳定的海报 ID 恢复 MP4。
    getPostElements(article,
      'video[poster], img[src*="/amplify_tw_video_thumb/"], img[src*="/amplify_video_thumb/"], '
      + 'img[src*="/ext_tw_video_thumb/"], img[src*="/tweet_video_thumb/"]'
    ).forEach((element) => {
      const poster = element.getAttribute('poster') || element.currentSrc || element.src || '';
      const posterKey = getVideoPosterKey(poster, element.matches('video'));
      const matched = posterKey ? getRegistryEntry(videoPosterRegistry, posterKey) : null;
      if (!matched || !matched.url) return;
      if (matched.type === 'gif') addGif(matched.url);
      else addVideo(matched.url);
    });
    const quoteCard = findInlineQuoteVideoCard(article);
    const quotedVideo = quoteCard && resolveInlineQuoteVideo(article, statusId, quoteCard);
    if (quotedVideo?.type === 'gif') addGif(quotedVideo.url);
    else if (quotedVideo) addVideo(quotedVideo.url);
    if (!out.photos.length && !out.gifs.length && !out.videos.length && statusId) {
      const card = getRegistryEntry(cardRegistry, String(statusId));
      if (card) {
        out.photos.push(...card.photos);
        card.gifs.forEach(addGif);
        card.videos.forEach(addVideo);
      }
    }
    return out;
  }

  // 用 arraybuffer 拉取后在本 realm 包成 Blob，避免 GM 跨 realm 的 Blob 导致 JSZip 读取卡死
  function makeDownloadTimeoutError() {
    const error = new Error('下载超时');
    error.code = 'DOWNLOAD_TIMEOUT';
    return error;
  }

  function makeDownloadCancelledError() {
    const error = new Error('下载已取消');
    error.code = 'DOWNLOAD_CANCELLED';
    return error;
  }

  function fetchBlob(url, options) {
    const opts = options || {};
    const timeoutMs = state.settings.downloadTimeout || DEFAULT_SETTINGS.downloadTimeout;
    if (opts.signal && opts.signal.aborted) return Promise.reject(makeDownloadCancelledError());

    if (typeof GM_xmlhttpRequest !== 'undefined') {
      return new Promise((resolve, reject) => {
        let settled = false;
        let request = null;
        const finish = (callback, value) => {
          if (settled) return;
          settled = true;
          if (opts.signal) opts.signal.removeEventListener('abort', abortRequest);
          if (typeof opts.onRequestHandle === 'function') opts.onRequestHandle(request, false);
          callback(value);
        };
        const abortRequest = () => {
          try { if (request && typeof request.abort === 'function') request.abort(); } catch (err) {}
          finish(reject, makeDownloadCancelledError());
        };
        try {
          request = GM_xmlhttpRequest({
            method: 'GET', url, responseType: 'arraybuffer', timeout: timeoutMs,
            onprogress: (event) => {
              if (settled || (opts.signal && opts.signal.aborted)) return;
              if (typeof opts.onProgress === 'function') {
                opts.onProgress(Number(event.loaded) || 0, Number(event.total) || 0, event.lengthComputable === true);
              }
            },
            onload: (response) => {
              if (opts.signal && opts.signal.aborted) {
                finish(reject, makeDownloadCancelledError());
                return;
              }
              if (response.status >= 200 && response.status < 300 && response.response) {
                const ct = ((response.responseHeaders || '').match(/content-type:\s*([^\r\n;]+)/i) || [])[1];
                finish(resolve, new Blob([response.response], ct ? { type: ct.trim() } : undefined));
              } else {
                finish(reject, new Error('HTTP ' + response.status));
              }
            },
            onerror: () => finish(reject, new Error('网络错误')),
            ontimeout: () => finish(reject, makeDownloadTimeoutError()),
            onabort: () => finish(reject, makeDownloadCancelledError()),
          });
          if (typeof opts.onRequestHandle === 'function') opts.onRequestHandle(request, true);
          if (opts.signal) {
            opts.signal.addEventListener('abort', abortRequest, { once: true });
            if (opts.signal.aborted) abortRequest();
          }
        } catch (error) {
          finish(reject, error);
        }
      });
    }

    return (async () => {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      let didTimeout = false;
      const relayAbort = () => { if (controller) controller.abort(); };
      if (opts.signal && controller) opts.signal.addEventListener('abort', relayAbort, { once: true });
      const timer = controller ? setTimeout(() => { didTimeout = true; controller.abort(); }, timeoutMs) : null;
      try {
        const response = await fetch(url, controller ? { signal: controller.signal } : undefined);
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const total = Number(response.headers && response.headers.get('content-length')) || 0;
        const contentType = (response.headers && response.headers.get('content-type')) || '';
        if (response.body && typeof response.body.getReader === 'function') {
          const reader = response.body.getReader();
          const chunks = [];
          let loaded = 0;
          while (true) {
            const part = await reader.read();
            if (part.done) break;
            chunks.push(part.value);
            loaded += part.value.byteLength;
            if (typeof opts.onProgress === 'function') opts.onProgress(loaded, total, total > 0);
          }
          return new Blob(chunks, contentType ? { type: contentType } : undefined);
        }
        const blob = await response.blob();
        if (typeof opts.onProgress === 'function') opts.onProgress(blob.size, blob.size, true);
        return blob;
      } catch (error) {
        if (opts.signal && opts.signal.aborted) throw makeDownloadCancelledError();
        if (didTimeout || (error && error.name === 'AbortError')) throw makeDownloadTimeoutError();
        if (error && /^HTTP /.test(error.message || '')) throw error;
        throw new Error('跨域下载失败：请使用支持 GM_xmlhttpRequest 的脚本管理器');
      } finally {
        if (timer) clearTimeout(timer);
        if (opts.signal && controller) opts.signal.removeEventListener('abort', relayAbort);
      }
    })();
  }

  async function fetchBlobWithRetry(url, options) {
    let lastError = null;
    for (let attempt = 0; attempt <= DOWNLOAD_MAX_RETRIES; attempt++) {
      try {
        return await fetchBlob(url, options);
      } catch (error) {
        lastError = error;
        if (error && error.code === 'DOWNLOAD_CANCELLED') throw error;
        if (attempt >= DOWNLOAD_MAX_RETRIES || /^HTTP 4\d\d/.test((error && error.message) || '')) throw error;
        if (options && typeof options.onRetry === 'function') options.onRetry(attempt + 1, error);
      }
    }
    throw lastError || new Error('下载失败');
  }

  // 将 Blob 读为 ArrayBuffer（优先用原生方法，否则回退 FileReader）
  function blobToArrayBuffer(blob) {
    if (blob && typeof blob.arrayBuffer === 'function') return blob.arrayBuffer();
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = () => reject(fr.error || new Error('读取失败'));
      fr.readAsArrayBuffer(blob);
    });
  }

  const GIF_CONVERSION_MAX_DIMENSION = 480;
  const GIF_CONVERSION_TARGET_FPS = 10;
  const GIF_CONVERSION_MAX_FRAMES = 180;
  const GIF_CONVERSION_TIMEOUT_MS = 30000;
  const GIF_DITHER_MATRIX = [
    0, 8, 2, 10,
    12, 4, 14, 6,
    3, 11, 1, 9,
    15, 7, 13, 5,
  ];

  function buildGifPalette332() {
    const palette = new Uint8Array(256 * 3);
    for (let index = 0; index < 256; index++) {
      palette[index * 3] = Math.round(((index >> 5) & 7) * 255 / 7);
      palette[index * 3 + 1] = Math.round(((index >> 2) & 7) * 255 / 7);
      palette[index * 3 + 2] = Math.round((index & 3) * 255 / 3);
    }
    return palette;
  }

  const GIF_PALETTE_332 = buildGifPalette332();

  function quantizeRgbaToGif332(rgba, width) {
    const pixels = new Uint8Array(Math.floor(rgba.length / 4));
    for (let index = 0; index < pixels.length; index++) {
      const x = index % width;
      const y = Math.floor(index / width);
      const adjustment = (GIF_DITHER_MATRIX[(y & 3) * 4 + (x & 3)] - 7.5) * 2;
      const offset = index * 4;
      const red = Math.max(0, Math.min(255, rgba[offset] + adjustment));
      const green = Math.max(0, Math.min(255, rgba[offset + 1] + adjustment));
      const blue = Math.max(0, Math.min(255, rgba[offset + 2] + adjustment));
      pixels[index] = ((red >> 5) << 5) | ((green >> 5) << 2) | (blue >> 6);
    }
    return pixels;
  }

  function gifLzwEncode(indices) {
    const clearCode = 256;
    const endCode = 257;
    let codeSize = 9;
    let nextCode = 258;
    let dictionary = new Map();
    const bytes = [];
    let bitBuffer = 0;
    let bitCount = 0;
    const writeCode = (code) => {
      bitBuffer |= code << bitCount;
      bitCount += codeSize;
      while (bitCount >= 8) {
        bytes.push(bitBuffer & 0xFF);
        bitBuffer >>>= 8;
        bitCount -= 8;
      }
    };
    const resetDictionary = () => {
      dictionary = new Map();
      codeSize = 9;
      nextCode = 258;
    };

    writeCode(clearCode);
    if (indices.length) {
      let prefix = indices[0];
      for (let index = 1; index < indices.length; index++) {
        const suffix = indices[index];
        const key = prefix * 256 + suffix;
        const combined = dictionary.get(key);
        if (combined !== undefined) {
          prefix = combined;
          continue;
        }
        writeCode(prefix);
        if (nextCode < 4096) {
          dictionary.set(key, nextCode++);
          // GIF 解码器在读取下一个码时才补入同一词条，编码端需延后一格扩展位宽。
          if (nextCode > (1 << codeSize) && codeSize < 12) codeSize++;
        } else {
          writeCode(clearCode);
          resetDictionary();
        }
        prefix = suffix;
      }
      writeCode(prefix);
    }
    writeCode(endCode);
    if (bitCount > 0) bytes.push(bitBuffer & 0xFF);
    return new Uint8Array(bytes);
  }

  function createAnimatedGifEncoder(width, height) {
    const chunks = [];
    const pushBytes = (...values) => chunks.push(Uint8Array.from(values));
    const pushWord = (value) => pushBytes(value & 0xFF, (value >>> 8) & 0xFF);
    chunks.push(new TextEncoder().encode('GIF89a'));
    pushWord(width); pushWord(height);
    pushBytes(0xF7, 0x00, 0x00);
    chunks.push(GIF_PALETTE_332);
    chunks.push(Uint8Array.from([
      0x21, 0xFF, 0x0B, 0x4E, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2E, 0x30,
      0x03, 0x01, 0x00, 0x00, 0x00,
    ]));
    return {
      addFrame(indices, delayCentiseconds) {
        const delay = Math.max(1, Math.min(65535, Math.round(delayCentiseconds) || 1));
        pushBytes(0x21, 0xF9, 0x04, 0x04, delay & 0xFF, (delay >>> 8) & 0xFF, 0x00, 0x00);
        pushBytes(0x2C, 0x00, 0x00, 0x00, 0x00);
        pushWord(width); pushWord(height); pushBytes(0x00, 0x08);
        const encoded = gifLzwEncode(indices);
        for (let offset = 0; offset < encoded.length; offset += 255) {
          const block = encoded.subarray(offset, Math.min(offset + 255, encoded.length));
          pushBytes(block.length);
          chunks.push(block);
        }
        pushBytes(0x00);
      },
      finish() {
        pushBytes(0x3B);
        return new Blob(chunks, { type: 'image/gif' });
      },
    };
  }

  function waitForVideoEvent(video, eventName, signal, timeoutMs = GIF_CONVERSION_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
      let timer = null;
      const cleanup = () => {
        video.removeEventListener(eventName, onReady);
        video.removeEventListener('error', onError);
        if (signal) signal.removeEventListener('abort', onAbort);
        if (timer) clearTimeout(timer);
      };
      const finish = (callback, value) => { cleanup(); callback(value); };
      const onReady = () => finish(resolve);
      const onError = () => finish(reject, new Error('GIF 视频解码失败'));
      const onAbort = () => finish(reject, makeDownloadCancelledError());
      video.addEventListener(eventName, onReady, { once: true });
      video.addEventListener('error', onError, { once: true });
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => finish(reject, new Error('GIF 转换超时')), timeoutMs);
      if (signal && signal.aborted) onAbort();
    });
  }

  async function seekGifVideo(video, time, signal) {
    if (signal && signal.aborted) throw makeDownloadCancelledError();
    if (Math.abs(video.currentTime - time) < 0.002 && video.readyState >= 2) return;
    const ready = waitForVideoEvent(video, 'seeked', signal);
    video.currentTime = time;
    await ready;
  }

  async function convertMp4BlobToGif(blob, options) {
    const opts = options || {};
    const video = document.createElement('video');
    const objectUrl = URL.createObjectURL(blob);
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = objectUrl;
    try {
      if (video.readyState < 1) { const metadata = waitForVideoEvent(video, 'loadedmetadata', opts.signal); video.load(); await metadata; }
      if (video.readyState < 2) await waitForVideoEvent(video, 'loadeddata', opts.signal);
      const duration = Number(video.duration);
      const sourceWidth = Number(video.videoWidth);
      const sourceHeight = Number(video.videoHeight);
      if (!Number.isFinite(duration) || duration <= 0 || !sourceWidth || !sourceHeight) {
        throw new Error('无法读取 GIF 视频尺寸或时长');
      }
      const scale = Math.min(1, GIF_CONVERSION_MAX_DIMENSION / Math.max(sourceWidth, sourceHeight));
      const width = Math.max(1, Math.round(sourceWidth * scale));
      const height = Math.max(1, Math.round(sourceHeight * scale));
      const targetFrames = Math.max(1, Math.ceil(duration * GIF_CONVERSION_TARGET_FPS));
      const frameCount = Math.min(GIF_CONVERSION_MAX_FRAMES, targetFrames);
      const frameDuration = duration / frameCount;
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
      if (!context) throw new Error('浏览器不支持 GIF 画布转换');
      const encoder = createAnimatedGifEncoder(width, height);
      for (let frame = 0; frame < frameCount; frame++) {
        if (opts.signal && opts.signal.aborted) throw makeDownloadCancelledError();
        const time = Math.min(Math.max(0, duration - 0.001), (frame + 0.5) * frameDuration);
        await seekGifVideo(video, time, opts.signal);
        context.drawImage(video, 0, 0, width, height);
        const rgba = context.getImageData(0, 0, width, height).data;
        encoder.addFrame(quantizeRgbaToGif332(rgba, width), frameDuration * 100);
        if (typeof opts.onProgress === 'function') opts.onProgress(frame + 1, frameCount);
      }
      return encoder.finish();
    } finally {
      video.removeAttribute('src');
      try { video.load(); } catch (err) {}
      URL.revokeObjectURL(objectUrl);
    }
  }

  function saveBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  }

  // 内置无压缩(STORE) ZIP 打包器：纯同步、无外部依赖、不依赖 Promise/调度器
  // （JSZip 3.x 的 generateAsync 依赖 setImmediate/MessageChannel 调度，在 Tampermonkey
  //   沙盒里通过 new Function 加载时该调度器不触发，导致永远卡死，故自写同步版）
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]) & 0xFF];
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function toDosDateTime(value) {
    const input = value instanceof Date ? new Date(value.getTime()) : new Date(value || Date.now());
    const date = Number.isFinite(input.getTime()) ? input : new Date();
    const year = Math.max(1980, Math.min(2107, date.getFullYear()));
    const month = year === 1980 && date.getFullYear() < 1980 ? 1 : date.getMonth() + 1;
    const day = year === 1980 && date.getFullYear() < 1980 ? 1 : date.getDate();
    const dosTime = ((date.getHours() & 0x1F) << 11)
      | ((date.getMinutes() & 0x3F) << 5)
      | (Math.floor(date.getSeconds() / 2) & 0x1F);
    const dosDate = ((year - 1980) << 9) | ((month & 0x0F) << 5) | (day & 0x1F);
    return { dosTime, dosDate };
  }

  function makeClassicZipLimitError() {
    const error = new Error('媒体总量超出经典 ZIP 范围，请改为逐个下载');
    error.code = 'ZIP_CLASSIC_LIMIT';
    return error;
  }

  function prepareClassicZipEntries(files, modifiedAt) {
    if (!Array.isArray(files) || files.length > CLASSIC_ZIP_MAX_FILES) throw makeClassicZipLimitError();
    const enc = new TextEncoder();
    const fallbackTime = modifiedAt || new Date();
    let offset = 0;
    let centralSize = 0;
    const prepared = files.map((file) => {
      const nameBytes = enc.encode(file.name);
      const size = Number(file.data && file.data.length);
      if (!Number.isSafeInteger(size) || size < 0 || size > CLASSIC_ZIP_MAX_VALUE
          || nameBytes.length > CLASSIC_ZIP_MAX_FILES) throw makeClassicZipLimitError();
      const localSize = 30 + nameBytes.length + size;
      const centralEntrySize = 46 + nameBytes.length;
      if (offset + localSize > CLASSIC_ZIP_MAX_VALUE
          || centralSize + centralEntrySize > CLASSIC_ZIP_MAX_VALUE) throw makeClassicZipLimitError();
      const entry = {
        nameBytes,
        data: file.data,
        size,
        offset,
        ...toDosDateTime(file.modifiedAt || fallbackTime),
      };
      offset += localSize;
      centralSize += centralEntrySize;
      return entry;
    });
    if (offset + centralSize + 22 > CLASSIC_ZIP_MAX_VALUE) throw makeClassicZipLimitError();
    return { prepared, centralStart: offset, centralSize };
  }

  // files: [{ name: string, data: Uint8Array }] -> Blob(application/zip)
  function buildStoreZip(files, modifiedAt) {
    const layout = prepareClassicZipEntries(files, modifiedAt);
    const chunks = [];
    const central = [];
    for (const entry of layout.prepared) {
      const { nameBytes, data, size, offset, dosTime, dosDate } = entry;
      const crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true);
      lh.setUint16(4, 20, true);
      lh.setUint16(6, 0x0800, true);
      lh.setUint16(8, 0, true);
      lh.setUint16(10, dosTime, true);
      lh.setUint16(12, dosDate, true);
      lh.setUint32(14, crc, true);
      lh.setUint32(18, size, true);
      lh.setUint32(22, size, true);
      lh.setUint16(26, nameBytes.length, true);
      lh.setUint16(28, 0, true);
      chunks.push(new Uint8Array(lh.buffer), nameBytes, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true);
      ch.setUint16(4, 20, true);
      ch.setUint16(6, 20, true);
      ch.setUint16(8, 0x0800, true);
      ch.setUint16(10, 0, true);
      ch.setUint16(12, dosTime, true);
      ch.setUint16(14, dosDate, true);
      ch.setUint32(16, crc, true);
      ch.setUint32(20, size, true);
      ch.setUint32(24, size, true);
      ch.setUint16(28, nameBytes.length, true);
      ch.setUint16(30, 0, true);
      ch.setUint16(32, 0, true);
      ch.setUint16(34, 0, true);
      ch.setUint16(36, 0, true);
      ch.setUint32(38, 0, true);
      ch.setUint32(42, offset, true);
      central.push({ header: new Uint8Array(ch.buffer), name: nameBytes });
    }
    for (const c of central) chunks.push(c.header, c.name);
    const eo = new DataView(new ArrayBuffer(22));
    eo.setUint32(0, 0x06054b50, true);
    eo.setUint16(4, 0, true);
    eo.setUint16(6, 0, true);
    eo.setUint16(8, files.length, true);
    eo.setUint16(10, files.length, true);
    eo.setUint32(12, layout.centralSize, true);
    eo.setUint32(16, layout.centralStart, true);
    eo.setUint16(20, 0, true);
    chunks.push(new Uint8Array(eo.buffer));
    return new Blob(chunks, { type: 'application/zip' });
  }

  const downloadJobs = new Map();
  const pendingDownloadStarts = new Set();
  const pendingDownloadSelections = new Set();
  const downloadTransferQueue = [];
  let activeDownloadTransfers = 0;
  let downloadUiRaf = 0;

  function isDownloadedPostRecorded(statusId) {
    if (!state.settings.trackDownloadedPosts) return false;
    return (state.settings.downloadedPostIds || []).includes(String(statusId || ''));
  }

  function recordDownloadedPost(statusId) {
    const id = String(statusId || '');
    if (!state.settings.trackDownloadedPosts || !/^\d{1,30}$/.test(id)) return;
    const appendId = (ids) => [...ids.filter((item) => item !== id), id].slice(-MAX_DOWNLOADED_POST_IDS);
    const next = appendId(state.settings.downloadedPostIds || []);
    state.settings.downloadedPostIds = next;
    queueDbWrite(async () => {
      const fallback = sanitizeSettings(state.settings);
      writeSettingsMirror(fallback);
      const saved = await dbMergeSettings((base) => ({
        downloadedPostIds: appendId(base.downloadedPostIds || []),
      }), fallback);
      if (state.settings.downloadedPostIds === next) {
        state.settings.downloadedPostIds = saved.downloadedPostIds;
        scheduleDownloadUiRefresh();
      }
      writeSettingsMirror(saved);
    });
    scheduleDownloadUiRefresh();
  }

  function collectDownloadItems(article, statusId) {
    const media = collectMedia(article, statusId);
    const items = [];
    const convertGifs = state.settings.gifDownloadFormatEnabled !== false
      && state.settings.gifDownloadFormat === 'gif';
    const addGif = (url) => items.push({
      url,
      ext: convertGifs ? 'gif' : 'mp4',
      mediaType: 'gif',
      convertToGif: convertGifs,
    });
    media.photos.forEach((u) => items.push({ url: u, ext: extOfUrl(u, 'jpg'), mediaType: 'image' }));
    media.gifs.forEach(addGif);
    media.videos.forEach((u) => items.push({ url: u, ext: 'mp4', mediaType: 'video' }));
    return items;
  }

  function articleMayContainVideo(article) {
    return Boolean(article?.querySelectorAll && findTopLevelArticleElement(article, DOWNLOAD_VIDEO_SELECTOR));
  }

  function needsOnDemandVideoLookup(article, statusId) {
    if (!articleMayContainVideo(article)) return false;
    const id = String(statusId || '');
    const card = findInlineQuoteVideoCard(article);
    if (card) {
      if (!resolveInlineQuoteVideo(article, id, card)) return true;
      if (!getPostElements(article, DOWNLOAD_VIDEO_SELECTOR).some(node => !card.contains(node))) return false;
    }
    return !hasRegisteredDownloadVideo(id);
  }

  function getMissingMediaMessage(article) {
    if (IS_VIOLENTMONKEY && articleMayContainVideo(article)) {
      return '⚠️ 未能取得视频地址：检测到 Violentmonkey。安卓 Firefox 上可能无法正确携带 X 登录态，请改用 Tampermonkey 后重试';
    }
    return isFirefoxCompatibilityActive()
      ? '未能取得媒体地址，请确认已登录 X 后重试'
      : '未找到可下载的媒体，若为视频请先点开或播放一下再试';
  }

  function formatDownloadBytes(value) {
    const bytes = Math.max(0, Number(value) || 0);
    if (bytes < 1024) return `${bytes.toFixed(0)} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(bytes < 10485760 ? 1 : 0)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  function isActiveDownloadJob(job) {
    return !!job && ['queued', 'downloading', 'packing', 'saving', 'cancelling'].includes(job.status);
  }

  function getDownloadJobProgress(job) {
    if (!job) return { loaded: 0, total: 0, percent: 0, allKnown: false };
    let loaded = 0;
    let total = 0;
    let allKnown = job.itemProgress.length > 0;
    for (const progress of job.itemProgress) {
      loaded += progress.loaded || 0;
      total += progress.total || 0;
      if (!progress.totalKnown) allKnown = false;
    }
    const percent = allKnown && total > 0 ? Math.max(0, Math.min(100, Math.round((loaded / total) * 100))) : 0;
    return { loaded, total, percent, allKnown };
  }

  function describeDownloadJob(job, compact) {
    const progress = getDownloadJobProgress(job);
    if (job.status === 'queued') return compact ? '排队' : '排队中';
    if (job.itemProgress.some((item) => item.status === 'converting-gif')) {
      return compact ? '转 GIF' : '正在转换 GIF';
    }
    if (job.status === 'packing') return compact ? '打包' : `正在打包 ${job.packCompleted || 0}/${job.packTotal || job.items.length}`;
    if (job.status === 'saving') return compact ? '保存' : '正在保存';
    if (job.status === 'cancelling') return compact ? '取消中' : '正在取消下载';
    if (job.status === 'done') return job.failedCount ? `完成，跳过 ${job.failedCount}` : '下载完成';
    if (job.status === 'cancelled') return job.savedCount ? `已取消，已保存 ${job.savedCount}` : '已取消';
    if (job.status === 'error') return `失败：${job.errorMessage || '未知错误'}`;
    if (progress.allKnown) return `${progress.percent}%`;
    if (progress.loaded > 0) return formatDownloadBytes(progress.loaded);
    return compact ? '下载' : `下载中 ${job.completedCount || 0}/${job.items.length}`;
  }

  function scheduleDownloadUiRefresh() {
    if (downloadUiRaf) return;
    const run = () => { downloadUiRaf = 0; refreshDownloadUi(); };
    downloadUiRaf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(run) : setTimeout(run, 16);
  }

  const DOWNLOAD_ARROW_ICON = '<svg class="BetterX-download-arrow" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M9 3h6v10h5l-8 8-8-8h5z"/></svg>';

  function renderDownloadButtonContent(button, label, downloadedBefore) {
    const renderKey = downloadedBefore ? 'downloaded' : label === '⬇' ? 'arrow' : `text:${label}`;
    if (button.dataset.renderKey === renderKey) return;
    // 按下与松开之间替换 SVG 会让浏览器丢掉这次 click；进度刷新只更新变化的内容。
    if (downloadedBefore) {
      button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 3h2v9.17l3.59-3.59L18 10l-6 6-6-6 1.41-1.42L11 12.17V3zM4 14v4a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-4h-2v4a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-4z"/></svg>';
    } else if (label === '⬇') {
      button.innerHTML = DOWNLOAD_ARROW_ICON;
    } else {
      button.textContent = label;
    }
    button.dataset.renderKey = renderKey;
  }

  function renderDownloadTaskPopover() {
    if (!state.downloadPopoverEl || state.downloadPopoverEl.hidden) return;
    const jobs = [...downloadJobs.values()].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    if (!jobs.length) {
      if (state.downloadPopoverEl.dataset.renderSignature !== 'empty') {
        state.downloadPopoverEl.innerHTML = '<div class="BetterX-download-empty">暂无下载任务</div>';
        state.downloadPopoverEl.dataset.renderSignature = 'empty';
      }
      return;
    }
    const models = jobs.map((job) => ({
      job,
      canCancel: isActiveDownloadJob(job) && job.status !== 'cancelling',
      canRetry: job.status === 'error' || job.status === 'cancelled',
    }));
    // 进度事件很频繁。只在任务结构/操作按钮变化时重建，避免 PC 鼠标按下与松开之间按钮被替换。
    const renderSignature = models.map(({ job, canCancel, canRetry }) => `${job.id}:${canCancel ? 1 : 0}:${canRetry ? 1 : 0}`).join('|');
    if (state.downloadPopoverEl.dataset.renderSignature !== renderSignature) {
      state.downloadPopoverEl.innerHTML = `
        <div class="BetterX-download-popover-title">下载任务</div>
        ${models.map(({ job, canCancel, canRetry }) => `<div class="BetterX-download-task" data-job-id="${escapeHtml(job.id)}">
            <div class="BetterX-download-task-main">
              <strong>${escapeHtml(job.baseName)}</strong>
              <span></span>
            </div>
            <div class="BetterX-download-task-actions">
              ${canCancel ? `<button type="button" data-action="download-cancel" data-job-id="${escapeHtml(job.id)}">取消</button>` : ''}
              ${canRetry ? `<button type="button" data-action="download-retry" data-job-id="${escapeHtml(job.id)}">重试</button>` : ''}
            </div>
          </div>`).join('')}
      `;
      state.downloadPopoverEl.dataset.renderSignature = renderSignature;
    }
    const taskElements = new Map(
      [...state.downloadPopoverEl.querySelectorAll('.BetterX-download-task[data-job-id]')]
        .map((element) => [element.dataset.jobId || '', element])
    );
    models.forEach(({ job }) => {
      const task = taskElements.get(String(job.id));
      if (!task) return;
      const progress = getDownloadJobProgress(job);
      task.style.setProperty('--xv-task-progress', progress.allKnown ? `${progress.percent}%` : '0%');
      const status = task.querySelector('.BetterX-download-task-main span');
      if (status) status.textContent = describeDownloadJob(job, false);
    });
  }

  function refreshDownloadUi() {
    const controls = document.querySelectorAll('.BetterX-download-controls[data-status-id]');
    controls.forEach((control) => {
      const statusId = control.dataset.statusId || '';
      const job = downloadJobs.get(statusId);
      const button = control.querySelector('.BetterX-dl-btn');
      const cancel = control.querySelector('.BetterX-dl-cancel');
      if (!button) return;
      const active = isActiveDownloadJob(job);
      const lookingUp = pendingDownloadStarts.has(statusId);
      const selecting = pendingDownloadSelections.has(statusId);
      const downloadedBefore = !active && !lookingUp && !selecting && isDownloadedPostRecorded(statusId);
      const progress = getDownloadJobProgress(job);
      control.dataset.downloadState = lookingUp ? 'looking-up' : selecting ? 'selecting' : job ? job.status : 'idle';
      button.classList.toggle('is-progress', active || lookingUp);
      button.classList.toggle('is-downloaded', downloadedBefore);
      button.style.setProperty('--xv-download-progress', `${progress.percent * 3.6}deg`);
      renderDownloadButtonContent(button,
        lookingUp ? uiText('获取中') : selecting ? uiText('选择中') : job && !downloadedBefore ? uiText(describeDownloadJob(job, true)) : '⬇',
        downloadedBefore);
      button.title = lookingUp ? uiText('正在获取视频地址…') : selecting ? uiText('正在选择下载内容') : job && !downloadedBefore
        ? uiText(describeDownloadJob(job, false))
        : downloadedBefore ? `${uiText('已下载过媒体；点击可再次下载')} · ${uiText(DOWNLOAD_BUTTON_HINT)}`
          : uiText(DOWNLOAD_BUTTON_HINT);
      button.setAttribute('aria-label', button.title);
      if (cancel) cancel.hidden = !active;
      localizeBetterXTree(control);
    });

    if (!state.downloadPillEl) return;
    const jobs = [...downloadJobs.values()];
    const activeJobs = jobs.filter(isActiveDownloadJob);
    state.downloadPillEl.hidden = !!state.settings.silentDownload || jobs.length === 0;
    if (state.downloadPillEl.hidden) {
      if (state.downloadPopoverEl) state.downloadPopoverEl.hidden = true;
      return;
    }
    const loaded = activeJobs.reduce((sum, job) => sum + getDownloadJobProgress(job).loaded, 0);
    const total = activeJobs.reduce((sum, job) => sum + getDownloadJobProgress(job).total, 0);
    const allKnown = activeJobs.length > 0 && activeJobs.every((job) => getDownloadJobProgress(job).allKnown);
    const percent = allKnown && total > 0 ? Math.round((loaded / total) * 100) : 0;
    const isMobile = state.rootEl && state.rootEl.classList.contains('BetterX-mobile');
    const recentJob = jobs.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
    const label = uiText(activeJobs.length
      ? `${activeJobs.length} 个任务 · ${allKnown ? percent + '%' : formatDownloadBytes(loaded)}`
      : describeDownloadJob(recentJob, false));
    const labelEl = state.downloadPillEl.querySelector('.BetterX-download-pill-label');
    const countEl = state.downloadPillEl.querySelector('.BetterX-download-pill-count');
    if (labelEl) labelEl.textContent = label;
    if (countEl) {
      countEl.hidden = !isMobile || activeJobs.length === 0;
      countEl.textContent = activeJobs.length > 99 ? '99+' : String(activeJobs.length);
    }
    state.downloadPillEl.setAttribute('aria-label', uiText(activeJobs.length ? `查看下载任务：${label}` : `查看下载任务：${describeDownloadJob(recentJob, false)}`));
    state.downloadPillEl.style.setProperty('--xv-download-progress', `${percent * 3.6}deg`);
    state.downloadPillEl.classList.toggle('is-progress', activeJobs.length > 0);
    renderDownloadTaskPopover();
  }

  function toggleDownloadPopover(force) {
    if (!state.downloadPopoverEl) return;
    if (state.settings.silentDownload || !downloadJobs.size) {
      state.downloadPopoverEl.hidden = true;
      return;
    }
    const next = typeof force === 'boolean' ? force : state.downloadPopoverEl.hidden;
    state.downloadPopoverEl.hidden = !next;
    if (next) renderDownloadTaskPopover();
  }

  function getDownloadConcurrencyLimit() {
    return clampInt(
      state.settings.downloadConcurrency,
      DOWNLOAD_MIN_CONCURRENCY,
      DOWNLOAD_MAX_CONCURRENCY,
      DEFAULT_SETTINGS.downloadConcurrency
    );
  }

  function pumpDownloadTransferQueue() {
    const concurrencyLimit = getDownloadConcurrencyLimit();
    while (activeDownloadTransfers < concurrencyLimit && downloadTransferQueue.length) {
      const entry = downloadTransferQueue.shift();
      if (entry.job.cancelRequested) { entry.reject(makeDownloadCancelledError()); continue; }
      activeDownloadTransfers++;
      Promise.resolve().then(entry.task).then(entry.resolve, entry.reject).finally(() => {
        activeDownloadTransfers--;
        pumpDownloadTransferQueue();
      });
    }
  }

  function runWithDownloadSlot(job, task) {
    return new Promise((resolve, reject) => {
      downloadTransferQueue.push({ job, task, resolve, reject });
      pumpDownloadTransferQueue();
    });
  }

  function cancelDownloadJob(jobId) {
    const job = downloadJobs.get(String(jobId || ''));
    if (!isActiveDownloadJob(job) || job.cancelRequested || job.status === 'cancelling') return;
    job.cancelRequested = true;
    job.status = 'cancelling';
    job.cancelHandles = new Set([...(job.cancelHandles || []), ...(job.requests || [])]);
    job.controllers.forEach((controller) => { try { controller.abort(); } catch (err) {} });
    (job.requests || []).forEach((request) => { try { if (request && typeof request.abort === 'function') request.abort(); } catch (err) {} });
    const repeatAbort = () => {
      (job.cancelHandles || []).forEach((request) => {
        try { if (request && typeof request.abort === 'function') request.abort(); } catch (err) {}
      });
    };
    (job.cancelAbortTimers || []).forEach((timer) => clearTimeout(timer));
    job.cancelAbortTimers = [80, 250, 700, 1500].map((delay) => setTimeout(repeatAbort, delay));
    job.cancelAbortTimers.push(setTimeout(() => {
      if (job.cancelHandles) job.cancelHandles.clear();
      job.cancelAbortTimers = [];
    }, 2500));
    for (let index = downloadTransferQueue.length - 1; index >= 0; index--) {
      const queued = downloadTransferQueue[index];
      if (queued.job !== job) continue;
      downloadTransferQueue.splice(index, 1);
      queued.reject(makeDownloadCancelledError());
    }
    job.updatedAt = now();
    scheduleDownloadUiRefresh();
  }

  function scheduleDownloadJobCleanup(job, delay) {
    if (job.cleanupTimer) clearTimeout(job.cleanupTimer);
    job.cleanupTimer = setTimeout(() => {
      if (downloadJobs.get(job.id) === job && !isActiveDownloadJob(job)) downloadJobs.delete(job.id);
      scheduleDownloadUiRefresh();
    }, delay);
  }

  function saveIndividualDownload(job, result) {
    if (!result || !result.blob) return;
    job.updatedAt = now();
    saveBlob(result.blob, getDownloadItemFilename(job, result));
    result.blob = null;
    result.saved = true;
    job.savedCount++;
    scheduleDownloadUiRefresh();
  }

  async function runDownloadJob(job) {
    job.status = 'downloading';
    job.updatedAt = now();
    scheduleDownloadUiRefresh();
    const zipMemoryLimit = isMobileBadgeViewport()
      ? DOWNLOAD_ZIP_MEMORY_LIMIT_MOBILE
      : DOWNLOAD_ZIP_MEMORY_LIMIT_DESKTOP;
    const retainedResults = [];
    let retainedBytes = 0;
    // 此任务开始时固定读取开关，避免用户在下载途中切换设置导致同一任务的保存方式混杂。
    let individualMode = job.zipEnabled === false;

    const acceptResult = (result) => {
      if (job.items.length === 1) {
        job.status = 'saving';
        saveBlob(result.blob, getDownloadItemFilename(job, result));
        result.blob = null;
        result.saved = true;
        job.savedCount++;
        return;
      }
      if (!individualMode && retainedBytes + result.blob.size > zipMemoryLimit) {
        individualMode = true;
        job.fallbackIndividual = true;
        retainedResults.splice(0).forEach((saved) => saveIndividualDownload(job, saved));
        retainedBytes = 0;
      }
      if (individualMode) saveIndividualDownload(job, result);
      else {
        retainedResults.push(result);
        retainedBytes += result.blob.size;
      }
    };

    const outcomes = await Promise.all(job.items.map((item, index) => runWithDownloadSlot(job, async () => {
      if (job.cancelRequested) throw makeDownloadCancelledError();
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      if (controller) job.controllers.add(controller);
      job.itemProgress[index].status = 'downloading';
      try {
        let blob = await fetchBlobWithRetry(item.url, {
          signal: controller ? controller.signal : null,
          onRequestHandle: (request, active) => {
            if (!request || !job.requests) return;
            if (active) {
              job.requests.add(request);
              if (job.cancelRequested && typeof request.abort === 'function') {
                job.cancelHandles.add(request);
                try { request.abort(); } catch (err) {}
              }
            } else job.requests.delete(request);
          },
          onProgress: (loaded, total, totalKnown) => {
            if (job.cancelRequested) return;
            const progress = job.itemProgress[index];
            progress.loaded = loaded;
            progress.total = totalKnown ? total : 0;
            progress.totalKnown = totalKnown && total > 0;
            job.updatedAt = now();
            scheduleDownloadUiRefresh();
          },
          onRetry: () => {
            const progress = job.itemProgress[index];
            progress.loaded = 0;
            progress.total = 0;
            progress.totalKnown = false;
            job.retryCount++;
            scheduleDownloadUiRefresh();
          },
        });
        const progress = job.itemProgress[index];
        if (item.convertToGif) {
          progress.status = 'converting-gif';
          job.updatedAt = now();
          scheduleDownloadUiRefresh();
          blob = await convertMp4BlobToGif(blob, {
            signal: controller ? controller.signal : null,
            onProgress: (completed, total) => {
              progress.gifFramesCompleted = completed;
              progress.gifFramesTotal = total;
              job.updatedAt = now();
              scheduleDownloadUiRefresh();
            },
          });
        }
        progress.loaded = blob.size;
        progress.total = blob.size;
        progress.totalKnown = true;
        progress.status = 'done';
        job.completedCount++;
        const result = { blob, ext: item.ext, mediaType: item.mediaType, url: item.url, index };
        acceptResult(result);
        return { ok: true, result };
      } catch (error) {
        job.itemProgress[index].status = error && error.code === 'DOWNLOAD_CANCELLED' ? 'cancelled' : 'error';
        return { ok: false, error, index };
      } finally {
        if (controller) job.controllers.delete(controller);
        job.updatedAt = now();
        scheduleDownloadUiRefresh();
      }
    }).catch((error) => {
      job.itemProgress[index].status = error && error.code === 'DOWNLOAD_CANCELLED' ? 'cancelled' : 'error';
      return { ok: false, error, index };
    })));

    if (job.cancelRequested) {
      retainedResults.forEach((result) => { result.blob = null; });
      job.status = 'cancelled';
      job.updatedAt = now();
      scheduleDownloadJobCleanup(job, 5000);
      scheduleDownloadUiRefresh();
      return;
    }

    const failures = outcomes.filter((outcome) => !outcome.ok && (!outcome.error || outcome.error.code !== 'DOWNLOAD_CANCELLED'));
    job.failedCount = failures.length;
    if (!job.savedCount && !retainedResults.length) {
      job.status = 'error';
      job.errorMessage = failures[0] && failures[0].error ? failures[0].error.message : '全部媒体下载失败';
      job.updatedAt = now();
      scheduleDownloadJobCleanup(job, 30000);
      scheduleDownloadUiRefresh();
      return;
    }

    if (!individualMode && retainedResults.length === 1) {
      saveIndividualDownload(job, retainedResults[0]);
      retainedResults.length = 0;
    } else if (!individualMode && retainedResults.length > 1) {
      job.status = 'packing';
      job.packCompleted = 0;
      job.packTotal = retainedResults.length;
      scheduleDownloadUiRefresh();
      const files = [];
      try {
        for (const result of retainedResults) {
          if (job.cancelRequested) throw makeDownloadCancelledError();
          const buffer = await blobToArrayBuffer(result.blob);
          if (job.cancelRequested) throw makeDownloadCancelledError();
          result.blob = null;
          files.push({ resultIndex: result.index, name: getDownloadItemFilename(job, result), data: new Uint8Array(buffer), modifiedAt: new Date() });
          job.packCompleted++;
          scheduleDownloadUiRefresh();
        }
        if (job.cancelRequested) throw makeDownloadCancelledError();
        const content = buildStoreZip(files, new Date());
        if (job.cancelRequested) throw makeDownloadCancelledError();
        job.status = 'saving';
        saveBlob(content, getDownloadZipFilename(job));
        job.savedCount = files.length;
        files.length = 0;
      } catch (error) {
        if (error && error.code === 'DOWNLOAD_CANCELLED') {
          retainedResults.forEach((result) => { result.blob = null; });
          files.length = 0;
          throw error;
        }
        job.fallbackIndividual = true;
        job.status = 'saving';
        let fallbackSaved = 0;
        for (let index = 0; index < retainedResults.length; index++) {
          const result = retainedResults[index];
          const prepared = files.find((file) => file.resultIndex === result.index);
          const fallbackBlob = result.blob || (prepared ? new Blob([prepared.data]) : null);
          if (fallbackBlob) {
            saveBlob(fallbackBlob, getDownloadItemFilename(job, result));
            fallbackSaved++;
          }
          result.blob = null;
        }
        job.savedCount += fallbackSaved;
        files.length = 0;
        if (error && error.code !== 'ZIP_CLASSIC_LIMIT') console.error('[BetterX] ZIP 打包失败，已改为逐个保存:', error);
      }
      retainedResults.length = 0;
    }

    job.status = 'done';
    job.updatedAt = now();
    job.errorMessage = '';
    if (job.savedCount > 0) recordDownloadedPost(job.statusId);
    scheduleDownloadJobCleanup(job, 8000);
    scheduleDownloadUiRefresh();
    showToast(job.fallbackIndividual || job.individualDownloads
      ? `✅ 下载完成：已逐个保存 ${job.savedCount} 个文件`
      : `✅ 下载完成${job.failedCount ? `，跳过 ${job.failedCount} 个失败项` : ''}`,
    5000);
  }

  function startDownloadJob(items, author, statusId, postText, postDate) {
    const id = String(statusId || '');
    const previous = downloadJobs.get(id);
    if (isActiveDownloadJob(previous)) { toggleDownloadPopover(true); return previous; }
    if (previous && previous.cleanupTimer) clearTimeout(previous.cleanupTimer);
    const uname = String((author && author.username) || 'x').replace(/^@/, '') || 'x';
    const job = {
      id, statusId: id, username: uname, displayName: String((author && author.displayName) || '').trim(),
      postText: String(postText || '').slice(0, 2000), postDate: postDate || '', items: items.map((item) => ({ ...item })),
      fileNameTemplate: state.settings.downloadFileNameTemplate || DEFAULT_SETTINGS.downloadFileNameTemplate,
      zipNameTemplate: state.settings.downloadZipNameTemplate || DEFAULT_SETTINGS.downloadZipNameTemplate,
      downloadNameRegex: state.settings.downloadNameRegex || '',
      downloadNameReplacement: state.settings.downloadNameReplacement || '',
      itemProgress: items.map(() => ({ loaded: 0, total: 0, totalKnown: false, status: 'queued' })),
      status: 'queued', createdAt: now(), updatedAt: now(), completedCount: 0, failedCount: 0,
      savedCount: 0, retryCount: 0, packCompleted: 0, packTotal: 0, fallbackIndividual: false,
      zipEnabled: state.settings.downloadZip !== false, individualDownloads: state.settings.downloadZip === false,
      cancelRequested: false, controllers: new Set(), requests: new Set(), cancelHandles: new Set(),
      cancelAbortTimers: [], cleanupTimer: null, errorMessage: '',
    };
    job.baseName = buildDownloadNameBase(job, 'zip');
    downloadJobs.set(id, job);
    scheduleDownloadUiRefresh();
    Promise.resolve(runDownloadJob(job)).catch((error) => {
      job.status = error && error.code === 'DOWNLOAD_CANCELLED' ? 'cancelled' : 'error';
      job.errorMessage = (error && error.message) || '未知错误';
      job.updatedAt = now();
      scheduleDownloadJobCleanup(job, job.status === 'cancelled' ? 5000 : 30000);
      scheduleDownloadUiRefresh();
    });
    return job;
  }

  function retryDownloadJob(jobId) {
    const previous = downloadJobs.get(String(jobId || ''));
    if (!previous || isActiveDownloadJob(previous)) return;
    return startDownloadJob(previous.items, {
      username: previous.username,
      displayName: previous.displayName,
    }, previous.statusId, previous.postText, previous.postDate);
  }

  // 新版引用帖的永久链接常在 article 外的 data-href 上。只沿引用框向上合并，
  // 不跨越长文里的独立帖子、转帖外壳或相邻时间线行。
  function getDownloadQuoteFrame(article) {
    const frame = article.parentElement?.closest(EMBEDDED_POST_FRAME);
    if (!frame || frame.matches('article')) return null;
    const parent = frame.closest('article');
    if (!parent || parent !== article.parentElement.closest('article')) return null;
    const longform = frame.closest('[data-testid="twitterArticleReadView"]');
    return longform && parent.contains(longform) ? null : frame;
  }

  function getDownloadRoot(article) {
    let frame;
    while ((frame = getDownloadQuoteFrame(article))) article = frame.closest('article');
    return article;
  }

  function getDownloadFrameId(frame) {
    const href = frame.getAttribute('data-href') || frame.querySelector(':scope > a[aria-hidden="true"][href*="/status/"]')?.getAttribute('href');
    if (!href) return '';
    const url = href.startsWith('/') && !href.startsWith('//') ? href : safeHttpsUrl(href, ['x.com', 'twitter.com']);
    return extractStatusIdFromUrl(url) || '';
  }

  function getDownloadSources(article, id) {
    const sources = [{ article, id }];
    const owners = new Set([article]);
    for (const nested of article.querySelectorAll?.('article') || []) {
      const frame = getDownloadQuoteFrame(nested);
      if (!frame || !owners.has(frame.closest('article')) || isDownloadExcludedArticle(nested)) continue;
      const frameId = getDownloadFrameId(frame);
      const linkedId = getDownloadPostIdentity(nested).id;
      // 复用时外框和内层的媒体链接可能分两批更新，不能混用不同帖子的资源。
      if (frameId && linkedId && frameId !== linkedId) {
        trackDownloadArticleAwaitingMedia(nested);
        continue;
      }
      owners.add(nested);
      sources.push({ article: nested, id: frameId || linkedId || '' });
    }
    return sources;
  }

  function downloadSourcesStillMatch(sources) {
    const root = sources[0].article;
    const current = getDownloadSources(root, getDownloadPostIdentity(root).id);
    return current.length === sources.length && current.every((source, index) =>
      source.article === sources[index].article && source.id === sources[index].id);
  }

  function collectThreadDownloadItems(sources) {
    if (sources.length === 1) return collectDownloadItems(sources[0].article, sources[0].id);
    const items = new Map();
    for (const source of sources) {
      for (const item of collectDownloadItems(source.article, source.id)) {
        const path = item.mediaType === 'image' ? photoKey(item.url) : videoAssetKey(item.url);
        const key = item.mediaType === 'image' ? 'photo:' + path : 'video:' + (videoVariantRegistry.get(path) || path);
        if (!items.has(key)) items.set(key, item);
      }
    }
    return [...items.values()];
  }

  async function handleDownloadClick(article, author, statusId, options) {
    const id = String(statusId || '');
    const selectMedia = options?.selectMedia === true;
    if (pendingDownloadSelections.has(id)) return;
    if (pendingDownloadStarts.has(id)) { showToast('正在获取视频地址…'); return; }
    const existing = downloadJobs.get(id);
    if (isActiveDownloadJob(existing)) { toggleDownloadPopover(true); return; }
    if (isDownloadedPostRecorded(statusId)
      && !uiConfirm('该帖子内媒体文件曾下载过，是否继续下载？')) return;
    if (selectMedia) pendingDownloadSelections.add(id);
    try {
      const postText = extractText(article);
      const postDate = getDownloadPostIdentity(article).date;
      const sources = getDownloadSources(article, id);
      let items = collectThreadDownloadItems(sources);
      const lookups = sources.filter(source => source.id && needsOnDemandVideoLookup(source.article, source.id));
      if (lookups.length) {
        pendingDownloadStarts.add(id);
        scheduleDownloadUiRefresh();
        showToast('正在获取视频地址…');
        try {
          const queried = new Set();
          for (const { article: post, id: postId } of lookups) {
            if (queried.has(postId) || !needsOnDemandVideoLookup(post, postId)) continue;
            const quoteCard = findInlineQuoteVideoCard(post);
            const lookupQuote = Boolean(quoteCard && !resolveInlineQuoteVideo(post, postId, quoteCard));
            queried.add(postId);
            await requestTweetDetailMedia(postId, lookupQuote);
            if (!downloadSourcesStillMatch(sources) || !state.settings.mediaDownload) return;
            if (lookupQuote && findInlineQuoteVideoCard(post) === quoteCard) {
              const quoteId = getInlineQuoteVideoId(post, postId, quoteCard);
              if (quoteId && !queried.has(quoteId) && !hasRegisteredDownloadVideo(quoteId) && !resolveInlineQuoteVideo(post, postId, quoteCard)) {
                queried.add(quoteId);
                await requestTweetDetailMedia(quoteId);
                if (!downloadSourcesStillMatch(sources) || !state.settings.mediaDownload) return;
              }
            }
          }
          items = collectThreadDownloadItems(sources);
        } catch (error) {
          debugLog('download media lookup failed:', error);
          if (!downloadSourcesStillMatch(sources)) return;
        } finally {
          pendingDownloadStarts.delete(id);
          scheduleDownloadUiRefresh();
        }
      }
      if (state.settings.mediaDownload === false) return;
      if (!items.length) {
        showToast(getMissingMediaMessage(article), IS_VIOLENTMONKEY ? 7000 : undefined);
        return;
      }
      if (selectMedia) {
        scheduleDownloadUiRefresh();
        items = await showDownloadMediaPicker(items, article);
        if (!items?.length || state.settings.mediaDownload === false) return;
      }
      const activeAfterLookup = downloadJobs.get(id);
      if (isActiveDownloadJob(activeAfterLookup)) { toggleDownloadPopover(true); return; }
      startDownloadJob(items, author, statusId, postText, postDate);
    } finally {
      pendingDownloadSelections.delete(id);
      scheduleDownloadUiRefresh();
    }
  }

  function isDownloadExcludedArticle(article) {
    if (!article) return false;
    // 通知卡片会复用 tweetText / pbs.twimg.com/media，但它不是可下载的帖子操作区。
    if (article.matches && article.matches('[data-testid="notification"]')) return true;
    return !!(article.closest && article.closest('[data-testid="notification"]'));
  }

  function findTopLevelArticleElement(article, selector) {
    return [...article.querySelectorAll(selector)].find((element) => (
      !element.closest || element.closest('article') === article
    )) || null;
  }

  function getDownloadPostIdentity(article) {
    const link = findPostPermalink(article);
    if (!link) return { id: '', date: '' };
    const time = link.time || [...article.querySelectorAll('time[datetime]')].find((el) => isOwnPostMetadata(article, el));
    return { id: extractStatusIdFromUrl(link.href), date: time?.getAttribute('datetime') || '' };
  }

  function findGuestDownloadActionPlacement(article) {
    const reply = findTopLevelArticleElement(article, '[data-engagement-action="reply"]');
    const repost = findTopLevelArticleElement(article, '[data-engagement-action="retweet"]');
    const like = findTopLevelArticleElement(article, '[data-engagement-action="like"]');
    const share = findTopLevelArticleElement(article, '[data-engagement-action="share"]');
    const row = reply && reply.parentElement;
    if (!row || repost?.parentElement !== row || like?.parentElement !== row || !share) return null;
    let trailing = share;
    for (let depth = 0; depth < 4 && trailing.parentElement && trailing.parentElement !== row; depth++) {
      trailing = trailing.parentElement;
    }
    if (trailing.parentElement !== row) return null;
    return { host: row, before: trailing };
  }

  function findDownloadActionPlacement(article) {
    const actionSelector = '[data-testid="reply"], [data-testid="retweet"], [data-testid="unretweet"], [data-testid="like"], [data-testid="unlike"], [data-engagement-action="reply"], [data-engagement-action="retweet"], [data-engagement-action="like"]';
    const groups = [...article.querySelectorAll('[role="group"]')].filter((group) => (
      group.closest('article') === article && !group.closest(VIDEO_CONTAINER_SELECTORS)
      && !group.querySelector('[role="slider"]')
    ));
    // 操作按钮必须同时归属当前帖子和当前操作组，避免认领内嵌帖子或子组的按钮。
    const actionGroup = groups.find((group) => [...group.querySelectorAll(actionSelector)].some((action) => (
      action.closest('article') === article && action.closest('[role="group"]') === group
    )));
    if (actionGroup) return { host: actionGroup, before: null };
    const guest = findGuestDownloadActionPlacement(article);
    if (guest) return guest;
    const fallback = groups.find((group) => !group.querySelector('article, [role="group"], video, ' + VIDEO_CONTAINER_SELECTORS));
    return fallback ? { host: fallback, before: null } : null;
  }

  function placeDownloadControls(article, controls) {
    const placement = findDownloadActionPlacement(article);
    if (placement) {
      const { host, before } = placement;
      controls.classList.remove('floating');
      controls.classList.add('in-group');
      if (before) controls.classList.add('guest-actions');
      else controls.classList.remove('guest-actions');
      if (controls.parentElement !== host || (before && controls.nextSibling !== before)) host.insertBefore(controls, before);
      return;
    }
    controls.classList.remove('in-group', 'guest-actions');
    controls.classList.add('floating');
    if (!article.style.position) article.style.position = 'relative';
    if (controls.parentElement !== article) article.appendChild(controls);
  }

  const downloadControlsByArticle = new WeakMap();
  const downloadArticlesAwaitingMedia = new Map();
  let awaitingMediaIdByArticle = new WeakMap();

  function trackDownloadArticleAwaitingMedia(article, statusId = '') {
    const previousId = awaitingMediaIdByArticle.get(article);
    if (previousId === statusId) return;
    const previousArticles = downloadArticlesAwaitingMedia.get(previousId);
    if (previousArticles) {
      previousArticles.delete(article);
      if (!previousArticles.size) downloadArticlesAwaitingMedia.delete(previousId);
    }
    if (!statusId) {
      awaitingMediaIdByArticle.delete(article);
      return;
    }
    let articles = downloadArticlesAwaitingMedia.get(statusId);
    if (!articles) downloadArticlesAwaitingMedia.set(statusId, articles = new Set());
    articles.add(article);
    awaitingMediaIdByArticle.set(article, statusId);
  }

  function forgetDetachedDownloadArticles(root) {
    if (!downloadArticlesAwaitingMedia.size || root.isConnected || !(root instanceof HTMLElement)) return;
    trackDownloadArticleAwaitingMedia(root);
    root.querySelectorAll('article').forEach((article) => trackDownloadArticleAwaitingMedia(article));
  }

  function refreshDownloadArticlesForMedia(statusId) {
    if (!state.settings.mediaDownload) return;
    const waiting = downloadArticlesAwaitingMedia.get(statusId);
    if (!waiting) return;
    for (const article of [...waiting]) {
      if (article.isConnected) injectDownloadButtons(article, false);
      else trackDownloadArticleAwaitingMedia(article);
    }
  }

  function injectDownloadButtons(scope, includeNested = true) {
    if (!state.settings.mediaDownload) return;
    const root = (scope && scope.querySelectorAll) ? scope : document;
    const descendants = includeNested ? root.querySelectorAll('article') : [];
    const articles = root.matches?.('article') ? [root, ...descendants] : [...descendants];
    const owners = new Set(articles.map(getDownloadRoot));
    owners.forEach((article) => {
      if (article.closest('#BetterX-root')) return;
      const statusId = isDownloadExcludedArticle(article) ? '' : getDownloadPostIdentity(article).id;
      const sources = getDownloadSources(article, statusId);
      let hasMedia = false;
      for (const source of sources) {
        const available = mediaRegistry.has(source.id) || cardRegistry.has(source.id)
          || findTopLevelArticleElement(source.article, DOWNLOAD_MEDIA_SELECTOR);
        trackDownloadArticleAwaitingMedia(source.article, available ? '' : source.id);
        if (statusId && available) hasMedia = true;
        if (source.article !== article) downloadControlsByArticle.delete(source.article);
      }
      // 外壳和任一按钮都可能被单独替换。只有控件及其两个按钮仍是原节点时才复用。
      const bound = downloadControlsByArticle.get(article);
      const intact = bound && bound.controls.childElementCount === 2
        && bound.button.parentElement === bound.controls && bound.cancel.parentElement === bound.controls;
      let existingControls;
      for (const control of article.querySelectorAll('.BetterX-download-controls')) {
        if (getDownloadRoot(control.closest('article')) !== article) continue;
        if (hasMedia && intact && control === bound.controls) existingControls = control;
        else control.remove();
      }
      if (!hasMedia) {
        downloadControlsByArticle.delete(article);
        return;
      }
      if (existingControls) {
        existingControls.dataset.statusId = statusId;
        placeDownloadControls(article, existingControls);
        return;
      }
      const controls = document.createElement('span');
      controls.className = 'BetterX-download-controls';
      controls.dataset.statusId = statusId;
      const btn = document.createElement('button');
      btn.className = 'BetterX-dl-btn';
      btn.type = 'button';
      btn.title = uiText(DOWNLOAD_BUTTON_HINT);
      btn.setAttribute('aria-label', btn.title);
      renderDownloadButtonContent(btn, '⬇');
      bindDownloadButtonGestures(btn, article, controls);
      const cancel = document.createElement('button');
      cancel.className = 'BetterX-dl-cancel';
      cancel.type = 'button';
      cancel.title = '取消下载';
      cancel.textContent = '×';
      cancel.hidden = true;
      cancel.addEventListener('click', (event) => {
        event.preventDefault(); event.stopPropagation(); cancelDownloadJob(controls.dataset.statusId);
      }, true);
      controls.append(btn, cancel);
      localizeBetterXTree(controls);
      downloadControlsByArticle.set(article, { controls, button: btn, cancel });
      placeDownloadControls(article, controls);
    });
    scheduleDownloadUiRefresh();
  }

  function removeDownloadButtons() {
    closeDownloadMediaPicker();
    downloadArticlesAwaitingMedia.clear();
    awaitingMediaIdByArticle = new WeakMap();
    document.querySelectorAll('.BetterX-download-controls, .BetterX-dl-btn').forEach((el) => el.remove());
  }

  function applyMediaDownload() {
    if (state.settings.mediaDownload) injectDownloadButtons(document);
    else removeDownloadButtons();
  }

  // ── 恢复多媒体网格视图 ────────────────────────────────────────────
  // X 现将多媒体放进 ScrollSnap 轮播；只给含两项以上媒体的列表加类，
  // 保留原有链接、视频控件和 React 事件处理，关闭设置时也能无损还原。
