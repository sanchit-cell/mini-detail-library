const express = require('express');
const cors = require('cors');
const path = require('path');
const pool = require('./db/pool');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ─────────────────────────────────────────────
// API 1: List Details
// GET /details
// ─────────────────────────────────────────────
app.get('/details', async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, title, category, tags, description FROM details ORDER BY id'
    );
    res.json(result.rows);
  } catch (err) {
    console.error('Error fetching details:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ─────────────────────────────────────────────
// API 2: Search Details
// GET /details/search?q=<search_text>
// ─────────────────────────────────────────────
app.get('/details/search', async (req, res) => {
  try {
    const { q } = req.query;

    if (!q || q.trim() === '') {
      return res.json([]);
    }

    const searchTerm = `%${q.trim().toLowerCase()}%`;

    const result = await pool.query(
      `SELECT id, title, category, tags, description
       FROM details
       WHERE LOWER(title) LIKE $1
          OR LOWER(tags) LIKE $1
          OR LOWER(description) LIKE $1
       ORDER BY id`,
      [searchTerm]
    );

    res.json(result.rows);
  } catch (err) {
    console.error('Error searching details:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ─────────────────────────────────────────────
// API 3: Suggest Detail
// POST /suggest-detail
// ─────────────────────────────────────────────
app.post('/suggest-detail', async (req, res) => {
  try {
    const { host_element, adjacent_element, exposure } = req.body;

    if (!host_element && !adjacent_element && !exposure) {
      return res.status(400).json({
        error: 'At least one of host_element, adjacent_element, or exposure is required',
      });
    }

    // Build a scoring query: match against detail_usage_rules
    // Each matching field adds 1 to the score; we return the best match
    const result = await pool.query(
      `SELECT 
         d.id, d.title, d.category, d.tags, d.description,
         dur.host_element, dur.adjacent_element, dur.exposure,
         (
           CASE WHEN LOWER(dur.host_element) = LOWER($1) THEN 1 ELSE 0 END +
           CASE WHEN LOWER(dur.adjacent_element) = LOWER($2) THEN 1 ELSE 0 END +
           CASE WHEN LOWER(dur.exposure) = LOWER($3) THEN 1 ELSE 0 END
         ) AS match_score
       FROM detail_usage_rules dur
       JOIN details d ON d.id = dur.detail_id
       WHERE (
           CASE WHEN LOWER(dur.host_element) = LOWER($1) THEN 1 ELSE 0 END +
           CASE WHEN LOWER(dur.adjacent_element) = LOWER($2) THEN 1 ELSE 0 END +
           CASE WHEN LOWER(dur.exposure) = LOWER($3) THEN 1 ELSE 0 END
         ) > 0
       ORDER BY match_score DESC
       LIMIT 1`,
      [host_element || '', adjacent_element || '', exposure || '']
    );

    if (result.rows.length === 0) {
      return res.json({
        match_found: false,
        message: 'No matching detail found for the given context.',
        suggestion: null,
      });
    }

    const match = result.rows[0];

    // Build explanation
    const reasons = [];
    if (host_element && match.host_element.toLowerCase() === host_element.toLowerCase()) {
      reasons.push(`host element "${host_element}" matches`);
    }
    if (adjacent_element && match.adjacent_element.toLowerCase() === adjacent_element.toLowerCase()) {
      reasons.push(`adjacent element "${adjacent_element}" matches`);
    }
    if (exposure && match.exposure.toLowerCase() === exposure.toLowerCase()) {
      reasons.push(`exposure "${exposure}" matches`);
    }

    const explanation = `Suggested "${match.title}" because ${reasons.join(', ')}. ${match.description}.`;

    res.json({
      match_found: true,
      suggestion: {
        id: match.id,
        title: match.title,
        category: match.category,
        tags: match.tags,
        description: match.description,
      },
      explanation,
      match_score: match.match_score,
    });
  } catch (err) {
    console.error('Error suggesting detail:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ─────────────────────────────────────────────────────────
// ASSIGNMENT 2: Row-Level Security
// ─────────────────────────────────────────────────────────

// Auth middleware — reads user from X-User-Email header
// Maps user email → role and user_id for RLS enforcement
async function rlsAuthMiddleware(req, res, next) {
  const userEmail = req.headers['x-user-email'];

  if (!userEmail) {
    return res.status(401).json({
      error: 'Missing X-User-Email header. Provide a user email to authenticate.',
      hint: 'Available users: admin@piaxis.com (admin), architect1@piaxis.com (architect), architect2@piaxis.com (architect)',
    });
  }

  try {
    // Look up user in the database
    const result = await pool.query(
      'SELECT id, email, role FROM users WHERE email = $1',
      [userEmail.toLowerCase()]
    );

    if (result.rows.length === 0) {
      return res.status(403).json({
        error: `User "${userEmail}" not found.`,
        hint: 'Available users: admin@piaxis.com (admin), architect1@piaxis.com (architect), architect2@piaxis.com (architect)',
      });
    }

    req.currentUser = result.rows[0];
    next();
  } catch (err) {
    console.error('Auth middleware error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
}

// GET /secure/details
// Returns details respecting RLS policies based on the connected user
app.get('/secure/details', rlsAuthMiddleware, async (req, res) => {
  const user = req.currentUser;
  const pgRole = user.role === 'admin' ? 'app_admin' : 'app_architect';

  // Get a dedicated client from the pool so we can SET ROLE within a transaction
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Set the PostgreSQL role to enforce RLS
    await client.query(`SET LOCAL ROLE ${pgRole}`);

    // Set the current user id as a session variable (used by architect_see_own_projects policy)
    await client.query(`SET LOCAL app.current_user_id = '${user.id}'`);

    // Now query — RLS policies will be enforced
    const result = await client.query(
      'SELECT id, title, category, tags, description, source, created_by FROM details ORDER BY id'
    );

    await client.query('COMMIT');

    res.json({
      authenticated_as: {
        id: user.id,
        email: user.email,
        role: user.role,
      },
      pg_role_used: pgRole,
      details_visible: result.rows,
      count: result.rows.length,
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error in /secure/details:', err);
    res.status(500).json({ error: 'Internal server error' });
  } finally {
    client.release();
  }
});

// ─────────────────────────────────────────────
// Serve the frontend
// ─────────────────────────────────────────────
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Start server
app.listen(PORT, () => {
  console.log(`\n🚀 Server running at http://localhost:${PORT}`);
  console.log(`   API endpoints:`);
  console.log(`   GET  /details`);
  console.log(`   GET  /details/search?q=<text>`);
  console.log(`   POST /suggest-detail`);
  console.log(`   GET  /secure/details  (Header: X-User-Email)`);
});
