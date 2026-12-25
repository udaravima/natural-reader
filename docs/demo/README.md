# Two projects, two files called README.md

This short tour uses fictional sites. You can try it without uploading private documents. Use a test account that can create projects. Chat needs a configured model and indexed files.

## Preview without a server account

[Open the live showcase](https://udaravima.github.io/natural-reader/) to try the two projects on GitHub Pages. You do not need to sign in or upload files.

Open `/showcase/index.html` on a build that includes the walkthrough.
For local review run `python3 -m http.server 4178 --bind 127.0.0.1 --directory public`
at the repository root and visit <http://127.0.0.1:4178/showcase/index.html>.
Select either project or both. Open each citation to check the original sentence.
All example answers are scripted. The tour has text captions, no audio or
animation, and makes no API requests. The source files, illustration, icon,
stylesheet and local font total about 63 KiB before HTTP compression.

## Standalone hosting preview

The Chromium CI job attaches a **showcase-preview** artifact for seven
days. Download it from a successful run for the commit you want to review.
Extract it into an empty directory. Its root should contain `index.html`,
`tour.js`, `tour.css`, `crossing.svg`, `favicon.svg` and an `appearance`
directory with the stylesheet, font and licence. The preview contains no
app server, service worker, credentials or deployment configuration.

To build the same files from a checkout with Node installed, run these
commands from the repository root. Choose a fresh output directory each
time. No package installation is needed for this step.

```sh
node scripts/build_showcase.mjs showcase-site
python3 -m http.server 4178 --bind 127.0.0.1 --directory showcase-site
```

Visit <http://127.0.0.1:4178/>. At phone width, switch the theme, select
both projects, open each citation and then deselect Harbor. Confirm the
Harbor answer disappears. Check the setup, sample files, deployment,
Discussions and Sponsor links before publication.

GitHub Pages serves the root of the dedicated `gh-pages` branch. A push
to that branch publishes immediately. Merging into `development` or
`master` only builds the preview.

For an approved update, use a separate checkout of `gh-pages`. Replace
only the eight files listed above with the verified artifact contents.
Inspect the diff and record the previous commit before pushing. Never
merge an application branch into the site branch. After the Pages build
succeeds, compare all eight public files with the artifact and repeat the
phone checks. To roll back, revert the publication commit on `gh-pages`
and verify the site again.

## Before you start

You can listen without setting up AI. Choose **Open sample story** on Reader home, press **Play**, then **Stop**. Use the close-document button to return home.

For project questions, set up a chat model and embeddings **before uploading**. On a default Linux quickstart with Ollama running locally, check `ollama list`. If needed, download the default embedding model and a chat model that supports tool calls. For example, if your machine can run Gemma 4 E4B:

```bash
ollama pull nomic-embed-text
ollama pull gemma4:e4b
```

Skip models already available. If using a different provider, check [model configuration](../../.env.example). Chat and indexing can use different providers.

## Find the right file

1. Download the three Markdown files in [harbor](harbor/README.md), [hill](hill/README.md) and [revision](revision/README.md). Keep them in separate folders with their original filename. A repository checkout already has all three.
2. In **Library → Projects**, create **Harbor** and **Hill**. Open each project, choose **Documents → Upload files**, select the corresponding file and confirm **Upload 1**. Wait for **Indexed** before asking a question.
3. On Reader home, choose **From Library → Hill → README.md**. Read the first line aloud. It should mention the observatory. Switch to Harbor and you should hear about the lighthouse.

## Check the answer against the source

When both files are indexed, open Harbor and choose **Ask about this project**. If the chat asks for a model, select one under **Model** in the sidebar. Confirm **Project: Harbor**, then ask *How often does the lighthouse flash?* Under **Sources**, select **p. 1** beside the filename to open the passage. The document says twice every 30 seconds.

For a longer reply, ask for a visitor briefing based on the same document. Reopen the chat while it is writing and check the saved text. If a document tool ran, expand its line to see the result. With steering enabled in your build, type *Make it two sentences* and choose **Steer now**. Check that the partial briefing is still visible and the correction appears once.

Start a fresh chat, choose **All library documents** and ask *Compare the flash patterns of the harbor lighthouse and hill observatory. Cite both sources.* Check that the second pattern is three flashes every 45 seconds. A fresh chat keeps the earlier answer out of the comparison.

## Verify a change

In Harbor, open **Reviews, snapshots and storage** and create a snapshot called **First watch**. Select **More actions → Upload new version** on the Harbor file and choose the file in **revision**. Open the version count, choose v1 and v2 and select **Compare text**. The key changed hands from the harbor master to the night keeper. The signal stayed the same.

For a two-person review, use a separate contributor account to submit the revision from its library for review. The owner can compare the proposed text and approve it. The contributor cannot approve their own change.

After the tour you can remove the two test projects and any demo uploads you no longer need.
