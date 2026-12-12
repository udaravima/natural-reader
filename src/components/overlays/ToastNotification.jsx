import { Zap } from 'lucide-react';

export default function ToastNotification({ message, darkMode, onClose }) {
    if (!message) return null;

    return (
        <div role="status" className="fixed top-20 left-1/2 -translate-x-1/2 z-[200] w-max max-w-[min(34rem,94vw)]">
            <div className={`px-3 sm:px-6 py-2 rounded-xl shadow-2xl border ${darkMode ? 'bg-amber-900/90 border-amber-700 text-amber-100' : 'bg-amber-50 border-amber-300 text-amber-800'} flex items-center gap-3`}>
                <Zap size={18} className="text-amber-500" />
                <span className="font-medium text-sm break-words min-w-0">{message}</span>
                <button
                    onClick={onClose}
                    aria-label="Dismiss notification"
                    className="ml-2 opacity-60 hover:opacity-100 transition-opacity"
                >
                    ✕
                </button>
            </div>
        </div>
    );
}
