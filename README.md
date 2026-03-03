# Mini Detail Library App

A small application that allows users to view architectural details, search them, provide drawing context, and receive suggested details with explanations.

**PiAxis – Junior Engineer Assignment 1**

---

## Tech Stack

- **Backend:** Node.js + Express.js
- **Database:** PostgreSQL
- **Frontend:** Vanilla HTML/CSS/JavaScript (served by Express)

---

## Prerequisites

- **Node.js** (v16+ recommended)
- **PostgreSQL** (v12+ recommended) running locally on port 5432

---

## Setup Instructions

### 1. Clone / navigate to the project

```bash
cd mini-detail-library
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure database connection (if needed)

By default the app connects to PostgreSQL with:
- **User:** `postgres`
- **Password:** `postgres`
- **Host:** `localhost`
- **Port:** `5432`

You can override these using environment variables:

```bash
export DB_USER=postgres
export DB_PASSWORD=your_password
export DB_HOST=localhost
export DB_PORT=5432
```

### 4. Setup database & seed data

```bash
npm run db:setup
```

This will:
- Create the `piaxis_local` database
- Create `details` and `detail_usage_rules` tables
- Insert the 3 required seed records into each table

### 5. Start the server

```bash
npm start
```

The app will be available at **http://localhost:3000**

---

## API Endpoints

### `GET /details`
Returns all details from the database.

**Response:**
```json
[
  {
    "id": 1,
    "title": "External Wall – Slab Junction Waterproofing",
    "category": "Wall",
    "tags": "wall,slab,waterproofing,external",
    "description": "Waterproof membrane continuity at external wall and slab junction"
  }
]
```

### `GET /details/search?q=<search_text>`
Searches details by title, tags, and description.

**Example:** `GET /details/search?q=window`

### `POST /suggest-detail`
Suggests the most relevant detail based on drawing context.

**Request Body:**
```json
{
  "host_element": "External Wall",
  "adjacent_element": "Slab",
  "exposure": "External"
}
```

**Response:**
```json
{
  "match_found": true,
  "suggestion": {
    "id": 1,
    "title": "External Wall – Slab Junction Waterproofing",
    "category": "Wall",
    "tags": "wall,slab,waterproofing,external",
    "description": "Waterproof membrane continuity at external wall and slab junction"
  },
  "explanation": "Suggested \"External Wall – Slab Junction Waterproofing\" because host element \"External Wall\" matches, adjacent element \"Slab\" matches, exposure \"External\" matches. Waterproof membrane continuity at external wall and slab junction.",
  "match_score": 3
}
```

---

## UI Features

1. **Display list of details** – All details are shown on page load
2. **Search details** – Text input to search by title, tags, or description
3. **Suggest detail form** – Dropdowns for Host Element, Adjacent Element, and Exposure
4. **Request detail suggestion** – Button to submit the form
5. **Display suggested detail & explanation** – Shows the matched detail with a reason

---

## Project Structure

```
mini-detail-library/
├── db/
│   ├── pool.js          # PostgreSQL connection pool
│   ├── setup.js         # Database creation & seeding script (Assignment 1)
│   └── setup-rls.js     # RLS setup script (Assignment 2)
├── public/
│   └── index.html       # Frontend UI (single-page)
├── server.js            # Express server with all API endpoints
├── package.json         # Project config & dependencies
└── README.md            # This file
```

---

## Matching Logic (Part 3)

The `/suggest-detail` endpoint implements the following logic:

1. **Match input context against `detail_usage_rules`**: Each field (`host_element`, `adjacent_element`, `exposure`) from the request is compared against corresponding columns in the `detail_usage_rules` table (case-insensitive).

2. **Scoring**: Each matching field contributes 1 point to a `match_score` (max 3). Only rules with at least 1 matching field are considered.

3. **Best match**: The detail with the highest score is returned.

4. **Explanation**: A natural-language explanation is generated listing which fields matched and why.

5. **No match**: If no rule matches any input field, the API returns `match_found: false` with a descriptive message.

---

## Assignment 2: Row-Level Security (RLS)

### Setup

After running Assignment 1 setup, run:

```bash
npm run db:setup-rls
```

Or run both together:

```bash
npm run db:setup-all
```

This will:
- Create the `users` table with 3 users (1 admin, 2 architects)
- Add `source` and `created_by` columns to the `details` table
- Update details with source values (`standard` / `user_project`)
- Create PostgreSQL roles (`app_admin`, `app_architect`)
- Enable Row-Level Security on the `details` table
- Create RLS policies

### Database Schema Changes

**Table: `users`**

| Column | Type | Description |
|--------|------|-------------|
| id | SERIAL PK | User ID |
| email | VARCHAR(255) | User email (unique) |
| role | VARCHAR(50) | `admin` or `architect` |

**Table: `details` (updated columns)**

| Column | Type | Description |
|--------|------|-------------|
| source | VARCHAR(50) | `standard` or `user_project` |
| created_by | INTEGER FK → users.id | Owner of user_project details |

### Seed Users

| id | email | role |
|----|-------|------|
| 1 | admin@piaxis.com | admin |
| 2 | architect1@piaxis.com | architect |
| 3 | architect2@piaxis.com | architect |

### Seed Data: `details.source`

| detail_id | source | created_by |
|-----------|--------|------------|
| 1 | standard | NULL |
| 2 | standard | NULL |
| 3 | user_project | 2 (architect1) |

---

### RLS Policies

RLS is **enabled and forced** on the `details` table.

| Policy Name | Role | Rule | Description |
|-------------|------|------|-------------|
| `admin_see_all` | `app_admin` | `USING (true)` | Admin can see **all** details |
| `architect_see_standard` | `app_architect` | `USING (source = 'standard')` | Architect can see all standard details |
| `architect_see_own_projects` | `app_architect` | `USING (source = 'user_project' AND created_by = current_setting('app.current_user_id')::INTEGER)` | Architect can only see user_project details they created |
| `postgres_bypass` | `postgres` | `USING (true)` | Allows Assignment 1 APIs to work without RLS restrictions |

**SQL for policies:**

```sql
-- Enable RLS
ALTER TABLE details ENABLE ROW LEVEL SECURITY;
ALTER TABLE details FORCE ROW LEVEL SECURITY;

-- Policy 1: Admin sees all
CREATE POLICY admin_see_all ON details
  FOR SELECT TO app_admin USING (true);

-- Policy 2: Architect sees standard details
CREATE POLICY architect_see_standard ON details
  FOR SELECT TO app_architect USING (source = 'standard');

-- Policy 3: Architect sees own user_project details
CREATE POLICY architect_see_own_projects ON details
  FOR SELECT TO app_architect
  USING (
    source = 'user_project'
    AND created_by = current_setting('app.current_user_id')::INTEGER
  );
```

---

### Secure API Endpoint

#### `GET /secure/details`

Returns details filtered by RLS policies based on the authenticated user.

**Authentication:** Pass user email via `X-User-Email` header.

**Example requests:**

```bash
# As admin — sees ALL 3 details
curl -H "X-User-Email: admin@piaxis.com" http://localhost:3000/secure/details

# As architect1 — sees 3 details (2 standard + 1 own user_project)
curl -H "X-User-Email: architect1@piaxis.com" http://localhost:3000/secure/details

# As architect2 — sees only 2 details (2 standard, no own user_projects)
curl -H "X-User-Email: architect2@piaxis.com" http://localhost:3000/secure/details
```

**Response format:**
```json
{
  "authenticated_as": {
    "id": 2,
    "email": "architect1@piaxis.com",
    "role": "architect"
  },
  "pg_role_used": "app_architect",
  "details_visible": [...],
  "count": 3
}
```

### How to Switch Users/Roles

Simply change the `X-User-Email` header value in your request:

| Header Value | Role | Expected Visible Details |
|-------------|------|------------------------|
| `admin@piaxis.com` | admin | All 3 details |
| `architect1@piaxis.com` | architect | Details 1, 2 (standard) + Detail 3 (own user_project) = 3 |
| `architect2@piaxis.com` | architect | Details 1, 2 (standard) only = 2 |

### How RLS Works in This Implementation

1. The `X-User-Email` header identifies the user
2. Middleware looks up the user in the `users` table to get their role
3. A dedicated DB connection is used with `SET LOCAL ROLE` to switch to the appropriate PostgreSQL role (`app_admin` or `app_architect`)
4. `SET LOCAL app.current_user_id` is set so the `architect_see_own_projects` policy can check ownership
5. The query runs under RLS enforcement — PostgreSQL automatically filters rows
6. This ensures **database-level security** — the logic is in PostgreSQL policies, not application code
