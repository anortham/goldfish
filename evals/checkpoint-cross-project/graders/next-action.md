---
type: llm
focus: mock_calls
---

PASS if the agent saves a checkpoint in /work/client with a concrete next action about parsing the cursor.
FAIL if it writes to /work/api, omits the next field or records only finished work.
