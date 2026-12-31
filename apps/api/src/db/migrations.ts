import type { DatabaseSync } from 'node:sqlite';

interface Migration {
  version: number;
  name: string;
  sql: string;
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial_vyntheryx_schema',
    sql: `
      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS provider_configs (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        base_url TEXT,
        encrypted_api_key TEXT NOT NULL DEFAULT '',
        default_model TEXT NOT NULL,
        is_default INTEGER NOT NULL DEFAULT 0,
        last_tested_at TEXT,
        last_test_status TEXT,
        last_test_message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cognitive_sessions (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        provider_id TEXT,
        model TEXT,
        status TEXT NOT NULL DEFAULT 'idle',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_cognitive_sessions_ws ON cognitive_sessions(workspace_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS cognitive_steps (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES cognitive_sessions(id) ON DELETE CASCADE,
        run_id TEXT NOT NULL,
        step_index INTEGER NOT NULL,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        latency_ms INTEGER NOT NULL DEFAULT 0,
        tokens_in INTEGER NOT NULL DEFAULT 0,
        tokens_out INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_cognitive_steps_session ON cognitive_steps(session_id, created_at ASC, step_index ASC);

      CREATE TABLE IF NOT EXISTS memory_nodes (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        tags_json TEXT NOT NULL DEFAULT '[]',
        importance REAL NOT NULL DEFAULT 0.7,
        source TEXT NOT NULL DEFAULT 'manual',
        embedding_json TEXT,
        embedding_model TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_memory_nodes_ws ON memory_nodes(workspace_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS thinkspaces (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_thinkspaces_ws ON thinkspaces(workspace_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS thinkspace_nodes (
        id TEXT PRIMARY KEY,
        thinkspace_id TEXT NOT NULL REFERENCES thinkspaces(id) ON DELETE CASCADE,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        x REAL NOT NULL DEFAULT 120,
        y REAL NOT NULL DEFAULT 120,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ts_nodes_ts ON thinkspace_nodes(thinkspace_id);

      CREATE TABLE IF NOT EXISTS thinkspace_edges (
        id TEXT PRIMARY KEY,
        thinkspace_id TEXT NOT NULL REFERENCES thinkspaces(id) ON DELETE CASCADE,
        source_node_id TEXT NOT NULL REFERENCES thinkspace_nodes(id) ON DELETE CASCADE,
        target_node_id TEXT NOT NULL REFERENCES thinkspace_nodes(id) ON DELETE CASCADE,
        relation TEXT NOT NULL,
        label TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ts_edges_ts ON thinkspace_edges(thinkspace_id);

      CREATE TABLE IF NOT EXISTS agent_definitions (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        role TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        system_prompt TEXT NOT NULL,
        provider_id TEXT,
        model TEXT,
        enabled_tools_json TEXT NOT NULL DEFAULT '[]',
        temperature REAL NOT NULL DEFAULT 0.3,
        is_builtin INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_agents_ws ON agent_definitions(workspace_id);

      CREATE TABLE IF NOT EXISTS orchestration_runs (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        goal TEXT NOT NULL,
        strategy TEXT NOT NULL,
        status TEXT NOT NULL,
        provider_id TEXT,
        model TEXT,
        plan_rationale TEXT NOT NULL DEFAULT '',
        final_synthesis TEXT NOT NULL DEFAULT '',
        error TEXT,
        total_tokens_in INTEGER NOT NULL DEFAULT 0,
        total_tokens_out INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        started_at TEXT,
        completed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_orch_runs_ws ON orchestration_runs(workspace_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS agent_tasks (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES orchestration_runs(id) ON DELETE CASCADE,
        task_key TEXT NOT NULL,
        title TEXT NOT NULL,
        instruction TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        agent_name TEXT NOT NULL,
        depends_on_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL,
        output TEXT NOT NULL DEFAULT '',
        tool_trace_json TEXT NOT NULL DEFAULT '[]',
        error TEXT,
        tokens_in INTEGER NOT NULL DEFAULT 0,
        tokens_out INTEGER NOT NULL DEFAULT 0,
        latency_ms INTEGER NOT NULL DEFAULT 0,
        started_at TEXT,
        completed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_agent_tasks_run ON agent_tasks(run_id);

      CREATE TABLE IF NOT EXISTS execution_events (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        source_type TEXT NOT NULL,
        source_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_exec_events_ws ON execution_events(workspace_id, created_at DESC);
    `,
  },
  {
    version: 2,
    name: 'vyntheryx_full_ecosystem_v2',
    sql: `
      ALTER TABLE cognitive_sessions ADD COLUMN mode TEXT NOT NULL DEFAULT 'auto';

      ALTER TABLE agent_definitions ADD COLUMN input_schema_json TEXT NOT NULL DEFAULT '{}';
      ALTER TABLE agent_definitions ADD COLUMN output_schema_json TEXT NOT NULL DEFAULT '{}';
      ALTER TABLE agent_definitions ADD COLUMN tasks_completed INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE agent_definitions ADD COLUMN tasks_failed INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE agent_definitions ADD COLUMN total_latency_ms INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE agent_definitions ADD COLUMN total_tokens INTEGER NOT NULL DEFAULT 0;

      CREATE TABLE IF NOT EXISTS workspace_settings (
        workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
        preferred_stack TEXT NOT NULL DEFAULT 'TypeScript + React + Node.js + SQLite',
        default_response_mode TEXT NOT NULL DEFAULT 'auto',
        autonomy_policy TEXT NOT NULL DEFAULT 'manual_approval',
        daily_schedule_enabled INTEGER NOT NULL DEFAULT 1,
        daily_schedule_hour_ist INTEGER NOT NULL DEFAULT 6,
        daily_schedule_minute_ist INTEGER NOT NULL DEFAULT 0,
        github_owner TEXT NOT NULL DEFAULT 'Gowthamkumar09',
        github_repo TEXT NOT NULL DEFAULT 'VYNTHERYX',
        encrypted_github_token TEXT NOT NULL DEFAULT '',
        deploy_webhook_url TEXT NOT NULL DEFAULT '',
        token_budget_limit INTEGER NOT NULL DEFAULT 2500000,
        auto_publish_growth INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS thinkspace_lab_sessions (
        id TEXT PRIMARY KEY,
        thinkspace_id TEXT NOT NULL REFERENCES thinkspaces(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        idea TEXT NOT NULL,
        problem_discovery TEXT NOT NULL,
        solution_directions_json TEXT NOT NULL DEFAULT '[]',
        role_contributions_json TEXT NOT NULL DEFAULT '[]',
        feasibility_json TEXT NOT NULL DEFAULT '{}',
        final_recommendation TEXT NOT NULL,
        roadmap_json TEXT NOT NULL DEFAULT '[]',
        converted_app_id TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ts_lab_ws ON thinkspace_lab_sessions(workspace_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS generated_applications (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        slug TEXT NOT NULL,
        description TEXT NOT NULL,
        category TEXT NOT NULL,
        tech_stack_json TEXT NOT NULL DEFAULT '[]',
        root_path TEXT NOT NULL,
        build_status TEXT NOT NULL DEFAULT 'pending',
        test_status TEXT NOT NULL DEFAULT 'pending',
        deployment_status TEXT NOT NULL DEFAULT 'not_deployed',
        preview_port INTEGER,
        preview_url TEXT,
        github_repo TEXT NOT NULL DEFAULT 'Gowthamkumar09/vyntheryx',
        github_branch TEXT NOT NULL DEFAULT 'main',
        latest_commit_sha TEXT,
        build_log TEXT NOT NULL DEFAULT '',
        test_log TEXT NOT NULL DEFAULT '',
        readme_markdown TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_gen_apps_ws ON generated_applications(workspace_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS bug_reports (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        application_id TEXT NOT NULL REFERENCES generated_applications(id) ON DELETE CASCADE,
        application_name TEXT NOT NULL,
        title TEXT NOT NULL,
        severity TEXT NOT NULL,
        category TEXT NOT NULL,
        affected_files_json TEXT NOT NULL DEFAULT '[]',
        root_cause TEXT NOT NULL DEFAULT '',
        evidence TEXT NOT NULL DEFAULT '',
        proposed_repair TEXT NOT NULL DEFAULT '',
        repair_branch TEXT,
        repair_commit_sha TEXT,
        verification_log TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'open',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_bugs_ws ON bug_reports(workspace_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS scheduler_runs (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        job_name TEXT NOT NULL,
        run_date_ist TEXT NOT NULL,
        status TEXT NOT NULL,
        trigger_type TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        generated_app_id TEXT,
        report_id TEXT,
        error TEXT,
        started_at TEXT NOT NULL,
        completed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_sched_runs_ws ON scheduler_runs(workspace_id, started_at DESC);

      CREATE TABLE IF NOT EXISTS engineering_reports (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        report_type TEXT NOT NULL,
        markdown TEXT NOT NULL,
        metrics_json TEXT NOT NULL DEFAULT '{}',
        file_path TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_eng_reports_ws ON engineering_reports(workspace_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS growth_profiles (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        application_id TEXT NOT NULL UNIQUE REFERENCES generated_applications(id) ON DELETE CASCADE,
        application_name TEXT NOT NULL,
        seo_description TEXT NOT NULL DEFAULT '',
        topics_json TEXT NOT NULL DEFAULT '[]',
        readme_score INTEGER NOT NULL DEFAULT 0,
        readme_recommendations_json TEXT NOT NULL DEFAULT '[]',
        target_communities_json TEXT NOT NULL DEFAULT '[]',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS growth_campaigns (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        application_id TEXT NOT NULL REFERENCES generated_applications(id) ON DELETE CASCADE,
        channel TEXT NOT NULL,
        title TEXT NOT NULL,
        body_markdown TEXT NOT NULL,
        hashtags_json TEXT NOT NULL DEFAULT '[]',
        approval_status TEXT NOT NULL DEFAULT 'pending_approval',
        scheduled_for TEXT,
        published_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_growth_camp_app ON growth_campaigns(application_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS growth_assets (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        application_id TEXT NOT NULL REFERENCES generated_applications(id) ON DELETE CASCADE,
        asset_type TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        file_path TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS growth_analytics (
        id TEXT PRIMARY KEY,
        application_id TEXT NOT NULL REFERENCES generated_applications(id) ON DELETE CASCADE,
        github_repo TEXT NOT NULL,
        connected INTEGER NOT NULL DEFAULT 0,
        stars INTEGER NOT NULL DEFAULT 0,
        forks INTEGER NOT NULL DEFAULT 0,
        watchers INTEGER NOT NULL DEFAULT 0,
        open_issues INTEGER NOT NULL DEFAULT 0,
        open_pull_requests INTEGER NOT NULL DEFAULT 0,
        views_14d INTEGER,
        clones_14d INTEGER,
        note TEXT NOT NULL DEFAULT '',
        captured_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 3,
    name: 'vyntheryx_github_ecosystem_v3',
    sql: `
      CREATE TABLE IF NOT EXISTS bot_repositories (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        repo_owner TEXT NOT NULL,
        repo_name TEXT NOT NULL,
        full_name TEXT NOT NULL UNIQUE,
        agent_role TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        local_path TEXT NOT NULL,
        html_url TEXT NOT NULL,
        default_branch TEXT NOT NULL DEFAULT 'main',
        latest_commit_sha TEXT,
        open_issues_count INTEGER NOT NULL DEFAULT 0,
        dev_status TEXT NOT NULL DEFAULT 'planned',
        technologies_json TEXT NOT NULL DEFAULT '[]',
        last_verified_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_bot_repos_ws ON bot_repositories(workspace_id, repo_name ASC);

      CREATE TABLE IF NOT EXISTS github_issue_records (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        repo_full_name TEXT NOT NULL,
        issue_number INTEGER NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT 'enhancement',
        priority TEXT NOT NULL DEFAULT 'medium',
        labels_json TEXT NOT NULL DEFAULT '[]',
        state TEXT NOT NULL DEFAULT 'open',
        html_url TEXT NOT NULL,
        linked_commit_sha TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(repo_full_name, issue_number)
      );
      CREATE INDEX IF NOT EXISTS idx_gh_issues_ws ON github_issue_records(workspace_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS daily_engineering_reports (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        run_date_ist TEXT NOT NULL,
        status TEXT NOT NULL,
        trigger_type TEXT NOT NULL,
        target_commits INTEGER NOT NULL DEFAULT 10,
        repos_inspected INTEGER NOT NULL DEFAULT 0,
        issues_discovered INTEGER NOT NULL DEFAULT 0,
        issues_created INTEGER NOT NULL DEFAULT 0,
        bugs_fixed INTEGER NOT NULL DEFAULT 0,
        features_implemented INTEGER NOT NULL DEFAULT 0,
        tests_executed INTEGER NOT NULL DEFAULT 0,
        tests_passed INTEGER NOT NULL DEFAULT 0,
        tests_failed INTEGER NOT NULL DEFAULT 0,
        commits_created INTEGER NOT NULL DEFAULT 0,
        commits_pushed INTEGER NOT NULL DEFAULT 0,
        commits_verified INTEGER NOT NULL DEFAULT 0,
        repos_updated_json TEXT NOT NULL DEFAULT '[]',
        security_findings_json TEXT NOT NULL DEFAULT '[]',
        pending_work_json TEXT NOT NULL DEFAULT '[]',
        failed_operations_json TEXT NOT NULL DEFAULT '[]',
        summary_markdown TEXT NOT NULL DEFAULT '',
        started_at TEXT NOT NULL,
        completed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_daily_eng_ws ON daily_engineering_reports(workspace_id, started_at DESC);

      CREATE TABLE IF NOT EXISTS daily_commit_items (
        id TEXT PRIMARY KEY,
        report_id TEXT NOT NULL REFERENCES daily_engineering_reports(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        repo_full_name TEXT NOT NULL,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        priority TEXT NOT NULL,
        assigned_agent TEXT NOT NULL,
        issue_number INTEGER,
        issue_url TEXT,
        branch_name TEXT,
        stage TEXT NOT NULL,
        commit_sha TEXT,
        commit_url TEXT,
        files_changed_json TEXT NOT NULL DEFAULT '[]',
        test_output TEXT NOT NULL DEFAULT '',
        error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_daily_items_rep ON daily_commit_items(report_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS job_queue (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        job_type TEXT NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'queued',
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        next_run_at TEXT NOT NULL,
        locked_by TEXT,
        error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_job_queue_status ON job_queue(status, next_run_at ASC);
    `,
  },
  {
    version: 4,
    name: 'vyntheryx_global_autonomy_v4',
    sql: `
      ALTER TABLE generated_applications ADD COLUMN language TEXT NOT NULL DEFAULT 'nodejs';
      ALTER TABLE generated_applications ADD COLUMN repo_url TEXT;

      CREATE TABLE IF NOT EXISTS research_sources (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        source_type TEXT NOT NULL,
        endpoint_url TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        last_scanned_at TEXT,
        scan_status TEXT NOT NULL DEFAULT 'never',
        last_error TEXT,
        items_discovered INTEGER NOT NULL DEFAULT 0,
        consecutive_failures INTEGER NOT NULL DEFAULT 0,
        retry_after TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(workspace_id, name)
      );
      CREATE INDEX IF NOT EXISTS idx_res_sources_ws ON research_sources(workspace_id, last_scanned_at ASC);

      CREATE TABLE IF NOT EXISTS discovered_problems (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        source_id TEXT REFERENCES research_sources(id) ON DELETE SET NULL,
        source_name TEXT NOT NULL,
        source_url TEXT NOT NULL,
        domain TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        evidence_summary TEXT NOT NULL DEFAULT '',
        classification TEXT NOT NULL,
        affected_users TEXT NOT NULL DEFAULT '',
        target_audience TEXT NOT NULL DEFAULT '',
        existing_solutions TEXT NOT NULL DEFAULT '',
        limitations TEXT NOT NULL DEFAULT '',
        required_technologies_json TEXT NOT NULL DEFAULT '[]',
        feasibility_score INTEGER NOT NULL DEFAULT 0,
        impact_score INTEGER NOT NULL DEFAULT 0,
        complexity_score INTEGER NOT NULL DEFAULT 0,
        security_risk_score INTEGER NOT NULL DEFAULT 0,
        overall_score INTEGER NOT NULL DEFAULT 0,
        decision TEXT NOT NULL DEFAULT 'reject',
        recommended_language TEXT NOT NULL DEFAULT 'nodejs',
        decision_rationale TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'discovered',
        linked_app_id TEXT,
        linked_issue_url TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_disc_prob_ws ON discovered_problems(workspace_id, overall_score DESC, created_at DESC);

      CREATE TABLE IF NOT EXISTS pull_request_records (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        repo_full_name TEXT NOT NULL,
        pr_number INTEGER NOT NULL,
        branch_name TEXT NOT NULL,
        head_sha TEXT NOT NULL,
        title TEXT NOT NULL,
        html_url TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'open',
        checks_passed INTEGER NOT NULL DEFAULT 0,
        merged INTEGER NOT NULL DEFAULT 0,
        merge_commit_sha TEXT,
        issue_number INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(repo_full_name, pr_number)
      );
      CREATE INDEX IF NOT EXISTS idx_pr_records_ws ON pull_request_records(workspace_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS deployment_targets (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        application_id TEXT NOT NULL REFERENCES generated_applications(id) ON DELETE CASCADE,
        provider TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'not_configured',
        live_url TEXT,
        health_http_status INTEGER,
        health_latency_ms INTEGER,
        note TEXT NOT NULL DEFAULT '',
        last_checked_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(application_id, provider)
      );
      CREATE INDEX IF NOT EXISTS idx_deploy_targets_ws ON deployment_targets(workspace_id, updated_at DESC);
    `,
  },
  {
    version: 5,
    name: 'vyntheryx_agent_evaluations_v5',
    sql: `
      CREATE TABLE IF NOT EXISTS agent_evaluations (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        report_id TEXT,
        agent TEXT NOT NULL,
        task_title TEXT NOT NULL,
        score INTEGER NOT NULL,
        grade TEXT NOT NULL,
        guardrails_ok INTEGER NOT NULL DEFAULT 0,
        tests_passed INTEGER,
        shipped INTEGER NOT NULL DEFAULT 0,
        tokens_total INTEGER NOT NULL DEFAULT 0,
        reasons_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_agent_evals_ws ON agent_evaluations(workspace_id, created_at DESC);
    `,
  },
  {
    version: 6,
    name: 'application_tombstones_v6',
    sql: `
      CREATE TABLE IF NOT EXISTS application_tombstones (
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        slug TEXT NOT NULL,
        deleted_at TEXT NOT NULL,
        PRIMARY KEY (workspace_id, slug)
      );
    `,
  },
  {
    // Additive only: one row per successful provider call so token
    // accounting and the budget hard stop survive process restarts.
    // workspace_id is deliberately NOT a cascading FK: deleting a
    // workspace must not erase the spend history that the budget
    // hard stop is computed from. No prompt/response text is stored.
    version: 7,
    name: 'token_usage_events_v7',
    sql: `
      CREATE TABLE IF NOT EXISTS token_usage_events (
        id TEXT PRIMARY KEY,
        workspace_id TEXT,
        provider_id TEXT NOT NULL DEFAULT '',
        provider_name TEXT NOT NULL DEFAULT '',
        provider_type TEXT NOT NULL DEFAULT '',
        model TEXT NOT NULL DEFAULT '',
        agent_id TEXT NOT NULL DEFAULT 'unattributed',
        source TEXT NOT NULL DEFAULT 'gateway',
        tokens_in INTEGER NOT NULL DEFAULT 0,
        tokens_out INTEGER NOT NULL DEFAULT 0,
        estimated_cost_usd REAL NOT NULL DEFAULT 0,
        cost_is_estimate INTEGER NOT NULL DEFAULT 1,
        latency_ms INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_token_usage_ws_ts
        ON token_usage_events(workspace_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_token_usage_agent
        ON token_usage_events(agent_id, source, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_token_usage_provider
        ON token_usage_events(provider_id, model, created_at DESC);
    `,
  },
  {
    version: 8,
    name: 'public_users_demo_missions_v8',
    sql: `
      CREATE TABLE IF NOT EXISTS public_users (
        id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
        password_hash TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS public_missions (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, ip_hash TEXT NOT NULL,
        title TEXT NOT NULL, goal TEXT NOT NULL, status TEXT NOT NULL,
        plan_json TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_public_missions_user ON public_missions(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_public_missions_ip ON public_missions(ip_hash, created_at DESC);
    `,
  },
];

export function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db
    .prepare('SELECT version FROM schema_migrations')
    .all() as Array<{ version: number }>;
  const applied = new Set(appliedRows.map((r) => r.version));

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    db.exec('BEGIN;');
    try {
      db.exec(migration.sql);
      db.prepare(
        'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
      ).run(migration.version, migration.name, new Date().toISOString());
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }
}
