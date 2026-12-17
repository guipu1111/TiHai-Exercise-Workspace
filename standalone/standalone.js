(() => {
  'use strict';

  const STORE_KEY = 'cpa_economic_law_quiz_v1';
  const TYPE_ORDER = ['判断题', '单选题', '多选题', '填空题', '简答题', '案例分析题'];
  const OBJECTIVE = new Set(['判断题', '单选题', '多选题']);

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const esc = (v) => String(v ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');

  const isObjective = (t) => OBJECTIVE.has(t);

  const status = {
    view: 'practice',
    quiz: null,
    index: 0,
    selected: new Set(),
    submitted: false,
    results: [],
    selectedTypes: new Set(),
  };

  function defaultState() {
    return { version: 1, answers: {}, wrong: {} };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      return {
        version: 1,
        answers: parsed.answers && typeof parsed.answers === 'object' ? parsed.answers : {},
        wrong: parsed.wrong && typeof parsed.wrong === 'object' ? parsed.wrong : {},
      };
    } catch (_) {
      return defaultState();
    }
  }

  let S = loadState();

  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(S)); } catch (_) {}
  }

  function toast(msg, type = 'info') {
    const wrap = $('#toastWrap');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(6px)';
      el.style.transition = '.2s ease';
      setTimeout(() => el.remove(), 220);
    }, 3200);
  }

  const shuffle = (arr) => {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };

  const formatAnswer = (q) => {
    if (!isObjective(q.sec)) return q.a || '题库未提供参考答案。';
    if (q.sec === '判断题') return q.a;
    return String(q.a || '').split('').join('、');
  };

  function fallbackExplain(q) {
    if (q.sec === '判断题') {
      return `题库未提供详细解析。本题判断为“${q.a}”，请对照题干中的主体、绝对词、时间、制度等关键词记忆。`;
    }
    const correct = (q.opts || []).filter(o => String(q.a).includes(o.k));
    if (correct.length) {
      return `题库未提供详细解析。正确选项：${correct.map(o => `${o.k}. ${o.t}`).join('；')}。建议把正确项与题干关键词绑定记忆，错误项通常是张冠李戴、绝对化或范围扩大。`;
    }
    return `题库未提供详细解析。本题正确答案是 ${formatAnswer(q)}。`;
  }

  function explainOf(q) {
    if (!isObjective(q.sec)) return q.ex || '主观题以参考答案为准，建议对照关键词自评。';
    return q.ex || fallbackExplain(q);
  }

  function summary() {
    const valid = new Set(DATA.map(q => String(q.id)));
    const answers = Object.entries(S.answers)
      .filter(([id]) => valid.has(id))
      .map(([, a]) => a);
    const attempts = answers.reduce((n, a) => n + (a.attempts || 0), 0);
    const correct = answers.reduce((n, a) => n + (a.correct || 0), 0);
    const wrongs = Object.entries(S.wrong)
      .filter(([id]) => valid.has(id))
      .map(([, w]) => w);
    return {
      attempts,
      correct,
      accuracy: attempts ? Math.round((correct / attempts) * 100) : 0,
      seen: answers.length,
      wrongActive: wrongs.filter(w => !w.mastered).length,
      mastered: wrongs.filter(w => w.mastered).length,
      wrongTotal: wrongs.length,
    };
  }

  function accuracyText(value, attempts) {
    return attempts ? `${value}%` : '--';
  }

  function setView(view) {
    status.view = view;
    document.body.dataset.view = view;
    $$('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.view === view));
    $$('.view').forEach(v => v.classList.toggle('active', v.id === `view-${view}`));
    if (view === 'wrong') renderWrong();
    if (view === 'stats') renderStatsView();
  }

  function renderSetup() {
    const chapters = [...new Set(DATA.map(q => q.ch))].sort((a, b) => Number(a) - Number(b));
    const chapter = $('#setupChapter');
    const currentChapter = chapter.value;
    chapter.innerHTML = '<option value="">全部章节</option>' + chapters.map(ch => {
      const count = DATA.filter(q => String(q.ch) === String(ch)).length;
      return `<option value="${esc(ch)}">第${esc(ch)}章（${count}）</option>`;
    }).join('');
    chapter.value = chapters.some(ch => String(ch) === currentChapter) ? currentChapter : '';

    const type = $('#typePicker');
    const typeCounts = {};
    TYPE_ORDER.forEach(t => { typeCounts[t] = DATA.filter(q => q.sec === t).length; });
    const allActive = status.selectedTypes.size === 0;
    type.innerHTML = `<button type="button" class="type-toggle ${allActive ? 'active' : ''}" data-type="">全部题型</button>` +
      TYPE_ORDER.filter(t => typeCounts[t]).map(t =>
        `<button type="button" class="type-toggle ${status.selectedTypes.has(t) ? 'active' : ''}" data-type="${esc(t)}">${esc(t)}<small>${typeCounts[t]}</small></button>`
      ).join('');

    $('#typeChips').innerHTML = TYPE_ORDER.map(t => {
      const count = DATA.filter(q => q.sec === t).length;
      return count ? `<span class="type-chip">${esc(t)} <b>${count}</b></span>` : '';
    }).join('');
  }

  function renderWrongFilters() {
    const chapters = [...new Set(DATA.map(q => q.ch))].sort((a, b) => Number(a) - Number(b));
    const chapter = $('#wrongChapter');
    const oldChapter = chapter.value;
    chapter.innerHTML = '<option value="">全部章节</option>' + chapters.map(ch =>
      `<option value="${esc(ch)}">第${esc(ch)}章</option>`
    ).join('');
    chapter.value = chapters.some(ch => String(ch) === String(oldChapter)) ? oldChapter : '';

    const type = $('#wrongType');
    const oldType = type.value;
    type.innerHTML = '<option value="">全部题型</option>' + TYPE_ORDER.map(t => {
      const count = DATA.filter(q => q.sec === t).length;
      return count ? `<option value="${esc(t)}">${esc(t)}（${count}）</option>` : '';
    }).join('');
    type.value = TYPE_ORDER.includes(oldType) ? oldType : '';
  }

  function renderHomeStats() {
    const s = summary();
    $('#statTotal').textContent = DATA.length;
    $('#statSeen').textContent = s.seen;
    $('#statWrong').textContent = s.wrongActive;
    $('#statAccuracy').textContent = s.attempts ? `${s.accuracy}%` : '--';
    $('#statAttempts').textContent = s.attempts ? `累计 ${s.attempts} 次作答` : '还没有练习记录';
    $('#navWrong').textContent = s.wrongActive;
    $('#navWrong').style.display = s.wrongActive ? 'grid' : 'none';
    $('#miniDone').textContent = s.seen;
    $('#miniWrong').textContent = s.wrongActive;
  }

  function record(q, correct) {
    const key = String(q.id);
    const a = S.answers[key] || { attempts: 0, correct: 0 };
    a.attempts = (a.attempts || 0) + 1;
    a.correct = (a.correct || 0) + (correct ? 1 : 0);
    a.last = correct ? 1 : 0;
    a.at = Date.now();
    S.answers[key] = a;

    const w = S.wrong[key];
    if (correct) {
      if (w) {
        w.streak = (w.streak || 0) + 1;
        w.mastered = w.streak >= 2;
      }
    } else {
      S.wrong[key] = {
        count: (w && w.count || 0) + 1,
        streak: 0,
        mastered: false,
        at: Date.now(),
      };
    }
    save();
    renderHomeStats();
  }

  function chosenIsCorrect(q, chosen) {
    if (!isObjective(q.sec)) return chosen === '__self_ok__';
    if (q.sec === '判断题') return chosen === q.a;
    if (q.sec === '多选题') {
      return [...chosen].sort().join('') === [...String(q.a)].sort().join('');
    }
    return chosen === q.a;
  }

  function startQuiz(opts = {}) {
    let pool;
    let mode = opts.mode || $('.mode.active')?.dataset.mode || 'random';
    if (opts.ids) {
      pool = opts.ids.map(id => DATA.find(q => q.id === id)).filter(Boolean);
      mode = 'wrong';
    } else {
      const chapter = opts.chapter !== undefined ? opts.chapter : $('#setupChapter').value;
      let typeSet;
      if (Array.isArray(opts.types)) typeSet = new Set(opts.types);
      else if (opts.type !== undefined) typeSet = opts.type ? new Set([opts.type]) : new Set();
      else typeSet = status.selectedTypes;
      const rawCount = $('#setupCount').value;
      const count = Number(opts.count || (rawCount === 'all' ? DATA.length : rawCount)) || 10;
      pool = DATA.filter(q =>
        (!chapter || String(q.ch) === String(chapter)) &&
        (!typeSet.size || typeSet.has(q.sec))
      );

      if (mode === 'wrong') {
        pool = pool.filter(q => S.wrong[q.id] && !S.wrong[q.id].mastered);
        if (!pool.length) { toast('错题本是空的，先做一组练习吧', 'info'); return; }
      } else if (mode === 'weak') {
        pool = pool.slice().sort((a, b) => {
          const wa = S.wrong[a.id]?.count || 0;
          const wb = S.wrong[b.id]?.count || 0;
          return wb - wa;
        });
        if (pool.every(q => !S.wrong[q.id])) pool = shuffle(pool);
      } else if (mode === 'mock') {
        pool = balanced(pool, count);
      } else {
        pool = shuffle(pool);
      }

      if (!opts.ids) pool = pool.slice(0, Math.min(count, pool.length));
    }

    if (!pool.length) { toast('没有符合条件的题目', 'info'); return; }
    status.quiz = { items: pool, mode };
    status.index = 0;
    status.results = [];
    showQuiz();
    renderQuestion();
  }

  function balanced(pool, count) {
    const groups = new Map();
    pool.forEach(q => {
      const k = `${q.ch}|${q.sec}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(q);
    });
    for (const arr of groups.values()) {
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
    }
    const out = [];
    const keys = [...groups.keys()];
    while (out.length < count && keys.length) {
      for (const k of [...keys]) {
        const arr = groups.get(k);
        if (arr && arr.length) out.push(arr.pop());
        else keys.splice(keys.indexOf(k), 1);
        if (out.length >= count) break;
      }
    }
    return out;
  }

  function showQuiz() {
    $('#quizLayer').classList.remove('hidden');
    $('#quizResult').classList.add('hidden');
    $('#quizContent').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function hideQuiz() {
    $('#quizLayer').classList.add('hidden');
    document.body.style.overflow = '';
  }

  function renderQuestion() {
    const q = status.quiz.items[status.index];
    status.selected = new Set();
    status.submitted = false;
    $('#qType').textContent = q.sec;
    $('#qType').className = `badge ${q.sec === '判断题' ? 'green' : isObjective(q.sec) ? '' : 'amber'}`;
    $('#qChapter').textContent = `第${q.ch}章`;
    $('#qDifficulty').textContent = '课堂测试题';
    $('#qStem').textContent = q.q;
    $('#nextBtn').textContent = status.index === status.quiz.items.length - 1 ? '查看结果 →' : '下一题 →';

    if (!isObjective(q.sec)) {
      $('#qOptions').innerHTML = `
        <div class="subjective-box">
          <div class="subjective-hint">主观题：先自己作答，再查看参考答案，最后按实际情况自评。</div>
          <textarea id="subjectiveInput" rows="5" placeholder="在这里写下你的答案或关键词…"></textarea>
          <div class="subjective-actions"><button class="btn btn-primary" id="revealAnswer" type="button">查看参考答案</button></div>
          <div id="referenceAnswer" class="reference hidden">
            <div class="reference-label">参考答案</div>
            <div class="reference-text">${esc(q.a || '题库未提供参考答案。')}</div>
            ${q.ex ? `<div class="reference-explain"><b>解析：</b>${esc(q.ex)}</div>` : ''}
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
      updateChrome();
      return;
    }

    const options = q.sec === '判断题'
      ? [{ k: '对', t: '正确' }, { k: '错', t: '错误' }]
      : q.opts;
    $('#qOptions').innerHTML = options.map(o => `
      <button class="option" data-key="${esc(o.k)}" type="button">
        <span class="opt-key">${esc(o.k)}</span>
        <span class="opt-text">${esc(o.t)}</span>
      </button>
    `).join('');
    $('#feedback').className = 'feedback hidden';
    $('#feedback').innerHTML = '';
    $('#submitBtn').classList.remove('hidden');
    $('#submitBtn').disabled = true;
    $('#nextBtn').classList.add('hidden');
    updateChrome();
  }

  function updateChrome() {
    const correct = status.results.filter(r => r.correct).length;
    $('#quizProgress').style.width = `${(status.index / status.quiz.items.length) * 100}%`;
    $('#quizCounter').textContent = `${status.index + 1} / ${status.quiz.items.length}`;
    $('#quizScore').textContent = status.results.length ? `${correct} 分` : '0 分';
  }

  function toggleOption(key) {
    if (status.submitted) return;
    const q = status.quiz.items[status.index];
    if (q.sec === '多选题') {
      if (status.selected.has(key)) status.selected.delete(key);
      else status.selected.add(key);
    } else {
      status.selected = new Set([key]);
    }
    $$('#qOptions .option').forEach(b => b.classList.toggle('selected', status.selected.has(b.dataset.key)));
    $('#submitBtn').disabled = status.selected.size === 0;
  }

  function paintObjective(q, answer, chosen) {
    const correctKeys = new Set(String(answer).split(''));
    const chosenKeys = new Set(String(chosen).split(''));
    $$('#qOptions .option').forEach(b => {
      const k = b.dataset.key;
      b.disabled = true;
      if (correctKeys.has(k)) b.classList.add('correct');
      else if (chosenKeys.has(k)) b.classList.add('wrong');
      else b.classList.add('dim');
      b.classList.toggle('selected', chosenKeys.has(k));
    });
  }

  function submitObjective() {
    if (status.submitted || !status.selected.size) return;
    const q = status.quiz.items[status.index];
    const chosen = [...status.selected].sort().join('');
    const correct = chosenIsCorrect(q, chosen);
    status.submitted = true;
    status.results.push({ q, chosen, correct });
    record(q, correct);
    paintObjective(q, q.a, chosen);
    showObjectiveFeedback(q, correct, chosen);
    $('#submitBtn').classList.add('hidden');
    $('#nextBtn').classList.remove('hidden');
    updateChrome();
  }

  function showObjectiveFeedback(q, correct, chosen) {
    const box = $('#feedback');
    box.className = `feedback ${correct ? 'ok' : 'bad'}`;
    box.innerHTML = `
      <strong>${correct ? '答对了' : '答错了'} · 正确答案：${esc(formatAnswer(q))}</strong>
      <div class="answer-line">你的选择：${esc(chosen || '未选')}</div>
      <div class="explain">${esc(explainOf(q))}</div>
    `;
  }

  function submitSubjective(ok) {
    if (status.submitted) return;
    const q = status.quiz.items[status.index];
    const chosen = ok ? '__self_ok__' : '__self_no__';
    status.submitted = true;
    status.results.push({ q, chosen, correct: ok });
    record(q, ok);
    const box = $('#feedback');
    box.className = `feedback ${ok ? 'ok' : 'bad'}`;
    box.innerHTML = `
      <strong>${ok ? '已记录：自评答对' : '已记录：自评没答对'}</strong>
      <div class="answer-line">参考答案：</div>
      <div class="long-answer">${esc(q.a || '题库未提供参考答案。')}</div>
      <div class="explain">${esc(q.ex || '题库未提供解析。')}</div>
    `;
    $('#selfGrade')?.classList.add('hidden');
    $('#nextBtn').classList.remove('hidden');
    updateChrome();
  }

  function nextQuestion() {
    if (!status.submitted) return;
    if (status.index >= status.quiz.items.length - 1) { finishQuiz(); return; }
    status.index += 1;
    renderQuestion();
  }

  function finishQuiz() {
    $('#quizContent').classList.add('hidden');
    $('#quizResult').classList.remove('hidden');
    const total = status.quiz.items.length;
    const correct = status.results.filter(r => r.correct).length;
    const percent = total ? Math.round((correct / total) * 100) : 0;
    $('#resultScore').textContent = percent;
    $('#resultRing').style.setProperty('--p', `${percent}%`);
    $('#resultTitle').textContent = percent >= 90 ? '这组很稳，继续保持' : percent >= 70 ? '基础不错，错题再练一遍' : '错题有点多，先攻克错题本';
    $('#resultSub').textContent = `答对 ${correct} / ${total} 题，正确率 ${percent}%。做错的题已自动加入错题本。`;
    const wrong = status.results.filter(r => !r.correct);
    $('#retryWrong').disabled = wrong.length === 0;
    $('#resultWrongList').innerHTML = wrong.length ? wrong.map(r => `
      <div class="result-wrong-item">
        <strong>${esc(r.q.q)}</strong>
        <div>${isObjective(r.q.sec) ? '正确答案' : '参考答案'}：<span class="ans">${esc(formatAnswer(r.q))}</span></div>
        <div class="muted">解析：${esc(explainOf(r.q))}</div>
      </div>
    `).join('') : `<div class="empty" style="padding:22px"><strong>全对</strong><span>这组没有错题，换一组继续。</span></div>`;
    $('#quizLayer').scrollTop = 0;
  }

  function renderWrong() {
    const includeMastered = $('#showMastered').checked;
    const chapter = $('#wrongChapter').value;
    const type = $('#wrongType').value;
    const entries = Object.entries(S.wrong)
      .map(([id, w]) => ({ q: DATA.find(x => String(x.id) === String(id)), w }))
      .filter(x => x.q && (includeMastered || !x.w.mastered)
        && (!chapter || String(x.q.ch) === String(chapter))
        && (!type || x.q.sec === type))
      .sort((a, b) => (a.w.mastered - b.w.mastered) || (b.w.count - a.w.count));
    const wrap = $('#wrongList');
    if (!entries.length) {
      wrap.innerHTML = `<div class="empty"><strong>${includeMastered ? '当前筛选下没有错题' : '没有待攻克的错题'}</strong><span>做错的题会自动收进来；连续答对 2 次或手动标记后会移出。</span></div>`;
      return;
    }
    wrap.innerHTML = entries.map(({ q, w }) => {
      const opts = q.opts && q.opts.length ? `<div class="wrong-options">${q.opts.map(o => `<div><b>${esc(o.k)}.</b> ${esc(o.t)}</div>`).join('')}</div>` : '';
      return `<article class="wrong-card ${w.mastered ? 'mastered' : ''}" data-qid="${q.id}">
        <div class="wrong-head">
          <span class="badge">${esc(q.sec)}</span>
          ${w.mastered ? '<span class="badge green">已掌握</span>' : `<span class="badge red">错 ${w.count} 次</span>`}
          <span class="muted">第${q.ch}章</span>
        </div>
        <div class="wrong-stem">${esc(q.q)}</div>
        ${opts}
        <div class="wrong-actions">
          <button class="btn btn-ghost" data-wrong-toggle>查看答案与解析</button>
          <button class="btn btn-primary" data-wrong-practice>再练这题</button>
          <button class="btn btn-ghost" data-wrong-master>${w.mastered ? '移回错题本' : '标记已掌握'}</button>
        </div>
        <div class="wrong-detail hidden">
          <div><b>${isObjective(q.sec) ? '正确答案' : '参考答案'}：</b><span class="correct-opt">${esc(formatAnswer(q))}</span></div>
          <div style="margin-top:5px"><b>解析：</b>${esc(explainOf(q))}</div>
        </div>
      </article>`;
    }).join('');
  }

  function renderStatsView() {
    const s = summary();
    $('#statTotalAttempts').textContent = s.attempts;
    $('#statTotalCorrect').textContent = s.correct;
    $('#statWrongTotal').textContent = s.wrongTotal;
    $('#statMastered').textContent = s.mastered;

    const byType = {};
    const byChapter = {};
    DATA.forEach(q => {
      const a = S.answers[q.id];
      if (!a) return;
      const t = byType[q.sec] || (byType[q.sec] = { attempts: 0, correct: 0 });
      const c = byChapter[q.ch] || (byChapter[q.ch] = { attempts: 0, correct: 0 });
      t.attempts += a.attempts || 0;
      t.correct += a.correct || 0;
      c.attempts += a.attempts || 0;
      c.correct += a.correct || 0;
    });
    const typeRows = TYPE_ORDER.filter(t => byType[t]).map(t => {
      const v = byType[t];
      return barRow(t, Math.round(v.correct / v.attempts * 100), v.attempts);
    });
    $('#typeBars').innerHTML = typeRows.length ? typeRows.join('') : emptyBlock('还没有数据', '先做一组题，正确率会出现在这里。');
    const chapterRows = Object.keys(byChapter).sort((a, b) => Number(a) - Number(b)).map(ch => {
      const v = byChapter[ch];
      return barRow(`第${ch}章`, Math.round(v.correct / v.attempts * 100), v.attempts);
    });
    $('#chapterBars').innerHTML = chapterRows.length ? chapterRows.join('') : emptyBlock('还没有章节数据', '做完题后，这里会按章节统计正确率。');
  }

  function barRow(label, accuracy, attempts) {
    const tone = accuracy >= 80 ? 'green' : accuracy < 60 ? 'red' : '';
    return `<div class="bar-row">
      <div class="bar-label"><span>${esc(label)}</span><span>${accuracy}% · ${attempts} 次</span></div>
      <div class="bar-track"><div class="bar-fill ${tone}" style="width:${Math.max(0, Math.min(100, accuracy))}%"></div></div>
    </div>`;
  }

  function emptyBlock(title, sub) {
    return `<div class="empty" style="padding:24px 10px"><strong>${esc(title)}</strong><span>${esc(sub)}</span></div>`;
  }

  function bind() {
    $$('.nav-item').forEach(b => b.addEventListener('click', () => setView(b.dataset.view)));
    $$('#modeGrid .mode').forEach(b => b.addEventListener('click', () => {
      $$('#modeGrid .mode').forEach(x => x.classList.remove('active'));
      b.classList.add('active');
    }));
    $('#setupCount').addEventListener('change', e => {
      $('#setupPill').textContent = e.target.value === 'all' ? `全部 ${DATA.length} 题` : `${e.target.value} 题`;
    });
    $('#typePicker').addEventListener('click', e => {
      const btn = e.target.closest('.type-toggle');
      if (!btn) return;
      const t = btn.dataset.type;
      if (!t) {
        status.selectedTypes.clear();
      } else if (status.selectedTypes.has(t)) {
        status.selectedTypes.delete(t);
      } else {
        status.selectedTypes.add(t);
      }
      renderSetup();
    });
    $('#startQuiz').addEventListener('click', () => startQuiz());
    $('#quickStart').addEventListener('click', () => {
      setView('practice');
      $('#startQuiz').scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    $('#resetData').addEventListener('click', () => {
      if (!confirm('清空本机的练习记录、错题和正确率？此操作不可恢复。')) return;
      localStorage.removeItem(STORE_KEY);
      S = defaultState();
      renderAll();
      toast('记录已清空', 'ok');
    });
    $('#showMastered').addEventListener('change', renderWrong);
    $('#wrongChapter').addEventListener('change', renderWrong);
    $('#wrongType').addEventListener('change', renderWrong);
    $('#practiceAllWrong').addEventListener('click', () => startQuiz({
      mode: 'wrong',
      chapter: $('#wrongChapter').value,
      type: $('#wrongType').value,
      count: 50,
    }));

    $('#wrongList').addEventListener('click', e => {
      const card = e.target.closest('.wrong-card');
      if (!card) return;
      const qid = Number(card.dataset.qid);
      if (e.target.closest('[data-wrong-toggle]')) {
        const detail = $('.wrong-detail', card);
        detail.classList.toggle('hidden');
        e.target.closest('[data-wrong-toggle]').textContent = detail.classList.contains('hidden') ? '查看答案与解析' : '收起答案';
      }
      if (e.target.closest('[data-wrong-practice]')) startQuiz({ ids: [qid] });
      if (e.target.closest('[data-wrong-master]')) {
        if (!S.wrong[qid]) return;
        S.wrong[qid].mastered = !S.wrong[qid].mastered;
        S.wrong[qid].streak = S.wrong[qid].mastered ? 2 : 0;
        save();
        renderAll();
        toast(S.wrong[qid].mastered ? '已标记掌握' : '已移回错题本', 'ok');
      }
    });

    $('#qOptions').addEventListener('click', e => {
      if (e.target.closest('#revealAnswer')) {
        $('#revealAnswer').classList.add('hidden');
        $('#referenceAnswer').classList.remove('hidden');
        return;
      }
      const self = e.target.closest('[data-self]');
      if (self) { submitSubjective(self.dataset.self === 'ok'); return; }
      const opt = e.target.closest('.option');
      if (opt) toggleOption(opt.dataset.key);
    });
    $('#submitBtn').addEventListener('click', submitObjective);
    $('#nextBtn').addEventListener('click', nextQuestion);
    $('#quitQuiz').addEventListener('click', () => {
      if (!confirm('退出这组题？已答记录会保留。')) return;
      hideQuiz();
      renderAll();
    });
    $('#retryWrong').addEventListener('click', () => {
      const ids = status.results.filter(r => !r.correct).map(r => r.q.id);
      if (ids.length) startQuiz({ ids });
    });
    $('#newQuiz').addEventListener('click', () => {
      hideQuiz();
      startQuiz();
    });
    $('#backHome').addEventListener('click', () => {
      hideQuiz();
      setView('practice');
      renderAll();
    });
    document.addEventListener('keydown', e => {
      if ($('#quizLayer').classList.contains('hidden')) return;
      if (e.key === 'Enter') {
        if (!$('#submitBtn').classList.contains('hidden') && !$('#submitBtn').disabled) submitObjective();
        else if (!$('#nextBtn').classList.contains('hidden')) nextQuestion();
      }
      if (/^[A-Ea-e]$/.test(e.key)) {
        const opt = $(`#qOptions .option[data-key="${e.key.toUpperCase()}"]`);
        if (opt) toggleOption(opt.dataset.key);
      }
    });
  }

  function renderAll() {
    renderHomeStats();
    renderSetup();
    renderWrongFilters();
    renderStatsView();
    if (status.view === 'wrong') renderWrong();
  }

  bind();
  setView('practice');
  renderAll();
})();
