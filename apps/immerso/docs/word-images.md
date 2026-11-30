# 词图采集与人工审核

每个词义收集两张不同实物的照片，日语和德语共用同一词义的图。先验收 20 个词义的 40 张学习卡，再启用每周 10 张的抽查。以下 PowerShell 命令从仓库根目录运行。

## 准备运行账户

采集需要项目的 Node.js 环境、Immerso 已声明的 jsdom 依赖、Python 3、支持 WebP 的 Pillow，以及可以接收图片并返回 JSON 的视觉模型。首次在新工作树上运行时，用仓库根目录的 `npm.cmd run setup` 安装项目依赖。视觉服务收到裁切后的图片像素和备选词。配置完整的 chat completions 地址、该服务的视觉模型标识和账户的 API 密钥。

~~~powershell
$cli = '.\apps\immerso\scripts\word-images\cli.mjs'
node $cli status
python -c "from PIL import features; print(features.check('webp'))"
~~~

|环境变量|用途|
|---|---|
|WORD_IMAGES_VISION_URL|完整的 HTTPS 模型接口，如 https://服务域名/v1/chat/completions。本地服务支持回环地址 HTTP。|
|WORD_IMAGES_VISION_MODEL|能读取 WebP 并比较两张照片的模型标识。|
|WORD_IMAGES_VISION_API_KEY|当次运行或调度账户可读取的密钥。|
|WORD_IMAGES_USER_AGENT|可选。为来源 API 提供应用标识与维护者联系方式。|
|WORD_IMAGES_PYTHON|可选。指向已安装 Pillow 的 Python 可执行文件，默认为 python。|
|WORD_IMAGES_STATE_DIR|可选。私有队列与审核记录的持久目录，默认仓库根下的 var/word-images/。定时和手工运行使用相同绝对路径。|

本机需能向视觉服务、Wikimedia Commons API 和上传域名发起 HTTPS 请求。候选不足时还会请求 Openverse 和克利夫兰艺术博物馆的原始记录与 CDN。采集按作品核验 CC0 或 CC BY，留存原作页、作者、指定署名、许可链接与裁切记录。缩略图下载限制为每张 8 MiB。来源拒绝、限流或超时会影响可收集的数量。[Commons 文件元数据](https://commons.wikimedia.org/wiki/Help:Machine-readable_data) · [Openverse API](https://api.openverse.org/v1/) · [博物馆单件图片许可字段](https://openaccess-api.clevelandart.org/)

### 使用现有 Windows HTTPS 代理

如果 PowerShell 能访问 Commons 而 Node 默认连接超时，可在本次 PowerShell 会话里让 Node 使用 Windows 为 Commons 选定的代理。以下方式在 Node v24.11.1 上通过了同一只读查询和真实 CC BY 缩略图下载验证。采用本机既有代理时只提取协议、主机和端口。使用按域名分流的 PAC 时，应让维护者为不同来源和模型服务配置正确路由。

~~~powershell
$origin = [uri]'https://commons.wikimedia.org/'
$resolver = [Net.WebRequest]::GetSystemWebProxy()
if (-not $resolver.IsBypassed($origin)) {
    $route = $resolver.GetProxy($origin)
    $env:HTTPS_PROXY = [UriBuilder]::new($route.Scheme, $route.DnsSafeHost, $route.Port).Uri.AbsoluteUri
}
node --use-env-proxy $cli pilot
~~~

定时任务以独立的 Node 进程运行。依赖代理的部署应给运行账户配置持久的 `HTTPS_PROXY`，并在其 `NODE_OPTIONS` 中保留已有选项、追加 `--use-env-proxy`。使用本地模型服务时把对应回环地址加入该账户的 `NO_PROXY`。代理环境和三个视觉模型变量都需要由计划任务进程继承。可用 `node --help` 确认当前 Node 支持该选项。

## 首批试点与复核

~~~powershell
node $cli pilot
node $cli status
~~~

程序每次为一个待补词义检索最多 12 个来源候选。每张候选先按实际卡片裁切，再让模型从目标词与三个容易混淆的词中选出全部合理解释。同一物体的变体、与已有照片过于相似的图片以及仍有歧义的卡片会被筛除。未凑足 40 张时，状态为 `pilot-incomplete`，已选卡保存在私有目录。下一 UTC 周继续补图，连续两轮仍有缺口的词义列入 `deferred`。来源或视觉服务出错后，同一周也可重跑该命令。

状态出现 `awaiting-review` 时，按下面的顺序复核。

1. 从 `status` 返回的 `pendingBatch.directory` 打开 `blind.html`。逐张看裁切后的卡片，在同目录 `decisions.json` 对应的 token 行填入所有合理的备选词 `plausible`。没有合理选项可填 `[]`。看不清、裁切有损或无法判断时，把 `uncertain` 设为 `true`。
2. 盲评结束后打开 `credits.html`，逐张核对作品页的图片、作者、署名请求、许可和裁切；将 `licenseVerified` 填为 `true` 或 `false`。保留原表的批号和全部 token。
3. 提交该批决定。首批要评完 40 张，许可全部通过，歧义最多 2 张。达标后周流程才可运行。标记有问题的图片会重新补选，因此通过率和双图覆盖率是两个指标。

~~~powershell
$batch = (node $cli status | ConvertFrom-Json).pendingBatch
node $cli review (Join-Path $batch.directory 'decisions.json')
node $cli status
~~~

## 每周运行、暂停与反馈

~~~powershell
node $cli weekly
node $cli status
~~~

周次从周一 00:00 UTC 开始。每周只补缺图或收到反馈的词义。抽查优先从本轮的新图随机抽取，余量以已发布图补足 10 张。人工审核仍使用同一套盲评和署名复核表。10 张中有 2 张及以上歧义，或有一张许可未核实，就会暂停本批发布。通过后，整批通过模型筛选、资料齐全且成对的新图才可进入发布清单。审核发现的坏图单独剔除。

`status` 显示两图覆盖率 `coverage`、最近一次审核的歧义率 `ambiguityRate`、待审批次和暂缓词义。先导未准入时，`weekly` 返回 `pilot-required`。有待审或已暂停批次时，重复运行会返回该批状态。

~~~powershell
# 对已暂停批次重启选图，随后按批次类型再次运行 pilot 或 weekly
$batch = (node $cli status | ConvertFrom-Json).pendingBatch
node $cli resume $batch.id

# 标记某张图存在歧义，省略图片 ID 会标记整个词义
$senseId = Read-Host '有问题的词义 ID'
$imageId = Read-Host '有问题的图片 ID（从 manifest.json 复制）'
node $cli feedback $senseId $imageId

# 在更新查询或备选词后，重开已暂缓的词义
node $cli retry (Read-Host '已暂缓的词义 ID')
~~~

反馈可能使正在填写的旧表失效，提交前以 `status` 返回的批号为准。若周抽查确认已上线图片有版权或歧义问题，该图也会从两份清单撤下，即使整批新图被暂停。

## 注册 Windows 每周任务

在长期保留此工作树的电脑上，使用日常维护账户执行。计划任务按照本机时间每周一 18:00 调用 `weekly`，使用当前账户和工作树。该账户需要已登录，能读取自己的视觉服务配置，并对私有状态和可发布图片目录有写权限。调度账户的环境变量可通过 Windows 的用户环境变量或已有凭据管理方式提供。交互式 PowerShell 的进程级 `$env:` 设置只对该会话和子进程有效。

~~~powershell
$schedule = '.\apps\immerso\scripts\word-images\schedule.ps1'
& $schedule -Mode Preview
& $schedule -Mode Install -WhatIf
& $schedule -Mode Install
~~~

`Preview` 显示任务名、执行账户、Node 路径和参数。任务名称按用户和工作树生成。错过触发时间时 Windows 会在满足运行条件后补跑；同一任务已有实例时忽略重复触发。注册只配置每周采集，人工审核和发布由维护者执行。

~~~powershell
$taskName = (& $schedule -Mode Preview).TaskName
Get-ScheduledTaskInfo -TaskName $taskName
& $schedule -Mode Uninstall
~~~

卸载仅移除这个工作树对应的定时任务。迁移工作树时先在旧位置卸载，再在新位置预览和注册。

## 持久化与应用发布

|位置|用途|
|---|---|
|var/word-images/ 或 WORD_IMAGES_STATE_DIR|保存私有状态、图片缓冲区、运行锁和历次审核包。仅向审核人员提供必要的文件。|
|apps/immerso/static/word-images/|课程构建读取的发布源，包含 manifest.json 和按内容摘要命名的 WebP。|
|apps/immerso/public/word-images/|统一网关实际提供的清单与 WebP，审核上线或收到反馈时由 CLI 同步。|

备份时一并保存私有状态目录与 `static/word-images/`，避免下一轮丢失已审核记录或排除项。多个运行账户和手工命令应共享同一套状态和发布源。锁冲突时检查 `run.lock` 记录的主机和进程；确认原作业已结束后再处理遗留锁。状态目录、待审照片和视觉服务密钥均留在发布资源目录之外。

独立 Vite 课程开发入口直接读取 `apps/immerso/static/`。在同一工作树运行的统一网关读取 `apps/immerso/public/`。CLI 在审核通过时同步两处词图资源，收到反馈时也会更新两份清单。更换或撤回图片后，重新进入词汇页即可看到最新版本。首次部署支持照片的课程 UI 或修改词义映射时，从仓库根目录构建课程。

~~~powershell
npm.cmd run build:course --prefix apps/lingq/frontend
~~~

采集与线上服务部署在不同机器时，将已审核的 `static/word-images/` 随课程构建发布到目标机器，也可以单独同步词图目录。单独发布时先传内容摘要命名的图片，再替换清单。默认 `npm start` 会先构建并启动，`npm start -- --skip` 会使用已有构建产物。

网关入口为 `http://127.0.0.1:4310/course/#/vocab`，清单位于 `/course/word-images/manifest.json`。课程和复习也会使用已发布图。缺图或加载失败时显示课程原有图示。四选一与配对在整组选项齐图后显示照片，复习优先使用同词义的第二张。已离线的设备会在恢复联网后取得新的清单。

## 追加词义

在 `apps/immerso/content/word-image-pilot.json` 的 `senses` 末尾追加条目。前 20 条定义试点集合。`id` 是已有审核、反馈和两门课程共用的稳定键；日语和德语的 `terms` 按课程或词库中的实际写法填写。同一概念用一个词义，不同义项单独建项。`query` 描述照片中看得见的对象或情境，`distractors` 填三个不同于目标和彼此的合理干扰词。

~~~json
{
  "id": "lemon",
  "query": "whole yellow lemon fruit",
  "gloss": "柠檬",
  "terms": { "ja": ["レモン"], "de": ["Zitrone"] },
  "distractors": ["橙子", "青柠", "梨"]
}
~~~

周流程启用后可用 `status` 核对全部词义总数。下次 `weekly` 会采集新增词义，课程构建会带入更新的词义映射与通过审核的图片。
