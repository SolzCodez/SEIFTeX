// The module 'vscode' contains the VS Code extensibility API
// Import the module and reference it with the alias vscode in your code below
import * as vscode from 'vscode';

// Our own compiler module, located beside extension.ts.
import { registerCompiler } from './compiler';

// Key call values
const SNIPPETS_DISMISSED_KEY = 'seiftex.snippetsPromptDismissed';
const SNIPPETS_VERSION_KEY = 'seiftex.snippetsVersion';
const CURRENT_SNIPPETS_VERSION = '0.0.1';

// This method is called when your extension is activated
// Your extension is activated the very first time the command is executed
export async function activate(context: vscode.ExtensionContext) {

  // Registers the compile command and its output channel.
  registerCompiler(context);

  // Allow manual setup from the Command Palette
  context.subscriptions.push(
    vscode.commands.registerCommand('seiftex.setupSnippets', async () => {
      await setupSnippets(context, true);
    })
  );

	try {
		// Attempt to activate the HyperSnips extension and set up the snippets
    await setupSnippets(context, false);
	
	// If there is an error, simply break and return that snippets could not be activated
  } catch (error) {
    console.error("SEIFTeX snippet setup/reload failed:", error);
    const message =
      error instanceof Error ? error.message : String(error);

    void vscode.window.showErrorMessage(
      `SEIFTeX snippet setup: ${message}`
    );
  }
}

// Setup HyperSnips for the extension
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

  // Keep bundled snippet file in SEIFTeX storage up to date
  const contents = await vscode.workspace.fs.readFile(source);
  await vscode.workspace.fs.createDirectory(targetDir);
  await vscode.workspace.fs.writeFile(destination, contents);

  const hsnipsConfig = vscode.workspace.getConfiguration('hsnips');
  const currentPath = hsnipsConfig.get<string>('hsnipsPath');

  if (currentPath === targetDir.fsPath) {
    await reloadHyperSnips();
    return;
  }
  // If user previously dismissed the prompt and this isn't a manual invocation, do nothing
  const isDismissed = context.globalState.get<boolean>(SNIPPETS_DISMISSED_KEY, false);
  if (isDismissed && !forcePrompt) {
    return;
  }
  const promptMessage = currentPath
    ? `SEIFTeX snippets are ready. Point HyperSnips to SEIFTeX's directory? (Previous path: ${currentPath})`
    : `SEIFTeX includes high-speed LaTeX math snippets for HyperSnips. Would you like to enable them?`;
  const choice = await vscode.window.showInformationMessage(
    promptMessage,
    'Enable SEIFTeX Snippets',
    "Don't Ask Again"
  );
  if (choice === 'Enable SEIFTeX Snippets') {
    await hsnipsConfig.update(
      'hsnipsPath',
      targetDir.fsPath,
      vscode.ConfigurationTarget.Global
    );
    await reloadHyperSnips();
    void vscode.window.showInformationMessage('SEIFTeX snippets enabled!');
  } else if (choice === "Don't Ask Again") {
    await context.globalState.update(SNIPPETS_DISMISSED_KEY, true);
  }
}
async function reloadHyperSnips(): Promise<void> {
  try {
    await vscode.commands.executeCommand('hsnips.reloadSnippets');
  } catch {
    // HyperSnips may still be initializing; it will pick up snippets on first editor focus
  }
}
export function deactivate() {}