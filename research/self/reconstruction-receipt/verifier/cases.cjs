'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { verify } = require('./verify.cjs');

const spec = Buffer.from('{"title":"Example"}\n');
const instructions = Buffer.from('Return lab.cjs.\n');
const source = Buffer.from('module.exports = {};\n');
const hash = data => createHash('sha256').update(data).digest('hex');

function fixture() {
  return {
    version: 1,
    inputs: { 'spec.json': hash(spec), 'INSTRUCTIONS.md': hash(instructions) },
    request: {
      capture: 'messages-request-response',
      bodySha256: hash('fixture request capture'),
      userTextSha256: hash('## INSTRUCTIONS.md\nReturn lab.cjs.\n\n## spec.json\n{"title":"Example"}\n'),
      framingSha256: hash('Implement the supplied definition and interface contract. Return lab.cjs in one JavaScript code fence followed by brief assumptions.'),
      roles: ['user'], toolCount: 0, previousMessageCount: 0, context: [], transportFields: [],
    },
    response: { bodySha256: hash('fixture response capture'), model: 'fixture-model' },
    source: { sha256: hash(source), bytes: source.length },
  };
}

function check(receipt) {
  return verify(receipt, spec, instructions, source);
}

module.exports = [
  [['receipt', 'profile'], 'matching packet-only receipt verifies', () => {
    assert.deepEqual(check(fixture()), { verified: true, profile: 'packet-only', errors: [] });
  }],
  [['inputs'], 'changed packet or user text fails verification', () => {
    const changed = verify(fixture(), Buffer.from('{}'), instructions, source);
    assert.equal(changed.verified, false);
    const receipt = fixture();
    receipt.request.userTextSha256 = hash('same metadata, different prompt');
    assert.equal(check(receipt).verified, false);
  }],
  [['request'], 'tools, history, and unrecorded system messages fail verification', () => {
    const tools = fixture();
    tools.request.toolCount = 1;
    assert.equal(check(tools).verified, false);
    const history = fixture();
    history.request.previousMessageCount = 1;
    assert.equal(check(history).verified, false);
    const hidden = fixture();
    hidden.request.roles.push('system');
    assert.equal(check(hidden).verified, false);
  }],
  [['artifact'], 'changed source and missing response evidence fail verification', () => {
    assert.equal(verify(fixture(), spec, instructions, Buffer.from('changed')).verified, false);
    const receipt = fixture();
    delete receipt.response.bodySha256;
    assert.equal(check(receipt).verified, false);
  }],
  [['profile'], 'recorded additional context verifies as exploratory', () => {
    const receipt = fixture();
    receipt.request.roles.push('system');
    receipt.request.context.push({ location: 'system-message', sha256: hash('extra system message') });
    assert.deepEqual(check(receipt), { verified: true, profile: 'exploratory', errors: [] });
    const transport = fixture();
    transport.request.transportFields.push('metadata');
    assert.equal(check(transport).profile, 'exploratory');
  }],
];
