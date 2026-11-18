import * as vscode from 'vscode';
import {
  BUILTIN_FUNCTIONS,
  CONTROL_KEYWORDS,
  DECLARATION_KEYWORDS,
  LANGUAGE_ID,
  LITERAL_KEYWORDS,
  PHRASE_KEYWORDS,
  QUALIFIER_KEYWORDS,
  UNIT_KEYWORDS,
} from '../language/spec';
import { parse } from '../language/parser';
import { collectSymbols } from '../language/symbols';
import type { SymbolKind } from '../language/symbols';
import { completionContextAt } from './completion';
import { computeEnterBlock } from './enter';
import { computeHighlights } from './highlights';

interface SymbolSummary {
  name: string;
  kind: SymbolKind;
}

const symbolCache = new Map<string, { version: number; entries: SymbolSummary[] }>();

function symbolsOf(document: vscode.TextDocument): SymbolSummary[] {
  const key = document.uri.toString();
  const cached = symbolCache.get(key);
  if (cached && cached.version === document.version) {
    return cached.entries;
  }

  let entries: SymbolSummary[] = [];
  try {
    const model = parse(document.getText());
    const index = collectSymbols(model);
    entries = index.entries.map((entry) => ({ name: entry.name, kind: entry.kind }));
  } catch {
    entries = [];
  }
  symbolCache.set(key, { version: document.version, entries });
  return entries;
}

const SYMBOL_KIND: Record<SymbolKind, vscode.CompletionItemKind> = {
  model: vscode.CompletionItemKind.Module,
  system: vscode.CompletionItemKind.Class,
  block: vscode.CompletionItemKind.Module,
  procedure: vscode.CompletionItemKind.Method,
  process: vscode.CompletionItemKind.Class,
  queue: vscode.CompletionItemKind.Struct,
  load: vscode.CompletionItemKind.Class,
  resource: vscode.CompletionItemKind.Class,
  variable: vscode.CompletionItemKind.Variable,
  attribute: vscode.CompletionItemKind.Property,
  entity: vscode.CompletionItemKind.Class,
  table: vscode.CompletionItemKind.Value,
};

function keywordItem(label: string, detail: string, sort: string): vscode.CompletionItem {
  const item = new vscode.CompletionItem(label, vscode.CompletionItemKind.Keyword);
  item.detail = detail;
  item.sortText = sort;
  return item;
}

function buildCompletionItems(
  document: vscode.TextDocument,
  prefix: string,
): vscode.CompletionItem[] {
  const items: vscode.CompletionItem[] = [];
  const seen = new Set<string>();
  const lowerPrefix = prefix.toLowerCase();

  const push = (item: vscode.CompletionItem): void => {
    const label = typeof item.label === 'string' ? item.label : item.label.label;
    const key = label.toLowerCase();
    if (key === lowerPrefix || seen.has(key)) {
      return;
    }
    seen.add(key);
    items.push(item);
  };

  for (const word of CONTROL_KEYWORDS) {
    push(keywordItem(word, 'AutoMod 关键字', `0${word}`));
  }
  for (const word of DECLARATION_KEYWORDS) {
    push(keywordItem(word, '声明类型', `1${word}`));
  }
  for (const word of QUALIFIER_KEYWORDS) {
    push(keywordItem(word, '属性量词', `2${word}`));
  }
  for (const word of UNIT_KEYWORDS) {
    push(keywordItem(word, '时间单位', `3${word}`));
  }
  for (const word of LITERAL_KEYWORDS) {
    push(keywordItem(word, '字面量', `2${word}`));
  }
  for (const phrase of PHRASE_KEYWORDS) {
    push(keywordItem(phrase, '固定搭配', `3${phrase}`));
  }

  for (const name of BUILTIN_FUNCTIONS) {
    const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Function);
    item.detail = '内建函数';
    item.insertText = new vscode.SnippetString(`${name}($0)`);
    item.sortText = `4${name}`;
    push(item);
  }

  for (const symbol of symbolsOf(document)) {
    const item = new vscode.CompletionItem(symbol.name, SYMBOL_KIND[symbol.kind] ?? vscode.CompletionItemKind.Variable);
    item.detail = '本文件声明';
    item.sortText = `5${symbol.name}`;
    push(item);
  }

  return items;
}

export function registerEditorFeatures(context: vscode.ExtensionContext): void {
  const settings = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('automod');

  context.subscriptions.push(
    vscode.languages.registerDocumentHighlightProvider(LANGUAGE_ID, {
      provideDocumentHighlights(document, position) {
        if (!settings().get<boolean>('editor.symbolHighlight', true)) {
          return [];
        }
        const text = document.getText();
        const offset = document.offsetAt(position);
        try {
          return computeHighlights(text, offset).map(
            (range) =>
              new vscode.DocumentHighlight(
                new vscode.Range(document.positionAt(range.start), document.positionAt(range.end)),
                vscode.DocumentHighlightKind.Text,
              ),
          );
        } catch {
          return [];
        }
      },
    }),

    vscode.languages.registerCompletionItemProvider(LANGUAGE_ID, {
      provideCompletionItems(document, position) {
        if (!settings().get<boolean>('editor.completion', true)) {
          return [];
        }
        const text = document.getText();
        const offset = document.offsetAt(position);
        const context = completionContextAt(text, offset);
        if (!context.allowed) {
          return [];
        }

        const range = new vscode.Range(document.positionAt(context.start), position);
        return buildCompletionItems(document, context.prefix).map((item) => {
          item.range = range;
          return item;
        });
      },
    }),

    vscode.commands.registerCommand('automod.enter', async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor || editor.document.languageId !== LANGUAGE_ID) {
        return;
      }

      const autoBegin = settings().get<boolean>('editor.autoBegin', true);
      if (!autoBegin || editor.selections.length !== 1 || !editor.selection.isEmpty) {
        await vscode.commands.executeCommand('type', { text: '\n' });
        return;
      }

      const tabSize = typeof editor.options.tabSize === 'number' ? editor.options.tabSize : 4;
      const indentUnit = editor.options.insertSpaces === false ? '\t' : ' '.repeat(tabSize);
      const document = editor.document;
      const position = editor.selection.active;
      const edit = computeEnterBlock(document.getText(), document.offsetAt(position), indentUnit);
      if (!edit) {
        await vscode.commands.executeCommand('type', { text: '\n' });
        return;
      }

      const applied = await editor.edit((builder) => builder.insert(position, edit.text));
      if (!applied) {
        await vscode.commands.executeCommand('type', { text: '\n' });
        return;
      }

      const cursor = document.positionAt(document.offsetAt(position) + edit.cursorDelta);
      editor.selection = new vscode.Selection(cursor, cursor);
    }),
  );
}
