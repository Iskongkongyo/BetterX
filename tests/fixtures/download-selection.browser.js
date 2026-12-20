(() => {
  const assert = (condition,message) => {if(!condition)throw new Error(message);};
  const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms));
  const photo = name => ({type:'photo',media_url_https:`https://pbs.twimg.com/media/${name}.jpg`});
  const video = (name,gif=false) => ({type:gif?'animated_gif':'video',
    media_url_https:`https://pbs.twimg.com/${gif?'tweet_video_thumb':'ext_tw_video_thumb'}/${name}${gif?'.jpg':'/pu/img/preview.jpg'}`,
    video_info:{variants:[{content_type:'video/mp4',bitrate:100,url:`https://video.twimg.com/${gif?'tweet_video':'ext_tw_video'}/${name}.mp4`}]}});
  const mixed = () => [photo('pickA'),photo('pickB'),video('pickGif',true),video('pickVideo')];
  const makePost = (api,id,media,register=true) => {
    const article=document.createElement('article');
    article.innerHTML=`<div data-testid="User-Name"><a href="/picker"><span>Picker Author</span></a><a href="/picker/status/${id}"><time datetime="2026-10-30T00:00:00Z">now</time></a></div><div data-testid="tweetText">picker original post</div><div role="group"></div>`;
    for(const item of media){
      const element=document.createElement(item.type==='photo'?'img':'video');
      element.setAttribute(item.type==='photo'?'src':'poster',item.media_url_https);
      article.appendChild(element);
    }
    document.querySelector('main').appendChild(article);
    if(register)api.registerMedia(id,media);
    api.injectDownloadButtons(article);
    return article;
  };
  const transport = (api,lookup) => {
    const requests=[],saved=[];
    const restore=api.mockDownloadTransport({
      fetch:async(url,options)=>{requests.push(url);options.onProgress(12,12,true);return new Blob(['fixture data'],{type:'application/octet-stream'});},
      save:(blob,name)=>saved.push({blob,name}),lookup,
    });
    return {requests,saved,restore};
  };
  const clearJobs = api => {
    for(const job of api.downloadJobs.values())clearTimeout(job.cleanupTimer);
    api.downloadJobs.clear();api.refreshDownloadUi();
  };
  const waitForJob = async(api,id) => {
    for(let count=0;count<200;count++){
      const job=api.downloadJobs.get(id);
      if(job && !['queued','downloading','packing','saving'].includes(job.status))return job;
      await sleep(10);
    }
    throw new Error('The selected download did not finish');
  };
  const point = (button,type,extra={}) => button.dispatchEvent(new PointerEvent(type,{
    bubbles:true,button:0,isPrimary:true,pointerId:71,clientX:20,clientY:20,...extra,
  }));
  const picker = () => document.querySelector('#BetterX-media-picker');
  const click = button => button.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,detail:1}));
  const configure = api => api.setSettingsPartial({mediaDownload:true,downloadZip:true,trackDownloadedPosts:false,
    gifDownloadFormat:'mp4',gifDownloadFormatEnabled:true,downloadFileNameTemplate:'{文件类型}_{序号}',
    downloadZipNameTemplate:'{用户ID}_{帖子ID}',downloadNameRegex:'',downloadNameReplacement:'',hideAdultSpam:false});
  const zipEntryNames = async blob => {
    const bytes=new Uint8Array(await blob.arrayBuffer());
    const view=new DataView(bytes.buffer),names=[];
    for(let offset=0;view.getUint32(offset,true)===0x04034b50;){
      const size=view.getUint32(offset+18,true),nameLength=view.getUint16(offset+26,true),extraLength=view.getUint16(offset+28,true);
      names.push(new TextDecoder().decode(bytes.subarray(offset+30,offset+30+nameLength)));
      offset+=30+nameLength+extraLength+size;
    }
    return names;
  };

  window.__runDownloadSelectionTests = async(api,check) => {
    await check('mixed media picker sends only checked GIF/video items through the ZIP pipeline',async()=>{
      configure(api);api.setSettingsPartial({trackDownloadedPosts:true,silentDownload:true});
      const io=transport(api),article=makePost(api,'410001',mixed());
      try{
        const button=article.querySelector('.BetterX-dl-btn');
        point(button,'pointerdown');await sleep(540);point(button,'pointerup');click(button);
        const modal=picker();assert(modal,'Long press did not open the selector');
        assert(modal.querySelector('[role="dialog"]').getAttribute('aria-modal')==='true','The picker is missing dialog semantics');
        const inputs=[...modal.querySelectorAll('input')];
        assert(inputs.length===4 && inputs.every(input=>input.checked),'Media must be selected by default');
        assert(io.requests.length===0 && !api.downloadJobs.has('410001'),'Browsing the picker started a download');
        const invert=modal.querySelector('[data-media-toggle]');
        const confirm=modal.querySelector('[data-media-confirm]');
        const count=modal.querySelector('.BetterX-media-picker-count');
        assert(invert.textContent==='反选','The picker must offer inversion');
        invert.click();
        assert(inputs.every(input=>!input.checked) && count.textContent==='已选 0 / 4','Inverting all selected items must clear the selection and count');
        assert(modal.querySelector('[data-media-confirm]').disabled,'An empty selection must disable confirmation');
        invert.click();
        assert(inputs.every(input=>input.checked) && !confirm.disabled && count.textContent==='已选 4 / 4','Inverting an empty selection must select all and enable confirmation');
        inputs[1].click();inputs[2].click();inputs[3].click();
        invert.click();
        assert(inputs.map(input=>Number(input.checked)).join('')==='0111' && count.textContent==='已选 3 / 4' && confirm.textContent==='下载所选 (3)','Partial inversion must flip every item and refresh both counts');
        invert.click();
        assert(inputs.map(input=>Number(input.checked)).join('')==='1000' && count.textContent==='已选 1 / 4','Inverting twice must restore the original partial selection');
        invert.click();inputs[1].click();
        assert(inputs.map(input=>Number(input.checked)).join('')==='0011' && !confirm.disabled && count.textContent==='已选 2 / 4','Only the chosen GIF and video should remain selected');
        assert(invert.textContent==='反选' && io.requests.length===0,'Inverting must keep its label and wait for download confirmation');
        assert(modal.textContent.includes('GIF 3') && modal.textContent.includes('视频 4'),'Mixed media kinds were not labelled');
        modal.querySelector('[data-media-confirm]').click();
        const job=await waitForJob(api,'410001');await api.state.dbWriteQueue;
        assert(job.status==='done' && job.items.length===2,'The selected job did not complete');
        assert(io.requests.length===2 && io.requests.every(url=>url.includes('pickGif')||url.includes('pickVideo')),'Unchecked images were fetched');
        assert(job.items[0].mediaType==='gif' && job.items[0].ext==='mp4','GIF-as-MP4 setting was lost');
        assert(io.saved.length===1 && io.saved[0].name==='picker_410001.zip','Selected items did not use the ZIP naming settings');
        const names=await zipEntryNames(io.saved[0].blob);
        assert(names.join('|')==='gif_1.mp4|video_2.mp4','The ZIP includes the wrong files or lost custom naming');
        assert(api.state.settings.downloadedPostIds.includes('410001'),'Successful selection was not recorded');
        api.refreshDownloadUi();
        assert(button.matches('.is-downloaded') && button.querySelector('svg path')?.getAttribute('d').startsWith('M11 3h2v9.17'),
          'A recorded download should use its original filled icon');
        assert(api.state.downloadPillEl.hidden,'Selection ignored the quiet download setting');
        return {choices:4,selected:2,mediaRequests:2,zipEntries:names,downloadHistoryVerified:true,inversionVerified:true};
      }finally{api.closeDownloadMediaPicker();clearJobs(api);io.restore();article.remove();}
    });

    await check('media filenames sort in download order for twenty files and a ten-file selection',async()=>{
      configure(api);
      api.setSettingsPartial({downloadZip:false,downloadFileNameTemplate:'{序号}'});
      const io=transport(api),id='410020';
      const media=Array.from({length:20},(_,i)=>photo(`ordinalPhoto${i+1}`));
      const article=makePost(api,id,media);
      const expectedNames=count=>Array.from({length:count},(_,i)=>`${String(i+1).padStart(2,'0')}.jpg`).join('|');
      try{
        const button=article.querySelector('.BetterX-dl-btn');
        click(button);
        const allJob=await waitForJob(api,id);
        assert(allJob.status==='done' && allJob.items.length===20,'The full download did not include all twenty files');
        assert(io.saved.map(file=>file.name).sort().join('|')===expectedNames(20),'Individual filenames must sort from 01.jpg to 20.jpg');

        io.requests.length=0;
        io.saved.length=0;
        api.setSettingsPartial({downloadZip:true,downloadFileNameTemplate:'{index}'});
        button.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,shiftKey:true}));
        const modal=picker();
        const inputs=[...(modal?.querySelectorAll('input')||[])];
        assert(inputs.length===20,'The picker did not show all twenty files');
        inputs.slice(0,10).forEach(input=>input.click());
        modal.querySelector('[data-media-confirm]').click();
        await sleep(0);
        const selectedJob=await waitForJob(api,id);
        assert(selectedJob!==allJob && selectedJob.status==='done' && selectedJob.items.length===10,'Only the ten selected files should download');
        const fetchedPaths=io.requests.map(url=>new URL(url).pathname).sort();
        const selectedPaths=media.slice(10).map(item=>new URL(item.media_url_https).pathname).sort();
        assert(fetchedPaths.join('|')===selectedPaths.join('|'),'The ZIP fetched the wrong media');
        assert(io.saved.length===1 && io.saved[0].name==='picker_410020.zip','The ZIP filename should still use its own template');
        const names=await zipEntryNames(io.saved[0].blob);
        assert(names.sort().join('|')===expectedNames(10),'ZIP entries must be numbered from 01.jpg to 10.jpg');
        return {individualFiles:20,selectedZipEntries:names.length};
      }finally{api.closeDownloadMediaPicker();clearJobs(api);io.restore();article.remove();}
    });

    await check('recorded posts confirm before hold/Shift-click selection and cancel without media work',async()=>{
      configure(api);const id='410008',media=[photo('recordedPhoto'),video('recordedVideo')];
      const article=makePost(api,id,media,false),originalConfirm=window.confirm;
      let answer=false,prompts=0,lookups=0;
      const io=transport(api,async()=>{lookups++;api.registerMedia(id,media);return true;});
      try{
        api.setSettingsPartial({trackDownloadedPosts:true,downloadedPostIds:[...(api.state.settings.downloadedPostIds||[]),id]});
        window.confirm=message=>{
          prompts++;
          assert(message==='该帖子内媒体文件曾下载过，是否继续下载？','The re-download prompt changed');
          assert(!picker() && lookups===0 && io.requests.length===0,'The prompt appeared after media work began');
          return answer;
        };
        const button=article.querySelector('.BetterX-dl-btn');
        point(button,'pointerdown');await sleep(540);point(button,'pointerup');click(button);
        assert(prompts===1 && !picker(),'A long hold did not confirm before selection');
        assert(lookups===0 && io.requests.length===0 && !api.downloadJobs.has(id),'Declining confirmation started media work');
        assert(!api.pendingDownloadSelections.has(id) && !api.pendingDownloadStarts.has(id),'Declining confirmation left a pending task');
        answer=true;
        button.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,detail:1,shiftKey:true}));
        await sleep(0);
        assert(prompts===2 && lookups===1 && picker(),'Accepting confirmation did not open the selector after lookup');
        await api.handleDownloadClick(article,{},id,{selectMedia:true});
        assert(prompts===2,'Repeated activation prompted while selection was open');
        picker().querySelector('[data-media-confirm]').click();
        const job=await waitForJob(api,id);
        assert(job.status==='done' && prompts===2 && io.requests.length===2,'Selection prompted again or lost its media');
        return {holdPromptFirst:true,shiftClickPromptFirst:true,cancelledLookups:0,confirmOncePerAttempt:true};
      }finally{
        window.confirm=originalConfirm;api.closeDownloadMediaPicker();clearJobs(api);io.restore();article.remove();
        api.setSettingsPartial({trackDownloadedPosts:false});
      }
    });

    await check('selection supports touch cancellation, focus trapping, Escape, backdrop and replacement',async()=>{
      configure(api);const io=transport(api),article=makePost(api,'410002',[photo('cancelA'),photo('cancelB')]);
      const other=makePost(api,'410003',[photo('other')]);
      try{
        const button=article.querySelector('.BetterX-dl-btn');button.focus();
        point(button,'pointerdown',{pointerType:'touch'});point(button,'pointermove',{pointerType:'touch',clientY:50});
        await sleep(540);point(button,'pointerup',{pointerType:'touch'});click(button);
        assert(!picker() && io.requests.length===0,'Scrolling the touch button started a download');
        point(button,'pointerdown',{pointerType:'touch'});await sleep(540);point(button,'pointerup',{pointerType:'touch'});click(button);
        assert(picker(),'A stationary touch hold did not open the selector');
        await api.handleDownloadClick(article,{},'410002',{selectMedia:true});
        assert(document.querySelectorAll('#BetterX-media-picker').length===1,'Repeated activation duplicated the selector');
        const first=picker().querySelector('button'),last=picker().querySelector('[data-media-confirm]');
        first.focus();document.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',shiftKey:true,bubbles:true,cancelable:true}));
        assert(document.activeElement===last,'Shift+Tab escaped the dialog');
        document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));await sleep(0);
        assert(!picker() && !api.pendingDownloadSelections.has('410002'),'Escape left the dialog or selection lock behind');
        assert(document.activeElement===button,'Closing the dialog did not restore focus');
        let pending=api.handleDownloadClick(article,{},'410002',{selectMedia:true});
        picker().click();await pending;assert(!picker(),'Backdrop click did not cancel');
        pending=api.handleDownloadClick(article,{},'410002',{selectMedia:true});
        const replacement=api.handleDownloadClick(other,{},'410003',{selectMedia:true});
        await pending;assert(picker() && !api.pendingDownloadSelections.has('410002'),'Replacing a picker stranded its previous request');
        picker().querySelector('[data-media-cancel]').click();await replacement;
        pending=api.handleDownloadClick(article,{},'410002',{selectMedia:true});
        api.setSettingsPartial({mediaDownload:false});await pending;
        assert(!picker() && io.requests.length===0 && api.pendingDownloadSelections.size===0,'Disabling downloads did not clean up selection');
        return {touchScrollCancelled:true,keyboardAndFocusVerified:true,downloadRequests:0};
      }finally{api.closeDownloadMediaPicker();clearJobs(api);io.restore();article.remove();other.remove();api.setSettingsPartial({mediaDownload:true});}
    });

    await check('on-demand lookup completes before selection and recycled DOM cannot change its target',async()=>{
      configure(api);let finishLookup,lookupCount=0;
      const io=transport(api,()=>{lookupCount++;return new Promise(resolve=>finishLookup=resolve);});
      const media=[photo('lookupPhoto'),video('lookupVideo')];
      const article=makePost(api,'410004',media,false);
      try{
        const pending=api.handleDownloadClick(article,{username:'@lookup'},'410004',{selectMedia:true});
        await api.handleDownloadClick(article,{},'410004',{selectMedia:true});
        assert(lookupCount===1 && !picker(),'Lookup was duplicated or selection opened too early');
        api.registerMedia('410004',media);finishLookup(true);await sleep(0);
        assert(picker()?.querySelectorAll('input').length===2,'Lookup results were absent from the selector');
        assert(io.requests.length===0,'Resolving media downloaded it before confirmation');
        // Keep the picker snapshot even if X reuses the article while it is open.
        article.querySelector('a[href*="/status/"]').href='/newauthor/status/419999';
        article.querySelector('[data-testid="tweetText"]').textContent='a different post';
        picker().querySelector('input').click();picker().querySelector('[data-media-confirm]').click();
        await pending;const job=await waitForJob(api,'410004');
        assert(job.status==='done' && job.username==='lookup' && job.postText==='picker original post','Selection lost its original post metadata');
        assert(io.requests.length===1 && io.requests[0].includes('lookupVideo'),'The selected video was not isolated');
        assert(io.saved.length===1 && io.saved[0].name==='video_1.mp4','Single selection did not save as an individual file');
        api.injectDownloadButtons(article);
        assert(article.querySelector('.BetterX-download-controls').dataset.statusId==='419999','Reused controls retain the old post ID');
        const late=makePost(api,'410005',[video('lateVideo')],false);
        const lateRequest=api.handleDownloadClick(late,{},'410005',{selectMedia:true});
        late.querySelector('a[href*="/status/"]').href='/another/status/418888';finishLookup(true);await lateRequest;
        assert(!picker() && !api.pendingDownloadSelections.has('410005'),'Lookup reused a different article as the old target');
        late.remove();
        return {lookupRequests:lookupCount,selectedVideoRequests:io.requests.length,metadataSnapshotVerified:true};
      }finally{api.closeDownloadMediaPicker();clearJobs(api);io.restore();article.remove();}
    });

    await check('nested post articles keep their own download controls instead of piling them into the outer action bar',async()=>{
      configure(api);
      api.setSettingsPartial({downloadFileNameTemplate:'{帖子ID}_{序号}'});
      const io=transport(api);
      // X 长文会把嵌入的帖子渲染成外层帖子里的 article；外层扫描不能认领内层帖子的控件。
      const outer=document.createElement('article');
      outer.innerHTML=`<div data-testid="User-Name"><a href="/longform"><span>Longform Author</span></a></div><div data-testid="twitterArticleReadView"><p>long-form body</p><article><div data-testid="User-Name"><a href="/embedded"><span>Embedded</span></a><a href="/embedded/status/420002"><time datetime="2026-11-24T00:00:00Z">embedded</time></a></div><div data-testid="tweetPhoto"></div><div role="group" data-inner-group></div></article></div><a href="/longform/status/420001"><time datetime="2026-11-25T00:00:00Z">outer</time></a><div role="group" data-outer-group></div>`;
      document.querySelector('main').appendChild(outer);
      const inner=outer.querySelector('article');
      inner.querySelector('[data-testid="tweetPhoto"]').innerHTML='<img src="https://pbs.twimg.com/media/embeddedPostMedia.jpg">';
      const own=article=>[...article.querySelectorAll('.BetterX-download-controls')].filter(control=>control.closest('article')===article);
      try{
        api.injectDownloadButtons(outer);
        assert(own(outer).length===0 && own(inner).length===1,'Only the embedded post has media');
        api.registerMedia('420001',[photo('outerPostMetadata')]);
        for(let pass=0;pass<5;pass++){api.injectDownloadButtons(inner);api.injectDownloadButtons(outer);api.injectDownloadButtons(document);}
        await sleep(400);
        const outerCount=outer.querySelectorAll('[data-outer-group] > .BetterX-download-controls').length;
        const innerCount=outer.querySelectorAll('[data-inner-group] > .BetterX-download-controls').length;
        assert(outerCount===1,`The outer action bar accumulated ${outerCount} download controls`);
        assert(innerCount===1,`The embedded post has ${innerCount} download controls`);
        assert(own(outer).length===1 && own(inner).length===1,'Each article must own exactly one control');
        assert(own(outer)[0].dataset.statusId==='420001' && own(inner)[0].dataset.statusId==='420002',
          'The controls must use their own article IDs');
        click(own(outer)[0].querySelector('.BetterX-dl-btn'));
        const job=await waitForJob(api,'420001');
        assert(job.postDate==='2026-11-25T00:00:00Z','An embedded timestamp leaked into the outer download');
        assert(job.username==='longform','The outer download used the embedded author');
        assert(io.requests.length===1 && io.requests[0].includes('outerPostMetadata'),
          'The outer download did not use its own registered media');
        assert(io.saved[0]?.name==='420001_1.jpg','The filename must use the outer post ID');
        click(own(inner)[0].querySelector('.BetterX-dl-btn'));
        const innerJob=await waitForJob(api,'420002');
        assert(innerJob.username==='embedded' && io.requests.length===2 && io.requests[1].includes('embeddedPostMedia'),
          'The embedded download must still fetch its own DOM media');
        outer.querySelector('a[href="/longform/status/420001"]').remove();
        api.injectDownloadButtons(outer);
        assert(own(outer).length===0 && own(inner).length===1,'The outer article must not fall back to the embedded ID');
        return {outerCount,innerCount,downloadIdentityVerified:true};
      }finally{clearJobs(api);io.restore();outer.remove();}
    });

    // 新版时间线和书签的引用卡片只有外框提供 data-href，内层不一定有时间链接。
    const embed = (parent, id, body) => {
      const frame = document.createElement('div');
      frame.dataset.slot = 'embedded-tweet-frame';
      frame.setAttribute('role', 'link');
      frame.dataset.href = '/quoted/status/' + id;
      frame.innerHTML = '<a aria-hidden="true" href="' + frame.dataset.href + '"></a><article>' + body + '</article>';
      parent.prepend(frame);
      return frame.querySelector('article');
    };
    const assertSingleDownload = post => {
      const buttons = post.querySelectorAll('.BetterX-dl-btn');
      assert(buttons.length === 1 && buttons[0].closest('article') === post
        && buttons[0].closest('[role="group"]') === post.querySelector(':scope > [role="group"]'),
        'Only the outer post action bar should host the download button');
      return buttons[0];
    };
    await check('timeline quotes share a single download, deduplicate across layers and allow touch selection', async () => {
      configure(api);
      const main = makePost(api, '781001', [photo('outerPhoto')]);
      const quote = embed(main, '781002', '<a data-engagement-action="media" href="/quoted/status/781002/photo/1">'
        + '<img src="https://pbs.twimg.com/media/innerPhoto?format=png&name=small"></a>'
        + '<span class="BetterX-download-controls floating"><button class="BetterX-dl-btn"></button></span>');
      const deep = embed(quote, '781003', '<video preload="none" src="blob:https://x.com/placeholder"></video>');
      const bottom = embed(deep, '781004', '<video poster="https://pbs.twimg.com/tweet_video_thumb/innerGif.jpg"></video>');
      const lookups = [];
      const io = transport(api, async id => {
        lookups.push(id);
        if (id !== '781003') return false;
        api.registerMedia(id, [video('deepVideo')]);
        return true;
      });
      try {
        api.registerMedia('781004', [video('innerGif', true), photo('outerPhoto')]);
        for (const scope of [main, bottom, quote, deep, main]) api.injectDownloadButtons(scope, false);
        const button = assertSingleDownload(main);
        assert(!lookups.length && !io.requests.length, 'Rendering a quote triggered network work');
        point(button, 'pointerdown', { pointerType:'touch' });
        await sleep(560);
        point(button, 'pointerup', { pointerType:'touch' });
        click(button);
        const inputs = [...picker().querySelectorAll('input')];
        assert(inputs.length === 4 && !io.requests.length, 'A hold must show four distinct media before download');
        assert(lookups.join() === '781003', 'The video lookup must use the deep quote ID');
        const previews = [...picker().querySelectorAll('img')].map(img => img.src);
        assert(previews.length === 4 && previews[0].includes('outerPhoto') && previews[1].includes('innerPhoto')
          && previews[2].includes('deepVideo') && previews[3].includes('innerGif'), 'Quote previews must follow source order');
        inputs[0].click();
        inputs[3].click();
        picker().querySelector('[data-media-confirm]').click();
        const chosen = await waitForJob(api, '781001');
        assert(chosen.status === 'done' && io.requests.length === 2 && io.requests.some(url => url.includes('innerPhoto'))
          && io.requests.some(url => url.includes('deepVideo')), 'The selection did not isolate the two quoted items');
        assert(io.saved[0].name === 'picker_781001.zip', 'The combined download must belong to the outer post');
        clearJobs(api);
        io.requests.length = 0;
        io.saved.length = 0;
        click(button);
        const job = await waitForJob(api, '781001');
        assert(job.status === 'done' && job.items.length === 4 && new Set(io.requests).size === 4,
          'Short click must collect all four media exactly once');
        assert((await zipEntryNames(io.saved[0].blob)).length === 4 && lookups.length === 1,
          'ZIP must include every layer and reuse the registered video');
      } finally {
        api.closeDownloadMediaPicker(); clearJobs(api); io.restore(); main.remove();
      }
    });

    await check('bookmarks with only embedded media refresh on late data, removal and row reuse', async () => {
      configure(api);
      const previousUrl = location.href;
      const previousState = history.state;
      history.replaceState(null, '', '/i/history');
      const outer = makePost(api, '782001', []);
      const middle = embed(outer, '782002', '<div lang="zh">Text only</div>');
      const inner = embed(middle, '782003', '');
      const io = transport(api);
      try {
        api.injectDownloadButtons(outer);
        assert(!outer.querySelector('.BetterX-dl-btn'), 'A text-only quote must not add a control');
        api.registerMedia('782003', [photo('lateDeepPhoto')]);
        const button = assertSingleDownload(outer);
        click(button);
        assert((await waitForJob(api, '782001')).status === 'done' && io.requests.length === 1
          && io.requests[0].includes('lateDeepPhoto'), 'Late quote media must download from the parent');
        clearJobs(api);
        api.startObserver();
        inner.parentElement.remove();
        await sleep(250);
        assert(!outer.querySelector('.BetterX-dl-btn'), 'Removing the last quoted media left a stray button');
        const replacement = embed(middle, '782004', '<img src="https://pbs.twimg.com/media/newQuote.jpg">');
        await sleep(250);
        assertSingleDownload(outer);
        replacement.parentElement.dataset.href = '/other/status/782005';
        replacement.replaceChildren();
        await sleep(250);
        assert(!outer.querySelector('.BetterX-dl-btn'), 'The recycled frame retained stale media');
      } finally {
        api.state.observer?.disconnect(); api.state.observerCleanup?.(); api.state.viewObserver?.disconnect();
        clearJobs(api); io.restore(); outer.remove(); history.replaceState(previousState, '', previousUrl);
      }
    });

    await check('changing a quoted post during a pending lookup cancels the original request', async () => {
      configure(api);
      const outer = makePost(api, '783001', [photo('initial')]);
      const quote = embed(outer, '783002', '<video preload="none" src="blob:https://x.com/lookup"></video>');
      let complete;
      const io = transport(api, () => new Promise(resolve => { complete = resolve; }));
      try {
        api.injectDownloadButtons(quote);
        const pending = api.handleDownloadClick(outer, {}, '783001', { selectMedia:true });
        assertSingleDownload(outer);
        quote.parentElement.dataset.href = '/replacement/status/783003';
        complete(true);
        await pending;
        assert(!picker() && !io.requests.length && !api.pendingDownloadStarts.size && !api.pendingDownloadSelections.size,
          'The previous quote lookup contaminated a recycled card');
      } finally { api.closeDownloadMediaPicker(); clearJobs(api); io.restore(); outer.remove(); }
    });

    await check('download controls keep one working button after row and child replacements',async()=>{
      configure(api);
      const article=makePost(api,'420003',[photo('clonedRow')]);
      const row=article.querySelector('[role="group"]');
      const control=row.querySelector('.BetterX-download-controls');
      const button=control.querySelector('.BetterX-dl-btn');
      const icon=button.firstChild;
      try{
        assert(icon?.matches?.('svg.BetterX-download-arrow') && icon.getAttribute('fill')==='currentColor' && button.getAttribute('aria-label'),
          'The idle download button needs the original arrow and an accessible name');
        assert(api.state.downloadPillEl.querySelector('.BetterX-download-pill-icon > svg.BetterX-download-arrow'),
          'The download task indicator should use the original arrow');
        row.prepend(control.cloneNode(true));
        api.injectDownloadButtons(article);
        api.refreshDownloadUi();
        assert(row.querySelectorAll('.BetterX-download-controls').length===1 && row.contains(control),'A rescan must keep the bound control and remove its copy');
        assert(button.firstChild===icon,'Refreshing the idle control replaced the arrow');

        api.startObserver();
        const replacement=row.cloneNode(true);
        const copy=replacement.querySelector('.BetterX-download-controls');
        row.replaceWith(replacement);
        for(let attempt=0;copy.isConnected && attempt<100;attempt++) await sleep(20);
        assert(replacement.querySelectorAll('.BetterX-download-controls').length===1,'The replacement row should contain one control');
        replacement.querySelector('.BetterX-dl-btn').dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,shiftKey:true}));
        assert(picker(),'Shift+click on the replacement button should open the media picker');
        api.closeDownloadMediaPicker();

        const buttonAfterRow=replacement.querySelector('.BetterX-dl-btn');
        const copiedButton=buttonAfterRow.cloneNode(true);
        buttonAfterRow.replaceWith(copiedButton);
        for(let attempt=0;copiedButton.isConnected && attempt<100;attempt++) await sleep(20);
        const repairedButton=replacement.querySelector('.BetterX-dl-btn');
        assert(repairedButton && repairedButton!==copiedButton,'The observer should replace an unbound button inside the original controls');
        repairedButton.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,shiftKey:true}));
        assert(picker(),'Shift+click should work after only the button was replaced');
        api.closeDownloadMediaPicker();

        const cancel=replacement.querySelector('.BetterX-dl-cancel');
        const copiedCancel=cancel.cloneNode(true);
        cancel.replaceWith(copiedCancel);
        for(let attempt=0;copiedCancel.isConnected && attempt<100;attempt++) await sleep(20);
        assert(replacement.querySelector('.BetterX-dl-cancel')!==copiedCancel
          && replacement.querySelectorAll('.BetterX-download-controls').length===1,
          'A replaced cancel button should also rebuild a single bound control');
      }finally{
        api.state.observer?.disconnect();api.state.observerCleanup?.();api.state.viewObserver?.disconnect();
        api.closeDownloadMediaPicker();article.remove();
      }
    });

    await check('download controls stay in the action bar when the video player adds its progress group',async()=>{
      configure(api);
      // X 新版播放器悬停时会在操作栏之前插入 role="group" 的进度条，按钮不能被塞进进度条。
      const progress=()=>{const group=document.createElement('div');group.setAttribute('role','group');group.setAttribute('aria-label','进度拖动条');group.innerHTML='<div role="slider" aria-label="进度拖动条" tabindex="0"></div>';return group;};
      const article=document.createElement('article');
      article.innerHTML=`<div data-testid="User-Name"><a href="/player"><span>Player</span></a><a href="/player/status/420010"><time datetime="2026-11-26T00:00:00Z">now</time></a></div><div data-player><video poster="https://pbs.twimg.com/ext_tw_video_thumb/420010/pu/img/preview.jpg"></video></div><div role="group" data-action-bar><button data-testid="reply"></button><button data-testid="like"></button></div>`;
      const guest=document.createElement('article');
      guest.innerHTML=`<div data-testid="User-Name"><a href="/guest"><span>Guest</span></a><a href="/guest/status/420011"><time datetime="2026-11-26T00:00:00Z">now</time></a></div><div data-player></div><div role="group" data-action-bar><div><div data-engagement-action="reply"></div></div><div><div data-engagement-action="like"></div></div></div>`;
      guest.querySelector('[data-player]').append(progress(),Object.assign(document.createElement('video'),{poster:'https://pbs.twimg.com/ext_tw_video_thumb/420011/pu/img/preview.jpg'}));
      const rolelessGuest=document.createElement('article');
      rolelessGuest.innerHTML='<a href="/guest/status/420012">Guest media</a><div data-testid="tweetPhoto"></div>'
        + '<div data-testid="videoPlayer"><div role="group" data-video-buttons><button aria-label="Mute"></button></div></div>'
        + '<div data-roleless-actions><button data-engagement-action="reply"></button>'
        + '<button data-engagement-action="retweet"></button><button data-engagement-action="like"></button>'
        + '<div data-share><button data-engagement-action="share"></button></div></div>';
      const nestedHost=document.createElement('article');
      nestedHost.innerHTML='<a href="/outer/status/420013"><time>Outer</time></a><div data-testid="tweetPhoto"></div>'
        + '<div role="group" data-legacy-actions><button aria-label="Reply"></button></div>'
        + '<div role="group" data-embedded-wrapper><article><div role="group"><button data-testid="like"></button></div></article></div>';
      document.querySelector('main').append(article,guest,rolelessGuest,nestedHost);
      const where=post=>{const controls=post.querySelectorAll('.BetterX-download-controls');return {count:controls.length,inActionBar:controls[0]?.parentElement===post.querySelector('[data-action-bar]')};};
      try{
        api.injectDownloadButtons(article);api.injectDownloadButtons(guest);
        article.querySelector('[data-player]').prepend(progress());
        api.injectDownloadButtons(article);api.injectDownloadButtons(guest);
        await sleep(200);
        const loggedIn=where(article),loggedOut=where(guest);
        assert(loggedIn.count===1 && loggedIn.inActionBar,'A progress group added after injection captured the download control');
        assert(loggedOut.count===1 && loggedOut.inActionBar,'A progress group before the guest action bar captured the download control');
        assert(!document.querySelector('[aria-label="进度拖动条"] .BetterX-download-controls'),'The progress scrubber must never host download controls');
        api.injectDownloadButtons(rolelessGuest);
        api.injectDownloadButtons(nestedHost);
        const guestControl=rolelessGuest.querySelector('.BetterX-download-controls');
        assert(guestControl?.parentElement===rolelessGuest.querySelector('[data-roleless-actions]')
          && guestControl.nextElementSibling?.hasAttribute('data-share'),'The roleless guest controls must precede generic groups');
        assert(nestedHost.querySelector('.BetterX-download-controls')?.parentElement===nestedHost.querySelector('[data-legacy-actions]'),
          'The embedded post must not lend its action markers to the outer article');
        return {loggedIn,loggedOut,rolelessGuest:true,nestedActionOwnership:true};
      }finally{article.remove();guest.remove();rolelessGuest.remove();nestedHost.remove();}
    });

    await check('Grok action bars keep icon actions compact and give counts more room', async () => {
      configure(api);
      const mediaPost = makePost(api, '420014', [photo('grokSpacing')]);
      const textPost = makePost(api, '420015', []);
      const posts = [mediaPost, textPost];
      const icon = '<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><rect x="2" y="2" width="14" height="14"/></svg>';
      const rows = posts.map((post, index) => {
        const row = post.querySelector('[role="group"]');
        row.style.cssText = 'display:flex;align-items:center;justify-content:flex-start;width:100%';
        row.insertAdjacentHTML('afterbegin',
          '<div style="flex:1 1 0"><button data-testid="reply">' + icon + '118</button></div>'
          + '<div style="flex:1 1 0"><button data-testid="retweet">' + icon + '482</button></div>'
          + '<div style="flex:1 1 0"><button data-testid="like">' + icon + '7,641</button></div>'
          + '<div style="margin-inline-start:8px"><div><button aria-label="Grok 操作"><div><div><div>' + icon + '</div></div></div></button></div></div>'
          + '<div style="margin-inline-start:8px"><button data-testid="bookmark">' + icon + '</button></div>'
          + '<div style="display:inline-grid"><div><button aria-label="分享帖子">' + icon + '</button></div></div>');
        const natives = [...row.querySelectorAll('button:not(.BetterX-dl-btn, .BetterX-dl-cancel)')];
        for (const [i, button] of natives.entries()) {
          button.style.cssText = 'box-sizing:border-box;padding:0;min-height:34px;width:' + [48, 48, 58, 34, 34, 34][i] + 'px';
          if (i === 3) button.style.lineHeight = '42px';
          else {
            button.style.display = 'flex';
            button.style.alignItems = 'center';
            button.style.justifyContent = 'center';
          }
        }
        row.__reactFiber$views = { memoizedProps: { tweet: { id_str: String(420014 + index), views: { count: '1819000' } } } };
        return row;
      });
      const mediaRow = rows[0];
      const controls = mediaRow.querySelector('.BetterX-download-controls');
      const grok = mediaRow.querySelector('[aria-label="Grok 操作"]');
      const grokSlot = grok.parentElement.parentElement;
      const bookmark = mediaRow.querySelector('[data-testid="bookmark"]');
      let grokClicks = 0;
      grok.addEventListener('click', () => grokClicks++);
      const centerX = box => (box.left + box.right) / 2;
      const centerY = box => (box.top + box.bottom) / 2;
      const across = values => Math.max(...values) - Math.min(...values);
      const assertAligned = row => {
        const symbols = [...row.querySelectorAll('button:not(.BetterX-dl-btn, .BetterX-dl-cancel) svg')];
        assert(across(symbols.map(icon => centerY(icon.getBoundingClientRect()))) < 1.5, 'Grok should share the native icon baseline');
      };
      const assertSpacing = row => {
        const children = [...row.children];
        const firstIcon = children.findIndex(element => element.querySelector('[aria-label="Grok 操作"]'));
        const counted = children.slice(0, firstIcon);
        const compact = children.slice(firstIcon).map(element => element.getBoundingClientRect());
        assert(counted.every(element => element.getBoundingClientRect().width > 75),
          'Counted actions should receive the spare room, including the view counter');
        assert(compact.every(slot => slot.width >= 34 && slot.width <= 40),
          'Icon-only actions should have compact slots');
        const gaps = compact.slice(1).map((slot, index) => slot.left - compact[index].right);
        assert(gaps.every(gap => gap >= 4 && gap <= 10), 'Trailing icons should form a compact group');
        assert([...row.querySelectorAll('button[aria-label], button[data-testid]')].filter(button => !button.closest('.BetterX-download-controls'))
          .every(button => {
            const slot = [...row.children].find(element => element.contains(button));
            return Math.abs(centerX(button.getBoundingClientRect()) - centerX(slot.getBoundingClientRect())) < 1.5;
          }), 'Native buttons must be centered in their slots');
      };
      try {
        assert(controls && !textPost.querySelector('.BetterX-download-controls'), 'The fixtures should cover both media and text-only posts');
        for (const post of posts) post.style.width = '720px';
        for (const enabled of [false, true]) {
          api.setSettingsPartial({ postViewCountsEnabled: enabled });
          for (const row of rows) {
            assert(Boolean(row.querySelector('.BetterX-post-view-count')) === enabled, 'Expected the setting to control the view counter');
            assertSpacing(row);
            assertAligned(row);
          }
        }

        const nativeCount = document.createElement('div');
        nativeCount.innerHTML = '<a href="/picker/status/420014/analytics" style="display:inline-block;width:65px">181.9万</a>';
        grokSlot.before(nativeCount);
        api.setSettingsPartial({ postViewCountsEnabled: false });
        assertSpacing(mediaRow);
        nativeCount.remove();
        api.setSettingsPartial({ postViewCountsEnabled: true });

        for (const post of posts) post.style.width = '390px';
        for (const row of rows) {
          assertAligned(row);
          assert(across([...row.children].map(element => centerY(element.getBoundingClientRect()))) < 1.5,
            'An idle toolbar must fit in one line at typical mobile widths');
        }

        mediaPost.style.width = '278px';
        api.downloadJobs.set('420014', {
          id:'420014', statusId:'420014', status:'downloading', items:[{}],
          itemProgress:[{loaded:40,total:100,totalKnown:true,status:'downloading'}], createdAt:Date.now(),
        });
        api.refreshDownloadUi();
        const cancel = controls.querySelector('.BetterX-dl-cancel');
        const download = controls.querySelector('.BetterX-dl-btn');
        const bounds = mediaRow.getBoundingClientRect();
        const visible = [...mediaRow.querySelectorAll('button')].filter(button => !button.hidden);
        assert(visible.every(button => {
          const rect = button.getBoundingClientRect();
          return rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1;
        }), 'Controls must not overflow a narrow toolbar');
        assert(!cancel.hidden && cancel.getBoundingClientRect().width >= 24
          && download.getBoundingClientRect().top > grok.getBoundingClientRect().top, 'Downloading and cancel controls must wrap and remain usable');
        click(grok);
        assert(grokClicks === 1 && mediaRow.contains(bookmark), 'Spacing must preserve the native actions');

        clearJobs(api);
        grokSlot.remove();
        assert(getComputedStyle(mediaRow).flexWrap === 'nowrap',
          'Removing Grok should restore the native layout');
        bookmark.parentElement.before(grokSlot);
        api.setSettingsPartial({ mediaDownload: false });
        assert(!controls.isConnected, 'Disabling downloads should remove the download action');
        mediaPost.style.width = '720px';
        assertSpacing(mediaRow);
        assertAligned(mediaRow);
      } finally {
        clearJobs(api);
        posts.forEach(post => post.remove());
        api.setSettingsPartial({ mediaDownload: true, postViewCountsEnabled: false });
      }
    });

    await check('mobile engagement counters and grouped icons fit the post and reserve height for active downloads', async () => {
      configure(api);
      const post = makePost(api, '420091', [photo('compactActions')]);
      const row = post.querySelector('[role="group"]');
      const column = document.createElement('div');
      row.classList.add('h-5');
      column.style.containerType = 'inline-size';
      column.style.paddingBlock = '12px';
      row.before(column);
      column.append(row);
      row.style.cssText = 'display:flex;align-items:center;height:20px;min-height:20px;width:calc(100% + 16px);margin-inline:-8px';
      const next = document.createElement('div');
      next.textContent = 'Next post';
      column.after(next);
      const icon = '<svg width="18.75" height="18.75" aria-hidden="true"></svg>';
      const button = (attributes, count = '') => {
        const text = count ? '<span class="tabular-nums" style="font-size:13px;padding-inline-start:4px">' + count + '</span>' : '';
        const sizing = count ? 'padding-inline:10px' : 'width:36px';
        return '<button style="display:flex;padding:0;border:none" ' + attributes + '><span class="x-engagement-pill h-9" '
          + 'style="display:flex;align-items:center;height:36px;' + sizing + '">' + icon + text + '</span></button>';
      };
      const action = (name, count) => '<div data-engagement-action="' + name + '">' + button('', count) + '</div>';
      row.insertAdjacentHTML('afterbegin', action('reply', '337') + action('retweet', '1128') + action('like', '3255')
        + '<div style="display:flex;flex-shrink:0">' + button('aria-label="解释这个帖子"')
        + '<div><span data-engagement-action="bookmark">' + button('aria-label="书签"') + '</span></div>'
        + button('data-engagement-action="share"') + '</div>');
      row.__reactFiber$views = { memoizedProps: { tweet: { id_str: '420091', views: { count: '1280000' } } } };
      const verify = (width, expectedActions, singleLine) => {
        column.style.width = width + 'px';
        const bounds = row.getBoundingClientRect();
        const actions = [...row.querySelectorAll('button, .BetterX-post-view-count')].filter(node => !node.hidden);
        const boxes = actions.map(node => node.getBoundingClientRect());
        assert(boxes.length === expectedActions, 'Unexpected mobile action count: ' + boxes.length);
        assert(boxes.every(box => box.width >= 24 && box.left >= bounds.left - 1
          && box.right <= bounds.right + 1 && box.top >= bounds.top - 1 && box.bottom <= next.getBoundingClientRect().top + 1),
          'An action overflows the mobile toolbar or the next post at ' + width + 'px');
        if (singleLine) assert(bounds.height <= 37 && column.offsetHeight === 44,
          'Idle actions should fit the original single-line height at ' + width + 'px');
        for (let i = 0; i < boxes.length; i++) {
          const box = boxes[i];
          assert(boxes.slice(i + 1).every(other => other.top >= box.bottom || other.bottom <= box.top
            || other.left >= box.right - 0.5 || other.right <= box.left + 0.5), 'Mobile touch targets overlap');
        }
        return bounds.height;
      };
      try {
        api.setSettingsPartial({ postViewCountsEnabled: true });
        api.scanArticles(post);
        verify(295, 8, true);
        verify(310, 8, true);
        api.downloadJobs.set('420091', {
          id: '420091', statusId: '420091', status: 'downloading', items: [{}],
          itemProgress: [{ loaded: 42, total: 100, totalKnown: true, status: 'downloading' }], createdAt: Date.now(),
        });
        api.refreshDownloadUi();
        assert(!row.querySelector('.BetterX-dl-cancel').hidden && verify(240, 9, false) >= 68,
          'Wrapped progress and cancel controls need their own space');
        clearJobs(api);
        row.querySelector('[aria-label="解释这个帖子"]').remove();
        verify(295, 7, true);
      } finally {
        clearJobs(api);
        post.remove();
        api.setSettingsPartial({ postViewCountsEnabled: false });
      }
    });

    await check('inline quote players recover blob videos with generic covers without borrowing unrelated media', async () => {
      configure(api);
      api.setSettingsPartial({ downloadZip: false });
      const posts = [];
      const cover = 'https://pbs.twimg.com/media/quoted_cover.jpg';
      const makeQuote = (id, poster) => {
        const article = makePost(api, id, []);
        const card = document.createElement('div');
        card.setAttribute('role', 'link');
        card.innerHTML = '<div data-testid="User-Name"><span>Quoted author</span><time>now</time></div>'
          + '<div data-testid="tweetText">Quote text</div><div data-testid="tweetPhoto"><div data-testid="videoPlayer">'
          + '<div data-testid="videoComponent"><video src="blob:https://x.com/fixture"></video></div></div></div>';
        card.querySelector('video').setAttribute('poster', poster);
        article.append(card);
        api.injectDownloadButtons(article);
        assert(article.querySelector('.BetterX-dl-btn'), 'A quote player should make the download button available');
        posts.push(article);
        return article;
      };
      const tweet = (id, media) => ({ rest_id: id, legacy: { id_str: id, extended_entities: { media } } });
      const quoted = video('differentThumb');
      const outside = video('unrelatedQuote');
      const link = (id, result) => ({ ...tweet(id, []), quoted_status_result: { result } });
      const lookup = [];
      const io = transport(api, async (id, lookupQuote) => {
        lookup.push([id, lookupQuote]);
        const results = {
          '742001': link('742001', tweet('742011', [{ ...video('matchesCover'), media_url_https: cover }])),
          '742002': link('742002', tweet('742012', [])),
          '742012': tweet('742012', [quoted]),
          '742003': tweet('742003', []),
        };
        return api.extractMediaFromTweetDetail(
          { data: { result: results[id], other: tweet('742099', [outside]) } }, id, lookupQuote
        );
      });
      try {
        const matching = makeQuote('742001', cover + '?name=small');
        await api.handleDownloadClick(matching, {}, '742001');
        assert((await waitForJob(api, '742001')).status === 'done', 'The generic poster did not restore its own video');
        assert(io.requests.length === 1 && io.requests[0].includes('matchesCover.mp4'), 'The cover was saved in place of the MP4');

        const different = makeQuote('742002', 'https://pbs.twimg.com/media/other_cover.jpg');
        api.registerMedia('742002', [video('outerOwnVideo')]);
        await api.handleDownloadClick(different, {}, '742002');
        const job = await waitForJob(api, '742002');
        assert(job.items.length === 2 && io.requests.some(url => url.includes('differentThumb.mp4')),
          'The quote reference must resolve even if the outer post already has a video and the quote has a different cover');
        assert(lookup.some(([id, quote]) => id === '742002' && quote) && lookup.some(([id]) => id === '742012'),
          'A response containing only the quote reference must try the original post');

        const unknown = makeQuote('742003', 'https://pbs.twimg.com/media/unmatched_cover.jpg');
        const sharedCover = unknown.querySelector('video').poster;
        api.registerMedia('742016', [{ ...video('firstSharedCover'), media_url_https: sharedCover }]);
        api.registerMedia('742017', [{ ...video('secondSharedCover'), media_url_https: sharedCover }]);
        await api.handleDownloadClick(unknown, {}, '742003');
        assert(!api.downloadJobs.has('742003') && !io.requests.some(url => /unrelatedQuote|SharedCover/.test(url)),
          'Unrelated results and shared covers must not attach a video to the wrong quote');
      } finally {
        clearJobs(api);
        io.restore();
        posts.forEach(article => article.remove());
      }
    });

    await check('ZIP preserves PNG format, unique long filenames and the best video variant', async () => {
      configure(api);
      api.setSettingsPartial({ downloadFileNameTemplate: 'a'.repeat(160) });
      const id = '741005';
      const png = 'https://pbs.twimg.com/media/ArchivePNG?format=png&name=small';
      const base = 'https://video.twimg.com/ext_tw_video/777/pu/vid/';
      const low = base + '320x180/a.mp4', high = base + '1280x720/b.mp4';
      const article = makePost(api, id, []);
      article.insertAdjacentHTML('beforeend', `<img src="${png}"><img src="${png.replace('ArchivePNG','SecondPNG')}"><video preload="none" src="${low}"></video>`);
      api.registerMedia(id, [{ type: 'video', video_info: { variants: [
        { content_type: 'video/mp4', bitrate: 900, url: high }, { content_type: 'video/mp4', bitrate: 100, url: low },
      ] } }]);
      const io = transport(api);
      try {
        await api.handleDownloadClick(article, {}, id);
        const job = await waitForJob(api, id);
        assert(job.status === 'done' && job.items.length === 3, 'Video variants were not merged');
        assert(io.requests.includes(high) && !io.requests.includes(low), 'Incorrect video quality');
        assert(io.requests.includes(png.replace('small','orig')), 'PNG format changed');
        const names = await zipEntryNames(io.saved[0].blob);
        assert(new Set(names).size === 3 && names.some(n => n.endsWith('_1.png'))
          && names.some(n => n.endsWith('_2.png')), 'Archive filenames lost their indices or original format');
      } finally { clearJobs(api); io.restore(); article.remove(); }
    });
    await check('inline video and lazy player placeholders get a download button before media lookup',async()=>{
      configure(api);api.setSettingsPartial({downloadZip:false});
      const inline=makePost(api,'420101',[]);
      const delayed=makePost(api,'420102',[]);
      const thumbnail=makePost(api,'420103',[]);
      const hls=makePost(api,'420104',[]);
      const direct=video('inlineDirect').video_info.variants[0].url;
      inline.insertAdjacentHTML('beforeend',`<video playsinline controls preload="none" src="${direct}"></video>`);
      delayed.insertAdjacentHTML('beforeend','<button data-testid="playButton">Play</button>');
      thumbnail.insertAdjacentHTML('beforeend',`<img src="${video('lazyThumb').media_url_https}">`);
      hls.insertAdjacentHTML('beforeend','<video playsinline preload="none" src="https://video.twimg.com/ext_tw_video/420104/pu/pl/playlist.m3u8"></video>');
      const lookups=[];
      const io=transport(api,async id=>{
        lookups.push(id);
        if(id!=='420104')return false;
        api.registerMedia(id,[video('hlsFallback')]);
        return true;
      });
      try{
        for(const article of [inline,delayed,thumbnail,hls]){
          api.injectDownloadButtons(article);
          assert(article.querySelector('[role="group"] .BetterX-dl-btn'),'A video hint did not place a button in the post actions');
        }
        assert(!lookups.length,'Rendering controls must not request video details');
        click(inline.querySelector('.BetterX-dl-btn'));
        assert((await waitForJob(api,'420101')).status==='done' && io.requests[0]===direct,'Inline MP4 could not download');
        click(hls.querySelector('.BetterX-dl-btn'));
        assert((await waitForJob(api,'420104')).status==='done','HLS post did not use its MP4 lookup');
        assert(io.requests.length===2 && io.requests[1].includes('hlsFallback.mp4'),'A playlist must not be saved as an MP4');
        return {inlineMp4:true,lazyPlayer:true,thumbnail:true,hlsUsesMp4:true};
      }finally{clearJobs(api);io.restore();[inline,delayed,thumbnail,hls].forEach(article=>article.remove());}
    });

    await check('media arriving after the first scan refreshes only the relevant posts',async()=>{
      configure(api);
      const previousSettings=api.state.settings;
      api.state.settings={...previousSettings,hideAds:false,authorLinksEnabled:false,
        skipSources:['home','for_you','following','profile','thread','search','bookmarks','likes','notifications','list','page']};
      const thumbnail=makePost(api,'420111',[]);
      const registry=makePost(api,'420112',[]);
      const samePost=makePost(api,'420112',[]);
      const recycled=makePost(api,'420113',[]);
      const unrelated=makePost(api,'420114',[]);
      const removed=makePost(api,'420115',[]);
      const placeholder=makePost(api,'420116',[]);
      thumbnail.append(document.createElement('img'));
      placeholder.append(document.createElement('button'));
      const button=article=>article.querySelector('.BetterX-dl-btn');
      const until=async(element, message)=>{
        for(let attempt=0;!button(element) && attempt<50;attempt++)await sleep(20);
        assert(button(element),message);
      };
      const articles=[thumbnail,registry,samePost,recycled,unrelated,removed,placeholder];
      try{
        assert(articles.every(article=>!button(article)),'A text-only post should not start with a download button');
        api.startObserver();
        thumbnail.querySelector('img').src=video('lateSrc').media_url_https;
        placeholder.lastElementChild.dataset.testid='playButton';
        await until(thumbnail,'Changing an existing image src did not expose the video download');
        await until(placeholder,'Adding the play marker to an existing element did not expose the video download');
        assert(!api.state.posts.some(post=>post.id==='420112'),'The registry case must work outside the post archive');
        api.registerMedia('420112',[video('lateRegistry')]);
        assert(button(registry) && button(samePost),'Both connected instances awaiting the same ID need a button');

        recycled.querySelector('a[href*="/status/"]').href='/picker/status/420117';
        api.registerMedia('420113',[video('oldIdentity')]);
        assert(!button(recycled),'A response for the old ID added a control to a recycled post');
        api.registerMedia('420117',[video('newIdentity')]);
        assert(button(recycled)?.closest('.BetterX-download-controls').dataset.statusId==='420117','The recycled post did not use the new ID');

        removed.remove();
        await sleep(0);
        api.registerMedia('420115',[video('detached')]);
        assert(!button(removed) && !button(unrelated),'Unrelated and detached posts should stay untouched');
        return {attributeRefresh:true,registryCopies:2,recycledIdVerified:true};
      }finally{
        articles.forEach(article=>article.remove());
        await sleep(0);
        api.state.observer?.disconnect();api.state.observerCleanup?.();api.state.viewObserver?.disconnect();
        api.state.settings=previousSettings;
      }
    });

    window.__prepareNativeDownloadTest = mobile => {
      configure(api);api.setSettingsPartial({silentDownload:false});api.togglePanel(false);api.repositionBadge();
      const id=mobile?'410007':'410006',io=transport(api),article=makePost(api,id,mobile ? [photo('pickA')] : mixed());
      if (mobile) {
        const quote = embed(article, '410071', '<a href="/quoted/status/410071/photo/1"><img src="https://pbs.twimg.com/media/pickB.jpg"></a>');
        const nested = embed(quote, '410072', '');
        nested.parentElement.removeAttribute('data-href');
        api.registerMedia('410072', [video('pickGif', true), video('pickVideo')]);
        api.injectDownloadButtons(nested, false);
        assertSingleDownload(article);
      }
      article.style.cssText='position:fixed;top:20px;left:14px;width:350px;z-index:1000;background:#808080;padding:10px';
      article.querySelectorAll('img,video').forEach(element=>element.style.display='none');
      const button=article.querySelector('.BetterX-dl-btn'),rect=button.getBoundingClientRect();
      const events=[];
      const log=event=>events.push({type:event.type,target:event.target.id||event.target.className,detail:event.detail});
      const eventTypes=['pointerdown','pointerup','pointercancel','lostpointercapture','click','contextmenu'];
      eventTypes.forEach(type=>document.addEventListener(type,log,true));
      window.__nativeDownload={...io,
        events,
        targetPoint(selector){const rect=picker().querySelector(selector).getBoundingClientRect();return {x:rect.left+rect.width/2,y:rect.top+rect.height/2};},
        checkMobileLayout(){
          const modal=picker(),rect=modal.querySelector('[role="dialog"]').getBoundingClientRect();
          const columns=getComputedStyle(modal.querySelector('.BetterX-media-picker-grid')).gridTemplateColumns.split(' ').length;
          return columns===2 && modal.querySelectorAll('input').length===4 && rect.left>=0
            && rect.right<=document.documentElement.clientWidth && rect.bottom<=visualViewport.height && io.requests.length===0;
        },
        async verify(expected){const job=await waitForJob(api,id);return job.status==='done'&&job.items.length===expected&&io.requests.length===expected&&io.saved.length===1;},
        cleanup(){eventTypes.forEach(type=>document.removeEventListener(type,log,true));api.closeDownloadMediaPicker();clearJobs(api);io.restore();article.remove();},
      };
      return {x:rect.left+rect.width/2,y:rect.top+rect.height/2};
    };
  };
})();
