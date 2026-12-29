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
  function offerQwen(body,text) {
    const note=element('p','web-note','试用功能，回答可能有误。点击后仅发送本条问题给知音服务器。');
    const ask=button('问在线知音',async ()=>{
      ask.disabled=true;
      note.textContent='在线知音正在回答…';
      const controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(),120000);
      try {
        const response=await fetch(window.PIANO_QWEN_URL,{
          method:'POST',credentials:'omit',referrerPolicy:'no-referrer',signal:controller.signal,
          headers:{'Content-Type':'application/json'},body:JSON.stringify({q:text})
        });
        if(!response.ok) {
          note.textContent=response.status===429?'模型忙，请稍后重试。':response.status===422?'模型未给出可靠回答，请参考上方内容。':'在线知音暂不可用。';
          return;
        }
        const {answer}=await response.json();
        if(typeof answer!=='string'||!answer.trim())throw new Error('Empty answer');
        note.textContent='Qwen3-0.6B · 仅供参考\n'+answer;
        ask.hidden=true;
      } catch {
        note.textContent='在线知音没有响应，请稍后重试。';
      } finally {
        clearTimeout(timer);
        ask.disabled=false;
      }
    });
    actions(body,ask);
    body.append(note);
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
    if(window.PIANO_QWEN_URL)offerQwen(body,text);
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
