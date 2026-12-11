import { createHash, randomUUID } from 'node:crypto';
import ejs from './ejs-instance.ts';

type Data = Record<string, unknown>;

type RenderOptions = {
  async?: boolean;
  context?: unknown;
  scope?: unknown;
  [option: string]: unknown;
};

type CachedTemplate = {
  /** The options EJS compiled the template with: the compiled function reads `context`, its `this`, from them at each call. */
  options: Record<string, unknown>;
  render: (data: Data) => string;
};

/** Past this many templates, the least recently used one is dropped. */
const CACHED_TEMPLATES_LIMIT = 2000;

/**
 * The templates compiled by every EJS format, so a template rendered again, once per entity of a generator for example,
 * or by another generator of the process, is not compiled again.
 */
const cachedTemplates = new Map<string, CachedTemplate>();
const functionIds = new WeakMap<object, string>();

/** The key of a function option: options are compared as JSON. */
const getFunctionId = (value: object): string => {
  let id = functionIds.get(value);
  if (id === undefined) {
    id = randomUUID();
    functionIds.set(value, id);
  }

  return id;
};

const getCachedTemplate = (text: string, options: RenderOptions): CachedTemplate => {
  const template = new ejs.Template(text, { ...options, context: undefined });
  // A compiled template depends on its text and on the options EJS keeps, with its defaults applied: the filename, the
  // delimiters, the functions...
  const key = `${createHash('sha1').update(text).digest('hex')} ${JSON.stringify(template.opts, (_key, value: unknown) =>
    typeof value === 'function' ? getFunctionId(value) : value,
  )}`;
  let cached = cachedTemplates.get(key);
  if (cached) {
    // Moved to the end, as the most recently used.
    cachedTemplates.delete(key);
  } else {
    cached = { options: template.opts, render: template.compile() as CachedTemplate['render'] };
    // Past the limit, drop the least recently used one, the first of the map.
    for (const leastRecentlyUsed of cachedTemplates.keys()) {
      if (cachedTemplates.size < CACHED_TEMPLATES_LIMIT) {
        break;
      }

      cachedTemplates.delete(leastRecentlyUsed);
    }
  }

  cachedTemplates.set(key, cached);
  return cached;
};

/** The options of the render whose includes are rendered through this cache, while it renders. */
let includeOptions: RenderOptions | undefined;

// An include is compiled by EJS at each call. With its `cache` option, EJS asks `ejs.cache` for the include first: while
// a template of this cache renders, it gets one rendering the include through this cache, with the options of the render
// and the include's filename, as EJS compiles it. Else EJS compiles it, and `set` keeps nothing.
ejs.cache = {
  get(filename: string) {
    const options = includeOptions;
    return options
      ? (includeData: Data) =>
          renderTemplate(String(ejs.fileLoader(filename)).replace(/^\uFEFF/, ''), includeData, { ...options, filename }) as string
      : undefined;
  },
  set() {},
};

/**
 * Render a template as `ejs.render()` does, compiling it once for the renders of the same text with the same options.
 * The `context` of each render is applied for the time of the call, so the cache keeps none.
 */
export const renderTemplate = (text: string, data: Data, options: RenderOptions): string | Promise<string> => {
  // An async template can include a partial after an `await`, when the shared compiled template could hold the context
  // of another render: it is compiled at each render. `scope`, the deprecated name of `context`, is left to EJS, which
  // applies it and warns about it. Both are read as EJS reads them, as booleans.
  if (options.async || options.scope) {
    // The `cache` of this EJS keeps nothing: the option would only give the includes of a render in progress.
    return ejs.render(text, data, { ...options, cache: false });
  }

  // The includes are left to EJS with an `includer`, which can give the include's text.
  const includesCached = typeof options.includer !== 'function';
  const cached = getCachedTemplate(text, includesCached ? { ...options, cache: true } : options);
  const previousContext = cached.options.context;
  const previousIncludeOptions = includeOptions;
  cached.options.context = options.context;
  includeOptions = includesCached ? options : undefined;
  try {
    return cached.render(data);
  } finally {
    cached.options.context = previousContext;
    includeOptions = previousIncludeOptions;
  }
};
