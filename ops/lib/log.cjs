'use strict';

const fs = require('node:fs');
const path = require('node:path');

const MAX_LOG_BYTES = 2 * 1024 * 1024;

function createLogger(name, file) {
  const logFile = path.resolve(file);
  fs.mkdirSync(path.dirname(logFile), { recursive: true });

  return function note(message) {
    const line = `[${name} ${new Date().toISOString()}] ${message}\n`;
    try {
      if (fs.existsSync(logFile) && fs.statSync(logFile).size > MAX_LOG_BYTES) {
        fs.renameSync(logFile, `${logFile}.1`);
      }
      fs.appendFileSync(logFile, line);
    } catch {
      /* 日志失败不能拖垮守护 */
    }
    process.stdout.write(line);
  };
}

module.exports = { createLogger };
