const { timingSafeEqual } = require('node:crypto');
const { BlockList, isIP } = require('node:net');
const express = require('express');
const db = require('../config/db');
const { logControllerError } = require('../utils/controllerLogger');

const router = express.Router();
const internalAddresses = new BlockList();
internalAddresses.addAddress('127.0.0.1');
internalAddresses.addSubnet('172.16.0.0', 12);

function requireInternal(req, res, next) {
  const address = req.socket.remoteAddress;
  const version = isIP(address);
  res.set('Cache-Control', 'no-store');

  if (!version || !internalAddresses.check(address, version === 6 ? 'ipv6' : 'ipv4')) {
    return res.status(403).json({ status: 'forbidden' });
  }
  next();
}

function requireInternalServiceToken(req, res, next) {
  const expectedToken = process.env.INTERNAL_SERVICE_TOKEN;
  const providedToken = req.get('X-Internal-Token');
  if (
    typeof expectedToken !== 'string' ||
    expectedToken.length === 0 ||
    typeof providedToken !== 'string' ||
    providedToken.length !== expectedToken.length ||
    !timingSafeEqual(Buffer.from(providedToken), Buffer.from(expectedToken))
  ) {
    return res.status(403).json({ status: 'forbidden' });
  }
  next();
}

router.get('/accounts', requireInternal, requireInternalServiceToken, async (req, res) => {
  try {
    const [rows] = await db.query(
      'SELECT id, name, email, role, created_at FROM users ORDER BY id'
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