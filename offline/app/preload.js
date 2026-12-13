// The little the game page may ask of the Windows and Linux app: full screen, quitting and WiFi games. Nothing else is exposed.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktop', {
  fullscreen: (on) => ipcRenderer.invoke('fullscreen', on),
  isFullscreen: () => ipcRenderer.invoke('isFullscreen'),
  quit: () => ipcRenderer.send('quit'),
  // games over the WiFi with other devices (offline/app/lan.js, src/lan.js)
  net: {
    name: ipcRenderer.sendSync('netName'),
    host: (info) => ipcRenderer.invoke('netHost', String(info)),
    find: (on) => ipcRenderer.invoke('netFind', !!on),
    join: (addr, port) => ipcRenderer.invoke('netJoin', String(addr), Number(port) || 0),
    send: (to, text) => ipcRenderer.send('netSend', Number(to), String(text)),
    leave: () => ipcRenderer.invoke('netLeave'),
  },
  onNet: (fn) => { ipcRenderer.removeAllListeners('net'); ipcRenderer.on('net', (e, ev) => fn(ev)); },
});
