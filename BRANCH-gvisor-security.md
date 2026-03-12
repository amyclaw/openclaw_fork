# gvisor-security 分支说明

本目录为 [openclaw/openclaw](https://github.com/openclaw/openclaw) 的克隆。

- **main**：与上游一致，**不在此分支做任何修改**，保持源码可对比、可 rebase。
- **gvisor-security**：当前工作分支，用于 gVisor 安全相关改动；所有修改请在此分支进行。

## 远程仓库：仅向下同步，不向上提交

- **origin** 指向上游 `https://github.com/openclaw/openclaw.git`，**仅用于拉取**（`git fetch` / `git pull`）。
- 已把 `origin` 的 push URL 设为无效地址（`no-push.invalid`），执行 `git push origin` 会失败，从而避免误向上游提交。
- 本仓库不建立任何指向 openclaw/openclaw 的推送权限；若有自己的 fork，可另加一个 remote（如 `myfork`）再 push。

## 日常使用

```bash
cd openclaw
git checkout gvisor-security   # 确保在 gvisor-security 上开发
# ... 修改、提交 ...
```

如需与上游同步：

```bash
git fetch origin
git checkout main && git pull origin main
git checkout gvisor-security && git rebase main
```
