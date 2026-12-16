
const sql = require('mssql/msnodesqlv8');
require('dotenv').config();

const config = {
    server: process.env.DB_SERVER,
    database: process.env.DB_DATABASE,
    driver: 'ODBC Driver 18 for SQL Server',
    options: {
        instanceName: process.env.DB_INSTANCE,
        trustedConnection: true,
        trustServerCertificate: true,
        encrypt: false
    }
};

const connectDB = async () => {
    try {
        await sql.connect(config);
        console.log('Connected to SafeZoneDB successfully!');
    } catch (error) {
        console.error('Database connection failed:', error.message);
        throw error;
    }
};

module.exports = { sql, connectDB };
