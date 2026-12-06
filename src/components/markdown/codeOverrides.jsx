import { useContext } from 'react';
import CodeBlock from './CodeBlock';
import { codeInfo } from './codeInfo';
import { ActiveBlockContext } from './ActiveBlockContext';

// `pre` owns every fenced block (it reads language and text from its node and
// ignores children), so `code` is only reached for inline code. react-markdown
// 10 never passes an `inline` flag, so that split cannot be made in `code`.
export function makeCodeOverrides({ surface, darkMode, preProps = () => ({}) }) {
  const pill = surface === 'chat' ? 'text-xs' : 'text-[0.9em]';
  const bg = darkMode ? 'bg-slate-700/60' : 'bg-slate-200';
  return {
    code: ({ children }) => (
      <code className={`px-1 py-0.5 rounded ${pill} font-mono ${bg}`}>{children}</code>
    ),
    pre: function Pre({ node }) {
      const activeBlock = useContext(ActiveBlockContext);
      const { language, code } = codeInfo(node);
      return (
        <CodeBlock
          language={language}
          code={code}
          darkMode={darkMode}
          surface={surface}
          wrapperProps={preProps(node, activeBlock)}
        />
      );
    },
  };
}
