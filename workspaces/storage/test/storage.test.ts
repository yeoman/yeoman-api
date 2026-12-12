import path from 'node:path';
import { Duplex } from 'node:stream';
import { create as createMemFs } from 'mem-fs';
import { type MemFsEditor, create as createEditor } from 'mem-fs-editor';
import { beforeEach, describe, expect, it } from 'expect-node';
import { type StorageFormat, createStorage } from '../src/index.ts';

const json: StorageFormat<Record<string, any>> = {
  parse: ({ contents }) => JSON.parse(contents.toString()) as Record<string, any>,
  stringify: value => `${JSON.stringify(value)}\n`,
};

describe('createStorage', () => {
  let editor: MemFsEditor;
  let filepath: string;

  const read = () => JSON.parse(editor.read(filepath)!) as unknown;

  beforeEach(() => {
    editor = createEditor(createMemFs());
    filepath = path.resolve('storage-test', 'file.json');
  });

  describe('reading', () => {
    it('gives the raw object of its path', () => {
      editor.write(filepath, '{"a":{"b":{"c":1}}}');
      const storage = createStorage(editor, filepath, { format: json });
      const raw = storage.raw()!;
      expect(structuredClone(raw)).toEqual({ a: { b: { c: 1 } } });
      expect(storage.child(['a', 'b']).raw()).toBe(raw.a.b);
      expect(storage.child('missing').raw()).toBeUndefined();
    });

    it('writes a change of the raw object with the next change', () => {
      editor.write(filepath, '{"a":{"b":1}}');
      const storage = createStorage(editor, filepath, { format: json });
      storage.child('a').raw()!.c = 2;
      expect(read()).toEqual({ a: { b: 1 } });
      storage.value.d = 3;
      expect(read()).toEqual({ a: { b: 1, c: 2 }, d: 3 });
    });

    it('gives the raw object read again after someone else wrote the file', () => {
      editor.write(filepath, '{"a":1}');
      const storage = createStorage(editor, filepath, { format: json });
      const before = storage.raw();
      editor.write(filepath, '{"a":2}');
      expect(storage.raw()).not.toBe(before);
      expect(storage.raw()).toEqual({ a: 2 });
    });

    it('reads the file', () => {
      editor.write(filepath, '{"a":1,"b":{"c":2}}');
      const { value } = createStorage(editor, filepath, { format: json });
      expect(value.a).toBe(1);
      expect(value.b.c).toBe(2);
      expect({ ...value }).toEqual({ a: 1, b: { c: 2 } });
      expect(Object.keys(value)).toEqual(['a', 'b']);
      expect('a' in value).toBe(true);
      expect('z' in value).toBe(false);
    });

    it('reads a missing file as empty', () => {
      const storage = createStorage(editor, filepath, { format: json });
      expect({ ...storage.value }).toEqual({});
      expect(editor.exists(filepath)).toBe(false);
    });

    it('reads a missing file with the format empty value', () => {
      const storage = createStorage(editor, filepath, { format: { ...json, empty: () => ({ empty: true }) } });
      expect(storage.value.empty).toBe(true);
    });

    it('resolves relative paths', () => {
      const storage = createStorage(editor, path.relative(process.cwd(), filepath), { format: json });
      expect(storage.path).toBe(filepath);
    });

    it('throws when the file is not an object', () => {
      editor.write(filepath, '1');
      expect(() => createStorage(editor, filepath, { format: json }).value).toThrow(`${filepath} is not an object`);
    });

    it('returns the same proxy for the same object', () => {
      editor.write(filepath, '{"a":{"b":1}}');
      const { value } = createStorage(editor, filepath, { format: json });
      expect(value.a).toBe(value.a);
    });

    it('follows the file when someone else writes it', () => {
      editor.write(filepath, '{"a":{"b":1}}');
      const storage = createStorage(editor, filepath, { format: json });
      const nested = storage.value.a;
      editor.write(filepath, '{"a":{"b":2}}');
      expect(nested.b).toBe(2);
      expect(storage.value.a.b).toBe(2);
    });

    it('follows the file when a pipeline transform gives it new contents', async () => {
      editor.write(filepath, '{"a":1}');
      const storage = createStorage(editor, filepath, { format: json });
      expect(storage.value.a).toBe(1);
      await editor.store.pipeline(
        Duplex.from(async function* (files: AsyncGenerator<{ contents: Buffer | null }>) {
          for await (const file of files) {
            file.contents = Buffer.from('{"a":2}');
            yield file;
          }
        }),
      );
      expect(storage.value.a).toBe(2);
    });

    it('reads a deleted file as empty', () => {
      editor.write(filepath, '{"a":1}');
      const storage = createStorage(editor, filepath, { format: json });
      expect(storage.value.a).toBe(1);
      editor.delete(filepath);
      expect({ ...storage.value }).toEqual({});
    });

    it('parses once for every storage of the file', () => {
      let parses = 0;
      const format: StorageFormat<Record<string, any>> = {
        ...json,
        parse(file) {
          parses++;
          return json.parse!(file);
        },
      };
      editor.write(filepath, '{"a":{"b":1}}');
      const storage = createStorage(editor, filepath, { format });
      const other = createStorage(createEditor(editor.store), filepath, { format });
      expect(storage.value.a.b).toBe(1);
      expect(other.child('a').value.b).toBe(1);
      expect(parses).toBe(1);
      storage.value.c = 1;
      expect(other.value.c).toBe(1);
      expect(parses).toBe(1);
    });

    it('snapshots a detached copy', () => {
      editor.write(filepath, '{"a":{"b":1}}');
      const storage = createStorage(editor, filepath, { format: json });
      const snapshot = storage.snapshot();
      snapshot.a.b = 2;
      expect(snapshot).toEqual({ a: { b: 2 } });
      expect(storage.value.a.b).toBe(1);
      expect(storage.child('missing').snapshot()).toEqual({});
    });

    it('returns values reached through the prototype as they are', () => {
      editor.write(filepath, '{"a":[1,2]}');
      const { value } = createStorage(editor, filepath, { format: json });
      expect(value.toString).toBe(Object.prototype.toString);
      expect([...value.a]).toEqual([1, 2]);
    });
  });

  describe('writing', () => {
    it('writes each change', () => {
      const { value } = createStorage(editor, filepath, { format: json });
      value.a = 1;
      expect(read()).toEqual({ a: 1 });
      value.b = { c: 2 };
      expect(read()).toEqual({ a: 1, b: { c: 2 } });
    });

    it('writes nested changes', () => {
      editor.write(filepath, '{"a":{"b":{"c":1}}}');
      const { value } = createStorage(editor, filepath, { format: json });
      value.a.b.c = 2;
      expect(read()).toEqual({ a: { b: { c: 2 } } });
      delete value.a.b.c;
      expect(read()).toEqual({ a: { b: {} } });
    });

    it('writes array changes', () => {
      editor.write(filepath, '{"list":[1]}');
      const { value } = createStorage(editor, filepath, { format: json });
      expect(Array.isArray(value.list)).toBe(true);
      value.list.push(2);
      expect(read()).toEqual({ list: [1, 2] });
      value.list.splice(0, 1);
      expect(read()).toEqual({ list: [2] });
      expect(Object.keys(value.list)).toEqual(['0']);
      expect(value.list).toHaveLength(1);
    });

    it('writes with defineProperty', () => {
      const { value } = createStorage(editor, filepath, { format: json });
      Object.defineProperty(value, 'a', { value: 1, enumerable: true, configurable: true, writable: true });
      expect(read()).toEqual({ a: 1 });
      Object.defineProperty(value, 'b', { get: () => 2, enumerable: true, configurable: true });
      expect(read()).toEqual({ a: 1, b: 2 });
    });

    it('ignores deleting a missing property', () => {
      editor.write(filepath, '{"a":1}');
      const { value } = createStorage(editor, filepath, { format: json });
      const { contents } = editor.store.get(filepath);
      delete value.missing;
      expect(editor.store.get(filepath).contents).toBe(contents);
    });

    it('stores the object of an assigned proxy', () => {
      editor.write(filepath, '{"a":{"b":1}}');
      const { value } = createStorage(editor, filepath, { format: json });
      value.c = value.a;
      Object.defineProperty(value, 'd', { value: value.a, enumerable: true, configurable: true, writable: true });
      expect(read()).toEqual({ a: { b: 1 }, c: { b: 1 }, d: { b: 1 } });
      expect(structuredClone(createStorage(editor, filepath, { format: json }).snapshot())).toEqual(read());
    });

    it('stores the objects of the proxies inside an assigned value, at any depth', () => {
      editor.write(filepath, '{"a":{"b":1},"c":{"d":2}}');
      const { value } = createStorage(editor, filepath, { format: json });
      // An object turned into a list of itself, as a single child of a xml file.
      const list = [value.a];
      value.a = list;
      list.push({ b: 3 });
      value.nested = { deep: [{ c: value.c }] };
      expect(read()).toEqual({ a: [{ b: 1 }, { b: 3 }], c: { d: 2 }, nested: { deep: [{ c: { d: 2 } }] } });
      // The objects, not the paths: they don't follow what gets to the paths afterwards.
      value.c = { d: 4 };
      expect(value.a[0].b).toBe(1);
      expect(read()).toMatchObject({ c: { d: 4 }, nested: { deep: [{ c: { d: 2 } }] } });
    });

    it('sorts and reverses an array of objects in place', () => {
      editor.write(filepath, '{"list":[{"id":"b"},{"id":"a"},{"id":"c"}]}');
      const { value } = createStorage(editor, filepath, { format: json });
      value.list.sort((x: { id: string }, y: { id: string }) => x.id.localeCompare(y.id));
      expect(read()).toEqual({ list: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] });
      value.list.reverse();
      expect(read()).toEqual({ list: [{ id: 'c' }, { id: 'b' }, { id: 'a' }] });
    });

    it('sorts with a comparator given the objects of the file, and gives the proxy of the array', () => {
      editor.write(filepath, '{"list":[{"id":"b"},{"id":"a"}]}');
      const { value } = createStorage(editor, filepath, { format: json });
      const compared: unknown[] = [];
      // eslint-disable-next-line unicorn/no-array-sort -- the sort in place is the subject of the test
      const sorted = value.list.sort((x: { id: string }, y: { id: string }) => {
        compared.push(structuredClone(x), structuredClone(y));
        return x.id.localeCompare(y.id);
      });
      expect(sorted).toBe(value.list);
      expect(compared.length).toBeGreaterThan(0);
    });

    it('moves the items of an array with copyWithin', () => {
      editor.write(filepath, '{"list":[{"id":"a"},{"id":"b"},{"id":"c"}]}');
      const { value } = createStorage(editor, filepath, { format: json });
      value.list.copyWithin(0, 1);
      expect(read()).toEqual({ list: [{ id: 'b' }, { id: 'c' }, { id: 'c' }] });
    });

    it('changes nothing sorting an array no longer in the file', () => {
      editor.write(filepath, '{"list":[{"id":"b"},{"id":"a"}]}');
      const { value } = createStorage(editor, filepath, { format: json });
      const { list } = value;
      delete value.list;
      const { contents } = editor.store.get(filepath);
      // eslint-disable-next-line unicorn/no-array-sort -- the sort in place is the subject of the test
      expect(list.sort()).toBe(list);
      expect(editor.store.get(filepath).contents).toBe(contents);
    });

    it('stores the object at the path of an assigned proxy, the one its reads give', () => {
      editor.write(filepath, '{"a":{"x":1}}');
      const { value } = createStorage(editor, filepath, { format: json });
      const { a } = value;
      value.a = { x: 2 };
      expect(a.x).toBe(2);
      value.b = a;
      expect(read()).toEqual({ a: { x: 2 }, b: { x: 2 } });
    });

    it('sorts an array of objects in place in a batch', () => {
      editor.write(filepath, '{"list":[{"id":"b"},{"id":"a"}]}');
      const storage = createStorage(editor, filepath, { format: json, persist: 'manual' });
      storage.batch(value => {
        value.list.sort((x: { id: string }, y: { id: string }) => x.id.localeCompare(y.id));
      });
      storage.flush();
      expect(read()).toEqual({ list: [{ id: 'a' }, { id: 'b' }] });
    });

    it('stores the object at the path of a proxy read before someone else wrote the file', () => {
      editor.write(filepath, '{"a":{"b":1}}');
      const { value } = createStorage(editor, filepath, { format: json });
      const proxy = value.a as object;
      editor.write(filepath, '{"a":{"b":2}}');
      value.c = proxy;
      expect(read()).toEqual({ a: { b: 2 }, c: { b: 2 } });
    });

    it('stores a value referring to itself, and the proxies inside an instance of a class as they are', () => {
      class Box {
        inner: unknown;
      }

      editor.write(filepath, '{"a":{"b":1}}');
      const { value } = createStorage(editor, filepath, { format: json, persist: 'manual' });
      const proxy = value.a as object;
      const cycle: Record<string, unknown> = { a: proxy };
      cycle.self = cycle;
      const box = new Box();
      box.inner = proxy;
      value.cycle = cycle;
      value.box = box;
      expect(cycle.a).not.toBe(proxy);
      expect(cycle.a).toEqual({ b: 1 });
      expect(cycle.self).toBe(cycle);
      expect(box.inner).toBe(proxy);
    });

    it('throws for a format without parse or stringify', () => {
      expect(() => createStorage(editor, filepath, { format: { parse: json.parse } })).toThrow(
        'createStorage() needs a format with `parse` and `stringify`',
      );
      expect(() => createStorage(editor, filepath, { format: { stringify: json.stringify } })).toThrow(
        'createStorage() needs a format with `parse` and `stringify`',
      );
    });

    it('gives the format the file to parse, and writes the contents it gives', () => {
      const files: Array<{ path: string; contents: Buffer }> = [];
      const format: StorageFormat<Record<string, any>> = {
        parse(file) {
          files.push(file);
          return json.parse!(file);
        },
        stringify: value => Buffer.from(JSON.stringify(value)),
      };
      editor.write(filepath, '{"a":1}');
      const { value } = createStorage(editor, filepath, { format });
      value.b = 2;
      expect(files).toEqual([{ path: filepath, contents: Buffer.from('{"a":1}') }]);
      expect(editor.read(filepath)).toBe('{"a":1,"b":2}');
    });

    it('keeps its cache when a write leaves the file as it was', () => {
      let parses = 0;
      const format: StorageFormat<Record<string, any>> = {
        ...json,
        parse(file) {
          parses++;
          return json.parse!(file);
        },
      };
      editor.write(filepath, '{"a":1}\n');
      const { value } = createStorage(editor, filepath, { format });
      value.a = 1;
      value.a = 1;
      expect(value.a).toBe(1);
      expect(parses).toBe(1);
    });

    it('writes once in a batch', () => {
      const storage = createStorage(editor, filepath, { format: json });
      let writes = 0;
      editor.store.on('change', () => writes++);
      storage.batch(value => {
        value.a = 1;
        value.b = 2;
        storage.batch(nested => {
          nested.c = 3;
        });
        expect(editor.exists(filepath)).toBe(false);
      });
      expect(read()).toEqual({ a: 1, b: 2, c: 3 });
      expect(writes).toBe(1);
    });

    it('writes on flush when manual', () => {
      const storage = createStorage(editor, filepath, { format: json, persist: 'manual' });
      storage.value.a = 1;
      storage.batch(value => {
        value.b = 2;
      });
      expect(editor.exists(filepath)).toBe(false);
      storage.flush();
      expect(read()).toEqual({ a: 1, b: 2 });
      storage.flush();
      expect(read()).toEqual({ a: 1, b: 2 });
    });

    it('drops the changes not written when someone else writes the file', () => {
      const storage = createStorage(editor, filepath, { format: json, persist: 'manual' });
      storage.value.a = 1;
      editor.write(filepath, '{"b":2}');
      storage.flush();
      expect(read()).toEqual({ b: 2 });
      expect({ ...storage.value }).toEqual({ b: 2 });
    });
  });

  describe('child', () => {
    it('reads and writes a path of the value', () => {
      editor.write(filepath, '{"a":{"b":{"c":1}}}');
      const storage = createStorage(editor, filepath, { format: json });
      const child = storage.child(['a', 'b']);
      expect(child.value.c).toBe(1);
      child.value.d = 2;
      expect(read()).toEqual({ a: { b: { c: 1, d: 2 } } });
      expect(storage.child('a').child('b').value.d).toBe(2);
    });

    it('creates a missing path on its first change', () => {
      const child = createStorage(editor, filepath, { format: json }).child(['a', 'b']);
      expect({ ...child.value }).toEqual({});
      expect('x' in child.value).toBe(false);
      delete child.value.x;
      expect(editor.exists(filepath)).toBe(false);
      child.value.c = 1;
      expect(read()).toEqual({ a: { b: { c: 1 } } });
    });

    it('throws when a path is not an object', () => {
      editor.write(filepath, '{"a":1}');
      const child = createStorage(editor, filepath, { format: json }).child(['a', 'b']);
      expect(() => {
        child.value.c = 1;
      }).toThrow(`${filepath}#a is not an object`);
    });
  });

  describe('merge', () => {
    it('merges plain objects at every level, and writes the file once', () => {
      let writes = 0;
      const format: StorageFormat<Record<string, any>> = {
        ...json,
        stringify(value) {
          writes++;
          return json.stringify!(value);
        },
      };
      editor.write(filepath, '{"a":{"b":1,"list":[1]},"c":1}');
      const storage = createStorage(editor, filepath, { format });
      storage.merge({ a: { d: 2, list: [2] }, c: undefined, ['__proto__' as string]: { polluted: true } });
      expect(read()).toEqual({ a: { b: 1, d: 2, list: [2] }, c: 1 });
      expect(writes).toBe(1);
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      expect(storage.value.a.d).toBe(2);
    });

    it('merges into the empty value of a missing file', () => {
      const storage = createStorage(editor, filepath, { format: { ...json, empty: () => ({ version: 1 }) } });
      storage.merge({ a: 1 });
      expect(read()).toEqual({ version: 1, a: 1 });
    });

    it('merges with the mergeValue of the format, a value which is no part of the value of the file', () => {
      type Change = { add?: string[]; remove?: string[] };
      let parses = 0;
      const lines: StorageFormat<string[], Change> = {
        parse({ contents }) {
          parses++;
          return contents.toString().split('\n');
        },
        stringify: value => value.join('\n'),
        mergeValue: (current, { add = [], remove = [] }) => [...current.filter(line => !remove.includes(line)), ...add],
      };
      editor.write(filepath, 'a\nb');
      const storage = createStorage(editor, filepath, { format: lines });
      storage.merge({ add: ['c'], remove: ['a'] });
      storage.merge({ add: ['d'] });
      expect(editor.read(filepath)).toBe('b\nc\nd');
      expect([...storage.value]).toEqual(['b', 'c', 'd']);
      // The value is kept: the file is parsed once.
      expect(parses).toBe(1);
    });

    it('merges a value the format changes, which is not a plain object', () => {
      class Document {
        lines: string[] = [];
      }

      const format: StorageFormat<Document, string> = {
        parse: ({ contents }) => Object.assign(new Document(), { lines: contents.toString().split('\n') }),
        stringify: document => document.lines.join('\n'),
        empty: () => new Document(),
        mergeValue(document, line) {
          document.lines.push(line);
          return document;
        },
      };
      const storage = createStorage(editor, filepath, { format });
      storage.merge('a');
      storage.merge('b');
      expect(editor.read(filepath)).toBe('a\nb');
    });

    it('throws for a mergeValue which gives no object', () => {
      const format = { ...json, mergeValue: () => 1 as unknown as Record<string, any> };
      expect(() => createStorage(editor, filepath, { format }).merge({})).toThrow(`${filepath} is not an object`);
    });

    it('stores the objects of the proxies of the value merged', () => {
      editor.write(filepath, '{"a":{"b":1}}');
      const storage = createStorage(editor, filepath, { format: json });
      storage.merge({ c: [storage.value.a] });
      storage.value.a = { b: 2 };
      expect(read()).toEqual({ a: { b: 2 }, c: [{ b: 1 }] });
    });

    it('writes on flush with manual', () => {
      editor.write(filepath, '{"a":1}');
      const storage = createStorage(editor, filepath, { format: json, persist: 'manual' });
      storage.merge({ b: 2 });
      expect(read()).toEqual({ a: 1 });
      storage.flush();
      expect(read()).toEqual({ a: 1, b: 2 });
    });

    it('writes once at the end of a batch', () => {
      const storage = createStorage(editor, filepath, { format: json });
      storage.batch(value => {
        storage.merge({ a: { b: 1 } });
        expect(editor.exists(filepath)).toBe(false);
        value.a.c = 2;
      });
      expect(read()).toEqual({ a: { b: 1, c: 2 } });
    });

    it('merges into the object of the path of a child, without the mergeValue of the format', () => {
      const format: StorageFormat<Record<string, any>> = { ...json, mergeValue: () => ({ format: true }) };
      editor.write(filepath, '{"a":{"b":{"c":1}}}');
      const storage = createStorage(editor, filepath, { format });
      storage.child(['a', 'b']).merge({ d: 2 });
      storage.child(['x', 'y']).merge({ z: 1 });
      storage.child('list').merge({ e: 3 });
      expect(read()).toEqual({ a: { b: { c: 1, d: 2 } }, x: { y: { z: 1 } }, list: { e: 3 } });
    });
  });

  describe('the prototype of the objects', () => {
    const polluted = () => Object.keys(Object.prototype);

    it('refuses __proto__ as a path of a child', () => {
      const storage = createStorage(editor, filepath, { format: json });
      expect(() => storage.child('__proto__')).toThrow(`${filepath}#__proto__ is not a path of a storage`);
      expect(() => storage.child(['a', '__proto__', 'b'])).toThrow(`${filepath}#a.__proto__.b is not a path of a storage`);
      expect(() => storage.child('a').child('__proto__')).toThrow(`${filepath}#a.__proto__ is not a path of a storage`);
    });

    it('does not follow an inherited key in a path', () => {
      const storage = createStorage(editor, filepath, { format: json });
      const child = storage.child(['constructor', 'prototype']);
      expect(child.snapshot()).toEqual({});
      child.value.polluted = true;
      expect(polluted()).toEqual([]);
      expect(read()).toEqual({ constructor: { prototype: { polluted: true } } });
      expect(child.snapshot()).toEqual({ polluted: true });
    });

    it('writes an inherited key as a value of the file', () => {
      const storage = createStorage(editor, filepath, { format: json });
      storage.child('toString').merge({ a: 1 });
      expect(read()).toEqual({ toString: { a: 1 } });
      expect(Object.prototype.toString.call({})).toBe('[object Object]');
    });

    it('gives no __proto__ of the value, and refuses to set it', () => {
      editor.write(filepath, '{"a":{}}');
      const { value } = createStorage(editor, filepath, { format: json });
      expect(value.__proto__).toBeUndefined();
      expect(value.a.__proto__).toBeUndefined();
      expect(() => {
        value.__proto__ = { polluted: true };
      }).toThrow(`${filepath}#__proto__ is not a path of a storage`);
      expect(() => Object.defineProperty(value.a, '__proto__', { value: { polluted: true } })).toThrow(
        `${filepath}#a.__proto__ is not a path of a storage`,
      );
      expect(polluted()).toEqual([]);
      expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
    });

    it('keeps a __proto__ key of the file, without merging one', () => {
      editor.write(filepath, '{"__proto__":{"a":1},"b":1}');
      const storage = createStorage(editor, filepath, { format: json });
      storage.merge(JSON.parse('{"__proto__":{"polluted":true},"c":1}') as Record<string, any>);
      expect(polluted()).toEqual([]);
      expect(editor.read(filepath)).toBe('{"__proto__":{"a":1},"b":1,"c":1}\n');
    });
  });

  describe('a path changing between an array and an object', () => {
    it('gives a new proxy from the storage and throws on the former one', () => {
      editor.write(filepath, '{"a":[1]}');
      const storage = createStorage(editor, filepath, { format: json });
      const former = storage.value.a;
      editor.write(filepath, '{"a":{"b":1}}');
      expect(storage.value.a.b).toBe(1);
      expect(() => former[0]).toThrow(`${filepath}#a changed between an array and an object`);
    });

    it('replaces the proxy of the value', () => {
      editor.write(filepath, '[1]');
      const storage = createStorage(editor, filepath, { format: json });
      const former = storage.value;
      expect(Array.isArray(storage.value)).toBe(true);
      editor.write(filepath, '{"a":1}');
      expect(Array.isArray(storage.value)).toBe(false);
      expect(storage.value.a).toBe(1);
      expect(() => former[0]).toThrow(`${filepath} changed between an array and an object`);
    });

    it('reads an empty array when an array path is gone', () => {
      editor.write(filepath, '{"a":[1]}');
      const storage = createStorage(editor, filepath, { format: json });
      const former = storage.value.a;
      editor.write(filepath, '{}');
      expect(former).toHaveLength(0);
    });
  });
});
