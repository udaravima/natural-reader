import { ChevronLeft, ChevronRight, SkipForward, SkipBack } from 'lucide-react';
import { voiceButton } from '../lib/voiceButtons';
import VoiceCanvas from './chat/VoiceCanvas';

const PLAY_HEIGHT = 44, PLAY_WIDEST = 112;      // pixels: with the four buttons beside it, a look fits a 320 px phone

/**
 * The Reader's controls on a phone. The play button is the look picked under Settings → Appearance and moves to the
 * voice that reads the page, as the read-aloud button and Talk do. `look`: { button, movement, player }.
 */
export default function MobileBottomNav({
    theme,
    effectiveIsMobile,
    hasDocument,
    currentPage,
    remaining,
    numPages,
    currentSentenceIndex,
    textItems,
    isPlaying,
    look = {},
    handlePlayPause,
    skipToNextSentence,
    skipToPrevSentence,
    goToNextPage,
    goToPrevPage,
}) {
    if (!effectiveIsMobile || !hasDocument) return null;
    const design = voiceButton(look.button), wide = design.width + (design.end ?? 0);
    const scale = Math.min(PLAY_HEIGHT / design.height, PLAY_WIDEST / wide);

    return (
        <nav aria-label="Reading controls" className={`mobile-playback shrink-0 ${theme.bgSecondary} border-t ${theme.border} px-2`}>
            <div className="flex items-center justify-around gap-1">
                {/* Previous Page */}
                <button
                    aria-label="Previous page"
                    onClick={goToPrevPage}
                    disabled={currentPage <= 1}
                    className={`relative z-[1] p-3 rounded-xl transition-all ${currentPage <= 1 ? 'opacity-30' : theme.hover + ' ' + theme.textSecondary}`}
                >
                    <ChevronLeft size={18} />
                </button>

                {/* Previous Sentence */}
                <button
                    aria-label="Previous sentence"
                    onClick={skipToPrevSentence}
                    className={`relative z-[1] p-3 rounded-xl ${theme.hover} ${theme.textSecondary}`}
                >
                    <SkipBack size={18} />
                </button>

                {/* Play/Pause */}
                <button
                    aria-label={isPlaying ? 'Pause reading' : 'Read aloud'}
                    onClick={handlePlayPause}
                    className="relative shrink-0 rounded-full"
                    style={{ width: wide * scale, height: PLAY_HEIGHT }}
                >
                    <VoiceCanvas design={design} colours={theme.voice} movement={look.movement} paused={!isPlaying}
                        player={look.player} scale={scale} alone />
                </button>

                {/* Next Sentence */}
                <button
                    aria-label="Next sentence"
                    onClick={skipToNextSentence}
                    className={`relative z-[1] p-3 rounded-xl ${theme.hover} ${theme.textSecondary}`}
                >
                    <SkipForward size={18} />
                </button>

                {/* Next Page */}
                <button
                    aria-label="Next page"
                    onClick={goToNextPage}
                    disabled={currentPage >= numPages}
                    className={`relative z-[1] p-3 rounded-xl transition-all ${currentPage >= numPages ? 'opacity-30' : theme.hover + ' ' + theme.textSecondary}`}
                >
                    <ChevronRight size={18} />
                </button>
            </div>

            {/* Progress Indicator */}
            <div className={`relative mt-0.5 mx-4 text-center text-xs font-semibold ${theme.textMuted}`}>
                Page {currentPage}/{numPages} {currentSentenceIndex >= 0 && `· ${currentSentenceIndex + 1}/${textItems.length} sentences`}
                {remaining && <span> · {remaining} left on page</span>}
            </div>
        </nav>
    );
}
