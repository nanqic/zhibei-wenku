# 项目开发规范

本文件作为本仓库面向所有 AI 编程工具的唯一规范源。

## 工程原则

1. **避免冗余（DRY）**：相同或高度相似的 UI 结构、样式片段、数据转换或业务逻辑（出现 2 处及以上且职责一致时），必须抽离为公共组件（`src/components/`）或共享工具模块（`src/utils/`），禁止复制粘贴维护多份。
2. **高内聚**：单个组件或模块只围绕一个清晰职责组织代码，把自身相关的结构、样式与内部细节封装在一起，对外只暴露简洁、语义化的 Props / 接口。
3. **低耦合**：公共组件只依赖最小必要输入，不硬编码特定页面状态或反向耦合调用方；避免过度抽象，不为一次性差异强行堆砌复杂分支。
4. **同步清理**：抽离复用后，及时清理调用方不再使用的导入、样式或死代码。

## 代码组织与单文件规模规范（300 行原则）

1. **单文件行数上限（300 行）**：
   - 所有**新建的代码文件**（`.ts` / `.js` / `.mjs` / `.astro` / `.css`）原则上不得超过 **300 行**（ESLint 已按忽略空行与注释口径开启 `max-lines` 硬拦截）。
   - `src/` 外的离线脚本与根目录 JS/MJS 配置文件（如 `scripts/`、`*.mjs`）不纳入 ESLint 校验。
   - 单个函数建议控制在 **80 行以内**；逻辑复杂时按职责拆分子函数或独立模块。
2. **存量超标文件冻结增长**：
   - 严禁向超过 300 行的文件继续追加新的业务功能或工具方法。
   - 新增扩展逻辑必须独立建小而精的子模块并按需导入；后续改动相关区域时顺手拆分。
   - 当前冻结清单：**已清空（0 个）**，全仓所有代码文件均已控制在 300 有效行以内。
3. **Astro 脚本外置**：
   - `.astro` 文件专注服务端数据准备与模板结构。
   - 复杂客户端交互（超过约 80 行或涉及多块状态管理）一律抽离到 `src/utils/`（或 `src/lib/`）下的独立 `.ts` 模块，页面内只保留极简调用入口。
4. **模块化与数据分离**：
   - 避免创建“大而全”的垃圾桶式 util 文件，关联性强的功能按领域独立建文件或子目录。
   - 静态映射表、规则数据与业务逻辑分离，避免混写在同一个大文件中。

## 目录与配置/常量约定

- **`src/content.config.ts`**：Astro Content Layer 集合与 Schema 的唯一配置源。
- **`src/components/`**：公共 UI 组件（例如 `BookCard.astro`、`BookshelfHero.astro`、`Breadcrumb.astro`、`SeriesSiblings.astro`、`ChapterDrawer.astro`、`ChapterNav.astro`、`ReaderToolbar.astro`）。
- **`src/layouts/`**：基础页面布局（例如 `BaseLayout.astro`）。
- **`src/utils/`**：公共工具与客户端交互模块（例如 `content.ts`、`bookshelf.ts`、`bookshelf-filter.ts`、`reader-prefs.ts`、`reading-progress.ts`）。
- **`src/styles/reader-tokens.css`**：全局阅读主题 Token、动效曲线与典籍正文排版（`.prose`）的唯一定义源。
- **`scripts/`**：电子书转换脚本（`convert.mjs`、`convert-chm.mjs`、`convert-epub.mjs`）及模块化子目录 `scripts/lib/`（`book-converter.mjs` 聚合导出、`converter-config.mjs`、`html-parser.mjs`、`markdown-render.mjs`、`book-output.mjs`、`epub-toc.mjs`）。
- **自动生成数据**：`src/content/` 与 `public/books/` 由转换脚本生成，不计入 300 行限制，禁止手工编辑。

## UI 与样式规范

1. **语义化主题 Token**：
   - 颜色统一使用 `src/styles/reader-tokens.css` 定义的 CSS 变量（`--bg-page`、`--bg-surface`、`--bg-subtle`、`--bg-glass`、`--text-main`、`--text-muted`、`--border-color`、`--border-strong`、`--accent-color`、`--accent-soft`、`--accent-ink`、`--backdrop-scrim`、`--shadow-sm`、`--shadow-md`、`--shadow-lg`），确保 `light` / `sepia` / `green` / `dark` 四套主题表现一致。
   - 禁止在组件或页面样式中随意硬编码十六进制色值（主题色预览色块除外）。
2. **统一排版、圆角与动效体系**：
   - 排版统一使用 `--font-serif`、`--font-kai`、`--font-sans`、`--reader-font-family`、`--reader-font-size`、`--reader-line-height`、`--reader-max-width`。
   - 圆角统一使用 `--radius-sm`（6px）、`--radius-md`（10px）、`--radius-lg`（14px）以及正圆 / 胶囊 `9999px`（`50%`），禁止随意写死零散像素圆角。
   - 动效统一显式指定过渡属性并使用 `--ease-out` / `--ease-in-out` / `--ease-drawer`，禁止使用 `transition: all`；悬停位移动效包裹在 `@media (hover: hover) and (pointer: fine)` 中。

## 验证要求

- 改动代码后运行 `pnpm lint`、`pnpm check` 与 `pnpm build` 验证（Windows PowerShell 禁止运行 `pnpm.ps1` 时，改用 `pnpm.cmd`）。
