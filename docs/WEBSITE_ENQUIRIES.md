# 官网询盘接入与验收

本期提供 Supabase 表、RLS、OPS 列表和详情页。未执行远程 migration，未部署生产环境；不包含官网 Worker、官网表单接线或邮件通知。

## 1. 手动执行 migration

在 **当前 OPS 使用的同一 Supabase 项目**中打开 SQL Editor → New query，将 `migrations/042_website_enquiries.sql` 的全文粘贴进去并 Run。该文件自带事务，可重复执行。

依赖项目现有的 `roles` 表及 `is_admin()`、`current_user_role()`、`internal_roles()` 函数（角色目录由 migration 028 提供）。无需重跑旧的角色种子，以免覆盖已有角色配置。

执行成功后应能看到 `public.website_enquiries`：

- RLS 开启，仅内部员工有 SELECT / UPDATE 策略；customer / supplier / overseas_agent 不可读改。
- anon 没有表权限；authenticated 仅有 SELECT / UPDATE，不能插入或删除。
- service_role 有 SELECT / INSERT / UPDATE，供后续 Worker 服务端写入。
- admin / sales / operator 系统角色的 `page_access` 追加 `website_enquiries`，保留原有内容。自定义角色按需在「用户角色管理」勾选「官网询盘」。

可用以下只读 SQL 检查策略和角色入口：

```sql
SELECT policyname, cmd, roles, qual, with_check
FROM pg_policies
WHERE schemaname = 'public' AND tablename = 'website_enquiries';

SELECT key, is_internal, page_access
FROM public.roles
WHERE key IN ('admin', 'sales', 'operator');
```

## 2. 本地验证

在项目根目录运行：

```sh
npm run dev -- --host 127.0.0.1 --port 5173
```

打开 `http://127.0.0.1:5173/#/website-enquiries`（端口占用时以 Vite 输出为准），使用管理员账号登录。执行 migration 后，销售/操作账号需刷新页面或重新登录以重新加载角色配置。首页顶栏和海运出口模块「基础数据维护」均有「官网询盘」入口。

如需测试数据，可在同一项目 SQL Editor 手动执行（不要在浏览器使用 service role）：

```sql
INSERT INTO public.website_enquiries
  (purpose, email, origin, destination, ready, equipment, details, page, country,
   utm_source, utm_medium, utm_campaign)
VALUES
  ('shipment', 'ops-enquiry-test@example.com', 'Ningbo', 'Felixstowe',
   '2026-12-15', '1 x 40HQ', 'OPS enquiry test - safe to delete',
   '/routes/china-to-uk/', 'GB', 'manual-test', 'test', 'ops-enquiries-qa');
```

验收：

1. 「全部」显示该记录；可搜索邮箱、内容、地点、来源或 UTM，也可筛选类型。
2. 查看详情，检查备货时间、箱型、内容及来源字段；仅查看不会自动改状态。
3. 指定负责人。若原来是「新询盘」，保存后状态变为「跟进中」。内部备注仍可单独保存，不会清掉跟进记录。
4. 在详情里「添加跟进」，时间线按时间追加一条；再改状态为「已报价 / 已成交 / 未成交 / 已归档」，对应页签里仍能找到。
5. 以 customer / supplier / overseas_agent 账号检查入口隐藏且直接路由被拦截。数据库 RLS 同样限制直接 API 读取/更新；anon/authenticated 的 INSERT 应被拒绝。
6. 列表每页 50 条，通过下一页读取后续记录；加载或保存出错时显示错误，不显示保存成功。

测试结束后可在 SQL Editor 删除这条特定测试记录：

```sql
DELETE FROM public.website_enquiries
WHERE email = 'ops-enquiry-test@example.com'
  AND utm_campaign = 'ops-enquiries-qa'
  AND details = 'OPS enquiry test - safe to delete';
```

## 3. Nana 后续修改官网 Worker

Worker 使用与 OPS 相同的 Supabase 项目，通过服务端 secret 中的 service role 写 `public.website_enquiries`（REST 路径 `/rest/v1/website_enquiries`）。密钥不得放进官网静态文件、OPS 前端或提交到 git。

字段约定：

| 字段 | 写入要求 |
| --- | --- |
| `purpose` | 必填，`shipment` 或 `intro` |
| `email` | 必填，Worker 验证并整理后写入 |
| `origin`, `destination`, `ready`, `equipment`, `details` | 可空文本；`ready` 保持文本，不强制日期格式 |
| `page`, `utm_source`, `utm_medium`, `utm_campaign`, `country` | 可空文本，由表单上下文或 Worker 提供 |
| `referrer` | 可空文本。原始 `document.referrer`（或等价 URL）。RPC 截断到 2000 字符 |
| `traffic_source` | 可空文本。归一化来源：`ai:chatgpt`、`ai:perplexity`、`ai:gemini`、`ai:copilot`、`ai:claude`、`ai:other`、`search:google`、`search:bing`、`direct`、`other`。RPC 转小写并截断到 64 字符 |
| `id`, `created_at`, `updated_at`, `status` | 默认由数据库生成；初始状态 `new`。公开提交不要传 `assigned_to` 或跟进内容 |
| `notes` | OPS 内部备注，公开提交不接收 |

流量来源列由 `migrations/043_website_enquiry_traffic_source.sql` 追加。该文件同时给 `submit_website_enquiry` 增加 `referrer`、`traffic_source` 两个默认 NULL 的参数；旧调用可以不传。写密钥校验不变。

负责人、状态流转和跟进时间线由 `migrations/044_website_enquiry_followups.sql` 追加。044 不修改 `submit_website_enquiry`。在 SQL Editor 中于 042、043 之后执行 044。状态取值为 `new`、`in_progress`、`quoted`、`won`、`lost`、`archived`；已有 `read` 会改成 `in_progress`。

Worker 应仅白名单映射公开字段，检查请求、邮箱和长度，并配置公开入口的限流/反垃圾措施。以数据库实际写入成功作为官网成功提示的条件；写入失败不能返回假成功。本期不调用邮件服务。

建议接线顺序：手动执行 migration → 本地验证 OPS → Nana 修改 Worker → 官网表单接线并端到端测试 → 按后续授权发布。
