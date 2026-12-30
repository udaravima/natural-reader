/* global __EXTENSION_DOWNLOADS__ */
import { Download } from 'lucide-react';

export default function ExtensionDownloads({ theme }) {
    const { vscode, chrome } = __EXTENSION_DOWNLOADS__;
    return (
        <div className="space-y-4 text-sm leading-relaxed">
            <p>Read aloud in other apps using your Natural Reader server.</p>
            {vscode && (
                <Package theme={theme} title="Visual Studio Code" file={vscode}>
                    In Extensions, open the … menu and choose <strong>Install from VSIX</strong>.
                    Select the downloaded file. Set <strong>Natural Reader Server Url</strong> in Settings.
                    Open a Markdown file, run <strong>Natural Reader: Read File</strong> and press Play in the sidebar.
                </Package>
            )}
            <Package theme={theme} title="Google Chrome" file={chrome}>
                Extract the ZIP into a folder you can keep. Open <code>chrome://extensions</code>,
                enable Developer mode and choose <strong>Load unpacked</strong>. Select the extracted
                folder and set the server URL in the extension options.
            </Package>
            <p className={theme.textSecondary}>
                If your server requires sign-in, create a token with only <strong>Read aloud</strong> under
                Settings → Access tokens. Enter it in Chrome’s extension options or run
                <strong> Natural Reader: Set Access Token</strong> in VS Code. Use HTTPS for remote servers.
            </p>
        </div>
    );
}

function Package({ theme, file, title, children }) {
    return (
        <section className={`rounded-xl border p-4 space-y-3 ${theme.border} ${theme.bgSecondary}`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="font-bold">{title} <span className={`font-normal ${theme.textMuted}`}>v{file.version}</span></h3>
                <a className="inline-flex items-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold px-3 py-2"
                   href={import.meta.env.BASE_URL + file.fileName} download={file.name}>
                    <Download size={16} aria-hidden="true" />
                    Download {file.name.split('.').pop().toUpperCase()} · {Math.ceil(file.bytes / 1024)} KB
                </a>
            </div>
            <p className={theme.textSecondary}>{children}</p>
            <details className={`text-xs ${theme.textMuted}`}>
                <summary className="cursor-pointer">SHA-256 checksum</summary>
                <code className="block mt-2 break-all select-all">{file.sha256}</code>
            </details>
        </section>
    );
}
