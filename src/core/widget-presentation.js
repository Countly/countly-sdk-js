/**
 * Segmentation keys the server and the widget and content pages read on
 * content and feedback widget events. The global content segmentation never
 * sets them, nor any key that starts with CONTENT_RESERVED_SEGMENTATION_PREFIX.
 */
export const CONTENT_RESERVED_SEGMENTATION_KEYS = /* @__PURE__ */ Object.freeze([
  'widget_id', 'platform', 'app_version', 'rating', 'ratingSum', 'comment', 'email', 'contactMe',
  'platform_version_rate', 'shown', 'closed', 'answered', 'answers', 'type', 'summaryUpdated',
  'campaign_id', 'schedule_id', 'content_id', 'journey_id', 'journey_definition_id', 'journey_instance_id',
  'journeyId', 'journeyDefinitionId', 'journeyInstanceId', 'blockId', 'dismissed', 'element', 'element_id',
  'started', 'commented',
]);

export const CONTENT_RESERVED_SEGMENTATION_PREFIX = 'answ';

const isValue = (v) => typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v));

const isReserved = (key) => CONTENT_RESERVED_SEGMENTATION_KEYS.indexOf(key) !== -1
  || key.indexOf(CONTENT_RESERVED_SEGMENTATION_PREFIX) === 0;

/**
 * What content and feedback widgets share: the theme they are told to show
 * (their `th` page parameter) and the global content segmentation added to
 * their events.
 *
 * The theme is "dark" or "light" as set by the app, false to tell the pages
 * no theme, or null to follow the page: the color scheme it declares, when it
 * declares only one, otherwise the browser's setting.
 *
 * @param {{ logger: { debug: Function, warn: Function },
 *           limits: () => { maxKeyLength: number, maxValueSize: number, maxSegmentationValues: number },
 *           theme?: 'dark'|'light'|false|null, segmentation?: Record<string, any>|null }} opts
 */
export function createWidgetPresentation({ logger, limits, theme, segmentation }) {
  let currentTheme = null;
  let globalSegmentation = {};

  const cut = (value, max) => (typeof value === 'string' && value.length > max ? value.slice(0, max) : value);

  const api = {
    /**
     * Keep the theme content and feedback widgets are told to show.
     * @param {'dark'|'light'|false|null|undefined} next
     * @param {string} caller - name of the calling method, for the log
     */
    setTheme(next, caller) {
      if (next === null || next === undefined) {
        currentTheme = null;
        logger.debug(`${caller}, content and feedback widgets follow the page's theme`);
        return;
      }
      if (next !== 'dark' && next !== 'light' && next !== false) {
        logger.warn(`${caller}, unknown theme:[${String(next)}], expected "dark", "light", false or null; keeping ${currentTheme === null ? "the page's theme" : `[${currentTheme}]`}`);
        return;
      }
      currentTheme = next;
      logger.debug(next === false
        ? `${caller}, content and feedback widgets are told no theme`
        : `${caller}, content and feedback widgets are shown in the [${next}] theme`);
    },

    /**
     * The `th` value of the pages: "d" or "l", or null when no theme is known
     * or it is turned off.
     * @returns {'d'|'l'|null}
     */
    themeParam() {
      if (currentTheme === false) return null;
      if (currentTheme) return currentTheme === 'dark' ? 'd' : 'l';
      try {
        if (typeof window === 'undefined' || typeof document === 'undefined') return null;
        const schemes = (value) => String(value || '').split(/[\s,]+/).filter((s) => s === 'dark' || s === 'light');
        let declared = document.documentElement && typeof window.getComputedStyle === 'function'
          ? schemes(window.getComputedStyle(document.documentElement).colorScheme)
          : [];
        if (!declared.length) {
          const meta = document.querySelector("meta[name='color-scheme']");
          declared = schemes(meta && meta.getAttribute('content'));
        }
        if (declared.length === 1) return declared[0] === 'dark' ? 'd' : 'l';
        if (typeof window.matchMedia === 'function') {
          if (window.matchMedia('(prefers-color-scheme: dark)').matches) return 'd';
          if (window.matchMedia('(prefers-color-scheme: light)').matches) return 'l';
        }
      } catch (e) {
        logger.debug(`currentContentTheme, could not read the page's theme: ${e}`);
      }
      return null;
    },

    /**
     * A content or widget page URL with `th` added to its query, before any
     * fragment; unchanged when no theme is known.
     * @param {string} url
     * @returns {string}
     */
    withTheme(url) {
      const th = api.themeParam();
      if (!th || typeof url !== 'string') return url;
      const hashAt = url.indexOf('#');
      const page = hashAt === -1 ? url : url.slice(0, hashAt);
      const hash = hashAt === -1 ? '' : url.slice(hashAt);
      return `${page}${page.indexOf('?') === -1 ? '?' : '&'}th=${th}${hash}`;
    },

    /**
     * Keep the segmentation added to every content and feedback widget event,
     * in place of the one kept before. Reserved keys and values other than
     * strings, numbers, booleans and lists of those are left out with a
     * warning, and what is kept is held to the SDK's limits.
     * @param {Record<string, any>|null|undefined} next - null or an empty object clears it
     * @param {string} caller - name of the calling method, for the log
     */
    setGlobalSegmentation(next, caller) {
      if (next === null || next === undefined
          || (typeof next === 'object' && !Array.isArray(next) && !Object.keys(next).length)) {
        globalSegmentation = {};
        logger.debug(`${caller}, cleared the global content segmentation`);
        return;
      }
      if (typeof next !== 'object' || Array.isArray(next)) {
        globalSegmentation = {};
        logger.warn(`${caller}, the global content segmentation must be an object; cleared it instead`);
        return;
      }
      const lim = limits();
      const kept = {};
      const reserved = [];
      const unsupported = [];
      for (const key of Object.keys(next)) {
        const value = next[key];
        if (isReserved(key) || isReserved(key.slice(0, lim.maxKeyLength))) {
          reserved.push(key);
        } else if (isValue(value)) {
          kept[key] = value;
        } else if (Array.isArray(value)) {
          const items = value.filter(isValue);
          if (items.length < value.length) unsupported.push(`${key} (some items)`);
          kept[key] = items.map((item) => cut(item, lim.maxValueSize));
        } else {
          unsupported.push(key);
        }
      }
      if (reserved.length) {
        logger.warn(`${caller}, left out keys the server and the widget and content pages read on these events:[${reserved.join(', ')}]`);
      }
      if (unsupported.length) {
        logger.warn(`${caller}, left out values that are not a string, number, boolean or a list of those:[${unsupported.join(', ')}]`);
      }
      const limited = {};
      for (const key of Object.keys(kept).slice(0, lim.maxSegmentationValues)) {
        limited[cut(key, lim.maxKeyLength)] = cut(kept[key], lim.maxValueSize);
      }
      globalSegmentation = limited;
      logger.debug(`${caller}, global content segmentation set:[${JSON.stringify(globalSegmentation)}]`);
    },

    /**
     * An event's segmentation with the global content segmentation added
     * after its own keys, which win.
     * @param {Record<string, any>|undefined} own
     * @returns {Record<string, any>}
     */
    withGlobalSegmentation(own) {
      const merged = own && typeof own === 'object' && !Array.isArray(own) ? { ...own } : {};
      for (const key of Object.keys(globalSegmentation)) {
        if (!Object.prototype.hasOwnProperty.call(merged, key)) merged[key] = globalSegmentation[key];
      }
      return merged;
    },
  };

  if (theme !== undefined) api.setTheme(theme, 'initialize');
  if (segmentation !== undefined) api.setGlobalSegmentation(segmentation, 'initialize');
  return api;
}

/**
 * The widget presentation of a client: made by the first plugin that shows widgets (content, feedback or star
 * rating) and shared by all of them, so that a theme or global segmentation set through one applies to all.
 * @param {Record<string, any>} ctx - the plugin's context
 * @returns {ReturnType<typeof createWidgetPresentation>} the client's widget presentation
 */
export function sharedWidgetPresentation(ctx) {
  return ctx.shared('widgetPresentation', ({ logger, behaviorSettings, config }) => {
    const presentation = createWidgetPresentation({
      logger: logger.child('ModuleContent'),
      limits: () => ({
        maxKeyLength: behaviorSettings.get('lkl'),
        maxValueSize: behaviorSettings.get('lvs'),
        maxSegmentationValues: behaviorSettings.get('lsv'),
      }),
      theme: config.contentTheme,
      segmentation: config.globalContentSegmentation,
    });
    ctx.onHalt(() => presentation.setGlobalSegmentation(null, 'halt'));
    return presentation;
  });
}
