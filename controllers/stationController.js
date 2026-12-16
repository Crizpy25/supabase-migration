
const { randomUUID } = require('crypto');
const { sql } = require('../config/db');

// Record an activity without interrupting the main operation
const logActivity = async (
    user,
    action,
    description,
    metadata = '{}'
) => {
    try {
        if (!user) {
            console.error('Activity logging skipped: No authenticated user.');
            return;
        }

        await sql.query`
            INSERT INTO dbo.activity_logs (
                id,
                actor_id,
                actor_name,
                actor_role,
                action,
                category,
                description,
                target_type,
                target_id,
                metadata,
                created_at
            )
            VALUES (
                ${randomUUID()},
                ${user.id},
                ${user.fullname || user.username || 'Unknown'},
                ${user.role},
                ${action},
                'station_management',
                ${description},
                'station',
                NULL,
                ${metadata},
                ${new Date().toISOString()}
            )
        `;

        console.log('Station activity logged successfully.');

    } catch (error) {
        console.error('Station activity logging error:', error.message);
    }
};


// GET: Retrieve all stations
const getAllStations = async (req, res) => {
    try {
        const result = await sql.query`
            SELECT *
            FROM dbo.stations
            ORDER BY station_name ASC
        `;

        return res.status(200).json({
            success: true,
            count: result.recordset.length,
            stations: result.recordset
        });

    } catch (error) {
        console.error('Get stations error:', error);

        return res.status(500).json({
            success: false,
            message: 'Failed to retrieve stations.'
        });
    }
};


// GET: Retrieve one station
const getStationById = async (req, res) => {
    try {
        const { id } = req.params;

        const result = await sql.query`
            SELECT *
            FROM dbo.stations
            WHERE id = ${id}
        `;

        if (result.recordset.length === 0) {
            return res.status(404).json({
                success: false,
                message: 'Station not found.'
            });
        }

        return res.status(200).json({
            success: true,
            station: result.recordset[0]
        });

    } catch (error) {
        console.error('Get station error:', error);

        return res.status(500).json({
            success: false,
            message: 'Failed to retrieve station.'
        });
    }
};


// POST: Add a new station
const createStation = async (req, res) => {
    try {
        const {
            station_name,
            station_type,
            latitude,
            longitude,
            phone_number,
            location_name
        } = req.body;

        if (
            !station_name?.trim() ||
            !station_type?.trim() ||
            latitude === undefined ||
            longitude === undefined ||
            !phone_number?.trim()
        ) {
            return res.status(400).json({
                success: false,
                message: 'Station name, type, coordinates, and phone number are required.'
            });
        }

        const lat = Number(latitude);
        const lon = Number(longitude);

        if (
            !Number.isFinite(lat) ||
            !Number.isFinite(lon) ||
            lat < -90 || lat > 90 ||
            lon < -180 || lon > 180
        ) {
            return res.status(400).json({
                success: false,
                message: 'Invalid GPS coordinates.'
            });
        }

        const id = randomUUID();
        const timestamp = new Date().toISOString();

        const result = await sql.query`
            INSERT INTO dbo.stations (
                id,
                station_name,
                station_type,
                latitude,
                longitude,
                created_at,
                phone_number,
                location_name,
                is_active,
                updated_at
            )
            OUTPUT INSERTED.*
            VALUES (
                ${id},
                ${station_name.trim()},
                ${station_type.trim()},
                ${lat},
                ${lon},
                ${timestamp},
                ${phone_number.trim()},
                ${location_name?.trim() || null},
                't',
                ${timestamp}
            )
        `;

        const station = result.recordset[0];

        // Record station creation
        await logActivity(
            req.user,
            'create',
            'Created a new emergency station.',
            JSON.stringify({
                station_id: station.id,
                station_name: station.station_name,
                station_type: station.station_type
            })
        );

        return res.status(201).json({
            success: true,
            message: 'Station created successfully.',
            station
        });

    } catch (error) {
        console.error('Create station error:', error);

        return res.status(500).json({
            success: false,
            message: 'Failed to create station.'
        });
    }
};


// PUT: Update station information
const updateStation = async (req, res) => {
    try {
        const { id } = req.params;

        const {
            station_name,
            station_type,
            latitude,
            longitude,
            phone_number,
            location_name
        } = req.body;

        if (
            !station_name?.trim() ||
            !station_type?.trim() ||
            latitude === undefined ||
            longitude === undefined ||
            !phone_number?.trim()
        ) {
            return res.status(400).json({
                success: false,
                message: 'Station name, type, coordinates, and phone number are required.'
            });
        }

        const lat = Number(latitude);
        const lon = Number(longitude);

        if (
            !Number.isFinite(lat) ||
            !Number.isFinite(lon) ||
            lat < -90 || lat > 90 ||
            lon < -180 || lon > 180
        ) {
            return res.status(400).json({
                success: false,
                message: 'Invalid GPS coordinates.'
            });
        }

        // Retrieve existing station information
        const existingResult = await sql.query`
            SELECT *
            FROM dbo.stations
            WHERE id = ${id}
        `;

        if (existingResult.recordset.length === 0) {
            return res.status(404).json({
                success: false,
                message: 'Station not found.'
            });
        }

        const oldStation = existingResult.recordset[0];
        const timestamp = new Date().toISOString();

        const result = await sql.query`
            UPDATE dbo.stations
            SET
                station_name = ${station_name.trim()},
                station_type = ${station_type.trim()},
                latitude = ${lat},
                longitude = ${lon},
                phone_number = ${phone_number.trim()},
                location_name = ${location_name?.trim() || null},
                updated_at = ${timestamp}
            OUTPUT INSERTED.*
            WHERE id = ${id}
        `;

        const station = result.recordset[0];

        // Record station information update
        await logActivity(
            req.user,
            'update',
            'Updated emergency station information.',
            JSON.stringify({
                station_id: station.id,
                old_values: {
                    station_name: oldStation.station_name,
                    station_type: oldStation.station_type,
                    latitude: oldStation.latitude,
                    longitude: oldStation.longitude,
                    phone_number: oldStation.phone_number,
                    location_name: oldStation.location_name
                },
                new_values: {
                    station_name: station.station_name,
                    station_type: station.station_type,
                    latitude: station.latitude,
                    longitude: station.longitude,
                    phone_number: station.phone_number,
                    location_name: station.location_name
                }
            })
        );

        return res.status(200).json({
            success: true,
            message: 'Station updated successfully.',
            station
        });

    } catch (error) {
        console.error('Update station error:', error);

        return res.status(500).json({
            success: false,
            message: 'Failed to update station.'
        });
    }
};


// PATCH: Activate or deactivate a station
const updateStationStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const { is_active } = req.body;

        if (typeof is_active !== 'boolean') {
            return res.status(400).json({
                success: false,
                message: 'is_active must be true or false.'
            });
        }

        // Retrieve existing station
        const existingResult = await sql.query`
            SELECT id, station_name, is_active
            FROM dbo.stations
            WHERE id = ${id}
        `;

        if (existingResult.recordset.length === 0) {
            return res.status(404).json({
                success: false,
                message: 'Station not found.'
            });
        }

        const oldStation = existingResult.recordset[0];
        const oldStatus = String(oldStation.is_active).trim().toLowerCase();
        const newStatus = is_active ? 't' : 'f';

        const timestamp = new Date().toISOString();

        const result = await sql.query`
            UPDATE dbo.stations
            SET
                is_active = ${newStatus},
                updated_at = ${timestamp}
            OUTPUT INSERTED.*
            WHERE id = ${id}
        `;

        const station = result.recordset[0];

        // Record activity only if the status actually changed
        if (oldStatus !== newStatus) {
            const action = is_active ? 'activate' : 'deactivate';

            const description = is_active
                ? 'Activated an emergency station.'
                : 'Deactivated an emergency station.';

            await logActivity(
                req.user,
                action,
                description,
                JSON.stringify({
                    station_id: station.id,
                    station_name: station.station_name,
                    old_status: oldStatus,
                    new_status: newStatus
                })
            );
        }

        return res.status(200).json({
            success: true,
            message: is_active
                ? 'Station activated successfully.'
                : 'Station deactivated successfully.',
            station
        });

    } catch (error) {
        console.error('Update station status error:', error);

        return res.status(500).json({
            success: false,
            message: 'Failed to update station status.'
        });
    }
};


module.exports = {
    getAllStations,
    getStationById,
    createStation,
    updateStation,
    updateStationStatus
};
