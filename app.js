(() => {
  const DATA = window.PIANO_DATA;
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const STORAGE_KEY = 'pianopath-state-v1';
  const DAY_LABELS = ['一', '二', '三', '四', '五', '六', '日'];
  const PHASE_COLORS = { '起步': '#5bbd78', '基础 I': '#f3cf66', '基础 II': '#ef8d78', '进阶 I': '#7ab6d9', '进阶 II': '#9d8ad6', '巩固': '#6eb98b', '展示': '#1f2a24' };
  const MASTERY_PASS_PERCENT = 67;

  const defaultState = {
    profile: { weeklyMinutes: 120, daysPerWeek: 4, sessionMinutes: 30, level: 'zero', style: 'mixed', goal: '', startWeek: 1, practiceDays: [1, 3, 5, 6], practiceTime: '20:00' },
    completed: {},
    history: [],
    activeSession: null,
    gameSessions: [],
    repertoire: {},
    placement: null,
    quickPractice: null,
    mastery: {},
    playAlong: {},
    reviews: {},
    serverPlan: null,
    settingsSource: 'local',
    prologue:{index:0,completed:false}
  };

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return structuredClone(defaultState);
      const parsed = JSON.parse(raw);
      return { ...structuredClone(defaultState), ...parsed, profile: { ...defaultState.profile, ...(parsed.profile || {}) } };
    } catch (error) {
      console.warn('Could not load local state', error);
      return structuredClone(defaultState);
    }
  }

  const state = loadState();
  const savedTheme = localStorage.getItem('pianopath-theme');
  if (savedTheme === 'dark' || (!savedTheme && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches)) {
    document.documentElement.dataset.theme = 'dark';
  }
  let activePage = 'today';
  let currentPhase = '全部';
  let currentTopic = '国内可用';
  let repertoireFilter = '全部';
  let repertoireSearch = '';
  let searchTerm = '';
  let lessonSession = null;
  let lessonStepIndex = 0;
  let lessonTimer = null;
  let lessonRemaining = 0;
  let lessonPaused = false;
  let lessonStartedAt = null;
  let currentRating = 3;
  let backendAvailable = false;

  function persist(options = {}) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    if (window.PIANO_ACCOUNT && window.PIANO_ACCOUNT.loggedIn && options.sync !== false) {
      window.PIANO_ACCOUNT.queueSync();
    }
  }

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  }

  function resourceById(id) {
    return DATA.resources.videos.find((resource) => resource.id === id);
  }

  function localDateKey(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function dateKeyFromOffset(offset) {
    const date = new Date();
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() + offset);
    return localDateKey(date);
  }

  function addReviewItem(sourceId, title, reason, dueInDays = 0, details = {}) {
    if (!sourceId) return;
    const previous = state.reviews?.[sourceId] || {};
    const candidateDueAt = dateKeyFromOffset(Math.max(0, Number(dueInDays) || 0));
    const dueAt = previous.dueAt && previous.dueAt < candidateDueAt ? previous.dueAt : candidateDueAt;
    state.reviews = {
      ...(state.reviews || {}),
      [sourceId]: {
        sourceId,
        title,
        reason,
        level: 0,
        dueAt,
        lapseCount: (Number(previous.lapseCount) || 0) + 1,
        lastReviewedAt: previous.lastReviewedAt || null,
        createdAt: previous.createdAt || new Date().toISOString(),
        ...details
      }
    };
  }

  function dueReviewItems() {
    const today = localDateKey(new Date());
    return Object.values(state.reviews || {})
      .filter((item) => item && item.dueAt && item.dueAt <= today)
      .sort((a, b) => String(a.dueAt).localeCompare(String(b.dueAt)));
  }

  function reviewIsDue(item) {
    return Boolean(item && item.dueAt && item.dueAt <= localDateKey(new Date()));
  }

  function reviewSource(sourceId) {
    const piece = DATA.repertoire?.find((candidate) => candidate.id === sourceId);
    if (piece) return piece;
    const stage = DATA.stages?.find((candidate) => `stage-${candidate.id}` === sourceId);
    if (stage) return { title: stage.label, goal: stage.focus || stage.description };

    // A new weekly schedule can omit the original lesson or its extra practice day.
    const baseId = String(sourceId).replace(/-p\d+$/, '');
    for (const week of DATA.weeks) {
      const index = week.sessions.findIndex((lesson) => lesson.id === baseId);
      if (index < 0) continue;
      const lesson = week.sessions[index];
      return { ...lesson, steps: personalizeLessonSteps(lesson.steps, week, index) };
    }
    return null;
  }

  function reviewSessionFor(item) {
    if (!item?.sourceId) return null;
    const pending = state.activeSession;
    if (pending?.session?.isReview && pending.session.sourceId === item.sourceId) return pending.session;
    const source = reviewSource(item.sourceId);
    if (!source) return null;
    const focus = String(item.focus || '').trim();
    const reviewSummary = focus || String(item.notes || item.reason || '先找到上次最不稳的两小节。').trim();
    return {
      id: `${item.sourceId}-review-${Date.now()}`,
      sourceId: item.sourceId,
      title: `复习：${source.title}`,
      goal: source.goal,
      week: source.week || 0,
      day: source.day || 1,
      sources: source.sources || [],
      duration: 10,
      quick: true,
      isReview: true,
      returnSession: pending?.session?.isReview ? pending.session.returnSession : pending,
      reviewFocus: focus,
      reviewSummary,
      steps: [
        { start: 0, end: 2, minutes: 2, title: focus ? `先补：${focus}` : '旧问题定位', category: '复习', detail: focus ? `围绕“${focus}”先做一遍慢速自检，找到最不稳的 2–4 小节。` : reviewSummary, cue: '不从头弹' },
        { start: 2, end: 7, minutes: 5, title: focus ? '按这个焦点慢练' : '慢速重练', category: '技术', detail: focus ? `只改一个变量：${focus}。分手、慢速、连续三次正确。` : (source.steps?.[2]?.detail || source.goal), cue: '分手、慢速、连续三次正确' },
        { start: 7, end: 9, minutes: 2, title: '接回前后连接', category: '曲目', detail: focus ? `带着“${focus}”从问题前一小节进入，接到后一小节。` : '从问题小节前一小节进入，再接到后一小节。', cue: '连接比单点更重要' },
        { start: 9, end: 10, minutes: 1, title: '记录新状态', category: '反馈', detail: '再听/再弹一次，写下现在的感受。', cue: '只记一个变化' }
      ]
    };
  }

  function completeReviewItem(sourceId, success) {
    const previous = state.reviews?.[sourceId];
    if (!previous) return;
    if (success) {
      const nextLevel = Math.min(5, (Number(previous.level) || 0) + 1);
      const intervals = [1, 2, 4, 8, 15, 31];
      state.reviews = {
        ...state.reviews,
        [sourceId]: {
          ...previous,
          level: nextLevel,
          dueAt: dateKeyFromOffset(intervals[nextLevel]),
          lastReviewedAt: new Date().toISOString(),
          lastResult: 'passed'
        }
      };
    } else {
      state.reviews = {
        ...state.reviews,
        [sourceId]: {
          ...previous,
          level: 0,
          dueAt: dateKeyFromOffset(0),
          lastReviewedAt: new Date().toISOString(),
          lastResult: 'retry'
        }
      };
    }
  }

  function parseLocalDate(value) {
    const [y, m, d] = value.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function dateFromOffset(offset) {
    const date = new Date();
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() + offset);
    return date;
  }

  function formatChineseDate(date = new Date()) {
    const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
    return `${date.getMonth() + 1} 月 ${date.getDate()} 日 · 星期${weekdays[date.getDay()]}`;
  }

  function greetingForHour(hour) {
    if (hour < 6) return '夜深了，练琴人';
    if (hour < 12) return '早上好，练琴人';
    if (hour < 18) return '下午好，练琴人';
    return '晚上好，练琴人';
  }

  const PRACTICE_DAYS = [
    { value: 1, label: '周一', short: '一' },
    { value: 2, label: '周二', short: '二' },
    { value: 3, label: '周三', short: '三' },
    { value: 4, label: '周四', short: '四' },
    { value: 5, label: '周五', short: '五' },
    { value: 6, label: '周六', short: '六' },
    { value: 0, label: '周日', short: '日' }
  ];

  function defaultPracticeDays(count = 4) {
    const presets = { 1: [1], 2: [2, 6], 3: [1, 3, 6], 4: [1, 3, 5, 6], 5: [1, 2, 4, 5, 6], 6: [1, 2, 3, 4, 5, 6], 7: PRACTICE_DAYS.map((day) => day.value) };
    return presets[Math.max(1, Math.min(7, Number(count) || 4))];
  }

  function sanitizePracticeDays(value) {
    const allowed = new Set(PRACTICE_DAYS.map((day) => day.value));
    return Array.from(new Set(Array.isArray(value) ? value.map(Number).filter((day) => allowed.has(day)) : [])).slice(0, 7);
  }

  function normalizePracticeDays(value, count = 4) {
    const wanted = Math.max(1, Math.min(7, Number(count) || 4));
    const unique = sanitizePracticeDays(value).slice(0, wanted);
    if (!unique.length) return defaultPracticeDays(wanted);
    const defaults = defaultPracticeDays(wanted).filter((day) => !unique.includes(day));
    return [...unique, ...defaults].slice(0, wanted);
  }

  function sanitizePracticeTime(value) {
    const match = String(value || '').match(/^([01]\d|2[0-3]):([0-5]\d)$/);
    return match ? `${match[1]}:${match[2]}` : '20:00';
  }

  function relativePracticeDayLabel(practiceDay) {
    const now = new Date();
    now.setHours(12, 0, 0, 0);
    const delta = (Number(practiceDay) - now.getDay() + 7) % 7;
    if (delta === 0) return '今天';
    if (delta === 1) return '明天';
    return practiceDayLabel(practiceDay);
  }

  function formattedNextPracticeDay(practiceDay) {
    const date = dateForPracticeDay(practiceDay);
    return `${relativePracticeDayLabel(practiceDay)} · ${date.getMonth() + 1}/${date.getDate()}`;
  }

  function icsEscape(value) {
    return String(value ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  }

  function icsDateTime(date) {
    const pad = (value) => String(value).padStart(2, '0');
    return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}00Z`;
  }

  function calendarEventsForProfile(profile) {
    const time = sanitizePracticeTime(profile.practiceTime).split(':').map(Number);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const events = [];
    for (let week = 0; week < 12; week += 1) {
      for (const practiceDay of profile.practiceDays) {
        const date = new Date(today);
        const delta = (practiceDay - today.getDay() + 7) % 7;
        date.setDate(today.getDate() + delta + week * 7);
        date.setHours(time[0], time[1], 0, 0);
        events.push({ date, minutes: profile.sessionMinutes, day: practiceDay });
      }
    }
    return events.sort((a, b) => a.date - b.date);
  }

  function buildPracticeCalendar(profile) {
    const events = calendarEventsForProfile(profile);
    const stamp = icsDateTime(new Date());
    const body = events.map((event, index) => {
      const end = new Date(event.date.getTime() + event.minutes * 60000);
      return [
        'BEGIN:VEVENT',
        `UID:pianopath-${localDateKey(event.date)}-${index}@local`,
        `DTSTAMP:${stamp}`,
        `DTSTART:${icsDateTime(event.date)}`,
        `DTEND:${icsDateTime(end)}`,
        `SUMMARY:${icsEscape('琴阶 · 钢琴练习')}`,
        `DESCRIPTION:${icsEscape('打开琴阶，完成今天的钢琴练习。')}`,
        'END:VEVENT'
      ].join('\r\n');
    }).join('\r\n');
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//PianoPath//Practice Schedule//ZH-CN', 'CALSCALE:GREGORIAN', body, 'END:VCALENDAR', ''].join('\r\n');
  }

  function exportPracticeCalendar(profileOverride = null) {
    const profile = profileOverride && typeof profileOverride === 'object' ? profileOverride : getPlanProfile();
    const blob = new Blob([buildPracticeCalendar(profile)], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'pianopath-practice.ics';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    window.PIANO_APP?.showToast('日历文件已生成，打开它即可加入系统日历。');
  }

  function practiceDayLabel(dayValue) {
    return PRACTICE_DAYS.find((day) => day.value === Number(dayValue))?.label || '';
  }

  function getPlanProfile() {
    const days = Math.max(1, Math.min(7, Number(state.profile.daysPerWeek) || 4));
    const practiceDays = normalizePracticeDays(state.profile.practiceDays, days);
    const practiceTime = sanitizePracticeTime(state.profile.practiceTime);
    const sessionMinutes = Math.max(10, Number(state.profile.sessionMinutes) || 60);
    return { ...state.profile, daysPerWeek: days, practiceDays, practiceTime, sessionMinutes, weeklyMinutes: days * sessionMinutes };
  }

  function dateForPracticeDay(practiceDay) {
    const now = new Date();
    now.setHours(12, 0, 0, 0);
    const delta = (Number(practiceDay) - now.getDay() + 7) % 7;
    const date = new Date(now);
    date.setDate(now.getDate() + delta);
    return date;
  }

  function formattedPracticeDay(practiceDay) {
    const date = dateForPracticeDay(practiceDay);
    return `${practiceDayLabel(practiceDay)} · ${date.getMonth() + 1}/${date.getDate()}`;
  }

  function completedEntry(sessionId) {
    return state.completed[sessionId] || null;
  }

  function isComplete(sessionId) {
    return Boolean(completedEntry(sessionId));
  }

  function isNormalLesson(session) {
    return Boolean(session && !session.quick && !session.repertoireId);
  }

  function masteryPassed(sessionId) {
    const mastery = state.mastery?.[sessionId];
    return Boolean(mastery && Number(mastery.best) >= MASTERY_PASS_PERCENT);
  }

  function splitMinutes(total, count) {
    if (!count) return [];
    const base = Math.floor(total / count);
    const remainder = total - base * count;
    return Array.from({ length: count }, (_, index) => base + (index < remainder ? 1 : 0));
  }

  function adaptSteps(baseSession, minutes) {
    const baseTotal = baseSession.steps.reduce((sum, step) => sum + Number(step.minutes || 0), 0) || 60;
    const raw = baseSession.steps.map((step) => Math.max(1, (Number(step.minutes || 0) / baseTotal) * minutes));
    const rounded = raw.map((value) => Math.max(1, Math.round(value)));
    let sum = rounded.reduce((a, b) => a + b, 0);
    let delta = minutes - sum;
    if (delta !== 0) {
      const order = raw.map((value, index) => ({ index, fraction: value - Math.floor(value) })).sort((a, b) => delta > 0 ? b.fraction - a.fraction : a.fraction - b.fraction);
      let cursor = 0;
      const direction = delta > 0 ? 1 : -1;
      while (delta !== 0) {
        const item = order[cursor % order.length];
        if (rounded[item.index] + direction >= 1) {
          rounded[item.index] += direction;
          delta -= direction;
        }
        cursor += 1;
      }
    }
    let start = 0;
    return baseSession.steps.map((step, index) => {
      const duration = rounded[index];
      const item = { ...step, start, end: start + duration, minutes: duration };
      start += duration;
      return item;
    });
  }

  function personalizeLessonSteps(baseSteps, week, baseIndex) {
    if (week?.sessions?.[baseIndex]?.authenticPractice) return baseSteps;
    const day = week?.days?.[baseIndex];
    if (!day) return baseSteps;
    const passStandard = (() => {
      const learn = baseSteps.find((step) => step.key === 'learn') || baseSteps[3];
      return String(learn?.detail || '').match(/今天必须达到：([^。]+)/)?.[1]?.trim() || day.drill || day.goal || '';
    })();
    return baseSteps.map((step) => {
      if (step.key === 'setup') {
        return {
          ...step,
          detail: `先校准身体：松肩、双脚踩实，用 4 拍吸气、4 拍呼气。开工前复述今天的单一目标：“${day.goal}”；今天不临时增加新内容。`,
          cue: `今天只盯住：${day.goal}`
        };
      }
      if (step.key === 'focus') {
        return {
          ...step,
          detail: `先用 2 分钟定向：${day.learn}。再用节拍器空拍 2 小节，确认拍点、键盘位置和今天的第一落键。`,
          cue: `先定向，再落键`
        };
      }
      if (step.key === 'technique') {
        return {
          ...step,
          detail: `技术热身：${week.technique || day.goal}。先慢速做 2 轮，再按目标速度做 1 轮；每轮只检查“${day.goal}”这一项，出现代偿就降速。`,
          cue: `慢速先做对，再回到原速`
        };
      }
      if (step.key === 'learn') {
        return {
          ...step,
          detail: `${day.learn}。先缩到 2–4 小节或一个动作单元，慢速做 3 次正确，再逐步接回前后文。今天必须达到：${passStandard}`,
          cue: `今日过关：${passStandard}`
        };
      }
      if (step.key === 'sight') {
        return {
          ...step,
          detail: `${day.sight}。先扫描调号、拍号、最低/最高音和三处重复节奏，10 秒后开始；弹完再复盘，不中途纠正。`,
          cue: `先看，再连续弹完`
        };
      }
      if (step.key === 'ear') {
        return {
          ...step,
          detail: `${day.ear}。先拍手或听示范 30 秒，再用琴声回应；不只看谱，用耳朵确认音高、拍点和动作结果。`,
          cue: `先听，再回应`
        };
      }
      if (step.key === 'reflect') {
        return {
          ...step,
          detail: `${day.reflect}。录下 15–30 秒，只写一个下次能执行的改进点。今日成果：${week.outcome || day.goal}`,
          cue: `只留下一个下一步`
        };
      }
      return step;
    });
  }

  function sessionIndicesForDays(days, baseLength) {
    if (days <= baseLength) {
      if (days === baseLength) return Array.from({ length: days }, (_, index) => index);
      if (days === 1) return [0];
      return Array.from({ length: days }, (_, index) => Math.round((index * (baseLength - 1)) / (days - 1)));
    }
    return Array.from({ length: days }, (_, index) => index % baseLength);
  }

  function sessionsForWeek(week) {
    const profile = getPlanProfile();
    const orderedDays = [...profile.practiceDays].sort((a, b) => {
      const nowDay = new Date().getDay();
      return ((a - nowDay + 7) % 7) - ((b - nowDay + 7) % 7);
    });
    // Practice frequency controls pacing, never which prerequisite is taught.
    const authored = week.sessions.every((item) => item.authenticPractice);
    const indices = authored ? week.sessions.map((_, index) => index) : sessionIndicesForDays(profile.daysPerWeek, week.sessions.length);
    return indices.map((baseIndex, index) => {
      const base = week.sessions[baseIndex];
      const duplicate = profile.daysPerWeek > week.sessions.length && index >= week.sessions.length;
      const personalizedBase = { ...base, steps: personalizeLessonSteps(base.steps, week, baseIndex) };
      return {
        ...personalizedBase,
        id: duplicate ? `${base.id}-p${index + 1}` : base.id,
        day: index + 1,
        practiceDay: orderedDays[index % orderedDays.length],
        practiceTime: profile.practiceTime,
        duration: profile.sessionMinutes,
        steps: adaptSteps(personalizedBase, profile.sessionMinutes),
        adapted: profile.sessionMinutes !== 60 || profile.daysPerWeek !== 4
      };
    });
  }

  function allSessions() {
    return DATA.weeks.flatMap(sessionsForWeek);
  }

  function currentWeekData() {
    // Old quiz-based placement must not silently skip prerequisites in the new course.
    // Completed records remain intact and are still respected.
    const startWeek = DATA.meta.curriculumRevision ? 1 : Math.max(1, Math.min(DATA.weeks.length, Number(state.profile.startWeek) || 1));
    for (const rawWeek of DATA.weeks) {
      const weekId = rawWeek.id ?? rawWeek.n;
      if (weekId < startWeek) continue;
      const week = { ...rawWeek, id: weekId };
      const sessions = sessionsForWeek(week);
      if (sessions.some((session) => !isComplete(session.id))) return { week, sessions };
    }
    const rawWeek = DATA.weeks[DATA.weeks.length - 1];
    const week = { ...rawWeek, id: rawWeek.id ?? rawWeek.n };
    return { week, sessions: sessionsForWeek(week) };
  }

  function currentSessionData() {
    const current = currentWeekData();
    return current.sessions.find((session) => !isComplete(session.id)) || current.sessions[0] || null;
  }
  function sessionPassStandard(lesson) {
    if (typeof lesson?.passStandard === 'string' && lesson.passStandard.trim()) return lesson.passStandard.trim();
    const learnStep = lesson?.steps?.find((step) => step.key === 'learn') || lesson?.steps?.[3];
    const match = String(learnStep?.detail || '').match(/今天必须达到：([^。]+)/);
    return (match?.[1] || lesson?.goal || '').trim();
  }


  function findSession(sessionId) {
    for (const week of DATA.weeks) {
      const found = sessionsForWeek(week).find((session) => session.id === sessionId);
      if (found) return found;
    }
    return null;
  }

  function uniquePracticeDays() {
    return [...new Set(state.history.map((entry) => entry.date))].sort().reverse();
  }

  function streakCount() {
    const days = new Set(uniquePracticeDays());
    if (!days.size) return 0;
    let cursor = new Date();
    cursor.setHours(12, 0, 0, 0);
    if (!days.has(localDateKey(cursor))) cursor.setDate(cursor.getDate() - 1);
    let count = 0;
    while (days.has(localDateKey(cursor))) {
      count += 1;
      cursor.setDate(cursor.getDate() - 1);
    }
    return count;
  }

  function completedThisWeek() {
    const monday = new Date();
    monday.setHours(12, 0, 0, 0);
    const offset = (monday.getDay() + 6) % 7;
    monday.setDate(monday.getDate() - offset);
    const keys = new Set();
    for (let index = 0; index < 7; index += 1) {
      const date = new Date(monday);
      date.setDate(monday.getDate() + index);
      keys.add(localDateKey(date));
    }
    return state.history.filter((entry) => keys.has(entry.date));
  }

  function minutesForDate(key) {
    return state.history.filter((entry) => entry.date === key).reduce((sum, entry) => sum + Number(entry.minutes || 0), 0);
  }

  function totalMinutes() {
    return state.history.reduce((sum, entry) => sum + Number(entry.minutes || 0), 0);
  }

  function totalXp() {
    const completedLessons = Object.keys(state.completed).length;
    const repertoirePhases = Object.values(state.repertoire || {}).reduce((sum, item) => sum + (Number(item.phaseIndex) || 0), 0);
    const playAlongXp = Object.values(state.playAlong || {}).reduce((sum, item) => sum + (Number(item.xp) || 0), 0);
    const practiceXp = Math.floor(totalMinutes() / 5);
    return completedLessons * 20 + repertoirePhases * 15 + playAlongXp + practiceXp;
  }

  function levelForXp(xp) {
    const level = Math.max(1, Math.floor(Number(xp || 0) / 100) + 1);
    const intoLevel = Number(xp || 0) % 100;
    return { level, intoLevel, nextLevelAt: 100, progress: intoLevel };
  }


  function renderSidebar() {
    const streak = streakCount();
    const topStreak = document.querySelector('#topStreak');
    const sideStreak = document.querySelector('#sideStreak');
    if (topStreak) topStreak.textContent = streak;
    if (sideStreak) sideStreak.textContent = streak;
    const today = new Date();
    const monday = new Date(today);
    monday.setHours(12, 0, 0, 0);
    monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));
    const practiced = new Set(state.history.map((entry) => entry.date));
    const dots = document.querySelector('#sideWeekDots');
    if (dots) {
      dots.innerHTML = DAY_LABELS.map((label, index) => {
        const date = new Date(monday);
        date.setDate(monday.getDate() + index);
        const done = practiced.has(localDateKey(date));
        const isToday = localDateKey(date) === localDateKey(today);
        return `<span class="streak-day ${done ? 'done' : ''}" title="${label}"><i>${done ? '✓' : isToday ? '•' : ''}</i>${label}</span>`;
      }).join('');
    }
  }

  function renderHeader() {
    const now = new Date();
    $('#todayDate').textContent = formatChineseDate(now);
    $('#greeting').textContent = greetingForHour(now.getHours());
  }

  function renderDashboard() {
    const { week, sessions } = currentWeekData();
    const session = currentSessionData();
    const weekDone = sessions.filter((item) => isComplete(item.id)).length;
    const current = session || sessions[0];
    const mistakeCoach = recentMistakeCoach();
    const mistakeCard = document.querySelector('#homeMistakeCoach');
    if (mistakeCard) {
      mistakeCard.classList.toggle('hidden', !mistakeCoach);
      if (mistakeCoach) {
        const focus = document.querySelector('#homeMistakeFocus');
        const meta = document.querySelector('#homeMistakeMeta');
        if (focus) focus.textContent = mistakeCoach.focus;
        if (meta) meta.textContent = `${mistakeCoach.mistakeCount} 个${mistakeCoach.practical?'待巩固动作':'知识点'} · ${mistakeCoach.title}`;
        mistakeCard.dataset.sessionId = mistakeCoach.sessionId;
        document.querySelector('#openMistakeCoach').textContent = mistakeCoach.practical ? '继续练琴 →' : '补知识点 →';
      } else {
        mistakeCard.removeAttribute('data-session-id');
      }
    }

    if (current) {
      const setText = (selector, value) => { const element = document.querySelector(selector); if (element) element.textContent = value; };
      setText('#homeStage', week.phase);
      const resumable = state.activeSession && state.activeSession.id === current.id;
      const pendingType = state.activeSession?.sessionType;
      const typingResume = Boolean(state.activeSession?.session && pendingType && pendingType !== 'lesson');
      setText('#homeLessonIndex', `${resumable || typingResume ? '继续 · ' : ''}${resumable ? '上次停在第 ' + (Number(state.activeSession.stepIndex) + 1) + ' 段' : typingResume ? '上次练习还没有保存' : current.authenticPractice ? '第 '+current.week+' 单元 · 第 '+current.day+' 关' : `${formattedNextPracticeDay(current.practiceDay)} · ${current.practiceTime} · 第 ${current.day} 次`}`);
      const displaySession = typingResume ? state.activeSession.session : current;
      setText('#homeLessonTitle', displaySession.title);
      setText('#homeLessonGoal', displaySession.goal);
      setText('#homePassStandard strong', sessionPassStandard(displaySession));
      setText('#homeLessonDuration', `${displaySession.duration} 分钟`);
      setText('#homeWeekProgress', `${weekDone} / ${sessions.length}`);
      setText('#studioAction', resumable || typingResume ? '继续闯关' : isComplete(current.id)?'继续复习':'开始闯关');
      const quickButton = document.querySelector('#quickPractice');
      const secondaryDivider = document.querySelector('#homeSecondaryDivider');
      if (quickButton) quickButton.classList.toggle('hidden', typingResume);
      if (secondaryDivider) secondaryDivider.classList.toggle('hidden', typingResume);
    }

    const trail = document.querySelector('#homeWeekTrail');
    if (trail) {
      trail.innerHTML = sessions.map((item, index) => {
        const done = isComplete(item.id);
        const isCurrent = current && item.id === current.id;
        const locked = !done && !isCurrent;
        const stepLabel = ['学', '练', '合', '录'][index % 4] || String(index + 1);
        return `<button class="week-trail-item ${done ? 'done' : ''} ${isCurrent ? 'current' : ''} ${locked ? 'locked' : ''}" data-session="${escapeHtml(item.id)}" type="button" ${locked ? 'aria-disabled="true" tabindex="-1"' : ''}>
          <span class="trail-node">${done ? '✓' : stepLabel}</span>
          <span class="trail-copy"><small>${item.authenticPractice ? `第 ${item.day} 课` : `${escapeHtml(formattedPracticeDay(item.practiceDay))} · ${escapeHtml(item.practiceTime)}`} · ${item.duration} 分钟</small><strong>${escapeHtml(item.title)}</strong><em>${escapeHtml(item.goal)}</em></span>
          ${isCurrent ? '<span class="trail-now">现在</span>' : ''}
        </button>`;
      }).join('');
    }

    const todayKey = localDateKey(new Date());
    const todayLesson = state.history.some((entry) => entry.date === todayKey && (entry.practical || entry.type === 'lesson-practice' || (entry.type === undefined && Boolean(state.completed[entry.id]))));
    const todayReview = state.history.some((entry) => entry.date === todayKey && ['review', 'quick'].includes(entry.type));
    const todayPractical = state.history.some((entry) => entry.date === todayKey && entry.practical?.passed === true);
    const dueReviews = dueReviewItems();
    const quests = [
      { done: todayLesson, label: '在琴上完成一轮主课练习', detail: todayLesson ? '已记录' : '准备好钢琴或电钢琴' },
      { done: todayPractical, label: '确认今天的实际演奏目标', detail: todayPractical ? '实琴自评已达标' : '按课末三项检查逐项验证' },
      { done: todayReview, label: '巩固一次之前练过的内容', detail: todayReview ? '已复习' : '5 分钟快练或到期复习' }
    ];
    const questList = document.querySelector('#dailyQuestList');
    if (questList) {
      questList.innerHTML = quests.map((quest) => `<div class="daily-quest ${quest.done ? 'done' : ''}"><span class="quest-check">${quest.done ? '✓' : ''}</span><span><strong>${escapeHtml(quest.label)}</strong><small>${escapeHtml(quest.detail)}</small></span></div>`).join('');
      const questCount = document.querySelector('#dailyQuestCount');
      const completedQuests = quests.filter((quest) => quest.done).length;
      if (questCount) questCount.textContent = `${completedQuests} / 3`;
      document.querySelector('#dailyQuestCelebration')?.classList.toggle('hidden', completedQuests < quests.length);
    }

    const todayEntries = state.history.filter((entry) => entry.date === todayKey);
    const todayLessonAttempts = todayEntries.filter((entry) => entry.practical || entry.type==='lesson-practice' || (entry.type===undefined && Boolean(state.completed[entry.id])));
    const todayMasteryEntry = todayLessonAttempts.find((entry) => entry.practical ? entry.practical.passed === true : Boolean(state.completed[entry.id]) && Number(state.mastery?.[entry.id]?.best || 0) >= MASTERY_PASS_PERCENT);
    const mainDone = todayLessonAttempts.length > 0;
    const checkDone = Boolean(todayMasteryEntry);
    const routeMain = document.querySelector('#routeMain');
    const routeCheck = document.querySelector('#routeCheck');
    const routeDone = document.querySelector('#routeDone');
    if (routeMain) routeMain.className = mainDone ? 'done' : 'active';
    if (routeCheck) routeCheck.className = checkDone ? 'done' : mainDone ? 'active' : '';
    if (routeDone) routeDone.className = checkDone ? 'done active' : '';

    const dueReviewLink = document.querySelector('#dueReviewLink');
    if (dueReviewLink) {
      dueReviewLink.textContent = dueReviews.length ? `有 ${dueReviews.length} 个到期复习 →` : '复习队列已清空';
      dueReviewLink.disabled = !dueReviews.length;
    }
    const best = localStorage.getItem('pianopath-note-game-best') || localStorage.getItem('pianopath-ear-game-best');
    const gameBest = document.querySelector('#homeGameBest');
    if (gameBest) gameBest.textContent = best ? `${best} 分` : '—';
  }

  function prologueRequired(){
    const coreId=id=>/^w\d+d\d+$/.test(String(id||''));
    const existing=Object.keys(state.completed||{}).some(coreId)||coreId(state.activeSession?.id)||(state.history||[]).some(entry=>coreId(entry.id)&&entry.type!=='quick');
    return !state.prologue?.completed&&!existing;
  }
  function renderPrologueEntry(){
    const required=prologueRequired(),count=state.prologue?.completed?6:Math.max(0,Math.min(5,Number(state.prologue?.index)||0));
    $('#prologueEntryAction').textContent=state.prologue?.completed?'复习 →':required?(count?'继续 →':'开始 →'):'补学 →';
    $('#prologueProgressText').textContent=count+' / 6 · 键盘、乐谱、节拍与手型';
    $('#openPrologue').classList.toggle('required',required);
    $('#quickPractice').hidden=required;
    if(required){
      $('#homeStage').textContent='序章';$('#homeLessonIndex').textContent=count+' / 6';
      $('#homeLessonTitle').textContent='认识你的第一架钢琴';$('#homeLessonGoal').textContent='六个短小互动，学会最基本的琴键、音符和节拍。';
      $('#homePassStandard strong').textContent='完成序章，进入第一关。';$('#homeLessonDuration').textContent='约 5–8 分钟';$('#studioAction').textContent=count?'继续序章':'开始序章';
    }
  }

  function renderChallengeMap() {
    const map = $('#challengeMap');
    if (!map) return;
    const current = currentSessionData();
    const introRequired=prologueRequired();renderPrologueEntry();
    const currentUnit = current?.week || currentWeekData().week.id;
    const all = DATA.weeks.flatMap(sessionsForWeek);
    const count = all.filter(lesson=>isComplete(lesson.id)).length;
    $('#challengeProgress').textContent=`${count} / ${all.length}`;
    $('#courseProgressFill').style.width=`${100*count/Math.max(1,all.length)}%`;
    const openUnits = new Set([...map.querySelectorAll('details[open]')].map(node=>node.dataset.unit));
    const oldCurrent=map.dataset.current;
    const mapParts=[];
    let previousPhase='', phaseIndex=-1;
    for(const week of DATA.weeks) {
      const number=week.id??week.n, lessons=sessionsForWeek(week);
      const done=lessons.filter(lesson=>isComplete(lesson.id)).length;
      const phase=week.phase || '入门';
      if(phase!==previousPhase){
        const stageWeeks=DATA.weeks.filter(w=>(w.phase||'入门')===phase);
        const finale=stageWeeks.flatMap(w=>w.sessions).find(s=>s.practicePlan?.capstone);
        const target=finale?.practicePlan?.capstone?.title;
        const gradeLabel=['RCM 预备 A','RCM 预备 A','RCM 预备 B','RCM 1 级'];
        const stageArt=['<rect x="8" y="18" width="56" height="36" rx="9" fill="white" stroke="none"/><path d="M22 18v36m14-36v36m14-36v36" stroke="currentColor" stroke-width="2"/><path d="M18 18h8v20h-8zm14 0h8v20h-8zm14 0h8v20h-8z" fill="currentColor" stroke="none"/>','<rect x="13" y="9" width="47" height="54" rx="8" fill="white" stroke="none"/><path d="M22 25h29M22 32h29M22 39h29M22 46h29" stroke="currentColor" opacity=".35"/><path d="M30 43V24l16-4v20" stroke="currentColor" stroke-width="3"/><ellipse cx="26" cy="44" rx="6" ry="4" fill="currentColor"/><ellipse cx="42" cy="41" rx="6" ry="4" fill="currentColor"/>','<path d="M14 58 25 11h22l11 47z" fill="white" stroke="none"/><path d="M21 49h30M35 46 53 13" stroke="currentColor" stroke-width="3"/><circle cx="44" cy="30" r="5" fill="currentColor"/>','<path d="M23 15h26v20c0 10-5 15-13 15s-13-5-13-15zM30 50h12v8h8v5H22v-5h8z" fill="white" stroke="none"/><path d="M23 21H12v8c0 8 6 12 11 12m26-20h11v8c0 8-6 12-11 12" fill="none" stroke="white" stroke-width="4"/><path d="m36 20 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1Z" fill="currentColor" stroke="none"/>'];
        phaseIndex++;
        const stageDone=stageWeeks.flatMap(w=>sessionsForWeek(w)).filter(s=>isComplete(s.id)).length;
        const stageTotal=stageWeeks.flatMap(w=>sessionsForWeek(w)).length;
        const passed=state.completed?.[finale?.id]?.practical?.passed && state.completed?.[finale?.id]?.practical?.pieceId===finale?.practicePlan?.capstone?.id;
        mapParts.push(`<section class="challenge-phase phase-${phaseIndex}" aria-label="阶段 ${phaseIndex+1} ${escapeHtml(phase)}"><div class="phase-intro"><small>阶段 ${phaseIndex+1} · ${stageDone}/${stageTotal} · ${gradeLabel[phaseIndex]||''}</small><h3>${escapeHtml(phase)}</h3>${target?`<p>${passed?'已经完成：':'阶段曲目：'}${escapeHtml(target)}</p>`:''}</div><div class="phase-medallion" aria-hidden="true"><svg viewBox="0 0 72 72">${stageArt[phaseIndex]||stageArt[0]}</svg></div></section>`);previousPhase=phase;
      }
      const open=number===currentUnit || (oldCurrent===String(currentUnit)&&openUnits.has(String(number)));
      const capstone=lessons.find(lesson=>lesson.practicePlan?.capstone)?.practicePlan.capstone;
      const goal=capstone?.title ? `<span class="challenge-piece">阶段成果 · ${escapeHtml(capstone.title)}</span>` : '';
      const rows=lessons.map((lesson,index)=>{
        const completed=isComplete(lesson.id);
        const active=lesson.id===current?.id&&!completed&&!introRequired;
        const locked=!completed&&!active;
        const piece=lesson.practicePlan?.capstone;
        const oldPiece=completed&&piece&&state.completed?.[lesson.id]?.practical?.pieceId!==piece.id;
        const icon=completed?'<path d="m6 12 4 4 8-9" stroke-width="3.5"/>':locked?'<rect x="6.5" y="10" width="11" height="9" rx="2" fill="currentColor" stroke="none"/><path d="M9 10V7a3 3 0 0 1 6 0v3" stroke-width="2.5"/>':piece?'<path d="M9 18V5l10-2v13"/><circle cx="6" cy="18" r="3" fill="currentColor"/><circle cx="16" cy="16" r="3" fill="currentColor"/>':'<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L3 9.6l6.2-.9Z" fill="currentColor" stroke="none"/>';
        const caption=piece?.title?piece.title:lesson.title;
        return `<button type="button" data-session="${escapeHtml(lesson.id)}" class="challenge-level ${completed?'complete':active?'current':'locked'} ${oldPiece?'old-piece':''} ${piece?'finale':''}" ${locked?'disabled aria-disabled="true"':''} ${active?'aria-current="step"':''} style="--path-offset:${[0,1,1,0][index%4]}"><span class="challenge-node" aria-hidden="true"><svg viewBox="0 0 24 24">${icon}</svg></span><span class="challenge-level-copy"><small>${piece?'阶段演奏':'第 '+(index+1)+' 关'}${completed?' · '+(oldPiece?'旧记录 · 新曲待练':state.completed?.[lesson.id]?.practical?.passed?'已达标':'已完成'):''}</small><strong>${escapeHtml(caption)}</strong>${active?`<span class="challenge-level-state">开始学习 <span aria-hidden="true">→</span></span>`:''}</span></button>`;
      }).join('');
      mapParts.push(`<details class="challenge-unit phase-${phaseIndex} ${number===currentUnit?'current-unit':''}" data-unit="${number}" ${open?'open':''}><summary><div><small>第 ${number} 单元</small><strong>${escapeHtml(week.title)}</strong>${goal}</div><span class="unit-count">${done} / ${lessons.length}</span></summary><div class="challenge-levels">${rows}</div></details>`);
    }
    map.dataset.current=String(currentUnit);
    map.innerHTML=mapParts.join('');
  }

  function renderPath() {
    const current = currentWeekData().week.id;
    const next = currentSessionData();
    if (next) {
      const score = state.playAlong?.[next.id];
      $('#guideWeek').textContent = (isComplete(next.id) ? '回顾' : '当前课') + ' · 第 ' + current + ' 单元 / 第 ' + next.day + ' 课';
      $('#guideTitle').textContent = next.title;
      $('#guideGoal').textContent = sessionPassStandard(next);
      $('#guideScore').textContent = next.authenticPractice ? '实琴慢练' : score ? '上次音高 ' + score.lastAccuracy + '%' : '音高辅助';
    }
    $('#phaseTabs').innerHTML = ['全部', ...DATA.phases].map((phase) => `<button class="phase-tab ${currentPhase === phase ? 'active' : ''}" data-phase="${escapeHtml(phase)}">${escapeHtml(phase)}</button>`).join('');
    const filtered = DATA.weeks.filter((week) => currentPhase === '全部' || week.phase === currentPhase);
    $('#journey').innerHTML = filtered.map((week) => {
      const weekNumber = week.id ?? week.n;
      const sessions = sessionsForWeek({ ...week, id: weekNumber });
      const done = sessions.filter((session) => isComplete(session.id)).length;
      const locked = weekNumber > current;
      const nodeClass = done === sessions.length ? 'done' : weekNumber === current ? 'current' : '';
      const tags = [week.technique, week.sight].slice(0, 2).map((tag) => `<span class="week-tag">${escapeHtml(tag.split('；')[0])}</span>`).join('');
      const firstOpenIndex = sessions.findIndex((session) => !isComplete(session.id));
      const dayButtons = sessions.map((session, sessionIndex) => {
        const dayLocked = locked || (sessionIndex > firstOpenIndex && firstOpenIndex !== -1 && !isComplete(session.id));
        const result = state.playAlong?.[session.id]?.lastAccuracy;
        const progress = Number.isFinite(result) ? ' · 上次音高 ' + result + '%' : '';
        return `<button class="week-day-btn ${isComplete(session.id) ? 'done' : ''} ${dayLocked ? 'locked' : ''}" data-session="${escapeHtml(session.id)}" ${dayLocked ? 'aria-disabled="true" tabindex="-1"' : ''}><strong>${isComplete(session.id) ? '✓ ' : ''}${escapeHtml(session.title)}</strong><span>${session.duration} 分钟${progress} · ${escapeHtml(session.goal)}</span></button>`;
      }).join('');
      return `<div class="week-row"><div class="week-node ${nodeClass}">${done === sessions.length ? '✓' : String(weekNumber).padStart(2, '0')}</div><article class="week-panel ${locked ? 'locked' : ''}"><div class="week-panel-head"><div><span class="eyebrow">${escapeHtml(week.phase)}</span><h3>${escapeHtml(week.title)}</h3><p>${escapeHtml(week.goal)}</p><div class="week-tags">${tags}</div></div><div class="week-meta"><strong>${done} / ${sessions.length}</strong>完成</div></div><div class="week-days">${dayButtons}</div></article></div>`;
    }).join('');
    renderStages();
  }

  function stagePractice(stage) {
    return {
      id: `stage-${stage.id}-${Date.now()}`,
      sourceId: `stage-${stage.id}`,
      title: `阶段训练：${stage.label}`,
      week: 0,
      day: 1,
      duration: 60,
      quick: true,
      stageId: stage.id,
      stageLabel: stage.label,
      goal: `${stage.focus || stage.description} · 晋级标准：${stage.advanceRule}`,
      steps: [
        { start: 0, end: 8, minutes: 8, title: '热身与听感', category: '热身', detail: '先做肩膀、手腕和坐姿校准，再跟 60 BPM 空拍 2 小节。', cue: '松肩、踩实、先听再动' },
        { start: 8, end: 20, minutes: 12, title: '技术与音阶', category: '技术', detail: `围绕“${stage.focus}”练一个技术单元：分手、慢速、连续三次正确。`, cue: '慢练不是走流程' },
        { start: 20, end: 38, minutes: 18, title: '核心曲目拆解', category: '曲目', detail: `从 ${stage.repertoire?.join(' / ') || '当前阶段曲目'} 选 2–4 小节，拆分难点并逐步合手。`, cue: '一次只处理一个难点' },
        { start: 38, end: 48, minutes: 10, title: '陌生谱视奏', category: '读谱', detail: '选 8–16 小节陌生谱，先看调号、拍号与节奏，再不停顿地走一遍。', cue: '连续比完美重要' },
        { start: 48, end: 56, minutes: 8, title: '连接与表达', category: '曲目', detail: '把今天拆解的片段接回前后文，加入一个清楚的起句和收束。', cue: '让音乐先发生' },
        { start: 56, end: 60, minutes: 4, title: '录音与晋级记录', category: '反馈', detail: `录下 20–30 秒，并对照晋级标准：${stage.advanceRule}`, cue: '只记录一个下一步' }
      ],
      sources: DATA.weeks[0]?.sessions?.[0]?.sources || []
    };
  }

  function startStagePractice(stageId) {
    const stage = (DATA.stages || []).find((item) => item.id === stageId);
    if (!stage) return;
    window.PIANO_OPEN_SESSION?.(stagePractice(stage));
  }

  function renderStages() {
    const stageGrid = $('#stageGrid');
    if (!stageGrid) return;
    const colors = { mint: '#5bbd78', sun: '#d6ad2f', coral: '#e6806a', violet: '#9581ce', ink: '#4d6856' };
    stageGrid.innerHTML = (DATA.stages || []).map((stage, index) => `<button type="button" class="stage-card" data-stage-practice="${escapeHtml(stage.id)}" style="--stage-color:${colors[stage.color] || colors.mint}"><div class="stage-rank"><span>${escapeHtml(stage.range)}</span><em>${escapeHtml(stage.grade)}</em></div><h3>${escapeHtml(stage.label)}</h3><p>${escapeHtml(stage.description)}</p><div class="stage-focus">${escapeHtml(stage.focus || '')}</div><ul>${(stage.goals || []).map((goal) => `<li>${escapeHtml(goal)}</li>`).join('')}</ul><span class="stage-start">开始 60 分钟训练 →</span></button>`).join('');
    $('#masteryFootnote').textContent = DATA.masteryNote || '';
  }

  function renderLibrary(nextTopic, nextSearch) {
    if (nextTopic !== undefined) currentTopic = nextTopic;
    if (nextSearch !== undefined) searchTerm = nextSearch;
    const topicMap = {
      '国内可用': (item) => item.region === 'cn' || item.region === 'institution',
      '全部来源': () => true,
      '入门': (item) => item.topics.some((topic) => /入门|基础|第一课|成人|零基础/.test(topic)),
      '技巧': (item) => item.topics.some((topic) => /技术|音阶|指法|双手|协调|哈农|琶音|踏板/.test(topic)),
      '视奏': (item) => item.topics.some((topic) => /视奏|读谱/.test(topic)),
      '和弦': (item) => item.topics.some((topic) => /和弦|伴奏|流行|即兴/.test(topic)),
      '方法': (item) => item.topics.some((topic) => /方法|练习法|慢练|拆段|路线/.test(topic))
    };
    const topics = DATA.resources.filters || Object.keys(topicMap);
    if (!topicMap[currentTopic]) currentTopic = DATA.resources.defaultFilter || '国内可用';
    $('#topicFilters').innerHTML = topics.map((topic) => `<button class="filter-chip ${currentTopic === topic ? 'active' : ''}" data-topic="${escapeHtml(topic)}">${escapeHtml(topic)}</button>`).join('');
    const filtered = DATA.resources.videos.filter((item) => {
      const matchTopic = (topicMap[currentTopic] || topicMap['全部来源'])(item);
      const haystack = `${item.creator} ${item.title} ${item.description} ${(item.topics || []).join(' ')}`.toLowerCase();
      return matchTopic && (!searchTerm || haystack.includes(searchTerm.toLowerCase()));
    });
    $('#resourceGrid').innerHTML = filtered.map((item) => `<article class="resource-card ${item.supplement ? 'supplement' : ''}"><div class="resource-image"><img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.title)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.src='data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 1200 675%27%3E%3Crect width=%271200%27 height=%27675%27 fill=%27%23edf2e9%27/%3E%3Ctext x=%27600%27 y=%27340%27 text-anchor=%27middle%27 font-family=%27sans-serif%27 font-size=%2724%27 fill=%27%236f8975%27%3E琴阶 PianoPath%3C/text%3E%3C/svg%3E'"><span class="resource-platform">${escapeHtml(item.platform === 'Bilibili' ? 'B站 · 国内可看' : item.platform)}</span>${item.supplement ? '<span class="resource-badge">补充资源</span>' : ''}</div><div class="resource-body"><div class="resource-author"><strong>${escapeHtml(item.creator)}</strong><span>${item.region === 'global' ? '海外补充' : '国内可用'}</span></div><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(item.description)}</p><div class="resource-footer"><span>${escapeHtml(item.duration || '')} · ${escapeHtml(item.credential || '系统课程')}</span><a href="${escapeHtml(item.url)}" data-video="${escapeHtml(item.id)}">预览来源 ↗</a></div></div></article>`).join('') || `<div class="empty-history">当前筛选下没有匹配来源。</div>`;

    $('#methodGrid').innerHTML = DATA.resources.methodBooks.map((book) => `<article class="method-card"><div class="method-icon">${book.type.includes('曲谱') ? '♬' : book.type.includes('教材') ? '▤' : '§'}</div><div><strong>${escapeHtml(book.name)}</strong><span>${escapeHtml(book.note)}</span></div><a href="${escapeHtml(book.url)}" target="_blank" rel="noreferrer noopener">查看 ↗</a></article>`).join('');
  }

  function repertoireProgress(piece) {
    const progress = state.repertoire?.[piece.id] || null;
    const phases = piece.phases || [];
    const phaseIndex = Math.min(phases.length, Math.max(0, Number(progress?.phaseIndex) || 0));
    return {
      progress,
      phases,
      phaseIndex,
      completed: phaseIndex >= phases.length,
      percent: phases.length ? Math.round((phaseIndex / phases.length) * 100) : 0
    };
  }

  function renderRepertoire(nextFilter, nextSearch) {
    if (nextFilter !== undefined) repertoireFilter = nextFilter;
    if (nextSearch !== undefined) repertoireSearch = nextSearch;
    const grid = document.querySelector('#repertoireGrid');
    if (!grid) return;
    const groups = ['全部', '入门', '初级', '中级', '高级', '已完成'];
    const filterContainer = document.querySelector('#repertoireFilters');
    if (filterContainer) {
      filterContainer.innerHTML = groups.map((group) => `<button type="button" class="filter-chip ${group === repertoireFilter ? 'active' : ''}" data-repertoire-filter="${escapeHtml(group)}">${escapeHtml(group)}</button>`).join('');
    }
    const pieces = (DATA.repertoire || []).filter((piece) => {
      const progress = repertoireProgress(piece);
      if (repertoireFilter === '已完成' && !progress.completed) return false;
      if (repertoireFilter !== '全部' && repertoireFilter !== '已完成' && !piece.level.includes(repertoireFilter)) return false;
      const haystack = `${piece.title} ${piece.composer} ${piece.level} ${piece.grade} ${(piece.skills || []).join(' ')}`.toLowerCase();
      return !repertoireSearch || haystack.includes(repertoireSearch.toLowerCase());
    });
    const count = document.querySelector('#repertoireCount');
    if (count) count.textContent = String(pieces.length);
    grid.innerHTML = pieces.length ? pieces.map((piece) => {
      const progress = repertoireProgress(piece);
      const phaseText = progress.completed ? '已完成全部阶段' : progress.phaseIndex > 0 ? `正在练：${progress.phases[progress.phaseIndex]}` : '准备开始';
      return `<article class="repertoire-card ${progress.completed ? 'completed' : ''}" style="--repertoire-color:${({mint:'#5bbd78',sun:'#d6ad2f',coral:'#e6806a',sky:'#67acd1',violet:'#9581ce',rose:'#d68691',orange:'#d9914f',teal:'#5baaa0',slate:'#7b8c9e',indigo:'#6f7fc2'}[piece.color] || '#5bbd78')}">
        <div class="repertoire-card-main">
          <div class="repertoire-head"><div><h3>${escapeHtml(piece.title)}</h3><p>${escapeHtml(piece.composer)}</p></div><span class="repertoire-grade">${escapeHtml(piece.grade)}</span></div>
          <p class="repertoire-desc">${escapeHtml(piece.description)}</p>
          <div class="repertoire-skills">${(piece.skills || []).map((skill) => `<span>${escapeHtml(skill)}</span>`).join('')}</div>
          <div class="repertoire-progress"><div class="repertoire-progress-top"><span>${escapeHtml(phaseText)}</span><strong>${progress.percent}%</strong></div><div class="repertoire-progress-bar"><i style="width:${progress.percent}%"></i></div></div>
        </div>
        <div class="repertoire-actions"><button type="button" class="btn btn-soft" data-repertoire-open="${escapeHtml(piece.id)}">${progress.completed ? '复盘曲目' : progress.phaseIndex > 0 ? '继续曲目' : '开始曲目'}</button><a class="text-button" href="${escapeHtml(piece.score)}" target="_blank" rel="noreferrer noopener">公共曲谱 ↗</a></div>
      </article>`;
    }).join('') : '<div class="empty-history">没有匹配的曲目，换个难度试试。</div>';
  }

  function computeSkillProfile() {
    const completedCore = DATA.weeks.flatMap((week) => week.sessions).filter((lesson) => state.completed?.[lesson.id]);
    const completedLessons = completedCore.length;
    const actualChecks = completedCore.filter((lesson) => state.completed[lesson.id]?.practical?.passed === true);
    const masteryValues = Object.values(state.mastery || {});
    const avgMastery = masteryValues.length ? masteryValues.reduce((sum, item) => sum + (Number(item.best) || 0), 0) / masteryValues.length : 0;
    const repertoirePhases = Object.values(state.repertoire || {}).reduce((sum, item) => sum + (Number(item.phaseIndex) || 0), 0);
    const sightEntries = (state.history || []).filter((entry) => entry.practical && Number(entry.sightDone) > 0).length;
    const earEntries = (state.history || []).filter((entry) => entry.practical && Number(entry.earDone) > 0).length;
    const reviewEntries = (state.history || []).filter((entry) => !['game', 'freeplay', 'playalong'].includes(entry.type) && (entry.rating <= 2 || entry.notes)).length;
    // These are counts toward a learning plan, not automated playing ability.
    const cap = (n) => Math.min(100, Math.round(n / 48 * 100));
    const skills = [
      { key: 'read', label: '读谱实练', value: cap(sightEntries), count: sightEntries, detail: `${sightEntries} 次主动完成读谱段` },
      { key: 'technique', label: '实琴达标', value: cap(actualChecks.length), count: actualChecks.length, detail: `${actualChecks.length} 课已自评达标` },
      { key: 'repertoire', label: '曲目阶段', value: cap(repertoirePhases), count: repertoirePhases, detail: `${repertoirePhases} 个阶段已记录` },
      { key: 'ear', label: '听觉实练', value: cap(earEntries), count: earEntries, detail: `${earEntries} 次主动完成听觉段` }
    ];
    const weakest = [...skills].sort((a, b) => a.value - b.value)[0];
    return { skills, weakest, avgMastery, completedLessons, reviewEntries };
  }

  function weekKeysFor(offsetWeeks = 0) {
    const monday = new Date();
    monday.setHours(12, 0, 0, 0);
    const dayOffset = (monday.getDay() + 6) % 7;
    monday.setDate(monday.getDate() - dayOffset + offsetWeeks * 7);
    return Array.from({ length: 7 }, (_, index) => {
      const date = new Date(monday);
      date.setDate(monday.getDate() + index);
      return localDateKey(date);
    });
  }

  function nextSkillFocus(report) {
    if (!report?.weakest) return { key: 'read', label: '读谱', title: '先做一次视奏', hint: '建立读谱基线', action: 'today', actionLabel: '开始今日练习 →' };
    if (report.weakest.key === 'read') return { ...report.weakest, title: '补一次视奏', hint: '先确认陌生谱能否连续走完', action: 'today', actionLabel: '去练视奏 →' };
    if (report.weakest.key === 'technique') return { ...report.weakest, title: '回到技术闭环', hint: '把当前动作慢速做连续', action: 'today', actionLabel: '继续今日练习 →' };
    if (report.weakest.key === 'repertoire') return { ...report.weakest, title: '选一首短曲', hint: '从 0–1 级曲目开始分阶段', action: 'repertoire', actionLabel: '打开曲目库 →' };
    return { ...report.weakest, title: '练一次听辨', hint: '用两分钟找回音高和节奏', action: 'game', actionLabel: '开始听辨游戏 →' };
  }

  function recentMistakeCoach() {
    const missedPractice = (state.history || []).find(entry=>entry.practical && !entry.practical.passed && !state.completed?.[entry.id]);
    if(missedPractice){const misses=missedPractice.practical.criteria.filter((_,i)=>!missedPractice.practical.checked[i]);return {sessionId:missedPractice.id,title:missedPractice.title,focus:misses[0]||'继续在琴上巩固',mistakeCount:misses.length,practical:true,skills:[]};}
    const entries = Object.entries(state.mastery || {})
      .filter(([id, item]) => !state.completed?.[id] && item && Number(item.last) < MASTERY_PASS_PERCENT && Array.isArray(item.lastMistakes) && item.lastMistakes.length)
      .sort((a, b) => String(b[1].updatedAt || '').localeCompare(String(a[1].updatedAt || '')));
    if (!entries.length) return null;
    const [sessionId, mastery] = entries[0];
    const lesson = findSession(sessionId);
    if (!lesson) return null;
    return {
      sessionId,
      title: lesson.title,
      focus: mastery.lastMistakes[0]?.focus || '先补上次的薄弱点',
      mistakeCount: mastery.lastMistakes.length,
      skills: Array.isArray(mastery.lastMissedSkills) ? mastery.lastMissedSkills.slice(0, 3) : []
    };
  }

  function weeklyRecapData() {
    const currentKeys = weekKeysFor(0);
    const previousKeys = weekKeysFor(-1);
    const currentSet = new Set(currentKeys);
    const previousSet = new Set(previousKeys);
    const currentEntries = state.history.filter((entry) => currentSet.has(entry.date));
    const previousEntries = state.history.filter((entry) => previousSet.has(entry.date));
    const currentMinutes = currentEntries.reduce((sum, entry) => sum + Number(entry.minutes || 0), 0);
    const previousMinutes = previousEntries.reduce((sum, entry) => sum + Number(entry.minutes || 0), 0);
    const currentDays = new Set(currentEntries.map((entry) => entry.date)).size;
    const previousDays = new Set(previousEntries.map((entry) => entry.date)).size;
    const report = computeSkillProfile();
    const focus = nextSkillFocus(report);
    const profile = getPlanProfile();
    const delta = currentMinutes - previousMinutes;
    const comparison = !currentMinutes && !previousMinutes ? '从一次短练开始' : previousMinutes === 0 ? '本周第一次留下记录' : delta > 0 ? `比上周多 ${delta} 分钟` : delta === 0 ? '与上周练习量持平' : `比上周少 ${Math.abs(delta)} 分钟`;
    const start = new Date(`${currentKeys[0]}T12:00:00`);
    const end = new Date(`${currentKeys[6]}T12:00:00`);
    const range = `${start.getMonth() + 1}/${start.getDate()}–${end.getMonth() + 1}/${end.getDate()}`;
    return {
      range,
      currentMinutes,
      previousMinutes,
      currentDays,
      previousDays,
      targetDays: Math.max(1, Number(profile.daysPerWeek) || 4),
      comparison,
      streak: streakCount(),
      focus,
      actionLabel: focus.actionLabel
    };
  }

  function renderWeeklyRecap() {
    const recap = weeklyRecapData();
    const range = document.querySelector('#weeklyRecapRange');
    const minutes = document.querySelector('#weeklyRecapMinutes');
    const compare = document.querySelector('#weeklyRecapCompare');
    const days = document.querySelector('#weeklyRecapDays');
    const streak = document.querySelector('#weeklyRecapStreak');
    const focus = document.querySelector('#weeklyRecapFocus');
    const focusHint = document.querySelector('#weeklyRecapFocusHint');
    const action = document.querySelector('#weeklyRecapAction');
    if (range) range.textContent = recap.range;
    if (minutes) minutes.textContent = `${recap.currentMinutes} 分钟`;
    if (compare) {
      compare.textContent = recap.comparison;
      compare.dataset.trend = recap.currentMinutes > recap.previousMinutes ? 'up' : recap.currentMinutes < recap.previousMinutes ? 'down' : 'same';
    }
    if (days) days.textContent = `${recap.currentDays} / ${recap.targetDays} 天`;
    if (streak) streak.textContent = `连续 ${recap.streak} 天`;
    if (focus) focus.textContent = recap.focus.title;
    if (focusHint) focusHint.textContent = recap.focus.hint;
    if (action) {
      action.textContent = recap.actionLabel;
      action.dataset.focus = recap.focus.key;
      action.dataset.target = recap.focus.action;
    }
  }

  function renderSkillReport() {
    const grid = document.querySelector('#skillReportGrid');
    if (!grid) return;
    const report = computeSkillProfile();
    document.querySelector('#skillLevel').textContent = `Lv.${window.PIANO_APP.levelForXp(window.PIANO_APP.totalXp()).level}`;
    document.querySelector('#skillReportNote').textContent = `已保存 ${report.completedLessons} 节核心课程；以下为自报练习记录，不代表自动演奏水平评分。`;
    grid.innerHTML = report.skills.map((skill) => `<div class="skill-meter"><div class="skill-meter-top"><span>${skill.label}</span><strong>${skill.count}</strong></div><div class="skill-meter-bar"><i style="width:${skill.value}%"></i></div><small>${skill.detail}</small></div>`).join('');
    const focus = nextSkillFocus(report);
    document.querySelector('#skillFocusText').textContent = `${focus.title}：${focus.hint}。`;
    document.querySelector('#skillFocusButton').dataset.skillFocus = report.weakest.key;
  }

  function formatClockDuration(seconds) {
    const value = Math.max(0, Math.round(Number(seconds) || 0));
    return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
  }

  function renderStats() {
    renderSkillReport();
    renderWeeklyRecap();
    const total = totalMinutes();
    const sessions = DATA.weeks.flatMap(week=>week.sessions).filter(lesson=>state.completed?.[lesson.id]).length;
    const sight = state.history.filter((entry) => entry.practical && Number(entry.sightDone || 0) > 0).length;
    $('#statMinutes').innerHTML = `${total} <small>分钟</small>`;
    $('#statMinutesHint').textContent = total ? `约 ${(total / 60).toFixed(1)} 小时` : '从今天开始';
    $('#statStreak').innerHTML = `${streakCount()} <small>天</small>`;
    $('#statSessions').innerHTML = `${sessions} <small>/ 48</small>`;
    $('#statSessionsHint').textContent = sessions ? `完成率 ${Math.round((sessions / 48) * 100)}%` : '第一周还在等你';
    $('#statSight').innerHTML = `${sight} <small>次</small>`;

    const reviewItems = dueReviewItems();
    const reviewList = document.querySelector('#reviewList');
    if (reviewList) {
      const reviewSummary = (item) => String(item.focus || item.notes || item.reason || '到期复习').trim();
      reviewList.innerHTML = reviewItems.length ? reviewItems.slice(0, 4).map((item, index) => `<button type="button" class="review-item" data-review-id="${escapeHtml(item.sourceId)}"><span class="review-number">${index + 1}</span><span><strong>${escapeHtml(String(item.title || '复习内容').replace('5 分钟快练：',''))}</strong><small>${escapeHtml(reviewSummary(item))} · 复习阶段 ${Math.min(5, Number(item.level) || 0)}/5</small></span><em>开始 →</em></button>`).join('') : '<div class="review-empty">今天的复习队列已清空。完成新课或记录卡点后，这里会自动排期。</div>';
      document.querySelector('#reviewCount').textContent = `${reviewItems.length} 项`;
      reviewList.querySelectorAll('[data-review-id]').forEach((button) => button.addEventListener('click', () => {
        const item = reviewItems.find((candidate) => candidate.sourceId === button.dataset.reviewId);
        const reviewSession = reviewSessionFor(item);
        if (!reviewSession) {
          showToast('这项复习的原始课程暂时找不到。');
          return;
        }
        window.PIANO_OPEN_SESSION?.(reviewSession);
      }));
    }

    const heatmap = $('#heatmap');
    heatmap.innerHTML = Array.from({ length: 84 }, (_, index) => {
      const date = dateFromOffset(index - 83);
      const minutes = minutesForDate(localDateKey(date));
      const level = minutes === 0 ? 0 : minutes < 20 ? 1 : minutes < 40 ? 2 : minutes < 60 ? 3 : 4;
      return `<i class="heat-cell ${level ? `l${level}` : ''}" title="${localDateKey(date)} · ${minutes} 分钟"></i>`;
    }).join('');

    const bars = Array.from({ length: 6 }, (_, index) => {
      const end = dateFromOffset(index * -7);
      const start = dateFromOffset(index * -7 - 6);
      const dailyKeys = Array.from({ length: 7 }, (_, day) => localDateKey(new Date(start.getFullYear(), start.getMonth(), start.getDate() + day)));
      const minutes = dailyKeys.reduce((sum, key) => sum + minutesForDate(key), 0);
      return { label: index === 0 ? '本周' : `${index} 周前`, minutes };
    }).reverse();
    const maxMinutes = Math.max(60, ...bars.map((bar) => bar.minutes));
    $('#barChart').innerHTML = bars.map((bar) => `<div class="bar-item" style="--h:${Math.max(4, Math.round((bar.minutes / maxMinutes) * 105))}px"><span></span><small>${bar.minutes}</small><em>${bar.label}</em></div>`).join('');

    if (!state.history.length) {
      $('#historyList').innerHTML = `<div class="empty-history">完成第一次练习后，这里会留下你的声音记录。</div>`;
    } else {
      $('#historyList').innerHTML = state.history.slice(0, 12).map((entry) => {
        const duration = entry.durationSeconds && Number(entry.durationSeconds) < 60 ? `${entry.durationSeconds} 秒` : `${entry.minutes} 分钟`;
        const context = entry.week ? `第 ${entry.week} 周` : entry.type === 'freeplay' ? '自由练习' : entry.type === 'playalong' ? '跟弹练习' : entry.type === 'game' ? '音乐游戏' : entry.type === 'quick' ? '短练' : entry.type === 'repertoire' ? '曲目训练' : '自主练习';
        const recording = entry.recording?.id ? (entry.recording.deviceId && entry.recording.deviceId !== window.PIANO_APP?.getRecordingDeviceId?.()
          ? `<span class="history-recording remote" title="音频只保存在录制它的设备上">原设备录音</span>`
          : `<button class="history-recording" type="button" data-recording-id="${escapeHtml(entry.recording.id)}" aria-label="回放 ${escapeHtml(entry.title)} 的录音"><span>▶</span> ${formatClockDuration(entry.recording.durationSeconds)}</button>`) : '';
        return `<div class="history-item"><span class="history-icon">♪</span><div><strong>${escapeHtml(entry.title)}</strong><small>${context} · ${entry.date} · ${entry.ratingLabel || '已记录'}${entry.notes ? ` · ${escapeHtml(entry.notes)}` : ''}</small></div>${recording}<span>${duration}</span></div>`;
      }).join('');
      $('#historyList').querySelectorAll('[data-recording-id]').forEach((button) => button.addEventListener('click', () => {
        const entry = state.history.find((item) => item.recording?.id === button.dataset.recordingId);
        if (!entry?.recording?.id) return;
        window.PIANO_APP.openHistoryRecording?.(entry.recording.id)?.catch?.(() => APP.showToast('无法打开这段录音。'));
      }));
    }
  }

  function renderAll() {
    renderHeader();
    renderSidebar();
    renderDashboard();
    renderChallengeMap();
    // No hidden library, accompaniment or statistics rendering in the primary experience.
    if(activePage==='path')renderPath();
    if(activePage==='library')renderLibrary();
    if(activePage==='repertoire')renderRepertoire();
    if(activePage==='stats')renderStats();
  }

  function updateNav(page) {
    activePage = page;
    ['today', 'path', 'library', 'repertoire', 'stats'].forEach((name) => {
      $(`#${name}Page`).classList.toggle('hidden', name !== page);
      $$(`[data-nav="${name}"]`).forEach((link) => { link.classList.toggle('active', name === page); if (name === page) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current'); });
    });
    if ((location.hash || '#today') !== `#${page}`) history.replaceState(null, '', `#${page}`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (page === 'today') {renderDashboard();renderChallengeMap();}
    if (page === 'path') renderPath();
    if (page === 'library') renderLibrary();
    if (page === 'repertoire') renderRepertoire();
    if (page === 'stats') renderStats();
  }

  function showToast(message) {
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    $('#toastRegion').appendChild(toast);
    setTimeout(() => toast.remove(), 2800);
  }

  window.PIANO_APP = {
    state, DATA, persist, renderAll, updateNav, showToast, findSession, prologueRequired,
    sessionsForWeek, currentWeekData, currentSessionData, sessionPassStandard, streakCount,
    addReviewItem, completeReviewItem, dueReviewItems, reviewSessionFor,
    renderLibrary, renderRepertoire, repertoireProgress, isSessionComplete: isComplete, totalXp, levelForXp,
    getPlanProfile, PRACTICE_DAYS, defaultPracticeDays, sanitizePracticeDays, normalizePracticeDays, sanitizePracticeTime, practiceDayLabel, relativePracticeDayLabel, dateForPracticeDay, formattedPracticeDay, formattedNextPracticeDay, buildPracticeCalendar, exportPracticeCalendar, startStagePractice, weeklyRecapData, recentMistakeCoach,
    replaceState(nextState) {
      Object.keys(state).forEach((key) => delete state[key]);
      Object.assign(state, structuredClone(defaultState), nextState || {});
      state.profile = { ...defaultState.profile, ...((nextState && nextState.profile) || {}) };
    }
  };
})();

(() => {
  const APP = window.PIANO_APP;
  const DATA = APP.DATA;
  const state = APP.state;
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const RATING_LABELS = { 1: '需要帮助', 2: '有点卡', 3: '刚刚好', 4: '很顺' };
  const LEGAL_VERSION = '2026-11-08';
  const LEGAL_SUMMARIES = {
    privacy: {
      eyebrow: 'PRIVACY',
      title: '隐私政策',
      items: [
        ['保存什么', '学习计划、进度、练习记录与可选账户信息。主动录音时，音频只存本机；录音记录信息可随进度同步，但不含音频。注册账户时，服务端保存邮箱、昵称和密码哈希，不保存明文密码。'],
        ['保存在哪里', '游客数据默认保存在当前浏览器。学习进度可同步到账户服务；录音音频只进入本机 IndexedDB，不上传。录音的记录信息随学习记录同步，不包含音频。'],
        ['麦克风', '只有点击“开始录音”后才请求麦克风。音频不会上传，也不会用于模型训练；只在本机做音量、削波和静音等基础检测，帮助你复盘。你可以随时回放、下载或删除。'],
        ['本地知识查询', '提问只在本页临时保留，通过本地知识卡和乐理规则回答，不会上传或自动查询外部网站。教学资源链接由你主动打开。'],
        ['音高练习', '按键、错音与练法建议只在当前设备分析，不发送给模型服务。旧版在线对话记录如仍保存在浏览器，可通过清除全部本地数据移除。'],
        ['用于什么', '课程进度、跨设备同步、复习提醒、数据恢复与账户安全。不接入广告画像，不出售个人数据。'],
        ['你能做什么', '随时导出备份、查看或删除本机录音、清除本机数据、退出登录或删除账户与云端进度。删除账户不会自动清除本机记录。'],
        ['政策版本', '2026-11-08']
      ]
    },
    terms: {
      eyebrow: 'TERMS',
      title: '服务条款',
      items: [
        ['服务范围', '琴阶提供钢琴学习路径、练习工具与资源索引，不替代合格教师、考级认证或医疗建议。'],
        ['账户责任', '请妥善保管密码，并对账户下的操作负责。发现异常时立即退出登录并联系我们。'],
        ['内容与版权', '不托管受版权保护的完整曲谱，只链接公共领域或官方来源。第三方内容由其权利人负责。'],
        ['练习安全', '出现疼痛、麻木、眩晕或其他不适时立即停止，并寻求教师或医疗专业人员帮助。'],
        ['条款版本', '2026-11-08']
      ]
    }
  };
  const MASTERY_PASS_PERCENT = 67;
  const isNormalLesson = (item) => Boolean(item && !item.quick && !item.repertoireId);
  const masteryPassed = (sessionId) => Boolean(state.mastery?.[sessionId] && Number(state.mastery[sessionId].best) >= MASTERY_PASS_PERCENT);
  const escapeUi = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const localDateKey = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const STATIC_HOST = location.protocol === 'file:' || /github\.io$/i.test(location.hostname) || location.hostname.endsWith('.pages.dev') || location.hostname.endsWith('.netlify.app') || location.hostname.endsWith('.vercel.app');
  const SOURCE_URL = 'https://i.ytimg.com/vi/tEtukfFv3Wk/maxresdefault.jpg';

  let session = null;
  let stepIndex = 0;
  let remaining = 0;
  let intervalId = null;
  let paused = false;
  let startedAt = null;
  let rating = 3;
  let completionPreview = null;
  let practiceSeconds = 0;
  let confirmedSteps = new Set();
  let deferredInstallPrompt = null;
  const RECORDING_DB_NAME = 'pianopath-recordings-v1';
  const RECORDING_STORE = 'recordings';
  const RECORDING_MAX_SECONDS = 60;
  const RECORDING_DEVICE_KEY = 'pianopath-recording-device-id';

  function recordingDeviceId() {
    try {
      let id = localStorage.getItem(RECORDING_DEVICE_KEY);
      if (!id || !/^[a-zA-Z0-9-]{16,80}$/.test(id)) {
        id = window.crypto?.randomUUID?.() || `device-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
        localStorage.setItem(RECORDING_DEVICE_KEY, id);
      }
      return id;
    } catch (error) {
      return 'device-unavailable';
    }
  }

  const RECORDING_DEVICE_ID = recordingDeviceId();

  function publicRecordingMetadata(metadata) {
    if (!metadata?.id) return null;
    return {
      id: metadata.id,
      durationSeconds: Number(metadata.durationSeconds) || 0,
      mimeType: metadata.mimeType || '',
      createdAt: metadata.createdAt || new Date().toISOString(),
      deviceId: metadata.deviceId || RECORDING_DEVICE_ID,
      task: String(metadata.task || '未记录任务说明').slice(0, 180),
      analysis: metadata.analysis ? {
        level: metadata.analysis.level || '合适',
        rmsDb: Number(metadata.analysis.rmsDb) || 0,
        peakDb: Number(metadata.analysis.peakDb) || 0,
        activeRatio: Number(metadata.analysis.activeRatio) || 0,
        silent: Boolean(metadata.analysis.silent),
        clipped: Boolean(metadata.analysis.clipped),
        tip: String(metadata.analysis.tip || '').slice(0, 180)
      } : null,
      comparison: metadata.comparison ? {
        trend: String(metadata.comparison.trend || '差不多').slice(0, 12),
        tip: String(metadata.comparison.tip || '').slice(0, 180),
        previous: metadata.comparison.previous ? {
          level: String(metadata.comparison.previous.level || '').slice(0, 8),
          rmsDb: Number(metadata.comparison.previous.rmsDb) || 0
        } : null,
        current: metadata.comparison.current ? {
          level: String(metadata.comparison.current.level || '').slice(0, 8),
          rmsDb: Number(metadata.comparison.current.rmsDb) || 0
        } : null
      } : null
    };
  }

  function recordingBelongsToThisDevice(metadata) {
    return Boolean(metadata?.deviceId) && metadata.deviceId === RECORDING_DEVICE_ID;
  }
  const recordingState = {
    recorder: null,
    stream: null,
    chunks: [],
    startedAt: 0,
    elapsed: 0,
    timerId: null,
    blob: null,
    mimeType: '',
    id: null,
    metadata: null,
    objectUrl: '',
    replaceId: null,
    analysis: null,
    previousAnalysis: null,
    comparison: null,
    supported: Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder),
    error: ''
  };
  let historyRecording = null;
  let recordingDbPromise = null;
  const recordingsThisSession = new Set();
  const metronomeBpms = [0, 60, 72, 84, 96];
  let metronomeIndex = 0;
  const lessonMetronome = createMetronome(stopMetronome);
  const NOTE_FREQ = { C: 261.63, D: 293.66, E: 329.63, F: 349.23, G: 392, A: 440, B: 493.88 };
  let noteGameIndex = 0;
  let noteGameScore = 0;
  let noteGameCombo = 0;
  let noteGameCurrent = 'C';
  let noteGameLocked = false;
  let onboardingChoices = { level: 'zero', weeklyMinutes: 240, style: 'mixed' };
  let noteGameMode = 'note';
  let activeRepertoirePiece = null;
  let liteErrors = [];
  let liteTrial = false;
  let liteDrill = false;
  let liteFragment = [];
  let playAlongPattern = null;
  let playAlongLesson = null;
  let playAlongSequence = [];
  let playAlongIndex = 0;
  let playAlongCorrect = 0;
  let playAlongMistakes = 0;
  let playAlongStreak = 0;
  let playAlongBestStreak = 0;
  let playAlongActive = false;

  function formatClock(seconds) {
    const safe = Math.max(0, Math.round(seconds));
    return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`;
  }

  function totalRemaining() {
    if (!session) return 0;
    const currentLeft = stepIndex < session.steps.length ? remaining : 0;
    const future = session.steps.slice(stepIndex + 1).reduce((sum, step) => sum + step.minutes * 60, 0);
    return currentLeft + future;
  }

  function updateLessonProgress() {
    if (!session) return;
    const completedMinutes = session.steps.slice(0, stepIndex).reduce((sum, step) => sum + step.minutes, 0) + (session.steps[stepIndex] ? session.steps[stepIndex].minutes - remaining / 60 : 0);
    const total = session.duration || 60;
    $('#lessonProgressBar').style.width = `${isAuthenticCore(session) ? Math.round(100*confirmedSteps.size/session.steps.length) : Math.min(100, Math.max(0, (completedMinutes / total) * 100))}%`;
    $('#lessonXp').textContent = isAuthenticCore(session) ? '待自评' : `+${Math.max(10, Math.round((completedMinutes / total) * 20))}`;
    $('#lessonClock').textContent = `剩余 ${formatClock(totalRemaining())}`;
    $('.timer-ring span').textContent = formatClock(remaining);
    if (session.steps[stepIndex]) $('.timer-ring small').textContent = session.steps[stepIndex].title;
    $$('.lesson-step').forEach((element, index) => {
      element.classList.toggle('active', index === stepIndex);
      element.classList.toggle('done', isAuthenticCore(session) ? confirmedSteps.has(session.steps[index]?.key) : index < stepIndex);
      element.setAttribute('aria-current',index===stepIndex?'step':'false');
    });
  }

  let checkpointQuestions = [];
  let checkpointIndex = 0;
  let checkpointCorrect = 0;
  let checkpointAnswered = false;
  let checkpointRunMistakes = [];
  let checkpointRetryMode = false;
  let checkpointStep = null;

  function checkpointSignatureQuestion(step) {
    const category = String(step.category || '');
    const signatures = {
      '入场': {
        id: 'entry-ready', skill: 'technique', focus: '坐姿稳定，肩腕放松，先听再动',
        q: '开始弹之前，最应该先确认什么？',
        options: ['坐姿稳定、肩腕放松，再听一遍目标', '直接拉到最快速度', '先把所有音背下来'],
        answer: 0,
        explain: '身体准备和听觉目标先就位，后面的慢练才有质量。'
      },
      '定向': {
        id: 'orient-scan', skill: 'read', focus: '先看拍号、速度与键盘位置',
        q: '进入今天的练习前，最合理的定向顺序是？',
        options: ['先确认拍号、速度和键盘位置，再空拍两小节', '直接从曲首冲到结尾', '只看手指，不管拍子'],
        answer: 0,
        explain: '先把拍号、速度和键位对上，再开始，能减少整段练习的返工。'
      },
      '技术': {
        id: 'technique-even-relaxed', skill: 'technique', focus: '均匀、放松、声音稳定',
        q: '技术练习中最重要的即时指标是？',
        options: ['速度越快越好', '均匀、放松、声音稳定', '每个音都用力'],
        answer: 1,
        explain: '技术练习的质量来自均匀、放松和可控的声音，而不是盲目加速。'
      },
      '曲目': {
        id: 'piece-small-section', skill: 'repertoire', focus: '小段、分手、半速、连接',
        q: '曲目段落总是卡住时，最有效的拆法是？',
        options: ['从头反复整首', '缩到 2–4 小节，分手慢练再接入前后文', '只练最熟的开头'],
        answer: 1,
        explain: '缩段、分手和连接能把“碰对一次”变成稳定可复现的动作。'
      },
      '读谱': {
        id: 'sight-read-continue', skill: 'read', focus: '保持节拍，弹完再复盘',
        q: '视奏时遇到错音，正确的第一反应是？',
        options: ['停下来逐音纠正', '保持节拍继续，弹完再复盘', '从头重来'],
        answer: 1,
        explain: '视奏训练的是连续读谱与预判，错误留到弹完再处理。'
      },
      '听觉': {
        id: 'ear-listen-first', skill: 'ear', focus: '先听清拍点和音高，再用琴声回应',
        q: '听觉练习时，第一步应该做什么？',
        options: ['先听清拍点和音高，再用琴声回应', '只看谱，不听声音', '把音量调到最大盖住节拍'],
        answer: 0,
        explain: '先听再回应，才会把注意力放在音高、拍点和声音结果上。'
      },
      '反馈': {
        id: 'feedback-one-next-step', skill: 'practice', focus: '录一段，只写一个可执行下一步',
        q: '录完一小段后，最有效的复盘方式是？',
        options: ['只写一个具体、下次能做的改进点', '只评价自己有没有天赋', '马上录完整首并全部重来'],
        answer: 0,
        explain: '一次只改一个变量，下一次练习才有明确可验证的目标。'
      }
    };
    if (signatures[category]) return signatures[category];
    if (/视奏|陌生谱/.test(step.title + step.detail)) return signatures['读谱'];
    if (/技术|音阶|哈农|琶音/.test(step.title + step.detail)) return signatures['技术'];
    return signatures['入场'];
  }

  function lessonStandardQuestion(lesson) {
    const standard = APP.sessionPassStandard(lesson);
    return {
      id: `lesson-standard-${lesson?.id || 'current'}`,
      skill: 'practice',
      focus: standard,
      q: `《${lesson?.title || '这一课'}》的“今天过关”标准是？`,
      options: ['只把速度拉快，不看动作质量', standard, '只看视频，不用在琴上完成'],
      answer: 1,
      explain: `本课的过关标准是：${standard}。`
    };
  }

  function checkpointQuestionSet(step) {
    const signature = checkpointSignatureQuestion(step);
    return [
      signature,
      {
        id: 'shrink-problem',
        skill: 'technique',
        focus: '缩到 2–4 小节，分手慢练',
        q: '遇到连续两次相同错误时，最合理的处理是？',
        options: ['从头再弹一遍完整曲目', '把问题缩到 2–4 小节，分手慢练', '继续原速直到碰对'],
        answer: 1,
        explain: '缩小问题范围，降低速度并分手，才能建立稳定反馈。'
      },
      lessonStandardQuestion(session)
    ];
  }

  function resetCheckpointRun(questions, retryMode = false) {
    checkpointQuestions = questions;
    checkpointIndex = 0;
    checkpointCorrect = 0;
    checkpointAnswered = false;
    checkpointRunMistakes = [];
    checkpointRetryMode = retryMode;
    document.querySelector('#checkpointDone').classList.add('hidden');
    document.querySelector('#checkpointOptions').classList.remove('hidden');
    document.querySelector('#checkpointQuestion').classList.remove('hidden');
    document.querySelector('#checkpointNext').classList.add('hidden');
    renderCheckpointQuestion();
  }

  function openCheckpoint() {
    if (!session) return;
    checkpointStep = session.steps[stepIndex] || session.steps[0];
    document.querySelector('#checkpointPanel').classList.remove('hidden');
    resetCheckpointRun(checkpointQuestionSet(checkpointStep));
    $('#checkpointPanel').scrollIntoView({block:'start',behavior:'instant'});
  }

  function retryCheckpointMistakes() {
    if (!checkpointRunMistakes.length) return;
    const questions = checkpointRunMistakes.map((item) => item.question);
    resetCheckpointRun(questions, true);
    document.querySelector('#checkpointMistakes').classList.add('hidden');
    document.querySelector('#checkpointRetryWrong').classList.add('hidden');
  }

  function closeCheckpoint() {
    document.querySelector('#checkpointPanel').classList.add('hidden');
  }

  function renderCheckpointQuestion() {
    const question = checkpointQuestions[checkpointIndex];
    checkpointAnswered = false;
    const context = document.querySelector('#checkpointContext');
    if (context && checkpointStep) context.textContent = `${checkpointStep.category} · ${checkpointStep.title}`;
    document.querySelector('#checkpointProgress').textContent = `${checkpointIndex + 1} / ${checkpointQuestions.length}`;
    document.querySelector('#checkpointProgressBar').style.width = `${((checkpointIndex) / checkpointQuestions.length) * 100}%`;
    document.querySelector('#checkpointQuestion').textContent = question.q;
    document.querySelector('#checkpointFeedback').textContent = '';
    document.querySelector('#checkpointNext').classList.add('hidden');
    document.querySelector('#checkpointOptions').innerHTML = question.options.map((option, index) => `<button type="button" class="checkpoint-option" data-checkpoint-option="${index}">${escapeUi(option)}</button>`).join('');
    document.querySelectorAll('[data-checkpoint-option]').forEach((button) => button.addEventListener('click', () => answerCheckpoint(Number(button.dataset.checkpointOption), button)));
  }

  function answerCheckpoint(choice, button) {
    if (checkpointAnswered) return;
    checkpointAnswered = true;
    const question = checkpointQuestions[checkpointIndex];
    document.querySelectorAll('[data-checkpoint-option]').forEach((option, index) => {
      option.disabled = true;
      if (index === question.answer) option.classList.add('correct');
    });
    if (choice === question.answer) {
      checkpointCorrect += 1;
      button.classList.add('correct');
      document.querySelector('#checkpointFeedback').textContent = question.explain;
    } else {
      button.classList.add('wrong');
      checkpointRunMistakes.push({ question, choice, correct: question.answer });
      document.querySelector('#checkpointFeedback').textContent = `先记住这一点：${question.focus || question.options[question.answer]}。${question.explain}`;
    }
    const next = document.querySelector('#checkpointNext');
    next.classList.remove('hidden');
    next.textContent = checkpointIndex >= checkpointQuestions.length - 1 ? '查看结果' : '下一题';
  }

  function nextCheckpoint() {
    if (checkpointIndex >= checkpointQuestions.length - 1) {
      finishCheckpoint();
      return;
    }
    checkpointIndex += 1;
    renderCheckpointQuestion();
  }

  function finishCheckpoint() {
    document.querySelector('#checkpointOptions').classList.add('hidden');
    document.querySelector('#checkpointQuestion').classList.add('hidden');
    document.querySelector('#checkpointNext').classList.add('hidden');
    document.querySelector('#checkpointFeedback').textContent = '';
    document.querySelector('#checkpointDone').classList.remove('hidden');
    const percent = Math.round((checkpointCorrect / checkpointQuestions.length) * 100);
    const passed = percent >= MASTERY_PASS_PERCENT;
    const mistakes = checkpointRunMistakes;
    const mistakeBox = document.querySelector('#checkpointMistakes');
    const mistakeList = document.querySelector('#checkpointMistakeList');
    const retryButton = document.querySelector('#checkpointRetryWrong');
    document.querySelector('#checkpointScore').textContent = `${checkpointCorrect} / ${checkpointQuestions.length}`;
    document.querySelector('#checkpointMessage').textContent = passed
      ? isAuthenticCore(session) ? '知识小测通过。接下来在琴上完成实练目标，再做课末自评。' : checkpointRetryMode ? '错题已经补上，这次检查通过。' : '通过。可以保存本次练习，继续下一课。'
      : `还差一点：先补 ${mistakes.length} 个错题，再回来重测。`;
    document.querySelector('#checkpointProgressBar').style.width = '100%';
    if (mistakeBox && mistakeList) {
      const unique = [...new Map(mistakes.map((item) => [item.question.id || item.question.q, item])).values()];
      mistakeBox.classList.toggle('hidden', passed || !unique.length);
      mistakeList.innerHTML = unique.map((item) => `<li><strong>${escapeUi(item.question.focus || item.question.q)}</strong><span>${escapeUi(item.question.explain)}</span></li>`).join('');
      const count = document.querySelector('#checkpointMistakeCount');
      if (count) count.textContent = `${unique.length} 个点`;
      if (retryButton) retryButton.classList.toggle('hidden', passed || !unique.length);
    }
    if (session) {
      const key = session.id;
      const previous = state.mastery?.[key] || { attempts: 0, best: 0 };
      const missedSkills = [...new Set([...(previous.missedSkills || []), ...mistakes.map((item) => item.question.skill).filter(Boolean)])];
      state.mastery = {
        ...(state.mastery || {}),
        [key]: {
          ...previous,
          attempts: (Number(previous.attempts) || 0) + 1,
          best: Math.max(Number(previous.best) || 0, percent),
          last: percent,
          lastResult: passed ? 'passed' : 'retry',
          lastMissedSkills: [...new Set(mistakes.map((item) => item.question.skill).filter(Boolean))],
          missedSkills,
          lastMistakes: mistakes.map((item) => ({ id: item.question.id || item.question.q, focus: item.question.focus || '', explanation: item.question.explain || '' })).slice(0, 5),
          updatedAt: new Date().toISOString()
        }
      };
      if (state.reviews?.[key] && !isAuthenticCore(session)) APP.completeReviewItem(key, passed);
      APP.persist();
    }
  }

  function formatRecordingDuration(seconds) {
    const value = Math.max(0, Math.round(Number(seconds) || 0));
    return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
  }

  function openRecordingDb() {
    if (recordingDbPromise) return recordingDbPromise;
    recordingDbPromise = new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const request = indexedDB.open(RECORDING_DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(RECORDING_STORE)) db.createObjectStore(RECORDING_STORE, { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('IndexedDB open failed'));
    });
    return recordingDbPromise;
  }

  function analyzeRecordingSamples(channel, sampleRate = 48000, durationSeconds = 0) {
    const step = Math.max(1, Math.floor((Number(sampleRate) || 48000) / 50));
    let sumSquares = 0;
    let peak = 0;
    let samples = 0;
    let active = 0;
    const threshold = .008;
    for (let index = 0; index < channel.length; index += step) {
      const value = channel[index];
      const abs = Math.abs(value);
      peak = Math.max(peak, abs);
      sumSquares += value * value;
      if (abs >= threshold) active += 1;
      samples += 1;
    }
    const rms = samples ? Math.sqrt(sumSquares / samples) : 0;
    const activeRatio = samples ? active / samples : 0;
    const peakDb = peak > 0 ? 20 * Math.log10(peak) : -100;
    const rmsDb = rms > 0 ? 20 * Math.log10(rms) : -100;
    const clipped = peak >= .985;
    const silent = activeRatio < .025 || rmsDb < -48;
    let level = '合适';
    let tip = '音量清楚，保留这一段，回放时只记一个下次要改的连接。';
    if (silent) {
      level = '太小';
      tip = '先把麦克风靠近琴一点或提高输入音量，再录 15–30 秒。';
    } else if (peakDb < -24) {
      level = '偏轻';
      tip = '声音能听见但余量偏大；下次把麦克风靠近一点，避免远处环境声盖住琴声。';
    } else if (clipped) {
      level = '过响';
      tip = '峰值已经削波；下次离麦克风远一点或降低输入增益，再听一遍。';
    } else if (activeRatio < .12) {
      level = '断续';
      tip = '有效声音占比偏低；下次从一个小节连续弹到下一个落点，不要只录单音。';
    }
    return {
      durationSeconds: Math.round(Number(durationSeconds) || 0),
      rmsDb: Math.round(rmsDb),
      peakDb: Math.round(peakDb),
      activeRatio: Math.round(activeRatio * 100),
      level,
      silent,
      clipped,
      tip
    };
  }

  function analyzeRecordingBuffer(buffer) {
    return analyzeRecordingSamples(buffer.getChannelData(0), buffer.sampleRate, buffer.duration);
  }

  async function decodeRecordingBlob(blob) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx || !blob) return null;
    const arrayBuffer = await blob.arrayBuffer();
    const ctx = new Ctx();
    try {
      return await new Promise((resolve, reject) => ctx.decodeAudioData(arrayBuffer, resolve, reject));
    } finally {
      ctx.close?.().catch?.(() => {});
    }
  }

  async function analyzeRecordingBlob(blob) {
    try {
      const buffer = await decodeRecordingBlob(blob);
      return buffer ? analyzeRecordingBuffer(buffer) : null;
    } catch (error) {
      return null;
    }
  }

  function compareRecordingAnalysis(previous, current) {
    if (!previous || !current) return null;
    const rmsDelta = Math.round(current.rmsDb - previous.rmsDb);
    const activeDelta = Math.round(current.activeRatio - previous.activeRatio);
    const peakDelta = Math.round(current.peakDb - previous.peakDb);
    const recovered = (current.clipped === false && previous.clipped === true) || (current.silent === false && previous.silent === true) || (current.level === '合适' && previous.level !== '合适');
    const regressed = (current.clipped === true && previous.clipped === false) || (current.silent === true && previous.silent === false) || (current.level !== '合适' && previous.level === '合适');
    const stableLevel = current.level === previous.level && Math.abs(rmsDelta) <= 3;
    const moreActive = activeDelta >= 8 && !regressed;
    let trend = '差不多';
    let tip = '两遍音量条件接近，可以接着比较演奏内容。';
    if (recovered) {
      trend = '更稳';
      tip = '这一遍进入更可复盘的音量状态；下次只改一个连接或节奏点。';
    } else if (regressed) {
      trend = '又偏了';
      tip = '这一遍出现了上一遍没有的音量问题，先固定麦克风距离，再重录一条。';
    } else if (stableLevel) {
      trend = '一致';
      tip = '两遍音量条件稳定，可以把注意力放到节奏和连接上。';
    } else if (moreActive) {
      trend = '更连贯';
      tip = '这一遍有效声音更多，继续保留同一种录法。';
    }
    return { previous, current, rmsDelta, activeDelta, peakDelta, trend, tip };
  }

  function renderRecordingCompare(comparison, prefix = 'recordingCompare') {
    const panel = document.querySelector(`#${prefix}`);
    if (!panel) return;
    panel.classList.toggle('hidden', !comparison);
    if (!comparison) return;
    const before = document.querySelector(`#${prefix}Before`);
    const after = document.querySelector(`#${prefix}After`);
    const delta = document.querySelector(`#${prefix}Delta`);
    const tip = document.querySelector(`#${prefix}Tip`);
    if (before) before.textContent = `${comparison.previous.level} · ${comparison.previous.rmsDb} dB`;
    if (after) after.textContent = `${comparison.current.level} · ${comparison.current.rmsDb} dB`;
    if (delta) {
      delta.textContent = comparison.trend;
      delta.dataset.trend = comparison.trend;
    }
    if (tip) tip.textContent = comparison.tip;
  }

  function renderRecordingAnalysis(analysis, prefix = 'recordingCheck') {
    const panel = document.querySelector(`#${prefix}`);
    if (!panel) return;
    panel.classList.toggle('hidden', !analysis);
    if (!analysis) return;
    const duration = document.querySelector(`#${prefix}Duration`);
    const level = document.querySelector(`#${prefix}Level`);
    const silence = document.querySelector(`#${prefix}Silence`);
    const tip = document.querySelector(`#${prefix}Tip`);
    if (duration) duration.textContent = `${analysis.durationSeconds} 秒`;
    if (level) {
      level.textContent = analysis.level;
      level.dataset.level = analysis.level;
    }
    if (silence) silence.textContent = analysis.silent ? '明显' : `${analysis.activeRatio}% 有声`;
    if (tip) tip.textContent = analysis.tip;
  }

  async function putRecordingRecord(record) {
    const db = await openRecordingDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(RECORDING_STORE, 'readwrite');
      transaction.objectStore(RECORDING_STORE).put(record);
      transaction.oncomplete = () => resolve(record);
      transaction.onerror = () => reject(transaction.error || new Error('Recording save failed'));
      transaction.onabort = () => reject(transaction.error || new Error('Recording save aborted'));
    });
  }

  async function getRecordingRecord(id) {
    if (!id) return null;
    const db = await openRecordingDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(RECORDING_STORE, 'readonly');
      const request = transaction.objectStore(RECORDING_STORE).get(id);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error('Recording read failed'));
    });
  }

  async function deleteRecordingRecord(id) {
    if (!id) return;
    const db = await openRecordingDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(RECORDING_STORE, 'readwrite');
      transaction.objectStore(RECORDING_STORE).delete(id);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error('Recording delete failed'));
    });
  }

  async function clearAllRecordingRecords() {
    const db = await openRecordingDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(RECORDING_STORE, 'readwrite');
      transaction.objectStore(RECORDING_STORE).clear();
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error('Recording clear failed'));
      transaction.onabort = () => reject(transaction.error || new Error('Recording clear aborted'));
    });
  }

  async function deleteRecordingDatabase() {
    if (recordingDbPromise) {
      try { const db = await recordingDbPromise; db.close(); } catch (error) {}
      recordingDbPromise = null;
    }
    return new Promise((resolve) => {
      try {
        const request = indexedDB.deleteDatabase(RECORDING_DB_NAME);
        request.onsuccess = () => resolve();
        request.onerror = () => resolve();
        request.onblocked = () => resolve();
      } catch (error) {
        resolve();
      }
    });
  }

  function recordingFileName(metadata) {
    const safeTitle = String(metadata?.title || 'piano-practice').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 48);
    const extension = String(metadata?.mimeType || '').includes('mp4') ? 'm4a' : 'webm';
    return `${safeTitle}-${String(metadata?.createdAt || new Date().toISOString()).slice(0, 10)}.${extension}`;
  }

  function setRecordingStatus(message, hint = '') {
    const status = document.querySelector('#recordingStatus');
    const hintEl = document.querySelector('#recordingHint');
    const time = document.querySelector('#recordingTime');
    if (status) status.textContent = message;
    if (hintEl && hint) hintEl.textContent = hint;
    if (time) time.textContent = formatRecordingDuration(recordingState.elapsed || 0);
    document.querySelector('#recordingOrb')?.classList.toggle('active', recordingState.recorder?.state === 'recording');
  }

  function syncRecordingControls() {
    const supported = recordingState.supported && location.protocol !== 'file:';
    const active = recordingState.recorder?.state === 'recording';
    const ready = Boolean(recordingState.metadata && recordingState.blob);
    const start = document.querySelector('#startRecording');
    const stop = document.querySelector('#stopRecording');
    const play = document.querySelector('#playRecording');
    const download = document.querySelector('#downloadRecording');
    const remove = document.querySelector('#deleteRecording');
    const audio = document.querySelector('#recordingAudio');
    if (start) {
      start.disabled = !supported || active;
      start.textContent = active ? '录音中' : ready ? '重新录音' : '开始录音';
    }
    if (stop) stop.disabled = !active;
    if (play) play.classList.toggle('hidden', !ready || active);
    if (download) download.classList.toggle('hidden', !ready || active);
    if (remove) remove.classList.toggle('hidden', !ready || active);
    if (audio) {
      audio.hidden = !ready || active;
      if (ready && recordingState.objectUrl && audio.src !== recordingState.objectUrl) audio.src = recordingState.objectUrl;
      if (!ready) audio.removeAttribute('src');
    }
    document.querySelector('#openRecording')?.setAttribute('aria-expanded', String(!document.querySelector('#recordingPanel')?.classList.contains('hidden')));
  }

  function clearRecordingView() {
    if (recordingState.timerId) clearInterval(recordingState.timerId);
    recordingState.timerId = null;
    recordingState.recorder = null;
    recordingState.chunks = [];
    recordingState.startedAt = 0;
    recordingState.elapsed = 0;
    recordingState.blob = null;
    recordingState.mimeType = '';
    recordingState.id = null;
    recordingState.metadata = null;
    recordingState.analysis = null;
    recordingState.previousAnalysis = null;
    recordingState.comparison = null;
    recordingState.error = '';
    if (recordingState.objectUrl) URL.revokeObjectURL(recordingState.objectUrl);
    recordingState.objectUrl = '';
    const audio = document.querySelector('#recordingAudio');
    if (audio) {
      audio.pause?.();
      audio.removeAttribute('src');
      audio.load?.();
    }
    if (recordingState.stream) recordingState.stream.getTracks().forEach((track) => track.stop());
    recordingState.stream = null;
    const download = document.querySelector('#downloadRecording');
    if (download) download.removeAttribute('href');
    renderRecordingAnalysis(null, 'recordingCheck');
    renderRecordingCompare(null, 'recordingCompare');
    setRecordingStatus('准备好后开始录音', recordingState.supported ? '麦克风只在你点击后启用 · 最长 60 秒' : '需在本地服务或 HTTPS 中录音');
    syncRecordingControls();
  }

  function openRecordingPanel(focus = true) {
    const panel = document.querySelector('#recordingPanel');
    if (!panel) return;
    panel.classList.remove('hidden');
    syncRecordingTask();
    if (!recordingState.supported || location.protocol === 'file:') {
      setRecordingStatus('此环境暂不能录音', '用 HTTPS 或本地服务打开后即可录音；播放和练习不受影响');
    } else if (!recordingState.recorder && !recordingState.metadata) {
      setRecordingStatus('准备好后开始录音', '麦克风只在你点击后启用 · 最长 60 秒');
    }
    syncRecordingControls();
    if (focus) panel.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function closeRecordingPanel() {
    if (recordingState.recorder?.state === 'recording') {
      APP.showToast('先停止录音，再收起面板。');
      return;
    }
    document.querySelector('#recordingPanel')?.classList.add('hidden');
    syncRecordingControls();
  }

  function isReviewSession(item) {
    return Boolean(item?.isReview || (item?.sourceId && /^复习：/.test(item.title)));
  }

  function recordingTaskFor(type = '') {
    if (!session) return '录当前练习段落，连续弹 15–30 秒。';
    if (session.repertoireId) return `录下 ${session.title.replace('曲目训练：', '')} 当前阶段的 10–20 秒，重点听连接是否连续。`;
    if (session.stageId) return `录下 ${session.stageLabel || '当前阶段'} 的核心片段 20–30 秒，对照晋级标准。`;
    if (type === 'review' || isReviewSession(session)) return '录下上次卡住的两小节，慢速连续弹 15–30 秒。';
    if (session.quick) return `录下 ${session.title.replace('5 分钟快练：', '')} 的当前小段 10–15 秒，只检查一个动作。`;
    return '录下当前练习段落 15–30 秒，连续弹到下一个落点，不停下来修正。';
  }

  function syncRecordingTask() {
    const task = recordingTaskFor();
    const label = document.querySelector('#recordingTask');
    if (label) label.textContent = task;
    return task;
  }

  function recordedStepContext() {
    const step = session?.steps?.[stepIndex] || {};
    return {
      sessionId: session?.id || '',
      sourceId: session?.sourceId || '',
      title: session?.title || '钢琴练习',
      stepIndex,
      stepTitle: step.title || '',
      task: syncRecordingTask()
    };
  }

  async function startRecording() {
    if (!session) return;
    if (!recordingState.supported || location.protocol === 'file:') {
      setRecordingStatus('此环境暂不能录音', '用 HTTPS 或本地服务打开后即可录音；播放和练习不受影响');
      return;
    }
    if (recordingState.recorder?.state === 'recording') return;
    const previousId = recordingState.metadata?.id || null;
    const previousAnalysis = recordingState.analysis || null;
    const context = recordedStepContext();
    recordingState.error = '';
    recordingState.chunks = [];
    setRecordingStatus('正在请求麦克风…', '请在浏览器提示中允许使用麦克风');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        video: false
      });
      const candidates = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'];
      const mimeType = candidates.find((type) => window.MediaRecorder?.isTypeSupported?.(type)) || '';
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 128000 } : undefined);
      recordingState.stream = stream;
      recordingState.recorder = recorder;
      recordingState.startedAt = performance.now();
      recordingState.elapsed = 0;
      recordingState.mimeType = recorder.mimeType || mimeType || 'audio/webm';
      recordingState.replaceId = previousId;
      recordingState.previousAnalysis = previousAnalysis;
      recorder.addEventListener('dataavailable', (event) => {
        if (event.data?.size) recordingState.chunks.push(event.data);
      });
      recorder.addEventListener('stop', async () => {
        const durationSeconds = Math.max(1, Math.min(RECORDING_MAX_SECONDS, Math.round((performance.now() - recordingState.startedAt) / 1000) || 1));
        const blob = new Blob(recordingState.chunks, { type: recordingState.mimeType });
        recordingState.stream?.getTracks().forEach((track) => track.stop());
        recordingState.stream = null;
        if (recordingState.timerId) clearInterval(recordingState.timerId);
        recordingState.timerId = null;
        recordingState.recorder = null;
        if (!blob.size) {
          recordingState.error = 'empty';
          setRecordingStatus('没有录到声音', '检查麦克风后重新开始');
          syncRecordingControls();
          return;
        }
        const id = `recording-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const analysis = await analyzeRecordingBlob(blob);
        const comparison = previousAnalysis && analysis ? compareRecordingAnalysis(previousAnalysis, analysis) : null;
        const metadata = {
          id,
          ...context,
          durationSeconds,
          mimeType: recordingState.mimeType,
          createdAt: new Date().toISOString(),
          deviceId: RECORDING_DEVICE_ID,
          analysis,
          comparison
        };
        try {
          await putRecordingRecord({ id, blob, metadata });
          if (recordingState.replaceId && recordingState.replaceId !== id) {
            const replacedId = recordingState.replaceId;
            await deleteRecordingRecord(replacedId).catch(() => {});
            state.history = state.history.map((entry) => entry.recording?.id === replacedId ? { ...entry, recording: publicRecordingMetadata(metadata) } : entry);
          }
          recordingState.replaceId = null;
          recordingState.blob = blob;
          recordingState.id = id;
          recordingState.metadata = metadata;
          recordingState.analysis = analysis;
          recordingState.comparison = comparison;
          recordingState.elapsed = durationSeconds;
          if (recordingState.objectUrl) URL.revokeObjectURL(recordingState.objectUrl);
          recordingState.objectUrl = URL.createObjectURL(blob);
          recordingsThisSession.add(id);
          if (APP.state.activeSession?.id === context.sessionId) APP.state.activeSession.recording = metadata;
          APP.persist({ sync: false });
          const download = document.querySelector('#downloadRecording');
          if (download) {
            download.href = recordingState.objectUrl;
            download.download = recordingFileName(metadata);
          }
          renderRecordingAnalysis(analysis, 'recordingCheck');
          if (comparison) renderRecordingCompare(comparison, 'recordingCompare');
          setRecordingStatus('录音已保存在本机', `${formatRecordingDuration(durationSeconds)} · ${analysis?.level || '可以回放'} · 不上传`);
          syncRecordingControls();
          APP.showToast('录音已保存，不会上传服务器。');
        } catch (error) {
          recordingState.error = 'storage';
          setRecordingStatus('录音保存失败', '请检查浏览器存储空间后重试');
          syncRecordingControls();
        }
      });
      recorder.addEventListener('error', () => {
        recordingState.error = 'record';
        setRecordingStatus('录音中断', '请检查麦克风权限后重试');
        syncRecordingControls();
      });
      recorder.start(250);
      setRecordingStatus('正在录音', '只留在这台设备 · 再点停止结束');
      syncRecordingControls();
      recordingState.timerId = setInterval(() => {
        if (recordingState.recorder?.state !== 'recording') return;
        recordingState.elapsed = Math.min(RECORDING_MAX_SECONDS, (performance.now() - recordingState.startedAt) / 1000);
        const time = document.querySelector('#recordingTime');
        if (time) time.textContent = formatRecordingDuration(recordingState.elapsed);
        if (recordingState.elapsed >= RECORDING_MAX_SECONDS) stopRecording('limit');
      }, 250);
    } catch (error) {
      recordingState.error = error?.name || 'permission';
      const denied = error?.name === 'NotAllowedError' || error?.name === 'SecurityError';
      setRecordingStatus(denied ? '没有获得麦克风权限' : '无法开始录音', denied ? '允许麦克风后再试，或继续正常练琴' : '检查系统麦克风后重试');
      recordingState.stream?.getTracks().forEach((track) => track.stop());
      recordingState.stream = null;
      recordingState.recorder = null;
      syncRecordingControls();
    }
  }

  function stopRecording(reason = 'manual') {
    if (recordingState.recorder?.state !== 'recording') return;
    recordingState.elapsed = Math.max(1, Math.min(RECORDING_MAX_SECONDS, (performance.now() - recordingState.startedAt) / 1000));
    setRecordingStatus(reason === 'limit' ? '已到 60 秒，正在保存…' : '正在保存录音…', '');
    try {
      recordingState.recorder.stop();
    } catch (error) {
      recordingState.error = 'stop';
      setRecordingStatus('停止录音失败', '请重试');
      syncRecordingControls();
    }
  }

  async function restoreSessionRecording(metadata) {
    if (!metadata?.id) return;
    try {
      const record = await getRecordingRecord(metadata.id);
      if (!record?.blob || !session) return;
      recordingState.metadata = { ...metadata, ...(record.metadata || {}) };
      recordingState.analysis = recordingState.metadata.analysis || await analyzeRecordingBlob(record.blob);
      recordingState.comparison = recordingState.metadata.comparison || null;
      recordingState.id = metadata.id;
      recordingState.blob = record.blob;
      recordingState.mimeType = metadata.mimeType || record.blob.type || 'audio/webm';
      recordingState.elapsed = Number(metadata.durationSeconds) || 0;
      if (recordingState.objectUrl) URL.revokeObjectURL(recordingState.objectUrl);
      recordingState.objectUrl = URL.createObjectURL(record.blob);
      const download = document.querySelector('#downloadRecording');
      if (download) {
        download.href = recordingState.objectUrl;
        download.download = recordingFileName(recordingState.metadata);
      }
      renderRecordingAnalysis(recordingState.analysis, 'recordingCheck');
      if (recordingState.comparison) renderRecordingCompare(recordingState.comparison, 'recordingCompare');
      setRecordingStatus('上次的录音还在', `${formatRecordingDuration(recordingState.elapsed)} · 可以回放或继续练习`);
      syncRecordingControls();
    } catch (error) {
      recordingState.error = 'restore';
    }
  }

  async function deleteCurrentRecording() {
    if (recordingState.recorder?.state === 'recording') return;
    const id = recordingState.metadata?.id;
    if (!id) return;
    try { await deleteRecordingRecord(id); } catch (error) {}
    if (APP.state.activeSession?.id === recordingState.metadata?.sessionId && APP.state.activeSession.recording?.id === id) delete APP.state.activeSession.recording;
    state.history = state.history.map((entry) => {
      if (entry.recording?.id !== id) return entry;
      const next = { ...entry };
      delete next.recording;
      return next;
    });
    recordingsThisSession.delete(id);
    clearRecordingView();
    APP.persist({ sync: false });
    APP.showToast('录音已从本机删除。');
  }

  function closeRecordingModal() {
    const modal = document.querySelector('#recordingModal');
    const audio = document.querySelector('#historyRecordingAudio');
    if (audio) { audio.pause?.(); audio.removeAttribute('src'); audio.load?.(); }
    if (historyRecording?.objectUrl) URL.revokeObjectURL(historyRecording.objectUrl);
    historyRecording = null;
    renderRecordingAnalysis(null, 'historyRecordingCheck');
    renderRecordingCompare(null, 'historyRecordingCompare');
    modal?.classList.add('hidden');
    document.body.style.overflow = document.querySelector('.modal-backdrop:not(.hidden)') ? 'hidden' : '';
    syncModalFocus();
  }

  function deleteHistoryRecording() {
    if (!historyRecording) return;
    const id = historyRecording.entry.recording?.id;
    confirmAction({
      title: '删除这段录音？',
      body: '音频只从这台设备删除，练习记录和文字复盘会保留。',
      confirmLabel: '删除录音',
      onConfirm: () => {
        deleteRecordingRecord(id).catch(() => {});
        state.history = state.history.map((entry) => {
          if (entry.recording?.id !== id) return entry;
          const next = { ...entry };
          delete next.recording;
          return next;
        });
        APP.persist();
        closeRecordingModal();
        renderStats();
        APP.showToast('录音已删除，练习记录仍保留。');
      }
    });
  }

  function isAuthenticCore(item) {
    return Boolean(isNormalLesson(item) && item.authenticPractice && Array.isArray(item.practicePlan?.checks) && item.practicePlan.checks.length === 3);
  }

  // Staff-reading is deliberately independent of the electronic keyboard.
  // Original exercises are static notation, never a sequence of illuminated keys.
  function renderSightScore(score) {
    const figure = $('#lessonSightScore');
    const svg = $('#lessonSightSvg');
    const names = $('#lessonSightNames');
    if (!figure || !svg || !names) return;
    figure.classList.toggle('hidden', !score);
    svg.replaceChildren();
    names.textContent = '';
    names.classList.add('hidden');
    $('#lessonSightReveal').setAttribute('aria-expanded', 'false');
    $('#lessonSightReveal').textContent = '查看音名与时值';
    if (!score) return;
    $('#lessonSightCaption').textContent=`${score.clef==='bass'?'低音谱号 · 左手':'高音谱号 · 右手'} · ${score.meter.join('/')} 拍`;
    names.textContent=drawPracticeStaff(svg,score);
  }

  function drawPracticeStaff(svg,score,startBar=1) {
    svg.replaceChildren();
    const measures = score.measures;
    const meter = score.meter;
    if (!Array.isArray(measures) || !measures.length || !Array.isArray(meter)) {
      return '';
    }
    const clef = score.clef === 'bass' ? 'bass' : 'treble';
    const steps = {C:0,D:1,E:2,F:3,G:4,A:5,B:6};
    const staffBottom = 94, stepHeight = 6;
    const anchor = clef === 'bass' ? 2*7+4 : 4*7+2;
    const width = Math.max(350, 84 + measures.length * 150);
    const height = 158;
    const ns = 'http://www.w3.org/2000/svg';
    function draw(tag, attrs, content) {
      const node = document.createElementNS(ns,tag);
      for (const [k,v] of Object.entries(attrs)) node.setAttribute(k,String(v));
      if (content !== undefined) node.textContent = content;
      svg.appendChild(node); return node;
    }
    function line(x1,y1,x2,y2,strokeWidth=1.4) {
      return draw('line',{x1,y1,x2,y2,stroke:'currentColor','stroke-width':strokeWidth});
    }
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('aria-label',`${clef==='bass'?'低音':'高音'}谱号 ${meter.join('/')}拍，共${measures.length}小节；音名和时值可单独展开。`);
    for (let i=0;i<5;i++) line(13,staffBottom-i*12,width-13,staffBottom-i*12,1);
    draw('text',{x:15,y:clef==='bass'?83:92,'font-size':clef==='bass'?44:42,fill:'currentColor','font-family':'Segoe UI Symbol, Noto Music, Bravura, serif'},clef==='bass'?'𝄢':'𝄞');
    draw('text',{x:57,y:67,'font-size':21,'font-weight':600,fill:'currentColor'},meter[0]);
    draw('text',{x:57,y:90,'font-size':21,'font-weight':600,fill:'currentColor'},meter[1]);
    const barWidth=(width-96)/measures.length;
    const sequence=[];
    measures.forEach((bar,index)=>{
      const x0=84+barWidth*index,unit=(barWidth-26)/Number(meter[0]);
      let beat=0;const label=[];
      bar.forEach((item)=>{
        const duration=Number(item.beats);
        // Align attacks by beat across both staves, not by note length.
        const x=x0+15+unit*beat;
        const note=String(item.note||'rest');
        const m=note.match(/^([A-G])([#b]?)(-?\d)$/);
        if(m){
          const diatonic=Number(m[3])*7+steps[m[1]],delta=diatonic-anchor,y=staffBottom-delta*stepHeight;
          for(let d=-2; d>=delta;d-=2)line(x-10,staffBottom-d*stepHeight,x+10,staffBottom-d*stepHeight);
          for(let d=10; d<=delta;d+=2)line(x-10,staffBottom-d*stepHeight,x+10,staffBottom-d*stepHeight);
          if(m[2])draw('text',{x:x-17,y:y+5,'font-size':18,fill:'currentColor'},m[2]==='#'?'♯':'♭');
          draw('ellipse',{cx:x,cy:y,rx:7.1,ry:4.8,transform:`rotate(-18 ${x} ${y})`,fill:duration>=2?'var(--practice-score-paper, #fff)':'currentColor',stroke:'currentColor','stroke-width':1.7});
          if(duration<4){
            const up=delta<4, stemX=x+(up?6.4:-6.4), stemY=y+(up?-32:32);
            line(stemX,y,stemX,stemY,1.5);
            if(duration===1.5||duration===3)draw('circle',{cx:x+13,cy:y-(delta%2===0?6:0),r:2,fill:'currentColor'});
            if(duration===0.5)draw('path',{d:`M${stemX},${stemY} q 14 ${up?9:-9} 7 ${up?23:-23}`,fill:'none',stroke:'currentColor','stroke-width':2});
          }
          label.push(`${note}（${duration} 拍）`);
        } else {
          if(duration===4||duration===2)draw('rect',{x:x-7,y:duration===4?58:65,width:14,height:6,fill:'currentColor'});
          else if(duration===0.5) { draw('circle',{cx:x-4,cy:60,r:3.6,fill:'currentColor'}); draw('path',{d:`M${x-3} 60 q 8 4 11 -3 l -10 27`,fill:'none',stroke:'currentColor','stroke-width':2}); }
          else draw('path',{d:`M${x-3} 51 l 8 13 -6 10 7 8 q -10 -3 -5 9`,fill:'none',stroke:'currentColor','stroke-width':2.8,'stroke-linejoin':'round'});
          label.push(`休止（${duration} 拍）`);
        }
        beat+=duration;
      });
      sequence.push(`第${startBar+index}小节：${label.join('、')}`);
      line(x0+barWidth-2,staffBottom-48,x0+barWidth-2,staffBottom);
      draw('text',{x:x0+8,y:144,'font-size':12,fill:'currentColor'},String(startBar+index));
    });
    return sequence.join('；');
  }

  function renderCapstoneScore(piece,step) {
    const box=$('#lessonCapstoneScore'), contents=$('#lessonCapstoneStaves');
    box.classList.toggle('hidden',!piece?.scoreImage&&!piece?.staves?.length);
    contents.replaceChildren();
    contents.classList.remove('zoomed');$('#capstoneZoom').setAttribute('aria-pressed','false');$('#capstoneZoom').textContent='放大原谱';
    if(piece?.scoreImage){
      box.open=step.key==='learn';
      const img=document.createElement('img');img.src=piece.scoreImage;img.className='historic-score';img.alt=piece.title+' · '+piece.composer+' · '+piece.edition+' 完整原谱';
      contents.append(img);return;
    }
    if(!piece?.staves?.length)return;
    box.open = step.key === 'learn';
    const bars=piece.staves[0].measures.length;
    // Four bars per row on a wider workspace, two on a narrow device.
    const batch=innerWidth<650?2:4;
    for(let start=0; start<bars; start+=batch){
      const system=document.createElement('div');system.className='capstone-system';
      for(const staff of piece.staves){
        const row=document.createElement('div');row.className='capstone-staff';
        const label=document.createElement('small');label.textContent=staff.clef==='bass'?'左手':'右手';
        const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('role','img');
        drawPracticeStaff(svg,{...staff,measures:staff.measures.slice(start,start+batch)},start+1);
        row.append(label,svg);system.append(row);
      }
      contents.append(system);
    }
  }

  function renderPracticeGuide(step) {
    const guide = $('#lessonPracticeGuide');
    const plan = session?.practicePlan;
    guide.classList.toggle('hidden', !session?.authenticPractice || !plan);
    $('#lessonPhysicalMaterial').textContent=plan?.material || '';
    $('#lessonFallback').textContent=plan?.fallback || '';
    $('#lessonChallenge').textContent=plan?.challenge || '';
    const study=plan?.pieceStudy;
    const capstone=plan?.capstone || (study && DATA.weeks.flatMap(w=>w.sessions).map(s=>s.practicePlan?.capstone).find(p=>p?.id===study.ref));
    const capstoneBox=$('#lessonCapstone');
    capstoneBox.classList.toggle('hidden',!capstone);
    $('#lessonCapstoneLabel').textContent=study?'阶段曲目 · 分段练习':'阶段代表曲目';
    $('#lessonCapstoneTitle').textContent=capstone?.title||'';
    $('#lessonCapstoneMeta').textContent=capstone?.composer?[capstone.composer,capstone.work,capstone.grade,capstone.edition].filter(Boolean).join(' · '):'';
    $('#lessonCapstoneFocus').hidden=!study;$('#lessonCapstoneFocus').textContent=study?.focus||'';
    $('#lessonCapstoneDescription').textContent=capstone?.description||'';
    $('#capstoneNoteText').textContent=capstone?plan.material:'';
    const link=$('#lessonCapstoneLink'); link.classList.add('hidden');link.removeAttribute('href');
    if(capstone?.scoreUrl){try{const url=new URL(capstone.scoreUrl);if(url.protocol==='https:'){link.href=url.href;link.classList.remove('hidden');}}catch{}}
    const syllabus=$('#lessonCapstoneSyllabus');syllabus.classList.add('hidden');syllabus.removeAttribute('href');
    if(capstone?.syllabusUrl){try{const url=new URL(capstone.syllabusUrl);if(url.protocol==='https:'){syllabus.href=url.href;syllabus.classList.remove('hidden');}}catch{}}
    renderCapstoneScore(capstone,step);
    $('#stepTitle').closest('.step-instruction').after(capstoneBox);
    renderSightScore(session?.authenticPractice && step.key==='sight' ? plan?.sightScore : null);
    capstoneBox.dataset.step=step.key;$('#lessonPassStandard').open=step.key==='reflect';$('#lessonDetails').open=!lessonWeb||['learn','reflect'].includes(step.key);
    $('#openPlayAlong').hidden=true;
    $('#lessonTutor').hidden=true;
  }

  // Small, explicitly scoped keyboard activities. They teach recognition, pitch,
  // subdivision and listening; a browser cannot assess physical piano technique.
  const lessonNames=['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'];
  const lessonWhiteCodes=['A','S','D','F','G','H','J','K','L','Z','X','C','V','B','N'];
  const lessonBlackCodes=['W','E','T','Y','U','I','O','P','R','Q'];
  let lessonWeb=true, lessonKeyNames=true, lessonTask=null, lessonKeyTimers=new Map(), earTimer=null, lessonEarVoice=null;
  function noteLabel(midi){return lessonNames[midi%12]+(Math.floor(midi/12)-1);}
  function noteToMidi(note){
    if(note==='rest')return null;
    const m=String(note).replace('♯','#').replace('♭','b').match(/^([A-G])([#b]?)(-?\d)$/);
    if(!m)return undefined;
    return (Number(m[3])+1)*12+({C:0,D:2,E:4,F:5,G:7,A:9,B:11}[m[1]])+(m[2]==='#'?1:m[2]==='b'?-1:0);
  }
  function lessonTaskAnchor(){
    const title=session?.title||'', plan=session?.practicePlan;
    if(/低音|左手/.test(title))return 53; // F3 staff landmark
    if(/G 五指|G大调/.test(title))return 67;
    if(/F 位置|B♭|降号/.test(title))return 65;
    if(plan?.sightScore?.clef==='bass')return 53;
    return 60;
  }
  // Introductory six-screen tutorial. Only original elementary examples and
  // isolated notes are used. Progress is part of the existing local state.
  const PROLOGUE=[
    {title:'两颗黑键，是你的路标',teach:'黑键按“两颗、三颗”交替排列。每组两颗黑键左边紧挨的白键叫 C。',question:'找两颗黑键，点它们左边紧挨的白键。',kind:'key',low:60,high:71,answer:60,help:'先数出两颗相邻黑键，再找左边紧挨的白键。',success:'找对了！这个音叫 C。'},
    {title:'同一个 C，不同的高度',teach:'中央 C（C4）在真实钢琴中部附近。越往右，声音越高；下一次 C 比它高一个八度。',question:'已经标出 C4。找出它右边下一个 C。',kind:'key',low:60,high:79,mark:60,answer:72,help:'沿右侧找下一组两颗黑键，再点它们左边的白键。',success:'这就是 C5，比中央 C 高一个八度。'},
    {title:'五线谱上的中央 C',teach:'五线谱从下面往上数。高音谱号的第二线是 G4，第一线下面的小加线是中央 C4。',question:'图中下加一线上的音是什么？',kind:'choice',visual:'treble',options:['E4','C4','G4'],answer:1,help:'中央 C 在第一线下方额外画出的小横线。',success:'正确！从中央 C 向上一个相邻音是 D。'},
    {title:'低音谱号的新路标',teach:'低音谱号的两个点夹住第四线 F3。从这条线向上相邻的是 G3，向下是 E3。',question:'图中第四线的音叫什么？',kind:'choice',visual:'bass',options:['F3','D3','C4'],answer:0,help:'请从谱表底部往上数四条线；两点夹住的是 F3。',success:'找到 F3 了！现在你能分别从高、低音谱的地标读起。'},
    {title:'音乐的脚步：节拍',teach:'四分音符占一拍，二分音符占两拍，四分休止符安静一拍。休止时也继续数拍。',question:'下面三个符号一共占多少拍？',kind:'choice',visual:'rhythm',options:['3 拍','5 拍','4 拍'],answer:2,help:'一拍 + 两拍 + 一拍休息，再数一次。',success:'1 + 2 + 1 = 4 拍，休止也算在时间里。'},
    {title:'十根手指，两套编号',teach:'左右手都从拇指编号 1 到小指 5。坐稳、肩放松、手腕自然，弹不舒服就停下来。',question:'哪一只手的拇指叫 1 指？',kind:'choice',visual:'fingers',options:['只有右手','两只手都是','只有左手'],answer:1,help:'两只手都是从拇指开始编号。',success:'基本准备完成！下一步就可以真正开始弹琴。'}
  ];
  let introIndex=0,introAnswered=false,introReview=false;
  function openPrologue(){
    if(!$('#lessonModal').classList.contains('hidden'))return;
    introReview=Boolean(state.prologue?.completed)||!APP.prologueRequired();
    introIndex=state.prologue?.completed?0:Math.max(0,Math.min(PROLOGUE.length-1,Math.floor(Number(state.prologue?.index)||0)));
    introAnswered=false;
    $('#prologueModal').classList.remove('hidden');document.body.style.overflow='hidden';
    renderPrologue();
  }
  function closePrologue(){
    $('#prologueModal').classList.add('hidden');
    document.body.style.overflow='';APP.renderAll();
  }
  function renderPrologue(){
    const p=PROLOGUE[introIndex];
    if(!p)return;
    introAnswered=false;
    $('#prologueTitle').textContent=p.title;$('#prologueTeach').textContent=p.teach;$('#prologueQuestion').textContent=p.question;
    $('#prologueCounter').textContent=(introIndex+1)+' / '+PROLOGUE.length;
    $('#prologueProgress').setAttribute('aria-valuenow',String(introIndex));
    $$('#prologueProgress i').forEach((el,i)=>{el.classList.toggle('done',i<introIndex);el.classList.toggle('current',i===introIndex)});
    $('#prologueFeedback').textContent='按上方提示完成任务。';$('#prologueFooter').dataset.tone='neutral';
    $('#prologueNext').textContent=introIndex===PROLOGUE.length-1?'完成序章':'继续';$('#prologueNext').disabled=true;
    const visual=$('#prologueVisual'),answer=$('#prologueAnswers');visual.replaceChildren();answer.replaceChildren();answer.hidden=p.kind==='key';
    if(p.kind==='key'){
      const keyboard=document.createElement('div');keyboard.className='intro-keyboard';keyboard.setAttribute('role','group');keyboard.setAttribute('aria-label','选择白键');
      const whites=[],blacks=[];
      for(let n=p.low;n<=p.high;n++){if([1,3,6,8,10].includes(n%12))blacks.push({n,boundary:whites.length});else whites.push(n);}
      keyboard.style.setProperty('--n',whites.length);
      for(const n of whites){const b=document.createElement('button');b.type='button';b.className='intro-white';b.dataset.introMidi=n;b.setAttribute('aria-label','白键 '+(whites.indexOf(n)+1));b.textContent=p.mark===n?'C4':'';b.addEventListener('click',()=>{playTone(440*2**((n-69)/12),.55,n);answerPrologue(n,b)});keyboard.append(b)}
      for(const {n,boundary} of blacks){const b=document.createElement('button');b.type='button';b.className='intro-black';b.dataset.introMidi=n;b.style.left=(boundary/whites.length*100)+'%';b.setAttribute('aria-label','黑键');b.addEventListener('click',()=>{playTone(440*2**((n-69)/12),.55,n);answerPrologue(n,b)});keyboard.append(b)}
      visual.append(keyboard);
    }else{
      if(p.visual==='treble'||p.visual==='bass'||p.visual==='rhythm'){
        const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('role','img');
        svg.setAttribute('aria-label',p.visual==='rhythm'?'四分音符、二分音符、四分休止符':p.visual==='treble'?'高音谱，音符位于下加一线':'低音谱，音符位于第四线');
        const measures=p.visual==='rhythm'?[[{note:'C4',beats:1},{note:'C4',beats:2},{note:'rest',beats:1}]]:[[{note:p.visual==='bass'?'F3':'C4',beats:4}]];
        drawPracticeStaff(svg,{clef:p.visual==='bass'?'bass':'treble',meter:[4,4],measures});
        // The score renderer's accessibility label explicitly names the staff and duration, not the answer.
        svg.setAttribute('aria-label',p.visual==='rhythm'?'四分、二分与四分休止符':p.visual==='treble'?'高音谱下加一线的音符':'低音谱第四线的音符');
        visual.append(svg);
      }else if(p.visual==='fingers'){
        const hands=document.createElement('div');hands.className='finger-visual';
        for(const hand of ['左手','右手']){const panel=document.createElement('div'),label=document.createElement('strong'),fingers=document.createElement('div');label.textContent=hand;fingers.className='finger-row';
          for(const n of (hand==='左手'?[5,4,3,2,1]:[1,2,3,4,5])){const finger=document.createElement('span');finger.style.height=(n===1?42:n===3?76:n===5?50:65)+'px';finger.textContent=n;fingers.append(finger)}
          panel.append(label,fingers);hands.append(panel)}
        visual.append(hands)
      }
      p.options.forEach((option,i)=>{const b=document.createElement('button');b.type='button';b.textContent=option;b.dataset.introAnswer=i;b.addEventListener('click',()=>answerPrologue(i,b));answer.append(b)})
    }
    $('#prologueModal .prologue-scene').scrollTop=0;
  }
  function answerPrologue(value,button){
    if(introAnswered)return;
    const p=PROLOGUE[introIndex],correct=value===p.answer;
    $$('#prologueVisual .wrong,#prologueAnswers .wrong').forEach(b=>b.classList.remove('wrong'));
    button.classList.add(correct?'correct':'wrong');
    $('#prologueFeedback').textContent=correct?p.success:p.help;
    $('#prologueFooter').dataset.tone=correct?'success':'try';
    if(correct){introAnswered=true;$('#prologueNext').disabled=false;$('#prologueProgress').setAttribute('aria-valuenow',String(introIndex+1));$$('#prologueProgress i')[introIndex]?.classList.add('done');$$('#prologueVisual button,#prologueAnswers button').forEach(b=>{b.disabled=true;});}
  }
  function advancePrologue(){
    if(!introAnswered)return;
    if(introIndex===PROLOGUE.length-1){state.prologue={index:PROLOGUE.length,completed:true};APP.persist();closePrologue();APP.showToast('序章完成，开始你的钢琴之旅！');if(typeof window.confetti==='function')window.confetti({particleCount:40,spread:65,ticks:75,origin:{y:.7},disableForReducedMotion:true,zIndex:150});if(!introReview)openSession(APP.currentSessionData().id);return;}
    introIndex++;if(!state.prologue?.completed){state.prologue={index:introIndex,completed:false};APP.persist();}
    renderPrologue();
  }

  function buildLessonTask(step){
    const anchor=lessonTaskAnchor(), plan=session?.practicePlan, title=session?.title||'';
    const basic=(session?.week||1)===1;
    let task={kind:'free',title:'在下方琴键按谱练习',text:'根据上面的练习要求弹奏。屏幕琴键可以试听、认音与慢练；实琴动作和触键仍以真实演奏为准。',targets:[],index:0,anchor,feedback:'',tone:'neutral'};
    if(!isAuthenticCore(session))return task;
    if(step.key==='setup'&&(session.week||1)<=2){
      task={...task,kind:'pitch',title:'找到一个起点',text:'点击下方标有 '+noteLabel(anchor)+' 的白键，听一听这个音。若使用实琴，直接在琴上找到同一音。',targets:[anchor]};
    }else if(step.key==='focus'&&plan?.gameConcept){
      const concept=plan.gameConcept;
      task={...task,kind:'concept',title:concept.question,text:concept.teach,concept,done:false};
    }else if(step.key==='technique'&&/拍|节奏|休止/.test(title)){
      const meter=/三拍|3\/4/.test(title)?3:/两拍|2\/4/.test(title)?2:4;
      task={...task,kind:'beat',title:'先把节拍数清',text:'点“拍一下”或按空格，每拍只点一次，数完两小节。开启下方节拍器可跟着它数；这里练习计数，不给速度评分。',meter,index:0,count:meter*2};
    }else if(step.key==='technique'&&(session.week||1)<=3){
      const targets=[anchor,anchor+2,anchor+4,anchor+2];
      task={...task,kind:'pitch',title:'做一组短热身',text:'按照 '+targets.map(noteLabel).join(' → ')+' 慢慢试弹，在实琴上另按本段动作要求练习。',targets};
    }else if(step.key==='sight'){
      const score=plan?.sightScore;
      if(score?.measures?.length){
        const targets=score.measures.flat().map(e=>noteToMidi(e.note)).filter(e=>e!==undefined);
        task={...task,kind:'read',title:'看谱，在键盘上找音',text:'依次弹出上方五线谱的音；遇休止请点“数一个休止”。只检查音高顺序，拍值请自己数清。',targets};
      }else{
        const targets=basic?[60,62,64,60]:[anchor,anchor+2];
        task={...task,kind:'pitch',title:'独立找到音名',text:'还没学到完整五线谱时，先按 '+targets.map(noteLabel).join(' → ')+' 找出琴键。',targets};
      }
    }else if(step.key==='ear'){
      const loud=(session.week||1)>=4&&(session.week%2===0);
      task={...task,kind:'ear',loud,title:loud?'先听，再判断力度':'先听，再判断方向',text:loud?'点击“听两个音”，比较同一个琴键两次声音哪个更强。再试真实钢琴的力度变化。':'点击“听两个音”，听完选择第二个音更高还是更低。之后再用录音工具回听本段实际演奏。',directionCorrect:(stepIndex+Number(session.day||1))%2?'higher':'lower',heard:false,done:false};
    }else if(step.key==='setup'){
      task={...task,title:'准备好身体和琴键',text:'按本段具体说明调整坐姿、放松手腕，试听一两个音，准备好再继续。'};
    }else if(step.key==='focus'||step.key==='technique'){
      task={...task,title:step.key==='focus'?'明确本段练习目标':'按要求做动作练习',text:'先读具体步骤，再用琴键慢练需要的音。这里不把点击音高冒充手型、触键或双手技术评分。'};
    }else if(step.key==='reflect'){
      task={...task,title:'回到本关目标',text:'需要时用键盘再核对难点，随后点击底部“完成并自评”，根据真实演奏逐项确认。'};
    }else if(plan?.capstone||plan?.pieceStudy){
      task={...task,title:'打开原谱，分段演奏',text:'按上方历史原谱与本段指定小节慢练；屏幕琴键仅提供试听与认音，不替代真正的双手动作。'};
    }
    return task;
  }
  function stopLessonSounds(){
    clearTimeout(earTimer);earTimer=null;
    if(lessonEarVoice?.state==='held')lessonEarVoice.release();lessonEarVoice=null;
    for(const timer of lessonKeyTimers.values())clearTimeout(timer);lessonKeyTimers.clear();
  }
  function renderLessonKeyboard(){
    const task=lessonTask, keyboard=$('#lessonKeyboard');if(!task)return;
    const low=task.low,high=task.high, whites=[],blacks=[];
    for(let midi=low;midi<=high;midi++){
      if([1,3,6,8,10].includes(midi%12))blacks.push({midi,boundary:whites.length});
      else whites.push({midi});
    }
    keyboard.replaceChildren();
    keyboard.style.setProperty('--lesson-white-count',whites.length);
    keyboard.style.minWidth=Math.max(0,whites.length*32)+'px';
    function key(entry,black,index){
      const b=document.createElement('button');b.type='button';
      b.className='lesson-piano-key '+(black?'black':'white');b.dataset.midi=entry.midi;
      b.dataset.code=(black?lessonBlackCodes:lessonWhiteCodes)[index]||'';
      b.setAttribute('aria-label',noteLabel(entry.midi)+(b.dataset.code?'，键盘 '+b.dataset.code:''));
      if(black)b.style.left=(entry.boundary/whites.length*100)+'%';
      const name=document.createElement('span');name.className='lesson-note-name';name.textContent=noteLabel(entry.midi);
      const code=document.createElement('kbd');code.textContent=b.dataset.code;code.hidden=!b.dataset.code;
      b.append(name,code);return b;
    }
    whites.forEach((e,i)=>keyboard.append(key(e,false,i)));blacks.forEach((e,i)=>keyboard.append(key(e,true,i)));
    $('#lessonKeyboardRange').textContent=noteLabel(low)+'–'+noteLabel(high);
    keyboard.classList.toggle('hide-note-names',!lessonKeyNames);
    $('#lessonKeyLabels').setAttribute('aria-pressed',String(lessonKeyNames));
    $('#lessonOctaveDown').disabled=low<=36;$('#lessonOctaveUp').disabled=high>=84;
    const scroller=$('#lessonKeyboardScroll');scroller.scrollLeft=0;
  }
  function taskFeedback(message,tone='neutral'){
    if(!lessonTask)return;lessonTask.feedback=message;lessonTask.tone=tone;
    const output=$('#lessonTaskFeedback');output.textContent=message;output.dataset.tone=tone;
    if(isAuthenticCore(session)){const f=$('#linearFeedback');f.textContent=message;f.dataset.tone=tone;}
  }
  function renderConceptOptions(){
    const t=lessonTask,box=$('#lessonConceptOptions');box.replaceChildren();
    if(t?.kind!=='concept'){box.hidden=true;return;}
    box.hidden=false;
    t.concept.options.forEach((option,i)=>{
      const b=document.createElement('button');b.type='button';b.textContent=option;b.dataset.conceptAnswer=i;
      b.addEventListener('click',()=>{
        if(t!==lessonTask||t.done)return;
        box.querySelector('.wrong')?.classList.remove('wrong');
        const correct=i===t.concept.answer;b.classList.add(correct?'correct':'wrong');
        if(correct){t.done=true;box.querySelectorAll('button').forEach(el=>el.disabled=true);taskFeedback('正确！'+t.concept.teach,'success');}
        else taskFeedback('再想想。'+t.concept.teach,'try');
        refreshTask();
      });box.append(b);
    });
  }
  function syncLinearScene(){
    if(!session||!lessonTask)return;
    const linear=isAuthenticCore(session),step=session.steps[stepIndex],t=lessonTask,plan=session.practicePlan;
    const modal=$('#lessonModal');modal.classList.toggle('linear-course',linear);
    $('#linearScene').hidden=!linear;$('#linearStepCounter').hidden=!linear;
    $('#linearFeedback').hidden=!linear;
    if(!linear){
      $('#lessonCapstone').classList.remove('linear-score-hidden');$('#lessonPracticeGuide').classList.remove('linear-score-hidden');$('#lessonWorkbench').classList.remove('empty-workbench');
      $('#lessonKeyboardArea').hidden=false;
      $('#lessonPassStandard').hidden=false;
      $('#timerFace').hidden=false;
      $('#metronomeToggle').hidden=false;$('#openRecording').hidden=false;$('#openCheckpoint').hidden=false;
      $('.lesson-mode-toggle').hidden=false;return;
    }
    $('#linearStepCounter').textContent=(stepIndex+1)+' / '+session.steps.length;
    const labels={setup:'准备',focus:'学一个知识',technique:'试一试',learn:'练一段',sight:'读谱挑战',ear:'听一听',reflect:'自我验收'};
    $('#linearSceneLabel').textContent=(stepIndex+1)+' · '+(labels[step.key]||step.title);
    let title=t.title, instruction=t.text, exercise='';
    if(step.key==='setup'){
      title=t.kind==='pitch'?'准备好，找到起音':'开始今天的练习';
      instruction=t.kind==='pitch'&&lessonWeb?'坐稳、肩放松、手腕自然。'+t.text:String(step.detail||t.text).split('今天必须达到：')[0].trim();
    }else if(t.kind==='concept'){
      title=t.concept.question;instruction=t.concept.teach;
    }else if(step.key==='technique'&&(t.kind==='free'||!lessonWeb&&t.kind==='pitch')){
      title='在琴上试一试';instruction='先慢练一个短动作，轻松后再连接。';
      exercise=String(step.detail||'').split('今天必须达到：')[0].trim();
    }else if(step.key==='technique'&&t.kind==='pitch'){
      title='试一组短音型';instruction=t.text;
    }else if(step.key==='learn'){
      title=plan.capstone?'完成阶段曲目':plan.pieceStudy?'练习指定乐段':'弹出这一段';
      instruction=lessonWeb?'先数清拍子，再按下面的练法慢弹。网页琴键仅提供音高试听，真实触键与协调需要实琴。':'按下面的练法在实琴上完成这一段，遇到错误先缩短再连接。';
      exercise=plan.material||String(step.detail||'').split('今天必须达到：')[0].trim();
    }else if(step.key==='ear'){
      instruction=t.loud?'听同一个音两次，判断第二次的声音强弱。':'听两个音，判断第二个音更高还是更低。';
    }else if(step.key==='reflect'){
      title='准备过关自评';instruction='回想刚才真实演奏的情况。接下来逐项确认三项要求；未达标可以保存并继续练，不会因为计时结束而自动过关。';
      exercise=plan.checks.map((item,i)=>(i+1)+'．'+item).join('\n');
    }else if(!lessonWeb&&t.kind!=='concept'&&t.kind!=='ear'){
      instruction='请在真实钢琴上完成本步，再继续。';
      exercise=step.key==='sight'?'读上方陌生谱，先找首音、数拍，再独立演奏。':String(step.detail||'').split('今天必须达到：')[0].trim();
    }
    $('#linearSceneTitle').textContent=title;
    $('#linearSceneInstruction').textContent=instruction;
    const ex=$('#linearExerciseText');ex.hidden=!exercise;ex.textContent=exercise;
    $('#lessonKeyboardArea').hidden=!lessonWeb||['concept','beat','ear'].includes(t.kind)||step.key==='reflect';
    $('.lesson-mode-toggle').hidden=['concept','ear','beat'].includes(t.kind)||step.key==='reflect';
    $('#lessonCapstone').classList.toggle('linear-score-hidden',step.key!=='learn');
    $('#lessonPassStandard').hidden=true;
    $('#lessonPracticeGuide').classList.add('linear-score-hidden');
    $('#metronomeToggle').hidden=!(t.kind==='beat'||step.key==='learn');
    $('#openRecording').hidden=step.key!=='ear';
    $('#openCheckpoint').hidden=true;
    $('#timerFace').hidden=$('#metronomeToggle').hidden&&$('#openRecording').hidden;
    $('#lessonWorkbench').classList.toggle('empty-workbench',step.key==='reflect');
    const feedback=$('#linearFeedback');feedback.textContent=$('#lessonTaskFeedback').textContent;
    feedback.dataset.tone=$('#lessonTaskFeedback').dataset.tone||'neutral';
    if(step.key==='reflect')$('#completeStep').textContent='去自评';
    else if(!$('#completeStep').disabled)$('#completeStep').textContent='继续';
    else $('#completeStep').textContent='完成任务后继续';
  }

  function refreshTask(){
    const t=lessonTask;if(!t)return;
    $('#lessonWebMode').setAttribute('aria-pressed',String(lessonWeb));$('#lessonRealMode').setAttribute('aria-pressed',String(!lessonWeb));
    const webActive=lessonWeb||t.kind==='concept'||t.kind==='ear'||t.kind==='beat';
    $('#lessonTaskTitle').textContent=webActive?t.title:'在真实钢琴上完成本段';
    $('#lessonTaskText').textContent=lessonWeb?t.text:'照上面的任务与乐谱练习；下方琴键仍可辅助定位和试听。完成后点底部继续，最终按实际演奏自评。';
    const seq=$('#lessonTaskSequence');seq.replaceChildren();
    seq.hidden=!webActive||!['pitch','read'].includes(t.kind);
    $('#lessonConceptOptions').hidden=t.kind!=='concept';
    if(!seq.hidden)for(let i=0;i<t.targets.length;i++){
      const token=document.createElement('span');token.className=i<t.index?'done':i===t.index?'current':'';
      token.textContent=i<t.index?'✓':t.kind==='pitch'?(t.targets[i]===null?'休':noteLabel(t.targets[i])):String(i+1);
      if(i===t.index)token.setAttribute('aria-current','step');seq.append(token);
    }
    $('#lessonEarTask').hidden=!webActive||t.kind!=='ear';
    $('#lessonEarHigher').textContent=t.loud?'第二个更强':'第二个更高';$('#lessonEarLower').textContent=t.loud?'第二个更弱':'第二个更低';
    $('#lessonEarHigher').disabled=!t.heard||t.done;$('#lessonEarLower').disabled=!t.heard||t.done;
    $('#lessonBeatTask').hidden=!webActive||t.kind!=='beat';
    if(t.kind==='beat'){
      const dots=$('#lessonBeatDots');dots.replaceChildren();
      for(let n=0;n<t.meter;n++){const dot=document.createElement('i');dot.classList.toggle('on',n<t.index%t.meter||t.index===t.count);dots.append(dot);}
      $('#lessonBeatCount').textContent=t.index+'/'+t.count+' 拍';$('#lessonTapBeat').disabled=t.index>=t.count;
    }
    $('#lessonRest').hidden=!lessonWeb||t.kind!=='read'||t.targets[t.index]!==null;
    $('#lessonHint').hidden=!lessonWeb||!['pitch','read'].includes(t.kind)||t.index>=t.targets.length||t.targets[t.index]===null;
    $('#lessonRetryTask').hidden=!lessonWeb||t.kind==='free'||!(t.index>0||t.heard||t.done);
    const output=$('#lessonTaskFeedback');
    output.textContent=webActive?t.feedback||((t.kind==='free')?'准备好后继续。':'按提示完成当前任务。'):'在实琴练完后继续。';
    output.dataset.tone=webActive?t.tone:'neutral';
    const finished=t.kind==='free'||(['ear','concept'].includes(t.kind)?t.done:t.kind==='beat'?t.index>=t.count:t.index>=t.targets.length);
    const next=$('#completeStep');
    next.disabled=webActive&&!finished;
    next.textContent=next.disabled?'先完成小练习':stepIndex===session.steps.length-1?'完成并自评':'完成这一段';
    next.title=next.disabled?'请先按本段提示完成当前任务':'';
    syncLinearScene();
  }
  function renderLessonTask(step){
    stopLessonSounds();lessonTask=buildLessonTask(step);
    const notes=lessonTask.targets.filter(Number.isFinite), min=Math.min(lessonTask.anchor,...notes), max=Math.max(lessonTask.anchor,...notes);
    lessonTask.low=Math.max(36,Math.min(72,Math.floor(min/12)*12));
    lessonTask.high=Math.min(84,Math.max(lessonTask.low+12,Math.ceil(max/12)*12));
    if(lessonTask.high-lessonTask.low>24)lessonTask.high=lessonTask.low+24;
    renderLessonKeyboard();renderConceptOptions();refreshTask();
    if(lessonTask.kind==='free')$('#lessonDetails').open=true;
    $('#lessonStepSelect').value=String(stepIndex);
    $('#lessonKeySound').textContent='点击琴键试听';
  }
  function playLessonKey(midi,velocity=.65){
    const t=lessonTask;if(!session||!t||$('#lessonModal').classList.contains('hidden'))return;
    playTone(440*2**((midi-69)/12),.55,midi,velocity);
    const b=$('#lessonKeyboard [data-midi="'+midi+'"]');
    $('#lessonKeySound').textContent=noteLabel(midi);
    if(b){
      b.classList.add('pressed');clearTimeout(lessonKeyTimers.get(midi));
      lessonKeyTimers.set(midi,setTimeout(()=>{b.classList.remove('pressed');lessonKeyTimers.delete(midi)},190));
    }
    if(!lessonWeb||!['pitch','read'].includes(t.kind)||t.index>=t.targets.length)return;
    answerLessonPitch(midi);
  }
  function answerLessonPitch(midi){
    const t=lessonTask;if(!t||!lessonWeb||!['read','pitch'].includes(t.kind)||t.index>=t.targets.length)return;
    $('#lessonKeyboard .hint-key')?.classList.remove('hint-key');
    if(midi!==t.targets[t.index]){
      taskFeedback(midi===null?'这里还不是休止。':t.targets[t.index]===null?'这个位置是休止：先数拍，不弹音。':'刚才是 '+noteLabel(midi)+'，再看看当前目标。','try');return;
    }
    t.index++;
    if(t.index===t.targets.length)taskFeedback(t.kind==='read'?'音高顺序正确！再按拍号数清时值。':'音名都找对了！继续时仍以实际练习为准。','success');
    else taskFeedback(t.kind==='read'?'正确，读下一个音。':'正确，试下一个音。','success');
    refreshTask();
  }
  function shiftLessonKeys(delta){
    const t=lessonTask;if(!t)return;const span=t.high-t.low;
    t.low=Math.max(36,Math.min(84-span,t.low+12*delta));t.high=t.low+span;renderLessonKeyboard();
  }
  function showLessonHint(){
    const t=lessonTask,target=t?.targets[t.index];if(!Number.isFinite(target))return;
    if(target<t.low||target>t.high){const span=t.high-t.low;t.low=Math.max(36,Math.min(84-span,Math.floor(target/12)*12));t.high=t.low+span;renderLessonKeyboard();}
    const b=$('#lessonKeyboard [data-midi="'+target+'"]');b?.classList.add('hint-key');b?.scrollIntoView({block:'nearest',inline:'nearest'});
    taskFeedback('提示：试试标出的 '+noteLabel(target)+'。','neutral');
  }
  function playLessonEarPair(){
    const t=lessonTask;if(!t||t.kind!=='ear')return;
    clearTimeout(earTimer);t.heard=false;t.done=false;refreshTask();
    const first=60,second=t.loud?60:t.directionCorrect==='higher'?64:55;
    const firstVelocity=t.loud?(t.directionCorrect==='higher'?.3:.86):.65,secondVelocity=t.loud?(t.directionCorrect==='higher'?.86:.3):.65;
    lessonEarVoice=playTone(440*2**((first-69)/12),.42,first,firstVelocity);
    taskFeedback('听第一个音……');$('#lessonHearPair').disabled=true;
    earTimer=setTimeout(()=>{
      if(lessonTask!==t||!session)return;
      lessonEarVoice=playTone(440*2**((second-69)/12),.42,second,secondVelocity);
      earTimer=setTimeout(()=>{if(lessonTask!==t||!session)return;t.heard=true;$('#lessonHearPair').disabled=false;taskFeedback(t.loud?'第二个声音比第一个强还是弱？':'第二个音比第一个音高还是低？');refreshTask()},480);
    },650);
  }
  function answerLessonEar(direction){
    const t=lessonTask;if(!t?.heard||t.done)return;
    if(direction===t.directionCorrect){t.done=true;taskFeedback(t.loud?'判断正确！在真实钢琴上也试两种力度。':'判断正确！听音时可以先唱出方向。','success');}
    else taskFeedback(t.loud?'再听一次比较声音的强弱。':'再听一次比较两个音的高低。','try');
    refreshTask();
  }
  function tapLessonBeat(){
    const t=lessonTask;if(t?.kind!=='beat'||t.index>=t.count)return;
    t.index++;
    taskFeedback(t.index===t.count?'两小节计数完成。再在实琴保持同样脉搏。':'继续数下一拍。',t.index===t.count?'success':'neutral');refreshTask();
  }
  function bindLessonWorkbench(){
    const keyboard=$('#lessonKeyboard');
    keyboard.addEventListener('pointerdown',e=>{const b=e.target.closest('[data-midi]');if(b&&e.button===0){e.preventDefault();playLessonKey(Number(b.dataset.midi),pianoVelocityFromPointer(e));}});
    keyboard.addEventListener('click',e=>{const b=e.target.closest('[data-midi]');if(b&&e.detail===0)playLessonKey(Number(b.dataset.midi));});
    $('#lessonWebMode').addEventListener('click',()=>{lessonWeb=true;refreshTask()});
    $('#lessonRealMode').addEventListener('click',()=>{lessonWeb=false;stopLessonSounds();$('#lessonDetails').open=true;$('#lessonHearPair').disabled=false;refreshTask()});
    $('#lessonOctaveDown').addEventListener('click',()=>shiftLessonKeys(-1));$('#lessonOctaveUp').addEventListener('click',()=>shiftLessonKeys(1));
    $('#lessonKeyLabels').addEventListener('click',()=>{lessonKeyNames=!lessonKeyNames;renderLessonKeyboard()});
    $('#lessonHint').addEventListener('click',showLessonHint);
    $('#lessonRest').addEventListener('click',()=>answerLessonPitch(null));
    $('#lessonRetryTask').addEventListener('click',()=>{if(!session)return;renderLessonTask(session.steps[stepIndex]);$('#lessonHearPair').disabled=false;});
    $('#lessonHearPair').addEventListener('click',playLessonEarPair);
    $('#lessonEarHigher').addEventListener('click',()=>answerLessonEar('higher'));$('#lessonEarLower').addEventListener('click',()=>answerLessonEar('lower'));
    $('#lessonTapBeat').addEventListener('click',tapLessonBeat);
    $('#lessonStepSelect').addEventListener('change',()=>{
      const index=Number($('#lessonStepSelect').value);const b=$('#lessonSteps [data-step="'+index+'"]');if(b)b.click();$('#lessonStepSelect').blur();
    });
    document.addEventListener('keydown',e=>{
      if(!session||$('#lessonModal').classList.contains('hidden')||e.ctrlKey||e.metaKey||e.altKey||e.repeat||e.target.closest?.('input,textarea,select,[contenteditable]')||!$('#checkpointPanel').classList.contains('hidden'))return;
      if(e.code==='Space'&&lessonTask?.kind==='beat'&&!e.target.closest?.('button,a')){e.preventDefault();e.stopPropagation();tapLessonBeat();return;}
      const letter=e.key.toUpperCase();
      const b=[...keyboard.querySelectorAll('[data-code]')].find(x=>x.dataset.code===letter);
      if(b){e.preventDefault();e.stopPropagation();playLessonKey(Number(b.dataset.midi));}
    });
  }

  function renderStep() {
    if (!session) return;
    if (stepIndex >= session.steps.length) {
      finishSession();
      return;
    }
    const step = session.steps[stepIndex];
    $('#lessonStepStatus').textContent='第 '+(stepIndex+1)+' / '+session.steps.length+' 段 · '+step.title;
    $('#completeStep').textContent=stepIndex===session.steps.length-1?'完成并自评':'完成这一段';
    renderPracticeGuide(step);
    renderLessonTask(step);$('#lessonHearPair').disabled=false;
    $('#lessonModal .lesson-layout').scrollTop=0;$('#lessonModal .lesson-stage').scrollTop=0;
    $('#lessonTimerHint').textContent = isAuthenticCore(session) ? '计时只是建议，达到目标后再进入下一段。' : '';
    document.querySelector('#checkpointPanel')?.classList.add('hidden');
    remaining = step.minutes * 60;
    paused = false;
    $('#stepIndex').textContent = String(stepIndex + 1).padStart(2, '0');
    $('#stepTitle').textContent = step.title;
    $('#stepDetail').textContent = isAuthenticCore(session) ? String(step.detail).split('今天必须达到：')[0].trim() : step.detail;
    $('#stepCue').textContent = step.cue;
    const passStandard = document.querySelector('#lessonPassStandard strong');
    if (passStandard) passStandard.textContent = APP.sessionPassStandard(session);
    syncRecordingTask();
    const firstSource = (session.sources || []).map((id) => DATA.resources.videos.find((item) => item.id === id)).find(Boolean);
    $('#lessonSource').innerHTML = firstSource ? `对应来源：<a href="${firstSource.url}" target="_blank" rel="noreferrer noopener">${firstSource.creator} · ${firstSource.title}</a>` : '';
    const checkpoint = APP.state.mastery?.[session.id];
    const checkpointButton = document.querySelector('#openCheckpoint');
    if (checkpointButton) {
      const passed = !isNormalLesson(session) || Number(checkpoint?.best || 0) >= MASTERY_PASS_PERCENT;
      checkpointButton.textContent = isAuthenticCore(session) ? '知识小测（选做）' : passed ? '✓ 已通过检查' : checkpoint ? `◎ 再测一次 · ${checkpoint.best}%` : '◎ 完成掌握检查';
      checkpointButton.classList.toggle('passed', passed && !isAuthenticCore(session));
    }
    $('#timerToggle').classList.remove('paused');
    $('#timerToggle').innerHTML = '<svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14"/></svg>';
    $$('.lesson-step').forEach((element, index) => {
      element.classList.toggle('active', index === stepIndex);
      element.classList.toggle('done', isAuthenticCore(session) ? confirmedSteps.has(session.steps[index]?.key) : index < stepIndex);
      element.setAttribute('aria-current',index===stepIndex?'step':'false');
    });
    updateLessonProgress();
  }

  let lastActiveSessionSave = 0;

  function rememberActiveSession(force = false) {
    if (!session) return;
    const now = Date.now();
    if (!force && now - lastActiveSessionSave < 8000) return;
    lastActiveSessionSave = now;
    const sessionType = session.repertoireId ? 'repertoire' : session.stageId ? 'stage' : session.quick ? 'quick' : 'lesson';
    APP.state.activeSession = {
      id: session.id,
      week: session.week,
      day: session.day,
      stepIndex,
      remaining,
      practiceSeconds,
      practiceVersion: isAuthenticCore(session) ? 4 : undefined,
      confirmedSteps: [...confirmedSteps],
      sessionType,
      session: sessionType === 'quick' || sessionType === 'repertoire' || sessionType === 'stage' ? structuredClone(session) : null,
      recording: APP.state.activeSession?.id === session.id ? APP.state.activeSession.recording || null : null,
      updatedAt: new Date().toISOString()
    };
    APP.persist();
  }

  function startTimer() {
    clearInterval(intervalId);
    intervalId = setInterval(() => {
      if (paused || !session || document.getElementById('tutor')?.open) return;
      practiceSeconds += 1;
      remaining = Math.max(0, remaining - 1);
      if (remaining <= 0 && isAuthenticCore(session)) {
        $('#lessonTimerHint').textContent = '建议时长已到。没弹稳就继续；准备好后手动进入下一段。';
        updateLessonProgress();
        rememberActiveSession();
        return;
      }
      if (remaining <= 0) {
        if (stepIndex >= session.steps.length - 1) {
          clearInterval(intervalId);
          remaining = 0;
          updateLessonProgress();
          finishSession();
          return;
        }
        stepIndex += 1;
        renderStep();
        APP.showToast('进入下一段练习');
        return;
      }
      updateLessonProgress();
      rememberActiveSession();
    }, 1000);
  }

  function updateProgressDisplay() {
    const xp = APP.totalXp();
    const level = APP.levelForXp(xp);
    const levelBadge = document.querySelector('#levelBadge');
    const xpValue = document.querySelector('#xpValue');
    const levelProgress = document.querySelector('#levelProgress');
    if (levelBadge) levelBadge.textContent = `Lv.${level.level}`;
    if (xpValue) xpValue.textContent = `${xp} XP`;
    if (levelProgress) levelProgress.style.width = `${Math.min(100, Math.max(0, level.progress))}%`;
    const profileSub = document.querySelector('#profileSub');
    if (profileSub) {
      const profile = APP.state.profile;
      const levelText = profile.level === 'zero' ? '零基础' : profile.level === 'basic' ? '有基础' : '重新开始';
      profileSub.textContent = `${levelText} · 每周 ${Math.round((Number(profile.weeklyMinutes) || 240) / 60)} 小时`;
    }
  }

  const PLACEMENT_QUESTIONS = [
    {
      prompt: '一个 4/4 小节里，如果每个音符是四分音符，最多有几个？',
      options: ['2 个', '3 个', '4 个'], answer: 2,
      explain: '4/4 拍每小节四拍，每拍一个四分音符。'
    },
    {
      prompt: '五线谱高音谱号中，中央 C 通常写在哪里？',
      options: ['第一线', '下加一线', '第三间'], answer: 1,
      explain: '中央 C 在高音谱的下加一线，也在低音谱的上加一线。'
    },
    {
      prompt: 'C 大调的 I–IV–V 三和弦分别是？',
      options: ['C–F–G', 'C–D–E', 'C–Am–F'], answer: 0,
      explain: 'C 大调主、下属、属和弦的根音是 C、F、G。'
    },
    {
      prompt: '切分踏板通常应该在什么时候换？',
      options: ['音落下之前踩住', '音落下后迅速抬起再踩', '整段一直踩住'], answer: 1,
      explain: '切分踏板在音落下后更换，避免前一个和声残留。'
    },
    {
      prompt: '如果要练一个困难的两小节，最有效的做法是？',
      options: ['从曲首反复整首弹', '分手、拆段、慢速、连续三次正确', '只加快速度直到弹对'], answer: 1,
      explain: '拆段、分手和慢练能让大脑建立稳定的动作与听觉反馈。'
    }
  ];
  let placementIndex = 0;
  let placementScore = 0;
  let placementAnswered = false;
  let pendingPlacementWeek = 1;

  function scoreToWeek(score) {
    // A knowledge quiz cannot establish posture, coordination or playing fluency.
    return Math.max(1, Number(APP.state.profile.startWeek) || 1);
  }

  function renderPlacementQuestion() {
    placementAnswered = false;
    const question = PLACEMENT_QUESTIONS[placementIndex];
    document.querySelector('#placementProgress').textContent = `${placementIndex + 1} / ${PLACEMENT_QUESTIONS.length}`;
    document.querySelector('#placementFeedback').textContent = '';
    document.querySelector('#placementQuestion').textContent = question.prompt;
    document.querySelector('#placementOptions').innerHTML = question.options.map((option, index) => `<button type="button" class="placement-option" data-placement-option="${index}">${escapeUi(option)}</button>`).join('');
    document.querySelectorAll('[data-placement-option]').forEach((button) => button.addEventListener('click', () => answerPlacement(Number(button.dataset.placementOption), button)));
  }

  function answerPlacement(choice, button) {
    if (placementAnswered) return;
    placementAnswered = true;
    const question = PLACEMENT_QUESTIONS[placementIndex];
    document.querySelectorAll('[data-placement-option]').forEach((option, index) => {
      option.disabled = true;
      if (index === question.answer) option.classList.add('correct');
    });
    if (choice === question.answer) {
      placementScore += 1;
      button.classList.add('correct');
      document.querySelector('#placementFeedback').textContent = question.explain;
    } else {
      button.classList.add('wrong');
      document.querySelector('#placementFeedback').textContent = `正确答案：${question.options[question.answer]}。${question.explain}`;
    }
    setTimeout(() => {
      placementIndex += 1;
      if (placementIndex < PLACEMENT_QUESTIONS.length) {
        renderPlacementQuestion();
      } else {
        const week = scoreToWeek(placementScore);
        pendingPlacementWeek = week;
        document.querySelector('#placementResultTitle').textContent = `第 ${week} 单元`;
        document.querySelector('#placementResultText').textContent = `知识小测 ${placementScore}/5；不能仅凭答题判断演奏能力。保留已有学习进度，按每课实琴目标自评推进。`;
        document.querySelector('#placementResultPanel').classList.remove('hidden');
        document.querySelector('#placementQuestion').classList.add('hidden');
        document.querySelector('#placementOptions').classList.add('hidden');
        document.querySelector('#placementProgress').textContent = '完成';
      }
    }, 700);
  }

  function openPlacement() {
    placementIndex = 0;
    placementScore = 0;
    pendingPlacementWeek = 1;
    document.querySelector('#placementResultPanel').classList.add('hidden');
    document.querySelector('#placementQuestion').classList.remove('hidden');
    document.querySelector('#placementOptions').classList.remove('hidden');
    const onboarding = document.querySelector('#onboardingModal');
    if (onboarding && !onboarding.classList.contains('hidden')) {
      onboarding.classList.add('placement-parent-hidden');
      onboarding.classList.add('hidden');
    }
    document.querySelector('#placementModal').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    renderPlacementQuestion();
  }

  function closePlacement() {
    document.querySelector('#placementModal').classList.add('hidden');
    const onboarding = document.querySelector('#onboardingModal');
    if (onboarding?.classList.contains('placement-parent-hidden')) {
      onboarding.classList.remove('placement-parent-hidden');
      onboarding.classList.remove('hidden');
    }
    document.body.style.overflow = '';
  }

  function usePlacement() {
    APP.state.placement = { week: pendingPlacementWeek, score: placementScore, completedAt: new Date().toISOString() };
    APP.state.profile = { ...APP.state.profile, startWeek: pendingPlacementWeek };
    APP.persist();
    APP.renderAll();
    updateProgressDisplay();
    const result = document.querySelector('#placementResult');
    if (result) {
      result.classList.remove('hidden');
      result.textContent = `知识定位完成：从第 ${pendingPlacementWeek} 单元的当前关卡继续。`;
    }
    closePlacement();
  }

  function openQuickPractice() {
    const current = APP.currentSessionData();
    if (!current) return;
    const brief = {
      ...current,
      id: `${current.id}-quick`,
      title: `5 分钟快练：${current.title}`,
      duration: 5,
      quick: true,
      steps: [
        { start: 0, end: 1, minutes: 1, title: '身体与拍感', category: '热身', detail: '坐稳、松肩，跟 60 BPM 数四拍。', cue: '先听再动' },
        { start: 1, end: 3, minutes: 2, title: current.title, category: '技术', detail: current.steps[2]?.detail || current.goal, cue: '只练一个小段' },
        { key:'sight', start: 3, end: 4, minutes: 1, title: '读谱或节奏复习', category: '读谱', detail: current.steps[4]?.detail || '视奏两小节陌生谱，不停顿。', cue: '连续比完美重要' },
        { start: 4, end: 5, minutes: 1, title: '一句话复盘', category: '反馈', detail: '录音或写下今天最清楚的一个动作。', cue: '只记一个问题' }
      ],
      sources: current.sources
    };
    openSession(brief);
  }

  function findRepertoire(id) {
    return (APP.DATA.repertoire || []).find((piece) => piece.id === id) || null;
  }

  function openRepertoirePiece(id) {
    const piece = findRepertoire(id);
    if (!piece) return;
    activeRepertoirePiece = piece;
    const progress = APP.repertoireProgress(piece);
    document.querySelector('#repertoireModalTitle').textContent = piece.title;
    document.querySelector('#repertoireModalComposer').textContent = piece.composer;
    document.querySelector('#repertoireModalMeta').innerHTML = `<span>${escapeUi(piece.level)}</span><span>${escapeUi(piece.grade)}</span><span>${piece.minutes} 分钟 / 阶段</span><span>${escapeUi((piece.skills || []).join(' · '))}</span>`;
    document.querySelector('#repertoireModalDesc').textContent = piece.description;
    document.querySelector('#repertoireModalPhases').innerHTML = progress.phases.map((phase, index) => `<div class="repertoire-phase ${index < progress.phaseIndex ? 'done' : index === progress.phaseIndex ? 'current' : ''}">${index < progress.phaseIndex ? '✓ ' : ''}${index === progress.phaseIndex ? '● ' : ''}${escapeUi(phase)}</div>`).join('');
    document.querySelector('#repertoireModalTitle').dataset.pieceId = piece.id;
    document.querySelector('#repertoireScoreLink').href = piece.score;
    const start = document.querySelector('#startRepertoirePractice');
    start.textContent = progress.completed ? '复盘完整曲目' : `开始：${progress.phases[progress.phaseIndex]}`;
    document.querySelector('#repertoireModal').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeRepertoireModal() {
    document.querySelector('#repertoireModal').classList.add('hidden');
    document.body.style.overflow = '';
    activeRepertoirePiece = null;
  }

  function startRepertoirePractice() {
    const piece = activeRepertoirePiece;
    if (!piece) return;
    const progress = APP.repertoireProgress(piece);
    const phaseIndex = progress.phaseIndex;
    const phaseName = progress.completed ? '完整复盘' : progress.phases[phaseIndex];
    const phaseSteps = [
      { start: 0, end: 3, minutes: 3, title: '曲目地图', category: '定向', detail: `找到 ${piece.title} 的调号、拍号、反复记号与最难的两个位置。`, cue: '先看全局，不急着弹' },
      { start: 3, end: 10, minutes: 7, title: phaseName, category: '阶段', detail: progress.completed ? '从曲首完整走一遍，只标记失去方向的位置。' : `本阶段目标：${phaseName}。只处理与这个阶段直接相关的小段。`, cue: '一次只解决一个层级' },
      { start: 10, end: 18, minutes: 8, title: '分手/慢速闭环', category: '技术', detail: '每 2–4 小节一段，单手连续 3 次正确，再半速合手。', cue: '连续三次正确才算通过' },
      { start: 18, end: 24, minutes: 6, title: '连接与表达', category: '曲目', detail: '把刚练的段落接到前一小节和后一小节，完成一次带起句的演奏。', cue: '连接比单点更重要' },
      { start: 24, end: 25, minutes: 1, title: '阶段记录', category: '反馈', detail: '录下 10–20 秒，只记录一个下次要修的连接。', cue: '一次只记一个问题' }
    ];
    const repertoireSession = {
      id: `${piece.id}-practice-${Date.now()}`,
      sourceId: piece.id,
      repertoireId: piece.id,
      title: `曲目训练：${piece.title}`,
      week: 0,
      day: 1,
      duration: 25,
      quick: true,
      goal: progress.completed ? piece.goal : `${phaseName}：${piece.goal}`,
      steps: phaseSteps,
      sources: []
    };
    closeRepertoireModal();
    openSession(repertoireSession);
  }

  function openOnboarding(force = false) {
    if (!force && localStorage.getItem('pianopath-onboarded') === '1') return false;
    const profile = APP.state.profile;
    onboardingChoices = { level: profile.level || 'zero', weeklyMinutes: Number(profile.weeklyMinutes) || 240, style: profile.style || 'mixed' };
    const form = document.querySelector('#onboardingForm');
    if (form) {
      form.querySelectorAll('[data-group]').forEach((group) => {
        const activeValue = onboardingChoices[group.dataset.group];
        group.querySelectorAll('.choice-chip').forEach((chip) => {
          const active = Number(chip.dataset.value) === Number(activeValue) || chip.dataset.value === String(activeValue);
          chip.classList.toggle('active', active);
          chip.setAttribute('aria-pressed', String(active));
        });
      });
    }
    document.querySelector('#onboardingModal')?.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    return true;
  }

  function closeOnboarding() {
    document.querySelector('#onboardingModal')?.classList.add('hidden');
    document.body.style.overflow = '';
    localStorage.setItem('pianopath-onboarded', '1');
  }

  function chooseOnboarding(button) {
    const group = button.closest('[data-group]');
    if (!group) return;
    const key = group.dataset.group;
    const raw = button.dataset.value;
    onboardingChoices[key] = key === 'weeklyMinutes' ? Number(raw) : raw;
    group.querySelectorAll('.choice-chip').forEach((chip) => {
      const active = chip === button;
      chip.classList.toggle('active', active);
      chip.setAttribute('aria-pressed', String(active));
    });
  }

  function saveOnboarding(event) {
    event.preventDefault();
    const weeklyMinutes = Number(onboardingChoices.weeklyMinutes) || 240;
    const daysPerWeek = weeklyMinutes >= 360 ? 6 : weeklyMinutes >= 300 ? 5 : 4;
    const profile = APP.getPlanProfile();
    APP.state.profile = {
      ...APP.state.profile,
      weeklyMinutes,
      daysPerWeek,
      practiceDays: APP.defaultPracticeDays(daysPerWeek),
      practiceTime: APP.sanitizePracticeTime(APP.state.profile.practiceTime),
      sessionMinutes: Math.round(weeklyMinutes / daysPerWeek),
      level: onboardingChoices.level,
      style: onboardingChoices.style,
      startWeek: Number(profile.startWeek) || 1
    };
    APP.persist();
    APP.renderAll();
    updateProgressDisplay();
    closeOnboarding();
    APP.showToast('计划创建好了，先完成第一课。');
    setTimeout(() => openSession(APP.currentSessionData().id), 280);
  }

  function openSession(sessionId) {
    let found = sessionId && typeof sessionId === 'object' ? sessionId : APP.findSession(sessionId);
    if (!found && state.activeSession?.session && state.activeSession.id === sessionId) found = state.activeSession.session;
    if (!found) {
      APP.showToast('找不到这节课，请刷新页面。');
      return;
    }
    stopMetronome();
    session = found;
    let saved = state.activeSession && state.activeSession.id === session.id ? state.activeSession : null;
    if(saved && isAuthenticCore(session) && saved.practiceVersion!==4){saved={...saved,stepIndex:0,remaining:session.steps[0].minutes*60,practiceSeconds:0,confirmedSteps:[]};APP.showToast('课程已升级，过往完成记录保留，从当前新关卡开头练习。');}
    practiceSeconds = Math.max(0, Number(saved?.practiceSeconds) || 0);
    confirmedSteps = new Set(Array.isArray(saved?.confirmedSteps) ? saved.confirmedSteps : []);
    stepIndex = saved ? Math.max(0, Math.min(session.steps.length - 1, Number(saved.stepIndex) || 0)) : 0;
    paused = false;
    startedAt = Date.now();
    const reviewing = isReviewSession(session);
    $('#lessonKicker').textContent = reviewing ? '到期复习' : `第 ${session.week} 单元 · 第 ${session.day} 关`;
    $('#lessonTitle').textContent = session.title;
    $('#lessonGoal').textContent = session.goal;
    $('#lessonTutor').hidden = true;
    const planLength = document.querySelector('#lessonPlanLength');
    if (planLength) {
      const kind = reviewing ? '定向复习' : session.repertoireId ? '曲目训练' : session.stageId ? '阶段训练' : '';
      planLength.textContent = kind ? `${kind} · ${session.duration} 分钟` : session.quick ? '5 分钟快练' : `今天的 ${session.duration} 分钟`;
    }
    $('#lessonStepSelect').replaceChildren(...session.steps.map((step,index)=>{const option=document.createElement('option');option.value=String(index);option.textContent=(index+1)+'/'+session.steps.length+' · '+step.title;return option}));
    $('#lessonSteps').innerHTML = session.steps.map((step, index) => `<button type="button" class="lesson-step" data-step="${index}"><span class="lesson-step-num">${String(index + 1).padStart(2, '0')}</span><span><strong>${escapeUi(step.title)}</strong><small>建议 ${step.minutes} 分钟</small></span></button>`).join('');
    $$('#lessonSteps [data-step]').forEach(button=>button.addEventListener('click',()=>{if(!session)return;if(recordingState.recorder?.state==='recording'){APP.showToast('先结束录音，再切换练习段。');return;}stopMetronome();stepIndex=Number(button.dataset.step);renderStep();rememberActiveSession(true);}));
    clearRecordingView();
    $('#lessonModal').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    renderStep();
    if (saved?.recording?.id) restoreSessionRecording(saved.recording);
    if (saved && Number.isFinite(Number(saved.remaining)) && Number(saved.remaining) >= 0) {
      remaining = Math.min(remaining, Number(saved.remaining));
      updateLessonProgress();
    }
    rememberActiveSession(true);
    startTimer();
  }

  function closeSession() {
    if (recordingState.recorder?.state === 'recording') {
      APP.showToast('先停止录音，再退出本次练习。');
      openRecordingPanel();
      return;
    }
    stopMetronome();stopLessonSounds();
    rememberActiveSession(true);
    clearInterval(intervalId);
    intervalId = null;
    $('#lessonModal').classList.add('hidden');
    document.body.style.overflow = '';
    session = null;
    APP.renderAll();
  }

  function finishSession() {
    if (!session) return;
    if (recordingState.recorder?.state === 'recording') {
      APP.showToast('先停止录音，再完成本次练习。');
      openRecordingPanel();
      return;
    }
    stopMetronome();stopLessonSounds();
    rememberActiveSession(true);
    clearInterval(intervalId);
    intervalId = null;
    const elapsed = isAuthenticCore(session) ? Math.round(practiceSeconds / 60) : Math.max(1, Math.round((Date.now() - (startedAt || Date.now())) / 60000));
    const mastery = APP.state.mastery?.[session.id];
    const actual = isAuthenticCore(session);
    const passed = !actual && (!isNormalLesson(session) || masteryPassed(session.id));
    completionPreview = { session: { ...session }, elapsed, masteryPassed: passed, confirmedSteps: [...confirmedSteps], practiceSeconds, actual };
    $('#lessonModal').classList.add('hidden');
    const reviewing = isReviewSession(session);
    if (reviewing) {
      $('#completeSummary').textContent = `${session.duration} 分钟复习完成 · ${session.title.replace(/^复习：/, '')}`;
    } else if (session.repertoireId) {
      $('#completeSummary').textContent = `曲目阶段完成 · ${session.title.replace('曲目训练：','')}`;
    } else if (session.stageId) {
      $('#completeSummary').textContent = `阶段训练完成 · ${session.stageLabel || session.title.replace('阶段训练：','')}`;
    } else if (session.quick) {
      $('#completeSummary').textContent = `5 分钟快练完成 · ${session.title.replace('5 分钟快练：','')}`;
    } else if (!passed) {
      $('#completeSummary').textContent = mastery
        ? `掌握检查 ${mastery.best}% · 达到 ${MASTERY_PASS_PERCENT}% 后解锁下一课`
        : `还没有完成掌握检查 · 达到 ${MASTERY_PASS_PERCENT}% 后解锁下一课`;
    } else {
      const weekData = APP.currentWeekData();
      const doneCount = weekData.sessions.filter((item) => APP.isSessionComplete(item.id)).length;
      const remaining = Math.max(0, weekData.sessions.length - doneCount - 1);
      $('#completeSummary').textContent = remaining
        ? `${session.title} 已完成 · 完成后本周还剩 ${remaining} 次练习`
        : `${session.title} 已完成 · 这是本周最后一次练习`;
    }
    const projectedDays = new Set([...APP.state.history.map((entry) => entry.date), localDateKey(new Date())]);
    $('#completeStreak').textContent = (() => {
      let cursor = new Date();
      cursor.setHours(12, 0, 0, 0);
      if (!projectedDays.has(localDateKey(cursor))) cursor.setDate(cursor.getDate() - 1);
      let count = 0;
      while (projectedDays.has(localDateKey(cursor))) {
        count += 1;
        cursor.setDate(cursor.getDate() - 1);
      }
      return count;
    })();
    $('#completeXp').textContent = session.repertoireId ? '+15' : session.stageId ? '+15' : session.quick ? '+5' : passed ? '+20' : '+0';
    const saveButton = document.querySelector('#saveCompletion');
    if (saveButton) {
      if (reviewing) saveButton.textContent = '保存复习';
      else if (!passed) saveButton.textContent = '保存练习，继续巩固';
      else if (session.repertoireId) saveButton.textContent = '保存阶段并返回曲目';
      else if (session.stageId) saveButton.textContent = '保存阶段训练';
      else saveButton.textContent = session.quick ? '保存快练' : '保存，继续下一课';
    }
    const masteryEl = document.querySelector('#completeMastery');
    if (masteryEl) { masteryEl.textContent = mastery ? `${mastery.best}%` : '未测'; masteryEl.nextElementSibling.textContent='知识检查'; }
    const completeSessions = document.querySelector('#completeSessionCount');
    if (completeSessions) completeSessions.textContent = DATA.weeks.flatMap(week=>week.sessions).filter(lesson=>state.completed?.[lesson.id]).length + (passed && !session.quick&&!state.completed[session.id] ? 1 : 0);
    $('#sessionNotes').value = '';
    rating = 3;
    $$('#ratingRow button').forEach((button) => button.classList.toggle('selected', button.dataset.rating === '3'));
    renderPracticalReview();
    $('#completeModal').classList.remove('hidden');
  }

  function renderPracticalReview() {
    const panel = $('#practicalReview');
    const actual = completionPreview?.actual;
    panel.classList.toggle('hidden', !actual);
    $('#reviewChecks').replaceChildren();
    if (!actual) return;
    const plan = completionPreview.session.practicePlan;
    for (const [index,criterion] of plan.checks.entries()) {
      const label=document.createElement('label');label.className='physical-check';
      const check=document.createElement('input');check.type='checkbox';check.dataset.check=String(index);
      const span=document.createElement('span');span.textContent=criterion;
      label.append(check,span);$('#reviewChecks').append(label);
      check.addEventListener('change',updatePracticalSummary);
    }
    $('#practicalFallback').textContent=plan.fallback;
    updatePracticalSummary();
  }

  function practicalResult() {
    if (!completionPreview?.actual) return null;
    const checked=$$('#reviewChecks input').map((input)=>input.checked);
    return { selfReported:true, criteria:[...completionPreview.session.practicePlan.checks],
      checked, passed:checked.length===3 && checked.every(Boolean), ...(completionPreview.session.practicePlan.capstone?.id?{pieceId:completionPreview.session.practicePlan.capstone.id}:{}) };
  }

  function updatePracticalSummary() {
    const result=practicalResult();
    if (!result) return;
    const count=result.checked.filter(Boolean).length;
    completionPreview.masteryPassed=result.passed;
    $('#completeSummary').textContent=result.passed ? '三项实琴自评均达标，可以进入下一课。' : '没有达标也能保存练习；下次继续当前课程。';
    $('#completeMastery').textContent=`${count}/3`;
    $('#completeMastery').nextElementSibling.textContent='实琴自评';
    $('#completeXp').textContent=result.passed?'+20':'+0';
    $('#completeSessionCount').textContent=DATA.weeks.flatMap(week=>week.sessions).filter(lesson=>state.completed?.[lesson.id]).length+(result.passed&&!state.completed[completionPreview.session.id]?1:0);
    $('#saveCompletion').textContent=result.passed?'保存，继续下一课':'保存练习，继续巩固';
  }

  function saveCompletion() {
    if (!completionPreview) return;
    const { session: finished, elapsed } = completionPreview;
    const practical = practicalResult();
    const now = new Date();
    const entry = {
      id: finished.id,
      sourceId: finished.sourceId || finished.id.replace(/-quick$/, ''),
      title: finished.title,
      week: finished.week,
      date: finished.date || `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`,
      minutes: practical ? Math.max(0, Math.min(finished.duration, elapsed)) : Math.max(1, Math.min(finished.duration, elapsed)),
      rating,
      ratingLabel: RATING_LABELS[rating],
      notes: $('#sessionNotes').value.trim(),
      sightDone: practical ? Number(completionPreview.confirmedSteps.includes('sight')) : 0,
      earDone: practical ? Number(completionPreview.confirmedSteps.includes('ear')) : 0,
      ...(practical ? { practical, practiceSeconds:completionPreview.practiceSeconds } : {}),
      recording: recordingState.metadata ? publicRecordingMetadata(recordingState.metadata) : null,
      completedAt: now.toISOString()
    };
    const isLesson = isNormalLesson(finished);
    const passed = practical ? practical.passed : !isLesson || masteryPassed(finished.id);
    if (isLesson && !passed) {
      entry.type = 'lesson-practice';
      entry.needsReview = true;
      entry.notes = entry.notes || (practical ? '实琴自评尚未达标：' + practical.criteria.filter((_,index)=>!practical.checked[index]).join('；') : '掌握检查未通过：先复习错题对应的动作与听感，再重测。');
      entry.mastery = state.mastery?.[finished.id] || null;
      const masteryMistakes = state.mastery?.[finished.id]?.lastMistakes || [];
      const reviewFocus = practical ? practical.criteria.find((_,index)=>!practical.checked[index]) || '' : masteryMistakes[0]?.focus || '';
      const missedSkills = state.mastery?.[finished.id]?.lastMissedSkills || [];
      APP.addReviewItem(finished.id, finished.title, practical ? '实琴自评待巩固' : '掌握检查未通过', 0, { notes: entry.notes, focus: reviewFocus, missedSkills, mistakes: masteryMistakes.slice(0, 3) });
      if(practical&&state.activeSession?.id===finished.id){const retryIndex=Math.max(0,finished.steps.findIndex(step=>step.key==='learn'));state.activeSession={...state.activeSession,stepIndex:retryIndex,remaining:finished.steps[retryIndex].minutes*60,practiceSeconds:0,confirmedSteps:[]};}
      state.history = [entry, ...state.history.filter((item) => item.id !== finished.id || item.date !== entry.date)];
      state.history = state.history.slice(0, 400);
      APP.persist();
      APP.renderAll();
      APP.updateNav('today');
      $('#completeModal').classList.add('hidden');
      completionPreview = null;
      APP.showToast(practical ? '练习已记录。继续未达标的动作，不必重做已经会的题。' : '本次练习已记录。再练一轮，通过掌握检查后解锁下一课。');
      if(practical){session=null;document.body.style.overflow='';}else setTimeout(() => openSession(APP.currentSessionData().id), 450);
      syncStateToServer();
      return;
    }
    const previousPass=state.completed?.[finished.id]?.practical;
    const celebrate=practical?.passed&&!finished.quick&&(!previousPass?.passed||(practical.pieceId&&previousPass.pieceId!==practical.pieceId));
    if (!finished.quick) state.completed[finished.id] = { ...entry, completedAt: entry.completedAt, mastery: state.mastery?.[finished.id] || null };
    const reviewing = isReviewSession(finished);
    if (finished.quick) entry.type = reviewing ? 'review' : finished.repertoireId ? 'repertoire' : finished.stageId ? 'stage' : 'quick';
    if (finished.stageId) { entry.stageId = finished.stageId; entry.stageLabel = finished.stageLabel || ''; }
    const reviewSourceId = finished.sourceId || finished.id.replace(/-quick$/, '').replace(/-review-.*$/, '');
    if (reviewing) {
      APP.completeReviewItem(reviewSourceId, rating >= 3);
    } else if (practical?.passed) {
      if (state.reviews?.[reviewSourceId]) APP.completeReviewItem(reviewSourceId, true);
      else APP.addReviewItem(reviewSourceId, finished.title, '间隔复习', 2, { focus: finished.passStandard, notes:entry.notes });
    } else if (entry.rating <= 2 || entry.notes) {
      APP.addReviewItem(reviewSourceId, finished.title.replace(/^5 分钟快练：/, ''), entry.rating <= 2 ? '练习感觉很卡' : '留下了具体问题', 1, { notes: entry.notes });
    }
    if (finished.repertoireId) {
      const piece = findRepertoire(finished.repertoireId);
      if (piece) {
        const old = state.repertoire?.[piece.id] || { phaseIndex: 0 };
        const phases = piece.phases || [];
        const nextPhase = Math.min(phases.length, (Number(old.phaseIndex) || 0) + 1);
        state.repertoire = { ...(state.repertoire || {}), [piece.id]: { phaseIndex: nextPhase, lastPracticedAt: now.toISOString(), lastRating: rating, notes: entry.notes } };
        entry.repertoireId = piece.id;
        entry.phaseAdvancedTo = nextPhase;
      }
    }
    state.activeSession = reviewing ? finished.returnSession || null : null;
    state.history = [entry, ...state.history.filter((item) => item.id !== finished.id || item.date !== entry.date)];
    state.history = state.history.slice(0, 400);
    APP.persist();
    APP.renderAll();
    updateProgressDisplay();
    $('#completeModal').classList.add('hidden');
    completionPreview = null;
    if (reviewing) {
      // Prevent beforeunload from overwriting the restored practice with the completed review.
      session = null;
      document.body.style.overflow = '';
      APP.showToast(rating >= 3 ? '复习已保存，已安排下一次复习。' : '复习已保存，今天可以再练一次。');
      APP.updateNav('today');
      syncStateToServer();
      return;
    }
    if(celebrate&&typeof window.confetti==='function'){try{window.confetti({particleCount:practical.pieceId?70:24,spread:practical.pieceId?75:44,startVelocity:practical.pieceId?32:17,ticks:85,origin:{y:.73},colors:['#36a65d','#f7ca54','#248db7','#8970ce'],disableForReducedMotion:true,zIndex:150})}catch{}}
    APP.showToast(finished.repertoireId ? '曲目阶段已保存，继续下一阶段。' : finished.stageId ? '阶段训练已保存，继续积累这次的关键动作。' : '已保存。下一课已经准备好。');
    if (finished.repertoireId) {
      APP.updateNav('repertoire');
      setTimeout(() => APP.renderRepertoire(), 180);
    } else if (finished.stageId) {
      APP.updateNav('path');
    } else {
      APP.updateNav('today');
      if(practical){session=null;document.body.style.overflow='';}else setTimeout(() => openSession(APP.currentSessionData().id), 500);
    }
    syncStateToServer();
  }

  function syncStateToServer() {
    if (!window.PIANO_BACKEND_AVAILABLE || !accountState.loggedIn) return;
    fetch('/api/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(state)
    }).catch(() => {});
  }

  let draftPracticeDays = [];

  function renderPracticeDayPicker(days = draftPracticeDays) {
    const selected = APP.sanitizePracticeDays(days);
    draftPracticeDays = selected;
    const picker = document.querySelector('#practiceDayPicker');
    if (picker) {
      picker.innerHTML = APP.PRACTICE_DAYS.map((day) => {
        const active = selected.includes(day.value);
        return `<button type="button" class="practice-day-chip ${active ? 'active' : ''}" data-practice-day="${day.value}" aria-pressed="${active}"><strong>${day.label}</strong><small>${APP.dateForPracticeDay(day.value).getMonth() + 1}/${APP.dateForPracticeDay(day.value).getDate()}</small></button>`;
      }).join('');
    }
    const summary = document.querySelector('#practiceDaySummary');
    if (summary) summary.textContent = selected.length ? `已选 ${selected.length} 天：${selected.map(APP.practiceDayLabel).join('、')}` : '至少选择 1 天';
    updateCalendarHint();
  }

  function updateCalendarHint() {
    const hint = document.querySelector('#calendarHint');
    if (!hint) return;
    const form = $('#planForm');
    const days = APP.sanitizePracticeDays(draftPracticeDays);
    const time = APP.sanitizePracticeTime(form?.practiceTime?.value);
    hint.textContent = `${days.length ? `每周 ${days.map(APP.practiceDayLabel).join('、')}` : '尚未选择练习日'} ${time} · 未来 12 周`;
  }

  function openSettings() {
    const profile = APP.getPlanProfile();
    const form = $('#planForm');
    form.weeklyMinutes.value = String(profile.weeklyMinutes || 240);
    form.daysPerWeek.value = String(profile.daysPerWeek || 4);
    form.level.value = profile.level || 'zero';
    form.style.value = profile.style || 'mixed';
    form.goal.value = profile.goal || '';
    form.practiceTime.value = profile.practiceTime;
    draftPracticeDays = profile.practiceDays;
    renderPracticeDayPicker(draftPracticeDays);
    updateDerivedMinutes();
    updateCalendarHint();
    const picker = document.querySelector('#practiceDayPicker');
    if (picker && !picker.children.length) renderPracticeDayPicker(APP.defaultPracticeDays(Number(profile.daysPerWeek) || 4));
    $('#settingsModal').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function updateDerivedMinutes() {
    const form = $('#planForm');
    const weekly = Number(form.weeklyMinutes.value) || 240;
    const days = Number(form.daysPerWeek.value) || 4;
    $('#minutesPerDayLabel').textContent = `${Math.max(10, Math.round(weekly / days))} 分钟`;
  }

  function closeSettings() {
    $('#settingsModal').classList.add('hidden');
    document.body.style.overflow = '';
  }

  function generatePlan(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const weeklyMinutes = Number(form.weeklyMinutes.value);
    const daysPerWeek = Number(form.daysPerWeek.value);
    const practiceDays = APP.sanitizePracticeDays(draftPracticeDays);
    const practiceTime = APP.sanitizePracticeTime(form.practiceTime.value);
    if (practiceDays.length !== daysPerWeek) {
      draftPracticeDays = practiceDays;
      renderPracticeDayPicker(practiceDays);
      APP.showToast(`请选择 ${daysPerWeek} 个练习日；当前为 ${practiceDays.length} 天。`);
      return;
    }
    const profile = {
      weeklyMinutes,
      daysPerWeek,
      practiceDays,
      practiceTime,
      sessionMinutes: Math.max(10, Math.round(weeklyMinutes / daysPerWeek)),
      level: form.level.value,
      style: form.style.value,
      goal: form.goal.value.trim(),
      startWeek: Math.max(1, Math.min(12, Number(state.profile.startWeek) || 1))
    };
    state.profile = profile;
    APP.persist();
    APP.renderAll();
    updateProgressDisplay();
    closeSettings();
    APP.showToast(`计划已更新：每周 ${profile.daysPerWeek} 次，每次 ${profile.sessionMinutes} 分钟。`);
    if (window.PIANO_BACKEND_AVAILABLE) {
      fetch('/api/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(profile)
      }).then((response) => response.json()).then((plan) => {
        if (plan && plan.ok) {
          state.serverPlan = plan;
          APP.persist();
          syncStateToServer();
          if (plan.summary) APP.showToast(plan.summary);
          if (plan.warning) setTimeout(() => APP.showToast(plan.warning), 3200);
        }
      }).catch(() => {});
    } else {
      syncStateToServer();
    }
  }

  function youtubeId(url) {
    const match = String(url || '').match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/))([A-Za-z0-9_-]{6,})/);
    return match ? match[1] : '';
  }

  function escapeVideoHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  }

  function openVideo(resourceId) {
    const video = DATA.resources.videos.find((item) => item.id === resourceId);
    if (!video) return;
    const frame = $('#videoFrame');
    const yt = video.platform === 'YouTube' ? youtubeId(video.url) : '';
    const bv = video.platform === 'Bilibili' ? (String(video.url).match(/(BV[0-9A-Za-z]+)/) || [])[1] : '';
    if (yt) {
      frame.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${yt}?rel=0" title="${escapeVideoHtml(video.title)}" loading="lazy" allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`;
    } else if (bv) {
      frame.innerHTML = `<iframe src="https://player.bilibili.com/player.html?bvid=${bv}&page=1&high_quality=1&danmaku=0" title="${escapeVideoHtml(video.title)}" loading="lazy" allowfullscreen></iframe>`;
    } else {
      frame.innerHTML = `<div class="video-external-fallback"><img src="${escapeVideoHtml(video.image)}" alt="${escapeVideoHtml(video.title)}" referrerpolicy="no-referrer" onerror="this.src='data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 1200 675%27%3E%3Crect width=%271200%27 height=%27675%27 fill=%27%23edf2e9%27/%3E%3Ctext x=%27600%27 y=%27340%27 text-anchor=%27middle%27 font-family=%27sans-serif%27 font-size=%2724%27 fill=%27%236f8975%27%3E琴阶 PianoPath%3C/text%3E%3C/svg%3E'"><span>该来源需在平台内观看</span></div>`;
    }
    $('#videoTitle').textContent = video.title;
    $('#videoMeta').textContent = `${video.creator} · ${video.followers} · ${video.duration || '课程'} · ${video.credential || '专业课程'}`;
    $('#videoOpen').href = video.url;
    $('#videoModal').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeVideo() {
    $('#videoFrame').innerHTML = '';
    $('#videoModal').classList.add('hidden');
    document.body.style.overflow = '';
  }

  let warmupTimer = null;
  let warmupBpm = 60;
  let warmupBeat = -1;
  let warmupPlaying = false;
  let rhythmGameHits = 0;
  let rhythmGameTotal = 0;
  let rhythmGameLastBeatAt = 0;

  function stopWarmup() {
    clearInterval(warmupTimer);
    warmupTimer = null;
    warmupPlaying = false;
    warmupBeat = -1;
    $$('#beatVisual span').forEach((beat) => beat.classList.remove('active'));
    $('#warmupToggle').textContent = '开始';
    $('#warmupToggle').classList.remove('is-playing');
  }

  function openWarmup() {
    stopWarmup();
    rhythmGameHits = 0;
    rhythmGameTotal = 0;
    $('#warmupModal').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    updateRhythmScore();
  }

  function updateRhythmScore() {
    const score = rhythmGameTotal ? Math.round((rhythmGameHits / rhythmGameTotal) * 100) : 0;
    const scoreEl = $('#warmupScore');
    if (scoreEl) scoreEl.textContent = `${score}%`;
  }

  function tapRhythm() {
    if (!warmupPlaying) return;
    const now = performance.now();
    rhythmGameTotal += 1;
    if (rhythmGameLastBeatAt && Math.abs(now - rhythmGameLastBeatAt) < 260) rhythmGameHits += 1;
    updateRhythmScore();
  }

  function closeWarmup() {
    stopWarmup();
    $('#warmupModal').classList.add('hidden');
    document.body.style.overflow = '';
  }

  function toggleWarmup() {
    if (warmupPlaying) {
      stopWarmup();
      return;
    }
    warmupPlaying = true;
    $('#warmupToggle').textContent = '暂停';
    $('#warmupToggle').classList.add('is-playing');
    warmupBeat = -1;
    const tick = () => {
      warmupBeat = (warmupBeat + 1) % 4;
      $$('#beatVisual span').forEach((beat, index) => beat.classList.toggle('active', index === warmupBeat));
      rhythmGameLastBeatAt = performance.now();
      if (warmupBeat === 0) {
        rhythmGameLastBeatAt = performance.now();
        try {
          const AudioCtx = window.AudioContext || window.webkitAudioContext;
          if (AudioCtx) {
            const ctx = new AudioCtx();
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.frequency.value = 740;
            gain.gain.setValueAtTime(.05, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(.001, ctx.currentTime + .07);
            osc.connect(gain).connect(ctx.destination);
            osc.start();
            osc.stop(ctx.currentTime + .08);
            osc.onended = () => ctx.close();
          }
        } catch (error) {}
      }
    };
    tick();
    warmupTimer = setInterval(tick, 60000 / warmupBpm);
  }

  window.addEventListener('beforeunload', () => rememberActiveSession(true));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && accountState.loggedIn) syncNow(); });

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    $$('.install-button').forEach((button) => button.classList.remove('hidden'));
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    $$('.install-button').forEach((button) => button.classList.add('hidden'));
    APP.showToast('琴阶已安装到桌面。');
  });

  async function installApp() {
    if (!deferredInstallPrompt) {
      APP.showToast('请使用 Chrome / Edge 并刷新后重试；也可用浏览器菜单“安装应用”。');
      return;
    }
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    $$('.install-button').forEach((button) => button.classList.add('hidden'));
  }

  const PIANO_SAMPLE_ZONES = [
    ['A0', 'A0', 21], ['C1', 'C1', 24], ['D#1', 'Ds1', 27], ['F#1', 'Fs1', 30],
    ['A1', 'A1', 33], ['C2', 'C2', 36], ['D#2', 'Ds2', 39], ['F#2', 'Fs2', 42],
    ['A2', 'A2', 45], ['C3', 'C3', 48], ['D#3', 'Ds3', 51], ['F#3', 'Fs3', 54],
    ['A3', 'A3', 57], ['C4', 'C4', 60], ['D#4', 'Ds4', 63], ['F#4', 'Fs4', 66],
    ['A4', 'A4', 69], ['C5', 'C5', 72], ['D#5', 'Ds5', 75], ['F#5', 'Fs5', 78],
    ['A5', 'A5', 81], ['C6', 'C6', 84], ['D#6', 'Ds6', 87], ['F#6', 'Fs6', 90],
    ['A6', 'A6', 93], ['C7', 'C7', 96], ['D#7', 'Ds7', 99], ['F#7', 'Fs7', 102],
    ['A7', 'A7', 105], ['C8', 'C8', 108]
  ];
  const PIANO_VELOCITY_LAYERS = [3, 7, 11, 13, 16];
  const PIANO_DEFAULT_VELOCITY_LAYER = 11;
  const PIANO_SAMPLE_SOURCES = PIANO_SAMPLE_ZONES.flatMap(([name, file, midi]) => (
    PIANO_VELOCITY_LAYERS.map((layer) => [name, `assets/audio/piano/${file}v${layer}.mp3`, midi, layer])
  ));
  const pianoSourceIndex = new Map(PIANO_SAMPLE_SOURCES.map(source => [pianoSampleKey(source[2], source[3]), source]));
  const PIANO_VOICE_LIMIT = 32;
  const pianoVoices = new Set();
  let pianoClickBuffer = null;
  let lastPianoMidi = null;
  let freeInstrument = 'grand';
  let pianoVolume = Number(localStorage.getItem('pianopath-piano-volume') ?? 80);
  if (!Number.isFinite(pianoVolume) || pianoVolume < 0 || pianoVolume > 100) pianoVolume = 80;

  const PIANO_SAMPLE_SOURCE_NAME = 'Salamander Grand Piano V3';
  const PIANO_ROOM_NAME = 'subtle-concert-room';
  const PIANO_SAMPLE_CACHE_BYTES = 150 * 1024 * 1024;
  const PIANO_PRELOAD_LAYER = 11;
  const PIANO_DETAIL_ZONES = new Set([60]);
  let pianoAudioContext = null;
  let pianoMasterGain = null;
  let pianoSamplesPreloadPromise = null;
  let pianoSampleBytes = 0;
  const pianoSampleBuffers = new Map();
  const pianoSampleLoading = new Map();
  const pianoSampleLastUsed = new Map();
  let sampledPlaybackCount = 0;
  let synthPlaybackCount = 0;
  let lastPlaybackEngine = 'none';
  let lastVelocity = 0;
  let lastVelocityLayer = null;

  function clampPianoVelocity(value) {
    const numeric = Number(value);
    return Math.max(.05, Math.min(1, Number.isFinite(numeric) ? numeric : .68));
  }

  function pianoVelocityLayer(velocity) {
    const value = clampPianoVelocity(velocity);
    if (value < .24) return 3;
    if (value < .46) return 7;
    if (value < .68) return 11;
    if (value < .87) return 13;
    return 16;
  }

  function pianoVelocityFromPointer(event) {
    const pointerType = event?.pointerType || 'mouse';
    const pressure = Number(event?.pressure);
    if ((pointerType === 'touch' || pointerType === 'pen') && Number.isFinite(pressure) && pressure > .02 && pressure <= 1 && (pointerType === 'pen' || pressure !== .5)) {
      return clampPianoVelocity(.1 + pressure * .9);
    }
    if (pointerType === 'touch') {
      const key = document.elementFromPoint(event.clientX, event.clientY)?.closest('.rhythm-key, .keyboard-guide-key, .playalong-key');
      const rect = key?.getBoundingClientRect?.();
      if (rect?.height) {
        const position = key.closest('.piano-force-landscape')
          ? (rect.right - event.clientX) / rect.width : (event.clientY - rect.top) / rect.height;
        const depth = Math.max(0, Math.min(1, position));
        return clampPianoVelocity(.38 + depth * .52);
      }
      return .62;
    }
    return .66;
  }

  function createPianoRoomImpulse(context) {
    const seconds = 1.15;
    const length = Math.max(1, Math.floor(context.sampleRate * seconds));
    const impulse = context.createBuffer(2, length, context.sampleRate);
    for (let channel = 0; channel < 2; channel += 1) {
      const data = impulse.getChannelData(channel);
      let filtered = 0;
      for (let index = 0; index < length; index += 1) {
        const noise = Math.random() * 2 - 1;
        filtered += (noise - filtered) * .28;
        const envelope = Math.pow(1 - index / length, 2.7);
        const early = index < context.sampleRate * .045 && (channel ? index % 941 === 0 : index % 877 === 0) ? .35 : 0;
        data[index] = (filtered * envelope + early) * .72;
      }
    }
    return impulse;
  }

  function getPianoAudioContext() {
    if (pianoAudioContext) return pianoAudioContext;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      pianoAudioContext = new AudioCtx({ latencyHint: 'interactive' });
      const body = pianoAudioContext.createBiquadFilter();
      body.type = 'lowshelf';
      body.frequency.value = 190;
      body.gain.value = .8;
      const air = pianoAudioContext.createBiquadFilter();
      air.type = 'highshelf';
      air.frequency.value = 7200;
      air.gain.value = -1.15;
      const rumble = pianoAudioContext.createBiquadFilter();
      rumble.type = 'highpass';
      rumble.frequency.value = 30;
      rumble.Q.value = .55;
      const compressor = pianoAudioContext.createDynamicsCompressor();
      compressor.threshold.value = -10;
      compressor.knee.value = 15;
      compressor.ratio.value = 2;
      compressor.attack.value = .012;
      compressor.release.value = .32;
      pianoMasterGain = pianoAudioContext.createGain();
      pianoMasterGain.gain.value = pianoVolume * .009;
      const dry = pianoAudioContext.createGain();
      dry.gain.value = .96;
      const wet = pianoAudioContext.createGain();
      wet.gain.value = .075;
      const convolver = pianoAudioContext.createConvolver();
      convolver.buffer = createPianoRoomImpulse(pianoAudioContext);
      pianoMasterGain.connect(body).connect(air).connect(rumble).connect(compressor);
      compressor.connect(dry).connect(pianoAudioContext.destination);
      compressor.connect(wet).connect(convolver).connect(pianoAudioContext.destination);
      return pianoAudioContext;
    } catch (error) {
      pianoAudioContext?.close?.().catch(() => {});
      pianoAudioContext = pianoMasterGain = null;
      return null;
    }
  }

  function canLoadPianoSamples(path = '') {
    return location.protocol !== 'file:' || String(path).startsWith('data:');
  }

  function pianoSampleKey(midi, layer) {
    return `${midi}:${layer}`;
  }

  function pianoSampleSecondsForZone(midi) {
    if (midi <= 33) return 7;
    if (midi <= 45) return 6;
    if (midi <= 57) return 5.4;
    if (midi <= 69) return 4.8;
    if (midi <= 81) return 4;
    if (midi <= 93) return 3.3;
    return 2.8;
  }

  function trimPianoBuffer(context, buffer, midi) {
    const sampleRate = buffer.sampleRate;
    // Align the hammer attacks across velocity layers. Use the earliest channel
    // so a wide stereo recording never loses its quieter leading transient.
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
    const scanLength = Math.min(buffer.length, Math.floor(sampleRate * .12));
    let peak = 0;
    for (const samples of channels) {
      for (let i = 0; i < scanLength; i++) peak = Math.max(peak, Math.abs(samples[i]));
    }
    const threshold = Math.max(.00035, peak * .02);
    let onset = 0;
    while (onset < scanLength && channels.every(channel => Math.abs(channel[onset]) < threshold)) onset++;
    const lead = onset === scanLength ? 0 : Math.max(0, Math.min(onset - Math.floor(sampleRate * .002), Math.floor(sampleRate * .04)));
    const targetFrames = Math.max(1, Math.floor(pianoSampleSecondsForZone(midi) * sampleRate));
    const length = Math.min(buffer.length - lead, targetFrames);
    if (lead === 0 && length >= buffer.length) return buffer;
    const trimmed = context.createBuffer(buffer.numberOfChannels, length, sampleRate);
    const fadeInLength = lead ? Math.min(Math.floor(sampleRate * .001), length) : 0;
    const fadeOutLength = Math.min(Math.floor(sampleRate * .16), length);
    for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
      const source = buffer.getChannelData(channel);
      const target = trimmed.getChannelData(channel);
      target.set(source.subarray(lead, lead + length));
      for (let index = 0; index < fadeInLength; index++) target[index] *= index / Math.max(1, fadeInLength - 1);
      for (let index = 0; index < fadeOutLength; index++) {
        target[length - fadeOutLength + index] *= 1 - index / fadeOutLength;
      }
    }
    return trimmed;
  }

  function pianoBufferBytes(buffer) {
    return Number(buffer?.length || 0) * Math.max(1, Number(buffer?.numberOfChannels) || 1) * 4;
  }

  function touchPianoSample(key) {
    if (!pianoSampleBuffers.has(key)) return;
    pianoSampleLastUsed.delete(key);
    pianoSampleLastUsed.set(key, Date.now());
  }

  function evictPianoSamples() {
    if (pianoSampleBytes <= PIANO_SAMPLE_CACHE_BYTES) return;
    for (const key of pianoSampleLastUsed.keys()) {
      if (pianoSampleBytes <= PIANO_SAMPLE_CACHE_BYTES) break;
      const buffer = pianoSampleBuffers.get(key);
      if (!buffer) continue;
      pianoSampleBuffers.delete(key);
      pianoSampleBytes = Math.max(0, pianoSampleBytes - pianoBufferBytes(buffer));
      pianoSampleLastUsed.delete(key);
    }
  }

  function loadPianoSample(source) {
    const [, path, midi, layer] = source;
    const key = pianoSampleKey(midi, layer);
    if (pianoSampleBuffers.has(key)) {
      touchPianoSample(key);
      return Promise.resolve(pianoSampleBuffers.get(key));
    }
    if (pianoSampleLoading.has(key)) return pianoSampleLoading.get(key);
    const ctx = getPianoAudioContext();
    if (!ctx || !canLoadPianoSamples(path)) return Promise.resolve(null);
    const loading = fetch(path)
      .then((response) => {
        if (!response.ok) throw new Error('sample unavailable');
        return response.arrayBuffer();
      })
      .then((buffer) => new Promise((resolve, reject) => ctx.decodeAudioData(buffer, resolve, reject)))
      .then((buffer) => {
        const trimmed = trimPianoBuffer(ctx, buffer, midi);
        pianoSampleBuffers.set(key, trimmed);
        pianoSampleBytes += pianoBufferBytes(trimmed);
        touchPianoSample(key);
        evictPianoSamples();
        if (pianoSampleBuffers.size === 1) refreshPianoSoundHint();
        return trimmed;
      })
      .catch(() => null)
      .finally(() => pianoSampleLoading.delete(key));
    pianoSampleLoading.set(key, loading);
    return loading;
  }

  async function preloadPianoSources(sources, concurrency = 4) {
    const queue = [...sources];
    const loaded = [];
    const worker = async () => {
      while (queue.length) {
        const source = queue.shift();
        const buffer = await loadPianoSample(source);
        if (buffer) loaded.push(buffer);
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, sources.length)) }, worker));
    return loaded;
  }

  function pianoCoreSources() {
    const center = 60 + freePlayOctaveOffset * 12;
    const base = PIANO_SAMPLE_SOURCES.filter((source) => source[3] === PIANO_PRELOAD_LAYER)
      .sort((a, b) => Math.abs(a[2] - center) - Math.abs(b[2] - center));
    const detail = PIANO_SAMPLE_SOURCES.filter((source) => PIANO_DETAIL_ZONES.has(source[2]));
    return [...new Map([...base, ...detail].map((source) => [pianoSampleKey(source[2], source[3]), source])).values()];
  }

  function preloadPianoSamples() {
    if (pianoSamplesPreloadPromise) return pianoSamplesPreloadPromise;
    pianoSamplesPreloadPromise = preloadPianoSources(pianoCoreSources(), 4)
      .finally(() => {
        pianoSamplesPreloadPromise = null;
        refreshPianoSoundHint();
      });
    return pianoSamplesPreloadPromise;
  }

  function nearestPianoZone(midi) {
    return PIANO_SAMPLE_ZONES.reduce((best, source) => (
      Math.abs(source[2] - midi) < Math.abs(best[2] - midi) ? source : best
    ), PIANO_SAMPLE_ZONES[0]);
  }

  function pianoSourceFor(midi, layer) {
    const zone = nearestPianoZone(midi);
    return pianoSourceIndex.get(pianoSampleKey(zone[2], layer)) || null;
  }

  function preloadPianoRange(midis = [], layers = [PIANO_DEFAULT_VELOCITY_LAYER]) {
    const zones = new Set(midis.map((midi) => nearestPianoZone(Number(midi))[2]));
    const layerSet = new Set(layers);
    const pending = PIANO_SAMPLE_SOURCES.filter((source) => zones.has(source[2]) && layerSet.has(source[3]));
    if (!pending.length) return Promise.resolve([]);
    return preloadPianoSources(pending, 3);
  }

  function resolveLoadedPianoSample(midi, target) {
    let source = target;
    let key = pianoSampleKey(target[2], target[3]);
    if (!pianoSampleBuffers.has(key)) {
      // Prefer a nearby recorded pitch. Distant samples play at unnatural speeds.
      let best = Infinity;
      for (const loaded of pianoSampleBuffers.keys()) {
        const candidate = pianoSourceIndex.get(loaded);
        const distance = Math.abs(candidate[2] - midi);
        const cost = distance * 16 + Math.abs(candidate[3] - target[3]);
        if (distance <= 3 && cost < best) {
          best = cost;
          source = candidate;
          key = loaded;
        }
      }
      if (best === Infinity) return null;
    }
    touchPianoSample(key);
    return { source, buffer: pianoSampleBuffers.get(key) };
  }

  // A separate output gate preserves each instrument's attack and decay on key-up.
  function startPianoVoice(output, sources, duration, release = .16) {
    const ctx = pianoAudioContext;
    const gate = ctx.createGain();
    const attackEnd = ctx.currentTime + .055;
    function holdGate(now) {
      const gain = gate.gain;
      if (gain.cancelAndHoldAtTime) return gain.cancelAndHoldAtTime(now);
      // Older engines need an explicit value to end an in-progress setTargetAtTime.
      const current = gain.value;
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(current, now);
    }
    output.connect(gate).connect(pianoMasterGain);
    const voice = {
      state: 'held',
      catchUntil: 0,
      release(seconds = release, catchable = false) {
        if (voice.state === 'ended') return;
        const now = ctx.currentTime;
        // Keep a fast tap audible. Stealing a voice must still fade it immediately.
        const dampAt = seconds < .05 ? now : Math.max(now, attackEnd);
        voice.state = 'released';
        syncRingingKey(voice.note);
        voice.catchUntil = catchable ? now + .065 : 0;
        holdGate(now);
        gate.gain.setTargetAtTime(0, dampAt, seconds / 5);
        for (const node of sources) node.stop(dampAt + seconds);
      },
      // Catch a finger release just before the pedal goes down. Keep the
      // current level, never restart the sample or revive a damped chord.
      catchPedal() {
        const now = ctx.currentTime;
        if (!voice.catchUntil || now > voice.catchUntil) return;
        holdGate(now);
        for (const node of sources) node.stop(now + 8);
        voice.catchUntil = 0;
        voice.state = 'pedal';
        syncRingingKey(voice.note);
      }
    };
    // Steal released tails first, then pedal notes, and held keys last.
    if (pianoVoices.size >= PIANO_VOICE_LIMIT) {
      const voices = Array.from(pianoVoices);
      const oldest = voices.find(v => v.state === 'released') || voices.find(v => v.state === 'pedal') || voices[0];
      oldest.release(.018);
      pianoVoices.delete(oldest);
    }
    pianoVoices.add(voice);
    sources[0].onended = () => {
      voice.state = 'ended';
      pianoVoices.delete(voice);
      syncRingingKey(voice.note);
      gate.disconnect();
    };
    if (duration != null) {
      const end = ctx.currentTime + duration;
      gate.gain.setTargetAtTime(0, end, release / 5);
      for (const node of sources) node.stop(end + release);
      voice.state = 'released';
    }
    return voice;
  }

  function refreshPianoSoundHint() {
    const hint = document.querySelector('#freePlayHint');
    if (!hint) return;
    if (freeInstrument === 'electric') hint.textContent = '电钢琴 · 调频合成';
    else if (pianoSampleBuffers.size) hint.textContent = '三角钢琴 · 5 层力度';
    else hint.textContent = pianoSamplesPreloadPromise ? '采样加载中 · 可直接弹奏' : '合成钢琴 · 可直接弹奏';
  }

  function playSampledPiano(midi, duration, velocity = .68) {
    const ctx = getPianoAudioContext();
    if (!ctx) return false;
    const value = clampPianoVelocity(velocity);
    const layer = pianoVelocityLayer(value);
    const target = pianoSourceFor(midi, layer);
    if (!pianoSampleBuffers.has(pianoSampleKey(target[2], layer))) loadPianoSample(target);
    const resolved = resolveLoadedPianoSample(midi, target);
    if (!resolved) return false;
    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    const now = ctx.currentTime;
    source.buffer = resolved.buffer;
    source.playbackRate.value = Math.pow(2, (midi - resolved.source[2]) / 12);
    // Approximate each recorded layer's relative level when the requested
    // sample is still decoding. Preserve dynamics within a layer.
    const recorded = resolved.source[3];
    const compensation = Math.max(.35, Math.min(1.55, 10 ** ((layer - recorded) * .045)));
    gain.gain.value = .78 * compensation * (.69 + .43 * value) * (layer === 16 ? .85 : 1);
    source.connect(gain);
    source.start(now);
    // Low strings ring a little longer when the damper returns.
    const release = Math.max(.22, Math.min(.46, .32 + (60 - midi) * .006));
    const voice = startPianoVoice(gain, [source], duration, release);
    sampledPlaybackCount += 1;
    lastPlaybackEngine = 'sample';
    lastVelocity = value;
    lastVelocityLayer = resolved.source[3];
    return voice;
  }

  function playSynthPiano(freq, duration, velocity = .68) {
    const ctx = getPianoAudioContext();
    if (!ctx) return;
    const value = clampPianoVelocity(velocity);
    const now = ctx.currentTime;
    const envelope = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(6200, freq * (8 + value * 7)), now);
    filter.Q.value = .65;
    const peak = .085 + value * .16;
    envelope.gain.setValueAtTime(.0001, now);
    envelope.gain.exponentialRampToValueAtTime(peak, now + .009);
    envelope.gain.exponentialRampToValueAtTime(peak * .42, now + .105);
    const decay = Math.max(2.2, Math.min(5, 3.8 - Math.log2(freq / 262) * .55));
    envelope.gain.exponentialRampToValueAtTime(.0001, now + decay);
    envelope.connect(filter);
    const sources = [];
    [
      { type: 'sine', ratio: 1, level: .64, detune: 0 },
      { type: 'sine', ratio: 1, level: .23, detune: 2.1 },
      { type: 'sine', ratio: 2.001, level: .32, detune: 0 },
      { type: 'sine', ratio: 3.004, level: .16, detune: 0 },
      { type: 'sine', ratio: 4.01, level: .09, detune: 0 }
    ].forEach((voice) => {
      const osc = ctx.createOscillator();
      const voiceGain = ctx.createGain();
      osc.type = voice.type;
      osc.frequency.value = freq * voice.ratio;
      osc.detune.value = voice.detune + (Math.random() - .5) * 1.2;
      const level = voice.level * (.7 + value * .3);
      voiceGain.gain.setValueAtTime(level, now);
      if (voice.ratio > 1) voiceGain.gain.exponentialRampToValueAtTime(level * .08, now + 3 / voice.ratio);
      osc.connect(voiceGain).connect(envelope);
      osc.start(now);
      osc.stop(now + decay + .02);
      sources.push(osc);
    });
    if (!pianoClickBuffer) {
      pianoClickBuffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * .04), ctx.sampleRate);
      const data = pianoClickBuffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    }
    const click = ctx.createBufferSource();
    const clickGain = ctx.createGain();
    click.buffer = pianoClickBuffer;
    clickGain.gain.setValueAtTime(.012 * value, now);
    clickGain.gain.exponentialRampToValueAtTime(.001, now + .04);
    click.connect(clickGain).connect(filter);
    click.start(now);
    synthPlaybackCount += 1;
    lastPlaybackEngine = 'synth';
    lastVelocity = value;
    lastVelocityLayer = null;
    return startPianoVoice(filter, sources, duration, .3);
  }

  function playElectricPiano(freq, velocity) {
    const ctx = pianoAudioContext;
    const now = ctx.currentTime;
    const carrier = ctx.createOscillator();
    const modulator = ctx.createOscillator();
    const depth = ctx.createGain();
    const amp = ctx.createGain();
    carrier.frequency.value = freq;
    modulator.frequency.value = freq * 2.001;
    // Faster decay on the modulator gives the attack a bright, bell-like edge.
    depth.gain.setValueAtTime(freq * (.18 + 1.8 * velocity ** 2), now);
    depth.gain.exponentialRampToValueAtTime(freq * .08, now + .36);
    modulator.connect(depth).connect(carrier.frequency);
    amp.gain.setValueAtTime(0, now);
    amp.gain.linearRampToValueAtTime(.22 * velocity, now + .004);
    amp.gain.exponentialRampToValueAtTime(.125 * velocity, now + .32);
    amp.gain.exponentialRampToValueAtTime(.0001, now + 5);
    carrier.connect(amp);
    for (const node of [carrier, modulator]) {
      node.start(now);
      node.stop(now + 5);
    }
    lastPlaybackEngine = 'electric';
    lastVelocity = velocity;
    lastVelocityLayer = null;
    return startPianoVoice(amp, [carrier, modulator], null, .34);
  }

  function wakePianoAudio() {
    const ctx = getPianoAudioContext();
    if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
    return ctx;
  }

  function playTone(freq = 440, duration = .24, midiOverride = null, velocity = .68) {
    if (!wakePianoAudio()) return null;
    const midi = midiOverride ?? Math.round(69 + 12 * Math.log2(freq / 440));
    if (!Number.isFinite(midi) || midi < 0 || midi > 127) return null;
    lastPianoMidi = midi;
    const value = clampPianoVelocity(velocity);
    if (duration == null && freeInstrument === 'electric') return playElectricPiano(freq, value);
    return playSampledPiano(midi, duration, value) || playSynthPiano(freq, duration, value);
  }

  function ensurePianoSamplesLoaded() {
    wakePianoAudio();
    preloadPianoSamples();
    refreshPianoSoundHint();
  }

  function updateNoteGame() {
    document.querySelector('#noteGameProgress').textContent = `${Math.min(noteGameIndex + 1, 10)} / 10`;
    document.querySelector('#noteGameScore').textContent = noteGameScore;
    document.querySelector('#noteGameCombo').textContent = noteGameCombo;
  }

  function newNoteQuestion() {
    const notes = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
    const pool = notes.filter((note) => note !== noteGameCurrent);
    noteGameCurrent = pool[Math.floor(Math.random() * pool.length)];
    noteGameLocked = false;
    const question = document.querySelector('#noteGameQuestion');
    const hint = document.querySelector('#noteGameHint');
    const replay = document.querySelector('#noteReplay');
    if (noteGameMode === 'ear') {
      question.textContent = '?';
      hint.textContent = '听声音，点击对应的琴键';
      replay?.classList.remove('hidden');
      setTimeout(() => playTone(NOTE_FREQ[noteGameCurrent], .38), 180);
    } else {
      question.textContent = noteGameCurrent;
      hint.textContent = '点击下方正确的白键';
      replay?.classList.add('hidden');
    }
    document.querySelector('#noteGameFeedback').textContent = noteGameMode === 'ear' ? '先听，再选。' : '点击下方正确的白键';
    document.querySelectorAll('.note-key').forEach((key) => key.classList.remove('correct', 'wrong'));
    updateNoteGame();
  }

  function setNoteGameMode(mode) {
    noteGameMode = mode === 'ear' ? 'ear' : 'note';
    document.querySelectorAll('.note-mode').forEach((button) => {
      const active = button.dataset.gameMode === noteGameMode;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
    });
    const title = document.querySelector('#noteGameTitle');
    const eyebrow = document.querySelector('#noteGameEyebrow');
    if (title) title.textContent = noteGameMode === 'ear' ? '听出这个音' : '找出这个音';
    if (eyebrow) eyebrow.textContent = noteGameMode === 'ear' ? 'EAR TRAINING' : 'FIND THE KEY';
    noteGameIndex = 0;
    noteGameScore = 0;
    noteGameCombo = 0;
    newNoteQuestion();
  }

  function openNoteGame() {
    noteGameIndex = 0;
    noteGameScore = 0;
    noteGameCombo = 0;
    noteGameCurrent = 'C';
    setNoteGameMode(noteGameMode);
    const best = localStorage.getItem('pianopath-note-game-best') || localStorage.getItem('pianopath-ear-game-best');
    document.querySelector('#noteGameBest').textContent = best || '—';
    document.querySelector('#noteGameModal').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeNoteGame() {
    document.querySelector('#noteGameModal').classList.add('hidden');
    document.body.style.overflow = '';
    const bestKey = noteGameMode === 'ear' ? 'pianopath-ear-game-best' : 'pianopath-note-game-best';
    const best = localStorage.getItem(bestKey);
    const gameBest = document.querySelector('#homeGameBest');
    if (gameBest) gameBest.textContent = best ? `${best} 分` : '—';
  }

  function chooseNote(note, keyElement) {
    if (noteGameLocked) return;
    if (note === noteGameCurrent) {
      noteGameLocked = true;
      noteGameCombo += 1;
      noteGameScore += 10 + (noteGameCombo - 1) * 2;
      keyElement.classList.add('correct');
      playTone(NOTE_FREQ[note], .28);
      document.querySelector('#noteGameFeedback').textContent = noteGameCombo >= 3 ? `连对 ${noteGameCombo} 题，漂亮！` : '答对了，继续！';
      noteGameIndex += 1;
      updateNoteGame();
      if (noteGameIndex >= 10) {
        setTimeout(finishNoteGame, 550);
      } else {
        setTimeout(newNoteQuestion, 620);
      }
    } else {
      noteGameCombo = 0;
      keyElement.classList.add('wrong');
      document.querySelector('#noteGameFeedback').textContent = noteGameMode === 'ear' ? '不是这个音，再听一次。' : `这是 ${note}，再找找 ${noteGameCurrent}`;
      updateNoteGame();
      setTimeout(() => keyElement.classList.remove('wrong'), 300);
    }
  }

  function finishNoteGame() {
    const today = localDateKey(new Date());
    state.gameSessions = [{ date: today, mode: noteGameMode, score: noteGameScore, completedAt: new Date().toISOString() }, ...(state.gameSessions || [])].slice(0, 120);
    if (!state.history.some((entry) => entry.date === today && entry.type === 'game')) {
      state.history = [{ id: `game-${Date.now()}`, type: 'game', title: noteGameMode === 'ear' ? '听声音辨音' : '看音名找键', week: 0, date: today, minutes: 3, rating: 4, ratingLabel: '小游戏', notes: `得分 ${noteGameScore}`, sightDone: 0, completedAt: new Date().toISOString() }, ...state.history].slice(0, 400);
    }
    APP.persist();
    const bestKey = noteGameMode === 'ear' ? 'pianopath-ear-game-best' : 'pianopath-note-game-best';
    const best = Number(localStorage.getItem(bestKey) || 0);
    if (noteGameScore > best) {
      localStorage.setItem(bestKey, String(noteGameScore));
      document.querySelector('#noteGameBest').textContent = noteGameScore;
    }
    document.querySelector('#noteGameFeedback').textContent = `完成 10 题，得分 ${noteGameScore}。${noteGameScore >= 120 ? '听辨很稳！' : '再来一局会更准。'}`;
    document.querySelector('#noteGameQuestion').textContent = '✓';
    document.querySelector('#noteGameProgress').textContent = '完成';
    APP.renderAll();
    updateProgressDisplay();
  }


  const RHYTHM_LEAD_BEATS = 3.5;
  // White keys stay on one continuous lower row. Black keys follow the
  // physical 2 / 3 grouping in the home row, aligned to the visual key gaps.
  const RHYTHM_KEYBOARD_ROWS = [
    {
      type: 'white',
      label: '白键 · Z 起连续顺延',
      keys: ['z', 'x', 'c', 'v', 'b', 'n', 'm', ',', '.', '/', 'N1', 'N2', 'N3', 'N4', 'N5', 'N6'],
      codes: ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash', 'Numpad1', 'Numpad2', 'Numpad3', 'Numpad4', 'Numpad5', 'Numpad6'],
      notes: [48, 50, 52, 53, 55, 57, 59, 60, 62, 64, 65, 67, 69, 71, 72, 74]
    },
    {
      type: 'black',
      label: '黑键 · 2 / 3 / 2 / 3 组',
      keys: ['a', 's', 'f', 'g', 'h', 'k', 'l', ';', "'", 'Enter'],
      codes: ['KeyA', 'KeyS', 'KeyF', 'KeyG', 'KeyH', 'KeyK', 'KeyL', 'Semicolon', 'Quote', 'Enter'],
      notes: [49, 51, 54, 56, 58, 61, 63, 66, 68, 70]
    }
  ];
  const RHYTHM_KEY_BY_NOTE = new Map(RHYTHM_KEYBOARD_ROWS.flatMap((row) => row.notes.map((note, index) => [note, row.keys[index]])));
  const RHYTHM_CODE_BY_NOTE = new Map(RHYTHM_KEYBOARD_ROWS.flatMap((row) => row.notes.map((note, index) => [note, row.codes[index]])));
  const KEYBOARD_MAP_STORAGE_KEY = 'pianopath-keyboard-map-v1';
  const KEYMAP_CODE_ROWS = [
    ['Backquote', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0', 'Minus', 'Equal'],
    ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP', 'BracketLeft', 'BracketRight', 'Backslash'],
    ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon', 'Quote', 'Enter'],
    ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash'],
    ['Numpad7', 'Numpad8', 'Numpad9', 'NumpadDivide', 'Numpad4', 'Numpad5', 'Numpad6', 'NumpadMultiply', 'Numpad1', 'Numpad2', 'Numpad3', 'NumpadSubtract', 'Numpad0', 'NumpadDecimal', 'NumpadAdd', 'NumpadEnter']
  ];
  const KEYMAP_KEY_VALUES = {
    Backslash: '\\', Backquote: String.fromCharCode(96), BracketLeft: '[', BracketRight: ']', Comma: ',', Enter: 'Enter', Equal: '=', Minus: '-',
    Period: '.', Quote: "'", Semicolon: ';', Slash: '/',
    NumpadAdd: 'N+', NumpadDecimal: 'N.', NumpadDivide: 'N/', NumpadEnter: 'N↵',
    NumpadMultiply: 'N*', NumpadSubtract: 'N-'
  };
  function keyboardKeyValue(code) {
    if (KEYMAP_KEY_VALUES[code]) return KEYMAP_KEY_VALUES[code];
    if (code.startsWith('Key')) return code.slice(3).toLowerCase();
    if (code.startsWith('Digit')) return code.slice(5);
    if (code.startsWith('Numpad')) return 'N' + code.slice(6);
    return '';
  }
  const KEYMAP_ALLOWED_CODES = new Set([...KEYMAP_CODE_ROWS.flat()]);
  const KEYMAP_DEFAULT_ASSIGNMENTS = RHYTHM_KEYBOARD_ROWS.flatMap((row) => row.notes.map((note, index) => ({ note, key: row.keys[index], code: row.codes[index] })));

  function keyboardAssignmentsFromRows() {
    return RHYTHM_KEYBOARD_ROWS.flatMap((row) => row.notes.map((note, index) => ({ note, key: row.keys[index], code: row.codes[index] })));
  }

  function setKeyboardAssignments(assignments, persist = false) {
    const byNote = new Map(assignments.map((item) => [Number(item.note), item]));
    for (const row of RHYTHM_KEYBOARD_ROWS) {
      row.notes.forEach((note, index) => {
        const item = byNote.get(note);
        if (!item) return;
        row.keys[index] = item.key;
        row.codes[index] = item.code;
      });
    }
    RHYTHM_KEY_BY_NOTE.clear();
    RHYTHM_CODE_BY_NOTE.clear();
    for (const row of RHYTHM_KEYBOARD_ROWS) {
      row.notes.forEach((note, index) => {
        RHYTHM_KEY_BY_NOTE.set(note, row.keys[index]);
        RHYTHM_CODE_BY_NOTE.set(note, row.codes[index]);
      });
    }
    for (const key of [...RHYTHM_WHITE_KEYS, ...RHYTHM_BLACK_KEYS]) {
      key.key = RHYTHM_KEY_BY_NOTE.get(key.note);
      key.code = RHYTHM_CODE_BY_NOTE.get(key.note);
    }
    if (persist) {
      try { localStorage.setItem(KEYBOARD_MAP_STORAGE_KEY, JSON.stringify(keyboardAssignmentsFromRows())); } catch (error) {}
    }
  }

  function loadKeyboardAssignments() {
    let stored;
    try { stored = JSON.parse(localStorage.getItem(KEYBOARD_MAP_STORAGE_KEY) || 'null'); } catch (error) { return; }
    if (!Array.isArray(stored) || stored.length !== KEYMAP_DEFAULT_ASSIGNMENTS.length) return;
    const notes = new Set();
    const codes = new Set();
    const valid = stored.every((item) => {
      const note = Number(item?.note);
      const code = String(item?.code || '');
      if (!Number.isInteger(note) || !KEYMAP_DEFAULT_ASSIGNMENTS.some((entry) => entry.note === note) || notes.has(note) || !KEYMAP_ALLOWED_CODES.has(code) || codes.has(code)) return false;
      notes.add(note);
      codes.add(code);
      return true;
    });
    if (!valid || notes.size !== KEYMAP_DEFAULT_ASSIGNMENTS.length) return;
    setKeyboardAssignments(stored.map((item) => ({ note: Number(item.note), code: item.code, key: keyboardKeyValue(item.code) })));
  }
  const RHYTHM_WHITE_KEYS = [
    { note: 48, name: 'C3', pc: 0 }, { note: 50, name: 'D3', pc: 2 }, { note: 52, name: 'E3', pc: 4 },
    { note: 53, name: 'F3', pc: 5 }, { note: 55, name: 'G3', pc: 7 }, { note: 57, name: 'A3', pc: 9 },
    { note: 59, name: 'B3', pc: 11 }, { note: 60, name: 'C4', pc: 0 }, { note: 62, name: 'D4', pc: 2 },
    { note: 64, name: 'E4', pc: 4 }, { note: 65, name: 'F4', pc: 5 }, { note: 67, name: 'G4', pc: 7 },
    { note: 69, name: 'A4', pc: 9 }, { note: 71, name: 'B4', pc: 11 }, { note: 72, name: 'C5', pc: 0 },
    { note: 74, name: 'D5', pc: 2 }
  ].map((key) => ({ ...key, key: RHYTHM_KEY_BY_NOTE.get(key.note), code: RHYTHM_CODE_BY_NOTE.get(key.note) }));
  const RHYTHM_BLACK_KEYS = [
    { note: 49, name: 'C#3', pc: 1 }, { note: 51, name: 'D#3', pc: 3 }, { note: 54, name: 'F#3', pc: 6 },
    { note: 56, name: 'G#3', pc: 8 }, { note: 58, name: 'A#3', pc: 10 }, { note: 61, name: 'C#4', pc: 1 },
    { note: 63, name: 'D#4', pc: 3 }, { note: 66, name: 'F#4', pc: 6 }, { note: 68, name: 'G#4', pc: 8 },
    { note: 70, name: 'A#4', pc: 10 }
  ].map((key) => ({ ...key, key: RHYTHM_KEY_BY_NOTE.get(key.note), code: RHYTHM_CODE_BY_NOTE.get(key.note) }));
  loadKeyboardAssignments();
  const FREE_PLAY_MIN_OFFSET = -2;
  const FREE_PLAY_MAX_OFFSET = 2;

  function rhythmKeysForOffset(offset = 0) {
    const delta = offset * 12;
    const rename = (name) => name.replace(/\d+/, (octave) => String(Number(octave) + offset));
    return {
      white: RHYTHM_WHITE_KEYS.map((key) => ({ ...key, note: key.note + delta, name: rename(key.name) })),
      black: RHYTHM_BLACK_KEYS.map((key) => ({ ...key, note: key.note + delta, name: rename(key.name) }))
    };
  }

  const RHYTHM_SONG_LIBRARY = [
    {
      id: 'twinkle', title: '小星星', composer: '法国民谣', difficulty: '入门', bpm: 82, color: '#5bbd78',
      notes: [[0, 60, .8], [1, 60, .4], [1.5, 67, .8], [2.5, 67, .4], [3, 69, .8], [4, 69, .4], [4.5, 67, 1.2], [6, 65, .8], [7, 65, .4], [7.5, 64, .8], [8.5, 64, .4], [9, 62, .8], [10, 62, .4], [10.5, 60, 1.4], [12, 67, .8], [13, 67, .4], [13.5, 65, .8], [14.5, 65, .4], [15, 64, .8], [16, 64, .4], [16.5, 62, 1.4], [18, 67, .8], [19, 67, .4], [19.5, 65, .8], [20.5, 65, .4], [21, 64, .8], [22, 64, .4], [22.5, 62, 1.4], [24, 60, .8], [25, 60, .4], [25.5, 67, .8], [26.5, 67, .4], [27, 69, .8], [28, 69, .4], [28.5, 67, 1.2], [30, 65, .8], [31, 65, .4], [31.5, 64, .8], [32.5, 64, .4], [33, 62, .8], [34, 62, .4], [34.5, 60, 1.4]]
    },
    {
      id: 'ode', title: '欢乐颂', composer: '贝多芬', difficulty: '入门', bpm: 88, color: '#e7b44f',
      notes: [[0, 64, .7], [1, 64, .7], [2, 65, .7], [3, 67, .7], [4, 67, .7], [5, 65, .7], [6, 64, .7], [7, 62, .7], [8, 60, .7], [9, 60, .7], [10, 62, .7], [11, 64, .7], [12, 64, 1.3], [13.5, 62, .7], [14.5, 62, 1.4], [16, 64, .7], [17, 64, .7], [18, 65, .7], [19, 67, .7], [20, 67, .7], [21, 65, .7], [22, 64, .7], [23, 62, .7]]
    },
    {
      id: 'mary', title: '玛丽有只小羔羊', composer: '美国民谣', difficulty: '入门', bpm: 76, color: '#8db9d6',
      notes: [[0, 64, .8], [1, 62, .8], [2, 60, .8], [3, 62, .8], [4, 64, .8], [5, 64, .8], [6, 64, 1.2], [8, 62, .8], [9, 62, .8], [10, 62, 1.2], [12, 64, .8], [13, 67, .8], [14, 67, 1.2], [16, 64, .8], [17, 62, .8], [18, 60, .8], [19, 62, .8], [20, 64, 1.4]]
    },
    {
      id: 'jingle', title: 'Jingle Bells', composer: 'James Lord Pierpont', difficulty: '进阶', bpm: 96, color: '#e58c77',
      notes: [[0, 64, .6], [.8, 64, .6], [1.6, 64, 1], [3.2, 64, .6], [4, 64, .6], [4.8, 64, 1], [6.4, 64, .6], [7.2, 67, .6], [8, 60, .8], [9, 62, .6], [9.8, 64, 1.4], [12, 65, .6], [12.8, 65, .6], [13.6, 65, 1], [15.2, 65, .6], [16, 64, .6], [16.8, 64, .6], [17.6, 64, 1], [19.2, 64, .6], [20, 62, .6], [20.8, 62, .6], [21.6, 64, .8], [22.4, 62, 1.4]]
    },
    {
      id: 'frere', title: '雅克兄弟', composer: '法国民谣', difficulty: '入门', bpm: 84, color: '#82b9a3',
      notes: [[0, 60, .7], [1, 62, .7], [2, 64, .7], [3, 60, .7], [4, 60, .7], [5, 62, .7], [6, 64, .7], [7, 60, 1.2], [9, 64, .7], [10, 65, .7], [11, 67, 1.4], [13, 64, .7], [14, 65, .7], [15, 67, 1.4], [17, 67, .7], [18, 65, .7], [19, 62, .7], [20, 60, 1.4]]
    },
    {
      id: 'london', title: '伦敦桥', composer: '英国民谣', difficulty: '入门', bpm: 86, color: '#a88fc6',
      notes: [[0, 67, .7], [1, 69, .7], [2, 67, .7], [3, 65, .7], [4, 64, .7], [5, 65, .7], [6, 67, 1.3], [8, 62, .7], [9, 64, .7], [10, 65, 1.4], [12, 67, .7], [13, 69, .7], [14, 67, .7], [15, 65, .7], [16, 64, .7], [17, 65, .7], [18, 67, 1.4]]
    },
    {
      id: 'oldmacdonald', title: '老麦克唐纳', composer: '美国民谣', difficulty: '入门', bpm: 78, color: '#d19b67',
      notes: [[0, 67, .7], [1, 67, .7], [2, 67, .7], [3, 62, .7], [4, 64, .7], [5, 64, .7], [6, 62, 1.3], [8, 71, .7], [9, 71, .7], [10, 69, .7], [11, 69, .7], [12, 67, 1.4], [14, 67, .7], [15, 67, .7], [16, 67, .7], [17, 62, .7], [18, 64, .7], [19, 64, .7], [20, 62, 1.4]]
    },
    {
      id: 'auld', title: '友谊地久天长', composer: '苏格兰民谣', difficulty: '进阶', bpm: 74, color: '#729db5',
      notes: [[0, 60, .8], [1, 65, .7], [2, 65, .7], [3, 65, .7], [4, 69, .7], [5, 67, .7], [6, 65, .7], [7, 67, .7], [8, 69, .7], [9, 65, .7], [10, 65, .7], [11, 69, .7], [12, 72, .7], [13, 74, 1.4], [15, 60, .8], [16, 65, .7], [17, 65, .7], [18, 65, .7], [19, 69, .7], [20, 67, .7], [21, 65, .7], [22, 67, .7], [23, 65, 1.4]]
    },
    {
      id: 'city-moon', title: '城里的月光', composer: '流行旋律练习 · 原创编配', difficulty: '流行', bpm: 72, color: '#7d8ec9',
      notes: [[0, 60, .8], [1, 64, .8], [2, 67, .8], [3, 64, .8], [4, 65, .8], [5, 69, .8], [6, 67, 1.2], [8, 64, .8], [9, 67, .8], [10, 72, .8], [11, 69, .8], [12, 67, 1.4], [14, 60, .8], [15, 64, .8], [16, 67, .8], [17, 64, .8], [18, 62, .8], [19, 65, .8], [20, 64, 1.4]]
    },
    {
      id: 'qing-tian', title: '晴天（练习片段）', composer: '周杰伦 · 非官方简化旋律', difficulty: '流行', bpm: 70, color: '#5aa7b8',
      notes: [[0, 60, .8], [1, 64, .8], [2, 67, .8], [3, 64, .8], [4, 65, .8], [5, 67, .8], [6, 69, 1.2], [8, 67, .8], [9, 65, .8], [10, 64, .8], [11, 62, .8], [12, 60, 1.4], [14, 64, .8], [15, 67, .8], [16, 69, .8], [17, 67, .8], [18, 64, .8], [19, 62, .8], [20, 60, 1.4]]
    },
    {
      id: 'flower-sea', title: '花海（练习片段）', composer: '周杰伦 · 非官方简化旋律', difficulty: '流行', bpm: 68, color: '#ab82bb',
      notes: [[0, 64, .8], [1, 67, .8], [2, 69, .8], [3, 67, .8], [4, 64, .8], [5, 65, .8], [6, 64, 1.2], [8, 62, .8], [9, 64, .8], [10, 67, .8], [11, 69, .8], [12, 72, 1.4], [14, 69, .8], [15, 67, .8], [16, 65, .8], [17, 64, .8], [18, 62, .8], [19, 64, .8], [20, 60, 1.4]]
    },
    {
      id: 'little-lucky', title: '小幸运（练习片段）', composer: '田馥甄 · 非官方简化旋律', difficulty: '流行', bpm: 66, color: '#cf8fa4',
      notes: [[0, 60, .8], [1, 62, .8], [2, 65, .8], [3, 64, .8], [4, 62, .8], [5, 60, .8], [6, 57, 1.2], [8, 60, .8], [9, 64, .8], [10, 65, .8], [11, 67, .8], [12, 65, 1.4], [14, 64, .8], [15, 62, .8], [16, 60, .8], [17, 62, .8], [18, 64, .8], [19, 65, .8], [20, 64, 1.4]]
    }
  ];

  function expandRhythmSong(song, passes = 2) {
    const endBeat = song.notes.reduce((max, [beat, , duration]) => Math.max(max, beat + duration), 0);
    const span = Math.ceil(endBeat) + 1;
    const notes = Array.from({ length: passes }, (_, pass) => song.notes.map(([beat, note, duration]) => [beat + pass * span, note, duration])).flat();
    return { ...song, notes, repeats: passes, durationSeconds: Math.round((span * passes * 60) / song.bpm) };
  }

  const RHYTHM_SONGS = RHYTHM_SONG_LIBRARY.map((song) => expandRhythmSong(song, 2));

  let rhythmDifficulty = '全部';
  let rhythmSong = null;
  let rhythmEvents = [];
  let rhythmStartedAt = 0;
  let rhythmTimer = null;
  let rhythmPaused = false;
  let rhythmScore = 0;
  let rhythmCombo = 0;
  let rhythmMaxCombo = 0;
  let rhythmHits = 0;
  let rhythmMisses = 0;
  let lastRhythmNoteDuration = 0;
  let rhythmActive = false;
  let rhythmJudgementTimer = null;
  let rhythmCountdownTimer = null;
  let rhythmPausedAt = 0;
  const freeInputs = new Map();
  const freePointers = new Set();
  const freeKeys = new Map();
  const freeKeyBindings = new Map();
  let pedalLatched = false;
  let pedalHeld = false;
  let pedalPointer = null;
  let freePlayActive = false;
  let freePlayOctaveOffset = 0;
  let freePlayStartedAt = 0;
  let freePlayKeyCount = 0;
  let freePlayNotes = new Set();
  let freePlaySaved = false;
  const freeMetronome = createMetronome(stopFreeMetronome, flashFreeMetronomeBeat);
  let freeTempo = Math.max(40, Math.min(208, Number(localStorage.getItem('pianopath-free-tempo')) || 80));
  let pianoLandscapeRequested = false;
  let pianoFullscreenOwned = false;
  let keyboardGuideOrigin = 'general';
  let keyboardGuideStep = 0;
  let keymapSelectedNote = null;
  const KEYBOARD_GUIDE_SEQUENCE = [48, 49, 50];

  const RHYTHM_NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  function computerKeyLabel(value, code = '') {
    if (code.startsWith('Numpad')) {
      const suffix = code === 'NumpadEnter' ? '↵' : code === 'NumpadAdd' ? '+' : code === 'NumpadSubtract' ? '−' : code === 'NumpadMultiply' ? '×' : code === 'NumpadDivide' ? '÷' : code === 'NumpadDecimal' ? '.' : code.replace('Numpad', '');
      return `N${suffix}`;
    }
    return value === 'Enter' ? '↵' : value === '\\' ? '\\' : value.toUpperCase();
  }

  function blackKeyGeometry(note, whiteKeys) {
    const whiteWidth = 100 / Math.max(1, whiteKeys.length);
    // The black key sits on the boundary between the preceding white key and
    // the next white key. Using note order (not pitch class) also keeps the
    // second octave aligned after its C.
    const precedingWhiteCount = whiteKeys.filter((key) => key.note < note).length;
    const width = whiteWidth * 0.62;
    return { left: precedingWhiteCount * whiteWidth - width / 2, width };
  }

  function pianoKeyboardMarkup(whiteKeys, blackKeys) {
    const keyMarkup = (key, extra = '') => `<button type="button" class="rhythm-key ${key.black ? 'black' : 'white'}" data-note="${key.note}" data-key="${key.key}" data-code="${key.code}" ${extra} aria-label="${key.name}，键盘 ${computerKeyLabel(key.key, key.code)}" aria-keyshortcuts="${key.key}"><span>${key.name.replace(/\\d/, '')}</span><small>${computerKeyLabel(key.key, key.code)}</small></button>`;
    const whiteWidth = 100 / Math.max(1, whiteKeys.length);
    const white = whiteKeys.map((key, index) => keyMarkup(key, `style="left:${index * whiteWidth}%;width:${whiteWidth}%"`)).join('');
    const black = blackKeys.map((key) => {
      const geometry = blackKeyGeometry(key.note, whiteKeys);
      return keyMarkup({ ...key, black: true }, `style="left:${geometry.left}%;width:${geometry.width}%"`);
    }).join('');
    return `<div class="rhythm-keybed">${white}${black}</div>`;
  }

  function keyboardGuideMarkup() {
    const guideKeyMarkup = (key, extra = '') => {
      const noteName = `${RHYTHM_NOTE_NAMES[key.note % 12]}${Math.floor(key.note / 12) - 1}`;
      return `<button type="button" class="keyboard-guide-key ${key.black ? 'black' : 'white'}" data-guide-note="${key.note}" data-guide-code="${key.code}" ${extra} aria-label="${noteName}，键盘 ${computerKeyLabel(key.key, key.code)}"><b>${computerKeyLabel(key.key, key.code)}</b><small>${noteName}</small></button>`;
    };
    const white = RHYTHM_WHITE_KEYS.map((key) => guideKeyMarkup(key)).join('');
    const black = RHYTHM_BLACK_KEYS.map((key) => {
      const geometry = blackKeyGeometry(key.note, RHYTHM_WHITE_KEYS);
      return guideKeyMarkup({ ...key, black: true }, `style="left:${geometry.left}%;width:${geometry.width}%"`);
    }).join('');
    return `<div class="keyboard-guide-piano"><div class="keyboard-guide-keybed"><div class="keyboard-guide-blacks">${black}</div><div class="keyboard-guide-whites">${white}</div></div></div>`;
  }
  function keyboardGuideComputerMapMarkup() {
    if (!keyboardMapIsDefault()) return keyboardMapComputerLayoutMarkup();
    const blackByNote = new Map(RHYTHM_BLACK_KEYS.map((key) => [key.note, key]));
    const whiteWidth = 100 / Math.max(1, RHYTHM_WHITE_KEYS.length);
    const blackWidth = whiteWidth * .82;
    const topItems = [
      ['KeyA', 49], ['KeyS', 51], ['KeyD', null, 3],
      ['KeyF', 54], ['KeyG', 56], ['KeyH', 58], ['KeyJ', null, 7],
      ['KeyK', 61], ['KeyL', 63], ['Semicolon', 66], ['Quote', 68], ['Enter', 70]
    ];
    const top = topItems.map(([code, note, gapBoundary]) => {
      const cap = code === 'Semicolon' ? ';' : code === 'Quote' ? "'" : code === 'Enter' ? '↵' : code.replace('Key', '');
      const key = note ? blackByNote.get(note) : null;
      const boundary = note ? RHYTHM_WHITE_KEYS.filter((white) => white.note < note).length : gapBoundary;
      const left = boundary * whiteWidth - blackWidth / 2;
      const classes = `keyboard-guide-computer-key${key ? '' : ' gap'}`;
      const label = key ? `${cap} 键，弹 ${key.name}` : `${cap} 键，钢琴此处留空`;
      return `<button type="button" class="${classes}" data-computer-code="${code}"${key ? '' : ` data-gap-boundary="${gapBoundary}"`} style="left:${left}%;width:${blackWidth}%" aria-label="${label}"><b>${cap}</b><small>${key ? key.name : '留空'}</small></button>`;
    }).join('');
    const white = RHYTHM_WHITE_KEYS.map((key, index) => {
      const groupStart = index === 7 ? ' second-octave' : index === 10 ? ' numpad-start' : '';
      return `<button type="button" class="keyboard-guide-computer-key${groupStart}" data-computer-code="${key.code}" aria-label="${computerKeyLabel(key.key, key.code)} 键，弹 ${key.name}"><b>${computerKeyLabel(key.key, key.code)}</b><small>${key.name}</small></button>`;
    }).join('');
    return `<div class="keyboard-guide-computer-rows"><div class="keyboard-guide-computer-row top" aria-label="黑键电脑按键：A S，F G H，K L，分号、单引号、回车；D 和 J 是钢琴空位">${top}</div><div class="keyboard-guide-computer-row bottom" aria-label="白键电脑按键：Z 到斜杠，再接小键盘 1 到 6">${white}</div></div>`;
  }

  function keyboardMapComputerLayoutMarkup() {
    const byCode = new Map([...RHYTHM_WHITE_KEYS, ...RHYTHM_BLACK_KEYS].map((key) => [key.code, key]));
    const rows = KEYMAP_CODE_ROWS.map((codes, index) => {
      const keys = codes.map((code) => {
        const pianoKey = byCode.get(code);
        const cap = computerKeyLabel(keyboardKeyValue(code), code);
        const label = pianoKey ? cap + ' 键，弹 ' + pianoKey.name : cap + ' 键，未分配';
        return '<button type="button" class="keyboard-guide-computer-key' + (pianoKey && [1, 3, 6, 8, 10].includes(pianoKey.note % 12) ? ' assigned-black' : '') + (pianoKey ? '' : ' gap') + '" data-computer-code="' + code + '" aria-label="' + label + '"><b>' + cap + '</b><small>' + (pianoKey?.name || '·') + '</small></button>';
      }).join('');
      return '<div class="keyboard-map-row row-' + (index + 1) + '" aria-label="电脑键盘第 ' + (index + 1) + ' 排">' + keys + '</div>';
    }).join('');
    return '<div class="keyboard-guide-computer-rows keyboard-map-layout">' + rows + '</div>';
  }

  function keyboardMapIsDefault() {
    const current = keyboardAssignmentsFromRows();
    return current.every((item) => {
      const original = KEYMAP_DEFAULT_ASSIGNMENTS.find((entry) => entry.note === item.note);
      return item.code === original?.code;
    });
  }

  function keyboardInputHint() {
    return keyboardMapIsDefault()
      ? "白键 Z X C V B N M , . /；黑键 A S · F G H · K L · ; ' Enter"
      : '电脑键位已自定义，按键标记显示在琴键上';
  }

  function rhythmKeyboardInputHint() {
    return keyboardMapIsDefault()
      ? "白键：Z–/ · N1–N6　黑键：A S · F G H · K L · ; ' Enter"
      : '键位已自定义，琴键下方显示对应按键。';
  }

  function keyboardMapMarkup() {
    return [...RHYTHM_WHITE_KEYS, ...RHYTHM_BLACK_KEYS].sort((a, b) => a.note - b.note).map((key) => {
      const name = RHYTHM_NOTE_NAMES[key.note % 12] + (Math.floor(key.note / 12) - 1);
      const black = [1, 3, 6, 8, 10].includes(key.note % 12);
      return '<button type="button" class="keymap-note' + (black ? ' black' : '') + '" data-keymap-note="' + key.note + '" aria-pressed="false" aria-label="' + name + '，当前 ' + computerKeyLabel(key.key, key.code) + ' 键"><span>' + name + '</span><kbd>' + computerKeyLabel(key.key, key.code) + '</kbd></button>';
    }).join('');
  }

  function syncKeyboardMapEditor() {
    const rows = document.querySelector('#keymapRows');
    if (rows) rows.innerHTML = keyboardMapMarkup();
    const selected = keymapSelectedNote == null ? null : [...RHYTHM_WHITE_KEYS, ...RHYTHM_BLACK_KEYS].find((key) => key.note === keymapSelectedNote);
    const status = document.querySelector('#keymapStatus');
    if (status) status.textContent = selected
      ? '已选 ' + selected.name + '。按下一个字母、数字、标点或小键盘键来分配。按 Esc 退出。'
      : '选择一个音开始调整。';
    document.querySelectorAll('#keymapRows [data-keymap-note]').forEach((button) => {
      button.setAttribute('aria-pressed', String(Number(button.dataset.keymapNote) === keymapSelectedNote));
    });
    document.querySelector('#keymapModal')?.classList.toggle('capturing', keymapSelectedNote != null);
  }

  function openKeyboardMapEditor() {
    if (window.matchMedia?.('(max-width: 820px), (max-width: 1024px) and (pointer: coarse)').matches) return;
    if (freePlayActive) resetFreeInputs();
    keymapSelectedNote = null;
    syncKeyboardMapEditor();
    const modal = document.querySelector('#keymapModal');
    if (!modal) return;
    modal.classList.remove('hidden');
    modal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
    document.querySelector('#closeKeymapModal')?.focus();
  }

  function closeKeyboardMapEditor() {
    const modal = document.querySelector('#keymapModal');
    if (!modal || modal.classList.contains('hidden')) return;
    modal.classList.add('hidden');
    modal.setAttribute('aria-hidden', 'true');
    keymapSelectedNote = null;
    document.body.style.overflow = document.querySelector('#keyboardGuideModal:not(.hidden)') || document.querySelector('#rhythmPianoModal:not(.hidden)') ? 'hidden' : '';
    document.querySelector('#keymapSettingsButton')?.focus();
  }

  function refreshKeyboardMapViews() {
    if (freePlayActive) renderFreePlayKeyboard();
    const rhythmKeyboard = document.querySelector('#rhythmKeyboard');
    if (rhythmKeyboard) rhythmKeyboard.innerHTML = rhythmKeyboardMarkup();
    const guide = document.querySelector('#keyboardGuideModal');
    if (guide && !guide.classList.contains('hidden')) {
      const rows = document.querySelector('#keyboardGuideRows');
      if (rows) rows.innerHTML = keyboardGuideMarkup();
      const computerMap = document.querySelector('#keyboardGuideComputerMap');
      if (computerMap) computerMap.innerHTML = keyboardGuideComputerMapMarkup();
      syncKeyboardGuideTarget();
    }
    document.querySelectorAll('.playalong-key[data-playalong-midi]').forEach((button) => {
      const key = [...RHYTHM_WHITE_KEYS, ...RHYTHM_BLACK_KEYS].find((candidate) => candidate.note === Number(button.dataset.playalongMidi));
      if (!key) return;
      button.setAttribute('aria-label', key.name + '，键盘 ' + computerKeyLabel(key.key, key.code));
      const label = button.querySelector('small');
      if (label) label.textContent = computerKeyLabel(key.key, key.code);
    });
    syncKeyboardMapEditor();
  }

  function assignKeyboardKey(code) {
    if (keymapSelectedNote == null || !KEYMAP_ALLOWED_CODES.has(code)) return false;
    const current = keyboardAssignmentsFromRows();
    const selected = current.find((item) => item.note === keymapSelectedNote);
    const occupied = current.find((item) => item.code === code);
    if (!selected) return false;
    const selectedCode = selected.code;
    const key = keyboardKeyValue(code);
    const assignments = current.map((item) => {
      if (item.note === keymapSelectedNote) return { ...item, code, key };
      if (occupied && item.note === occupied.note) return { ...item, code: selectedCode, key: keyboardKeyValue(selectedCode) };
      return item;
    });
    if (freePlayActive) resetFreeInputs();
    setKeyboardAssignments(assignments, true);
    keymapSelectedNote = null;
    refreshKeyboardMapViews();
    return true;
  }

  function handleKeyboardMapKeydown(event) {
    const modal = document.querySelector('#keymapModal');
    if (!modal || modal.classList.contains('hidden')) return;
    if (event.code === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (keymapSelectedNote != null) {
        keymapSelectedNote = null;
        syncKeyboardMapEditor();
      } else closeKeyboardMapEditor();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) {
      if (keymapSelectedNote != null) event.preventDefault();
      event.stopImmediatePropagation();
      if (keymapSelectedNote != null) {
        const status = document.querySelector('#keymapStatus');
        if (status) status.textContent = '修饰键不能单独分配。请按字母、数字、标点或小键盘键。';
      }
      return;
    }
    if (keymapSelectedNote == null) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat) return;
    if (event.isComposing) {
      const status = document.querySelector('#keymapStatus');
      if (status) status.textContent = '请先结束输入法组合，再按要分配的键。';
      return;
    }
    if (!assignKeyboardKey(event.code)) {
      const status = document.querySelector('#keymapStatus');
      if (status) status.textContent = '这个键不能分配。请用字母、数字、标点或小键盘键。';
    }
  }

  function guideKeyForEvent(event) {
    return RHYTHM_KEYBOARD_ROWS.flatMap((row) => row.keys.map((key, index) => ({
      key,
      code: row.codes[index],
      note: row.notes[index],
      name: `${RHYTHM_NOTE_NAMES[row.notes[index] % 12]}${Math.floor(row.notes[index] / 12) - 1}`
    }))).find((candidate) => candidate.code === event.code || candidate.key.toLowerCase() === event.key.toLowerCase());
  }

  function syncKeyboardGuideTarget() {
    const expected = KEYBOARD_GUIDE_SEQUENCE[keyboardGuideStep];
    document.querySelectorAll('.keyboard-guide-key').forEach((key) => key.classList.toggle('target', Number(key.dataset.guideNote) === expected));
    const instrumentKey = [...RHYTHM_WHITE_KEYS, ...RHYTHM_BLACK_KEYS].find((key) => key.note === expected);
    document.querySelectorAll('#keyboardGuideComputerMap .keyboard-guide-computer-key').forEach((key) => key.classList.toggle('target', key.dataset.computerCode === instrumentKey?.code));
    const status = document.querySelector('#keyboardGuideStatus');
    if (status && instrumentKey && keyboardGuideStep < KEYBOARD_GUIDE_SEQUENCE.length) status.textContent = `先找 ${instrumentKey.name} · 按 ${computerKeyLabel(instrumentKey.key, instrumentKey.code)}`;
  }

  function previewKeyboardGuideKey(note, key) {
    playTone(261.63 * Math.pow(2, (note - 60) / 12), .28, note);
    const target = document.querySelector(`.keyboard-guide-key[data-guide-note="${note}"]`);
    const computerTarget = document.querySelector(`#keyboardGuideComputerMap .keyboard-guide-computer-key[data-computer-code="${key.code}"]`);
    target?.classList.add('pressed');
    computerTarget?.classList.add('pressed');
    setTimeout(() => {
      target?.classList.remove('pressed');
      computerTarget?.classList.remove('pressed');
    }, 180);
    const expected = KEYBOARD_GUIDE_SEQUENCE[keyboardGuideStep];
    if (note === expected) {
      keyboardGuideStep = Math.min(KEYBOARD_GUIDE_SEQUENCE.length, keyboardGuideStep + 1);
      const count = document.querySelector('#keyboardGuideCount');
      if (count) count.textContent = keyboardGuideStep >= KEYBOARD_GUIDE_SEQUENCE.length ? '3 / 3 ✓' : `${keyboardGuideStep} / 3`;
    }
    const progress = document.querySelector('.keyboard-guide-progress');
    const complete = keyboardGuideStep >= KEYBOARD_GUIDE_SEQUENCE.length;
    if (progress) progress.classList.toggle('complete', complete);
    const status = document.querySelector('#keyboardGuideStatus');
    if (status) {
      if (complete) status.textContent = '三键都找到了，开始弹吧。';
      else if (note === expected) {
        const next = [...RHYTHM_WHITE_KEYS, ...RHYTHM_BLACK_KEYS].find((item) => item.note === KEYBOARD_GUIDE_SEQUENCE[keyboardGuideStep]);
        status.textContent = next ? `很好 · 下一个 ${next.name}（${computerKeyLabel(next.key, next.code)}）` : `${key.name} · ${computerKeyLabel(key.key, key.code)}`;
      } else {
        const expectedKey = [...RHYTHM_WHITE_KEYS, ...RHYTHM_BLACK_KEYS].find((item) => item.note === expected);
        status.textContent = `${key.name} 也能弹 · 先找 ${expectedKey?.name || ''}（${expectedKey ? computerKeyLabel(expectedKey.key, expectedKey.code) : ''}）`;
      }
    }
    syncKeyboardGuideTarget();
  }

  function handleKeyboardGuideKeydown(event) {
    const modal = document.querySelector('#keyboardGuideModal');
    if (!modal || modal.classList.contains('hidden')) return;
    if (document.querySelector('#keymapModal:not(.hidden)')) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
    const focusedControl = event.target.closest?.('button, a, input, textarea, select');
    const focusedPianoKey = event.target.closest?.('.keyboard-guide-key, .keyboard-guide-computer-key');
    if (event.key === 'Enter' && focusedControl && !focusedPianoKey) return;
    const key = guideKeyForEvent(event);
    if (!key) return;
    event.preventDefault();
    previewKeyboardGuideKey(key.note, key);
  }

  function rhythmKeyboardMarkup() {
    return pianoKeyboardMarkup(RHYTHM_WHITE_KEYS, RHYTHM_BLACK_KEYS);
  }

  function renderRhythmSongs() {
    const grid = document.querySelector('#rhythmSongGrid');
    if (!grid) return;
    document.querySelectorAll('[data-rhythm-filter]').forEach((button) => {
      const active = button.dataset.rhythmFilter === rhythmDifficulty;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    const songs = rhythmDifficulty === '全部' ? RHYTHM_SONGS : RHYTHM_SONGS.filter((song) => song.difficulty === rhythmDifficulty);
    grid.innerHTML = songs.map((song) => {
      const progress = state.playAlong?.[`rhythm-${song.id}`];
      const best = Math.max(0, Math.min(100, Number(progress?.bestAccuracy) || 0));
      const bestText = progress ? `最佳 ${best}%` : '开始';
      const durationLabel = song.durationSeconds >= 60 ? `${Math.round(song.durationSeconds / 60)} 分钟` : `${song.durationSeconds} 秒`;
      return `<button type="button" class="rhythm-song-card" data-rhythm-song="${song.id}" data-best="${best}" data-difficulty="${escapeUi(song.difficulty)}" data-duration="${song.durationSeconds}" style="--song-color:${song.color}"><span class="rhythm-song-art"><i></i><b>♪</b></span><span class="rhythm-song-copy"><small>${escapeUi(song.difficulty)} · ${durationLabel}</small><strong>${escapeUi(song.title)}</strong><em>${escapeUi(song.composer)} · ${song.bpm} BPM · 2 轮</em></span><span class="rhythm-song-best">${bestText}</span><span class="rhythm-song-play">▶</span></button>`;
    }).join('') || '<div class="rhythm-song-empty">这个分类还没有曲目。</div>';
    grid.querySelectorAll('[data-rhythm-song]').forEach((button) => button.addEventListener('click', () => startRhythmPiano(button.dataset.rhythmSong)));
  }

  function freePlayRangeLabel() {
    return `C${3 + freePlayOctaveOffset}–D${5 + freePlayOctaveOffset}`;
  }

  function renderFreePlayKeyboard() {
    const keyboard = document.querySelector('#freePlayKeyboard');
    if (!keyboard) return;
    const keys = rhythmKeysForOffset(freePlayOctaveOffset);
    keyboard.innerHTML = pianoKeyboardMarkup(keys.white, keys.black);
    freeKeys.clear();
    freeKeyBindings.clear();
    const elements = keyboard.querySelectorAll('.rhythm-key');
    [...keys.white, ...keys.black].forEach((key, index) => {
      freeKeyBindings.set(key.code, key);
      freeKeyBindings.set(key.key.toLowerCase(), key);
      freeKeys.set(key.note, { ...key, element: elements[index] });
    });
    if (freeInstrument === 'grand') preloadPianoRange([...freeKeys.keys()], [11, 13]);
    const label = document.querySelector('#freePlayOctaveLabel');
    if (label) label.textContent = freePlayRangeLabel();
    const down = document.querySelector('#freeOctaveDown');
    const up = document.querySelector('#freeOctaveUp');
    if (down) down.disabled = freePlayOctaveOffset <= FREE_PLAY_MIN_OFFSET;
    if (up) up.disabled = freePlayOctaveOffset >= FREE_PLAY_MAX_OFFSET;
  }

  const CHORD_NAMES = new Map([
    ['0,4,7', '大三和弦'], ['0,3,7', '小三和弦'], ['0,3,6', '减三和弦'],
    ['0,4,8', '增三和弦'], ['0,4,7,10', '属七和弦'], ['0,4,7,11', '大七和弦'],
    ['0,3,7,10', '小七和弦'], ['0,3,6,10', '半减七和弦'], ['0,3,6,9', '减七和弦']
  ]);

  function updateFreeChord() {
    const notes = [...new Set(Array.from(freeInputs.values(), input => input.note))].sort((a,b) => a-b);
    const pitches = [...new Set(notes.map(note => note % 12))];
    let label = '';
    if (pitches.length === 3 || pitches.length === 4) {
      for (const root of pitches) {
        const pattern = pitches.map(pc => (pc + 12 - root) % 12).sort((a,b) => a-b).join(',');
        if (CHORD_NAMES.has(pattern)) {
          label = RHYTHM_NOTE_NAMES[root] + ' ' + CHORD_NAMES.get(pattern);
          if (root !== pitches[0]) label += ' / ' + RHYTHM_NOTE_NAMES[pitches[0]];
          break;
        }
      }
    }
    $('#freeChord').textContent = label || (notes.length > 1 ? notes.map(n => freeKeys.get(n).name).join(' · ') : '');
  }

  function syncRingingKey(note) {
    if (note == null) return;
    const ringing = [...pianoVoices].some(v => v.note === note && v.state === 'pedal');
    freeKeys.get(note)?.element.classList.toggle('ringing', ringing);
  }

  function pedalDown() {
    return pedalHeld || pedalLatched || pedalPointer !== null;
  }

  function changePedal() {
    if (!pedalLatched) return;
    for (const voice of pianoVoices) if (voice.state === 'pedal') voice.release(.18);
  }

  function syncPedal() {
    const button = $('#freeSustain');
    button.setAttribute('aria-pressed', String(pedalDown()));
    button.dataset.mode = pedalLatched ? 'locked' : pedalDown() ? 'held' : 'off';
    button.setAttribute('aria-label', pedalLatched ? '延音已锁定，轻点解除' : '延音，按住踩下，轻点锁定');
    $('#freeRepedal').classList.toggle('hidden', !pedalLatched);
    $('.free-tips').textContent = pedalLatched
      ? '按空格或点 ↻ 换踏板，保留按住的音'
      : '按住空格延音，轻点踏板锁定　·　Shift 加重力度';
    if (pedalDown()) {
      for (const voice of pianoVoices) voice.catchPedal();
    } else {
      for (const voice of pianoVoices) if (voice.state === 'pedal') voice.release(.24);
    }
  }

  function releaseFreeInput(id, catchable = true) {
    const input = freeInputs.get(id);
    if (!input) return;
    freeInputs.delete(id);
    const { note, voice } = input;
    if (voice?.state === 'held') {
      if (pedalDown()) {
        voice.state = 'pedal';
        syncRingingKey(note);
      } else voice.release(undefined, catchable);
    }
    // A finger and a keyboard key may own the same pitch independently.
    if (![...freeInputs.values()].some(other => other.note === note)) {
      freeKeys.get(note)?.element.classList.remove('pressed');
    }
    updateFreeChord();
  }

  function resetFreeInputs() {
    freePointers.clear();
    pedalHeld = pedalLatched = false;
    pedalPointer = null;
    syncPedal();
    for (const id of freeInputs.keys()) releaseFreeInput(id, false);
    for (const voice of pianoVoices) voice.catchUntil = 0;
  }

  function playFreePianoNote(id, note, velocity = .66) {
    if (!freePlayActive || freeInputs.get(id)?.note === note) return;
    releaseFreeInput(id);
    const key = freeKeys.get(note);
    if (!key) return;
    const voice = playTone(440 * 2 ** ((note - 69) / 12), null, note, velocity);
    if (voice) voice.note = note;
    freeInputs.set(id, { note, voice });
    key.element.classList.add('pressed');
    freePlayKeyCount += 1;
    freePlayNotes.add(note);
    $('#freePlayKeyCount').textContent = freePlayKeyCount + ' 次触键';
    $('#freePlayUniqueCount').textContent = freePlayNotes.size + ' 个音';
    $('#freePlayNote').textContent = key.name;
    $('#freePlayLastNote').textContent = '刚刚弹了 ' + key.name;
    updateFreeChord();
  }

  function bindFreePerformance() {
    const keyboard = $('#freePlayKeyboard');
    keyboard.addEventListener('pointerdown', event => {
      const key = event.target.closest('.rhythm-key');
      if (!key || event.button !== 0 || !freePlayActive) return;
      event.preventDefault();
      keyboard.setPointerCapture(event.pointerId);
      freePointers.add(event.pointerId);
      playFreePianoNote(event.pointerId, Number(key.dataset.note), pianoVelocityFromPointer(event));
    });
    keyboard.addEventListener('pointermove', event => {
      if (!freePointers.has(event.pointerId)) return;
      const key = document.elementFromPoint(event.clientX, event.clientY)?.closest('#freePlayKeyboard .rhythm-key');
      if (!key) return releaseFreeInput(event.pointerId);
      const note = Number(key.dataset.note);
      if (freeInputs.get(event.pointerId)?.note !== note) {
        playFreePianoNote(event.pointerId, note, pianoVelocityFromPointer(event));
      }
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      keyboard.addEventListener(type, event => {
        freePointers.delete(event.pointerId);
        releaseFreeInput(event.pointerId);
      });
    }
    keyboard.addEventListener('contextmenu', event => event.preventDefault());
    keyboard.addEventListener('click', event => {
      const key = event.target.closest('.rhythm-key');
      if (event.detail !== 0 || !key) return;
      playFreePianoNote('accessible', Number(key.dataset.note));
      releaseFreeInput('accessible');
    });
    document.addEventListener('keyup', event => {
      if (event.code === 'Space' && pedalHeld) {
        pedalHeld = false;
        syncPedal();
      }
      releaseFreeInput(event.code || event.key.toLowerCase());
    });
    window.addEventListener('blur', resetFreeInputs);
    window.addEventListener('pagehide', resetFreeInputs);
    const pedalButton = $('#freeSustain');
    const repedalButton = $('#freeRepedal');
    repedalButton.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      event.preventDefault();
      changePedal();
    });
    repedalButton.addEventListener('click', event => {
      if (event.detail === 0) changePedal();
    });
    let pedalPressedAt = 0;
    pedalButton.addEventListener('contextmenu', event => event.preventDefault());
    pedalButton.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || pedalPointer !== null || !freePlayActive) return;
      event.preventDefault();
      pedalPressedAt = performance.now();
      pedalPointer = event.pointerId;
      pedalButton.setPointerCapture?.(event.pointerId);
      syncPedal();
    });
    const releasePedalPointer = (event, cancelled = false) => {
      if (pedalPointer === null || (event.pointerId !== undefined && event.pointerId !== pedalPointer)) return;
      const heldFor = performance.now() - pedalPressedAt;
      pedalPointer = null;
      if (!cancelled) pedalLatched = heldFor < 200 && !pedalLatched;
      syncPedal();
    };
    pedalButton.addEventListener('pointerup', (event) => releasePedalPointer(event));
    pedalButton.addEventListener('pointercancel', (event) => releasePedalPointer(event, true));
    pedalButton.addEventListener('lostpointercapture', (event) => releasePedalPointer(event, true));
    pedalButton.addEventListener('click', (event) => {
      if (event.detail !== 0) return;
      pedalLatched = !pedalLatched;
      syncPedal();
    });
    for (const button of $$('[data-instrument]')) {
      button.addEventListener('click', () => {
        if (freeInstrument === button.dataset.instrument) return;
        resetFreeInputs();
        freeInstrument = button.dataset.instrument;
        for (const choice of $$('[data-instrument]')) {
          choice.setAttribute('aria-pressed', String(choice === button));
        }
        refreshPianoSoundHint();
      });
    }
    const volume = $('#freeVolume');
    volume.value = pianoVolume;
    volume.addEventListener('input', () => {
      pianoVolume = volume.valueAsNumber;
      pianoMasterGain?.gain.setTargetAtTime(pianoVolume * .009, pianoAudioContext.currentTime, .012);
    });
    volume.addEventListener('change', () => localStorage.setItem('pianopath-piano-volume', String(pianoVolume)));
  }

  function pianoIsLandscape() {
    return window.matchMedia?.('(orientation: landscape)').matches || document.querySelector('#rhythmPianoModal')?.classList.contains('piano-force-landscape');
  }

  function syncPianoLandscapeState() {
    const modal = document.querySelector('#rhythmPianoModal');
    const button = document.querySelector('#freePlayLandscape');
    if (!modal || !button) return;
    if (pianoLandscapeRequested && !window.matchMedia?.('(orientation: landscape)').matches) modal.classList.add('piano-force-landscape');
    else modal.classList.remove('piano-force-landscape');
    const active = pianoLandscapeRequested;
    button.textContent = active ? '退出横屏' : pianoIsLandscape() ? '锁定横屏' : '横屏弹奏';
    button.setAttribute('aria-pressed', String(active));
  }

  async function exitPianoLandscape() {
    const modal = document.querySelector('#rhythmPianoModal');
    pianoLandscapeRequested = false;
    modal?.classList.remove('piano-force-landscape');
    try { screen.orientation?.unlock?.(); } catch (error) {}
    if (pianoFullscreenOwned && document.fullscreenElement) {
      try { await document.exitFullscreen?.(); } catch (error) {}
    }
    pianoFullscreenOwned = false;
    syncPianoLandscapeState();
  }

  async function enterPianoLandscape() {
    const modal = document.querySelector('#rhythmPianoModal');
    const card = document.querySelector('#rhythmPianoCard');
    if (!modal || !card) return;
    if (pianoLandscapeRequested) {
      await exitPianoLandscape();
      APP.showToast('已退出横屏弹奏。');
      return;
    }
    pianoLandscapeRequested = true;
    let orientationLocked = false;
    const canLockOrientation = typeof screen.orientation?.lock === 'function';
    try {
      if (canLockOrientation && !document.fullscreenElement && card.requestFullscreen) {
        await card.requestFullscreen({ navigationUI: 'hide' });
        pianoFullscreenOwned = true;
      }
    } catch (error) {}
    try {
      if (canLockOrientation) {
        await screen.orientation.lock('landscape');
        orientationLocked = true;
      }
    } catch (error) {}
    await new Promise((resolve) => setTimeout(resolve, orientationLocked ? 650 : 220));
    if(!pianoLandscapeRequested||!freePlayActive)return;
    // Some engines resolve orientation.lock but keep a portrait viewport.
    // Leave our fullscreen before applying the rotated fallback in either case.
    if (!window.matchMedia?.('(orientation: landscape)').matches && pianoFullscreenOwned && document.fullscreenElement) {
      try { screen.orientation?.unlock?.(); await document.exitFullscreen?.(); } catch (error) {}
      pianoFullscreenOwned = false;
    }
    syncPianoLandscapeState();
    if (modal.classList.contains('piano-force-landscape')) APP.showToast('横屏模式已开启；请把手机横过来弹奏。');
  }

  function setFreeTempo(nextTempo) {
    freeTempo = Math.max(40, Math.min(208, Math.round(Number(nextTempo) / 4) * 4));
    localStorage.setItem('pianopath-free-tempo', String(freeTempo));
    const label = document.querySelector('#freeTempoValue');
    if (label) label.textContent = String(freeTempo);
    if (freeMetronome.active) freeMetronome.play(freeTempo);
  }

  function flashFreeMetronomeBeat(beat) {
    document.querySelectorAll('#freeBeatDots i').forEach((dot, index) => {
      dot.classList.toggle('active', index === beat);
    });
    const button = document.querySelector('#freeMetronomeToggle');
    if (button) button.dataset.beat = String(beat);
  }

  function toggleFreeMetronome() {
    if (freeMetronome.active) return stopFreeMetronome();
    if (!freePlayActive) return;
    const button = $('#freeMetronomeToggle');
    button.classList.add('active');
    button.setAttribute('aria-pressed', 'true');
    button.setAttribute('aria-label', '关闭节拍器');
    freeMetronome.play(freeTempo);
  }

  function stopFreeMetronome() {
    freeMetronome.stop();
    const button = document.querySelector('#freeMetronomeToggle');
    if (button) {
      button.classList.remove('active');
      button.removeAttribute('data-beat');
      button.setAttribute('aria-pressed', 'false');
      button.setAttribute('aria-label', '开启节拍器');
    }
    document.querySelectorAll('#freeBeatDots i').forEach((dot) => dot.classList.remove('active'));
  }

  function openKeyboardGuide(origin = 'general') {
    if (freePlayActive) resetFreeInputs();
    const modal = document.querySelector('#keyboardGuideModal');
    const rows = document.querySelector('#keyboardGuideRows');
    if (!modal || !rows) return;
    keyboardGuideOrigin = origin;
    rows.innerHTML = keyboardGuideMarkup();
    const computerMap = document.querySelector('#keyboardGuideComputerMap');
    if (computerMap) computerMap.innerHTML = keyboardGuideComputerMapMarkup();
    const start = document.querySelector('#keyboardGuideStart');
    if (start) start.textContent = origin === 'freeplay' ? '开始自由弹' : origin === 'rhythm' ? '去选曲目' : '知道了';
    keyboardGuideStep = 0;
    const status = document.querySelector('#keyboardGuideStatus');
    if (status) status.textContent = '按任意琴键试听；手机可直接点。';
    const example = document.querySelector('.keyboard-guide-example');
    if (example) {
      const notes = KEYBOARD_GUIDE_SEQUENCE.map((note) => [...RHYTHM_WHITE_KEYS, ...RHYTHM_BLACK_KEYS].find((key) => key.note === note));
      const keys = example.querySelector('div');
      const caption = example.querySelector('small');
      if (keys) keys.innerHTML = notes.map((key) => '<kbd>' + computerKeyLabel(key.key, key.code) + '</kbd>').join('');
      if (caption) caption.textContent = notes.map((key) => key.name).join(' · ');
    }
    const count = document.querySelector('#keyboardGuideCount');
    if (count) count.textContent = '0 / 3';
    document.querySelector('.keyboard-guide-progress')?.classList.remove('complete');
    modal.classList.remove('hidden');
    syncKeyboardGuideTarget();
    document.body.style.overflow = 'hidden';
  }

  function closeKeyboardGuide() {
    const modal = document.querySelector('#keyboardGuideModal');
    if (!modal || modal.classList.contains('hidden')) return;
    modal.classList.add('hidden');
    localStorage.setItem('pianopath-keyboard-guide-seen', '1');
    document.body.style.overflow = document.querySelector('#rhythmPianoModal:not(.hidden)') ? 'hidden' : '';
  }

  function openFreePiano(showGuide = true) {
    ensurePianoSamplesLoaded();
    stopRhythmPiano();
    stopFreePlay();
    freePlayActive = true;
    $('#rhythmPianoTitle').textContent = '自由弹奏';
    freePlayStartedAt = performance.now();
    freePlayKeyCount = 0;
    freePlayNotes = new Set();
    freePlaySaved = false;
    const keyCountLabel = document.querySelector('#freePlayKeyCount');
    const uniqueCountLabel = document.querySelector('#freePlayUniqueCount');
    if (keyCountLabel) keyCountLabel.textContent = '0 次触键';
    if (uniqueCountLabel) uniqueCountLabel.textContent = '0 个音';
    document.querySelector('#rhythmPianoHome')?.classList.add('hidden');
    document.querySelector('#rhythmPianoStage')?.classList.add('hidden');
    document.querySelector('#rhythmPianoResult')?.classList.add('hidden');
    document.querySelector('#rhythmFreePlay')?.classList.remove('hidden');
    const noteLabel = document.querySelector('#freePlayNote');
    const lastLabel = document.querySelector('#freePlayLastNote');
    if (noteLabel) noteLabel.textContent = '—';
    if (lastLabel) lastLabel.textContent = '按下琴键开始';
    renderFreePlayKeyboard();
    setFreeTempo(freeTempo);
    syncPianoLandscapeState();
    const guideShown = showGuide && localStorage.getItem('pianopath-keyboard-guide-seen') !== '1';
    if (guideShown) openKeyboardGuide('freeplay');
    else $('#freePlayKeyboard').focus({ preventScroll: true });
    return guideShown;
  }

  function saveFreePlaySession() {
    if (freePlaySaved || !freePlayStartedAt) return;
    freePlaySaved = true;
    const durationSeconds = Math.max(1, Math.min(1800, Math.round((performance.now() - freePlayStartedAt) / 1000) || 1));
    const elapsedMinutes = Math.floor(durationSeconds / 60);
    if (!freePlayKeyCount) return;
    const uniqueNotes = freePlayNotes.size;
    const today = localDateKey(new Date());
    const reviewsBeforeFreePlay = JSON.stringify(state.reviews || {});
    state.history = [{
      id: `free-play-${Date.now()}`,
      type: 'freeplay',
      title: '自由弹电子琴',
      week: 0,
      date: today,
      minutes: elapsedMinutes,
      durationSeconds,
      rating: 3,
      ratingLabel: '自由弹',
      notes: `${freePlayKeyCount} 次触键 · ${uniqueNotes} 个不同音 · ${durationSeconds} 秒`,
      sightDone: 0,
      freePlayKeys: freePlayKeyCount,
      freePlayUniqueNotes: uniqueNotes,
      completedAt: new Date().toISOString()
    }, ...state.history].slice(0, 400);
    state.reviews = JSON.parse(reviewsBeforeFreePlay);
    APP.persist();
    APP.renderAll();
    updateProgressDisplay();
    APP.showToast('自由弹练习已记入学习记录。');
  }

  function closeFreePiano() {
    closeRhythmPiano();
    return false;
  }

  function stopFreePlay() {
    resetFreeInputs();
    $('#rhythmPianoTitle').textContent = '节奏钢琴';
    freePlayActive = false;
    freePlayStartedAt = 0;
    stopFreeMetronome();
  }

  function changeFreePlayOctave(delta) {
    const next = Math.max(FREE_PLAY_MIN_OFFSET, Math.min(FREE_PLAY_MAX_OFFSET, freePlayOctaveOffset + delta));
    if (next === freePlayOctaveOffset) return;
    resetFreeInputs();
    freePlayOctaveOffset = next;
    renderFreePlayKeyboard();
    const noteLabel = document.querySelector('#freePlayNote');
    const lastLabel = document.querySelector('#freePlayLastNote');
    if (noteLabel) noteLabel.textContent = '—';
    if (lastLabel) lastLabel.textContent = `音域 ${freePlayRangeLabel()}`;
  }

  function openRhythmPiano() {
    ensurePianoSamplesLoaded();
    stopRhythmPiano();
    stopFreePlay();
    document.querySelector('#rhythmFreePlay')?.classList.add('hidden');
    document.querySelector('#rhythmPianoHome')?.classList.remove('hidden');
    document.querySelector('#rhythmPianoStage')?.classList.add('hidden');
    document.querySelector('#rhythmPianoResult')?.classList.add('hidden');
    document.querySelector('#rhythmPianoModal')?.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    renderRhythmSongs();
  }

  function closeRhythmPiano() {
    closeKeyboardGuide();
    if (freePlayActive) saveFreePlaySession();
    stopRhythmPiano();
    stopFreePlay();
    pianoLandscapeRequested = false;
    document.querySelector('#rhythmPianoModal')?.classList.remove('piano-force-landscape');
    try { screen.orientation?.unlock?.(); } catch (error) {}
    if (pianoFullscreenOwned && document.fullscreenElement) document.exitFullscreen?.().catch?.(() => {});
    pianoFullscreenOwned = false;
    document.querySelector('#rhythmPianoModal')?.classList.add('hidden');
    document.body.style.overflow = '';
  }

  function stopRhythmPiano() {
    rhythmActive = false;
    rhythmPaused = false;
    clearInterval(rhythmTimer);
    clearInterval(rhythmCountdownTimer);
    clearTimeout(rhythmJudgementTimer);
    rhythmTimer = null;
    rhythmCountdownTimer = null;
    rhythmJudgementTimer = null;
    document.querySelectorAll('.rhythm-note').forEach((note) => note.remove());
    document.querySelectorAll('.rhythm-key.pressed').forEach((key) => key.classList.remove('pressed'));
    document.querySelector('#rhythmPauseLayer')?.classList.add('hidden');
    document.querySelector('#rhythmCountdown')?.classList.add('hidden');
    const pauseButton = document.querySelector('#rhythmPause');
    if (pauseButton) pauseButton.textContent = '暂停';
  }

  function startRhythmPiano(songId) {
    stopRhythmPiano();
    rhythmSong = RHYTHM_SONGS.find((song) => song.id === songId) || RHYTHM_SONGS[0];
    rhythmEvents = rhythmSong.notes.map(([beat, note, duration], index) => ({ beat, note, duration, index, hit: false, missed: false, element: null }));
    rhythmScore = 0;
    rhythmCombo = 0;
    rhythmMaxCombo = 0;
    rhythmHits = 0;
    rhythmMisses = 0;
    lastRhythmNoteDuration = 0;
    rhythmPaused = false;
    rhythmActive = false;
    rhythmPausedAt = 0;
    document.querySelector('#rhythmNowPlaying').textContent = rhythmSong.title;
    document.querySelector('#rhythmScore').textContent = '0';
    document.querySelector('#rhythmCombo').textContent = '0';
    document.querySelector('#rhythmAccuracy').textContent = '100%';
    document.querySelector('#rhythmJudgement').textContent = '';
    const keyboard = document.querySelector('#rhythmKeyboard');
    if (keyboard) keyboard.innerHTML = rhythmKeyboardMarkup();
    const keyHint = document.querySelector('#rhythmKeyHint');
    if (keyHint) keyHint.textContent = rhythmKeyboardInputHint();
    const lanes = document.querySelector('#rhythmLanes');
    if (!lanes) return;
    lanes.innerHTML = RHYTHM_WHITE_KEYS.map((key) => `<div class="rhythm-lane" data-lane="${key.note}"><span class="rhythm-lane-key">${key.name.replace(/\d/, '')}</span></div>`).join('');
    document.querySelector('#rhythmPianoHome')?.classList.add('hidden');
    document.querySelector('#rhythmPianoResult')?.classList.add('hidden');
    document.querySelector('#rhythmPianoStage')?.classList.remove('hidden');
    if (document.activeElement?.closest?.('#rhythmPianoStage button, #rhythmPianoHome button')) document.activeElement.blur();
    startRhythmCountdown();
  }

  function startRhythmCountdown() {
    let value = 3;
    const layer = document.querySelector('#rhythmCountdown');
    layer?.classList.remove('hidden');
    if (layer) layer.textContent = String(value);
    clearInterval(rhythmCountdownTimer);
    rhythmCountdownTimer = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      value -= 1;
      if (value > 0) {
        if (layer) layer.textContent = String(value);
        return;
      }
      clearInterval(rhythmCountdownTimer);
      rhythmCountdownTimer = null;
      layer?.classList.add('hidden');
      rhythmStartedAt = performance.now() + (RHYTHM_LEAD_BEATS / rhythmSong.bpm) * 60000;
      rhythmActive = true;
      beginRhythmClock();
    }, 650);
  }

  function currentRhythmBeat() {
    const now = rhythmPaused ? rhythmPausedAt : performance.now();
    return ((now - rhythmStartedAt) / 60000) * rhythmSong.bpm;
  }

  function beginRhythmClock() {
    clearInterval(rhythmTimer);
    rhythmTimer = setInterval(() => {
      if (!rhythmActive || rhythmPaused) return;
      const elapsedBeats = currentRhythmBeat();
      for (const event of rhythmEvents) {
        if (!event.element) {
          const lane = document.querySelector(`.rhythm-lane[data-lane="${event.note}"]`) || document.querySelector(`.rhythm-lane[data-lane="${event.note - 1}"]`) || document.querySelector(`.rhythm-lane[data-lane="${event.note + 1}"]`);
          if (!lane) continue;
          const note = document.createElement('span');
          const isSharp = RHYTHM_BLACK_KEYS.some((key) => key.note === event.note);
          note.className = `rhythm-note ${isSharp ? 'sharp' : ''}`;
          note.dataset.note = String(event.note);
          note.dataset.eventIndex = String(event.index);
          note.style.height = `${Math.min(48, 18 + event.duration * 15)}px`;
          lane.appendChild(note);
          event.element = note;
        }
        const hitLine = 88;
        const position = hitLine - ((event.beat - elapsedBeats) / RHYTHM_LEAD_BEATS) * hitLine;
        event.element.style.top = `${Math.max(-10, Math.min(100, position))}%`;
        if (!event.hit && !event.missed && elapsedBeats > event.beat + 0.32) {
          event.missed = true;
          rhythmMisses += 1;
          rhythmCombo = 0;
          event.element.classList.add('missed');
          updateRhythmHud('miss');
        }
      }
      if (elapsedBeats > rhythmEvents[rhythmEvents.length - 1].beat + 1.2) finishRhythmPiano();
    }, 36);
  }

  function updateRhythmHud(judgement = '') {
    document.querySelector('#rhythmScore').textContent = String(rhythmScore);
    document.querySelector('#rhythmCombo').textContent = String(rhythmCombo);
    const total = rhythmHits + rhythmMisses;
    document.querySelector('#rhythmAccuracy').textContent = `${total ? Math.round((rhythmHits / total) * 100) : 100}%`;
    if (judgement) {
      const label = document.querySelector('#rhythmJudgement');
      if (label) {
        label.textContent = judgement === 'perfect' ? 'PERFECT' : judgement === 'good' ? 'GOOD' : 'MISS';
        label.className = `rhythm-judgement ${judgement} show`;
        clearTimeout(rhythmJudgementTimer);
        rhythmJudgementTimer = setTimeout(() => label.classList.remove('show'), 480);
      }
    }
  }

  function pressRhythmKey(note, velocity = .68) {
    if (!rhythmActive || rhythmPaused) return;
    const key = [...RHYTHM_WHITE_KEYS, ...RHYTHM_BLACK_KEYS].find((candidate) => candidate.note === note);
    if (!key) return;
    const nowBeat = currentRhythmBeat();
    let target = null;
    let best = Infinity;
    for (const event of rhythmEvents) {
      if (event.hit || event.missed || event.note !== note) continue;
      const distance = Math.abs(event.beat - nowBeat);
      if (distance < best && distance <= 0.52) {
        best = distance;
        target = event;
      }
    }
    lastRhythmNoteDuration = Math.max(.12, Math.min(1.6, (target?.duration || .65) * 60 / rhythmSong.bpm));
    playTone(261.63 * Math.pow(2, (note - 60) / 12), lastRhythmNoteDuration, note, velocity);
    const keyElement = document.querySelector(`#rhythmKeyboard .rhythm-key[data-note="${note}"]`);
    keyElement?.classList.add('pressed');
    setTimeout(() => keyElement?.classList.remove('pressed'), 130);
    if (!target) {
      rhythmCombo = 0;
      updateRhythmHud('miss');
      return;
    }
    target.hit = true;
    rhythmHits += 1;
    rhythmCombo += 1;
    rhythmMaxCombo = Math.max(rhythmMaxCombo, rhythmCombo);
    const perfect = best <= 0.16;
    rhythmScore += perfect ? 100 : 65;
    rhythmScore += Math.min(50, rhythmCombo * 2);
    target.element?.classList.add('hit');
    updateRhythmHud(perfect ? 'perfect' : 'good');
  }

  function finishRhythmPiano() {
    if (!rhythmActive) return;
    rhythmActive = false;
    rhythmPaused = false;
    clearInterval(rhythmTimer);
    clearInterval(rhythmCountdownTimer);
    rhythmTimer = null;
    rhythmCountdownTimer = null;
    document.querySelector('#rhythmPauseLayer')?.classList.add('hidden');
    document.querySelector('#rhythmCountdown')?.classList.add('hidden');
    const pauseButton = document.querySelector('#rhythmPause');
    if (pauseButton) pauseButton.textContent = '暂停';
    const total = rhythmEvents.length;
    const accuracy = Math.round((rhythmHits / Math.max(1, total)) * 100);
    const xp = Math.max(5, Math.round(accuracy / 10));
    const stateKey = `rhythm-${rhythmSong.id}`;
    const old = state.playAlong?.[stateKey] || { attempts: 0, bestAccuracy: 0, bestStreak: 0, xp: 0 };
    state.playAlong = { ...(state.playAlong || {}), [stateKey]: { attempts: old.attempts + 1, bestAccuracy: Math.max(old.bestAccuracy, accuracy), bestStreak: Math.max(old.bestStreak, rhythmMaxCombo), lastAccuracy: accuracy, xp: Math.max(old.xp, xp), updatedAt: new Date().toISOString() } };
    const practiceMinutes = Math.max(1, Math.round((rhythmSong.durationSeconds || 60) / 60));
    state.history = [{ id: `rhythm-${Date.now()}`, type: 'playalong', title: `节奏钢琴：${rhythmSong.title}`, week: session?.week || 0, date: localDateKey(new Date()), minutes: practiceMinutes, rating: accuracy >= 85 ? 4 : accuracy >= 60 ? 3 : 2, ratingLabel: '节奏钢琴', notes: `${accuracy}% 准确率，最高连击 ${rhythmMaxCombo}`, sightDone: 0, completedAt: new Date().toISOString() }, ...state.history].slice(0, 400);
    APP.persist();
    APP.renderAll();
    updateProgressDisplay();
    document.querySelector('#rhythmPianoStage')?.classList.add('hidden');
    document.querySelector('#rhythmPianoResult')?.classList.remove('hidden');
    document.querySelector('#rhythmResultTitle').textContent = rhythmSong.title;
    document.querySelector('#rhythmResultScore').textContent = String(rhythmScore);
    document.querySelector('#rhythmResultCombo').textContent = String(rhythmMaxCombo);
    document.querySelector('#rhythmResultAccuracy').textContent = `${accuracy}%`;
    document.querySelector('#rhythmResultXp').textContent = `+${xp} XP`;
    document.querySelector('#rhythmResultMessage').textContent = accuracy >= 90 ? '节奏非常稳，再来一遍挑战全连。' : accuracy >= 65 ? '旋律已经成形，下一次把落点接得更稳。' : '先慢速看清每条音轨，再来一次。';
  }

  function handleRhythmKeydown(event) {
    const modal = document.querySelector('#rhythmPianoModal');
    if (!rhythmActive || !modal || modal.classList.contains('hidden')) return;
    if (document.querySelector('#keymapModal:not(.hidden)')) return;
    if (document.querySelector('#keyboardGuideModal:not(.hidden)')) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
    if (event.code === 'Space') {
      if (event.target.closest?.('#rhythmPianoModal button:focus-visible:not(.rhythm-key)')) return;
      event.preventDefault();
      toggleRhythmPause();
      return;
    }
    if (rhythmPaused) return;
    const keys = [...RHYTHM_WHITE_KEYS, ...RHYTHM_BLACK_KEYS];
    const key = event.key.toLowerCase();
    const target = keys.find((candidate) => candidate.code === event.code) || keys.find((candidate) => candidate.key.toLowerCase() === key);
    if (!target) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.target?.closest?.('button, a')) event.target.blur();
    pressRhythmKey(target.note, .7);
  }

  function handleFreePianoKeydown(event) {
    const modal = document.querySelector('#rhythmPianoModal');
    if (!freePlayActive || !modal || modal.classList.contains('hidden')) return;
    if (document.querySelector('#keymapModal:not(.hidden)')) return;
    if (document.querySelector('#keyboardGuideModal:not(.hidden)')) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === 'Space') {
      event.preventDefault();
      if (event.repeat) return;
      // While latched, Space changes the pedal without requiring a double tap.
      changePedal();
      pedalHeld = true;
      syncPedal();
      return;
    }
    if (event.code === 'Enter' && event.target.closest?.('#rhythmPianoModal button:focus-visible')) return;
    const id = event.code || event.key.toLowerCase();
    const target = freeKeyBindings.get(event.code) || freeKeyBindings.get(event.key.toLowerCase());
    if (!target) return;
    event.preventDefault();
    if (!event.repeat) playFreePianoNote(id, target.note, event.shiftKey ? .83 : .61);
  }

  function toggleRhythmPause() {
    if (!rhythmActive) return;
    rhythmPaused = !rhythmPaused;
    if (rhythmPaused) rhythmPausedAt = performance.now();
    else if (rhythmPausedAt) {
      rhythmStartedAt += performance.now() - rhythmPausedAt;
      rhythmPausedAt = 0;
    }
    document.querySelector('#rhythmPauseLayer')?.classList.toggle('hidden', !rhythmPaused);
    const pauseButton = document.querySelector('#rhythmPause');
    if (pauseButton) pauseButton.textContent = rhythmPaused ? '继续' : '暂停';
  }

  function bindRhythmPianoEvents() {
    document.querySelector('#startRhythmPianoHome')?.addEventListener('click', openRhythmPiano);
    document.querySelector('#homePianoShortcut').addEventListener('click', () => $('#startFreePianoHome').click());
    document.querySelector('#startFreePianoHome')?.addEventListener('click', () => {
      openRhythmPiano();
      openFreePiano();
    });
    document.querySelector('#closeRhythmPiano')?.addEventListener('click', closeRhythmPiano);
    document.querySelector('#startFreePiano')?.addEventListener('click', () => {
      openFreePiano();
    });
    document.querySelector('#freePlayBack')?.addEventListener('click', closeFreePiano);
    document.querySelector('#freePlayBackBottom')?.addEventListener('click', closeFreePiano);
    document.querySelector('#freePlayLandscape')?.addEventListener('click', enterPianoLandscape);
    bindFreePerformance();
    document.querySelector('#freeOctaveDown')?.addEventListener('click', () => changeFreePlayOctave(-1));
    document.querySelector('#freeOctaveUp')?.addEventListener('click', () => changeFreePlayOctave(1));
    document.querySelector('#freeTempoDown')?.addEventListener('click', () => setFreeTempo(freeTempo - 4));
    document.querySelector('#freeTempoUp')?.addEventListener('click', () => setFreeTempo(freeTempo + 4));
    document.querySelector('#freeMetronomeToggle')?.addEventListener('click', toggleFreeMetronome);
    document.querySelector('#rhythmHowTo')?.addEventListener('click', () => openKeyboardGuide('rhythm'));
    document.querySelector('#freePlayKeyboardGuide')?.addEventListener('click', () => openKeyboardGuide('freeplay'));
    document.querySelector('#keymapSettingsButton')?.addEventListener('click', openKeyboardMapEditor);
    document.querySelector('#closeKeymapModal')?.addEventListener('click', closeKeyboardMapEditor);
    document.querySelector('#keymapRows')?.addEventListener('click', (event) => {
      const button = event.target.closest('[data-keymap-note]');
      if (!button) return;
      keymapSelectedNote = Number(button.dataset.keymapNote);
      syncKeyboardMapEditor();
    });
    document.querySelector('#keymapReset')?.addEventListener('click', () => {
      if (freePlayActive) resetFreeInputs();
      setKeyboardAssignments(KEYMAP_DEFAULT_ASSIGNMENTS, true);
      keymapSelectedNote = null;
      refreshKeyboardMapViews();
      const status = document.querySelector('#keymapStatus');
      if (status) status.textContent = '已恢复默认键位。';
    });
    document.querySelector('#keymapModal')?.addEventListener('click', (event) => {
      if (event.target === event.currentTarget) closeKeyboardMapEditor();
    });
    document.addEventListener('keydown', handleKeyboardMapKeydown, true);
    document.querySelector('#closeKeyboardGuide')?.addEventListener('click', closeKeyboardGuide);
    document.querySelector('#keyboardGuideRows')?.addEventListener('click', (event) => {
      const button = event.target.closest('.keyboard-guide-key');
      if (!button) return;
      const key = guideKeyForEvent({ code: button.dataset.guideCode, key: '' });
      if (key) previewKeyboardGuideKey(Number(button.dataset.guideNote), key);
    });
    document.querySelector('#keyboardGuideComputerMap')?.addEventListener('click', (event) => {
      const button = event.target.closest('.keyboard-guide-computer-key');
      if (!button) return;
      const key = guideKeyForEvent({ code: button.dataset.computerCode, key: '' });
      if (key) previewKeyboardGuideKey(key.note, key);
    });
    document.addEventListener('keydown', handleKeyboardGuideKeydown);
    document.querySelector('#keyboardGuideStart')?.addEventListener('click', () => {
      closeKeyboardGuide();
    });
    document.addEventListener('keydown', handleFreePianoKeydown);
    document.querySelector('#rhythmKeyboard')?.addEventListener('pointerdown', (event) => {
      const key = event.target.closest('.rhythm-key');
      if (!key) return;
      event.preventDefault();
      pressRhythmKey(Number(key.dataset.note), pianoVelocityFromPointer(event));
    });
    document.querySelector('#rhythmPlayAgain')?.addEventListener('click', () => startRhythmPiano(rhythmSong?.id));
    document.querySelector('#rhythmChooseAnother')?.addEventListener('click', openRhythmPiano);
    document.querySelector('#rhythmPause')?.addEventListener('click', toggleRhythmPause);
    document.querySelector('#rhythmQuit')?.addEventListener('click', openRhythmPiano);
    document.querySelector('#rhythmFullscreen')?.addEventListener('click', async () => {
      try { await document.querySelector('#rhythmPianoCard')?.requestFullscreen?.(); } catch (error) {}
    });
    document.querySelectorAll('[data-open-keyboard-guide]').forEach((button) => button.addEventListener('click', () => openKeyboardGuide('rhythm')));
    document.querySelector('#keyboardGuideModal')?.addEventListener('click', (event) => {
      if (event.target === event.currentTarget) closeKeyboardGuide();
    });
    document.querySelectorAll('[data-rhythm-filter]').forEach((button) => {
      button.addEventListener('click', () => {
        rhythmDifficulty = button.dataset.rhythmFilter;
        renderRhythmSongs();
      });
    });
    document.addEventListener('keydown', handleRhythmKeydown);
    window.addEventListener('orientationchange', syncPianoLandscapeState);
    window.addEventListener('resize', syncPianoLandscapeState);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        if (rhythmActive && !rhythmPaused) toggleRhythmPause();
        resetFreeInputs();
        stopFreeMetronome();
        stopMetronome();
        if (playAlongDemoTimer != null) stopPlayAlongDemo();
      }
    });
    document.addEventListener('fullscreenchange', () => {
      if (!document.fullscreenElement) pianoFullscreenOwned = false;
    });
  }

  const PLAY_ALONG_LESSON_NOTES = {
    w1d1: { title: 'C 五指位 · 右手', cue: '按课程过关标准：C–D–E–F–G，每音 4 拍，第 4、5 指不塌掌', notes: [60, 62, 64, 65, 67] },
    w1d2: { title: 'C 五指位 · 左手', cue: '左手从低到高：C–D–E–F–G，声音平均，腕部保持平行', notes: [48, 50, 52, 53, 55] },
    w1d3: { title: '两只手第一次握手', cue: '先右手旋律，再左手 C–G；慢速合手时不抢拍', notes: [60, 62, 64, 65, 67, 65, 64, 62, 60, 55, 48] },
    w1d4: { title: '热十字面包 · 过关片段', cue: '完整、连续，错音也从下一拍接回', notes: [64, 62, 60, 62, 64, 64, 64, 62, 62, 62, 64, 65, 65] },
    w2d1: { title: '读谱地标 C–G–F', cue: '先认出地标，再落键；不逐音数线', notes: [60, 62, 64, 67, 65, 64, 62, 60] },
    w2d2: { title: '欢乐颂 · 级进与跳进', cue: '先看方向，后落键；同音不重复寻找', notes: [64, 64, 65, 67, 67, 65, 64, 62, 60] },
    w2d3: { title: '欢乐颂 · 左手只守第一拍', cue: '右手旋律保持流动，左手 C–G 低音稳定', notes: [64, 64, 65, 67, 67, 65, 64, 62, 60, 48, 55] },
    w2d4: { title: '欢乐颂 A 段 · 完整通过', cue: '连续弹完，错音后不回头', notes: [64, 64, 65, 67, 67, 65, 64, 62, 60, 60, 62, 64, 64] },
    w3d1: { title: 'C 大三和弦', cue: 'C–E–G 同时落下，三音整齐、不砸键', notes: [48, 52, 55, 60, 64, 67] },
    w3d2: { title: 'C–F–G 和弦路标', cue: '每个和弦 4 拍，换和弦不逐个找键', notes: [48, 52, 55, 53, 57, 60, 55, 59, 62] },
    w3d3: { title: '小星星 + 左手根音', cue: '旋律在前，左手根音退后一步', notes: [60, 60, 67, 67, 69, 69, 67, 65, 65, 64, 64, 62, 62, 60] },
    w3d4: { title: '伦敦桥 · I–V–I', cue: '能停下来再进入，不丢拍', notes: [67, 69, 67, 65, 64, 65, 67, 62, 64, 65, 67] },
    w4d1: { title: 'A 小调五指位', cue: '听见“家”落在 A，不在 C', notes: [57, 59, 60, 62, 64, 62, 60, 59, 57] },
    w4d2: { title: 'A 小调连奏', cue: '声音相连，手腕不压；每个连接都听清楚', notes: [64, 65, 67, 69, 71, 69, 67, 65, 64] },
    w4d3: { title: 'A 小调断奏', cue: '短、轻、有弹性，指尖离键但不抬腕', notes: [57, 59, 60, 62, 64, 62, 60, 59, 57] },
    w4d4: { title: '绿袖子 · 连断对比', cue: '前半连、后半断，轮廓要清楚', notes: [64, 67, 69, 67, 64, 62, 60, 62, 64, 64, 65, 67] },
    w5d1: { title: 'C 五指位八分音符', cue: '每拍两个音，均匀而不抢拍', notes: [60, 62, 64, 65, 67, 65, 64, 62, 60, 62, 64, 65] },
    w5d2: { title: '左手根音—五音', cue: '每两拍交替一次，右手保持 C 五指位', notes: [48, 55, 48, 55, 48, 55, 48, 55] },
    w5d3: { title: '划船歌 · 八分音符', cue: '把八分音符放进歌曲，根五伴奏不断', notes: [60, 60, 62, 64, 64, 62, 60, 60, 62, 64, 65, 67] },
    w5d4: { title: '划船歌 · 十六小节耐力', cue: '完整比加速重要，最后两小节不赶', notes: [60, 60, 62, 64, 64, 62, 60, 62, 64, 64, 65, 67, 67, 65, 64, 60] },
    w6d1: { title: '踏板换点 · C 和弦', cue: '每次换和弦先放后踩，听声音是否干净', notes: [48, 52, 55, 53, 57, 60, 55, 59, 62, 48, 52, 55] },
    w6d2: { title: '绿袖子 · 乐句方向', cue: '每 4 小节做一次起伏，句尾收住', notes: [64, 67, 69, 67, 64, 62, 60, 62, 64, 65, 67, 64] },
    w6d3: { title: '欢乐颂 · 弱起进入', cue: '先数 4 拍，再从弱起进入，不慌不赶', notes: [64, 64, 65, 67, 67, 65, 64, 62, 60, 60, 62, 64] },
    w6d4: { title: '绿袖子 · 踏板与乐句', cue: '换踏板 4–6 次，句尾不糊', notes: [64, 67, 69, 67, 64, 62, 60, 62, 64, 65, 67, 64, 62, 60] },
    w7d1: { title: 'C 大调一个八度', cue: '穿指不抬腕，每个音同样清楚', notes: [60, 62, 64, 65, 67, 69, 71, 72, 71, 69, 67, 65, 64, 62, 60] },
    w7d2: { title: 'G 大调音阶', cue: '不同起点不乱，F♯ 提前准备', notes: [55, 57, 59, 60, 62, 64, 66, 67, 66, 64, 62, 60, 59, 57, 55] },
    w7d3: { title: 'C 大三和弦转位', cue: '三种摆法都保持三音整齐', notes: [48, 52, 55, 52, 55, 60, 55, 60, 64, 60, 64, 67] },
    w7d4: { title: 'I–IV–V–I 最少移动', cue: '用最少移动完成进行，不逐个找键', notes: [48, 52, 55, 53, 57, 60, 55, 59, 62, 48, 52, 55] },
    w8d1: { title: '高声部方向', cue: '单独弹高声部，只关注句子方向', notes: [67, 69, 71, 72, 71, 69, 67, 65] },
    w8d2: { title: '低声部独立', cue: '低声部轻一档但不消失，换指不抢拍', notes: [48, 50, 52, 53, 55, 53, 52, 50] },
    w8d3: { title: '二声部合手', cue: '合手不退化成一个声部，能听清两条线', notes: [48, 67, 50, 69, 52, 71, 53, 72, 55, 71, 53, 69, 52, 67, 50, 65] },
    w8d4: { title: '二声部录音检查', cue: '用回放校准平衡，高声部清楚、低声部不断', notes: [48, 67, 50, 69, 52, 71, 53, 72, 55, 71, 53, 69, 52, 67] },
    w9d1: { title: 'C 大调琶音', cue: '穿指不卡顿，手腕带出小弧线', notes: [60, 64, 67, 72, 67, 64, 60] },
    w9d2: { title: '分解和弦流动', cue: '整句流动，不在每个音上加重音', notes: [60, 64, 67, 64, 60, 64, 67, 64] },
    w9d3: { title: 'C–Am–F–G 伴奏', cue: '让伴奏有进行感，低音线不断', notes: [48, 52, 55, 57, 60, 64, 53, 57, 60, 55, 59, 62] },
    w9d4: { title: 'C 大调小步舞曲 A 段', cue: '完整、稳定、可回放，琶音不抢旋律', notes: [60, 64, 67, 72, 71, 69, 67, 64, 65, 67, 69, 67] },
    w10d1: { title: '三档力度 · C 音阶', cue: 'p–mf–f，三档来自重量，不靠砸键', notes: [60, 62, 64, 65, 67, 65, 64, 62, 60] },
    w10d2: { title: '致爱丽丝 · 旋律突出', cue: '旋律清楚但不孤立，伴奏轻一档', notes: [72, 71, 72, 71, 72, 67, 69, 68, 64, 60] },
    w10d3: { title: '和声换踏板', cue: '每次和声变化先放后踩，60 BPM', notes: [48, 52, 55, 57, 60, 64, 53, 57, 60, 55, 59, 62] },
    w10d4: { title: '致爱丽丝 · 完整表达', cue: '三档力度清晰，旋律不被伴奏盖住', notes: [72, 71, 72, 71, 72, 67, 69, 68, 64, 60, 64, 67, 69] },
    w11d1: { title: '曲目单开场与收束', cue: '三首各完整 1 次，记录问题但不中断', notes: [60, 64, 67, 64, 60, 62, 64, 65, 67, 64, 60] },
    w11d2: { title: '任意小节恢复', cue: '随机起点直接进入，不从头来', notes: [65, 67, 69, 67, 64, 62, 60, 62, 64, 67, 72] },
    w11d3: { title: '演奏给一个人听', cue: '完整两首，不中断，错音后继续', notes: [60, 60, 67, 67, 69, 69, 67, 65, 65, 64, 64, 62, 62, 60] },
    w11d4: { title: '完整曲目单录制', cue: '逐首只录一次，留下可比较版本', notes: [64, 67, 69, 67, 64, 62, 60, 62, 64, 65, 67, 64] },
    w12d1: { title: '最后走台', cue: '只复习每首两个连接，不加新技术', notes: [64, 67, 69, 67, 64, 62, 60, 62] },
    w12d2: { title: '模拟演出', cue: '完整一次，不中途重来；把注意力放在表达', notes: [72, 71, 72, 71, 72, 67, 69, 68, 64, 60] },
    w12d3: { title: '正式录像', cue: '一次完成，不剪接；录前先呼吸', notes: [60, 64, 67, 72, 71, 69, 67, 64, 65, 67, 69, 67] },
    w12d4: { title: '下一阶段重点', cue: '从录音中选一个技术、一个曲目、一个视奏目标', notes: [60, 62, 64, 65, 67, 69, 71, 72] }
  };

  function bindStudioKeys() {
    const keys = $('#studioKeys');
    const panel = $('.home-start');
    let reset;
    let whites = 0;
    for (let midi = 48; midi <= 84; midi++) {
      const pitch = playAlongPitchForMidi(midi);
      const key = document.createElement('button');
      key.type = 'button';
      key.className = pitch.black ? 'ebony' : 'ivory';
      key.setAttribute('aria-label', pitch.name);
      key.dataset.pitch = pitch.name;
      if (pitch.black) key.style.setProperty('--boundary', whites);
      else whites++;
      if (pitch.pc === 0) key.textContent = pitch.name;
      const sound = () => {
        playTone(440 * 2 ** ((midi - 69) / 12), .8, midi);
        document.dispatchEvent(new CustomEvent('piano:note', {detail:(midi-48)/36}));
        $('#studioPitch').textContent = pitch.name;
        key.classList.add('sounding');
        panel.style.setProperty('--tone', ((midi - 48) / 36 * 85 + 8) + '%');
        panel.classList.add('resonating');
        clearTimeout(reset);
        reset = setTimeout(() => {
          $('#studioPitch').textContent = '点按琴键试听';
          panel.classList.remove('resonating');
        }, 1200);
        setTimeout(() => key.classList.remove('sounding'), 280);
      };
      key.addEventListener('pointerdown', event => {
        if (event.button === 0) sound();
      });
      key.addEventListener('click', event => { if (event.detail === 0) sound(); });
      keys.append(key);
    }
  }

  function playAlongNotesForLesson() {
    const baseId = String(playAlongLesson?.scoreId || playAlongLesson?.id || 'w1d1').replace(/-p\d+$/, '');
    const config = PLAY_ALONG_LESSON_NOTES[baseId] || PLAY_ALONG_LESSON_NOTES.w1d1;
    return { ...config, id: `lesson-${baseId}`, notes: config.notes.slice() };
  }

  function playAlongPitchForMidi(midi) {
    const pc = ((Number(midi) % 12) + 12) % 12;
    return {
      midi: Number(midi),
      pc,
      name: `${RHYTHM_NOTE_NAMES[pc]}${Math.floor(Number(midi) / 12) - 1}`,
      black: [1, 3, 6, 8, 10].includes(pc),
      input: (RHYTHM_WHITE_KEYS.concat(RHYTHM_BLACK_KEYS).find((key) => key.note === Number(midi)) || {}).key || ''
    };
  }

  function playAlongKeyMarkup() {
    const keys = rhythmKeysForOffset(0);
    const markup = (key) => {
      const pitch = playAlongPitchForMidi(key.note);
      return `<button type="button" class="playalong-key ${pitch.black ? 'black' : 'white'}" data-playalong-midi="${pitch.midi}" data-playalong-pc="${pitch.pc}" aria-label="${pitch.name}，键盘 ${computerKeyLabel(key.key, key.code)}"><span>${pitch.name}</span><small>${computerKeyLabel(key.key, key.code)}</small></button>`;
    };
    const white = keys.white.map(markup).join('');
    const black = keys.black.map((key) => {
      const geometry = blackKeyGeometry(key.note, keys.white);
      return markup({ ...key, black: true }).replace('class="playalong-key black"', `class="playalong-key black" style="left:${geometry.left}%;width:${geometry.width}%"`);
    }).join('');
    return white + black;
  }

  function playAlongKeyForMidi(midi) {
    return document.querySelector(`.playalong-key[data-playalong-midi="${midi}"]`);
  }

  function renderPlayAlongSequence() {
    const sequence = document.querySelector('#playAlongSequence');
    if (!sequence) return;
    sequence.innerHTML = playAlongSequence.map((midi, index) => {
      const pitch = playAlongPitchForMidi(midi);
      const className = index < playAlongIndex ? 'done' : index === playAlongIndex ? 'current' : '';
      return `<span class="playalong-note ${className}">${escapeUi(pitch.name)}</span>`;
    }).join('');
  }

  function updatePlayAlongStats() {
    const total = playAlongSequence.length || 1;
    const accuracy = playAlongCorrect + playAlongMistakes > 0 ? Math.round((playAlongCorrect / (playAlongCorrect + playAlongMistakes)) * 100) : 100;
    const progress = Math.min(total, playAlongIndex + (playAlongActive ? 1 : 0));
    const progressEl = document.querySelector('#playAlongProgress');
    const accuracyEl = document.querySelector('#playAlongAccuracy');
    const streakEl = document.querySelector('#playAlongStreak');
    if (progressEl) progressEl.textContent = `${Math.min(total, Math.max(1, progress || 1))} / ${total}`;
    if (accuracyEl) accuracyEl.textContent = `${accuracy}%`;
    if (streakEl) streakEl.textContent = String(playAlongStreak);
    renderPlayAlongSequence();
  }

  function currentPlayAlongNote() {
    return playAlongPitchForMidi(playAlongSequence[playAlongIndex] ?? playAlongSequence[0] ?? 60);
  }

  function showPlayAlongTarget() {
    const target = document.querySelector('#playAlongTarget');
    if (!target) return;
    const pitch = currentPlayAlongNote();
    target.replaceChildren(document.createTextNode(pitch.name));
    target.dataset.pc = String(pitch.pc);
    target.dataset.midi = String(pitch.midi);
    target.className = `playalong-target ${pitch.black ? 'sharp' : ''}`;
    document.querySelectorAll('.playalong-key').forEach((key) => key.classList.toggle('target', Number(key.dataset.playalongMidi) === pitch.midi));
    updatePlayAlongStats();
  }

  let playAlongDemoTimer = null;
  const playAlongDemoVoices = [];

  function stopPlayAlongDemo(finished = false) {
    clearTimeout(playAlongDemoTimer);
    playAlongDemoTimer = null;
    for (const voice of playAlongDemoVoices) voice?.release(.025);
    playAlongDemoVoices.length = 0;
    $('#playAlongListen').disabled = false;
    $('#playAlongListenStatus').textContent = finished ? '示范结束，按你的速度开始。' : '示范会逐个播放这组音符';
  }

  function listenPlayAlongPattern() {
    const status = document.querySelector('#playAlongListenStatus');
    const button = document.querySelector('#playAlongListen');
    if (!button || button.disabled) return;
    stopMetronome();
    button.disabled = true;
    if (status) status.textContent = '正在播放示范…';
    let index = 0;
    let nextTime = performance.now();
    const playNext = () => {
      if (index >= playAlongSequence.length) return stopPlayAlongDemo(true);
      const midi = playAlongSequence[index++];
      // Keep a steady pulse, but never rush through notes after a long stall.
      if (performance.now() - nextTime > 50) nextTime = performance.now();
      playAlongDemoVoices.push(playTone(440 * 2 ** ((midi - 69) / 12), .32, midi, .61));
      nextTime += 420;
      playAlongDemoTimer = setTimeout(playNext, nextTime - performance.now());
    };
    playNext();
  }

  const scoreIds = Object.keys(PLAY_ALONG_LESSON_NOTES);
  const featuredScores = { w2d2:'欢乐颂', w3d3:'小星星', w4d4:'绿袖子', w10d2:'致爱丽丝' };
  const practiceOrder = [...Object.keys(featuredScores), ...scoreIds.filter(id => !(id in featuredScores))];
  let lastScore = '';
  let coachReason = '';

  function chooseMethod(tries, distance) {
    const features = [tries,distance];
    let node = window.PIANO_COACH;
    while (Array.isArray(node)) node = node[features[node[0]] <= node[1] ? 2 : 3];
    return node;
  }

  function suggestedScore() {
    const played = Object.entries(state.playAlong || {}).filter(([id]) => scoreIds.includes(id.replace(/-p\d+$/, '')))
      .sort((a,b) => String(b[1].updatedAt).localeCompare(String(a[1].updatedAt)));
    if (!played.length) {
      coachReason = '从《欢乐颂》的九个音开始。先听哪两个音相同，重复音不用换键。';
      return 'w2d2';
    }
    const [key, result] = played[0];
    const id = key.replace(/-p\d+$/, '');
    const retry = result.lastAccuracy < 90;
    coachReason = `上次「${PLAY_ALONG_LESSON_NOTES[id].title}」音高准确率 ${result.lastAccuracy}%。` +
      (retry ? '建议放慢速度再练一遍。' : '这次试试下一段。');
    return retry ? id : nextScore(id);
  }

  function nextScore(id) {
    const current = practiceOrder.indexOf(id);
    const notes = PLAY_ALONG_LESSON_NOTES[id].notes.join(',');
    for (let step = 1; step < practiceOrder.length; step++) {
      const candidate = practiceOrder[(current + step) % practiceOrder.length];
      if (PLAY_ALONG_LESSON_NOTES[candidate].notes.join(',') !== notes) return candidate;
    }
    return id;
  }

  function bindScores() {
    const picker = $('#scoreSelect');
    for (const id of scoreIds) {
      const score = PLAY_ALONG_LESSON_NOTES[id];
      const [week,day] = id.slice(1).split('d');
      if (day === '1') {
        const group = document.createElement('optgroup');
        group.label = '音高片段组 ' + week;
        picker.append(group);
      }
      picker.lastChild.append(new Option(`${week}.${day}　${score.title} · ${score.notes.length} 音`, id));
    }
    picker.addEventListener('change', () => openPlayAlong(null,picker.value));
    $('#coachEntry')?.addEventListener('click', () => openPlayAlong(null,null,true));
    $('#allScores').addEventListener('click', () => openPlayAlong());
    $('#scoreChange').addEventListener('click', () => openPlayAlong());
    $('#scoreNext').addEventListener('click', () => {
      openPlayAlong(null, liteTrial ? 'w2d2' : nextScore(lastScore));
      picker.focus();
    });
    for (const [id,title] of Object.entries(featuredScores)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.score = id;
      button.innerHTML = `<span aria-hidden="true">♪</span><strong>${title}</strong><small>${PLAY_ALONG_LESSON_NOTES[id].notes.length} 音</small><b aria-hidden="true">↗</b>`;
      button.addEventListener('click', () => openPlayAlong(null,id));
      $('#featuredScores').append(button);
    }
  }

  function openPlayAlong(event, selectedId, coach = false) {
    playAlongActive = false;
    stopPlayAlongDemo();
    liteTrial = event?.currentTarget?.id === 'liteTrial';
    const inLesson = !$('#lessonModal').classList.contains('hidden');
    // Auxiliary pitch games are no longer attributed to a real-piano course.
    playAlongLesson = liteTrial ? null : {id:'pitch-w1d1',scoreId:'w1d1',week:0};
    const canPick = !liteTrial && !inLesson;
    const id = selectedId || (coach ? suggestedScore() : lastScore || 'w1d1');
    if (canPick && scoreIds.includes(id)) {
      playAlongLesson = {id:'pitch-'+id,scoreId:id,week:0};
      lastScore = id;
    }
    playAlongPattern = playAlongNotesForLesson();
    $('#scorePicker').classList.toggle('hidden', !canPick);
    $('#scoreSelect').value = playAlongPattern.id.slice(7);
    $('#scorePreview').textContent = playAlongPattern.notes.map(n => playAlongPitchForMidi(n).name).join('  ·  ');
    $('#coachIntro').hidden = !coach;
    $('#coachIntro').textContent = coachReason;
    $('#playAlongCard').scrollTop = 0;
    $('#scoreNext').hidden = inLesson;
    $('#scoreNext').textContent = liteTrial ? '试试欢乐颂' : '下一段';
    $('#scoreChange').hidden = !canPick;
    $('#coachMode').textContent = '本地音高练习';
    $('#playAlongTitle').textContent = coach ? '按上次记录推荐片段' : canPick ? '选曲跟弹' : '跟着亮起的音弹';
    $('#playAlongReturn').textContent = liteTrial ? '设置计划' : inLesson ? '回到课程' : '回到首页';
    $('#playAlongSubtitle').textContent = '先听示范，再按亮键逐音弹。这里只检查音高，结束后按错音记录提供重复练习建议；不判断节奏、手型或真实钢琴演奏。';
    playAlongSequence = [...playAlongPattern.notes];
    preloadPianoRange(playAlongSequence, [11, 13]);
    playAlongIndex = 0;
    playAlongCorrect = 0;
    playAlongMistakes = 0;
    playAlongStreak = 0;
    playAlongBestStreak = 0;
    playAlongActive = false;
    const keyboard = document.querySelector('#playAlongKeyboard');
    if (keyboard) keyboard.innerHTML = playAlongKeyMarkup();
    const title = document.querySelector('#playAlongPatternTitle');
    const cue = document.querySelector('#playAlongPatternCue');
    const input = document.querySelector('#playAlongInputNote');
    if (title) title.textContent = playAlongPattern.title;
    if (cue) cue.textContent = canPick ? playAlongPattern.notes.length + ' 个音 · 按自己的速度，弹错可以重试' : playAlongPattern.cue;
    if (input) input.textContent = keyboardInputHint() + '；也可直接点琴键。';
    document.querySelector('#playAlongReady')?.classList.remove('hidden');
    document.querySelector('#playAlongPractice')?.classList.add('hidden');
    document.querySelector('#playAlongResult')?.classList.add('hidden');
    document.querySelector('#playAlongModal')?.classList.remove('hidden');
    if (liteTrial) startPlayAlong();
    document.body.style.overflow = 'hidden';
  }

  function closePlayAlong() {
    if (liteTrial) {
      liteTrial = false;
      $('#onboardingModal').classList.remove('hidden');
    }
    stopPlayAlongDemo();
    playAlongActive = false;
    document.querySelector('#playAlongModal')?.classList.add('hidden');
    const lessonOpen = document.querySelector('#lessonModal') && !document.querySelector('#lessonModal').classList.contains('hidden');
    document.body.style.overflow = lessonOpen || !$('#onboardingModal').classList.contains('hidden') ? 'hidden' : '';
  }

  function startPlayAlong(event) {
    liteErrors = [];
    liteDrill = event?.currentTarget?.id === 'liteDrill';
    playAlongSequence = liteDrill ? liteFragment.slice() : playAlongPattern.notes.slice();
    $('#scorePicker').classList.add('hidden');
    $('#playAlongCard').scrollTop = 0;
    $('#playAlongTitle').textContent = liteDrill ? '慢练难点' : playAlongPattern.title;
    stopPlayAlongDemo();
    playAlongIndex = 0;
    playAlongCorrect = 0;
    playAlongMistakes = 0;
    playAlongStreak = 0;
    playAlongBestStreak = 0;
    playAlongActive = true;
    document.querySelector('#playAlongReady')?.classList.add('hidden');
    document.querySelector('#playAlongPractice')?.classList.remove('hidden');
    document.querySelector('#playAlongResult')?.classList.add('hidden');
    document.querySelector('#playAlongFeedback').textContent = '慢一点，弹准比弹快重要。';
    showPlayAlongTarget();
  }

  function replayPlayAlongTarget() {
    const midi = currentPlayAlongNote().midi;
    playTone(261.63 * Math.pow(2, (midi - 60) / 12), .35, midi);
  }

  function answerPlayAlong(midi, velocity = .61) {
    if (!playAlongActive) return;
    if (playAlongDemoTimer !== null) stopPlayAlongDemo();
    const expected = currentPlayAlongNote().midi;
    if (Number(midi) === expected) {
      playTone(440 * 2 ** ((midi - 69) / 12), .32, midi, velocity);
      playAlongCorrect += 1;
      playAlongStreak += 1;
      playAlongBestStreak = Math.max(playAlongBestStreak, playAlongStreak);
      document.querySelector('#playAlongFeedback').textContent = playAlongStreak >= 5 ? `连对 ${playAlongStreak} 音，继续保持。` : '对了，保持这个动作。';
      const key = playAlongKeyForMidi(midi);
      key?.classList.add('hit');
      setTimeout(() => key?.classList.remove('hit'), 220);
      playAlongIndex += 1;
      if (playAlongIndex >= playAlongSequence.length) {
        finishPlayAlong();
        return;
      }
      showPlayAlongTarget();
      return;
    }
    liteErrors[playAlongIndex] = { note: midi, count: (liteErrors[playAlongIndex]?.count || 0) + 1 };
    playAlongMistakes += 1;
    playAlongStreak = 0;
    const targetName = currentPlayAlongNote().name;
    document.querySelector('#playAlongFeedback').textContent = `还差一步：目标音是 ${targetName}。听一遍，再来。`;
    const key = playAlongKeyForMidi(midi);
    key?.classList.add('miss');
    setTimeout(() => key?.classList.remove('miss'), 260);
    updatePlayAlongStats();
    replayPlayAlongTarget();
  }

  function liteFocusIndex() {
    return liteErrors.reduce((best, entry, index) =>
      entry.count > (liteErrors[best]?.count || 0) ? index : best, -1);
  }

  function renderLiteCoach() {
    const index = liteFocusIndex();
    const error = liteErrors[index];
    const name = midi => playAlongPitchForMidi(midi).name;
    const start = Math.max(0, Math.min(index - 1, playAlongSequence.length - 3));
    liteFragment = playAlongSequence.slice(start, start + 3);
    $('#liteFocus').textContent = error
      ? `第${index + 1}音 · ${name(playAlongSequence[index])} 重试了 ${error.count} 次`
      : '每个音都一次弹对了';
    $('#liteTip').textContent = liteDrill ? '回到完整片段，看看能不能一遍弹准。' : '下一轮先念音名再落键，试着少看一次提示。';
    const method = chooseMethod(error?.count || 0, error ? Math.abs(error.note - playAlongSequence[index]) : 0);
    $('#methodLabel').textContent = '错音练习 · ' + method + '练习';
    if (error) {
      const target = playAlongSequence[index];
      const drill = {
        '定位': `从 ${name(error.note)} 往${target > error.note ? '右' : '左'}数 ${Math.abs(target-error.note)} 个半音到 ${name(target)}，黑白键都算，不数起点。`,
        '拆分': `单独找到并弹准 ${name(target)} 三次，再接回前后音。`,
        '预读': '落键前先看下一个音，念出音名再弹。'
      };
      $('#liteTip').textContent = `最后误按了 ${name(error.note)}。${drill[method]}慢弹 ${liteFragment.map(name).join(' → ')} 两遍。`;
    }
    $('#liteDrill').classList.toggle('hidden', !error);
    $('#playAlongRetry').textContent = liteDrill ? '回到完整片段' : '再练一次';
    $('#playAlongCard').scrollTop = 0;
    $('#playAlongTitle').textContent = '音高练习复盘';
  }

  function finishPlayAlong() {
    playAlongActive = false;
    const total = playAlongSequence.length;
    const accuracy = Math.round((playAlongCorrect / Math.max(1, playAlongCorrect + playAlongMistakes)) * 100);
    const stars = accuracy >= 92 ? 3 : accuracy >= 75 ? 2 : 1;
    const xp = stars === 3 ? 15 : stars === 2 ? 10 : 5;
    if (!liteDrill && !liteTrial) savePlayAlong(total, accuracy, xp, stars);
    renderLiteCoach();
    showPlayAlongResult(stars, accuracy, liteDrill || liteTrial ? 0 : xp);
  }

  function savePlayAlong(total, accuracy, xp, stars) {
    recordPitchPractice(playAlongLesson || session, playAlongPattern.title, total, accuracy, xp, stars, playAlongBestStreak);
  }

  function recordPitchPractice(lesson, title, total, accuracy, xp, stars, streak, minutes = 2) {
    const key = lesson?.id || 'free-play';
    const old = state.playAlong?.[key] || { attempts: 0, bestAccuracy: 0, bestStreak: 0, xp: 0 };
    state.playAlong = {
      ...(state.playAlong || {}),
      [key]: {
        attempts: old.attempts + 1,
        bestAccuracy: Math.max(old.bestAccuracy, accuracy),
        bestStreak: Math.max(old.bestStreak, streak),
        lastAccuracy: accuracy,
        xp: Math.max(old.xp, xp),
        updatedAt: new Date().toISOString()
      }
    };
    const today = localDateKey(new Date());
    state.history = [{
      id: `playalong-${Date.now()}`,
      type: 'playalong',
      title: `跟弹练习：${title}`,
      week: lesson?.week || 0,
      date: today,
      minutes,
      rating: stars,
      ratingLabel: '跟弹',
      notes: `共 ${total} 音，音高准确率 ${accuracy}%，连对 ${streak}`,
      sightDone: 0,
      completedAt: new Date().toISOString()
    }, ...state.history].slice(0, 400);
    APP.persist();
    APP.renderAll();
    updateProgressDisplay();
  }

  function showPlayAlongResult(stars, accuracy, xp) {
    document.querySelector('#playAlongPractice')?.classList.add('hidden');
    document.querySelector('#playAlongResult')?.classList.remove('hidden');
    document.querySelector('#playAlongStars').textContent = '★ '.repeat(stars) + '☆ '.repeat(3 - stars);
    document.querySelector('#playAlongResultAccuracy').textContent = `${accuracy}%`;
    document.querySelector('#playAlongCorrect').textContent = String(playAlongCorrect);
    document.querySelector('#playAlongMistakes').textContent = String(playAlongMistakes);
    document.querySelector('#playAlongXp').textContent = `+${xp} XP`;
    document.querySelector('#playAlongResultMessage').textContent = '本轮音高准确率 · 课程过关还需核对动作与节拍';
  }

  function handlePlayAlongKeydown(event) {
    if (!playAlongActive || !document.querySelector('#playAlongModal') || document.querySelector('#playAlongModal').classList.contains('hidden')) return;
    if (document.querySelector('#keymapModal:not(.hidden)')) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const keys = rhythmKeysForOffset(0);
    const target = [...keys.white, ...keys.black].find((key) => key.code === event.code);
    if (!target) return;
    event.preventDefault();
    if (!event.repeat) answerPlayAlong(target.note, event.shiftKey ? .83 : .61);
  }

  function createMetronome(onError, onBeat) {
    const clicks = new Set();
    let audio, timer, flash;
    let interval = 0, step = 0, nextTime = 0, generation = 0;

    function schedule() {
      const now = audio.currentTime;
      // Skip stale beats after a stall. The lookahead is shorter than the fastest beat.
      if (nextTime < now) {
        const missed = Math.ceil((now - nextTime) / interval);
        nextTime += missed * interval;
        step += missed;
      }
      if (nextTime >= now + .12) return;
      const beat = step % 4;
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.frequency.setValueAtTime(beat === 0 ? 1050 : 760, nextTime);
      gain.gain.setValueAtTime(beat === 0 ? .055 : .032, nextTime);
      gain.gain.exponentialRampToValueAtTime(.001, nextTime + .045);
      osc.connect(gain).connect(audio.destination);
      clicks.add(osc);
      osc.onended = () => clicks.delete(osc);
      osc.start(nextTime);
      osc.stop(nextTime + .05);
      if (onBeat) flash = setTimeout(() => onBeat(beat), (nextTime - now) * 1000);
      nextTime += interval;
      step += 1;
    }

    async function play(bpm) {
      const seconds = 60 / bpm;
      if (interval) {
        // Preserve the remaining fraction of the beat and any already queued click.
        if (timer != null) {
          const remaining = Math.min(1, Math.max(0, (nextTime - audio.currentTime) / interval));
          nextTime += remaining * (seconds - interval);
        }
        interval = seconds;
        return;
      }
      interval = seconds;
      const token = generation;
      try {
        audio = getPianoAudioContext();
        await audio.resume();
        if (token !== generation) return;
        nextTime = audio.currentTime + .08;
        schedule();
        timer = setInterval(schedule, 25);
      } catch (error) {
        if (token !== generation) return;
        onError();
        APP.showToast('当前浏览器无法播放节拍器，请检查声音权限。');
      }
    }

    function stop() {
      generation += 1;
      clearInterval(timer);
      clearTimeout(flash);
      timer = null;
      for (const click of clicks) click.stop();
      clicks.clear();
      interval = step = 0;
    }

    return { play, stop, get active() { return interval > 0; }, get beat() { return step % 4; } };
  }

  function stopMetronome() {
    lessonMetronome.stop();
    metronomeIndex = 0;
    const button = $('#metronomeToggle');
    button.classList.remove('active');
    button.setAttribute('aria-pressed', 'false');
    button.setAttribute('aria-label', '开启节拍器');
    $('#metronomeLabel').textContent = '节拍';
  }

  function cycleMetronome() {
    metronomeIndex = (metronomeIndex + 1) % metronomeBpms.length;
    const bpm = metronomeBpms[metronomeIndex];
    if (!bpm) return stopMetronome();
    const button = $('#metronomeToggle');
    button.classList.add('active');
    button.setAttribute('aria-pressed', 'true');
    button.setAttribute('aria-label', `节拍器，每分钟 ${bpm} 拍，点击切换速度`);
    $('#metronomeLabel').textContent = String(bpm);
    lessonMetronome.play(bpm);
  }

  let pendingConfirmation = null;

  function confirmAction({ title, body, confirmLabel = '确认', onConfirm }) {
    const modal = document.querySelector('#confirmActionModal');
    if (!modal || typeof onConfirm !== 'function') return;
    pendingConfirmation = { onConfirm };
    document.querySelector('#confirmActionTitle').textContent = title;
    document.querySelector('#confirmActionBody').textContent = body;
    document.querySelector('#confirmActionButton').textContent = confirmLabel;
    modal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    syncModalFocus();
  }

  function closeConfirmAction() {
    pendingConfirmation = null;
    document.querySelector('#confirmActionModal')?.classList.add('hidden');
    document.body.style.overflow = (() => { const visible = document.querySelectorAll('.modal-backdrop:not(.hidden)'); return visible.length ? 'hidden' : ''; })();
    syncModalFocus();
  }

  async function runConfirmedAction() {
    const action = pendingConfirmation;
    if (!action) return;
    pendingConfirmation = null;
    const button = document.querySelector('#confirmActionButton');
    if (button) button.disabled = true;
    try {
      const shouldClose = await action.onConfirm();
      if (shouldClose !== false) closeConfirmAction();
    } catch (error) {
      APP.showToast('操作失败，请稍后再试。');
    } finally {
      if (button) button.disabled = false;
    }
  }
  const modalFocusState = { lastTrigger: null, currentModal: null };

  function isElementVisible(element) {
    if (!element || element.disabled || element.getAttribute('aria-hidden') === 'true') return false;
    if (element.closest('.hidden')) return false;
    const style = window.getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden';
  }

  function modalFocusables(modal) {
    return Array.from(modal.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'))
      .filter(isElementVisible);
  }

  function activateModalFocus(modal) {
    if (!modal || !modal.matches('.modal-backdrop')) return;
    if (modalFocusState.currentModal !== modal) {
      const active = document.activeElement;
      if (active && active !== document.body && !active.closest('.modal-backdrop')) modalFocusState.lastTrigger = active;
      modalFocusState.currentModal = modal;
      modal.setAttribute('aria-hidden', 'false');
    }
    window.requestAnimationFrame(() => {
      if (!modal || modal.classList.contains('hidden')) return;
      const autofocus = modal.querySelector('[data-autofocus]');
      const fallback = modal.querySelector('.modal-close, button, input, select, textarea, a[href]');
      const preferred = isElementVisible(autofocus) ? autofocus : fallback;
      const first = isElementVisible(preferred) ? preferred : modalFocusables(modal)[0];
      first?.focus({ preventScroll: true });
    });
  }

  function releaseModalFocus(modal) {
    if (!modal) return;
    if (modalFocusState.currentModal === modal) {
      modalFocusState.currentModal = null;
      modal.setAttribute('aria-hidden', 'true');
      const trigger = modalFocusState.lastTrigger;
      modalFocusState.lastTrigger = null;
      if (trigger && document.contains(trigger) && isElementVisible(trigger)) {
        window.requestAnimationFrame(() => trigger.focus({ preventScroll: true }));
      }
    }
  }

  function syncModalFocus() {
    const visible = $$('.modal-backdrop').filter((modal) => !modal.classList.contains('hidden'));
    visible.forEach((modal) => modal.setAttribute('aria-hidden', 'false'));
    const target = visible[visible.length - 1] || null;
    const shell = document.querySelector('#appShell');
    if (shell) shell.inert = Boolean(target);
    if (target && target !== modalFocusState.currentModal) activateModalFocus(target);
    else if (!target && modalFocusState.currentModal) releaseModalFocus(modalFocusState.currentModal);
  }

  function trapModalTab(event) {
    if (event.key !== 'Tab') return;
    const modal = modalFocusState.currentModal;
    if (!modal || modal.classList.contains('hidden')) return;
    const focusables = modalFocusables(modal);
    if (!focusables.length) {
      event.preventDefault();
      modal.focus({ preventScroll: true });
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function bindEvents() {
    document.addEventListener('click', (event) => {
      const nav = event.target.closest('[data-nav]');
      if (nav) {
        event.preventDefault();
        APP.updateNav(nav.dataset.nav);
        return;
      }
      const sessionButton = event.target.closest('[data-session]');
      if (sessionButton) {
        if(APP.prologueRequired()){openPrologue();return;}
        if (sessionButton.getAttribute('aria-disabled') === 'true' || sessionButton.classList.contains('locked')) {
          APP.showToast('先完成前一课，下一课就会解锁。');
          return;
        }
        openSession(sessionButton.dataset.session);
        return;
      }
      const phase = event.target.closest('[data-phase]');
      if (phase) {
        $$('.phase-tab').forEach((item) => item.classList.toggle('active', item === phase));
        const value = phase.dataset.phase;
        const rows = $$('.week-row');
        rows.forEach((row, index) => {
          const week = DATA.weeks[index];
          row.style.display = value === '全部' || week.phase === value ? '' : 'none';
        });
        return;
      }
      const topic = event.target.closest('[data-topic]');
      if (topic) {
        $$('.filter-chip').forEach((item) => item.classList.toggle('active', item === topic));
        APP.renderLibrary(topic.dataset.topic);
        return;
      }
      const video = event.target.closest('[data-video]');
      if (video) {
        event.preventDefault();
        openVideo(video.dataset.video);
        return;
      }
      const repertoireOpen = event.target.closest('[data-repertoire-open]');
      if (repertoireOpen) {
        event.preventDefault();
        openRepertoirePiece(repertoireOpen.dataset.repertoireOpen);
        return;
      }
      const repertoireFilterButton = event.target.closest('[data-repertoire-filter]');
      if (repertoireFilterButton) {
        APP.renderRepertoire(repertoireFilterButton.dataset.repertoireFilter);
        return;
      }
      const stagePracticeButton = event.target.closest('[data-stage-practice]');
      if (stagePracticeButton) {
        APP.startStagePractice(stagePracticeButton.dataset.stagePractice);
        return;
      }
    });

    $('#openPrologue').addEventListener('click',openPrologue);
    $('#closePrologue').addEventListener('click',closePrologue);
    $('#prologueNext').addEventListener('click',advancePrologue);
    $('#startToday').addEventListener('click', () => {
      if(APP.prologueRequired()){openPrologue();return;}
      const pending = state.activeSession;
      if (pending?.session) openSession(pending.session);
      else openSession(APP.currentSessionData().id);
    });
    $('#challengeNav')?.addEventListener('click',()=>APP.updateNav('today'));
    $('#jumpCurrent')?.addEventListener('click',()=>{
      const node=$('#challengeMap .challenge-level.current')||$$('#challengeMap .challenge-level.complete').at(-1);
      if(!node){$('#openPrologue').scrollIntoView({block:'center',behavior:'smooth'});$('#openPrologue').focus();return;}
      const parent=node.closest('details');if(parent)parent.open=true;
      node.scrollIntoView({block:'center',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});node.focus({preventScroll:true});
    });
    $('#freePianoNav')?.addEventListener('click',()=>$('#homePianoShortcut').click());
    $('#openPracticeRecords')?.addEventListener('click',()=>{closeSettings();APP.updateNav('stats');});
    $('#openLegacyAccount')?.addEventListener('click',()=>{closeSettings();openAccount();});
    const accountAdmin=$('#openLegacyAccount');if(accountAdmin)accountAdmin.hidden=!window.PIANO_BACKEND_AVAILABLE;
    $('#openAccount')?.addEventListener('click', openAccount);
    $('#profileButton')?.addEventListener('click', openAccount);
    document.querySelector('#accountPlanSettings')?.addEventListener('click', () => { closeAccount(); openSettings(); });
    document.querySelectorAll('[data-legal-view]').forEach((link) => link.addEventListener('click', (event) => {
      event.preventDefault();
      openLegalView(link.dataset.legalView);
    }));
    document.querySelector('#closeLegalView')?.addEventListener('click', closeLegalView);
    document.querySelectorAll('.account-tab').forEach((button) => button.addEventListener('click', () => setAccountMode(button.dataset.accountMode)));
    document.querySelector('#accountForm')?.addEventListener('submit', submitAccount);
    document.querySelector('#accountSubmit')?.addEventListener('click', () => {
      if (accountState.mode !== 'register' || document.querySelector('#accountForm input[name="consent"]')?.checked) return;
      const errorBox = document.querySelector('#accountError');
      if (errorBox) errorBox.textContent = '创建账户前，请先阅读并同意服务条款与隐私政策。';
    });
    document.querySelector('#closeAccount')?.addEventListener('click', closeAccount);
    document.querySelector('#continueGuest')?.addEventListener('click', closeAccount);
    document.querySelector('#continueLocal')?.addEventListener('click', closeAccount);
    document.querySelector('#accountSyncNow')?.addEventListener('click', () => syncNow({ force: true }));
    document.querySelector('#accountLogout')?.addEventListener('click', logoutAccount);
    document.querySelector('#accountDelete')?.addEventListener('click', openDeleteAccountConfirm);
    document.querySelector('#closeDeleteAccount')?.addEventListener('click', closeDeleteAccountConfirm);
    document.querySelector('#cancelDeleteAccount')?.addEventListener('click', closeDeleteAccountConfirm);
    document.querySelector('#confirmDeleteAccount')?.addEventListener('click', deleteAccount);
    document.querySelector('#closeConfirmAction')?.addEventListener('click', () => closeConfirmAction());
    document.querySelector('#cancelConfirmAction')?.addEventListener('click', () => closeConfirmAction());
    document.querySelector('#confirmActionButton')?.addEventListener('click', () => runConfirmedAction());
    window.addEventListener('online', () => { if (accountState.loggedIn) syncNow(); });
    const modalObserver = new MutationObserver(syncModalFocus);
    $$('.modal-backdrop').forEach((modal) => modalObserver.observe(modal, { attributes: true, attributeFilter: ['class'] }));
    document.addEventListener('focusin', (event) => {
      if (document.getElementById('tutor')?.open) return;
      const modal = modalFocusState.currentModal;
      if (!modal || modal.classList.contains('hidden')) return;
      if (event.target.closest('.modal-backdrop') !== modal) activateModalFocus(modal);
    });
    $('#dueReviewLink')?.addEventListener('click', () => {
      const item = APP.dueReviewItems()[0];
      const reviewSession = APP.reviewSessionFor?.(item);
      if (!reviewSession) {
        APP.updateNav('stats');
        return;
      }
      window.PIANO_OPEN_SESSION?.(reviewSession);
    });
    $('#startRhythmGame')?.addEventListener('click', openNoteGame);
    $('#liteTrial').addEventListener('click', (event) => {
      $('#onboardingModal').classList.add('hidden');
      openPlayAlong(event);
    });
    $('#studioPlan').addEventListener('click', () => openOnboarding(true));
    const moreTools = $('.more-tools');
    document.addEventListener('click', event => {
      if (!event.target.closest('.more-tools summary')) moreTools.open = false;
    });
    moreTools.addEventListener('keydown', event => {
      if (event.key === 'Escape') { moreTools.open = false; moreTools.querySelector('summary').focus(); }
    });
    bindStudioKeys();
    bindScores();
    $('#liteHome')?.addEventListener('click', openPlayAlong);
    $('#liteDrill').addEventListener('click', startPlayAlong);
    $('#startPlayAlongHome')?.addEventListener('click', openPlayAlong);
    document.querySelectorAll('#onboardingForm .choice-chip').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.classList.contains('active')));
      button.addEventListener('click', () => chooseOnboarding(button));
    });
    document.querySelector('#onboardingForm')?.addEventListener('submit', saveOnboarding);
    document.querySelector('#openPlacement')?.addEventListener('click', openPlacement);
    document.querySelector('#closePlacement')?.addEventListener('click', closePlacement);
    document.querySelector('#usePlacement')?.addEventListener('click', usePlacement);
    document.querySelector('#quickPractice')?.addEventListener('click', openQuickPractice);
    document.querySelector('#closeRepertoire')?.addEventListener('click', closeRepertoireModal);
    document.querySelector('#startRepertoirePractice')?.addEventListener('click', startRepertoirePractice);
    document.querySelector('#repertoireSearch')?.addEventListener('input', (event) => APP.renderRepertoire(undefined, event.target.value));
    document.querySelectorAll('.note-mode').forEach((button) => button.addEventListener('click', () => setNoteGameMode(button.dataset.gameMode)));
    document.querySelector('#noteReplay')?.addEventListener('click', () => playTone(NOTE_FREQ[noteGameCurrent], .38));
    document.querySelector('#closeOnboarding')?.addEventListener('click', closeOnboarding);
    document.querySelector('#levelButton')?.addEventListener('click', () => APP.updateNav('stats'));
    $('#openTodayDetail')?.addEventListener('click', () => APP.updateNav('path'));
    $('#searchButton')?.addEventListener('click', () => {
      APP.updateNav('library');
      setTimeout(() => { $('#librarySearch')?.focus(); }, 160);
    });
    $('#themeToggle')?.addEventListener('click', () => {
      const dark = document.documentElement.dataset.theme !== 'dark';
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      localStorage.setItem('pianopath-theme', dark ? 'dark' : 'light');
      if (document.querySelector('#themeToggle')) {
        document.querySelector('#themeToggle').setAttribute('aria-label', dark ? '切换浅色模式' : '切换深色模式');
        document.querySelector('#themeToggle').setAttribute('aria-pressed', String(dark));
      }
      document.documentElement.classList.add('theme-transition');
      setTimeout(() => document.documentElement.classList.remove('theme-transition'), 320);
    });
    const syncThemeToggle = () => {
      const toggle = document.querySelector('#themeToggle');
      if (!toggle) return;
      const dark = document.documentElement.dataset.theme === 'dark';
      toggle.setAttribute('aria-label', dark ? '切换浅色模式' : '切换深色模式');
      toggle.setAttribute('aria-pressed', String(dark));
    };
    syncThemeToggle();
    $('#pathTutor')?.addEventListener('click', () => openSession(APP.currentSessionData()?.id));
    bindLessonWorkbench();
    $('#closeLesson').addEventListener('click', closeSession);
    $('#metronomeToggle')?.addEventListener('click', cycleMetronome);
    document.querySelector('#openRecording')?.addEventListener('click', () => {
      const panel = document.querySelector('#recordingPanel');
      if (panel?.classList.contains('hidden')) openRecordingPanel();
      else closeRecordingPanel();
    });
    document.querySelector('#closeRecording')?.addEventListener('click', closeRecordingPanel);
    document.querySelector('#startRecording')?.addEventListener('click', startRecording);
    document.querySelector('#stopRecording')?.addEventListener('click', () => stopRecording());
    document.querySelector('#deleteRecording')?.addEventListener('click', deleteCurrentRecording);
    document.querySelector('#closeRecordingModal')?.addEventListener('click', closeRecordingModal);
    document.querySelector('#historyRecordingDelete')?.addEventListener('click', deleteHistoryRecording);
    document.querySelector('#recordingModal')?.addEventListener('click', (event) => {
      if (event.target === event.currentTarget) closeRecordingModal();
    });
    document.querySelector('#openPlayAlong')?.addEventListener('click', openPlayAlong);
    document.querySelector('#closePlayAlong')?.addEventListener('click', closePlayAlong);
    document.querySelector('#playAlongStart')?.addEventListener('click', startPlayAlong);
    document.querySelector('#playAlongListen')?.addEventListener('click', listenPlayAlongPattern);
    document.querySelector('#playAlongRetry')?.addEventListener('click', startPlayAlong);
    document.querySelector('#playAlongReturn')?.addEventListener('click', closePlayAlong);
    const practiceKeys = $('#playAlongKeyboard');
    // The last note swaps the keyboard for results before a touch click lands.
    // Ignore that click even when the browser retargets it to a result action.
    const playModal = $('#playAlongModal');
    let resultPointer = null;
    playModal.addEventListener('pointerdown', () => { resultPointer = null; }, true);
    playModal.addEventListener('click', event => {
      if (resultPointer === null || event.detail === 0) return;
      if (event.pointerId != null && event.pointerId !== resultPointer) return;
      resultPointer = null;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
    practiceKeys.addEventListener('pointerdown', (event) => {
      const key = event.target.closest('[data-playalong-midi]');
      if (event.button !== 0 || !key) return;
      event.preventDefault();
      answerPlayAlong(Number(key.dataset.playalongMidi), pianoVelocityFromPointer(event));
      if (!playAlongActive) resultPointer = event.pointerId;
    });
    practiceKeys.addEventListener('click', (event) => {
      const key = event.target.closest('[data-playalong-midi]');
      if (event.detail === 0 && key) answerPlayAlong(Number(key.dataset.playalongMidi));
    });
    document.addEventListener('keydown', handlePlayAlongKeydown);
    bindRhythmPianoEvents();
    document.querySelector('#openCheckpoint')?.addEventListener('click', openCheckpoint);
    document.querySelector('#closeCheckpoint')?.addEventListener('click', closeCheckpoint);
    document.querySelector('#checkpointNext')?.addEventListener('click', nextCheckpoint);
    document.querySelector('#checkpointRetryWrong')?.addEventListener('click', retryCheckpointMistakes);
    document.querySelector('#checkpointFinish')?.addEventListener('click', () => { closeCheckpoint(); APP.renderAll(); });
    $('#completeStep').addEventListener('click', () => {
      if (!session || $('#completeStep').disabled) return;
      if(recordingState.recorder?.state==='recording'){APP.showToast('先停止录音，再继续。');return;}
      if(!$('#recordingPanel').classList.contains('hidden'))closeRecordingPanel();
      stopMetronome();
      if (session.steps[stepIndex]?.key) confirmedSteps.add(session.steps[stepIndex].key);
      if (stepIndex >= session.steps.length - 1) finishSession();
      else { stepIndex += 1; renderStep(); rememberActiveSession(true); }
    });
    $('#capstoneZoom').addEventListener('click',()=>{
      const scroll=$('#lessonCapstoneStaves'), zoom=scroll.classList.toggle('zoomed');
      $('#capstoneZoom').setAttribute('aria-pressed',String(zoom));$('#capstoneZoom').textContent=zoom?'恢复原大小':'放大原谱';
    });
    $('#lessonSightReveal').addEventListener('click', () => {
      const names=$('#lessonSightNames');
      const visible=names.classList.contains('hidden');
      names.classList.toggle('hidden',!visible);
      $('#lessonSightReveal').setAttribute('aria-expanded',String(visible));
      $('#lessonSightReveal').textContent=visible?'收起答案':'查看音名与时值';
    });
    $('#timerToggle').addEventListener('click', () => {
      paused = !paused;
      if (paused) stopMetronome();
      $('#timerToggle').classList.toggle('paused', paused);
      $('#timerToggle').innerHTML = paused ? '<svg viewBox="0 0 24 24"><path d="m7 4 13 8-13 8Z"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14"/></svg>';
    });
    $('#finishSession').addEventListener('click', finishSession);
    $('#saveCompletion').addEventListener('click', saveCompletion);
    $('#ratingRow').addEventListener('click', (event) => {
      const button = event.target.closest('[data-rating]');
      if (!button) return;
      rating = Number(button.dataset.rating);
      $$('#ratingRow button').forEach((item) => item.classList.toggle('selected', item === button));
    });
    $('#openSettings')?.addEventListener('click', openSettings);
    $('#streakButton')?.addEventListener('click', () => APP.updateNav('stats'));
    document.querySelector('#skillFocusButton')?.addEventListener('click', (event) => {
      const focus = event.currentTarget.dataset.skillFocus;
      if (focus === 'read' || focus === 'technique') APP.updateNav('today');
      else if (focus === 'repertoire') APP.updateNav('repertoire');
      else APP.updateNav('today');
    });
    document.querySelector('#weeklyRecapAction')?.addEventListener('click', (event) => {
      const target = event.currentTarget.dataset.target;
      if (target === 'repertoire') APP.updateNav('repertoire');
      else if (target === 'game') openNoteGame();
      else APP.updateNav('today');
    });
    $('#customizeTop')?.addEventListener('click', openSettings);
    $('#closeSettings')?.addEventListener('click', closeSettings);
    $('#planForm')?.addEventListener('submit', generatePlan);
    $('#planForm input[name="practiceTime"]')?.addEventListener('input', updateCalendarHint);
    $('#exportCalendar')?.addEventListener('click', () => {
      const form = $('#planForm');
      const weeklyMinutes = Number(form.weeklyMinutes.value) || 240;
      const daysPerWeek = Number(form.daysPerWeek.value) || 4;
      APP.exportPracticeCalendar({
        ...APP.getPlanProfile(),
        practiceDays: APP.sanitizePracticeDays(draftPracticeDays),
        practiceTime: APP.sanitizePracticeTime(form.practiceTime.value),
        daysPerWeek,
        sessionMinutes: Math.max(10, Math.round(weeklyMinutes / daysPerWeek)),
        weeklyMinutes
      });
    });
    $$('select[name="weeklyMinutes"], select[name="daysPerWeek"]').forEach((select) => {
      select.addEventListener('change', () => {
        updateDerivedMinutes();
        if (select.name === 'daysPerWeek') {
          const count = Number(select.value) || 4;
          const selected = APP.sanitizePracticeDays(draftPracticeDays);
          let next = selected.slice(0, count);
          if (next.length < count) {
            const fill = APP.defaultPracticeDays(count).filter((day) => !next.includes(day));
            next = [...next, ...fill].slice(0, count);
          }
          draftPracticeDays = next;
          renderPracticeDayPicker(draftPracticeDays);
          updateCalendarHint();
        }
      });
    });
    document.querySelector('#practiceDayPicker')?.addEventListener('click', (event) => {
      const button = event.target.closest('[data-practice-day]');
      if (!button) return;
      const day = Number(button.dataset.practiceDay);
      const limit = Number($('#planForm select[name="daysPerWeek"]').value) || 4;
      if (draftPracticeDays.includes(day)) draftPracticeDays = draftPracticeDays.filter((item) => item !== day);
      else if (draftPracticeDays.length < limit) draftPracticeDays = [...draftPracticeDays, day];
      else APP.showToast(`这个计划每周练 ${limit} 天，请先取消一天。`);
      renderPracticeDayPicker(draftPracticeDays);
      updateCalendarHint();
    });
    $('#reopenOnboarding')?.addEventListener('click', () => {
      closeSettings();
      setTimeout(() => openOnboarding(true), 180);
    });
    document.querySelector('#clearAllData')?.addEventListener('click', () => {
      confirmAction({
        title: '清除全部本地数据？',
        body: '计划、打卡、最佳成绩、旧版对话记录（如有）与账户同步队列都会从这台设备移除，且无法恢复。',
        confirmLabel: '清除全部数据',
        onConfirm: async () => {
          localStorage.clear();
          await deleteRecordingDatabase();
          location.reload();
          return false;
        }
      });
    });
    $('#resetPlan')?.addEventListener('click', () => {
      state.profile = { weeklyMinutes: 120, daysPerWeek: 4, sessionMinutes: 30, level: 'zero', style: 'mixed', goal: '', startWeek: 1, practiceDays: APP.defaultPracticeDays(4), practiceTime: '20:00' };
      state.activeSession = null;
      APP.persist();
      APP.renderAll();
      updateProgressDisplay();
      closeSettings();
      APP.showToast('已恢复默认：每周 4 小时，4 次 × 60 分钟。');
    });
    $('#closeVideo')?.addEventListener('click', closeVideo);
    $('#closeWarmup')?.addEventListener('click', closeWarmup);
    $('#installApp')?.addEventListener('click', installApp);
    $('#installAppModal')?.addEventListener('click', installApp);
    $('#noteGameRestart')?.addEventListener('click', openNoteGame);
    $('#closeNoteGame')?.addEventListener('click', closeNoteGame);
    $$('.note-key').forEach((key) => key.addEventListener('click', () => chooseNote(key.dataset.note, key)));
    $$('#beatVisual span').forEach((beat) => beat.addEventListener('click', tapRhythm));
    $('#warmupToggle')?.addEventListener('click', toggleWarmup);
    $$('.warmup-options button').forEach((button) => {
      button.addEventListener('click', () => {
        warmupBpm = Number(button.dataset.bpm);
        $('#warmupBpm').textContent = `${warmupBpm} BPM`;
        $$('.warmup-options button').forEach((item) => item.classList.toggle('active', item === button));
        if (warmupPlaying) { stopWarmup(); toggleWarmup(); }
      });
    });
    $('#librarySearch')?.addEventListener('input', (event) => {
      APP.renderLibrary(undefined, event.target.value);
    });
    document.querySelector('#openMistakeCoach')?.addEventListener('click', () => {
      const coach = APP.recentMistakeCoach();
      if (!coach) return;
      APP.updateNav('today');
      openSession(coach.sessionId);
      if(!coach.practical)setTimeout(() => openCheckpoint(), 600);
    });
    document.querySelector('#clearHistory')?.addEventListener('click', () => {
      confirmAction({
        title: '清除练习记录？',
        body: '课程完成、掌握成绩、曲目阶段、最佳成绩、复习队列、练习历史和本机录音会从这台设备清除，计划设置会保留。',
        confirmLabel: '清除练习记录',
        onConfirm: async () => {
          state.completed = {};
          state.mastery = {};
          state.repertoire = {};
          state.playAlong = {};
          state.history = [];
          state.reviews = {};
          state.gameSessions = [];
          state.quickPractice = null;
          state.activeSession = null;
          try { await clearAllRecordingRecords(); } catch (error) {}
          if (recordingState.objectUrl) URL.revokeObjectURL(recordingState.objectUrl);
          recordingState.objectUrl = '';
          APP.persist();
          APP.renderAll();
          updateProgressDisplay();
          APP.showToast('本地练习记录与录音已清除。');
        }
      });
    });
    $('#exportData')?.addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `pianopath-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    });
    $('#importData')?.addEventListener('click', () => $('#importDataInput')?.click());
    $('#importDataInput')?.addEventListener('change', async (event) => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) {
        APP.showToast('备份文件过大，无法导入。');
        return;
      }
      try {
        const parsed = JSON.parse(await file.text());
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid');
        if (!parsed.profile || typeof parsed.profile !== 'object' || Array.isArray(parsed.profile)) throw new Error('invalid');
        const normalizeMap = (value) => value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).slice(0, 500)) : {};
        const normalizeList = (value) => Array.isArray(value) ? value.slice(0, 500).filter((item) => item && typeof item === 'object') : [];
        const weeklyMinutes = Math.max(60, Math.min(1200, Number(parsed.profile.weeklyMinutes) || 240));
        const daysPerWeek = Math.max(1, Math.min(7, Number(parsed.profile.daysPerWeek) || 4));
        const sessionMinutes = Math.max(10, Math.min(180, Number(parsed.profile.sessionMinutes) || Math.round(weeklyMinutes / daysPerWeek)));
        const next = {
          profile: {
            weeklyMinutes: 240, daysPerWeek: 4, sessionMinutes: 60, level: 'zero', style: 'mixed', goal: '', startWeek: 1,
            weeklyMinutes,
            daysPerWeek,
            sessionMinutes,
            level: ['zero', 'basic', 'return'].includes(parsed.profile.level) ? parsed.profile.level : 'zero',
            style: ['classical', 'pop', 'mixed'].includes(parsed.profile.style) ? parsed.profile.style : 'mixed',
            goal: String(parsed.profile.goal || '').slice(0, 80),
            startWeek: Math.max(1, Math.min(12, Number(parsed.profile.startWeek) || 1)),
            practiceDays: APP.normalizePracticeDays(parsed.profile.practiceDays, daysPerWeek),
            practiceTime: APP.sanitizePracticeTime(parsed.profile.practiceTime)
          },
          completed: normalizeMap(parsed.completed),
          mastery: normalizeMap(parsed.mastery),
          repertoire: normalizeMap(parsed.repertoire),
          playAlong: normalizeMap(parsed.playAlong),
          reviews: normalizeMap(parsed.reviews),
          history: normalizeList(parsed.history),
          gameSessions: normalizeList(parsed.gameSessions),
          activeSession: null,
          placement: parsed.placement && typeof parsed.placement === 'object' ? parsed.placement : null,
          quickPractice: parsed.quickPractice && typeof parsed.quickPractice === 'object' ? parsed.quickPractice : null,
          serverPlan: null,
          settingsSource: 'local'
        };
        APP.replaceState(next);
        APP.persist();
        APP.renderAll();
        updateProgressDisplay();
        APP.showToast('备份已导入。当前课程进度已恢复。');
      } catch (error) {
        APP.showToast('这个文件不是有效的琴阶备份。');
      }
    });
    $$('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (event) => {
        if (event.target !== backdrop) return;
        if (backdrop.id === 'confirmActionModal') closeConfirmAction();
        else if (backdrop.id === 'accountModal') closeAccount();
        else if (backdrop.id === 'onboardingModal') closeOnboarding();
        else if (backdrop.id === 'settingsModal') closeSettings();
        else if (backdrop.id === 'warmupModal') closeWarmup();
        else if (backdrop.id === 'noteGameModal') closeNoteGame();
        else if (backdrop.id === 'playAlongModal') closePlayAlong();
        else if (backdrop.id === 'keyboardGuideModal') closeKeyboardGuide();
        else if (backdrop.id === 'rhythmPianoModal') closeRhythmPiano();
        else if (backdrop.id === 'recordingModal') closeRecordingModal();
        else if (backdrop.id === 'legalViewModal') closeLegalView();
        else if (backdrop.id === 'videoModal') closeVideo();
      });
    });
    document.addEventListener('keydown', (event) => {
      trapModalTab(event);
      if (event.key === 'Escape') {
        if(!$('#prologueModal').classList.contains('hidden')){closePrologue();return;}
        if (document.querySelector('#confirmActionModal') && !document.querySelector('#confirmActionModal').classList.contains('hidden')) { closeConfirmAction(); return; }
        if (document.querySelector('#deleteAccountModal') && !document.querySelector('#deleteAccountModal').classList.contains('hidden')) { closeDeleteAccountConfirm(); return; }
        if (document.querySelector('#recordingModal') && !document.querySelector('#recordingModal').classList.contains('hidden')) { closeRecordingModal(); return; }
        if (document.querySelector('#legalViewModal') && !document.querySelector('#legalViewModal').classList.contains('hidden')) { closeLegalView(); return; }
        if (document.querySelector('#keyboardGuideModal') && !document.querySelector('#keyboardGuideModal').classList.contains('hidden')) { closeKeyboardGuide(); return; }
        if (freePlayActive) { closeFreePiano(); return; }
        if (document.querySelector('#rhythmPianoModal') && !document.querySelector('#rhythmPianoModal').classList.contains('hidden')) { closeRhythmPiano(); return; }
        if (document.querySelector('#playAlongModal') && !document.querySelector('#playAlongModal').classList.contains('hidden')) { closePlayAlong(); return; }
        if(!$('#lessonModal').classList.contains('hidden')){closeSession();return;}
        if (!$('#accountModal').classList.contains('hidden')) closeAccount();
        else if (!$('#onboardingModal').classList.contains('hidden')) closeOnboarding();
        else if (!$('#settingsModal').classList.contains('hidden')) closeSettings();
        else if (!$('#videoModal').classList.contains('hidden')) closeVideo();
        else if (!$('#warmupModal').classList.contains('hidden')) closeWarmup();
        else if (!$('#noteGameModal').classList.contains('hidden')) closeNoteGame();
      }
    });
  }

  APP.openPrologue=openPrologue;
  APP.tutorLesson = () => {
    const active = session && !$('#lessonModal').classList.contains('hidden');
    const lesson = active ? session : APP.currentSessionData();
    if (!lesson) return null;
    const saved = state.activeSession?.id === lesson.id ? state.activeSession.stepIndex : 0;
    const index = active ? stepIndex : Number(saved) || 0;
    const score = lesson.authenticPractice ? null : PLAY_ALONG_LESSON_NOTES[lesson.id.replace(/-p\d+$/, '')];
    return {lesson, index, active: Boolean(active), step:lesson.steps[index], score,
      pass:APP.sessionPassStandard(lesson), last:lesson.authenticPractice ? null : state.playAlong?.[lesson.id]?.lastAccuracy};
  };
  APP.tutorNext = () => {
    if (!session || stepIndex >= session.steps.length - 1) return;
    stopMetronome();
    if(isAuthenticCore(session)&&session.steps[stepIndex]?.key)confirmedSteps.add(session.steps[stepIndex].key);
    stepIndex += 1;
    renderStep();
    rememberActiveSession(true);
  };
  APP.tutorTone = midi => playTone(440 * 2 ** ((midi - 69) / 12), .45, midi);
  APP.tutorRecord = (id, mistakes, streak, seconds) => {
    const current = APP.tutorLesson();
    if (!current?.score || current.lesson.id !== id) return false;
    const total = current.score.notes.length;
    const accuracy = Math.round(100 * total / (total + mistakes));
    recordPitchPractice(current.lesson, current.score.title, total, accuracy, 0,
      accuracy >= 92 ? 3 : accuracy >= 75 ? 2 : 1, streak, Math.floor(seconds / 60));
    return true;
  };
  APP.openPlayAlong = openPlayAlong;
  APP.getModalFocusState = () => ({ currentModal: modalFocusState.currentModal?.id || null, lastTrigger: modalFocusState.lastTrigger?.id || null });
  APP.openRhythmPiano = openRhythmPiano;
  APP.finishRhythmPiano = finishRhythmPiano;
  APP.openFreePiano = openFreePiano;
  APP.openKeyboardGuide = openKeyboardGuide;
  APP.closeKeyboardGuide = closeKeyboardGuide;
  APP.enterPianoLandscape = enterPianoLandscape;
  APP.exitPianoLandscape = exitPianoLandscape;
  APP.getPianoLandscapeSnapshot = () => ({
    requested: pianoLandscapeRequested,
    fallback: document.querySelector('#rhythmPianoModal')?.classList.contains('piano-force-landscape') || false,
    orientation: window.matchMedia?.('(orientation: landscape)').matches ? 'landscape' : 'portrait'
  });
  APP.getFreeMetronomeSnapshot = () => ({
    active: freeMetronome.active,
    bpm: freeTempo,
    beat: freeMetronome.beat,
    beats: Array.from(document.querySelectorAll('#freeBeatDots i')).map((dot) => dot.classList.contains('active'))
  });
  APP.getFreePianoSnapshot = () => ({
    active: freePlayActive,
    octaveOffset: freePlayOctaveOffset,
    range: freePlayRangeLabel(),
    lastNote: document.querySelector('#freePlayLastNote')?.textContent || '',
    keyCount: freePlayKeyCount,
    uniqueNotes: freePlayNotes.size
  });
  APP.getPlayAlongSnapshot = () => ({
    active: playAlongActive,
    lessonId: playAlongLesson?.id || session?.id || null,
    title: playAlongPattern?.title || '',
    sequence: playAlongSequence.slice(),
    index: playAlongIndex,
    correct: playAlongCorrect,
    mistakes: playAlongMistakes
  });
  APP.getRhythmSnapshot = () => ({
    active: rhythmActive,
    paused: rhythmPaused,
    songId: rhythmSong?.id || null,
    bpm: rhythmSong?.bpm || null,
    currentBeat: rhythmActive && rhythmSong ? currentRhythmBeat() : null,
    hits: rhythmHits,
    misses: rhythmMisses,
    score: rhythmScore,
    combo: rhythmCombo,
    events: rhythmEvents.map(({ beat, note, duration, hit, missed }) => ({ beat, note, duration, hit, missed })),
    lastNoteDuration: lastRhythmNoteDuration
  });
  APP.openSession = openSession;
  window.PIANO_OPEN_SESSION = openSession;
  APP.openSettings = openSettings;
  APP.getPracticeSchedule = () => APP.currentWeekData().sessions.map((item) => ({ id: item.id, day: item.day, practiceDay: item.practiceDay, minutes: item.duration }));
  APP.openOnboarding = () => openOnboarding(true);
  APP.openPlacement = openPlacement;
  APP.usePlacement = usePlacement;
  APP.openQuickPractice = openQuickPractice;
  APP.openRepertoirePiece = openRepertoirePiece;
  APP.startRepertoirePractice = startRepertoirePractice;
  APP.getAccountState = () => ({ ...accountState });
  APP.openLegalView = openLegalView;
  APP.closeLegalView = closeLegalView;
  APP.updateProgressDisplay = updateProgressDisplay;
  APP.finishSession = finishSession;
  APP.preloadPianoSamples = preloadPianoSamples;
  APP.previewPianoNote = (midi, velocity = .68) => playTone(440 * Math.pow(2, (Number(midi) - 69) / 12), .45, Number(midi), clampPianoVelocity(velocity));
  APP.previewPianoLayer = async (midi, velocity = .68) => {
    const value = clampPianoVelocity(velocity);
    const target = pianoSourceFor(Number(midi), pianoVelocityLayer(value));
    if (!target) return false;
    const buffer = await loadPianoSample(target);
    if (!buffer) return false;
    return Boolean(playTone(440 * 2 ** ((Number(midi) - 69) / 12), .45, Number(midi), value));
  };
  APP.getPerformanceSnapshot = () => ({
    instrument: freeInstrument, volume: pianoVolume, lastPianoMidi,
    activeVoices: pianoVoices.size, maxVoices: PIANO_VOICE_LIMIT,
    held: [...freeInputs.values()].map(input => input.note),
    sustain: pedalDown(), sustainedVoices: [...pianoVoices].filter(v => v.state === 'pedal').length
  });
  APP.getAudioSnapshot = () => ({ engine: 'sampled-grand-piano', samples: PIANO_SAMPLE_ZONES.length, loadedZones: new Set([...pianoSampleBuffers.keys()].map((key) => Number(key.split(':')[0]))).size, loaded: pianoSampleBuffers.size, totalSamples: PIANO_SAMPLE_SOURCES.length, sampleSource: PIANO_SAMPLE_SOURCE_NAME, velocityLayers: PIANO_VELOCITY_LAYERS.slice(), velocityLayer: lastVelocityLayer || PIANO_DEFAULT_VELOCITY_LAYER, lastVelocity, sampleRange: 'A0–C8', sampledPlaybackCount, synthPlaybackCount, lastPlaybackEngine, room: PIANO_ROOM_NAME, fallback: 'multi-layer-synth' });
  APP.preloadPianoRange = preloadPianoRange;
  APP.getPianoCacheSnapshot = () => ({ entries: pianoSampleBuffers.size, zones: new Set([...pianoSampleBuffers.keys()].map((key) => Number(key.split(':')[0]))).size, bytes: pianoSampleBytes, limitBytes: PIANO_SAMPLE_CACHE_BYTES, velocityLayers: PIANO_VELOCITY_LAYERS.slice() });
  APP.getKeyboardMap = () => RHYTHM_KEYBOARD_ROWS.map((row) => ({ type: row.type, notes: row.notes.slice(), keys: row.keys.slice(), codes: row.codes.slice() }));
  APP.getRecordingSnapshot = () => ({
    supported: recordingState.supported && location.protocol !== 'file:',
    state: recordingState.recorder?.state || 'idle',
    durationSeconds: Math.round(recordingState.elapsed || 0),
    hasRecording: Boolean(recordingState.metadata && recordingState.blob),
    recordingId: recordingState.metadata?.id || null,
    mimeType: recordingState.mimeType || '',
    task: recordingState.metadata?.task || syncRecordingTask(),
    analysis: recordingState.analysis || null,
    comparison: recordingState.comparison || null,
    error: recordingState.error || '',
    source: location.protocol === 'file:' ? 'file' : 'http',
    uploadsRecording: false
  });
  APP.getHistoryRecordingIds = () => state.history.filter((entry) => entry.recording?.id).map((entry) => entry.recording.id);
  APP.getWeeklyRecap = () => APP.weeklyRecapData();
  APP.getMistakeCoach = () => APP.recentMistakeCoach();
  APP.openCheckpoint = () => openCheckpoint();
  APP.getCheckpointSnapshot = () => {
    const active = document.querySelector('#checkpointPanel') && !document.querySelector('#checkpointPanel').classList.contains('hidden');
    const activeState = active && session ? state.mastery?.[session.id] || null : null;
    return {
      active,
      retryMode: checkpointRetryMode,
      questionCount: checkpointQuestions.length,
      mistakeCount: checkpointRunMistakes.length,
      mistakesVisible: Boolean(document.querySelector('#checkpointMistakes') && !document.querySelector('#checkpointMistakes').classList.contains('hidden')),
      retryVisible: Boolean(document.querySelector('#checkpointRetryWrong') && !document.querySelector('#checkpointRetryWrong').classList.contains('hidden')),
      mastery: activeState
    };
  };
  APP.getRecordingDeviceId = () => RECORDING_DEVICE_ID;
  APP.analyzeRecordingSamples = (samples, sampleRate = 48000, durationSeconds = 0) => analyzeRecordingSamples(samples, sampleRate, durationSeconds);
  APP.compareRecordingAnalysis = (previous, current) => compareRecordingAnalysis(previous, current);
  APP.getRecordingTask = () => syncRecordingTask();
  APP.recordingTaskFor = (type = '') => recordingTaskFor(type);
  APP.openHistoryRecording = async (id) => {
    const entry = state.history.find((item) => item.recording?.id === id);
    const record = await getRecordingRecord(id);
    if (!entry || !record?.blob) throw new Error('recording unavailable');
    if (historyRecording?.objectUrl) URL.revokeObjectURL(historyRecording.objectUrl);
    historyRecording = { entry, record, objectUrl: URL.createObjectURL(record.blob) };
    document.querySelector('#recordingModalTitle').textContent = entry.title;
    document.querySelector('#recordingModalMeta').textContent = `${formatRecordingDuration(entry.recording.durationSeconds)} · ${entry.date} · 本机录音`;
    document.querySelector('#historyRecordingTask').textContent = entry.recording.task || '未记录任务说明';
    renderRecordingAnalysis(entry.recording.analysis || await analyzeRecordingBlob(record.blob), 'historyRecordingCheck');
    renderRecordingCompare(entry.recording.comparison || null, 'historyRecordingCompare');
    const audio = document.querySelector('#historyRecordingAudio');
    audio.src = historyRecording.objectUrl;
    const download = document.querySelector('#historyRecordingDownload');
    download.href = historyRecording.objectUrl;
    download.download = recordingFileName({ ...entry.recording, title: entry.title });
    document.querySelector('#recordingModal').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    syncModalFocus();
    return audio.play().catch(() => {});
  };

  const accountState = {
    loggedIn: false,
    user: null,
    mode: 'login',
    syncRevision: 0,
    syncInFlight: null,
    syncRetryTimer: null,
    dirty: false
  };
  window.PIANO_ACCOUNT = {
    get loggedIn() { return accountState.loggedIn; },
    queueSync,
    syncNow,
    refresh
  };

  function setSyncStatus(text, type = '') {
    const bar = document.querySelector('#syncStatusBar');
    const label = document.querySelector('#syncStatusText');
    const accountLabel = document.querySelector('#accountSyncState');
    if (label) label.textContent = text;
    if (accountLabel) accountLabel.textContent = text;
    if (bar) bar.className = `sync-status-bar ${type}`;
  }

  function setAccountMode(mode) {
    accountState.mode = mode === 'register' ? 'register' : 'login';
    document.querySelectorAll('.account-tab').forEach((button) => button.classList.toggle('active', button.dataset.accountMode === accountState.mode));
    const nameField = document.querySelector('#accountNameField');
    if (nameField) nameField.classList.toggle('hidden', accountState.mode !== 'register');
    const consentField = document.querySelector('#accountConsentField');
    const consentInput = consentField?.querySelector('input[name="consent"]');
    if (consentField) consentField.classList.toggle('hidden', accountState.mode !== 'register');
    if (consentInput) {
      consentInput.required = accountState.mode === 'register';
      consentInput.disabled = accountState.mode !== 'register';
      if (accountState.mode !== 'register') consentInput.checked = false;
    }
    const submit = document.querySelector('#accountSubmit');
    if (submit) submit.textContent = accountState.mode === 'register' ? '创建账户并同步' : '登录并同步';
    const password = document.querySelector('#accountForm input[name="password"]');
    if (password) password.setAttribute('autocomplete', accountState.mode === 'register' ? 'new-password' : 'current-password');
    const error = document.querySelector('#accountError');
    if (error) error.textContent = '';
  }

  function showAccountView() {
    const form = document.querySelector('#accountForm');
    const tabs = document.querySelector('#accountTabs');
    const divider = document.querySelector('.account-divider');
    const guest = document.querySelector('#continueGuest');
    const logged = document.querySelector('#accountLoggedIn');
    const intro = document.querySelector('#accountIntro');
    const note = document.querySelector('.account-note');
    const localOnly = document.querySelector('#localOnlyPanel');
    if (!form) return;
    if (STATIC_HOST) {
      form.classList.add('hidden');
      tabs?.classList.add('hidden');
      divider?.classList.add('hidden');
      guest?.classList.add('hidden');
      note?.classList.add('hidden');
      logged?.classList.add('hidden');
      localOnly?.classList.remove('hidden');
      if (intro) intro.textContent = '在线体验版无需注册。你的学习进度会自动保存在当前浏览器。';
      document.querySelector('#sideUserName').textContent = '练琴人';
      document.querySelector('#sideAvatar').textContent = 'C';
      return;
    }
    localOnly?.classList.add('hidden');
    form.classList.toggle('hidden', accountState.loggedIn);
    tabs?.classList.toggle('hidden', accountState.loggedIn);
    divider?.classList.toggle('hidden', accountState.loggedIn);
    guest?.classList.toggle('hidden', accountState.loggedIn);
    note?.classList.toggle('hidden', accountState.loggedIn);
    logged?.classList.toggle('hidden', !accountState.loggedIn);
    if (intro) intro.textContent = accountState.loggedIn ? '账户已连接。离线时仍会先保存到本机，联网后再同步。' : '登录后，课程、XP 和每日任务会在设备间同步。游客模式也可以继续使用。';
    if (accountState.loggedIn && accountState.user) {
      const name = accountState.user.name || '练琴人';
      document.querySelector('#accountUserName').textContent = name;
      document.querySelector('#accountUserEmail').textContent = accountState.user.email || '';
      document.querySelector('#accountAvatar').textContent = name.slice(0, 1).toUpperCase();
      document.querySelector('#sideUserName').textContent = name;
      document.querySelector('#sideAvatar').textContent = name.slice(0, 1).toUpperCase();
    } else {
      document.querySelector('#sideUserName').textContent = '练琴人';
      document.querySelector('#sideAvatar').textContent = 'C';
    }
  }

  async function refresh() {
    if (STATIC_HOST) {
      accountState.loggedIn = false;
      accountState.user = null;
      showAccountView();
      setSyncStatus('本地保存', '');
      return accountState;
    }
    try {
      const response = await fetch('/api/auth/me', { cache: 'no-store', credentials: 'same-origin' });
      if (!response.ok) throw new Error('auth unavailable');
      const data = await response.json();
      accountState.loggedIn = Boolean(data.authenticated);
      accountState.user = data.user || null;
      showAccountView();
      setSyncStatus(accountState.loggedIn ? '账户已连接' : '本地保存', accountState.loggedIn ? 'synced' : '');
      if (accountState.loggedIn) await syncNow({ pull: true });
    } catch (error) {
      accountState.loggedIn = false;
      accountState.user = null;
      showAccountView();
      setSyncStatus('本地保存', '');
    }
    return accountState;
  }

  async function accountRequest(path, body) {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body)
    });
    let data = {};
    try { data = await response.json(); } catch (error) {}
    if (!response.ok) throw new Error(data.error || '请求失败，请稍后再试。');
    return data;
  }

  async function submitAccount(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const errorBox = document.querySelector('#accountError');
    if (errorBox) errorBox.textContent = '';
    const email = form.email.value.trim();
    const password = form.password.value;
    const name = form.name?.value.trim() || '练琴人';
    if (accountState.mode === 'register' && !form.consent?.checked) {
      if (errorBox) errorBox.textContent = '创建账户前，请先阅读并同意服务条款与隐私政策。';
      return;
    }
    try {
      const path = accountState.mode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const payload = accountState.mode === 'register'
        ? { email, password, name, consentVersion: LEGAL_VERSION, consentAccepted: true }
        : { email, password };
      const data = await accountRequest(path, payload);
      accountState.loggedIn = true;
      accountState.user = data.user;
      form.reset();
      showAccountView();
      setSyncStatus('正在同步', 'syncing');
      await pushLocalThenPull();
      APP.showToast(accountState.mode === 'register' ? '账户已创建，进度开始同步。' : '已登录，进度已同步。');
    } catch (error) {
      if (errorBox) errorBox.textContent = error.message;
    }
  }

  async function pullRemote() {
    const response = await fetch('/api/sync', { cache: 'no-store', credentials: 'same-origin' });
    if (response.status === 401) {
      accountState.loggedIn = false;
      accountState.user = null;
      showAccountView();
      setSyncStatus('本地保存', '');
      return null;
    }
    if (!response.ok) throw new Error('同步读取失败');
    return response.json();
  }

  async function pushLocalThenPull() {
    const remote = await pullRemote();
    if (!remote) return;
    const localHistoryCount = APP.state.history.length;
    const remoteHistoryCount = remote.state?.history?.length || 0;
    if (remote.state && remoteHistoryCount > localHistoryCount) {
      if (localHistoryCount > 0 || Object.keys(APP.state.completed || {}).length > 0) {
        try { localStorage.setItem(`pianopath-guest-backup-${new Date().toISOString().slice(0, 10)}`, JSON.stringify(APP.state)); } catch (error) {}
      }
      APP.replaceState(remote.state);
      APP.persist({ sync: false });
      APP.renderAll();
      updateProgressDisplay();
    } else if (localHistoryCount > 0 || Object.keys(APP.state.completed || {}).length > 0) {
      const result = await syncNow({ force: true });
      if (!result) return;
    }
    accountState.syncRevision = remote.revision || accountState.syncRevision;
    setSyncStatus('已同步', 'synced');
    await refreshAccountSummary();
  }

  async function syncNow({ pull = false, force = false } = {}) {
    if (!accountState.loggedIn) { setSyncStatus('本地保存', ''); return null; }
    if (pull && !force) {
      const remote = await pullRemote().catch(() => null);
      if (remote && remote.state && (remote.state.history?.length || 0) > (APP.state.history?.length || 0)) {
        APP.replaceState(remote.state);
        APP.persist({ sync: false });
        APP.renderAll();
        updateProgressDisplay();
      }
      accountState.syncRevision = remote?.revision || 0;
      setSyncStatus('已同步', 'synced');
      return remote;
    }
    if (accountState.syncInFlight) return accountState.syncInFlight;
    accountState.syncInFlight = (async () => {
      setSyncStatus('正在同步', 'syncing');
      try {
        let response = await fetch('/api/sync', {
          method: 'POST', credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ state: APP.state, baseRevision: accountState.syncRevision })
        });
        let result = await response.json().catch(() => ({}));
        if (response.status === 409) {
          const remote = result.state;
          const localHistory = APP.state.history?.length || 0;
          const remoteHistory = remote?.history?.length || 0;
          if (remote && remoteHistory > localHistory) {
            try { localStorage.setItem(`pianopath-conflict-backup-${new Date().toISOString().slice(0, 10)}`, JSON.stringify(APP.state)); } catch (error) {}
            APP.replaceState(remote);
            APP.persist({ sync: false });
            APP.renderAll();
            updateProgressDisplay();
            accountState.syncRevision = result.revision;
            setSyncStatus('已恢复云端进度', 'synced');
            return result;
          }
          const latest = await fetch('/api/sync', { cache: 'no-store', credentials: 'same-origin' }).then((r) => r.json()).catch(() => null);
          accountState.syncRevision = latest?.revision ?? result.revision;
          const latestHistory = latest?.state?.history?.length || 0;
          if (latest?.state && latestHistory > localHistory) {
            try { localStorage.setItem(`pianopath-conflict-backup-${new Date().toISOString().slice(0, 10)}`, JSON.stringify(APP.state)); } catch (error) {}
            APP.replaceState(latest.state);
            APP.persist({ sync: false });
            APP.renderAll();
            updateProgressDisplay();
            setSyncStatus('已恢复云端进度', 'synced');
            return latest;
          }
          return syncNow();
        }
        if (response.status === 401) {
          accountState.loggedIn = false;
          accountState.user = null;
          showAccountView();
          setSyncStatus('本地保存', '');
          return null;
        }
        if (!response.ok) throw new Error(result.error || '同步失败');
        accountState.syncRevision = result.revision;
        setSyncStatus('已同步', 'synced');
        return result;
      } catch (error) {
        setSyncStatus('等待联网', 'error');
        accountState.dirty = true;
        clearTimeout(accountState.syncRetryTimer);
        accountState.syncRetryTimer = setTimeout(() => { if (accountState.loggedIn) syncNow(); }, 12000);
        return null;
      } finally {
        accountState.syncInFlight = null;
      }
    })();
    return accountState.syncInFlight;
  }

  async function queueSync() {
    if (!accountState.loggedIn) return;
    accountState.dirty = true;
    if (accountState.syncRetryTimer) return;
    accountState.syncRetryTimer = setTimeout(() => {
      accountState.syncRetryTimer = null;
      syncNow();
    }, 700);
  }

  async function logoutAccount() {
    try { await accountRequest('/api/auth/logout', {}); } catch (error) {}
    accountState.loggedIn = false;
    accountState.user = null;
    accountState.syncRevision = 0;
    showAccountView();
    setSyncStatus('本地保存', '');
    APP.showToast('已退出账户，本地进度仍保留。');
  }

  function openDeleteAccountConfirm() {
    if (!accountState.loggedIn) return;
    const error = document.querySelector('#deleteAccountError');
    if (error) error.textContent = '';
    document.querySelector('#deleteAccountModal')?.classList.remove('hidden');
  }

  function closeDeleteAccountConfirm() {
    document.querySelector('#deleteAccountModal')?.classList.add('hidden');
  }

  function openLegalView(kind = 'privacy') {
    const content = LEGAL_SUMMARIES[kind] || LEGAL_SUMMARIES.privacy;
    const modal = document.querySelector('#legalViewModal');
    if (!modal) return;
    document.querySelector('#legalViewEyebrow').textContent = content.eyebrow;
    document.querySelector('#legalViewTitle').textContent = content.title;
    document.querySelector('#legalViewBody').innerHTML = content.items.map(([title, body]) => `<section><strong>${escapeUi(title)}</strong><p>${escapeUi(body)}</p></section>`).join('');
    modal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeLegalView() {
    document.querySelector('#legalViewModal')?.classList.add('hidden');
    document.body.style.overflow = document.querySelector('.modal-backdrop:not(.hidden)') ? 'hidden' : '';
  }

  async function deleteAccount() {
    if (!accountState.loggedIn) return;
    const confirmButton = document.querySelector('#confirmDeleteAccount');
    const errorBox = document.querySelector('#deleteAccountError');
    if (confirmButton) {
      confirmButton.disabled = true;
      confirmButton.textContent = '正在删除…';
    }
    if (errorBox) errorBox.textContent = '';
    try {
      await accountRequest('/api/auth/delete', { confirmation: 'DELETE' });
      accountState.loggedIn = false;
      accountState.user = null;
      accountState.syncRevision = 0;
      closeDeleteAccountConfirm();
      closeAccount();
      showAccountView();
      setSyncStatus('本地保存', '');
      APP.showToast('账户与云端进度已删除，本机练习记录仍保留。');
    } catch (error) {
      if (errorBox) errorBox.textContent = error.message || '删除失败，请稍后再试。';
    } finally {
      if (confirmButton) {
        confirmButton.disabled = false;
        confirmButton.textContent = '永久删除';
      }
    }
  }

  async function refreshAccountSummary() {
    setSyncStatus(accountState.loggedIn ? '已同步' : '本地保存', accountState.loggedIn ? 'synced' : '');
  }

  function openAccount() {
    showAccountView();
    document.querySelector('#accountModal')?.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    if (!accountState.loggedIn) setAccountMode(accountState.mode);
    refresh();
  }

  function closeAccount() {
    document.querySelector('#accountModal')?.classList.add('hidden');
    document.body.style.overflow = '';
  }

  async function init() {
    if (STATIC_HOST) {
      window.PIANO_BACKEND_AVAILABLE = false;
      bindEvents();
      APP.renderAll();
      updateProgressDisplay();
      const page = (location.hash || '#today').replace('#', '');
      APP.updateNav(page==='stats'?'stats':'today');
      return;
    }

    try {
      const health = await fetch('/api/health', { cache: 'no-store' });
      window.PIANO_BACKEND_AVAILABLE = health.ok;
    } catch (error) {
      window.PIANO_BACKEND_AVAILABLE = false;
    }

    bindEvents();
    APP.renderAll();
    updateProgressDisplay();
    const page = (location.hash || '#today').replace('#', '');
    APP.updateNav(page==='stats'?'stats':'today');

    if (window.PIANO_BACKEND_AVAILABLE) {
      await refresh();
    } else {
      setSyncStatus('本地保存', '');
    }
  }

  init();
})();
