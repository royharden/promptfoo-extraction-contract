// Loaded before Promptfoo. Requests throw before reaching a socket and are audited,
// even when a dependency catches the exception. No OS-wide settings are changed.
const fs = require('node:fs');
const attempts = [];
function block(name) {
  return function () {
    attempts.push(name);
    throw new Error(`Offline contract blocked ${name}`);
  };
}
for (const [moduleName, methods] of Object.entries({
  http: ['request', 'get'], https: ['request', 'get'],
  tls: ['connect'], dgram: ['createSocket'],
  dns: ['lookup', 'resolve', 'resolve4', 'resolve6'],
  child_process: ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'],
})) {
  const mod = require(`node:${moduleName}`);
  for (const method of methods) mod[method] = block(`${moduleName}.${method}`);
}
const dns = require('node:dns');
for (const name of ['lookup', 'resolve', 'resolve4', 'resolve6']) {
  dns.promises[name] = block(`dns.promises.${name}`);
}
require('node:net').Socket.prototype.connect = block('net.Socket.connect');
require('node:net').Server.prototype.listen = block('net.Server.listen');
require('node:worker_threads').Worker = block('worker_threads.Worker');
globalThis.fetch = block('fetch');
require('node:module').syncBuiltinESMExports();
process.on('exit', () => {
  fs.writeFileSync(process.env.CONTRACT_NETWORK_AUDIT, JSON.stringify({guardLoaded: true, attempts}));
});
