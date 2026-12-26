/**
 * Attribution plugin.
 *
 * Wire format (matches countly-sdk-js):
 *   - /i?campaign_id=...&campaign_user=...
 *
 * Both fields are written at the top level of the request payload.
 *
 * Gates:
 *   - consent bucket: 'attribution'
 *   - SBS gate: 'tracking' (global)
 *
 * @param {object} [opts]
 */
import { safeStringify } from '../../core/sanitize.js';

export function attribution(_opts = {}) {
  return {
    name: /** @type {const} */ ('attribution'),
    consentFeatures: ['attribution'],
    install(client, ctx) {
      ctx.logger.info('attribution, initialized');
      const requestCtx = {
        deviceId:  () => client.deviceId,
        serverLimits: () => ({
          maxKeyLength:          ctx.behaviorSettings.get('lkl'),
          maxValueSize:          ctx.behaviorSettings.get('lvs'),
          maxSegmentationValues: ctx.behaviorSettings.get('lsv'),
        }),
      };

      let storedCmpId = null;
      let storedCmpUid = null;
      let storedLoaded = false;
      const readStored = (name) => {
        try {
          return Promise.resolve(ctx.storage.get(`countly:${client.storageAppKey ?? client.appKey}:${name}`))
            .then((v) => (typeof v === 'string' && v.length ? v : null), () => null);
        } catch {
          return Promise.resolve(null);
        }
      };
      const storedReady = Promise.all([readStored('cmp_id'), readStored('cmp_uid')])
        .then(([id, uid]) => {
          storedCmpId = id;
          storedCmpUid = uid;
          storedLoaded = true;
        });


      /**
       * Whether a call must be ignored: without the attribution consent (logged at
       * verbose level) or while the server turned tracking off (a warning).
       * @param {string} fn - the public method, for the log line
       * @returns {boolean}
       */
      const ignoredBy = (fn) => {
        if (!ctx.consent.has('attribution')) {
          ctx.logger.verbose(`${fn}, consent not given for attribution; the call is ignored`);
          return true;
        }
        if (ctx.behaviorSettings.get('tracking') === false) {
          ctx.logger.warn(`${fn}, the server turned tracking off; the call is ignored`);
          ctx.logger.code('w505');
          return true;
        }
        return false;
      };

      const send = (data) => {
        const fields = {};
        if (data && typeof data === 'object') {
          if (typeof data.campaign_id === 'string' && data.campaign_id.length) {
            fields.campaign_id = data.campaign_id;
          }
          if (typeof data.campaign_user === 'string' && data.campaign_user.length) {
            fields.campaign_user = data.campaign_user;
          }
        }
        const push = () => {
          if (!fields.campaign_id) {
            fields.campaign_id = storedCmpId || 'cly_organic';
          }
          if (!fields.campaign_user && storedCmpUid) {
            fields.campaign_user = storedCmpUid;
          }
          ctx.queue.push(ctx.request.build(fields, requestCtx));
        };
        if (storedLoaded || (fields.campaign_id && fields.campaign_user)) push();
        else storedReady.then(push);
      };

      const api = {
        /**
         * Record a Countly campaign attribution.
         * @param {{ campaign_id?: string, campaign_user?: string }} data
         */
        recordCampaign(data) {
          ctx.logger.info(() => `recordCampaign, recording campaign:[${safeStringify(data)}]`);
          if (ignoredBy('recordCampaign')) return;
          send(data);
        },

        /**
         * Direct attribution; for the JS SDK this is currently an alias of
         * recordCampaign and emits the same top-level fields.
         * @param {{ campaign_id?: string, campaign_user?: string }} data
         */
        recordDirectAttribution(data) {
          ctx.logger.info(() => `recordDirectAttribution, recording direct attribution:[${safeStringify(data)}]`);
          if (ignoredBy('recordDirectAttribution')) return;
          send(data);
        },
      };
      return api;
    },
  };
}
