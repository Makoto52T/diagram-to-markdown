/**
 * Diagram-to-Markdown Backend v3 — MySQL
 * Port 8889 | DB: diagram_to_markdown
 */
const express = require('express');
const cors = require('cors');
const mysql = require('mysql2/promise');

const app = express();
const PORT = 8889;

// ── MySQL Pool ──────────────────────────────────────────────
const pool = mysql.createPool({
  host: 'localhost',
  user: 'dtm_user',
  password: 'dtm_secret_2026',
  database: 'diagram_to_markdown',
  waitForConnections: true,
  connectionLimit: 10,
});

// ── Middleware ────────────────────────────────────────────────
app.use(cors());
app.use(express.json({ limit: '5mb' }));

// ── Helpers ──────────────────────────────────────────────────
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

async function touch(pid) {
  await pool.query('UPDATE projects SET updated_at = NOW() WHERE id = ?', [pid]);
}

// ═══════════════ PROJECTS ═════════════════════════════════════

app.post('/api/projects', async (req, res) => {
  const { name } = req.body;
  if (!name?.trim()) return res.status(400).json({ error: 'Project name required' });
  const id = uid();
  await pool.query('INSERT INTO projects (id, name) VALUES (?, ?)', [id, name.trim()]);
  res.json({ id, name: name.trim() });
});

app.get('/api/projects/:id/full', async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM projects WHERE id = ?', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Not found' });
  const project = rows[0];

  const [nodes] = await pool.query('SELECT * FROM nodes WHERE project_id = ? ORDER BY created_at ASC', [req.params.id]);
  const [funcs] = await pool.query(
    'SELECT f.* FROM functions f JOIN nodes n ON f.node_id = n.id WHERE n.project_id = ? ORDER BY f.sort_order ASC',
    [req.params.id]
  );
  const [edges] = await pool.query('SELECT * FROM edges WHERE project_id = ? ORDER BY created_at ASC', [req.params.id]);

  res.json({ project, nodes, functions: funcs, edges });
});

app.patch('/api/projects/:id', async (req, res) => {
  const { name } = req.body;
  if (!name) return res.status(400).json({ error: 'Name required' });
  await pool.query('UPDATE projects SET name = ?, updated_at = NOW() WHERE id = ?', [name.trim(), req.params.id]);
  res.json({ ok: true });
});

app.delete('/api/projects/:id', async (req, res) => {
  await pool.query('DELETE FROM projects WHERE id = ?', [req.params.id]);
  res.json({ ok: true });
});

// ═══════════════ NODES ═══════════════════════════════════════

app.get('/api/projects/:pid/nodes', async (req, res) => {
  const [rows] = await pool.query(
    `SELECT n.*, COUNT(f.id) as function_count
     FROM nodes n LEFT JOIN functions f ON f.node_id = n.id
     WHERE n.project_id = ? GROUP BY n.id ORDER BY n.created_at ASC`,
    [req.params.pid]
  );
  res.json(rows);
});

app.post('/api/projects/:pid/nodes', async (req, res) => {
  const { name, x, y, w, h, color } = req.body;
  const id = uid();
  await pool.query(
    'INSERT INTO nodes (id, project_id, name, x, y, w, h, color) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [id, req.params.pid, name || 'New Node', x || 0, y || 0, w || 200, h || 80, color || '#1e293b']
  );
  await touch(req.params.pid);
  res.json({ id, project_id: req.params.pid, name: name || 'New Node', x: x || 0, y: y || 0, w: w || 200, h: h || 80, color: color || '#1e293b', function_count: 0 });
});

app.patch('/api/nodes/:id', async (req, res) => {
  const { name, x, y, w, h, color } = req.body;
  const [rows] = await pool.query('SELECT * FROM nodes WHERE id = ?', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Not found' });

  const sets = [], vals = [];
  if (name !== undefined) { sets.push('name = ?'); vals.push(name); }
  if (x !== undefined) { sets.push('x = ?'); vals.push(x); }
  if (y !== undefined) { sets.push('y = ?'); vals.push(y); }
  if (w !== undefined) { sets.push('w = ?'); vals.push(w); }
  if (h !== undefined) { sets.push('h = ?'); vals.push(h); }
  if (color !== undefined) { sets.push('color = ?'); vals.push(color); }
  if (sets.length) {
    vals.push(req.params.id);
    await pool.query(`UPDATE nodes SET ${sets.join(', ')} WHERE id = ?`, vals);
  }
  await touch(rows[0].project_id);
  res.json({ ok: true });
});

app.delete('/api/nodes/:id', async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM nodes WHERE id = ?', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Not found' });
  await pool.query('DELETE FROM nodes WHERE id = ?', [req.params.id]);
  await touch(rows[0].project_id);
  res.json({ ok: true });
});

// ═══════════════ FUNCTIONS (inside node) ══════════════════════

app.get('/api/nodes/:nid/functions', async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM functions WHERE node_id = ? ORDER BY sort_order ASC', [req.params.nid]);
  res.json(rows);
});

app.post('/api/nodes/:nid/functions', async (req, res) => {
  const { name, category, icon, description } = req.body;
  if (!name?.trim()) return res.status(400).json({ error: 'Function name required' });

  const [dup] = await pool.query('SELECT id FROM functions WHERE node_id = ? AND LOWER(name) = LOWER(?)', [req.params.nid, name.trim()]);
  if (dup.length) return res.status(409).json({ error: 'DUPLICATE', message: `"${name.trim()}" already exists in this node` });

  const [mx] = await pool.query('SELECT MAX(sort_order) as mx FROM functions WHERE node_id = ?', [req.params.nid]);
  const sort = (mx[0]?.mx || 0) + 1;
  const id = uid();
  await pool.query('INSERT INTO functions (id, node_id, name, category, icon, description, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [id, req.params.nid, name.trim(), category || 'Core', icon || '⚙️', description || '', sort]);

  const [node] = await pool.query('SELECT project_id FROM nodes WHERE id = ?', [req.params.nid]);
  if (node.length) await touch(node[0].project_id);

  res.json({ id, node_id: req.params.nid, name: name.trim(), category: category || 'Core', icon: icon || '⚙️', description: description || '', sort_order: sort });
});

app.patch('/api/functions/:id', async (req, res) => {
  const [fn] = await pool.query('SELECT * FROM functions WHERE id = ?', [req.params.id]);
  if (!fn.length) return res.status(404).json({ error: 'Not found' });
  const { name, category, icon, description } = req.body;

  if (name && name.trim().toLowerCase() !== fn[0].name.toLowerCase()) {
    const [dup] = await pool.query('SELECT id FROM functions WHERE node_id = ? AND LOWER(name) = LOWER(?) AND id != ?', [fn[0].node_id, name.trim(), req.params.id]);
    if (dup.length) return res.status(409).json({ error: 'DUPLICATE', message: `"${name.trim()}" already exists` });
  }

  const sets = [], vals = [];
  if (name !== undefined) { sets.push('name = ?'); vals.push(name.trim()); }
  if (category !== undefined) { sets.push('category = ?'); vals.push(category); }
  if (icon !== undefined) { sets.push('icon = ?'); vals.push(icon); }
  if (description !== undefined) { sets.push('description = ?'); vals.push(description); }
  if (sets.length) { vals.push(req.params.id); await pool.query(`UPDATE functions SET ${sets.join(', ')} WHERE id = ?`, vals); }

  const [node] = await pool.query('SELECT project_id FROM nodes WHERE id = ?', [fn[0].node_id]);
  if (node.length) await touch(node[0].project_id);
  res.json({ ok: true });
});

app.delete('/api/functions/:id', async (req, res) => {
  const [fn] = await pool.query('SELECT * FROM functions WHERE id = ?', [req.params.id]);
  if (!fn.length) return res.status(404).json({ error: 'Not found' });
  await pool.query('DELETE FROM functions WHERE id = ?', [req.params.id]);
  const [node] = await pool.query('SELECT project_id FROM nodes WHERE id = ?', [fn[0].node_id]);
  if (node.length) await touch(node[0].project_id);
  res.json({ ok: true });
});

// ═══════════════ EDGES ═══════════════════════════════════════

app.get('/api/projects/:pid/edges', async (req, res) => {
  const [rows] = await pool.query(
    `SELECT e.*, fn.name as from_node_name, tn.name as to_node_name
     FROM edges e JOIN nodes fn ON e.from_node_id = fn.id JOIN nodes tn ON e.to_node_id = tn.id
     WHERE e.project_id = ? ORDER BY e.created_at ASC`,
    [req.params.pid]
  );
  res.json(rows);
});

app.post('/api/projects/:pid/edges', async (req, res) => {
  const { from_node_id, to_node_id, from_function_id, to_function_id, label } = req.body;
  if (!from_node_id || !to_node_id) return res.status(400).json({ error: 'from_node_id and to_node_id required' });
  if (from_node_id === to_node_id) return res.status(400).json({ error: 'Cannot connect node to itself' });

  const [dup] = await pool.query('SELECT id FROM edges WHERE project_id = ? AND from_node_id = ? AND to_node_id = ?', [req.params.pid, from_node_id, to_node_id]);
  if (dup.length) return res.status(409).json({ error: 'DUPLICATE', message: 'Edge already exists' });

  const id = uid();
  await pool.query('INSERT INTO edges (id, project_id, from_node_id, to_node_id, from_function_id, to_function_id, label) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [id, req.params.pid, from_node_id, to_node_id, from_function_id || null, to_function_id || null, label || '']);
  await touch(req.params.pid);
  res.json({ id, from_node_id, to_node_id, from_function_id: from_function_id || null, to_function_id: to_function_id || null, label: label || '' });
});

app.delete('/api/edges/:id', async (req, res) => {
  const [edge] = await pool.query('SELECT * FROM edges WHERE id = ?', [req.params.id]);
  if (!edge.length) return res.status(404).json({ error: 'Not found' });
  await pool.query('DELETE FROM edges WHERE id = ?', [req.params.id]);
  await touch(edge[0].project_id);
  res.json({ ok: true });
});

// ═══════════════ BULK SYNC ═══════════════════════════════════

app.post('/api/projects/:pid/sync', async (req, res) => {
  const { name, nodes, functions, edges } = req.body;
  const { pid } = req.params;
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    if (name) await conn.query('UPDATE projects SET name = ?, updated_at = NOW() WHERE id = ?', [name, pid]);

    if (Array.isArray(nodes)) {
      for (const n of nodes) {
        await conn.query(
          'INSERT INTO nodes (id, project_id, name, x, y, w, h, color) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE name=VALUES(name), x=VALUES(x), y=VALUES(y), w=VALUES(w), h=VALUES(h), color=VALUES(color)',
          [n.id, pid, n.name, n.x, n.y, n.w || 200, n.h || 80, n.color || '#1e293b']
        );
      }
    }

    if (Array.isArray(functions)) {
      for (const f of functions) {
        await conn.query(
          'INSERT INTO functions (id, node_id, name, category, icon, description, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE name=VALUES(name), node_id=VALUES(node_id), category=VALUES(category), icon=VALUES(icon), description=VALUES(description), sort_order=VALUES(sort_order)',
          [f.id, f.node_id, f.name, f.category || 'Core', f.icon || '⚙️', f.description || '', f.sort_order || 0]
        );
      }
    }

    if (Array.isArray(edges)) {
      await conn.query('DELETE FROM edges WHERE project_id = ?', [pid]);
      for (const e of edges) {
        await conn.query('INSERT INTO edges (id, project_id, from_node_id, to_node_id, from_function_id, to_function_id, label) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [e.id, pid, e.from_node_id, e.to_node_id, e.from_function_id || null, e.to_function_id || null, e.label || '']);
      }
    }

    await conn.commit();
    res.json({ ok: true });
  } catch (e) {
    await conn.rollback();
    res.status(500).json({ error: e.message });
  } finally {
    conn.release();
  }
});

// ═══════════════ START ═══════════════════════════════════════

app.listen(PORT, '0.0.0.0', () => {
  console.log(`✅ Backend v3 (MySQL) on http://0.0.0.0:${PORT}`);
  console.log(`   DB: diagram_to_markdown @ localhost:3306`);
});
