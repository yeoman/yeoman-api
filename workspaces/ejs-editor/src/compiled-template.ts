import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Template, escapeXML } from 'ejs';

type TemplateData = Record<string, unknown>;
type CompiledTemplate = (
  this: unknown,
  locals: TemplateData,
  escapeFunction: (value: unknown) => string,
  include: (includePath: string, data?: TemplateData) => string,
) => string;

export type CompiledTemplateOptions = {
  /** `this` inside the template. */
  context?: unknown;
  /** The folders absolute includes are looked up in. */
  root?: string | string[];
};

export type CompileTemplateOptions = {
  /** The name of the data object inside the template, `locals` by default. */
  localsName?: string;
  /** Whether the data is available as variables (`with (locals)`), true by default. */
  _with?: boolean;
  /** Strict mode, which implies `_with: false`. */
  strict?: boolean;
  delimiter?: string;
  openDelimiter?: string;
  closeDelimiter?: string;
  rmWhitespace?: boolean;
};

const require = createRequire(import.meta.url);

/**
 * The compiled file of a template: the CommonJS module next to it, `<template>.cjs`.
 */
export const compiledTemplatePath = (templatePath: string): string => `${templatePath}.cjs`;

export const isCompiledTemplate = (templatePath: string): boolean => existsSync(compiledTemplatePath(templatePath));

/**
 * Compile a template to the contents of its compiled file: a CommonJS module exporting the function EJS compiles the
 * template to, `function (locals, escapeFn, include)`.
 */
export const compileTemplate = (text: string, options: CompileTemplateOptions = {}): string => {
  const template = new Template(text, { ...options, compileDebug: false, client: false });
  template.compile();
  const localsName = options.localsName ?? 'locals';
  return `module.exports = function (${localsName}, escapeFn, include) {\n${template.source}\n};\n`;
};

/**
 * Render a compiled template. Its includes are compiled templates too, looked up as EJS does: relative to the template
 * including them, or in the `root` folders when absolute.
 */
export const renderCompiledTemplate = (templatePath: string, data: TemplateData, options: CompiledTemplateOptions = {}): string => {
  const include = (includePath: string, includeData?: TemplateData): string => {
    const file = path.extname(includePath) ? includePath : `${includePath}.ejs`;
    const candidates = file.startsWith('/')
      ? [options.root ?? []].flat().map(root => path.join(root, file))
      : [path.resolve(path.dirname(templatePath), file)];
    const included = candidates.find(candidate => isCompiledTemplate(candidate));
    if (!included) {
      throw new Error(`Template ${templatePath} includes ${includePath}, which is not a compiled template`);
    }

    return renderCompiledTemplate(included, { ...data, ...includeData }, options);
  };

  const compiled = require(compiledTemplatePath(templatePath)) as CompiledTemplate;
  return compiled.call(options.context, data, escapeXML, include);
};
