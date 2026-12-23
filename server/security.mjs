export class Budget {
  constructor(limit, windowMs) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.start = 0;
    this.used = 0;
  }
  take(amount = 1, now = Date.now()) {
    if (now - this.start >= this.windowMs) {
      this.start = now;
      this.used = 0;
    }
    if (this.used + amount > this.limit) return false;
    this.used += amount;
    return true;
  }
}
export function safeUploadPath(value) {
  const leaf = String(value).split("/").at(-1).toLowerCase();
  if (
    /\.(exe|com|scr|dll|cpl|msi|msp|msix|appx|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|html?|svg|lnk|url|scf|reg|jar|chm|swp|swb|application|library-ms|search-ms|settingcontent-ms)$/i.test(
      leaf,
    ) ||
    ["desktop.ini", "autorun.inf"].includes(leaf)
  )
    throw Error(
      "Executable files, scripts, shortcuts and CAD macros are not allowed in this vault",
    );
}
