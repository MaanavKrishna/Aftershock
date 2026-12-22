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
