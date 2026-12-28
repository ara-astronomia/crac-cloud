import {test} from 'node:test';
import assert from 'node:assert/strict';
import scheduler from '../../crac_cloud/static/js/scheduler-plan.js';

const {compile, row, macros} = scheduler;

test('active steps keep their order and autolight is specific to park/flat', () => {
    const rows = ['TIME','telescope:FLAT_POSITION','FLAT_POSITION','button:FLAT_LIGHT:TURN_ON'].map(row);
    rows[0].enabled = false;
    rows[1].autolight = true;
    const result = compile(' Flat ',rows);
    assert.deepEqual(result.errors,[]);
    assert.deepEqual(result.plan,{name:'Flat',steps:[
        {command:{telescope:{action:'FLAT_POSITION',autolight:true}}},
        {wait:{condition:'FLAT_POSITION',timeout_seconds:60,require_transition:false}},
        {command:{button:{type:'FLAT_LIGHT',action:'TURN_ON'}}},
    ]});
});

test('wait until uses a dated instant across midnight and rejects reversed order', () => {
    const now = Date.parse('2026-12-22T23:59:00Z');
    const target = {...row('TIME'),time:'2026-12-23T00:01:00Z'};
    const delay = row('DELAY');
    const {plan,errors} = compile('Night',[delay,target],now);
    assert.deepEqual(errors,[]);
    assert.equal(plan.steps[1].wait.until_unix_ms,String(now+120000));
    delay.seconds = 150;
    assert.equal(compile('Night',[delay,target],now).errors.length,1);
});

test('missing dates, invalid seconds and empty plans fail locally', () => {
    for (const rows of [[],[row('TIME')],[{...row('DELAY'),seconds:0}],
        [{...row('PARKED'),seconds:1.5}],[{...row('DELAY'),seconds:2**32}]]) {
        assert.ok(compile('Night',rows).errors.length);
    }
});

test('wait next park requires a transition', () => {
    const result = compile('Park',[{...row('PARKED'),transition:true}]);
    assert.equal(result.plan.steps[0].wait.require_transition,true);
    assert.ok(result.warnings.length);
});

test('all presets compile and shutdown waits for roof before power off', () => {
    for (const preset of Object.values(macros)) {
        assert.deepEqual(compile('Session',preset.map(row)).errors,[]);
    }
    const closing = macros.closePlan;
    assert.ok(closing.indexOf('ROOF_CLOSED') > closing.indexOf('roof:CLOSE'));
    assert.ok(closing.indexOf('button:TELE_SWITCH:TURN_OFF') > closing.indexOf('ROOF_CLOSED'));
    assert.deepEqual(Object.keys(macros), ['openPlan','closePlan']);
});

test('offline editor adds a macro and reloads a draft without enabling start', async () => {
    const {readFileSync} = await import('node:fs');
    const {runInNewContext} = await import('node:vm');
    class Element {
        style = {};
        children = [];
        append(...items) { this.children.push(...items); }
        replaceChildren(...items) { this.children = items; }
        add(option) { this.append(option); }
        setAttribute() {}
        click() {}
    }
    const root = new URL('../../crac_cloud/static/',import.meta.url);
    const html = readFileSync(new URL('scheduler.html',root),'utf8');
    const nodes = Object.fromEntries([...html.matchAll(/id="(\w+)"/g)].map(m=>[m[1],new Element()]));
    nodes.name.value = 'Night';
    const storage = new Map();
    let download;
    const context = {
        Blob, URL:{createObjectURL(blob){ download = blob; return 'blob:test'; }},
        setTimeout:()=>{},
        schedulerPlan:scheduler, location:{protocol:'file:'}, Option:Element, confirm:()=>true,
        localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},
        document:{getElementById:id=>nodes[id],createElement:()=>new Element()},
    };
    context.schedulerGantt = runInNewContext(readFileSync(new URL('js/scheduler-gantt.js',root),'utf8')+'\nschedulerGantt',context);
    context.schedulerApi = runInNewContext(readFileSync(new URL('js/scheduler-api.js',root),'utf8')+'\nschedulerApi',context);
    runInNewContext(readFileSync(new URL('js/scheduler.js',root),'utf8'),context);
    nodes.configured.names = {mount:'Mount Simulator'};
    nodes.openPlan.onclick();
    nodes.save.onclick();
    nodes.add.onclick();
    nodes.load.onclick();
    assert.equal(nodes.steps.children.length,scheduler.preset('openPlan',['mount']).length);
    assert.ok(nodes.start.disabled && nodes.validate.disabled);
    nodes.exportMacro.onclick();
    const text = await download.text();
    assert.ok(!text.includes('Mount Simulator'));
    const count = nodes.steps.children.length;
    const before = [...storage];
    nodes.macroFile.files = [download];
    await nodes.macroFile.onchange();
    await nodes.macroFile.onchange();
    assert.equal(nodes.steps.children.length,count*3);
    assert.equal(nodes.ganttChart.children.length,1+count*3);
    assert.ok(nodes.save.disabled && nodes.start.disabled);
    nodes.macroFile.files = [new Blob(['{'])];
    await nodes.macroFile.onchange();
    assert.match(nodes.macroStatus.textContent,/non riuscita/);
    assert.equal(nodes.steps.children.length,count*3);
    assert.deepEqual([...storage],before);
    runInNewContext(readFileSync(new URL('js/scheduler.js',root),'utf8'),context);
    assert.equal(nodes.steps.children.length,0);
    nodes.add.onclick();
    const source = 'var sequence = new Sequence();\nsequence.capture_batch(2, 3);\nsequence.start();';
    const js = name => Object.assign(new Blob([source]),{name});
    nodes.ainPosition.value = '0';
    nodes.ainFiles.files = [js('M42.js'),js('M31.js')];
    await nodes.ainFiles.onchange();
    assert.equal(nodes.steps.children.length,3);
    assert.equal(nodes.ganttChart.children[1].className,'ganttLine ganttRow ain');
    assert.equal(nodes.steps.children[0].className,'ainStep');
    nodes.ainFiles.files = [js('M42.js'),js('wrong.txt')];
    await nodes.ainFiles.onchange();
    assert.equal(nodes.steps.children.length,3);
    nodes.steps.children[2].children[0].children.at(-1).children.at(-1).onclick();
    nodes.exportMacro.onclick();
    const portable = scheduler.readMacro(await download.text());
    assert.deepEqual(portable.rows.map(r=>r.filename),['M42.js','M31.js']);
    assert.ok(portable.rows.every(r=>r.wait && r.source===source));
    const pick = nodes.steps.children[0].children[0].children[0];
    pick.checked = true;
    pick.onchange();
    assert.ok(nodes.selectAll.indeterminate);
    assert.equal(nodes.ganttChart.children.length,3);
    context.confirm = () => false;
    nodes.deleteSelected.onclick();
    assert.equal(nodes.steps.children.length,2);
    context.confirm = () => true;
    nodes.deleteSelected.onclick();
    assert.equal(nodes.steps.children.length,1);
    nodes.exportMacro.onclick();
    assert.equal(scheduler.readMacro(await download.text()).rows[0].filename,'M31.js');
    nodes.add.onclick();
    const enabled = nodes.steps.children[1].children[0].children[1].children[1];
    enabled.checked = false;
    enabled.oninput();
    nodes.selectAll.checked = true;
    nodes.selectAll.onchange();
    assert.equal(nodes.selectedCount.textContent,'2 di 2 selezionate');
    assert.equal(nodes.ganttChart.children.length,2);
    nodes.deleteSelected.onclick();
    assert.equal(nodes.steps.children.length,0);
    assert.ok(nodes.selectAll.disabled && nodes.deleteSelected.disabled && nodes.ganttBody.hidden);
    assert.deepEqual([...storage],before);
});

test('INDIGO presets place configured roles between power and CRaC polling', () => {
    const keys = ['mount','camera','filterwheel','focuser'];
    const opening = scheduler.preset('openPlan',keys);
    const closing = scheduler.preset('closePlan',keys);
    assert.deepEqual(opening, [
        'button:TELE_SWITCH:TURN_ON','button:CCD_SWITCH:TURN_ON','DELAY',
        'indigo_agent:MOUNT:connect','indigo_agent:CAMERA:connect','indigo_agent:FILTERWHEEL:connect',
        'indigo_agent:FOCUSER:connect','INDIGO_AVAILABLE','telescope:TELESCOPE_CONNECT','CONNECTED',
        'roof:OPEN','ROOF_OPENED','curtains:ENABLE',
    ]);
    assert.ok(opening.indexOf('telescope:TELESCOPE_CONNECT') > opening.indexOf('indigo_agent:MOUNT:connect'));
    assert.ok(closing.indexOf('indigo_agent:MOUNT:disconnect') > closing.indexOf('ROOF_CLOSED'));
    assert.ok(closing.indexOf('indigo_agent:MOUNT:disconnect') > closing.indexOf('telescope:TELESCOPE_DISCONNECT'));
    assert.ok(!opening.includes('indigo_agent:GUIDER:connect'));
    assert.deepEqual(scheduler.preset('openPlan'), macros.openPlan);

});

test('opening preset waits for the mount boot before connecting', () => {
    const rows = scheduler.presetRows('openPlan',['mount']);
    const delay = rows.findIndex(r => r.kind === 'DELAY');
    assert.ok(delay > rows.findIndex(r => r.kind === 'button:CCD_SWITCH:TURN_ON'));
    assert.ok(delay < rows.findIndex(r => r.kind === 'indigo_agent:MOUNT:connect'));
    assert.equal(rows[delay].seconds,20);
    assert.equal(row('DELAY').seconds,60);
    assert.ok(!scheduler.presetRows('closePlan',['mount']).some(r => r.kind === 'DELAY'));
    const {plan,errors} = compile('Apertura Osservatorio',rows);
    assert.deepEqual(errors,[]);
    assert.deepEqual(plan.steps[2],{wait:{delay_seconds:20}});
});

test('condition timeouts are limited to 20-300 seconds, delays are free', () => {
    assert.equal(row('PARKED').seconds,60);
    assert.equal(row('DELAY').seconds,60);
    for (const seconds of [10,301,1.5]) {
        const {errors} = compile('T',[{...row('PARKED'),seconds}]);
        assert.equal(errors.length,1);
    }
    for (const seconds of [20,300]) {
        const {errors} = compile('T',[{...row('PARKED'),seconds}]);
        assert.deepEqual(errors,[]);
    }
    assert.deepEqual(compile('T',[{...row('DELAY'),seconds:10}]).errors,[]);
    assert.throws(() => scheduler.readMacro(JSON.stringify({format:'crac.macro',version:1,name:'T',
        actions:[{kind:'PARKED',seconds:900,transition:false}]})));
});

test('each INDIGO role has independent connect and disconnect actions', () => {
    const rows = Object.keys(scheduler.roles).flatMap(key=>
        [true,false].map(flag=>row(scheduler.deviceAction(key,flag))));
    const result = compile('INDIGO',rows);
    assert.deepEqual(result.errors,[]);
    assert.equal(new Set(result.plan.steps.map(s=>s.command.indigo_agent.device+':'+s.command.indigo_agent.connect)).size,12);
});

test('shutdown confirms roof before disconnect, releases roles and closes the mirror before power off', () => {
    const keys = ['mount','camera','filterwheel','focuser','guide_camera','guider'];
    assert.deepEqual(scheduler.preset('closePlan',keys), [
        'telescope:PARK_POSITION','PARKED','curtains:DISABLE','CURTAINS_DOWN','SAFE_POSITION',
        'roof:CLOSE','ROOF_CLOSED','telescope:TELESCOPE_DISCONNECT',
        'indigo_agent:GUIDER:disconnect','indigo_agent:GUIDE_CAMERA:disconnect',
        'indigo_agent:FOCUSER:disconnect','indigo_agent:FILTERWHEEL:disconnect',
        'indigo_agent:CAMERA:disconnect','indigo_agent:MOUNT:disconnect',
        'cover_mirror:CLOSE_COVER_MIRROR','MIRROR_CLOSED',
        'button:TELE_SWITCH:TURN_OFF','button:CCD_SWITCH:TURN_OFF',
    ]);
});

test('closePlan closes the mirror before power off, unless the catalog has none', () => {
    const keys = ['mount','camera'];
    const withMirror = scheduler.preset('closePlan',keys);
    const close = withMirror.indexOf('cover_mirror:CLOSE_COVER_MIRROR');
    assert.ok(close > withMirror.indexOf('telescope:TELESCOPE_DISCONNECT'));
    assert.equal(withMirror[close+1],'MIRROR_CLOSED');
    assert.equal(withMirror[close+2],'button:TELE_SWITCH:TURN_OFF');
    const withoutMirror = scheduler.preset('closePlan',keys,false);
    assert.ok(!withoutMirror.some(k=>k.startsWith('cover_mirror')||k.startsWith('MIRROR')));
    assert.equal(withoutMirror.length,withMirror.length-2);
});

test('portable macros preserve parameters and skip inactive rows', () => {
    const rows = [
        {...row('TIME'),time:'2030-01-01T04:10'},
        {...row('DELAY'),seconds:'45'},
        {...row('PARKED'),transition:true},
        {...row('telescope:FLAT_POSITION'),autolight:true},
        row('MANUAL'), row(scheduler.deviceAction('camera',true)),
        {...row('roof:CLOSE'),enabled:false},
    ];
    const macro = scheduler.readMacro(scheduler.writeMacro('Test',rows));
    assert.deepEqual(compile(macro.name,macro.rows,0),compile('Test',rows,0));
    assert.equal(macro.rows.length,6);
});

test('reject unsupported formats, invalid fields and unknown actions atomically', () => {
    const data = JSON.parse(scheduler.writeMacro('Test',[row('telescope:FLAT_POSITION')]));
    const read = obj => scheduler.readMacro(JSON.stringify(obj));
    assert.throws(()=>read({...data,version:2}));
    assert.throws(()=>read({...data,version:3}));
    for (const action of [{kind:'__proto__'}, {kind:'UNKNOWN'}, {kind:'telescope:PARK_POSITION',autolight:1},
        {kind:'DELAY',seconds:0}, {kind:'TIME',time:'2026-02-31T12:15'},
        {kind:'indigo_agent:CAMERA:connect',device:'CCD'}, {kind:'MANUAL',seconds:5,transition:true}]) {
        assert.throws(()=>read({...data,actions:[...data.actions,action]}));
    }
});

test('timeline uses only active waits and absolute targets for elapsed time', async () => {
    const {readFileSync} = await import('node:fs');
    const {runInNewContext} = await import('node:vm');
    const source = readFileSync(new URL('../../crac_cloud/static/js/scheduler-gantt.js',import.meta.url),'utf8');
    const {layout} = runInNewContext(source+'\nschedulerGantt',{schedulerPlan:scheduler});
    const rows = [row('DELAY'), {...row('DELAY'),enabled:false}, row('telescope:PARK_POSITION'), row('PARKED'),
        {...row('TIME'),time:'2031-01-02T00:01:00Z'},row('DELAY')];
    const now = Date.parse('2031-01-01T23:59:00Z');
    const result = layout(rows,now);
    assert.equal(result.total,180);
    assert.deepEqual(Array.from(result.items,i=>i.index),[0,2,3,4,5]);
    assert.deepEqual(Array.from(result.items,i=>i.end),[60,60,60,120,180]);
    assert.equal(result.items[2].type,'condition');
    assert.equal(layout(rows,now+120000).items[3].type,'invalid');
    assert.equal(layout([{...row('DELAY'),seconds:0}]).items[0].type,'invalid');
});

test('Ain background batches require a matching wait before power or another script', () => {
    const source='var sequence = new Sequence();\nsequence.wait(5);\nsequence.start();';
    const item=scheduler.ainRow('night.js',source,false);
    const finish=row('AIN_FINISHED');
    const off=row('button:CCD_SWITCH:TURN_OFF');
    for (const invalid of [[item],[finish],[item,off,finish],[item,item,finish]])
        assert.ok(compile('test',invalid).errors.length);
    const macro=scheduler.readMacro(scheduler.writeMacro('test',[item,row('DELAY'),finish,off]));
    const result=compile(macro.name,macro.rows);
    assert.deepEqual(result.errors,[]);
    assert.equal(result.plan.steps[0].ain.background,true);
    assert.equal(result.plan.steps[2].wait.condition,'AIN_FINISHED');
    assert.throws(()=>scheduler.ainRow('bad.js','alert(1)'));
});

test('live Gantt follows active steps, frozen pause, actual durations and completion', async () => {
    const {readFileSync} = await import('node:fs');
    const {runInNewContext} = await import('node:vm');
    const source = readFileSync(new URL('../../crac_cloud/static/js/scheduler-gantt.js',import.meta.url),'utf8');
    const {layout,position} = runInNewContext(source+'\nschedulerGantt',{schedulerPlan:scheduler});
    const rows = [row('DELAY'), {...row('DELAY'),enabled:false},row('telescope:PARK_POSITION'),
        {...row('DELAY'),seconds:40}];
    const model = layout(rows,0);
    const run = {state:'RUNNING',step_number:1,step_fraction:.5};
    assert.equal(position(model,true,run),.3);
    assert.equal(position(model,false,run),1/6);
    run.state='PAUSED';
    assert.equal(position(model,true,run),.3);
    delete run.step_fraction;
    run.step_number=2;
    assert.equal(position(model,false,run),.5);
    assert.equal(position(model,true,run),.6);
    run.step_number=3;
    run.step_fraction=.25;
    assert.equal(position(model,true,run),.7);
    run.state='COMPLETED';
    assert.equal(position(model,true,run),1);
    assert.equal(position(model,false,run),1);
});

test('Scheduler INDIGO retains a group and its position across JSON export', () => {
    const tasks=['A','B'].map(n=>({filename:n+'.task',source:'// @task '+n}));
    const group=scheduler.taskRow(tasks);
    const rows=[row('button:FLAT_LIGHT:TURN_OFF'),group,row('telescope:PARK_POSITION')];
    const restored=scheduler.readMacro(scheduler.writeMacro('Test',rows));
    const result=compile('Test',restored.rows);
    assert.deepEqual(result.errors,[]);
    assert.deepEqual(result.plan.steps[1].ain.tasks,tasks);
    assert.equal(result.plan.steps.length,3);
    assert.throws(()=>scheduler.taskRow([tasks[0],tasks[0]]));
    assert.throws(()=>scheduler.taskRow([]));
});

test('online poll keeps the last known run when the read fails', async () => {
    const {readFileSync} = await import('node:fs');
    const {runInNewContext} = await import('node:vm');
    class Element {
        style = {};
        children = [];
        textContent = '';
        disabled = false;
        append(...items) { this.children.push(...items); }
        replaceChildren(...items) { this.children = items; }
        add(option) { this.append(option); }
        setAttribute() {}
        click() {}
    }
    const root = new URL('../../crac_cloud/static/',import.meta.url);
    const html = readFileSync(new URL('scheduler.html',root),'utf8');
    const nodes = Object.fromEntries([...html.matchAll(/id="(\w+)"/g)].map(m=>[m[1],new Element()]));
    nodes.name.value = 'Night';
    let next;
    let fail = false;
    const run = {run_id:'r1',state:'RUNNING',name:'Night',step_number:1,detail:'Park'};
    const context = {
        Blob, URL:{createObjectURL(){ return 'blob:test'; }},
        setTimeout:(fn)=>{ next = fn; },
        schedulerPlan:scheduler, location:{protocol:'http:'}, Option:Element, confirm:()=>true,
        crypto:{getRandomValues:arr=>arr.fill(1)}, AbortSignal,
        fetch:async path => fail
            ? {ok:false,status:504,json:async()=>({detail:'late'})}
            : {ok:true,json:async()=> path==='/scheduler/current' ? run : {valid:true,errors:[],warnings:[]}},
        localStorage:{getItem:()=>null,setItem:()=>{}},
        document:{getElementById:id=>nodes[id],createElement:()=>new Element()},
    };
    context.schedulerGantt = runInNewContext(readFileSync(new URL('js/scheduler-gantt.js',root),'utf8')+'\nschedulerGantt',context);
    context.schedulerApi = runInNewContext(readFileSync(new URL('js/scheduler-api.js',root),'utf8')+'\nschedulerApi',context);
    runInNewContext(readFileSync(new URL('js/scheduler.js',root),'utf8'),context);
    for (let i=0;i<20 && !nodes.status.textContent.includes('Night');i++)
        await new Promise(r=>setImmediate(r));
    assert.match(nodes.status.textContent,/Night/);
    assert.ok(!nodes.stop.disabled);
    fail = true;
    await next();
    for (let i=0;i<20;i++) await new Promise(r=>setImmediate(r));
    assert.match(nodes.status.textContent,/non raggiungibile/);
    assert.ok(!nodes.stop.disabled);
});
