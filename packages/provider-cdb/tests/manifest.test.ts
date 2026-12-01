import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ManifestError } from '@mp-clangd/core';
import {
  MANIFEST_FILE,
  loadManifestProfileSet,
  manifestFilePath,
} from '../src/index';

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

function writeJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
}

describe('loadManifestProfileSet', () => {
  it('combines compile_commands files and inline entries', () => {
    dir = mkdtempSync(join(tmpdir(), 'mp-clangd-manifest-'));
    writeJson(join(dir, 'build', 'compile_commands.json'), [{
      directory: join(dir, 'build'),
      file: join(dir, 'src', 'host.cpp'),
      arguments: ['clang++', '-c', join(dir, 'src', 'host.cpp')],
    }]);
    const manifest = manifestFilePath(dir);
    writeJson(manifest, {
      profiles: [{
        id: 'ascend910b/AIC',
        compile_commands: 'build/compile_commands.json',
        entries: [{
          directory: '.',
          file: 'src/kernel.cpp',
          arguments: ['bisheng', '-x', 'c++', '-c', 'src/kernel.cpp'],
          unverified: true,
        }],
      }],
    });

    const set = loadManifestProfileSet(manifest);
    expect(set.profiles.map((profile) => profile.id)).toEqual(['ascend910b/AIC']);
    expect(set.profiles[0].entries.map((entry) => entry.file)).toEqual([
      join(dir, 'src', 'host.cpp'),
      join(dir, 'src', 'kernel.cpp'),
    ]);
    expect(set.profiles[0].entries[1].unverified).toBe(true);
  });

  it('resolves relative directories against the manifest directory', () => {
    dir = mkdtempSync(join(tmpdir(), 'mp-clangd-manifest-'));
    const manifest = manifestFilePath(dir);
    writeJson(manifest, {
      profiles: [{
        id: 'p',
        entries: [{ directory: 'work', file: 'a.cpp', arguments: ['clang++', '-c', 'a.cpp'] }],
      }],
    });

    const set = loadManifestProfileSet(manifest);
    expect(set.profiles[0].entries[0].directory).toBe(join(dir, 'work'));
    expect(set.profiles[0].entries[0].file).toBe(join(dir, 'work', 'a.cpp'));
  });

  it('rejects invalid JSON with a manifest error', () => {
    dir = mkdtempSync(join(tmpdir(), 'mp-clangd-manifest-'));
    const manifest = join(dir, MANIFEST_FILE);
    writeFileSync(manifest, '{ not json');
    expect(() => loadManifestProfileSet(manifest)).toThrow(ManifestError);
  });
});
