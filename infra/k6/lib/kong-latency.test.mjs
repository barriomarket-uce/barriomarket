import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isUnmeasured, PROXY_LATENCY_HEADER, proxyLatencyMs } from './kong-latency.js';

const response = (status, value) => ({ status, headers: value === undefined ? {} : { [PROXY_LATENCY_HEADER]: value } });

test('reads the milliseconds of the header, also when they are 0', () => {
  assert.equal(proxyLatencyMs(response(200, '7')), 7);
  assert.equal(proxyLatencyMs(response(200, '0')), 0);
});

test('a response without the header, or with another value, has no latency', () => {
  for (const value of [undefined, '', 'abc', '-1', '1.5']) assert.equal(proxyLatencyMs(response(200, value)), undefined);
});

test('only a 2xx without the header leaves the measure incomplete', () => {
  assert.equal(isUnmeasured(response(201)), true);
  assert.equal(isUnmeasured(response(201, '3')), false);
  // Answers of Kong itself, and a request without an answer
  for (const status of [401, 429, 503, 0]) assert.equal(isUnmeasured(response(status)), false);
});
