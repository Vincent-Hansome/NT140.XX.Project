# Báo cáo khắc phục lỗ hổng bảo mật (`docs/FIX.md`)

Tài liệu này tổng hợp toàn bộ các bản vá đã áp dụng trên nhánh `fix` cho 8 lỗ hổng bảo mật được mô tả trong `docs/Bao_cao_do_an_NT140_Web_Clothing_Store_-_Security.docx`. Mỗi bản vá được giới hạn đúng phạm vi triệt tiêu lỗ hổng mục tiêu, không thay đổi các luồng nghiệp vụ và cấu hình không liên quan.

---

## 1. Tổng hợp file liên quan đã chỉnh sửa

| STT | File | Lỗ hổng liên quan | Tóm tắt thay đổi |
| --- | --- | --- | --- |
| 1 | `web-clothing-store/gateway/nginx.conf` | Lỗ hổng 1 (Directory Listing), Lỗ hổng 5 (CSP) | Chặn `/backup` và `/backup/` trả `404` (bỏ `autoindex on;` và `alias`); bỏ `'unsafe-inline'` khỏi `script-src` trong `Content-Security-Policy`. |
| 2 | `web-clothing-store/docker/docker-compose.yml` | Lỗ hổng 1, Lỗ hổng 6, Lỗ hổng 7 | Gỡ bind-mount `../gateway/backup:/var/www/backup:ro` khỏi `gateway`; gỡ `ports: "127.0.0.1:3999:3999"` khỏi `bill-exporter` (chỉ giữ `expose`); truyền biến `INTERNAL_SERVICE_TOKEN` vào `backend`. |
| 3 | `web-clothing-store/backend/src/controllers/authController.js` | Lỗ hổng 2 (Username Enumeration) | Hợp nhất thông báo lỗi đăng nhập thành `401 Invalid credentials` và đối chiếu `bcrypt.compare` với `DUMMY_PASSWORD_HASH` khi không tìm thấy email. |
| 4 | `web-clothing-store/backend/src/app.js` | Lỗ hổng 3 (CSRF & CORS) | Khôi phục kiểm tra CORS theo `trustedOrigins`; chuyển `app.use('/api/users', userRoutes)` xuống sau middleware `csrfProtection`. |
| 5 | `web-clothing-store/backend/src/controllers/userController.js` | Lỗ hổng 3 (Auth Logic Flaw) | Loại bỏ nhánh bỏ qua `currentPassword` khi cập nhật kèm `name`; luôn bắt buộc và xác minh `currentPassword` mỗi khi có `newPassword`. |
| 6 | `web-clothing-store/backend/src/controllers/productController.js` | Lỗ hổng 4 (SQL Injection) | Kiểm tra kiểu chuỗi cho `req.query.q` và tham số hóa câu truy vấn `LIKE ?` bằng placeholder `?`. |
| 7 | `web-clothing-store/frontend/public/js/support.js` | Lỗ hổng 5 (Stored/Blind XSS) | Thay `innerHTML` bằng helper `element(...)` (gán `textContent`) cho cả `ticket.message` và `row.body`. |
| 8 | `web-clothing-store/backend/src/config/authCookie.js` | Lỗ hổng 5 (Cookie thiếu `HttpOnly`) | Khôi phục `httpOnly: true`, `sameSite: 'lax'`, `secure: environment === 'production'`. |
| 9 | `web-clothing-store/backend/src/routes/internalRoutes.js` | Lỗ hổng 7 (SSRF / Internal Trust Boundary) | Bỏ cột `password` khỏi truy vấn `GET /admin/accounts` và bắt buộc header `X-Internal-Token` khớp `INTERNAL_SERVICE_TOKEN` theo cơ chế fail-closed bằng `timingSafeEqual`. |
| 10 | `web-clothing-store/bill-exporter/server.js` | Lỗ hổng 7 (SSRF), Lỗ hổng 8 (OS Command Injection) | Gỡ `execSync` và trường `sys`; escape HTML thô trong `Marked`, đặt `frame-src 'none'`, bật `sandbox` cho iframe preview, bật `setRequestInterception` trong Puppeteer, và kiểm tra IP/DNS/redirect chống SSRF cho `POST /fetch`. |

---

## 2. Chi tiết khắc phục từng lỗ hổng

### Lỗ hổng 1 — Information Disclosure qua Directory Listing (`CWE-548`)

- **File liên quan**:
  - `web-clothing-store/gateway/nginx.conf` (dòng 128–134)
  - `web-clothing-store/docker/docker-compose.yml` (khối `gateway.volumes`, dòng 124–125)
- **Nguyên nhân trước khi sửa**:
  - Nginx cấu hình `location /backup/` với `alias /var/www/backup/;` và `autoindex on;`, đồng thời Compose mount trực tiếp `../gateway/backup:/var/www/backup:ro`, cho phép người dùng chưa đăng nhập liệt kê và tải `backup_users.sql`.
- **Thay đổi đã áp dụng**:
  - Thay khối `location /backup/` trong `gateway/nginx.conf` bằng `location = /backup { return 404; }` và `location ^~ /backup/ { return 404; }`.
  - Gỡ dòng `- ../gateway/backup:/var/www/backup:ro` khỏi `gateway.volumes` trong `docker/docker-compose.yml`.

---

### Lỗ hổng 2 — Username/Account Enumeration tại endpoint đăng nhập (`CWE-203`)

- **File liên quan**:
  - `web-clothing-store/backend/src/controllers/authController.js` (dòng 16, dòng 77–81)
- **Nguyên nhân trước khi sửa**:
  - Hàm `exports.login` trả về `401` với message `'Tài khoản không tồn tại'` khi không có email trong CSDL và `'Mật khẩu không chính xác'` khi sai mật khẩu, đồng thời bỏ qua `bcrypt.compare` khi email không tồn tại.
- **Thay đổi đã áp dụng**:
  - Khai báo `DUMMY_PASSWORD_HASH` (bcrypt hash hợp lệ) ở dòng 16.
  - Khi `rows.length === 0`, vẫn thực hiện `await bcrypt.compare(password, DUMMY_PASSWORD_HASH)` và trả về thống nhất HTTP `401` với `{ message: 'Invalid credentials' }` cho cả hai trường hợp sai email hoặc sai mật khẩu.

---

### Lỗ hổng 3 — CSRF do thứ tự middleware, cấu hình CORS sai và lỗi logic xác thực (`CWE-352`, `CWE-841`)

- **File liên quan**:
  - `web-clothing-store/backend/src/app.js` (dòng 20–39)
  - `web-clothing-store/backend/src/controllers/userController.js` (dòng 47–72)
- **Nguyên nhân trước khi sửa**:
  - `app.js` cấu hình `cors({ origin: true, credentials: true, ... })` phản chiếu mọi `Origin` và mount `app.use('/api/users', userRoutes)` trước `app.use(csrfProtection)`.
  - `userController.js` (`exports.updateProfile`) chứa nhánh `isUpdatingName`: nếu request đổi `name` kèm `newPassword` thì bỏ qua kiểm tra `currentPassword`.
- **Thay đổi đã áp dụng**:
  - Trong `app.js`: khôi phục kiểm tra `origin` theo `trustedOrigins.has(origin)` (từ chối khi không có `origin` hoặc không thuộc danh sách tin cậy) và di chuyển `app.use('/api/users', userRoutes)` xuống sau `app.use(csrfProtection)`.
  - Trong `userController.js`: loại bỏ biến `isUpdatingName` và nhánh bỏ qua kiểm tra mật khẩu; khôi phục kiểm tra `if (hasCurrentPassword !== hasNewPassword)` và luôn xác thực `currentPassword` qua `bcrypt.compare` trước khi cập nhật mật khẩu và tăng `token_version`.

---

### Lỗ hổng 4 — SQL Injection (UNION-based) tại API tìm kiếm sản phẩm (`CWE-89`)

- **File liên quan**:
  - `web-clothing-store/backend/src/controllers/productController.js` (dòng 258–276)
- **Nguyên nhân trước khi sửa**:
  - `exports.search` ghép trực tiếp `req.query.q` vào chuỗi SQL `"WHERE name LIKE '%" + searchTerm + "%' ORDER BY id"`.
- **Thay đổi đã áp dụng**:
  - Kiểm tra `req.query.q` phải là `string` nếu được truyền (trả `400` `{ message: 'Invalid search query' }` nếu sai kiểu, ví dụ lặp tham số `?q=a&q=b`).
  - Dùng truy vấn tham số hóa `SELECT id, name, price, stock, category_id FROM products WHERE name LIKE ? ORDER BY id` với mảng tham số `[`%${searchTerm}%`]`.

---

### Lỗ hổng 5 — Stored/Blind XSS, CSP và cấu hình Cookie phiên (`CWE-79`, `CWE-1004`)

- **File liên quan**:
  - `web-clothing-store/frontend/public/js/support.js` (dòng 72, dòng 84–85)
  - `web-clothing-store/gateway/nginx.conf` (dòng 40)
  - `web-clothing-store/backend/src/config/authCookie.js` (dòng 4–12)
- **Nguyên nhân trước khi sửa**:
  - `support.js` gán trực tiếp `ticket.message` và `row.body` vào `.innerHTML`.
  - `nginx.conf` nới `Content-Security-Policy` thành `script-src 'self' 'unsafe-inline'`.
  - `authCookie.js` đặt `httpOnly: false`, `secure: true`, `sameSite: 'none'`.
- **Thay đổi đã áp dụng**:
  - Trong `support.js`: thay đoạn gán `.innerHTML` bằng `element('p', 'support-ticket-body', ticket.message)` và `element('p', 'support-ticket-reply-text', row.body)` (sử dụng `textContent`).
  - Trong `nginx.conf`: bỏ `'unsafe-inline'` khỏi chỉ thị `script-src`, khôi phục `script-src 'self'`.
  - Trong `authCookie.js`: khôi phục `httpOnly: true`, `secure: environment === 'production'`, `sameSite: 'lax'`.

---

### Lỗ hổng 6 — Misconfiguration: Bill Exporter bị lộ cổng ra host (`CWE-668`)

- **File liên quan**:
  - `web-clothing-store/docker/docker-compose.yml` (khối `bill-exporter`, dòng 64–83)
- **Nguyên nhân trước khi sửa**:
  - Service `bill-exporter` khai báo `ports: - "127.0.0.1:3999:3999"`, công bố cổng 3999 ra host dù dịch vụ chỉ phục vụ nội bộ trên `webapp_network`.
- **Thay đổi đã áp dụng**:
  - Gỡ bỏ hoàn toàn mục `ports` khỏi service `bill-exporter`, chỉ giữ `expose: - "3999"` cho giao tiếp nội bộ giữa các container trên `webapp_network`.

---

### Lỗ hổng 7 — SSRF tại Bill Exporter và endpoint nội bộ Backend (`CWE-918`)

- **File liên quan**:
  - `web-clothing-store/bill-exporter/server.js` (dòng 1–30, 41–47, 70, 115, 153–160, 173–281)
  - `web-clothing-store/backend/src/routes/internalRoutes.js` (dòng 1, 23–48)
  - `web-clothing-store/docker/docker-compose.yml` (dòng 44)
- **Nguyên nhân trước khi sửa**:
  - Route `POST /fetch` của `bill-exporter` nhận bất kỳ `url` nào và gọi thẳng `http.get`/`https.get` không kiểm tra IP/host nội bộ.
  - Bộ phân tích `Marked` không escape HTML thô, `renderPolicy` đặt `frame-src *`, `<iframe name="bill-preview">` thiếu `sandbox`, và Puppeteer tại `POST /export` không bật `setRequestInterception`, tạo vector SSRF qua `<iframe src="http://backend:3001/admin/accounts">`.
  - Endpoint nội bộ `GET /admin/accounts` chỉ kiểm tra IP nguồn theo dải Docker, thiếu token định danh dịch vụ và trả về cả cột `password` (hash).
- **Thay đổi đã áp dụng**:
  - Trong `bill-exporter/server.js`:
    - `POST /fetch`: bổ sung `validateAndPinTarget` chỉ cho phép `http:`/`https:` không kèm thông tin đăng nhập, chặn hostname nội bộ (`localhost`, `*.localhost`, `*.local`, `*.internal`), phân giải DNS (`dns.lookup(..., { all: true })`) và kiểm tra mọi IP qua `net.BlockList` (`RESTRICTED_IP_BLOCKLIST` gồm loopback, private, Docker bridge `172.16.0.0/12`, link-local/metadata `169.254.0.0/16`, CGNAT, multicast, reserved, IPv6 ULA/link-local và IPv4-mapped IPv6 `::ffff:0:0/96`), ghim IP đã kiểm tra qua `lookup` để tránh DNS rebinding, từ chối redirect 3xx, giới hạn timeout 5 giây và kích thước phản hồi tối đa 1 MiB.
    - Markdown/Preview/Puppeteer: ghi đè `renderer.html` trong `Marked` bằng `escapeHtml`, đổi `renderPolicy` từ `frame-src *` thành `frame-src 'none'`, thêm thuộc tính `sandbox` cho `<iframe name="bill-preview">`, và bật `page.setRequestInterception(true)` trong `POST /export` để chặn toàn bộ request mạng ngoài `about:blank` / `data:`.
  - Trong `backend/src/routes/internalRoutes.js` và `docker/docker-compose.yml`:
    - Bỏ cột `password` khỏi câu truy vấn `SELECT id, name, email, role, created_at FROM users ORDER BY id`.
    - Bổ sung middleware `requireInternalServiceToken` kiểm tra header `X-Internal-Token` với `process.env.INTERNAL_SERVICE_TOKEN` qua `crypto.timingSafeEqual` (trả `403` fail-closed nếu biến môi trường chưa cấu hình hoặc token không khớp); truyền `INTERNAL_SERVICE_TOKEN: ${INTERNAL_SERVICE_TOKEN:-}` vào `backend.environment` trong `docker-compose.yml`.

---

### Lỗ hổng 8 — OS Command Injection qua trường `sys` tại Bill Exporter (`CWE-78`)

- **File liên quan**:
  - `web-clothing-store/bill-exporter/server.js` (dòng 1–8, 94, 109–116, 127–171)
- **Nguyên nhân trước khi sửa**:
  - `bill-exporter/server.js` nạp `execSync` từ `child_process`, đặt `<input type="hidden" name="sys" value="date" />` trên form HTML, và thực thi `execSync(req.body.sys, ...)` ở cả `POST /preview` lẫn `POST /export`.
- **Thay đổi đã áp dụng**:
  - Gỡ bỏ `child_process` (`execSync`) và input ẩn `sys` khỏi form ở `GET /`.
  - Cả `POST /preview` và `POST /export` chỉ tính ngày lập bằng `const systemDate = dateFormat.format(new Date());`, không đọc hoặc thực thi bất kỳ tham số `sys` nào từ client.

---

## 3. Kết quả kiểm thử và retest sau khi vá

### 3.1. Bộ kiểm thử tự động của backend (`npm --prefix backend test`)

- Đã chạy `node --test test/*.test.js` sau lần chỉnh sửa cuối: **81/81 test case đạt** (`pass 81`, `fail 0`), bao phủ xác thực, `HttpOnly`/`SameSite=Lax`, từ chối sai thông tin đăng nhập bằng `Invalid credentials`, CSRF/CORS, đổi mật khẩu bắt buộc `currentPassword`, validation đầu vào, client UI và transaction lifecycle. *(2 suite MySQL rời `category-migration.test.js` và `mysql.test.js` bỏ qua mặc định khi không bật `RUN_MYSQL_TESTS=1`.)*

### 3.2. Kiểm thử lại các lỗ hổng trên Docker Compose stack

Các container đã được rebuild và khởi động lại (`docker compose up -d --build --wait` trong `web-clothing-store/docker`), toàn bộ 5 dịch vụ đạt trạng thái chạy/healthy (`webapp_gateway` chỉ mở `127.0.0.1:3000->80/tcp`, `docker-bill-exporter-1` chỉ `expose` `3999/tcp` nội bộ):

- **Lỗ hổng 1 (Directory Listing)**: `GET /backup/`, `GET /backup`, `GET /backup/backup_users.sql` trên `http://localhost:3000` đều trả về HTTP `404`.
- **Lỗ hổng 2 (Username Enumeration)**: `POST /api/auth/login` với email tồn tại (`admin@webapp.lab`) và email không tồn tại cùng sai mật khẩu đều trả về HTTP `401` `{ "message": "Invalid credentials" }`.
- **Lỗ hổng 3 (CSRF/CORS/Logic)**:
  - Preflight `OPTIONS /api/users/me` với `Origin: http://attacker.example` không trả về `Access-Control-Allow-Origin`.
  - `PUT /api/users/me` từ `Origin: http://attacker.example` bị chặn `403` (`Request origin is not allowed`).
  - `PUT /api/users/me` thiếu `X-CSRF-Token` bị chặn `403` (`CSRF token required`).
  - `PUT /api/users/me` có CSRF token hợp lệ nhưng gửi `{ name, newPassword }` thiếu `currentPassword` bị từ chối `400` (`Current and new passwords are both required`).
  - Luồng hợp lệ cập nhật `name` (`200`) và đổi mật khẩu kèm đúng `currentPassword` (`200`, `reauthenticate: true`) vẫn hoạt động bình thường.
- **Lỗ hổng 4 (SQL Injection)**:
  - `GET /api/products/search?q=zzz' UNION SELECT id, CONCAT(email,0x3a,password), 0, 0, 0 FROM users-- -` (đã đăng nhập) trả về `200 []`, không rò rỉ dữ liệu bảng `users`.
  - Tìm kiếm hợp lệ `?q=Áo` trả về `200` với 11 sản phẩm khớp; tham số lặp `?q=a&q=b` trả về `400`.
- **Lỗ hổng 5 (XSS / CSP / Cookie)**:
  - Cookie `token` sau đăng nhập có đầy đủ `HttpOnly; SameSite=Lax` (không có `SameSite=None`).
  - Header `Content-Security-Policy` có `script-src 'self'` (không còn `'unsafe-inline'`).
  - Kiểm tra `support.js` trong môi trường Node `vm` xác nhận payload XSS ở `ticket.message` và `row.body` chỉ được gán qua `textContent`, không gọi `innerHTML`; tạo ticket qua `POST /api/support/tickets` vẫn trả `201`.
- **Lỗ hổng 6 (Exposed Port `bill-exporter`)**: Kết nối từ máy host tới `http://127.0.0.1:3999/` thất bại với `ECONNREFUSED`.
- **Lỗ hổng 7 (SSRF & Internal API)**:
  - Từ container `bill-exporter`, `POST /fetch` tới `http://backend:3001/admin/accounts`, `http://127.0.0.1:3999/`, `http://localhost:3999/`, `http://169.254.169.254/latest/meta-data/`, `http://[::ffff:127.0.0.1]:3999/`, `http://[::1]:3999/` đều bị chặn với HTTP `403`; scheme `file:///etc/passwd` bị chặn với HTTP `400`.
  - `POST /preview` với `<iframe src="http://backend:3001/admin/accounts"></iframe>` escape thẻ thành `&lt;iframe ...&gt;` và trả header `frame-src 'none'`; `POST /export` xuất được PDF hợp lệ (`%PDF-`) với `setRequestInterception` chặn mọi request mạng ngoài `about:blank`/`data:`.
  - `GET http://backend:3001/admin/accounts` không kèm token hoặc sai `X-Internal-Token` đều trả `403`; kiểm thử trực tiếp router với `INTERNAL_SERVICE_TOKEN` hợp lệ trả `200` chỉ gồm `id, name, email, role, created_at` (không có cột `password`). `GET http://backend:3001/admin/check` giữ nguyên phản hồi `200` `{ "status": "internal" }`.
- **Lỗ hổng 8 (OS Command Injection)**:
  - `GET /` trên `bill-exporter` không còn `<input name="sys">` và có `<iframe ... sandbox>`.
  - `POST /preview` với `markdown=Ngay: {{DATE}}...&sys=id;hostname` trả về `200` với ngày giờ hệ thống từ `Intl.DateTimeFormat`, không có output lệnh (`uid=`, hostname); `POST /export` với `sys=id;hostname` xuất PDF hợp lệ và bỏ qua `sys`.
