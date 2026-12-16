
const { sql } = require('../config/db');

// GET: Retrieve activity logs
const getAllActivityLogs = async (req, res) => {
    try {
        const result = await sql.query`
            SELECT TOP 100 *
            FROM dbo.activity_logs
            ORDER BY created_at DESC
        `;

        res.status(200).json({
            success: true,
            count: result.recordset.length,
            logs: result.recordset
        });

    } catch (error) {
        console.error('Get activity logs error:', error);

        res.status(500).json({
            success: false,
            message: 'Failed to retrieve activity logs.'
        });
    }
};

// GET: Retrieve activity logs for a specific user
const getActivityLogsByActor = async (req, res) => {
    try {
        const { actor_id } = req.params;

        const result = await sql.query`
            SELECT *
            FROM dbo.activity_logs
            WHERE actor_id = ${actor_id}
            ORDER BY created_at DESC
        `;

        res.status(200).json({
            success: true,
            count: result.recordset.length,
            logs: result.recordset
        });

    } catch (error) {
        console.error('Get user activity logs error:', error);

        res.status(500).json({
            success: false,
            message: 'Failed to retrieve user activity logs.'
        });
    }
};

module.exports = {
    getAllActivityLogs,
    getActivityLogsByActor
};
