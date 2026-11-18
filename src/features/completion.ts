import type { Token } from '../language/lexer';
import { tokenize } from '../language/lexer';

export interface CompletionContext {
  /** 当前是否允许补全（注释、字符串里不补全）。 */
  allowed: boolean;
  /** 光标前已经输入的名字前缀。 */
  prefix: string;
  /** 前缀的起点（绝对 offset），用于替换范围。 */
  start: number;
}

const isWordChar = (ch: string | undefined): boolean =>
  ch !== undefined && /[A-Za-z0-9_$]/.test(ch);

const lineStarts = (source: string): number[] => {
  const starts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '\n') {
      starts.push(i + 1);
    }
  }
  return starts;
};

const offsetOf = (token: Token, starts: readonly number[]): number =>
  (starts[token.line - 1] ?? 0) + token.col;

/**
 * 判断光标处能否补全，并取出当前单词前缀。
 * 注释/字符串内部直接返回 allowed=false，避免在说明文字里弹关键字。
 */
export function completionContextAt(source: string, offset: number): CompletionContext {
  const starts = lineStarts(source);
  const { tokens } = tokenize(source);
  const inside = tokens.find((token) => {
    if (token.kind === 'eof') {
      return false;
    }
    const start = offsetOf(token, starts);
    const end = (starts[token.endLine - 1] ?? 0) + token.endCol;
    return offset >= start && offset <= end;
  });

  if (inside && (inside.kind === 'comment' || inside.kind === 'string')) {
    return { allowed: false, prefix: '', start: offset };
  }

  let start = offset;
  while (start > 0 && isWordChar(source[start - 1])) {
    start--;
  }
  return {
    allowed: true,
    prefix: source.slice(start, offset),
    start,
  };
}
