// CloudBase cloud function entry. Deploy this folder as the function "pos-api" and turn on HTTP access.
'use strict';
const { createApi } = require('./core');
const { createCloudbaseStore } = require('./store-cloudbase');
const { makeHandler } = require('./http');

let handler;
exports.main = async (event, context) => {
  if (!handler) handler = makeHandler(createApi(createCloudbaseStore()));
  return handler(event, context);
};
