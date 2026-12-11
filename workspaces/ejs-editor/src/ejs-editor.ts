import { isBinary } from '@yeoman/file-util';
import { type FormatEditorBase, type FormatFile, type FormatResult, RenderEditor, type RenderFormat } from '@yeoman/format-editor';
import ejs from './ejs-instance.ts';
import { type CompiledTemplateOptions, isCompiledTemplate, renderCompiledTemplate } from './compiled-template.ts';
import { renderTemplate } from './template-cache.ts';

export type EjsData = Record<string, any>;

/**
 * The EJS options of a render. Any other EJS option is passed to EJS as well.
 */
export type EjsRenderOptions = CompiledTemplateOptions & {
  /** Render with EJS's async mode: `renderAsync()` only. */
  async?: boolean;
  delimiter?: string;
  openDelimiter?: string;
  closeDelimiter?: string;
  localsName?: string;
  rmWhitespace?: boolean;
  strict?: boolean;
  views?: string[];
  [option: string]: unknown;
};

export type EjsEditorOptions = {
  /**
   * Render `<template>.cjs`, the compiled file of a template (see `compileTemplate()`), instead of the template, when it
   * exists next to the template on disk. Its includes must be compiled templates too.
   */
  compiledTemplates?: boolean;
  /** EJS options for every render, under the options of each call. */
  renderOptions?: EjsRenderOptions;
};

export type EjsEditor<Data extends EjsData = EjsData> = RenderEditor<Data, EjsRenderOptions>;

const renderPath = (destinationPath: string, data: EjsData, options: EjsRenderOptions): string => {
  const open = `${options.openDelimiter ?? '<'}${options.delimiter ?? '%'}`;
  if (!destinationPath.includes(open)) {
    return destinationPath;
  }

  // The cache uses the filename as key, and the path has none.
  return ejs.render(destinationPath, data, { ...options, cache: false, async: false }) as string;
};

/** A file rendered without EJS, or the text EJS renders. */
type Prepared = (FormatResult & { path: string }) | { path: string; renderOptions: EjsRenderOptions; text: string };

/** If the destination ends with .ejs, the output is expected to be an .ejs file. */
const outputPath = (renderedPath: string, to: string) => (to.endsWith('.ejs') ? renderedPath : renderedPath.replace(/\.ejs$/, ''));

/**
 * Create the EJS render format: templates rendered with EJS, to give to a format editor.
 */
export function createEjsFormat<Data extends EjsData = EjsData>({
  compiledTemplates = false,
  renderOptions: defaultOptions = {},
}: EjsEditorOptions = {}): RenderFormat<Data, EjsRenderOptions> {
  const prepare = ({ sourcePath, destinationPath, to, contents }: FormatFile, data: Data, options?: EjsRenderOptions): Prepared => {
    const renderOptions: EjsRenderOptions = { filename: sourcePath, ...defaultOptions, ...options };
    const path = outputPath(renderPath(destinationPath, data, renderOptions), to);
    if (compiledTemplates && isCompiledTemplate(sourcePath)) {
      return { path, contents: renderCompiledTemplate(sourcePath, data, renderOptions) };
    }

    if (isBinary(sourcePath, contents)) {
      return { path, contents };
    }

    return { path, renderOptions, text: contents.toString() };
  };

  return {
    render(file, data, options): FormatResult {
      const prepared = prepare(file, data, options);
      if (!('text' in prepared)) {
        return prepared;
      }

      if (prepared.renderOptions.async === true) {
        throw new Error('Async EJS rendering is not supported, use renderAsync()');
      }

      return { path: prepared.path, contents: renderTemplate(prepared.text, data, prepared.renderOptions) as string };
    },
    async renderAsync(file, data, options): Promise<FormatResult> {
      const prepared = prepare(file, data, options);
      if (!('text' in prepared)) {
        return prepared;
      }

      return { path: prepared.path, contents: await renderTemplate(prepared.text, data, prepared.renderOptions) };
    },
  };
}

/**
 * Create an EJS render editor over an editor: `render()` and `renderAsync()` rendered with EJS.
 */
export const createEjsEditor = <Data extends EjsData = EjsData>(editor: FormatEditorBase, options?: EjsEditorOptions): EjsEditor<Data> =>
  new RenderEditor(editor, createEjsFormat<Data>(options));
