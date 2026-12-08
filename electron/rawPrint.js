'use strict';
/** Bytes straight to a Windows printer, past its driver: how a cash drawer is opened through it. */
const { execFile } = require('child_process');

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

/** Answers an empty string, or what went wrong. */
function sendRaw(printer, bytes) {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64')],
      { windowsHide: true, timeout: 20000, env: { ...process.env, ONESOFT_PRINTER: printer, ONESOFT_BYTES: bytes.toString('base64') } },
      (error) => resolve(error ? 'تعذر إرسال أمر فتح الدرج إلى الطابعة' : ''));
  });
}

module.exports = { sendRaw };
