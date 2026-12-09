import assert from 'node:assert';
import { describe, it } from 'expect-node';
import { ENTRYPOINT_GENERATOR_NAME, namespaceFromPackageName, toNamespace } from '../src/index.ts';
import { YeomanNamespace, hasGenerator, isNamespaceObject, requireNamespace } from '../src/namespace/index.ts';

const fields = [
  'complete',
  'scope',
  'unscoped',
  'packageNamespace',
  'id',
  'instanceId',
  'methods',
  'generatorHint',
  'flags',
  'optional',
  'semver',
  'versionedHint',
] as const;

type NamespaceField = (typeof fields)[number];

const equalsNamespace = function (namespace: YeomanNamespace, expected: Partial<YeomanNamespace & { optional: boolean }>) {
  const ns = namespace as unknown as Record<NamespaceField, unknown>;
  const exp = expected as unknown as Record<NamespaceField, unknown>;
  for (const field of fields) {
    assert.deepStrictEqual(ns[field], exp[field], `Field ${field} differs: ${String(ns[field])} === ${String(exp[field])}`);
  }

  return true;
};

describe('Namespace', () => {
  describe('#isNamespace()', () => {
    it('returns true if a YeomanNamespace is passed', () => {
      assert.ok(isNamespaceObject(requireNamespace('foo-bar')));
    });

    it('returns false for plain objects', () => {
      assert.equal(isNamespaceObject({}), false);
    });

    it('returns false for undefined and null', () => {
      for (const value of [undefined, null]) {
        assert.equal(isNamespaceObject(value), false);
      }
    });

    it('returns false for objects without constructor', () => {
      assert.equal(isNamespaceObject(Object.create(null)), false);
    });

    it('returns false for strings', () => {
      assert.equal(isNamespaceObject('foo-bar'), false);
    });
  });

  describe('ENTRYPOINT_GENERATOR_NAME', () => {
    it('is the app generator', () => {
      assert.equal(ENTRYPOINT_GENERATOR_NAME, 'app');
    });
  });

  describe('#toNamespace()', () => {
    it('returns the same object when a YeomanNamespace is passed', () => {
      const namespace = requireNamespace('foo-bar:app');
      assert.strictEqual(toNamespace(namespace), namespace);
    });

    it('parses a string', () => {
      const parsed = toNamespace('@scope/foo-bar:app');
      assert.ok(isNamespaceObject(parsed));
      assert.equal(parsed.complete, '@scope/foo-bar:app');
    });

    it('throws a TypeError when the value is not a string', () => {
      assert.throws(() => toNamespace(1 as unknown as string), new TypeError('Must be a string'));
    });

    for (const [description, namespace] of [
      ['a scope without package name', '@scope'],
      ['an invalid scope', '@Scope/foo-bar'],
      ['an empty scope', '@/foo-bar'],
      ['an invalid package name', 'Foo-bar'],
      ['an empty generator', 'foo-bar:'],
      ['an invalid generator', 'foo-bar:App'],
      ['an empty sub generator', 'foo-bar:app:'],
      ['an invalid semver', 'foo-bar@1.0.0_beta'],
      ['an invalid instanceId', 'foo-bar#Foo'],
      ['an empty instanceId', 'foo-bar#'],
      ['a semver closed after the instanceId', 'foo-bar@1.0.0#1@'],
      ['an invalid method', 'foo-bar+up-date'],
      ['an empty method in the middle of the list', 'foo-bar+update++done'],
      ['content after a closed semver', 'foo-bar@1.0.0@foo'],
      ['content after the optional flag', 'foo-bar#1?foo'],
      ['a repeated optional flag', 'foo-bar??'],
    ] as const) {
      it(`returns undefined for ${description}`, () => {
        assert.strictEqual(toNamespace(namespace), undefined);
      });
    }
  });

  describe('#namespaceFromPackageName()', () => {
    it('returns the namespace of a generator package', () => {
      const namespace = namespaceFromPackageName('generator-foo-bar');
      assert.equal(namespace.unscoped, 'foo-bar');
      assert.equal(namespace.namespace, 'foo-bar');
      assert.equal(namespace.generatorHint, 'generator-foo-bar');
    });

    it('returns the namespace of a scoped generator package', () => {
      const namespace = namespaceFromPackageName('@scope/generator-foo-bar');
      assert.equal(namespace.scope, '@scope');
      assert.equal(namespace.unscoped, 'foo-bar');
      assert.equal(namespace.namespace, '@scope/foo-bar');
      assert.equal(namespace.generatorHint, '@scope/generator-foo-bar');
    });

    it('removes the generator- prefix only', () => {
      assert.equal(namespaceFromPackageName('generator-generator-foo').unscoped, 'generator-foo');
    });

    it('throws when the package name does not start with generator-', () => {
      assert.throws(() => namespaceFromPackageName('foo-bar'), new Error('foo-bar is not a valid generator package name'));
    });

    it('throws when the scope starts with generator- but the package name does not', () => {
      assert.throws(
        () => namespaceFromPackageName('@generator-scope/foo-bar'),
        new Error('@generator-scope/foo-bar is not a valid generator package name'),
      );
    });

    it('throws when the package name cannot be parsed', () => {
      assert.throws(() => namespaceFromPackageName('Generator-Foo'), new Error('Generator-Foo is not a valid generator package name'));
    });
  });

  describe('#hasGenerator()', () => {
    it('returns true when namespace contains generator', () => {
      assert.equal(hasGenerator(requireNamespace('foo-bar:app')), true);
    });

    it('returns false when namespace does not contain generator', () => {
      assert.equal(hasGenerator(requireNamespace('foo-bar')), false);
    });
  });

  describe('#namespace setter', () => {
    it('throws error if namespace is invalid', () => {
      assert.throws(() => {
        requireNamespace('foo-bar').namespace = '.';
      }, new Error('Error parsing namespace .'));
    });

    it('replaces the scope, the package name and the generator', () => {
      const namespace = requireNamespace('foo-bar');
      namespace.namespace = '@scope/other:app';
      assert.equal(namespace.scope, '@scope');
      assert.equal(namespace.unscoped, 'other');
      assert.equal(namespace.generator, 'app');
      assert.equal(namespace.namespace, '@scope/other:app');
    });

    it('replaces the instanceId and the flags', () => {
      const namespace = requireNamespace('foo-bar:app#1');
      namespace.namespace = 'other:client#2?';
      assert.equal(namespace.instanceId, '2');
      assert.equal(namespace.flags, '?');
      assert.equal(namespace.complete, 'other:client#2?');
    });

    it('returns the namespace that was set', () => {
      const namespace = requireNamespace('@scope/foo-bar:app');
      namespace.namespace = 'other';
      assert.equal(namespace.scope, undefined);
      assert.equal(namespace.unscoped, 'other');
      assert.equal(namespace.generator, undefined);
      assert.equal(namespace.namespace, 'other');

      namespace.namespace = '@scope/foo-bar:app';
      namespace.namespace = 'other:client';
      assert.equal(namespace.namespace, 'other:client');
    });

    it('keeps the instanceId, the semver, the methods and the flags the new namespace does not have', () => {
      const namespace = requireNamespace('@scope/foo-bar:app@^1.0.0@#1+update?');
      namespace.namespace = 'other';
      assert.equal(namespace.namespace, 'other');
      assert.equal(namespace.semver, '^1.0.0');
      assert.equal(namespace.instanceId, '1');
      assert.deepStrictEqual(namespace.methods, ['update']);
      assert.equal(namespace.flags, '?');
      assert.equal(namespace.complete, 'other@^1.0.0@#1+update?');
    });
  });

  describe('#unscopedNamespace', () => {
    it('returns the package name without the scope', () => {
      assert.equal(requireNamespace('@scope/foo-bar').unscopedNamespace, 'foo-bar');
    });

    it('returns the package name and the generator without the scope', () => {
      assert.equal(requireNamespace('@scope/foo-bar:app#1').unscopedNamespace, 'foo-bar:app');
    });
  });

  describe('#toString()', () => {
    it('returns the complete namespace', () => {
      const namespace = requireNamespace('@scope/foo-bar:app@^1.0.0@#1+update?');
      assert.equal(namespace.toString(), '@scope/foo-bar:app@^1.0.0@#1+update?');
      assert.equal(`${namespace}`, namespace.complete);
    });
  });

  describe('#complete', () => {
    it('ignores an empty method list', () => {
      const namespace = requireNamespace('foo-bar:app+update');
      namespace.methods = [];
      assert.equal(namespace.complete, 'foo-bar:app');
    });
  });

  describe('#with()', () => {
    it('returns a new namespace with the new values', () => {
      const namespace = requireNamespace('@scope/foo-bar:app#1');
      const changed = namespace.with({ generator: 'client', instanceId: '2', semver: '^1.0.0' });
      assert.notStrictEqual(changed, namespace);
      assert.ok(isNamespaceObject(changed));
      assert.equal(changed.complete, '@scope/foo-bar:client@^1.0.0@#2');
      assert.equal(namespace.complete, '@scope/foo-bar:app#1');
    });

    it('keeps the values that are not replaced', () => {
      const changed = requireNamespace('@scope/foo-bar:app@^1.0.0@#1?').with({ unscoped: 'other' });
      assert.equal(changed.scope, '@scope');
      assert.equal(changed.generator, 'app');
      assert.equal(changed.semver, '^1.0.0');
      assert.equal(changed.instanceId, '1');
      assert.equal(changed.flags, '?');
      assert.equal((changed as YeomanNamespace & { optional?: boolean }).optional, true);
    });

    it('sets the methods from the method list', () => {
      assert.deepStrictEqual(requireNamespace('foo-bar').with({ method: 'update+done' }).methods, ['update', 'done']);
    });

    it('keeps the methods that are not replaced', () => {
      const namespace = requireNamespace('foo-bar#1+update+done?');
      const changed = namespace.with({});
      assert.deepStrictEqual(changed.methods, ['update', 'done']);
      assert.equal(changed.complete, 'foo-bar#1+update+done?');
      assert.notStrictEqual(changed.methods, namespace.methods);
      assert.equal(namespace.with({ generator: 'app' }).complete, 'foo-bar:app#1+update+done?');
    });

    it('replaces the methods that are kept otherwise', () => {
      assert.deepStrictEqual(requireNamespace('foo-bar+update').with({ method: 'done' }).methods, ['done']);
    });

    it('keeps the original string, unless it is replaced', () => {
      const namespace = requireNamespace('foo-bar+update');
      assert.equal(namespace.with({ generator: 'app' })._original, 'foo-bar+update');
      assert.equal(namespace.with({ complete: 'other' })._original, 'other');
    });

    it('does not set optional for an unknown flag', () => {
      const changed = requireNamespace('foo-bar?').with({ flags: '!' });
      assert.equal(changed.flags, '!');
      assert.equal('optional' in changed, false);
      assert.equal(changed.complete, 'foo-bar!');
    });
  });

  describe('#requireNamespace()', () => {
    it('throws when package name is not allowed and namespace has no generator', () => {
      assert.throws(() => requireNamespace('foo-bar', { allowPackageOnlyNamespace: false }));
    });

    it('returns namespace when package name is not allowed and namespace has generator', () => {
      const parsed = requireNamespace('foo-bar:app', { allowPackageOnlyNamespace: false });
      assert.equal(parsed.generator, 'app');
    });

    it('throws with the namespace in the message when it is invalid', () => {
      assert.throws(() => requireNamespace('foo-bar:'), new Error('Error parsing namespace foo-bar:'));
    });

    it('returns the same object when a YeomanNamespace is passed', () => {
      const namespace = requireNamespace('foo-bar:app');
      assert.strictEqual(requireNamespace(namespace), namespace);
      assert.strictEqual(requireNamespace(namespace, { allowPackageOnlyNamespace: false }), namespace);
    });

    it('throws when a YeomanNamespace without generator is passed and package name is not allowed', () => {
      assert.throws(
        () => requireNamespace(requireNamespace('foo-bar'), { allowPackageOnlyNamespace: false }),
        new Error('Namespace foo-bar does not contain a generator'),
      );
    });

    it('returns namespace', () => {
      const parsed = requireNamespace('foo-bar');
      assert.ok(
        equalsNamespace(parsed, {
          complete: 'foo-bar',
          generatorHint: 'generator-foo-bar',
          versionedHint: 'generator-foo-bar',
          namespace: 'foo-bar',
          unscoped: 'foo-bar',
          id: 'foo-bar',
          packageNamespace: 'foo-bar',
        }),
      );
    });

    it('returns namespace with scope', () => {
      const parsed = requireNamespace('@scope/foo-bar');
      assert.ok(
        equalsNamespace(parsed, {
          complete: '@scope/foo-bar',
          scope: '@scope',
          unscoped: 'foo-bar',
          generatorHint: '@scope/generator-foo-bar',
          versionedHint: '@scope/generator-foo-bar',
          namespace: '@scope/foo-bar',
          id: '@scope/foo-bar',
          packageNamespace: '@scope/foo-bar',
        }),
      );
    });

    it('returns namespace with scope and generator', () => {
      const parsed = requireNamespace('@scope/foo-bar:app');
      assert.ok(
        equalsNamespace(parsed, {
          complete: '@scope/foo-bar:app',
          scope: '@scope',
          unscoped: 'foo-bar',
          generatorHint: '@scope/generator-foo-bar',
          versionedHint: '@scope/generator-foo-bar',
          namespace: '@scope/foo-bar:app',
          id: '@scope/foo-bar:app',
          packageNamespace: '@scope/foo-bar',
          generator: 'app',
        }),
      );
    });

    it('returns namespace with generator', () => {
      const parsed = requireNamespace('foo-bar:app');
      assert.ok(
        equalsNamespace(parsed, {
          complete: 'foo-bar:app',
          unscoped: 'foo-bar',
          generatorHint: 'generator-foo-bar',
          versionedHint: 'generator-foo-bar',
          namespace: 'foo-bar:app',
          id: 'foo-bar:app',
          packageNamespace: 'foo-bar',
          generator: 'app',
        }),
      );
    });

    it('returns namespace with id', () => {
      const parsed = requireNamespace('foo-bar#1');
      assert.ok(
        equalsNamespace(parsed, {
          complete: 'foo-bar#1',
          unscoped: 'foo-bar',
          generatorHint: 'generator-foo-bar',
          versionedHint: 'generator-foo-bar',
          namespace: 'foo-bar',
          id: 'foo-bar#1',
          instanceId: '1',
          packageNamespace: 'foo-bar',
        }),
      );
    });

    it('returns namespace with generator and id', () => {
      const parsed = requireNamespace('foo-bar:app#1');
      assert.ok(
        equalsNamespace(parsed, {
          complete: 'foo-bar:app#1',
          unscoped: 'foo-bar',
          generatorHint: 'generator-foo-bar',
          versionedHint: 'generator-foo-bar',
          namespace: 'foo-bar:app',
          id: 'foo-bar:app#1',
          instanceId: '1',
          packageNamespace: 'foo-bar',
          generator: 'app',
        }),
      );
    });

    it('returns namespace with scope, generator, id and optional', () => {
      const parsed = requireNamespace('@scope/foo-bar:app#1?');
      assert.ok(
        equalsNamespace(parsed, {
          complete: '@scope/foo-bar:app#1?',
          scope: '@scope',
          unscoped: 'foo-bar',
          generatorHint: '@scope/generator-foo-bar',
          versionedHint: '@scope/generator-foo-bar',
          namespace: '@scope/foo-bar:app',
          id: '@scope/foo-bar:app#1',
          instanceId: '1',
          packageNamespace: '@scope/foo-bar',
          generator: 'app',
          flags: '?',
          optional: true,
        }),
      );
    });

    it('throws exception with namespace with scope, generator, id and invalid flags', () => {
      assert.throws(() => requireNamespace('@scope/foo-bar:app#1!$'));
    });

    it('returns namespace with empty semver and optional flag', () => {
      const parsed = requireNamespace('foo-bar@?');
      assert.ok(
        equalsNamespace(parsed, {
          complete: 'foo-bar?',
          generatorHint: 'generator-foo-bar',
          versionedHint: 'generator-foo-bar',
          namespace: 'foo-bar',
          unscoped: 'foo-bar',
          id: 'foo-bar',
          packageNamespace: 'foo-bar',
          semver: '',
          flags: '?',
          optional: true,
        }),
      );
    });

    it('returns namespace with empty method list and optional flag', () => {
      const parsed = requireNamespace('foo-bar+?');
      assert.ok(
        equalsNamespace(parsed, {
          complete: 'foo-bar+?',
          generatorHint: 'generator-foo-bar',
          versionedHint: 'generator-foo-bar',
          namespace: 'foo-bar',
          unscoped: 'foo-bar',
          id: 'foo-bar',
          packageNamespace: 'foo-bar',
          methods: [''],
          flags: '?',
          optional: true,
        }),
      );
    });

    it('returns namespace with semver and optional flag', () => {
      const parsed = requireNamespace('foo-bar@1.0.0?');
      assert.ok(
        equalsNamespace(parsed, {
          complete: 'foo-bar@1.0.0@?',
          generatorHint: 'generator-foo-bar',
          versionedHint: 'generator-foo-bar@"1.0.0"',
          namespace: 'foo-bar',
          unscoped: 'foo-bar',
          id: 'foo-bar',
          packageNamespace: 'foo-bar',
          semver: '1.0.0',
          flags: '?',
          optional: true,
        }),
      );
    });

    it('returns namespace with scope, multiples generator and id', () => {
      const parsed = requireNamespace('@scope/foo-bar:app:client#1');
      assert.ok(
        equalsNamespace(parsed, {
          complete: '@scope/foo-bar:app:client#1',
          scope: '@scope',
          unscoped: 'foo-bar',
          generatorHint: '@scope/generator-foo-bar',
          versionedHint: '@scope/generator-foo-bar',
          namespace: '@scope/foo-bar:app:client',
          id: '@scope/foo-bar:app:client#1',
          instanceId: '1',
          packageNamespace: '@scope/foo-bar',
          generator: 'app:client',
        }),
      );
    });

    it('returns with semver', () => {
      const complete = 'foo-bar@1.0.0-beta+exp.sha.5114f85';
      const parsed = requireNamespace(complete);
      assert.ok(
        equalsNamespace(parsed, {
          complete,
          generatorHint: 'generator-foo-bar',
          versionedHint: 'generator-foo-bar@"1.0.0-beta+exp.sha.5114f85"',
          namespace: 'foo-bar',
          unscoped: 'foo-bar',
          id: 'foo-bar',
          packageNamespace: 'foo-bar',
          semver: '1.0.0-beta+exp.sha.5114f85',
        }),
      );
    });

    it('returns with semver +', () => {
      const complete = 'foo-bar@1.0.0-beta+exp.sha.5114f85';
      const parsed = requireNamespace(complete);
      assert.ok(
        equalsNamespace(parsed, {
          complete,
          generatorHint: 'generator-foo-bar',
          versionedHint: 'generator-foo-bar@"1.0.0-beta+exp.sha.5114f85"',
          namespace: 'foo-bar',
          unscoped: 'foo-bar',
          id: 'foo-bar',
          packageNamespace: 'foo-bar',
          semver: '1.0.0-beta+exp.sha.5114f85',
        }),
      );
    });

    it('returns with semver ^', () => {
      const complete = 'foo-bar@^1.0.4';
      const parsed = requireNamespace(complete);
      assert.ok(
        equalsNamespace(parsed, {
          complete,
          generatorHint: 'generator-foo-bar',
          versionedHint: 'generator-foo-bar@"^1.0.4"',
          namespace: 'foo-bar',
          unscoped: 'foo-bar',
          id: 'foo-bar',
          packageNamespace: 'foo-bar',
          semver: '^1.0.4',
        }),
      );
    });

    it('returns with semver *', () => {
      const complete = 'foo-bar@*';
      const parsed = requireNamespace(complete);
      assert.ok(
        equalsNamespace(parsed, {
          complete,
          generatorHint: 'generator-foo-bar',
          versionedHint: 'generator-foo-bar@"*"',
          namespace: 'foo-bar',
          unscoped: 'foo-bar',
          id: 'foo-bar',
          packageNamespace: 'foo-bar',
          semver: '*',
        }),
      );
    });

    it('semver space', () => {
      const complete = 'foo-bar@1.0.0 - 1.2.0';
      const parsed = requireNamespace(complete);
      assert.ok(
        equalsNamespace(parsed, {
          complete,
          generatorHint: 'generator-foo-bar',
          versionedHint: 'generator-foo-bar@"1.0.0 - 1.2.0"',
          namespace: 'foo-bar',
          unscoped: 'foo-bar',
          id: 'foo-bar',
          packageNamespace: 'foo-bar',
          semver: '1.0.0 - 1.2.0',
        }),
      );
    });

    it('returns with semver <=>', () => {
      const complete = 'foo-bar@>=1.2.3 <2.0.0';
      const parsed = requireNamespace(complete);
      assert.ok(
        equalsNamespace(parsed, {
          complete,
          generatorHint: 'generator-foo-bar',
          versionedHint: 'generator-foo-bar@">=1.2.3 <2.0.0"',
          namespace: 'foo-bar',
          unscoped: 'foo-bar',
          id: 'foo-bar',
          packageNamespace: 'foo-bar',
          semver: '>=1.2.3 <2.0.0',
        }),
      );
    });

    it('returns with semver and instanceId', () => {
      const complete = 'foo-bar@>=1.2.3 <2.0.0@#1';
      const parsed = requireNamespace(complete);
      assert.ok(
        equalsNamespace(parsed, {
          complete,
          generatorHint: 'generator-foo-bar',
          versionedHint: 'generator-foo-bar@">=1.2.3 <2.0.0"',
          namespace: 'foo-bar',
          unscoped: 'foo-bar',
          id: 'foo-bar#1',
          instanceId: '1',
          packageNamespace: 'foo-bar',
          semver: '>=1.2.3 <2.0.0',
        }),
      );
    });

    it('returns method update', () => {
      const parsed = requireNamespace('foo-bar+update');
      assert.ok(
        equalsNamespace(parsed, {
          complete: 'foo-bar+update',
          generatorHint: 'generator-foo-bar',
          versionedHint: 'generator-foo-bar',
          namespace: 'foo-bar',
          unscoped: 'foo-bar',
          id: 'foo-bar',
          packageNamespace: 'foo-bar',
          methods: ['update'],
        }),
      );
    });

    it('returns method update and done', () => {
      const parsed = requireNamespace('foo-bar+update+done');
      assert.ok(
        equalsNamespace(parsed, {
          complete: 'foo-bar+update+done',
          generatorHint: 'generator-foo-bar',
          versionedHint: 'generator-foo-bar',
          namespace: 'foo-bar',
          unscoped: 'foo-bar',
          id: 'foo-bar',
          packageNamespace: 'foo-bar',
          methods: ['update', 'done'],
        }),
      );
    });

    it('accepts upper case methods', () => {
      const parsed = requireNamespace('foo-bar+UPDATE+done');
      assert.ok(
        equalsNamespace(parsed, {
          complete: 'foo-bar+UPDATE+done',
          generatorHint: 'generator-foo-bar',
          versionedHint: 'generator-foo-bar',
          namespace: 'foo-bar',
          unscoped: 'foo-bar',
          id: 'foo-bar',
          packageNamespace: 'foo-bar',
          methods: ['UPDATE', 'done'],
        }),
      );
    });

    it('accepts a trailing + in the method list', () => {
      const parsed = requireNamespace('foo-bar+update+');
      assert.ok(
        equalsNamespace(parsed, {
          complete: 'foo-bar+update+',
          generatorHint: 'generator-foo-bar',
          versionedHint: 'generator-foo-bar',
          namespace: 'foo-bar',
          unscoped: 'foo-bar',
          id: 'foo-bar',
          packageNamespace: 'foo-bar',
          methods: ['update', ''],
        }),
      );
    });

    it('returns semver, instanceId, methods and optional flag', () => {
      const parsed = requireNamespace('foo-bar@^1.0.0@#1+update?');
      assert.ok(
        equalsNamespace(parsed, {
          complete: 'foo-bar@^1.0.0@#1+update?',
          generatorHint: 'generator-foo-bar',
          versionedHint: 'generator-foo-bar@"^1.0.0"',
          namespace: 'foo-bar',
          unscoped: 'foo-bar',
          id: 'foo-bar#1',
          instanceId: '1',
          packageNamespace: 'foo-bar',
          semver: '^1.0.0',
          methods: ['update'],
          flags: '?',
          optional: true,
        }),
      );
    });

    it('returns instanceId with methods update and done', () => {
      const parsed = requireNamespace('foo-bar#foo+update+done');
      assert.ok(
        equalsNamespace(parsed, {
          complete: 'foo-bar#foo+update+done',
          generatorHint: 'generator-foo-bar',
          versionedHint: 'generator-foo-bar',
          namespace: 'foo-bar',
          unscoped: 'foo-bar',
          id: 'foo-bar#foo',
          instanceId: 'foo',
          packageNamespace: 'foo-bar',
          methods: ['update', 'done'],
        }),
      );
    });

    it('returns instanceId *', () => {
      const parsed = requireNamespace('foo-bar#*');
      assert.ok(
        equalsNamespace(parsed, {
          complete: 'foo-bar#*',
          generatorHint: 'generator-foo-bar',
          versionedHint: 'generator-foo-bar',
          namespace: 'foo-bar',
          unscoped: 'foo-bar',
          id: 'foo-bar#*',
          instanceId: '*',
          packageNamespace: 'foo-bar',
        }),
      );
    });
  });
});
