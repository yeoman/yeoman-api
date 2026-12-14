import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import sharedEjs from 'ejs';
import { create as createMemFs } from 'mem-fs';
import { type MemFsEditor, create as createEditor } from 'mem-fs-editor';
import { afterEach, beforeEach, describe, exnode, expect, it } from 'expect-node';
import { RenderEditor, createFormatEditor } from '@yeoman/format-editor';
import ejs, { loadEjsInstance } from '../src/ejs-instance.ts';
import { type EjsData, type EjsFormatOptions, type EjsRenderOptions, createEjsFormat } from '../src/index.ts';
import { compileTemplate } from '../src/compile.ts';
import { compiledTemplatePath, isCompiledTemplate, renderCompiledTemplate } from '../src/compiled-template.ts';

/** A render editor of the EJS format over an editor. */
const createEjsEditor = (editor: MemFsEditor, options?: EjsFormatOptions) =>
  new RenderEditor<EjsData, EjsRenderOptions>(editor, createEjsFormat(options));

const compiledModule = (body: string) => `module.exports = function (locals, escapeFn, include) {\n${body}\n};\n`;

describe('createEjsFormat', () => {
  let editor: MemFsEditor;
  let folder: string;
  let templates: string;
  let output: string;

  /** Writes files to the disk, as the templates of a package are. */
  const writeTemplates = (files: Record<string, string | Buffer>) => {
    for (const [file, contents] of Object.entries(files)) {
      const filepath = path.join(templates, file);
      mkdirSync(path.dirname(filepath), { recursive: true });
      writeFileSync(filepath, contents);
    }
  };

  /** Writes a template and its compiled file. */
  const writeCompiled = (file: string, text: string) => {
    writeTemplates({ [file]: text, [`${file}.cjs`]: compileTemplate(text) });
  };

  const template = (file: string) => path.join(templates, file);
  const destination = (file: string) => path.join(output, file);

  beforeEach(() => {
    editor = createEditor(createMemFs());
    folder = mkdtempSync(path.join(tmpdir(), 'yeoman-ejs-format-'));
    templates = path.join(folder, 'templates');
    output = path.join(folder, 'output');
  });

  afterEach(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  describe('render', () => {
    it('renders a template and its path', () => {
      // In the store: Windows refuses `<` and `>` in file names.
      editor.write(template('<%= name %>.txt.ejs'), 'Hello <%= name %>');
      createEjsEditor(editor).render(template('*'), output, { name: 'world' });
      expect(editor.read(destination('world.txt'))).toBe('Hello world');
    });

    it('keeps the .ejs extension when the destination has it', () => {
      writeTemplates({ 'a.txt.ejs': '<%= 1 + 1 %>' });
      createEjsEditor(editor).render(template('a.txt.ejs'), destination('b.txt.ejs'), {});
      expect(editor.read(destination('b.txt.ejs'))).toBe('2');
    });

    it('renders includes relative to the template', () => {
      writeTemplates({ 'a.txt': 'a <%- include("partials/b") %>', 'partials/b.ejs': 'b <%= name %>' });
      createEjsEditor(editor).render(template('a.txt'), destination('a.txt'), { name: 'x' });
      expect(editor.read(destination('a.txt'))).toBe('a b x');
    });

    it('copies binary files as they are', () => {
      const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]);
      writeTemplates({ 'image.png': png });
      createEjsEditor(editor).render(template('image.png'), destination('image.png'), {});
      expect(editor.read(destination('image.png'), { raw: true })).toEqual(png);
    });

    it('renders with the options of the editor and of the call', () => {
      writeTemplates({ 'a.txt': '<?= a ?> [%= a %]' });
      const ejsEditor = createEjsEditor(editor, { renderOptions: { delimiter: '?' } });
      ejsEditor.render(template('a.txt'), destination('a.txt'), { a: 1 });
      ejsEditor.render(
        template('a.txt'),
        destination('b.txt'),
        { a: 2 },
        { renderOptions: { delimiter: '%', openDelimiter: '[', closeDelimiter: ']' } },
      );
      expect(editor.read(destination('a.txt'))).toBe('1 [%= a %]');
      expect(editor.read(destination('b.txt'))).toBe('<?= a ?> 2');
    });

    it('refuses the async mode', () => {
      writeTemplates({ 'a.txt': 'a' });
      expect(() => createEjsEditor(editor).render(template('a.txt'), destination('a.txt'), {}, { renderOptions: { async: true } })).toThrow(
        'Async EJS rendering is not supported, use renderAsync()',
      );
    });
  });

  describe('in a format editor', () => {
    it('renders the templates of a format editor', async () => {
      const files = createFormatEditor(editor.store, {
        renderEditors: { '*.ejs': createEjsFormat({ renderOptions: { delimiter: '?' } }) },
      });
      files.write(template('a.txt.ejs'), 'Hello <?= name ?>');
      files.write(template('b.txt'), 'Hello <?= name ?>');
      files.copyTpl(template('*'), output, { name: 'world' });
      await files.copyTplAsync(template('*'), destination('async'), { name: 'async' });
      expect(files.read(destination('a.txt'))).toBe('Hello world');
      expect(files.read(destination('b.txt'))).toBe('Hello <?= name ?>');
      expect(files.read(destination('async/a.txt'))).toBe('Hello async');
    });
  });

  describe('renderAsync', () => {
    it('renders a template and its path', async () => {
      // In the store: Windows refuses `<` and `>` in file names.
      editor.write(template('<%= name %>.txt.ejs'), 'Hello <%= name %>');
      await createEjsEditor(editor).renderAsync(template('*'), output, { name: 'async' });
      expect(editor.read(destination('async.txt'))).toBe('Hello async');
    });

    it('renders in the async mode', async () => {
      writeTemplates({ 'a.txt': '<%= await value %>' });
      await createEjsEditor(editor).renderAsync(
        template('a.txt'),
        destination('a.txt'),
        { value: Promise.resolve('awaited') },
        { renderOptions: { async: true } },
      );
      expect(editor.read(destination('a.txt'))).toBe('awaited');
    });

    it('copies binary files as they are', async () => {
      const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]);
      writeTemplates({ 'image.png': png });
      await createEjsEditor(editor).renderAsync(template('image.png'), destination('image.png'), {});
      expect(editor.read(destination('image.png'), { raw: true })).toEqual(png);
    });
  });

  describe('template cache', () => {
    const format = createEjsFormat() as Required<ReturnType<typeof createEjsFormat>>;
    /** A template with the format alone. Its path is in the folder of the test, so no other test shares its compilation. */
    const file = (name: string, text: string) => ({
      sourcePath: template(name),
      destinationPath: destination(name),
      to: output,
      contents: Buffer.from(text),
    });
    const render = (name: string, text: string, data: EjsData = {}, options?: EjsRenderOptions) =>
      format.render(file(name, text), data, options).contents;
    const renderAsync = async (name: string, text: string, data: EjsData = {}, options?: EjsRenderOptions) => {
      const { contents } = await format.renderAsync(file(name, text), data, options);
      return contents;
    };
    let compile: ReturnType<typeof exnode.spyOn>;

    beforeEach(() => {
      compile = exnode.spyOn(ejs.Template.prototype, 'compile');
    });

    afterEach(() => {
      compile.mockRestore();
    });

    it('compiles a template once for renders with different contexts', () => {
      const text = '<%= this.name %> <%= name %>';
      expect(render('a.txt', text, { name: 'data' }, { context: { name: 'first' } })).toBe('first data');
      expect(render('a.txt', text, { name: 'data' }, { context: { name: 'second' } })).toBe('second data');
      expect(compile).toHaveBeenCalledTimes(1);
    });

    it('shares the compilation of a template between render() and renderAsync()', async () => {
      expect(render('a.txt', '<%= name %>', { name: 'sync' })).toBe('sync');
      expect(await renderAsync('a.txt', '<%= name %>', { name: 'async' })).toBe('async');
      expect(compile).toHaveBeenCalledTimes(1);
    });

    it('compiles a template again when its contents or options change', () => {
      expect(render('a.txt', 'a <%= name %>', { name: 'data' })).toBe('a data');
      expect(render('a.txt', 'b <%= name %>', { name: 'data' })).toBe('b data');
      expect(render('a.txt', 'b <?= name ?>', { name: 'data' }, { delimiter: '?' })).toBe('b data');
      expect(render('b.txt', 'b <%= name %>', { name: 'data' })).toBe('b data');
      expect(render('a.txt', 'b <%= name %>', { name: 'data' })).toBe('b data');
      expect(compile).toHaveBeenCalledTimes(4);
    });

    it('compiles a template again for another function option', () => {
      const upper = (value: unknown) => String(value).toUpperCase();
      const lower = (value: unknown) => String(value).toLowerCase();
      expect(render('a.txt', '<%= name %>', { name: 'Data' }, { escape: upper })).toBe('DATA');
      expect(render('a.txt', '<%= name %>', { name: 'Data' }, { escape: upper })).toBe('DATA');
      expect(render('a.txt', '<%= name %>', { name: 'Data' }, { escape: lower })).toBe('data');
      expect(compile).toHaveBeenCalledTimes(2);
    });

    it('compiles a template once whatever the options EJS does not read', () => {
      const circular: { self?: unknown } = {};
      circular.self = circular;
      expect(render('a.txt', '<%= name %>', { name: 'data' }, { circular })).toBe('data');
      expect(render('a.txt', '<%= name %>', { name: 'data' }, { other: 'value' })).toBe('data');
      expect(compile).toHaveBeenCalledTimes(1);
    });

    it('keeps no context: each render has its own, a nested render included', () => {
      const text = '<%= this.name %>|<%- nested() %>|<%= this.name %>';
      const nested = () => render('a.txt', text, { nested: () => 'nested' }, { context: { name: 'inner' } });
      expect(render('a.txt', text, { nested }, { context: { name: 'outer' } })).toBe('outer|inner|nested|inner|outer');
      expect(render('a.txt', text, { nested: () => '' })).toBe('||');
      expect(compile).toHaveBeenCalledTimes(1);
    });

    it('compiles an include once, with the context and the data of each render', () => {
      writeTemplates({
        'part.ejs': '<%= this.name %> <%= name %> <%= extra %>',
        'nested.ejs': '[<%- include("part", { extra: "nested" }) %>]',
      });
      const text = '<%- include("part", { extra: "x" }) %>|<%- include("nested") %>';
      expect(render('a.txt', text, { name: 'first' }, { context: { name: 'one' } })).toBe('one first x|[one first nested]');
      expect(render('a.txt', text, { name: 'second' }, { context: { name: 'two' } })).toBe('two second x|[two second nested]');
      expect(render('b.txt', '<%- include("part", { extra: "b" }) %>', { name: 'third' })).toBe(' third b');
      // a.txt, b.txt, part.ejs and nested.ejs.
      expect(compile).toHaveBeenCalledTimes(4);
    });

    it('compiles an include again when its contents or options change', () => {
      writeTemplates({ 'part.ejs': 'a <%= name %>' });
      expect(render('a.txt', '<%- include("part") %>', { name: 'x' })).toBe('a x');
      writeTemplates({ 'part.ejs': 'b <%= name %>' });
      expect(render('a.txt', '<%- include("part") %>', { name: 'x' })).toBe('b x');
      writeTemplates({ 'part.ejs': 'b <?= name ?>' });
      expect(render('a.txt', '<?- include("part") ?>', { name: 'x' }, { delimiter: '?' })).toBe('b x');
      expect(compile).toHaveBeenCalledTimes(5);
    });

    it('leaves the includes to EJS with an includer', () => {
      const includer = () => ({ template: 'from includer <%= name %>' });
      expect(render('a.txt', '<%- include("part") %>', { name: 'x' }, { includer })).toBe('from includer x');
      expect(render('a.txt', '<%- include("part") %>', { name: 'x' }, { includer })).toBe('from includer x');
      expect(compile).toHaveBeenCalledTimes(3);
    });

    it('renders through an EJS of its own, leaving the EJS of the process as it is', () => {
      const { cache } = sharedEjs;
      const sharedCjs = createRequire(import.meta.url)('ejs') as typeof sharedEjs;
      expect(ejs).not.toBe(sharedEjs);
      expect(ejs).not.toBe(sharedCjs);
      writeTemplates({ 'part.ejs': 'part' });
      const nested = () => sharedEjs.render('<%- include("part") %>', {}, { filename: path.join(templates, 'a.txt') });
      expect(render('a.txt', '<%- include("part") %>|<%- nested() %>', { nested })).toBe('part|part');
      expect(sharedEjs.cache).toBe(cache);
      expect(sharedCjs.cache).not.toBe(ejs.cache);
    });

    it('loads an EJS of its own, whether the EJS of the process is in the require cache or not', () => {
      const require = createRequire(import.meta.url);
      const id = require.resolve('ejs');
      const shared = require('ejs') as typeof sharedEjs;
      const entry = require.cache[id];
      expect(loadEjsInstance()).not.toBe(shared);
      expect(require.cache[id]).toBe(entry);
      delete require.cache[id];
      try {
        expect(loadEjsInstance()).not.toBe(shared);
        expect(require.cache[id]).toBe(undefined);
      } finally {
        require.cache[id] = entry;
      }
    });

    it('gives no include of a render to EJS out of a render', () => {
      writeTemplates({ 'part.ejs': 'part <%= name %>' });
      const filename = path.join(templates, 'part.ejs');
      expect(ejs.cache.get(filename)).toBe(undefined);
      ejs.cache.set(filename, () => 'kept');
      expect(ejs.cache.get(filename)).toBe(undefined);
    });

    it('drops the least recently used template past 2000', () => {
      render('evicted.txt', 'evicted');
      for (let index = 0; index < 2000; index += 1) {
        render(`filler-${index}.txt`, `filler ${index}`);
      }

      render('filler-1999.txt', 'filler 1999');
      render('evicted.txt', 'evicted');
      expect(compile).toHaveBeenCalledTimes(2002);
    });

    it('compiles a template at each render in the async mode', async () => {
      const text = '<%= await name %>';
      expect(await renderAsync('a.txt', text, { name: Promise.resolve('x') }, { async: true })).toBe('x');
      expect(await renderAsync('a.txt', text, { name: Promise.resolve('x') }, { async: true })).toBe('x');
      expect(compile).toHaveBeenCalledTimes(2);
    });

    it('leaves the deprecated scope option to EJS, which applies it and warns', () => {
      const warn = exnode.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        expect(render('a.txt', '<%= this.name %>', {}, { scope: { name: 'scope' } })).toBe('scope');
        expect(warn).toHaveBeenCalledWith('`scope` option is deprecated and will be removed in future EJS');
      } finally {
        warn.mockRestore();
      }
    });

    it('does not compile the compiled file of a template', () => {
      writeTemplates({ 'a.txt': '<%= name %>', 'a.txt.cjs': compiledModule("with (locals) { return 'compiled ' + name; }") });
      createEjsEditor(editor, { compiledTemplates: true }).render(template('a.txt'), destination('a.txt'), { name: 'x' });
      expect(editor.read(destination('a.txt'))).toBe('compiled x');
      expect(compile).not.toHaveBeenCalled();
    });

    it('renders the compiled file of a template before the template cache', async () => {
      writeTemplates({ 'a.txt': '<%= name %>' });
      createEjsEditor(editor).render(template('a.txt'), destination('ejs.txt'), { name: 'x' });
      expect(compile).toHaveBeenCalledTimes(1);

      // The template is in the cache when its compiled file is written.
      writeTemplates({ 'a.txt.cjs': compiledModule("with (locals) { return 'compiled ' + name; }") });
      const ejsEditor = createEjsEditor(editor, { compiledTemplates: true });
      ejsEditor.render(template('a.txt'), destination('compiled.txt'), { name: 'x' });
      await ejsEditor.renderAsync(template('a.txt'), destination('compiled-async.txt'), { name: 'x' });
      expect(editor.read(destination('ejs.txt'))).toBe('x');
      expect(editor.read(destination('compiled.txt'))).toBe('compiled x');
      expect(editor.read(destination('compiled-async.txt'))).toBe('compiled x');
      expect(compile).toHaveBeenCalledTimes(1);
    });
  });

  describe('compiledTemplates', () => {
    it('renders the compiled file of a template, with its includes and its context', () => {
      writeTemplates({
        'a.txt.ejs': '',
        'a.txt.ejs.cjs': compiledModule(
          "with (locals) { return 'compiled ' + escapeFn(name) + ' ' + this.foo + ' ' + include('partials/part', { part: 1 }); }",
        ),
        'partials/part.ejs.cjs': compiledModule('with (locals) { return name + part; }'),
      });
      createEjsEditor(editor, { compiledTemplates: true, renderOptions: { context: { foo: 'ctx' } } }).render(
        template('a.txt.ejs'),
        destination('a.txt.ejs'),
        { name: '<a>' },
      );
      expect(editor.read(destination('a.txt.ejs'))).toBe('compiled &lt;a&gt; ctx <a>1');
    });

    it('renders as EJS renders the template', async () => {
      const text = '<% for (const item of items) { %><%= item %>,<% } %> <%- include("/partials/b") %>';
      writeCompiled('a.txt', text);
      writeCompiled('partials/b.ejs', '<%= items.length %> <%- include("c") %>');
      writeCompiled('partials/c.ejs', 'c <%= "<" %>');
      const data = { items: ['<x>', 'y'] };
      const renderOptions = { root: templates };
      createEjsEditor(editor, { compiledTemplates: true }).render(template('a.txt'), destination('compiled.txt'), data, {
        renderOptions,
      });
      createEjsEditor(editor, { compiledTemplates: false }).render(template('a.txt'), destination('ejs.txt'), data, { renderOptions });
      await createEjsEditor(editor, { compiledTemplates: true }).renderAsync(template('a.txt'), destination('compiled-async.txt'), data, {
        renderOptions,
      });
      expect(editor.read(destination('compiled.txt'))).toBe('&lt;x&gt;,y, 2 c &lt;');
      expect(editor.read(destination('ejs.txt'))).toBe(editor.read(destination('compiled.txt')));
      expect(editor.read(destination('compiled-async.txt'))).toBe(editor.read(destination('compiled.txt')));
    });

    it('renders a template without a compiled file with EJS', () => {
      writeTemplates({ 'a.txt': '<%= 1 + 1 %>' });
      createEjsEditor(editor, { compiledTemplates: true }).render(template('a.txt'), destination('a.txt'), {});
      expect(editor.read(destination('a.txt'))).toBe('2');
    });

    it('renders the compiled file of a template by default', () => {
      writeTemplates({ 'a.txt': '<%= 1 + 1 %>', 'a.txt.cjs': compiledModule("return 'compiled';") });
      createEjsEditor(editor).render(template('a.txt'), destination('a.txt'), {});
      expect(editor.read(destination('a.txt'))).toBe('compiled');
    });

    it('ignores compiled files when disabled', () => {
      writeTemplates({ 'a.txt': '<%= 1 + 1 %>', 'a.txt.cjs': compiledModule("return 'compiled';") });
      createEjsEditor(editor, { compiledTemplates: false }).render(template('a.txt'), destination('a.txt'), {});
      expect(editor.read(destination('a.txt'))).toBe('2');
    });

    it('refuses the include of a template which is not compiled', () => {
      writeTemplates({ 'a.txt': '', 'a.txt.cjs': compiledModule("return include('missing');"), 'missing.ejs': 'x' });
      expect(() => createEjsEditor(editor, { compiledTemplates: true }).render(template('a.txt'), destination('a.txt'), {})).toThrow(
        `Template ${template('a.txt')} includes missing, which is not a compiled template`,
      );
    });

    it('refuses an absolute include without root', () => {
      writeCompiled('a.txt', '<%- include("/b.ejs") %>');
      writeCompiled('b.ejs', 'b');
      expect(() => renderCompiledTemplate(template('a.txt'), {})).toThrow('includes /b.ejs, which is not a compiled template');
      expect(renderCompiledTemplate(template('a.txt'), {}, { root: [folder, templates] })).toBe('b');
    });
  });

  describe('compileTemplate', () => {
    it('compiles with the EJS options', () => {
      const options = { delimiter: '?', localsName: 'data', _with: false };
      writeTemplates({ 'a.txt': 'x', 'a.txt.cjs': compileTemplate('<?= data.a ?>', options) });
      expect(renderCompiledTemplate(template('a.txt'), { a: 1 }, options)).toBe('1');
    });

    it('writes the options with the characters that could end the code escaped', () => {
      const options = { openDelimiter: '[', closeDelimiter: '/' };
      const compiled = compileTemplate('[%= a %/', options);
      expect(compiled).toContain('module.exports.options = {');
      expect(compiled).toContain(String.raw`"openDelimiter":"[","closeDelimiter":"\u002f"`);
      expect(compiled.slice(compiled.indexOf('module.exports.options'))).not.toMatch(/[<>/\u2028\u2029]/);
      writeTemplates({ 'a.txt': 'x', 'a.txt.cjs': compiled });
      expect(renderCompiledTemplate(template('a.txt'), { a: 1 }, options)).toBe('1');
    });

    it('refuses a render with other EJS options than the compiled file', () => {
      writeTemplates({ 'a.txt': 'x', 'a.txt.cjs': compileTemplate('<?= a ?>', { delimiter: '?' }) });
      expect(() => renderCompiledTemplate(template('a.txt'), { a: 1 })).toThrow(
        `Template ${template('a.txt')} is rendered with other EJS options than its compiled file: delimiter "%" (compiled with "?")`,
      );
      expect(() =>
        createEjsEditor(editor, { compiledTemplates: true, renderOptions: { rmWhitespace: true, delimiter: '?' } }).render(
          template('a.txt'),
          destination('a.txt'),
          { a: 1 },
        ),
      ).toThrow('rmWhitespace true (compiled with false)');
      expect(renderCompiledTemplate(template('a.txt'), { a: 1 }, { delimiter: '?', context: {}, root: templates })).toBe('1');
    });

    it('takes a compiled file without its options as compiled with the EJS defaults', () => {
      writeTemplates({ 'a.txt': 'x', 'a.txt.cjs': compiledModule("with (locals) { return 'compiled ' + a; }") });
      expect(renderCompiledTemplate(template('a.txt'), { a: 1 }, { strict: false, localsName: 'locals' })).toBe('compiled 1');
      expect(() => renderCompiledTemplate(template('a.txt'), { a: 1 }, { strict: true })).toThrow(
        '_with false (compiled with true), strict true (compiled with false)',
      );
    });

    it('checks the EJS options of the includes', () => {
      writeTemplates({
        'a.txt': 'x',
        'a.txt.cjs': compileTemplate('<?- include("b") ?>', { delimiter: '?' }),
        'b.ejs.cjs': compiledModule("return 'b';"),
      });
      expect(() => renderCompiledTemplate(template('a.txt'), {}, { delimiter: '?' })).toThrow(
        `Template ${template('b.ejs')} is rendered with other EJS options than its compiled file: delimiter "?" (compiled with "%")`,
      );
    });

    it('finds the compiled file of a template', () => {
      writeTemplates({ 'a.txt': 'a', 'a.txt.cjs': compileTemplate('a') });
      expect(compiledTemplatePath(template('a.txt'))).toBe(`${template('a.txt')}.cjs`);
      expect(isCompiledTemplate(template('a.txt'))).toBe(true);
      expect(isCompiledTemplate(template('b.txt'))).toBe(false);
    });
  });
});
