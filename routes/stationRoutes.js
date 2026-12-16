
const express = require('express');
const router = express.Router();

const {
    getAllStations,
    getStationById,
    createStation,
    updateStation,
    updateStationStatus
} = require('../controllers/stationController');

const { verifyToken } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');

// Public routes
router.get('/', getAllStations);
router.get('/:id', getStationById);

// Administrator-only routes
router.post('/', verifyToken, requireRole('admin'), createStation);
router.put('/:id', verifyToken, requireRole('admin'), updateStation);
router.patch('/:id/status', verifyToken, requireRole('admin'), updateStationStatus);

module.exports = router;
