---
expect:
  workspace: /^\/work\/acme-api\/?$/
---

🐟 Recalled 2 checkpoints
Workspace: /work/acme-api

## Checkpoints

### 2026-09-30 15:32 checkpoint_a1a1b2b2
Type: decision
Superseded by: checkpoint_5e18d7d3
Use Redis for Stripe webhook deduplication with a one-day TTL.

### 2026-10-02 12:32 checkpoint_5e18d7d3
Type: decision
Supersedes: checkpoint_a1a1b2b2
Persist processed Stripe event IDs in a table with a unique index. Replays can arrive after Redis keys expire.
