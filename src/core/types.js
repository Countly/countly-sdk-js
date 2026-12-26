/**
 * @typedef {Object} TransportResult
 * @property {boolean} ok                  true iff response satisfied the chosen validator
 * @property {number} status               HTTP status code (0 for network errors)
 * @property {string} body                 raw response body, may be ""
 * @property {number} durationMs           wall time from request start to response end
 */

/**
 * @typedef {Object} CountlyRequest
 * @property {string} url                  fully qualified or path; transport joins with base
 * @property {'GET'|'POST'} method
 * @property {Record<string, any>} payload
 * @property {'strict'|'broad'} [validator]   defaults to 'strict' for /i, 'broad' for direct
 * @property {string} [wire]               prebuilt wire string (web salt form); sent verbatim, else transport re-encodes payload
 * @property {{ base64: string, name?: string, type?: string, field?: string }} [upload]   image-upload side-channel; routes the transport to a multipart/form-data POST (never enters payload/salt)
 */

/**
 * @typedef {Object} Transport
 * @property {(request: CountlyRequest) => Promise<TransportResult>} send
 * @property {() => void} [destroy]
 */

/**
 * @typedef {Object} Storage
 * @property {(key: string) => Promise<string | null>} get
 * @property {(key: string, value: string) => Promise<void>} set
 * @property {(key: string) => Promise<void>} remove
 * @property {(prefix?: string) => Promise<string[]>} keys
 * @property {() => Promise<void>} [destroy]
 * @property {(key: string) => string | null} [getSync] read a value at once, for a storage that reads synchronously
 * @property {(key: string, value: string) => void} [setSync] store a value at once
 * @property {(key: string) => void} [removeSync] remove a value at once
 * @property {(prefix?: string) => string[]} [keysSync] list the keys at once
 * @property {(key: string) => Array<Envelope> | null} [getListSync] read the request queue at once, for a storage that keeps it in a form of its own
 * @property {(key: string, list: Array<Envelope>) => void} [setListSync] store the request queue at once; throws when it is not kept
 */

/**
 * @typedef {Object} Envelope
 * @property {number} id                  monotonic counter, unique per client lifetime
 * @property {string} url
 * @property {Record<string, any>} payload   device_id baked in; app_key + checksum stamped at send
 * @property {number} enqueuedAt
 * @property {'strict'|'broad'} validator
 * @property {{ base64: string, name?: string, type?: string, field?: string }} [upload]   image-upload binary side-channel (JSON-safe base64); survives persist/rehydrate, sent multipart by the transport
 */

/**
 * @typedef {Object} EnvelopeRuntime
 * @property {number} attempts
 * @property {any} [lastError]
 */

/**
 * The client instance returned by createClient. The full, precise shape lives
 * in the hand-written public declarations; it is
 * referenced here as `any` purely so this module's emitted .d.ts self-resolves
 * — otherwise `Client`/`InstallContext` dangle and any consumer building with
 * the default `skipLibCheck:false` inherits spurious TS2304 errors from inside
 * the shipped types.
 * @typedef {any} Client
 */

/**
 * The context object passed as the 2nd arg of Plugin.install (makeCtx, client.js).
 * @typedef {any} InstallContext
 */

/**
 * @typedef {Object} Plugin
 * @property {string} name
 * @property {string[]} [requires]
 * @property {string[]} [consentFeatures]
 * @property {(client: Client, ctx: InstallContext) => any} install
 * @property {(client: Client) => void} [destroy]
 */

export {};
