import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as vscode from 'vscode';
import { StateStore, entryKey } from '@mp-clangd/core';
import { activate, deactivate } from '../src/extension';
import { commands, stub, textEditor } from './stub-vscode';

interface TestContext {
  subscriptions: Array<{ dispose(): void }>;
}

let dir: string | undefined;
let context: TestContext | undefined;

function workspaceDir(): string {
  if (dir === undefined) {
    throw new Error('workspace is not initialized');
  }
  return dir;
}

function writeClangdSettings(): void {
  mkdirSync(join(workspaceDir(), '.vscode'), { recursive: true });
  writeFileSync(
    join(workspaceDir(), '.vscode', 'settings.json'),
    JSON.stringify({ 'clangd.arguments': ['--compile-commands-dir=.mp-clangd'] }),
  );
}

function makeCdbWorkspace(): void {
  mkdirSync(join(workspaceDir(), 'build'), { recursive: true });
  writeFileSync(
    join(workspaceDir(), 'build', 'compile_commands.json'),
    JSON.stringify([{
      directory: join(workspaceDir(), 'build'),
      file: join(workspaceDir(), 'a.cpp'),
      arguments: ['clang++', '-c', join(workspaceDir(), 'a.cpp'), '-o', 'a.o'],
    }]),
  );
}

function writeManifest(value: unknown): void {
  writeFileSync(join(workspaceDir(), 'mp-clangd.manifest.json'), JSON.stringify(value));
}

function activateExtension(): void {
  context = { subscriptions: [] };
  activate(context as unknown as vscode.ExtensionContext);
}

function treeProvider(): { getChildren(node?: unknown): unknown[] } {
  const view = stub.treeViews[0];
  if (view?.options.treeDataProvider === undefined) {
    throw new Error('header tree view was not created');
  }
  return view.options.treeDataProvider;
}

beforeEach(() => {
  stub.reset();
  dir = mkdtempSync(join(tmpdir(), 'mp-clangd-ext-'));
  stub.workspaceFolders = [{ uri: { fsPath: dir } }];
});

afterEach(() => {
  if (context !== undefined) {
    for (const disposable of context.subscriptions) {
      disposable.dispose();
    }
    context.subscriptions.length = 0;
    context = undefined;
  }
  deactivate();
  stub.reset();
  if (dir !== undefined) {
    rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  }
});

describe('activate', () => {
  it('registers the commands and creates the status bar', () => {
    writeClangdSettings();
    activateExtension();

    for (const command of [
      'mp-clangd.selectProfile',
      'mp-clangd.selectUnit',
      'mp-clangd.refresh',
      'mp-clangd.doctor',
      'mp-clangd.showHeaderPaths',
      'mp-clangd.selectHeaderRoot',
    ]) {
      expect(stub.commandHandlers.has(command)).toBe(true);
    }
    expect(stub.statusBarItems).toHaveLength(2);
    expect(stub.statusBarItems[0].text).toContain('mp-clangd');
    expect(stub.statusBarItems[0].visible).toBe(true);
    expect(stub.outputChannels.map((channel) => channel.name)).toContain('mp-clangd');
    expect(stub.treeViews.map((view) => view.id)).toContain('mp-clangd.headerPaths');
  });
});

describe('selectProfile', () => {
  it('writes profiles.json atomically and applies the selection', async () => {
    writeClangdSettings();
    makeCdbWorkspace();
    writeManifest({
      profiles: [{ id: 'build', compile_commands: 'build/compile_commands.json' }],
    });
    stub.quickPick = (items) => items[0];
    activateExtension();

    await commands.executeCommand('mp-clangd.selectProfile');

    const profilesPath = join(workspaceDir(), '.mp-clangd', 'profiles.json');
    expect(existsSync(profilesPath)).toBe(true);
    const profiles = JSON.parse(readFileSync(profilesPath, 'utf8')) as {
      profiles: Array<{ id: string }>;
    };
    expect(profiles.profiles.map((profile) => profile.id)).toEqual(['build']);

    expect(
      readdirSync(join(workspaceDir(), '.mp-clangd')).filter((name) => name.includes('.tmp-')),
    ).toEqual([]);

    const state = JSON.parse(
      readFileSync(join(workspaceDir(), '.mp-clangd', 'state.json'), 'utf8'),
    ) as { activeProfile?: string };
    expect(state.activeProfile).toBe('build');
    expect(stub.statusBarItems[0].text).toContain('build');
    expect(existsSync(join(workspaceDir(), '.mp-clangd', 'compile_commands.json'))).toBe(true);
  });
});

describe('selectUnit', () => {
  it('updates the state and repoints header roots', async () => {
    writeClangdSettings();
    const file = join(workspaceDir(), 'a.cpp');
    const header = join(workspaceDir(), 'a.h');
    const unitA = {
      directory: workspaceDir(),
      file,
      arguments: ['clang++', '-DA=1', '-c', file, '-o', 'a.o'],
    };
    const unitB = {
      directory: workspaceDir(),
      file,
      arguments: ['clang++', '-DB=1', '-c', file, '-o', 'b.o'],
    };
    mkdirSync(join(workspaceDir(), '.mp-clangd'), { recursive: true });
    writeFileSync(
      join(workspaceDir(), '.mp-clangd', 'profiles.json'),
      JSON.stringify({ profiles: [{ id: 'p', entries: [unitA, unitB] }] }),
    );
    const store = StateStore.load(workspaceDir());
    store.setActiveProfile('p');
    store.setUnitKey('p', file, entryKey(unitA));
    store.setHeaderRoot('p', header, { rootFile: file, unitKey: entryKey(unitA) });
    store.save();

    stub.activeTextEditor = textEditor(file);
    stub.quickPick = (items) => items[1];
    activateExtension();

    await commands.executeCommand('mp-clangd.selectUnit');

    const reloaded = StateStore.load(workspaceDir());
    expect(reloaded.getUnitKey('p', file)).toBe(entryKey(unitB));
    expect(reloaded.getHeaderRoot('p', header)).toEqual({
      rootFile: file,
      unitKey: entryKey(unitB),
    });
    expect(stub.statusBarItems[1].text).toContain('B=1');

    const cdb = JSON.parse(
      readFileSync(join(workspaceDir(), '.mp-clangd', 'compile_commands.json'), 'utf8'),
    ) as Array<{ file: string; arguments: string[] }>;
    const headerEntry = cdb.find((entry) => entry.file === header);
    expect(headerEntry?.arguments).toContain('-DB=1');
    expect(headerEntry?.arguments).not.toContain('-DA=1');
  });
});

describe('manifest input', () => {
  it('prefers the manifest and combines CDB paths with inline entries', async () => {
    writeClangdSettings();
    makeCdbWorkspace();
    writeManifest({
      profiles: [{
        id: 'ascend/AIC',
        compile_commands: 'build/compile_commands.json',
        entries: [{
          directory: '.',
          file: 'src/k.cpp',
          arguments: ['bisheng', '-x', 'c++', '-c', 'src/k.cpp'],
        }],
      }],
    });
    stub.quickPick = (items) => items[0];
    activateExtension();

    await commands.executeCommand('mp-clangd.selectProfile');

    const profiles = JSON.parse(
      readFileSync(join(workspaceDir(), '.mp-clangd', 'profiles.json'), 'utf8'),
    ) as { profiles: Array<{ id: string; entries: Array<{ file: string }> }> };
    expect(profiles.profiles[0].id).toBe('ascend/AIC');
    expect(profiles.profiles[0].entries.map((entry) => entry.file)).toEqual([
      join(workspaceDir(), 'a.cpp'),
      join(workspaceDir(), 'src', 'k.cpp'),
    ]);

    const cdb = JSON.parse(
      readFileSync(join(workspaceDir(), '.mp-clangd', 'compile_commands.json'), 'utf8'),
    ) as Array<{ file: string }>;
    expect(cdb.map((entry) => entry.file)).toEqual([
      join(workspaceDir(), 'a.cpp'),
      join(workspaceDir(), 'src', 'k.cpp'),
    ]);
  });

  it('reloads the materialized CDB when the manifest changes', async () => {
    writeClangdSettings();
    writeManifest({
      profiles: [{
        id: 'one',
        entries: [{
          directory: '.',
          file: 'a.cpp',
          arguments: ['clang++', '-DA=1', '-c', 'a.cpp'],
        }],
      }],
    });
    activateExtension();
    await commands.executeCommand('mp-clangd.refresh');
    expect(stub.watchers).toHaveLength(1);

    writeManifest({
      profiles: [{
        id: 'two',
        entries: [{
          directory: '.',
          file: 'b.cpp',
          arguments: ['clang++', '-DB=1', '-c', 'b.cpp'],
        }],
      }],
    });
    stub.watchers[0].fireChange();

    await vi.waitFor(() => {
      const profiles = JSON.parse(
        readFileSync(join(workspaceDir(), '.mp-clangd', 'profiles.json'), 'utf8'),
      ) as { profiles: Array<{ id: string }> };
      expect(profiles.profiles.map((profile) => profile.id)).toEqual(['two']);
    });

    const cdb = JSON.parse(
      readFileSync(join(workspaceDir(), '.mp-clangd', 'compile_commands.json'), 'utf8'),
    ) as Array<{ file: string }>;
    expect(cdb.map((entry) => entry.file)).toEqual([join(workspaceDir(), 'b.cpp')]);
    expect(stub.executedCommands).toContain('clangd.restart');
  });

  it('doctor reports the manifest input', async () => {
    writeClangdSettings();
    writeManifest({
      profiles: [{
        id: 'p',
        entries: [{ directory: '.', file: 'a.cpp', arguments: ['clang++', '-c', 'a.cpp'] }],
      }],
    });
    activateExtension();

    await commands.executeCommand('mp-clangd.doctor');

    const text = stub.outputChannels[0].lines.join('\n');
    expect(text).toContain('input manifest: ok');
  });
});

describe('header tree', () => {
  it('builds the model lazily and applies a selected root', async () => {
    writeClangdSettings();
    const main1 = join(workspaceDir(), 'main1.cpp');
    const main2 = join(workspaceDir(), 'main2.cpp');
    const header = join(workspaceDir(), 'h.h');
    writeFileSync(main1, '#include "h.h"\n');
    writeFileSync(main2, '#include "h.h"\n');
    writeFileSync(header, '#pragma once\n');

    const entries = [
      {
        directory: workspaceDir(),
        file: main1,
        arguments: ['clang++', '-DONE=1', '-c', main1, '-o', 'main1.o'],
      },
      {
        directory: workspaceDir(),
        file: main2,
        arguments: ['clang++', '-DTWO=1', '-c', main2, '-o', 'main2.o'],
      },
    ];
    mkdirSync(join(workspaceDir(), '.mp-clangd'), { recursive: true });
    writeFileSync(
      join(workspaceDir(), '.mp-clangd', 'profiles.json'),
      JSON.stringify({ profiles: [{ id: 'p', entries }] }),
    );

    activateExtension();
    expect(treeProvider().getChildren()).toEqual([]);

    stub.setActiveEditor(textEditor(header));
    await vi.waitFor(() => {
      expect(treeProvider().getChildren()).toHaveLength(2);
    });

    const roots = treeProvider().getChildren() as Array<{
      kind: string;
      rootFile: string;
      selected: boolean;
      chains: string[][];
    }>;
    expect(roots.map((root) => root.kind)).toEqual(['root', 'root']);
    expect(roots.map((root) => root.rootFile)).toEqual([main1, main2]);
    expect(roots[0].selected).toBe(true);
    expect(roots[0].chains[0]).toEqual([main1, header]);

    const main2Node = roots.find((root) => root.rootFile === main2);
    await commands.executeCommand('mp-clangd.selectHeaderRoot', main2Node);

    const state = StateStore.load(workspaceDir());
    expect(state.getHeaderRoot('p', header)).toEqual({
      rootFile: main2,
      unitKey: entryKey(entries[1]),
    });
    expect(state.getHeaderHistory('p', header)[0]?.rootFile).toBe(main2);

    const cdb = JSON.parse(
      readFileSync(join(workspaceDir(), '.mp-clangd', 'compile_commands.json'), 'utf8'),
    ) as Array<{ file: string; arguments: string[] }>;
    const headerEntry = cdb.find((entry) => entry.file === header);
    expect(headerEntry?.arguments).toContain('-DTWO=1');
    expect(headerEntry?.arguments).not.toContain('-DONE=1');
  });
});
