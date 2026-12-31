import '@testing-library/jest-dom/vitest';
import { configure } from '@testing-library/react';

// How long findBy* and waitFor keep looking before they fail. Testing Library's default is 1 s, and a test
// that renders a long list (People's "Show more" adds 50 rows to 50) can take longer than that in jsdom on a
// busy or small machine (CI's runner has 4 cores) while the code is fine. A wait still ends the moment its
// condition holds, so a passing run is no slower; only a real failure takes the full 5 s to report.
configure({ asyncUtilTimeout: 5000 });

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
