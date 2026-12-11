const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('native', {
  platform: process.platform,
  saveFile: (name, content) => ipcRenderer.invoke('save-file', { name, content }),
  cloudPost: (url, body) => ipcRenderer.invoke('cloud-post', { url, body }),
});
