const express = require('express');
const router = express.Router();

const { listAccounts, createAccount, updateAccount } = require('../controllers/accountController');
const { verifyToken } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');

router.use(verifyToken, requireRole('admin'));
router.get('/', listAccounts);
router.post('/', createAccount);
router.put('/:id', updateAccount);

module.exports = router;
