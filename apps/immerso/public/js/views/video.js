// 视频学习闭环（设计文档 2.4「预习 → 回看」核心工作流）。
// 阶段：analyze（理解度缺口）→ intro（图音初识）→ cloze（原视频切片听辨）
//       → shadow（原声影子跟读）→ quiz（快速复测）→ rewatch（二刷原视频验收）。
import { getState, setProgress } from '../store.js';
import { fetchLibraryPlan, postVideoSession } from '../api.js';
import { el, clear, sceneNode, toast, loadingBox } from '../components.js';
import {
  speak, listen, record, scorePronunciation, verdictOf,
  recognitionAvailable, mediaRecorderAvailable, blobToBase64, sameText,
  diffText, diffSummary, diffNode, ttsVoiceFor,
} from '../speech.js';
import { vadAvailable, createVad } from '../vad.js';const SPEECH_LANG = { ja: 'ja-JP', de: 'de-DE' };
const LANG_LABEL = { ja: '🇯🇵 日语', de: '🇩🇪 德语' };
const STEPS = [
  { key: 'intro', label: '① 图音初识', hint: '看场景图、慢速/常速听音，建立词义锚点' },
  { key: 'cloze', label: '② 切片听辨', hint: '原视频 3–5 秒原声切片，字幕挖空听辨' },
  { key: 'shadow', label: '③ 影子跟读', hint: '模仿原声语速与连读，跟读评分' },
  { key: 'quiz', label: '④ 快速复测', hint: '四选一复测，达标后解锁二刷原片' },
  { key: 'rewatch', label: '⑤ 二刷验收', hint: '无字幕 / 字幕 / 点击查词 三档模式' },
];

export async function renderVideoLearn(videoId, courseId = 'ja') {
  const view = new VideoLearn(videoId, courseId);
  return view.root;
}

class VideoLearn {
  constructor(videoId, courseId) {
    this.videoId = videoId;
    this.courseId = courseId === 'de' ? 'de' : 'ja';
    this.lang = this.courseId;
    this.speechLang = SPEECH_LANG[this.lang];
    this.settings = getState().settings || {};
    this.phase = 'loading';
    this.words = [];
    this.sentences = [];
    this.plan = null;
    this.session = null;
    this.introMarks = {};   // key -> 'known' | 'unknown'
    this.clozeResults = {}; // key -> boolean
    this.shadowScores = {}; // key -> number
    this.quizAnswers = {};  // key -> boolean
    this.rewatchMode = 'captions';
    this.finished = false;

    this.root = el('div', { class: 'page' });
    this.root.append(
      el('div', { style: 'margin-bottom:18px;display:flex;gap:10px;align-items:center;flex-wrap:wrap' },
        el('a', { class: 'mini-btn', href: '#/library' }, '← 返回语料库'),
        el('a', { class: 'mini-btn', href: `#/library/video/${videoId}` }, '字幕浏览'),
        el('span', { class: 'eyebrow', style: 'margin:0' }, 'PREVIEW → REWATCH · 视频学习闭环'),
      ),
    );
    this.body = el('div', {});
    this.root.append(this.body);

    this.renderLoading();
    this.load();
  }

  /* ---------- 数据 ---------- */

  async load() {
    try {
      this.plan = await fetchLibraryPlan(this.videoId, this.courseId);
    } catch (err) {
      clear(this.body);
      this.body.append(el('div', { class: 'empty' },
        el('div', { class: 'big' }, '😕'),
        el('b', {}, '无法加载学习计划'),
        el('p', {}, String(err.message || err)),
        el('p', { style: 'margin-top:12px' },
          el('a', { class: 'btn btn-ghost', href: '#/settings' }, '检查 TranscriptAPI Key'),
        ),
      ));
      return;
    }
    const analysis = this.plan.analysis || {};
    this.words = analysis.keyWords || [];
    this.sentences = analysis.sentences || [];
    this.session = this.plan.session || null;

    if (!this.words.length) {
      clear(this.body);
      this.body.append(el('div', { class: 'empty' },
        el('div', { class: 'big' }, '🎉'),
        el('b', {}, '这个视频里的词你都掌握了'),
        el('p', {}, `理解度预估 ${analysis.coverageBefore ?? 0}%，直接去看原片吧。`),
        el('p', { style: 'margin-top:12px' },
          el('a', { class: 'btn btn-primary', href: `#/library/video/${this.videoId}` }, '打开视频'),
        ),
      ));
      return;
    }

    this.phase = 'analyze';
    this.renderAnalyze();
  }

  // 课程词表里的场景图（图音初识复用概念图库）。
  sceneFor(surface) {
    const course = (getState().courses || []).find((c) => c.id === this.courseId);
    for (const unit of course?.units || []) {
      for (const lesson of unit.lessons || []) {
        for (const screen of lesson.screens || []) {
          if ((screen.type === 'intro' || screen.type === 'speak') && screen.text === surface) return screen.scene;
          if (screen.type === 'match') {
            const pair = (screen.pairs || []).find((p) => p.text === surface);
            if (pair) return pair.scene;
          }
        }
      }
    }
    return null;
  }

  /* ---------- 框架 ---------- */

  // 当前语种配置的 StepFun 音色（含复刻音色 ID）。
  voice() {
    return ttsVoiceFor(this.speechLang, this.settings);
  }

  header(title, sub) {
    return el('div', { style: 'margin-bottom:14px' },
      el('div', { class: 'eyebrow' }, `${LANG_LABEL[this.lang]} · ${this.plan?.video?.title || this.videoId}`),
      el('h1', { class: 'page-title', style: 'font-size:26px' }, title),
      sub ? el('p', { class: 'page-sub' }, sub) : null,
    );
  }

  // 切换目标语种（复用同一视频的另一语种字幕，重新分析）。
  switchLang(lang) {
    if (lang === this.courseId) return;
    this.courseId = lang;
    this.lang = lang;
    this.speechLang = SPEECH_LANG[lang];
    location.hash = `#/library/learn/${this.videoId}/${lang}`;
    this.phase = 'loading';
    clear(this.body);
    this.renderLoading();
    this.load();
  }

  langBar() {
    const bar = el('div', { style: 'display:flex;gap:8px;margin-bottom:12px' });
    for (const lang of ['ja', 'de']) {
      const btn = el('button', { class: `mini-btn${this.lang === lang ? ' picked' : ''}` }, LANG_LABEL[lang]);
      btn.addEventListener('click', () => this.switchLang(lang));
      bar.append(btn);
    }
    return bar;
  }

  stepper() {
    const order = STEPS.map((s) => s.key);
    const current = order.indexOf(this.phase === 'analyze' ? 'intro' : this.phase === 'done' ? 'rewatch' : this.phase);
    const wrap = el('div', { class: 'video-steps' });
    STEPS.forEach((step, i) => {
      const cls = i === current ? 'cur' : (i < current ? 'done' : '');
      wrap.append(el('span', { class: `video-step ${cls}` }, step.label));
    });
    return wrap;
  }

  setPhase(phase) {
    this.phase = phase;
    // 离开当前阶段时释放麦克风与 VAD（BUG-R18-01）：否则切阶段后
    // 浏览器录音指示灯常亮，VAD 的回调还会写进已卸载的节点。
    this.stopCapture();
    clear(this.body);
    if (phase === 'intro') this.renderIntro();
    else if (phase === 'cloze') this.renderCloze();
    else if (phase === 'shadow') this.renderShadow();
    else if (phase === 'quiz') this.renderQuiz();
    else if (phase === 'rewatch') this.renderRewatch();
    else if (phase === 'done') this.renderDone();
  }

  /* ---------- 阶段 0：理解度缺口 ---------- */

  renderAnalyze() {
    const a = this.plan.analysis;
    const video = this.plan.video || {};
    const body = this.body;
    clear(body);

    body.append(this.header('先看看你能听懂多少', '系统把视频字幕和你的已掌握词库做了差集比对，挑出最值得学的核心词。'));
    body.append(this.langBar());
    body.append(this.stepper());

    const gap = el('div', { class: 'gap-card' },
      el('div', { class: 'gap-row' },
        el('div', { class: 'gap-num' }, `${a.coverageBefore}%`),
        el('div', { class: 'gap-arrow' }, '→'),
        el('div', { class: 'gap-num target' }, `${a.coverageAfter}%`),
      ),
      el('div', { class: 'gap-note' },
        `当前预估理解度 ${a.coverageBefore}% · 攻克 ${this.words.length} 个核心词/表达后预计 ${a.coverageAfter}%`,
      ),
      el('div', { class: 'gap-bar' }, el('i', { style: `width:${a.coverageBefore}%` }), el('i', { class: 'target', style: `width:${a.coverageAfter}%` })),
    );
    body.append(gap);

    if (this.plan.captionWarning) {
      body.append(el('div', { class: 'speech-note', style: 'color:var(--amber,#fbbf24)' }, `⚠ ${this.plan.captionWarning}`));
    }
    if (this.session?.rewatchCompleted) {
      body.append(el('div', { class: 'speech-note', style: 'color:var(--green)' },
        '✓ 你已完成过这个视频的学习，攻克词已进入长期复习队列。可以再次练习或直接二刷。'));
    }

    body.append(el('div', { class: 'section-head' }, el('h2', {}, `关键生词与表达（${this.words.length}）`)));
    const chips = el('div', { class: 'word-chips' });
    for (const w of this.words) {
      chips.append(el('span', { class: 'word-chip' },
        el('b', {}, w.surface),
        w.count > 1 ? el('small', {}, `×${w.count}`) : null,
      ));
    }
    body.append(chips);

    body.append(el('div', { class: 'actions', style: 'margin-top:20px;display:flex;gap:10px;flex-wrap:wrap' },
      el('button', { class: 'btn btn-primary', onclick: () => this.setPhase('intro') }, '开始四步预习微课 →'),
      el('button', { class: 'btn btn-ghost', onclick: () => this.setPhase('rewatch') }, '直接二刷原视频'),
    ));
  }

  /* ---------- 阶段 1：图音初识 ---------- */

  renderIntro() {
    const body = this.body;
    body.append(this.header(STEPS[0].label, STEPS[0].hint));
    body.append(this.stepper());

    const grid = el('div', { class: 'word-grid' });
    const knownCount = () => Object.keys(this.introMarks).length;
    const counter = el('span', { class: 'speech-note' });
    const render = () => {
      clear(grid);
      for (const w of this.words) {
        const scene = this.sceneFor(w.surface);
        const mark = this.introMarks[w.key];
        const card = el('div', { class: `word-card${mark ? ' marked' : ''}` },
          scene ? sceneNode(scene, { small: true }) : el('div', { class: 'scene small' }, '🎬'),
          el('div', { class: 'word-surface' }, w.surface),
          el('div', { style: 'display:flex;gap:8px;justify-content:center' },
            el('button', { class: 'mini-btn', onclick: () => speak(w.surface, { lang: this.speechLang, speed: 0.75, voice: this.voice() }) }, '🐢 0.75×'),
            el('button', { class: 'mini-btn', onclick: () => speak(w.surface, { lang: this.speechLang, speed: 1, voice: this.voice() }) }, '▶ 1.0×'),
          ),
          el('div', { style: 'display:flex;gap:8px;justify-content:center;margin-top:8px' },
            el('button', {
              class: `mini-btn${mark === 'known' ? ' picked' : ''}`,
              onclick: () => { this.introMarks[w.key] = 'known'; render(); },
            }, '认识'),
            el('button', {
              class: `mini-btn${mark === 'unknown' ? ' picked' : ''}`,
              onclick: () => { this.introMarks[w.key] = 'unknown'; render(); },
            }, '不认识'),
          ),
        );
        grid.append(card);
      }
      nextBtn.disabled = knownCount() < this.words.length;
      const allKnown = Object.values(this.introMarks).every((m) => m === 'known')
        && knownCount() === this.words.length;
      skipBtn.hidden = !allKnown;
      counter.textContent = allKnown
        ? '全部已掌握，可以直接复测或继续练习'
        : `已标记 ${knownCount()} / ${this.words.length}`;
    };
    const nextBtn = el('button', { class: 'btn btn-primary', disabled: true }, '下一步：切片听辨 →');
    nextBtn.addEventListener('click', () => this.setPhase('cloze'));
    // 全部标记为「认识」时给一条直达复测的捷径，避免重复已掌握的内容
    const skipBtn = el('button', { class: 'btn btn-ghost', hidden: true }, '全部已掌握 → 直接复测');
    skipBtn.addEventListener('click', () => this.setPhase('quiz'));
    render();
    body.append(grid);

    body.append(el('div', { style: 'margin-top:16px;display:flex;gap:10px;align-items:center;flex-wrap:wrap' },
      nextBtn,
      skipBtn,
      counter,
    ));
  }

  /* ---------- 阶段 2：原视频切片听辨 ---------- */

  renderCloze() {
    const body = this.body;
    body.append(this.header(STEPS[1].label, STEPS[1].hint));
    body.append(this.stepper());

    this.clozeIdx = 0;
    const stage = el('div', { class: 'cloze-stage' });
    body.append(stage);
    this.renderClozeStep(stage);
  }

  renderClozeStep(stage) {
    clear(stage);
    const word = this.words[this.clozeIdx];
    const clip = word.clips?.[0];
    const sentence = clip ? this.sentences[clip.sentenceIndex] : null;

    const frame = el('iframe', {
      src: clip ? this.clipSrc(clip) : `https://www.youtube.com/embed/${this.videoId}?rel=0&modestbranding=1`,
      title: 'video clip',
      allow: 'accelerometer; autoplay; clipboard-write; encrypted-media',
      allowfullscreen: '',
      style: 'width:100%;aspect-ratio:16/9;border:none;border-radius:14px;background:#000;max-width:520px',
    });

    // 字幕挖空：把目标词替换成下划线空
    const blanked = sentence ? sentence.text.split(word.surface).join('＿＿＿') : '（该词未在字幕中定位到，直接凭记忆输入）';
    const line = el('div', { class: 'cloze-line' },
      el('div', { class: 'cloze-sentence' }, blanked),
      sentence ? el('small', { style: 'color:var(--muted)' }, '🔊 听原声，填入空缺的词') : null,
    );

    const input = el('input', {
      type: 'text', placeholder: '输入你听到的词', autocomplete: 'off',
      style: 'background:var(--bg-3);color:var(--ink);border:1px solid var(--line);border-radius:12px;padding:12px 16px;font-size:18px;width:min(320px,80%);text-align:center;font-family:var(--sans)',
    });
    const result = el('div', { class: 'speech-note', style: 'min-height:24px' });
    const check = el('button', { class: 'btn btn-primary' }, '检查');
    const replay = el('button', { class: 'btn btn-ghost' }, '再听一次');
    replay.addEventListener('click', () => {
      if (clip) frame.src = this.clipSrc(clip);
    });

    const submit = () => {
      const typed = input.value.trim();
      if (!typed) { toast('先输入你听到的词', 'warn'); return; }
      const ok = this.sameWord(typed, word.surface);
      this.clozeResults[word.key] = ok;
      result.textContent = ok ? '✓ 正确！' : `✗ 正确答案是「${word.surface}」`;
      result.style.color = ok ? 'var(--green)' : 'var(--red,#f87171)';
      check.textContent = this.clozeIdx + 1 < this.words.length ? '下一个词 →' : '下一步：影子跟读 →';
      check.onclick = () => {
        if (this.clozeIdx + 1 < this.words.length) {
          this.clozeIdx += 1;
          this.renderClozeStep(stage);
        } else {
          this.setPhase('shadow');
        }
      };
      input.disabled = true;
    };
    check.addEventListener('click', submit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });

    stage.append(
      el('div', { class: 'cloze-layout' },
        el('div', {}, frame, el('div', { style: 'margin-top:8px;display:flex;gap:8px' }, replay)),
        el('div', {},
          el('div', { class: 'eyebrow' }, `听辨 ${this.clozeIdx + 1} / ${this.words.length}`),
          line,
          input,
          el('div', { style: 'margin-top:10px;display:flex;gap:8px;align-items:center' }, check),
          result,
        ),
      ),
    );
  }

  clipSrc(clip) {
    const start = Math.max(0, Math.floor(Number(clip.start) || 0));
    const end = clip.end ? Math.ceil(Number(clip.end)) : start + 6;
    return `https://www.youtube.com/embed/${this.videoId}?rel=0&modestbranding=1&autoplay=1&start=${start}&end=${end}`;
  }

  // 听辨判分：忽略大小写/标点/空白（与课程听写同一判分口径）。
  sameWord(typed, target) {
    return sameText(typed, target);
  }

  /* ---------- 阶段 3：原声影子跟读 ---------- */

  renderShadow() {
    const body = this.body;
    body.append(this.header(STEPS[2].label, STEPS[2].hint));
    body.append(this.stepper());

    this.shadowIdx = 0;
    const stage = el('div', { class: 'shadow-stage' });
    body.append(stage);
    this.renderShadowStep(stage);
  }

  renderShadowStep(stage) {
    clear(stage);
    const word = this.words[this.shadowIdx];
    const clip = word.clips?.[0];
    const frame = el('iframe', {
      src: clip ? this.clipSrc(clip) : `https://www.youtube.com/embed/${this.videoId}?rel=0&modestbranding=1`,
      title: 'shadow clip',
      allow: 'accelerometer; autoplay; clipboard-write; encrypted-media',
      allowfullscreen: '',
      style: 'width:100%;aspect-ratio:16/9;border:none;border-radius:14px;background:#000;max-width:520px',
    });

    const result = el('div', { class: 'speech-note', style: 'min-height:24px' });
    const mic = el('button', { class: 'mic-btn', title: '跟读' }, '🎤');
    let busy = false;
    let recording = null;

    const showScore = (score, transcript, engine) => {
      const v = verdictOf(score);
      this.shadowScores[word.key] = score;
      clear(result);
      result.append(
        el('div', { class: 'score-num' }, `${score}`, el('small', {}, ' 分')),
        el('div', { class: `verdict ${v.cls}` }, v.label),
        el('div', { class: 'speech-note' }, `识别：${transcript || '（空）'} · ${engine}`),
      );
      // 纠音：字符级差异（漏读/错读/多读）
      if (transcript) {
        const segments = diffText(word.surface, transcript);
        const summary = diffSummary(segments);
        if (summary) {
          result.append(
            el('div', { class: 'speech-note', style: 'color:var(--gold)' }, `纠音：${summary}`),
            diffNode(segments),
          );
        } else {
          result.append(el('div', { class: 'speech-note', style: 'color:var(--green)' }, '每个音都读对了 ✓'));
        }
      }
    };

    const selfRate = (url) => {
      clear(result);
      result.append(el('div', { class: 'speech-note' }, '当前环境无法自动评分：播放录音与示范对比后自评（不伪造分数）。'));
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
        btn.addEventListener('click', () => showScore(b.score, '', '自评'));
        row.append(btn);
      }
      result.append(row);
    };

    const finishRecording = async () => {
      const { blob, url } = await recording.stop();
      recording = null;
      this._recording = null;
      if (this.vad) { this.vad.stop(); this.vad = null; }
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
          showScore(scorePronunciation(word.surface, data.text || ''), data.text || '', 'StepFun');
          return;
        }
      } catch { /* 降级自评 */ }
      selfRate(url);
    };

    mic.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      try {
        if (recording) {
          await finishRecording();
        } else if (recognitionAvailable()) {
          clear(result);
          result.append(el('div', { class: 'speech-note' }, '正在聆听…请跟着原声跟读'));
          try {
            const r = await listen({ lang: this.speechLang });
            showScore(scorePronunciation(word.surface, r.transcript), r.transcript, '浏览器识别');
          } catch {
            clear(result);
            result.append(el('div', { class: 'speech-note' }, '没有听到声音，再试一次'));
          }
        } else if (mediaRecorderAvailable()) {
          recording = await record();
          this._recording = recording; // 交给实例跟踪，切阶段时统一释放
          mic.classList.add('rec');
          mic.textContent = '■';
          clear(result);
          result.append(el('div', { class: 'speech-note' }, '录音中…说完自动停止（也可点击按钮手动停止）'));
          const levelBar = el('div', { class: 'level-bar' }, el('i', {}));
          const levelFill = levelBar.firstChild;
          result.append(levelBar);
          // VAD：检测到说话后连续静音自动判停
          if (vadAvailable()) {
            try {
              this.vad = await createVad({
                onLevel: (rms) => { levelFill.style.width = `${Math.min(100, Math.round(rms * 900))}%`; },
                onSpeechStart: () => { levelBar.classList.add('active'); },
                onSpeechEnd: () => { mic.click(); },
              });
            } catch { /* VAD 启动失败不影响手动录音 */ }
          }
        } else {
          selfRate(null);
        }
      } finally {
        busy = false;
        mic.classList.remove('rec');
        mic.textContent = '🎤';
      }
    });

    const next = el('button', { class: 'btn btn-primary' }, this.shadowIdx + 1 < this.words.length ? '下一个词 →' : '下一步：快速复测 →');
    next.addEventListener('click', () => {
      this.stopCapture(); // 推进前释放上一个词的录音/VAD（BUG-R18-01）
      if (this.shadowIdx + 1 < this.words.length) {
        this.shadowIdx += 1;
        this.renderShadowStep(stage);
      } else {
        this.setPhase('quiz');
      }
    });

    stage.append(
      el('div', { class: 'cloze-layout' },
        el('div', {}, frame,
          el('div', { style: 'margin-top:8px' },
            el('button', { class: 'mini-btn', onclick: () => { if (clip) frame.src = this.clipSrc(clip); } }, '🔁 再播一次')),
        ),
        el('div', {},
          el('div', { class: 'eyebrow' }, `跟读 ${this.shadowIdx + 1} / ${this.words.length}`),
          el('div', { class: 'cloze-sentence', style: 'font-size:24px' }, word.surface),
          el('div', { style: 'margin:12px 0' }, mic),
          result,
          el('div', { style: 'margin-top:10px' }, next),
          el('div', { class: 'speech-note' }, '先听原声，再点麦克风模仿——适应真实母语者的语速与连读。'),
        ),
      ),
    );
  }

  // 释放当前阶段的录音/VAD 资源。
  stopCapture() {
    if (this.vad) { this.vad.stop(); this.vad = null; }
    if (this._recording) {
      try { this._recording.stop(); } catch { /* 已停止 */ }
      this._recording = null;
    }
  }

  /* ---------- 阶段 4：快速复测 ---------- */

  renderQuiz() {
    const body = this.body;
    body.append(this.header(STEPS[3].label, STEPS[3].hint));
    body.append(this.stepper());

    this.quizIdx = 0;
    this.quizCorrect = 0;
    const stage = el('div', { class: 'quiz-stage' });
    body.append(stage);
    this.renderQuizStep(stage);
  }

  renderQuizStep(stage) {
    clear(stage);
    const word = this.words[this.quizIdx];
    const others = this.words.filter((w) => w.key !== word.key);
    const distractors = others.slice(0, 3);
    while (distractors.length < 3 && others.length) distractors.push(others[distractors.length % others.length]);
    const options = distractors.length
      ? [...distractors, word].map((w) => ({ w, k: Math.random() })).sort((a, b) => a.k - b.k).map((x) => x.w)
      : [word];

    const promptText = `哪个是「${word.surface}」对应的词？`;
    const note = el('div', { class: 'speech-note', style: 'min-height:24px' });

    const btns = options.map((opt) => {
      const btn = el('button', { class: 'option' }, opt.surface);
      btn.addEventListener('click', () => {
        btns.forEach((b) => { b.disabled = true; });
        const ok = opt.key === word.key;
        if (ok) {
          btn.classList.add('right');
          this.quizCorrect += 1;
          note.textContent = '✓ 答对了';
          note.style.color = 'var(--green)';
        } else {
          btn.classList.add('wrong');
          const right = btns[options.findIndex((o) => o.key === word.key)];
          right?.classList.add('right');
          note.textContent = `✗ 正确答案：${word.surface}`;
          note.style.color = 'var(--red,#f87171)';
        }
        this.quizAnswers[word.key] = ok;
        nextBtn.disabled = false;
        nextBtn.textContent = this.quizIdx + 1 < this.words.length ? '下一个 →' : '查看结果 →';
      });
      return btn;
    });

    const nextBtn = el('button', { class: 'btn btn-primary', disabled: true }, '下一个 →');
    nextBtn.addEventListener('click', () => {
      if (this.quizIdx + 1 < this.words.length) {
        this.quizIdx += 1;
        this.renderQuizStep(stage);
      } else {
        this.renderQuizResult(stage);
      }
    });

    stage.append(
      el('div', { class: 'eyebrow' }, `复测 ${this.quizIdx + 1} / ${this.words.length}`),
      el('div', { class: 'cloze-sentence', style: 'margin:10px 0' }, promptText),
      el('div', { class: 'options' }, ...btns),
      note,
      el('div', { style: 'margin-top:12px' }, nextBtn),
    );
  }

  renderQuizResult(stage) {
    clear(stage);
    const total = this.words.length;
    const pct = total ? Math.round((this.quizCorrect / total) * 100) : 0;
    const passed = pct >= 80;
    stage.append(el('div', { class: 'summary' },
      el('div', { class: 'eyebrow' }, '复测结果'),
      el('div', { class: 'score-num' }, `${pct}`, el('small', {}, ' 分')),
      el('div', { class: `verdict ${passed ? 'good' : 'low'}` },
        passed ? '过关！可以解锁二刷原视频了 🎉' : '再练一轮会更稳——回到图音初识再来一次'),
      el('div', { class: 'actions', style: 'display:flex;gap:10px;flex-wrap:wrap;margin-top:14px' },
        passed
          ? el('button', { class: 'btn btn-primary', onclick: () => this.setPhase('rewatch') }, '二刷原视频验收 →')
          : el('button', { class: 'btn btn-ghost', onclick: () => this.setPhase('intro') }, '◀ 重新预习'),
        el('button', { class: 'btn btn-ghost', onclick: () => this.setPhase('rewatch') }, '仍要二刷'),
      ),
    ));
  }

  /* ---------- 阶段 5：二刷原视频验收 ---------- */

  renderRewatch() {
    const body = this.body;
    body.append(this.header('二刷原视频 · Magic Moment', '重新完整观看，体验从「听不懂」到「听懂大半」的正反馈。'));
    body.append(this.stepper());

    const modes = [
      { key: 'off', label: '🚫 无字幕盲听' },
      { key: 'captions', label: '💬 外语字幕' },
      { key: 'lookup', label: '🔍 点击查词' },
    ];
    const modeBar = el('div', { class: 'mode-bar' });
    const frame = el('iframe', {
      src: `https://www.youtube.com/embed/${this.videoId}?rel=0&modestbranding=1`,
      title: 'authentic video',
      allow: 'accelerometer; autoplay; clipboard-write; encrypted-media; picture-in-picture',
      allowfullscreen: '',
      style: 'width:100%;aspect-ratio:16/9;border:none;border-radius:16px;background:#000;box-shadow:var(--shadow-lg)',
    });
    const panel = el('div', { class: 'caption-panel' });

    const renderPanel = () => {
      clear(panel);
      if (this.rewatchMode === 'off') {
        panel.append(el('div', { class: 'speech-note' }, '无字幕模式：全靠耳朵。听不懂的地方记住位置，结束后可切换「点击查词」复盘。'));
        return;
      }
      const list = el('div', { class: 'story-list' });
      for (const s of this.sentences) {
        if (this.rewatchMode === 'captions') {
          const line = el('div', { class: 'story-line', style: 'cursor:pointer' },
            el('div', { class: 'text' }, s.text),
            s.start !== null ? el('small', { style: 'color:var(--muted)' }, fmtTime(s.start)) : null,
          );
          line.addEventListener('click', () => {
            frame.src = `https://www.youtube.com/embed/${this.videoId}?rel=0&modestbranding=1&autoplay=1&start=${Math.floor(s.start || 0)}`;
          });
          list.append(line);
        } else {
          // 点击查词：每个词都可点读并收藏
          const row = el('div', { class: 'story-line', style: 'flex-wrap:wrap' });
          for (const token of s.text.split(/(\s+)/)) {
            if (!token.trim()) { row.append(document.createTextNode(' ')); continue; }
            const btn = el('button', { class: 'token-btn' }, token);
            btn.addEventListener('click', async () => {
              await speak(token, { lang: this.speechLang, speed: this.settings.speechRate || 1, voice: this.voice() });
              toast(`已朗读：${token}`);
            });
            row.append(btn);
          }
          list.append(row);
        }
      }
      panel.append(el('div', { class: 'speech-note', style: 'margin-bottom:8px' },
        this.rewatchMode === 'captions' ? '点击句子跳转到对应时刻。' : '点击任意词朗读（无翻译，直接建立声音关联）。'));
      panel.append(list);
    };

    const modeBtns = modes.map((m) => {
      const btn = el('button', { class: `mini-btn${this.rewatchMode === m.key ? ' picked' : ''}` }, m.label);
      btn.addEventListener('click', () => {
        this.rewatchMode = m.key;
        modeBtns.forEach((b, i) => b.classList.toggle('picked', modes[i].key === m.key));
        renderPanel();
      });
      return btn;
    });
    modeBar.append(...modeBtns);
    renderPanel();

    const finish = el('button', { class: 'btn btn-primary' }, '我完成了二刷 🎉');
    finish.addEventListener('click', () => this.finishSession());

    body.append(
      el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px' }, modeBar),
      el('div', { class: 'rewatch-layout' }, el('div', {}, frame, el('div', { style: 'margin-top:10px' }, finish)), panel),
    );
  }

  /* ---------- 完成 ---------- */

  async finishSession() {
    const a = this.plan.analysis;
    const progress = await postVideoSession({
      videoId: this.videoId,
      courseId: this.courseId,
      words: this.words.map((w) => ({ key: w.key, text: w.surface })),
      initialCoverage: a.coverageBefore,
      targetCoverage: a.coverageAfter,
      rewatchCompleted: true,
    });
    if (progress) setProgress(progress);
    this.finished = true;
    this.setPhase('done');
  }

  renderDone() {
    const body = this.body;
    body.append(this.header('学习完成', '攻克的新词已写入长期记忆库，会按遗忘曲线再次出现。'));
    body.append(el('div', { class: 'summary' },
      el('div', { class: 'big' }, '🎉'),
      el('b', {}, `本视频攻克 ${this.words.length} 个核心词/表达`),
      el('p', {}, `预估理解度 ${this.plan.analysis.coverageBefore}% → ${this.plan.analysis.coverageAfter}%，并获得 ${this.words.length * 2} 经验值。`),
      el('div', { class: 'actions', style: 'display:flex;gap:10px;flex-wrap:wrap;margin-top:12px' },
        el('a', { class: 'btn btn-primary', href: '#/review' }, '◷ 去复习'),
        el('a', { class: 'btn btn-ghost', href: '#/library' }, '再找一部视频'),
        el('a', { class: 'btn btn-ghost', href: '#/' }, '⌂ 回首页'),
      ),
    ));
  }

  renderLoading() {
    this.body.append(loadingBox('正在分析视频与你的词库…'));
  }
}

function fmtTime(sec) {
  const s = Math.floor(sec);
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
