const fs = require('node:fs');
const path = require('node:path');

const project = path.resolve(__dirname, '..');
const source = path.resolve(project, '../mobile/src');
const target = path.join(project, 'src');
if (fs.existsSync(source)) {
  fs.cpSync(source, target, {recursive: true, filter: (file) => path.basename(file) !== '_legacy'});
} else if (!fs.existsSync(path.join(target, 'App.tsx'))) {
  throw new Error('找不到手机端源码，请在完整项目或鸿蒙源码包中运行。');
}
fs.mkdirSync(path.join(project, 'harmony/entry/src/main/resources/rawfile'), {recursive: true});
