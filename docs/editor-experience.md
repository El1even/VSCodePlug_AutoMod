# 编辑器体验：从“单词高亮”到语言感知

0.1.x 只做了两件事：TextMate 高亮与静态诊断。光标高亮、补全、回车缩进全部落在 VS Code 的通用默认行为上，
而这些默认行为是为自然语言式的“单词”设计的，不是为 AutoMod 的块结构设计的。0.2.0 把这一层补上。

## 症状与根因

| 症状 | 表面原因 | 实际根因 |
|---|---|---|
| 光标停在单词上，全文相同单词都亮 | VS Code 默认 occurrences highlight | 扩展没有 `DocumentHighlightProvider`，只能由编辑器按“相同文本”猜 |
| `/* … */` 跨行失效 | 语法里是一条 `match` 规则 | TextMate 的 `match` 逐行执行，`[\s\S]` 并不能跨行；必须用 `begin`/`end` |
| `all loads satisfying`、`sec`、`load list first` 不亮 | 关键字表缺词 | 关键字表是**单词表**，没有“短语层”和“单位层”；帮助里的产生式本来就有多词成分 |
| 补全把写过的语句都联想出来 | VS Code word-based suggestions | 没有补全提供者时，编辑器只能从文档里收集单词 |
| `if` 回车自动缩进 | `indentationRules.increaseIndentPattern` 含 `if/while/for` | 缩进规则只认识“行”，不认识 `if … then` 需要 `begin` 分组 |

## 分层

```
spec.ts            词法/语法/短语/单位/内建函数（唯一事实源）
   │
   ├── grammar/build.ts   → tmLanguage（高亮）
   ├── lexer/parser/symbols → 诊断与符号表
   └── features/*          → 编辑器行为（纯逻辑，可单测）
          ├── highlights.ts  begin/end 配对 + 已声明名字
          ├── completion.ts  前缀与上下文判断
          ├── enter.ts       if/while 行末生成 begin…end
          └── register.ts    转成 VS Code Provider / Command
```

关键点：`features/*` 里不出现 `vscode`，输入是 `source + offset`，输出是 offset 区间或待插入文本；
`register.ts` 只做 Position/Range 转换。这样编辑器行为可以像词法、规则一样被 `node:test` 覆盖。

## 决策

- **关掉内置的两种“猜”**：`editor.wordBasedSuggestions=false`、`editor.occurrencesHighlight=off`，
  改为语言自己回答“这个位置该亮什么”。
- **只高亮有依据的东西**：`begin`/`end` 用栈配对；名字要么已声明/已作为块名出现，要么符合
  AutoMod 命名约定（`V_`/`A_`/`Q_`/`R_`/`L_`…），才参与同名高亮；普通关键字不参与。宁可少亮，不乱亮。
- **补全只给封闭集合**：关键字、固定搭配、单位、内建函数、本文件声明的名字。不索引文档里的任意单词。
- **回车用命令而不是 onEnterRules**：`onEnterRules.appendText` 只能追加文本，无法把光标放进
  `begin`/`end` 中间；自定义命令可以精确设置插入文本与光标位置。
- **Enter 永远换行**：`editor.acceptSuggestionOnEnter=off`，补全用 `Tab` 接受。这样
  `if … then` 行末的回车不会被补全弹窗截走。
- **短语表来自帮助，不靠感觉**：`all loads satisfying`、`load list first`、`current value`、
  `sec/min/hr` 等均取自 Actions 页的 Syntax/Examples。

## 已知边界

- 同名高亮暂不做作用域过滤：两个过程里同名的 `V_x` 会一起亮。下一步可按 `scopeOf(block)` 过滤。
- 补全不理解语句位置：在表达式中间也会给出关键字候选，靠前缀过滤收敛。
- 回车成块只处理行末（`then`/`do`/`else` 之后）；带行尾注释仍会成块，同行已有 `begin` 时不介入。
- 仍是 TextMate + 本地分析，不是语言服务器；跨文件、类型推导不在本版范围。
