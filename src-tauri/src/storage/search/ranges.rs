//! A group is an existential test on one source range. The trigram index
//! narrows candidate notes but cannot tell which line two terms came from.
use super::{NoteQuery, TextField, after_front_matter, fold_text};
use pulldown_cmark::{Event, Options, Parser, Tag};
use rusqlite::{Connection, functions::FunctionFlags};
use serde::{Deserialize, Serialize};

use std::cell::Cell;
use std::time::Instant;

// SQLite invokes scalar functions on the thread stepping the statement.
// All groups share one deadline, restored even on an early return or panic.
thread_local! {
    static DEADLINE: Cell<Option<Instant>> = const { Cell::new(None) };
}

pub(super) struct Deadline(Option<Instant>);

impl Deadline {
    pub(super) fn install(end: Instant) -> Self {
        Self(DEADLINE.replace(Some(end)))
    }
}

impl Drop for Deadline {
    fn drop(&mut self) {
        DEADLINE.set(self.0);
    }
}

#[derive(Serialize, Deserialize)]
pub(super) struct Range {
    field: TextField,
    group: Option<u32>,
    terms: Vec<(String, bool)>,
    pub(super) exclude: bool,
}

pub(super) fn groups(query: &NoteQuery) -> Vec<Range> {
    let mut ranges: Vec<Range> = Vec::new();
    for t in query.text.iter().filter(|t| t.field.is_range()) {
        // A bare -line:word excludes the note. Inside line:(a -b) the
        // exclusion applies only to the line matching a.
        let term = (fold_text(&t.value), t.group.is_some() && t.negate);
        if t.group.is_some()
            && let Some(range) = ranges
                .iter_mut()
                .find(|range| range.field == t.field && range.group == t.group)
        {
            range.terms.push(term);
        } else {
            ranges.push(Range {
                field: t.field,
                group: t.group,
                terms: vec![term],
                exclude: t.group.is_none() && t.negate,
            });
        }
    }
    ranges
}

impl Range {
    fn accepts(&self, text: &str) -> bool {
        if text.trim().is_empty() {
            return false;
        }
        let folded = fold_text(text);
        self.terms
            .iter()
            .all(|(term, negate)| folded.contains(term) != *negate)
    }

    pub(super) fn excerpt(&self, body: &str) -> Option<String> {
        let terms: Vec<_> = self
            .terms
            .iter()
            .filter(|(_, negate)| !negate)
            .map(|(term, _)| term.as_str())
            .collect();
        if terms.is_empty() {
            return None;
        }
        super::body_excerpt(self.find(body)?, &terms)
    }

    fn find<'a>(&self, body: &'a str) -> Option<&'a str> {
        let body = &body[after_front_matter(body)..];
        if self.field == TextField::Line {
            return body.split(['\r', '\n']).find(|line| self.accepts(line));
        }
        // Short positives cannot use the trigram index. Reject a missing
        // term before constructing a Markdown event stream.
        if self.terms.iter().any(|(_, negate)| !negate) {
            let folded = fold_text(body);
            if self
                .terms
                .iter()
                .any(|(term, negate)| !negate && !folded.contains(term))
            {
                return None;
            }
        }
        let mut start = 0;
        let mut item = None;
        let mut awaiting_inline = false;
        for (event, span) in
            Parser::new_ext(body, Options::ENABLE_TABLES | Options::ENABLE_FOOTNOTES)
                .into_offset_iter()
        {
            if self.field == TextField::Section {
                if matches!(event, Event::Start(Tag::Heading { .. })) {
                    let section = &body[start..span.start];
                    if self.accepts(section) {
                        return Some(section);
                    }
                    start = span.start;
                }
                continue;
            }
            // Tight lists omit Paragraph events. Their first inline run ends
            // at the next nested block or the end of the item.
            if let Some(from) = item
                && (matches!(event, Event::Start(ref tag) if is_block(tag))
                    || matches!(event, Event::End(pulldown_cmark::TagEnd::Item)))
            {
                let end = if matches!(event, Event::End(_)) {
                    span.end
                } else {
                    span.start
                };
                let block = &body[from..end];
                if self.accepts(block) {
                    return Some(block);
                }
                item = None;
            }
            if awaiting_inline {
                awaiting_inline = false;
                if !matches!(event,Event::Start(ref tag) if is_block(tag))
                    && !matches!(event, Event::End(_) | Event::Rule)
                {
                    item = Some(span.start);
                }
            }
            match event {
                Event::Start(Tag::Item) => awaiting_inline = true,
                Event::Start(
                    Tag::Paragraph
                    | Tag::Heading { .. }
                    | Tag::CodeBlock(_)
                    | Tag::HtmlBlock
                    | Tag::Table(_),
                ) => {
                    let block = &body[span];
                    if self.accepts(block) {
                        return Some(block);
                    }
                }
                _ => {}
            }
        }
        (self.field == TextField::Section && self.accepts(&body[start..])).then_some(&body[start..])
    }
}

fn is_block(tag: &Tag<'_>) -> bool {
    matches!(
        tag,
        Tag::Paragraph
            | Tag::Heading { .. }
            | Tag::CodeBlock(_)
            | Tag::HtmlBlock
            | Tag::Table(_)
            | Tag::List(_)
            | Tag::BlockQuote(_)
            | Tag::FootnoteDefinition(_)
    )
}

pub(super) fn register(conn: &Connection) -> rusqlite::Result<()> {
    conn.create_scalar_function("devot_range", 2, FunctionFlags::SQLITE_UTF8, |ctx| {
        if DEADLINE.get().is_some_and(|end| Instant::now() >= end) {
            return Err(rusqlite::Error::UserFunctionError(
                "range search timed out".into(),
            ));
        }
        let group = ctx.get_or_create_aux(1, |v| -> rusqlite::Result<Range> {
            serde_json::from_str(v.as_str()?)
                .map_err(|e| rusqlite::Error::UserFunctionError(Box::new(e)))
        })?;
        Ok(group.find(ctx.get_raw(0).as_str()?).is_some())
    })
}
