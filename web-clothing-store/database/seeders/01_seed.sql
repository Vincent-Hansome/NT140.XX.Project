USE `web-clothing-store`;

-- =========================
-- USERS
-- =========================
-- Dùng REPLACE INTO để ghi đè nếu tài khoản đã tồn tại
REPLACE INTO users (name, password, email, role)
VALUES
(
    'admin',
    '$2b$05$9I7YCSrgm6aLO7J5YPC9x.Kp08LQ7cSJTmkALhFTgm5UMFAwBr5.e',
    'admin@webapp.lab',
    'admin'
),
(
    'hacker',
    '$2b$05$9I7YCSrgm6aLO7J5YPC9x.Kp08LQ7cSJTmkALhFTgm5UMFAwBr5.e',
    'hacker@webapp.lab',
    'user'
),
(
    'user',
    '$2b$05$9I7YCSrgm6aLO7J5YPC9x.Kp08LQ7cSJTmkALhFTgm5UMFAwBr5.e',
    'user@webapp.lab',
    'user'
);