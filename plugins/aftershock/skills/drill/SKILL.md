---
name: drill
description: Bring back this repository's own past bugs, one at a time, and find which ones no test would notice. Use when someone asks what their tests would miss, whether an old bug could come back, or for a drill.
argument-hint: "[how many past fixes to try]"
---

Run a drill with the aftershock tools and report what it found.

1. Call `start_run` with `{"kind": "drill", "limit": N}`. N is the number the user gave ($ARGUMENTS), otherwise 10. It needs Docker. If Docker isn't running, say so and stop.
2. Call `get_run` until it is done. The first run installs the project, so it can take several minutes. Tell the user once that it is running, not every time you check. If they want it ended, call `stop_run`.
3. For each gap, call `get_incident` with its id and read what the fix changed. Sort the gaps into:
   - **Worth a test:** without the fix, someone using this software would get something wrong.
   - **Not worth one:** only wording, types, comments or tidying, or something that can't show on this system. Expect most gaps to be here.
4. Report in plain words:
   - how many old bugs were brought back, how many something noticed, and how many of those only their own test noticed
   - each gap worth a test: what a user would see, and the fix's id
   - the rest in one line, with the count

Never say the code is safe, and never turn the counts into a score. A drill only covers bugs that were fixed before.

Then offer to write the missing tests with the `close` skill. Don't write any before the user says so.
