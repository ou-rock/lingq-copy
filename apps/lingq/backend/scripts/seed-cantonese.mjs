/**
 * Seed ~2000 common Cantonese words as "known" (level 4).
 *
 * Cantonese shares many characters with Mandarin but has unique colloquial forms
 * (口語字), particles, and slang. This list focuses on spoken Cantonese
 * vocabulary that appears in TV subtitles and everyday conversation.
 *
 * Run: node scripts/seed-cantonese.mjs
 */

import Database from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';
import { readerDbPath } from './db-path.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = readerDbPath();
const db = new Database(dbPath);

const WORDS = `
我 你 佢 我哋 你哋 佢哋 自己 大家 人 人哋 边个 咩 乜 点 几 呢 嗰 嘅 啲 噉 咁
係 唔係 有 冇 做 去 嚟 行 食 饮 睇 听 讲 话 问 答 知 知道 明 明白 记 忘 想
要 唔要 可以 会 唔会 应该 需要 一定 肯定 可能 大概 应该
好 唔好 得 唔得 啱 唔啱 对 错 真 假
呀 啊 喎 嘅 㗎 嘛 咩 喇 啦 噃 嗱 嘞 喺 嘢
而家 今日 听日 琴日 朝早 晏昼 夜晚 半夜 几时 点钟 分钟 个钟 日日 成日 有时
呢度 嗰度 边度 度 上面 下面 前面 后面 左边 右边 里面 外面 附近 对面 中间
一 二 三 四 五 六 七 八 九 十 百 千 万 几 多少 第一 最
爸爸 妈妈 阿爸 阿妈 老公 老婆 仔 女 阿仔 阿女 哥哥 姐姐 弟弟 妹妹 细佬 家姐
朋友 同学 同事 老师 医生 老板 先生 小姐 阿姨 叔叔 伯伯 婆婆 爷爷
屋企 房 厅 厨房 厕所 房间 客厅 阳台 门 窗 楼 地下 天台
学校 公司 医院 银行 邮局 警局 车站 机场 码头 超市 商场 餐厅 酒楼 茶餐厅
街 路 桥 公园 海 山 河 湖 地铁 巴士 的士 小巴 渡轮
食嘢 饮嘢 早餐 午餐 晚餐 宵夜 饭 粥 面 粉 汤 菜 肉 鱼 虾 鸡 猪 牛
饮茶 点心 肠粉 虾饺 烧卖 叉烧 烧鹅 白切鸡 炒饭 炒面 煲仔饭 云吞面
奶茶 柠茶 咖啡 水 汽水 啤酒 果汁 冻 热 少冰 走冰 加糖 走糖
衫 裤 鞋 袜 帽 眼镜 手表 银包 手袋 遮 钱包
头 面 眼 耳 鼻 口 手 脚 心 肚 背 腰 颈 膊头 手指
大 细 长 短 高 矮 肥 瘦 快 慢 新 旧 多 少 远 近
红 蓝 绿 黄 白 黑 灰 橙 紫 金 银
靓 丑 干净 肮脏 舒服 辛苦 开心 伤心 嬲 攰 闷 惊 紧张 放松
钱 银行 存钱 提款 信用卡 现金 找赎 几钱 平 贵 免费 折 打折
电话 手机 电脑 电视 冷气 风扇 雪柜 洗衣机 微波炉
天气 晴 阴 雨 风 冻 热 湿 干 落雨 出太阳 打风
返工 放工 返学 放学 开会 加班 放假 请假 辞职 搵工 面试
行街 睇戏 唱歌 游水 跑步 行山 旅行 影相 煮饭 做家务
钟意 喜欢 讨厌 怕 爱 恨 羡慕 嫉妒 感动 失望 满意
瞓觉 起身 冲凉 刷牙 洗面 换衫 化妆 剪头发
坐 企 行 跑 跳 爬 瞓 翻 揾 攞 摆 拎 抌 掟 拖 揸 踩 踢
入 出 上 落 开 关 推 拉 切 洗 抹 扫 倒 装 拆 修
睇医生 食药 打针 发烧 咳 伤风 感冒 肚痛 头痛 牙痛
唔该 多谢 对唔住 唔紧要 恭喜 加油 拜拜 早晨 你好 再见
点解 点样 做咩 去边 边个 几时 几多 咩事 有咩 搞咩
因为 所以 但系 不过 而且 同埋 或者 如果 虽然 即系 即刻
先 后 跟住 然后 之后 之前 一路 一面 同时
已经 仲 仲未 快啲 慢慢 终于 突然 忽然 马上 即刻 立即
好多 好少 全部 所有 每 每个 大部分 一半 一齐 各自
应该 必须 千祈 最好 算啦 唔紧要 无所谓 随便
比较 更加 最 越嚟越 愈嚟愈 差唔多 差不多
打电话 发短信 上网 睇新闻 睇报纸 听收音机
搭车 揸车 泊车 入油 转车 过海 过关
买嘢 卖嘢 送嘢 收嘢 借嘢 还嘢
帮手 帮忙 麻烦 容易 困难 简单 复杂
重要 紧要 有用 无用 有趣 无聊
安全 危险 干净 邋遢 整齐 乱
够 唔够 太 太多 太少 太贵 太远
一阵 一阵间 等阵 等一等 一下 一下下
咁样 噉样 点样 咩样 几好 唔错 麻麻
真系 确实 其实 原来 竟然 居然
约 约人 等人 迟到 早到 准时
上班 下班 开工 收工 做嘢 休息
方便 麻烦 舒服 辛苦 轻松 忙
普通 特别 正常 奇怪 有趣 好笑
以前 以后 将来 刚才 最近 最后
一齐 一起 分开 各自 独自
成功 失败 进步 退步 努力 懒
生日 新年 过年 中秋 冬至 圣诞
结婚 离婚 拍拖 分手 单身
怀孕 生仔 凑仔 湊细路 长大
搬屋 装修 买楼 租屋 退租
考试 毕业 升学 留学 读书
运动 足球 篮球 羽毛球 乒乓球 游泳
唱K 打机 煲剧 听歌 睇书 画画
请客 AA制 饮杯 乾杯 食饱 饮醉
排队 轮候 等位 外卖 堂食 打包
落单 埋单 加单 走单 签单
份 碟 杯 碗 壶 樽 罐 包 盒 袋 块 条 张 把
嘈 静 光 暗 湿 干 滑 粗 幼 硬 软
识 唔识 学 教 练习 温书 做功课
当然 自然 一般 特别 正式 非正式
总之 反正 无论 不管 就算 即使
刚刚 头先 岩岩 之前 嗰阵 嗰时
依家 宜家 家下 而家 呢阵时 呢排
叫 嗌 呻 嗌交 发脾气 闹
又 再 都 就 先 至 正 净系 只系
算 算数 算啦 计 数 揾数 还钱
抵 唔抵 划算 值得 浪费 悭
争 斗 打 闹 和 讲和 道歉
搞掂 搞唔掂 得 唔得 OK 无问题
等 等一等 等埋 等候 等到 等咗
明明 偏偏 始终 到底 究竟 毕竟
出面 入面 里面 外面 上便 下便
嬲 怒 发火 发脾气 激气 唔开心
谂 谂住 打算 决定 考虑 犹豫
份量 数量 质量 品质 种类 类型
价钱 价格 收费 费用 成本 利润
名 姓 花名 绰号 称呼 签名
时候 时间 日期 期限 期间 阶段
地方 位置 方向 距离 范围 面积
原因 理由 目的 结果 影响 效果
问题 答案 方法 办法 意见 建议
机会 条件 情况 环境 气氛 态度
经验 知识 能力 水平 资格 条件
关系 联系 交流 沟通 合作 竞争
准备 安排 计划 组织 管理 处理
发展 变化 改变 进步 提高 改善
保护 维修 保养 清洁 整理 收拾
介绍 推荐 建议 提议 要求 请求
接受 拒绝 同意 反对 支持 赞成
表示 代表 说明 解释 表达 形容
注意 留意 小心 担心 关心 在意
记得 忘记 提醒 通知 告诉 转告
继续 停止 开始 完成 坚持 放弃
`.trim().split(/\s+/).filter(Boolean);

const unique = [...new Set(WORDS)];
console.log(`准备导入 ${unique.length} 个粤语常用词汇（level 4 = 已知）`);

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
