'use strict';
(() => {
    const el = id => document.getElementById(id);
    const offline = location.protocol === 'file:';
    const sample = globalThis.cracDemoCatalog;
    const demoKey = 'crac.indigo.demo.v1';
    const inputs = new Map();
    let catalog, busy = false;

    function display(data) {
        catalog = data;
        inputs.clear();
        for (const group of ['mountGroup','imagerGroup','guideGroup']) el(group).replaceChildren();
        const names = {};
        for (const slot of data.slots) {
            const selected = slot.selected || '';
            if (selected) names[slot.key] = selected;
            const options = slot.choices || [];
            const row = document.createElement('div');
            row.className = 'device-row';
            const label = document.createElement('label');
            label.textContent = schedulerPlan.roles[slot.key];
            const desc = document.createElement('small');
            desc.textContent = slot.agent + ' · ' + slot.property;
            label.append(desc);
            const select = document.createElement('select');
            label.htmlFor = select.id = 'device-' + slot.key;
            select.add(new Option('Non configurato',''));
            for (const name of options) select.add(new Option(name,name));
            if (selected && !options.includes(selected)) {
                select.add(new Option(selected + ' · non rilevato', selected));
            }
            select.value = selected;
            select.disabled = slot.key === 'mount' || !!data.running || !data.online;
            if (slot.key !== 'mount') inputs.set(slot.key,select);
            const state = document.createElement('span');
            state.textContent = slot.state + ' · ' + (slot.assigned && slot.assigned !== 'NONE'
                ? slot.assigned : 'Nessuna assegnazione');
            if (slot.state !== 'Ok' || (selected && !options.includes(selected))) state.className = 'warn';
            row.append(label,select,state);
            el(slot.key === 'mount' ? 'mountGroup' : ['guide_camera','guider'].includes(slot.key)
                ? 'guideGroup' : 'imagerGroup').append(row);
        }
        el('deviceState').textContent = offline ? 'Anteprima offline · dati dei simulatori'
            : data.running ? 'Sequenza attiva · sola lettura'
            : data.online ? 'Elenco aggiornato da INDIGO' : 'Agent non disponibili';
        el('configured').revision = data.revision;
        el('configured').names = names;
        el('configured').textContent = (offline ? 'Demo · ' : data.mock_without_mirror ? 'Test senza specchio · ' : 'INDIGO · ') +
            (Object.values(names).join(' · ') || 'Nessun dispositivo configurato');
        el('configured').onchange();
    }

    async function request(selection) {
        if (offline) {
            if (!sample) throw Error('Avvia CRaC Cloud per leggere i dispositivi INDIGO.');
            if (selection) localStorage.setItem(demoKey,JSON.stringify(selection.names));
            const saved = JSON.parse(localStorage.getItem(demoKey) || '{}');
            return {...sample,slots:sample.slots.map(s=>({...s,selected:saved[s.key] ?? s.selected}))};
        }
        const response = await fetch('/scheduler/devices', {
            method:selection ? 'POST' : 'GET', signal:AbortSignal.timeout(9000),
            headers:{'Content-Type':'application/json'}, body:JSON.stringify(selection),
        });
        const data = await response.json();
        if (!response.ok) throw Error(data.detail || 'Server non disponibile');
        return data;
    }

    async function update(save=false) {
        if (busy) return;
        busy = true;
        el('saveDevices').disabled = el('refreshDevices').disabled = true;
        el('deviceResult').textContent = '';
        try {
            let selection;
            if (save) {
                const names = Object.fromEntries([...inputs].map(([key,input])=>[key,input.value]));
                const values = Object.values(names).filter(Boolean);
                if (values.length !== new Set(values).size) {
                    throw Error('Scegli dispositivi diversi per ciascun ruolo.');
                }
                selection = {names,revision:catalog.revision};
            }
            el('deviceState').textContent = save ? 'Salvataggio…' : 'Lettura dispositivi…';
            display(await request(selection));
            if (save) el('deviceResult').textContent = offline
                ? 'Scelte demo salvate solo nel browser.' : 'Scelte salvate sul server. Nessun comando inviato.';
        } catch (error) {
            el('deviceResult').textContent = error.message;
            el('deviceState').textContent = 'Verifica le impostazioni';
            if (!save) {
                catalog = null;
                el('configured').revision = '';
                el('configured').names = {};
                el('configured').onchange();
                el('configured').textContent = 'INDIGO · elenco non disponibile';
            }
        } finally {
            busy = false;
            el('refreshDevices').disabled = false;
            el('saveDevices').disabled = !catalog?.online || !!catalog.running;
        }
    }

    function navigate() {
        const settings = location.hash === '#dispositivi';
        el('settings').hidden = !settings;
        el('editor').hidden = settings;
        if (settings || !catalog) update();
    }
    el('refreshDevices').onclick = () => update();
    el('saveDevices').onclick = () => update(true);
    window.addEventListener('hashchange', navigate);
    navigate();
})();
