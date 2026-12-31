CREATE TABLE sources(
 scope TEXT NOT NULL, name TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0),
 body TEXT, PRIMARY KEY(scope,name,revision)
) STRICT;
CREATE TABLE claims(
 scope TEXT NOT NULL, id TEXT NOT NULL, text TEXT NOT NULL,
 active INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(scope,id)
) STRICT;
CREATE TABLE supports(
 scope TEXT NOT NULL, claim TEXT NOT NULL, source TEXT NOT NULL, revision INTEGER NOT NULL,
 PRIMARY KEY(scope,claim,source),
 FOREIGN KEY(scope,claim) REFERENCES claims(scope,id),
 FOREIGN KEY(scope,source,revision) REFERENCES sources(scope,name,revision)
) STRICT;
CREATE TABLE grants(
 seq INTEGER PRIMARY KEY AUTOINCREMENT, approval TEXT UNIQUE NOT NULL,
 scope TEXT NOT NULL, agent TEXT NOT NULL, purpose TEXT NOT NULL, claim TEXT NOT NULL,
 active INTEGER NOT NULL DEFAULT 1,
 FOREIGN KEY(scope,claim) REFERENCES claims(scope,id)
) STRICT;

-- A null body is a terminal tombstone. Every support is required.
CREATE VIEW heads AS
 SELECT scope,name,max(revision) AS revision FROM sources GROUP BY scope,name;
CREATE VIEW eligible AS
 SELECT c.* FROM claims c WHERE c.active=1
 AND EXISTS(SELECT 1 FROM supports s WHERE s.scope=c.scope AND s.claim=c.id)
 AND NOT EXISTS(
   SELECT 1 FROM supports s WHERE s.scope=c.scope AND s.claim=c.id
   AND NOT EXISTS(
     SELECT 1 FROM heads h JOIN sources r USING(scope,name,revision)
     WHERE h.scope=s.scope AND h.name=s.source AND h.revision=s.revision AND r.body IS NOT NULL
   )
 );

CREATE TRIGGER invalidate AFTER INSERT ON sources BEGIN
 UPDATE claims SET active=0 WHERE scope=NEW.scope AND id IN (
   SELECT claim FROM supports WHERE scope=NEW.scope AND source=NEW.name AND revision<NEW.revision
 );
END;

CREATE TRIGGER cancel AFTER UPDATE OF active ON claims WHEN NEW.active=0 BEGIN
 UPDATE grants SET active=0 WHERE scope=NEW.scope AND claim=NEW.id;
END;
PRAGMA application_id=1146506033;
PRAGMA user_version=1;
