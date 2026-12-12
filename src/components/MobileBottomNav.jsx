import {
    Play, Pause, ChevronLeft, ChevronRight,
    SkipForward, SkipBack
} from 'lucide-react';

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
    handlePlayPause,
    skipToNextSentence,
    skipToPrevSentence,
    goToNextPage,
    goToPrevPage,
}) {
    if (!effectiveIsMobile || !hasDocument) return null;

    return (
        <nav aria-label="Reading controls" className={`mobile-playback shrink-0 ${theme.bgSecondary} border-t ${theme.border} px-2`}>
            <div className="flex items-center justify-around gap-1">
                {/* Previous Page */}
                <button
                    aria-label="Previous page"
                    onClick={goToPrevPage}
                    disabled={currentPage <= 1}
                    className={`p-3 rounded-xl transition-all ${currentPage <= 1 ? 'opacity-30' : theme.hover + ' ' + theme.textSecondary}`}
                >
                    <ChevronLeft size={18} />
                </button>

                {/* Previous Sentence */}
                <button
                    aria-label="Previous sentence"
                    onClick={skipToPrevSentence}
                    className={`p-3 rounded-xl ${theme.hover} ${theme.textSecondary}`}
                >
                    <SkipBack size={18} />
                </button>

                {/* Play/Pause */}
                <button
                    aria-label={isPlaying ? 'Pause reading' : 'Read aloud'}
                    onClick={handlePlayPause}
                    className={`p-3 rounded-full flex items-center justify-center transition-all ${isPlaying
                        ? 'bg-amber-700 text-white'
                        : 'bg-blue-600 text-white shadow-sm'
                        }`}
                >
                    {isPlaying ? <Pause size={20} /> : <Play size={20} className="ml-1" />}
                </button>

                {/* Next Sentence */}
                <button
                    aria-label="Next sentence"
                    onClick={skipToNextSentence}
                    className={`p-3 rounded-xl ${theme.hover} ${theme.textSecondary}`}
                >
                    <SkipForward size={18} />
                </button>

                {/* Next Page */}
                <button
                    aria-label="Next page"
                    onClick={goToNextPage}
                    disabled={currentPage >= numPages}
                    className={`p-3 rounded-xl transition-all ${currentPage >= numPages ? 'opacity-30' : theme.hover + ' ' + theme.textSecondary}`}
                >
                    <ChevronRight size={18} />
                </button>
            </div>

            {/* Progress Indicator */}
            <div className={`mt-0.5 mx-4 text-center text-xs font-semibold ${theme.textMuted}`}>
                Page {currentPage}/{numPages} {currentSentenceIndex >= 0 && `· ${currentSentenceIndex + 1}/${textItems.length} sentences`}
                {remaining && <span> · {remaining} left on page</span>}
            </div>
        </nav>
    );
}
