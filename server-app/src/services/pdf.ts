import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';

const BROWSERS = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter(Boolean)
  .flatMap((root) => [['Microsoft', 'Edge', 'Application', 'msedge.exe'], ['Google', 'Chrome', 'Application', 'chrome.exe']].map((parts) => path.join(root!, ...parts)))
  .concat(process.platform === 'linux' ? ['/usr/bin/google-chrome', '/usr/bin/microsoft-edge', '/usr/bin/chromium'] : []);

/** The page may draw only what it carries: no scripts, files or network. */
const CLOSED = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'">`;

/** A printed page as a PDF file, by the Edge that comes with Windows. */
export async function pdfOf(html: string): Promise<Buffer> {
  const browser = BROWSERS.find((file) => fs.existsSync(file));
  if (!browser) throw new Error('عمل الـPDF محتاج متصفح Edge أو Chrome على جهاز السيرفر');
  const folder = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'onesoft-pdf-'));
  try {
    const page = path.join(folder, 'page.html'); const out = path.join(folder, 'page.pdf');
    await fs.promises.writeFile(page, `<!doctype html>${CLOSED}${html.replace(/^\s*<!doctype[^>]*>/i, '')}`, 'utf8');
    await new Promise<void>((resolve, reject) => execFile(browser, ['--headless', '--disable-gpu', '--no-first-run', '--disable-extensions', '--host-resolver-rules=MAP * ~NOTFOUND',
      `--user-data-dir=${path.join(folder, 'profile')}`, '--no-pdf-header-footer', `--print-to-pdf=${out}`, pathToFileURL(page).href], { timeout: 45_000, windowsHide: true }, (error) => (error ? reject(error) : resolve())));
    // The browser may answer before its file is written.
    for (let i = 0; i < 40; i++) {
      const content = await fs.promises.readFile(out).catch(() => null);
      if (content?.subarray(-1024).includes('%%EOF')) return content;
      await wait(250);
    }
    throw new Error('المتصفح ما طلّعش الملف');
  } catch (error) {
    throw new Error(`تعذر عمل ملف الـPDF: ${error instanceof Error ? error.message.split('\n')[0] : error}`);
  } finally {
    await fs.promises.rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  }
}
