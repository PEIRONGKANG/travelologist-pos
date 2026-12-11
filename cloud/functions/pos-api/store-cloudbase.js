// Storage on the CloudBase document database (@cloudbase/node-sdk). Collections are created on first use.
'use strict';
const tcb = require('@cloudbase/node-sdk');

function createCloudbaseStore() {
  // Classic event functions get credentials injected automatically. The newer CloudBase function backend
  // does not: it needs a server API Key in the function's environment variable CLOUDBASE_APIKEY.
  const accessKey = process.env.CLOUDBASE_APIKEY;
  const app = tcb.init({ env: tcb.SYMBOL_CURRENT_ENV, ...(accessKey ? { accessKey } : {}) });
  const db = app.database();
  const ready = new Set();

  async function withCollection(name, op) {
    try {
      return await op(db.collection(name));
    } catch (e) {
      const msg = String((e && (e.code || e.message)) || e);
      if (ready.has(name) || !/COLLECTION_NOT_EXIST|not exist/i.test(msg)) throw e;
      try { await db.createCollection(name); } catch { /* created meanwhile */ }
      ready.add(name);
      return op(db.collection(name));
    }
  }

  return {
    async get(col, id) {
      const r = await withCollection(col, (c) => c.doc(id).get());
      return (r.data && r.data[0]) || null;
    },
    async find(col, query, limit = 100) {
      const r = await withCollection(col, (c) => c.where(query).limit(limit).get());
      return r.data || [];
    },
    /** Newest `limit` documents by `field`. */
    async recent(col, field, limit = 200) {
      const r = await withCollection(col, (c) => c.orderBy(field, 'desc').limit(limit).get());
      return r.data || [];
    },
    async count(col, query) {
      const r = await withCollection(col, (c) => c.where(query).count());
      return r.total || 0;
    },
    async put(col, id, doc) {
      const { _id, ...rest } = doc;
      await withCollection(col, (c) => c.doc(id).set(rest));
    },
    async add(col, doc) {
      const r = await withCollection(col, (c) => c.add(doc));
      return r.id;
    },
    async update(col, id, patch) {
      await withCollection(col, (c) => c.doc(id).update(patch));
    },
    async remove(col, id) {
      await withCollection(col, (c) => c.doc(id).remove());
    },
  };
}

module.exports = { createCloudbaseStore };
