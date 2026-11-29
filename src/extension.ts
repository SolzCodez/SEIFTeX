import * as path from 'node:path';
import * as vscode from 'vscode';
import { registerCompiler } from './compiler';

const SNIPPETS_DISMISSED_KEY = 'seiftex.snippetsPromptDismissed';
const LATEX_CONCEAL_ID = 'dragoemon.latex-conceal';
const HSNIPS_ID = 'draivin.hsnips';

interface SnippetPromptOptions {
  hsnipsConfig: vscode.WorkspaceConfiguration;
  targetPath: string;
  effectivePath: string | null | undefined;
  workspaceOverride: string | null | undefined;
  forcePrompt: boolean;
}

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

function formatErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function activateExtension(extensionId: string): Promise<boolean> {
  const extension = vscode.extensions.getExtension(extensionId);
  if (!extension) {
    return false;
  }

  if (!extension.isActive) {
    await extension.activate();
  }

  return true;
}

/**
 * Picks the most specific settings scope that already defines `key` so updates
 * actually take effect instead of being shadowed by a workspace override.
 */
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
  // Prevents the config-change listener from firing a duplicate sync while the
  // toggle command updates both `seiftex.conceal.enable` and `latex-conceal.enable`.
  let syncingConceal = false;

  const syncConcealSetting = async (enabled: boolean): Promise<void> => {
    // Ensure the dependency extension is installed and active.
    if (!(await activateExtension(LATEX_CONCEAL_ID))) {
      void vscode.window.showErrorMessage(
        `LaTeX Conceal (${LATEX_CONCEAL_ID}) is not installed or is disabled.`
      );
      return;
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
        // Flip the live `latex-conceal` state rather than `seiftex.conceal` in case
        // the user toggled the upstream setting directly.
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
        void vscode.window.showErrorMessage(
          `SEIFTeX conceal toggle failed: ${formatErrorMessage(error)}`
        );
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
      void syncConcealSetting(enabled).catch((error) => {
        console.error('SEIFTeX conceal sync failed:', error);
      });
    })
  );
}

function reportSetupError(error: unknown): void {
  console.error('SEIFTeX snippet setup/reload failed:', error);
  void vscode.window.showErrorMessage(
    `SEIFTeX snippet setup: ${formatErrorMessage(error)}`
  );
}

function pathsMatch(a: string | undefined | null, b: string): boolean {
  if (!a || a.trim().length === 0) {
    return false;
  }

  const resolvedA = path.resolve(a);
  const resolvedB = path.resolve(b);

  // Windows drive letters and directory names may differ in casing across VS Code APIs.
  if (process.platform === 'win32') {
    return resolvedA.toLowerCase() === resolvedB.toLowerCase();
  }

  return resolvedA === resolvedB;
}

async function setupSnippets(
  context: vscode.ExtensionContext,
  forcePrompt: boolean
): Promise<void> {
  const source = vscode.Uri.joinPath(context.extensionUri, 'snippets', 'latex.hsnips');
  const targetDir = vscode.Uri.joinPath(context.globalStorageUri, 'hsnips');
  const destination = vscode.Uri.joinPath(targetDir, 'latex.hsnips');

  // Always overwrite the copy in extension storage so extension updates ship new snippets.
  const contents = await vscode.workspace.fs.readFile(source);
  await vscode.workspace.fs.createDirectory(targetDir);
  await vscode.workspace.fs.writeFile(destination, contents);

  const hsnipsConfig = vscode.workspace.getConfiguration('hsnips');
  const inspected = hsnipsConfig.inspect<string | null>('hsnipsPath');
  const effectivePath = hsnipsConfig.get<string | null>('hsnipsPath');

  // HyperSnips is already pointed at SEIFTeX's storage directory; just reload it.
  if (pathsMatch(effectivePath, targetDir.fsPath)) {
    await reloadHyperSnips();
    if (forcePrompt) {
      void vscode.window.showInformationMessage('SEIFTeX snippets reloaded.');
    }
    return;
  }

  const workspaceOverride = inspected?.workspaceFolderValue ?? inspected?.workspaceValue;
  const options: SnippetPromptOptions = {
    hsnipsConfig,
    targetPath: targetDir.fsPath,
    effectivePath,
    workspaceOverride,
    forcePrompt,
  };

  // Don't block extension activation waiting on a notification toast unless invoked manually.
  if (forcePrompt) {
    await promptAndEnableSnippets(context, options);
  } else {
    void promptAndEnableSnippets(context, options).catch(reportSetupError);
  }
}

async function promptAndEnableSnippets(
  context: vscode.ExtensionContext,
  options: SnippetPromptOptions
): Promise<void> {
  const { hsnipsConfig, targetPath, effectivePath, workspaceOverride, forcePrompt } = options;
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
    await hsnipsConfig.update('hsnipsPath', targetPath, vscode.ConfigurationTarget.Global);

    // Updating the global path succeeds even if a workspace setting shadows it; warn the user.
    if (workspaceOverride && !pathsMatch(workspaceOverride, targetPath)) {
      void vscode.window.showWarningMessage(
        `SEIFTeX updated your global HyperSnips path, but a workspace setting ("${workspaceOverride}") overrides it. ` +
          'Remove "hsnips.hsnipsPath" from your workspace settings to use SEIFTeX snippets here.'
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
  if (!(await activateExtension(HSNIPS_ID))) {
    throw new Error(`HyperSnips (${HSNIPS_ID}) is not installed or is disabled.`);
  }

  await vscode.commands.executeCommand('hsnips.reloadSnippets');
}

export function deactivate(): void {}
