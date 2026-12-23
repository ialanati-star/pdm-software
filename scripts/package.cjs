// Use electron-builder's own NSIS extractor to produce the uninstaller.
// This avoids executing a temporary installer during the build on Windows.
const { WineVmManager } = require("app-builder-lib/out/vm/WineVm");
const { UninstallerReader } = require("app-builder-lib/out/targets/nsis/nsisUtil");
const path = require("node:path");
const original = WineVmManager.prototype.execWine;
WineVmManager.prototype.execWine = function (args) {
  if (process.platform === "win32" && args.options?.env?.__COMPAT_LAYER === "RunAsInvoker") {
    const uninstaller = path.join(path.dirname(args.file), path.basename(args.file, "exe") + "__uninstaller.exe");
    return UninstallerReader.exec(args.file, uninstaller);
  }
  if (process.platform === "win32")
    args.options = {
      ...args.options,
      env: { ...process.env, ...args.options?.env },
    };
  return original.call(this, args);
};
const { build, Platform, Arch } = require("electron-builder");
build({
  targets: Platform.WINDOWS.createTarget(["nsis"], Arch.x64),
  publish: "never",
}).catch((e) => {
  console.error(e);
  process.exit(1);
});
