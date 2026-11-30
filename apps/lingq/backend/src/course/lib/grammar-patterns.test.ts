// 语法构式抽取测试：确定性规则表在 MeCab 形状 token 流上的命中、计数与聚合。
//
// 测什么/为什么：
//   设计文档 §14.2 的语法需求侧必须零 LLM 成本、可复现、且不随分词路径漂移。
//   这里用手写 GrammarToken[][] 字面量锁定「〜なければならない」「〜ようにする」
//   「〜てしまう」「〜かもしれない」「〜ざるを得ない」「〜わけではない」、被动/使役/使役被动
//   助动词链、以及德语句法特征（weil 从句、werden+ge- 被动、würde+不定式、sich 反身）
//   的命中与计数口径；同时验证多句聚合、输出确定性与语种分流。
//   全部 token 手写，不依赖 reader 分词器，且同时覆盖 MeCab 拆分与回落分词合体两种形状。
//
// 隔离手段：被测模块是纯函数（不碰磁盘/网络），但按仓库惯例仍在顶层把各存储路径 env
//   指到 fs.mkdtempSync 临时目录、删除密钥 env，并在 beforeAll 里动态 import——
//   import 期会快照路径，必须先设 env；这样即便将来该模块引入带副作用的依赖也不会污染真实数据。
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'grammar-patterns-'));
process.env.PROGRESS_STORE_PATH = path.join(tmp, 'progress.json');
process.env.STEPFUN_CONFIG_PATH = path.join(tmp, 'stepfun.json');
process.env.LIBRARY_CACHE_DIR = path.join(tmp, 'library-cache');
process.env.TTS_CACHE_DIR = path.join(tmp, 'tts-cache');
process.env.IMMERSO_DATA_DIR = path.join(tmp, 'runtime');
process.env.TYPESAFE_CONFIG_PATH = path.join(tmp, 'typesafe.json');
process.env.JEV_CACHE_DIR = path.join(tmp, 'jev-cache');
process.env.CALIBRATION_PATH = path.join(tmp, 'calibration.jsonl');
process.env.LEARNER_PROFILE_PATH = path.join(tmp, 'learner-profile.json');
process.env.TEXT_DEMAND_CACHE_DIR = path.join(tmp, 'text-demand');
process.env.LINGQ_DATA_DIR = path.join(tmp, 'lingq');
delete process.env.STEPFUN_API_KEY;
delete process.env.TYPESAFE_API_KEY;
delete process.env.TRANSCRIPT_API_KEY;

type GrammarPattern = import("./grammar-patterns").GrammarPattern;
type GrammarModule = typeof import('./grammar-patterns');
type GrammarToken = import('./grammar-patterns').GrammarToken;

let gp: GrammarModule;

beforeAll(async () => {
  // 动态 import：保证上面的 env 先于任何 import 期路径快照生效。
  gp = await import('./grammar-patterns');
});

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** 手写 token：默认 key=surface、无词性（即回落分词器的形状）。 */
function tok(surface: string, extra: Partial<GrammarToken> = {}): GrammarToken {
  return {
    surface,
    key: extra.key ?? surface,
    pos: extra.pos ?? '',
    posDetail: extra.posDetail ?? '',
    base: extra.base ?? surface,
  };
}

/** 取某构式的 count（不存在视为 0）。 */
function countOf(patterns: GrammarPattern[], id: string): number {
  return gp.patternById(patterns).get(id)?.count ?? 0;
}

describe('grammar-patterns：日语构式（JLPT N5–N1）', () => {
  it('〜なければならない：三种 token 化形状都命中且计数累加', () => {
    // 回落分词合体 + MeCab 拆分（なけれ/ば/なら/ない）+ 整词一个 token
    const streams: GrammarToken[][] = [
      [tok('食べ'), tok('し'), tok('ない'), tok('ければ'), tok('ならない')],
      [tok('行か'), tok('なけれ'), tok('ば'), tok('なら'), tok('ない')],
      [tok('行かなければならない')],
    ];
    const out = gp.extractGrammarPatterns(streams, 'ja');
    expect(countOf(out, 'ja-nakereba-naranai')).toBe(3);
    // 必须出现在 N4 档，供 learner_grammar 的偏序向下闭合使用
    expect(gp.patternById(out).get('ja-nakereba-naranai')?.level).toBe(2);
  });

  it('〜ようにする / 〜てしまう / 〜かもしれない / 〜ざるを得ない / 〜わけではない 各至少一例', () => {
    const streams: GrammarToken[][] = [
      [tok('寝る'), tok('よう'), tok('に'), tok('し'), tok('ます')],
      [tok('遅れ'), tok('て'), tok('しまい'), tok('ました')],
      [tok('雨'), tok('が'), tok('降る'), tok('かも'), tok('しれ'), tok('ない')],
      [tok('行か'), tok('ざる'), tok('を'), tok('得'), tok('ない')],
      [tok('行く'), tok('わけ'), tok('では'), tok('ない')],
    ];
    const out = gp.extractGrammarPatterns(streams, 'ja');
    expect(countOf(out, 'ja-youni-suru')).toBeGreaterThanOrEqual(1);
    expect(countOf(out, 'ja-te-shimau')).toBeGreaterThanOrEqual(1);
    expect(countOf(out, 'ja-kamoshirenai')).toBeGreaterThanOrEqual(1);
    expect(countOf(out, 'ja-zaru-wo-enai')).toBeGreaterThanOrEqual(1);
    expect(countOf(out, 'ja-wake-dewa-nai')).toBeGreaterThanOrEqual(1);
  });

  it('被动 〜られます / 使役 〜させられる：助动词链按拆分 token 命中', () => {
    const streams: GrammarToken[][] = [
      [tok('先生'), tok('に'), tok('褒め'), tok('られ'), tok('ます')],
      [tok('働か'), tok('せ'), tok('られ'), tok('る')],
    ];
    const out = gp.extractGrammarPatterns(streams, 'ja');
    expect(countOf(out, 'ja-ukemi-passive')).toBeGreaterThanOrEqual(1);
    expect(countOf(out, 'ja-shieki-shukyoudou')).toBeGreaterThanOrEqual(1);
  });

  it('礼貌/过去/否定/敬语/授受/复合助词：MeCab 拆分形状下仍命中', () => {
    const streams: GrammarToken[][] = [
      [tok('食べ'), tok('まし'), tok('た')],
      [tok('食べ'), tok('ませ'), tok('ん')],
      [tok('美味しい'), tok('です')],
      [tok('お'), tok('読み'), tok('に'), tok('なる')],
      [tok('友達'), tok('に'), tok('貸し'), tok('て'), tok('あげ'), tok('た')],
      [tok('環境'), tok('問題'), tok('について'), tok('考え'), tok('ます')],
    ];
    const out = gp.extractGrammarPatterns(streams, 'ja');
    expect(countOf(out, 'ja-polite-past')).toBe(1);
    expect(countOf(out, 'ja-polite-neg')).toBe(1);
    expect(countOf(out, 'ja-copula-desu')).toBe(1);
    expect(countOf(out, 'ja-keigo-o-ni-naru')).toBe(1);
    expect(countOf(out, 'ja-te-ageru')).toBe(1);
    expect(countOf(out, 'ja-ni-tsuite')).toBe(1);
  });

  it('多句 streams 聚合 count：同一构式跨句累加', () => {
    const streams: GrammarToken[][] = [
      [tok('宿題'), tok('を'), tok('し'), tok('て'), tok('しまっ'), tok('た')],
      [tok('ケーキ'), tok('を'), tok('全部'), tok('食べ'), tok('て'), tok('しまっ'), tok('た')],
      [tok('電車'), tok('に'), tok('乗り'), tok('て'), tok('しまう')],
    ];
    const out = gp.extractGrammarPatterns(streams, 'ja');
    expect(countOf(out, 'ja-te-shimau')).toBe(3);
  });

  it('不同规则重叠命中：「食べられます」同时是礼貌体/被动/可能', () => {
    const out = gp.extractGrammarPatterns([[tok('食べられます')]], 'ja');
    expect(countOf(out, 'ja-polite-masu')).toBe(1);
    expect(countOf(out, 'ja-ukemi-passive')).toBe(1);
    expect(countOf(out, 'ja-kanou')).toBe(1);
  });

  it('输出确定：同一输入两次调用 JSON 相等，且按 level 升序、同级按 id 排序', () => {
    const streams: GrammarToken[][] = [
      [tok('行か'), tok('なけれ'), tok('ば'), tok('なら'), tok('ない')],
      [tok('寝る'), tok('よう'), tok('に'), tok('し'), tok('ます')],
    ];
    const a = gp.extractGrammarPatterns(streams, 'ja');
    const b = gp.extractGrammarPatterns(streams, 'ja');
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    for (let i = 1; i < a.length; i++) {
      const prev = a[i - 1];
      const cur = a[i];
      expect(prev.level < cur.level || (prev.level === cur.level && prev.id < cur.id)).toBe(true);
    }
    // 每个构式都带 label 与正计数，供前端直接展示
    for (const p of a) {
      expect(p.label.length).toBeGreaterThan(0);
      expect(p.count).toBeGreaterThan(0);
      expect(p.level).toBeGreaterThanOrEqual(1);
      expect(p.level).toBeLessThanOrEqual(5);
    }
  });

  it('lang 以 ja 开头走日语规则；其它值返回 []', () => {
    const streams: GrammarToken[][] = [[tok('食べ'), tok('まし'), tok('た')]];
    expect(gp.extractGrammarPatterns(streams, 'ja-JP').length).toBeGreaterThan(0);
    expect(gp.extractGrammarPatterns(streams, 'fr')).toEqual([]);
    expect(gp.extractGrammarPatterns(streams, '')).toEqual([]);
    expect(gp.extractGrammarPatterns(streams, 'zh')).toEqual([]);
  });

  it('空 streams 与空句子都返回 []', () => {
    expect(gp.extractGrammarPatterns([], 'ja')).toEqual([]);
    expect(gp.extractGrammarPatterns([[], []], 'ja')).toEqual([]);
    expect(gp.extractGrammarPatterns([], 'de')).toEqual([]);
  });
});

describe('grammar-patterns：德语句法特征（CEFR A1–C1）', () => {
  it('weil 从句：连词与句尾动词框启发都命中', () => {
    const streams: GrammarToken[][] = [
      [
        tok('Ich', { key: 'ich' }), tok('bleibe', { key: 'bleibe' }), tok('zuhause', { key: 'zuhause' }),
        tok(','), tok('weil', { key: 'weil' }), tok('ich', { key: 'ich' }),
        tok('krank', { key: 'krank' }), tok('bin', { key: 'bin' }), tok('.'),
      ],
    ];
    const out = gp.extractGrammarPatterns(streams, 'de');
    expect(countOf(out, 'de-sub-weil')).toBe(1);
    expect(countOf(out, 'de-sub-verbendsatz')).toBe(1);
  });

  it('werden+ge- 被动：助动词后跟 Partizip II 才命中', () => {
    const out = gp.extractGrammarPatterns([
      [tok('Das', { key: 'das' }), tok('Haus', { key: 'haus' }), tok('wurde', { key: 'wurde' }),
        tok('gebaut', { key: 'gebaut' }), tok('.')],
    ], 'de');
    expect(countOf(out, 'de-passiv-werden-partizip')).toBe(1);
  });

  it('würde+动词、sich 反身各至少一例', () => {
    const streams: GrammarToken[][] = [
      [tok('Ich', { key: 'ich' }), tok('würde', { key: 'würde' }), tok('das', { key: 'das' }),
        tok('machen', { key: 'machen' }), tok('.')],
      [tok('Er', { key: 'er' }), tok('wäscht', { key: 'wäscht' }), tok('sich', { key: 'sich' }), tok('.')],
    ];
    const out = gp.extractGrammarPatterns(streams, 'de');
    expect(countOf(out, 'de-konj2-wuerde')).toBeGreaterThanOrEqual(1);
    expect(countOf(out, 'de-reflexiv-sich')).toBeGreaterThanOrEqual(1);
  });

  it('形容词词尾/名词化/完成时：限定词与助动词上下文启发', () => {
    const streams: GrammarToken[][] = [
      [tok('Ich', { key: 'ich' }), tok('habe', { key: 'habe' }), tok('einen', { key: 'einen' }),
        tok('guten', { key: 'guten' }), tok('Freund', { key: 'freund' }), tok('.')],
      [tok('Das', { key: 'das' }), tok('Lesen', { key: 'lesen' }), tok('macht', { key: 'macht' }),
        tok('Spaß', { key: 'spaß' }), tok('.')],
      [tok('Ich', { key: 'ich' }), tok('habe', { key: 'habe' }), tok('das', { key: 'das' }),
        tok('Buch', { key: 'buch' }), tok('gelesen', { key: 'gelesen' }), tok('.')],
    ];
    const out = gp.extractGrammarPatterns(streams, 'de');
    expect(countOf(out, 'de-adj-endung-en')).toBe(1);
    expect(countOf(out, 'de-nominalisierung')).toBe(1);
    expect(countOf(out, 'de-perfekt-haben')).toBe(1);
  });

  it('德语输出同样确定，且 lang 以 de 开头', () => {
    const streams: GrammarToken[][] = [
      [tok('weil', { key: 'weil' }), tok('ich', { key: 'ich' }), tok('komme', { key: 'komme' })],
    ];
    const a = gp.extractGrammarPatterns(streams, 'de');
    const b = gp.extractGrammarPatterns(streams, 'de');
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(gp.extractGrammarPatterns(streams, 'de-DE').length).toBeGreaterThan(0);
    expect(gp.extractGrammarPatterns(streams, 'ja')).toEqual([]);
  });
});

describe('grammar-patterns：patternById 辅助', () => {
  it('按 id 索引，缺失 id 返回 undefined', () => {
    const out = gp.extractGrammarPatterns([[tok('食べ'), tok('まし'), tok('た')]], 'ja');
    const byId = gp.patternById(out);
    expect(byId.get('ja-polite-past')?.count).toBe(1);
    expect(byId.get('ja-not-exist')).toBeUndefined();
    expect(byId.size).toBe(out.length);
  });
});

describe('grammar-patterns：真实 Kuromoji 词性流与误报回归 + 德语 C1 覆盖', () => {
  it('Kuromoji 拆分的助词 て/で 与多 token 高阶构式全部命中且无 N1 误报', () => {
    const streams: GrammarToken[][] = [
      // Kuromoji 真实词性：て 标 pos='助詞'
      [
        tok('食べ', { pos: '動詞', base: '食べる' }),
        tok('て', { pos: '助詞', posDetail: '助詞,接続助詞', base: 'て' }),
        tok('も', { pos: '助詞', base: 'も' }),
        tok('いい', { pos: '形容詞', base: 'いい' }),
      ],
      // わけ|で|は|ない 与 に|も|かかわら|ず
      [
        tok('行く', { pos: '動詞', base: '行く' }),
        tok('わけ', { pos: '名詞', base: 'わけ' }),
        tok('で', { pos: '助詞', base: 'で' }),
        tok('は', { pos: '助詞', base: 'は' }),
        tok('ない', { pos: '助動詞', base: 'ない' }),
      ],
      [
        tok('雨', { pos: '名詞', base: '雨' }),
        tok('に', { pos: '助詞', base: 'に' }),
        tok('も', { pos: '助詞', base: 'も' }),
        tok('かかわら', { pos: '動詞', base: 'かかわる' }),
        tok('ず', { pos: '助動詞', base: 'ぬ' }),
      ],
      // 复合动词连用形：読み + 始める
      [
        tok('本', { pos: '名詞', base: '本' }),
        tok('を', { pos: '助詞', base: 'を' }),
        tok('読み', { pos: '動詞', base: '読む' }),
        tok('始め', { pos: '動詞', base: '始める' }),
        tok('た', { pos: '助動詞', base: 'た' }),
      ],
      // 误报防护：考える 不触发 N1 〜うる；遅れてしまいました 不触发 N1 〜まい；静かな部屋 不触发 だ/た/ね；お茶 不触发 を
      [
        tok('静か', { pos: '名詞', base: '静か' }),
        tok('な', { pos: '助動詞', key: 'だ', base: 'だ' }),
        tok('部屋', { pos: '名詞', base: '部屋' }),
        tok('で', { pos: '助詞', posDetail: '助詞,格助詞', base: 'で' }),
        tok('お', { pos: '接頭詞', base: 'お' }),
        tok('茶', { pos: '名詞', base: '茶' }),
        tok('を', { pos: '助詞', base: 'を' }),
        tok('考える', { pos: '動詞', base: '考える' }),
      ],
      [
        tok('遅れ', { pos: '動詞', base: '遅れる' }),
        tok('て', { pos: '助詞', base: 'て' }),
        tok('しまい', { pos: '動詞', base: 'しまう' }),
        tok('まし', { pos: '助動詞', base: 'ます' }),
        tok('た', { pos: '助動詞', base: 'た' }),
      ],
    ];
    const out = gp.extractGrammarPatterns(streams, 'ja');
    expect(countOf(out, 'ja-verb-te')).toBeGreaterThanOrEqual(2);
    expect(countOf(out, 'ja-te-mo-ii')).toBe(1);
    expect(countOf(out, 'ja-wake-dewa-nai')).toBe(1);
    expect(countOf(out, 'ja-ni-mo-kakawarazu')).toBe(1);
    expect(countOf(out, 'ja-hajimeru')).toBe(1);
    expect(countOf(out, 'ja-na-adj-plain')).toBe(1);
    expect(countOf(out, 'ja-te-shimau')).toBe(1);
    // 严禁误报
    expect(countOf(out, 'ja-uru')).toBe(0);
    expect(countOf(out, 'ja-mai')).toBe(0);
    expect(countOf(out, 'ja-copula-da')).toBe(0);
    expect(countOf(out, 'ja-particle-ne')).toBe(0);
    expect(countOf(out, 'ja-particle-wo')).toBe(2); // 仅两处 を，不含 お
  });

  it('德语长距被动/完成时、被动不误判将来时、zuhause 不误判可分动词、且覆盖 CEFR C1 规则', () => {
    const streams: GrammarToken[][] = [
      // 长距被动 + 不误报将来时
      ['Der', 'Brief', 'wird', 'bald', 'von', 'den', 'Mitarbeitern', 'geschrieben', '.'].map((w) => tok(w, { key: w.toLowerCase() })),
      // 不可分前缀 Partizip II 完成时
      ['Ich', 'habe', 'gestern', 'meine', 'Freundin', 'in', 'Berlin', 'besucht', '.'].map((w) => tok(w, { key: w.toLowerCase() })),
      // C1：Konjunktiv I（不误报命令式）+ 学术第二格介词 + 功能动词 + sein+zu
      ['Er', 'sagt', ',', 'er', 'sei', 'aufgrund', 'der', 'Krise', 'in', 'Betracht', 'zu', 'ziehen', '.'].map((w) => tok(w, { key: w.toLowerCase() })),
      ['Die', 'Aufgabe', 'ist', 'sofort', 'zu', 'lösen', '.'].map((w) => tok(w, { key: w.toLowerCase() })),
      ['Ich', 'bleibe', 'zuhause', '.'].map((w) => tok(w, { key: w.toLowerCase() })),
    ];
    const out = gp.extractGrammarPatterns(streams, 'de');
    expect(countOf(out, 'de-passiv-werden-partizip')).toBe(1);
    expect(countOf(out, 'de-futur-werden')).toBe(0);
    expect(countOf(out, 'de-perfekt-haben')).toBe(1);
    expect(countOf(out, 'de-konj1-indirekte-rede')).toBe(1);
    expect(countOf(out, 'de-imperativ')).toBe(0);
    expect(countOf(out, 'de-nominalstil-praep')).toBe(1);
    expect(countOf(out, 'de-funktionsverbgefuege')).toBe(1);
    expect(countOf(out, 'de-modal-sein-zu')).toBe(1);
    expect(countOf(out, 'de-trennbare-praefixe')).toBe(0);
    expect(out.some((p) => p.level === 5)).toBe(true);
  });
});
