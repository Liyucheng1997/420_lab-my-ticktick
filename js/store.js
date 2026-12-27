'use strict';
/* 数据层：内存里的 S 是唯一数据源，改动后增量写入 IndexedDB（只写变化的部分） */

const DB_KEY = 'mytick.data.v1'; // 旧版 localStorage 数据；IndexedDB 不可用时仍用它
const JOURNAL_KEY = 'mytick.journal'; // 关页面时还没写完的改动
const PING_KEY = 'mytick.ping'; // 通知其他标签页刷新
let S = null;

const PRI_LIST = [5, 3, 1, 0];
const PRI = {
  5: { name: '高优先级', short: '高' },
  3: { name: '中优先级', short: '中' },
  1: { name: '低优先级', short: '低' },
  0: { name: '无优先级', short: '无' },
};
const LIST_COLORS = [null, '#0071e3', '#248a3d', '#c93400', '#d70015', '#8e8e93'];
const REPEAT_NAMES = { daily: '每天', weekday: '每个工作日', weekly: '每周', monthly: '每月', yearly: '每年' };
const REMIND_NAMES = { 0: '准时', 5: '提前 5 分钟', 30: '提前 30 分钟', 60: '提前 1 小时', 1440: '提前 1 天' };

const DEFAULT_SETTINGS = {
  theme: 'light', weekStart: 1,
  pomoLen: 25, shortBreak: 5, longBreak: 15, longEvery: 4, autoBreak: true,
  showCompleted: true, calShowDone: true, sound: true,
};
const DEFAULT_UI = {
  view: 'tasks', list: 'today', sel: null, sort: {}, collapsed: {}, sbCollapsed: {},
  calMode: 'month', calDate: null, habitSel: null, statRange: '30', heatMetric: 'tasks',
};
const DEFAULT_POMO = { mode: 'pomo', phase: 'idle', running: false, startAt: 0, elapsed: 0, duration: 0, taskId: null, cycle: 0, sessionStart: 0 };

function makeTask(p) {
  const now = Date.now();
  return Object.assign({
    id: U.uid(), title: '', content: '', listId: 'inbox', priority: 0,
    dueDate: null, dueTime: null, endTime: null, reminder: null, repeat: null, repeatDay: null,
    tags: [], items: [], status: 0, // 0 未完成，2 已完成，-1 已放弃
    completedAt: null,
    createdAt: now, modifiedAt: now, order: 0,
    deleted: false, deletedAt: null, pomos: 0, focusMin: 0, remindedKey: null,
  }, p);
}

function seedData() {
  const t = U.today();
  const d = (n) => U.addDays(t, n);
  const s = {
    version: 1,
    lists: [
      { id: 'inbox', name: '收集箱', color: null },
      { id: 'l_work', name: '工作', color: '#0071e3' },
      { id: 'l_life', name: '个人生活', color: '#248a3d' },
      { id: 'l_shop', name: '购物清单', color: '#c93400' },
    ],
    tags: [{ name: '重要' }, { name: '学习' }],
    tasks: [],
    habits: [],
    pomoRecords: [],
    settings: Object.assign({}, DEFAULT_SETTINGS),
    ui: Object.assign({}, DEFAULT_UI),
    pomo: Object.assign({}, DEFAULT_POMO),
  };
  let order = 0;
  const add = (p) => s.tasks.push(makeTask(Object.assign({ order: order++ }, p)));
  add({
    title: '欢迎使用「我的滴答清单」', dueDate: t, listId: 'inbox',
    content: '这是一个完全运行在浏览器里的待办清单，数据保存在本机。\n\n左侧图标栏可以切换：任务、日历、四象限、番茄专注、习惯打卡。',
    items: [
      { id: U.uid(), title: '点开一个任务，看看右侧的详情面板', done: true },
      { id: U.uid(), title: '试着给任务加子任务、标签和描述', done: false },
      { id: U.uid(), title: '右键任务可以快速改日期、优先级', done: false },
    ],
  });
  add({ title: '在上方输入框试试：明天下午3点 开会 #重要 !高', dueDate: t, listId: 'inbox', priority: 3 });
  add({ title: '把任务拖到左侧清单即可移动，拖到日历上即可改日期', dueDate: t, listId: 'inbox' });
  add({ title: '整理本周周报', dueDate: t, dueTime: '17:00', reminder: 0, listId: 'l_work', priority: 5, tags: ['重要'] });
  add({ title: '准备下周例会材料', dueDate: d(2), listId: 'l_work', priority: 3 });
  add({ title: '回复客户邮件', dueDate: d(-1), listId: 'l_work', priority: 1 });
  add({ title: '读完《原则》第三章', dueDate: d(1), listId: 'l_life', tags: ['学习'] });
  add({ title: '每天喝 8 杯水', dueDate: t, repeat: 'daily', listId: 'l_life' });
  add({ title: '去健身房', dueDate: d(1), dueTime: '19:30', listId: 'l_life' });
  add({ title: '牛奶', listId: 'l_shop' });
  add({ title: '鸡蛋', listId: 'l_shop' });
  add({ title: '全麦面包', listId: 'l_shop' });

  const rec = {};
  for (let i = 1; i <= 5; i++) rec[d(-i)] = 1;
  s.habits = [
    { id: U.uid(), name: '早起', emoji: '☀️', freq: 'daily', days: [], goal: 1, records: Object.assign({}, rec), createdAt: Date.now() },
    { id: U.uid(), name: '阅读 30 分钟', emoji: '📚', freq: 'daily', days: [], goal: 1, records: { [d(-1)]: 1, [d(-2)]: 1 }, createdAt: Date.now() },
    { id: U.uid(), name: '运动', emoji: '🏃', freq: 'weekly', days: [1, 3, 5], goal: 1, records: {}, createdAt: Date.now() },
    { id: U.uid(), name: '喝水', emoji: '💧', freq: 'daily', days: [], goal: 8, records: { [t]: 3 }, createdAt: Date.now() },
  ];
  return s;
}

const Store = {
  _timer: null,
  _saved: { tasks: new Map(), kv: {} }, // 已写入数据库的内容（JSON），用来找出变化
  _inflight: [],
  _ls: false,

  async load() {
    let d = null;
    try {
      await IDB.open();
      d = await IDB.read();
      if (d) Store.markSaved(d);
    } catch (e) {
      console.warn('IndexedDB 不可用，改用 localStorage', e);
      Store._ls = true;
    }
    const legacy = d ? null : Store.readLegacy();
    d = d || legacy;
    if (d) Store.applyJournal(d);
    S = d || seedData();
    Store.normalize();
    if (await Store.flush() && !Store._ls) {
      localStorage.removeItem(JOURNAL_KEY);
      if (legacy) localStorage.removeItem(DB_KEY); // 已完整写入 IndexedDB
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    }
  },
  readLegacy() {
    try {
      const d = JSON.parse(localStorage.getItem(DB_KEY) || 'null');
      return d && Array.isArray(d.tasks) ? d : null;
    } catch (e) { return null; }
  },
  normalize() {
    S.settings = Object.assign({}, DEFAULT_SETTINGS, S.settings);
    S.ui = Object.assign({}, DEFAULT_UI, S.ui);
    S.pomo = Object.assign({}, DEFAULT_POMO, S.pomo);
    S.lists = S.lists || [];
    if (!S.lists.find((l) => l.id === 'inbox')) S.lists.unshift({ id: 'inbox', name: '收集箱', color: null });
    S.tags = S.tags || [];
    S.habits = S.habits || [];
    S.pomoRecords = S.pomoRecords || [];
    S.meta = S.meta || {};
    S.tasks = S.tasks.map((t) => makeTask(t));
    const ids = new Set(S.lists.map((l) => l.id));
    S.tasks.forEach((t) => {
      if (!ids.has(t.listId)) t.listId = 'inbox';
      t.tags.forEach(Tags.ensure);
    });
    if (S.ui.sel && !T.get(S.ui.sel)) S.ui.sel = null;
  },
  save() {
    clearTimeout(Store._timer);
    Store._timer = setTimeout(Store.flush, 250);
  },

  markSaved(d) {
    Store._saved = { tasks: new Map(d.tasks.map((t) => [t.id, JSON.stringify(t)])), kv: {} };
    KV_KEYS.forEach((k) => { Store._saved.kv[k] = JSON.stringify(d[k]); });
  },
  /** 和上次保存的内容比较，返回变化的部分；没有变化时返回 null */
  collect() {
    const old = Store._saved;
    const c = { puts: [], dels: [], kv: {}, json: new Map(), kvJson: {} };
    const ids = new Set();
    for (const t of S.tasks) {
      ids.add(t.id);
      const j = JSON.stringify(t);
      if (old.tasks.get(t.id) !== j) { c.puts.push(t); c.json.set(t.id, j); }
    }
    for (const id of old.tasks.keys()) if (!ids.has(id)) c.dels.push(id);
    for (const k of KV_KEYS) {
      const j = JSON.stringify(S[k]);
      if (old.kv[k] !== j) { c.kv[k] = S[k]; c.kvJson[k] = j; }
    }
    return c.puts.length || c.dels.length || Object.keys(c.kv).length ? c : null;
  },
  /** 立即写入；返回是否成功 */
  async flush() {
    clearTimeout(Store._timer);
    Store._timer = null;
    if (!S) return false;
    if (Store._ls) {
      try {
        localStorage.setItem(DB_KEY, JSON.stringify(S));
        return true;
      } catch (e) {
        toast('保存失败：浏览器存储空间不足', 'error');
        return false;
      }
    }
    const c = Store.collect();
    if (!c) return true;
    c.json.forEach((j, id) => Store._saved.tasks.set(id, j));
    c.dels.forEach((id) => Store._saved.tasks.delete(id));
    Object.assign(Store._saved.kv, c.kvJson);
    Store._inflight.push(c);
    try {
      await IDB.write(c);
      Store._inflight = Store._inflight.filter((x) => x !== c);
      // 只切换界面状态时不用打扰其他标签页
      if (c.puts.length || c.dels.length || Object.keys(c.kv).some((k) => k !== 'ui')) localStorage.setItem(PING_KEY, U.uid());
      return true;
    } catch (e) {
      Store._inflight = Store._inflight.filter((x) => x !== c);
      Store._saved = { tasks: new Map(), kv: {} }; // 下次保存时全部重写
      toast('保存失败：' + ((e && e.message) || '无法写入浏览器数据库'), 'error');
      return false;
    }
  },

  /** 关页面时 IndexedDB 来不及写完，把未落盘的改动同步记到 localStorage，下次打开时补上 */
  journal() {
    if (!S || Store._ls || (!Store._timer && !Store._inflight.length)) return;
    const c = Store.collect();
    const list = Store._inflight.concat(c || []).map((x) => ({ puts: x.puts, dels: x.dels, kv: x.kv }));
    if (!list.length) return;
    try { localStorage.setItem(JOURNAL_KEY, JSON.stringify(list)); } catch (e) { /* 改动太大放不下，只能依赖 IndexedDB */ }
    Store.flush().then((ok) => { if (ok) localStorage.removeItem(JOURNAL_KEY); });
  },
  applyJournal(d) {
    let list = null;
    try { list = JSON.parse(localStorage.getItem(JOURNAL_KEY) || 'null'); } catch (e) { /* 忽略 */ }
    if (!Array.isArray(list)) return;
    const map = new Map(d.tasks.map((t) => [t.id, t]));
    list.forEach((c) => {
      c.puts.forEach((t) => {
        const cur = map.get(t.id);
        if (!cur || cur.modifiedAt <= t.modifiedAt) map.set(t.id, t);
      });
      c.dels.forEach((id) => map.delete(id));
      Object.assign(d, c.kv);
    });
    d.tasks = Array.from(map.values());
  },

  /** 其他标签页改了数据：重新读取，保留本页的界面状态 */
  async reload() {
    if (Store._ls) {
      const d = Store.readLegacy();
      if (d) { S = Object.assign(d, { ui: S.ui }); Store.normalize(); }
      return;
    }
    if (Store._timer) await Store.flush();
    const d = await IDB.read();
    if (!d) return;
    const ui = S.ui;
    Store.markSaved(d);
    S = d;
    S.ui = ui;
    Store.normalize();
  },
};

/* ---------- 任务 ---------- */
const T = {
  get: (id) => S.tasks.find((t) => t.id === id),
  live: () => S.tasks.filter((t) => !t.deleted),
  minOrder() {
    let m = 0;
    for (const t of S.tasks) if (t.order < m) m = t.order;
    return m;
  },
  add(p) {
    const t = makeTask(Object.assign({ order: T.minOrder() - 1 }, p));
    S.tasks.push(t);
    t.tags.forEach(Tags.ensure);
    return t;
  },
  isOpen: (t) => t.status === 0,
  update(id, patch) {
    const t = T.get(id);
    if (!t) return null;
    // 只改开始时间时，结束时间跟着平移，保持时长不变
    if (patch.dueTime && t.dueTime && t.endTime && !('endTime' in patch)) {
      const end = U.mins(patch.dueTime) + U.mins(t.endTime) - U.mins(t.dueTime);
      patch = Object.assign({ endTime: U.fromMins(Math.min(end, 1439)) }, patch);
    }
    if ('dueDate' in patch || 'repeat' in patch) t.repeatDay = null;
    Object.assign(t, patch);
    t.modifiedAt = Date.now();
    if ('dueDate' in patch || 'dueTime' in patch || 'reminder' in patch) t.remindedKey = null;
    if (!t.dueDate) { t.dueTime = null; t.repeat = null; }
    if (!t.dueTime || (t.endTime && t.endTime <= t.dueTime)) t.endTime = null;
    if (patch.tags) patch.tags.forEach(Tags.ensure);
    return t;
  },
  /** 结束任务：status 2 = 完成，-1 = 放弃，0 = 重新打开。
   *  重复任务会留下一条记录，并把原任务顺延到下一次 */
  close(id, status) {
    const t = T.get(id);
    if (!t) return null;
    if (status && T.isOpen(t) && t.repeat && t.dueDate) {
      const copy = makeTask(Object.assign(JSON.parse(JSON.stringify(t)), {
        id: U.uid(), status, completedAt: Date.now(), repeat: null, repeatFrom: t.id,
      }));
      S.tasks.push(copy);
      const day = t.repeatDay || +t.dueDate.slice(8);
      let next = nextRepeat(t.dueDate, t.repeat, day);
      const today = U.today();
      while (next < today) next = nextRepeat(next, t.repeat, day);
      t.dueDate = next;
      t.repeatDay = day;
      t.items.forEach((i) => { i.done = false; });
      t.remindedKey = null;
      t.modifiedAt = Date.now();
      return { repeated: true, next, copyId: copy.id };
    }
    t.status = status;
    t.completedAt = status ? Date.now() : null;
    t.modifiedAt = Date.now();
    return { repeated: false };
  },
  remove(id) {
    const t = T.get(id);
    if (t) { t.deleted = true; t.deletedAt = t.modifiedAt = Date.now(); }
    if (S.ui.sel === id) S.ui.sel = null;
  },
  restore(id) {
    const t = T.get(id);
    if (!t) return;
    t.deleted = false;
    t.deletedAt = null;
    t.modifiedAt = Date.now();
    if (!S.lists.find((l) => l.id === t.listId)) t.listId = 'inbox';
  },
  purge(id) {
    S.tasks = S.tasks.filter((t) => t.id !== id);
    if (S.ui.sel === id) S.ui.sel = null;
  },
  duplicate(id) {
    const t = T.get(id);
    if (!t) return null;
    const c = JSON.parse(JSON.stringify(t));
    c.id = U.uid();
    c.items.forEach((i) => { i.id = U.uid(); });
    c.createdAt = c.modifiedAt = Date.now();
    c.order = t.order - 0.5;
    c.pomos = 0; c.focusMin = 0; c.remindedKey = null;
    S.tasks.push(makeTask(c));
    return c;
  },
  listOf(t) {
    return S.lists.find((l) => l.id === t.listId) || S.lists[0];
  },
};

/** day：每月 / 每年重复的原定日期。31 号的任务到 2 月落在 28 号，3 月要回到 31 号 */
function nextRepeat(date, rep, day) {
  switch (rep) {
    case 'daily': return U.addDays(date, 1);
    case 'weekday': {
      let d = U.addDays(date, 1);
      while (U.dow(d) === 0 || U.dow(d) === 6) d = U.addDays(d, 1);
      return d;
    }
    case 'weekly': return U.addDays(date, 7);
    case 'monthly': return onDay(U.addMonths(date, 1), day);
    case 'yearly': return onDay(U.addMonths(date, 12), day);
  }
  return U.addDays(date, 1);
}
function onDay(date, day) {
  if (!day) return date;
  const [y, m] = date.split('-').map(Number);
  return date.slice(0, 8) + U.pad(Math.min(day, new Date(y, m, 0).getDate()));
}

/* ---------- 清单 ---------- */
const L = {
  get: (id) => S.lists.find((l) => l.id === id),
  user: () => S.lists.filter((l) => l.id !== 'inbox'),
  add(name, color) {
    const l = { id: 'l_' + U.uid(), name, color: color || null };
    S.lists.push(l);
    return l;
  },
  remove(id) {
    if (id === 'inbox') return;
    S.tasks.forEach((t) => {
      if (t.listId === id) {
        t.listId = 'inbox';
        if (!t.deleted) { t.deleted = true; t.deletedAt = Date.now(); }
        t.modifiedAt = Date.now();
      }
    });
    S.lists = S.lists.filter((l) => l.id !== id);
  },
};

/* ---------- 标签 ---------- */
const Tags = {
  all: () => S.tags,
  ensure(name) {
    if (name && !S.tags.find((t) => t.name === name)) S.tags.push({ name });
  },
  rename(old, nw) {
    nw = nw.trim().replace(/^#/, '');
    if (!nw || old === nw) return;
    S.tasks.forEach((t) => {
      t.tags = Array.from(new Set(t.tags.map((g) => (g === old ? nw : g))));
    });
    S.tags = S.tags.filter((g) => g.name !== old);
    Tags.ensure(nw);
    if (S.ui.list === 'tag:' + old) S.ui.list = 'tag:' + nw;
  },
  remove(name) {
    S.tasks.forEach((t) => { t.tags = t.tags.filter((g) => g !== name); });
    S.tags = S.tags.filter((g) => g.name !== name);
    if (S.ui.list === 'tag:' + name) S.ui.list = 'today';
  },
};

/* ---------- 撤销 ---------- */
const Undo = {
  /** 记下这几个任务的现状，之后只还原它们，不影响期间的其他修改 */
  take(ids) {
    return { before: ids.map((id) => JSON.parse(JSON.stringify(T.get(id)))), added: [] };
  },
  restore(u) {
    const old = new Map(u.before.map((t) => [t.id, t]));
    const drop = new Set(u.added);
    S.tasks = S.tasks.filter((t) => !drop.has(t.id)).map((t) => (old.has(t.id) ? Object.assign(old.get(t.id), { modifiedAt: Date.now() }) : t));
    App.refresh();
  },
};

/* ---------- 习惯 ---------- */
const H = {
  get: (id) => S.habits.find((h) => h.id === id),
  isDue(h, date) {
    return h.freq !== 'weekly' || (h.days || []).includes(U.dow(date));
  },
  count: (h, date) => h.records[date] || 0,
  done: (h, date) => (h.records[date] || 0) >= (h.goal || 1),
  tap(h, date) {
    const c = H.count(h, date), g = h.goal || 1;
    if (c >= g) delete h.records[date];
    else h.records[date] = c + 1;
  },
  firstDay(h) {
    const keys = Object.keys(h.records).sort();
    const created = U.ymd(new Date(h.createdAt || Date.now()));
    return keys.length && keys[0] < created ? keys[0] : created;
  },
  streak(h) {
    let d = U.today();
    if (!H.done(h, d)) d = U.addDays(d, -1);
    const first = H.firstDay(h);
    let n = 0;
    while (d >= first) {
      if (H.isDue(h, d)) {
        if (H.done(h, d)) n++;
        else break;
      }
      d = U.addDays(d, -1);
    }
    return n;
  },
  longest(h) {
    let d = H.firstDay(h);
    const end = U.today();
    let best = 0, cur = 0;
    while (d <= end) {
      if (H.isDue(h, d)) {
        if (H.done(h, d)) { cur++; best = Math.max(best, cur); } else if (d !== end) cur = 0;
      }
      d = U.addDays(d, 1);
    }
    return best;
  },
  total(h) {
    return Object.keys(h.records).filter((k) => H.done(h, k)).length;
  },
};
