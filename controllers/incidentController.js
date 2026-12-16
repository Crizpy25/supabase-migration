
const { randomUUID } = require('crypto');
const { sql } = require('../config/db');

// Record an activity without interrupting the main operation
const logActivity = async (user, action, category, description, metadata = '{}') => {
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
                ${category},
                ${description},
                'incident',
                NULL,
                ${metadata},
                ${new Date().toISOString()}
            )
        `;

        console.log('Incident activity logged successfully.');
    } catch (error) {
        console.error('Incident activity logging error:', error.message);
    }
};


// Get all incidents
const getAllIncidents = async (req, res) => {
    try {
        const result = await sql.query`
            SELECT
                id,
                category,
                description,
                image_url,
                created_at,
                latitude,
                longitude,
                status,
                device_id,
                phone_number,
                handled_by,
                address,
                location_name,
                resolved_at
            FROM dbo.incidents
            ORDER BY created_at DESC
        `;

        return res.status(200).json({
            success: true,
            count: result.recordset.length,
            incidents: result.recordset
        });

    } catch (error) {
        console.error('Get incidents error:', error.message);

        return res.status(500).json({
            success: false,
            message: 'Unable to retrieve incidents.'
        });
    }
};


// Create incident
const createIncident = async (req, res) => {
    try {
        const {
            category,
            description,
            image_url,
            latitude,
            longitude,
            device_id,
            phone_number,
            address,
            location_name
        } = req.body;

        if (
            !category ||
            !description ||
            !location_name ||
            latitude === undefined ||
            longitude === undefined
        ) {
            return res.status(400).json({
                success: false,
                message: 'Category, description, location name, latitude, and longitude are required.'
            });
        }

        // Validate GPS coordinates
        if (
            !Number.isFinite(Number(latitude)) ||
            !Number.isFinite(Number(longitude)) ||
            Number(latitude) < -90 ||
            Number(latitude) > 90 ||
            Number(longitude) < -180 ||
            Number(longitude) > 180
        ) {
            return res.status(400).json({
                success: false,
                message: 'Invalid GPS coordinates.'
            });
        }

        const result = await sql.query`
            INSERT INTO dbo.incidents (
                id,
                category,
                description,
                image_url,
                created_at,
                latitude,
                longitude,
                status,
                device_id,
                phone_number,
                address,
                location_name
            )
            OUTPUT INSERTED.*
            VALUES (
                NEWID(),
                ${category},
                ${description},
                ${image_url || null},
                SYSDATETIMEOFFSET(),
                ${Number(latitude)},
                ${Number(longitude)},
                'pending',
                ${device_id || 'SAFEZONE_API_TEST'},
                ${phone_number || null},
                ${address || null},
                ${location_name}
            )
        `;

        const incident = result.recordset[0];

        // Record incident creation
        await logActivity(
            req.user,
            'create',
            'incident_management',
            'Created a new emergency incident.',
            JSON.stringify({
                incident_id: incident.id
            })
        );

        return res.status(201).json({
            success: true,
            message: 'Incident submitted successfully.',
            incident
        });

    } catch (error) {
        console.error('Create incident error:', error.message);

        return res.status(500).json({
            success: false,
            message: 'Unable to submit incident.'
        });
    }
};


// Update incident status
const updateIncidentStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const { status } = req.body;

        const allowedStatuses = [
            'pending',
            'responding',
            'settled',
            'cancelled'
        ];

        if (!status || !allowedStatuses.includes(status)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid incident status.'
            });
        }

        // Get the existing incident and its current status
        const existingResult = await sql.query`
            SELECT id, status
            FROM dbo.incidents
            WHERE id = ${id}
        `;

        if (existingResult.recordset.length === 0) {
            return res.status(404).json({
                success: false,
                message: 'Incident not found.'
            });
        }

        const oldStatus = existingResult.recordset[0].status;

        // Update incident status
        await sql.query`
            UPDATE dbo.incidents
            SET status = ${status},
                resolved_at = CASE
                    WHEN ${status} IN ('settled', 'cancelled')
                    THEN SYSDATETIMEOFFSET()
                    ELSE NULL
                END
            WHERE id = ${id}
        `;

        // Record status change only when the status actually changes
        if (oldStatus !== status) {
            await logActivity(
                req.user,
                'update_status',
                'incident_management',
                `Incident status changed from ${oldStatus} to ${status}.`,
                JSON.stringify({
                    incident_id: id,
                    old_status: oldStatus,
                    new_status: status
                })
            );
        }

        return res.status(200).json({
            success: true,
            message: 'Incident status updated successfully.',
            status
        });

    } catch (error) {
        console.error('Update incident status error:', error.message);

        return res.status(500).json({
            success: false,
            message: 'Failed to update incident status.'
        });
    }
};


module.exports = {
    getAllIncidents,
    createIncident,
    updateIncidentStatus
};
