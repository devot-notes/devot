-- PDFs share the local, content-addressed attachment text index.
CREATE TRIGGER pdf_text_file_insert AFTER INSERT ON files
WHEN new.mime = 'application/pdf' BEGIN
  INSERT INTO image_text_stale (rowid) SELECT n.rowid FROM notes n
   WHERE n.id = new.note_id
     AND NOT EXISTS (SELECT 1 FROM image_text_stale s WHERE s.rowid = n.rowid);
END;
