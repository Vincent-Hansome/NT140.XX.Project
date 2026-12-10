const { sendDatabaseError } = require('../utils/databaseAvailability');
const bcrypt = require('bcrypt');
const db = require('../config/db');
const { clearAuthCookie } = require('../config/authCookie');
const {
  isObjectBody,
  validateLoginPassword,
  validateName,
  validateNewPassword
} = require('../utils/authValidation');
const { logControllerError } = require('../utils/controllerLogger');
const { isValidId } = require('../middlewares/idValidationMiddleware');

const staffRoles = ['user', 'warehouse_manager', 'order_manager'];

exports.listStaffAccounts = async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { before, email = '' } = req.query;
  if ((before !== undefined && !isValidId(before)) || typeof email !== 'string' || email.length > 100) {
    return res.status(400).json({ message: 'Email hoặc vị trí trong danh sách không hợp lệ.' });
  }
  try {
    const params = [...staffRoles, Number(before ?? 2147483648)];
    const exactEmail = email.trim();
    if (exactEmail) params.push(exactEmail);
    const [rows] = await db.query('SELECT id, name, email, role FROM users ' +
      'WHERE role IN (?, ?, ?) AND id < ? ' + (exactEmail ? 'AND email = ? ' : '') +
      'ORDER BY id DESC LIMIT 51', params);
    const items = rows.slice(0, 50);
    res.json({ items, next: rows.length > 50 ? items.at(-1).id : null });
  } catch (err) {
    logControllerError('userController', 'listStaffAccounts', err);
    sendDatabaseError(res, err);
  }
};

exports.setStaffRole = async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!isObjectBody(req.body) || Object.keys(req.body).length !== 1 || !staffRoles.includes(req.body.role)) {
    return res.status(400).json({ message: 'Role nghiệp vụ không hợp lệ.' });
  }
  try {
    const [result] = await db.query('UPDATE users SET role = ? WHERE id = ? AND role IN (?, ?, ?)',
      [req.body.role, req.params.id, ...staffRoles]);
    if (!result.affectedRows) return res.status(404).json({ message: 'Không tìm thấy tài khoản có thể phân quyền.' });
    res.json({ role: req.body.role });
  } catch (err) {
    logControllerError('userController', 'setStaffRole', err);
    sendDatabaseError(res, err);
  }
};

exports.getProfile = async (req, res) => {
  res.set('Cache-Control', 'no-store');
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

  if (hasCurrentPassword !== hasNewPassword) {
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

    if (hasCurrentPassword) {
      const [rows] = await db.query('SELECT password FROM users WHERE id = ?', [req.user.id]);
      if (rows.length === 0) return res.status(404).json({ message: 'User not found' });

      const matches = await bcrypt.compare(req.body.currentPassword, rows[0].password);
      if (!matches) return res.status(403).json({ message: 'Current password is incorrect' });

      assignments.push('password = ?', 'token_version = token_version + 1');
      values.push(await bcrypt.hash(req.body.newPassword, 10));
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
