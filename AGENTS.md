# SWARM repository instructions

Read this file and [Architecture](docs/ARCHITECTURE.md) before editing. Identify the developer you represent and use their assigned branch.

| Developer | Branch                       | Primary files                                                                       |
| --------- | ---------------------------- | ----------------------------------------------------------------------------------- |
| Xander    | `feature/simulation-xander`  | `src/core/`, `src/utils/`, `tests/core/`, shared contracts, integration and release |
| Kunj      | `feature/gameplay-kunj`      | `src/gameplay/`, `tests/gameplay/`                                                  |
| Santiago  | `feature/rendering-santiago` | `src/rendering/`, `src/ui/`, `public/assets/`, `public/audio/`                      |

- Before each task, inspect `git status`, `git branch --show-current` and `git remote -v`, then run `git fetch --prune origin`. Fast-forward a clean branch using `git pull --ff-only` only when it can advance safely.
- Read any file. Coordinate edits outside your ownership and communicate breaking contract changes before implementation. Check existing implementations and reuse shared contracts, the Forge store and the engine loop.
- Preserve unrelated work and stage files explicitly. Never stash another developer’s changes, force-push, rewrite a shared branch or silently resolve conflicts in another owner’s code.
- Keep scope to the agreed game. Prefer a simple complete implementation and run relevant checks before claiming completion. Report unfinished behavior and known issues.
- Inspect the staged diff and commit validated slices with Conventional Commits. Push every 10–15 minutes when practical. Xander coordinates merges into `main`.
- Use a separate Git worktree per developer or agent sharing a machine. Independent clones are sufficient on separate machines.
- For Forge APIs, read the locally installed skills or use the official links in the README. Use Graphify when invoked with `/graphify`.

See [Team ownership](docs/TEAM_OWNERSHIP.md) and [Git workflow](docs/GIT_WORKFLOW.md).
