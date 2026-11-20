// 真实语料库：TranscriptAPI（YouTube 官方字幕）驱动的沉浸输入。
import { getState, setProgress } from '../store.js';
import { fetchLibrarySearch, fetchTranscript, postPhrase, fetchLibraryPlan, postVideoSession, fetchChannel, fetchChannelLatest } from '../api.js';
import { el, clear, sceneNode, speakerButton, toast, loadingBox } from '../components.js';
import { speak, ttsVoiceFor } from '../speech.js';

const LANG_OPTIONS = [
  { value: 'ja', label: '🇯🇵 日语' },
  { value: 'de', label: '🇩🇪 德语' },
];

const SPEECH_LANG = { ja: 'ja-JP', de: 'de-DE' };

export async function renderLibrary() {
  const page = el('div', { class: 'page' },
    el('div', { style: 'margin-bottom:18px;display:flex;gap:10px;align-items:center' },
      el('a', { class: 'mini-btn', href: '#/' }, '← 返回首页'),
      el('span', { class: 'eyebrow', style: 'margin:0' }, 'AUTHENTIC LIBRARY'),
    ),
    el('h1', { class: 'page-title' }, '真实语料库'),
    el('p', { class: 'page-sub' }, '来自 YouTube 的母语者视频与官方字幕——全部由 TranscriptAPI 提供。点击句子即可跳转到视频对应位置，跟读、收藏。'),
  );

  // 搜索区
  const input = el('input', {
    type: 'text', placeholder: '搜索关键词，如：やさしい日本語 / easy german / 日本語ニュース',
    style: 'flex:1;min-width:240px;background:var(--bg-3);color:var(--ink);border:1px solid var(--line);border-radius:12px;padding:12px 16px;font-size:15px;font-family:var(--sans)',
  });
  const courseSel = el('select', { style: 'background:var(--bg-3);color:var(--ink);border:1px solid var(--line);border-radius:12px;padding:12px 14px;font-family:var(--sans)' });
  for (const o of LANG_OPTIONS) courseSel.append(el('option', { value: o.value }, o.label));
  courseSel.value = 'ja';

  const captionToggle = el('input', { type: 'checkbox', checked: true, style: 'width:18px;height:18px;accent-color:#4ade80;cursor:pointer' });

  const searchBtn = el('button', { class: 'btn btn-primary' }, '搜索');
  const status = el('div', { class: 'speech-note', style: 'margin-top:12px' });
  const results = el('div', { class: 'story-grid', style: 'margin-top:18px' });

  // 推荐词：直接点就能搜到大量可学素材
  const presets = el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;margin:12px 0 4px' });
  const presetWords = {
    ja: ['やさしい日本語', '日本語 JLPT N5', '日本語ニュース', '子供向け日本語'],
    de: ['Easy German', 'Deutsch lernen A1', 'Nachrichten langsam', 'Slow German'],
  };
  const renderPresets = () => {
    clear(presets);
    presets.append(el('span', { class: 'speech-note', style: 'align-self:center' }, '试试：'));
    for (const w of presetWords[courseSel.value] || presetWords.ja) {
      const chip = el('button', { class: 'tile', style: 'font-size:13px;padding:6px 12px' }, w);
      chip.addEventListener('click', () => { input.value = w; doSearch(); });
      presets.append(chip);
    }
  };
  renderPresets();
  courseSel.addEventListener('change', () => { renderPresets(); clear(results); status.textContent = ''; });

  const captionBadge = (v, courseId) => {
    if (v.hasTargetCaptions === true) {
      return v.targetCaptionsAsrOnly
        ? el('span', { style: 'color:var(--gold);font-size:12px' }, '⚠️ 仅自动字幕')
        : el('span', { style: 'color:var(--green);font-size:12px;font-weight:700' }, '✅ 人工字幕');
    }
    if (v.hasTargetCaptions === false) {
      return el('span', { style: 'color:var(--muted);font-size:12px' },
        v.captionLangs?.length ? `字幕：${v.captionLangs.slice(0, 3).join('/')}` : '无字幕');
    }
    return null;
  };

  const doSearch = async () => {
    const q = input.value.trim();
    if (!q) { toast('请输入搜索关键词', 'warn'); return; }
    searchBtn.disabled = true;
    status.textContent = '正在搜索 YouTube 并检查字幕语种…';
    clear(results);
    try {
      const data = await fetchLibrarySearch(q, courseSel.value, { captionsOnly: captionToggle.checked });
      try { sessionStorage.setItem('immerso-lib-course', courseSel.value); } catch { /* 隐私模式 */ }
      if (!data.videos?.length) {
        status.textContent = data.filtered && data.total > 0
          ? `找到 ${data.total} 个视频，但都没有${courseSel.value === 'de' ? '德语' : '日语'}字幕。可以取消勾选「只看有字幕」查看全部，或换个关键词（窄词容易搜到不相干的新闻）。`
          : '没有找到相关视频，换个关键词试试。';
        return;
      }
      status.textContent = data.filtered && data.total > 0
        ? `找到 ${data.total} 个视频，其中 ${data.withTarget} 个有${courseSel.value === 'de' ? '德语' : '日语'}字幕（已过滤）${data.cached ? ' · 缓存' : ''}：`
        : `找到 ${data.videos.length} 个视频（${data.withTarget ?? 0} 个有目标语字幕，已排前面）${data.cached ? ' · 缓存' : ''}，点击卡片查看字幕：`;
      for (const v of data.videos) {
        results.append(el('a', {
          class: 'story-card', href: `#/library/video/${v.videoId}`,
        },
          v.thumbnail ? el('img', {
            src: v.thumbnail, alt: '', loading: 'lazy',
            style: 'width:100%;border-radius:12px;aspect-ratio:16/9;object-fit:cover;background:var(--bg-3)',
          }) : el('div', { class: 'cover' }, '🎬'),
          el('h3', { style: 'font-size:17px;margin-top:12px' }, v.title || v.videoId),
          el('div', { style: 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:2px' },
            captionBadge(v, courseSel.value),
            el('small', { style: 'color:var(--muted)' }, [v.author, v.duration, v.views ? `${v.views} 次观看` : ''].filter(Boolean).join(' · ')),
          ),
        ));
      }
    } catch (err) {
      status.textContent = `搜索失败：${err.message}`;
      // 无论失败原因（未填 Key / 网络不通 / 上游错误），都给出去设置页的引导（BUG-08）
      status.append(el('br'), el('a', { href: '#/settings', style: 'color:var(--green)' },
        err.message.includes('TranscriptAPI Key') ? '去设置页填写 TranscriptAPI Key →' : '去设置页检查 TranscriptAPI Key 与网络 →'));
    } finally {
      searchBtn.disabled = false;
    }
  };

  searchBtn.addEventListener('click', doSearch);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') doSearch(); });

  // 频道追踪（设计文档 §2.4：channel/latest 免费追踪优质母语频道更新）
  const channelInput = el('input', {
    type: 'text', placeholder: '频道句柄，如 @EasyGerman（免费解析 + 拉取最新视频）',
    style: 'flex:1;min-width:240px;background:var(--bg-3);color:var(--ink);border:1px solid var(--line);border-radius:12px;padding:12px 16px;font-size:15px;font-family:var(--sans)',
  });
  const channelBtn = el('button', { class: 'btn btn-ghost' }, '追踪频道');
  const channelStatus = el('div', { class: 'speech-note', style: 'margin-top:8px' });

  const trackChannel = async () => {
    const handle = channelInput.value.trim();
    if (!handle) { toast('请输入频道句柄或 ID', 'warn'); return; }
    channelBtn.disabled = true;
    channelStatus.textContent = '正在解析频道…';
    clear(results);
    try {
      const ch = await fetchChannel(handle);
      channelStatus.textContent = `已解析频道 ${ch.channelId}，正在拉取最新视频…`;
      const latest = await fetchChannelLatest(ch.channelId, { limit: 12 });
      if (!latest.videos?.length) {
        channelStatus.textContent = '该频道暂无可列出的视频。';
        return;
      }
      channelStatus.textContent = `${ch.channel?.title || ch.channel?.name || handle} 最新 ${latest.videos.length} 个视频（免费接口）${latest.cached ? ' · 缓存' : ''}：`;
      for (const v of latest.videos) {
        results.append(el('a', {
          class: 'story-card', href: `#/library/video/${v.videoId}`,
        },
          v.thumbnail ? el('img', {
            src: v.thumbnail, alt: '', loading: 'lazy',
            style: 'width:100%;border-radius:12px;aspect-ratio:16/9;object-fit:cover;background:var(--bg-3)',
          }) : el('div', { class: 'cover' }, '🎬'),
          el('h3', { style: 'font-size:17px;margin-top:12px' }, v.title || v.videoId),
          el('small', { style: 'color:var(--muted)' }, [v.author, v.duration, v.publishedAt].filter(Boolean).join(' · ')),
        ));
      }
    } catch (err) {
      channelStatus.textContent = `频道追踪失败：${err.message}`;
      channelStatus.append(el('br'), el('a', { href: '#/settings', style: 'color:var(--green)' }, '去设置页检查 TranscriptAPI Key 与网络 →'));
    } finally {
      channelBtn.disabled = false;
    }
  };
  channelBtn.addEventListener('click', trackChannel);
  channelInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') trackChannel(); });

  page.append(
    presets,
    el('div', { style: 'display:flex;gap:10px;flex-wrap:wrap;align-items:center' },
      input, courseSel, searchBtn,
      el('label', { style: 'display:inline-flex;align-items:center;gap:7px;color:var(--ink-soft);font-size:13.5px;cursor:pointer;white-space:nowrap' },
        captionToggle, '只看有目标语字幕的视频'),
    ),
    el('div', { class: 'speech-note', style: 'margin-top:8px' },
      'YouTube 搜索是关键词匹配——太窄的词（如具体地名+事件）容易搜到不相干的热门视频。推荐用上面的推荐词，或「〇〇 ニュース」这类组合；字幕语种由免费的 info 接口逐一核实。'),
    status,
    results,
    el('div', { class: 'section-head', style: 'margin-top:34px' }, el('h2', {}, '追踪优质频道')),
      el('p', { class: 'page-sub', style: 'margin-bottom:12px' }, '输入频道句柄（@Handle）或频道 ID：先用免费的 resolve 接口解析，再用免费的 latest 接口拉取最新视频——持续跟进你喜欢的母语者频道。'),
      el('div', { style: 'display:flex;gap:10px;flex-wrap:wrap' }, channelInput, channelBtn),
      channelStatus,
  );
  return page;
}

export async function renderLibraryVideo(videoId) {
  const state = getState();
  const page = el('div', { class: 'page' },
    el('div', { style: 'margin-bottom:18px;display:flex;gap:10px;align-items:center' },
      el('a', { class: 'mini-btn', href: '#/library' }, '← 返回搜索'),
      el('span', { class: 'eyebrow', style: 'margin:0' }, videoId),
    ),
  );

  const body = el('div', {});
  page.append(body);
  body.append(loadingBox('正在加载字幕…'));

  let data;
  try {
    let savedCourse = 'ja';
    try { savedCourse = sessionStorage.getItem('immerso-lib-course') || 'ja'; } catch { /* 隐私模式 */ }
    data = await fetchTranscript(videoId, savedCourse);
  } catch (err) {
    clear(body);
    body.append(el('div', { class: 'empty' },
      el('div', { class: 'big' }, '😕'),
      el('b', {}, '字幕加载失败'),
      el('p', {}, String(err.message || err)),
      el('p', { style: 'margin-top:12px' },
        el('a', { class: 'btn btn-ghost', href: '#/settings' }, '检查 TranscriptAPI Key'),
      ),
    ));
    return page;
  }

  clear(body);
  const title = data.title || videoId;
  page.querySelector('.eyebrow').textContent = `${data.author ? data.author + ' · ' : ''}${videoId}`;
  page.append(el('h1', { class: 'page-title', style: 'font-size:26px' }, title));

  // 播放器 + 字幕
  const layout = el('div', { style: 'display:grid;grid-template-columns:minmax(0,5fr) minmax(0,4fr);gap:20px;align-items:start' },
    el('style', {}, '@media (max-width:900px){.lib-grid{grid-template-columns:1fr !important}}'),
  );
  layout.classList.add('lib-grid');

  const frame = el('iframe', {
    src: `https://www.youtube.com/embed/${videoId}?rel=0&modestbranding=1`,
    title: title,
    allow: 'accelerometer; autoplay; clipboard-write; encrypted-media; picture-in-picture',
    allowfullscreen: '',
    style: 'width:100%;aspect-ratio:16/9;border:none;border-radius:16px;background:#000;box-shadow:var(--shadow-lg)',
  });

  const seek = (seconds) => {
    const t = Math.max(0, Math.floor(Number(seconds) || 0));
    frame.src = `https://www.youtube.com/embed/${videoId}?rel=0&modestbranding=1&autoplay=1&start=${t}`;
  };

  /* ---- 理解度缺口 + 视频学习闭环 ---- */
  const study = el('div', { class: 'settings-card', style: 'margin-bottom:18px' });
  body.append(study);
  study.append(el('div', { class: 'speech-note' }, '正在分析理解度缺口…'));

  const courseSel = el('select', { style: 'background:var(--bg-3);color:var(--ink);border:1px solid var(--line);border-radius:10px;padding:8px 12px;font-family:var(--sans)' });
  for (const o of LANG_OPTIONS) courseSel.append(el('option', { value: o.value }, o.label));

  const renderStudy = async (courseId) => {
    clear(study);
    study.append(el('div', { class: 'speech-note' }, '正在分析理解度缺口…'));
    let plan;
    try {
      plan = await fetchLibraryPlan(videoId, courseId);
    } catch (err) {
      clear(study);
      study.append(el('div', { class: 'speech-note' },
        `理解度分析不可用：${err.message}`, ));
      return;
    }
    clear(study);
    const a = plan.analysis || {};
    // transcript 接口不返回标题，用 info 的标题补全页面头部
    if (plan.video?.title && (data.title || videoId) !== plan.video.title) {
      data.title = plan.video.title;
      page.querySelector('.page-title').textContent = plan.video.title;
      if (plan.video.author) {
        page.querySelector('.eyebrow').textContent = `${plan.video.author} · ${videoId}`;
      }
    }
    const words = a.keyWords || [];
    const covBefore = a.coverageBefore ?? 0;
    const covAfter = a.coverageAfter ?? covBefore;
    const speechLang = SPEECH_LANG[courseId] || 'ja-JP';

    const badge = (text, color) => el('span', {
      style: `background:${color}22;color:${color};border:1px solid ${color}55;border-radius:99px;padding:3px 12px;font-size:13px;font-weight:700`,
    }, text);

    study.append(
      el('div', { style: 'display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px' },
        el('h3', { style: 'font-family:var(--serif);font-size:19px;margin-right:auto' }, '📊 理解度缺口'),
        courseSel,
      ),
      plan.captionWarning
        ? el('div', { class: 'speech-note', style: 'color:var(--gold);margin-bottom:10px' }, `⚠️ ${plan.captionWarning}`)
        : null,
      el('div', { style: 'display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px' },
        badge(`当前理解度 ${covBefore}%`, '#fbbf24'),
        badge(`攻克后 ${covAfter}%`, '#4ade80'),
        badge(`关键生词 ${words.length}`, '#f472b6'),
      ),
      el('div', { class: 'speech-note', style: 'margin-bottom:12px' },
        '学习闭环：① 看第一遍理解大意 → ② 攻克下方生词（点击跳转原视频片段并发音，勾选“掌握”）→ ③ 看第二遍 → 完成学习，生词写入间隔复习队列。'),
    );

    const chips = el('div', { style: 'display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px' });
    const learned = new Set();
    for (const w of words) {
      const chip = el('button', { class: 'tile', title: `${w.count} 次出现 · 点击跳转原视频` }, `${w.surface} ×${w.count}`);
      chip.addEventListener('click', () => {
        const clip = w.clips?.[0];
        if (clip && typeof clip.start === 'number') seek(clip.start);
        speak(w.surface, { lang: speechLang, speed: state.settings.speechRate, voiceURI: state.settings.voiceURI, voice: ttsVoiceFor(speechLang, state.settings) });
      });
      const check = el('input', { type: 'checkbox', style: 'width:18px;height:18px;accent-color:#4ade80;cursor:pointer' });
      check.addEventListener('change', () => {
        if (check.checked) learned.add(w.key); else learned.delete(w.key);
        doneBtn.disabled = learned.size < words.length || !words.length;
        doneBtn.textContent = words.length
          ? `完成学习（${learned.size}/${words.length}）`
          : '完成学习';
      });
      const box = el('label', { style: 'display:inline-flex;align-items:center;gap:6px;background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:6px 10px;cursor:pointer' }, chip, check);
      chips.append(box);
    }
    if (!words.length) {
      chips.append(el('span', { class: 'speech-note' }, '这个视频里的词你都会了，直接看两遍即可。'));
    }
    study.append(chips);

    const doneBtn = el('button', { class: 'btn btn-primary', disabled: words.length > 0 }, words.length ? `完成学习（0/${words.length}）` : '完成学习');
    doneBtn.addEventListener('click', async () => {
      doneBtn.disabled = true;
      doneBtn.textContent = '提交中…';
      try {
        const { progress } = await postVideoSession({
          videoId,
          courseId,
          words: words.map((w) => ({ key: w.key, text: w.surface })),
          initialCoverage: covBefore,
          targetCoverage: covAfter,
          rewatchCompleted: true,
        });
        if (progress) setProgress(progress);
        toast(`学习完成：理解度 ${covBefore}% → ${covAfter}%，${words.length} 个生词已进入复习队列`, 'ok');
        clear(study);
        study.append(
          el('div', { style: 'display:flex;gap:10px;flex-wrap:wrap;align-items:center' },
            badge(`理解度 ${covBefore}% → ${covAfter}%`, '#4ade80'),
            el('span', { class: 'speech-note' }, `${words.length} 个生词已写入间隔复习队列`),
            el('a', { class: 'btn btn-ghost', href: '#/review' }, '去复习 →'),
          ),
        );
      } catch (err) {
        toast(`提交失败：${err.message}`, 'warn');
        doneBtn.disabled = false;
        doneBtn.textContent = '重试';
      }
    });
    study.append(doneBtn);
  };

  courseSel.value = data.lang === 'de' ? 'de' : 'ja';
  courseSel.addEventListener('change', () => {
    renderStudy(courseSel.value);
    // 同步「开始学习」入口的语种，避免德语学习者点进去落在日语分析页
    const cta = layout.querySelector('a.btn-primary');
    if (cta) cta.href = `#/library/learn/${videoId}/${courseSel.value}`;
  });
  renderStudy(courseSel.value);

  const list = el('div', { style: 'display:flex;flex-direction:column;gap:8px;max-height:70vh;overflow-y:auto;padding-right:4px' });
  const lineNodes = [];
  data.sentences.forEach((s, i) => {
    const lang = SPEECH_LANG[data.lang] || (data.lang === 'de' ? 'de-DE' : 'ja-JP');
    const speakBtn = speakerButton(s.text, lang, { settings: state.settings, label: '▶' });
    const saveBtn = el('button', { class: 'mini-btn', title: '收藏到生词簿' }, '＋');
    saveBtn.addEventListener('click', async () => {
      const p = await postPhrase('add', {
        courseId: data.lang === 'de' ? 'de' : 'ja',
        text: s.text,
        scene: '🎬',
        lang,
      });
      if (p) { setProgress(p); toast('已加入生词簿', 'ok'); }
      saveBtn.textContent = '✓';
      saveBtn.disabled = true;
    });

    const line = el('div', {
      class: 'story-line', style: 'cursor:pointer;padding:12px 14px;margin-bottom:0',
    },
      el('div', { style: 'flex:1' },
        el('div', { class: 'text', style: 'font-size:17px' }, s.text),
        s.start !== null ? el('small', { style: 'color:var(--muted);font-family:var(--mono)' }, fmtTime(s.start)) : null,
      ),
      speakBtn,
      saveBtn,
    );
    line.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      lineNodes.forEach((n) => n.classList.remove('speaking'));
      line.classList.add('speaking');
      if (s.start !== null) seek(s.start);
    });
    lineNodes.push(line);
    list.append(line);
  });

  layout.append(
    el('div', {}, frame,
      el('div', { class: 'speech-note', style: 'margin-top:10px' },
        `共 ${data.sentences.length} 句字幕${data.cached ? '（缓存）' : ''}。点击右侧句子可跳转到视频对应时刻并高亮。`),
      el('div', { style: 'margin-top:12px' },
        el('a', {
          class: 'btn btn-primary', href: `#/library/learn/${videoId}/${courseSel.value}`,
        }, '🧭 开始「预习 → 回看」学习'),
        el('span', { class: 'speech-note', style: 'margin-left:10px' }, '理解度缺口分析 + 四步预习微课 + 二刷验收'),
      ),
    ),
    list,
  );
  body.append(layout);
  return page;
}
function fmtTime(sec) {
  const s = Math.floor(sec);
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
