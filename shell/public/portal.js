'use strict';

const byId = (id) => document.getElementById(id);
const languages = { ja: '日语', de: '德语', zh: '粤语', japanese: '日语', german: '德语', cantonese: '粤语' };
const sources = { reader: '阅读闪卡', course: '课程词汇', 'course-video': '视频词汇' };
const viewNames = { today: '学习首页', review: '今日复习', corpus: '语料发现', status: '平台状态' };
window.langRockTheme?.applyTheme();

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text != null) element.textContent = text;
  if (className) element.className = className;
  return element;
}

async function request(path, options) {
  const response = await fetch(path, options);
  const data = await response.json().catch(() => null);
  if (!response.ok || data == null) {
    const message = data?.error?.message || (typeof data?.error === 'string' && data.error);
    throw new Error(message || ('服务器响应异常（HTTP ' + response.status + '）'));
  }
  return data;
}

function statusMessage(element, text, state = '') {
  element.textContent = text;
  element.dataset.state = state;
}

function localLink(path) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) return null;
  const url = new URL(path, location.origin);
  return url.origin === location.origin ? url.href : null;
}

function statistic(label, value, unit) {
  const item = node('span', null, 'stat');
  item.append(label, ' ', node('strong', value ?? '—'), unit);
  return item;
}

async function loadDashboard() {
  const button = byId('d-go');
  button.disabled = true;
  const course = byId('course-stats');
  const reader = byId('reader-stats');
  course.textContent = reader.textContent = '正在读取…';
  try {
    const data = await request('/api/v1/dashboard');
    if (data.course?.ok) {
      course.replaceChildren(statistic('连续学习', data.course.streak, '天'), statistic('已完成', data.course.lessonsCompleted, '课'), statistic('待复习', data.course.dueCount, '项'));
    } else {
      course.textContent = '暂时无法读取课程进度。';
    }
    const signIn = byId('portal-sign-in');
    if (data.reader?.loggedIn) {
      signIn.textContent = '继续互动课程';
      signIn.href = '/course/';
    } else {
      const local = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
      signIn.textContent = local ? '微信扫一扫 · 本地账号' : '登录账号';
      signIn.href = local ? '/reader/login?scan=local' : '/reader/login';
    }
    const entry = byId('reader-entry');
    entry.replaceChildren(data.reader?.loggedIn ? '打开阅读' : '登录阅读', node('i', null, 'arrow'));
    if (!data.reader?.loggedIn) {
      reader.textContent = '登录后查看待复习词数。';
      return;
    }
    const due = Object.entries(data.reader.dueCount || {});
    reader.replaceChildren();
    if (data.reader.user?.username) reader.append(node('span', data.reader.user.username));
    for (const [code, value] of due) {
      reader.append(statistic((languages[code] || code) + '待复习', value?.count ?? value?.total, '词'));
    }
    if (!due.length) reader.append('暂无复习数据。');
  } catch (err) {
    course.textContent = '学习记录加载失败，请刷新。';
    reader.textContent = err.message;
  } finally {
    button.disabled = false;
  }
}

byId('v-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const video = byId('v-input').value.trim();
  const button = byId('v-go');
  if (button.disabled) return;
  const out = byId('v-out');
  if (!video) {
    statusMessage(out, '请输入 YouTube 链接或视频 ID。', 'error');
    byId('v-input').focus();
    return;
  }
  const courseId = byId('v-lang').value;
  button.disabled = true;
  byId('v-input').readOnly = true;
  byId('v-lang').disabled = true;
  statusMessage(out, '正在获取字幕并创建阅读课…');
  try {
    const data = await request('/api/v1/import/youtube', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ video, courseId, mode: 'text' }),
    });
    statusMessage(out, '已创建《' + data.lesson.title + '》，' + (languages[data.lesson.language] || data.lesson.language) + '，共 ' + data.source.sentences + ' 句。', 'ok');
    const url = localLink(data.lesson.url);
    if (url) {
      const link = node('a', '打开阅读课');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener';
      out.append(link);
    }
  } catch (err) {
    statusMessage(out, '导入失败：' + err.message, 'error');
  } finally {
    button.disabled = false;
    byId('v-input').readOnly = false;
    byId('v-lang').disabled = false;
  }
});

let reviewRequest = 0;
async function loadReview() {
  const run = ++reviewRequest;
  const list = byId('r-out');
  const summary = byId('r-summary');
  const lang = byId('r-lang').value;
  byId('r-go').disabled = true;
  statusMessage(summary, '正在读取' + languages[lang] + '复习项…');
  list.replaceChildren();
  try {
    const data = await request('/api/v1/review/today?' + new URLSearchParams({ courseId: lang }));
    if (run !== reviewRequest) return;
    const counts = Object.entries(data.bySource || {}).map(([name, count]) => (sources[name] || name) + ' ' + count);
    const missing = Object.entries(data.sources || {}).filter(([, status]) => status !== 'ok')
      .map(([name]) => sources[name] || name);
    if (data.complete === false) {
      statusMessage(summary, missing.join('、') + '暂时无法读取；已读取的来源有 ' + data.total + ' 项到期。', 'error');
    } else {
      statusMessage(summary, data.items?.length ? '共 ' + data.total + ' 项' + (counts.length ? '（' + counts.join('，') + '）' : '') : '今天没有到期的' + languages[lang] + '复习项。');
    }
    for (const item of data.items || []) {
      const href = localLink(item.url);
      const row = node(href ? 'a' : 'div', null, 'review-item');
      if (href) { row.href = href; row.target = '_blank'; row.rel = 'noopener'; }
      row.append(node('strong', item.text || item.id), node('small', [sources[item.source] || item.source, item.scene].filter(Boolean).join(' · ')));
      list.append(row);
    }
  } catch (err) {
    if (run === reviewRequest) statusMessage(summary, '复习列表读取失败：' + err.message, 'error');
  } finally {
    if (run === reviewRequest) byId('r-go').disabled = false;
  }
}

function showImport(videoId, courseId) {
  if (byId('v-go').disabled) {
    location.hash = '/';
    requestAnimationFrame(() => byId('import-panel').scrollIntoView({ block: 'center' }));
    return;
  }
  byId('v-input').value = videoId;
  byId('v-lang').value = courseId;
  statusMessage(byId('v-out'), '');
  location.hash = '/';
  requestAnimationFrame(() => byId('v-input').focus());
}

function videoCard(video, courseId) {
  const card = node('article', null, 'video');
  const link = node('a');
  link.href = 'https://www.youtube.com/watch?' + new URLSearchParams({ v: video.videoId });
  link.target = '_blank';
  link.rel = 'noopener';
  if (typeof video.thumbnail === 'string' && /^https?:\/\//i.test(video.thumbnail)) {
    const image = node('img');
    image.alt = '';
    image.loading = 'lazy';
    image.addEventListener('error', () => image.remove(), { once: true });
    image.src = video.thumbnail;
    link.append(image);
  }
  link.append(node('h3', video.title || video.videoId));
  if (video.author) link.append(node('p', video.author));
  const prepare = node('button', '导入字幕', 'text-button');
  prepare.type = 'button';
  prepare.addEventListener('click', () => showImport(video.videoId, courseId));
  card.append(link, prepare);
  return card;
}

let searchRequest = 0;
async function searchVideos() {
  const run = ++searchRequest;
  const q = byId('s-input').value.trim();
  const courseId = byId('s-lang').value;
  const out = byId('s-out');
  const summary = byId('s-summary');
  out.replaceChildren();
  if (!q) {
    byId('s-go').disabled = false;
    statusMessage(summary, '请输入要搜索的主题。', 'error');
    byId('s-input').focus();
    return;
  }
  statusMessage(summary, '正在搜索' + languages[courseId] + '字幕视频…');
  byId('s-go').disabled = true;
  try {
    const data = await request('/api/v1/search?' + new URLSearchParams({ q, courseId }));
    if (run !== searchRequest) return;
    const videos = data.videos || [];
    statusMessage(summary, videos.length ? '「' + q + '」找到 ' + videos.length + ' 个视频。' : '没有找到视频，试试别的关键词或字幕语言。');
    for (const video of videos) out.append(videoCard(video, courseId));
  } catch (err) {
    if (run === searchRequest) statusMessage(summary, '搜索失败：' + err.message, 'error');
  } finally {
    if (run === searchRequest) byId('s-go').disabled = false;
  }
}

function service(name, health, detail) {
  const card = node('div', null, 'service');
  card.append(node('h3', name), node('span', health?.ok ? '正常' : '异常', 'pill' + (health?.ok ? '' : ' bad')));
  if (detail) card.append(node('small', detail));
  return card;
}

async function loadStatus() {
  const button = byId('st-go');
  if (button.disabled) return;
  button.disabled = true;
  const modules = byId('st-modules');
  modules.textContent = '正在检查模块…';
  byId('st-detail').textContent = '';
  try {
    const data = await request('/api/v1/status');
    modules.replaceChildren(
      service('互动课程', data.course, data.course?.mount),
      service('阅读沉浸', data.reader, data.reader?.mount),
      service('统一网关', data.shell, data.shell ? '端口 ' + data.shell.port + ' · ' + data.shell.mode : ''),
    );
    byId('st-detail').textContent = JSON.stringify({ reader: { mount: data.reader?.mount, dist: data.reader?.dist ?? null }, course: { mount: data.course?.mount }, links: data.links }, null, 2);
  } catch (err) {
    const error = node('p', '无法读取网关状态：' + err.message, 'notice');
    error.dataset.state = 'error';
    modules.replaceChildren(error);
  } finally { button.disabled = false; }
}

function route() {
  const name = location.hash.replace(/^#\/?/, '');
  const current = Object.hasOwn(viewNames, name) ? name : 'today';
  for (const [id, title] of Object.entries(viewNames)) {
    byId('view-' + id).hidden = current !== id;
    const link = document.querySelector('[data-view="' + id + '"]');
    if (current === id) {
      link.setAttribute('aria-current', 'page');
      document.title = title + ' · langRock';
    } else link.removeAttribute('aria-current');
  }
  if (current === 'review') loadReview();
  if (current === 'status') loadStatus();
  window.scrollTo(0,0);
}

byId('d-go').addEventListener('click', loadDashboard);
byId('r-go').addEventListener('click', loadReview);
byId('r-lang').addEventListener('change', loadReview);
byId('st-go').addEventListener('click', loadStatus);
byId('s-form').addEventListener('submit', (event) => { event.preventDefault(); searchVideos(); });
byId('s-lang').addEventListener('change', () => { if (byId('s-input').value.trim()) searchVideos(); });
document.querySelector('.skip').addEventListener('click', (event) => { event.preventDefault(); byId('main').focus(); });
window.addEventListener('hashchange', route);
loadDashboard();
route();
