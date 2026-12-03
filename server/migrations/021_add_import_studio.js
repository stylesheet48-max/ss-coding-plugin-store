const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS acode_import_plugin (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    author TEXT,
    author_github TEXT,
    author_url TEXT,
    repository_url TEXT,
    source_zip_url TEXT,
    source_icon_url TEXT,
    original_version TEXT,
    ss_version TEXT,
    ss_name TEXT,
    ss_description TEXT,
    changelogs TEXT,
    category TEXT DEFAULT 'general',
    keywords_json TEXT,
    supported_editor TEXT DEFAULT 'cm',
    min_version_code INTEGER DEFAULT -1,
    downloads_remote INTEGER DEFAULT 0,
    votes_up_remote INTEGER DEFAULT 0,
    license_name TEXT DEFAULT 'Unknown',
    license_status TEXT DEFAULT 'review_only',
    copyright_notice TEXT,
    attribution_text TEXT,
    redistribution_allowed INTEGER DEFAULT 0,
    modification_allowed INTEGER DEFAULT 0,
    license_verified_by_admin INTEGER DEFAULT 0,
    permission_note TEXT,
    import_status TEXT DEFAULT 'discovered',
    conversion_status TEXT DEFAULT 'not_analyzed',
    conversion_notes TEXT,
    publish_status TEXT DEFAULT 'not_published',
    original_sha256 TEXT,
    built_sha256 TEXT,
    error_message TEXT,
    retry_count INTEGER DEFAULT 0,
    workspace_path TEXT,
    imported_at DATETIME,
    converted_at DATETIME,
    published_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS acode_import_job (
    id TEXT PRIMARY KEY,
    job_type TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'running',
    total_count INTEGER DEFAULT 0,
    processed_count INTEGER DEFAULT 0,
    success_count INTEGER DEFAULT 0,
    failed_count INTEGER DEFAULT 0,
    skipped_count INTEGER DEFAULT 0,
    current_plugin_id TEXT,
    error_summary TEXT,
    started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    finished_at DATETIME
  );

  CREATE TABLE IF NOT EXISTS acode_import_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id TEXT,
    plugin_id TEXT,
    level TEXT NOT NULL DEFAULT 'info',
    phase TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS idx_acode_import_status ON acode_import_plugin (import_status, conversion_status, publish_status);
  CREATE INDEX IF NOT EXISTS idx_acode_import_license ON acode_import_plugin (license_status, category);
  CREATE INDEX IF NOT EXISTS idx_acode_import_log_job ON acode_import_log (job_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_acode_import_log_plugin ON acode_import_log (plugin_id, created_at);
`;

module.exports = {
  version: 21,
  name: 'add_import_studio',
  SCHEMA_SQL,
  up(db) {
    db.exec(SCHEMA_SQL);
  },
};
