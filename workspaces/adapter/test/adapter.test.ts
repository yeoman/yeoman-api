import process from 'node:process';
import { Writable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, beforeEach, describe, exnode, expect, it } from 'expect-node';
import assert from 'node:assert';
import chalk from 'chalk';
import logSymbols from 'log-symbols';
import stripAnsi from 'strip-ansi';
import * as api from '../src/index.ts';
import { TerminalAdapter } from '../src/adapter.ts';
import { createAdapterPromptModule } from '../src/inquirer.ts';
import { createLogger } from '../src/log.ts';
import { QueuedAdapter } from '../src/queued-adapter.ts';

/** A stream keeping what is written to it, optionally a terminal for what writes to it. */
const createOutput = ({ isTTY = false }: { isTTY?: boolean } = {}) => {
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(String(chunk));
      callback();
    },
  });
  if (isTTY) {
    Object.assign(stream, { isTTY: true, columns: 80 });
  }
  return {
    stream: stream as unknown as NodeJS.WriteStream,
    get text() {
      return stripAnsi(chunks.join(''));
    },
    get raw() {
      return chunks.join('');
    },
  };
};

// The adapter does not support Node.js 20, which the other workspaces are tested on.
const unsupportedNode = Number(process.versions.node.split('.')[0]) < 22;

describe.skipIf(unsupportedNode)('QueuedAdapter/TerminalAdapter', () => {
  let adapter: QueuedAdapter;

  beforeEach(() => {
    adapter = new QueuedAdapter({ adapter: new TerminalAdapter() });
  });

  describe('#newAdapter()', () => {
    it('returns properly colored diffs', async () => {
      expect(adapter.newAdapter().delta).toBe(adapter.delta - 100);
    });
  });

  describe('#prompt()', () => {
    let fakeAnswers: Record<string, unknown>;
    let stub: ReturnType<typeof exnode.fn>;

    beforeEach(() => {
      fakeAnswers = { foo: 'bar' };
      stub = exnode.fn<() => Promise<any>>().mockResolvedValue(fakeAnswers);
      adapter = new QueuedAdapter({ adapter: new TerminalAdapter({ promptModule: stub as any }) });
    });

    it('pass its arguments to inquirer', async () => {
      const questions: any[] = [];
      const answers = {};
      const returnValue = await adapter.prompt(questions, answers);
      expect(stub).toHaveBeenCalledWith(questions, answers);
      assert.equal(returnValue, fakeAnswers);
    });

    it('pass its arguments with answers to inquirer', async () => {
      const questions: any[] = [];
      const answers = {};
      const returnValue = await adapter.prompt(questions, answers);
      expect(stub).toHaveBeenCalledWith(questions, answers);
      assert.equal(returnValue, fakeAnswers);
    });

    it('should not be executed on aborted adapter', async () => {
      adapter.close();
      try {
        await adapter.prompt([], {});
      } catch {
        expect(stub).not.toHaveBeenCalled();
        return;
      }
      throw new Error('Promise should be rejected');
    });
  });

  describe('#prompt() with answers', () => {
    it('pass its arguments to inquirer', async () => {
      const questions: any[] = [];
      const answers = { prompt1: 'foo' };
      const returnValue = await adapter.prompt(questions, answers);
      assert.equal(returnValue.prompt1, answers.prompt1);
    });
  });

  describe('#diff()', () => {
    it('returns properly colored diffs', () => {
      const logSpy = exnode.spyOn(adapter.actualAdapter.log, 'write');
      adapter.log.colored([{ color: 'added', message: 'var' }, { message: ' ' }, { color: 'removed', message: 'let' }]);
      expect(logSpy.mock.calls[0][0]).toBe('var let');
    });
  });

  describe('#log()', () => {
    let logMessage: string;
    let spyerror: ReturnType<typeof exnode.spyOn>;
    let spylog: ReturnType<typeof exnode.spyOn>;

    beforeEach(() => {
      spyerror = exnode.spyOn((adapter.actualAdapter as TerminalAdapter).console, 'error');

      logMessage = '';
      spylog = exnode.spyOn(process.stderr, 'write').mockImplementation((chunk: any) => {
        logMessage += String(chunk);
        return true;
      });
    });

    afterEach(() => {
      spyerror.mockRestore();
      spylog.mockRestore();
    });

    it('calls console.error and perform strings interpolation', async () => {
      adapter.log('%has %many %reps', {
        has: 'has',
        many: 'many',
        reps: 'reps',
      });
      await adapter.onIdle();
      expect(spyerror).toHaveBeenNthCalledWith(1, 'has many reps');
      assert.equal(stripAnsi(logMessage), 'has many reps\n');
    });

    it('substitutes strings correctly when context argument is falsey', async () => {
      adapter.log('Zero = %d, One = %s', 0, 1);
      await adapter.onIdle();
      expect(spyerror).toHaveBeenCalledTimes(1);
      assert.equal(stripAnsi(logMessage), 'Zero = 0, One = 1\n');
    });

    it('boolean values', async () => {
      adapter.log(true);
      await adapter.onIdle();
      expect(spyerror).toHaveBeenNthCalledWith(1, true);
      assert.equal(stripAnsi(logMessage), 'true\n');
    });

    it('#write() numbers', async () => {
      adapter.log(42);
      await adapter.onIdle();
      expect(spyerror).toHaveBeenLastCalledWith(42);
      assert.equal(stripAnsi(logMessage), '42\n');
    });

    it('#write() objects', async () => {
      const outputObject = {
        something: 72,
        another: 12,
      };

      adapter.log(outputObject);
      await adapter.onIdle();
      expect(spyerror).toHaveBeenLastCalledWith(outputObject);
      assert.equal(stripAnsi(logMessage), '{ something: 72, another: 12 }\n');
    });

    it('should execute on aborted adapter', async () => {
      adapter.close();
      const outputObject = {
        something: 72,
        another: 12,
      };

      adapter.log(outputObject);
      await adapter.onIdle();
      expect(spyerror).toHaveBeenCalled();
    });

    it('drops the pending logs on abort', async () => {
      const consoleError = exnode.spyOn(console, 'error').mockImplementation(() => {});
      const unhandled = exnode.fn();
      process.on('unhandledRejection', unhandled);
      try {
        const blocking = adapter.queue(async () => new Promise(resolve => setTimeout(resolve, 10)));
        adapter.log('pending log');
        adapter.log.write('pending write');
        adapter.abort();
        await expect(blocking).rejects.toThrow();
        await new Promise(resolve => setTimeout(resolve, 20));
        expect(unhandled).not.toHaveBeenCalled();
        expect(consoleError).not.toHaveBeenCalled();
        expect(logMessage).toBe('');
      } finally {
        process.off('unhandledRejection', unhandled);
        consoleError.mockRestore();
      }
    });
  });

  describe('#log', () => {
    let spylog: ReturnType<typeof exnode.spyOn>;

    beforeEach(() => {
      spylog = exnode.spyOn(process.stderr, 'write');
    });

    afterEach(() => {
      spylog.mockRestore();
    });

    it('#write() pass strings as they are', async () => {
      const testString = 'dummy';
      adapter.log.write(testString);
      await adapter.onIdle();
      expect(spylog).toHaveBeenCalledWith(testString);
    });

    it('#write() accepts util#format style arguments', async () => {
      adapter.log.write('A number: %d, a string: %s', 1, 'bla');
      await adapter.onIdle();
      expect(spylog).toHaveBeenCalledWith('A number: 1, a string: bla');
    });

    it('#writeln() adds a \\n at the end', async () => {
      adapter.log.writeln('dummy');
      await adapter.onIdle();
      expect(spylog).toHaveBeenCalledWith('dummy');
      expect(spylog).toHaveBeenCalledWith('\n');
    });

    it('#ok() adds a green "✔ " at the beginning and \\n at the end', async () => {
      adapter.log.ok('dummy');
      await adapter.onIdle();
      expect(spylog).toHaveBeenCalledWith(`${logSymbols.success} dummy\n`);
    });

    it('#error() adds a green "✗ " at the beginning and \\n at the end', async () => {
      adapter.log.error('dummy');
      await adapter.onIdle();
      expect(spylog).toHaveBeenCalledWith(`${logSymbols.error} dummy\n`);
    });

    describe('statuses', () => {
      // The status, right aligned to the longest one, in its color.
      const statuses = {
        skip: '\u001B[33m     skip\u001B[39m',
        force: '\u001B[33m    force\u001B[39m',
        create: '\u001B[32m   create\u001B[39m',
        invoke: '\u001B[1m   invoke\u001B[22m',
        conflict: '\u001B[31m conflict\u001B[39m',
        identical: '\u001B[36midentical\u001B[39m',
        info: '\u001B[90m     info\u001B[39m',
      };
      let chalkLevel: typeof chalk.level;

      beforeEach(() => {
        chalkLevel = chalk.level;
        chalk.level = 1;
      });

      afterEach(() => {
        chalk.level = chalkLevel;
      });

      for (const [status, coloredStatus] of Object.entries(statuses)) {
        it(`#${status}()`, async () => {
          expect((adapter.log as any)[status]('dummy %s', 'file')).toBe(adapter.log);
          await adapter.onIdle();
          expect(spylog.mock.calls.map(([chunk]: any[]) => chunk)).toEqual([coloredStatus, ' ', 'dummy file\n']);
        });
      }
    });
  });

  describe('#log', () => {
    const funcs = ['write', 'writeln', 'ok', 'error', 'table'];
    const defaultColors = ['skip', 'force', 'create', 'invoke', 'conflict', 'identical', 'info'];
    it('log has functions', () => {
      adapter.log = createLogger();
      for (const k of [...funcs, ...defaultColors]) {
        assert.equal(typeof (adapter.log as any)[k], 'function');
      }
    });
    it('log can be added custom status', () => {
      adapter.log = createLogger({ colors: { merge: 'yellow' } });
      for (const k of [...funcs, ...defaultColors, 'merge']) {
        assert.equal(typeof (adapter.log as any)[k], 'function');
      }
    });
  });

  describe('#queue()', () => {
    it('should return the result of the queued function', async () => {
      const stub = exnode.fn().mockReturnValue(true);
      const result = await adapter.queue(stub);
      expect(stub).toHaveBeenCalledTimes(1);
      expect(result).toBe(true);
    });

    it('should not be executed on aborted adapter', async () => {
      adapter.close();
      const stub = exnode.fn();
      try {
        await adapter.queue(stub);
      } catch {
        expect(stub).not.toHaveBeenCalled();
        return;
      }
      throw new Error('Promise should be rejected');
    });
  });

  describe('signal', () => {
    describe('given', () => {
      it('aborts the TerminalAdapter when it aborts, with its reason', () => {
        const controller = new AbortController();
        const terminalAdapter = new TerminalAdapter({ signal: controller.signal });
        expect(terminalAdapter.signal.aborted).toBe(false);
        controller.abort('cancelled');
        expect(terminalAdapter.signal.aborted).toBe(true);
        expect(terminalAdapter.signal.reason).toBe('cancelled');
      });

      it('creates the TerminalAdapter aborted when it is aborted', () => {
        expect(new TerminalAdapter({ signal: AbortSignal.abort('cancelled') }).signal.reason).toBe('cancelled');
      });

      it('aborts the QueuedAdapter and its adapter, its queued tasks not run', async () => {
        for (const options of [{}, { adapter: new TerminalAdapter() }]) {
          const controller = new AbortController();
          const queuedAdapter = new QueuedAdapter({ ...options, signal: controller.signal });
          controller.abort('cancelled');
          expect(queuedAdapter.signal.aborted).toBe(true);
          expect(queuedAdapter.actualAdapter.signal?.reason).toBe('cancelled');
          const task = exnode.fn();
          await expect(queuedAdapter.queue(task)).rejects.toBe('cancelled');
          expect(task).not.toHaveBeenCalled();
        }
      });
    });

    describe('TerminalAdapter#prompt()', () => {
      let terminalAdapter: TerminalAdapter;

      beforeEach(() => {
        terminalAdapter = new TerminalAdapter({
          promptModule: exnode.fn<() => Promise<any>>().mockRejectedValue(new Error('abort')) as any,
        });
      });

      it('on failure it should abort the adapter', async () => {
        try {
          await terminalAdapter.prompt([], {});
        } catch {
          expect(terminalAdapter.signal.aborted).toBe(true);
          return;
        }
        throw new Error('Error was expected but not thrown');
      });
    });

    describe('QueuedAdapter#prompt()', () => {
      beforeEach(() => {
        adapter = new QueuedAdapter({
          adapter: new TerminalAdapter({ promptModule: exnode.fn<() => Promise<any>>().mockRejectedValue(new Error('abort')) as any }),
        });
      });

      it('on failure it should abort the adapter', async () => {
        try {
          await adapter.prompt([], {});
        } catch {
          expect(adapter.signal.aborted).toBe(true);
          return;
        }
        throw new Error('Error was expected but not thrown');
      });
    });
  });

  describe('index', () => {
    it('exports the adapters, the logger and the testing adapter', () => {
      expect(api.TerminalAdapter).toBe(TerminalAdapter);
      expect(api.QueuedAdapter).toBe(QueuedAdapter);
      expect(api.createLogger).toBe(createLogger);
      expect(new api.testing.TestAdapter()).toBeInstanceOf(api.testing.TestAdapter);
    });
  });

  describe('TerminalAdapter', () => {
    it('uses the streams given, stderr defaulting to stdout', () => {
      const stdout = createOutput();
      const stderr = createOutput();

      const single = new TerminalAdapter({ stdout: stdout.stream });
      expect(single.stdout).toBe(stdout.stream);
      expect(single.stderr).toBe(stdout.stream);
      single.log.write('to stdout');
      expect(stdout.text).toBe('to stdout');

      const both = new TerminalAdapter({ stdout: stdout.stream, stderr: stderr.stream });
      both.console.log('out');
      both.console.error('err');
      both.log.write('log');
      expect(stdout.text).toBe('to stdoutout\n');
      expect(stderr.text).toBe('err\nlog');
    });

    it('uses the console and the log given', () => {
      const customConsole = {} as Console;
      const log = exnode.fn();
      const terminalAdapter = new TerminalAdapter({ console: customConsole, log });
      expect(terminalAdapter.console).toBe(customConsole);
      expect(terminalAdapter.log).toBe(log);
    });

    it('#promptModule is created once and can be replaced', async () => {
      const terminalAdapter = new TerminalAdapter();
      const { promptModule } = terminalAdapter;
      expect(typeof promptModule).toBe('function');
      expect(terminalAdapter.promptModule).toBe(promptModule);

      const replacement = exnode.fn<(...arguments_: any[]) => Promise<any>>().mockResolvedValue({ foo: 'bar' });
      terminalAdapter.promptModule = replacement as any;
      expect(terminalAdapter.promptModule).toBe(replacement);
      await expect(terminalAdapter.prompt([], { foo: 'baz' })).resolves.toEqual({ foo: 'bar' });
      expect(replacement).toHaveBeenCalledWith([], { foo: 'baz' });
    });

    describe('diff colors', () => {
      let chalkLevel: typeof chalk.level;

      beforeEach(() => {
        chalkLevel = chalk.level;
        chalk.level = 1;
      });

      afterEach(() => {
        chalk.level = chalkLevel;
      });

      it('#_colorLines() colors each line', () => {
        const terminalAdapter = new TerminalAdapter();
        expect(terminalAdapter._colorDiffAdded('a')).toBe('\u001B[30m\u001B[42ma\u001B[49m\u001B[39m');
        expect(terminalAdapter._colorDiffRemoved('a')).toBe('\u001B[41ma\u001B[49m');
        expect(terminalAdapter._colorLines('Added', 'a\nb')).toBe(
          '\u001B[30m\u001B[42ma\u001B[49m\u001B[39m\n\u001B[30m\u001B[42mb\u001B[49m\u001B[39m',
        );
        expect(terminalAdapter._colorLines('Removed', 'a\nb')).toBe('\u001B[41ma\u001B[49m\n\u001B[41mb\u001B[49m');
      });
    });

    it('#close() aborts the adapter', () => {
      const terminalAdapter = new TerminalAdapter();
      expect(terminalAdapter.signal.aborted).toBe(false);
      terminalAdapter.close();
      expect(terminalAdapter.signal.aborted).toBe(true);
    });

    it('#separator() creates a separator of inquirer', () => {
      const terminalAdapter = new TerminalAdapter();
      const separator = terminalAdapter.separator('---');
      expect(separator.separator).toBe('---');
      expect(separator.type).toBe('separator');
      expect(new QueuedAdapter({ adapter: terminalAdapter }).separator).toBe(terminalAdapter.separator);
    });
  });

  describe('createAdapterPromptModule()', () => {
    let warn: ReturnType<typeof exnode.spyOn>;

    beforeEach(() => {
      warn = exnode.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
      warn.mockRestore();
    });

    it('aliases the deprecated list prompt to the select prompt, with a warning', () => {
      const promptModule = createAdapterPromptModule();
      const prompts = promptModule.prompts as Record<string, unknown>;
      expect(warn).not.toHaveBeenCalled();
      expect(prompts.list).toBe(prompts.select);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith('`list` prompt is deprecated. Use `select` prompt instead.');
    });

    it('keeps a list prompt registered, until the default prompts are restored', () => {
      const promptModule = createAdapterPromptModule();
      const prompts = () => promptModule.prompts as Record<string, unknown>;
      const customList = exnode.fn();
      promptModule.registerPrompt('list', customList as any);
      expect(prompts().list).toBe(customList);
      expect(warn).not.toHaveBeenCalled();

      promptModule.restoreDefaultPrompts();
      expect(prompts().list).not.toBe(customList);
      expect(prompts().list).toBe(prompts().select);
      expect(warn).toHaveBeenCalledTimes(2);
    });
  });

  describe('createLogger()', () => {
    let output: ReturnType<typeof createOutput>;
    let log: any;

    beforeEach(() => {
      output = createOutput();
      log = createLogger({ stderr: output.stream });
    });

    it('logs to stdout when it is the only stream given', () => {
      const stdout = createOutput();
      createLogger({ stdout: stdout.stream }).ok('done');
      expect(stdout.text).toBe(`${stripAnsi(logSymbols.success)} done\n`);
    });

    it('logs to the console given', () => {
      const error = exnode.fn();
      const customConsole = { error } as unknown as Console;
      const customLog = createLogger({ console: customConsole });
      expect(customLog.console).toBe(customConsole);
      expect(customLog('%name is %value', { name: 'foo', value: 1 })).toBe(customLog);
      customLog('a list %s', ['foo']);
      customLog('a message', 'another');
      (customLog as any)();
      expect(error.mock.calls).toEqual([['foo is 1'], ['a list %s', ['foo']], ['a message', 'another'], []]);
    });

    it('the methods are chainable', () => {
      log.write('a').writeln('b').ok('c').error('d').info('e');
      expect(output.text).toBe(`ab\n${stripAnsi(logSymbols.success)} c\n${stripAnsi(logSymbols.error)} d\n     info e\n`);
    });

    it('aligns the statuses to the longest one', () => {
      log.identical('a').create('b');
      expect(log.merge).toBe(undefined);
      expect(output.text).toBe('identical a\n   create b\n');
    });

    it('colors a custom status with the color given', () => {
      const chalkLevel = chalk.level;
      chalk.level = 1;
      try {
        createLogger({ stderr: output.stream, colors: { merge: 'magenta' } }).merge('file');
      } finally {
        chalk.level = chalkLevel;
      }
      expect(output.raw).toBe('\u001B[35m    merge\u001B[39m file\n');
    });

    it('adds the loggers given', () => {
      const custom = exnode.fn();
      const customLog = createLogger({ stderr: output.stream, loggers: { custom } });
      expect(customLog.custom).toBe(custom);
      expect(createLogger({ stderr: output.stream }).custom).toBe(undefined);
    });

    it('up and down events change the padding of the statuses', () => {
      log.emit('up');
      try {
        log.info('one');
        log.emit('up');
        try {
          log.info('two');
        } finally {
          log.emit('down');
        }
      } finally {
        log.emit('down');
      }
      log.info('none');
      expect(output.text).toBe('     info   one\n     info     two\n     info none\n');
    });

    it('the padding belongs to each logger', () => {
      const other = createLogger({ stderr: output.stream });
      other.emit('up');
      log.info('mine');
      other.info('theirs');
      expect(output.text).toBe('     info mine\n     info   theirs\n');
    });

    describe('#table()', () => {
      it('aligns the columns of the rows', () => {
        const rows = [
          ['a', 'b'],
          ['ccc', 'd'],
        ];
        expect(log.table(rows)).toBe('a    b\nccc  d');
        expect(log.table({ rows })).toBe('a    b\nccc  d');
      });

      it('is empty without rows', () => {
        expect(log.table([])).toBe('');
        expect(log.table({})).toBe('');
        expect(log.table()).toBe('');
      });
    });

    it('#colored() colors the messages with the color of their status', () => {
      const chalkLevel = chalk.level;
      chalk.level = 1;
      try {
        log.colored([{ color: 'added', message: 'var' }, { message: ' ' }, { color: 'removed', message: 'let' }]);
      } finally {
        chalk.level = chalkLevel;
      }
      expect(output.raw).toBe('\u001B[30m\u001B[42mvar\u001B[49m\u001B[39m \u001B[41mlet\u001B[49m');
    });
  });

  describe('QueuedAdapter', () => {
    it('logs an error of a log that is not an abort', async () => {
      const consoleError = exnode.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const error = new Error('log failure');
        const write = exnode.fn((..._arguments: any[]) => {
          throw 'write failure';
        });
        const log = Object.assign(
          exnode.fn((..._arguments: any[]) => {
            throw error;
          }),
          { write },
        );
        const queuedAdapter = new QueuedAdapter({ adapter: { log, prompt: exnode.fn() } as any });
        expect(queuedAdapter.signal).toBe(undefined);
        expect(queuedAdapter.separator).toBe(undefined);

        expect(queuedAdapter.log('message', 1)).toBe(queuedAdapter.log);
        expect(queuedAdapter.log.write('written')).toBe(queuedAdapter.log);
        await queuedAdapter.onIdle();
        await delay(1);

        expect(log).toHaveBeenCalledWith('message', 1);
        expect(write).toHaveBeenCalledWith('written');
        expect(consoleError.mock.calls).toEqual([[error], ['write failure']]);

        // An adapter without abort only has its queue cleared.
        expect(() => queuedAdapter.close()).not.toThrow();
      } finally {
        consoleError.mockRestore();
      }
    });

    it('creates a TerminalAdapter of the process without options', () => {
      const queuedAdapter = new QueuedAdapter();
      expect(queuedAdapter.actualAdapter).toBeInstanceOf(TerminalAdapter);
      expect((queuedAdapter.actualAdapter as TerminalAdapter).stdout).toBe(process.stdout);
      expect(queuedAdapter.signal).toBe(queuedAdapter.actualAdapter.signal);
    });

    it('#queueLog() runs the task with the actual adapter', async () => {
      await expect(adapter.queueLog(actualAdapter => actualAdapter)).resolves.toBe(adapter.actualAdapter);
    });

    it('child adapters have decreasing priorities, or the one given', () => {
      expect(adapter.delta).toBe(100_000);
      expect(adapter.newAdapter().delta).toBe(99_900);
      expect(adapter.newAdapter().delta).toBe(99_800);
      expect(adapter.newAdapter(5).delta).toBe(500);
      expect(adapter.newAdapter().actualAdapter).toBe(adapter.actualAdapter);
    });

    describe('#progress()', () => {
      let output: ReturnType<typeof createOutput>;

      beforeEach(() => {
        output = createOutput();
        adapter = new QueuedAdapter({ stdout: output.stream });
      });

      it('without a terminal writes the name once and returns the result', async () => {
        const result = await adapter.progress(
          ({ step }) => {
            step('prefix', 'message %s', 'ignored');
            return 'result';
          },
          { name: 'task' },
        );
        expect(result).toBe('result');
        expect(output.text).toBe('- task\n');
      });

      it('writes to stderr when it is the only stream given', async () => {
        const stderr = createOutput();
        const queuedAdapter = new QueuedAdapter({ stderr: stderr.stream });
        await expect(queuedAdapter.progress(() => 'result', { name: 'task' })).resolves.toBe('result');
        expect(stderr.text).toBe('- task\n');
      });

      it('writes nothing without a name', async () => {
        await expect(adapter.progress(async () => 'result')).resolves.toBe('result');
        await expect(adapter.progress(async () => 'again')).resolves.toBe('again');
        expect(output.text).toBe('');
      });

      it('rejects with the error of the callback', async () => {
        const error = new Error('progress failure');
        await expect(
          adapter.progress(
            () => {
              throw error;
            },
            { name: 'task' },
          ),
        ).rejects.toBe(error);
        expect(output.text).toBe('- task\n');
      });

      it('disabled only logs the name when done', async () => {
        const result = await adapter.progress(
          ({ step }) => {
            step('prefix', 'message');
            return 'result';
          },
          { disabled: true, name: 'task' },
        );
        await adapter.onIdle();
        expect(result).toBe('result');
        expect(output.text).toBe(`${stripAnsi(logSymbols.success)} task\n`);
      });

      it('disabled without a name logs nothing', async () => {
        await expect(adapter.progress(() => 'result', { disabled: true })).resolves.toBe('result');
        await adapter.onIdle();
        expect(output.text).toBe('');
      });

      it('disabled does not log the name as done when the callback fails', async () => {
        const error = new Error('progress failure');
        await expect(
          adapter.progress(
            async () => {
              throw error;
            },
            { disabled: true, name: 'task' },
          ),
        ).rejects.toBe(error);
        await adapter.onIdle();
        expect(output.text).toBe('');
      });

      it('does not log the name as done when the callback fails while the queue is running a task', async () => {
        const error = new Error('progress failure');
        await expect(
          adapter.queue(async () =>
            adapter.progress(
              async () => {
                throw error;
              },
              { name: 'task' },
            ),
          ),
        ).rejects.toBe(error);
        await adapter.onIdle();
        expect(output.text).toBe('');
      });

      it('is not shown while the queue is running a task', async () => {
        const result = await adapter.queue(async () => adapter.progress(() => 'result', { name: 'task' }));
        await adapter.onIdle();
        expect(result).toBe('result');
        expect(output.text).toBe(`${stripAnsi(logSymbols.success)} task\n`);
      });

      it('runs the callback when the spinner fails to start', async () => {
        const stream = {
          write: exnode.fn((_chunk: string) => {
            throw new Error('broken stream');
          }),
        };
        const queuedAdapter = new QueuedAdapter({ stdout: stream as any });
        const result = await queuedAdapter.progress(
          ({ step }) => {
            step('prefix', 'message');
            return 'result';
          },
          { name: 'task' },
        );
        expect(result).toBe('result');
        expect(stream.write).toHaveBeenCalledTimes(1);
        expect(stream.write).toHaveBeenCalledWith('- task\n');
      });

      describe('with a terminal', () => {
        const environment = { CI: process.env.CI, TERM: process.env.TERM };
        let stdinIsTTY: PropertyDescriptor | undefined;

        beforeEach(() => {
          // The spinner only spins on an interactive terminal, and discards the input of a terminal while it does.
          delete process.env.CI;
          process.env.TERM = 'xterm';
          stdinIsTTY = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
          Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true, writable: true });

          output = createOutput({ isTTY: true });
          adapter = new QueuedAdapter({ stdout: output.stream });
        });

        afterEach(() => {
          for (const [name, value] of Object.entries(environment)) {
            if (value === undefined) {
              delete process.env[name];
            } else {
              process.env[name] = value;
            }
          }
          if (stdinIsTTY) {
            Object.defineProperty(process.stdin, 'isTTY', stdinIsTTY);
          } else {
            delete (process.stdin as any).isTTY;
          }
        });

        it('spins with the steps and succeeds with the name', async () => {
          const stderrWrite = process.stderr.write;
          const result = await adapter.progress(
            async ({ step }) => {
              expect(output.text).toContain('task');
              step('prefix', 'message %s', 'formatted');
              // The spinner renders the step at its next frame: waited for at most a second, never forever.
              for (let attempt = 0; attempt < 200 && !output.text.includes('task : prefix message formatted'); attempt++) {
                await delay(5);
              }

              expect(output.text).toContain('task : prefix message formatted');
              return 'result';
            },
            { name: 'task' },
          );
          expect(result).toBe('result');
          expect(output.text.endsWith(`${stripAnsi(logSymbols.success)} task\n`)).toBe(true);
          // The spinner is stopped: the streams it wraps while spinning are restored and it renders no more.
          expect(process.stderr.write).toBe(stderrWrite);
          const { raw } = output;
          await delay(200);
          expect(output.raw).toBe(raw);
        });

        it('stops the spinner without succeeding when the callback fails', async () => {
          const stderrWrite = process.stderr.write;
          const error = new Error('progress failure');
          await expect(
            adapter.progress(
              async ({ step }) => {
                step('prefix', 'message');
                // The spinner renders the step at its next frame: waited for at most a second, never forever.
                for (let attempt = 0; attempt < 200 && !output.text.includes('task : prefix message'); attempt++) {
                  await delay(5);
                }

                expect(output.text).toContain('task : prefix message');
                throw error;
              },
              { name: 'task' },
            ),
          ).rejects.toBe(error);
          expect(output.text).toContain('task');
          expect(output.text).not.toContain(stripAnsi(logSymbols.success));
          // The spinner is stopped: the streams it wraps while spinning are restored and it renders no more.
          expect(process.stderr.write).toBe(stderrWrite);
          const { raw } = output;
          await delay(200);
          expect(output.raw).toBe(raw);

          // The step of the failed task is not shown by the next one.
          await expect(adapter.progress(() => 'next', { name: 'next task' })).resolves.toBe('next');
          expect(output.text.slice(stripAnsi(raw).length)).not.toContain('prefix message');
          expect(output.text.endsWith(`${stripAnsi(logSymbols.success)} next task\n`)).toBe(true);
        });

        it('reuses its spinner', async () => {
          await expect(adapter.progress(() => 'first', { name: 'first task' })).resolves.toBe('first');
          await expect(adapter.progress(() => 'second', { name: 'second task' })).resolves.toBe('second');
          expect(output.text).toContain(`${stripAnsi(logSymbols.success)} first task\n`);
          expect(output.text.endsWith(`${stripAnsi(logSymbols.success)} second task\n`)).toBe(true);
        });
      });
    });
  });
});
