// The tool contract is the model's interface, so it is tested like an API: names,
// required fields, and — most importantly — the absence of any way to send.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS, TOOL_NAMES, toolDescriptors } from '../mcp/tools.js';

test('tool names are unique snake_case with the tg_ prefix', () => {
  assert.equal(new Set(TOOL_NAMES).size, TOOL_NAMES.length);
  for (const name of TOOL_NAMES) {
    assert.match(name, /^tg_[a-z][a-z0-9_]*$/, `${name} is not a tg_ snake_case name`);
  }
});

test('every tool has a description long enough to guide a model', () => {
  for (const t of TOOLS) {
    assert.ok(t.description.length >= 60, `${t.name} description is too short`);
    assert.equal(t.inputSchema.type, 'object', `${t.name} inputSchema must be an object`);
  }
});

test('every required argument is actually defined', () => {
  for (const t of TOOLS) {
    for (const req of t.inputSchema.required ?? []) {
      assert.ok(t.inputSchema.properties?.[req], `${t.name}.${req} is required but undefined`);
    }
  }
});

test('every tool closes over its arguments — no undeclared inputs', () => {
  for (const t of TOOLS) {
    assert.equal(t.inputSchema.additionalProperties, false, `${t.name} must reject unknown arguments`);
  }
});

test('the draft tool states plainly that nothing is sent', () => {
  const draft = TOOLS.find((t) => t.name === 'tg_save_draft');
  assert.match(draft.description, /NOTHING IS SENT/);
  assert.match(draft.description, /reply_to_message_id/);
});

test('reading declares that it advances the read marker, and can be switched off', () => {
  const unread = TOOLS.find((t) => t.name === 'tg_unread');
  assert.match(unread.description, /ADVANCES THE READ MARKER/);
  assert.equal(unread.inputSchema.properties.advance_read.default, true);
});

test('the escalation tool documents the duplicate check', () => {
  const context = TOOLS.find((t) => t.name === 'tg_context');
  const after = context.inputSchema.properties.after;
  assert.match(after.description, /duplicate check/);
});

test('there is no tool that sends a message', () => {
  for (const name of TOOL_NAMES) {
    assert.doesNotMatch(name, /send|post|reply_send|publish/, `${name} looks like a send path`);
  }
});

test('descriptors are JSON-serialisable and carry no handler', () => {
  const descriptors = toolDescriptors();
  assert.equal(descriptors.length, TOOLS.length);
  for (const d of descriptors) {
    assert.equal('handler' in d, false);
    assert.doesNotThrow(() => JSON.parse(JSON.stringify(d)));
  }
});