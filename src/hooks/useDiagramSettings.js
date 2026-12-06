import { useEffect } from 'react';
import { apiFetch } from '../utils/apiFetch';
import { setLabelMode } from '../utils/mermaidRenderer';

/**
 * The label style diagrams draw with (GET /v1/settings/diagrams, the admin's Deployment
 * setting). Fetched once when `enabled` (the same signed-in condition as the deployment
 * defaults) and handed to the diagram renderer, which the diagrams read from directly.
 * Any failure means plain SVG labels, which every browser draws; a diagram that is already
 * waiting for the answer stops waiting then too.
 */
export function useDiagramSettings(apiHost, apiPort, enabled) {
    useEffect(() => {
        if (!enabled) return undefined;
        let cancelled = false;
        (async () => {
            let htmlLabels = false;
            try {
                const res = await apiFetch(apiHost, apiPort, '/v1/settings/diagrams');
                if (res.ok) htmlLabels = (await res.json())?.html_labels === true;
            } catch { /* plain labels */ }
            if (!cancelled) setLabelMode(htmlLabels);
        })();
        return () => { cancelled = true; };
    }, [enabled, apiHost, apiPort]);
}
