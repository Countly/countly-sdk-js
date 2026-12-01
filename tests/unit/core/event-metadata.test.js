import { describe, it, expect } from 'vitest';
import { createEventMetadataTracker } from '../../../src/core/event-metadata.js';

describe('event-metadata tracker', () => {
  it('starts with null current/previous view and last event', () => {
    const t = createEventMetadataTracker();
    expect(t.currentView()).toBe(null);
    expect(t.previousView()).toBe(null);
    expect(t.lastEvent()).toBe(null);
  });

  it('setView rolls currentView into previousView', () => {
    const t = createEventMetadataTracker();
    t.setView('v1');
    expect(t.currentView()).toBe('v1');
    expect(t.previousView()).toBe(null);
    t.setView('v2');
    expect(t.currentView()).toBe('v2');
    expect(t.previousView()).toBe('v1');
  });

  it('setView(null) closes the current view without losing prev', () => {
    const t = createEventMetadataTracker();
    t.setView('v1');
    t.setView(null);
    expect(t.currentView()).toBe(null);
    expect(t.previousView()).toBe('v1');
  });

  it('noteEvent tracks the most recent event id', () => {
    const t = createEventMetadataTracker();
    t.noteEvent('e1');
    expect(t.lastEvent()).toBe('e1');
    t.noteEvent('e2');
    expect(t.lastEvent()).toBe('e2');
  });

  it('reset clears all state', () => {
    const t = createEventMetadataTracker();
    t.setView('v1');
    t.setView('v2');
    t.noteEvent('e1');
    t.reset();
    expect(t.currentView()).toBe(null);
    expect(t.previousView()).toBe(null);
    expect(t.lastEvent()).toBe(null);
  });
});
