// Copy for the welcome page (src/pages/WelcomePage.tsx): what the app does and why it matters.
// Plain data so tests can read it without a browser.

/** The one-paragraph answer to "what does this app do?", shown first on the page. */
export const WELCOME_TITLE = 'Search any amount of data, over any time range, and deliver all of it.';

export const WELCOME_LEAD =
  'Backfilling a new tool, migrating to Cribl Lake or off Splunk, Exabeam, Datadog, Elastic and other tools, answering an audit or rebuilding a SIEM after an outage can mean searching months or years of data, often terabytes or petabytes spread across Lake, Lakehouse, S3 and other federated sources. One search that big runs for hours, hits row limits and can time out before it returns. Chunker turns it into many small searches that each finish quickly. You choose how to split it: by time window (minutes, hours, days or weeks) or by how many results each search should return, or let it measure the data and recommend a size. It runs them in parallel on Cribl, now or on a schedule, retries and re-splits what fails, checks every count, and delivers the results to Cribl Stream, Cribl Lake, Lakehouse or up to five destinations at once.';

export const WELCOME_WHY: Array<{ title: string; body: string }> = [
  {
    title: 'Finishes what one big search cannot',
    body: 'Each chunk is small enough to finish quickly and stay under the row limit. Chunks sit back to back, so nothing is missed and nothing is read twice. Size them by time window, or by how many results each should return.',
  },
  {
    title: 'Start it, then go to your meeting',
    body: 'A script needs watching: it may break, or stop and wait for input. Chunker tells you what it is doing now, what it does next, and whether it needs you, so you can leave it running. Chunks run several at a time, failures are retried, and runs can start on a schedule or from a saved template. Everything runs on Cribl, so closing the browser does not stop a run. It finds how many parallel searches at a time actually move the most data, restarts searches that stall, and recommends a faster approach (with the reasons) when an export is big. When it finishes, a Cribl notification target (System Messages, Slack, email, PagerDuty, a webhook) gets a short summary of the run a minute or two later, and Logs shows every search it ran and every alert it sent. The run page lists what it handled by itself (retries, splits, slow-downs) and the one place it waits for you, if any.',
  },
  {
    title: 'Proves the data arrived',
    body: 'Every chunk\'s count is checked. Stage the results in a Lake cache first, compare its totals with the source, then deliver once to up to five destinations in any mix. Several datasets can go into one run. Recount later to see which windows gained events that arrived late.',
  },
];

export const WELCOME_STEPS: Array<{ title: string; body: string }> = [
  { title: 'Sources: pick the data', body: 'Start from a goal, or write one query over one or more datasets: Lake, Lakehouse, S3, a Generic HTTP API (the app passes each chunk\'s time range to the API) or any federated source Cribl Search can read. To migrate (under development), pick the tool: Splunk (Cloud or Enterprise, or archived buckets on S3), Exabeam, Grafana (Loki, Prometheus, Tempo), Elastic, Datadog, Databricks, Cortex XSIAM, or any API (New Relic, Sentinel, LogScale, OpenSearch, Graylog, Jaeger, or your own endpoint). Connect once and the app sets up the Cribl side (the sign-in stays in Cribl\'s provider); then type the search in the tool\'s own language, such as SPL.' },
  { title: 'Processing: plan the chunks', body: 'Every section of New run has its own Easy | Expert switch, and the app remembers each one. In Easy, the default, the app measures the data, picks the chunks and says why: the results limit, an API\'s most events per call, the size of a retry or the search time. Expert lets you set a time window or a target number of results yourself. Easy never hides a choice you made in Expert: it lists it.' },
  { title: 'Run the chunks', body: 'Chunks run in parallel on Cribl Search, or as Collector runs in Stream for Stream Replay, now or on a schedule, with retries. While a run goes you can change it from the top of its page without stopping anything: Pause and Resume, Parallel searches (how many run at once) and Pacing (the size of the chunks still to come, waiting for each one and the pause between them). Controls opens all of them in one panel (parallel searches, pacing, run control), with Auto or Manual, why the run goes at its speed, and what else is searching in Cribl Search. Running searches always finish first, and nothing is searched twice or skipped.' },
  { title: 'Validate', body: 'Optionally collect everything in a temporary Lake cache and compare its totals with the source before anything is delivered.' },
  { title: 'Destinations: deliver and notify', body: 'Stream Replay (a Collector in Stream reads each chunk from S3, a Cribl Search S3 dataset or Cribl Lake, no search, with a guide to the AWS setup) or Send to Stream (both check the Worker Group has room and slows down when Stream backs up), export to Lake or Lakehouse, or deliver the cache to several destinations. A source partitioned only by day, such as Amazon Security Lake, can be rewritten by hour, each event under its own time, so later searches read less. A notification goes out when the run ends.' },
];
