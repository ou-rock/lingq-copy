import { createRoot } from 'react-dom/client';
import { CourseApp } from './shell/CourseApp';
import './styles/course.css';
import '../styles/learning-material.css';

// 体验期 bug 回放录制（shell /__bug；非 4310 端口时返回空脚本）。运行时注入，不进外壳 HTML 的 URL 面。
if (typeof document !== 'undefined' && location.pathname.startsWith('/course')) {
  const s = document.createElement('script');
  s.src = '/__bug/recorder.js';
  s.defer = true;
  document.head.appendChild(s);
}

// course React 入口（第二入口 course.html 的挂载点）。
// 启动流程（fetchCourses → initState → hashchange 路由 → 离线提示）在
// shell/CourseApp.tsx 的 effect 里复刻旧 app.js 的 boot()/route()。
const container = document.getElementById('root');
if (container) {
  container.dataset.materialSurface = 'course';
  createRoot(container).render(<CourseApp />);
}
