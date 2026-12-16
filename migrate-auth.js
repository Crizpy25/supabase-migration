
const fs = require('fs');
const path = require('path');
const { parse } = require('csv-parse/sync');
const { sql, connectDB } = require('./config/db');

const CSV_PATH = path.join(__dirname, 'auth_migration.csv');

async function migrateAuth() {
    let transaction;
    let transactionStarted = false;

    try {
        // 1. Check the CSV file
        if (!fs.existsSync(CSV_PATH)) {
            throw new Error('auth_migration.csv was not found.');
        }

        const csvContent = fs.readFileSync(CSV_PATH, 'utf8');

        const records = parse(csvContent, {
            columns: true,
            skip_empty_lines: true,
            trim: true,
            bom: true
        });

        // 2. Validate the export
        if (records.length !== 8) {
            throw new Error(
                `Expected 8 accounts, but found ${records.length}.`
            );
        }

        const requiredColumns = [
            'admin_id',
            'auth_user_id',
            'email',
            'password_hash'
        ];

        for (const column of requiredColumns) {
            if (!records[0] || !(column in records[0])) {
                throw new Error(`Missing CSV column: ${column}`);
            }
        }

        const seenIds = new Set();
        const seenEmails = new Set();
        const seenAuthIds = new Set();

        for (const record of records) {
            const adminId = Number(record.admin_id);
            const email = record.email?.toLowerCase();
            const authId = record.auth_user_id;
            const hash = record.password_hash;

            if (
                !Number.isInteger(adminId) ||
                adminId < 0 ||
                adminId > 255
            ) {
                throw new Error('Invalid administrator ID.');
            }

            if (!email || !email.includes('@')) {
                throw new Error('Invalid email address in CSV.');
            }

            if (!/^[0-9a-f-]{36}$/i.test(authId || '')) {
                throw new Error('Invalid Supabase Auth UUID.');
            }

            if (!/^\$2[aby]\$\d{2}\$/.test(hash || '')) {
                throw new Error(
                    `Account ${adminId} does not contain a bcrypt hash.`
                );
            }

            if (
                seenIds.has(adminId) ||
                seenEmails.has(email) ||
                seenAuthIds.has(authId)
            ) {
                throw new Error('Duplicate account found in CSV.');
            }

            seenIds.add(adminId);
            seenEmails.add(email);
            seenAuthIds.add(authId);
        }

        // 3. Connect to SQL Server
        await connectDB();

        transaction = new sql.Transaction();
        await transaction.begin();
        transactionStarted = true;

        // 4. Verify each account and insert credentials
        for (const record of records) {
            const adminId = Number(record.admin_id);
            const email = record.email.toLowerCase();

            const accountCheck = await new sql.Request(transaction)
                .input('adminId', sql.TinyInt, adminId)
                .query(`
                    SELECT id
                    FROM dbo.admins
                    WHERE id = @adminId;
                `);

            if (accountCheck.recordset.length !== 1) {
                throw new Error(
                    `Administrator ID ${adminId} was not found.`
                );
            }

            const duplicateCheck = await new sql.Request(transaction)
                .input('adminId', sql.TinyInt, adminId)
                .input('email', sql.NVarChar(320), email)
                .input(
                    'authId',
                    sql.UniqueIdentifier,
                    record.auth_user_id
                )
                .query(`
                    SELECT admin_id
                    FROM dbo.admin_auth
                    WHERE admin_id = @adminId
                       OR email = @email
                       OR auth_user_id = @authId;
                `);

            if (duplicateCheck.recordset.length > 0) {
                throw new Error(
                    `Credentials already exist for administrator ${adminId}.`
                );
            }

            await new sql.Request(transaction)
                .input('adminId', sql.TinyInt, adminId)
                .input(
                    'authId',
                    sql.UniqueIdentifier,
                    record.auth_user_id
                )
                .input('email', sql.NVarChar(320), email)
                .input(
                    'passwordHash',
                    sql.NVarChar(255),
                    record.password_hash
                )
                .query(`
                    INSERT INTO dbo.admin_auth (
                        admin_id,
                        auth_user_id,
                        email,
                        password_hash
                    )
                    VALUES (
                        @adminId,
                        @authId,
                        @email,
                        @passwordHash
                    );
                `);
        }

        // 5. Commit only if all eight accounts succeeded
        await transaction.commit();
        transactionStarted = false;

        console.log('Authentication migration successful!');
        console.log(`Accounts migrated: ${records.length}`);
        console.log('Password hashes were transferred without modification.');

    } catch (error) {
        if (transactionStarted && transaction) {
            await transaction.rollback();
        }

        console.error('Authentication migration failed:', error.message);
        console.error('No partial migration was committed.');

        process.exitCode = 1;

    } finally {
        await sql.close();
    }
}

migrateAuth();
