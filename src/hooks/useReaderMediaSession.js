import { useEffect, useEffectEvent } from 'react';

// The tab has one media session. Release it when another voice takes over.
// System controls may be visible on a locked phone, so omit document details.
export function useReaderMediaSession({ active, playing, toggle, stop }) {
    const onAction = useEffectEvent(action => {
        if (!active) return;
        if (action === 'stop') stop();
        else if ((action === 'play') !== playing) toggle();
    });

    useEffect(() => {
        const session = navigator.mediaSession;
        if (!active || !session?.setActionHandler) return;
        const installed = [];
        for (const action of ['play', 'pause', 'stop']) {
            try {
                session.setActionHandler(action, () => onAction(action));
                installed.push(action);
            } catch {
                // A browser may implement only some actions.
            }
        }
        if (typeof MediaMetadata === 'function') {
            session.metadata = new MediaMetadata({ title: 'Natural Reader' });
        }
        return () => {
            for (const action of installed) session.setActionHandler(action, null);
            session.metadata = null;
            session.playbackState = 'none';
        };
    }, [active]);

    useEffect(() => {
        if (active && navigator.mediaSession?.setActionHandler) {
            navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
        }
    }, [active, playing]);
}
