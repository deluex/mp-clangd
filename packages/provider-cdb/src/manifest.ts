import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { ManifestError, parseManifest, parseProfileSet } from '@mp-clangd/core';
import type { CompileEntry, ProfileSet } from '@mp-clangd/core';
import { parseCdbFile } from './parse-cdb.js';

export const MANIFEST_FILE = 'mp-clangd.manifest.json';

export function manifestFilePath(workspaceDir: string): string {
  return resolve(workspaceDir, MANIFEST_FILE);
}

/**
 * Read an external manifest and resolve it into a ProfileSet.
 * compile_commands paths are resolved against the manifest's directory;
 * relative inline directories/files are resolved the same way.
 */
export function loadManifestProfileSet(manifestPath: string): ProfileSet {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ManifestError(`failed to read manifest ${manifestPath}: ${detail}`);
  }

  const manifest = parseManifest(raw);
  const baseDir = dirname(manifestPath);
  const profiles = manifest.profiles.map((profile) => {
    const entries: CompileEntry[] = [];

    for (const cdbPath of profile.compile_commands ?? []) {
      const absolute = isAbsolute(cdbPath) ? cdbPath : resolve(baseDir, cdbPath);
      entries.push(...parseCdbFile(absolute));
    }

    for (const entry of profile.entries ?? []) {
      const directory = isAbsolute(entry.directory)
        ? entry.directory
        : resolve(baseDir, entry.directory);
      entries.push({
        ...entry,
        directory,
        file: resolve(directory, entry.file),
      });
    }

    return { id: profile.id, entries };
  });

  return parseProfileSet({ profiles });
}
