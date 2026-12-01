import { useEffect, useRef, useState } from 'react';
import { subscribeLog } from './log.js';

export function LogPanel() {
  const [entries, setEntries] = useState([]);
  const bodyRef = useRef(null);

  useEffect(() => subscribeLog(setEntries), []);
  useEffect(() => {
    const el = bodyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [entries]);

  return (
    <footer className="log-panel">
      <div className="log-head">Live log</div>
      <div className="log-body" ref={bodyRef}>
        {entries.map((e, i) => (
          <div key={i} className={`log-line log-${e.level}`}>{e.ts}  {e.message}</div>
        ))}
      </div>
    </footer>
  );
}
