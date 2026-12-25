# The site

An [Astro](https://astro.build) site with a page for every suburb and region, and one map that they all share. Cloudflare serves the pages as plain files; a small Worker handles old links, address search and parts of data files.

| Folder                                   | What's in it                                                                                                   |
|------------------------------------------|----------------------------------------------------------------------------------------------------------------|
| `src/pages`, `src/components`, `src/lib` | the written pages, made when the site is built                                                                 |
| `src/engine`                             | the map: downloads suburbs, draws the dots, knows the past. No interface. `format.js` describes the data files |
| `src/map`                                | the interface around it: the panel, search, filters, history                                                   |
| `worker`                                 | the Cloudflare Worker                                                                                          |
| `data`                                   | turns `results/` into the map's data files                                                                     |
| `scripts`                                | builds the site, previews it, makes the share pictures                                                         |
| `tests`                                  | see below                                                                                                      |

## Work on it

```sh
npm ci
pip install -r data/requirements.txt
data/update.sh <clone of this repository> <state folder> <data folder>   # makes the data and builds the site into dist/, about a minute
NBN_DATA=<data folder> npm run preview                                   # http://127.0.0.1:8600
NBN_DATA=<data folder> npm run build                                     # only the site, after changing its code
```

The state folder is `state/state.tar` from the R2 bucket, unpacked. It holds everything each address has said since 2023, so that git's history doesn't have to be read again.

## Test it

```sh
npm run check
node --test tests/worker.test.mjs
python -m pytest tests/test_data.py
SITE=http://127.0.0.1:8600 node --test --test-force-exit tests/browser.test.mjs   # needs a preview and Chrome
```

## How it's updated

`.github/workflows/site.yml` runs whenever the updater (`auto.yml`, about hourly) has saved new results, while the repository variable `PUBLISH_SITE` is `true` (`SITE_CHECK` holds the Worker's own workers.dev address, where each update is checked):

1. `data/checks.py` adds the checks made since the last run to the saved history.
2. `suburbs.py`, `files.mjs`, `areas.mjs`, `past.py` and `totals.mjs` build all the data files.
3. `check.mjs` stops the run if anything doesn't add up, or if suburbs or addresses have gone missing.
4. `scripts/build.mjs` gives every data file a name with its version in it, and builds the pages.
5. `publish.mjs` uploads the new data files, then the pages, checks that the site works (or goes back to the version before) and saves the state.

If a run fails, it opens an issue, unless one is still open.

A data file never changes once it's published, so browsers keep it for good, and `npx wrangler rollback` takes the data back along with the pages. Replaced files are deleted after 30 days.

**Going back:** first set `PUBLISH_SITE` to `false`, or the next run publishes again. Then either `npx wrangler rollback` for the version before, or, in Cloudflare's dashboard, delete the Worker route `nbn.lukeprior.com/*` to put the old site back.

If a run stops because "far more changed than usual" and that's right (the first run ever, or after a few days without one), start it by hand with *force*. `state/state-0.tar` to `state-3.tar` in the bucket are weekly copies of the saved history.

It needs the secrets `CLOUDFLARE_SITE_TOKEN` (Workers Scripts: edit, Workers R2 Storage: edit) and `CLOUDFLARE_ACCOUNT_ID`.

Share pictures are made by hand now and then: `node scripts/pictures.mjs <site> <folder> <paths.json>`, then upload the folder to `v3/share/` in the bucket. A page without one uses `og.png`.
