/**
 * Browser forms plugin (legacy `track_forms`).
 *
 * Attaches a `submit` listener and records a `formSubmit` custom event whose
 * segmentation carries the form identity — the raw `id`/`name`/`action`/
 * `method` ATTRIBUTES (legacy read `form.attributes.x.nodeValue`;
 * the resolved `form.action` property would absolutize the URL) plus
 * `view` (location.pathname) — and, by default, every field value keyed
 * `input:<name|id|type|nodeName>`, multi-values joined `", "`.
 *
 * PRIVACY: collecting field values is the legacy-parity DEFAULT. Masking
 * (also legacy): password fields and `cly_user_ignore`-classed
 * fields are always skipped; hidden inputs are skipped unless
 * `trackHidden: true`. The modern norm is mask-by-default — pass
 * `collectValues: false` to record the form identity only.
 *
 * Gates (legacy parity): the record-time check is the 'forms' consent
 * bucket; the push routes through client.events.track, which
 * applies the custom-key gates ('events' consent, SBS `cet`/`tracking`,
 * eb/ew filters, in-place truncation) exactly like legacy #add_cly_events.
 *
 * `autoAttach: false` (the legacy build) skips the install-time document
 * listener; tracking starts only when `track(parent, trackHidden)` is
 * called — the legacy opt-in `track_forms(parent, trackHidden)` model.
 * Each `track()` call attaches its own handler — like legacy, calling it
 * twice on the same parent records each submit twice (not deduped).
 *
 * Requires: ['events'].
 *
 * @param {{ target?: Document | HTMLElement, autoAttach?: boolean,
 *           trackHidden?: boolean, collectValues?: boolean }} [opts]
 */
import { getViewUrl } from '../dom-dims.js';
import { createFieldRules, looksLikeCardNumber, looksLikeSsn, isWholeEmail, isPhoneFieldName, isPhoneShaped, autocompleteTokens } from '../form-fields.js';
import { sdkAddListener, sdkRemoveListener } from '../../../core/zone-free.js';

export function forms(opts = {}) {
  return {
    name: /** @type {const} */ ('forms'),
    requires: ['events'],
    consentFeatures: ['forms'],
    install(client, ctx) {
      if (!ctx.requiresMet) {
        ctx.logger.warn("trackForms, 'events' plugin not registered; no-op");
        return {};
      }
      ctx.logger.info('trackForms, automatic form tracking initialized');

      const fieldRules = createFieldRules();
      const inputName = (input) => input.name || input.id || input.type || input.nodeName;
      const allowsSensitiveValue = (input) => (' ' + (typeof input.getAttribute === 'function' ? (input.getAttribute('class') || '') : '') + ' ').indexOf(' cly_form_allow ') !== -1;

      const multiSelectValues = (input) => {
        const values = [];
        if (typeof input.options !== 'undefined') {
          for (let j = 0; j < input.options.length; j++) {
            if (input.options[j].selected) values.push(input.options[j].value);
          }
        }
        return values.join(', ');
      };

      /**
       * Add one "input:<name>" key per field of the form to the segmentation.
       * Password fields (also ones revealed as text), payment card and
       * one-time code fields, fields inside a cly_user_ignore element and
       * fields named like secrets, payment, bank or identity data are never
       * read, nor a field holding a card number or a social security number;
       * the cly_form_allow class lets a field's name and values through.
       * @param {HTMLFormElement} form
       * @param {Record<string, any>} segmentation
       * @param {boolean} trackHidden - also read hidden fields
       */
      const collectFieldValues = (form, segmentation, trackHidden) => {
        if (typeof form.elements === 'undefined') return;
        for (let i = 0; i < form.elements.length; i++) {
          const input = form.elements[i];
          if (!input || fieldRules.neverReadField(input) || fieldRules.ignoredByMarkup(input)) continue;
          const allowed = allowsSensitiveValue(input);
          if (!allowed && fieldRules.hasSensitiveName(input)) continue;
          const values = [];
          const node = String(input.nodeName || '').toLowerCase();
          if (node === 'select') {
            values.push(
              typeof input.multiple !== 'undefined'
                ? multiSelectValues(input)
                : input.options[input.selectedIndex].value,
            );
          } else if (node === 'input') {
            if (typeof input.type !== 'undefined') {
              const type = input.type.toLowerCase();
              if (type === 'checkbox' || type === 'radio') {
                if (input.checked) values.push(input.value);
              } else if (type !== 'hidden' || trackHidden) {
                values.push(input.value);
              }
            } else {
              values.push(input.value);
            }
          } else if (node === 'textarea') {
            values.push(input.value);
          } else if (typeof input.value !== 'undefined') {
            values.push(input.value);
          }
          if (values.some((value) => looksLikeCardNumber(value) || (!allowed && looksLikeSsn(value)))) continue;
          const key = 'input:' + inputName(input);
          segmentation[key] = (segmentation[key] || []).concat(values);
        }
        for (const k of Object.keys(segmentation)) {
          const v = segmentation[k];
          if (v && typeof v.join === 'function') segmentation[k] = v.join(', ');
        }
      };

      const makeHandler = (trackHidden) => (event) => {
        try {
          if (!ctx.consent.has('forms')) return;
          const form = event.target;
          if (!form) return;
          const segmentation = {
            id:     form.getAttribute?.('id')     ?? undefined,
            name:   form.getAttribute?.('name')   ?? undefined,
            action: form.getAttribute?.('action') ?? undefined,
            method: form.getAttribute?.('method') ?? undefined,
            view:   (typeof client.config?.getViewUrl === 'function' ? client.config.getViewUrl : getViewUrl)(),
          };
          if (opts.collectValues !== false) collectFieldValues(form, segmentation, trackHidden);
          client.events.track({ key: 'formSubmit', segmentation }, { consentFeature: 'forms' });
        } catch (e) {
          ctx.logger?.error?.('forms: failed to record form submit', e);
        }
      };

      const attach = (parent, trackHidden) => {
        const target = parent
          ?? opts.target
          ?? (typeof document !== 'undefined' ? document : null);
        if (!target || typeof target.addEventListener !== 'function') {
          ctx.logger.warn('forms: no DOM target available; not tracking forms');
          return;
        }
        const handler = makeHandler(
          trackHidden === undefined ? opts.trackHidden === true : trackHidden === true,
        );
        fieldRules.watchPasswordFields(target);
        sdkAddListener(target, 'submit', handler);
        ctx.onDestroy(() => { sdkRemoveListener(target, 'submit', handler); });
      };

      if (opts.autoAttach !== false) attach();

      const fieldValue = (input) => {
        const node = String(input.nodeName).toLowerCase();
        if (node === 'select') {
          return typeof input.multiple !== 'undefined' ? multiSelectValues(input) : input.options[input.selectedIndex].value;
        }
        if (node === 'input' && typeof input.type !== 'undefined') {
          const type = String(input.type).toLowerCase();
          if (type === 'checkbox' || type === 'radio') return input.checked ? input.value : '';
        }
        return typeof input.value !== 'undefined' ? input.value : '';
      };

      const textHas = (value, part) => typeof value === 'string' && value.toLowerCase().indexOf(part) !== -1;
      const named = (input, label, part) => textHas(input.name, part) || textHas(input.id, part) || textHas(label, part);

      const collectFromForm = (parent, form) => {
        const userdata = {};
        let hasUserInfo = false;
        if (typeof form.elements === 'undefined') return { userdata, hasUserInfo };
        const labelData = {};
        const labels = parent.getElementsByTagName ? parent.getElementsByTagName('LABEL') : [];
        for (let i = 0; i < labels.length; i++) {
          if (labels[i].htmlFor) labelData[labels[i].htmlFor] = labels[i].innerText || labels[i].textContent || labels[i].innerHTML;
        }
        for (let i = 0; i < form.elements.length; i++) {
          const input = form.elements[i];
          if (!input || fieldRules.neverReadField(input) || fieldRules.ignoredByMarkup(input)) continue;
          const value = fieldValue(input);
          if (looksLikeCardNumber(value)) continue;
          const label = labelData[input.id];
          const type = typeof input.type === 'string' ? input.type.toLowerCase() : '';
          const className = typeof input.getAttribute === 'function' ? (input.getAttribute('class') || '') : '';
          if (className.indexOf('cly_user_') !== -1) {
            const mapped = className.split(' ').find((c) => c.indexOf('cly_user_') === 0);
            if (mapped) {
              userdata[mapped.replace('cly_user_', '')] = value;
              hasUserInfo = true;
            }
          } else if (type === 'hidden' || fieldRules.hasSensitiveName(input, label)) {
            continue;
          } else if (type === 'email' || named(input, label, 'email')
              || (String(input.nodeName).toLowerCase() === 'input' && isWholeEmail(value))) {
            if (!userdata.email && isWholeEmail(value)) {
              userdata.email = value;
              hasUserInfo = true;
            }
          } else if (named(input, label, 'username')) {
            if (!userdata.username) userdata.username = value;
            hasUserInfo = true;
          } else if (type === 'tel' || autocompleteTokens(input).some((t) => t === 'tel' || t.indexOf('tel-') === 0)
              || isPhoneFieldName(input.name) || isPhoneFieldName(input.id) || isPhoneFieldName(label)) {
            if (!userdata.phone && isPhoneShaped(value)) {
              userdata.phone = value;
              hasUserInfo = true;
            }
          } else if (named(input, label, 'org') || named(input, label, 'company')) {
            if (!userdata.organization) userdata.organization = value;
            hasUserInfo = true;
          } else if (named(input, label, 'name')) {
            userdata.name = (userdata.name || '') + value + ' ';
            hasUserInfo = true;
          }
        }
        return { userdata, hasUserInfo };
      };

      return {
        /**
         * Attach the submit listener to `parent` (default document) — the
         * legacy `track_forms(parent, trackHidden)` surface.
         * @param {Document | HTMLElement} [parent]
         * @param {boolean} [trackHidden]
         */
        track(parent, trackHidden) { attach(parent, trackHidden); },

        /**
         * Record the user details a submitted form holds, through the users
         * plugin: fields with a `cly_user_{key}` class under that key, and
         * the email, username, phone, organization and name recognized by the
         * field's type, name, id or label. Passwords (also revealed ones),
         * payment card and one-time code fields, card numbers, hidden fields
         * without a `cly_user_{key}` class and fields named like secrets, bank
         * or identity data are never read, nor fields inside an element with
         * the `cly_user_ignore` class.
         * @param {Document | HTMLElement} [parent] - default document
         * @param {boolean} [useCustom] - record them as custom user properties
         */
        collectUserDetails(parent, useCustom) {
          if (typeof document === 'undefined') {
            ctx.logger.warn('collect_from_forms, window object is not available. Not collecting from forms.');
            return;
          }
          ctx.logger.info(`collect_from_forms, Starting to collect possible user data. DOM object provided:[${!!parent}] Submitting custom user property:[${!!useCustom}]`);
          const root = parent || document;
          if (typeof root.addEventListener !== 'function') return;
          fieldRules.watchPasswordFields(root);
          const handler = (event) => {
            try {
              const form = event && event.target;
              if (!form) return;
              const { userdata, hasUserInfo } = collectFromForm(root, form);
              if (!hasUserInfo) return;
              if (!client.users || typeof client.users.set !== 'function') {
                ctx.logger.warn("collect_from_forms, the 'users' plugin is not registered; nothing recorded");
                return;
              }
              ctx.logger.info('collect_from_forms, Gathered user data');
              client.users.set(useCustom ? { custom: userdata } : userdata);
              client.users.save?.();
            } catch (e) {
              ctx.logger.error(`collect_from_forms, failed to read the form: ${e}`);
            }
          };
          sdkAddListener(root, 'submit', handler);
          ctx.onDestroy(() => { sdkRemoveListener(root, 'submit', handler); });
        },
      };
    },
  };
}
