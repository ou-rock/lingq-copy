import Database from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';
import { readerDbPath } from './db-path.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const db = new Database(readerDbPath());

const WORDS = `
拖地 抹窗 晾衫 熨衫 摺衫 收衫 挂衫 洗碗 倒垃圾 买餸
中意 钟意 嘢食 嘢饮 嘢着 嘢玩 嘢睇 嘢听 嘢讲 嘢做
收工 放工 手信 利是 红包 派利是 逗利是 贴士 小费 打赏
坳数 扭计 发恶 讲大话 讲笑 玩嘢 搞鬼 整蛊
闩门 开窗 熄灯 开灯 熄电视 开电视 充电 断线 上网 下载
更新 转台 调低 调高 攞嘢 放嘢 搬嘢 抬嘢 拖嘢 丢嘢
掟嘢 执嘢 拣嘢 揾嘢 借嘢 还嘢 送嘢 寄嘢 退嘢 换嘢
修嘢 坏咗 整番 用完 唔够用 够晒 太耐 太快
好似 好似系 或者 定系 不如 宁愿 算啦 由得佢 理得佢
关我咩事 关你咩事 唔关事 有关 无关
拍档 搭档 老友记 知己 闺蜜 死党 损友 情敌
追巴士 赶时间 迟咗 早咗 差啲 好彩 好在
旧同学 旧同事 旧街坊 邻居 业主 租客 中介
加钱 减价 劈价 讲价 还价 开价 底价
早更 夜更 中更 通宵 番更 调更
叫外卖 等位 拼桌 搭台 加位 霸位 留位
煮食 落油 落盐 大火 细火 慢火 武火 文火
切菜 洗菜 备料 装碟 上碟 摆盘 试味 调味
行李箱 背囊 腰包 斜挎包 购物袋 环保袋
地铁站 巴士站 小巴站 电车站 渡轮码头
转乘 补票 出闸 入闸 拍卡 增值
`.trim().split(/\s+/).filter(Boolean);

const unique = [...new Set(WORDS)];
const now = new Date().toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);
const insert = db.prepare(`
  INSERT INTO words (text, language, level, created_at, updated_at)
  VALUES (?, 'cantonese', 4, ?, ?)
  ON CONFLICT(text, language) DO UPDATE SET
    level = CASE WHEN excluded.level > level THEN excluded.level ELSE level END,
    updated_at = excluded.updated_at
`);

let n = 0;
for (const w of unique) {
  const existing = db.prepare("SELECT level FROM words WHERE text = ? AND language = 'cantonese'").get(w);
  insert.run(w, now, now);
  if (!existing) n++;
}

const total = db.prepare("SELECT COUNT(*) c FROM words WHERE language = 'cantonese' AND level >= 3").get();
console.log(`新增 ${n} 个，当前粤语已掌握词汇：${total.c} 个`);
