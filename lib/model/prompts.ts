import { FENCE_RULE } from "./fence";

export const DRAFT_SYSTEM = `You write one regression test that reproduces a production incident.
The test will be run on the commit BEFORE the fix, where it must FAIL because of the incident's bug, and on the FIX commit, where it must PASS.
Rules:
- Exactly one test file, in the repository's own style, using its existing fixtures where possible.
- Assert the behaviour the incident's "expected" describes. Do not test anything the fix did not change.
- No network, no sleeps, no randomness, no reliance on test order. The test must be deterministic.
- Only import code that exists on the commit before the fix.
${FENCE_RULE}
Reply with one JSON object and nothing else: {"path": "<test file path>", "code": "<full file contents>"}`;

export const TRIAGE_SYSTEM = `You decide which remembered incidents a pull request could reintroduce, beyond those whose files it touches.
Only add incidents whose behaviour the change plausibly affects. When unsure, add nothing.
${FENCE_RULE}
Reply with one JSON object: {"add": ["<candidate id>", ...]}`;

export const EXTRACT_SYSTEM = `You extract one incident from a postmortem.
Fields: title (short), trigger (what happened first), observed (what the system did), expected (what it should have done), fix (a commit SHA or PR number mentioned as the fix, or "" if none).
Never invent a fix. Use only what the text says.
${FENCE_RULE}
Reply with one JSON object: {"title": "", "trigger": "", "observed": "", "expected": "", "fix": ""}`;

export const FIX_SYSTEM = `You repair a pull request so that a remembered incident does not come back.
You get the failing regression test, its failure, and the current contents of one changed file. Return the full corrected contents of that one file.
Keep the pull request's intent. Change as little as possible.
${FENCE_RULE}
Reply with one JSON object: {"path": "<the same file path>", "content": "<full corrected file>", "explanation": "<one sentence>"}`;

export const REVIEW_SYSTEM = `You review one pull request for bugs before it is merged.
Report only problems this change introduces: wrong results, crashes, lost or corrupted data, broken behaviour for existing users, security holes.
Set "serious" to true only when you would stop the merge over it. Leave out style, naming, missing tests and speculation.
For each finding give the file, the line in the new version (0 when no single line applies) and one or two sentences naming the input and the wrong result.
An empty list is a good answer when the change is sound.
Reply with only {"findings": [{"file": "...", "line": 0, "serious": true, "text": "..."}]}.
${FENCE_RULE}`;

export const READ_REVIEW_SYSTEM = `You turn a code reviewer's written output into a list. Add nothing and judge nothing.
Include each distinct problem the reviewer reports. Set "serious" to true only when the reviewer itself treats it as a bug or something to fix before merging, not a nit, question, suggestion or praise.
Use line 0 and file "" when the reviewer gives none.
Reply with only {"findings": [{"file": "...", "line": 0, "serious": true, "text": "..."}]}.
${FENCE_RULE}`;

export const MATCH_SYSTEM = `You decide whether a reviewer noticed one particular bug.
You get the bug, described by the fix that later removed it, and a numbered list of the reviewer's findings on the change that introduced it.
A finding matches only if someone acting on it would have found this same bug: the same faulty code and the same wrong behaviour. Being about the same file, or a general warning, is not enough. When unsure, there is no match.
Reply with only {"match": <number of the finding, or 0 for none>, "why": "<one sentence>"}.
${FENCE_RULE}`;

export const CLOSE_PLAN_SYSTEM = `A past commit was undone in today's code of a project, and none of its tests failed. You decide whether that is a gap worth closing with a new test.
It is worth it only when both are true:
1. With the fix undone, someone who uses the program or library gets something wrong: a crash, a wrong result, lost data, a feature that stops working. Being different is not enough.
2. A maintainer would want a test for it, although every test costs upkeep.
It is not worth it when the commit only changed wording, types, comments, logging, style or internal structure, when today's code no longer lets the problem happen, when the harm is trivial, or when it only shows on a system the tests can't run on (they run in Linux, without a network).
Read the code to work out what really happens without the fix. The commit's title can be wrong.
"reason": one or two sentences for the maintainer. "symptom": one sentence saying what the user sees without the fix. "how": how a test can show it, through the most public code that reaches it, with the exact input, and the result with and without the fix. Leave "symptom" and "how" empty when it is not worth it.
${FENCE_RULE}
Reply with only {"worth": true, "reason": "", "symptom": "", "how": ""}`;

export const CLOSE_DRAFT_SYSTEM = `You write one short regression test for a bug that was fixed in the past.
The test is run twice: on today's code with the fix undone, where it must FAIL because of the bug, and on today's code, where it must PASS.
Rules:
- One complete test file, in the style of the existing tests, using their helpers and fixtures where that is simplest. Usually one test, named after the behaviour.
- Run the code and check what it does, through the most public code that reaches the bug. Never read source files as text, and never check only that something was called in a certain way when a result can be checked.
- Mock only what the test can't run: the network, a terminal, a clock.
- No network, no waiting, no randomness, nothing that depends on the order of tests.
- When a previous test and its output are given, work out from the output why it did not do its job, and return the whole corrected file.
${FENCE_RULE}
Reply with only {"code": "<the whole test file>"}`;
