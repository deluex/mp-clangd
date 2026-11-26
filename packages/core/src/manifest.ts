import type { CompileEntry } from './types.js';

/**
 * Input manifest produced by external tools and consumed by the extension.
 * A profile can point at standard compile_commands.json files, carry inline
 * entries, or both. Inline entries use the same shape as ProfileSet entries.
 */
export interface ManifestProfile {
  id: string;
  compile_commands?: string | string[];
  entries?: CompileEntry[];
}

export interface Manifest {
  profiles: ManifestProfile[];
}

export class ManifestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ManifestError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseEntry(value: unknown, path: string): CompileEntry {
  if (!isRecord(value)) {
    throw new ManifestError(`${path} must be an object`);
  }
  const directory = value.directory;
  const file = value.file;
  const args = value.arguments;
  const unverified = value.unverified;

  if (typeof directory !== 'string' || directory.length === 0) {
    throw new ManifestError(`${path}.directory must be a non-empty string`);
  }
  if (typeof file !== 'string' || file.length === 0) {
    throw new ManifestError(`${path}.file must be a non-empty string`);
  }
  if (!Array.isArray(args) || args.length === 0 || !args.every((arg) => typeof arg === 'string')) {
    throw new ManifestError(`${path}.arguments must be a non-empty string array`);
  }
  if (unverified !== undefined && typeof unverified !== 'boolean') {
    throw new ManifestError(`${path}.unverified must be a boolean when present`);
  }

  return {
    directory,
    file,
    arguments: [...args],
    ...(unverified === true ? { unverified: true } : {}),
  };
}

export function parseManifest(value: unknown): Manifest {
  if (!isRecord(value) || !Array.isArray(value.profiles)) {
    throw new ManifestError('manifest must be an object with a profiles array');
  }

  const ids = new Set<string>();
  const profiles = value.profiles.map((raw, index) => {
    const path = `profiles[${index}]`;
    if (!isRecord(raw)) {
      throw new ManifestError(`${path} must be an object`);
    }
    if (typeof raw.id !== 'string' || raw.id.length === 0) {
      throw new ManifestError(`${path}.id must be a non-empty string`);
    }
    if (ids.has(raw.id)) {
      throw new ManifestError(`duplicate profile id "${raw.id}"`);
    }
    ids.add(raw.id);

    let compileCommands: string[] | undefined;
    if (raw.compile_commands !== undefined) {
      const list = typeof raw.compile_commands === 'string'
        ? [raw.compile_commands]
        : raw.compile_commands;
      if (
        !Array.isArray(list)
        || list.length === 0
        || !list.every((item) => typeof item === 'string' && item.length > 0)
      ) {
        throw new ManifestError(`${path}.compile_commands must be a non-empty string or string array`);
      }
      compileCommands = [...list];
    }

    let entries: CompileEntry[] | undefined;
    if (raw.entries !== undefined) {
      if (!Array.isArray(raw.entries)) {
        throw new ManifestError(`${path}.entries must be an array`);
      }
      entries = raw.entries.map((entry, entryIndex) => (
        parseEntry(entry, `${path}.entries[${entryIndex}]`)
      ));
    }

    if (compileCommands === undefined && entries === undefined) {
      throw new ManifestError(`${path} must define compile_commands or entries`);
    }

    return {
      id: raw.id,
      ...(compileCommands === undefined ? {} : { compile_commands: compileCommands }),
      ...(entries === undefined ? {} : { entries }),
    };
  });

  return { profiles };
}
