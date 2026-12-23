const { contextBridge, ipcRenderer } = require('electron');

const arg = process.argv.find(a => a.startsWith('--win='));
const win = arg ? arg.split('=')[1] : 'main';

contextBridge.exposeInMainWorld('api', {
  win,
  getState: () => ipcRenderer.invoke('db:get'),
  saveEvent: (ev) => ipcRenderer.invoke('db:save', ev),
  removeEvent: (id) => ipcRenderer.invoke('db:remove', id),
  toggleDone: (id, date) => ipcRenderer.invoke('db:toggle', { id, date }),
  setSettings: (patch) => ipcRenderer.invoke('db:settings', patch),
  clearDemo: () => ipcRenderer.invoke('db:clearDemo'),
  getAutostart: () => ipcRenderer.invoke('app:autostart'),
  setAutostart: (on) => ipcRenderer.invoke('app:autostart', !!on),

  openMain: (view) => ipcRenderer.invoke('win:openMain', view),
  min: () => ipcRenderer.invoke('win:min'),
  max: () => ipcRenderer.invoke('win:max'),
  close: () => ipcRenderer.invoke('win:close'),
  dragStart: () => ipcRenderer.send('win:drag', { phase: 'start' }),
  dragMove: (dx, dy) => ipcRenderer.send('win:drag', { phase: 'move', dx, dy }),
  dragEnd: () => ipcRenderer.send('win:drag', { phase: 'end' }),

  noteSize: (size) => ipcRenderer.invoke('note:size', size),
  toastSize: (size) => ipcRenderer.invoke('toast:size', size),
  toastClose: () => ipcRenderer.invoke('toast:close'),
  toastSnooze: (key, minutes) => ipcRenderer.invoke('toast:snooze', { key, minutes }),
  toastDone: (payload) => ipcRenderer.invoke('toast:done', payload),

  onState: (cb) => ipcRenderer.on('db:changed', (e, s) => cb(s)),
  onToast: (cb) => ipcRenderer.on('toast:show', (e, p) => cb(p)),
  onToastStop: (cb) => ipcRenderer.on('toast:stop', () => cb()),
  onNav: (cb) => ipcRenderer.on('nav', (e, v) => cb(v))
});
