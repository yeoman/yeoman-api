import assert from 'node:assert';
import { Readable, Writable } from 'node:stream';
import { afterEach, beforeEach, describe, exnode, expect, it } from 'expect-node';
import { createLogger } from '../src/log.ts';
import { TestAdapter, defineConfig, getConfig } from '../src/testing/test-adapter.ts';

// The adapter does not support Node.js 20, which the other workspaces are tested on.
const unsupportedNode = Number(process.versions.node.split('.')[0]) < 22;

describe.skipIf(unsupportedNode)('TestAdapter', () => {
  describe('#prompt()', () => {
    it('allows pre-filled answers', async () => {
      const adapter = new TestAdapter();
      return adapter
        .prompt(
          [
            {
              name: 'respuesta',
              message: 'foo',
              type: 'input',
              default: 'bar',
            },
          ],
          {
            respuesta: 'foo',
          },
        )
        .then(answers => {
          assert.equal(answers.respuesta, 'foo');
        });
    });
    it('handles mockedAnswers', async () => {
      const adapter = new TestAdapter({
        mockedAnswers: {
          respuesta: 'foo',
        },
      });
      const answers = await adapter.prompt([
        {
          name: 'respuesta',
          message: 'foo',
          type: 'input',
          default: 'bar',
        },
      ]);
      assert.equal(answers.respuesta, 'foo');
    });
    it('handles default value', async () => {
      const adapter = new TestAdapter();
      const answers = await adapter.prompt([
        {
          name: 'respuesta',
          message: 'foo',
          type: 'input',
          default: 'bar',
        },
      ]);
      assert.equal(answers.respuesta, 'bar');
    });
    it('optionally throws on missing answer', async () => {
      const adapter = new TestAdapter({ throwOnMissingAnswer: true });
      await expect(adapter.prompt([{ name: 'respuesta', message: 'foo', type: 'input' }])).rejects.toThrow(
        'yeoman-test: question respuesta was asked but answer was not provided',
      );
    });
    it('should default to true for confirm prompt', async () => {
      const adapter = new TestAdapter();
      await expect(adapter.prompt([{ name: 'respuesta', message: 'foo', type: 'confirm' }])).resolves.toMatchObject({
        respuesta: true,
      });
    });
    it('list prompt should accept null answer', async () => {
      const adapter = new TestAdapter({ mockedAnswers: { respuesta: null } });
      await expect(adapter.prompt([{ name: 'respuesta', message: 'foo', type: 'select' }])).resolves.toMatchObject({
        respuesta: null,
      });
    });
    it('addAnswers adds answers to mockedAnswers', async () => {
      const adapter = new TestAdapter();

      adapter.addAnswers({ respuesta: 'foo' });

      await expect(adapter.prompt([{ name: 'respuesta', message: 'foo', type: 'select' }])).resolves.toMatchObject({ respuesta: 'foo' });
      expect(adapter.mockedAnswers).toMatchObject(expect.objectContaining({ respuesta: 'foo' }));
    });
    it('addAnswers supports getters', async () => {
      const adapter = new TestAdapter();

      adapter.addAnswers({
        _orderedRespuestas: ['foo', 'bar'],
        get respuesta() {
          return this._orderedRespuestas.shift();
        },
      });

      await expect(adapter.prompt([{ name: 'respuesta', message: 'foo', type: 'select' }])).resolves.toMatchObject({ respuesta: 'foo' });
      await expect(adapter.prompt([{ name: 'respuesta', message: 'foo', type: 'select' }])).resolves.toMatchObject({ respuesta: 'bar' });
      await expect(adapter.prompt([{ name: 'respuesta', message: 'foo', type: 'select' }])).resolves.toMatchObject({
        respuesta: undefined,
      });
    });
    it('adds the question to history', async () => {
      const adapter = new TestAdapter();
      adapter.addAnswers({ respuesta: 'foo' });

      const question = { name: 'respuesta', message: 'foo', type: 'select' } as const;
      await adapter.prompt(question);

      expect(adapter.calls).toMatchObject([{ question, answer: 'foo' }]);
    });
  });
  describe('#queue()', () => {
    it('should execute the callback', async () => {
      const adapter = new TestAdapter();
      await expect(adapter.queue(() => 2)).resolves.toBe(2);
    });
  });
  describe('#progress()', () => {
    it('should execute the callback', async () => {
      const adapter = new TestAdapter();
      await expect(
        adapter.progress(({ step }) => {
          step('prefix', 'msg');
          return 2;
        }),
      ).resolves.toBe(2);
    });
  });

  describe('signal', () => {
    it('aborts the TestAdapter when a signal given aborts, with its reason', () => {
      const controller = new AbortController();
      const adapter = new TestAdapter({ signal: controller.signal });
      controller.abort('cancelled');
      expect(adapter.signal.aborted).toBe(true);
      expect(adapter.signal.reason).toBe('cancelled');
      expect(new TestAdapter({ signal: AbortSignal.abort('cancelled') }).signal.aborted).toBe(true);
    });

    describe('TestAdapter#prompt()', () => {
      it('if prompt fails it should abort the adapter', async () => {
        const adapter = new TestAdapter();
        try {
          await adapter.prompt(
            { name: 'respuesta', message: 'foo', type: 'select' },
            {
              get respuesta() {
                throw new Error('error in answer getter');
              },
            },
          );
        } catch {
          expect(adapter.signal.aborted).toBe(true);
          return;
        }
        throw new Error('Error was expected but not thrown');
      });
    });
    describe('TestAdapter#close()', () => {
      it('should abort the adapter without uncaught errors', async () => {
        const adapter = new TestAdapter();
        adapter.close();
        await new Promise(resolve => setTimeout(resolve, 10));
        expect(adapter.signal.aborted).toBe(true);
      });
    });
  });

  describe('answers', () => {
    let warn: ReturnType<typeof exnode.spyOn>;

    beforeEach(() => {
      warn = exnode.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
      warn.mockRestore();
    });

    it('warns about a missing answer', async () => {
      const adapter = new TestAdapter();
      await expect(adapter.prompt([{ name: 'respuesta', message: 'foo', type: 'input' }])).resolves.toEqual({ respuesta: undefined });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith('yeoman-test: question respuesta was asked but answer was not provided');
    });

    it('does not warn when there is an answer or a default', async () => {
      const adapter = new TestAdapter({ mockedAnswers: { answered: 'foo' } });
      await adapter.prompt([
        { name: 'answered', message: 'foo', type: 'input' },
        { name: 'defaulted', message: 'foo', type: 'input', default: 'bar' },
      ]);
      expect(warn).not.toHaveBeenCalled();
    });

    it('keeps a false answer of a confirm prompt', async () => {
      const adapter = new TestAdapter({ mockedAnswers: { respuesta: false } });
      await expect(adapter.prompt([{ name: 'respuesta', message: 'foo', type: 'confirm', default: true }])).resolves.toEqual({
        respuesta: false,
      });
      expect(warn).not.toHaveBeenCalled();
    });

    it('keeps a true answer of a confirm prompt', async () => {
      const adapter = new TestAdapter({ mockedAnswers: { respuesta: true } });
      await expect(adapter.prompt([{ name: 'respuesta', message: 'foo', type: 'confirm', default: false }])).resolves.toEqual({
        respuesta: true,
      });
    });

    it('replaces a falsy answer with the default, but for the list prompts', async () => {
      const adapter = new TestAdapter({ mockedAnswers: { input: '', number: 0, list: '', select: 0 } });
      const answers = await adapter.prompt([
        { name: 'input', message: 'foo', type: 'input', default: 'bar' },
        { name: 'number', message: 'foo', type: 'number', default: 1 },
        { name: 'list', message: 'foo', type: 'list', default: 'bar' },
        { name: 'select', message: 'foo', type: 'select', default: 1 },
      ] as any);
      expect(answers).toEqual({ input: 'bar', number: 1, list: '', select: 0 });
    });

    it('answers a question asked to the prompt itself, without a name', async () => {
      const adapter = new TestAdapter();
      const input = adapter.promptModule.prompts.input as any;
      const context = { input: Readable.from([]), output: new Writable({ write: (_chunk, _encoding, callback) => callback() }) };
      await expect(input({ message: 'foo', type: 'input' }, context)).resolves.toBe(undefined);
      expect(warn).toHaveBeenCalledWith('yeoman-test: question  was asked but answer was not provided');
      expect(adapter.calls).toEqual([{ question: { message: 'foo', type: 'input' }, answer: undefined }]);
    });
  });

  describe('callback', () => {
    it('gives the answer of each question', async () => {
      const callback = exnode.fn((answer: any, _context: any) => `${answer} from callback`);
      const adapter = new TestAdapter({ callback, mockedAnswers: { respuesta: 'foo' } });
      const question = { name: 'respuesta', message: 'foo', type: 'input' } as const;

      await expect(adapter.prompt([question])).resolves.toEqual({ respuesta: 'foo from callback' });
      expect(callback).toHaveBeenCalledTimes(1);
      expect(callback).toHaveBeenCalledWith('foo', { question: expect.objectContaining(question), answers: { respuesta: 'foo' } });
      expect(adapter.calls).toMatchObject([{ question, answer: 'foo' }]);
    });
  });

  describe('#registerDummyPrompt()', () => {
    it('registers a prompt with its own options', async () => {
      const adapter = new TestAdapter({ mockedAnswers: { respuesta: 'foo' } });
      expect(
        adapter.registerDummyPrompt('custom', {
          mockedAnswers: { respuesta: 'custom answer' },
          callback: answer => `${answer} from custom callback`,
        }),
      ).toBe(adapter.promptModule);

      await expect(
        adapter.prompt([
          { name: 'respuesta', message: 'foo', type: 'custom' },
          { name: 'other', message: 'foo', type: 'input', default: 'bar' },
        ] as any),
      ).resolves.toEqual({ respuesta: 'custom answer from custom callback', other: 'bar' });
    });

    it('is used by the prompt module to register every prompt', async () => {
      const adapter = new TestAdapter({ mockedAnswers: { respuesta: 'foo' } });
      const actualPrompt = exnode.fn();
      adapter.promptModule.registerPrompt('custom', actualPrompt as any);

      await expect(adapter.prompt([{ name: 'respuesta', message: 'foo', type: 'custom' }] as any)).resolves.toEqual({ respuesta: 'foo' });
      expect(actualPrompt).not.toHaveBeenCalled();
    });
  });

  describe('spies', () => {
    it('by default the log methods do nothing and are chainable', () => {
      const adapter = new TestAdapter();
      for (const method of ['write', 'writeln', 'ok', 'error', 'skip', 'force', 'create', 'invoke', 'conflict', 'identical', 'info']) {
        expect((adapter.log as any)[method]('foo')).toBe(adapter.log);
      }
      expect((adapter.log as any)('foo')).toBe(undefined);
      expect(adapter.diff('foo')).toBe(undefined);
      expect(typeof adapter.log.on).toBe('function');
    });

    it('are created by the spyFactory given, for the methods of the log given', () => {
      const spyFactory = ({ returns }: { returns?: any }) => exnode.fn((..._arguments: any[]) => returns);
      const adapter = new TestAdapter({ spyFactory, log: createLogger({ loggers: { custom() {} } }) });

      expect((adapter.log as any).custom('foo')).toBe(adapter.log);
      expect((adapter.log as any).custom).toHaveBeenCalledWith('foo');
      adapter.log.ok('done');
      expect(adapter.log.ok).toHaveBeenCalledWith('done');
      adapter.log('message');
      expect(adapter.log).toHaveBeenCalledWith('message');
      adapter.diff('a', 'b');
      expect(adapter.diff).toHaveBeenCalledWith('a', 'b');
    });
  });

  describe('defineConfig()', () => {
    afterEach(() => {
      defineConfig({ log: undefined, spyFactory: undefined, throwOnMissingAnswer: undefined });
    });

    it('sets the defaults of the adapters created after it', () => {
      const spyFactory = ({ returns }: { returns?: any }) => exnode.fn((..._arguments: any[]) => returns);
      const log = { custom() {} };

      expect(defineConfig({ spyFactory, log })).toEqual({ spyFactory, log });
      expect(getConfig()).toEqual({ spyFactory, log });
      // The configuration given is a copy.
      expect(getConfig()).not.toBe(getConfig());

      const adapter = new TestAdapter();
      expect((adapter.log as any).custom('foo')).toBe(adapter.log);
      expect((adapter.log as any).custom).toHaveBeenCalledWith('foo');
      expect((adapter.log as any).ok).toBe(undefined);

      // The options of an adapter replace the defaults.
      const withOptions = new TestAdapter({ spyFactory: () => () => 'own spy', log: { own() {} } });
      expect((withOptions.log as any).own()).toBe('own spy');
      expect((withOptions.log as any).custom).toBe(undefined);
    });

    it('sets the default of throwOnMissingAnswer', async () => {
      const warn = exnode.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        defineConfig({ throwOnMissingAnswer: true });

        await expect(new TestAdapter().prompt([{ name: 'respuesta', message: 'foo', type: 'input' }])).rejects.toThrow(
          'yeoman-test: question respuesta was asked but answer was not provided',
        );

        // The option of an adapter replaces the default.
        const withOption = new TestAdapter({ throwOnMissingAnswer: false });
        await expect(withOption.prompt([{ name: 'respuesta', message: 'foo', type: 'input' }])).resolves.toEqual({
          respuesta: undefined,
        });
      } finally {
        warn.mockRestore();
      }
    });
  });
});
