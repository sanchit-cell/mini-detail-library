const { Client } = require('pg');

// Database connection config
const DB_CONFIG = {
  user: process.env.DB_USER || 'postgres',
  host: process.env.DB_HOST || 'localhost',
  password: process.env.DB_PASSWORD || 'postgres',
  port: process.env.DB_PORT || 5432,
};

const DB_NAME = 'piaxis_local';

async function setup() {
  // 1. Connect to default 'postgres' database to create our DB
  const adminClient = new Client({ ...DB_CONFIG, database: 'postgres' });
  await adminClient.connect();

  // Drop and recreate the database
  try {
    await adminClient.query(`DROP DATABASE IF EXISTS ${DB_NAME}`);
    console.log(`Dropped database "${DB_NAME}" if it existed.`);
  } catch (err) {
    console.log('Could not drop database (may not exist):', err.message);
  }

  try {
    await adminClient.query(`CREATE DATABASE ${DB_NAME}`);
    console.log(`Created database "${DB_NAME}".`);
  } catch (err) {
    if (err.code === '42P04') {
      console.log(`Database "${DB_NAME}" already exists.`);
    } else {
      throw err;
    }
  }
  await adminClient.end();

  // 2. Connect to our new database and create tables + seed data
  const client = new Client({ ...DB_CONFIG, database: DB_NAME });
  await client.connect();

  // Create tables
  await client.query(`
    CREATE TABLE IF NOT EXISTS details (
      id SERIAL PRIMARY KEY,
      title VARCHAR(255) NOT NULL,
      category VARCHAR(100) NOT NULL,
      tags TEXT NOT NULL,
      description TEXT NOT NULL
    );
  `);
  console.log('Created table "details".');

  await client.query(`
    CREATE TABLE IF NOT EXISTS detail_usage_rules (
      id SERIAL PRIMARY KEY,
      detail_id INTEGER NOT NULL REFERENCES details(id) ON DELETE CASCADE,
      host_element VARCHAR(255) NOT NULL,
      adjacent_element VARCHAR(255) NOT NULL,
      exposure VARCHAR(100) NOT NULL
    );
  `);
  console.log('Created table "detail_usage_rules".');

  // Seed details
  await client.query(`
    INSERT INTO details (id, title, category, tags, description) VALUES
    (1, 'External Wall – Slab Junction Waterproofing', 'Wall', 'wall,slab,waterproofing,external', 'Waterproof membrane continuity at external wall and slab junction'),
    (2, 'Window Sill Detail with Drip', 'Window', 'window,sill,drip,external', 'External window sill detail with drip groove'),
    (3, 'Internal Wall – Floor Junction', 'Wall', 'wall,floor,internal', 'Junction detail between internal wall and finished floor')
    ON CONFLICT (id) DO NOTHING;
  `);
  console.log('Seeded "details" table.');

  // Seed detail_usage_rules
  await client.query(`
    INSERT INTO detail_usage_rules (id, detail_id, host_element, adjacent_element, exposure) VALUES
    (1, 1, 'External Wall', 'Slab', 'External'),
    (2, 2, 'Window', 'External Wall', 'External'),
    (3, 3, 'Internal Wall', 'Floor', 'Internal')
    ON CONFLICT (id) DO NOTHING;
  `);
  console.log('Seeded "detail_usage_rules" table.');

  // Reset sequences
  await client.query(`SELECT setval('details_id_seq', (SELECT MAX(id) FROM details));`);
  await client.query(`SELECT setval('detail_usage_rules_id_seq', (SELECT MAX(id) FROM detail_usage_rules));`);

  await client.end();
  console.log('\n✅ Database setup complete!');
}

setup().catch((err) => {
  console.error('❌ Setup failed:', err);
  process.exit(1);
});
