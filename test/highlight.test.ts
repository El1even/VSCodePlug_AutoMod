import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INITIAL, Registry, parseRawGrammar } from 'vscode-textmate';
import type { IToken } from 'vscode-textmate';
import * as oniguruma from 'vscode-oniguruma';

const grammarPath = join(__dirname, '..', '..', 'syntaxes', 'automod.tmLanguage.json');

let registryPromise: Promise<Registry> | undefined;

async function getRegistry(): Promise<Registry> {
  if (!registryPromise) {
    registryPromise = (async () => {
      const wasmPath = require.resolve('vscode-oniguruma/release/onig.wasm');
      const wasm = readFileSync(wasmPath);
      const buffer = wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer;
      await oniguruma.loadWASM(buffer);
      return new Registry({
        onigLib: Promise.resolve({
          createOnigScanner: (sources: string[]) => new oniguruma.OnigScanner(sources),
          createOnigString: (value: string) => new oniguruma.OnigString(value),
        }),
        loadGrammar: async (scopeName: string) => {
          if (scopeName !== 'source.automod') {
            return null;
          }
          return parseRawGrammar(readFileSync(grammarPath, 'utf8'), grammarPath);
        },
      });
    })();
  }
  return registryPromise;
}

const scopeOf = (tokens: IToken[], line: string, index: number): string => {
  const token = tokens.find((item) => item.startIndex <= index && index < item.endIndex);
  assert.ok(token, `位置 ${index}（${line}）没有 token`);
  return token.scopes[token.scopes.length - 1];
};

async function tokenize(line: string): Promise<IToken[]> {
  const registry = await getRegistry();
  const grammar = await registry.loadGrammar('source.automod');
  assert.ok(grammar, '语法未能加载');
  return grammar.tokenizeLine(line, INITIAL).tokens;
}

/** 逐行 tokenize，保留跨行规则状态（块注释必须这样测）。 */
async function tokenizeLines(lines: readonly string[]): Promise<IToken[][]> {
  const registry = await getRegistry();
  const grammar = await registry.loadGrammar('source.automod');
  assert.ok(grammar, '语法未能加载');
  let stack = INITIAL;
  return lines.map((line) => {
    const result = grammar.tokenizeLine(line, stack);
    stack = result.ruleStack;
    return result.tokens;
  });
}

test('语法能被 vscode-textmate 加载（Oniguruma 正则合法）', async () => {
  const tokens = await tokenize('begin process P');
  assert.ok(tokens.length > 0);
});

test('begin + 系统类型 + 块名着色', async () => {
  const line = 'begin process P';
  const tokens = await tokenize(line);
  assert.equal(scopeOf(tokens, line, line.indexOf('begin')), 'keyword.control.automod');
  assert.equal(scopeOf(tokens, line, line.indexOf('process')), 'keyword.other.system-type.automod');
  assert.equal(scopeOf(tokens, line, line.indexOf(' P') + 1), 'entity.name.type.automod');
});

test('逻辑块名与声明着色', async () => {
  const line = 'begin P_station';
  const tokens = await tokenize(line);
  assert.equal(scopeOf(tokens, line, line.indexOf('P_station')), 'entity.name.function.automod');

  const declaration = 'integer var_count';
  const declTokens = await tokenize(declaration);
  assert.equal(
    scopeOf(declTokens, declaration, declaration.indexOf('integer')),
    'storage.type.automod',
  );
  assert.equal(
    scopeOf(declTokens, declaration, declaration.indexOf('var_count')),
    'variable.other.declaration.automod',
  );
});

test('注释、字符串、数字、内建函数着色', async () => {
  const comment = '// note here';
  assert.equal(
    scopeOf(await tokenize(comment), comment, comment.indexOf('note')),
    'comment.line.automod',
  );

  const string = 'print "hello"';
  assert.equal(
    scopeOf(await tokenize(string), string, string.indexOf('"hello"')),
    'string.quoted.double.automod',
  );

  const number = 'wait for 12.5 sec';
  assert.equal(
    scopeOf(await tokenize(number), number, number.indexOf('12.5')),
    'constant.numeric.automod',
  );

  const builtin = 'set x = random()';
  assert.equal(
    scopeOf(await tokenize(builtin), builtin, builtin.indexOf('random')),
    'support.function.automod',
  );
});

test('语句关键字着色', async () => {
  const line = 'move load to P_station';
  const tokens = await tokenize(line);
  assert.equal(scopeOf(tokens, line, line.indexOf('move')), 'keyword.control.automod');
  assert.equal(scopeOf(tokens, line, line.indexOf('to')), 'keyword.control.automod');
});

test('块注释跨行着色（begin/end 规则）', async () => {
  const lines = ['/* 第一行', '   第二行仍是注释', '*/ set V_x to 1'];
  const tokens = await tokenizeLines(lines);
  assert.equal(scopeOf(tokens[1], lines[1], lines[1].indexOf('第二行')), 'comment.block.automod');
  assert.equal(scopeOf(tokens[2], lines[2], lines[2].indexOf('*/')), 'punctuation.definition.comment.end.automod');
  assert.equal(scopeOf(tokens[2], lines[2], lines[2].indexOf('set')), 'keyword.control.automod');
});

test('多词固定搭配着色', async () => {
  const line = 'order all loads satisfying A_Type = 7 from OL_Wait to continue';
  const tokens = await tokenize(line);
  assert.equal(scopeOf(tokens, line, line.indexOf('all')), 'keyword.control.automod');
  assert.equal(scopeOf(tokens, line, line.indexOf('satisfying')), 'keyword.control.automod');
});

test('load list first 与 current value 短语着色', async () => {
  const line = 'set V_count to V_x(thePhotoeye load list first A_lane)';
  const tokens = await tokenize(line);
  assert.equal(scopeOf(tokens, line, line.indexOf('load')), 'keyword.control.automod');
  assert.equal(scopeOf(tokens, line, line.indexOf('first')), 'keyword.control.automod');

  const value = 'set V_y to V_z current value';
  const valueTokens = await tokenize(value);
  assert.equal(scopeOf(valueTokens, value, value.indexOf('current')), 'keyword.control.automod');
  assert.equal(scopeOf(valueTokens, value, value.indexOf('value')), 'keyword.control.automod');
});

test('属性量词 current/average 等着色为 qualifier', async () => {
  const line = 'set V_x to average count';
  const tokens = await tokenize(line);
  assert.equal(scopeOf(tokens, line, line.indexOf('average')), 'keyword.other.qualifier.automod');
});

test('satisfying 单独出现也着色', async () => {
  const line = 'order 3 loads satisfying A_Type = 7';
  const tokens = await tokenize(line);
  assert.equal(scopeOf(tokens, line, line.indexOf('satisfying')), 'keyword.control.automod');
});

test('inc/dec 缩写与路径距离短语着色', async () => {
  const line = 'inc V_i by 1';
  const tokens = await tokenize(line);
  assert.equal(scopeOf(tokens, line, line.indexOf('inc')), 'keyword.control.automod');

  const pathLine = 'set V_d to V_a path distance to V_b';
  const pathTokens = await tokenize(pathLine);
  assert.equal(
    scopeOf(pathTokens, pathLine, pathLine.indexOf('path')),
    'keyword.control.automod',
  );
});

test('choose/order 的 among/whose/minimum 着色', async () => {
  const line = 'choose a queue from among Q_1 whose current loads is minimum';
  const tokens = await tokenize(line);
  assert.equal(scopeOf(tokens, line, line.indexOf('among')), 'keyword.control.automod');
  assert.equal(scopeOf(tokens, line, line.indexOf('whose')), 'keyword.control.automod');
  assert.equal(scopeOf(tokens, line, line.indexOf('minimum')), 'keyword.control.automod');
});

test('时间单位 sec/min/hr 着色', async () => {
  for (const unit of ['sec', 'min', 'hr']) {
    const line = `wait for 10 ${unit}`;
    const tokens = await tokenize(line);
    assert.equal(
      scopeOf(tokens, line, line.indexOf(unit)),
      'keyword.other.unit.automod',
      `${unit} 应高亮为时间单位`,
    );
  }
});
