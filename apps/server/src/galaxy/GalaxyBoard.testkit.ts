import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as GalaxyTicketService from "./GalaxyTicketService.ts";

export const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem,
    path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "ge-test-" });
  yield* fs.makeDirectory(path.join(root, "todo"));
  const filename = path.join(root, "todo", "todo.db");
  const sql = Context.get(
    yield* Layer.build(NodeSqliteClient.layer({ filename })),
    SqlClient.SqlClient,
  );
  yield* sql`PRAGMA journal_mode=WAL`;
  yield* sql`CREATE TABLE tickets(id TEXT PRIMARY KEY,game TEXT,grp TEXT,title TEXT,body TEXT,done_when TEXT,depends TEXT DEFAULT '[]',state TEXT DEFAULT 'open',owner TEXT DEFAULT '',question TEXT DEFAULT '',sha TEXT DEFAULT '',clip TEXT DEFAULT '',note TEXT DEFAULT '',archived INTEGER DEFAULT 0,release_id INTEGER,created TEXT,updated TEXT,priority INTEGER,priority_by TEXT)`;
  yield* sql`CREATE TABLE groups(id TEXT PRIMARY KEY,game TEXT,name TEXT,body TEXT,depends TEXT,priority INTEGER,priority_by TEXT)`;
  yield* sql`CREATE TABLE events(id INTEGER PRIMARY KEY,ticket TEXT,at TEXT,who TEXT,action TEXT,text TEXT)`;
  yield* sql`CREATE TABLE claims(ticket TEXT PRIMARY KEY,owner TEXT,thread TEXT,slot TEXT,machine TEXT,at REAL)`;
  yield* sql`CREATE TABLE sprints(id INTEGER PRIMARY KEY,name TEXT,state TEXT,created TEXT)`;
  yield* sql`CREATE TABLE sprint_items(item TEXT PRIMARY KEY,sprint INTEGER,pos REAL)`;
  const service = yield* GalaxyTicketService.make(root);
  yield* service.create({ id: "GE-A", game: "ge", title: "A", priority: 1 });
  yield* service.create({ id: "GE-B", game: "ge", title: "B" });
  return { service, sql, root };
});
