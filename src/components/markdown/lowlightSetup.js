// Loaded on demand (see highlight.js): this file and the grammars it pulls in
// become their own chunk, so a session that never shows code never downloads it.
import { createLowlight } from 'lowlight';
import bash from 'highlight.js/lib/languages/bash';
import python from 'highlight.js/lib/languages/python';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import json from 'highlight.js/lib/languages/json';
import yaml from 'highlight.js/lib/languages/yaml';
import sql from 'highlight.js/lib/languages/sql';
import xml from 'highlight.js/lib/languages/xml';
import css from 'highlight.js/lib/languages/css';
import markdown from 'highlight.js/lib/languages/markdown';
import ini from 'highlight.js/lib/languages/ini';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import nginx from 'highlight.js/lib/languages/nginx';
import go from 'highlight.js/lib/languages/go';
import rust from 'highlight.js/lib/languages/rust';
import java from 'highlight.js/lib/languages/java';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import plaintext from 'highlight.js/lib/languages/plaintext';

export const lowlight = createLowlight({
  bash, python, javascript, typescript, json, yaml, sql, xml, css, markdown, ini,
  dockerfile, nginx, go, rust, java, c, cpp, csharp, plaintext,
});
lowlight.registerAlias({
  bash: ['sh', 'zsh', 'shell', 'console'],
  python: ['py'],
  javascript: ['js', 'jsx'],
  typescript: ['ts', 'tsx'],
  yaml: ['yml'],
  xml: ['html'],
  markdown: ['md'],
  ini: ['toml'],
  csharp: ['cs'],
  plaintext: ['text', 'txt'],
});
