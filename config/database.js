import "dotenv/config";
import pg from "pg";

const { Pool } = pg;
const isVercel = process.env.VERCEL === "1";
const databaseUrl = process.env.DATABASE_URL?.trim();

if (isVercel && !databaseUrl) {
    throw new Error(
        "DATABASE_URL não configurada na Vercel."
    );
}

let config;

if (databaseUrl) {
    const url = new URL(databaseUrl);

    url.searchParams.set("sslmode", "verify-full");

    config = {
        connectionString: url.toString()
    };

} else {
    config = {
        host: process.env.DB_HOST,
        port: process.env.DB_PORT,
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        database: process.env.DB_NAME
    };
}

const pool = new Pool(config);

export default pool;