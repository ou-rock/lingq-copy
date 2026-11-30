/**
 * Final Cantonese supplement to reach ~2000 total.
 * Covers: idioms, media/tech slang, more food/places, body language, emotions.
 *
 * Run: node scripts/seed-cantonese3.mjs
 */

import Database from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';
import { readerDbPath } from './db-path.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = readerDbPath();
const db = new Database(dbPath);

const WORDS = `
唔好意思 唔使客气 慢慢嚟 小心啲 保重 恭喜发财 身体健康 万事如意
心急 肉紧 八卦 串 寸 废 论尽 甩 衰 叻 掂 正 劲 型 潮 酷
搞笑 得意 �的起 索 靓仔 靓女 猛 犀利 醒目 精明 老实 本分
吹水 倾偈 讲是非 八公 八婆 二打六 收皮 食花生 坐定定 行开先
激嬲 顶唔顺 发癫 痴线 黐线 癫佬 黑面 沉面 嘟嘴 翻白眼
发梦 白日梦 心大心细 犹豫不决 心挂挂 心思思 心郁郁 心急如焚
大吉利是 好彩 倒霉 黑仔 衰运 行运 幸运 走运 好运 旺
出粮 扣粮 双粮 花红 年终 奖金 津贴 补贴 报销 回扣
返早 夜更 轮班 排班 调班 代班 旷工 迟到 早退 缺席
手工 工艺 DIY 组装 拼装 焊接 喷漆 打磨 抛光 上色
纸皮 铁皮 铝 铜 钢 木 竹 胶 玻璃 陶瓷 石头 水泥 砖
起楼 建筑 装修 油漆 铺砖 通渠 驳电 安装 拆卸 清拆
地盘 工地 棚架 吊机 铲车 推土机 混凝土 钢筋 模板 支架
规矩 守则 条例 法规 罚款 告票 违例 控告 起诉 判决
法庭 法官 律师 证人 陪审团 判刑 入狱 假释 缓刑 无罪
合法 非法 合理 不合理 公平 不公平 公正 偏心 歧视 平等
权利 义务 责任 自由 民主 选举 投票 候选人 议员 立法
报警 报案 落案 查案 调查 盘问 录口供 搜查 拘捕 保释
消防 救护 急救 心肺复苏 人工呼吸 止血 包扎 担架 输血 输液
防火 逃生 撤离 集合 警报 灭火器 消火栓 烟雾 有毒 中毒
地震 海啸 暴风 水浸 塌方 泥石流 救灾 避难 物资 捐款
义工 志愿者 服务 慈善 捐赠 筹款 基金 拨款 资助 赞助
活动 庆祝 仪式 典礼 开幕 闭幕 颁奖 表演 抽奖 摊位
广场 会场 展览 博物馆 画廊 剧院 音乐厅 体育馆 运动场 泳池
门票 入场 退场 座位 包厢 前排 后排 走道 出口 入口
化妆品 护肤品 洗头水 护发素 牙膏 牙刷 剃须刀 指甲钳 棉花 纱布
早期 晚期 急性 慢性 传染 免疫 疫苗 接种 隔离 检测
验血 照X光 超声波 磁力共振 化验 报告 指数 正常 异常 复查
处方 配药 服药 副作用 禁忌 剂量 疗程 复诊 出院 康复
养生 食疗 补品 汤水 煲汤 炖品 药材 人参 枸杞 红枣
太极 气功 冥想 瑜伽 打坐 深呼吸 拉筋 按摩 推拿 针灸
减肥 增肌 塑形 跑步机 哑铃 杠铃 仰卧起坐 深蹲 俯卧撑 平板支撑
球赛 决赛 准决赛 分组赛 加时 点球 入球 犯规 红牌 黄牌
教练 裁判 球员 前锋 中场 后卫 守门员 替补 受伤 退役
冠军 亚军 季军 奖杯 奖牌 金牌 银牌 铜牌 纪录 打破
行李 手提 寄舱 超重 安检 登机 起飞 降落 转机 延误
签证 入境 出境 海关 申报 免税 退税 兑换 汇率 外币
酒店 民宿 旅馆 入住 退房 房卡 叫醒 客房 前台 大堂
景点 古迹 名胜 自然 瀑布 温泉 沙滩 岛屿 邮轮 观光
`.trim().split(/\s+/).filter(Boolean);

const unique = [...new Set(WORDS)];
console.log(`准备导入 ${unique.length} 个粤语补充词汇3（level 4 = 已知）`);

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
