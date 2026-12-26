# Natural Reader v2.28.0 — Learn and Code

## Try the workspace

- Open **Library → Playground** for a temporary script or start a fresh workspace in another tab. Edit with syntax highlighting, line numbers, search and undoable Python formatting.
- In a course project, open a Markdown, text or PDF lesson from **Documents** and choose **Learn and Code**. Listen while editing. Narrow screens switch between **Lesson** and **Code**.
- Open a starter module and select a trusted test script alongside the data it needs. **Run tests** uses the edited module. Hints are local. Reveal a matching solution only when you want to compare.
- Choose **Run with trace** to replay up to 200 events or 128 KiB of recorded steps. Inspect changing variables, repeated lines and selected binary inputs. Recording can slow execution.
- **Save and autosave draft** is optional for project scripts. Code and self-reported progress stay in plain text on this browser after sign-out. Use a private device. Download important edits and clear drafts on shared devices.

## Experimental limits

Run only small programs you trust. Each run starts a new browser interpreter.
On one Android phone, small offline runs took about 22 seconds including startup. Execution has a
10-second timer after startup and no hard memory cap. Large programs can
freeze or close a tab. Offline runs require a saved runtime and an open
workspace. Formatting loads separately on first use. Selecting project
helpers and data requires a connection. Select at most eight files totaling
512 KiB. See the [playground guide](../USER_GUIDE.md#python-playground).

## Upgrade from v2.27.1

1. Verify a backup using the [maintenance guide](../MAINTENANCE.md#backup-and-restore). Copy temporary edits before reloading.
2. Follow the [upgrade guide](../MAINTENANCE.md#upgrading-to-a-new-release). Update the backend for CSV attachments and rebuild the frontend from the lockfile. Serve all generated assets, including the formatter worker, WebAssembly files, `python-notices.txt` and `playground-notices.txt`.
3. Reload open tabs and verify v2.28.0 in Settings. Open **Library → Playground**, run the example with trace and check the output. Upload any CSV fixtures skipped by earlier versions.

No database migration, reindex or configuration change is required from
v2.27.1. Schema 047 and browser extension 0.3.1 are unchanged.

## Rollback

Download saved drafts before reverting. Redeploy both components from
v2.27.1 and reload open tabs. No database downgrade is needed. The previous
version lacks draft recovery, the lab controls and CSV upload support.
Rolling back does not erase drafts stored by this version.
