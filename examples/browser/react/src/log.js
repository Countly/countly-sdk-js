// Tiny pub-sub log store shared by the SDK logger callback and <LogPanel />.
const listeners = new Set();
let entries = [];

export function logLine(level, message) {
  entries = [...entries.slice(-199), { level, message: String(message), ts: new Date().toLocaleTimeString() }];
  listeners.forEach((fn) => fn(entries));
}

export function subscribeLog(fn) {
  listeners.add(fn);
  fn(entries);
  return () => listeners.delete(fn);
}
