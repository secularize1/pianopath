// 音名按谱面拼写。无模型、无远程依赖。
(() => {
  const letters = 'CDEFGAB', natural = [0, 2, 4, 5, 7, 9, 11];
  const scales = {
    大调: [0,2,4,5,7,9,11], 自然小调: [0,2,3,5,7,8,10],
    和声小调: [0,2,3,5,7,8,11], 旋律小调: [0,2,3,5,7,9,11]
  };
  const chords = {
    大三: [0,4,7], 小三: [0,3,7], 减三: [0,3,6], 增三: [0,4,8],
    属七: [0,4,7,10], 大七: [0,4,7,11], 小七: [0,3,7,10], 减七: [0,3,6,9], 半减七: [0,3,6,10]
  };
  const degrees = ['I','II','III','IV','V','VI','VII'];
  const positions = ['原位','第一转位','第二转位','第三转位'];
  const norm = q => q.normalize('NFKC').replace(/\s/g,'').replaceAll('♯','#').replaceAll('♭','b');
  function spell(key, offsets, step) {
    const root = letters.indexOf(key[0]);
    const pitch = natural[root] + (key[1] === '#' ? 1 : key[1] === 'b' ? -1 : 0);
    return offsets.map((offset, i) => {
      const j = root + step * i;
      const delta = pitch + offset - natural[j % 7] - 12 * Math.floor(j / 7);
      return letters[j % 7] + (delta > 0 ? '#'.repeat(delta) : 'b'.repeat(-delta));
    });
  }
  function card(title, answer, tip='', category='乐理计算') {
    return {category,title,answer,tip};
  }
  function invert(title, notes, pos) {
    if (pos >= notes.length) return card('请核对转位', '三和弦只有第一和第二转位。');
    const sorted = notes.slice(pos).concat(notes.slice(0,pos));
    return card(title+' · '+positions[pos],sorted.join('  '),
      '原位为 '+notes.join(' ')+'。'+(pos ? '把最低的 '+pos+' 个音各移高一个八度，低音变为 '+sorted[0]+'。' : '最低音是根音 '+notes[0]+'。'));
  }
  function compute(q) {
    const clef = q.match(/(高音|低音)谱号/);
    if (clef) {
      const start = clef[1]==='高音' ? 30 : 18;
      const pos = q.match(/第?([一二三四五1-5])(线|间)/);
      const note = q.match(/([A-Ga-g])([2-5])/);
      if (/升|降|#|调号/.test(q)) return card('谱位查询','目前支持无升降记号的五线谱表。');
      if (pos || note) {
        const index = pos ? (Number(pos[1]) || ' 一二三四五'.indexOf(pos[1]))*2 - (pos[2]==='线'?2:1)
          : Number(note[2])*7 + letters.indexOf(note[1].toUpperCase()) - start;
        if (index<0 || index>8) return card('超出谱表','当前只查五条线与四个间，不含加线。');
        return card(clef[0], '第'+(Math.floor(index/2)+1)+(index%2?'间':'线')+' · '+letters[(start+index)%7]+Math.floor((start+index)/7),'从下往上数，无升降记号，中央 C 为 C4。');
      }
    }
    const meter=q.match(/(\d{1,2})\/(2|4|8|16)(?!\d)/), bpm=q.match(/(\d+)bpm/i), bars=q.match(/(\d+)(?:个)?小节/);
    if (meter && bpm && bars && +meter[1] && +bpm[1] && +bars[1]) {
      const beats=meter[1]*bars[1];
      return card('练习时长',beats+' 拍 · 约 '+Number((beats*60/bpm[1]).toFixed(2))+' 秒','按每个 '+meter[2]+' 分音符一拍，匀速计算，不含预备拍。');
    }
    // Do not guess a key from the tail of a word such as BPM or a solfège syllable.
    const keyMatch=q.match(/(?:^|[^A-Za-z])([升降]?)([A-Ga-g])([#b]?)(大调|自然小调|和声小调|旋律小调|小调|大三|小三|增三|减三|半减七|减七|大七|小七|属七|maj7|m7|7|m|和弦)/);
    if (!keyMatch) return;
    const [,pre,letter,acc,kind]=keyMatch;
    const key=letter.toUpperCase()+(pre==='升'?'#':pre==='降'?'b':acc);
    const inv=q.match(/第?([一二三123])转位/);
    const pos=inv ? Number(inv[1]) || ' 一二三'.indexOf(inv[1]) : 0;
    if (/转位/.test(q) && !pos) return card('请指定转位','例如 C 大三和弦第一转位。');
    if (!kind.endsWith('调')) {
      const quality=({maj7:'大七',m7:'小七',7:'属七',m:'小三',和弦:'大三'})[kind]||kind;
      return invert(key+' '+quality+'和弦',spell(key,chords[quality],2),pos);
    }
    const mode=kind==='小调'?'自然小调':kind;
    const down=q.includes('下行');
    const seq=spell(key,scales[mode==='旋律小调'&&down?'自然小调':mode],1);
    const title=key+' '+mode;
    const degree=q.toUpperCase().match(/(VII|VI|IV|V|III|II|I|[1-7一二三四五六七])°?级/);
    const role=q.match(/(下属|属|主)(?:三|七)?和弦|属七/);
    if (degree || role || pos || /和弦|级/.test(q)) {
      const i=degree ? Math.max(degrees.indexOf(degree[1]),'一二三四五六七'.indexOf(degree[1]),'1234567'.indexOf(degree[1]))
        : role ? (role[0].startsWith('下属')?3:role[0].startsWith('主')?0:4) : -1;
      if (i<0 || mode!=='大调') return card('请指定大调和级数','调内和弦支持大调的 I 至 VII 级。例如 D 大调 vi 级第二转位。');
      const size=/七和弦|属七|7和弦/.test(q)?4:3;
      return invert(title+' '+degrees[i]+' 级'+(size===3?'三':'七')+'和弦',Array.from({length:size},(_,j)=>seq[(i+j*2)%7]),pos);
    }
    if (/琶音/.test(q)) return;
    if (/[3-9三四五六七八九]个?八度/.test(q)) return card('音阶范围','目前支持一个或两个八度。');
    const oct=/[两二2]个?八度/.test(q)?2:1;
    const line=Array(oct).fill(seq).flat().concat(key);
    const reverse = a=>down?a.reverse():a;
    let hint='从主音开始，按顺序慢弹。';
    if (mode==='旋律小调') hint='按古典旋律小调写法，上行升高第六、七级，下行用自然小调。';
    if (mode==='大调' && ['C','G','D','A','E'].includes(key)) {
      const digits=s=>reverse([...s]).join(' ');
      hint='右手  '+digits('1231234'.repeat(oct)+'5')+'\n左手  '+digits('5'+'4321321'.repeat(oct))+'\n1 是拇指，5 是小指。两行均按弹奏顺序。';
    } else if (q.includes('指法')) hint='这里只列音名。目前指法库支持 C、G、D、A、E 大调上行与下行。';
    return card(title+' · '+oct+' 个八度'+(down?'下行':'上行'),reverse(line).join('  '),hint);
  }
  const danger=q=>/麻木|刺痛|没知觉|失去知觉|(?:手|腕|臂|指|肩|肘|背).{0,6}[疼痛麻]|[疼痛]得|练琴时发麻|弹琴时发麻/.test(q);
  function lookup(text) {
    const q=norm(text);
    if (!q) return [];
    const bank=window.PIANO_KNOWLEDGE;
    const show=([category,title,,answer,tip])=>card(title,answer,tip,category);
    if (danger(q)) return [show(bank.find(r=>r[2].includes('手指发麻')))];
    const calc=compute(q);
    if (calc) return [calc];
    const needle=q.toLowerCase();
    return bank.map(row=>{
      const terms=[row[1],...row[2]].map(t=>norm(t).toLowerCase());
      const rank=Math.max(...terms.map(t=>needle===t?100:needle.includes(t)?t.length+5:needle.length>=2&&t.includes(needle)?1:0));
      return {row,rank};
    }).filter(x=>x.rank).sort((a,b)=>b.rank-a.rank).slice(0,3).map(x=>show(x.row));
  }
  window.PianoTutor={lookup,danger};
})();
