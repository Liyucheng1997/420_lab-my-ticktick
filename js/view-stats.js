'use strict';
/* 统计：完成任务与专注时长的趋势、热力图、时段分布 */

const STAT_RANGES = { 30: '30 天', 84: '12 周', 365: '12 个月', all: '全部' };

const Stats = {
  /** 汇总成 { 日期: 数值 } 和按小时的分布 */
  collect() {
    const done = {}, focus = {}, items = [];
    let first = U.today();
    for (const t of S.tasks) {
      if (t.deleted || t.status !== 2 || !t.completedAt) continue;
      const dt = new Date(t.completedAt), d = U.ymd(dt);
      done[d] = (done[d] || 0) + 1;
      if (d < first) first = d;
      items.push({ d, h: dt.getHours(), title: t.title });
    }
    let focusFirst = U.today();
    const recs = S.pomoRecords.map((r) => {
      const dt = new Date(r.start), d = U.ymd(dt);
      focus[d] = (focus[d] || 0) + r.min;
      if (d < focusFirst) focusFirst = d;
      return { d, h: dt.getHours(), min: r.min };
    });
    return { done, focus, items, recs, first, focusFirst };
  },

  /** 时间范围 → 起始日期与分桶 */
  range(key, c) {
    const today = U.today();
    let from, unit;
    if (key === '30') { from = U.addDays(today, -29); unit = 'day'; }
    else if (key === '84') { from = U.addDays(U.weekStart(today), -77); unit = 'week'; }
    else {
      from = U.addMonths(U.monthStart(today), -11);
      unit = 'month';
      if (key === 'all') from = U.monthStart(c.first < c.focusFirst ? c.first : c.focusFirst);
    }
    const buckets = [];
    for (let a = from; a <= today;) {
      const next = unit === 'day' ? U.addDays(a, 1) : unit === 'week' ? U.addDays(a, 7) : U.addMonths(a, 1);
      buckets.push({ from: a, to: U.addDays(next, -1) });
      a = next;
    }
    buckets.forEach((b) => {
      const y = b.from.slice(0, 4), m = +b.from.slice(5, 7);
      if (unit === 'day') { b.tick = m + '/' + (+b.from.slice(8)); b.label = U.dayLabel(b.from); }
      else if (unit === 'week') { b.tick = m + '/' + (+b.from.slice(8)); b.label = U.md(b.from) + ' – ' + U.md(b.to); }
      else { b.tick = m === 1 ? y + '年' : m + '月'; b.label = y + '年' + m + '月'; }
      if (b.to > today) b.label += '（截至今天）';
    });
    return { from, buckets, days: U.diff(today, from) + 1 };
  },

  sum(map, from, to) {
    let n = 0;
    for (const d in map) if (d >= from && d <= to) n += map[d];
    return n;
  },
};

const fmtN = (n) => Math.round(n).toLocaleString('en-US');
const fmtH = (min) => (min / 60).toLocaleString('en-US', { maximumFractionDigits: 1 });

/** 单序列柱状图。bars: [{ v, tick, tip }]；every：每几根标一个横轴刻度 */
function barChart(bars, every, label) {
  const max = Math.max(...bars.map((b) => b.v));
  if (!max) return '<div class="ch-none muted">这段时间没有数据</div>';
  const raw = max / 3, mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 5, 10].map((k) => k * mag).find((s) => s >= raw);
  const top = Math.ceil(max / step) * step;
  let grid = '';
  for (let v = 0; v <= top + step / 2; v += step) grid += '<i style="bottom:' + v / top * 100 + '%"><em>' + (+v.toFixed(2)).toLocaleString('en-US') + '</em></i>';
  return '<div class="ch" role="img" aria-label="' + U.esc(label) + '"><div class="ch-plot">' + grid +
    '<div class="ch-bars">' + bars.map((b) => '<div class="ch-slot" data-tip="' + U.esc(b.tip) + '"><b style="height:' + b.v / top * 100 + '%"></b></div>').join('') + '</div></div>' +
    '<div class="ch-x">' + bars.map((b, i) => '<span>' + (i % every === 0 ? '<em>' + b.tick + '</em>' : '') + '</span>').join('') + '</div></div>';
}

function heatmap(map, fmt) {
  const today = U.today();
  const start = U.addDays(U.weekStart(today), -52 * 7);
  const vals = Object.keys(map).filter((d) => d >= start && map[d] > 0).map((d) => map[d]).sort((a, b) => a - b);
  const q = [0.25, 0.5, 0.75].map((p) => vals[Math.floor(vals.length * p)]);
  let cells = '', months = '', last = '';
  for (let w = 0; w < 53; w++) {
    const ws = U.addDays(start, w * 7);
    const m = ws.slice(0, 7);
    months += '<span>' + (m !== last && +ws.slice(8) <= 7 ? '<em>' + (+ws.slice(5, 7)) + '月</em>' : '') + '</span>';
    last = m;
    for (let i = 0; i < 7; i++) {
      const d = U.addDays(ws, i), v = map[d] || 0;
      if (d > today) { cells += '<i class="none"></i>'; continue; }
      cells += '<i class="l' + (v ? 1 + q.filter((x) => v > x).length : 0) + '" data-tip="' + U.dayLabel(d) + '：' + fmt(v) + '"></i>';
    }
  }
  const wd = Array.from({ length: 7 }, (_, i) => '<span>' + (i % 2 ? '' : U.WD[(S.settings.weekStart + i) % 7]) + '</span>').join('');
  return '<div class="hm-scroll"><div class="hm"><div class="hm-m">' + months + '</div><div class="hm-wd">' + wd + '</div><div class="hm-g">' + cells + '</div></div></div>' +
    '<div class="hm-lg muted">少<i class="l0"></i><i class="l1"></i><i class="l2"></i><i class="l3"></i><i class="l4"></i>多</div>';
}

const StatsView = {
  render(root) {
    if (!root.querySelector('.st-wrap')) {
      root.innerHTML = '<section class="st-wrap"><div class="lp-head bare"><h1>统计</h1><div class="sp"></div><div class="seg">' +
        Object.keys(STAT_RANGES).sort((a, b) => (a === 'all') - (b === 'all') || a - b).map((k) => '<button data-act="stat-range" data-k="' + k + '">' + STAT_RANGES[k] + '</button>').join('') +
        '</div></div><div class="st-body"></div></section>';
      StatsView.bindTip(root);
    }
    const key = STAT_RANGES[S.ui.statRange] ? S.ui.statRange : '30';
    $$('.seg button', root.querySelector('.lp-head')).forEach((b) => b.classList.toggle('active', b.dataset.k === key));

    const today = U.today();
    const c = Stats.collect();
    const r = Stats.range(key, c);
    const items = c.items.filter((x) => x.d >= r.from), recs = c.recs.filter((x) => x.d >= r.from);
    const nDone = Stats.sum(c.done, r.from, today), nFocus = Stats.sum(c.focus, r.from, today);

    // 和上一段同样长的时间比较；没有完整的上一段数据就不比
    const pf = U.addDays(r.from, -r.days), pt = U.addDays(r.from, -1);
    const delta = (cur, map, first) => {
      const prev = key === 'all' || first > pf ? 0 : Stats.sum(map, pf, pt);
      if (!prev) return '';
      const p = Math.round((cur - prev) / prev * 100);
      return '<small>比前 ' + r.days + ' 天' + (p === 0 ? '持平' : (p > 0 ? '多 ' : '少 ') + Math.abs(p) + '%') + '</small>';
    };
    const tile = (label, val, unit, sub) => '<div class="pane st-tile"><span>' + label + '</span><b>' + val + '<i>' + unit + '</i></b>' + (sub || '') + '</div>';
    const spanOf = (first) => Math.max(1, U.diff(today, first > r.from ? first : r.from) + 1);

    const hours = Array.from({ length: 24 }, () => ({ n: 0, min: 0 }));
    items.forEach((x) => { hours[x.h].n++; });
    recs.forEach((x) => { hours[x.h].min += x.min; });
    const hourBars = (f, fmt) => barChart(hours.map((x, i) => ({ v: f(x), tick: i + '时', tip: i + ':00 – ' + (i + 1) + ':00：' + fmt(x) })), 6, '按小时分布');

    const count = {};
    items.forEach((x) => { if (x.title) count[x.title] = (count[x.title] || 0) + 1; });
    const top = Object.entries(count).filter((x) => x[1] > 1).sort((a, b) => b[1] - a[1]).slice(0, 8);

    const every = Math.ceil(r.buckets.length / 8);
    const rows = r.buckets.map((b) => ({ b, n: Stats.sum(c.done, b.from, b.to), min: Stats.sum(c.focus, b.from, b.to) }));
    const card = (cls, title, body, extra) => '<div class="pane st-card ' + cls + '"><div class="st-h"><div class="card-title">' + title + '</div>' + (extra || '') + '</div>' + body + '</div>';
    const metric = S.ui.heatMetric;
    const body = root.querySelector('.st-body');
    const open = !!body.querySelector('details[open]');
    body.innerHTML =
      '<div class="st-tiles">' +
      tile('完成任务', fmtN(nDone), '个', delta(nDone, c.done, c.first)) +
      tile('平均每天完成', (nDone / spanOf(c.first)).toFixed(1), '个') +
      tile('专注时长', fmtH(nFocus), '小时', delta(nFocus, c.focus, c.focusFirst)) +
      tile('专注次数', fmtN(recs.length), '次') + '</div>' +
      card('wide', '过去一年', metric === 'focus' ? heatmap(c.focus, (v) => (v ? U.dur(v) : '没有专注')) : heatmap(c.done, (v) => (v ? '完成 ' + v + ' 个' : '没有完成任务')),
        '<div class="seg"><button class="' + (metric !== 'focus' ? 'active' : '') + '" data-act="heat-metric" data-k="tasks">任务</button><button class="' + (metric === 'focus' ? 'active' : '') + '" data-act="heat-metric" data-k="focus">专注</button></div>') +
      card('', '完成任务数', barChart(rows.map((x) => ({ v: x.n, tick: x.b.tick, tip: x.b.label + '：' + fmtN(x.n) + ' 个' })), every, '完成任务数')) +
      card('', '专注时长（小时）', barChart(rows.map((x) => ({ v: x.min / 60, tick: x.b.tick, tip: x.b.label + '：' + U.dur(x.min) })), every, '专注时长')) +
      card('', '几点完成任务', hourBars((x) => x.n, (x) => x.n + ' 个')) +
      card('', '几点开始专注（小时）', hourBars((x) => x.min / 60, (x) => U.dur(x.min))) +
      card('wide', '完成次数最多', top.length
        ? '<div class="hb-bars">' + top.map(([name, n]) => '<div class="hbr" title="' + U.esc(name) + '"><span>' + U.esc(name) + '</span><div><b style="width:' + n / top[0][1] * 100 + '%"></b><em>' + n + '</em></div></div>').join('') + '</div>'
        : '<div class="ch-none muted">这段时间没有重复完成的任务</div>') +
      '<details class="pane st-card wide st-table"' + (open ? ' open' : '') + '><summary>查看明细数据</summary><table><thead><tr><th>时间</th><th>完成任务</th><th>专注时长</th></tr></thead><tbody>' +
      rows.slice().reverse().map((x) => '<tr><td>' + x.b.label + '</td><td>' + fmtN(x.n) + '</td><td>' + U.dur(x.min) + '</td></tr>').join('') + '</tbody></table></details>';
    const hs = body.querySelector('.hm-scroll');
    hs.scrollLeft = hs.scrollWidth;
  },

  bindTip(root) {
    const tip = h('<div class="ch-tip" hidden></div>');
    root.appendChild(tip);
    root.addEventListener('pointerover', (e) => {
      const el = e.target.closest('[data-tip]');
      tip.hidden = !el;
      if (!el) return;
      tip.textContent = el.dataset.tip;
      const r = (el.querySelector('b') || el).getBoundingClientRect();
      tip.style.left = Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, r.left + r.width / 2 - tip.offsetWidth / 2)) + 'px';
      tip.style.top = Math.max(8, r.top - tip.offsetHeight - 8) + 'px';
    });
    root.addEventListener('pointerleave', () => { tip.hidden = true; });
    root.querySelector('.st-body').addEventListener('scroll', () => { tip.hidden = true; }, { passive: true });
  },
};

A['stat-range'] = (el) => { S.ui.statRange = el.dataset.k; App.refresh(); };
A['heat-metric'] = (el) => { S.ui.heatMetric = el.dataset.k; App.refresh(); };
