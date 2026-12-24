-- Evidence is append-only: block UPDATE/DELETE on evidence tables at the database level.
-- The administrator's delete-run batch flips vv_flags.allow_delete to 1 for the duration of that atomic batch only.
CREATE TABLE IF NOT EXISTS vv_flags (k text PRIMARY KEY, v integer NOT NULL DEFAULT 0);
INSERT OR IGNORE INTO vv_flags (k, v) VALUES ('allow_delete', 0);
UPDATE vv_flags SET v = 0 WHERE k = 'allow_delete';

DROP TRIGGER IF EXISTS probe_results_no_update;
CREATE TRIGGER probe_results_no_update BEFORE UPDATE ON probe_results WHEN (SELECT v FROM vv_flags WHERE k = 'allow_delete') = 0 BEGIN SELECT RAISE(ABORT, 'table probe_results is immutable (append-only evidence)'); END;
DROP TRIGGER IF EXISTS probe_results_no_delete;
CREATE TRIGGER probe_results_no_delete BEFORE DELETE ON probe_results WHEN (SELECT v FROM vv_flags WHERE k = 'allow_delete') = 0 BEGIN SELECT RAISE(ABORT, 'table probe_results is immutable (append-only evidence)'); END;

DROP TRIGGER IF EXISTS evidence_items_no_update;
CREATE TRIGGER evidence_items_no_update BEFORE UPDATE ON evidence_items WHEN (SELECT v FROM vv_flags WHERE k = 'allow_delete') = 0 BEGIN SELECT RAISE(ABORT, 'table evidence_items is immutable (append-only evidence)'); END;
DROP TRIGGER IF EXISTS evidence_items_no_delete;
CREATE TRIGGER evidence_items_no_delete BEFORE DELETE ON evidence_items WHEN (SELECT v FROM vv_flags WHERE k = 'allow_delete') = 0 BEGIN SELECT RAISE(ABORT, 'table evidence_items is immutable (append-only evidence)'); END;

DROP TRIGGER IF EXISTS quality_scores_no_update;
CREATE TRIGGER quality_scores_no_update BEFORE UPDATE ON quality_scores WHEN (SELECT v FROM vv_flags WHERE k = 'allow_delete') = 0 BEGIN SELECT RAISE(ABORT, 'table quality_scores is immutable (append-only evidence)'); END;
DROP TRIGGER IF EXISTS quality_scores_no_delete;
CREATE TRIGGER quality_scores_no_delete BEFORE DELETE ON quality_scores WHEN (SELECT v FROM vv_flags WHERE k = 'allow_delete') = 0 BEGIN SELECT RAISE(ABORT, 'table quality_scores is immutable (append-only evidence)'); END;

DROP TRIGGER IF EXISTS comparisons_no_update;
CREATE TRIGGER comparisons_no_update BEFORE UPDATE ON comparisons WHEN (SELECT v FROM vv_flags WHERE k = 'allow_delete') = 0 BEGIN SELECT RAISE(ABORT, 'table comparisons is immutable (append-only evidence)'); END;
DROP TRIGGER IF EXISTS comparisons_no_delete;
CREATE TRIGGER comparisons_no_delete BEFORE DELETE ON comparisons WHEN (SELECT v FROM vv_flags WHERE k = 'allow_delete') = 0 BEGIN SELECT RAISE(ABORT, 'table comparisons is immutable (append-only evidence)'); END;

DROP TRIGGER IF EXISTS deployment_snapshots_no_update;
CREATE TRIGGER deployment_snapshots_no_update BEFORE UPDATE ON deployment_snapshots WHEN (SELECT v FROM vv_flags WHERE k = 'allow_delete') = 0 BEGIN SELECT RAISE(ABORT, 'table deployment_snapshots is immutable (append-only evidence)'); END;
DROP TRIGGER IF EXISTS deployment_snapshots_no_delete;
CREATE TRIGGER deployment_snapshots_no_delete BEFORE DELETE ON deployment_snapshots WHEN (SELECT v FROM vv_flags WHERE k = 'allow_delete') = 0 BEGIN SELECT RAISE(ABORT, 'table deployment_snapshots is immutable (append-only evidence)'); END;

DROP TRIGGER IF EXISTS reference_snapshots_no_update;
CREATE TRIGGER reference_snapshots_no_update BEFORE UPDATE ON reference_snapshots WHEN (SELECT v FROM vv_flags WHERE k = 'allow_delete') = 0 BEGIN SELECT RAISE(ABORT, 'table reference_snapshots is immutable (append-only evidence)'); END;
DROP TRIGGER IF EXISTS reference_snapshots_no_delete;
CREATE TRIGGER reference_snapshots_no_delete BEFORE DELETE ON reference_snapshots WHEN (SELECT v FROM vv_flags WHERE k = 'allow_delete') = 0 BEGIN SELECT RAISE(ABORT, 'table reference_snapshots is immutable (append-only evidence)'); END;
