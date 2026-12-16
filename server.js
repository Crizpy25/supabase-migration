
const express = require('express');
const cors = require('cors');
require('dotenv').config();

const { connectDB } = require('./config/db');
const authRoutes = require('./routes/authRoutes');
const incidentRoutes = require('./routes/incidentRoutes');
const assignmentRoutes = require('./routes/assignmentRoutes');
const emergencyCallRoutes = require('./routes/emergencyCallRoutes');
const stationRoutes = require('./routes/stationRoutes');
const activityLogRoutes = require('./routes/activityLogRoutes');
const accountRoutes = require('./routes/accountRoutes');

const app = express();

app.use(cors());
app.use(express.json());

// Main API route
app.get('/', (req, res) => {
    res.json({
        message: 'SafeZone Backend API is running!',
        status: 'success'
    });
});

// Authentication routes
app.use('/api/auth', authRoutes);

// Incident routes
app.use('/api/incidents', incidentRoutes);

// Incident assignment routes
app.use('/api/assignments', assignmentRoutes);

app.use('/api/emergency-calls', emergencyCallRoutes);

app.use('/api/stations', stationRoutes);

app.use('/api/accounts', accountRoutes);
app.use('/api/activity-logs', activityLogRoutes);

const PORT = process.env.PORT || 3000;

const startServer = async () => {
    try {
        await connectDB();

        app.listen(PORT, () => {
            console.log(`SafeZone API running on port ${PORT}`);
        });
    } catch (error) {
        console.error('Unable to start SafeZone backend.');
        process.exit(1);
    }
};

startServer();

