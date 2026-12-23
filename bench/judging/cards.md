# Cards

Each card compares two versions of the same code. A is the code today. B is A with the change shown (lines starting with - are in A only, lines starting with + are in B only). The proposed test passes on A and fails on B.

---

## Card 1

**What this is.** Command-line tool for writing commit messages. This text is printed when a project is set up.

**From A to B**

```diff
--- a/commitizen/commands/init.py
+++ b/commitizen/commands/init.py
@@ -82,26 +82,26 @@ class Init:
 
     def __init__(self, config: BaseConfig, *args: object) -> None:
         self.config: BaseConfig = config
         self.cz = factory.committer_factory(self.config)
 
     def __call__(self) -> None:
         if self.config.path:
             out.line(f"Config file {self.config.path} already exists")
             return
 
         out.info("Welcome to commitizen!\n")
         out.line(
-            "Answer the following questions to configure your project.\n"
-            "For further configuration, visit:\n"
+            "Answer the questions to configure your project.\n"
+            "For further configuration visit:\n"
             "\n"
             "https://commitizen-tools.github.io/commitizen/config/"
             "\n"
         )
 
         # Collect information
         try:
             config_path = self._ask_config_path()  # select
             cz_name = self._ask_name()  # select
             version_provider = self._ask_version_provider()  # select
             tag = self._ask_tag()  # confirm & select
             version_scheme = self._ask_version_scheme()  # select
```

**What happens.** With B, the welcome text is worded slightly differently.

**Proposed test**

```py
import pytest

from commitizen.commands.init import Init
from commitizen.exceptions import InitFailedError


def test_welcome_text(config, capsys, mocker):
    mocker.patch.object(Init, "_ask_config_path", side_effect=KeyboardInterrupt)
    with pytest.raises(InitFailedError):
        Init(config)()
    assert "Answer the following questions to configure your project." in capsys.readouterr().out
```

---

## Card 2

**What this is.** Command-line tool for SQLite. `sqlite-utils install` passes its arguments to pip, to add plugins to the same environment. pip accepts a path with extras for -e, such as `.[test]`.

**From A to B**

```diff
--- a/sqlite_utils/cli.py
+++ b/sqlite_utils/cli.py
@@ -3203,33 +3203,34 @@ def _analyze(db, tables, columns, save, common_limit=10, no_most=False, no_least
         )
         click.echo(details)
 
 
 @cli.command()
 @click.argument("packages", nargs=-1, required=False)
 @click.option(
     "-U", "--upgrade", is_flag=True, help="Upgrade packages to latest version"
 )
 @click.option(
     "-e",
     "--editable",
+    type=click.Path(readable=True, exists=True, dir_okay=True, file_okay=False),
     help="Install a project in editable mode from this path",
 )
 def install(packages, upgrade, editable):
     """Install packages from PyPI into the same environment as sqlite-utils"""
     args = ["pip", "install"]
     if upgrade:
         args += ["--upgrade"]
     if editable:
-        args += ["--editable", editable]
+        args += ["--editable", str(editable)]
     args += list(packages)
     sys.argv = args
     run_module("pip", run_name="__main__")
 
 
 @cli.command()
 @click.argument("packages", nargs=-1, required=True)
 @click.option("-y", "--yes", is_flag=True, help="Don't ask for confirmation")
 def uninstall(packages, yes):
     """Uninstall Python packages from the sqlite-utils environment"""
     sys.argv = ["pip", "uninstall"] + list(packages) + (["-y"] if yes else [])
     run_module("pip", run_name="__main__")
```

**What happens.** With B, `sqlite-utils install -e '.[test]'` stops with "Directory '.[test]' does not exist". `sqlite-utils install -e .` works in both.

**Proposed test**

```py
from click.testing import CliRunner
from sqlite_utils import cli


def test_install_editable_accepts_extras(monkeypatch):
    ran = []
    monkeypatch.setattr(cli, "run_module", lambda name, run_name: ran.append(list(cli.sys.argv)))
    result = CliRunner().invoke(cli.cli, ["install", "-e", ".[test]"])
    assert result.exit_code == 0, result.output
    assert ran == [["pip", "install", "--editable", ".[test]"]]
```

---

## Card 3

**What this is.** Python library and command-line tool for SQLite. enable_fts() builds a full-text search index; with create_triggers=True the index is meant to follow later changes to the table. FTS4 and FTS5 are two versions of SQLite's search, and the caller can choose either.

**From A to B**

```diff
--- a/sqlite_utils/db.py
+++ b/sqlite_utils/db.py
@@ -3859,109 +3859,70 @@ class Table(Queryable):
                 fts_version=fts_version,
                 tokenize=(
                     f"\n    tokenize={self.db.quote(tokenize)}," if tokenize else ""
                 ),
             )
         )
         should_recreate = False
         if replace and self.db[f"{self.name}_fts"].exists():
             # Does the table need to be recreated?
             fts_schema = self.db[f"{self.name}_fts"].schema
             if fts_schema != create_fts_sql:
                 should_recreate = True
-            trigger_suffixes = ["_ai", "_ad", "_au"]
-            if fts_version.upper() == "FTS4":
-                trigger_suffixes.append("_bu")
-            expected_triggers = {self.name + suffix for suffix in trigger_suffixes}
-            known_triggers = {
-                self.name + suffix for suffix in ("_ai", "_ad", "_au", "_bu")
-            }
+            expected_triggers = {self.name + suffix for suffix in ("_ai", "_ad", "_au")}
             existing_triggers = {t.name for t in self.triggers}
             has_triggers = existing_triggers.issuperset(expected_triggers)
-            if (create_triggers and not has_triggers) or (
-                not create_triggers and bool(existing_triggers & known_triggers)
-            ):
+            if has_triggers != create_triggers:
                 should_recreate = True
             if not should_recreate:
                 # Table with correct configuration already exists
                 return self
 
         if should_recreate:
             self.disable_fts()
 
         self.db.executescript(create_fts_sql)
         self.populate_fts(columns)
 
         if create_triggers:
             old_cols = ", ".join(f"old.{quote_identifier(c)}" for c in columns)
             new_cols = ", ".join(f"new.{quote_identifier(c)}" for c in columns)
             columns_quoted = ", ".join(quote_identifier(c) for c in columns)
             table = quote_identifier(self.name)
             table_fts = quote_identifier(self.name + "_fts")
-            if fts_version.upper() == "FTS4":
-                # FTS4 reads old values from the content table while deleting
-                # index entries, so this must run before the content changes.
-                triggers = (
-                    textwrap.dedent("""
-                    CREATE TRIGGER {table_ai} AFTER INSERT ON {table} BEGIN
-                      INSERT INTO {table_fts} (rowid, {columns}) VALUES (new.rowid, {new_cols});
-                    END;
-                    CREATE TRIGGER {table_ad} BEFORE DELETE ON {table} BEGIN
-                      DELETE FROM {table_fts} WHERE rowid = old.rowid;
-                    END;
-                    CREATE TRIGGER {table_bu} BEFORE UPDATE ON {table} BEGIN
-                      DELETE FROM {table_fts} WHERE rowid = old.rowid;
-                    END;
-                    CREATE TRIGGER {table_au} AFTER UPDATE ON {table} BEGIN
-                      INSERT INTO {table_fts} (rowid, {columns}) VALUES (new.rowid, {new_cols});
-                    END;
-                """)
-                    .strip()
-                    .format(
-                        table=table,
-                        table_fts=table_fts,
-                        table_ai=quote_identifier(self.name + "_ai"),
-                        table_ad=quote_identifier(self.name + "_ad"),
-                        table_bu=quote_identifier(self.name + "_bu"),
-                        table_au=quote_identifier(self.name + "_au"),
-                        columns=columns_quoted,
-                        new_cols=new_cols,
-                    )
-                )
-            else:
-                triggers = (
-                    textwrap.dedent("""
-                    CREATE TRIGGER {table_ai} AFTER INSERT ON {table} BEGIN
-                      INSERT INTO {table_fts} (rowid, {columns}) VALUES (new.rowid, {new_cols});
-                    END;
-                    CREATE TRIGGER {table_ad} AFTER DELETE ON {table} BEGIN
-                      INSERT INTO {table_fts} ({table_fts}, rowid, {columns}) VALUES('delete', old.rowid, {old_cols});
-                    END;
-                    CREATE TRIGGER {table_au} AFTER UPDATE ON {table} BEGIN
-                      INSERT INTO {table_fts} ({table_fts}, rowid, {columns}) VALUES('delete', old.rowid, {old_cols});
-                      INSERT INTO {table_fts} (rowid, {columns}) VALUES (new.rowid, {new_cols});
-                    END;
-                """)
-                    .strip()
-                    .format(
-                        table=table,
-                        table_fts=table_fts,
-                        table_ai=quote_identifier(self.name + "_ai"),
-                        table_ad=quote_identifier(self.name + "_ad"),
-                        table_au=quote_identifier(self.name + "_au"),
-                        columns=columns_quoted,
-                        old_cols=old_cols,
-                        new_cols=new_cols,
-                    )
+            triggers = (
+                textwrap.dedent("""
+                CREATE TRIGGER {table_ai} AFTER INSERT ON {table} BEGIN
+                  INSERT INTO {table_fts} (rowid, {columns}) VALUES (new.rowid, {new_cols});
+                END;
+                CREATE TRIGGER {table_ad} AFTER DELETE ON {table} BEGIN
+                  INSERT INTO {table_fts} ({table_fts}, rowid, {columns}) VALUES('delete', old.rowid, {old_cols});
+                END;
+                CREATE TRIGGER {table_au} AFTER UPDATE ON {table} BEGIN
+                  INSERT INTO {table_fts} ({table_fts}, rowid, {columns}) VALUES('delete', old.rowid, {old_cols});
+                  INSERT INTO {table_fts} (rowid, {columns}) VALUES (new.rowid, {new_cols});
+                END;
+            """)
+                .strip()
+                .format(
+                    table=table,
+                    table_fts=table_fts,
+                    table_ai=quote_identifier(self.name + "_ai"),
+                    table_ad=quote_identifier(self.name + "_ad"),
+                    table_au=quote_identifier(self.name + "_au"),
+                    columns=columns_quoted,
+                    old_cols=old_cols,
+                    new_cols=new_cols,
                 )
+            )
             self.db.executescript(triggers)
         return self
 
     def populate_fts(self, columns: Iterable[str]) -> "Table":
         """
         Update the associated SQLite full-text search index with the latest data from the
         table for the specified columns.
 
         :param columns: Columns to populate the data for
         """
         columns_quoted = ", ".join(quote_identifier(c) for c in columns)
         sql = (
@@ -3973,48 +3934,34 @@ class Table(Queryable):
             .format(
                 table=quote_identifier(self.name),
                 table_fts=quote_identifier(self.name + "_fts"),
                 columns=columns_quoted,
             )
         )
         self.db.executescript(sql)
         return self
 
     def disable_fts(self) -> "Table":
         "Remove any full-text search index and related triggers configured for this table."
         fts_table = self.detect_fts()
-        if fts_table is None:
-            return self
-        self.db[fts_table].drop()
+        if fts_table:
+            self.db[fts_table].drop()
         # Now delete the triggers that related to that table
         sql = textwrap.dedent("""
             SELECT name FROM sqlite_master
                 WHERE type = 'trigger'
-                AND (
-                    instr(lower(sql), lower(:insert_quoted)) > 0
-                    OR instr(lower(sql), lower(:insert_bracket)) > 0
-                    OR instr(lower(sql), lower(:delete_quoted)) > 0
-                    OR instr(lower(sql), lower(:delete_bracket)) > 0
-                )
-        """).strip()
-        quoted = quote_identifier(fts_table)
-        bracketed = f"[{fts_table}]"
-        patterns = {
-            "insert_quoted": f" INSERT INTO {quoted}",
-            "insert_bracket": f" INSERT INTO {bracketed}",
-            "delete_quoted": f" DELETE FROM {quoted}",
-            "delete_bracket": f" DELETE FROM {bracketed}",
-        }
+                AND (sql LIKE '% INSERT INTO [{}]%' OR sql LIKE '% INSERT INTO "{}"%')
+        """).strip().format(fts_table, fts_table)
         trigger_names = []
-        for row in self.db.execute(sql, patterns).fetchall():
+        for row in self.db.execute(sql).fetchall():
             trigger_names.append(row[0])
         with self.db.atomic():
             for trigger_name in trigger_names:
                 self.db.execute(
                     f"DROP TRIGGER IF EXISTS {quote_identifier(trigger_name)}"
                 )
         return self
 
     def rebuild_fts(self) -> "Table":
         "Run the ``rebuild`` operation against the associated full-text search index table."
         fts_table = self.detect_fts()
         if fts_table is None:
```

**What happens.** With B and FTS4 with triggers, every update or delete of a row in that table fails with "OperationalError: SQL logic error". FTS5 works in both.

**Proposed test**

```py
import sqlite_utils


def test_fts4_index_follows_updates_and_deletes():
    table = sqlite_utils.Database(memory=True).table("notes")
    table.insert({"id": 1, "text": "alpha"}, pk="id")
    table.enable_fts(["text"], fts_version="FTS4", create_triggers=True)
    table.update(1, {"text": "beta"})
    assert list(table.search("alpha")) == []
    assert [row["id"] for row in table.search("beta")] == [1]
```

---

## Card 4

**What this is.** Budgeting application. Amounts are stored as whole cents. This code handles imported transactions, from the app's own import screen (which converts amounts to whole cents first) and from other people's scripts through the API.

**From A to B**

```diff
--- a/packages/loot-core/src/server/accounts/sync.ts
+++ b/packages/loot-core/src/server/accounts/sync.ts
@@ -1,22 +1,21 @@
 // @ts-strict-ignore
 import * as dateFns from 'date-fns';
 import { v4 as uuidv4 } from 'uuid';
 
 import * as asyncStorage from '#platform/server/asyncStorage';
 import { logger } from '#platform/server/log';
 import { aqlQuery } from '#server/aql';
 import * as db from '#server/db';
 import { TRANSACTION_SORT_INCREMENT } from '#server/db/sort';
-import { TransactionError } from '#server/errors';
 import { runMutator } from '#server/mutators';
 import { post } from '#server/post';
 import { getServer } from '#server/server-config';
 import { batchMessages } from '#server/sync';
 import { batchUpdateTransactions } from '#server/transactions';
 import { runRules } from '#server/transactions/transaction-rules';
 import {
   defaultMappings,
   mappingsFromString,
 } from '#server/util/custom-sync-mapping';
 import * as monthUtils from '#shared/months';
 import { q } from '#shared/query';
@@ -463,40 +462,24 @@ async function normalizeTransactions(
   const normalized = [];
   for (let trans of transactions) {
     // Validate the date because we do some stuff with it. The db
     // layer does better validation, but this will give nicer errors
     if (trans.date == null) {
       throw new Error('`date` is required when adding a transaction');
     }
 
     // Strip off the irregular properties
     const { payee_name: originalPayeeName, subtransactions, ...rest } = trans;
     trans = rest;
 
-    if (trans.amount != null && !Number.isInteger(trans.amount)) {
-      throw new TransactionError(
-        `Amount is invalid, must be an integer: ${trans.amount}`,
-      );
-    }
-
-    if (subtransactions) {
-      for (const sub of subtransactions) {
-        if (sub.amount != null && !Number.isInteger(sub.amount)) {
-          throw new TransactionError(
-            `Subtransaction amount is invalid, must be an integer: ${sub.amount}`,
-          );
-        }
-      }
-    }
-
     let payee_name = originalPayeeName;
     if (payee_name) {
       const trimmed = payee_name.trim();
       if (trimmed === '') {
         payee_name = null;
       } else {
         payee_name = normalizePayeeName(trimmed, payeeNameNormalization);
       }
     }
 
     trans.imported_payee = trans.imported_payee || payee_name;
     if (trans.imported_payee) {
```

**What happens.** With B, an import with an amount such as 41.33 throws "Can't convert to integer: 41.33" from the database layer. In A the import returns a result whose errors list says "Amount is invalid, must be an integer: 41.33". The transaction isn't saved in either.

**Proposed test**

```ts
// @ts-strict-ignore
import * as db from '#server/db';
import { loadMappings } from '#server/db/mappings';
import { loadRules } from '#server/transactions/transaction-rules';

import { app } from './app';

beforeEach(async () => {
  await global.emptyDatabase()();
  await loadMappings();
  await loadRules();
});

test('importing an amount that is not a whole number of cents reports what is wrong', async () => {
  const id = await db.insertAccount({ id: 'one', name: 'Current account' });
  await db.insertPayee({ id: 'transfer-one', name: '', transfer_acct: id });

  const result = await app.handlers['transactions-import']({
    accountId: id,
    transactions: [
      { account: id, date: '2020-01-02', payee_name: 'Bakery', amount: 41.33 },
    ],
    isPreview: false,
  });

  expect(result.errors).toHaveLength(1);
  expect(result.added).toEqual([]);
});
```

---

## Card 5

**What this is.** Command-line tool that creates a project from a template by asking questions one by one. Each question is prefixed with a counter such as [1/5]. Templates can also contain private variables (names starting with _) that are never asked.

**From A to B**

```diff
--- a/cookiecutter/prompt.py
+++ b/cookiecutter/prompt.py
@@ -288,28 +288,26 @@ def prompt_for_config(
 
     :param dict context: Source for field names and sample values.
     :param no_input: Do not prompt for user input and use only values from context.
     """
     cookiecutter_dict = OrderedDict([])
     env = create_env_with_context(context)
     prompts = context['cookiecutter'].pop('__prompts__', {})
 
     # First pass: Handle simple and raw variables, plus choices.
     # These must be done first because the dictionaries keys and
     # values might refer to them.
     count = 0
-    all_prompts = context['cookiecutter'].items()
-    visible_prompts = [k for k, _ in all_prompts if not k.startswith("_")]
-    size = len(visible_prompts)
-    for key, raw in all_prompts:
+    size = len(context['cookiecutter'].items())
+    for key, raw in context['cookiecutter'].items():
         if key.startswith('_') and not key.startswith('__'):
             cookiecutter_dict[key] = raw
             continue
         if key.startswith('__'):
             cookiecutter_dict[key] = render_variable(env, raw, cookiecutter_dict)
             continue
 
         if not isinstance(raw, dict):
             count += 1
             prefix = f"  [dim][{count}/{size}][/] "
 
         try:
```

**What happens.** With B, private variables are included in the total. A template with 2 questions and 1 private variable shows [1/3], [2/3] and then finishes. The project created is the same either way.

**Proposed test**

```py
from cookiecutter import prompt


def test_prompt_counter_ignores_private_variables(monkeypatch):
    seen = []

    def answer(key, default, prompts=None, prefix=""):
        seen.append(prefix)
        return default

    monkeypatch.setattr(prompt, "read_user_variable", answer)
    prompt.prompt_for_config({"cookiecutter": {"name": "a", "_private": "x", "kind": "b"}})
    assert ["1/2" in seen[0], "2/2" in seen[1]] == [True, True], seen
```

---

## Card 6

**What this is.** Web analytics application. This button downloads the rows of the table beside it as a CSV file.

**From A to B**

```diff
--- a/src/components/input/DownloadButton.tsx
+++ b/src/components/input/DownloadButton.tsx
@@ -10,25 +10,25 @@ export function DownloadButton({
   filename?: string;
   data?: any;
   onClick?: () => void;
 }) {
   const { t, labels } = useMessages();
 
   const handleClick = async () => {
     downloadCsv(`${filename}.csv`, Papa.unparse(data));
   };
 
   return (
     <TooltipTrigger delay={0}>
-      <Button variant="quiet" onClick={handleClick} isDisabled={!data || data.length === 0}>
+      <Button variant="quiet" onClick={handleClick} isDisabled={!data}>
         <Icon>
           <Download />
         </Icon>
       </Button>
       <Tooltip>
         <Text size="sm">{t(labels.download)}</Text>
       </Tooltip>
     </TooltipTrigger>
   );
 }
 
 function downloadCsv(filename: string, data: any) {
```

**What happens.** With B, the button can be clicked when the table has no rows, and downloads an empty CSV file. In A it is disabled. With rows, both work the same.

**Proposed test**

```tsx
import { expect, test } from 'vitest';
import { render, screen } from '@/test/render';
import { DownloadButton } from './DownloadButton';

test('there is nothing to download when there are no rows', async () => {
  render(<DownloadButton data={[]} />);
  expect(await screen.findByRole('button')).toBeDisabled();
});

test('rows can be downloaded', async () => {
  render(<DownloadButton data={[{ a: 1 }]} />);
  expect(await screen.findByRole('button')).toBeEnabled();
});
```

---

## Card 7

**What this is.** Python HTTP client library. verify can be True, False, or the path of a file of certificate authorities to trust, which is common inside companies. HTTPAdapter has no attribute called verify.

**From A to B**

```diff
--- a/src/requests/adapters.py
+++ b/src/requests/adapters.py
@@ -314,25 +314,25 @@ class HTTPAdapter(BaseAdapter):
         :param conn: The urllib3 connection object associated with the cert.
         :param url: The requested URL.
         :param verify: Either a boolean, in which case it controls whether we verify
             the server's TLS certificate, or a string, in which case it must be a path
             to a CA bundle to use
         :param cert: The SSL certificate to verify.
         """
         if url.lower().startswith("https") and verify:
             cert_loc = None
 
             # Allow self-specified cert location.
             if verify is not True:
-                cert_loc = verify
+                cert_loc = self.verify
 
             if not cert_loc:
                 cert_loc = DEFAULT_CA_BUNDLE_PATH
 
             if not cert_loc or not os.path.exists(cert_loc):
                 raise OSError(
                     f"Could not find a suitable TLS CA certificate bundle, "
                     f"invalid path: {cert_loc}"
                 )
 
             conn.cert_reqs = "CERT_REQUIRED"
```

**What happens.** With B, every HTTPS request made with verify set to a path raises AttributeError. With True or False, both work the same.

**Proposed test**

```py
from types import SimpleNamespace

from requests.adapters import HTTPAdapter


def test_a_custom_ca_bundle_is_used(tmp_path):
    bundle = tmp_path / "company-ca.pem"
    bundle.write_text("")
    conn = SimpleNamespace()
    HTTPAdapter().cert_verify(conn, "https://intranet.example/", str(bundle), None)
    assert conn.ca_certs == str(bundle)
```

---

## Card 8

**What this is.** Python HTTP client library with a synchronous and an asynchronous client. A caller can give a proxy its own TLS settings, for example to trust a company's private certificate authority.

**From A to B**

```diff
--- a/httpx/_transports/default.py
+++ b/httpx/_transports/default.py
@@ -310,25 +310,24 @@ class AsyncHTTPTransport(AsyncBaseTransport):
                 socket_options=socket_options,
             )
         elif proxy.url.scheme in ("http", "https"):
             self._pool = httpcore.AsyncHTTPProxy(
                 proxy_url=httpcore.URL(
                     scheme=proxy.url.raw_scheme,
                     host=proxy.url.raw_host,
                     port=proxy.url.port,
                     target=proxy.url.raw_path,
                 ),
                 proxy_auth=proxy.raw_auth,
                 proxy_headers=proxy.headers.raw,
-                proxy_ssl_context=proxy.ssl_context,
                 ssl_context=ssl_context,
                 max_connections=limits.max_connections,
                 max_keepalive_connections=limits.max_keepalive_connections,
                 keepalive_expiry=limits.keepalive_expiry,
                 http1=http1,
                 http2=http2,
                 socket_options=socket_options,
             )
         elif proxy.url.scheme in ("socks5", "socks5h"):
             try:
                 import socksio  # noqa
             except ImportError:  # pragma: no cover
```

**What happens.** With B, the asynchronous client ignores the TLS settings given for an HTTP or HTTPS proxy and uses defaults. The synchronous client uses them in both.

**Proposed test**

```py
import ssl

import httpx


def test_async_client_uses_the_proxys_own_ssl_context():
    ctx = ssl.create_default_context()
    proxy = httpx.Proxy("https://proxy.example", ssl_context=ctx)
    transport = httpx.AsyncHTTPTransport(proxy=proxy)
    assert transport._pool._proxy_ssl_context is ctx
```

---

## Card 9

**What this is.** Python library and command-line tool for SQLite, installed from PyPI. typing_extensions is not in the package's list of dependencies; it is often present in a developer's environment because other packages bring it in.

**From A to B**

```diff
--- a/sqlite_utils/db.py
+++ b/sqlite_utils/db.py
@@ -15,24 +15,26 @@ import uuid
 from collections import namedtuple
 from collections.abc import Callable, Generator, Iterable, Iterator, Mapping, Sequence
 from dataclasses import dataclass, field
 from types import TracebackType
 from typing import (
     Any,
     TypeVar,
     Union,
     cast,
 )
 
 from sqlite_fts4 import rank_bm25
+from typing_extensions import Self
+
 from sqlite_utils.plugins import ensure_plugins_loaded, pm
 
 from .create_table_parser import (
     Check,
     ColumnComments,
     ParseError,
     Unique,
     UniqueColumn,
     check_references_identifier,
     parse_autoincrement,
     parse_checks,
     parse_column_collations,
@@ -628,25 +630,25 @@ class Database:
                     "autocommit=True or autocommit=False are not supported"
                 )
         self._tracer: Tracer | None = tracer
         if recursive_triggers:
             self.execute("PRAGMA recursive_triggers=on;")
         self._registered_functions: set = set()
         self.use_counts_table = use_counts_table
         if execute_plugins:
             ensure_plugins_loaded()
             pm.hook.prepare_connection(conn=self.conn)
         self.strict = strict
 
-    def __enter__(self):
+    def __enter__(self) -> Self:
         return self
 
     def __exit__(
         self,
         exc_type: type[BaseException] | None,
         exc_val: BaseException | None,
         exc_tb: TracebackType | None,
     ) -> None:
         self.close()
 
     def close(self) -> None:
         "Close the SQLite connection, and the underlying database file"
```

**What happens.** With B, `import sqlite_utils` and every command raise ModuleNotFoundError when typing_extensions isn't installed. When it is, nothing changes.

**Proposed test**

```py
import subprocess
import sys


def test_works_without_typing_extensions():
    # It is not a declared dependency, so a plain install may not have it.
    code = "import sys; sys.modules['typing_extensions'] = None; import sqlite_utils"
    r = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
```

---

## Card 10

**What this is.** Command-line tool that creates a project from a template folder. This function copies the template to a temporary folder. It is called only for templates that have a pre_prompt hook script.

**From A to B**

```diff
--- a/cookiecutter/utils.py
+++ b/cookiecutter/utils.py
@@ -82,25 +82,25 @@ def simple_filter(filter_function) -> type[Extension]:  # type: ignore[no-untype
 
     class SimpleFilterExtension(Extension):
         def __init__(self, environment: Environment) -> None:
             super().__init__(environment)
             environment.filters[filter_function.__name__] = filter_function
 
     SimpleFilterExtension.__name__ = filter_function.__name__
     return SimpleFilterExtension
 
 
 def create_tmp_repo_dir(repo_dir: Path | str) -> Path:
     """Create a temporary dir with a copy of the contents of repo_dir."""
-    repo_dir = Path(repo_dir).resolve()
+    repo_dir = Path(repo_dir) if isinstance(repo_dir, str) else repo_dir
     base_dir = tempfile.mkdtemp(prefix='cookiecutter')
     new_dir = f"{base_dir}/{repo_dir.name}"
     logger.debug(f'Copying repo_dir from {repo_dir} to {new_dir}')
     shutil.copytree(repo_dir, new_dir)
     return Path(new_dir)
 
 
 def create_env_with_context(context: dict[str, Any]) -> StrictEnvironment:
     """Create a jinja environment using the provided context."""
     envvars = context.get('cookiecutter', {}).get('_jinja2_env_vars', {})
 
     return StrictEnvironment(context=context, keep_trailing_newline=True, **envvars)
```

**What happens.** With B, using such a template by the path `.` stops with FileExistsError. Giving the full path works. Templates without that hook are unaffected.

**Proposed test**

```py
from cookiecutter.utils import create_tmp_repo_dir


def test_a_template_in_the_current_folder_can_be_copied(tmp_path, monkeypatch):
    (tmp_path / "cookiecutter.json").write_text("{}")
    monkeypatch.chdir(tmp_path)
    copy = create_tmp_repo_dir(".")
    assert (copy / "cookiecutter.json").read_text() == "{}"
```

---

## Card 11

**What this is.** Presentation tool. `npm init slidev` creates a new deck, detects the package manager used in the folder, then offers to install and start. detect() returns an object such as {name: 'npm', agent: 'npm'}, or null when it finds nothing.

**From A to B**

```diff
--- a/packages/create-app/index.mjs
+++ b/packages/create-app/index.mjs
@@ -87,25 +87,25 @@ async function init() {
   }
 
   const files = fs.readdirSync(templateDir)
   for (const file of files.filter(f => f !== 'package.json'))
     write(file)
 
   const pkg = require(path.join(templateDir, 'package.json'))
   pkg.name = packageName
   write('package.json', JSON.stringify(pkg, null, 2))
 
   console.log(green('  Done.\n'))
 
-  const pkgManager = await detect().then(r => r.name).catch(() => undefined) ?? 'npm'
+  const pkgManager = await detect().catch(() => undefined) ?? 'npm'
 
   /**
    * @type {{ yes: boolean }}
    */
   const { yes } = await prompts({
     type: 'confirm',
     name: 'yes',
     initial: 'Y',
     message: `Install and start it now${pkgManager
       ? ` using ${pkgManager}`
       : ''}?`,
   })
```

**What happens.** With B, when a package manager is detected the prompt, the printed instructions and the new README say "[object Object] install", and answering yes tries to run a command with that name. When nothing is detected, both use npm.

**Proposed test**

```ts
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

it('create-app names the package manager it found', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'create-'))
  writeFileSync(join(cwd, 'package.json'), '{}')
  writeFileSync(join(cwd, 'package-lock.json'), '{}')
  const script = fileURLToPath(new URL('../packages/create-app/index.mjs', import.meta.url))
  // "n": don't install now
  const run = spawnSync(process.execPath, [script, 'my-deck'], { cwd, input: 'n', encoding: 'utf8', timeout: 20_000 })
  expect(run.stdout).toContain('npm run dev')
  expect(readFileSync(join(cwd, 'my-deck/README.md'), 'utf8')).toContain('npm install')
}, 30_000)
```

---

## Card 12

**What this is.** Command-line tool for writing commit messages. It asks a series of questions, some of which can be skipped by pressing enter.

**From A to B**

```diff
--- a/commitizen/cz/conventional_commits/conventional_commits.py
+++ b/commitizen/cz/conventional_commits/conventional_commits.py
@@ -110,56 +110,56 @@ class ConventionalCommitsCz(BaseCommitizen):
                         "name": (
                             "ci: Changes to CI configuration files and "
                             "scripts (example scopes: GitLabCI)"
                         ),
                         "key": "c",
                     },
                 ],
             },
             {
                 "type": "input",
                 "name": "scope",
                 "message": (
-                    "What is the scope of this change? (class or file name): (press [enter] to skip)\n"
+                    "What is the scope of this change? (class or file name): (press enter to skip)\n"
                 ),
                 "filter": _parse_scope,
             },
             {
                 "type": "input",
                 "name": "subject",
                 "filter": _parse_subject,
                 "message": (
                     "Write a short and imperative summary of the code changes: (lower case and no period)\n"
                 ),
             },
             {
                 "type": "input",
                 "name": "body",
                 "message": (
-                    "Provide additional contextual information about the code changes: (press [enter] to skip)\n"
+                    "Provide additional contextual information about the code changes: (press enter to skip)\n"
                 ),
                 "filter": multiple_line_breaker,
             },
             {
                 "type": "confirm",
                 "name": "is_breaking_change",
                 "message": "Is this a BREAKING CHANGE? Correlates with MAJOR in SemVer",
                 "default": False,
             },
             {
                 "type": "input",
                 "name": "footer",
                 "message": (
                     "Footer. Information about Breaking Changes and "
-                    "reference issues that this commit closes: (press [enter] to skip)\n"
+                    "reference issues that this commit closes: (press enter to skip)\n"
                 ),
             },
         ]
 
     def message(self, answers: ConventionalCommitsAnswers) -> str:  # type: ignore[override]
         prefix = answers["prefix"]
         scope = answers["scope"]
         subject = answers["subject"]
         body = answers["body"]
         footer = answers["footer"]
         is_breaking_change = answers["is_breaking_change"]
```

**What happens.** With B, the questions say "press enter to skip" instead of "press [enter] to skip". Pressing enter works in both.

**Proposed test**

```py
from commitizen.cz.conventional_commits import ConventionalCommitsCz


def test_questions_put_enter_in_brackets(config):
    messages = [q["message"] for q in ConventionalCommitsCz(config).questions()]
    assert sum("(press [enter] to skip)" in m for m in messages) == 3
```

---

## Card 13

**What this is.** Python HTTP client library. A caller can turn off checking of the server's certificate (verify=False) and separately give a client certificate (cert=...) that identifies the caller to the server. The cert argument is deprecated but supported.

**From A to B**

```diff
--- a/httpx/_config.py
+++ b/httpx/_config.py
@@ -30,27 +30,28 @@ def create_ssl_context(
 
     import certifi
 
     if verify is True:
         if trust_env and os.environ.get("SSL_CERT_FILE"):  # pragma: nocover
             ctx = ssl.create_default_context(cafile=os.environ["SSL_CERT_FILE"])
         elif trust_env and os.environ.get("SSL_CERT_DIR"):  # pragma: nocover
             ctx = ssl.create_default_context(capath=os.environ["SSL_CERT_DIR"])
         else:
             # Default case...
             ctx = ssl.create_default_context(cafile=certifi.where())
     elif verify is False:
-        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
-        ctx.check_hostname = False
-        ctx.verify_mode = ssl.CERT_NONE
+        ssl_context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
+        ssl_context.check_hostname = False
+        ssl_context.verify_mode = ssl.CERT_NONE
+        return ssl_context
     elif isinstance(verify, str):  # pragma: nocover
         message = (
             "`verify=<str>` is deprecated. "
             "Use `verify=ssl.create_default_context(cafile=...)` "
             "or `verify=ssl.create_default_context(capath=...)` instead."
         )
         warnings.warn(message, DeprecationWarning)
         if os.path.isdir(verify):
             return ssl.create_default_context(capath=verify)
         return ssl.create_default_context(cafile=verify)
     else:
         ctx = verify
```

**What happens.** With B, when both are given the client certificate is never loaded or sent, and no error or warning says so. A server that requires one refuses the connection.

**Proposed test**

```py
import pytest

import httpx


def test_client_certificate_is_used_when_verification_is_off(tmp_path):
    # A certificate that doesn't exist can only be noticed if it is loaded.
    with pytest.warns(DeprecationWarning):
        with pytest.raises(FileNotFoundError):
            httpx.create_ssl_context(verify=False, cert=str(tmp_path / "missing.pem"))
```

---

## Card 14

**What this is.** Command-line tool that creates a project from a template folder. This function copies the template to a temporary folder. Debug messages are shown only with --verbose.

**From A to B**

```diff
--- a/cookiecutter/utils.py
+++ b/cookiecutter/utils.py
@@ def create_tmp_repo_dir(repo_dir: Path | str) -> Path:
     """Create a temporary dir with a copy of the contents of repo_dir."""
     repo_dir = Path(repo_dir).resolve()
     base_dir = tempfile.mkdtemp(prefix='cookiecutter')
     new_dir = f"{base_dir}/{repo_dir.name}"
-    logger.debug(f'Copying repo_dir from {repo_dir} to {new_dir}')
+    logger.debug(f'Copying template {repo_dir} to {new_dir}')
     shutil.copytree(repo_dir, new_dir)
     return Path(new_dir)
```

**What happens.** With B, one debug message is worded differently. The copy is the same.

**Proposed test**

```py
import logging

from cookiecutter.utils import create_tmp_repo_dir


def test_copying_is_logged(tmp_path, caplog):
    caplog.set_level(logging.DEBUG)
    create_tmp_repo_dir(tmp_path)
    assert "Copying repo_dir from" in caplog.text
```
