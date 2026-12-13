import path from 'node:path';
import { create as createMemFs } from 'mem-fs';
import { MemFsEditor, create as createEditor } from 'mem-fs-editor';
import { beforeEach, describe, expect, it } from 'expect-node';
import {
  type FormatFile,
  MergeEditor,
  type MergeFormat,
  RenderEditor,
  type RenderFormat,
  type TextFormat,
  createFormatEditor,
  createJsonEditor,
  createTextMergeFormat,
  deepMerge,
} from '../src/index.ts';

type Data = Record<string, string>;

/** Replaces `{{key}}` with the data, in the contents and the path, and drops a `.tpl` extension. */
const replace = (text: string, data: Data) => text.replaceAll(/{{(\w+)}}/g, (_match, key: string) => data[key] ?? '');
const mustache: RenderFormat<Data, { upper?: boolean }> = {
  render: ({ destinationPath, contents }, data, options) => {
    const text = replace(contents?.toString() ?? '', data);
    return {
      path: replace(destinationPath, data).replace(/\.tpl$/, ''),
      contents: options?.upper ? text.toUpperCase() : text,
    };
  },
};

describe('format editors', () => {
  let editor: MemFsEditor;
  let folder: string;
  const file = (name: string) => path.join(folder, name);

  beforeEach(() => {
    editor = createEditor(createMemFs());
    folder = path.resolve('format-editor-test');
  });

  describe('RenderEditor', () => {
    describe('render', () => {
      it('renders templates and their paths', () => {
        editor.write(file('templates/{{name}}.txt.tpl'), 'hello {{name}}');
        new RenderEditor(editor, mustache).render(file('templates/*'), file('out'), { name: 'world' });
        expect(editor.read(file('out/world.txt'))).toBe('hello world');
      });

      it('gives the renderer the file, the data and its options', () => {
        const files: FormatFile[] = [];
        editor.write(file('a.txt'), 'a {{x}}');
        const templates = new RenderEditor(editor, {
          render: (current, data: Data, options?: { upper?: boolean }) => {
            files.push(current);
            return mustache.render!(current, data, options);
          },
        });
        templates.render(file('a.txt'), file('b.txt'), { x: 'y' }, { renderOptions: { upper: true } });
        expect(editor.read(file('b.txt'))).toBe('A Y');
        expect(files).toEqual([
          { sourcePath: file('a.txt'), destinationPath: file('b.txt'), to: file('b.txt'), contents: Buffer.from('a {{x}}') },
        ]);
      });

      it('passes the copy options to the editor', () => {
        editor.write(file('templates/a.txt'), 'a');
        new RenderEditor(editor, mustache).render('a.txt', file('out/a.txt'), {}, { fromBasePath: file('templates') });
        expect(editor.read(file('out/a.txt'))).toBe('a');
      });

      it('keeps the destination path when the renderer gives none', () => {
        editor.write(file('a.txt'), 'a {{x}}');
        new RenderEditor(editor, { render: ({ contents }, data: Data) => ({ contents: replace(contents.toString(), data) }) }).render(
          file('a.txt'),
          file('b.txt'),
          { x: 'b' },
        );
        expect(editor.read(file('b.txt'))).toBe('a b');
      });

      it('throws without render', () => {
        expect(() => new RenderEditor(editor, {}).render('a', 'b', {})).toThrow('render() needs a format with `render`');
      });
    });

    describe('renderAsync', () => {
      it('renders with renderAsync', async () => {
        editor.write(file('a.txt.tpl'), 'a {{x}}');
        const templates = new RenderEditor(editor, {
          renderAsync: async (current, data: Data) => mustache.render!(current, data),
        });
        await templates.renderAsync(file('a.txt.tpl'), file('out/a.txt.tpl'), { x: 'async' });
        expect(editor.read(file('out/a.txt'))).toBe('a async');
      });

      it('renders with render without renderAsync', async () => {
        editor.write(file('a.txt'), 'a {{x}}');
        await new RenderEditor(editor, mustache).renderAsync(
          file('a.txt'),
          file('b.txt'),
          { x: 'sync' },
          { renderOptions: { upper: true } },
        );
        expect(editor.read(file('b.txt'))).toBe('A SYNC');
      });

      it('keeps the destination path when the renderer gives none', async () => {
        editor.write(file('a.txt'), 'a');
        await new RenderEditor(editor, { renderAsync: async ({ contents }) => ({ contents }) }).renderAsync(
          file('a.txt'),
          file('b.txt'),
          {},
        );
        expect(editor.read(file('b.txt'))).toBe('a');
      });

      it('throws without renderAsync or render', async () => {
        await expect(new RenderEditor(editor, {}).renderAsync('a', 'b', {})).rejects.toThrow(
          'renderAsync() needs a format with `renderAsync` or `render`',
        );
      });
    });
  });

  describe('MergeEditor', () => {
    it('merges with the format', () => {
      editor.write(file('a.txt'), 'a');
      const lines = new MergeEditor<string[], { prefix?: string }>(editor, {
        merge: ({ contents }, value, options) =>
          [contents?.toString(), ...value.map(line => `${options?.prefix ?? ''}${line}`)].filter(Boolean).join('\n'),
      });
      lines.merge(file('a.txt'), ['b'], { prefix: '-' });
      lines.merge(file('missing.txt'), ['c']);
      expect(editor.read(file('a.txt'))).toBe('a\n-b');
      expect(editor.read(file('missing.txt'))).toBe('c');
    });

    it('merges deeply with parse and stringify without merge', () => {
      const keys = new MergeEditor<Record<string, string>>(editor, {
        parse: ({ contents }) =>
          Object.fromEntries(
            contents
              .toString()
              .split('\n')
              .map(line => line.split('=')),
          ) as Record<string, string>,
        stringify: value =>
          Object.entries(value)
            .map(entry => entry.join('='))
            .join('\n'),
      });
      keys.merge(file('a.properties'), { a: '1' });
      keys.merge(file('a.properties'), { b: '2' });
      expect(editor.read(file('a.properties'))).toBe('a=1\nb=2');
    });

    describe('with mergeValue', () => {
      /** A list of lines: the value merged is the lines to add and to remove, not a part of the list. */
      type Change = { add?: string[]; remove?: string[] };
      const lines: MergeFormat<string[], { separator?: string }, Change> = {
        parse: ({ contents }) => contents.toString().split('\n'),
        stringify: (value, options) => value.join(options?.separator ?? '\n'),
        mergeValue: (current, { add = [], remove = [] }) => [...current.filter(line => !remove.includes(line)), ...add],
      };

      it('merges into the value of the file with it', () => {
        editor.write(file('a.txt'), 'a\nb');
        const list = new MergeEditor(editor, lines);
        list.merge(file('a.txt'), { add: ['c'], remove: ['a'] });
        list.merge(file('a.txt'), { add: ['d'] }, { separator: ',' });
        expect(editor.read(file('a.txt'))).toBe('b,c,d');
      });

      it('merges into the empty value for a missing file', () => {
        new MergeEditor(editor, { ...lines, empty: () => ['first'] }).merge(file('missing.txt'), { add: ['a'] });
        expect(editor.read(file('missing.txt'))).toBe('first\na');
      });

      it('merges into the value parse gives, an undefined one included', () => {
        editor.write(file('empty.txt'), '');
        const list = new MergeEditor<string[] | undefined, unknown, Change>(editor, {
          parse: ({ contents }) => (contents.length > 0 ? contents.toString().split('\n') : undefined),
          stringify: value => value!.join('\n'),
          mergeValue: (current = [], { add = [] }) => [...current, ...add],
        });
        list.merge(file('empty.txt'), { add: ['a'] });
        expect(editor.read(file('empty.txt'))).toBe('a');
      });

      it('merges with the merge editor of a format editor', () => {
        const files = createFormatEditor(editor.store, { mergeEditors: { '*.txt': { ...lines, empty: () => [] } } });
        files.merge(file('list.txt'), { add: ['a', 'b'] });
        files.merge(file('list.txt'), { remove: ['a'] });
        expect(files.read(file('list.txt'))).toBe('b');
        expect(files.parse(file('list.txt'))).toEqual(['b']);
        expect(files.parse(file('missing.txt'))).toBeUndefined();
      });

      it('throws for a missing file without empty', () => {
        expect(() => new MergeEditor(editor, lines).merge(file('missing.txt'), { add: ['a'] })).toThrow(
          `merge() of ${file('missing.txt')}, which doesn't exist, needs a format with \`empty\``,
        );
      });
    });

    it('merges deeply into the empty value for a missing file', () => {
      const json = new MergeEditor<Record<string, unknown>>(editor, {
        parse: ({ contents }) => JSON.parse(contents.toString()) as Record<string, unknown>,
        stringify: value => JSON.stringify(value),
        empty: () => ({ version: 1, a: { b: 1 } }),
      });
      json.merge(file('missing.json'), { a: { c: 2 } });
      expect(editor.read(file('missing.json'))).toBe('{"version":1,"a":{"b":1,"c":2}}');
    });

    it('throws without merge, or parse and stringify', () => {
      expect(() => new MergeEditor(editor, { parse: () => ({}) }).merge('a', {})).toThrow(
        'merge() needs a format with `merge`, or `parse` and `stringify`',
      );
    });
  });

  describe('createJsonEditor', () => {
    type Config = { name: string; server: { port: number; host: string }; tags: string[] };

    it('merges into a JSON file, pending writes included', () => {
      editor.writeJSON(file('a.json'), { name: 'a', server: { port: 80, host: 'localhost' }, tags: ['a', 'b'] });
      const json = createJsonEditor<Config>(editor);
      json.merge(file('a.json'), { server: { port: 8080 } });
      json.merge(file('a.json'), { tags: ['c'] }, { space: '\t' });
      expect(editor.read(file('a.json'))).toBe(
        '{\n\t"name": "a",\n\t"server": {\n\t\t"port": 8080,\n\t\t"host": "localhost"\n\t},\n\t"tags": [\n\t\t"c"\n\t]\n}\n',
      );
    });

    it('creates a missing file', () => {
      createJsonEditor(editor).merge(file('a.json'), { a: 1 });
      expect(editor.read(file('a.json'))).toBe('{\n  "a": 1\n}\n');
    });
  });

  describe('createTextMergeFormat', () => {
    /** JSON with a first line kept as it is, as a format patching the text of the file does with its comments. */
    const contexts: Array<Parameters<TextFormat['stringify']>[1]> = [];
    const headed: TextFormat = {
      parse(text) {
        return JSON.parse(text.replace(/^\/\/.*\n/, '')) as unknown;
      },
      stringify(value, context) {
        contexts.push(context);
        const header = /^\/\/.*\n/.exec(context.originalText ?? '')?.[0] ?? '';
        return `${header}${JSON.stringify(value, null, context.space ?? 2)}\n`;
      },
    };

    beforeEach(() => {
      contexts.length = 0;
    });

    it('merges into the value parsed from the file, written by the format with the text of the file', () => {
      editor.write(file('a.jsonc'), '// Kept.\n{ "name": "a", "server": { "port": 80 } }\n');
      const jsonc = new MergeEditor(editor, createTextMergeFormat<{ name: string; server: { port: number; host: string } }>(headed));

      jsonc.merge(file('a.jsonc'), { server: { host: 'localhost' } });

      expect(editor.read(file('a.jsonc'))).toBe(
        '// Kept.\n{\n  "name": "a",\n  "server": {\n    "port": 80,\n    "host": "localhost"\n  }\n}\n',
      );
      expect(contexts).toEqual([{ originalText: '// Kept.\n{ "name": "a", "server": { "port": 80 } }\n', space: undefined }]);
    });

    it('gives the space to the format', () => {
      editor.write(file('a.jsonc'), '{ "a": 1 }');
      new MergeEditor(editor, createTextMergeFormat(headed)).merge(file('a.jsonc'), { b: 2 }, { space: '\t' });
      expect(editor.read(file('a.jsonc'))).toBe('{\n\t"a": 1,\n\t"b": 2\n}\n');
    });

    it('creates a missing file, and writes an empty one, from the value', () => {
      const jsonc = new MergeEditor(editor, createTextMergeFormat(headed));
      editor.write(file('empty.jsonc'), ' \n');

      jsonc.merge(file('missing.jsonc'), { a: 1 });
      jsonc.merge(file('empty.jsonc'), { a: 1 });

      expect(editor.read(file('missing.jsonc'))).toBe('{\n  "a": 1\n}\n');
      expect(editor.read(file('empty.jsonc'))).toBe('{\n  "a": 1\n}\n');
      expect(contexts).toEqual([
        { originalText: undefined, space: undefined },
        { originalText: ' \n', space: undefined },
      ]);
    });

    it('refuses a file the format cannot parse', () => {
      editor.write(file('a.jsonc'), '{ "a": }');
      expect(() => new MergeEditor(editor, createTextMergeFormat(headed)).merge(file('a.jsonc'), { a: 1 })).toThrow(SyntaxError);
      expect(editor.read(file('a.jsonc'))).toBe('{ "a": }');
    });

    it('parses and stringifies with the format', () => {
      const format = createTextMergeFormat<{ a: number }>(headed);
      expect(format.parse!({ path: 'a.jsonc', contents: Buffer.from('// Kept.\n{ "a": 1 }') })).toEqual({ a: 1 });
      expect(format.stringify!({ a: 1 })).toBe('{\n  "a": 1\n}\n');
      expect(format.stringify!({ a: 1 }, { space: 4 })).toBe('{\n    "a": 1\n}\n');
    });

    it('is registered in a format editor by file name pattern', () => {
      const files = createFormatEditor(editor.store, { mergeEditors: { 'tsconfig.json': createTextMergeFormat(headed) } });
      files.write(file('tsconfig.json'), '// Kept.\n{ "strict": false }\n');
      files.write(file('package.json'), '{ "name": "app" }');

      files.merge(file('tsconfig.json'), { strict: true });
      files.merge(file('package.json'), { private: true });

      expect(files.read(file('tsconfig.json'))).toBe('// Kept.\n{\n  "strict": true\n}\n');
      expect(files.parse(file('tsconfig.json'))).toEqual({ strict: true });
      expect(files.read(file('package.json'))).toBe('{\n  "name": "app",\n  "private": true\n}\n');
    });
  });

  describe('FormatEditor', () => {
    const properties: MergeFormat<Record<string, string>, unknown> = {
      parse: ({ contents }) =>
        Object.fromEntries(
          contents
            .toString()
            .split('\n')
            .map(line => line.split('=')),
        ) as Record<string, string>,
      stringify: value =>
        Object.entries(value)
          .map(entry => entry.join('='))
          .join('\n'),
    };
    const formatEditor = () =>
      createFormatEditor(editor.store, {
        renderEditors: {
          '*.tpl': new RenderEditor(editor, mustache),
          'upper.*': new RenderEditor(editor, { render: ({ contents }) => ({ contents: contents.toString().toUpperCase() }) }),
        },
        mergeEditors: {
          '*.properties': new MergeEditor(editor, properties),
          'raw.*.json': new MergeEditor(editor, { merge: (_file, value) => String(value) }),
        },
      });

    describe('register', () => {
      it('registers editors over the declared ones, and merge editors before JSON', () => {
        const upper = new RenderEditor(editor, { render: ({ contents }) => ({ contents: contents.toString().toUpperCase() }) });
        const raw = new MergeEditor(editor, { merge: (_file, value) => String(value) });
        const files = formatEditor()
          .registerRenderEditor('*.txt', upper)
          .registerRenderEditor('*.tpl', upper)
          .registerMergeEditor('*.json', raw);
        expect(files.renderEditorFor(file('a.txt'))).toBe(upper);
        // The last registered for a pattern.
        expect(files.renderEditorFor(file('a.tpl'))).toBe(upper);
        expect(files.mergeEditorFor(file('a.json'))).toBe(raw);
        expect(files.mergeEditorFor(file('a.properties'))).not.toBe(raw);
        // A more specific pattern registered before.
        expect(files.mergeEditorFor(file('raw.a.json'))).not.toBe(raw);
      });

      it('registers the editors of options, the last registered for a pattern used', () => {
        const upper = new RenderEditor(editor, { render: ({ contents }) => ({ contents: contents.toString().toUpperCase() }) });
        const raw: MergeFormat<string, unknown> = { merge: (_file, value) => value };
        const files = formatEditor();
        const tpl = files.renderEditorFor(file('a.tpl'));
        expect(files.register()).toBe(files);
        expect(files.renderEditorFor(file('a.tpl'))).toBe(tpl);
        expect(files.register({ renderEditors: { '*.tpl': upper } }).renderEditorFor(file('a.tpl'))).toBe(upper);
        expect(files.mergeEditorFor(file('a.properties')).format).toBe(properties);
        files.register({ mergeEditors: { '*.properties': raw } }).register({ renderEditors: { '*.tpl': tpl! } });
        expect(files.mergeEditorFor(file('a.properties')).format).toBe(raw);
        expect(files.renderEditorFor(file('a.tpl'))).toBe(tpl);
      });
    });

    describe('file name patterns', () => {
      it('uses the most specific matching pattern, whatever the order', () => {
        const json = new MergeEditor(editor, { merge: () => 'json' });
        const tsconfig = new MergeEditor(editor, { merge: () => 'tsconfig' });
        const files = createFormatEditor(editor.store, { mergeEditors: { '*.json': json, 'tsconfig.*.json': tsconfig } });
        expect(files.mergeEditorFor(file('tsconfig.app.json'))).toBe(tsconfig);
        expect(files.mergeEditorFor(file('tsconfig.json'))).toBe(json);
        expect(files.mergeEditorFor(file('tsconfig/a.json'))).toBe(json);
      });

      it('matches the characters of the pattern as they are', () => {
        const files = createFormatEditor(editor.store, { mergeEditors: { 'a+b.(x)': createJsonEditor(editor) } });
        expect(files.mergeEditorFor(file('a+b.(x)'))).toBeDefined();
        expect(() => files.mergeEditorFor(file('aab.x'))).toThrow('No merge editor for');
      });
    });

    describe('mem-fs-editor', () => {
      it('is a mem-fs-editor of the store', () => {
        const files = formatEditor();
        files.write(file('a.txt'), 'a');
        files.copy(file('a.txt'), file('b.txt'));
        expect(files).toBeInstanceOf(MemFsEditor);
        expect(files.store).toBe(editor.store);
        expect(files.read(file('b.txt'))).toBe('a');
        expect(editor.read(file('b.txt'))).toBe('a');
      });
    });

    describe('formats', () => {
      it('takes formats as editors over itself', () => {
        const upper: RenderFormat<Data, unknown> = { render: ({ contents }) => ({ contents: contents.toString().toUpperCase() }) };
        const raw: MergeFormat<string, unknown> = { merge: (_file, value) => value };
        const files = createFormatEditor(editor.store, {
          renderEditors: { '*.tpl': mustache },
          mergeEditors: { '*.properties': properties },
        })
          .registerRenderEditor('upper.*', upper)
          .registerMergeEditor('raw.*', raw);
        files.write(file('templates/{{name}}.txt.tpl'), 'hello {{name}}');
        files.write(file('templates/upper.txt'), 'b');
        files.copyTpl(file('templates/*'), file('out'), { name: 'world' });
        files.merge(file('a.properties'), { a: '1' });
        files.merge(file('a.properties'), { b: '2' });
        files.merge(file('raw.txt'), 'raw');
        expect(files.read(file('out/world.txt'))).toBe('hello world');
        expect(files.read(file('out/upper.txt'))).toBe('B');
        expect(files.parse(file('a.properties'))).toEqual({ a: '1', b: '2' });
        expect(files.read(file('raw.txt'))).toBe('raw');
        expect(files.renderEditorFor(file('a.tpl'))?.format).toBe(mustache);
        expect(files.mergeEditorFor(file('a.properties')).format).toBe(properties);
      });
    });

    describe('parse', () => {
      it('parses the file with its merge editor', () => {
        editor.write(file('a.properties'), 'a=1');
        editor.write(file('a.json'), '{"a":1}');
        expect(formatEditor().parse(file('a.properties'))).toEqual({ a: '1' });
        expect(formatEditor().parse(file('a.json'))).toEqual({ a: 1 });
      });

      it('returns the defaults for a missing file', () => {
        expect(formatEditor().parse(file('missing.json'), { d: 1 })).toEqual({ d: 1 });
        expect(formatEditor().parse(file('missing.json'))).toBeUndefined();
      });

      it('throws for a file without merge editor, or without parse', () => {
        expect(() => formatEditor().parse(file('a.txt'))).toThrow(`No merge editor for ${file('a.txt')}`);
        expect(() => formatEditor().parse(file('raw.a.json'))).toThrow('parse() needs a format with `parse`');
      });
    });

    describe('merge', () => {
      it('merges with the merge editor of the file, in the order of declaration, JSON last', () => {
        formatEditor().merge(file('a.properties'), { a: '1' });
        formatEditor().merge(file('a.properties'), { b: '2' });
        formatEditor().merge(file('a.json'), { a: { b: 1 } });
        formatEditor().merge(file('a.json'), { a: { c: 2 } });
        formatEditor().merge(file('raw.a.json'), 'raw');
        expect(editor.read(file('a.properties'))).toBe('a=1\nb=2');
        expect(editor.readJSON(file('a.json'))).toEqual({ a: { b: 1, c: 2 } });
        expect(editor.read(file('raw.a.json'))).toBe('raw');
      });

      it('throws for a file without merge editor', () => {
        expect(() => formatEditor().merge(file('a.txt'), {})).toThrow(`No merge editor for ${file('a.txt')}`);
      });

      it('matches Windows paths', () => {
        expect(formatEditor().mergeEditorFor(String.raw`C:\project\raw.a.json`).format.merge).toBeDefined();
      });
    });

    describe('copyTpl', () => {
      it('renders each template with the render editor of its source, and the others as mem-fs-editor', () => {
        editor.write(file('templates/{{name}}.txt.tpl'), 'hello {{name}}');
        editor.write(file('templates/upper.txt'), 'b {{name}}');
        editor.write(file('templates/c.txt'), 'c {{name}} <?= name ?>');
        editor.write(file('templates/d.md.ejs'), 'd');
        // The options are typed as the EJS ones, and given to the render editors as they are.
        const transformOptions = { upper: true, delimiter: '?' };
        formatEditor().copyTpl(file('templates/**'), file('out'), { name: 'world' }, { transformOptions });
        expect(editor.read(file('out/world.txt'))).toBe('HELLO WORLD');
        expect(editor.read(file('out/upper.txt'))).toBe('B {{NAME}}');
        expect(editor.read(file('out/c.txt'))).toBe('c {{name}} world');
        expect(editor.read(file('out/d.md'))).toBe('d');
      });

      it('renders as mem-fs-editor without render editors', () => {
        editor.write(file('templates/<%= name %>.txt.ejs'), 'hello <%= name %>');
        const files = createFormatEditor(editor.store);
        files.copyTpl(file('templates/*'), file('out'), { name: 'world' });
        editor.copyTpl(file('templates/*'), file('expected'), { name: 'world' });
        files.copyTpl('<%= name %>.txt.ejs', file('base.txt.ejs'), { name: 'world' }, { fromBasePath: file('templates') });
        expect(files.read(file('out/world.txt'))).toBe(editor.read(file('expected/world.txt')));
        expect(files.read(file('base.txt.ejs'))).toBe('hello world');
        expect(() => files.copyTpl(file('templates/*'), file('out'), {}, { transformOptions: { async: true } })).toThrow(
          'Async EJS rendering is not supported',
        );
      });

      it('throws for a render editor without render', () => {
        editor.write(file('a.async'), 'a');
        const asyncOnly = createFormatEditor(editor.store, {
          renderEditors: { '*.async': new RenderEditor(editor, { renderAsync: async ({ contents }) => ({ contents }) }) },
        });
        expect(() => asyncOnly.copyTpl(file('a.async'), file('b.async'), {})).toThrow('copyTpl() needs a format with `render`');
      });
    });

    describe('copyTplAsync', () => {
      it('renders each template with the render editor of its source, and the others as mem-fs-editor', async () => {
        editor.write(file('templates/a.txt.tpl'), 'a {{name}}');
        editor.write(file('templates/b.async'), 'b');
        editor.write(file('templates/c.txt'), 'c {{name}} <%= await name %>');
        const editors = createFormatEditor(editor.store, {
          renderEditors: {
            '*.tpl': new RenderEditor(editor, mustache),
            '*.async': new RenderEditor(editor, { renderAsync: async ({ contents }) => ({ contents: `${contents.toString()} async` }) }),
          },
        });
        await editors.copyTplAsync(file('templates/*'), file('out'), { name: 'world' }, { transformOptions: { async: true } });
        expect(editor.read(file('out/a.txt'))).toBe('a world');
        expect(editor.read(file('out/b.async'))).toBe('b async');
        expect(editor.read(file('out/c.txt'))).toBe('c {{name}} world');
      });

      it('throws for a render editor without renderAsync or render', async () => {
        editor.write(file('a.none'), 'a');
        await expect(
          createFormatEditor(editor.store, { renderEditors: { '*.none': new RenderEditor(editor, {}) } }).copyTplAsync(
            file('a.none'),
            file('b.none'),
            {},
          ),
        ).rejects.toThrow('copyTplAsync() needs a format with `renderAsync` or `render`');
      });
    });

    describe('edit', () => {
      const append = (text: string) => (contents: string) => `${contents}${text}`;

      it('edits the current contents of the file with the callbacks, pending writes included', () => {
        editor.write(file('a.txt'), 'a');
        const files: string[] = [];
        const formatEditor = createFormatEditor(editor.store);
        formatEditor.edit(file('a.txt'), append('b'), (contents, filepath) => {
          files.push(filepath);
          return `${contents}c`;
        });
        formatEditor.edit(file('a.txt'), {}, append('d'), append('e'));
        expect(editor.read(file('a.txt'))).toBe('abcde');
        expect(files).toEqual([file('a.txt')]);
      });

      it('throws for a missing file', () => {
        expect(() => createFormatEditor(editor.store).edit(file('missing.txt'), append('a'))).toThrow(
          `Unable to find ${file('missing.txt')}`,
        );
      });

      it('edits an empty file for a missing file with create', () => {
        createFormatEditor(editor.store).edit(file('missing.txt'), { create: true }, append('a'));
        expect(editor.read(file('missing.txt'))).toBe('a');
      });

      it('does nothing for a missing file with ignoreNonExisting', () => {
        createFormatEditor(editor.store).edit(file('missing.txt'), { ignoreNonExisting: true }, append('a'));
        expect(editor.exists(file('missing.txt'))).toBe(false);
      });
    });
  });

  describe('deepMerge', () => {
    it('merges plain objects at every level, and replaces any other value', () => {
      const date = new Date(0);
      expect(
        deepMerge<Record<string, unknown>>(
          { a: { b: 1, c: [1, 2] }, d: 1, e: { f: 1 }, g: 1 },
          { a: { c: [3] }, d: undefined, e: date, g: { h: 1 } },
        ),
      ).toEqual({ a: { b: 1, c: [3] }, d: 1, e: date, g: { h: 1 } });
    });

    it('merges objects without prototype', () => {
      const source = Object.assign(Object.create(null) as Record<string, unknown>, { a: 2 });
      expect(deepMerge<Record<string, unknown>>({ a: 1, b: 1 }, source)).toEqual({ a: 2, b: 1 });
    });

    it('ignores a __proto__ key of the source', () => {
      const merged = deepMerge<Record<string, unknown>>(
        { a: 1 },
        JSON.parse('{"__proto__": {"polluted": 1}, "b": 2}') as Record<string, unknown>,
      );
      expect(Object.getPrototypeOf(merged)).toBe(Object.prototype);
      expect(merged).toEqual({ a: 1, b: 2 });
      expect(merged.polluted).toBeUndefined();
    });

    it('keeps a __proto__ key of the target', () => {
      const target = JSON.parse('{"__proto__": {"a": 1}}') as Record<string, unknown>;
      const merged = deepMerge(target, { b: 2 });
      expect(Object.getPrototypeOf(merged)).toBe(Object.prototype);
      expect(JSON.stringify(merged)).toBe('{"__proto__":{"a":1},"b":2}');
    });

    it('merges keys of the object prototype as any other key', () => {
      const merged = deepMerge<Record<string, unknown>>({}, { toString: undefined, constructor: { a: 1 }, valueOf: 1 });
      expect(JSON.stringify(merged)).toBe('{"constructor":{"a":1},"valueOf":1}');
      expect(Object.hasOwn(merged, 'toString')).toBe(true);
      expect(merged.toString).toBeUndefined();
    });

    it('does not change the target', () => {
      const target = { a: { b: 1 } };
      deepMerge(target, { a: { b: 2 } });
      expect(target).toEqual({ a: { b: 1 } });
    });
  });
});
