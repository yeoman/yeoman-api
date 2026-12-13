import type { Store } from 'mem-fs';
import { MemFsEditor, type MemFsEditorFile, type VinylMemFsEditorFile } from 'mem-fs-editor';

/**
 * The template a renderer renders.
 */
export type FormatFile = {
  /** The template file. */
  sourcePath: string;
  /** The path the file is written to, before rendering. */
  destinationPath: string;
  /** The destination given to the method. */
  to: string;
  /** The contents of the template. */
  contents: Buffer;
};

/**
 * The rendered file. `path` defaults to the destination path.
 */
export type FormatResult = { path?: string; contents: string | Buffer };

type FormatRender<Data, Options> = (file: FormatFile, data: Data, options?: Options) => FormatResult;

type AsyncFormatRender<Data, Options> = (file: FormatFile, data: Data, options?: Options) => FormatResult | Promise<FormatResult>;

/**
 * A render format: how its templates are rendered.
 */
export type RenderFormat<Data, Options> = {
  /** Renders a template; enables `render()`. */
  render?: FormatRender<Data, Options>;
  /** Renders a template for `renderAsync()`, `render` by default. */
  renderAsync?: AsyncFormatRender<Data, Options>;
};

/**
 * A value merged into another: every property optional, at every level.
 */
export type MergeValue<Value> = Value extends unknown[]
  ? Value
  : Value extends object
    ? { [Key in keyof Value]?: MergeValue<Value[Key]> }
    : Value;

/**
 * A merge format: how its files are read and merged. Without `merge`, a value is merged into the value of the file,
 * parsed with `parse` and written with `stringify`, by `mergeValue`, or `deepMerge()` without one.
 * `Merged` is the value merged, a part of the value of the file by default. Any other one, as the definition of what
 * to add to the file, needs `mergeValue` or `merge`: `deepMerge()` merges only a part of the value of the file.
 */
export type MergeFormat<Value, Options, Merged = MergeValue<Value>> = {
  /** Converts a file to a value; enables `parse()` of a format editor. */
  parse?: (file: { path: string; contents: Buffer }) => Value;
  /** Converts a value to the contents of a file. */
  stringify?: (value: Value, options?: Options) => string | Buffer;
  /**
   * The value of a file which doesn't exist, merged into: a new value at each call, as `mergeValue` may change it.
   * Without it the file is created from the value merged. Not used with `merge`, which gets no contents.
   */
  empty?: () => Value;
  /**
   * Merges a value into the value of a file, and returns the new value, which may be the one given, changed.
   * Implemented by a format whose value merged is not a part of the value of the file, or is merged its own way.
   */
  mergeValue?: (current: Value, value: Merged) => Value;
  /**
   * Merges a value into the current contents of a file, undefined when it doesn't exist, and returns the new contents.
   * Implemented by a format which keeps what parsing loses, like comments.
   */
  merge?: (file: { path: string; contents: Buffer | undefined }, value: Merged, options?: Options) => string | Buffer;
};

/**
 * Edits the contents of a file: gets the current contents, returns the new ones.
 */
export type EditCallback = (contents: string, filepath: string) => string;

export type EditOptions = {
  /** Edit an empty file when the file doesn't exist. */
  create?: boolean;
  /** Do nothing when the file doesn't exist, instead of throwing. */
  ignoreNonExisting?: boolean;
};

type FileTransform<Result> = (file: { sourcePath: string; destinationPath: string; contents: Buffer }) => Result;
type FileTransformResult = { path: string; contents: string | Buffer };

/**
 * The options of `render()` and `renderAsync()`: the options of the editor's `copy()`, and the options of the
 * renderer.
 */
export type RenderOptions<Options> = {
  /** The options given to the renderer. */
  renderOptions?: Options;
  fromBasePath?: string;
  globOptions?: Record<string, unknown>;
  ignoreNoMatch?: boolean;
  noGlob?: boolean;
  append?: boolean;
};

/**
 * The part of a mem-fs-editor a format editor uses. Any copy of mem-fs-editor fits.
 */
export type FormatEditorBase = {
  copy(from: string | string[], to: string, options?: { fileTransform?: FileTransform<FileTransformResult> }): void;
  copyAsync(
    from: string | string[],
    to: string,
    options?: { fileTransform?: FileTransform<FileTransformResult | Promise<FileTransformResult>> },
  ): Promise<void>;
  exists(filepath: string): boolean;
  read(filepath: string, options: { raw: true; defaults: null }): Buffer | null;
  write(filepath: string, contents: string | Buffer): unknown;
};

const required = <T>(value: T | undefined, method: string, needed: string): T => {
  if (value === undefined) {
    throw new Error(`${method}() needs a format with \`${needed}\``);
  }

  return value;
};

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
};

/**
 * Merges `source` into `target`, returning a new value: plain objects are merged at every level, any other value of
 * `source` (an array included) replaces the target's, and an undefined one keeps it. A `__proto__` key of `source`, as
 * `JSON.parse()` gives, is ignored, as `extendJSON()` of mem-fs-editor does.
 */
export const deepMerge = <Value>(target: Value, source: MergeValue<Value>): Value => {
  if (!isPlainObject(target) || !isPlainObject(source)) {
    return (source === undefined ? target : source) as Value;
  }

  const merged: Record<string, unknown> = { ...target };
  for (const [key, value] of Object.entries(source)) {
    if (key !== '__proto__') {
      // Only the own properties of the target: an inherited one, as `toString`, is no value of it.
      merged[key] = deepMerge(Object.hasOwn(merged, key) ? merged[key] : undefined, value);
    }
  }

  return merged as Value;
};

/** The file mem-fs-editor gives to the transform of a template. */
type TemplateFile = { sourcePath: string; destinationPath: string; contents: Buffer; data?: unknown; options?: unknown };

const toFormatFile = ({ sourcePath, destinationPath, contents }: TemplateFile, to: string): FormatFile => ({
  sourcePath,
  destinationPath,
  to,
  contents,
});

const toTransformResult = (file: { destinationPath: string }, result: FormatResult): FileTransformResult => ({
  path: result.path ?? file.destinationPath,
  contents: result.contents,
});

/**
 * A render editor: renders templates to their destinations.
 */
export class RenderEditor<Data, Options = unknown> {
  protected readonly editor: FormatEditorBase;
  readonly format: RenderFormat<Data, Options>;

  constructor(editor: FormatEditorBase, format: RenderFormat<Data, Options>) {
    this.editor = editor;
    this.format = format;
  }

  /** Renders templates to `to`, copied with the editor's `copy()`. Needs `render`. */
  render(from: string | string[], to: string, data: Data, { renderOptions, ...copyOptions }: RenderOptions<Options> = {}): void {
    const render = required(this.format.render, 'render', 'render');
    this.editor.copy(from, to, {
      ...copyOptions,
      fileTransform: file => toTransformResult(file, render({ ...file, to }, data, renderOptions)),
    });
  }

  /** Renders templates to `to` with `renderAsync`, or `render`, copied with the editor's `copyAsync()`. */
  async renderAsync(
    from: string | string[],
    to: string,
    data: Data,
    { renderOptions, ...copyOptions }: RenderOptions<Options> = {},
  ): Promise<void> {
    const render = required(this.format.renderAsync ?? this.format.render, 'renderAsync', 'renderAsync` or `render');
    await this.editor.copyAsync(from, to, {
      ...copyOptions,
      fileTransform: async file => toTransformResult(file, await render({ ...file, to }, data, renderOptions)),
    });
  }
}

/**
 * A merge editor: merges values into files.
 */
export class MergeEditor<Value, Options = unknown, Merged = MergeValue<Value>> {
  protected readonly editor: FormatEditorBase;
  readonly format: MergeFormat<Value, Options, Merged>;

  constructor(editor: FormatEditorBase, format: MergeFormat<Value, Options, Merged>) {
    this.editor = editor;
    this.format = format;
  }

  /**
   * Merges a value into a file, with its current contents in the store (pending writes included). With the format's
   * `merge`, or into the value parsed with `parse`, or the `empty` one of a file which doesn't exist, with `mergeValue`,
   * or `deepMerge()`, written with `stringify`. Without `empty`, a file which doesn't exist is created from the value.
   */
  merge(filepath: string, value: Merged, options?: Options): void {
    const contents = this.editor.read(filepath, { raw: true, defaults: null }) ?? undefined;
    if (this.format.merge) {
      this.editor.write(filepath, this.format.merge({ path: filepath, contents }, value, options));
      return;
    }

    const { parse, stringify, empty, mergeValue } = this.format;
    if (!parse || !stringify) {
      throw new Error('merge() needs a format with `merge`, or `parse` and `stringify`');
    }

    let merged: Value;
    if (contents === undefined && !empty) {
      if (mergeValue) {
        throw new Error(`merge() of ${filepath}, which doesn't exist, needs a format with \`empty\``);
      }

      merged = value as unknown as Value;
    } else {
      const current = contents === undefined ? empty!() : parse({ path: filepath, contents });
      merged = mergeValue ? mergeValue(current, value) : deepMerge(current, value as MergeValue<Value>);
    }

    this.editor.write(filepath, stringify(merged, options));
  }
}

export type JsonOptions = {
  /** The indentation of `JSON.stringify()`, 2 by default. */
  space?: string | number;
};

/**
 * The JSON format: `JSON.parse()`, and `JSON.stringify()` with a final new line.
 */
export const jsonFormat = <Value>(): MergeFormat<Value, JsonOptions> => ({
  parse: ({ contents }) => JSON.parse(contents.toString()) as Value,
  stringify: (value, { space = 2 } = {}) => `${JSON.stringify(value, null, space)}\n`,
});

/**
 * Create a JSON merge editor.
 */
export const createJsonEditor = <Value = Record<string, unknown>>(editor: FormatEditorBase): MergeEditor<Value, JsonOptions> =>
  new MergeEditor(editor, jsonFormat<Value>());

/**
 * A text format: the value of a file parsed from its text, and written knowing the text it replaces, so it can keep
 * what parsing loses, like comments. The `json` option of mem-fs-editor is one, as `jsonc` of `@mem-fs/jsonc`.
 */
export type TextFormat = {
  /** Converts the text of a file to a value. Throws on a text it cannot parse. */
  parse: (text: string) => unknown;
  /** Converts a value to the text of a file: `originalText` is the text it replaces, undefined for a new file. */
  stringify: (value: unknown, context: { originalText?: string | undefined; space?: string | number | undefined }) => string;
};

/**
 * Create a merge format from a text format: a value is merged with `deepMerge()` into the value parsed from the file,
 * and written by the format with the text of the file, which it patches. A file which doesn't exist, or is empty, is
 * written from the value merged.
 */
export const createTextMergeFormat = <Value = Record<string, unknown>>(format: TextFormat): MergeFormat<Value, JsonOptions> => ({
  parse: ({ contents }) => format.parse(contents.toString()) as Value,
  stringify: (value, { space } = {}) => format.stringify(value, { space }),
  merge({ contents }, value, { space } = {}) {
    const originalText = contents?.toString();
    const merged = originalText === undefined || originalText.trim() === '' ? value : deepMerge(format.parse(originalText) as Value, value);
    return format.stringify(merged, { originalText, space });
  },
});

/** The file name pattern of the built-in JSON merge editor, used when no other matches. */
const JSON_PATTERN = '*.json';

type AnyRenderEditor = RenderEditor<any, any>;
type AnyMergeEditor = MergeEditor<any, any, any>;

type AnyRenderFormat = RenderFormat<any, any>;
type AnyMergeFormat = MergeFormat<any, any, any>;

export type FormatEditorOptions = {
  /**
   * The render editors by the file name pattern of the template (the source). A format is given as it is: the format
   * editor is its editor.
   */
  renderEditors?: Record<string, AnyRenderEditor | AnyRenderFormat>;
  /**
   * The merge editors by the file name pattern of the file (the destination), `*.json` built in. A format is given as
   * it is: the format editor is its editor.
   */
  mergeEditors?: Record<string, AnyMergeEditor | AnyMergeFormat>;
};

const mapValues = <From, To>(record: Record<string, From>, map: (value: From) => To): Record<string, To> =>
  Object.fromEntries(Object.entries(record).map(([key, value]) => [key, map(value)]));

type Matcher<Editor> = Array<{ isMatch: (name: string) => boolean; specificity: number; editor: Editor }>;

const escapeRegExp = (text: string) => text.replaceAll(/[$()+.?[\\\]^{|}]/g, String.raw`\$&`);

/**
 * A file name pattern matches the name of a file, without its folder: `*` matches any characters, as `*.json` or
 * `tsconfig.*.json`, and anything else itself. Its specificity is the count of the characters it matches itself.
 */
const createMatcher = <Editor>(editors: Record<string, Editor>): Matcher<Editor> =>
  Object.entries(editors).map(([pattern, editor]) => {
    const regexp = new RegExp(
      `^${pattern
        .split('*')
        .map(part => escapeRegExp(part))
        .join('.*')}$`,
    );
    return { isMatch: name => regexp.test(name), specificity: pattern.replaceAll('*', '').length, editor };
  });

/** The editor of the most specific pattern matching the file name, the last registered among the most specific. */
const findEditor = <Editor>(matcher: Matcher<Editor>, filepath: string): Editor | undefined => {
  const name = filepath.split(/[/\\]/).at(-1)!;
  let found: Matcher<Editor>[number] | undefined;
  for (const entry of matcher) {
    if (entry.isMatch(name) && (!found || entry.specificity >= found.specificity)) {
      found = entry;
    }
  }

  return found?.editor;
};

/**
 * A format editor: a mem-fs-editor with the editors of every format, chosen by file name pattern. `parse()` and
 * `merge()` use the merge editor of the file, `copyTpl()` and `copyTplAsync()` the render editor of each template, or
 * mem-fs-editor's rendering without one, and `edit()` none.
 */
export class FormatEditor<EditorFile extends MemFsEditorFile = VinylMemFsEditorFile> extends MemFsEditor<EditorFile> {
  private readonly renderEditors: Matcher<AnyRenderEditor> = [];
  private readonly mergeEditors: Matcher<AnyMergeEditor> = [];
  private readonly builtInMergeEditors: Matcher<AnyMergeEditor>;

  constructor(store: Store<EditorFile>, options?: FormatEditorOptions) {
    super(store);
    this.builtInMergeEditors = createMatcher({ [JSON_PATTERN]: createJsonEditor(this.base) });
    this.register(options);
  }

  /**
   * Registers the editors, or the formats, of the options, as the constructor does. An editor registered for a pattern
   * replaces the one registered before for it: the last one registered is used.
   */
  register({ renderEditors = {}, mergeEditors = {} }: FormatEditorOptions = {}): this {
    this.renderEditors.push(...createMatcher(mapValues(renderEditors, editor => this.renderEditorOf(editor))));
    this.mergeEditors.push(...createMatcher(mapValues(mergeEditors, editor => this.mergeEditorOf(editor))));
    return this;
  }

  /** Registers a render editor, or a render format, for the templates matching a file name pattern. */
  registerRenderEditor(pattern: string, renderEditor: AnyRenderEditor | AnyRenderFormat): this {
    return this.register({ renderEditors: { [pattern]: renderEditor } });
  }

  /** Registers a merge editor, or a merge format, for the files matching a file name pattern. */
  registerMergeEditor(pattern: string, mergeEditor: AnyMergeEditor | AnyMergeFormat): this {
    return this.register({ mergeEditors: { [pattern]: mergeEditor } });
  }

  /** The methods of mem-fs-editor are typed for its default file: this editor, whatever its file. */
  private get base(): FormatEditorBase {
    return this as unknown as FormatEditorBase;
  }

  /** The render editor given, or the one of the format given, over this editor. */
  private renderEditorOf(editor: AnyRenderEditor | AnyRenderFormat): AnyRenderEditor {
    return 'format' in editor ? editor : new RenderEditor(this.base, editor);
  }

  /** The merge editor given, or the one of the format given, over this editor. */
  private mergeEditorOf(editor: AnyMergeEditor | AnyMergeFormat): AnyMergeEditor {
    return 'format' in editor ? editor : new MergeEditor(this.base, editor);
  }

  /** The merge editor of a file. */
  mergeEditorFor(filepath: string): AnyMergeEditor {
    const mergeEditor = findEditor(this.mergeEditors, filepath) ?? findEditor(this.builtInMergeEditors, filepath);
    if (!mergeEditor) {
      throw new Error(`No merge editor for ${filepath}`);
    }

    return mergeEditor;
  }

  /** The render editor of a template, undefined when the template is copied as it is. */
  renderEditorFor(filepath: string): AnyRenderEditor | undefined {
    return findEditor(this.renderEditors, filepath);
  }

  /** The value of a file, parsed by its merge editor, or `defaults` when it doesn't exist. */
  parse<Value = unknown>(filepath: string, defaults?: Value): Value | undefined {
    const parse = required(this.mergeEditorFor(filepath).format.parse, 'parse', 'parse');
    const contents = this.base.read(filepath, { raw: true, defaults: null });
    return contents === null ? defaults : (parse({ path: filepath, contents }) as Value);
  }

  /**
   * Edits a file with callbacks, each getting the contents the previous one returned, starting from the current
   * contents in the store (pending writes included), and writes the result once. Throws when the file doesn't exist,
   * unless `create` or `ignoreNonExisting` is set.
   *
   * @example
   * editor.edit('foo.txt', contents => `${contents}foo`);
   * editor.edit('foo.txt', { create: true }, contents => `${contents}foo`, contents => `${contents}bar`);
   */
  edit(filepath: string, ...callbacks: [EditCallback, ...EditCallback[]]): void;
  edit(filepath: string, options: EditOptions, ...callbacks: [EditCallback, ...EditCallback[]]): void;
  edit(filepath: string, ...optionsAndCallbacks: Array<EditOptions | EditCallback>): void {
    const [first, ...rest] = optionsAndCallbacks;
    const { create, ignoreNonExisting } = typeof first === 'function' ? {} : (first as EditOptions);
    const callbacks = (typeof first === 'function' ? optionsAndCallbacks : rest) as EditCallback[];
    const current = this.base.read(filepath, { raw: true, defaults: null });
    if (current === null && !create) {
      if (ignoreNonExisting) {
        return;
      }

      throw new Error(`Unable to find ${filepath}`);
    }

    let contents = current?.toString() ?? '';
    for (const callback of callbacks) {
      contents = callback(contents, filepath);
    }

    this.base.write(filepath, contents);
  }

  /** Merges a value into a file with its merge editor. */
  merge(filepath: string, value: unknown, options?: unknown): void {
    this.mergeEditorFor(filepath).merge(filepath, value, options);
  }

  /**
   * mem-fs-editor's `copyTpl()`: a template with a render editor is rendered by it, with the data and the
   * `transformOptions` given, and any other as mem-fs-editor renders it.
   */
  override copyTpl: MemFsEditor['copyTpl'] = (from, to, ...rest) => {
    MemFsEditor.prototype.copyTpl.call(
      this.withCopy('copy', (file, upstream) => {
        const renderEditor = this.renderEditorFor(file.sourcePath);
        if (!renderEditor) {
          return upstream(file);
        }

        const render = required(renderEditor.format.render, 'copyTpl', 'render');
        return toTransformResult(file, render(toFormatFile(file, to), file.data, file.options));
      }),
      from,
      to,
      ...rest,
    );
  };

  /** `copyTpl()` with the `renderAsync`, or `render`, of each render editor, and mem-fs-editor's `copyTplAsync()`. */
  override copyTplAsync: MemFsEditor['copyTplAsync'] = async (from, to, ...rest) => {
    await MemFsEditor.prototype.copyTplAsync.call(
      this.withCopy('copyAsync', async (file, upstream) => {
        const renderEditor = this.renderEditorFor(file.sourcePath);
        if (!renderEditor) {
          return upstream(file);
        }

        const render = required(renderEditor.format.renderAsync ?? renderEditor.format.render, 'copyTplAsync', 'renderAsync` or `render');
        return toTransformResult(file, await render(toFormatFile(file, to), file.data, file.options));
      }),
      from,
      to,
      ...rest,
    );
  };

  /**
   * This editor for mem-fs-editor's template methods: they copy with a transform which renders each file, here given
   * to `transform` with the file, to render the file otherwise.
   */
  private withCopy<Result>(
    method: 'copy' | 'copyAsync',
    transform: (file: TemplateFile, upstream: (file: TemplateFile) => Result) => Result,
  ): MemFsEditor {
    type Copy = (from: string | string[], to: string, options: { fileTransform: (file: TemplateFile) => Result }) => unknown;
    const copy: Copy = (from, to, options) =>
      (this[method] as unknown as Copy)(from, to, { ...options, fileTransform: file => transform(file, options.fileTransform) });
    return Object.create(this, { [method]: { value: copy } }) as MemFsEditor;
  }
}

/**
 * Create a format editor over a store: a mem-fs-editor with the render editors by the file name pattern of the
 * template, and the merge editors by the file name pattern of the file, with JSON built in.
 */
export const createFormatEditor = <EditorFile extends MemFsEditorFile = VinylMemFsEditorFile>(
  store: Store<EditorFile>,
  options?: FormatEditorOptions,
): FormatEditor<EditorFile> => new FormatEditor(store, options);
