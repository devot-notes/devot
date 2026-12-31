use devot_memory_kernel::{Audience, Kernel};
use tempfile::tempdir;

const KEY: [u8; 32] = [41; 32]; // Synthetic test key only.
const LOCAL: Audience = Audience {
    scope: "lab",
    agent: "reader",
    purpose: "preview",
};
const MARKER: &str = "synthetic-canary-63a997";

#[test]
fn lock_reopen_and_wrong_key() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("fixture.db");
    {
        let owner = Kernel::open(&path, &KEY).unwrap();
        assert!(Kernel::open(&path, &KEY).is_err());
        owner.put("lab", "a", 0, Some(MARKER)).unwrap();
        owner.claim("lab", "first", MARKER, &[("a", 1)]).unwrap();
        owner.grant(LOCAL, "first", "approval-1").unwrap();
    }
    for entry in std::fs::read_dir(dir.path()).unwrap() {
        let bytes = std::fs::read(entry.unwrap().path()).unwrap();
        assert!(!bytes.windows(MARKER.len()).any(|w| w == MARKER.as_bytes()));
    }
    assert!(Kernel::open(&path, &[42; 32]).is_err());
    let owner = Kernel::open(&path, &KEY).unwrap();
    let port = owner.bind(LOCAL).unwrap();
    let hits = port.search(1, "canary").unwrap();
    assert_eq!(hits[0].text, MARKER);
    assert_eq!(hits[0].supports, vec![("a".to_owned(), 1)]);
    owner.revoke("approval-1").unwrap();
    owner.revoke("approval-1").unwrap();
    assert!(owner.grant(LOCAL, "first", "approval-1").is_err());
    owner.grant(LOCAL, "first", "approval-2").unwrap();
    assert!(port.search(1, "canary").unwrap().is_empty());
    assert_eq!(
        owner
            .bind(LOCAL)
            .unwrap()
            .search(1, "canary")
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn version_scope_and_purpose_before_ranking() {
    let dir = tempdir().unwrap();
    let owner = Kernel::open(&dir.path().join("fixture.db"), &KEY).unwrap();
    owner.put("lab", "a", 0, Some("orbit")).unwrap();
    owner.put("other", "b", 0, Some("orbit orbit")).unwrap();
    assert!(owner.claim("lab", "bad", "orbit", &[("b", 1)]).is_err());
    owner.claim("lab", "ok", "orbit", &[("a", 1)]).unwrap();
    owner
        .claim("other", "hidden", "orbit orbit", &[("b", 1)])
        .unwrap();
    let other = Audience {
        scope: "other",
        ..LOCAL
    };
    owner.grant(other, "hidden", "external").unwrap();
    assert!(
        owner
            .bind(LOCAL)
            .unwrap()
            .search(1, "orbit")
            .unwrap()
            .is_empty()
    );
    owner.grant(LOCAL, "ok", "approved").unwrap();
    owner.grant(LOCAL, "ok", "approved").unwrap();
    assert!(owner.grant(other, "hidden", "approved").is_err());
    for wrong in [
        Audience {
            agent: "other",
            ..LOCAL
        },
        Audience {
            purpose: "export",
            ..LOCAL
        },
    ] {
        assert!(
            owner
                .bind(wrong)
                .unwrap()
                .search(1, "orbit")
                .unwrap()
                .is_empty()
        );
    }
    let port = owner.bind(LOCAL).unwrap();
    assert!(port.search(2, "orbit").is_err());
    let hits = port.search(1, "orbit").unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].claim, "ok");
}

#[test]
fn revisions_and_all_of_withdrawal_survive_reopen() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("fixture.db");
    let owner = Kernel::open(&path, &KEY).unwrap();
    for id in ["a", "b"] {
        owner.put("lab", id, 0, Some("old")).unwrap();
    }
    owner.put("lab", "a", 0, Some("old")).unwrap();
    assert!(owner.put("lab", "a", 0, Some("conflict")).is_err());
    assert!(
        owner
            .claim("lab", "pair", "old", &[("a", 1), ("b", 2)])
            .is_err()
    );
    owner
        .claim("lab", "pair", "old", &[("a", 1), ("b", 1)])
        .unwrap();
    owner.grant(LOCAL, "pair", "ticket").unwrap();
    let port = owner.bind(LOCAL).unwrap();
    assert_eq!(port.search(1, "old").unwrap().len(), 1);
    owner.put("lab", "b", 1, Some("new")).unwrap();
    assert!(port.search(1, "old").unwrap().is_empty());
    assert!(owner.claim("lab", "stale", "old", &[("b", 1)]).is_err());
    assert!(owner.grant(LOCAL, "pair", "retry").is_err());
    owner
        .claim("lab", "updated", "new", &[("a", 1), ("b", 2)])
        .unwrap();
    owner.grant(LOCAL, "updated", "second").unwrap();
    assert_eq!(
        owner.bind(LOCAL).unwrap().search(1, "new").unwrap().len(),
        1
    );
    owner.put("lab", "a", 1, None).unwrap();
    drop(owner);
    let again = Kernel::open(&path, &KEY).unwrap();
    assert!(
        again
            .bind(LOCAL)
            .unwrap()
            .search(1, "new")
            .unwrap()
            .is_empty()
    );
    assert!(again.put("lab", "a", 2, Some("resurrect")).is_err());
}

#[test]
fn withdrawal_does_not_revoke_independent_claims() {
    let dir = tempdir().unwrap();
    let owner = Kernel::open(&dir.path().join("fixture.db"), &KEY).unwrap();
    owner.put("lab", "a", 0, Some("sky sky")).unwrap();
    for id in ["one", "two"] {
        owner.claim("lab", id, "sky", &[("a", 1)]).unwrap();
        owner.grant(LOCAL, id, id).unwrap();
    }
    let port = owner.bind(LOCAL).unwrap();
    assert_eq!(port.search(1, "sky").unwrap().len(), 2);
    owner.withdraw("lab", "one").unwrap();
    owner.withdraw("lab", "one").unwrap();
    assert!(owner.grant(LOCAL, "one", "replacement").is_err());
    let hits = port.search(1, "sky").unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].claim, "two");
}

#[test]
fn writer_lock_crosses_processes() {
    const FILE: &str = "DEVOT_KERNEL_SYNTHETIC_LOCK_TEST";
    if let Some(path) = std::env::var_os(FILE) {
        assert!(Kernel::open(std::path::Path::new(&path), &KEY).is_err());
        return;
    }
    let dir = tempdir().unwrap();
    let path = dir.path().join("fixture.db");
    let owner = Kernel::open(&path, &KEY).unwrap();
    let status = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "writer_lock_crosses_processes"])
        .env(FILE, &path)
        .status()
        .unwrap();
    assert!(status.success());
    drop(owner);
    assert!(Kernel::open(&path, &KEY).is_ok());
}
