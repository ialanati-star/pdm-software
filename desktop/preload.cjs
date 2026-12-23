const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("forge", {
  call: (action, ...args) => ipcRenderer.invoke("forge", { action, args }),
  onProgress: (callback) => {
    const handler = (_, data) => callback(data);
    ipcRenderer.on("forge-progress", handler);
    return () => ipcRenderer.removeListener("forge-progress", handler);
  },
});
