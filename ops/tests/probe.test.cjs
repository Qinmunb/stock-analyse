'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const { test } = require('node:test');
const { requestText, probe } = require('../lib/health.cjs');

function listen(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({ server, port: address.port });
    });
  });
}

test('requestText reads the full body instead of truncating on status', async () => {
  const { server, port } = await listen((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.write('<html><body>');
    setTimeout(() => res.end('登录</body></html>'), 30);
  });
  try {
    const response = await requestText(`http://127.0.0.1:${port}/login`);
    assert.match(response.body, /登录/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('probe detects cloudflare 1033 body', async () => {
  const { server, port } = await listen((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('Error 1033: Cloudflare Tunnel error');
  });
  try {
    const result = await probe(`http://127.0.0.1:${port}/login`);
    assert.equal(result.kind, 'tunnel');
    assert.equal(result.action, 'restart_tunnel');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('probe distinguishes healthy login page', async () => {
  const { server, port } = await listen((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<html><body>登录</body></html>');
  });
  try {
    const result = await probe(`http://127.0.0.1:${port}/login`, {
      expectedMarkers: ['登录'],
      local: true,
    });
    assert.equal(result.kind, 'ok');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('probe reports origin 5xx without throwing', async () => {
  const { server, port } = await listen((_req, res) => {
    res.writeHead(502);
    res.end('bad gateway');
  });
  try {
    const result = await probe(`http://127.0.0.1:${port}/login`, {
      expectedMarkers: ['登录'],
      local: true,
    });
    assert.equal(result.kind, 'origin');
    assert.equal(result.action, 'restart_stack');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
