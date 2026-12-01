const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const root = __dirname;
const read = (name) => JSON.parse(fs.readFileSync(name, 'utf8'));
const fixtures = read(path.join(root, 'cases.json'));
const pkg = read(path.join(root, 'node_modules/promptfoo/package.json'));
assert.equal(pkg.version, '0.125.1', 'Install the pinned Promptfoo release');
fs.mkdirSync(path.join(root, '.runs'), {recursive: true});
const runDir = fs.mkdtempSync(path.join(root, '.runs', 'verify-'));
const guard = path.join(root, 'offline.cjs');
// Do not inherit model keys, proxy settings, NODE_OPTIONS, or user Promptfoo config.
const env = {};
for (const name of ['SystemRoot', 'WINDIR', 'PATH', 'Path', 'PATHEXT', 'COMSPEC', 'TEMP', 'TMP']) {
  if (process.env[name]) env[name] = process.env[name];
}
Object.assign(env, {
  CI: '1', NO_COLOR: '1',
  PROMPTFOO_DISABLE_TELEMETRY: '1', PROMPTFOO_DISABLE_UPDATE: '1',
  PROMPTFOO_DISABLE_REMOTE_GENERATION: '1',
  PROMPTFOO_CONFIG_DIR: path.join(runDir, 'config'),
  PROMPTFOO_LOG_DIR: path.join(runDir, 'logs'),
  HOME: runDir, USERPROFILE: runDir,
});
function invoke(name, args) {
  const auditFile = path.join(runDir, `${name}-network.json`);
  const result = spawnSync(process.execPath, ['--require', guard, ...args], {
    cwd: root, env: {...env, CONTRACT_NETWORK_AUDIT: auditFile},
    encoding: 'utf8', timeout: 120000, maxBuffer: 4 * 1024 * 1024,
  });
  fs.writeFileSync(path.join(runDir, `${name}.log`), (result.stdout || '') + (result.stderr || ''));
  assert.ifError(result.error);
  assert.equal(result.signal, null, `${name} terminated unexpectedly`);
  const audit = read(auditFile); // Missing/preloader-skipped audits fail closed.
  assert.equal(audit.guardLoaded, true);
  assert.ok(Array.isArray(audit.attempts));
  return {result, audit};
}
const selfTest = invoke('guard-self-test', ['-e', `
  const probes = [
    () => fetch('https://example.invalid'),
    () => require('http').get('http://example.invalid'),
    () => require('https').request('https://example.invalid'),
    () => require('net').connect(443, 'example.invalid'),
    () => require('tls').connect(443, 'example.invalid'),
    () => require('dns').lookup('example.invalid', () => {}),
    () => require('dgram').createSocket('udp4'),
    () => require('child_process').spawn('unused'),
    () => new (require('worker_threads').Worker)('unused'),
  ];
  for (const probe of probes) {
    try { probe(); process.exitCode = 1; }
    catch (error) { if (!error.message.startsWith('Offline contract blocked ')) throw error; }
  }
`]);
assert.equal(selfTest.result.status, 0);
assert.equal(selfTest.audit.attempts.length, 9);
const version = invoke('version', [path.join(root, 'node_modules/promptfoo', pkg.bin.promptfoo), '--version']);
assert.equal(version.result.status, 0);
assert.equal(version.result.stdout.trim(), pkg.version);
const reasons = {
  'malformed-json': 'Expected output to be valid JSON',
  'missing-value': "required property 'value'",
  'missing-evidence-control': "required property 'evidenceRef'",
};
function evaluate(name, config, selected, evidenceRemoved = false) {
  const outputFile = path.join(runDir, `${name}.json`);
  const args = [path.join(root, 'node_modules/promptfoo', pkg.bin.promptfoo),
    'eval', '-c', config, '--no-cache', '--no-write', '--no-share',
    '--no-progress-bar', '--no-table', '--max-concurrency', '1', '-o', outputFile];
  if (selected.length === 1) args.push('--filter-pattern', `^${selected[0].description}$`);
  const {result, audit} = invoke(name, args);
  const expectedFailures = selected.filter((test) =>
    !(evidenceRemoved || test.metadata.expectedPass)).length;
  assert.equal(result.status, expectedFailures ? 100 : 0, `${name}: unexpected CLI exit`);
  const report = read(outputFile).results;
  assert.equal(report.version, 3, 'Recheck parser against changed result format');
  assert.equal(report.stats.errors, 0);
  assert.equal(report.stats.failures, expectedFailures);
  assert.equal(report.stats.successes, selected.length - expectedFailures);
  assert.equal(report.results.length, selected.length);
  const rows = selected.map((fixture) => {
    const matches = report.results.filter((row) => row.testCase.description === fixture.description);
    assert.equal(matches.length, 1, 'Missing or duplicate fixture result');
    const row = matches[0];
    const expected = evidenceRemoved || fixture.metadata.expectedPass;
    assert.equal(row.provider.id, 'echo');
    assert.equal(row.response.output, fixture.vars.output);
    assert.equal(row.success, expected, fixture.description);
    assert.equal(row.score, expected ? 1 : 0);
    assert.equal(row.failureReason, expected ? 0 : 1, 'Provider errors are not expected failures');
    assert.equal(row.gradingResult.componentResults.length, 1);
    assert.equal(row.gradingResult.componentResults[0].assertion.type, 'is-json');
    assert.equal(row.gradingResult.componentResults[0].pass, expected);
    if (!expected) assert.ok(row.error.includes(reasons[fixture.description]), row.error);
    return {case: fixture.description, pass: row.success, score: row.score,
      reason: row.gradingResult.reason, output: row.response.output};
  });
  return {exitCode: result.status, rows, blockedAttempts: audit.attempts};
}
const config = path.join(root, 'promptfooconfig.yaml');
const positive = evaluate('positive', config, [fixtures[0]]);
const first = evaluate('matrix-1', config, fixtures);
const second = evaluate('matrix-2', config, fixtures);
assert.deepEqual(first.rows, second.rows, 'Outcomes and outputs must repeat exactly');
// Remove only the evidence requirement. The false positive control must now pass.
const original = fs.readFileSync(config, 'utf8');
assert.equal(original.split('required: [sourceId, value, evidenceRef]').length, 2);
const controlConfig = path.join(runDir, 'without-evidence.yaml');
fs.writeFileSync(controlConfig, original
  .replace('required: [sourceId, value, evidenceRef]', 'required: [sourceId, value]')
  .replace('file://./cases.json', `file://${path.join(root, 'cases.json').replaceAll('\\', '/')}`));
const control = evaluate('evidence-removed', controlConfig, [fixtures[3]], true);
const summary = {promptfoo: pkg.version, node: process.version,
  guardSelfTestBlocked: selfTest.audit.attempts.length,
  positive, first, second, control, repeatable: true};
fs.writeFileSync(path.join(root, 'sample-output.json'), JSON.stringify(summary, null, 2) + '\n');
console.log(`PASS: Promptfoo ${pkg.version}; positive=0, matrices=100/100, evidence-removed=0; repeatable`);
console.log(`Audits and raw result JSON: ${path.relative(root, runDir)}`);
