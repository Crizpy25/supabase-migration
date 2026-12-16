
const { randomUUID } = require('crypto');
const { sql } = require('../config/db');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');

// Record an activity without interrupting the main operation
const logActivity = async (user, action, description) => {
    try {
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
                ${user.fullname || user.username},
                ${user.role},
                ${action},
                'authentication',
                ${description},
                'admin',
                ${user.id},
                '{}',
                ${new Date().toISOString()}
            )
        `;

        console.log('Activity logged successfully.');

    } catch (error) {
        console.error('Activity logging error:', error.message);
    }
};


const login = async (req, res) => {
    try {
        // Accept either username or email
        const identifier = req.body.username || req.body.email;
        const { password, role } = req.body;

        if (!identifier || !password) {
            return res.status(400).json({
                success: false,
                message: 'Username/email and password are required.'
            });
        }

        const normalizedIdentifier = identifier.trim();

        // Only allow the roles supported by the web login page
        if (
            role &&
            !['admin', 'dispatcher'].includes(role.toLowerCase())
        ) {
            return res.status(400).json({
                success: false,
                message: 'Invalid login role.'
            });
        }

        const result = await sql.query`
            SELECT
                a.id,
                a.username,
                a.fullname,
                a.role,
                a.is_active,
                au.email,
                au.password_hash
            FROM dbo.admin_auth au
            INNER JOIN dbo.admins a
                ON au.admin_id = a.id
            WHERE
                LOWER(a.username) = LOWER(${normalizedIdentifier})
                OR LOWER(au.email) = LOWER(${normalizedIdentifier})
        `;

        if (result.recordset.length === 0) {
            return res.status(401).json({
                success: false,
                message: 'Invalid username or password.'
            });
        }

        const user = result.recordset[0];

        // Check whether the account is active
        const accountIsActive = ['t', 'true', '1'].includes(
            String(user.is_active).trim().toLowerCase()
        );

        if (!accountIsActive) {
            return res.status(403).json({
                success: false,
                message: 'This account is inactive.'
            });
        }

        // Verify the selected role against the actual account role
        if (
            role &&
            user.role.toLowerCase() !== role.toLowerCase()
        ) {
            return res.status(403).json({
                success: false,
                message: 'The selected login role does not match your account.'
            });
        }

        // Verify password
        const passwordMatch = await bcrypt.compare(
            password,
            user.password_hash
        );

        if (!passwordMatch) {
            return res.status(401).json({
                success: false,
                message: 'Invalid username or password.'
            });
        }

        // Generate JWT
        const token = jwt.sign(
            {
                id: user.id,
                username: user.username,
                role: user.role
            },
            process.env.JWT_SECRET,
            {
                expiresIn: '8h',
                issuer: 'safezone-api',
                audience: 'safezone-users'
            }
        );

        // Record successful login
        await logActivity(
            user,
            'login',
            `${user.fullname || user.username} logged in successfully.`
        );

        return res.status(200).json({
            success: true,
            message: 'Login successful.',
            token,
            user: {
                id: user.id,
                username: user.username,
                fullname: user.fullname,
                email: user.email,
                role: user.role
            }
        });

    } catch (error) {
        console.error('Login error:', error.message);

        return res.status(500).json({
            success: false,
            message: 'An internal server error occurred.'
        });
    }
};


module.exports = { login };
