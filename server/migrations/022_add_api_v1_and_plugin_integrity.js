const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

module.exports = {
  version: 22,
  name: 'add_api_v1_and_plugin_integrity',
  up(db) {
    const columns = db.prepare('PRAGMA table_info(plugin)').all().map((col) => col.name);
    if (!columns.includes('sha256')) {
      db.exec('ALTER TABLE plugin ADD COLUMN sha256 TEXT');
    }
    if (!columns.includes('package_size')) {
      db.exec('ALTER TABLE plugin ADD COLUMN package_size INTEGER DEFAULT 0');
    }

    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_login_token ON login (token);
      CREATE INDEX IF NOT EXISTS idx_login_user_type ON login (user_id, type);
      CREATE INDEX IF NOT EXISTS idx_app_auth_code_lookup ON app_auth_code (code, state, used);
      CREATE INDEX IF NOT EXISTS idx_plugin_status_downloads ON plugin (status, CAST(downloads AS INTEGER) DESC);
      CREATE INDEX IF NOT EXISTS idx_plugin_user_status ON plugin (user_id, status);
    `);

    const pluginsDir = path.resolve(__dirname, '../../data/plugins');
    if (fs.existsSync(pluginsDir)) {
      const rows = db.prepare('SELECT id FROM plugin').all();
      const updateStmt = db.prepare('UPDATE plugin SET sha256 = ?, package_size = ? WHERE id = ?');
      for (const row of rows) {
        const zipPath = path.join(pluginsDir, `${row.id}.zip`);
        if (!fs.existsSync(zipPath)) continue;
        try {
          const buf = fs.readFileSync(zipPath);
          const digest = crypto.createHash('sha256').update(buf).digest('hex');
          updateStmt.run(digest, buf.length, row.id);
        } catch {
          // Non-fatal during migration; runtime meta helper also computes on demand.
        }
      }
    }
  },
};
