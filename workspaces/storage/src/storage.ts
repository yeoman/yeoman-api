import path from 'node:path';

/**
 * A value merged into another: every property optional, at every level.
 */
export type StorageMergeValue<T> = T extends unknown[] ? T : T extends object ? { [Key in keyof T]?: StorageMergeValue<T[Key]> } : T;

/**
 * How a storage reads and writes its file: the `parse`, `stringify`, `empty` and `mergeValue` of a merge format of
 * `@yeoman/format-editor`, so a merge format with `parse` and `stringify` is the format of a storage. Both are optional
 * as they are there, and needed here: a storage of a format without one throws.
 * `Merged` is the value `merge()` takes, a part of the value of the file by default.
 */
export type StorageFormat<T extends object, Merged = StorageMergeValue<T>> = {
  /** Converts the file to its value. */
  parse?: (file: { path: string; contents: Buffer }) => T;
  /** Converts the value to the contents of the file. */
  stringify?: (value: T) => string | Buffer;
  /** The value of a file that doesn't exist, `{}` by default. */
  empty?: () => T;
  /**
   * Merges a value into the value of the file, for `merge()`, and returns the new value, which may be the one given,
   * changed. Without it, plain objects are merged at every level.
   */
  mergeValue?: (current: T, value: Merged) => T;
};

/** The format of a storage, with the functions it needs. */
type StorageFormatFunctions<T extends object> = StorageFormat<T, any> & Required<Pick<StorageFormat<T, any>, 'parse' | 'stringify'>>;

/**
 * The part of a mem-fs-editor the storage uses. Any copy of mem-fs-editor fits.
 */
export type StorageEditor = {
  write(filepath: string, contents: string | Buffer): unknown;
  store: { get(filepath: string): { contents: Buffer | null } };
};

export type StorageOptions<T extends object, Merged = StorageMergeValue<T>> = {
  format: StorageFormat<T, Merged>;
  /**
   * When changes are written to the file:
   * - `'mutation'` (default): after each change, or at the end of `batch()`;
   * - `'manual'`: on `flush()`.
   */
  persist?: 'mutation' | 'manual';
};

export type StoragePath = readonly PropertyKey[];

export interface Storage<T extends object, Merged = StorageMergeValue<T>> {
  /** The absolute path of the file. */
  readonly path: string;
  /**
   * The value of the file, as a proxy: reads come from the file, and changes at any depth are written to it.
   * The proxy resolves its target on each access, so it keeps following the file when someone else writes it.
   */
  readonly value: T;
  /** A storage on a path of the value, sharing the file and its cache. A missing path is created on its first change. */
  child<C extends object = Record<string, any>>(childPath: PropertyKey | StoragePath): Storage<C>;
  /** A detached copy of the current value. */
  snapshot(): T;
  /**
   * The object of the current value at the path of the storage, not a proxy nor a copy, undefined when the path
   * doesn't lead to an object. A change made to it is in the value, and is written with the next change only.
   */
  raw(): T | undefined;
  /**
   * Merges a value into the value of the file, and writes it once: with the `mergeValue` of the format, or plain
   * objects merged at every level, any other value replacing the current one and an undefined one keeping it.
   * A child storage merges into the object of its path, at every level.
   */
  merge(value: Merged): void;
  /** Runs `callback` with the value, and writes the file once at the end. */
  batch(callback: (value: T) => void): void;
  /** Writes the changes not written yet. */
  flush(): void;
}

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null;

const isPlain = (value: object): boolean => {
  if (Array.isArray(value)) {
    return true;
  }

  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
};

const isPlainObject = (value: unknown): value is Record<string, unknown> => isObject(value) && !Array.isArray(value) && isPlain(value);

/**
 * `source` merged into `target`, as a new value: plain objects are merged at every level, any other value of `source`
 * (an array included) replaces the target's, and an undefined one keeps it. A `__proto__` key of `source` is ignored.
 */
const deepMerge = (target: unknown, source: unknown): unknown => {
  if (!isPlainObject(target) || !isPlainObject(source)) {
    return source === undefined ? target : source;
  }

  const merged: Record<string, unknown> = { ...target };
  for (const [key, value] of Object.entries(source)) {
    if (key !== '__proto__') {
      merged[key] = deepMerge(Object.hasOwn(merged, key) ? merged[key] : undefined, value);
    }
  }

  return merged;
};

/**
 * The value of a file, shared by every storage of the same store, file and format.
 */
class Core<T extends object> {
  private value?: T;
  /**
   * The contents of the file the value was read from or written with. mem-fs-editor gives a file new contents on every
   * write that changes it, so other contents mean someone else wrote the file.
   */
  private contents?: Buffer | null;
  private loaded = false;
  private batchDepth = 0;
  dirty = false;

  private readonly editor: StorageEditor;
  readonly path: string;
  private readonly format: StorageFormatFunctions<T>;

  constructor(editor: StorageEditor, path: string, format: StorageFormatFunctions<T>) {
    this.editor = editor;
    this.path = path;
    this.format = format;
  }

  private get fileContents(): Buffer | null {
    return this.editor.store.get(this.path).contents;
  }

  /** The current value, read again when someone else wrote the file. Changes not written are then lost. */
  root(): T {
    const contents = this.fileContents;
    if (!this.loaded || contents !== this.contents) {
      const value = contents === null ? (this.format.empty?.() ?? ({} as T)) : this.format.parse({ path: this.path, contents });
      if (!isObject(value)) {
        throw new TypeError(`${this.path} is not an object`);
      }

      this.value = value;
      this.contents = contents;
      this.loaded = true;
      this.dirty = false;
    }

    return this.value!;
  }

  /** Merges a value into the value of the file, with the format, or `deepMerge()`. */
  merge(value: unknown, manual: boolean): void {
    const current = this.root();
    const merged = this.format.mergeValue ? this.format.mergeValue(current, value) : deepMerge(current, value);
    if (!isObject(merged)) {
      throw new TypeError(`${this.path} is not an object`);
    }

    this.value = merged as T;
    this.changed(manual);
  }

  changed(manual: boolean): void {
    this.dirty = true;
    if (!manual && this.batchDepth === 0) {
      this.flush();
    }
  }

  batch(callback: () => void, manual: boolean): void {
    this.batchDepth++;
    try {
      callback();
    } finally {
      this.batchDepth--;
    }

    if (!manual && this.batchDepth === 0) {
      this.flush();
    }
  }

  flush(): void {
    if (!this.dirty) {
      return;
    }

    const contents = this.fileContents;
    if (contents !== this.contents) {
      // Someone else wrote the file: its contents win.
      this.root();
      return;
    }

    this.editor.write(this.path, this.format.stringify(this.value!));
    // The contents the store kept: new ones, or the former ones when they were equal.
    this.contents = this.fileContents;
    this.dirty = false;
  }
}

const cores = new WeakMap<object, Map<string, Map<StorageFormat<any, any>, Core<any>>>>();

const getCore = <T extends object>(editor: StorageEditor, filepath: string, format: StorageFormat<T, any>): Core<T> => {
  if (!format.parse || !format.stringify) {
    throw new Error('createStorage() needs a format with `parse` and `stringify`');
  }

  let files = cores.get(editor.store);
  if (!files) {
    files = new Map();
    cores.set(editor.store, files);
  }

  let formats = files.get(filepath);
  if (!formats) {
    formats = new Map();
    files.set(filepath, formats);
  }

  let core = formats.get(format) as Core<T> | undefined;
  if (!core) {
    core = new Core(editor, filepath, format as StorageFormatFunctions<T>);
    formats.set(format, core);
  }

  return core;
};

type ProxyNode = { proxy: object; isArray: boolean; children: Map<PropertyKey, ProxyNode> };

/**
 * The array methods that move the items of an array in place. Through the proxy, they would assign the proxies of the
 * items to the indexes of each other, and a proxy stands for the object at its path, already moved: they run on the
 * array of the file instead.
 */
const reorderingMethods = new Set<PropertyKey>(['sort', 'reverse', 'copyWithin']);

/** The raw objects of the proxies, so assigning a proxy stores its object. */
const rawObjects = new WeakMap<object, () => object | undefined>();

/**
 * The value to store for a value given: the object a proxy stands for, at any depth of the arrays and plain objects
 * given. A proxy follows a path, not an object: stored inside a value, it would stand for whatever gets to its path.
 * The proxies are replaced in the value given, which is stored by reference, not copied.
 */
const toRaw = (value: unknown, seen = new WeakSet<object>()): unknown => {
  if (!isObject(value)) {
    return value;
  }

  const raw = rawObjects.get(value);
  if (raw) {
    return raw();
  }

  if (isPlain(value) && !seen.has(value)) {
    seen.add(value);
    for (const key of Object.keys(value) as Array<keyof typeof value>) {
      const child: unknown = value[key];
      const rawChild = toRaw(child, seen);
      if (rawChild !== child) {
        (value as Record<PropertyKey, unknown>)[key] = rawChild;
      }
    }
  }

  return value;
};

/**
 * The value of a key of an object of the file: its own one. An inherited one, as `toString` or the prototype given by
 * `__proto__`, is no value of the file, and following it would lead a path to `Object.prototype`.
 */
const ownValue = (target: object, key: PropertyKey): unknown =>
  Object.hasOwn(target, key) ? (target as Record<PropertyKey, unknown>)[key] : undefined;

/** `__proto__` is never a key of a storage: assigned to an object, it sets its prototype and not a property. */
const isPrototypeKey = (key: PropertyKey): boolean => key === '__proto__';

const describePath = (filepath: string, valuePath: StoragePath) =>
  valuePath.length === 0 ? filepath : `${filepath}#${valuePath.map(String).join('.')}`;

class StorageImpl<T extends object, Merged = StorageMergeValue<T>> implements Storage<T, Merged> {
  private readonly core: Core<any>;
  private readonly basePath: StoragePath;
  private readonly manual: boolean;
  private readonly rootNode: ProxyNode;

  constructor(core: Core<any>, basePath: StoragePath, manual: boolean) {
    this.core = core;
    this.basePath = basePath;
    this.manual = manual;
    this.rootNode = this.createNode(basePath);
  }

  get path(): string {
    return this.core.path;
  }

  get value(): T {
    return this.nodeFor(this.rootNode, this.basePath, this.resolve(this.basePath)).proxy as T;
  }

  child<C extends object = Record<string, any>>(childPath: PropertyKey | StoragePath): Storage<C> {
    const relative = Array.isArray(childPath) ? childPath : [childPath];
    if (relative.some(key => isPrototypeKey(key))) {
      throw new TypeError(`${describePath(this.core.path, [...this.basePath, ...relative])} is not a path of a storage`);
    }

    return new StorageImpl<C>(this.core, [...this.basePath, ...relative], this.manual);
  }

  snapshot(): T {
    const value = this.resolve(this.basePath);
    return structuredClone(value ?? {}) as T;
  }

  raw(): T | undefined {
    return this.resolve(this.basePath) as T | undefined;
  }

  merge(value: Merged): void {
    const raw = toRaw(value);
    if (this.basePath.length === 0) {
      this.core.merge(raw, this.manual);
      return;
    }

    // The format merges the value of the file: a child merges into the object of its path.
    const merged = deepMerge(this.resolve(this.basePath) ?? {}, raw);
    (this.resolveForWrite(this.basePath.slice(0, -1)) as Record<PropertyKey, unknown>)[this.basePath.at(-1)!] = merged;
    this.core.changed(this.manual);
  }

  batch(callback: (value: T) => void): void {
    this.core.batch(() => callback(this.value), this.manual);
  }

  flush(): void {
    this.core.flush();
  }

  /** The object at a path of the current value, undefined when the path doesn't lead to an object. */
  private resolve(valuePath: StoragePath): object | undefined {
    let current: unknown = this.core.root();
    for (const key of valuePath) {
      if (!isObject(current)) {
        return undefined;
      }

      current = ownValue(current, key);
    }

    return isObject(current) ? current : undefined;
  }

  /** The object at a path of the current value, creating the missing objects of the path. */
  private resolveForWrite(valuePath: StoragePath): object {
    let current: Record<PropertyKey, unknown> = this.core.root() as Record<PropertyKey, unknown>;
    for (const [index, key] of valuePath.entries()) {
      let next = ownValue(current, key);
      if (next === undefined || next === null) {
        next = {};
        // The paths of a storage have no `__proto__` key: child() refuses it.
        Object.defineProperty(current, key, { value: next, writable: true, enumerable: true, configurable: true });
      } else if (!isObject(next)) {
        throw new TypeError(`${describePath(this.core.path, valuePath.slice(0, index + 1))} is not an object`);
      }

      current = next as Record<PropertyKey, unknown>;
    }

    return current;
  }

  /** The node of a path, replaced when the object at the path changed between an array and an object. */
  private nodeFor(node: ProxyNode, valuePath: StoragePath, target: object | undefined): ProxyNode {
    if (target !== undefined && Array.isArray(target) !== node.isArray) {
      const replacement = this.createNode(valuePath, Array.isArray(target));
      if (node === this.rootNode) {
        Object.assign(this.rootNode, replacement);
        return this.rootNode;
      }

      return replacement;
    }

    return node;
  }

  private createNode(valuePath: StoragePath, isArray = Array.isArray(this.resolve(valuePath))): ProxyNode {
    const node: ProxyNode = { proxy: {}, isArray, children: new Map() };
    const resolve = (): object => {
      const target = this.resolve(valuePath);
      if (target !== undefined && Array.isArray(target) !== isArray) {
        throw new TypeError(
          `${describePath(this.core.path, valuePath)} changed between an array and an object, read it again from the storage`,
        );
      }

      return target ?? (isArray ? [] : {});
    };

    const changed = () => this.core.changed(this.manual);

    node.proxy = new Proxy(isArray ? [] : {}, {
      get: (_target, key) => {
        if (isPrototypeKey(key)) {
          return;
        }

        if (isArray && reorderingMethods.has(key)) {
          return (...methodArguments: unknown[]) => {
            const array = this.resolve(valuePath);
            if (array !== undefined) {
              Reflect.apply(Reflect.get(Array.prototype, key) as (...items: unknown[]) => unknown, array, methodArguments);
              changed();
            }

            return node.proxy;
          };
        }

        const target = resolve();
        const value: unknown = Reflect.get(target, key);
        if (typeof key === 'symbol' || !isObject(value) || !Object.hasOwn(target, key)) {
          return value;
        }

        const childPath = [...valuePath, key];
        const cached = node.children.get(key);
        const child = cached ? this.nodeFor(cached, childPath, value) : this.createNode(childPath, Array.isArray(value));
        node.children.set(key, child);
        return child.proxy;
      },
      has: (_target, key) => Reflect.has(resolve(), key),
      ownKeys: () => Reflect.ownKeys(resolve()),
      getOwnPropertyDescriptor: (_target, key) => {
        const descriptor = Reflect.getOwnPropertyDescriptor(resolve(), key);
        // Only an array's length is not configurable, as on the array the proxy is built on.
        return descriptor && !(isArray && key === 'length') ? { ...descriptor, configurable: true } : descriptor;
      },
      set: (_target, key, value) => {
        if (isPrototypeKey(key)) {
          throw new TypeError(`${describePath(this.core.path, [...valuePath, key])} is not a path of a storage`);
        }

        const result = Reflect.set(this.resolveForWrite(valuePath), key, toRaw(value));
        changed();
        return result;
      },
      defineProperty: (_target, key, descriptor) => {
        if (isPrototypeKey(key)) {
          throw new TypeError(`${describePath(this.core.path, [...valuePath, key])} is not a path of a storage`);
        }

        const result = Reflect.defineProperty(this.resolveForWrite(valuePath), key, {
          ...descriptor,
          ...('value' in descriptor ? { value: toRaw(descriptor.value) } : {}),
        });
        changed();
        return result;
      },
      deleteProperty: (_target, key) => {
        const target = this.resolve(valuePath);
        if (target === undefined || !Object.hasOwn(target, key)) {
          return true;
        }

        const result = Reflect.deleteProperty(target, key);
        changed();
        return result;
      },
    });
    rawObjects.set(node.proxy, () => this.resolve(valuePath));
    return node;
  }
}

/**
 * Create a storage: the value of a file of a mem-fs store, as an object whose changes are written to the file.
 *
 * Storages of the same store, file and format share the value and its cache, whichever editor created them.
 */
export function createStorage<T extends object = Record<string, any>, Merged = StorageMergeValue<T>>(
  editor: StorageEditor,
  filepath: string,
  { format, persist = 'mutation' }: StorageOptions<T, Merged>,
): Storage<T, Merged> {
  const core = getCore(editor, path.resolve(filepath), format);
  return new StorageImpl<T, Merged>(core, [], persist === 'manual');
}
