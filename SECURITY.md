# Security

## Reporting

Report a vulnerability privately with GitHub's **Report a vulnerability** (Security tab of this
repo), not in a public issue. Include the version and steps to reproduce. The authors are
community maintainers, so expect a best-effort response.

## What the app can touch

Chunker runs inside Cribl with the permissions listed in `config/policies.yml`. Each grant
is described in the README's Permissions section.

- **Search:** it runs and cancels its own search jobs. It creates and deletes its own cache
  datasets (`SearchChunker2_Cache_*`), and creates the Lake and Lakehouse datasets a run exports to.
  It can request a Lakehouse engine (it never deletes or resizes one), create its own Generic HTTP
  providers and datasets (`chunker_*`) for migrations, saved searches for alerts
  (`chunker_alert_*`), and notification targets when you create one. It deletes a dataset only
  after you type its name.
- **Stream (only for Stream Replay or a run that routes to Stream):**
  - It adds and removes its own Collectors, Event Breaker rulesets, Routes, Output Routers and Lake
    Destinations (`chunker_*`). It removes them only once someone approves the cleanup.
  - It can turn on the `in_cribl_http` Source.
  - It commits only its own files and deploys the Worker Group: for Send to Stream only when you
    press *Commit and deploy* after reviewing the diff; for Stream Replay at Start, which you
    approve; and for an approved cleanup.
  - It changes a Worker Group's size only for *Scale up for this run*, and puts it back.

  Cribl policies can't limit writes to an id prefix. So the outputs grant is broader than the app
  uses, and the code refuses any other id (`assertAppId`).
- **Secrets:** the app stores no credentials. Alerts go through Cribl notification targets, and data through Cribl Destinations, so their credentials stay in Cribl.

## Supported versions

Only the latest release is supported. Older releases are deleted.
