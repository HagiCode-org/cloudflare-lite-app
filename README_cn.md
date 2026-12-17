# cloudflare-lite-app

[English](./README.md)

用于验证"完全在 Cloudflare 上搭建带数据库的轻量级应用"这一方案的仓库。

应用的运行、数据存储与部署都放在 Cloudflare 平台内，不依赖其他云服务。仓库的主要用途是验证这套组合是否足够支撑简单应用，并沉淀可复用的做法。

## 目标

- 验证只用 Cloudflare 能否搭建带数据库的轻量级应用
- 记录搭建、部署与使用过程中的结论和注意事项

## 当前内容：一个工单系统

面向 50 人以内的小团队，全部运行在 Cloudflare 的 Free 计划内。

| 部分 | 选型 |
| --- | --- |
| 前端 | Vite + React，作为 Workers Static Assets 提供 |
| 后端 | Hono，跑在同一个 Worker 里（只有 `/api/*` 会执行 Worker 代码） |
| 数据库 | D1（`users`、`tickets`、`comments`） |
| 登录 | Cloudflare Access，身份提供方用 GitHub（也可加 Google） |
| 权限 | 应用自己控制：Worker 验证 Access 的 JWT，取出邮箱，`ADMIN_EMAILS` 里的邮箱是管理员，其他人是普通用户 |

- 普通用户：提交工单、查看自己的工单、评论。
- 管理员：查看所有工单（可按状态筛选）、修改状态、回复。
- 别人的工单对普通用户返回 404，不泄露工单编号是否存在。
- 管理员可以点"View as user"，以普通用户的视角使用应用，点"Back to admin view"返回。这个切换由服务端的 `view_as` Cookie 实现，只能降低角色，不能提升；切换期间管理员看不到别人的工单，也不能改状态。
- "Sign out"通过 `/cdn-cgi/access/logout` 结束 Cloudflare Access 的登录会话，但不会退出 GitHub，所以重新访问可能直接又登录了。要换 GitHub 账号，需要同时退出 GitHub。

### 目录

```
src/worker/   Hono API 与 Access JWT 校验（auth.ts）
src/client/   React 前端
migrations/   D1 迁移
test/         JWT 校验的单元测试
wrangler.jsonc
```

### 本地开发

```bash
pnpm install
cp .dev.vars.example .dev.vars        # DEV_MODE=true 时才信任 X-Dev-User 头，绝不要在线上设置
pnpm db:migrate:local
pnpm dev                              # http://localhost:5173
pnpm test
```

本地没有 Access，所以 `DEV_MODE=true` 时用 `DEV_USER_EMAIL` 模拟登录，用请求头 `X-Dev-User: alice@example.com` 切换成另一个人，例如：

```bash
curl -H 'X-Dev-User: alice@example.com' http://localhost:5173/api/me
```

### 上线

已部署到 `tickets.hagicode.com`（自定义域名，`workers_dev` 已关闭），D1 数据库 `cloudflare-lite-app` 已创建并迁移。未登录访问任何路径都会被 Access 重定向到登录页。

- Access 只允许 GitHub 登录（这个应用不允许邮箱验证码），策略只允许指定邮箱。GitHub 返回的主邮箱必须在名单里。
- 新账号配置 GitHub：先在 GitHub 建 OAuth App（回调 `https://<team>.cloudflareaccess.com/cdn-cgi/access/callback`），再到 Zero Trust 添加 GitHub 身份提供方，并把它加到 Access 应用的 `allowed_idps`。
- `ADMIN_EMAILS` 是 Worker 的 secret，不写在仓库里：`npx wrangler secret put ADMIN_EMAILS`。
- 部署：`wrangler login` 后执行 `pnpm deploy`。用 `cf deploy` 需要先迁移到 `cloudflare.config.ts`，和 Vite 插件 1.x 不兼容。

### 数据库操作提醒

线上 D1 里是真实数据。下面几个操作做错了会直接影响线上，先读完再动手。

| 操作 | 风险 | 做之前 |
| --- | --- | --- |
| `cf d1 delete <uuid>` | 整个数据库连同数据立即删除，没有回收站，Time Travel 也随库一起消失 | 先导出一份备份；在 `cf d1 delete` 之前向负责人确认数据库名和 `uuid`（线上库叫 `cloudflare-lite-app`） |
| `pnpm db:migrate:remote` / `cf d1 migrations apply <uuid>` | 迁移在线上库执行，执行期间库可能短暂不可用；`DROP`、`ALTER`、改约束的迁移无法自动撤销 | 先在本地用 `pnpm db:migrate:local` 跑一遍；先记下 Time Travel 恢复点：`cf d1 time-travel get-bookmark <uuid>`；只往前写新文件，不改已执行过的 `migrations/*.sql` |
| 任何带 `--remote` 的 `wrangler d1` 命令 | 直接读写线上库 | 确认命令里有没有 `--remote`；平时只用 `--local` |
| `cf d1 query <uuid> --sql "UPDATE/DELETE ..."` | 直接改线上数据 | 一定带 `WHERE`，先用同条件的 `SELECT` 看影响的行数 |

出错后的恢复：Time Travel 可以把库恢复到过去的时间点（Free 计划保留 7 天，付费 30 天，以官方文档为准）：

```bash
cf d1 time-travel get-bookmark <uuid>                 # 当前位置，操作前先记下
cf d1 time-travel restore <uuid> --bookmark <书签>      # 或 --timestamp <ISO 8601 时间>；恢复前先加 --dry-run
```

目前还没有长期备份。超过保留期的数据无法找回。

`ACCESS_TEAM_DOMAIN` 和 `ACCESS_AUD` 为空且没开 `DEV_MODE` 时，Worker 会拒绝所有请求（fail closed），不会退回到信任请求头。

## 许可证

本项目使用 [Apache-2.0](./LICENSE) 许可证。
