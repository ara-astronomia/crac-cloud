import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import schedulerApi from '../../crac_cloud/static/js/scheduler-api.js';
import schedulerPlan from '../../crac_cloud/static/js/scheduler-plan.js';
import {initQuickActions} from '../../crac_cloud/static/js/quick_actions.js';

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

test('the classic script exposes schedulerApi on globalThis for the ES modules', () => {
    const source = readFileSync(new URL('../../crac_cloud/static/js/scheduler-api.js', import.meta.url), 'utf8');
    const context = {fetch: async () => ({ok: true, json: async () => ({})}), AbortSignal};
    runInNewContext(source, context);
    assert.equal(typeof context.schedulerApi, 'object');
    assert.equal(typeof context.schedulerApi.call, 'function');
});

test('initQuickActions with one argument works when the classic script set the global', async t => {
    const nodes = {'quick-open': {dataset: {}}, 'quick-close': {dataset: {}}, 'quick-state': {}, 'quick-error': {}};
    globalThis.document = {getElementById: id => nodes[id]};
    globalThis.schedulerApi = schedulerApi;
    t.after(() => { delete globalThis.document; delete globalThis.schedulerApi; });
    t.mock.method(globalThis, 'setTimeout', () => {});
    t.mock.method(globalThis, 'fetch', async () => ({ok: true, json: async () => ({available_action: 'QUICK_NONE'})}));
    await initQuickActions(schedulerPlan);
    assert.equal(nodes['quick-state'].textContent, 'Comandi rapidi non disponibili');
});
