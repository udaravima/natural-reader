# One guided installation

This is a proposed pilot for one customer-controlled Linux x86-64 machine.
Natural Reader stays free. The customer runs the commands and keeps control
of the machine, accounts, credentials and backups. No bookings are open
through this document.

## Agree on scope before booking

Use this outline to agree on the session in writing. Keep the completed
copy outside the repository.

> We will work together for up to 60 minutes on one fresh local installation.
> Our goal is to sign in, hear the sample story with local speech, review
> model requirements and check the backup plan. You enter all credentials.
> We will use fictional files. We will stop if the machine already holds
> an installation or if we need to change a live service.
>
> Date, time and time zone ______. Fee and currency ______. Agreed direct
> expenses ______. Payment and cancellation terms ______. If installation
> is blocked, we agree to ______. The session includes one written handoff
> by ______. Additional support requires a separate agreement.

Public hosting, production upgrades, data migration, remote administration,
ongoing monitoring and paid model setup are outside this pilot. Agree on
any change in scope before doing more work.

## Prepare together

Allow 30 minutes for preparation. Confirm the customer has a dedicated
test machine, permission to install software, enough disk space for images
and models, and a working browser. Check the [Linux prerequisites](../README.md#quickstart-linux)
and select a published release. Record the tag. Ask about the intended
number of readers and whether the customer wants chat or only speech.

Use screen sharing without remote control. Share only the relevant window.
Pause sharing before showing configuration, entering credentials or running
quickstart, which prints a generated password. Do not collect recordings,
logs, configuration files or private documents.

## Run the session

| Minutes | Customer action | Evidence |
|---|---|---|
| 0–10 | Confirm the selected release in a clean checkout. Run [installation diagnostics](MAINTENANCE.md#installation-diagnostics) if host Python is available. | Check engine, Compose, Node and port availability. Resolve blocking errors before continuing. |
| 10–30 | Run `./startup.sh quickstart` with sharing paused. Keep sign-in enabled. In another terminal in the same checkout run `./startup.sh doctor --running` if available. | Database and speech service report ready. If downloads run long, record the last completed step. |
| 30–40 | Sign in privately, then open the sample story. Select the server voice, play, pause and resume. | The customer hears narration without a browser-voice fallback. A health check alone cannot verify this. |
| 40–50 | Review memory available after startup and during narration. Compare the intended workload with the [deployment guide](DEPLOYMENT.md). | Decide whether to start with speech alone or benchmark a chat model separately. |
| 50–60 | Walk through [backup and restore](MAINTENANCE.md#backup-and-restore) and agree who will perform a restore drill. | Identify the matching database, document files and configuration, a private backup location and a restore date. |

If a check fails, record the symptom, the last successful step and a safe
next action. Leave existing services alone. Do not promise a completed
installation or call a backup verified until it has been restored on an
isolated system.

## Hand off and evaluate

Allow 15 minutes to send a private summary. Record the release, checks
passed, checks blocked, any remaining action with its owner, and the backup
and restore plan. Include the agreed support cutoff. Do not include secrets.

Keep a private worksheet with one row per session. Use an anonymous pilot
ID and one currency throughout.

| Pilot ID | Prep min | Session min | Follow-up min | Direct expenses | Fee received | Outcome |
|---|---:|---:|---:|---:|---:|---|
| ______ | | | | | | |

Add all three time columns and divide by 60. The planned total is 1.75
hours. Subtract direct expenses from the fee received and divide the
remainder by actual hours. Compare that result with the operator's target
hourly rate. Review the outcome and customer feedback before offering
another session. If the work exceeded scope or missed the target, revise
the offer or stop the pilot.
