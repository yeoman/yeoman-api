import assert from 'node:assert';
import { describe, expect, it } from 'vitest';
import { TestAdapter } from '../src/testing/test-adapter.js';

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
      await expect(adapter.prompt([{ name: 'respuesta', message: 'foo', type: 'input' }])).rejects.toThrowError(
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
});
