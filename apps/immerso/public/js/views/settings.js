// 设置：语音引擎状态、发音音色、语速、每日目标。
import { getState, updateSettings, stats } from '../store.js';
import { el, clear, toast } from '../components.js';
import { listVoices, refreshVoices, fetchSpeechStatus, recognitionAvailable } from '../speech.js';

const LANG_LABEL = { 'ja-JP': '日语', 'de-DE': '德语', 'zh': '中文', 'en': '英语' };

export async function renderSettings() {
  const state = getState();
  const status = await fetchSpeechStatus();
  const page = el('div', { class: 'page' },
    el('div', { style: 'margin-bottom:18px' },
      el('a', { class: 'mini-btn', href: '#/' }, '← 返回首页'),
    ),
    el('div', { class: 'eyebrow' }, 'SETTINGS · 设置'),
    el('h1', { class: 'page-title' }, '学习设置'),
  );

  /* ---- 语音引擎 ---- */
  const engineCard = el('div', { class: 'settings-card' },
    el('h3', {}, '🎙 阶跃星辰 StepFun API'),
  );
  const stepfun = status?.stepfun;
  const ttsRow = el('div', { class: 'setting-row' },
    el('label', {}, '发音合成（TTS）',
      el('small', {}, 'StepFun 阶跃星辰 stepaudio-3-tts：支持 中/英/日；德语暂不支持，自动使用浏览器语音')),
    el('span', {}, stepfun?.keyPresent ? '✅ 已连接 StepFun' : '⚠️ 未配置 API Key'),
  );
  const asrRow = el('div', { class: 'setting-row' },
    el('label', {}, '语音识别（跟读评分）',
      el('small', {}, 'StepFun ASR 仅支持 中/英；日语/德语跟读评分使用浏览器语音识别，不支持时可录音自评')),
    el('span', {}, recognitionAvailable() ? '✅ 浏览器语音识别可用' : '⚠️ 浏览器不支持语音识别（将使用录音自评）'),
  );
  engineCard.append(ttsRow, asrRow);

  // API Key 填写
  const keyStatus = el('span', { style: 'color:var(--muted);font-size:13px' }, '读取中…');
  const keyInput = el('input', {
    type: 'password', placeholder: 'sk-…（粘贴你的阶跃星辰 API Key）',
    autocomplete: 'off', spellcheck: 'false',
    style: 'flex:1;min-width:260px;background:var(--bg-3);color:var(--ink);border:1px solid var(--line);border-radius:10px;padding:10px 13px;font-family:var(--mono)',
  });
  const saveKeyBtn = el('button', { class: 'btn btn-primary' }, '保存 Key');
  const testBtn = el('button', { class: 'btn btn-ghost' }, '测试连接');
  const testResult = el('div', { class: 'speech-note', style: 'margin-top:10px' });

  const refreshKeyStatus = async () => {
    try {
      const r = await fetch('/api/speech/config');
      const { config } = await r.json();
      keyStatus.textContent = config.configured
        ? `✅ 已配置${config.fromEnv ? '（来自环境变量）' : ''} ${config.masked}`
        : '⚠️ 未配置 API Key';
    } catch {
      keyStatus.textContent = '⚠️ 无法读取服务端配置';
    }
  };
  refreshKeyStatus();

  saveKeyBtn.addEventListener('click', async () => {
    const key = keyInput.value.trim();
    if (!key) { toast('请先粘贴 API Key', 'warn'); return; }
    saveKeyBtn.disabled = true;
    saveKeyBtn.textContent = '保存中…';
    try {
      const r = await fetch('/api/speech/config', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ apiKey: key }),
      });
      const { config } = await r.json();
      keyStatus.textContent = `✅ 已保存 ${config.masked}`;
      keyInput.value = '';
      toast('API Key 已保存到服务器', 'ok');
      await refreshKeyStatus();
    } catch {
      toast('保存失败，请检查服务器', 'warn');
    }
    saveKeyBtn.disabled = false;
    saveKeyBtn.textContent = '保存 Key';
  });

  testBtn.addEventListener('click', async () => {
    testBtn.disabled = true;
    testResult.textContent = '正在用「こんにちは」测试 StepFun TTS…';
    try {
      const r = await fetch('/api/speech/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ lang: 'ja-JP' }),
      });
      const data = await r.json();
      testResult.textContent = data.ok
        ? `✅ ${data.message}（引擎：${data.engine}）`
        : `❌ ${data.message}`;
      if (data.ok) toast('StepFun 连接成功', 'ok');
    } catch {
      testResult.textContent = '❌ 请求失败，请检查服务器';
    }
    testBtn.disabled = false;
  });

  engineCard.append(
    el('div', { class: 'setting-row', style: 'flex-wrap:wrap' },
      keyStatus,
    ),
    el('div', { class: 'setting-row', style: 'flex-wrap:wrap' },
      keyInput, saveKeyBtn, testBtn,
    ),
    testResult,
    el('div', { class: 'speech-note', style: 'margin-top:6px' },
      'Key 仅保存在服务器 data/stepfun.json（权限 600），界面只显示掩码；也可用环境变量 STEPFUN_API_KEY 提供（优先级更高）。'),
  );

  // 高级：模型覆写
  const modelInput = (label, value, key) => {
    const input = el('input', { type: 'text', value, style: 'min-width:200px;background:var(--bg-3);color:var(--ink);border:1px solid var(--line);border-radius:10px;padding:9px 13px;font-family:var(--mono)' });
    const btn = el('button', { class: 'mini-btn' }, '保存');
    btn.addEventListener('click', async () => {
      const v = input.value.trim();
      if (!v) { toast('不能为空', 'warn'); return; }
      await fetch('/api/speech/config', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ [key]: v }),
      });
      toast(`${label} 已更新为 ${v}`, 'ok');
    });
    return el('div', { class: 'setting-row' }, el('label', {}, label), input, btn);
  };
  const m = stepfun?.models || {};
  engineCard.append(
    el('details', { style: 'margin-top:10px' },
      el('summary', { style: 'cursor:pointer;color:var(--muted);font-size:13px;padding:6px 0' }, '高级：模型与音色覆写'),
      modelInput('TTS 模型', m.tts || 'stepaudio-3-tts', 'ttsModel'),
      modelInput('TTS 音色 ID', m.voice || 'linjiajiejie', 'ttsVoice'),
      modelInput('ASR 模型', m.asr || 'stepaudio-2.5-asr', 'asrModel'),
    ),
  );
  page.append(engineCard);

  /* ---- 真实语料库 ---- */
  const libCard = el('div', { class: 'settings-card' }, el('h3', {}, '📺 真实语料库 · TranscriptAPI'));
  const libStatus = el('span', { style: 'color:var(--muted);font-size:13px' }, '读取中…');
  const libInput = el('input', {
    type: 'password', placeholder: '粘贴 transcriptapi.com 的 API Key',
    autocomplete: 'off', spellcheck: 'false',
    style: 'flex:1;min-width:260px;background:var(--bg-3);color:var(--ink);border:1px solid var(--line);border-radius:10px;padding:10px 13px;font-family:var(--mono)',
  });
  const libSave = el('button', { class: 'btn btn-primary' }, '保存 Key');
  const libTest = el('button', { class: 'btn btn-ghost' }, '测试连接');
  const libResult = el('div', { class: 'speech-note', style: 'margin-top:10px' });

  const refreshLibStatus = async () => {
    try {
      const r = await fetch('/api/speech/config');
      const { config } = await r.json();
      libStatus.textContent = config.transcript?.configured
        ? `✅ 已配置${config.transcript.fromEnv ? '（来自环境变量）' : ''} ${config.transcript.masked}`
        : '⚠️ 未配置（真实语料库不可用）';
    } catch {
      libStatus.textContent = '⚠️ 无法读取服务端配置';
    }
  };
  refreshLibStatus();

  libSave.addEventListener('click', async () => {
    const key = libInput.value.trim();
    if (!key) { toast('请先粘贴 TranscriptAPI Key', 'warn'); return; }
    libSave.disabled = true;
    libSave.textContent = '保存中…';
    try {
      await fetch('/api/speech/config', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ transcriptApiKey: key }),
      });
      libInput.value = '';
      toast('TranscriptAPI Key 已保存', 'ok');
      await refreshLibStatus();
    } catch {
      toast('保存失败，请检查服务器', 'warn');
    }
    libSave.disabled = false;
    libSave.textContent = '保存 Key';
  });

  libTest.addEventListener('click', async () => {
    libTest.disabled = true;
    libResult.textContent = '正在用「こんにちは」测试搜索…';
    try {
      const { postLibraryTest } = await import('../api.js');
      const data = await postLibraryTest();
      libResult.textContent = data.ok ? `✅ ${data.message}` : `❌ ${data.message}`;
      if (data.ok) toast('TranscriptAPI 连接成功', 'ok');
    } catch {
      libResult.textContent = '❌ 请求失败，请检查服务器';
    }
    libTest.disabled = false;
  });

  libCard.append(
    el('div', { class: 'setting-row', style: 'flex-wrap:wrap' }, libStatus),
    el('div', { class: 'setting-row', style: 'flex-wrap:wrap' }, libInput, libSave, libTest),
    libResult,
    el('div', { class: 'speech-note', style: 'margin-top:6px' },
      '用于「真实语料库」：搜索 YouTube 母语者视频并获取官方字幕。Key 保存在服务器 data/stepfun.json，界面只显示掩码；也可用环境变量 TRANSCRIPT_API_KEY。字幕结果带磁盘缓存，重复观看不重复计费。'),
  );
  page.append(libCard);

  /* ---- 发音 ---- */
  const voiceCard = el('div', { class: 'settings-card' }, el('h3', {}, '🔊 发音'));
  refreshVoices();
  const voices = listVoices();
  const select = el('select');
  select.append(el('option', { value: '' }, '自动选择（按课程语言）'));
  for (const v of voices) {
    if (!v.lang) continue;
    const opt = el('option', { value: v.voiceURI }, `${v.name} (${v.lang})`);
    if (v.voiceURI === state.settings.voiceURI) opt.selected = true;
    select.append(opt);
  }
  select.addEventListener('change', () => updateSettings({ voiceURI: select.value || null }));

  const rate = el('input', { type: 'number', min: '0.5', max: '2', step: '0.1', value: String(state.settings.speechRate || 1) });
  rate.addEventListener('change', () => {
    const v = Number(rate.value);
    if (v >= 0.5 && v <= 2) updateSettings({ speechRate: v });
    else toast('语速需在 0.5 - 2 之间', 'warn');
  });

  voiceCard.append(
    el('div', { class: 'setting-row' }, el('label', {}, '系统发音音色', select)),
    el('div', { class: 'setting-row' }, el('label', {}, '语速', rate)),
  );
  page.append(voiceCard);

  /* ---- 分语种音色（StepFun 音色复刻接入） ---- */
  const voiceIds = state.settings.ttsVoices || {};
  const voiceRows = [
    { key: 'ja', label: '🇯🇵 日语音色 ID', sample: 'こんにちは、日本語の勉強を始めましょう。' },
    { key: 'de', label: '🇩🇪 德语音色 ID', sample: 'Hallo, ich lerne Deutsch.' },
  ].map((row) => {
    const input = el('input', {
      type: 'text', value: voiceIds[row.key] || '', placeholder: '留空 = 使用默认音色',
      style: 'flex:1;min-width:220px;background:var(--bg-3);color:var(--ink);border:1px solid var(--line);border-radius:10px;padding:9px 13px;font-family:var(--mono)',
    });
    const note = el('div', { class: 'speech-note', style: 'margin-top:6px;text-align:left' });
    const save = el('button', { class: 'mini-btn' }, '保存');
    save.addEventListener('click', async () => {
      const patch = { ttsVoices: { ...(getState().settings.ttsVoices || {}), [row.key]: input.value.trim() } };
      await updateSettings(patch);
      toast(`${row.label} 已保存`, 'ok');
    });
    const test = el('button', { class: 'mini-btn' }, '试听');
    test.addEventListener('click', async () => {
      note.textContent = '正在合成…';
      try {
        const { speak } = await import('../speech.js');
        const r = await speak(row.sample, {
          lang: row.key === 'de' ? 'de-DE' : 'ja-JP',
          speed: 1,
          voice: input.value.trim() || null,
        });
        // 如实呈现三种结局：StepFun 成功 / 降级浏览器成功 / 两条链路都不可用
        if (r.ok && r.engine === 'stepfun') note.textContent = '✓ StepFun 合成成功';
        else if (r.ok) note.textContent = '⚠️ StepFun 不可用，已用浏览器语音播放';
        else note.textContent = '✗ 当前环境无法播放发音（检查 StepFun Key 与浏览器语音是否可用）';      } catch (err) {
        note.textContent = `试听失败：${err.message}`;
      }
    });
    return el('div', { class: 'setting-row', style: 'flex-wrap:wrap' },
      el('label', {}, row.label,
        el('small', {}, '可填入 StepFun 音色复刻得到的音色 ID，为该语种定制母语者音色')),
      input, save, test, note);
  });
  voiceCard.append(
    el('div', { class: 'speech-note', style: 'margin:6px 0 10px;text-align:left' },
      '音色复刻：在阶跃星辰平台用约 3 秒参考音频复刻出音色后，把音色 ID 填到这里即可全程使用；课程、复习、故事、视频跟读都会按语种自动选用。'),
    ...voiceRows,
  );
  page.append(voiceCard);
  /* ---- 难度梯度 ---- */
  const { difficultyOptions } = await import('../../../shared/difficulty.js');
  const diffCard = el('div', { class: 'settings-card' }, el('h3', {}, '🎚 难度梯度'));
  const diffDesc = el('p', { style: 'color:var(--muted);font-size:13px;margin-bottom:12px' },
    '同一份课程内容，按难度切换音频语速与辅助标识（振假名 / 德语名词性别色标）。');
  const diffBtns = difficultyOptions().map((d) => {
    const active = (state.settings.difficulty || 'easy') === d.key;
    const btn = el('button', {
      class: `mini-btn${active ? ' picked' : ''}`,
      style: 'padding:10px 16px;font-size:14px',
      title: d.desc,
    }, `${d.label} · ${d.speed}×`);
    btn.addEventListener('click', async () => {
      diffBtns.forEach((b, i) => b.classList.toggle('picked', difficultyOptions()[i].key === d.key));
      await updateSettings({ difficulty: d.key });
      rate.value = String(d.speed);
      toast(`已切换到「${d.label}」难度：${d.desc}`, 'ok');
    });
    return btn;
  });
  diffCard.append(diffDesc, el('div', { style: 'display:flex;gap:10px;flex-wrap:wrap' }, ...diffBtns));
  page.append(diffCard);

  /* ---- 音频离线包（Audio Companion） ---- */
  const audioCard = el('div', { class: 'settings-card' }, el('h3', {}, '📥 音频离线包'));
  const audioStatus = el('div', { class: 'speech-note', style: 'margin:10px 0' });
  // 只给 StepFun TTS 支持的语种提供下载；不支持的（如德语 MVP 走浏览器语音）
  // 明确说明，避免用户点下去跑几百次注定 501 的请求。
  const ttsSupport = status?.stepfun?.tts || {};
  const packCourses = (state.courses || []).filter((c) => ttsSupport[c.id] !== false);
  const noPackCourses = (state.courses || []).filter((c) => ttsSupport[c.id] === false);
  const packBtns = packCourses.map((course) => {
    const btn = el('button', { class: 'btn btn-ghost' }, `${course.flag} 下载${course.name}发音包`);
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      const original = btn.textContent;
      try {
        const { downloadCourseAudio, swReady } = await import('../audio-pack.js');
        if (!(await swReady())) {
          audioStatus.textContent = '首次使用请先刷新一次页面（激活离线缓存），再点击下载。';
          btn.disabled = false;
          return;
        }
        audioStatus.textContent = '开始合成并缓存发音…';
        const result = await downloadCourseAudio(course.id, {
          onProgress: ({ done, total }) => {
            audioStatus.textContent = `正在缓存 ${done} / ${total}…`;
          },
        });
        audioStatus.textContent = `完成：${result.ok} 条已缓存，${result.failed} 条失败（网络中断时重试可续传）。`;
        if (result.ok) toast(`${course.name}发音包已可离线播放`, 'ok');
      } catch (err) {
        audioStatus.textContent = `下载失败：${err.message}`;
      } finally {
        btn.disabled = false;
        btn.textContent = original;
      }
    });
    return btn;
  });
  audioCard.append(
    el('p', { style: 'color:var(--muted);font-size:13px;margin-bottom:12px' },
      '把整门课程的发音预合成并写入离线缓存：飞行模式或地铁里也能复习、跟读。需要 StepFun Key。'),
    el('div', { style: 'display:flex;gap:10px;flex-wrap:wrap' }, ...packBtns),
    noPackCourses.length
      ? el('div', { class: 'speech-note', style: 'margin-bottom:8px;text-align:left' },
          `${noPackCourses.map((c) => `${c.flag} ${c.name}`).join('、')}：StepFun TTS 暂不支持，发音走浏览器语音（无需下载，联网即可播放）。`)
      : null,
    audioStatus,
  );
  page.append(audioCard);

  /* ---- 多设备同步（导出 / 导入进度） ---- */
  const syncCard = el('div', { class: 'settings-card' }, el('h3', {}, '🔄 多设备同步'));
  const syncStatus = el('div', { class: 'speech-note', style: 'margin:10px 0;min-height:20px' });
  const fileInput = el('input', {
    type: 'file', accept: 'application/json,.json', style: 'display:none',
  });
  const importBtn = el('button', { class: 'btn btn-ghost' }, '⬆ 导入进度…');
  const exportBtn = el('a', { class: 'btn btn-primary', href: '/api/progress/export', download: 'immerso-progress.json' }, '⬇ 导出进度');

  importBtn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    syncStatus.textContent = `正在读取 ${file.name}…`;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      const snapshot = data?.progress || data;
      const s = snapshot || {};
      const lessons = Object.keys(s.lessons || {}).length;
      const review = Object.keys(s.review || {}).length;
      if (!lessons && !review && !(s.phrases || []).length) {
        syncStatus.textContent = '这个文件里没有可识别的进度。';
        return;
      }
      // 两步确认：先预览，再选择策略
      clear(syncStatus);
      syncStatus.append(
        el('div', {}, `将导入：${lessons} 条课程记录 · ${review} 个复习词条 · ${(s.phrases || []).length} 条生词簿 · ${s.stats?.xp || 0} XP`),
        el('div', { style: 'display:flex;gap:8px;margin-top:8px;flex-wrap:wrap' },
          el('button', { class: 'btn btn-primary', onclick: () => applyImport(data, 'merge') }, '合并导入（保留双方进度）'),
          el('button', { class: 'btn btn-ghost', onclick: () => applyImport(data, 'replace') }, '整体替换'),
          el('button', { class: 'btn btn-ghost', onclick: () => { syncStatus.textContent = '已取消导入。'; } }, '取消'),
        ),
      );
    } catch (err) {
      syncStatus.textContent = `读取失败：${err.message}`;
    }
    fileInput.value = '';
  });

  const applyImport = async (data, strategy) => {
    syncStatus.textContent = '正在导入…';
    try {
      const res = await fetch('/api/progress/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...data, strategy }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        syncStatus.textContent = `导入失败：${body.error || res.status}${body.details ? `（${body.details.join('；')}）` : ''}`;
        return;
      }
      const { setProgress } = await import('../store.js');
      if (body.progress) setProgress(body.progress);
      const imp = body.imported || {};
      syncStatus.textContent = `✓ 已按「${strategy === 'replace' ? '整体替换' : '合并'}」导入：${imp.lessons || 0} 条课程记录 · ${imp.reviewItems || 0} 个复习词条 · ${imp.phrases || 0} 条生词簿。`;
      toast('进度已同步', 'ok');
    } catch (err) {
      syncStatus.textContent = `导入失败：${err.message}`;
    }
  };

  syncCard.append(
    el('p', { style: 'color:var(--muted);font-size:13px;margin-bottom:12px' },
      '没有账户体系也能多设备同步：在一台设备「导出进度」，在另一台设备「导入进度」。合并导入会保留双方已学内容（课程取更高分、复习取更先进盒位、生词簿取并集），整体替换则以文件为准。难度/辅助标识/语速等学习偏好随文件同步，只有本机的发音音色选择会保留（换设备后音色可能不存在）。'),
    el('div', { style: 'display:flex;gap:10px;flex-wrap:wrap' }, exportBtn, importBtn, fileInput),
    syncStatus,
  );
  page.append(syncCard);

  /* ---- 数据交换层 ---- */
  const dataCard = el('div', { class: 'settings-card' }, el('h3', {}, '🗄 数据交换层 · JSONL'));
  dataCard.append(
    el('p', { style: 'color:var(--muted);font-size:13px;margin-bottom:12px' },
      '把课程资产（词条/短语/句子 + 振假名/性别元数据）导出为标准化 JSONL 快照，字段与设计文档的 text_items 表对齐，便于脚本批量处理与版本追踪。'),
    el('div', { style: 'display:flex;gap:10px;flex-wrap:wrap' },
      el('a', { class: 'btn btn-ghost', href: '/api/export.jsonl', download: 'immerso-text-items.jsonl' }, '⬇ 导出 text_items.jsonl'),
      el('a', { class: 'btn btn-ghost', href: '/data/courses.json', download: 'courses.json' }, '⬇ 导出 courses.json'),
    ),
  );
  page.append(dataCard);

  /* ---- 学习目标 ---- */
  const goalCard = el('div', { class: 'settings-card' }, el('h3', {}, '🎯 学习目标'));
  const s = stats();
  const goal = el('input', { type: 'number', min: '1', max: '20', step: '1', value: String(s.dailyGoal || 1) });
  goal.addEventListener('change', () => {
    const v = Math.round(Number(goal.value));
    if (v >= 1 && v <= 20) { updateSettings({ dailyGoal: v }); toast('每日目标已更新', 'ok'); }
  });
  goalCard.append(
    el('div', { class: 'setting-row' }, el('label', {}, '每日课程数', goal)),
    el('div', { class: 'setting-row' }, el('label', {}, '当前连续学习', el('span', {}, `${s.streak || 0} 天 🔥`))),
    el('div', { class: 'setting-row' }, el('label', {}, '累计经验值', el('span', {}, `${s.xp || 0} XP`))),
  );
  page.append(goalCard);

  /* ---- 教学法说明 ---- */
  page.append(el('div', { class: 'settings-card' },
    el('h3', {}, '🧭 关于沉浸式教学法'),
    el('p', { style: 'color:var(--ink-soft);font-size:14.5px;line-height:1.8' },
      '沉浸语复刻 Rosetta Stone 的 Dynamic Immersion 教学法：全程不出现母语翻译，通过图像、声音和动作建立词汇与意义的直接关联；所有句子都由先前学过的词汇组合而成，循序渐进。开口跟读是本方法的核心环节——发音反馈由 StepFun 阶跃星辰语音模型与浏览器语音识别共同提供。'),
  ));

  return page;
}
