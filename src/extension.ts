import * as path from 'node:path';
import * as vscode from 'vscode';
import { registerCompiler } from './compiler';

const SNIPPETS_DISMISSED_KEY = 'seiftex.snippetsPromptDismissed';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  // Registers the compile command, status bar button, and diagnostics.
  registerCompiler(context);

  // Registers the LaTeX Conceal toggle integration.
  registerConcealIntegration(context);

  // Allow manual setup from the Command Palette.
  context.subscriptions.push(
    vscode.commands.registerCommand('seiftex.setupSnippets', async () => {
      try {
        await setupSnippets(context, true);
      } catch (error) {
        reportSetupError(error);
      }
    })
  );

  try {
    await setupSnippets(context, false);
  } catch (error) {
    reportSetupError(error);
  }
}

function resolveConfigTarget<T>(
  config: vscode.WorkspaceConfiguration,
  key: string
): vscode.ConfigurationTarget {
  const inspected = config.inspect<T>(key);
  if (inspected?.workspaceFolderValue !== undefined) {
    return vscode.ConfigurationTarget.WorkspaceFolder;
  }
  if (inspected?.workspaceValue !== undefined) {
    return vscode.ConfigurationTarget.Workspace;
  }
  return vscode.ConfigurationTarget.Global;
}

function registerConcealIntegration(context: vscode.ExtensionContext): void {
  let syncingConceal = false;

  const syncConcealSetting = async (enabled: boolean): Promise<void> => {
    const concealExt = vscode.extensions.getExtension('dragoemon.latex-conceal');

    // Ensure the dependency extension is installed and active.
    if (!concealExt) {
      void vscode.window.showErrorMessage(
        'LaTeX Conceal (dragoemon.latex-conceal) is not installed or is disabled.'
      );
      return;
    }

    if (!concealExt.isActive) {
      await concealExt.activate();
    }

    const latexConcealConfig = vscode.workspace.getConfiguration('latex-conceal');
    if (latexConcealConfig.get<boolean>('enable', true) === enabled) {
      return;
    }

    const target = resolveConfigTarget<boolean>(latexConcealConfig, 'enable');
    await latexConcealConfig.update('enable', enabled, target);
  };

  // Toggle LaTeX Conceal via the Command Palette and keep settings in sync.
  context.subscriptions.push(
    vscode.commands.registerCommand('seiftex.toggleConceal', async () => {
      try {
        const seiftexConceal = vscode.workspace.getConfiguration('seiftex.conceal');
        const latexConceal = vscode.workspace.getConfiguration('latex-conceal');
        const nextEnabled = !latexConceal.get<boolean>('enable', true);
        const target = resolveConfigTarget<boolean>(seiftexConceal, 'enable');

        syncingConceal = true;
        try {
          await seiftexConceal.update('enable', nextEnabled, target);
          await syncConcealSetting(nextEnabled);
        } finally {
          syncingConceal = false;
        }

        void vscode.window.showInformationMessage(
          `SEIFTeX: LaTeX Conceal ${nextEnabled ? 'enabled' : 'disabled'}.`
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        void vscode.window.showErrorMessage(`SEIFTeX conceal toggle failed: ${message}`);
      }
    }),

    // Sync changes made directly to `seiftex.conceal.enable` in Settings.
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (syncingConceal || !event.affectsConfiguration('seiftex.conceal.enable')) {
        return;
      }

      const enabled = vscode.workspace
        .getConfiguration('seiftex.conceal')
        .get<boolean>('enable', true);
      void syncConcealSetting(enabled);
    })
  );
}

function reportSetupError(error: unknown): void {
  console.error('SEIFTeX snippet setup/reload failed:', error);
  const message = error instanceof Error ? error.message : String(error);
  void vscode.window.showErrorMessage(`SEIFTeX snippet setup: ${message}`);
}

function pathsMatch(a: string | undefined | null, b: string): boolean {
  if (!a || a.trim().length === 0) {
    return false;
  }

  const resolvedA = path.resolve(a);
  const resolvedB = path.resolve(b);

  if (process.platform === 'win32') {
    return resolvedA.toLowerCase() === resolvedB.toLowerCase();
  }

  return resolvedA === resolvedB;
}

async function setupSnippets(
  context: vscode.ExtensionContext,
  forcePrompt: boolean
): Promise<void> {
  const source = vscode.Uri.joinPath(
    context.extensionUri,
    'snippets',
    'latex.hsnips'
  );

  const targetDir = vscode.Uri.joinPath(
    context.globalStorageUri,
    'hsnips'
  );

  const destination = vscode.Uri.joinPath(
    targetDir,
    'latex.hsnips'
  );

  // Keep the bundled snippet file in SEIFTeX storage up to date.
  const contents = await vscode.workspace.fs.readFile(source);
  await vscode.workspace.fs.createDirectory(targetDir);
  await vscode.workspace.fs.writeFile(destination, contents);

  const hsnipsConfig = vscode.workspace.getConfiguration('hsnips');
  const inspected = hsnipsConfig.inspect<string | null>('hsnipsPath');
  const effectivePath = hsnipsConfig.get<string | null>('hsnipsPath');

  if (pathsMatch(effectivePath, targetDir.fsPath)) {
    await reloadHyperSnips();
    if (forcePrompt) {
      void vscode.window.showInformationMessage('SEIFTeX snippets reloaded.');
    }
    return;
  }

  const workspaceOverride =
    inspected?.workspaceFolderValue ?? inspected?.workspaceValue;

  // Don't block extension activation waiting on a notification toast.
  const promptTask = promptAndEnableSnippets(
    context,
    hsnipsConfig,
    targetDir.fsPath,
    effectivePath,
    workspaceOverride,
    forcePrompt
  );

  if (forcePrompt) {
    await promptTask;
  } else {
    void promptTask.catch(reportSetupError);
  }
}

async function promptAndEnableSnippets(
  context: vscode.ExtensionContext,
  hsnipsConfig: vscode.WorkspaceConfiguration,
  targetPath: string,
  effectivePath: string | null | undefined,
  workspaceOverride: string | null | undefined,
  forcePrompt: boolean
): Promise<void> {
  const isDismissed = context.globalState.get<boolean>(SNIPPETS_DISMISSED_KEY, false);
  if (isDismissed && !forcePrompt) {
    return;
  }

  const promptMessage = effectivePath
    ? `SEIFTeX snippets are ready. Point HyperSnips to SEIFTeX's directory? (Current path: ${effectivePath})`
    : 'SEIFTeX includes high-speed LaTeX math snippets for HyperSnips. Would you like to enable them?';

  const choice = await vscode.window.showInformationMessage(
    promptMessage,
    'Enable SEIFTeX Snippets',
    "Don't Ask Again"
  );

  if (choice === 'Enable SEIFTeX Snippets') {
    await context.globalState.update(SNIPPETS_DISMISSED_KEY, false);
    await hsnipsConfig.update(
      'hsnipsPath',
      targetPath,
      vscode.ConfigurationTarget.Global
    );

    if (workspaceOverride && !pathsMatch(workspaceOverride, targetPath)) {
      void vscode.window.showWarningMessage(
        `SEIFTeX updated your global HyperSnips path, but a workspace setting ("${workspaceOverride}") overrides it. Remove "hsnips.hsnipsPath" from your workspace settings to use SEIFTeX snippets here.`
      );
      return;
    }

    await reloadHyperSnips();
    void vscode.window.showInformationMessage('SEIFTeX snippets enabled!');
  } else if (choice === "Don't Ask Again") {
    await context.globalState.update(SNIPPETS_DISMISSED_KEY, true);
  }
}

async function reloadHyperSnips(): Promise<void> {
  const hsnips = vscode.extensions.getExtension('draivin.hsnips');
  if (!hsnips) {
    throw new Error('HyperSnips (draivin.hsnips) is not installed or is disabled.');
  }

  if (!hsnips.isActive) {
    await hsnips.activate();
  }

  await vscode.commands.executeCommand('hsnips.reloadSnippets');
}

export function deactivate(): void {}
