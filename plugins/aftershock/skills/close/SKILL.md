---
name: close
description: Write the missing test for a past bug fix and prove that it catches the bug. Use after a drill found gaps, or when someone wants a regression test for an old fix.
argument-hint: "[commit id of the fix, or nothing for every gap of the last drill]"
---

Write a test for each gap and prove it with the aftershock tools.

Which gaps: the fix the user named ($ARGUMENTS), otherwise those from `search_incidents` with `{"gaps_only": true}`. If there has been no drill, offer the `drill` skill instead.

For each one:

1. Call `get_incident` with its id and `for_test: true`. Read the change, and the code around it in the repository.
2. Decide whether anyone would notice the bug. If the fix only changed wording, types or tidiness, skip it and say why. The commit's title can be wrong, so go by the code.
3. Write one short test, saved exactly where the tool says. Follow its rules and the style of the tests it names. Change no other file.
4. Call `start_run` with `{"kind": "prove", "fix": "<id>", "test": "<path>"}`, then `get_run` until it is done.
5. Not proven? Read what happened, correct the test, and prove it again. After five tries, delete the test you wrote and say that the gap is still open.

Only a test that came back PROVEN counts. Never report another one as working, and never change a proven test afterwards without proving it again.

At the end, list the tests you kept, with the bug each one catches in a sentence, then the ones you skipped and why. Leave committing to the user.
