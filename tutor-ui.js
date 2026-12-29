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
  const send=$('aiSubmit'), save=$('aiSave'), key='pianopath.chat.v1';
  const fresh=()=>({name:'',turns:[]});
  let chats=[],chat,active,probe,info={},editing=null;
  try{
    const stored=JSON.parse(localStorage.getItem(key));
    if(Array.isArray(stored)){
      chats=stored.filter(c=>c&&Array.isArray(c.turns)&&typeof c.name==='string');
      save.checked=true;
    }
  }catch{}
  if(!chats.length)chats.push(fresh());
  chat=chats[0];
  function persist(){
    $('aiStorage').textContent=save.checked?'本机共享浏览器可见':'刷新后不保留';
    if(!save.checked)return;
    try{localStorage.setItem(key,JSON.stringify(chats));}
    catch{$('aiStorage').textContent='保存失败，请检查浏览器存储空间';}
  }
  save.onchange=()=>{
    if(!save.checked){
      try{localStorage.removeItem(key);}catch{save.checked=true;return;}
    }
    persist();
  };
  function el(tag,text='',cls=''){
    const node=document.createElement(tag);
    node.textContent=text;
    node.className=cls;
    return node;
  }
  function button(text,fn,title=text){
    const b=el('button',text);
    b.type='button';b.title=title;b.setAttribute('aria-label',title);b.onclick=fn;
    return b;
  }
  function sidebar(){
    $('aiList').replaceChildren(...chats.map(c=>{
      const row=el('div','',c===chat?'selected':'');
      row.append(button(c.name||'新对话',()=>openChat(c)),button('✎',()=>{
        const name=prompt('重命名对话',c.name);
        if(name?.trim()){c.name=name.trim().slice(0,60);sidebar();}
      },'重命名'),button('×',()=>{
        if(c.turns.length&&!confirm('删除这段对话？'))return;
        chats=chats.filter(item=>item!==c);
        if(!chats.length)chats.push(fresh());
        if(c===chat)openChat(chats[0]);else sidebar();
      },'删除对话'));
      return row;
    }));
    persist();
  }
  const comparing=()=>info.variants&&$('aiModel').value==='compare';
  $('aiModel').onchange=status;
  function status(){
    if(comparing()){
      mode.textContent='同题依次生成 · '+(info.seeded?'相同采样种子':'当前服务未固定种子')+' · 对比结果不自动加入上下文';
      return;
    }
    mode.textContent=info.stream==='ndjson'?'多轮对话 · 流式输出 · '+info.context+' tokens（含回复）':'当前服务为单轮模式 · 每条最多 100 字';
  }
  function busy(value){
    send.textContent=value?'停止':'发送';
    field.disabled=$('aiModel').disabled=$('aiThink').disabled=value;
  }
  function stop(){
    if(!active)return;
    active.abort();active=null;
    busy(false);
    feed.querySelector('.typing')?.classList.remove('typing');
    status();
  }
  function openChat(c){
    stop();editing=null;field.value='';chat=c;
    dialog.classList.remove('show-side');
    feed.replaceChildren();
    if(!c.turns.length){
      const welcome=el('div','','welcome');
      welcome.append(el('b','今天想聊点什么？'));
      for(const q of ['三连音怎么练？','怎样让左手伴奏轻一点？','帮我安排十分钟热身'])
        welcome.append(button(q,()=>{field.value=q;field.focus();}));
      feed.append(welcome);
    }
    c.turns.forEach(render);
    sidebar();status();bottom();field.focus();
  }
  function bottom(){feed.scrollTop=feed.scrollHeight;$('aiLatest').hidden=true;}
  const near=()=>feed.scrollHeight-feed.scrollTop-feed.clientHeight<70;
  feed.onscroll=()=>{$('aiLatest').hidden=near();};
  $('aiLatest').onclick=bottom;
  function bubble(student,text){
    const row=el('div','',student?'turn student':'turn guide');
    const body=el('div','','bubble'),content=el('div',text,'aiText');
    body.append(content);row.append(body);feed.append(row);
    return content;
  }
  function edit(i,submit){
    if(active)return;
    editing=i;field.value=chat.turns[i].q;
    mode.textContent='将从此处创建新分支，原对话保留 · Esc 取消';
    field.focus();
    if(submit)$('aiForm').requestSubmit();
  }
  const labels={base:'Qwen3 · 原版',piano:'PianoLM · LoRA'};
  function panels(){
    const box=el('div','','aiPair');
    const cells=['base','piano'].map(id=>{
      const card=el('div','','bubble');
      const content=el('div','等待生成…','aiText');
      card.append(el('strong',labels[id]),content);
      box.append(card);
      return content;
    });
    feed.append(box);
    return cells;
  }
  function continueWith(i,result){
    if(active)return;
    const turns=structuredClone(chat.turns.slice(0,i));
    turns.push({q:chat.turns[i].q,answer:result.answer,stats:result.stats});
    chats.unshift({name:chat.name.slice(0,28)+' · '+labels[result.variant],turns});
    $('aiModel').value=result.variant;
    openChat(chats[0]);
  }
  function render(t,i){
    const q=bubble(true,t.q);
    q.after(button('编辑',()=>edit(i,false)));
    if(t.pair){
      const cells=panels();
      cells.forEach((cell,j)=>{
        const result=t.pair[j];
        if(!result)cell.textContent="未生成";
        else if(result.answer)renderAnswer(result,i,cell,true);
        else cell.textContent=result.error;
      });
      return;
    }
    renderAnswer(t,i,bubble(false,''),false);
  }
  function renderAnswer(t,i,a,paired){
    a.textContent='';
    a.classList.add('formatted');
    try{a.innerHTML=window.renderPianoMarkdown(t.answer);}catch{a.textContent=t.answer;}
    const actions=el('div','','aiActions');
    const copy=button('复制',async()=>{
      try{await navigator.clipboard.writeText(t.answer);copy.textContent='已复制';}
      catch{copy.textContent='复制失败';}
    });
    actions.append(copy,paired?button('沿此回答继续',()=>continueWith(i,t)):button('重新生成',()=>edit(i,true)));
    for(const value of ['赞','踩']){
      const b=button(value,()=>{
        t.vote=t.vote===value?'':value;
        actions.querySelectorAll('[aria-pressed]').forEach(item=>item.setAttribute('aria-pressed',String(item.textContent===t.vote)));
        persist();
      });
      b.setAttribute('aria-pressed',String(t.vote===value));actions.append(b);
    }
    a.after(el('small',t.stats),actions);
  }
  $('aiNew').onclick=()=>{chats.unshift(fresh());openChat(chats[0]);};
  $('aiMain').addEventListener('click',e=>{if(e.target===$('aiMain'))dialog.classList.remove('show-side');});
  $('aiMenu').onclick=()=>dialog.classList.toggle('show-side');
  $('aiFull').onclick=()=>{$('aiFull').textContent=dialog.classList.toggle('windowed')?'全屏':'窗口';};
  $('aiClose').onclick=()=>dialog.close();
  dialog.onclose=()=>{probe?.abort();probe=null;stop();};
  $('aiOpen').onclick=async()=>{
    dialog.showModal();
    if(!feed.childElementCount)openChat(chat);
    field.focus();send.disabled=true;
    mode.textContent='正在连接在线知音…';
    const ctl=probe=new AbortController();
    const timer=setTimeout(()=>ctl.abort(),5000);
    try{
      const res=await fetch(new URL('/health',new URL(window.PIANO_QWEN_URL,location.href)),{
        signal:ctl.signal,credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'});
      const data=await res.json();
      if(probe===ctl)info=data;
    }catch{if(probe===ctl)info={};}
    finally{
      clearTimeout(timer);
      if(probe===ctl){
        $('aiOptions').hidden=!info.variants;
        field.maxLength=info.stream==='ndjson'?32768:100;
        send.disabled=false;status();
      }
    }
  };
  field.onkeydown=e=>{
    if(e.key==='Escape'&&editing!==null){
      e.preventDefault();editing=null;field.value='';status();
    }
    if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){
      e.preventDefault();if(!send.disabled)$('aiForm').requestSubmit();
    }
  };
  async function stream(res,update){
    const reader=res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer='';
    try{
      while(true){
        const part=await reader.read();
        if(part.done)throw Error('回答中断，请重试。');
        const lines=(buffer+part.value).split('\n');
        buffer=lines.pop();
        for(const line of lines){
          if(!line.trim())continue;
          const event=JSON.parse(line);
          if(event.error)throw Error(({context:'问题超出上下文，请缩短。',queue_timeout:'排队超时，请稍后重试。'})[event.error]||'回答中断，请重试。');
          update(event);
          if(event.done)return;
        }
      }
    }finally{reader.cancel().catch(()=>{});}
  }
  $('aiForm').onsubmit=async e=>{
    e.preventDefault();
    if(active){stop();field.focus();return;}
    const q=field.value.trim();
    if(!q||send.disabled)return;
    if(editing!==null){
      const branch={name:chat.name.slice(0,28)+' · 分支',turns:structuredClone(chat.turns.slice(0,editing))};
      chats.unshift(branch);openChat(branch);
    }
    const ctl=active=new AbortController();
    const pair=comparing();
    feed.querySelector('.welcome')?.remove();
    const prompt=bubble(true,q);
    const cells=pair?panels():[bubble(false,'正在连接…')];
    const container=cells[0].closest(pair?'.aiPair':'.turn');
    container.classList.add('typing');
    field.value='';busy(true);bottom();
    const modern=info.stream==='ndjson';
    const messages=chat.turns.filter(t=>!t.pair).slice(-100).flatMap(t=>[{role:'user',content:t.q},{role:'assistant',content:t.answer}]);
    messages.push({role:'user',content:q});
    while(messages.length>1&&new Blob([JSON.stringify(messages)]).size>155000)messages.splice(0,2);
    const seed=pair&&info.seeded?crypto.getRandomValues(new Uint32Array(1))[0]>>>1:null;
    const variants=pair?['base','piano']:[info.variants?$('aiModel').value:'piano'];
    const thinking=$('aiThink').checked;
    async function generate(variant,p){
      const start=performance.now();
      const request=modern?{stream:true,messages}:{q};
      if(modern&&info.variants)Object.assign(request,{variant,thinking});
      if(seed!==null)request.seed=seed;
      let answer='',first='',inputTokens=0,stats=request.variant==='base'?'Qwen3 原版':'PianoLM';
      if(request.thinking)stats+=' · 思考';
      function update(event){
        if(active!==ctl)return;
        const follow=near();
        if(event.queue)p.textContent='等待中 · 前方 '+event.queue+' 个请求';
        if(event.tokens){
          inputTokens=event.tokens;
          mode.textContent='上下文 '+event.tokens+' / '+info.context+' tokens'+(event.removed?' · 已省略 '+event.removed+' 轮':'');
          p.textContent=request.thinking?'正在思考…':'正在生成…';
        }
        if(event.delta){
          if(!first)first=((performance.now()-start)/1000).toFixed(2);
          answer+=event.delta;p.textContent=answer;
          mode.textContent='首字 '+first+' 秒'+(event.speed?' · 约 '+event.speed+' tokens/s':'');
        }
        if(event.done){
          stats+=' · 首字 '+first+' 秒';
          if(event.output)stats+=' · 输入 '+inputTokens+' / 输出 '+event.output+' tokens · '+event.speed+' tokens/s';
          if(event.reason==='length')stats+=' · 达到输出上限';
        }
        if(follow)bottom();
      }
      const res=await fetch(window.PIANO_QWEN_URL,{
        method:'POST',credentials:'omit',referrerPolicy:'no-referrer',signal:ctl.signal,
        headers:{'Content-Type':'application/json'},body:JSON.stringify(request)
      });
      if(!res.ok)throw Error(({429:'模型忙，请稍后重试。',413:'消息超出上下文，请缩短问题。',422:'旧版服务未返回回答。',400:'消息格式不支持，请修改内容。'})[res.status]||'在线知音暂不可用。');
      if(modern)await stream(res,update);
      else{update({delta:(await res.json()).answer});update({done:true});}
      if(active!==ctl)return;
      if(!answer.trim())throw Error('模型没有返回内容。');
      stats+=' · 总计 '+((performance.now()-start)/1000).toFixed(2)+' 秒';
      if(seed!==null)stats+=' · 种子 '+seed;
      return {variant,answer,stats};
    }
    const results=[];
    try{
      for(const [j,variant] of variants.entries()){
        const timer=setTimeout(()=>ctl.abort(),420000);
        const p=cells[j];
        p.classList.add('typing');
        try{
          const result=await generate(variant,p);
          if(active!==ctl)return;
          results.push(result);
        }catch(err){
          if(active!==ctl)return;
          const error=ctl.signal.aborted?'请求超时，请重试。':err.name==='Error'?err.message:'连接失败，请稍后重试。';
          p.textContent=error;
          results.push({variant,error});
          if(ctl.signal.aborted||!pair)break;
        }finally{
          clearTimeout(timer);p.classList.remove('typing');
        }
      }
      if(!results.some(r=>r.answer)){field.value=q;return;}
      const follow=near(),scroll=feed.scrollTop;
      prompt.closest('.turn').remove();container.remove();
      const turn=pair?{q,pair:results}:{q,...results[0]};
      chat.turns.push(turn);if(!chat.name)chat.name=q.slice(0,32);
      render(turn,chat.turns.length-1);sidebar();
      if(follow)bottom();else feed.scrollTop=scroll;
    }finally{
      container.classList.remove('typing');
      if(active===ctl){stop();if(innerWidth>620)field.focus();}
      else if(container.isConnected)container.append(el('small','已停止生成'));
    }
  };
})();
