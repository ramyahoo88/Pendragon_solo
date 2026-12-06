# Cloudflare publication

The public app is `https://solo-table.pages.dev/games/pendragon/`. Its matching offline download is `https://solo-table.pages.dev/downloads/pendragon`.

Build from the repository root:

```sh
node build.mjs
node cloudflare/build.mjs
```

`cloudflare/dist/_worker.js` embeds the exact distributed HTML and serves both URLs. Other paths forward to the immutable preceding production deployment pinned in `deployment.json`. Keep that deployment available; it supplies the rest of Solo Table, including its catalog and downloads.

Publish to the existing `solo-table` Pages project using the Direct Upload API: include the generated `_worker.js`, an empty asset `manifest` (`{}`), and the pushed source commit SHA. A branch other than `main` creates a preview; `main` publishes to production. Check the current production deployment before publishing. When replacing this same Pendragon worker, retain its verified upstream so other games follow the same route. If another site update has gone live, reconcile it and pin the current deployment before publishing.

Verify the preview before publishing: the app and offline download must contain identical HTML; the Raid setup must have no Battle preselection; landings and Plunder must precede the Battle prompt; pending choices must survive reload. Check that the catalog and another companion remain available through the pinned deployment.
