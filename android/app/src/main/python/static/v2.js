/*
 * 题海 · 手机端改版交互层（v2）
 * 只做：设置 sheet、错题/收藏入口、返回、确认 sheet、日期、提醒入口等轻量连接。
 * 核心业务（答题 / 练习 / 同步 / 备份）仍由 app.js 与既有 API 负责。
 */
(() => {
  "use strict";

  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => Array.from(root.querySelectorAll(s));

  const setupPanel = $('#settingsPanel');
  const setupBackdrop = $('#v2SheetBackdrop');

  function openSetup() {
    if (!setupPanel || !state.banks.length) return;
    setupPanel.classList.remove('hidden');
    setupPanel.setAttribute('aria-hidden', 'false');
    if (setupBackdrop) setupBackdrop.classList.remove('hidden');
    document.body.classList.add('setup-open');
    setTimeout(() => {
      const close = $('#v2CloseSetup');
      if (close) close.focus({ preventScroll: true });
    }, 40);
  }
  function closeSetup() {
    if (setupPanel) setupPanel.setAttribute('aria-hidden', 'true');
    if (setupBackdrop) setupBackdrop.classList.add('hidden');
    document.body.classList.remove('setup-open');
  }
  window.openV2Setup = openSetup;
  window.closeV2Setup = closeSetup;

  // Put the mode picker inside the bottom sheet; keep its IDs/behaviour intact.
  const modeBlock = $('#heroModeBlock');
  const sheetHead = setupPanel ? setupPanel.querySelector('.v2-sheet-head') : null;
  if (modeBlock && setupPanel && sheetHead) {
    sheetHead.insertAdjacentElement('afterend', modeBlock);
  }
  if (setupPanel) setupPanel.setAttribute('aria-hidden', 'true');

  const openSetupBtn = $('#v2OpenSetup');
  if (openSetupBtn) openSetupBtn.addEventListener('click', openSetup);
  const closeSetupBtn = $('#v2CloseSetup');
  if (closeSetupBtn) closeSetupBtn.addEventListener('click', closeSetup);
  if (setupBackdrop) setupBackdrop.addEventListener('click', closeSetup);
  const sheetStart = $('#v2SheetStart');
  if (sheetStart) sheetStart.addEventListener('click', () => {
    closeSetup();
    const start = $('#startQuiz');
    if (start && !start.disabled) start.click();
  });

  // Date line on home.
  const dateEl = $('#v2Date');
  if (dateEl) {
    const d = new Date();
    const wd = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()];
    dateEl.textContent = `${d.getMonth() + 1} 月 ${d.getDate()} 日 · ${wd}`;
  }

  // Wrong / favorites live under the same "错题" destination.
  $$('[data-wrong-tab]').forEach(btn => btn.addEventListener('click', () => {
    setView(btn.dataset.wrongTab === 'favorites' ? 'favorites' : 'wrong');
  }));

  const backBtn = $('#v2Back');
  if (backBtn) backBtn.addEventListener('click', () => {
    setView(state.view === 'search' ? 'practice' : 'me');
  });

  const resultTopHome = $('#resultTopHome');
  if (resultTopHome) resultTopHome.addEventListener('click', () => {
    const b = $('#backHome');
    if (b) b.click();
  });

  const newReminder = $('#v2NewReminder');
  if (newReminder) newReminder.addEventListener('click', () => {
    const card = $('#reminderFormCard');
    if (card) card.scrollIntoView({ block: 'start', behavior: 'smooth' });
    setTimeout(() => {
      const input = $('#reminderText');
      if (input) input.focus({ preventScroll: true });
    }, 220);
  });

  const reminderList = $('#reminderList');
  if (reminderList) reminderList.addEventListener('click', e => {
    if (e.target.closest('[data-reminder-edit]')) {
      const card = $('#reminderFormCard');
      if (card) setTimeout(() => card.scrollIntoView({ block: 'start', behavior: 'smooth' }), 40);
    }
  });

  // A small, promise-based confirm sheet replaces native WebView dialogs.
  let confirmResolve = null;
  let confirmLastFocus = null;
  const confirmLayer = $('#v2ConfirmLayer');
  const confirmTitle = $('#v2ConfirmTitle');
  const confirmBody = $('#v2ConfirmBody');
  const confirmOk = $('#v2ConfirmOk');
  const confirmCancel = $('#v2ConfirmCancel');

  function settleConfirm(value) {
    if (!confirmResolve) return;
    const resolve = confirmResolve;
    confirmResolve = null;
    if (confirmLayer) confirmLayer.classList.add('hidden');
    document.body.classList.remove('v2-modal-open');
    if (confirmLastFocus && typeof confirmLastFocus.focus === 'function') {
      try { confirmLastFocus.focus({ preventScroll: true }); } catch (_) {}
    }
    confirmLastFocus = null;
    resolve(value);
  }

  function v2Confirm(opts = {}) {
    return new Promise(resolve => {
      if (confirmResolve) {
        const old = confirmResolve;
        confirmResolve = null;
        old(false);
      }
      if (!confirmLayer) { resolve(false); return; }
      confirmLastFocus = document.activeElement;
      confirmTitle.textContent = opts.title || '请确认';
      confirmBody.textContent = opts.body || '';
      confirmOk.textContent = opts.okText || '确定';
      confirmCancel.textContent = opts.cancelText || '取消';
      confirmOk.classList.toggle('v2-danger-ok', !!opts.danger);
      confirmOk.classList.toggle('btn-primary', true);
      confirmLayer.classList.remove('hidden');
      document.body.classList.add('v2-modal-open');
      confirmResolve = resolve;
      setTimeout(() => confirmOk.focus({ preventScroll: true }), 30);
    });
  }
  window.v2Confirm = v2Confirm;

  if (confirmOk) confirmOk.addEventListener('click', () => settleConfirm(true));
  if (confirmCancel) confirmCancel.addEventListener('click', () => settleConfirm(false));
  if (confirmLayer) confirmLayer.addEventListener('click', e => {
    if (e.target === confirmLayer) settleConfirm(false);
  });

  // Capture-phase Escape: close the top-most v2 layer before app shortcuts.
  window.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (confirmResolve) {
      e.preventDefault();
      e.stopImmediatePropagation();
      settleConfirm(false);
      return;
    }
    if (document.body.classList.contains('setup-open')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      closeSetup();
    }
  }, true);

  // Make sure a programmatic setView('practice') after starting also closes the sheet.
  const startBtn = $('#startQuiz');
  if (startBtn) startBtn.addEventListener('click', closeSetup);
})();
