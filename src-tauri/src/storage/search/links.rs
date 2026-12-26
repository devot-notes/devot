// Reproduce src/core/links.ts and migration 7, including links in code,
// unresolved targets and trashed sources that can still be restored.
use rusqlite::{Connection, Result};

use super::super::{LinkPosition, valid_note_id};
use std::collections::HashSet;

const PREFIX: &str = "devot://note/";

fn occurrences(body: &str) -> impl Iterator<Item = (usize, &str)> {
    body.match_indices(PREFIX).filter_map(|(offset, _)| {
        let rest = &body[offset + PREFIX.len()..];
        let id = rest.get(..36)?;
        (valid_note_id(id)
            && !matches!(
                rest.as_bytes().get(36),
                Some(b'0'..=b'9' | b'a'..=b'f' | b'-')
            ))
        .then_some((offset, id))
    })
}

pub(super) fn position(body: &str, targets: &HashSet<&str>) -> Option<LinkPosition> {
    let (offset, target) = occurrences(body).find(|(_, id)| targets.contains(id))?;
    Some(LinkPosition {
        at: body[..offset].encode_utf16().count() as i64,
        target_id: target.to_owned(),
    })
}

pub(super) fn rebuild(conn: &Connection) -> Result<()> {
    conn.execute("DELETE FROM links", [])?;
    let mut insert =
        conn.prepare("INSERT OR IGNORE INTO links(source_id, target_id) VALUES (?1,?2)")?;
    let mut sources = conn.prepare(
        "SELECT id, body_md FROM notes WHERE purged_at IS NULL AND instr(body_md, ?1) > 0",
    )?;
    let mut rows = sources.query([PREFIX])?;
    while let Some(row) = rows.next()? {
        let source: String = row.get(0)?;
        let body: String = row.get(1)?;
        for (_, id) in occurrences(&body) {
            insert.execute([source.as_str(), id])?;
        }
    }
    Ok(())
}
