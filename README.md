# studio3 工博插件

工博热芯是一个嘉定校园三维能源沙盘。在校园地图上搭建液冷算力站、光伏和储热设施，连接用热建筑，调整供热顺序，观察电力消耗与余热利用的变化。

[下载 v1.0.0 完整项目包](https://github.com/XuEimy/studio3-gongbo-plugin/releases/download/v1.0.0/Studio.zip) · [阅读 PDF 图文教程](工博热芯_v2_图文使用教程.pdf)

## 本地运行

安装 Node.js 22.12 或更高版本，在仓库根目录运行以下命令。

```sh
cd heatcore-v2
npm ci
npm run dev
```

在终端显示的本地地址后加 `/home.html` 查看首页，或打开 `/index.html` 直接进入搭建式沙盘。[项目说明](heatcore-v2/README.md)包含构建和测试命令。

## 项目资料

- [交互沙盘源码](heatcore-v2/src/)
- [Blender 模型与脚本](heatcore-v2/blender/)
- [演示教程](heatcore-v2/演示教程.md)
- [地图数据与署名](heatcore-v2/public/data/README.md)
- [网站建设方案](工博热芯_从0到1网站建设方案.md) · [网站思路说明](工博热芯_网站思路说明.md) · [网站与内容思路](工博热芯_网站与内容思路.pdf)
- [完整演讲稿](工博热芯_完整演讲稿.md)
