(() => {
  const $=id=>document.getElementById(id);
  const dialog=$('tutor'), feed=$('tutorAnswer'), field=$('tutorInput'), online=$('tutorSearch');
  const app=()=>window.PIANO_APP, guide=window.PianoGuide;
  const initial=['今天练什么？','C 大调指法','D 大调 vi 级第二转位','三连音怎么练？','双手配合','低音谱号第 2 间'];
  const activeSearches=new Set();
  let previous, finishText, stopSound, lastTopic, linked=false;
  function element(tag,cls='',text='') {
    const e=document.createElement(tag);
    e.className=cls;e.textContent=text;
    return e;
  }
  function button(label,fn,cls='') {
    const e=element('button',cls,label);
    e.type='button';e.onclick=fn;
    return e;
  }
  function link(title,href) {
    const a=element('a','',title+' ↗');
    a.href=href;a.target='_blank';a.rel='noopener noreferrer';
    return a;
  }
  // Keep the beginning of a long answer in view. Scrolling by hand takes
  // precedence over both the animation and any late content (e.g. sources).
  const latest=$('tutorLatest');
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  let following=true, capped=false, frame=0, lastTime=0, lastWrite=0, firstReply=null;
  const gap=()=>feed.scrollHeight-feed.clientHeight-feed.scrollTop;
  function updateArrow() {
    latest.hidden=following || gap()<=3;
  }
  function pauseFollow(atStart=false) {
    capped=atStart;
    cancelAnimationFrame(frame);
    frame=0;
    following=false;
    updateArrow();
  }
  function trackReply(time) {
    frame=0;
    if(!dialog.open)return;
    if(!following){updateArrow();return;}
    const space=gap();
    if(space<=1)return;
    const limit=firstReply ? firstReply.getBoundingClientRect().top-feed.getBoundingClientRect().top-10 : space;
    const distance=Math.min(space,limit);
    if(distance<1){pauseFollow(true);return;}
    // Keep the easing similar on 60 Hz, 120 Hz and slower screens.
    const elapsed=Math.min(64,time-lastTime);
    lastTime=time;
    const fraction=1-Math.exp(-elapsed/74);
    feed.scrollTop+=reduced.matches ? distance : Math.max(1,distance*fraction);
    lastWrite=feed.scrollTop;
    if(gap()>1)frame=requestAnimationFrame(trackReply);
  }
  function scheduleFollow() {
    if(!frame && dialog.open){
      lastTime=performance.now()-10;
      frame=requestAnimationFrame(trackReply);
    }
  }
  function resumeFollow() {
    following=true;
    capped=false;
    firstReply=null;
    latest.hidden=true;
    scheduleFollow();
  }
  feed.addEventListener('scroll',()=>{
    if(!dialog.open || (following && feed.scrollTop===lastWrite))return;
    if(gap()<=3)resumeFollow();
    else pauseFollow();
  },{passive:true});
  feed.addEventListener('wheel',e=>{
    if(e.deltaY<0 && feed.scrollTop>0)pauseFollow();
  },{passive:true});
  feed.addEventListener('touchmove',()=>{
    if(frame && gap()>3)pauseFollow();
  },{passive:true});
  latest.onclick=()=>{
    feed.focus({preventScroll:true});
    resumeFollow();
  };
  new MutationObserver(scheduleFollow).observe(feed,{subtree:true,childList:true});
  new ResizeObserver(scheduleFollow).observe(feed);

  function choices(questions) {
    $('tutorChips').replaceChildren(...questions.map(q=>button(q,()=>send(q))));
    $('tutorChips').scrollLeft=0;
  }
  function message(text,who='guide',animate=true) {
    finishText?.();
    const row=element('div','turn '+who);
    const body=element('div','bubble'), paragraph=element('p');
    if(who==='student' && capped)resumeFollow();
    firstReply=who==='student'?null:row;
    if(who==='guide')row.append(element('span','spark','✦'));
    body.append(paragraph);row.append(body);feed.append(row);
    if (!animate || who==='student' || reduced.matches) {
      paragraph.textContent=text;
    } else {
      const chars=Array.from(text);
      let i=0;
      paragraph.setAttribute('aria-label',text);
      paragraph.classList.add('typing');
      const timer=setInterval(()=>{
        paragraph.textContent=chars.slice(0,i+=4).join('');
        if(i>=chars.length)finishText();
      },32);
      finishText=()=>{clearInterval(timer);paragraph.textContent=text;paragraph.classList.remove('typing');finishText=null;};
    }
    return body;
  }
  function actions(body,...buttons) {
    const row=element('div','reply-actions');
    row.append(...buttons);body.append(row);
  }
  function refreshLesson() {
    const ctx=app().tutorLesson();
    $('tutorLesson').hidden=!ctx;
    if(ctx) {
      const {lesson,index}=ctx;
      $('tutorLesson').querySelector('strong').textContent=lesson.title;
      $('tutorLesson').firstElementChild.textContent=lesson.week?'第 '+lesson.week+' 周 · '+(index+1)+'/'+lesson.steps.length:'当前练习';
    }
    return ctx;
  }
  function welcome() {
    const ctx=refreshLesson();
    const body=message('你好，我是知音。'+(ctx?'今天可以从「'+ctx.lesson.title+'」开始。':'')+'\n告诉我哪里卡住了，或者选一个问题，我们边听边弹。','guide',false);
    if(ctx)actions(body,button('带我练今天的课',()=>send('今天练什么？'),'gold'),button('查看学习路径',()=>{dialog.close();app().updateNav('path');}));
    choices(initial);
  }
  function open(lesson=false) {
    if (!dialog.open)dialog.showModal();
    refreshLesson();
    if (!feed.children.length)welcome();
    if (lesson) send('今天练什么？');
    else if (innerWidth>640)field.focus();
    scheduleFollow();
  }
  function leave() {
    stopSound?.();finishText?.();
    for(const c of activeSearches)c.abort();
    activeSearches.clear();
  }
  function lessonAction(ctx,advance=false) {
    return button(advance?'我练好了，下一步':ctx.active?'回到本课':'进入本课',()=>{
      if(app().tutorLesson()?.lesson.id!==ctx.lesson.id) {send('今天练什么？');return;}
      const now=app().tutorLesson();
      if(advance) {
        if(now.active && now.index===ctx.index && now.index<now.lesson.steps.length-1) {
          stopSound?.();
          app().tutorNext();
          message('我练好了，下一步','student');
        }
        showLesson();return;
      }
      dialog.close();
      if(!now.active) app().openSession(ctx.lesson.id);
    },'gold');
  }
  function showLesson() {
    const ctx=refreshLesson();
    if(!ctx)return message('先在学习路径里选择一课。');
    const {lesson,step,index,score,pass,last}=ctx;
    previous={lesson:true};lastTopic=null;
    const canAdvance=ctx.active && index<lesson.steps.length-1;
    const body=message('第 '+(index+1)+' 步 · '+step.title+'  /  '+step.minutes+' 分钟\n'+step.cue+'\n本课目标：'+pass,'guide',false);
    const details=element('details','lesson-outline');
    details.append(element('summary','',lesson.duration+' 分钟 · 查看本课 '+lesson.steps.length+' 步'));
    lesson.steps.forEach((s,i)=>details.append(element('div',i===index?'now':'',(i===index?'→ ':'')+(i+1)+'  '+s.title+' · '+s.minutes+' 分钟')));
    body.append(details);
    actions(body,lessonAction(ctx),button('这一步怎么做？',()=>send('这一步怎么做？')));
    if(canAdvance)actions(body,lessonAction(ctx,true));
    if(ctx.active && !canAdvance)actions(body,button('去做掌握检查',()=>{dialog.close();$('openCheckpoint').click();}));
    if(score && ctx.active && index>0) actions(body,button('在琴上试本课音序',()=>{
      keyboard(message(score.title,'guide',false),{notes:score.notes,ctx});
    }));
    if(score && (!ctx.active || index===0)) {
      const piano=message((last!=null?'上次音高准确率 '+last+'%。':'')+'先试试「'+score.title+'」的音序。只检查音高，节奏和手型在本课里练。','guide',false);
      keyboard(piano,{notes:score.notes,ctx});
      firstReply=body.parentElement; // The lesson and its piano are one answer.
    }
    choices(['这一步怎么做？','怎么过关？','我的成绩','双手配合','如何慢练？']);
  }
  function keyboard(body,exercise) {
    const {notes,ctx,labels,chord,period=540}=exercise;
    const piano=element('section','tutor-piano');
    const board=element('div','tutor-board');
    const roll=element('div','tutor-roll');
    const info=element('div','key-info','点琴键试弹，或先听一遍');
    info.setAttribute('role','status');
    const keys=new Map();
    const black=m=>[1,3,6,8,10].includes(m%12);
    const low=Math.min(...notes),high=Math.max(...notes);
    let start=low-(black(low)?1:0),end=high+(black(high)?1:0);
    while(end-start<11) {if(start%12===0)end++;else start--;}
    if(black(start))start--;
    if(black(end))end++;
    let whites=0;
    for(let n=start;n<=end;n++)if(!black(n))whites++;
    board.style.minWidth=Math.max(100,whites*31)+'px';
    let index=0,mode='',timer,misses=[],streak=0,best=0,began;
    const name=i=>labels?.[i]||guide.pitch(notes[i]);
    const highlight=(targets)=>{
      for(const [n,key] of keys)key.classList.toggle('lit',targets.includes(n));
      const k=keys.get(targets[0]);
      if(k && (k.offsetLeft<roll.scrollLeft||k.offsetLeft+k.offsetWidth>roll.scrollLeft+roll.clientWidth))
        roll.scrollLeft=k.offsetLeft-roll.clientWidth/2;
    };
    function stop() {
      clearTimeout(timer); mode='';highlight([]);
      demo.textContent='▷ 听示范';practice.textContent='跟着弹';
      info.textContent='点琴键试弹，或先听一遍';
      if(stopSound===stop)stopSound=null;
    }
    function begin(kind) {
      finishText?.();
      if(mode===kind){stop();return false;}
      stopSound?.();stopSound=stop;mode=kind;index=0;
      return true;
    }
    function target() {
      highlight([notes[index]]);
      info.textContent=(index+1)+' / '+notes.length+'  ·  请弹 '+name(index);
    }
    const demo=button('▷ 听示范',()=>{
      if(!begin('listen'))return;
      demo.textContent='停止';
      function play() {
        if(index===notes.length){stop();info.textContent='听完了，试着跟弹一次。';return;}
        target();app().tutorTone(notes[index++]);timer=setTimeout(play,period);
      }
      play();
    });
    const practice=button('跟着弹',()=>{
      if(!begin('practice'))return;
      practice.textContent='结束';
      misses=[];streak=best=0;began=Date.now();target();
    },'gold');
    function press(n) {
      if(mode==='listen')stop();
      app().tutorTone(n);
      if(mode!=='practice') {info.textContent=guide.pitch(n);return;}
      if(notes[index]!==n){
        streak=0;misses.push(index);
        info.textContent='刚才是 '+guide.pitch(n)+'，往'+(n<notes[index]?'右':'左')+'找 '+name(index)+'，再试一次。';
        return;
      }
      best=Math.max(best,++streak);
      if(++index<notes.length){target();return;}
      stop();
      const accuracy=Math.round(100*notes.length/(notes.length+misses.length));
      info.textContent='完成 · 音高 '+accuracy+'%';
      const saved=ctx && app().tutorRecord(ctx.lesson.id,misses.length,best,(Date.now()-began)/1000);
      refreshLesson();
      const err=misses[0];
      const review=message('音高 '+accuracy+'% · 最长连续弹对 '+best+' 个音。'+(misses.length?'第 '+(err+1)+' 个音 '+name(err)+' 需要再练，先慢弹它前后的音。':'这遍没有错音。下一遍试着让每个音的间距都一样。')+(saved?'\n跟弹成绩已记录。完成主课和掌握检查后才能解锁下一课。':''),'guide',false);
      const btns=[button('再练一遍',()=>{piano.scrollIntoView({block:'nearest'});practice.click();})];
      if(misses.length && notes.length>2)btns.push(button('只练难点',()=>{
        const left=Math.max(0,Math.min(err-1,notes.length-3));
        keyboard(message('把这三个音接起来。','guide',false),{notes:notes.slice(left,left+3),labels:labels?.slice(left,left+3)});
      }));
      if(saved)btns.push(lessonAction(ctx));
      actions(review,...btns);
    }
    let i=0;
    for(let n=start;n<=end;n++) {
      const k=button(guide.pitch(n),()=>press(n),black(n)?'ebony':'ivory');
      k.dataset.pitchMidi=n;
      k.style.left=(i-(black(n)?.34:0))*100/whites+'%';
      k.style.width=(black(n)?.68:1)*100/whites+'%';
      if(!black(n))i++;
      if(notes.includes(n))k.classList.add('in-score');
      keys.set(n,k);board.append(k);
    }
    roll.append(board);piano.append(roll,info);
    const buttons=[demo,practice];
    if(chord)buttons.push(button('一起响',()=>{stopSound?.();notes.forEach(n=>app().tutorTone(n));highlight(notes);stopSound=stop;timer=setTimeout(stop,800);}));
    actions(piano,...buttons);
    body.append(piano);
  }
  async function enrich({topic,box}) {
    if(!linked||!topic.query||box.dataset.loaded)return;
    box.querySelector('.add-source')?.remove();
    box.dataset.loaded='true';
    const ctl=new AbortController();
    activeSearches.add(ctl);
    const timer=setTimeout(()=>ctl.abort(),6500);
    const result=element('div','web-note','正在核对「'+topic.query+'」的出处…');
    box.append(result);
    try {
      const options={signal:ctl.signal,credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store'};
      const response=window.PIANO_BACKEND_AVAILABLE
        ? await fetch('/api/tutor/web',{...options,method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({q:topic.query})})
        : await fetch('https://zh.wikipedia.org/w/rest.php/v1/search/page?q='+encodeURIComponent(topic.query)+'&limit=5',options);
      if(!response.ok)throw new Error();
      const pages=guide.filterPages(topic,(await response.json()).pages);
      if(!pages.length){result.textContent='没找到标题相符的百科条目，已略过其他结果。';return;}
      const page=pages[0];
      result.replaceChildren(link('中文维基百科 · '+page.title,'https://zh.wikipedia.org/wiki/'+encodeURIComponent(page.title)));
      if(page.text){
        const excerpt=element('details','lesson-outline');
        excerpt.append(element('summary','','查看原文摘录 · CC BY-SA'),element('p','',page.text));
        result.append(excerpt);
      }
    }catch{
      result.textContent='暂时无法连接百科，本地练习仍可使用。';
      delete box.dataset.loaded;
      if(linked) result.append(button('重试',()=>{result.remove();enrich({topic,box});}));
    }finally{
      activeSearches.delete(ctl);clearTimeout(timer);
    }
  }
  function network(value) {
    linked=value;
    online.setAttribute('aria-pressed',String(linked));
    $('tutorPrivacy').textContent=linked?'已开启 · 仅向百科发送匹配的主题词':'开启后仅向中文维基百科发送匹配的主题词';
    if(linked && lastTopic)enrich(lastTopic);
    if(!linked)for(const c of activeSearches)c.abort();
  }
  function send(text) {
    if(!text.trim())return;
    stopSound?.();lastTopic=null;
    message(text,'student');
    field.value='';
    if(innerWidth<640)field.blur();
    const ctx=app().tutorLesson();
    if(ctx && /^(?:我弹得怎么样|我弹的怎么样|我的成绩|上次成绩|跟弹成绩)[？?。]*$/.test(text)){
      const body=message(ctx.last==null?'这节课还没有跟弹成绩。先听示范，再按亮起的琴键弹一遍吧。':
        '「'+ctx.lesson.title+'」上次跟弹音高准确率是 '+ctx.last+'%。'+(ctx.last<90?'先慢弹，错音附近的三个音多试一遍。':'这次试着让每个音保持同样的时长。'));
      if(ctx.score)keyboard(body,{notes:ctx.score.notes,ctx});
      return;
    }
    if(ctx && ctx.active && /^(?:我练好了|下一步|下一步呢|继续上课)[？?。]*$/.test(text)){
      if(ctx.index<ctx.lesson.steps.length-1) actions(message('准备好后，点下面的按钮进入「'+ctx.lesson.steps[ctx.index+1].title+'」。'),lessonAction(ctx,true));
      else showLesson();
      return;
    }
    if(ctx && /^(这一步|当前步骤|怎么过关|过关标准)/.test(text)){
      const body=message(text.includes('过关')?ctx.pass+'。完成本课，掌握检查至少答对 2 / 3。':ctx.step.detail+'\n'+ctx.step.cue);
      actions(body,lessonAction(ctx));
      if(ctx.active && ctx.index<ctx.lesson.steps.length-1)actions(body,lessonAction(ctx,true));
      return;
    }
    const reply=guide.respond(text,previous);
    if(reply.lesson){showLesson();return;}
    previous=reply;
    const body=message(reply.body,'guide',!reply.risk);
    const topic=reply.topic;
    if(reply.play) keyboard(body,reply.play);
    if (reply.risk) {network(false);choices(['今天练什么？','休息后还麻怎么办？']);return;}
    if (topic) {
      const box=element('div','tutor-sources');
      body.append(box);
      const video=window.PIANO_DATA.resources.videos.find(v=>v.id===topic.id);
      if(video?.url.startsWith('https://'))box.append(link('教学库 · '+video.title,video.url));
      if(topic.query) {
        lastTopic={box,topic};
        if(linked)enrich(lastTopic);
        else {
          const invite=button('联网补充「'+topic.query+'」',()=>{
            invite.remove();lastTopic={box,topic};network(true);
          },'add-source');
          box.append(invite);
        }
      }
    }
    const suggestions=reply.extra?[reply.extra[0]]:reply.play?.chord?['原位呢？','第一转位呢？','第二转位呢？']:
      reply.card?.title.includes('八度')?['左手呢？','下行呢？','两个八度呢？']:['今天练什么？','C 大调指法','三连音','踏板'];
    choices([...suggestions,'今天练什么？'].filter((q,i,a)=>a.indexOf(q)===i));
  }
  function reset() {
    leave();feed.replaceChildren();resumeFollow();field.value='';previous=lastTopic=null;network(false);welcome();
  }
  $('tutorOpen').onclick=()=>open();
  for(const id of ['lessonTutor','pathTutor','homeTutor'])$(id).onclick=()=>open(true);
  $('tutorLesson').onclick=()=>send('今天练什么？');
  $('tutorReset').onclick=reset;
  $('tutorClose').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{leave();network(false);});
  dialog.addEventListener('keydown',e=>e.stopPropagation());
  $('tutorForm').onsubmit=e=>{e.preventDefault();send(field.value.trim());};
  online.onclick=()=>network(!linked);
  network(false);
})();

// Online chat has its own history. Only completed pairs enter model context.
(()=>{
  const $=id=>document.getElementById(id);
  const dialog=$('aiChat'), feed=$('aiFeed'), field=$('aiInput'), mode=$('aiMode');
  const send=$('aiSubmit'), key='pianopath.chat.v1';
  const fresh=(preferredModel='piano')=>({name:'',turns:[],preferredModel,preferredReasoning:'light'});
  let chats=[],chat,probe,info={},connectionFailed=false,editing=null,clearing=false;
  // Transient UI and requests stay out of the saved history.
  const sessions=new WeakMap();
  function session(c=chat){
    if(!sessions.has(c))sessions.set(c,{draft:c.interrupted?.q||'',editing:null,top:0,follow:true});
    return sessions.get(c);
  }
  try{
    const stored=JSON.parse(localStorage.getItem(key));
    if(Array.isArray(stored)){
      chats=stored.filter(c=>c&&Array.isArray(c.turns)&&typeof c.name==='string');
    }
  }catch{}
  // Preserve earlier paired replies as ordinary, separate conversations.
  const archived=[];
  for(const c of chats){
    for(const t of c.turns.filter(t=>t.pair)){
      for(const r of t.pair.filter(r=>r.answer)){
        archived.push({name:(r.variant==='base'?'Qwen3':'PianoLM')+' · '+t.q.slice(0,24),turns:[{q:t.q,...r}]});
      }
    }
    c.turns=c.turns.filter(t=>!t.pair);
    // An interrupted response is recoverable UI state, never a model turn.
    const interrupted=c.interrupted;
    if(interrupted&&typeof interrupted.q==='string'&&typeof interrupted.answer==='string'&&typeof interrupted.message==='string'){
      c.interrupted={q:interrupted.q.slice(0,32768),answer:interrupted.answer.slice(0,65536),message:interrupted.message.slice(0,250)};
    }else delete c.interrupted;
  }
  chats.push(...archived);
  if(!chats.length)chats.push(fresh());
  chat=chats.find(c=>c.lastActive===true)||chats[0];
  function persist(){
    if(clearing)return;
    $('aiStorage').textContent='同一浏览器的使用者可见';
    try{localStorage.setItem(key,JSON.stringify(chats.map(c=>{
      const checkpoint=session(c).task?.checkpoint;
      // A running response is recoverable, but never a committed model turn.
      return {...c,...(checkpoint?{interrupted:checkpoint}:{}),lastActive:c===chat};
    })));}
    catch{$('aiStorage').textContent='保存失败，请检查浏览器存储空间';}
  }
  // Mobile browsers sometimes suspend before firing unload. Checkpoint active
  // responses; normal streaming does not write storage on every token.
  function checkpointActive(){
    if(chats.some(c=>session(c).task?.checkpoint))persist();
  }
  // Clearing site data must not be undone by a background answer or pagehide.
  window.addEventListener('piano:clear-local-data',()=>{
    clearing=true;
    for(const c of chats){
      const state=session(c),task=state.task;
      state.task=null;
      task?.ctl.abort();
    }
  });
  window.addEventListener('pagehide',checkpointActive);
  document.addEventListener('visibilitychange',()=>{
    if(document.visibilityState==='hidden')checkpointActive();
  });
  function el(tag,text='',cls=''){
    const node=document.createElement(tag);
    node.textContent=text;
    node.className=cls;
    return node;
  }
  function button(text,fn,title=text){
    const b=el('button',text);
    b.type='button';b.title=title;b.setAttribute('aria-label',title);b.onclick=fn;
    const icon={'✎':'edit','×':'close','复制':'copy','重新生成':'retry','赞':'up','踩':'up'}[text];
    if(icon){b.replaceChildren(glyph(icon));b.dataset.action=text;}
    return b;
  }
  const paths={
    keys:'M3 4h18v16H3z M9 4v16m6-16v16M8 4v9h2V4M14 4v9h2V4',
    panel:'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM9 4v16',
    globe:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM2 12h20M12 2C6 7 6 17 12 22 18 17 18 7 12 2Z',
    device:'M3 4h18v13H3zM12 17v3m-5 0h10',
    search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15 15l6 6',
    more:'M5 12h.4m6.4 0h.4m6.4 0h.4',
    trash:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
    plus:'M5 12h14M12 5v14',close:'M6 6l12 12M18 6 6 18',
    down:'M6 9l6 6 6-6',arrow:'M12 20V4M5 11l7-7 7 7',
    check:'M4 12l5 5L20 6',new:'M13 5H4v15h15v-9M10 14l1-4 8-8 3 3-8 8z',
    shrink:'M9 3v6H3m12 12v-6h6M9 9 3 3m12 12 6 6',
    expand:'M4 10V4h6m4 16h6v-6M4 4l6 6m4 4 6 6',
    spark:'M10 3q1 8 8 9-7 1-8 9-1-8-8-9 7-1 8-9M19 2v6m-3-3h6',
    bulb:'M9 17c0-3-4-4-4-8a7 7 0 0 1 14 0c0 4-4 5-4 8zM10 21h4',
    music:'M9 17V5l12-2v12M9 17a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0m12-2a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0',
    clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l4 2',
    chat:'M5 18a9 8 0 1 1 4 1l-6 2z',
    edit:'M4 20l1-5L17 3l4 4L9 19zM14 6l4 4',
    copy:'M9 9h12v12H9zM15 6V3H3v12h3',
    retry:'M4 5v6h6M4 11a8 8 0 1 1 1 6',
    up:'M7 10l5-8q4 0 2 7h5q3 0 2 4l-2 7H7zM3 10v10',
    gemma:'M12 3 21 9 18 19 6 19 3 9zM3 9h18M6 19l6-16 6 16',qwen:'M12 3a9 9 0 1 0 0 18c4 0 7-3 7-7M12 8a4 4 0 1 0 0 8c2 0 4-2 4-4M17 17l4 4',
    stop:'M6 6h12v12H6z',go:'M6 18 18 6M7 6h11v11'
  };
  function glyph(name){
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
    const path=document.createElementNS(svg.namespaceURI,'path');
    path.setAttribute('d',paths[name]);svg.append(path);
    return svg;
  }
  dialog.querySelectorAll('[data-glyph]').forEach(n=>{
    n.replaceChildren(glyph(n.dataset.glyph));
    if(n.ariaLabel)n.title=n.ariaLabel;
  });
  const picker=$('aiPicker'), choices=$('aiChoices');
  let selected='piano';
  const models={
    piano:{name:'PianoLM',badge:'自研',icon:'keys',title:'今天想练点什么？',
      topics:[['节奏练习','三连音怎么练？'],['演奏技巧','怎样让左手伴奏轻一点？'],['练琴计划','帮我安排十分钟热身']]},
    base:{name:'Qwen3-0.6B',badge:'极速',icon:'spark',title:'今天想聊点什么？',
      topics:[['知识问答','为什么天空是蓝色的？'],['写作灵感','帮我构思一篇湖畔随笔'],['学习计划','怎样高效复习新知识？']]},
    gemma4:{name:'Gemma 4 E2B',badge:'推荐',icon:'gemma',title:'试试从新的角度探索',
      topics:[['知识问答','为什么琴弦振动会发出不同音高？'],['写作灵感','用三句话描写一段钢琴旋律'],['语言表达','用英文解释什么是复调音乐']]},
    qwen35:{name:'Qwen3.5-4B',badge:'推理',icon:'qwen',title:'一起深入理解问题',
      topics:[['中文解释','什么是节拍与节奏的区别？'],['逻辑推理','如何高效安排一周的练琴与学习？'],['编程学习','用 Python 写一个简单的节拍计算器']]}
  };
  const efforts=['light','medium','high','max'];
  const effortNames=['轻度','中','高','MAX'];
  const effortHints=['不启用额外思考，优先快速回答','适合日常分析与问答','增加思考预算，适合复杂问题','最高思考预算，等待可能更长'];
  const effortRange=$('aiEffortRange'),effortButton=$('aiEffortToggle'),effortPanel=$('aiEffortPanel');
  const supportsEffort=()=>efforts.every(id=>Number.isInteger(info.reasoningLevels?.[id]));
  function effortIndex(){return Math.max(0,efforts.indexOf(chat.preferredReasoning));}
  function showEffort(open){
    effortPanel.hidden=!open;effortButton.setAttribute('aria-expanded',String(open));
    if(open)effortRange.focus({preventScroll:true});
  }
  function syncReason(){
    const visible=!!info.variants&&catalog(selected)?.thinking!==false;
    const advanced=visible&&supportsEffort();
    $('aiReasonWrap').hidden=!visible;$('aiReason').hidden=!visible||advanced;effortButton.hidden=!advanced;
    const i=effortIndex();
    $('aiThink').checked=i>0;effortRange.value=i;effortRange.setAttribute('aria-valuetext',effortNames[i]);
    effortRange.style.setProperty('--effort-progress',`${i/3*100}%`);
    $('aiEffortName').textContent=$('aiEffortCurrent').textContent=effortNames[i];
    $('aiEffortHint').textContent=effortHints[i];
    effortButton.setAttribute('aria-label','推理强度，当前 '+effortNames[i]);
    effortButton.dataset.active=String(i>0);
    for(const tick of effortPanel.querySelectorAll('[data-effort]'))tick.classList.toggle('selected',Number(tick.dataset.effort)===i);
    if(!advanced)showEffort(false);
  }
  function selectEffort(i){
    if(session().task||!Number.isInteger(i)||i<0||i>=efforts.length)return;
    chat.preferredReasoning=efforts[i];syncReason();persist();
  }
  effortButton.onclick=()=>showEffort(effortPanel.hidden);
  effortRange.oninput=()=>selectEffort(Number(effortRange.value));
  effortPanel.querySelectorAll('[data-effort]').forEach(tick=>tick.onclick=()=>selectEffort(Number(tick.dataset.effort)));
  $('aiThink').onchange=()=>selectEffort($('aiThink').checked?1:0);
  dialog.addEventListener('click',e=>{if(!e.target.closest('#aiReasonWrap'))showEffort(false);});
  const newer=id=>id==='gemma4'||id==='qwen35';
  const catalog=id=>Array.isArray(info.models)?info.models.find(m=>m&&m.id===id):null;
  function available(id){
    if(!Object.hasOwn(models,id))return false;
    if(id==='piano')return true;
    if(id==='base')return info.variants===true;
    const m=catalog(id);
    return info.stream==='ndjson'&&info.variants===true&&!!m&&(m.cached!==false||m.resident===true);
  }
  function unavailableLabel(id){
    const m=catalog(id);
    if(m?.cached===false&&!m.resident)return '服务器待就绪';
    return info.ok||info.variants?'待服务器升级':'尚未连接';
  }
  // Older histories record the model requested and the one that actually
  // answered. A one-off server fallback must never change the preference.
  for(const c of chats){
    const last=c.turns.at(-1);
    c.preferredModel=[c.preferredModel,last?.requestedModel,last?.model,last?.variant]
      .find(id=>typeof id==='string'&&Object.hasOwn(models,id))||'piano';
  }
  function restoreModel(){
    const id=chat.preferredModel;
    // Only the legacy single-model endpoint requires a temporary local fallback.
    choose(info.ok===true&&info.stream!=='ndjson'&&!probe&&!session().task?'piano':id);
  }
  function syncModels(){
    for(const b of choices.querySelectorAll('button[data-model]')){
      const id=b.dataset.model;
      b.disabled=!available(id);
      if(newer(id)){
        const label=b.querySelector('.aiModelState');
        label.hidden=!b.disabled;
        label.textContent=b.disabled?unavailableLabel(id):'';
      }
      b.setAttribute('aria-pressed',String(id===selected));
    }
    const hint=$('aiModelHint');
    hint.hidden=available('gemma4')&&available('qwen35');
    hint.textContent='部分模型暂不可用，其他模型仍可正常选择。';
    syncReason();
  }
  function menu(show){
    choices.hidden=!show;picker.setAttribute('aria-expanded',String(show));
  }
  function choose(id){
    selected=id;
    const m=models[id];
    $('aiModelName').textContent=m.name;$('aiBadge').textContent=m.badge;
    picker.dataset.model=id;picker.setAttribute('aria-label','切换模型，当前 '+m.name);picker.title='切换模型 · '+m.name;
    $('aiMark').replaceChildren(glyph(m.icon));
    field.placeholder='给 '+m.name+' 发消息…';
    for(const b of choices.querySelectorAll('button')){
      b.setAttribute('aria-pressed',String(b.dataset.model===id));
    }
    syncReason();showEffort(false);
    menu(false);
    if(feed.querySelector('.welcome'))welcome();
  }
  picker.onclick=()=>menu(choices.hidden);
  choices.querySelectorAll('button').forEach(b=>b.onclick=()=>{
    if(!available(b.dataset.model))return;
    chat.preferredModel=b.dataset.model;
    choose(chat.preferredModel);persist();controls();picker.focus();
  });
  dialog.addEventListener('click',e=>{if(!e.target.closest('#aiOptions'))menu(false);});
  dialog.addEventListener('cancel',e=>{
    if(target){e.preventDefault();closeMore(true);}
    else if(!effortPanel.hidden){e.preventDefault();showEffort(false);effortButton.focus();}
    else if(!choices.hidden){e.preventDefault();menu(false);picker.focus();}
    else if(dialog.classList.contains('show-side')){e.preventDefault();dialog.classList.remove('show-side');}
  });
  function welcome(){
    const m=models[selected],wrap=el('div','','welcome'),hero=el('div','','aiHero');
    const intro=choices.querySelector('[data-model="'+selected+'"] small').textContent;
    hero.append(el('span',m.name+'  /  '+m.badge),el('h3',m.title),el('p',intro));
    const topics=el('div','','aiTopics');
    m.topics.forEach(([label,q],i)=>{
      const b=button('',()=>{field.value=q;field.dispatchEvent(new Event("input"));field.focus();},q);
      const heading=el('span',label);
      heading.prepend(glyph(['music','spark','clock'][i]));
      heading.append(glyph('go'));b.append(heading,el('div',q));topics.append(b);
    });
    wrap.append(hero,topics);feed.replaceChildren(wrap);
  }
  function resize(){field.style.height='auto';field.style.height=Math.min(150,field.scrollHeight)+'px';}
  field.oninput=resize;
  choose(chat.preferredModel);syncModels();
  const side=$('aiSide'),list=$('aiList'),search=$('aiSearch'),more=$('aiMore');
  const narrow=matchMedia('(max-width:900px)');
  const rows=new WeakMap();
  let target=null;
  function closeMore(restore=false){
    if(!target)return;
    const trigger=rows.get(target).lastChild;
    trigger.setAttribute('aria-expanded','false');
    more.hidden=true;target=null;
    if(restore)trigger.focus({preventScroll:true});
  }
  function showMore(c,trigger){
    if(target===c){closeMore();return;}
    closeMore();target=c;
    trigger.setAttribute('aria-expanded','true');
    more.hidden=false;
    const box=trigger.getBoundingClientRect(),outer=side.getBoundingClientRect();
    const below=box.bottom+4+more.offsetHeight<=outer.bottom;
    more.style.top=(below?box.bottom+4:box.top-more.offsetHeight-4)-outer.top+'px';
    $('aiRename').focus({preventScroll:true});
  }
  dialog.addEventListener('click',e=>{
    if(!e.target.closest('#aiMore,.aiDots'))closeMore();
  });
  dialog.addEventListener('focusin',e=>{
    if(!e.target.closest('#aiMore,.aiDots'))closeMore();
  });
  list.onscroll=()=>closeMore();
  window.addEventListener('resize',()=>closeMore());
  $('aiRename').onclick=()=>{
    const c=target,title=rows.get(c).firstChild;
    closeMore();
    const input=el('input','','aiRenameField');
    input.value=c.name||'新对话';input.maxLength=60;
    input.setAttribute('aria-label','对话名称');
    title.hidden=true;title.after(input);
    input.onkeydown=e=>{
      if(e.isComposing)return;
      if(e.key==='Escape'){e.preventDefault();input.value='';input.blur();}
      if(e.key==='Enter'){e.preventDefault();input.blur();}
    };
    input.onblur=()=>{
      title.hidden=false;input.remove();
      if(input.value.trim()){c.name=input.value.trim();sidebar();}
    };
    input.focus();input.select();
  };
  $('aiDelete').onclick=()=>{
    const c=target,state=session(c);
    closeMore(true);
    if((state.task||state.draft||state.failure||c.turns.length||c.name||(c===chat&&field.value))&&
        !confirm(state.task?'停止生成并删除这段对话？':'删除这段对话？'))return;
    state.task?.ctl.abort();
    state.task=null;
    chats=chats.filter(item=>item!==c);
    if(!chats.length)chats.push(fresh());
    if(c===chat)openChat(chats[0]);else sidebar();
  };
  function filterChats(){
    const term=search.value.trim().toLowerCase();
    let count=0;
    for(const c of chats){
      const match=!term||(c.name||'新对话').toLowerCase().includes(term)||
        c.turns.some(t=>t.q.toLowerCase().includes(term)||t.answer.toLowerCase().includes(term))||
        !!c.interrupted&&(c.interrupted.q.toLowerCase().includes(term)||c.interrupted.answer.toLowerCase().includes(term));
      rows.get(c).hidden=!match;
      if(match)count++;
    }
    $('aiHistory').textContent=term?(count?'搜索结果':'未找到相关对话'):'最近对话';
  }
  search.oninput=()=>{filterChats();list.scrollTop=0;};
  search.onkeydown=e=>{
    if(e.key==='Escape'&&search.value){e.preventDefault();search.value='';search.oninput();}
    if(e.key==='Enter'&&!e.isComposing)list.querySelector(':scope > div:not([hidden]) > button')?.click();
  };
  function sidebar(){
    // Keep focus, inline renaming and the open menu stable on stream completion.
    chats.forEach((c,i)=>{
      if(!rows.has(c)){
        const row=el('div');
        const dots=button('',()=>showMore(c,dots),'更多操作');
        dots.className='aiDots';dots.append(glyph('more'));
        dots.setAttribute('aria-expanded','false');dots.setAttribute('aria-controls','aiMore');
        row.append(button('',()=>openChat(c)),dots);
        rows.set(c,row);
      }
      const row=rows.get(c),title=row.firstChild,running=!!session(c).task;
      if(list.children[i]!==row)list.insertBefore(row,list.children[i]||null);
      row.classList.toggle('selected',c===chat);
      row.classList.toggle('running',running);
      title.textContent=c.name||'新对话';
      title.title=title.textContent+(running?' · 生成中':'');
      title.setAttribute('aria-label',title.title);
      title.setAttribute('aria-current',String(c===chat));
    });
    while(list.children.length>chats.length)list.lastChild.remove();
    filterChats();persist();
  }
  function status(){
    if(session().task?.status){mode.textContent=session().task.status;return;}
    if(probe){mode.textContent='正在连接在线知音…';mode.title=mode.textContent;return;}
    if(connectionFailed){mode.textContent='在线知音暂未连接';mode.title='暂无法连接服务器，可重试；本地练习仍可使用。';return;}
    if(editing!==null){mode.textContent='将从此处创建新分支，原对话保留 · Esc 取消';return;}
    if(!available(selected)){mode.textContent=models[selected].name+' 暂不可用，请切换模型';return;}
    if(selected!==chat.preferredModel){mode.textContent='单轮模式 · 暂用 PianoLM';return;}
    const entry=catalog(selected),cap=entry?.maxTokens,ctx=entry?.context||info.context;
    mode.textContent=info.stream==='ndjson'?'流式输出 · '+ctx+' tokens'+(Number.isInteger(cap)?' · 输出 ≤ '+cap:''):'单轮模式 · 最多 100 字';
    mode.title=mode.textContent;
  }
  const web=$('aiWeb');
  function resetSearch(){
    web.checked=false;
    $('aiProvider').hidden=true;
  }
  web.onchange=()=>{
    if(!web.checked){resetSearch();return;}
    const provider=info.search==='brave'?'Brave Search':'维基百科';
    $('aiProvider').hidden=false;
    $('aiProvider').textContent='本轮检索，追问沿用资料 · 关键词发往'+provider+'，请勿涉及隐私。';
    field.focus({preventScroll:true});
  };
  async function modelResponse(request,signal){
    const res=await fetch(window.PIANO_QWEN_URL,{
      method:'POST',credentials:'omit',referrerPolicy:'no-referrer',signal,
      headers:{'Content-Type':'application/json'},body:JSON.stringify(request)
    });
    if(!res.ok)throw Error(({429:'模型忙，请稍后重试。',413:'消息超出上下文，请缩短问题。',422:'旧版服务未返回回答。',400:'消息格式不支持，请修改内容。'})[res.status]||'在线知音暂不可用。');
    return res;
  }
  function cleanSource(item){
    if(!item||typeof item.url!=='string'||typeof item.title!=='string')return null;
    try{
      const url=new URL(item.url);
      if(url.protocol!=='https:'||url.username||url.password||url.href.length>2048)return null;
      const snippet=typeof item.snippet==='string'?item.snippet.slice(0,400):'';
      return {title:item.title.slice(0,160),url:url.href,snippet};
    }catch{return null;}
  }
  function sourceList(t){
    return Array.isArray(t?.sources)?t.sources.slice(0,3).map(cleanSource).filter(Boolean):[];
  }
  function referenceFor(turns,q){
    const last=turns.at(-1);
    if(!last)return null;
    const index=last.sources?turns.length-1:last.referenceTurn;
    if(!Number.isInteger(index)||index<0||index>=turns.length)return null;
    const origin=turns[index],links=sourceList(origin);
    if(!links.length||!origin.searchCall)return null;
    const continuation=/^(?:所以|那么?|可是|但是|然后|具体|继续|展开|再说|详细|为什么[？?。!！]*$|怎么(?:办|做|说|证|解释|回事)|如何(?:验证|做到|证明)|真的假的|你刚|刚才|上面|前面|[他她它这其]|来源|证据|出处|第[一二三123]|and\b|so\b|but\b|elaborate\b|why[?!.]*$|how (?:did|does|do|can) (?:he|she|they|it)\b)/i;
    const overlap=links.some(({title})=>title.length>=2&&q.toLowerCase().includes(title.toLowerCase()));
    return continuation.test(q)||overlap?{index,links,call:origin.searchCall}:null;
  }
  function sourceAnchor(source,label){
    const link=el('a',label);
    link.href=source.url;link.target='_blank';link.rel='noopener noreferrer';
    return link;
  }
  function showSources(a,links,reused){
    if(!links.length)return;
    // Work only on text nodes after Markdown rendering. Never trust a URL in model output.
    const walker=document.createTreeWalker(a,NodeFilter.SHOW_TEXT),nodes=[];
    while(walker.nextNode()){
      const node=walker.currentNode;
      if(!node.parentElement.closest('pre,code,math,.katex,a')&&/\[\d+\]/.test(node.data))nodes.push(node);
    }
    const cited=new Set();
    for(const node of nodes){
      const parts=node.data.split(/(\[\d+\])/g);
      node.replaceWith(...parts.map((part,i)=>{
        if(i%2===0)return part;
        const n=Number(part.slice(1,-1)),source=links[n-1];
        if(!source)return part;
        cited.add(n);
        const cite=sourceAnchor(source,String(n));
        cite.className='aiCitation';cite.title=source.title;
        cite.setAttribute('aria-label','来源 '+n+' · '+source.title);
        return cite;
      }));
    }
    const groups=document.createDocumentFragment();
    for(const used of [true,false]){
      const count=used?cited.size:links.length-cited.size;
      if(!count)continue;
      const box=el('details','','aiSources');
      const label=used?'回答引用':'未引用的搜索结果';
      box.append(el('summary',(reused?'沿用上文 · ':'')+label+' · '+count));
      links.forEach((source,i)=>{
        if(cited.has(i+1)!==used)return;
        box.append(sourceAnchor(source,'['+(i+1)+'] '+source.title+' · '+new URL(source.url).hostname));
        if(source.snippet)box.append(el('small',source.snippet));
      });
      groups.append(box);
    }
    a.after(groups);
  }
  function controls(){
    const value=!!session().task;
    send.replaceChildren(glyph(value?'stop':'arrow'));
    send.title=value?'停止':'发送';
    send.setAttribute('aria-label',send.title);
    field.disabled=$('aiThink').disabled=effortButton.disabled=effortRange.disabled=value;
    if(value)showEffort(false);
    picker.disabled=value||!!probe||connectionFailed;
    $('aiReconnect').hidden=value||!!probe||!connectionFailed;
    const tools=info.stream==='ndjson'&&info.searchTool===true&&['wiki','brave'].includes(info.search);
    web.disabled=value||!!probe||connectionFailed||!tools;
    $('aiWebLabel').title=tools?'仅本轮允许模型调用搜索工具':'服务器尚未启用搜索工具';
    $('aiWebHint').hidden=tools||!!probe||value||connectionFailed;
    if(!tools&&!probe)resetSearch();
    send.disabled=!value&&(!!probe||connectionFailed||!available(selected));
    status();
  }
  function openChat(c){
    closeMore();
    dialog.classList.remove('show-side');
    if(search.value){search.value='';if(c===chat)filterChats();}
    if(feed.childElementCount){
      if(c===chat)return;
      Object.assign(session(),{draft:field.value,editing,top:feed.scrollTop});
    }
    resetSearch();
    chat=c;
    const state=session();
    editing=state.editing;field.value=state.draft;
    feed.replaceChildren();
    restoreModel();
    if(!c.turns.length&&!state.task&&!state.failure&&!c.interrupted)welcome();
    c.turns.forEach(render);
    if(state.task)feed.append(...state.task.rows);
    if(state.failure)feed.append(...state.failure);
    else if(c.interrupted)renderInterrupted(c);
    resize();sidebar();controls();
    if(!narrow.matches)rows.get(c).scrollIntoView({block:'nearest',behavior:'instant'});
    if(state.follow)bottom();
    else{feed.scrollTop=state.top;track();}
    field.focus({preventScroll:true});
  }
  const latest=$('aiLatest');
  const atBottom=()=>feed.scrollHeight-feed.scrollTop-feed.clientHeight<=1;
  function track(){
    if(!dialog.open)return;
    const state=session();
    state.top=feed.scrollTop;
    state.follow=atBottom();
    latest.hidden=state.follow;
  }
  function bottom(){
    session().follow=true;
    if(!dialog.open)return;
    feed.scrollTop=feed.scrollHeight;
    track();
  }
  // Coalesce token bursts. A wheel/drag can move the viewport before the
  // browser dispatches scroll, so check the position again before writing.
  let frame;
  function scheduleFollow(){
    if(frame||!dialog.open)return;
    frame=requestAnimationFrame(()=>{
      frame=null;
      if(!dialog.open)return;
      const state=session();
      if(feed.scrollTop<state.top&&!atBottom())track();
      if(state.follow)bottom();
      else latest.hidden=atBottom();
    });
  }
  feed.onscroll=()=>{
    // A delayed event from our own write can arrive after the next token.
    if(feed.scrollTop!==session().top)track();
  };
  feed.addEventListener('wheel',e=>{
    if(e.deltaY<0&&feed.scrollTop>0)session().follow=false;
  },{passive:true});
  new ResizeObserver(scheduleFollow).observe(feed);
  latest.onclick=bottom;
  function bubble(student,text){
    const row=el('div','',student?'turn student':'turn guide');
    const body=el('div','','bubble'),content=el('div',text,'aiText');
    body.append(content);row.append(body);feed.append(row);
    return content;
  }
  function renderInterrupted(owner,prompt=null,p=null){
    const record=owner.interrupted;
    if(!record)return;
    prompt=prompt||bubble(true,record.q);
    p=p||bubble(false,'');
    p.classList.remove('typing','aiWaiting');
    p.removeAttribute('aria-busy');
    p.textContent=record.answer;
    const actions=el('div','','aiActions');
    const notice=el('small',record.message,'aiFailureNote');
    notice.setAttribute('role','status');
    actions.append(notice);
    if(record.answer.trim()){
      actions.append(button('复制',async()=>{
        try{await navigator.clipboard.writeText(record.answer);notice.textContent='已复制部分回答';}
        catch{notice.textContent='复制失败，可以选中文本复制';}
      },'复制部分回答'));
    }
    actions.append(button('重新生成',()=>{
      if(chat!==owner||session(owner).task)return;
      editing=null;field.value=record.q;resize();$('aiForm').requestSubmit();
    },'重试此问题'));
    p.after(actions);
    session(owner).failure=[prompt.closest('.turn'),p.closest('.turn')];
  }
  function edit(i,submit){
    if(session().task)return;
    resetSearch();
    editing=i;field.value=chat.turns[i].q;
    status();resize();field.focus({preventScroll:true});
    if(submit)$('aiForm').requestSubmit();
  }
  function render(t,i){
    const q=bubble(true,t.q);
    q.after(button('编辑',()=>edit(i,false)));
    const a=bubble(false,'');
    a.classList.add('formatted');
    try{a.innerHTML=window.renderPianoMarkdown(t.answer);}catch{a.textContent=t.answer;}
    const actions=el('div','','aiActions');
    const copy=button('复制',async()=>{
      try{await navigator.clipboard.writeText(t.answer);copy.replaceChildren(glyph('check'));setTimeout(()=>copy.replaceChildren(glyph('copy')),1600);}
      catch{copy.textContent='复制失败';}
    });
    actions.append(copy,button('重新生成',()=>edit(i,true)));
    for(const value of ['赞','踩']){
      const b=button(value,()=>{
        t.vote=t.vote===value?'':value;
        actions.querySelectorAll('[aria-pressed]').forEach(item=>item.setAttribute('aria-pressed',String(item.dataset.action===t.vote)));
        persist();
      });
      b.setAttribute('aria-pressed',String(t.vote===value));actions.append(b);
    }
    const byline=el('strong',t.stats.split(' · ')[0],'aiByline');
    byline.prepend(glyph(t.stats.startsWith('PianoLM')?'keys':t.stats.startsWith('Gemma')?'gemma':t.stats.startsWith('Qwen3.5')?'qwen':'spark'));
    a.before(byline);
    const details=el('details');details.append(el('summary','生成详情'),el('small',t.stats));
    actions.append(details);a.after(actions);
    if(t.sources)showSources(a,sourceList(t),false);
    else if(Number.isInteger(t.referenceTurn))showSources(a,sourceList(chat.turns[t.referenceTurn]),true);
  }
  $('aiNew').onclick=()=>{chats.unshift(fresh(selected));openChat(chats[0]);};
  $('aiQuick').onclick=$('aiNew').onclick;
  $('aiHide').onclick=()=>{
    if(narrow.matches)dialog.classList.remove('show-side');
    else dialog.classList.add('compact-side');
    $('aiMenu').focus();
  };
  $('aiMain').addEventListener('click',e=>{if(e.target===$('aiMain'))dialog.classList.remove('show-side');});
  $('aiMenu').onclick=()=>{
    if(narrow.matches)dialog.classList.add('show-side');
    else dialog.classList.remove('compact-side');
    $('aiHide').focus();
    rows.get(chat)?.scrollIntoView({block:'nearest',behavior:'instant'});
  };
  narrow.onchange=()=>dialog.classList.remove('show-side');
  $('aiFull').onclick=()=>{$('aiFull').replaceChildren(glyph(dialog.classList.toggle('windowed')?'expand':'shrink'));};
  $('aiClose').onclick=()=>dialog.close();
  dialog.onclose=()=>{resetSearch();closeMore();dialog.classList.remove('show-side');menu(false);probe?.abort();probe=null;};
  async function connect(){
    if(probe)return;
    const ctl=probe=new AbortController();
    controls();
    const timer=setTimeout(()=>ctl.abort(),5000);
    try{
      const health=new URL('/health',new URL(window.PIANO_QWEN_URL,location.href));
      const res=await fetch(health,{
        headers:health.hostname.endsWith('.ngrok-free.dev')?{'ngrok-skip-browser-warning':'1'}:{},
        signal:ctl.signal,credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'});
      if(!res.ok)throw Error('health');
      const data=await res.json();
      if(!data||typeof data!=='object'||Array.isArray(data)||data.ok===false||
          (data.ok!==true&&data.stream!=='ndjson'))throw Error('health');
      if(probe===ctl){info=data;connectionFailed=false;}
    }catch{if(probe===ctl){info={};connectionFailed=true;}}
    finally{
      clearTimeout(timer);
      if(probe===ctl){
        probe=null;
        restoreModel();syncModels();
        if(!connectionFailed)field.maxLength=info.stream==='ndjson'?32768:100;
        controls();
      }
    }
  }
  $('aiReconnect').onclick=()=>{field.focus({preventScroll:true});connect();};
  $('aiOpen').onclick=()=>{
    dialog.showModal();
    if(!feed.childElementCount)openChat(chat);
    connect();scheduleFollow();
    field.focus({preventScroll:true});
  };
  field.onkeydown=e=>{
    if(e.key==='Escape'&&editing!==null){
      e.preventDefault();editing=null;field.value='';resize();status();
    }
    if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){
      e.preventDefault();if(!send.disabled)$('aiForm').requestSubmit();
    }
  };
  async function stream(res,update){
    if(!res.body)throw Error('服务器没有返回回答。');
    const reader=res.body.getReader(),decoder=new TextDecoder();
    let buffer='';
    function consume(line){
      if(!line.trim())return false;
      const event=JSON.parse(line);
      if(event.error)throw Error(({tool_call:'模型没有生成可用的搜索调用，请重试或切换模型。',no_sources:'未找到相关资料，本轮未获得可核实的来源。',search_failed:'搜索失败，请重试或关闭联网搜索。',context:'问题超出上下文，请缩短。',queue_timeout:'排队超时，请稍后重试。',model_unavailable:'模型无法加载，回退也未成功。请稍后重试或选择其他模型。',incomplete:'回答未完整生成，请重试。'})[event.error]||'回答中断，请重试。');
      return update(event)===true||event.done;
    }
    try{
      while(true){
        const part=await reader.read();
        buffer+=decoder.decode(part.value,{stream:!part.done});
        const lines=buffer.split('\n');
        buffer=lines.pop();
        for(const line of lines)if(consume(line))return;
        if(part.done){
          if(buffer.trim()&&consume(buffer))return;
          throw Error('回答中断，请重试。');
        }
        if(buffer.length>1000000)throw Error('服务器返回的消息格式异常，请重试。');
      }
    }finally{reader.cancel().catch(()=>{});}
  }
  $('aiForm').onsubmit=async e=>{
    e.preventDefault();
    if(clearing)return;
    if(session().task){
      const task=session().task;
      task.stopped=true;task.ctl.abort();return;
    }
    const q=field.value.trim();
    if(!q||send.disabled)return;
    const searching=web.checked&&!web.disabled;
    resetSearch();
    if(editing!==null){
      const branch={preferredModel:selected,preferredReasoning:chat.preferredReasoning,name:chat.name.slice(0,28)+' · 分支',turns:structuredClone(chat.turns.slice(0,editing))};
      editing=null;field.value='';
      chats.unshift(branch);openChat(branch);
    }
    const owner=chat,state=session(owner);
    const ctl=new AbortController();
    const task=state.task={ctl,checkpoint:{q,answer:'',message:'上次页面关闭或刷新时，回答尚未完成。'}};
    if(!owner.name)owner.name=q.slice(0,32);
    state.failure?.forEach(row=>row.remove());
    state.failure=null;
    delete owner.interrupted;
    function progress(text){
      if(task.status===text)return;
      task.status=text;
      if(chat===owner)status();
    }
    const start=performance.now();
    const longOutput=Number(catalog(selected)?.maxTokens)>=4096;
    const extended=info.stream==='ndjson'&&(newer(selected)||longOutput);
    // 4096 tokens can take more than seven minutes even on the small models.
    // Keep the heartbeat idle limit; the absolute cap is separate.
    const timer=setTimeout(()=>ctl.abort(),extended?(longOutput?60:40)*60*1000:420000);
    let idleTimer=null;
    function heartbeat(){
      if(!extended)return;
      clearTimeout(idleTimer);idleTimer=setTimeout(()=>ctl.abort(),90000);
    }
    heartbeat();
    feed.querySelector('.welcome')?.remove();
    const prompt=bubble(true,q),p=bubble(false,'');
    p.classList.add('typing');
    task.rows=[prompt.closest('.turn'),p.closest('.turn')];
    field.value='';resize();controls();sidebar();
    const modern=info.stream==='ndjson';
    const messages=chat.turns.slice(-100).flatMap(t=>[{role:'user',content:t.q},{role:'assistant',content:t.answer}]);
    const reference=modern&&info.searchTool&&!searching?referenceFor(owner.turns,q):null;
    messages.push({role:'user',content:q});
    while(messages.length>1&&new Blob([JSON.stringify(messages)]).size>155000)messages.splice(0,2);
    const request=modern?{stream:true,messages}:{q};
    if(modern&&info.variants){
      const enabled=!$('aiReasonWrap').hidden;
      const level=enabled?efforts[effortIndex()]:'light';
      Object.assign(request,{variant:selected,thinking:level!=='light'});
      if(supportsEffort())request.reasoningLevel=level;
    }
    if(modern)request.timeZone=Intl.DateTimeFormat().resolvedOptions().timeZone;
    let sources=[],searchCall,eventCut=0,searchSkipped=false;
    if(searching)Object.assign(request,{search:true,provider:info.search});
    if(reference){
      const position=2*(reference.index-owner.turns.length)+messages.length-1;
      if(position>=0){
        request.searchHistory={position,call:reference.call,sources:reference.links.map(({title,snippet})=>({title,snippet}))};
        while(messages.length>1&&new Blob([JSON.stringify(request)]).size>159000){
          messages.splice(0,2);
          request.searchHistory.position-=2;
          if(request.searchHistory.position<0){delete request.searchHistory;break;}
        }
      }
    }
    const requested=request.variant||'piano';
    let actual=requested,answer='',first='',inputTokens=0,stats=models[requested].name,switched=false,queueSeconds=null,loadSeconds=null;
    let fallbackNotice='',outputNode=null,actualEffort=request.reasoningLevel;
    // The server can verify, load or switch a model before its first token.
    // Those are internal implementation details, not chat messages.
    const ordinaryPending=request.thinking?'思考中':'正在回复';
    function pending(label=ordinaryPending){
      if(answer)return;
      if(p.classList.contains('aiWaiting')&&p.querySelector('.aiPendingLabel')?.textContent===label)return;
      const row=el('span','','aiPending'), words=el('span',label,'aiPendingLabel');
      const dots=el('span','','aiPendingDots');
      dots.setAttribute('aria-hidden','true');
      for(let i=0;i<3;i++)dots.append(el('i'));
      row.append(words,dots);
      p.replaceChildren(row);p.classList.add('aiWaiting');p.setAttribute('aria-busy','true');
    }
    function clearPending(){
      p.classList.remove('aiWaiting');p.removeAttribute('aria-busy');
    }
    pending();bottom();
    function update(event){
      if(state.task!==task||ctl.signal.aborted)return;
      heartbeat();
      if(event.phase==='planning')pending('正在判断是否需要搜索');
      if(searching&&event.searchSkipped===true){searchSkipped=true;pending('正在生成回答');}
      if(event.phase==='searching')pending('正在联网搜索');
      if(searching&&Array.isArray(event.sources)){
        searchCall=event.searchCall;
        sources=event.sources.slice(0,3).map(cleanSource).filter(Boolean);
        pending('已找到 '+sources.length+' 条资料');
      }
      if(event.queue&&!answer)pending('排队中 · 前方 '+event.queue+' 个请求');
      if(event.phase&&!answer){
        if(event.phase==='fallback')pending('正在尝试备用模型');
        else if(['downloading','verifying','waiting_download','loading'].includes(event.phase))pending();
      }
      if(event.requested===requested&&Object.hasOwn(event,'fallback')&&Object.hasOwn(models,event.model)){
        actual=event.model;
        switched=actual!==requested;
        fallbackNotice=switched?'已回退至 '+models[actual].name:'';
        queueSeconds=Number.isFinite(event.queueSeconds)?event.queueSeconds:null;
        loadSeconds=Number.isFinite(event.loadSeconds)?event.loadSeconds:null;
        stats=models[actual].name+(switched?' · 从 '+models[requested].name+' 回退':'');
        if(Array.isArray(info.models)){
          for(const m of info.models){
            const same=m.id===actual||(['piano','base'].includes(actual)&&['piano','base'].includes(m.id));
            m.resident=same;if(same)m.cached=true;
          }
          syncModels();
          if(!session().task)controls();
        }
        if(!answer)pending(switched?fallbackNotice:ordinaryPending);
      }
      if(event.tokens){
        if(efforts.includes(event.reasoningLevel))actualEffort=event.reasoningLevel;
        eventCut=event.removed||0;inputTokens=event.tokens;
        const ctx=catalog(actual)?.context||info.context;
        progress('上下文 '+event.tokens+' / '+ctx+' tokens'+(event.removed?' · 已省略 '+event.removed+' 轮':''));
        pending(fallbackNotice||ordinaryPending);
      }
      if(event.delta){
        if(searching&&!searchSkipped&&(!searchCall||!sources.length))throw Error('服务器未提供搜索来源，请重试。');
        if(!first)first=((performance.now()-start)/1000).toFixed(2);
        if(!outputNode){
          clearPending();outputNode=document.createTextNode('');p.replaceChildren(outputNode);
        }
        answer+=event.delta;outputNode.appendData(event.delta);
        task.checkpoint.answer=answer.slice(0,65536);
        progress((fallbackNotice?fallbackNotice+' · ':'')+'首字 '+first+' 秒'+(event.speed?' · '+(info.apiVersion>=9?'解码 ':'约 ')+event.speed+' tokens/s':''));
      }
      if(event.done){
        if(actualEffort)stats+=' · 推理 '+effortNames[efforts.indexOf(actualEffort)];
        else if(request.thinking)stats+=' · 思考';
        stats+=' · 首字 '+first+' 秒';
        if(event.output)stats+=' · 输入 '+inputTokens+' / 输出 '+event.output+' tokens'+(event.speed?' · '+event.speed+' tokens/s':'');
        if(queueSeconds!==null&&queueSeconds>0)stats+=' · 排队 '+queueSeconds+' 秒';
        if(loadSeconds!==null&&loadSeconds>0)stats+=' · 加载 '+loadSeconds+' 秒';
        // v9 reports native llama.cpp timings; older backends remain compatible.
        const perf=event.performance;
        if(perf&&typeof perf==='object'){
          const timing=(key,label,zero=false)=>{
            const value=perf[key];
            if(Number.isFinite(value)&&(zero?value>=0:value>0))stats+=' · '+label+' '+value+' 秒';
          };
          timing('prepareSeconds','准备');
          timing('promptSeconds','预填充',true);
          if(Number.isInteger(perf.cachedPromptTokens)&&perf.cachedPromptTokens>=0)
            stats+=' · 缓存 '+perf.cachedPromptTokens+' tokens';
          timing('decodeSeconds','解码',true);
          timing('reasoningWaitSeconds','思考等待');
          timing('searchPlanSeconds','搜索规划');
          timing('searchLookupSeconds','联网');
        }
        if(event.reason==='length')stats+=' · 达到输出上限';
      }
      if(chat===owner)scheduleFollow();
    }
    try{
      const res=await modelResponse(request,ctl.signal);
      if(modern)await stream(res,update);
      else{update({delta:(await res.json()).answer});update({done:true});}
      if(state.task!==task)return;
      ctl.signal.throwIfAborted();
      if(!answer.trim())throw Error('模型没有返回内容。');
      const turn={q,answer,stats,model:actual,requestedModel:requested};
      if(sources.length){turn.searchCall=searchCall;turn.sources=sources;turn.stats+=' · 联网搜索';}
      if(request.searchHistory&&request.searchHistory.position>=2*eventCut)turn.referenceTurn=reference.index;
      task.checkpoint=null;
      owner.turns.push(turn);
      if(chat===owner){
        task.rows.forEach(row=>row.remove());
        render(turn,owner.turns.length-1);
      }
    }catch(err){
      if(state.task!==task)return;
      clearPending();p.classList.remove('typing');
      const message=task.stopped?'已停止生成':ctl.signal.aborted?'请求超时，请重试。':
        err.name==='Error'?err.message:'连接失败，请稍后重试。';
      task.checkpoint=null;
      owner.interrupted={q,answer,message};
      renderInterrupted(owner,prompt,p);
      state.draft=q;
      if(chat===owner){field.value=q;resize();}
    }finally{
      clearTimeout(timer);clearTimeout(idleTimer);
      if(state.task===task){
        state.task=null;
        sidebar();
        if(chat===owner){
          controls();scheduleFollow();
          if(dialog.open&&innerWidth>620&&session().follow&&
              (document.activeElement===send||document.activeElement===document.body))
            field.focus({preventScroll:true});
        }
      }
    }
  };
})();
