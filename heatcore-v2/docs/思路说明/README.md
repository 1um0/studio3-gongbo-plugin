# 网站与内容思路说明（PDF 源文件）

- `index.html`：文档正文（中文排版、A4）。
- `img/`：全部配图。网站截图由 `scripts/dev/doc_shots.mjs` 按 `steps/` 里的步骤自动截取；Blender 渲染图、改版前后的对比图从 `blender/` 和早期截图里整理而来。
- `print_pdf.mjs`：用无界面 Chrome 把 `index.html` 打印成 PDF。

重新生成（在 `heatcore-v2/` 下，开发服务器开着）：

```sh
node scripts/dev/doc_shots.mjs http://127.0.0.1:5173/home.html 1440 900 1.5 docs/思路说明/img docs/思路说明/steps/steps_home.json
node docs/思路说明/print_pdf.mjs "$PWD/docs/思路说明/index.html" ../工博热芯_网站与内容思路.pdf
rm -rf .cdp-profile
```
