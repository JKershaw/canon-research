'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { requestBody, returnedSource, verify } = require('./verifier/gate.cjs');

const endpoint = 'https://api.anthropic.com/v1/messages';
const apiVersion = '2023-06-01';
const maxTokens = 16000;
const maxResponseBytes = 1024 * 1024;

async function readResponse(response) {
  const parts = [];
  let total = 0;
  for await (const part of response.body) {
    total += part.length;
    if (total > maxResponseBytes) throw new Error('response_size_limit');
    parts.push(part);
  }
  return Buffer.concat(parts);
}

async function main(args) {
  if (args.length !== 3) throw new Error('expected_spec_instructions_model');
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error('anthropic_api_key_unavailable');

  const [specFile, contractFile, model] = args;
  let spec, instructions, request;
  try {
    spec = fs.readFileSync(specFile);
    instructions = fs.readFileSync(contractFile);
    request = requestBody(spec, instructions, model, maxTokens);
  } catch { throw new Error('invalid_packet_or_model'); }

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'canon-messages-capture-'));
  const save = (name, bytes) => fs.writeFileSync(path.join(directory, name), bytes, { mode: 0o600, flag: 'wx' });
  save('spec.json', spec);
  save('INSTRUCTIONS.md', instructions);
  save('request.json', request);
  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(240_000),
      headers: { 'x-api-key': key, 'anthropic-version': apiVersion, 'content-type': 'application/json' },
      body: request,
    });
  } catch { throw new Error('provider_call_failed'); }
  if (!response.ok) throw new Error(`provider_http_${response.status}`);
  let rawResponse;
  try { rawResponse = await readResponse(response); }
  catch { throw new Error('provider_response_unreadable'); }
  save('response.json', rawResponse);
  let source;
  try { source = returnedSource(JSON.parse(rawResponse.toString('utf8')), model); }
  catch { throw new Error('provider_response_did_not_freeze_source'); }
  save('lab.cjs', source);
  const report = verify(spec, instructions, request, rawResponse, source);
  save('admission.json', JSON.stringify(report, null, 2) + '\n');
  process.stdout.write(JSON.stringify({ capture: directory, ...report }, null, 2) + '\n');
  if (!report.verified) process.exitCode = 1;
}

main(process.argv.slice(2)).catch(error => {
  const code = /^[a-z_0-9]+$/.test(error.message) ? error.message : 'runner_failed';
  process.stdout.write(JSON.stringify({ verified: false, errors: [code] }) + '\n');
  process.exitCode = 1;
});
