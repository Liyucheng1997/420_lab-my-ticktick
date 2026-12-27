'use strict';
/* IndexedDB 读写。tasks 按任务逐条存，其余数据按键存在 kv 里 */

const KV_KEYS = ['settings', 'ui', 'pomo', 'lists', 'tags', 'habits', 'pomoRecords', 'meta'];

const IDB = {
  db: null,

  open() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error('浏览器不支持 IndexedDB'));
      const r = indexedDB.open('mytick', 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore('kv');
        r.result.createObjectStore('tasks', { keyPath: 'id' });
      };
      r.onsuccess = () => { IDB.db = r.result; resolve(); };
      r.onerror = () => reject(r.error);
    });
  },

  /** 读出全部数据；从未保存过时返回 null */
  read() {
    return new Promise((resolve, reject) => {
      const tx = IDB.db.transaction(['kv', 'tasks']);
      const kv = tx.objectStore('kv');
      const tasks = tx.objectStore('tasks').getAll();
      const vals = KV_KEYS.map((k) => kv.get(k));
      tx.oncomplete = () => {
        const d = { version: 1, tasks: tasks.result };
        KV_KEYS.forEach((k, i) => { if (vals[i].result !== undefined) d[k] = vals[i].result; });
        resolve(d.lists ? d : null);
      };
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  },

  /** c: { puts: [任务], dels: [任务 id], kv: { 键: 值 } }，在一个事务里全部写入 */
  write(c) {
    return new Promise((resolve, reject) => {
      const tx = IDB.db.transaction(['kv', 'tasks'], 'readwrite');
      const kv = tx.objectStore('kv'), ts = tx.objectStore('tasks');
      c.puts.forEach((t) => ts.put(t));
      c.dels.forEach((id) => ts.delete(id));
      Object.keys(c.kv).forEach((k) => kv.put(c.kv[k], k));
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  },
};
