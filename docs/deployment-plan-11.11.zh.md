# 院内 11.11 部署计划（DSH Web 网关版）

> 依据：`/Users/liguang/Documents/xRunda/project/AI/github/dsh-plugin-nursing-agent/docs/DEPLOY.md` 与 `项目阶段记录-护理交班记录-20261205.md`。
> 环境：院内 **DSH Web 网关**（`dsh-gateway`），当前联调/试点在 **10.10.11.11**；正式上线计划迁到 `10.10.13.198`。
> 约束：本地**不能直连** 11.11。所有内网操作由信息科/驻场执行；本地只打离线制品和回执。
> 2026-12-08 更新：插件 **1.2.24**（commit `3ed6d62`）与清洗版知识库快照 **2026.2**（169 篇 / 52,556 块）已就绪；旧的 19 篇快照数字已替换。

## 0. 先说结论

11.11 不是一台普通桌面机，而是 **DSH Web 网关**：

- 模板 profile：`/home/dsh/.dsh/profiles/web/`（`package.json` + 一份 `node_modules`）；
- 每个用户一个 DSH_HOME：`/home/dsh/.dsh-users/<工号>/profiles/web/`，`node_modules` 软链到模板；
- 插件**只在模板里装一次**，`seedHome()` 下次为用户起实例时同步 `package.json` 并重建软链；
- 网关加载 `@local/dsh-mdt-guard`，按 `/home/dsh/.dsh/mdt/guard.json` 的 `tools.allow` 裁剪工具；
- 升级：改模板 `package.json` 的 GitLab 固定 commit → `pnpm install` → `systemctl restart dsh-gateway` → 用户重新登录/新开会话。

因此本项目（知识库插件）的部署必须按 **Web 模板 + guard 白名单 + 共享知识库根目录** 来做，不是桌面 profile 的 `~/.xruns-harness`。

## 0.1 2026-12-06 实测结果（11.11）

在 11.11（ubuntu2604，root）跑过只读预检，确认：

- `dsh-gateway` 以 root 跑 `/opt/dsh-gateway/server.mjs`，子进程 `dsh web` 以 `dsh` 用户跑，`--trusted-host 10.1.133.187`；`DSH_HOME=/home/dsh/.dsh`，per-user `/home/dsh/.dsh-users/<工号>`，当前 10 个用户目录。
- 模板 `/home/dsh/.dsh/profiles/web`：`package.json` 已有 `dsh-mdt`（commit `1db462cb...`）、`dsh-nursing`（`5fe87d6`）、`dsh-plugin-hzhospital` 等；**没有 `dsh-knowledge-base-local`**；bundles 也没有它。
- guard：`/home/dsh/.dsh/mdt/guard.json`，`tools.enforce=true`；allow 只有 `mdt_*`、`nrs_*`、`skill`、`present`，**没有 `kb_*`**。另有一份 rollout 备份 `rollout-backup-20261201-065325/guard.json`。
- 内网 GitLab：`https://git.xrunda.com/mdt/dsh-plugin.git`、`.../dsh-plugin-nursing-agent.git` 可达；`.../mdt/dsh-knowledge-base-local.git` **不存在/不可读**（需要新建镜像）。
- `/etc/dsh` 只有 `mdt/`、`nursing/`，**没有 knowledge-base 共享配置**；per-user 也没有 `knowledge-base/settings.json`。
- `/home/dsh/dsh-knowledge` **不存在**；磁盘 36G 可用。
- 模板里未安装 `dsh-knowledge-base-local`（版本检查为空）。

结论：知识库插件在 11.11 上**尚未部署**，且即使装上，当前 guard 会裁掉 `kb_*`，共享配置和数据也都不存在。

## 1. 与护理/MDT 对齐的硬约束

1. **插件只装模板**：`/home/dsh/.dsh/profiles/web`，以 root 执行 `pnpm install`；不要逐个用户装。
2. **固定 commit**：模板依赖用 `https://git.xrunda.com/<内网镜像>/dsh-knowledge-base-local.git#<commit>`，不用浮动分支。
3. **guard 白名单**：`/home/dsh/.dsh/mdt/guard.json` 的 `tools.allow` 必须包含知识库工具，否则会被裁剪：
   - 只读推荐：`kb_search`、`kb_read`、`kb_list`；
   - 若允许医生写：再加 `kb_add`、`kb_import`、`kb_manage`（**不建议共享根目录时开启**）。
4. **新开会话**：guard 每个进程只读一次，改完必须 `systemctl restart dsh-gateway` 并新开会话；旧会话工具面不刷新。
5. **共享知识库根目录**：一个根目录给所有用户只读使用，建议 `/home/dsh/dsh-knowledge`（属主 `dsh`，只读）；医生端关闭写入（`tools.allowWrite=false`）。
6. **离线更新**：模板升级走 GitLab commit；插件内更新源默认 GitHub 不可达，设置 `update.enabled=false` 或内网镜像。

## 2. 部署前必须补的代码缺口（重要）

### 2.1 共享配置路径（1.2.23 已实现）

护理/MDT 的共享配置在 `/etc/dsh/nursing/config.json`；知识库插件在 **1.2.23** 起支持共享配置：

- 配置查找顺序：
  1. `DSH_KB_CONFIG` 环境变量；
  2. `/etc/dsh/knowledge-base/settings.json`（POSIX）或 `%ProgramData%/dsh/knowledge-base/settings.json`（Windows）；
  3. `<DSH_HOME>/knowledge-base/settings.json`（单机/个别用户覆盖，优先级最高）。
- `selection.js` 的会话范围文件仍用 `<DSH_HOME>/knowledge-base/sessions.json`（每用户独立）。
- 因此 Web 网关不需要在 `seedHome()`/每个用户下种 settings，只需一份共享文件。

### 2.2 guard 白名单

`/home/dsh/.dsh/mdt/guard.json` 的 `tools.allow` 增加知识库工具；并同步到生成这份配置的发布源/模板，避免下次 rollout 覆盖。

### 2.3 插件来源：GitHub 固定 commit（本仓库开放）

本仓库是公开的，11.11 直接使用 GitHub 固定 commit（不需要内网 GitLab 镜像）：

```json
"dsh-knowledge-base-local": "https://github.com/xrundaLab/dsh-knowledge-base-local.git#3ed6d623d913cc309489d96bd0bcd6a785221c12"
```

- 固定 commit 对应版本 **1.2.24**；`package.json` 版本核对一致。
- `pnpm install` 会从 GitHub/codeload 拉取；11.11 必须能访问 `github.com` 和 `codeload.github.com`（见 4.0 验证）。
- **不要用浮动 `main`**，否则模板会在不知情时升级。
- 可选备用：本地 `.tgz` 作为 `file:/opt/dsh-kb/...tgz` 依赖；或内网 GitLab 镜像（当前 `mdt/dsh-knowledge-base-local.git` 不存在）。
- 插件内更新器在 Web 模板里不要启用（会改共享模板的 `node_modules`）；升级走“改 commit → `pnpm install` → 重启网关”。

## 3. 离线制品

| 制品 | 说明 |
| --- | --- |
| 插件包 | 1.2.24（GitHub commit `3ed6d62`；离线 `.tgz` 名称 `dsh-knowledge-base-local-1.2.24.tgz`） |
| 知识库快照 | 清洗版 169 篇 / 52,556 块：`指南-清洗版-CSCO2026` 17、`NCCN2024` 48、`NCCN2026` 44（英文）、`中国指南2026` 1、`靶区勾画` 29、`放疗指南2019-2021` 22、`教材` 8（OCR 参考级）；无 `default`/知伴/回收站/附件 |
| 共享配置模板 | `rootDir` + `tools.allowWrite=false` + `update.enabled=false` |
| guard 补丁 | `tools.allow` 增加 `kb_search`/`kb_read`/`kb_list` |
| 校验和/回执 | `SHA256SUMS`、`部署回执.md` |
| 预检脚本 | `preflight-11.11.sh`（只读；不打印密钥/完整配置） |

本地制品目录：`dist/dsh-kb-deploy-1.2.24/`；部署包 `dist/dsh-kb-deploy-1.2.24.tar.gz`（SHA-256 `dee971b27cf1e2ce78acd667c04692954c592d80ea414e88dc19c90c717803d5`）；知识库快照 `dist/dsh-kb-2026.2/dsh-knowledge-2026.2.tar.gz`（106MB，SHA-256 `afd353f08ff87e6996e5d18119f8ea4526f813f7640ed5f1c68c762c7ce883c4`）；插件包 `dsh-knowledge-base-local-1.2.24.tgz`（SHA-256 `1d7b6288d20387aba2a7b6c747e7125f2e94f8ad3a0664e1aeb1bff88e380ded`）。

## 3.1 11.11 上先跑预检（只读）

把压缩包传到 11.11 后：

```bash
tar -xzf dsh-kb-deploy-1.2.24.tar.gz -C /root
sudo bash /root/dsh-kb-deploy-1.2.24/preflight-11.11.sh | tee /root/11.11-preflight.txt
```

预检会输出：DSH_HOME/模板/每用户目录、模板 package.json 依赖与 bundles、guard `tools.allow`、内网 GitLab 可达性、共享/每用户 knowledge-base settings、知识库根目录与 kb.json 统计、模板里是否已装本插件。**不会打印 token、classifier key、完整 settings/guard。** 把 `11.11-preflight.txt` 发回即可确认下面第 7 节的 6 项。

## 4. 11.11 部署步骤（信息科/驻场执行）

### 4.0 先验证 11.11 能否访问 GitHub

```bash
git ls-remote https://github.com/xrundaLab/dsh-knowledge-base-local.git HEAD
curl -sSI --max-time 10 https://codeload.github.com/xrundaLab/dsh-knowledge-base-local/tar.gz/3ed6d623d913cc309489d96bd0bcd6a785221c12 | head -5
curl -sSI --max-time 10 https://raw.githubusercontent.com/xrundaLab/dsh-knowledge-base-local/main/package.json | head -5
```

- 三条都 200/有输出 → 可用 GitHub 方式；
- `git` 通但 `codeload` 不通 → `pnpm install` 会失败，改用本地 `.tgz` 或内网镜像；
- 全不通 → 必须离线 `.tgz`。

### 4.1 备份

```bash
set -euo pipefail
STAMP=$(date +%Y%m%d-%H%M%S)
cp -a /home/dsh/.dsh/profiles/web/package.json "/root/dsh-kb-backup-$STAMP-package.json"
cp -a /home/dsh/.dsh/mdt/guard.json "/root/dsh-kb-backup-$STAMP-guard.json"
[ -d /home/dsh/dsh-knowledge ] && cp -a /home/dsh/dsh-knowledge "/root/dsh-kb-backup-$STAMP-kb"
```

### 4.2 模板加依赖 + 安装

```bash
cd /home/dsh/.dsh/profiles/web
cp package.json package.json.bak-$(date +%Y%m%d-%H%M%S)

node -e '
const fs=require("fs"),p="package.json";
const j=JSON.parse(fs.readFileSync(p,"utf8"));
j.dependencies["dsh-knowledge-base-local"]="https://github.com/xrundaLab/dsh-knowledge-base-local.git#3ed6d623d913cc309489d96bd0bcd6a785221c12";
j.dsh.profile.bundles=[...new Set([...(j.dsh.profile.bundles||[]),"dsh-knowledge-base-local"])];
fs.writeFileSync(p,JSON.stringify(j,null,2)+"\n");
'

grep -n 'dsh-knowledge-base-local' package.json
pnpm install
```

以 root 执行；`node_modules` 属 root。用户下次登录/网关起实例时自动软链。

### 4.3 放知识库（共享只读）

```bash
mkdir -p /home/dsh/dsh-knowledge
tar -xzf /root/dsh-kb-deploy-1.2.23.tar.gz -C /root
cp -a /root/dsh-kb-deploy-1.2.23/knowledge-base/. /home/dsh/dsh-knowledge/
chown -R dsh:dsh /home/dsh/dsh-knowledge
chmod -R a-w /home/dsh/dsh-knowledge   # 只读；管理员更新时临时放开
```

#### 4.3.1 更新到 2026.2 清洗版快照

当前快照包含 7 个 `指南-清洗版-*` 集合，共 169 篇 / 52,556 块：
`CSCO2026` 17、`NCCN2024` 48、`NCCN2026` 44（英文）、`中国指南2026` 1、`靶区勾画` 29、`放疗指南2019-2021` 22、`教材` 8（OCR 参考级）。

旧的 `CSCO2026` / `NCCN指南` 集合已被清洗版替代，不随新快照分发；如需保留旧集合，先备份根目录。

```bash
# 本地：dist/dsh-kb-2026.2/dsh-knowledge-2026.2.tar.gz
# SHA-256：afd353f08ff87e6996e5d18119f8ea4526f813f7640ed5f1c68c762c7ce883c4
sha256sum /root/dsh-knowledge-2026.2.tar.gz
# 必须等于上面的值

STAMP=$(date +%Y%m%d-%H%M%S)
mv /home/dsh/dsh-knowledge "/root/dsh-kb-data-backup-$STAMP"
mkdir -p /home/dsh/dsh-knowledge
tar -xzf /root/dsh-knowledge-2026.2.tar.gz -C /home/dsh/dsh-knowledge
chown -R dsh:dsh /home/dsh/dsh-knowledge
chmod -R a-w /home/dsh/dsh-knowledge

node /home/dsh/.dsh/profiles/web/node_modules/dsh-knowledge-base-local/kb.mjs \
  --root /home/dsh/dsh-knowledge status
# 期望：169 篇 / 52556 块；7 个指南-清洗版-* 集合

systemctl restart dsh-gateway
```

> 快照只含 `docs/`、`index/`、`kb.json` 等文本与索引；`files/` 为空，不含原 PDF。教材集合是 OCR 参考级，药物剂量/分期请回查原书。

### 4.4 共享配置（1.2.23+）

`/etc/dsh/knowledge-base/settings.json`（root:dsh，640）：

```json
{
  "rootDir": "/home/dsh/dsh-knowledge",
  "tools": { "allowWrite": false },
  "update": { "enabled": false }
}
```

```bash
install -d -o root -g dsh -m 0750 /etc/dsh/knowledge-base
cat > /etc/dsh/knowledge-base/settings.json <<'JSON'
{
  "rootDir": "/home/dsh/dsh-knowledge",
  "tools": { "allowWrite": false },
  "update": { "enabled": false }
}
JSON
chown root:dsh /etc/dsh/knowledge-base/settings.json
chmod 640 /etc/dsh/knowledge-base/settings.json
```

不需要给每个 `/home/dsh/.dsh-users/*/knowledge-base/settings.json` 写配置；每用户文件只用于个别覆盖。

### 4.5 guard 白名单

编辑 `/home/dsh/.dsh/mdt/guard.json`：

```json
"tools": {
  "allow": [
    "...",
    "kb_search",
    "kb_read",
    "kb_list"
  ]
}
```

同步到发布源/模板，然后：

```bash
systemctl restart dsh-gateway
```

### 4.6 启动/重启与验收

```bash
# 让网关为用户重建实例；用户重新登录或等空闲回收
systemctl status dsh-gateway --no-pager
```

验收：

- [ ] 插件详情页/版本显示 **1.2.24**（模板 package.json 核对）；
- [ ] 新开会话，`request/header.tools` 里出现 `kb_search`/`kb_read`/`kb_list`；
- [ ] 输入框知识库 chip 能选 `指南-清洗版-CSCO2026`（17 篇）等 7 个集合；
- [ ] `指南-清洗版-NCCN2026` 为英文原版，标签含 `英文`；
- [ ] 带病种标签检索命中正确指南（如 `tags=结直肠癌`、`tags=非小细胞肺癌`）；
- [ ] 引用能给出 docId/行号/heading；
- [ ] `指南-清洗版-教材` 为 OCR 参考级（可不勾选）；
- [ ] 无患者数据；
- [ ] 医生端写入关闭（`tools.allowWrite=false`）；
- [ ] 更新检查不访问外网（`update.enabled=false` 或内网镜像）；
- [ ] 旧会话不验证（工具面不刷新），必须新开会话。

如索引版本不一致：

```bash
node /home/dsh/.dsh/profiles/web/node_modules/dsh-knowledge-base-local/kb.mjs \
  --root /home/dsh/dsh-knowledge reindex
```

## 5. 多用户/权限

- 共享根目录只读；管理员更新指南时临时放开写权限，更新后恢复 `a-w`，并通知医生重新登录/新开会话。
- 会话范围 `<DSH_HOME>/knowledge-base/sessions.json` 每用户独立；不要复制。
- 若医生需要 `kb_add`/`kb_import`：不要共享根目录；改为每用户本地知识库或独立实例（当前不推荐）。
- guard 白名单按最小权限：只读工具 + `present`；不要给 bash/read 等无关工具。

## 6. 回滚

1. 恢复 `/home/dsh/.dsh/profiles/web/package.json` 备份；
2. 恢复 `/home/dsh/.dsh/mdt/guard.json` 备份；
3. `pnpm install` + `systemctl restart dsh-gateway`；
4. 恢复知识库根目录备份（如更新过）；
5. 用户重新登录，新开会话验证。

## 7. 待确认/风险

1. **GitHub 可达性**：`git ls-remote` + `codeload` 是否都通；不通则用本地 `.tgz`。
2. 11.11 的 `DSH_HOME` 是否确实是 `/home/dsh/.dsh`（per-user `/home/dsh/.dsh-users/<工号>`）。
3. 共享配置路径采用 `/etc/dsh/knowledge-base/settings.json`（1.2.23 已支持）。
4. guard 白名单的发布源/模板位置（当前 guard 备份在 `/home/dsh/.dsh/rollout-backup-20261201-065325/guard.json`，不是源）。
5. 医生是否需要写入（决定是否共享只读根目录）。
6. 正式上线是否切到 `10.10.13.198`（与 MDT 同机），届时改 `rootDir`/权限/防火墙。

## 8. 回执模板

```text
部署时间：
执行人：
11.11 环境：dsh-gateway，模板 /home/dsh/.dsh/profiles/web
插件 commit：____（package.json 核对：是/否）
知识库路径：/home/dsh/dsh-knowledge
知识库文档数：169（是/否）
分块数：52,556（是/否）
集合数：7（是/否）
guard 白名单：kb_search/kb_read/kb_list（是/否）
新会话 request/header.tools：通过/失败
标签检索：通过/失败（查询：____，命中：____）
引用行号：通过/失败
医生写入：关闭/开启（说明）
回滚包位置：
备注：
```

## 9. 相关文档

- [院内更新手册](hospital-kb-update-manual.zh.md)
- [项目交接](project-handover.zh.md)
- 护理项目部署范例：`/Users/liguang/Documents/xRunda/project/AI/github/dsh-plugin-nursing-agent/docs/DEPLOY.md`
