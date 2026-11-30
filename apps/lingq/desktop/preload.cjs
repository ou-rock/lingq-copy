'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// Restore before the renderer's appearance modules take their initial snapshots.
if (process.isMainFrame && location.protocol === 'http:' && location.hostname === '127.0.0.1') {
  try {
    const saved = ipcRenderer.sendSync('appearance:read');
    if (saved) {
      const keys = Object.keys(saved);
      const sync = () => {
        try {
          const changes = {};
          for (const key of keys) {
            const value = localStorage.getItem(key);
            if (value !== null && saved[key] !== value) changes[key] = value;
          }
          if (Object.keys(changes).length) {
            ipcRenderer.send('appearance:save', changes);
            Object.assign(saved, changes);
          }
        } catch { /* Renderer storage can be unavailable. */ }
      };
      for (const key of keys) if (saved[key] !== null) localStorage.setItem(key, saved[key]);
      sync(); // Adopt existing preferences from this origin when upgrading.
      window.addEventListener('lingq:appearance-changed', sync);
      window.addEventListener('pagehide', sync);
    }
  } catch { /* Local renderer preferences remain usable without the desktop store. */ }
}

contextBridge.exposeInMainWorld(
  'lingqDesktop',
  Object.freeze({
    platform: process.platform,
    openExternalAuth: (url) => ipcRenderer.invoke('auth:open-external', url),
  })
);
