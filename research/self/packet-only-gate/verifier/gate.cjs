'use strict';

const fs = require('node:fs');
const { createHash } = require('node:crypto');

const framing = 'Implement the supplied definition and interface contract. Return lab.cjs in one JavaScript code fence followed by brief assumptions.';
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function requestBody(spec, instructions, model, maxTokens) {
  if (typeof model !== 'string' || model.trim() !== model || !model ||
      !Number.isSafeInteger(maxTokens) || maxTokens <= 0) throw new Error('invalid_request_settings');
  const userText = '## INSTRUCTIONS.md\n' + utf8.decode(instructions) + '\n## spec.json\n' + utf8.decode(spec);
  return Buffer.from(JSON.stringify({
    model, max_tokens: maxTokens, system: framing,
    messages: [{ role: 'user', content: userText }],
  }));
}

function returnedSource(response, model) {
  if (response?.type !== 'message' || response.role !== 'assistant' || response.model !== model ||
      response.stop_reason !== 'end_turn' || !Array.isArray(response.content) || response.content.length !== 1) {
    throw new Error('unexpected_response');
  }
  const [block] = response.content;
  if (block?.type !== 'text' || typeof block.text !== 'string') throw new Error('unexpected_response');
  const match = /^```(?:javascript|js|cjs)?[ \t]*\r?\n([\s\S]*?)^```[ \t]*(?:\r?\n|$)/m.exec(block.text);
  if (!match || match.index !== 0 || !match[1].trim() || block.text.slice(match[0].length).includes('```')) {
    throw new Error('invalid_source_block');
  }
  return Buffer.from(match[1]);
}

function rejected(code) {
  return { verified: false, profile: 'rejected', errors: [code] };
}

function hash(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function verify(spec, instructions, rawRequest, rawResponse, artifact) {
  let model;
  try {
    const request = JSON.parse(utf8.decode(rawRequest));
    model = request.model;
    if (!rawRequest.equals(requestBody(spec, instructions, model, request.max_tokens))) {
      return rejected('request_differs_from_frozen_packet');
    }
  } catch {
    return rejected('invalid_request_or_packet');
  }
  let response;
  try { response = JSON.parse(utf8.decode(rawResponse)); }
  catch { return rejected('invalid_response'); }
  let source;
  try { source = returnedSource(response, model); }
  catch (error) { return rejected(error.message); }
  if (!artifact.equals(source)) return rejected('source_differs_from_response');
  return {
    verified: true, profile: 'packet-only', model,
    sha256: {
      spec: hash(spec), instructions: hash(instructions), request: hash(rawRequest),
      response: hash(rawResponse), source: hash(artifact),
    },
    errors: [],
  };
}

module.exports = { requestBody, returnedSource, verify };

if (require.main === module) {
  const filenames = process.argv.slice(2);
  let result;
  if (filenames.length !== 5) result = rejected('expected_spec_instructions_request_response_source');
  else {
    try { result = verify(...filenames.map(file => fs.readFileSync(file))); }
    catch { result = rejected('capture_or_artifact_unreadable'); }
  }
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  if (!result.verified) process.exitCode = 1;
}
