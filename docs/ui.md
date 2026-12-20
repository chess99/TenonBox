# 界面：主题、组件和页面区块

界面使用 Tailwind CSS v4 的 Vite 插件、项目内维护的 shadcn/ui（Base UI 风格）组件，以及系统字体。本地安装根锁文件即可构建，浏览器不加载公共 CDN、字体服务或运行时样式生成器。

- **主题**：`src/styles/globals.css` 提供背景、纸面、正文、辅助文字、朱红动作色、装饰标记、分隔线和焦点环。动作色比装饰朱红更深，以便白字按钮可读；暗色模式沿用根元素 `data-theme="dark"`。页面使用 `bg-background`、`bg-card`、`text-foreground`、`text-muted-foreground`、`border-border` 等语义类。
- **基础组件**：`src/components/ui` 不读取业务状态，不自行发请求。按钮用 `Button`；导航链接复用 `buttonVariants`，保留链接和浏览器原生导航行为。输入框要有可访问的标签；仅图标按钮要有本地化的名称。
- **组合区块**：`src/components/blocks` 放导航、纸面文档、版画等组合；页面保留权限、数据、语言和操作逻辑。公开正文和链接在无 JavaScript 时仍可读。登录、支付、授权等判断不放进通用组件。
- **复合控件**：`DialogContent` 要求 `title` 与 `closeLabel`；触发器使用 `DialogTrigger`，或由调用方管理打开状态。`SelectTrigger` 使用关联标签，选项放在 `SelectContent` 中。`TabsList` 标明用途，`TabsTrigger` 与 `TabsContent` 的值配对。跨路由跳转使用有 `aria-current` 的链接，页面内的面板切换才使用 Tabs。
- **分发**：新增文件须在 `cli/files.mjs` 登记；业务专属引用遵循模块裁剪标记。维护包和生成项目都从各自的根锁文件构建。基础类按源码使用情况生成，勿拼接 `bg-${color}` 一类的动态工具类。

既有页面暂时在兼容区内渲染。`data-ui="modern"` 可结束外层兼容作用域；不应在新页面中沿用 `.stack`、`.card` 等旧规则。最后一批路由、弹窗和生成预设转换并验收后，再删除兼容作用域、样式文件和对应清单项。
