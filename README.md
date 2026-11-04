# Smart Space Station Workbench

基于 `dsh-superagent` + 项目管理方案的交互式前端 MVP。

## 本地预览

```bash
python3 -m http.server 4173 --directory dist
```

然后访问 `http://127.0.0.1:4173`。

当前版本使用模拟数据验证产品结构和交互，后续通过 Management API 接入真实的 Project、Plan Item、Trigger、Eval、Ticket 与 Assignment 数据。
