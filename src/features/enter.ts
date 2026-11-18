export interface EnterBlockEdit {
  /** 要插入的文本（从光标处开始）。 */
  text: string;
  /** 插入后光标相对插入起点的偏移。 */
  cursorDelta: number;
}

const IF_OR_LOOP = /^(?:if|while|for\s+each|else\s+if)\b.*\b(?:then|do)\s*$/i;
const ELSE_ONLY = /^else\s*$/i;

/**
 * 在 `if … then` / `while … do` / `for each … do` 行末按回车时，
 * 插入 `begin` / 空行 / `end`，并把光标放在空行。
 *
 * 返回 undefined 表示这一行不适用，调用方应走普通换行。
 * 纯函数，缩进单位由调用方按编辑器设置传入。
 */
export function computeEnterBlock(
  source: string,
  offset: number,
  indentUnit: string,
): EnterBlockEdit | undefined {
  const lineStart = source.lastIndexOf('\n', offset - 1) + 1;
  const lineEndRaw = source.indexOf('\n', offset);
  const lineEnd = lineEndRaw < 0 ? source.length : lineEndRaw;

  const before = source.slice(lineStart, offset);
  const after = source.slice(offset, lineEnd);
  if (after.trim() !== '') {
    return undefined;
  }

  const base = /^[ \t]*/.exec(before)?.[0] ?? '';
  // 允许行尾注释：`if x then // 说明` 仍应生成块。
  const code = before.replace(/\/\/.*$/, '');
  const statement = code.slice(base.length).trimEnd();
  if (!IF_OR_LOOP.test(statement) && !ELSE_ONLY.test(statement)) {
    return undefined;
  }

  const text = `\n${base}begin\n${base}${indentUnit}\n${base}end`;
  const cursorDelta = `\n${base}begin\n${base}${indentUnit}`.length;
  return { text, cursorDelta };
}
