'use strict';
// The one place where the /scheduler routes are called. Classic script for
// scheduler.html (also opened from file://), global for the ES modules,
// module.exports for the node tests.
const schedulerApi = (() => {
    async function call(path, body) {
        const response = await fetch('/scheduler/' + path, {
            method: body ? 'POST' : 'GET', cache: 'no-store',
            headers: {'Content-Type': 'application/json'}, signal: AbortSignal.timeout(9000),
            body: JSON.stringify(body),
        });
        const data = await response.json();
        if (!response.ok) {
            const error = Error(typeof data.detail === 'string' && data.detail
                ? data.detail : 'Scheduler non disponibile');
            error.status = response.status;
            throw error;
        }
        return data;
    }
    return {call};
})();
if (typeof globalThis !== 'undefined') globalThis.schedulerApi = schedulerApi;
if (typeof module !== 'undefined') module.exports = schedulerApi;
