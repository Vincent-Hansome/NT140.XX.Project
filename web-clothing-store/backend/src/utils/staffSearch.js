const { isValidId } = require('../middlewares/idValidationMiddleware');
const { BusinessError } = require('./transaction');

function contains(text) {
  return '%' + text.replace(/[!%_]/g, '!$&') + '%';
}

function staffSearch({ q = '', before }, orderNumber = false) {
  if (typeof q !== 'string' || q.length > 120 || (before !== undefined && !isValidId(before))) {
    throw new BusinessError(400, 'Từ khóa hoặc vị trí trong danh sách không hợp lệ.');
  }
  const term = q.trim();
  const numeric = (orderNumber ? /^(?:MC-)?(\d+)$/i : /^(\d+)$/).exec(term);
  const name = term.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd');
  const orderCode = orderNumber && /^MC-/i.test(term);
  return {
    before: Number(before ?? 2147483648),
    id: numeric && Number(numeric[1]) <= 2147483647 ? Number(numeric[1]) : 0,
    namePattern: name && !orderCode ? contains(name) : '',
    emailPattern: term && !orderCode ? contains(term) : '',
    term
  };
}

// The column is fixed by the controller. Bind the combining-mark pattern and then the search pattern.
function nameMatches(column) {
  return "REGEXP_REPLACE(REPLACE(REPLACE(" + column +
    ", 'Đ', 'D'), 'đ', 'd'), ?, '') COLLATE utf8mb4_0900_ai_ci LIKE ? ESCAPE '!'";
}

module.exports = { staffSearch, nameMatches, combiningMarks: '\\p{M}+' };
