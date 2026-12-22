// https://github.com/openstreetmap/iD/issues/772
import { get, set, del } from 'idb-keyval';

/** @type {Storage} */
let _storage;
try { _storage = localStorage; } catch {}  // eslint-disable-line no-empty
_storage = _storage || (() => {
  let s = {};
  return {
    getItem: (k) => k in s ? s[k] : null,
    setItem: (k, v) => s[k] = v,
    removeItem: (k) => delete s[k]
  };
})();

const _listeners = {};

// Some keys can be kept apart from the rest (e.g. saved edits, by the server they are for): `_scope` goes before each of
// `_scopedKeys`, after the prefix
let _scope = '';
let _scopedKeys = new Set();

const storedKey = k => _prefix + (_scopedKeys.has(k) ? _scope : '') + k;

// Prepended to every stored key, so that several apps built on iD
// (e.g. iD and Lane Studio) can run on the same origin without sharing state
let _prefix = '';

//
// corePreferences is an interface for persisting basic key-value strings
// within and between iD sessions on the same site.
//
/**
 * @overload getter
 * @param {string} k
 * @param {undefined} [v]
 * @returns {string | null} the value
 */
/**
 * @overload setter
 * @param {string} k
 * @param {string | number | boolean | null} v
 * @returns {boolean} true if the action succeeded
 */
function corePreferences(k, v) {
  try {
    if (v === undefined) return _storage.getItem(storedKey(k));
    else if (v === null) _storage.removeItem(storedKey(k));
    else _storage.setItem(storedKey(k), v);

    if (_listeners[k]) {
      _listeners[k].forEach(handler => handler(v));
    }

    return true;
  } catch {

    if (typeof console !== 'undefined') {
      console.error('localStorage quota exceeded');
    }

    return false;
  }
}

// adds an event listener which is triggered whenever a preference changes
corePreferences.onChange = function(k, handler) {
  _listeners[k] = _listeners[k] || [];
  _listeners[k].push(handler);
};

/**
 * gets or sets the prefix used for all stored keys; set it before iD is initialised
 * @overload getter
 * @returns {string}
 */
/**
 * @overload setter
 * @param {string} val
 * @returns {typeof corePreferences}
 */
corePreferences.prefix = function(val) {
  if (val === undefined) return _prefix;
  _prefix = val;
  return corePreferences;
};

/**
 * keeps some keys under a scope of their own; set it before iD is initialised
 * @param {string} scope what goes before those keys ('' for none)
 * @param {string[]} keys
 */
corePreferences.scope = function(scope, keys) {
  _scope = scope;
  _scopedKeys = new Set(keys);
  return corePreferences;
};

/** the name a key is stored under, with its prefix and scope */
corePreferences.key = storedKey;

export { corePreferences as prefs };

export const asyncPrefs = {
  /** @type {typeof get} */
  get: (k, ...args) => get(storedKey(k), ...args),
  /** @type {typeof set} */
  set: (k, ...args) => set(storedKey(k), ...args),
  /** @type {typeof del} */
  del: (k, ...args) => del(storedKey(k), ...args)
};
