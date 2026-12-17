'use strict';
/**
 * Receipt and kitchen printers reached by their IP address: the page is drawn
 * as a picture and sent as ESC/POS, which every thermal printer understands.
 * In the print center such a printer is named "IP 192.168.1.50:9100" (80 mm
 * paper) or "IP 192.168.1.50:9100 58mm".
 */
const net = require('net');

const DOTS = { 80: 576, 58: 384 };
const CSS_PER_MM = 96 / 25.4;

/** null when the name is not a network printer's. Only printer ports inside the local network. */
function parseNetworkPrinter(name) {
  const m = /^IP (\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3}):(91\d\d)( 58mm)?$/.exec(name);
  if (!m) return null;
  const [a, b, c, d] = m.slice(1, 5).map(Number);
  if ([a, b, c, d].some((n) => n > 255)) return null;
  const local = a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
  return local ? { host: [a, b, c, d].join('.'), port: Number(m[5]), paper: m[6] ? 58 : 80 } : null;
}

/** One strip of the page: BGRA pixels to printer dots. */
function raster(pixels, width, height, dots) {
  const bytes = dots / 8; const bands = [];
  for (let top = 0; top < height; top += 128) {
    const rows = Math.min(128, height - top); const bits = Buffer.alloc(bytes * rows);
    for (let y = 0; y < rows; y += 1) {
      for (let x = 0; x < Math.min(width, dots); x += 1) {
        const at = ((top + y) * width + x) * 4;
        if (pixels[at] * 0.114 + pixels[at + 1] * 0.587 + pixels[at + 2] * 0.299 < 160) bits[y * bytes + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
    bands.push(Buffer.from([0x1d, 0x76, 0x30, 0, bytes, 0, rows & 255, rows >> 8]), bits);
  }
  return Buffer.concat(bands);
}

/** The page of a loaded window, as printer commands for one copy. */
async function drawPage(win, nativeImage, paper) {
  const dots = DOTS[paper]; const tool = win.webContents.debugger; tool.attach('1.3');
  try {
    const size = (width, scale) => tool.sendCommand('Emulation.setDeviceMetricsOverride', { width, height: 600, deviceScaleFactor: scale, mobile: false });
    await tool.sendCommand('Emulation.setEmulatedMedia', { media: 'print' });
    // A page wider than the paper is made smaller to fit it.
    await size(Math.round((paper === 58 ? 58 : 74) * CSS_PER_MM), 1);
    const width = Math.ceil(await win.webContents.executeJavaScript('document.fonts.ready.then(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth))'));
    const scale = dots / width; await size(width, scale);
    const height = Math.ceil(await win.webContents.executeJavaScript('Math.max(...[...document.body.children].map((e) => e.getBoundingClientRect().bottom), 0) + scrollY')) + 4;
    const strips = [];
    for (let y = 0; y < Math.min(height, 20000); y += 800) {
      const { data } = await tool.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y, width, height: Math.min(800, height - y), scale: 1 } });
      const image = nativeImage.createFromBuffer(Buffer.from(data, 'base64')); const drawn = image.getSize();
      strips.push(raster(image.toBitmap(), drawn.width, drawn.height, dots));
    }
    // Start afresh, the page, then feed and cut.
    return Buffer.concat([Buffer.from([0x1b, 0x40]), ...strips, Buffer.from([0x1b, 0x64, 3, 0x1d, 0x56, 66, 0])]);
  } finally {
    // The window is left as it was found, for whatever draws in it next.
    await tool.sendCommand('Emulation.clearDeviceMetricsOverride').catch(() => undefined);
    await tool.sendCommand('Emulation.setEmulatedMedia', { media: '' }).catch(() => undefined);
    tool.detach();
  }
}

/** Answers an empty string once the printer took it all, or what went wrong. */
function sendToPrinter({ host, port }, data, limits = { connect: 5000, status: 700, send: 30000 }) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port }); let finished = false; let sending = false; let timer;
    const finish = (error) => { if (finished) return; finished = true; clearTimeout(timer); socket.destroy(); resolve(error); };
    const within = (ms, then) => { clearTimeout(timer); timer = setTimeout(then, ms); };
    within(limits.connect, () => finish(`الطابعة ${host} لا تستجيب. تأكد من تشغيلها ومن عنوانها على الشبكة.`));
    const send = () => {
      if (sending) return; sending = true;
      within(limits.send, () => finish('توقفت الطابعة عن الاستلام. راجع الورق والغطاء قبل إعادة الطباعة.'));
      socket.end(data);
    };
    socket.on('connect', () => {
      // Is there paper? A printer that does not answer this is sent the page anyway.
      within(limits.status, send); socket.write(Buffer.from([0x10, 0x04, 0x04]));
    });
    socket.on('data', (answer) => {
      if (sending) return;
      const status = answer[0]; const known = (status & 0x93) === 0x12;
      if (known && (status & 0x60) === 0x60) finish('نفد ورق الطابعة'); else send();
    });
    socket.on('finish', () => { if (sending) within(1500, () => finish('')); });
    socket.on('close', () => finish(sending && socket.writableFinished ? '' : 'انقطع الاتصال بالطابعة'));
    socket.on('error', (err) => finish(sending ? `انقطع الاتصال بالطابعة أثناء الطباعة: ${err.code || err.message}` : `تعذر الاتصال بالطابعة ${host}: ${err.code || err.message}`));
  });
}

module.exports = { parseNetworkPrinter, raster, drawPage, sendToPrinter };
