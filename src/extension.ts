import * as path from 'node:path';
import * as vscode from 'vscode';
import { registerCompiler } from './compiler';

const SNIPPETS_DISMISSED_KEY = 'seiftex.snippetsPromptDismissed';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  // Registers the compile command, status bar button, and diagnostics.
  registerCompiler(context);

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
