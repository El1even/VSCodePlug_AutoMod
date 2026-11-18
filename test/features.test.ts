import test from 'node:test';
import assert from 'node:assert/strict';
import { completionContextAt } from '../src/features/completion';
import { computeEnterBlock } from '../src/features/enter';
import { computeHighlights } from '../src/features/highlights';

const sample = [
  'begin P_a arriving procedure',
  '  integer V_x',
  '  set V_x to 1',
  '  move to V_x',
  'end',
].join('\n');

const offsetOf = (text: string, needle: string, occurrence = 0): number => {
  let index = -1;
  for (let i = 0; i <= occurrence; i++) {
    index = text.indexOf(needle, index + 1);
  }
  return index;
};

test('begin 高亮配对的 end', () => {
  const ranges = computeHighlights(sample, offsetOf(sample, 'begin'));
  assert.equal(ranges.length, 2);
  assert.equal(ranges[0].start, 0);
  assert.equal(ranges[1].start, sample.lastIndexOf('end'));
});

test('end 反向高亮配对的 begin', () => {
  const ranges = computeHighlights(sample, sample.lastIndexOf('end'));
  assert.deepEqual(
    ranges.map((range) => sample.slice(range.start, range.end)),
    ['begin', 'end'],
  );
});

test('已声明名字高亮全部同名引用', () => {
  const ranges = computeHighlights(sample, offsetOf(sample, 'V_x'));
  assert.equal(ranges.length, 3);
  assert.ok(ranges.every((range) => sample.slice(range.start, range.end) === 'V_x'));
});

test('普通关键字不参与全文高亮', () => {
  assert.deepEqual(computeHighlights(sample, offsetOf(sample, 'set')), []);
  assert.deepEqual(computeHighlights(sample, offsetOf(sample, 'procedure')), []);
});

test('未声明的名字不误亮', () => {
  const text = 'begin P_a\n  move to Undeclared\nend';
  assert.deepEqual(computeHighlights(text, text.indexOf('Undeclared')), []);
});

test('逻辑文件按命名约定兜底高亮 V_/Q_/R_ 等名字', () => {
  const text = 'begin P_a\n  set V_x to 1\n  move into Q_in\n  use R_m for 1 sec\n  move to V_x\nend';
  assert.equal(computeHighlights(text, text.indexOf('V_x')).length, 2);
  assert.equal(computeHighlights(text, text.indexOf('Q_in')).length, 1);
  assert.equal(computeHighlights(text, text.indexOf('R_m')).length, 1);
});

test('注释中的 begin 不参与配对', () => {
  const text = 'begin P_a\n  // begin in comment\nend';
  const ranges = computeHighlights(text, text.indexOf('//'));
  assert.deepEqual(ranges, []);
});

test('if…then 行末回车插入 begin/end 且光标在中间', () => {
  const text = 'begin X\n\tif V_x = 1 then';
  const edit = computeEnterBlock(text, text.length, '\t');
  assert.ok(edit);
  assert.equal(edit.text, '\n\tbegin\n\t\t\n\tend');
  assert.equal(edit.cursorDelta, '\n\tbegin\n\t\t'.length);
});

test('else 与 while…do 也生成块', () => {
  const elseEdit = computeEnterBlock('  else', '  else'.length, '    ');
  assert.ok(elseEdit);
  assert.equal(elseEdit.text, '\n  begin\n      \n  end');

  const whileEdit = computeEnterBlock('while V_x < 3 do', 'while V_x < 3 do'.length, '  ');
  assert.ok(whileEdit);
  assert.equal(whileEdit.text, '\nbegin\n  \nend');
});

test('普通语句与行中回车不生成块', () => {
  assert.equal(computeEnterBlock('set V_x to 1', 'set V_x to 1'.length, '  '), undefined);
  const withComment = 'if V_x = 1 then // note';
  const commentEdit = computeEnterBlock(withComment, withComment.length, '  ');
  assert.ok(commentEdit);
  assert.equal(commentEdit.text, '\nbegin\n  \nend');
  assert.equal(computeEnterBlock('if V_x = 1 then', 4, '  '), undefined);
  assert.equal(computeEnterBlock('if V_x = 1 then begin', 'if V_x = 1 then begin'.length, '  '), undefined);
});

test('补全上下文取单词前缀', () => {
  const text = 'set V_x';
  const context = completionContextAt(text, text.length);
  assert.equal(context.allowed, true);
  assert.equal(context.prefix, 'V_x');
  assert.equal(context.start, 4);
});

test('注释与字符串里不补全', () => {
  const comment = 'set V_x // note';
  assert.equal(completionContextAt(comment, comment.length).allowed, false);

  const string = 'print "hello"';
  assert.equal(completionContextAt(string, string.indexOf('hello')).allowed, false);
});
