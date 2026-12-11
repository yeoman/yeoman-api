import { createRequire } from 'node:module';
import type sharedEjs from 'ejs';

const require = createRequire(import.meta.url);

/**
 * The EJS of this package: an instance of its own, loaded from EJS's CommonJS build out of the require cache, so its
 * `cache`, set by this package, is not the one of the EJS of the process. Loaded synchronously, so this package can be
 * loaded with `require()`.
 */
export const loadEjsInstance = (): typeof sharedEjs => {
  const id = require.resolve('ejs');
  const shared = require.cache[id];
  delete require.cache[id];
  try {
    return require('ejs') as typeof sharedEjs;
  } finally {
    if (shared) {
      require.cache[id] = shared;
    } else {
      delete require.cache[id];
    }
  }
};

const ejs = loadEjsInstance();

export default ejs;
