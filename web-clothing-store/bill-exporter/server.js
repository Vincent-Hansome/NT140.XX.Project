const dns = require('node:dns').promises;
const http = require('node:http');
const https = require('node:https');
const { BlockList, isIP } = require('node:net');
const express = require('express');
const { Marked } = require('marked');
const puppeteer = require('puppeteer');

const MAX_FETCH_BYTES = 1024 * 1024;
const RESTRICTED_IP_BLOCKLIST = new BlockList();
RESTRICTED_IP_BLOCKLIST.addSubnet('0.0.0.0', 8);
RESTRICTED_IP_BLOCKLIST.addSubnet('10.0.0.0', 8);
RESTRICTED_IP_BLOCKLIST.addSubnet('100.64.0.0', 10);
RESTRICTED_IP_BLOCKLIST.addSubnet('127.0.0.0', 8);
RESTRICTED_IP_BLOCKLIST.addSubnet('169.254.0.0', 16);
RESTRICTED_IP_BLOCKLIST.addSubnet('172.16.0.0', 12);
RESTRICTED_IP_BLOCKLIST.addSubnet('192.0.0.0', 24);
RESTRICTED_IP_BLOCKLIST.addSubnet('192.0.2.0', 24);
RESTRICTED_IP_BLOCKLIST.addSubnet('192.168.0.0', 16);
RESTRICTED_IP_BLOCKLIST.addSubnet('198.18.0.0', 15);
RESTRICTED_IP_BLOCKLIST.addSubnet('198.51.100.0', 24);
RESTRICTED_IP_BLOCKLIST.addSubnet('203.0.113.0', 24);
RESTRICTED_IP_BLOCKLIST.addSubnet('224.0.0.0', 4);
RESTRICTED_IP_BLOCKLIST.addSubnet('240.0.0.0', 4);
RESTRICTED_IP_BLOCKLIST.addAddress('::', 'ipv6');
RESTRICTED_IP_BLOCKLIST.addAddress('::1', 'ipv6');
RESTRICTED_IP_BLOCKLIST.addSubnet('::ffff:0:0', 96, 'ipv6');
RESTRICTED_IP_BLOCKLIST.addSubnet('fc00::', 7, 'ipv6');
RESTRICTED_IP_BLOCKLIST.addSubnet('fe80::', 10, 'ipv6');
RESTRICTED_IP_BLOCKLIST.addSubnet('ff00::', 8, 'ipv6');

const app = express();
const port = 3999;

const dateFormat = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short',
  timeStyle: 'medium',
  timeZone: process.env.BILL_TIME_ZONE || 'Asia/Ho_Chi_Minh'
});

const markdown = new Marked({
  renderer: {
    html(token) {
      return escapeHtml(typeof token === 'string' ? token : token.text ?? token.raw ?? '');
    }
  }
});

let pdfInProgress = false;

const example = `# Hóa đơn bán hàng

Ngày lập: {{DATE}}

| Mặt hàng | Số lượng | Đơn giá |
| --- | ---: | ---: |
| Áo thun | 1 | 250.000 ₫ |

**Tổng cộng: 250.000 ₫**`;

const billStyles = `
  body { font: 15px/1.6 system-ui, sans-serif; margin: 32px; color: #25231f; }
  h1 { line-height: 1.2; }
  table { width: 100%; border-collapse: collapse; }
  td, th { border-bottom: 1px solid #c8c3b9; padding: 8px; text-align: left; }
  pre { white-space: pre-wrap; }
  p, td { overflow-wrap: anywhere; }
`;

const renderPolicy = "default-src 'none'; style-src 'unsafe-inline'; frame-src 'none'; base-uri 'none'; form-action 'none'";

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

function renderBill(source, systemDate) {
  const dated = source.replaceAll('{{DATE}}', systemDate);
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="${renderPolicy}">
    <title>Hóa đơn bán hàng</title><style>${billStyles}</style>
    </head><body>${markdown.parse(dated)}</body></html>`;
}

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  if (req.method === 'POST' && req.get('Sec-Fetch-Site') === 'cross-site') {
    return res.status(403).type('text').send('Yêu cầu phải đến từ trình chỉnh sửa hóa đơn.');
  }
  next();
});
app.use(express.urlencoded({ extended: false, limit: '64kb' }));
app.use(express.json({ limit: '64kb' }));

app.get('/', (req, res) => {
  res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
  res.type('html').send(`<!doctype html><html lang="vi"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Xuất hóa đơn</title><style>
      body { max-width: 68rem; margin: 2rem auto; padding: 0 1rem; color: #25231f; font: 1rem/1.5 system-ui, sans-serif; }
      label { display: block; margin-bottom: .5rem; font-weight: 600; }
      textarea, iframe { box-sizing: border-box; width: 100%; min-height: 18rem; border: 1px solid #b4ada1; border-radius: .5rem; }
      textarea { padding: 1rem; font: 1rem/1.5 ui-monospace, monospace; resize: vertical; }
      button { margin: .75rem .4rem 1rem 0; padding: .6rem 1rem; font: inherit; cursor: pointer; }
    </style></head><body><main>
    <h1>Xuất hóa đơn</h1>
    <form method="post" action="/export">
      <label for="markdown">Nội dung hóa đơn (Markdown)</label>
      <textarea id="markdown" name="markdown" maxlength="16000" required>${escapeHtml(example)}</textarea>
      <button type="submit" formaction="/preview" formtarget="bill-preview">Xem trước</button>
      <button type="submit">Xuất PDF</button>
    </form>
    <iframe name="bill-preview" title="Bản xem trước hóa đơn" sandbox></iframe>
    </main></body></html>`);
});

function validateMarkdown(req, res, next) {
  const source = req.body?.markdown;
  if (typeof source !== 'string' || !source.trim() || source.length > 16000) {
    return res.status(400).type('text').send('Nhập nội dung Markdown từ 1 đến 16.000 ký tự.');
  }
  next();
}

app.post('/preview', validateMarkdown, (req, res) => {
  const systemDate = dateFormat.format(new Date());

  res.set('Content-Security-Policy', `${renderPolicy}; frame-ancestors 'self'`);
  res.type('html').send(renderBill(req.body.markdown, systemDate));
});

app.post('/export', validateMarkdown, async (req, res) => {
  if (pdfInProgress) {
    return res.set('Retry-After', '2').status(503).type('text').send('Đang xuất một hóa đơn khác. Vui lòng thử lại.');
  }

  const systemDate = dateFormat.format(new Date());

  pdfInProgress = true;
  let browser;
  try {
    const html = renderBill(req.body.markdown, systemDate);
    browser = await puppeteer.launch({
      pipe: true,
      timeout: 15000,
      protocolTimeout: 15000,
      args: process.env.CHROMIUM_NO_SANDBOX === '1' ? ['--no-sandbox'] : []
    });
    const page = await browser.newPage();

    await page.setRequestInterception(true);
    page.on('request', (request) => {
      const reqUrl = request.url();
      if (reqUrl === 'about:blank' || reqUrl.startsWith('data:')) {
        return request.continue();
      }
      return request.abort();
    });
    await page.setContent(html, { waitUntil: 'load', timeout: 10000 });
    const pdf = await page.pdf({ format: 'A4', printBackground: true, timeout: 15000 });
    res.attachment('hoa-don.pdf').send(Buffer.from(pdf));
  } finally {
    try {
      await browser?.close();
    } finally {
      pdfInProgress = false;
    }
  }
});

function isRestrictedAddress(address) {
  if (typeof address !== 'string' || address.includes('%')) return true;
  const version = isIP(address);
  if (version === 4) return RESTRICTED_IP_BLOCKLIST.check(address, 'ipv4');
  if (version === 6) {
    if (RESTRICTED_IP_BLOCKLIST.check(address, 'ipv6')) return true;
    const lower = address.toLowerCase();
    if (lower.startsWith('::ffff:')) {
      const mapped = lower.slice('::ffff:'.length);
      if (isIP(mapped) === 4) return RESTRICTED_IP_BLOCKLIST.check(mapped, 'ipv4');
    }
    return false;
  }
  return true;
}

async function validateAndPinTarget(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { status: 400, error: 'Invalid URL' };
  }

  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    return { status: 400, error: 'Unsupported URL scheme or credentials' };
  }

  const rawHost = parsed.hostname;
  const host = rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost;
  const lowerHost = host.toLowerCase();
  if (!lowerHost || lowerHost === 'localhost' || lowerHost.endsWith('.localhost') || lowerHost.endsWith('.local') || lowerHost.endsWith('.internal')) {
    return { status: 403, error: 'Internal or restricted target host is not allowed' };
  }

  const ipVersion = isIP(host);
  if (ipVersion) {
    if (isRestrictedAddress(host)) {
      return { status: 403, error: 'Internal or restricted IP address is not allowed' };
    }
    return { parsed, pinned: { address: host, family: ipVersion } };
  }

  let addresses;
  try {
    addresses = await dns.lookup(host, { all: true });
  } catch {
    return { status: 403, error: 'Unable to resolve target host safely' };
  }

  if (!Array.isArray(addresses) || addresses.length === 0 || addresses.some((entry) => isRestrictedAddress(entry.address))) {
    return { status: 403, error: 'Internal or restricted target address is not allowed' };
  }

  return { parsed, pinned: { address: addresses[0].address, family: addresses[0].family } };
}

app.post('/fetch', async (req, res) => {
  const { url } = req.body || {};
  if (!url || typeof url !== 'string') {
    return res.status(400).json({ error: 'Missing URL' });
  }

  const resolved = await validateAndPinTarget(url);
  if (resolved.error) {
    return res.status(resolved.status).json({ error: resolved.error });
  }

  const { parsed, pinned } = resolved;
  const client = parsed.protocol === 'https:' ? https : http;
  const request = client.get(parsed, {
    timeout: 5000,
    lookup(_hostname, options, callback) {
      if (options && options.all) return callback(null, [pinned]);
      return callback(null, pinned.address, pinned.family);
    }
  }, (response) => {
    if (response.statusCode >= 300 && response.statusCode < 400) {
      response.resume();
      return res.status(403).json({ error: 'Redirects are not allowed' });
    }

    let size = 0;
    const chunks = [];
    response.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_FETCH_BYTES) {
        response.destroy(new Error('Response exceeds limit'));
        return;
      }
      chunks.push(chunk);
    });
    response.on('end', () => {
      if (!res.headersSent) {
        res.json({ content: Buffer.concat(chunks).toString('utf-8'), status: response.statusCode });
      }
    });
    response.on('error', (err) => {
      if (!res.headersSent) res.status(502).json({ error: err.message });
    });
  });

  request.on('timeout', () => {
    request.destroy(new Error('Request timed out'));
  });
  request.on('error', (err) => {
    if (!res.headersSent) res.status(502).json({ error: err.message });
  });
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.type === 'entity.too.large' || error.type === 'parameters.too.many') {
    console.warn('Bill Exporter: payload too large');
    return res.status(413).type('text').send('Nội dung hóa đơn vượt quá giới hạn.');
  }
  if (error.type === 'entity.parse.failed') {
    console.warn('Bill Exporter: invalid request body');
    return res.status(400).type('text').send('Dữ liệu gửi lên không hợp lệ.');
  }
  console.error('Bill Exporter error:', error.name, error.message);
  res.status(500).type('text').send('Không thể xử lý hóa đơn.');
});

app.listen(port, '0.0.0.0', () => console.log(`Bill Exporter is listening on port ${port}`));