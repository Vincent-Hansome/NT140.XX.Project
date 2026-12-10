(() => {
  const api = window.MocApi;
  const e = api.escape;

  async function handleError(error, message) {
    message.textContent = error.message;
    if (error.status === 401) return location.assign('/login');
    if (error.status !== 403) return;
    try {
      const { role } = await api.request('/users/me');
      const home = api.homeForRole(role);
      if (role !== 'admin' && home !== location.pathname) location.replace(home);
    } catch (profileError) {
      if (profileError.status === 401) location.assign('/login');
    }
  }

  function connectSearch({ form, more, message, load }) {
    let query = '';
    let cursor = null;
    let busy = false;
    async function search({ append = false, clear = false } = {}) {
      if (busy) return;
      busy = true;
      more.disabled = true;
      const input = form.elements.query;
      for (const button of form.querySelectorAll('button')) button.disabled = true;
      if (clear) input.value = '';
      const nextQuery = append ? query : input.value.trim();
      message.textContent = 'Đang tải…';
      try {
        const result = await load(nextQuery, append ? cursor : null);
        query = nextQuery;
        cursor = result;
        more.hidden = cursor === null;
        message.textContent = '';
      } catch (error) {
        await handleError(error, message);
      } finally {
        busy = false;
        more.disabled = false;
        for (const button of form.querySelectorAll('button')) button.disabled = false;
      }
    }
    form.addEventListener('submit', event => { event.preventDefault(); search(); });
    form.addEventListener('reset', event => {
      event.preventDefault();
      if (!busy) {
        search({ clear: true });
        form.elements.query.focus();
      }
    });
    more.addEventListener('click', () => search({ append: true }));
    return search;
  }
  window.MocWorkspace = { connectSearch, handleError };

  const root = document.querySelector('[data-staff-workspace]');
  if (!root) return;
  const warehouse = root.dataset.workspace === 'warehouse';
  const list = root.querySelector('[data-workspace-results]');
  const message = root.querySelector('[data-workspace-message]');
  const roles = { user: 'Khách hàng', warehouse_manager: 'Quản lý kho', order_manager: 'Quản lý đơn hàng' };

  function warehouseRow(product) {
    return `<article class="workspace-record">
      <h2>${e(product.name)}</h2>
      <p>ID ${e(product.id)} · Tồn kho <strong data-stock-total>${e(product.stock)}</strong></p>
      <details data-stock-product="${e(product.id)}">
        <summary>Cập nhật tồn kho</summary>
        <form class="workspace-edit"></form>
        <p data-stock-message role="status"></p>
      </details>
    </article>`;
  }

  function accountRow(account) {
    const choices = Object.entries(roles).map(([value, label]) =>
      `<option value="${value}"${account.role === value ? ' selected' : ''}>${label}</option>`).join('');
    return `<article class="workspace-record"><h2>${e(account.name)}</h2><p>${e(account.email)}</p>
      <form class="workspace-edit" data-account-id="${e(account.id)}">
        <label>Vai trò <select name="role">${choices}</select></label>
        <button class="button button-dark" type="submit">Lưu vai trò</button>
        <p role="status"></p>
      </form></article>`;
  }

  async function loadStock(details) {
    const form = details.querySelector('form');
    const feedback = details.querySelector('[data-stock-message]');
    if (form.dataset.loading) return;
    form.dataset.loading = 'true';
    form.textContent = '';
    feedback.textContent = 'Đang tải tồn kho…';
    try {
      const { variants, revision } = await api.request('/products/' + details.dataset.stockProduct + '/stock');
      form.dataset.revision = revision;
      details.closest('article').querySelector('[data-stock-total]').textContent = variants.reduce((sum, v) => sum + v.stock, 0);
      form.innerHTML = variants.map(v => `<label>${e([v.size, v.color].filter(Boolean).join(' · ') || 'Biến thể gốc')}
        <input type="number" data-variant-id="${e(v.id)}" min="0" max="2147483647" step="1" required value="${e(v.stock)}">
        </label>`).join('') + '<button class="button button-dark" type="submit">Lưu tồn kho</button>';
      feedback.textContent = '';
    } catch (error) {
      await handleError(error, feedback);
    } finally {
      delete form.dataset.loading;
    }
  }

  if (warehouse) list.addEventListener('toggle', event => {
    const details = event.target;
    if (details.open && details.matches('[data-stock-product]') && !details.querySelector('button')) loadStock(details);
  }, true);

  list.addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.target;
    const button = form.querySelector('button[type="submit"]');
    if (!button || button.disabled) return;
    for (const control of form.elements) control.disabled = true;
    const details = form.closest('[data-stock-product]');
    const feedback = details ? details.querySelector('[data-stock-message]') : form.querySelector('[role="status"]');
    feedback.textContent = 'Đang lưu…';
    try {
      if (details) {
        const variants = Array.from(form.querySelectorAll('[data-variant-id]'), input =>
          ({ id: Number(input.dataset.variantId), stock: input.valueAsNumber }));
        await api.request('/products/' + details.dataset.stockProduct + '/stock', {
          method: 'PUT', body: JSON.stringify({ revision: form.dataset.revision, variants })
        });
        await loadStock(details);
        if (form.querySelector('button')) feedback.textContent = 'Đã lưu tồn kho.';
      } else {
        await api.request('/users/staff/' + form.dataset.accountId + '/role', {
          method: 'PATCH', body: JSON.stringify({ role: form.elements.role.value })
        });
        feedback.textContent = 'Đã lưu vai trò.';
      }
    } catch (error) {
      if (details && error.status === 409) {
        await loadStock(details);
        if (form.querySelector('button')) feedback.textContent = 'Tồn kho đã thay đổi. Kiểm tra số lượng mới trước khi lưu lại.';
      } else await handleError(error, feedback);
    } finally {
      for (const control of form.elements) control.disabled = false;
    }
  });

  connectSearch({
    form: root.querySelector('[data-workspace-search]'),
    more: root.querySelector('[data-workspace-more]'),
    message,
    async load(query, before) {
      const params = new URLSearchParams({ [warehouse ? 'q' : 'email']: query });
      if (before !== null) params.set('before', before);
      const { items, next } = await api.request((warehouse ? '/products/stock?' : '/users/staff?') + params);
      const markup = items.map(warehouse ? warehouseRow : accountRow).join('');
      if (before !== null) list.insertAdjacentHTML('beforeend', markup);
      else list.innerHTML = markup || '<p>Không tìm thấy kết quả.</p>';
      return next;
    }
  })();
})();
