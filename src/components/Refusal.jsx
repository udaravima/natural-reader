import { useEffect, useRef } from 'react';
import { reveal } from '../lib/reveal';

/** Why something was refused, for beside the button that asked: on a long form it comes into view when it appears. */
export function Refusal({ message, role = 'alert', className = 'text-xs text-red-500', children }) {
  const ref = useRef(null);
  useEffect(() => { reveal(ref.current); }, [message]);
  return <p ref={ref} role={role} className={className}>{message}{children}</p>;
}
