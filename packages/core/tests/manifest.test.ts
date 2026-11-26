import { describe, expect, it } from 'vitest';
import { ManifestError, parseManifest } from '../src/index';

describe('parseManifest', () => {
  it('accepts compile_commands paths and inline entries together', () => {
    const manifest = parseManifest({
      profiles: [
        {
          id: 'ascend910b/AIC',
          compile_commands: ['build/aic/compile_commands.json'],
          entries: [{
            directory: '/work/build',
            file: 'src/kernel.cpp',
            arguments: ['bisheng', '-x', 'c++', '-c', 'src/kernel.cpp'],
            unverified: true,
          }],
        },
        {
          id: 'host',
          entries: [{
            directory: '/work',
            file: '/work/host.cpp',
            arguments: ['clang++', '-c', '/work/host.cpp'],
          }],
        },
      ],
    });

    expect(manifest.profiles.map((profile) => profile.id)).toEqual(['ascend910b/AIC', 'host']);
    expect(manifest.profiles[0].compile_commands).toEqual(['build/aic/compile_commands.json']);
    expect(manifest.profiles[0].entries?.[0].unverified).toBe(true);
    expect(manifest.profiles[1].compile_commands).toBeUndefined();
  });

  it('accepts a single compile_commands string', () => {
    const manifest = parseManifest({
      profiles: [{ id: 'p', compile_commands: 'compile_commands.json' }],
    });
    expect(manifest.profiles[0].compile_commands).toEqual(['compile_commands.json']);
  });

  it('rejects duplicate profile ids', () => {
    expect(() => parseManifest({
      profiles: [
        { id: 'p', compile_commands: 'a.json' },
        { id: 'p', compile_commands: 'b.json' },
      ],
    })).toThrow(ManifestError);
  });

  it('rejects a profile with neither source', () => {
    expect(() => parseManifest({ profiles: [{ id: 'p' }] })).toThrow(ManifestError);
  });

  it('rejects an entry without arguments', () => {
    expect(() => parseManifest({
      profiles: [{
        id: 'p',
        entries: [{ directory: '/w', file: '/w/a.cpp', arguments: [] }],
      }],
    })).toThrow(ManifestError);
  });
});
