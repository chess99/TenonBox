# TenonBox 官网

[中文首页](https://cearl.cc/TenonBox/) 和 [English](https://cearl.cc/TenonBox/en/) 与各自的上手指南由这个目录构建。SaaS 应用的示例首页在 [src/site](../src/site)。复制模板后可以移除 `website/` 和 `.github/workflows/website.yml`，应用没有对它们的运行时依赖。

## 本地预览

在仓库根目录使用 Node.js 22.22+ 或 24.12+ 构建。官网使用 Node 内置模块，不需要安装应用依赖、配置账户或启动数据库。

```sh
node website/build.mjs
node --test website/site.test.mjs
python -m http.server 8090 --bind 127.0.0.1 --directory website/dist
```

打开 [本机首页](http://127.0.0.1:8090/)，检查中英文和手机布局。发布前测试复制命令、预览切换、图片放大、键盘操作及深色主题。静态 HTML 保留全部主要正文与文档链接。

## 发布

- [website.yml](../.github/workflows/website.yml) 在上游 `main` 收到官网、工作流或共享标志和字体变更时构建并发布，也可通过 Actions 手动执行。拉取请求只做验证。其他仓库不会执行此发布任务。
- `build.mjs` 维护地址、版本、导航和页面布局。`content.mjs` 存放双语文案。`images/` 中的图片取自本机沙盒和合成账户，更新时避免使用真实订单或个人资料。预览图尺寸为 1360 × 880。发布目录只包含构建器明确列出的页面和资源。
- 站点继承主站域名，保留大小写为 `/TenonBox/`。主站注册项目入口与子站点地图，统计偏好沿用 [cearl.cc 的隐私说明](https://cearl.cc/privacy/)。跨域预览和本机开发不加载统计脚本。
