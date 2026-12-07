import { describe, it, expect } from 'vitest';
import { diagramAlt } from './diagramAlt';

describe('diagramAlt', () => {
  it('uses accTitle when present', () => {
    expect(diagramAlt('flowchart TD\naccTitle: Sign in\nA-->B')).toBe('Sign in');
  });
  it('adds accDescr, as a line or a block', () => {
    expect(diagramAlt('flowchart TD\naccTitle: Sign in\naccDescr: Two steps\nA-->B')).toBe('Sign in. Two steps');
    expect(diagramAlt('graph LR\naccDescr {\n  A to B\n  then C\n}\nA-->B')).toBe('A to B then C');
  });
  it('falls back to the first keyword', () => {
    expect(diagramAlt('flowchart TD\nA-->B')).toBe('Diagram (flowchart)');
    expect(diagramAlt('sequenceDiagram\nA->>B: hi')).toBe('Diagram (sequenceDiagram)');
  });
  it('skips front matter, directives and comments', () => {
    expect(diagramAlt('---\ntitle: x\n---\n%%{init: {}}%%\n%% note\npie\n"a": 1')).toBe('Diagram (pie)');
  });
  it('has a plain fallback for empty text', () => {
    expect(diagramAlt('')).toBe('Diagram');
  });
});
