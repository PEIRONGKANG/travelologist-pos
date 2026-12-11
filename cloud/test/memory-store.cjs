// In-memory stand-in for the CloudBase database, for tests and the local dev server.
'use strict';
const crypto = require('crypto');

function createMemoryStore() {
  const cols = new Map();
  const col = (n) => (cols.has(n) ? cols.get(n) : cols.set(n, new Map()).get(n));
  const match = (doc, q) => Object.entries(q).every(([k, v]) => doc[k] === v);
  const clone = (x) => JSON.parse(JSON.stringify(x));
  return {
    dump: () => Object.fromEntries([...cols].map(([k, m]) => [k, [...m.values()]])),
    load: (data) => { for (const [k, docs] of Object.entries(data || {})) col(k).clear(), docs.forEach((d) => col(k).set(d._id, d)); },
    async get(c, id) { const d = col(c).get(id); return d ? clone(d) : null; },
    async find(c, q, limit = 100) { return [...col(c).values()].filter((d) => match(d, q)).slice(0, limit).map(clone); },
    async recent(c, field, limit = 200) { return [...col(c).values()].sort((a, b) => (b[field] ?? 0) - (a[field] ?? 0)).slice(0, limit).map(clone); },
    async count(c, q) { return [...col(c).values()].filter((d) => match(d, q)).length; },
    async put(c, id, doc) { const { _id, ...rest } = doc; col(c).set(id, { _id: id, ...clone(rest) }); },
    async add(c, doc) { const id = crypto.randomBytes(8).toString('hex'); col(c).set(id, { _id: id, ...clone(doc) }); return id; },
    async update(c, id, patch) { const d = col(c).get(id); if (d) col(c).set(id, { ...d, ...clone(patch) }); },
    async remove(c, id) { col(c).delete(id); },
  };
}

module.exports = { createMemoryStore };
