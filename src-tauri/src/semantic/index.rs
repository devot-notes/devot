//! The vectors, in a database of their own beside the notes: derived from them, rebuilt from them
//! whenever it is missing, damaged or of another version, and never synced or backed up.

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;

pub(crate) const FILE: &str = "semantic-index.sqlite";
const VERSION: i64 = 1;

const SCHEMA: &str = "
CREATE TABLE notes (
  id           TEXT PRIMARY KEY,
  body_version INTEGER NOT NULL,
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

/// Notes compared pairwise for global semantic edges before capping to top pairs.
const MAX_SEMANTIC_GRAPH_NOTES: usize = 2_000;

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

pub(crate) struct Index {
    conn: Connection,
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
                "DROP TABLE IF EXISTS notes; DROP TABLE IF EXISTS passages; VACUUM;",
            )?;
            conn.execute_batch(SCHEMA)?;
            conn.pragma_update(None, "user_version", VERSION)?;
        }
        conn.query_row("SELECT count(*) FROM notes", [], |_| Ok(()))?;
        Ok(Self { conn })
    }

    pub(crate) fn known(&self) -> rusqlite::Result<HashMap<String, Indexed>> {
        let mut statement = self
            .conn
            .prepare("SELECT id, body_version, digest FROM notes")?;
        let rows = statement.query_map([], |row| {
            let digest: Vec<u8> = row.get(2)?;
            Ok((
                row.get::<_, String>(0)?,
                Indexed {
                    body_version: row.get(1)?,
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
            "INSERT INTO notes (id, body_version, digest) VALUES (?1, ?2, ?3)
             ON CONFLICT (id) DO UPDATE SET body_version = excluded.body_version, digest = excluded.digest",
            params![id, indexed.body_version, indexed.digest.as_slice()],
        )?;
        tx.commit()
    }

    /// The note's text is the one indexed: only its version moved (a pin, a move, a tag).
    pub(crate) fn touch(&self, id: &str, body_version: i64) -> rusqlite::Result<()> {
        self.conn.execute(
            "UPDATE notes SET body_version = ?2 WHERE id = ?1",
            params![id, body_version],
        )?;
        Ok(())
    }

    pub(crate) fn remove(&mut self, ids: &[String]) -> rusqlite::Result<()> {
        let tx = self.conn.transaction()?;
        for id in ids {
            tx.execute("DELETE FROM passages WHERE note_id = ?1", [id])?;
            tx.execute("DELETE FROM notes WHERE id = ?1", [id])?;
        }
        tx.commit()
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
        tx.commit()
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
            .prepare_cached("SELECT excerpt FROM passages WHERE note_id = ?1 AND seq = ?2")?;
        ranked
            .into_iter()
            .map(|(note_id, seq, score)| {
                let text: Option<String> = excerpt
                    .query_row(params![note_id, seq as i64], |row| row.get(0))
                    .optional()?;
                Ok(Nearest {
                    note_id,
                    seq,
                    score,
                    excerpt: text.unwrap_or_default(),
                })
            })
            .collect()
    }

    /// Top semantic pairs across indexed notes (grouped by model `tag`), using normalized passage
    /// centroids. With `focus`, returns only the top neighbors of that note.
    pub(crate) fn graph_edges(
        &self,
        focus: Option<&str>,
        min_score: f32,
        top_k: usize,
        limit: usize,
    ) -> rusqlite::Result<Vec<SemanticEdge>> {
        let mut by_tag: HashMap<String, HashMap<String, Vec<f32>>> = HashMap::new();
        let mut statement = self
            .conn
            .prepare_cached("SELECT note_id, tag, vector FROM passages")?;
        let mut rows = statement.query([])?;
        while let Some(row) = rows.next()? {
            let note_id = row.get_ref(0)?.as_str()?;
            let tag = row.get_ref(1)?.as_str()?;
            let bytes = row.get_ref(2)?.as_blob()?;
            if bytes.is_empty() {
                continue;
            }
            let entry = by_tag
                .entry(tag.to_owned())
                .or_default()
                .entry(note_id.to_owned())
                .or_insert_with(|| vec![0.0; bytes.len()]);
            if entry.len() != bytes.len() {
                continue;
            }
            for (acc, &raw) in entry.iter_mut().zip(bytes) {
                *acc += f32::from(raw as i8);
            }
        }

        let mut best_pairs: HashMap<(String, String), f32> = HashMap::new();
        for (_tag, notes_map) in by_tag {
            let mut centroids: Vec<(String, Vec<f32>)> = notes_map
                .into_iter()
                .filter_map(|(id, mut vec)| normalize(&mut vec).then_some((id, vec)))
                .collect();
            centroids.sort_unstable_by(|a, b| a.0.cmp(&b.0));

            if let Some(focus_id) = focus {
                let Some((_, focus_vec)) = centroids.iter().find(|(id, _)| id == focus_id) else {
                    continue;
                };
                let mut hits: Vec<(&str, f32)> = centroids
                    .iter()
                    .filter(|(id, _)| id != focus_id)
                    .filter_map(|(id, vec)| {
                        let score = cosine(focus_vec, vec)?;
                        (score >= min_score).then_some((id.as_str(), score))
                    })
                    .collect();
                hits.sort_by(|a, b| b.1.total_cmp(&a.1).then_with(|| a.0.cmp(b.0)));
                for (other, score) in hits.into_iter().take(top_k) {
                    let pair = if focus_id < other {
                        (focus_id.to_owned(), other.to_owned())
                    } else {
                        (other.to_owned(), focus_id.to_owned())
                    };
                    best_pairs
                        .entry(pair)
                        .and_modify(|s| *s = s.max(score))
                        .or_insert(score);
                }
            } else {
                centroids.truncate(MAX_SEMANTIC_GRAPH_NOTES);
                let count = centroids.len();
                let mut top_per_note: Vec<Vec<(usize, f32)>> = vec![Vec::new(); count];
                for i in 0..count {
                    for j in (i + 1)..count {
                        let Some(score) = cosine(&centroids[i].1, &centroids[j].1) else {
                            continue;
                        };
                        if score < min_score {
                            continue;
                        }
                        push_top_k(&mut top_per_note[i], j, score, top_k);
                        push_top_k(&mut top_per_note[j], i, score, top_k);
                    }
                }
                for (i, neighbors) in top_per_note.into_iter().enumerate() {
                    let a = &centroids[i].0;
                    for (j, score) in neighbors {
                        let b = &centroids[j].0;
                        let pair = if a < b {
                            (a.clone(), b.clone())
                        } else {
                            (b.clone(), a.clone())
                        };
                        best_pairs
                            .entry(pair)
                            .and_modify(|s| *s = s.max(score))
                            .or_insert(score);
                    }
                }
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
        .min_by(|a, b| a.1.1.total_cmp(&b.1.1))
        && score > min_score
    {
        list[min_pos] = (idx, score);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
        index.touch("a", 5).unwrap();
        assert_eq!(index.known().unwrap()["a"].body_version, 5);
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

        let global = index.graph_edges(None, 0.8, 3, 10).unwrap();
        assert_eq!(global.len(), 1);
        assert_eq!(global[0].source, "a");
        assert_eq!(global[0].target, "b");
        assert!(global[0].score > 0.9);

        let local = index.graph_edges(Some("a"), 0.8, 5, 10).unwrap();
        assert_eq!(local.len(), 1);
        assert_eq!(
            (local[0].source.as_str(), local[0].target.as_str()),
            ("a", "b")
        );
        assert!(index.graph_edges(Some("c"), 0.8, 5, 10).unwrap().is_empty());
    }
}
