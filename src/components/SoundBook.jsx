// The two page edges double as a waveform at small sizes.
export default function SoundBook({ className }) {
    return (
        <svg aria-hidden="true" className={className} viewBox="0 0 120 84" fill="none" stroke="currentColor" strokeLinecap="round">
            {[-1, 1].map(side => (
                <g key={side} transform={`translate(60 0) scale(${side} 1)`}>
                    <path d="M0 75 Q22 61 53 64 V24" strokeWidth="5" />
                    {[23, 15, 10, 7, 9].map((y, i) => (
                        <path key={y} d={`M${6 + i * 9} ${y} v43`} strokeWidth="6"
                            stroke={i === 4 ? 'var(--color-violet-400)' : undefined} />
                    ))}
                </g>
            ))}
        </svg>
    );
}
