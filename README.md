# NovelAgt

用 SQLite 分书管理正文、草稿、设定和伏笔。让能执行命令的 AI 读取 [AGENTS.md](AGENTS.md) 和 [SOUL.md](SOUL.md) 即可接写。需要 Node.js 24，无第三方依赖和常驻服务。

```sh
node 工具/novel.mjs new 书名
node 工具/novel.mjs layer . 自定义层 设定 80
node 工具/novel.mjs draft . 第一章.txt
node 工具/novel.mjs context .
```

`.` 指当前书。`draft` 保存完整草稿，`append` 追加，均保留旧版。作者确认后用 `confirm 书 章号 版本` 定稿。原稿用 `import 原稿.txt 书名` 分章，旧版目录用 `migrate 旧书目录` 迁入。详见 [命令与档案](工具/说明.md)。

默认书库 `书架/NovelAgt.sqlite` 存储全部作品，未加密。用 `node 工具/novel.mjs backup 书架/备份.sqlite` 私下迁移。仅支持附件的 AI 可阅读写作规则及 `context` 输出。

`开发/` 存放测试与发布工具。`npm test` 运行测试，`npm run export` 按 [.gitignore](.gitignore) 导出公开副本，排除书库、备份及 Git 历史。SOUL.md 随副本公开，个人素材放本书档案。
