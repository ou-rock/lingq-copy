// 课程播放器：Rosetta Stone 风格的活动页引擎。
// 题型：intro（看图听音）/ choice（四选一）/ speak（跟读评分）/ build（句子排序）
//       / match（配对）/ dictation（听写）/ cloze（完形填空）
// 难度梯度（设计文档 2.2）：简单 = 0.75× + 辅助标识；中等 = 1.0× + 隐藏标识；困难 = 1.2× + 无提示。
import { fetchCourse, nextLesson, postLessonResult, postPhrase } from '../api.js';
import { getState, setProgress } from '../store.js';
import { el, clear, sceneNode, dots, toast } from '../components.js';
import {
  speak, listen, record, scorePronunciation, verdictOf, recognitionAvailable,
  mediaRecorderAvailable, blobToBase64, sameText, diffText, diffSummary, diffNode, ttsVoiceFor,
  stopSpeaking,
} from '../speech.js';
import { difficultyPreset, SPEED_OPTIONS } from '../../../shared/difficulty.js';
import { vadAvailable, createVad } from '../vad.js';

export async function renderLesson(courseId, lessonId) {
  const course = await fetchCourse(courseId);
  if (!course) {
    return el('div', { class: 'page' },
      el('div', { class: 'empty' }, el('div', { class: 'big' }, '🔍'), el('b', {}, '课程不存在')));
  }
  let found = null;
  for (const unit of course.units || []) {
    for (const lesson of unit.lessons || []) {
      if (lesson.id === lessonId) found = { unit, lesson };
    }
  }
  if (!found) {
    return el('div', { class: 'page' },
      el('div', { class: 'empty' }, el('div', { class: 'big' }, '🔍'), el('b', {}, '课程不存在')));
  }

  const player = new Player(course, found.unit, found.lesson);
  return player.root;
}

class Player {
  constructor(course, unit, lesson) {
    this.course = course;
    this.unit = unit;
    this.lesson = lesson;
    this.screens = lesson.screens || [];
    this.idx = 0;
    this.results = [];        // 每个活动页：{correct, attempts}
    this.phase = 'play';      // play | feedback | summary
    this.settings = getState().settings;
    this.preset = difficultyPreset(this.settings.difficulty);
    this.speed = Number(this.settings.speechRate) || this.preset.speed; // 当前播放倍速（可逐页切换）
    this.hints = typeof this.settings.hints === 'boolean' ? this.settings.hints : this.preset.hints;
    this.ttsEngineLabel = null;

    this.root = el('div', { class: 'player' });
    this.topbar = el('div', { class: 'player-top' });
    this.stage = el('div', { class: 'stage' });
    this.bottom = el('div', { class: 'player-bottom' });
    this.dotsBox = el('div', { class: 'dots' });
    this.actionBtn = el('button', { class: 'action-btn' }, '继续');
    this.bottom.append(this.dotsBox, this.actionBtn);
    this.root.append(this.topbar, this.stage, this.bottom);

    this.renderTop();
    this.renderScreen();
    this.bindKeys();
  }

  // 键盘操作：Esc 退出课程，Enter/Space 由按钮自身处理（按钮已可获得焦点）
  bindKeys() {
    if (this._onKey) return;
    this._onKey = (e) => {
      if (e.key !== 'Escape') return;
      if (!document.body.contains(this.root)) {
        // 播放器已卸载：摘掉监听，避免跨课程累积
        document.removeEventListener('keydown', this._onKey);
        this._onKey = null;
        return;
      }
      location.hash = `#/course/${this.course.id}`;
    };
    document.addEventListener('keydown', this._onKey);
  }

  /* ---------- 框架 ---------- */

  renderTop() {
    clear(this.topbar);
    const close = el('button', { class: 'close', title: '退出课程' }, '✕');
    close.addEventListener('click', () => { location.hash = `#/course/${this.course.id}`; });
    const score = this.liveScore();
    this.topbar.append(
      close,
      el('div', {},
        el('div', { class: 'lesson-name' }, this.lesson.title),
        el('div', { class: 'lesson-course' }, `${this.course.flag} ${this.course.name} · ${this.unit.title}`),
      ),
      el('span', { class: 'score-chip' }, `${score} 分`),
      this.engineChip(),
    );
  }

  // 当前发音引擎 Chip：首次播放后如实显示（StepFun / 浏览器语音）。
  engineChip() {
    if (!this.engineChipNode) {
      this.engineChipNode = el('span', { class: 'engine-chip', title: '当前发音引擎' }, '🔊 —');
    }
    if (this.ttsEngineLabel === 'stepfun') {
      this.engineChipNode.className = 'engine-chip stepfun';
      this.engineChipNode.textContent = '🔊 StepFun';
    } else if (this.ttsEngineLabel === 'browser') {
      this.engineChipNode.className = 'engine-chip browser';
      this.engineChipNode.textContent = '🔊 浏览器语音';
    }
    return this.engineChipNode;
  }

  renderDots() {
    clear(this.dotsBox);
    this.dotsBox.append(dots(this.screens.length, this.idx, this.results));
  }

  setAction(label, enabled, fn, wide = false) {
    this.actionBtn.textContent = label;
    this.actionBtn.disabled = !enabled;
    this.actionBtn.classList.toggle('wide', wide);
    this.actionBtn.onclick = fn || null;
  }

  liveScore() {
    const graded = this.results.filter((r) => r);
    if (!graded.length) return 0;
    const correct = graded.filter((r) => r.correct).length;
    return Math.round((correct / graded.length) * 100);
  }

  /* ---------- 活动页分发 ---------- */

  renderScreen() {
    // 离开上一页时停掉仍在运行的 VAD 与录音，避免麦克风泄漏（BUG-R18-01）
    if (this.vad) { this.vad.stop(); this.vad = null; }
    if (this._recording) {
      try { this._recording.stop(); } catch { /* 已停止 */ }
      this._recording = null;
    }
    // 切屏即取消上一屏的自动发音，避免旧音频覆盖新屏幕（BUG-03）
    this.speakToken = (this.speakToken || 0) + 1;
    stopSpeaking();
    clear(this.stage);
    this.renderTop();
    this.renderDots();
    const screen = this.screens[this.idx];
    if (!screen) { this.renderSummary(); return; }
    if (screen.type === 'intro') this.renderIntro(screen);
    else if (screen.type === 'choice') this.renderChoice(screen);
    else if (screen.type === 'speak') this.renderSpeak(screen);
    else if (screen.type === 'build') this.renderBuild(screen);
    else if (screen.type === 'match') this.renderMatch(screen);
    else if (screen.type === 'dictation') this.renderDictation(screen);
    else if (screen.type === 'cloze') this.renderCloze(screen);
    else this.setAction('继续', true, () => this.advance());
  }

  /* ---------- 辅助渲染：倍速切换 / 振假名 / 德语性别色标 ---------- */

  // 倍速切换条（0.75× / 1.0× / 1.2×，设计文档 2.2 难度梯度）。
  speedBar(text) {
    const bar = el('div', { class: 'speed-bar' });
    const btns = SPEED_OPTIONS.map((s) => {
      const btn = el('button', {
        class: `mini-btn${Math.abs(s - this.speed) < 0.01 ? ' picked' : ''}`,
        title: `以 ${s}× 播放`,
      }, `${s}×`);
      btn.addEventListener('click', () => {
        this.speed = s;
        btns.forEach((b, i) => b.classList.toggle('picked', SPEED_OPTIONS[i] === s));
        this.autoSpeak(text);
      });
      return btn;
    });
    bar.append(...btns);
    return bar;
  }

  // LingTextRenderer：按语种与辅助开关渲染振假名（ruby）或性别色标。
  lingNode(screen, { cls = 'phrase' } = {}) {
    const wrap = el('div', { class: cls });
    const furigana = this.hints && Array.isArray(screen.furigana) && screen.furigana.length;
    if (furigana) {
      wrap.classList.add('furigana');
      for (const seg of screen.furigana) {
        const text = String(seg?.text ?? '');
        if (!text) continue;
        if (seg?.kana) wrap.append(el('ruby', {}, text, el('rt', {}, seg.kana)));
        else wrap.append(document.createTextNode(text));
      }
    } else {
      wrap.append(document.createTextNode(String(screen.text ?? '')));
    }
    if (this.hints && screen.gender) wrap.append(genderBadge(screen.gender));
    return wrap;
  }

  // 辅助标识（读音/词性）：仅在开启提示时展示，对应设计文档的 show_furigana / show_gender_color。
  hintNode(screen) {
    if (!this.hints) return null;
    if (!Array.isArray(screen.furigana) && screen.kana) {
      return el('div', { class: 'phonetic' }, screen.kana);
    }
    if (screen.phonetic) return el('div', { class: 'phonetic' }, screen.phonetic);
    return null;
  }

  feedback(ok, msg) {
    const box = el('div', { class: 'feedback' },
      el('div', { class: `big ${ok ? 'ok' : 'no'}` }, ok ? '✓' : '✗'),
      msg ? el('small', {}, msg) : null,
    );
    document.body.append(box);
    setTimeout(() => box.remove(), 900);
  }

  recordResult(correct, attempts) {
    this.results[this.idx] = { correct, attempts };
  }

  advance() {
    this.phase = 'play';
    this.idx += 1;
    this.renderScreen();
    this.focusAction();
  }

  // 键盘可达性：翻页后把焦点交给主操作按钮（仅当焦点原本就在播放器内，
  // 避免首次渲染时抢焦点）。
  focusAction() {
    const active = document.activeElement;
    if (!active || !this.root.contains(active)) return;
    if (active === document.body) return;
    this.actionBtn.focus({ preventScroll: true });
  }

  /* ---------- 1. 看图听音 ---------- */

  renderIntro(screen) {
    const scene = sceneNode(screen.scene);
    this.stage.append(scene);
    this.stage.append(this.lingNode(screen));
    const hint = this.hintNode(screen);
    if (hint) this.stage.append(hint);

    const saveBtn = el('button', { class: 'mini-btn' }, '＋ 收藏');
    saveBtn.addEventListener('click', async () => {
      const p = await postPhrase('add', {
        courseId: this.course.id, text: screen.text, scene: screen.scene, lang: this.course.speechLang,
      });
      if (p) { setProgress(p); toast('已加入生词簿', 'ok'); }
      saveBtn.textContent = '✓ 已收藏';
      saveBtn.disabled = true;
    });
    this.stage.append(el('div', { style: 'margin-top:6px;display:flex;gap:10px;align-items:center;flex-wrap:wrap;justify-content:center' },
      saveBtn,
      this.speedBar(screen.text),
    ));

    this.setAction('继续', true, () => this.advance());
    this.autoSpeak(screen.text);
  }

  async autoSpeak(text) {
    const token = (this.speakToken || 0) + 1;
    this.speakToken = token;
    const r = await speak(text, {
      lang: this.course.speechLang,
      speed: this.speed,
      voiceURI: this.settings.voiceURI,
      voice: ttsVoiceFor(this.course.speechLang, this.settings),
    });
    // 播放期间已切屏：本屏迟到的结果不再更新引擎 Chip/告警（BUG-03）。
    // 注意不要在这里 stopSpeaking()：音频通道由「后开始的播放」接管
    // （playBlobUrl 开头就会停掉上一个），此处停播反而可能掐掉新屏幕的发音。
    if (this.speakToken !== token) return;
    if (r.engine && r.engine !== this.ttsEngineLabel) {
      this.ttsEngineLabel = r.engine;
      this.engineChipNode = null; // 下次 renderTop 时重建 chip
    }
    // 两条发音链路都不可用时如实告知（每课一次，不刷屏）
    if (!r.ok && !this._warnedNoAudio) {
      this._warnedNoAudio = true;
      toast('当前环境无法播放发音：请配置 StepFun Key，或换用支持语音合成的浏览器', 'warn');
    }
  }

  /* ---------- 2. 四选一 ---------- */

  renderChoice(screen) {
    const isAudio = screen.prompt.kind === 'audio';
    const promptBox = el('div', { class: 'prompt-line' });
    if (!isAudio) promptBox.append(el('div', { class: 'phrase' }, screen.prompt.text));
    const replay = el('button', { class: 'speaker-btn', title: '再听一次' }, '🔊');
    replay.addEventListener('click', () => this.autoSpeak(screen.prompt.text));
    promptBox.append(replay, this.speedBar(screen.prompt.text));
    this.stage.append(promptBox);

    this.picked = null;
    const grid = el('div', { class: 'options' });
    this.optionNodes = screen.options.map((opt, i) => {
      const btn = el('button', { class: 'option' }, opt.scene);
      btn.addEventListener('click', () => {
        if (this.phase !== 'play') return;
        this.picked = i;
        this.optionNodes.forEach((n, j) => n.classList.toggle('picked', j === i));
        this.setAction('检查', true, () => this.checkChoice(screen));
      });
      grid.append(btn);
      return btn;
    });
    this.stage.append(grid);
    this.setAction('检查', false, null);
    this.autoSpeak(screen.prompt.text);
  }

  checkChoice(screen) {
    if (this.picked === null) return;
    const ok = this.picked === screen.answer;
    this.phase = 'feedback';
    this.optionNodes.forEach((n, j) => {
      n.disabled = true;
      if (j === screen.answer) n.classList.add('right');
      else if (j === this.picked) n.classList.add('wrong');
    });
    this.recordResult(ok, 1);
    this.feedback(ok);
    this.renderTop();
    this.setAction('继续', true, () => this.advance());
  }

  /* ---------- 3. 跟读 ---------- */

  renderSpeak(screen) {
    this.stage.append(sceneNode(screen.scene, { small: true }));
    this.stage.append(this.lingNode(screen));
    const hint = this.hintNode(screen);
    if (hint) this.stage.append(hint);
    this.stage.append(this.speedBar(screen.text));

    const resultBox = el('div', { style: 'display:flex;flex-direction:column;align-items:center;gap:10px' });
    this.speakResult = resultBox;
    this.stage.append(resultBox);

    const bar = el('div', { class: 'score-bar' }, el('i', {}));
    const barFill = bar.firstChild;
    const mic = el('button', { class: 'mic-btn', title: '跟读' }, '🎤');

    let recording = null; // { stop, blob }
    this.micBusy = false;

    let vad = null;
    const levelBar = el('div', { class: 'level-bar' }, el('i', {}));
    const levelFill = levelBar.firstChild;
    const startRecording = async () => {
      try {
        const rec = await record();
        recording = rec;
        this._recording = rec; // 交给实例跟踪，切屏时统一释放
        mic.classList.add('rec');
        mic.textContent = '■';
        clear(resultBox);
        resultBox.append(el('div', { class: 'speech-note' }, '录音中…说完自动停止（也可点击按钮手动停止）'));
        resultBox.append(levelBar);

        // VAD：检测到说话后连续静音即自动判停
        if (vadAvailable()) {
          try {
            vad = await createVad({
              onLevel: (rms) => { levelFill.style.width = `${Math.min(100, Math.round(rms * 900))}%`; },
              onSpeechStart: () => { levelBar.classList.add('active'); },
              onSpeechEnd: () => { mic.click(); },
            });
            this.vad = vad;
          } catch { /* VAD 启动失败不影响手动录音 */ }
        }
      } catch {
        clear(resultBox);
        resultBox.append(el('div', { class: 'speech-note' }, '无法访问麦克风，请检查浏览器权限'));
      }
    };

    const finishRecording = async () => {
      if (!recording) return;
      mic.classList.remove('rec');
      mic.textContent = '🎤';
      if (vad) { vad.stop(); vad = null; }
      clear(resultBox);
      resultBox.append(el('div', { class: 'speech-note' }, '正在分析发音…'));
      const { blob, url } = await recording.stop();
      recording = null;
      this._recording = null;

      // StepFun ASR 仅支持中英；日/德自动走录音回放自评。
      try {
        const base64 = await blobToBase64(blob);
        const res = await fetch('/api/asr', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ audio: base64, mime: blob.type, lang: this.course.speechLang }),
        });
        if (res.ok) {
          const data = await res.json();
          const score = scorePronunciation(screen.text, data.text || '');
          this.showSpeakScore(screen, score, data.text || '', 'stepfun', barFill);
          return;
        }
      } catch { /* 走自评 */ }
      this.showSelfRating(screen, barFill, url);
    };

    mic.addEventListener('click', async () => {
      if (this.micBusy) return;
      this.micBusy = true;
      try {
        if (recording) {
          await finishRecording();
        } else if (recognitionAvailable()) {
          mic.classList.add('rec');
          mic.textContent = '●';
          clear(resultBox);
          resultBox.append(el('div', { class: 'speech-note' }, '正在聆听…请大声跟读'));
          try {
            const r = await listen({ lang: this.course.speechLang });
            const score = scorePronunciation(screen.text, r.transcript);
            this.showSpeakScore(screen, score, r.transcript, 'browser', barFill);
          } catch {
            clear(resultBox);
            resultBox.append(el('div', { class: 'speech-note' }, '没有听到声音，请再试一次'));
          }
          mic.classList.remove('rec');
          mic.textContent = '🎤';
        } else {
          await startRecording();
        }
      } finally {
        this.micBusy = false;
      }
    });

    this.stage.append(mic);
    this.stage.append(bar);

    const note = recognitionAvailable()
      ? '点击麦克风跟读，系统会对比你的发音与示范'
      : mediaRecorderAvailable()
        ? '当前浏览器不支持语音识别：点击录音，停止后可回放对比并自评'
        : '当前环境不支持录音，可直接继续';
    this.stage.append(el('div', { class: 'speech-note' }, note));

    this.setAction('继续', true, () => this.advance());
    this.autoSpeak(screen.text);
  }

  showSpeakScore(screen, score, transcript, engine, barFill) {
    clear(this.speakResult);
    const v = verdictOf(score);
    barFill.style.width = `${score}%`;
    this.speakResult.append(
      el('div', { class: 'score-num' }, `${score}`, el('small', {}, ' 分')),
      el('div', { class: `verdict ${v.cls}` }, v.label),
      el('div', { class: 'speech-note' }, `识别结果：${transcript || '（空）'} · 引擎：${engine === 'browser' ? '浏览器语音识别' : 'StepFun'}`),
    );
    // 纠音反馈：字符级差异（漏读/错读/多读），只在有识别文本时展示
    if (transcript) {
      const segments = diffText(screen.text, transcript);
      const summary = diffSummary(segments);
      if (summary) {
        this.speakResult.append(
          el('div', { class: 'speech-note', style: 'color:var(--gold)' }, `纠音：${summary}`),
          diffNode(segments),
        );
      } else {
        this.speakResult.append(el('div', { class: 'speech-note', style: 'color:var(--green)' }, '每个音都读对了 ✓'));
      }
    }
    this.recordResult(score >= 60, 1);
    this.renderTop();
  }
  showSelfRating(screen, barFill, url) {
    clear(this.speakResult);
    this.speakResult.append(el('div', { class: 'speech-note' }, 'StepFun 语音识别暂不支持该语言的跟读评分。播放你的录音，与示范对比后自评：'));
    if (url) {
      const play = el('button', { class: 'mini-btn' }, '▶ 播放我的录音');
      play.addEventListener('click', () => { new Audio(url).play().catch(() => {}); });
      this.speakResult.append(play);
    }
    const row = el('div', { style: 'display:flex;gap:10px;margin-top:4px' });
    const selfBtns = [
      { label: '😖 还不行', score: 30 },
      { label: '🙂 差不多', score: 65 },
      { label: '😃 很棒', score: 90 },
    ];
    for (const b of selfBtns) {
      const btn = el('button', { class: 'mini-btn' }, b.label);
      btn.addEventListener('click', () => {
        barFill.style.width = `${b.score}%`;
        const v = verdictOf(b.score);
        clear(this.speakResult);
        this.speakResult.append(
          el('div', { class: 'score-num' }, `${b.score}`, el('small', {}, ' 分（自评）')),
          el('div', { class: `verdict ${v.cls}` }, v.label),
        );
        this.recordResult(b.score >= 60, 1);
        this.renderTop();
      });
      row.append(btn);
    }
    this.speakResult.append(row);
  }

  /* ---------- 4. 句子排序 ---------- */

  renderBuild(screen) {
    this.stage.append(sceneNode(screen.scene, { small: true }));
    this.buildScreen = screen;
    this.placed = [];
    this.buildWords = [...screen.words];

    const slot = el('div', { class: 'sentence-slot' });
    const pool = el('div', { class: 'tile-pool' });
    this.slotNode = slot;
    this.poolNode = pool;

    const makeTile = (word, placedTile) => {
      const tile = el('button', { class: 'tile' }, word);
      tile.addEventListener('click', () => {
        if (this.phase !== 'play') return;
        this.placed.push(word);
        tile.remove();
        this.renderSlot();
        this.setAction('检查', this.placed.length === this.buildWords.length, () => this.checkBuild(this.buildScreen));
      });
      return tile;
    };

    const shuffled = this.buildWords
      .map((w) => ({ w, k: Math.random() }))
      .sort((a, b) => a.k - b.k)
      .map((x) => x.w);

    for (const word of shuffled) pool.append(makeTile(word));

    this.stage.append(slot, pool);
    this.stage.append(this.speedBar(screen.answer));
    this.setAction('检查', false, null);
    this.autoSpeak(screen.answer);
  }

  renderSlot() {
    clear(this.slotNode);
    this.slotNode.classList.toggle('filled', this.placed.length > 0);
    if (!this.placed.length) {
      this.slotNode.append(el('span', { style: 'color:var(--muted)' }, '点击下方单词，拼出你听到的句子'));
      return;
    }
    this.placed.forEach((word, i) => {
      const tile = el('button', { class: 'tile placed' }, word);
      tile.addEventListener('click', () => {
        if (this.phase !== 'play') return;
        this.placed.splice(i, 1);
        this.renderSlot();
        const back = el('button', { class: 'tile' }, word);
        back.addEventListener('click', () => {
          if (this.phase !== 'play') return;
          this.placed.push(word);
          back.remove();
          this.renderSlot();
          this.setAction('检查', this.placed.length === this.buildWords.length, () => this.checkBuild(this.buildScreen));
        });
        this.poolNode.append(back);
        this.setAction('检查', this.placed.length === this.buildWords.length, () => this.checkBuild(this.buildScreen));
      });
      this.slotNode.append(tile);
    });
  }

  checkBuild(screen) {
    if (!screen || this.placed.length !== this.buildWords.length) return;
    // 日语空格可有可无，按去空格后的序列判分
    const joined = this.placed.join(' ');
    const ok = joined.replace(/\s+/g, '') === String(screen.answer).replace(/\s+/g, '');
    this.phase = 'feedback';
    this.slotNode.querySelectorAll('.tile').forEach((t) => {
      t.classList.remove('placed');
      t.classList.add(ok ? 'right' : 'wrong');
    });
    this.recordResult(ok, 1);
    this.feedback(ok);
    this.renderTop();
    this.setAction('继续', true, () => this.advance());
  }

  /* ---------- 5. 配对 ---------- */

  renderMatch(screen) {
    this.matchPairs = screen.pairs.map((p, i) => ({ ...p, id: i }));
    this.matchDone = new Set();
    this.matchSel = { scene: null, text: null };

    const board = el('div', { class: 'match-board' });
    const colL = el('div', { class: 'match-col' });
    const colR = el('div', { class: 'match-col' });

    const scenes = this.matchPairs.map((p) => ({ p, k: Math.random() })).sort((a, b) => a.k - b.k).map((x) => x.p);
    const texts = this.matchPairs.map((p) => ({ p, k: Math.random() })).sort((a, b) => a.k - b.k).map((x) => x.p);

    const tryMatch = () => {
      const a = this.matchSel.scene;
      const b = this.matchSel.text;
      if (a === null || b === null) return;
      if (a.id === b.id) {
        this.matchDone.add(a.id);
        this.matchSceneNodes[a.id].classList.add('done');
        this.matchTextNodes[b.id].classList.add('done');
        this.matchSel = { scene: null, text: null };
        if (this.matchDone.size === this.matchPairs.length) {
          this.recordResult(true, 1);
          this.setAction('继续', true, () => this.advance());
        }
      } else {
        this.matchSceneNodes[a.id].classList.add('wrong');
        this.matchTextNodes[b.id].classList.add('wrong');
        setTimeout(() => {
          this.matchSceneNodes[a.id].classList.remove('wrong', 'sel');
          this.matchTextNodes[b.id].classList.remove('wrong', 'sel');
        }, 450);
        this.matchSel = { scene: null, text: null };
      }
    };

    this.matchSceneNodes = {};
    this.matchTextNodes = {};
    for (const p of scenes) {
      const cell = el('button', { class: 'match-cell' }, p.scene);
      cell.addEventListener('click', () => {
        if (this.matchDone.has(p.id)) return;
        this.matchSceneNodes[p.id].classList.toggle('sel');
        this.matchSel.scene = this.matchSel.scene?.id === p.id ? null : p;
        tryMatch();
      });
      this.matchSceneNodes[p.id] = cell;
      colL.append(cell);
    }
    for (const p of texts) {
      const cell = el('button', { class: 'match-cell' }, p.text);
      cell.addEventListener('click', () => {
        if (this.matchDone.has(p.id)) return;
        this.matchTextNodes[p.id].classList.toggle('sel');
        this.matchSel.text = this.matchSel.text?.id === p.id ? null : p;
        tryMatch();
      });
      this.matchTextNodes[p.id] = cell;
      colR.append(cell);
    }
    board.append(colL, colR);
    this.stage.append(board);
    this.stage.append(el('div', { class: 'speech-note' }, '把图片和对应的词配成一对'));
    this.setAction('继续', false, null);
  }

  /* ---------- 6. 听写（dictation） ---------- */

  renderDictation(screen) {
    this.stage.append(sceneNode(screen.scene, { small: true }));
    const phrase = this.lingNode(screen, { cls: 'phrase target-hidden' });
    this.stage.append(phrase);
    this.stage.append(this.speedBar(screen.text));

    const input = el('input', {
      type: 'text', placeholder: '输入你听到的内容', autocomplete: 'off',
      style: 'width:min(460px,88vw);background:var(--bg-3);color:var(--ink);border:1px solid var(--line);border-radius:14px;padding:14px 18px;font-size:20px;text-align:center;font-family:var(--serif)',
    });
    const note = el('div', { class: 'speech-note', style: 'min-height:22px' });
    const check = el('button', { class: 'btn btn-primary' }, '检查');
    const replay = el('button', { class: 'mini-btn' }, '🔊 再听一次');
    replay.addEventListener('click', () => this.autoSpeak(screen.text));

    const submit = () => {
      const typed = input.value.trim();
      if (!typed) { toast('先输入你听到的内容', 'warn'); return; }
      const ok = sameText(typed, screen.text, screen.kana);
      this.phase = 'feedback';
      input.disabled = true;
      check.disabled = true;
      this.recordResult(ok, 1);
      this.feedback(ok);
      note.textContent = ok ? '✓ 完全正确！' : `✗ 你输入的是「${typed}」，正确答案：${screen.text}`;
      note.style.color = ok ? 'var(--green)' : 'var(--coral)';
      phrase.classList.remove('target-hidden'); // 判分后揭示答案
      this.renderTop();
      this.setAction('继续', true, () => this.advance());
    };
    check.addEventListener('click', submit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });

    this.stage.append(
      el('div', { style: 'display:flex;gap:10px;align-items:center;flex-wrap:wrap;justify-content:center' }, replay),
      input,
      el('div', { style: 'display:flex;gap:10px;align-items:center' }, check),
      note,
      el('div', { class: 'speech-note' }, '听写：把听到的句子原样打出来（忽略大小写与标点）'),
    );
    this.setAction('检查', false, null);
    this.actionBtn.onclick = submit;
    this.autoSpeak(screen.text);
  }

  /* ---------- 7. 完形填空（cloze） ---------- */

  renderCloze(screen) {
    this.stage.append(sceneNode(screen.scene, { small: true }));

    // 句子中挖空目标词
    const blanked = String(screen.text).split(screen.answer).join('＿＿＿');
    const line = el('div', { class: 'phrase' }, blanked);
    this.stage.append(line);
    this.stage.append(this.speedBar(screen.text));

    const input = el('input', {
      type: 'text', placeholder: '填入空缺的词', autocomplete: 'off',
      style: 'width:min(320px,80vw);background:var(--bg-3);color:var(--ink);border:1px solid var(--line);border-radius:14px;padding:12px 16px;font-size:20px;text-align:center;font-family:var(--serif)',
    });
    const note = el('div', { class: 'speech-note', style: 'min-height:22px' });
    const check = el('button', { class: 'btn btn-primary' }, '检查');
    const replay = el('button', { class: 'mini-btn' }, '🔊 再听一次');
    replay.addEventListener('click', () => this.autoSpeak(screen.text));

    const submit = () => {
      const typed = input.value.trim();
      if (!typed) { toast('先填入空缺的词', 'warn'); return; }
      const ok = sameText(typed, screen.answer, screen.kana);
      this.phase = 'feedback';
      input.disabled = true;
      check.disabled = true;
      this.recordResult(ok, 1);
      this.feedback(ok);
      line.textContent = screen.text;
      line.classList.add(ok ? 'right' : 'wrong');
      note.textContent = ok ? '✓ 就是它！' : `✗ 正确答案：${screen.answer}`;
      note.style.color = ok ? 'var(--green)' : 'var(--coral)';
      this.renderTop();
      this.setAction('继续', true, () => this.advance());
    };
    check.addEventListener('click', submit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });

    this.stage.append(
      el('div', { style: 'display:flex;gap:10px;align-items:center;flex-wrap:wrap;justify-content:center' }, replay),
      input,
      el('div', { style: 'display:flex;gap:10px;align-items:center' }, check),
      note,
      el('div', { class: 'speech-note' }, '完形填空：听完整句子，补上空缺的词'),
    );
    this.setAction('检查', false, null);
    this.actionBtn.onclick = submit;
    this.autoSpeak(screen.text);
  }

  // 本课引入的词条数（intro 页的去重文本）。
  learnedCount() {
    const seen = new Set();
    for (const screen of this.screens) {
      if (screen.type === 'intro' && screen.text) seen.add(screen.text.trim());
    }
    return seen.size;
  }

  /* ---------- 结算 ---------- */

  async renderSummary() {
    this.phase = 'summary';
    const score = this.liveScore();
    const stars = score >= 90 ? 3 : score >= 70 ? 2 : score >= 50 ? 1 : 0;

    const progress = await postLessonResult(this.lesson.id, this.course.id, score);
    if (progress) setProgress(progress);

    const next = nextLesson(this.course, this.lesson.id);
    const box = el('div', { class: 'summary' },
      el('div', { class: 'eyebrow' }, '课程完成'),
      el('div', { class: 'score-num' }, `${score}`, el('small', {}, ' 分')),
      el('div', { class: 'stars' }, '★'.repeat(stars) + '☆'.repeat(3 - stars)),
      el('div', { class: 'stats-row' },
        el('div', { class: 'stat' }, el('b', {}, `+${Math.round(score / 10)}`), el('small', {}, '经验值')),
        el('div', { class: 'stat' }, el('b', {}, String(this.learnedCount())), el('small', {}, '学习词条')),
        el('div', { class: 'stat' }, el('b', {}, String(this.screens.length)), el('small', {}, '活动页')),
      ),
      el('div', { class: 'actions' },
        next
          ? el('button', { class: 'btn btn-primary' }, `下一课：${next.lesson.title} ›`)
          : el('a', { class: 'btn btn-primary', href: `#/course/${this.course.id}` }, '本课程已完成 ✓'),
        el('a', { class: 'btn btn-ghost', href: `#/review/${this.course.id}` }, '◷ 去复习'),
        el('a', { class: 'btn btn-ghost', href: '#/' }, '⌂ 回首页'),
      ),
    );
    const nextBtn = box.querySelector('.btn-primary');
    if (next && nextBtn.tagName === 'BUTTON') {
      nextBtn.addEventListener('click', () => {
        location.hash = `#/lesson/${this.course.id}/${next.lesson.id}`;
      });
    }

    clear(this.stage);
    clear(this.dotsBox);
    this.stage.append(box);
    this.setAction('完成', true, () => { location.hash = `#/course/${this.course.id}`; });
  }
}

const GENDER_LABEL = { m: 'der', f: 'die', n: 'das' };

// 德语名词性别色标（设计文档 1.3）：阳性 der / 阴性 die / 中性 das 色彩编码。
function genderBadge(gender) {
  if (!GENDER_LABEL[gender]) return null;
  return el('span', {
    class: `gender-badge ${gender}`,
    title: `名词性别：${GENDER_LABEL[gender]}`,
  }, GENDER_LABEL[gender]);
}
