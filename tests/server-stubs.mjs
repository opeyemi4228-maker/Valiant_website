// Background work is held back, not run; no external services in tests. A test
// that wants it runs `queued` itself (see call-push.test.mjs).
export const queued = [];
export function after(work) { if (typeof work === 'function') queued.push(work); }
