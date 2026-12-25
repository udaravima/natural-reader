import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { usePdfEngine } from './usePdfEngine';

vi.mock('../db', async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        saveBook: vi.fn(async () => true),
        getBook: vi.fn(async () => null),
        getRecentBooks: vi.fn(async () => []),
        updateBookMeta: vi.fn(async () => {}),
        deleteBook: vi.fn(async () => {}),
    };
});
vi.mock('pdfjs-dist', () => ({
    GlobalWorkerOptions: {},
    getDocument: vi.fn(),
    Util: { transform: vi.fn() },
}));
vi.mock('../utils/apiFetch', () => ({ apiFetch: vi.fn() }));
vi.mock('../utils/docHash', () => ({ forgetDocHash: vi.fn() }));

import { getBook, saveBook, setLibraryOwner } from '../db';
import { getDocument } from 'pdfjs-dist';
import { forgetDocHash } from '../utils/docHash';
import { apiFetch } from '../utils/apiFetch';
import { fetchDocFile } from '../lib/serverDocFile';
import { localProgressId, loadReadingProgress, saveReadingProgress } from './usePersistedState';

// Library → Open (App.jsx openServerDoc): fetch the stored bytes as a File,
// then open it through processFile exactly as a picked file — so it is saved
// to the local library under the Library's name and the reader shows it with
// the right type, and processFile's promise says when it's open.
describe('opening a server document', () => {
    // Reading positions belong to the signed-in user (see src/db.js).
    beforeEach(async () => { vi.clearAllMocks(); await setLibraryOwner('reader'); });

    it.each([
        ['text/markdown; charset=utf-8', 'Shared notes', 'markdown'],
        ['text/plain; charset=utf-8', 'plain.txt', 'text'],
    ])('%s opens as %s under the Library name', async (type, name, fileType) => {
        apiFetch.mockResolvedValue(new Response('# Title\n\nBody text here.', { status: 200, headers: { 'Content-Type': type } }));
        const { result } = renderHook(() => usePdfEngine({ scale: 1, setStatus: vi.fn(), setToastMessage: vi.fn() }));

        const file = await fetchDocFile('', '', 'a'.repeat(64), name);
        let opened;
        await act(async () => { opened = await result.current.processFile(file); });

        expect(opened).toEqual({ numPages: expect.any(Number) });
        expect(result.current.pdfFileName).toBe(name);
        expect(result.current.fileType).toBe(fileType);
        expect(saveBook).toHaveBeenCalledWith(file, { page: 1, sentenceIndex: -1 });
    });

    it('application/pdf opens through pdf.js and resolves with its page count', async () => {
        const doc = { numPages: 9, getOutline: vi.fn(async () => []) };
        getDocument.mockReturnValue({ promise: Promise.resolve(doc) });
        apiFetch.mockResolvedValue(new Response('%PDF-1.4', { status: 200, headers: { 'Content-Type': 'application/pdf' } }));
        const { result } = renderHook(() => usePdfEngine({ scale: 1, setStatus: vi.fn(), setToastMessage: vi.fn() }));

        const file = await fetchDocFile('', '', 'a'.repeat(64), 'Paper');
        let opened;
        await act(async () => { opened = await result.current.processFile(file); });

        expect(opened).toEqual({ numPages: 9 });
        expect(result.current.pdfFileName).toBe('Paper');
        expect(result.current.fileType).toBe('pdf');
        expect(saveBook).toHaveBeenCalledWith(file, { page: 1, sentenceIndex: -1 });
    });

    it('a PDF is released when another document replaces it, and when the reader goes away', async () => {
        const pdf = () => new Response('%PDF-1.4', { status: 200, headers: { 'Content-Type': 'application/pdf' } });
        const first = { numPages: 2, getOutline: vi.fn(async () => []), destroy: vi.fn(async () => {}) };
        const second = { numPages: 3, getOutline: vi.fn(async () => []), destroy: vi.fn(async () => {}) };
        getDocument.mockReturnValueOnce({ promise: Promise.resolve(first) })
            .mockReturnValueOnce({ promise: Promise.resolve(second) });
        const { result, unmount } = renderHook(() => usePdfEngine({ scale: 1, setStatus: vi.fn(), setToastMessage: vi.fn() }));

        apiFetch.mockResolvedValueOnce(pdf());
        const a = await fetchDocFile('', '', 'a'.repeat(64), 'One');
        await act(async () => { await result.current.processFile(a); });
        expect(first.destroy).not.toHaveBeenCalled();

        apiFetch.mockResolvedValueOnce(pdf());
        const b = await fetchDocFile('', '', 'b'.repeat(64), 'Two');
        await act(async () => { await result.current.processFile(b); });
        expect(first.destroy).toHaveBeenCalledTimes(1);   // without this every PDF opened stays parsed in the worker
        expect(second.destroy).not.toHaveBeenCalled();

        unmount();
        expect(second.destroy).toHaveBeenCalledTimes(1);
    });

    it('a PDF pdf.js cannot load resolves null', async () => {
        // A fresh rejected promise per call: one made up front would be an
        // unhandled rejection until the FileReader tick attaches a handler.
        getDocument.mockImplementation(() => ({ promise: Promise.reject(new Error('bad pdf')) }));
        const { result } = renderHook(() => usePdfEngine({ scale: 1, setStatus: vi.fn(), setToastMessage: vi.fn() }));
        let opened;
        await act(async () => { opened = await result.current.processFile(new File(['x'], 'x.pdf', { type: 'application/pdf' })); });
        expect(opened).toBeNull();
    });

    it('new bytes under a name drop any hash cached for that name, once they are saved', async () => {
        let finishSave;
        saveBook.mockImplementationOnce(() => new Promise((resolve) => { finishSave = resolve; }));
        const { result } = renderHook(() => usePdfEngine({ scale: 1, setStatus: vi.fn(), setToastMessage: vi.fn() }));
        let opening;
        act(() => { opening = result.current.processFile(new File(['hello'], 'same.txt', { type: 'text/plain' })); });
        await vi.waitFor(() => expect(saveBook).toHaveBeenCalled());
        // A hash taken while the write is in flight reads the old record, so
        // the name is forgotten only after the write lands.
        expect(forgetDocHash).not.toHaveBeenCalled();
        await act(async () => { finishSave(true); await opening; });
        expect(forgetDocHash).toHaveBeenCalledWith('same.txt');
    });

    it('a page set right after opening (a citation) keeps the saved sentence from taking over', async () => {
        // Saved position: page 2, sentence 1. The citation then goes to page 3.
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        try {
            const text = Array.from({ length: 60 }, (_, i) => `Sentence number ${i + 1}.`).join(' ');
            saveReadingProgress(localProgressId('cited.txt', text), 2, 1);
            const { result } = renderHook(() => usePdfEngine({ scale: 1, setStatus: vi.fn(), setToastMessage: vi.fn() }));
            await act(async () => { await result.current.processFile(new File([text], 'cited.txt', { type: 'text/plain' })); });
            expect(result.current.currentPage).toBe(2);
            act(() => { result.current.setCurrentPage(3); result.current.setCurrentSentenceIndex(-1); });
            act(() => { vi.advanceTimersByTime(600); });
            expect(result.current.currentPage).toBe(3);
            expect(result.current.currentSentenceIndex).toBe(-1);
        } finally {
            vi.useRealTimers();
        }
    });

    it('never applies the previous document’s sentence after a quick switch on page one', () => {
        vi.useFakeTimers();
        try {
            const { result } = renderHook(() => usePdfEngine({ scale: 1, setStatus: vi.fn(), setToastMessage: vi.fn() }));
            saveReadingProgress(localProgressId('first.txt', 'One. Two. Three.'), 1, 2);
            saveReadingProgress(localProgressId('second.txt', 'Other.'), 1, -1);
            act(() => result.current.loadTextDocument('One. Two. Three.', 'first.txt'));
            act(() => result.current.loadTextDocument('Other.', 'second.txt'));
            act(() => vi.advanceTimersByTime(600));
            expect(result.current.currentSentenceIndex).toBe(-1);
            expect(loadReadingProgress(localProgressId('second.txt', 'Other.')).sentenceIndex).toBe(-1);
        } finally {
            vi.useRealTimers();
        }
    });

    it('restores and persists the saved sentence immediately on open', async () => {
        const text = Array.from({ length: 60 }, (_, i) => `Sentence number ${i + 1}.`).join(' ');
        saveReadingProgress(localProgressId('resume.txt', text), 2, 1);
        const { result } = renderHook(() => usePdfEngine({ scale: 1, setStatus: vi.fn(), setToastMessage: vi.fn() }));
        await act(async () => { await result.current.processFile(new File([text], 'resume.txt', { type: 'text/plain' })); });
        expect(result.current.currentPage).toBe(2);
        expect(result.current.currentSentenceIndex).toBe(1);
        expect(loadReadingProgress(localProgressId('resume.txt', text)).sentenceIndex).toBe(1);
    });

    it('keeps equal-size PDFs separate across disk and recent opens without claiming legacy progress', async () => {
        const name = 'notes.pdf';
        saveReadingProgress(name, 3, 0);
        const { result } = renderHook(() => usePdfEngine({ scale: 1, setStatus: vi.fn(), setToastMessage: vi.fn() }));
        for (let i = 0; i < 3; i++) {
            getDocument.mockReturnValueOnce({ promise: Promise.resolve({ numPages: 3, getOutline: async () => [] }) });
        }
        const open = body => act(async () => {
            await result.current.processFile(new File([body], name, { type: 'application/pdf' }));
        });
        await open('%PDF-A');
        expect(result.current.currentPage).toBe(1);
        act(() => result.current.setCurrentPage(2));
        await open('%PDF-B');
        expect(result.current.currentPage).toBe(1);
        getBook.mockResolvedValueOnce({ fileType: 'pdf', data: new TextEncoder().encode('%PDF-A').buffer });
        await act(async () => { await result.current.openFromLibrary(name); });
        expect(result.current.currentPage).toBe(2);
        expect(loadReadingProgress(name).page).toBe(3);
    });

    it('a second document under the same name is a new load (App re-hashes on docLoadId, not the name)', async () => {
        const { result } = renderHook(() => usePdfEngine({ scale: 1, setStatus: vi.fn(), setToastMessage: vi.fn() }));
        await act(async () => { await result.current.processFile(new File(['First document.'], 'report.txt', { type: 'text/plain' })); });
        const first = result.current.docLoadId;
        await act(async () => { await result.current.processFile(new File(['Second document.'], 'report.txt', { type: 'text/plain' })); });
        expect(result.current.pdfFileName).toBe('report.txt');
        expect(result.current.docLoadId).toBe(first + 1);
    });

    it('knows whether the open document is in the local library (a workspace file is not)', async () => {
        const { result } = renderHook(() => usePdfEngine({ scale: 1, setStatus: vi.fn(), setToastMessage: vi.fn() }));
        await act(async () => { await result.current.processFile(new File(['Picked.'], 'notes.md', { type: 'text/markdown' })); });
        expect(result.current.docInLibrary).toBe(true);
        // App opens a workspace file by calling the loaders directly: never saved locally.
        act(() => { result.current.loadMarkdownDocument('# From the folder', 'notes.md'); });
        expect(result.current.docInLibrary).toBe(false);
    });

    it('keeps the bytes of a document opened outside the library, so a folder file can be indexed', async () => {
        const { result } = renderHook(() => usePdfEngine({ scale: 1, setStatus: vi.fn(), setToastMessage: vi.fn() }));
        const bytes = new TextEncoder().encode('# From the folder').buffer;
        act(() => { result.current.loadMarkdownDocument('# From the folder', 'notes.md', { bytes }); });
        expect(result.current.docBytes).toBe(bytes);
        act(() => { result.current.loadTextDocument('Plain.', 'plain.txt', { bytes }); });
        expect(result.current.docBytes).toBe(bytes);
        // a library document's bytes are in the library: none kept here, nor a previous document's
        await act(async () => { await result.current.processFile(new File(['Picked.'], 'notes.md', { type: 'text/markdown' })); });
        expect(result.current.docInLibrary).toBe(true);
        expect(result.current.docBytes).toBe(null);
        act(() => { result.current.loadMarkdownDocument('# Folder again', 'notes.md', { bytes }); });
        act(() => { result.current.closeDocument(); });
        expect(result.current.docBytes).toBe(null);
    });
});
