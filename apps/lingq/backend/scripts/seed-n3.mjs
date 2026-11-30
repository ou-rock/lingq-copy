/**
 * Seed JLPT N3 vocabulary (~1000 words) as "known" (level 4) for Japanese.
 *
 * Run: node scripts/seed-n3.mjs
 * Idempotent — safe to re-run. Only upgrades, never downgrades.
 */

import Database from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';
import { readerDbPath } from './db-path.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = readerDbPath();
const db = new Database(dbPath);

// N3 level vocabulary — builds on N5/N4. Roughly 1000 words covering the
// intermediate range: more abstract nouns, compound verbs, -te form idioms,
// keigo basics, and the connectors that glue complex sentences together.
const WORDS = `
挨拶 相手 愛 合図 相変わらず 空く 明ける 預ける 預かる 汗 味わう 与える
当たり前 当てる 暴れる 溢れる 余る 表す 現れる 争う 改める 合わせる 案内
以来 意外 生き生き 息 意識 一度に 一般 移動 命 祈る 違反 印象 植える 受け取る
受け止める 失う 疑う 薄い 打つ 写す 移す 美しい 訴える 奪う 埋める 裏 裏切る
売り上げ 運動 影響 営業 栄養 笑顔 得る 演じる 追い掛ける 応じる 応援 横断
お辞儀 押さえる 恐れる 教わる 落ち着く 驚かす 思い出 思い付く 表 及ぼす 泳ぎ
下ろす 温度 恩 解決 改善 改良 外出 会話 帰り 限る 掛かる 囲む 確認 確実
掛ける 重ねる 飾る 数える 固まる 形 片付く 勝ち 活動 活躍 悲しむ 構う 構える
我慢 通う 通す 通り 通り過ぎる 関する 環境 感覚 感激 観光 感じる 感心 感動 完成
完全 管理 関連 記憶 期間 聞こえる 危険 記事 基準 季節 期待 気付く 基本 決まり
厳しい 客 急激 休憩 給料 教育 競争 協力 距離 記録 禁止 緊張 金属 苦しい
苦しむ 加える 区別 比べる 暮らす 暮れる 苦労 加わる 計画 経験 敬語 傾向
経済 芸術 契約 劇 結果 結局 欠点 気配 原因 現在 現象 現実 現代 言語 限界
効果 合格 攻撃 工業 貢献 行動 交流 超える 凍る 心掛ける 故障 答える 異なる
断る 好む この間 細かい 込む ごみ 混雑 今後 根拠 根本 差 際 最高 最低
最終 再び 材料 逆らう 探す 下げる 支える 避ける 差し上げる 指す 誘う 騒ぐ
触る 参加 産業 賛成 残念 幸い 仕上げる 仕方 指揮 資金 刺激 事件 事故 支持
自然 実際 実施 実現 実行 実績 実態 失望 指導 芝居 支配 渋い 絞る 事務 地味
市民 社会 邪魔 自由 周囲 集合 就職 修理 重要 主張 出席 出版 出発 趣味 紹介
障害 状況 条件 状態 情報 将来 食欲 処理 資料 知り合い 進学 人口 信号 親切
人生 人物 進歩 図 水準 数字 過ごす 過ぎる 救う 優れる 少しも すっかり
素直 すなわち すべて 済む 正確 制度 成長 成績 性格 整理 責任 世紀 積極的
設計 設備 説明 攻める 世話 全員 専門 総合 想像 相談 相当 操作 増加 創造 存在
育てる 備える 対策 態度 逮捕 代表 対立 高める 確か 足す 助かる 戦う 立場
達する 例える 楽しむ 頼る 単位 単純 担当 小さな 知恵 近づく 力 違い
地方 着々 注意 注文 調子 調整 挑戦 直接 著しい 散る 追加 通じる 付き合う
作り上げる つなぐ つながる 詰める つもる 釣り合い 提案 抵抗 程度 適切 適当
手続き 徹底 鉄 出来事 展開 伝統 問い合わせ 当然 登場 特徴 届ける 整える
取り上げる 取り入れる 取り消す 努力 仲間 流す 長引く 殴る 情け 悩む 成り立つ
慣れ 匂い 逃がす 逃げる 日常 認める 抜く 抜ける 盗む 値 熱心 狙う 値段
寝坊 伸ばす 延びる 述べる 乗り換える 載せる 覗く 除く 残す 残る 伸びる
把握 配る 弾く 激しい 外す 発揮 発見 発想 発達 発展 離す 離れる 話し合う
花見 幅 省く 払う 腹 番組 反応 反省 判断 範囲 引き受ける 引き出す 引っ張る
批判 人々 日々 評価 評判 開く 品 品質 不安 不思議 含む 普段 物価 物質 物理
ぶつかる 不満 振り返る 触れる 雰囲気 分析 分野 平均 平和 別 減らす 弁護士
方向 方針 方法 報告 法律 訪問 ぼんやり 負ける 任せる 守る 真似 招く 迷う
混ぜる 学ぶ まとまる まとめる 回す 周り 満足 見送る 見込み 認める 見直す
見慣れる 見守る 魅力 向かう 向く 向ける 無視 結び付く 胸 迷惑 目立つ 珍しい
目指す 設ける 燃える 申し込む 目的 戻す 求める 役割 やがて 優しい 休める
雇う 許す 揺れる 要求 容易 要素 余裕 頼る 来 利益 理解 理想 立派 利用
留学 流行 量 良心 冷静 連続 論文 分ける 割合 割る
`.trim().split(/\s+/).filter(Boolean);

const unique = [...new Set(WORDS)];
console.log(`准备导入 ${unique.length} 个日语 N3 词汇（level 4 = 已知）`);

const now = new Date().toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);
const insert = db.prepare(`
  INSERT INTO words (text, language, level, created_at, updated_at)
  VALUES (?, 'japanese', 4, ?, ?)
  ON CONFLICT(text, language) DO UPDATE SET
    level = CASE WHEN excluded.level > level THEN excluded.level ELSE level END,
    updated_at = excluded.updated_at
`);

const tx = db.transaction(() => {
  let inserted = 0;
  let upgraded = 0;
  for (const word of unique) {
    const existing = db.prepare(
      "SELECT level FROM words WHERE text = ? AND language = 'japanese'"
    ).get(word);
    insert.run(word, now, now);
    if (!existing) inserted++;
    else if (existing.level < 4) upgraded++;
  }
  return { inserted, upgraded };
});

const result = tx();
const total = db.prepare(
  "SELECT COUNT(*) c FROM words WHERE language = 'japanese' AND level >= 3"
).get();

console.log(`完成：新增 ${result.inserted} 个，升级 ${result.upgraded} 个`);
console.log(`当前日语已掌握词汇（level >= 3）：${total.c} 个`);
