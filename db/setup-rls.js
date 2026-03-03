const { Client } = require('pg');

// Database connection config (connects as superuser postgres)
const DB_CONFIG = {
  user: process.env.DB_USER || 'postgres',
  host: process.env.DB_HOST || 'localhost',
  password: process.env.DB_PASSWORD || 'postgres',
  port: process.env.DB_PORT || 5432,
};

const DB_NAME = 'piaxis_local';

async function setupRLS() {
  const client = new Client({ ...DB_CONFIG, database: DB_NAME });
  await client.connect();

  // ──────────────────────────────────────────────────────────
  // Step 1: Create 'users' table
  // ──────────────────────────────────────────────────────────
  await client.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      email VARCHAR(255) NOT NULL UNIQUE,
      role VARCHAR(50) NOT NULL CHECK (role IN ('admin', 'architect'))
    );
  `);
  console.log('✔ Created table "users".');

  // ──────────────────────────────────────────────────────────
  // Step 2: Add 'source' and 'created_by' columns to details
  // ──────────────────────────────────────────────────────────
  await client.query(`
    ALTER TABLE details
      ADD COLUMN IF NOT EXISTS source VARCHAR(50) DEFAULT 'standard'
        CHECK (source IN ('standard', 'user_project'));
  `);
  console.log('✔ Added "source" column to details.');

  await client.query(`
    ALTER TABLE details
      ADD COLUMN IF NOT EXISTS created_by INTEGER REFERENCES users(id);
  `);
  console.log('✔ Added "created_by" column to details.');

  // ──────────────────────────────────────────────────────────
  // Step 3: Seed users
  // ──────────────────────────────────────────────────────────
  await client.query(`
    INSERT INTO users (id, email, role) VALUES
      (1, 'admin@piaxis.com', 'admin'),
      (2, 'architect1@piaxis.com', 'architect'),
      (3, 'architect2@piaxis.com', 'architect')
    ON CONFLICT (id) DO NOTHING;
  `);
  await client.query(`SELECT setval('users_id_seq', (SELECT MAX(id) FROM users));`);
  console.log('✔ Seeded "users" table.');

  // ──────────────────────────────────────────────────────────
  // Step 4: Update details.source per assignment requirements
  //   detail_id 1 → standard
  //   detail_id 2 → standard
  //   detail_id 3 → user_project (created by architect1, user_id=2)
  // ──────────────────────────────────────────────────────────
  await client.query(`UPDATE details SET source = 'standard', created_by = NULL WHERE id = 1;`);
  await client.query(`UPDATE details SET source = 'standard', created_by = NULL WHERE id = 2;`);
  await client.query(`UPDATE details SET source = 'user_project', created_by = 2 WHERE id = 3;`);
  console.log('✔ Updated details.source and created_by.');

  // ──────────────────────────────────────────────────────────
  // Step 5: Create PostgreSQL roles for RLS
  // ──────────────────────────────────────────────────────────
  // Create the app roles if they don't exist
  for (const role of ['app_admin', 'app_architect']) {
    try {
      await client.query(`CREATE ROLE ${role} NOLOGIN;`);
      console.log(`✔ Created PostgreSQL role "${role}".`);
    } catch (err) {
      if (err.code === '42710') { // role already exists
        console.log(`  Role "${role}" already exists, skipping.`);
      } else {
        throw err;
      }
    }
  }

  // Grant SELECT on details to both roles
  await client.query(`GRANT SELECT ON details TO app_admin;`);
  await client.query(`GRANT SELECT ON details TO app_architect;`);
  await client.query(`GRANT USAGE ON SCHEMA public TO app_admin;`);
  await client.query(`GRANT USAGE ON SCHEMA public TO app_architect;`);
  console.log('✔ Granted permissions to roles.');

  // ──────────────────────────────────────────────────────────
  // Step 6: Enable Row-Level Security on 'details'
  // ──────────────────────────────────────────────────────────
  await client.query(`ALTER TABLE details ENABLE ROW LEVEL SECURITY;`);
  console.log('✔ Enabled RLS on "details" table.');

  // Force RLS even for table owner (postgres) — needed for testing
  await client.query(`ALTER TABLE details FORCE ROW LEVEL SECURITY;`);
  console.log('✔ Forced RLS on "details" table (applies to owner too).');

  // ──────────────────────────────────────────────────────────
  // Step 7: Create RLS Policies
  // ──────────────────────────────────────────────────────────

  // Drop existing policies first (idempotent)
  try { await client.query(`DROP POLICY IF EXISTS admin_see_all ON details;`); } catch (e) {}
  try { await client.query(`DROP POLICY IF EXISTS architect_see_standard ON details;`); } catch (e) {}
  try { await client.query(`DROP POLICY IF EXISTS architect_see_own_projects ON details;`); } catch (e) {}
  try { await client.query(`DROP POLICY IF EXISTS postgres_bypass ON details;`); } catch (e) {}

  // Policy 1: admin can see ALL details
  await client.query(`
    CREATE POLICY admin_see_all ON details
      FOR SELECT
      TO app_admin
      USING (true);
  `);
  console.log('✔ Created policy "admin_see_all" — admin can see all details.');

  // Policy 2: architect can see 'standard' details
  await client.query(`
    CREATE POLICY architect_see_standard ON details
      FOR SELECT
      TO app_architect
      USING (source = 'standard');
  `);
  console.log('✔ Created policy "architect_see_standard" — architect can see standard details.');

  // Policy 3: architect can see 'user_project' details they created
  await client.query(`
    CREATE POLICY architect_see_own_projects ON details
      FOR SELECT
      TO app_architect
      USING (
        source = 'user_project'
        AND created_by = current_setting('app.current_user_id')::INTEGER
      );
  `);
  console.log('✔ Created policy "architect_see_own_projects" — architect can see own user_project details.');

  // Policy for postgres superuser (so Assignment 1 APIs still work)
  await client.query(`
    CREATE POLICY postgres_bypass ON details
      FOR SELECT
      TO postgres
      USING (true);
  `);
  console.log('✔ Created policy "postgres_bypass" — postgres user bypass for Assignment 1 APIs.');

  await client.end();
  console.log('\n✅ RLS setup complete!');
  console.log('\n📋 RLS Policies Summary:');
  console.log('   ┌─────────────────────────────────┬───────────────┬──────────────────────────────────────────┐');
  console.log('   │ Policy Name                     │ Role          │ Rule                                     │');
  console.log('   ├─────────────────────────────────┼───────────────┼──────────────────────────────────────────┤');
  console.log('   │ admin_see_all                   │ app_admin     │ Can see ALL details                      │');
  console.log('   │ architect_see_standard          │ app_architect │ Can see details where source=standard     │');
  console.log('   │ architect_see_own_projects      │ app_architect │ Can see own user_project details          │');
  console.log('   │ postgres_bypass                 │ postgres      │ Bypass RLS (Assignment 1 compatibility)   │');
  console.log('   └─────────────────────────────────┴───────────────┴──────────────────────────────────────────┘');
}

setupRLS().catch((err) => {
  console.error('❌ RLS setup failed:', err);
  process.exit(1);
});
