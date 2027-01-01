SELECT n.rowid FROM notes n
WHERE n.rowid = (SELECT rowid FROM search_stale LIMIT 1)
  AND NOT EXISTS (SELECT 1 FROM search_stale LIMIT 1 OFFSET 1)
  AND octet_length(n.body_md) >= 262144
  AND (
    (NOT EXISTS (SELECT 1 FROM notes_fts WHERE notes_fts MATCH @phrase AND rowid <> n.rowid)
     AND NOT EXISTS (SELECT 1 FROM note_image_text WHERE note_image_text MATCH @phrase AND rowid <> n.rowid))
    -- A positive notebook set is a necessary condition for every result.
    -- Check a small number of competing hits against it. The 33rd hit
    -- forces normal ranking, even if every hit seen so far was outside.
    OR (@books IS NOT NULL AND (
      SELECT count(*) <= 32
         AND count(*) FILTER (WHERE other.book_id IN (SELECT value FROM json_each(@books))) = 0
      FROM (
        SELECT rowid AS hit FROM notes_fts WHERE notes_fts MATCH @phrase AND rowid <> n.rowid
        UNION ALL
        SELECT rowid AS hit FROM note_image_text WHERE note_image_text MATCH @phrase AND rowid <> n.rowid
        LIMIT 33
      ) hits LEFT JOIN notes other ON other.rowid = hits.hit
    ))
  )
  AND instr(CAST(n.title AS BLOB), x'00') = 0
  AND instr(CAST(n.body_md AS BLOB), x'00') = 0
  AND NOT EXISTS (SELECT 1 FROM note_image_text i WHERE i.rowid = n.rowid
                  AND instr(CAST(i.text AS BLOB), x'00') > 0)
