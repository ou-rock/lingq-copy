// 语法构式抽取（零 LLM 成本）：在 analyze.ts 已经切好的 MeCab token 流上做确定性规则匹配。
//
// 为什么需要它（设计文档 §14.2 / §13.4）：
//   理解度拆成词汇/语法/篇章/领域四维，其中「语法需求」必须来自文本本身的客观构式，
//   不能接收用户词库（否则 §13.2 B 组的词库规模污染会伪装成语法能力漂移）。
//   analyze.ts 的分词流本来就切出了完整的功能词/助词/助动词，只是内容词循环把它们丢了；
//   这里把那条流捡回来做旁路匹配，不需要 LLM、不需要人工标注语法表，同一输入永远同一输出。
//
// 实现原则：
//   1. 声明式规则表——每条规则 = { id, label, level, match(tokens, i) => 消耗 token 数或 0 }；
//      扫描每个句子的每个 token，命中即累加，不同规则可以重叠命中（「食べられます」既是
//      礼貌体也是被动也是可能，如实各记一条，粒度分层要求不强行消歧）。
//   2. 以 surface/base 为主，pos/posDetail 只在分词器给了词性时用来排除明显误判
//      （例如词典动词「入れる」不当受身助动词）——回落分词器没有词性，规则仍要能命中。
//   3. 日语认三种 token 化形状：MeCab 拆开的裸功能词（「食べ / まし / た」）、
//      后缀收尾的合体词（「食べました」）、以及跨 token 的序列（「て / いる」）。
//      德语无词性标注，全部走小写化 surface/key 关键词匹配。
/**
 * 输入 token：与 analyze.ts 的 DetailedToken 结构兼容（surface/key/pos/posDetail/base），
 * 因此调用方可以直接把 tokenizeDetailed() 的 streams 透传进来。
 */
export interface GrammarToken {
  surface: string;
  key: string;
  pos: string;
  posDetail: string;
  base: string;
}

/** 抽取结果：一篇文本里出现过的语法构式及其出现次数。 */
export interface GrammarPattern {
  id: string;
  label: string;
  level: number;
  count: number;
}

/** 单条规则：level 对日语是 JLPT 1-5（N5..N1），对德语是 CEFR 1-5（A1..C1）。 */
interface GrammarRule {
  id: string;
  label: string;
  level: number;
  /** 在第 i 个 token 上尝试命中；返回消耗的 token 数（0 = 未命中，>0 = 命中并吃掉这么多）。 */
  match: (tokens: GrammarToken[], i: number) => number;
}

// ─── 判定基元 ───

/** 归一键：分词器给了 key 就用它，否则退回 surface；统一小写供德语关键词匹配。 */
function norm(t: GrammarToken | undefined): string {
  if (!t) return '';
  return (t.key || t.surface || '').toLowerCase();
}

/** surface 或归一键 等于给定词表之一。 */
function isWord(t: GrammarToken | undefined, words: readonly string[]): boolean {
  if (!t) return false;
  return words.includes(t.surface) || words.includes(norm(t));
}

/** surface 或归一键 以给定后缀之一收尾（动词活用形态万千，后缀是最稳的锚）。 */
function endsWithAny(t: GrammarToken | undefined, suffixes: readonly string[]): boolean {
  if (!t) return false;
  const n = norm(t);
  return suffixes.some((s) => (t.surface || '').endsWith(s) || n.endsWith(s));
}

function startsWithAny(t: GrammarToken | undefined, prefixes: readonly string[]): boolean {
  if (!t) return false;
  const n = norm(t);
  return prefixes.some((s) => (t.surface || '').startsWith(s) || n.startsWith(s));
}

/** 内容词性：这些词性下的「た/で/ない」是名词或实词的一部分，不当活用助动词。
 *  注意：不包含「助詞」——Kuromoji 把接续助词「て/で/ば/し/のに」全部标为 pos='助詞'。 */
function isContentPos(t: GrammarToken | undefined): boolean {
  if (!t || !t.pos) return false;
  return t.pos === '名詞' || t.pos === '接続詞' || t.pos === '副詞' || t.pos === '感動詞' || t.pos === '連体詞' || t.pos === '接頭詞';
}

const JA_PUNCT_RE = /^[。、！？!?…「」『』（）()・\s]+$/;

/**
 * 多 token 构式匹配规则：兼容 Kuromoji 把同一构式拆成 2..7 个 token（如 わけ|で|は|ない、
 * に|も|かかわら|ず、に|違い|ない）与回落分词合体成单个 token 两种形状。
 * 从位置 i 起向后拼接最多 maxSpan 个非标点 token 的 surface，精确命中任一变体（或单 token 后缀命中）即返回消耗 token 数。
 */
function phraseRule(
  id: string,
  label: string,
  level: number,
  variants: readonly string[],
  opts?: { exactOnly?: boolean; guard?: (tokens: GrammarToken[], i: number, used: number) => boolean },
): GrammarRule {
  const maxLen = Math.max(...variants.map((v) => v.length), 1);
  const variantSet = new Set(variants);
  return {
    id,
    label,
    level,
    match: (tokens, i) => {
      const first = tokens[i];
      if (!first || JA_PUNCT_RE.test(first.surface)) return 0;
      let joined = '';
      for (let k = 0; k < 7 && i + k < tokens.length; k++) {
        const cur = tokens[i + k];
        if (!cur || JA_PUNCT_RE.test(cur.surface)) break;
        joined += cur.surface;
        if (variantSet.has(joined)) {
          const used = k + 1;
          if (!opts?.guard || opts.guard(tokens, i, used)) return used;
        }
        if (k === 0 && !opts?.exactOnly) {
          for (const v of variants) {
            if (v.length >= 2 && joined.length > v.length && joined.endsWith(v)) {
              if (!opts?.guard || opts.guard(tokens, i, 1)) return 1;
            }
          }
        }
        if (joined.length >= maxLen + 4) break;
      }
      return 0;
    },
  };
}

/** 日语：连用形 + 复合动词（〜始める / 〜続ける / 〜終わる），不误接在 て/で 之后。 */
function compoundVerbRule(
  id: string,
  label: string,
  level: number,
  secondStems: readonly string[],
): GrammarRule {
  return {
    id,
    label,
    level,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t) return 0;
      // 合体：読み始める / 食べ終わった
      for (const s of secondStems) {
        if (t.surface.length > s.length + 1 && t.surface.includes(s)) {
          const idx = t.surface.indexOf(s);
          const before = t.surface.slice(0, idx);
          if (before && !before.endsWith('て') && !before.endsWith('で')) return 1;
        }
      }
      // 拆分：动词连用形 + 始め/続け/終わ（Kuromoji：読み[動詞] + 始め[動詞]）
      if (secondStems.some((s) => t.surface.startsWith(s))) {
        const prev = tokens[i - 1];
        if (prev && (prev.pos === '動詞' || (!prev.pos && prev.surface.length >= 2 && !prev.surface.endsWith('て') && !prev.surface.endsWith('で')))) {
          return 1;
        }
      }
      return 0;
    },
  };
}

// ─── 规则工厂（保持规则表声明式） ───

/** 功能词规则：token 本身就是助词/连词/代名词（德文关键词全走这条）。 */
function wordRule(id: string, label: string, level: number, words: readonly string[]): GrammarRule {
  return { id, label, level, match: (tokens, i) => (isWord(tokens[i], words) ? 1 : 0) };
}

/** 后缀规则：动词/助动词的活用收尾（食べました → ました；kommt → mmt 前的 komm）。 */
function suffixRule(
  id: string,
  label: string,
  level: number,
  suffixes: readonly string[],
  guard?: (t: GrammarToken) => boolean,
): GrammarRule {
  return {
    id,
    label,
    level,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t || !endsWithAny(t, suffixes)) return 0;
      return guard && !guard(t) ? 0 : 1;
    },
  };
}

/** 序列规则：连续 token 依次满足谓词，全中则消耗整个序列。 */
function seqRule(
  id: string,
  label: string,
  level: number,
  ...pats: Array<(t: GrammarToken) => boolean>
): GrammarRule {
  return {
    id,
    label,
    level,
    match: (tokens, i) => {
      for (let k = 0; k < pats.length; k++) {
        const t = tokens[i + k];
        if (!t || !pats[k](t)) return 0;
      }
      return pats.length;
    },
  };
}

/**
 * 补助动词链规则：て/た 形 + 补助动词（いる・しまう・おく・あげる・くれる・もらう・ください・いく・くる）。
 * 同时认「食べ / て / いる」（MeCab 拆分）与「食べている」（回落分词合体）两种形状，
 * 否则同一条构式会在不同分词路径下一条命中一条落空。
 */
function auxChainRule(
  id: string,
  label: string,
  level: number,
  forms: readonly string[],
  connectors: readonly string[],
): GrammarRule {
  return {
    id,
    label,
    level,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t) return 0;
      // 合体词：食べてしまった → 锚点仍是整词的收尾；要求词干在场，
      // 否则「である」会被误认成「〜てある」、「でやる」被误认成「〜てやる」
      for (const c of connectors) {
        for (const f of forms) {
          const merged = c + f;
          if (t.surface.length > merged.length && endsWithAny(t, [merged])) return 1;
        }
      }
      // 拆分：て + しまう（ます・た・ない 等叠加都挂在补助动词上，用前缀认）
      if (connectors.some((c) => t.surface === c || endsWithAny(t, [c]))) {
        const nxt = tokens[i + 1];
        if (nxt && forms.some((f) => startsWithAny(nxt, [f]))) return 2;
      }
      return 0;
    },
  };
}

/** 日语：て形锚点谓词（兼容 Kuromoji 给接续助词「て/で」标 pos='助詞'，同时排除格助词「で」）。 */
const jaConnector = (...cs: string[]) => (t: GrammarToken) =>
  !!t
  && !isContentPos(t)
  && !(t.posDetail && t.posDetail.includes('格助詞'))
  && (cs.some((c) => t.surface === c) || (t.pos !== '助詞' && endsWithAny(t, cs)));

// ─── 日语规则表（JLPT N5–N1） ───
//
// level 1..5 对应 N5..N1。形态兼容三种 token 化：MeCab 拆开的裸功能词、
// 回落分词合成的合体词、以及跨 token 序列，三者用同一条规则的同一 id 归一。

const JA_RULES: GrammarRule[] = [
  // ── N5：判断、动词基础活用、助词、形容词、愿望、进行 ──
  suffixRule('ja-polite-masu', '礼貌体 〜ます', 1, ['ます']),
  suffixRule('ja-polite-past', '礼貌过去 〜ました', 1, ['ました', 'まし']),
  suffixRule('ja-polite-neg', '礼貌否定 〜ません', 1, ['ません', 'ませ']),
  phraseRule('ja-polite-neg-past', '礼貌否定过去 〜ませんでした', 1, ['ませんでした', 'ませんでし']),
  suffixRule('ja-copula-desu', '礼貌判断 〜です', 1, ['です']),
  suffixRule('ja-copula-deshou', '推量 〜でしょう', 1, ['でしょう', 'でしょ']),
  {
    id: 'ja-copula-da',
    label: '简体判断 〜だ',
    level: 1,
    // 严格看 surface === 'だ'，避免「静かな」里 な[助動詞, base='だ'] 误报简体判断
    match: (tokens, i) => (tokens[i]?.surface === 'だ' ? 1 : 0),
  },
  phraseRule('ja-copula-dearu', '书面判断 〜である', 1, ['である', 'であります', 'であった']),
  phraseRule('ja-copula-datta', '过去判断 〜だった／〜でした', 1, ['だった', 'でした']),
  {
    id: 'ja-verb-past',
    label: '动词过去 〜た／〜だ',
    level: 1,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t || isContentPos(t) || t.pos === '助詞') return 0;
      // 严格看 surface 结尾，不看 base/key（否则 静かな 的 key='だ' 会误报过去时）
      if (!t.surface.endsWith('た') && !t.surface.endsWith('だ')) return 0;
      if (t.surface === 'だ') return 0; // 判断助动词 だ 由 ja-copula-da 承担
      // 传闻・样态・推断的「そうだ／ようだ」是另一族构式，不是动词过去
      if (/(?:そうだ|そうで|そうに|そうな|ようだ|ようで|みたいだ)$/.test(t.surface)) return 0;
      if (t.pos === '助動詞') {
        const prev = tokens[i - 1];
        // 礼貌过去 まし+た、判断过去 だっ+た、形容词过去 かっ+た 都由专用规则覆盖，但助动词 た 仍属过去形
        if (prev && prev.surface === 'そう') return 0;
        return 1;
      }
      // 无词性（回落分词合体）时要求词干在场，孤立的一个「た」不猜
      return t.surface.length >= 2 ? 1 : 0;
    },
  },
  {
    id: 'ja-verb-neg',
    label: '动词否定 〜ない',
    level: 1,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t || isContentPos(t) || t.pos === '助詞') return 0;
      if (t.pos === '助動詞' && (isWord(t, ['ん', 'ぬ']) || endsWithAny(t, ['ない', 'ぬ']))) return 1;
      return endsWithAny(t, ['ない']) && t.surface.length >= 3 ? 1 : 0;
    },
  },
  phraseRule('ja-verb-neg-past', '动词否定过去 〜なかった', 1, ['なかった', 'なかつた']),
  {
    id: 'ja-verb-te',
    label: 'て形（中顿／接续）',
    level: 1,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t || isContentPos(t)) return 0;
      // Kuromoji 给接续助词 て/で 标 pos='助詞'（posDetail 含 接続助詞 或空）
      if (t.surface === 'て') {
        if (t.pos === '助詞' || t.pos === '助動詞') return 1;
        return 0;
      }
      if (t.surface === 'で') {
        if (t.posDetail && t.posDetail.includes('格助詞')) return 0;
        const prev = tokens[i - 1];
        // 格助词「学校で」前是名詞；拨音便て形「読んで」「飲んで」前是動詞/助動詞/形容詞
        if (t.pos === '助動詞') return 1;
        if (t.pos === '助詞' && prev && (prev.pos === '動詞' || prev.pos === '助動詞' || prev.pos === '形容詞')) return 1;
        return 0;
      }
      if (t.pos === '助詞') return 0;
      return (t.surface.endsWith('て') || t.surface.endsWith('で')) && t.surface.length >= 2 ? 1 : 0;
    },
  },
  wordRule('ja-question-ka', '疑问 〜か', 1, ['か', 'かい']),
  wordRule('ja-particle-wa', '提示助词 は', 1, ['は']),
  wordRule('ja-particle-ga', '主格/接续助词 が', 1, ['が']),
  // 严格只匹配宾格助词「を」，不把敬语接头词「お」当成宾格助词
  wordRule('ja-particle-wo', '宾格助词 を', 1, ['を']),
  wordRule('ja-particle-ni', '助词 に（对象/时间/方向）', 1, ['に']),
  wordRule('ja-particle-de', '助词 で（场所/手段/范围）', 1, ['で']),
  wordRule('ja-particle-to', '助词 と（并列/引用）', 1, ['と']),
  wordRule('ja-particle-kara', '助词 から（起点）', 1, ['から']),
  wordRule('ja-particle-made', '助词 まで（终点）', 1, ['まで']),
  wordRule('ja-particle-no', '助词 の（所属/连体）', 1, ['の']),
  wordRule('ja-particle-he', '助词 へ（方向）', 1, ['へ']),
  wordRule('ja-particle-mo', '助词 も（同类追加）', 1, ['も']),
  wordRule('ja-particle-ya', '助词 や（不完全列举）', 1, ['や']),
  {
    id: 'ja-particle-ne',
    label: '终助词 ね（确认）',
    level: 1,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t) return 0;
      if (t.surface === 'ね') return 1;
      // 仅在助词且非连体形「静かな部屋」（pos='助動詞'）时算终助词 な
      if (t.surface === 'な' && t.pos === '助詞') return 1;
      return 0;
    },
  },
  wordRule('ja-particle-yo', '终助词 よ（强调）', 1, ['よ', 'ぞ', 'ぜ']),
  phraseRule('ja-i-adj-neg', 'い形容词否定 〜くない', 1, ['くない', 'くありません', 'くなかった']),
  phraseRule('ja-i-adj-past', 'い形容词过去 〜かった', 1, ['かった', 'かったです']),
  phraseRule('ja-i-adj-te', 'い形容词て形 〜くて', 1, ['くて']),
  {
    id: 'ja-i-adj-plain',
    label: 'い形容词（终止形）',
    level: 1,
    match: (tokens, i) => ((tokens[i]?.pos ?? '').startsWith('形容詞') ? 1 : 0),
  },
  phraseRule('ja-na-adj-neg', 'な形容词否定 〜じゃない', 1, [
    'じゃない', 'じゃありません', 'ではない', 'ではありません', 'じゃなかった', 'ではなかった',
  ]),
  {
    id: 'ja-na-adj-plain',
    label: 'な形容词（连体形）',
    level: 1,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t) return 0;
      if ((t.posDetail || t.pos || '').startsWith('形状詞') || (t.posDetail || '').includes('形容動詞')) return 1;
      // Kuromoji 一级词性下：「静か[名詞] + な[助動詞, base='だ'] + 部屋[名詞]」
      if (t.surface === 'な' && t.pos === '助動詞' && (t.base === 'だ' || t.key === 'だ')) {
        const prev = tokens[i - 1];
        const next = tokens[i + 1];
        if (prev && prev.pos === '名詞' && next && next.pos === '名詞') return 1;
      }
      return 0;
    },
  },
  suffixRule('ja-want-tai', '愿望 〜たい', 1, ['たい', 'たかった', 'たいです']),
  suffixRule('ja-want-hoshii', '需求 〜ほしい', 1, ['ほしい', '欲しい', 'ほしくない', 'ほしかった']),
  auxChainRule('ja-progressive', '进行/状态 〜ている', 1, ['いる', 'おる'], ['て', 'で']),
  auxChainRule('ja-request-kudasai', '请求 〜てください', 1, ['くださ', '下さ'], ['て', 'で']),
  {
    id: 'ja-volitional',
    label: '意志/劝诱 〜よう・〜ましょう',
    level: 1,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t) return 0;
      if (!endsWithAny(t, ['ましょう', 'よう', 'おう'])) return 0;
      // 「〜ように」「〜ような」「〜だろう」是别的构式，不抢
      return endsWithAny(t, ['ように', 'ような', 'ようで', 'だろう', 'でしょう']) ? 0 : 1;
    },
  },
  wordRule('ja-existence-aru', '存在/所有 〜ある', 1, ['ある', 'あります', 'あった', 'あって', 'ありません']),
  wordRule('ja-existence-iru', '存在（有生命）〜いる', 1, ['いる', 'います', 'いた', 'いて', 'いません', 'おる', 'おり']),
  wordRule('ja-conjunction-soshite', '顺接 そして／それから', 1, ['そして', 'それから', 'その後']),
  wordRule('ja-conjunction-demo', '转折 でも／しかし', 1, ['でも', 'しかし', 'ただし']),

  // ── N4–N3：补助动词链、义务/许可、条件让步接续、授受、比较、时间 ──
  auxChainRule('ja-te-shimau', '完成/遗憾 〜てしまう', 2, ['しま'], ['て', 'で']),
  auxChainRule('ja-te-oku', '准备 〜ておく', 2, ['おき', '置い'], ['て', 'で']),
  auxChainRule('ja-te-aru', '结果状态 〜てある', 2, ['ある'], ['て', 'で']),
  auxChainRule('ja-te-ageru', '授与 〜てあげる', 2, ['あげ', '上げ', 'やる'], ['て', 'で']),
  auxChainRule('ja-te-kureru', '受益 〜てくれる', 2, ['くれ'], ['て', 'で']),
  auxChainRule('ja-te-morau', '受益接受 〜てもらう', 2, ['もらっ', 'もらい', 'いただき', 'ちょうだい'], ['て', 'で']),
  auxChainRule('ja-te-hoshii', '希望 〜てほしい', 2, ['ほし', '欲し'], ['て', 'で']),
  {
    id: 'ja-te-iku',
    label: '推移/远去 〜ていく',
    level: 2,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t) return 0;
      if (endsWithAny(t, ['ていく', 'でいく', 'ていった', 'ていきます'])) return 1;
      if (!jaConnector('て', 'で')(t)) return 0;
      const nxt = tokens[i + 1];
      return nxt && startsWithAny(nxt, ['いく', 'いき', 'いっ', 'ゆく', '行き', '行っ']) ? 2 : 0;
    },
  },
  {
    id: 'ja-te-kuru',
    label: '推移/近程 〜てくる',
    level: 2,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t) return 0;
      if (endsWithAny(t, ['てくる', 'でくる', 'てきた', 'てきます'])) return 1;
      if (!jaConnector('て', 'で')(t)) return 0;
      const nxt = tokens[i + 1];
      // 「き」单字是「きて」的拆分残留，噪声可接受（计数是文本侧先验）
      return nxt && startsWithAny(nxt, ['くる', 'き', '来', 'きま']) ? 2 : 0;
    },
  },
  seqRule('ja-te-mo-ii', '许可 〜てもいい', 2, jaConnector('て', 'で'), (t) => isWord(t, ['も']),
    (t) => endsWithAny(t, ['いい', 'よい', '良い', 'かまわ', 'けっこう', '結構'])),
  seqRule('ja-te-wa-ikenai', '禁止 〜てはいけない', 2, jaConnector('て', 'で'), (t) => isWord(t, ['は']),
    (t) => endsWithAny(t, ['いけ', 'だめ', 'なら', 'いけない'])),
  {
    id: 'ja-nakereba-naranai',
    label: '必须 〜なければならない／〜ねばならない',
    level: 2,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t) return 0;
      // 合体词：行かなければならない
      if (/なけ(れ|きゃ|れば)?.*なら/.test(t.surface) && /(ない|ぬ|ん)$/.test(t.surface)) return 1;
      const isNegCond = endsWithAny(t, ['なければ', 'ければ', 'なけりゃ', 'ねば'])
        || (endsWithAny(t, ['なけれ']) && startsWithAny(tokens[i + 1], ['ば']))
        || t.surface === 'なきゃ';
      if (!isNegCond) return 0;
      // 拆分：なけれ + ば [+ なら] + ない；なければ 后最多隔一个 token
      for (let j = i + 1; j <= Math.min(i + 2, tokens.length - 1); j++) {
        const u = tokens[j];
        if (!u) continue;
        const k = u.surface.indexOf('なら');
        if (k < 0) continue;
        const rest = u.surface.slice(k + 2);
        const after = tokens[j + 1];
        if (/^(ない|ぬ|ん)/.test(rest) || (after && /^(ない|ぬ|ん)/.test(after.surface))) {
          return j - i + 1;
        }
      }
      return 0;
    },
  },
  phraseRule('ja-nakutemo-ii', '不必 〜なくてもいい', 2, [
    'なくてもいい', 'なくてもよい', 'なくてもかまわない', 'なくてもいいです', 'なくてもよいです',
  ]),
  {
    id: 'ja-kamoshirenai',
    label: '不确定 〜かもしれない',
    level: 2,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t) return 0;
      if (endsWithAny(t, ['かもしれない', 'かもしれません', 'かもしれま', 'かも'])) return 1;
      if (!isWord(t, ['かも'])) return 0;
      const nxt = tokens[i + 1];
      if (!nxt || !startsWithAny(nxt, ['しれ'])) return 0;
      const nxt2 = tokens[i + 2];
      return nxt2 && startsWithAny(nxt2, ['ない', 'ませ', 'まい']) ? 3 : 0;
    },
  },
  {
    id: 'ja-to-omou',
    label: '思考/见解 〜と思う',
    level: 2,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t) return 0;
      if (endsWithAny(t, ['と思う', 'と思います', 'と思って', 'と思い', 'かとおもう', 'と考え'])) return 1;
      if (t.surface !== 'と') return 0;
      const nxt = tokens[i + 1];
      return nxt && startsWithAny(nxt, ['思う', '思っ', '思い', '思わ', '考え']) ? 2 : 0;
    },
  },
  phraseRule('ja-to-iu', '命名/引用 〜という', 2, ['という', 'といった', 'と言った', 'と言う', 'と言い', 'といい']),
  phraseRule('ja-toiu-koto', '内容名词化 〜ということ', 2, ['ということ', 'という事', 'ってこと']),
  phraseRule('ja-sou-hearsay', '传闻 〜そうだ', 2, ['そうだ', 'そうです', 'そうで', 'そうに', 'そうな'], {
    guard: (tokens, i) => {
      const prev = tokens[i - 1];
      if (!prev) return false;
      return endsWithAny(prev, ['る', 'う', 'く', 'す', 'つ', 'ぬ', 'ぶ', 'む', 'ゆ', 'ぐ', 'いる', 'える', 'い', 'た', 'だ', 'ない']);
    },
  }),
  phraseRule('ja-sou-miyou', '样态 〜そうだ（看上去）', 2, ['そうだ', 'そうです', 'そうで', 'そうに', 'そうな'], {
    guard: (tokens, i) => {
      const prev = tokens[i - 1];
      if (!prev) return true;
      return !endsWithAny(prev, ['る', 'う', 'く', 'す', 'つ', 'ぬ', 'ぶ', 'む', 'ゆ', 'ぐ', 'いる', 'える', 'い', 'た', 'だ', 'ない']);
    },
  }),
  suffixRule('ja-tari', '例示 〜たり〜たり', 2, ['たり', 'だり']),
  {
    id: 'ja-shi',
    label: '并列理由 〜し',
    level: 2,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t) return 0;
      if (t.surface === 'し' && (t.pos === '助詞' || t.pos === '接続助詞' || (t.posDetail || '').includes('接続助詞'))) {
        const prev = tokens[i - 1];
        if (prev && (prev.pos === '動詞' || prev.pos === '形容詞' || prev.pos === '助動詞' || endsWithAny(prev, ['い', 'る', 'た', 'だ', 'ない', 'ます', 'です']))) {
          return 1;
        }
        return 0;
      }
      if (t.pos && t.pos !== '接続助詞' && t.pos !== '助動詞' && t.pos !== '助詞') return 0;
      return endsWithAny(t, ['ないし', 'たし', 'だし', 'てし']) && t.surface.length > 2 ? 1 : 0;
    },
  },
  suffixRule('ja-nara', '假定 〜なら', 2, ['なら', 'ならば']),
  suffixRule('ja-ba-joken', '条件 〜ば', 2, ['えば', 'けば', 'れば'],
    (t) => !endsWithAny(t, ['なければ', 'なけりゃ', 'ねば'])),
  suffixRule('ja-tara', '条件/顺接 〜たら', 2, ['たら', 'だら']),
  {
    id: 'ja-to-joken',
    label: '恒常条件 〜と',
    level: 2,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t || t.surface !== 'と') return 0;
      const prev = tokens[i - 1];
      if (!prev) return 0;
      if (prev.pos && prev.pos !== '動詞' && prev.pos !== '助動詞') return 0;
      return endsWithAny(prev, ['る', 'う', 'く', 'す', 'つ', 'ぬ', 'ぶ', 'む', 'ゆ', 'ぐ', 'た', 'だ', 'いる', 'える']) ? 1 : 0;
    },
  },
  phraseRule('ja-noni', '逆接 〜のに', 2, ['のに', 'んだけど', 'のだが']),
  suffixRule('ja-nagara', '伴随 〜ながら', 2, ['ながら', 'ながらに']),
  phraseRule('ja-you-da', '样态/比喻 〜ようだ', 2, ['ようだ', 'ようです', 'ような', 'ようで']),
  suffixRule('ja-rashii', '传闻/属性 〜らしい', 2, ['らしい', 'らしく', 'らしかった']),
  suffixRule('ja-tsumori', '打算 〜つもり', 2, ['つもり', '積もり']),
  {
    id: 'ja-koto-ga-dekiru',
    label: '可能 〜ことができる',
    level: 2,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t) return 0;
      if (endsWithAny(t, ['ことができる', 'ことができ', '事ができる', 'ことができな'])) return 1;
      if (!endsWithAny(t, ['こと', '事'])) return 0;
      if (!tokens[i + 1] || !isWord(tokens[i + 1], ['が'])) return 0;
      const nxt = tokens[i + 2];
      return nxt && startsWithAny(nxt, ['でき']) ? 3 : 0;
    },
  },
  suffixRule('ja-yasui', '易 〜やすい', 2, ['やすい', 'やすかった']),
  suffixRule('ja-nikui', '难 〜にくい', 2, ['にくい', 'にくかった']),
  suffixRule('ja-sugiru', '过度 〜すぎる', 2, ['すぎる', 'すぎた', 'すぎです']),
  wordRule('ja-yori', '比较基准 〜より', 2, ['より']),
  wordRule('ja-hodo', '程度 〜ほど', 2, ['ほど']),
  wordRule('ja-kurai', '约量 〜くらい', 2, ['くらい', 'ぐらい']),
  wordRule('ja-toki', '时间 〜とき', 2, ['とき', '時']),
  {
    id: 'ja-koto-ga-aru',
    label: '经验 〜ことがある',
    level: 2,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t) return 0;
      if (endsWithAny(t, ['ことがある', 'ことがあっ', '事がある', 'ことがありません'])) return 1;
      if (!endsWithAny(t, ['こと', '事'])) return 0;
      if (!tokens[i + 1] || !isWord(tokens[i + 1], ['が'])) return 0;
      const nxt = tokens[i + 2];
      return nxt && startsWithAny(nxt, ['ある', 'あっ', 'あり']) ? 3 : 0;
    },
  },
  seqRule('ja-mae-ni', '先后 〜前に', 2, (t) => isWord(t, ['前', 'まえ']), (t) => isWord(t, ['に'])),
  seqRule('ja-ato-de', '之后 〜後で', 2, (t) => isWord(t, ['後', 'あと', 'のち']), (t) => isWord(t, ['で', 'に'])),
  {
    id: 'ja-hou-ga-ii',
    label: '建议 〜ほうがいい',
    level: 2,
    match: (tokens, i) => {
      if (endsWithAny(tokens[i], ['ほうがいい', '方がいい', 'ほうがよい', '方がよい'])) return 1;
      const t = tokens[i];
      if (!t || !isWord(t, ['ほう', 'かた', '方'])) return 0;
      if (!tokens[i + 1] || !isWord(tokens[i + 1], ['が'])) return 0;
      const nxt = tokens[i + 2];
      return nxt && endsWithAny(nxt, ['いい', 'よい', '良い', 'まし']) ? 3 : 0;
    },
  },
  suffixRule('ja-garu', '第三人称情感 〜がる', 2, ['がる', 'がって', 'がった']),
  phraseRule('ja-n-desu', '解释语气 〜んです／〜のです', 2, ['んです', 'んだ', 'んですが', 'のです', 'のだ']),
  phraseRule('ja-node', '原因 〜ので', 2, ['ので', 'なので']),
  wordRule('ja-kara-reason', '原因 〜から', 2, ['から', 'だから', 'ですから']),
  suffixRule('ja-keredo', '转折 〜けれど／〜けど', 2, ['けれど', 'けど', 'けれども', 'ですが', 'だが']),
  {
    id: 'ja-toka',
    label: '例示 〜とか',
    level: 2,
    match: (tokens, i) => (endsWithAny(tokens[i], ['とか']) ? 1 : 0),
  },
  {
    id: 'ja-tte-quote',
    label: '引用 〜って',
    level: 2,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t) return 0;
      if (endsWithAny(t, ['だって', 'ですって', 'ってさ'])) return 1;
      // 裸「って」是引用助词；「行って」的て形不会以「って」独立成 token
      return t.surface === 'って' ? 1 : 0;
    },
  },
  suffixRule('ja-yotei', '预定 〜予定', 2, ['予定', '予定です']),
  suffixRule('ja-nakya', '口语必须 〜なきゃ', 2, ['なきゃ', 'なくちゃ', 'なくては']),
  {
    id: 'ja-temo',
    label: '让步 〜ても',
    level: 3,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t) return 0;
      if (endsWithAny(t, ['ても', 'でも'])) return 1;
      if (!jaConnector('て', 'で')(t)) return 0;
      const nxt = tokens[i + 1];
      return nxt && isWord(nxt, ['も']) ? 2 : 0;
    },
  },
  suffixRule('ja-kuse-ni', '逆接责难 〜くせに', 3, ['くせに', 'くせして']),
];

/**
 * 「よう/ように」锚点：返回其后「に」的下一个 token 下标；不是该构式返回 -1。
 * 「〜ようにする／なる／言う／願う」四条规则共用，避免同一形状写四遍。
 */
function jaYouniIndex(tokens: GrammarToken[], i: number): number {
  const t = tokens[i];
  if (!t) return -1;
  if (endsWithAny(t, ['ように'])) return i + 1;
  if ((t.surface === 'よう' || endsWithAny(t, ['よう'])) && isWord(tokens[i + 1], ['に'])) return i + 2;
  return -1;
}

const JA_RULES_N3: GrammarRule[] = [
  // ── N3：よう/こと 结构、受身使役、敬语、授受愿望、复合助词 ──
  {
    id: 'ja-youni-suru',
    label: '目标设定 〜ようにする',
    level: 3,
    match: (tokens, i) => {
      const j = jaYouniIndex(tokens, i);
      if (j < 0) return 0;
      const nxt = tokens[j];
      return nxt && startsWithAny(nxt, ['する', 'し', 'しよ', 'しな', 'した', 'しろ', 'せず', 'すれ']) ? j - i + 1 : 0;
    },
  },
  {
    id: 'ja-youni-naru',
    label: '变化 〜ようになる',
    level: 3,
    match: (tokens, i) => {
      const j = jaYouniIndex(tokens, i);
      if (j < 0) return 0;
      const nxt = tokens[j];
      return nxt && startsWithAny(nxt, ['なる', 'なり', 'なっ', 'なれ', 'なら']) ? j - i + 1 : 0;
    },
  },
  {
    id: 'ja-youni-iu',
    label: '转述请求 〜ように言う',
    level: 3,
    match: (tokens, i) => {
      const j = jaYouniIndex(tokens, i);
      if (j < 0) return 0;
      const nxt = tokens[j];
      return nxt && startsWithAny(nxt, ['言っ', '言い', '言わ', '言え']) ? j - i + 1 : 0;
    },
  },
  {
    id: 'ja-youni-negau',
    label: '祈愿 〜ように願う／頼む',
    level: 3,
    match: (tokens, i) => {
      const j = jaYouniIndex(tokens, i);
      if (j < 0) return 0;
      const nxt = tokens[j];
      return nxt && startsWithAny(nxt, ['願っ', '願い', '頼ん', '頼み', 'お願い', '望ん', '望み']) ? j - i + 1 : 0;
    },
  },
  {
    id: 'ja-youni-purpose',
    label: '目的/基准 〜ように',
    level: 3,
    // 与上面三条重叠命中是设计允许的：同一个「〜ように」既是目的从句也是变化基准，
    // 粒度分层要求如实各记一条，而不是强行二选一。
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t) return 0;
      if (endsWithAny(t, ['ように'])) return 1;
      return (t.surface === 'よう' || endsWithAny(t, ['よう'])) && isWord(tokens[i + 1], ['に']) ? 2 : 0;
    },
  },
  {
    id: 'ja-koto-ni-suru',
    label: '决定 〜ことにする',
    level: 3,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t) return 0;
      if (endsWithAny(t, ['ことにする', 'ことにしよ', '事にする', 'ことにしました', 'ことにしない'])) return 1;
      if (!endsWithAny(t, ['こと', '事'])) return 0;
      if (!tokens[i + 1] || !isWord(tokens[i + 1], ['に'])) return 0;
      const nxt = tokens[i + 2];
      return nxt && startsWithAny(nxt, ['する', 'し', 'しよ', 'した', 'しない']) ? 3 : 0;
    },
  },
  {
    id: 'ja-koto-ni-naru',
    label: '规定/落定 〜ことになる',
    level: 3,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t) return 0;
      if (endsWithAny(t, ['ことになる', 'ことになり', '事になる', 'ことになっています'])) return 1;
      if (!endsWithAny(t, ['こと', '事'])) return 0;
      if (!tokens[i + 1] || !isWord(tokens[i + 1], ['に'])) return 0;
      const nxt = tokens[i + 2];
      return nxt && startsWithAny(nxt, ['なる', 'なり', 'なっ', 'なら']) ? 3 : 0;
    },
  },
  suffixRule('ja-hazu', '推定 〜はず', 3, ['はず', 'はずだ', 'はずです']),
  suffixRule('ja-wake', '形式名词 〜わけ', 3, ['わけ', '訳']),
  suffixRule('ja-beki', '应当 〜べき', 3, ['べき', 'べきだ', 'べきです']),
  {
    id: 'ja-ukemi-passive',
    label: '受身 〜れる／〜られる',
    level: 3,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t) return 0;
      // MeCab 拆开：褒め / られ / ます
      if (['れる', 'られる', 'れ', 'られ', 'れます', 'れない', 'れません'].includes(t.surface)) return 1;
      // 合体词：褒められる / 褒められました
      if (endsWithAny(t, ['られる', 'れる', 'られます', 'られました', 'れます', 'れない', 'れなかった', 'れません', 'れよう'])) {
        // 细化：分词器说这是词典动词（「入れる」「離れる」）时不算受身助动词
        if (t.pos === '動詞' || t.pos === '形容詞') return 0;
        return 1;
      }
      return 0;
    },
  },
  {
    id: 'ja-shioki-causative',
    label: '使役 〜せる／〜させる',
    level: 3,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t) return 0;
      if (['せる', 'させる', 'せ', 'させ', 'せます', 'せない', 'せた'].includes(t.surface)) return 1;
      if (endsWithAny(t, ['させる', 'せる', 'させます', 'させた', 'せない', 'せます'])) {
        // 细化：「見せる」「寝せる」这类词典动词不是使役助动词
        if (t.pos === '動詞' || t.pos === '形容詞') return 0;
        return 1;
      }
      return 0;
    },
  },
  {
    id: 'ja-shieki-shukyoudou',
    label: '使役受动 〜させられる',
    level: 3,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t) return 0;
      if (endsWithAny(t, ['させられる', 'せられる', 'させられました', 'させられない', 'させられて'])) {
        if (t.pos === '動詞') return 0;
        return 1;
      }
      // 拆分：働か / せ / られ / る
      if (t.surface === 'させ' || t.surface === 'せ') {
        const nxt = tokens[i + 1];
        if (nxt && startsWithAny(nxt, ['られ', 'れる'])) return 2;
      }
      return 0;
    },
  },
  suffixRule('ja-kanou', '可能 〜られる／〜できる', 3,
    ['できます', 'できません', 'できる', 'できない', 'られます', 'られない', 'れます', 'れない', 'れました', 'できた']),
  // 复合动词（〜始める / 〜続ける / 〜終わる）：接在动词连用形后，而非 て/で 后
  compoundVerbRule('ja-hajimeru', '开始 〜始める', 3, ['始め', 'はじめ']),
  compoundVerbRule('ja-tsuzukeru', '持续 〜続ける', 3, ['続け', 'つづけ']),
  compoundVerbRule('ja-owaru', '结束 〜終わる', 3, ['終わ', 'おわ']),
  suffixRule('ja-mitai', '比喻/传闻 〜みたい', 3, ['みたい', 'みたいです', 'みたいな', 'みたいに']),
  wordRule('ja-keigo-irassharu', '敬语 いらっしゃる', 3,
    ['いらっしゃる', 'いらっしゃい', 'いらっしゃいます', 'いらっしゃった', 'おいで', 'お出で']),
  suffixRule('ja-keigo-gozaimasu', '敬语 ございます', 3, ['ございます', 'ござる', 'ございました', 'ございま']),
  {
    id: 'ja-keigo-o-ni-naru',
    label: '尊敬语 お〜になる',
    level: 3,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t) return 0;
      if (endsWithAny(t, ['おになる', 'おになり', 'ごになる', 'ごなり'])) return 1;
      if (!startsWithAny(t, ['お', 'ご'])) return 0;
      // 裸「お」：お / 読み / に / なる；合体词干：お読み / に / なる
      const offset = t.surface.length === 1 ? 1 : 0;
      if (!tokens[i + offset]) return 0;
      const ni = tokens[i + offset + 1];
      if (!ni || !isWord(ni, ['に'])) return 0;
      const nxt = tokens[i + offset + 2];
      return nxt && startsWithAny(nxt, ['なる', 'なり', 'なっ']) ? offset + 3 : 0;
    },
  },
  suffixRule('ja-keigo-kudasaru', '敬语 くださる', 3, ['くださる', 'ください', 'くださいます', '下さい', '下さ']),
  suffixRule('ja-keigo-nasaru', '敬语 なさる', 3, ['なさる', 'なさっ', 'なさい', 'なされています']),
  phraseRule('ja-tame-ni', '目的/原因 〜ために', 3, ['ために', 'ため']),
  phraseRule('ja-okage-de', '受益原因 〜おかげで', 3, ['おかげで', 'おかげ', 'お陰で', 'お陰']),
  phraseRule('ja-sei-de', '归因 〜せいで', 3, ['せいで', 'せい', '所為で', '所為']),
  phraseRule('ja-ni-yotte', '依据/施事 〜によって', 3, ['によって', 'による', 'により', 'によっては']),
  phraseRule('ja-ni-taishite', '对象/对比 〜に対して', 3, ['に対して', 'に対し', 'に対する']),
  phraseRule('ja-ni-tsuite', '关于 〜について', 3, ['について', 'につき', 'についての', 'に関して', 'に関し']),
  phraseRule('ja-to-shite', '作为 〜として', 3, ['として', 'としては', 'としても', 'としての']),
  phraseRule('ja-ni-totte', '视角 〜にとって', 3, ['にとって', 'にとっては', 'にとり']),
  suffixRule('ja-ppi', '倾向 〜っぽい', 3, ['っぽい', 'っぽく']),
  phraseRule('ja-ki-ni-naru', '在意 〜気になる', 3, ['気になる', '気になり', '気になって', '気になります']),
  phraseRule('ja-tabi-ni', '每当 〜たびに', 3, ['たびに', '度に']),
  phraseRule('ja-saiji-ni', '场合 〜際に', 3, ['際に', '際して', 'にあたって', 'にあたり']),
  phraseRule('ja-ue-de', '前提 〜上で', 3, ['上で', 'うえで', '上の']),
  phraseRule('ja-aida-ni', '期间 〜あいだ', 3, ['あいだに', 'あいだ', '間に']),
  phraseRule('ja-wo-hajime', '起始 〜をはじめ', 3, ['をはじめ', 'を始め', 'をはじめとして']),
  phraseRule('ja-ni-kanshi', '关于 〜に関し', 3, ['に関して', 'に関し', 'に関する', 'かんして']),
  {
    id: 'ja-koto-nominalization',
    label: '名词化 〜こと',
    level: 3,
    // 与 ja-koto-ga-dekiru 等重叠命中：同一个「こと」既是形式名词也是可能句的一部分
    match: (tokens, i) => (endsWithAny(tokens[i], ['こと', '事']) ? 1 : 0),
  },
  wordRule('ja-mono-formal', '形式名词 〜もの', 3, ['もの', '者']),
  {
    id: 'ja-no-nominalization',
    label: '名词化 〜の',
    level: 4,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t || t.surface !== 'の') return 0;
      const prev = tokens[i - 1];
      if (!prev) return 0;
      if (prev.pos && prev.pos !== '動詞' && prev.pos !== '助動詞' && prev.pos !== '形容詞') return 0;
      return endsWithAny(prev, ['る', 'う', 'く', 'す', 'つ', 'ぬ', 'ぶ', 'む', 'ゆ', 'ぐ', 'た', 'だ', 'いる', 'える', 'い']) ? 1 : 0;
    },
  },
];

const JA_RULES_N2: GrammarRule[] = [
  // ── N2：不得不、未必、推量否定、复合助词高阶、形式名词 ──
  {
    id: 'ja-zaru-wo-enai',
    label: '不得不 〜ざるを得ない',
    level: 4,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t) return 0;
      // 合体词：行かざるを得ない
      if (t.surface.includes('ざるを') && t.surface.includes('得')) return 1;
      if (!endsWithAny(t, ['ざる'])) return 0;
      // 拆分：ざる + を + 得 + ない
      let j = i + 1;
      if (tokens[j] && isWord(tokens[j], ['を'])) j++;
      const t2 = tokens[j];
      if (!t2 || !startsWithAny(t2, ['得', 'え'])) return 0;
      const t3 = tokens[j + 1];
      if (!t3 || !startsWithAny(t3, ['ない', 'ぬ', 'ませ'])) return 0;
      return j + 2 - i;
    },
  },
  phraseRule('ja-nai-koto-wa-nai', '并非不 〜ないことはない', 4, [
    'ないことはない', 'ないことはありません', 'なくはない', 'なくはありません',
  ]),
  phraseRule('ja-wake-dewa-nai', '未必 〜わけではない', 4, [
    'わけではない', 'わけではありません', 'わけじゃない', '訳ではない', '訳ではありません', 'わけではないです',
  ]),
  phraseRule('ja-ni-chigainai', '肯定推断 〜に違いない', 4, ['に違いない', 'にちがいない', 'に違いありません']),
  phraseRule('ja-ni-kimatte-iru', '必然 〜に決まっている', 4, ['に決まっている', 'に決まってる', 'に決まっています', 'にきまっている']),
  phraseRule('ja-hazu-ga-nai', '不可能 〜はずがない', 4, ['はずがない', 'はずはない', 'はずがありません']),
  phraseRule('ja-ni-wa-ikanai', '不能 〜にはいかない', 4, ['にはいかない', 'にはいきません', 'にゃいかない', 'わけにはいかない']),
  phraseRule('ja-ni-watatte', '范围 〜にわたって', 4, ['にわたって', 'にわたる', 'にわたり', 'に渡って', 'に渡る']),
  phraseRule('ja-wo-megutte', '围绕争议 〜をめぐって', 4, ['をめぐって', 'をめぐる', 'を巡って', 'を巡る']),
  phraseRule('ja-ni-moto-zuite', '依据 〜に基づいて', 4, ['に基づいて', 'に基づく', 'に基づき', 'にもとづいて', 'にもとづく']),
  phraseRule('ja-ni-shitagatte', '依照 〜に従って／にしたがって', 4, ['に従って', 'にしたがって', 'に従い', 'にしたがい']),
  phraseRule('ja-ni-saishite', '时机 〜に際して', 4, ['に際して', 'に際し', 'にさいして']),
  phraseRule('ja-ni-sakidatte', '先行 〜に先立って', 4, ['に先立って', 'に先立ち', 'に先立つ']),
  suffixRule('ja-shidai', '取决于/随后 〜次第', 4, ['次第', '次第で', '次第です', 'いかん']),
  suffixRule('ja-kaneru', '难以 〜かねる', 4, ['かねる', 'かねます', 'かねた', 'かねない']),
  suffixRule('ja-gatai', '难以 〜がたい', 4, ['がたい', 'がたく']),
  suffixRule('ja-zurai', '难以 〜づらい', 4, ['づらい', 'づらく', 'づらかった']),
  suffixRule('ja-beku', '为了 〜べく', 4, ['べく', 'べくして']),
  phraseRule('ja-n-to-suru', '将要 〜んとする', 4, ['んとする', 'うとする', 'ようとする', 'しようとする']),
  phraseRule('ja-ni-hokanaranai', '正是因为 〜にほかならない', 4, ['にほかならない', 'に他ならない', 'にほかなりません']),
  phraseRule('ja-wo-towazu', '不论 〜を問わず', 4, ['を問わず', 'をとわず']),
  phraseRule('ja-ni-soui-nai', '必定 〜に相違ない', 4, ['に相違ない', 'にそういない']),
  phraseRule('ja-kirai-ga-aru', '有…倾向 〜きらいがある', 4, ['きらいがある', '嫌いがある', 'きらいがあります']),
  suffixRule('ja-gachi', '易于 〜がち', 4, ['がち', 'がちです', 'がちな']),
  suffixRule('ja-meku', '带有…气息 〜めく', 4, ['めく', 'めいて', 'めいている']),
  phraseRule('ja-tatokoro', '正要 〜たところ', 4, ['たところ', 'たところで', 'たところです']),
  phraseRule('ja-mono-nara', '假设 〜ものなら', 4, ['ものなら']),
  phraseRule('ja-ippou-de', '另一方面 〜一方で', 4, ['一方で', '一方', 'いっぽうで']),
  phraseRule('ja-ya-inaya', '一…就 〜や否や', 4, ['や否や', 'やいなや', 'か否や']),
  phraseRule('ja-moto-yori', '自不待言 〜はもとより', 4, ['はもとより', 'もとより']),
  phraseRule('ja-mono-no', '虽然 〜ものの', 4, ['ものの'], {
    guard: (tokens, i) => {
      const prev = tokens[i - 1];
      return !prev || prev.pos !== '名詞' || endsWithAny(prev, ['だ', 'た', 'る', 'い', 'ない']);
    },
  }),
  phraseRule('ja-ni-sotte', '顺着 〜に沿って', 4, ['に沿って', 'に沿い', 'に沿う', 'にそって']),
  phraseRule('ja-yue-ni', '因为 〜ゆえに', 4, ['ゆえに', '故に']),
  suffixRule('ja-koso', '强调 〜こそ', 5, ['こそ', 'こそは']),
];

const JA_RULES_N1: GrammarRule[] = [
  // ── N1：高层逆接、极端推量、限定与除外（全量 phraseRule 兼容 Kuromoji 拆分，消除误报） ──
  phraseRule('ja-ni-mo-kakawarazu', '尽管 〜にもかかわらず', 5, ['にもかかわらず', 'にも関わらず', 'にも拘らず']),
  phraseRule('ja-nai-made-mo', '即便不… 〜ないまでも', 5, ['ないまでも']),
  phraseRule('ja-to-naru-to', '一旦…就 〜ともなると', 5, ['ともなると', 'ともなれば']),
  phraseRule('ja-kara-ni-wa', '既然 〜からには', 5, ['からには', 'からにはもう']),
  phraseRule('ja-mai', '推量否定/意志否定 〜まい', 5, ['まい', 'まいか', 'まいこと'], {
    // 严格整 token/序列匹配，绝不把「遅れてしまいました」的 しまい 误报为 N1 〜まい
    exactOnly: true,
  }),
  suffixRule('ja-beshi', '应当/必定 〜べし', 5, ['べし', 'べから', 'べからず']),
  phraseRule('ja-uru', '可能 〜うる／〜得る', 5, ['得る', '得ない', '得ます', 'うる', 'うない'], {
    // 移除后缀 'える'/'えます'，杜绝普通一段动词（考える/食べる）误报 N1 〜うる
    exactOnly: true,
  }),
  phraseRule('ja-n-ga-tame', '为了 〜んがため', 5, ['んがため', 'んがために']),
  phraseRule('ja-ni-taru', '足以 〜に足る', 5, ['に足る', 'に足りる', 'に足らない']),
  phraseRule('ja-yori-hoka-nai', '只能 〜よりほかない', 5, ['よりほかない', 'より他ない', 'よりほかはない', 'ほかならない']),
  phraseRule('ja-ni-koshita-koto-wa-nai', '最好是 〜に越したことはない', 5, ['に越したことはない', 'にこしたことはない']),
  phraseRule('ja-mono-o', '本该…却 〜ものを', 5, ['ものを'], {
    guard: (tokens, i) => {
      const prev = tokens[i - 1];
      return !!prev && endsWithAny(prev, ['た', 'だ', 'ない', 'なかった', 'ません']);
    },
  }),
  phraseRule('ja-dokoro-ka', '岂止 〜どころか', 5, ['どころか', 'どころではない', 'どころじゃない']),
  phraseRule('ja-to-wa-kagiranai', '未必 〜とは限らない', 5, ['とは限らない', 'とは限らず', 'とは限りません', 'とはかぎらない']),
  phraseRule('ja-ni-kagitte', '偏偏 〜に限って', 5, ['に限って', 'にかぎって']),
  phraseRule('ja-ni-kagiri', '仅限于 〜に限り', 5, ['に限り', 'に限った', 'にかぎり']),
  phraseRule('ja-wo-nozoki', '除…之外 〜を除き', 5, ['を除き', 'を除いて', 'をのぞき', 'をのぞいて']),
  suffixRule('ja-zu-kume', '全是… 〜ずくめ', 5, ['ずくめ']),
  suffixRule('ja-darake', '满是 〜だらけ', 5, ['だらけ']),
  suffixRule('ja-ppanashi', '放任不管 〜っぱなし', 5, ['っぱなし', 'ぱなし']),
  phraseRule('ja-wari-ni', '比起…却 〜わりに', 5, ['わりに', '割に', 'わりには', '割には']),
  phraseRule('ja-mono-ka', '绝不 〜ものか', 5, ['ものか', 'ものですか', 'もんか']),
  phraseRule('ja-n-bakari', '几乎…一样 〜んばかり', 5, ['んばかり', 'んばかりに', 'んばかりの']),
  phraseRule('ja-ni-itatte', '甚至到… 〜にいたって', 5, ['にいたって', 'に至って', 'に至り', 'に至る']),
];

const JA_RULES_ALL: GrammarRule[] = [...JA_RULES, ...JA_RULES_N3, ...JA_RULES_N2, ...JA_RULES_N1];

// ─── 德语规则表（CEFR A1–C1） ───
//
// 德语没有词性标注（SpaceTokenizer 只按空格切），全部走小写化 surface/key 关键词匹配；
// 标点被切成独立 token，天然不会命中关键词，因此从句边界可直接用标点切。

/** 从句引导词集合（句尾动词框启发与各连词规则共用）。 */
const DE_SUBORDINATORS = new Set([
  'weil', 'obwohl', 'damit', 'während', 'falls', 'wenn', 'bevor', 'nachdem',
  'seit', 'als', 'ob', 'indem', 'sobald', 'solange', 'dass',
]);

/** 动词框右边界（从句末位限定动词）的形态与高频形式。 */
const DE_VERB_FINAL = /(?:en|ern|ten|tet|test|elt|iert|t|st|e)$/;
const DE_FINITE = new Set([
  'ist', 'sind', 'bin', 'war', 'waren', 'seid', 'hat', 'habe', 'haben', 'hatte', 'hatten',
  'wird', 'werde', 'werden', 'wurde', 'wurden', 'kann', 'kannst', 'könnt', 'können',
  'muss', 'musst', 'müsst', 'müssen', 'will', 'willst', 'wollt', 'wollen', 'soll', 'sollst',
  'sollt', 'sollen', 'darf', 'darfst', 'dürft', 'dürfen', 'mag', 'magst', 'mögt', 'mögen',
  'gibt', 'gib', 'gibst', 'gebe', 'geben', 'geht', 'gehe', 'gehst', 'kommt', 'kommst',
  'macht', 'mache', 'machte', 'sagt', 'sage', 'steht', 'stehe', 'weiß', 'weißt', 'wisst',
  'sieht', 'sehe', 'findet', 'finde', 'bleibt', 'bleibe', 'denkt', 'denke', 'bringt',
  'bringe', 'spricht', 'spreche', 'fährt', 'fahre', 'läuft', 'laufe', 'trägt', 'trage',
  'hält', 'halte', 'lässt', 'lasse', 'liegt', 'liege', 'setzt', 'setze', 'stellt', 'stelle',
  'nimmt', 'nehme', 'tut', 'tue', 'öffnet', 'öffne', 'beginnt', 'beginne', 'arbeitet',
  'arbeite', 'lebt', 'lebe', 'lernt', 'lerne', 'hört', 'höre', 'fragt', 'frage', 'zeigt',
  'zeige', 'braucht', 'brauche', 'versucht', 'versuche', 'spielt', 'spiele', 'passiert',
  'funktioniert', 'bedeutet', 'gehört', 'scheint', 'scheine',
]);

/** werden 族（被动态/将来时的助动词位置）。 */
const DE_WERDEN = new Set(['werden', 'werde', 'wirst', 'wird', 'werdet', 'wurde', 'wurdest', 'wurden', 'wurdet', 'wäre', 'wären']);
/** 完成时助动词 haben 族。 */
const DE_HABEN = new Set(['habe', 'haben', 'habt', 'hast', 'hat', 'hatte', 'hatten', 'hättet']);
/** 完成时助动词 sein 族。 */
const DE_SEIN = new Set(['bin', 'bist', 'ist', 'sind', 'seid', 'war', 'warst', 'waren', 'wart']);
/** 过去时（简单时）高频标记。 */
const DE_PRAETERITUM = new Set([
  'war', 'warst', 'waren', 'wart', 'hatte', 'hattest', 'hatten', 'wurde', 'wurdest', 'wurden',
  'konnte', 'konntest', 'konnten', 'musste', 'musstest', 'mussten', 'wollte', 'wolltest',
  'wollten', 'sollte', 'solltest', 'sollten', 'durfte', 'durftest', 'durften', 'mochte',
  'mochtest', 'mochten', 'gab', 'gabst', 'gaben', 'ging', 'gingst', 'gingen', 'kam', 'kamst',
  'kamen', 'sagte', 'sagtest', 'sagten', 'machte', 'machtest', 'machten', 'stand', 'standen',
  'fand', 'fanden', 'lag', 'lagen', 'sah', 'sahen', 'blieb', 'blieben', 'dachte', 'dachten',
  'brachte', 'brachten', 'nahm', 'nahmen', 'trat', 'traten', 'zog', 'zogen', 'setzte',
  'setzten', 'stellte', 'stellten', 'hielt', 'hielten', 'ließ', 'ließen', 'fuhr', 'fuhren',
  'lief', 'liefen', 'saß', 'saßen', 'schrieb', 'schrieben', 'sprach', 'sprachen', 'traf',
  'trafen', 'wusste', 'wussten', 'las', 'lasen', 'aß', 'aßen', 'trank', 'tranken', 'half',
  'halfen', 'gewann', 'gewannen', 'verlor', 'verloren', 'begann', 'begannen', 'lernte',
  'lernten', 'lebte', 'lebten', 'arbeitete', 'arbeiteten', 'fragte', 'fragten', 'zeigte',
  'zeigten', 'spielte', 'spielten', 'öffnete', 'öffneten', 'schloss', 'schlossen', 'besuchte',
  'besuchten', 'erzählte', 'erzählten', 'versuchte', 'versuchten', 'brauchte', 'brauchten',
]);
/** 句首疑问词后的限定动词（动词首位疑问句的最小集合）。 */
const DE_VERB_FIRST = new Set([
  'ist', 'sind', 'bin', 'war', 'waren', 'hat', 'habe', 'haben', 'hatte', 'hatten', 'kann',
  'kannst', 'können', 'könnte', 'könnten', 'muss', 'musst', 'müssen', 'will', 'willst',
  'wollen', 'soll', 'sollst', 'sollen', 'darf', 'darfst', 'dürfen', 'mag', 'magst', 'mögen',
  'wird', 'wirst', 'werden', 'wurde', 'wurden', 'gibt', 'gib', 'gibst', 'geht', 'gehst',
  'kommt', 'kommst', 'macht', 'machst', 'sagt', 'sagst', 'steht', 'stehst', 'weiß', 'weißt',
  'tut', 'tue', 'möchte', 'möchtest', 'möchten', 'dürfte', 'hätte', 'hätten', 'wäre', 'wären',
]);
/** 常见命令式（句首限定，排除 Konjunktiv I `sei` 与不定式 `lesen`/`schreiben`）。 */
const DE_IMPERATIV = new Set([
  'komm', 'geh', 'mach', 'sag', 'nimm', 'gib', 'sieh', 'lies', 'schreib', 'sprich', 'iss',
  'trink', 'hilf', 'werde', 'hab', 'lass', 'fahr', 'lauf', 'bleib', 'steh',
  'setz', 'leg', 'stell', 'bring', 'denk', 'fang', 'halt', 'zieh', 'trag', 'öffne', 'schließ',
  'warte', 'hör', 'lerne', 'arbeite', 'zeig', 'frag', 'antwort', 'entschuldige', 'versuch',
  'beginn', 'gewinn', 'verlier', 'ende', 'vergiss', 'melde', 'ruf', 'schick', 'schau',
  'probier', 'feier', 'spiel', 'rede', 'überlege', 'entscheide',
]);
/** 冠词/物主/指示限定词（形容词词尾与名词化启发的前置信号）。 */
const DE_DETERMINERS = new Set([
  'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einen', 'einem', 'einer', 'eines',
  'kein', 'keine', 'keinen', 'keinem', 'keiner', 'mein', 'meine', 'meinem', 'meinen', 'meines',
  'dein', 'deine', 'deinem', 'deinen', 'sein', 'seine', 'seinem', 'seinen', 'ihr', 'ihre',
  'ihrem', 'ihren', 'unser', 'unsere', 'unserem', 'unseren', 'dieser', 'diese', 'diesem',
  'dieses', 'diesen', 'jeder', 'jede', 'jedem', 'jeden', 'welcher', 'welche', 'welchem',
  'welchen', 'manche', 'manch', 'manches', 'mehrere', 'einige', 'etliche', 'viele', 'alle',
  'alles', 'beide', 'solche', 'solcher',
]);
/** 名词后缀（名词化 das + 形容词/不定式 的判据之一）。 */
const DE_NOUN_SUFFIX = /(?:en|er|el|ern|ung|heit|keit|schaft|chen|lein|ion|tät|ität|mus|ik|or|um|anz|enz|age|ade|ei|ein|e|nis|sal|werk|zeug|stoff|haus)$/;
/** 可分动词前缀（排除常见副词如 zuhause / zusammen / zurück / vorher 等）。 */
const DE_TRENNBAR = /^(auf|aus|an|ab|ein|mit|vor|weg|zurück|los|fest|frei|statt|heim|her|hin|nieder|fehl|wieder|zu|bei|um)([a-zäöüß]{2,})(en|et|est|e|t|te|test|tet)$/;
const DE_NOT_TRENNBAR = new Set([
  'zuhause', 'zusammen', 'zurück', 'vorher', 'einmal', 'einfach', 'abends', 'umsonst',
  'anfangs', 'ausgerechnet', 'beinahe', 'außerdem', 'überhaupt', 'aufgrund', 'infolge',
  'mithilfe', 'zufolge', 'zeitweise', 'abseits', 'aufwärts', 'abwärts', 'einzeln',
]);

/** 德语 Partizip II 启发：覆盖 ge-*、-iert、worden 以及不可分前缀（be-/er-/ver-/zer-/ent-/emp-/miss-）分词。 */
function deLooksPartizip2(k: string): boolean {
  if (!k || k.length < 4) return false;
  if (k === 'worden' || k === 'gewesen' || k === 'gehabt') return true;
  if (k.startsWith('ge') && /(?:t|en)$/.test(k)) return true;
  if (k.length >= 6 && k.endsWith('iert')) return true;
  if (/^(?:be|er|ver|zer|ent|emp|miss)[a-zäöüß]{2,}(?:t|en)$/.test(k)) {
    // 排除明显是不定式/现在时的常见词
    if (/(?:ieren|eln|ern)$/.test(k)) return false;
    return true;
  }
  return false;
}

/** 名词启发：德语名词首字母大写 + 常见名词后缀。 */
function deLooksNoun(t: GrammarToken | undefined): boolean {
  if (!t) return false;
  const s = t.surface || '';
  if (!/^[A-ZÄÖÜ]/.test(s)) return false;
  return DE_NOUN_SUFFIX.test(s);
}

/** 从 i 之后到同句标点边界前，是否出现了满足谓词的 token（防止跨从句误匹配）。 */
function deAhead(tokens: GrammarToken[], i: number, span: number, pred: (k: string, t: GrammarToken) => boolean): boolean {
  for (let j = i + 1; j <= Math.min(i + span, tokens.length - 1); j++) {
    const t = tokens[j];
    if (!t) continue;
    if (/^[.,;:!?]$/.test((t.surface || '').trim())) break;
    if (pred(norm(t), t)) return true;
  }
  return false;
}

const DE_RULES: GrammarRule[] = [
  // ── A1：否定、存在句、动词首位疑问句、命令式 ──
  wordRule('de-negation-nicht', '否定 nicht', 1, ['nicht']),
  wordRule('de-negation-kein', '否定 kein', 1, ['kein', 'keine', 'keinen', 'keinem', 'keines', 'keiner']),
  {
    id: 'de-es-gibt',
    label: '存在句 es gibt',
    level: 1,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t || !isWord(t, ['gibt', 'gib', 'gibst', 'geben'])) return 0;
      return isWord(tokens[i - 1], ['es']) ? 1 : 0;
    },
  },
  {
    id: 'de-fragesatz',
    label: '动词首位疑问句（ ja/nein-Frage ）',
    level: 1,
    // 启发：句首是限定动词形（kommst / ist / kann …），德语正语序主语后置
    match: (tokens, i) => {
      if (i !== 0) return 0;
      const t = tokens[i];
      if (!t) return 0;
      const k = norm(t);
      if (DE_VERB_FIRST.has(k)) return 1;
      return k.length >= 4 && /st$/.test(k) && /^[a-zäöüß]/.test(t.surface) ? 1 : 0;
    },
  },
  {
    id: 'de-imperativ',
    label: '命令式',
    level: 1,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t) return 0;
      const prev = tokens[i - 1];
      const atStart = i === 0 || (!!prev && /^[.!?:„"']$/.test((prev.surface || '').trim()));
      if (!atStart) return 0;
      return DE_IMPERATIV.has(norm(t)) ? 1 : 0;
    },
  },

  // ── A2：基础从句、情态动词、反身、完成时/过去时、可分前缀、形容词词尾 ──
  wordRule('de-sub-weil', '原因从句 weil', 2, ['weil']),
  wordRule('de-sub-obwohl', '让步从句 obwohl', 2, ['obwohl']),
  wordRule('de-sub-wenn', '条件/时间从句 wenn', 2, ['wenn']),
  wordRule('de-sub-dass', '补足从句 dass', 2, ['dass']),
  wordRule('de-sub-damit', '目的从句 damit', 3, ['damit']),
  wordRule('de-sub-waehrend', '时间从句 während', 3, ['während']),
  wordRule('de-sub-bevor', '时间从句 bevor', 3, ['bevor']),
  wordRule('de-sub-nachdem', '时间从句 nachdem', 3, ['nachdem']),
  wordRule('de-sub-seit', '时间从句 seit', 3, ['seit']),
  wordRule('de-sub-als', '时间从句 als', 3, ['als']),
  wordRule('de-sub-ob', '间接问句/条件 ob', 3, ['ob']),
  wordRule('de-sub-falls', '条件从句 falls', 3, ['falls']),
  wordRule('de-sub-indem', '方式从句 indem', 4, ['indem']),
  wordRule('de-sub-sobald', '时间从句 sobald', 4, ['sobald']),
  wordRule('de-sub-solange', '时间从句 solange', 4, ['solange']),
  {
    id: 'de-sub-verbendsatz',
    label: '从句句尾动词框（尾语序）',
    level: 3,
    match: (tokens, i) => {
      if (!DE_SUBORDINATORS.has(norm(tokens[i]))) return 0;
      // 从句启发：连词后到句读点前最后一个词必须是限定动词形收尾，
      // 否则这个连词也可能只是普通连接（极少，但比无条件命中便宜）
      let last = '';
      let n = 0;
      for (let j = i + 1; j < tokens.length; j++) {
        const s = (tokens[j]?.surface ?? '').trim();
        if (/^[.,;:!?]/.test(s)) break;
        last = s.toLowerCase();
        n += 1;
      }
      if (n === 0) return 0;
      return DE_VERB_FINAL.test(last) || DE_FINITE.has(last) ? 1 : 0;
    },
  },
  wordRule('de-modal-koennen', '情态动词 können', 2, ['kann', 'kannst', 'könnt', 'können', 'konnte', 'konnten', 'könnte', 'könnten']),
  wordRule('de-modal-muessen', '情态动词 müssen', 2, ['muss', 'musst', 'müsst', 'müssen', 'musste', 'mussten', 'müsste', 'müssten']),
  wordRule('de-modal-wollen', '情态动词 wollen', 2, ['will', 'willst', 'wollt', 'wollen', 'wollte', 'wollten']),
  wordRule('de-modal-sollen', '情态动词 sollen', 2, ['soll', 'sollst', 'sollt', 'sollen', 'sollte', 'sollten']),
  wordRule('de-modal-duerfen', '情态动词 dürfen', 2, ['darf', 'darfst', 'dürft', 'dürfen', 'durfte', 'durften', 'dürfte', 'dürften']),
  wordRule('de-modal-moegen', '情态动词 mögen', 2, ['mag', 'magst', 'mögt', 'mögen', 'mochte', 'mochten', 'möchte', 'möchten']),
  wordRule('de-reflexiv-sich', '反身代词 sich', 2, ['sich']),
  {
    id: 'de-perfekt-haben',
    label: '完成时 haben + Partizip II',
    level: 2,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t || !DE_HABEN.has(norm(t))) return 0;
      return deAhead(tokens, i, 10, deLooksPartizip2) ? 1 : 0;
    },
  },
  {
    id: 'de-perfekt-sein',
    label: '完成时 sein + Partizip II',
    level: 2,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t || !DE_SEIN.has(norm(t))) return 0;
      return deAhead(tokens, i, 10, deLooksPartizip2) ? 1 : 0;
    },
  },
  {
    id: 'de-passiv-werden-partizip',
    label: '被动态 werden/wurde/wären + Partizip II',
    level: 3,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t || !DE_WERDEN.has(norm(t))) return 0;
      return deAhead(tokens, i, 10, deLooksPartizip2) ? 1 : 0;
    },
  },
  wordRule('de-praeteritum', '过去时标记（简单时）', 2, [...DE_PRAETERITUM]),
  {
    id: 'de-futur-werden',
    label: '将来时 werden + 不定式',
    level: 2,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t) return 0;
      const k = norm(t);
      if (!['werden', 'werde', 'wirst', 'wird', 'werdet'].includes(k)) return 0;
      // 整个从句窗口内出现 Partizip II 属被动态（如 Der Brief wird bald geschrieben.），不当将来时
      if (deAhead(tokens, i, 10, deLooksPartizip2)) return 0;
      return deAhead(tokens, i, 8, (kk) => kk.length >= 3 && kk.endsWith('en') && !DE_DETERMINERS.has(kk)) ? 1 : 0;
    },
  },
  {
    id: 'de-trennbare-praefixe',
    label: '可分动词前缀（aufhören / angeben …）',
    level: 2,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t || !/^[a-zäöüß]/.test(t.surface || '')) return 0; // 排除首字母大写的名词（如 Aufgabe / Ausgabe）
      const k = norm(t);
      if (!k || DE_NOT_TRENNBAR.has(k)) return 0;
      return DE_TRENNBAR.test(k) ? 1 : 0;
    },
  },
  {
    id: 'de-adj-endung-en',
    label: '形容词词尾 -en（弱变化）',
    level: 2,
    match: (tokens, i) => {
      const t = tokens[i];
      const prev = tokens[i - 1];
      if (!t || !prev || !norm(t).endsWith('en')) return 0;
      if (!/^[a-zäöüß]/.test(t.surface || '')) return 0;   // 德语名词大写，形容词小写
      return DE_DETERMINERS.has(norm(prev)) && !DE_DETERMINERS.has(norm(t)) ? 1 : 0;
    },
  },
  {
    id: 'de-adj-endung-er',
    label: '形容词词尾 -er（混合变化）',
    level: 2,
    match: (tokens, i) => {
      const t = tokens[i];
      const prev = tokens[i - 1];
      if (!t || !prev || !norm(t).endsWith('er')) return 0;
      if (!/^[a-zäöüß]/.test(t.surface || '')) return 0;
      return DE_DETERMINERS.has(norm(prev)) && !DE_DETERMINERS.has(norm(t)) ? 1 : 0;
    },
  },
  {
    id: 'de-adj-endung-em',
    label: '形容词词尾 -em（与格）',
    level: 2,
    match: (tokens, i) => {
      const t = tokens[i];
      const prev = tokens[i - 1];
      if (!t || !prev || !norm(t).endsWith('em')) return 0;
      if (!/^[a-zäöüß]/.test(t.surface || '')) return 0;
      return DE_DETERMINERS.has(norm(prev)) && !DE_DETERMINERS.has(norm(t)) ? 1 : 0;
    },
  },
  {
    id: 'de-adj-endung-es',
    label: '形容词词尾 -es（中性强变化）',
    level: 2,
    match: (tokens, i) => {
      const t = tokens[i];
      const prev = tokens[i - 1];
      if (!t || !prev || !norm(t).endsWith('es')) return 0;
      if (!/^[a-zäöüß]/.test(t.surface || '')) return 0;
      return DE_DETERMINERS.has(norm(prev)) && !DE_DETERMINERS.has(norm(t)) ? 1 : 0;
    },
  },
  {
    id: 'de-adj-endung-e',
    label: '形容词词尾 -e（弱变化）',
    level: 2,
    match: (tokens, i) => {
      const t = tokens[i];
      const prev = tokens[i - 1];
      if (!t || !prev || !norm(t).endsWith('e')) return 0;
      if (!/^[a-zäöüß]/.test(t.surface || '')) return 0;
      return DE_DETERMINERS.has(norm(prev)) && !DE_DETERMINERS.has(norm(t)) ? 1 : 0;
    },
  },
  {
    id: 'de-vergleich-als',
    label: '比较 als',
    level: 2,
    // 启发：als 跟在比较级（-er / mehr / besser …）后才是比较，否则多为时间连词
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t || !isWord(t, ['als'])) return 0;
      const prev = tokens[i - 1];
      if (!prev) return 0;
      const k = norm(prev);
      return k.endsWith('er') || ['mehr', 'weniger', 'lieber', 'besser', 'am', 'eher', 'anders'].includes(k) ? 1 : 0;
    },
  },
  {
    id: 'de-vergleich-so-wie',
    label: '同级比较 so … wie',
    level: 2,
    match: (tokens, i) => {
      if (!isWord(tokens[i], ['so'])) return 0;
      return deAhead(tokens, i, 3, (k) => k === 'wie') ? 1 : 0;
    },
  },
  wordRule('de-trotzdem', '尽管如此 trotzdem', 2, ['trotzdem', 'dennoch', 'gleichwohl', 'nichtsdestotrotz']),
  wordRule('de-deshalb', '因此 deshalb', 2, ['deshalb', 'deswegen', 'daher', 'darum', 'folglich', 'infolgedessen']),

  // ── B1：Konjunktiv II、关系从句、第二格、名词化、不定式 ──
  {
    id: 'de-konj2-wuerde',
    label: 'Konjunktiv II würde + 不定式',
    level: 3,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t || !['würde', 'würdest', 'würden', 'würdet'].includes(norm(t))) return 0;
      return deAhead(tokens, i, 3, (k) => k.length >= 3 && k.endsWith('en')) ? 1 : 0;
    },
  },
  wordRule('de-konj2-waere', 'Konjunktiv II wäre/wären', 3, ['wäre', 'wären', 'wärst', 'wärt']),
  wordRule('de-konj2-haette', 'Konjunktiv II hätte/hätten', 3, ['hätte', 'hätten', 'hättest', 'hättet']),
  wordRule('de-konj2-koennte', 'Konjunktiv II könnte/könnten', 3, ['könnte', 'könnten', 'könntest', 'könntet']),
  {
    id: 'de-relativsatz',
    label: '关系从句（der/die/das/dem/den 引导）',
    level: 3,
    // 启发：同位关系从句前有逗号或名词；冠词用法（der Mann）由冠词本身承担，不重复计
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t || !['der', 'die', 'das', 'dem', 'den'].includes(norm(t))) return 0;
      const prev = tokens[i - 1];
      if (!prev) return 0;
      const s = (prev.surface || '').trim();
      if (/^[.,;:!?]/.test(s)) return 1;
      return deLooksNoun(prev) ? 1 : 0;
    },
  },
  wordRule('de-relativsatz-genitiv', '关系从句第二格（deren/dessen）', 4, ['deren', 'dessen']),
  wordRule('de-genitiv-artikel', '第二格冠词 des/eines', 3, ['des', 'eines']),
  {
    id: 'de-genitiv-nomen',
    label: '名词第二格词尾 -es/-s',
    level: 3,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t || !deLooksNoun(t)) return 0;
      return /(?:es|s)$/.test(t.surface) && t.surface.length >= 4 ? 1 : 0;
    },
  },
  {
    id: 'de-nominalisierung',
    label: '名词化 das + 形容词/不定式',
    level: 3,
    // 启发：das/dem/des + 大写词 + 名词后缀（das Schöne / das Lesen）
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t || !['das', 'dem', 'des'].includes(norm(t))) return 0;
      const nxt = tokens[i + 1];
      return deLooksNoun(nxt) ? 1 : 0;
    },
  },
  {
    id: 'de-infinitiv-zu',
    label: '不定式 zu + 词尾 -en',
    level: 3,
    match: (tokens, i) => {
      if (!isWord(tokens[i], ['zu'])) return 0;
      const nxt = tokens[i + 1];
      if (!nxt) return 0;
      const k = norm(nxt);
      return k.length >= 4 && k.endsWith('en') ? 1 : 0;
    },
  },
  {
    id: 'de-um-zu',
    label: '目的不定式 um … zu',
    level: 3,
    match: (tokens, i) => {
      if (!isWord(tokens[i], ['um'])) return 0;
      return deAhead(tokens, i, 4, (k) => k === 'zu') ? 1 : 0;
    },
  },
  wordRule('de-sowohl-als-auch', 'sowohl … als auch', 3, ['sowohl']),
  {
    id: 'de-nicht-nur-sondern-auch',
    label: 'nicht nur … sondern auch',
    level: 3,
    match: (tokens, i) => {
      if (!isWord(tokens[i], ['nicht'])) return 0;
      if (!isWord(tokens[i + 1], ['nur'])) return 0;
      return deAhead(tokens, i, 5, (k) => k === 'sondern') ? 1 : 0;
    },
  },
  wordRule('de-entweder-oder', 'entweder … oder', 3, ['entweder']),
  wordRule('de-weder-noch', 'weder … noch', 3, ['weder']),

  // ── B2：比例从句、使役/知觉动词 + 不定式、Partizip I ──
  {
    id: 'de-je-desto',
    label: '比例从句 je … desto/umso',
    level: 4,
    match: (tokens, i) => {
      if (!isWord(tokens[i], ['je'])) return 0;
      return deAhead(tokens, i, 6, (k) => k === 'desto' || k === 'umso') ? 1 : 0;
    },
  },
  {
    id: 'de-lassen-infinitiv',
    label: 'lassen + 不定式（使役/让）',
    level: 4,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t || !['lasse', 'lässt', 'lasst', 'lassen', 'ließ', 'ließt', 'ließen'].includes(norm(t))) return 0;
      return deAhead(tokens, i, 3, (k) => k.length >= 3 && k.endsWith('en')) ? 1 : 0;
    },
  },
  {
    id: 'de-scheinen-zu',
    label: 'scheinen + zu + 不定式',
    level: 4,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t || !['scheint', 'scheinen', 'scheine', 'schien', 'schienen'].includes(norm(t))) return 0;
      return deAhead(tokens, i, 3, (k) => k === 'zu') ? 1 : 0;
    },
  },
  {
    id: 'de-partizip-1',
    label: 'Partizip I（-end 形容词）',
    level: 4,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t) return 0;
      const k = norm(t);
      return k.length >= 5 && /end(?:e|en|er|es|em)?$/.test(k) && /^[a-zäöüß]/.test(t.surface) ? 1 : 0;
    },
  },

  // ── C1（level 5）：Konjunktiv I 间接引语、扩展分词定语、功能动词结构、被动替代、学术连词与名词化介词 ──
  {
    id: 'de-konj1-indirekte-rede',
    label: 'Konjunktiv I 间接引语（sei / habe / könne）',
    level: 5,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t) return 0;
      const k = norm(t);
      if (k === 'sei' || k === 'seien') return 1;
      // 第三人称单数 Konjunktiv I（er/sie/es/man + habe/werde/könne/müsse/wolle/gebe）
      if (['habe', 'werde', 'könne', 'müsse', 'wolle', 'gebe', 'komme', 'liege'].includes(k)) {
        const prev = tokens[i - 1];
        if (prev && ['er', 'sie', 'es', 'man'].includes(norm(prev))) return 1;
      }
      return 0;
    },
  },
  {
    id: 'de-partizipialattribut',
    label: '扩展分词定语（der … -ende/ge-… Nomen）',
    level: 5,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t || !DE_DETERMINERS.has(norm(t))) return 0;
      // 冠词后隔 1..4 个修饰成分出现变格分词 + 首字母大写名词
      for (let j = i + 2; j <= Math.min(i + 6, tokens.length - 2); j++) {
        const cur = tokens[j];
        const nxt = tokens[j + 1];
        if (!cur || !nxt) break;
        if (/^[.,;:!?]$/.test((cur.surface || '').trim())) break;
        const k = norm(cur);
        const isInflectedPart = /^[a-zäöüß]/.test(cur.surface)
          && (/(?:ende|enden|ender|endes|endem)$/.test(k) || (/^ge[a-zäöüß]{2,}(?:te|ten|ter|tes|tem|ene|enen|ener|enes)$/.test(k)));
        if (isInflectedPart && /^[A-ZÄÖÜ]/.test(nxt.surface || '')) return j - i + 2;
      }
      return 0;
    },
  },
  {
    id: 'de-modal-haben-zu',
    label: '情态替代 haben + zu + 不定式',
    level: 5,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t || !DE_HABEN.has(norm(t))) return 0;
      for (let j = i + 1; j <= Math.min(i + 8, tokens.length - 2); j++) {
        const cur = tokens[j];
        if (!cur || /^[.,;:!?]$/.test((cur.surface || '').trim())) break;
        if (norm(cur) === 'zu' && norm(tokens[j + 1]).endsWith('en')) return 1;
      }
      return 0;
    },
  },
  {
    id: 'de-modal-sein-zu',
    label: '被动情态替代 sein + zu + 不定式',
    level: 5,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t || !DE_SEIN.has(norm(t))) return 0;
      for (let j = i + 1; j <= Math.min(i + 8, tokens.length - 2); j++) {
        const cur = tokens[j];
        if (!cur || /^[.,;:!?]$/.test((cur.surface || '').trim())) break;
        if (norm(cur) === 'zu' && norm(tokens[j + 1]).endsWith('en')) return 1;
      }
      return 0;
    },
  },
  {
    id: 'de-funktionsverbgefuege',
    label: '功能动词结构（in Betracht ziehen / zur Verfügung stellen …）',
    level: 5,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t) return 0;
      const k = norm(t);
      const n1 = norm(tokens[i + 1]);
      if (k === 'in' && ['betracht', 'frage', 'anspruch', 'kraft', 'erwägung'].includes(n1)) return 2;
      if (k === 'zur' && ['verfügung', 'diskussion', 'sprache', 'kenntnis'].includes(n1)) return 2;
      if (k === 'zum' && ['ausdruck', 'einsatz', 'abschluss', 'vorschein'].includes(n1)) return 2;
      if (k === 'maßnahmen' && deAhead(tokens, i, 4, (w) => w.startsWith('ergreif') || w.startsWith('ergriff'))) return 1;
      return 0;
    },
  },
  wordRule('de-konzessiv-wenngleich', 'C1 让步连词 wenngleich / obgleich', 5, ['wenngleich', 'obgleich', 'obschon']),
  wordRule('de-konditional-sofern', 'C1 条件连词 sofern / vorausgesetzt', 5, ['sofern', 'vorausgesetzt']),
  wordRule('de-kausal-zumal', 'C1 原因/限定连词 zumal / insofern', 5, ['zumal', 'insofern', 'insoweit']),
  wordRule('de-nominalstil-praep', 'C1 学术第二格介词 aufgrund / angesichts / hinsichtlich', 5, [
    'aufgrund', 'infolge', 'anlässlich', 'angesichts', 'ungeachtet', 'hinsichtlich', 'bezüglich', 'mittels', 'kraft',
  ]),
  {
    id: 'de-passiv-ersatz-lassen',
    label: '被动替代 sich lassen + 不定式',
    level: 5,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t || !['lässt', 'lassen', 'ließ', 'ließen'].includes(norm(t))) return 0;
      return deAhead(tokens, i, 3, (k) => k === 'sich') && deAhead(tokens, i, 8, (k) => k.length >= 4 && k.endsWith('en')) ? 1 : 0;
    },
  },
  {
    id: 'de-konj2-vergangenheit',
    label: 'Konjunktiv II 过去时（hätte/wäre + Partizip II）',
    level: 5,
    match: (tokens, i) => {
      const t = tokens[i];
      if (!t || !['hätte', 'hätten', 'hättest', 'hättet', 'wäre', 'wären', 'wärst', 'wärt'].includes(norm(t))) return 0;
      return deAhead(tokens, i, 10, deLooksPartizip2) ? 1 : 0;
    },
  },
];

function rulesFor(lang: string): GrammarRule[] {
  const l = String(lang ?? '').toLowerCase();
  if (l.startsWith('ja')) return JA_RULES_ALL;
  if (l.startsWith('de')) return DE_RULES;
  return [];
}

/**
 * 确定性语法构式抽取：在 analyze.ts 已切好的 token 流上跑规则表。
 *
 * 为什么纯函数（设计文档 §14.1 双侧解耦）：文本需求侧 β(s) 绝不接触用户词库，
 * 因此这里不读任何存储、不发任何请求；同一输入永远同一输出，可按 videoId/lessonId
 * 永久缓存进 TextDemandProfile，跨用户共享也不泄漏学习者状态。
 *
 * 计数口径：同一规则多处命中累加；不同规则可重叠命中（「食べられます」同时是礼貌体/
 * 被动/可能，如实各记一条）；按 id 聚合，输出按 level 升序、同级按 id 排序。
 */
export function extractGrammarPatterns(streams: GrammarToken[][], lang: string): GrammarPattern[] {
  const rules = rulesFor(lang);
  if (!rules.length || !Array.isArray(streams)) return [];
  const agg = new Map<string, GrammarPattern>();
  for (const tokens of streams) {
    if (!Array.isArray(tokens) || tokens.length === 0) continue;
    for (const rule of rules) {
      for (let i = 0; i < tokens.length; i++) {
        const used = rule.match(tokens, i);
        if (used <= 0) continue;
        const hit = agg.get(rule.id);
        if (hit) {
          hit.count += 1;
        } else {
          agg.set(rule.id, { id: rule.id, label: rule.label, level: rule.level, count: 1 });
        }
        // 跳过规则已消耗的 token，避免同一处构式被同一条规则重复计数
        i += used - 1;
      }
    }
  }
  return [...agg.values()].sort((a, b) => (a.level - b.level) || (a.id < b.id ? -1 : 1));
}

/** 按 id 索引构式清单，供测试与 learner_grammar 账本查询。 */
export function patternById(patterns: GrammarPattern[]): Map<string, GrammarPattern> {
  const map = new Map<string, GrammarPattern>();
  for (const p of patterns) map.set(p.id, p);
  return map;
}
