const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const project = path.resolve(__dirname, '..');
let failures = 0;
function check(label, passed) {
  console.log((passed ? 'OK   ' : 'MISS ') + label);
  if (!passed) failures++;
}
for (const name of ['@react-native-oh/react-native-harmony', '@react-native-oh/react-native-harmony-cli', 'react-native']) {
  try {
    const installed = require(name + '/package.json');
    check(name + ' ' + installed.version, installed.version === require('../package.json').dependencies?.[name] || installed.version === require('../package.json').devDependencies?.[name]);
  } catch {
    check(name + ' (先运行 npm ci)', false);
  }
}
const bundle = path.join(project, 'harmony/entry/src/main/resources/rawfile/hermes_bundle.hbc');
const bytecode = fs.existsSync(bundle) ? fs.readFileSync(bundle) : Buffer.alloc(0);
check('Hermes 发布字节码 (npm run bundle)', bytecode.length > 1024 && bytecode.subarray(0, 8).toString('hex') === 'c61fbc03c103191f');
const studio = process.env.DEVECO_HOME || 'C:/Program Files/Huawei/DevEco Studio';
const ohpm = fs.existsSync(path.join(studio, 'tools/ohpm/bin/ohpm.bat')) || spawnSync('where.exe', ['ohpm'], { windowsHide: true }).status === 0;
check('DevEco Studio / OHPM 工具链', ohpm);
check('Hvigor 构建工具', fs.existsSync(path.join(studio, 'tools/hvigor/bin/hvigorw.js')));
console.log('原生 SDK 需支持 26.0.0；最低运行版本配置为 HarmonyOS 5.0 / API 12。');
console.log('此检查不能代替 ArkTS/C++ 编译、签名与 HarmonyOS 5/6 真机验证。');
process.exitCode = failures ? 1 : 0;
