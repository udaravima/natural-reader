import '@testing-library/jest-dom/vitest';
import { configure, getConfig } from '@testing-library/react';

// How long findBy* and waitFor keep looking before they fail. Testing Library's default is 1 s, and a test
// that renders a long list (People's "Show more" adds 50 rows to 50) can take longer than that in jsdom on a
// busy or small machine (CI's runner has 4 cores) while the code is fine. A wait still ends the moment its
// condition holds, so a passing run is no slower; only a real failure takes the full 5 s to report.
configure({ asyncUtilTimeout: 5000 });

// After "wait until A shows", let React finish what it is still drawing. The library only pauses for a 1 ms timer: a
// fast machine draws the rest first, a slow one (CI) doesn't, and a test that then reads B fails at random. React
// draws in setImmediate turns, so waiting some turns is enough at any speed. Taken here, before a test fakes timers.
const nextTurn = globalThis.setImmediate;
const { asyncWrapper } = getConfig();
configure({
  asyncWrapper: (wait) => asyncWrapper(async () => {
    const found = await wait();
    for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => { nextTurn(resolve); });
    return found;
  }),
});

// jsdom has <dialog> but not its methods. (Some test files run without jsdom.) As a browser does, opening one puts the
// focus on its first control, whether the page wants that or not, and closing it gives the focus back.
if (typeof HTMLDialogElement !== 'undefined') {
    const cameFrom = new WeakMap();
    HTMLDialogElement.prototype.showModal ??= function () {
        cameFrom.set(this, document.activeElement);
        this.open = true;
        this.querySelector('button:enabled, input:enabled, select:enabled, textarea:enabled, a[href], [tabindex]:not([tabindex="-1"])')?.focus();
    };
    HTMLDialogElement.prototype.close ??= function () {
        if (!this.open) return;
        this.open = false;
        cameFrom.get(this)?.focus?.();
    };
}

// jsdom has <canvas> but nothing to draw with, and says so on every call.
if (typeof HTMLCanvasElement !== 'undefined') HTMLCanvasElement.prototype.getContext = () => null;
