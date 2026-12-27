import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Countly from '../../../src/legacy/index.js';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';

const APP = 'CLASSIC_VALUES_KEY';
let logs;

/** Starts the classic SDK with everything it records kept in its queues. */
function start(extra) {
  logs = [];
  Countly.init({
    app_key: APP, url: 'https://try.count.ly', device_id: 'user', test_mode: true, test_mode_eq: true, enable_orientation_tracking: false,
    fake_request_handler: () => ({ status: 200, responseText: '{"result":"Success"}' }),
    log_listener: (message, level) => logs.push(`${level} ${message}`),
    ...extra,
  });
}

const queues = () => Countly._internals.getLocalQueues();
const recorded = () => [...queues().requestQ.filter((r) => r.events).flatMap((r) => JSON.parse(r.events)), ...queues().eventQ];
const eventOf = (key) => recorded().find((event) => event.key === key);

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
afterEach(() => { Countly.halt(); vi.useRealTimers(); localStorage.clear(); sessionStorage.clear(); });

describe('numbers given as text to the classic API', () => {
  it('are sent as numbers with an event, as the server reads them', () => {
    start();
    Countly.add_event({ key: 'bought', count: '2', sum: '3.50', dur: '10' });
    Countly.add_event({ key: 'part', count: 2.7 });
    expect(eventOf('bought')).toMatchObject({ count: 2, sum: 3.5, dur: 10 });
    expect(eventOf('part').count).toBe(2);
  });

  it('are sent with a timed event', () => {
    start();
    Countly.start_event('timed');
    Countly.end_event({ key: 'timed', count: '4', sum: '1.25' });
    expect(eventOf('timed')).toMatchObject({ count: 4, sum: 1.25 });
  });

  it('are used by the user property changes', async () => {
    start();
    Countly.userData.increment_by('a', '5');
    Countly.userData.multiply('b', '1.5');
    Countly.userData.max('c', '100');
    Countly.userData.min('d', '7');
    Countly.userData.save();
    await vi.waitFor(() => expect(queues().requestQ.some((r) => r.user_details)).toBe(true));
    const custom = Object.assign({}, ...queues().requestQ.filter((r) => r.user_details).map((r) => JSON.parse(r.user_details).custom));
    expect(custom).toEqual({ a: { $inc: 5 }, b: { $mul: 1.5 }, c: { $max: 100 }, d: { $min: 7 } });
  });

  it('are used as a rating', () => {
    start();
    Countly.recordRatingWidgetWithID({ widget_id: 'w1', rating: '4' });
    Countly.report_feedback({ widget_id: 'w2', rating: ' 5 ' });
    Countly.reportFeedbackWidgetManually({ _id: 'w3', type: 'nps', name: 'n' }, {}, { rating: '10' });
    expect(recorded().map((e) => [e.segmentation.widget_id, e.segmentation.rating])).toEqual([['w1', 4], ['w2', 5], ['w3', 10]]);
  });

  it('are refused when the text is no number', () => {
    start();
    Countly.add_event({ key: 'bad', count: 'two', sum: 'much', dur: '' });
    Countly.recordRatingWidgetWithID({ widget_id: 'w1', rating: 'good' });
    expect(recorded()).toHaveLength(1);
    expect(eventOf('bad').count).toBe(1);
    expect(eventOf('bad')).not.toHaveProperty('sum');
    expect(eventOf('bad')).not.toHaveProperty('dur');
  });
});

describe('values that JSON turns into text', () => {
  const date = new Date(0);
  const given = { date, big: BigInt('12345678901234567890'), text: Object('boxed'), list: [date, 'a'] };
  const sent = { date: date.toISOString(), big: '12345678901234567890', text: 'boxed', list: [date.toISOString(), 'a'] };

  it('are sent as that text in the segmentation of events, views and errors', async () => {
    start();
    Countly.add_event({ key: 'e', segmentation: given });
    Countly.track_pageview('page', null, given);
    Countly.log_error(new Error('test'), given);
    expect(eventOf('e').segmentation).toEqual(sent);
    expect(eventOf('[CLY]_view').segmentation).toMatchObject(sent);
    await vi.waitFor(() => expect(queues().requestQ.some((r) => r.crash)).toBe(true));
    expect(JSON.parse(queues().requestQ.find((r) => r.crash).crash)._custom).toEqual(sent);
  });

  it('leave the object of the page as it was', () => {
    start();
    const event = { key: 'e', count: '2', segmentation: given };
    Countly.add_event(event);
    expect(event).toEqual({ key: 'e', count: '2', segmentation: { date, big: BigInt('12345678901234567890'), text: Object('boxed'), list: [date, 'a'] } });
  });
});

describe('objects and lists in segmentation', () => {
  const objects = { cart: [{ sku: 'a', price: 2 }], user: { plan: 'pro', tags: ['x'] }, matrix: [['a'], ['b']] };

  it('are kept by the classic API in events, views and errors, as the server keeps them', async () => {
    start();
    Countly.add_event({ key: 'nested', segmentation: objects });
    Countly.track_pageview('page', null, objects);
    Countly.log_error(new Error('test'), objects);
    expect(eventOf('nested').segmentation).toEqual(objects);
    expect(eventOf('[CLY]_view').segmentation).toMatchObject(objects);
    await vi.waitFor(() => expect(queues().requestQ.some((r) => r.crash)).toBe(true));
    expect(JSON.parse(queues().requestQ.find((r) => r.crash).crash)._custom).toEqual(objects);
  });

  it('lose only what says nothing: null, functions and numbers that are not finite', () => {
    start();
    const circular = {};
    circular.self = circular;
    Countly.add_event({ key: 'lists', segmentation: { tags: ['a', null, 'b'], numbers: [1, NaN, 3], calls: [() => 1] } });
    expect(eventOf('lists').segmentation).toEqual({ tags: ['a', 'b'], numbers: [1, 3], calls: [] });
    expect(logs.filter((line) => line.startsWith('warning') && line.includes('a value in the list'))).toHaveLength(3);
    Countly.add_event({ key: 'some', segmentation: { kept: 'yes', none: null, infinite: Infinity, action: () => 1, circular } });
    expect(eventOf('some').segmentation).toEqual({ kept: 'yes' });
    expect(logs.filter((line) => line.startsWith('warning') && line.includes('removed the segmentation value'))).toHaveLength(4);
  });

  it('are refused by the modern API, whose rule is that of the other Countly SDKs', async () => {
    const client = createTestClient({ testMode: true, testModeEq: true }).use(events());
    await client.ready;
    client.events.track({ key: 'nested', segmentation: { ...objects, tags: ['a', null], kept: 'yes' } });
    expect(client.snapshotQueues().eq[0].segmentation).toEqual({ kept: 'yes' });
    await client.destroy();
  });
});

describe('objects as custom user properties', () => {
  it('are kept by the classic API, as the web SDK sends them', async () => {
    start();
    const circular = {};
    circular.self = circular;
    Countly.user_details({ custom: { address: { city: 'Seoul', at: new Date(0) }, bad: circular } });
    Countly.userData.set('plan', { name: 'gold' });
    Countly.userData.save();
    await vi.waitFor(() => expect(queues().requestQ.some((r) => r.user_details)).toBe(true));
    const custom = Object.assign({}, ...queues().requestQ.filter((r) => r.user_details).map((r) => JSON.parse(r.user_details).custom));
    expect(custom).toEqual({ address: { city: 'Seoul', at: '1970-01-01T00:00:00.000Z' }, plan: { name: 'gold' } });
  });
});

describe('the events of AI observability', () => {
  const keys = ['[CLY]_llm_interaction', '[CLY]_llm_tool_used', '[CLY]_llm_tool_usage_parameter', '[CLY]_llm_interaction_feedback'];

  it.each([
    ['a list of allowed events', { ew: ['purchase'] }, [...keys, 'purchase']],
    ['the switch for custom events', { cet: false }, keys],
  ])('are not dropped by %s from the server, as every internal event', (_, c, expected) => {
    start({ behavior_settings: { v: 1, t: 1, c } });
    [...keys, 'purchase', 'other'].forEach((key) => Countly.add_event({ key, segmentation: { model: 'm' } }));
    expect(recorded().map((event) => event.key)).toEqual(expected);
  });

  it('need the events consent', () => {
    start({ require_consent: true });
    Countly.add_consent(['views']);
    keys.forEach((key) => Countly.add_event({ key }));
    Countly.add_consent(['events']);
    Countly.add_event({ key: keys[0] });
    expect(recorded().map((event) => event.key)).toEqual([keys[0]]);
  });
});

describe('an internal event that the site records itself', () => {
  it('has its segmentation cut to the limits, and never its key', () => {
    start({ max_key_length: 5, max_value_size: 8, max_segmentation_values: 2 });
    const given = { name: 'the name of the page', segment: 'Web', third: 1 };
    Countly.add_event({ key: '[CLY]_view', segmentation: given });
    expect(recorded().map((event) => [event.key, event.segmentation])).toEqual([['[CLY]_view', { name: 'the name', segme: 'Web' }]]);
    expect(given.name).toBe('the name of the page');
  });
});

describe('starting a timed event that already runs', () => {
  it('keeps the first start and logs a warning', () => {
    vi.useFakeTimers();
    start();
    Countly.start_event('timed');
    vi.advanceTimersByTime(3000);
    Countly.start_event('timed');
    vi.advanceTimersByTime(2000);
    Countly.end_event('timed');
    expect(eventOf('timed').dur).toBe(5);
    expect(logs.filter((line) => line.startsWith('warning') && line.includes('timed'))).toHaveLength(1);
  });
});

describe('user_details', () => {
  it('waits for the next save, together with the other changes', () => {
    start();
    Countly.user_details({ name: 'a' });
    Countly.userData.set('plan', 'gold');
    expect(queues().requestQ.filter((r) => r.user_details)).toEqual([]);
    Countly.userData.save();
    const saved = queues().requestQ.filter((r) => r.user_details).map((r) => JSON.parse(r.user_details));
    expect(saved).toEqual([{ name: 'a', custom: { plan: 'gold' } }]);
  });

  it('and the other changes are saved on the heartbeat without a save', async () => {
    start();
    Countly.user_details({ name: 'a' });
    Countly.userData.set('plan', 'gold');
    await vi.waitFor(() => expect(queues().requestQ.filter((r) => r.user_details)).toHaveLength(1), { timeout: 1500 });
  });
});
