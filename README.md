# Debian 中文社区首页

Debian 中文社区（<https://www.debiancn.org/>）的首页源码。页面通过 XSLT 将 XML 内容渲染为静态 HTML，新闻与安全更新由 RSS 自动生成。

## 特性

- **现代化视觉**：卡片式布局、流体排版（`clamp()`）、CSS Grid、柔和阴影与品牌色阶。
- **响应式**：移动端折叠菜单、流式布局、安全区适配（`env(safe-area-inset-*)`）。
- **日夜模式**：跟随系统 `prefers-color-scheme`，并提供手动切换按钮；选择保存在 `localStorage`。
- **现代浏览器能力**：CSS 自定义属性、`color-scheme`、`backdrop-filter`、`:focus-visible`、`prefers-reduced-motion`、`prefers-contrast`、`<time>` 语义化日期。
- **全仓库软件包搜索**：软件源页导航栏支持按包名搜索全部社区仓库，结果来自站点的 `/info/*.json`，选中后跳转到包所在目录；索引在 `localStorage` 中缓存 12 小时。
- **软件包列表页**：独立页面按发行套件列出全部二进制包及其当前版本，并显示社区维护的上游版本表。
- **可访问性**：跳转链接、ARIA 状态、键盘可达、足够的颜色对比度。
- **无外部依赖**：不依赖 CDN 或第三方 CSS/JS，可完全离线构建。

## 目录结构

```
.
├── index.xml            # 首页内容
├── repo.xml             # 软件源页面内容
├── packages.xml         # 软件包列表页面片段内容
├── packages-upstream.json # 上游当前版本表（由社区维护）
├── privacy-terms.xml    # 隐私政策与服务条款
├── templates/
│   ├── framework.xsl    # 页面框架（head / 页头 / 导航 / 页脚）
│   ├── packages.xsl     # 软件包列表片段输出（被 repo 框架包裹）
│   └── index.xsl        # 首页 RSS 渲染
├── scripts/
│   └── update-upstream.py # 从 Arch / AUR / GitHub 更新上游版本表
├── css/
│   ├── base.css         # 设计令牌、重置、布局、页头、导航、页脚、主题
│   ├── index.css        # 首页样式
│   ├── repo.css         # 软件源页样式
│   └── github-corner.css
├── js/
│   ├── theme.js         # 日夜模式切换
│   ├── navbar.js        # 移动端菜单
│   ├── repo.js          # 软件源页：文件列表 + 软件包搜索
│   ├── packages.js      # 软件包列表页：读取 Packages 索引并渲染表格
│   └── tab.js           # 首页标签页
├── images/              # Logo、图标与 favicon
└── rss/                 # 构建时自动下载的 RSS 源（不纳入版本库）
```

## 构建

需要 `xsltproc`、`wget` 与 GNU `make`：

```sh
make
```

生成的 `index.html`、`repo.html`、`packages.html`、`privacy-terms.html` 默认使用相对路径（`STATIC_ROOT=.`）。若需部署到静态子目录，可指定 `STATIC_ROOT`：

```sh
make STATIC_ROOT=static.debiancn.org
```

本地预览：

```sh
python3 -m http.server 8000
# 打开 http://127.0.0.1:8000/index.html
```

## 自动更新

通过 `debiancn/debiancn.org` 仓库的 GitHub Action 实现自动更新：每天 UTC 23:00 拉取本仓库代码并运行 `make`，把生成的 `index.html` 与 `privacy-terms.html` 推送至网站仓库。

-  Debian 新闻：<https://www.debian.org/News/news>
- 安全公告：<https://www.debian.org/security/dsa>
- 社区论坛新闻：<https://forums.debiancn.org/c/5-category.rss>

## 软件包搜索

软件源页导航栏的搜索框会按包名搜索社区仓库中的全部软件包。前端先读取 `/info/codename.json`，再加载其中列出的每个 `/info/<codename>.json`，因此仓库里有几个套件搜索就覆盖几个套件。

这些文件由仓库服务器上的 `custodian` 定时生成（结构为 `{"main": {"amd64": [...]}}`）。前端首次搜索时才加载，按包名去重后只保留“包名 → 目录”，并缓存到 `localStorage`（键名 `debiancn-repo-search-v2`，有效期 12 小时）。搜索结果选中后跳转到 `pool/main/...` 下对应的包目录，`-dbgsym`/`-dbg` 调试包会被隐藏。

站点外的本地预览没有 `/info/*.json`，搜索会提示“全仓库搜索暂不可用”。

## 软件包列表页

软件源页“常用链接”中的“软件包列表”指向独立的 `packages.html`。页面本身只输出内容片段，由仓库服务器用与自动索引页面相同的 `repo-header.html` / `repo-footer.html` 包裹，因此 head、页头和页脚与 repo 页保持一致。页面会读取：

- `/info/codename.json`：发现当前存在的发行套件；
- `/info/<codename>.json`：读取每个套件的 `Packages` 数据，得到包名、版本、架构和描述；
- `https://debiancn.org/packages-upstream.json`：由每日 GitHub Action 发布的上游当前版本表；
- `/.theme/packages-upstream.json`：上者不可用时的本地回退。
- `/info/downloads.json`：由 `custodian download-stats` 生成的 APT 下载量统计；文件不存在时“下载量”列显示“—”。

页面按包名合并数据，显示 `/info/codename.json` 中实际存在的套件的版本（同一套件存在多个版本时会全部列出），以及上游当前版本、“最新”状态和 APT 下载量。`✔` 表示仓库最高版本不低于上游当前版本，`✘` 表示上游有更新。“下载量”列显示该包从开始统计起的累计完成下载数，鼠标悬停可看成功请求数和统计范围；它只包含源站 nginx 日志中由 APT 客户端完成的下载，不包含浏览器、爬虫、手动下载和镜像站流量。它还会显示 `-dbgsym`/`-dbg` 调试符号包，可以通过复选框隐藏；筛选框可以按包名、描述或主页过滤。

片段内的样式会隐藏包裹层的“文件列表”标题和右侧栏，只保留单栏的软件包列表；`packages.js` 还会把浏览器标题、canonical 和描述改为软件包列表页。独立预览页由 `repo-header.html` + `packages.html` + `repo-footer.html` 拼装。

上游版本表的源文件是 `packages-upstream.json`，格式如下：

```json
{
  "updated": "2026-12-25",
  "note": "上游版本参考各项目官方发布、Arch Linux 官方仓库与 AUR 等公开渠道。",
  "packages": {
    "code": "1.151.1"
  }
}
```

`scripts/update-upstream.py` 会从 Arch Linux 官方仓库、AUR、GitHub Releases/Tags 获取版本。它只在新版本高于当前值时更新，网络失败时保留原值；`-dbgsym`/`-dbg` 包跟随其基础包，没有自动来源的包保留手动维护值。手动执行：

```sh
make update-upstream
```

脚本会先合并线上已发布的 `packages-upstream.json`，再与上游源比较；某个源临时不可用时会保留已有值。本地检查变化而不写文件可以运行 `python3 scripts/update-upstream.py --dry-run`。

每日自动更新已接入 `debiancn.org/.github/workflows/static.yml`：在 `make` 之后运行该脚本，把生成的 `packages-upstream.json` 提交到 `debiancn.org` 仓库根目录。页面优先读取 `https://debiancn.org/packages-upstream.json`。因为 workflow 运行在 `debiancn.org` 仓库，自动更新发布在 `debiancn.org`，不会回写 `debian-home` 的源文件；源文件仍作为种子和本地回退使用，也可以手动修改。若要让 Action 回写 `debian-home`，需要额外配置有该仓库写权限的 PAT。

服务器上通常以 `STATIC_ROOT=/.theme` 构建：

```sh
make STATIC_ROOT=/.theme packages.html
```

构建出的 `packages.html` 是片段，由服务器包裹后使用；`repo-header.html` / `repo-footer.html` 目标也依赖它。如果页面要直接通过 `/packages.html` 访问，需要把它复制到 aptly 的公共根目录（与 `info/` 同级）；`.theme` 中的 `packages-upstream.json` 作为本地回退仍可用。若只放在 `.theme` 内，则链接应改为 `/.theme/packages.html`。

## 主题

页面默认跟随操作系统的深浅色设置。点击页头右侧的太阳/月亮按钮可手动切换，选择会写入 `localStorage`（键名 `debiancn-theme`），下次访问时生效。

## License

GPL-3+
