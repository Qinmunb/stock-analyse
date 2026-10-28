'use strict';

const net = require('node:net');

function portOpen(port, host = '127.0.0.1', timeoutMs = 3000) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(port, host);
  });
}

function acquirePortLock(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve({ ok: false, close: () => {} }));
    server.listen(port, host, () => {
      resolve({
        ok: true,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

module.exports = { acquirePortLock, portOpen };
