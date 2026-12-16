const { randomUUID } = require('crypto');
const { sql } = require('../config/db');
const bcrypt = require('bcrypt');

const MANAGED_ROLES = new Set(['dispatcher', 'responder']);
const ACCOUNT_FIELDS = 'id, fullname, username, email, role, CASE WHEN LOWER(LTRIM(RTRIM(is_active))) IN (\'t\', \'true\', \'1\') THEN CAST(1 AS BIT) ELSE CAST(0 AS BIT) END AS is_active';

function normalizeAccountInput(body, { creating = false } = {}) {
    const fullname = typeof body?.fullname === 'string' ? body.fullname.trim() : '';
    const username = typeof body?.username === 'string' ? body.username.trim() : '';
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    const role = typeof body?.role === 'string' ? body.role.trim().toLowerCase() : '';
    const is_active = body?.is_active;
    const password = body?.password;

    if (!fullname || !username || !email || !role || typeof is_active !== 'boolean') {
        return { error: 'Full name, username, email, role, and boolean is_active are required.' };
    }
    if (fullname.length > 50 || username.length > 50 || email.length > 50) {
        return { error: 'Full name, username, and email must each be 50 characters or fewer.' };
    }
    if (!/^\S+@\S+\.\S+$/.test(email)) return { error: 'Enter a valid email address.' };
    if (!MANAGED_ROLES.has(role)) return { error: 'Role must be dispatcher or responder.' };

    if (creating && (typeof password !== 'string' || !password)) {
        return { error: 'A password is required when creating an account.' };
    }
    if (password !== undefined && password !== null && password !== '') {
        if (typeof password !== 'string') return { error: 'Password must be a string.' };
        if (password.length < 6) return { error: 'Password must be at least 6 characters.' };
        if (Buffer.byteLength(password, 'utf8') > 72) return { error: 'Password must not exceed 72 UTF-8 bytes.' };
    }
    return { account: { fullname, username, email, role, is_active, password } };
}

async function rollback(transaction) {
    try { await transaction.rollback(); } catch (_) {}
}

async function acquireAccountWriteLock(transaction) {
    const result = await new sql.Request(transaction)
        .input('resource', sql.NVarChar(255), 'SafeZoneAccountManagement')
        .query(`DECLARE @lockResult INT;
            EXEC @lockResult = sys.sp_getapplock
                @Resource = @resource,
                @LockMode = 'Exclusive',
                @LockOwner = 'Transaction',
                @LockTimeout = 15000;
            SELECT @lockResult AS lock_result;`);
    if (Number(result.recordset[0]?.lock_result) < 0) {
        const error = new Error('Could not acquire the account management lock.');
        error.code = 'ACCOUNT_LOCK_FAILED';
        throw error;
    }
}

async function checkForDuplicates(transaction, account, excludedId = null) {
    const adminDuplicate = await new sql.Request(transaction)
        .input('username', sql.NVarChar(50), account.username)
        .input('email', sql.NVarChar(50), account.email)
        .input('excludedId', sql.TinyInt, excludedId)
        .query(`
            SELECT TOP (1) id
            FROM dbo.admins
            WHERE (@excludedId IS NULL OR id <> @excludedId)
              AND (LOWER(username) = LOWER(@username) OR LOWER(email) = LOWER(@email));
        `);
    if (adminDuplicate.recordset.length) {
        return 'That username or email address is already in use.';
    }

    const authDuplicate = await new sql.Request(transaction)
        .input('email', sql.NVarChar(320), account.email)
        .input('excludedId', sql.TinyInt, excludedId)
        .query(`
            SELECT TOP (1) admin_id
            FROM dbo.admin_auth
            WHERE (@excludedId IS NULL OR admin_id <> @excludedId)
              AND LOWER(email) = LOWER(@email);
        `);
    return authDuplicate.recordset.length ? 'That username or email address is already in use.' : null;
}

async function logAccountActivity(transaction, actor, action, description, targetId, metadata) {
    await new sql.Request(transaction)
        .input('id', sql.NVarChar(100), randomUUID())
        .input('actorId', sql.TinyInt, actor.id)
        .input('actorName', sql.NVarChar(100), actor.fullname || actor.username || 'Unknown')
        .input('actorRole', sql.NVarChar(100), actor.role || 'admin')
        .input('action', sql.NVarChar(100), action)
        .input('category', sql.NVarChar(100), 'accounts')
        .input('description', sql.NVarChar(200), description.slice(0, 200))
        .input('targetType', sql.NVarChar(100), 'admin')
        .input('targetId', sql.TinyInt, targetId)
        .input('metadata', sql.NVarChar(sql.MAX), JSON.stringify(metadata))
        .input('createdAt', sql.NVarChar(100), new Date().toISOString())
        .query(`
            INSERT INTO dbo.activity_logs (
                id, actor_id, actor_name, actor_role, action, category,
                description, target_type, target_id, metadata, created_at
            ) VALUES (
                @id, @actorId, @actorName, @actorRole, @action, @category,
                @description, @targetType, @targetId, @metadata, @createdAt
            );
        `);
}

function isDuplicateKeyError(error) {
    return error?.number === 2601 || error?.number === 2627;
}

const listAccounts = async (req, res) => {
    try {
        const result = await sql.query(`
            SELECT ${ACCOUNT_FIELDS}
            FROM dbo.admins
            WHERE LOWER(role) IN ('dispatcher', 'responder')
            ORDER BY fullname ASC, id ASC;
        `);
        return res.status(200).json({ success: true, count: result.recordset.length, accounts: result.recordset });
    } catch (_) {
        console.error('[Accounts] Failed to list accounts.');
        return res.status(500).json({ success: false, message: 'Unable to load accounts.' });
    }
};

const createAccount = async (req, res) => {
    const normalized = normalizeAccountInput(req.body, { creating: true });
    if (normalized.error) return res.status(400).json({ success: false, message: normalized.error });

    const account = normalized.account;
    let passwordHash;
    try {
        passwordHash = await bcrypt.hash(account.password, 10);
    } catch (_) {
        return res.status(500).json({ success: false, message: 'Unable to secure the account password.' });
    }

    const transaction = new sql.Transaction();
    let transactionStarted = false;
    try {
        await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
        transactionStarted = true;
        await acquireAccountWriteLock(transaction);

        const maxResult = await new sql.Request(transaction).query(`
            SELECT MAX(CONVERT(INT, id)) AS max_id
            FROM dbo.admins;
        `);
        const nextId = Number(maxResult.recordset[0]?.max_id || 0) + 1;
        if (nextId > 255) {
            await rollback(transaction);
            return res.status(409).json({ success: false, message: 'No account IDs remain in the supported TINYINT range.' });
        }

        const duplicateMessage = await checkForDuplicates(transaction, account);
        if (duplicateMessage) {
            await rollback(transaction);
            return res.status(409).json({ success: false, message: duplicateMessage });
        }

        const now = new Date();
        const authUserId = randomUUID();
        const activeStatus = account.is_active ? 't' : 'f';
        await new sql.Request(transaction)
            .input('id', sql.TinyInt, nextId)
            .input('fullname', sql.NVarChar(50), account.fullname)
            .input('email', sql.NVarChar(50), account.email)
            .input('username', sql.NVarChar(50), account.username)
            .input('role', sql.NVarChar(50), account.role)
            .input('isActive', sql.NVarChar(50), activeStatus)
            .input('authUserId', sql.NVarChar(50), authUserId)
            .input('createdAt', sql.DateTime2, now)
            .input('lastSeen', sql.NVarChar(50), now.toISOString())
            .query(`
                INSERT INTO dbo.admins (
                    id, fullname, email, username, password, is_online, last_login,
                    created_at, peer_id, call_status, last_seen, is_logged_in,
                    auth_user_id, role, is_active
                ) VALUES (
                    @id, @fullname, @email, @username, NULL, 0, NULL,
                    @createdAt, NULL, 'offline', @lastSeen, 0,
                    @authUserId, @role, @isActive
                );
            `);

        await new sql.Request(transaction)
            .input('adminId', sql.TinyInt, nextId)
            .input('authUserId', sql.UniqueIdentifier, authUserId)
            .input('email', sql.NVarChar(320), account.email)
            .input('passwordHash', sql.NVarChar(255), passwordHash)
            .query(`
                INSERT INTO dbo.admin_auth (admin_id, auth_user_id, email, password_hash)
                VALUES (@adminId, @authUserId, @email, @passwordHash);
            `);

        await logAccountActivity(
            transaction,
            req.user,
            'create_account',
            `Created ${account.role} account ${account.username}.`,
            nextId,
            { new_values: { fullname: account.fullname, username: account.username, email: account.email, role: account.role, is_active: account.is_active } }
        );

        await transaction.commit();
        transactionStarted = false;
        return res.status(201).json({
            success: true,
            message: 'Account created successfully.',
            account: { id: nextId, fullname: account.fullname, username: account.username, email: account.email, role: account.role, is_active: account.is_active }
        });
    } catch (error) {
        if (transactionStarted) await rollback(transaction);
        if (error?.code === 'ACCOUNT_LOCK_FAILED') {
            return res.status(503).json({ success: false, message: 'Account management is busy. Please retry shortly.' });
        }
        if (isDuplicateKeyError(error)) {
            return res.status(409).json({ success: false, message: 'That username or email address is already in use.' });
        }
        console.error('[Accounts] Account creation failed.', error?.number || error?.code || 'database error');
        return res.status(500).json({ success: false, message: 'Unable to create the account.' });
    }
};

const updateAccount = async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 0 || id > 255) {
        return res.status(400).json({ success: false, message: 'A valid account ID is required.' });
    }
    if (Number(req.user?.id) === id) {
        return res.status(403).json({ success: false, message: 'Administrators cannot edit or deactivate their own account here.' });
    }

    const normalized = normalizeAccountInput(req.body);
    if (normalized.error) return res.status(400).json({ success: false, message: normalized.error });
    const account = normalized.account;
    const changePassword = typeof account.password === 'string' && account.password.length > 0;
    let passwordHash = null;
    if (changePassword) {
        try {
            passwordHash = await bcrypt.hash(account.password, 10);
        } catch (_) {
            return res.status(500).json({ success: false, message: 'Unable to secure the account password.' });
        }
    }

    const transaction = new sql.Transaction();
    let transactionStarted = false;
    try {
        await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
        transactionStarted = true;
        await acquireAccountWriteLock(transaction);

        const existingResult = await new sql.Request(transaction)
            .input('id', sql.TinyInt, id)
            .query(`
                SELECT id, fullname, username, email, role,
                    CASE WHEN LOWER(LTRIM(RTRIM(is_active))) IN ('t', 'true', '1') THEN CAST(1 AS BIT) ELSE CAST(0 AS BIT) END AS is_active
                FROM dbo.admins
                WHERE id = @id;
            `);
        const existing = existingResult.recordset[0];
        if (!existing) {
            await rollback(transaction);
            return res.status(404).json({ success: false, message: 'Account not found.' });
        }
        if (!MANAGED_ROLES.has(String(existing.role || '').trim().toLowerCase())) {
            await rollback(transaction);
            return res.status(403).json({ success: false, message: 'Only dispatcher and responder accounts can be managed here.' });
        }

        const authResult = await new sql.Request(transaction)
            .input('id', sql.TinyInt, id)
            .query('SELECT admin_id FROM dbo.admin_auth WHERE admin_id = @id;');
        if (!authResult.recordset.length) {
            await rollback(transaction);
            return res.status(409).json({ success: false, message: 'The account has no authentication record and cannot be updated.' });
        }

        const duplicateMessage = await checkForDuplicates(transaction, account, id);
        if (duplicateMessage) {
            await rollback(transaction);
            return res.status(409).json({ success: false, message: duplicateMessage });
        }

        await new sql.Request(transaction)
            .input('id', sql.TinyInt, id)
            .input('fullname', sql.NVarChar(50), account.fullname)
            .input('email', sql.NVarChar(50), account.email)
            .input('username', sql.NVarChar(50), account.username)
            .input('role', sql.NVarChar(50), account.role)
            .input('isActive', sql.NVarChar(50), account.is_active ? 't' : 'f')
            .query(`
                UPDATE dbo.admins
                SET fullname = @fullname,
                    email = @email,
                    username = @username,
                    role = @role,
                    is_active = @isActive
                WHERE id = @id;
            `);

        await new sql.Request(transaction)
            .input('id', sql.TinyInt, id)
            .input('email', sql.NVarChar(320), account.email)
            .input('passwordHash', sql.NVarChar(255), passwordHash)
            .input('changePassword', sql.Bit, changePassword)
            .query(`
                UPDATE dbo.admin_auth
                SET email = @email,
                    password_hash = CASE WHEN @changePassword = 1 THEN @passwordHash ELSE password_hash END,
                    updated_at = SYSDATETIMEOFFSET()
                WHERE admin_id = @id;
            `);

        await logAccountActivity(
            transaction,
            req.user,
            'update_account',
            `Updated ${account.role} account ${account.username}.`,
            id,
            {
                old_values: { fullname: existing.fullname, username: existing.username, email: existing.email, role: existing.role, is_active: Boolean(existing.is_active) },
                new_values: { fullname: account.fullname, username: account.username, email: account.email, role: account.role, is_active: account.is_active, password_changed: changePassword }
            }
        );

        await transaction.commit();
        transactionStarted = false;
        return res.status(200).json({
            success: true,
            message: 'Account updated successfully.',
            account: { id, fullname: account.fullname, username: account.username, email: account.email, role: account.role, is_active: account.is_active }
        });
    } catch (error) {
        if (transactionStarted) await rollback(transaction);
        if (isDuplicateKeyError(error)) {
            return res.status(409).json({ success: false, message: 'That username or email address is already in use.' });
        }
        console.error('[Accounts] Account update failed.', error?.number || error?.code || 'database error');
        return res.status(500).json({ success: false, message: 'Unable to update the account.' });
    }
};

module.exports = { listAccounts, createAccount, updateAccount };
