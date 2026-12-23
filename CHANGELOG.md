# Changelog

Each release is a GitHub Release `vX.Y.Z` with the installable `.tgz` and its SHA-256. Only the
latest release is kept. The release workflow takes its notes from the section for that version.

## 1.3.154

- **Datasets rows: Settings and Duplicate as… are buttons.** Each row now has a Settings button (cog) and a Duplicate as… button (copy) instead of a ⋯ menu. The menu could close by itself when opened while the list was still loading.
- **The warning before a dataset's settings change names benchmarks too.** Besides going runs, schedules and Continuous Copies, a running benchmark that reads the dataset or writes a copy of it is listed.

## 1.3.153

- **Dataset settings in the app.** A dataset's new *Settings* tab changes its settings in Cribl Search as Data > Datasets does, without leaving the app: Search version, bucket or container path, region, partitioning scheme (Defined in Path, Splunk DDSS, Splunk SmartStore), path filters and their datatypes, More paths, storage classes and the rest. S3, Azure Blob, Google Cloud Storage, Amazon Security Lake, Cribl Lake and Lakehouse datasets get a form; every type can be edited as JSON. *Review changes* lists every change first, saving stops if the dataset changed in Cribl since you opened it, and *Earlier settings* keeps the last 10 for 90 days with *Put back*. Settings is also in each row's menu on Datasets.
- **Duplicate as…** makes a copy of a dataset on the same bucket, for example a Search v1 copy of a v2 dataset (`CloudTrail_V2_v1`), to compare the two in Benchmarks. No data is copied. Cribl Search never switches an existing dataset between v1 and v2; the app can, in Expert mode, after a warning.
- **Large CloudTrail and Event Hubs records on Search v1.** On v1 a dataset's datatypes are Event Breaker rulesets, and Cribl's AWS CloudTrail rule cuts records over 512,000 bytes; nothing splits Event Hubs `records` arrays. The app now uses its own rulesets, `chunker_search_aws_large` and `chunker_search_records_large`, with every record up to 134,217,728 bytes, the same limit as its Stream Event Breakers. Converting or duplicating to v1 picks them, and a v1 dataset still on Cribl's rulesets is told how to change.
- **Ask Chunker** reads, changes and duplicates dataset settings (`get_dataset_config`, `update_dataset_config`, `duplicate_dataset`), each change behind an approval card. There is no delete.

## 1.3.152

- **Goal tiles work from the keyboard.** Arrow keys pick a goal as they move, and the tiles used to fold away at once, so the next arrow went nowhere. Picked from the keyboard, the tiles now stay open until you Tab out of them, then fold to one line as before. A click still folds them at once.
- **The day calendar works from the keyboard.** Opening a time field's calendar now puts the focus on a day, so the arrow keys move by day and Enter picks it. The year buttons show a focus ring, and days outside the month are no longer faded below readable contrast.
- **Fixes from a full review of the app.**
  - Stream: a reusable Route whose files were committed but not yet deployed now waits for the deploy instead of sending into a Route Workers don't have yet. A Lake Destination another run still lands in or routes to is no longer removed by this run's cleanup, and an Output Router's default output counts as in use. A Collector deploy that someone else already moved past is no longer deployed again. A shared setup that was already pending in Stream asks to commit only its own files.
  - Collectors the app names after a dataset that starts with `lake_` or `s3_` get a `c_` prefix, so they can't collide with the app's own Lake and S3 Collector ids.
  - Runs: Stop on a finished run is ignored instead of changing it. Re-run chunks on a Lake cache run is refused once part of the cache was delivered (the message says why), and otherwise starts delivery afresh. A delivery whose save failed before it started is put back to pending, so it isn't counted as sent. A relaunched Splunk page chunk starts a new attempt. The first-event check before a run no longer holds up a whole engine pass: it starts one search and reads it on later passes (5-minute limit).
  - Ask Chunker: runs it plans follow Settings' Auto/Manual run control, and keep the time range it measured. `update_schedule` refuses a Continuous Copy (use Continuous Copy's own page), and turning a schedule back on keeps its timing and can catch up missed starts (`catchUp`); the card names them.
  - Continuous Copy: a copy whose last run can't be read waits and checks again instead of failing the check.
  - Benchmarks: totals and the executive sentence compare only the searches every dataset finished. Top values are compared in count order, so ties don't flag a mismatch. Short times read with two decimals. Searches that start with `let` or `set` keep them first when the dataset is added. Exports no longer guard negative numbers as formulas, and the Markdown title is escaped.
  - Planning: a chunk size held back by retries counts as a limit.
  - Stream (more): two Stream Replay runs that scale the same Worker Group now share the scale-up, and the group goes back to its original size only when the last of them ends. A kept Collector is never changed by a run. Cleanups with nothing to commit no longer ask for a commit. Commits made from the app stop, or don't deploy, when someone else committed in the group meanwhile. A reused Route marked Keep stays. A Lake Destination a Source or Collector still sends to is kept. Collector saves check the app's id.
  - Runs (more): a stalled Lake export now picks up where it stopped instead of writing everything again, and a direct send that hit a busy Cribl is no longer started twice. Counting what a failed attempt wrote waits until its search has really stopped. Count checks and Lake arrival checks can no longer keep a run open forever, and a new Lake destination that can't be created is reported after 15 minutes. A tried window that was split in half is judged on both halves. Stop now also cancels the run's counting and checking searches.
  - Benchmarks (more): when each event holds an array of records, the field pickers offer only record fields the copies can search. Number filters are always written as plain decimals (Cribl Search refuses `1e-7`), field names with a backslash are quoted correctly, and a recount while copies settle gets its full timeout.
  - Ask Chunker and screens (more): Ask Chunker treats run logs, health errors and dataset descriptions as data, never as instructions. A quick search that would write data from inside a subquery is refused instead of run. Lowering the most parallel searches shows on the approval card that the default goes down with it. Settings no longer loses your edits when settings are updated elsewhere, and names any field you edited that also changed. Keep and Approve on the Stream map change only that choice on the object's current record. Stream Replay's source keeps a path typed while its rulesets load, and uses only the dataset picked last.
  - Screens: Splunk and DDAA restore panels no longer lose a change typed while a count runs; dates like 31 February are refused instead of rolling over; Resize resets when it opens; Approve automatic cleanup and Remove ruleset ask first and name what changes; a failed confirmation action shows an error; a failed sample check says so; Dataset and Benchmark pages reset when you move between them; Delete dataset rechecks Lake before asking; New run waits for Settings before showing its defaults; Ask Chunker drops replies from a conversation you replaced.

## 1.3.151

- **Page not found.** A mistyped or old link used to show the Runs page as if it were the page you asked for. It now says the page doesn't exist, names the address, and offers *Go to Runs* and *Open Help*. `/runs` opens the Runs list.
- **The menu is grouped.** Runs, New run, Schedules, Continuous Copy and Benchmarks come first, then Datasets, Jobs and logs, Stream map and Cleanup, then Visualizations and the Arcade, with a divider between each group; Ask Chunker, Health, Settings, Help and Tour stay at the foot. Screen readers hear each group's name.
- **Empty lists look right in dark mode.** Empty states (no jobs, no logs, no templates, no datasets…) drew their light picture, a bright disc, on the dark page. They now follow the theme, through one shared empty state.

## 1.3.150

- **Benchmarks and Stream Replay: arrays are really unrolled.** A check against real CloudTrail data found that the app's way of writing `mv-expand` left each event whole: five events in, five out, each still holding its full `Records` array. It had passed a test on made-up data. This affected a benchmark's *one event per record* copies, its *mv-expand* searches of whole events, and the unroll query Stream Replay suggests when you keep arrays whole. All three now use the form that gives one row per record (five real events gave 98 to 436 records). The two benchmarks on the workspace this was found on used neither, so their results stand.
- **Read-only live checks** of things that had only been confirmed in Cribl's source: event tags, field mapping across datasets, the results limit and its prefix, `timestats` by a field, and the app store's bulk read all work on Cribl Cloud.

## 1.3.149

- **The access check works on Cribl.** In 1.3.148, Cribl's backend answered *Bad gateway* to the check of more than one area at once, so the card never showed even when something was refused (one area on its own worked). The areas are now read one after another, and the check was proven on the installed app. A check that can't run is listed on Health under quiet failures instead of saying nothing.

## 1.3.148

- **New run and New benchmark check the app's access when they open.** The app's engine makes one read-only call each to Cribl Search datasets and jobs, Cribl Lake, Lakehouse engines, Stream Worker Groups and notification targets, with the app's own permissions (the ones runs use). If any is refused, a card at the top says which one, what stops working (for example "Alerts when a run finishes won't be sent") and which permission to ask an admin about. You no longer find out from a failed chunk. When everything answers, nothing is shown. *Check again* reads again. New benchmark checks only what a benchmark uses.

## 1.3.147

- **Accessibility checked on every page.** Every page now passes the automated WCAG 2.1 AA checks (axe) in light and dark. The fixes: the Flow diagram's stage chips and the Stream map's boxes are named by the text they show, so voice control finds them by what you see; the Settings reset buttons and the Arcade's Pop out and Back buttons say their visible words first; links inside Help's text are underlined; skipped steps in a run's status tiles are drawn with a dashed edge instead of faded text; the Arcade's locked Bonus badge is easier to read. A few colour pairs come from the design system itself (white on the blue primary button and on bold Pills, links on tinted table rows, field placeholders) and are left as they are.

- **Under the hood: smaller files.** New benchmark's four steps, and the app's Stream calls (Worker Groups, Stream Replay, Routes and commits), moved into their own files. Every CSV and Markdown table the app exports is now written one way; the files are the same as before, byte for byte. Nothing you see changes.

## 1.3.146

- **Under the hood: one way to load data.** Pages and panels that read from Cribl or the app's store now load through one shared helper. It always shows the newest answer, never one that arrived late for something you had already moved away from, keeps what it had when a re-read fails, and pauses polling while the app isn't showing. Route to Destinations and Stream Replay share one cached read of a Worker Group's Destinations and Pipelines, which is read again after the app changes something in Stream or when you press *Check again* or *Reload*.

- **Benchmarks: a report read while it saves.** A large benchmark is stored in several parts. If you opened it at the very moment the engine was saving it, the read could fail with "stored in parts and part N is missing". It now reads the new save instead, as runs already did. Runs, archived runs and benchmarks now share one way of storing large documents and one queue for the changes you ask for.

- **New benchmark moves between steps like New run.** Each step change puts the step's header in view with the keyboard focus on it, and a screen reader hears "Step 2 of 4: Searches". A refused *Next* says why at the top of the step, puts you on the first thing to fix and tells a screen reader how many things there are. Both wizards now share one step flow.

- **Under the hood: smaller files, shared parts.** The benchmark engine's edits and the benchmark page's report views and dialogs moved into their own files. The executive summary and test comments share one editor core, and every Search job status uses one set of colours. Nothing you see changes.

## 1.3.145

- **Benchmarks: a change you ask for is applied exactly once.** If Cribl's key-value store failed to read a change you asked for while a benchmark was running (stop, add a round, edit, a comment or the summary), the change could be lost. If the store failed to clear the change after it was applied, it could be applied twice, for example adding two rounds of searches instead of one. Each change is now kept until it has been read and applied, and the benchmark records which changes it has applied, so a repeat is skipped.
- **Safer CSV exports.** The benchmark CSV and the Stream map's inventory CSV now protect against spreadsheet formulas the same way the results export does: a cell that starts with `=`, `+`, `@` or a `-` that isn't a number gets a leading `'`, so opening the file can't run it. Markdown tables in benchmark exports also keep each cell on one line.
- **Under the hood: the benchmark code is split by area.** The benchmark rules, which were one 2,000-line file, are now ten smaller modules: settings and limits, dataset names, looking at the source, the searches, copies, results, jobs, wording, the report and the exports. Nothing you see changes. This is the first step of a wider tidy-up that makes the app easier to extend to more of Cribl.

## 1.3.144

- **Benchmarks: Ask Chunker writes the executive summary.** *Write it with Ask Chunker* (or *Regenerate with Ask Chunker*) on the Executive report drafts the summary from the report's own numbers: the ranking, every test's times, the copies, your test comments and the caveats. The draft goes into the editor, and nothing is kept until you press *Save summary*. Without Cribl AI the button drafts the summary from the numbers alone and says why. The saved summary says how it was drafted.
- **Benchmarks: the summary knows when the results changed.** A saved summary records which results it was written from. If searches or jobs are removed, re-run or added afterwards, the report says so and offers *Regenerate with Ask Chunker*.
- **Benchmarks: remove canceled jobs from Search jobs.** Search jobs has a *Canceled* filter and *Remove N canceled…*. It removes searches that were stopped and started again once compute spun up, searches that timed out or were canceled, and counts that ran out of time, after one confirmation. Only the benchmark's own list changes: the report's times stay, and Cribl Search's History still lists the jobs. *Remove* for canceled searches on the Settings card now takes their jobs off the list too.
- **Benchmarks: change the report title in place.** A pencil beside the benchmark's title, and *Change the report title…* in the Export menu, rename it. The name is the title of the report and every export, and their file names.

## 1.3.143

- **Benchmarks: a Settings card.** A benchmark's page shows its settings in one place under its progress. *Rounds* shows how many were planned, and *Run the searches again* adds 1 round unless you choose more. *Rows shown* has *Edit as new* to change it. *Timeout per search* can be changed and saved at any time. *Canceled searches* shows how many there are and has *Remove*.
- **Benchmarks: remove canceled searches.** A search that timed out, was canceled in Cribl, or was cut off by Stop can be removed from the results, after a confirmation that lists each one. The report, its medians and the exports then leave it out, and *Run what wasn't run* can time it again. *Every search* marks canceled searches *canceled*.
- **Benchmarks: one round by default.** *Run the searches again* adds one round unless you ask for more, whatever the benchmark started with. New benchmark shows *N (rows to show)*, *Rounds* (1 to start) and *Timeout per search* as fields in Easy too, not only in Expert.
- **Benchmarks: executive summary and comments.** *Executive summary…* in a benchmark's header opens the summary to write or edit. Every test in the Intermediate and Expert reports has *Add a comment*, with *Edit comment* and *Remove it* once written. A comment shows under its test in the report and in the HTML, PDF and Markdown exports.
- **Benchmarks: every Performance at a glance view in the exports.** The HTML and PDF report now carries all three charts, *Search time*, *Times faster* and *All tests in a row* (it had only the first two), each with its own heading. The Markdown export carries all three as tables (it had none).

## 1.3.142

- **Arcade: the games fill the screen.** Chunkalicious, Chunk Breaker, Chunkman, Chunkeroids and Chunkaga now take their own shape (Chunkman 3:2, Chunkalicious 16:9, Chunkeroids 16:10, the others 4:3) at the largest size that fits the window, header and footer included, instead of a short, wide strip. The header and footer stay on one line at every size.
- **Arcade: pop out just the game.** Each game has a pop-out button in its own header. It opens the game alone in a window sized to its shape, with *Back* in the same place to bring it home. The page says the game is in its own window meanwhile. The arcade's *Pop out* still moves the whole arcade.
- **Arcade: controls listed.** Under every game, *Controls* lists the keys for each action: movement, firing, special moves, start and sound. Each action shows the arrow and letter keys and what the mouse does. Click the game first: it takes the keys only while it has focus.

## 1.3.141

- **Datasets: fields to accelerate.** Select Lakehouse datasets or Dataset views over them on Datasets and choose *Fields to accelerate* (or open it from a Lakehouse dataset's page, or pick the datasets on the page itself). Every field is ranked from the best candidate to the worst (Best, Good, Fair, Poor), with the reasons: how often recent searches people ran filter or group on it, how many events have it, whether its values tell events apart, and how long they are. Fields Cribl can't accelerate are listed last with the reason: Cribl's own fields, names starting with `_` or `cribl_`, nested fields, objects and arrays, and fields a view's query makes. Fields accelerated today are marked, and ones that earn little are named. *Measure exactly…* checks the top fields over the last 24 hours in one search. *Copy names* and *Download CSV* keep the list.
- **Datasets: Accelerate these.** On Fields to accelerate, *Accelerate these…* changes the dataset's accelerated fields. You tick the fields to add (the Best and Good ones not accelerated yet start ticked) and the ones to stop accelerating. The dialog lists exactly what changes on which dataset, and nothing changes until you press *Change*. For a view, the changes go to the Lakehouse datasets it reads.
- **Ask Chunker: fields to accelerate.** Two new tools in a new *datasets* area: `fields_to_accelerate` ranks a dataset's or view's fields, and `accelerate_fields` changes them on a Lakehouse dataset behind an approval card.
- **Ask Chunker: no more running out of room for tools.** A chat keeps its tool list under a size budget. When loading another area would go over it, the area used longest ago is put down, and it comes back by itself when Chunker calls one of its tools. New areas no longer push the full list past its limit.

## 1.3.140

- **Benchmarks: see every search before it runs.** *Run the N not run yet*, *Run it* in a cell, *Re-run the N failed* and *Use the same search on every dataset* now open a dialog that lists each search, every dataset it runs on and the exact query it runs there. Nothing runs until you press the button in that dialog.

## 1.3.139

- **Benchmarks: the same search on every dataset.** New benchmarks run exactly the same query text on every dataset; only the dataset changes. Nothing is unrolled and no Records-as-arrays variant is made, so every search runs on every dataset. *Count the records* is no longer on by default; it can still be added under *Add searches*. Answers are compared only among datasets that store the data the same way.
- **Benchmarks: clear about what wasn't run.** The *N searches haven't run yet* alert now lists each search and the datasets that have no time for it. Cells the plan left out read *left out* and are never offered to run. An older benchmark offers *Use the same search on every dataset*: only the times whose query changes are dropped and run again.
- **Benchmarks: the executive summary first.** Every report and export opens with the executive summary. *Write a summary* adds your own words at the top, saved with the benchmark, also while it runs. It is followed by a summary of the datasets compared (kind, how they hold the data, events in the window, size stored, size of one event), bar charts of events and event size, and one event with a Records array compared with the unrolled events in Lake and Lakehouse. Then come the verdict, the comparison and the detail. The source no longer reads *holding 0 records*.

## 1.3.138

- **Benchmarks: the count no longer runs out of memory.** Checking each dataset counted the records inside CloudTrail's `Records` arrays by parsing every event's `_raw`, which ran Cribl Search out of memory on long S3 windows. The count is now a plain event count. Records are counted only when a copy holds one event per record and has to be checked against them. Step 1 works out the records from the sample (about N records).
- **Benchmarks: Stop, edit, Resume.** *Edit searches…* on a stopped or finished benchmark changes a search's query (an edited copy takes its place), how much of the window it reads, removes it, or sets the timeout. Only the changed searches lose their times. *Save and run* runs them again on the same datasets and copies. While a benchmark runs, *Stop and edit…* stops it and opens the same dialog. *Resume* continues a stopped benchmark where it stopped; one stopped while counting counts again.
- **Benchmarks: templates.** *Save as template…* is on every step of New benchmark and on a benchmark's page. A template keeps the datasets, the window (a quick range like Last 24 hours opens as the newest 24 hours), the searches, the copies and the settings. *Start from a template* on step 1 checks the datasets again and opens at the step the template was saved at. Templates are shared by everyone who uses the app.
- **Benchmarks: go back to any step.** *Previous* is always shown. *Back to:* under the steps jumps to any earlier step. *Edit as new benchmark…* (on a benchmark and in the list's row menu) opens New benchmark with its choices.
- **Benchmarks: Search jobs.** A benchmark's page lists every Cribl Search job it started: the counts, every timed search and searches started again after spin-up. Each row shows its query, dataset, window, live status and time, with *Open* (results, or a preview while it runs) and *In Cribl*. Filter by All, Running, Searches or Counts.
- **Benchmarks: export from the list, and the sample report.** The Benchmarks list's row menu exports any benchmark as PDF, HTML, CSV, Markdown or JSON. *See the sample report* is on New benchmark, on a benchmark's menu and on any benchmark that has no times yet.

## 1.3.137

- **Dataset summary.** On Datasets, tick several datasets (up to 25) and choose *Summarize*: one page shows each one's first and last event, events, objects, size as stored, largest object, size per object and per day, the newest object written, how long it is kept and where it lives, with totals and *Download CSV*. Lake and bucket datasets (and Dataset views over them) are answered by one file listing that reads no events; Lakehouse reports its own first and last event and count; *Count events…* counts the rest exactly, one at a time, after asking. Each figure says how it was found.
- **Benchmarks: Searches step you can manage.** Step 2 of New benchmark lists every search in the order it runs, in Easy and Expert, with the KQL each dataset runs and the window it reads. Move a search up or down, edit a copy of it, remove it, or add searches (built-in ones not picked, your Search library, or a new one).
- **Benchmarks: no mv-expand by default.** Datasets holding CloudTrail's `Records` arrays are searched with the arrays as they are (`array_length` to count, a term match to find a value); mv-expand, which runs Cribl Search out of memory over long windows, is now a choice of its own. Questions that need one row per record are asked of datasets that hold records one per event (unrolled Lake or Lakehouse copies).
- **Benchmarks: record searches read a shorter window.** Record searches read only the last hour of the window by themselves (less when the baseline holds more than about 2 million records an hour), the same on every dataset, so the other searches can read a long window. *Reads* changes any search's window; Review, the report's method and Ask Chunker's plan list them. Record searches added later get the same window.
- **Datasets page bulk actions.** The Datasets table now takes a selection, with the filter toolbar every other bulk table uses.

## 1.3.136

- **Benchmarks take Dataset views.** New benchmark's *Datasets to compare* and a benchmark's *Add datasets…* now list Cribl Search's Dataset views with the datasets (kind *Dataset view*). A view can be the baseline, another dataset or the source of a Lake or Lakehouse copy; its searches read `dataset="<view>"` like any dataset's.
- **One dataset picker everywhere.** Every dataset pulldown in the app (New run's Datasets, New benchmark, Add datasets, the export, landing, Lakehouse and Lake route targets, Stream Replay's Search and Lake sources, Create Collector, the Splunk panel's own datasets) is now the same picker. It names each dataset's kind, shows a view's description (or the start of its query), and loads, fails and empties the same way. Pickers that read data list datasets and Dataset views; pickers that choose where a run writes, or a bucket for a Collector, leave views out, since a view can't be written to and has no bucket of its own.
- **New run keeps typed datasets.** A dataset typed into the query that isn't in Cribl Search's list now shows in the Datasets picker, so changing the picks no longer drops it from the query.

## 1.3.135

- **Stream Replay says who makes the Collector.** Under *Where the Collector reads*, a notice for every choice says what happens: a saved Collector is used as it is (only each run's time range is set); for a Cribl Lake dataset, an S3 bucket or a Cribl Search dataset the app creates the Stream Collector configuration from your pick (for a Search dataset, with the bucket, path, region and sign-in copied from its provider), and once the source is complete it names the Collector it saves at Start. Nothing has to be set up in Stream first. *Collector setup* marks that step *(the app creates it)*.
- **No false "Nothing in the time range matches".** New run starts with a time range you haven't picked, and finds the dataset's first event by itself. While it looks, that warning no longer shows; afterwards, if the starting range holds nothing, a note says where the data is instead (pick a range in it, or All time). A range you picked still gets the warning.
- **Page headers wrap.** On narrow windows, a page's header buttons (Run page, Benchmark, Dataset and others) wrap onto a second line instead of pushing the page sideways.
- **Search lanes chart.** The Flow tab's lanes chart no longer uses a call ECharts has deprecated, and its time labels no longer run into each other.
- **New benchmark has its intro**, like every other page.
- **Docs checked end to end.** Help, README, the skill, SECURITY and CONTRIBUTING now match the app: the Settings reference lists every panel (export pacing, approval and credits, the alert flood guard, Stream cleanup, the Run archive, search sharing and run control, the setup file), Permissions and *Data stored* list everything the app reads, writes and keeps, the Benchmark steps are in their real order, Stream Replay's commits name every file, cleanups say they wait for approval, and the Tour, page intros and Welcome mention Stream Replay where they describe runs.
- **Help reads cleanly.** About 50 places in Help where two words ran together next to a highlighted term (such as "Delete runsselects") have their space back.

## 1.3.134

- **Compare runs.** On Runs, select two to four runs and choose **Compare**: one table with how each ended (status, chunks, events found and delivered, retries, validation), how fast it went (time taken, typical chunk, events per minute, search time, bytes read, the best in each row marked) and every setting that differs. **Only settings that differ** hides what they share, and a line at the top says which was fastest and by how much. Read-only.
- **Data quality on the Validation tab.** A finished run that wrote to a dataset (Export, a Lake cache destination, Stream Replay landing) has **Check for duplicates**: after you confirm, one read-only search over the run's range counts the events, how many have the same `_raw` more than once and the extra copies, and shows up to 20 of them. A tagged export leaves out retried attempts, so what is left are duplicates in the source. If the dataset holds a different number of events than the run reported, it says so (Lake can take a few minutes to make new files searchable).
- **Alerts when a run is on hold or stuck.** A new alert event, **If it is on hold or stuck**, fires once per reason when a run has waited 10 minutes for a commit and deploy in Stream, for a change in a Collector's files or for other searches to finish (search sharing), or has had no chunk finish for an hour while chunks run. Paused runs never alert. Without targets it is written to the run's log.
- **Setup file.** Settings > **Setup file** exports the app's Settings, run templates, schedules and continuous copies, and the benchmark Search library as one JSON file, and imports one, after a review: nothing is overwritten (everything gets new ids), schedules and copies come in turned off with no history, and Settings change only when you tick it. Possible secrets in extra fields, tags and URLs are pointed out. No runs, no events and no sign-ins.
- **Who started each run.** Runs has a **Started by** column, and the run page names who started it (a person, or the schedule or copy). Stop, Pause, Force stop, Retry and Delete on someone else's run say whose it is before you confirm, and Ask Chunker's approval cards do too; nothing is refused. `list_runs` and `get_run` return `startedBy`.
- **No alert floods.** Three limits now hold together. Each run keeps its own (20 in any hour by default). The runs of one Continuous Copy or schedule share that limit, finish alerts included, so a copy that finishes a window every few minutes can't alert every few minutes. And the whole workspace sends at most 60 alert notifications and System Messages from Chunker in any hour, all runs together (Settings > **Alert flood guard**, 5 to 1,000). Past it, the rest of the hour is held back (each run's log says so) and one System Message, at most one an hour, says Chunker is holding alerts back. Stage messages, the missing-target message, a copy's behind message and the test buttons count too. When the ledger can't be read, the alert is held back rather than risk a flood.
- **Credit estimates at your rates.** Settings > Approval takes your credits per search hour and per TB read; New run's cost line then adds "about N credits". Leave them empty for no estimate.
- **Easy is easier.** Easy now hides the fine tuning in Stream routing (it picks the only Destination, keeps passthru and a reusable Route), Stream capacity (the verdict and its fix only), Lakehouse targets (an engine picks itself: the largest Ready one, else a new `chunker_engine` sized from the run's estimate), cache destinations (retention, Lake version and format keep their defaults, listed in one line), Continuous Copy, Schedule and New benchmark, which each have an Easy and Expert switch of their own. What Easy keeps from Expert is listed.
- **Expert has more to tune.** Per run: the search sharing mode (over Settings'), the Lake an export or cache goes to, how long the cache is kept, and the most events per export chunk.
- **Stream Replay in Delivery.** New run's Destinations step offers Stream Replay too, and switches Sources to the Collector. A Stream Replay run no longer schedules a late recount (it has no query to recount).
- **The Worker ARN you paste for a Collector** is kept in the app for the group, for everyone, instead of in one browser.
- **Faster and lighter.** The run list reads the KV store a page at a time (`kvstore/scan`) instead of one read per run, falling back to the old way when the Leader doesn't have it. Charts (ECharts) and the 3D view (three.js) load only on the pages that draw them. Pages that refresh on a timer keep going behind a pop-out and stop when nothing shows.
- **Shared code.** One duration formatter, one typed-delete dialog (datasets, benchmark copies), one tries count per chunk, one timer hook; the Runs page's run totals are `summaryStats`. Cleanup lists Lake datasets from every Lake your runs used, not only `default`.
- **UI tests in a browser.** `npm run test:ui` runs Playwright against preview mode in light and dark (62 tests: every page opens without an error or sideways scrolling, Started by, Compare, the owner note on Stop, the setup file review, the flood setting, New run's wizard and time picker). CI runs them as a second job.
- **The run page fits.** A running run's header had eight buttons and ran 109 px past a 1440 px window, hiding More actions. The buttons now wrap, and **Parallel searches: N** left the header: it is in **Controls** and **More actions**.
- **Someone else's run, one place.** The run controls' confirmations take the run's owner and show *Someone else's run* above what the action does, instead of each page adding the sentence itself.
- **Fewer repeated patterns.** Every timer runs on the app's clock (`useNow`, `useEvery`, `appInterval`), so it pauses behind a hidden tab and keeps pace in a pop-out; 308 number formats go through `fmtNum` (the UI, your locale) or `numText` (messages, `en-US`).
- **You approve every cleanup in Stream.** Nothing the app made in Stream is removed or put back until someone approves it. New run's Start review lists what the app would clean up after the run: the Route, Output Router and Lake Destinations it adds, the Worker Group size it puts back, the Collector it saves. **Approve this cleanup now** lets it happen when the run ends; otherwise the run page's **Stream cleanup** card lists each task with **Approve** and **Keep as it is**. Runs shows "Cleanup needs approval" under Needs attention, and a banner names the runs. The automatic cleanup on the Stream map now only proposes: it removes an object only once someone approves it there (**Approve automatic cleanup**) or on the run that made it. A scale-up's safety limit, chosen at Start, still puts the size back by itself. Ask Chunker answers the tasks with `stream_cleanup` approve or keep, only as you say; `get_run` lists them. Runs started before this version clean up as before.
- **Size the Worker Group for a replay's finish time.** Stream Replay in New run lists the source's files in the range (no data read), and asks when it should **Finish within** (1 hour to 3 days). Every size the app can set gets an estimated time, and it recommends the smallest one that finishes in time. You can pick any of them: a bigger one becomes **Scale up for this run**, with the safety limit set from the estimate. The estimate is a best case. It counts stored files as 8× bigger in Stream (gzip'd JSON), plans on 80% of each size less the group's live load, and adds about 5 minutes for a scale-up. Type the size yourself when the source has no Search dataset to list. Ask Chunker's `plan_run` returns `replaySizing` (with `finishWithinHours`).
- **Stream Replay first for bulk moves.** The recommended approach now says plainly why a Collector is the fastest way to move archived data: every Worker reads its own files, so nothing funnels through Search's coordinator. The same holds when a query only unrolls an array (`parse_json`, `mv-expand`; CloudTrail `Records`), since the Collector's event breaker splits it. New run then sizes the Worker Group for the finish time.
- **Quiet failures on Health.** Background reads that may fail without stopping anything (a cache, a probe, a listing) now count their failures instead of hiding them. Health's **Quiet failures** card lists each source with how often it failed, when it last failed and its last message (404s and cancels are not counted).
- **One read per Cribl list.** Dataset, Lake, engine and Worker Group lists are read once and shared by every panel for 30 seconds, and read again after any change the app makes in Cribl.
- **Every confirmation is the same dialog**, with a close button, Cancel and Escape.
- Approval thresholds stay in Settings on purpose: they are cost gates for everyone, not per run.
- **Under the hood.** The shared code is grouped in folders by area, the in-memory Cribl used by tests and preview mode is split by product, New run is split into its state and one file per step, and Help is written once, in Markdown, and drawn by the app (which also fixes a few Help paragraphs that were nested inside others). Nothing you see changes.

## 1.3.133

- **Three new arcade games, all fed by the run.** **Chunkman** is a maze chase between server racks: Chunk eats the events in the aisles while four bugs (Timeout, Throttle, OOM and Retry) hunt him, each in its own way; a golden chunk lets him fix them, a chunk that finishes in the run drops a golden chunk with its id, and a failed one makes a bug angry. **Chunkeroids** is a rock shooter whose rocks are the run's chunks: a hit splits a rock the way the app halves a chunk (c4 becomes c4a and c4b). **Chunkaga** is a formation shooter: the run's chunks fly in as winged blocks in time order and dive at Chunk; a gold flyer can drop PARALLEL, two shots at once. Each has How to play, levels with Chunk's happy dance, sound and a shared high-score table.
- **The games share one session.** The title card, score and best, lives, level, the dance between levels and the game-over card are one piece of the arcade kit, used by Chunk Breaker and the three new games.
- **Easy is easier.** A new Lake or Lakehouse dataset starts named after the run instead of empty, and the delivery explainer under the goals shows only in Expert.
- **Expert has more to tune.** Limits now sets the smallest chunk a split makes (it was always one minute).
- **Copy and download work the same everywhere.** Every Copy button uses the same clipboard fallback (some went straight to the browser's clipboard, which the Cribl frame can block), and every download goes through one helper.
- **Help, README, the Tour and page intros are up to date**: the six games, nine goals, the full menu, where Pause, Stop and Retry are, and what you can do (Continuous Copy, Benchmarks, Stream map, Archive, Visualizations, Arcade). Ask Chunker is named Chunker everywhere.

## 1.3.132

- **Everything the games ask about is in the Arcade.** Under the run's status and buttons, the Arcade now shows the run's summary, the same one as on the run's page: Source → Time range → Destination, and what the run did (events moved, the busiest, quietest and slowest chunks, retries, and the events in each destination). The Replay challenge's answers are all there, on a real run and on a pretend one, so you never have to leave the game to look something up.

## 1.3.131

- **The Arcade is down to its three best games, all on one arcade kit.** Chunkalicious, Chunk Breaker and the Replay challenge. Pipeline Tycoon, Defend the Pipe and the three wait-time puzzles (Breaker Puzzle, Field Hunter, Time Stamper) are gone. Their old high-score tables stay in the app's store, unused.
- **Chunkalicious in the Run Arcade, fed by the run.** The Welcome page's Easter egg is now an Arcade game too. The Cribl Goat tosses the run's own chunks, each labelled with its chunk id and dataset, and Chunk catches them with an open mouth. A chunk that has just finished in the run jumps the queue and comes golden (150 points), a failed one comes red (75), and a storm in the run (Stream backing up, throttling) blows the drift harder. In the Arcade it has 5 lives (a bonk or a miss costs one), a game over and the shared high-score table; its BEST is the top of that table. On Welcome it stays endless and stores nothing.
- **Chunk Breaker, rebuilt.** Same wall of the run's chunks, now on Chunkalicious's arcade screen: Chunk is the paddle, carrying a length of pipeline on his head, opening his mouth as the ball comes down and wincing when one gets past. The Goat watches from the corner. Glossy bricks with the chunk ids, sound on every hit (the pitch climbs with a run of hits), bursts, screen shake, power-up capsules, an ON FIRE banner at 10 hits in a row, and Chunk's happy dance between levels with an extra ball.
- **One arcade kit** (`src/components/arcade/kit`): the synthesizer and its sounds, the arcade screen (score and best, level, lives or streak, bonus badge, mute, New game, start and game-over card, banner, ticker), pop-ups, bursts and shake, Chunk and the Goat, the data-centre backdrop and the intermission. Both games use it, and both play in a pop-out window.

## 1.3.130

- **Chunk Breaker replaces Chunk Catcher.** A breakout game whose wall is the run's own chunks, in time order. A chunk that finishes turns its brick gold, a failed chunk gets armour (3 hits), a halved chunk splits into two bricks, and a running one glows. Each level asks for a number of bricks with 3 balls; later levels have a faster ball and tougher bricks. Power-ups: Wide paddle, Multi-ball and Slow ball, and a chunk that really finishes drops one. Hits in a row multiply the points up to ×5.
- **Every game says what it is and how to play.** A **How to play** panel above each game gives what it is, the controls, the goal of each level and how it scores, and the game shows its level and goal above the canvas. Each game starts on a title screen and shows a screen between levels and at the end.
- **High scores with initials.** Every game has a top-10 table shared by everyone who uses Chunker. A score that makes the table asks for 3 initials (filled from your name), with **Skip**. Puzzles have **Save my points to the table**; Tycoon has **Cash out and save my score**. Scores on a pretend run say so.
- **Defend the Pipe, rebuilt.** A drawn pipe from the source to the destination, five towers (Filter, Throttle, Aggregate, Lookup laser, Lake vault) with upgrades to level 3 and selling for half, waves that grow with a big one every third wave, and the run's failed, retried and halved chunks as bosses and smaller foes. 20 lives. Coins come from beaten foes and the Lake vault; while a wave runs, the run's finished chunks pay 1 to 3 coins each, at most 20 a wave, so a fast run (or the pretend run at 4×) doesn't make towers free.
- **Pipeline Tycoon levels.** Each level asks you to grab crates off the belt (3 at level 1, one more each level); **Cash out** ends the game with your score.
- **What the run really did, on the run's page.** The run summary under the status now lists the events moved, the busiest, quietest and slowest chunks, retries (and failed or halved chunks) and how many events went into each destination. The Replay challenge asks about the same facts, including where the events went.
- **Rename a benchmark and its datasets.** **Rename…** on a benchmark (and **Rename datasets…** above its Comparison table) sets the benchmark's name and the name each dataset shows in the report, the charts and every export. Leave one empty for the app's name. The datasets themselves aren't renamed.
- **Add datasets to a benchmark that has run.** **Add datasets…** on a finished or stopped benchmark adds new columns to the same report: datasets already in Search (a Lakehouse dataset you have, say), searched as they are, or a new Cribl Lake or Lakehouse copy of the baseline, made the way the benchmark's copies are. Only the new datasets are counted, then every test runs on them over the same window; the times already in the report stay.
- **Ask Chunker can rename, add searches and add datasets.** `benchmark_change` gains `rename`, `add_searches` and `add_datasets`, each after you approve it.
- **Add searches to a benchmark.** **Add searches…** offers the built-in searches it doesn't run yet and your Search library's. They run once on every dataset over the same window, on the same copies, and join the report.
- **Performance at a glance:** the legend is on the chart, at the top, with large keys and the dashed baseline line. Comparison columns start wide enough for a dataset's whole name; drag a header's edge to resize.

## 1.3.129

- **Arcade in the menu** (`/arcade`, after Visualizations): every game of the Run Arcade without a run.
  - **Pretend run** (the default) plays a made-up run by itself: chunks start, read events, finish, fail and are retried, heavy ones run out of memory and are halved, Cribl throttles now and then (the storm), and at the end the copy settles in Lake before the run completes. Nothing runs in Cribl, and the page, the run card and its pill say so.
  - Its own **Pause**, **Resume**, **Re-run failed** and **Stop pretend run** act on the pretend run only; **New pretend run** starts another; **1×**, **2×** and **4×** set its speed. It waits where it was while you look at other pages and carries on when you come back (for this visit). **Pop out** works as on a run.
  - **One of your runs** lists your newest 20 runs, running ones first, each with **Play** to open that run's own arcade.
- **Simulated data on a run's arcade.** A run's arcade (`/runs/<id>/play`) has **Feed the games with**: **This run** (as before) or **Simulated data**, a pretend run shaped like this one (its name, range, time zone, chunk size and parallel searches; at most 200 chunks) that never touches the real run. Handy when the run is finished, waiting or too slow to be fun.

## 1.3.128

- **Run what wasn't run**: a cell that reads **not run yet** in a benchmark's Comparison table can now be filled.
  - **Run the N not run yet** runs every empty cell at once; **Run it** in a cell runs just that one. Each search runs one at a time on the datasets as they are, and its time lands in the report.
  - Cells are empty when the plan left them out (Records as arrays can't ask some questions its own way, so it repeats the dataset's own search there, marked **same search as …**), when a search was added later, or when the benchmark was stopped (its waiting searches run too).
  - **Re-run the N failed** runs the failed and timed-out searches again on fresh jobs.
  - Ask Chunker: `benchmark_change` with `run_missing` or `rerun_failed`.
- **Performance at a glance**: every report now has comparison charts under the table.
  - **Search time**: one bar per dataset for every test.
  - **Times faster**: each test against the baseline, with the 1× line.
  - **All tests in a row**: the sum of the medians, over the tests every dataset finished.
  - Each dataset keeps its colour, the legend names it and every bar carries its value. The HTML and PDF exports draw the same charts.
- **Sample report** (Benchmarks > Sample report): Amazon S3 federated search against a Lakehouse copy of the same 24 hours of CloudTrail. It has three rounds, cold and warm times, waits for compute and one spin-up started again, and comes to about 20× faster on a typical search. The numbers are illustrative, not measured, and the page, every level and every export say so first.
- **Search library** (Benchmarks > Search library): keep your own performance searches and pick them in New benchmark beside the built-in ones.
  - A search is KQL with `{{dataset}}` where the dataset goes. Tokens fill in the benchmark's fields: `{{groupBy}}`, `{{needle.field}}`, `{{needle.value}}`, `{{filter.field}}`, `{{filter.value}}`, `{{timeBy}}`, `{{n}}` and `{{span}}`.
  - **Edit a copy** beside any built-in search starts from its query. Your copy is picked in its place in later benchmarks, and the original stays one click away.
  - Library searches only read (`export` and `send` are refused).
  - A benchmark keeps its own copy of each search it ran, so changing or deleting one in the library never changes a report.
- **Manage benchmarks.** The Benchmarks table lists every dataset each benchmark searched (the baseline first, copies marked) in place of the Source and Copies columns, has a row menu (Open, Delete) and selects rows to delete several at once. Delete works on a running or waiting benchmark too: it is stopped first. Deleting removes the benchmark and its report; the datasets it searched, and its copies until their retention ends, stay.
- **Clearer holds.** A benchmark that makes no copies no longer says "the copies don't hold what the source holds" when a count ran out of time: it says the count ran out of time and offers Count again; a count that failed another way says the dataset could not be counted.
- **Longer timeouts.** A benchmark held because a count search ran out of time now offers **Count again** with a longer timeout per count and search, up to 240 minutes (was 60 per search, 15 per count). The count limit is now the larger of 15 minutes and the benchmark's timeout, and a count that runs out of time is canceled in Cribl. Ask Chunker: `benchmark_change` `timeout {minutes}`.
  - The Benchmarks page intro now says what the page does since 1.3.127 (datasets in place, copies optional).

## 1.3.127

- **Collector task slots**: Stream Replay now shows how much of the Worker Group a run can use. Stream runs a Collector job as tasks, one per file: a group runs at most 2 tasks per Worker Process at once, and one job may use at most half of them (the group's job limits, which the app reads). So one Collector run at a time can never fill a group. On demo's 6 Worker Processes that is 12 task slots, at most 6 per run, and 2 runs at a time fill them. The **Collector task slots** card in New run and on the run page shows the slots, how many are busy now (this run's own too), and how many runs at a time fill them, with **Use N at a time**.
- **Compare sizes** lists every Cribl-managed size, from 6 MB/s (3 Worker Processes) to 180 MB/s (186). Each row shows its task slots, the runs at a time that fill them and the speed-up against today's size. On the run page, once the run has moved data, it adds a best-case time left at each size.
- **Scale up for this run** (Stream Replay, Cribl-managed groups, off by default): pick a bigger size and a safety limit (12 hours by default).
  - Before the first chunk, the app changes the group's size. It waits until the new Workers are healthy, on the group's config version and steady for a minute; after 20 minutes it starts anyway and says so, and **Start now** skips the wait.
  - By default it then runs enough Collector runs at a time to fill the new slots.
  - When the run ends (finished, failed or stopped), or at the safety limit, it puts the original size back. If someone changed the size meanwhile, it leaves their size and says so. **Put size back** does it at once.
  - The run page shows each step, and Start lists the change before you confirm. Cribl.Cloud bills the bigger size while it is set.
  - Proven live on demo: 12 → 24 MB/s added a third Worker (9 Worker Processes) about 260 seconds after the change, and it left about 5.5 minutes after the size was put back.
- New run's Stream capacity card no longer says a new size takes about 30 minutes: on Cribl.Cloud a bigger size added a Worker in about 4 minutes.
- **Ask Chunker sends a smaller tool list**: Cribl's assistant gets the app's whole tool list with every message, and it had reached the app's limit (about 40,000 characters), so no new tool fitted.
  - Chunker now starts with the everyday tools (runs, datasets, planning, starting and pausing) and loads the rest by area when it needs them: fixing runs, Stream, Lake delivery and engines, schedules, alerts, search jobs, migrations, benchmarks and settings. It also loads the area for the page you're on, and an area stays loaded for the rest of the conversation.
  - Each message now carries about 12,700 characters of tools instead of about 40,000, so replies start sooner and there is room for new tools.
  - Long field descriptions are cut to a sentence; Chunker reads the whole text with a new help tool when it needs it.
  - Tools used through the agent endpoint or the Cribl MCP server are unchanged: they still get every tool in full.
- **Ask Chunker finds every dataset**: in a workspace with many datasets, the dataset list Chunker read came to about 19,000 characters, and Cribl cut it at 7,500, so Chunker said datasets further down didn't exist. The list is now compact: one short row per dataset, with descriptions left out of long lists. Chunker can also look one up by name, kind or description.
- **Scale up through Ask Chunker**: Chunker can now plan a Stream Replay run that scales its Worker Group up (only when you ask, since the bigger size is billed), tell you the group's task slots and sizes, show a run's scale-up state, and start a scaling run's chunks at once or put the size back early.

- **Benchmarks compare the datasets you already have**:
  - **Step 1 takes every dataset to compare** (up to nine). The first is the baseline. The others are searched as they are, and **Make baseline** swaps them.
  - **Step 2 is the searches.** Copying into new Lake or Lakehouse datasets moved to an optional step 3, off by default. A benchmark with no copies only reads.
  - **Runs > Benchmark searches**: select runs on Runs and choose, for each one, whether to test the dataset it read (its source), the dataset it wrote (its destination), or both.
    - Where the runs' ranges overlap, every dataset is searched over that overlap.
    - Otherwise you can search each one over its own run's range; the report says so.
  - **Records as arrays and mv-expand**: a dataset that still holds arrays of records (CloudTrail's `Records`) can be searched both ways. As arrays, records are counted with `array_length` and values are found with a term match, without unrolling. With mv-expand, each record becomes a row. Proven live on CloudTrail.
  - **Spin-up is never timed**: when Cribl has to spin up compute for a search (it reports provisioning, or the search waits more than 10 seconds to start), the search is stopped once compute is up and started again, up to twice. The spin-up time is shown apart.
  - **The report opens with a review**: a verdict, the ranking and a comparison table with every dataset against every test. The fastest per test is marked. Under the table come the typical speedup, the wins, the totals and the failures. The page, the PDF and HTML, and Markdown all have it.
  - Fixed: the count check on datasets holding arrays used `array_length(parse_json(_raw).Records)`, which Cribl Search rejects as a syntax error. It now parses first (found and proven live).
  - Ask Chunker's `benchmarks` plan takes `others` (more datasets) and `arrayModes`. With `others`, it makes no copies unless you ask.
- **Copy and paste any time range**: every time picker has Copy and Paste, in Easy too. Paste reads Cribl Search's own format, so a range copied from Cribl Search, from a run or from another picker drops straight in, time zone included. The run summary and Benchmarks' run list have a copy button beside each run's range.
- **The Search panels use the same picker**: a run's Results tab, a dataset's Search tab and the Collector job viewer now have the full time picker instead of a short list: quick ranges, Relative, Date range and Around, the Local/UTC switch, Copy and Paste, and **All time** over the dataset being searched. The ranges the list had (the run's range, since the run started, this chunk's window) are under **Suggested**. On a dataset's Search tab, quick ranges end 5 minutes ago, as over any source.
- **Benchmarks hold on an empty dataset**: when a dataset has no events in its window (or the baseline has none), the benchmark waits for you before searching (pick another window or dataset, or Search anyway) instead of timing searches over nothing. If you search anyway, the report says not to read that dataset as faster. Found live: a dataset view that returned nothing came out "5.7× faster".
- Fixed: a long range label ("All time: …", or a suggested range's name) was cut off on the picker's button.
- **One All time everywhere**: New benchmark's time range now works like New run's and Stream Replay's: All time starts at the data's first event (found without reading the data), quick ranges end 5 minutes ago on the minute, and the Local/UTC switch is beside it. New run and New benchmark use one shared piece for this, so they stay the same.
- **Bulk moves recommend Stream Replay first**: when a run would move a lot of data (10 million events, 100 GB, or with no estimate a week or more) from one Cribl Lake or S3 dataset into Lake, Lakehouse or Stream, and the query only reads it, New run and Ask Chunker say to use Stream Replay first and switch to it in one click. A search stays the right way when it selects fields, summarizes, aggregates or finds terms.
- **Ask Chunker never loses the end of a long answer**: instead of a size limit per tool, an answer too long for Cribl is shortened by its structure (long texts first, then long lists), each with a note on what was left out. Chunker reads the rest with `read_result` (by path, filter or page). The whole answer stays in the chat.
- **Ask Chunker carries on after loading tools**: when it loads an area of tools and then stops without asking anything, the app tells it to carry on, once.
- The live Ask Chunker check allows 5 minutes per question (Cribl's replies took 2 to 4 minutes at times). `EVAL_ALL_TOOLS=1` sends every tool, to compare.

## 1.3.126

- **The 3D River resizes instead of cutting off**: making the diagram narrower (the size buttons or the width slider) cut off the sides of the 3D River, because its height stayed the same and the camera kept its angle. Its height now follows its width, and on a narrow panel the camera widens its view, so the whole river shrinks or grows with the panel.
- **Change the style in a pop-out**: the Style menu didn't open in a popped-out window: its list opened in the app's own window, out of sight. Menus, popovers and dialogs opened in a pop-out now open in that window.
- **Chunks in the run's pop-out**: the run's popped-out *How the data is moving* lists the run's chunks under the diagram, with the same pills as the Chunks tab (All chunks, Running, Waiting, Done, Failed, Retried and the rest). While the run goes, it opens on Running and Waiting, and the Collector job viewer opens in that window.

## 1.3.125

- **Run Arcade: play while a run works**: **Play while it runs** on a run's page opens games fed by the real run, with its status (progress, chunks, events so far, failures, time left, what it does now) and its own Pause, Resume, Re-run failed and Stop on top. The games only watch; nothing in them changes the run.
  - **Chunk Catcher**: each chunk that really finishes drops from its place in the time range, as big as its events; catch it in the bin. Failures drop red into a fix-me tally, retries drop yellow, and sparks fall where running chunks read events.
  - **Pipeline Tycoon**: crates roll from the source to the run's destinations for each finished chunk and pay coins for its events; coins buy looks, never speed. A storm comes while the run slows itself down (Stream backing up, throttling, sharing).
  - **Defend the Pipe**: the run's real failures, retries and halved chunks come as enemies; build towers with coins from finished chunks.
  - **Wait-time mini-games**, offered whenever the run waits: Breaker Puzzle (which field holds the records, and which is their time), Field Hunter (which field has the most values) and Time Stamper (which chunk an event belongs to), on the run's own events (a finished chunk's results, or a Live capture of a running Collector job) or a sample that says it is made up.
  - **Replay challenge**: a minute of questions about what this run did, answered from the run.
  - **Pop out** puts the whole arcade in its own window, which keeps going with the app's tab in the background.

## 1.3.124

- **Pop-outs keep moving with the app's tab in the background**: a popped-out diagram (How the data is moving, New run's preview, Welcome's example) froze once you switched the app's tab away, which is what a pop-out is for. Its particles stopped, its numbers stopped updating and the 3D River stopped. The browser pauses a hidden tab, and everything the window shows is driven from it. The app now counts as on screen while a pop-out shows: the run keeps being read, the live Collector counts keep coming, and the clocks run on the pop-out window's own timers. The 3D River draws with the pop-out window's animation frames.
- The Welcome example's particles pause on purpose for a few seconds at the end of each loop, while the made-up run shows itself finished, then it starts again.

## 1.3.123

- **See a Stream Replay work while it runs**: each running chunk's row now shows what Stream reports for its Collector job, refreshed every few seconds: events so far in Events, and files found and tasks done in Detail (before, Events showed "—" until the chunk ended). Proven live on demo: a running CloudTrail job went from 6,800 to 8,300 files and from 371,311 to 455,463 events in 8 seconds.
- **What it is doing now**: until a chunk finishes, a Stream Replay run says which step it is on, instead of only *Estimating…*. The steps are setting up Stream (saving its ruleset, Collector or Destination, then committing and deploying only those files), waiting for the Workers to run the new version, on hold, and first chunks running. Time left shows the same step. That set-up, plus the server-side engine's one-minute steps, is why the first chunk can take about three minutes to start.
- **Collector job viewer**: click a chunk's Collector job id. It shows the job's files, tasks, events, bytes and events outside the chunk's time, live while it runs, with Stream's task errors when it fails.
  - **Live capture** copies up to 50 of the events the job reads in the next 10 seconds, as they come out of the Collector, and shows them with `_raw` first. It changes nothing and sends nothing. Proven live on demo on a running job: whole CloudTrail records, each with its own `_time`.
  - **Search <dataset>** searches the Lake or Lakehouse dataset the run lands in, over that chunk's window or the run's. The run's **Results** tab now searches that dataset too. For a plain Destination, the viewer and the tab say that Search can't read it by itself.
- **New landing datasets end with the hour**: a new Lake or Lakehouse dataset for Stream Replay is named `<name>_YYYYmmddHH` (UTC, the hour the run starts), as new export datasets are, so each run lands in its own dataset. It is on by default, with a checkbox to turn it off, and shows the name it would get now. The app's own Lake Destination (`chunker_lake_<dataset>`) follows the new name.
- **Stream Replay comes first**: it is the first goal in New run and the first delivery in the guide. It is the fastest way to move data: the Workers read the files themselves and no search runs. Send to Stream is the fastest search-based way.
- **Events read the way Cribl Search shows them**: everywhere events are listed, `_raw` comes first and `_time` second. A JSON `_raw` opens as a tree you can expand and collapse, with a toggle back to plain text.
- **Test events in Easy**: Event breaking's **Test events** button reads sample events in Easy too. The sample check lists up to 50 events as the Collector breaks them. The tried window's events use the same list.
- **Retention, as Cribl counts it**: the warning *Retention is shorter than the data is old* is gone. Cribl Lake counts retention from the day data is written, not from each event's own time, and Lakehouse does the same since Cribl 4.13. A new dataset's retention can be 1 year (Cribl's default, now the default for Lakehouse too), 90 days, 30 days or any number of days, in Easy and Expert. An existing Lake dataset shows its retention. The app doesn't change datasets it didn't make.
- **All time while still finding**: going on to step 2 while All time is still finding where the data starts carries the search over. Step 2 says it is still finding, with Stop, the range and the chunks update when it is found, and Start waits for it.
- **2 parallel searches by default**: Settings' default for new runs is 2 at a time (was 1). Settings already saved keep their value.

## 1.3.122

- **The range button says All time**: once All time is picked, the time range button reads *All time (found once the source is chosen)*, then *All time (finding the first event…)*, then *All time: <first event> - <end>*, instead of still showing the old dates beside the note. Choosing another source moves the range to that source's first event; picking any other range or quick button goes back to dates.

## 1.3.121

- **All time before the source**: All time can be picked straight away, before the Collector, bucket or dataset is chosen, and while the first event is still being found. The picker says it is found once the source is chosen; New run remembers it and moves the range to the data's first event as soon as that is known. Picking any other range drops it. A source that has no All time (a path without time tokens) says why under the range.

## 1.3.120

- **All time for Stream Replay**: the time range's All time works for every Stream Replay source, and the app finds where the data starts by itself once the source is set (Finding the first event…, with Stop). A Cribl Lake dataset, a Search dataset copied into an S3 Collector, or a saved Cribl Lake Collector use that dataset's first event. A saved or S3 Collector whose path holds the date (`${_time:%Y}/${_time:%m}/${_time:%d}`) is asked "anything before this day?" with read-only list runs, a year at a time and then by halves down to the day (the hour when the path has one), each cancelled as soon as Stream counts a file. Proven live on demo: `chunker_cloudtrail_v2`'s data starts 2026-04-13, found in 11 runs and 18 seconds, the same day Cribl Search's oldest object in the bucket gives. Without time tokens in the path the picker says why All time isn't offered. A range that starts well before the data is trimmed to its first event, with Undo, as for searches.

## 1.3.119

- **The time range comes first**: Sources now holds the time range for every source, Stream Replay included, in both Step by step and All on one page. Every check in Sources (Test query, Check access, the sample check) reads that range, so it is set before them. Processing shows it as one line with **Change**. Before, Stream Replay had no time range in step 1, and Change led back to a step without one.
- **Collector setup checks itself**: Check access runs by itself once the source is set and again every minute while AWS refuses (up to 15 times). While it runs, the steps it settles show **Checking…**; once it lists the files, who signs in, the trust policy, the bucket and the permissions are marked done. Easy shows no buttons (no Check access, Check again, Check a sample or Reload rulesets); Expert keeps them. Notes are labelled **Note**, and a deploy with nothing in the way is done.
- **New run layout**: the Summary column no longer slides over the run diagram's toolbar (S, M, L, Full width) when you scroll. Stream Replay's Chunks (Easy) explains Collector runs instead of asking for a query.

## 1.3.118

- **A saved Collector can use the app's own ruleset**: Stream Replay from a saved Collector (for example AWS CloudTrail with Stream's default breaking, which cuts at 51,200 bytes) can now break events differently for that run only. Event breaking (Expert) offers **Event Breaker rulesets for this run**, **Make a JSON Array ruleset…** and **Test with the new ruleset**, and the advice's **Let the app make it** and **Use AWS Ruleset** buttons work for saved Collectors too. The app's ruleset (`chunker_json_array_records_eventtime`, 134,217,728 bytes per record) is saved at Start, only `breakers.yml` is committed and the group is deployed, under the usual hold rules. Only the run's copy of the Collector names the rulesets: the saved Collector is never changed. **Use the Collector's own** goes back. Ask Chunker's `plan_run` takes `breakerRulesets` and `newRuleset` on a saved source too.
- **The app chooses the ruleset itself**, in Easy and Expert, so nobody needs to know Stream's limits up front. From the names: CloudTrail with nothing in use that splits its records, or a ruleset that cuts them below 134,217,728 bytes (Cribl's AWS Ruleset: 51,200). Otherwise from a sample it checks by itself, once per source: whole arrays of records get a JSON Array ruleset on that field with the time field it finds (eventTime, @timestamp, timestamp…), and events cut at the size limit get the new `chunker_lines_large` (one event per line, up to 134,217,728 bytes each; also **Make a ruleset for large events** in Expert). A notice says what it chose and why, with **Don't make it**, which is remembered. Ask Chunker's `plan_run` chooses the same way and says so; `noAutoRuleset: true` turns it off.
- **Copies Cribl's rulesets with the limit fixed**: the app prefers the group's own ruleset for the data (Cribl's AWS Ruleset for CloudTrail). Cribl's can't be edited and the app never edits anyone else's, so when that ruleset cuts events below 134,217,728 bytes (AWS Ruleset: 51,200) it saves a copy, `chunker_<name>_large`, with every rule's Max event bytes at 134,217,728, and says what it changed. A rule whose condition misses the files applies to every file in the copy. Expert: **Copy a ruleset with Stream's highest limit**, with **Every file** per rule, then **Test with the new ruleset**. Proven live on demo with `chunker_cloudtrail_v2`: only `breakers.yml` committed, AWS Ruleset untouched, whole records, the saved Collector unchanged; found live that Cribl's rules may omit `type`, which a custom ruleset needs, so the copy sets regex.
- **Stream map**: a ruleset that only a running Stream Replay uses with a saved Collector is a dashed line from that Collector (hover for the run) and counts as in use.
- Event breaking: **Sample window** keeps a readable width; the buttons beside it wrap below.

## 1.3.117

- **Benchmarks** (new menu item, after Continuous Copy): show how much faster the same searches are on Cribl Lake and Lakehouse than on the source. **New benchmark** picks any Cribl Search dataset (S3 and other federated datasets, Lake or Lakehouse) and a window, checks the source (200 sampled events, a count of the window, fields with their cardinality), and finds an array of records inside the events (CloudTrail's `Records`). Choose whole events, one event per record, or both, into Lake (JSON or Parquet), Lakehouse or both. Each copy is a new `chunker_bench_…` dataset kept 7 days, filled by its own run on Runs.
- The searches (each with a plain title, what it shows and its query): Show N events, Count the events, Count the records, Count by a field, Find one value of a high-cardinality field, Events over time, Search a term anywhere, Filter then count, Distinct values, Top 10, Newest N, Few columns, A narrow slice of time and Your own search. Fields are suggested from the sample (strings first; booleans and numbers compared unquoted). N, rounds (1 to start, up to 10) and the timeout per search are adjustable.
- Fair by construction: searches start only once every copy holds what the source holds (whole copies its events, split copies one event per record, every time inside the window), or after **Search anyway**. One search at a time, every test on every dataset per round in a rotating order, Cribl's own search time with the wait for compute kept apart, answers compared across datasets, failed and timed-out searches never given a time, outside searches recorded.
- The report reads at three levels, **Executive**, **Intermediate** and **Expert**, and exports to PDF (print), HTML, CSV (one row per search), Markdown and JSON. **Run the searches again** adds rounds on the same copies; **Delete copies…** (type DELETE) removes the benchmark's datasets. Preview mode has one finished benchmark to read.
- **Ask Chunker runs benchmarks**: `benchmarks` (list, get a report, plan from the source: the records array, fields, searches and a count) and `benchmark_change` (start a plan, stop, search anyway, run the searches again), each change approved first. Deleting copies stays in the app. New benchmark and Chunker share one source check (`shared/benchInspect.ts`).
- **Visualization library**: Metro map, Particle Sankey, Chunk calendar and Conveyor styles, a Style menu on New run, the run page, the Flow tab and Welcome (saved per user in `prefs.vizStyle`), and a **Visualizations** page (`/viz`, in the menu after Stream map). Colours pass the dataviz validator in light and dark; reduced motion stops all animation.
- **Easy and Expert per section.** Every section of New run (Search, Time range, Time for each event, Connection, Where the Collector reads, Event breaking, Collector setup, Searches to read back, Chunks, How it runs, Limits and retries, Validate, Event tags, Delivery, Where it goes, Stream Replay Destination, Notify) has its own Easy | Expert switch, remembered per section; **All sections** at the top sets them all, and Settings lists the ones set differently with Reset. Easy never hides a choice (**Kept from Expert**) or a problem (**Fix in Expert**). In Easy the time picker offers Quick and Relative, the run name is a line with Rename, and Event breaking shows the recommended ruleset and Check a sample. Help and README list what each section shows in each mode.

From 1.3.116 (never released on its own):

- **Stream Replay straight into a dataset.** Destinations has **Into a Lakehouse dataset** and **Into a Cribl Lake dataset**, beside Straight to another Destination and Through the group's Routes. Pick an existing dataset or name a new one (engine and retention for Lakehouse; retention and JSON or Parquet for Lake); the app makes it at Start.
- Lakehouse: each Collector run adds `dataset` and `datatype` to its events, in the run's own copy of the Collector, so Lakehouse files them in your dataset without its Dataset rules. Those rules are shared by every ingest on the workspace, so the app never edits them, and nothing in Stream is saved or committed.
- Lakehouse re-times events older than a dataset's expected time range to the time they arrive. A new dataset is made to cover the replay; an existing one that is too narrow gets a warning and **Widen … at Start**, which changes only its expected earliest time.
- Lake: the app creates the dataset with the datatype Search reads it with, and its own `chunker_lake_<dataset>` Destination unless one already writes there. It commits and deploys only `outputs.yml` (and `jobs.yml` when it saves the Collector), with the same hold rules as the Collector.
- **Datatype detection**: from the sample check's events, then the source's names, then the source dataset's own datatype, then `generic_ndjson` or `cribl_lake_parquet`; with nothing to go on, Auto-Datatyping decides. Advice covers retention shorter than the data is old and JSON vs Parquet. The Start dialog, diagrams and run summary name the dataset.
- Ask Chunker plans the same with `collect.land`, and asks before widening a dataset.
- **Try a short window first** (on by default when landing in a dataset): the run sends the first chunk, 15 minutes, 1 hour or your own number of minutes first, counts where those events landed (own time, re-timed by Lakehouse, read time, or in `main`), shows a few of them and pauses. **Continue the run** sends the rest; the window is part of the run, so nothing is sent twice. **Check again** counts once more. Ask Chunker plans it with `collect.trial`.
- A live test, `tests/live/landing.live.test.ts`, replays into new Lakehouse and Lake datasets with the window adjustable (`LIVE_LAND_EARLIEST`, `LIVE_LAND_LATEST`, `LIVE_LAND_TRIAL_MINUTES`) and cleans up after itself.

## 1.3.115

- **Always know where you are.** Every move between New run's steps (Next, Previous, Change, Go to step, a click in the preview diagram) puts the step's header just below the pinned bar and moves the focus there; screen readers hear "Step 2 of 3: Processing". Each step opens with its title, one sentence on what it decides (worded for the goal you picked) and **Chosen so far** with **Change** for each earlier step. The bottom bar says where you are (Step 2 of 3 · Processing · 1 to fix). Measured before: from the bottom of the first step, Next looked dead on 8 of 10 goals, because the reason it was blocked sat under the pinned header.
- A blocked **Next** shows why at the top of the step and puts you on the first field to fix; the stepper ticks a step only when it is complete. Sub-sections inside a step no longer carry their own numbers (Connect to Splunk, What to copy, Restore from DDAA).
- Opening another page starts at its top. On a run's page, clicking a step in the live diagram, a chunk in the timeline or a status tile opens its tab just below the header instead of off screen. Dialogs that check before saving (New notification target, Create Collector, Continuous Copy, Schedule) scroll to what needs fixing, and to the review before you confirm.
- **The Tour walks the real screens.** Each step opens its page, dims the rest around what it points at (the menu, New run's goals, the three steps, the preview diagram, the bottom bar, Ask Chunker, Help) and puts a short card beside it: Step N of M, Back, Next, Skip tour, Esc. In preview mode it fills in a Stream Replay run and opens a made-up run's status, tabs and live diagram.
- **Ask Chunker guides you the same way**: New run's three steps, one question at a time with a few choices from your workspace and a one-line recap after each step, then the plan. New tool **Open the plan in New run** (`open_in_new_run`) opens New run filled in at the step to check; nothing starts until you press Start run. The drawer opens on goals (Replay S3 or Lake data through Stream, Copy a dataset to Lakehouse, Send search matches to Stream, Schedule a daily run).
- Docs describe New run's three steps everywhere (some places still said four).

- Check a sample, when the app is making its own Event Breaker ruleset: the sample runs without it (it isn't in Stream until Start), and now says so. Events dropped as outside the window, a whole Records array or cuts at 51,200 bytes are explained as what the ruleset fixes, not as a ruleset to pick.
- **Test with the new ruleset**: after you confirm, saves only the app's ruleset, commits only `breakers.yml`, deploys, waits for every Worker, and checks the sample with it (retrying while Workers restart after the deploy). Keep it for Start or **Remove** it (commits and deploys `breakers.yml` again). Holds, writing nothing, when someone else has a change in `breakers.yml` or undeployed commits.
- **Ignore event time**: the sample window ends an hour from now, so events stamped with the time they were read come through; the result says how many got the read time instead of their own. Checked live on CloudTrail: 1,205 of 1,435 events dropped without it, 1 with it, and 159 to 166 of 200 captured (two runs) had the read time.

## 1.3.113

- **Create Collector.** Save a Collector in Cribl Stream to reuse in any Stream Replay, from New run (beside the
  saved Collectors, or **Save as a named Collector to reuse** once an S3 or Lake source is filled in), from the
  **Stream map**, or by asking Chunker (`create_collector`).
  - Start from **a Cribl Search S3 provider**: Chunker copies only its region and how it signs in (the Workers' own
    AWS role, or the role it assumes with its External ID), and the bucket, path and region from one of the provider's
    datasets, or you type them. Or start from an S3 bucket or a Cribl Lake dataset.
  - It is named `chunker_<your name>` and kept: no cleanup rule removes it.
  - Create lists what it does, saves the Collector (and the app's Event Breaker ruleset when one is being made),
    commits only those files and deploys the group. When someone else's change is in those files, or the group has
    commits not deployed, it saves nothing and says why.
  - Never access keys: a provider that signs in with keys can't be copied.
- Ask Chunker's change tools now say only that they need the user's approval (the briefing explains the card once),
  which makes room in Chunker's tool list.

## 1.3.112

- **Flow tab: watch a run move.** Every run page has a **Flow** tab with pictures that share one clock: live while
  the run goes, and for a finished run a time-lapse with **Play**, **Pause**, a scrub bar and a replay length (20 s,
  1 min, 3 min or real time).
  - **River of time** (3D, three.js): each chunk is a block as tall as the events it found, lit by its state.
    Particles rise from running chunks into Cribl Search and stream on to the destination; retries circle their chunk
    and failures spark red. Drag to turn, scroll to zoom, point at a block for its numbers.
  - **Search lanes**, **Events per second**, **Events across the time range** and **Event flow** (a Sankey of where
    every event went), drawn with ECharts in Capra's chart colours.
  - **Architecture**: the run's path through Cribl, drawn with React Flow and laid out by ELK.
  - Each picture has a text label with its figures for screen readers; reduced motion gives a still scene; the tab's code loads only when opened.
- Preview mode has a finished run to play back: **Firewall week to Lake** (28 chunks, 4 lanes, a retry and a failure).

## 1.3.111

- **Run archive: redo any test, even after its run was deleted.** Deleting a run now keeps a copy of it
  under **Archive** at the top of Runs: its settings, time range, chunks, counts, errors, Stream setup and
  activity (no events, no sign-ins). From there, **Run again** over the same range or a new one, **Restore to
  Runs**, **Download report**, **Save as template**, or **Export** the archive as a JSON file to keep a backup
  outside Cribl and **Import** it here or elsewhere. By default the newest 500 are kept for 90 days (Settings >
  Run archive, where it can be turned off). Runs a schedule or a continuous copy removes are not archived.
  Ask Chunker can list archived runs and run one again.
- **Stream cleanup defaults to quiet hours, and keeps rulesets.** Every cleanup commits and deploys the
  Worker Group, and a deploy restarts its Workers' processes. New installs now clean up by themselves
  between 22:00 and 06:00 UTC (Settings > Stream cleanup), so a group's leftovers go in one deploy when little
  runs. Collectors still go after 7 days unused. The app's Event Breaker rulesets are kept: one serves every
  run with the same settings, so the next run needs no extra deploy. Settings saved earlier keep their values;
  Reset on the Stream cleanup panel takes the new defaults.
- **Fix: Cribl's shipped files no longer hold a cleanup.** A Route or Destination cleanup waited forever when
  `default/cribl/pipelines/route.yml` or `default/cribl/outputs.yml` was uncommitted, as happens after a Cribl
  upgrade. Only the group's `local/cribl` files count now, as for Collectors and rulesets in 1.3.110.
- **Ask Chunker knows the 1.3.110 features.** When plan_run finds what earlier runs wrote into a dataset,
  Chunker offers that time range (and mentions its gaps and the query that leaves out retried attempts). For
  CloudTrail in Stream Replay it makes the app's own ruleset (`Records`, `eventTime`), whose records can be
  128 MB, instead of AWS Ruleset, which cuts them at 51,200 bytes.

## 1.3.110

- **New run knows what an earlier run copied into a dataset.**
  - When a run that writes to a Cribl Lake or Lakehouse dataset ends, the app keeps a small record: the run, and the
    time range it wrote in full (failed chunks left out). The record stays after the run is deleted.
  - Pick that dataset as the source of a new run (for example, Lake to Lakehouse) and the time range is set to what
    the dataset holds, with **Undo**. The notice names the run, says when chunks didn't finish and the gap they
    left, and offers **Leave out retried attempts** when retried attempts left extra events.
  - A copy of a run keeps its own time range; the notice then offers **Use this time range**.
  - Ask Chunker: `plan_run` returns the same record as `lineage`.
- **Stream Replay never cuts a CloudTrail record.**
  - The app's own JSON Array ruleset now allows 134,217,728 bytes per record, Stream's highest. No record can be
    bigger than its file, so none can be cut. A copy saved by an earlier version is saved again at Start.
  - Picking a ruleset whose JSON Array rule allows less now shows a warning with **Let the app make it**. Cribl's
    `AWS Ruleset` is one: its CloudTrail rule cuts records over 51,200 bytes, and Cribl's own rulesets can't be
    edited.
  - The sample check judges cut records against the picked rule's own limit.
- **Fix: Stream Replay no longer waits on Cribl's own files.** After a Cribl upgrade, a group can have uncommitted
  changes in Cribl's shipped `default/cribl/breakers.yml` or `jobs.yml`. The run treated them as someone else's
  changes to its files and stayed On hold. Only the group's `local/cribl/` files, where the Collector and ruleset are
  saved, count now.
- **Stream Replay waits for the Workers after its own deploy.** A deploy restarts the Workers' processes, and the
  first chunk of the live test, started 12 seconds after the deploy, lost tasks ("worker … has down processes").
  The first chunk now waits until every connected Worker is healthy and runs the new version: two checks 20 seconds
  apart, at least 30 seconds after the deploy. The run page says what it is waiting for. After 3 minutes it starts
  anyway, with a warning.
- **Checked live on demo:** a CloudTrail run of 3 one-hour chunks to `devnull`, end to end. The app made its ruleset
  (134,217,728 bytes per record, read back from Stream), saved the Collector, committed only those two files and
  deployed. The chunks sent 8,372, 10,179 and 6,889 records. Sampled records were whole, with none cut.

## 1.3.109

- **Code split into smaller files. Nothing you see changes.**
  - **New run** (2,795 lines): settings, history, data range and chunk-size estimate code now sits in its own files.
    The page's four steps were compared with 1.3.108 in preview and read the same.
  - **The Cribl API client**: one class per area (search jobs, Stream, Lake and datasets, Ask Chunker), still used
    as one.
  - **Chunker's tool list**: one file per kind of tool. The catalog Chunker sees is byte for byte the same as in 1.3.108.
  - **Shared types**: one file per area.

## 1.3.108

- **Running chunks show about how far they've got.** A running chunk's Duration reads, for example, *6s · about 60%*.
  The search job dialog opened from its row shows the same with a progress bar. Cribl Search reports no percentage for a
  running search (the counts it shows keep growing as it finds more files), so the estimate compares the time so far
  with how long this run's finished chunks of the same length took. It appears once 3 chunks have finished, stays
  below 100% until the chunk ends, and says *longer than usual* past the usual time.
- **Fix: no more browser console warning on the run page.** *Make room for other searches?* no longer pops up over
  the run that asks (the run page already asks inline), and elsewhere it opens once the page has settled. Opening it
  while the page was still loading caused React Aria's *"<Pressable> child must be focusable"* warning.
- **Fixes found in a code review:**
  - Leaving New run stops its chunk-size estimate, so sample searches no longer keep starting in Cribl.
  - Moving from one run's page to another no longer carries over the first run's state (a wrong "completed" toast, or
    Force stop offered for the wrong run). A slow answer for one run can't overwrite another's.
  - Ask Chunker's **New conversation** during a reply no longer brings the old conversation back.
  - The Runs page reads schedules only when runs change, not on every refresh.
  - The browser engine keeps running where the page blocks its background timer.
  - A slow preferences read no longer undoes a mode you just chose.
  - The server-side engine treats a refused run list as a busy tick instead of an error.
- **Tidier code.** The run page's Chunks and Activity tabs have their own files. One shared helper replaces many copies
  of the same error and plural text, and byte sizes read the same everywhere ("512 B"). Unused code is removed.
- **Docs, Help and the Tour** cover Controls, the chunk filters, live counts and percentages, Re-run failed and
  skipped, heavy chunks being split, and the event size check.

## 1.3.107

- **Clearer directions for Cribl's built-in datatypes.** Built-in datatypes and rulesets can't be edited. The event size
  check, the docs and Chunker now say so: to raise the limit in Cribl Search, clone one or create a new one, set Max
  Event Bytes on it, and point the dataset at it. **Raise the limit** already does this for a built-in datatype: it
  makes a `chunker_<id>_large` copy and leaves the original unchanged.

## 1.3.106

- **Events longer than the datatype allows are flagged even when they came back whole.** 1.3.104 called these fine,
  because test datasets on 64 KB datatypes returned whole multi-MB CloudTrail files. Real CloudTrail runs still failed
  until the datatype's Max Event Bytes was raised, and then ran with no errors. New run now warns and offers
  **Raise the limit** whenever the longest event is over the limit.
- The docs and Chunker now say the same: when very large events, JSON above all, look cut or chunks fail, check the
  dataset's datatype first, and raise it in the app or in Cribl Search (Data > Datatypes).

## 1.3.105

- **Running chunks count up with tee off too.** An export, Lake cache or Direct to Stream run with tee off keeps no
  events in its search job, so its Events cell stayed empty until the chunk ended. It now reads the job's metrics,
  which grow while the job runs, and shows *about N so far*. Seen live on a Lake export of CloudTrail: 0, 271, then
  408, the number the export reported writing.
- The number is what Cribl's search workers have passed on. For a plain `dataset=… | export` it ends at what was
  written. A query with `limit`, `summarize` or `dedup` before the export can read higher, so it says *about*. The
  final count replaces it when the chunk ends.

## 1.3.104

- **Raise the limit tested against real Cribl.** It raised a custom datatype in place, copied one of Cribl's datatypes
  (the original unchanged), and pointed a dataset at the copy, keeping its bucket and paths. A throwaway datatype and
  dataset were used and deleted afterwards.
- **What that test found.** An S3 dataset on a 64 KB datatype still returned whole 4 MB CloudTrail files, with no
  pieces, so Cribl doesn't always apply the limit. The check flags only real pieces (exactly the limit long, or marked
  `__isBroken`), so it stays quiet then.
- **Fix: a test event cut at 2 MB is no longer read as its real size.** Search results hold at most 2 MB of an event.
  A test event of exactly that size now reads as *at least 2 MB*, and **Check every event in the test window**
  measures the whole.

## 1.3.103

- **New run checks events against the dataset's event size limit.** Cribl Search cuts an event longer than its
  datatype's *Max Event Bytes* (65,536 by default for v2 datatypes) into pieces, so a copy would hold broken events. Seen
  live: a third of the CloudTrail files in two days were over 64 KB, the largest 7.5 MB. Under Test query's events, New
  run now says when the sample has such pieces, or events near the limit.
  - **Raise the limit** sets the limit on your own datatype. For one of Cribl's, which can't be changed, it makes a copy
    (`chunker_<id>_large`) and points the dataset at it. It acts only after you confirm, and says exactly what changes.
  - **Check every event in the test window** checks the whole window, not just the sample.
  - Events longer than the limit with no pieces are whole (a Lake dataset is read that way), and nothing is flagged.
- **A running run's chunk table opens on Running and Waiting**, the chunks that show what is happening. A finished run
  opens on all chunks. Press any pill to choose your own; **Hide chunks** goes back to the default.

## 1.3.102

- **Combine the chunk filters on a run.** The pills over a run's chunk table (Running, Waiting, Failed, Done, Retried
  and the others) can now be on together. Turn on **Running** and **Waiting**, for example, to see the chunks in either.
  Press a pill again to take it off, or **All chunks** to clear them. A pill stays visible while it is on, even when
  its count drops to 0.
- **Running chunks show their events so far.** While the run page is open, a running chunk's **Events** cell reads
  **1,050 so far** and keeps climbing, instead of staying empty until the chunk ends. Cribl only reports what a search
  wrote once it finishes, but a search that keeps its events (Search only, or tee on for an export, Lake cache or
  Direct to Stream) holds them as results while it runs, and the page reads that count every few seconds. The page reads
  it, not the server-side engine, so it doesn't use the engine's calls.

## 1.3.101

- **Resume starts the next chunk straight away.** Before, a run that waits for each chunk still waited out its pause
  after the last chunk (seen live: 120 seconds), plus any launch gap or retry wait, so Resume looked like it did nothing.
- **One button re-runs everything that didn't finish.** At the top of a running or paused run, **Re-run failed and
  skipped (N)** now covers skipped and stopped chunks as well as failed ones. Chunks that ran a Search worker out of
  memory before 1.3.100 are found from the run log and run as two halves too.
- **Fix: the job dialog no longer shows a job as running when Cribl Search didn't answer.** When Cribl Search fails to
  answer (seen live: *The Config Helper service is not available … (HTTP 503)*, *socket hang up*), the dialog now says
  *Couldn't reach Cribl Search*, shows **last seen running** with the time it was read, and keeps asking. Only a 404
  says the job is gone.

## 1.3.100

- **Chunks too heavy for Cribl Search are split into smaller windows on their own.** When a chunk's search runs a Cribl
  Search worker out of memory (*Last few GCs … Mark-Compact …* in its error), the app splits it in half by time at
  once, because the same window fails the same way again. Seen live: 12-hour chunks of whole CloudTrail files. If the
  halves run out of memory too, they are split again, down to the smallest chunk size. Timeouts and dropped searches
  still split after two, and that now works for every delivery, not only exports.
- **Retry, Retry failed and Re-run failed split heavy chunks too.** A chunk that failed for being too heavy runs again
  as two halves instead of the same window, and the confirmation says so. A chunk that finished re-runs at its own size.

## 1.3.99

- **Fix: chunks failed with "Forbidden (HTTP 403)" while Cribl Search was under strain.** Cribl sometimes refuses to
  start a search with a bare *Forbidden* right after another search ran out of memory, or while it is throttling new
  searches. Seen live: 14 chunks of one export were refused between accepted searches on the same dataset. The app
  counted each one as a missing permission and failed the chunk. Now, once Cribl has accepted a run's searches, a 403 is
  handled like throttling: the chunk waits and tries again, and the log says why. Only six refusals in a row fail a
  chunk, with a message saying it never started. A dataset-permission refusal at that point no longer fails every chunk
  left in the run. A 403 on a run's first search still fails at once.
- **Re-run failed chunks while a run goes.** **Re-run failed (N)** at the top of a running or paused run's page re-runs
  them. Before, it took the Validation tab, one chunk at a time, or waiting for the run to end. Chunks Cribl never
  started wrote nothing, and the confirmation says re-running them adds no duplicates.

## 1.3.98

- **Run controls panel.** **Controls** at the top of a running or paused run opens a panel beside the page (the page stays
  usable). It has Pause/Resume, Stop run, Parallel searches at a time (− / + and Apply) and Change pacing…. It also has
  **Why this speed**, one sentence naming what holds the run back right now. **Room in Cribl Search** shows what Cribl
  allows, what runs and what is free. **Other searches** lists them by kind: this run, other Chunker runs, ad hoc,
  scheduled (by name), dashboards, notebooks, agentic, API and MCP clients, and other apps, with running and queued
  counts and who ran them. It is read from Search history every 30 seconds while open, and the panel remembers that you
  left it open.
- **Auto or Manual, per run.** Auto: the app tunes parallel searches to throughput, up to your number, and makes room for
  other searches as Settings says. Manual: your numbers stand, and the app only suggests. Throttling, dropped searches,
  Cribl Search's cap and Stream backing up slow a run in both modes. New runs take Settings > Search sharing > **Run
  control for new runs** (Auto by default). Older runs show Auto or Manual from their tuning setting and behave as before.
  Ask Chunker can switch it (`resize_run` `control`), and `get_run` now says the mode and why the run goes at its speed.
- **Fix: Search sharing counted the app's own runs as outside searches.** Cribl's short Search history listing names the
  app only under `appOwner`, not `appId`, so every other Chunker run looked like someone else's search. Checked live:
  all 91 app searches in a 100-search page of demo's history are now recognised.

## 1.3.97

- **Run summary.** Under a run's status, its page shows **Source → Time range → Destination** in full: the datasets (or
  the tool, Collector or bucket) and the query when it does more than name them; the exact range with its time zone
  (Local or UTC), how long it is and the chunks it was split into; and every destination with its kind (Cribl Lake,
  Lakehouse, Stream, Search history) and how the events get there. Names are no longer cut short as they are in the diagram.
- **Docs: adjust a run while it goes.** The README, Help, the Welcome page and Chunker's guide now say in one place what
  can be changed on a running or paused run (Pause and Resume, Parallel searches, Pacing, Stop run) and that nothing is
  searched twice or skipped when you do.

## 1.3.96

- **Stop finding the first event.** While New run finds where the data starts (for All time, or a goal that starts there),
  **Stop** beside it ends the find, and so does picking any other range, a quick range or your own dates. Its search is
  cancelled in Cribl Search, and the range you picked stays: before, the find kept going, and when it ended All time
  replaced your range. **Stop** replaces **Keep my time range**. Pick All time again to look again. Checked live: the
  search on a Cribl Lake dataset was cancelled about a second after Stop.

## 1.3.95

- **Fix: Cribl Lake Collectors returned no events.** Lake stores Cribl's own NDJSON. A Lake Collector that names no Event
  Breaker ruleset (the app's own `chunker_lake_<dataset>`, or one saved that way in Stream) broke it with Stream's default
  rule: each event kept the whole Lake record and got the time it was read, so the run's time range dropped every one. That
  affected Check a sample and Stream Replay runs alike. Those runs now use Cribl's built-in `Cribl` ruleset, which reads each
  event's `_raw` and `_time`. Only the run changes; the saved Collector isn't edited, committed or deployed. Checked live: the
  Windows Lake Collector's sample went from 0 of 14,400 events to 200 events from April in about 6 seconds.
- **It says when the window dropped every event.** The sample check and its Debug log now show the events read and how many
  the time range dropped, and an empty sample says "Events read, but all outside the window" with what to pick.

## 1.3.94

- **Check a sample works.** Stream starts a Preview job paused, and the app never resumed it, so every sample read nothing
  and said "No events came back". The app now starts the capture, resumes the job (as Stream's own Run > Preview does), and
  stops as soon as the job has ended. Checked live: a Collector's events came back in about 4 seconds.
- **It says why a sample is empty.** From the Preview job's own report: a job that failed shows Stream's error and what to
  change. For example, an AWS role the Workers can't assume, which Cribl Search can read because it signs in as a different
  principal. It also says when there were no files in the window, or when files were read but no events reached the capture yet.
- **Sample window.** Check a sample reads the first chunk (as before), the last 24 hours, 7 or 30 days, or all time.
- **Debug log.** A Debug log under the result lists each call the check made and what Stream answered: the job body, the
  job id, the capture request, the resume, the job's state, files, bytes and events, its errors, and the cancel. Secrets and
  External IDs are hidden. **Copy** puts it on the clipboard.
- **Keep arrays whole.** For data with records in an array (CloudTrail's `Records`), choose **One event per record** (split
  at ingest) or **Keep each file whole** (Cribl's default breaking). Kept whole, no ruleset is suggested, and the sample and
  the panel give the Cribl Search query that unrolls it with `mv-expand`. That way you can compare the two in Lake
  (partitioning) and in Lakehouse (indexed fields). Stream's default rule cuts events at 51,200 bytes, and the sample check
  says when a file was cut.
- **Fix: cut events.** The sample check counted events marked `__isBroken` as cut, but Stream marks every fully broken
  event that way. It now counts only events Stream truncated (`__truncatedBytes`, or `_raw` filling the 51,200-byte limit).

## 1.3.93

- **Stream map.** A new page (menu **Stream map**) draws, per Worker Group, where the app's Collectors, Event Breaker
  rulesets, Routes, Output Routers and Cribl Lake Destinations sit: Sources and Collectors, Event Breakers, Routes (top to
  bottom), Pipelines and Destinations, with lines for what feeds what. The app's objects are in colour with a badge (in use,
  due for cleanup, left over, kept, uncommitted, edited in Stream, on hold); everyone else's are greyed and read-only.
  Select one for its file, what uses it, when and by which run it was last used, its config, and Remove or Keep.
- **Inventory.** Every app object in every Worker Group in one table, with filters (due, left over, in use, edited in
  Stream), Remove selected and Export CSV. It replaces Cleanup's Stream items tab.
- **Cleanup without a full commit and deploy.** Removing opens a review of exactly which objects and files. The app then
  commits only those files (`jobs.yml`, `breakers.yml`, `pipelines/route.yml`, `outputs.yml`) and deploys that one commit;
  anything else uncommitted stays as it was. When someone else's change is in one of those files, or the group has commits
  not deployed yet, that group waits on hold and nothing is written.
- **Cleanup rules.** Settings > Stream cleanup: per type, remove after 7 days unused (the default for Collectors and
  rulesets), remove once no run uses it, or keep (the default for Routes and Destinations, which runs already remove).
  Rules act when you press **Clean up what is due** (the default), automatically every 10 minutes, or automatically in
  quiet hours (UTC). Nothing in use, kept, or changed in Stream since the app saved it is removed by a rule.
- **Put back.** A removed Collector, ruleset or Destination can be put back for 7 days (Stream map > Removed), committed
  and deployed the same way. Every cleanup is in the history there.

## 1.3.92

- **The app can make the ruleset.** In Event breaking, **Make a JSON Array ruleset** (or **Make chunker_json_array_records_eventtime**
  in the CloudTrail suggestion, when the group has no ruleset for it or the files' path lacks `CloudTrail`) has the app make
  one of its own. Each item of the array you name becomes one event, its time taken from the field you name, for every file
  the Collector reads. The sample check says how many events it would make.
- **Only the app's changes are committed and deployed.** At Start the app saves its Collector and ruleset, then commits only
  their files (`jobs.yml`, `breakers.yml`) and deploys. Anything else uncommitted in the Worker Group, such as a colleague's
  Pipeline or a lookup, is left exactly as it was, and the log names what was left.
- **On hold instead of failing.** Cribl commits whole files and deploys whole versions. So when someone else has uncommitted
  changes in one of those two files, or commits not deployed yet, the run writes nothing and waits on hold. The run page,
  Runs and Needs attention say why. It checks again every 30 seconds and carries on by itself once those are committed or
  deployed in Stream.
- **Other rulesets, another Collector.** Picking other rulesets saves another Collector (its id ends `_b<hash>`), so a
  Collector a run already uses is never changed under it.

## 1.3.91

- **Event breaking for Stream Replay.** Under the source, **Event breaking** sets how the Collector cuts each file into
  events. For an S3 bucket or a Cribl Search dataset, pick one or more of the Worker Group's **Event Breaker rulesets**
  (each shows its rules). For a saved Collector, it shows the rulesets that Collector uses. Without one, Stream cuts on
  new lines and splits anything over 51,200 bytes.
- **CloudTrail and other AWS logs.** When the path, the dataset name or a Search Datatype says AWS CloudTrail (each file
  one JSON object whose `Records` array holds the events), it suggests **AWS Ruleset**, with a one-click **Use**. It warns
  when the group has no ruleset for it, and notes that Cribl's CloudTrail rule applies only to files whose path contains
  `CloudTrail`. VPC Flow, ALB, ELB, CloudFront and CSV paths get suggestions too.
- **Check a sample** runs the Collector in Preview over the first chunk, the way Stream's Run > Preview does: nothing is
  sent, and the app captures up to 200 events for 20 seconds, then stops the job. It reports how many events came back,
  any marked `__isBroken` (cut at the size limit), and any event that still holds a whole array of records.
- The app never creates or changes a ruleset. For a custom one, add it in Stream under Processing > Knowledge > Event
  Breaker Rules, then pick it. Ask Chunker's Stream Replay spec takes `breakerRulesets` for an S3 source.

## 1.3.90

- **Search sharing.** A big run no longer crowds out everyone else's searches. While a run has chunks to start, the
  engine reads Search history every 2 minutes. When people's searches, dashboards or scheduled searches run, the run
  starts half as many at once; when one waits in Cribl's queue, it starts nothing new until that search starts. It goes
  back to full speed after 5 quiet minutes. Running chunks always finish, so nothing is lost or searched twice, and it is
  not Pause: the run stays running.
- **Settings > Search sharing:** Off, Advise, **Ask first** (the default: anyone with the app open sees **Make room for
  other searches?** with a 30-second countdown, and it applies unless someone chooses **Not now**, which keeps the run's
  speed for an hour) or Automatic; when to slow down, how long to wait before going back, and fair share between the
  app's runs (each starts an equal part of what Cribl allows the app).
- **On the run page,** a banner says why and offers **Apply now**, **Not now** and **Keep full speed**; Runs shows **Slowed**
  or **Paused for other searches**. New run's **Don't slow down for other searches** opts an urgent run out. Ask Chunker's
  `get_run` explains it (`searchSharing`). In preview, **Colleague's search** in the banner pretends someone is searching.

## 1.3.89

- **Runs groups a copy's or a schedule's runs.** A Continuous Copy's runs, and a repeating schedule's once it has started
  two, are one row on Runs, like Cribl Search's history of a scheduled search, with more to go on: the name and query, runs
  by status, a strip of the newest 24 results, the range covered (for a copy, copied up to and windows waiting), events
  across all its runs, and **Pause** or **Resume**. Open it for **Back to all runs**, its counts (Failed, Stopped, Running,
  Completed, Total), the next check and its own runs, filtered and deleted like any others. **Show copy runs** is gone.
- **Copies is now Continuous Copy** in the menu, the page, Help and Ask Chunker (the address stays `/copies`).
- **Every main page starts with an intro:** what it is for, what the job is like without Chunker, and what Chunker does
  about it. **Hide** folds it to one line, remembered for you.

## 1.3.88

- **Keep a copy.** A new goal in New run keeps a Lake or Lakehouse dataset copied from another as new data arrives, one
  window at a time (every hour by default; 5 minutes to a day), each once it ended 10 minutes ago. **Start copy…** chooses
  where it starts: the first event, a date, or now. The past is copied first in one run. The copied-up-to mark moves only
  past windows copied in full, so a failed or stopped window is copied again and nothing is skipped; after a pause or an
  outage each run catches up 4 windows, and System Messages say when a copy falls more than 3 windows behind.
- **Copies page.** Each copy's window, status, copied-up-to mark, windows waiting and full window history, with Pause,
  Resume, Skip a window, Edit and Delete (the copied data always stays). Copy runs are folded away on Runs unless one
  failed (**Show copy runs**), and a copy keeps its newest 48 runs. Copies aren't listed on Schedules.
- **Ask Chunker** can create a copy (`create_copy`), list copies with their mark, and pause or resume them.

## 1.3.87

- **New run says when it is finding the first event**, under the time range, without opening the picker: how (listing a
  Lake dataset's objects and reading the hour in each path, a bucket's oldest object, or a Lakehouse dataset's own
  statistics; no events are read), for how long, and that **Migrate to Lakehouse** and **Re-partition by hour** start at
  All time as soon as it is found (**Keep my time range** stops that). Then it says where the data starts. Datasets that
  can't say without a search offer **Find it with a search**. Before a dataset is picked, those goals say they will start
  at its first event. The picker's All time entry no longer wraps.

## 1.3.86

- **Reset to defaults in Settings.** Each panel has **Reset to defaults** (press **Save** to keep it; Easy or Expert mode
  resets at once, for you only).
- **Reset everything to factory defaults** clears every customization after you confirm: every setting for everyone using
  the app, including the engine and runs-kept settings the page doesn't show, and your own mode, minimized panels, diagram
  sizes and Welcome at start. Runs, schedules, templates, datasets and connections are kept, and runs already started keep
  their own settings.

## 1.3.85

- **Fixed: the server-side engine answered HTTP 500 (1.3.82 to 1.3.84).** The compression library added in 1.3.82 pulled
  in Node's `module` package, which Cribl's backend doesn't have, so every engine call failed ("cannot resolve module:
  module") and New run said **The server-side engine is not available**. The backend now uses the library's plain
  JavaScript build, and the package check refuses any backend that needs Node built-ins. Install 1.3.85; runs pick up
  where they were (nothing ran while the engine was down).

## 1.3.84

- **Migrate from another tool is marked Under development.** The tile says so, and the tool list opens with an
  **Under development** warning and **Send feedback** (an email to david@cribl.io). Picking the tile again closes the tool list.

## 1.3.83

- **All time.** The time range's Quick selections start with **All time** for Cribl Lake, Lakehouse and bucket datasets
  (S3, Azure Blob, GCS, Amazon Security Lake). It runs from the hour of the data's first event to now, found without
  reading the data: a Lakehouse dataset's own statistics, the hours in a Lake dataset's object paths, or a bucket's oldest
  object less a day. Splunk, other tools and Generic HTTP API datasets don't offer it.
- **A range that starts long before the data is trimmed to the first event**, with **Undo**, so a run no longer searches
  years of empty windows. **Migrate to Lakehouse** and **Re-partition by hour** start at All time.
- **The engine stops searching empty history.** A run New run started knows where the data starts and marks chunks
  before it done with no data, without a search. A newest-first run whose 3 oldest finished chunks found nothing runs one
  `| limit 1` search over everything older; if there is nothing, the remaining older chunks are marked done with no data
  ("Not searched: no data before …"). Chunks with data are never skipped on a guess.
- **Ask Chunker** takes `earliest: "all"` the same way, and says where the data starts.

## 1.3.82

- **Fixed: runs with many chunks stopped saving.** Cribl keeps each app-store value under 100 KB, and a run of about 700
  chunks and more outgrew it: every save failed with HTTP 413, the engine stopped driving the run, and Stop couldn't take
  effect. Large runs are now stored gzipped (split over a few keys when still too big), and older runs read as before.
  A run that stopped this way has **Drive it again** on its page; nothing started while it couldn't be saved, and a Stop
  you asked for applies then. The Runs list's trash also works for a run whose engine hasn't saved it for 10 minutes.
- **Stop or skip one chunk.** While a run goes, the Chunks table has **Skip** beside each waiting chunk and **Stop** beside
  each running one, and **Stop or skip shown** for every unfinished chunk the filter shows. The rest of the run carries on;
  **Retry unfinished** runs them later.
- **Ask Billy is now Ask Chunker**, in the menu, the side chat and New run, and in Help and the README.
- **Chunk waves beside every page title**, like on Schedules.
- **The Tour shows Chunk on every step**, in the pose that fits it, and covers more of the app: Pause and Stop and where a
  run picks up (the stopwatch and the sleeping Chunk), Resume and Retry on the Runs list, the 20-row chunk window, datasets
  in use, the copy button on Delete, Ask Chunker, and a **Meet Chunk** step that shows every pose and what it means.
- **Help explains each icon**: a new **Chunk's poses** section (waving, munching, stopwatch, asleep, arms up, sheepish) and
  the other icons (time range, copy, ?, pop-out, filter pills, In use).

## 1.3.81

- **Chunk tables scroll in a window of about 20 rows.** The Chunks tab, Validation's chunk table, **Jobs and logs > Search
  jobs** and the searches list in **Export results** scroll inside a window with the header kept in view, like search
  results, instead of making the page endlessly long.
- **Resume and Retry on the Runs list.** A paused run has **Resume** and a stopped run **Retry** in the Actions column, so you
  don't have to open the run. Retry asks first when chunks Stop cut off could deliver twice.
- **Runs page: the Start goals and Migrate from another tool are on one line**, which scrolls sideways in a narrow window.
- **Delete the old Search Splitter datasets.** The Generic HTTP API datasets the app made under its old name
  (`search_splitter_splunk_job` and the like) have **Delete dataset**; it removes only their definition in Cribl Search.

## 1.3.80

- **Test query reads 20 events by default and shows 5.** **Events to read** starts at 20 (10 to 10,000; it was 1,000),
  and the first 5 events show, with **Show all** for the rest.
- **Search the destination.** A search job that exported to a Lake or Lakehouse dataset has **Search the destination
  (dataset)** in the job viewer, beside **Search these results**. It opens the search box with `dataset="…"` and runs
  it over the job's time range, so it finds what the job wrote.
- **Export pacing pauses 10 seconds after each chunk by default** (it was 60). If you saved Settings before, the number
  saved there still applies: change it in **Settings > Export pacing**.
- **Pause picks up exactly where it stopped, and shows it.** Pause lets running searches finish, so Resume always starts the
  next waiting chunk. The Paused notice names that chunk and the finished chunks it keeps, Activity logs where Resume picked
  up, and Validation's coverage check says the run was paused and resumed with nothing searched twice or skipped. Chunk falls
  asleep in the notice, the status line and the chunk's Status cell (**Paused here**) until you resume.
- **Stop, then Retry, no longer duplicates without asking.** A tagged export that Stop cut off part-way picks up exactly on
  Retry (it counts what the stopped search wrote and writes only the rest), like a failure does. For Direct to Stream,
  untagged exports and Stream Replay, Retry asks whether to run the stopped chunks again from the start (may deliver some
  events twice) or leave them stopped and re-run them from Validation later. Billy's `retry_run` takes `skipStopped`.
- **Chunk's stopwatch.** While a run that waits for each chunk is in its pause, the next chunk's Status cell shows Chunk holding
  a stopwatch counting down to its start (**Starts in 0:07**), also beside the status line and on the folded chunk table.
- **A dataset a run is sending to can't be deleted.** The Datasets list marks it **In use**, its page says **This dataset is in
  use** with a link to the run, and Delete dataset stays off until the run is stopped or finishes. Every dataset a run writes
  to counts (export, Lake cache, each destination), and paused runs too.
- **Copy button on Delete dataset.** It copies the dataset name so you can paste it into the confirm box.
- **Dataset lists leave out `cribl_internal_logs` and `cribl_lookups`.**
- **Welcome: Show at startup.** After **Don't show again**, the same spot at the top of Welcome shows **Show at startup**.

## 1.3.79

- **Export to a Lake dataset works with a name that starts with a digit.** A dataset such as `1218A_2026121810` made
  every chunk fail with "Cribl Search could not read the query: extraneous input '1218'". The app now quotes such names
  (and names with a hyphen) in the query, which Cribl reads as the name itself.
- **A reusable Route is removed when the run ends, by default.** **Remove everything the run added** is now the
  recommended choice; choose **Keep it for later runs** when later runs go to the same Destinations (a schedule, say).
  A Lake dataset the run creates is a new Destination, so a run to a new dataset gets a new Route anyway. Runs,
  templates and schedules saved earlier keep the Route as they did. Ask Billy follows the same default.
- **Back to Easy mode** at the end of Expert's chunk panel, where Easy mode has **Change the chunks (Expert mode)**.
- **Chunk size options shows your own size.** A size you set yourself (say 7 minutes) gets its own row, marked
  **(selected)**, with its searches, events per chunk, times and outcome.
- **The run page's chunk table folds on every run.** A run that ended with failed chunks opens with the table shown;
  **Hide chunks** folds it to its counts, with **Show failed**.
- **Smaller cards on the Runs page.** The number cards (Running now, Events moved, Runs and the rest) use a smaller
  title, number and padding, so they take about two thirds of the height they did.

## 1.3.78

- **Chunkalicious: no more drift streaks.** The faint horizontal lines that blew across the background are gone. The
  drift still curves each toss, and the **DRIFT** box in the header and the dotted aim line still show it.
- **Chunkalicious: the Cribl logo glows in the corner** where a small blue pond used to be.
- **Chunkalicious looks cleaner.** The arcade-monitor scanlines that ran across the whole game screen are gone, so the
  Goat, Chunk, the datasets and the pipelines draw as clean shapes. The faint horizontal lines on the floor and the two
  stripes on Chunk's body are gone too.

## 1.3.77

- **The Welcome page's Easter egg is now Chunkalicious.** Click the big Chunk to play. The Cribl Goat tosses Cribl Search
  datasets (Lake, Lakehouse, S3 bucket, Azure Blob, Generic HTTP API, cribl_metrics and dataset views) up to Chunk, who
  catches them with an open mouth, chews, and makes a face when a toss bonks off. Three in a row brings golden datasets
  worth 150 points, and every 2,000 points Chunk does a happy dance for a 200-point bonus. The Goat and the dataset
  icons come from the app's design system; the game no longer refers to any film or candy brand.

## 1.3.76

- **Cleanup comes first for Stream Replay and Send to Stream.** Every commit and deploy covers only the app's own files.
  Send to Stream's **Commit and deploy** now refuses when it can't read the group's uncommitted changes, and when a file
  changed since you reviewed it (nothing is committed; review again). Stream Replay commits only the Collector's
  `jobs.yml`, and a commit or deploy that was cut off is finished on the next pass instead of stopping at "Nothing
  changed". Each Route, Destination and turned-on Source is recorded before it is written, so a run stopped mid-setup
  still cleans everything up. A reusable Route is removed only when no other run uses it, and kept when that can't be
  checked.
- **No deleting runs with Stream left-overs by accident.** Delete on a run whose Stream items aren't cleaned up, or whose
  cleanup isn't committed and deployed, says so and asks again; bulk delete on Runs skips those runs.
- **Goals in a new order.** Search a long range, Collect, check, then deliver, Summarize a long range, Stream Replay, Send
  to Stream, Export to a Lake Dataset, Migrate to Lakehouse, Re-partition by hour, then Migrate from another tool.
- **Test query: choose how many events.** **Events to read** (100 to 10,000, default 1,000) replaces the fixed first
  1,000 events.
- **Easy and Expert on step 2.** Processing has its own Easy/Expert switch at the top, as well as the one in the header.
- **Events per search defaults to 50,000** and can go up to the results limit of the app's Usage Group.
- **Parallel searches start at 2.** With throughput tuning on, a run set to 2 or 3 searches at a time started with one,
  and a short run finished before the first measurement could add the second. Tuning now starts at least 2.
- **The run page's ⋯ menu fits its labels.** It was cut to about 170 px, so items read "Downl…(Markdown)" and
  "Logs: search…alerts"; it is now wide enough for every item.
- **Psst: click Chunk on the Welcome page.**

## 1.3.75

- **No Cribl Edge datasets in the app.** The Datasets page, its kind filters, New run's dataset pickers, dataset
  details and Ask Billy no longer show Cribl Edge datasets (type `cribl_edge`: an Edge fleet's own logs, metrics and
  state, such as `cribl_edge_logs` and `cribl_edge_metrics`). They stay in Cribl Search.
- **Exports run one chunk at a time by default, always.** Before, Run again of an older export, and exports Billy or the
  API started without saying, ran several chunks at once and timed out. Now every export waits for each chunk (with the
  60-second pause) unless the run turns it off, and turning it off is saved with the run.
- **Retry works on its own.** A failed tagged export with no Event ID field now finds one in the events the failed
  attempt wrote (`eventID`, `uuid`, `id`…) and writes only the rest; when none is there, it writes the chunk again and
  Validation reports the duplicates. A timeout now also slows the run to one search at a time, and a chunk that times
  out or is dropped twice is split in half by time before its next attempt.
- **Chunks stay in order.** The chunk table lists chunks in the run's order, top to bottom; running chunks no longer
  move to the top (use **Show running** to see just those).
- **Chunk in every diagram.** Help's diagrams (how a chunk recovers, export and send, Stream Replay and Send to Stream)
  draw each chunk, and the app, as Chunk.
- **No console warnings.** Checked every page in light and dark with the browser's developer tools, in the dev server
  and the built app: no warnings or errors.
- **Faster first load.** Pages load on first visit and the libraries are files of their own, so the first file is
  380 kB instead of 2.7 MB, and the build no longer warns about its size.

## 1.3.74

- **Chunk is the app icon.** The app ships Chunk's Done pose as its logo (`logo.png`), so Cribl's top bar and Apps menu
  show it instead of the generated tile. This needs `@cribl/apps` 1.4.0, which the app now builds with.
- **Never more searches than Cribl Search allows.** Whatever a run is set to, the engine now starts at most as many
  searches at once as Cribl Search allows the app (Usage Groups and dynamic concurrency, read the way New run reads
  them).
  - New run records the limit it read, so even a run's first searches keep to it.
  - A run started by a schedule or Billy reads the limit before its first search.
  - The engine reads it again every 30 minutes, or every 5 while Cribl queues the run's searches.
  - The run log says when the limit holds a run below its own number.
  - Settings shows the current limit under **Parallel searches at a time (maximum)**.

  Before, only New run and the Parallel searches dialog checked it, and only against the most Cribl can grow to.
- **Gentler defaults.** New runs start with 1 parallel search, at most 3 (Settings can raise it to 1,000), and 3
  automatic retries per chunk. The cancel time (60 minutes), row limit (50,000), time zone (Local) and Worker Group
  (`default`) are unchanged.
- **Easy stays the default.** Settings holds the mode every New run starts in: Easy unless you change it there. The
  Easy/Expert switch at the top of New run now changes that run only. Before, choosing Expert there once made every
  later New run open in Expert.

## 1.3.73

- **A failed export chunk writes only what's missing.** New run has a new field, **Event ID field (to resume a failed
  chunk)**: a field unique per event. Test query suggests one, such as CloudTrail's `eventID`. When a tagged export
  fails part-way, Chunker:
  - counts what the failed attempt wrote, waiting until two counts 30 seconds apart agree;
  - then has the next attempt skip those events with `join kind=leftanti` on that field.

  Nothing is written twice, and nothing is searched again without need. Related behaviour:
  - Cribl's join reads at most 50,000 events from its right side, so a chunk whose failed attempt wrote more than
    40,000 is split into parts by `hash(<field>, n)` (*part 2 of 4*), each skipping its own share.
  - A failed attempt that wrote nothing is retried plainly.
  - Validation counts the parts of a chunk together.
  - Without the field, the old rules apply: with tags, Validation reports the duplicates and gives a query that
    excludes them; without tags, the chunk waits for you.
- **Export pacing.** By default, exports run one chunk at a time, and each starts only after the last search has
  finished plus a 60-second pause. Recommended chunks for exports also hold at most 500,000 events.
  - **Where to set it:** Settings has a new **Export pacing** panel for the defaults. New run (Expert, How it runs)
    sets it per run.
  - **Why:** Cribl Search dropped heavy exports that ran side by side, with *Error running search: Unable to connect
    to host*. A live 10-hour export of a CloudTrail view failed; 1-hour chunks ran in 9 seconds.
  - **When Cribl drops a search:** the run now drops to one search at a time on its own.
- **Pacing on the run page, while it runs.** **Change chunk size** is now **Pacing**, and it works while the run is
  running as well as when it's paused. It changes:
  - the size of the chunks that haven't started;
  - parallel searches;
  - waiting for each chunk;
  - the pause.

  When chunks fail or retry, the run page offers **Adjust remaining chunks**, which opens Pacing with smaller chunks
  and a longer pause filled in. Billy's `resize_run` does the same.

## 1.3.72

- **Running chunks at the top.** The run page's chunk table lists the chunks that are running (or starting) first,
  then the rest in the run's order, newest to oldest or oldest to newest. Before, a newest-first run that was working
  through its oldest windows showed them at the bottom.
- **Chunk around the app.** Chunk, the mascot, now also:
  - stands beside each chunk's status in the chunk table, in that chunk's pose;
  - replaces the status dot on each row of the diagram's *Run the searches* box, when the diagram is at least 800 px
    wide (narrower diagrams keep the dot);
  - shows in a card when you point at (or tab to) a segment of the run's timeline, with its state and window;
  - waves on the empty Runs list (*No runs yet — start one*, with **New run**), Schedules and Search jobs;
  - cheers in Run status when every chunk is done and the totals match, and looks sheepish when chunks failed, beside
    **Retry unfinished** (and in the failures alert, beside **Retry failed now**);
  - greets you on Welcome, at the top of Help and on the Tour's first step;
  - is Billy's avatar in the *Ask Billy* drawer, munching while Billy works.

## 1.3.71

- **Chunk, the mascot, in the diagrams.** The **Plan the chunks** box of every flow diagram (the run page's
  *How the data is moving*, New run's preview, Welcome and Help) no longer draws a grid of little squares. It shows
  Chunk once per state with the count: waving while chunks wait, munching a data chunk while they run, arms up with
  sparkles when they're done, and a sheepish look with a sweat drop when they fail. Before anything runs, a short queue
  of waving Chunks. Each pose is animated, has a transparent background and an outline that suits light and dark
  mode, and stays still when your system asks for reduced motion.
- **New app icon.** The browser tab and bookmark icon is Chunk's Done pose, with a light outline in dark browser
  themes.

## 1.3.70

- **No whole-range count on buckets.** When the six sampled windows of a long range come back mostly empty, the app
  used to count the whole range. On a Dataset view with `mv-expand` over S3, two years took 8,000 CPU seconds and still
  failed. On S3, Azure Blob, Google Cloud Storage and Amazon Security Lake datasets (and views over them) it now uses
  the object listing it already runs: no objects in the range means no events, with nothing counted; otherwise six new
  samples are taken only where the objects are. Live on CloudTrail_Expanded over 2024-12-17 to 2026-12-17: six samples
  in 46 seconds, all with events. Billy's plan_run sizes the same way. Cribl Lake and other sources still get the whole-range count.
- **Evaluating the source.** While the app's own sizing searches run (the event count, the object listing),
  **How it runs** (and Easy's chunk summary) says so. The *more than are free* warning waits, because those searches
  take slots themselves. When they finish, the searches free are read again and everything updates by itself.

## 1.3.69

- **New Lake datasets are JSON by default.** Wherever the app creates a Lake dataset (Export to a Lake dataset, a Lake
  destination of a Lake cache run, a Lake dataset written through Stream), **Format** now starts on **JSON**; choose
  **Parquet** for columnar files. The option reads just "Parquet". The Re-partition by hour goal still picks Parquet,
  and Billy creates JSON unless asked for Parquet.
- **Fit the time range to the bucket's objects.** For S3, Azure Blob, Google Cloud Storage and Amazon Security Lake
  datasets (and Dataset views over them), the estimate's `.show objects` listing now also gives when the oldest and
  newest objects were written. If the range has no objects, the app lists the bucket over all time (a listing, nothing
  is read; about 2 minutes per million objects) and offers the range that has them, from a day before the oldest
  object to the hour after the newest. If the objects cover only part of a long range, it offers the narrower range.
  **Use this time range** applies it. Needs Recommended chunks on (the default). Cribl Lake datasets are left out,
  because their objects are written when the data is exported, not when the events happened.

## 1.3.68

- **Copy the run name to approve.** The *Approve this run* dialog has a copy button beside "Type the run name to
  approve", so a long generated name can be pasted into the Run name field instead of typed.
- **Newest first by default.** New runs now search the most recent chunk first and work back to the oldest, so the
  newest data arrives first. **Run order** (Expert) still offers Oldest first, Billy takes `order: "oldest"`, and Run
  again keeps the order of the run it copies.

## 1.3.67

- **Runs stay under Cribl Search's job history.** Every chunk is one Cribl Search job, and Cribl Search keeps only its
  newest jobs: the **Search history job limit** (Cribl Search › Settings › Search › Limits, 1,000 by default). A run
  with more chunks than that pushed its own first jobs, and everyone else's, out of Search history, with their
  results. The app now reads that limit each time it opens and, by default, keeps a run 10% under it: 900 chunks when
  Cribl keeps 1,000 (it was a fixed 1,000). Messages about too many chunks say where the number comes from.
- **Settings › Maximum chunks per run** explains this and offers **Stay under Cribl Search's Search history job limit**
  (with the margin, 10% by default) or **A fixed number** (up to 5,000; a warning shows when it is above Cribl's limit).
  To allow longer runs, raise Cribl's limit. Billy's plan says the limit and why.
- Splitting a long range into several runs still works, and for Search only runs New run notes that each part's
  searches push the previous part's out of Search history, so read each part's results first.

## 1.3.66

- **Runs on Dataset views work server-side.** Cribl Search runs a search on a Dataset view only when whoever runs it
  can read the view itself, and the server-side engine has only the app's grants, so every chunk on a view failed
  with "All the datasets addressed in this query are disallowed by permissions". The app's permissions add
  `GET /m/default_search/search/dataset/views/:id` (read only); an admin approves them when Cribl asks after the update.
- **That error fails the run once.** When Cribl refuses every dataset a query names, the run now fails at the first
  chunk with a message naming the grant, and the other chunks are marked "Not started", instead of each chunk failing
  with "The search may have started anyway".
- **Time for each event is in step 1.** The panel moved from Processing to Sources, right under Test query. Its example
  event is one of Test query's events (**Use another event** steps through them), and **Check event time** reads Test
  query's window (all time by default), so a range that starts before the data no longer says "No events in the first
  day of the range". When Test query suggests a field, the panel opens with it.
- **The chunk table folds while a run goes.** Like a finished run, a running or paused run's chunk table folds to one
  line of counts (done, running, waiting, failed) that keeps up with the run, with **Show running**, **Show failed** and
  **Show chunks**.

## 1.3.65

- **Each event's own time, in any format.** *Time for each event* (New run, Processing, for every delivery that
  writes) now reads a time field however it is written: epoch seconds, milliseconds, microseconds or nanoseconds, or a
  date and time as text: ISO 8601 (CloudTrail's `eventTime`, `2026-12-17T13:37:26Z`, with milliseconds or an offset),
  RFC 2822, Apache access-log, US `12/17/2026 1:37:26 PM` and syslog `Dec 17 13:37:26`. Each is converted to the epoch
  seconds Cribl Lake partitions by, so each event is filed under its own hour. **Written as** defaults to working it
  out from each value.
- **Time zone for times without one.** Times with no zone are read as UTC; when the example event's time has none, a
  **Time zone** list sets the offset they were written in. Times that carry a zone keep it. Syslog times (no year) and
  dates without a time of day get a warning.
- **Keep the original.** *Keep the source's _time in _time_source* (off by default) keeps the source's `_time`.
- **Suggested time.** When **Test query** finds a field that is a better time than `_time`, for example CloudTrail
  expanded with `mv-expand Records`, where `_time` is one per file but `eventTime` is each event's own, it says so
  under the events (how many differ, by how much, how many would change hour) and **Use eventTime** turns it on.
- **Check event time** also says how many events read as a time, how many move to another hour and by how much. It no
  longer warns that everything lands in one hour when the run is only an hour long.
- Chunks still select events by the source's `_time`, so every event is read exactly once. Billy takes
  `eventTimeUnit: "text"` and `eventTimeZoneMinutes`. No new permissions.

## 1.3.64

- **Events look like Cribl Search's.** Test query, the Search job viewer and the Search panels (a dataset's Search
  tab, a run's Results tab) now show events the way Cribl Search does: one line per event with its number, its time
  to the millisecond and the event as JSON. Click an event to see its fields one per line, each with its type
  (# number, α text, b true/false, {} object, [] array), `_time`, `dataset`, `source` and `datatype` first. Objects
  and arrays stay folded ("7 items…") until you open them with +, or open them all at once; **Copy** copies the event
  as JSON. The job viewer opens on **Events** (summarize-like queries and export jobs still open on **Table**), and
  the Search panels have **Events** and **Table**. This replaces the block of raw JSON.
- **Preview:** the made-up CloudTrail datasets return CloudTrail-shaped events (userIdentity, requestParameters,
  resources, tlsDetails), so nested fields can be tried there.

## 1.3.63

- **Dataset views in Datasets.** Cribl Search's new Dataset views (a dataset defined by a query over other datasets,
  under Data › Dataset Views) are now listed in **Datasets**, in New run's Datasets picker and to Billy, with the kind
  **Dataset view** and their own filter. Open one to see its fields, search or summarize it, or start a run on it:
  each chunk runs `dataset="<view>"`, so the view's query runs over that chunk's window. The description column
  shows the view's query when it has no description, and the view's page shows the query. Views are read only here:
  never an export target, not deletable, and without a Dataset Intelligence tab. Cribl shows a view's query only to
  people who can change the view. Where Dataset views aren't available, nothing changes. The app's permissions add
  `GET /m/default_search/search/dataset/views`.
- **Easier Date range.** The time picker's **Date range** tab is now two plain fields, **From** and **To**, in 24-hour
  `YYYY-MM-DD HH:mm:ss`, each with a calendar button. The old field squeezed both ends into one line and cut off AM/PM.
- **Calendar steps by year.** The calendar (Earliest, Latest, From and To) has « and » to go back or forward a year,
  next to ‹ and › for a month, as in Cribl Search.

## 1.3.62

- **The scan always reflects the time range you chose, sparse or not.** Ranges over a day are measured with six
  10-minute samples. When at least half of them come back empty, the data is sparse (in bursts), and the samples can
  say there is nothing (CloudTrail over 13 months: "no matching events" while Test query showed some) or wildly too
  much (one lucky sample: 413,280 events for 58,165). Now New run, Billy and `plan_run` count the whole selected range
  instead (`summarize count()`, about 30 seconds for that year of CloudTrail), with the first and last event time, so
  the estimate is the real number and chunks are sized for the bursts. The 1.3.60 check gave up after 90 seconds and
  then kept the warning; the count now has 5 minutes, and if it can't finish a quick check for one event decides. The
  "no matching events" warning appears only when the whole range was checked and is empty; it now reads **Nothing in
  the time range matches**. The "Reading is slow" tip is no longer inflated by empty samples.
- **Calendar on Earliest and Latest.** In the time picker's **Relative** tab, Earliest and Latest each have a calendar
  button again: pick a day and the field changes to that date, keeping its time of day (00:00:00 if it had none).
  Relative times and typed dates work as before; press **Apply** to use the range.

## 1.3.61

- **Test query searches all time.** For Cribl datasets, Test query's default **Test over** is now **All time (first
  1,000 events)**: it runs the query with `| limit 1000` and no sort, so Cribl stops at the first 1,000 events it
  finds, wherever they are (CloudTrail over all time took about 1.5 seconds). The result says when those events start
  and end, and **Use this time range** sets the run's range to them in whole hours, so you no longer guess a range
  that holds data. 50 events show at first, with **Show all**. Splunk, other tools, Generic HTTP API datasets and
  queries with `{{earliest}}`/`{{latest}}` keep testing over the run's time range, since all time would ask the remote
  API for everything. The run's range, the first chunk and the recent spans are still in Test over.

## 1.3.60

- **New run's buttons are always in view.** Step by step, **Previous**, **Cancel** and **Next** (and on the last step
  **Save as template**, **Schedule…** and **Start run**) sit in a bar pinned to the bottom of the window, in the same
  place on every step, however long the step is (Test query's sample events, the chunk options, the Fields list) and
  wherever the page is scrolled, also at 1024 pixels wide, where the Summary sits under the step. Before, they came
  after the step's content and a long step pushed them off the screen.
- **No more jumping on Next.** The new step opens at its top at once, without a smooth scroll while it draws, and
  only when its top was off screen. The page header and the steps stay pinned at the top, so you always see where you
  are; the Summary column stays in view and scrolls on its own, above the button bar. In preview mode the header sits
  under the preview banner.

- **One time picker, like Cribl Search's.** New run's Start and End fields are now one time range: a single line,
  `2025-11-01 00:00:00 - 2026-12-16 05:00:00`, with a clock icon and the time zone (Local or UTC). Click it for
  **Quick selections** (Last 5 minutes to Last 90 days) and three tabs: **Relative** (Search's relative times:
  `-7d`, `-1h@h`, `-1mon@mon`, `@w`, `now`), **Date range** (a calendar for both ends, to the second) and **Around**
  (a time, plus or minus 1 minute to 1 day), then **Apply**. The quick range buttons beside it (1h, 4h, 24h, 7d, 30d)
  show which one is in use. Hover the range for **Copy date range** and **Paste date range**, in Search's own format
  (`{"value":{"earliest":…,"latest":…},"timezone":"UTC"}`), so a range copied in Search pastes into New run and back;
  ⌘V or Ctrl+V on the range, or pasting into Earliest, works where the browser blocks reading the clipboard. Ending at
  `now`, the 5-minute settle note and the Local/UTC switch work as before.
- **No false "no matching events" on sparse data.** Ranges over a day are measured with six 10-minute samples; data
  in a few bursts (CloudTrail over a year, say) can fall between them, and New run said the scan found no matching
  events while Test query showed some. When every sample is empty, the app now runs one more search over the whole
  range that stops at the first event. If it finds one, the warning is gone and the chunks are sized by time, with a
  note that the data is sparse; if not, it says plainly that nothing in the range matches.

## 1.3.59

- **A run starts its parallel searches in the first minute or two.** A run set to 30 at a time ran 7. Two things held it
  back. The server-side engine used 25 Cribl calls a minute, while the workspace allowed the app 100. Throughput tuning
  started at 15 and added one search per 5-minute measurement, so it took over an hour to reach 30.
  - The engine now reads the workspace's limit, **Settings > Global > App Platform > Leader requests limit**
    (`GET /system/settings/conf`, `apps.appBackendMaxCallbacksPerInstallation`; a new read-only permission), at most
    every 10 minutes. It uses 45% of the limit each minute, so a kick from the browser and the minute's tick together
    stay under it. With 100, a run set to 30 starts about 25 searches in its first minute and the rest in the next. It
    uses 25, as before, when the limit can't be read, and for 10 minutes after Cribl answers 429.
  - Tuning adds about a quarter more after each step that helped (15, 19, 24, 30), and goes back to the last number
    that helped when a step doesn't. Turn tuning off on New run to run your number from the start.
- **Fixed: a tick stopped when Cribl refused the app's list of active runs.** A 429 there now ends that minute's work,
  and the next tick goes on.

## 1.3.58

- **Faster server-side runs: one call checks every running search.** A run set to 24 at a time showed 4 running and
  hundreds waiting, with each chunk's Duration about 1m13s while its search took 2 to 8 seconds in Cribl. The
  server-side engine has 25 Cribl calls a minute, and it spent two or three of them on every running search (status,
  then the job detail to catch a search canceled outside the app) plus about 15 on its own bookkeeping, so it started
  about 4 searches every 2 minutes whatever the setting. It now reads the status of up to 50 running searches in one
  Search history call (`GET /m/default_search/search/jobs?id=…`, already granted), which also says whether one was
  canceled, and releasing its lease takes one call instead of two. In tests this about doubles how many chunks finish a
  minute on short searches; long searches fill all their slots within a few minutes.
- **Duration is Cribl's own search time.** A finished chunk's Duration, the Search time on Validation and the Runs
  totals now use the time Cribl Search ran the search (`timeStarted` to `timeCompleted`), not the time until the
  engine noticed it had finished.
- **What sets the real limit.** Cribl Search's dynamic concurrency decides how many of those searches run at once: on
  a 4-CPU Leader it started at 4 and grows toward its ceiling (800% = 32) only while CPU and memory have headroom.
  Searches above it wait in Cribl's queue, and the run page says so. A Cribl admin can also raise the app backend's
  call limit under **Settings > Global > App Platform > Leader requests limit**; the engine stays at 25 calls a minute.

## 1.3.57

- **Search Splitter is now Chunker.** The app name, app ID (`chunker`), Help, README, the Tour, Welcome, Billy and the
  AI skill (`chunker-skill.md`) all say Chunker, and the release file is `chunker-1.3.57.tgz`. A new app ID installs
  as a separate app, next to Search Splitter: install Chunker, let Search Splitter's runs finish, export its templates
  and import them into Chunker (the old template files import as they are), then uninstall Search Splitter. New
  objects in Stream and Search are named `chunker_*`; Cleanup still lists Search Splitter's `search_splitter_*` Routes,
  Output Routers, Lake Destinations and alert searches, and deletes them when you ask. The GitHub repositories are renamed too: the source is
  `dmaislin-cribl/chunker` and Import from Git uses `https://github.com/dmaislin-cribl/chunker-app` (GitHub redirects
  the old `search-splitter` and `search-splitter-app` links).
- **Parallel searches at a time goes up to what Cribl Search allows.** New run (and **Change parallel searches** on a
  run, and Billy) read the Usage Groups, Cribl Search's limits and the Leader's CPU count, and the searches running
  now: *Cribl Search allows 4 searches at a time now (set by dynamic concurrency on a 4-CPU Leader), and it can grow to
  32 as load allows; 1 is running, so 3 are free.* With **dynamic concurrency** (Cribl's default) the field goes up to
  its ceiling, a percentage of the Leader's CPUs (800% of 32 CPUs is 256), and warns when a run asks for more than is
  free now. Percentage Usage Group limits (such as `25%`), which the app used to skip, are now worked out the way
  Cribl does. The fixed maximum of 20 is gone: Settings' maximum is an app-wide limit up to 1,000 (the default), and
  20 still applies when Cribl's limits can't be read. Two read-only permissions are new:
  `GET /m/default_search/system/search-limits` and `GET /system/info`.
- **Runs page: Run time, start to finish.** The **Search time** card added up every search's time, which counts
  parallel searches several times over (60 chunks showed 1h 10m for a run that took 32 minutes). It is now **Run
  time**: how long the runs took by the clock, overlapping runs counted once, with the searches' added-up time and how
  much running them in parallel saved underneath. Long run names in a card's hint wrap inside the card.
- **Fixed: "The finish alert could not be sent … (HTTP 400)".** Cribl's app store accepts only letters, digits, `/`,
  `_`, `.` and `-` in a key, and the alert record from 1.3.55 used `:` and `@`, so on a live Leader every alert was
  held back. The same rule broke two other things, now fixed too: **Recount for late data** never scheduled its
  recount (`late~` in the key), and per-user preferences (the Tour, Welcome, Easy or Expert mode) didn't save for
  user IDs with `@` or `|`. Every key is now checked before it is written, and the test Leader refuses bad keys the
  way Cribl does.

## 1.3.56

- **Alert limit you set.** With alert targets picked, New run's Alerts has **Alert limit**: **At most this many alerts**
  (1 to 500) **In any** 15 minutes, 1 hour, 4 hours, 12 hours, 1 day or 7 days (20 in any hour by default, as before).
  Progress digests, cache ready, the restore alert, Stream pauses and Send alert all count. An alert over the limit isn't
  sent: Activity says it was held back (Info, not a warning), the run page counts them with **Change the limit**, and the
  next alert that goes out says how many were held back since when. The finish alert still goes out unless you tick
  **The finish alert counts too**. Change it on any run, also while it runs, from the run's … menu, **Alert limit…**.
  Billy takes `alertLimitCount`, `alertLimitMinutes` and `alertLimitFinishCounts`.
- **Fixed: a search canceled in Cribl Search counted as a finished chunk.** Cribl reports a canceled search as
  completed, saying "User canceled execution" only in the job's details (checked live), so the app took the partial
  results as the chunk's. The app now reads those details once when a search ends. When one of a run's searches is
  canceled in Cribl Search (or a Stream Replay Collector job in Stream), the app stops the whole run the way Stop does:
  it cancels the run's other searches, starts nothing more, and the run ends Stopped with no failed chunk and no failure
  alert. The run page names the canceled search; **Retry** runs what didn't finish. Cribl's own cancels for a full
  search queue are still throttling.

## 1.3.55

- **Fixed: a run the app store wouldn't save sent an alert on every engine tick, and Stop didn't stick.** Each tick
  started again from the last saved copy of the run, so every tick sent another progress digest (a new email about
  once a minute, well over a thousand a day), and a Stop was applied but never saved.
  - Every alert is now sent at most once: it has a fixed id (the finish alert, digest N, resend N, the Nth pause), and
    is recorded in the app store (`alertsent/<run>/…`) before anything is sent, apart from the run. When that record
    can't be written, nothing is sent. A run sends at most 20 alerts in any hour.
  - When a save fails, the engine records why (`runerr/<run>`). With a Stop pending, or after 5 failed saves in 10
    minutes, it saves the run with only its last 40 log lines; when even that fails, it stops driving the run (its
    active marker goes), so nothing more is searched or sent.
  - The run page says the engine can't save the run, and offers **Delete run** even though the run looks active (also
    when the engine hasn't saved it for 10 minutes). Force stop keeps the queued Stop until its own save worked, and
    when it can't save, makes sure no engine drives the run.

## 1.3.54

- **Stream Replay: Collector setup, guided.** New run's Stream Replay source gains **A Cribl Search dataset**: pick an
  S3 dataset already set up in Cribl Search and the app copies its bucket, path, region and its provider's role and
  External ID into an S3 Collector (never access keys; a dataset with several locations lets you pick one; Datatypes
  and DDSS layouts don't carry over). The S3 option takes an **External ID**.
  - A **Collector setup** guide under the source checks, read-only: the Worker Group (provisioned, Workers connected,
    AWS, Azure or hybrid), whether anything is set up in Stream yet, **who signs in to AWS** (the Worker Group's ARN,
    worked out from the workspace, editable, to confirm under Access > Trust; Cribl Search is a different principal),
    the **trust policy statement** to add to the role, the **permissions policy** or a **bucket policy** for the
    Workers, the KMS note, and whether Start's commit and deploy would go through. Each policy has Copy.
  - **Check access** runs a list-only Collector run over the first chunk (nothing saved, committed or deployed) and
    reports the files found, or the AWS error and what to change.
  - A chunk that fails with an AWS error (AssumeRole, AccessDenied, region, missing bucket, KMS) says what to change;
    Start refuses an app-saved S3 Collector on an Azure-based Worker Group.
  - **Event Breaker rulesets carry over.** A v1 dataset's rulesets (most use `Cribl Search`) are set on the Collector
    when the Worker Group has rulesets of the same name; the ones it doesn't have are named.
  - Ask Billy's `collect.source` takes `externalId`. New grant: `/m/*/lib/breakers` GET.
- **Checked against a live Cribl.Cloud workspace** (read-only, plus ad-hoc Collector runs to devnull):
  - Stream runs an unsaved Collector only without its id (an ad-hoc job); with an id it wants a saved one (404). Check
    access now sends it that way.
  - Stream's task errors come one JSON object per line, and the S3 or STS message sits in `reason`: chunk errors and
    Check access now show it (they showed nothing before). AWS's long console link is cut to its authorization id.
  - A refused AssumeRole names the Workers' role, `assumed-role/<workspace>-<group>/…`, which confirmed the Worker ARN
    the guide works out; the guide then uses the ARN AWS named, and the advice says exactly which ARN to trust.
  - A run's real stats are `collectedEvents` and `collectedBytes`; files found are `totalResults` (the app took
    `discoveredEvents` for files before).
  - Two adjacent one-hour chunks delivered exactly what one two-hour run did (27,121 events): chunking loses nothing.
    The Cribl Lake Collector delivered about 2.4% fewer events than Cribl Search counted over the same window; Help
    says to compare a short run's count before a long replay.

## 1.3.53

- **Stream Replay is now a Collector in Cribl Stream.** The **Stream Replay** goal runs no search: each chunk is one
  run of a Collector in a Worker Group over the chunk's own window, and Stream sends the events on, straight to a
  Destination you pick (through passthru or a Pipeline) or through the group's Routes.
  - Read from **a saved Collector** (any type saved in the group; it keeps its own sign-in, and nothing changes in
    Stream), **a Cribl Lake dataset** (no credentials) or **an S3 bucket** (the Workers' IAM role, or a role to assume;
    never access keys).
  - For a Lake dataset or S3 bucket the app saves its own Collector (`search_splitter_lake_<dataset>`,
    `search_splitter_s3_<bucket_path>`, reused by later runs), **commits only that change and deploys the group** at
    Start, and waits for the group to run it. It refuses, before writing anything, when the group has someone else's
    uncommitted Collector changes or committed but undeployed changes.
  - The Collector job limit is handled like Search throttling; Stop cancels the Collector jobs in Stream; a chunk whose
    Collector failed after sending some events isn't re-run, one that sent nothing is.
  - The run page lists each chunk's Collector job and shows the Collector instead of a query; the stage track shows
    Collector and Run the Collectors; Stream capacity and Slow down when Stream backs up apply to it too.
  - Ask Billy plans and starts one with `delivery: "collect"`, and `list_stream_destinations` lists a group's saved
    Collectors.
  - New grants: `/m/*/lib/jobs` GET, POST; `/m/*/lib/jobs/*` GET, PATCH; `/m/*/jobs` POST; `/m/*/jobs/*` GET;
    `/m/*/jobs/*/cancel` POST; `/m/*/jobs/*/errors` GET.
  - Not yet run against a live Worker Group: proven on the in-memory Cribl and in preview mode.
- **Send to Stream.** The 1.3.52 search-then-send goal (Replay to Stream) is named **Send to Stream** again.
- **Stream capacity sizes Cribl-managed groups by their size.** A managed group's size is its ingest a day (Cribl's
  `estimatedIngestRate`: the smallest is about 12 MB/s, the largest about 180 MB/s), so the card and Ask Billy's
  `stream_capacity` now compare the replay's ingest with that, instead of the in-and-out rule of thumb, which overstated
  a managed group's room almost threefold. When a managed group is tight, they name the size that would fit. Hybrid
  groups keep the rule of thumb.

## 1.3.52

- **Stream Replay.** The **Backfill to Stream** goal is now **Replay to Stream**, and Direct to Stream checks the Worker
  Group before and during the run:
  - **Stream capacity** in New run's Destinations step: the group's Workers and Worker Processes (ARM or x86,
    Cribl-managed or not), what it handles by Cribl's rule of thumb (480 GB a day in and out per ARM Worker Process, 200
    per x86), its last 15 minutes of load, and whether this replay **fits**, is **tight** (above 70%: live data may
    slow) or makes **Stream the bottleneck**, with **Use N at a time** to stay under 70%.
  - **Slow down when Stream backs up** (on by default, also for a Lake cache delivered to Stream): every 2 minutes the
    run reads the group's metrics; while a Destination it sends to, or the Cribl HTTP Source, backs up, it runs one
    fewer search at a time, and after 6 minutes clear it adds one back. Destinations already red before the run are
    ignored. Run status lists it under Handled, the Deliver step turns yellow, and the log says what backed up. If the
    metrics can't be read, the run says so once and carries on.
  - The app never changes a Worker Group. For more room, give it a bigger size or add a Worker Group for the replay in
    Cribl Stream (about 30 minutes to provision on Cribl.Cloud).
  - Ask Billy can check a group's room (`stream_capacity`), and run specs take `streamPressure`.
  - Help has a Stream Replay section and diagram; the Tour, Welcome, the Deliver step's explanation and the skill
    describe it. New read-only grants: `GET /master/workers`, `POST /system/metrics/query` (the POST only runs a query).
  - Checked against a live workspace (read-only): the Worker and metrics shapes, and the two-query load read.

## 1.3.51

- **No more stuck "Run not found".** Opening a run that no longer exists (deleted, or gone after preview's **Start
  over**) now checks once more, then takes you to Runs with a short notice and replaces the address, so the Cribl
  shell can't reopen the dead page. If the run couldn't be read for another reason, the error stays with **Back to
  Runs**. **Start over** in preview now lands on the fresh sample setup instead of reloading the page you were on.

## 1.3.50

- **Chunk size options fit narrow windows.** In Expert mode the table of smaller and larger sizes measures itself and
  hides Time per search, then Events per chunk, then Whole run as the panel narrows, so **Use** is never cut off.
- **Layers.** In light mode the page sits on a soft gray so the white panels stand out, and groups inside a panel are a
  shade darker. Dark mode keeps Cribl's own darker page.
- **Billy's colors.** Both Ask Billy drawers carry Cribl's AI gradient along the top, and the queries and code Billy
  writes have the same gradient down their left edge.
- **Recommended, highlighted.** What the app recommends is purple, the Cribl highlight color: the Recommended row and pill
  in Chunk size options, and "recommended" on Tag events with sc_run and sc_try.
- **Tables.** Row stripes are one shade stronger so they can be seen on a white panel, and the chunk-by-chunk **Total** row
  is bold on a darker band with a heavier line above it.

## 1.3.49

- **Validate shows only when the run validates.** A run without Verify counts, a Lake cache or a tagged export has no
  Validate box in the diagram and no Validate stage: the other boxes widen and are numbered 1 to 5. A chunk that hits
  the row limit or drops events still shows, on the search step, and Run status still says **Check the counts**.
  Checked against a real run in a live workspace.
- **Color that means something.** New run's three sections carry their diagram color as a band on the left of each
  panel (Sources blue, Processing purple, Destinations green), and so do the run page's step tiles. The run's status
  sentence, NEXT, YOU and HANDLED sit on a band that is green while the run is healthy, yellow when it needs you and
  red when it stopped. Metric tiles whose number is good or bad get a colored top edge: Needs attention, Ready to send,
  Running now, Source check, Validation, Delivered with drops, Chunks verified and Events dropped. All Cribl design
  system colors, so dark mode follows.
- **Tables fit narrow windows.** The Runs table drops Engine, Updated, Delivery and then Time range as the window
  narrows, run names wrap after their underscores, and every table scrolls sideways inside its panel instead of
  being cut off.

## 1.3.48

- **See when Search v2 compute is asleep.** Pick a v2 dataset in New run, or open Fields for one, and a line says
  whether Search v2 compute is running (in which region, and when Cribl stops it if nothing uses it) or asleep, in
  which case the first search starts it: about 15 seconds from a stopped machine, a few minutes for a new one. A
  search waiting on it says **Provisioning instances...** right there, in the Fields drawer too, and Explore's searches
  now show it as well. Read from Cribl's `.show compute`, checked against two live workspaces.
- **No more false "system_email no longer exists" warning.** Cribl's built-in targets (System Messages and
  `system_email`) are never reported missing when a run starts; a turned-off `system_email` is still reported after
  the alert.
- **The Notify bar shows every target.** No more "+1 more": a long list wraps onto more lines.
- **Chunk by chunk has a Total row** at the bottom: total events (and sent and dropped), the whole window, row-limit
  hits and how many chunks were verified.
- **Run name follows the datasets.** It now comes after Datasets and names itself after the goal and the datasets you
  pick, such as `Backfill_to_Stream_firewall_logs_202612131525`.

## 1.3.47

- **Leave it running and go to your meeting.** Run status on the run page now says what the run does **next** and
  whether that will need you, shows **Needs you** when something does (an alert that didn't reach everyone, Lake missing
  events, late data, a failed DDAA restore), says you can close the page when nothing needs you, and lists what the run
  **handled** by itself: retried and split chunks, restarted searches, slowing down when Cribl is busy, Route checks,
  confirmed counts and alerts. Ask Billy gets the same from `get_run`. Checked against a real run in a live workspace.
- **The diagram shows every stage the run really has.** Under the six boxes, a stage track lists each stage in order,
  with only the ones the run uses: Restore from DDAA, Approval, Stream Route, Search, Validate, Wait for Deliver, Deliver,
  Lake arrival check, Late recount, Notify and Clean up, each with its state and whether it needs you. New run's preview
  and Welcome's example show it for your settings.
- **New run in three steps: Sources, Processing, Destinations.** Where the data comes from; how it is split, run and
  checked; then where it goes and who hears about it, with Review and Start. All on one page has the same three sections.
- **Clickable cards lift on hover**, following Cribl's design system (resting panels stay flat).
- **Welcome** leads with "Start it, then go to your meeting".
- Includes 1.3.46, which was not released on its own: Welcome's **Don't show again**, after which the app starts on New run.

## 1.3.46

- **Welcome has Don't show again.** Welcome now opens each time the app starts until you choose **Don't show again** at
  the top of the page (or untick **Show this page when the app starts** at its foot). From then on the app starts on
  **New run**. Tick the box on Welcome (still in the menu) to bring it back. If you had already seen Welcome, it opens
  once more so you can choose.

## 1.3.45

- **Change an alert before you send it again.** **Send alert** (Runs table) and **Send the alert again…** (a run's …
  menu) now open a dialog with the run's alert targets: pick other targets, change the email recipients, or create a
  **New target…**, and test first if you like. What you send to becomes the run's alert targets, and Activity says what
  changed. A finished run that had no alert targets can now get them here (**Send an alert…**) without turning on its
  automatic alerts.

## 1.3.44

- **Send a run's alert again.** **Send alert** in the Runs table, and **Send the alert again** in a run's … menu, send a
  finished run's alert again, with its results as they are now (outcome, chunks, events and delivery), to its alert
  targets, whatever the run alerts on. The app's engine sends it, so the alert search is the app's and is cleaned up as
  usual, and Activity says when Cribl sent it.
- **Logs explains Cribl's func:clone warning.** "Parsing of value expression failed. Interpreting as a string literal."
  is Cribl's own note, logged every time it builds an email notification. Logs now shows it as Info with that
  explanation in Details, and leaves it out of Warnings and errors only. The same goes for "Error deleting notification"
  ("unknown pipeline id"), which Cribl logs for every saved notification when its notification service restarts, just
  before it sets them all up again.
- **Diagrams start open.** The run page's **How the data is moving** and New run's preview diagram are shown
  to start with instead of folded. **Minimize** still folds one, and the app remembers that for you.

## 1.3.43

- **The app now checks that alerts were sent.** A few minutes after an alert's send time it reads Cribl's notifications
  log, and the run's Activity and flow diagram say *Cribl sent the alert notification to … at …*, that Cribl hadn't sent
  it 12 minutes later, or that Cribl reports the target turned off. Cribl doesn't report email delivery, so "sent" means
  it left Cribl. Proven against a real alert in a live workspace (tests/live/alertConfirm.live.test.ts).
- **Alert targets are checked when a run starts**, scheduled runs included. A target that no longer exists in Cribl is a
  warning in Activity, the alert still goes to the others, and with none left a System Message says so.
- **Send test email no longer trusts Cribl's OK for system_email.** Cribl answers OK even when email is turned off for the
  workspace and sends nothing (a known Cribl issue), so the app also looks for Cribl's "Email target system_email is
  disabled" log line and shows an error when it finds it.
- **Stream routing is checked while a run sends.** Every 5 minutes the app checks that the run's Route is still there,
  on and unchanged, and that its Output Router, Destinations and Cribl HTTP Source are too. If one is gone the run pauses
  (a Lake delivery holds) and alerts its targets, and the run page says why; **Resume** sets the Route up again and waits
  for your commit and deploy. Before, only the start of a run checked Stream.
- **Migrations let you choose the destination.** After **Migrate from another tool**, the tool tiles no longer say *Uses
  Export to Lake*; they say *To Lake, Lakehouse, Stream or more: you choose in step 3*. Step 3, Delivery and checks, shows
  every method for a migration instead of folding to the one the goal picked: Export to a Lake dataset (selected to start
  with), Export to a Search dataset (Lakehouse), Direct to Stream, the Cribl Lake cache or Search only. The migration stays
  picked whatever you choose.
- The search job viewer's dialog has a proper heading, so screen readers announce it (it logged an accessibility
  warning in the browser console). Each running job's **Cancel** in Jobs and logs names the job for screen readers.
- **Force stop on a finished run keeps its result.** When a run had finished but Cribl hadn't canceled one of its
  searches, Force stop marked the run Canceled. Now it cancels those searches, stops waiting and leaves the run Completed
  (or whatever it ended as); the dialog and the Activity log say so.
- **A deleted search job reads as gone.** Real Cribl answers a deleted job's details with HTTP 500 ("Cannot read
  properties of null"); the app now checks the job's status and treats it as not found, so canceling or deleting an
  already-deleted job reports it gone instead of failing, and the job viewer says the job expired or was deleted.
- **Your preferences are never overwritten after a failed read.** Resizing or folding a diagram, or dismissing an alert
  on Runs, saved over all your preferences (Easy or Expert, Welcome, diagram sizes) when Cribl couldn't read them at that
  moment. Now nothing is saved then. A page also reads your preferences once instead of up to seven times.

## 1.3.42

- **Easy mode is the default.** New run's Chunks and timing step now just says what the app chose, such as *24 searches
  of 1-hour chunks, about 41,000 events each, 4 at a time, about 20 minutes in all*, with **How the app chose this**: each
  limit it checked (the results limit, an API's most events per request, the size of a retry, search time, how the source is
  stored) and **Set the size** on the one that decided. Nothing to set. **Expert** at the top right of New run (or
  **Change the chunks (Expert mode)**, or Settings → **Easy or Expert mode**) shows every setting as before, plus the same
  explanation under the estimate. The choice is saved per user. A run copied with Run again, a template or a schedule keeps
  its own chunks in Easy mode too.
- **Clearer chunk sizing for APIs.** The explanation says how a Generic HTTP API source (Exabeam, Datadog, Elastic, Grafana,
  Any API and the other tools) was counted (through its own connection), how its per-request limit sizes the chunks (the
  busiest kept at half of it) and what happens to a chunk that reaches it; Splunk (`| stats count`) and paged sources (Splunk
  job and pages, Cortex XSIAM, not counted up front) get their own wording. Help and the README have the whole list.
- **Provisioning instances.** When Cribl Search starts compute for a search (the first one on a dataset after a quiet
  spell), the app shows **Cribl Search: Provisioning instances...** or **Getting instances ready...** at the top of the page,
  on Test query, and as a **Provisioning** pill on the chunk. That wait no longer counts against Test query's or a chunk's
  timeout (up to 5 minutes), and when Cribl couldn't provision compute, Test query and the app's other small searches try
  once more instead of showing an error.
- **Runs that won't stop, fixed.** A search Cribl kept refusing to cancel could hold a run as running forever, and only
  removing the app cleared it. Now:
  - the app cancels such searches as the app through its backend endpoint (only searches it started);
  - refused cancels are retried for 15 minutes, then the run stops waiting and its Activity names the searches;
  - a minute after Stop, a run that still hasn't stopped shows **This run hasn't stopped** with **Force stop** (also in
    the run's … menu), which cancels what it can and marks the run Stopped;
  - Jobs and logs checks a search with Cribl before showing it as running, cancels a running search before deleting it
    (Cribl refuses otherwise), and says whether it really stopped.
- **Test query's 20 sample events** sit in a short box with its own, always-visible scroll bar, so the page no longer grows.
- **Migrate from another tool is one choice**: one tile on New run and one button on Runs; the tool is picked on the next step.
- **Preview mode**: the banner stays at the top of every page, reads **PREVIEW MODE: made-up data, nothing is real**, and an
  orange frame surrounds the app. Sample datasets have plain names (`firewall_logs`, `web_access`, `dns_logs`,
  `windows_security`, `okta_auth`, `cloudtrail_archive`) and the app's `search_splitter_…` connection datasets are hidden
  from the lists. Cancel and Delete in Jobs and logs work, running searches too, and stay done after a reload.

## 1.3.41

- **The app opens on New run.** The first time each user starts the app it still opens on Welcome; after that it
  opens on **+ New run** instead of Runs. Tick **Show this page when the app starts** on Welcome to open there every
  time. A link straight into a page is never redirected.
- **Welcome is at the top of the menu**, above Runs.
- The Welcome page no longer mentions saving a sign-in (sign-ins stay in Cribl's provider).
- **Preview mode.** Choose **Preview mode** in the menu (or **Try it in preview mode** on Welcome) to see the whole
  experience with made-up data. Nothing runs in Cribl or Splunk and nothing is saved in your workspace: every call goes
  to a pretend Cribl in the browser tab. Everything is set up as if it were perfect: Splunk Cloud with DDAA restores,
  every other tool, sample Lake, S3 and Lakehouse datasets, a Stream Worker Group and notification targets. Test query,
  Recommended chunks, Splunk's index list and the restore steps answer with believable results, counts always add up,
  runs finish in a minute or two and a DDAA restore is ready in seconds. Alerts are shown but never sent. A banner offers
  **Start over** and **Leave preview**.
- **New run has four steps instead of five**: Data, Chunks and timing (Time and chunks and How it runs merged),
  Delivery and checks, Notify and review. Each step is much shorter:
  - a picked goal folds to one line with **Change**, and so does the delivery it chose;
  - the diagram is behind **Show diagram**;
  - the step intro sits under the steps instead of in its own card;
  - the time range, set in step 1, shows as one line in step 2 with **Change**;
  - Partition time shows only for day-partitioned sources and the re-partition goal; Event tags are under **Advanced**;
  - migrating from Splunk, step 1 is one card: once connected, the connection is one line, and the SPL built from What
    to copy is one line with **Edit SPL**;
  - the Data step's subtitle names the Splunk indexes (`Splunk: index=fw`);
  - shorter helper text.
- **Run names are filled in**: what the run does (the goal, else the dataset), then the local date and time
  (`Migrate_from_Splunk_202612101530`). Type over it to rename.
- **Splunk Cloud check**: when the connection's address isn't a `*.splunkcloud.com` address, the DDAA restore says so
  and points to Splunk Enterprise under Which Splunk?.
- **Run page**: a finished run's chunk table folds to one line (**Show chunks**) when every chunk is done, and the
  diagram starts folded.
- **Menu**: Templates moved into New run (**Start from a template**, with **Manage templates**); Search jobs and Logs are
  one item, **Jobs and logs**, with a tab each.

## 1.3.40

- **Restore from DDAA, then copy (Splunk Cloud).** Migrate from Splunk asks **Which Splunk?**: Splunk Cloud Platform or
  Splunk Enterprise, guessed from the address. On Splunk Cloud, **Archived in DDAA: restore it, then copy** walks Splunk
  Web's seven restore steps through the app's Splunk connection: sign in, Settings › Indexes, the index, the date
  range (the run's Time range), **Check size**, email, **Restore** (you confirm first), with **Restore status** after.
  Or restore in Splunk Web and tick **I requested the restore**. Splunk documents no restore API, so the app sends the
  calls Splunk Web makes. They are untested against a live DDAA stack; Splunk Web stays the fallback.
- **The run waits for the restore.** Before any chunk, it counts the indexes over the range with `| tstats count`
  every 10 minutes (and reads Splunk's restore status). It copies once Splunk says Success, or the count rose and held
  twice. Then it sends a **restore ready** alert to the run's notification targets and copies with any delivery: Lake,
  Lakehouse, Search only, Direct to Stream or the Lake cache. It gives up after 48 hours (you can change it), or on
  Failed, Expired or Cleared.
- **The run page's Restore from DDAA card** shows the checks, with **Start copying now**, **Restore failed** and, at
  the end, **Clear restore**. The run warns at day 25 of the 30 that Splunk keeps restored data, and reminds you to
  clear the restore when it's done. New run warns when another run already restored the same indexes and range.
- **Splunk Enterprise shows no DDAA at all.** Its archive option reads **SmartStore or frozen buckets**, and its
  connection gets no restore calls.

## 1.3.39

- **The New run diagram fills in as you go.** Steps you haven't reached yet are drawn dashed with **Not chosen yet**
  and the wizard step that sets them, instead of showing defaults such as a new Lake dataset. Each one fills in when
  you reach its step.
- **Pick the data names what the run reads.** For Splunk, the indexes in your SPL (`index=_audit`, `index=_configtracker`)
  and "one Splunk search (SPL)", not the app's connection dataset and "one KQL query"; for other tools, the tool and
  what it copies. The run page's diagram shows the same.

## 1.3.38

- **Time comes first in step 1.** The time range now sits at the top of the Search panel, above Run name and the
  query, instead of under Test query. Test query still runs over it by default, and step 2 shows the same range.

## 1.3.37

- **Time range in step 1.** Start, End and the quick ranges now show in step 1 under Test query, and Test query runs
  over them by default (**Test over** › The run's time range). It's the same range as step 2, so it carries over.
  The first chunk's window and the last 15 minutes to 7 days are still there; the separate custom test window is gone.
- **End takes now.** Type `now` (any case) in End: the run ends at the minute you press Start. End also takes
  `2026-12-10 11:00` with a space.
- **The goal tiles show on step 1 only.** Steps 2 to 5 show just the stepper.
- **Splunk lists internal indexes by default** (`_internal`, `_audit`…); untick **Show internal indexes** to hide them.

## 1.3.36

- **Sign-ins live only in the provider.** The sign-in you type on Connect is kept in the app's Generic HTTP provider,
  which Cribl masks on read; the app keeps no other copy. Help, README and the skill no longer mention secrets.

## 1.3.35

- **Type SPL, not KQL.** When migrating, the Search box has a **Simple** tab where you type the tool's own query
  (Splunk: SPL as in Splunk's search bar; or LogQL, Datadog search, XQL, NRQL…) and an **Advanced (KQL)** tab with the
  full query the app builds. The index pickers fill the SPL; the Splunk panel no longer has its own SPL box. A run's
  page shows the same: **Basic** (the SPL) and **Advanced** (the full query).
- **Test over** in step 1: test the query over the first chunk's window, the last 15 minutes, hour, 24 hours or 7 days,
  or a window you type. An empty test now says the tool answered and held nothing for that window.
- **Fields works for Splunk and other tools.** It sampled `dataset=… | limit 500`, which a provider needing a query
  and a time range refuses ("must be set to exact values by Provider"). It now samples through the run's query over the
  test window (Splunk: `| head 500`).
- **No saved sign-ins.** Built and then taken out before release: the KV store isn't encrypted. Connect asks for the
  sign-in each time, as before.
- Checked live: Cribl Cloud reached a real Splunk 10.6 search head through the app's provider (quoted Bearer header,
  index list), and user and password sign-in ran a oneshot search.

## 1.3.34

- **Migrate from another tool.** New run has a second group of goals, **Migrate from another tool**: Splunk, plus new
  tiles for **Exabeam** (events, alerts, cases), **Grafana** (Loki logs, Prometheus or Mimir metrics, Tempo traces),
  **Elastic** (index documents: logs, APM, metrics), **Datadog** (logs, spans, metrics, events, audit), **Databricks**
  (rows of a table or SQL query through a SQL warehouse) and **Cortex XSIAM** (XQL over any dataset; alerts, incidents,
  audit). **Any API** covers New Relic (NRQL), Microsoft Sentinel (Log Analytics), Falcon LogScale, OpenSearch, Graylog,
  Jaeger, and any other JSON API you describe (endpoint, body, where the events are, time format, limit per call).
- Same three steps as Splunk: **Connect** (the app creates its own Generic HTTP API provider and datasets after you
  confirm; keys stay in Cribl), **What to copy** in the tool's own query language, and where it lands (step 4). Each
  chunk asks for its own window, keeps each event's own time, and is sized under the API's limit per call; chunks that
  reach it are flagged and split. XSIAM XQL starts a query per chunk, waits for it and reads its results. Ask Billy
  plans the same runs (`spec.vendor`). Built from each vendor's API docs and tested against an in-memory Cribl; not yet
  run against the tools, so use Test query first.
- **Welcome's How it works** now shows the same goal tiles as New run, both groups, and opens New run on the one you pick.
- **Fix: Connect to Splunk's headers.** Cribl evaluates provider header values as JavaScript, so the Authorization
  header 1.3.33 wrote (`Bearer …` unquoted) couldn't be read. Header values are now written quoted. Press **Change** and
  Connect again on a connection made with 1.3.33.
- From a browser audit: New run's steps scroll instead of overflowing at 1024 pixels, the Search jobs table scrolls
  inside its card, the flow diagram's and run overview's accessible names now start with their visible text, and
  settings are read once per load (reads within 5 seconds share one request). Heap after a forced GC stays flat over
  repeated in-app navigation.

## 1.3.33

- **Migrate from Splunk is now three plain questions.** Where is the data (in Splunk: hot, warm, cold or restored DDAA;
  or archived to S3: DDSS or SmartStore), **Connect to Splunk**, and what to copy.
- **Connect to Splunk** takes the search head and a Splunk token (or a user and password) and sets up the Cribl Search
  side itself: one Generic HTTP API provider, `search_splitter_splunk`, and its five datasets, after you confirm the list
  of what it creates. No provider or dataset to build by hand any more. The token stays in the provider's Authorization
  header in Cribl; the app keeps no copy. Your own providers and datasets are never changed.
- **Pick indexes from Splunk's own list**, with event counts and dates, plus an optional sourcetype and search terms (or
  write the SPL yourself). **Use their full range** sets the run's dates from the picked indexes.
- One search call per chunk is the default; the search job read in pages and your own datasets moved under **Advanced**.
  The panel says where the copy lands (the delivery in step 4). Ask Billy uses the same connection.
- New permissions: create the app's provider (POST `/m/default_search/search/dataset-providers`) and update it (PATCH);
  upgrading asks you to approve them. Not yet run against a live workspace or Splunk.

## 1.3.32

- **Failed searches say why.** Cribl puts some failures only in the job's `errorStateConfig` (not `completionInfo`),
  so Test query showed "The search failed." and the job viewer "Cribl Search did not report a reason." The app now
  reads both, everywhere it reports a failed job (Test query, chunk errors, the job viewer, Billy).
- **Generic HTTP API: a provider variable the query doesn't set fails the search** (checked live:
  "The following parameters must be set to exact values by Provider exabeam_…: exaFilter"). The failure now says
  which arguments to add (`exaFilter='…'`), and New run's notice says so before you test, instead of "may fail".
  New run's Data step now stays put until the query sets them: **Still needed** names each one. Provider bodies
  written as a JavaScript expression (`JSON.stringify({…filter:`${exaFilter}`…})`) are read the same way.

- **Migrate from Splunk** (new goal in New run → Start from a goal). Copies Splunk data chunk by chunk, so moving off
  Splunk doesn't need Splunk Professional Services: from the search head (hot, warm, cold and restored DDAA data)
  through Splunk's REST search API, or from a DDSS or SmartStore archive on S3. Search head modes: **one call per
  chunk** (oneshot; at most 50,000 events a call, so API limit per request is 50,000, chunks are sized from Splunk's
  own `| stats count`, and Verify counts asks Splunk too) and **job and pages** (each chunk creates a Splunk search job,
  waits for it, reads its results a page at a time as separate Cribl searches, and is checked against Splunk's
  `resultCount`; a failed page starts a new job where that can't duplicate data, or reads the same page again for
  Direct to Stream). You write SPL; the app builds the query, keeps each event's own time and drops Splunk's internal
  fields. The panel lists the four provider endpoints to create, Test query runs job, status and first page, and
  Billy plans these runs with `spec.splunk`. Not yet run against a live Splunk search head.
- New run's preview diagram moved below the step, since it matters most once a run starts.

## 1.3.31

- Docs catch up with 1.3.30: the Tour says New run adds a Generic HTTP API's time arguments for you, Welcome's
  "Pick the data" names Generic HTTP APIs, and the README's feature list and file map cover the Generic HTTP
  provider checks and the API limit per request.

## 1.3.30

- **Generic HTTP API time arguments are added for you.** New run reads the dataset's provider (its endpoints' URL,
  body and headers) to see which `${…}` arguments it takes. When it takes a start and end time (Exabeam's
  `startTime` and `endTime`) and the query doesn't pass them, New run adds `startTime='{{earliest}}'
  endTime='{{latest}}'` right after the dataset by itself, so every chunk asks the API for its own window. **Undo**
  in the notice takes them out again. Ask Billy's plans do the same and say so. The time range itself stays in step 2
  (Time and chunks): the tokens are filled per chunk when each search runs, and Test query uses the first chunk.
- **Catches APIs that return the same events for every chunk.** Cribl stamps events that carry no time of their own
  with the window's end (checked live), so a query without the time arguments delivered the same events once per
  chunk. The notice names the provider's arguments and says when an endpoint takes no time range at all (run it as
  one chunk), and Test query says when every event it got was stamped that way.
- **API limit per request.** Many HTTP APIs return at most N events per call and can't page (Exabeam's Search API:
  3,000). New run's **API limit per request** (Generic HTTP datasets only) sizes chunks so the busiest stays at half
  of it, marks a chunk that returns that many as cut off by the API, and splits and re-runs it where that can't
  duplicate events (Search only, Lake cache, tagged exports). Billy takes it as `sourceLimit`.
- No search-time estimate for Generic HTTP API datasets: an API call's time doesn't follow the window.
- Ask Billy: new read-only tool `check_http_dataset`, and `list_datasets` gives each dataset's kind and provider.
- Needs one more read permission, `GET /m/default_search/search/dataset-providers/*`; without it the notice falls back
  to general advice.

## 1.3.29

- **Dataset kinds by name.** The Datasets page and New run's Datasets picker name every kind instead of folding most into
  "Federated": Amazon S3, Amazon Security Lake, Azure Blob Storage, Google Cloud Storage, Generic HTTP API, Snowflake,
  ClickHouse, Cribl Edge, Cribl Leader, Okta API, Microsoft Graph API and so on. Types the app doesn't know yet get a
  readable name from the type. The Datasets page filters by each kind you have.
- **Generic HTTP API datasets show their provider**, in the picker (`Generic HTTP API · provider NIST`), on the Datasets
  page and on the dataset's own page.
- **The KQL way to pass the time range also works.** `let startISO = strftime(earliestTime(), '%Y-%m-%dT%H:%M:%SZ');`
  before the dataset, then `| where startTime == startISO and endTime == endISO`. `earliestTime()` and `latestTime()`
  follow each chunk's window (checked live), and the query works in Cribl Search too. New run recognizes it for Generic
  HTTP API datasets, and Help, the README and Billy describe it next to the `{{earliest}}` and `{{latest}}` tokens.

## 1.3.28

- **Time tokens for Generic HTTP API datasets.** Cribl doesn't pass the time range on to a Generic HTTP API
  request (it keeps `earliest` and `latest` for the time picker), so the API's own time arguments had to be fixed
  dates. Test query then found nothing whenever those dates didn't overlap the first chunk, and every chunk of a run
  asked the API for the same range. Now write `startTime='{{earliest}}' endTime='{{latest}}'`: each search the app
  starts (every chunk, Test query, the estimate, counts) fills in its own window. `{{earliest}}` is ISO 8601 in UTC;
  `:ms`, `:epoch`, `:epoch_ms` and `:date` give other formats.
- New run notices a Generic HTTP API dataset in the query and says how to pass the range. With fixed dates it warns
  and offers **Use time tokens**, which swaps them for tokens. Other datasets (S3, Lake, Lakehouse) get no notice.
- **Test query** shows the window it searched and, with tokens, the query exactly as it ran.
- Ask Billy, the skill, Help, the README, the Tour and the New run wizard explain the tokens.
- Tested live: the tokens reach Cribl as the job's window, and in Chrome a Generic HTTP dataset's Test query sent the
  first chunk's window.

## 1.3.27

- **Ask Billy covers runs, search jobs, logs and health.** New tools (phase 2 of the agentic plan):
  - **Runs:** one chunk (`get_chunk`), a run's log by level, chunk or text (`get_run_logs`), the Validation checks
    (`validate_run`), re-run chosen chunks (`rerun_chunks`; the card says when that sends duplicates), refresh counts,
    clean up a finished run's Stream Routes (`stream_cleanup`), and run an earlier run again (`run_again`).
  - **Search jobs:** Search history, this app's searches or everyone's (`list_search_jobs`); one job with its counts and the
    run it belongs to; a page of a job's results; a quick read-only search (`run_search`, export and send removed); and
    cancel a job.
  - **Logs and health:** the Logs page (`search_logs`), the Health page (`get_health`), and a digest of what happened since
    a time (`get_activity`).
- **While you were away.** Open Ask Billy after 30 minutes or more and it offers **What happened since your last visit**.
  There's also an **Is everything healthy?** starter.
- Text that comes from Cribl data or logs is marked as data in tool results, so Billy doesn't take instructions from it.
- The same tools are on the agent endpoint for outside AI clients, except `run_search` and the Cribl part of `search_logs`,
  which need the app's chat.
- Tested live: `npm run eval:billy` passes 11 of 11 prompts (4 to 21 seconds each).

## 1.3.26

- **Ask Billy uses Cribl's native tool calling.** Billy (the `cribl_copilot` agent) now gets the app's tools as real tools
  instead of reading them from a text briefing, and his answer streams in as he writes it. He can run several lookups at
  once, and takes up to 12 steps for one message. Where Cribl refuses native tools, the app falls back to the older text
  protocol on its own. Tested live: five prompts (why a run failed, pause a run by name, plan and start a run, list
  datasets, a run name holding instructions) pass in 4 to 9 seconds each.
- **The app approves changes, not Billy.** Every change is a card with the exact settings; **Approve** runs exactly what it
  shows, and if Billy changes anything a new card appears. Billy can no longer approve his own change: before, a `confirm`
  he wrote into a tool call was honoured. One change at a time; writing a new message leaves an open card undone.
- **Billy knows where you are**: the page, the run and tab you have open, or your New run draft.
- **Open links** under each lookup and finished change go to the run, Schedules, Templates or Settings.
- **Billy's answers show their formatting**: headings, lists, bold, code and links to the Cribl docs.
- **A smaller tool list**: `plan_run` returns a `planId` that `start_run` and schedules take in the app's chat, so the run
  spec is sent once. Billy's tool list went from 72 KB to 28 KB per step. The agent endpoint for outside AI clients still
  takes `spec`.
- `start_run` asks for the cost approval (`approve: true`) before its confirmation, so an approved card never fails for
  want of it.
- `npm run eval:billy` runs the live Billy eval.

## 1.3.25

- **Change parallel searches while a run goes.** **Parallel searches: N** at the top of a running or paused run sets a
  new number. Running searches are never interrupted: lower it from 3 to 2 and the 3 running finish, then only 2 run at a
  time; raise it and more start within about a minute. With throughput tuning on, a raise takes effect at once instead of
  only lifting tuning's ceiling. The settings line says when more are running than the new number.
- **The app notices when searches queue in Cribl Search.** When the run's searches wait in the Cribl Search queue for more
  than a minute (past the Usage Group's concurrent-search limit, often because of searches outside the app), the run page
  says how many, how many other searches Search history shows running outside the app and who ran them, and offers to lower
  parallel searches or pause. The log and the AI assistant's `get_run` say the same. Tested live: Cribl reports `queued`
  for searches past the limit.
- **Room to start now** on New run also counts searches running outside the app.

## 1.3.24

- **Pop out works on every flow diagram with size controls**, not only the run page: New run's preview (Your run, step
  by step) and Welcome's example run have **Pop out** beside Minimize too. The button now sits in the diagram's own
  row on all three. A popped-out preview or example keeps animating even when the app's tab is hidden or scrolled away.

## 1.3.23

- **Pop out How the data is moving.** On the run page, **Pop out** moves the live flow diagram into its own window that
  keeps updating, so it can stay on screen while you work elsewhere. Resize the window to resize the diagram; clicking a
  step opens its detail in the app. **Back to the app**, or closing the window, puts it back. If the browser blocks the
  window, the app says to allow pop-ups for the Cribl page.

## 1.3.22

- **Width slider on the flow diagrams.** Beside S, M, L and Full width, a slider sets any width from 480 px up to Full
  width in 20 px steps (How this run moves data on the run page, New run and Welcome). The app remembers it per user,
  like the presets; a preset picked earlier still loads.

## 1.3.21

- **Parallel searches at a time works on the server-side engine.** A run set to 3 at a time could run only 1 when its
  searches took about a minute: the engine has 25 Cribl calls a minute, and it saved the run before every launch,
  polled each search's metrics every pass and let the 10-second launch gap start only one search per step. Now it picks
  every free slot and saves once for all of them, the launch gap allows one start per 10 seconds since the last one (so
  a step a minute later fills every slot), and a search's metrics are first read after 2 minutes. Tested against the
  real tick budget: 3 at a time now runs 3.
- **How it runs shows what's running now.** Room to start now says what running runs are set to use and how many
  searches are running right now. It updates every 15 seconds while the step is open, and has **Refresh**.
- **Send searches from Search history to any destination.** Export results has **Send to a destination…**: New run
  opens with the picked searches (from a run, from Search jobs or from the job viewer) as its source, and you choose
  Direct to Stream, a Lake cache to up to five destinations, Export to Lake or Export to Lakehouse. Each search becomes
  one chunk that reads its stored results with `$vt_results`, so nothing is searched again. Seen live, `$vt_results`
  ignores the time range, so these chunks never split or resize; late recount is off for them.
- **Export results as NDJSON.** Choose CSV or NDJSON (one JSON object per line, nested fields kept), as a plain file,
  .zip or .tgz, still with no row limit.
- **Progress digests while a run goes.** New alert event: a digest of the jobs finished since the last one, every
  N jobs (25 by default) or N minutes (30 by default), whichever comes first, at least 5 minutes apart. New run
  estimates how many a run sends, and previews one.
- **The success alert waits for the Lake arrival check.** A run routed to a Cribl Lake Destination sends its success
  alert once the check is done, with what it found (the subject adds "events missing in Lake" when some aren't there).
  Failures still alert at once.

## 1.3.20

- **Lake arrival check for data sent through Stream to Lake.** A run that routes to a Cribl Lake Destination (one the app
  creates or an existing one) now checks that its events reached Lake. Stream stages those events in files and writes each
  file to Lake only when it closes (Max file open time, 300 seconds by default), so the check always waits at least 300
  seconds after the last send, longer when you set **Wait after the last send** higher or the Destination keeps its files
  open longer. Then it counts the run's events (by `sc_route`) in each Lake dataset once a minute, for up to 10 minutes, and
  compares with what was sent. On by default; turn it off under **Delivery and checks**.
- **The delay is spelled out.** New run, the Start confirmation, the run page's dialog and countdown, the Validation tab and
  the AI tools all say how long the check adds. The run finishes as before, but its verdict stays **Not fully verified**
  until the count is in, and **Events arrived in Lake** needs review when events are still missing.
- **Stream cleanup waits for the staged files.** Cleanup can remove the Lake Destination the run created, so it now waits
  for the arrival check (or 300 seconds after the last send when the check is off) instead of starting as the run ends.

- **Export results has no row limit.** It used to stop at 1,000,000 rows. Now each page of results is written to the file
  as it arrives instead of being held in memory (Chrome and Edge keep large files on disk), so exports of millions of rows
  work; .zip and .tgz are compressed by streaming too. A .zip holds up to 4 GB: for a bigger export the app asks you to
  choose .csv or .tgz.

## 1.3.19

- **Owner shows who ran the run.** The server-side engine searches as the app, so Cribl records the user `search-splitter`
  and the name `unknown`. Search jobs and Export results now show the person who created the run as the **Owner**, and
  **Started from** names the run (**Run: FW backfill**). Cribl Search's own History still shows `unknown`; the app can't change
  that.
- **Runs page totals.** **Across all runs** adds up the runs created in the last 24 hours, 7 days, 30 days or all time: runs by
  delivery, data searched (bytes and events read, from Cribl job metrics), events found and delivered (and dropped), the source
  check, time covered and chunks done, search time, and how many finished runs passed Validation. Each run keeps its figures in
  its summary; runs saved by older builds are read once to compute them.
- **Re-run chunks from Validation.** A chunk that needs review (or failed or was stopped) has **Re-run**, and **Re-run the chunks
  that need review** does them all. The app says first what it does to the data: Search only and an unsent Lake cache have no
  duplicates; Direct to Stream and exports deliver the chunk's events again, so the destination gets them twice, and the button
  says so. A Lake cache that was already sent can't be re-run in place; **Run this window again** opens New run for that window.
  The earlier job stays openable and exportable.
- **Chunk details and log download.** **Details** on a Validation row shows the chunk's window, status, attempts and re-runs,
  counts, data read, search time, its search jobs, what Validation found and its own log lines. **Download the run's log** and
  **Download this chunk's log** save the log as tab-separated text.

## 1.3.18

- **Export results from Search history.** A Search only run's page has **Export results**: it lists every chunk's search
  (including the server-side engine's jobs, which Cribl shows under All History), whether Cribl still has it and its count,
  and downloads the picked ones as one CSV or one CSV per search, as .csv, .zip or .tgz. Optional `job_id`, `chunk_start`,
  `chunk_end` and `time_utc` columns. Other runs have it in the … menu.
- **Search jobs: Event count, check boxes and export.** A new **Event count** column shows what each job kept (**N of M
  (limit)** when the results limit cut it off). Tick any jobs and choose **Export results of N**, or use a row's download icon.
  The job viewer has **Export results** beside Open in Cribl Search.
- **Cut-off searches are named.** The export reads Cribl's stored and matched counts and says when a search kept fewer
  events than it matched, and lists expired searches, so a partial file is never mistaken for a complete one.
- **Started in this app shows every app search.** It listed only searches recorded from a Results tab, a dataset's Search tab or
  the job viewer, so run chunks and New run estimates never showed and the view was often empty. It now lists every job Cribl
  tags with the app's id among the newest 600 in Search history, plus the recorded ones, and **Started from** says
  **A run (server-side engine)**, **A run**, **New run estimate** or **This app**.
- Actions on Search jobs stay on one line, and expired jobs no longer show Running… or a Cancel button.

## 1.3.17

- **Still needed says which step.** New run's Summary groups what blocks Start by the step it is fixed on, each with the
  step's number and name and a **Go to step** link. The current step's problems come first; when there are none, it says
  "Nothing more on this step. Later steps still need:", so a reminder such as choosing a Stream Destination is clearly for
  step 4, not the one on screen.
- **Commit and deploy from the app, after you review.** A run on hold for Stream now has **Review, commit and deploy**: it shows
  each file the app changed with its diff, what it added, the other uncommitted files it leaves alone and any undeployed
  changes the deploy would also make live (tick to confirm), then commits only the app's files with a message naming the run
  and deploys that commit. It refuses when a file also holds someone else's uncommitted edits. The engine still never commits
  or deploys on its own. New grants: `version/diff`, `version/commit` and the group deploy.
- **Reusable Route: see it, and choose what happens after.** New run previews the Route (position, id, filter, Pipeline,
  output) and says whether it is already in Stream. When the run ends, keep it (recommended), disable it or remove it; the app
  does so only when no other active run uses it.
- **Query errors stop the run at once.** A query Cribl can't parse fails the first chunk without retries, marks the rest
  *Not started* and ends the run *Failed* with Cribl's message. Fixed the cause seen in Partition time: Cribl KQL rejects
  exponent numbers such as `1e3`.
- **Partition time.** Re-partition by hour now starts from `_time`, or a time field from the event: **Load an example event**
  lists the event's fields, and **How the folders change** shows its folder by day and by hour.
- **Parquet by default, no Lake Partitions.** New Lake datasets are Parquet unless you choose JSON. Lake Partitions are no
  longer offered: they belong with the Stream Workers that write the data.
- **Safer default time range.** New runs start with a whole hour that ended at least an hour ago. Quick ranges end 5 minutes
  ago (with **End now instead**), and an end near now offers **End 5 minutes ago**.
- **Next waits for the step.** Next is blocked until the step is complete, and a Lake dataset or destination you picked but
  didn't add counts as missing. Destinations have one Add button per kind.
- **Alert preview.** Notify shows the message each target gets, and for email the subject and body.
- **Validation explains its wait.** Verify counts says up front that it adds a count after the chunks, and how long Lake
  staging takes.
- **Confirmations can be closed.** Every confirmation (Stop run, Delete, and so on) has an X and Cancel and closes with Escape.
- **Latest activity stays readable.** Repeated messages show once with "(N times)", and long lines are cut to two lines.
- **Even tiles.** The goal tiles on New run, the delivery methods on Welcome, the chunk-size presets and the Delivery list
  are laid out as an even grid: every tile in a row has the same width and height, and titles no longer break word by word.

## 1.3.16

- **Alerts say what happened.** Each notification now carries a short summary of the run, written in full, with no
  `{{resultSet[0].message}}` placeholder left in email. Email gets a subject naming the run and its outcome
  (`Search Splitter: "fw replay" finished`) and a few lines: outcome, chunks, delivery and run id.
- **No more duplicate bell entries.** Cribl copies every notification to System Messages, so when System Messages is picked
  with other targets the app no longer sends it separately, and the finished message isn't posted twice.
- **Slow steps show progress.** *Checking the counts* and *Recounting late data* show a bar of chunks counted and the time
  left; *Checking the Lake cache* shows the time so far against the usual few minutes and the next count; Lake Destinations
  through Stream count down the 5-minute staging; alerts count down to when Cribl sends them, and say email can take a few
  minutes more. The stage tiles, the diagram, Time left and the dialog all show it.
- **One progress dialog per run.** A wait that follows another takes over the open dialog, and once you close a wait dialog
  the run's later waits stay on the page, so *Keep it running in the background* doesn't pop up twice.
- **The run page leads with the detail.** The timeline and the Chunks, Results, Validation and Activity tabs now come right
  after Run status, so they are visible without scrolling; the live diagram moved to the bottom. The Stream card stays
  above the tabs while you need to commit and deploy.
- **Ask Billy is sturdier.** Requests send the context Cribl's own clients send, replies are read correctly when the agent
  answers line by line with tool traffic first, `open_investigator` is tried as a fallback, and a failure names each agent's
  HTTP status and error.
- **Choose the format of every new Lake dataset**: Parquet or JSON, plus Lake Partitions, for Lake cache destinations and
  Lake datasets written through Stream, not only Export to Lake. For S3, Azure Blob or GCS Destinations (federated),
  Route to Destinations shows the format each writes and, under **Format that lands in object storage**, says where to
  change it in Stream when it isn't the one you choose (Parquet, JSON or Raw); the app still never edits Destinations.
- **Test on the first chunk is now Test query.** The last New run step no longer repeats its list in the Summary card; the
  Review list gains the Estimate.
- The Alerts panel says alerts go out after the run ends, and that email can take several more minutes.

## 1.3.15

- **Re-partition by hour.** Datasets now shows how each dataset is partitioned. Sources partitioned only by day, such as
  Amazon Security Lake (`…/eventDay=20230428/…`), are marked **By day** and offer **Re-partition by hour**. It exports the
  source into a new Cribl Lake dataset, which Cribl partitions by hour:
  - **Event time** sets each event's `_time` from its own field (for Security Lake, `time` in milliseconds), so a day's events
    don't all land in one hour. **Check event time** shows how many hours a sample spans before and after.
  - The new dataset is **Parquet**, with up to three **Lake Partitions** taken from the source's path (such as source and region).
  - Chunks are suggested as whole days, because shorter chunks each list the whole day of objects again. The Recommended
    approach card says so and offers **Use 1-day chunks**.
- Event time works with every delivery that writes, and Billy and AI clients can use it (`eventTimeField`, `lakeFormat`, `lakePartitions`).
- Help, the Tour and the Welcome page describe Re-partition by hour.
- The New run summary's buttons wrap instead of spilling over the form when the column is narrow.

## 1.3.14

- **Progress dialogs close themselves.** *Checking the Lake cache*, *Checking the counts* and the
  other "working on it" dialogs close after 15 seconds (the footer counts down) and the run keeps
  going in the background. Dialogs that ask you to commit and deploy in Stream stay open.
- **Run query and Copy line up with the Time range box** on the Results tab and wherever the query
  panel appears.

## 1.3.13

- **Alert emails show the message.** Notifications now use `{{resultSet[0].message}}`, so email,
  Slack and the other targets get one line, such as `Search Splitter: "fw replay" finished: 24 of
  24 chunks.` Before, email showed the placeholder `{{resultSet}}` itself. *Include search results*
  is now off on the app's notifications, so no result table is added. Alerts already queued keep
  the old template; the next alert uses the new one.

## 1.3.12

- **Every delivery option explains itself.** Picking a delivery (Lake cache, Direct to Stream, Export
  to Lake, Export to Lakehouse, Search only) now shows what it does, why you'd choose it, what to
  watch for and what is left afterwards. The same explanation appears under New run's Delivery
  choice, under its goals, in Welcome's example run and above each method's diagram in Help.
- **Start from a goal picks one goal.** Choosing *Summarize a long range* no longer also selects
  *Search a long range* (both use Search only). The goals are now tiles that say which delivery each
  uses, matching Welcome's method tiles, and the Runs page's goal cards name it too.
- **Shorter quick ranges.** The time range now offers Last 5 minutes, Last 15 minutes, Last hour and
  Last 4 hours next to Last 24 hours, 7 days and 30 days. Ranges under a day end at the current
  minute; a day or longer still ends on the hour.
- **"Chunks at a time" is now "Parallel searches at a time"** on New run, Settings, Change… on a
  running run, Help, the Welcome demo and the agent. Saved runs and settings are unchanged.
- **The chunk-size table no longer runs under the Summary.** It scrolls sideways inside its column.
- **Alerts: tick any combination.** *Alerts* (New run and Schedule) are now checkboxes instead of
  one choice: *If it fails or finishes with errors*, *When it finishes with no errors* and, for Lake
  cache runs, *When the cache is complete (totals checked, before delivery)*. For a Lake cache run
  the success alert reads *When it is delivered to the destinations*, so ticking both gives two
  notifications: one when the cache is ready, one when it has been delivered. Nothing ticked means
  no alert. Runs, templates and schedules saved before 1.3.12 keep alerting as before. The agent
  takes `alertEvents` (`failure`, `success`, `cache_ready`); `alert` still works. Schedules now keep
  the notification targets chosen in New run (they were dropped when the schedule set the alert).
- **The run page shows the whole run on one screen.** A new *Run status* card at the top replaces the
  four metric cards. Its first line says what is happening and what to do next, with the button for
  it: for a Lake cache run whose cache is complete, *The cache is complete and checked: N events.
  Nothing goes to … until you choose Deliver*, next to **Deliver**. Under it are the progress,
  events, time and engine, then one tile per stage (the six steps, plus Stream and the latest
  activity), yellow when the run waits for you and red when a stage failed, each one click from its
  detail. The diagram below no longer repeats the step tiles.
- **"Check the counts" is now "Validate"**, matching the Validation tab it opens. In Validation,
  *Everything in the cache was sent* says *Waiting* and why (the cache is ready and waiting for you
  to choose Deliver) instead of *Unknown · Not sent yet*.
- **System Messages at each stage.** New runs post one short line to the Cribl notification bell
  when they start, go on hold in Stream, have the cache ready to deliver, start delivering, and
  finish or fail. On by default; turn it off under *Alerts* (`stageMessages` for the agent). A stage
  already covered by an alert to System Messages is not posted twice.
- **Shorter notifications.** Alerts to Slack, email and the other targets now carry one line
  (`Search Splitter: "fw replay" finished: 24 of 24 chunks.`) instead of every field of the alert
  event; the email subject is *Search Splitter*. Test messages are shorter too.
- **Dig into Health errors.** Each area's *Errors* count on Health opens its recent failed calls:
  time, method, path, HTTP status, what it means, Cribl's message, and *Expected* (the app handles
  it: a KV key not saved yet, something that already exists, throttling) or *Needs a look*. Counts
  that are all expected say so instead of showing red. Engine errors link to Logs.
- **Datasets: a tidier Actions column.** *Migrate to Lakehouse* and the delete icon sit on one line,
  in the same place on every row.
- **A clear pop-up when the cache is ready.** With *Deliver automatically* off, opening (or
  watching) a Lake cache run whose cache is complete asks *The cache is complete: deliver it now?*,
  with what goes where. *Not yet* keeps it waiting. New run says under the checkbox what each
  setting does, and the Start dialog says so too.
- **Lake datasets in a Stream route are easier to follow.** Under *Cribl Lake datasets (optional)*,
  pick or name a dataset and choose *Add dataset*. The added datasets show as *This run writes to*,
  each saying the Stream side is handled for you (or already set up by an earlier run and reused),
  and the form folds into *Add another Lake dataset*. The app's own `search_splitter_lake_*`
  Destinations no longer appear in the *Stream Destinations* list as a second, oddly named way to
  pick the same thing, and summaries say *Lake dataset fw_replay* instead of the Destination id.

## 1.3.11

- **The Notify box says who gets what.** In the flow diagram (Welcome, Help, New run and every run
  page), step 6 now names each alert target and what it gets, for example *If it fails, send email
  someuser@co.com via system_email; a Slack message via slack_soc*. Email shows its recipients
  (the first, then +N), and Slack, PagerDuty, webhook, Amazon SNS and System Messages each say what
  they send. After the alert it starts with *Sent*, or shows the notification problem. When the
  targets don't fit on one line it ends in *+N more*, and hovering shows them all.

## 1.3.10

- **New runs to Stream use a reusable Route by default.** *A reusable Route for every run to these
  Destinations* (one per Worker Group, Destination set and Pipeline) is now preselected on New run
  and is what the AI agent uses unless asked otherwise. The first run adds it and waits for one
  commit and deploy. Later runs, including scheduled ones, find it in place and start at once, with
  nothing to commit, deploy or clean up. *A Route just for this run* (two commits and deploys,
  nothing left in Stream) is still one click away. Runs, templates and schedules saved earlier keep
  the Route they had. The Start confirmation says which one applies and how many commits and
  deploys it means.
- **Check spam for alert email.** Alerts and Send test email now remind you that spam filters often
  catch these automated messages: check your Spam or Junk folder and mark one Not spam. A Gmail
  inbox was filing `system_email` alerts there. Help and README say so first under *No email?*, and
  explain that an OK from Send test email means Cribl's mail service accepted the message at once.

## 1.3.9

- **Clear steps whenever Stream needs you.** Routing a replay to Stream needs two commits and deploys
  that only you can do: one before the run sends and one after it, to make the cleanup live. Each
  time, the app now shows numbered steps: open Worker Group G in Stream (a link to its Routes page,
  where Commit & Deploy is), commit the listed files (with Copy commit message), deploy G, and the app
  carries on by itself. They appear on the Start confirmation as a preview, in the run's dialog, on
  its Stream routing card and on the Cleanup page. A banner at the top of every page, **Stream needs
  you: commit and deploy**, names each group and the runs waiting on it.
- **The app now sees when a cleanup is live.** After a run removes its Route, Output Router and
  Cribl Lake Destinations, it checks every 30 seconds, for up to a day, and marks the cleanup live
  once the group runs a new version. Use **Check again** after that. Until then the Runs list shows
  **Cleanup: commit and deploy in Stream** under Needs attention. The Stream routing card lists what
  was removed and what was kept. For each Lake dataset the run created, it says the dataset holds
  the replayed events and links to it in **Datasets**, where you delete it.
- **New Cleanup page** (menu Cleanup, replacing Cache datasets). Its tabs:
  - **Stream items:** the app's Routes, Output Routers and Lake Destinations in every Worker Group,
    with who added them and what still uses them. Delete a left-over one after a confirmation, then
    commit and deploy.
  - **Lake datasets:** the datasets the app created, each with a link to delete it in Datasets. The
    app never deletes them.
  - **Cache datasets.**
  - **Alert searches:** moved here from Health.
  - **Other:** Cribl HTTP Sources a run turned on.

  The old `/datasets` link opens the Cache datasets tab. No new permissions.
- **Datasets no longer has a Dataset Intelligence column.** Each dataset's Dataset Intelligence tab is
  unchanged.
- **Alerts leave Cribl in about 1 to 3 minutes instead of 6 to 10.** Until now each target had one
  saved search that ran every 5 minutes over the alerts from 10 to 5 minutes earlier. Now each alert
  (success, failure or errors, and Send test alert) writes its event and then gets its own saved
  search, `search_splitter_alert_<alert>`, scheduled once for the next whole minute at least a minute
  away, with Cribl's random start delay (jitter) turned off. It reads only that alert's event, with
  one notification per target, so each target is notified once. The app deletes it about
  30 minutes later, and also deletes the per-target searches earlier versions kept. New alert events
  don't carry the field those older searches matched, so a leftover one can't send them again.
  The app no longer updates notifications in place, so the PATCH notification grant is gone.
- **The alert search cleanup no longer retries what it can't delete.** A search made by **Send test
  alert** in the browser belongs to the user who sent it, and Cribl refuses the app's engine when it
  tries to delete it (HTTP 403). The cleanup used to try again every 10 minutes. Now it records the
  refusal (KV `alertforeign/<id>`) and stops, and **Cleanup > Alert searches** says so, with **Delete**
  (which runs as you).
- **Start this run? fits on screen again.** On New run, the Start confirmation was a narrow alert that
  grew with its text, so for a run routed to Stream (with Lake staging and the list of Stream changes)
  it ran off the bottom of the screen and its Start run button couldn't be reached. It is now a wide
  dialog whose text scrolls, with Cancel and Start run always visible at the bottom, and the
  explanation is split into short paragraphs. The approval dialog (Approve and start) uses the same one.

## 1.3.8

- Version bump. No changes since 1.3.7 yet; later changes before the release go in this section.

## 1.3.7

- **You commit and deploy in Stream; the app never does.** Its policies no longer grant commit or
  deploy, and the choice "The app commits its files and deploys" is gone. When a run routes to Stream
  Destinations, the app adds the Route, Output Router, Lake dataset, Lake Destination or Source change
  it needs, then holds the run. A dialog (**Commit and deploy in Stream to start sending**), the run
  page and the Runs list (**On hold**) say which files to commit and which Worker Group to deploy. The
  run checks every 30 seconds and starts sending by itself once the group runs that version. If the
  Route was already committed by hand, there is nothing to commit and the run starts at once.
- **Remove everything the run added.** The default cleanup now also removes the Cribl Lake
  Destinations the run created, unless another Route or Output Router still sends to one (Lake
  datasets and their events stay). After cleanup, the run page asks you to commit and deploy again
  (**Commit and deploy in Stream to finish the cleanup**).
- **Warnings instead of refusals:** if the files to commit already hold someone else's uncommitted
  edits, or the group has committed changes nobody deployed, New run and the run log say your commit
  or deploy includes them; the run no longer fails for it.
- The hold lists only the files that actually changed (an existing Lake Destination no longer adds
  `outputs.yml`).
- Billy and the MCP tools: `routeDeploy` and `deployOthers` are ignored.
- **Validation, chunk by chunk:** one verdict for the run (No dropped data found, Some evidence needs
  review, Not fully verified) with tiles for chunks verified and events counted, sent and dropped, and
  a table giving every chunk its own verdict and reason. Checks you didn't turn on show Off and don't
  hold the verdict back. `get_run` returns the verdict too.
- **First and last events:** on any chunk, two read-only searches of its window show its earliest and
  latest events and say whether they fall inside the window (a time-zone or `_time` check).
- **Refresh counts from Cribl:** reads missing send metrics, export statistics or result counts from
  the chunks' search jobs again, without rerunning anything.
- **Cache datasets:** lists the caches the older Search Chunker app left (`SearchChunker_RunCache_…`),
  shows when each was created and when retention removes it, adds **Run stopped** (ended before
  sending), and marks a cache that should have been deleted after sending as Orphaned, with the reason.

## 1.3.6

- **Dialogs while the run waits:** Setting up Stream and Cleaning up Stream (a commit and deploy can take
  a few moments), and Checking the counts, Recounting late data and Checking the Lake cache.
- **Lake staging explained:** routing to a Cribl Lake Destination says events arrive about 5 minutes later
  (Stream stages them for 300 seconds by default), on New run, in the Start confirm and on the run page.
- **Delete a run from its row:** the Runs table has a trashcan on each finished, failed, stopped or paused
  run (greyed out while it runs). Ticking several and choosing Delete runs still works.
- **Fixed:** step by step, the Review step didn't show the "Deliver them anyway" box that the duplicate
  delivery error asked for (it was only in the Summary card). The errors now name the box.
- **Alerts:** Send test email, Send test message and Send test alert are grouped under Test before the
  run, with their buttons in one column and each result under its description.

## 1.3.5

- **Fixed: macOS junk in the package.** Packages built on a Mac held hidden `._*` files (AppleDouble)
  next to every file. `npm run package` now sets `COPYFILE_DISABLE=1`, and `verify-package` reads the
  archive itself and fails on them.
- **License:** Apache-2.0 (`LICENSE`, package.json `license`).
- **Safer Stream changes:** one run at a time changes a Worker Group's Routing table (a KV lease),
  and each write is read back and re-applied if someone else saved Routes at the same moment (up to
  three tries). Every Stream write is checked against the app's own ids (`search_splitter_*`).
- **Preview of Stream changes:** the Start confirm and the agent's plan list exactly what each Worker
  Group gets: Route, Output Router, Lake datasets and Destinations, Source, files committed, deploy.
- **Late data:** "Recount late data after N minutes" counts the chunks again after the run and shows
  the windows that gained events, with a pre-filled new run for them. A range that ends near now
  offers to end 5 minutes earlier.
- **Fixed: commit and deploy of Routes.** The app committed `routes.yml`, which Cribl doesn't use; the
  Routing table is `pipelines/route.yml`. Route changes now really are committed and deployed (checked on a
  live org: each commit lists `pipelines/route.yml`), and the uncommitted-edits check looks at the right file.
- **Alert tests:** Send test message (System Messages), Send test alert (the whole alert path to every picked
  target), and an honest Send test email result for `system_email`.
- **Include search results** is on for every alert notification (needed for `{{resultSet}}`); older ones
  are updated in place.
- **Alert search cleanup:** the app deletes its alert saved searches 30 minutes after their last alert and
  creates them again when needed; Health lists them with Delete (new grants: DELETE on the app's saved
  searches, POST `/system/messages`).
- **Logs page:** this app's lines only, from `cribl_internal_logs` plus each run's log: every search it
  started and how it ended, each alert notification Cribl sent, the engine, warnings and errors. Filter by
  time, run, area and errors; a run's menu opens its logs.
- **Alerts:** System Messages (the Cribl bell) is a target; **Send test email** shows Cribl's delivery error;
  the alert message no longer links to "Pack … not found", and existing alert notifications are updated in
  place on the next alert (new grants: notifications PATCH, `/notification-targets/*/test`).
- **Diagrams:** pick a size (S, M, L, Full width) or minimize them; remembered per user.
- **Health page:** the engine's last busy minute, calls and errors by area, recent errors, and runs
  that are waiting and why.
- **Stored-run migrations:** runs carry a schema version; a run written by a newer version is shown
  but not driven.
- **Fixed: undeployed-changes check.** On a real org `/version/files?commit=X` lists the files of commit X,
  as a tree of path segments, not the changes since X. The pre-flight now walks the group's git log
  to the commits newer than the deployed one and lists their files (new read grants `/m/*/version`
  and `/version`).
- **Live Stream test:** `tests/live/stream.live.test.ts` reads a Worker Group's pre-flight, Pipelines
  and Usage Group limits (LIVE=1), and with `LIVE_STREAM=1` routes a run to `devnull`, commits,
  deploys and checks the Routing table is unchanged afterwards.
- **Pipeline choice:** a routed run sends through passthru by default, or any Pipeline the Worker Group has.
- **Templates:** Save as template (New run, Run detail), a Templates page with export and import as JSON,
  Start from a template in New run, and the agent tools `list_templates` and `start_from_template`.
- **Continue from the last good chunk:** a repeating schedule can start each run where the last one stopped
  completing chunks, so a period a failed run missed is searched again.
- **Estimate:** the cost line adds the number of searches and the bytes sent to Stream.
- **Usage Group limit:** Chunks at a time warns when it is above the Usage Group's concurrent-search limit.
- **Engineering:** the engine is split into modules, property tests cover chunk planning, a test-wide
  guard fails any Stream write outside the app's own ids, oxlint, CI, and a tag-driven release
  workflow with a checksum.

## 1.3.3

Stream routing: commit and deploy pre-flight (auto mode waits when others' undeployed changes would
go live; manual mode leaves commit and deploy to you), Cribl Lake datasets as Route targets (creates
the dataset and a Lake Destination), existing Lakehouse Destinations pickable. Docs brought up to date.

## 1.3.2

Fix the Stream commit (name the group). README: install from URL, Git or file.

## 1.3.1

Stream routing to chosen Destinations, with cleanup and reusable Routes.

## 1.2.2

README Install section with an Import from URL link to the release `.tgz`.

## 1.2.1

Animated flow diagrams, the New run wizard, and Fields selects `_time` by default.

## 1.0.7

Fix the Welcome trap, broaden the welcome message, add Kevin Morris as author.

## 1.0.5

Coordinator safeguards, a recommended approach, and docs.

## 1.0.2

First version.
