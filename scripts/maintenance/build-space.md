# Incremental build storage

Install `build-space.py` as `/usr/local/sbin/norivideo-build-space` owned by root with mode 0750. With `/data` mounted, create `/data/norivideo/build-work` as root with mode 0700. Initialize its `retained.json` **once** with the three verified release directory names in descending success order. The three transition builds in `LEGACY` remain under `/var/tmp`. Never overwrite the state on upgrade. The old `/opt/norivideo/builds` path has separate housekeeping and must not be used here.

For each new incremental release run `python3 scripts/maintenance/prepare-build-space.py "$NEW_RELEASE_DIR"` after local script generation and before `validate.py before` and upload. The adapter checks the original tool hashes, redirects the new build to the data mount, resolves the previous retained dependency tree, and attaches rotation to the successful internal audit hook. It does not change existing release directories. For releases already generated with these paths, the check is idempotent. An operations-only commit under `scripts/maintenance` is not part of a frontend source patch. Validate the deployed scripts separately and preserve collaborator edits.

Only issue `success` or `finish` after confirming the new release, public resources, `post.log`, live containers and worker. A rollback, failed build, abandoned staging directory or arbitrary timestamp must never advance the list. Run `norivideo-build-space plan NAME` for a read-only preview. `accept NAME` is idempotent for the current version. If a rotation check fails after a successful audit, inspect the state and rerun the plan before retrying. Never retry a rollout to fix housekeeping. If interrupted after the state update, inspect the audit and remaining files manually. Only `app/node_modules` and `app/payload/.next/cache` of the fourth successful build are eligible. This policy does not prune images, backups, sources, volumes or other teams' workspaces.

Run `norivideo-build-space watch` at 15 minute intervals. It reports `df`-style usage and logs warnings at 80% and critical messages at 90% for `/` and `/data` via the local `norivideo-build-space` syslog tag. No external notification is sent.

## Daily maintenance upgrade

Install the matching `build-space.py` before updating `scripts/disk-maintenance.sh`. Verify `norivideo-build-space protected` lists the three accepted versions and compare their release directories and rollback images. The daily task holds the same lock as acceptance and excludes those names even if newer failed builds are present. An inconsistent state or missing data mount stops cleanup. If rolling back the monitoring helper, keep the guarded daily task disabled until the pair is compatible. The previous timestamp-only script does not honor these exclusions.

`watch` sends a critical local log and exits nonzero if `/data` is absent, shares the root filesystem, or cannot be read. It never attempts to mount a device or remove files.

Run `python3 -B scripts/maintenance/test_build_space.py` to verify the retention rules without Docker or production access.
