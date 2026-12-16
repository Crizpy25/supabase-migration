
const { randomUUID } = require('crypto');
const { sql } = require('../config/db');

// Record an activity without interrupting the main operation
const logActivity = async (
    user,
    action,
    category,
    description,
    targetType,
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
                ${category},
                ${description},
                ${targetType},
                NULL,
                ${metadata},
                ${new Date().toISOString()}
            )
        `;

        console.log('Assignment activity logged successfully.');

    } catch (error) {
        console.error('Assignment activity logging error:', error.message);
    }
};


// Assign an incident to a responder
const assignIncident = async (req, res) => {
    try {
        const { incident_id, responder_id } = req.body;
        const dispatcher_id = req.user.id;

        if (!incident_id || !responder_id) {
            return res.status(400).json({
                success: false,
                message: 'Incident ID and responder ID are required.'
            });
        }

        const incident = await sql.query`
            SELECT id, status
            FROM dbo.incidents
            WHERE id = ${incident_id}
        `;

        if (incident.recordset.length === 0) {
            return res.status(404).json({
                success: false,
                message: 'Incident not found.'
            });
        }

        if (['settled', 'cancelled'].includes(
            String(incident.recordset[0].status).trim().toLowerCase()
        )) {
            return res.status(400).json({
                success: false,
                message: 'Cannot assign an incident that is already settled or cancelled.'
            });
        }

        const responder = await sql.query`
            SELECT id, fullname
            FROM dbo.admins
            WHERE id = ${responder_id}
              AND role = 'responder'
              AND is_active = 't'
        `;

        if (responder.recordset.length === 0) {
            return res.status(400).json({
                success: false,
                message: 'Selected account is not an active responder.'
            });
        }

        const result = await sql.query`
            INSERT INTO dbo.incident_assignments (
                incident_id,
                responder_id,
                assigned_by
            )
            OUTPUT INSERTED.*
            VALUES (
                ${incident_id},
                ${responder_id},
                ${dispatcher_id}
            )
        `;

        const assignment = result.recordset[0];

        // Record assignment activity
        await logActivity(
            req.user,
            'assign',
            'assignment_management',
            'Assigned an incident to a responder.',
            'incident_assignment',
            JSON.stringify({
                assignment_id: assignment.id,
                incident_id,
                responder_id,
                responder_name: responder.recordset[0].fullname
            })
        );

        return res.status(201).json({
            success: true,
            message: 'Incident assigned successfully.',
            assignment
        });

    } catch (error) {
        console.error('Assign incident error:', error.message);

        return res.status(500).json({
            success: false,
            message: 'Failed to assign incident.'
        });
    }
};


// Retrieve assignments for the logged-in responder
const getMyAssignments = async (req, res) => {
    try {
        const responder_id = req.user.id;

        const result = await sql.query`
            SELECT
                ia.id AS assignment_id,
                ia.assignment_status,
                ia.assigned_at,
                ia.updated_at,
                i.id AS incident_id,
                i.category,
                i.description,
                i.image_url,
                i.latitude,
                i.longitude,
                i.address,
                i.location_name,
                i.status AS incident_status,
                i.created_at AS incident_created_at,
                d.fullname AS assigned_by
            FROM dbo.incident_assignments ia
            INNER JOIN dbo.incidents i
                ON ia.incident_id = i.id
            INNER JOIN dbo.admins d
                ON ia.assigned_by = d.id
            WHERE ia.responder_id = ${responder_id}
            ORDER BY ia.assigned_at DESC
        `;

        return res.json({
            success: true,
            count: result.recordset.length,
            assignments: result.recordset
        });

    } catch (error) {
        console.error('Get my assignments error:', error.message);

        return res.status(500).json({
            success: false,
            message: 'Failed to retrieve assigned incidents.'
        });
    }
};


// Update assignment status
const updateAssignmentStatus = async (req, res) => {
    const transaction = new sql.Transaction();

    try {
        const assignment_id = Number(req.params.id);
        const responder_id = req.user.id;

        const requestedStatus =
            req.body.assignment_status ?? req.body.status;

        const assignment_status =
            typeof requestedStatus === 'string'
                ? requestedStatus.trim().toLowerCase()
                : '';

        const allowedStatuses = [
            'accepted',
            'completed',
            'cancelled'
        ];

        if (!Number.isInteger(assignment_id) || assignment_id <= 0) {
            return res.status(400).json({
                success: false,
                message: 'Invalid assignment ID.'
            });
        }

        if (!allowedStatuses.includes(assignment_status)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid assignment status.'
            });
        }

        await transaction.begin();

        const request = new sql.Request(transaction);

        request.input('assignmentId', sql.Int, assignment_id);
        request.input('responderId', sql.TinyInt, responder_id);
        request.input(
            'assignmentStatus',
            sql.NVarChar(30),
            assignment_status
        );

        const result = await request.query(`
            UPDATE dbo.incident_assignments
            SET
                assignment_status = @assignmentStatus,
                updated_at = SYSDATETIME()
            OUTPUT
                INSERTED.incident_id AS incident_id,
                DELETED.assignment_status AS old_status,
                INSERTED.assignment_status AS new_status
            WHERE
                id = @assignmentId
                AND responder_id = @responderId;
        `);

        if (result.recordset.length === 0) {
            await transaction.rollback();

            return res.status(404).json({
                success: false,
                message: 'Assignment not found or not assigned to you.'
            });
        }

        const assignmentData = result.recordset[0];
        const incident_id = assignmentData.incident_id;
        const oldStatus = assignmentData.old_status;

        let oldIncidentStatus = null;

        if (assignment_status === 'completed') {
            const incidentRequest = new sql.Request(transaction);

            incidentRequest.input(
                'incidentId',
                sql.NVarChar(50),
                incident_id
            );

            const existingIncident = await incidentRequest.query(`
                SELECT status
                FROM dbo.incidents
                WHERE id = @incidentId;
            `);

            oldIncidentStatus =
                existingIncident.recordset[0]?.status || null;

            await incidentRequest.query(`
                UPDATE dbo.incidents
                SET
                    status = 'settled',
                    resolved_at = SYSDATETIMEOFFSET()
                WHERE id = @incidentId;
            `);
        }

        await transaction.commit();

        // Record assignment status activity
        if (oldStatus !== assignment_status) {
            const actionMap = {
                accepted: 'accept',
                completed: 'complete',
                cancelled: 'cancel'
            };

            const descriptionMap = {
                accepted: 'Responder accepted an incident assignment.',
                completed: 'Responder completed an incident assignment.',
                cancelled: 'Responder cancelled an incident assignment.'
            };

            await logActivity(
                req.user,
                actionMap[assignment_status],
                'assignment_management',
                descriptionMap[assignment_status],
                'incident_assignment',
                JSON.stringify({
                    assignment_id,
                    incident_id,
                    old_status: oldStatus,
                    new_status: assignment_status
                })
            );
        }

        // Also record the incident status change caused by completion
        if (
            assignment_status === 'completed' &&
            oldIncidentStatus !== 'settled'
        ) {
            await logActivity(
                req.user,
                'update_status',
                'incident_management',
                'Incident status changed to settled after assignment completion.',
                'incident',
                JSON.stringify({
                    incident_id,
                    old_status: oldIncidentStatus,
                    new_status: 'settled',
                    assignment_id
                })
            );
        }

        return res.json({
            success: true,
            message: 'Assignment status updated successfully.',
            assignment_id,
            assignment_status,
            incident_status:
                assignment_status === 'completed' ? 'settled' : null
        });

    } catch (error) {
        try {
            await transaction.rollback();
        } catch (rollbackError) {
            console.error(
                'Transaction rollback error:',
                rollbackError.message
            );
        }

        console.error(
            'Update assignment status error:',
            error.message
        );

        return res.status(500).json({
            success: false,
            message: 'Failed to update assignment status.'
        });
    }
};


module.exports = {
    assignIncident,
    getMyAssignments,
    updateAssignmentStatus
};
