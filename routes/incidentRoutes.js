
const express = require('express');
const router = express.Router();

const {
    getAllIncidents,
    createIncident,
    updateIncidentStatus
} = require('../controllers/incidentController');

const { verifyToken } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');

// View all incidents (admin and dispatcher only)
router.get(
    '/',
    verifyToken,
    requireRole('admin', 'dispatcher'),
    getAllIncidents
);

// Submit an incident (authenticated users for now)
router.post('/', verifyToken, createIncident);

// Update incident status (admin and dispatcher only)
router.patch(
    '/:id/status',
    verifyToken,
    requireRole('admin', 'dispatcher'),
    updateIncidentStatus
);

module.exports = router;
