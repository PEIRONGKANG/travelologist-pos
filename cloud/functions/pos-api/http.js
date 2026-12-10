// Turns a CloudBase HTTP-access event into an API call and back. Also accepts a direct callFunction event.
'use strict';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
};

function makeHandler(handle) {
  return async function main(event) {
    // Called through callFunction (SDK): the event is the request itself.
    if (!event || !event.httpMethod) return handle(event || {});

    if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };
    if (event.httpMethod !== 'POST') {
      return { statusCode: 405, headers: { ...CORS, 'Content-Type': 'application/json' }, body: JSON.stringify({ ok: false, error: 'POST only' }) };
    }
    let req;
    try {
      const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : event.body || '{}';
      req = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      return { statusCode: 400, headers: { ...CORS, 'Content-Type': 'application/json' }, body: JSON.stringify({ ok: false, error: '请求格式错误' }) };
    }
    const res = await handle(req);
    return {
      statusCode: 200, // errors travel in the body so the app always gets the message
      headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(res),
    };
  };
}

module.exports = { makeHandler };
