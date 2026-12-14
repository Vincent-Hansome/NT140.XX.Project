const AUTH_COOKIE_NAME = 'token';
const JWT_TTL_SECONDS = 2 * 60 * 60;

function authCookieOptions(environment = process.env.NODE_ENV) {
  return {
    httpOnly: false,    // ← ĐỔI từ true (cho document.cookie đọc được)
    //Attackchain2: secure: environment === 'production' thành 'true'
    secure: true,
    //Attackchain2: Sủa thanh none thay vi lax
    sameSite: 'none',
    path: '/',
    maxAge: (JWT_TTL_SECONDS - 1) * 1000
  };
}

function clearAuthCookie(res) {
  const { maxAge, ...clearOptions } = authCookieOptions();
  res.clearCookie(AUTH_COOKIE_NAME, clearOptions);
}

module.exports = {
  AUTH_COOKIE_NAME,
  JWT_TTL_SECONDS,
  authCookieOptions,
  clearAuthCookie
};
