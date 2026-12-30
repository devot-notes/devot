mod links;
mod ranges;
mod tasks;
use rusqlite::{Connection, OptionalExtension, Transaction, TransactionBehavior};
use std::ffi::c_int;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use super::notes::summary;
use super::readable;
use super::{
    NoteQuery, NoteSummary, Result, SetKind, StorageError, Store, TaskPosition, TextCondition,
    TextField,
};

impl TextCondition {
    fn task_filter(&self) -> Option<(i32, &str)> {
        match self.field {
            TextField::Task => Some((-1, &self.value)),
            TextField::TaskTodo => Some((0, &self.value)),
            TextField::TaskDone => Some((1, &self.value)),
            TextField::TaskState => match self.value.as_str() {
                "*" => Some((-1, "")),
                "0" => Some((0, "")),
                "1" => Some((1, "")),
                _ => None,
            },
            _ => None,
        }
    }

    fn task_excerpt(&self, line: &str) -> Option<String> {
        if self.field == TextField::TaskState {
            return Some(line.chars().take(EXCERPT_CHARS).collect());
        }
        body_excerpt(line, &[&self.value])
    }
}

impl TextField {
    pub(super) fn is_range(self) -> bool {
        matches!(self, Self::Line | Self::Block | Self::Section)
    }
    fn column(self, ranked: bool) -> String {
        let body = if ranked {
            "(SELECT body_md FROM notes b WHERE b.rowid = n.rid)"
        } else {
            "n.body_md"
        };
        match self {
            Self::Any => format!("n.title || char(10) || {body}"),
            Self::Title => "n.title".into(),
            _ => body.into(),
        }
    }

    /// The text in the note's images, which counts as body (schema v30).
    fn image_column(ranked: bool) -> &'static str {
        if ranked {
            "coalesce((SELECT text FROM note_image_text i WHERE i.rowid = n.rid), '')"
        } else {
            "coalesce((SELECT text FROM note_image_text i WHERE i.rowid = n.rowid), '')"
        }
    }

    fn in_images(self) -> bool {
        matches!(self, Self::Any | Self::Body)
    }

    pub(super) fn fts(self, value: &str) -> String {
        let column = match self {
            Self::Any => "",
            Self::Title => "title : ",
            _ => "body_md : ",
        };
        format!("{column}\"{}\"", value.replace('"', "\"\""))
    }
}

/// Characters of body an excerpt shows, and how many of them come before
/// the word found (EXCERPT_* in src/core/search.ts).
const EXCERPT_CHARS: usize = 160;
const EXCERPT_BEFORE: usize = 40;

/// Characters of a long body read on each side of the place a word is found
/// there (EXCERPT_STRETCH in src/core/search.ts); a body of at most twice as
/// many is read whole.
const EXCERPT_STRETCH: usize = 300;
const EXCERPT_PLACES: usize = 8;

/// Lower case, one character for one (as the trigram index folds case), so
/// positions in the folded text are positions in the original.
pub(super) fn fold(c: char) -> char {
    if c.is_ascii() {
        return c.to_ascii_lowercase();
    }
    let mut lower = c.to_lowercase();
    match (lower.next(), lower.next()) {
        (Some(l), None) => l,
        _ => c,
    }
}

/// `text` folded one character at a time (see `fold`). The SQL function
/// `devot_fold` is this: terms too short for the trigram index are scanned
/// with it, so they ignore case in every script, as the index does (SQLite's
/// own `lower()` folds ASCII only). tests/support/sqlite-adapter.ts registers the same function
/// (tests/support/sqlite-adapter.ts) from the same cases (tests/support/folds.json).
pub(super) fn fold_text(text: &str) -> String {
    if text.is_ascii() {
        text.to_ascii_lowercase()
    } else {
        text.chars().map(fold).collect()
    }
}

pub(super) struct TaskLine<'a> {
    body: &'a str,
    /// Byte offset of the space or x in the original Markdown, including front matter.
    pub at: usize,
    pub checked: bool,
}

impl<'a> TaskLine<'a> {
    pub fn text(&self) -> &'a str {
        self.body[self.at + 2..]
            .split(['\r', '\n'])
            .next()
            .unwrap_or_default()
            .trim()
    }
}

pub(super) fn task_lines(body: &str) -> impl Iterator<Item = TaskLine<'_>> {
    use pulldown_cmark::{Event, Options, Parser};
    let start = after_front_matter(body);
    Parser::new_ext(
        &body[start..],
        Options::ENABLE_TASKLISTS | Options::ENABLE_FOOTNOTES,
    )
    .into_offset_iter()
    .filter_map(move |(event, range)| match event {
        Event::TaskListMarker(checked) => Some(TaskLine {
            body,
            at: start + range.start + 1,
            checked,
        }),
        _ => None,
    })
}

/// Only the text following a Markdown checkbox on its own line can match.
/// Parser offsets keep raw Markdown searchable and exclude fenced and indented code.
fn matching_task<'a>(body: &'a str, term: &str, state: i32) -> Option<TaskLine<'a>> {
    if !body.contains('[') {
        return None;
    }
    let needle = fold_text(term);
    // Short and negated searches can visit the entire library. Avoid building
    // a Markdown tree unless a line can contain both the marker and the term.
    if !body.split(['\r', '\n']).any(|line| {
        ((state != 1 && line.contains("[ ]"))
            || (state != 0 && (line.contains("[x]") || line.contains("[X]"))))
            && (needle.is_empty() || fold_text(line).contains(&needle))
    }) {
        return None;
    }
    task_lines(body)
        .filter(|task| state == -1 || i32::from(task.checked) == state)
        .find(|task| needle.is_empty() || fold_text(task.text()).contains(&needle))
}

#[cfg(any(target_os = "macos", target_os = "ios", test))]
fn notification_task_lines(body: &str) -> impl Iterator<Item = (bool, &str, bool)> {
    use pulldown_cmark::{Event, Options, Parser};
    let parser = Parser::new_ext(
        body,
        Options::ENABLE_TASKLISTS | Options::ENABLE_FOOTNOTES | Options::ENABLE_MATH,
    );
    let mut events = parser.into_offset_iter().peekable();
    std::iter::from_fn(move || {
        let (done, start) = events.find_map(|(event, range)| match event {
            Event::TaskListMarker(done) => Some((done, range.end)),
            _ => None,
        })?;
        let line = body[start..].split(['\r', '\n']).next()?;
        let end = start + line.len();
        let mut ends_in_span = false;
        if line.contains(['`', '$']) {
            while let Some((event, range)) = events.next_if(|(_, range)| range.start < end) {
                if range.end <= end {
                    continue;
                }
                ends_in_span = match event {
                    Event::Code(_) => true,
                    // The editor only pairs equal runs, not a price with the first $ of $$.
                    Event::InlineMath(_) | Event::DisplayMath(_) => {
                        let open = body[range.start..]
                            .bytes()
                            .take_while(|&b| b == b'$')
                            .count();
                        let close = body[..range.end].trim_end_matches('$').len();
                        let count = body[close..].bytes().take_while(|&b| b == b'$').count();
                        open == count
                    }
                    _ => continue,
                };
                break;
            }
        }
        Some((done, line.trim(), ends_in_span))
    })
}

#[cfg(any(target_os = "macos", target_os = "ios", test))]
pub(crate) fn timed_tasks(body: &str) -> Vec<(String, [isize; 5])> {
    use crate::time::{civil_from_days, days_from_civil};
    notification_task_lines(&body[after_front_matter(body)..])
        .filter_map(|(done, line, ends_in_span)| {
            if done || ends_in_span {
                return None;
            }
            let line = line.strip_suffix('\\').unwrap_or(line).trim_end();
            let (text, stamp) = line.strip_suffix(')')?.rsplit_once("@due(")?;
            if !text.is_empty() && !text.ends_with([' ', '\t']) {
                return None;
            }
            if stamp.len() != 16 || !stamp.is_ascii() {
                return None;
            }
            let mut parts = stamp.split(['-', ' ', ':']);
            let mut fields = [0isize; 5];
            for field in &mut fields {
                *field = parts.next()?.parse().ok()?;
            }
            let [year, month, day, hour, minute] = fields;
            let date = (year as i64, month as i64, day as i64);
            if stamp != format!("{year:04}-{month:02}-{day:02} {hour:02}:{minute:02}")
                || year < 1
                || !(1..=12).contains(&month)
                || hour > 23
                || minute > 59
                || civil_from_days(days_from_civil(date.0, date.1, date.2)) != date
            {
                return None;
            }
            Some((text.trim_end().chars().take(160).collect(), fields))
        })
        .collect()
}

#[cfg(any(target_os = "macos", target_os = "ios", test))]
impl Store {
    /// Search may not have indexed the last save yet. Include those rows without
    /// forcing a reindex on the typing path.
    pub(crate) fn reminder_notes(&self) -> Result<Vec<(String, i64)>> {
        let mut stmt = self.conn.prepare_cached(
            "SELECT id, body_version FROM notes
             WHERE rowid IN (SELECT rowid FROM notes_fts WHERE notes_fts MATCH 'body_md : \"@due(\"'
                             UNION SELECT rowid FROM search_stale)
               AND deleted_at IS NULL AND purged_at IS NULL AND book_id IS NOT ?1
               AND instr(body_md, '@due(') AND instr(body_md, '[ ]')",
        )?;
        let rows = stmt.query_map([super::welcome::TEMPLATES_BOOK_ID], |row| {
            Ok((row.get(0)?, row.get(1)?))
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }
}

pub(super) fn register_fold(conn: &Connection) -> rusqlite::Result<()> {
    ranges::register(conn)?;
    use rusqlite::functions::FunctionFlags;
    use rusqlite::types::{Value, ValueRef};
    conn.create_scalar_function(
        "devot_task",
        3,
        FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC,
        |ctx| {
            let body = ctx.get_raw(0).as_str()?;
            let term = ctx.get_raw(1).as_str()?;
            Ok(matching_task(body, term, ctx.get(2)?).is_some())
        },
    )?;
    conn.create_scalar_function(
        "devot_fold",
        1,
        FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC,
        |ctx| {
            Ok(match ctx.get_raw(0) {
                ValueRef::Text(bytes) => Value::Text(fold_text(&String::from_utf8_lossy(bytes))),
                ValueRef::Null => Value::Null,
                ValueRef::Integer(i) => Value::Integer(i),
                ValueRef::Real(f) => Value::Real(f),
                ValueRef::Blob(b) => Value::Blob(b.to_vec()),
            })
        },
    )
}

fn chars_back(text: &str, at: usize, count: usize) -> usize {
    text[..at]
        .char_indices()
        .rev()
        .take(count)
        .last()
        .map_or(at, |(i, _)| i)
}

fn chars_ahead(text: &str, at: usize, count: usize) -> usize {
    text[at..]
        .char_indices()
        .nth(count)
        .map_or(text.len(), |(i, _)| at + i)
}

fn after_front_matter(body: &str) -> usize {
    let line_at = |from: usize| {
        let Some(i) = body[from..].find(['\n', '\r']) else {
            return (&body[from..], None);
        };
        let end = from + i;
        let width = if body[end..].starts_with("\r\n") {
            2
        } else {
            1
        };
        (&body[from..end], Some(end + width))
    };
    let (first, mut next) = line_at(0);
    if !readable::opens_front_matter(first) {
        return 0;
    }
    while let Some(at) = next {
        let (line, after) = line_at(at);
        if readable::closes_front_matter(line) {
            return after.unwrap_or(body.len());
        }
        next = after;
    }
    0
}

fn find_folded(body: &str, wanted: &[char], from: usize) -> Option<(usize, usize)> {
    let (&first, rest) = wanted.split_first()?;
    body[from..].char_indices().find_map(|(i, c)| {
        if fold(c) != first {
            return None;
        }
        let start = from + i;
        let mut end = start + c.len_utf8();
        let mut after = body[end..].chars();
        for &w in rest {
            let c = after.next().filter(|&c| fold(c) == w)?;
            end += c.len_utf8();
        }
        Some((start, end))
    })
}

struct Place {
    chars: Vec<char>,
    before: usize,
    from: usize,
}

fn place_in(text: &str, terms: &[&str]) -> Option<Place> {
    let chars: Vec<char> = text.chars().collect();
    let folded: String = chars.iter().map(|&c| fold(c)).collect();
    let before = terms.iter().find_map(|term| {
        let term: String = term.chars().map(fold).collect();
        if term.is_empty() {
            return None;
        }
        Some(folded[..folded.find(&term)?].chars().count())
    })?;
    Some(Place {
        chars,
        before,
        from: before.saturating_sub(EXCERPT_BEFORE),
    })
}

fn is_break(c: char) -> bool {
    matches!(c, ' ' | '\n' | '\t' | '\r')
}

/// A cut that finds no break before the term (a term in a long word, or text without spaces) stays
/// where it falls. Same rule as `wordStart` in src/core/search.ts.
fn word_start(place: &Place) -> usize {
    let (chars, from, at) = (&place.chars, place.from, place.before);
    if from == 0 || is_break(chars[from - 1]) || is_break(chars[from]) {
        return from;
    }
    let mut i = from;
    while i < at && !is_break(chars[i]) {
        i += 1;
    }
    if i >= at {
        return from;
    }
    while i < at && is_break(chars[i]) {
        i += 1;
    }
    i
}

fn excerpt_at(place: &Place, cut: bool) -> String {
    let start = word_start(place);
    let mut excerpt = String::new();
    if cut || start > 0 {
        excerpt.push('\u{2026}');
    }
    excerpt.extend(place.chars[start..].iter().take(EXCERPT_CHARS));
    excerpt
}

/// Starts with an ellipsis when it starts mid-text; None when no term is found.
/// A body longer than twice `EXCERPT_STRETCH` characters is not read whole, so a page of results
/// costs the same however long the notes are: a term is looked for as written (in any case), at
/// most `EXCERPT_PLACES` times, after any front matter, and each place is read with
/// `EXCERPT_STRETCH` characters on each side as a body of its own, growing a stretch at a time
/// while the word shows too near one of its ends. Same rule, step for step, as `bodyExcerpt` in
/// src/core/search.ts (tests/support/excerpts.json holds cases both sides agree on).
pub(crate) fn body_excerpt(body: &str, terms: &[&str]) -> Option<String> {
    if body.chars().nth(2 * EXCERPT_STRETCH).is_none() {
        return place_in(&readable::readable_text(body), terms).map(|p| excerpt_at(&p, false));
    }
    let text = after_front_matter(body);
    // The readable text of body[start..stop], read as a body of its own: a
    // blank first line, so front matter is read only at the body's start.
    let readable = |start: usize, stop: usize| {
        if start == 0 {
            readable::readable_text(&body[..stop])
        } else {
            readable::readable_text(&format!("\n{}", &body[start..stop]))
        }
    };
    for term in terms {
        let wanted: Vec<char> = term.chars().map(fold).collect();
        let mut from = text;
        for _ in 0..EXCERPT_PLACES {
            let Some((at, end)) = find_folded(body, &wanted, from) else {
                break;
            };
            // EXCERPT_STRETCH characters on each side, from the body's start
            // when that reaches the front matter.
            let mut start = chars_back(body, at, EXCERPT_STRETCH);
            if start <= text {
                start = 0;
            }
            let mut stop = chars_ahead(body, end, EXCERPT_STRETCH);
            let mut place = place_in(&readable(start, stop), &[term]);
            for _ in 0..EXCERPT_PLACES {
                let Some(found) = &place else { break };
                let short = start > 0 && found.before < EXCERPT_BEFORE;
                let long = stop < body.len() && found.chars.len() - found.from < EXCERPT_CHARS;
                if !short && !long {
                    break;
                }
                if short {
                    start = chars_back(body, start, EXCERPT_STRETCH);
                }
                if start <= text {
                    start = 0;
                }
                if long {
                    stop = chars_ahead(body, stop, EXCERPT_STRETCH);
                }
                place = place_in(&readable(start, stop), &[term]);
            }
            if let Some(found) = place {
                return Some(excerpt_at(&found, start > 0));
            }
            from = at + body[at..].chars().next().map_or(1, char::len_utf8);
        }
    }
    None
}

fn indexable(value: &str) -> bool {
    value.chars().count() >= 3
}

/// How a scan for a term too short for the trigram index finds what
/// `devot_fold` would, more cheaply than folding every text it reads (#48;
/// `scanFolding` in src/core/search.ts, the same).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum ScanFolding {
    None,
    /// Those and ASCII letters, which only an ASCII capital and the Kelvin
    /// sign (U+212A, to k) fold to: the text is read through SQLite's
    /// lower() (ASCII only) with the Kelvin sign replaced by `k`.
    Ascii,
    Fold,
}

/// Whether no character but `c` itself folds to `c` (see `fold`): ASCII
/// other than letters, CJK symbols and punctuation, kana, the CJK
/// ideographs and Hangul. A test checks every character.
pub(super) fn caseless(c: char) -> bool {
    matches!(c,
        '\0'..='\x40' | '\x5b'..='\x60' | '\x7b'..='\x7f'
        | '\u{3000}'..='\u{9fff}' | '\u{ac00}'..='\u{d7a3}' | '\u{f900}'..='\u{faff}'
        | '\u{20000}'..='\u{3ffff}')
}

pub(super) fn scan_folding(text: &str) -> ScanFolding {
    if text.chars().all(caseless) {
        ScanFolding::None
    } else if text.chars().all(|c| c.is_ascii() || caseless(c)) {
        ScanFolding::Ascii
    } else {
        ScanFolding::Fold
    }
}

/// The scan folds as the index folds case (see `ScanFolding`) and treats title and body apart when
/// the text has no line break (only such text could run from the title into the body). The
/// TypeScript adapter's `scanClause` builds the same.
fn scan_clause(t: &TextCondition, ranked: bool, value: &str) -> String {
    let mut columns = if t.field == TextField::Any && !t.value.contains('\n') {
        vec![
            TextField::Title.column(ranked),
            TextField::Body.column(ranked),
        ]
    } else {
        vec![t.field.column(ranked)]
    };
    if t.field.in_images() {
        columns.push(TextField::image_column(ranked).into());
    }
    // Trigram searches also fold long s (U+017F), unlike short substring scans.
    if indexable(&t.value) && t.value.contains(['s', 'S']) {
        for column in &mut columns {
            *column = format!("replace({column}, char(383), 's')");
        }
    }
    let folding = scan_folding(&t.value);
    // The Kelvin sign matters only to a term with a k.
    let kelvin = t.value.contains(['k', 'K']);
    let found: Vec<String> = columns
        .iter()
        .map(|c| match folding {
            ScanFolding::None => format!("instr({c}, {value}) > 0"),
            ScanFolding::Ascii if kelvin => {
                format!("instr(lower(replace({c}, char(8490), 'k')), lower({value})) > 0")
            }
            ScanFolding::Ascii => format!("instr(lower({c}), lower({value})) > 0"),
            ScanFolding::Fold => format!("instr(devot_fold({c}), devot_fold({value})) > 0"),
        })
        .collect();
    let any = if found.len() > 1 {
        format!("({})", found.join(" OR "))
    } else {
        found.join("")
    };
    if t.negate { format!("NOT {any}") } else { any }
}

/// The notes found only once the text in their images counts, after every note found by its own
/// text (a score of 0 ranks after any of bm25's, which are below 0). Only notes whose images hold
/// one of the words are candidates, so a library without image text pays one empty lookup.
fn image_hits(
    ranked: &[&TextCondition],
    all: &str,
    param: &mut impl FnMut(String) -> String,
) -> String {
    let in_images: Vec<String> = ranked
        .iter()
        .filter(|t| t.field.in_images())
        .map(|t| TextField::Any.fts(&t.value))
        .collect();
    if in_images.is_empty() {
        return String::new();
    }
    let any = param(in_images.join(" OR "));
    let each: Vec<String> = ranked
        .iter()
        .map(|t| {
            let text = format!(
                "rowid IN (SELECT rowid FROM notes_fts WHERE notes_fts MATCH {})",
                param(t.field.fts(&t.value))
            );
            if t.field.in_images() {
                format!(
                    "({text} OR rowid IN (SELECT rowid FROM note_image_text
                       WHERE note_image_text MATCH {}))",
                    param(TextField::Any.fts(&t.value))
                )
            } else {
                text
            }
        })
        .collect();
    format!(
        "
               UNION ALL
               SELECT rowid AS rid, 0.0 AS score FROM note_image_text
                WHERE note_image_text MATCH {any}
                  AND rowid NOT IN (SELECT rowid FROM notes_fts WHERE notes_fts MATCH {all})
                  AND {}",
        each.join(" AND ")
    )
}

/// The same SQL as the TypeScript adapter builds (tests/support/sqlite-adapter.ts, searchStatement): every
/// condition is one clause of a WHERE, so the limit applies after all of them. Ranked text (three
/// or more characters) matches the trigram index first (`hits`, with each match's rank) and the
/// list's index joins them, so a ranked search walks the whole list index even for one match
/// (O(notes), about 2.5 ms for 50,000 notes); letting the matches drive the join would read each
/// match's row through its blobs, which costs twice as much once a word is in many notes (see
/// tests/core/list-cost.test.ts). Shorter text is scanned. With ranked text the matches meeting
/// every other condition are put in rank order first (`ranked`) and the scan reads them in that
/// order, so it stops once a page is full instead of reading every match's body (#48). Ties go to
/// the newer note, then by ID.
pub(super) fn search_sql(query: &NoteQuery, limit: u32) -> (String, Vec<String>) {
    search_sql_within(query, limit, None)
}

/// `search_sql` among the notes `within` names alone, found through their IDs rather than the list
/// index (`semantic`: a page of candidates, not every note).
pub(super) fn search_sql_within(
    query: &NoteQuery,
    limit: u32,
    within: Option<&[String]>,
) -> (String, Vec<String>) {
    build_search_sql(query, limit, within, None)
}

fn build_search_sql(
    query: &NoteQuery,
    limit: u32,
    within: Option<&[String]>,
    scan_row: Option<i64>,
) -> (String, Vec<String>) {
    let mut values: Vec<String> = Vec::new();
    // Numbered parameters: the SQL is built out of order.
    let mut param = |value: String| {
        values.push(value);
        format!("?{}", values.len())
    };
    let ranked: Vec<&TextCondition> = query
        .text
        .iter()
        .filter(|t| scan_row.is_none() && !t.negate && indexable(&t.value))
        .collect();
    let mut clauses = vec![
        "n.deleted_at IS NULL".to_string(),
        "n.purged_at IS NULL".to_string(),
    ];
    let mut scans: Vec<String> = Vec::new();
    for range in ranges::groups(query) {
        let body = TextField::Body.column(!ranked.is_empty());
        let spec = param(serde_json::to_string(&range).expect("serializable search terms"));
        let not = if range.exclude { "NOT " } else { "" };
        scans.push(format!("{not}devot_range({body}, {spec})"));
    }
    for t in query.text.iter().filter(|t| !t.field.is_range()) {
        if let Some((state, needle)) = t.task_filter() {
            // Positive long terms already narrow candidates through body FTS. A
            // negative must only exclude a matching task, never ordinary prose.
            let body = t.field.column(!ranked.is_empty());
            let value = param(needle.to_owned());
            let not = if t.negate { "NOT " } else { "" };
            scans.push(format!(
                "{not}(CASE WHEN EXISTS(SELECT 1 FROM task_pending p WHERE p.note_id=n.id)
                THEN devot_task({body}, {value}, {state})
                ELSE EXISTS(SELECT 1 FROM note_tasks t WHERE t.note_id=n.id
                    AND ({state}=-1 OR t.checked={state})
                    AND ({value}='' OR instr(devot_fold(t.line), devot_fold({value}))>0)) END)"
            ));
        } else if scan_row.is_some() || !indexable(&t.value) {
            let value = param(t.value.clone());
            scans.push(scan_clause(t, !ranked.is_empty(), &value));
        } else if t.negate {
            clauses.push(format!(
                "n.rowid NOT IN (SELECT rowid FROM notes_fts WHERE notes_fts MATCH {})",
                param(t.field.fts(&t.value))
            ));
            if t.field.in_images() {
                clauses.push(format!(
                    "n.rowid NOT IN (SELECT rowid FROM note_image_text WHERE note_image_text MATCH {})",
                    param(TextField::Any.fts(&t.value))
                ));
            }
        }
    }
    for set in &query.sets {
        let json = serde_json::to_string(&set.ids).unwrap_or_default();
        let ids = format!("(SELECT value FROM json_each({}))", param(json));
        clauses.push(match (set.kind, set.negate) {
            (SetKind::Book, false) => format!("n.book_id IN {ids}"),
            (SetKind::Book, true) => format!("(n.book_id IS NULL OR n.book_id NOT IN {ids})"),
            (SetKind::Status, false) => format!("n.status IN {ids}"),
            (SetKind::Status, true) => format!("n.status NOT IN {ids}"),
            (SetKind::Link, negate) => format!(
                "n.id {}IN (SELECT source_id FROM links WHERE target_id IN {ids})",
                if negate { "NOT " } else { "" }
            ),
            (SetKind::Tag, negate) => format!(
                "{}EXISTS (SELECT 1 FROM note_tags nt
                   WHERE nt.note_id = n.id AND nt.present = 1 AND nt.tag_id IN {ids})",
                if negate { "NOT " } else { "" }
            ),
        });
    }
    let notes = match (within, scan_row) {
        (Some(ids), _) => {
            let json = serde_json::to_string(ids).unwrap_or_default();
            clauses.push(format!(
                "n.id IN (SELECT value FROM json_each({}))",
                param(json)
            ));
            "notes n"
        }
        (None, Some(row)) => {
            clauses.push(format!("n.rowid = {row}"));
            "notes n"
        }
        (None, None) => "notes n INDEXED BY notes_list",
    };
    match query.pinned {
        Some(true) => clauses.push("n.pinned = 1".into()),
        Some(false) => clauses.push("n.pinned = 0".into()),
        None => {}
    }
    let hits = if ranked.is_empty() {
        String::new()
    } else {
        let all: Vec<String> = ranked.iter().map(|t| t.field.fts(&t.value)).collect();
        let all = param(all.join(" AND "));
        format!(
            "WITH hits AS MATERIALIZED (SELECT rowid AS rid, bm25(notes_fts) AS score
               FROM notes_fts WHERE notes_fts MATCH {all}{})",
            image_hits(&ranked, &all, &mut param)
        )
    };
    let select = "SELECT n.id, n.title, n.created_at AS createdAt, n.updated_at AS updatedAt, n.book_id AS bookId, n.status, n.pinned,
                (SELECT group_concat(nt.tag_id) FROM note_tags nt
                   JOIN tags t ON t.id = nt.tag_id AND t.deleted_at IS NULL
                  WHERE nt.note_id = n.id AND nt.present = 1) AS tagIds,
                n.body_version AS bodyVersion";
    // Ranked text and a scan: the matches meeting every other condition, in
    // rank order. The scan reads them in that order and stops at a page only
    // because SQLite keeps a MATERIALIZED CTE's order and uses it for the
    // same ORDER BY outside (the results stay right if it did not, only
    // slower; tests check the plan and how many bodies are read).
    let early = !hits.is_empty() && !scans.is_empty();
    let (source, conditions, score) = if early {
        (
            format!(
                "{hits},
                 ranked AS MATERIALIZED (SELECT n.rowid AS rid, h.score, n.id, n.title, n.created_at,
                     n.updated_at, n.book_id, n.status, n.pinned, n.body_version
                   FROM {notes} JOIN hits h ON h.rid = n.rowid
                   WHERE {}
                   ORDER BY h.score, n.updated_at DESC, n.id DESC)
                 {select} FROM ranked n",
                clauses.join(" AND ")
            ),
            scans,
            "n.score, ",
        )
    } else if hits.is_empty() {
        clauses.extend(scans);
        (format!("{select} FROM {notes}"), clauses, "")
    } else {
        clauses.extend(scans);
        (
            format!("{hits} {select} FROM {notes} JOIN hits h ON h.rid = n.rowid"),
            clauses,
            "h.score, ",
        )
    };
    let sql = format!(
        "{source}
         WHERE {}
         ORDER BY {score}n.updated_at DESC, n.id DESC LIMIT {limit}",
        conditions.join(" AND ")
    );
    (sql, values)
}

// Re-indexes one stale note (`@rowid`) by rowid, without tokenizing its old text.
// A note that is not stale is left alone. The same statements as the TypeScript adapter's
// (tests/support/sqlite-adapter.ts, CATCH_UP_SQL; a test compares them).
pub(super) const CATCH_UP_SQL: [&str; 3] = [
    "DELETE FROM notes_fts WHERE rowid = @rowid
          AND EXISTS (SELECT 1 FROM search_stale WHERE rowid = @rowid)",
    "INSERT INTO notes_fts (rowid, title, body_md)
       SELECT rowid, title, body_md FROM notes WHERE rowid = @rowid
          AND EXISTS (SELECT 1 FROM search_stale WHERE rowid = @rowid)",
    "DELETE FROM search_stale WHERE rowid = @rowid",
];

const NEXT_STALE_SQL: &str = "SELECT rowid FROM search_stale ORDER BY rowid LIMIT 1";

pub(super) fn catch_up_note(conn: &Connection, rowid: i64) -> rusqlite::Result<()> {
    for sql in CATCH_UP_SQL {
        conn.prepare_cached(sql)?
            .execute(rusqlite::named_params! { "@rowid": rowid })?;
    }
    Ok(())
}

// Re-indexes stale notes until none is left, or once `budget` is spent (one note at least):
// whether any is left.
pub(super) fn catch_up(conn: &Connection, budget: Option<Duration>) -> rusqlite::Result<bool> {
    let started = Instant::now();
    let mut next = conn.prepare_cached(NEXT_STALE_SQL)?;
    // A large import can leave thousands of rows in one pass. Keep the statements
    // checked out for the slice instead of touching the statement cache per row.
    let mut statements = CATCH_UP_SQL
        .iter()
        .map(|sql| conn.prepare_cached(sql))
        .collect::<rusqlite::Result<Vec<_>>>()?;
    while let Some(rowid) = next.query_row([], |row| row.get::<_, i64>(0)).optional()? {
        for statement in &mut statements {
            statement.execute([rowid])?;
        }
        if budget.is_some_and(|budget| started.elapsed() >= budget) {
            return next.exists([]);
        }
    }
    Ok(false)
}

const REBUILD_STOP_STEPS: c_int = 100;

fn rebuild_checked(conn: &Connection) -> rusqlite::Result<u32> {
    conn.execute_batch(
        "INSERT INTO notes_fts (notes_fts) VALUES ('delete-all');
         INSERT INTO notes_fts (rowid, title, body_md) SELECT rowid, title, body_md FROM notes;
         DELETE FROM search_stale;
         INSERT INTO notes_fts (notes_fts) VALUES ('integrity-check');",
    )?;
    tasks::rebuild(conn)?;
    links::rebuild(conn)?;
    let counts_match: bool = conn.query_row(
        "SELECT (SELECT count(*) FROM notes_fts) = (SELECT count(*) FROM notes)",
        [],
        |row| row.get(0),
    )?;
    if !counts_match {
        return Err(rusqlite::Error::SqliteFailure(
            rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_CORRUPT),
            None,
        ));
    }
    conn.query_row(
        "SELECT count(*) FROM notes WHERE purged_at IS NULL",
        [],
        |row| row.get(0),
    )
}

// When only one large note is stale and no other note can match, ranking is
// immaterial. Leave tokenization to idle catch-up. Check both indexes, even
// for field-specific queries: a false positive just takes the ranked path.
// FTS5 skips embedded NULs, but instr treats them as part of the text.
const LONE_CANDIDATE: &str = "SELECT n.rowid FROM notes n
    WHERE n.rowid = (SELECT rowid FROM search_stale LIMIT 1)
      AND NOT EXISTS (SELECT 1 FROM search_stale LIMIT 1 OFFSET 1)
      AND octet_length(n.body_md) >= 262144
      AND NOT EXISTS (SELECT 1 FROM notes_fts WHERE notes_fts MATCH ?1 AND rowid <> n.rowid)
      AND NOT EXISTS (SELECT 1 FROM note_image_text WHERE note_image_text MATCH ?1 AND rowid <> n.rowid)
      AND instr(CAST(n.title AS BLOB), x'00') = 0
      AND instr(CAST(n.body_md AS BLOB), x'00') = 0
      AND NOT EXISTS (SELECT 1 FROM note_image_text i WHERE i.rowid = n.rowid
                      AND instr(CAST(i.text AS BLOB), x'00') > 0)";

// SQLite runs these callbacks synchronously on the library worker. Check the
// budget between candidates, including when a sort needs all rows before LIMIT.
// A timeout returns an error, never a partial list of matches.
const RANGE_BUDGET: Duration = Duration::from_secs(2);

pub(super) fn bounded_matches(
    conn: &Connection,
    query: &NoteQuery,
    sql: (String, Vec<String>),
) -> Result<Vec<NoteSummary>> {
    if !query.text.iter().any(|term| term.field.is_range()) {
        return read_matches(conn, sql);
    }
    timed_matches(conn, sql, RANGE_BUDGET)
}

pub(super) fn timed_matches(
    conn: &Connection,
    sql: (String, Vec<String>),
    budget: Duration,
) -> Result<Vec<NoteSummary>> {
    let start = Instant::now();
    let _scope = ranges::Deadline::install(start + budget);
    match read_matches(conn, sql) {
        Ok(rows) => Ok(rows),
        Err(_) if start.elapsed() >= budget => Err(StorageError::Refused("E_STORAGE_BUSY")),
        Err(err) => Err(err),
    }
}

fn read_matches(
    conn: &Connection,
    (sql, values): (String, Vec<String>),
) -> Result<Vec<NoteSummary>> {
    let mut statement = conn.prepare(&sql)?;
    let rows = statement.query_map(rusqlite::params_from_iter(values.iter()), summary)?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

impl Store {
    /// Replaces the contentless index and checks its integrity and row count, all in one
    /// transaction: a failed check rolls the rebuild back, and so does `stop` answering true. SQLite
    /// asks it from a progress handler: `sqlite3_interrupt` would be lost between two statements
    /// and could stop the next job's statement instead.
    pub fn rebuild_search_index(
        &mut self,
        mut stop: impl FnMut() -> bool + Send + 'static,
    ) -> Result<u32> {
        let stopped = Arc::new(AtomicBool::new(false));
        let armed = Arc::new(AtomicBool::new(true));
        let seen = Arc::clone(&stopped);
        let live = Arc::clone(&armed);
        // rusqlite sets the handler only on the connection, so it goes on before the transaction
        // and is disarmed before the transaction ends, so nothing stops its commit or rollback.
        self.conn.progress_handler(
            REBUILD_STOP_STEPS,
            Some(move || {
                let now = live.load(Ordering::Relaxed) && stop();
                if now {
                    seen.store(true, Ordering::Relaxed);
                }
                now
            }),
        )?;
        let outcome = self.rebuild_in_transaction(&stopped, &armed);
        self.conn
            .progress_handler(REBUILD_STOP_STEPS, None::<fn() -> bool>)?;
        outcome
    }

    fn rebuild_in_transaction(&mut self, stopped: &AtomicBool, armed: &AtomicBool) -> Result<u32> {
        let tx = self.conn.transaction()?;
        let rebuilt = rebuild_checked(&tx);
        armed.store(false, Ordering::Relaxed);
        if stopped.load(Ordering::Relaxed) {
            return Err(StorageError::RebuildStopped);
        }
        let notes = rebuilt?;
        tx.commit()?;
        Ok(notes)
    }

    /// Re-indexes the notes whose title or Markdown changed since they were indexed (see
    /// `catch_up`). Takes the write lock only when one did, so a search with nothing to catch up
    /// never waits on another writer.
    pub fn catch_up_search_index(&self, budget: Option<Duration>) -> Result<bool> {
        let full_text = self.conn.prepare_cached(NEXT_STALE_SQL)?.exists([])?;
        let tasks = tasks::pending(&self.conn)?;
        if !full_text && !tasks {
            return Ok(false);
        }
        let tx = Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate)?;
        let slice = if full_text && tasks {
            budget.map(|d| d / 2)
        } else {
            budget
        };
        let more_text = full_text && catch_up(&tx, slice)?;
        let more_tasks = tasks && tasks::catch_up(&tx, slice)?;
        tx.commit()?;
        Ok(more_text || more_tasks)
    }

    pub(crate) fn search_matches(&self, query: &NoteQuery, limit: u32) -> Result<Vec<NoteSummary>> {
        self.matches_page(query, limit, 0)
    }

    fn matches_page(&self, query: &NoteQuery, limit: u32, offset: u32) -> Result<Vec<NoteSummary>> {
        if query.text.iter().any(|t| {
            (!t.negate || (t.task_filter().is_none() && !t.field.is_range())) && indexable(&t.value)
        }) && self.conn.prepare_cached(NEXT_STALE_SQL)?.exists([])?
        {
            if let [term] = query.text.as_slice()
                && !term.negate
                && !term.value.contains(['\n', '\0'])
                && scan_folding(&term.value) != ScanFolding::Fold
            {
                // The candidate check and the actual read must see the same snapshot.
                let tx = self.conn.unchecked_transaction()?;
                let row = tx
                    .prepare_cached(LONE_CANDIDATE)?
                    .query_row([TextField::Any.fts(&term.value)], |r| r.get(0))
                    .optional()?;
                if let Some(row) = row {
                    if offset != 0 {
                        return Ok(vec![]);
                    }
                    return bounded_matches(
                        &tx,
                        query,
                        build_search_sql(query, limit, None, Some(row)),
                    );
                }
            }
            // Only ranking requires synchronous catch-up. Task predicates can
            // answer against pending Markdown without draining an entire import.
            let tx = Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate)?;
            catch_up(&tx, None)?;
            tx.commit()?;
        }
        let mut sql = search_sql(query, limit);
        if offset != 0 {
            sql.0.push_str(&format!(" OFFSET {offset}"));
        }
        bounded_matches(&self.conn, query, sql)
    }

    pub fn search_notes(&self, query: &NoteQuery, limit: u32) -> Result<Vec<NoteSummary>> {
        self.search_notes_page(query, limit, 0)
    }

    pub fn search_notes_page(
        &self,
        query: &NoteQuery,
        limit: u32,
        offset: u32,
    ) -> Result<Vec<NoteSummary>> {
        let mut found = self.matches_page(query, limit, offset)?;
        let terms: Vec<&str> = query
            .text
            .iter()
            .filter(|t| !t.negate && !matches!(t.field, TextField::Title | TextField::TaskState))
            .map(|t| t.value.as_str())
            .collect();
        let targets = query
            .sets
            .iter()
            .find(|s| s.kind == SetKind::Link && !s.negate)
            .map(|s| s.ids.iter().map(String::as_str).collect());
        let primary_task = query
            .text
            .iter()
            .filter(|t| !t.negate && t.task_filter().is_some())
            .min_by_key(|t| t.field == TextField::TaskState);
        if !terms.is_empty() || targets.is_some() || primary_task.is_some() {
            let ranges = ranges::groups(query);
            let mut body = self
                .conn
                .prepare_cached("SELECT body_md FROM notes WHERE id = ?1 AND body_version = ?2 AND deleted_at IS NULL")?;
            let mut images = self.conn.prepare_cached(
                "SELECT i.text FROM notes n JOIN note_image_text i ON i.rowid = n.rowid
                  WHERE n.id = ?1",
            )?;
            let start = Instant::now();
            for note in &mut found {
                // Excerpts are optional. Keep all matching notes when the
                // additional work would hold the library worker too long.
                if (!ranges.is_empty() || targets.is_some()) && start.elapsed() >= RANGE_BUDGET {
                    break;
                }
                // The candidate and the excerpt can straddle another writer's commit.
                // Only expose a position belonging to this exact revision.
                if let Some(term) = primary_task
                    && let Some((task, line)) = tasks::indexed(&self.conn, note, term)?
                {
                    note.task = Some(task);
                    note.excerpt = term.task_excerpt(&line);
                    if note.excerpt.is_some() && targets.is_none() {
                        continue;
                    }
                }
                let Some(text) = body
                    .query_row(rusqlite::params![note.id, note.body_version], |row| {
                        row.get::<_, String>(0)
                    })
                    .optional()?
                else {
                    continue;
                };
                if let Some(ids) = &targets {
                    note.link = links::position(&text, ids);
                }
                if (terms.is_empty() && primary_task.is_none()) || note.excerpt.is_some() {
                    continue;
                }
                note.excerpt = primary_task
                    .and_then(|t| {
                        let (state, needle) = t.task_filter()?;
                        let task = matching_task(&text, needle, state)?;
                        note.task = Some(TaskPosition {
                            at: text[..task.at].encode_utf16().count() as i64,
                            checked: task.checked,
                        });
                        t.task_excerpt(task.text())
                    })
                    .or_else(|| {
                        ranges
                            .iter()
                            .filter(|r| !r.exclude)
                            .find_map(|r| r.excerpt(&text))
                    })
                    .or_else(|| body_excerpt(&text, &terms));
                if note.excerpt.is_none() {
                    let seen: Option<String> =
                        images.query_row([&note.id], |row| row.get(0)).optional()?;
                    note.excerpt = seen.and_then(|text| body_excerpt(&text, &terms));
                }
            }
        }
        Ok(found)
    }
}
