'use strict';

const fs = require('node:fs');
const { createHash } = require('node:crypto');

const framing = 'Implement the supplied definition and interface contract. Return lab.cjs in one JavaScript code fence followed by brief assumptions.';
const digest = /^[a-f0-9]{64}$/;
const locations = new Set(['user', 'system-prompt', 'system-message']);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isDigest = value => typeof value === 'string' && digest.test(value);

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function userText(spec, instructions) {
  return Buffer.concat([Buffer.from('## INSTRUCTIONS.md\n'), instructions, Buffer.from('\n## spec.json\n'), spec]);
}

function checkInputs(inputs, spec, instructions, errors) {
  if (!isObject(inputs) || Object.keys(inputs).sort().join(',') !== 'INSTRUCTIONS.md,spec.json') {
    errors.push('Expected exactly spec.json and INSTRUCTIONS.md in the input manifest');
    return;
  }
  if (inputs['spec.json'] !== sha256(spec)) errors.push('Definition hash mismatch');
  if (inputs['INSTRUCTIONS.md'] !== sha256(instructions)) errors.push('Interface contract hash mismatch');
}

function checkRequest(request, text, errors) {
  if (!isObject(request) || request.capture !== 'messages-request-response' || !isDigest(request.bodySha256)) {
    errors.push('Missing observed request digest');
    return;
  }
  if (request.userTextSha256 !== sha256(text)) errors.push('Observed user text differs from the frozen packet');
  if (request.framingSha256 !== sha256(framing)) errors.push('Unexpected system framing');
  if (request.toolCount !== 0) errors.push('The request contained tools');
  if (request.previousMessageCount !== 0) errors.push('The request had earlier messages');
  const rolesValid = Array.isArray(request.roles) && request.roles.every(role => role === 'user' || role === 'system') &&
    request.roles.filter(role => role === 'user').length === 1;
  if (!rolesValid) errors.push('Expected one user message and no conversation history');
  const contextValid = Array.isArray(request.context) &&
    request.context.every(entry => isObject(entry) && locations.has(entry.location) && isDigest(entry.sha256));
  if (!contextValid) errors.push('Additional context locations and digests are required');
  if (rolesValid && contextValid &&
      request.roles.filter(role => role === 'system').length !== request.context.filter(entry => entry.location === 'system-message').length) {
    errors.push('System messages and recorded context do not agree');
  }
  if (!Array.isArray(request.transportFields) ||
      !request.transportFields.every(name => typeof name === 'string' && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name))) {
    errors.push('Missing list of additional transport fields');
  }
}

function checkArtifact(response, source, bytes, errors) {
  if (!isObject(response) || !isDigest(response.bodySha256) || typeof response.model !== 'string' || !response.model.trim()) {
    errors.push('Missing observed response digest or model');
  }
  if (!isObject(source) || source.bytes !== bytes.length || source.sha256 !== sha256(bytes)) {
    errors.push('Frozen source hash or byte count mismatch');
  }
}

function verify(receipt, spec, instructions, bytes) {
  const errors = [];
  if (!isObject(receipt) || receipt.version !== 1) {
    return { verified: false, profile: 'unverified', errors: ['Expected a version 1 reconstruction receipt'] };
  }
  checkInputs(receipt.inputs, spec, instructions, errors);
  checkRequest(receipt.request, userText(spec, instructions), errors);
  checkArtifact(receipt.response, receipt.source, bytes, errors);
  if (errors.length) return { verified: false, profile: 'unverified', errors };
  const extra = receipt.request.context.length > 0 || receipt.request.transportFields.length > 0;
  return { verified: true, profile: extra ? 'exploratory' : 'packet-only', errors };
}

module.exports = { verify };

function main(args) {
  try {
    if (args.length !== 4) throw new Error('Usage: node verify.cjs RECEIPT SPEC INSTRUCTIONS SOURCE');
    const [receipt, spec, instructions, bytes] = args.map(file => fs.readFileSync(file));
    return verify(JSON.parse(receipt), spec, instructions, bytes);
  } catch (error) {
    return { verified: false, profile: 'unverified', errors: [error.message] };
  }
}

if (require.main === module) {
  const result = main(process.argv.slice(2));
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  if (!result.verified) process.exitCode = 1;
}
