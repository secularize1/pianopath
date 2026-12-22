(() => {
  const el = id => document.getElementById(id);
  const modal = el('tutor'), field = el('tutorInput'), answer = el('tutorAnswer'), links = el('tutorLinks');
  const search = el('tutorSearch');
  let pending;
  function node(tag, text) {
    const item = document.createElement(tag);
    item.textContent = text;
    return item;
  }
  function external(title, href) {
    const link = node('a',title+' ↗');
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  }
  function cancel() {
    pending?.abort();
    pending = null;
    search.disabled = false;
    links.replaceChildren();
  }
  function home() {
    answer.replaceChildren(node('p','本机可查 '+window.PIANO_KNOWLEDGE.length+' 条教学卡，还能计算音阶、和弦、转位和谱位。无需下载模型。'));
  }
  function lookup() {
    cancel();
    const q = field.value.trim();
    if (!q) { home(); field.focus(); return; }
    const cards = window.PianoTutor.lookup(q);
    answer.replaceChildren();
    if (!cards.length) answer.append(node('p','本地还没有匹配的答案。试试“G7 第一转位”或用简短关键词联网查资料。'));
    for (const {category,title,answer:body,tip} of cards) {
      const card = node('article','');
      card.append(node('small','本地  /  '+category),node('h3',title),node('p',body));
      if (tip) card.append(node('div',tip));
      answer.append(card);
    }
    if (window.PianoTutor.danger(q)) {search.disabled=true; return;}
    const videos=window.PIANO_DATA.resources.videos;
    const keyword=q.replace(/怎么|如何|教学|视频|教程|练习|[？?]/g,'').trim().toLowerCase();
    if (keyword.length>=2) {
      const matches=videos.filter(v=>v.url?.startsWith('https://') &&
        [v.title,v.creator,...(v.topics||[])].some(t=>t?.toLowerCase().includes(keyword))).slice(0,2);
      if (matches.length) {
        const aside=node('aside','');
        aside.append(node('small','教学库 · 站外原课'));
        for(const video of matches) aside.append(external(video.title,video.url));
        if(!cards.length) answer.replaceChildren();
        answer.append(aside);
      }
    }
    field.blur();
    modal.scrollTop=0;
  }
  async function online() {
    const q=field.value.trim();
    if (!q) {field.focus(); field.reportValidity(); return;}
    if (window.PianoTutor.danger(q)) {lookup(); return;}
    cancel();
    const request=new AbortController();
    pending=request;
    const timeout=setTimeout(()=>request.abort(),7500);
    const encoded=encodeURIComponent(q);
    const results=node('section','正在查找中文维基百科条目…');
    const more=node('div','');
    more.append(external('百度搜索','https://www.baidu.com/s?wd='+encoded),
      external('哔哩哔哩','https://search.bilibili.com/all?keyword='+encoded));
    links.append(more,results);
    search.disabled=true;
    try {
      const options={signal:request.signal,credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store'};
      const response=window.PIANO_BACKEND_AVAILABLE
        ? await fetch('/api/tutor/web',{...options,method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({q})})
        : await fetch('https://zh.wikipedia.org/w/rest.php/v1/search/page?q='+encoded+'&limit=5',options);
      if (!response.ok) throw new Error('offline');
      const {pages}=await response.json();
      if (pending!==request) return;
      if (!Array.isArray(pages)) throw new Error('format');
      results.replaceChildren(node('small',pages.length?'中文维基百科 · 外部资料 · CC BY-SA':'没有匹配条目，试试上方其他搜索入口。'));
      for (const page of pages.slice(0,5)) {
        if (typeof page?.title!=='string'||!page.title) continue;
        const link=external(page.title,'https://zh.wikipedia.org/wiki/'+encodeURIComponent(page.title));
        link.append(node('p',String(page.excerpt||'').replace(/<[^>]*>/g,'').slice(0,180)));
        results.append(link);
      }
    } catch {
      if (pending===request) results.textContent='暂时无法连接百科。可换用上方搜索入口，本地查仍可使用。';
    } finally {
      clearTimeout(timeout);
      if (pending===request) {pending=null; search.disabled=false;}
    }
  }
  el('tutorOpen').addEventListener('click',()=>{
    modal.showModal();
    modal.scrollTop=0;
    field.focus();
    field.select();
  });
  el('tutorClose').onclick=()=>modal.close();
  modal.addEventListener('close',()=>{cancel();field.value='';home();});
  modal.addEventListener('keydown',event=>event.stopPropagation());
  field.addEventListener('input',()=>{cancel();home();});
  el('tutorForm').onsubmit=event=>{event.preventDefault();lookup();};
  el('tutorChips').onclick=event=>{
    if (event.target.tagName==='BUTTON') {field.value=event.target.textContent;lookup();}
  };
  search.onclick=online;
  home();
})();
