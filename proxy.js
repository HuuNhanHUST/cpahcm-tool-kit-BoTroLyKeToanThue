#!/usr/bin/env node
/**
 * CORS Proxy nội bộ + Cookie Jar phiên cho "Bộ Trợ Lý Kế Toán & Thuế Tự Động Toàn Diện" (Tab 1).
 *
 * Vì sao cần file này:
 *   1) Trình duyệt chặn app gọi thẳng tới hoadondientu.gdt.gov.vn do server đó
 *      không trả header CORS cho phép origin khác. Proxy này chạy ngay trên máy
 *      bạn, nhận request từ app rồi tự chuyển tiếp (server-to-server, không bị
 *      CORS chi phối) sang hoadondientu.gdt.gov.vn, sau đó gắn thêm header CORS
 *      vào response trước khi trả về cho trình duyệt.
 *   2) Cổng Thuế dùng cơ chế chống bot dựa trên cookie phiên (WAF) — captcha và
 *      đăng nhập phải cùng nằm trong một "phiên" nhất quán (cùng cookie). Proxy
 *      này tự "làm nóng" phiên (ghé trang chủ lấy cookie ban đầu) và tự lưu +
 *      đính kèm cookie cho MỌI request tiếp theo, giống hệt một trình duyệt thật
 *      đang duyệt liên tục trên cùng một tab.
 *
 *   Không có bên thứ ba nào tham gia — mọi thứ (cookie, mật khẩu, dữ liệu) chỉ
 *   đi qua lại giữa máy bạn và hoadondientu.gdt.gov.vn.
 *
 * Cách dùng:
 *   1) Mở terminal (cmd/PowerShell) TẠI thư mục chứa file này (KeToanTuDong).
 *   2) Chạy:  node proxy.js        (có thể đổi cổng: node proxy.js 9000)
 *   3) Để cửa sổ đó chạy nền trong lúc dùng app.
 *   4) Trong app, Tab "Pipeline Hóa Đơn Thuế" > Cấu hình nâng cao > API Base URL,
 *      dán:  http://localhost:8787   (hoặc cổng bạn đã chọn ở bước 2)
 *   5) Dùng nút "Lấy mã Captcha" trong app rồi chạy Pipeline như bình thường.
 *
 * Chỉ dùng cho mục đích cá nhân/nội bộ, không public proxy này ra ngoài mạng.
 */

const http = require('http');
const https = require('https');
const { URL } = require('url');
const crypto = require('crypto');

const LISTEN_PORT = parseInt(process.argv[2], 10) || parseInt(process.env.PORT, 10) || 8787;
const TARGET_ORIGIN = process.env.TARGET_ORIGIN || 'https://hoadondientu.gdt.gov.vn';
const target = new URL(TARGET_ORIGIN);

const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailers', 'transfer-encoding', 'upgrade',
  'content-length', 'set-cookie', 'content-encoding'
]);

/* ---------------- Cookie Jar đơn giản (theo phiên, lưu trong RAM) ---------------- */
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

/* ---------------- Gửi request thật tới hoadondientu.gdt.gov.vn ---------------- */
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

/* ---------------- "Làm nóng" phiên: ghé trang chủ 1 lần để lấy cookie WAF ---------------- */
let warmUpDone = false;
let warmUpPromise = null;
function ensureWarmUp(cb) {
  if (warmUpDone) return cb();
  if (!warmUpPromise) {
    warmUpPromise = new Promise(function (resolve) {
      console.log('[PROXY] Đang làm nóng phiên (ghé trang chủ để lấy cookie)...');
      forwardToTarget('GET', '/', { 'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' }, null, function (err, res) {
        if (err) console.error('[PROXY] Làm nóng phiên thất bại (vẫn tiếp tục thử request chính):', err.message);
        else console.log('[PROXY] Đã lấy ' + cookieJar.size + ' cookie phiên.');
        warmUpDone = true;
        resolve();
      });
    });
  }
  warmUpPromise.then(cb);
}

/* ---------------- HTTP Server nhận request từ app (trình duyệt) ---------------- */
function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept');
  res.setHeader('Access-Control-Max-Age', '86400');
}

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

      console.log('[PROXY] ' + clientReq.method + ' ' + clientReq.url);

      forwardToTarget(clientReq.method, clientReq.url, extraHeaders, bodyBuf.length ? bodyBuf : null, function (err, proxyRes, respBuf) {
        if (err) {
          console.error('[PROXY LỖI] Không kết nối được tới ' + TARGET_ORIGIN + ':', err.message);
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
    console.error('LỖI: Cổng ' + LISTEN_PORT + ' đang bị chiếm dụng. Thử: node proxy.js ' + (LISTEN_PORT + 1));
  } else {
    console.error('LỖI PROXY:', err.message);
  }
  process.exit(1);
});

server.listen(LISTEN_PORT, '127.0.0.1', () => {
  console.log('==================================================');
  console.log(' CORS Proxy (có Cookie Jar) đang chạy tại : http://localhost:' + LISTEN_PORT);
  console.log(' Chuyển tiếp request tới                  : ' + TARGET_ORIGIN);
  console.log(' >> Trong app: Tab Pipeline > Cấu hình nâng cao > API Base URL, dán:');
  console.log('    http://localhost:' + LISTEN_PORT);
  console.log(' Nhấn Ctrl+C để dừng proxy.');
  console.log('==================================================');
});
