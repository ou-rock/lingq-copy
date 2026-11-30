/**
 * Seed JLPT N5 + N4 core vocabulary as "known" (level 4) for Japanese.
 *
 * These are words the learner already knows. Setting them to level 4 means:
 * - They don't appear as blue (new) in lessons
 * - They're available for immersion definitions (level >= 3)
 * - They're available for AI rewriting (the "known word" vocabulary)
 *
 * Run: node scripts/seed-jlpt.mjs
 */

import Database from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';
import { readerDbPath } from './db-path.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = readerDbPath();
const db = new Database(dbPath);

// N5 core (~800 words) + N4 additions (~700 most common), deduplicated.
// This is a representative set; each learner's vocabulary is different, but
// these are the words essentially everyone at N4 level knows.
const WORDS = `
私 あなた 彼 彼女 人 友達 先生 学生 子供 男 女 父 母 兄 姉 弟 妹 家族 名前
今日 明日 昨日 今 朝 昼 夜 午前 午後 毎日 毎朝 毎晩 今週 来週 先週 今月 来月 先月 今年 来年 去年
時 分 秒 時間 半 何時 月曜日 火曜日 水曜日 木曜日 金曜日 土曜日 日曜日
一 二 三 四 五 六 七 八 九 十 百 千 万 何 いくつ いくら
学校 大学 教室 図書館 病院 銀行 郵便局 駅 空港 会社 店 レストラン ホテル 公園 映画館
部屋 家 ドア 窓 机 椅子 ベッド テーブル 電気 時計 鏡
車 電車 バス 自転車 飛行機 タクシー 地下鉄 道 橋 信号
食べる 飲む 作る 買う 売る 料理 朝ごはん 昼ごはん 晩ごはん お茶 水 牛乳 ジュース コーヒー
肉 魚 野菜 果物 米 パン 卵 砂糖 塩 醤油
行く 来る 帰る 出る 入る 乗る 降りる 歩く 走る 泳ぐ 飛ぶ 止まる 着く 届く
見る 聞く 話す 読む 書く 教える 習う 勉強する 覚える 忘れる 考える 思う 知る 分かる
言う 答える 聞く 呼ぶ 笑う 泣く 歌う 踊る 遊ぶ
する やる なる ある いる できる 持つ 使う 置く 取る 待つ 始める 終わる 続ける
会う 出会う 別れる 助ける 頼む 送る 届ける 貸す 借りる 返す
起きる 寝る 休む 座る 立つ 開ける 閉める 押す 引く 切る 洗う 消す つける
着る 脱ぐ 履く かぶる かける 持つ 選ぶ
働く 勤める 辞める 通う 間に合う 遅れる 急ぐ
天気 雨 雪 風 雲 空 太陽 月 星
春 夏 秋 冬 暑い 寒い 暖かい 涼しい 温かい
大きい 小さい 長い 短い 高い 低い 広い 狭い 多い 少ない 新しい 古い 若い
良い 悪い 正しい 難しい 易しい 簡単 複雑 大切 大事 必要 便利 不便
きれい 汚い 静か うるさい 明るい 暗い 重い 軽い 厚い 薄い 太い 細い 固い 柔らかい
楽しい 嬉しい 悲しい 怖い 寂しい 恥ずかしい 優しい 厳しい 忙しい 暇
赤 青 白 黒 緑 黄色 色
上 下 前 後ろ 右 左 中 外 横 隣 向こう 近く 遠く こちら そちら あちら
北 南 東 西
ここ そこ あそこ どこ こっち そっち あっち
この その あの どの これ それ あれ どれ
いつ なぜ どう どうして どうやって なんで
もう まだ もっと ずっと すぐ ちょうど たぶん きっと 必ず 絶対 本当に とても 少し ちょっと
全部 全然 たくさん いっぱい 一番 特に だけ しか ほど くらい
そして それから でも しかし だから ところで
はい いいえ ええ うん ああ
お願いします ありがとう すみません ごめんなさい おはよう こんにちは こんばんは さようなら
元気 病気 薬 医者 熱 痛い 体 頭 目 耳 鼻 口 手 足 指 髪 顔 心 声
仕事 会議 予定 約束 問題 質問 答え 意味 理由 結果 経験 練習 準備 計画 予約 連絡
話 言葉 文 文章 本 雑誌 新聞 手紙 メール 電話 写真 絵 地図 番号
趣味 旅行 散歩 買い物 音楽 映画 スポーツ ゲーム テレビ ラジオ インターネット
お金 値段 無料 安い 高い 払う 貯める
物 荷物 鍵 傘 財布 かばん 箱 袋
気持ち 気 心配 安心 興味 自信 感じ
国 町 村 世界 社会 文化 歴史 政治 経済
お正月 誕生日 祭り パーティー プレゼント
試験 テスト 点 成績 合格 卒業 入学
生活 生まれる 死ぬ 育つ 結婚 引っ越す
変わる 変える 決める 決まる 選ぶ 集める 集まる 届く 届ける
増える 減る 上がる 下がる 進む 戻る 通る 過ぎる 間違える 直す 治す
開く 閉まる 付く 消える 見つける 見つかる 落ちる 落とす 壊す 壊れる
触る 動く 動かす 止める 運ぶ 片付ける 並べる 比べる 調べる 確かめる
慣れる 疲れる 困る 驚く 怒る 謝る 褒める 叱る
信じる 諦める 頑張る 努力する 成功 失敗
最初 最後 次 前回 今回 全体 部分 半分
以上 以下 以内 以外 間 途中 反対 同じ 違う 別
普通 特別 自由 丁寧 正確 適当 真面目
`.trim().split(/\s+/).filter(Boolean);

// Deduplicate
const unique = [...new Set(WORDS)];

console.log(`准备导入 ${unique.length} 个日语 N5/N4 基础词汇（level 4 = 已知）`);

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
console.log('沉浸释义和认知极简改写现在拥有丰富得多的词表。');
