'use strict';
/* 从滴答清单导入：合并 tools/export_ticktick.py 导出的数据，可以反复执行 */

/** 去掉没动过的示例数据，返回后 S 里只剩用户自己的内容 */
function dropSamples() {
  const seed = seedData();
  const titles = new Set(seed.tasks.map((t) => t.title));
  S.tasks = S.tasks.filter((t) => !(titles.has(t.title) && t.createdAt === t.modifiedAt && T.isOpen(t) && !t.deleted));
  const names = new Set(seed.habits.map((x) => x.name));
  S.habits = S.habits.filter((x) => !(names.has(x.name) && Object.keys(x.records).every((d) => d <= U.ymd(new Date(x.createdAt)))));
  const usedLists = new Set(S.tasks.map((t) => t.listId));
  S.lists = S.lists.filter((l) => l.id === 'inbox' || usedLists.has(l.id) || !seed.lists.some((x) => x.id === l.id && x.name === l.name));
  const usedTags = new Set([].concat(...S.tasks.map((t) => t.tags)));
  S.tags = S.tags.filter((g) => usedTags.has(g.name) || !seed.tags.some((x) => x.name === g.name));
}

/** 按 id 合并：同一个任务以最后修改的一方为准，网页里新建的内容不受影响 */
function mergeTickTick(d) {
  const first = !S.meta.ticktickAt;
  if (first) dropSamples();
  const n = { added: 0, updated: 0, kept: 0, habits: 0, records: 0 };

  const lists = new Set(S.lists.map((l) => l.id));
  d.lists.forEach((l) => { if (!lists.has(l.id)) S.lists.push(l); });

  const at = new Map(S.tasks.map((t, i) => [t.id, i]));
  d.tasks.forEach((raw) => {
    const i = at.get(raw.id);
    if (i === undefined) {
      if (!first && raw.deleted) return; // 网页里可能已清空过垃圾桶，不再放回来
      S.tasks.push(makeTask(raw));
      n.added++;
      return;
    }
    const cur = S.tasks[i];
    if (raw.modifiedAt > cur.modifiedAt) {
      S.tasks[i] = makeTask(Object.assign({}, raw, { pomos: Math.max(raw.pomos, cur.pomos), focusMin: Math.max(raw.focusMin, cur.focusMin) }));
      n.updated++;
    } else if (raw.modifiedAt < cur.modifiedAt) n.kept++;
  });

  d.habits.forEach((hb) => {
    const cur = H.get(hb.id);
    if (!cur) { S.habits.push(hb); n.habits++; return; }
    cur.records = Object.assign({}, hb.records, cur.records);
    cur.notes = Object.assign({}, hb.notes, cur.notes);
  });

  const recs = new Set(S.pomoRecords.map((r) => r.id));
  d.pomoRecords.forEach((r) => { if (!recs.has(r.id)) { S.pomoRecords.push(r); n.records++; } });

  S.meta.ticktickAt = d.exportedAt;
  Store.normalize();
  return n;
}

/** 导入后的收尾：保存、重画、提示 */
async function finishImport(msg) {
  const ok = await Store.flush();
  App.applyTheme();
  $('#view').dataset.view = '';
  App.render();
  if (ok) toast(msg, 'success');
}

async function importTickTick(d) {
  const n = mergeTickTick(d);
  S.ui.view = 'tasks';
  S.ui.list = 'today';
  S.ui.sel = null;
  const parts = [n.added && '新增 ' + n.added + ' 个任务', n.updated && '更新 ' + n.updated + ' 个', n.records && n.records + ' 条专注记录'].filter(Boolean);
  await finishImport(parts.length ? '导入完成：' + parts.join('，') : '已经是最新的，没有新内容');
}

/* ---------- 本地打开时，自动发现 data/ 里新导出的数据 ---------- */
const LocalImport = {
  script(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = reject;
      document.head.appendChild(s);
    });
  },
  async check() {
    if (location.protocol !== 'file:' && !['localhost', '127.0.0.1'].includes(location.hostname)) return;
    try { await LocalImport.script('data/local-info.js?' + Date.now()); } catch (e) { return; } // 没有导出过
    const info = window.LOCAL_IMPORT_INFO;
    if (!info || info.exportedAt <= Math.max(S.meta.ticktickAt || 0, S.meta.ticktickSkip || 0)) return;
    const when = new Date(info.exportedAt);
    const ok = await Modal.confirm({
      title: '发现滴答清单的数据',
      msg: U.friendly(U.ymd(when)) + ' ' + U.hm(when) + ' 导出：' + info.tasks + ' 个任务、' + info.pomoRecords + ' 条专注记录、' + info.habits + ' 个习惯。会合并进来，你在网页里新建的内容会保留。',
      ok: '导入', icon: 'download',
    });
    if (!ok) { S.meta.ticktickSkip = info.exportedAt; Store.save(); return; }
    try {
      await LocalImport.script('data/local-import.js?' + info.exportedAt);
      await importTickTick(window.LOCAL_IMPORT);
    } catch (e) {
      toast('导入失败：' + ((e && e.message) || '读取不到 data/local-import.js'), 'error');
    }
    window.LOCAL_IMPORT = null;
  },
};
