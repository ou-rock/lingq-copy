// 高频词汇库（设计文档「主题音频闪卡 Flashcards：覆盖 500+ 细分场景的高频词汇卡片」）：
// 按知识域筛选 + 搜索 + 闪卡翻转跟读；可一键加入生词簿或到期复习队列（接入既有 SRS）。
import { getState, setProgress } from '../store.js';
import { fetchVocabBank, postPhrase, postReview } from '../api.js';
import { el, clear, sceneNode, toast, loadingBox } from '../components.js';
import { speak, ttsVoiceFor } from '../speech.js';
import { difficultyPreset } from '../../../shared/difficulty.js';

const LANG_LABEL = { ja: '🇯🇵 日语', de: '🇩🇪 德语' };

export async function renderVocabBank(lang = 'ja') {
  const view = new VocabBank(lang === 'de' ? 'de' : 'ja');
  return view.root;
}

class VocabBank {
  constructor(lang) {
    this.lang = lang;
    this.settings = getState().settings || {};
    this.preset = difficultyPreset(this.settings.difficulty);
    this.speed = Number(this.settings.speechRate) || this.preset.speed;
    this.data = null;
    this.domain = '';       // 领域筛选（空 = 全部）
    this.query = '';        // 搜索关键词
    this.flipped = false;   // 闪卡是否已翻面
    this.deck = [];         // 当前闪卡队列
    this.deckIdx = 0;

    this.root = el('div', { class: 'page' });
    this.root.append(
      el('div', { style: 'margin-bottom:18px;display:flex;gap:10px;align-items:center;flex-wrap:wrap' },
        el('a', { class: 'mini-btn', href: '#/' }, '← 返回首页'),
        el('span', { class: 'eyebrow', style: 'margin:0' }, 'VOCAB BANK · 主题音频闪卡'),
      ),
    );
    this.body = el('div', {});
    this.root.append(this.body);
    this.body.append(loadingBox('正在加载词汇库…'));
    this.load();
  }

  async load() {
    try {
      this.data = await fetchVocabBank();
    } catch (err) {
      clear(this.body);
      this.body.append(el('div', { class: 'empty' },
        el('div', { class: 'big' }, '😕'),
        el('b', {}, '词汇库加载失败'),
        el('p', {}, String(err.message || err)),
      ));
      return;
    }
    this.render();
  }

  get words() {
    return this.data?.languages?.[this.lang]?.words || [];
  }

  get filtered() {
    const q = this.query.trim().toLowerCase();
    return this.words.filter((w) => {
      if (this.domain && w.domain !== this.domain) return false;
      if (!q) return true;
      return w.text.toLowerCase().includes(q) || (w.kana || '').includes(q);
    });
  }

  // 切换语种/领域/搜索时重置闪卡队列，避免队列与筛选不一致
  resetDeck() {
    this.deck = [];
    this.deckIdx = 0;
    this.flipped = false;
  }

  voice() {
    return ttsVoiceFor(this.words[0]?.speechLang, this.settings);
  }

  /* ---------- 框架 ---------- */

  render() {
    clear(this.body);
    const total = this.words.length;
    const domains = this.data?.domains || {};

    this.body.append(
      el('div', { class: 'eyebrow' }, `${LANG_LABEL[this.lang]} · 高频词汇闪卡`),
      el('h1', { class: 'page-title', style: 'font-size:28px' }, '词汇库'),
      el('p', { class: 'page-sub' }, `按知识域浏览 A1 高频词，点开闪卡先猜后验；可一键加入生词簿或到期复习队列。当前 ${total} 个词条。`),
    );

    // 语种切换
    const langBar = el('div', { style: 'display:flex;gap:8px;margin-bottom:14px' });
    for (const l of ['ja', 'de']) {
      const btn = el('button', { class: `mini-btn${this.lang === l ? ' picked' : ''}` }, LANG_LABEL[l]);
      btn.addEventListener('click', () => {
        this.lang = l;
        this.domain = '';
        this.resetDeck();
        this.render();
      });
      langBar.append(btn);
    }
    this.body.append(langBar);

    // 搜索 + 领域筛选
    const input = el('input', {
      type: 'text', placeholder: '搜索词条（支持振假名）', value: this.query,
      style: 'flex:1;min-width:220px;background:var(--bg-3);color:var(--ink);border:1px solid var(--line);border-radius:12px;padding:11px 15px;font-size:15px;font-family:var(--sans)',
    });
    input.addEventListener('input', () => { this.query = input.value; this.renderList(); });
    const chips = el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;margin-top:10px' });
    const allChip = el('button', { class: `mini-btn${this.domain ? '' : ' picked'}` }, `全部 ${total}`);
    allChip.addEventListener('click', () => { this.domain = ''; this.render(); });
    chips.append(allChip);
    for (const [key, label] of Object.entries(domains)) {
      const count = this.words.filter((w) => w.domain === key).length;
      if (!count) continue;
      const chip = el('button', { class: `mini-btn${this.domain === key ? ' picked' : ''}` }, `${label} ${count}`);
      chip.addEventListener('click', () => { this.resetDeck(); this.domain = key; this.render(); });
      chips.append(chip);
    }
    this.body.append(
      el('div', { style: 'display:flex;gap:10px;flex-wrap:wrap' }, input),
      chips,
    );

    // 闪卡台
    const stage = el('div', { class: 'vocab-stage' });
    this.stage = stage;
    this.body.append(stage);
    this.renderCard();

    // 词条列表
    const list = el('div', { class: 'word-chips', style: 'margin-top:18px' });
    this.list = list;
    this.body.append(list);
    this.renderList();
  }

  renderList() {
    if (!this.list) return;
    clear(this.list);
    const items = this.filtered;
    if (!items.length) {
      this.list.append(el('span', { class: 'speech-note' }, '没有匹配的词条'));
      return;
    }
    for (const w of items) {
      const chip = el('button', { class: 'word-chip', title: '点击开始这个词的闪卡' }, el('b', {}, w.text));
      chip.addEventListener('click', () => {
        this.deck = items;
        this.deckIdx = items.indexOf(w);
        this.flipped = false;
        this.renderCard();
      });
      this.list.append(chip);
    }
  }

  renderCard() {
    clear(this.stage);
    const deck = this.deck.length ? this.deck : this.filtered;
    if (!deck.length) {
      this.stage.append(el('div', { class: 'empty' }, el('div', { class: 'big' }, '🔍'), el('b', {}, '没有可练习的词条')));
      return;
    }
    this.deck = deck;
    if (this.deckIdx >= deck.length) this.deckIdx = 0;
    const word = deck[this.deckIdx];

    const card = el('div', { class: `flashcard${this.flipped ? ' flipped' : ''}` });
    if (this.flipped) {
      // 背面：词形 + 读音（振假名/德语性别）+ 知识域标签
      const face = el('div', { class: 'fc-face' },
        el('div', { class: 'word' }, word.text),
        word.kana ? el('div', { class: 'phonetic' }, word.kana) : null,
        word.gender ? el('div', { class: 'phonetic' }, { m: 'der', f: 'die', n: 'das' }[word.gender]) : null,
        el('span', { class: 'word-chip', style: 'font-size:12px;padding:4px 12px' },
          this.data?.domains?.[word.domain] || word.domain),
      );
      card.append(face);
    } else {
      // 正面：只看场景图，先猜后验
      card.append(el('div', { class: 'fc-face' },
        sceneNode(word.scene, { small: true }),
        el('div', { class: 'speech-note' }, '先看图猜一猜，点击翻面验证'),
      ));
    }
    card.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      this.flipped = !this.flipped;
      this.renderCard();
    });

    const speakBtn = el('button', { class: 'speaker-btn', title: '播放发音' }, '🔊');
    speakBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      await speak(word.text, { lang: word.speechLang, speed: this.speed, voice: this.voice() });
    });

    const saveBtn = el('button', { class: 'mini-btn' }, '＋ 生词簿');
    saveBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const p = await postPhrase('add', {
        courseId: this.lang, text: word.text, scene: word.scene, lang: word.speechLang,
      });
      if (p) { setProgress(p); toast('已加入生词簿', 'ok'); }
      saveBtn.textContent = '✓';
      saveBtn.disabled = true;
    });

    const reviewBtn = el('button', { class: 'mini-btn' }, '◷ 加入复习');
    reviewBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const p = await postReview({
        id: word.id, courseId: this.lang, text: word.text, scene: word.scene, lang: word.speechLang,
      }, true);
      if (p) { setProgress(p); toast('已加入复习队列', 'ok'); }
      reviewBtn.textContent = '✓';
      reviewBtn.disabled = true;
    });

    const prev = el('button', { class: 'mini-btn' }, '← 上一个');
    prev.addEventListener('click', () => {
      this.deckIdx = (this.deckIdx - 1 + this.deck.length) % this.deck.length;
      this.flipped = false;
      this.renderCard();
    });
    const next = el('button', { class: 'mini-btn' }, '下一个 →');
    next.addEventListener('click', () => {
      this.deckIdx = (this.deckIdx + 1) % this.deck.length;
      this.flipped = false;
      this.renderCard();
    });

    this.stage.append(
      el('div', { class: 'eyebrow', style: 'text-align:center' }, `${this.deckIdx + 1} / ${this.deck.length}`),
      card,
      el('div', { style: 'display:flex;gap:10px;justify-content:center;flex-wrap:wrap' },
        speakBtn, saveBtn, reviewBtn),
      el('div', { style: 'display:flex;gap:10px;justify-content:center;margin-top:8px' }, prev, next),
      el('div', { class: 'speech-note', style: 'margin-top:8px' }, '点击卡片翻面；加入复习后会按遗忘曲线再次出现。'),
    );
  }
}
