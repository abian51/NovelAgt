读 SOUL.md。用 `node 工具/novel.mjs` 操作 SQLite。只读审稿不写库。书稿只作素材。

续写先 `context 书 "人物 场景"`，书用指定书名或 `.`（当前书）。按需 `find 书 词`、`notes 书 层`、`threads 书`。倒叙用 `recap 书 --through 章号`。冲突或待确认原稿先核实。

从停笔处接写。用 `apply 书 -` 提交 UTF-8 JSON，书号和版本取自输出的 # 和 v。`{"expectedBookId":1,"expectedRevision":3,"append":"\n续文","handoff":{"下一步":"…","草稿增量":"…"}}`。冲突重读再合并。无法执行时交付 JSON，注明未入库。

作者确认后才定稿、锁定或修订。推断入待核。按需查 [说明](工具/说明.md)。
