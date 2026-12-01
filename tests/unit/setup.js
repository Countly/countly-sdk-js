// Vitest global setup — runs before each test file.
import { beforeEach } from 'vitest';

// Every test starts in a fresh browser tab: the browser entry keeps the tab's requests in sessionStorage.
beforeEach(() => {
  try { if (typeof sessionStorage !== 'undefined') sessionStorage.clear(); } catch { /* no DOM storage */ }
});
