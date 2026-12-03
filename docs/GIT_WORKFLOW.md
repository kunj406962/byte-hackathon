# Git workflow

```sh
git clone https://github.com/kunj406962/byte-hackathon.git
cd byte-hackathon
git status
git branch --show-current
git remote -v
git fetch --prune origin
git switch --track origin/feature/simulation-xander  # use your assigned branch
pnpm install --frozen-lockfile
pnpm dev
```

Use `feature/simulation-xander`, `feature/gameplay-kunj` or `feature/rendering-santiago`. If you already have the local branch, use `git switch <branch>`. A clean branch can catch up with its upstream using `git pull --ff-only`. If it diverges, stop and coordinate with the branch owner. Use separate worktrees if multiple developers or agents share one checkout.

Every 10–15 minutes when practical, validate and push a coherent slice. Run `git add <specific paths>` and inspect `git diff --cached` before a Conventional Commit such as `feat(simulation): add nutrient feeding`. Use `git push` on the tracking branch. Keep secrets, dependency folders, builds and temporary files out of commits.

Open small PRs into `main` with purpose, affected files, checks, limits and dependencies. Xander integrates passing slices. Fetch and merge `origin/main` into feature branches at the checkpoints. Coordinate conflicts with the file owner. Preserve unpublished local work and published history. Never force-push.

| Minute  | Checkpoint                                        |
| ------- | ------------------------------------------------- |
| 0–10    | Repository setup and shared contracts             |
| 10–45   | Parallel development with mock arena and controls |
| 45      | First integration of working slices               |
| 90      | Integrate feeding, combat and tactical controls   |
| 120     | Complete and verify a playable match              |
| 120–150 | Visual polish, balance and stretch features       |
| 150–160 | Feature freeze and stabilization                  |
| 160–170 | Production build and deployment                   |
| 170–180 | Rehearsal and submission                          |
