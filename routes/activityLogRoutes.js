
const express = require('express');
const router = express.Router();

const {
    getAllActivityLogs,
    getActivityLogsByActor
} = require('../controllers/activityLogController');

const { verifyToken } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');

// Administrator-only routes
router.get('/', verifyToken, requireRole('admin'), getAllActivityLogs);

router.get('/actor/:actor_id', verifyToken, requireRole('admin'), getActivityLogsByActor);

module.exports = router;
