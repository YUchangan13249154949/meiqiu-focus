(() => {
  'use strict';

  const STORAGE_KEY = 'quiet_focus_workbench_v2';
  const LEGACY_STORAGE_KEY = 'quiet_focus_workbench_v1';
  const GEMINI_KEY_STORAGE = 'quiet_focus_gemini_api_key';
  const GH_SYNC_CFG_KEY = 'quiet_focus_github_sync_cfg';
  const GH_GIST_FILENAME = 'soot-focus-workbench-data.json';
  const GH_REPO_FILEPATH = 'data/soot-workbench-data.json';
  const SYNC_PREFIX = 'QFWSYNC1:';

  const VALID_SURFACES = ['paper', 'ink'];
  const TAG_META = {
    idea: { label: '💡 小想法' },
    diary: { label: '📝 日记' },
    win: { label: '✨ 小收获' },
    log: { label: '📌 个人记录' }
  };

  const DEFAULT_SETTINGS = {
    surface: 'paper',
    focusMinutes: 25,
    shortBreakMinutes: 5,
    longBreakMinutes: 15,
    autoStartBreak: true,
    soundEnabled: true
  };

  // ========== 本地日期与周次工具 ==========
  function toDateKey(d = new Date()) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function parseDateKey(dateKey) {
    const [y, m, d] = dateKey.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function shiftDateKey(dateKey, deltaDays) {
    const d = parseDateKey(dateKey);
    d.setDate(d.getDate() + deltaDays);
    return toDateKey(d);
  }

  function formatShortMonthDay(dateKey) {
    const d = parseDateKey(dateKey);
    return `${d.getMonth() + 1}月${d.getDate()}日`;
  }

  function getWeekdayName(dateKey, prefix = '周') {
    const names = ['日', '一', '二', '三', '四', '五', '六'];
    return `${prefix}${names[parseDateKey(dateKey).getDay()]}`;
  }

  function getISOWeekNumber(dateKey) {
    const d = parseDateKey(dateKey);
    const target = new Date(d.valueOf());
    const dayNr = (d.getDay() + 6) % 7;
    target.setDate(target.getDate() - dayNr + 3);
    const firstThursday = target.valueOf();
    target.setMonth(0, 1);
    if (target.getDay() !== 4) {
      target.setMonth(0, 1 + ((4 - target.getDay() + 7) % 7));
    }
    return 1 + Math.ceil((firstThursday - target) / 604800000);
  }

  function getWeekInfo(dateKey) {
    const d = parseDateKey(dateKey);
    const mondayOffset = (d.getDay() + 6) % 7;
    const mondayKey = shiftDateKey(dateKey, -mondayOffset);
    const sundayKey = shiftDateKey(mondayKey, 6);
    const shortLabels = ['一', '二', '三', '四', '五', '六', '日'];
    const days = [];
    for (let i = 0; i < 7; i++) {
      const key = shiftDateKey(mondayKey, i);
      days.push({
        dateKey: key,
        shortLabel: shortLabels[i],
        fullLabel: `周${shortLabels[i]}`
      });
    }
    const monDate = parseDateKey(mondayKey);
    const sunDate = parseDateKey(sundayKey);
    const rangeText =
      monDate.getFullYear() === sunDate.getFullYear()
        ? `${monDate.getFullYear()}年${monDate.getMonth() + 1}月${monDate.getDate()}日 - ${sunDate.getMonth() + 1}月${sunDate.getDate()}日`
        : `${monDate.getFullYear()}年${monDate.getMonth() + 1}月${monDate.getDate()}日 - ${sunDate.getFullYear()}年${sunDate.getMonth() + 1}月${sunDate.getDate()}日`;

    return {
      mondayKey,
      sundayKey,
      weekNumber: getISOWeekNumber(mondayKey),
      rangeText,
      days
    };
  }

  function formatTodayHeaderLabel() {
    const todayKey = toDateKey();
    const d = parseDateKey(todayKey);
    return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')} ${getWeekdayName(todayKey)}`;
  }

  function formatRelativeDayTitle(dateKey) {
    const today = toDateKey();
    const yesterday = shiftDateKey(today, -1);
    const base = `${formatShortMonthDay(dateKey)} ${getWeekdayName(dateKey)}`;
    if (dateKey === today) return `今天 · ${base}`;
    if (dateKey === yesterday) return `昨天 · ${base}`;
    return base;
  }

  function formatTimeHM(timestamp) {
    if (!timestamp) return '';
    const d = new Date(timestamp);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function clampInt(val, min, max, fallback) {
    const n = parseInt(val, 10);
    if (Number.isNaN(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function formatMinutesHuman(totalMinutes) {
    if (!totalMinutes || totalMinutes <= 0) return '0 分钟';
    const hours = Math.floor(totalMinutes / 60);
    const mins = totalMinutes % 60;
    if (hours === 0) return `${mins} 分钟`;
    if (mins === 0) return `${hours} 小时`;
    return `${hours} 小时 ${mins} 分钟`;
  }

  function formatTimer(seconds) {
    const safe = Math.max(0, Math.ceil(seconds));
    const mins = Math.floor(safe / 60);
    const secs = safe % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  // ========== 状态加载与无损迁移 ==========
  function createInitialState() {
    const today = toDateKey();
    return {
      date: today,
      settings: { ...DEFAULT_SETTINGS },
      stats: {
        completedPomodoros: 0,
        standaloneFocusMinutes: 0,
        archivedTaskMinutes: 0
      },
      tasks: [],
      activeTaskId: null,
      filter: 'all',
      archiveScope: 'week',
      completedArchive: [],
      journalEntries: [],
      dailyMoods: {},
      dailyHistory: {},
      weeklyReviews: {},
      deletedIds: {}
    };
  }

  function loadState() {
    const today = toDateKey();
    try {
      let raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        raw = localStorage.getItem(LEGACY_STORAGE_KEY);
        if (!raw) return createInitialState();
      }

      const parsed = JSON.parse(raw);
      const settings = { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) };
      if (!VALID_SURFACES.includes(settings.surface)) {
        settings.surface = 'paper';
      }

      const completedArchive = Array.isArray(parsed.completedArchive) ? parsed.completedArchive : [];
      const journalEntries = Array.isArray(parsed.journalEntries) ? parsed.journalEntries : [];
      const dailyMoods = parsed.dailyMoods && typeof parsed.dailyMoods === 'object' ? parsed.dailyMoods : {};
      const dailyHistory = parsed.dailyHistory && typeof parsed.dailyHistory === 'object' ? parsed.dailyHistory : {};
      const weeklyReviews = parsed.weeklyReviews && typeof parsed.weeklyReviews === 'object' ? parsed.weeklyReviews : {};
      const deletedIds = parsed.deletedIds && typeof parsed.deletedIds === 'object' ? parsed.deletedIds : {};

      if (parsed.date !== today) {
        const carriedTasks = Array.isArray(parsed.tasks)
          ? parsed.tasks
              .filter((t) => !t.completed)
              .map((t) => ({ ...t, actualMinutes: 0 }))
          : [];
        return {
          date: today,
          settings,
          stats: {
            completedPomodoros: 0,
            standaloneFocusMinutes: 0,
            archivedTaskMinutes: 0
          },
          tasks: carriedTasks,
          activeTaskId: carriedTasks.some((t) => t.id === parsed.activeTaskId)
            ? parsed.activeTaskId
            : null,
          filter: 'all',
          archiveScope: parsed.archiveScope === 'all' ? 'all' : 'week',
          completedArchive,
          journalEntries,
          dailyMoods,
          dailyHistory,
          weeklyReviews,
          deletedIds
        };
      }

      return {
        date: today,
        settings,
        stats: {
          completedPomodoros: parsed.stats?.completedPomodoros || 0,
          standaloneFocusMinutes: parsed.stats?.standaloneFocusMinutes || 0,
          archivedTaskMinutes: parsed.stats?.archivedTaskMinutes || 0
        },
        tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
        activeTaskId: parsed.activeTaskId || null,
        filter: ['all', 'active', 'completed'].includes(parsed.filter) ? parsed.filter : 'all',
        archiveScope: parsed.archiveScope === 'all' ? 'all' : 'week',
        completedArchive,
        journalEntries,
        dailyMoods,
        dailyHistory,
        weeklyReviews,
        deletedIds
      };
    } catch {
      return createInitialState();
    }
  }

  function getSavedGeminiKey() {
    try {
      return (localStorage.getItem(GEMINI_KEY_STORAGE) || '').trim();
    } catch {
      return '';
    }
  }

  function setSavedGeminiKey(key) {
    try {
      if (key) localStorage.setItem(GEMINI_KEY_STORAGE, key.trim());
      else localStorage.removeItem(GEMINI_KEY_STORAGE);
    } catch {
      // 忽略异常
    }
  }

  let state = loadState();

  const ui = {
    journalDate: state.date,
    selectedTag: 'idea',
    noteFilter: 'all',
    editingNoteId: null,
    modalWeekMondayKey: getWeekInfo(state.date).mondayKey,
    voicePreferredHint: 'auto'
  };

  function calculateFocusStats() {
    const taskTimed = state.tasks.reduce((sum, t) => sum + (t.actualMinutes || 0), 0);
    const timedMinutes = (state.stats.standaloneFocusMinutes || 0) + taskTimed;
    const activeEstimatedCredit = state.tasks.reduce((sum, t) => {
      if (t.completed && (!t.actualMinutes || t.actualMinutes === 0)) {
        return sum + (t.estimatedMinutes || 0);
      }
      return sum;
    }, 0);
    const taskCreditMinutes = (state.stats.archivedTaskMinutes || 0) + activeEstimatedCredit;
    const totalMinutes = timedMinutes + taskCreditMinutes;

    return { timedMinutes, taskCreditMinutes, totalMinutes };
  }

  function syncTodayHistory() {
    const today = state.date;
    const { timedMinutes, taskCreditMinutes, totalMinutes } = calculateFocusStats();
    const todayDoneCount = state.completedArchive.filter((a) => a.date === today).length;
    state.dailyHistory[today] = {
      focusMinutes: totalMinutes,
      timedMinutes,
      taskCreditMinutes,
      completedPomodoros: state.stats.completedPomodoros || 0,
      doneCount: todayDoneCount
    };
  }

  function markRecordDeleted(id) {
    if (!id) return;
    if (!state.deletedIds || typeof state.deletedIds !== 'object') {
      state.deletedIds = {};
    }
    state.deletedIds[id] = Date.now();
  }

  let cloudPushDebounceTimer = null;

  function saveState(options = {}) {
    syncTodayHistory();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // 忽略存储限制
    }
    if (!options.skipCloudPush) {
      scheduleGitHubAutoPush();
    }
  }

  // ========== 计时器运行态 ==========
  const timer = {
    mode: 'focus',
    isRunning: false,
    totalSeconds: state.settings.focusMinutes * 60,
    remainingSeconds: state.settings.focusMinutes * 60,
    plannedMinutes: state.settings.focusMinutes,
    endTimestamp: null,
    intervalId: null
  };

  // ========== DOM 引用 ==========
  const el = {
    todayDateLabel: document.getElementById('todayDateLabel'),
    currentWeekBadge: document.getElementById('currentWeekBadge'),
    topVoiceBtn: document.getElementById('topVoiceBtn'),
    openArchiveDrawerBtn: document.getElementById('openArchiveDrawerBtn'),
    archiveNavCount: document.getElementById('archiveNavCount'),
    openWeeklyModalBtn: document.getElementById('openWeeklyModalBtn'),
    openSyncModalBtn: document.getElementById('openSyncModalBtn'),
    topCloudDot: document.getElementById('topCloudDot'),
    topSyncLabel: document.getElementById('topSyncLabel'),
    openPrefsPopoverBtn: document.getElementById('openPrefsPopoverBtn'),
    prefsPopover: document.getElementById('prefsPopover'),
    surfaceBtns: Array.from(document.querySelectorAll('[data-surface-pick]')),

    notifyBtn: document.getElementById('notifyBtn'),
    notifyBtnLabel: document.getElementById('notifyBtnLabel'),
    soundToggleBtn: document.getElementById('soundToggleBtn'),
    soundToggleLabel: document.getElementById('soundToggleLabel'),
    testSoundBtn: document.getElementById('testSoundBtn'),
    autoBreakToggle: document.getElementById('autoBreakToggle'),

    // Hero 舞台左侧
    agentStateTag: document.getElementById('agentStateTag'),
    timerStatusText: document.getElementById('timerStatusText'),
    modeTabs: Array.from(document.querySelectorAll('.mode-tab')),
    heroPixelHeading: document.getElementById('heroPixelHeading'),
    timeDisplay: document.getElementById('timeDisplay'),
    toggleDurationDrawerBtn: document.getElementById('toggleDurationDrawerBtn'),
    linearProgressFill: document.getElementById('linearProgressFill'),
    durationDrawer: document.getElementById('durationDrawer'),
    presetBtns: Array.from(document.querySelectorAll('.preset-btn')),
    customFocusInput: document.getElementById('customFocusInput'),
    shortBreakInput: document.getElementById('shortBreakInput'),
    longBreakInput: document.getElementById('longBreakInput'),
    cycleHint: document.getElementById('cycleHint'),

    activeTaskBar: document.getElementById('activeTaskBar'),
    activeTaskName: document.getElementById('activeTaskName'),
    activeTaskActions: document.getElementById('activeTaskActions'),
    completeActiveTaskBtn: document.getElementById('completeActiveTaskBtn'),
    unbindActiveTaskBtn: document.getElementById('unbindActiveTaskBtn'),

    startPauseBtn: document.getElementById('startPauseBtn'),
    startPauseLabel: document.getElementById('startPauseLabel'),
    playIcon: document.getElementById('playIcon'),
    pauseIcon: document.getElementById('pauseIcon'),
    resetBtn: document.getElementById('resetBtn'),
    skipBtn: document.getElementById('skipBtn'),

    focusStatHover: document.getElementById('focusStatHover'),
    totalFocusValue: document.getElementById('totalFocusValue'),
    focusBreakdownBadge: document.getElementById('focusBreakdownBadge'),
    statsOpenArchiveBtn: document.getElementById('statsOpenArchiveBtn'),
    completedTasksValue: document.getElementById('completedTasksValue'),
    completedPomodorosValue: document.getElementById('completedPomodorosValue'),

    // Hero 舞台右侧：小煤球与像素虚线气泡
    sootSpeechBubble: document.getElementById('sootSpeechBubble'),
    sootSpeechText: document.getElementById('sootSpeechText'),
    mascotStageBtn: document.getElementById('mascotStageBtn'),
    spriteNormal1: document.getElementById('spriteNormal1'),
    spriteNormal2: document.getElementById('spriteNormal2'),
    spriteDark1: document.getElementById('spriteDark1'),
    spriteDark2: document.getElementById('spriteDark2'),
    mascotCaption: document.getElementById('mascotCaption'),

    // 下方左栏：今日待办
    filterTabs: Array.from(document.querySelectorAll('.filter-tab')),
    clearCompletedBtn: document.getElementById('clearCompletedBtn'),
    addTaskForm: document.getElementById('addTaskForm'),
    newTaskTitle: document.getElementById('newTaskTitle'),
    newTaskEstimate: document.getElementById('newTaskEstimate'),
    todoMicBtn: document.getElementById('todoMicBtn'),
    taskList: document.getElementById('taskList'),
    emptyState: document.getElementById('emptyState'),
    emptyStateText: document.getElementById('emptyStateText'),
    emptyStateSubtext: document.getElementById('emptyStateSubtext'),
    weekDonePeekCount: document.getElementById('weekDonePeekCount'),
    weekFocusPeekText: document.getElementById('weekFocusPeekText'),
    peekOpenArchiveBtn: document.getElementById('peekOpenArchiveBtn'),

    // 下方右栏：浅底纹手账与小想法
    moodBtns: Array.from(document.querySelectorAll('.mood-btn')),
    prevDayBtn: document.getElementById('prevDayBtn'),
    nextDayBtn: document.getElementById('nextDayBtn'),
    backTodayBtn: document.getElementById('backTodayBtn'),
    journalDateText: document.getElementById('journalDateText'),
    journalForm: document.getElementById('journalForm'),
    tagChips: Array.from(document.querySelectorAll('.tag-chip')),
    journalMicBtn: document.getElementById('journalMicBtn'),
    journalInput: document.getElementById('journalInput'),
    editingIndicator: document.getElementById('editingIndicator'),
    cancelEditNoteBtn: document.getElementById('cancelEditNoteBtn'),
    saveNoteBtn: document.getElementById('saveNoteBtn'),
    noteFilterBtns: Array.from(document.querySelectorAll('.note-filter')),
    openWeeklyFromJournalBtn: document.getElementById('openWeeklyFromJournalBtn'),
    journalStream: document.getElementById('journalStream'),

    // 完成事项储存库抽屉
    archiveDrawerBackdrop: document.getElementById('archiveDrawerBackdrop'),
    closeArchiveDrawerBtn: document.getElementById('closeArchiveDrawerBtn'),
    archiveScopeTabs: Array.from(document.querySelectorAll('[data-archive-scope]')),
    weekTotalFocusText: document.getElementById('weekTotalFocusText'),
    weekDoneCountText: document.getElementById('weekDoneCountText'),
    weekNotesCountText: document.getElementById('weekNotesCountText'),
    openWeeklyFromArchiveBtn: document.getElementById('openWeeklyFromArchiveBtn'),
    weekMiniBars: document.getElementById('weekMiniBars'),
    archiveTimeline: document.getElementById('archiveTimeline'),

    // 语音闪记组件
    floatingVoiceFab: document.getElementById('floatingVoiceFab'),
    voiceModalBackdrop: document.getElementById('voiceModalBackdrop'),
    voiceEngineBadge: document.getElementById('voiceEngineBadge'),
    closeVoiceModalBtn: document.getElementById('closeVoiceModalBtn'),
    voiceWaveStage: document.getElementById('voiceWaveStage'),
    micRecordToggleBtn: document.getElementById('micRecordToggleBtn'),
    voiceStateText: document.getElementById('voiceStateText'),
    voiceTranscriptInput: document.getElementById('voiceTranscriptInput'),
    forceSaveIdeaBtn: document.getElementById('forceSaveIdeaBtn'),
    forceSaveTodoBtn: document.getElementById('forceSaveTodoBtn'),
    smartOrganizeBtn: document.getElementById('smartOrganizeBtn'),

    // 同步与 AI 弹窗
    syncModalBackdrop: document.getElementById('syncModalBackdrop'),
    closeSyncModalBtn: document.getElementById('closeSyncModalBtn'),
    ghSyncStatusBadge: document.getElementById('ghSyncStatusBadge'),
    ghModeBtns: Array.from(document.querySelectorAll('[data-gh-mode]')),
    ghTokenInput: document.getElementById('ghTokenInput'),
    ghGistRow: document.getElementById('ghGistRow'),
    ghGistIdInput: document.getElementById('ghGistIdInput'),
    ghRepoRow: document.getElementById('ghRepoRow'),
    ghRepoPathInput: document.getElementById('ghRepoPathInput'),
    ghConnectSyncBtn: document.getElementById('ghConnectSyncBtn'),
    ghPullNowBtn: document.getElementById('ghPullNowBtn'),
    ghPushNowBtn: document.getElementById('ghPushNowBtn'),
    ghDisconnectBtn: document.getElementById('ghDisconnectBtn'),
    ghLastSyncInfo: document.getElementById('ghLastSyncInfo'),
    copySyncCodeBtn: document.getElementById('copySyncCodeBtn'),
    exportJsonBtn: document.getElementById('exportJsonBtn'),
    importJsonFileInput: document.getElementById('importJsonFileInput'),
    syncCodeInput: document.getElementById('syncCodeInput'),
    applySyncCodeBtn: document.getElementById('applySyncCodeBtn'),
    aiStatusBadge: document.getElementById('aiStatusBadge'),
    geminiApiKeyInput: document.getElementById('geminiApiKeyInput'),
    saveApiKeyBtn: document.getElementById('saveApiKeyBtn'),
    clearApiKeyBtn: document.getElementById('clearApiKeyBtn'),

    // 每周复盘大弹窗
    weeklyModalBackdrop: document.getElementById('weeklyModalBackdrop'),
    prevWeekBtn: document.getElementById('prevWeekBtn'),
    nextWeekBtn: document.getElementById('nextWeekBtn'),
    currentWeekJumpBtn: document.getElementById('currentWeekJumpBtn'),
    modalWeekRangeLabel: document.getElementById('modalWeekRangeLabel'),
    exportWeeklyMdBtn: document.getElementById('exportWeeklyMdBtn'),
    closeWeeklyModalBtn: document.getElementById('closeWeeklyModalBtn'),
    modalWeekFocus: document.getElementById('modalWeekFocus'),
    modalWeekTasks: document.getElementById('modalWeekTasks'),
    modalWeekPomos: document.getElementById('modalWeekPomos'),
    modalWeekNotes: document.getElementById('modalWeekNotes'),
    modalWeekChart: document.getElementById('modalWeekChart'),
    modalCompletedList: document.getElementById('modalCompletedList'),
    modalJournalList: document.getElementById('modalJournalList'),
    reviewSaveStatus: document.getElementById('reviewSaveStatus'),
    reviewHighlights: document.getElementById('reviewHighlights'),
    reviewReflections: document.getElementById('reviewReflections'),
    reviewNextWeek: document.getElementById('reviewNextWeek'),

    toastContainer: document.getElementById('toastContainer')
  };

  // ==========================================================================
  // 🐾 小煤球四帧动态呼吸 & 专注黑化高燃变身 & 打字机对话气泡系统
  // ==========================================================================
  const mascot = {
    frameToggle: 0, // 0 or 1
    animIntervalId: null,
    typingTimerId: null,
    pokeIndex: 0
  };

  function isSootDarkened() {
    // 开启专注计时 -> 变身黑化高燃战斗状态；休息、暂停与待机 -> 软萌小煤球
    return timer.isRunning && timer.mode === 'focus';
  }

  function updateMascotSprites() {
    const darkened = isSootDarkened();
    document.body.classList.toggle('is-darkened', darkened);

    const allSprites = [el.spriteNormal1, el.spriteNormal2, el.spriteDark1, el.spriteDark2];
    allSprites.forEach((img) => img.classList.remove('active-frame'));

    if (darkened) {
      const target = mascot.frameToggle === 0 ? el.spriteDark1 : el.spriteDark2;
      target.classList.add('active-frame');
      el.mascotCaption.textContent = '⚡ 黑化高燃护法形态已激活 · 正在替你挡住一切外界干扰';
    } else {
      const target = mascot.frameToggle === 0 ? el.spriteNormal1 : el.spriteNormal2;
      target.classList.add('active-frame');
      el.mascotCaption.textContent =
        timer.mode === 'focus'
          ? '软萌待命中 · 点击开启专注即可召唤黑化战斗形态'
          : '软萌休息态 · 陪你一起放松回血中';
    }
  }

  function startMascotBreathingLoop() {
    if (mascot.animIntervalId) clearInterval(mascot.animIntervalId);
    mascot.animIntervalId = setInterval(() => {
      mascot.frameToggle = mascot.frameToggle === 0 ? 1 : 0;
      updateMascotSprites();
    }, 1800);
  }

  function speakSoot(message) {
    if (mascot.typingTimerId) {
      clearInterval(mascot.typingTimerId);
      mascot.typingTimerId = null;
    }
    const chars = Array.from(message);
    let idx = 0;
    el.sootSpeechText.textContent = '';
    mascot.typingTimerId = setInterval(() => {
      idx += 1;
      el.sootSpeechText.textContent = chars.slice(0, idx).join('');
      if (idx >= chars.length) {
        clearInterval(mascot.typingTimerId);
        mascot.typingTimerId = null;
      }
    }, 20);
  }

  function pokeMascot() {
    el.mascotStageBtn.classList.remove('poke-jump');
    // 强制重绘触发弹跳动画
    void el.mascotStageBtn.offsetWidth;
    el.mascotStageBtn.classList.add('poke-jump');

    mascot.frameToggle = mascot.frameToggle === 0 ? 1 : 0;
    updateMascotSprites();

    const darkened = isSootDarkened();
    const activeTask = state.tasks.find((t) => t.id === state.activeTaskId && !t.completed);

    const darkLines = [
      activeTask
        ? `盯——亮橙眼已锁定「${activeTask.title}」！杂念退散，一鼓作气拿下它！`
        : '盯——黑化护法结界满格运转中！不许分心，外界干扰全交给我挡着！',
      '别戳护法大人尖耳朵！现在是高燃战斗时间，专注结束再给你rua~',
      '呼呼——黑化火力全开！每一秒都在离目标更近一步！'
    ];

    const cuteLines = [
      '噗噜~ 别戳我腮红啦！点左边黑键开启专注，我就变身黑化形态替你护法！',
      '脑子里突然闪过小灵感？点右下角「语音闪记」直接说给我听吧~',
      timer.mode !== 'focus'
        ? '休息时间我把尖耳朵收起来啦~ 快活动下肩膀喝口水吧！'
        : '毛绒绒能量已充满！选一条下面的待办交给我盯梢吧~'
    ];

    const pool = darkened ? darkLines : cuteLines;
    const line = pool[mascot.pokeIndex % pool.length];
    mascot.pokeIndex += 1;
    speakSoot(line);
  }

  // ========== 柔和提示音（Web Audio API） ==========
  let audioCtx = null;

  function ensureAudioContext() {
    if (!audioCtx) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (AudioContextClass) audioCtx = new AudioContextClass();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playChime(type = 'focusEnd', forcePlay = false) {
    if (!forcePlay && !state.settings.soundEnabled) return;
    const ctx = ensureAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notes =
      type === 'breakEnd'
        ? [
            { freq: 392.0, start: 0, dur: 0.7, gain: 0.08 },
            { freq: 523.25, start: 0.22, dur: 1.0, gain: 0.09 }
          ]
        : [
            { freq: 523.25, start: 0, dur: 0.9, gain: 0.08 },
            { freq: 659.25, start: 0.18, dur: 1.0, gain: 0.075 },
            { freq: 783.99, start: 0.36, dur: 1.2, gain: 0.07 },
            { freq: 987.77, start: 0.56, dur: 1.5, gain: 0.055 }
          ];

    notes.forEach((n) => {
      const osc = ctx.createOscillator();
      const harmonic = ctx.createOscillator();
      const gainNode = ctx.createGain();
      const harmonicGain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.freq, now + n.start);

      harmonic.type = 'triangle';
      harmonic.frequency.setValueAtTime(n.freq * 2, now + n.start);
      harmonicGain.gain.setValueAtTime(0.14, now + n.start);

      gainNode.gain.setValueAtTime(0.0001, now + n.start);
      gainNode.gain.exponentialRampToValueAtTime(n.gain, now + n.start + 0.04);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);

      osc.connect(gainNode);
      harmonic.connect(harmonicGain);
      harmonicGain.connect(gainNode);
      gainNode.connect(ctx.destination);

      osc.start(now + n.start);
      harmonic.start(now + n.start);
      osc.stop(now + n.start + n.dur + 0.05);
      harmonic.stop(now + n.start + n.dur + 0.05);
    });
  }

  // ========== 通知与 Toast ==========
  function updateNotifyButtonUI() {
    if (!('Notification' in window)) {
      el.notifyBtnLabel.textContent = '不支持';
      el.notifyBtn.disabled = true;
      return;
    }
    const perm = Notification.permission;
    if (perm === 'granted') el.notifyBtnLabel.textContent = '已开启';
    else if (perm === 'denied') el.notifyBtnLabel.textContent = '已拦截';
    else el.notifyBtnLabel.textContent = '点击开启';
  }

  async function requestNotificationPermission() {
    if (!('Notification' in window)) {
      showToast('当前浏览器不支持桌面通知，结束时仍会使用提示音与页面提醒。');
      return;
    }
    if (Notification.permission === 'granted') {
      showToast('浏览器通知已开启。');
      return;
    }
    if (Notification.permission === 'denied') {
      showToast('通知权限已被浏览器拦截，请在地址栏左侧设置中允许通知。');
      return;
    }
    try {
      const res = await Notification.requestPermission();
      updateNotifyButtonUI();
      showToast(res === 'granted' ? '浏览器桌面通知已开启！' : '未开启桌面通知，仍将使用提示音提醒。');
    } catch {
      showToast('本地文件模式下部分浏览器限制桌面通知，提示音仍正常可用。');
    }
  }

  function sendDesktopNotification(title, body) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    try {
      const notice = new Notification(title, {
        body,
        silent: state.settings.soundEnabled
      });
      notice.onclick = () => {
        window.focus();
        notice.close();
      };
    } catch {
      // 忽略异常
    }
  }

  function showToast(message, duration = 3400, actions = []) {
    const node = document.createElement('div');
    node.className = 'toast';

    const msgDiv = document.createElement('div');
    msgDiv.textContent = message;
    node.appendChild(msgDiv);

    let dismissTimer = null;
    const removeToast = () => {
      clearTimeout(dismissTimer);
      node.classList.add('fade-out');
      setTimeout(() => node.remove(), 220);
    };

    if (actions.length > 0) {
      const actRow = document.createElement('div');
      actRow.className = 'toast-actions';
      actions.forEach((act) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `toast-act-btn${act.primary ? ' primary' : ''}`;
        btn.textContent = act.label;
        btn.addEventListener('click', () => {
          act.onClick();
          removeToast();
        });
        actRow.appendChild(btn);
      });
      node.appendChild(actRow);
    }

    el.toastContainer.appendChild(node);

    const scheduleClose = () => {
      dismissTimer = setTimeout(removeToast, duration);
    };
    node.addEventListener('mouseenter', () => clearTimeout(dismissTimer));
    node.addEventListener('mouseleave', scheduleClose);
    scheduleClose();
  }

  // ========== 底色切换（宣纸白 / 夜墨黑） ==========
  function applySurface(surfaceName) {
    const valid = VALID_SURFACES.includes(surfaceName) ? surfaceName : 'paper';
    state.settings.surface = valid;
    document.body.dataset.surface = valid;
    el.surfaceBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.surfacePick === valid);
    });
    saveState();
  }

  // ========== 计时器逻辑（联动小煤球黑化变身！） ==========
  function getModeMinutes(mode) {
    if (mode === 'shortBreak') return state.settings.shortBreakMinutes;
    if (mode === 'longBreak') return state.settings.longBreakMinutes;
    return state.settings.focusMinutes;
  }

  function getModeLabel(mode) {
    if (mode === 'shortBreak') return '短休';
    if (mode === 'longBreak') return '长休';
    return '专注';
  }

  function stopInterval() {
    if (timer.intervalId !== null) {
      clearInterval(timer.intervalId);
      timer.intervalId = null;
    }
    timer.isRunning = false;
    timer.endTimestamp = null;
    document.body.classList.remove('is-running');
  }

  function switchMode(newMode, autoStart = false, silentSpeech = false) {
    stopInterval();
    timer.mode = newMode;
    const mins = getModeMinutes(newMode);
    timer.plannedMinutes = mins;
    timer.totalSeconds = mins * 60;
    timer.remainingSeconds = mins * 60;
    document.body.dataset.mode = newMode;
    renderTimer();
    updateMascotSprites();

    if (autoStart) {
      startTimer(silentSpeech);
    } else if (!silentSpeech) {
      if (newMode === 'focus') {
        speakSoot('噗噜~ 已切回专注待命！点黑键我就立刻黑化开启护法结界！');
      } else {
        speakSoot('呼~ 切到休息模式啦，尖耳朵收起来陪你歇一会儿~');
      }
    }
  }

  function startTimer(silentSpeech = false) {
    ensureAudioContext();
    if (timer.isRunning) return;
    if (timer.remainingSeconds <= 0) {
      const mins = getModeMinutes(timer.mode);
      timer.plannedMinutes = mins;
      timer.totalSeconds = mins * 60;
      timer.remainingSeconds = mins * 60;
    }
    timer.isRunning = true;
    timer.endTimestamp = Date.now() + timer.remainingSeconds * 1000;
    document.body.classList.add('is-running');

    renderTimer();
    updateMascotSprites();

    if (!silentSpeech) {
      if (timer.mode === 'focus') {
        const activeTask = state.tasks.find((t) => t.id === state.activeTaskId && !t.completed);
        speakSoot(
          activeTask
            ? `轰——黑化结界全开！正在死守「${activeTask.title}」，任何外界干扰休想靠近！`
            : `轰——进入黑化高燃战斗状态！${timer.plannedMinutes} 分钟深度结界已张开，冲！`
        );
      } else {
        speakSoot('软萌休息倒计时开始~ 闭上眼睛或者站起来伸个懒腰吧！');
      }
    }

    timer.intervalId = setInterval(tickTimer, 250);
  }

  function pauseTimer() {
    if (!timer.isRunning) return;
    const diffMs = Math.max(0, timer.endTimestamp - Date.now());
    timer.remainingSeconds = diffMs / 1000;
    const wasFocus = timer.mode === 'focus';
    stopInterval();
    renderTimer();
    updateMascotSprites();

    if (wasFocus) {
      speakSoot('呼…暂时解除黑化收起尖耳朵，处理完急事记得点继续召唤我哦~');
    } else {
      speakSoot('休息暂停中~');
    }
  }

  function resetTimer() {
    stopInterval();
    const mins = getModeMinutes(timer.mode);
    timer.plannedMinutes = mins;
    timer.totalSeconds = mins * 60;
    timer.remainingSeconds = mins * 60;
    renderTimer();
    updateMascotSprites();
    speakSoot('计时已归零重置，小煤球原地待命！');
  }

  function tickTimer() {
    if (!timer.isRunning || !timer.endTimestamp) return;
    const remainingMs = timer.endTimestamp - Date.now();
    if (remainingMs <= 0) {
      timer.remainingSeconds = 0;
      stopInterval();
      renderTimer();
      handlePhaseComplete();
      return;
    }
    timer.remainingSeconds = remainingMs / 1000;
    renderTimer();
  }

  function handlePhaseComplete() {
    if (timer.mode === 'focus') {
      const earnedMinutes = timer.plannedMinutes;
      state.stats.completedPomodoros += 1;

      const activeTask = state.tasks.find((t) => t.id === state.activeTaskId && !t.completed);
      if (activeTask) {
        activeTask.actualMinutes = (activeTask.actualMinutes || 0) + earnedMinutes;
        activeTask.updatedAt = Date.now();
      } else {
        state.stats.standaloneFocusMinutes += earnedMinutes;
      }

      saveState();
      renderStats();
      renderTasks();
      renderArchiveAndWeeklyMini();

      playChime('focusEnd');

      const nextMode = state.stats.completedPomodoros % 4 === 0 ? 'longBreak' : 'shortBreak';
      const nextLabel = nextMode === 'longBreak' ? '长休' : '短休';
      const taskNote = activeTask ? `（已计入「${activeTask.title}」）` : '';

      sendDesktopNotification(
        `黑化护法完成 · +${earnedMinutes} 分钟`,
        state.settings.autoStartBreak
          ? `小煤球已变回软萌态，自动进入${nextLabel}倒计时！${taskNote}`
          : `已完成一轮专注，可以进入${nextLabel}休息啦。${taskNote}`
      );

      showToast(
        state.settings.autoStartBreak
          ? `🍅 吃掉 1 颗番茄（+${earnedMinutes} 分钟），小煤球已解除黑化并开启${nextLabel}！`
          : `🍅 吃掉 1 颗番茄（+${earnedMinutes} 分钟），点击开始进入${nextLabel}。`,
        4200
      );

      switchMode(nextMode, state.settings.autoStartBreak, true);
      speakSoot(`嗷呜！吃掉 1 颗番茄（+${earnedMinutes}m）！解除黑化变回软萌煤球，快歇歇眼睛吧~`);
    } else {
      playChime('breakEnd');
      sendDesktopNotification('休息结束', '小煤球已充好电，随时准备再次黑化护法！');
      showToast('休息结束，已切回专注待命模式。', 3600);
      switchMode('focus', false, true);
      speakSoot('噗噜~ 休息结束满血复活！准备好开启下一轮黑化专注了吗？');
    }
  }

  function skipCurrentPhase() {
    if (timer.mode === 'focus') {
      const nextMode = (state.stats.completedPomodoros + 1) % 4 === 0 ? 'longBreak' : 'shortBreak';
      switchMode(nextMode, false, true);
      speakSoot(`已跳过本轮专注切至${getModeLabel(nextMode)}，小煤球切回软萌态~`);
    } else {
      switchMode('focus', false, true);
      speakSoot('已跳过休息，随时点黑键开启黑化专注！');
    }
  }

  // ========== 待办清单与完成事项储存库 ==========
  function addTask(title, estimatedMinutes) {
    const cleanTitle = title.trim();
    if (!cleanTitle) return null;

    const est = clampInt(estimatedMinutes, 1, 480, state.settings.focusMinutes);
    const now = Date.now();
    const newTask = {
      id: `task_${now}_${Math.random().toString(36).slice(2, 7)}`,
      title: cleanTitle,
      estimatedMinutes: est,
      actualMinutes: 0,
      completed: false,
      createdAt: now,
      updatedAt: now
    };

    state.tasks.unshift(newTask);
    if (!state.activeTaskId) {
      state.activeTaskId = newTask.id;
    }

    saveState();
    renderAll();
    return newTask;
  }

  function toggleTaskComplete(taskId) {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return;

    const nowTs = Date.now();
    task.completed = !task.completed;
    task.updatedAt = nowTs;

    if (task.completed) {
      const now = nowTs;
      const creditedMinutes = task.actualMinutes > 0 ? task.actualMinutes : task.estimatedMinutes;
      task.completedAt = now;

      const existingIdx = state.completedArchive.findIndex((a) => a.sourceTaskId === task.id);
      const archiveRecord = {
        id: existingIdx >= 0 ? state.completedArchive[existingIdx].id : `arc_${now}_${Math.random().toString(36).slice(2, 6)}`,
        sourceTaskId: task.id,
        title: task.title,
        minutes: creditedMinutes,
        isTimed: task.actualMinutes > 0,
        date: state.date,
        completedAt: now,
        updatedAt: now
      };
      if (existingIdx >= 0) state.completedArchive[existingIdx] = archiveRecord;
      else state.completedArchive.unshift(archiveRecord);

      if (state.activeTaskId === task.id) {
        const nextActive = state.tasks.find((t) => !t.completed && t.id !== task.id);
        state.activeTaskId = nextActive ? nextActive.id : null;
      }

      speakSoot(`漂亮！「${task.title}」已搞定并收进档案库（+${creditedMinutes}m）！`);
      showToast(
        task.actualMinutes > 0
          ? `✓ 已完成「${task.title}」并归档（实测专注 ${task.actualMinutes}m）`
          : `✓ 已完成「${task.title}」并归档，已自动计入预估 ${task.estimatedMinutes}m`
      );
    } else {
      state.completedArchive.forEach((a) => {
        if (a.sourceTaskId === task.id) markRecordDeleted(a.id);
      });
      state.completedArchive = state.completedArchive.filter((a) => a.sourceTaskId !== task.id);
      showToast(`已将「${task.title}」恢复为待办`);
    }

    saveState();
    renderAll();
  }

  function bindActiveTask(taskId) {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task || task.completed) return;
    state.activeTaskId = state.activeTaskId === taskId ? null : taskId;
    saveState();
    renderActiveTask();
    renderTasks();

    if (state.activeTaskId) {
      speakSoot(
        isSootDarkened()
          ? `盯——目标已切换！黑化结界全力死守「${task.title}」！`
          : `收到！已锁定「${task.title}」，点开启黑化专注我就替你盯着它！`
      );
    }
  }

  function deleteTask(taskId) {
    const idx = state.tasks.findIndex((t) => t.id === taskId);
    if (idx === -1) return;
    const [removed] = state.tasks.splice(idx, 1);
    markRecordDeleted(removed.id);

    if (removed.actualMinutes > 0) {
      state.stats.standaloneFocusMinutes += removed.actualMinutes;
    }
    if (removed.completed && (!removed.actualMinutes || removed.actualMinutes === 0)) {
      if (state.completedArchive.some((a) => a.sourceTaskId === removed.id)) {
        state.stats.archivedTaskMinutes += removed.estimatedMinutes || 0;
      }
    }
    if (state.activeTaskId === taskId) {
      state.activeTaskId = null;
    }

    saveState();
    renderAll();
  }

  function clearCompletedTasks() {
    const completed = state.tasks.filter((t) => t.completed);
    if (completed.length === 0) {
      showToast('今日待办列表中暂无需要收起的已完成项。');
      return;
    }

    completed.forEach((t) => {
      markRecordDeleted(t.id);
      if (t.actualMinutes > 0) state.stats.standaloneFocusMinutes += t.actualMinutes;
      else state.stats.archivedTaskMinutes += t.estimatedMinutes || 0;
    });

    state.tasks = state.tasks.filter((t) => !t.completed);
    saveState();
    renderAll();
    showToast(`已从今日列表收起 ${completed.length} 项任务，记录永久保存在顶部「完成储存库」中！`);
  }

  function deleteArchiveRecord(archiveId) {
    const idx = state.completedArchive.findIndex((a) => a.id === archiveId);
    if (idx === -1) return;
    const [removed] = state.completedArchive.splice(idx, 1);
    markRecordDeleted(removed.id);
    saveState();
    renderArchiveAndWeeklyMini();
    showToast(`已从储存库移除「${removed.title}」`);
  }

  // ========== 每日手账与小想法 ==========
  function setJournalDate(newDateKey) {
    ui.journalDate = newDateKey;
    cancelNoteEdit();
    renderJournalSection();
  }

  function toggleDailyMood(moodEmoji) {
    const current = state.dailyMoods[ui.journalDate];
    if (current === moodEmoji) delete state.dailyMoods[ui.journalDate];
    else state.dailyMoods[ui.journalDate] = moodEmoji;
    saveState();
    renderJournalSection();
  }

  function createJournalEntry(contentText, tag = 'idea', targetDate = ui.journalDate) {
    const clean = contentText.trim();
    if (!clean) return null;
    const now = Date.now();
    const newEntry = {
      id: `note_${now}_${Math.random().toString(36).slice(2, 6)}`,
      date: targetDate,
      tag: TAG_META[tag] ? tag : 'idea',
      content: clean,
      createdAt: now,
      updatedAt: now
    };
    state.journalEntries.unshift(newEntry);
    saveState();
    renderJournalSection();
    renderArchiveAndWeeklyMini();
    return newEntry;
  }

  function saveJournalNote(contentText) {
    const clean = contentText.trim();
    if (!clean) return;

    const now = Date.now();
    if (ui.editingNoteId) {
      const entry = state.journalEntries.find((n) => n.id === ui.editingNoteId);
      if (entry) {
        entry.content = clean;
        entry.tag = ui.selectedTag;
        entry.updatedAt = now;
        showToast('手账记录已更新 ✨');
      }
      ui.editingNoteId = null;
      el.journalInput.value = '';
      saveState();
      renderJournalSection();
      renderArchiveAndWeeklyMini();
    } else {
      createJournalEntry(clean, ui.selectedTag, ui.journalDate);
      el.journalInput.value = '';
      speakSoot('噗噜~ 新灵感已经帮你夹进手账本啦，周末复盘时一起翻看！');
      showToast('已记入每日手账，将自动汇总至每周复盘');
    }
  }

  function startNoteEdit(noteId) {
    const entry = state.journalEntries.find((n) => n.id === noteId);
    if (!entry) return;
    ui.editingNoteId = entry.id;
    ui.selectedTag = entry.tag;
    el.journalInput.value = entry.content;
    el.journalInput.focus();
    renderJournalComposerState();
  }

  function cancelNoteEdit() {
    ui.editingNoteId = null;
    el.journalInput.value = '';
    renderJournalComposerState();
  }

  function deleteJournalNote(noteId, silent = false) {
    markRecordDeleted(noteId);
    state.journalEntries = state.journalEntries.filter((n) => n.id !== noteId);
    if (ui.editingNoteId === noteId) cancelNoteEdit();
    saveState();
    renderJournalSection();
    renderArchiveAndWeeklyMini();
    if (!silent) showToast('已删除该条记录');
  }

  // ==========================================================================
  // 🎙️ 语音闪记：免费原生识别 + 本地智能分流 + 可选 Gemini 3.5 AI 深度提炼
  // ==========================================================================
  const voiceSession = {
    recognition: null,
    mediaRecorder: null,
    audioChunks: [],
    isListening: false,
    finalTranscript: '',
    interimTranscript: '',
    autoSubmitOnEnd: false
  };

  function extractSpokenMinutes(text) {
    const cnNumMap = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6 };
    const cnTenMap = {
      十: 10,
      十五: 15,
      二十: 20,
      二十五: 25,
      三十: 30,
      三十五: 35,
      四十: 40,
      四十五: 45,
      五十: 50,
      五十五: 55,
      六十: 60
    };

    let m = text.match(/(\d+)\s*(?:分钟|分)(?!钟?后)/);
    if (m) return clampInt(m[1], 1, 480, state.settings.focusMinutes);

    for (const [word, val] of Object.entries(cnTenMap)) {
      if (text.includes(`${word}分钟`) || text.includes(`${word}分`)) return val;
    }

    if (/一个半小时/.test(text)) return 90;
    if (/半个?小时/.test(text)) return 30;

    m = text.match(/(\d+(?:\.\d+)?)\s*个?小时/);
    if (m) return clampInt(Math.round(parseFloat(m[1]) * 60), 1, 480, 60);

    m = text.match(/([一二两三四五六])\s*个?小时/);
    if (m && cnNumMap[m[1]]) return cnNumMap[m[1]] * 60;

    m = text.match(/(\d+)\s*个?番茄/);
    if (m) return clampInt(Number(m[1]) * state.settings.focusMinutes, 1, 480, state.settings.focusMinutes);

    m = text.match(/([一二两三四五六])\s*个?番茄/);
    if (m && cnNumMap[m[1]]) return cnNumMap[m[1]] * state.settings.focusMinutes;

    return null;
  }

  function cleanTodoTitle(raw) {
    const s = raw
      .replace(/^(?:今天|下午|晚上|一会儿|待会儿)?(?:记得|别忘了|一定要|需要|我要|要去|先把|去把|得把)/, '')
      .replace(/[，,。]?\s*(?:大概|大约|预估|预计|差不多)?(?:需要|花|用)?\s*(?:\d+|[一二两三四五六七八九十半]+)\s*(?:个?小时|分钟|分|个?番茄)[左右]*[。.！!]?$/, '')
      .replace(/[。.！!]+$/, '')
      .trim();
    return s || raw.trim();
  }

  function localSmartParse(rawText, preferredHint = 'auto') {
    const cleaned = rawText
      .trim()
      .replace(/^(嗯+|啊+|那个+|就是+|我想记一下|帮我记一下|记录一下)[，,、\s]*/i, '')
      .trim();
    if (!cleaned) return [];

    const segments = cleaned
      .split(/[；;]|(?:[。！!]\s*(?:另外|还有|然后再?))/)
      .map((s) => s.trim())
      .filter(Boolean);

    return segments.map((seg) => {
      const extractedMins = extractSpokenMinutes(seg);

      if (/^(?:添加)?(?:待办|任务|今日待办)[:：，,\s]*/.test(seg)) {
        const title = cleanTodoTitle(seg.replace(/^(?:添加)?(?:待办|任务|今日待办)[:：，,\s]*/, ''));
        return { category: 'todo', content: title || seg, estimatedMinutes: extractedMins || state.settings.focusMinutes };
      }
      if (/^(?:小想法|灵感|想法)[:：，,\s]*/.test(seg)) {
        return { category: 'idea', content: seg.replace(/^(?:小想法|灵感|想法)[:：，,\s]*/, '').trim() || seg };
      }
      if (/^(?:日记|今日日记)[:：，,\s]*/.test(seg)) {
        return { category: 'diary', content: seg.replace(/^(?:日记|今日日记)[:：，,\s]*/, '').trim() || seg };
      }
      if (/^(?:小?收获|今日收获)[:：，,\s]*/.test(seg)) {
        return { category: 'win', content: seg.replace(/^(?:小?收获|今日收获)[:：，,\s]*/, '').trim() || seg };
      }

      if (/(终于搞定|今天完成了|很有成就感|太开心了|学会了|收获是)/.test(seg)) {
        return { category: 'win', content: seg };
      }
      if (/(今天心情|今天感觉|今天过得|回顾今天|写篇日记)/.test(seg)) {
        return { category: 'diary', content: seg };
      }

      const hasIdeaCue = /(突然想到|想到一个|灵感|如果把|是不是可以|感觉可以|配色可以|造型可以|觉得可以|想法是)/.test(seg);
      const hasTodoCue =
        /(记得|别忘了|要做|需要做|得做|今天要|下午要|晚上要|一会儿要|待会儿要|明天要|先把|去把|得把|快把|预估|花\d+分钟)/.test(seg) ||
        extractedMins !== null;

      if (!hasIdeaCue && (hasTodoCue || preferredHint === 'todo')) {
        return {
          category: 'todo',
          content: cleanTodoTitle(seg),
          estimatedMinutes: extractedMins || state.settings.focusMinutes
        };
      }

      if (seg.length >= 68) return { category: 'diary', content: seg };
      return { category: 'idea', content: seg };
    });
  }

  async function geminiSmartParse({ text, audioBase64, audioMimeType }) {
    const apiKey = getSavedGeminiKey();
    if (!apiKey) return null;

    const prompt = [
      '你是「黑化煤球事务所」的语音闪记整理助手。请将用户的口语语音或转录文本去除口头禅、润色为简洁清晰的中文，并拆分为1到多条结构化记录。',
      '分类规则：',
      '- "todo": 需要去做的待办任务（同时推断 estimatedMinutes 预估分钟数，未提及时默认 ' + state.settings.focusMinutes + '）',
      '- "idea": 突然闪现的小灵感、创意点子、随想',
      '- "diary": 日常心情、叙事日记',
      '- "win": 今日小收获、做成的开心事',
      '- "log": 客观个人记录',
      text ? `参考实时识别文本：${text}` : '请直接听取音频并转录整理。'
    ].join('\n');

    const inputParts = [{ type: 'text', text: prompt }];
    if (audioBase64 && audioMimeType) {
      inputParts.push({ type: 'audio', data: audioBase64, mime_type: audioMimeType });
    }

    const res = await fetch('https://generativelanguage.googleapis.com/v1/interactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify({
        model: 'gemini-3.5-flash-lite',
        store: false,
        input: inputParts,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              items: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    category: { type: 'string', enum: ['todo', 'idea', 'diary', 'win', 'log'] },
                    content: { type: 'string' },
                    estimatedMinutes: { type: 'integer' }
                  },
                  required: ['category', 'content']
                }
              }
            },
            required: ['items']
          }
        }
      })
    });

    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const data = await res.json();
    let jsonText = data.output_text || '';
    if (!jsonText && Array.isArray(data.steps)) {
      for (let i = data.steps.length - 1; i >= 0; i--) {
        const step = data.steps[i];
        if (step.type === 'model_output' && Array.isArray(step.content)) {
          const txt = step.content
            .filter((c) => c.type === 'text' && c.text)
            .map((c) => c.text)
            .join('');
          if (txt) {
            jsonText = txt;
            break;
          }
        }
      }
    }

    const parsed = JSON.parse(jsonText);
    return Array.isArray(parsed.items) ? parsed.items.filter((x) => x && x.content) : null;
  }

  function commitParsedVoiceItems(items) {
    if (!items || items.length === 0) return;

    items.forEach((item) => {
      if (item.category === 'todo') {
        const createdTask = addTask(item.content, item.estimatedMinutes || state.settings.focusMinutes);
        if (!createdTask) return;
        speakSoot(`语音收到！已帮你把「${createdTask.title}」列进今日待办啦！`);
        showToast(
          `🎙 已自动存入【今日待办】：「${createdTask.title}」(${createdTask.estimatedMinutes}m)`,
          5500,
          [
            {
              label: '⇄ 改存小想法',
              primary: true,
              onClick: () => {
                deleteTask(createdTask.id);
                createJournalEntry(createdTask.title, 'idea', state.date);
                showToast(`已改存至【💡 小想法】：「${createdTask.title}」`);
              }
            },
            {
              label: '撤回',
              onClick: () => {
                deleteTask(createdTask.id);
                showToast('已撤回刚刚的语音待办');
              }
            }
          ]
        );
      } else {
        const tag = TAG_META[item.category] ? item.category : 'idea';
        const createdNote = createJournalEntry(item.content, tag, state.date);
        if (!createdNote) return;
        const tagLabel = TAG_META[tag].label;
        const preview = createdNote.content.length > 22 ? `${createdNote.content.slice(0, 22)}…` : createdNote.content;
        speakSoot(`噗噜~ 捕捉到一条新灵感，已经替你收进手账本！`);
        showToast(
          `🎙 已自动存入【${tagLabel}】：「${preview}」`,
          5500,
          [
            {
              label: '⇄ 改存为待办',
              primary: true,
              onClick: () => {
                deleteJournalNote(createdNote.id, true);
                const mins = extractSpokenMinutes(createdNote.content) || state.settings.focusMinutes;
                addTask(cleanTodoTitle(createdNote.content), mins);
                showToast(`已改存至【今日待办】：「${cleanTodoTitle(createdNote.content)}」`);
              }
            },
            {
              label: '撤回',
              onClick: () => {
                deleteJournalNote(createdNote.id, true);
                showToast('已撤回刚刚的语音记录');
              }
            }
          ]
        );
      }
    });
  }

  async function processVoiceCapture({ text, audioBase64 = null, audioMimeType = null, forceTarget = null }) {
    const cleanText = (text || '').trim();
    if (!cleanText && !audioBase64) {
      showToast('还没有听到语音或输入文字哦');
      return;
    }

    if (forceTarget === 'idea') {
      closeVoiceModal();
      commitParsedVoiceItems([{ category: 'idea', content: cleanText }]);
      return;
    }
    if (forceTarget === 'todo') {
      closeVoiceModal();
      const mins = extractSpokenMinutes(cleanText) || state.settings.focusMinutes;
      commitParsedVoiceItems([{ category: 'todo', content: cleanTodoTitle(cleanText), estimatedMinutes: mins }]);
      return;
    }

    if (getSavedGeminiKey()) {
      el.voiceStateText.textContent = '✨ Gemini AI 正在转录润色并拆分整理…';
      el.smartOrganizeBtn.disabled = true;
      try {
        const aiItems = await geminiSmartParse({ text: cleanText, audioBase64, audioMimeType });
        el.smartOrganizeBtn.disabled = false;
        if (aiItems && aiItems.length > 0) {
          closeVoiceModal();
          commitParsedVoiceItems(aiItems);
          return;
        }
      } catch {
        el.smartOrganizeBtn.disabled = false;
        if (!cleanText) {
          el.voiceStateText.textContent = 'AI 请求未成功，请检查 Key 或网络，也可直接在下方打字入库。';
          return;
        }
      }
    }

    const localItems = localSmartParse(cleanText, ui.voicePreferredHint);
    closeVoiceModal();
    commitParsedVoiceItems(localItems);
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const res = String(reader.result || '');
        const idx = res.indexOf(',');
        resolve(idx >= 0 ? res.slice(idx + 1) : res);
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  function openVoiceModal(preferredHint = 'auto') {
    ui.voicePreferredHint = preferredHint;
    el.voiceEngineBadge.textContent = getSavedGeminiKey()
      ? 'GEMINI 3.5 AI VOICE'
      : 'FREE SPEECH CAPTURE';
    el.voiceTranscriptInput.value = '';
    el.voiceModalBackdrop.classList.remove('hidden');
    startVoiceListening();
  }

  function closeVoiceModal() {
    stopVoiceListening(false);
    el.voiceModalBackdrop.classList.add('hidden');
  }

  async function startVoiceListening() {
    if (voiceSession.isListening) return;

    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    const hasAiKey = Boolean(getSavedGeminiKey());

    voiceSession.finalTranscript = el.voiceTranscriptInput.value.trim();
    voiceSession.interimTranscript = '';
    voiceSession.audioChunks = [];
    voiceSession.autoSubmitOnEnd = true;

    if (hasAiKey && navigator.mediaDevices?.getUserMedia && window.MediaRecorder) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm'
          : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : '';
        const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
        voiceSession.mediaRecorder = recorder;
        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) voiceSession.audioChunks.push(ev.data);
        };
        recorder.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          if (!voiceSession.autoSubmitOnEnd) return;
          if (voiceSession.audioChunks.length > 0) {
            const actualMime = (recorder.mimeType || 'audio/webm').split(';')[0];
            const blob = new Blob(voiceSession.audioChunks, { type: actualMime });
            const b64 = await blobToBase64(blob);
            await processVoiceCapture({
              text: el.voiceTranscriptInput.value,
              audioBase64: b64,
              audioMimeType: actualMime
            });
          }
        };
        recorder.start();
        voiceSession.isListening = true;
        el.voiceWaveStage.classList.add('is-listening');
        el.voiceStateText.textContent = '小煤球竖起耳朵聆听中… 说完点麦克风即由 AI 自动归类';
      } catch {
        // 忽略麦克风异常并继续回退
      }
    }

    if (SpeechRec) {
      try {
        const rec = new SpeechRec();
        rec.lang = 'zh-CN';
        rec.interimResults = true;
        rec.continuous = false;
        voiceSession.recognition = rec;

        rec.onstart = () => {
          voiceSession.isListening = true;
          el.voiceWaveStage.classList.add('is-listening');
          el.voiceStateText.textContent = '小煤球正在倾听… 直接说出你的灵感或待办（说完停顿自动入库）';
        };

        rec.onresult = (event) => {
          let interim = '';
          let finalPart = '';
          for (let i = event.resultIndex; i < event.results.length; i++) {
            const piece = event.results[i][0].transcript;
            if (event.results[i].isFinal) finalPart += piece;
            else interim += piece;
          }
          if (finalPart) voiceSession.finalTranscript = `${voiceSession.finalTranscript} ${finalPart}`.trim();
          voiceSession.interimTranscript = interim;
          el.voiceTranscriptInput.value = `${voiceSession.finalTranscript}${interim ? ' ' + interim : ''}`.trim();
        };

        rec.onerror = (err) => {
          voiceSession.isListening = false;
          el.voiceWaveStage.classList.remove('is-listening');
          if (err.error === 'not-allowed' || err.error === 'service-not-allowed') {
            el.voiceStateText.textContent =
              '提示：本地 file:// 打开时部分浏览器限制麦克风（部署网页或用 localhost 打开可直接语音），也可直接用输入法语音输入到下方：';
          } else if (err.error !== 'aborted') {
            el.voiceStateText.textContent = '未听清语音，可点麦克风重试，或在下方直接输入：';
          }
          el.voiceTranscriptInput.focus();
        };

        rec.onend = () => {
          const hadRecorder = voiceSession.mediaRecorder && voiceSession.mediaRecorder.state !== 'inactive';
          voiceSession.isListening = false;
          el.voiceWaveStage.classList.remove('is-listening');

          if (hadRecorder) {
            voiceSession.mediaRecorder.stop();
            return;
          }

          const captured = el.voiceTranscriptInput.value.trim();
          if (voiceSession.autoSubmitOnEnd && captured) {
            processVoiceCapture({ text: captured });
          }
        };

        rec.start();
        return;
      } catch {
        // 回退下方提示
      }
    }

    if (!voiceSession.isListening) {
      el.voiceStateText.textContent = '当前浏览器不支持直接调用原生语音，请用 Chrome / Edge / Safari 或键盘语音输入：';
      el.voiceTranscriptInput.focus();
    }
  }

  function stopVoiceListening(shouldAutoSubmit = true) {
    voiceSession.autoSubmitOnEnd = shouldAutoSubmit;
    voiceSession.isListening = false;
    el.voiceWaveStage.classList.remove('is-listening');

    if (voiceSession.recognition) {
      try {
        if (shouldAutoSubmit) voiceSession.recognition.stop();
        else voiceSession.recognition.abort();
      } catch {
        // 忽略
      }
      voiceSession.recognition = null;
    }

    if (voiceSession.mediaRecorder && voiceSession.mediaRecorder.state !== 'inactive') {
      try {
        voiceSession.mediaRecorder.stop();
      } catch {
        // 忽略
      }
    }
  }

  // ========== 跨端同步与备份 ==========
  function utf8ToBase64(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    bytes.forEach((b) => {
      bin += String.fromCharCode(b);
    });
    return btoa(bin);
  }

  function base64ToUtf8(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function mergeImportedData(incoming, options = {}) {
    if (!incoming || typeof incoming !== 'object') throw new Error('无效格式');

    // 0. 合并删除墓碑（保留最近 45 天，防止多端已删/已收起条目死灰复燃）
    const cutoff = Date.now() - 45 * 86400000;
    const mergedDeleted = {};
    const collectDeleted = (obj) => {
      if (!obj || typeof obj !== 'object') return;
      Object.entries(obj).forEach(([id, ts]) => {
        const numTs = Number(ts) || 0;
        if (numTs >= cutoff) {
          mergedDeleted[id] = Math.max(mergedDeleted[id] || 0, numTs);
        }
      });
    };
    collectDeleted(state.deletedIds);
    collectDeleted(incoming.deletedIds);
    state.deletedIds = mergedDeleted;

    const isDeletedItem = (id, itemTs) => {
      const delTs = mergedDeleted[id];
      if (!delTs) return false;
      return delTs >= (itemTs || 0);
    };

    // 1. 合并待办任务（按 id 对齐，保留较新 updatedAt，尊重删除墓碑）
    if (Array.isArray(incoming.tasks)) {
      const taskMap = new Map();
      state.tasks.forEach((t) => {
        if (t && t.id && !isDeletedItem(t.id, t.updatedAt || t.createdAt)) {
          taskMap.set(t.id, t);
        }
      });
      incoming.tasks.forEach((t) => {
        if (!t || !t.id) return;
        const tTs = t.updatedAt || t.createdAt || 0;
        if (isDeletedItem(t.id, tTs)) return;
        // 如果是历史日期的已完成任务，不塞回今日待办
        if (incoming.date && incoming.date !== state.date && t.completed) return;
        const prev = taskMap.get(t.id);
        const prevTs = prev ? (prev.updatedAt || prev.createdAt || 0) : -1;
        if (!prev || tTs > prevTs) {
          taskMap.set(t.id, incoming.date && incoming.date !== state.date ? { ...t, actualMinutes: 0 } : t);
        }
      });
      state.tasks = Array.from(taskMap.values()).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      if (state.activeTaskId && !state.tasks.some((t) => t.id === state.activeTaskId && !t.completed)) {
        const firstActive = state.tasks.find((t) => !t.completed);
        state.activeTaskId = firstActive ? firstActive.id : null;
      }
    }

    // 2. 合并完成事项储存库
    if (Array.isArray(incoming.completedArchive)) {
      const arcMap = new Map();
      const srcSet = new Set();
      state.completedArchive.forEach((a) => {
        if (a && a.id && !isDeletedItem(a.id, a.updatedAt || a.completedAt)) {
          arcMap.set(a.id, a);
          if (a.sourceTaskId) srcSet.add(a.sourceTaskId);
        }
      });
      incoming.completedArchive.forEach((a) => {
        if (!a || !a.id) return;
        const aTs = a.updatedAt || a.completedAt || 0;
        if (isDeletedItem(a.id, aTs)) return;
        const prev = arcMap.get(a.id);
        if (prev) {
          if (aTs > (prev.updatedAt || prev.completedAt || 0)) arcMap.set(a.id, a);
          return;
        }
        if (a.sourceTaskId && srcSet.has(a.sourceTaskId)) return;
        arcMap.set(a.id, a);
        if (a.sourceTaskId) srcSet.add(a.sourceTaskId);
      });
      state.completedArchive = Array.from(arcMap.values()).sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0));
    }

    // 3. 合并每日手账与小想法
    if (Array.isArray(incoming.journalEntries)) {
      const noteMap = new Map();
      state.journalEntries.forEach((n) => {
        if (n && n.id && !isDeletedItem(n.id, n.updatedAt || n.createdAt)) {
          noteMap.set(n.id, n);
        }
      });
      incoming.journalEntries.forEach((n) => {
        if (!n || !n.id) return;
        const nTs = n.updatedAt || n.createdAt || 0;
        if (isDeletedItem(n.id, nTs)) return;
        const prev = noteMap.get(n.id);
        if (!prev || nTs > (prev.updatedAt || prev.createdAt || 0)) {
          noteMap.set(n.id, n);
        }
      });
      state.journalEntries = Array.from(noteMap.values()).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    }

    // 4. 合并同日统计计数
    if (incoming.date === state.date && incoming.stats) {
      state.stats.completedPomodoros = Math.max(state.stats.completedPomodoros || 0, incoming.stats.completedPomodoros || 0);
      state.stats.standaloneFocusMinutes = Math.max(state.stats.standaloneFocusMinutes || 0, incoming.stats.standaloneFocusMinutes || 0);
      state.stats.archivedTaskMinutes = Math.max(state.stats.archivedTaskMinutes || 0, incoming.stats.archivedTaskMinutes || 0);
    }

    if (incoming.dailyMoods && typeof incoming.dailyMoods === 'object') {
      state.dailyMoods = { ...incoming.dailyMoods, ...state.dailyMoods };
    }

    if (incoming.dailyHistory && typeof incoming.dailyHistory === 'object') {
      Object.entries(incoming.dailyHistory).forEach(([dateKey, hist]) => {
        if (!hist) return;
        const cur = state.dailyHistory[dateKey];
        if (!cur) state.dailyHistory[dateKey] = hist;
        else {
          state.dailyHistory[dateKey] = {
            focusMinutes: Math.max(cur.focusMinutes || 0, hist.focusMinutes || 0),
            timedMinutes: Math.max(cur.timedMinutes || 0, hist.timedMinutes || 0),
            taskCreditMinutes: Math.max(cur.taskCreditMinutes || 0, hist.taskCreditMinutes || 0),
            completedPomodoros: Math.max(cur.completedPomodoros || 0, hist.completedPomodoros || 0),
            doneCount: Math.max(cur.doneCount || 0, hist.doneCount || 0)
          };
        }
      });
    }

    if (incoming.weeklyReviews && typeof incoming.weeklyReviews === 'object') {
      Object.entries(incoming.weeklyReviews).forEach(([weekKey, rev]) => {
        const cur = state.weeklyReviews[weekKey];
        if (!cur || (rev.updatedAt || 0) > (cur.updatedAt || 0)) state.weeklyReviews[weekKey] = rev;
      });
    }

    saveState({ skipCloudPush: Boolean(options.skipCloudPush) });
    renderAll();
  }

  // ==========================================================================
  // ☁️ GitHub 云端自动同步引擎（私密 Gist 自动发现 / 指定仓库文件双模式）
  // ==========================================================================
  const ghSyncRuntime = {
    isBusy: false,
    lastAutoPullAt: 0,
    status: 'idle' // 'idle' | 'connected' | 'syncing' | 'error'
  };

  function getGhSyncConfig() {
    try {
      const raw = localStorage.getItem(GH_SYNC_CFG_KEY);
      if (!raw) return { mode: 'gist', token: '', gistId: '', repoPath: '', lastSyncAt: 0 };
      const parsed = JSON.parse(raw);
      return {
        mode: parsed.mode === 'repo' ? 'repo' : 'gist',
        token: (parsed.token || '').trim(),
        gistId: (parsed.gistId || '').trim(),
        repoPath: normalizeRepoPath(parsed.repoPath || ''),
        lastSyncAt: Number(parsed.lastSyncAt) || 0
      };
    } catch {
      return { mode: 'gist', token: '', gistId: '', repoPath: '', lastSyncAt: 0 };
    }
  }

  function saveGhSyncConfig(cfg) {
    try {
      localStorage.setItem(GH_SYNC_CFG_KEY, JSON.stringify(cfg));
    } catch {
      // 忽略异常
    }
  }

  function normalizeRepoPath(input) {
    let s = (input || '').trim();
    if (!s) return '';
    s = s.replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '');
    const parts = s.split('/').filter(Boolean);
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : s;
  }

  function isGhSyncConfigured(cfg = getGhSyncConfig()) {
    if (!cfg.token) return false;
    if (cfg.mode === 'repo') return Boolean(cfg.repoPath && cfg.repoPath.includes('/'));
    return true;
  }

  function updateGhSyncUI(customMsg = '') {
    const cfg = getGhSyncConfig();
    const configured = isGhSyncConfigured(cfg);

    el.ghModeBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.ghMode === cfg.mode);
    });
    el.ghGistRow.classList.toggle('hidden', cfg.mode !== 'gist');
    el.ghRepoRow.classList.toggle('hidden', cfg.mode !== 'repo');

    if (!configured) {
      el.topCloudDot.classList.add('hidden');
      el.topCloudDot.classList.remove('syncing', 'error');
      el.topSyncLabel.textContent = '同步与AI';
      el.ghSyncStatusBadge.textContent = '未连接';
      if (customMsg) el.ghLastSyncInfo.textContent = customMsg;
      return;
    }

    el.topCloudDot.classList.remove('hidden', 'syncing', 'error');
    if (ghSyncRuntime.status === 'syncing') {
      el.topCloudDot.classList.add('syncing');
      el.topSyncLabel.textContent = '云同步中…';
      el.ghSyncStatusBadge.textContent = 'SYNCING...';
    } else if (ghSyncRuntime.status === 'error') {
      el.topCloudDot.classList.add('error');
      el.topSyncLabel.textContent = '云同步异常';
      el.ghSyncStatusBadge.textContent = 'SYNC ERROR';
    } else {
      el.topSyncLabel.textContent = '云已同步';
      el.ghSyncStatusBadge.textContent = cfg.mode === 'gist' ? 'GIST 已连接 ✓' : 'REPO 已连接 ✓';
    }

    if (customMsg) {
      el.ghLastSyncInfo.textContent = customMsg;
    } else if (cfg.lastSyncAt > 0) {
      const targetDesc =
        cfg.mode === 'gist' && cfg.gistId
          ? `私密 Gist (${cfg.gistId.slice(0, 8)}…)`
          : cfg.mode === 'repo'
          ? `仓库 ${cfg.repoPath}`
          : 'GitHub 云端';
      el.ghLastSyncInfo.textContent = `✓ 已连接 ${targetDesc} · 上次同步 ${formatTimeHM(cfg.lastSyncAt)}（增删改待办/手账将自动静默上云）`;
    }
  }

  async function ghApiRequest(path, token, options = {}) {
    const res = await fetch(`https://api.github.com${path}`, {
      method: options.method || 'GET',
      cache: 'no-store',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        ...(options.body ? { 'Content-Type': 'application/json' } : {})
      },
      body: options.body ? JSON.stringify(options.body) : undefined
    });
    return res;
  }

  async function findOrCreateSecretGist(cfg) {
    if (cfg.gistId) return { gistId: cfg.gistId, createdNew: false };

    // 自动在当前账号的 Gist 列表中查找已有账本，换新设备连 Gist ID 都不用记！
    const listRes = await ghApiRequest('/gists?per_page=60', cfg.token);
    if (!listRes.ok) {
      throw new Error(`GitHub 鉴权失败 (HTTP ${listRes.status})，请检查 Token 是否有效且勾选了 gist 权限`);
    }
    const list = await listRes.json();
    const matched = Array.isArray(list)
      ? list.find((g) => g && g.files && g.files[GH_GIST_FILENAME])
      : null;

    if (matched) {
      cfg.gistId = matched.id;
      saveGhSyncConfig(cfg);
      el.ghGistIdInput.value = cfg.gistId;
      return { gistId: matched.id, createdNew: false };
    }

    // 首次使用自动创建不公开的私密 Gist 账本
    syncTodayHistory();
    const createRes = await ghApiRequest('/gists', cfg.token, {
      method: 'POST',
      body: {
        description: '黑化煤球事务所 · 跨设备云同步账本 (请勿手动删除)',
        public: false,
        files: {
          [GH_GIST_FILENAME]: {
            content: JSON.stringify(state, null, 2)
          }
        }
      }
    });

    if (!createRes.ok) {
      throw new Error(`创建私密 Gist 失败 (HTTP ${createRes.status})，请确认 Token 勾选了 gist 权限`);
    }
    const created = await createRes.json();
    cfg.gistId = created.id;
    cfg.lastSyncAt = Date.now();
    saveGhSyncConfig(cfg);
    el.ghGistIdInput.value = cfg.gistId;
    return { gistId: created.id, createdNew: true };
  }

  async function pullFromGitHubCloud(silent = false) {
    const cfg = getGhSyncConfig();
    if (!isGhSyncConfigured(cfg) || ghSyncRuntime.isBusy) return false;

    ghSyncRuntime.isBusy = true;
    ghSyncRuntime.status = 'syncing';
    updateGhSyncUI();

    try {
      let cloudJsonStr = '';

      if (cfg.mode === 'gist') {
        const { gistId, createdNew } = await findOrCreateSecretGist(cfg);
        if (createdNew) {
          ghSyncRuntime.status = 'connected';
          ghSyncRuntime.isBusy = false;
          updateGhSyncUI();
          if (!silent) showToast('☁️ 已自动创建 GitHub 私密云账本并上传当前数据！');
          return true;
        }

        const res = await ghApiRequest(`/gists/${gistId}`, cfg.token);
        if (!res.ok) throw new Error(`读取 Gist 失败 (HTTP ${res.status})`);
        const gist = await res.json();
        const fileObj = gist.files && gist.files[GH_GIST_FILENAME];
        if (fileObj) {
          if (fileObj.truncated && fileObj.raw_url) {
            const rawRes = await fetch(fileObj.raw_url, { cache: 'no-store' });
            cloudJsonStr = await rawRes.text();
          } else {
            cloudJsonStr = fileObj.content || '';
          }
        }
      } else {
        const res = await ghApiRequest(`/repos/${cfg.repoPath}/contents/${GH_REPO_FILEPATH}`, cfg.token);
        if (res.status === 404) {
          ghSyncRuntime.isBusy = false;
          return await pushToGitHubCloud(silent);
        }
        if (!res.ok) throw new Error(`读取仓库失败 (HTTP ${res.status})，请检查仓库名与 Contents 权限`);
        const fileMeta = await res.json();
        if (fileMeta && fileMeta.content) {
          cloudJsonStr = base64ToUtf8(String(fileMeta.content).replace(/\s+/g, ''));
        }
      }

      if (cloudJsonStr.trim()) {
        const incoming = JSON.parse(cloudJsonStr);
        mergeImportedData(incoming, { skipCloudPush: true });
      }

      cfg.lastSyncAt = Date.now();
      saveGhSyncConfig(cfg);
      ghSyncRuntime.status = 'connected';
      ghSyncRuntime.isBusy = false;
      updateGhSyncUI();
      if (!silent) showToast('☁️ 已从 GitHub 云端拉取并合并最新数据！');
      return true;
    } catch (err) {
      ghSyncRuntime.status = 'error';
      ghSyncRuntime.isBusy = false;
      updateGhSyncUI(`⚠️ 云同步提示：${err.message || '网络请求失败'}`);
      if (!silent) showToast(`云端拉取失败：${err.message || '请检查网络与 Token'}`);
      return false;
    }
  }

  async function pushToGitHubCloud(silent = false) {
    const cfg = getGhSyncConfig();
    if (!isGhSyncConfigured(cfg)) return false;
    if (ghSyncRuntime.isBusy) {
      scheduleGitHubAutoPush(2500);
      return false;
    }

    ghSyncRuntime.isBusy = true;
    ghSyncRuntime.status = 'syncing';
    updateGhSyncUI();

    try {
      syncTodayHistory();
      const payloadStr = JSON.stringify(state, null, 2);

      if (cfg.mode === 'gist') {
        const { gistId, createdNew } = await findOrCreateSecretGist(cfg);
        if (!createdNew) {
          const res = await ghApiRequest(`/gists/${gistId}`, cfg.token, {
            method: 'PATCH',
            body: {
              files: {
                [GH_GIST_FILENAME]: {
                  content: payloadStr
                }
              }
            }
          });
          if (!res.ok) throw new Error(`更新 Gist 失败 (HTTP ${res.status})`);
        }
      } else {
        let existingSha = undefined;
        const checkRes = await ghApiRequest(`/repos/${cfg.repoPath}/contents/${GH_REPO_FILEPATH}`, cfg.token);
        if (checkRes.ok) {
          const meta = await checkRes.json();
          existingSha = meta.sha;
        } else if (checkRes.status !== 404) {
          throw new Error(`访问仓库失败 (HTTP ${checkRes.status})`);
        }

        const putRes = await ghApiRequest(`/repos/${cfg.repoPath}/contents/${GH_REPO_FILEPATH}`, cfg.token, {
          method: 'PUT',
          body: {
            message: `chore(sync): update workbench data (${state.date})`,
            content: utf8ToBase64(payloadStr),
            ...(existingSha ? { sha: existingSha } : {})
          }
        });
        if (!putRes.ok) throw new Error(`写入仓库失败 (HTTP ${putRes.status})，请确认 Token 具备 Contents 读写权限`);
      }

      cfg.lastSyncAt = Date.now();
      saveGhSyncConfig(cfg);
      ghSyncRuntime.status = 'connected';
      ghSyncRuntime.isBusy = false;
      updateGhSyncUI();
      if (!silent) showToast('☁️ 已将最新数据推送至 GitHub 云端！');
      return true;
    } catch (err) {
      ghSyncRuntime.status = 'error';
      ghSyncRuntime.isBusy = false;
      updateGhSyncUI(`⚠️ 云推送失败：${err.message || '网络异常'}`);
      if (!silent) showToast(`云端推送失败：${err.message || '请检查配置'}`);
      return false;
    }
  }

  function scheduleGitHubAutoPush(delayMs = 2000) {
    if (!isGhSyncConfigured()) return;
    clearTimeout(cloudPushDebounceTimer);
    cloudPushDebounceTimer = setTimeout(() => {
      pushToGitHubCloud(true);
    }, delayMs);
  }

  async function connectAndSyncGitHub() {
    const prevCfg = getGhSyncConfig();
    const activeModeBtn = el.ghModeBtns.find((b) => b.classList.contains('active'));
    const mode = activeModeBtn?.dataset.ghMode === 'repo' ? 'repo' : 'gist';
    const token = el.ghTokenInput.value.trim();
    const gistId = el.ghGistIdInput.value.trim();
    const repoPath = normalizeRepoPath(el.ghRepoPathInput.value);
    el.ghRepoPathInput.value = repoPath;

    if (!token) {
      showToast('请先粘贴你的 GitHub Token');
      el.ghTokenInput.focus();
      return;
    }
    if (mode === 'repo' && (!repoPath || !repoPath.includes('/'))) {
      showToast('请填写正确的仓库路径，格式为：用户名/仓库名');
      el.ghRepoPathInput.focus();
      return;
    }

    const newCfg = {
      mode,
      token,
      gistId: mode === 'gist' ? gistId : prevCfg.gistId,
      repoPath: mode === 'repo' ? repoPath : prevCfg.repoPath,
      lastSyncAt: prevCfg.lastSyncAt || 0
    };
    saveGhSyncConfig(newCfg);

    el.ghConnectSyncBtn.disabled = true;
    // 先拉取合并云端已有数据，再推送合并后的完整最新状态，确保多端零丢失
    const pulled = await pullFromGitHubCloud(true);
    if (pulled) {
      await pushToGitHubCloud(true);
      speakSoot('噗噜~ GitHub 云端专线已接通！以后换手机或换电脑随时都能同步更改啦！');
      showToast('☁️ GitHub 云端自动同步已接通并完成双向对齐！');
    }
    el.ghConnectSyncBtn.disabled = false;
  }

  function disconnectGitHubSync() {
    clearTimeout(cloudPushDebounceTimer);
    saveGhSyncConfig({ mode: 'gist', token: '', gistId: '', repoPath: '', lastSyncAt: 0 });
    el.ghTokenInput.value = '';
    el.ghGistIdInput.value = '';
    el.ghRepoPathInput.value = '';
    ghSyncRuntime.status = 'idle';
    updateGhSyncUI('已断开本机 GitHub 云连接（本地待办与手账数据完好保留）。');
    showToast('已断开本机 GitHub 云端连接');
  }

  function exportBackupJson() {
    syncTodayHistory();
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `黑化煤球事务所_同步备份_${state.date}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('已导出备份文件 (.json)');
  }

  async function copyCrossDeviceSyncCode() {
    syncTodayHistory();
    const code = SYNC_PREFIX + utf8ToBase64(JSON.stringify(state));
    try {
      await navigator.clipboard.writeText(code);
      showToast('已复制跨端同步码！发到手机或电脑粘贴即可合并数据');
    } catch {
      el.syncCodeInput.value = code;
      el.syncCodeInput.select();
      showToast('同步码已生成至下方文本框，请复制');
    }
  }

  function applyCrossDeviceSyncCode() {
    const raw = el.syncCodeInput.value.trim();
    if (!raw) {
      showToast('请先粘贴另一台设备的同步码');
      return;
    }
    try {
      const jsonStr = raw.startsWith(SYNC_PREFIX) ? base64ToUtf8(raw.slice(SYNC_PREFIX.length)) : raw;
      mergeImportedData(JSON.parse(jsonStr));
      el.syncCodeInput.value = '';
      closeSyncModal();
      speakSoot('噗噜~ 跨端数据合并完成，两边的记录都对齐啦！');
      showToast('跨端数据无损合并成功！');
    } catch {
      showToast('同步码格式有误，请确认完整复制');
    }
  }

  // ========== 抽屉与弹窗开关 ==========
  function openArchiveDrawer() {
    renderArchiveAndWeeklyMini();
    el.archiveDrawerBackdrop.classList.remove('hidden');
  }

  function closeArchiveDrawer() {
    el.archiveDrawerBackdrop.classList.add('hidden');
  }

  function openSyncModal() {
    const ghCfg = getGhSyncConfig();
    el.ghTokenInput.value = ghCfg.token;
    el.ghGistIdInput.value = ghCfg.gistId;
    el.ghRepoPathInput.value = ghCfg.repoPath;
    updateGhSyncUI();

    const key = getSavedGeminiKey();
    el.geminiApiKeyInput.value = key;
    el.aiStatusBadge.textContent = key ? 'GEMINI 3.5 AI 已启用' : '免费本地模式';
    el.syncModalBackdrop.classList.remove('hidden');
  }

  function closeSyncModal() {
    el.syncModalBackdrop.classList.add('hidden');
  }

  function getWeeklyAggregatedData(anyDateInWeekKey) {
    syncTodayHistory();
    const week = getWeekInfo(anyDateInWeekKey);
    const daySet = new Set(week.days.map((d) => d.dateKey));

    let totalFocusMinutes = 0;
    let totalPomodoros = 0;

    const dailyBars = week.days.map((d) => {
      const hist = state.dailyHistory[d.dateKey];
      const fallbackArchiveMins = state.completedArchive
        .filter((a) => a.date === d.dateKey)
        .reduce((s, a) => s + (a.minutes || 0), 0);
      const mins = hist ? hist.focusMinutes : fallbackArchiveMins;
      const pomos = hist ? hist.completedPomodoros || 0 : 0;
      totalFocusMinutes += mins;
      totalPomodoros += pomos;
      return {
        ...d,
        minutes: mins,
        pomodoros: pomos,
        mood: state.dailyMoods[d.dateKey] || ''
      };
    });

    const weekCompletedItems = state.completedArchive.filter((a) => daySet.has(a.date));
    const weekJournalItems = state.journalEntries.filter((n) => daySet.has(n.date));
    const review = state.weeklyReviews[week.mondayKey] || {
      highlights: '',
      reflections: '',
      nextWeek: ''
    };

    return {
      week,
      totalFocusMinutes,
      totalPomodoros,
      dailyBars,
      weekCompletedItems,
      weekJournalItems,
      review
    };
  }

  function openWeeklyModal(targetMondayKey) {
    closeArchiveDrawer();
    ui.modalWeekMondayKey = targetMondayKey || getWeekInfo(state.date).mondayKey;
    el.weeklyModalBackdrop.classList.remove('hidden');
    renderWeeklyModal();
  }

  function closeWeeklyModal() {
    el.weeklyModalBackdrop.classList.add('hidden');
  }

  let reviewSaveTimer = null;
  function handleWeeklyReviewInput() {
    const key = ui.modalWeekMondayKey;
    state.weeklyReviews[key] = {
      highlights: el.reviewHighlights.value,
      reflections: el.reviewReflections.value,
      nextWeek: el.reviewNextWeek.value,
      updatedAt: Date.now()
    };
    saveState();

    el.reviewSaveStatus.textContent = 'SAVED ✓';
    clearTimeout(reviewSaveTimer);
    reviewSaveTimer = setTimeout(() => {
      el.reviewSaveStatus.textContent = '自动保存';
    }, 1600);
  }

  function exportWeeklyMarkdown() {
    const data = getWeeklyAggregatedData(ui.modalWeekMondayKey);
    const lines = [
      `# 黑化煤球事务所 · 每周总结与复盘（第 ${data.week.weekNumber} 周：${data.week.rangeText}）`,
      '',
      '## 📊 本周数据概览',
      `- **累计专注时长**：${formatMinutesHuman(data.totalFocusMinutes)}`,
      `- **完成事项总数**：${data.weekCompletedItems.length} 项`,
      `- **吃掉番茄总数**：${data.totalPomodoros} 颗`,
      `- **手账与小想法**：${data.weekJournalItems.length} 条`,
      '',
      '## ✅ 本周完成事项清单'
    ];

    if (data.weekCompletedItems.length === 0) {
      lines.push('- （本周暂无归档完成事项）');
    } else {
      data.weekCompletedItems.forEach((item) => {
        lines.push(`- [${item.date} ${getWeekdayName(item.date)}] **${item.title}**（${item.minutes} 分钟）`);
      });
    }

    lines.push('', '## 💡 本周日记、个人记录与小想法');
    if (data.weekJournalItems.length === 0) {
      lines.push('- （本周暂无日记或想法记录）');
    } else {
      data.weekJournalItems.forEach((note) => {
        const tagTitle = TAG_META[note.tag]?.label || '📝 记录';
        lines.push(`### ${note.date} ${getWeekdayName(note.date)} · ${tagTitle}`);
        lines.push(note.content, '');
      });
    }

    lines.push(
      '## ✍️ 本周复盘总结',
      '### 🌟 本周收获与高光时刻',
      data.review.highlights.trim() || '（未填写）',
      '',
      '### 🤔 复盘反思与改进',
      data.review.reflections.trim() || '（未填写）',
      '',
      '### 🎯 下周核心目标',
      data.review.nextWeek.trim() || '（未填写）',
      ''
    );

    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `黑化煤球事务所_周复盘_${data.week.mondayKey}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('已导出本周复盘 Markdown 文件 📄');
  }

  // ========== 渲染函数群 ==========
  function renderTimer() {
    el.modeTabs.forEach((btn) => {
      const isActive = btn.dataset.mode === timer.mode;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-selected', String(isActive));
    });

    const formatted = formatTimer(timer.remainingSeconds);
    el.timeDisplay.textContent = formatted;

    const progress = timer.totalSeconds > 0 ? 1 - timer.remainingSeconds / timer.totalSeconds : 0;
    const pct = Math.min(100, Math.max(0, progress * 100));
    el.linearProgressFill.style.width = `${pct.toFixed(1)}%`;

    const darkened = isSootDarkened();
    const modeName = getModeLabel(timer.mode);

    if (darkened) {
      el.heroPixelHeading.textContent = 'SOOT // DARK GUARD';
      el.timerStatusText.textContent = '⚡ BATTLE_MODE // 黑化结界开启中 · 勿扰';
      el.startPauseLabel.textContent = '暂停黑化结界';
      el.playIcon.classList.add('hidden');
      el.pauseIcon.classList.remove('hidden');
      document.title = `${formatted} ⚡ 黑化专注中 | 黑化煤球事务所`;
    } else if (timer.isRunning) {
      el.heroPixelHeading.textContent = 'SOOT // COZY REST';
      el.timerStatusText.textContent = `RESTING // 软萌${modeName}中`;
      el.startPauseLabel.textContent = `暂停${modeName}`;
      el.playIcon.classList.add('hidden');
      el.pauseIcon.classList.remove('hidden');
      document.title = `${formatted} · ${modeName}中 | 黑化煤球事务所`;
    } else {
      const isPausedMidway = timer.remainingSeconds < timer.totalSeconds && timer.remainingSeconds > 0;
      el.heroPixelHeading.textContent = timer.mode === 'focus' ? 'SOOT // FOCUS' : 'SOOT // REST';
      el.timerStatusText.textContent = isPausedMidway
        ? `PAUSED // ${modeName}已暂停`
        : timer.mode === 'focus'
        ? 'STANDBY // 软萌待命'
        : `READY // 准备${modeName}`;
      el.startPauseLabel.textContent = isPausedMidway
        ? timer.mode === 'focus'
          ? '继续黑化专注'
          : `继续${modeName}`
        : timer.mode === 'focus'
        ? '开启黑化专注'
        : `开始${modeName}`;
      el.playIcon.classList.remove('hidden');
      el.pauseIcon.classList.add('hidden');
      document.title = '黑化煤球事务所 · 专注番茄钟 · 待办与灵感手账';
    }

    const nextIdx = state.stats.completedPomodoros + 1;
    el.cycleHint.textContent = `第 ${nextIdx} 颗番茄`;
  }

  function renderSettingsUI() {
    document.body.dataset.surface = state.settings.surface;
    el.surfaceBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.surfacePick === state.settings.surface);
    });

    el.customFocusInput.value = String(state.settings.focusMinutes);
    el.shortBreakInput.value = String(state.settings.shortBreakMinutes);
    el.longBreakInput.value = String(state.settings.longBreakMinutes);
    el.autoBreakToggle.checked = Boolean(state.settings.autoStartBreak);

    el.presetBtns.forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.minutes) === state.settings.focusMinutes);
    });

    const soundOn = Boolean(state.settings.soundEnabled);
    el.soundToggleBtn.setAttribute('aria-pressed', String(soundOn));
    el.soundToggleLabel.textContent = soundOn ? '已开启' : '已静音';
  }

  function renderActiveTask() {
    const activeTask = state.tasks.find((t) => t.id === state.activeTaskId && !t.completed);
    if (activeTask) {
      el.activeTaskBar.classList.add('has-task');
      el.activeTaskName.textContent = `正在盯梢：${activeTask.title}`;
      el.activeTaskActions.classList.remove('hidden');
    } else {
      el.activeTaskBar.classList.remove('has-task');
      el.activeTaskName.textContent = '未指派任务（点击下方待办交由小煤球盯梢）';
      el.activeTaskActions.classList.add('hidden');
    }
  }

  function renderStats() {
    const { timedMinutes, taskCreditMinutes, totalMinutes } = calculateFocusStats();
    el.totalFocusValue.textContent = formatMinutesHuman(totalMinutes);
    el.focusBreakdownBadge.textContent = `(计时 ${timedMinutes}m · 任务 ${taskCreditMinutes}m)`;
    el.focusStatHover.title = `番茄钟计时 ${timedMinutes} 分钟 + 勾选任务折算 ${taskCreditMinutes} 分钟`;

    const totalTasks = state.tasks.length;
    const doneTasks = state.tasks.filter((t) => t.completed).length;
    el.completedTasksValue.textContent = `${doneTasks} / ${totalTasks}`;
    el.completedPomodorosValue.textContent = `${state.stats.completedPomodoros} 颗`;
  }

  function renderTasks() {
    el.filterTabs.forEach((tab) => {
      tab.classList.toggle('active', tab.dataset.filter === state.filter);
    });

    const filtered = state.tasks.filter((t) => {
      if (state.filter === 'active') return !t.completed;
      if (state.filter === 'completed') return t.completed;
      return true;
    });

    el.taskList.innerHTML = '';

    if (filtered.length === 0) {
      el.emptyState.classList.remove('hidden');
      if (state.tasks.length === 0) {
        el.emptyStateText.textContent = '今日待办为空';
        el.emptyStateSubtext.textContent = '写下一件最想推进的小事交由小煤球盯梢，或点右下角「语音闪记」直接说出来';
      } else if (state.filter === 'active') {
        el.emptyStateText.textContent = '今日待办已全部清空！';
        el.emptyStateSubtext.textContent = '小煤球为你骄傲！可以在右侧浅底纹手账区记下今天的收获 ✨';
      } else {
        el.emptyStateText.textContent = '当前列表无已完成项';
        el.emptyStateSubtext.textContent = '历史完成记录均永久保存在顶部「完成储存库」中';
      }
      return;
    }

    el.emptyState.classList.add('hidden');

    filtered.forEach((task) => {
      const li = document.createElement('li');
      li.className = 'task-item';
      if (task.completed) li.classList.add('is-completed');
      if (!task.completed && task.id === state.activeTaskId) li.classList.add('is-active');

      const checkBtn = document.createElement('button');
      checkBtn.type = 'button';
      checkBtn.className = 'task-check';
      checkBtn.setAttribute('aria-label', task.completed ? '取消完成任务' : '标记任务已完成');
      checkBtn.innerHTML = `
        <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="20 6 9 17 4 12"></polyline>
        </svg>
      `;
      checkBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleTaskComplete(task.id);
      });

      const contentDiv = document.createElement('div');
      contentDiv.className = 'task-content';
      contentDiv.addEventListener('click', () => {
        if (!task.completed) bindActiveTask(task.id);
      });

      const titleSpan = document.createElement('span');
      titleSpan.className = 'task-title';
      titleSpan.textContent = task.title;

      const metaDiv = document.createElement('span');
      metaDiv.className = 'task-meta';
      if (task.actualMinutes > 0) {
        metaDiv.innerHTML = `<span>${task.estimatedMinutes}m</span><span class="meta-credited">实测 ${task.actualMinutes}m</span>`;
      } else if (task.completed) {
        metaDiv.innerHTML = `<span class="meta-credited">+${task.estimatedMinutes}m 已计入</span>`;
      } else {
        metaDiv.textContent = `${task.estimatedMinutes}m`;
      }

      contentDiv.appendChild(titleSpan);
      contentDiv.appendChild(metaDiv);

      const actionsDiv = document.createElement('div');
      actionsDiv.className = 'task-actions';

      if (!task.completed) {
        const isCurrent = task.id === state.activeTaskId;
        const focusBtn = document.createElement('button');
        focusBtn.type = 'button';
        focusBtn.className = `row-btn${isCurrent ? ' active' : ''}`;
        focusBtn.textContent = isCurrent ? '盯梢中' : '盯梢';
        focusBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          bindActiveTask(task.id);
        });
        actionsDiv.appendChild(focusBtn);
      }

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'row-btn del';
      delBtn.title = '删除';
      delBtn.textContent = '×';
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        deleteTask(task.id);
      });
      actionsDiv.appendChild(delBtn);

      li.appendChild(checkBtn);
      li.appendChild(contentDiv);
      li.appendChild(actionsDiv);
      el.taskList.appendChild(li);
    });
  }

  function renderArchiveAndWeeklyMini() {
    el.archiveScopeTabs.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.archiveScope === state.archiveScope);
    });

    const weekData = getWeeklyAggregatedData(state.date);
    el.archiveNavCount.textContent = String(state.completedArchive.length);
    el.weekDonePeekCount.textContent = String(weekData.weekCompletedItems.length);
    el.weekFocusPeekText.textContent = formatMinutesHuman(weekData.totalFocusMinutes);

    el.weekTotalFocusText.textContent = formatMinutesHuman(weekData.totalFocusMinutes);
    el.weekDoneCountText.textContent = `${weekData.weekCompletedItems.length}项`;
    el.weekNotesCountText.textContent = `${weekData.weekJournalItems.length}条`;

    const maxMins = Math.max(30, ...weekData.dailyBars.map((b) => b.minutes));
    el.weekMiniBars.innerHTML = '';
    weekData.dailyBars.forEach((bar) => {
      const col = document.createElement('div');
      col.className = `mini-day-col${bar.dateKey === state.date ? ' is-today' : ''}`;
      col.title = `${bar.dateKey} (${bar.fullLabel})：专注 ${bar.minutes} 分钟`;
      const pct = bar.minutes > 0 ? Math.max(12, Math.round((bar.minutes / maxMins) * 100)) : 0;
      col.innerHTML = `
        <div class="mini-bar-track">
          <div class="mini-bar-fill" style="height: ${pct}%"></div>
        </div>
        <span class="mini-day-label">${bar.shortLabel}</span>
      `;
      el.weekMiniBars.appendChild(col);
    });

    const weekDaySet = new Set(weekData.week.days.map((d) => d.dateKey));
    const items =
      state.archiveScope === 'week'
        ? state.completedArchive.filter((a) => weekDaySet.has(a.date))
        : state.completedArchive;

    el.archiveTimeline.innerHTML = '';

    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'archive-empty';
      empty.textContent =
        state.archiveScope === 'week'
          ? '本周暂无归档完成事项，勾选完成的任务会永久保存在这里'
          : '完成事项储存库暂空';
      el.archiveTimeline.appendChild(empty);
      return;
    }

    const grouped = new Map();
    items.forEach((item) => {
      if (!grouped.has(item.date)) grouped.set(item.date, []);
      grouped.get(item.date).push(item);
    });

    const sortedDates = Array.from(grouped.keys()).sort((a, b) => (a < b ? 1 : -1));
    sortedDates.forEach((dateKey) => {
      const dayItems = grouped.get(dateKey);
      const daySum = dayItems.reduce((s, x) => s + (x.minutes || 0), 0);

      const groupEl = document.createElement('div');
      groupEl.className = 'archive-day-group';

      const headerEl = document.createElement('div');
      headerEl.className = 'archive-day-header';
      headerEl.innerHTML = `<span>${formatRelativeDayTitle(dateKey)}</span><span>${dayItems.length}项 · ${daySum}m</span>`;
      groupEl.appendChild(headerEl);

      dayItems.forEach((item) => {
        const row = document.createElement('div');
        row.className = 'archive-item';

        const left = document.createElement('div');
        left.className = 'archive-item-left';
        const dot = document.createElement('span');
        dot.className = 'archive-check-dot';
        dot.textContent = '✓';
        const title = document.createElement('span');
        title.className = 'archive-item-title';
        title.textContent = item.title;
        title.title = `${item.title} (${formatTimeHM(item.completedAt)} 完成)`;
        left.appendChild(dot);
        left.appendChild(title);

        const right = document.createElement('div');
        right.className = 'archive-item-right';
        const minsTag = document.createElement('span');
        minsTag.className = 'archive-mins-tag';
        minsTag.textContent = `+${item.minutes}m`;

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'archive-del-btn';
        delBtn.title = '移除此归档';
        delBtn.textContent = '✕';
        delBtn.addEventListener('click', () => deleteArchiveRecord(item.id));

        right.appendChild(minsTag);
        right.appendChild(delBtn);

        row.appendChild(left);
        row.appendChild(right);
        groupEl.appendChild(row);
      });

      el.archiveTimeline.appendChild(groupEl);
    });
  }

  function renderJournalComposerState() {
    el.tagChips.forEach((chip) => {
      chip.classList.toggle('active', chip.dataset.tag === ui.selectedTag);
    });

    if (ui.editingNoteId) {
      el.editingIndicator.textContent = '正在编辑已有记录 · 保存后直接更新';
      el.saveNoteBtn.textContent = '保存更新';
      el.cancelEditNoteBtn.classList.remove('hidden');
    } else {
      el.editingIndicator.textContent = '支持持续补充 · 每周自动汇总至周复盘';
      el.saveNoteBtn.textContent = '记下来';
      el.cancelEditNoteBtn.classList.add('hidden');
    }
  }

  function renderJournalSection() {
    el.journalDateText.textContent = formatRelativeDayTitle(ui.journalDate);
    el.backTodayBtn.classList.toggle('hidden', ui.journalDate === state.date);

    const activeMood = state.dailyMoods[ui.journalDate] || '';
    el.moodBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mood === activeMood);
    });

    renderJournalComposerState();

    el.noteFilterBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.noteFilter === ui.noteFilter);
    });

    let list = [];
    if (ui.noteFilter === 'week_all') {
      const week = getWeekInfo(ui.journalDate);
      const daySet = new Set(week.days.map((d) => d.dateKey));
      list = state.journalEntries.filter((n) => daySet.has(n.date));
    } else {
      list = state.journalEntries.filter((n) => {
        if (n.date !== ui.journalDate) return false;
        if (ui.noteFilter !== 'all' && n.tag !== ui.noteFilter) return false;
        return true;
      });
    }

    el.journalStream.innerHTML = '';

    if (list.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'journal-empty';
      empty.textContent =
        ui.noteFilter === 'week_all'
          ? '本周还没有手账或小想法记录'
          : '今天还没有记录，写下一句灵感或点「语音记灵感」随口记下来吧';
      el.journalStream.appendChild(empty);
      return;
    }

    list.forEach((note) => {
      const meta = TAG_META[note.tag] || TAG_META.idea;
      const card = document.createElement('article');
      card.className = 'note-card';

      const head = document.createElement('div');
      head.className = 'note-card-head';

      const badge = document.createElement('span');
      badge.className = 'note-badge';
      badge.textContent = meta.label;

      const timeSpan = document.createElement('span');
      timeSpan.className = 'note-time';
      const datePrefix = ui.noteFilter === 'week_all' ? `${formatShortMonthDay(note.date)} ` : '';
      const editedMark = note.updatedAt && note.updatedAt > note.createdAt + 1000 ? ' · 已更新' : '';
      timeSpan.textContent = `${datePrefix}${formatTimeHM(note.updatedAt || note.createdAt)}${editedMark}`;

      head.appendChild(badge);
      head.appendChild(timeSpan);

      const body = document.createElement('div');
      body.className = 'note-body';
      body.textContent = note.content;

      const actions = document.createElement('div');
      actions.className = 'note-card-actions';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'note-act-link';
      editBtn.textContent = '编辑/补充';
      editBtn.addEventListener('click', () => startNoteEdit(note.id));

      const toTodoBtn = document.createElement('button');
      toTodoBtn.type = 'button';
      toTodoBtn.className = 'note-act-link';
      toTodoBtn.textContent = '转为待办';
      toTodoBtn.addEventListener('click', () => {
        addTask(cleanTodoTitle(note.content), extractSpokenMinutes(note.content) || state.settings.focusMinutes);
        showToast('已将该条小想法同步加入今日待办');
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'note-act-link danger';
      delBtn.textContent = '删除';
      delBtn.addEventListener('click', () => deleteJournalNote(note.id));

      actions.appendChild(editBtn);
      actions.appendChild(toTodoBtn);
      actions.appendChild(delBtn);

      card.appendChild(head);
      card.appendChild(body);
      card.appendChild(actions);
      el.journalStream.appendChild(card);
    });
  }

  function renderWeeklyModal() {
    const data = getWeeklyAggregatedData(ui.modalWeekMondayKey);
    const currentWeekMonday = getWeekInfo(state.date).mondayKey;

    el.modalWeekRangeLabel.textContent = `W${data.week.weekNumber} · ${data.week.rangeText}`;
    el.currentWeekJumpBtn.classList.toggle('hidden', ui.modalWeekMondayKey === currentWeekMonday);

    el.modalWeekFocus.textContent = formatMinutesHuman(data.totalFocusMinutes);
    el.modalWeekTasks.textContent = `${data.weekCompletedItems.length} 项`;
    el.modalWeekPomos.textContent = `${data.totalPomodoros} 颗`;
    el.modalWeekNotes.textContent = `${data.weekJournalItems.length} 条`;

    const maxMins = Math.max(30, ...data.dailyBars.map((b) => b.minutes));
    el.modalWeekChart.innerHTML = '';
    data.dailyBars.forEach((bar) => {
      const col = document.createElement('div');
      col.className = `w-bar-col${bar.dateKey === state.date ? ' is-today' : ''}`;
      const pct = bar.minutes > 0 ? Math.max(12, Math.round((bar.minutes / maxMins) * 100)) : 0;
      const moodStr = bar.mood ? ` ${bar.mood}` : '';
      col.innerHTML = `
        <span class="w-bar-mins">${bar.minutes > 0 ? `${bar.minutes}m` : ''}</span>
        <div class="w-bar-track">
          <div class="w-bar-fill" style="height: ${pct}%"></div>
        </div>
        <span class="w-bar-day">${bar.fullLabel}${moodStr}</span>
      `;
      el.modalWeekChart.appendChild(col);
    });

    el.modalCompletedList.innerHTML = '';
    if (data.weekCompletedItems.length === 0) {
      el.modalCompletedList.innerHTML = `<div class="archive-empty">本周还没有已完成的归档事项</div>`;
    } else {
      data.weekCompletedItems.forEach((item) => {
        const div = document.createElement('div');
        div.className = 'w-summary-item';
        const meta = document.createElement('div');
        meta.className = 'w-summary-meta';
        meta.innerHTML = `<span>${formatShortMonthDay(item.date)} ${getWeekdayName(item.date)}</span><span>+${item.minutes}m</span>`;
        const title = document.createElement('div');
        title.style.fontWeight = '700';
        title.textContent = `✓ ${item.title}`;
        div.appendChild(meta);
        div.appendChild(title);
        el.modalCompletedList.appendChild(div);
      });
    }

    el.modalJournalList.innerHTML = '';
    if (data.weekJournalItems.length === 0) {
      el.modalJournalList.innerHTML = `<div class="archive-empty">本周还没有日记或小想法记录</div>`;
    } else {
      data.weekJournalItems.forEach((note) => {
        const tagInfo = TAG_META[note.tag] || TAG_META.idea;
        const div = document.createElement('div');
        div.className = 'w-summary-item';

        const meta = document.createElement('div');
        meta.className = 'w-summary-meta';
        meta.innerHTML = `<strong>${tagInfo.label}</strong><span>${formatShortMonthDay(note.date)} ${getWeekdayName(note.date)}</span>`;

        const content = document.createElement('div');
        content.style.whiteSpace = 'pre-wrap';
        content.style.lineHeight = '1.5';
        content.textContent = note.content;

        div.appendChild(meta);
        div.appendChild(content);
        el.modalJournalList.appendChild(div);
      });
    }

    el.reviewHighlights.value = data.review.highlights || '';
    el.reviewReflections.value = data.review.reflections || '';
    el.reviewNextWeek.value = data.review.nextWeek || '';
  }

  function renderAll() {
    renderSettingsUI();
    renderTimer();
    updateMascotSprites();
    renderActiveTask();
    renderStats();
    renderTasks();
    renderArchiveAndWeeklyMini();
    renderJournalSection();
  }

  // ========== 事件绑定 ==========
  function bindEvents() {
    // 顶部偏好设置浮层
    el.openPrefsPopoverBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const isHidden = el.prefsPopover.classList.toggle('hidden');
      el.openPrefsPopoverBtn.setAttribute('aria-expanded', String(!isHidden));
    });

    document.addEventListener('click', (e) => {
      if (!el.prefsPopover.classList.contains('hidden')) {
        if (!el.prefsPopover.contains(e.target) && e.target !== el.openPrefsPopoverBtn) {
          el.prefsPopover.classList.add('hidden');
          el.openPrefsPopoverBtn.setAttribute('aria-expanded', 'false');
        }
      }
    });

    el.surfaceBtns.forEach((btn) => {
      btn.addEventListener('click', () => applySurface(btn.dataset.surfacePick));
    });

    el.notifyBtn.addEventListener('click', requestNotificationPermission);

    el.soundToggleBtn.addEventListener('click', () => {
      state.settings.soundEnabled = !state.settings.soundEnabled;
      saveState();
      renderSettingsUI();
      if (state.settings.soundEnabled) playChime('breakEnd', true);
    });

    el.testSoundBtn.addEventListener('click', () => {
      playChime('focusEnd', true);
      showToast('正在试听柔和结束提示音 🔔');
    });

    el.autoBreakToggle.addEventListener('change', () => {
      state.settings.autoStartBreak = el.autoBreakToggle.checked;
      saveState();
      renderTimer();
    });

    // 时长抽屉按需展开
    const toggleDurationDrawer = () => {
      const hidden = el.durationDrawer.classList.toggle('hidden');
      el.toggleDurationDrawerBtn.setAttribute('aria-expanded', String(!hidden));
    };
    el.toggleDurationDrawerBtn.addEventListener('click', toggleDurationDrawer);
    el.timeDisplay.addEventListener('click', toggleDurationDrawer);

    // 计时模式与主控按钮
    el.modeTabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        if (tab.dataset.mode !== timer.mode) switchMode(tab.dataset.mode, false);
      });
    });

    el.startPauseBtn.addEventListener('click', () => {
      if (timer.isRunning) pauseTimer();
      else startTimer();
    });
    el.resetBtn.addEventListener('click', resetTimer);
    el.skipBtn.addEventListener('click', skipCurrentPhase);

    el.presetBtns.forEach((btn) => {
      btn.addEventListener('click', () => applyFocusDuration(clampInt(btn.dataset.minutes, 1, 180, 25)));
    });

    el.customFocusInput.addEventListener('change', () => {
      applyFocusDuration(clampInt(el.customFocusInput.value, 1, 180, state.settings.focusMinutes));
    });

    el.shortBreakInput.addEventListener('change', () => {
      state.settings.shortBreakMinutes = clampInt(el.shortBreakInput.value, 1, 60, 5);
      saveState();
      renderSettingsUI();
      if (timer.mode === 'shortBreak' && !timer.isRunning) resetTimer();
    });

    el.longBreakInput.addEventListener('change', () => {
      state.settings.longBreakMinutes = clampInt(el.longBreakInput.value, 1, 60, 15);
      saveState();
      renderSettingsUI();
      if (timer.mode === 'longBreak' && !timer.isRunning) resetTimer();
    });

    // 小煤球戳一戳互动
    el.mascotStageBtn.addEventListener('click', pokeMascot);

    // 当前盯梢任务快捷操作
    el.completeActiveTaskBtn.addEventListener('click', () => {
      if (state.activeTaskId) toggleTaskComplete(state.activeTaskId);
    });

    el.unbindActiveTaskBtn.addEventListener('click', () => {
      state.activeTaskId = null;
      saveState();
      renderActiveTask();
      renderTasks();
    });

    // 待办区
    el.addTaskForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!el.newTaskTitle.value.trim()) return;
      addTask(el.newTaskTitle.value, el.newTaskEstimate.value);
      el.newTaskTitle.value = '';
      el.newTaskTitle.focus();
    });

    el.filterTabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        state.filter = tab.dataset.filter;
        saveState();
        renderTasks();
      });
    });

    el.clearCompletedBtn.addEventListener('click', clearCompletedTasks);

    // 完成事项储存库抽屉
    el.openArchiveDrawerBtn.addEventListener('click', openArchiveDrawer);
    el.statsOpenArchiveBtn.addEventListener('click', openArchiveDrawer);
    el.peekOpenArchiveBtn.addEventListener('click', openArchiveDrawer);
    el.closeArchiveDrawerBtn.addEventListener('click', closeArchiveDrawer);
    el.archiveDrawerBackdrop.addEventListener('click', (e) => {
      if (e.target === el.archiveDrawerBackdrop) closeArchiveDrawer();
    });

    el.archiveScopeTabs.forEach((btn) => {
      btn.addEventListener('click', () => {
        state.archiveScope = btn.dataset.archiveScope;
        saveState();
        renderArchiveAndWeeklyMini();
      });
    });

    // 每日手账与小想法区
    el.prevDayBtn.addEventListener('click', () => setJournalDate(shiftDateKey(ui.journalDate, -1)));
    el.nextDayBtn.addEventListener('click', () => setJournalDate(shiftDateKey(ui.journalDate, 1)));
    el.backTodayBtn.addEventListener('click', () => setJournalDate(state.date));

    el.moodBtns.forEach((btn) => {
      btn.addEventListener('click', () => toggleDailyMood(btn.dataset.mood));
    });

    el.tagChips.forEach((chip) => {
      chip.addEventListener('click', () => {
        ui.selectedTag = chip.dataset.tag;
        renderJournalComposerState();
      });
    });

    el.journalForm.addEventListener('submit', (e) => {
      e.preventDefault();
      saveJournalNote(el.journalInput.value);
    });

    el.journalInput.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        saveJournalNote(el.journalInput.value);
      }
    });

    el.cancelEditNoteBtn.addEventListener('click', cancelNoteEdit);

    el.noteFilterBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.noteFilter = btn.dataset.noteFilter;
        renderJournalSection();
      });
    });

    // 语音闪记
    el.topVoiceBtn.addEventListener('click', () => openVoiceModal('auto'));
    el.floatingVoiceFab.addEventListener('click', () => openVoiceModal('auto'));
    el.todoMicBtn.addEventListener('click', () => openVoiceModal('todo'));
    el.journalMicBtn.addEventListener('click', () => openVoiceModal('journal'));

    el.closeVoiceModalBtn.addEventListener('click', closeVoiceModal);
    el.voiceModalBackdrop.addEventListener('click', (e) => {
      if (e.target === el.voiceModalBackdrop) closeVoiceModal();
    });

    el.micRecordToggleBtn.addEventListener('click', () => {
      if (voiceSession.isListening) stopVoiceListening(true);
      else startVoiceListening();
    });

    el.smartOrganizeBtn.addEventListener('click', () => {
      stopVoiceListening(false);
      processVoiceCapture({ text: el.voiceTranscriptInput.value });
    });

    el.forceSaveIdeaBtn.addEventListener('click', () => {
      stopVoiceListening(false);
      processVoiceCapture({ text: el.voiceTranscriptInput.value, forceTarget: 'idea' });
    });

    el.forceSaveTodoBtn.addEventListener('click', () => {
      stopVoiceListening(false);
      processVoiceCapture({ text: el.voiceTranscriptInput.value, forceTarget: 'todo' });
    });

    el.voiceTranscriptInput.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        stopVoiceListening(false);
        processVoiceCapture({ text: el.voiceTranscriptInput.value });
      }
    });

    // 跨端同步与 AI 设置弹窗
    el.openSyncModalBtn.addEventListener('click', openSyncModal);
    el.closeSyncModalBtn.addEventListener('click', closeSyncModal);
    el.syncModalBackdrop.addEventListener('click', (e) => {
      if (e.target === el.syncModalBackdrop) closeSyncModal();
    });

    el.ghModeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.ghMode === 'repo' ? 'repo' : 'gist';
        el.ghModeBtns.forEach((b) => b.classList.toggle('active', b === btn));
        el.ghGistRow.classList.toggle('hidden', mode !== 'gist');
        el.ghRepoRow.classList.toggle('hidden', mode !== 'repo');
      });
    });

    el.ghConnectSyncBtn.addEventListener('click', connectAndSyncGitHub);
    el.ghPullNowBtn.addEventListener('click', () => pullFromGitHubCloud(false));
    el.ghPushNowBtn.addEventListener('click', () => pushToGitHubCloud(false));
    el.ghDisconnectBtn.addEventListener('click', disconnectGitHubSync);

    // 切回网页标签页或唤醒手机浏览器时，自动静默从 GitHub 拉取另一台设备的最新修改
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && isGhSyncConfigured()) {
        const now = Date.now();
        if (now - ghSyncRuntime.lastAutoPullAt > 15000) {
          ghSyncRuntime.lastAutoPullAt = now;
          pullFromGitHubCloud(true);
        }
      }
    });

    el.exportJsonBtn.addEventListener('click', exportBackupJson);
    el.importJsonFileInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        mergeImportedData(JSON.parse(await file.text()));
        e.target.value = '';
        closeSyncModal();
        showToast('备份文件无损合并成功！');
      } catch {
        showToast('导入失败：JSON 格式有误');
      }
    });

    el.copySyncCodeBtn.addEventListener('click', copyCrossDeviceSyncCode);
    el.applySyncCodeBtn.addEventListener('click', applyCrossDeviceSyncCode);

    el.saveApiKeyBtn.addEventListener('click', () => {
      const key = el.geminiApiKeyInput.value.trim();
      setSavedGeminiKey(key);
      el.aiStatusBadge.textContent = key ? 'GEMINI 3.5 AI 已启用' : '免费本地模式';
      showToast(key ? '已开启 Gemini 3.5 AI 语音深度转录与拆分！' : '已恢复浏览器免费识别模式');
    });

    el.clearApiKeyBtn.addEventListener('click', () => {
      el.geminiApiKeyInput.value = '';
      setSavedGeminiKey('');
      el.aiStatusBadge.textContent = '免费本地模式';
      showToast('已清除 API Key');
    });

    // 每周复盘大弹窗
    el.openWeeklyModalBtn.addEventListener('click', () => openWeeklyModal());
    el.openWeeklyFromArchiveBtn.addEventListener('click', () => openWeeklyModal());
    el.openWeeklyFromJournalBtn.addEventListener('click', () => openWeeklyModal(getWeekInfo(ui.journalDate).mondayKey));

    el.closeWeeklyModalBtn.addEventListener('click', closeWeeklyModal);
    el.weeklyModalBackdrop.addEventListener('click', (e) => {
      if (e.target === el.weeklyModalBackdrop) closeWeeklyModal();
    });

    el.prevWeekBtn.addEventListener('click', () => {
      ui.modalWeekMondayKey = shiftDateKey(ui.modalWeekMondayKey, -7);
      renderWeeklyModal();
    });
    el.nextWeekBtn.addEventListener('click', () => {
      ui.modalWeekMondayKey = shiftDateKey(ui.modalWeekMondayKey, 7);
      renderWeeklyModal();
    });
    el.currentWeekJumpBtn.addEventListener('click', () => {
      ui.modalWeekMondayKey = getWeekInfo(state.date).mondayKey;
      renderWeeklyModal();
    });

    el.reviewHighlights.addEventListener('input', handleWeeklyReviewInput);
    el.reviewReflections.addEventListener('input', handleWeeklyReviewInput);
    el.reviewNextWeek.addEventListener('input', handleWeeklyReviewInput);
    el.exportWeeklyMdBtn.addEventListener('click', exportWeeklyMarkdown);

    // 全局键盘快捷键
    document.addEventListener('keydown', (e) => {
      const anyOverlayOpen =
        !el.weeklyModalBackdrop.classList.contains('hidden') ||
        !el.voiceModalBackdrop.classList.contains('hidden') ||
        !el.syncModalBackdrop.classList.contains('hidden') ||
        !el.archiveDrawerBackdrop.classList.contains('hidden');

      if (e.key === 'Escape' && anyOverlayOpen) {
        closeVoiceModal();
        closeSyncModal();
        closeWeeklyModal();
        closeArchiveDrawer();
        return;
      }

      if (anyOverlayOpen) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'BUTTON') return;

      if (e.code === 'KeyV' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        openVoiceModal('auto');
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        if (timer.isRunning) pauseTimer();
        else startTimer();
      }
    });
  }

  function applyFocusDuration(mins) {
    state.settings.focusMinutes = mins;
    saveState();
    renderSettingsUI();
    if (timer.mode === 'focus' && !timer.isRunning) {
      resetTimer();
    } else if (timer.mode === 'focus' && timer.isRunning) {
      showToast(`专注时长已设为 ${mins} 分钟，下一轮起生效。`);
    }
  }

  // ========== 初始化 ==========
  function init() {
    const weekInfo = getWeekInfo(state.date);
    el.todayDateLabel.textContent = formatTodayHeaderLabel();
    el.currentWeekBadge.textContent = `W${weekInfo.weekNumber}`;
    el.newTaskEstimate.value = String(state.settings.focusMinutes);
    updateNotifyButtonUI();
    bindEvents();
    saveState({ skipCloudPush: true });
    renderAll();
    updateGhSyncUI();
    startMascotBreathingLoop();

    if (isGhSyncConfigured()) {
      ghSyncRuntime.lastAutoPullAt = Date.now();
      pullFromGitHubCloud(true);
    }

    const pendingCount = state.tasks.filter((t) => !t.completed).length;
    if (pendingCount > 0) {
      speakSoot(`噗噜~ 今天有 ${pendingCount} 件事等着我们！点左边黑键召唤我变身黑化护法吧`);
    } else {
      speakSoot('噗噜~ 欢迎来到黑化煤球事务所！点左边黑键开启专注，我就变身替你护法！');
    }
  }

  init();
})();
