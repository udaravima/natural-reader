import { createContext } from 'react';

/**
 * Index of the block that holds the sentence being read aloud (-1 = none).
 * Block components read it from here instead of closing over it, so the
 * react-markdown component set stays the same object across sentence changes
 * and rendered blocks keep their DOM nodes.
 */
export const ActiveBlockContext = createContext(-1);
