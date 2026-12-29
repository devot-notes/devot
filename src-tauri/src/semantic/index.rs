//! The vectors, in a database of their own beside the notes: derived from them, rebuilt from them
//! whenever it is missing, damaged or of another version, and never synced or backed up.

use crate::storage::GraphEligibility;
use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;

pub(crate) const FILE: &str = "semantic-index.sqlite";
const VERSION: i64 = 2;

const SCHEMA: &str = "
CREATE TABLE source (cookie INTEGER NOT NULL) STRICT;
CREATE TABLE notes (
  id           TEXT PRIMARY KEY,
  body_version INTEGER NOT NULL,
  image_version INTEGER NOT NULL,
  digest       BLOB NOT NULL
) STRICT, WITHOUT ROWID;
CREATE TABLE passages (
  note_id TEXT NOT NULL,
  seq     INTEGER NOT NULL,
  tag     TEXT NOT NULL,
  excerpt TEXT NOT NULL,
  vector  BLOB NOT NULL,
  PRIMARY KEY (note_id, seq)
) STRICT, WITHOUT ROWID;
";

/// What the index holds for a note.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Indexed {
    pub body_version: i64,
    pub image_version: i64,
    pub digest: [u8; 32],
}

pub(crate) struct Embedded {
    pub tag: String,
    pub excerpt: String,
    pub vector: Vec<i8>,
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Nearest {
    pub note_id: String,
    pub seq: usize,
    pub body_version: i64,
    pub image_version: i64,
    pub score: f32,
    pub excerpt: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SemanticEdge {
    pub source: String,
    pub target: String,
    pub score: f32,
}

/// Maximum indexed notes whose passages contribute to a global (all-pairs) graph request. A focused
/// request scores its note against every eligible neighbor.
const MAX_SEMANTIC_GRAPH_NOTES: i64 = 2_000;

fn cosine(a: &[f32], b: &[f32]) -> Option<f32> {
    (a.len() == b.len()).then(|| a.iter().zip(b).map(|(x, y)| x * y).sum())
}

fn normalize(v: &mut [f32]) -> bool {
    let norm = v.iter().map(|x| x * x).sum::<f32>().sqrt();
    if !norm.is_finite() || norm <= 0.0 {
        return false;
    }
    for x in v.iter_mut() {
        *x /= norm;
    }
    true
}

/// Unit length, then each component in 1/127ths: a quarter of the size, and the order of scores
/// barely moves.
pub(crate) fn quantize(vector: &[f32]) -> Option<Vec<i8>> {
    let norm = vector.iter().map(|v| v * v).sum::<f32>().sqrt();
    if !norm.is_finite() || norm == 0.0 {
        return None;
    }
    Some(
        vector
            .iter()
            .map(|v| (v / norm * 127.0).round().clamp(-127.0, 127.0) as i8)
            .collect(),
    )
}

fn similarity(a: &[i8], b: &[u8]) -> Option<f32> {
    (a.len() == b.len()).then(|| {
        let dot: i32 = a
            .iter()
            .zip(b)
            .map(|(&x, &y)| i32::from(x) * i32::from(y as i8))
            .sum();
        dot as f32 / (127.0 * 127.0)
    })
}

#[derive(PartialEq, Eq)]
struct GraphCacheKey {
    focus: Option<String>,
    min_score_bits: u32,
    top_k: usize,
    limit: usize,
    eligibility_hash: u64,
}

struct GraphCache {
    key: GraphCacheKey,
    eligibility: Arc<GraphEligibility>,
    edges: Vec<SemanticEdge>,
}

pub(crate) struct Index {
    conn: Connection,
    graph_cache: Option<GraphCache>,
}

impl Index {
    /// An index of another version, or one SQLite cannot read, is started again.
    pub(crate) fn open(path: &Path) -> rusqlite::Result<Self> {
        match Self::open_as_is(path) {
            Ok(index) => Ok(index),
            Err(error) => {
                log::warn!("W_SEMANTIC_INDEX_RESET {error}");
                for suffix in ["", "-wal", "-shm"] {
                    let mut file = path.as_os_str().to_owned();
                    file.push(suffix);
                    let _ = std::fs::remove_file(file);
                }
                Self::open_as_is(path)
            }
        }
    }

    fn open_as_is(path: &Path) -> rusqlite::Result<Self> {
        let conn = Connection::open(path)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        let version: i64 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
        if version != VERSION {
            conn.execute_batch(
                "DROP TABLE IF EXISTS source; DROP TABLE IF EXISTS notes; DROP TABLE IF EXISTS passages; VACUUM;",
            )?;
            conn.execute_batch(SCHEMA)?;
            conn.pragma_update(None, "user_version", VERSION)?;
        }
        conn.query_row("SELECT count(*) FROM notes", [], |_| Ok(()))?;
        Ok(Self {
            conn,
            graph_cache: None,
        })
    }

    /// SQLite increments the destination schema cookie on backup publication. Keep the
    /// cookie with the passages so even a crash before the worker wakes invalidates them.
    pub(crate) fn bind_source(&mut self, cookie: i64) -> rusqlite::Result<()> {
        let current = self
            .conn
            .query_row("SELECT cookie FROM source", [], |row| row.get::<_, i64>(0))
            .optional()?;
        if current == Some(cookie) {
            return Ok(());
        }
        let tx = self.conn.transaction()?;
        tx.execute_batch("DELETE FROM passages; DELETE FROM notes; DELETE FROM source;")?;
        tx.execute("INSERT INTO source VALUES (?1)", [cookie])?;
        tx.commit()?;
        self.graph_cache = None;
        Ok(())
    }

    pub(crate) fn known(&self) -> rusqlite::Result<HashMap<String, Indexed>> {
        let mut statement = self
            .conn
            .prepare("SELECT id, body_version, digest, image_version FROM notes")?;
        let rows = statement.query_map([], |row| {
            let digest: Vec<u8> = row.get(2)?;
            Ok((
                row.get::<_, String>(0)?,
                Indexed {
                    body_version: row.get(1)?,
                    image_version: row.get(3)?,
                    digest: digest.try_into().unwrap_or([0; 32]),
                },
            ))
        })?;
        rows.collect()
    }

    pub(crate) fn put(
        &mut self,
        id: &str,
        indexed: &Indexed,
        passages: &[Embedded],
    ) -> rusqlite::Result<()> {
        let tx = self.conn.transaction()?;
        tx.execute("DELETE FROM passages WHERE note_id = ?1", [id])?;
        {
            let mut insert = tx.prepare_cached(
                "INSERT INTO passages (note_id, seq, tag, excerpt, vector) VALUES (?1, ?2, ?3, ?4, ?5)",
            )?;
            for (seq, passage) in passages.iter().enumerate() {
                let bytes: Vec<u8> = passage.vector.iter().map(|&v| v as u8).collect();
                insert.execute(params![id, seq as i64, passage.tag, passage.excerpt, bytes])?;
            }
        }
        tx.execute(
            "INSERT INTO notes (id, body_version, digest, image_version) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT (id) DO UPDATE SET body_version = excluded.body_version, digest = excluded.digest, image_version = excluded.image_version",
            params![id, indexed.body_version, indexed.digest.as_slice(), indexed.image_version],
        )?;
        tx.commit()?;
        self.graph_cache = None;
        Ok(())
    }

    /// The note's text is the one indexed: only its version moved (a pin, a move, a tag).
    pub(crate) fn touch(
        &self,
        id: &str,
        body_version: i64,
        image_version: i64,
    ) -> rusqlite::Result<()> {
        self.conn.execute(
            "UPDATE notes SET body_version = ?2, image_version = ?3 WHERE id = ?1",
            params![id, body_version, image_version],
        )?;
        Ok(())
    }

    pub(crate) fn remove(&mut self, ids: &[String]) -> rusqlite::Result<()> {
        let tx = self.conn.transaction()?;
        for id in ids {
            tx.execute("DELETE FROM passages WHERE note_id = ?1", [id])?;
            tx.execute("DELETE FROM notes WHERE id = ?1", [id])?;
        }
        tx.commit()?;
        self.graph_cache = None;
        Ok(())
    }

    pub(crate) fn tags(&self) -> rusqlite::Result<Vec<String>> {
        let mut statement = self.conn.prepare("SELECT DISTINCT tag FROM passages")?;
        let rows = statement.query_map([], |row| row.get(0))?;
        rows.collect()
    }

    /// Notes with a passage of `tag`, which the next pass indexes again.
    pub(crate) fn forget_tag(&mut self, tag: &str) -> rusqlite::Result<()> {
        let tx = self.conn.transaction()?;
        tx.execute(
            "DELETE FROM notes WHERE id IN (SELECT note_id FROM passages WHERE tag = ?1)",
            [tag],
        )?;
        tx.execute(
            "DELETE FROM passages WHERE note_id NOT IN (SELECT id FROM notes)",
            [],
        )?;
        tx.commit()?;
        self.graph_cache = None;
        Ok(())
    }

    #[cfg(test)]
    pub(crate) fn passage_count(&self) -> rusqlite::Result<u64> {
        let count: i64 = self
            .conn
            .query_row("SELECT count(*) FROM passages", [], |row| row.get(0))?;
        Ok(u64::try_from(count).unwrap_or(0))
    }

    /// Each note's best passage of `tag` at `min_score` or more, best first, at most `limit`.
    pub(crate) fn nearest(
        &self,
        tag: &str,
        query: &[i8],
        min_score: f32,
        limit: usize,
    ) -> rusqlite::Result<Vec<Nearest>> {
        let mut best: HashMap<String, (usize, f32)> = HashMap::new();
        let mut statement = self
            .conn
            .prepare_cached("SELECT note_id, seq, vector FROM passages WHERE tag = ?1")?;
        let mut rows = statement.query([tag])?;
        while let Some(row) = rows.next()? {
            let vector = row.get_ref(2)?.as_blob()?;
            let Some(score) = similarity(query, vector) else {
                continue;
            };
            if score < min_score {
                continue;
            }
            let id = row.get_ref(0)?.as_str()?;
            let seq = row.get::<_, i64>(1)? as usize;
            match best.get_mut(id) {
                Some(found) if found.1 >= score => {}
                Some(found) => *found = (seq, score),
                None => {
                    best.insert(id.to_owned(), (seq, score));
                }
            }
        }
        let mut ranked: Vec<(String, usize, f32)> = best
            .into_iter()
            .map(|(id, (seq, score))| (id, seq, score))
            .collect();
        ranked.sort_by(|a, b| b.2.total_cmp(&a.2).then_with(|| a.0.cmp(&b.0)));
        ranked.truncate(limit);
        let mut excerpt = self
            .conn
            .prepare_cached("SELECT p.excerpt,n.body_version,n.image_version FROM passages p JOIN notes n ON p.note_id=n.id WHERE p.note_id = ?1 AND p.seq = ?2")?;
        ranked
            .into_iter()
            .map(|(note_id, seq, score)| {
                let (text, body_version, image_version) = excerpt
                    .query_row(params![note_id, seq as i64], |row| {
                        Ok((row.get(0)?, row.get(1)?, row.get(2)?))
                    })?;
                Ok(Nearest {
                    body_version,
                    image_version,
                    note_id,
                    seq,
                    score,
                    excerpt: text,
                })
            })
            .collect()
    }

    /// Top semantic pairs across indexed notes (grouped by model `tag`), using normalized passage
    /// centroids. With `focus`, returns only the top neighbors of that note.
    pub(crate) fn graph_edges(
        &mut self,
        focus: Option<&str>,
        min_score: f32,
        top_k: usize,
        limit: usize,
        eligibility: &Arc<GraphEligibility>,
    ) -> rusqlite::Result<Vec<SemanticEdge>> {
        let key = GraphCacheKey {
            focus: focus.map(str::to_owned),
            min_score_bits: min_score.to_bits(),
            top_k,
            limit,
            eligibility_hash: eligibility.fingerprint,
        };
        if let Some(cache) = &mut self.graph_cache
            && cache.key == key
            && (Arc::ptr_eq(&cache.eligibility, eligibility) || cache.eligibility == *eligibility)
        {
            // A title-only refresh may supply an equal but newly allocated
            // scope. Keep the same allocation as the database cache.
            cache.eligibility.clone_from(eligibility);
            return Ok(cache.edges.clone());
        }
        if focus.is_some_and(|id| eligibility.ordinal(id).is_none()) {
            return Ok(Vec::new());
        }

        // Select eligible, indexed IDs before reading their vectors. Global all-pairs scoring is
        // capped by ID; a focus scores against every eligible neighbor (SQLite reads a negative
        // LIMIT as none), so no neighbor is dropped before scoring. Notes without passages don't
        // consume a slot.
        let cap = if focus.is_some() {
            -1
        } else {
            MAX_SEMANTIC_GRAPH_NOTES
        };
        let mut statement = self.conn.prepare_cached(
            "WITH chosen AS MATERIALIZED (
                 SELECT id FROM notes WHERE id IN (SELECT value FROM json_each(?1))
                   AND EXISTS (SELECT 1 FROM passages WHERE note_id = notes.id)
                 ORDER BY id LIMIT ?2
             )
             SELECT p.note_id, p.tag, p.vector FROM chosen
             CROSS JOIN passages p ON p.note_id = chosen.id",
        )?;
        let ids = serde_json::to_string(&eligibility.eligible_notes)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        let mut rows = statement.query(params![ids, cap])?;
        let mut by_note: HashMap<String, HashMap<String, Vec<f32>>> = HashMap::new();
        while let Some(row) = rows.next()? {
            let bytes = row.get_ref(2)?.as_blob()?;
            if bytes.is_empty() {
                continue;
            }
            let sum = by_note
                .entry(row.get(0)?)
                .or_default()
                .entry(row.get(1)?)
                .or_insert_with(|| vec![0.0; bytes.len()]);
            if sum.len() == bytes.len() {
                for (acc, &raw) in sum.iter_mut().zip(bytes) {
                    *acc += f32::from(raw as i8);
                }
            }
        }

        let mut centroids: Vec<_> = by_note.into_iter().collect();
        centroids.sort_unstable_by(|a, b| a.0.cmp(&b.0));
        for (_, tags) in &mut centroids {
            tags.retain(|_, sum| normalize(sum));
        }
        // Some eligible notes have no passages. Map the remaining centroids
        // back to their original slots before consulting explicit links.
        let ordinals = centroids
            .iter()
            .map(|(id, _)| eligibility.ordinal(id).ok_or(rusqlite::Error::InvalidQuery))
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut excluded = eligibility.excluded_pairs.iter().copied().peekable();
        let mut neighbors = vec![Vec::new(); centroids.len()];
        for (i, (a, tags)) in centroids.iter().enumerate() {
            if focus.is_some_and(|focus| focus != a) {
                continue;
            }
            // Global pairs are scored once. A focus compares with notes on both sides.
            let start = if focus.is_some() { 0 } else { i + 1 };
            for (j, (_, other)) in centroids.iter().enumerate().skip(start) {
                if i == j {
                    continue;
                }
                // Both traversals visit canonical pairs in increasing order:
                // globally i < j, or a single fixed focus with j increasing.
                let x = ordinals[i];
                let y = ordinals[j];
                let pair = (x.min(y), x.max(y));
                while excluded.peek().is_some_and(|edge| *edge < pair) {
                    excluded.next();
                }
                if excluded.peek() == Some(&pair) {
                    continue;
                }
                let score = tags
                    .iter()
                    .filter_map(|(tag, v)| cosine(v, other.get(tag)?))
                    .max_by(f32::total_cmp);
                if let Some(score) = score.filter(|s| *s >= min_score) {
                    push_top_k(&mut neighbors[i], j, score, top_k);
                    if focus.is_none() {
                        push_top_k(&mut neighbors[j], i, score, top_k);
                    }
                }
            }
        }
        let mut best_pairs = HashMap::new();
        for (i, hits) in neighbors.into_iter().enumerate() {
            for (j, score) in hits {
                let a = &centroids[i.min(j)].0;
                let b = &centroids[i.max(j)].0;
                best_pairs.insert((a.clone(), b.clone()), score);
            }
        }

        let mut edges: Vec<SemanticEdge> = best_pairs
            .into_iter()
            .map(|((source, target), score)| SemanticEdge {
                source,
                target,
                score,
            })
            .collect();
        edges.sort_by(|a, b| {
            b.score
                .total_cmp(&a.score)
                .then_with(|| a.source.cmp(&b.source))
                .then_with(|| a.target.cmp(&b.target))
        });
        edges.truncate(limit);
        self.graph_cache = Some(GraphCache {
            key,
            eligibility: Arc::clone(eligibility),
            edges: edges.clone(),
        });
        Ok(edges)
    }
}

fn push_top_k(list: &mut Vec<(usize, f32)>, idx: usize, score: f32, k: usize) {
    if k == 0 {
        return;
    }
    if list.len() < k {
        list.push((idx, score));
        return;
    }
    if let Some((min_pos, &(_, min_score))) = list
        .iter()
        .enumerate()
        .min_by(|(_, a), (_, b)| a.1.total_cmp(&b.1).then_with(|| b.0.cmp(&a.0)))
        && score > min_score
    {
        list[min_pos] = (idx, score);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    fn embedded(tag: &str, vector: &[f32]) -> Embedded {
        Embedded {
            tag: tag.into(),
            excerpt: format!("{tag} {vector:?}"),
            vector: quantize(vector).unwrap(),
        }
    }

    fn indexed(version: i64) -> Indexed {
        Indexed {
            body_version: version,
            image_version: 0,
            digest: [version as u8; 32],
        }
    }

    #[test]
    fn quantized_vectors_score_as_their_cosine() {
        let a = quantize(&[3.0, 4.0]).unwrap();
        assert_eq!(a, vec![76, 102]);
        let bytes: Vec<u8> = a.iter().map(|&v| v as u8).collect();
        assert!((similarity(&a, &bytes).unwrap() - 1.0).abs() < 0.01);
        let opposite: Vec<u8> = quantize(&[-3.0, -4.0])
            .unwrap()
            .iter()
            .map(|&v| v as u8)
            .collect();
        assert!((similarity(&a, &opposite).unwrap() + 1.0).abs() < 0.01);
        assert_eq!(similarity(&a, &[1, 2, 3]), None);
        assert_eq!(quantize(&[0.0, 0.0]), None);
        assert_eq!(quantize(&[f32::NAN, 1.0]), None);
    }

    #[test]
    fn nearest_ranks_each_note_by_its_best_passage_of_the_tag() {
        let dir = tempfile::tempdir().unwrap();
        let mut index = Index::open(&dir.path().join(FILE)).unwrap();
        index
            .put(
                "a",
                &indexed(1),
                &[embedded("en@1", &[1.0, 0.0]), embedded("en@1", &[0.6, 0.8])],
            )
            .unwrap();
        index
            .put("b", &indexed(1), &[embedded("en@1", &[0.8, 0.6])])
            .unwrap();
        index
            .put("c", &indexed(1), &[embedded("de@1", &[1.0, 0.0])])
            .unwrap();
        index
            .put("d", &indexed(1), &[embedded("en@1", &[-1.0, 0.0])])
            .unwrap();
        let query = quantize(&[0.0, 1.0]).unwrap();
        let found = index.nearest("en@1", &query, 0.1, 10).unwrap();
        let ids: Vec<(&str, usize)> = found.iter().map(|n| (n.note_id.as_str(), n.seq)).collect();
        assert_eq!(ids, vec![("a", 1), ("b", 0)]);
        assert!(found[0].score > found[1].score);
        assert_eq!(found[0].excerpt, "en@1 [0.6, 0.8]");
        assert_eq!(index.nearest("en@1", &query, 0.1, 1).unwrap().len(), 1);
        assert_eq!(index.passage_count().unwrap(), 5);
    }

    #[test]
    fn a_put_replaces_the_notes_passages_and_remove_and_forget_take_them_out() {
        let dir = tempfile::tempdir().unwrap();
        let mut index = Index::open(&dir.path().join(FILE)).unwrap();
        index
            .put(
                "a",
                &indexed(1),
                &[embedded("en@1", &[1.0]), embedded("en@1", &[1.0])],
            )
            .unwrap();
        index
            .put("a", &indexed(2), &[embedded("en@2", &[1.0])])
            .unwrap();
        index
            .put("b", &indexed(1), &[embedded("en@1", &[1.0])])
            .unwrap();
        assert_eq!(index.passage_count().unwrap(), 2);
        assert_eq!(index.known().unwrap()["a"], indexed(2));
        index.touch("a", 5, 8).unwrap();
        assert_eq!(index.known().unwrap()["a"].body_version, 5);
        assert_eq!(index.known().unwrap()["a"].image_version, 8);
        let mut tags = index.tags().unwrap();
        tags.sort();
        assert_eq!(tags, vec!["en@1", "en@2"]);
        index.forget_tag("en@1").unwrap();
        assert!(!index.known().unwrap().contains_key("b"));
        assert_eq!(index.passage_count().unwrap(), 1);
        index.remove(&["a".into()]).unwrap();
        assert!(index.known().unwrap().is_empty());
        assert_eq!(index.passage_count().unwrap(), 0);
    }

    #[test]
    fn an_index_of_another_version_or_a_damaged_file_starts_again() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(FILE);
        {
            let mut index = Index::open(&path).unwrap();
            index
                .put("a", &indexed(1), &[embedded("en@1", &[1.0])])
                .unwrap();
            index.conn.pragma_update(None, "user_version", 99).unwrap();
        }
        assert!(Index::open(&path).unwrap().known().unwrap().is_empty());
        drop(std::fs::remove_file(path.with_extension("sqlite-wal")));
        std::fs::write(&path, vec![7u8; 8192]).unwrap();
        let index = Index::open(&path).unwrap();
        assert!(index.known().unwrap().is_empty());
    }

    #[test]
    fn graph_edges_ranks_similar_centroids_globally_and_for_a_focus_note() {
        let dir = tempfile::tempdir().unwrap();
        let mut index = Index::open(&dir.path().join(FILE)).unwrap();
        index
            .put("a", &indexed(1), &[embedded("en@1", &[1.0, 0.0])])
            .unwrap();
        index
            .put("b", &indexed(1), &[embedded("en@1", &[0.95, 0.31])])
            .unwrap();
        index
            .put("c", &indexed(1), &[embedded("en@1", &[0.0, 1.0])])
            .unwrap();
        index
            .put("d", &indexed(1), &[embedded("zh@1", &[1.0, 0.0])])
            .unwrap();

        let scope = Arc::new(GraphEligibility::new(
            ["a", "b", "c", "d"].map(String::from).into(),
            HashSet::new(),
        ));
        let global = index.graph_edges(None, 0.8, 3, 10, &scope).unwrap();
        assert_eq!(global.len(), 1);
        assert_eq!(global[0].source, "a");
        assert_eq!(global[0].target, "b");
        assert!(global[0].score > 0.9);

        let local = index.graph_edges(Some("a"), 0.8, 5, 10, &scope).unwrap();
        assert_eq!(local.len(), 1);
        assert_eq!(
            (local[0].source.as_str(), local[0].target.as_str()),
            ("a", "b")
        );
        assert!(
            index
                .graph_edges(Some("c"), 0.8, 5, 10, &scope)
                .unwrap()
                .is_empty()
        );
    }
    #[test]
    fn graph_refresh_releases_an_equal_previous_scope_and_respects_new_explicit_links() {
        let mut index = Index::open(Path::new(":memory:")).unwrap();
        for id in ["first", "second", "third"] {
            index
                .put(id, &indexed(1), &[embedded("en", &[1.0, 0.0])])
                .unwrap();
        }
        let ids = ["first", "gap", "second", "third"].map(String::from);
        let linked = [("first".to_owned(), "third".to_owned())];
        let previous = Arc::new(GraphEligibility::new(
            ids.clone().into(),
            linked.clone().into(),
        ));
        let original = index.graph_edges(None, 0.8, 5, 10, &previous).unwrap();
        assert_eq!(original.len(), 2);
        let weak = Arc::downgrade(&previous);
        drop(previous);
        let current = Arc::new(GraphEligibility::new(ids.clone().into(), linked.into()));
        assert_eq!(
            index.graph_edges(None, 0.8, 5, 10, &current).unwrap(),
            original
        );
        assert!(weak.upgrade().is_none());

        // A note with no indexed passages still occupies its eligibility slot.
        let changed = Arc::new(GraphEligibility::new(
            ids.into(),
            [
                ("first".into(), "second".into()),
                ("second".into(), "third".into()),
            ]
            .into(),
        ));
        for focus in [None, Some("first"), Some("third")] {
            let edges = index.graph_edges(focus, 0.8, 5, 10, &changed).unwrap();
            assert_eq!(edges.len(), 1);
            assert_eq!((&*edges[0].source, &*edges[0].target), ("first", "third"));
        }
        assert!(
            index
                .graph_edges(Some("second"), 0.8, 5, 10, &changed)
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn graph_cache_releases_stale_scopes_on_index_changes() {
        let mut index = Index::open(Path::new(":memory:")).unwrap();
        let cached = |index: &mut Index| {
            let scope = Arc::new(GraphEligibility::new(["a".into()].into(), HashSet::new()));
            index.graph_edges(None, 0.8, 1, 10, &scope).unwrap();
            Arc::downgrade(&scope)
        };
        let scope = cached(&mut index);
        index
            .put("a", &indexed(1), &[embedded("en", &[1.0, 0.0])])
            .unwrap();
        assert!(scope.upgrade().is_none());
        let scope = cached(&mut index);
        index.forget_tag("en").unwrap();
        assert!(scope.upgrade().is_none());
        index
            .put("a", &indexed(2), &[embedded("en", &[1.0, 0.0])])
            .unwrap();
        let scope = cached(&mut index);
        index.remove(&["a".into()]).unwrap();
        assert!(scope.upgrade().is_none());
    }

    #[test]
    fn graph_exclusions_match_id_pairs_with_gaps_and_in_both_focus_directions() {
        let mut index = Index::open(Path::new(":memory:")).unwrap();
        let mut ids = HashSet::new();
        let mut explicit = HashSet::new();
        let mut indexed_ids = Vec::new();
        for i in 0..15 {
            let id = format!("n{i:02}");
            if i % 3 != 1 {
                index
                    .put(&id, &indexed(1), &[embedded("en", &[1.0, 0.0])])
                    .unwrap();
                indexed_ids.push(id.clone());
            }
            for j in 0..i {
                if (i + j) % 4 != 0 {
                    explicit.insert((id.clone(), format!("n{j:02}")));
                }
            }
            ids.insert(id);
        }
        let scope = Arc::new(GraphEligibility::new(ids, explicit.clone()));
        for focus in std::iter::once(None).chain(indexed_ids.iter().map(|s| Some(s.as_str()))) {
            let mut expected = Vec::new();
            for a in &indexed_ids {
                for b in &indexed_ids {
                    if a < b
                        && focus.is_none_or(|id| id == a || id == b)
                        && !explicit.contains(&(b.clone(), a.clone()))
                    {
                        expected.push((a.clone(), b.clone()));
                    }
                }
            }
            let actual: Vec<_> = index
                .graph_edges(focus, 0.8, 10, 100, &scope)
                .unwrap()
                .into_iter()
                .map(|edge| (edge.source, edge.target))
                .collect();
            assert_eq!(actual, expected, "{focus:?}");
        }
    }

    #[test]
    fn graph_edges_skip_explicit_and_ineligible_neighbors_before_ranking() {
        let mut index = Index::open(Path::new(":memory:")).unwrap();
        let mut ids = HashSet::new();
        let mut explicit = HashSet::new();
        for id in ["focus", "a", "b", "c", "d", "e", "sixth", "outside"] {
            let vector = if id == "sixth" {
                [0.9, 0.4]
            } else {
                [1.0, 0.0]
            };
            index
                .put(id, &indexed(1), &[embedded("en", &vector)])
                .unwrap();
            if id != "outside" {
                ids.insert(id.to_owned());
            }
            if id.len() == 1 {
                explicit.insert((id.to_owned(), "focus".to_owned()));
            }
        }
        let scope = Arc::new(GraphEligibility::new(ids, explicit.clone()));
        let edges = index.graph_edges(Some("focus"), 0.8, 5, 1, &scope).unwrap();
        assert_eq!(edges.len(), 1);
        assert_eq!((&*edges[0].source, &*edges[0].target), ("focus", "sixth"));

        // A repeated request does not prepare a passage query on a cache hit.
        index
            .conn
            .execute_batch("ALTER TABLE passages RENAME TO hidden")
            .unwrap();
        assert_eq!(
            index.graph_edges(Some("focus"), 0.8, 5, 1, &scope).unwrap(),
            edges
        );
        index
            .conn
            .execute_batch("ALTER TABLE hidden RENAME TO passages")
            .unwrap();
        index.remove(&["sixth".into()]).unwrap();
        assert!(
            index
                .graph_edges(Some("focus"), 0.8, 5, 1, &scope)
                .unwrap()
                .is_empty()
        );

        let scope = Arc::new(GraphEligibility::new(
            ["a", "b", "focus"].map(String::from).into(),
            explicit,
        ));
        let global = index.graph_edges(None, 0.8, 1, 1, &scope).unwrap();
        assert_eq!((&*global[0].source, &*global[0].target), ("a", "b"));
    }

    #[test]
    fn a_focus_scores_neighbors_beyond_the_global_candidate_cap() {
        let mut index = Index::open(Path::new(":memory:")).unwrap();
        let mut ids = HashSet::new();
        let mut put = |id: String, vector: &[f32]| {
            index
                .put(&id, &indexed(1), &[embedded("en", vector)])
                .unwrap();
            ids.insert(id);
        };
        put("a-focus".into(), &[1.0, 0.0]);
        for i in 0..MAX_SEMANTIC_GRAPH_NOTES {
            put(format!("m-{i:05}"), &[0.0, 1.0]);
        }
        // The only qualifying neighbor sorts after the 2,000th ID.
        put("z-neighbor".into(), &[1.0, 0.0]);
        assert!(ids.len() > MAX_SEMANTIC_GRAPH_NOTES as usize + 1);
        let scope = Arc::new(GraphEligibility::new(ids, HashSet::new()));

        let local = index
            .graph_edges(Some("a-focus"), 0.8, 5, 10, &scope)
            .unwrap();
        assert_eq!(local.len(), 1);
        assert_eq!(
            (&*local[0].source, &*local[0].target),
            ("a-focus", "z-neighbor")
        );

        // The global all-pairs view keeps its cap: the late neighbor is not a candidate there.
        let global = index.graph_edges(None, 0.8, 5, 10, &scope).unwrap();
        assert!(
            global.iter().all(|e| e.target != "z-neighbor"),
            "{global:?}"
        );
    }

    #[test]
    fn multilingual_graph_focus_ranks_the_best_model_score_per_neighbor_once() {
        let mut index = Index::open(Path::new(":memory:")).unwrap();
        for (id, passages) in [
            (
                "focus",
                vec![embedded("en", &[1.0, 0.0]), embedded("zh", &[0.0, 1.0])],
            ),
            ("a", vec![embedded("en", &[0.9, 0.4])]),
            (
                "b",
                vec![embedded("en", &[0.8, 0.6]), embedded("zh", &[0.0, 1.0])],
            ),
        ] {
            index.put(id, &indexed(1), &passages).unwrap();
        }
        let scope = Arc::new(GraphEligibility::new(
            ["a", "b", "focus"].map(String::from).into(),
            HashSet::new(),
        ));
        let edges = index
            .graph_edges(Some("focus"), 0.7, 1, 10, &scope)
            .unwrap();
        assert_eq!(edges.len(), 1);
        assert_eq!(
            (&*edges[0].source, &*edges[0].target, edges[0].score),
            ("b", "focus", 1.0)
        );
    }
}
