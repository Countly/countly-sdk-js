import { describe, it, expect, afterEach } from 'vitest';
import { createTestClient } from '../../../../src/testing/index.js';
import { events } from '../../../../src/plugins/events/index.js';
import { users } from '../../../../src/plugins/users/index.js';
import { forms } from '../../../../src/plugins/browser/forms/index.js';

const build = () => createTestClient({ testMode: true }).use(events()).use(users()).use(forms({ autoAttach: false }));

const formIn = (html) => {
  const container = document.createElement('div');
  container.innerHTML = `<form id="signup">${html}</form>`;
  document.body.appendChild(container);
  return container;
};
const submit = (container) => {
  container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
};
const collected = (client) => client.snapshotQueues().rq.map((e) => e.payload.user_details).filter(Boolean);

afterEach(() => { document.body.innerHTML = ''; });

describe('collecting user details from forms', () => {
  it('maps fields by name, label and cly_user_ class, and puts them under custom when asked', async () => {
    const client = build();
    await client.ready;
    const container = formIn('<label for="fn">Your name</label><input id="fn" value="Ada">'
      + '<input name="last_name" value="Lovelace">'
      + '<input name="company" value="Analytical Engines">'
      + '<input name="username" value="ada">'
      + '<input name="email" value="ada@example.com">'
      + '<input name="choice" class="cly_user_gender" value="F">');
    client.forms.collectUserDetails(container);
    submit(container);
    expect(collected(client)).toEqual([{ name: 'Ada Lovelace ', organization: 'Analytical Engines', username: 'ada', email: 'ada@example.com', gender: 'F' }]);

    const custom = build();
    await custom.ready;
    custom.forms.collectUserDetails(container, true);
    submit(container);
    expect(collected(custom)[0].custom).toMatchObject({ email: 'ada@example.com', gender: 'F' });
  });

  it('takes the phone only from phone fields with phone-shaped values, and never card numbers or PINs', async () => {
    const client = build();
    await client.ready;
    const container = formIn("<input name='card_number' value='4111 1111 1111 1111'>"
      + "<input name='pin_number' value='1234'>"
      + "<input name='order_number' value='5550123'>"
      + "<input name='hotel_name' value='Grand'>"
      + "<input type='tel' name='contact' value='+49 1511 2345678'>");
    client.forms.collectUserDetails(container);
    submit(container);
    const [details] = collected(client);
    expect(details.phone).toBe('+49 1511 2345678');
    expect(JSON.stringify(details)).not.toContain('4111');
    expect(JSON.stringify(details)).not.toContain('1234"');
  });

  it('skips hidden fields unless they are mapped, and passwords even when mapped', async () => {
    const client = build();
    await client.ready;
    const container = formIn("<input type='hidden' name='email' value='hidden@example.com'>"
      + "<input type='hidden' name='company_ref' value='Acme' class='cly_user_organization'>"
      + "<input type='password' name='pass' value='hunter2' class='cly_user_password'>"
      + "<input name='username' value='jdoe'>");
    client.forms.collectUserDetails(container);
    submit(container);
    const [details] = collected(client);
    expect(details.email).toBeUndefined();
    expect(details.organization).toBe('Acme');
    expect(JSON.stringify(details)).not.toContain('hunter');
    expect(details.username).toBe('jdoe');
  });

  it('takes an email from a value only when the whole input is one address', async () => {
    const client = build();
    await client.ready;
    const container = formIn("<textarea name='message'>write to me at me@example.com please</textarea>"
      + "<input name='contact_value' value='real@example.com'>");
    client.forms.collectUserDetails(container);
    submit(container);
    expect(collected(client)[0].email).toBe('real@example.com');
  });

  it('never reads a password the visitor revealed, or fields inside a cly_user_ignore element', async () => {
    const client = build();
    await client.ready;
    const container = formIn("<input type='password' id='secret_name' name='name' value='hunter3'>"
      + "<div class='cly_user_ignore'><input name='email' value='ignored@example.com'></div>"
      + "<input name='username' value='kept'>");
    client.forms.collectUserDetails(container);
    container.querySelector('#secret_name').setAttribute('type', 'text');
    await Promise.resolve();
    submit(container);
    const [details] = collected(client);
    expect(JSON.stringify(details)).not.toContain('hunter3');
    expect(details.email).toBeUndefined();
    expect(details.username).toBe('kept');
  });
});
