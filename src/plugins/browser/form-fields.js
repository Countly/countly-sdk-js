/**
 * Rules for reading form fields without reading what must stay private:
 * passwords (also revealed ones), payment card and one-time code fields,
 * card numbers, and fields named like secrets, bank or identity data.
 */

const SENSITIVE_FIELD_PARTS = ['password', 'passwd', 'passwort', 'passcode', 'passphrase', 'cardnum', 'ccnum', 'ccexp', 'cardexp',
  'creditcard', 'debitcard', 'cardholder', 'nameoncard', 'securitycode', 'securitynum', 'seccode', 'verificationcode', 'onetimecode',
  'authcode', 'iban', 'routingnum', 'sortcode', 'accountnum', 'bankaccount', 'socialsec', 'socsec', 'nationalid', 'taxid', 'taxnum',
  'passport', 'driverlicen', 'driverslicen', 'apikey', 'privatekey', 'clientsecret', 'accesstoken', 'authtoken', 'csrf', 'xsrf'];

// Short words that mark a sensitive field only as a whole word, so "pin_code" matches and "shipping" does not.
const SENSITIVE_FIELD_WORDS = ['pass', 'pwd', 'pw', 'pin', 'otp', 'cc', 'cvv', 'cvc', 'csc', 'cvn', 'exp', 'expiry', 'pan', 'ssn',
  'bic', 'swift', 'token', 'secret', 'auth'];

const PHONE_FIELD_PARTS = ['phone', 'mobile', 'telefon', 'msisdn'];
const PHONE_FIELD_WORDS = ['tel', 'cell', 'gsm'];

/**
 * Whether a field's name, id or label contains one of the parts, or one of
 * the words as a whole word (split at separators, digits and camelCase humps).
 * @param {*} text
 * @param {string[]} parts
 * @param {string[]} words
 * @returns {boolean}
 */
function fieldNameMatches(text, parts, words) {
  if (typeof text !== 'string' || !text) return false;
  const joined = text.toLowerCase().replace(/[^a-z0-9]/g, '');
  for (let i = 0; i < parts.length; i++) {
    if (joined.indexOf(parts[i]) !== -1) return true;
  }
  const split = text.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/);
  for (let j = 0; j < split.length; j++) {
    if (words.indexOf(split[j]) !== -1) return true;
  }
  return false;
}

/**
 * Whether a field's name, id or label marks it as holding a secret or
 * payment, bank or identity data.
 * @param {*} text
 * @returns {boolean}
 */
export function isSensitiveFieldName(text) {
  return fieldNameMatches(text, SENSITIVE_FIELD_PARTS, SENSITIVE_FIELD_WORDS);
}

/**
 * Whether a field's name, id or label marks it as a phone number field.
 * @param {*} text
 * @returns {boolean}
 */
export function isPhoneFieldName(text) {
  return fieldNameMatches(text, PHONE_FIELD_PARTS, PHONE_FIELD_WORDS);
}

/**
 * Whether a value holds a payment card number: a run of 13 to 19 digits,
 * single spaces or dashes allowed between them, that passes the Luhn check.
 * @param {*} value
 * @returns {boolean}
 */
export function looksLikeCardNumber(value) {
  if (typeof value !== 'string') return false;
  const runs = /\d(?:[ -]?\d)*/g;
  let run;
  while ((run = runs.exec(value)) !== null) {
    // card numbers are never written after a "+", international phone numbers are
    if (run.index > 0 && value.charAt(run.index - 1) === '+') continue;
    const digits = run[0].replace(/\D/g, '');
    if (digits.length < 13 || digits.length > 19) continue;
    let sum = 0;
    for (let i = 0; i < digits.length; i++) {
      let digit = +digits.charAt(digits.length - 1 - i);
      if (i % 2 === 1) {
        digit *= 2;
        if (digit > 9) digit -= 9;
      }
      sum += digit;
    }
    if (sum % 10 === 0) return true;
  }
  return false;
}

/**
 * Whether a whole value is shaped like a US social security number,
 * 123-45-6789 or 123456789. The separators must match, so a ZIP+4 code such
 * as 12345-6789 is not taken for one.
 * @param {*} value
 * @returns {boolean}
 */
export function looksLikeSsn(value) {
  return typeof value === 'string' && /^\d{3}([ -]?)\d{2}\1\d{4}$/.test(value.trim());
}

/**
 * Whether a whole value is shaped like a phone number: digits, spaces and
 * ( ) . / - signs with an optional leading +, holding 5 to 15 digits.
 * @param {*} value
 * @returns {boolean}
 */
export function isPhoneShaped(value) {
  if (typeof value !== 'string' || !/^\+?[\d\s()./-]+$/.test(value.trim())) return false;
  const digitCount = value.replace(/\D/g, '').length;
  return digitCount >= 5 && digitCount <= 15;
}

/**
 * Whether a whole value is one email address.
 * @param {*} value
 * @returns {boolean}
 */
export function isWholeEmail(value) {
  return typeof value === 'string' && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value.trim());
}

/**
 * The lowercased tokens of a field's autocomplete attribute.
 * @param {Element} input
 * @returns {string[]}
 */
export function autocompleteTokens(input) {
  const autocomplete = typeof input.getAttribute === 'function' ? input.getAttribute('autocomplete') : null;
  return autocomplete ? autocomplete.toLowerCase().split(/\s+/) : [];
}

/**
 * Field rules that remember password fields, so a password the visitor
 * reveals as text is still never read.
 * @returns {{ watchPasswordFields: (root: any) => void, neverReadField: (input: any) => boolean,
 *             ignoredByMarkup: (input: any) => boolean, hasSensitiveName: (input: any, labelText?: string) => boolean }}
 */
export function createFieldRules() {
  const watchedRoots = new WeakMap();
  const passwordFields = new WeakMap();

  return {
    /**
     * Remember the password fields under a DOM root, also ones that become
     * password fields later and are switched to text afterwards.
     * @param {any} root
     */
    watchPasswordFields(root) {
      if (!root || typeof root.nodeType !== 'number' || watchedRoots.has(root)) return;
      watchedRoots.set(root, true);
      const current = typeof root.querySelectorAll === 'function' ? root.querySelectorAll('input[type=password]') : [];
      for (let i = 0; i < current.length; i++) passwordFields.set(current[i], true);
      if (typeof MutationObserver === 'function') {
        new MutationObserver((records) => {
          for (let j = 0; j < records.length; j++) {
            if (records[j].oldValue && records[j].oldValue.toLowerCase() === 'password') passwordFields.set(records[j].target, true);
          }
        }).observe(root, { attributes: true, attributeFilter: ['type'], attributeOldValue: true, subtree: true });
      }
    },

    /**
     * Whether a field must never be read: a password field, also one shown
     * as text after it was one, a payment card field or a one-time code field.
     * @param {any} input
     * @returns {boolean}
     */
    neverReadField(input) {
      if (input.type === 'password' || passwordFields.has(input)) return true;
      return autocompleteTokens(input).some((token) => token === 'current-password' || token === 'new-password'
        || token === 'one-time-code' || token.indexOf('cc-') === 0);
    },

    /**
     * Whether a field or one of its ancestors has the cly_user_ignore class.
     * @param {any} input
     * @returns {boolean}
     */
    ignoredByMarkup(input) {
      for (let node = input; node && node.nodeType === 1; node = node.parentNode) {
        if ((node.getAttribute('class') || '').indexOf('cly_user_ignore') !== -1) return true;
      }
      return false;
    },

    /**
     * Whether a field's name, id or labels mark it as holding a secret or
     * payment, bank or identity data.
     * @param {any} input
     * @param {string} [labelText] - text of a label found for the field
     * @returns {boolean}
     */
    hasSensitiveName(input, labelText) {
      if (isSensitiveFieldName(input.name) || isSensitiveFieldName(input.id) || isSensitiveFieldName(labelText)) return true;
      const labels = input.labels || [];
      for (let i = 0; i < labels.length; i++) {
        if (isSensitiveFieldName(labels[i].textContent)) return true;
      }
      return false;
    },
  };
}
