# 方向 B · 开口练习

## 两张候选卡

| 候选 | 官方原型观察 | langRock 的表达 |
|---|---|---|
| B1　单题练习台（本次制作） | Duolingo 把当前答案、解释与继续按钮放在同一屏里。手机官方截图的中性白约占 64%，浅绿约占 23%，反馈聚在下方。[官方说明与原图](https://blog.duolingo.com/explain-my-answer-now-free/) | 门户用课程里第一声 Hallo! 作大幅字图。进入课程后，一屏只问一个问题，检查、改选与下一题位于同一操作区。阅读的点词和存词沿用就地反馈。 |
| B2　课程工作台（备选） | Khan Academy 在桌面左侧保持课内目录，中央做题，右下检查，底部点列表示进度。来源截图的中性白约占 72%，深蓝约占 14%。[官方说明与原图](https://support.khanacademy.org/hc/en-us/articles/26236154715789-Update-Navigate-Questions-at-Your-Own-Pace-with-the-Skip-Button) | 大屏左侧放语种、单元和题目列表，右侧答题；手机使用可收起的课序。适合跨单元查找。 |

原图已缩放查看，保存为 B-reference-duo.jpg 与 B-reference-khan.jpg。并排复核图为 B-reference-compare.jpg。

## 内容

阅读摘录来自 apps/lingq/scripts/seed-data.js 中的 Deutsche Alltagsgespräche。练习采用 apps/immerso/content/courses.json 的 de-u1-l1 三组选择题与原有场景顺序。原课第二题为听音题，本次静态切片改成可离线完成的文本配对，并为场景添加中文标签。面板中的释义为原型用释义。学习轮数与存词只存在浏览器本机。

## 两轮实测

1. 首轮用 Edge 渲染 1440 × 900 与 375 × 812。书封的 Morgen! 在大屏逼近裁边；手机的“3 道配对题”折到下一行；阅读区的句号单独落行。
2. 缩小封面字号、放松主问候字距，将课程说明改成“开口说 · 场景配对（3 题）”，用不可拆分的词组绑定句末标点。按相同尺寸重新截取，复核了入口、点词后阅读页与答对后课程页。

两种尺寸均通过导航、存词及撤销、未选答案不可提交、错误反馈、重试、三题完成、首页轮次数回显、无横向滚动和无脚本异常检查。B-check.py 在独立临时 Edge 配置中执行。Python Playwright 未安装，技能自带的浏览器体检跳过，使用 Edge DevTools Protocol 完成交互与截图。

## 交付

打开 dir-2.html。B-desktop.png 与 B-mobile.png 是首页；B-desktop-course.png、B-mobile-course.png 是作答反馈；B-desktop-reader.png、B-mobile-reader.png 是点词与生词状态。
