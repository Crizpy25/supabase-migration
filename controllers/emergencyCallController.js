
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
                'emergency_call_management',
                ${description},
                'emergency_call',
                NULL,
                ${metadata},
                ${new Date().toISOString()}
            )
        `;

        console.log('Emergency call activity logged successfully.');

    } catch (error) {
        console.error('Emergency call activity logging error:', error.message);
    }
};


// POST: Create a new emergency call
const createEmergencyCall = async (req, res) => {
    try {
        const {
            latitude,
            longitude,
            caller_peer_id,
            device_id
        } = req.body;

        if (
            latitude === undefined ||
            longitude === undefined ||
            !caller_peer_id ||
            !device_id
        ) {
            return res.status(400).json({
                success: false,
                message: 'Latitude, longitude, caller_peer_id, and device_id are required.'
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

        const result = await sql.query`
            INSERT INTO dbo.emergency_alerts (
                id,
                created_at,
                latitude,
                longitude,
                status,
                caller_peer_id,
                device_id
            )
            OUTPUT INSERTED.*
            VALUES (
                NEXT VALUE FOR dbo.EmergencyAlertIdSeq,
                CONVERT(NVARCHAR(50), SYSDATETIMEOFFSET(), 127),
                ${lat},
                ${lon},
                'pending',
                ${caller_peer_id},
                ${device_id}
            )
        `;

        const call = result.recordset[0];

        // Record emergency call creation
        await logActivity(
            req.user,
            'create',
            'Created a new emergency call.',
            JSON.stringify({
                emergency_call_id: call.id,
                latitude: lat,
                longitude: lon,
                status: 'pending'
            })
        );

        return res.status(201).json({
            success: true,
            message: 'Emergency call created successfully.',
            call
        });

    } catch (error) {
        console.error('Create emergency call error:', error);

        return res.status(500).json({
            success: false,
            message: 'Failed to create emergency call.'
        });
    }
};


// GET: Retrieve all emergency calls
const getAllEmergencyCalls = async (req, res) => {
    try {
        const result = await sql.query`
            SELECT *
            FROM dbo.emergency_alerts
            ORDER BY created_at DESC
        `;

        return res.status(200).json({
            success: true,
            count: result.recordset.length,
            calls: result.recordset
        });

    } catch (error) {
        console.error('Get emergency calls error:', error);

        return res.status(500).json({
            success: false,
            message: 'Failed to retrieve emergency calls.'
        });
    }
};


// PATCH: Dispatcher accepts an emergency call
const acceptEmergencyCall = async (req, res) => {
    try {
        const { id } = req.params;
        const admin_id = req.user.id;
        const admin_name = req.user.fullname || req.user.username;

        const result = await sql.query`
            UPDATE dbo.emergency_alerts
            SET
                status = 'accepted',
                answered_by_admin_id = ${admin_id},
                answered_by_admin_fullname = ${admin_name},
                accepted_at = CONVERT(NVARCHAR(50), SYSDATETIMEOFFSET(), 127),
                call_started_at = CONVERT(NVARCHAR(50), SYSDATETIMEOFFSET(), 127)
            OUTPUT INSERTED.*
            WHERE id = ${id}
              AND status = 'pending'
        `;

        if (result.recordset.length === 0) {
            return res.status(400).json({
                success: false,
                message: 'Call not found or it has already been accepted.'
            });
        }

        const call = result.recordset[0];

        // Record call acceptance
        await logActivity(
            req.user,
            'accept',
            'Dispatcher accepted an emergency call.',
            JSON.stringify({
                emergency_call_id: call.id,
                old_status: 'pending',
                new_status: 'accepted'
            })
        );

        return res.status(200).json({
            success: true,
            message: 'Emergency call accepted successfully.',
            call
        });

    } catch (error) {
        console.error('Accept emergency call error:', error);

        return res.status(500).json({
            success: false,
            message: 'Failed to accept emergency call.'
        });
    }
};


// PATCH: Update emergency call status
const updateEmergencyCallStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const { status } = req.body;

        const allowedStatuses = [
            'pending',
            'accepted',
            'resolved',
            'cancelled'
        ];

        if (!allowedStatuses.includes(status)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid emergency call status.'
            });
        }

        // Get current call status
        const existingResult = await sql.query`
            SELECT id, status
            FROM dbo.emergency_alerts
            WHERE id = ${id}
        `;

        if (existingResult.recordset.length === 0) {
            return res.status(404).json({
                success: false,
                message: 'Emergency call not found.'
            });
        }

        const oldStatus = existingResult.recordset[0].status;

        const result = await sql.query`
            UPDATE dbo.emergency_alerts
            SET
                status = ${status},

                call_ended_at = CASE
                    WHEN ${status} IN ('resolved', 'cancelled')
                         AND call_ended_at IS NULL
                    THEN CONVERT(NVARCHAR(50), SYSDATETIMEOFFSET(), 127)
                    ELSE call_ended_at
                END,

                call_duration_seconds = CASE
                    WHEN ${status} IN ('resolved', 'cancelled')
                         AND call_started_at IS NOT NULL
                         AND call_duration_seconds IS NULL
                    THEN DATEDIFF(
                        SECOND,
                        TRY_CONVERT(DATETIMEOFFSET, call_started_at),
                        SYSDATETIMEOFFSET()
                    )
                    ELSE call_duration_seconds
                END

            OUTPUT INSERTED.*
            WHERE id = ${id}
        `;

        const call = result.recordset[0];

        // Record resolved or cancelled calls
        if (
            oldStatus !== status &&
            ['resolved', 'cancelled'].includes(status)
        ) {
            const action = status === 'resolved' ? 'resolve' : 'cancel';

            const description = status === 'resolved'
                ? 'Emergency call was resolved.'
                : 'Emergency call was cancelled.';

            await logActivity(
                req.user,
                action,
                description,
                JSON.stringify({
                    emergency_call_id: call.id,
                    old_status: oldStatus,
                    new_status: status,
                    call_duration_seconds: call.call_duration_seconds
                })
            );
        }

        return res.status(200).json({
            success: true,
            message: 'Emergency call status updated successfully.',
            call
        });

    } catch (error) {
        console.error('Update emergency call status error:', error);

        return res.status(500).json({
            success: false,
            message: 'Failed to update emergency call status.'
        });
    }
};


module.exports = {
    createEmergencyCall,
    getAllEmergencyCalls,
    acceptEmergencyCall,
    updateEmergencyCallStatus
};
