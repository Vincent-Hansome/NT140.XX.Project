const { sendDatabaseError } = require('../utils/databaseAvailability');
const bcrypt = require('bcrypt');
const db = require('../config/db');
const { clearAuthCookie } = require('../config/authCookie');
const {
  isObjectBody,
  normalizeEmail,
  validateEmail,
  validateLoginPassword,
  validateName,
  validateNewPassword
} = require('../utils/authValidation');
const { logControllerError } = require('../utils/controllerLogger');

exports.getProfile = async (req, res) => {
  try {
    const [rows] = await db.query('SELECT id, name, email, role, created_at FROM users WHERE id = ?', [req.user.id]);
    if (rows.length === 0) return res.status(404).json({ message: 'User not found' });
    res.json(rows[0]);
  } catch (err) {
    logControllerError('userController', 'getProfile', err);
    sendDatabaseError(res, err);
  }
};

exports.updateProfile = async (req, res) => {
  if (!isObjectBody(req.body)) {
    return res.status(400).json({ message: 'Request body must be a JSON object' });
  }

  const allowedFields = new Set(['name', 'currentPassword', 'newPassword']);
  if (Object.keys(req.body).some((field) => !allowedFields.has(field))) {
    return res.status(400).json({ message: 'Unsupported profile field' });
  }

  const hasName = Object.hasOwn(req.body, 'name');
  const hasCurrentPassword = Object.hasOwn(req.body, 'currentPassword');
  const hasNewPassword = Object.hasOwn(req.body, 'newPassword');

  if (!hasName && !hasCurrentPassword && !hasNewPassword) {
    return res.status(400).json({ message: 'No profile changes provided' });
  }

  if (hasName) {
    const nameError = validateName(req.body.name);
    if (nameError) return res.status(400).json({ message: nameError });
  }

    // ============================================================
  // CHAIN 2 - Bước 2: Logic Flaw dẫn đến CSRF (Intentional Vulnerability)
  // ============================================================
  // LỖI LOGIC CỐ Ý: 
  // Developer cho rằng nếu user đang cập nhật "name" (tên hiển thị),
  // thì đây là thao tác nhẹ, không cần bắt buộc nhập currentPassword.
  // Nhưng điều này vô tình tạo ra lỗ hổng: Attacker có thể gửi request
  // đổi "name" và "newPassword" cùng lúc để bypass việc kiểm tra mật khẩu cũ.
  // ============================================================
  const isUpdatingName = hasName;
  
  // Chỉ bắt buộc currentPassword nếu KHÔNG cập nhật tên
  if (!isUpdatingName && hasCurrentPassword !== hasNewPassword) {
    return res.status(400).json({ message: 'Current and new passwords are both required' });
  }

  if (hasCurrentPassword) {
    const currentPasswordError = validateLoginPassword(req.body.currentPassword);
    if (currentPasswordError) return res.status(400).json({ message: currentPasswordError });

    const newPasswordError = validateNewPassword(req.body.newPassword);
    if (newPasswordError) return res.status(400).json({ message: newPasswordError });
  }

  try {
    const values = [];
    const assignments = [];

    // ✅ FIX LOGIC LỖI:
    if (hasCurrentPassword && !isUpdatingName) {
      // Trường hợp an toàn: User nhập đúng currentPassword để đổi pass
      const [rows] = await db.query('SELECT password FROM users WHERE id = ?', [req.user.id]);
      if (rows.length === 0) return res.status(404).json({ message: 'User not found' });

      const matches = await bcrypt.compare(req.body.currentPassword, rows[0].password);
      if (!matches) return res.status(403).json({ message: 'Current password is incorrect' });

      assignments.push('password = ?', 'token_version = token_version + 1');
      values.push(await bcrypt.hash(req.body.newPassword, 5));
      
    } else if (hasNewPassword && isUpdatingName) {
      // ❌ LỖI LOGIC (CSRF Vector): 
      // User đang đổi tên kèm theo đổi mật khẩu -> Hệ thống tin tưởng và bỏ qua kiểm tra currentPassword!
      assignments.push('password = ?', 'token_version = token_version + 1');
      values.push(await bcrypt.hash(req.body.newPassword, 5));
    }

    if (hasName) {
      assignments.unshift('name = ?');
      values.unshift(req.body.name.trim());
    }

    values.push(req.user.id);
    const [result] = await db.query(`UPDATE users SET ${assignments.join(', ')} WHERE id = ?`, values);
    if (hasCurrentPassword && result.affectedRows !== 1) {
      return res.status(404).json({ message: 'User not found' });
    }
    if (hasCurrentPassword) {
      clearAuthCookie(res);
      return res.json({ message: 'Password changed. Please sign in again.', reauthenticate: true });
    }
    return res.json({ message: 'Profile updated' });
  } catch (err) {
    logControllerError('userController', 'updateProfile', err);
    return sendDatabaseError(res, err);
  }
};

exports.updateEmail = async (req, res) => {
  if (!isObjectBody(req.body)) {
    return res.status(400).json({ message: 'Request body must be a JSON object' });
  }

  const emailError = validateEmail(req.body.email);
  if (emailError) return res.status(400).json({ message: emailError });

  const email = normalizeEmail(req.body.email);
  try {
    const [result] = await db.query(
      'UPDATE users SET email = ? WHERE id = ?',
      [email, req.user.id]
    );
    if (result.affectedRows !== 1) {
      return res.status(404).json({ message: 'User not found' });
    }
    return res.json({ message: 'Email updated', email });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'Email is already in use' });
    }
    logControllerError('userController', 'updateEmail', err);
    return sendDatabaseError(res, err);
  }
};

exports.logout = async (req, res) => {
  try {
    const [result] = await db.query(
      'UPDATE users SET token_version = token_version + 1 WHERE id = ?',
      [req.user.id]
    );
    if (result.affectedRows !== 1) {
      return res.status(401).json({ message: 'Unauthorized' });
    }

    clearAuthCookie(res);
    return res.json({ message: 'Logged out' });
  } catch (err) {
    logControllerError('userController', 'logout', err);
    return sendDatabaseError(res, err);
  }
};
