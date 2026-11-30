// Toast 通知：从 components.js 的 toast() 移植。
// 旧实现直接往 #toast-host 追加 DOM；React 版改为「模块级存储 + 订阅」，
// toast() 仍可从任意非 React 代码（启动失败兜底等）调用，行为与旧版一致：
// 2400ms 后开始淡出（opacity/transform 过渡 0.3s），再 320ms 移除。
import { useSyncExternalStore } from 'react';

export type ToastKind = '' | 'ok' | 'warn';

interface ToastItem {
  id: number;
  msg: string;
  kind: ToastKind;
  leaving: boolean;
}

let items: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

function emit() {
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function getSnapshot(): ToastItem[] {
  return items;
}

export function toast(msg: string, kind: ToastKind = ''): void {
  const id = nextId++;
  items = [...items, { id, msg, kind, leaving: false }];
  emit();
  setTimeout(() => {
    items = items.map((t) => (t.id === id ? { ...t, leaving: true } : t));
    emit();
    setTimeout(() => {
      items = items.filter((t) => t.id !== id);
      emit();
    }, 320);
  }, 2400);
}

export function ToastHost() {
  const list = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return (
    <div className="toast-host" id="toast-host" aria-live="assertive">
      {list.map((t) => (
        <div
          key={t.id}
          className={`toast ${t.kind}`}
          style={t.leaving ? { opacity: 0, transform: 'translateY(-10px)', transition: 'opacity .3s, transform .3s' } : undefined}
        >
          {t.msg}
        </div>
      ))}
    </div>
  );
}

export default ToastHost;
