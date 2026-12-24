const { BlockList, isIP } = require('node:net');
const express = require('express');
const db = require('../config/db');
const { logControllerError } = require('../utils/controllerLogger');

const router = express.Router();
const internalAddresses = new BlockList();
internalAddresses.addAddress('127.0.0.1');
internalAddresses.addAddress('::1', 'ipv6');
internalAddresses.addSubnet('172.16.0.0', 12);

function requireInternal(req, res, next) {
  const address = req.socket.remoteAddress;
  const version = isIP(address);
  res.set('Cache-Control', 'no-store');

  if (!version || !internalAddresses.check(address, version === 6 ? 'ipv6' : 'ipv4')) {
    return res
      .status(403)
      .type('text/plain')
      .send('403 forbidden, this page can only be seen internally (localhost:3001/admin/accounts)');
  }
  next();
}

// AttackChain3 - M2 (SSRF) - trả cả password hash trong endpoint internal (quên least privilege)
router.get('/accounts', requireInternal, async (req, res) => {
  try {
    const [rows] = await db.query(
      'SELECT id, name, email, password, role, created_at FROM users ORDER BY id'
    );
    res.json({ total: rows.length, accounts: rows });
  } catch (error) {
    logControllerError('internalRoutes', 'accounts', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/check', requireInternal, (req, res) => {
  res.json({ status: 'internal' });
});

module.exports = router;