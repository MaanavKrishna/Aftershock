import { expect, test } from "vitest";
import { slimPytest, topLevel } from "@/lib/history/slimTest";

const FILE = `from __future__ import annotations
import os, re as regex
from click import (
    Option,  # used
    UNSET,
)
from click._new import helper

pytestmark = pytest.mark.x
LIMIT: int = 3
A, B = 1, 2

@pytest.fixture
def runner(request):
    return Option(LIMIT)


@pytest.fixture(
    autouse=True,
)
def clean():
    """Not a
def fake():
    """


@pytest.mark.parametrize(
    ("x", "y"),
    [
        (1, "a )"),
    ],
)
def test_own(runner, x, y):
    assert regex.match(y, "x")

def test_other():
    assert helper(UNSET) == os.name


class TestGroup:
    def test_inside(self):
        assert B
`;

test("splits into whole statements", () => {
  const heads = topLevel(FILE).map((c) => c.split("\n").find((l) => /\w/.test(l) && !l.startsWith("@"))!.trim().slice(0, 24));
  expect(heads).toHaveLength(12);
  expect(topLevel(FILE).join("\n")).toBe(FILE);
});
test("keeps the named tests and only what they use", () => {
  const slim = slimPytest(FILE, ["test_own"])!;
  for (const s of ["from __future__", "import re as regex", "from click import Option\n", "pytestmark", "LIMIT: int = 3", "def runner", "def clean", "def fake", "test_own"]) expect(slim).toContain(s);
  for (const s of ["UNSET", "helper", "os", "test_other", "TestGroup", "A, B"]) expect(slim.replace(/\bpos\w*/g, "")).not.toMatch(new RegExp(`\\b${s}\\b`));
});
test("a test in a class keeps the class", () => {
  const slim = slimPytest(FILE, ["test_inside"])!;
  expect(slim).toContain("class TestGroup");
  expect(slim).toContain("A, B = 1, 2");
});
test("an unknown test means no slim version", () => expect(slimPytest(FILE, ["test_nope"])).toBeNull());
