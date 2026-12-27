import {test} from 'node:test';
import assert from 'node:assert/strict';
import schedulerApi from '../../crac_cloud/static/js/scheduler-api.js';

function mockFetch(t, handler) {
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        calls.push({url, options});
        return handler(url, options);
    });
    return calls;
}

test('GET without body and POST with JSON body share the same base path', async t => {
    const calls = mockFetch(t, async () => ({ok: true, json: async () => ({state: 'IDLE'})}));
    assert.deepEqual(await schedulerApi.call('current'), {state: 'IDLE'});
    assert.deepEqual(await schedulerApi.call('start', {request_id: 'x'}), {state: 'IDLE'});
    assert.equal(calls[0].url, '/scheduler/current');
    assert.equal(calls[0].options.method, 'GET');
    assert.equal(calls[0].options.body, undefined);
    assert.equal(calls[1].url, '/scheduler/start');
    assert.equal(calls[1].options.method, 'POST');
    assert.equal(calls[1].options.body, '{"request_id":"x"}');
    assert.equal(calls[1].options.headers['Content-Type'], 'application/json');
    assert.equal(calls[0].options.cache, 'no-store');
});

test('HTTP errors throw with the server detail and the status', async t => {
    mockFetch(t, async () => ({ok: false, status: 409, json: async () => ({detail: 'Sequence already active'})}));
    await assert.rejects(schedulerApi.call('start', {}), error => {
        assert.equal(error.message, 'Sequence already active');
        assert.equal(error.status, 409);
        return true;
    });
});

test('a non-string detail falls back to a readable message', async t => {
    mockFetch(t, async () => ({ok: false, status: 422, json: async () => ({detail: [{loc: ['body']}]})}));
    await assert.rejects(schedulerApi.call('start', {}), error => {
        assert.equal(error.message, 'Scheduler non disponibile');
        assert.equal(error.status, 422);
        return true;
    });
});

test('a missing detail falls back to a readable message', async t => {
    mockFetch(t, async () => ({ok: false, status: 503, json: async () => ({})}));
    await assert.rejects(schedulerApi.call('current'), /Scheduler non disponibile/);
});
