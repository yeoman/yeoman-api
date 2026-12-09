import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { create as createMemFs } from 'mem-fs';
import { type MemFsEditor, create as createEditor } from 'mem-fs-editor';
import { afterEach, beforeEach, describe, expect, it } from 'expect-node';
import { createFormatEditor } from '@yeoman/format-editor';
import {
  compileTemplate,
  compiledTemplatePath,
  createEjsEditor,
  createEjsFormat,
  isCompiledTemplate,
  renderCompiledTemplate,
} from '../src/index.ts';

const compiledModule = (body: string) => `module.exports = function (locals, escapeFn, include) {\n${body}\n};\n`;

describe('createEjsEditor', () => {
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
    folder = mkdtempSync(path.join(tmpdir(), 'yeoman-ejs-editor-'));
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

  describe('createEjsFormat', () => {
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
      createEjsEditor(editor).render(template('a.txt'), destination('ejs.txt'), data, { renderOptions });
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

    it('ignores compiled files when disabled', () => {
      writeTemplates({ 'a.txt': '<%= 1 + 1 %>', 'a.txt.cjs': compiledModule("return 'compiled';") });
      createEjsEditor(editor).render(template('a.txt'), destination('a.txt'), {});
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
      writeTemplates({
        'a.txt': 'x',
        'a.txt.cjs': compileTemplate('<?= data.a ?>', { delimiter: '?', localsName: 'data', _with: false }),
      });
      expect(renderCompiledTemplate(template('a.txt'), { a: 1 })).toBe('1');
    });

    it('finds the compiled file of a template', () => {
      writeTemplates({ 'a.txt': 'a', 'a.txt.cjs': compileTemplate('a') });
      expect(compiledTemplatePath(template('a.txt'))).toBe(`${template('a.txt')}.cjs`);
      expect(isCompiledTemplate(template('a.txt'))).toBe(true);
      expect(isCompiledTemplate(template('b.txt'))).toBe(false);
    });
  });
});
