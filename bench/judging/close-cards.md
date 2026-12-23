# Cards

Each card compares two versions of the same code. A is the code today. B is A with the change shown (lines starting with - are in A only, lines starting with + are in B only). The proposed test passes on A and fails on B.

---

## Card 1

**What this is.** Python library for SQLite. Each write is saved as soon as it is made, unless the caller has opened a transaction.

**From A to B**

```diff
--- a/sqlite_utils/db.py
+++ b/sqlite_utils/db.py
@@ -953,36 +953,28 @@ class Database:
         A write statement - ``INSERT``, ``UPDATE``, ``CREATE TABLE`` and so on -
         is committed automatically, unless a transaction is already open, in
         which case it becomes part of that transaction. See
         :ref:`python_api_transactions`.
 
         :param sql: SQL query to execute
         :param parameters: Parameters to use in that query - an iterable for ``where id = ?``
           parameters, or a dictionary for ``where id = :id``
         """
         if self._tracer:
             self._tracer(sql, parameters)
         was_in_transaction = self.conn.in_transaction
-        try:
-            if parameters is not None:
-                cursor = self.conn.execute(sql, parameters)
-            else:
-                cursor = self.conn.execute(sql)
-        except Exception:
-            if not was_in_transaction and self.conn.in_transaction:
-                # The failed statement opened an implicit transaction that
-                # nothing would ever commit - roll it back, otherwise it
-                # would capture every subsequent write
-                self.conn.execute("ROLLBACK")
-            raise
+        if parameters is not None:
+            cursor = self.conn.execute(sql, parameters)
+        else:
+            cursor = self.conn.execute(sql)
         if (
             not was_in_transaction
             and self.conn.in_transaction
             and cursor.description is None
             and _first_keyword(sql) not in _TRANSACTION_CONTROL_KEYWORDS
         ):
             # The statement opened an implicit transaction - commit it, so
             # that execute() behaves consistently with the rest of the
             # library and identically across connection modes
             self.conn.execute("COMMIT")
         return cursor
```

**What happens.** With B, after one write fails (for example a duplicate id) and the caller handles the error, later writes through the same object are lost when it is closed. No error says so.

**Proposed test**

```py
import sqlite3

import pytest
from sqlite_utils import Database


def test_writes_after_a_failed_write_are_saved(tmp_path):
    path = str(tmp_path / "test.db")
    db = Database(path)
    db.table("t").insert({"id": 1}, pk="id")
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("insert into t (id) values (1)")
    db.table("other").insert({"id": 2})
    db.close()
    assert Database(path).table("other").exists()
```

---

## Card 2

**What this is.** Presentation tool with a command line. Its development server listens for single keys such as q (quit) and r (restart) in the terminal.

**From A to B**

```diff
--- a/packages/slidev/node/cli.ts
+++ b/packages/slidev/node/cli.ts
@@
               if (publicIp)
                 console.log(`\n${dim(' Public IP: ')}  ${blue(publicIp)}\n`)
             })
         },
       },
     ]
 
     function bindShortcut() {
-      if (!process.stdin.isTTY)
-        return
       process.stdin.resume()
       process.stdin.setEncoding('utf8')
       readline.emitKeypressEvents(process.stdin)
       if (process.stdin.isTTY)
         process.stdin.setRawMode(true)
 
       const onKeyPress = (str: string, key: { ctrl: boolean, name: string }) => {
         if (key.ctrl && key.name === 'c') {
```

**What happens.** With B, when standard input isn't a terminal, for example a pipe from a script, text arriving there is taken for those keys, so a q stops the server. In a terminal both work the same.

**Proposed test**

```ts
import process from 'node:process'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'

// The CLI is imported from source (`bin/slidev.mjs` runs the built output).
// The dev server and the file watcher are replaced, so nothing touches the network.
const mocks = vi.hoisted(() => ({
  listen: vi.fn(async () => {}),
  close: vi.fn(async () => {}),
  watch: vi.fn(() => ({ on: vi.fn() })),
}))

vi.mock('./setups/preparser', () => ({ default: vi.fn() }))
vi.mock('./commands/serve', () => ({
  createServer: vi.fn(async () => ({ listen: mocks.listen, close: mocks.close })),
}))
vi.mock('./options', () => ({
  resolveOptions: vi.fn(async () => ({
    entry: '/deck/slides.md',
    userRoot: '/deck',
    roots: ['/deck'],
    setupRoots: ['/deck'],
    themeRoots: [],
    addonRoots: [],
    theme: '',
    themeRaw: 'none',
    data: { config: {}, headmatter: {}, slides: [], features: {} },
    userPkgJson: {},
    // the startup banner reads the resolved build utilities
    utils: { define: {} },
  })),
}))
vi.mock('./integrations/addons', () => ({ BUILTIN_ADDONS: [], detectBuiltinAddons: vi.fn(() => []) }))
vi.mock('./integrations/themes', () => ({ getThemeMeta: vi.fn() }))
vi.mock('get-port-please', () => ({ getPort: vi.fn(async () => 3030) }))
vi.mock('chokidar', () => ({ watch: mocks.watch }))

const originalArgv = process.argv
const originalStdin = Object.getOwnPropertyDescriptor(process, 'stdin')!

describe('slidev cli with non-TTY stdin', () => {
  afterEach(() => {
    process.argv = originalArgv
    Object.defineProperty(process, 'stdin', originalStdin)
    vi.restoreAllMocks()
  })

  it('does not quit when "q" is piped to stdin', async () => {
    const stdin = new PassThrough()
    Object.defineProperty(process, 'stdin', { configurable: true, get: () => stdin })
    process.argv = ['node', 'slidev', 'slides.md']
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => {}) as any)
    vi.spyOn(console, 'log').mockImplementation(() => {})

    await import('./cli')
    // The watcher is set up right after the point where shortcuts are bound
    await vi.waitFor(() => expect(mocks.watch).toHaveBeenCalled(), { timeout: 20_000 })

    stdin.write('q')
    await new Promise(resolve => setImmediate(resolve))

    expect(exit).not.toHaveBeenCalled()
    expect(mocks.close).not.toHaveBeenCalled()
  }, 30_000)
})
```

---

## Card 3

**What this is.** JavaScript state library. dispatch() accepts plain objects only, and its error message in development names the type it got.

**From A to B**

```diff
--- a/src/utils/kindOf.ts
+++ b/src/utils/kindOf.ts
@@
     case 'WeakMap':
     case 'WeakSet':
     case 'Map':
     case 'Set':
       return constructorName
   }
 
   // other
+  return type.slice(8, -1).toLowerCase().replace(/\s/g, '')
-  return Object.prototype.toString
-    .call(val)
-    .slice(8, -1)
-    .toLowerCase()
-    .replace(/\s/g, '')
 }
 
 function ctorName(val: any): string | null {
   return typeof val.constructor === 'function' ? val.constructor.name : null
 }
 
 function isError(val: any) {
   return (
```

**What happens.** With B, dispatching an instance of a class throws "Actions must be plain objects. Instead, the actual type was: ''." In A the message ends with 'object'. Both throw.

**Proposed test**

```ts
import { createStore } from 'redux'
import { describe, expect, it } from 'vitest'

describe('dispatch with a class instance', () => {
  it("names 'object' in the non-production error for a class instance", () => {
    class Foo {}
    const store = createStore((state: unknown = {}) => state)
    expect(() => store.dispatch(new Foo() as any)).toThrow("actual type was: 'object'")
  })
})
```

---

## Card 4

**What this is.** JavaScript library for HTTP servers. When a handler throws, the library wraps the error in one of its own. In debug mode the response includes a stack trace.

**From A to B**

```diff
--- a/src/response.ts
+++ b/src/response.ts
@@
   }
 
   if (val && val instanceof Error) {
     const isHTTPError = HTTPError.isError(val);
     const error = isHTTPError ? (val as HTTPError) : new HTTPError(val);
     if (!isHTTPError) {
       // @ts-expect-error unhandled is readonly for public interface
       error.unhandled = true;
-      if (val?.stack) {
-        error.stack = val.stack;
-      }
     }
     // `logged` is the value already logged before `onError`, rendered again when the hook returns nothing
     if (error.unhandled && !config.silent && val !== logged) {
       console.error(error);
     }
     const { onError } = config;
     const errHeaders = event[kEventRes]?.[kEventResErrHeaders];
     if (onError && !nested) {
```

**What happens.** With B, that stack trace, and error.stack in the onError hook, point to the library's own code instead of the line in the handler that threw. The status and message are the same.

**Proposed test**

```ts
import { describe, it, expect } from "vitest";
import { H3 } from "../src/index.ts";

describe("unhandled error stack", () => {
  it("keeps the stack of the thrown error in the debug response", async () => {
    const app = new H3({ debug: true, silent: true });
    app.get("/", () => {
      const e = new Error("boom");
      e.stack = "Error: boom\n    at myHandler (app.ts:1:1)";
      throw e;
    });

    const res = await app.fetch(new Request("http://localhost/"));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { stack: string[] };
    expect(body.stack).toEqual(["Error: boom", "at myHandler (app.ts:1:1)"]);
  });
});
```

---

## Card 5

**What this is.** Python HTTP client library. A header or setting on a Session can be switched off by setting it to None. This code removes those before a request is made.

**From A to B**

```diff
--- a/src/requests/sessions.py
+++ b/src/requests/sessions.py
@@ -87,29 +87,28 @@ def merge_setting(
     if request_setting is None:
         return session_setting
 
     # Bypass if not a dictionary (e.g. verify)
     if not (
         isinstance(session_setting, Mapping) and isinstance(request_setting, Mapping)
     ):
         return request_setting
 
     merged_setting = dict_class(to_key_val_list(session_setting))  # type: ignore[arg-type]  # isinstance narrows Any to Mapping[Unknown]
     merged_setting.update(to_key_val_list(request_setting))  # type: ignore[arg-type]
 
-    # Remove keys that are set to None. Extract keys first to avoid altering
-    # the dictionary during iteration.
-    none_keys = [k for (k, v) in merged_setting.items() if v is None]
-    for key in none_keys:
-        del merged_setting[key]
+    # Remove keys that are set to None.
+    for (k, v) in merged_setting.items():
+        if v is None:
+            del merged_setting[k]
 
     return merged_setting
 
 
 def merge_hooks(
     request_hooks: _t.HooksType,
     session_hooks: _t.HooksType,
     dict_class: type = OrderedDict,
 ) -> _t.HooksType:
     """Properly merges both requests and session hooks.
 
     This is necessary because when request_hooks == {'response': []}, the
```

**What happens.** With B, any request on a session with a header set to None raises "RuntimeError: OrderedDict mutated during iteration".

**Proposed test**

```py
import requests


def test_a_session_header_can_be_removed_with_none():
    session = requests.Session()
    session.headers = {"A": None, "B": "kept", "C": None}
    prepared = session.prepare_request(requests.Request("GET", "http://example.com"))
    assert dict(prepared.headers) == {"B": "kept"}
```

---

## Card 6

**What this is.** JavaScript library for HTTP servers. isEvent(x) is a public function that tells whether x is one of the library's event objects.

**From A to B**

```diff
--- a/src/utils/event.ts
+++ b/src/utils/event.ts
@@
 
 /**
  * Checks if the input is an H3Event object.
  * @param input - The input to check.
  * @returns True if the input is an H3Event object, false otherwise.
  * @see H3Event
  */
 export function isEvent(input: any): input is H3Event {
+  const ctor = input?.constructor;
+  return (
+    ctor.__is_event__ ||
+    input.__is_event__ /* Backward compatibility with h3 v1 */
+  );
-  return input instanceof H3Event || input?.constructor?.__is_event__;
 }
 
 /**
  * Checks if the input is an object with `{ req: Request }` signature.
  * @param input - The input to check.
  * @returns True if the input is `{ req: Request }`
  */
 export function isHTTPEvent(input: any): input is HTTPEvent {
```

**What happens.** With B, isEvent throws a TypeError for undefined, null and objects without a constructor. For other values it answers as in A.

**Proposed test**

```ts
import { describe, it, expect } from "vitest";
import { isEvent } from "../src/utils/event.ts";

describe("isEvent", () => {
  it("returns a falsy value instead of throwing for values without a constructor", () => {
    expect(isEvent(undefined)).toBeFalsy();
    expect(isEvent(null)).toBeFalsy();
    expect(isEvent(Object.create(null))).toBeFalsy();
  });
});
```

---

## Card 7

**What this is.** Python HTTP client library. response.reason is the text beside the status code, such as "Not Found". raise_for_status() puts it in its message.

**From A to B**

```diff
--- a/src/requests/adapters.py
+++ b/src/requests/adapters.py
@@
         response.status_code = getattr(resp, "status", None)  # type: ignore[assignment]
 
         # Make headers case-insensitive.
         response.headers = CaseInsensitiveDict(getattr(resp, "headers", {}))
 
         # Set encoding.
         response.encoding = get_encoding_from_headers(response.headers)
         response.raw = resp
-        response.reason = response.raw.reason
 
         if isinstance(req.url, bytes):
             response.url = req.url.decode("utf-8")
         else:
             response.url = req.url
 
         # Add new cookies from the server.
         extract_cookies_to_jar(response.cookies, req, resp)
```

**What happens.** With B, response.reason is always None, and errors read "404 Client Error: None for url: …". Status codes and content are the same in both.

**Proposed test**

```py
import pytest

import requests


def test_response_reason_comes_from_server_status_line(httpbin):
    r = requests.get(httpbin("status", "404"))

    assert r.reason == "NOT FOUND"
    with pytest.raises(
        requests.exceptions.HTTPError, match="404 Client Error: NOT FOUND"
    ):
        r.raise_for_status()
```

---

## Card 8

**What this is.** Python library that converts objects to and from plain data. get_declared_fields is a method that plugins may override to add fields. Its last parameter, dict_cls, has the default `dict` in the library's own version.

**From A to B**

```diff
--- a/src/marshmallow/schema.py
+++ b/src/marshmallow/schema.py
@@
         # Add fields specified in the `include` class Meta option
         cls_fields += list(klass.opts.include.items())
 
         # Assign _declared_fields on class
         klass._declared_fields = mcs.get_declared_fields(
             klass=klass,
             cls_fields=cls_fields,
             inherited_fields=inherited_fields,
-            dict_cls=dict,
         )
         return klass
 
     @classmethod
     def get_declared_fields(
         mcs,  # noqa: N804
         klass: SchemaMeta,
         cls_fields: list[tuple[str, Field]],
```

**What happens.** With B, a plugin whose override requires dict_cls (gives it no default) gets a TypeError when a schema class is created. Overrides that give it a default, and schemas without a plugin, work the same in both.

**Proposed test**

```py
from marshmallow import Schema, fields
from marshmallow.schema import SchemaMeta


class MetaWithDictCls(SchemaMeta):
    @classmethod
    def get_declared_fields(cls, klass, cls_fields, inherited_fields, dict_cls):
        return super().get_declared_fields(klass, cls_fields, inherited_fields, dict_cls)


def test_metaclass_override_of_get_declared_fields_gets_dict_cls():
    class MySchema(Schema, metaclass=MetaWithDictCls):
        a = fields.Str()

    assert list(MySchema._declared_fields) == ["a"]
    assert type(MySchema._declared_fields) is dict
```

---

## Card 9

**What this is.** Python HTTP client library. A Request can carry hooks, functions called with the response. The line that B adds runs at the end of Request.__init__, after the default hooks were set up; `hooks` is {} when the caller gave none.

**From A to B**

```diff
--- a/src/requests/models.py
+++ b/src/requests/models.py
@@
         self.url = url
         self.headers = headers
         self.files = files
         self.data = data
         self.json = json
         self.params = params
         self.auth = auth
         self.cookies = cookies
+        self.hooks = hooks
 
     def __repr__(self) -> str:
         return f"<Request [{self.method}]>"
 
     def prepare(self) -> PreparedRequest:
         """Constructs a :class:`PreparedRequest <PreparedRequest>` for transmission and returns it."""
         p = PreparedRequest()
         p.prepare(
```

**What happens.** With B, calling register_hook('response', fn) on a Request made without hooks raises ValueError ("Unsupported event specified"). Passing hooks when the Request is made, or registering them on a Session, works in both.

**Proposed test**

```py
import requests


def test_register_hook_on_request_built_without_hooks():
    def hook(response, *args, **kwargs):
        return response

    req = requests.Request("GET", "http://example.com")
    req.register_hook("response", hook)
    prepared = req.prepare()
    assert prepared.hooks["response"] == [hook]
```

---

## Card 10

**What this is.** JavaScript library for HTTP servers. serveStatic serves files; when the caller gives no type for a file, it is looked up by extension in this table.

**From A to B**

```diff
--- a/src/utils/internal/mime.ts
+++ b/src/utils/internal/mime.ts
@@
 // https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/MIME_types/Common_types
 const COMMON_MIME_TYPES: Record<string, string> = {
   ".html": "text/html",
   ".htm": "text/html",
   ".css": "text/css",
   ".js": "text/javascript",
-  ".mjs": "text/javascript",
-  ".cjs": "text/javascript",
   ".json": "application/json",
   ".txt": "text/plain",
   ".xml": "application/xml",
 
   ".gif": "image/gif",
   ".ico": "image/vnd.microsoft.icon",
   ".jpeg": "image/jpeg",
   ".jpg": "image/jpeg",
```

**What happens.** With B, .mjs and .cjs files are sent without a JavaScript Content-Type when the caller gives none. Browsers refuse to run a module script that isn't served with a JavaScript type. .js files work in both.

**Proposed test**

```ts
import { describe, it, expect } from "vitest";
import { H3, serveStatic } from "../../src/index.ts";

describe("serveStatic content type", () => {
  it("serves .mjs and .cjs files as text/javascript when the metadata has no type", async () => {
    const app = new H3();
    app.get("/*", (event) =>
      serveStatic(event, {
        getMeta: () => ({ size: 14 }),
        getContents: () => "export default 1",
      }),
    );

    for (const file of ["app.mjs", "app.cjs"]) {
      const res = await app.fetch(new Request(`http://localhost/${file}`));
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("text/javascript");
    }
  });
});
```

---

## Card 11

**What this is.** Python library that converts objects to and from plain data. __all__ lists the names that `from marshmallow import *` brings in. The package has no pprint.

**From A to B**

```diff
--- a/src/marshmallow/__init__.py
+++ b/src/marshmallow/__init__.py
@@
     "RAISE",
     "Schema",
     "SchemaOpts",
     "ValidationError",
     "fields",
     "missing",
     "post_dump",
     "post_load",
+    "pprint",
     "pre_dump",
     "pre_load",
     "validates",
     "validates_schema",
 ]
```

**What happens.** With B, `from marshmallow import *` raises AttributeError. Importing names one by one, as the documentation does, works in both.

**Proposed test**

```py
def test_star_import_succeeds_without_pprint_export():
    namespace: dict = {}
    exec("from marshmallow import *", namespace)
    assert "Schema" in namespace
    assert "pprint" not in namespace
```

---

## Card 12

**What this is.** Python library for colour and layout in terminals. rich.traceback.install() replaces how IPython and Jupyter show errors. They may pass tb_offset=None.

**From A to B**

```diff
--- a/rich/traceback.py
+++ b/rich/traceback.py
@@
             nonlocal tb_data
             exc_tuple = ip._get_exc_info()
 
             # do not display trace on syntax error
             tb: TracebackType | None = None if is_syntax else exc_tuple[2]
 
             # determine correct tb_offset
             compiled = tb_data.get("running_compiled_code", False)
+            tb_offset = tb_data.get("tb_offset", 1 if compiled else 0)
-            tb_offset = tb_data.get("tb_offset")
-            if tb_offset is None:
-                tb_offset = 1 if compiled else 0
             # remove ipython internal frames from trace with tb_offset
             for _ in range(tb_offset):
                 if tb is None:
                     break
                 tb = tb.tb_next
 
             excepthook(exc_tuple[0], exc_tuple[1], tb)
             tb_data = {}  # clear data upon usage
```

**What happens.** With B, when tb_offset=None is passed, showing the error fails with a TypeError and the original error isn't shown. In other cases both work the same.

**Proposed test**

```py
import builtins
import io
import sys

from rich.console import Console
from rich.traceback import install


class FakeShell:
    def __init__(self, exc_info):
        self._exc_info = exc_info

    def _get_exc_info(self):
        return self._exc_info

    def showtraceback(self, *args, **kwargs):
        pass


def _caught_zero_division():
    try:
        1 / 0
    except ZeroDivisionError:
        return sys.exc_info()


def test_showtraceback_with_null_tb_offset(monkeypatch) -> None:
    shell = FakeShell(_caught_zero_division())
    monkeypatch.setattr(builtins, "get_ipython", lambda: shell, raising=False)
    console = Console(file=io.StringIO(), width=100, color_system=None)

    install(console=console)
    shell.showtraceback(tb_offset=None)
    shell._showtraceback()

    output = console.file.getvalue()
    assert "Traceback" in output
    assert "ZeroDivisionError" in output
```

---

## Card 13

**What this is.** Python library for colour and layout in terminals. `python -m rich.syntax file.py` prints a source file with syntax colours. -x names the language; without it, the language is worked out from the file name.

**From A to B**

```diff
--- a/rich/syntax.py
+++ b/rich/syntax.py
@@
         "--background-color",
         dest="background_color",
         default=None,
         help="Override background color",
     )
     parser.add_argument(
         "-x",
         "--lexer",
+        default="default",
-        default=None,
         dest="lexer_name",
         help="Lexer name",
     )
     parser.add_argument(
         "-p", "--padding", type=int, default=0, dest="padding", help="Padding"
     )
     parser.add_argument(
         "--highlight-line",
```

**What happens.** With B, the file is printed without syntax colours unless -x is given.

**Proposed test**

```py
import os
import subprocess
import sys
from pathlib import Path

import rich


def _run_syntax_cli(tmp_path: Path, *options: str) -> str:
    rich_root = Path(rich.__file__).resolve().parent.parent
    env = dict(os.environ)
    env["PYTHONPATH"] = str(rich_root)
    env["TERM"] = "xterm-256color"
    env["COLORTERM"] = "truecolor"
    env.pop("NO_COLOR", None)
    result = subprocess.run(
        [sys.executable, "-m", "rich.syntax", "-c", "-w", "80", *options, "a.py"],
        cwd=tmp_path,
        capture_output=True,
        text=True,
        env=env,
    )
    assert result.returncode == 0, result.stderr
    return result.stdout


def test_cli_guesses_lexer_from_file_name(tmp_path: Path) -> None:
    (tmp_path / "a.py").write_text("def f():\n    return 1\n")
    guessed = _run_syntax_cli(tmp_path)
    explicit = _run_syntax_cli(tmp_path, "-x", "python")
    assert "\x1b[" in explicit
    assert guessed == explicit
```

---

## Card 14

**What this is.** Presentation tool with a command line. `export` and `build` take --theme to use a theme other than the one named in the slides. This is the `export-notes` command.

**From A to B**

```diff
--- a/packages/slidev/node/cli.ts
+++ b/packages/slidev/node/cli.ts
@@
 
     process.exit(0)
   },
 )
 
 cli.command(
   'export-notes [entry..]',
   'Export slide notes to PDF',
+  args => args
+    .positional('entry', {
+      default: 'slides.md',
+      type: 'string',
+      describe: 'path to the slides markdown entry',
+    })
-  args => commonOptions(args)
     .option('output', {
       type: 'string',
       describe: 'path to the output',
     })
     .option('timeout', {
       default: 30000,
       type: 'number',
       describe: 'timeout for rendering the print page',
@@
       default: true,
       type: 'boolean',
       describe: 'generate tagged (accessible) PDF (use --no-tagged to disable)',
     })
     .strict()
     .help(),
   async ({
     entry,
-    theme,
     output,
     timeout,
     wait,
     tagged,
   }) => {
     const [
       ,
       { exportNotes },
@@
       import('@slidev/export'),
       import('get-port-please'),
       import('./commands/serve'),
       import('./options'),
     ])
     const candidatePort = await getPort(12445)
 
     for (const entryFile of entry as unknown as string[]) {
+      const options = await resolveOptions({ entry: entryFile }, 'export')
-      const options = await resolveOptions({ entry: entryFile, theme }, 'export')
       let server: ViteDevServer | undefined
       try {
         server = await createServer(
           options,
           {
             server: { port: candidatePort },
             clearScreen: false,
           },
```

**What happens.** With B, `slidev export-notes --theme seriph` stops with "Unknown argument: theme" and exports nothing. Without --theme both work the same.

**Proposed test**

```ts
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createServer: vi.fn(),
  exportNotes: vi.fn(async () => 'notes.pdf'),
  getExportOptions: vi.fn(),
  getPort: vi.fn(async () => 12445),
  resolveOptions: vi.fn(),
}))

vi.mock('./setups/preparser', () => ({
  default: () => {},
}))
vi.mock('@slidev/export', () => ({
  exportNotes: mocks.exportNotes,
  exportSlides: vi.fn(),
  getExportOptions: mocks.getExportOptions,
}))
vi.mock('get-port-please', () => ({
  getPort: mocks.getPort,
}))
vi.mock('./commands/serve', () => ({
  createServer: mocks.createServer,
}))
vi.mock('./options', () => ({
  resolveOptions: mocks.resolveOptions,
}))

const fakeServer = {
  close: vi.fn(async () => {}),
  httpServer: { address: () => ({ port: 12445 }) },
  listen: vi.fn(async () => {}),
}
const fakeOptions = {
  data: { config: { exportFilename: '' } },
  userRoot: '/project',
  userWorkspaceRoot: '/project',
}

describe('export-notes', () => {
  beforeEach(() => {
    mocks.resolveOptions.mockResolvedValue(fakeOptions)
    mocks.createServer.mockResolvedValue(fakeServer)
  })

  it('accepts --theme and passes it to resolveOptions', async () => {
    const argv = process.argv
    process.argv = ['node', 'slidev', 'export-notes', 'slides.md', '--theme', 'seriph']
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never)
    try {
      await import('./cli')
      await vi.waitFor(() => {
        expect(mocks.resolveOptions).toHaveBeenCalledWith(
          { entry: 'slides.md', theme: 'seriph' },
          'export',
        )
      }, { timeout: 5000 })
      await vi.waitFor(() => {
        expect(mocks.exportNotes).toHaveBeenCalledTimes(1)
        expect(exit).toHaveBeenLastCalledWith(0)
      }, { timeout: 5000 })
    }
    finally {
      process.argv = argv
      exit.mockRestore()
    }
  })
})
```

---

## Card 15

**What this is.** Command-line tool for SQLite. This is the text shown by `sqlite-utils install --help`.

**From A to B**

```diff
--- a/sqlite_utils/cli.py
+++ b/sqlite_utils/cli.py
@@ -3215,7 +3215,7 @@ def _analyze(db, tables, columns, save, common_limit=10, no_most=False, no_least
     help="Install a project in editable mode from this path",
 )
 def install(packages, upgrade, editable):
-    """Install packages from PyPI into the same environment as sqlite-utils"""
+    """Install PyPI packages alongside sqlite-utils"""
     args = ["pip", "install"]
     if upgrade:
         args += ["--upgrade"]
```

**What happens.** With B, the help text is worded differently. The command does the same.

**Proposed test**

```py
from click.testing import CliRunner
from sqlite_utils import cli


def test_install_help_text():
    result = CliRunner().invoke(cli.cli, ["install", "--help"])
    assert "Install packages from PyPI into the same environment as sqlite-utils" in result.output
```

---

## Card 16

**What this is.** Command-line tool for writing commit messages. It asks a series of questions.

**From A to B**

```diff
--- a/commitizen/cz/conventional_commits/conventional_commits.py
+++ b/commitizen/cz/conventional_commits/conventional_commits.py
@@ -119,25 +119,25 @@ class ConventionalCommitsCz(BaseCommitizen):
                 "type": "input",
                 "name": "scope",
                 "message": (
                     "What is the scope of this change? (class or file name): (press [enter] to skip)\n"
                 ),
                 "filter": _parse_scope,
             },
             {
                 "type": "input",
                 "name": "subject",
                 "filter": _parse_subject,
                 "message": (
-                    "Write a short and imperative summary of the code changes: (lower case and no period)\n"
+                    "Write a short and imperative summary of the code changes:\n"
                 ),
             },
             {
                 "type": "input",
                 "name": "body",
                 "message": (
                     "Provide additional contextual information about the code changes: (press [enter] to skip)\n"
                 ),
                 "filter": multiple_line_breaker,
             },
             {
                 "type": "confirm",
```

**What happens.** With B, the question about the summary leaves out the hint "(lower case and no period)". What can be typed is the same.

**Proposed test**

```py
from commitizen.cz.conventional_commits import ConventionalCommitsCz


def test_subject_question_explains_the_style(config):
    subject = next(q for q in ConventionalCommitsCz(config).questions() if q["name"] == "subject")
    assert "(lower case and no period)" in subject["message"]
```

---

## Card 17

**What this is.** Python library for colour and layout in terminals. pretty.install(console=…) makes Python's or IPython's prompt print results through the console given.

**From A to B**

```diff
--- a/rich/pretty.py
+++ b/rich/pretty.py
@@
 
         class RichFormatter(BaseFormatter):  # type: ignore[misc]
             pprint: bool = True
 
             def __call__(self, value: Any) -> Any:
                 if self.pprint:
                     return _ipy_display_hook(
                         value,
+                        console=get_console(),
-                        console=console,
                         overflow=overflow,
                         indent_guides=indent_guides,
                         max_length=max_length,
                         max_string=max_string,
                         max_depth=max_depth,
                         expand_all=expand_all,
                     )
                 else:
```

**What happens.** With B, inside IPython the console given is ignored and the default one is used, so its width and other settings have no effect. Outside IPython both work.

**Proposed test**

```py
import builtins
import io
import sys
import types
from types import SimpleNamespace

import rich
from rich.console import Console
from rich.pretty import install


class _BaseFormatter:
    pass


def _stub_ipython(monkeypatch) -> None:
    ipython = types.ModuleType("IPython")
    core = types.ModuleType("IPython.core")
    formatters = types.ModuleType("IPython.core.formatters")
    formatters.BaseFormatter = _BaseFormatter
    monkeypatch.setitem(sys.modules, "IPython", ipython)
    monkeypatch.setitem(sys.modules, "IPython.core", core)
    monkeypatch.setitem(sys.modules, "IPython.core.formatters", formatters)


def test_ipython_formatter_uses_console_passed_to_install(monkeypatch) -> None:
    _stub_ipython(monkeypatch)
    formatters = {}
    shell = SimpleNamespace(display_formatter=SimpleNamespace(formatters=formatters))
    monkeypatch.setattr(builtins, "get_ipython", lambda: shell, raising=False)
    monkeypatch.setattr(rich, "_console", Console(width=80, file=io.StringIO()))

    install(console=Console(width=30, file=io.StringIO()))
    result = formatters["text/plain"](list(range(12)))

    assert "\n" in result
    assert all(len(line) <= 30 for line in result.splitlines())
```

---

## Card 18

**What this is.** JavaScript date library. Functions such as startOfWeek use the locale's first day of the week. In Portugal the week is taken to start on Sunday in calendars.

**From A to B**

```diff
--- a/pkgs/core/src/locale/pt/index.ts
+++ b/pkgs/core/src/locale/pt/index.ts
@@
 export const pt: Locale = {
   code: "pt",
   formatDistance: formatDistance,
   formatLong: formatLong,
   formatRelative: formatRelative,
   localize: localize,
   match: match,
   options: {
+    weekStartsOn: 1 /* Monday */,
-    weekStartsOn: 0 /* Sunday */,
     firstWeekContainsDate: 4,
   },
 };
```

**What happens.** With B, weeks start on Monday for the `pt` locale: startOfWeek gives Monday 8 January 2024 for 10 January 2024 rather than Sunday 7 January.

**Proposed test**

```ts
import { describe, expect, it } from "vitest";
import { startOfWeek } from "../../index.ts";
import { pt } from "../../locale/pt/index.ts";

describe("startOfWeek", () => {
  it("starts the week on Sunday with the pt locale", () => {
    const result = startOfWeek(new Date(2024, 0, 10), { locale: pt });
    expect(result).toEqual(new Date(2024, 0, 7));
  });
});
```

---

## Card 19

**What this is.** Python HTTP client library. An address without http:// or https:// is refused with an error that suggests one.

**From A to B**

```diff
--- a/src/requests/models.py
+++ b/src/requests/models.py
@@ -506,25 +506,25 @@ class PreparedRequest(RequestEncodingMixin, RequestHooksMixin):
             self.url = url
             return
 
         # Support for unicode domain names and paths.
         try:
             scheme, auth, host, port, path, query, fragment = parse_url(url)
         except LocationParseError as e:
             raise InvalidURL(*e.args)
 
         if not scheme:
             raise MissingSchema(
                 f"Invalid URL {url!r}: No scheme supplied. "
-                f"Perhaps you meant https://{url}?"
+                f"Perhaps you meant http://{url}?"
             )
 
         if not host:
             raise InvalidURL(f"Invalid URL {url!r}: No host supplied")
 
         # In general, we want to try IDNA encoding the hostname if the string contains
         # non-ASCII characters. This allows users to automatically get the correct IDNA
         # behaviour. For strings containing only ASCII characters, we need to also verify
         # it doesn't start with a wildcard (*), before allowing the unencoded hostname.
         if not unicode_is_ascii(host):
             try:
                 host = self._get_idna_encoded_host(host)
```

**What happens.** With B, the suggestion in the error says http:// rather than https://. The address is refused in both.

**Proposed test**

```py
import pytest
import requests


def test_missing_scheme_suggests_https():
    with pytest.raises(requests.exceptions.MissingSchema, match="Perhaps you meant https://example.com"):
        requests.Request("GET", "example.com").prepare()
```

---

## Card 20

**What this is.** Presentation tool with a command line. Its development server listens for single keys such as r (restart), o (open) and q (quit) in the terminal, and restarts by itself when a settings file changes.

**From A to B**

```diff
--- a/packages/slidev/node/cli.ts
+++ b/packages/slidev/node/cli.ts
@@
             catch (err) {
               console.error(`Failed to execute shortcut ${sh.fullname}`, err)
             }
           }
         }
       }
 
       process.stdin.on('keypress', onKeyPress)
+      server?.httpServer?.on('close', () => {
+        process.stdin.off('keypress', onKeyPress)
+      })
     }
 
     const { roots, setupRoots = roots } = await initServer()
     bindShortcut()
 
     // Start watcher to restart server on file changes
     const { watch } = await import('chokidar')
     const isWatchable = (root: string) => !root.includes('node_modules')
```

**What happens.** With B, after the server has restarted once, the keys no longer do anything until the program is stopped and started again.

**Proposed test**

```ts
import { EventEmitter } from 'node:events'
import process from 'node:process'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'

// The CLI is imported from source (`bin/slidev.mjs` runs the built output).
// The dev server and the file watcher are replaced, so nothing touches the network.
const mocks = vi.hoisted(() => ({
  listen: vi.fn(async () => {}),
  watch: vi.fn(() => ({ on: vi.fn() })),
}))

vi.mock('./setups/preparser', () => ({ default: vi.fn() }))
vi.mock('./commands/serve', () => ({
  createServer: vi.fn(async () => {
    // Like Vite, closing the server closes its HTTP server
    const httpServer = new EventEmitter()
    return {
      httpServer,
      listen: mocks.listen,
      close: async () => {
        httpServer.emit('close')
      },
    }
  }),
}))
vi.mock('./options', () => ({
  resolveOptions: vi.fn(async () => ({
    entry: '/deck/slides.md',
    userRoot: '/deck',
    roots: ['/deck'],
    setupRoots: ['/deck'],
    themeRoots: [],
    addonRoots: [],
    theme: '',
    themeRaw: 'none',
    data: { config: {}, headmatter: {}, slides: [], features: {} },
    // the startup banner reads the build defines
    utils: { define: {} },
  })),
}))
vi.mock('./integrations/addons', () => ({ BUILTIN_ADDONS: [], detectBuiltinAddons: vi.fn(() => []) }))
vi.mock('./integrations/themes', () => ({ getThemeMeta: vi.fn() }))
vi.mock('get-port-please', () => ({ getPort: vi.fn(async () => 3030) }))
vi.mock('chokidar', () => ({ watch: mocks.watch }))

const originalArgv = process.argv
const originalStdin = Object.getOwnPropertyDescriptor(process, 'stdin')!

describe('keyboard shortcuts after a server restart', () => {
  afterEach(() => {
    process.argv = originalArgv
    Object.defineProperty(process, 'stdin', originalStdin)
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('keep working after the server restarts', async () => {
    // A terminal
    const stdin = Object.assign(new PassThrough(), { isTTY: true, setRawMode: vi.fn() })
    Object.defineProperty(process, 'stdin', { configurable: true, get: () => stdin })
    process.argv = ['node', 'slidev', 'slides.md']
    vi.spyOn(console, 'log').mockImplementation(() => {})

    await import('./cli')
    // The watcher is set up right after the point where shortcuts are bound
    await vi.waitFor(() => expect(mocks.watch).toHaveBeenCalled(), { timeout: 20_000 })
    expect(mocks.listen).toHaveBeenCalledTimes(1)

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    async function press(key: string) {
      stdin.write(key)
      await new Promise(resolve => setImmediate(resolve))
      await vi.advanceTimersByTimeAsync(500)
    }

    await press('r')
    expect(mocks.listen).toHaveBeenCalledTimes(2)

    await press('r')
    expect(mocks.listen).toHaveBeenCalledTimes(3)
  }, 30_000)
})
```

---

## Card 21

**What this is.** Python HTTP client library. This builds the header for HTTP digest authentication. For the address a caller gives, requests has already added "/" when there is no path. An address that comes from a redirect doesn't get that.

**From A to B**

```diff
--- a/src/requests/auth.py
+++ b/src/requests/auth.py
@@
             return None
 
         def KD(s: str, d: str) -> str:
             return hash_utf8(f"{s}:{d}")
 
         # XXX not implemented yet
         entdig = None
         p_parsed = urlparse(url)
+        path = p_parsed.path
-        #: path is request-uri defined in RFC 2616 which should not be empty
-        path = p_parsed.path or "/"
         if p_parsed.query:
             path += f"?{p_parsed.query}"
 
         A1 = f"{self.username}:{realm}:{self.password}"
         A2 = f"{method}:{path}"
 
         HA1 = hash_utf8(A1)
         HA2 = hash_utf8(A2)
```

**What happens.** With B, digest authentication on an address without a path sends uri="". The standard asks for "/", and servers may refuse it. Addresses with a path are the same in both.

**Proposed test**

```py
from requests.auth import HTTPDigestAuth


def test_digest_header_uri_is_slash_when_url_has_no_path():
    auth = HTTPDigestAuth("user", "pass")
    auth.init_per_thread_state()
    auth._thread_local.chal = {"realm": "r", "nonce": "n", "qop": "auth"}

    header = auth.build_digest_header("GET", "http://example.com")

    assert 'uri="/"' in header
    assert 'uri=""' not in header
```

---

## Card 22

**What this is.** Python library for colour and layout in terminals. When the attrs package is installed (imported as `attr`), rich can print its classes nicely.

**From A to B**

```diff
--- a/rich/pretty.py
+++ b/rich/pretty.py
@@
 from types import MappingProxyType
 from typing import TYPE_CHECKING, Any, Callable, Iterable, Sequence
 
 from rich.repr import RichReprResult
 
 try:
     import attr as _attr_module
 
+    _has_attrs = True
-    _has_attrs = hasattr(_attr_module, "ib")
 except ImportError:  # pragma: no cover
     _has_attrs = False
 
 from . import get_console
 from ._loop import loop_last
 from ._pick import pick_bool
 from .abc import RichRenderable
 from .cells import cell_len
```

**What happens.** With B, when the program can import some other module called attr that isn't that package, printing any ordinary object with rich.pretty raises AttributeError. Otherwise both work the same.

**Proposed test**

```py
import os
import subprocess
import sys
from pathlib import Path

import rich


def test_pretty_repr_with_unrelated_attr_module_on_path(tmp_path: Path) -> None:
    (tmp_path / "attr.py").write_text("")
    rich_root = Path(rich.__file__).resolve().parent.parent
    env = dict(os.environ)
    env["PYTHONPATH"] = os.pathsep.join([str(tmp_path), str(rich_root)])
    result = subprocess.run(
        [
            sys.executable,
            "-c",
            "from rich.pretty import pretty_repr; print(pretty_repr([1, 2]))",
        ],
        capture_output=True,
        text=True,
        env=env,
    )
    assert result.returncode == 0, result.stderr
    assert result.stdout == "[1, 2]\n"
```

---

## Card 23

**What this is.** Python library for colour and layout in terminals. On terminals with 256 colours, other colours are replaced by the nearest of the 256.

**From A to B**

```diff
--- a/rich/color.py
+++ b/rich/color.py
@@
     def downgrade(self, system: ColorSystem) -> "Color":
         """Downgrade a color system to a system with fewer colors."""
 
         if self.type in (ColorType.DEFAULT, system):
             return self
         # Convert to 8-bit color from truecolor color
         if system == ColorSystem.EIGHT_BIT and self.system == ColorSystem.TRUECOLOR:
             assert self.triplet is not None
+            red, green, blue = self.triplet.normalized
+            _h, l, s = rgb_to_hls(red, green, blue)
+            # If saturation is under 10% assume it is grayscale
+            if s < 0.1:
-            _h, l, s = rgb_to_hls(*self.triplet.normalized)
-            # If saturation is under 15% assume it is grayscale
-            if s < 0.15:
                 gray = round(l * 25.0)
                 if gray == 0:
                     color_number = 16
                 elif gray == 25:
                     color_number = 231
                 else:
                     color_number = 231 + gray
                 return Color(self.name, ColorType.EIGHT_BIT, number=color_number)
 
-            red, green, blue = self.triplet
-            six_red = red / 95 if red < 95 else 1 + (red - 95) / 40
-            six_green = green / 95 if green < 95 else 1 + (green - 95) / 40
-            six_blue = blue / 95 if blue < 95 else 1 + (blue - 95) / 40
-
             color_number = (
+                16 + 36 * round(red * 5.0) + 6 * round(green * 5.0) + round(blue * 5.0)
-                16 + 36 * round(six_red) + 6 * round(six_green) + round(six_blue)
             )
             return Color(self.name, ColorType.EIGHT_BIT, number=color_number)
 
         # Convert to standard from truecolor or 8-bit
         elif system == ColorSystem.STANDARD:
             if self.system == ColorSystem.TRUECOLOR:
                 assert self.triplet is not None
                 triplet = self.triplet
```

**What happens.** With B, some colours are replaced by one that isn't the nearest: #640000 becomes #870000 rather than #5f0000. Terminals with full colour are not affected.

**Proposed test**

```py
from rich.color import Color, ColorSystem, ColorTriplet


def test_downgrade_dark_red_truecolor_to_eight_bit() -> None:
    color = Color.parse("#640000").downgrade(ColorSystem.EIGHT_BIT)
    assert color.number == 52
    assert color.get_truecolor() == ColorTriplet(0x5F, 0x00, 0x00)
```
