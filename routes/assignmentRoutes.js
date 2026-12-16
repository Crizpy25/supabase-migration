
const express = require('express');
const router = express.Router();

const {
    assignIncident,
    getMyAssignments,
    updateAssignmentStatus
} = require('../controllers/assignmentController');

const { verifyToken } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');

// Dispatcher: assign incidents
router.post(
    '/',
    verifyToken,
    requireRole('dispatcher'),
    assignIncident
);

// Responder: retrieve assigned incidents
router.get(
    '/my',
    verifyToken,
    requireRole('responder'),
    getMyAssignments
);

// Responder: update assignment status
router.patch(
    '/:id/status',
    verifyToken,
    requireRole('responder'),
    updateAssignmentStatus
);

module.exports = router;
