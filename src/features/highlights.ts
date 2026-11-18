import type { Token } from '../language/lexer';
import { tokenize } from '../language/lexer';
import { parse } from '../language/parser';
import { collectSymbols } from '../language/symbols';

export interface OffsetRange {
  start: number;
  end: number;
}

const lineStarts = (source: string): number[] => {
  const starts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '\n') {
      starts.push(i + 1);
    }
  }
  return starts;
};

const offsetOf = (starts: readonly number[], line: number, col: number): number =>
  (starts[line - 1] ?? 0) + col;

const tokenRange = (starts: readonly number[], token: Token): OffsetRange => ({
  start: offsetOf(starts, token.line, token.col),
  end: offsetOf(starts, token.endLine, token.endCol),
});

const tokenAt = (
  tokens: readonly Token[],
  offset: number,
  starts: readonly number[],
): Token | undefined =>
  tokens.find((token) => {
    if (token.kind === 'comment' || token.kind === 'eof') {
      return false;
    }
    const start = offsetOf(starts, token.line, token.col);
    const end = offsetOf(starts, token.endLine, token.endCol);
    return offset >= start && offset <= end;
  });

/**
 * 计算“光标处应高亮什么”。
 *
 * 规则刻意保守：
 * - `begin` / `end`：配对高亮对应的另一端（帮助里 begin…end 是唯一成对结构）。
 * - 已声明的名字（变量、属性、队列、过程…）：高亮全文同名引用。
 * - 其它关键字：不高亮。这样不会再出现“所有相同单词都亮”的噪音。
 *
 * 纯函数，不依赖 vscode，便于单测。
 */
export function computeHighlights(source: string, offset: number): OffsetRange[] {
  const { tokens } = tokenize(source);
  const starts = lineStarts(source);
  const target = tokenAt(tokens, offset, starts);
  if (!target) {
    return [];
  }

  const lower = target.text.toLowerCase();

  if (lower === 'begin' || lower === 'end') {
    return matchBlockTokens(tokens, target, starts);
  }

  if (target.kind !== 'identifier') {
    return [];
  }

  // 逻辑文件通常不声明变量（声明在模型文件里），此时按 AutoMod 命名约定兜底：
  // V_ 变量、A_ 属性、C_ 计数、Q_ 队列、R_ 资源、L_/OL_ 负载、P_ 过程、S_/F_ 子程序/函数。
  const looksLikeAutoModName = /^(?:V|A|C|Q|R|L|P|S|F|OL)_/i.test(target.text);
  if (!looksLikeAutoModName) {
    const model = parse(source);
    const symbols = collectSymbols(model);
    if (!symbols.has(target.text)) {
      return [];
    }
  }

  const ranges: OffsetRange[] = [];
  for (const token of tokens) {
    if (token.kind === 'identifier' && token.text.toLowerCase() === lower) {
      ranges.push(tokenRange(starts, token));
    }
  }
  return dedupe(ranges);
}

/**
 * 用 begin/end 栈配对。AutoMod 里 `if…then`、`while…do` 自身不需要 end，
 * 所以这里只把 begin/end 当作成对结构，与 parser 的块模型一致。
 */
function matchBlockTokens(
  tokens: readonly Token[],
  target: Token,
  starts: readonly number[],
): OffsetRange[] {
  const stack: Token[] = [];

  for (const token of tokens) {
    if (token.kind === 'comment' || token.kind === 'eof') {
      continue;
    }
    const text = token.text.toLowerCase();
    if (text === 'begin') {
      stack.push(token);
    } else if (text === 'end') {
      const opener = stack.pop();
      if (!opener) {
        continue;
      }
      if (opener === target || token === target) {
        return dedupe([tokenRange(starts, opener), tokenRange(starts, token)]);
      }
    }
  }

  return [];
}

function dedupe(ranges: readonly OffsetRange[]): OffsetRange[] {
  const seen = new Set<string>();
  const result: OffsetRange[] = [];
  for (const range of ranges) {
    const key = `${range.start}:${range.end}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(range);
  }
  result.sort((a, b) => a.start - b.start || a.end - b.end);
  return result;
}
