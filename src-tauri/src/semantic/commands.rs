use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::State;

use super::chunks::passages;
use super::index::SemanticEdge;
use super::{Semantic, Status};
use crate::storage::{
    Db, GraphEligibility, MAX_SEARCH_IDS, NoteQuery, NoteSummary, valid_note_id, validate_query,
};

/// A query's text, as the search field holds it (src/core/semantic.ts, MAX_SEMANTIC_TEXT).
const MAX_TEXT_CHARS: usize = 1_000;
/// Results one search returns (MAX_SEMANTIC_RESULTS).
const MAX_RESULTS: u32 = 50;
/// Passages ranked before the filter leaves out what the view or AI access does not show.
const CANDIDATES: usize = 400;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct SemanticQuery {
    pub text: String,
    /// The search's other conditions; any text condition must be negated.
    pub filter: NoteQuery,
    pub limit: u32,
    /// Whether each hit carries its whole passage (for a question to a model), not its excerpt
    /// alone.
    pub passages: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SemanticHit {
    #[serde(flatten)]
    pub note: NoteSummary,
    pub score: f32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub passage: Option<String>,
}

pub(crate) fn validate(query: &SemanticQuery) -> Result<(), &'static str> {
    let chars = query.text.trim().chars().count();
    if chars == 0 || chars > MAX_TEXT_CHARS {
        return Err("E_SEMANTIC_TEXT_INVALID");
    }
    if !(1..=MAX_RESULTS).contains(&query.limit) {
        return Err("E_SEMANTIC_LIMIT_INVALID");
    }
    if query.filter.text.iter().any(|t| !t.negate) {
        return Err("E_SEMANTIC_FILTER_INVALID");
    }
    validate_query(&query.filter)
}

pub(crate) async fn search(
    semantic: &Semantic,
    db: &Db,
    query: SemanticQuery,
) -> Result<Vec<SemanticHit>, &'static str> {
    validate(&query)?;
    semantic.licence().require()?;
    let generation = db.library_generation()?;
    let nearest = semantic
        .nearest(query.text.trim().to_owned(), CANDIDATES)
        .await?;
    if nearest.is_empty() {
        return Ok(Vec::new());
    }
    let ids: Vec<String> = nearest.iter().map(|n| n.note_id.clone()).collect();
    let (filter, want_passages) = (query.filter, query.passages);
    let (shown, bodies, images) = db
        .call(move |store| {
            let shown = store.notes_among(&filter, &ids)?;
            let bodies = if want_passages {
                let ids: Vec<String> = shown.iter().map(|n| n.id.clone()).collect();
                store.live_bodies(&ids)?
            } else {
                Vec::new()
            };
            Ok((shown, bodies, store.semantic_image_versions(&ids)?))
        })
        .await
        .map_err(|_| "E_SEMANTIC_FILTER_FAILED")?;
    if db.library_generation()? != generation {
        return Err("E_STORAGE_BUSY");
    }
    semantic.licence().require()?;
    let mut shown: std::collections::HashMap<String, NoteSummary> =
        shown.into_iter().map(|n| (n.id.clone(), n)).collect();
    let bodies: std::collections::HashMap<String, (String, String)> = bodies
        .into_iter()
        .map(|(b, _)| (b.id, (b.title, b.body_md)))
        .collect();
    Ok(nearest
        .into_iter()
        .filter_map(|found| {
            let mut note = shown.remove(&found.note_id)?;
            if found.body_version != note.body_version
                || images.get(&note.id) != Some(&found.image_version)
            {
                return None;
            }
            let passage = want_passages.then(|| {
                bodies
                    .get(&note.id)
                    .and_then(|(title, body)| passages(title, body).into_iter().nth(found.seq))
                    .map_or_else(|| found.excerpt.clone(), |p| p.text)
            });
            note.excerpt = Some(found.excerpt).filter(|e| !e.is_empty());
            Some(SemanticHit {
                note,
                score: found.score,
                passage,
            })
        })
        .take(query.limit as usize)
        .collect())
}

#[tauri::command]
pub async fn semantic_search(
    semantic: State<'_, Arc<Semantic>>,
    db: State<'_, Db>,
    query: SemanticQuery,
) -> Result<Vec<SemanticHit>, String> {
    let grant = crate::app_lock::Access::grant()?;
    let result = search(&semantic, &db, query).await;
    grant.check()?;
    result.map_err(String::from)
}

#[tauri::command]
pub fn semantic_status(semantic: State<'_, Arc<Semantic>>) -> Status {
    if crate::app_lock::Access::grant().is_err() {
        return Status::Locked;
    }
    semantic.status()
}

/// Matches MAX_SEMANTIC_GRAPH_EDGES in src/core/graph.ts.
const MAX_GRAPH_EDGES: u32 = 1_500;
const MAX_GRAPH_TOP_K: u32 = 10;
const MIN_GRAPH_SCORE: f32 = 0.35;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct SemanticGraphQuery {
    pub exclude_book_id: String,
    #[serde(default)]
    pub book_ids: Option<Vec<String>>,
    pub focus: Option<String>,
    pub min_score: f32,
    pub top_k: u32,
    pub limit: u32,
}

pub(crate) fn validate_graph(query: &SemanticGraphQuery) -> Result<(), &'static str> {
    if !valid_note_id(&query.exclude_book_id)
        || query.book_ids.as_ref().is_some_and(|ids| {
            ids.len() > MAX_SEARCH_IDS || ids.iter().any(|id| !valid_note_id(id))
        })
    {
        return Err("E_BOOK_ID_INVALID");
    }
    if let Some(focus) = &query.focus
        && !valid_note_id(focus)
    {
        return Err("E_NOTE_ID_INVALID");
    }
    if !query.min_score.is_finite() || !(MIN_GRAPH_SCORE..=1.0).contains(&query.min_score) {
        return Err("E_SEMANTIC_SCORE_INVALID");
    }
    if !(1..=MAX_GRAPH_TOP_K).contains(&query.top_k) {
        return Err("E_SEMANTIC_TOPK_INVALID");
    }
    if !(1..=MAX_GRAPH_EDGES).contains(&query.limit) {
        return Err("E_GRAPH_LIMIT_INVALID");
    }
    Ok(())
}

/// The database thread checks both this connection's writes and other connections' commits
/// before reusing the two eligibility sets.
pub(super) struct CachedEligibility {
    generation: u64,
    version: (u64, u32, i64),
    exclude_book: String,
    book_ids: Option<Vec<String>>,
    scope: Arc<GraphEligibility>,
}

pub(crate) async fn graph_edges(
    semantic: &Semantic,
    db: &Db,
    query: SemanticGraphQuery,
) -> Result<Vec<SemanticEdge>, &'static str> {
    validate_graph(&query)?;
    semantic.licence().require()?;
    let generation = db.library_generation()?;
    let cache = Arc::clone(&semantic.eligibility_cache);
    let exclude_book = query.exclude_book_id;
    let mut book_ids = query.book_ids;
    if let Some(ids) = &mut book_ids {
        ids.sort_unstable();
        ids.dedup();
    }
    let scope = db
        .call(move |store| {
            let version = store.graph_storage_version()?;
            let mut cache = crate::locks::lock(&cache);
            if let Some(previous) = cache.as_ref()
                && previous.generation == generation
                && previous.version == version
                && previous.exclude_book == exclude_book
                && previous.book_ids == book_ids
            {
                return Ok(Arc::clone(&previous.scope));
            }
            let scope = Arc::new(store.graph_eligibility(&exclude_book, book_ids.as_deref())?);
            *cache = Some(CachedEligibility {
                generation,
                version,
                exclude_book,
                book_ids,
                scope: Arc::clone(&scope),
            });
            Ok(scope)
        })
        .await
        .map_err(|_| "E_SEMANTIC_FILTER_FAILED")?;
    let edges = semantic
        .graph_edges(
            query.focus,
            query.min_score,
            query.top_k as usize,
            query.limit as usize,
            scope,
        )
        .await?;
    if db.library_generation()? != generation {
        return Err("E_STORAGE_BUSY");
    }
    semantic.licence().require()?;
    Ok(edges)
}

#[tauri::command]
pub async fn semantic_graph_edges(
    semantic: State<'_, Arc<Semantic>>,
    db: State<'_, Db>,
    query: SemanticGraphQuery,
) -> Result<Vec<SemanticEdge>, String> {
    let grant = crate::app_lock::Access::grant()?;
    let result = graph_edges(&semantic, &db, query).await;
    grant.check()?;
    result.map_err(String::from)
}

#[cfg(test)]
mod graph_tests {
    use super::*;
    use crate::licence::Gate;
    use crate::semantic::index::{Embedded, Index, Indexed};
    use crate::semantic::{FILE, Pace, embedder::hashed::Hashed};
    use std::time::Duration;

    const FOCUS: &str = "01900000-0000-7000-8000-000000000001";
    const OUTSIDE: &str = "01900000-0000-7000-8000-000000000002";
    const INSIDE: &str = "01900000-0000-7000-8000-000000000003";
    const BOOK: &str = "01900000-0000-7000-8000-000000000004";
    const TEMPLATES: &str = "01900000-0000-7000-8000-000000000005";

    fn query(books: Option<Vec<String>>) -> SemanticGraphQuery {
        SemanticGraphQuery {
            exclude_book_id: TEMPLATES.into(),
            book_ids: books,
            focus: Some(FOCUS.into()),
            min_score: 0.5,
            top_k: 1,
            limit: 1,
        }
    }

    #[test]
    fn validates_graph_workspace_ids() {
        assert!(validate_graph(&query(None)).is_ok());
        assert!(validate_graph(&query(Some(vec![]))).is_ok());
        assert_eq!(
            validate_graph(&query(Some(vec!["invalid".into()]))),
            Err("E_BOOK_ID_INVALID")
        );
        assert_eq!(
            validate_graph(&query(Some(vec![BOOK.into(); MAX_SEARCH_IDS + 1]))),
            Err("E_BOOK_ID_INVALID")
        );
    }

    #[test]
    fn graph_workspace_filters_before_ranking_and_refreshes_after_an_external_link_edit() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notes.sqlite");
        let db = Db::spawn(&path).unwrap();
        let writer = rusqlite::Connection::open(path).unwrap();
        let path = dir.path().join(FILE);
        let mut index = Index::open(&path).unwrap();
        index
            .bind_source(
                writer
                    .pragma_query_value(None, "schema_version", |row| row.get(0))
                    .unwrap(),
            )
            .unwrap();
        for (id, book, vector) in [
            (FOCUS, Some(BOOK), vec![127, 0]),
            (OUTSIDE, None, vec![127, 0]),
            (INSIDE, Some(BOOK), vec![100, 50]),
        ] {
            writer.execute(
                "INSERT INTO notes(id,book_id,title_hlc,ydoc,created_at,updated_at) VALUES (?1,?2,'',x'',1,1)",
                rusqlite::params![id,book],
            ).unwrap();
            index
                .put(
                    id,
                    &Indexed {
                        body_version: 1,
                        image_version: 0,
                        digest: [0; 32],
                    },
                    &[Embedded {
                        tag: "test@0".into(),
                        excerpt: String::new(),
                        vector,
                    }],
                )
                .unwrap();
        }
        drop(index);
        let semantic = Semantic::start(
            db.clone(),
            path,
            Box::new(|| Some(Box::new(Hashed::default()))),
            Gate::open(),
            Pace {
                quiet: Duration::from_secs(600),
                ..Pace::default()
            },
        );
        let edges = |books| {
            tauri::async_runtime::block_on(graph_edges(&semantic, &db, query(books))).unwrap()
        };
        assert_eq!(edges(None)[0].target, OUTSIDE);
        assert_eq!(edges(Some(vec![BOOK.into()]))[0].target, INSIDE);
        let current_scope = || {
            Arc::clone(
                &crate::locks::lock(&semantic.eligibility_cache)
                    .as_ref()
                    .unwrap()
                    .scope,
            )
        };
        let before = current_scope();
        assert_eq!(edges(Some(vec![BOOK.into()]))[0].target, INSIDE);
        assert!(Arc::ptr_eq(&before, &current_scope()));
        // Cross the replacement fence without touching SQLite. Its connection
        // counters cannot tell the two library generations apart.
        tauri::async_runtime::block_on(db.replace_library(|_| Ok(()))).unwrap();
        assert_eq!(edges(Some(vec![BOOK.into()]))[0].target, INSIDE);
        assert!(!Arc::ptr_eq(&before, &current_scope()));
        writer
            .execute("INSERT INTO links VALUES (?1,?2)", [INSIDE, FOCUS])
            .unwrap();
        assert!(edges(Some(vec![BOOK.into()])).is_empty());
        assert!(edges(Some(Vec::new())).is_empty());
    }
}
