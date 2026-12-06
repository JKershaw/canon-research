'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { verify } = require('./verifier/gate.cjs');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'canon-runner-control-'));
const spec = Buffer.from('{"title":"Transport fixture","nodes":[]}\n');
const instructions = Buffer.from('Return the program.\n');
const source = Buffer.from('throw Error("this must never be executed by intake");\n');
const request = {
  model: 'fixture-model', max_tokens: 16000,
  system: 'Implement the supplied definition and interface contract. Return lab.cjs in one JavaScript code fence followed by brief assumptions.',
  messages: [{ role: 'user', content: '## INSTRUCTIONS.md\nReturn the program.\n\n## spec.json\n{"title":"Transport fixture","nodes":[]}\n' }],
};
const response = {
  type: 'message', role: 'assistant', model: request.model, stop_reason: 'end_turn',
  content: [{ type: 'text', text: '```js\n' + source.toString() + '```\n' }],
};

try {
  const put = (name, contents) => {
    const file = path.join(sandbox, name);
    fs.writeFileSync(file, contents);
    return file;
  };
  const specFile = put('spec.json', spec);
  const contractFile = put('INSTRUCTIONS.md', instructions);
  const preload = put('fixture-fetch.cjs', `
    const assert = require('node:assert/strict');
    global.fetch = async (url, options) => {
      assert.equal(url, 'https://api.anthropic.com/v1/messages');
      assert.equal(options.method, 'POST');
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers['anthropic-version'], '2023-06-01');
      assert.equal(options.headers['x-api-key'], 'fixture-authorization');
      assert.equal(options.body.toString(), JSON.stringify(${JSON.stringify(request)}));
      if (process.env.CANON_RUNNER_FIXTURE === 'denied') return new Response(null, { status: 401 });
      const data = ${JSON.stringify(response)};
      if (process.env.CANON_RUNNER_FIXTURE === 'truncated') data.stop_reason = 'max_tokens';
      return new Response(JSON.stringify(data));
    };
  `);
  const run = (scenario, withKey = true) => {
    const directory = fs.mkdtempSync(path.join(sandbox, scenario + '-'));
    const env = { TMPDIR: directory, CANON_RUNNER_FIXTURE: scenario };
    if (withKey) env.ANTHROPIC_API_KEY = 'fixture-authorization';
    const shell = spawnSync(process.execPath, [
      '--require', preload, path.join(__dirname, 'run-anthropic.cjs'), specFile, contractFile, request.model,
    ], { env, encoding: 'utf8', timeout: 10000 });
    assert.equal(shell.signal, null);
    assert.equal(shell.stderr, '');
    assert(!shell.stdout.includes('fixture-authorization'));
    return { status: shell.status, report: JSON.parse(shell.stdout), directory };
  };

  const complete = run('complete');
  assert.equal(complete.status, 0);
  assert.equal(complete.report.verified, true);
  const capture = complete.report.capture;
  const get = file => fs.readFileSync(path.join(capture, file));
  assert.equal(fs.statSync(capture).mode & 0o777, 0o700);
  assert.equal(fs.statSync(path.join(capture, 'request.json')).mode & 0o777, 0o600);
  assert.deepEqual(get('request.json'), Buffer.from(JSON.stringify(request)));
  assert.deepEqual(get('response.json'), Buffer.from(JSON.stringify(response)));
  assert.deepEqual(get('lab.cjs'), source);
  assert.equal(verify(spec, instructions, get('request.json'), get('response.json'), get('lab.cjs')).verified, true);

  for (const [scenario, code, withKey] of [
    ['denied', 'provider_http_401', true],
    ['truncated', 'provider_response_did_not_freeze_source', true],
    ['no-key', 'anthropic_api_key_unavailable', false],
  ]) {
    const { status, report, directory } = run(scenario, withKey);
    assert.equal(status, 1);
    assert.deepEqual(report, { verified: false, errors: [code] });
    for (const child of fs.readdirSync(directory)) {
      assert(!fs.existsSync(path.join(directory, child, 'lab.cjs')));
    }
  }
  console.log(JSON.stringify({ mode: 'simulated_transport', passed: 4, checks: 4 }, null, 2));
} finally {
  fs.rmSync(sandbox, { recursive: true, force: true });
}
