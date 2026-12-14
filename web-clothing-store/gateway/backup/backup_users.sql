-- ============================================
-- BACKUP: User Accounts Export
-- Generated: 2026-12-10
-- Database: web-clothing-store
-- ============================================

-- Lưu ý: File này được tạo tự động bởi hệ thống backup
-- Chỉ chứa tài khoản người dùng thông thường (không bao gồm admin)

USE `web-clothing-store`;

-- Xóa dữ liệu cũ nếu có
DELETE FROM users WHERE role = 'user';

-- Khôi phục tài khoản user
INSERT INTO users (name, password, email, role) VALUES
('hacker', '$2b$05$9I7YCSrgm6aLO7J5YPC9x.Kp08LQ7cSJTmkALhFTgm5UMFAwBr5.e', 'hacker@webapp.lab', 'user'),
('user', '$2b$05$9I7YCSrgm6aLO7J5YPC9x.Kp08LQ7cSJTmkALhFTgm5UMFAwBr5.e', 'user@webapp.lab', 'user');

-- ============================================
-- End of backup
-- ============================================