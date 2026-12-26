const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const NOTE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4h11a2 2 0 0 1 2 2v14H7z"/><path d="M7 4a2 2 0 0 0-2 2v14h2M10 8h6M10 12h6M10 16h4"/></svg><span class="note-dot" aria-hidden="true"></span>';
const STAR_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.2 1 5.9-5.2-2.7-5.2 2.7 1-5.9-4.3-4.2 5.9-.9L12 3.5Z"/></svg>';
const AI_KEY_STORE = 'cpa_deepseek_key_v1';
const AI_THREADS_STORE = 'cpa_ai_threads_v1';
const SETUP_STORE = 'cpa_setup_v1';
const ACTIVE_QUIZ_STORE = 'cpa_active_quiz_v1';
const REMINDER_STORE = 'cpa_checkin_reminder_v1';

const state = {
  view: 'practice',
  banks: [],
  stats: null,
  meta: null,
  setup: { bankId: '', chapter: '', type: '', count: 10, mode: 'random', examMinutes: 60 },
  selectedTypes: new Set(),
  quiz: null,
  index: 0,
  selected: new Set(),
  submitted: false,
  results: [],
  noteTarget: null,
  wrongItems: [],
  favorites: [],
  favoritesTotal: 0,
  searchResults: [],
  searchTotal: 0,
  statsBankId: '',
  examHistory: [],
  examHistoryLoaded: false,
  examResultShownFor: '',
  pendingImport: null,
  resumableSnapshot: null,
  saveTimer: null,
  reminder: { enabled: false, time: '20:00', lastDate: '' },
  reminderTimer: null,
  checkin: null,
  checkinLoaded: false,
  assistantTab: 'notes',
  aiSource: 'quiz',
  aiSettingsOpen: false,
  aiGenerating: false,
  aiAbort: null,
  aiThreads: null,
  aiMessages: [],
  aiMessagesKey: null,
  aiErrorText: '',
  aiKeyStatusText: '',
  aiKeyStatusType: '',
  examAnswers: {},
  examSubmitted: false,
  examDeadline: 0,
  examTimer: null,
  examSubmitting: false,
  examSubjective: {},
  reviewMode: null,
  resumeIndex: 0,
  reviewFromResult: false,
};

const VIEW_META = {
  practice: ['', '练习', '今天打算解决哪个章节？'],
  wrong: ['', '错题', '连续答对 2 次或手动标记后移出。'],
  banks: ['', '题库', '上传 DOCX / PDF / JSON，查看题库。'],
  favorites: ['', '收藏', '把容易忘、容易错、需要反复看的题标星，集中复习。'],
  search: ['', '搜索', '搜索题干、选项、解析和笔记。'],
  stats: ['', '进度', '按题库查看题型、章节正确率与考试记录。'],
  data: ['', '数据与备份', '导出、导入与清空练习记录。'],
  me: ['', '我的', '学习设置、题库与数据。'],
  reminders: ['', '学习提醒', '提醒由手机系统在本地调度，离线也会提醒。'],
};

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

async function api(url, options = {}) {
  const res = await fetch(url, options);
  let data = {};
  try { data = await res.json(); } catch (_) {}
  if (!res.ok) {
    const detail = data.detail || data.message || '请求失败';
    throw new Error(typeof detail === 'string' ? detail : JSON.stringify(detail));
  }
  return data;
}

function toast(message, type = 'info') {
  const wrap = $('#toastWrap');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  wrap.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(6px)';
    el.style.transition = '.2s ease';
    setTimeout(() => el.remove(), 220);
  }, 3200);
}

function setView(view) {
  state.view = view;
  document.body.dataset.view = view;
  const navGroup = ['me', 'banks', 'search', 'data', 'reminders'].includes(view) ? 'me' : (view === 'favorites' ? 'wrong' : view);
  $$('.nav-item').forEach(btn => btn.classList.toggle('active', btn.dataset.view === navGroup));
  $$('.view').forEach(el => el.classList.toggle('active', el.id === `view-${view}`));
  const [, title, sub] = VIEW_META[view];
  $('#pageTitle').textContent = title;
  $('#pageSub').textContent = sub;
  const rootViews = ['practice', 'wrong', 'favorites', 'stats', 'me'];
  document.body.classList.toggle('v2-tabbar-on', rootViews.includes(view));
  const back = $('#v2Back');
  if (back) back.classList.toggle('hidden', !['banks', 'search', 'data', 'reminders'].includes(view));
  $$('[data-wrong-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.wrongTab === view)));
  if (view !== 'practice' && typeof window.closeV2Setup === 'function') window.closeV2Setup();
  if (view === 'practice') updatePracticeHero();
  if (view === 'wrong') loadWrongFilters().then(loadWrong);
  if (view === 'favorites') loadFavorites();
  if (view === 'search') initSearchPage();
  if (view === 'stats') {
    renderStatsView();
    loadExamHistory();
  }
  if (view === 'data') renderDataView();
  if (view === 'me') initMeView();
  if (view === 'reminders') initRemindersView();
  window.scrollTo(0, 0);
}

function accuracyText(value, attempts) {
  return attempts ? `${value}%` : '--';
}

function loadSavedSetup() {
  try {
    const raw = localStorage.getItem(SETUP_STORE);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (!saved || typeof saved !== 'object') return;
    const s = saved.setup || {};
    state.setup = {
      bankId: s.bankId != null ? String(s.bankId) : '',
      chapter: s.chapter || '',
      type: '',
      count: Math.max(1, Math.min(100, Number(s.count) || 10)),
      mode: ['random', 'exam', 'weak'].includes(s.mode) ? s.mode : 'random',
      examMinutes: Math.max(1, Math.min(300, Number(s.examMinutes) || 60)),
    };
    state.selectedTypes = new Set(Array.isArray(saved.selectedTypes) ? saved.selectedTypes : []);
  } catch (_) {}
}

function saveSetupState() {
  try {
    localStorage.setItem(SETUP_STORE, JSON.stringify({
      setup: state.setup,
      selectedTypes: [...state.selectedTypes],
    }));
  } catch (_) {}
}

function loadActiveSnapshot() {
  try {
    const raw = localStorage.getItem(ACTIVE_QUIZ_STORE);
    if (!raw) return null;
    const snap = JSON.parse(raw);
    if (!snap || snap.version !== 1 || !snap.quiz || !Array.isArray(snap.quiz.questions)) return null;
    return snap;
  } catch (_) {
    return null;
  }
}

function saveActiveQuiz() {
  if (!state.quiz) return;
  if (!$('#quizLayer') || $('#quizLayer').classList.contains('hidden')) return;
  if (!$('#quizResult') || !$('#quizResult').classList.contains('hidden')) return;
  if (state.examResultShownFor && state.examResultShownFor === state.quiz.session_id) return;
  try {
    const snapshot = {
      version: 1,
      savedAt: Date.now(),
      quiz: state.quiz,
      index: state.index,
      selected: [...state.selected],
      submitted: state.submitted,
      results: state.results,
      examAnswers: state.examAnswers,
      examSubmitted: state.examSubmitted,
      examDeadline: state.examDeadline,
      examSubjective: state.examSubjective,
      reviewMode: state.reviewMode,
      resumeIndex: state.resumeIndex,
      reviewFromResult: state.reviewFromResult,
    };
    localStorage.setItem(ACTIVE_QUIZ_STORE, JSON.stringify(snapshot));
  } catch (_) {}
}

function queueSaveActiveQuiz() {
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(saveActiveQuiz, 180);
}

function hideResumeBanner() {
  const banner = $('#resumeBanner');
  if (banner) banner.classList.add('hidden');
}

function clearActiveSnapshot() {
  clearTimeout(state.saveTimer);
  state.saveTimer = null;
  state.resumableSnapshot = null;
  try { localStorage.removeItem(ACTIVE_QUIZ_STORE); } catch (_) {}
  hideResumeBanner();
}

function showResumeBanner(snapshot) {
  const banner = $('#resumeBanner');
  if (!banner || !snapshot) return;
  state.resumableSnapshot = snapshot;
  const quiz = snapshot.quiz || {};
  const total = Number(quiz.total) || quiz.questions?.length || 0;
  const isExam = quiz.mode === 'exam';
  const answered = (snapshot.results || []).length + Object.values(snapshot.examAnswers || {})
    .filter(v => v && (v.chosen || String(v.text || '').trim())).length;
  let title = '上次练习还没做完';
  let desc = '';
  if (isExam && snapshot.examSubmitted) {
    const pending = (quiz.questions || []).filter(q =>
      !isObjective(q.qtype) && !(snapshot.results || []).some(r => r.q && r.q.id === q.id)
    ).length;
    title = '上次模拟考试还有主观题待自评';
    desc = pending ? `还有 ${pending} 道主观题未自评，继续完成后查看成绩。` : '继续查看考试结果。';
  } else if (isExam) {
    const remainingMs = Math.max(0, (snapshot.examDeadline || 0) - Date.now());
    const mins = Math.ceil(remainingMs / 60000);
    title = '上次模拟考试还没做完';
    desc = remainingMs > 0
      ? `已答 ${answered} / ${total} 题，剩余约 ${mins} 分钟；继续后倒计时接着走。`
      : `已答 ${answered} / ${total} 题，考试时间已到，继续后将自动交卷。`;
  } else {
    desc = `已答 ${Math.min(answered, total)} / ${total} 题，继续上次的进度。`;
  }
  $('#resumeTitle').textContent = title;
  $('#resumeDesc').textContent = desc;
  banner.classList.remove('hidden');
}

function restoreActiveSnapshot(snapshot) {
  if (!snapshot) return;
  const s = snapshot;
  state.quiz = s.quiz;
  state.index = Number(s.index) || 0;
  state.selected = new Set(s.selected || []);
  state.submitted = !!s.submitted;
  state.results = s.results || [];
  state.examAnswers = s.examAnswers || {};
  state.examSubmitted = !!s.examSubmitted;
  state.examDeadline = Number(s.examDeadline) || 0;
  state.examSubjective = s.examSubjective || {};
  state.reviewMode = s.reviewMode || null;
  state.resumeIndex = Number(s.resumeIndex) || 0;
  state.reviewFromResult = !!s.reviewFromResult;
  if (state.quiz.mode !== 'exam' && !state.examSubmitted) {
    const currentQ = state.quiz.questions?.[state.index];
    if (currentQ && resultForQ(currentQ.id)) state.reviewMode = 'practice';
  }
  state.examSubmitting = false;
  hideResumeBanner();
  showQuiz();
  renderQuestion();
  if (state.quiz.mode === 'exam' && !state.examSubmitted) {
    if (state.examDeadline > Date.now()) {
      startExamTimer();
    } else {
      clearExamTimer();
      toast('考试时间已到，正在自动交卷…', 'info');
      setTimeout(() => submitExam(true), 80);
    }
  }
}

function renderCheckin() {
  const data = state.checkin;
  if (!data) return;
  const today = data.today || {};
  const goal = Number(data.goal) || 20;
  const count = Number(today.questions) || 0;
  $('#checkinStreak').textContent = data.current_streak || 0;
  $('#checkinToday').textContent = `今日 ${count} / ${goal} 题`;
  const status = $('#checkinStatus');
  status.textContent = today.checked_in
    ? '已打卡'
    : `还差 ${Math.max(0, goal - count)} 题`;
  status.classList.toggle('pending', !today.checked_in);
  const bar = $('#checkinBar');
  if (bar) bar.style.width = `${Math.min(100, Math.round(count / goal * 100))}%`;
  const longest = $('#checkinLongest');
  if (longest) longest.textContent = `最长连续 ${data.longest_streak || 0} 天`;
  $('#checkinCard').classList.toggle('checked', !!today.checked_in);
  const ovStreak = $('#ovStreak');
  if (ovStreak) ovStreak.textContent = data.current_streak || 0;

  const goalInput = $('#checkinGoalInput');
  if (goalInput) goalInput.value = String(goal);

  const badges = $('#checkinBadges');
  if (badges) {
    badges.innerHTML = (data.badges || []).map(b =>
      `<span class="checkin-badge ${b.reached ? 'reached' : ''}">${b.days} 天</span>`
    ).join('');
  }
  const calendar = $('#checkinCalendar');
  if (calendar) {
    const cells = data.calendar || [];
    const caption = $('#checkinCalendarCaption');
    if (caption && cells.length) {
      const fmt = (raw) => {
        const [y, m, d] = raw.split('-');
        return `${y}年${Number(m)}月${Number(d)}日`;
      };
      caption.textContent = `${fmt(cells[0].date)} — ${fmt(cells[cells.length - 1].date)}`;
    }
    calendar.innerHTML = (data.calendar || []).map(cell => {
      const day = cell.date.slice(-2);
      const label = cell.future
        ? `${cell.date} · 未来`
        : `${cell.date} · 答 ${cell.questions || 0} 题${cell.checked ? ' · 已打卡' : ''}`;
      return `<span class="checkin-cell level-${cell.level || 0}${cell.checked ? ' checked' : ''}${cell.future ? ' future' : ''}${today.date === cell.date ? ' today' : ''}" title="${esc(label)}">${day}</span>`;
    }).join('');
  }
  const makeup = data.makeup || {};
  const makeupBtn = $('#checkinMakeupBtn');
  if (makeupBtn) {
    makeupBtn.disabled = !makeup.available;
    makeupBtn.textContent = makeup.used
      ? '本月已补签'
      : makeup.yesterday_checked
        ? '昨天已打卡'
        : '补签昨天';
  }
}

async function loadCheckin() {
  try {
    const wasChecked = !!state.checkin?.today?.checked_in;
    const data = await api('/api/checkin');
    state.checkin = data;
    renderCheckin();
    if (state.checkinLoaded && !wasChecked && data.today?.checked_in) {
      const streak = data.current_streak || 0;
      if ([7, 30, 100].includes(streak)) {
        toast(`连续 ${streak} 天打卡，达成里程碑！`, 'ok');
      } else {
        toast(`今日打卡成功！连续 ${streak} 天`, 'ok');
      }
    }
    state.checkinLoaded = true;
  } catch (_) {}
}

function loadReminderSetting() {
  try {
    const raw = localStorage.getItem(REMINDER_STORE);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object') {
      state.reminder = {
        enabled: !!parsed.enabled,
        time: /^\d{2}:\d{2}$/.test(parsed.time || '') ? parsed.time : '20:00',
        lastDate: parsed.lastDate || '',
      };
    }
  } catch (_) {}
  renderReminderSetting();
}

function saveReminderSetting() {
  try { localStorage.setItem(REMINDER_STORE, JSON.stringify(state.reminder)); } catch (_) {}
}

function renderReminderSetting() {
  const input = $('#checkinReminderTime');
  const btn = $('#checkinReminderToggle');
  const hint = $('#checkinReminderHint');
  if (input) input.value = state.reminder.time || '20:00';
  if (btn) btn.textContent = state.reminder.enabled ? '关闭提醒' : '开启提醒';
  if (hint) {
    hint.textContent = state.reminder.enabled
      ? `每天 ${state.reminder.time} 提醒（需页面保持打开）`
      : '仅在本页打开时提醒';
  }
}

async function toggleReminder() {
  if (state.reminder.enabled) {
    state.reminder.enabled = false;
    saveReminderSetting();
    renderReminderSetting();
    toast('已关闭每日提醒', 'info');
    return;
  }
  if (!('Notification' in window)) {
    toast('当前浏览器不支持桌面通知', 'bad');
    return;
  }
  let permission = Notification.permission;
  if (permission === 'default') {
    try { permission = await Notification.requestPermission(); } catch (_) {}
  }
  if (permission !== 'granted') {
    toast('浏览器未允许通知；请在地址栏左侧开启通知权限', 'bad');
    return;
  }
  state.reminder.enabled = true;
  saveReminderSetting();
  renderReminderSetting();
  toast(`已开启每日提醒：${state.reminder.time}`, 'ok');
  checkReminder();
}

function checkReminder() {
  if (!state.reminder.enabled || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  const now = new Date();
  const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const today = state.checkin?.today?.date;
  if (!today || hhmm !== state.reminder.time) return;
  if (state.checkin?.today?.checked_in || state.reminder.lastDate === today) return;
  state.reminder.lastDate = today;
  saveReminderSetting();
  const remaining = state.checkin?.today?.remaining ?? 0;
  try {
    const notice = new Notification('题海 · 今日还没打卡', {
      body: remaining > 0 ? `今天还差 ${remaining} 题，做完就能打卡。` : '今天的学习目标还没完成。',
      tag: 'checkin-reminder',
    });
    notice.onclick = () => { window.focus(); notice.close(); };
  } catch (_) {}
}

function startReminderTimer() {
  if (state.reminderTimer) return;
  state.reminderTimer = setInterval(checkReminder, 30000);
}

function renderStats() {
  const t = state.stats?.total || {};
  const setText = (sel, value) => {
    const el = $(sel);
    if (el) el.textContent = value;
  };
  setText('#ovWrong', t.wrong_active ?? 0);
  setText('#ovAttempts', t.attempts ?? 0);
  setText('#ovAccuracy', t.attempts ? (t.accuracy ?? 0) : '--');
  setText('#ovStreak', state.checkin?.current_streak ?? 0);
  $('#navWrong').textContent = t.wrong_active ?? 0;
  $('#navWrong').style.display = (t.wrong_active ?? 0) > 0 ? 'grid' : 'none';
  const tabBadge = $('#tabWrongBadge');
  if (tabBadge) {
    tabBadge.textContent = t.wrong_active ?? 0;
    tabBadge.classList.toggle('hidden', !(t.wrong_active > 0));
  }
}

function renderBankSelects() {
  const current = state.setup.bankId;
  const setup = $('#setupBank');
  setup.innerHTML = '<option value="">选择题库</option>' + state.banks.map(b =>
    `<option value="${b.id}">${esc(b.name)}（${b.question_count} 题${b.subjective ? ' · 含主观题' : ''}）</option>`
  ).join('');
  setup.value = state.banks.some(b => String(b.id) === String(current)) ? String(current) : '';

  const filter = $('#wrongBankFilter');
  const oldFilter = filter.value;
  filter.innerHTML = '<option value="">全部题库</option>' + state.banks.map(b =>
    `<option value="${b.id}">${esc(b.name)}</option>`
  ).join('');
  filter.value = state.banks.some(b => String(b.id) === oldFilter) ? oldFilter : '';

  const hasBanks = state.banks.length > 0;
  $('#startQuiz').disabled = !hasBanks;
  const countSel = $('#setupCount');
  if (countSel) {
    if (![...countSel.options].some(o => Number(o.value) === Number(state.setup.count))) {
      countSel.add(new Option(`${state.setup.count} 题`, String(state.setup.count)));
    }
    countSel.value = String(state.setup.count);
  }
  const examInput = $('#setupExamMinutes');
  if (examInput) examInput.value = String(state.setup.examMinutes);
  if (!hasBanks) {
    $('#setupBank').innerHTML = '<option value="">先上传一个题库</option>';
  }
}

function renderBankList() {
  const wrap = $('#bankList');
  if (!state.banks.length) {
    wrap.innerHTML = `<div class="empty"><strong>题库还是空的</strong><span>在上方选择题库文件，支持 .docx / .doc / .pdf / .json / .txt / .md。</span></div>`;
    return;
  }
  wrap.innerHTML = state.banks.map(b => `
    <div class="bank-row">
      <div class="icon">${esc((b.name || '题').slice(0, 1))}</div>
      <div class="info">
        <strong>${esc(b.name)}</strong>
        <small>${b.question_count} 题${b.subjective ? ' · 含主观题' : ''} · 导入于 ${esc(b.created_at || '')}</small>
      </div>
      <div class="metrics">
        <div><strong>${b.question_count}</strong><small>题目</small></div>
        <div><strong>${b.attempts || 0}</strong><small>作答</small></div>
        <div><strong>${accuracyText(b.accuracy, b.attempts)}</strong><small>正确率</small></div>
      </div>
      <div class="actions">
        <button class="btn btn-ghost" data-bank-practice="${b.id}">练这库</button>
        <button class="btn btn-ghost" data-bank-delete="${b.id}">删除</button>
      </div>
    </div>
  `).join('');
}

async function refresh() {
  const [banks, stats] = await Promise.all([api('/api/banks'), api('/api/stats')]);
  state.banks = banks.banks;
  state.stats = stats;
  renderStats();
  renderBankSelects();
  renderBankList();
  if (state.setup.bankId && !state.banks.some(b => String(b.id) === String(state.setup.bankId))) {
    state.setup.bankId = '';
  }
  if (!state.setup.bankId && state.banks.length) {
    state.setup.bankId = String(state.banks[0].id);
    $('#setupBank').value = state.setup.bankId;
  }
  if (state.setup.bankId) await loadMeta(state.setup.bankId);
  saveSetupState();
  await loadCheckin();
  updatePracticeHero();
  if (state.view === 'wrong') loadWrongFilters().then(loadWrong);
  if (state.view === 'search') initSearchPage();
  if (state.view === 'stats') {
    renderStatsView();
    loadExamHistory();
  }
}

function renderTypePicker(types = []) {
  const picker = $('#typePicker');
  if (!picker) return;
  const allActive = state.selectedTypes.size === 0;
  picker.innerHTML = `<button type="button" class="type-toggle ${allActive ? 'active' : ''}" data-type="">全部题型</button>` +
    (types || []).map(t =>
      `<button type="button" class="type-toggle ${state.selectedTypes.has(t.qtype) ? 'active' : ''}" data-type="${esc(t.qtype)}">${esc(t.qtype)}<small>${t.count}</small></button>`
    ).join('');
}

function updateExamSetupVisibility() {
  const field = $('#examTimeField');
  if (field) field.classList.toggle('hidden', state.setup.mode !== 'exam');
}

function applyStartButtonLabel() {
  const btn = $('#startQuiz');
  if (!btn) return;
  if (!state.banks.length) {
    btn.textContent = '导入题库';
    return;
  }
  const count = Number(state.setup.count) || 10;
  const label = state.setup.mode === 'exam' ? '开始模拟考试' : `开始 ${count} 题`;
  btn.innerHTML = `${label} <span class="arrow">→</span>`;
  const sheetStart = $('#v2SheetStart');
  if (sheetStart) sheetStart.innerHTML = `${label} <span aria-hidden="true">→</span>`;
}

function updatePracticeHero() {
  const bank = state.banks.find(b => String(b.id) === String(state.setup.bankId));
  const hasBank = !!bank;
  document.body.classList.toggle('v2-no-bank', !hasBank);
  const mode = state.setup.mode || 'random';
  const count = Number(state.setup.count) || 10;
  const examMinutes = Math.max(1, Number(state.setup.examMinutes) || 60);
  const total = bank?.question_count || 0;
  const todayCount = $('#v2TodayCount');
  if (todayCount) todayCount.textContent = count;

  const setText = (sel, value) => {
    const el = $(sel);
    if (el) el.textContent = value;
  };
  $$('#modeGrid .seg').forEach(btn => {
    const active = btn.dataset.mode === mode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });

  const modeBlock = $('#heroModeBlock');
  const settingsPanel = $('#settingsPanel');
  const start = $('#startQuiz');

  if (!hasBank) {
    setText('#heroTitle', '还没有题库');
    setText('#heroSub', '导入 DOCX、PDF 或 JSON，开始第一组练习。');
    if (modeBlock) modeBlock.classList.add('hidden');
    if (settingsPanel) settingsPanel.classList.add('hidden');
    if (start) start.disabled = false;
    setText('#heroTime', '支持 .docx / .pdf / .json / .txt / .md');
    applyStartButtonLabel();
    return;
  }

  if (modeBlock) modeBlock.classList.remove('hidden');
  if (settingsPanel) settingsPanel.classList.remove('hidden');

  if (mode === 'exam') {
    setText('#heroTitle', '开始今天的模拟考试');
    setText('#heroSub', `从 ${total} 道题中抽 ${count} 题，限时 ${examMinutes} 分钟`);
    setText('#heroTime', '交卷后统一评分');
  } else if (mode === 'weak') {
    setText('#heroTitle', '开始薄弱点专练');
    setText('#heroSub', `优先抽错得多的题，共 ${count} 题`);
    setText('#heroTime', '优先薄弱章节');
  } else {
    setText('#heroTitle', '开始今天的练习');
    setText('#heroSub', `从 ${total} 道题中抽 ${count} 题，约 ${Math.max(1, Math.round(count * 0.5))} 分钟`);
    setText('#heroTime', '不限制时间');
  }
  applyStartButtonLabel();
}

async function loadMeta(bankId) {
  if (!bankId) {
    state.meta = null;
    $('#setupChapter').innerHTML = '<option value="">全部章节</option>';
    renderTypePicker([]);
    updatePracticeHero();
    return;
  }
  try {
    state.meta = await api(`/api/banks/${bankId}/meta`);
    const chapter = $('#setupChapter');
    const current = state.setup.chapter || '';
    chapter.innerHTML = '<option value="">全部章节</option>' + state.meta.chapters.map(c =>
      `<option value="${esc(c.chapter)}">${esc(c.chapter)}（${c.count}）</option>`
    ).join('');
    const validChapter = state.meta.chapters.some(c => c.chapter === current);
    chapter.value = validChapter ? current : '';
    state.setup.chapter = validChapter ? current : '';

    const types = state.meta.types || [];
    const validTypes = new Set(types.map(t => t.qtype));
    for (const t of [...state.selectedTypes]) {
      if (!validTypes.has(t)) state.selectedTypes.delete(t);
    }
    renderTypePicker(types);
    state.setup.type = '';
  } catch (err) {
    toast(err.message, 'bad');
  }
  updatePracticeHero();
}

async function loadWrongFilters() {
  const bank = $('#wrongBankFilter').value;
  const params = new URLSearchParams();
  if (bank) params.set('bank_id', bank);
  try {
    const data = await api(`/api/wrong/meta?${params.toString()}`);
    const chapter = $('#wrongChapterFilter');
    const oldChapter = chapter.value;
    chapter.innerHTML = '<option value="">全部章节</option>' + (data.chapters || []).map(c =>
      `<option value="${esc(c.chapter)}">${esc(c.chapter)}（${c.count}）</option>`
    ).join('');
    chapter.value = (data.chapters || []).some(c => c.chapter === oldChapter) ? oldChapter : '';

    const type = $('#wrongTypeFilter');
    const oldType = type.value;
    type.innerHTML = '<option value="">全部题型</option>' + (data.types || []).map(t =>
      `<option value="${esc(t.qtype)}">${esc(t.qtype)}（${t.count}）</option>`
    ).join('');
    type.value = (data.types || []).some(t => t.qtype === oldType) ? oldType : '';
  } catch (err) {
    toast(err.message, 'bad');
  }
}

async function loadWrong() {
  const wrap = $('#wrongList');
  wrap.innerHTML = '<div class="empty"><strong>正在加载错题…</strong></div>';
  const params = new URLSearchParams();
  if ($('#wrongBankFilter').value) params.set('bank_id', $('#wrongBankFilter').value);
  if ($('#wrongChapterFilter').value) params.set('chapter', $('#wrongChapterFilter').value);
  if ($('#wrongTypeFilter').value) params.set('qtype', $('#wrongTypeFilter').value);
  if ($('#showMastered').checked) params.set('include_mastered', 'true');
  try {
    const data = await api(`/api/wrong?${params.toString()}`);
    state.wrongItems = data.questions || [];
    const view = $('#view-wrong');
    if (view) view.classList.toggle('v2-empty', !data.questions.length);
    const startBtn = $('#practiceAllWrong');
    if (startBtn) startBtn.innerHTML = `开始复习 ${data.questions.length} 题 <span aria-hidden="true">→</span>`;
    if (!data.questions.length) {
      wrap.innerHTML = `<div class="empty">
        <strong>${$('#showMastered').checked ? '错题本还是空的' : '没有待攻克的错题'}</strong>
        <span>做错的题会自动收进来；连续答对 2 次或手动标记后会移出。</span>
      </div>`;
      return;
    }
    wrap.innerHTML = data.questions.map(q => wrongCard(q)).join('');
  } catch (err) {
    const view = $('#view-wrong');
    if (view) view.classList.remove('v2-empty');
    wrap.innerHTML = `<div class="empty"><strong>加载失败</strong><span>${esc(err.message)}</span></div>`;
  }
}

function studyCard(q) {
  const star = q.is_favorite ? 'active' : '';
  const note = q.note
    ? `<div class="study-note"><b>笔记：</b>${esc(q.note)}</div>`
    : '';
  return `<article class="wrong-card study-card" data-study-qid="${q.id}">
    <div class="wrong-head">
      <span class="badge">${esc(q.qtype)}</span>
      <span class="muted">${esc(q.bank_name || '')} · ${esc(q.chapter || '未分章')}</span>
      <button class="star-btn ${star}" data-study-favorite type="button" title="收藏重点题" aria-label="收藏重点题">${STAR_ICON}</button>
    </div>
    <div class="wrong-stem">${esc(q.stem)}</div>
    ${optionLines(q)}
    <div class="wrong-actions">
      <button class="btn btn-ghost" data-study-toggle type="button">查看答案与解析</button>
      <button class="btn btn-primary" data-study-practice type="button">练这题</button>
    </div>
    <div class="wrong-detail hidden">
      <div><b>正确答案：</b><span class="correct-opt">${esc(formatAnswer(q.answer, q.qtype))}</span></div>
      <div style="margin-top:5px"><b>解析：</b>${esc(explainText(q))}</div>
      ${note}
      <div class="wrong-extra-actions">
        <button class="btn btn-ghost" data-study-ai type="button">AI 老师</button>
      </div>
    </div>
  </article>`;
}

async function loadFavorites(append = false) {
  const wrap = $('#favoriteList');
  if (!wrap) return;
  const more = $('#favoritesMore');
  if (!append) {
    state.favorites = [];
    wrap.innerHTML = '<div class="empty"><strong>正在加载收藏…</strong></div>';
    if (more) more.innerHTML = '';
  }
  const offset = append ? state.favorites.length : 0;
  try {
    const data = await api(`/api/search?favorite_only=true&limit=50&offset=${offset}`);
    state.favoritesTotal = data.total || 0;
    const incoming = data.questions || [];
    state.favorites = append ? [...state.favorites, ...incoming] : incoming;
    $('#practiceFavorites').disabled = !state.favoritesTotal;
    const favView = $('#view-favorites');
    if (favView) favView.classList.toggle('v2-empty', !state.favoritesTotal);
    const favBtn = $('#practiceFavorites');
    if (favBtn) favBtn.innerHTML = `练收藏题 ${state.favoritesTotal || ''} <span aria-hidden="true">→</span>`;
    if (!state.favorites.length) {
      wrap.innerHTML = '<div class="empty"><strong>还没有收藏题</strong><span>在题目、错题本或搜索页点星标，把重点题收进来。</span></div>';
      return;
    }
    wrap.innerHTML = state.favorites.map(studyCard).join('');
    if (more) {
      more.innerHTML = state.favorites.length < state.favoritesTotal
        ? `<button class="btn btn-ghost" id="favoritesLoadMore" type="button">加载更多（还剩 ${state.favoritesTotal - state.favorites.length} 题）</button>`
        : '';
    }
  } catch (err) {
    wrap.innerHTML = `<div class="empty"><strong>加载失败</strong><span>${esc(err.message)}</span></div>`;
  }
}

const SEARCH_TYPES = ['判断题', '单选题', '多选题', '填空题', '简答题', '综合题', '案例分析题'];

function fillSearchBankFilter() {
  const sel = $('#searchBankFilter');
  if (!sel || sel.options.length > 1) return;
  sel.innerHTML = '<option value="">全部题库</option>' + state.banks.map(b =>
    `<option value="${b.id}">${esc(b.name)}（${b.question_count}）</option>`
  ).join('');
}

async function loadSearchChapterFilter() {
  const bankId = $('#searchBankFilter').value;
  const sel = $('#searchChapterFilter');
  const old = sel.value;
  if (!bankId) {
    sel.innerHTML = '<option value="">全部章节</option>';
    return;
  }
  try {
    const meta = await api(`/api/banks/${bankId}/meta`);
    sel.innerHTML = '<option value="">全部章节</option>' + (meta.chapters || []).map(c =>
      `<option value="${esc(c.chapter)}">${esc(c.chapter)}（${c.count}）</option>`
    ).join('');
    sel.value = (meta.chapters || []).some(c => c.chapter === old) ? old : '';
  } catch (_) {
    sel.innerHTML = '<option value="">全部章节</option>';
  }
}

async function initSearchPage() {
  fillSearchBankFilter();
  const typeSel = $('#searchTypeFilter');
  if (typeSel.options.length <= 1) {
    typeSel.innerHTML = '<option value="">全部题型</option>' + SEARCH_TYPES.map(t =>
      `<option value="${t}">${t}</option>`
    ).join('');
  }
  await loadSearchChapterFilter();
}

function renderSearchResults() {
  const wrap = $('#searchResults');
  const summary = $('#searchSummary');
  const more = $('#searchMore');
  if (!state.searchResults.length) {
    wrap.innerHTML = '<div class="empty"><strong>没有找到题目</strong><span>换个关键词，或减少筛选条件试试。</span></div>';
    summary.textContent = '没有找到匹配的题目。';
    if (more) more.innerHTML = '';
    return;
  }
  const total = Math.max(state.searchTotal, state.searchResults.length);
  summary.textContent = state.searchResults.length < total
    ? `共找到 ${total} 道题，已显示 ${state.searchResults.length} 道`
    : `找到 ${total} 道题`;
  wrap.innerHTML = state.searchResults.map(studyCard).join('');
  if (more) {
    more.innerHTML = state.searchResults.length < total
      ? `<button class="btn btn-ghost" id="searchLoadMore" type="button">加载更多（还剩 ${total - state.searchResults.length} 题）</button>`
      : '';
  }
}

async function runSearch(append = false) {
  const keyword = $('#searchInput').value.trim();
  if (!keyword) {
    state.searchResults = [];
    state.searchTotal = 0;
    $('#searchSummary').textContent = '请输入关键词后搜索。';
    $('#searchResults').innerHTML = '';
    $('#searchMore').innerHTML = '';
    return;
  }
  const offset = append ? state.searchResults.length : 0;
  const params = new URLSearchParams({ q: keyword, limit: '50', offset: String(offset) });
  if ($('#searchBankFilter').value) params.set('bank_id', $('#searchBankFilter').value);
  if ($('#searchChapterFilter').value) params.set('chapter', $('#searchChapterFilter').value);
  if ($('#searchTypeFilter').value) params.set('qtype', $('#searchTypeFilter').value);
  if (!append) {
    state.searchResults = [];
    state.searchTotal = 0;
    $('#searchResults').innerHTML = '<div class="empty"><strong>正在搜索…</strong></div>';
    $('#searchMore').innerHTML = '';
  }
  try {
    const data = await api(`/api/search?${params.toString()}`);
    state.searchTotal = data.total || 0;
    state.searchResults = append
      ? [...state.searchResults, ...(data.questions || [])]
      : (data.questions || []);
    state.searchKeyword = keyword;
    renderSearchResults();
  } catch (err) {
    $('#searchResults').innerHTML = `<div class="empty"><strong>搜索失败</strong><span>${esc(err.message)}</span></div>`;
  }
}

async function refreshSearchResults() {
  if ($('#searchInput').value.trim()) await runSearch();
  else if (state.view === 'favorites') await loadFavorites();
}

function renderDataView() {
  // 数据页的按钮已经绑定事件；这里不需要额外渲染。
}

async function exportLearningData() {
  try {
    const backup = await api('/api/export');
    backup.ai_threads = loadAIThreads();
    downloadBackupFile(backup, 'cpa-quiz-backup');
    toast('备份已导出（不含 API Key）', 'ok');
  } catch (err) {
    toast(err.message, 'bad');
  }
}

function downloadBackupFile(backup, prefix = 'cpa-quiz-backup') {
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const filename = `${prefix}-${stamp}.json`;
  // Android app: save through the native MediaStore bridge so the backup lands
  // in the phone's Downloads folder (blob downloads are unreliable in WebView).
  if (window.TiHaiAndroid && typeof window.TiHaiAndroid.saveBase64 === 'function') {
    try {
      const json = JSON.stringify(backup, null, 2);
      const bytes = new TextEncoder().encode(json);
      let binary = '';
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
      }
      const result = window.TiHaiAndroid.saveBase64(filename, 'application/json', btoa(binary));
      if (String(result || '').startsWith('error')) {
        toast('备份保存失败：' + result, 'bad');
      }
    } catch (err) {
      toast('备份保存失败：' + err.message, 'bad');
    }
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function backupCounts(backup) {
  const d = backup?.data || {};
  const count = (value) => Array.isArray(value) ? value.length : 0;
  return {
    banks: count(d.banks),
    questions: count(d.questions),
    attempts: count(d.attempts),
    wrong: count(d.wrong),
    notes: count(d.notes),
    favorites: count(d.favorites),
    checkins: count(d.checkins),
    exams: count(d.exam_history),
    threads: backup?.ai_threads && typeof backup.ai_threads === 'object'
      ? Object.keys(backup.ai_threads).length
      : 0,
  };
}

function renderImportPreview(backup, current) {
  const incoming = backupCounts(backup);
  const existing = backupCounts(current);
  const rows = [
    ['题库', 'banks', '个'],
    ['题目', 'questions', '道'],
    ['练习记录', 'attempts', '次'],
    ['错题本', 'wrong', '道'],
    ['笔记', 'notes', '条'],
    ['收藏', 'favorites', '道'],
    ['打卡记录', 'checkins', '天'],
    ['模拟考试记录', 'exams', '次'],
    ['AI 对话', 'threads', '个'],
  ];
  $('#importPreviewBody').innerHTML = `
    <div class="import-file-note">将导入备份：${esc(backup.exported_at ? formatExamDate(backup.exported_at) : '未知时间')}</div>
    <table class="import-compare-table">
      <thead><tr><th>数据</th><th>导入后</th><th>当前</th></tr></thead>
      <tbody>
        ${rows.map(([label, key, unit]) => `<tr>
          <td>${esc(label)}</td>
          <td><b>${incoming[key]}</b> ${unit}</td>
          <td>${existing[key]} ${unit}</td>
        </tr>`).join('')}
      </tbody>
    </table>
    <p class="import-warning">导入会覆盖当前数据，且不可撤销。确认后我会先自动下载当前备份。</p>
  `;
}

async function importLearningData(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const backup = JSON.parse(text);
    if (!backup || backup.format !== 'cpa-quiz-backup' || !backup.data) {
      throw new Error('不是本工具导出的备份文件');
    }
    const current = await api('/api/export');
    current.ai_threads = loadAIThreads();
    state.pendingImport = { backup, current };
    renderImportPreview(backup, current);
    $('#importPreviewLayer').classList.remove('hidden');
  } catch (err) {
    toast(err.message, 'bad');
  }
}

function closeImportPreview() {
  $('#importPreviewLayer').classList.add('hidden');
}

async function confirmImport() {
  if (!state.pendingImport) return;
  const { backup, current } = state.pendingImport;
  const btn = $('#importPreviewConfirm');
  if (btn) {
    btn.disabled = true;
    btn.textContent = '正在备份并导入…';
  }
  try {
    downloadBackupFile(current, 'cpa-quiz-backup-before-import');
    await new Promise(resolve => setTimeout(resolve, 350));
    await api('/api/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        format: backup.format,
        version: backup.version || 1,
        data: backup.data,
      }),
    });
    const threads = backup.ai_threads && typeof backup.ai_threads === 'object' ? backup.ai_threads : {};
    try { localStorage.setItem(AI_THREADS_STORE, JSON.stringify(threads)); } catch (_) {}
    state.aiThreads = threads;
    state.pendingImport = null;
    closeImportPreview();
    toast('导入成功，正在刷新…', 'ok');
    setTimeout(() => location.reload(), 800);
  } catch (err) {
    toast(err.message || '导入失败', 'bad');
    if (btn) {
      btn.disabled = false;
      btn.textContent = '下载当前备份并导入';
    }
  }
}

function handleStudyClick(e, items) {
  const card = e.target.closest('.study-card');
  if (!card) return;
  const qid = Number(card.dataset.studyQid);
  const q = (items || []).find(x => x.id === qid);
  if (!q) return;
  const studyToggle = e.target.closest('[data-study-toggle]');
  const studyAction = e.target.closest('button, a');
  if (studyToggle || (!studyAction && !e.target.closest('.wrong-detail'))) {
    const detail = $('.wrong-detail', card);
    detail.classList.toggle('hidden');
    const toggleBtn = $('[data-study-toggle]', card);
    if (toggleBtn) toggleBtn.textContent = detail.classList.contains('hidden') ? '查看答案与解析' : '收起答案';
    return;
  }
  if (e.target.closest('[data-study-favorite]')) {
    toggleFavorite(q);
    return;
  }
  if (e.target.closest('[data-study-practice]')) {
    startQuiz({ questionIds: [qid] });
    return;
  }
  if (e.target.closest('[data-study-ai]')) {
    openAI(q, 'study');
  }
}

function optionLines(q) {
  if (!q.options || !q.options.length) return '';
  return `<div class="wrong-options">${q.options.map(o =>
    `<div><b>${esc(o.key)}.</b> ${esc(o.text)}</div>`
  ).join('')}</div>`;
}

function wrongCard(q) {
  const badge = q.mastered ? '<span class="badge green">已掌握</span>' : `<span class="badge red">错 ${q.wrong_count} 次</span>`;
  return `<article class="wrong-card ${q.mastered ? 'mastered' : ''}" data-qid="${q.id}">
    <div class="wrong-head">
      <span class="badge">${esc(q.qtype)}</span>
      ${badge}
      <span class="muted">${esc(q.bank_name)} · ${esc(q.chapter)}</span>
      <button class="star-btn ${q.is_favorite ? 'active' : ''}" data-wrong-favorite type="button" title="收藏重点题" aria-label="收藏重点题">${STAR_ICON}</button>
      <button class="note-btn note-btn-sm ${q.note ? 'has-note' : ''}" data-wrong-note type="button" title="题目笔记" aria-label="题目笔记">${NOTE_ICON}</button>
    </div>
    <div class="wrong-stem">${esc(q.stem)}</div>
    ${optionLines(q)}
    <div class="wrong-actions">
      <button class="btn btn-ghost" data-wrong-toggle>查看答案与解析</button>
      <button class="btn btn-primary" data-wrong-practice>再练这题</button>
    </div>
    <div class="wrong-detail hidden">
      <div><b>正确答案：</b><span class="correct-opt">${esc(formatAnswer(q.answer, q.qtype))}</span></div>
      <div style="margin-top:5px"><b>解析：</b>${esc(explainText(q))}</div>
      <div class="wrong-extra-actions">
        <button class="btn btn-ghost" data-wrong-master>${q.mastered ? '移回错题本' : '标记已掌握'}</button>
        <button class="btn btn-ghost" data-wrong-ai>AI 老师</button>
      </div>
    </div>
  </article>`;
}

function isObjective(qtype) {
  return ['判断题', '单选题', '多选题'].includes(qtype);
}

function formatAnswer(answer, qtype) {
  if (!isObjective(qtype)) return String(answer || '');
  if (qtype === '判断题') return answer;
  return String(answer || '').split('').join('、');
}

function fallbackExplain(qtype, answer, options = []) {
  if (qtype === '判断题') {
    return `题库未提供详细解析。本题判断为“${answer}”，请对照题干中的主体、绝对词、时间、制度/宗教等关键词记忆。`;
  }
  const correct = (options || []).filter(o => String(answer).includes(o.key));
  if (correct.length) {
    const detail = correct.map(o => `${o.key}. ${o.text}`).join('；');
    return `题库未提供详细解析。正确选项：${detail}。建议把正确项与题干关键词绑定记忆，错误项通常是张冠李戴、绝对化或范围扩大。`;
  }
  return `题库未提供详细解析。本题正确答案是 ${formatAnswer(answer, qtype)}，建议先定位题干关键词，再逐一排除与事实不符的选项。`;
}

function explainText(q) {
  if (!isObjective(q.qtype)) {
    return (q.explanation && q.explanation.trim()) || '主观题以参考答案为准，建议对照关键词自评。';
  }
  return (q.explanation && q.explanation.trim()) || fallbackExplain(q.qtype, q.answer, q.options);
}

function renderStatsView() {
  const data = state.stats;
  if (!data) return;
  const banks = state.banks || [];
  if (state.statsBankId !== '__all__' && (!state.statsBankId || !banks.some(b => String(b.id) === String(state.statsBankId)))) {
    state.statsBankId = banks.length ? String(banks[0].id) : '';
  }
  const selectedId = state.statsBankId;
  const tabs = $('#statsBankTabs');
  if (tabs) {
    tabs.innerHTML = banks.length ? [
      `<button class="stats-bank-tab ${selectedId === '__all__' ? 'active' : ''}" data-stats-bank="__all__" type="button">全部题库</button>`,
      ...banks.map(b => `
        <button class="stats-bank-tab ${String(b.id) === selectedId ? 'active' : ''}" data-stats-bank="${b.id}" type="button">${esc(b.name)}</button>
      `),
    ].join('') : '<span class="stats-bank-empty">还没有题库</span>';
  }

  const allBanks = selectedId === '__all__';
  const bank = allBanks ? null : (data.per_bank || []).find(b => String(b.id) === selectedId);
  const total = data.total || {};
  const attempts = allBanks ? (total.attempts || 0) : (bank ? (bank.attempts || 0) : 0);
  const correct = allBanks ? (total.correct || 0) : (bank ? (bank.correct || 0) : 0);
  const wrongTotal = allBanks
    ? ((total.wrong_active || 0) + (total.mastered || 0))
    : (bank ? (bank.wrong_total ?? ((bank.wrong_active || 0) + (bank.mastered || 0))) : 0);
  const mastered = allBanks ? (total.mastered || 0) : (bank ? (bank.mastered || 0) : 0);
  $('#statTotalAttempts').textContent = attempts;
  $('#statTotalCorrect').textContent = correct;
  $('#statWrongTotal').textContent = wrongTotal;
  $('#statMastered').textContent = mastered;

  const types = allBanks
    ? (data.per_type || [])
    : (data.per_type_by_bank || []).filter(x => String(x.bank_id) === selectedId);
  $('#typeBars').innerHTML = types.length ? types.map(x => barRow(
    x.qtype, x.accuracy, x.attempts, x.accuracy >= 80 ? 'green' : x.accuracy < 60 ? 'red' : ''
  )).join('') : `<div class="empty" style="padding:24px 10px"><strong>${bank ? '这个题库还没有题型数据' : '还没有数据'}</strong><span>${bank ? '先做一组这个题库的题，正确率会出现在这里。' : '先导入题库并开始练习。'}</span></div>`;

  const chapters = allBanks
    ? (data.per_chapter || []).slice().sort((a, b) => {
        const byBank = String(b.bank_name || '').localeCompare(String(a.bank_name || ''), 'zh-CN');
        return byBank || String(a.chapter).localeCompare(String(b.chapter), 'zh-CN', { numeric: true });
      })
    : (data.per_chapter || [])
      .filter(x => String(x.bank_id) === selectedId)
      .sort((a, b) => String(a.chapter).localeCompare(String(b.chapter), 'zh-CN', { numeric: true }));
  $('#chapterBars').innerHTML = chapters.length ? chapters.map(x => barRow(
    allBanks ? `${x.bank_name} · ${x.chapter}` : x.chapter,
    x.accuracy, x.attempts, x.accuracy >= 80 ? 'green' : x.accuracy < 60 ? 'red' : ''
  )).join('') : `<div class="empty" style="padding:24px 10px"><strong>${bank ? '这个题库还没有章节数据' : '还没有章节数据'}</strong><span>${bank ? '做完题后，这里会按章节统计正确率。' : '先导入题库并开始练习。'}</span></div>`;

  const perBank = data.per_bank || [];
  $('#bankStats').innerHTML = perBank.length ? perBank.map(b => `
    <button class="bank-stat-row ${!allBanks && String(b.id) === selectedId ? 'active' : ''}" data-stats-bank="${b.id}" type="button">
      <span class="name">${esc(b.name)}</span>
      <span class="muted">${b.attempts} 次</span>
      <span class="score">${accuracyText(b.accuracy, b.attempts)}</span>
    </button>
  `).join('') : `<div class="empty" style="padding:24px 10px"><strong>还没有题库数据</strong><span>导入题库后开始练习。</span></div>`;
}

function formatExamDate(raw) {
  return raw ? String(raw).slice(0, 16) : '';
}

function renderExamHistory() {
  const wrap = $('#examHistoryList');
  if (!wrap) return;
  const exams = state.examHistory || [];
  const count = $('#examHistoryCount');
  if (count) count.textContent = `${exams.length} 次`;
  if (!exams.length) {
    wrap.innerHTML = '<div class="empty" style="padding:22px 10px"><strong>还没有模拟考试记录</strong><span>完成一次模拟考试并交卷后，成绩会保存在这里。</span></div>';
    return;
  }
  wrap.innerHTML = exams.map(item => {
    const pending = item.pending || 0;
    const stateText = pending > 0
      ? `待自评 ${pending} 题`
      : (item.finished_at ? `答对 ${item.final_correct} / ${item.total}` : '已交卷');
    return `<button class="exam-history-row" type="button" data-exam-result="${esc(item.session_id)}">
      <div class="exam-history-main">
        <strong>${esc(item.bank_name || '模拟考试')}</strong>
        <span>${esc(formatExamDate(item.submitted_at))}${item.chapter ? ` · ${esc(item.chapter)}` : ''}${item.total ? ` · ${item.total} 题` : ''}</span>
      </div>
      <div class="exam-history-score">
        <b>${pending > 0 ? '--' : `${item.score}%`}</b>
        <span>${esc(stateText)}</span>
      </div>
      <span class="exam-history-arrow">查看成绩 →</span>
    </button>`;
  }).join('');
}

async function loadExamHistory() {
  try {
    const data = await api('/api/exam/history?limit=50');
    state.examHistory = data.exams || [];
    state.examHistoryLoaded = true;
    renderExamHistory();
  } catch (_) {
    state.examHistoryLoaded = true;
    renderExamHistory();
  }
}

function renderExamResult(data) {
  const details = Array.isArray(data.details) ? data.details : [];
  const objective = details.filter(d => !d.subjective);
  const subjective = details.filter(d => d.subjective);
  const objectiveCorrect = objective.filter(d => d.correct === true).length;
  const subjectiveCorrect = subjective.filter(d => d.correct === true).length;
  const pending = subjective.filter(d => !d.self_grade).length;
  const wrong = details.filter(d => d.correct !== true);
  $('#examResultTitle').textContent = pending > 0 ? '模拟考试成绩（待自评）' : '模拟考试成绩';
  $('#examResultMeta').textContent =
    `${data.bank_name || '题库'}${data.chapter ? ` · ${data.chapter}` : ''} · ${formatExamDate(data.submitted_at)}`;
  const summary = `
    <div class="exam-result-summary">
      <div class="exam-result-score">
        <strong>${data.score ?? 0}</strong><span>分</span>
        <small>${data.final_correct || 0} / ${data.total || 0} 题</small>
      </div>
      <div class="exam-result-stats">
        <div><span>客观题</span><b>${objectiveCorrect} / ${objective.length}</b></div>
        <div><span>主观题</span><b>${subjectiveCorrect} / ${subjective.length}</b></div>
        <div><span>待自评</span><b>${pending} 题</b></div>
      </div>
    </div>
    ${pending > 0 ? `<div class="exam-result-pending">还有 ${pending} 道主观题未自评，当前分数只包含已评分题目。</div>` : ''}
  `;
  const review = wrong.length ? `
    <h3 class="exam-review-title">错题与待自评回顾</h3>
    <div class="exam-review-list">
      ${wrong.map((d, i) => {
        const status = d.subjective
          ? (d.self_grade === 'ok' ? '自评答对' : d.self_grade === 'no' ? '自评没答对' : '待自评')
          : '答错';
        const chosen = d.subjective
          ? (d.chosen || '未作答')
          : (d.chosen || '未作答');
        return `<div class="exam-review-item">
          <div class="exam-review-head">
            <span class="badge">${esc(d.qtype)}</span>
            <span class="muted">${esc(d.chapter || '')}${d.subjective ? '' : ` · 第 ${i + 1} 道错题`}</span>
            <span class="exam-review-status">${esc(status)}</span>
          </div>
          <div class="exam-review-stem">${esc(d.stem || '')}</div>
          <div class="exam-review-line"><b>你的作答：</b>${esc(chosen)}</div>
          <div class="exam-review-line"><b>参考答案：</b>${esc(d.answer || '')}</div>
          <div class="exam-review-explain"><b>解析：</b>${esc(d.explanation || '题库未提供详细解析。')}</div>
        </div>`;
      }).join('')}
    </div>
  ` : '<div class="empty" style="padding:26px 10px"><strong>全部答对</strong><span>这次没有错题，也没有待自评的主观题。</span></div>';
  $('#examResultBody').innerHTML = summary + review;
}

async function showExamResult(sessionId) {
  try {
    const data = await api(`/api/exam/history/${encodeURIComponent(sessionId)}`);
    renderExamResult(data);
    $('#examResultLayer').classList.remove('hidden');
  } catch (err) {
    toast(err.message || '无法加载成绩', 'bad');
  }
}

function closeExamResult() {
  const layer = $('#examResultLayer');
  if (layer) layer.classList.add('hidden');
}

function barRow(label, accuracy, attempts, tone = '') {
  const width = Math.max(0, Math.min(100, Number(accuracy) || 0));
  return `<div class="bar-row">
    <div class="bar-label"><span>${esc(label)}</span><span>${accuracyText(accuracy, attempts)} · ${attempts || 0} 次</span></div>
    <div class="bar-track"><div class="bar-fill ${tone}" style="width:${width}%"></div></div>
  </div>`;
}

function setSetupBank(bankId) {
  state.setup.bankId = String(bankId || '');
  $('#setupBank').value = state.setup.bankId;
  saveSetupState();
  loadMeta(state.setup.bankId);
}

function startQuiz(overrides = {}) {
  if (typeof window.closeV2Setup === 'function') window.closeV2Setup();
  if (!state.setup.bankId && !overrides.questionIds) {
    toast('先上传或选择一个题库', 'info');
    return;
  }
  const overrideTypes = overrides.qtype !== undefined
    ? (overrides.qtype ? [overrides.qtype] : [])
    : [...state.selectedTypes];
  const payload = {
    bank_id: state.setup.bankId ? Number(state.setup.bankId) : null,
    chapter: overrides.chapter !== undefined ? (overrides.chapter || null) : (state.setup.chapter || null),
    qtypes: overrideTypes.length ? overrideTypes : null,
    count: overrides.count ?? Number(state.setup.count),
    mode: overrides.mode || (overrides.questionIds ? 'random' : state.setup.mode),
  };
  if (overrides.questionIds) {
    payload.question_ids = overrides.questionIds;
    delete payload.bank_id;
    delete payload.chapter;
    delete payload.qtypes;
    delete payload.count;
  }
  if (overrides.mode === 'wrong' && !overrides.bankId) {
    payload.bank_id = null;
  }
  if (overrides.bankId) payload.bank_id = Number(overrides.bankId);
  launchQuiz(payload);
}

async function launchQuiz(payload) {
  $('#startQuiz').disabled = true;
  $('#startQuiz').textContent = '正在组卷…';
  try {
    const data = await api('/api/quiz', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    state.quiz = data;
    state.index = 0;
    state.results = [];
    state.selected = new Set();
    state.submitted = false;
    state.examAnswers = {};
    state.examSubmitted = false;
    state.examSubjective = {};
    state.reviewMode = null;
    state.resumeIndex = 0;
    state.reviewFromResult = false;
    state.examResultShownFor = '';
    if (data.mode === 'exam') {
      state.examDeadline = Date.now() + Math.max(1, Number(state.setup.examMinutes) || 60) * 60000;
      startExamTimer();
    } else {
      clearExamTimer();
    }
    showQuiz();
    renderQuestion();
    hideResumeBanner();
    queueSaveActiveQuiz();
  } catch (err) {
    toast(err.message, 'bad');
  } finally {
    $('#startQuiz').disabled = state.banks.length === 0;
    applyStartButtonLabel();
  }
}

function clearExamTimer() {
  if (state.examTimer) {
    clearInterval(state.examTimer);
    state.examTimer = null;
  }
  state.examDeadline = 0;
  const timer = $('#examTimer');
  const submit = $('#examSubmitTop');
  if (timer) timer.classList.add('hidden');
  if (submit) submit.classList.add('hidden');
}

function formatExamTime(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function startExamTimer() {
  if (state.examTimer) {
    clearInterval(state.examTimer);
    state.examTimer = null;
  }
  if (!state.quiz || state.quiz.mode !== 'exam' || state.examSubmitted) return;
  const tick = () => {
    if (!state.quiz || state.quiz.mode !== 'exam' || state.examSubmitted) {
      clearExamTimer();
      return;
    }
    const remaining = Math.max(0, state.examDeadline - Date.now());
    $('#examTimer').textContent = formatExamTime(remaining);
    if (remaining <= 0 && !state.examSubmitting) {
      clearExamTimer();
      submitExam(true);
    }
  };
  tick();
  state.examTimer = setInterval(tick, 1000);
  $('#examTimer').classList.remove('hidden');
  $('#examSubmitTop').classList.remove('hidden');
}

function syncBodyScroll() {
  const quizOpen = !$('#quizLayer').classList.contains('hidden');
  const modalNoteOpen = !$('#noteLayer').classList.contains('hidden')
    && !$('#noteBackdrop').classList.contains('hidden');
  const locked = quizOpen || modalNoteOpen;
  document.body.style.overflow = locked ? 'hidden' : '';
  const tabbar = $('.mobile-tabbar');
  if (tabbar) tabbar.classList.toggle('hidden', locked);
}

function showQuiz() {
  closeNote();
  $('#quizLayer').classList.remove('hidden');
  $('#quizResult').classList.add('hidden');
  $('#quizContent').classList.remove('hidden');
  syncBodyScroll();
}

function hideQuiz() {
  closeNote();
  clearExamTimer();
  $('#quizLayer').classList.add('hidden');
  clearActiveSnapshot();
  syncBodyScroll();
}

function setNoteStatus(text, ok = true) {
  const el = $('#noteStatus');
  if (!el) return;
  el.textContent = text;
  el.style.color = ok ? 'var(--green)' : 'var(--muted)';
}

function getAIKey() {
  try { return localStorage.getItem(AI_KEY_STORE) || ''; } catch (_) { return ''; }
}

function setAIKeyStatus(text, type = '') {
  state.aiKeyStatusText = text || '';
  state.aiKeyStatusType = type;
  const el = $('#aiKeyStatus');
  if (!el) return;
  el.textContent = state.aiKeyStatusText;
  el.className = `ai-key-status ${type}`;
}

function loadAIThreads() {
  if (state.aiThreads) return state.aiThreads;
  try {
    const raw = localStorage.getItem(AI_THREADS_STORE);
    const parsed = raw ? JSON.parse(raw) : {};
    state.aiThreads = parsed && typeof parsed === 'object' ? parsed : {};
  } catch (_) {
    state.aiThreads = {};
  }
  return state.aiThreads;
}

function aiThreadKey(q) {
  return q?.qhash ? `qhash:${q.qhash}` : `id:${q?.id}`;
}

function getAIThread(q) {
  const map = loadAIThreads();
  const key = aiThreadKey(q);
  let entry = map[key];
  if (!entry && q?.id != null && map[String(q.id)]) {
    entry = map[String(q.id)];
    map[key] = entry;
    delete map[String(q.id)];
    try { localStorage.setItem(AI_THREADS_STORE, JSON.stringify(map)); } catch (_) {}
  }
  const messages = Array.isArray(entry) ? entry : entry?.messages;
  if (!Array.isArray(messages)) return [];
  return messages
    .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map(m => ({ role: m.role, content: m.content }));
}

function saveAIThread(q, messages) {
  const map = loadAIThreads();
  const key = aiThreadKey(q);
  if (q?.id != null && map[String(q.id)]) delete map[String(q.id)];
  const cleaned = messages
    .filter(m => m && (m.role === 'user' || m.role === 'assistant'))
    .slice(-80)
    .map(m => ({ role: m.role, content: m.content }));
  map[key] = { messages: cleaned, updated: Date.now() };
  const entries = Object.entries(map).sort((a, b) => (b[1].updated || 0) - (a[1].updated || 0));
  for (const [key] of entries.slice(60)) delete map[key];
  try { localStorage.setItem(AI_THREADS_STORE, JSON.stringify(map)); } catch (_) {}
}

function aiResultFor(q) {
  if (!q) return null;
  return state.results.find(r => String(r.q.id) === String(q.id)) || null;
}

function aiAvailable(q) {
  return aiAnswered(q);
}

function aiAnswered(q) {
  if (!q) return false;
  if (state.aiSource === 'wrong' || state.aiSource === 'study') return true;
  if (state.quiz?.mode === 'exam') return state.examSubmitted;
  return !!aiResultFor(q);
}

function aiUserMeta(q) {
  const result = aiResultFor(q);
  if (result) {
    return { user_choice: result.chosen || null, user_correct: !!result.res.correct };
  }
  if ((state.aiSource === 'wrong' || state.aiSource === 'study') && q.last_answer) {
    return { user_choice: q.last_answer, user_correct: null };
  }
  if (
    state.quiz
    && state.quiz.questions?.[state.index]
    && String(state.quiz.questions[state.index].id) === String(q.id)
    && !state.submitted
  ) {
    const selected = [...state.selected].sort().join('');
    return { user_choice: selected || null, user_correct: null };
  }
  return { user_choice: null, user_correct: null };
}

function renderAssistantTabs() {
  const isNotes = state.assistantTab === 'notes';
  const isAI = state.assistantTab === 'ai';
  const isCard = state.assistantTab === 'card';
  $('#assistantTabNotes').classList.toggle('active', isNotes);
  $('#assistantTabAI').classList.toggle('active', isAI);
  $('#assistantTabCard').classList.toggle('active', isCard);
  $('#notesPanel').classList.toggle('hidden', !isNotes);
  $('#aiPanel').classList.toggle('hidden', !isAI);
  $('#answerCardPanel').classList.toggle('hidden', !isCard);
}

function renderAIMarkdown(text) {
  let html = esc(text || '');
  html = html.replace(/^#{1,6}\s+(.+)$/gm, '<b>$1</b>');
  html = html.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
  html = html.replace(/^(\s*)[-*•]\s+/gm, '$1• ');
  return html;
}

function aiMessageHTML(message, index) {
  if (message.role === 'user') {
    return `<div class="msg user"><div class="bubble">${esc(message.content)}</div></div>`;
  }
  const streaming = state.aiGenerating && index === state.aiMessages.length - 1;
  let content = renderAIMarkdown(message.content);
  if (streaming) {
    content = content.trim()
      ? `${content}<span class="typing">▍</span>`
      : '<span class="typing">老师正在思考…</span>';
  }
  return `<div class="msg ai"><span class="mini-avatar">AI</span><div class="bubble">${content}</div></div>`;
}

function renderAIChat() {
  const chat = $('#aiChat');
  if (!chat) return;
  let html = '';
  if (!state.aiMessages.length) {
    html = `<div class="msg ai"><span class="mini-avatar">AI</span><div class="bubble">我已经读完这道题。你可以直接问我概念、句子或选项，我会用例子讲清楚，不只复述解析。</div></div>`;
  } else {
    html = state.aiMessages.map((m, i) => aiMessageHTML(m, i)).join('');
  }
  chat.innerHTML = html;
  const error = $('#aiError');
  error.textContent = state.aiErrorText || '';
  error.classList.toggle('hidden', !state.aiErrorText);
  const input = $('#aiInput');
  input.disabled = state.aiGenerating;
  $('#aiSend').disabled = state.aiGenerating || !input.value.trim();
  $$('#aiQuickPrompts .quick').forEach(btn => { btn.disabled = state.aiGenerating; });
  chat.scrollTop = chat.scrollHeight;
}

function renderAITab() {
  const q = state.noteTarget;
  if (!q) return;
  const key = getAIKey();
  const setupMode = !key || state.aiSettingsOpen;
  const canUse = aiAvailable(q);

  $('#aiSetup').classList.toggle('hidden', !setupMode);
  $('#aiLock').classList.toggle('hidden', setupMode || canUse);
  $('#aiChatWrap').classList.toggle('hidden', setupMode || !canUse);
  $('#aiSettingsBack').classList.toggle('hidden', !key);
  $('#aiKeyClear').disabled = !key;

  if (setupMode) {
    if (!state.aiKeyStatusText) {
      setAIKeyStatus(
        key ? '已保存 Key。可以输入新的 Key 替换，或返回对话。' : '还没有连接 DeepSeek。',
        ''
      );
    } else {
      setAIKeyStatus(state.aiKeyStatusText, state.aiKeyStatusType);
    }
    return;
  }

  if (!canUse) {
    $('#aiLock strong').textContent = '模拟考试中先专注答题';
    $('#aiLock span').textContent = '交卷后可以用 AI 老师复盘题目和错题。';
    return;
  }
  const threadKey = aiThreadKey(q);
  if (state.aiMessagesKey !== threadKey) {
    state.aiMessages = getAIThread(q);
    state.aiMessagesKey = threadKey;
  }
  if (state.aiSource === 'wrong') {
    $('#aiContextText').textContent = '已读取错题、答案和解析';
    $('#aiContextTag').textContent = '错题复习';
  } else if (state.aiSource === 'study') {
    $('#aiContextText').textContent = '已读取题目、答案和解析';
    $('#aiContextTag').textContent = '题目复习';
  } else if (!aiAnswered(q)) {
    $('#aiContextText').textContent = '已读取本题（未含标准答案）';
    $('#aiContextTag').textContent = '答题前';
  } else {
    $('#aiContextText').textContent = '已读取本题、答案和解析';
    $('#aiContextTag').textContent = '答题后';
  }
  renderAIChat();
}

async function loadNoteForTarget(q) {
  try {
    const data = await api(`/api/questions/${q.id}/note`);
    if (state.noteTarget !== q) return;
    $('#noteText').value = data.content || '';
    q.note = data.content || '';
    updateNoteButton(q.note);
  } catch (err) {
    toast(err.message, 'bad');
  }
}

function openAssistant(q, tab = 'notes', source = 'quiz') {
  const changed = !state.noteTarget || String(state.noteTarget.id) !== String(q.id);
  state.noteTarget = q;
  state.aiSource = source;
  state.assistantTab = tab;
  if (changed) {
    state.aiMessages = [];
    state.aiMessagesKey = null;
    state.aiSettingsOpen = false;
    state.aiErrorText = '';
    state.aiKeyStatusText = '';
    state.aiKeyStatusType = '';
    $('#aiInput').value = '';
    $('#aiKeyInput').value = '';
  }
  state.aiSettingsOpen = false;
  $('#noteText').value = q.note || '';
  setNoteStatus('');
  document.body.classList.add('note-open');
  const showBackdrop = $('#quizLayer').classList.contains('hidden') || window.matchMedia('(max-width: 780px)').matches;
  $('#noteBackdrop').classList.toggle('hidden', !showBackdrop);
  $('#noteLayer').classList.remove('hidden');
  renderAssistantTabs();
  loadNoteForTarget(q);
  if (tab === 'ai') renderAITab();
  else if (tab === 'card') renderAnswerCard();
  syncBodyScroll();
}

function openNote(q, source = 'quiz') {
  openAssistant(q, 'notes', source);
}

function openAI(q, source = 'quiz') {
  openAssistant(q, 'ai', source);
}

function switchAssistantTab(tab) {
  if (!state.noteTarget) return;
  state.assistantTab = tab;
  renderAssistantTabs();
  if (tab === 'ai') renderAITab();
  else if (tab === 'card') renderAnswerCard();
}

function closeNote() {
  if (state.aiAbort) {
    try { state.aiAbort.abort(); } catch (_) {}
    state.aiAbort = null;
  }
  state.aiGenerating = false;
  $('#noteLayer').classList.add('hidden');
  $('#noteBackdrop').classList.add('hidden');
  document.body.classList.remove('note-open');
  state.noteTarget = null;
  state.aiSource = 'quiz';
  syncBodyScroll();
}

async function sendAIMessage(textOverride = null) {
  const q = state.noteTarget;
  if (!q || state.aiGenerating) return;
  const key = getAIKey();
  if (!key) {
    state.aiSettingsOpen = true;
    renderAITab();
    toast('请先填写 DeepSeek API Key', 'info');
    return;
  }
  if (!aiAvailable(q)) {
    renderAITab();
    return;
  }
  const text = String(textOverride ?? $('#aiInput').value ?? '').trim();
  if (!text) return;

  const threadKey = aiThreadKey(q);
  if (state.aiMessagesKey !== threadKey) {
    state.aiMessages = getAIThread(q);
    state.aiMessagesKey = threadKey;
  }
  const messages = state.aiMessages;
  const meta = aiUserMeta(q);
  const apiMessages = [...messages.slice(-12), { role: 'user', content: text }];
  messages.push({ role: 'user', content: text });
  saveAIThread(q, messages);

  const assistantMessage = { role: 'assistant', content: '' };
  messages.push(assistantMessage);
  state.aiErrorText = '';
  state.aiGenerating = true;
  state.aiAbort = new AbortController();
  $('#aiInput').value = '';
  $('#aiInput').style.height = 'auto';
  renderAIChat();

  const qid = q.id;
  const isCurrent = () => (
    state.noteTarget && String(state.noteTarget.id) === String(qid)
    && state.assistantTab === 'ai'
    && !$('#noteLayer').classList.contains('hidden')
  );

  try {
    const response = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-DeepSeek-Key': key,
      },
      body: JSON.stringify({
        question_id: q.id,
        messages: apiMessages.slice(-12),
        user_choice: meta.user_choice,
        user_correct: meta.user_correct,
        answered: aiAnswered(q),
      }),
      signal: state.aiAbort.signal,
    });
    if (!response.ok) {
      let detail = `AI 请求失败（HTTP ${response.status}）`;
      try {
        const data = await response.json();
        detail = data.detail || detail;
      } catch (_) {}
      throw new Error(detail);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const processBlock = (block) => {
      for (const line of block.split('\n')) {
        if (!line.startsWith('data:')) continue;
        const raw = line.slice(5).trim();
        if (!raw || raw === '[DONE]') continue;
        let data;
        try { data = JSON.parse(raw); } catch (_) { continue; }
        if (data.error) throw new Error(data.error);
        if (data.delta) {
          assistantMessage.content += data.delta;
          if (isCurrent()) renderAIChat();
        }
      }
    };
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replaceAll('\r\n', '\n');
      let idx;
      while ((idx = buffer.indexOf('\n\n')) >= 0) {
        processBlock(buffer.slice(0, idx));
        buffer = buffer.slice(idx + 2);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) processBlock(buffer);

    if (!assistantMessage.content.trim()) {
      messages.pop();
      state.aiErrorText = 'AI 没有返回内容，请再试一次。';
    }
    state.aiGenerating = false;
    state.aiAbort = null;
    saveAIThread(q, messages);
    if (isCurrent()) renderAIChat();
  } catch (err) {
    const aborted = err && err.name === 'AbortError';
    if (!assistantMessage.content.trim()) messages.pop();
    state.aiGenerating = false;
    state.aiAbort = null;
    saveAIThread(q, messages);
    if (!aborted) {
      state.aiErrorText = err?.message || 'AI 服务暂时不可用，请稍后再试。';
      if (isCurrent()) renderAIChat();
    } else if (isCurrent()) {
      renderAIChat();
    }
  }
}

async function saveNote() {
  const q = state.noteTarget;
  if (!q) return;
  const content = $('#noteText').value.trim();
  $('#saveNote').disabled = true;
  try {
    const data = await api(`/api/questions/${q.id}/note`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content }),
    });
    q.note = data.content || '';
    if (state.quiz && state.quiz.questions[state.index]?.id === q.id) {
      updateNoteButton(q.note);
    }
    closeNote();
    toast(content ? '笔记已保存' : '笔记已清空', 'ok');
    if (state.view === 'wrong') loadWrong();
  } catch (err) {
    toast(err.message, 'bad');
  } finally {
    $('#saveNote').disabled = false;
  }
}

function updateNoteButton(note) {
  const btn = $('#noteBtn');
  if (btn) btn.classList.toggle('has-note', !!String(note || '').trim());
}

function examActive() {
  return state.quiz?.mode === 'exam' && !state.examSubmitted;
}

function examReview() {
  return state.quiz?.mode === 'exam' && state.examSubmitted;
}

function resultForQ(qid) {
  return state.results.find(r => String(r.q.id) === String(qid)) || null;
}

function refreshAnswerCardIfActive() {
  if (
    !$('#noteLayer').classList.contains('hidden')
    && state.assistantTab === 'card'
  ) {
    renderAnswerCard();
  }
}

function setQuestionChrome(q) {
  $('#qType').textContent = q.qtype;
  $('#qType').className = `badge ${q.qtype === '多选题' ? 'amber' : q.qtype === '判断题' ? 'green' : !isObjective(q.qtype) ? 'amber' : ''}`;
  $('#qChapter').textContent = q.chapter || '未分章';
  const diff = q.difficulty && q.difficulty !== '未知' ? q.difficulty : '';
  $('#qDifficulty').textContent = diff;
  $('#qDifficulty').classList.toggle('hidden', !diff);
  $('#qStem').textContent = q.stem;
  $('#quizProgressLabel').textContent = `${q.chapter || '本组'} · ${q.qtype || '刷题'}`;
  updateNoteButton(q.note);
  $('#favoriteBtn').classList.toggle('active', !!q.is_favorite);
}

async function toggleFavorite(q) {
  if (!q) return;
  const next = !q.is_favorite;
  try {
    await api(`/api/questions/${q.id}/favorite`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ favorite: next }),
    });
    q.is_favorite = next;
    const current = state.quiz?.questions?.[state.index];
    if (current && String(current.id) === String(q.id)) {
      $('#favoriteBtn').classList.toggle('active', next);
    }
    toast(next ? '已收藏' : '已取消收藏', 'ok');
    if (state.view === 'wrong') loadWrong();
    if (state.view === 'favorites') loadFavorites();
    if (state.view === 'search') refreshSearchResults();
  } catch (err) {
    toast(err.message, 'bad');
  }
}

function refreshAIIfActive(qid) {
  if (
    !$('#noteLayer').classList.contains('hidden')
    && state.assistantTab === 'ai'
    && state.noteTarget
    && String(state.noteTarget.id) === String(qid)
  ) {
    renderAITab();
  }
}

function renderQuestion() {
  if (!state.quiz?.questions?.length) return;
  $('#quizContent').classList.remove('is-submitted');
  if (state.index < 0) state.index = 0;
  if (state.index >= state.quiz.questions.length) state.index = state.quiz.questions.length - 1;
  const q = state.quiz.questions[state.index];
  const prevBtn = $('#prevBtn');
  if (prevBtn) prevBtn.classList.toggle('hidden', state.index <= 0);
  if (examActive()) {
    state.submitted = false;
    setQuestionChrome(q);
    renderExamQuestion(q);
    queueSaveActiveQuiz();
    return;
  }
  if (state.reviewMode || examReview()) {
    state.submitted = true;
    setQuestionChrome(q);
    $('#quizContent').classList.add('is-submitted');
    renderReviewQuestion(q);
    queueSaveActiveQuiz();
    return;
  }
  state.selected = new Set();
  state.submitted = false;
  setQuestionChrome(q);
  $('#nextBtn').textContent = state.index === state.quiz.total - 1 ? '查看结果 →' : '下一题 →';

  if (!isObjective(q.qtype)) {
    renderSubjective(q);
    updateQuizChrome();
    refreshAnswerCardIfActive();
    queueSaveActiveQuiz();
    return;
  }

  const options = q.qtype === '判断题'
    ? [{ key: '对', text: '正确' }, { key: '错', text: '错误' }]
    : q.options;

  $('#qOptions').innerHTML = options.map(o => `
    <button class="option" data-key="${esc(o.key)}" type="button">
      <span class="opt-key">${esc(o.key)}</span>
      <span class="opt-text">${esc(o.text)}</span>
    </button>
  `).join('');

  $('#feedback').className = 'feedback hidden';
  $('#feedback').innerHTML = '';
  $('#submitBtn').classList.remove('hidden');
  $('#submitBtn').disabled = true;
  $('#nextBtn').classList.add('hidden');
  updateQuizChrome();
  refreshAnswerCardIfActive();
  queueSaveActiveQuiz();
}

function updateQuizChrome() {
  const answered = state.results.length;
  const correct = state.results.filter(r => r.res.correct).length;
  $('#quizProgress').style.width = `${(state.index / state.quiz.total) * 100}%`;
  $('#quizCounter').textContent = `${state.index + 1} / ${state.quiz.total}`;
  $('#quizScore').textContent = answered ? `${correct} 分` : '0 分';
}

function renderSubjective(q) {
  $('#qOptions').innerHTML = `
    <div class="subjective-box">
      <div class="subjective-hint">主观题：先自己作答，再查看参考答案，最后按实际情况自评。</div>
      <textarea id="subjectiveInput" rows="5" placeholder="在这里写下你的答案或关键词…">${esc(state.examAnswers[q.id]?.text || '')}</textarea>
      <div class="subjective-actions">
        <button class="btn btn-primary" id="revealAnswer" type="button">查看参考答案</button>
      </div>
      <div id="referenceAnswer" class="reference hidden">
        <div class="reference-label">参考答案</div>
        <div class="reference-text" id="referenceText"></div>
        <div class="reference-explain hidden" id="referenceExplain"></div>
        <div class="self-grade" id="selfGrade">
          <span>这道题你答得怎么样？</span>
          <button class="btn btn-primary" type="button" data-self="ok">我答对了</button>
          <button class="btn btn-ghost" type="button" data-self="no">没答对</button>
        </div>
      </div>
    </div>`;
  $('#feedback').className = 'feedback hidden';
  $('#feedback').innerHTML = '';
  $('#submitBtn').classList.add('hidden');
  $('#nextBtn').classList.add('hidden');
  const input = $('#subjectiveInput');
  if (input) {
    input.addEventListener('input', e => {
      state.examAnswers[q.id] = { ...(state.examAnswers[q.id] || {}), text: e.target.value };
      queueSaveActiveQuiz();
    });
  }
}

function optionHtml(q) {
  const options = q.qtype === '判断题'
    ? [{ key: '对', text: '正确' }, { key: '错', text: '错误' }]
    : q.options;
  return options.map(o => `
    <button class="option" data-key="${esc(o.key)}" type="button">
      <span class="opt-key">${esc(o.key)}</span>
      <span class="opt-text">${esc(o.text)}</span>
    </button>
  `).join('');
}

function renderExamQuestion(q) {
  const saved = state.examAnswers[q.id] || {};
  $('#feedback').className = 'feedback exam-hint';
  $('#feedback').innerHTML = '模拟考试中：先作答，交卷后统一评分。可以用答题卡跳题。';
  $('#submitBtn').classList.add('hidden');
  $('#nextBtn').classList.remove('hidden');
  $('#nextBtn').textContent = state.index === state.quiz.total - 1 ? '交卷' : '下一题 →';

  if (!isObjective(q.qtype)) {
    $('#qOptions').innerHTML = `
      <div class="subjective-box">
        <div class="subjective-hint">主观题：考试中先写下你的答案；交卷后显示参考答案并自评。</div>
        <textarea id="examSubjectiveInput" rows="7" placeholder="写下你的答案或关键词…">${esc(saved.text || '')}</textarea>
      </div>`;
    const input = $('#examSubjectiveInput');
    if (input) {
      input.addEventListener('input', e => {
        state.examAnswers[q.id] = { ...(state.examAnswers[q.id] || {}), text: e.target.value };
        refreshAnswerCardIfActive();
        queueSaveActiveQuiz();
      });
    }
    updateQuizChrome();
    refreshAnswerCardIfActive();
    return;
  }

  state.selected = new Set(String(saved.chosen || '').split('').filter(Boolean));
  $('#qOptions').innerHTML = optionHtml(q);
  $$('#qOptions .option').forEach(btn => {
    btn.classList.toggle('selected', state.selected.has(btn.dataset.key));
  });
  updateQuizChrome();
  refreshAnswerCardIfActive();
}

function renderReviewQuestion(q) {
  const result = resultForQ(q.id);
  const isExam = examReview();
  $('#submitBtn').classList.add('hidden');
  $('#feedback').className = 'feedback hidden';
  $('#feedback').innerHTML = '';
  $('#nextBtn').classList.remove('hidden');

  if (isObjective(q.qtype)) {
    $('#qOptions').innerHTML = optionHtml(q);
    if (result) {
      paintAnswer(q, result.res, result.chosen);
      showFeedback(result.res, q);
    } else {
      $('#feedback').className = 'feedback exam-hint';
      $('#feedback').innerHTML = '本题没有作答记录。';
    }
  } else {
    const ref = result
      ? { answer: result.res.answer, explanation: result.res.explanation }
      : state.examSubjective[q.id];
    const userText = state.examAnswers[q.id]?.text || '';
    if (!ref) {
      $('#qOptions').innerHTML = `<div class="subjective-box"><div class="subjective-hint">正在加载参考答案…</div></div>`;
    } else {
      $('#qOptions').innerHTML = `
        <div class="subjective-box">
          <div class="subjective-hint">你的作答</div>
          <div class="review-user-answer">${esc(userText || '未作答')}</div>
          <div class="reference">
            <div class="reference-label">参考答案</div>
            <div class="reference-text">${esc(ref.answer || '题库未提供参考答案。')}</div>
            ${ref.explanation ? `<div class="reference-explain"><b>解析：</b>${esc(ref.explanation)}</div>` : ''}
            ${result
              ? `<div class="review-grade ${result.res.correct ? 'ok' : 'bad'}">${result.res.correct ? '已自评：答对' : '已自评：没答对'}</div>`
              : `<div class="self-grade" id="selfGrade">
                   <span>对照参考答案，这道题你答得怎么样？</span>
                   <button class="btn btn-primary" type="button" data-exam-self="ok">我答对了</button>
                   <button class="btn btn-ghost" type="button" data-exam-self="no">没答对</button>
                 </div>`}
          </div>
        </div>`;
    }
  }

  if (state.reviewMode === 'practice' && !isExam) {
    $('#nextBtn').textContent = state.reviewFromResult ? '返回结果 →' : '继续答题 →';
  } else {
    $('#nextBtn').textContent = state.index === state.quiz.total - 1 ? '完成 ✓' : '下一题 →';
  }
  updateQuizChrome();
  refreshAnswerCardIfActive();
}

async function gradeExamSubjective(q, ok) {
  if (!state.quiz || resultForQ(q.id)) return;
  const chosen = ok ? '__self_ok__' : '__self_no__';
  try {
    const res = await api('/api/answer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question_id: q.id, chosen, session_id: state.quiz.session_id }),
    });
    state.results.push({ q, chosen, res });
    loadCheckin();
    renderQuestion();
    updateExamScore();
    checkExamComplete();
  } catch (err) {
    toast(err.message, 'bad');
  }
}

function toggleOption(key) {
  if (state.submitted) return;
  const q = state.quiz.questions[state.index];
  if (q.qtype === '多选题') {
    if (state.selected.has(key)) state.selected.delete(key);
    else state.selected.add(key);
  } else {
    state.selected = new Set([key]);
  }
  $$('#qOptions .option').forEach(btn => {
    btn.classList.toggle('selected', state.selected.has(btn.dataset.key));
  });
  if (examActive()) {
    const chosen = [...state.selected].sort().join('');
    state.examAnswers[q.id] = { ...(state.examAnswers[q.id] || {}), chosen };
    refreshAnswerCardIfActive();
  }
  $('#submitBtn').disabled = state.selected.size === 0;
  queueSaveActiveQuiz();
}

async function submitAnswer() {
  if (state.submitted || state.selected.size === 0) return;
  const q = state.quiz.questions[state.index];
  const chosen = Array.from(state.selected).sort().join('');
  $('#submitBtn').disabled = true;
  $('#submitBtn').textContent = '判题中…';
  try {
    const res = await api('/api/answer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question_id: q.id, chosen, session_id: state.quiz.session_id }),
    });
    state.submitted = true;
    state.results.push({ q, chosen, res });
    refreshAIIfActive(q.id);
    refreshAnswerCardIfActive();
    paintAnswer(q, res, chosen);
    showFeedback(res, q);
    $('#submitBtn').classList.add('hidden');
    $('#nextBtn').classList.remove('hidden');
    const correct = state.results.filter(r => r.res.correct).length;
    $('#quizScore').textContent = `${correct} 分`;
    $('#quizProgress').style.width = `${((state.index + 1) / state.quiz.total) * 100}%`;
    if (res.auto_mastered) toast('连续答对 2 次，已移出错题本', 'ok');
    renderStats();
    loadCheckin();
    queueSaveActiveQuiz();
  } catch (err) {
    toast(err.message, 'bad');
    $('#submitBtn').disabled = false;
  } finally {
    $('#submitBtn').textContent = '提交答案';
  }
}

function paintAnswer(q, res, chosen) {
  if (!isObjective(q.qtype)) return;
  const correctKeys = new Set(String(res.answer).split(''));
  const chosenKeys = new Set(String(chosen).split(''));
  $$('#qOptions .option').forEach(btn => {
    const key = btn.dataset.key;
    btn.disabled = true;
    if (correctKeys.has(key)) btn.classList.add('correct');
    else if (chosenKeys.has(key)) btn.classList.add('wrong');
    else btn.classList.add('dim');
    btn.classList.toggle('selected', chosenKeys.has(key));
  });
}

async function revealSubjective() {
  const q = state.quiz.questions[state.index];
  const reveal = $('#revealAnswer');
  const ref = $('#referenceAnswer');
  if (!q || !reveal || !ref) return;
  reveal.disabled = true;
  reveal.textContent = '加载参考答案…';
  try {
    const data = await api(`/api/questions/${q.id}/reference`);
    $('#referenceText').textContent = data.answer || '题库未提供参考答案。';
    const explain = $('#referenceExplain');
    if (data.explanation) {
      explain.innerHTML = `<b>解析：</b>${esc(data.explanation)}`;
      explain.classList.remove('hidden');
    } else {
      explain.classList.add('hidden');
    }
    ref.classList.remove('hidden');
    reveal.classList.add('hidden');
  } catch (err) {
    toast(err.message, 'bad');
    reveal.disabled = false;
    reveal.textContent = '查看参考答案';
  }
}

async function submitSubjective(ok) {
  if (state.submitted) return;
  const q = state.quiz.questions[state.index];
  const chosen = ok ? '__self_ok__' : '__self_no__';
  const userText = $('#subjectiveInput')?.value || '';
  if (userText) {
    state.examAnswers[q.id] = { ...(state.examAnswers[q.id] || {}), text: userText };
  }
  const selfGrade = $('#selfGrade');
  if (selfGrade) selfGrade.classList.add('hidden');
  try {
    const res = await api('/api/answer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question_id: q.id, chosen, session_id: state.quiz.session_id }),
    });
    state.submitted = true;
    state.results.push({ q, chosen, res });
    refreshAIIfActive(q.id);
    refreshAnswerCardIfActive();
    showFeedback(res, q);
    $('#nextBtn').classList.remove('hidden');
    updateQuizChrome();
    if (res.auto_mastered) toast('连续答对 2 次，已移出错题本', 'ok');
    renderStats();
    loadCheckin();
    queueSaveActiveQuiz();
  } catch (err) {
    toast(err.message, 'bad');
    if (selfGrade) selfGrade.classList.remove('hidden');
  }
}

function showFeedback(res, q) {
  const box = $('#feedback');
  $('#quizContent').classList.add('is-submitted');
  box.className = `feedback ${res.correct ? 'ok' : 'bad'}`;
  box.setAttribute('aria-live', 'polite');
  const answer = formatAnswer(res.answer, res.qtype);
  if (!isObjective(res.qtype)) {
    box.innerHTML = `
      <strong>${res.correct ? '已记录：自评答对' : '已记录：自评没答对'}</strong>
      <div class="answer-line">参考答案：</div>
      <div class="long-answer">${esc(answer)}</div>
      <div class="explain">${esc(res.explanation || '题库未提供解析。')}</div>
      ${res.auto_mastered ? '<span class="mastered-note">连续答对 2 次，已移出错题本</span>' : ''}
    `;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => box.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
    });
    return;
  }
  const explanation = res.explanation || fallbackExplain(res.qtype, res.answer, q.options);
  box.innerHTML = `
    <strong>${res.correct ? '答对了' : '答错了'} · 正确答案：${esc(answer)}</strong>
    <div class="answer-line">你的选择：${esc(res.chosen || '未选')}</div>
    <div class="explain">${esc(explanation)}</div>
    ${res.auto_mastered ? '<span class="mastered-note">连续答对 2 次，已移出错题本</span>' : ''}
  `;
  requestAnimationFrame(() => {
    requestAnimationFrame(() => box.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  });
}

function prevQuestion() {
  if (!state.quiz || state.index <= 0) return;
  if (examActive() || examReview()) {
    state.index -= 1;
    renderQuestion();
    return;
  }
  jumpToQuestion(state.index - 1);
}

function nextQuestion() {
  if (examActive()) {
    if (state.index >= state.quiz.total - 1) {
      submitExam(false);
      return;
    }
    state.index += 1;
    renderQuestion();
    return;
  }
  if (state.reviewMode === 'practice' && !examReview()) {
    exitPracticeReview();
    return;
  }
  if (examReview()) {
    if (state.index < state.quiz.total - 1) {
      state.index += 1;
      renderQuestion();
    } else {
      toast('已经是最后一题，可以用答题卡回看', 'info');
    }
    return;
  }
  if (!state.submitted) return;
  if (state.index >= state.quiz.total - 1) {
    finishQuiz();
    return;
  }
  closeNote();
  state.index += 1;
  renderQuestion();
}

function finishQuiz() {
  closeNote();
  clearExamTimer();
  clearActiveSnapshot();
  state.reviewMode = null;
  state.reviewFromResult = true;
  $('#quizContent').classList.add('hidden');
  $('#quizResult').classList.remove('hidden');
  const correct = state.results.filter(r => r.res.correct).length;
  const total = state.quiz.total;
  const percent = total ? Math.round((correct / total) * 100) : 0;
  const wrong = state.results.filter(r => !r.res.correct);
  $('#resultScore').textContent = correct;
  const totalLabel = $('#resultTotalLabel');
  if (totalLabel) totalLabel.textContent = `/ ${total}`;
  $('#resultRing').style.setProperty('--p', `${percent}%`);
  $('#resultTitle').textContent = wrong.length ? '这组做完了。' : '这组全部答对。';
  $('#resultSub').textContent = `答对 ${correct} 题` + (wrong.length ? ` · 答错 ${wrong.length} 题。错题已自动加入错题本。` : '。下一组继续保持。');
  $('#retryWrong').disabled = wrong.length === 0;
  $('#retryWrong').classList.toggle('hidden', wrong.length === 0);
  $('#retryWrong').textContent = `只练这 ${wrong.length} 道错题`;
  $('#newQuiz').className = wrong.length === 0 ? 'btn btn-primary' : 'btn btn-ghost';
  $('#resultWrongList').innerHTML = wrong.length ? wrong.map(r => `
    <div class="result-wrong-item">
      <strong>${esc(r.q.stem)}</strong>
      <div>正确答案：<span class="ans">${esc(formatAnswer(r.res.answer, r.res.qtype))}</span></div>
      <div class="muted">解析：${esc(r.res.explanation || fallbackExplain(r.res.qtype, r.res.answer, r.q.options))}</div>
    </div>
  `).join('') : `<div class="empty" style="padding:22px"><strong>全对</strong><span>这组没有错题，换一组继续。</span></div>`;
  $('#quizLayer').scrollTop = 0;
}

function findNextUnanswered(startIndex = 0) {
  if (!state.quiz) return -1;
  const total = state.quiz.questions.length;
  if (!total) return -1;
  for (let offset = 0; offset < total; offset++) {
    const idx = (startIndex + offset) % total;
    if (!resultForQ(state.quiz.questions[idx].id)) return idx;
  }
  return -1;
}

function exitPracticeReview() {
  if (state.reviewMode !== 'practice') return;
  if (state.reviewFromResult) {
    state.reviewMode = null;
    state.reviewFromResult = false;
    finishQuiz();
    return;
  }
  state.reviewMode = null;
  const next = findNextUnanswered(state.resumeIndex || 0);
  if (next >= 0) {
    state.index = next;
    renderQuestion();
  } else {
    finishQuiz();
  }
}

function jumpToQuestion(index) {
  if (!state.quiz) return;
  const target = Number(index);
  if (!Number.isInteger(target) || target < 0 || target >= state.quiz.questions.length) return;
  if (examActive() || examReview()) {
    state.index = target;
    renderQuestion();
    return;
  }
  const q = state.quiz.questions[target];
  const result = resultForQ(q.id);
  if (result) {
    if (state.reviewMode !== 'practice') state.resumeIndex = state.index;
    state.reviewMode = 'practice';
    state.index = target;
    $('#quizContent').classList.remove('hidden');
    $('#quizResult').classList.add('hidden');
    renderQuestion();
  } else {
    state.reviewMode = null;
    state.index = target;
    $('#quizContent').classList.remove('hidden');
    $('#quizResult').classList.add('hidden');
    renderQuestion();
  }
}

function updateExamScore() {
  updateQuizChrome();
}

async function checkExamComplete() {
  if (!examReview()) return;
  const pending = state.quiz.questions.some(q => !isObjective(q.qtype) && !resultForQ(q.id));
  if (pending) return;
  const correct = state.results.filter(r => r.res.correct).length;
  toast(`考试完成：答对 ${correct} / ${state.quiz.total} 题`, 'ok');
  if (state.examResultShownFor === state.quiz.session_id) return;
  state.examResultShownFor = state.quiz.session_id;
  clearActiveSnapshot();
  await loadExamHistory();
  await showExamResult(state.quiz.session_id);
}

async function submitExam(auto = false) {
  if (!examActive() || state.examSubmitting) return;
  const questions = state.quiz.questions;
  const unanswered = questions.filter(q => {
    const a = state.examAnswers[q.id] || {};
    return isObjective(q.qtype) ? !a.chosen : !String(a.text || '').trim();
  }).length;
  if (!auto) {
    const body = unanswered
      ? '交卷后不会立即显示主观题答案，未作答的题会记为未答。'
      : '交卷后不会立即显示主观题答案，需要先完成客观题判分和主观题自评。';
    if (!(await v2Confirm({
      title: unanswered ? `还有 ${unanswered} 题未作答` : '确认交卷？',
      body,
      okText: '交卷',
      cancelText: '继续作答',
    }))) return;
  }
  state.examSubmitting = true;
  const topBtn = $('#examSubmitTop');
  const cardBtn = $('#answerCardSubmit');
  if (topBtn) { topBtn.disabled = true; topBtn.textContent = '交卷中…'; }
  if (cardBtn) { cardBtn.disabled = true; cardBtn.textContent = '交卷中…'; }

  const answers = questions.map(q => {
    const a = state.examAnswers[q.id] || {};
    return {
      question_id: q.id,
      chosen: isObjective(q.qtype) ? (a.chosen || '') : (a.text || ''),
    };
  });
  try {
    const data = await api('/api/exam/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session_id: state.quiz.session_id, answers }),
    });
    const byId = new Map(questions.map(q => [String(q.id), q]));
    (data.results || []).forEach(r => {
      const q = byId.get(String(r.question_id));
      if (q) state.results.push({ q, chosen: r.chosen, res: r });
    });
    state.examSubjective = {};
    (data.subjective || []).forEach(s => {
      state.examSubjective[String(s.question_id)] = s;
    });
    state.examSubmitted = true;
    state.reviewMode = null;
    state.examSubmitting = false;
    clearExamTimer();
    loadCheckin();
    const firstPending = questions.findIndex(q => !isObjective(q.qtype) && !resultForQ(q.id));
    state.index = firstPending >= 0 ? firstPending : 0;
    if (topBtn) topBtn.disabled = false;
    if (cardBtn) cardBtn.disabled = false;
    renderQuestion();
    if (state.noteTarget && !$('#noteLayer').classList.contains('hidden') && state.assistantTab === 'ai') {
      renderAITab();
    }
    refreshAnswerCardIfActive();
    toast(
      (data.subjective || []).length
        ? '客观题已判分；请逐题完成主观题自评'
        : '考试已交卷，可以查看答题卡',
      'ok'
    );
    checkExamComplete();
  } catch (err) {
    state.examSubmitting = false;
    if (topBtn) { topBtn.disabled = false; topBtn.textContent = '交卷'; }
    if (cardBtn) { cardBtn.disabled = false; cardBtn.textContent = '交卷'; }
    toast(err.message, 'bad');
  }
}

function renderAnswerCard() {
  if (!state.quiz) return;
  const questions = state.quiz.questions;
  const active = examActive();
  const submitted = examReview();
  let completed = 0;
  const cells = questions.map((q, i) => {
    const result = resultForQ(q.id);
    const saved = state.examAnswers[q.id] || {};
    const answered = result
      ? true
      : (active && (saved.chosen || String(saved.text || '').trim()));
    let status = 'unanswered';
    if (result) status = result.res.correct ? 'correct' : 'wrong';
    else if (answered) status = 'answered';
    if (result) completed += 1;
    else if (active && answered) completed += 1;
    const current = state.index === i ? ' current' : '';
    return `<button class="answer-cell ${status}${current}" data-index="${i}" type="button" title="第 ${i + 1} 题">${i + 1}</button>`;
  }).join('');
  $('#answerCardGrid').innerHTML = cells;
  $('#answerCardTitle').textContent = active || submitted ? '模拟考试 · 答题卡' : '答题卡';
  const label = active ? '已答' : '完成';
  $('#answerCardProgress').textContent = `${label} ${completed} / ${questions.length}`;
  $('#answerCardSubmit').classList.toggle('hidden', !active);
  const showBack = state.reviewMode === 'practice';
  $('#answerCardBack').classList.toggle('hidden', !showBack);
  $('#answerCardBack').textContent = state.reviewFromResult ? '返回结果' : '继续答题';
  const summary = $('#answerCardSummary');
  let summaryText = '';
  let examPending = 0;
  if (submitted) {
    const correct = state.results.filter(r => r.res.correct).length;
    const pending = questions.filter(q => !isObjective(q.qtype) && !resultForQ(q.id)).length;
    examPending = pending;
    summaryText = pending
      ? `客观题已判分，还有 ${pending} 道主观题待自评。`
      : `考试完成：答对 ${correct} / ${questions.length} 题，正确率 ${Math.round(correct / questions.length * 100)}%。`;
  } else if (!active && state.reviewFromResult) {
    const correct = state.results.filter(r => r.res.correct).length;
    summaryText = `本组得分：答对 ${correct} / ${questions.length} 题。`;
  }
  summary.textContent = summaryText;
  summary.classList.toggle('hidden', !summaryText);
  const resultBtn = $('#answerCardResult');
  if (resultBtn) {
    const ready = submitted && examReview() && examPending === 0;
    resultBtn.classList.toggle('hidden', !ready);
  }
}

function retryWrong() {
  const ids = state.results.filter(r => !r.res.correct).map(r => r.q.id);
  if (!ids.length) return;
  startQuiz({ questionIds: ids });
}

async function uploadFiles(files) {
  const list = Array.from(files || []).filter(Boolean);
  if (!list.length) return;
  const overlay = $('#uploadOverlay');
  $('#uploadProgressText').textContent = `正在解析 ${list.length} 个文件，请稍等…`;
  overlay.classList.remove('hidden');
  const fd = new FormData();
  list.forEach(f => fd.append('files', f));
  try {
    const data = await api('/api/upload', { method: 'POST', body: fd });
    const ok = data.results.filter(r => r.ok);
    await refresh();
    if (ok.length) {
      setSetupBank(ok[0].bank_id);
      setView('practice');
    }
    showUploadReport(data.results || []);
  } catch (err) {
    toast(err.message, 'bad');
  } finally {
    overlay.classList.add('hidden');
    $('#fileInput').value = '';
  }
}

function showUploadReport(results) {
  const okCount = results.filter(r => r.ok).length;
  const badCount = results.length - okCount;
  const totalQuestions = results.filter(r => r.ok).reduce((sum, r) => sum + (r.count || 0), 0);
  const rows = results.map(r => {
    const warnings = (r.warnings || []).filter(Boolean);
    return `<div class="upload-report-row ${r.ok ? 'ok' : 'bad'}">
      <div class="upload-report-head">
        <strong>${esc(r.filename || r.name || '未命名文件')}</strong>
        <span class="badge ${r.ok ? 'green' : 'red'}">${r.ok ? '成功' : '失败'}</span>
      </div>
      <div class="upload-report-meta">
        ${r.ok
          ? `导入 ${r.count || 0} 题${warnings.length ? ` · ${warnings.length} 条提示` : ''}`
          : esc(r.error || '解析失败')}
      </div>
      ${warnings.length ? `<ul class="upload-report-warnings">${warnings.slice(0, 8).map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
    </div>`;
  }).join('');
  $('#uploadReportBody').innerHTML = `
    <div class="upload-report-summary">
      <span>成功 <b>${okCount}</b> 个</span>
      <span>失败 <b>${badCount}</b> 个</span>
      <span>新增 <b>${totalQuestions}</b> 题</span>
    </div>
    ${rows || '<div class="empty">没有收到文件</div>'}
    <p class="upload-report-tip">提示：重复题会被自动跳过；PDF 扫描件需要文字版或转用同源 JSON。</p>
  `;
  $('#uploadReportLayer').classList.remove('hidden');
}

/* ---------------- native reminders (Android app) ---------------- */

const NATIVE_REMINDER_STORE = 'cpa_android_reminders_v1';
let nativeReminders = [];
let editingReminderId = null;
let nativeRemindersLoaded = false;
let reminderEventsBound = false;

function nativeBridge() {
  return (window.TiHaiAndroid && typeof window.TiHaiAndroid.getReminders === 'function')
    ? window.TiHaiAndroid : null;
}

function reminderDefaultText(type) {
  switch (type) {
    case 'checkin': return '今天的题海时间到了，来做几道题吧。';
    case 'wrong': return '错题本里还有待复习的题，去看看吧。';
    case 'exam': return '学习计划时间到了，打开题海开始今天的任务。';
    default: return '该学习了，打开题海做几道题吧。';
  }
}

function reminderTypeLabel(type) {
  return { checkin: '每日打卡', wrong: '错题复习', exam: '模考 / 计划', custom: '自定义' }[type] || '自定义';
}

function reminderIcon(type) {
  return { checkin: '☀', wrong: '✎', exam: '◷', custom: '✦' }[type] || '✦';
}

function tomorrowIso() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function normalizeReminder(raw) {
  const type = ['checkin', 'wrong', 'exam', 'custom'].includes(raw?.type) ? raw.type : 'custom';
  let days = Array.isArray(raw?.days) ? raw.days.map(Number).filter(n => n >= 1 && n <= 7) : [1, 2, 3, 4, 5, 6, 7];
  if (!days.length) days = [1, 2, 3, 4, 5, 6, 7];
  return {
    id: String(raw?.id || `r_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`),
    type,
    text: String(raw?.text || reminderDefaultText(type)).slice(0, 80),
    time: /^\d{2}:\d{2}$/.test(String(raw?.time || '')) ? String(raw.time) : '20:00',
    repeat: raw?.repeat === 'once' ? 'once' : 'weekly',
    days,
    date: String(raw?.date || ''),
    enabled: raw?.enabled !== false,
  };
}

function loadNativeReminders() {
  let raw = '[]';
  try {
    const bridge = nativeBridge();
    raw = bridge ? bridge.getReminders() : (localStorage.getItem(NATIVE_REMINDER_STORE) || '[]');
  } catch (_) { raw = '[]'; }
  try {
    const parsed = JSON.parse(raw || '[]');
    nativeReminders = Array.isArray(parsed) ? parsed.map(normalizeReminder) : [];
  } catch (_) {
    nativeReminders = [];
  }
  nativeRemindersLoaded = true;
}

function saveNativeReminders() {
  const json = JSON.stringify(nativeReminders);
  try {
    const bridge = nativeBridge();
    if (bridge) bridge.saveReminders(json);
    else localStorage.setItem(NATIVE_REMINDER_STORE, json);
  } catch (err) {
    toast('提醒保存失败：' + err.message, 'bad');
    return false;
  }
  updateMeReminderSummary();
  return true;
}

function reminderDaysLabel(r) {
  if (r.repeat === 'once') {
    return r.date ? `仅一次 · ${r.date}` : '仅一次';
  }
  const days = [...r.days].sort((a, b) => a - b);
  if (days.length === 7) return '每天';
  if (days.length === 5 && days.every(d => d <= 5)) return '工作日';
  if (days.length === 2 && days.includes(6) && days.includes(7)) return '周末';
  const names = ['一', '二', '三', '四', '五', '六', '日'];
  return '周' + days.map(d => names[d - 1]).join('、');
}

function updateMeReminderSummary() {
  const el = $('#meReminderSummary');
  if (!el) return;
  const enabled = nativeReminders.filter(r => r.enabled);
  if (!enabled.length) {
    el.textContent = '设置每日打卡、错题复习或计划提醒';
  } else if (enabled.length === 1) {
    el.textContent = `已开启 1 条：${reminderTypeLabel(enabled[0].type)} · ${enabled[0].time}`;
  } else {
    el.textContent = `已开启 ${enabled.length} 条提醒`;
  }
}

function renderNativeReminderList() {
  const wrap = $('#reminderList');
  if (!wrap) return;
  const countEl = $('#reminderCount');
  if (countEl) countEl.textContent = `${nativeReminders.length} 条`;
  updateMeReminderSummary();
  if (!nativeReminders.length) {
    wrap.innerHTML = '<div class="reminder-empty"><strong>还没有提醒</strong>点击下方「新建提醒」，选择类型、时间和重复日期，保存后会出现在这里。</div>';
    return;
  }
  wrap.innerHTML = nativeReminders.map(r => `
    <div class="reminder-item ${r.enabled ? '' : 'off'}" data-reminder-id="${esc(r.id)}">
      <div class="ri-icon">${reminderIcon(r.type)}</div>
      <div class="ri-main">
        <div class="ri-title">${esc(reminderTypeLabel(r.type))}<span class="tag">${r.enabled ? '已开启' : '已关闭'}</span></div>
        <div class="ri-meta">${esc(r.text)}<br>${esc(r.time)} · ${esc(reminderDaysLabel(r))}</div>
      </div>
      <div class="ri-actions">
        <label class="mini-switch" title="开启或关闭此提醒">
          <input type="checkbox" data-reminder-toggle ${r.enabled ? 'checked' : ''} aria-label="开启提醒">
          <span></span>
        </label>
        <button class="ri-btn" type="button" data-reminder-edit>编辑</button>
        <button class="ri-btn danger" type="button" data-reminder-delete>删除</button>
      </div>
    </div>
  `).join('');
}

function setReminderFormMode(editing) {
  $('#reminderFormTitle').textContent = editing ? '编辑提醒' : '添加提醒';
  $('#reminderFormKicker').textContent = editing ? 'EDIT REMINDER' : 'NEW REMINDER';
  $('#reminderSaveBtn').textContent = editing ? '保存修改' : '保存提醒';
  $('#reminderCancelBtn').classList.toggle('hidden', !editing);
}

function syncReminderFormVisibility() {
  const once = $('#reminderRepeat').value === 'once';
  $('#reminderDaysField').classList.toggle('hidden', once);
  $('#reminderDateField').classList.toggle('hidden', !once);
  const dateEl = $('#reminderDate');
  if (dateEl) dateEl.min = new Date().toISOString().slice(0, 10);
  if (once && !$('#reminderDate').value) $('#reminderDate').value = tomorrowIso();
}

function resetReminderForm() {
  editingReminderId = null;
  setReminderFormMode(false);
  $('#reminderType').value = 'checkin';
  $('#reminderText').value = reminderDefaultText('checkin');
  $('#reminderTime').value = '20:00';
  $('#reminderRepeat').value = 'weekly';
  $$('#reminderDays input').forEach(cb => { cb.checked = true; });
  $('#reminderDate').value = tomorrowIso();
  syncReminderFormVisibility();
}

function fillReminderForm(r) {
  editingReminderId = r.id;
  setReminderFormMode(true);
  $('#reminderType').value = r.type;
  $('#reminderText').value = r.text;
  $('#reminderTime').value = r.time;
  $('#reminderRepeat').value = r.repeat;
  const set = new Set(r.days);
  $$('#reminderDays input').forEach(cb => { cb.checked = set.has(Number(cb.value)); });
  $('#reminderDate').value = r.date || tomorrowIso();
  syncReminderFormVisibility();
  $('#reminderForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function readReminderForm() {
  const type = $('#reminderType').value;
  const text = $('#reminderText').value.trim();
  const time = $('#reminderTime').value || '20:00';
  const repeat = $('#reminderRepeat').value === 'once' ? 'once' : 'weekly';
  const days = $$('#reminderDays input').filter(cb => cb.checked).map(cb => Number(cb.value));
  const date = $('#reminderDate').value || '';
  if (!text) throw new Error('请填写提醒文字');
  if (repeat === 'weekly' && !days.length) throw new Error('请至少选择一个重复星期');
  if (repeat === 'once') {
    if (!date) throw new Error('请选择提醒日期');
    const when = new Date(`${date}T${time}:00`);
    if (Number.isNaN(when.getTime()) || when.getTime() <= Date.now()) {
      throw new Error('请选择一个未来的日期和时间');
    }
  }
  const existing = nativeReminders.find(r => r.id === editingReminderId);
  return {
    id: editingReminderId || `r_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    type,
    text: text.slice(0, 80),
    time,
    repeat,
    days: repeat === 'weekly' ? days : [1, 2, 3, 4, 5, 6, 7],
    date: repeat === 'once' ? date : '',
    enabled: existing ? existing.enabled : true,
  };
}

async function refreshReminderPermission() {
  const title = $('#reminderStatusTitle');
  const sub = $('#reminderStatusSub');
  const dot = $('#reminderStatusDot');
  const btn = $('#reminderPermissionBtn');
  const exactBtn = $('#reminderExactBtn');
  const testBtn = $('#reminderTestBtn');
  const bridge = nativeBridge();
  if (!title) return;
  if (!bridge) {
    title.textContent = '当前是网页 / 预览环境';
    sub.textContent = '系统通知只在 Android App 内生效；这里可以预先配置，提醒保存在本机。';
    dot.classList.remove('ok');
    btn.classList.add('hidden');
    if (exactBtn) exactBtn.classList.add('hidden');
    if (testBtn) testBtn.disabled = true;
    return;
  }
  let stateText = 'denied';
  try { stateText = bridge.getReminderPermission(); } catch (_) {}
  let exact = 'granted';
  try {
    if (typeof bridge.getExactAlarmPermission === 'function') exact = bridge.getExactAlarmPermission();
  } catch (_) {}
  if (stateText === 'granted') {
    title.textContent = '系统通知已开启';
    sub.textContent = exact === 'granted'
      ? '提醒会由手机在本地按时发出，离线也可以收到。'
      : '提醒由手机本地发出；未开启精确提醒时，系统可能延迟几十秒。';
    dot.classList.add('ok');
    btn.classList.add('hidden');
    if (testBtn) testBtn.disabled = false;
  } else {
    title.textContent = '需要开启通知权限';
    sub.textContent = 'Android 13 及以上需要允许通知，提醒才会显示。';
    dot.classList.remove('ok');
    btn.classList.remove('hidden');
    if (testBtn) testBtn.disabled = false;
  }
  if (exactBtn) exactBtn.classList.toggle('hidden', exact === 'granted');
}

function initMeView() {
  if (!nativeRemindersLoaded) loadNativeReminders();
  updateMeReminderSummary();
}

function initRemindersView() {
  if (!nativeRemindersLoaded) loadNativeReminders();
  if (!reminderEventsBound) bindNativeReminderEvents();
  renderNativeReminderList();
  refreshReminderPermission();
  if (!$('#reminderText').value) resetReminderForm();
}

function bindNativeReminderEvents() {
  reminderEventsBound = true;
  const bridge = nativeBridge();

  $('#reminderForm').addEventListener('submit', e => {
    e.preventDefault();
    const wasEditing = !!editingReminderId;
    let reminder;
    try {
      reminder = readReminderForm();
    } catch (err) {
      toast(err.message, 'bad');
      return;
    }
    if (editingReminderId) {
      const idx = nativeReminders.findIndex(r => r.id === editingReminderId);
      if (idx >= 0) nativeReminders[idx] = reminder;
    } else {
      nativeReminders.unshift(reminder);
    }
    if (!saveNativeReminders()) return;
    renderNativeReminderList();
    resetReminderForm();
    toast(wasEditing ? '提醒已更新' : '提醒已保存', 'ok');
  });

  $('#reminderType').addEventListener('change', e => {
    const textEl = $('#reminderText');
    const defaults = ['checkin', 'wrong', 'exam', 'custom'].map(reminderDefaultText);
    const oldDefault = defaults.includes(textEl.value.trim()) || !textEl.value.trim();
    if (oldDefault) textEl.value = reminderDefaultText(e.target.value);
  });

  $('#reminderRepeat').addEventListener('change', syncReminderFormVisibility);

  $('#reminderCancelBtn').addEventListener('click', () => {
    resetReminderForm();
  });

  $('#reminderTestBtn').addEventListener('click', () => {
    if (!nativeBridge()) {
      toast('请安装 Android App 后测试系统通知', 'info');
      return;
    }
    try {
      nativeBridge().testReminder();
    } catch (err) {
      toast('测试通知发送失败：' + err.message, 'bad');
    }
  });

  $('#reminderPermissionBtn').addEventListener('click', () => {
    if (!nativeBridge()) return;
    nativeBridge().requestReminderPermission();
    setTimeout(refreshReminderPermission, 900);
  });

  $('#reminderExactBtn').addEventListener('click', () => {
    if (!nativeBridge() || typeof nativeBridge().requestExactAlarmPermission !== 'function') return;
    nativeBridge().requestExactAlarmPermission();
    setTimeout(refreshReminderPermission, 900);
  });

  $('#reminderList').addEventListener('click', async e => {
    const item = e.target.closest('[data-reminder-id]');
    if (!item) return;
    const id = item.dataset.reminderId;
    const reminder = nativeReminders.find(r => r.id === id);
    if (!reminder) return;
    if (e.target.closest('[data-reminder-edit]')) {
      fillReminderForm(reminder);
    } else if (e.target.closest('[data-reminder-delete]')) {
      if (!(await v2Confirm({
        title: '删除这条提醒？',
        body: `${reminderTypeLabel(reminder.type)} · ${reminder.time}。删除后无法恢复。`,
        okText: '删除',
        cancelText: '取消',
        danger: true,
      }))) return;
      nativeReminders = nativeReminders.filter(r => r.id !== id);
      if (editingReminderId === id) resetReminderForm();
      if (saveNativeReminders()) {
        renderNativeReminderList();
        toast('提醒已删除', 'ok');
      }
    }
  });

  $('#reminderList').addEventListener('change', e => {
    const input = e.target.closest('[data-reminder-toggle]');
    if (!input) return;
    const item = input.closest('[data-reminder-id]');
    const reminder = nativeReminders.find(r => r.id === item?.dataset.reminderId);
    if (!reminder) return;
    reminder.enabled = input.checked;
    if (saveNativeReminders()) renderNativeReminderList();
  });

  // Browser preview: permission is not applicable; bridge handles real Android.
  if (!bridge) refreshReminderPermission();
}

function bindEvents() {
  $$('.nav-item').forEach(btn => btn.addEventListener('click', () => setView(btn.dataset.view)));
  window.addEventListener('beforeunload', () => {
    if (state.quiz && !$('#quizLayer').classList.contains('hidden')) saveActiveQuiz();
  });
  $$('[data-view-jump]').forEach(btn => btn.addEventListener('click', () => setView(btn.dataset.viewJump)));
  $('#view-stats').addEventListener('click', e => {
    const target = e.target.closest('[data-stats-bank]');
    if (!target) return;
    state.statsBankId = String(target.dataset.statsBank);
    renderStatsView();
  });
  $('#examHistoryList').addEventListener('click', e => {
    const row = e.target.closest('[data-exam-result]');
    if (row) showExamResult(row.dataset.examResult);
  });
  $('#examResultClose').addEventListener('click', closeExamResult);
  $('#examResultLayer').addEventListener('click', e => {
    if (e.target === $('#examResultLayer')) closeExamResult();
  });
  $('#answerCardResult').addEventListener('click', () => {
    if (state.quiz?.session_id) showExamResult(state.quiz.session_id);
  });
  $('#resumeContinue').addEventListener('click', () => {
    const snap = state.resumableSnapshot || loadActiveSnapshot();
    if (snap) restoreActiveSnapshot(snap);
    else hideResumeBanner();
  });
  $('#resumeDiscard').addEventListener('click', async () => {
    if (!(await v2Confirm({ title: '放弃上次未完成的练习？', body: '已答进度和这一组的记录将被丢弃。', okText: '放弃', cancelText: '保留进度', danger: true }))) return;
    clearActiveSnapshot();
    toast('已放弃上次进度', 'info');
  });

  $('#openUpload').addEventListener('click', () => $('#fileInput').click());
  $('#uploadFromBanks').addEventListener('click', () => $('#fileInput').click());
  $('#chooseFiles').addEventListener('click', () => $('#fileInput').click());
  $('#fileInput').addEventListener('change', e => uploadFiles(e.target.files));

  const dz = $('#dropzone');
  ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, e => {
    e.preventDefault(); dz.classList.add('dragover');
  }));
  ['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, e => {
    e.preventDefault(); dz.classList.remove('dragover');
  }));
  dz.addEventListener('drop', e => uploadFiles(e.dataTransfer.files));

  $('#setupBank').addEventListener('change', async e => {
    state.setup.bankId = e.target.value;
    state.setup.chapter = '';
    saveSetupState();
    await loadMeta(state.setup.bankId);
  });
  $('#setupChapter').addEventListener('change', e => {
    state.setup.chapter = e.target.value;
    saveSetupState();
    updatePracticeHero();
  });
  $('#typePicker').addEventListener('click', e => {
    const btn = e.target.closest('.type-toggle');
    if (!btn) return;
    const t = btn.dataset.type;
    if (!t) {
      state.selectedTypes.clear();
    } else if (state.selectedTypes.has(t)) {
      state.selectedTypes.delete(t);
    } else {
      state.selectedTypes.add(t);
    }
    renderTypePicker(state.meta?.types || []);
    saveSetupState();
    updatePracticeHero();
  });
  $('#setupCount').addEventListener('change', e => {
    state.setup.count = Number(e.target.value);
    saveSetupState();
    updatePracticeHero();
  });
  $('#resetRecords').addEventListener('click', async () => {
    if (!(await v2Confirm({
      title: '清空所有练习记录？',
      body: '将清空练习记录、错题、正确率和打卡记录；题库与笔记会保留，但记录不可恢复。',
      okText: '清空',
      cancelText: '取消',
      danger: true,
    }))) return;
    try {
      await api('/api/reset-records', { method: 'POST' });
      toast('练习记录已清空', 'ok');
      await refresh();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  $('#noteBtn').addEventListener('click', () => {
    const q = state.quiz?.questions?.[state.index];
    if (!q) return;
    const open = !$('#noteLayer').classList.contains('hidden');
    if (open && state.noteTarget?.id === q.id && state.assistantTab === 'notes') closeNote();
    else openNote(q, 'quiz');
  });
  $('#favoriteBtn').addEventListener('click', () => {
    const q = state.quiz?.questions?.[state.index];
    if (q) toggleFavorite(q);
  });
  $('#aiBtn').addEventListener('click', () => {
    const q = state.quiz?.questions?.[state.index];
    if (!q) return;
    const open = !$('#noteLayer').classList.contains('hidden');
    if (open && state.noteTarget?.id === q.id && state.assistantTab === 'ai') closeNote();
    else openAI(q, 'quiz');
  });
  $('#assistantTabNotes').addEventListener('click', () => switchAssistantTab('notes'));
  $('#assistantTabAI').addEventListener('click', () => switchAssistantTab('ai'));
  $('#assistantTabCard').addEventListener('click', () => switchAssistantTab('card'));
  $('#closeNote').addEventListener('click', closeNote);
  $('#saveNote').addEventListener('click', saveNote);
  $('#clearNote').addEventListener('click', async () => {
    if (!state.noteTarget) return;
    if (!(await v2Confirm({ title: '清空这道题的笔记？', body: '清空后无法恢复。', okText: '清空', cancelText: '取消', danger: true }))) return;
    $('#noteText').value = '';
    await saveNote();
  });
  $('#noteText').addEventListener('input', () => setNoteStatus('有未保存的修改', false));
  $('#noteBackdrop').addEventListener('click', closeNote);
  $('#aiSettingsBtn').addEventListener('click', () => {
    const key = getAIKey();
    if (!key) {
      state.aiSettingsOpen = true;
    } else {
      state.aiSettingsOpen = !state.aiSettingsOpen;
      if (state.aiSettingsOpen) {
        $('#aiKeyInput').value = '';
        state.aiKeyStatusText = '';
        state.aiKeyStatusType = '';
      }
    }
    if (state.noteTarget) renderAITab();
  });
  $('#aiSettingsBack').addEventListener('click', () => {
    state.aiSettingsOpen = false;
    if (state.noteTarget) renderAITab();
  });
  $('#aiKeySave').addEventListener('click', async () => {
    const key = $('#aiKeyInput').value.trim();
    if (!key) {
      setAIKeyStatus('请先填写 DeepSeek API Key', 'bad');
      return;
    }
    setAIKeyStatus('正在测试连接…', '');
    $('#aiKeySave').disabled = true;
    try {
      const res = await fetch('/api/ai/test', {
        method: 'POST',
        headers: { 'X-DeepSeek-Key': key },
      });
      let data = {};
      try { data = await res.json(); } catch (_) {}
      if (!res.ok) throw new Error(data.detail || '连接失败');
      try { localStorage.setItem(AI_KEY_STORE, key); } catch (_) {}
      setAIKeyStatus('连接成功', 'ok');
      state.aiSettingsOpen = false;
      state.aiKeyStatusText = '';
      state.aiKeyStatusType = '';
      $('#aiKeyInput').value = '';
      toast('DeepSeek 连接成功', 'ok');
      if (state.noteTarget) renderAITab();
    } catch (err) {
      setAIKeyStatus(`连接失败：${err.message || '请检查 Key 和网络'}`, 'bad');
    } finally {
      $('#aiKeySave').disabled = false;
    }
  });
  $('#aiKeyClear').addEventListener('click', async () => {
    if (!(await v2Confirm({ title: '清除 DeepSeek API Key？', body: '本机保存的 Key 会被移除；下次使用 AI 需要重新填写。', okText: '清除', cancelText: '取消', danger: true }))) return;
    try { localStorage.removeItem(AI_KEY_STORE); } catch (_) {}
    $('#aiKeyInput').value = '';
    state.aiSettingsOpen = true;
    state.aiKeyStatusText = '已清除 Key';
    state.aiKeyStatusType = '';
    if (state.noteTarget) renderAITab();
  });
  $('#aiQuickPrompts').addEventListener('click', e => {
    const btn = e.target.closest('[data-ai-prompt]');
    if (btn) sendAIMessage(btn.dataset.aiPrompt);
  });
  $('#aiSend').addEventListener('click', () => sendAIMessage());
  $('#aiInput').addEventListener('input', e => {
    const el = e.target;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 96)}px`;
    $('#aiSend').disabled = state.aiGenerating || !el.value.trim();
  });
  $('#aiInput').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendAIMessage();
    }
  });
  $$('#modeGrid .seg').forEach(btn => btn.addEventListener('click', () => {
    state.setup.mode = btn.dataset.mode;
    saveSetupState();
    updateExamSetupVisibility();
    updatePracticeHero();
  }));
  $('#setupExamMinutes').addEventListener('input', e => {
    state.setup.examMinutes = Math.max(1, Number(e.target.value) || 60);
    saveSetupState();
    updatePracticeHero();
  });
  $('#checkinGoalInput').addEventListener('change', async e => {
    const goal = Number(e.target.value);
    if (!Number.isInteger(goal) || goal < 1 || goal > 100) {
      toast('每日目标请输入 1-100 的整数', 'bad');
      e.target.value = String(state.checkin?.goal || 20);
      return;
    }
    try {
      await api('/api/checkin/goal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ goal }),
      });
      await loadCheckin();
      toast(`每日目标已改为 ${goal} 题`, 'ok');
    } catch (err) {
      toast(err.message, 'bad');
      await loadCheckin();
    }
  });
  $('#checkinMakeupBtn').addEventListener('click', async () => {
    const day = state.checkin?.makeup?.day || '昨天';
    if (!(await v2Confirm({ title: `补签 ${day}？`, body: '每个自然月只能补签 1 次。', okText: '补签', cancelText: '取消' }))) return;
    try {
      const data = await api('/api/checkin/makeup', { method: 'POST' });
      state.checkin = data;
      renderCheckin();
      toast('补签成功', 'ok');
    } catch (err) {
      toast(err.message, 'bad');
      await loadCheckin();
    }
  });
  $('#checkinReminderToggle').addEventListener('click', toggleReminder);
  $('#checkinReminderTime').addEventListener('change', e => {
    state.reminder.time = e.target.value || '20:00';
    saveReminderSetting();
    renderReminderSetting();
  });
  $('#startQuiz').addEventListener('click', () => {
    if (!state.banks.length) {
      $('#fileInput').click();
      return;
    }
    startQuiz();
  });
  $('#practiceFavorites').addEventListener('click', async () => {
    if (!state.favoritesTotal) { toast('还没有收藏题', 'info'); return; }
    try {
      let offset = 0;
      let all = [];
      let total = state.favoritesTotal;
      while (all.length < total) {
        const data = await api(`/api/search?favorite_only=true&limit=200&offset=${offset}`);
        const batch = data.questions || [];
        all = [...all, ...batch];
        total = data.total || 0;
        offset = all.length;
        if (!batch.length) break;
      }
      const ids = all.map(q => q.id);
      if (!ids.length) { toast('还没有收藏题', 'info'); return; }
      startQuiz({ questionIds: ids });
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  $('#favoriteList').addEventListener('click', e => handleStudyClick(e, state.favorites));
  $('#searchResults').addEventListener('click', e => handleStudyClick(e, state.searchResults));
  $('#searchBtn').addEventListener('click', () => runSearch());
  $('#searchMore').addEventListener('click', e => {
    if (e.target.closest('#searchLoadMore')) runSearch(true);
  });
  $('#favoritesMore').addEventListener('click', e => {
    if (e.target.closest('#favoritesLoadMore')) loadFavorites(true);
  });
  $('#searchInput').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); runSearch(); }
  });
  $('#searchBankFilter').addEventListener('change', async () => {
    await loadSearchChapterFilter();
    if ($('#searchInput').value.trim()) runSearch();
  });
  $('#searchTypeFilter').addEventListener('change', () => {
    if ($('#searchInput').value.trim()) runSearch();
  });
  $('#searchChapterFilter').addEventListener('change', () => {
    if ($('#searchInput').value.trim()) runSearch();
  });
  $('#exportDataBtn').addEventListener('click', exportLearningData);
  $('#importDataBtn').addEventListener('click', () => $('#importDataFile').click());
  $('#importDataFile').addEventListener('change', e => {
    importLearningData(e.target.files?.[0]);
    e.target.value = '';
  });
  $('#importPreviewClose').addEventListener('click', () => {
    state.pendingImport = null;
    closeImportPreview();
  });
  $('#importPreviewCancel').addEventListener('click', () => {
    state.pendingImport = null;
    closeImportPreview();
  });
  $('#importPreviewConfirm').addEventListener('click', confirmImport);
  $('#importPreviewLayer').addEventListener('click', e => {
    if (e.target === $('#importPreviewLayer')) {
      state.pendingImport = null;
      closeImportPreview();
    }
  });
  ['#uploadReportClose', '#uploadReportDone'].forEach(sel => {
    $(sel).addEventListener('click', () => $('#uploadReportLayer').classList.add('hidden'));
  });
  $('#uploadReportLayer').addEventListener('click', e => {
    if (e.target === $('#uploadReportLayer')) $('#uploadReportLayer').classList.add('hidden');
  });

  $('#wrongBankFilter').addEventListener('change', async () => {
    await loadWrongFilters();
    loadWrong();
  });
  $('#wrongChapterFilter').addEventListener('change', loadWrong);
  $('#wrongTypeFilter').addEventListener('change', loadWrong);
  $('#showMastered').addEventListener('change', loadWrong);
  $('#practiceAllWrong').addEventListener('click', () => {
    const bankId = $('#wrongBankFilter').value;
    const chapter = $('#wrongChapterFilter').value;
    const qtype = $('#wrongTypeFilter').value;
    startQuiz({
      mode: 'wrong',
      bankId: bankId || undefined,
      chapter: chapter || null,
      qtype: qtype || null,
      count: 50,
    });
  });

  $('#wrongList').addEventListener('click', async e => {
    const card = e.target.closest('.wrong-card');
    if (!card) return;
    const qid = Number(card.dataset.qid);
    if (e.target.closest('[data-wrong-note]')) {
      const q = (state.wrongItems || []).find(x => x.id === qid);
      if (q) openNote(q, 'wrong');
      return;
    }
    if (e.target.closest('[data-wrong-favorite]')) {
      const q = (state.wrongItems || []).find(x => x.id === qid);
      if (q) toggleFavorite(q);
      return;
    }
    if (e.target.closest('[data-wrong-ai]')) {
      const q = (state.wrongItems || []).find(x => x.id === qid);
      if (q) openAI(q, 'wrong');
      return;
    }
    const toggle = e.target.closest('[data-wrong-toggle]');
    const inAction = e.target.closest('button, a');
    if (toggle || (!inAction && !e.target.closest('.wrong-detail'))) {
      const detail = $('.wrong-detail', card);
      detail.classList.toggle('hidden');
      const toggleBtn = $('[data-wrong-toggle]', card);
      if (toggleBtn) toggleBtn.textContent = detail.classList.contains('hidden') ? '查看答案与解析' : '收起答案';
      return;
    }
    if (e.target.closest('[data-wrong-practice]')) {
      startQuiz({ questionIds: [qid] });
    }
    if (e.target.closest('[data-wrong-master]')) {
      const mastered = !card.classList.contains('mastered');
      try {
        await api(`/api/wrong/${qid}/master`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mastered }),
        });
        toast(mastered ? '已标记掌握' : '已移回错题本', 'ok');
        await refresh();
      } catch (err) { toast(err.message, 'bad'); }
    }
  });

  $('#bankList').addEventListener('click', async e => {
    const practice = e.target.closest('[data-bank-practice]');
    if (practice) {
      setSetupBank(practice.dataset.bankPractice);
      setView('practice');
      return;
    }
    const del = e.target.closest('[data-bank-delete]');
    if (del) {
      const id = del.dataset.bankDelete;
      const bank = state.banks.find(b => String(b.id) === String(id));
      if (!(await v2Confirm({ title: `删除题库「${bank?.name || ''}」？`, body: '相关练习记录也会同时删除，且无法恢复。', okText: '删除', cancelText: '取消', danger: true }))) return;
      try {
        await api(`/api/banks/${id}`, { method: 'DELETE' });
        toast('题库已删除', 'ok');
        await refresh();
      } catch (err) { toast(err.message, 'bad'); }
    }
  });

const quitQuiz = async () => {
    const isExam = examActive();
    if (!(await v2Confirm({
      title: isExam ? '退出模拟考试？' : '退出这组题？',
      body: isExam ? '本次考试不会保存成绩。' : '已答记录会保留。',
      okText: '退出',
      cancelText: '继续作答',
      danger: isExam,
    }))) return;
    hideQuiz();
    refresh();
  };
  $('#quitQuiz').addEventListener('click', quitQuiz);
  $('#quitQuizText').addEventListener('click', quitQuiz);
  $('#answerCardBtn').addEventListener('click', () => {
    const q = state.quiz?.questions?.[state.index];
    if (!q) return;
    const open = !$('#noteLayer').classList.contains('hidden');
    if (open && state.noteTarget?.id === q.id && state.assistantTab === 'card') closeNote();
    else openAssistant(q, 'card', 'quiz');
  });
  $('#answerCardGrid').addEventListener('click', e => {
    const cell = e.target.closest('.answer-cell');
    if (cell) jumpToQuestion(Number(cell.dataset.index));
  });
  $('#answerCardBack').addEventListener('click', exitPracticeReview);
  $('#answerCardSubmit').addEventListener('click', () => submitExam(false));
  $('#examSubmitTop').addEventListener('click', () => submitExam(false));
  $('#qOptions').addEventListener('click', e => {
    if (e.target.closest('#revealAnswer')) {
      revealSubjective();
      return;
    }
    const examSelf = e.target.closest('[data-exam-self]');
    if (examSelf) {
      const q = state.quiz?.questions?.[state.index];
      if (q) gradeExamSubjective(q, examSelf.dataset.examSelf === 'ok');
      return;
    }
    const selfBtn = e.target.closest('[data-self]');
    if (selfBtn) {
      submitSubjective(selfBtn.dataset.self === 'ok');
      return;
    }
    const btn = e.target.closest('.option');
    if (btn) toggleOption(btn.dataset.key);
  });
  $('#submitBtn').addEventListener('click', submitAnswer);
  $('#prevBtn').addEventListener('click', prevQuestion);
  $('#nextBtn').addEventListener('click', nextQuestion);
  $('#retryWrong').addEventListener('click', retryWrong);
  $('#newQuiz').addEventListener('click', () => {
    hideQuiz();
    startQuiz();
  });
  $('#backHome').addEventListener('click', () => {
    hideQuiz();
    setView('practice');
    refresh();
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !$('#examResultLayer').classList.contains('hidden')) {
      closeExamResult();
      return;
    }
    if (e.key === 'Escape' && !$('#importPreviewLayer').classList.contains('hidden')) {
      state.pendingImport = null;
      closeImportPreview();
      return;
    }
    if (e.key === 'Escape' && !$('#uploadReportLayer').classList.contains('hidden')) {
      $('#uploadReportLayer').classList.add('hidden');
      return;
    }
    if (e.key === 'Escape' && !$('#noteLayer').classList.contains('hidden')) {
      closeNote();
      return;
    }
    if (!$('#examResultLayer').classList.contains('hidden')) return;
    if (!$('#importPreviewLayer').classList.contains('hidden')) return;
    if (!$('#uploadReportLayer').classList.contains('hidden')) return;
    if (!$('#noteLayer').classList.contains('hidden')) return;
    if ($('#quizLayer').classList.contains('hidden')) return;
    if (!$('#quizResult').classList.contains('hidden')) return;
    if (e.target.closest('input, textarea, select')) return;
    if (e.key === 'Enter') {
      if (!$('#submitBtn').classList.contains('hidden') && !$('#submitBtn').disabled) submitAnswer();
      else if (!$('#nextBtn').classList.contains('hidden')) nextQuestion();
    }
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      prevQuestion();
      return;
    }
    if (/^[A-Ea-e]$/.test(e.key)) {
      const btn = $(`#qOptions .option[data-key="${e.key.toUpperCase()}"]`);
      if (btn) toggleOption(btn.dataset.key);
    }
  });
}

(async function init() {
  loadSavedSetup();
  loadReminderSetting();
  bindEvents();
  window.__tihaiOpenView = (view) => {
    if (view && VIEW_META[view]) setView(view);
  };
  window.__tihaiPermissionChanged = () => refreshReminderPermission();
  window.__tihaiHandleBack = () => {
    const open = id => { const el = $(id); return el && !el.classList.contains('hidden'); };
    if (open('#v2ConfirmLayer')) {
      $('#v2ConfirmCancel').click();
      return true;
    }
    if (document.body.classList.contains('setup-open')) {
      if (typeof window.closeV2Setup === 'function') window.closeV2Setup();
      return true;
    }
    if (open('#importPreviewLayer')) {
      state.pendingImport = null;
      closeImportPreview();
      return true;
    }
    if (open('#uploadReportLayer')) {
      $('#uploadReportLayer').classList.add('hidden');
      return true;
    }
    if (open('#examResultLayer')) {
      closeExamResult();
      return true;
    }
    if (open('#noteLayer')) {
      closeNote();
      return true;
    }
    if (open('#quizLayer')) {
      if (open('#quizResult')) {
        hideQuiz();
        setView('practice');
        refresh();
        return true;
      }
      $('#quitQuiz').click();
      return true;
    }
    if (['banks', 'data', 'reminders'].includes(state.view)) {
      setView('me');
      return true;
    }
    if (state.view === 'search') {
      setView('practice');
      return true;
    }
    if (state.view === 'favorites') {
      setView('wrong');
      return true;
    }
    if (state.view !== 'practice') {
      setView('practice');
      return true;
    }
    return false;
  };
  let launchView = '';
  try {
    if (window.TiHaiAndroid && typeof window.TiHaiAndroid.consumeLaunchView === 'function') {
      launchView = window.TiHaiAndroid.consumeLaunchView();
    }
  } catch (_) {}
  setView(launchView && VIEW_META[launchView] ? launchView : 'practice');
  updateExamSetupVisibility();
  startReminderTimer();
  try {
    await refresh();
    const snapshot = loadActiveSnapshot();
    if (snapshot) showResumeBanner(snapshot);
  } catch (err) {
    toast(`加载失败：${err.message}`, 'bad');
  }
})();
