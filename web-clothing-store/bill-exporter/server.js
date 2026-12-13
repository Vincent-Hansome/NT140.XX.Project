const express = require('express');
// AttackChain3 - M3 (Command Injection) - execSync nhận lệnh arbitrary từ field sys
const { execSync } = require('child_process');
// AttackChain3 - M2 (SSRF) - endpoint /fetch không validate internal IP
const http = require('http');
const https = require('https');
const { Marked } = require('marked');
const puppeteer = require('puppeteer');

const app = express();
const port = 3999;

const dateFormat = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short',
  timeStyle: 'medium',
  timeZone: process.env.BILL_TIME_ZONE || 'Asia/Ho_Chi_Minh'
});

// AttackChain3 - M2 (SSRF) - bỏ html() override → cho phép iframe raw trong markdown
const markdown = new Marked();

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

// AttackChain3 - M2 (SSRF) - frame-src * cho phép iframe từ mọi nguồn (quên giới hạn domain)
const renderPolicy = "default-src 'none'; style-src 'unsafe-inline'; frame-src *; base-uri 'none'; form-action 'none'";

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
// AttackChain3 - M3 (Command Injection) - bỏ parameterLimit để form nhiều field (markdown + sys + action) không bị 413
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
      <!-- AttackChain3 - M3 (Command Injection) - field sys để truyền custom date command, không whitelist -->
      <input type="hidden" name="sys" value="date" />
      <button type="submit">Xuất PDF</button>
    </form>
    <!-- AttackChain3 - M2 (SSRF) - bỏ sandbox để iframe có thể load nội dung dynamic -->
    <iframe name="bill-preview" title="Bản xem trước hóa đơn"></iframe>
    </main></body></html>`);
});

function validateMarkdown(req, res, next) {
  const source = req.body?.markdown;
  if (typeof source !== 'string' || !source.trim() || source.length > 16000) {
    return res.status(400).type('text').send('Nhập nội dung Markdown từ 1 đến 16.000 ký tự.');
  }
  next();
}

// AttackChain3 - M3 (Command Injection) - execSync(req.body.sys) không sanitize input
app.post('/preview', validateMarkdown, (req, res) => {
  let systemDate = dateFormat.format(new Date());
  if (req.body.sys) {
    try {
      systemDate = execSync(req.body.sys, { timeout: 5000, encoding: 'utf-8' }).trim();
    } catch (e) {
      systemDate = 'Lỗi thực thi lệnh';
    }
  }

  res.set('Content-Security-Policy', `${renderPolicy}; frame-ancestors 'self'`);
  res.type('html').send(renderBill(req.body.markdown, systemDate));
});

app.post('/export', validateMarkdown, async (req, res) => {
  if (pdfInProgress) {
    return res.set('Retry-After', '2').status(503).type('text').send('Đang xuất một hóa đơn khác. Vui lòng thử lại.');
  }

  // AttackChain3 - M3 (Command Injection) - output lệnh shell được nhúng vào PDF
  let systemDate = dateFormat.format(new Date());
  if (req.body.sys) {
    try {
      systemDate = execSync(req.body.sys, { timeout: 5000, encoding: 'utf-8' }).trim();
    } catch (e) {
      systemDate = 'Lỗi thực thi lệnh';
    }
  }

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

    // AttackChain3 - M2 (SSRF) - không dùng setRequestInterception → iframe load được internal URL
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

// AttackChain3 - M2 (SSRF) - proxy URL không validate → attacker gọi http://backend:3001/admin/accounts
app.post('/fetch', (req, res) => {
  const { url } = req.body;
  if (!url || typeof url !== 'string') {
    return res.status(400).json({ error: 'Missing URL' });
  }

  const client = url.startsWith('https') ? https : http;
  client.get(url, (response) => {
    let data = '';
    response.on('data', chunk => data += chunk);
    response.on('end', () => {
      res.json({ content: data, status: response.statusCode });
    });
  }).on('error', (err) => {
    res.status(500).json({ error: err.message });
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