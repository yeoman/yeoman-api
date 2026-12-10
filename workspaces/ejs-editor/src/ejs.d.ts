// EJS ships no types: the part of its API this package uses. Kept internal, so no EJS type is part of this package's API.
// Its ES module has a default export only, so nothing else is declared: a named import fails in Node.
declare module 'ejs' {
  type Data = Record<string, unknown>;

  type Options = Record<string, unknown> & {
    async?: boolean;
    cache?: boolean;
    compileDebug?: boolean;
    filename?: string;
  };

  class Template {
    constructor(text: string, options?: Options);
    /** The options the template is compiled with, EJS's defaults applied. Not documented by EJS. */
    opts: Options;
    source: string;
    compile(): unknown;
  }

  function render(template: string, data?: Data, options?: Options): string | Promise<string>;

  function escapeXML(value: unknown): string;

  /**
   * The templates EJS compiles with its `cache` option, by filename. Read by EJS at each use, so it can be replaced. EJS
   * calls `set` only for a filename `get` gives nothing for.
   */
  type Cache = { get(filename: string): ((data: Data) => string) | undefined; set?(filename: string, render: unknown): void };

  const ejs: {
    Template: typeof Template;
    render: typeof render;
    escapeXML: typeof escapeXML;
    cache: Cache;
    /** Reads the file of a template or an include. */
    fileLoader(filename: string): string | Buffer;
  };
  export default ejs;
}
