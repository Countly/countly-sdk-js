import { BusEvent } from '../../core/constants.js';

const LOCATION_KEYS = ['country_code', 'city', 'location', 'ip_address'];
const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const IPV6 = /^[0-9a-fA-F:.]+$/;

/**
 * Location plugin (guide § Recording Location).
 *
 * The location values (country code, city, GPS coordinates, IP address) are
 * kept in memory. Location is on while the "location" consent is given and
 * location tracking is allowed: by the server's `lt` while the behavior
 * settings contain it, otherwise by the app (disableLocation turns it off,
 * setLocation with a value turns it back on).
 *
 * - Every begin_session carries the stored values while location is on, and
 *   the empty location (`location=`) while it is off.
 * - When values are set, or become usable because the consent was given,
 *   they go with the next begin_session if one is still to come; otherwise in
 *   a separate location request, without the IP address.
 * - A location erase request (`location=`) goes out when the app turns
 *   location off, when the consent is removed, when the server turns location
 *   tracking off or stops overriding the app's off state, and at the end of
 *   init while location is off and no begin_session will be sent.
 *
 * Config: `location: { country | country_code, city, gps | latitude+longitude,
 * ip | ip_address }` and `disableLocation`.
 */
export function location() {
  return {
    name: /** @type {const} */ ('location'),
    consentFeatures: ['location'],
    install(client, ctx) {
      const cfg = client.config;
      const requestCtx = {
        deviceId: () => client.deviceId,
        serverLimits: () => ({
          maxKeyLength:          ctx.behaviorSettings.get('lkl'),
          maxValueSize:          ctx.behaviorSettings.get('lvs'),
          maxSegmentationValues: ctx.behaviorSettings.get('lsv'),
        }),
      };
      const given = (v) => v !== undefined && v !== null && v !== '';

      /**
       * The valid location values of a call; values in a wrong form are
       * logged as a warning and not used.
       * @returns {Record<string, string>}
       */
      const readValues = (fn, country, city, gps, ip) => {
        const out = {};
        if (given(country)) {
          if (typeof country === 'string' && /^[A-Z]{2}$/.test(country)) out.country_code = country;
          else { ctx.logger.warn(`${fn}, the country code must be two uppercase letters (ISO 3166-1 alpha-2); not used:[${String(country)}]`); ctx.logger.code('w700'); }
        }
        if (given(city)) {
          if (typeof city === 'string') out.city = city;
          else { ctx.logger.warn(`${fn}, the city must be a string; not used:[${String(city)}]`); ctx.logger.code('w700'); }
        }
        if (given(gps)) {
          const parts = typeof gps === 'string' ? gps.split(',').map((p) => p.trim()) : [];
          const lat = parts.length === 2 && /^-?\d+(\.\d+)?$/.test(parts[0]) ? Number(parts[0]) : NaN;
          const lng = parts.length === 2 && /^-?\d+(\.\d+)?$/.test(parts[1]) ? Number(parts[1]) : NaN;
          if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) out.location = `${parts[0]},${parts[1]}`;
          else { ctx.logger.warn(`${fn}, the gps coordinates must be "latitude,longitude" in decimal degrees; not used:[${String(gps)}]`); ctx.logger.code('w700'); }
        }
        if (given(ip)) {
          if (typeof ip === 'string' && (IPV4.test(ip) || (ip.indexOf(':') !== -1 && IPV6.test(ip)))) out.ip_address = ip;
          else { ctx.logger.warn(`${fn}, the ip address must be an IPv4 or IPv6 address; not used:[${String(ip)}]`); ctx.logger.code('w700'); }
        }
        if ((out.city !== undefined) !== (out.country_code !== undefined) && (out.city !== undefined || out.country_code !== undefined)) {
          ctx.logger.warn(`${fn}, city and country code should be given together; the server places a city only with its country`);
          ctx.logger.code('w770');
        }
        return out;
      };

      const configValues = () => {
        const loc = cfg.location && typeof cfg.location === 'object' ? cfg.location : {};
        const gps = loc.gps ?? (typeof loc.latitude === 'number' && typeof loc.longitude === 'number' ? `${loc.latitude},${loc.longitude}` : undefined);
        return readValues('setLocation', loc.country ?? loc.country_code, loc.city, gps, loc.ip ?? loc.ip_address);
      };

      let disabledByApp = cfg.disableLocation === true;
      let values = disabledByApp ? {} : configValues();
      let ready = false;
      let hadConsent = ctx.consent.has('location');

      const serverDecides = () => ctx.behaviorSettings.has?.('lt') === true;
      const allowed = () => ctx.behaviorSettings.get('tracking') !== false
        && (serverDecides() ? ctx.behaviorSettings.get('lt') === true : !disabledByApp);
      const on = () => ctx.consent.has('location') && allowed();
      let wasAllowed = allowed();

      const sessionRunning = () => client.sessions?.isActive?.() === true;
      const beginStillToCome = () => {
        if (!client.sessions) return false;
        if (!ctx.consent.has('sessions')) return false;
        if (ctx.behaviorSettings.get('st') === false || ctx.behaviorSettings.get('tracking') === false) return false;
        return !sessionRunning();
      };

      const queue = (fields) => ctx.queue.push(ctx.request.build(fields, requestCtx));
      /** What the server is to know: the values while location is on, nothing while it is off. */
      const present = () => (on() ? JSON.stringify(values) : '');
      let told = null;
      const sendErase = () => {
        ctx.logger.debug('location, sending a location erase request');
        queue({ location: '' });
        told = '';
      };

      /** Send the stored values in a separate request, without the IP address. */
      const sendValues = () => {
        const fields = {};
        for (const k of ['country_code', 'city', 'location']) if (values[k] !== undefined) fields[k] = values[k];
        if (Object.keys(fields).length) queue(fields);
        told = present();
      };

      /** The values became usable: they wait for a begin_session still to come, or go now. */
      const sendWhenUsable = () => {
        if (!on() || !Object.keys(values).length || beginStillToCome()) return;
        sendValues();
      };

      /** React to the server turning location tracking off or giving the decision back. */
      const reconsider = () => {
        const now = allowed();
        if (ready && wasAllowed && !now) {
          values = {};
          sendErase();
        }
        wasAllowed = now;
      };
      ctx.onBehaviorSettingsChanged(reconsider);
      ctx.bus.on(BusEvent.SBS_ANSWER, reconsider);

      ctx.onConsentChanged(({ silent, source } = {}) => {
        const has = ctx.consent.has('location');
        if (has === hadConsent) return;
        hadConsent = has;
        // stored server settings that require consent are read while the SDK starts: the config values wait for it then
        if (!has && !ready && source === 'requirement') return;
        if (!has) {
          values = {};
          if (!silent) sendErase();
          return;
        }
        if (ready) sendWhenUsable();
      });

      ctx.bus.on(BusEvent.CONSENT_REFUSED, () => { if (ready) sendErase(); });
      ctx.onReady?.(() => {
        ready = true;
        wasAllowed = allowed();
        if (told === present()) return;
        if (on()) sendWhenUsable();
        else if (!sessionRunning() && !beginStillToCome()) sendErase();
      });

      ctx.onHalt?.(() => { values = {}; });

      return {
        /**
         * Replace the stored location values. A value that is not given
         * clears the stored one; a call with a value turns location back on.
         * The values go with the next begin_session if one is still to come,
         * otherwise in a separate request right away (without the IP address).
         * Ignored while the server turns location tracking off.
         * @param {string|null} [countryCode] - ISO 3166-1 alpha-2, uppercase
         * @param {string|null} [city]
         * @param {string|null} [gpsCoordinates] - "latitude,longitude"
         * @param {string|null} [ipAddress]
         */
        setLocation(countryCode, city, gpsCoordinates, ipAddress) {
          ctx.logger.info(`setLocation, country_code:[${countryCode}], city:[${city}], gps:[${gpsCoordinates}], ip:[${ipAddress}]`);
          if (serverDecides() && ctx.behaviorSettings.get('lt') === false) {
            ctx.logger.info('setLocation, location tracking is turned off by the server; the call is ignored');
            return;
          }
          values = readValues('setLocation', countryCode, city, gpsCoordinates, ipAddress);
          if (!Object.keys(values).length) return;
          disabledByApp = false;
          wasAllowed = allowed();
          sendWhenUsable();
        },

        /**
         * Turn location off until setLocation is called with a value: the
         * stored values are cleared and a location erase request is sent,
         * unless the server keeps location tracking on.
         */
        disableLocation() {
          ctx.logger.info('disableLocation, turning location off');
          disabledByApp = true;
          values = {};
          wasAllowed = allowed();
          if (serverDecides() && ctx.behaviorSettings.get('lt') === true) {
            ctx.logger.debug('disableLocation, the server keeps location tracking on; no erase request is sent');
            return;
          }
          sendErase();
        },

        /**
         * The location parameters of a begin_session request: the stored
         * values while location is on, the empty location while it is off.
         * @returns {{country_code?: string, city?: string, ip_address?: string, location?: string}}
         */
        beginSessionFields() {
          told = present();
          if (!on()) return { location: '' };
          const fields = {};
          for (const k of LOCATION_KEYS) if (values[k] !== undefined) fields[k] = values[k];
          return fields;
        },
      };
    },
  };
}
