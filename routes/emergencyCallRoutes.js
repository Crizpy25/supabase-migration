
const express = require('express');
const router = express.Router();

const {
    createEmergencyCall,
    getAllEmergencyCalls,
    acceptEmergencyCall,
    updateEmergencyCallStatus
} = require('../controllers/emergencyCallController');

const { verifyToken } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');

// Admin and dispatcher can view emergency calls
router.get(
    '/',
    verifyToken,
    requireRole('admin', 'dispatcher'),
    getAllEmergencyCalls
);

// Dispatcher accepts an emergency call
router.patch(
    '/:id/accept',
    verifyToken,
    requireRole('dispatcher'),
    acceptEmergencyCall
);

// Admin and dispatcher can update call status
router.patch(
    '/:id/status',
    verifyToken,
    requireRole('admin', 'dispatcher'),
    updateEmergencyCallStatus
);

router.post(
    '/',
    verifyToken,
    createEmergencyCall
);

module.exports = router;
