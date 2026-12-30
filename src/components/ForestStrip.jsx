/**
 * The forest of the chosen look (useTheme's `scene`; none in Classic, or with the forest switched off). It has a page
 * of its own in a frame, so taking it off the screen gives its WebGL context back. Without WebGL it stays hidden.
 */
export default function ForestStrip({ scene, className = '' }) {
    if (!scene) return null;
    return (
        <iframe className={`forest ${className}`} src={scene} title="Forest landscape" aria-hidden="true" tabIndex={-1}
            onLoad={(event) => {
                const frame = event.currentTarget;
                frame.hidden = !frame.contentDocument?.documentElement.dataset.forest;
            }} />
    );
}
