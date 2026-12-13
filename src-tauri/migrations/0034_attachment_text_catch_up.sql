-- Sync can insert a file before the note it belongs to.
CREATE TRIGGER image_text_note_insert AFTER INSERT ON notes
WHEN EXISTS (
  SELECT 1 FROM files f WHERE f.note_id = new.id
    AND (f.mime LIKE 'image/%' OR f.mime = 'application/pdf')
) BEGIN
  INSERT INTO image_text_stale (rowid) SELECT new.rowid
   WHERE NOT EXISTS (SELECT 1 FROM image_text_stale s WHERE s.rowid = new.rowid);
END;

-- A note can already have search text from other attachments.
INSERT OR IGNORE INTO image_text_stale (rowid)
  SELECT n.rowid FROM files f JOIN notes n ON n.id = f.note_id
   WHERE (f.mime LIKE 'image/%' OR f.mime = 'application/pdf')
     AND NOT EXISTS (SELECT 1 FROM file_hashes h WHERE h.file_id = f.id);
