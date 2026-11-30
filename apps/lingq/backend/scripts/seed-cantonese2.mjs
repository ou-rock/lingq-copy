/**
 * Seed additional Cantonese vocabulary to reach ~2000 total.
 * Supplement to seed-cantonese.mjs — covers more daily-life, work, media,
 * and colloquial Cantonese expressions.
 *
 * Run: node scripts/seed-cantonese2.mjs
 */

import Database from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';
import { readerDbPath } from './db-path.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = readerDbPath();
const db = new Database(dbPath);

const WORDS = `
政府 社会 经济 文化 教育 法律 制度 政策 新闻 报道
历史 地理 科学 技术 工程 医学 艺术 音乐 电影 文学
计算机 程式 网站 应用 软件 硬件 数据 网络 密码 帐号
市场 投资 股票 保险 税 利息 收入 支出 储蓄 贷款
公司 部门 项目 报告 会议 合同 客户 业务 经理 员工
职位 薪水 福利 升职 培训 面试 简历 经验 技能 资质
交通 高速 堵车 红灯 绿灯 转弯 直行 掉头 停车场 车牌
飞机 火车 轮船 货车 电单车 行人 斑马线 天桥 隧道 收费站
香港 九龙 新界 港岛 铜锣湾 尖沙咀 旺角 深水埗 沙田 元朗
中环 金�的 湾仔 北角 �的鱼涌 观塘 黄大仙 荃湾 屯门 大埔
茶楼 大排档 冰室 甜品店 面包店 街市 杂货店 便利店 药房 诊所
粥粉面饭 烧味 卤味 煎堆 蛋挞 菠萝包 西多士 公仔面 鱼蛋 牛杂
凉茶 糖水 豆腐花 芝麻糊 红豆沙 龟苓膏 杨枝甘露 冰淇淋
月饼 粽 汤圆 年糕 萝卜糕 马蹄糕 钵仔糕
酱油 蚝油 豆豉 豆瓣酱 辣椒 姜 蒜 葱 芫荽 麻油
蒸 煮 炒 炸 焗 煎 烤 焖 烫 腌 晒 冻
碗 碟 杯 筷子 匙羹 叉 刀 锅 镬 煲 蒸笼 砧板
柜 台 凳 梳化 地毯 窗帘 枕头 被 床褥 毛巾 纸巾
钥匙 锁 插座 灯泡 水喉 厕纸 垃圾桶 扫把 拖把 抹布
天花板 地板 墙壁 楼梯 电梯 走廊 停车场 花园 泳池 健身室
管理处 保安 清洁工 水电工 装修师傅 地产经纪 律师 会计
收据 发票 报价 合约 按金 租金 管理费 水费 电费 煤气费
申请 登记 注册 报名 填表 签名 盖章 复印 扫描 传真
预约 排期 轮候 号码 叫号 取消 改期 延期 提前 推迟
证件 身份证 护照 签证 驾照 出世纸 学生证 工作证 回乡证
银行卡 提款卡 信用卡 八达通 转账 存款 取款 汇款 手续费
保险 索赔 赔偿 医疗 住院 手术 急症 覆诊 药方 配药
牙医 眼科 骨科 心脏科 儿科 妇科 中医 西医 针灸 推拿
感冒 发烧 咳嗽 鼻塞 流鼻水 喉咙痛 肚泻 便秘 过敏 湿疹
维他命 消炎药 止痛药 退烧药 抗生素 药膏 眼药水 口罩 酒精 消毒
运动场 球场 泳池 跑道 健身房 瑜伽 太极 跑步 行山 踩单车
足球 篮球 排球 网球 乒乓球 羽毛球 高尔夫 拳击 游泳 跳水
电视剧 电影 综艺 新闻 纪录片 动画 真人秀 演唱会 话剧 舞台剧
演员 导演 编剧 歌手 明星 偶像 粉丝 观众 票房 收视率
频道 台 集 季 播出 重播 直播 录影 字幕 配音
拍照 摄影 录像 剪辑 特效 后期 调色 打灯 收音 混音
报纸 杂志 专栏 社论 评论 广告 传单 海报 横幅 标语
春天 夏天 秋天 冬天 台风 暴雨 雷暴 干旱 洪水 地震
温度 湿度 气压 紫外线 空气质量 污染 噪音 废气 废水 垃圾
回收 环保 节能 减排 可持续 绿色 有机 天然 生态 野生
动物 植物 花 草 树 鸟 狗 猫 鱼 虫 蛇 蝴蝶 蜜蜂
颜色 形状 大小 重量 长度 宽度 高度 深度 面积 体积
声音 气味 味道 触感 温度 亮度 速度 密度 硬度 弹性
语言 方言 口音 发音 声调 拼音 文字 笔画 部首 偏旁
粤语 普通话 英文 日文 韩文 法文 西班牙文 翻译 口译 笔译
句子 段落 文章 标点 逗号 句号 问号 感叹号 引号 括号
数学 加 减 乘 除 等于 大于 小于 百分比 平均 总数
时间 秒 分 钟头 天 星期 个月 年 世纪 年代 季度
距离 米 公里 步行 车程 航程 直线 弯路 绕道 捷径
重量 克 公斤 磅 吨 轻 重 称 量 秤 天平
容量 毫升 升 加仑 满 空 半满 溢出 倒 注
电话号码 地址 邮编 邮箱 传真号 网址 二维码 链接 分享 转发
朋友圈 群组 私信 留言 评论 点赞 转发 收藏 分享 关注
账号 密码 登入 登出 注册 验证 设定 更新 下载 安装
开机 关机 重启 充电 断电 死机 中毒 杀毒 备份 恢复
影印 打印 扫描 传送 接收 储存 删除 搜索 复制 粘贴
文件 文件夹 档案 附件 压缩 解压 格式 转换 保存 另存为
表格 图表 图片 视频 音频 动画 幻灯片 文档 报告 简报
笑 哭 嬲 惊 闷 攰 饿 渴 冻 热 痛 痒 麻 晕 呕
高兴 伤心 感动 失望 愤怒 焦虑 紧张 放松 兴奋 平静
爱情 友情 亲情 思念 信任 背叛 原谅 感恩 珍惜 怀念
性格 脾气 习惯 态度 行为 表情 动作 姿势 举止 风格
聪明 愚蠢 勤奋 懒惰 诚实 虚伪 勇敢 胆小 善良 邪恶
乐观 悲观 积极 消极 自信 自卑 大方 吝啬 客气 粗鲁
正式 非正式 严肃 轻松 认真 随意 仔细 马虎 耐心 急躁
忽然 突然 渐渐 慢慢 终于 居然 竟然 果然 当然 显然
大约 大概 估计 可能 也许 或许 恐怕 应该 似乎 好像
照样 照旧 仍然 依然 始终 到底 毕竟 偏偏 明明 难道
尤其 特别 格外 非常 十分 极其 相当 颇为 稍微 略微
顺便 随手 随便 随意 故意 特意 刻意 专门 亲自 亲手
`.trim().split(/\s+/).filter(Boolean);

const unique = [...new Set(WORDS)];
console.log(`准备导入 ${unique.length} 个粤语补充词汇（level 4 = 已知）`);

const now = new Date().toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);
const insert = db.prepare(`
  INSERT INTO words (text, language, level, created_at, updated_at)
  VALUES (?, 'cantonese', 4, ?, ?)
  ON CONFLICT(text, language) DO UPDATE SET
    level = CASE WHEN excluded.level > level THEN excluded.level ELSE level END,
    updated_at = excluded.updated_at
`);

const tx = db.transaction(() => {
  let inserted = 0, upgraded = 0;
  for (const word of unique) {
    const existing = db.prepare("SELECT level FROM words WHERE text = ? AND language = 'cantonese'").get(word);
    insert.run(word, now, now);
    if (!existing) inserted++;
    else if (existing.level < 4) upgraded++;
  }
  return { inserted, upgraded };
});

const result = tx();
const total = db.prepare("SELECT COUNT(*) c FROM words WHERE language = 'cantonese' AND level >= 3").get();
console.log(`完成：新增 ${result.inserted} 个，升级 ${result.upgraded} 个`);
console.log(`当前粤语已掌握词汇（level >= 3）：${total.c} 个`);
