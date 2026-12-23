Chunker runs one KQL query over a long time range as many smaller searches, called chunks, so each search
stays under a data source's row limit. Chunks are back-to-back windows with no gaps or overlaps. Runs execute
on Cribl, keep going when you close the browser, and can deliver their events to Stream, a Lake cache, or a
Lake or Lakehouse dataset.

New here? *Welcome*, at the top of the menu, shows what the app is for (the app opens on it until you choose
*Don't show again*, then on *New run*; choose *Show at startup* in the same place, or tick *Show this page
when the app starts* at its foot, to bring it back), with an interactive example run you can change. [How each
delivery moves data](#how-it-flows) below has an animated diagram for every delivery; pick its size (S, M, L,
Full width), drag the width slider beside them for any size between, or choose *Minimize*, and the app
remembers it. On New run, Welcome and a run's page, *Pop out* moves the diagram into its own window that keeps
updating; *Back to the app*, or closing that window, puts it back (allow pop-ups for your Cribl page if
nothing opens). Choose *Take the tour* above, or *Tour* in the menu, for a walk through the real screens: each
step opens its page, dims the rest around what it points at and puts a short card beside it (*Back*, *Next*,
*Skip tour*; Esc ends it). In preview mode it fills in a Stream Replay run and opens a made-up run's page.
Moving between New run's steps always puts the step's header just below the pinned bar, with the keyboard
focus on it; a blocked *Next* shows why at the top of the step and puts you on the first field to fix. Point
at any small **?** in the app to see what that area does. Every page is checked against the WCAG 2.1 AA
accessibility rules in light and dark (1.3.147): buttons and diagram boxes are named by the words they show,
and links in this Help are underlined. The goal tiles and the time fields' day calendar work from the keyboard:
arrow keys move, Space or Enter picks (1.3.152).

## What you can do

- **Search a long range without hitting limits.** Split months of data into chunks that each fit the row
  limit, run a few at a time, and retry the ones that fail.
- **Stream Replay.** Replay archived data through Cribl Stream: a Collector in a Worker Group reads each
  chunk's window (a saved Collector, a Cribl Lake dataset or an S3 bucket) and Stream sends it to a
  Destination or through its Routes. No search runs.
- **Send to Stream.** Search each chunk and send the results to a Stream Worker Group with `| send`.
- **Collect, check, then deliver.** Stage every chunk in a temporary Cribl Lake dataset, verify the totals,
  then deliver once, with no duplicates, to one or more destinations at the same time.
- **Export to a dataset you keep.** Write events to a Cribl Lake dataset or a Lakehouse (Search) dataset,
  existing or new, with exact per-chunk counts.
- **Migrate to Lakehouse.** Copy a Cribl Lake or Amazon S3 dataset into a Lakehouse dataset, chunk by chunk,
  creating the engine and dataset if needed.
- **Migrate from Splunk.** Copy data out of Splunk Cloud or Splunk Enterprise through Splunk's search API, one
  call per chunk or a search job read page by page, or from archived buckets on S3. On Splunk Cloud, data
  archived in DDAA can be restored first. See [Migrating from Splunk](#splunk).
- **Re-partition by hour.** Rewrite a source partitioned only by day, such as Amazon Security Lake, into a
  Lake dataset partitioned by hour, with each event filed under its own time.
- **Summarize a long range.** Run an aggregation over a long range as a chunked run, or build a summary from a
  dataset's fields.
- **Explore datasets.** See every Search dataset's fields, types and top values, search it, set up Dataset
  Intelligence, and delete datasets you created.
- **Manage search jobs.** Open any search job in the app: results, events, fields, rerun read-only, and search
  its results with `$vt_results`.
- **Send several datasets at once.** Pick more than one dataset and every chunk reads them all in one search,
  so their events go to the same destination together.
- **Schedule runs.** Start a run later, or repeat one every few hours, days or weeks over the period that just
  ended. Keep as many schedules as you need.
- **Get help with the query.** Query tips flag slow or risky syntax and fix it in one click, and *Ask Chunker*
  (Cribl AI Copilot) writes queries from plain English and recommends how to replay or export the data.
- **Pause and resume.** Pause a run to stop new chunks starting, and resume it later from where it stopped.
- **Run on Cribl.** A server-side engine drives every run once a minute with the app's approved permissions.
  Several runs can go at once.
- **Reuse a setup.** *Save as template* keeps a run's settings under a name; start new runs from it on the
  Templates page or in New run.
- **Catch late data.** Recount every chunk some minutes after the run ends and see which windows gained
  events.
- **Keep a copy.** *Continuous Copy* keeps a Lake or Lakehouse dataset copied from another, window by window
  as new data arrives, catching up on the past first if you like.
- **Benchmark a source.** *Benchmarks* copies a source into Lake and Lakehouse, times the same plain-language
  searches on each and writes a report at three levels, with PDF, CSV, Markdown and JSON exports.
- **See and clean up what the app made in Stream.** *Stream map* draws the app's Routes, Destinations,
  Collectors and rulesets beside what links to them, and its inventory removes the unused ones and can put
  them back. *Cleanup* lists Lake, cache and alert left-overs.
- **Bring back a deleted run.** *Runs > Archive* keeps a copy of every deleted run to restore or export.
- **Watch a run in pictures.** *Visualizations* and a run's *Flow* tab draw it as trains, bands, a chunk
  calendar, a conveyor or a 3D river.
- **Play while it runs.** The *Arcade* has six games fed by a real or pretend run: Chunkalicious, Chunk
  Breaker, Chunkman, Chunkeroids, Chunkaga and a Replay challenge, with the run's status and controls on top.
- **See the engine's health.** The Health page shows when the engine last worked, its API calls and errors by
  area, and what each waiting run is waiting for.

## How each delivery moves data {#how-it-flows}

A run goes through up to six steps: pick the data, plan the chunks, run the searches, validate (check the
counts), deliver, and notify. Validate is there only when the run validates (Verify counts, a Lake cache or a
tagged export); without it the diagram has five, and a chunk that hits the row limit or drops events shows on
the search step instead. What happens at the check and delivery steps depends on the delivery you choose. Each
diagram below plays an example run with made-up data (nothing touches your Cribl data); click a step to read
what it does. New run shows the same diagram for the run you are setting up, and every run page shows it live.
The Notify box (all of it, wrapping onto more lines when it is long) says when the run notifies and what each
target gets: email to its recipients, a Slack message, a PagerDuty incident, a webhook call, an Amazon SNS
message or a message in the Cribl bell.

### Cribl Lake cache: collect, check, then deliver {#flow-lake}

Best when the totals must be proven before anything lands, or when one read should feed several destinations.

::delivery{method=lake}

::flow-demo{method=lake}

### Stream Replay: a Collector in Stream {#flow-collect}

For replaying archived data through Stream when no search is needed: each chunk is one Collector run in the
Worker Group, and Stream sends the events on (see [Stream Replay](#stream-replay-collector)).

::delivery{method=collect}

::flow-demo{method=collect}

### Direct to Stream {#flow-direct}

Fastest search-based way to Stream: every Search executor sends in parallel, and Stream routes the events
wherever they need to go (Lake, Lakehouse, a SIEM or any other Destination). New run checks the Worker Group
has room, and the run slows down when Stream backs up (see [Stream capacity](#stream-replay)).

::delivery{method=direct}

::flow-demo{method=direct}

### Export to a Lake dataset {#flow-export-lake}

Keeps the events in a Cribl Lake dataset, new or existing, with exact per-chunk counts from the event tags.

{#export-pacing} **Export pacing.** Heavy exports side by side can make Cribl Search drop searches (*Error
running search: Unable to connect to host*). By default an export runs one chunk at a time: the next starts
only after the last search has finished, plus a 10-second pause (60 seconds before 1.3.80), and recommended
chunks hold at most 500,000 events. Settings > *Export pacing* has the defaults; New run (Expert, How it runs)
and *Pacing* on the run page change them per run. Every export waits for each chunk unless the run turns it
off, also Run again of an older run; turning it off is saved with the run. When Cribl drops a search or it
times out, the run drops to one search at a time on its own, and a chunk that times out twice is split in half
by time before its next attempt. A chunk whose search runs a Cribl Search worker out of memory (*Last few GCs*
in its error) is split in half at once, for any delivery, and its halves are split again if they run out of
memory too, down to the smallest chunk size. *Retry*, *Retry failed* and *Re-run failed* split such chunks the
same way instead of running the same window again. If chunks still fail, make them smaller: a view that
expands every record can be heavy even at 100,000 events.

{#export-resume} **Resume a chunk that fails part-way.** Lake can't delete events. With tags on and an *Event
ID field* (a field unique per event, such as CloudTrail's `eventID`; Test query suggests one), Chunker counts
what the failed attempt wrote, waits until two counts 30 seconds apart agree, and the next attempt writes only
the rest (`join kind=leftanti` on that field), so nothing is written twice. A Cribl join reads at most 50,000
events from its right side, so a chunk whose failed attempt wrote more than 40,000 is split into parts by
event ID (*part 2 of 4*), each skipping its own share. Without the field, Chunker reads one event the failed
attempt wrote and picks a field unique per event from it (such as `eventID` or `uuid`); only when none is
there does a retry write the chunk again, and the Validation tab reports the duplicates with a query that
excludes them; without tags, the chunk waits for you.

::delivery{method=export-lake}

::flow-demo{method=export-lake}

### Export to a Lakehouse dataset {#flow-export-search}

Migrates Lake or S3 data into Lakehouse, creating the engine and dataset if needed.

::delivery{method=export-search}

::flow-demo{method=export-search}

### Search only {#flow-search}

Runs the searches and keeps the results in Cribl Search history, for summaries and investigations that send
nothing.

::delivery{method=search}

::flow-demo{method=search}

## Preview mode {#preview-mode}

*Preview mode* in the menu lets you try the whole app with made-up data. Nothing runs in Cribl or Splunk and
nothing is saved in your workspace: every call the app would make goes to a pretend Cribl in your browser.
Everything is set up as if it were perfect: Splunk Cloud is connected (with DDAA restores), so is every other
tool, and there are sample Lake, S3 and Lakehouse datasets, a Stream Worker Group and notification targets.
Test query, Recommended chunks, Splunk's index list and the restore steps answer with believable results, runs
finish in a minute or two, a DDAA restore is ready in seconds, and counts always add up. Alerts are shown but
never sent, and Ask Chunker isn't available. The sample datasets have familiar names (`firewall_logs`,
`web_access`, `dns_logs`, `windows_security`, `okta_auth`, `cloudtrail_archive`); the app's own connection
datasets (`chunker_…`) are hidden from the lists. Cancel and Delete in Jobs and logs work, running searches
too. A banner that stays at the top of every page, **PREVIEW MODE: made-up data, nothing is real**, and an
orange frame around the app say you are in preview, with *Start over* (back to the sample setup, starting from
Welcome) and *Leave preview*. Preview runs stay in that browser tab until you leave preview or close it; your
real runs and settings are untouched.

## Pages

The menu has three groups (1.3.151): your runs (Welcome, Runs, New run, Schedules, Continuous Copy,
Benchmarks), your data (Datasets, Jobs and logs, Stream map, Cleanup) and extras (Visualizations, Arcade),
with Ask Chunker, Health, Settings, Help and Tour at the foot. An address the app doesn't know opens *Page not found* (1.3.151) with *Go to Runs* and *Open Help*;
before, it showed the Runs page as if the link were right. `/runs` opens the Runs list.

### Runs {#page-runs}

The home page. Cards show runs going now (and chunks left), runs that need attention, Lake cache runs ready to
send, and events moved. *Start from a goal* lists nine common jobs (Stream Replay, first as the fastest way to
move data, then Search a long range, Collect, check, then deliver, Summarize a long range, Send to Stream,
Export to a Lake Dataset, Migrate to Lakehouse, Keep a copy, Re-partition by hour), each opening New run with
the delivery chosen, and *Migrate from another tool* is one tile (one button on the Runs list): pick it, then
the tool on the next step (Splunk, Exabeam, Grafana, Elastic, Datadog, Databricks, Cortex XSIAM, Any API). A
migration chooses where the data comes from, not where it goes: step 3 offers every delivery (a Lake dataset
to start with, Lakehouse, Stream, a Lake cache or Search only). On New run, and in Welcome's How it works, the
goals are tiles that say which delivery each one uses; picking one explains it underneath: what it does, why
you'd choose it, what to watch for and what is left afterwards. The Delivery choice and Welcome's example run
show the same explanation. The table lists every run with status, progress, delivery, time range and events.
Filter by text or status, open a run, use the row menu to run it again, use the trashcan on its row, or select
runs and choose *Delete runs* (you can also delete their search jobs).

A Continuous Copy's runs, and a repeating schedule's once it has started two, are one row instead of many. The
row shows the copy or schedule's name and query, its runs by status (completed, failed, running, stopped), a
strip of its newest 24 results (green completed, red failed, blue running), the range covered (for a copy:
copied up to, and windows waiting), events across all its runs, and *Pause* or *Resume*. Select the name, or
*N runs*, to open it: *Back to all runs*, its counts (Failed, Stopped, Running, Completed, Total), the window,
the copied-up-to mark and the next check, and its own runs, which you can filter, open, run again or delete
like any others. Selecting a group row for *Delete runs* selects all its runs.

Every main page starts with a short intro: what the page is for, what the job is like without Chunker, and
what Chunker does about it. *Hide* folds it to one line (*Why this page* opens it again), remembered for you.

{#started-by} **Started by (1.3.134).** The Runs table and the run page say who started each run: a person, or
the schedule or Continuous Copy that started it. Anyone who can open Chunker can still stop, pause, retry or
delete any run, but on someone else's run the confirmation shows *Someone else's run* with their name above
what the action does (Ask Chunker's approval cards name them too). Runs from before 1.3.134 that recorded
nobody say *someone (not recorded)*.

{#compare-runs} **Compare runs (1.3.134).** Select two to four runs and choose *Compare*. One table shows how
each ended (status, chunks, events found and delivered, retries, validation), how fast it went (time taken,
typical chunk, events per minute, search time, bytes read; the best of each row is marked) and the settings
worth comparing (delivery, query, range, chunk size, parallel searches, limits, order, destination). *Only
settings that differ* hides the ones they share, and the first line says which was fastest and by how much.
Nothing on the page changes a run.

### Templates (from New run) {#page-templates}

Opened from New run: *Start from a template* lists them under the goals, and *Manage templates* opens this
page. Run settings you saved with *Save as template* (in New run, or on a run's *…* menu). *Start a run* opens
New run with every setting filled in and a range of the same length, ending at the last whole hour; change
anything before you start. New run also lists your templates under *Start from a template*. *Export* gives the
templates as JSON (copy or download) and *Import* takes that JSON in another organization, adding each as a
new template. Templates are shared by everyone who uses the app here, and an export includes extra fields and
URLs as saved, so check them before sharing.

### Run archive (from Runs) {#page-archive}

*Archive* at the top of Runs (1.3.111) lists a copy of every run deleted in the app: its settings, time range,
chunks, counts, errors, Stream setup and activity. No events are kept, and runs hold no sign-ins. *Run again*
opens New run with its settings over the same range. The *…* menu has *Restore to Runs* (the run comes back as
it ended and nothing starts by itself; one deleted while still going comes back canceled, so *Retry* picks up
its unfinished chunks), *Download report*, *Save as template*, *Export* and *Delete from archive*. *Export*
downloads the archive (or the selected runs) as a JSON file, a backup you can keep outside Cribl; *Import*
adds such a file to the archive, here or in another organization, and nothing runs until you restore or run
one again. A template keeps settings under a name; the archive keeps what one run did, so you can redo or
compare that test. *Settings > Run archive* turns it off or sets how many to keep (the newest 500 by default)
and for how long (90 days). Runs a schedule or a continuous copy removes are not archived.

### Health {#page-health}

Whether the server-side engine is working (and, since 1.3.134, *Quiet failures*: background reads that failed
without stopping anything, with how often, when last and the last message): when it last did work, how many
runs are waiting, its Cribl API calls, errors and throttles by area (Search, Stream, Lake, Lakehouse, KV,
alerts, AI), its 20 most recent errors, and each waiting run with why: your commit and deploy in Stream,
another run changing the same Worker Group, Cribl throttling new searches, a setup error, or a run saved by a
newer version of the app (shown, but not driven, until you upgrade). It refreshes every 30 seconds. Choose an
area's *Errors* count to see its recent failed calls: the time, method, path and HTTP status, what it means,
Cribl's message, and whether it is *Expected* (handled by the app, such as 404 on a KV key not saved yet or
409 on something that already exists) or *Needs a look*. Each engine error has an *In Logs* link. *Alert
searches* lists the app's alert saved searches, when each last alerted and when the app deletes it, with
*Delete*.

### Jobs and logs: Logs {#page-logs}

The Logs tab of *Jobs and logs*. This app's lines only, and nothing else from Cribl: every search the app
started (run chunks, deliveries, count checks and the alert searches) with how it ended, how long it took and
how many events it found; each time Cribl sent an alert notification, with the alert rows; the app's
server-side engine; and each run's own log. Pick a time range, turn on *Warnings and errors only*, filter by
area or text, and choose *Details* for the full query or message. A run's … menu opens *Logs: searches, errors
and alerts* for just that run, and Health links to the warnings and errors. Cribl's lines come from the
`cribl_internal_logs` dataset, searched as you, so you need a role that can read it; they appear about a
minute after they happen.

### Schedules {#page-schedules}

Every scheduled run: what it repeats, whether it is on, when it starts next and what it started last (select
the time to open that run). Turn a schedule off or on with its switch, open its settings in New run, or delete
it. Deleting a schedule never touches the runs it already started.

### Continuous Copy {#page-copies}

The menu item *Continuous Copy* (address `/copies`) lists every *Keep a copy*: the window it copies, whether
it is copying, up to date, behind or paused, how far it has copied (*Copied up to*), how many complete windows
wait, and its last window (select it to open that run). Select a copy's name for every window it copied,
skipped or copied again, with events and runs. *Pause* stops new windows (a window being copied finishes);
*Resume* catches up from the mark within a minute. *Skip a window* moves the mark past the next window without
copying it, for a window that can't be copied; it is recorded. *Edit* changes the name, catch-up, the behind
alert, late recount and alerts (the window stays: make a new copy for another). *Delete* stops the copy and
never deletes what it copied.

To make one, pick the goal *Keep a copy* in New run, choose the source and the Lake or Lakehouse dataset to
copy into, and press *Start copy…*. Choose the window (an hour by default), the wait for late data (10
minutes), and where copying starts: the first event, a date, or now. More than 24 windows of the past are
copied first in one run of your chunk size, which you confirm. Then each check starts one small run over the
windows that are complete and not copied, one search per window, at most 4 per run (*Catch up*); while more
wait it checks again every minute. The mark moves only as far as the run's completed windows reach unbroken,
so a failed window is copied again. Exports are tagged, so a window copied again writes only what is missing.
When more than 3 windows wait after the copy has kept up once, Cribl's System Messages say it is behind, at
most every 6 hours. A copy deletes its finished runs beyond the newest 48 (never the data). On Runs, all of a
copy's runs are one row (see Runs).

### Benchmarks {#page-benchmarks}

**Comparing datasets you already have (1.3.127).**

- *Datasets and time* comes first: pick every dataset to compare, up to nine, searched as they are. The first
  is the baseline; *Make baseline* changes it. Dataset views are listed with the datasets (kind *Dataset view*)
  and can be the baseline, another dataset or the source of a copy (1.3.136); *Add datasets…* lists them too.
  All time isn't offered for a view, since the app can't find its first event without reading everything.
- *Searches* comes second (1.3.137). *Searches to run* lists every picked search in the order it runs, each
  with what it shows, the window it reads and the KQL it runs (datasets that run the same text are listed
  together, with `{{dataset}}` for the name; a dataset it isn't asked of is named under it). Each has *Move up*,
  *Move down*, *Edit a copy* (into the Search library, picked in its place) and *Remove*. *Add searches* lists
  the built-in searches not picked and your library searches, with *New search*. Record searches (marked
  *Records*) read only the end of the window by themselves, at most the last hour, and less when the baseline
  holds over about 2 million records an hour, the same on every dataset; *Reads* changes any search's window.
  So pick a long window (a day) for the searches that read whole events, and the record searches stay small.
- *Copies* is optional and off by default. It copies the baseline into new Lake or Lakehouse datasets too.
- From *Runs*, select runs and press *Benchmark searches*. For each run, choose its source (the dataset it
  read), its destination (the Lake or Lakehouse dataset it wrote) or both. Where the runs' ranges overlap,
  every dataset is searched over the overlap. Otherwise each can be searched over its own run's range, and the
  report says so.
- When the baseline holds arrays of records (CloudTrail's `Records`), each dataset holding them is searched
  with the array as it is (`array_length` counts the records, a term match finds a value), never `mv-expand`,
  unless you choose it (1.3.137; it was both before). `mv-expand` holds every record in memory and ran Cribl
  Search out of memory on CloudTrail; record questions that need one row per record (Count by a field, Top 10
  and the like) are then asked only of datasets that hold one record per event, such as unrolled Lake or
  Lakehouse copies. *mv-expand* or *Both* can still be picked, with a warning when its searches read more than
  an hour.
- Each dataset is counted first. One with no events in its window stops the benchmark before any search (pick
  another window or dataset, or *Search anyway*), so an empty dataset is never timed as the fastest.
- Searches run one at a time. When Cribl spins up compute for one, it is stopped once compute is up and
  started again, so spin-up is never timed; the spin-up shows apart.
- The report opens like a review: a verdict, the ranking and a *Comparison* table of every dataset against
  every test, the fastest marked, with the totals below. The PDF, HTML and Markdown exports open the same way.
- Checking each dataset is a plain event count (1.3.138). The records inside `Records` arrays are counted, with
  `parse_json` of every event, only when a copy holds one event per record and has to match them: parsing every
  event over a long S3 window ran Cribl Search out of memory. Step 1 shows the records worked out from its
  sample, marked *about*.
- *Edit searches…* (1.3.138) on a stopped or finished benchmark changes a search's query (an edited copy in the
  Search library takes its place), the window it reads, removes it, or sets the timeout. Only what changes loses
  its times; *Save and run* runs it again on the same datasets and copies. While a benchmark runs, *Stop and
  edit…* stops it first. *Resume* continues a stopped benchmark where it stopped; one stopped while counting
  counts every dataset again.
- Templates (1.3.138): *Save as template…* is on every step of New benchmark and in a benchmark's menu. A
  template keeps every choice. A quick range (Last 24 hours) opens as the newest 24 hours; any other window is
  kept. *Start from a template* on step 1 checks the datasets again and opens at the step it was saved at.
  *Previous* is always shown and *Back to:* jumps to any earlier step. *Edit as new benchmark…* opens New
  benchmark with a benchmark's choices. Everyone who uses the app sees the templates.
- Moving between steps (1.3.146) works as in New run: each move puts the step's header in view with the
  keyboard focus on it, and a screen reader hears where you are. A refused *Next* stays on the step, says why
  at its top and puts you on the first thing to fix.
- *Search jobs* (1.3.138) on a benchmark's page lists every Cribl Search job it started (counts, timed searches,
  searches started again after spin-up), newest first, with its query, live status and time. *Open* shows its
  results, or a preview while it runs; *In Cribl* opens it in Cribl Search. The Benchmarks list's row menu
  exports any benchmark (PDF, HTML, CSV, Markdown, JSON), and *See the sample report* is on New benchmark and
  every benchmark's menu.
- The time range has *All time* (from the first event, found without reading the data), quick ranges ending 5
  minutes ago, the Local/UTC switch and Copy and Paste, as in New run.

**See what runs first (1.3.140).**

- *Run the N not run yet*, *Run it*, *Re-run the N failed* and *Use the same search on every dataset* open a
  dialog listing each search, the datasets it runs on and the exact query on each. Nothing runs until you
  press its button; *Cancel* runs nothing.

**The same search everywhere, and the executive summary (1.3.139).**

- New benchmarks run exactly the same query on every dataset; only the dataset changes. Datasets holding
  whole events read each event with its `Records` array, and unrolled datasets read records, so their counts
  differ by design and answers are compared only among datasets stored alike. *Count the records* isn't on by
  default; add it under *Add searches*.
- The report opens with the *Executive summary*: *Write a summary* puts your own words first, in the report and
  every export. Under it, *Datasets compared* gives each dataset's kind, what it holds, events in the window,
  size stored and size of one event (*about* when worked out from what the searches read), with bar charts,
  and compares one event holding a `Records` array with the unrolled events.

**Summaries written for you, canceled jobs and the title (1.3.144).**

- *Write it with Ask Chunker* (*Regenerate with Ask Chunker* once there is one) on the Executive report sends the
  report's own numbers (ranking, each test's times, copies, your comments, caveats) to Cribl AI and puts its
  draft in the editor. Nothing is kept until *Save summary*. Without Cribl AI, the summary is drafted from
  the numbers, and the editor says why. The saved summary says *Drafted by Ask Chunker* or *Drafted from the numbers*.
- A summary remembers which results it was written from. After searches or jobs are removed, re-run or added, the
  report says *The results changed since this summary was saved*; regenerate or edit it.
- *Search jobs* has a *Canceled* filter and *Remove N canceled…*. It removes searches stopped and started again
  after spin-up, searches that timed out or were canceled, and counts that ran out of time from this list only:
  the report's times stay, and Cribl Search's History keeps the jobs.
- The pencil beside the benchmark's title, or *Change the report title…* under *Export*, renames it. The name
  is the title of the report and every export, and their file names.

**Settings, canceled searches and comments (1.3.143).**

- The *Settings* card under a benchmark's progress shows its rounds, rows shown and timeout per search, and
  counts its canceled searches. *Run the searches again* adds 1 round unless you choose more. The timeout can be
  changed and saved at any time; *Edit as new* changes the rows. On New benchmark, *N (rows to show)*, *Rounds*
  (1 to start) and *Timeout per search* are fields in Easy and Expert.
- A canceled search timed out, was canceled in Cribl, or was cut off by *Stop*. *Every search* marks it, and
  *Remove* on the Settings card drops every canceled search from the results after one confirmation that lists
  them. The report, its medians and the exports leave them out; their cells read *not run yet* when no other round
  has a time, and *Run what wasn't run* times them again.
- *Executive summary…* in the header opens the summary to write or edit. Under each test in the Intermediate and
  Expert reports, *Add a comment* writes what you make of its results (*Edit comment*, *Remove it*). A comment shows
  under its test in the report and in the HTML, PDF and Markdown exports.
- The HTML and PDF export draws all three *Performance at a glance* views (*Search time*, *Times faster*, *All
  tests in a row*), and the Markdown export gives them as tables.

**Filling in, charts, a sample and your own searches (1.3.128).**

- A cell reading *not run yet* has no time: the search was added or edited later, or the benchmark stopped.
  The alert above the report lists each search and the datasets missing it. A cell reading *left out* was
  never in an older benchmark's plan; *Use the same search on every dataset* (1.3.139) puts it in.
  *Run the N not run yet* fills every one, *Run it* in a cell fills one, and *Re-run the N
  failed* runs failed and timed-out searches again. They run one at a time and only read.
- *Performance at a glance*, under the Comparison table: *Search time* (a bar per dataset for every test),
  *Times faster* (against the baseline, with the 1× line) and *All tests in a row*. Every bar carries its
  value and each dataset keeps its colour. The legend sits on the chart, at the top. The HTML and PDF exports
  draw the same charts.
- *Rename…* (also *Rename datasets…* above the Comparison table) sets the benchmark's name and the name each
  dataset shows in the report, the charts and every export; leave one empty for the app's name. The datasets
  keep their ids. Drag the edge of a Comparison header to make a column wider or narrower.
- *Add searches…* adds built-in searches the benchmark doesn't run yet, or ones from your Search library. They
  run once on every dataset over the same window, on the same copies, and join the report.
- *Add datasets…*, on a finished or stopped benchmark, adds new columns to the same report: datasets already
  in Search (a Lakehouse dataset you have, say), searched as they are, or a new Cribl Lake or Lakehouse copy
  of the baseline, made the way the benchmark's copies are. Only the new datasets are counted, then every test
  runs on them over the same window; the times already in the report stay. Lakehouse keeps an event's own time
  only inside its expected range (by default the last 30 days), so a copy of an older window can be re-timed;
  the count check says so.
- *Sample report* on Benchmarks opens a finished benchmark of Amazon S3 federated search against a Lakehouse
  copy of 24 hours of CloudTrail. Its numbers are illustrative, not measured, and it says so first, on the
  page and in every export.
- *Search library* (`/benchmarks/library`) keeps your own performance searches: KQL with `{{dataset}}` where
  the dataset goes, plus tokens for the benchmark's fields (`{{groupBy}}`, `{{needle.field}}`,
  `{{needle.value}}`, `{{filter.field}}`, `{{filter.value}}`, `{{timeBy}}`, `{{n}}`, `{{span}}`). New
  benchmark lists them under *Add searches*. *Edit a copy* beside a built-in search starts from
  its query, and your copy is picked in its place from then on. `export` and `send` are refused. A benchmark
  keeps its own copy of every search it ran, so library changes never change a report.
- The Benchmarks table lists every dataset of each benchmark (baseline first, copies marked). Its row menu
  opens or deletes one, and selecting rows deletes several. A running benchmark is stopped first; the datasets
  it searched are never touched.
- A count that runs out of time holds the benchmark with *Count again*: pick a longer timeout (up to 240
  minutes) for every count and search, and it counts again.
- Ask Chunker can fill the empty cells and re-run failed searches too (it asks first).

The Search panels (a run's *Results* tab, a dataset's *Search* tab, the Collector job viewer) use the same
picker, with *All time* over the dataset being searched. The run's range, *Since the run started* and a
chunk's window are under *Suggested*.

The menu item *Benchmarks* (address `/benchmarks`) shows how much faster the same searches are on Cribl Lake
and Lakehouse than on the source. *New benchmark* has four steps, in this order. *Datasets and time*: up to
nine Cribl Search datasets (S3 and other federated datasets, Lake or Lakehouse) and a window; the first is the
baseline; *Check the source* samples 200 events, counts the window and lists the fields with their
cardinality, and says when each event holds an array of records (CloudTrail's `Records`). *Searches*: a
checkbox per test, each with a
plain title, what it shows and its query (Show N events, Count the events, Count the records, Count by a
field, Find one value of a high-cardinality field, Events over time, Search a term anywhere, Filter then
count, Distinct values, Top 10, Newest N, Few columns, A narrow slice of time, and your Search library
searches), the fields they use, N, rounds and the timeout. *Copies* (optional, off by default): with an
array, keep each event whole, split it into one event per record, or both; into Lake (JSON or Parquet),
Lakehouse (an engine) or both. Each copy is a new dataset `chunker_bench_…`, kept 7 days, filled by its own
run on Runs. *Review and start* lists every write and asks once.

The searches start only once every copy holds what the source holds (whole copies: its events; split copies:
one event per record; every time inside the window). A copy that differs holds the benchmark until *Search
anyway* or *Stop*. Searches run one at a time, every test on every dataset per round, in a rotating order. The
time is Cribl's own, from the job starting to completing; waiting for compute is shown apart. Record questions
are asked of every dataset: whole events unroll their array at search time first. Answers are compared, and a
failed or timed-out search is never given a time. Speedup is the source's median time divided by the
dataset's; the overall figure is the geometric mean.

The report reads at three levels: *Executive* (the headline, three numbers, one chart and what it means),
*Intermediate* (each search, a bar per dataset and why one is faster) and *Expert* (method, environment, every
query and median, first and later rounds, wait for compute, events read, answers). *Export* gives PDF (print
the report window to PDF; where the frame refuses a window, the HTML downloads to print), HTML, CSV (one row
per search), Markdown and JSON. *Run the searches again* adds rounds on the same copies; *Delete copies…*
deletes the benchmark's own datasets after you type DELETE. Nothing is deleted by itself.

Ask Chunker can run benchmarks too. Ask, for example, *benchmark CloudTrail_V2 for the last full hour into
Lake and Lakehouse*: Chunker checks the source the same way New benchmark does, says what it found (events, an
array of records, the suggested searches) and asks whether to keep events whole, split them or both. It then
shows what Start would write and starts only after you approve. It can also list benchmarks, read a report
(the headline and each search's times), stop one, search anyway past a copy that differs, and run the searches
again. Deleting copies stays on the benchmark page.

### New run

New run opens **step by step**: three steps, *Sources* (where the data comes from: datasets or another tool,
the time range and the query), *Processing* (the chunks, timing and the checks that prove every event arrived)
and *Destinations* (where the events go and who hears about it, then Review and Start), one section at a time.
*Previous*, *Cancel* and *Next* (on the last step *Save as template*, *Schedule…* and *Start run*) sit in a
bar pinned to the bottom of the window, so they stay in view however long a step is; the page header and the
steps stay pinned at the top, and the Summary column on the right stays in view and scrolls on its own. *Next*
opens the new step at its top without scrolling the page about. In Sources, *Run name* comes after *Datasets*
and names itself after the goal and the datasets you pick (for example
`Stream_Replay_firewall_logs_202612131525`) until you type your own. Each step's purpose is one line under
the steps. Once you pick a goal, its tiles fold to one line (*Goal: Migrate from Splunk*, *Change*), and step
3 shows the delivery the goal chose as one line until you choose *Change*. *Start from a template* sits under
the goal tiles, with *Manage templates* for importing, exporting and deleting them. Migrating from Splunk,
step 1 is one card: once connected, the connection is one line (*Splunk Cloud · host · data in Splunk*,
*Change*), and the SPL built from What to copy is one line with *Edit SPL*. Step 2 shows the time range from
step 1 as one line. The time range is in step 1 for every source, Stream Replay included (1.3.119), because
every check there (Test query, Check access, the sample check) reads it; All on one page puts it in Sources
too. Partition time shows in step 2 for day-partitioned sources and the re-partition goal; otherwise it waits,
with Event tags, under *Advanced*. Below the step, a preview of the run (open to start with; *Minimize* folds
it, and the app remembers) draws your datasets, chunk dates, parallel searches at a time and destinations, and
plays the run as an animation, labelled *Preview* because nothing runs until you start it. Click any box in
the preview to jump to its step. It fills in as you go: steps you haven't reached yet are drawn dashed, *Not
chosen yet*, with the wizard step that sets them. *Pick the data* shows what the run reads: Splunk indexes
from your SPL, or the tool and what it copies. The last step lists every choice with a *Change* link, then
*Start run* or *Schedule…*. *Still needed*, in the Summary, groups what blocks Start by the step it is fixed
on, each with the step's number and a *Go to step* link: the current step's first, then later steps, so a
reminder about a later step (such as choosing a Stream Destination) says where it belongs. Choose **All on one
page** at the top right to see every setting at once, as before; both layouts edit the same run. The sections:

- **Search.** Name the run and write the KQL query. The dataset picker sets `dataset="…"`; pick several to
  read them together (see Several datasets in one run). *Fields* chooses which fields reach the destination,
  renaming or combining them across datasets, or adds a count by a field. *Test query* runs the query over
  *Test over*. For Cribl datasets the default is *All time*: `| limit 20` with no sort, so Cribl stops at the
  first 20 events it finds, wherever they are (*Events to read* sets another number, 10 to 10,000; the first 5
  show, *Show all* shows the rest); the result says when those events start and end, and *Use this time range*
  sets the run to them (whole hours), so you don't have to guess a range that holds data. Splunk, other
  tools, Generic HTTP API datasets and queries with `{{earliest}}`
  use the run's time range instead (all time would ask the remote API for everything). Or pick the run's time
  range, the first chunk's window or a recent span, with `| limit 20`. Nothing is sent. It shows the window it
  used and the query as it ran, and the 20 sample events in a short box with its own scroll bar. For a
  **Generic HTTP API** dataset Cribl doesn't pass the time range on to the API, so pass it as arguments with
  time tokens: `startTime='{{earliest}}' endTime='{{latest}}'`. Every search the app starts fills in its own
  window (ISO 8601 in UTC; add `:ms`, `:epoch`, `:epoch_ms` or `:date` for other formats). Or compute them in
  KQL, which also works in Cribl Search: `let startISO = strftime(earliestTime(), '%Y-%m-%dT%H:%M:%SZ');`
  before the dataset, then `| where startTime == startISO`; `earliestTime()` and `latestTime()` follow each
  chunk's window. New run reads the dataset's provider: when its endpoint takes a start and end time the query
  doesn't pass, it adds them as `{{earliest}}` and `{{latest}}` by itself (*Undo* takes them out), so you keep
  setting the range above the query. It warns when the endpoint takes no time range (Cribl stamps events
  without a time of their own with the window's end, so every chunk would deliver them again; use one chunk),
  and Test query says when every event was stamped that way. Every other argument the provider uses must be
  set in the query (Exabeam: `exaFilter='…'`): Cribl fails the search otherwise ("must be set to exact values
  by Provider"), and the notice and the error name what's missing. Fixed dates get *Use time tokens*. *API
  limit per request* is for APIs that return at most N events per call and can't page (Exabeam: 3,000): chunks
  stay at half of it, and a chunk that returns N is marked cut off by the API. Other datasets (S3, Lake,
  Lakehouse) need nothing. **Event size (1.3.103).** Under the test events, New run checks them against the
  dataset's datatype. An event longer than its *Max Event Bytes* (65,536 by default for v2 datatypes, 51,200
  for v1 rulesets) is cut into pieces of exactly that size, each marked `__isBroken`, so a copy would hold
  broken events. When it finds pieces, or events close to the limit, it says so and offers *Raise the limit*.
  That sets your own datatype's limit, or, for one of Cribl's, makes a copy named `chunker_<id>_large` and
  points the dataset at it. It only does this after you confirm, and says exactly what changes. *Check every
  event in the test window* runs one summarize over the whole window instead of the sample. Events longer than
  the limit are flagged too, even when they came back whole (1.3.106): a sample can return whole multi-MB
  CloudTrail files on a 64 KB datatype, but real runs over that data failed until Max Event Bytes was raised,
  and ran cleanly after. If very large events, JSON above all, are cut or chunks fail, check the dataset's
  datatype first, and raise it here or in Cribl Search (Data > Datatypes). Cribl's built-in datatypes can't be
  edited: clone one or create a new one, set Max Event Bytes on it, and point the dataset at it, which is what
  Raise the limit does for a built-in one. Search results hold at most 2 MB of an event, so a test event of
  exactly 2 MB reads as *at least 2 MB* (1.3.104). Problems with the query (for example an `export` or `send`
  already in it) show under the query, followed by *Query tips*. *Ask Chunker* opens a conversation with the
  Cribl AI Copilot.
- **Time range.** One range, picked the way Cribl Search picks it, in Local or UTC time. Click the range for
  *Quick selections* (Last 5 minutes to Last 90 days) and the *Relative* tab (Search's relative times, such as
  `-7d`, `-1h@h`, `@w` or `now`; `@` snaps to the start of a unit; or a date, typed or picked with the
  calendar button in Earliest and Latest, which keeps the time of day; « and » step a year, ‹ and › a month),
  *Date range* (From and To, typed in 24-hour time or picked on the same calendar) or *Around* (a time, plus
  or minus a span), then *Apply*. Relative times are fixed when you apply them. The buttons beside it (1h, 4h,
  24h, 7d, 30d) are quick ranges. Beside the range are *Copy date range* and *Paste date range* (always shown,
  in Easy too): they use Search's own format, so a range copied in Search's time picker, in a run's summary
  (its copy button beside the time range) or in any other picker in the app pastes here and back, with its
  time zone. If the browser blocks the clipboard, click the range and press ⌘V or Ctrl+V, or paste it into
  Earliest. *All time* works for Stream Replay too (1.3.120): once the source is set, the app finds where its
  data starts by itself, from the Lake or Search dataset, or for a Collector whose path holds the date (time
  tokens) with read-only list runs that ask whether any file is older than a day, a year at a time and then by
  halves; each is cancelled once it answers. A path without time tokens has no All time. All time can be
  picked before the source is chosen, or while the first event is still being found (1.3.121): the range moves
  to the first event as soon as it is known. The range button reads All time while it waits and once it is
  applied, and another source moves it to that source's first event (1.3.122). New runs start with one whole
  hour that ended at least an hour ago (at 14:20, 12:00 to 13:00), so late events have arrived. Quick ranges
  end 5 minutes ago, because the newest events may still be arriving; a note says so and offers *End now
  instead*. An end within 5 minutes of now shows a warning with *End 5 minutes ago*. Set Latest to `now` to
  end the run at the minute you press Start. The goal and template pickers show on step 1 only. *Recommended
  chunks* (on by default) sizes the chunks for you and shows a table of other sizes with what to expect from
  each. *Smaller chunks* and *Larger chunks* step the size, and *Use* picks a size from the table. Run order
  (oldest or newest first) and parallel searches at a time can be set by hand.
- **Delivery.** Stream Replay, Direct to Stream, Lake cache, Export to Lake, Export to Lakehouse, or Search
  only. Each has its own options, described under Delivery below.
- **Limits, retries and extra fields.** The row limit to watch for, automatic retries, how long before a chunk
  is canceled, auto-split, and extra fields added to every event.
- **Chunk plan and Summary.** Every window, and a summary of what will happen. Start (or Ctrl+Enter, Cmd+Enter
  on a Mac) once nothing needs fixing, or choose *Schedule…* to start it later or on repeat.

### Across all runs

The Runs page adds up the runs created in the last 24 hours, 7 days, 30 days or all time: runs by delivery,
data searched (bytes and events read, from Cribl job metrics; the hint says how many chunks Cribl measured),
events found, delivered and dropped, the source check for runs that counted the source again, time covered and
chunks done, run time (start to finish by the clock, overlapping runs counted once, beside the searches' time
added up and how much running them in parallel saved), and how many finished runs passed Validation.

### A run

**How the data is moving** shows the run's diagram live: in *Plan the chunks*, Chunk, the app's mascot, stands
for each state with its count (waving while chunks wait, munching a data chunk while they run, arms up when
done, sheepish when they fail; at 800 px wide or more he also stands in for the status dot on each row of Run
the searches), running chunks pulse, data moves along the arrows into the step that is working, the count
check and each destination fill as they progress, and a bar under every step shows how far it has got, with
events, events a minute, parallel searches at a time and time left beside the title. Click a step to open its
detail (the Chunks, Validation, Activity or Results tab). Under the boxes, the *stage track* lists every stage
this run really goes through, in order, with only the ones it uses: Restore from DDAA, Approval, Stream Route,
Search the chunks, Validate (or Fill and check the cache; for Stream Replay, Collector and Run the Collectors
instead of the search), Wait for Deliver, Deliver, Lake arrival check, Late recount, Notify and Clean up. Each
says its state, and the ones that need a person say so. New run's preview and Welcome's example show the same
track for the settings you chose.

The **Flow** tab (1.3.112) draws the run as pictures that share one clock. A run that is going shows now; a
finished one plays back as a time-lapse with *Play*, *Pause*, a scrub bar and a replay length (20 seconds to
real time). The *River of time* is a 3D scene: each chunk is a block as tall as the events it found, lit by
its state; while a chunk searches, particles rise from it into Cribl Search and stream on to the destination,
retries circle their chunk and a failure sparks red. Drag to turn it, scroll to zoom, point at a block for its
numbers. Below it: *Search lanes* (each search on the lane it ran in, chunks still to come as faint bars),
*Events per second*, *Events across the time range* (grey where no finished chunk covers it yet), *Event flow*
(where every event went, as a Sankey) and *Architecture* (the run's path through Cribl). Each picture has a
text label with its figures for screen readers, and the legend under the scene counts each state. With reduced
motion on, the scene is still. The tab's code loads only when you open it.

### Visualizations {#page-viz}

New run's preview, a run's *How the data is moving*, the Flow tab picture and Welcome's example each have a
*Style* menu: Steps, *Metro map* (one track per parallel search, a train for each running chunk), *Particle
Sankey* (bands as wide as the events on each path; dashed lines are destinations no events have reached yet),
*Chunk calendar* (the time range as cells, darker for more events; red with a cross means failed, amber with a
dashed outline means a retry) and *Conveyor* (a queue, the belt, and bins that fill as events are delivered).
The 3D River is still offered on the Flow tab. The menu item *Visualizations* (`/viz`) picks a style for each
panel and plays every style on the same made-up run. Choices are saved for you only, in the app's KV store.
Hover anything for its numbers; with reduced motion on, nothing moves.

The chunk table lists running and starting chunks first, then the rest in the run's order (newest or oldest
first), with Chunk in each chunk's pose beside its status. Point at a segment of the timeline for a card
with Chunk, its state and window. Run status shows Chunk cheering when every chunk is done and the totals
match, and sheepish beside *Retry unfinished* when chunks failed. Chunk also waves on empty lists, Welcome,
every step of the Tour and beside every page title, and is the avatar of Ask Chunker, munching while it works.

### Chunk's poses {#chunk-poses}

Wherever Chunk stands beside a chunk or a run, the pose is its state. The same six poses appear in the chunk
table, the timeline's hover card, the run diagram, the Paused notice and the Tour's *Meet Chunk* step:

::chunk-legend

Other icons: the clock button opens the time range picker; the copy icon beside a name (Delete, Run name)
copies it, so you can paste it into the confirmation box; the circled *?* explains the field beside it; the
pop-out button on a diagram opens it in its own window, which keeps updating and animating even with the app's
tab in the background (1.3.124); its Style menu works there, and a run's window lists the chunks below the
diagram with the same pills, Running and Waiting first while it runs (1.3.126); the pills over the chunk table
(All chunks, Running, Failed, Waiting, Done, Hit the row limit, Retried, Differs from source) filter it, and
you can turn on several at once to see the chunks in any of them (1.3.102; press a pill again to take it off,
*All chunks* clears them). A running or paused run's table starts folded to a line of counts; opened, it
shows Running and Waiting until you press a pill, and a finished one shows all chunks (1.3.103); *Hide chunks* goes back to that. A running chunk's Events cell counts up
as *N so far* where its search keeps its events (Search only, or tee on); with tee off it reads *about N so
far*, the events Cribl's search workers have passed on, from the job's metrics (1.3.105); its Duration adds
*about N%*, the time so far against how long this run's finished chunks of the same length took, shown once 3
have finished and in the search job dialog with a bar, or *longer than usual* past that (1.3.108; Cribl
reports no percentage for a running search), which a query with limit, summarize or dedup before the export
can overshoot; and *In use* on a dataset means a running or paused run is sending to it, so it can't be
deleted yet.

**Run status**, at the top, shows the whole run on one screen. Its first line says what is happening and what,
if anything, you need to do, with the button for it: *Deliver* when the cache is complete, *Show the steps*
when Stream needs a commit and deploy, *Resume* or *Retry unfinished*. Under it: *NEXT* says what the run does
after that and whether it will need you; *Needs you* appears when something does and the first line doesn't
already say so (an alert that didn't reach everyone, Lake missing events, late data, a failed DDAA restore, a
run kept going by a browser tab); *You* says you can close the page when nothing needs you and the run is on
Cribl; and *Handled* lists what the run sorted out by itself: retried and split chunks, restarted searches,
slowing down when Cribl is busy, the throughput it settled on, Route checks, and counts and alerts it
confirmed. Under it are the progress, events, time left and engine heartbeat, then one tile per stage: the
steps the run has (Pick the data, Plan the chunks, Run the searches, Validate when it validates, Deliver,
Notify), each with its diagram color on the left, then Stream for routed runs and the latest activity. A tile
turns yellow when the run waits for you and red when a stage failed; click it for its detail. The header has
Pause or Resume, Stop, Retry unfinished, Deliver (or Deliver N failed batches again; Send to Stream on older
Lake cache runs) and Run again. Under Run status come the timeline (the whole range; select a segment to
filter the chunks) and the tab you opened, so they are on screen without scrolling. The Stream routing card
sits above them only while you need to commit and deploy. *How the data is moving*, the live diagram, is at
the bottom.

**Slow steps show their progress.** After the chunks, some steps take minutes: counting the source for every
chunk (each count is a search over the chunk's window), Lake making the cache searchable, Stream staging
events for a Lake Destination (files close after 5 minutes by default) and the alert (Cribl sends it at the
next whole minute; email can take a few minutes more). The Validate, Deliver and Notify tiles, the diagram and
the dialog show a bar and the time left: chunks counted and an estimate from the rate so far, the time so far
against the usual few minutes (at most 15) and the next count, or a countdown. Time left in Run status uses it
too. Tabs:

- **Chunks.** Each chunk's window, status, attempts, events, sent and dropped, duration and search job. Filter
  with the pills above it (several at once; Running and Waiting while the run goes). While the run goes the
  table folds to a line of counts (*Show running*, *Show failed*, *Show chunks*), and once every chunk is done
  to one line. *Hide chunks* folds it on any run; one that ended with failed chunks opens with the table
  shown.
- **Results.** Search what the run wrote, with example searches made for it.
- **Validation.** One verdict for the run, the run-wide checks, and every chunk's own verdict with its
  evidence, *Details*, *Re-run*, *First and last events*, *Refresh counts from Cribl* and log download.
- **Activity.** The run's log: launches, retries, splits, commands and errors.

### Run Arcade (from a run) {#page-arcade}

*Play while it runs* (*Play* on a finished run) on a run's page opens the Run Arcade (1.3.125). Every game is
fed by the run itself, read every few seconds: a chunk that really finishes, fails, is retried or is halved,
and the events running chunks read so far (the same live numbers as the Chunks tab). The run's status
(progress, chunks, events, failures, time left, what it does now) and its own *Pause run*, *Resume run*,
*Re-run failed* and *Stop run* (each asks first) stay above the game. The games only watch: nothing you do in
them changes the run. *Pause the game* stops the animation (it starts paused with reduced motion on).

**Arcade menu item (1.3.129).** *Arcade* in the menu (`/arcade`) plays every game without a run.*Pretend run*
plays a made-up run by itself: chunks start, read events, finish, fail and are retried, heavy ones are halved,
Cribl throttles for a while, and the end waits for Lake to settle. Nothing runs in Cribl. Its *Pause*,
*Resume*, *Re-run failed*, *Stop pretend run* and *New pretend run* act on the pretend run only, and 1×, 2×
and 4× set its speed; it waits where it was while you are on other pages (for this visit). *One of your runs*
lists your runs, running ones first, each opening its own arcade. On a run's arcade, *Feed the games with*
picks *This run* or *Simulated data*: a pretend run with the run's name, range, chunk size and parallel
searches (at most 200 chunks), which never touches the real run.

- **Chunkalicious** (in the Arcade since 1.3.131; also the Welcome page's Easter egg): the Cribl Goat tosses
  the run's own chunks, each labelled with its chunk id and dataset, up to Chunk on his pipeline. Aim with the
  mouse or the arrow keys (A/D too): the dotted line and the reticle show where the toss lands, and the drift
  curves it. Toss with a click, Space or Enter while Chunk's mouth is open (the bar above him says OPEN or
  CLOSED; the reticle turns green when the toss will land). A catch is 100 points; a chunk that has just
  finished in the run jumps the queue and comes golden (150), a failed one comes red (75). Three in a row
  bring 15 seconds of golden datasets (every catch 150). Every 2,000 points is a level, with Chunk's happy
  dance between (+200), and Chunk moves less predictably each level. A storm in the run blows the drift
  harder. A bonk on a closed mouth or a miss costs one of 5 lives; at none the game is over.
- **Chunk Breaker** (1.3.130, rebuilt in 1.3.131): a breakout wall of the run's chunks, left to right and top
  to bottom in time order, with Chunk as the paddle: he carries a length of pipeline on his head, opens his
  mouth as the ball comes down and winces when one gets past. Gold bricks are finished chunks, glowing ones
  running, grey ones waiting and armoured ones failed (3 hits); a halved chunk splits into two bricks while
  you play. Move Chunk with the arrow keys, A/D or the pointer, and launch with Space, Enter or a click. Each
  level asks for a number of bricks; clearing it brings Chunk's happy dance and an extra ball (5 at most), and
  later levels are faster with tougher bricks. Catch the W (a wider pipe), M (multi-ball) and S (slow)
  power-ups; a chunk that really finishes in the run drops one. Hits in a row multiply the points up to ×5.
- **Chunkman** (1.3.133): a maze chase between server racks. Chunk eats every event in the aisles while four
  bugs hunt him: Timeout heads straight for him, Throttle cuts him off, OOM follows where he was, Retry
  wanders until he comes near. Steer with the arrow keys or W A S D, or click or swipe. A golden chunk (the
  four in the corners) turns the bugs blue for a few seconds so Chunk can fix them (200, 400, 800, 1,600 in a
  row); fixed bugs fly back to the repair bay. The run plays along: a chunk that finishes drops a golden chunk
  with its id (150), a failed chunk makes a bug angry and faster for a while, and a storm speeds them all. The
  cable tunnels at the sides wrap around. Two mazes take turns; each level the bugs are faster and the golden
  chunks last less. 3 lives, an extra one every 10,000 points and for each maze cleared.
- **Chunkeroids** (1.3.133): a rock shooter. Every rock is one of the run's chunks with its id: gold finished,
  glowing running, grey waiting, red failed (two hits). A hit splits a rock in two the way the app halves a
  chunk (c4 becomes c4a and c4b); the smallest break. Turn with the arrow keys or A/D, thrust with the up
  arrow or W, fire with Space, or point with the mouse, hold the left button to fire and the right one to
  thrust. Shift or H reroutes Chunk's pod to the quietest spot. A throttle saucer (429) crosses and fires.
  Smaller and finished rocks are worth more; each wave brings one more big rock.
- **Chunkaga** (1.3.133): a formation shooter. The run's chunks fly in as winged blocks, in time order, hold a
  formation (the earliest on top) and dive at Chunk, firing error packets. Move with the mouse, the arrow keys
  or A/D and fire with Space or a click. A gold (finished) flyer can drop a P: PARALLEL, two shots at once for
  12 seconds. Divers are worth double; a wave with no missed shot adds 1,000. Formations grow from 3 rows of 6
  to 5 rows of 8, and a storm in the run sends more divers.
- **Replay challenge**: one minute of questions about what this run did: its busiest, quietest and slowest
  chunks, the events moved, retries, chunks and where the events went. The answers come from the run, and
  since 1.3.132 the Arcade shows the run's summary and what it did under its status, so every answer is on the
  Arcade page itself: you never have to leave the game.

Every game but the Replay challenge plays on an arcade screen of their own: score and best (the top of the
game's table), level, lives or balls, a start card, sound (*M* or the speaker button mutes it) and *New game*.
Every game has a *How to play* panel (what it is, the controls, the goal of each level and how it scores) and
keeps a top-10 high-score table shared by everyone who uses Chunker. A score that makes the table asks for 3
initials, filled from your name; *Skip* leaves it off. Scores from a pretend run say so.

Each game takes its own shape (Chunkman 3:2, Chunkalicious 16:9, Chunkeroids 16:10, the others 4:3) at the
largest size that fits the window (1.3.142). Under it, *Controls* lists the keys for every action (move, fire,
special moves, start, sound) and what the mouse does. Click the game first: it takes the keys only while it
has focus.

*Pop out* moves the whole arcade into its own window, which keeps going while the app's tab is in the
background (1.3.124). The pop-out button in a game's own header (1.3.142) opens just that game in a window
sized to its shape; *Back* in the same place brings it home. The game starts over when it moves.

### Datasets {#page-datasets}

Every Search dataset you can read, with its kind (Lakehouse, Cribl Lake, S3 and others). Open one for tabs:
*Fields* (inferred from a sample, with coverage, distinct values, top values and what each field is good for),
*Summarize* (build a `summarize`, preview it, or run it as a chunked run), *Search*, and *Dataset
Intelligence*. Lake and S3 datasets offer *Migrate to Lakehouse*; datasets you created can be deleted. The
*Partitions* column shows how each one is partitioned; sources coarser than an hour are marked *By day* and
offer *Re-partition by hour*.

#### Summarize several datasets {#dataset-summary}

Tick the datasets on Datasets (up to 25) and choose *Summarize* to see what they hold side by side (1.3.137):
the first and last event, events, objects, size as stored, the largest object, size per object and per day,
the newest object written, how long each is kept, and where it lives (its bucket and path, its Lakehouse engine,
or a view's query). Six tiles add them up. Each figure is read as cheaply as Cribl allows:

- Lakehouse reports its own first and last event and event count (*Lakehouse stats*); it doesn't list its
  storage as files, so objects and size stay empty.
- Cribl Lake, S3, Azure Blob, Google Cloud Storage, Amazon Security Lake and Dataset views over them get one
  file listing for all of them (`.show objects`, over all time). It reads no events, about 2 minutes per million
  objects. Lake's first and last event come from the event hours in its object paths (*Lake paths*); a
  bucket's come from when its objects were written (*file times, about*), which is close but not exact.
- *Count events…* reads every event, one dataset at a time, for the exact first and last event and the count
  (*counted*). It asks first, since on a big bucket it can take many minutes and Search credits. Lakehouse
  never needs it, and Generic HTTP API datasets are never counted (it would ask the API for everything).

*Download CSV* saves one row per dataset plus the totals, times in UTC, sizes in bytes. *List again* reads the
listing again; *Stop* cancels it in Cribl Search.

#### Fields to accelerate {#accelerate}

A Lakehouse dataset can accelerate fields: Cribl copies each one out of every event as it is written into its own
narrow column, so a search that filters on it reads that column instead of every event's fields. Each one costs
ingest and storage, and Cribl recommends no more than 15. Tick Lakehouse datasets or Dataset views over them on
Datasets and choose *Fields to accelerate*, or open it from a Lakehouse dataset's page (1.3.141). For a view, it
names the Lakehouse datasets its query reads: that's where acceleration goes.

- Every field is ranked from the best candidate to the worst (*Best*, *Good*, *Fair*, *Poor*), with a score and
  the reasons: how often recent searches people ran filter (counted three times) or group on it, the share of
  events that have it, whether its values tell events apart, and how long they are. A field no recent search uses
  is never above *Fair*; one value, or values over 1,024 characters, make it *Poor*; timestamps are marked, since
  searches narrow by time on `_time`.
- *Can't* fields come last with the reason: Cribl's own fields (`dataset`, `datatype`, `source`), names starting
  with `_` or `cribl_`, nested fields, objects and arrays, and fields a view's query makes.
- Fields accelerated today are marked; ones that earn little are named, since removing them saves ingest.
- The figures come from a sample of the newest 1,000 events. *Measure exactly…* runs one search over the last 24
  hours for the exact share, distinct values and longest value of the top 25 fields. It asks first.
- *Copy names* copies the recommended list; *Download CSV* keeps every field and reason.
- *Accelerate these…* changes the dataset's accelerated fields. Its dialog ticks the *Best* and *Good* fields not
  accelerated yet. You can tick others, including *Poor* ones under *Show the Poor ones too*, and untick any.
  Under *Stop accelerating*, tick the fields accelerated today that you want to drop; *Earning little* marks the
  ones nothing filters on. *What changes* lists exactly what each dataset gains and loses and what it ends with,
  and warns past 15 fields. Nothing changes until you press *Change*. For a view, the changes go to the Lakehouse
  datasets it reads, each field only to the datasets that hold it. The ranking then shows the new fields. In
  Cribl Search the same setting is Data > Datasets > the dataset > Performance.
- Ask Chunker can do the same: it ranks a dataset's fields (`fields_to_accelerate`) and changes them
  (`accelerate_fields`) behind an approval card.

#### Dataset settings {#dataset-settings}

A dataset's *Settings* tab changes its settings in Cribl Search without leaving the app, as Data > Datasets does
in Cribl Search (1.3.153). Open a dataset on Datasets and choose *Settings*, or use the Settings (cog) button on its row; the copy button beside it is *Duplicate as…*.

- S3, Azure Blob, Google Cloud Storage, Amazon Security Lake, Cribl Lake and Lakehouse datasets get a full form:
  the description, the Search version, the bucket or container path with its time tokens, region, partitioning
  scheme (*Defined in Path*, *Splunk DDSS*, *Splunk SmartStore*), path filters and their datatypes (v2), More
  paths and datatypes (v1), storage classes and the other settings. Every other type, and Expert mode for every
  type, has the settings as JSON. The ID, provider and type can't be changed; Cribl refuses that.
- *Review changes* lists every change before anything is written, with any problem to fix first, and warns when
  runs, benchmarks, schedules or Continuous Copies in the app use the dataset. Saving reads the dataset again and stops if
  someone changed it in Cribl since you opened it (*Reload*).
- *Earlier settings* keeps the settings as they were before each save, the newest 10 for 90 days, with *Put
  back*. A dataset's settings hold no credentials (its provider does); anything that looks like one is never
  kept, only described.
- *Duplicate as…* makes a new dataset with the same provider and bucket, for example `CloudTrail_V2_v1` on Search
  v1 beside `CloudTrail_V2` on v2. No data is copied and nothing is read until you search it. The copy is in
  every dataset picker, so Benchmarks can time both. Lakehouse datasets hold their own data, so they can't be
  duplicated.
- Cribl Search never switches an existing dataset between v1 and v2. The app can, in Expert mode, after a warning:
  v2's per-path datatypes don't exist on v1, which uses Event Breaker rulesets instead. *Duplicate as…* is the
  safer way to try the other version.

**Large records on v1.** On Search v1 a dataset's datatypes are Event Breaker rulesets. Cribl's *AWS Datatypes*
cuts a CloudTrail record over 512,000 bytes, and nothing splits Event Hubs or Azure diagnostic files
(`{"records": [...]}`). For that data the app uses its own rulesets, written in Cribl Search when you save:
`chunker_search_aws_large` (a copy of *AWS Datatypes* with every rule at 134,217,728 bytes, the highest Cribl
allows) and `chunker_search_records_large` (one event per record of a `records` or `Records` array, up to
134,217,728 bytes). Converting a CloudTrail or Event Hubs dataset to v1 picks them; a v1 dataset still on Cribl's
rulesets shows *Large records may be cut* with the change to make. Ask Chunker can read and change settings too
(`get_dataset_config`, `update_dataset_config`, `duplicate_dataset`), each change behind an approval card.

On Datasets, Search jobs, the Cleanup tabs and the Stream map's Inventory, type in the filter box to show
matching rows, use the pills to show one kind or status, and select a column header to sort by it (again to
reverse).

### Jobs and logs: Search jobs {#page-search-jobs}

The Search jobs tab of *Jobs and logs* (the menu item opens it; Logs is the other tab). *Started in this app*
lists every search the app started: run chunks (the server-side engine's and your own), New run's estimates
and searches from a Results tab, a dataset's Search tab or the job viewer. Cribl tags each with the app's id;
the list reads the newest 600 jobs in your Search history plus the searches the app recorded. *All Search jobs
I can see* lists every Search job you can see. Each row shows the status, query, where it was started, the
owner, start time, duration and event count (*N of M (limit)* when the results limit cut it off). Open, cancel
or delete a job, each after a confirmation. Before a search shows as running, the list checks it with Cribl.
Cancel and Delete say whether the search really stopped; a running search is canceled before it is deleted,
and one the app started on the server-side engine is canceled as the app.

### Exporting results from Search history {#export-results}

A Search only run leaves one Search job per chunk. *Export results* on the run page lists every chunk's search
(the server-side engine's jobs are owned by the app, so they show under All History in Cribl Search), with
whether Cribl still has it and its count. On Search jobs, tick any searches you can see and choose *Export
results of N*, or use a row's download icon; the job viewer has *Export results* beside *Open in Cribl
Search*, and for a job that exported to a Lake or Lakehouse dataset, *Search the destination* searches that
dataset over the job's time range (1.3.80). Download CSV or NDJSON (one JSON object per line, nested fields
kept), one file with every search or one per search, as is, as a .zip or as a .tgz, optionally with `job_id`,
`chunk_start`, `chunk_end` and `time_utc` columns. Each job keeps at most its Results limit (50,000 by
default) and history deletes jobs after its TTL (7 days by default): the export says when a search kept fewer
events than it matched, and lists expired ones. There is no row limit: the file is built in your browser a
page at a time; a .zip holds up to 4 GB, so choose the plain file or .tgz for more.

*Send to a destination…* in the same dialog opens New run with the picked searches as its source instead of
downloading them. Choose any delivery but Search only: Direct to Stream, a Lake cache delivered to up to five
destinations, or an export to a Lake or Lakehouse dataset. Each search becomes one chunk that reads its stored
results with `dataset="$vt_results" jobId="…"`, so nothing is searched again. `$vt_results` ignores the time
range, so these chunks never split or resize, and late recount is off. Only completed searches that history
still keeps can be read, and Users and Editors see only searches they ran or that were shared with them.

### Stream map {#page-stream-map}

What the app made in Stream (1.3.93), and cleanup that commits and deploys only the app's files. From 1.3.134
nothing is removed without approval: the cleanup rules only propose, the map marks such objects *Needs
approval*, and *Approve automatic cleanup* (for all that is due, or one object in its details) lets the
automatic cleanup remove them in the hours Settings allow. Pressing *Clean up what is due* or *Remove…* is
your approval too, after its review. Each run's own cleanup (its Route, the size it put up, the Collector it
saved) is a task on its page's *Stream cleanup* card, with *Approve* and *Keep as it is*, or approved at Start
with *Approve this cleanup now*. Runs started before 1.3.134 clean up as before. *Map*: pick a Worker Group to
see its objects in five columns, *Sources and Collectors*, *Event Breakers*, *Routes (top to bottom)*,
*Pipelines* and *Destinations*, with lines for what feeds what. The app's Collectors, Event Breaker rulesets,
Routes, Output Routers and Cribl Lake Destinations (`chunker_*`) are in colour with a badge (*In use*, *Due
for cleanup*, *Left over*, *Kept*, *Uncommitted*, *Edited in Stream*, *On hold*); everyone else's are greyed
and can't be changed here. Select one for its details: file, what uses it, when and by which run it was last
used, its cleanup rule and its config, with *Remove…*, *Select for cleanup* and *Keep*. *Inventory* lists
every app object in every group, with filters (Due, Left over, In use, Edited in Stream), several at once with
*Remove selected*, and *Export CSV*. *Removed* keeps a copy of each removed Collector, ruleset and Destination
for 7 days with *Put back*, and the history of every cleanup.

Removing opens a review: per group, each object, the file it lives in and the one commit and deploy. The app
re-checks each object, deletes it, commits only `jobs.yml`, `breakers.yml`, `pipelines/route.yml` or
`outputs.yml` as needed, and deploys that commit; other uncommitted work stays as it is. When one of those
files has someone else's uncommitted change, or the group has commits not yet deployed, that group is *on
hold* and nothing is written there. Anything an active run uses, and a ruleset a Source or Collector outside
the app uses, is left. *Settings > Stream cleanup* sets a rule per type (remove after 7 days unused, remove
once no run uses it, or keep; by default since 1.3.111 Collectors go after 7 days unused and rulesets, Routes
and Destinations are kept: one ruleset serves every run with the same settings, and runs remove their own
Routes) and when rules act: when you press *Clean up what is due*, automatically every 10 minutes, or
automatically in quiet hours (the default, 22:00 to 06:00 UTC). Each removal deploys the group, which restarts
its Workers' processes, so quiet hours keep that out of the busy day. Settings saved before 1.3.111 keep their
values; Reset on the panel takes the new defaults. No rule removes an object that is kept or that someone
changed in Stream since the app saved it.

### Cleanup {#page-cleanup}

What the app may leave behind outside Stream, in tabs (its Stream objects are on the Stream map). *Lake
datasets* lists the datasets the app created (behind Lake Destinations, export targets and `chunker_alerts`);
the app never deletes them, and *Open in Datasets to delete* takes you to the dataset, where *Delete dataset*
asks you to type its name. *Alert searches* lists the app's alert saved searches, *Other* the Cribl HTTP
Sources runs turned on. The old Cache datasets page is the *Cache datasets* tab.

### Cache datasets

The temporary Lake datasets made by Lake cache runs (`{{CACHE_DATASET_PREFIX}}<run id>`), and the ones the
older Search Chunker app left behind (`SearchChunker_RunCache_<run id>`), with their run, when each was
created, when Lake retention removes it, and a status: *In use*, *Waiting to send*, *Run stopped* (the run was
stopped or failed before sending; retry it or delete the cache), *Kept*, *Orphaned* (no run owns it, it came
from the older app, or the run sent its data but the cache it should have deleted is still there, with the
reason) and *Deleting* (Cribl can take 24 hours or more). Delete one when you no longer need it; the app never
deletes one on its own unless you left *delete after send* on.

### Settings {#page-settings}

*Easy or Expert mode* (yours only; see Easy and Expert mode below), then defaults for new runs, shared by
everyone who uses the app, the approval thresholds for big runs, and the *Change log* of Usage Group changes
made from the app, each with *Undo*. See Settings reference below.

{#reset-settings} Each panel has *Reset to defaults*: that panel's fields go back to the defaults in the form,
and *Save* keeps them (Easy or Expert mode resets at once, for you only). *Factory defaults* at the bottom
resets everything after you confirm: every setting for everyone using the app, including the ones the page
doesn't show, and your own mode, minimized panels, diagram sizes and Welcome at start. Runs, schedules,
templates, datasets and connections are kept, runs already started keep their own settings, and the Search
history job limit read from Cribl stays.

{#setup-file} **Setup file (1.3.134).** *Export* saves the app's Settings, run templates, schedules and
continuous copies, and the benchmark Search library as one JSON file. *Import* takes such a file (paste it)
and shows what it adds before anything is saved: nothing is overwritten (everything gets new ids), schedules
and copies come in turned off with no history, so nothing starts until someone turns one on, and Settings
change only when you tick *Also replace this workspace's Settings*. Possible secrets in extra fields, tags and
URLs are pointed out. The file holds no runs, no events and no sign-ins: connections stay in Cribl's Dataset
Providers.

## Features in detail

### Search sharing {#search-sharing}

A workspace runs only so many searches at once, and a big run can hold every slot, so a colleague's search, a
dashboard or a scheduled search waits behind it. While a run has chunks to start, the engine reads Search
history every 2 minutes and counts the searches from outside this app that haven't finished. When at least one
runs (*Slow down when this many other searches run*), the run starts half as many at once (at least one). When
one waits in Cribl's queue, the run starts nothing new until it starts. Running chunks always finish, so
nothing is lost or searched twice, and it is not *Pause*: the run stays running. It goes back to full speed
after the other searches have been quiet for 5 minutes (*Back to full speed after quiet for*).

*Settings > Search sharing* chooses how: *Off*; *Advise* (the run page offers it, nothing changes by itself);
*Ask first*, the default (anyone with the app open sees *Make room for other searches?* with a countdown;
unless someone chooses *Not now* within 30 seconds, it applies, also when no one has the app open); or
*Automatic*. *Not now* keeps the run at its own speed for an hour. On the run page, the banner says why, when
Search history was last read, and offers *Apply now*, *Not now* and *Keep full speed* (back to its own speed
for an hour, whatever else is searching). Runs lists the run as *Slowed* or *Paused for other searches*. With
*Share fairly between this app's runs*, runs of this app that search at the same time each start an equal part
of what Cribl allows the app. In New run (Expert, *How it runs*), *When people run searches too > Don't slow down*
opts an urgent run out of all of it; it still keeps to what Cribl allows. Stream Replay runs no searches, so sharing doesn't apply. In
preview, *Colleague's search* in the banner pretends someone else is searching (running or queued). A run set
to *Manual* only gets the suggestion. Since 1.3.98 the app's own other runs no longer count as outside
searches (Cribl's short Search history listing names the app only under `appOwner`).

### Following a run

The timeline shows the whole time range as one strip. Each segment is a chunk (or, for big runs, a group of
chunks shown in its worst state), so failures stand out. Select a segment to see just those chunks. *Time
left* is estimated from the typical chunk duration and how many waves of searches remain. Failures are grouped
by cause, and the tab title shows the percent done. While a run is going, *Retry failed now* puts only the
chunks that already failed back in the queue; running chunks are left alone.

### Easy and Expert mode {#easy-expert}

Every section of New run has its own *Easy | Expert* switch at its top right, remembered for you per section.
Easy shows what most runs need; Expert adds every control. *All sections* at the top of New run sets every
section at once; Settings → *Easy or Expert mode* holds the default (Easy unless you change it), lists the
sections you set differently, and *Reset to defaults* puts them back. Easy never hides a choice: a value set
in Expert that isn't the default is listed as *Kept from Expert*. Easy never hides a problem: an error about a
field only Expert shows appears with *Fix in Expert*, which opens the section in Expert on that field. Both
modes build the same run.

::section-modes

{#easy-expert-134} Continuous Copy, Schedule and New benchmark have the same switch (1.3.134). In 1.3.134 Easy
also picks for you where there is only one sensible answer: Stream routing takes the group's only Destination
and keeps passthru and a reusable Route, Stream capacity shows the verdict and its fix, a new Lakehouse
dataset takes the largest Ready engine (or a new `chunker_engine` sized from the run's estimate), and cache
destinations keep their retention, Lake version and format, listed in one line. Expert adds, per run, the
search sharing mode, the Lake an export or cache goes to, how long the cache is kept and the most events per
export chunk. Stream Replay can be picked in Delivery too; Sources then asks where the Collector reads.

In Chunks, Easy picks the recommended Balanced chunks, the searches at a time and the usual safeguards, and
shows one line with what it chose and *How the app chose this*: each limit it checked, with *Set the size* on
the one that decided. *Change the chunks (Expert)* opens the section in Expert. A run copied with Run again, a template or a schedule keeps its own chunks in Easy too. Expert
shows the same reasons under the estimate, in *How the app chose the recommended chunks*.

### Recommended chunks

*Recommended chunks* is on for every new run. When you stop editing the query or time range, the app measures
the data, then picks a chunk size.

- **Up to a day:** one search counts every matching event and its size.
- **Longer ranges:** the app samples six 10-minute windows spread across the range, three at a time, so a year
  of petabytes costs six small searches, not one huge one. From the samples it works out the event rate
  (events ÷ seconds sampled), the total (rate × range), how much busier the busiest sample was than the
  average, and how long Cribl took to search each second of data. When at least half the samples are empty,
  the data is sparse (a few bursts), and scaling the samples up would say nothing or far too much: the app
  counts the whole selected range instead, with the first and last event time, and sizes the chunks for the
  bursts. A note says what it counted. On an S3, Azure Blob, Google Cloud Storage or Amazon Security Lake
  dataset (or a Dataset view over one) the whole range is never counted, since that can take thousands of CPU
  seconds: the object listing decides. No objects in the range means no events; otherwise six new samples are
  taken only where the objects are. *Nothing in the time range matches* shows only when the whole range was
  checked, and never for the range New run starts with while it finds the first event; once found, a note says
  where the data is instead.

The chunk size is the largest common size (1 minute up to 7 days) that keeps every one of these true:

- **Rows:** only when the row limit applies (Search only, Direct to Stream, and Lakehouse exports with tee
  on), a chunk holds at most half the row limit, even in the busiest period.
- **Retry size:** the busiest chunk holds at most about 1,000,000 events, even when the results limit is far
  higher (up to 10,000,000), so a failed chunk never redoes a huge search.
- **Time:** each search should take about 10 minutes, counting writing at about twice the cost of reading.
- **Timeout:** each search stays under half of *Cancel a chunk after*.
- **Most events per request:** for a Generic HTTP API source (a migration from Exabeam, Datadog, Elastic,
  Grafana and the other tools, or Any API) with *API limit per request* set, the busiest chunk holds at most
  half of it. The count goes through the same connection, so the API answers it the way it answers a chunk. A
  chunk that returns the full limit is marked cut off by the API and split where that can't copy anything
  twice. There's no time estimate for APIs, because a call's time follows what it returns. Splunk counts with
  `| stats count`; Splunk job-and-pages and Cortex XSIAM can't be counted up front, so the range is split into
  about 24 searches.
- **Partitions:** a day-partitioned source reads the whole day anyway, so chunks grow to a day when nothing
  else stops them.
- **Count:** the run stays under *Maximum chunks per run*. If no size fits, the app says how many runs to
  split the range into.

With an estimate, three recommendations appear as tiles: *Safer* (smaller chunks, cheap retries, far from
every limit), *Balanced* (the default) and *Faster* (fewer, larger chunks, still inside the results limit).
Each says how many searches it makes, how long the run should take and how much a failed chunk redoes.
Choosing a tile applies it and turns Recommended chunks on. A tile is left out when it would come out the same
as Balanced or could not start.

Below the recommendation, a table shows a few smaller and larger sizes. For each it gives the number of
searches, the events in each, how long each search and the whole run should take, and an outcome:
*Recommended*, *OK*, *Slower* (more, shorter searches), *Risky* (long searches, near the timeout or the row
limit) or *Blocked* (too many chunks). The recommended row is purple. On a narrow window the table hides how
long each search takes, then the events in each, then the whole run, so *Use* is never cut off. These are
estimates from the samples; *Test query* gives a measured time. Change the size yourself and the
recommendation turns off; *Use recommended chunks* turns it back on. Run again keeps the earlier run's sizing.

The blue estimate box always describes the size that is selected now. When you pick another size it says *Your
choice* with that size's outcome, then what each chunk holds against the row limit (including busy periods),
how long each search and the whole run should take, and how it compares with the recommended size. It turns
amber for a risky or slow size and red when the run could not start. *Use recommended* in the box switches
back.

### Stored objects {#storage-objects}

For Lake, S3 and other object-store datasets, the estimate also runs `.show objects("dataset")` over the
range. It lists the stored files and their sizes without reading them, so it costs almost nothing. The
estimate box then says how many objects and bytes (as stored, usually compressed) the range holds, and about
how much stored data each chunk reads. When objects cover much more time than a chunk, it suggests slightly
larger chunks, because neighbouring chunks would read the same objects. Lakehouse datasets don't list objects
and are left out.

For S3, Azure Blob, Google Cloud Storage and Amazon Security Lake datasets (and Dataset views over them), the
listing also gives when the oldest and newest objects were written (`lastModified`). If the time range has no
objects, the app lists the bucket over all time (about 2 minutes per million objects; nothing is read) and
offers the range that has them, from a day before the oldest object to the hour after the newest; if the
objects cover only part of a long range, it offers the narrower range. *Use this time range* sets it, and
nothing changes until you choose it. This needs *Recommended chunks* on (the default). Cribl Lake is left out,
because its objects are written when the data is exported to Lake, not when the events happened.

### Cost preview and approval {#cost-approval}

The Summary shows what the run is expected to take: events, data read, the number of searches, total search
time across all chunks, an estimate of the bytes sent to Stream (for Direct to Stream and Stream destinations:
the data read plus about 64 bytes per event and the extra fields, once per Stream copy), and how long from
start to finish. Cribl bills Search by compute, so these are the figures that drive cost. When a run is over
the thresholds in *Settings > Approval for big runs* (1 TB read or 24 hours of searching by default), Start
asks you to approve it by typing the run name. The run records who approved it, when and why, in its Activity
and its report.

{#credits} **Credits (1.3.134).** Set your own rates under *Settings > Approval for big runs > Credit estimate (your rates)*: credits
per search hour and per TB read. The cost line then adds *about N credits at your rates in Settings*. It is
your rates times the estimate, not Cribl's bill; leave both empty for no estimate. The thresholds stay in
Settings rather than per run on purpose: they are the workspace's cost gate.

### Splitting a run that is too big {#split-runs}

When the chunks are over *Maximum chunks per run*, New run offers *Start N runs back to back*. It creates that
many runs, cut on chunk boundaries so together they cover exactly the range, named "(part n of m)". Each part
waits for the one before it to finish (whatever the outcome), then starts on its own. Lake parts each get
their own cache dataset.

### Verify counts against the source {#verify-counts}

An option in New run. After the chunks finish, and after the app's own count of the destination settles, it
runs one count search per chunk (`<your query> | summarize n=count()` over that chunk's window), as many at a
time as the run's chunks, and compares each with what the chunk delivered. For a Lake cache and a tagged
export, that is the exact number of events with that chunk's attempt tag in the dataset. For Direct to Stream
it is what the send reported, and for an untagged export what the export reported writing. The chunk table
gets a Source column and a *Differs from source* filter, and the Validation tab says how many events are
missing or extra. A Lake run is checked before you deliver, and a mismatch stops automatic delivery. Missing
events can also be late data that arrived after a chunk ran; extra events usually mean a retried attempt was
delivered twice.

### Late data {#late-data}

Events can reach a dataset minutes or hours after their time. With *Recount late data after (minutes)* under
Delivery and checks, the app counts every chunk's window again that long after the run ends (up to 7 days),
with your browser closed, and compares it with the count when the chunk ran. The run page's *Late data* card
lists each window that gained events and how many. It only reports: *New run for these windows* opens New run
over them, which delivers every event in those windows again, not only the late ones, so New run warns about
the duplicates first. Retrying the run clears the recount. When the range ends at or near now, New run warns
that the last minutes may still be filling in and offers *End 5 minutes ago*.

### Several runs at once: back to back, staggered or parallel {#staggered-starts}

Many runs starting together all launch their first searches at the same moment, which can fill Cribl Search's
queue. You can choose how runs start:

- **Back to back** (cascade): each run waits for the one before it to finish. Gentlest; takes longest.
- **Staggered**: each run starts a set number of minutes after the one before.
- **All at once**: every run starts now. Fastest, if Cribl Search has room for all their searches.

New run shows a recommendation. It adds up the searches the new runs and the runs already going would run at
once, and compares that with what Cribl Search allows now (your Usage Groups and dynamic concurrency; see
Search capacity), or, when the app can't read that, Settings' *Parallel searches at a time (maximum)*. For a
single run, *When to start* offers Now, In N minutes, or After another run finishes. Schedules have *Spread
start by up to*: each start moves by a stable 0 to N minutes, so schedules due at the same time don't launch
together, and the time range each run covers stays the same. Whatever you choose, the engine still slows down
on its own when Cribl throttles or its search queue is full. *Room to start now* says what running runs are
set to use and how many searches are running right now; it updates every 15 seconds while How it runs is open,
and *Refresh* reads it at once. The server-side engine starts every free slot in one step, as many as its
calls a minute allow (45% of the workspace's app backend limit, 25 when it can't read it; see Search
capacity).

### Search capacity {#search-capacity}

*Parallel searches at a time* goes up to what Cribl Search allows, which New run reads when it opens and every
30 seconds (and *Change parallel searches* when you open it), for example: *Cribl Search allows 4 searches at
a time now (set by dynamic concurrency on a 4-CPU Leader), and it can grow to 32 as load allows; 1 is running,
so 3 are free.*

- **Dynamic concurrency** (on by default in Cribl Search) moves the system's Overall limit with CPU and memory
  load, up to a ceiling that is a percentage of the Leader's CPUs: 800% of 32 CPUs is 256. The field goes up
  to that ceiling; above what Cribl allows now, the extra searches wait in Cribl's queue until the cap grows
  or others finish.
- **A percentage on a Usage Group limit** is a share of that group's Overall limit when it has a number, else
  of the system's current cap; with dynamic concurrency off, of the Leader's CPUs. Fractions round up, at
  least 1.
- **The tightest limit wins**, and **free now** is that limit minus everyone's running searches. While the
  app's own sizing searches run, *How it runs* says *Evaluating the source* and holds the warning (they take
  slots too), then reads what is free again when they finish.
- Settings' *Parallel searches at a time (maximum)* is an app-wide limit on top (3 by default, up to 1,000;
  new runs start at 2). When the app can't read Cribl's limits, it allows up to 20, as before.
- **Always within Cribl's limit.** Whatever a run is set to, the engine never starts more searches at once
  than Cribl Search allows the app now. New run records the limit it read, so the first searches keep to it
  too; a run from a schedule or Chunker reads it before its first search. It is read again every 30 minutes
  (every 5 while Cribl queues the run's searches), and the run log says when the limit holds the run below its
  own number.
- The server-side engine reads the workspace's limit on app backend calls (Settings > Global > App Platform >
  Leader requests limit; 100 a minute on Cribl.Cloud, 50 by default elsewhere) and uses 45% of it each minute,
  so a UI kick and the minute's tick together stay under it (1.3.59; 25 when it can't be read, and for 10
  minutes after Cribl answers 429). Starting a search is one call, so with 100 a run set to 30 starts about 25
  in its first minute and the rest in the next (before 1.3.59: 7). One Search history call checks up to 50
  running searches (1.3.58).
- A chunk's *Duration* is Cribl's own search time, not the time until the engine noticed it finished.

### Results limit and Usage Groups {#results-limit}

Every chunk is one Cribl Search search, and a search keeps at most its Usage Group's *Results limit* of events
(50,000 by default, up to 10,000,000). Runs execute as the app, so New run reads the Usage Groups, finds the
app's group (`default` unless an admin moved it), caps it by the `system` group, and shows that limit under
the chunk options. The row limit under *Limits* follows it until you change that yourself.

Where the limit can cut events off (Search only, Direct to Stream, and Lakehouse exports with tee on), the app
compares it with the busiest chunk at the selected size. Near or over the limit, it suggests a round limit
with room to spare and offers:

- **Use for this run only:** adds `set max_results_per_search=N;` to every chunk. Cribl lets only Search
  Admins raise a limit this way.
- **Raise Usage Group "…":** changes the Results limit of the app's group for every member. The confirmation
  names the group, its member count and the old and new limit. Nothing else in the group changes.
- **Raise the system limit:** only when the new limit is above the system cap. That changes the cap for every
  search in the workspace, so the confirmation says so.

Changing a Usage Group needs the Search Admin permission, and the app never changes one without your
confirmation. When even 10,000,000 is not enough for the busiest chunk, use smaller chunks.

### Event tags {#event-tags}

*Add tags to every event* writes one array field (`ss_tags` by default) to every event the run sends or
writes, for example `ss_tags=["ss_26120514", "replay"]`. The suggested tag `ss_{YYmmddHH}` becomes the hour
the run started in UTC. Recommended tags describe the data and where it goes: the run ID, `src_<dataset>` for
each dataset read, and `replay`, `backfill` or `migrated`. Type your own too, up to 20. Tokens `{YYmmddHH}`,
`{YYYYmmddHH}`, `{YYYYmmdd}` and `{run}` are filled in when each run starts, so every scheduled run gets its
own values. To find a run's events later: `| where tostring(ss_tags) contains "ss_26120514"`.

### Date suffix on new datasets {#dataset-suffix}

When a run exports to a new Lake or Lakehouse dataset, *Add the date and hour to the new dataset's name* is on
by default. The dataset is created as the name you typed plus `_YYYYmmddHH` in UTC, for the hour the run
starts (for example `fw_backfill_2026120514`). The hint under the checkbox and the Start confirmation show the
exact name. Each run, including each run a schedule starts, writes to its own dataset; Run again stamps the
typed name afresh rather than adding a second suffix. Turn it off to create, or keep exporting into, exactly
the name you typed. Existing datasets are never renamed.

### Query tips {#query-tips}

Under the query, the app lists ways to make it faster or safer, worked out from its syntax and from the size
scan. They follow Cribl's *Optimize Log Searches* guidance. Where a change is safe to make for you, the tip
has an *Apply* button; tips whose fix can change which events match say *Apply (check results)*, so run *Test
query* afterwards.

- **From the syntax:** name the datasets (no wildcards); move `| where field == "value"` filters into the
  first line so Cribl can skip data while reading; use `has` rather than `contains` for whole words; put
  `lookup`, `join` and `sort` after the filters; combine `extend`s with commas; and warnings that `sort`,
  `limit`, averages and distinct counts work per chunk, not across the run.
- **Coordinator:** a `send` after `sort`, `summarize`, `join`, `limit`, `dedup` or `top` can't run in parallel
  on the executors, because Cribl gathers every event on the coordinator first; and a large export or Lake
  cache run (over 10 million events, or a week or more without a scan) is reminded that every export goes
  through the coordinator, so Stream Replay (no search, for S3 and Lake) or Direct to Stream (the fastest
  search-based way) is the faster bulk path.
- **From the scan:** nothing matched; events are large, so keep only the fields you need; reading is slow, so
  filter on partition fields; the data is bursty; and `send` is faster without tee for large replays.

### Ask Chunker {#ask-billy}

*Ask Chunker* in New run opens a conversation with Chunker, the Cribl AI Copilot. Chunker is told what the app
can do, the current query, datasets, time range, delivery and chunks, the size estimate and the query tips, so
you can just describe the goal, for example "replay last month of firewall denies to our SIEM without
duplicates". Chunker can ask questions back. The drawer and the queries and code Chunker writes carry Cribl's
AI gradient (teal to purple), so you can tell what the AI wrote from what the app shows.

- `/query` followed by a description writes KQL with Chunker's KQL assistant. *Use this query* puts it in the
  query box.
- `/optimize` rewrites the current query to read less data and explains each change.
- `/explain` explains the query stage by stage.
- `/plan` recommends the delivery (replay to Stream, collect then deliver once to one or more destinations,
  export to Lake or Lakehouse, or keep in Search), a chunk size and whether to keep results in Search history.
- The app asks Cribl's `cribl_copilot` agent first, then `open_investigator` and `search_agent`. If none
  answers, *Chunker couldn't answer* lists each agent with its HTTP status and error.

When Chunker recommends settings, they appear as a card; *Apply these settings* changes only those fields in
New run. Nothing starts until you choose Start run. Chunker needs Cribl AI turned on for your organization
with its terms accepted (Settings > Global > AI Settings). Chunker can be wrong, so check its query with *Test
query*. The conversation is not saved when you leave New run.

### Several datasets in one run

Pick more than one dataset in New run and the query reads them together with `(dataset="a" or dataset="b")`,
which Cribl Search runs as one search. Every chunk then covers the same time window in all of them, so their
events reach the same destination (a Worker Group, a Lake cache or an export dataset) in one run, with one set
of chunks, retries and validation. The rest of the query (filters, `project`, extra fields) applies to all of
them. Use *Test query* to check that events from each dataset look as you expect. *Fields* chooses exactly
what the destination receives. Each row of *Fields to send* is one field the destination gets: type the name
to send it as, and pick which field of each dataset fills it (or *Not sent*). Picking differently named fields
combines them, so `src_ip` from one dataset and `source_ip` from another both arrive as `source_ip`; *Fields
that look like the same thing* suggests such pairs. Add fields from the list underneath, filtered with *Show
fields from*. The first field you add brings `_time` with it, first in the list, so events keep their original
time; you can remove it. The footer shows how the query will end, for example `| extend source_ip=case(dataset=="fw", src_ip, dataset=="proxy", source_ip, dynamic(null)) | project _time, source_ip`.
Every dataset needs at least one field. When the query summarizes or projects first, events no longer say
which dataset they came from, so each row takes one field for every dataset.

### Scheduled runs {#schedules-in-detail}

In New run, set up the run as usual, then choose *Schedule…*. Cribl checks for due schedules every minute,
with no browser open, and starts each as an ordinary run you can follow, pause or stop in Runs.

- **Once:** starts that exact run (its own time range) at the time you choose.
- **Repeat:** every N hours, days or weeks, starts a run over the period that just ended. *Wait for late data*
  ends each run that many minutes before it starts. Each run begins exactly where the last one ended, so the
  destination gets every event once, with no gaps or overlaps.
- If Cribl misses starts (the app was off, or the schedule was turned off), it catches up one run a minute.
  Turning a schedule back on keeps its timing and lets you catch up or skip the missed periods.
- If a start would fail (for example, the query no longer passes the checks), the app turns the schedule off
  and shows why on the Schedules page instead of starting a broken run.
- **Continue from the last good chunk:** when a run ends without completing every chunk, the next run starts
  where its completed chunks stop, so the period it missed is searched again (at most 7 periods back, and
  never past *Maximum chunks per run*). Chunks after the first gap are searched again too, so their events can
  arrive twice. A Lake cache run that didn't complete is searched again in full, because its cache is
  delivered only at the end.
- Runs a repeat schedule starts can overlap if one takes longer than the period. Each run is independent, so
  this is safe, but they share Cribl Search capacity.

To change a schedule, choose *Edit* on the Schedules page for its name, timing and alert, or *Edit run
settings* to open it in New run, where *Update schedule…* saves the new settings into the same schedule.
Editing keeps its history; the next start is the time in the form.

### Alerts {#alerts}

*Post a short System Message at each stage* (on by default) puts one line in the Cribl notification bell when
the run starts, goes on hold in Stream, has its cache ready to deliver, starts delivering, and finishes or
fails, for example `"fw replay": cache ready, 30,000 events. Choose Deliver in Chunker.` The app posts these
itself, so they appear at once. Notifications to targets are one short line too. Under *Alerts* in New run
(and in a schedule), tick any combination: *If it fails or finishes with errors*, *If it is on hold or stuck*
(1.3.134: once per reason, after 10 minutes waiting for a commit and deploy in Stream, a change in a
Collector's files or other searches to finish, or an hour with no chunk finished while chunks run; a paused
run never alerts, and without targets it is written to the run's log), *When it finishes with no errors*,
*While it runs: a progress digest* and, for Lake cache runs, *When the cache is complete* (every chunk is in
and the totals were checked, before anything is delivered). A progress digest lists the jobs finished since
the last one (how many, the time they cover, their events, and how many of the run are done), every N jobs (25
by default) or N minutes (30 by default), whichever comes first, never closer than 5 minutes apart; New run
estimates how many the run sends. A run routed to a Cribl Lake Destination sends its success alert after the
Lake arrival check, with what it found; failures alert at once. A Lake cache run's success reads *When it is
delivered to the destinations*, so ticking both gives two notifications: cache ready, then delivered. Nothing
ticked means no alert. The Runs page shows a banner for finished runs that alerted until you dismiss it. Under
*Notify*, also pick any of the notification targets set up in Cribl (System Messages, which is the Cribl
notification bell; Webhook, Slack, PagerDuty, Amazon SNS, Email), the same ones Cribl Search alerts use. Email
targets need recipients. Under *Test before the run*, *Send test email* sends one now and shows Cribl's error
if it can't. *Send test message* puts a test message in System Messages now, and *Send test alert* sends a
test through the same path as a run's alert to every picked target, within about 1 to 3 minutes. Each
notification is a short summary written into the notification, with no Cribl template variables and no result
table: one line, such as `Chunker: "fw replay" finished: 24 of 24 chunks.`, and for email a subject naming the
run and its outcome plus a few lines (outcome, chunks, delivery, run id). Alerts go out only after the run
ends (or when the cache is ready), never at the start; an email that seems early belongs to an earlier run or
a test alert, and its subject says which. Email can take a few minutes more than other targets, and the run
page counts down to when Cribl sends it. No target yet? Choose *New target…* to create a Slack, Webhook,
PagerDuty, Amazon SNS or Email target without leaving the app. You review exactly what will be created before
it is saved. Targets are shared across your Cribl org (Cribl Search alerts can use them too), creating one
usually needs an admin role, and secrets such as webhook URLs and keys go straight to Cribl and are never
saved in the app. The app never edits or deletes targets.

{#alert-flood} **No alert floods (1.3.134).** Three limits hold together. Each run keeps its own alert limit
(below). The runs of one Continuous Copy or schedule share that limit, finish alerts included, so a copy that
finishes a window every few minutes can't alert every few minutes. And the whole workspace sends at most 60
alert notifications and System Messages from Chunker in any hour, all runs together: *Settings > Alert flood
guard* sets it (5 to 1,000). Past it, the rest of the hour is held back, each run's log says what, and one
System Message, at most one an hour, says Chunker is holding alerts back. Stage messages, the missing-target
message, a copy's behind message and the test buttons take a slot too, and a test is refused while the
workspace is full. If the app can't read its alert ledger, it holds the alert back rather than risk sending it
twice or flooding.

{#alert-limit} **Alert limit.** With targets picked, *Alert limit* sets how many alerts the run may send in
any time frame: *At most this many alerts* (1 to 500) *In any* 15 minutes, 1 hour, 4 hours, 12 hours, 1 day or
7 days. The default is 20 in any hour. Every alert counts: progress digests, cache ready, the restore alert, a
Stream pause and Send alert. An alert over the limit isn't sent; the run's Activity says it was held back, the
run page counts them, and the next alert that does go out says how many were held back since when. The finish
alert still goes out over the limit unless you tick *The finish alert counts too*. New run warns when the
progress digests alone could pass the limit. Change it any time, also while the run goes, from the run's …
menu, *Alert limit…* (or *Change the limit* on the held-back notice); alerts already sent count toward the new
limit. Schedules keep the limit of the run they were saved from.

Cribl only sends notifications from scheduled saved searches, so the app does it this way: when the run
finishes, it writes one alert event to the Lake dataset `chunker_alerts` (kept 30 days), then creates a saved
search for that alert, `chunker_alert_<alert>`, scheduled once for the next whole minute (at least a minute
away). It reads only that alert's event and notifies every picked target once, with the run name, status and
chunk counts. Cribl sends it about 1 to 3 minutes after the run finishes, whether it completed, failed or
ended with errors, plus the target's own delivery time. The app deletes each alert search about 30 minutes
later; *Health* lists them under *Alert searches*, with *Delete*. Older runs that sent their alert to Stream
still do. Cribl copies every notification to System Messages, so when you pick System Messages with other
targets the app doesn't send it separately and the bell shows each alert once.

**No email?** First check your Spam or Junk folder: spam filters often catch these automated messages. Mark
one *Not spam* (or add a filter for `criblcloud.email`) so later ones reach your inbox. Then open Logs: "Cribl
sent the alert notification …" means it left Cribl, and delivery happens outside your workspace. Use *Send
test email*. The Cribl.Cloud `system_email` target sends from `do-not-reply@…criblcloud.email`, so check spam
and allow that domain; it needs an Enterprise plan. Cribl answers OK to a `system_email` test even when email
is turned off for the workspace (a known Cribl issue), so the app also looks in Cribl's log for "Email target
system_email is disabled" and shows an error when it finds it; only Cribl Support can turn it back on. If
nothing arrives, not even in spam, open a Cribl Support case with your organization ID, the address and the
time.

**Send it again.** *Send alert* in the Runs table, or *Send the alert again…* in a run's … menu, opens a
dialog that sends a finished run's alert again, with its results as they are now (outcome, chunks, events and
delivery), whatever the run alerts on. It starts with the run's alert targets: pick others, change the email
recipients or create a *New target…*, and test first if you like. What you send to becomes the run's alert
targets, and a run with none can get some here (*Send an alert…*) without turning on its automatic alerts. The
app's engine sends it about 1 to 3 minutes later, and Activity says when Cribl sent it. On Logs, Cribl's
"Parsing of value expression failed. Interpreting as a string literal." (`func:clone`) shows as Info with a
note: Cribl logs it every time it builds an email notification, and it is harmless. So does "Error deleting
notification", which Cribl logs for each saved notification when its notification service restarts, just
before it sets them all up again.

**Checks.** When a run starts, scheduled ones too, the app checks that each alert target still exists in Cribl
(the built-in System Messages and `system_email` always do): a missing one is a warning in Activity, the alert
still goes to the others, and with none left a System Message says so. A few minutes after an alert's send
time it reads Cribl's notifications log, and Activity (and the flow diagram's Notify box) says *Cribl sent the
alert notification to … at …*, that Cribl hadn't sent it 12 minutes later, or that Cribl reports the target
turned off. Cribl doesn't report email delivery, so "sent" means it left Cribl. Each alert has its own
one-time saved search, so deleting an old one can't stop later alerts.

### Duplicates, secrets and personal data {#safeguards}

- **Duplicates:** for Direct to Stream, the Lake cache and exports, New run looks for earlier runs that
  delivered an overlapping time range to the same destination. Destinations don't remove duplicates, so Start
  waits until you confirm.
- **Secrets and personal data:** extra fields, tags and send URLs are checked for things that look like keys,
  tokens, passwords, private keys, card numbers, email addresses and similar. They would be copied into every
  event, so Start waits until you confirm. The check is pattern based: a match is a reason to look, not proof.

### Run report and chunk queries {#report}

*Show the query each chunk runs* (in New run, and in a run's menu) lists exactly what each chunk sends to
Cribl Search and its time range. A run's menu also has *Download report*: a Markdown file with the settings,
the outcome, counts, chunks that need attention, every chunk and the recent activity, ready to attach to a
ticket.

### Long searches

Each chunk's search runs in Cribl Search until it finishes. A server-side run keeps checking it every minute
with no browser open, for as long as the run takes. A chunk is canceled only after *Cancel a chunk after* (60
minutes by default, up to 24 hours), which you can raise per run.

### Delivery

- **Direct to Stream.** Each chunk ends with `| send` to the Worker Group you choose. Chunks are delivered as
  they finish. Pick a Worker Group from the list (the run can also route the events to chosen Destinations;
  see *Stream routing* below), or choose **Custom URL** and enter an IP or DNS name with port (for example
  `https://10.0.0.5:10200`) for an on-prem or hybrid Stream group. Cribl Search POSTs NDJSON with no auth
  header, so the URL must be a Cribl HTTP Source or HTTP/Raw HTTP Source, not Splunk HEC directly; to reach
  Splunk, route that Stream group to a Splunk HEC Destination. Custom URLs need the Search Admin role and an
  address Cribl Search can reach.
- **Cribl Lake cache.** Each chunk is tagged and saved to a temporary dataset (`{{CACHE_DATASET_PREFIX}}<run id>`).
  The app counts the cache until the totals settle, then waits for you to choose *Deliver* (unless *Deliver
  automatically when the cache is complete* is on). While it waits, the run page asks *The cache is complete:
  deliver it now?*, with what goes where; *Not yet* keeps it waiting. Tick the *When the cache is complete*
  alert to hear about it. Only the latest successful attempt of each chunk is counted and delivered, so
  retried and split chunks are never delivered twice, and the tag fields are removed first. \
  **Destinations.** Add up to five, in any mix: Stream groups or custom URLs, Lake datasets and Lakehouse
  datasets, new or existing. A new Lakehouse dataset can go on an existing engine or on a new one: the run
  asks for a new engine as soon as it starts, so it provisions while the chunks run, and only that destination
  waits for it to be Ready (engines are billed by size until you delete them). The source is searched once;
  every destination is fed from the cache in batches of up to 24 chunks or about 5 million events, the run's
  chunks-at-a-time searches at once, so no single search carries the whole cache through the Search
  coordinator. The run page lists each destination with its batches, events and errors. A failed batch is not
  retried on its own, since it may have delivered part of its events: *Deliver again* reruns only the failed
  batches. Tagged Lake and Lakehouse destinations get a new `sc_try` per attempt, and the Destinations table
  shows a query that leaves out attempts that failed part-way. The cache is deleted, if you left that option
  on, only once every destination has its data.
- **Export to a Lake or Search dataset.** Each chunk writes its events with `export to lake` or `export to search`
  into a dataset you keep. With tags on, the app counts every chunk exactly afterwards and reports events left
  behind by retried attempts, with a query that excludes them. Needs the Search Admin or Editor role.
- **Search only.** Results stay in Cribl Search history.

**Keep the results in Cribl Search history (tee=true)** is on by default for exports, the Lake cache and
sends. Each chunk's search job then holds the events it wrote, not just write statistics. A Lakehouse export
with tee on is capped at the "max results per search" limit, so the app turns tee off by itself when chunks
are larger than half that limit, and says so. A Lake export with tee on still writes every event; only the job
keeps fewer, so its count can show as a minimum (≥). New Lake datasets are created as dataset type v2 unless
you choose v1; v2 needs an Enterprise license with Search v2 turned on. Wherever the app creates a Lake
dataset (Export to Lake, a Lake destination of a Lake cache run, a Lake dataset written through Stream), its
format is JSON unless you choose Parquet (the Re-partition by hour goal picks Parquet). Lake Partitions aren't
offered: they are cardinality settings that belong with the Stream Workers that write the data. An existing
dataset keeps its own format. For S3, Azure Blob or Google Cloud Storage reached through a Stream Destination
(federated), the format (JSON, Raw or Parquet) belongs to that Destination and the app never changes it: Route
to Destinations shows what each picked one writes, and *Format that lands in object storage* says which to
change in Stream (Data > Destinations > General Settings > Data format) when it differs from the one you
choose. The app won't create a Lake dataset whose name is still being deleted, or that differs from an
existing one only in letter case.

### Stream Replay: a Collector in Stream, chunk by chunk {#stream-replay-collector}

Start from the *Stream Replay* goal. Nothing is searched: each chunk is one run of a Collector in a Cribl
Stream Worker Group over the chunk's own window, and the group sends what it collects on. In *Sources*, pick
the Worker Group and where the Collector reads:

- **A saved Collector.** Any Collector already saved in the group: S3, Cribl Lake, Azure Blob, Google Cloud
  Storage, REST and so on. It keeps its own sign-in in Stream; the app only sets each run's time range (and,
  if you choose, the run's Event Breaker rulesets), and never changes the saved Collector. Use this for access
  keys or any setting the app doesn't offer.
- **Create Collector** (1.3.113), beside the saved Collectors, on the Stream map and through Ask Chunker,
  saves one to reuse: name it and Chunker saves `chunker_` and your name, marked Keep, so no cleanup rule
  removes it. Start from *a Cribl Search S3 provider* (Chunker copies only its region and how it signs in: the
  Workers' own AWS role, or the role it assumes with its External ID; take the bucket, path and region from
  one of the provider's datasets or type them), *an S3 bucket* or *a Cribl Lake dataset*. A provider that
  signs in with access keys can't be copied: save that Collector in Stream with the keys or a secret. The
  dialog lists what Create does; it saves the Collector (and the app's ruleset when one is being made),
  commits only those files and deploys the group, and holds, saving nothing, when someone else's change is in
  those files or the group has commits not deployed. With an S3 or Lake source already filled in, *Save as a
  named Collector to reuse* opens it with those settings.

Only *A saved Collector* uses a Collector you made in Stream. For the other three (a Cribl Lake dataset, an S3
bucket, a Cribl Search dataset) you build nothing in Stream:
the app creates the Stream Collector configuration from what you pick, and the notice under the choices says
so for each one and, once the source is complete, names the Collector it saves at Start (after you review the
change; it commits only its own files, `jobs.yml` plus `breakers.yml` or `outputs.yml` when it makes a ruleset
or a Lake Destination, and deploys the group). *Collector setup* marks that step *(the app creates
it)*.

- **A Cribl Lake dataset.** The app saves a Cribl Lake Collector for it. No credentials are needed.
- **An S3 bucket.** Bucket, optional path, region and a role to assume. The Collector signs in with the
  Workers' own IAM role, and assumes the role you give on top of it. The app never takes access keys. A path
  with time tokens, such as `/fw/${_time:%Y}/${_time:%m}/${_time:%d}/`, makes each chunk list only its own
  folders, which makes long replays much faster. Give the External ID too when the role's trust policy
  requires one.
- **A Cribl Search dataset.** An S3 dataset already set up in Cribl Search. The app copies its bucket, path,
  region and its provider's role and External ID into an S3 Collector; access keys are never copied (Cribl
  hides them anyway). Everything copied stays editable. When the dataset reads several locations, pick one.
  Search's Datatypes and DDSS layout don't carry over: Stream breaks events with the group's own Event
  Breakers.

#### The Collector setup guide {#collector-setup-guide}

Under the source, *Collector setup* checks what the Collector needs, read-only, and says what to do in Stream
or AWS:

- **Worker Group.** Provisioned, with Workers connected. An Azure-based group has no AWS identity, so it can't
  sign in to S3 with a role: save a Collector with keys in Stream, or pick an AWS-based group. A hybrid group
  signs in with its hosts' own AWS identity.
- **Collector.** When nothing is set up in Stream (no saved Collectors), choose a Lake dataset, an S3 bucket
  or a Search dataset and the app saves one at Start, or create one in Stream (Data > Sources > Collectors),
  commit and deploy it, and choose Reload.
- **Who signs in to AWS.** The Collector runs as the Worker Group's AWS principal, which is not the one Cribl
  Search uses (`search-exec-<workspace>`). So a bucket Search reads isn't automatically readable by the
  Workers. The guide works out the group's ARN from the workspace; confirm it in Cribl.Cloud under Access >
  Trust and correct it in the field if it differs (kept in the app for that Worker Group, for everyone using it).
- **Trust.** With a role to assume: the trust policy statement to add to the role, beside the one for Cribl
  Search, with the External ID.
- **Permissions.** `s3:ListBucket` on the bucket and `s3:GetObject` on the prefix, for the role; with no role,
  a bucket policy for the Workers' principal. A bucket encrypted with a customer-managed KMS key also needs
  `kms:Decrypt`.
- **Check access.** Runs by itself once the source is set (1.3.119), and again every minute while AWS refuses;
  the steps it settles show *Checking…* meanwhile and are marked done once it lists the files. Easy has no
  buttons; Expert adds *Check again*. A list-only Collector run over the first chunk: it finds files and
  collects nothing, and nothing is saved, committed or deployed. It reports the files found, or the AWS error
  with what to change. When AWS refuses the role, its error names the Workers' role, and the guide uses that
  ARN in the trust statement.
- **Commit and deploy.** For a Collector the app saves, whether the group has someone else's changes that
  would stop Start.

Each policy has Copy. A chunk that fails with an AWS error (AssumeRole, AccessDenied, a wrong region, a
missing bucket, KMS) says what to change too.

**Event breaking and counts.** A v1 Search dataset names the Event Breaker rulesets it uses (most use `Cribl Search`);
the app sets the ones the Worker Group also has on the Collector and names the rest, for which Stream's
defaults apply. Stream and Search don't always break the same files into the same number of events: on a live
Cribl Lake dataset, a Collector delivered about 2.4% fewer events than Cribl Search counted over the same
hour, while two adjacent chunks added up exactly to one longer run, so the chunking loses nothing. Before a
long replay, run a short one and compare its count with Search's.

**Event breaking.** The Collector cuts each file into events with the Event Breaker rulesets on it. With none,
Stream cuts on new lines and splits anything over 51,200 bytes. For an S3 bucket or a Search dataset, pick the
group's rulesets under *Event breaking* (each shows its rules; Stream tries them in the order picked). AWS
CloudTrail files are one JSON object whose `Records` array holds the events: when the path, the dataset name
or a Search Datatype says CloudTrail, the app suggests `AWS Ruleset`, whose JSON Array rule on `Records` makes
one event per record (its condition needs `CloudTrail` in the file's path, which AWS's own layout has). That
rule cuts any record over 51,200 bytes, and Cribl's own rulesets can't be edited, so the app says so once it
is picked (1.3.110). A JSON Array rule applies its limit to each record, and no record is bigger than its
file, so the app's own ruleset allows 134,217,728 bytes (Stream's highest) per record: no record is ever cut.
Choose *Let the app make it*, or copy the ruleset in Stream, set the rule's Max event bytes to 134,217,728 and
pick the copy. For a saved Collector it shows its rulesets. **The app chooses the ruleset itself** (1.3.118,
Easy and Expert), so nobody needs to know Stream's limits up front: from the names (CloudTrail, when nothing
in use splits its records or what is in use cuts them below 134,217,728 bytes), or else from a sample it
checks by itself, once per source. Whole arrays of records get a JSON Array ruleset on that field, with the
time field it finds; events cut at the size limit get `chunker_lines_large`, one event per line up to
134,217,728 bytes each. A notice says what it chose and why, with *Don't make it*, which it remembers. It
prefers the group's own ruleset for the data (Cribl's AWS Ruleset for CloudTrail); Cribl's rulesets can't be
edited and the app never edits anyone else's, so when that ruleset cuts events below 134,217,728 bytes it
saves a copy, `chunker_<name>_large`, with every rule at 134,217,728 bytes, and a rule whose condition misses
the files applies to every file. Expert adds *Copy a ruleset with Stream's highest limit*, with *Every file*
per rule; *Test with the new ruleset* saves and deploys it so a sample can use it. Only `breakers.yml` is
committed. On the Stream map, a ruleset only a running Replay uses with a saved Collector is a dashed line
from that Collector. A run from a saved Collector can break events differently for that run only (1.3.118):
pick other rulesets, or let the app make its own JSON Array ruleset (CloudTrail:
`chunker_json_array_records_eventtime`, 134,217,728 bytes per record). Only the run's copy of the Collector
names them; the saved Collector is never changed. For the app's own ruleset, Start saves it, commits only
`breakers.yml` and deploys the group. *Check a sample* (in Easy, *Test events*, 1.3.123; it lists up to 50 of
the events as the Collector breaks them) runs the Collector in Preview, as Stream's Run > Preview does:
nothing is sent. Stream starts a Preview job paused, so the app starts a capture, resumes the job, keeps up to
200 events for at most 20 seconds and stops once the job has ended. *Sample window* picks the first chunk, the
last 24 hours, 7 or 30 days, or all time. It says how many came back, flags events Stream cut at the size
limit (`__truncatedBytes`) and events that still hold a whole array of records. An empty sample says why, from
the job's own report: Stream's error and what to change (an AWS role the Workers can't assume, though Cribl
Search can), no files in the window, events read but all outside the window (their own time wasn't read), or
files read but no events yet. A Cribl Lake Collector that names no ruleset runs with Cribl's own `Cribl`
ruleset, which reads each event's `_raw` and `_time` from Lake's files (1.3.95); without it every event got
the time it was read and the run's window dropped them all. The *Debug log* lists each call and Stream's
answer (secrets and External IDs hidden), with Copy. For records in an array, choose *One event per record*
(split at ingest) or *Keep each file whole* (Cribl's default breaking) to compare the two in Lake or
Lakehouse; kept whole, the panel gives the Search query that unrolls it with `mv-expand`, and Stream's default
rule cuts events at 51,200 bytes. For a custom split, *Make a JSON Array ruleset* has the app make one of its
own (`chunker_json_array_<field>`: each item of the array you name becomes one event, its time from the field
you name, for every file the Collector reads); the sample then says how many events it would make. The sample
runs without that ruleset, since Workers only run deployed rulesets, and says when what it got is what the
ruleset fixes: the array still whole, records cut at 51,200 bytes, or every event dropped because each got the
time it was read (1.3.115). *Test with the new ruleset*, after you confirm, saves only that ruleset, commits
only `breakers.yml`, deploys, waits for every Worker and checks the sample with it; then keep it (Start uses
it as it is) or *Remove* it, which commits and deploys `breakers.yml` again. Someone else's change in
`breakers.yml`, or undeployed commits, hold it with nothing written. *Ignore event time* ends the sample
window an hour from now, so events stamped with the time they were read come through, and says how many got
it. Other rulesets of anyone's are never changed; for other kinds, add one in Stream under Processing >
Knowledge > Event Breaker Rules, commit and deploy, then pick it.

In *Destinations*, choose *Straight to a Destination* (any Destination in the group: Cribl Lake, Lakehouse, a
SIEM, S3; through passthru or a Pipeline you pick; the group's Routes are left as they are) or *Through the
group's Routes*, which decide, like any other data in that group.

Or land the replay in one dataset (1.3.116), an existing one or a new one made at Start. *Into a Lakehouse
dataset*: each Collector run adds `dataset` and `datatype` to its events (in the run's own copy of the
Collector; nothing saved in Stream changes and nothing is committed), so Lakehouse puts them in that dataset
without its Dataset rules, which every ingest on the workspace shares and the app never changes. They go
through the group's Cribl Search Destination. Lakehouse gives events older than a dataset's expected time
range the time they arrive (the real one kept in `_original_time`), so a new dataset expects events as old as
the replay, and an existing one that is too narrow gets a warning and *Widen … at Start*, which changes only
its expected earliest time. *Into a Cribl Lake dataset*: the app creates the dataset (retention, JSON or
Parquet) with the datatype Search reads it with, and its own `chunker_lake_<dataset>` Destination unless one
already writes there; it commits and deploys only `outputs.yml` (and `jobs.yml` when it saves the Collector),
with the same hold rules. The *Datatype* is detected from the sample check's events, then the source's names,
then the source dataset's own, then `generic_ndjson` or `cribl_lake_parquet`; with nothing to go on,
Auto-Datatyping decides. Change it if you know better. A new dataset's name ends with `_YYYYmmddHH` (1.3.123;
UTC, the hour the run starts), as new export datasets do, so each run lands in its own dataset; untick *Add
the date and hour* for the exact name. The app's own Lake Destination follows the new name.

{#try-first} **Try a short window first** (1.3.116), under the Destination: on by default when the replay
lands in a dataset. The run sends one short window before the rest (the first chunk, 15 minutes, 1 hour, or a
number of minutes up to one chunk), taken from the end the run starts at; it is part of the run, so nothing is
sent twice. When its Collector run ends, one small search counts where the events landed, again every 30
seconds until two counts agree (Lakehouse: at most 5 minutes; Lake: after about 5 minutes for Stream to write
its files, then at most 15): in the dataset with their own time, re-timed by Lakehouse (`_original_time`),
stamped with the time they were read, or in `main` with `_dataset_reason`. An existing dataset is counted
first. Then the run pauses, and its page shows what was sent, where it landed, a few events and the searches
to check it yourself, with *Continue the run*, *Check again* and *Stop the run*. To any other Destination it
reports what the Collector sent and pauses.

**Commit and deploy.** For a Lake dataset or an S3 bucket, at Start the app saves its own Collector
(`chunker_lake_<dataset>` or `chunker_s3_<bucket_path>`; a later run for the same data and rulesets reuses it
with nothing to write; other rulesets mean another Collector, so a run already using one is never changed),
and its ruleset when it makes one, then commits only those files (`jobs.yml`, and `breakers.yml` for the
ruleset) and deploys the group, and waits until the group runs that version and every Worker is healthy on it
(1.3.110) before the first chunk. Anything else uncommitted in the group (a colleague's Pipeline, a lookup)
stays exactly as it was. This is one of two places the app commits and deploys by itself, because you chose it in
New run; the other is a Stream cleanup someone approved. Cribl commits whole files and deploys whole versions, so when someone else has uncommitted changes in
one of those two files, or changes committed but not deployed that the deploy would make live too, the run
writes nothing and waits *on hold* (the run page and Runs say why), checks again every 30 seconds, and carries
on by itself once they are committed or deployed in Stream. Stop gives up. A saved Collector needs no commit
or deploy. The Collector and ruleset stay in the group for later runs, unless their removal is approved
(see [Cleanup and partial commits](#stream-cleanup)).

**While it runs.** The run page lists each chunk's Collector job and what it collected and sent. When the
group is at its limit of Collector jobs, the run waits and tries again. A chunk whose Collector failed after
sending some events is not re-run, because it would send them twice; one that failed before sending anything
is retried. Stop cancels the running Collector jobs in Stream. Stream Replay has no *Recommended chunks*
estimate: there is no search to count with, and each Collector run reports what it read. To size the Worker
Group for a finish time, see [Size for a finish time](#replay-sizing).

{#replay-live} **Seeing it work** (1.3.123). A running chunk's row shows what Stream reports for its Collector
job, every few seconds: events so far, files found and tasks done. Until a chunk finishes, the run says which
step it is on instead of only *Estimating…*: setting up Stream (saving the app's files, committing and
deploying them), waiting for the Workers to run the new version, on hold, or first chunks running. The set-up
and the server-side engine's one-minute steps are why the first chunk can take about three minutes. Click a
Collector job id to open it: its files, tasks, events, bytes and events outside the chunk's time (live while
it runs), Stream's task errors, *Live capture* (up to 50 of the events the job reads in the next 10 seconds,
as they come out of the Collector; it changes nothing and sends nothing) and, when the run lands in a Lake or
Lakehouse dataset, *Search <dataset>* over the chunk's window. The run's Results tab searches that dataset
too. Events sent to a plain Destination can be searched only through a Search dataset over the same place.

::diagram{name=stream-replay collector}

### Stream capacity: will it fit, and slowing down when Stream backs up {#stream-replay}

A big replay through a Worker Group shares its Workers with the live data already flowing there. For *Stream
Replay* and *Send to Stream* (or Direct to Stream), the Destinations step shows a *Stream capacity* card for
the group. It changes nothing in Stream; it reads:

- **The group's size.** Its connected Workers and Worker Processes, ARM or x86, and whether it is
  Cribl-managed. A Cribl-managed group is sized by ingest: its size runs from about 12 MB/s (1 TB a day) to
  180 MB/s, so the replay counts once, against ingest. For a hybrid group, Cribl's rule of thumb is that a
  Worker Process handles about 480 GB a day in and out on ARM and 200 on x86, so the replay counts once in and
  once per Destination.
- **Its load.** The bytes in and out over the last 15 minutes.
- **This replay.** What Stream will receive (the size estimate) over the run's expected time, once for the
  Source and, for a hybrid group, once for each Destination it routes to. When a managed group is tight, the
  card names the size that would fit.

It then says *Fits* (green), *Tight* (above 70% with the replay on top: live data may slow) or *Stream is the
bottleneck* (above 100%). For the last two it offers *Use N at a time*, the parallel searches that keep the
group under 70%. For more room without slowing the replay, give the group a bigger size, or add a Worker Group
just for the replay, in Cribl Stream under Worker Groups, or, for a Stream Replay, use *Scale up for this run*
(below).

#### Collector task slots and Scale up for this run (1.3.127) {#group-slots}

Stream runs a Collector job as tasks, one per file. A Worker Group runs at most 2 tasks per Worker Process at
once, and one job may use at most half of them (the group's job limits, under Worker Group Settings > Limits >
Jobs; the app reads them). So one Collector run at a time can never fill a group. With 6 Worker Processes
there are 12 task slots, at most 6 per run, and 2 runs at a time fill them. The *Collector task slots* card,
in New run and on the run page, shows the slots, how many are busy now, and how many runs at a time fill them,
with *Use N at a time*. *Compare sizes* lists every Cribl-managed size (from about 6 MB/s, 512 GB a day, with 3 Worker Processes up to
180 MB/s with 186) with its slots and the speed-up against today's size; on the run page, once the run has
moved data, it adds a best-case time left at each size.

**Scale up for this run** (Stream Replay, Cribl-managed groups, off by default) picks a bigger size and a
safety limit (12 hours by default). Before the first chunk the app changes the group's size and waits until
the new Workers are healthy, on the group's config version and steady for a minute. After 20 minutes it starts
anyway and says so, and *Start now* on the run page skips the wait. By default it then runs enough Collector
runs at a time to fill the new slots. When the run ends (finished, failed or stopped), or at the safety limit,
it puts the original size back, unless someone changed the size meanwhile: then it leaves their size and says
so. When two runs scale the same group (1.3.152), the second shares the scale-up (and only grows it if it needs
more), and the original size comes back when the last of them ends. *Put size back* does it at once. Cribl.Cloud bills the bigger size while it is set. From 1.3.134 the
put-back at the run's end is a cleanup task you approve, at Start or on the run page; the safety limit applies
either way. On demo, 12 MB/s to 24 MB/s added a Worker about 4 minutes after the change; it left about 5.5
minutes after the size was put back.

#### Size for a finish time (1.3.134) {#replay-sizing}

For a Stream Replay, the Destinations step lists the source's files in the range (no data is read) and asks
when the replay should *Finish within*, from 1 hour to 3 days. Every size the app can set (the size now, or a
bigger Cribl-managed one) gets an estimated time, and the smallest one that finishes in time is recommended.
Pick any of them: a bigger one becomes Scale up for this run, kept up to twice the estimate plus an hour. It
is a best case. Stored files count as 8 times bigger in Stream (gzip'd JSON), each size is planned at 80% of
its rating less what the group takes in now, a scale-up adds about 5 minutes, and the source and Destination
are assumed to keep up. With no Search dataset to list, type about how much the source holds. Expert adds the
table of every size.

**Slow down when Stream backs up** (on by default, also for a Lake cache delivered to Stream) watches the
group while the run sends. Every 2 minutes it reads the group's metrics. While a Destination the run routes to
(or, when Stream's own Routes decide, any Destination) or the Cribl HTTP Source backs up, the run starts one
fewer search (or Collector run) at a time, down to one; after 6 minutes clear it adds one back until it is at
your setting again. Destinations that were already red before the run started are ignored. Run status shows it
under *Handled*, the Deliver step turns yellow with *Stream is backing up*, and the run's log says what backed
up. Searches already running are never interrupted. If the app can't read the metrics (they need the
workspace's metrics API), the run says so once and carries on at your setting. Ask Chunker can check a group
too ("will a 2 TB replay fit default?").

::diagram{name=stream-replay}

### Stream routing: Search → Cribl HTTP → Route → Destinations {#stream-routing}

`send` delivers to the Worker Group's Cribl HTTP Source (`in_cribl_http`, port 10200). From there, Stream's
Routes decide where the events go. When you choose a Worker Group, New run checks that source: it must exist,
be on, and send to Routes. If it is off, you can have the run turn it on. Workspaces with Access Control Lists
turned on can't be reached by `send` at all.

- **Route to Destinations (recommended).** Choose one or more of the group's Destinations. When the run
  starts, before any chunk sends, it adds **one** Route at the top of the group's Routing table that matches
  only this run's events (`__inputId=='cribl_http:in_cribl_http' && sc_route=='<run>_<target>'`). With one
  Destination the Route points straight at it; with several, at one Output Router whose rules copy every event
  to each of them. Every other Route, Route group and comment is sent back unchanged. While the run sends,
  every 5 minutes it checks that the Route is still there, on and unchanged, and that the Output Router, the
  Destinations and the Cribl HTTP Source are too. If one is gone, the run pauses (a Lake delivery holds) and
  alerts its targets; *Resume* sets the Route up again and waits for your commit and deploy.
- **Commit and deploy, after you review; the run waits on hold.** The run never commits or deploys by itself.
  Once it has added the Route (and any Output Router, Lake Destination or Source change), the run is *on
  hold*: a dialog and the run page's *Stream routing* card say exactly which files to commit (only the ones
  that changed: `pipelines/route.yml`, and `outputs.yml` or `inputs.yml` when needed) and which Worker Group
  to deploy. The run checks every 30 seconds and starts sending by itself once the group runs the new version;
  Stop ends the wait. *Review, commit and deploy* on the run page shows each file's diff, what the app added,
  the other uncommitted files it leaves alone and any undeployed changes a deploy would also make live (tick
  to confirm), then commits only the app's files with a message naming the run and deploys that commit. It
  refuses when a file also holds someone else's uncommitted edits. Or commit and deploy in Stream. If the
  files already had someone else's uncommitted edits, or the group has committed changes nobody deployed yet,
  the run log and New run warn you, because your commit or deploy includes them too.
- **Pipeline.** The Route uses passthru, so events arrive as Search sent them. Pick another of the group's
  Pipelines to change them on the way. A reusable Route is one per Destination set and Pipeline.
- **What changes, before you start.** Start's confirmation lists each Worker Group's changes: the Route with
  its filter and Pipeline, an Output Router, Lake datasets and Destinations it creates, the Source it turns
  on, the files you will commit and the group you will deploy, and what happens after the run.
- **One run at a time per Worker Group.** Two runs never change the same Routing table at once: the second
  shows "Waiting for another Chunker run to finish changing …" and carries on when the first is done. The
  table is saved whole, so after each save the app reads it back; if someone saved Routes at the same moment,
  it applies its Route again on top of their table, up to three times, then waits and tries later. A person
  saving in Stream in the second between the app's read and its save can still be overwritten, because Cribl
  has no compare-and-set for the Routing table.
- **Cleanup.** When the run finishes, fails or is stopped, the server-side engine takes out what the run
  added, even with your browser closed, once someone approves it (from 1.3.134: at Start, on the run page or on
  the Stream map; older runs clean up as before). *Remove everything the run added* (the default) removes the Route, the
  Output Router and the Cribl Lake Destinations the run created (unless another Route or Output Router still
  sends to one); Lake datasets and their events stay, and so does the Cribl HTTP Source if the run turned it
  on. You can instead only disable the Route, or keep everything. Stream keeps running the old version until
  you **commit and deploy** again: the run page shows a dialog and numbered steps with the files and the
  group, and checks every 30 seconds (for up to a day; *Check again* after that) until the cleanup is live.
  The Runs list shows *Cleanup: commit and deploy in Stream* until then. The card then lists what was removed
  and what was kept, with a link to open each Lake dataset the run created in Datasets to delete it. Retry
  puts the Route back. A cleanup that fails doesn't change the run's outcome; the run page's *Stream routing*
  card shows why and offers **Clean up now**, which can also remove a Route you kept.
- **Steps and banner.** Wherever you must act in Stream the app shows numbered steps: open Worker Group G in
  Stream (a link to its Routes page, where Commit & Deploy is), commit the listed files (*Copy commit
  message*), deploy G, and the app carries on by itself. A banner on every page, *Stream needs you: commit and
  deploy*, names each group and the runs waiting on it.
- **Dialogs.** The run page shows *Commit and deploy in Stream to start sending* while the run is on hold, and
  *Commit and deploy in Stream to finish the cleanup* for an hour after the run ends. It also shows *Checking
  the counts* and *Checking the Lake cache* while those run, with a progress bar and the time left. Close them
  any time; the run keeps going. The waiting dialogs close by themselves after 15 seconds (the footer counts
  down); the commit-and-deploy ones stay until you close them. A wait that follows another (the counts, then
  the late recount) takes over the open dialog, and once you have closed a wait dialog, the run's later waits
  show only on the page.
- **Lake data arrives about 5 minutes later.** A Cribl Lake Destination stages events in files on the Worker
  Nodes and writes each file when it closes, after 300 seconds by default (*Max file open time*). The *Lake
  arrival check* (on by default, under Processing) waits for it: at least 300 seconds after the last send,
  longer if you set *Wait after the last send* higher or the Destination keeps files open longer. Then it
  counts the run's events in each Lake dataset (by `sc_route`) once a minute, for up to 10 minutes, and
  compares them with what was sent. The run finishes as before, but its verdict stays *Not fully verified*
  until the count is in, and the Stream cleanup waits too, so the Lake Destination isn't removed while it
  still holds staged files. Turning the check off leaves nothing confirming the events reached Lake; cleanup
  still waits 300 seconds.
- **Check before you start.** When you pick a Worker Group, New run checks it (read-only): which of the files
  you will commit already have someone else's uncommitted edits, and which changes are committed but not
  deployed yet. It says what your commit and deploy would bring along.
- **Cribl Lake and Lakehouse.** Under *Cribl Lake datasets (optional)*, pick a Lake dataset or name a new one,
  then choose *Add dataset*; it is listed under *This run writes to*. You create nothing in Stream: the run
  creates the dataset if it is new, adds a Cribl Lake Destination for it (`chunker_lake_<dataset>`, the same
  settings Cribl uses for one made in Stream) and routes to it, alone or with other Destinations. These app
  Destinations are not listed under *Stream Destinations*, so the dataset is chosen in one place only. A Lake
  Destination the run created is removed with the rest at cleanup (the dataset stays); one that was already
  there is reused and left alone. For a Lakehouse dataset, pick the group's Cribl Lakehouse Destination (type
  `cribl_search_engine`); the app doesn't create those.
- **Reusable Route (the default).** New runs use *A reusable Route for every run to these Destinations* unless
  you choose *A Route just for this run* (two commits and deploys, nothing left in Stream; runs, templates and
  schedules saved before 1.3.10 keep the Route they had). Its id and marker come from the Worker Group, the
  set of Destinations and the Pipeline (`chunker_shared_<hash>`), so every such run shares it. The first run
  adds it and waits for your commit and deploy; kept after a run, later runs find it in place and start at
  once, with nothing to commit. If it was committed but not yet deployed, the run waits for the deploy, so
  nothing is sent before the Workers have it. If someone changed or disabled it, the next run puts it back. New run previews
  the Route (position, id, name, filter, Pipeline, output, Final) and says whether it is already in Stream.
  *When the run ends* you choose *Remove everything the run added* (recommended and the default since 1.3.79),
  disable it, or keep it for later runs to the same Destinations (a schedule, say; a new Lake dataset is a new
  Destination, so it gets a new Route anyway; runs saved before 1.3.79 keep it as they did); the app does so
  once someone approves it and only when no other active run uses it, and otherwise keeps it and logs why. A finished run's page also
  offers Remove or Disable, and the Stream map lists it.
- **Nothing is committed without you.** The engine never commits or deploys; only your press after the review
  does. If you already committed the Route by hand, the run finds nothing to commit and starts at once (deploy
  the group if you haven't).
- **I'll set up Stream myself.** The app changes nothing in Stream. The events still carry `sc_route`, and New
  run and the run page show a filter you can copy into your own Route.
- **Why not QuickConnect?** QuickConnect is set on a whole Source and bypasses every Route, so switching the
  shared `in_cribl_http` to it would redirect everything any sender delivers there, not just this run. A Route
  that matches only the run's events is the safe equivalent.

### Cleanup and partial commits {#stream-cleanup}

Everything the app adds to Stream is named `chunker_*`, and every commit and deploy it makes covers only those
files, never anyone else's changes. For **Send to Stream** the app never commits by itself: *Commit and
deploy* on the run page commits only the files the run changed, after you review each diff, and refuses when
it can't read the group's uncommitted changes or a file changed since your review (nothing is committed;
review again). For **Stream Replay** the app commits only its own files (`jobs.yml`, plus `breakers.yml` and
`outputs.yml` when it made a ruleset or a Lake Destination) and deploys that commit;
a commit or deploy that was cut off is finished on the next pass. Each Route, Output Router, Lake Destination
and turned-on Source is recorded on the run before it is written, so a run stopped mid-setup still cleans up
everything. A reusable Route is removed or disabled only when no other run uses it, and kept when that can't
be checked. *Delete* on a run whose Stream items aren't cleaned up, or whose cleanup isn't committed and
deployed, says so and asks again, and bulk delete on Runs skips those runs. The Cribl HTTP Source stays on
after a run on purpose, since other Routes may use it. The Stream map lists every `chunker_*` object left in
each Worker Group, and removes what you choose, or what the cleanup rules make due once someone approves it, committing only its
files.

### Lakehouse engines and datasets

Export to a Search dataset can use an existing dataset (narrow the list by engine) or create a new one, on an
existing engine or on a new engine whose ID and size you choose. A new engine is created when the run starts;
the run waits for it to be Ready (up to an hour), creates the dataset, then starts the chunks. Engines are
billed by size until you delete them, so Start names the engine and size before anything is created. The app
never deletes or resizes engines.

### Migrating to Lakehouse

On the Datasets page, choose *Migrate to Lakehouse* on a Cribl Lake or Amazon S3 dataset. New run opens with
that dataset as the query and Export to a Search dataset selected; choose the Lakehouse target, the time range
and the chunking. Add `| project-away _raw` if the target should not keep the raw event.

### Migrating from Splunk {#splunk}

New run → Migrate from another tool → *Migrate from Splunk* copies Splunk data chunk by chunk without a Splunk
migration service. First say which Splunk: **Splunk Cloud Platform** or **Splunk Enterprise** (guessed from
the address; `*.splunkcloud.com` is Splunk Cloud). Then where the data is: **In Splunk** (hot, warm or cold
buckets), **Archived to S3** (Splunk Cloud: DDSS; Splunk Enterprise: SmartStore or frozen buckets, read
through an S3 dataset with the Splunk partitioning type), or, on Splunk Cloud only, **Archived in DDAA:
restore it, then copy**. Splunk Enterprise has no DDAA, so the panel shows none of it.

**Connect to Splunk** (once): enter the search head (port 8089 unless you give another) and a Splunk token or
a user and password, then Connect. The app lists what it will create and waits for you: one Generic HTTP API
provider, `chunker_splunk`, and five datasets on it (oneshot, job, status, results, indexes); on Splunk Cloud
also the four DDAA restore calls and their datasets (ddaa_size, ddaa_restore, ddaa_status, ddaa_clear). The
token is stored in the provider's Authorization header in Cribl; the app keeps no copy. *Change* asks for the
token again, since Cribl doesn't show it back. Your own providers and datasets are never changed.

**What to copy**: type the SPL in the Search box (Simple tab), or pick indexes from Splunk's own list (with
event counts and dates; internal ones such as `_internal` are shown unless you untick *Show internal
indexes*), optionally a sourcetype and more search terms, to fill it (no `earliest=` or `latest=`). *Use their
full range* sets the run's dates from the picked indexes. Where the copy lands is the delivery in step 3
(Export to a Lake dataset is selected). Each event keeps its own time; Splunk's internal fields are dropped.

*Advanced: how the app reads Splunk*. **One search call** per chunk (default): oneshot, at most 50,000 events
(`maxresultrows`), so chunks are sized from Splunk's own count and a chunk that hits it is marked cut off. **A
Splunk search job read in pages**, for large volumes: each chunk creates a job, waits for it, reads every page
and is checked against Splunk's result count; a failed page starts a new job for Search only, Lake cache and
tagged exports, and Direct to Stream reads the same page again. Pick the chunk size yourself in this mode. You
can also use Generic HTTP datasets you set up yourself (the endpoints are listed). Keep parallel searches at a
time within the Splunk role's search quota (`srchJobsQuota`); Splunk Cloud needs REST API access and Cribl
Cloud's addresses allowed on port 8089.

### Restore from DDAA, then copy {#ddaa}

Splunk Cloud only. DDAA data can't be searched until Splunk restores it into the index, for exactly 30 days
(up to 24 hours, against your restore entitlement; Splunk refuses an overlapping range). Choose *Archived in
DDAA*, pick the indexes and set the Time range, and **Restore from DDAA** walks Splunk Web's steps through the
connection: sign in (the token needs `indexes_edit`), Settings › Indexes, the indexes, the date range, *Check
size*, an optional email, then *Restore* after you confirm, and *Restore status*. Or choose *Me, in Splunk
Web*, open Settings › Indexes there, and tick *I requested the restore* (also for data already restored).
Splunk documents no restore API: the app sends the calls Splunk Web makes, which aren't yet tested against a
live DDAA stack, so Splunk Web stays the fallback.

The run waits before any chunk. Every few minutes it counts the indexes over the range (`| tstats count`) and
reads the restore status. It copies once Splunk says Success, or the count rose above what was there when the
restore was asked for and held twice. Then it sends a *restore ready* alert to the run's notification targets
and copies with any delivery (Lake, Lakehouse, Search only, Direct to Stream, the Lake cache). It fails after
the wait you set (48 hours by default) or on Failed, Expired or Cleared; Retry waits again. The run page's
*Restore from DDAA* card has *Start copying now*, *Restore failed* and, when it ends, *Clear restore*. The run
warns at day 25 of 30, reminds you to clear the restore at the end, and New run warns when another run
restored the same indexes and range. Before the restore, Test query and Recommended chunks see only what is
searchable now, so pick the chunk size yourself.

### Simple and Advanced query {#simple-query}

When migrating, the Search box has two tabs. **Simple**: type the tool's own query, for Splunk the SPL as in
Splunk's search bar (`index=_internal sourcetype=splunkd`). **Advanced (KQL)**: the full query the app builds
around it, read-only. A run's page shows the same as *Basic* and *Advanced*. *Test over*, under Test query,
picks the window to test (all time isn't offered when migrating; the run's time range, set in step 1 and
carried to step 2; the first chunk's; or the last 15 minutes to 7 days); Fields samples the same window
through the run's query.

### Migrating from other tools {#vendors}

**Under development.** Migrating from other tools is still being tested against real systems: New run marks
the tile and shows a warning with *Send feedback* (an email to david@cribl.io). Picking the tile again closes
the tool list. New run → *Migrate from another tool* has a tile for **Exabeam** (events, alerts, cases),
**Grafana** (Loki logs with LogQL, Prometheus or Mimir metrics with PromQL, Tempo traces with TraceQL),
**Elastic** (documents in an index, with a Lucene query), **Datadog** (logs, spans, metrics, events, audit),
**Databricks** (rows of a table or SQL query) and **Cortex XSIAM** (XQL over any dataset; alerts, incidents,
audit). *Any API* covers New Relic (NRQL), Microsoft Sentinel (Log Analytics KQL), Falcon LogScale,
OpenSearch, Graylog, Jaeger, and *Another API (custom)* for any JSON API that takes a time range.

Same three steps as Splunk. **1. Connect** (once): the address, region or site and a key. The app lists what
it will create and waits for you: one Generic HTTP API provider, `chunker_<tool>`, and one dataset per kind of
data. Keys stay in the provider in Cribl; the app keeps no copy. **2. What to copy**: the kind of data and a
query in the tool's own language; the app builds the KQL query from it (read-only in the Sources step).
**Where it lands** is step 3. Each chunk asks for its own window and keeps each event's own time. Chunks are
sized under each API's limit per call (Exabeam 3,000; Elastic 10,000; Datadog logs 5,000; XSIAM alerts 100)
and a chunk that reaches it is flagged and split where that is safe.

For a custom API give the endpoint path with `${startTime}`, `${endTime}` and optionally `${query}`, the
method and body, where the events are in the response, the time format, the event time field and the most
events per call. XSIAM's XQL starts a query per chunk, waits for it and reads up to 1,000 results (chunks that
find more are split first). Databricks statements must finish within 50 seconds. These connectors follow each
vendor's API docs and haven't been run against the tools yet: use *Test query* before a long run. *Advanced:
how the app reads …* lists the endpoints.

### Re-partitioning by hour

A source partitioned only by day (Amazon Security Lake writes `…/eventDay=20230428/…`) makes every search list
and read a whole day of objects, even for one hour. Choose *Re-partition by hour* on the dataset. New run
exports it to a new Lake dataset; Cribl Lake partitions every dataset by `_time` down to the hour. *Partition
time* is `_time` by default; choose *A time field from the event* to set each event's `_time` from its own
field first (for Security Lake, `time` in milliseconds; for CloudTrail, `eventTime`), so a day's events don't
all land in one hour. The field can be an epoch number in any unit or a date and time as text (ISO 8601, RFC
2822, Apache, US or syslog); it is converted to epoch seconds. Times without a zone are read as UTC unless you
choose the zone they were written in; *Keep the source's _time in _time_source* keeps the original. When *Test
query* finds a field that is a better time than `_time`, it suggests it with a *Use* button. The panel is in
step 1, under *Test query*: its example event is one of Test query's events, and it lists its fields; *How the
folders change* shows its folder as `%Y/%m/%d` and as`%Y/%m/%d/%H`. *Check event time* reads Test query's
window (all time by default) and shows how many hours a sample spans. The new dataset is Parquet (you can
switch it to JSON). Chunks are whole days, because shorter ones each list the whole day again. If Cribl
refuses the format, the dataset is created with Cribl's defaults and the run log says so.

### Datasets, fields and summaries

The Datasets page lists every Search dataset you can read, with its kind (Lakehouse, Cribl Lake, Amazon S3,
Generic HTTP API, Snowflake, ClickHouse…) and a filter for each kind; Generic HTTP API datasets also name
their provider, as every dataset picker does. Dataset views (a dataset defined by a Cribl Search query
over other datasets) are listed too, with the kind Dataset view: search, summarize, benchmark or run on one
like any dataset. Every picker that reads data (New run's Datasets, New benchmark, *Add datasets…*, the Splunk
panel's own datasets) lists datasets and views alike; pickers that choose where a run writes, or a bucket for a
Collector, leave views out (1.3.136). A view is read only here, never an export target, and its query shows only to people who can change it. A
run on a view needs the app's read grant on the view, added in 1.3.66: without it, Cribl refuses every chunk
with "All the datasets addressed in this query are disallowed by permissions", and the run now fails once,
saying so, instead of chunk by chunk. Open one to see its fields, inferred from a sample of recent events,
with types, coverage, distinct values and top values. The Summarize tab builds a `summarize` from the fields
you pick; preview it on the sample, or run it over a long range as a chunked run. Each chunk is summarized
separately, so prefer count, sum, minimum and maximum, which can be added up across chunks. Cribl Edge
datasets (an Edge fleet's own logs, metrics and state) are not shown or offered anywhere in the app.

### Searching what a run wrote

A run that exported to a dataset has a Results tab. Run any search there, or pick an example made for the run:
the latest events, events over time, a check that each field kept with `| project` arrived, top values, and
events per chunk attempt. Exports tagged with `sc_run` keep the examples to that run's events. If the run did
not keep `_time`, search "Since the run started".

### Search jobs and the job viewer {#search-jobs-in-detail}

Searches you start in the app run as background jobs in Cribl Search, so leaving the page or closing the app
doesn't stop them. Choose Run in background to stop waiting for one; a search still running after 2 minutes
moves to the background by itself. The Search jobs page lists them, or your whole Search history, and lets you
open, cancel or delete each job. Runs keep their chunk jobs going too, with the app closed.

Select a chunk's search job to open it in the app. You can see its query, status and results as events (as
Cribl Search shows them: one line each, click one for its fields with their types, + opens objects and
arrays), as a table (summarize-like queries open on it) or as a field summary. Since 1.3.123 `_raw` comes
first and `_time` second, as in Cribl Search, and a JSON `_raw` opens as a tree to expand and collapse, with a
toggle back to plain text. Test query, the sample check, the tried window and the Search panels show events
the same way; the Search panels switch between Events and Table. Rerun read-only runs the query again without
`export` or `send`, so nothing is written twice. Search these results reads the job's stored results with
`$vt_results` without rerunning it. This only works on completed jobs. An export job run with tee off holds
only its write statistics.

Runs search as the app, so Cribl Search History lists their jobs under All History, not My History. Cribl's
pages can't be shown inside the app, so Open in Cribl Search opens a new browser tab.

### Deleting datasets and runs

On the Datasets page you can delete Lakehouse datasets and Cribl Lake datasets you created. The app asks you
to type the dataset name or DELETE first; the copy button beside the prompt copies the name so you can paste
it. Cribl Search's own Datasets page never deletes Lake datasets (it calls them system datasets); the app
deletes them in Cribl Lake. The dataset and all its events are removed. `main`, engine metrics datasets,
built-in Lake datasets, federated datasets and datasets a run is still writing to can't be deleted (the
Generic HTTP API datasets left by Search Splitter, the app's old name, can: that removes only their
definition, 1.3.81): a dataset a running or paused run is sending to shows *In use* in the list and *This
dataset is in use* on its page, and Delete dataset stays off until the run is stopped or finishes. Dataset
lists leave out Cribl's own `cribl_internal_logs` and `cribl_lookups`. On the Runs page, select runs and
choose Delete runs. You can also delete their search jobs from Cribl Search history. Data the runs wrote is
not touched.

### Dataset Intelligence

Dataset Intelligence has Cribl AI write a reference file for a log dataset, which Cribl Search investigations
use to choose datasets and write queries. Enable, regenerate or turn it off on the dataset's Dataset
Intelligence tab. It takes 2 to 3 minutes and needs Cribl AI enabled for your organization.

### Row limits and auto-split

The row limit ("max results per search") caps how many results a search job keeps. It cuts off Search only
runs, Direct to Stream sends and Lakehouse exports with tee on. It does not cut off Lake exports or the Lake
cache, which write every event; with tee on, their job just keeps the first results, so the chunk's count is
shown as at least that number. A chunk that may be cut off is flagged. For Search only runs, the app can split
such a chunk in half and run both halves, down to one-minute windows. Direct to Stream chunks are flagged
instead, because the events have already been sent.

### Sizing chunks by events per search

Next to the chunk size, choose *Size chunks by events per search* and enter about how many events each search
should handle (50,000 by default; up to the results limit of the app's Usage Group). The app turns that into a
chunk length from the estimated event rate (whole minutes, or hours and days when exact), and so sets how many
searches the run makes: more events per search means fewer, bigger searches. Nothing is dropped. It says what
the busiest chunks would hold and warns when they would pass the results limit. On a running or paused run,
*Pacing* offers the same choice, using the rate the finished chunks actually saw. With adaptive sizing on,
chunks that turn out to hold well over the number are halved before they start.

### Adaptive chunk sizing

On by default. Once two chunks have finished, the app estimates each chunk that has not started from what they
returned and how long they took, and halves any that would come close to the row limit or half the chunk
timeout. Only chunks that have not started change, so nothing is redone. A Search only chunk that times out is
split in two instead of retried whole.

### Throughput tuning, launch gap and stall detection {#coordinator}

Cribl Search writes every `export` from its coordinator, and a `send` after `sort`, `summarize`, `join` or
`limit` also gathers its events there first. So past a point, more chunks at a time only queue behind that one
node. Three safeguards, under *Limits, retries and extra fields* in New run, are on for new runs:

- **Tune parallel searches at a time to throughput.** The run starts at about half your setting, but at least
  2 (since 1.3.76), and, after each measurement (at least 5 minutes), adds about a quarter more (15, 19, 24,
  30) while events delivered per minute rise by at least 10%. When a step stops helping, it goes back to the
  last number that did, holds for 15 minutes, then tries again (before 1.3.59 it added one at a time, so 15 to
  30 took over an hour). It never runs more than your setting. The run's settings line shows the current
  number, for example *2 of up to 4 at a time*. Turn it off to run your number from the start.
- **Start chunks at least N seconds apart** (10 by default), so their searches and their delivery don't all
  begin together. It is an average: a step can start one chunk per N seconds since the last start, so the
  server-side engine, which steps about once a minute, fills every free slot at once.
- **Restart a chunk with no progress after N minutes** (15 by default). The engine first reads a running
  search's metrics after 2 minutes, then about once a minute. If they stop moving, the search is canceled and
  retried where that can't duplicate data, and split in half if it stalls again. A Direct to Stream or
  untagged export chunk that may already have delivered events is left failed for you to check. Keep it below
  *Cancel a chunk after*.

::diagram{name=coordinator}

::diagram{name=tuning}

### Recommended approach {#recommended-approach}

Under *Delivery* in New run, the app suggests a faster approach when the size or the query calls for one. It
never changes anything by itself: each card explains why, lists what gets better and what you give up, and
waits for you to choose.

- **Use Stream Replay** (1.3.127) comes first when a run moves a lot of data in bulk (10 million events, 100
  GB, or with no size estimate a week or more) from one Cribl Lake or S3 dataset into Lake, Lakehouse or
  Stream, and its query only reads it. A Collector in Stream reads the files directly, with no search in
  between. It shows in step 1 too, before you choose an approach, and one click switches to Stream Replay with
  that dataset as the source. A search stays the right way when the query selects fields, summarizes or
  aggregates, finds terms or filters, joins other data or changes the events, and the card isn't shown then.
- **Use Direct to Stream** for a Lake or Lakehouse export or a Lake cache run of 100 million events or more, 1
  TB or more, or a month or more without a size scan. Every export is written by the Search coordinator;
  `send` runs on every executor. Before you switch: the Worker Group needs a route to where the events should
  land, a chunk that fails part-way is not retried on its own, and a Lake cache run loses its cache check and
  its several destinations. If the query ends with `summarize`, `join` or similar, the card explains that send
  would gather on the coordinator too, without offering the switch.
- **Remove sort** for Direct to Stream queries that sort: sorting is per chunk anyway and keeps send on one
  node.`summarize`, `join`, `limit` and similar are explained only, because removing them changes what is
  sent.
- **Turn on throughput tuning** when it is off and 3 or more searches run in parallel.

*Keep my choice* folds a card into a one-line note (*Show why* opens it again), and the Start summary still
lists what was recommended. Chunker's plans carry the same recommendations, and Chunker asks before changing
the run.

### Diagnose slowness {#diagnose}

In a run's **…** menu once a chunk has finished. It reruns the slowest finished chunk's window as a count-only
search, without its export or send, so nothing is written, and compares the two times. If reading alone is
much faster, delivery is the slow part (for exports, the coordinator): try Direct to Stream, fewer parallel
searches at a time, or throughput tuning. If it takes about as long, the source is: use smaller chunks, filter
earlier, keep fewer fields. The result stays on the run's page. When delivery is the slow part of an export,
*Open in New run with Direct to Stream* copies the settings with send instead; nothing starts until you choose
Start, so cover only the time the run has not delivered. Keep the dialog open while it runs; one test can be
skewed by other searches running at the same time.

### Pausing and resuming

*Pause* stops new chunks from starting. Chunks already running finish and are counted, so nothing is cut off
or written twice. The run shows Paused until you choose *Resume*, which starts the waiting chunks again. A
paused run keeps its place for as long as you like; *Stop* still cancels it.

Because Pause never cuts a search off, a run always picks up at the next waiting chunk. The Paused notice
names that chunk, its window and the finished chunks it keeps, Chunk sleeps there and in the chunk's Status
cell (*Paused here*) until you resume, Activity logs *picking up at …*, and Validation's coverage check says
the run was paused and resumed with nothing searched twice or skipped (1.3.80). *Stop* is different: it
cancels running searches part-way. *Retry unfinished* then picks those chunks up exactly for an export with
event tags (it counts what each stopped search wrote and writes only the rest) and re-runs them cleanly for a
Lake cache. For Direct to Stream, untagged exports and Stream Replay it asks first: run them again from the
start, which may deliver some events twice, or leave them stopped and re-run them from Validation once you
have checked the destination.

On the Runs page, a paused run has *Resume* and a stopped run *Retry* in its Actions, so you don't have to
open it (1.3.81). Chunk tables (the Chunks tab, Validation, Search jobs and Export results) scroll inside a
window of about 20 rows with the header kept in view.

A run that waits for each chunk pauses a few seconds after each one (10 by default). Meanwhile the next
chunk's Status cell shows Chunk holding a stopwatch that counts down to its start (*Starts in 0:07*); the same
Chunk sits beside the run's status line and on the folded chunk table.

**Adjust a run while it goes.** Everything about a running or paused run is changed from the top of its page,
without stopping it or losing a chunk: *Pause* and *Resume*, *Pacing* and *Stop run*, all gathered with
*Parallel searches at a time* in the *Controls* panel, and *Re-run failed (N)* (*Re-run failed and skipped
(N)* when some were skipped or stopped) for the chunks that didn't finish. Running searches always finish
first, and the chunks still to come are re-planned to cover exactly the same time, so nothing is searched
twice or skipped. When the run slows down by itself (Cribl throttling new searches, searches queued behind
others, Stream backing up), the page says why.

**Run controls panel (1.3.98).** *Controls* at the top of a running or paused run opens a panel beside the
page, which stays usable while it is open. It holds *Auto* or *Manual*, *Pause*/*Resume*, *Stop run*,
*Parallel searches at a time* (− / + and *Apply*) and *Change pacing…*. Below them: *Why this speed*, one
sentence naming what holds the run back now (Cribl's cap, throttling, tuning, Stream, Search sharing or
waiting for each chunk) and what else is searching; *Room in Cribl Search*, what Cribl allows now, what runs
and what is free; and *Other searches* by kind (this run, other Chunker runs, ad hoc searches by people,
scheduled searches by name, dashboards, notebooks, agentic searches, API and MCP clients, other apps), each
with running and queued counts and who ran it. Search history is read every 30 seconds while the panel is
open; *Refresh* reads it at once. API and MCP clients look the same in Search history, so they share a row.
The panel stays open on the next run page until you close it.

**Auto or Manual.** *Auto* (the default; Settings > Search sharing > *Run control for new runs*): the app
tunes parallel searches to throughput, up to your number, and makes room for other searches as Search sharing
says; a number you set is its new starting point. *Manual*: your numbers stand, tuning is off and Search
sharing only suggests. In both, the run still backs off when Cribl throttles or drops searches, caps the app's
searches or Stream backs up. Switching is logged; turning Auto on never slows a run down. Runs made before
1.3.98 show Auto when throughput tuning is on, Manual otherwise, and behave as before.

Under the run's status, the summary shows *Source → Time range → Destination* in full (1.3.97): the datasets
(or the tool, Collector or bucket) and the query when it does more than name them, the exact range with its
time zone, how long it is and its chunks, and every destination with its kind and how the events get there.
Under them (1.3.130) it lists what the run really did: the events moved, the busiest, quietest and slowest
chunks, retries (and failed or halved chunks) and the events that went into each destination.

*Parallel searches at a time* in a running or paused run's *Controls* (or *More actions*, *Change parallel
searches at a time*) changes how many searches run at a time. Running searches are never interrupted: lower it
from 3 to 2 and the three running finish, then two run at a time; raise it and more start within about a
minute. When the run's searches wait in the Cribl Search queue for more than a minute (searches past your
Usage Group's limit, often because of searches outside the app), the run page says so, with how many other
searches Search history shows running and who ran them. Lower the number, pause until they finish, or wait.

*Pacing* on the run page (while it runs or is paused) re-plans the chunks that have not started at a new size,
and changes how many run at a time, waiting for each chunk and the pause after each. Finished, running and
retried chunks keep their size, and the new chunks cover exactly the same time, so nothing is searched twice
or skipped. A running run carries on with the new settings; a paused one carries on after Resume. When chunks
fail or retry, the run page offers *Adjust remaining chunks*, which opens Pacing with smaller chunks and a
longer pause filled in. The run page shows the time left (after Resume, while paused) and the estimated total;
before any chunk finishes, it uses the estimate New run made.

### Retries, throttling and stopping

- A failed chunk is retried automatically with a growing delay. When Cribl Search throttles new searches, the
  app waits and does not count it as a failed attempt. It also lowers how many chunks run at a time, and
  raises it by one every two minutes without another refusal, back to your setting.
- Cribl Search sometimes refuses to start a search with a bare *Forbidden* (HTTP 403) while it is under
  strain, right after a search ran out of memory or while it throttles. Since 1.3.99, once Cribl has accepted
  a run's searches, the app treats such a 403 like throttling: the chunk waits and tries again, and only six
  refusals in a row fail it. A 403 on the very first search still fails at once. **Re-run failed (N)** at the
  top of the run page re-runs failed chunks while the run goes or is paused (since 1.3.101 **Re-run failed and
  skipped (N)**, which also covers skipped and stopped chunks). When the job dialog says *Couldn't reach Cribl
  Search*, Cribl didn't answer (for example HTTP 503); the job isn't gone, and the status shown is the last
  one seen; chunks Cribl never started wrote nothing, so they add no duplicates.
- Pause lets running searches finish and starts no new ones; Resume carries on, and starts the next chunk
  straight away, without the pause after each chunk or a retry's wait (1.3.101). Stop cancels running
  searches. Retry unfinished re-runs failed or stopped chunks and keeps the completed ones.
- When Cribl refuses a cancel, the app cancels the search as the app through its backend endpoint (which may
  act only on searches the app started). Refused cancels are retried for 15 minutes; then the run stops
  waiting for them and its Activity names the searches. A minute after Stop, a run that still hasn't stopped
  shows *This run hasn't stopped* with **Force stop** (also in the run's … menu): it cancels every search it
  can, marks the run Stopped and stops waiting. On a run that has already finished and is only waiting for
  those searches, it cancels them and stops waiting, and the run keeps its result.
- {#canceled-in-cribl} **A search canceled in Cribl Search.** When someone cancels one of a run's searches in
  Cribl Search (its Search History or the job's page, or the API), or a Stream Replay Collector job in Stream,
  the app stops the whole run the way Stop does: it cancels the run's other searches, starts nothing more and
  marks the run Stopped, with no failed chunk and no failure alert. The run page says which search was
  canceled; **Retry** runs what didn't finish. Cribl reports a canceled search as completed and says it was
  canceled only in the job's details ("User canceled execution"), so the app reads them once when a search
  ends and never counts a canceled one as done. Cancels Cribl makes itself because its search queue is full
  are throttling, not a stop: the app waits and runs those chunks again.
- {#all-time} **All time and where the data starts.** For Cribl Lake, Lakehouse and bucket datasets (S3, Azure
  Blob, GCS, Amazon Security Lake) the time range's Quick selections start with *All time*: from the hour of
  the first event to now. The app finds it without reading the data: a Lakehouse dataset's own statistics, the
  hours in a Lake dataset's object paths, or a bucket's oldest object less a day. Splunk, other tools and
  Generic HTTP API datasets don't offer it, because their data isn't Cribl's to list. A range that starts more
  than a day (or a tenth of the range) before the data is trimmed to the first event's hour (*Starts at the
  data's first event*, with *Undo*). Migrate to Lakehouse and Re-partition by hour start at All time. While a
  run goes, chunks before the first event are marked done with no data, without a search; and a newest-first
  run whose 3 oldest finished chunks found nothing runs one `| limit 1` search over everything older and, when
  there is nothing, marks the rest *Not searched: no data before …*. Chunks with data are never skipped on a
  guess. While the app looks, New run says so under the time range (how, and for how long), then where the
  data starts; Migrate to Lakehouse and Re-partition by hour start at All time as soon as it is found. *Stop*
  beside it ends the find, and so does picking any other range while it runs: its search is cancelled in Cribl
  Search and the range you picked stays (1.3.96). A Lakehouse dataset without statistics, or Lake objects in
  custom folders, can't say without a search: *Find it with a search* reads every event's time once.
- {#workers-settle} **Waiting for the Workers after a deploy (1.3.110).** When Stream Replay saves its
  Collector, it commits and deploys the Worker Group, and the deploy restarts the Workers' processes. A chunk
  started then loses tasks (*worker … has down processes*). So before the first chunk the app waits until
  every connected Worker is healthy and runs the new version, on two checks 20 seconds apart and at least 30
  seconds after the deploy. The run page says what it is waiting for. After 3 minutes it starts anyway, with a
  warning.
- {#lineage} **What an earlier run copied into a dataset (1.3.110).** When a run that writes to a Cribl Lake
  or Lakehouse dataset ends, the app keeps a small record in its own store: the run and the time range it
  wrote in full (chunks that failed are left out). The record stays after the run is deleted. When a new run
  reads that one dataset, for example to move a Lake dataset on to Lakehouse, New run sets the time range to
  what the dataset holds and says so under the time range, with *Undo*. It names the run, says how much of the
  range wasn't written (re-run the failed chunks of that run first to fill it), and offers *Leave out retried
  attempts*, which reads only the final attempt of each chunk, when retried attempts left extra events. A copy
  of a run keeps its own range and offers *Use this time range* instead.
- {#skip-chunks} **Stop or skip one chunk.** While a run goes, the Chunks table has *Skip* beside each waiting
  chunk and *Stop* beside each running one; *Stop or skip shown* does it for every unfinished chunk the filter
  shows (type a date in Filter chunks to pick a stretch, such as windows with no data). The rest of the run
  carries on. Those chunks end stopped, Validation shows them as not completed, and *Retry unfinished* runs
  them later. To stop everything, use the run's Stop.
- {#engine-500} **The server-side engine answered HTTP 500.** In 1.3.82 to 1.3.84 the backend needed a Node
  package Cribl's backend runtime doesn't have, so every engine call failed (Cribl's internal logs say
  `handler threw: cannot resolve module: module`). Install 1.3.85 or later; runs carry on where they were.
- {#run-too-big} **Runs with many chunks.** Cribl keeps each app-store value under 100 KB. Since 1.3.82 a
  bigger run is stored compressed, and split over a few keys when still too big; before that, a run with
  hundreds of chunks failed every save (HTTP 413) and the engine stopped driving it. Such a run shows *Drive
  it again*: it saves the run again and hands it back to the engine (nothing started while it couldn't be
  saved; a Stop you asked for applies then). The Runs list's trash also works for a run whose engine hasn't
  saved it for 10 minutes.
- {#run-cant-be-saved} **The engine can't save a run.** When the app store keeps refusing a run, the run page
  says so (*The engine is having trouble saving this run*). Alerts still go out at most once each: every alert
  is recorded in the app store before it is sent, apart from the run, and a run sends no more than its [alert
  limit](#alert-limit) (20 in any hour unless you set one). A Stop is saved with a shortened log when the full
  run won't fit; when nothing can be saved, or after 5 failed saves in 10 minutes, the engine stops driving
  the run, so nothing more is searched or sent. **Delete run** is then offered even though the run looks
  active (also when the engine hasn't saved it for 10 minutes): deleting it is what removes it for good.
- **Provisioning.** Cribl Search starts compute only when a search needs it, so the first search on a dataset
  after a quiet spell can wait while Cribl shows *Provisioning instances...* or *Getting instances ready...*.
  The app shows the same notice at the top of the page, on Test query and as a *Provisioning* pill on the
  chunk, and that wait (up to 5 minutes) doesn't count against the timeout. The Fields drawer and Explore show
  it too. Before any search, picking a v2 dataset in New run (and the Fields drawer) reads Cribl's `.show compute`
  and says whether *Search v2 compute is running* (and in which region, and when Cribl stops it if idle) or
  *asleep*: then the first search starts it, about 15 seconds from a stopped machine, a few minutes for a new
  one. When Cribl couldn't provision compute, Test query and the app's other small searches try once more.
- If an engine stops in the middle of launching a Direct to Stream chunk, the app marks that chunk failed
  instead of launching it again, because it may already have sent events.

::diagram{name=recovery}

### Validation

The Validation tab starts with one verdict for the run: *No dropped data found*, *Some evidence needs review*
or *Not fully verified*, with tiles for chunks verified, events counted, sent and dropped. Under it, the
checks for the whole run: the chunk windows cover the whole range with no gaps or overlaps, every chunk
completed, none reached the row limit, send or export dropped nothing, and, when turned on, the source counts
and the late-data recount (shown as *Off* otherwise, and left out of the verdict).

{#data-quality} **Data quality (1.3.134).** A finished run that wrote to a dataset (an export, a Lake cache
destination, a Stream Replay landing dataset) has *Check for duplicates*. After you confirm, one read-only
search over the run's range groups every event by `_raw` and reports the events, how many appear more than
once and the extra copies, with up to 20 examples. A tagged export leaves out retried attempts, so duplicates
that are left are in the source (or are truly identical events). A count that differs from what the run
reported is pointed out: Lake can take a few minutes to make new files searchable, and other runs or sources
may write to the same dataset. It reads every event once, like any search of that range.

**Chunk by chunk** gives each chunk a verdict (*Verified*, *Needs review* or *Not verified*) with its reason:
the row limit, dropped events, a source count that differs, late data, or a count Cribl didn't report. A
*Total* row at the bottom, bold on a darker band, adds up each column and says how many chunks were verified.
**First and last events** on a row runs two read-only searches over that chunk's window (the run's query
without its send or export, sorted by `_time` each way, 5 events each) and says whether the events fall inside
the window, start included and end excluded. Events outside it point to a time-zone or `_time` problem.
Nothing is sent.

**Refresh counts from Cribl** appears when some completed chunks have no recorded figures (runs from older
builds, or metrics Cribl hadn't published yet). It reads them from each chunk's search job again, without
rerunning anything, and says how many it updated and how many Cribl no longer has. The figures come from Cribl
Search, so they don't show what the destination received.

**Events arrived in Lake**, for runs routed to a Cribl Lake Destination through Stream, waits at least 300
seconds after the last send (Stream writes a staged file only when it closes), then counts the run's events in
each Lake dataset once a minute for up to 10 minutes. It shows *Waiting* with a countdown until then, needs
review when fewer events arrived than were sent, and shows *Off* when the check was turned off.

**Details** on a row shows everything recorded about the chunk: its window, status, attempts and re-runs,
counts, data read, search time, its search jobs, what Validation found and its own log lines, with *Download
this chunk's log*. *Download the run's log* at the top saves the whole log as tab-separated text.

**Re-run** is on chunks that aren't verified and have finished, failed or stopped; *Re-run the chunks that
need review* does them all. The app first says what it does to the data. Search only: the new job replaces the
old and nothing is sent. A Lake cache not yet sent: the window goes into the cache again with a new attempt
tag, and only the new attempt is delivered. Direct to Stream and exports deliver the chunk's events again, so
the destination gets the ones it already has twice, and the button says *Re-run and send duplicates*. A Lake
cache that was already sent can't be re-run in place; *Run this window again* opens New run for just that
window. The earlier job stays openable and exportable.

## AI assistant and automation

**Ask Chunker** (in the navigation) can use everything in the app from a prompt. It can:

- list and explain runs, and read their reports, chunk queries, single chunks, logs and Validation checks;
- plan a run with an estimate and the recommended chunk size, then start it, or run an earlier run again;
- guide you through a new run in New run's three steps (Sources, Processing, Destinations): one question at a
  time, with a few choices from your workspace and a one-line recap after each step. Then it starts the run,
  or opens it in New run filled in at the step to check (*Open the plan in New run*; nothing starts until you
  press *Start run*). The drawer opens on goals such as *Replay S3 or Lake data through Stream* and *Copy a
  dataset to Lakehouse*;
- pause, resume, resize, retry or stop a run, re-run chosen chunks (the card says when that sends duplicates),
  refresh counts, approve or keep a run's Stream cleanup (or clean up a finished run's Stream Routes now), and
  deliver a Lake cache (or redeliver only its failed batches);
- list Search history (this app's searches or everyone's), open a job and page through its results, run a
  quick read-only search, and cancel a job;
- search the app's logs, check its health, and sum up what happened while you were away. When you open Ask
  Chunker after 30 minutes or more, it offers **What happened since your last visit**.
- size and create Lakehouse engines;
- check a Worker Group's task slots and sizes, and plan a Stream Replay run that scales the group up for the
  run and back (or put it back now, or start the scale-up now). It does that only when you ask, because
  Cribl.Cloud bills the bigger size while it is set;
- create a Stream Collector, a continuous copy or a notification target;
- start, rename and extend benchmarks (add searches or datasets);
- create, change, or turn schedules and settings on and off.

- Chunker starts each conversation with its everyday tools and loads the others by area when it needs them:
  fixing runs, Stream, Lake delivery and engines, schedules, alerts, search jobs, migrations, benchmarks and
  settings. Opening an area's page loads it too, and a loaded area stays for the rest of the conversation.
  That keeps each message small (about 12,700 characters of tools instead of about 40,000). Long field
  descriptions are cut to a sentence; Chunker reads the whole text with its help tool when it needs it. AI
  clients outside Cribl get every tool in full.
- Nothing Chunker reads is lost (1.3.127). An answer longer than what Cribl keeps of a tool result (about
  7,500 characters) is shortened by its structure, long texts first and then long lists, with a note on what
  was left out. Chunker reads the rest with `read_result`, by path, filter or page. When it loads an area of
  tools and then stops without asking you anything, the app tells it to carry on, once.
- Chunker looks things up on its own, several at once when it needs to. Its answer appears as it writes it.
- Anything that changes something is shown as a card with exactly what will happen. It runs only when you
  choose **Approve**, and it runs exactly what the card shows. If Chunker changes anything, a new card
  appears. Chunker can't approve its own change, and text inside runs, logs or search results can't make it.
- Chunker knows the page you're on: the run and tab you have open, or your New run draft.
- Each lookup and each finished change has **Open** links to the run, Schedules, Templates or Settings.
- For one message Chunker takes up to 12 steps, then the app stops and asks you to say "go on". Writing a new
  message while a card is open leaves that change undone.
- Chunker uses Cribl's native tool calling. Where Cribl refuses it, the app switches on its own to the older
  way, where Chunker asks for tools in its text.
- Chunker cannot delete runs, datasets, caches or schedules, or change Usage Group limits; those stay on their
  own pages.

### Claude, Cursor and other AI clients

The same tools are available to AI clients outside Cribl through the app's agent endpoint,
`/api/v1/a/chunker/endpoints/agent`.

- `GET` lists the tools in MCP shape.
- `POST {"tool": "...", "args": {...}}` runs one.
- Changes return `needs_confirmation` first and run only when called again with `confirm: true`.

Install the Chunker skill in your AI client, for example in `~/.claude/skills/chunker/SKILL.md` for Claude
Code. It tells the client how to authenticate with a Cribl API token, which tools exist, and to ask you before
every change. It works alongside the Cribl MCP server, which the client can use to explore data first.

::skill-buttons

### Lakehouse engine sizing

An engine's size is the raw data it takes in per day, from Nano (75 GB) to 2X-Large (9.6 TB). A backfill or
migration counts as ingest while it runs, on top of any data that keeps arriving. The app spreads the run's
estimated data over its expected duration and recommends the smallest size with 25% headroom. Loads shorter
than 6 hours are averaged over 6 hours, on the assumption that an engine evens out a short burst. When New run
creates an engine, and under **Datasets → New engine**, the sizing guide shows every size and the
recommendation. Fewer parallel searches at a time spreads a big migration out, so it fits a smaller engine.
Engines are billed by size plus storage until you delete them in Cribl Search; the app never deletes or
resizes them.

## Settings reference

Settings are shared by everyone using the app, except *Easy or Expert mode*, which is yours. Each panel has its
own *Reset* back to how the app ships; *Factory defaults* resets them all.

- **Easy or Expert mode.** The mode every New run section starts in until you switch that section. Your
  choice only.
- **Server status check interval.** Seconds between checks inside each one-minute engine tick (10 by
  default). Lower is faster but uses more of the app's API budget.
- **Browser status check interval.** Seconds between checks for older runs still on the browser engine (3 by
  default).
- **Parallel searches at a time (default and maximum).** How many chunk searches one run keeps going. Each run
  has its own; several runs add up.
- **Automatic retries per chunk.** How many times a failed chunk is tried again, with a growing delay.
- **Cancel a chunk after.** Minutes before a chunk search that hasn't finished is canceled (60 by default, up
  to 24 hours).
- **Row limit to watch for.** A chunk returning at least this many rows may be incomplete. New runs use the
  Usage Group's results limit when Cribl reports one.
- **Maximum chunks per run.** Every chunk is a Cribl Search job, and Cribl Search keeps only its newest jobs
  (the Search history job limit, 1,000 by default, under Cribl Search's Settings › Search › Limits). A run
  with more chunks would push its own first jobs, and everyone else's, out of Search history. So by default a
  run stays a margin (10%) under that limit: 900 chunks when Cribl keeps 1,000. The app reads the limit each
  time it opens. Change the margin, or choose a fixed number (up to 5,000); raise Cribl's limit to allow
  longer runs.
- **Time zone.** Local or UTC for new runs.
- **Default Worker Group.** Where Direct to Stream sends, and the first Stream destination of a new Lake cache
  run, unless you choose another.
- **Lake ID, dataset retention and operator.** Where Lake caches are created, how long Lake keeps them as a
  safety net (7 days by default), and the operator that saves results (`{dataset}` is replaced with the cache
  name).
- **Export pacing.** For runs that export to a Lake or Lakehouse dataset: wait for each export chunk, then
  pause (10 seconds by default) before the next, and size chunks for at most this many events (500,000 by
  default). Each run can change them, also while it runs.
- **Approval for big runs.** A run that reads more than this much data (1 TB by default) or searches longer
  in total (24 hours by default) asks whoever starts it to approve by typing the run name. 0 turns a check off.
  *Credit estimate (your rates)* takes your contract's credits per search hour and per TB read, and New run
  then shows an estimate in credits; 0 leaves it off.
- **Alert flood guard.** The most alert notifications and System Messages Chunker sends in any hour, all runs,
  copies and schedules together (60 by default, 5 to 1,000). Past it, the rest of that hour is held back and
  one System Message says so.
- **Stream cleanup.** What happens to the Collectors, Event Breaker rulesets, Routes and Destinations the app
  made in Stream once nothing uses them (Collectors unused for 7 days by default; rulesets and Routes are kept),
  and when an approved cleanup runs (by default in quiet hours, 22:00 to 06:00 UTC). Nothing is removed without
  approval. See [Stream map](#page-stream-map).
- **Run archive.** Keep a copy of each deleted run (on by default): the newest 500, for 90 days.
- **Search sharing and run control.** Whether runs give way when people run searches too, and how: *Ask
  first* (the default; it applies by itself after 30 seconds), *Automatic*, *Advise* or *Off*; when to slow
  down (1 other search by default); how long a quiet spell lasts before full speed again (5 minutes); and a fair
  share between the app's own runs. *Run control for new runs* is Auto (the app sets parallel searches and
  pacing) or Manual. A run can opt out in New run.
- **Setup file.** Export this app's Settings, templates, schedules and continuous copies as one JSON file, or
  import one. Sign-ins are never in it; imported schedules and copies start turned off.

## Permissions

The app's policies list every Cribl API path it uses; an admin approves them when installing. Runs search as
the app, not as you, so a run can only do what those policies allow. New run and New benchmark check this
when they open (1.3.148): the app's engine reads Search datasets and jobs, Cribl Lake, Lakehouse engines,
Stream Worker Groups and notification targets once, and a card at the top names anything refused, what it
stops, and the permission to ask an admin about (*Check again* reads again). Nothing shows when all answer. Exports and sends also need Search
runtime permissions (export to Lake or Search, send to a Worker Group or URL). Creating a Lakehouse engine or
dataset, deleting datasets and Dataset Intelligence each need their own grants. Routing to Stream Destinations
reads each group's Sources, Destinations, the list of Pipelines, Routes, Git status and the files changed
since its deployed version. It writes only the app's own objects (`chunker_*`): the run's Route, its Output
Router and Cribl Lake Destinations, plus a new Lake dataset when you name one and the Cribl HTTP Source when
you asked to turn it on. For Send to Stream it commits and deploys only when you press *Commit and deploy*
after reviewing the diff, with grants for `version/diff`, `version/commit` and the group deploy; the engine
calls them only for Stream Replay (which you approve at Start) and for a Stream cleanup someone approved.
Cribl policies can't limit a grant to an id prefix, so the Destinations grant covers the whole group; the
app's code refuses to change any Destination it didn't create. Alerts to notification targets need the grants
to list and create notification targets and to create saved searches and their notifications. Stream Replay
lists, reads and saves Collectors (`/m/<group>/lib/jobs`; it writes only `chunker_*` ones, never with
credentials), runs, reads and cancels Collector jobs (`/m/<group>/jobs`), and commits and deploys the
Collector it saved. The Stream capacity card reads the Workers list and queries the workspace's metrics
(`/master/workers`, `/system/metrics/query`; the query is a POST but changes nothing). It changes a Worker
Group's size only for *Scale up for this run* (`PATCH /products/stream/groups/<group>`), and reads the group's
job limits and running jobs (`/m/<group>/system/job-limits`, `/m/<group>/jobs`) for the task slots. Event
breaking reads and saves Event Breaker rulesets (`/m/<group>/lib/breakers`; only `chunker_*` ones are written)
and *Test events* uses a short capture (`/m/<group>/system/capture`). Stream Replay commits and deploys only its
own files: the Collector (`jobs.yml`), its ruleset (`breakers.yml`) and any Lake Destination it made
(`outputs.yml`). The Max Event Bytes check reads and changes Search datatypes
(`/m/default_search/search/datatypes`), only after you press it. If one is
missing, the chunk or step fails and its error names the grant. Lakehouse engine sizes are {{ENGINE_SIZES}};
engines are billed by size until you delete them.

## Common questions

### Can I run more than one run at once?

Yes. Start another run while one is going and both run side by side, each with its own parallel searches at a
time. If Cribl Search limits new searches, chunks wait and try again (they show Throttled) without using up a
retry.

### Can I pause a run?

Yes. Choose *Pause* on the run. Chunks already running finish; no new ones start until you choose *Resume*.
Nothing is canceled, so nothing is written twice.

### Can I send several datasets to one destination?

Yes. Pick them all in the Datasets field of New run. One run reads them together and sends everything to the
same place.

### Can I have more than one schedule?

Yes, as many as you need, each with its own query, datasets, destination and cadence. They are listed on the
Schedules page.

### Why don't my run's searches show in Cribl Search History?

Runs search as the app, so History lists their jobs under All History (not My History), with the user
`chunker` and the display name "unknown". Cribl takes both from the token that starts the search, and the app
can't change them there. The app's Search jobs page and Export results show the person who created the run as
the Owner, and Started from names the run; a job whose run was deleted shows *This app (server-side)*.

### Why does Open in Cribl Search open a new tab?

Cribl's pages refuse to be shown inside another page, so jobs open in the app's job viewer, and the Cribl page
opens in a new tab.

### Why can't a run start?

Runs need the server-side engine (Cribl 4.20 or later with backend functions). If it isn't available, a banner
says why and New run won't start. Check again from Settings.

### Why do export chunks show only 2 events in a search job?

With tee off, an export job holds only its write statistics. Leave *Keep the results in Cribl Search history*
on to see the events.

## Data stored by the app

Settings, runs (query, windows, chunk status, activity log), schedules and continuous copies, templates,
queued commands and each run's latest Diagnose slowness result are kept in the app's KV store. So are the Run
archive (copies of deleted runs), dataset lineage (which run wrote which time range into a dataset; kept after
the run is deleted), the Worker ARN shown for each Worker Group, alert records (so each alert is sent once and
the flood guard can count), Arcade high scores, and each user's own preferences (Easy or Expert, folded
panels, sizes, Welcome at start). No sign-ins or keys are ever stored. Search results are never stored by the app. Deleting
a run removes it from the app only. Benchmarks are kept under `bench/`; their copies are `chunker_bench_*`
datasets in your environment until you delete them. Whether each user has seen the Welcome page, and whether
they want it at every start, is kept under their Cribl user ID.
