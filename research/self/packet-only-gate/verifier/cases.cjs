'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { requestBody, verify } = require('./gate.cjs');

const spec = Buffer.from('{"title":"Example café","nodes":[]}\n');
const instructions = Buffer.from('Return the program.\n');
const model = 'fixture-model';
const source = Buffer.from('throw Error("the gate must only read these bytes");\n');
const wire = {
  model, max_tokens: 1000,
  system: 'Implement the supplied definition and interface contract. Return lab.cjs in one JavaScript code fence followed by brief assumptions.',
  messages: [{ role: 'user', content: '## INSTRUCTIONS.md\nReturn the program.\n\n## spec.json\n{"title":"Example café","nodes":[]}\n' }],
};
const reply = {
  type: 'message', role: 'assistant', model, stop_reason: 'end_turn',
  content: [{ type: 'text', text: '```javascript\n' + source.toString() + '```\n\nNo assumptions.\n' }],
};
const bytes = value => Buffer.from(JSON.stringify(value));
const request = bytes(wire);
const response = bytes(reply);
const check = ({ sent = request, received = response, artifact = source } = {}) =>
  verify(spec, instructions, sent, received, artifact);
const reject = (result, code) =>
  assert.deepEqual(result, { verified: false, profile: 'rejected', errors: [code] });

module.exports = [
  [['admission', 'packet', 'request', 'report'], 'checks a complete synthetic exchange and hashes exact bytes', () => {
    assert.deepEqual(requestBody(spec, instructions, model, 1000), request);
    const result = check();
    const digest = value => createHash('sha256').update(value).digest('hex');
    assert.deepEqual(result, {
      verified: true, profile: 'packet-only', model,
      sha256: {
        spec: digest(spec), instructions: digest(instructions), request: digest(request),
        response: digest(response), source: digest(source),
      },
      errors: [],
    });
  }],
  [['packet', 'request'], 'rejects changes to packet text, framing, message shape and conversation history', () => {
    for (const mutated of [
      { ...wire, system: wire.system + ' extra' },
      { ...wire, messages: [{ ...wire.messages[0], content: wire.messages[0].content + 'extra' }] },
      { ...wire, messages: [{ ...wire.messages[0], content: [{ type: 'text', text: wire.messages[0].content }] }] },
      { ...wire, messages: [...wire.messages, { role: 'assistant', content: 'earlier response' }] },
    ]) reject(check({ sent: bytes(mutated) }), 'request_differs_from_frozen_packet');
    reject(verify(spec, Buffer.from('different\n'), request, response, source), 'request_differs_from_frozen_packet');
  }],
  [['request'], 'rejects extra tools or transport fields, duplicate keys and a non-canonical request', () => {
    for (const extra of [{ tools: [] }, { stream: false }, { metadata: {} }, { previous_message_ids: [] }]) {
      reject(check({ sent: bytes({ ...wire, ...extra }) }), 'request_differs_from_frozen_packet');
    }
    const duplicate = Buffer.from('{"system":"prior context",' + request.toString().slice(1));
    reject(check({ sent: duplicate }), 'request_differs_from_frozen_packet');
    reject(check({ sent: Buffer.from(JSON.stringify(wire, null, 2)) }), 'request_differs_from_frozen_packet');
  }],
  [['response'], 'rejects the wrong model, a truncated response and unexpected response blocks', () => {
    for (const mutated of [
      { ...reply, model: 'different-model' },
      { ...reply, stop_reason: 'max_tokens' },
      { ...reply, content: [...reply.content, { type: 'text', text: 'extra response block' }] },
      { ...reply, content: [{ type: 'tool_use', name: 'fixture' }] },
    ]) reject(check({ received: bytes(mutated) }), 'unexpected_response');
    reject(check({ received: bytes({ ...reply, content: [{ type: 'text', text: '```js\nmissing close\n' }] }) }), 'invalid_source_block');
  }],
  [['artifact'], 'rejects edited source and a second fenced program', () => {
    reject(check({ artifact: Buffer.concat([source, Buffer.from('\n')]) }), 'source_differs_from_response');
    const extra = [{ type: 'text', text: reply.content[0].text + '```js\nlet other = 1;\n```\n' }];
    reject(check({ received: bytes({ ...reply, content: extra }) }), 'invalid_source_block');
  }],
  [['report'], 'rejects invalid JSON and does not treat a metadata-only receipt as a raw request', () => {
    reject(check({ sent: Buffer.from('not JSON') }), 'invalid_request_or_packet');
    const receipt = { version: 1, inputs: {}, request: { toolCount: 0, previousMessageCount: 0 } };
    reject(check({ sent: bytes(receipt) }), 'invalid_request_or_packet');
    reject(check({ received: Buffer.from('not JSON') }), 'invalid_response');
  }],
];
