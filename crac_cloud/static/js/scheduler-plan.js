'use strict';
const schedulerPlan = (() => {
    const commands = {
        TELE_POWER_ON:'Alimentatore telescopio ON', TELE_POWER_OFF:'Alimentatore telescopio OFF',
        CCD_POWER_ON:'Alimentatore CCD ON', CCD_POWER_OFF:'Alimentatore CCD OFF',
        CONNECT:'Connetti telescopio CRaC', DISCONNECT:'Disconnetti telescopio CRaC',
        PARK:'Park da CRaC se necessario', FLAT:'Porta in Flat', PANEL_ON:'Pannello Flat ON', PANEL_OFF:'Pannello Flat OFF',
        MIRROR_OPEN:'Apri specchio', MIRROR_CLOSE:'Chiudi specchio', ROOF_OPEN:'Apri tetto',
        ROOF_CLOSE:'Chiudi tetto', CURTAINS_ENABLE:'Attiva tende', CURTAINS_DISABLE:'Disattiva tende',
    };
    const roles = {
        mount:'Montatura', camera:'Camera di ripresa', filterwheel:'Ruota portafiltri',
        focuser:'Fuocheggiatore', guide_camera:'Camera guida', guider:'Uscita di guida',
    };
    function deviceAction(key, connect) {
        return 'INDIGO_' + key.toUpperCase() + (connect ? '_CONNECT' : '_DISCONNECT');
    }
    for (const [key,label] of Object.entries(roles)) {
        commands[deviceAction(key,true)] = 'INDIGO · Connetti · ' + label;
        commands[deviceAction(key,false)] = 'INDIGO · Disconnetti · ' + label;
    }
    const conditions = {
        INDIGO_AVAILABLE:'Disponibilità su INDIGO', CONNECTED:'Connessione CRaC',
        INDIGO_DISCONNECTED:'Disconnessione da INDIGO', PARKED:'Park completato',
        FLAT_POSITION:'Posizione Flat', SAFE_POSITION:'Posizione sicura', TRACKING:'Tracking attivo',
        UNTRACKED:'Tracking disattivato', ROOF_OPENED:'Tetto aperto', ROOF_CLOSED:'Tetto chiuso',
        MIRROR_OPENED:'Specchio aperto', MIRROR_CLOSED:'Specchio chiuso',
        CURTAINS_DOWN:'Tende abbassate', MANUAL:'Conferma manuale', AIN_FINISHED:'Completamento sequenza INDIGO',
    };
    const macros = {
        openPlan:['TELE_POWER_ON','CCD_POWER_ON',
                  'INDIGO_AVAILABLE','CONNECT','CONNECTED','ROOF_OPEN','ROOF_OPENED','CURTAINS_ENABLE'],
        closePlan:['PARK','PARKED','CURTAINS_DISABLE','CURTAINS_DOWN','SAFE_POSITION',
                   'ROOF_CLOSE','ROOF_CLOSED','DISCONNECT',
                   'TELE_POWER_OFF','CCD_POWER_OFF'],
    };
    function preset(id, selected = []) {
        const kinds = [...macros[id]];
        const keys = Object.keys(roles).filter(key => selected.includes(key));
        if (id === 'openPlan') {
            kinds.splice(kinds.indexOf('INDIGO_AVAILABLE'),0,...keys.map(k => deviceAction(k,true)));
        }
        if (id === 'closePlan') {
            kinds.splice(kinds.indexOf('TELE_POWER_OFF'),0,
                         ...keys.reverse().map(k => deviceAction(k,false)));
        }
        return kinds;
    }
    const hints = {
        TELE_POWER_ON:'Connetti i dispositivi INDIGO dopo l’accensione degli alimentatori.',
        TIME:'Controlla data, fuso e orario anche nello Scheduler INDIGO.',
        FLAT:'Verifica che INDIGO abbia terminato le riprese LIGHT prima del Flat.',
        PANEL_ON:'Lascia tempo a CRaC per accendere il pannello prima delle riprese Flat.',
        PARKED:'Se INDIGO esegue il PARK a fine riprese, attendi il suo completamento prima di avviare la chiusura.',
        INDIGO_DISCONNECTED:'Mantieni INDIGO connesso fino alla conferma di chiusura del tetto.',
        ROOF_CLOSE:'Verifica gli ingombri anche durante tracking e PARK a tetto chiuso.',
    };
    function row(kind) {
        return {kind, enabled:true, seconds:kind === 'DELAY' ? 60 : 900,
                time:'', transition:false, autolight:false, ...(kind === 'AIN' ? {filename:'',source:'',wait:true} : {})};
    }
    function taskRow(tasks) {
        if (!Array.isArray(tasks) || !tasks.length || tasks.length > 32)
            throw Error('Seleziona da 1 a 32 Task.');
        const names = new Set();
        for (const t of tasks) {
            if (typeof t?.filename !== 'string' || !/^[^/\\\x00-\x1f]{1,120}\.task$/i.test(t.filename)
                || typeof t.source !== 'string' || new Blob([t.source]).size > 65536)
                throw Error('File .task non valido o oltre 64 KiB.');
            const name = t.source.match(/^\s*\/\/[ \t]*@task[ \t]+(.+)$/m)?.[1].trim();
            if (!name || names.has(name.toLowerCase())) throw Error('Nome @task assente o duplicato in '+t.filename);
            names.add(name.toLowerCase());
        }
        return {...row('AIN'), tasks, filename:'Scheduler · '+tasks.length+' Task', wait:true};
    }
    function ainRow(filename, source, wait = true) {
        if (typeof filename !== 'string' || !/^[^/\\\x00-\x1f]{1,120}\.js$/i.test(filename)
            || typeof source !== 'string' || typeof wait !== 'boolean'
            || new Blob([source]).size > 65536)
            throw Error('Scegli un file .js di Ain fino a 64 KiB.');
        const lines = source.split(/\r?\n/).map(s=>s.trim()).filter(s=>s && !s.startsWith('//'));
        if (lines.length < 3 || !/^(var|const|let)\s+sequence\s*=\s*new Sequence\(\);$/.test(lines[0])
            || lines.at(-1) !== 'sequence.start();')
            throw Error('Formato Ain non riconosciuto in ' + filename);
        return {...row('AIN'),filename,source,wait};
    }
    function compile(name, rows, now = Date.now()) {
        const errors = [], warnings = new Set(), steps = [];
        let earliest = now, pendingAin = false;
        if (!name.trim()) errors.push('Inserisci un nome.');
        rows.forEach((r, i) => {
            if (!r.enabled) return;
            const fail = msg => errors.push('Azione ' + (i+1) + ' · ' + msg);
            const k = r.kind;
            if (pendingAin && (k === 'AIN' || Object.hasOwn(commands,k)))
                fail('Aggiungi WAIT · Completamento sequenza INDIGO prima del comando.');
            if (k === 'AIN') {
                if (r.tasks) {
                    try {
                        const group = taskRow(r.tasks);
                        steps.push({ain:{filename:group.filename,tasks:group.tasks}});
                    } catch (e) { fail(e.message); }
                    return;
                }
                try { ainRow(r.filename,r.source,r.wait); } catch (e) { fail(e.message); return; }
                steps.push({ain:{filename:r.filename,source:r.source,background:!r.wait}});
                pendingAin = !r.wait;
                return;
            }
            if (k === 'AIN_FINISHED') {
                if (!pendingAin) fail('Nessuna sequenza INDIGO in attesa.');
                pendingAin = false;
            }
            if (Object.hasOwn(hints,k)) warnings.add(hints[k]);
            if (Object.hasOwn(commands,k)) {
                const command = {action:k};
                if (['PARK','FLAT'].includes(k)) command.autolight = !!r.autolight;
                steps.push({command});
                return;
            }
            const wait = {};
            if (k === 'TIME') {
                const ms = Date.parse(r.time);
                if (!Number.isFinite(ms) || ms <= earliest) fail('Orario mancante, passato o incompatibile con le attese precedenti.');
                else earliest = ms;
                wait.until_unix_ms = String(ms);
            } else {
                const seconds = Number(r.seconds);
                if (!Number.isInteger(seconds) || seconds < 1 || seconds > 4294967295) fail('Inserisci secondi interi positivi.');
                if (k === 'DELAY') {
                    wait.delay_seconds = seconds;
                    earliest += seconds * 1000;
                } else if (Object.hasOwn(conditions,k)) {
                    wait.condition = k;
                    wait.timeout_seconds = seconds;
                    wait.require_transition = !['MANUAL','AIN_FINISHED'].includes(k) && !!r.transition;
                } else fail('Operazione sconosciuta.');
            }
            steps.push({wait});
        });
        if (pendingAin) errors.push('Manca WAIT · Completamento sequenza INDIGO.');
        if (!steps.length) errors.push('Aggiungi almeno un’azione attiva.');
        return {plan:{name:name.trim(), steps}, errors, warnings:[...warnings]};
    }
    // Portable macros contain logical roles and local wall times only.
    function readMacro(text) {
        let data;
        try { data = JSON.parse(text); }
        catch { throw Error('JSON non valido.'); }
        if (data?.format !== 'crac.macro' || data.version !== 1 ||
            Object.keys(data).length !== 4 || typeof data.name !== 'string' ||
            !data.name.trim() || data.name.length > 80 || /[\x00-\x1f]/.test(data.name) ||
            !Array.isArray(data.actions) || !data.actions.length || data.actions.length > 500)
            throw Error('Formato o versione della macro non validi. Servono da 1 a 500 azioni.');
        const rows = data.actions.map((a,i) => {
            const invalid = () => { throw Error('Azione ' + (i+1) + ' non valida nella macro.'); };
            const k = a?.kind;
            if (typeof k !== 'string') invalid();
            if (k === 'INDIGO_TASKS') {
                if (Object.keys(a).length !== 2) invalid();
                return taskRow(a.tasks);
            }
            if (k === 'AIN') {
                if (Object.keys(a).length !== 4 || typeof a.wait !== 'boolean') invalid();
                return ainRow(a.filename,a.source,a.wait);
            }
            const r = row(k);
            const fields = ['kind'];
            if (k === 'TIME') {
                fields.push('time');
                if (typeof a.time !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(a.time) ||
                    !Number.isFinite(Date.parse(a.time+'Z')) ||
                    new Date(a.time+'Z').toISOString().slice(0,16) !== a.time || a.time.startsWith('0000')) invalid();
            } else if (k === 'DELAY' || Object.hasOwn(conditions,k)) {
                fields.push('seconds');
                if (!Number.isInteger(a.seconds) || a.seconds < 1 || a.seconds > 4294967295) invalid();
                if (!['DELAY','MANUAL','AIN_FINISHED'].includes(k)) fields.push('transition');
            } else if (['PARK','FLAT'].includes(k)) fields.push('autolight');
            else if (!Object.hasOwn(commands,k)) invalid();
            if (Object.keys(a).length !== fields.length) invalid();
            for (const field of fields) {
                if (typeof a[field] !== typeof r[field]) invalid();
                r[field] = a[field];
            }
            return r;
        });
        return {name:data.name.trim(), rows};
    }
    function writeMacro(name, rows) {
        const actions = rows.filter(r => r.enabled).map(r => {
            const kind = r.kind;
            if (kind === 'AIN' && r.tasks) return {kind:'INDIGO_TASKS',tasks:r.tasks};
            if (kind === 'AIN') return {kind,filename:r.filename,source:r.source,wait:r.wait};
            if (kind === 'TIME') return {kind,time:r.time};
            if (['DELAY','MANUAL','AIN_FINISHED'].includes(kind)) return {kind,seconds:Number(r.seconds)};
            if (Object.hasOwn(conditions,kind)) return {kind,seconds:Number(r.seconds),transition:r.transition};
            if (['PARK','FLAT'].includes(kind)) return {kind,autolight:r.autolight};
            return {kind};
        });
        const text = JSON.stringify({format:'crac.macro',version:1,name:name.trim(),actions},null,2);
        readMacro(text);
        return text;
    }
    return {taskRow, ainRow, commands, conditions, macros, roles, deviceAction, preset, row, compile, readMacro, writeMacro};
})();
if (typeof module !== 'undefined') module.exports = schedulerPlan;
