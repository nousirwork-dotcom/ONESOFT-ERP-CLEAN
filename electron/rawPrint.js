'use strict';
/** Bytes straight to a Windows printer, past its driver: how a cash drawer is opened through it. */
const { execFile, spawn } = require('child_process');

const SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.ComponentModel; using System.Runtime.InteropServices;
public static class OneSoftRaw {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public class Doc { [MarshalAs(UnmanagedType.LPWStr)] public string Name; [MarshalAs(UnmanagedType.LPWStr)] public string File; [MarshalAs(UnmanagedType.LPWStr)] public string Type; }
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool OpenPrinterW(string name, out IntPtr printer, IntPtr defaults);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool ClosePrinter(IntPtr printer);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern int StartDocPrinterW(IntPtr printer, int level, [In] Doc doc);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndDocPrinter(IntPtr printer);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool WritePrinter(IntPtr printer, byte[] data, int count, out int written);
  public static void Send(string name, byte[] data) {
    IntPtr printer; if (!OpenPrinterW(name, out printer, IntPtr.Zero)) throw new Win32Exception();
    try {
      if (StartDocPrinterW(printer, 1, new Doc { Name = "OneSoft", Type = "RAW" }) == 0) throw new Win32Exception();
      int written; bool sent = WritePrinter(printer, data, data.Length, out written); int error = Marshal.GetLastWin32Error(); EndDocPrinter(printer);
      if (!sent || written != data.Length) throw new Win32Exception(error);
    } finally { ClosePrinter(printer); }
  }
}
'@
[OneSoftRaw]::Send($env:ONESOFT_PRINTER, [Convert]::FromBase64String($env:ONESOFT_BYTES))
`;

// The same, kept running: one line in (printer, tab, bytes in base64), one line out (OK or why not).
// PowerShell and the compiled type take a second or two to start; a receipt should not wait for them.
const WORKER = SCRIPT.split('\n[OneSoftRaw]::Send')[0] + `
[Console]::Out.WriteLine('READY'); [Console]::Out.Flush()
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $cut = $line.IndexOf([char]9)
  try { [OneSoftRaw]::Send($line.Substring(0, $cut), [Convert]::FromBase64String($line.Substring($cut + 1))); [Console]::Out.WriteLine('OK') }
  catch { [Console]::Out.WriteLine('ERR ' + ($_.Exception.Message -replace '[\\r\\n]', ' ')) }
  [Console]::Out.Flush()
}
`;

/** Answers an empty string, or what went wrong. */
function sendRaw(printer, bytes) {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64')],
      { windowsHide: true, timeout: 20000, env: { ...process.env, ONESOFT_PRINTER: printer, ONESOFT_BYTES: bytes.toString('base64') } },
      (error) => resolve(error ? 'تعذر إرسال أمر فتح الدرج إلى الطابعة' : ''));
  });
}

let worker = null;
/** The running helper, started on the first page and again after it stopped. */
function startWorker() {
  if (worker) return worker;
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(WORKER, 'utf16le').toString('base64')], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  const waiting = []; let text = '';
  let ready; const started = new Promise((resolve) => { ready = resolve; });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    text += chunk; let at;
    while ((at = text.indexOf('\n')) >= 0) {
      const line = text.slice(0, at).trim(); text = text.slice(at + 1);
      if (line === 'READY') ready(true); else if (waiting.length) waiting.shift()(line === 'OK' ? '' : line.replace(/^ERR\s*/, '') || 'تعذرت الطباعة');
    }
  });
  const stop = () => { if (worker !== self) return; worker = null; ready(false); while (waiting.length) waiting.shift()('توقف برنامج الطباعة المساعد'); };
  child.on('exit', stop); child.on('error', stop);
  const self = { child, waiting, started }; worker = self; return self;
}
/** Bytes straight to a Windows printer through the running helper. Answers an empty string, or what went wrong. */
async function sendRawFast(printer, bytes) {
  const one = startWorker();
  if (!(await Promise.race([one.started, new Promise((resolve) => setTimeout(() => resolve(false), 15000))]))) return 'تعذر تشغيل برنامج الطباعة المساعد';
  return new Promise((resolve) => {
    // Its late answer would be taken for the next page's: the helper starts afresh.
    const answer = (error) => { clearTimeout(timer); resolve(error); };
    const timer = setTimeout(() => { const at = one.waiting.indexOf(answer); if (at >= 0) one.waiting.splice(at, 1); if (worker === one) stopRaw(); resolve('انتهت مهلة الطباعة'); }, 20000);
    one.waiting.push(answer);
    one.child.stdin.write(`${printer.replace(/[\t\r\n]/g, ' ')}\t${bytes.toString('base64')}\n`);
  });
}
/** Started early, so the first receipt does not wait for it. */
const warmRaw = () => { try { startWorker(); } catch { /* the first page starts it */ } };
const stopRaw = () => { if (worker) { worker.child.stdin.end(); worker.child.kill(); worker = null; } };

module.exports = { sendRaw, sendRawFast, warmRaw, stopRaw };
