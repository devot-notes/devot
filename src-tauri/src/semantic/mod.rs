//! Semantic search on the device: a thread of its own cuts each live note into passages, embeds
//! them with the system's sentence model and keeps the vectors in their own database
//! (`index::FILE`). It works only while saves are quiet and at utility priority, so typing and
//! opening notes never wait for it; a search asks the same thread, ahead of any indexing left.

mod chunks;
pub(crate) mod commands;
mod embedder;
mod html;
mod index;

pub(crate) use embedder::{MakeEmbedder, system};
pub(crate) use index::FILE;

use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, mpsc};
use std::time::{Duration, Instant};

use serde::Serialize;
use sha2::{Digest, Sha256};
use tokio::sync::oneshot;

use crate::licence::Gate;
use crate::storage::{Db, GraphEligibility};
use embedder::Embedder;
use index::{Embedded, Index, Indexed, Nearest, SemanticEdge, quantize};

pub(crate) const UNAVAILABLE: &str = "E_SEMANTIC_UNAVAILABLE";
const GONE: &str = "E_SEMANTIC_THREAD_GONE";
const QUERY_UNREADABLE: &str = "E_SEMANTIC_QUERY_UNREADABLE";
const FAILED: &str = "E_SEMANTIC_INDEX_FAILED";

/// A passage scoring less than this is not related enough to show.
const MIN_SCORE: f32 = 0.35;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", tag = "state")]
pub(crate) enum Status {
    Starting,
    /// No sentence model on this system.
    Unavailable,
    /// The licence does not cover it: nothing is indexed.
    Locked,
    Indexing {
        done: u64,
        total: u64,
    },
    Ready {
        notes: u64,
    },
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct Pace {
    /// How long saves must stay quiet before indexing runs.
    pub quiet: Duration,
    /// How often an idle thread looks for notes to index.
    pub poll: Duration,
    /// A pass reads every note's version again after this long even with no write of this
    /// process seen, for what another process wrote.
    pub rescan: Duration,
    /// Notes read and embedded between two looks for a search.
    pub batch: usize,
}

impl Default for Pace {
    fn default() -> Self {
        Self {
            quiet: Duration::from_secs(4),
            poll: Duration::from_secs(20),
            rescan: Duration::from_secs(600),
            batch: 8,
        }
    }
}

type Answer = std::result::Result<Vec<Nearest>, &'static str>;
type GraphAnswer = std::result::Result<Vec<SemanticEdge>, &'static str>;
type Activity = Box<dyn Fn(&Db) -> (u64, Option<Duration>) + Send>;

enum Request {
    Search {
        text: String,
        limit: usize,
        reply: oneshot::Sender<Answer>,
    },
    GraphEdges {
        focus: Option<String>,
        min_score: f32,
        top_k: usize,
        limit: usize,
        eligibility: Arc<GraphEligibility>,
        /// Every caller waiting on this request: identical requests queued together are computed
        /// once and each caller gets the result.
        replies: Vec<oneshot::Sender<GraphAnswer>>,
    },
}

fn refuse(request: Request, code: &'static str) {
    match request {
        Request::Search { reply, .. } => {
            let _ = reply.send(Err(code));
        }
        Request::GraphEdges { replies, .. } => broadcast(replies, &Err(code)),
    }
}

/// Whether two graph requests ask for the same edges: the same focus, scoring and eligibility.
fn same_graph(a: &Request, b: &Request) -> bool {
    match (a, b) {
        (
            Request::GraphEdges {
                focus: focus_a,
                min_score: min_a,
                top_k: top_a,
                limit: limit_a,
                eligibility: scope_a,
                ..
            },
            Request::GraphEdges {
                focus: focus_b,
                min_score: min_b,
                top_k: top_b,
                limit: limit_b,
                eligibility: scope_b,
                ..
            },
        ) => {
            focus_a == focus_b
                && min_a.to_bits() == min_b.to_bits()
                && top_a == top_b
                && limit_a == limit_b
                && scope_a.fingerprint == scope_b.fingerprint
                && (Arc::ptr_eq(scope_a, scope_b) || scope_a == scope_b)
        }
        _ => false,
    }
}

/// Sends one computed graph answer to every caller waiting on it.
fn broadcast(replies: Vec<oneshot::Sender<GraphAnswer>>, answer: &GraphAnswer) {
    for reply in replies {
        let _ = reply.send(answer.clone());
    }
}

/// Consume queued searches first. Identical graph requests are merged into one, at the place of
/// the latest, whose result goes to every caller; differing graph requests are each served.
fn next_request(
    pending: &mut VecDeque<Request>,
    inbox: &mpsc::Receiver<Request>,
    wait: Duration,
) -> Result<Request, mpsc::RecvTimeoutError> {
    if pending.is_empty() {
        pending.push_back(inbox.recv_timeout(wait)?);
    }
    if let Ok(next) = inbox.try_recv() {
        pending.push_back(next);
        pending.extend(inbox.try_iter());
        let mut graphs: VecDeque<Request> = VecDeque::new();
        let mut searches = VecDeque::new();
        while let Some(req) = pending.pop_back() {
            if matches!(req, Request::Search { .. }) {
                searches.push_front(req);
                continue;
            }
            match graphs.iter_mut().find(|kept| same_graph(kept, &req)) {
                Some(Request::GraphEdges { replies: kept, .. }) => {
                    if let Request::GraphEdges { replies, .. } = req {
                        kept.extend(replies);
                    }
                }
                _ => graphs.push_front(req),
            }
        }
        pending.append(&mut searches);
        pending.append(&mut graphs);
    }
    Ok(pending.pop_front().expect("at least one request"))
}

pub(crate) struct Semantic {
    eligibility_cache: Arc<Mutex<Option<commands::CachedEligibility>>>,
    requests: mpsc::Sender<Request>,
    status: Arc<Mutex<Status>>,
    licence: Gate,
}

impl Semantic {
    pub(crate) fn start(
        db: Db,
        path: PathBuf,
        make: MakeEmbedder,
        licence: Gate,
        pace: Pace,
    ) -> Self {
        Self::start_with_activity(db, path, make, licence, pace, Box::new(Db::writes))
    }

    fn start_with_activity(
        db: Db,
        path: PathBuf,
        make: MakeEmbedder,
        licence: Gate,
        pace: Pace,
        activity: Activity,
    ) -> Self {
        let (requests, inbox) = mpsc::channel();
        let status = Arc::new(Mutex::new(Status::Starting));
        let worker = Worker {
            db,
            licence: licence.clone(),
            status: Arc::clone(&status),
            pace,
            activity,
        };
        let spawned = std::thread::Builder::new()
            .name("devot-semantic".into())
            .spawn(move || worker.run(path, make, &inbox));
        if spawned.is_err() {
            log::warn!("W_SEMANTIC_THREAD_SPAWN");
            *crate::locks::lock(&status) = Status::Unavailable;
        }
        Self {
            eligibility_cache: Arc::default(),
            requests,
            status,
            licence,
        }
    }

    pub(crate) fn status(&self) -> Status {
        *crate::locks::lock(&self.status)
    }

    pub(crate) fn licence(&self) -> &Gate {
        &self.licence
    }

    /// The notes whose passages read most like `text`, best first.
    pub(crate) async fn nearest(&self, text: String, limit: usize) -> Answer {
        let (reply, answer) = oneshot::channel();
        self.requests
            .send(Request::Search { text, limit, reply })
            .map_err(|_| GONE)?;
        answer.await.map_err(|_| GONE)?
    }

    /// Top semantically similar note pairs in the index, optionally scoped to one `focus` note.
    pub(crate) async fn graph_edges(
        &self,
        focus: Option<String>,
        min_score: f32,
        top_k: usize,
        limit: usize,
        eligibility: Arc<GraphEligibility>,
    ) -> GraphAnswer {
        let (reply, answer) = oneshot::channel();
        self.requests
            .send(Request::GraphEdges {
                focus,
                min_score,
                top_k,
                limit,
                eligibility,
                replies: vec![reply],
            })
            .map_err(|_| GONE)?;
        answer.await.map_err(|_| GONE)?
    }
}

struct Worker {
    db: Db,
    licence: Gate,
    status: Arc<Mutex<Status>>,
    pace: Pace,
    activity: Activity,
}

/// What is left to index, from the last time every note's version was read.
#[derive(Default)]
struct Queue {
    stale: VecDeque<String>,
    total: u64,
    scanned_at: Option<Instant>,
    writes_seen: Option<u64>,
}

impl Worker {
    fn set(&self, status: Status) {
        *crate::locks::lock(&self.status) = status;
    }

    fn bind(&self, index: &mut Index) -> Result<(u64, HashMap<String, Indexed>), &'static str> {
        let generation = self.db.library_generation()?;
        let cookie =
            tauri::async_runtime::block_on(self.db.call_quietly(|store| store.schema_cookie()))
                .map_err(|e| e.code())?;
        if self.db.library_generation()? != generation {
            return Err("E_STORAGE_BUSY");
        }
        index.bind_source(cookie).map_err(|_| FAILED)?;
        Ok((generation, index.known().map_err(|_| FAILED)?))
    }

    fn run(self, path: PathBuf, make: MakeEmbedder, inbox: &mpsc::Receiver<Request>) {
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        crate::native::ios::embedding::lower_thread_priority();
        let Some(mut embedder) = make() else {
            log::info!("I_SEMANTIC_UNAVAILABLE");
            return self.refuse_all(inbox);
        };
        let mut index = match Index::open(&path) {
            Ok(index) => index,
            Err(error) => {
                log::warn!("W_SEMANTIC_INDEX_OPEN {error}");
                return self.refuse_all(inbox);
            }
        };
        if let Err(error) = forget_old_models(&mut index, embedder.as_mut()) {
            log::warn!("W_SEMANTIC_INDEX_MODELS {error}");
        }
        let mut known = HashMap::new();
        let mut bound = None;
        let mut queue = Queue::default();
        let mut pending = VecDeque::new();
        let mut next = Instant::now() + self.pace.quiet;
        loop {
            let wait = if queue.stale.is_empty() {
                next.saturating_duration_since(Instant::now())
            } else {
                Duration::ZERO
            };
            let request = next_request(&mut pending, inbox, wait);
            if matches!(request, Err(mpsc::RecvTimeoutError::Disconnected)) {
                return;
            }
            if bound.is_none() || self.db.library_generation().ok() != bound {
                queue = Queue::default();
                self.set(Status::Starting);
                match self.bind(&mut index) {
                    Ok((generation, entries)) => {
                        if bound.is_some() {
                            next = Instant::now();
                        }
                        bound = Some(generation);
                        known = entries;
                    }
                    Err(code) => {
                        if let Ok(req) = request {
                            refuse(req, code);
                        }
                        self.set(Status::Unavailable);
                        next = Instant::now() + self.pace.poll;
                        continue;
                    }
                }
            }
            match request {
                Ok(Request::Search { text, limit, reply }) => {
                    let answer = answer(embedder.as_mut(), &index, &text, limit);
                    let _ = reply.send(answer);
                    // Searches one after another must not hold indexing off for good.
                    if queue.stale.is_empty() && Instant::now() < next {
                        continue;
                    }
                }
                Ok(Request::GraphEdges {
                    focus,
                    min_score,
                    top_k,
                    limit,
                    eligibility,
                    replies,
                }) => {
                    let answer = index
                        .graph_edges(focus.as_deref(), min_score, top_k, limit, &eligibility)
                        .map_err(|_| FAILED);
                    broadcast(replies, &answer);
                    if queue.stale.is_empty() && Instant::now() < next {
                        continue;
                    }
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => return,
            }
            let (writes, since) = (self.activity)(&self.db);
            if let Some(since) = since.filter(|since| *since < self.pace.quiet) {
                if !queue.stale.is_empty() {
                    queue = Queue::default();
                }
                next = Instant::now() + (self.pace.quiet - since);
                continue;
            }
            if self.licence.require().is_err() {
                queue = Queue::default();
                self.set(Status::Locked);
                next = Instant::now() + self.pace.poll;
                continue;
            }
            let outcome = if queue.stale.is_empty() {
                self.scan(&mut index, &mut known, &mut queue, writes)
            } else {
                self.index_batch(embedder.as_mut(), &mut index, &mut known, &mut queue)
            };
            if let Err(error) = outcome {
                log::warn!("W_SEMANTIC_PASS_FAILED {error}");
                queue = Queue::default();
                self.set(Status::Unavailable);
                next = Instant::now() + self.pace.poll;
                continue;
            }
            if queue.stale.is_empty() {
                next = Instant::now() + self.pace.poll;
                self.set(Status::Ready {
                    notes: known.len() as u64,
                });
            } else {
                self.set(Status::Indexing {
                    done: queue.total - queue.stale.len() as u64,
                    total: queue.total,
                });
            }
        }
    }

    fn refuse_all(&self, inbox: &mpsc::Receiver<Request>) {
        self.set(Status::Unavailable);
        for req in inbox {
            refuse(req, UNAVAILABLE);
        }
    }

    /// Reads every live note's version, drops what the index holds for notes no longer live and
    /// queues the notes whose version moved since they were indexed.
    fn scan(
        &self,
        index: &mut Index,
        known: &mut HashMap<String, Indexed>,
        queue: &mut Queue,
        writes: u64,
    ) -> Result<(), String> {
        let fresh = queue
            .scanned_at
            .is_some_and(|at| at.elapsed() < self.pace.rescan);
        if fresh && queue.writes_seen == Some(writes) {
            return Ok(());
        }
        let (live, images) = tauri::async_runtime::block_on(
            self.db
                .call(|store| Ok((store.live_body_versions()?, store.image_text_versions()?))),
        )
        .map_err(|e| e.to_string())?;
        let images: HashMap<String, i64> = images.into_iter().collect();
        let live_ids: std::collections::HashSet<&str> =
            live.iter().map(|(id, _)| id.as_str()).collect();
        let gone: Vec<String> = known
            .keys()
            .filter(|id| !live_ids.contains(id.as_str()))
            .cloned()
            .collect();
        if !gone.is_empty() {
            index.remove(&gone).map_err(|e| e.to_string())?;
            for id in &gone {
                known.remove(id);
            }
        }
        queue.stale = live
            .into_iter()
            .filter(|(id, body)| {
                known.get(id).is_none_or(|k| {
                    k.body_version != *body
                        || k.image_version != images.get(id).copied().unwrap_or(0)
                })
            })
            .map(|(id, _)| id)
            .collect();
        queue.total = queue.stale.len() as u64;
        queue.scanned_at = Some(Instant::now());
        queue.writes_seen = Some(writes);
        Ok(())
    }

    fn index_batch(
        &self,
        embedder: &mut dyn Embedder,
        index: &mut Index,
        known: &mut HashMap<String, Indexed>,
        queue: &mut Queue,
    ) -> Result<(), String> {
        let take = self.pace.batch.min(queue.stale.len());
        let ids: Vec<String> = queue.stale.drain(..take).collect();
        let (bodies, images) = tauri::async_runtime::block_on(
            self.db
                .call(move |store| Ok((store.live_bodies(&ids)?, store.image_texts(&ids)?))),
        )
        .map_err(|e| e.to_string())?;
        let mut images: HashMap<String, (String, i64)> = images
            .into_iter()
            .map(|(id, text, version)| (id, (text, version)))
            .collect();
        for (mut body, body_version) in bodies {
            let (image_text, image_version) = images.remove(&body.id).unwrap_or_default();
            let mut digest = Sha256::new()
                .chain_update(body.title.as_bytes())
                .chain_update([0])
                .chain_update(body.body_md.as_bytes());
            if !image_text.is_empty() {
                digest.update([0]);
                digest.update(image_text.as_bytes());
                body.body_md.push_str("\n\n");
                body.body_md.push_str(&image_text);
            }
            let digest: [u8; 32] = digest.finalize().into();
            let indexed = Indexed {
                body_version,
                image_version,
                digest,
            };
            if known.get(&body.id).is_some_and(|k| k.digest == digest) {
                index
                    .touch(&body.id, body_version, image_version)
                    .map_err(|e| e.to_string())?;
            } else {
                let embedded = embed_note(embedder, &body.title, &body.body_md);
                index
                    .put(&body.id, &indexed, &embedded)
                    .map_err(|e| e.to_string())?;
            }
            known.insert(body.id, indexed);
        }
        Ok(())
    }
}

fn forget_old_models(index: &mut Index, embedder: &mut dyn Embedder) -> rusqlite::Result<()> {
    for tag in index.tags()? {
        if !embedder.current(&tag) {
            index.forget_tag(&tag)?;
        }
    }
    Ok(())
}

fn embed_note(embedder: &mut dyn Embedder, title: &str, markdown: &str) -> Vec<Embedded> {
    chunks::passages(title, markdown)
        .into_iter()
        .filter_map(|passage| {
            let tag = embedder.tag_for(&passage.embedded)?;
            let vector = quantize(&embedder.vector(&tag, &passage.embedded)?)?;
            Some(Embedded {
                tag,
                excerpt: chunks::excerpt(&passage.text),
                vector,
            })
        })
        .collect()
}

/// The query is read with the model of its own language when the index holds passages of it,
/// else with every model the index holds, and the scores are merged.
fn answer(embedder: &mut dyn Embedder, index: &Index, text: &str, limit: usize) -> Answer {
    let tags = index.tags().map_err(|_| FAILED)?;
    let own = embedder.tag_for(text).ok_or(UNAVAILABLE)?;
    let asked: Vec<String> = if tags.contains(&own) || tags.is_empty() {
        vec![own]
    } else {
        tags
    };
    let mut best: HashMap<String, Nearest> = HashMap::new();
    let mut read = false;
    for tag in &asked {
        let Some(query) = embedder.vector(tag, text).and_then(|v| quantize(&v)) else {
            continue;
        };
        read = true;
        for found in index
            .nearest(tag, &query, MIN_SCORE, limit)
            .map_err(|_| FAILED)?
        {
            match best.get(&found.note_id) {
                Some(kept) if kept.score >= found.score => {}
                _ => {
                    best.insert(found.note_id.clone(), found);
                }
            }
        }
    }
    if !read {
        return Err(QUERY_UNREADABLE);
    }
    let mut ranked: Vec<Nearest> = best.into_values().collect();
    ranked.sort_by(|a, b| {
        b.score
            .total_cmp(&a.score)
            .then_with(|| a.note_id.cmp(&b.note_id))
    });
    ranked.truncate(limit);
    Ok(ranked)
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod graph_queue_tests {
    use super::*;
    use std::collections::HashSet;

    fn send_graph(
        tx: &mpsc::Sender<Request>,
        focus: Option<&str>,
        min_score: f32,
        eligibility: &Arc<GraphEligibility>,
    ) -> oneshot::Receiver<GraphAnswer> {
        let (reply, answer) = oneshot::channel();
        tx.send(Request::GraphEdges {
            focus: focus.map(str::to_owned),
            min_score,
            top_k: 5,
            limit: 10,
            eligibility: Arc::clone(eligibility),
            replies: vec![reply],
        })
        .unwrap();
        answer
    }

    fn send_search(tx: &mpsc::Sender<Request>) {
        let (reply, _answer) = oneshot::channel();
        tx.send(Request::Search {
            text: "find".into(),
            limit: 10,
            reply,
        })
        .unwrap();
    }

    #[test]
    fn graph_requests_yield_to_search_and_merge_only_identical_requests() {
        let (tx, rx) = mpsc::channel();
        let empty = Arc::new(GraphEligibility::new(HashSet::new(), HashSet::new()));
        // An equal eligibility in another allocation still merges.
        let same = Arc::new(GraphEligibility::new(HashSet::new(), HashSet::new()));
        let _first = send_graph(&tx, None, 0.5, &empty);
        let _local = send_graph(&tx, Some("a"), 0.5, &empty);
        let _other_score = send_graph(&tx, None, 0.6, &empty);
        let _latest = send_graph(&tx, None, 0.5, &same);
        send_search(&tx);
        let mut pending = VecDeque::new();
        let mut next = || next_request(&mut pending, &rx, Duration::ZERO).unwrap();
        assert!(matches!(next(), Request::Search { .. }));
        assert!(matches!(next(), Request::GraphEdges { focus: Some(id), .. } if id == "a"));
        assert!(matches!(
            next(),
            Request::GraphEdges { focus: None, min_score, replies, .. }
                if min_score == 0.6 && replies.len() == 1
        ));
        assert!(matches!(
            next(),
            Request::GraphEdges { focus: None, min_score, replies, .. }
                if min_score == 0.5 && replies.len() == 2
        ));
    }

    #[test]
    fn identical_focus_requests_queued_together_both_receive_the_computed_edges() {
        let mut index = Index::open(std::path::Path::new(":memory:")).unwrap();
        for (id, vector) in [("a", [1.0, 0.0]), ("b", [0.95, 0.31])] {
            let passage = Embedded {
                tag: "en".into(),
                excerpt: id.into(),
                vector: quantize(&vector).unwrap(),
            };
            let indexed = Indexed {
                body_version: 1,
                image_version: 0,
                digest: [1; 32],
            };
            index.put(id, &indexed, &[passage]).unwrap();
        }
        let scope = Arc::new(GraphEligibility::new(
            ["a", "b"].map(String::from).into(),
            HashSet::new(),
        ));
        let (tx, rx) = mpsc::channel();
        // The main window and a detached Inspector ask for the same focus before the worker drains.
        let mut main = send_graph(&tx, Some("a"), 0.5, &scope);
        let mut inspector = send_graph(&tx, Some("a"), 0.5, &Arc::clone(&scope));
        send_search(&tx);

        let mut pending = VecDeque::new();
        assert!(matches!(
            next_request(&mut pending, &rx, Duration::ZERO).unwrap(),
            Request::Search { .. }
        ));
        let Request::GraphEdges {
            focus,
            min_score,
            top_k,
            limit,
            eligibility,
            replies,
        } = next_request(&mut pending, &rx, Duration::ZERO).unwrap()
        else {
            panic!("expected the merged graph request");
        };
        assert_eq!(replies.len(), 2);
        assert!(pending.is_empty());
        let answer = index
            .graph_edges(focus.as_deref(), min_score, top_k, limit, &eligibility)
            .map_err(|_| FAILED);
        broadcast(replies, &answer);

        let edges = main.try_recv().unwrap().unwrap();
        assert_eq!(edges.len(), 1);
        assert_eq!((&*edges[0].source, &*edges[0].target), ("a", "b"));
        assert_eq!(inspector.try_recv().unwrap(), Ok(edges));
    }
}
