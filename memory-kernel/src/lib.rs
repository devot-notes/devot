//! Synthetic vault only. The owner is a trusted host, never a renderer or plugin.
#![forbid(unsafe_code)]
use rusqlite::{Connection, OpenFlags, OptionalExtension, params};
use std::{fmt::Write, path::Path, time::Duration};
use zeroize::Zeroizing;

#[derive(Debug, PartialEq)]
pub enum Error {
    Storage,
    Rejected,
}

impl From<rusqlite::Error> for Error {
    fn from(_: rusqlite::Error) -> Self {
        Self::Storage
    }
}

type Result<T> = std::result::Result<T, Error>;

fn require(ok: bool) -> Result<()> {
    if ok { Ok(()) } else { Err(Error::Rejected) }
}

#[derive(Clone, Copy)]
pub struct Audience<'a> {
    pub scope: &'a str,
    pub agent: &'a str,
    pub purpose: &'a str,
}

/// Keep this handle inside the trusted host. A consumer gets only a Reader.
pub struct Kernel(Connection);

pub struct Reader<'a> {
    owner: &'a Kernel,
    audience: Audience<'a>,
    watermark: i64,
}

pub struct Hit {
    pub claim: String,
    pub text: String,
    pub supports: Vec<(String, i64)>,
}

impl Kernel {
    /// Owner supplies a private local path and 32 high-entropy bytes. Never log PRAGMAs.
    pub fn open(path: &Path, key: &[u8; 32]) -> Result<Self> {
        require(path.is_absolute())?;
        let db = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_WRITE
                | OpenFlags::SQLITE_OPEN_CREATE
                | OpenFlags::SQLITE_OPEN_NOFOLLOW,
        )?;
        db.busy_timeout(Duration::ZERO)?;
        let mut raw = Zeroizing::new(String::with_capacity(67));
        raw.push_str("x'");
        for byte in key {
            write!(raw, "{byte:02x}").expect("string write");
        }
        raw.push('\'');
        db.pragma_update(None, "key", raw.as_str())?;
        drop(raw);
        let cipher: String = db.query_one("PRAGMA cipher_version", [], |r| r.get(0))?;
        require(cipher.starts_with("4."))?;
        db.execute_batch(
            "PRAGMA temp_store=MEMORY;
            PRAGMA foreign_keys=ON;
            PRAGMA trusted_schema=OFF;
            PRAGMA locking_mode=EXCLUSIVE;",
        )?;
        // Reject other files and WAL mode before any schema writes. The first exclusive
        // transaction holds SQLite's file lock through connection close in DELETE mode.
        let mode: String = db.query_one("PRAGMA journal_mode", [], |r| r.get(0))?;
        require(mode == "delete")?;
        db.execute_batch("PRAGMA synchronous=FULL; BEGIN EXCLUSIVE;")?;
        let app: i64 = db.query_one("PRAGMA application_id", [], |r| r.get(0))?;
        let version: i64 = db.query_one("PRAGMA user_version", [], |r| r.get(0))?;
        match (app, version) {
            (0, 0) if !db.prepare("SELECT 1 FROM sqlite_schema")?.exists([])? => {
                db.execute_batch(include_str!("schema.sql"))?
            }
            (1146506033, 1) => {}
            _ => return Err(Error::Rejected),
        }
        db.execute_batch("COMMIT")?;
        Ok(Self(db))
    }

    /// Expected zero creates. A byte-identical retry at the immediate successor is a no-op.
    pub fn put(&self, scope: &str, name: &str, expected: i64, body: Option<&str>) -> Result<()> {
        require(!scope.is_empty() && !name.is_empty() && expected >= 0)?;
        let next = expected.checked_add(1).ok_or(Error::Rejected)?;
        let tx = self.0.unchecked_transaction()?;
        let current = tx
            .query_row(
                "SELECT revision, body IS NOT NULL, body IS ?1
             FROM sources WHERE scope=?2 AND name=?3 ORDER BY revision DESC LIMIT 1",
                params![body, scope, name],
                |row| {
                    Ok((
                        row.get::<_, i64>(0)?,
                        row.get::<_, bool>(1)?,
                        row.get::<_, bool>(2)?,
                    ))
                },
            )
            .optional()?;
        match current {
            Some((rev, _, same)) if rev == next => return require(same),
            Some((rev, live, _)) => require(rev == expected && live)?,
            None => require(expected == 0 && body.is_some())?,
        }
        tx.execute(
            "INSERT INTO sources VALUES (?,?,?,?)",
            params![scope, name, next, body],
        )?;
        tx.commit()?;
        Ok(())
    }

    /// Immutable source-derived claim. Correction requires a new claim and fresh approval.
    pub fn claim(&self, scope: &str, id: &str, text: &str, supports: &[(&str, i64)]) -> Result<()> {
        require(!supports.is_empty() && !id.is_empty() && !text.is_empty())?;
        let tx = self.0.unchecked_transaction()?;
        tx.execute(
            "INSERT INTO claims(scope,id,text) VALUES(?,?,?)",
            [scope, id, text],
        )?;
        for &(name, revision) in supports {
            require(
                tx.execute(
                    "INSERT INTO supports SELECT scope,?,name,revision
                 FROM heads JOIN sources USING(scope,name,revision)
                 WHERE scope=? AND name=? AND revision=? AND body IS NOT NULL",
                    params![id, scope, name, revision],
                )? == 1,
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    /// Terminal withdrawal. The database cancels all grants in the same statement.
    pub fn withdraw(&self, scope: &str, claim: &str) -> Result<()> {
        require(
            self.0.execute(
                "UPDATE claims SET active=0 WHERE scope=? AND id=?",
                [scope, claim],
            )? == 1,
        )
    }

    /// Approval identifiers are unique owner-issued operation IDs, never bearer credentials.
    pub fn grant(&self, a: Audience<'_>, claim: &str, approval: &str) -> Result<()> {
        require(!a.agent.is_empty() && !a.purpose.is_empty() && !approval.is_empty())?;
        let tx = self.0.unchecked_transaction()?;
        tx.execute(
            "INSERT INTO grants(approval,scope,agent,purpose,claim)
 SELECT ?,scope,?,?,id FROM eligible WHERE scope=? AND id=? ON CONFLICT(approval) DO NOTHING",
            [approval, a.agent, a.purpose, a.scope, claim],
        )?;
        require(
            tx.prepare(
                "SELECT 1 FROM grants WHERE approval=? AND scope=?
             AND agent=? AND purpose=? AND claim=? AND active=1",
            )?
            .exists([approval, a.scope, a.agent, a.purpose, claim])?,
        )?;
        tx.commit()?;
        Ok(())
    }
    pub fn revoke(&self, approval: &str) -> Result<()> {
        require(
            self.0
                .execute("UPDATE grants SET active=0 WHERE approval=?", [approval])?
                == 1,
        )
    }
    /// Bind after authenticating the consumer. Old connections cannot inherit later approvals.
    pub fn bind<'a>(&'a self, audience: Audience<'a>) -> Result<Reader<'a>> {
        let watermark = self
            .0
            .query_one("SELECT coalesce(max(seq),0) FROM grants", [], |r| r.get(0))?;
        Ok(Reader {
            owner: self,
            audience,
            watermark,
        })
    }
}

impl Reader<'_> {
    /// Rank only materialized authorized candidates. No external scoring callbacks.
    pub fn search(&self, version: u32, query: &str) -> Result<Vec<Hit>> {
        require(version == 1 && !query.is_empty())?;
        let a = self.audience;
        let db = &self.owner.0;
        let mut stmt = db.prepare(
            "SELECT id,text FROM eligible e WHERE scope=? AND EXISTS(
            SELECT 1 FROM grants g WHERE g.scope=e.scope AND g.claim=e.id
            AND g.agent=? AND g.purpose=? AND g.active=1 AND g.seq<=?) ORDER BY id",
        )?;
        let rows = stmt.query_map(params![a.scope, a.agent, a.purpose, self.watermark], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?;
        let mut hits = Vec::new();
        for row in rows {
            let (claim, text) = row?;
            let score = text.matches(query).count();
            if score == 0 {
                continue;
            }
            let mut proof = db.prepare(
                "SELECT source,revision FROM supports WHERE scope=? AND claim=? ORDER BY source",
            )?;
            let supports = proof
                .query_map([a.scope, &claim], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            hits.push((
                std::cmp::Reverse(score),
                Hit {
                    claim,
                    text,
                    supports,
                },
            ));
        }
        hits.sort_by_key(|pair| pair.0);
        Ok(hits.into_iter().map(|(_, hit)| hit).collect())
    }
}
