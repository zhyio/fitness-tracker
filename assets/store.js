/*
 * store.js — local-first persistence layer.
 *
 * Mirrors the reference project's data model but runs entirely on the client
 * using IndexedDB, so it deploys to GitHub Pages with no backend or secrets.
 *
 * Data shape (single row, keyed by a fixed user id):
 *   {
 *     user_id: string,
 *     exercises: { chest:[], shoulder:[], legs:[], back:[], abs:[] },
 *     custom_exercises: { chest:[], shoulder:[], legs:[], back:[], abs:[] },
 *     history: [ { date, parts:{...}, completed, total } ],
 *     last_reset: 'YYYY-MM-DD',
 *     updated_at: ISO string
 *   }
 */
(function (global) {
  'use strict';

  const DB_NAME = 'fitness-tracker';
  const DB_VERSION = 1;
  const STORE = 'kv';
  const DATA_KEY = 'fitness_data';
  const USER_ID = 'local-user';

  const BODY_PARTS = ['chest', 'shoulder', 'legs', 'back', 'abs'];

  function emptyByPart() {
    return BODY_PARTS.reduce((acc, p) => ((acc[p] = []), acc), {});
  }

  function defaultData() {
    return {
      user_id: USER_ID,
      exercises: emptyByPart(),
      custom_exercises: emptyByPart(),
      history: [],
      last_reset: '',
      updated_at: new Date().toISOString(),
    };
  }

  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!global.indexedDB) {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const req = global.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  function idbGet(key) {
    return openDB().then(
      (db) =>
        new Promise((resolve, reject) => {
          const tx = db.transaction(STORE, 'readonly');
          const req = tx.objectStore(STORE).get(key);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        })
    );
  }

  function idbSet(key, value) {
    return openDB().then(
      (db) =>
        new Promise((resolve, reject) => {
          const tx = db.transaction(STORE, 'readwrite');
          tx.objectStore(STORE).put(value, key);
          tx.oncomplete = () => resolve(value);
          tx.onerror = () => reject(tx.error);
        })
    );
  }

  // localStorage fallback when IndexedDB is blocked (e.g. private mode).
  const lsFallback = {
    get(key) {
      try {
        const raw = global.localStorage.getItem(DB_NAME + ':' + key);
        return Promise.resolve(raw ? JSON.parse(raw) : undefined);
      } catch (e) {
        return Promise.reject(e);
      }
    },
    set(key, value) {
      try {
        global.localStorage.setItem(DB_NAME + ':' + key, JSON.stringify(value));
        return Promise.resolve(value);
      } catch (e) {
        return Promise.reject(e);
      }
    },
  };

  function getRaw(key) {
    return idbGet(key).catch(() => lsFallback.get(key));
  }
  function setRaw(key, value) {
    return idbSet(key, value).catch(() => lsFallback.set(key, value));
  }

  // Merge stored data onto defaults so older/partial rows stay valid.
  function normalize(data) {
    const base = defaultData();
    if (!data || typeof data !== 'object') return base;
    const out = Object.assign(base, data);
    out.exercises = Object.assign(emptyByPart(), data.exercises || {});
    out.custom_exercises = Object.assign(emptyByPart(), data.custom_exercises || {});
    out.history = Array.isArray(data.history) ? data.history : [];
    return out;
  }

  const Store = {
    BODY_PARTS,
    USER_ID,
    defaultData,

    async load() {
      const raw = await getRaw(DATA_KEY);
      return normalize(raw);
    },

    async save(data) {
      data.updated_at = new Date().toISOString();
      await setRaw(DATA_KEY, data);
      return data;
    },

    async reset() {
      await setRaw(DATA_KEY, defaultData());
    },
  };

  global.FitnessStore = Store;
})(typeof window !== 'undefined' ? window : this);
