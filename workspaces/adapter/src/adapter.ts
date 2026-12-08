import process from 'node:process';
import { createRequire } from 'node:module';
import console from 'node:console';
import chalk from 'chalk';
import type { InputOutputAdapter, Logger, PromptAnswers, PromptQuestions } from '../types/index.ts';
import { createLogger } from './log.ts';
import { type PromptModule, createAdapterPromptModule } from './inquirer.ts';
import { abortWithSignal } from './signal.ts';

const require = createRequire(import.meta.url);

export type TerminalAdapterOptions = {
  promptModule?: PromptModule;
  stdin?: NodeJS.ReadStream;
  stdout?: NodeJS.WriteStream;
  stderr?: NodeJS.WriteStream;
  console?: Console;
  log?: any;
  /** Aborts the adapter when it aborts, like an operation cancelled: its prompts and what uses its signal stop. */
  signal?: AbortSignal;
};

export class TerminalAdapter implements InputOutputAdapter {
  stdin: NodeJS.ReadStream;
  stdout: NodeJS.WriteStream;
  stderr: NodeJS.WriteStream;
  console: Console;
  log: Logger;
  #promptModule?: PromptModule;
  private abortController = new AbortController();
  readonly signal: AbortSignal = this.abortController.signal;

  /**
   * `TerminalAdapter` is the default implementation of `Adapter`, an abstraction
   * layer that defines the I/O interactions.
   *
   * It provides a CLI interaction
   *
   * @constructor
   * @param {Object}          [options]
   * @param {Console} [options.console]
   */
  constructor(options?: TerminalAdapterOptions) {
    this.stdin = options?.stdin ?? process.stdin;
    this.stdout = options?.stdout ?? process.stdout;
    this.stderr = options?.stderr ?? options?.stdout ?? process.stderr;
    this.console = options?.console ?? new console.Console(this.stdout, this.stderr);

    this.#promptModule = options?.promptModule;
    this.log = options?.log ?? createLogger(this);
    abortWithSignal(options?.signal, reason => this.abort(reason));
  }

  /** The prompt module, created at its first use: inquirer is loaded by the first prompt. */
  get promptModule(): PromptModule {
    this.#promptModule ??= createAdapterPromptModule({
      skipTTYChecks: true,
      input: this.stdin,
      output: this.stdout,
      signal: this.abortController.signal,
    });
    return this.#promptModule;
  }

  set promptModule(promptModule: PromptModule) {
    this.#promptModule = promptModule;
  }

  get _colorDiffAdded() {
    return chalk.black.bgGreen;
  }

  get _colorDiffRemoved() {
    return chalk.bgRed;
  }

  _colorLines(name: 'Added' | 'Removed', string: string) {
    return string
      .split('\n')
      .map(line => this[`_colorDiff${name}`](line))
      .join('\n');
  }

  close() {
    this.abort();
  }

  abort(reason?: any) {
    this.abortController.abort(reason);
  }

  /**
   * Prompt a user for one or more questions and pass
   * the answer(s) to the provided callback.
   *
   * It shares its interface with `Base.prompt`
   *
   * (Defined inside the constructor to keep interfaces separated between
   * instances)
   *
   * @param questions
   * @param answers Answers to be passed to inquirer
   * @return promise answers
   */
  async prompt<A extends PromptAnswers = PromptAnswers>(questions: PromptQuestions<A>, initialAnswers?: Partial<A>): Promise<A> {
    try {
      return (await this.promptModule(questions as Parameters<typeof this.promptModule>[0], initialAnswers)) as A;
    } catch (error) {
      this.abortController.abort(error);
      throw error;
    }
  }

  separator(separator?: string) {
    const { Separator } = require('@inquirer/prompts') as typeof import('@inquirer/prompts');
    return new Separator(separator);
  }
}
