# -*- coding: utf-8 -*-
"""把本机滴答清单（Windows 桌面版）的数据导出成「我的滴答清单」能导入的格式。

只读打开滴答清单的数据库，不会修改它，滴答清单开着也可以运行。
滴答清单本机不一定存有较早的已完成任务（按需从云端加载）；如果「文档」里有 滴答清单备份_* 文件夹，
会从里面的 .db 补回更早的完成记录。
用法：python tools/export_ticktick.py [TickTick.db 的路径]
输出（都在 data/ 里，已被 .gitignore 忽略，不会上传）：
  data/ticktick.json      可在「设置 → 导入」里选择，手机、在线版也能用
  data/local-*.js         双击 index.html 或用 localhost 打开时，页面会自动发现并询问是否导入
"""
import json
import os
import re
import sqlite3
import sys
import time
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'data'
REMINDERS = [0, 5, 30, 60, 1440]
WORKDAYS = {'MO', 'TU', 'WE', 'TH', 'FR'}
BYDAY = {'SU': 0, 'MO': 1, 'TU': 2, 'WE': 3, 'TH': 4, 'FR': 5, 'SA': 6}
HABIT_EMOJI = {
    'smoking': '🚭', 'read': '📚', 'water': '💧', 'drink': '💧', 'early': '☀️', 'wake': '☀️', 'sleep': '😴',
    'run': '🏃', 'exercise': '💪', 'sport': '💪', 'meditat': '🧘', 'yoga': '🧘', 'fruit': '🍎', 'breakfast': '🥗',
    'teeth': '🦷', 'write': '✍️', 'journal': '📝', 'walk': '🚶', 'medicine': '💊', 'clean': '🧹', 'money': '💰',
}


def dt(s):
    """滴答清单把时间按本机时区存成文本；0001 / 2001 年表示“没有”"""
    if not s:
        return None
    try:
        d = datetime.strptime(str(s)[:19], '%Y-%m-%d %H:%M:%S')
    except ValueError:
        return None
    return d if d.year > 2001 else None


def ms(s):
    d = dt(s)
    return int(d.timestamp() * 1000) if d else None


def loads(s, default):
    try:
        v = json.loads(s) if s else default
    except ValueError:
        return default
    return default if v is None else v


def repeat_of(flag):
    """RRULE → 应用支持的重复类型；不支持的规则返回 None"""
    if not flag:
        return None
    r = dict(p.split('=', 1) for p in flag.replace('RRULE:', '').split(';') if '=' in p)
    if r.get('INTERVAL', '1') != '1':
        return None
    days = {d for d in r.get('BYDAY', '').split(',') if d}
    freq = r.get('FREQ')
    if freq == 'DAILY':
        return 'daily'
    if freq == 'WEEKLY':
        if days == WORKDAYS:
            return 'weekday'
        if len(days) == 7:
            return 'daily'
        return 'weekly' if len(days) <= 1 else None
    return {'MONTHLY': 'monthly', 'YEARLY': 'yearly'}.get(freq)


def reminder_of(trigger):
    """TRIGGER:-PT5M → 5（提前分钟数），取最接近的可选项；全天任务的“当天 9 点”记为准时"""
    m = re.match(r'TRIGGER:(-?)P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?$', trigger or '')
    if not m:
        return None
    n = int(m[2] or 0) * 1440 + int(m[3] or 0) * 60 + int(m[4] or 0)
    if not m[1]:
        return 0
    return min(REMINDERS, key=lambda x: abs(x - n))


def older_closed(tasks):
    """从备份里找回较早完成、滴答清单本机当前没有加载的任务"""
    have = {t['id'] for t in tasks}
    closed = [t['completedTime'] for t in tasks if t['status'] != 0 and not t['deleted'] and t['completedTime']]
    # 只补比现有记录更早的；之后才消失的，是用户自己删掉的
    before = min(closed) if closed else '9999'
    found = []
    for path in sorted((Path.home() / 'Documents').glob('滴答清单备份_*/*.db')):
        try:
            # immutable：不在备份文件夹里留下任何文件
            db = sqlite3.connect('file:%s?mode=ro&immutable=1' % path.as_posix(), uri=True)
            db.row_factory = sqlite3.Row
            more = [dict(r) for r in db.execute('select * from TaskModel where status <> 0 and deleted = 0 and completedTime < ?', (before,))]
            db.close()
        except sqlite3.Error as e:
            print('  跳过备份 %s：%s' % (path, e))
            continue
        more = [t for t in more if t['id'] not in have]
        have.update(t['id'] for t in more)
        found += more
        if more:
            print('从备份补回 %d 条更早的记录：%s' % (len(more), path.parent.name))
    return found


def main():
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(os.environ['APPDATA']) / 'Tick_Tick' / 'TickTick.db'
    if not src.exists():
        sys.exit('没有找到滴答清单的数据库：%s' % src)
    live = sqlite3.connect('file:%s?mode=ro' % src.as_posix().replace('?', '%3f').replace('#', '%23'), uri=True)
    db = sqlite3.connect(':memory:')
    live.backup(db)  # 先复制一份一致的快照，再慢慢读
    live.close()
    db.row_factory = sqlite3.Row

    def rows(sql):
        try:
            return [dict(r) for r in db.execute(sql)]
        except sqlite3.OperationalError as e:
            print('  跳过：%s' % e)
            return []

    warn = []
    lists, list_ids = [], {}
    for p in sorted(rows('select * from ProjectModel'), key=lambda p: p['sortOrder'] or 0):
        if p.get('Isinbox') or str(p['id']).startswith('inbox'):
            list_ids[p['id']] = 'inbox'
            continue
        list_ids[p['id']] = 'tt_' + p['id']
        color = p['color'] if re.match(r'^#[0-9a-fA-F]{6}$', p['color'] or '') else None
        lists.append({'id': 'tt_' + p['id'], 'name': p['name'], 'color': color})

    reminders = {}
    for r in rows('select taskserverid, "trigger" from TaskReminderModel'):
        v = reminder_of(r['trigger'])
        if v is not None:
            reminders[r['taskserverid']] = max(v, reminders.get(r['taskserverid'], 0))
    items = {}
    for r in rows('select * from TaskDetailItemModel order by sortOrder'):
        items.setdefault(r['TaskServerId'], []).append({'id': 'tt_' + r['id'], 'title': r['title'] or '', 'done': bool(r['status'])})

    # 番茄记录；focus 汇总到任务上
    recs, focus = [], {}
    links = {}
    for r in rows('select * from PomoTask'):
        if r['PomoId'] not in links or r['TaskId']:
            links[r['PomoId']] = r
    for p in rows('select * from PomodoroModel order by StartTime'):
        a, b = ms(p['StartTime']), ms(p['EndTime'])
        if not a or not b or b <= a:
            continue
        minutes = round(max(0, (b - a) / 60000 - (p['PauseDuration'] or 0) / 60), 1)
        link = links.get(p['Id']) or {}
        kind = 'watch' if p['Type'] == 1 else 'pomo'
        tid = link.get('TaskId') or None
        if tid:
            f = focus.setdefault(tid, [0, 0])
            f[0] += kind == 'pomo'
            f[1] += minutes
        recs.append({'id': 'tt_' + p['Id'], 'taskId': 'tt_' + tid if tid else None, 'title': link.get('Title') or '',
                     'start': a, 'end': b, 'min': minutes, 'kind': kind})

    tasks = []
    raw = rows('select * from TaskModel')
    raw += older_closed(raw)
    # sortOrder 超出 JS 安全整数，换成名次
    for order, t in enumerate(sorted((r for r in raw if r['deleted'] != 2), key=lambda r: r['sortOrder'] or 0)):
        start, end = dt(t['startDate']) or dt(t['dueDate']), dt(t['dueDate'])
        timed = bool(start and not t['isAllDay'])
        rep = repeat_of(t['repeatFlag']) if start else None
        if t['repeatFlag'] and not rep and not t['deleted'] and t['status'] == 0:
            warn.append('重复规则无法转换，已改为不重复：%s（%s）' % (t['title'], t['repeatFlag']))
        status = t['status'] if t['status'] in (0, 2, -1) else 0
        modified = ms(t['modifiedTime']) or ms(t['createdTime']) or 0
        pomos, focus_min = focus.get(t['id'], (0, 0))
        tasks.append({
            'id': 'tt_' + t['id'], 'title': (t['title'] or '').strip(), 'content': t['content'] or t['desc'] or '',
            'listId': list_ids.get(t['projectId'], 'inbox'), 'priority': t['priority'] if t['priority'] in (0, 1, 3, 5) else 0,
            'dueDate': start.strftime('%Y-%m-%d') if start else None,
            'dueTime': start.strftime('%H:%M') if timed else None,
            'endTime': end.strftime('%H:%M') if timed and end and end > start and end.date() == start.date() else None,
            'reminder': reminders.get(t['id']) if start else None, 'repeat': rep,
            'tags': [str(g) for g in loads(t['tag'], [])], 'items': items.get(t['id'], []),
            'status': status, 'completedAt': (ms(t['completedTime']) or modified) if status else None,
            'createdAt': ms(t['createdTime']) or modified, 'modifiedAt': modified, 'order': order,
            'deleted': bool(t['deleted']), 'deletedAt': modified if t['deleted'] else None,
            'pomos': pomos, 'focusMin': round(focus_min, 1),
        })

    checks, notes = {}, {}
    day = lambda s: '%s-%s-%s' % (s[:4], s[4:6], s[6:8])
    for c in rows('select * from HabitCheckInModel'):
        if (c['Value'] or 0) > 0:
            checks.setdefault(c['HabitId'], {})[day(c['CheckinStamp'])] = int(round(c['Value'])) or 1
    for c in rows('select * from HabitRecordModel'):
        if c['Content']:
            notes.setdefault(c['HabitId'], {})[day(str(c['Stamp']))] = c['Content']
    habits = []
    for hb in rows('select * from HabitModel order by SortOrder'):
        m = re.search(r'BYDAY=([A-Z,]+)', hb['RepeatRule'] or '')
        days = sorted(BYDAY[d] for d in m[1].split(',') if d in BYDAY) if m else []
        weekly = 0 < len(days) < 7
        icon = hb['IconRes'] or ''
        habits.append({
            'id': 'tt_' + hb['Id'], 'name': hb['Name'], 'emoji': next((e for k, e in HABIT_EMOJI.items() if k in icon), '🎯'),
            'freq': 'weekly' if weekly else 'daily', 'days': days if weekly else [], 'goal': max(1, int(round(hb['Goal'] or 1))),
            'records': checks.get(hb['Id'], {}), 'notes': notes.get(hb['Id'], {}), 'createdAt': ms(hb['CreatedTime']),
        })

    data = {'source': 'ticktick', 'version': 1, 'exportedAt': int(time.time() * 1000),
            'lists': lists, 'tasks': tasks, 'habits': habits, 'pomoRecords': recs}
    OUT.mkdir(exist_ok=True)
    text = json.dumps(data, ensure_ascii=False, separators=(',', ':'))
    (OUT / 'ticktick.json').write_text(text, encoding='utf-8')
    # U+2028/2029 在旧引擎的 JS 字符串里算换行
    js = text.replace('\u2028', '\\u2028').replace('\u2029', '\\u2029')
    (OUT / 'local-import.js').write_text('window.LOCAL_IMPORT=' + js + ';', encoding='utf-8')

    info = {'exportedAt': data['exportedAt'], 'tasks': len(tasks), 'habits': len(habits), 'pomoRecords': len(recs)}
    (OUT / 'local-info.js').write_text('window.LOCAL_IMPORT_INFO=' + json.dumps(info) + ';', encoding='utf-8')

    live_tasks = [t for t in tasks if not t['deleted']]
    print('导出完成：%s（%.1f MB）' % (OUT / 'ticktick.json', len(text.encode('utf-8')) / 1048576))
    print('  任务 %d：未完成 %d，已完成 %d，已放弃 %d，垃圾桶 %d' % (
        len(tasks), sum(t['status'] == 0 for t in live_tasks), sum(t['status'] == 2 for t in live_tasks),
        sum(t['status'] == -1 for t in live_tasks), len(tasks) - len(live_tasks)))
    print('  清单 %d，习惯 %d，专注记录 %d（%.0f 小时）' % (len(lists) + 1, len(habits), len(recs), sum(r['min'] for r in recs) / 60))
    for w in warn:
        print('  注意：' + w)


if __name__ == '__main__':
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    main()
