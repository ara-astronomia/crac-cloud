import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initQuickActions} from '../../crac_cloud/static/js/quick_actions.js';
import scheduler from '../../crac_cloud/static/js/scheduler-plan.js';
import schedulerApi from '../../crac_cloud/static/js/scheduler-api.js';

test('dashboard runs one configured preset per click and follows the server', async t => {
    const open = {dataset:{}}, close = {dataset:{}};
    const nodes = {'quick-open':open, 'quick-close':close, 'quick-state':{}, 'quick-error':{}};
    globalThis.document = {getElementById:id=>nodes[id]};
    t.after(()=>delete globalThis.document);
    let next;
    t.mock.method(globalThis,'setTimeout',fn=>{ if (fn.name === 'poll') next = fn; });
    let current = {available_action:'QUICK_OPEN'};
    let roofStatus = 'ROOF_OPENED';
    const starts = [];
    const choices = [];
    t.mock.method(globalThis,'fetch',async (path,options)=>{
        if (current === null) throw Error('offline');
        const catalog = {mock_without_mirror:true, revision:'rev',slots:[{key:'mount',selected:'Mount',choices},{key:'camera',selected:'CCD'}]};
        if (path === '/scheduler/start') {
            starts.push(JSON.parse(options.body));
            current = {state:'RUNNING',name:starts.at(-1).plan.name};
        }
        if (path === '/roof/status') return {ok:true,json:async()=>({status:roofStatus})};
        return {ok:true,json:async()=>path === '/scheduler/devices' ? catalog : current};
    });
    await initQuickActions(scheduler, schedulerApi);
    assert.ok(!open.disabled && close.disabled);
    assert.equal(open.textContent,'Apertura Osservatorio');
    assert.equal(close.textContent,'Chiusura Osservatorio');
    assert.equal(open.dataset.phase,'idle');
    await open.onclick();
    assert.equal(starts.length,0);
    assert.match(nodes['quick-error'].textContent,/Mount Agent/);
    choices.push('Mount');
    await Promise.all([open.onclick(),open.onclick(),close.onclick()]);
    assert.equal(starts.length,1);
    assert.equal(starts[0].quick_action,'QUICK_OPEN');
    assert.equal(starts[0].plan.device_revision,'rev');
    assert.ok(starts[0].plan.steps.some(s=>s.command?.indigo_agent?.device==='CAMERA' && s.command.indigo_agent.connect));
    assert.ok(open.disabled && close.disabled);
    assert.equal(open.textContent,'Osservatorio in apertura');
    assert.equal(open.dataset.phase,'moving');
    current = {...current,state:'PAUSED'};
    await next();
    assert.ok(open.disabled && close.disabled);
    assert.equal(open.dataset.phase,'moving');
    current = {...current,state:'COMPLETED',available_action:'QUICK_CLOSE'};
    await next();
    assert.ok(open.disabled && !close.disabled);
    assert.equal(open.textContent,'Osservatorio Aperto');
    assert.equal(open.dataset.phase,'done');
    await close.onclick();
    assert.equal(close.textContent,'Osservatorio in chiusura');
    assert.equal(close.dataset.phase,'moving');
    assert.equal(open.dataset.phase,'idle');
    roofStatus = 'ROOF_CLOSED';
    current = {...current,state:'COMPLETED',available_action:'QUICK_OPEN'};
    await next();
    assert.equal(close.textContent,'Osservatorio Chiuso');
    assert.equal(close.dataset.phase,'done');
    current = {...current,state:'FAILED'};
    await next();
    assert.equal(close.dataset.phase,'idle');
    assert.equal(starts[1].quick_action,'QUICK_CLOSE');
    assert.deepEqual(starts[1].plan.steps.at(-1).command,{button:{type:'CCD_SWITCH',action:'TURN_OFF'}});
    for (const {plan} of starts) assert.ok(!plan.steps.some(s=>s.command?.cover_mirror));
    current = null;
    await next();
    assert.ok(open.disabled && close.disabled);
    assert.match(nodes['quick-state'].textContent, /non raggiungibile/);
    await open.onclick();
    assert.equal(starts.length,2);
    current = {available_action:'QUICK_OPEN'};
    await next();
    assert.ok(!open.disabled && close.disabled);
    assert.equal(starts.length,2);
    current = {};
    await next();
    assert.ok(open.disabled && close.disabled);
});

test('a completed opening is not done when the roof has been closed again', async t => {
    const open = {dataset:{}}, close = {dataset:{}};
    const nodes = {'quick-open':open, 'quick-close':close, 'quick-state':{}, 'quick-error':{}};
    globalThis.document = {getElementById:id=>nodes[id]};
    t.after(()=>delete globalThis.document);
    let next;
    t.mock.method(globalThis,'setTimeout',fn=>{ if (fn.name === 'poll') next = fn; });
    let roofStatus = 'ROOF_CLOSED';
    const current = {available_action:'QUICK_CLOSE', state:'COMPLETED', name:'Apertura Osservatorio',
        quick_message:'Roof open', detail:'Sequence completed'};
    t.mock.method(globalThis,'fetch',async path=>{
        if (path === '/roof/status') return {ok:true,json:async()=>({status:roofStatus})};
        return {ok:true,json:async()=>current};
    });
    await initQuickActions(scheduler, schedulerApi);
    assert.notEqual(open.dataset.phase,'done');
    roofStatus = 'ROOF_OPENED';
    await next();
    assert.equal(open.dataset.phase,'done');
});

test('closing preset includes the mirror when the catalog has one', async t => {
    const open = {dataset:{}}, close = {dataset:{}};
    const nodes = {'quick-open':open, 'quick-close':close, 'quick-state':{}, 'quick-error':{}};
    globalThis.document = {getElementById:id=>nodes[id]};
    t.after(()=>delete globalThis.document);
    t.mock.method(globalThis,'setTimeout',()=>{});
    let current = {available_action:'QUICK_CLOSE'};
    const starts = [];
    t.mock.method(globalThis,'fetch',async (path,options)=>{
        const catalog = {mock_without_mirror:false, revision:'rev',
            slots:[{key:'mount',selected:'Mount',choices:['Mount']}]};
        if (path === '/scheduler/start') {
            starts.push(JSON.parse(options.body));
            current = {state:'RUNNING',name:starts.at(-1).plan.name};
        }
        return {ok:true,json:async()=>path === '/scheduler/devices' ? catalog : current};
    });
    await initQuickActions(scheduler, schedulerApi);
    assert.ok(!close.disabled);
    await close.onclick();
    assert.equal(starts.length,1);
    const steps = starts[0].plan.steps;
    const mirrorClose = steps.findIndex(s=>s.command?.cover_mirror?.action === 'CLOSE_COVER_MIRROR');
    const disconnect = steps.findIndex(s=>s.command?.telescope?.action === 'TELESCOPE_DISCONNECT');
    const powerOff = steps.findIndex(s=>s.command?.button?.type === 'TELE_SWITCH'
        && s.command?.button?.action === 'TURN_OFF');
    assert.ok(mirrorClose > disconnect);
    assert.equal(steps[mirrorClose+1].wait?.condition,'MIRROR_CLOSED');
    assert.ok(mirrorClose < powerOff);
});

test('http errors surface the server detail and keep the buttons disabled', async t => {
    const open = {dataset:{}}, close = {dataset:{}};
    const nodes = {'quick-open':open, 'quick-close':close, 'quick-state':{}, 'quick-error':{}};
    globalThis.document = {getElementById:id=>nodes[id]};
    t.after(()=>delete globalThis.document);
    t.mock.method(globalThis,'setTimeout',()=>{});
    t.mock.method(globalThis,'fetch',async ()=>(
        {ok:false, status:504, json:async()=>({detail:'Risposta dello Scheduler in ritardo'})}));
    await initQuickActions(scheduler, schedulerApi);
    assert.match(nodes['quick-state'].textContent,/Risposta dello Scheduler in ritardo/);
    assert.ok(open.disabled && close.disabled);
});

test('a rejected start shows the error and re-enables the controls on the next read', async t => {
    const open = {dataset:{}}, close = {dataset:{}};
    const nodes = {'quick-open':open, 'quick-close':close, 'quick-state':{}, 'quick-error':{}};
    globalThis.document = {getElementById:id=>nodes[id]};
    t.after(()=>delete globalThis.document);
    let next;
    t.mock.method(globalThis,'setTimeout',fn=>{ if (fn.name === 'poll') next = fn; });
    let failStart = true;
    const catalog = {mock_without_mirror:true, revision:'rev',slots:[{key:'mount',selected:'Mount',choices:['Mount']} ]};
    t.mock.method(globalThis,'fetch',async (path,options)=>{
        if (path === '/scheduler/start' && failStart)
            return {ok:false, status:409, json:async()=>({detail:'Sequenza già attiva'})};
        if (path === '/scheduler/devices') return {ok:true,json:async()=>catalog};
        return {ok:true,json:async()=>({available_action:'QUICK_OPEN'})};
    });
    await initQuickActions(scheduler, schedulerApi);
    await open.onclick();
    assert.match(nodes['quick-error'].textContent,/Sequenza già attiva/);
    failStart = false;
    await next();
    assert.ok(!open.disabled);
});
