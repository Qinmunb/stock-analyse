'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { classifyProbe } = require('../lib/health.cjs');

test('healthy page wins', () => {
  const result = classifyProbe({
    statusCode: 200,
    body: '<html>登录</html>',
    expectedMarkers: ['登录'],
  });
  assert.equal(result.kind, 'ok');
  assert.equal(result.action, 'none');
});

test('cloudflare 1033 restarts tunnel only', () => {
  const result = classifyProbe({
    statusCode: 200,
    body: 'Error 1033 Cloudflare Tunnel error',
  });
  assert.equal(result.kind, 'tunnel');
  assert.equal(result.action, 'restart_tunnel');
});

test('dns failures do not trigger restarts', () => {
  const error = Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' });
  const result = classifyProbe({ error });
  assert.equal(result.kind, 'network');
  assert.equal(result.action, 'wait');
});

test('local connection refused means restart stack', () => {
  const error = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
  const result = classifyProbe({ error, local: true });
  assert.equal(result.kind, 'local_down');
  assert.equal(result.action, 'restart_stack');
});

test('tls failures are alerts, not restarts', () => {
  const error = Object.assign(new Error('certificate has expired'), { code: 'CERT_HAS_EXPIRED' });
  const result = classifyProbe({ error });
  assert.equal(result.kind, 'tls');
  assert.equal(result.action, 'alert');
});

test('origin 5xx restarts stack', () => {
  const result = classifyProbe({ statusCode: 502, body: 'Bad Gateway' });
  assert.equal(result.kind, 'origin');
  assert.equal(result.action, 'restart_stack');
});

test('200 without expected marker is not healthy', () => {
  const result = classifyProbe({
    statusCode: 200,
    body: '<html>maintenance</html>',
    expectedMarkers: ['登录'],
  });
  assert.equal(result.kind, 'unexpected');
  assert.equal(result.action, 'wait');
});

test('401 is unexpected, not origin failure', () => {
  const result = classifyProbe({ statusCode: 401, body: 'Unauthorized' });
  assert.equal(result.kind, 'unexpected');
  assert.equal(result.action, 'wait');
});
