# Natural Reader v2.27.0 — Interactive Python playground

## Try a small exercise

In **Library → Projects**, preview a Python file and choose **Open Python playground**. Edit the temporary copy and choose **Run Python**. The preview never runs a file automatically. **Stop** ends a run and **Reset copy** restores the original text. Closing the preview discards edits.

- Select up to eight trusted Python helpers from the same folder or its subfolders, up to 512 KiB combined. Each multi-file run checks access and versions online. Exercises requiring separate data files still need a local Python environment.
- Choose **Save Python for offline use** to store about 13 MB of runtime files on this browser. Keep the preview open to run a single script offline. The runtime cache excludes project files and output. Use **Remove offline Python** to clear it.
- With Chat access, choose **Review error for chat** to edit a suggested question. Opening the draft closes the preview and saves the question on the device. Chat starts without project files selected. Only **Send** submits the message to the selected model. Normal chat privacy and usage settings apply.

## Experimental limits

**Run only code you trust.** Python runs in a disposable browser worker on your device. Each tab runs one script at a time with a 10-second timer after startup. There is no hard memory limit. A large program can freeze or close the tab. Physical phone memory pressure remains unverified.

Use HTTPS for offline storage. A browser that cannot confirm isolation will decline to run Python. The interpreter includes the bundled standard library. Interactive input and package installation are unavailable.

## Upgrade from v2.26.0

1. Verify a backup using the [maintenance guide](../MAINTENANCE.md#backup-and-restore).
2. Follow the [upgrade guide](../MAINTENANCE.md#upgrading-to-a-new-release), rebuild the frontend and reload open tabs. Serve all generated assets including the runtime modules, WebAssembly, standard library ZIP and Python notices. No database migration, configuration change or reindex is required. Schema 047 and extension 0.3.1 remain compatible.
3. Check the version in Settings. Run a trusted sample such as `print(6 * 7)` and confirm the output is `42`.

## Rollback

Save any edits you need elsewhere. Remove offline Python in each browser if desired, redeploy v2.26.0 and reload open tabs. No schema downgrade is needed. A server rollback does not remove browser caches or saved chat drafts.
