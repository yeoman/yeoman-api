import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import ejs from './ejs-instance.ts';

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

/** The EJS options a compiled function depends on. */
const compileOptionNames = ['localsName', '_with', 'strict', 'delimiter', 'openDelimiter', 'closeDelimiter', 'rmWhitespace'] as const;

/** The options a compiled function depends on, as EJS applies them: its defaults, and `strict` implying `_with: false`. */
const getCompileOptions = (options: CompileTemplateOptions): CompileTemplateOptions => {
  const { opts } = new ejs.Template('', { ...options, client: false });
  return Object.fromEntries(compileOptionNames.map(name => [name, opts[name] ?? false])) as CompileTemplateOptions;
};

/**
 * JSON written into code with the characters JSON leaves as they are, which could end the code's context (`</script>`) or
 * a line (U+2028, U+2029), escaped.
 */
const toCode = (value: unknown): string =>
  JSON.stringify(value).replaceAll(/[<>/\u2028\u2029]/g, char => `\\u${char.codePointAt(0)!.toString(16).padStart(4, '0')}`);

/**
 * The compiled file of a template: the CommonJS module next to it, `<template>.cjs`.
 */
export const compiledTemplatePath = (templatePath: string): string => `${templatePath}.cjs`;

export const isCompiledTemplate = (templatePath: string): boolean => existsSync(compiledTemplatePath(templatePath));

/**
 * Compile a template to the contents of its compiled file: a CommonJS module exporting the function EJS compiles the
 * template to, `function (locals, escapeFn, include)`, and the options it was compiled with as its `options`.
 */
export const compileTemplate = (text: string, options: CompileTemplateOptions = {}): string => {
  const template = new ejs.Template(text, { ...options, compileDebug: false, client: false });
  template.compile();
  const localsName = options.localsName ?? 'locals';
  const compiledWith = toCode(getCompileOptions(options));
  return `module.exports = function (${localsName}, escapeFn, include) {\n${template.source}\n};\nmodule.exports.options = ${compiledWith};\n`;
};

/**
 * Render a compiled template. Its includes are compiled templates too, looked up as EJS does: relative to the template
 * including them, or in the `root` folders when absolute. The EJS options of the render that change the compiled function
 * must be the ones it was compiled with, which it would ignore: else it throws. A compiled file without its options is
 * taken as compiled with EJS's defaults.
 */
export const renderCompiledTemplate = (
  templatePath: string,
  data: TemplateData,
  options: CompiledTemplateOptions & CompileTemplateOptions = {},
): string => {
  const compiled = require(compiledTemplatePath(templatePath)) as CompiledTemplate & { options?: CompileTemplateOptions };
  const compiledWith = getCompileOptions(compiled.options ?? {});
  const renderedWith = getCompileOptions(options);
  const changed = compileOptionNames.filter(name => compiledWith[name] !== renderedWith[name]);
  if (changed.length > 0) {
    const differences = changed.map(
      name => `${name} ${JSON.stringify(renderedWith[name])} (compiled with ${JSON.stringify(compiledWith[name])})`,
    );
    throw new Error(`Template ${templatePath} is rendered with other EJS options than its compiled file: ${differences.join(', ')}`);
  }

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

  return compiled.call(options.context, data, ejs.escapeXML, include);
};
