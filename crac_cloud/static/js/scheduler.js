'use strict';
(() => {
    const {row, commands, conditions, macros, compile} = schedulerPlan;
    const el = id => document.getElementById(id);
    const offline = location.protocol === 'file:';
    const key = 'crac.scheduler.drafts.v1';
    let rows = [], approved = '', run = null, busy = false, revision = 0;
    const plan = () => {
        const result = compile(el('name').value, rows);
        if (result.plan.steps.some(s => s.ain || s.command?.action.startsWith('INDIGO_'))) {
            if (el('configured').revision) result.plan.device_revision = el('configured').revision;
            else if (!offline) result.errors.push('Aggiorna i dispositivi in Impostazioni.');
        }
        return result;
    };
    const message = text => { el('result').textContent = text; };
    const labels = {TIME:'WAIT · Data e ora', DELAY:'WAIT · Secondi', ...commands};
    for (const [k,v] of Object.entries(conditions)) labels[k] = 'WAIT · ' + v;
    el('zone').textContent = 'Orari del browser · ' + Intl.DateTimeFormat().resolvedOptions().timeZone +
        ' · Le azioni deselezionate sono escluse. Le macro vengono aggiunte in fondo.';
    function controls() {
        const active = run && ['RUNNING','PAUSED'].includes(run.state);
        el('start').disabled = busy || !run || active || !approved;
        el('validate').disabled = offline || busy;
        el('stop').disabled = busy || !active;
        el('pause').disabled = busy || run?.state !== 'RUNNING';
        el('resume').disabled = busy || run?.state !== 'PAUSED';
    }
    let timed = false;
    // Tie the chart to the exact accepted plan, never just its editable name.
    let tracked = null;
    const chart = () => {
        if (tracked) tracked.matches = tracked.snapshot === JSON.stringify(plan().plan);
        schedulerGantt.render(rows,labels,timed,tracked?.matches ? tracked.run : null);
    };
    el("ganttOrder").onclick = () => { timed = false; chart(); };
    el("ganttTime").onclick = () => { timed = true; chart(); };
    el("ganttNow").onclick = chart;
    function changed() {
        chart();
        revision++;
        approved = '';
        message('');
        const {errors,warnings} = plan();
        el('warnings').replaceChildren(...[...errors,...warnings].map(text => {
            const li = document.createElement('li');
            li.textContent = text;
            return li;
        }));
        controls();
    }
    const imported = new WeakSet();
    // Selection belongs to the editor only, independent of enabled steps.
    const selected = new WeakSet();
    const boxes = new Map();
    const all = el('selectAll');
    const remove = el('deleteSelected');
    function updateSelection() {
        let count = 0;
        for (const [r,box] of boxes) {
            box.checked = selected.has(r);
            if (box.checked) count++;
        }
        all.disabled = !rows.length;
        all.checked = count > 0 && count === rows.length;
        all.indeterminate = count > 0 && count < rows.length;
        remove.disabled = !count;
        el('selectedCount').textContent = count + ' di ' + rows.length + ' selezionate';
    }
    all.onchange = () => {
        for (const r of rows) {
            if (all.checked) selected.add(r);
            else selected.delete(r);
        }
        updateSelection();
    };
    remove.onclick = () => {
        const count = rows.filter(r => selected.has(r)).length;
        if (!count) return;
        const what = count === 1 ? 'l’azione selezionata' : 'le ' + count + ' azioni selezionate';
        if (!confirm('Eliminare ' + what + ' dall’editor? Le bozze salvate e la sequenza in esecuzione restano invariate.')) return;
        rows = rows.filter(r => !selected.has(r));
        el('ainPosition').value = '';
        el('macroStatus').textContent = '';
        draw();
    };
    function draw() {
        boxes.clear();
        el('save').disabled = rows.some(r => imported.has(r));
        el('storage').textContent = el('save').disabled
            ? 'La sequenza contiene azioni importate. Per conservarla usa Esporta macro.' : '';
        const position = el('ainPosition');
        const previous = position.value;
        position.replaceChildren(new Option('In fondo',''), ...rows.map((r,i) =>
            new Option('Prima di ' + (i+1) + ' · ' + (r.filename || labels[r.kind]),String(i))));
        position.value = previous && Number(previous) < rows.length ? previous : '';
        el('steps').replaceChildren();
        rows.forEach((r,i) => {
            const li = document.createElement('li');
            const line = document.createElement('div');
            line.className = 'row';
            li.append(line);
            el('steps').append(li);
            function field(label, type, prop) {
                const wrap = document.createElement('label');
                const input = document.createElement('input');
                input.type = type;
                const attr = type === 'checkbox' ? 'checked' : 'value';
                input[attr] = r[prop];
                if (type === 'number') input.min = 1;
                input.oninput = () => { r[prop] = input[attr]; changed(); };
                wrap.append(label + ' ', input);
                line.append(wrap);
            }
            const box = document.createElement('input');
            box.type = 'checkbox';
            box.className = 'selectAction';
            box.title = 'Seleziona azione ' + (i+1) + ' per eliminarla';
            box.setAttribute('aria-label',box.title);
            box.onchange = () => {
                if (box.checked) selected.add(r);
                else selected.delete(r);
                updateSelection();
            };
            boxes.set(r,box);
            line.append(box);
            field('Attivo','checkbox','enabled');
            const select = document.createElement('select');
            select.setAttribute('aria-label','Operazione ' + (i+1));
            for (const [k,v] of Object.entries(labels)) select.add(new Option(v,k));
            if (r.kind === 'AIN') {
                li.className = 'ainStep';
                select.add(new Option('INDIGO · ' + r.filename,'AIN'));
                select.disabled = true;
                select.title = r.filename;
            }
            select.value = r.kind;
            select.onchange = () => {
                rows[i] = {...row(select.value), enabled:r.enabled};
                if (imported.has(r)) imported.add(rows[i]);
                if (selected.has(r)) selected.add(rows[i]);
                draw();
            };
            line.append(select);
            if (r.kind === 'AIN') {
                if (!r.tasks) field('Attendi completamento','checkbox','wait');
                const details = document.createElement('details');
                const summary = document.createElement('summary');
                summary.textContent = 'Mostra istruzioni';
                const code = document.createElement('pre');
                code.textContent = r.tasks ? r.tasks.map(t=>t.filename+'\n'+t.source).join('\n\n') : r.source;
                if (r.tasks) {
                    summary.textContent = 'Task · attesa fino al completamento';
                    r.tasks.forEach((task,index) => {
                        const entry = document.createElement('div');
                        entry.textContent = task.filename+' ';
                        if (r.tasks.length > 1) {
                            const remove = document.createElement('button');
                            remove.textContent = 'Rimuovi Task';
                            remove.onclick = () => {
                                Object.assign(r,schedulerPlan.taskRow(r.tasks.filter((_,i)=>i!==index)),{enabled:r.enabled});
                                draw();
                            };
                            entry.append(remove);
                        }
                        details.append(entry);
                    });
                }
                details.append(summary,code);
                li.append(details);
            }
            if (r.kind === 'TIME') field('Data e ora','datetime-local','time');
            if (r.kind === 'DELAY') field('Secondi','number','seconds');
            if (Object.hasOwn(conditions,r.kind)) {
                field('Timeout (s)','number','seconds');
                if (!['MANUAL','AIN_FINISHED'].includes(r.kind)) field('Nuova transizione','checkbox','transition');
            }
            if (['PARK','FLAT'].includes(r.kind)) field('AutoLight','checkbox','autolight');
            const tools = document.createElement('div');
            tools.className = 'tools';
            for (const [caption,offset,title] of [['↑',-1,'Sposta su'],['↓',1,'Sposta giù'],['×',0,'Rimuovi']]) {
                const btn = document.createElement('button');
                btn.textContent = caption;
                btn.title = title;
                btn.setAttribute('aria-label',title + ' azione ' + (i+1));
                btn.disabled = !rows[i+offset];
                btn.onclick = () => {
                    rows.splice(i,1);
                    if (offset) rows.splice(i+offset,0,r);
                    draw();
                };
                tools.append(btn);
            }
            line.append(tools);
        });
        updateSelection();
        changed();
    }
    el('configured').onchange = () => {
        for (const key of Object.keys(schedulerPlan.roles)) {
            for (const value of [true,false]) {
                const kind = schedulerPlan.deviceAction(key,value);
                labels[kind] = commands[kind] + ' · ' + (el('configured').names[key] || 'Da configurare');
            }
        }
        draw();
    };
    el('name').oninput = changed;
    for (const id of Object.keys(macros)) {
        el(id).onclick = () => {
            const devices = el('configured').names || {};
            if (!devices.mount) {
                message('Aggiorna Impostazioni dispositivi e verifica il nome della montatura.');
                return;
            }
            const keys = Object.keys(devices);
            rows.push(...schedulerPlan.preset(id,keys).map(row));
            draw();
        };
    }
    el('add').onclick = () => { rows.push(row('TIME')); draw(); };
    const fileInput = el('macroFile');
    const report = text => { el('macroStatus').textContent = text; };
    const taskFiles = el('taskFiles');
    el('importTasks').onclick = () => taskFiles.click();
    taskFiles.onchange = async () => {
        const files = Array.from(taskFiles.files);
        taskFiles.value = '';
        if (!files.length) return;
        const before = revision;
        const position = el('ainPosition').value;
        try {
            if (rows.length >= 500 || files.length > 32 || files.reduce((n,f)=>n+f.size,0)>256*1024)
                throw Error('Limite di 500 azioni, 32 Task o 256 KiB superato.');
            const group = schedulerPlan.taskRow(await Promise.all(files.map(async file =>
                ({filename:file.name,source:await file.text()}))));
            if (before !== revision) throw Error('La sessione è cambiata. Ripeti l’importazione.');
            rows.splice(position === '' ? rows.length : Number(position),0,group);
            el('ainPosition').value = '';
            draw();
            report(group.filename+' · Verifica sul server prima di avviare.');
        } catch (e) { report('Importazione non riuscita. '+e.message); }
    };
    const ainFiles = el('ainFiles');
    el('importAin').onclick = () => ainFiles.click();
    ainFiles.onchange = async () => {
        const files = Array.from(ainFiles.files);
        ainFiles.value = '';
        if (!files.length) return;
        const before = revision;
        const index = el('ainPosition').value;
        const offset = index === '' ? rows.length : Number(index);
        el('importAin').disabled = true;
        try {
            if (files.length + rows.length > 500 || files.reduce((n,f)=>n+f.size,0)>256*1024)
                throw Error('Superato il limite di 500 azioni o 256 KiB.');
            const additions = await Promise.all(files.map(async file =>
                schedulerPlan.ainRow(file.name,await file.text())));
            if (before !== revision) throw Error('La sequenza è cambiata. Ripeti l’importazione.');
            rows.splice(offset,0,...additions);
            el('ainPosition').value = '';
            draw();
            report('Sequenze INDIGO inserite: ' + additions.length + ' · Prima posizione: ' + (offset+1) + '.');
        } catch (e) {
            report('Importazione non riuscita. ' + e.message);
        } finally {
            el('importAin').disabled = false;
        }
    };
    el('importMacro').onclick = () => fileInput.click();
    fileInput.onchange = async () => {
        const file = fileInput.files[0];
        fileInput.value = '';
        if (!file) return;
        el('importMacro').disabled = true;
        try {
            if (file.size > 256 * 1024) throw Error('File troppo grande (massimo 256 KiB).');
            const macro = schedulerPlan.readMacro(await file.text());
            if (rows.length + macro.rows.length > 500) throw Error('La sequenza supererebbe 500 azioni.');
            if (!rows.length) el('name').value = macro.name;
            for (const r of macro.rows) imported.add(r);
            rows.push(...macro.rows);
            draw();
            report('Macro «' + macro.name + '» aggiunta. Azioni importate: ' + macro.rows.length +
                '. Controlla dispositivi, orari e ordine prima di avviare.');
        } catch (e) {
            report('Importazione non riuscita. ' + e.message);
        } finally {
            el('importMacro').disabled = false;
        }
    };
    el('exportMacro').onclick = () => {
        try {
            const name = el('name').value.trim();
            if (!name || !rows.some(r => r.enabled)) throw Error('Inserisci un nome e attiva almeno un’azione.');
            const text = schedulerPlan.writeMacro(name,rows);
            if (new Blob([text]).size > 256*1024) throw Error('Macro oltre 256 KiB. Dividi la sessione prima di esportare.');
            const link = document.createElement('a');
            link.href = URL.createObjectURL(new Blob([text],{type:'application/json'}));
            link.download = name.replace(/[^\p{L}\p{N}_ -]/gu,'_') + '.json';
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href),1000);
            report('Download richiesto per ' + link.download);
        } catch (e) {
            report('Esportazione non riuscita. ' + e.message);
        }
    };
    function drafts(action) {
        try {
            const saved = new Map(JSON.parse(localStorage.getItem(key) || '[]'));
            const name = el('name').value.trim();
            if (action === 'save') {
                if (!name) throw Error('Nome mancante');
                if (saved.has(name) && !confirm('Sostituire la bozza ' + name + '?')) return;
                saved.set(name,rows);
                localStorage.setItem(key,JSON.stringify([...saved]));
                el('storage').textContent = 'Bozza salvata in questo browser.';
            }
            if (action === 'load') {
                if (rows.length && !confirm('Sostituire le azioni in modifica?')) return;
                el('name').value = el('saved').value;
                rows = saved.get(el('saved').value);
                draw();
                el('storage').textContent = 'Bozza caricata.';
                return;
            }
            el('saved').replaceChildren(...[...saved.keys()].map(k => new Option(k,k)));
            if (saved.has(name)) el('saved').value = name;
            el('load').disabled = !saved.size;
        } catch {
            el('storage').textContent = 'Controlla il nome e la disponibilità dello spazio locale.';
        }
    }
    for (const id of ['save','load']) el(id).onclick = () => drafts(id);
    async function api(path, body) {
        const res = await fetch('/scheduler/' + path, {
            method:body ? 'POST' : 'GET', signal:AbortSignal.timeout(9000),
            headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
        });
        const data = await res.json();
        if (!res.ok) throw Error(typeof data.detail === 'string' ? data.detail : 'Richiesta rifiutata');
        return data;
    }
    function status(data) {
        run = data;
        if (tracked && data && data.run_id !== tracked.run.run_id) {
            tracked = null;
            chart();
        } else if (tracked && data) {
            tracked.run = data;
            if (tracked.matches) schedulerGantt.update(data);
        } else if (tracked?.matches && !data) {
            el('ganttLive').textContent = 'Collegamento interrotto · Ultima posizione confermata';
        }
        el('status').textContent = data ? [data.name, data.state || 'IDLE',
            data.step_number && 'Azione ' + data.step_number, data.detail].filter(Boolean).join(' · ')
            : 'Solo bozze · Scheduler non disponibile';
        controls();
    }
    let generation = 0, pollTimer;
    async function poll() {
        if (offline) return status(null);
        const token = generation;
        if (!busy) {
            try {
                const data = await api('current');
                if (token === generation) status(data);
            } catch (e) {
                // Keep the last known run: clearing it would disarm
                // Stop/Pause/Resume while a sequence may still be running.
                if (token === generation && run)
                    el('status').textContent = 'Scheduler non raggiungibile · ' + e.message;
                else if (token === generation) status(null);
            }
        }
        if (token === generation) pollTimer = setTimeout(poll,run?.state === 'RUNNING' ? 1000 : 4000);
    }
    async function submit(action) {
        const {plan:payload,errors} = plan();
        const snapshot = JSON.stringify(payload);
        const version = revision;
        if (['validate','start'].includes(action) && errors.length) return changed();
        if (action === 'start' && (snapshot !== approved ||
            !confirm('Avviare ' + payload.name + ' con ' + payload.steps.length + ' azioni attive?'))) return;
        if (action === 'stop' && !confirm('Arrestare la sequenza in corso?')) return;
        busy = true;
        clearTimeout(pollTimer);
        generation++;
        controls();
        try {
            if (action === 'validate') {
                approved = '';
                const result = await api('validate',payload);
                if (version !== revision) return;
                if (result.valid && !result.errors?.length) approved = snapshot;
                message([approved ? 'Sequenza valida' : 'Sequenza rifiutata',
                         ...result.errors || [], ...result.warnings || []].join('\n'));
            } else {
                approved = '';
                const data = action === 'start'
                    ? await api('start',{plan:payload,request_id:Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2,'0')).join('')})
                    : await api('control',{run_id:run.run_id,action:action.toUpperCase()});
                if (action === 'start' && data.run_id) {
                    tracked = {snapshot,run:data};
                    chart();
                }
                status(data);
                message('');
            }
        } catch (e) {
            approved = '';
            // Do not clear run here either: the last known state stays visible
            // and the Stop/Pause/Resume controls keep their enabled state.
            message(e.message);
        } finally {
            busy = false;
            controls();
            pollTimer = setTimeout(poll,250);
        }
    }
    for (const id of ['validate','start','pause','resume','stop']) el(id).onclick = () => submit(id);
    drafts();
    draw();
    poll();
})();
