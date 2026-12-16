# Gharaway PMS

## How changes are made
- Never commit to `main`. Every change goes on its own branch, through a pull request, and is merged only after the checks pass.
- Merge the open pull request before starting the next change, and start the new branch from the updated `main`.
- Run `npm test` in `backend/` and `npm run build` in `frontend/` before opening a pull request.

## Never commit
- `.env`, anything in `backend/data/`, guest names or phone numbers, door codes, the Wi-Fi password. Use made-up data in tests and examples.

## Careful
- Airbnb writes may be live (`REPULL_WRITES_DRY_RUN=false`). Tests must use the fake servers in `backend/scripts/`.
- The Repull plan allows 1,000 API calls a month.
- Only one copy of the app may run at a time, or guests get messages twice.
- All listings are one physical place: at most one booking a night.
