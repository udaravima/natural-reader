# Natural Reader v2.27.1 — Find the Python playground

## Open the editor

- **Without a file**, choose **Python playground** on the Reader welcome screen or **Library → Playground**.
- **In a course project**, choose **Playground** beside a Python file in **Documents**, or open the project's **Playground** tab and select the script by its full path.
- **In the Reader**, open a Python file and choose **Run Python** on the toolbar. You can also choose or drop a local `.py` file, or follow a link to one inside an open Markdown folder.

Opening the editor does not run code. Review the temporary copy and select any trusted helper modules. Choose **Run Python** inside the editor to execute. Leaving the editor or switching scripts discards edits. The original file stays unchanged.

The playground remains experimental. Run only small scripts you trust. A run has a 10-second timer after startup and no hard memory limit. Large programs can freeze the tab. Offline execution still requires an open preview or editor and a saved runtime. Project helpers require a connection.

## Upgrade from v2.27.0

1. Verify a backup using the [maintenance guide](../MAINTENANCE.md#backup-and-restore). Copy any temporary edits you want to keep before reloading.
2. Follow the [upgrade guide](../MAINTENANCE.md#upgrading-to-a-new-release), rebuild the frontend and reload open tabs. No database migration, configuration change or reindex is required. Schema 047 and extension 0.3.1 remain compatible.
3. Check Settings for v2.27.1. Open **Library → Playground**, run the example and confirm it prints `Hello, Python!`.

## Rollback

Redeploy v2.27.0 and reload open tabs. No schema downgrade is needed. To reach the editor on that version, use **Projects → Documents → Preview → Open Python playground** on a Python file.
