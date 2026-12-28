import { enableCommand } from './command_lock.js';
import { roofApi } from './api.js';

const actions = {
    QUICK_OPEN: ['quick-open', 'openPlan', 'Apertura Osservatorio', 'Osservatorio in apertura', 'Osservatorio Aperto'],
    QUICK_CLOSE: ['quick-close', 'closePlan', 'Chiusura Osservatorio', 'Osservatorio in chiusura', 'Osservatorio Chiuso'],
};

export function initQuickActions(planTools, api = globalThis.schedulerApi) {
    const request = api.call;
    const el = id => document.getElementById(id);
    const error = el('quick-error');
    let pending = false;
    let generation = 0;

    function display(run, roofStatus) {
        const active = ['RUNNING','PAUSED'].includes(run.state);
        for (const [key,[id,,idle,moving,done]] of Object.entries(actions)) {
            const button = el(id);
            const matching = run.name === idle;
            const transition = matching && active;
            const completed = matching && run.state === 'COMPLETED'
                && run.available_action !== key
                && roofStatus === (key === 'QUICK_OPEN' ? 'ROOF_OPENED' : 'ROOF_CLOSED');
            button.dataset.phase = transition ? 'moving' : completed ? 'done' : 'idle';
            button.textContent = transition ? moving : completed ? done : idle;
            enableCommand(button, !pending && !active && run.available_action === key);
        }
        const state = {RUNNING:'In corso', PAUSED:'In pausa', FAILED:'Errore', STOPPED:'Interrotta'};
        const progress = state[run.state] && [run.name, state[run.state],
            run.step_number && 'Azione ' + run.step_number, run.detail].filter(Boolean).join(' · ');
        el('quick-state').textContent = [progress,run.quick_message].filter(Boolean).join(' · ')
            || 'Comandi rapidi non disponibili';
    }

    async function refresh() {
        const token = ++generation;
        const [run, roof] = await Promise.all([
            request('current').catch(e => ({
                quick_message: e.status === 504 ? e.message : e.name === 'TypeError' ? 'Scheduler non raggiungibile' :
                    e.name === 'TimeoutError' ? 'Stato dello Scheduler in ritardo' :
                    'Scheduler non raggiungibile · ' + e.message,
            })),
            roofApi.getStatus(),
        ]);
        if (token !== generation || pending) return;
        display(run, roof.status);
    }

    async function launch(key) {
        const [id,preset,name] = actions[key];
        if (pending || el(id).disabled) return;
        pending = true;
        generation++;
        error.textContent = '';
        display({name, state:'RUNNING', quick_message:'Verifica dispositivi…'});
        try {
            const catalog = await request('devices');
            const keys = catalog.slots.filter(slot => slot.selected).map(slot => slot.key);
            if (!keys.includes('mount') || !catalog.revision)
                throw Error('Verifica la montatura in Impostazioni.');
            if (key === 'QUICK_OPEN' && catalog.mock_without_mirror) {
                const mount = catalog.slots.find(slot => slot.key === 'mount');
                if (!mount.choices?.includes(mount.selected)) {
                    error.textContent = 'Apertura non avviata. Mount Agent non espone ' + mount.selected
                        + '. Verifica porta e driver INDIGO. Rilevati: ' + (mount.choices?.join(', ') || 'nessuno');
                    return;
                }
            }
            const rows = planTools.preset(preset,keys,!catalog.mock_without_mirror).map(planTools.row);
            const {plan,errors} = planTools.compile(name,rows);
            if (errors.length) throw Error(errors.join(' '));
            plan.device_revision = catalog.revision;
            // Start validates the full plan and rechecks the shortcut atomically.
            const request_id = Array.from(crypto.getRandomValues(new Uint8Array(16)),
                b => b.toString(16).padStart(2,'0')).join('');
            await request('start',{plan,request_id,quick_action:key});
        } catch (e) {
            error.textContent = 'Avvio non confermato. Controlla lo Scheduler. ' + e.message;
        } finally {
            pending = false;
            await refresh();
        }
    }

    for (const [key,[id]] of Object.entries(actions)) el(id).onclick = () => launch(key);
    async function poll() {
        try {
            if (!pending) await refresh();
        } finally {
            setTimeout(poll,3000);
        }
    }
    return poll();
}
