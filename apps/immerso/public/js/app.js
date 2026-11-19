// 应用入口：哈希路由 + 视图注册。
import { initState, getState, setDueCount } from './store.js';
import { fetchCourses, fetchDueItems } from './api.js';
import { clear, toast } from './components.js';
import { stopSpeaking } from './speech.js';
import { renderDashboard } from './views/dashboard.js';
import { renderCourseMap } from './views/course.js';
import { renderLesson } from './views/lesson.js';
import { renderReview } from './views/review.js';
import { renderPhrasebook } from './views/phrasebook.js';
import { renderStories, renderStoryReader } from './views/stories.js';
import { renderLibrary, renderLibraryVideo } from './views/library.js';
import { renderVideoLearn } from './views/video.js';
import { renderRolePlay } from './views/roleplay.js';
import { renderVocabBank } from './views/vocab.js';
import { renderSettings } from './views/settings.js';

const routes = [
  { pattern: /^#?\/?$/, view: () => renderDashboard() },
  { pattern: /^#\/course\/([\w-]+)$/, view: (m) => renderCourseMap(m[1]) },
  { pattern: /^#\/lesson\/([\w-]+)\/([\w-]+)$/, view: (m) => renderLesson(m[1], m[2]) },
  { pattern: /^#\/review$/, view: () => renderReview(null) },
  { pattern: /^#\/review\/([\w-]+)$/, view: (m) => renderReview(m[1]) },
  { pattern: /^#\/phrasebook$/, view: () => renderPhrasebook() },
  { pattern: /^#\/stories$/, view: () => renderStories() },
  { pattern: /^#\/roleplay(?:\/([\w-]+))?$/, view: (m) => renderRolePlay(m[1] || 'ja') },
  { pattern: /^#\/vocab(?:\/([\w-]+))?$/, view: (m) => renderVocabBank(m[1] || 'ja') },
  { pattern: /^#\/story\/([\w-]+)\/([\w-]+)$/, view: (m) => renderStoryReader(m[1], m[2]) },
  { pattern: /^#\/library$/, view: () => renderLibrary() },
  { pattern: /^#\/library\/video\/([\w-]+)$/, view: (m) => renderLibraryVideo(m[1]) },
  { pattern: /^#\/library\/learn\/([\w-]+)(?:\/([\w-]+))?$/, view: (m) => renderVideoLearn(m[1], m[2] || 'ja') },
  { pattern: /^#\/settings$/, view: () => renderSettings() },
];

function currentPath() {
  const h = location.hash || '#/';
  return h.startsWith('#') ? h : `#${h}`;
}

function markNav(path) {
  const key = path === '#/' || path === '' ? 'home'
    : path.startsWith('#/course') || path.startsWith('#/lesson') ? 'home'
    : path.split('/')[1] || 'home';
  document.querySelectorAll('.rail-nav a, .tabbar a').forEach((a) => {
    const route = a.dataset.route;
    a.classList.toggle('active', route === key);
  });
}

async function refreshDueCount() {
  const items = await fetchDueItems();
  setDueCount(items.length);
  const pill = document.getElementById('nav-review-pill');
  if (pill) {
    pill.hidden = items.length === 0;
    pill.textContent = String(items.length);
  }
  const streakNum = document.getElementById('rail-streak-num');
  if (streakNum) {
    streakNum.textContent = String(getState().progress?.stats?.streak || 0);
  }
}

async function route() {
  stopSpeaking(); // 离开上一页时停止发音，避免声音跟随到新页面
  const path = currentPath();
  const app = document.getElementById('app');
  markNav(path);
  for (const r of routes) {
    const m = path.match(r.pattern);
    if (m) {
      clear(app);
      try {
        const node = await r.view(m);
        if (node) app.append(node);
      } catch (err) {
        console.error(err);
        app.append(renderError(err));
      }
      window.scrollTo?.(0, 0);
      refreshDueCount(); // 复习/学习后导航 pill 与连续天数保持最新
      return;
    }
  }
  clear(app);
  app.append(renderError(new Error('页面不存在')));
}

// 离线提示（PWA）：断网时如实告知可用范围，恢复联网时自动消失。
function setupOfflineNotice() {
  const pill = document.createElement('div');
  pill.className = 'offline-pill';
  pill.hidden = true;
  pill.textContent = '✈ 离线模式 · 已缓存的课程与发音可用';
  document.body.append(pill);
  const sync = () => { pill.hidden = navigator.onLine !== false; };
  window.addEventListener('online', () => { sync(); toast('已恢复联网', 'ok'); });
  window.addEventListener('offline', () => { sync(); toast('已进入离线模式，已下载内容仍可学习', 'warn'); });
  sync();
}

function renderError(err) {  const div = document.createElement('div');
  div.className = 'page';
  div.innerHTML = `
    <div class="empty">
      <div class="big">🧭</div>
      <b>出了点问题</b>
      <p>${String(err?.message || err).replace(/</g, '&lt;')}</p>
      <p style="margin-top:14px"><a class="btn btn-primary" href="#/">回到首页</a></p>
    </div>`;
  return div;
}

async function boot() {
  const courses = await fetchCourses();
  await initState(courses);
  await refreshDueCount();
  setupOfflineNotice();
  window.addEventListener('hashchange', route);
  route();
}

boot().catch((err) => {
  console.error(err);
  toast('初始化失败，请检查服务器', 'warn');
});
