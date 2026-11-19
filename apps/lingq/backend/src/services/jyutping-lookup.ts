/**
 * Jyutping Lookup — Cantonese romanization for individual Han characters.
 *
 * Jyutping is looked up per character and concatenated, which is how the
 * reading-aid service consumes it (`parseJyutpingSyllables` splits the result
 * back into syllables by the trailing tone digit).
 *
 * This is a curated table covering common characters. Characters that are not
 * present simply produce no reading, and the jyutping aid is then omitted for
 * that token rather than showing something wrong.
 */

/** Single-character readings: 漢字 → jyutping syllable with tone digit (1-6). */
const CHAR_READINGS: Record<string, string> = {
  // Pronouns / common function words
  我: 'ngo5', 你: 'nei5', 佢: 'keoi5', 哋: 'dei6',
  的: 'dik1', 嘅: 'ge3', 咗: 'zo2', 喺: 'hai2', 係: 'hai6',
  唔: 'm4', 冇: 'mou5', 有: 'jau5', 無: 'mou4', 不: 'bat1',
  們: 'mun4',
  這: 'ze2', 個: 'go3', 呢: 'ni1', 嗰: 'go2', 啲: 'di1',
  乜: 'mat1', 咩: 'me1', 邊: 'bin1', 度: 'dou6', 點: 'dim2',
  同: 'tung4', 和: 'wo4', 或: 'waak6', 但: 'daan6', 就: 'zau6',
  都: 'dou1', 也: 'jaa5', 很: 'han2', 好: 'hou2', 太: 'taai3',
  最: 'zeoi3', 更: 'gang3', 再: 'zoi3', 又: 'jau6', 仲: 'zung6',

  // Verbs
  是: 'si6', 在: 'zoi6', 做: 'zou6', 去: 'heoi3',
  來: 'loi4', 返: 'faan1', 走: 'zau2', 食: 'sik6', 飲: 'jam2',
  睇: 'tai2', 聽: 'ting1', 講: 'gong2', 話: 'waa6', 說: 'syut3',
  寫: 'se2', 讀: 'duk6', 學: 'hok6', 教: 'gaau3', 識: 'sik1',
  知: 'zi1', 想: 'soeng2', 要: 'jiu3', 需: 'seoi1', 可: 'ho2',
  能: 'nang4', 會: 'wui5', 得: 'dak1', 使: 'sai2', 用: 'jung6',
  買: 'maai5', 賣: 'maai6', 換: 'wun6', 給: 'kap1', 拿: 'naa4',
  開: 'hoi1', 關: 'gwaan1', 出: 'ceot1', 入: 'jap6', 上: 'soeng6',
  落: 'lok6', 過: 'gwo3', 到: 'dou3', 起: 'hei2', 住: 'zyu6',
  坐: 'co5', 站: 'zaam6', 行: 'hang4', 跑: 'paau2', 飛: 'fei1',
  作: 'zok3', 成: 'sing4', 為: 'wai4', 現: 'jin6', 發: 'faat3',
  究: 'gau3', 研: 'jin4', 驚: 'ging1', 訝: 'ngaa6', 令: 'ling6',
  突: 'dat6', 破: 'po3', 造: 'zou6', 建: 'gin3', 立: 'lap6',

  // Nouns
  人: 'jan4', 家: 'gaa1', 屋: 'uk1', 門: 'mun4', 窗: 'coeng1',
  水: 'seoi2', 火: 'fo2', 山: 'saan1', 海: 'hoi2', 天: 'tin1',
  地: 'dei6', 日: 'jat6', 月: 'jyut6', 年: 'nin4', 時: 'si4',
  分: 'fan1', 秒: 'miu5', 早: 'zou2', 晚: 'maan5', 夜: 'je6',
  書: 'syu1', 字: 'zi6', 文: 'man4', 語: 'jyu5', 聲: 'sing1',
  音: 'jam1', 心: 'sam1', 手: 'sau2', 腳: 'goek3', 頭: 'tau4',
  眼: 'ngaan5', 耳: 'ji5', 口: 'hau2', 面: 'min6', 身: 'san1',
  錢: 'cin2', 銀: 'ngan4', 幣: 'bai6', 元: 'jyun4', 街: 'gaai1',
  車: 'ce1', 船: 'syun4', 機: 'gei1', 場: 'coeng4', 店: 'dim3',
  飯: 'faan6', 菜: 'coi3', 茶: 'caa4', 果: 'gwo2', 肉: 'juk6',
  科: 'fo1', 技: 'gei6', 術: 'seot6',
  師: 'si1', 生: 'sang1', 友: 'jau5', 朋: 'pang4', 父: 'fu6',
  母: 'mou5', 子: 'zi2', 女: 'neoi5', 男: 'naam4', 兒: 'ji4',

  // Adjectives / descriptive
  大: 'daai6', 小: 'siu2', 多: 'do1', 少: 'siu2', 長: 'coeng4',
  短: 'dyun2', 高: 'gou1', 低: 'dai1', 新: 'san1', 舊: 'gau6',
  快: 'faai3', 慢: 'maan6', 熱: 'jit6', 冷: 'laang5', 白: 'baak6',
  黑: 'hak1', 紅: 'hung4', 藍: 'laam4', 綠: 'luk6', 黃: 'wong4',
  美: 'mei5', 靚: 'leng3', 難: 'naan4', 易: 'ji6', 貴: 'gwai3',
  平: 'peng4', 真: 'zan1', 假: 'gaa2', 對: 'deoi3', 錯: 'co3',
  性: 'sing3', 化: 'faa3', 者: 'ze2',

  // Numbers
  一: 'jat1', 二: 'ji6', 三: 'saam1', 四: 'sei3', 五: 'ng5',
  六: 'luk6', 七: 'cat1', 八: 'baat3', 九: 'gau2', 十: 'sap6',
  百: 'baak3', 千: 'cin1', 萬: 'maan6', 零: 'ling4', 半: 'bun3',

  // Everyday Cantonese vocabulary — particles, food, places and directions
  // that appear constantly in conversational material.
  今: 'gam1', 氣: 'hei3', 下: 'haa6', 啦: 'laa1', 未: 'mei6',
  呀: 'aa1', 餐: 'caan1', 廳: 'teng1', 菠: 'bo1', 蘿: 'lo4',
  油: 'jau4', 杯: 'bui1', 奶: 'naai5', 嘢: 'je5', 系: 'hai6',
  正: 'zeng3', 次: 'ci3', 嚟: 'lei4', 旺: 'wong6', 角: 'gok3',
  搭: 'daap3', 鐵: 'tit3', 方: 'fong1', 便: 'bin6', 工: 'gung1',
  瞓: 'fan3',
};

/**
 * Simplified → traditional character mapping, limited to characters that appear
 * in CHAR_READINGS above. Cantonese material is written in both scripts, and the
 * reading table is keyed on traditional forms, so simplified text would
 * otherwise miss every entry.
 */
const SIMPLIFIED_TO_TRADITIONAL: Record<string, string> = {
  们: '們', 这: '這', 个: '個', 边: '邊', 点: '點',
  无: '無', 时: '時', 语: '語', 声: '聲', 书: '書',
  长: '長', 门: '門', 车: '車', 饭: '飯', 银: '銀',
  钱: '錢', 币: '幣', 场: '場', 机: '機', 船: '船',
  头: '頭', 眼: '眼', 脚: '腳', 学: '學', 会: '會',
  说: '說', 讲: '講', 话: '話', 听: '聽', 读: '讀',
  写: '寫', 买: '買', 卖: '賣', 换: '換', 给: '給',
  开: '開', 关: '關', 过: '過', 来: '來', 归: '歸',
  气: '氣', 热: '熱', 冷: '冷', 红: '紅', 蓝: '藍',
  绿: '綠', 黄: '黃', 贵: '貴', 难: '難', 旧: '舊',
  单: '單', 双: '雙', 万: '萬', 现: '現', 发: '發',
  为: '為', 术: '術', 师: '師', 儿: '兒', 处: '處',
  应: '應', 该: '該', 样: '樣', 后: '後', 里: '裡',
  东: '東', 见: '見', 觉: '覺', 电: '電', 医: '醫',
  纸: '紙', 报: '報', 图: '圖', 园: '園', 铁: '鐵',
  饮: '飲', 汤: '湯', 面: '麵', 鸡: '雞', 鱼: '魚',
  远: '遠', 厅: '廳', 萝: '蘿',
};

/** Normalises a single character to the traditional form used by the table. */
function toTraditional(char: string): string {
  return SIMPLIFIED_TO_TRADITIONAL[char] || char;
}

/**
 * Returns the Jyutping romanization for a word by concatenating per-character
 * readings, or null when any character is missing from the table.
 *
 * Simplified characters are normalised to their traditional form first, so both
 * scripts resolve against the same reading table.
 *
 * Returning null for partial matches is deliberate: a half-romanized word is
 * more confusing to a learner than none at all.
 */
export function lookupJyutping(word: string): string | null {
  if (!word) return null;

  let result = '';
  for (const char of word) {
    const reading = CHAR_READINGS[char] || CHAR_READINGS[toTraditional(char)];
    if (!reading) return null;
    result += reading;
  }
  return result || null;
}

/** Exposed for tests and diagnostics. */
export function getJyutpingCharCount(): number {
  return Object.keys(CHAR_READINGS).length;
}
