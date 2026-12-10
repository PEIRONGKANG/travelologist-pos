// Local stand-in for the CloudBase HTTP function, for development and tests.
// Run: node cloud/dev-server.cjs [port]   then use http://localhost:8787/pos-api as the 云端地址.
'use strict';
const http = require('http');
const { createApi } = require('./functions/pos-api/core');
const { makeHandler } = require('./functions/pos-api/http');
const { createMemoryStore } = require('./test/memory-store.cjs');

const port = Number(process.argv[2] || 8787);
const main = makeHandler(createApi(createMemoryStore()));

http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', async () => {
    const out = await main({ httpMethod: req.method, path: req.url, headers: req.headers, body, isBase64Encoded: false });
    res.writeHead(out.statusCode, out.headers);
    res.end(out.body);
  });
}).listen(port, () => console.log(`pos-api dev server on http://localhost:${port}/pos-api (in-memory, resets on restart)`));
