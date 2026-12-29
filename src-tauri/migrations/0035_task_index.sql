-- Derived from live Markdown only. Positions are editor UTF-16 offsets.
CREATE TABLE note_tasks (
  note_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  checked INTEGER NOT NULL,
  line TEXT NOT NULL,
  PRIMARY KEY (note_id, at)
) STRICT, WITHOUT ROWID;

-- Pending and oversized notes use the Markdown matcher until replaced.
CREATE TABLE task_pending (
  seq INTEGER PRIMARY KEY,
  note_id TEXT NOT NULL UNIQUE,
  overflow INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX task_pending_ready ON task_pending(seq) WHERE overflow = 0;

CREATE TRIGGER task_insert AFTER INSERT ON notes
WHEN new.deleted_at IS NULL AND new.purged_at IS NULL AND instr(new.body_md, '[') > 0 BEGIN
  INSERT INTO task_pending(note_id) VALUES(new.id);
END;

CREATE TRIGGER task_update AFTER UPDATE OF body_md, deleted_at, purged_at ON notes
WHEN old.body_md IS NOT new.body_md OR old.deleted_at IS NOT new.deleted_at
  OR old.purged_at IS NOT new.purged_at BEGIN
  DELETE FROM note_tasks WHERE note_id = old.id;
  DELETE FROM task_pending WHERE note_id = old.id;
  INSERT INTO task_pending(note_id)
    SELECT new.id WHERE new.deleted_at IS NULL AND new.purged_at IS NULL AND instr(new.body_md, '[') > 0;
END;

CREATE TRIGGER task_delete AFTER DELETE ON notes BEGIN
  DELETE FROM note_tasks WHERE note_id = old.id;
  DELETE FROM task_pending WHERE note_id = old.id;
END;

INSERT INTO task_pending(note_id)
  SELECT id FROM notes WHERE deleted_at IS NULL AND purged_at IS NULL AND instr(body_md, '[') > 0;
