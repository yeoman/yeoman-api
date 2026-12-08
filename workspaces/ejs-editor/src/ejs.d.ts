// EJS ships no types: the part of its API this package uses. Kept internal, so no EJS type is part of this package's API.
declare module 'ejs' {
  type Data = Record<string, unknown>;

  type Options = Record<string, unknown> & {
    async?: boolean;
    cache?: boolean;
    compileDebug?: boolean;
    filename?: string;
  };

  export class Template {
    constructor(text: string, options?: Options);
    source: string;
    compile(): unknown;
  }

  export function render(template: string, data?: Data, options?: Options): string | Promise<string>;

  export function escapeXML(value: unknown): string;
}
