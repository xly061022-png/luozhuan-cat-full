# 螺专猫咪档案

前端和后端运行在同一个 Node.js 服务中。压缩包同时包含可编辑的 React 源码和已经构建好的网页。数据保存在本机 SQLite 数据库，无需 Cloudflare D1、R2 或额外数据库。

## 运行

安装 Node.js 24 或更新版本。在解压后的目录运行：

```sh
npm start
```

打开 http://127.0.0.1:3001/。首次启动会创建 `data/archive.sqlite`；压缩包内没有原站线上数据。直接启动使用包内的网页成品，不用安装前端依赖。

## 改前端

源码放在 `src/`，原图放在 `public/`。修改后在项目目录运行：

```sh
npm ci
npm run build
npm start
```

前端构建输出到 `dist/`，Node.js 同时提供页面、图片和 API。后端源码在 `server.mjs`。

## 部署

把整个项目放到支持 Node.js 24 的服务器。使用包里的 `dist/`，或者在部署时执行 `npm ci` 及 `npm run build`，然后启动 `npm start`。默认监听 `127.0.0.1:3001`，可通过 `HOST` 和 `PORT` 配置。容器内可将 `HOST` 设为 `0.0.0.0`。

- 设置 `PUBLIC_ORIGIN` 为访客看到的完整源，例如 `https://cats.xuleyan.com`，由网关提供 HTTPS，并保留 Origin 和 Cookie 请求头。
- 把 `DATA_DIR` 设置为持久化目录，并备份该目录里的 SQLite 数据库。使用单个应用实例及本地磁盘或持久卷。
- 删除权限沿用提交时的浏览器身份。日常页面每 5 秒同步其他访客的照片和弹幕。
- 新部署需单独配置域名。原站数据库和照片没有自动迁移。

