import test from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../src/language/parser';

const codes = (source: string): string[] => parse(source).issues.map((issue) => issue.code);

const wrap = (body: string): string => `begin model m\n${body}\nend model\n`;

test('嵌套 begin/end 正常', () => {
  const source = wrap('begin process P\nbegin A\nmove load to A\nend\nend');
  const model = parse(source);
  assert.deepEqual(model.issues, []);
  assert.equal(model.blocks.length, 3);
  assert.equal(model.topBlocks.length, 1);
  assert.equal(model.topBlocks[0].name, 'm');
});

test('多余的 end 报 AM002', () => {
  assert.ok(codes('begin model m\nend\nend\n').includes('AM002'));
});

test('缺少 end 报 AM003', () => {
  assert.ok(codes('begin model m\nbegin process P\n').includes('AM003'));
});

test('重复块名报 AM004', () => {
  const source = wrap('begin process P\nbegin A\nend\nbegin A\nend\nend');
  assert.ok(codes(source).includes('AM004'));
});

test('多词逻辑块头部不误报', () => {
  const source = 'begin P_in arriving procedure\nmove into Q_in\nend\n';
  const model = parse(source);
  assert.deepEqual(model.issues, []);
  assert.equal(model.blocks[0].name, 'P_in');
  assert.equal(model.blocks[0].kind, 'begin');

  // 未知的“系统类型”不再报错，按逻辑块处理
  assert.deepEqual(codes('begin model m\nbegin stacker crane SC\nend\nend model\n'), []);
  assert.deepEqual(codes('begin model m\nbegin conveyor C\nend\nend model\n'), []);
});

test('model initialization function 不是模型外壳', () => {
  const model = parse(
    'begin model initialization function\nreturn true\nend\nbegin P_in arriving procedure\nend\n',
  );
  assert.deepEqual(model.issues, []);
  assert.equal(model.modelClosed, false);
  assert.equal(model.blocks[0].name, 'initialization');
});

test('model finished function 不是模型外壳', () => {
  const model = parse(
    'begin model finished function\nreturn true\nend\nbegin FStr_Output\nend\n',
  );
  assert.deepEqual(model.issues, []);
  assert.equal(model.modelClosed, false);
  assert.equal(model.blocks[0].name, 'finished');
});

test('if…then 单 action 控制体标记 guarded', () => {
  const model = parse(
    'begin P arriving\nif V_a = 1 and\nV_b = 2 then\nreturn 1\nset V_c to 2\nend\n',
  );
  const ret = model.statements.find((item) => item.keyword === 'return');
  const set = model.statements.find((item) => item.keyword === 'set');
  assert.equal(ret?.guarded, true);
  assert.equal(set?.guarded, false);
});

test('end model 之后的内容报 AM006', () => {
  assert.ok(codes('begin model m\nend model\nleftover\n').includes('AM006'));
});

test('if/then/else 用 begin/end 分组时不误报（if 本身不需要 end）', () => {
  const source = wrap(
    [
      'begin process P',
      'begin A',
      'if x > 1 then',
      'begin',
      'wait for 1 sec',
      'end',
      'else',
      'begin',
      'wait for 2 sec',
      'end',
      'end',
      'end',
    ].join('\n'),
  );
  assert.deepEqual(parse(source).issues, []);
});

test('then begin / do begin 同行写法', () => {
  const source = wrap(
    [
      'begin process P',
      'begin A',
      'if x > 1 then begin',
      'set a to 1',
      'end',
      'while x < 10 do begin',
      'increment x by 1',
      'end',
      'end',
      'end',
    ].join('\n'),
  );
  assert.deepEqual(parse(source).issues, []);
});

test('do ... until 用 begin/end 分组', () => {
  const source = wrap(
    [
      'begin process P',
      'begin A',
      'do begin',
      'wait for 1 sec',
      'end',
      'until x > 3',
      'end',
      'end',
    ].join('\n'),
  );
  assert.deepEqual(parse(source).issues, []);
});

test('兼容 begin process system P 写法', () => {
  const model = parse('begin model m\nbegin process system P\nend\nend model\n');
  assert.deepEqual(model.issues, []);
  assert.equal(model.topBlocks[0].children[0].name, 'P');
  assert.equal(model.topBlocks[0].children[0].typeName, 'process');
});

test('语句归属最近一层块', () => {
  const model = parse(wrap('begin process P\nbegin A\nmove load to A\nend\nend'));
  const statement = model.statements.find((item) => item.keyword === 'move');
  assert.ok(statement);
  assert.equal(statement.block?.name, 'A');
});
