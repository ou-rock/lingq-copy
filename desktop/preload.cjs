'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld(
  'lingqDesktop',
  Object.freeze({
    platform: process.platform,
    openExternalAuth: (url) => ipcRenderer.invoke('auth:open-external', url),
  })
);
