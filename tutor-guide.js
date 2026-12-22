(() => {
  const followups = new Map([
  [
    "右手音阶穿指总有重音",
    [
      "还是能听见重音。",
      "先只练换指的两个音，轻弹第二音，再把前后两音接回去，保持手腕自然。"
    ]
  ],
  [
    "左手伴奏盖住旋律",
    [
      "左手一轻就漏音。",
      "单独弹左手，先找到每个音都能发声的轻力度，再只加右手每拍的旋律音。"
    ]
  ],
  [
    "踏板踩得很浑",
    [
      "抬踏板时声音断了。",
      "保持新和弦的琴键按下再换踏板，先慢练两次换和弦，只听衔接处。"
    ]
  ],
  [
    "弹和弦总有一个音慢一点",
    [
      "小指还是晚。",
      "单练小指和另一个手指的双音，先接触键面再同时弹，稳定后补回第三音。"
    ]
  ],
  [
    "大跳总是找不到落点",
    [
      "一加速就跳偏。",
      "先保留移动后的停顿，把看向目标的时间提前到前一个音刚弹完，再逐渐缩短停顿。"
    ]
  ],
  [
    "弹断奏手很僵",
    [
      "听起来又短又砸。",
      "把力度放轻，指尖先贴键再弹，试着用相同的力度交替弹长音和短音。"
    ]
  ],
  [
    "连奏中间总有缝",
    [
      "现在两个音粘在一起。",
      "慢弹两个音，把前一个手指离键的时刻稍微提前，听到清楚的交接再加第三音。"
    ]
  ],
  [
    "练着练着就抢拍",
    [
      "最后一拍总是提前。",
      "只循环最后一拍到下一小节第一拍，口数细分拍，把最后一拍的时值留足。"
    ]
  ],
  [
    "遇到休止符总是少停",
    [
      "停完我又进晚了。",
      "把休止前一拍和后一拍放在一起练，休止时手提前移到下一音的位置。"
    ]
  ],
  [
    "读谱时老低头",
    [
      "曲子里有大跳怎么办？",
      "提前标出大跳的目标音，允许在跳跃前短暂看键盘，落稳后把视线移回谱面。"
    ]
  ],
  [
    "弹错就从头开始",
    [
      "单练会了，接回去又错。",
      "换三个不同的起点进入难点，先不提速，找出哪一个衔接最容易让你停下。"
    ]
  ],
  [
    "背谱时突然断片",
    [
      "右手记住了，左手忘。",
      "先写下每个起点的低音，单弹低音并唱旋律，再恢复完整伴奏。"
    ]
  ],
  [
    "弱奏总是弹不响",
    [
      "只有无名指容易漏音。",
      "用相邻两个手指轮流慢弹，先让两个音都能听清，再一起减弱，不强抬手指。"
    ]
  ],
  [
    "弹琴时肩膀越抬越高",
    [
      "一到难点又耸肩。",
      "把难点缩到两个音，弹之前呼气，弹完就停。若有疼痛，先停止练习。"
    ]
  ],
  [
    "八度够不到怎么办",
    [
      "谱子要求同时响。",
      "看看另一只手能否接其中一个音。若两手都忙，和老师商量替代版本，不要强行扩张。"
    ]
  ],
  [
    "同音反复越弹越卡",
    [
      "慢速可以，快了就卡。",
      "每次只弹两下再休息，试试交替用两个手指，确认琴键能回升后再串成四下。"
    ]
  ],
  [
    "渐强时总会加速",
    [
      "换回曲子就加速。",
      "先只弹原曲每拍第一个音做渐强，再逐拍恢复其余音，保持节拍器速度不变。"
    ]
  ],
  [
    "弹琶音时手指总够不到下一音",
    [
      "两组之间总有停顿。",
      "只练上一组最后一音和下一组第一音，提前看落点，连接顺畅后各加一个音。"
    ]
  ],
  [
    "两手交叉时总撞在一起",
    [
      "上面的手落错了。",
      "先让下方的手停在目标位置，上方的手单独练移动和落键，再合起来。"
    ]
  ],
  [
    "换行看谱时总停顿",
    [
      "眼睛找不到下一行。",
      "给下一行开头做标记，在上一行最后一拍之前预看新起点。"
    ]
  ],
  [
    "弱起小节进不准",
    [
      "一弹就把弱起弹重。",
      "先轻唱弱起，把重心放到后面第一拍，再用一个键模仿这个强弱关系。"
    ]
  ],
  [
    "弹装饰音会拖拍",
    [
      "不知道该从哪里挤时间。",
      "先核对谱例和版本。标出必须对齐的拍点，再决定装饰音与主音各用多少时值。"
    ]
  ],
  [
    "反复记号容易走错",
    [
      "第二遍又进了一房。",
      "单独练分岔前一拍直接接二房，重复几次再从反复开始处试。"
    ]
  ],
  [
    "手指换位后丢了节拍",
    [
      "要不要缩短前一个音？",
      "先看谱面时值和奏法，尽量保持原时值。可先无声预演移动路径，再降低速度试。"
    ]
  ],
  [
    "谱面临时升降总漏",
    [
      "隔了一个八度也要跟着变吗？",
      "通常临时记号只管本小节内相同八度的同名音，其他八度看各自记号和调号。"
    ]
  ],
  [
    "附点总弹成平均两音",
    [
      "短音落在第三格。",
      "先用手拍出四格，口念一、二、三、短，只在第一和第四格按键。"
    ]
  ],
  [
    "左手休止时右手也停",
    [
      "左手回来时右手抢了。",
      "把左手重新进入前后一拍圈起来，放慢，在共同拍点对齐后再接回。"
    ]
  ],
  [
    "同音连线总是重复弹",
    [
      "延音线跨了小节。",
      "继续按住到连线结束，在小节线上照常数下一小节第一拍，不要重新按键。"
    ]
  ],
  [
    "左手旋律被右手盖住",
    [
      "右手和弦很重。",
      "先只加右手每个和弦的一个音，保持左手的句子，再逐个补进其余和弦音。"
    ]
  ],
  [
    "弹渐弱最后几音消失",
    [
      "最后一下总没声音。",
      "先单弹末音三次，让它每次都响，再从倒数第二音接到它。"
    ]
  ],
  [
    "重复段落每次都一样",
    [
      "谱面没有写不同力度。",
      "可以试录两种层次，比较哪种更能表达句子的起伏，保留符合风格的版本。"
    ]
  ],
  [
    "慢练没问题提速就错",
    [
      "提了一点就乱了。",
      "退回稳定速度，找出第一个错音，只把它前后两个动作连成短组练。"
    ]
  ],
  [
    "看谱总看错升号调号",
    [
      "碰见还原号呢？",
      "在它的有效范围内按还原后的音弹，下一小节再按调号检查，注意跨小节的延音线。"
    ]
  ],
  [
    "练复调听不见内声部",
    [
      "三声部加起来又丢了。",
      "先把外声部缩成每拍的骨干音，保留完整内声部，再逐步恢复其他音。"
    ]
  ],
  [
    "曲尾总是突然结束",
    [
      "两手放键不齐。",
      "若谱面要求同时结束，单练末和弦，口数时值并用同一个手势离键。"
    ]
  ],
  [
    "和弦转换很慢",
    [
      "没有共同音。",
      "先选最近的一个目标音当定位点，再围绕它找到其余音，手掌不要一直绷住。"
    ]
  ],
  [
    "踏板越踩越深",
    [
      "电子琴没有变化。",
      "查踏板型号和电子琴设置，开关式踏板通常只有开和关，先练清楚的全换踏板。"
    ]
  ],
  [
    "两拍一组老弹成三拍",
    [
      "拍单位也变了。",
      "先查谱上有无速度换算标记，把前后各一小节按共同细分写出来再练。"
    ]
  ],
  [
    "视奏遇错就卡住",
    [
      "整小节都跟丢了。",
      "先跳到下一条小节线，找到低音或旋律起点，跟着拍子从那里进入。"
    ]
  ],
  [
    "节拍器一关就不稳",
    [
      "没有静音功能。",
      "录下自己关掉节拍器后的四小节，再跟原速度的节拍器回放对照。"
    ]
  ]
]);
  followups.set('三连音怎么弹匀？',['最后一个音总是抢拍。','先只拍每组的第一下，嘴里不停地匀速念“一二三”。再把第二、第三下轻轻补进去，下一组的“一”要落在节拍器上。']);
  followups.set('两手合起来就乱怎么办？',['合手还是跟不上。','把左手缩到第一个低音，右手只弹前三个音。第一下同时落键，后两下保持左手不动。连续三遍稳定再多加一个低音。']);
  const facts = {
    '致爱丽丝':'《致爱丽丝》是贝多芬的 a 小调钢琴小品，作品编号 WoO 59。开头的 E 和 D♯ 只差半音，可以先单练这两个键。',
    '小星星变奏曲':'莫扎特的《小星星变奏曲》K.265 包含主题和十二段变奏。先唱出主题，再听每段变奏把旋律藏在了哪里。',
    '绿袖子':'《绿袖子》是英国传统民歌，作者没有定论。先唱旋律，留意弱起音怎样引向第一拍。',
    '欢乐颂':'常见钢琴简谱《欢乐颂》的旋律来自贝多芬第九交响曲末乐章。移到 C 大调后，可以先弹 E E F G。',
    '哈农':'哈农是《钢琴练指法》的作者。初练时先选一个短音型，单手慢弹，听每个音的音量是否均匀。手腕紧张就停下来。',
    '车尔尼':'车尔尼是奥地利钢琴家和教育家。初学可以从作品 599 中挑一小段，先分手读准音和节奏。',
    '费迪南德·拜厄':'拜厄的《钢琴基本教程》作品 101 适合入门。先辨认每行的谱号和起始音，再分手数拍。',
    '贝多芬':'贝多芬是德国作曲家，写有 32 首编号钢琴奏鸣曲。可以从《月光》奏鸣曲第一乐章听起，找出持续的三连音。',
    '肖邦':'肖邦是波兰作曲家和钢琴家。听他的夜曲时，可以分别跟唱右手旋律、轻拍左手伴奏。',
    '莫扎特':'莫扎特是古典主义时期的作曲家。可以听他的 C 大调钢琴奏鸣曲 K.545，分辨旋律和分解和弦伴奏。',
    '约翰·塞巴斯蒂安·巴赫':'巴赫是巴洛克时期的作曲家。听他的二部创意曲时，可以先跟一个声部，再听另一个声部怎样回应。'
  };
  // Search only approved topic names. Never pass a conversation to a search provider.
  const topics = [
    [/三连音|三联音|三連音/,'三连音','連音 (節奏)|连音 (节奏)|三连音|三連音'],
    [/切分/,'切分音'], [/节拍器|BPM/i,'节拍器','節拍器'],
    [/踏板/,'延音踏板','延音踏板|鋼琴踏板','pedal-domestic'],
    [/视奏|视谱/,'视奏','視奏','yumu-sight'],
    [/谱号/,'谱号','譜號','yumu-sight'],
    [/五线谱|读谱|看谱/,'五线谱','五線譜','yumu-sight'],
    [/拍号|[346]\/[48]/,'拍号','拍號'],
    [/休止/,'休止符'], [/附点/,'附点音符','附點音符'],
    [/琶音|分解和弦/,'琶音'], [/转位/,'和弦转位','和弦轉位|转位|轉位','bill-chords'],
    [/属七|七和弦/,'七和弦','屬七和弦|属七和弦','bill-chords'],
    [/和弦|[A-G]m?7/i,'和弦','和弦 (音乐)|和弦 (音樂)','bill-chords'],
    [/半音|全音|音程/,'音程'], [/十二平均律/,'十二平均律'],
    [/音阶|大调|小调/,'音阶','音階','pianote-scales'],
    [/中央\s*C/i,'中央C','中央 C|C (音名)','nainai-foundations'],
    [/哈农|哈農/,'哈农','夏尔-路易·哈农|夏爾-路易·哈農','xin-hanon'],
    [/拜厄/,'费迪南德·拜厄','費迪南德·拜厄','xin-beyer'],
    [/车尔尼/,'车尔尼','卡尔·车尔尼|卡爾·徹爾尼|卡爾·車爾尼'],
    [/致爱丽丝/,'致爱丽丝','致愛麗絲'], [/欢乐颂/,'欢乐颂','歡樂頌|欢乐颂 (贝多芬)|歡樂頌 (貝多芬)'],
    [/小星星/,'小星星变奏曲','小星星變奏曲'], [/绿袖子/,'绿袖子','綠袖子'],
    [/月光奏鸣曲/,'第14号钢琴奏鸣曲 (贝多芬)','第14號鋼琴奏鳴曲 (貝多芬)'],
    [/贝多芬/,'贝多芬','路德维希·范·贝多芬|路德維希·范·貝多芬'],
    [/肖邦|萧邦/,'肖邦','弗雷德里克·肖邦|弗雷德里克·蕭邦'],
    [/巴赫/,'约翰·塞巴斯蒂安·巴赫','約翰·塞巴斯蒂安·巴赫|約翰·塞巴斯蒂安·巴哈'],
    [/莫扎特/,'莫扎特','沃尔夫冈·阿玛多伊斯·莫扎特|沃尔夫冈·阿马德乌斯·莫扎特|沃爾夫岡·阿瑪迪斯·莫札特'],
    [/即兴伴奏/,'即兴伴奏','','xiaohui-accompany'],
    [/坐姿|琴凳/,'','','hoffman-posture'],
    [/双手|合手|两手|左右手/,'','','jazer-hands'],
    [/^钢琴$|^什么是钢琴/,'钢琴','鋼琴','nainai-foundations']
  ];
  function topicFor(q) {
    const match=topics.find(([pattern])=>pattern.test(q));
    if (!match) return null;
    const [,query,aliases='',id]=match;
    return {query,titles:[query,...aliases.split('|')].filter(Boolean),id};
  }

  function filterPages(topic,pages) {
    const clean=s=>s.replace(/[\s·・.－-]/g,'').toLowerCase();
    const titles=topic.titles.map(clean);
    const required={'和弦转位':/和弦.{0,6}[转轉]位|三和弦|七和弦/,'三连音':/三[连連]音/,'欢乐颂':/貝多芬|贝多芬|交[響响]曲/,'中央C':/中央/i}[topic.query];
    return pages.filter(p=>typeof p?.title==='string' && titles.includes(clean(p.title))
      && typeof p.excerpt==='string' && p.excerpt.trim()
      && !/消歧义|消歧義|可以指[：:]|电视剧|電視劇/.test(p.excerpt))
      .map(p=>{
        const plain=p.excerpt.replace(/<[^>]*>/g,'').replace(/&quot;/g,'"').replace(/&amp;/g,'&');
        const sentences=plain.match(/[^。！？]+[。！？]?/g)||[];
        const line=sentences.find(s=>required?required.test(s):titles.some(t=>clean(s).includes(t))) || (required?'':plain);
        const useful=line.length>=14 && line.length<=140 && !/如下表|播放此|音程系数|演奏第二部分|^应 |^拍以/.test(line);
        return {title:p.title,text:useful?line.trim():'',matched:!!line};

      }).filter(p=>p.matched).slice(0,1);
  }
  const names='C C# D D# E F F# G G# A A# B'.split(' ');
  const pitch=m=>names[m%12]+(Math.floor(m/12)-1);
  function playable(card) {
    if (/中央 C 在哪里/.test(card.title)) return {notes:[60],labels:['C4']};
    if (/三连音怎么/.test(card.title)) return {notes:[60,60,60,62,62,62],period:333};
    if (card.category!=='乐理计算') return;
    const staff=card.answer.match(/· ([A-G])([2-5])$/);
    if(staff) return {notes:[12*(+staff[2]+1)+names.indexOf(staff[1])]};
    const labels=card.answer.split(/\s+/);
    if(!labels.every(n=>/^[A-G][b#]*$/.test(n)))return;
    const down=card.title.includes('下行');
    const notes=[];
    for(const label of labels) {
      let n=60+names.indexOf(label[0])+[...label.slice(1)].reduce((a,b)=>a+(b==='#'?1:-1),0);
      if(notes.length) {
        if(down) while(n>=notes.at(-1))n-=12;
        else while(n<=notes.at(-1))n+=12;
      }
      notes.push(n);
    }
    if(down)while(notes.at(-1)<60) notes.forEach((n,i)=>notes[i]=n+12);
    return {notes,labels,chord:labels.length<=4};
  }
  function follow(q,prev) {
    if(!prev?.card)return q;
    const title=prev.card.title;
    const key=title.match(/^([A-G][b#]?)[ ](大调|自然小调|和声小调|旋律小调)/);
    const direction=q.match(/下行|上行|往下|往上|反过来/);
    const inv=q.match(/第?[一二三123]转位|原位/);
    const degree=q.match(/(?:[ivIV]+°?|[一二三四五六七1-7])级/);
    if (key && !/[A-G][b#]?(?:大调|小调)/i.test(q)) {
      const base=key[1]+key[2];
      if (degree) return base+q;
      if (/属七|主和弦|下属和弦|属和弦/.test(q))return base+q;
      if (/八度|指法|上行|下行|往上|往下|反过来|^(?:那|换成)?[左右]手[呢吗？?]*$/.test(q) && !inv) {
        const down=direction ? /反过来/.test(q)?!title.includes('下行'):/下/.test(q) :title.includes('下行');
        return base+(/两|二|2/.test(q)||(!/八度/.test(q)&&title.includes('2 个'))?'两个八度':'')+(down?'下行':'上行')+'指法';
      }
    }
    if (inv && prev.play?.chord&&!/[A-G][b#]?(?:大|小|m|7)/i.test(q)) return title.split(' · ')[0]+inv[0];
    return q;
  }
  function respond(text,prev) {
    const raw=text.normalize('NFKC').replace(/\s/g,'');
    const atRisk=window.PianoTutor.danger(raw)||/手.{0,5}没知觉|小臂针扎|手指不舒服/.test(raw)
      || (prev?.risk && /还|继续|恢复|再弹|休息|分钟|练吗/.test(raw));
    if(atRisk) {
      const c=window.PianoTutor.lookup('手指发麻')[0];
      return {risk:true,body:c.answer+'\n'+c.tip};
    }
    if (/^(?:你好|嗨|您好|知音|在吗|你会什么|你能做什么)[?!。]*$/.test(raw))return {body:'想试试琴键吗？问我“中央 C 在哪”，或说“带我练今天的课”。如果有某一小节总弹不好，也可以描述一下你卡在哪里。'};
    if (/^(?:我想学钢琴|怎么开始|从哪里开始|今天要做什么|(?:可以|能|请)?带我练(?:琴|习)?(?:吗|吧)?)[?!。]*$/.test(raw))return {lesson:true};
    if (/^(?:今天|这节|这堂|本节|这次|这周|本周|我的课|课程|学习路径|带我练|跟我练|开始上课|下一步)/.test(raw)&&/学|练什么|练啥|带我练|跟我练|课|目标|安排|下一步|过关/.test(raw))return {lesson:true};
    if(prev?.card && (/^(再说|具体|怎么练|没懂|还是|然后|接下来|再讲|有点难|简单点|慢一点|能举例)/.test(raw)||raw===prev.extra?.[0].normalize('NFKC').replace(/\s/g,''))) {
      const body=prev.extra?.[1]||prev.card.tip||prev.card.answer;
      return {...prev,body,topic:null,extra:null};
    }
    if (prev?.play && /^(?:听听|示范|弹一下|让我练|跟弹|再来一遍|怎么弹|练一下)/.test(raw))return {...prev,topic:null,body:'先听音序，再按亮起的键试一遍。'};
    if (/^(如何慢练|怎么慢练|慢练怎么练|慢练)[?。]*$/.test(raw))return {body:'挑出最容易停下来的两拍。速度降到能连弹三遍都准确，再把前后各一拍接回来。最后每次只加 2 到 4 BPM。',topic:topicFor('节拍器')};
    const q=follow(raw.replace(/左手和右手|右手和左手/,'双手').replace(/双手配合不好/,'双手配合'),prev);
    const card=window.PianoTutor.lookup(q)[0];
    const topic=topicFor(q)||topicFor(card?.title||'');
    if (!card && facts[topic?.query])return {topic,body:facts[topic.query]};
    if (!card) return {topic,body:topic?'我找到了相关的学习主题，先看看下面的资料。':'我还没找到可靠的对应内容。可以告诉我具体的调名、音符，或是哪一步遇到了困难？例如「D 大调 vi 级第二转位」。'};
    const play=playable(card);
    let body=card.answer;
    if (card.category==='乐理计算') body=card.title+'\n'+body;
    if (card.tip) body+='\n'+card.tip;
    const hand=raw.match(/[左右]手/) || (/^(?:那)?(?:下行|上行|两个八度|一个八度|反过来)/.test(raw) && prev?.hand);
    if(play && hand && !/左右手|双手|两手/.test(raw) && /左手 +[1-5]/.test(body)) {
      body=body.split('\n').filter(line=>!line.startsWith(hand[0]==='左手'?'右手':'左手')).join('\n').replace('两行均','指法');
    }
    return {card,play,topic,body,hand:hand && !/左右手|双手|两手/.test(raw)?[hand[0]]:null,extra:followups.get(card.title)};
  }
  window.PianoGuide={respond,topicFor,filterPages,pitch};
})();
