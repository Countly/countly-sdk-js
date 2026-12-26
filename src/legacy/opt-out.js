import { BusEvent } from '../core/constants.js';

/**
 * The opt-out switch of countly-sdk-web (`opt_out`, `opt_in` and `ignore_visitor`) for the script-tag API. It adds
 * `optOut()`, `optIn()` and `isOptedOut` to the client: while the visitor is opted out, events and requests are
 * dropped, waiting ones stay in the queue and nothing is sent, also on the next pages. The modular API leaves it out,
 * as its visitors opt out with consent (guide § Platform Specifics).
 * @returns {{ name: string, install: (client: any, ctx: any) => void }} the plugin
 */
export function optOut() {
  return {
    name: 'visitor-switch',
    install(client, ctx) {
      const key = `countly:${client.storageAppKey}:optout`;

      const failed = (error) => {
        ctx.logger.error('opt-out persist failed', error);
        ctx.logger.code('e501');
      };
      const store = (action) => {
        try {
          Promise.resolve(action()).catch(failed);
        } catch (error) {
          failed(error);
        }
      };

      Object.defineProperty(client, 'isOptedOut', { get: () => ctx.tracking.isOptedOut() });

      // the tab in which the visitor chose has stored it and unsubscribed this browser from push
      ctx.bus.on(BusEvent.OTHER_TAB_STORED, ({ name, value }) => {
        const optedOut = value === true;
        if (name !== 'optout' || optedOut === ctx.tracking.isOptedOut()) return;
        ctx.logger.info(`${optedOut ? 'optOut, tracking disabled' : 'optIn, tracking re-enabled'} for this visitor in another tab`);
        ctx.tracking.setOptedOut(optedOut);
        if (!optedOut) ctx.bus.emit(BusEvent.OPTED_IN);
      });

      /** Stop all recording and sending for this visitor and store the choice, until `optIn()`. */
      client.optOut = () => {
        if (!ctx.tracking.isOptedOut()) {
          ctx.logger.info('optOut, tracking disabled for this visitor');
          ctx.tracking.setOptedOut(true);
          store(() => ctx.storage.set(key, 'true'));
        }
        ctx.bus.emit(BusEvent.OPTED_OUT);
      };

      /**
       * End the opt-out. The requests that the start of the page left out are sent now; a visitor ignored as a bot
       * stays ignored.
       */
      client.optIn = () => {
        if (ctx.tracking.isOptedOut()) {
          ctx.logger.info('optIn, tracking re-enabled for this visitor');
          store(() => ctx.storage.remove(key));
          ctx.tracking.setOptedOut(false);
        }
        ctx.bus.emit(BusEvent.OPTED_IN);
      };
    },
  };
}
