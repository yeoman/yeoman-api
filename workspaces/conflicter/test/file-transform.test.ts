import { Buffer } from 'node:buffer';
import { Readable, Writable } from 'node:stream';
import { pipeline as streamPipeline } from 'node:stream/promises';
import { setTimeout } from 'node:timers/promises';
import { describe, expect, it } from 'expect-node';
import { passthrough, pipeline } from '@yeoman/transform';
import {
  type FileFunction,
  type FileTransformOptions,
  createFileTransform,
  createParallelFileTransform,
  getFileStatePass,
  getFileStatePasses,
} from '../src/file-transform.ts';
import { TestAdapter } from '@yeoman/adapter/testing';
import { Conflicter } from '../src/conflicter.ts';
import { type CommitFile, markCommitted } from '../src/state.ts';

const file = (name: string, contents = name, state: CommitFile['state'] = 'modified'): CommitFile =>
  ({ path: `/${name}`, contents: Buffer.from(contents), state }) as CommitFile;

type Create = (name: string, fileFunction: FileFunction, options?: FileTransformOptions) => ReturnType<typeof createFileTransform>;

/** Run the files through a transform, giving the files it forwards, in their order. */
const run = async (transform: ReturnType<typeof createFileTransform>, files: CommitFile[]): Promise<CommitFile[]> => {
  const forwarded: CommitFile[] = [];
  // The transforms are streams, typed as the functions mem-fs also takes.
  await pipeline([
    Readable.from(files),
    transform,
    passthrough((forwardedFile: CommitFile) => {
      forwarded.push(forwardedFile);
    }),
  ] as any[]);
  return forwarded;
};

/** A function taking longer for the first files, counting the calls running at once. */
const slowFunction = () => {
  const calls = { running: 0, most: 0 };
  const fileFunction = async (passed: CommitFile) => {
    calls.running++;
    calls.most = Math.max(calls.most, calls.running);
    await setTimeout(passed.path === '/a' ? 30 : 1);
    calls.running--;
  };

  return { calls, fileFunction };
};

const transforms: Array<[string, Create]> = [
  ['createFileTransform()', createFileTransform],
  ['createParallelFileTransform()', createParallelFileTransform],
];

describe('file transforms', () => {
  for (const [title, create] of transforms) {
    describe(title, () => {
      it('calls the function on the modified files and forwards every file', async () => {
        const unchanged = file('c');
        delete unchanged.state;
        const files = [file('a'), file('b', 'b', 'deleted'), unchanged];
        const called: string[] = [];

        const forwarded = await run(
          create('test', passed => {
            called.push(passed.path);
          }),
          files,
        );

        expect(called).toEqual(['/a']);
        expect(new Set(forwarded)).toEqual(new Set(files));
      });

      it('calls the function on the modified files of the filter', async () => {
        const called: string[] = [];

        await run(
          create(
            'test',
            passed => {
              called.push(passed.path);
            },
            { filter: passed => passed.path !== '/a' },
          ),
          [file('a'), file('b'), file('c', 'c', 'deleted')],
        );

        expect(called).toEqual(['/b']);
      });

      it('calls the function on every file of the filter with modifiedOnly false', async () => {
        const called: string[] = [];
        const unmodified = file('c');
        delete unmodified.state;

        await run(
          create(
            'test',
            passed => {
              called.push(passed.path);
            },
            { modifiedOnly: false, filter: passed => passed.path !== '/a' },
          ),
          [file('a'), file('b', 'b', 'deleted'), unmodified],
        );

        expect(new Set(called)).toEqual(new Set(['/b', '/c']));
      });

      it('records nothing by default', async () => {
        const [passed] = await run(
          create('test', changed => {
            changed.contents = Buffer.from('changed');
          }),
          [file('a')],
        );

        expect(passed.conflicterState).toBeUndefined();
      });

      it('records the pass under its name, and whether it changed the contents', async () => {
        const [changed, unchanged] = await run(
          create(
            'prettier',
            passed => {
              passed.contents = passed.path === '/a' ? Buffer.from('changed') : Buffer.from(passed.contents!);
            },
            { record: true },
          ),
          [file('a'), file('b')],
        );

        expect(getFileStatePass(changed, 'prettier')).toEqual({ name: 'prettier', changed: true });
        expect(getFileStatePass(unchanged, 'prettier')).toEqual({ name: 'prettier', changed: false });
      });

      it('records the contents the file had before the pass', async () => {
        const original = file('a', 'original');
        const before = original.contents;

        const [passed] = await run(
          create(
            'eslint',
            changed => {
              changed.contents = Buffer.from('changed');
            },
            { record: { contents: true } },
          ),
          [original],
        );

        expect(getFileStatePass(passed, 'eslint')).toEqual({ name: 'eslint', changed: true, contents: before });
        markCommitted(passed);
        expect(passed.conflicterHistory).toEqual([
          { passes: [{ name: 'eslint', changed: true, contents: before }], state: 'modified', committed: true, contents: passed.contents },
        ]);
      });

      it('records no contents for a pass that changed none, nor a file out of the filter', async () => {
        const [unchanged, filtered] = await run(
          create('eslint', () => {}, { record: { contents: true } }),
          [file('a'), file('b', 'b', 'deleted')],
        );

        expect(getFileStatePass(unchanged, 'eslint')).toEqual({ name: 'eslint', changed: false });
        expect(getFileStatePass(filtered, 'eslint')).toBeUndefined();
      });

      it('holds back a file the function returns false for, forwarded by the flush', async () => {
        const held: CommitFile[] = [];

        const forwarded = await run(
          create(
            'test',
            passed => {
              if (passed.path === '/a') {
                held.push(passed);
                return false;
              }

              return true;
            },
            {
              flush(push) {
                for (const heldFile of held) {
                  push(heldFile);
                }
              },
            },
          ),
          [file('a'), file('b')],
        );

        expect(forwarded.map(passed => passed.path)).toEqual(['/b', '/a']);
      });

      it('fails with the error of the function', async () => {
        await expect(
          run(
            create('test', () => {
              throw new Error('function failed');
            }),
            [file('a')],
          ),
        ).rejects.toThrow('function failed');
      });

      it('fails with the error of the flush', async () => {
        await expect(
          run(
            create('test', () => {}, {
              flush() {
                throw new Error('flush failed');
              },
            }),
            [file('a')],
          ),
        ).rejects.toThrow('flush failed');
      });
    });
  }

  it('takes how to record from the options of a conflicter', async () => {
    const changeContents = (changed: CommitFile) => {
      changed.contents = Buffer.from('changed');
    };
    const original = file('a', 'original');
    const before = original.contents;
    const conflicter = new Conflicter(new TestAdapter(), { record: { contents: true } });

    const [recorded] = await run(createParallelFileTransform('formatter', changeContents, conflicter.getTransformOptions()), [original]);
    const [unrecorded] = await run(
      createFileTransform('formatter', changeContents, new Conflicter(new TestAdapter()).getTransformOptions()),
      [file('b')],
    );

    expect(getFileStatePass(recorded, 'formatter')).toEqual({ name: 'formatter', changed: true, contents: before });
    expect(getFileStatePass(unrecorded, 'formatter')).toBeUndefined();
  });

  it('gives Node streams, piped without a cast', async () => {
    const forwarded: CommitFile[] = [];
    const collect = new Writable({
      objectMode: true,
      write(chunk: CommitFile, _encoding, callback) {
        forwarded.push(chunk);
        callback();
      },
    });

    await streamPipeline(
      Readable.from([file('a')]),
      createParallelFileTransform('parallel', () => {}),
      createFileTransform('serial', () => {}),
      collect,
    );

    expect(forwarded.map(passed => passed.path)).toEqual(['/a']);
  });

  it('records the passes of the transforms in the order they ran, a transform run again included', async () => {
    const append = (text: string) => (changed: CommitFile) => {
      changed.contents = Buffer.from(`${changed.contents!.toString()}${text}`);
    };
    const original = file('a', 'a');

    await run(createFileTransform('first', append('1'), { record: { contents: true } }), [original]);
    await run(
      createParallelFileTransform('second', () => {}, { record: true }),
      [original],
    );
    await run(createFileTransform('first', append('2'), { record: { contents: true } }), [original]);

    expect(getFileStatePasses(original)).toEqual([
      { name: 'first', changed: true, contents: Buffer.from('a') },
      { name: 'second', changed: false },
      { name: 'first', changed: true, contents: Buffer.from('a1') },
    ]);
    expect(getFileStatePass(original, 'first')).toEqual({ name: 'first', changed: true, contents: Buffer.from('a1') });
    expect(getFileStatePasses(file('b'))).toEqual([]);
  });

  it('createFileTransform() calls the function on one file at a time, forwarding them in order', async () => {
    const { calls, fileFunction } = slowFunction();

    const forwarded = await run(createFileTransform('test', fileFunction), [file('a'), file('b'), file('c')]);

    expect(calls.most).toBe(1);
    expect(forwarded.map(passed => passed.path)).toEqual(['/a', '/b', '/c']);
  });

  it('createParallelFileTransform() calls the function on several files at once', async () => {
    const { calls, fileFunction } = slowFunction();

    const forwarded = await run(createParallelFileTransform('test', fileFunction), [file('a'), file('b'), file('c')]);

    expect(calls.most).toBeGreaterThan(1);
    expect(new Set(forwarded.map(passed => passed.path))).toEqual(new Set(['/a', '/b', '/c']));
  });
});
