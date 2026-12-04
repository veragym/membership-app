/* Bounded reads and short-lived, memory-only refresh coordination. */
const ViewData = (() => {
  const waiting = [];
  let active = 0;
  function drain() {
    while (active < 4 && waiting.length) {
      const { task, resolve, reject } = waiting.shift();
      active++;
      Promise.resolve().then(task).then(resolve, reject).finally(() => { active--; drain(); });
    }
  }
  function read(task) {
    return new Promise((resolve, reject) => { waiting.push({ task, resolve, reject }); drain(); });
  }
  async function rows(makeQuery) {
    const result = [], size = 500;
    for (let offset = 0; ; offset += size) {
      const { data, error } = await read(() => makeQuery().range(offset, offset + size - 1));
      if (error) throw error;
      if (!Array.isArray(data)) throw new Error('목록 응답 형식이 올바르지 않습니다.');
      result.push(...data);
      if (data.length < size) return result;
    }
  }
  function createRefresh(loader, { ttl = 15000 } = {}) {
    const entries = new Map();
    let currentKey;
    return function refresh(force = true, key = '') {
      // Cached results have already painted their view. Returning to another scope
      // must repaint it, even if its prior data is still within the TTL.
      if (key !== currentKey) { force = true; currentKey = key; }
      let entry = entries.get(key);
      if (!entry) {
        // Keys are user/branch/date scoped. Discard idle old entries to bound memory.
        if (entries.size >= 32) for (const [k, v] of entries) {
          if (!v.pending && !v.queued) { entries.delete(k); break; }
        }
        entry = { pending: null, queued: null, loaded: false, at: 0, value: undefined };
        entries.set(key, entry);
      }
      if (entry.pending) {
        if (!force) return entry.queued || entry.pending;
        if (!entry.queued) entry.queued = entry.pending.catch(() => {}).then(() => {
          entry.queued = null;
          return refresh(true, key);
        });
        return entry.queued;
      }
      if (!force && entry.loaded && Date.now() - entry.at < ttl) return Promise.resolve(entry.value);
      entry.loaded = false;
      entry.pending = Promise.resolve().then(() => loader(key)).then(value => {
        if (value !== false) { entry.loaded = true; entry.at = Date.now(); entry.value = value; }
        return value;
      }).finally(() => { entry.pending = null; });
      return entry.pending;
    };
  }
  return { read, rows, createRefresh };
})();
