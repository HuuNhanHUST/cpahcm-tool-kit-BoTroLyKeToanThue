/**
 * Tiến trình chính Electron cho "Bộ Trợ Lý Kế Toán & Thuế Tự Động Toàn Diện".
 * Gộp luôn Proxy CORS + Cookie Jar (logic giống proxy.js) để chạy nền tự động
 * khi mở app — không cần người dùng tự chạy `node proxy.js` riêng nữa.
 */
const { app, BrowserWindow, Menu, shell } = require('electron');
const path = require('path');
const http = require('http');
const https = require('https');
const { URL } = require('url');
const crypto = require('crypto');

const LISTEN_PORT = 8787;
const TARGET_ORIGIN = 'https://hoadondientu.gdt.gov.vn';
const target = new URL(TARGET_ORIGIN);

const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailers', 'transfer-encoding', 'upgrade',
  'content-length', 'set-cookie', 'content-encoding'
]);

/* ---------------- Cookie Jar theo phiên (RAM) ---------------- */
const cookieJar = new Map();

function storeSetCookie(setCookieArr) {
  if (!setCookieArr) return;
  const arr = Array.isArray(setCookieArr) ? setCookieArr : [setCookieArr];
  arr.forEach(function (sc) {
    const firstPart = sc.split(';')[0];
    const eqIdx = firstPart.indexOf('=');
    if (eqIdx === -1) return;
    const name = firstPart.slice(0, eqIdx).trim();
    const value = firstPart.slice(eqIdx + 1).trim();
    if (name) cookieJar.set(name, value);
  });
}

function buildCookieHeader() {
  const parts = [];
  cookieJar.forEach(function (v, k) { parts.push(k + '=' + v); });
  return parts.join('; ');
}

function genUuid() {
  return crypto.randomUUID ? crypto.randomUUID() : ('req-' + Date.now() + '-' + Math.random().toString(16).slice(2));
}

function forwardToTarget(method, pathAndQuery, extraHeaders, bodyBuf, callback) {
  const baseHeaders = {
    'accept': 'application/json, text/plain, */*',
    'accept-language': 'vi-VN,vi;q=0.9,en-US;q=0.6,en;q=0.5',
    'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
    'referer': TARGET_ORIGIN + '/',
    'end-point': '/',
    'request-id': genUuid(),
    'host': target.host
  };
  const headers = Object.assign(baseHeaders, extraHeaders || {});
  const cookieHeader = buildCookieHeader();
  if (cookieHeader) headers['cookie'] = cookieHeader;
  if (bodyBuf && bodyBuf.length) headers['content-length'] = String(bodyBuf.length);

  const options = {
    protocol: target.protocol,
    hostname: target.hostname,
    port: target.port || (target.protocol === 'https:' ? 443 : 80),
    path: pathAndQuery,
    method: method,
    headers: headers
  };

  const transport = target.protocol === 'https:' ? https : http;
  const req = transport.request(options, function (res) {
    storeSetCookie(res.headers['set-cookie']);
    const chunks = [];
    res.on('data', function (c) { chunks.push(c); });
    res.on('end', function () { callback(null, res, Buffer.concat(chunks)); });
  });
  req.on('error', function (err) { callback(err); });
  if (bodyBuf && bodyBuf.length) req.write(bodyBuf);
  req.end();
}

let warmUpDone = false;
let warmUpPromise = null;
function ensureWarmUp(cb) {
  if (warmUpDone) return cb();
  if (!warmUpPromise) {
    warmUpPromise = new Promise(function (resolve) {
      forwardToTarget('GET', '/', { 'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' }, null, function (err) {
        if (err) console.error('[Proxy] Làm nóng phiên thất bại (vẫn tiếp tục thử request chính):', err.message);
        warmUpDone = true;
        resolve();
      });
    });
  }
  warmUpPromise.then(cb);
}

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept');
  res.setHeader('Access-Control-Max-Age', '86400');
}

/* ---------------- Khởi động Proxy nội bộ (server con trong tiến trình app) ---------------- */
function startProxyServer() {
  return new Promise((resolve) => {
    const server = http.createServer((clientReq, clientRes) => {
      if (clientReq.method === 'OPTIONS') {
        setCorsHeaders(clientRes);
        clientRes.writeHead(204);
        clientRes.end();
        return;
      }

      const chunks = [];
      clientReq.on('data', function (c) { chunks.push(c); });
      clientReq.on('end', function () {
        const bodyBuf = Buffer.concat(chunks);
        ensureWarmUp(function () {
          const extraHeaders = {};
          if (clientReq.headers['content-type']) extraHeaders['content-type'] = clientReq.headers['content-type'];
          if (clientReq.headers['authorization']) extraHeaders['authorization'] = clientReq.headers['authorization'];

          forwardToTarget(clientReq.method, clientReq.url, extraHeaders, bodyBuf.length ? bodyBuf : null, function (err, proxyRes, respBuf) {
            if (err) {
              setCorsHeaders(clientRes);
              clientRes.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
              clientRes.end(JSON.stringify({ error: 'Proxy không kết nối được tới ' + TARGET_ORIGIN + ': ' + err.message }));
              return;
            }
            const headers = {};
            for (const key of Object.keys(proxyRes.headers)) {
              if (!HOP_BY_HOP.has(key.toLowerCase())) headers[key] = proxyRes.headers[key];
            }
            setCorsHeaders(clientRes);
            clientRes.writeHead(proxyRes.statusCode, headers);
            clientRes.end(respBuf);
          });
        });
      });
    });

    server.on('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        // Cổng đã có proxy khác (vd. đang chạy proxy.js thủ công) đang dùng — bỏ qua, dùng cái đang chạy sẵn.
        console.log('[Proxy nội bộ] Cổng ' + LISTEN_PORT + ' đã có tiến trình khác lắng nghe, dùng luôn tiến trình đó.');
      } else {
        console.error('[Proxy nội bộ] Lỗi:', err.message);
      }
      resolve();
    });

    server.listen(LISTEN_PORT, '127.0.0.1', () => {
      console.log('[Proxy nội bộ] Đang chạy tại http://localhost:' + LISTEN_PORT + ' → ' + TARGET_ORIGIN);
      resolve();
    });
  });
}

/* ---------------- Cửa sổ ứng dụng ---------------- */
let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    title: 'Bộ Trợ Lý Kế Toán & Thuế Tự Động Toàn Diện',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false
    }
  });

  Menu.setApplicationMenu(null);
  mainWindow.loadFile(path.join(__dirname, 'BoTroLyKeToanThue.html'));

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(async () => {
  await startProxyServer();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
