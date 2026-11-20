// 情景对话（Role Play，设计文档 2.1 / Chat Missions 轻量版）：
// 每轮「母语者」说一句已教内容，学习者选出应答并开口跟读；
// 选对 + 跟读达标都会推进该短语的 SRS 复习盒位。
import { getState, setProgress } from '../store.js';
import { postReview } from '../api.js';
import { el, clear, sceneNode, toast } from '../components.js';
import {
  speak, listen, record, scorePronunciation, verdictOf,
  recognitionAvailable, mediaRecorderAvailable, blobToBase64, sameText,
} from '../speech.js';
import { difficultyPreset } from '../../../shared/difficulty.js';

const SPEECH_LANG = { ja: 'ja-JP', de: 'de-DE' };
const LANG_LABEL = { ja: '🇯🇵 日语', de: '🇩🇪 德语' };

export async function renderRolePlay(courseId = 'ja') {
  const view = new RolePlay(courseId === 'de' ? 'de' : 'ja');
  return view.root;
}

class RolePlay {
  constructor(lang) {
    this.lang = lang;
    this.speechLang = SPEECH_LANG[lang];
    this.settings = getState().settings || {};
    this.preset = difficultyPreset(this.settings.difficulty);
    this.speed = Number(this.settings.speechRate) || this.preset.speed;
    this.turns = [];
    this.idx = 0;
    this.picked = null;
    this.phase = 'choose'; // choose | speak | feedback | summary
    this.correctPicks = 0;
    this.speakScores = [];

    this.root = el('div', { class: 'page' },
      el('div', { style: 'margin-bottom:18px;display:flex;gap:10px;align-items:center;flex-wrap:wrap' },
        el('a', { class: 'mini-btn', href: '#/' }, '← 返回首页'),
        el('span', { class: 'eyebrow', style: 'margin:0' }, 'ROLE PLAY · 情景对话'),
      ),
    );
    this.body = el('div', {});
    this.root.append(this.body);
    this.load();
  }

  async load() {
    try {
      const res = await fetch('/data/dialogues.json');
      const data = await res.json();
      this.turns = data.dialogues?.[this.lang] || [];
    } catch {
      this.turns = [];
    }
    if (!this.turns.length) {
      this.body.append(el('div', { class: 'empty' },
        el('div', { class: 'big' }, '💬'),
        el('b', {}, '对话脚本加载失败'),
        el('p', {}, '请确认服务器正在运行（对话脚本位于 shared/dialogues.json）。'),
      ));
      return;
    }
    this.renderTurn();
  }

  header(title, sub) {
    return el('div', { style: 'margin-bottom:14px' },
      el('div', { class: 'eyebrow' }, `${LANG_LABEL[this.lang]} · 情景对话`),
      el('h1', { class: 'page-title', style: 'font-size:26px' }, title),
      sub ? el('p', { class: 'page-sub' }, sub) : null,
    );
  }

  renderTurn() {
    clear(this.body);
    const turn = this.turns[this.idx];
    this.phase = 'choose';
    this.picked = null;

    this.body.append(this.header(
      `第 ${this.idx + 1} / ${this.turns.length} 轮`,
      '听「母语者」说完，选出最恰当的应答，然后开口跟读。',
    ));

    // 对方这一句
    const partner = el('div', { class: 'role-partner' },
      el('div', { class: 'role-who' }, '🗣 母语者'),
      sceneNode(turn.scene, { small: true }),
      el('div', { class: 'role-line', style: 'visibility:hidden' }, turn.partner),
      el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;justify-content:center' },
        el('button', {
          class: 'mini-btn', onclick: async () => {
            await speak(turn.partner, { lang: this.speechLang, speed: this.speed });
            partner.querySelector('.role-line').style.visibility = 'visible';
          },
        }, '▶ 听一遍'),
        el('button', { class: 'mini-btn', onclick: () => speak(turn.partner, { lang: this.speechLang, speed: 0.75 }) }, '🐢 慢速'),
      ),
    );
    this.body.append(partner);
    speak(turn.partner, { lang: this.speechLang, speed: this.speed })
      .then(() => { partner.querySelector('.role-line').style.visibility = 'visible'; });

    // 应答选项
    const note = el('div', { class: 'speech-note', style: 'min-height:22px' });
    const optionBtns = turn.options.map((text, i) => {
      const btn = el('button', { class: 'option role-option' }, text);
      btn.addEventListener('click', () => {
        if (this.phase !== 'choose') return;
        this.picked = i;
        optionBtns.forEach((b, j) => b.classList.toggle('picked', j === i));
        note.textContent = '选好了？点「检查」';
        checkBtn.disabled = false;
      });
      return btn;
    });

    const checkBtn = el('button', { class: 'btn btn-primary', disabled: true }, '检查');
    checkBtn.addEventListener('click', () => {
      if (this.picked === null) return;
      const ok = this.picked === turn.answer;
      this.phase = 'speak';
      optionBtns.forEach((b, j) => {
        b.disabled = true;
        if (j === turn.answer) b.classList.add('right');
        else if (j === this.picked) b.classList.add('wrong');
      });
      if (ok) {
        this.correctPicks += 1;
        note.textContent = '✓ 应答恰当！现在开口跟读这句话';
        note.style.color = 'var(--green)';
        this.renderSpeakStage(turn, note);
      } else {
        note.textContent = `✗ 更合适的应答是「${turn.options[turn.answer]}」，也练一练它`;
        note.style.color = 'var(--coral)';
        this.renderSpeakStage(turn, note, turn.options[turn.answer]);
      }
      checkBtn.disabled = true;
    });

    this.body.append(
      el('div', { class: 'eyebrow', style: 'margin-top:18px' }, '选一个应答'),
      el('div', { class: 'options role-options' }, ...optionBtns),
      note,
      el('div', { style: 'margin-top:12px' }, checkBtn),
    );
  }

  // 应答选完后：开口跟读（走与课程一致的降级链）
  renderSpeakStage(turn, note, target = null) {
    const reply = target || turn.options[turn.answer];
    const stage = el('div', { class: 'role-speak' });
    const result = el('div', { class: 'speech-note', style: 'min-height:22px' });
    const mic = el('button', { class: 'mic-btn', title: '跟读' }, '🎤');
    let busy = false;
    let recording = null;

    const done = (score, transcript, engine) => {
      const v = verdictOf(score);
      this.speakScores.push(score);
      clear(result);
      result.append(
        el('div', { class: 'score-num' }, `${score}`, el('small', {}, ' 分')),
        el('div', { class: `verdict ${v.cls}` }, v.label),
        el('div', { class: 'speech-note' }, `识别：${transcript || '（空）'} · ${engine}`),
      );
      const item = { id: `${this.lang}:${reply}`, courseId: this.lang, text: reply, scene: turn.scene, lang: this.speechLang };
      postReview(item, score >= 60).then((p) => { if (p) setProgress(p); });
      this.showNext(stage);
    };

    const selfRate = (url) => {
      clear(result);
      result.append(el('div', { class: 'speech-note' }, '当前环境无法自动评分：播放录音对比示范后自评（不伪造分数）。'));
      if (url) {
        const play = el('button', { class: 'mini-btn' }, '▶ 播放我的录音');
        play.addEventListener('click', () => { new Audio(url).play().catch(() => {}); });
        result.append(play);
      }
      const row = el('div', { style: 'display:flex;gap:8px;margin-top:6px' });
      for (const b of [
        { label: '😖 还不行', score: 30 },
        { label: '🙂 差不多', score: 65 },
        { label: '😃 很棒', score: 90 },
      ]) {
        const btn = el('button', { class: 'mini-btn' }, b.label);
        btn.addEventListener('click', () => done(b.score, '', '自评'));
        row.append(btn);
      }
      result.append(row);
    };

    mic.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      try {
        if (recording) {
          const { blob, url } = await recording.stop();
          recording = null;
          this._recording = null;
          mic.classList.remove('rec');
          mic.textContent = '🎤';
          clear(result);
          result.append(el('div', { class: 'speech-note' }, '正在分析发音…'));
          try {
            const base64 = await blobToBase64(blob);
            const res = await fetch('/api/asr', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ audio: base64, mime: blob.type, lang: this.speechLang }),
            });
            if (res.ok) {
              const data = await res.json();
              done(scorePronunciation(reply, data.text || ''), data.text || '', 'StepFun');
              return;
            }
          } catch { /* 降级自评 */ }
          selfRate(url);
        } else if (recognitionAvailable()) {
          clear(result);
          result.append(el('div', { class: 'speech-note' }, '正在聆听…请开口跟读'));
          try {
            const r = await listen({ lang: this.speechLang });
            done(scorePronunciation(reply, r.transcript), r.transcript, '浏览器识别');
          } catch {
            clear(result);
            result.append(el('div', { class: 'speech-note' }, '没有听到声音，再试一次'));
          }
        } else if (mediaRecorderAvailable()) {
          recording = await record();
          this._recording = recording; // 交给实例跟踪，进入下一轮时释放
          mic.classList.add('rec');
          mic.textContent = '■';
          clear(result);
          result.append(el('div', { class: 'speech-note' }, '录音中…说完点击按钮停止'));
        } else {
          selfRate(null);
        }
      } finally {
        busy = false;
      }
    });

    stage.append(
      el('div', { class: 'cloze-sentence', style: 'font-size:24px' }, reply),
      el('div', { style: 'display:flex;gap:10px;align-items:center;margin:12px 0' },
        mic,
        el('button', { class: 'mini-btn', onclick: () => speak(reply, { lang: this.speechLang, speed: this.speed }) }, '🔊 听示范'),
      ),
      result,
    );
    this.body.append(stage);
    speak(reply, { lang: this.speechLang, speed: this.speed });
  }

  // 进入下一轮/结束时释放上一轮的录音资源（BUG-R18-01）。
  stopCapture() {
    if (this._recording) {
      try { this._recording.stop(); } catch { /* 已停止 */ }
      this._recording = null;
    }
  }

  showNext(stage) {
    const next = el('button', { class: 'btn btn-primary' }, this.idx + 1 < this.turns.length ? '下一轮 →' : '查看总结 →');
    next.addEventListener('click', () => {
      this.stopCapture(); // 离开本轮前释放录音（BUG-R18-01）
      if (this.idx + 1 < this.turns.length) {
        this.idx += 1;
        this.renderTurn();
      } else {
        this.renderSummary();
      }
    });
    stage.append(el('div', { style: 'margin-top:10px' }, next));
  }

  renderSummary() {
    clear(this.body);
    const avg = this.speakScores.length
      ? Math.round(this.speakScores.reduce((a, b) => a + b, 0) / this.speakScores.length)
      : 0;
    this.body.append(this.header('对话完成', '选对应答 + 开口跟读，两件事都做到了。'));
    this.body.append(el('div', { class: 'summary' },
      el('div', { class: 'big' }, '💬'),
      el('div', { class: 'score-num' }, `${avg}`, el('small', {}, ' 分（跟读均分）')),
      el('p', {}, `应答恰当 ${this.correctPicks} / ${this.turns.length} 轮；说过的句子已按复习盒位进入间隔重复。`),
      el('div', { class: 'actions', style: 'display:flex;gap:10px;flex-wrap:wrap;justify-content:center' },
        el('button', { class: 'btn btn-primary', onclick: () => { this.idx = 0; this.correctPicks = 0; this.speakScores = []; this.renderTurn(); } }, '再来一轮'),
        el('a', { class: 'btn btn-ghost', href: '#/review' }, '◷ 去复习'),
        el('a', { class: 'btn btn-ghost', href: '#/' }, '⌂ 回首页'),
      ),
    ));
  }
}
