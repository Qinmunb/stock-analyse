'use strict';

const http = require('node:http');
const https = require('node:https');

const DEFAULT_MAX_BODY = 2 * 1024 * 1024;

function normalizeErrorCode(error) {
  const code = String((error && (error.code || error.errno)) || '');
  const name = String((error && error.name) || '');
  const message = String((error && error.message) || error || '');
  return { code, name, message };
}

function classifyProbe(input) {
  const {
    error,
    statusCode = 0,
    body = '',
    expectedMarkers = [],
    local = false,
  } = input || {};

  if (error) {
    const { code, name, message } = normalizeErrorCode(error);
    const text = `${code} ${name} ${message}`;
    if (/ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|ENETDOWN/i.test(text)) {
      return { kind: 'network', action: 'wait', detail: text };
    }
    if (/CERT_|UNABLE_TO_VERIFY|SELF_SIGNED|ERR_TLS|SSL/i.test(text)) {
      return { kind: 'tls', action: 'alert', detail: text };
    }
    if (/ECONNREFUSED|ECONNRESET|EPIPE|ETIMEDOUT|AbortError|TimeoutError/i.test(text)) {
      return {
        kind: local ? 'local_down' : 'network',
        action: local ? 'restart_stack' : 'wait',
        detail: text,
      };
    }
    return {
      kind: local ? 'local_down' : 'network',
      action: local ? 'restart_stack' : 'wait',
      detail: text,
    };
  }

  if (/Error\s*1033|cloudflare.*1033|tunnel.*not.*found/i.test(body)) {
    return { kind: 'tunnel', action: 'restart_tunnel', detail: 'Cloudflare 1033' };
  }

  if (statusCode >= 500) {
    return { kind: 'origin', action: 'restart_stack', detail: `HTTP ${statusCode}` };
  }

  if (statusCode < 200 || statusCode >= 300) {
    return { kind: 'unexpected', action: 'wait', detail: `HTTP ${statusCode}` };
  }

  if (expectedMarkers.length > 0 && !expectedMarkers.some((marker) => body.includes(marker))) {
    return { kind: 'unexpected', action: 'wait', detail: 'missing expected page marker' };
  }

  return { kind: 'ok', action: 'none', detail: 'ok' };
}

function requestText(url, options = {}) {
  const {
    timeoutMs = 20000,
    maxBodyBytes = DEFAULT_MAX_BODY,
    headers = {},
  } = options;
  const target = new URL(url);
  const client = target.protocol === 'https:' ? https : http;

  return new Promise((resolve, reject) => {
    let settled = false;
    let body = '';
    let bytes = 0;
    const req = client.get(
      target,
      { timeout: timeoutMs, headers: { 'User-Agent': 'stock-watchdog', ...headers } },
      (res) => {
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          bytes += Buffer.byteLength(chunk);
          if (bytes > maxBodyBytes) {
            req.destroy(new Error('response body too large'));
            return;
          }
          body += chunk;
        });
        res.on('end', () => {
          if (settled) return;
          settled = true;
          resolve({ statusCode: res.statusCode || 0, body, headers: res.headers });
        });
        res.on('error', (error) => {
          if (settled) return;
          settled = true;
          reject(error);
        });
      }
    );

    req.on('timeout', () => req.destroy(Object.assign(new Error('request timeout'), { code: 'ETIMEDOUT' })));
    req.on('error', (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

async function probe(url, options = {}) {
  try {
    const response = await requestText(url, options);
    return {
      ...response,
      ...classifyProbe({
        statusCode: response.statusCode,
        body: response.body,
        expectedMarkers: options.expectedMarkers || [],
        local: Boolean(options.local),
      }),
    };
  } catch (error) {
    return {
      statusCode: 0,
      body: '',
      error,
      ...classifyProbe({
        error,
        expectedMarkers: options.expectedMarkers || [],
        local: Boolean(options.local),
      }),
    };
  }
}

function probeBackend(url, timeoutMs = 5000) {
  return probe(url, { timeoutMs, expectedMarkers: ['"status"'], local: true });
}

function probeFrontend(url, timeoutMs = 8000) {
  return probe(url, { timeoutMs, expectedMarkers: ['登录'], local: true });
}

function probePublic(url, timeoutMs = 20000) {
  return probe(url, { timeoutMs, expectedMarkers: ['登录'], local: false });
}

module.exports = {
  classifyProbe,
  normalizeErrorCode,
  probe,
  probeBackend,
  probeFrontend,
  probePublic,
  requestText,
};
