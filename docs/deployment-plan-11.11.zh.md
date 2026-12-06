# 院内 11.11 服务器部署计划（知识库插件 1.2.22）

> 约束：本地**不能直连** 11.11 服务器。所有内网操作由院内同事/驻场按本计划执行；本地只负责打离线制品、校验和、回执核对。
>
> 范围：只涉及 `dsh-knowledge-base-local` 插件和知识库数据，不含 MDT/护理等其他插件。

## 0. 一句话

**插件包 + 干净的知识库根目录 + settings 模板 + 校验和**，通过院内认可的离线通道（U 盘/堡垒机/制品库）转运到 11.11；院内执行「备份 → 装插件 → 放知识库 → 改 rootDir → 重启 → 验收」，本地不远程操作。

## 1. 先确认的 6 件事（决定下面的路径）

1. 11.11 上跑的是 DSH 的哪种形态：**desktop / web / headless**？对应 profile 名是什么？
2. `DSH_HOME` 是什么？（例如 `/root/.xruns-harness/default` 或 `/home/dsh/.xruns-harness/default`）
3. 知识库根目录目标路径？（建议固定，如 `/opt/dsh-kb`，不要放在用户下载/临时目录）
4. 是单实例共享，还是每位医生本机各一份？
5. 是否启用加密/RBAC？（当前语料未加密；启用则要迁移 key ring 和口令）
6. 离线通道是什么：U 盘、堡垒机上传、内网制品库？是否需要审批/校验和回执？

> 以下步骤用 `PROFILE=desktop`、`DSH_HOME=/root/.xruns-harness/default`、`KB_ROOT=/opt/dsh-kb` 作为占位，按实际替换。

## 2. 架构与边界

- 插件挂在 DSH profile 的 `node_modules/dsh-knowledge-base-local`，由 DSH 插件管理器安装；**不需要单独端口**。
- 知识库是 `KB_ROOT` 目录：`docs/`、`index/`、`files/`、`kb.json`；`settings.json` 的 `rootDir` 指向它。
- 面板/工具走 DSH 同源 `/kb-api`；若 DSH Web 前面有 Nginx/网闸，**只反代 DSH 本身**，不要剥 `/kb-api` 前缀，也不要新开端口。
- 离线环境把插件更新关掉或指向院内镜像：
  ```json
  { "update": { "enabled": false } }
  ```
  否则插件会尝试访问 GitHub，检查失败但不影响使用。

## 3. 离线制品（本地已生成）

目录：`/tmp/dsh-kb-deploy-1.2.22/`

| 文件 | 说明 |
| --- | --- |
| `dsh-knowledge-base-local-1.2.22.tgz` | 插件包（含 docs/tools，零运行时依赖） |
| `knowledge-base/` | 干净知识库：只有 `CSCO2026`（17 篇，带病种标签），无 `default`/测试集合/回收站 |
| `settings.template.json` | `rootDir` + `update.enabled=false` 模板 |
| `SHA256SUMS` | 两个制品的 SHA-256 |
| `部署回执.md` | 院内执行后回填的验收回执 |

本地复核：

```bash
cd /tmp/dsh-kb-deploy-1.2.22
shasum -a 256 -c SHA256SUMS
ls -lh
```

## 4. 本地打包步骤（可复现）

```bash
cd /Users/liguang/Documents/xRunda/project/AI/github/xrundaLab/dsh-knowledge-base-local
npm pack
# → dsh-knowledge-base-local-1.2.22.tgz

# 干净知识库：只导入 CSCO2026
rm -rf /tmp/dsh-kb-deploy-1.2.22
mkdir -p /tmp/dsh-kb-deploy-1.2.22/knowledge-base
DSH_HOME=/tmp/dsh-kb-deploy-home node tools/import-guidelines.mjs \
  "/Users/liguang/Downloads/2026年CSCO指南官方原版" \
  --collection CSCO2026 \
  --root /tmp/dsh-kb-deploy-1.2.22/knowledge-base
```

## 5. 转运到 11.11

1. 把整个 `/tmp/dsh-kb-deploy-1.2.22/` 压缩：
   ```bash
   cd /tmp && tar -czf dsh-kb-deploy-1.2.22.tar.gz dsh-kb-deploy-1.2.22
   shasum -a 256 dsh-kb-deploy-1.2.22.tar.gz
   ```
2. 通过院内认可的离线通道上传到 11.11（U 盘/堡垒机/制品库）。
3. 院内执行 `shasum -a 256 -c SHA256SUMS` 或核对压缩包 SHA-256 后再解压。
4. **不要**把开发者 profile 的整个 `node_modules`、`sessions.json`、机器相关 `settings.json` 一起传。

## 6. 11.11 上安装（院内执行）

### 6.1 备份（先做）

```bash
set -euo pipefail
PROFILE=desktop
DSH_HOME=/root/.xruns-harness/default
KB_ROOT=/opt/dsh-kb
STAMP=$(date +%Y%m%d-%H%M%S)

# 停 DSH（按实际服务/进程）
# systemctl stop dsh 或退出桌面端

cp -a "$DSH_HOME/profiles/$PROFILE/node_modules/dsh-knowledge-base-local" \
      "/root/dsh-kb-backup-$STAMP-pkg" 2>/dev/null || true
cp -a "$DSH_HOME/knowledge-base/settings.json" "/root/dsh-kb-backup-$STAMP-settings.json" 2>/dev/null || true
[ -d "$KB_ROOT" ] && cp -a "$KB_ROOT" "/root/dsh-kb-backup-$STAMP-kb" || true
```

### 6.2 安装插件

**方式 A：DSH 插件页（桌面/Web）**
插件 → 添加插件 → 填 `.tgz` 的**绝对路径** → 安装 → 启用。

**方式 B：CLI（headless/web profile）**

```bash
dsh plugin --profile "$PROFILE" add /root/dsh-kb-deploy-1.2.22/dsh-knowledge-base-local-1.2.22.tgz
```

安装后确认：

```bash
node -e "console.log(require('$DSH_HOME/profiles/$PROFILE/node_modules/dsh-knowledge-base-local/package.json').version)"
# 期望 1.2.22
```

### 6.3 放知识库

```bash
mkdir -p "$KB_ROOT"
cp -a /root/dsh-kb-deploy-1.2.22/knowledge-base/. "$KB_ROOT"/
```

### 6.4 写 settings

`$DSH_HOME/knowledge-base/settings.json`（不存在则新建；存在则改 `rootDir`/`update`）：

```json
{
  "rootDir": "/opt/dsh-kb",
  "update": { "enabled": false }
}
```

> 若启用加密/RBAC/embedding，按院内配置补 `security`/`embedding`；当前语料未加密。
> 不要复制开发机的 `sessions.json`。

### 6.5 启动与验收

```bash
# 启动 DSH（systemctl start dsh 或桌面端）
node "$DSH_HOME/profiles/$PROFILE/node_modules/dsh-knowledge-base-local/kb.mjs" \
  --root "$KB_ROOT" status
```

期望：`CSCO2026` 17 篇；`default` 不再出现（干净语料）。

如索引版本不一致：

```bash
node "$DSH_HOME/profiles/$PROFILE/node_modules/dsh-knowledge-base-local/kb.mjs" \
  --root "$KB_ROOT" reindex
```

## 7. 验收清单

- [ ] 插件详情页版本 **v1.2.22**；
- [ ] 设置 → 知识库 → 概览：`CSCO2026` 17 篇，标题为文件名；
- [ ] 输入框 chip 能选 `CSCO2026`；
- [ ] 带病种标签检索命中正确指南（如 `tags=结直肠癌`）；
- [ ] 引用能给出 docId/行号/heading；
- [ ] 没有扫描件/图片混入（导入会拒绝）；
- [ ] 没有患者数据入库；
- [ ] 更新检查不再访问外网（`update.enabled=false` 或内网镜像）；
- [ ] 面板/详情页无报错。

## 8. 多医生/多实例

- **推荐**：每台医生机器本地复制同一 `.tgz` + 知识库根目录镜像，离线可用、性能好。
- 共享只读根目录：先关写入（`tools.allowWrite=false`），实测网络盘性能；不建议首次上线就用。
- 插件更新：内网镜像（`settings.update.*`）或新的 `.tgz`；离线时保持 `update.enabled=false`。

## 9. 回滚

1. 停 DSH；
2. 恢复备份的插件目录、`settings.json`、知识库根目录；
3. 启动 DSH，确认版本/集合回退；
4. 如果是插件包问题，保留 `.tgz` 和备份，不要删。

## 10. 风险与开放问题

- 不知道 11.11 的 DSH 形态/profile/DSH_HOME，需要院内确认后替换占位符；
- 若 11.11 不允许 Node CLI，插件安装/预检改用 DSH 插件页和面板，`kb.mjs` 仅用于验收；
- 若启用加密，必须同时迁移 key ring 并保管口令，否则语料不可读；
- 若 DSH Web 前面有网闸/Nginx，确认 `/kb-api` 同源、不剥前缀，不需要新端口；
- 离线环境不要依赖 GitHub 更新；需要更新时走内网镜像或新 `.tgz`。

## 11. 回执模板（院内回填）

```text
部署时间：
执行人：
11.11 环境：DSH 形态=____ profile=____ DSH_HOME=____
插件版本：1.2.22（package.json 核对：是/否）
知识库路径：
CSCO2026 文档数：17（是/否）
标签检索：通过/失败（查询：____，命中：____）
引用行号：通过/失败
扫描件/患者数据：无/有（说明）
回滚包位置：
备注：
```

## 12. 相关文档

- [院内更新手册](hospital-kb-update-manual.zh.md) 第 4.1 节（首次部署）
- [项目交接](project-handover.zh.md)
- [MDT 衔接上下文](mdt-integration-context.zh.md)
