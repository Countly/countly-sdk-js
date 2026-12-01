import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { users } from '../../../src/plugins/users/index.js';
import { utm } from '../../../src/plugins/utm/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

const userDetailsCustom = (client) => {
  const ud = inspectRequests(client.config.transport).sent.find((r) => r.payload && r.payload.user_details);
  return ud ? ud.payload.user_details.custom : undefined;
};

describe('utm plugin', () => {
  it('records one user_details with the 5 default tags (matched=value, unmatched=null deletes)', async () => {
    const client = createTestClient({ getSearchQuery: () => '?utm_source=hehe' }).use(users()).use(utm());
    await client.flush();
    expect(userDetailsCustom(client)).toEqual({
      utm_source: 'hehe', utm_medium: null, utm_campaign: null, utm_term: null, utm_content: null,
    });
  });

  it('percent-decodes the tag values (countly-sdk-web 26.8.0 parity)', async () => {
    const client = createTestClient({ getSearchQuery: () => '?utm_source=spring%20sale&utm_medium=e%2Dmail&utm_campaign=a%3Db' }).use(users()).use(utm());
    await client.flush();
    expect(userDetailsCustom(client)).toMatchObject({ utm_source: 'spring sale', utm_medium: 'e-mail', utm_campaign: 'a=b' });
    expect(client.utm.freshTags).toEqual({ source: 'spring sale', medium: 'e-mail', campaign: 'a=b' });
  });

  it('records all five default tags when all are present', async () => {
    const client = createTestClient({ getSearchQuery: () => 'utm_source=a&utm_medium=b&utm_campaign=c&utm_term=d&utm_content=e' })
      .use(users()).use(utm());
    await client.flush();
    expect(userDetailsCustom(client)).toEqual({
      utm_source: 'a', utm_medium: 'b', utm_campaign: 'c', utm_term: 'd', utm_content: 'e',
    });
  });

  it('a custom tag filter records only enabled tags (matched=value, unmatched=null deletes); defaults absent', async () => {
    const client = createTestClient({ getSearchQuery: () => '?utm_aa=hehe' }).use(users()).use(utm({ tags: { aa: true, bb: true } }));
    await client.flush();
    expect(userDetailsCustom(client)).toEqual({ utm_aa: 'hehe', utm_bb: null });
  });

  it('records nothing when no enabled tag is present in the query', async () => {
    const client = createTestClient({ getSearchQuery: () => '?utm_source=hehe' }).use(users()).use(utm({ tags: { ss: true } }));
    await client.flush();
    expect(inspectRequests(client.config.transport).sent.filter((r) => r.payload && r.payload.user_details)).toHaveLength(0);
  });

  it('exposes the matched ("fresh") tags via client.utm.freshTags', () => {
    const client = createTestClient({ getSearchQuery: () => '?utm_source=hehe&utm_term=x' }).use(users()).use(utm());
    expect(client.utm.freshTags).toEqual({ source: 'hehe', term: 'x' });
  });

  it('opts.getSearchQuery overrides the client-config source', async () => {
    const client = createTestClient({ getSearchQuery: () => '?utm_source=fromcfg' }).use(users()).use(utm({ getSearchQuery: () => '?utm_source=fromopt' }));
    await client.flush();
    expect(userDetailsCustom(client).utm_source).toBe('fromopt');
  });
});
