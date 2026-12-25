'use strict';
const schedulerGantt = (() => {
    function duration(seconds) {
        const h = Math.floor(seconds/3600), m = Math.floor(seconds/60)%60, s = Math.round((seconds%60)*1000)/1000;
        return [h && h+' h',m && m+' min',s && s+' s'].filter(Boolean).join(' ') || '0 s';
    }

    // Only fixed waits advance the lower bound. A timeout can pause the plan.
    function layout(rows, now = Date.now()) {
        const items = [];
        let cursor = now;
        rows.forEach((row,index) => {
            if (!row.enabled) return;
            const start = cursor;
            const seconds = Number(row.seconds);
            const valid = Number.isInteger(seconds) && seconds > 0 && seconds <= 4294967295;
            let type = 'command', value = '';
            if (row.kind === 'AIN') {
                type = 'ain';
                value = row.wait ? 'Attendi fine' : 'In parallelo';
            } else if (row.kind === 'TIME') {
                const target = Date.parse(row.time);
                if (Number.isFinite(target) && target > cursor) {
                    type = 'absolute';
                    cursor = target;
                    value = new Date(target).toLocaleString('it-IT',{
                        day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'
                    });
                } else {
                    type = 'invalid';
                    value = 'Verifica orario';
                }
            } else if (row.kind === 'DELAY' || Object.hasOwn(schedulerPlan.conditions,row.kind)) {
                if (!valid) {
                    type = 'invalid';
                    value = 'Verifica secondi';
                } else if (row.kind === 'DELAY') {
                    type = 'delay';
                    value = duration(seconds);
                    cursor += seconds*1000;
                } else {
                    type = 'condition';
                    value = 'Timeout ' + duration(seconds);
                }
            }
            items.push({index,type,value,start:(start-now)/1000,end:(cursor-now)/1000});
        });
        return {items,total:(cursor-now)/1000};
    }

    function node(tag, name, text) {
        const element = document.createElement(tag);
        element.className = name;
        if (text !== undefined) element.textContent = text;
        return element;
    }

    let view;
    function position({items,total}, timed, run) {
        if (!items.length) return null;
        if (run.state === 'COMPLETED') return 1;
        if (!run.step_number) return 0;
        const i = run.step_number - 1;
        const item = items[i];
        if (!item) return null;
        const fraction = Math.max(0,Math.min(1,run.step_fraction ?? 0.5));
        if (timed && total) return (item.start + fraction*(item.end-item.start))/total;
        return (i+fraction)/items.length;
    }

    function update(run) {
        const chart = document.getElementById('ganttChart');
        const live = document.getElementById('ganttLive');
        const pos = view && run ? position(view, view.timed, run) : null;
        live.hidden = pos == null;
        if (pos == null) {
            chart.className = '';
            return;
        }
        const {items,lines} = view;
        const index = run.step_number - 1;
        const state = {RUNNING:'In corso',PAUSED:'In pausa',FAILED:'Errore',
            STOPPED:'Interrotta',COMPLETED:'Completata'}[run.state];
        const active = run.state === 'COMPLETED' ? null : lines[index];
        if (view.active && view.active !== active) view.active.removeAttribute('aria-current');
        if (active) active.setAttribute('aria-current','step');
        view.active = active;
        chart.className = 'tracking ' + run.state;
        chart.style.setProperty('--sweep', (pos*100)+'%');
        const action = items[index] && 'Azione ' + (items[index].index+1);
        live.textContent = [state,action,run.detail].filter(Boolean).join(' · ');
    }

    function render(rows, labels, timed, run = null) {
        const el = id => document.getElementById(id);
        const now = Number(run?.started_unix_ms) || Math.floor(Date.now()/1000)*1000;
        const {items,total} = layout(rows,now);
        const invalid = items.some(item => item.type === 'invalid');
        const count = items.length;
        const summary = count + (count === 1 ? ' azione attiva' : ' azioni attive');
        el('ganttSummary').textContent = summary + (invalid ? ' · Verifica i dati' :
            total ? ' · Attesa minima ' + duration(total) : '');
        el('ganttEmpty').hidden = !!count;
        el('ganttBody').hidden = !count;
        el('ganttTime').disabled = !total || invalid;
        timed = timed && total > 0 && !invalid;
        el('ganttOrder').setAttribute('aria-pressed',String(!timed));
        el('ganttTime').setAttribute('aria-pressed',String(timed));
        const chart = el('ganttChart');
        chart.replaceChildren();
        view = {items,total,timed,lines:[]};
        el('ganttNow').disabled = !!run;
        if (!count) return update(null);
        const clock = new Date(now).toLocaleTimeString('it-IT');
        el('ganttNote').textContent = timed
            ? (run ? 'Avvio alle ' : 'Partenza ipotizzata alle ') + clock + ' · I tempi minimi escludono la durata dei comandi e delle conferme. Il timeout non è una durata prevista.'
            : 'Una colonna per azione, senza scala temporale. Seleziona una riga per modificarla.';
        const axis = node('div','ganttLine ganttAxis');
        axis.append(node('span','ganttTitle',timed ? 'Tempo dalla partenza' : 'Ordine di esecuzione'));
        const ruler = node('div','ganttTrack');
        const divisions = timed ? 4 : Math.min(count,6);
        for (let k=0;k<=(timed ? divisions : divisions-1);k++) {
            const step = divisions === 1 ? 0 : Math.round(k*(count-1)/(divisions-1));
            const position = timed ? k/divisions : (step+.5)/count;
            const label = timed ? '+'+duration(Math.round(total*k/divisions*100)/100) : String(items[step].index+1);
            const tick = node('span','ganttTick',label);
            if (!timed) tick.style.transform = 'translateX(-50%)';
            tick.style.left = (position*100)+'%';
            ruler.append(tick);
        }
        axis.append(ruler);
        chart.append(axis);
        items.forEach(({index,type,value,start,end},i) => {
            const row = rows[index];
            const title = (row.filename || labels[row.kind] || row.kind).replace(/^WAIT · /,'');
            const line = node('button','ganttLine ganttRow '+type);
            line.type = 'button';
            const name = node('span','ganttTitle');
            name.append(node('b','',String(index+1).padStart(2,'0')),node('span','',title));
            if (value) name.append(node('small','',value));
            const track = node('span','ganttTrack');
            const mark = node('span','ganttMark');
            const bar = type === 'delay' || type === 'absolute';
            const left = timed ? start/total : (i+(bar ? .08 : .5))/count;
            mark.style.left = (left*100)+'%';
            if (bar) mark.style.width = (100*(timed ? (end-start)/total : .84/count))+'%';
            track.append(mark);
            line.append(name,track);
            line.title = [title,value,timed && 'Inizio minimo +' + duration(start)].filter(Boolean).join(' · ');
            line.onclick = () => {
                const target = el('steps').children[index];
                target.scrollIntoView({block:'center'});
                target.querySelector('select').focus({preventScroll:true});
            };
            view.lines.push(line);
            chart.append(line);
        });
        update(run);
    }
    return {layout,render,position,update};
})();
