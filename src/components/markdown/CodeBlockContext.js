import { createContext } from 'react';

// Per-reply values for code blocks. Chat provides these (Task 11) so the
// memoised component set never has to change. CodeBlock reads them and will
// hand them to the diagram view.
export const CodeBlockContext = createContext({ complete: true, onFixDiagram: null });
